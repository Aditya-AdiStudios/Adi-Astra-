import {
  classifyPollinationsModel,
  getClassicSanaModelInfo,
  POLLINATIONS_CLASSIC_ENDPOINT,
  POLLINATIONS_DEFAULT_MODEL,
  POLLINATIONS_GEN_BASE_URL,
  POLLINATIONS_GEN_MODELS_ENDPOINT,
  POLLINATIONS_SANA_COOLDOWN_SECONDS,
  POLLINATIONS_SANA_MAX_AREA,
  scalePollinationsDimensions,
  type PollinationsModelInfo,
  type PollinationsRawCatalogModel,
} from "../../shared/pollinationsModels.js";
import { sanitizePromptForImage } from "../core/aiClients.js";

const CATALOG_TTL_MS = 5 * 60 * 1000;
const CATALOG_TIMEOUT_MS = 12_000;
const GENERATE_TIMEOUT_MS = 45_000;
const MAX_PROMPT_LENGTH = 900;

export type PollinationsErrorCode =
  | "FREE_LIMIT"
  | "RATE_LIMITED"
  | "FORBIDDEN_MODEL"
  | "AUTH_REQUIRED"
  | "INVALID_PROMPT"
  | "UNSUPPORTED_CAPABILITY"
  | "PAID_MODEL_BLOCKED"
  | "TIMEOUT"
  | "UPSTREAM_ERROR"
  | "INVALID_IMAGE";

export class PollinationsImageServiceError extends Error {
  statusCode: number;
  code: PollinationsErrorCode;
  retryAfterSeconds?: number;
  fixUrl?: string;

  constructor(
    message: string,
    statusCode: number,
    code: PollinationsErrorCode,
    options?: { retryAfterSeconds?: number; fixUrl?: string }
  ) {
    super(message);
    this.name = "PollinationsImageServiceError";
    this.statusCode = statusCode;
    this.code = code;
    this.retryAfterSeconds = options?.retryAfterSeconds;
    this.fixUrl = options?.fixUrl;
  }
}

export interface PollinationsCatalogResult {
  success: true;
  defaultModel: typeof POLLINATIONS_DEFAULT_MODEL;
  classicEndpoint: string;
  genBaseUrl: string;
  hasServerKey: boolean;
  hasUserKey: boolean;
  fetchedAt: number;
  genFreeEndpointCount: number;
  verifiedFreeModels: PollinationsModelInfo[];
  questModels: PollinationsModelInfo[];
  paidModels: PollinationsModelInfo[];
  models: PollinationsModelInfo[];
  catalogueWarning?: string;
}

export interface PollinationsGenerateParams {
  prompt: string;
  model?: string;
  aspectRatio?: string;
  width?: number;
  height?: number;
  resolution?: string;
  seed?: number;
  userApiKey?: string;
  isEditing?: boolean;
  hasReferenceImage?: boolean;
  allowPaidModel?: boolean;
}

export interface PollinationsGenerateResult {
  success: true;
  imageUrl: string;
  isBase64: true;
  mimeType: string;
  providerUsed: string;
  modelUsed: string;
  tier: "free" | "quest" | "paid";
  source: "classic" | "gen";
  aspectRatio: string;
  width: number;
  height: number;
  seed: number;
  scaledDown?: boolean;
  watermarkNotice?: string;
  rateLimitNote?: string;
}

let cachedCatalog: Omit<PollinationsCatalogResult, "hasServerKey" | "hasUserKey"> | null = null;
let cachedCatalogAt = 0;

function detectImageMimeFromBytes(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "image/png";
  if (
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  if (buf.subarray(0, 4).toString("ascii") === "GIF8") return "image/gif";
  return null;
}

function parseRetryAfterSeconds(headers: Headers, fallbackMessage?: string): number | undefined {
  const raw = headers.get("retry-after");
  if (raw && raw.trim()) {
    const asNumber = Number(raw.trim());
    if (Number.isFinite(asNumber) && asNumber > 0) {
      return Math.ceil(asNumber);
    }
    const asDate = Date.parse(raw.trim());
    if (!Number.isNaN(asDate)) {
      const delta = Math.ceil((asDate - Date.now()) / 1000);
      if (delta > 0) return delta;
    }
  }
  if (fallbackMessage) {
    const match = fallbackMessage.match(/retry\s+after\s+(\d+)\s*s/i);
    if (match) return Math.max(1, parseInt(match[1], 10));
  }
  return undefined;
}

function resolveServerOrUserKey(userApiKey?: string): { apiKey: string; keySource: "user" | "server" | "none" } {
  const trimmedUser = typeof userApiKey === "string" ? userApiKey.trim() : "";
  if (trimmedUser) return { apiKey: trimmedUser, keySource: "user" };
  const serverKey = (process.env.POLLINATIONS_API_KEY || "").trim();
  if (serverKey) return { apiKey: serverKey, keySource: "server" };
  return { apiKey: "", keySource: "none" };
}

function isSafeModelId(modelId: string): boolean {
  return /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,120}$/.test(modelId);
}

export function getPollinationsStatus(userApiKey?: string) {
  const hasServerKey = Boolean((process.env.POLLINATIONS_API_KEY || "").trim());
  const hasUserKey = Boolean(typeof userApiKey === "string" && userApiKey.trim());
  return {
    available: true,
    defaultModel: POLLINATIONS_DEFAULT_MODEL,
    classicEndpoint: POLLINATIONS_CLASSIC_ENDPOINT,
    genBaseUrl: POLLINATIONS_GEN_BASE_URL,
    hasServerKey,
    hasUserKey,
    authenticatedAvailable: hasServerKey || hasUserKey,
    maxArea: POLLINATIONS_SANA_MAX_AREA,
    cooldownSeconds: POLLINATIONS_SANA_COOLDOWN_SECONDS,
    statusText: "✅ Working (Sana Free)",
  };
}

export async function discoverPollinationsModels(options?: {
  forceRefresh?: boolean;
  userApiKey?: string;
}): Promise<PollinationsCatalogResult> {
  const hasServerKey = Boolean((process.env.POLLINATIONS_API_KEY || "").trim());
  const hasUserKey = Boolean(typeof options?.userApiKey === "string" && options.userApiKey.trim());

  if (!options?.forceRefresh && cachedCatalog && Date.now() - cachedCatalogAt < CATALOG_TTL_MS) {
    return { ...cachedCatalog, hasServerKey, hasUserKey };
  }

  const classicSana = getClassicSanaModelInfo();
  let catalogueWarning: string | undefined;
  let genFreeEndpointCount = 0;
  const discovered: PollinationsModelInfo[] = [];

  try {
    const [freeRes, allRes] = await Promise.all([
      fetch(`${POLLINATIONS_GEN_MODELS_ENDPOINT}?free=true`, {
        headers: { Accept: "application/json", "User-Agent": "AdiAI/2.0" },
        signal: AbortSignal.timeout(CATALOG_TIMEOUT_MS),
      }),
      fetch(POLLINATIONS_GEN_MODELS_ENDPOINT, {
        headers: { Accept: "application/json", "User-Agent": "AdiAI/2.0" },
        signal: AbortSignal.timeout(CATALOG_TIMEOUT_MS),
      }),
    ]);

    const freeIds = new Set<string>();
    if (freeRes.ok) {
      const freeJson = await freeRes.json().catch(() => []);
      if (Array.isArray(freeJson)) {
        genFreeEndpointCount = freeJson.length;
        for (const item of freeJson) {
          if (typeof item === "string" && item.trim()) freeIds.add(item.trim());
          else if (item && typeof item === "object" && typeof item.name === "string" && item.name.trim()) {
            freeIds.add(item.name.trim());
          }
        }
      }
    } else {
      catalogueWarning = `Pollinations free-model check returned HTTP ${freeRes.status}. Retaining Classic Sana as the verified free option.`;
    }

    if (allRes.ok) {
      const allJson = await allRes.json().catch(() => null);
      if (Array.isArray(allJson)) {
        const seen = new Set<string>();
        for (const raw of allJson as PollinationsRawCatalogModel[]) {
          if (!raw || typeof raw !== "object" || typeof raw.name !== "string" || !raw.name.trim()) continue;
          if (!isSafeModelId(raw.name)) continue;
          const isImageCategory = !raw.category || raw.category === "image";
          const outputsImage =
            !Array.isArray(raw.output_modalities) || raw.output_modalities.includes("image");
          if (!isImageCategory || !outputsImage) continue;
          if (seen.has(raw.name)) continue;
          seen.add(raw.name);
          discovered.push(classifyPollinationsModel(raw, freeIds));
        }
      } else if (!catalogueWarning) {
        catalogueWarning = "Pollinations model catalogue returned an unexpected format. Retaining Classic Sana.";
      }
    } else {
      catalogueWarning = `Pollinations model catalogue returned HTTP ${allRes.status}. Retaining Classic Sana as the free option.`;
    }
  } catch (err: any) {
    catalogueWarning =
      err?.name === "TimeoutError" || err?.name === "AbortError"
        ? "Pollinations model catalogue timed out. Retaining Classic Sana as the free option."
        : "Could not reach the Pollinations model catalogue right now. Retaining Classic Sana as the free option.";
  }

  // Sort strictly: verified free first, then Quest (official before community), then Paid
  const genFree = discovered.filter((m) => m.isVerifiedFree);
  const questModels = discovered
    .filter((m) => !m.isVerifiedFree && m.tier === "quest")
    .sort((a, b) => Number(a.community) - Number(b.community) || a.title.localeCompare(b.title));
  const paidModels = discovered
    .filter((m) => !m.isVerifiedFree && m.tier === "paid")
    .sort((a, b) => Number(a.community) - Number(b.community) || a.title.localeCompare(b.title));

  const verifiedFreeModels = [classicSana, ...genFree];
  const models = [...verifiedFreeModels, ...questModels, ...paidModels];

  const payload = {
    success: true as const,
    defaultModel: POLLINATIONS_DEFAULT_MODEL,
    classicEndpoint: POLLINATIONS_CLASSIC_ENDPOINT,
    genBaseUrl: POLLINATIONS_GEN_BASE_URL,
    fetchedAt: Date.now(),
    genFreeEndpointCount,
    verifiedFreeModels,
    questModels,
    paidModels,
    models,
    ...(catalogueWarning ? { catalogueWarning } : {}),
  };

  // Cache only when catalogue fetch succeeded cleanly so transient failures recover immediately
  if (!catalogueWarning) {
    cachedCatalog = payload;
    cachedCatalogAt = Date.now();
  }

  return { ...payload, hasServerKey, hasUserKey };
}

function extractUpstreamErrorMessage(bodyText: string, status: number): { message: string; code?: string; fixUrl?: string } {
  const trimmed = (bodyText || "").trim();
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      const errObj = parsed?.error;
      if (errObj && typeof errObj === "object") {
        return {
          message: typeof errObj.message === "string" && errObj.message.trim() ? errObj.message.trim() : `Pollinations returned HTTP ${status}.`,
          code: typeof errObj.code === "string" ? errObj.code : undefined,
          fixUrl: typeof errObj.fixUrl === "string" ? errObj.fixUrl : undefined,
        };
      }
      if (typeof parsed?.message === "string" && parsed.message.trim()) {
        return { message: parsed.message.trim() };
      }
      if (typeof parsed?.error === "string" && parsed.error.trim()) {
        return { message: parsed.error.trim() };
      }
    } catch {
      // ignore JSON parse failure
    }
  }
  return { message: `Pollinations returned HTTP ${status}.` };
}

export async function generatePollinationsImage(
  params: PollinationsGenerateParams
): Promise<PollinationsGenerateResult> {
  const rawPrompt = typeof params.prompt === "string" ? params.prompt.trim() : "";
  if (!rawPrompt) {
    throw new PollinationsImageServiceError("Please enter a prompt to generate an image.", 400, "INVALID_PROMPT");
  }

  const cleanPrompt = sanitizePromptForImage(rawPrompt, MAX_PROMPT_LENGTH);
  if (!cleanPrompt) {
    throw new PollinationsImageServiceError("Please enter a valid image prompt.", 400, "INVALID_PROMPT");
  }

  const requestedModel = (params.model || POLLINATIONS_DEFAULT_MODEL).trim() || POLLINATIONS_DEFAULT_MODEL;
  if (!isSafeModelId(requestedModel)) {
    throw new PollinationsImageServiceError("Invalid Pollinations model ID.", 400, "FORBIDDEN_MODEL");
  }

  const isClassicSana = requestedModel.toLowerCase() === POLLINATIONS_DEFAULT_MODEL;

  if (isClassicSana && (params.isEditing || params.hasReferenceImage)) {
    throw new PollinationsImageServiceError(
      "Pollinations Classic Sana only supports text-to-image generation and does not support native image editing or reference images.",
      400,
      "UNSUPPORTED_CAPABILITY"
    );
  }

  const seed =
    typeof params.seed === "number" && Number.isFinite(params.seed) && params.seed >= 0
      ? Math.floor(params.seed)
      : Math.floor(Math.random() * 2_147_483_647);

  let targetUrl = "";
  const requestHeaders: Record<string, string> = {
    Accept: "image/*, application/json",
    "User-Agent": "AdiAI/2.0",
  };
  let resolvedWidth = 768;
  let resolvedHeight = 768;
  let resolvedRatio = params.aspectRatio || "1:1";
  let scaledDown = false;
  let resolvedTier: "free" | "quest" | "paid" = "free";
  let source: "classic" | "gen" = "classic";

  if (isClassicSana) {
    const dims = scalePollinationsDimensions(
      params.aspectRatio,
      params.width,
      params.height,
      POLLINATIONS_SANA_MAX_AREA
    );
    resolvedWidth = dims.width;
    resolvedHeight = dims.height;
    resolvedRatio = dims.aspectRatio;
    scaledDown = dims.scaledDown;

    const search = new URLSearchParams({
      width: String(resolvedWidth),
      height: String(resolvedHeight),
      model: POLLINATIONS_DEFAULT_MODEL,
      seed: String(seed),
    });
    targetUrl = `${POLLINATIONS_CLASSIC_ENDPOINT}/${encodeURIComponent(cleanPrompt)}?${search.toString()}`;
  } else {
    const { apiKey } = resolveServerOrUserKey(params.userApiKey);
    const catalog = await discoverPollinationsModels({ userApiKey: params.userApiKey });
    const modelInfo = catalog.models.find((m) => m.id === requestedModel);

    if (!modelInfo) {
      throw new PollinationsImageServiceError(
        `Model "${requestedModel}" is not listed in the live Pollinations image model catalogue.`,
        403,
        "FORBIDDEN_MODEL"
      );
    }

    resolvedTier = modelInfo.tier;
    source = "gen";

    if (!modelInfo.isVerifiedFree) {
      if (!apiKey) {
        throw new PollinationsImageServiceError(
          `Model "${modelInfo.title}" requires a Pollinations API key (${modelInfo.priceLabel}). Connect your key or switch back to free Classic Sana.`,
          401,
          "AUTH_REQUIRED",
          { fixUrl: "https://enter.pollinations.ai/keys" }
        );
      }
      if (!params.allowPaidModel) {
        throw new PollinationsImageServiceError(
          `Model "${modelInfo.title}" is not free (${modelInfo.priceLabel}). Confirm paid/Quest usage explicitly before generating.`,
          402,
          "PAID_MODEL_BLOCKED",
          { fixUrl: "https://enter.pollinations.ai/keys" }
        );
      }
    }

    if (apiKey) {
      requestHeaders["Authorization"] = `Bearer ${apiKey}`;
    }

    const genDims = scalePollinationsDimensions(
      params.aspectRatio,
      params.width,
      params.height,
      1024 * 1024
    );
    resolvedWidth = genDims.width;
    resolvedHeight = genDims.height;
    resolvedRatio = genDims.aspectRatio;
    scaledDown = genDims.scaledDown;

    const search = new URLSearchParams({
      model: modelInfo.id,
      width: String(resolvedWidth),
      height: String(resolvedHeight),
      seed: String(seed),
    });
    if (params.resolution && modelInfo.resolutions.includes(params.resolution)) {
      search.set("resolution", params.resolution);
    }
    targetUrl = `${POLLINATIONS_GEN_BASE_URL}/image/${encodeURIComponent(cleanPrompt)}?${search.toString()}`;
  }

  let upstreamRes: Response;
  try {
    upstreamRes = await fetch(targetUrl, {
      method: "GET",
      headers: requestHeaders,
      signal: AbortSignal.timeout(GENERATE_TIMEOUT_MS),
    });
  } catch (err: any) {
    if (err?.name === "TimeoutError" || err?.name === "AbortError") {
      throw new PollinationsImageServiceError(
        "Pollinations image generation timed out. Please retry manually in a moment.",
        504,
        "TIMEOUT"
      );
    }
    throw new PollinationsImageServiceError(
      "Could not reach Pollinations AI right now. Please check your connection and retry manually.",
      502,
      "UPSTREAM_ERROR"
    );
  }

  if (!upstreamRes.ok) {
    const rawBody = await upstreamRes.text().catch(() => "");
    const parsedErr = extractUpstreamErrorMessage(rawBody, upstreamRes.status);
    const retryAfterSeconds = parseRetryAfterSeconds(upstreamRes.headers, parsedErr.message);

    if (upstreamRes.status === 402) {
      const waitHint = retryAfterSeconds ? ` Wait ${retryAfterSeconds}s before retrying.` : "";
      const isFreeLimit =
        parsedErr.code === "FREE_LIMIT" ||
        isClassicSana ||
        /free\s+limit|every\s+45\s*s/i.test(parsedErr.message);
      const message = isFreeLimit
        ? `Pollinations free limit reached (1 image every ${POLLINATIONS_SANA_COOLDOWN_SECONDS}s per network).${waitHint}`
        : `${parsedErr.message}${waitHint}`;
      throw new PollinationsImageServiceError(message, 402, "FREE_LIMIT", {
        retryAfterSeconds: retryAfterSeconds ?? (isClassicSana ? POLLINATIONS_SANA_COOLDOWN_SECONDS : undefined),
        fixUrl: parsedErr.fixUrl || "https://enter.pollinations.ai/keys",
      });
    }

    if (upstreamRes.status === 429) {
      const waitHint = retryAfterSeconds ? ` Retry after ${retryAfterSeconds}s.` : " Please wait before retrying.";
      throw new PollinationsImageServiceError(
        `Pollinations rate limit reached.${waitHint}`,
        429,
        "RATE_LIMITED",
        { retryAfterSeconds }
      );
    }

    if (upstreamRes.status === 401) {
      throw new PollinationsImageServiceError(
        "Invalid or missing Pollinations API key. Check your key or use free Classic Sana.",
        401,
        "AUTH_REQUIRED",
        { fixUrl: "https://enter.pollinations.ai/keys" }
      );
    }

    if (upstreamRes.status === 403) {
      throw new PollinationsImageServiceError(
        `Pollinations rejected model "${requestedModel}": ${parsedErr.message}`,
        403,
        "FORBIDDEN_MODEL"
      );
    }

    throw new PollinationsImageServiceError(
      parsedErr.message || `Pollinations upstream error (HTTP ${upstreamRes.status}). Please retry manually.`,
      upstreamRes.status >= 500 ? 502 : upstreamRes.status,
      "UPSTREAM_ERROR",
      { retryAfterSeconds }
    );
  }

  const rawContentType = (upstreamRes.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  const buf = Buffer.from(await upstreamRes.arrayBuffer());
  const detectedMime = detectImageMimeFromBytes(buf);

  if (!rawContentType.startsWith("image/") || !detectedMime) {
    throw new PollinationsImageServiceError(
      "Pollinations returned an invalid non-image response. No error file was saved; please retry manually.",
      502,
      "INVALID_IMAGE"
    );
  }

  const mimeType = rawContentType || detectedMime;
  const modelUsed = (upstreamRes.headers.get("x-model-used") || requestedModel).trim();
  const providerUsed = isClassicSana
    ? "Pollinations AI (sana)"
    : `Pollinations AI (${modelUsed})`;

  return {
    success: true,
    imageUrl: `data:${mimeType};base64,${buf.toString("base64")}`,
    isBase64: true,
    mimeType,
    providerUsed,
    modelUsed,
    tier: resolvedTier,
    source,
    aspectRatio: resolvedRatio,
    width: resolvedWidth,
    height: resolvedHeight,
    seed,
    ...(scaledDown ? { scaledDown: true } : {}),
    ...(isClassicSana
      ? {
          watermarkNotice: "Pollinations watermark may be present on free Classic Sana output.",
          rateLimitNote: `Free Classic Sana allows 1 image every ${POLLINATIONS_SANA_COOLDOWN_SECONDS}s per IP, scaled within 768×768 px.`,
        }
      : {}),
  };
}
