import crypto from "node:crypto";
import {
  CLOUDFLARE_FLUX_2_KLEIN_4B_MODEL,
  FLUX2_ASPECT_RATIO_PRESETS,
  FLUX2_FIXED_STEPS,
  FLUX2_MAX_DIMENSION,
  FLUX2_MAX_REFERENCE_EDGE_EXCLUSIVE,
  FLUX2_MAX_REFERENCE_IMAGES,
  FLUX2_MIN_DIMENSION,
  estimateFlux2Neurons,
  resolveFlux2PresetDimensions,
  validateFlux2Dimensions,
  type Flux2NeuronsEstimate,
} from "../../shared/cloudflareModels.js";

export interface CloudflareFlux2InputImage {
  fieldName?: string;
  dataUrl?: string;
  base64?: string;
  mimeType?: string;
  fileName?: string;
}

export interface CloudflareFlux2GenerateParams {
  prompt: string;
  aspectRatio?: string;
  width?: number;
  height?: number;
  guidance?: number;
  seed?: number;
  inputImages?: CloudflareFlux2InputImage[];
  callerKey?: string;
}

export interface CloudflareFlux2UsageInfo {
  remaining?: number;
  limit?: number;
  resetAt?: string;
  retryAfterSeconds?: number;
  source: "cloudflare_headers" | "cloudflare_response";
}

export interface CloudflareFlux2GenerateResult {
  success: true;
  imageUrl: string;
  isBase64: true;
  mimeType: string;
  providerUsed: "Cloudflare FLUX.2 Klein 4B";
  modelUsed: typeof CLOUDFLARE_FLUX_2_KLEIN_4B_MODEL;
  aspectRatio: string;
  width: number;
  height: number;
  requestedWidth: number;
  requestedHeight: number;
  fixedSteps: typeof FLUX2_FIXED_STEPS;
  guidance?: number;
  seed?: number;
  referenceImageCount: number;
  estimatedNeurons: Flux2NeuronsEstimate;
  usage?: CloudflareFlux2UsageInfo;
}

export class CloudflareFlux2ServiceError extends Error {
  statusCode: number;
  code:
    | "CLOUDFLARE_NOT_CONFIGURED"
    | "CLOUDFLARE_AUTH_ERROR"
    | "INVALID_PROMPT"
    | "INVALID_DIMENSIONS"
    | "INVALID_PARAMETERS"
    | "INVALID_REFERENCE_IMAGE"
    | "QUOTA_EXHAUSTED"
    | "RATE_LIMITED"
    | "CLOUDFLARE_TIMEOUT"
    | "CLOUDFLARE_API_ERROR"
    | "INVALID_RESPONSE";
  usage?: CloudflareFlux2UsageInfo;
  noFallback = true as const;

  constructor(
    message: string,
    statusCode: number,
    code: CloudflareFlux2ServiceError["code"],
    usage?: CloudflareFlux2UsageInfo
  ) {
    super(message);
    this.name = "CloudflareFlux2ServiceError";
    this.statusCode = statusCode;
    this.code = code;
    this.usage = usage;
  }
}

const MAX_PROMPT_LENGTH = 2048;
const MAX_GUIDANCE = 20;
const MIN_GUIDANCE = 0;
const MAX_SEED = 4294967295;
const REQUEST_TIMEOUT_MS = 60000;
const MAX_REF_IMAGE_BYTES = 8 * 1024 * 1024;

let quotaExhaustedUntilMs = 0;
let lastObservedUsage: CloudflareFlux2UsageInfo | null = null;
const inFlightRequests = new Map<string, Promise<CloudflareFlux2GenerateResult>>();

function getCloudflareCredentials(): { accountId: string; apiToken: string } | null {
  const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || "").trim();
  const apiToken = (process.env.CLOUDFLARE_API_TOKEN || "").trim();
  if (!accountId || !apiToken) return null;
  return { accountId, apiToken };
}

function detectImageMimeFromBytes(buf: Buffer): string | null {
  if (buf.length < 4) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  if (buf.length >= 6 && (buf.subarray(0, 6).toString("ascii") === "GIF87a" || buf.subarray(0, 6).toString("ascii") === "GIF89a")) {
    return "image/gif";
  }
  return null;
}

function detectImageMimeFromBase64(b64: string): string {
  const head = b64.slice(0, 12);
  if (head.startsWith("iVBORw0KGgo")) return "image/png";
  if (head.startsWith("/9j/")) return "image/jpeg";
  if (head.startsWith("UklGR")) return "image/webp";
  if (head.startsWith("R0lGOD")) return "image/gif";
  return "image/jpeg";
}

export function parseImageHeaderDimensions(buf: Buffer): { width: number; height: number; mimeType: string } | null {
  const mime = detectImageMimeFromBytes(buf);
  if (!mime) return null;

  // PNG: IHDR chunk at byte offset 16..23
  if (mime === "image/png" && buf.length >= 24) {
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    if (width > 0 && height > 0) return { width, height, mimeType: mime };
  }

  // GIF: Logical screen descriptor at offset 6..9 (LE)
  if (mime === "image/gif" && buf.length >= 10) {
    const width = buf.readUInt16LE(6);
    const height = buf.readUInt16LE(8);
    if (width > 0 && height > 0) return { width, height, mimeType: mime };
  }

  // WEBP: VP8 / VP8L / VP8X
  if (mime === "image/webp" && buf.length >= 30) {
    const chunkTag = buf.subarray(12, 16).toString("ascii");
    if (chunkTag === "VP8X" && buf.length >= 30) {
      const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
      if (width > 0 && height > 0) return { width, height, mimeType: mime };
    }
    if (chunkTag === "VP8L" && buf.length >= 25) {
      const b0 = buf[21];
      const b1 = buf[22];
      const b2 = buf[23];
      const b3 = buf[24];
      const width = 1 + (b0 | ((b1 & 0x3f) << 8));
      const height = 1 + (((b1 & 0xc0) >> 6) | (b2 << 2) | ((b3 & 0x0f) << 10));
      if (width > 0 && height > 0) return { width, height, mimeType: mime };
    }
    if (chunkTag === "VP8 " && buf.length >= 30) {
      const width = buf.readUInt16LE(26) & 0x3fff;
      const height = buf.readUInt16LE(28) & 0x3fff;
      if (width > 0 && height > 0) return { width, height, mimeType: mime };
    }
  }

  // JPEG: Scan SOF markers (0xC0..0xCF except 0xC4, 0xC8, 0xCC)
  if (mime === "image/jpeg") {
    let offset = 2;
    while (offset + 4 < buf.length) {
      if (buf[offset] !== 0xff) {
        offset++;
        continue;
      }
      while (offset < buf.length && buf[offset] === 0xff) offset++;
      if (offset >= buf.length) break;
      const marker = buf[offset];
      offset++;

      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
        continue;
      }
      if (offset + 2 > buf.length) break;
      const segmentLength = buf.readUInt16BE(offset);
      if (segmentLength < 2 || offset + segmentLength > buf.length) break;

      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);

      if (isSof && segmentLength >= 7) {
        const height = buf.readUInt16BE(offset + 3);
        const width = buf.readUInt16BE(offset + 5);
        if (width > 0 && height > 0) return { width, height, mimeType: mime };
      }

      offset += segmentLength;
    }
  }

  return null;
}

function parseUsageFromHeaders(headers: Headers): CloudflareFlux2UsageInfo | undefined {
  const remRaw = headers.get("x-ratelimit-remaining") ?? headers.get("ratelimit-remaining");
  const limRaw = headers.get("x-ratelimit-limit") ?? headers.get("ratelimit-limit");
  const resetRaw = headers.get("x-ratelimit-reset") ?? headers.get("ratelimit-reset");
  const retryRaw = headers.get("retry-after");

  const remaining = remRaw !== null && remRaw.trim() !== "" && !Number.isNaN(Number(remRaw)) ? Number(remRaw) : undefined;
  const limit = limRaw !== null && limRaw.trim() !== "" && !Number.isNaN(Number(limRaw)) ? Number(limRaw) : undefined;
  const retryAfterSeconds =
    retryRaw !== null && retryRaw.trim() !== "" && !Number.isNaN(Number(retryRaw)) ? Number(retryRaw) : undefined;

  let resetAt: string | undefined;
  if (resetRaw && resetRaw.trim()) {
    const asNum = Number(resetRaw);
    if (!Number.isNaN(asNum) && asNum > 0) {
      const ms = asNum > 1e12 ? asNum : asNum > 1e9 ? asNum * 1000 : Date.now() + asNum * 1000;
      resetAt = new Date(ms).toISOString();
    } else {
      resetAt = resetRaw.trim();
    }
  }

  if (remaining === undefined && limit === undefined && !resetAt && retryAfterSeconds === undefined) {
    return undefined;
  }

  const info: CloudflareFlux2UsageInfo = {
    source: "cloudflare_headers",
    ...(remaining !== undefined ? { remaining } : {}),
    ...(limit !== undefined ? { limit } : {}),
    ...(resetAt ? { resetAt } : {}),
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
  };
  lastObservedUsage = info;
  return info;
}

function nextUtcMidnightMs(nowMs = Date.now()): number {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0, 0);
}

function isQuotaExhaustedMessage(msg: string, cfCode?: number): boolean {
  const lower = msg.toLowerCase();
  if (cfCode === 3036 || cfCode === 4006) return true;
  return (
    lower.includes("neuron") ||
    lower.includes("daily free") ||
    lower.includes("quota") ||
    lower.includes("free allocation") ||
    lower.includes("limit reached") ||
    lower.includes("exceeded your")
  );
}

function isAuthErrorMessage(msg: string, cfCode?: number): boolean {
  const lower = msg.toLowerCase();
  if (cfCode === 10000 || cfCode === 9109 || cfCode === 6003) return true;
  return (
    lower.includes("authentication error") ||
    lower.includes("invalid access token") ||
    lower.includes("unauthorized") ||
    lower.includes("invalid api token") ||
    lower.includes("unable to authenticate")
  );
}

function formatRatioFromDims(width: number, height: number): string {
  if (!width || !height) return "1:1";
  const ratio = width / height;
  for (const preset of FLUX2_ASPECT_RATIO_PRESETS) {
    if (Math.abs(ratio - preset.width / preset.height) < 0.025) {
      return preset.id;
    }
  }
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const d = gcd(Math.round(width), Math.round(height));
  const rw = Math.round(width / d);
  const rh = Math.round(height / d);
  if (rw <= 32 && rh <= 32) return `${rw}:${rh}`;
  return `${width}:${height}`;
}

export function getCloudflareFlux2Status() {
  const creds = getCloudflareCredentials();
  const configured = Boolean(creds);
  const now = Date.now();
  if (quotaExhaustedUntilMs > 0 && now >= quotaExhaustedUntilMs) {
    quotaExhaustedUntilMs = 0;
  }
  const quotaExhausted = quotaExhaustedUntilMs > now;

  let statusText = "⚠️ Missing Credentials";
  if (configured && quotaExhausted) {
    statusText = "⏳ Daily Quota Exhausted";
  } else if (configured) {
    statusText = "✅ Working (Cloudflare FLUX.2 Klein 4B)";
  }

  return {
    configured,
    available: configured && !quotaExhausted,
    model: CLOUDFLARE_FLUX_2_KLEIN_4B_MODEL,
    provider: "Cloudflare FLUX.2 Klein 4B" as const,
    quotaExhausted,
    quotaResetAt: quotaExhausted ? new Date(quotaExhaustedUntilMs).toISOString() : null,
    statusText,
    usage: lastObservedUsage,
    capabilities: {
      textToImage: true,
      imageEditing: true,
      multiReferenceEditing: true,
      maxReferenceImages: FLUX2_MAX_REFERENCE_IMAGES,
      referenceMaxDimensionExclusive: FLUX2_MAX_REFERENCE_EDGE_EXCLUSIVE,
      customDimensions: true,
      dimensionRange: { min: FLUX2_MIN_DIMENSION, max: FLUX2_MAX_DIMENSION },
      fixedSteps: FLUX2_FIXED_STEPS,
      supportsGuidance: true,
      supportsSeed: true,
      aspectRatioPresets: FLUX2_ASPECT_RATIO_PRESETS,
      maxPromptLength: MAX_PROMPT_LENGTH,
      neuronsPricing: {
        outputPer512Tile: 26.05,
        inputPer512Tile: 5.37,
        note: "Rates per 512×512 tile; UI displays estimates only.",
      },
    },
  };
}

export function _resetCloudflareFlux2RuntimeStateForTest(): void {
  quotaExhaustedUntilMs = 0;
  lastObservedUsage = null;
  inFlightRequests.clear();
}

export async function generateCloudflareFlux2Image(
  params: CloudflareFlux2GenerateParams
): Promise<CloudflareFlux2GenerateResult> {
  if (typeof params.prompt !== "string" || !params.prompt.trim()) {
    throw new CloudflareFlux2ServiceError(
      "Prompt is required and must be a non-empty string.",
      400,
      "INVALID_PROMPT"
    );
  }

  const trimmedPrompt = params.prompt.trim();
  if (trimmedPrompt.length > MAX_PROMPT_LENGTH) {
    throw new CloudflareFlux2ServiceError(
      `Prompt exceeds FLUX.2 Klein 4B maximum length of ${MAX_PROMPT_LENGTH} characters (received ${trimmedPrompt.length}).`,
      400,
      "INVALID_PROMPT"
    );
  }

  // Resolve and strictly validate integer dimensions (256-1920)
  let targetWidth: number;
  let targetHeight: number;
  let resolvedAspectRatioLabel: string;

  if (params.width !== undefined || params.height !== undefined) {
    const dimCheck = validateFlux2Dimensions(params.width, params.height);
    if (dimCheck.valid === false) {
      throw new CloudflareFlux2ServiceError(dimCheck.error, 400, "INVALID_DIMENSIONS");
    }
    targetWidth = dimCheck.width;
    targetHeight = dimCheck.height;
    resolvedAspectRatioLabel =
      typeof params.aspectRatio === "string" && params.aspectRatio.trim() && params.aspectRatio.toLowerCase() !== "custom"
        ? params.aspectRatio.trim()
        : formatRatioFromDims(targetWidth, targetHeight);
  } else {
    const presetDims = resolveFlux2PresetDimensions(params.aspectRatio);
    targetWidth = presetDims.width;
    targetHeight = presetDims.height;
    resolvedAspectRatioLabel = presetDims.ratio;
  }

  // Validate guidance if supplied
  let resolvedGuidance: number | undefined;
  if (params.guidance !== undefined && params.guidance !== null && String(params.guidance).trim() !== "") {
    const g = Number(params.guidance);
    if (!Number.isFinite(g) || g < MIN_GUIDANCE || g > MAX_GUIDANCE) {
      throw new CloudflareFlux2ServiceError(
        `Invalid guidance value (${params.guidance}). Must be between ${MIN_GUIDANCE} and ${MAX_GUIDANCE}.`,
        400,
        "INVALID_PARAMETERS"
      );
    }
    resolvedGuidance = Number(g.toFixed(2));
  }

  // Validate seed if supplied
  let resolvedSeed: number | undefined;
  if (params.seed !== undefined && params.seed !== null && String(params.seed).trim() !== "") {
    const s = Number(params.seed);
    if (!Number.isInteger(s) || s < 0 || s > MAX_SEED) {
      throw new CloudflareFlux2ServiceError(
        `Invalid seed value (${params.seed}). Seed must be an integer between 0 and ${MAX_SEED}.`,
        400,
        "INVALID_PARAMETERS"
      );
    }
    resolvedSeed = s;
  }

  // Validate up to 4 reference images (each strictly < 512x512 px)
  const rawInputImages = Array.isArray(params.inputImages) ? params.inputImages : [];
  if (rawInputImages.length > FLUX2_MAX_REFERENCE_IMAGES) {
    throw new CloudflareFlux2ServiceError(
      `FLUX.2 Klein 4B supports at most ${FLUX2_MAX_REFERENCE_IMAGES} reference images (input_image_0 to input_image_3). Received ${rawInputImages.length}.`,
      400,
      "INVALID_REFERENCE_IMAGE"
    );
  }

  interface PreparedRefImage {
    fieldName: string;
    buffer: Buffer;
    mimeType: string;
    fileName: string;
    width: number;
    height: number;
  }

  const preparedRefs: PreparedRefImage[] = [];
  const usedSlots = new Set<string>();

  for (let i = 0; i < rawInputImages.length; i++) {
    const item = rawInputImages[i];
    if (!item || typeof item !== "object") {
      throw new CloudflareFlux2ServiceError(
        `Reference image at index ${i} is invalid.`,
        400,
        "INVALID_REFERENCE_IMAGE"
      );
    }

    const slotName =
      typeof item.fieldName === "string" && /^input_image_[0-3]$/.test(item.fieldName)
        ? item.fieldName
        : `input_image_${i}`;

    if (usedSlots.has(slotName)) {
      throw new CloudflareFlux2ServiceError(
        `Duplicate reference image slot "${slotName}".`,
        400,
        "INVALID_REFERENCE_IMAGE"
      );
    }
    usedSlots.add(slotName);

    const rawStr = (item.dataUrl || item.base64 || "").trim();
    if (!rawStr) {
      throw new CloudflareFlux2ServiceError(
        `Reference image "${slotName}" is empty.`,
        400,
        "INVALID_REFERENCE_IMAGE"
      );
    }

    let cleanBase64 = rawStr;
    let declaredMime = (item.mimeType || "").trim().toLowerCase();
    if (rawStr.startsWith("data:")) {
      const m = rawStr.match(/^data:([^;]+);base64,(.+)$/s);
      if (!m) {
        throw new CloudflareFlux2ServiceError(
          `Reference image "${slotName}" has an invalid data URL format.`,
          400,
          "INVALID_REFERENCE_IMAGE"
        );
      }
      declaredMime = m[1].toLowerCase();
      cleanBase64 = m[2].trim();
    }

    if (declaredMime.includes("svg")) {
      throw new CloudflareFlux2ServiceError(
        `Reference image "${slotName}" cannot be SVG. Use PNG, JPEG, or WebP under 512×512 pixels.`,
        400,
        "INVALID_REFERENCE_IMAGE"
      );
    }

    const buf = Buffer.from(cleanBase64, "base64");
    if (!buf.length) {
      throw new CloudflareFlux2ServiceError(
        `Reference image "${slotName}" decoded to empty bytes.`,
        400,
        "INVALID_REFERENCE_IMAGE"
      );
    }
    if (buf.length > MAX_REF_IMAGE_BYTES) {
      throw new CloudflareFlux2ServiceError(
        `Reference image "${slotName}" exceeds the 8MB safety limit.`,
        400,
        "INVALID_REFERENCE_IMAGE"
      );
    }

    const parsedHeader = parseImageHeaderDimensions(buf);
    if (!parsedHeader) {
      throw new CloudflareFlux2ServiceError(
        `Reference image "${slotName}" is not a valid PNG, JPEG, or WebP image.`,
        400,
        "INVALID_REFERENCE_IMAGE"
      );
    }

    if (
      parsedHeader.width >= FLUX2_MAX_REFERENCE_EDGE_EXCLUSIVE ||
      parsedHeader.height >= FLUX2_MAX_REFERENCE_EDGE_EXCLUSIVE
    ) {
      throw new CloudflareFlux2ServiceError(
        `Reference image "${slotName}" measures ${parsedHeader.width}×${parsedHeader.height}px, which exceeds FLUX.2 Klein 4B's strict limit (< 512×512px per input image). Resize it below 512px and try again.`,
        400,
        "INVALID_REFERENCE_IMAGE"
      );
    }

    const ext =
      parsedHeader.mimeType === "image/png"
        ? "png"
        : parsedHeader.mimeType === "image/webp"
        ? "webp"
        : "jpg";

    preparedRefs.push({
      fieldName: slotName,
      buffer: buf,
      mimeType: parsedHeader.mimeType,
      fileName: item.fileName || `${slotName}.${ext}`,
      width: parsedHeader.width,
      height: parsedHeader.height,
    });
  }

  const creds = getCloudflareCredentials();
  if (!creds) {
    throw new CloudflareFlux2ServiceError(
      "Cloudflare FLUX.2 Klein 4B is not configured on the server. Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in server environment variables.",
      503,
      "CLOUDFLARE_NOT_CONFIGURED"
    );
  }

  const now = Date.now();
  if (quotaExhaustedUntilMs > now) {
    throw new CloudflareFlux2ServiceError(
      `Cloudflare Workers AI daily free Neurons allowance is exhausted until ${new Date(
        quotaExhaustedUntilMs
      ).toUTCString()}. No automatic paid fallback was triggered.`,
      429,
      "QUOTA_EXHAUSTED",
      lastObservedUsage || undefined
    );
  }

  const refHashes = preparedRefs
    .map((r) => `${r.fieldName}:${crypto.createHash("sha256").update(r.buffer).digest("hex").slice(0, 16)}`)
    .join("|");

  const dedupeKey = [
    params.callerKey || "anon",
    targetWidth,
    targetHeight,
    resolvedGuidance ?? "g_default",
    resolvedSeed ?? "s_random",
    refHashes,
    trimmedPrompt,
  ].join("::");

  const existingInFlight = inFlightRequests.get(dedupeKey);
  if (existingInFlight) {
    return existingInFlight;
  }

  const estimatedNeurons = estimateFlux2Neurons(
    targetWidth,
    targetHeight,
    preparedRefs.map((r) => ({ width: r.width, height: r.height }))
  );

  const runPromise = (async (): Promise<CloudflareFlux2GenerateResult> => {
    const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
      creds.accountId
    )}/ai/run/${CLOUDFLARE_FLUX_2_KLEIN_4B_MODEL}`;

    // IMPORTANT: FLUX.2 Klein 4B requires multipart/form-data even for text-only generation.
    // Never send JSON and never send a steps parameter (fixed 4-step inference).
    const form = new FormData();
    form.append("prompt", trimmedPrompt);
    form.append("width", String(targetWidth));
    form.append("height", String(targetHeight));
    if (resolvedGuidance !== undefined) {
      form.append("guidance", String(resolvedGuidance));
    }
    if (resolvedSeed !== undefined) {
      form.append("seed", String(resolvedSeed));
    }
    for (const ref of preparedRefs) {
      const blob = new Blob([new Uint8Array(ref.buffer)], { type: ref.mimeType });
      form.append(ref.fieldName, blob, ref.fileName);
    }

    let cfResponse: Response;
    try {
      // Single non-retried request to protect daily Neurons quota
      cfResponse = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${creds.apiToken}`,
        },
        body: form,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (netErr: any) {
      if (netErr?.name === "AbortError" || netErr?.name === "TimeoutError") {
        throw new CloudflareFlux2ServiceError(
          "Cloudflare FLUX.2 Klein 4B request timed out before returning an image. Please try again.",
          504,
          "CLOUDFLARE_TIMEOUT"
        );
      }
      throw new CloudflareFlux2ServiceError(
        `Unable to reach Cloudflare Workers AI API: ${netErr?.message || "Network error"}`,
        502,
        "CLOUDFLARE_API_ERROR"
      );
    }

    const headerUsage = parseUsageFromHeaders(cfResponse.headers);
    const contentType = (cfResponse.headers.get("content-type") || "").toLowerCase();

    if (!cfResponse.ok) {
      let errMessage = `Cloudflare FLUX.2 Klein 4B request failed (HTTP ${cfResponse.status}).`;
      let cfCode: number | undefined;
      try {
        const rawErr = await cfResponse.text();
        if (rawErr) {
          try {
            const parsed = JSON.parse(rawErr);
            const firstErr = Array.isArray(parsed?.errors) ? parsed.errors[0] : null;
            cfCode = typeof firstErr?.code === "number" ? firstErr.code : undefined;
            const detail =
              firstErr?.message ||
              parsed?.error?.message ||
              parsed?.error ||
              parsed?.message ||
              rawErr;
            if (typeof detail === "string" && detail.trim()) {
              errMessage = detail.trim();
            }
          } catch {
            errMessage = rawErr.slice(0, 300);
          }
        }
      } catch {}

      if (cfResponse.status === 401 || cfResponse.status === 403 || isAuthErrorMessage(errMessage, cfCode)) {
        throw new CloudflareFlux2ServiceError(
          "Cloudflare authentication failed. Please verify CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN on the server.",
          cfResponse.status === 403 ? 403 : 401,
          "CLOUDFLARE_AUTH_ERROR",
          headerUsage
        );
      }

      if (cfResponse.status === 429 || isQuotaExhaustedMessage(errMessage, cfCode)) {
        const isDailyQuota = isQuotaExhaustedMessage(errMessage, cfCode);
        if (isDailyQuota) {
          quotaExhaustedUntilMs = headerUsage?.resetAt
            ? Math.max(Date.now() + 60_000, Date.parse(headerUsage.resetAt) || nextUtcMidnightMs())
            : nextUtcMidnightMs();
        }
        throw new CloudflareFlux2ServiceError(
          isDailyQuota
            ? "Cloudflare Workers AI daily free Neurons quota is exhausted. No paid API fallback was used. Please try again after quota reset or select another image provider."
            : "Cloudflare Workers AI rate limit reached. Please wait briefly before generating another image.",
          429,
          isDailyQuota ? "QUOTA_EXHAUSTED" : "RATE_LIMITED",
          headerUsage
        );
      }

      if (cfResponse.status === 400 || cfResponse.status === 422) {
        throw new CloudflareFlux2ServiceError(
          `Cloudflare FLUX.2 Klein 4B rejected the request parameters: ${errMessage}`,
          400,
          "INVALID_PARAMETERS",
          headerUsage
        );
      }

      throw new CloudflareFlux2ServiceError(
        `Cloudflare FLUX.2 Klein 4B API error (HTTP ${cfResponse.status}): ${errMessage}`,
        cfResponse.status >= 500 ? 502 : cfResponse.status,
        "CLOUDFLARE_API_ERROR",
        headerUsage
      );
    }

    let rawImageBuf: Buffer | null = null;
    let detectedMime = "";

    if (contentType.includes("application/json")) {
      let json: any;
      try {
        json = await cfResponse.json();
      } catch {
        throw new CloudflareFlux2ServiceError(
          "Cloudflare FLUX.2 Klein 4B returned malformed JSON.",
          502,
          "INVALID_RESPONSE",
          headerUsage
        );
      }

      if (json?.success === false) {
        const firstErr = Array.isArray(json?.errors) ? json.errors[0] : null;
        const cfCode = typeof firstErr?.code === "number" ? firstErr.code : undefined;
        const msg = firstErr?.message || json?.error || "Cloudflare Workers AI returned success=false.";
        if (isQuotaExhaustedMessage(String(msg), cfCode)) {
          quotaExhaustedUntilMs = nextUtcMidnightMs();
          throw new CloudflareFlux2ServiceError(
            "Cloudflare Workers AI daily free Neurons quota is exhausted. No paid API fallback was used.",
            429,
            "QUOTA_EXHAUSTED",
            headerUsage
          );
        }
        if (isAuthErrorMessage(String(msg), cfCode)) {
          throw new CloudflareFlux2ServiceError(
            "Cloudflare authentication failed. Please verify CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN on the server.",
            401,
            "CLOUDFLARE_AUTH_ERROR",
            headerUsage
          );
        }
        throw new CloudflareFlux2ServiceError(String(msg), 502, "CLOUDFLARE_API_ERROR", headerUsage);
      }

      const rawBase64 =
        typeof json?.result?.image === "string"
          ? json.result.image
          : typeof json?.image === "string"
          ? json.image
          : "";

      if (!rawBase64.trim()) {
        throw new CloudflareFlux2ServiceError(
          "Cloudflare FLUX.2 Klein 4B succeeded but returned no image data.",
          502,
          "INVALID_RESPONSE",
          headerUsage
        );
      }

      const cleanB64 = rawBase64.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, "").trim();
      rawImageBuf = Buffer.from(cleanB64, "base64");
      detectedMime = detectImageMimeFromBytes(rawImageBuf) || detectImageMimeFromBase64(cleanB64);
    } else if (contentType.startsWith("image/") || contentType.includes("application/octet-stream")) {
      const buf = Buffer.from(await cfResponse.arrayBuffer());
      if (!buf.length) {
        throw new CloudflareFlux2ServiceError(
          "Cloudflare FLUX.2 Klein 4B returned an empty binary image response.",
          502,
          "INVALID_RESPONSE",
          headerUsage
        );
      }
      const byteMime = detectImageMimeFromBytes(buf);
      if (!byteMime && !contentType.startsWith("image/")) {
        throw new CloudflareFlux2ServiceError(
          "Cloudflare FLUX.2 Klein 4B returned an unrecognized binary payload.",
          502,
          "INVALID_RESPONSE",
          headerUsage
        );
      }
      rawImageBuf = buf;
      detectedMime = byteMime || contentType.split(";")[0].trim() || "image/png";
    } else {
      throw new CloudflareFlux2ServiceError(
        `Cloudflare FLUX.2 Klein 4B returned an unexpected response type (${contentType || "unknown"}).`,
        502,
        "INVALID_RESPONSE",
        headerUsage
      );
    }

    const parsedOutput = parseImageHeaderDimensions(rawImageBuf);
    const actualWidth = parsedOutput?.width || targetWidth;
    const actualHeight = parsedOutput?.height || targetHeight;
    const finalMime = parsedOutput?.mimeType || detectedMime || "image/png";
    const imageUrl = `data:${finalMime};base64,${rawImageBuf.toString("base64")}`;
    rawImageBuf = null as any;

    return {
      success: true,
      imageUrl,
      isBase64: true,
      mimeType: finalMime,
      providerUsed: "Cloudflare FLUX.2 Klein 4B",
      modelUsed: CLOUDFLARE_FLUX_2_KLEIN_4B_MODEL,
      aspectRatio: parsedOutput ? formatRatioFromDims(actualWidth, actualHeight) : resolvedAspectRatioLabel,
      width: actualWidth,
      height: actualHeight,
      requestedWidth: targetWidth,
      requestedHeight: targetHeight,
      fixedSteps: FLUX2_FIXED_STEPS,
      ...(resolvedGuidance !== undefined ? { guidance: resolvedGuidance } : {}),
      ...(resolvedSeed !== undefined ? { seed: resolvedSeed } : {}),
      referenceImageCount: preparedRefs.length,
      estimatedNeurons,
      ...(headerUsage ? { usage: headerUsage } : {}),
    };
  })();

  inFlightRequests.set(dedupeKey, runPromise);
  try {
    return await runPromise;
  } finally {
    inFlightRequests.delete(dedupeKey);
  }
}
