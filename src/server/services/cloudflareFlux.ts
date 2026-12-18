export const CLOUDFLARE_FLUX_MODEL = "@cf/black-forest-labs/flux-1-schnell" as const;

export interface CloudflareFluxGenerateParams {
  prompt: string;
  aspectRatio?: string;
  steps?: number;
  isEditing?: boolean;
  hasReferenceImage?: boolean;
  callerKey?: string;
}

export interface CloudflareFluxUsageInfo {
  remaining?: number;
  limit?: number;
  resetAt?: string;
  retryAfterSeconds?: number;
  source: "cloudflare_headers" | "cloudflare_response";
}

export interface CloudflareFluxGenerateResult {
  success: true;
  imageUrl: string;
  isBase64: true;
  mimeType: string;
  providerUsed: "Cloudflare FLUX.1 Schnell";
  modelUsed: typeof CLOUDFLARE_FLUX_MODEL;
  aspectRatio: "1:1";
  requestedAspectRatio?: string;
  width: 1024;
  height: 1024;
  steps: number;
  aspectRatioNote?: string;
  usage?: CloudflareFluxUsageInfo;
}

export class CloudflareFluxServiceError extends Error {
  statusCode: number;
  code:
    | "CLOUDFLARE_NOT_CONFIGURED"
    | "CLOUDFLARE_AUTH_ERROR"
    | "INVALID_PROMPT"
    | "INVALID_PARAMETERS"
    | "UNSUPPORTED_CAPABILITY"
    | "QUOTA_EXHAUSTED"
    | "RATE_LIMITED"
    | "CLOUDFLARE_TIMEOUT"
    | "CLOUDFLARE_API_ERROR"
    | "INVALID_RESPONSE";
  usage?: CloudflareFluxUsageInfo;

  constructor(
    message: string,
    statusCode: number,
    code: CloudflareFluxServiceError["code"],
    usage?: CloudflareFluxUsageInfo
  ) {
    super(message);
    this.name = "CloudflareFluxServiceError";
    this.statusCode = statusCode;
    this.code = code;
    this.usage = usage;
  }
}

const MAX_PROMPT_LENGTH = 2048;
const MIN_STEPS = 1;
const MAX_STEPS = 8;
const DEFAULT_STEPS = 4;
const REQUEST_TIMEOUT_MS = 45000;

let quotaExhaustedUntilMs = 0;
let lastObservedUsage: CloudflareFluxUsageInfo | null = null;
const inFlightRequests = new Map<string, Promise<CloudflareFluxGenerateResult>>();

function getCloudflareCredentials(): { accountId: string; apiToken: string } | null {
  const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || "").trim();
  const apiToken = (process.env.CLOUDFLARE_API_TOKEN || "").trim();
  if (!accountId || !apiToken) return null;
  return { accountId, apiToken };
}

function detectImageMimeFromBase64(b64: string): string {
  const head = b64.slice(0, 12);
  if (head.startsWith("iVBORw0KGgo")) return "image/png";
  if (head.startsWith("/9j/")) return "image/jpeg";
  if (head.startsWith("UklGR")) return "image/webp";
  if (head.startsWith("R0lGOD")) return "image/gif";
  return "image/jpeg";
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
  return null;
}

function parseUsageFromHeaders(headers: Headers): CloudflareFluxUsageInfo | undefined {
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

  const info: CloudflareFluxUsageInfo = {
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

export function getCloudflareFluxStatus(): {
  configured: boolean;
  available: boolean;
  model: typeof CLOUDFLARE_FLUX_MODEL;
  provider: "Cloudflare FLUX.1 Schnell";
  quotaExhausted: boolean;
  quotaResetAt: string | null;
  statusText: string;
  usage: CloudflareFluxUsageInfo | null;
  capabilities: {
    textToImage: true;
    imageEditing: false;
    referenceImage: false;
    customDimensions: false;
    nativeAspectRatio: "1:1";
    nativeDimensions: { width: 1024; height: 1024 };
    supportedSteps: { min: number; max: number; default: number };
    maxPromptLength: number;
  };
} {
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
    statusText = "✅ Working (Cloudflare FLUX.1 Schnell)";
  }

  return {
    configured,
    available: configured && !quotaExhausted,
    model: CLOUDFLARE_FLUX_MODEL,
    provider: "Cloudflare FLUX.1 Schnell",
    quotaExhausted,
    quotaResetAt: quotaExhausted ? new Date(quotaExhaustedUntilMs).toISOString() : null,
    statusText,
    usage: lastObservedUsage,
    capabilities: {
      textToImage: true,
      imageEditing: false,
      referenceImage: false,
      customDimensions: false,
      nativeAspectRatio: "1:1",
      nativeDimensions: { width: 1024, height: 1024 },
      supportedSteps: { min: MIN_STEPS, max: MAX_STEPS, default: DEFAULT_STEPS },
      maxPromptLength: MAX_PROMPT_LENGTH,
    },
  };
}

/**
 * Exposed purely for unit/route testing of quota-exhaustion and state reset without hitting paid endpoints.
 */
export function _resetCloudflareFluxRuntimeStateForTest(): void {
  quotaExhaustedUntilMs = 0;
  lastObservedUsage = null;
  inFlightRequests.clear();
}

export async function generateCloudflareFluxImage(
  params: CloudflareFluxGenerateParams
): Promise<CloudflareFluxGenerateResult> {
  if (params.isEditing || params.hasReferenceImage) {
    throw new CloudflareFluxServiceError(
      "Cloudflare FLUX (@cf/black-forest-labs/flux-1-schnell) only supports text-to-image generation and does not support image editing or reference-image inputs.",
      400,
      "UNSUPPORTED_CAPABILITY"
    );
  }

  if (typeof params.prompt !== "string" || !params.prompt.trim()) {
    throw new CloudflareFluxServiceError(
      "Prompt is required and must be a non-empty string.",
      400,
      "INVALID_PROMPT"
    );
  }

  const trimmedPrompt = params.prompt.trim();
  if (trimmedPrompt.length > MAX_PROMPT_LENGTH) {
    throw new CloudflareFluxServiceError(
      `Prompt exceeds Cloudflare FLUX maximum length of ${MAX_PROMPT_LENGTH} characters (received ${trimmedPrompt.length}).`,
      400,
      "INVALID_PROMPT"
    );
  }

  let resolvedSteps = DEFAULT_STEPS;
  if (params.steps !== undefined && params.steps !== null) {
    const numSteps = Number(params.steps);
    if (!Number.isInteger(numSteps) || numSteps < MIN_STEPS || numSteps > MAX_STEPS) {
      throw new CloudflareFluxServiceError(
        `Invalid steps parameter (${params.steps}). Cloudflare FLUX supports an integer between ${MIN_STEPS} and ${MAX_STEPS}.`,
        400,
        "INVALID_PARAMETERS"
      );
    }
    resolvedSteps = numSteps;
  }

  const creds = getCloudflareCredentials();
  if (!creds) {
    throw new CloudflareFluxServiceError(
      "Cloudflare FLUX is not configured on the server. Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in server environment variables.",
      503,
      "CLOUDFLARE_NOT_CONFIGURED"
    );
  }

  const now = Date.now();
  if (quotaExhaustedUntilMs > now) {
    throw new CloudflareFluxServiceError(
      `Cloudflare Workers AI daily free Neurons allowance is exhausted until ${new Date(
        quotaExhaustedUntilMs
      ).toUTCString()}. No automatic paid fallback was triggered.`,
      429,
      "QUOTA_EXHAUSTED",
      lastObservedUsage || undefined
    );
  }

  const dedupeKey = `${params.callerKey || "anon"}::${resolvedSteps}::${trimmedPrompt}`;
  const existingInFlight = inFlightRequests.get(dedupeKey);
  if (existingInFlight) {
    return existingInFlight;
  }

  const runPromise = (async (): Promise<CloudflareFluxGenerateResult> => {
    const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(
      creds.accountId
    )}/ai/run/${CLOUDFLARE_FLUX_MODEL}`;

    let cfResponse: Response;
    try {
      // Single non-retried request to protect free daily Neurons quota
      cfResponse = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${creds.apiToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          prompt: trimmedPrompt,
          steps: resolvedSteps,
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (netErr: any) {
      if (netErr?.name === "AbortError" || netErr?.name === "TimeoutError") {
        throw new CloudflareFluxServiceError(
          "Cloudflare FLUX request timed out before returning an image. Please try again.",
          504,
          "CLOUDFLARE_TIMEOUT"
        );
      }
      throw new CloudflareFluxServiceError(
        `Unable to reach Cloudflare Workers AI API: ${netErr?.message || "Network error"}`,
        502,
        "CLOUDFLARE_API_ERROR"
      );
    }

    const headerUsage = parseUsageFromHeaders(cfResponse.headers);
    const contentType = (cfResponse.headers.get("content-type") || "").toLowerCase();

    if (!cfResponse.ok) {
      let errMessage = `Cloudflare FLUX request failed (HTTP ${cfResponse.status}).`;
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
        throw new CloudflareFluxServiceError(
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
        throw new CloudflareFluxServiceError(
          isDailyQuota
            ? "Cloudflare Workers AI daily free Neurons quota is exhausted. No paid API fallback was used. Please try again after quota reset or select another image provider."
            : "Cloudflare Workers AI rate limit reached. Please wait briefly before generating another image.",
          429,
          isDailyQuota ? "QUOTA_EXHAUSTED" : "RATE_LIMITED",
          headerUsage
        );
      }

      if (cfResponse.status === 400 || cfResponse.status === 422) {
        throw new CloudflareFluxServiceError(
          `Cloudflare FLUX rejected the request parameters: ${errMessage}`,
          400,
          "INVALID_PARAMETERS",
          headerUsage
        );
      }

      throw new CloudflareFluxServiceError(
        `Cloudflare FLUX API error (HTTP ${cfResponse.status}): ${errMessage}`,
        cfResponse.status >= 500 ? 502 : cfResponse.status,
        "CLOUDFLARE_API_ERROR",
        headerUsage
      );
    }

    const requestedRatio = typeof params.aspectRatio === "string" && params.aspectRatio.trim() ? params.aspectRatio.trim() : undefined;
    const aspectRatioNote =
      requestedRatio && requestedRatio !== "1:1" && requestedRatio.toLowerCase() !== "auto"
        ? `Cloudflare FLUX (@cf/black-forest-labs/flux-1-schnell) generates native 1:1 (1024×1024) images; custom ${requestedRatio} dimensions are not exposed by this model.`
        : undefined;

    if (contentType.includes("application/json")) {
      let json: any;
      try {
        json = await cfResponse.json();
      } catch {
        throw new CloudflareFluxServiceError(
          "Cloudflare FLUX returned malformed JSON.",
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
          throw new CloudflareFluxServiceError(
            "Cloudflare Workers AI daily free Neurons quota is exhausted. No paid API fallback was used.",
            429,
            "QUOTA_EXHAUSTED",
            headerUsage
          );
        }
        if (isAuthErrorMessage(String(msg), cfCode)) {
          throw new CloudflareFluxServiceError(
            "Cloudflare authentication failed. Please verify CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN on the server.",
            401,
            "CLOUDFLARE_AUTH_ERROR",
            headerUsage
          );
        }
        throw new CloudflareFluxServiceError(String(msg), 502, "CLOUDFLARE_API_ERROR", headerUsage);
      }

      const rawBase64 =
        typeof json?.result?.image === "string"
          ? json.result.image
          : typeof json?.image === "string"
          ? json.image
          : "";

      if (!rawBase64.trim()) {
        throw new CloudflareFluxServiceError(
          "Cloudflare FLUX succeeded but returned no image data.",
          502,
          "INVALID_RESPONSE",
          headerUsage
        );
      }

      const cleanB64 = rawBase64.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, "").trim();
      const mimeType = detectImageMimeFromBase64(cleanB64);

      return {
        success: true,
        imageUrl: `data:${mimeType};base64,${cleanB64}`,
        isBase64: true,
        mimeType,
        providerUsed: "Cloudflare FLUX.1 Schnell",
        modelUsed: CLOUDFLARE_FLUX_MODEL,
        aspectRatio: "1:1",
        ...(requestedRatio ? { requestedAspectRatio: requestedRatio } : {}),
        width: 1024,
        height: 1024,
        steps: resolvedSteps,
        ...(aspectRatioNote ? { aspectRatioNote } : {}),
        ...(headerUsage ? { usage: headerUsage } : {}),
      };
    }

    if (contentType.startsWith("image/") || contentType.includes("application/octet-stream")) {
      const buf = Buffer.from(await cfResponse.arrayBuffer());
      if (!buf.length) {
        throw new CloudflareFluxServiceError(
          "Cloudflare FLUX returned an empty binary image response.",
          502,
          "INVALID_RESPONSE",
          headerUsage
        );
      }
      const detectedMime = detectImageMimeFromBytes(buf);
      const mimeType = contentType.startsWith("image/")
        ? contentType.split(";")[0].trim()
        : detectedMime || "image/jpeg";

      if (!detectedMime && !contentType.startsWith("image/")) {
        throw new CloudflareFluxServiceError(
          "Cloudflare FLUX returned an unrecognized binary payload.",
          502,
          "INVALID_RESPONSE",
          headerUsage
        );
      }

      return {
        success: true,
        imageUrl: `data:${mimeType};base64,${buf.toString("base64")}`,
        isBase64: true,
        mimeType,
        providerUsed: "Cloudflare FLUX.1 Schnell",
        modelUsed: CLOUDFLARE_FLUX_MODEL,
        aspectRatio: "1:1",
        ...(requestedRatio ? { requestedAspectRatio: requestedRatio } : {}),
        width: 1024,
        height: 1024,
        steps: resolvedSteps,
        ...(aspectRatioNote ? { aspectRatioNote } : {}),
        ...(headerUsage ? { usage: headerUsage } : {}),
      };
    }

    throw new CloudflareFluxServiceError(
      `Cloudflare FLUX returned an unexpected response type (${contentType || "unknown"}).`,
      502,
      "INVALID_RESPONSE",
      headerUsage
    );
  })();

  inFlightRequests.set(dedupeKey, runPromise);
  try {
    return await runPromise;
  } finally {
    inFlightRequests.delete(dedupeKey);
  }
}
