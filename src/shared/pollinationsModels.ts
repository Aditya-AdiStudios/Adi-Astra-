export const POLLINATIONS_DEFAULT_MODEL = "sana" as const;
export const POLLINATIONS_CLASSIC_ENDPOINT = "https://image.pollinations.ai/prompt";
export const POLLINATIONS_CLASSIC_MODELS_ENDPOINT = "https://image.pollinations.ai/models";
export const POLLINATIONS_GEN_BASE_URL = "https://gen.pollinations.ai";
export const POLLINATIONS_GEN_MODELS_ENDPOINT = "https://gen.pollinations.ai/image/models";
export const POLLINATIONS_SANA_MAX_AREA = 768 * 768; // 589,824 px
export const POLLINATIONS_SANA_COOLDOWN_SECONDS = 45;

export type PollinationsPricingTier = "free" | "quest" | "paid";

export interface PollinationsPricingMap {
  currency?: string;
  promptTextTokens?: string | number;
  promptCachedTokens?: string | number;
  promptImageTokens?: string | number;
  completionImageTokens?: string | number;
  [key: string]: string | number | undefined;
}

export interface PollinationsPricingVariant {
  name?: string;
  label?: string;
  description?: string;
  pricing?: PollinationsPricingMap;
}

export interface PollinationsRawCatalogModel {
  name: string;
  aliases?: string[];
  category?: string;
  publisher?: string;
  community?: boolean;
  pricing?: PollinationsPricingMap;
  pricing_variants?: PollinationsPricingVariant[];
  pricing_adjustments?: Array<{ name?: string; price?: string | number; label?: string; currency?: string }>;
  resolutions?: string[];
  title?: string;
  description?: string;
  input_modalities?: string[];
  output_modalities?: string[];
  supported_endpoints?: string[];
  max_reference_images?: number;
  paid_only?: boolean;
  flat_rate?: boolean;
  health?: { status?: string; success_rate?: number | null; requests?: number; listed?: boolean };
}

export interface PollinationsModelInfo {
  id: string;
  title: string;
  description: string;
  publisher?: string;
  community: boolean;
  source: "classic" | "gen";
  tier: PollinationsPricingTier;
  isVerifiedFree: boolean;
  paidOnly: boolean;
  hasSurcharges: boolean;
  priceLabel: string;
  pricing?: PollinationsPricingMap;
  resolutions: string[];
  supportsEditing: boolean;
  maxReferenceImages: number;
  healthStatus?: string;
  limitations?: string[];
}

export interface PollinationsAspectRatioPreset {
  ratio: string;
  label: string;
  width: number;
  height: number;
}

export const POLLINATIONS_ASPECT_RATIOS: PollinationsAspectRatioPreset[] = [
  { ratio: "1:1", label: "1:1 Square", width: 768, height: 768 },
  { ratio: "16:9", label: "16:9 Landscape", width: 768, height: 432 },
  { ratio: "9:16", label: "9:16 Portrait", width: 432, height: 768 },
  { ratio: "4:3", label: "4:3 Standard", width: 768, height: 576 },
  { ratio: "3:4", label: "3:4 Vertical", width: 576, height: 768 },
  { ratio: "3:2", label: "3:2 Photo", width: 768, height: 512 },
  { ratio: "2:3", label: "2:3 Portrait", width: 512, height: 768 },
  { ratio: "4:5", label: "4:5 Social", width: 640, height: 800 },
  { ratio: "5:4", label: "5:4 Classic", width: 800, height: 640 },
  { ratio: "21:9", label: "21:9 Ultrawide", width: 768, height: 328 },
];

/**
 * Clamp and scale requested width/height so total pixel area never exceeds
 * Pollinations Classic Sana's 768x768 area budget while preserving aspect ratio.
 */
export function scalePollinationsDimensions(
  aspectRatio?: string,
  requestedWidth?: number,
  requestedHeight?: number,
  maxArea: number = POLLINATIONS_SANA_MAX_AREA
): { width: number; height: number; aspectRatio: string; scaledDown: boolean } {
  let w = 768;
  let h = 768;
  let resolvedRatio = "1:1";

  if (
    typeof requestedWidth === "number" &&
    Number.isFinite(requestedWidth) &&
    requestedWidth > 0 &&
    typeof requestedHeight === "number" &&
    Number.isFinite(requestedHeight) &&
    requestedHeight > 0
  ) {
    w = requestedWidth;
    h = requestedHeight;
    resolvedRatio = aspectRatio && aspectRatio.trim() ? aspectRatio.trim() : `${Math.round(w)}:${Math.round(h)}`;
  } else if (aspectRatio && aspectRatio.trim()) {
    const clean = aspectRatio.trim().replace(/\s+/g, "");
    const parts = clean.split(/[:/xX]/);
    if (parts.length === 2) {
      const rw = parseFloat(parts[0]);
      const rh = parseFloat(parts[1]);
      if (Number.isFinite(rw) && Number.isFinite(rh) && rw > 0 && rh > 0) {
        const scale = Math.sqrt(maxArea / (rw * rh));
        w = rw * scale;
        h = rh * scale;
        resolvedRatio = `${rw}:${rh}`;
      }
    }
  }

  let scaledDown = false;
  if (w * h > maxArea) {
    const shrink = Math.sqrt(maxArea / (w * h));
    w *= shrink;
    h *= shrink;
    scaledDown = true;
  }

  // Round to nearest multiple of 8 while staying strictly within maxArea
  let width = Math.max(256, Math.round(w / 8) * 8);
  let height = Math.max(256, Math.round(h / 8) * 8);
  while (width * height > maxArea && (width > 256 || height > 256)) {
    if (width >= height && width > 256) width -= 8;
    else if (height > 256) height -= 8;
    else break;
    scaledDown = true;
  }

  return { width, height, aspectRatio: resolvedRatio, scaledDown };
}

function parseNumericPrice(val: unknown): number {
  if (val === undefined || val === null || val === "") return 0;
  const num = typeof val === "number" ? val : Number(String(val).trim());
  return Number.isFinite(num) ? num : NaN;
}

function hasNonZeroPrice(pricing?: PollinationsPricingMap): { anyNonZero: boolean; invalid: boolean; primaryAmount: number } {
  if (!pricing || typeof pricing !== "object") {
    return { anyNonZero: false, invalid: true, primaryAmount: 0 };
  }
  let anyNonZero = false;
  let invalid = false;
  let numericFieldsSeen = 0;
  let primaryAmount = 0;

  for (const [key, rawVal] of Object.entries(pricing)) {
    if (key === "currency") continue;
    const parsed = parseNumericPrice(rawVal);
    if (Number.isNaN(parsed)) {
      invalid = true;
      continue;
    }
    numericFieldsSeen += 1;
    if (parsed > 0) {
      anyNonZero = true;
      if (key === "completionImageTokens" || primaryAmount === 0) {
        primaryAmount = parsed;
      }
    }
  }

  if (numericFieldsSeen === 0) {
    return { anyNonZero: false, invalid: true, primaryAmount: 0 };
  }

  return { anyNonZero, invalid, primaryAmount };
}

function formatPriceNumber(n: number): string {
  if (n >= 0.01) return String(Number(n.toFixed(4)));
  if (n >= 0.0001) return String(Number(n.toFixed(6)));
  return n.toExponential(2);
}

/**
 * Strictly classify a catalogue model's pricing using actual API metadata.
 * Never assume a model is free based on its name.
 */
export function classifyPollinationsModel(
  raw: PollinationsRawCatalogModel,
  freeEndpointIds: Set<string>
): PollinationsModelInfo {
  const paidOnly = Boolean(raw.paid_only);
  const hasSurcharges = Array.isArray(raw.pricing_adjustments) && raw.pricing_adjustments.length > 0;
  const baseCheck = hasNonZeroPrice(raw.pricing);

  let variantNonZero = false;
  let variantInvalid = false;
  if (Array.isArray(raw.pricing_variants)) {
    for (const v of raw.pricing_variants) {
      if (!v?.pricing) continue;
      const vc = hasNonZeroPrice(v.pricing);
      if (vc.anyNonZero) variantNonZero = true;
      if (vc.invalid) variantInvalid = true;
    }
  }

  const listedInFreeEndpoint =
    freeEndpointIds.has(raw.name) ||
    (Array.isArray(raw.aliases) && raw.aliases.some((a) => freeEndpointIds.has(a)));

  const isStrictlyZeroPrice =
    !paidOnly &&
    !hasSurcharges &&
    !baseCheck.anyNonZero &&
    !baseCheck.invalid &&
    !variantNonZero &&
    !variantInvalid;

  const isVerifiedFree = listedInFreeEndpoint && isStrictlyZeroPrice;
  const tier: PollinationsPricingTier = isVerifiedFree
    ? "free"
    : paidOnly || hasSurcharges
      ? "paid"
      : "quest";

  const currency = raw.pricing?.currency || "pollen";
  let priceLabel = "Unknown pricing";
  if (isVerifiedFree) {
    priceLabel = "Free ($0, verified)";
  } else if (baseCheck.anyNonZero) {
    const suffix = hasSurcharges ? " + surcharge" : "";
    priceLabel = `${formatPriceNumber(baseCheck.primaryAmount)} ${currency}${suffix}`;
  } else if (paidOnly) {
    priceLabel = hasSurcharges ? "Paid (+ surcharge)" : "Paid balance required";
  } else if (tier === "quest") {
    priceLabel = "Quest / Pollen balance";
  }

  const supportsEditing =
    Array.isArray(raw.input_modalities) &&
    raw.input_modalities.includes("image") &&
    Number(raw.max_reference_images || 0) > 0;

  return {
    id: raw.name,
    title: (raw.title || raw.name).trim(),
    description: (raw.description || "").trim(),
    publisher: raw.publisher,
    community: Boolean(raw.community),
    source: "gen",
    tier,
    isVerifiedFree,
    paidOnly,
    hasSurcharges,
    priceLabel,
    pricing: raw.pricing,
    resolutions: Array.isArray(raw.resolutions) ? raw.resolutions.filter((r) => typeof r === "string") : [],
    supportsEditing,
    maxReferenceImages: Number(raw.max_reference_images || 0),
    healthStatus: raw.health?.status,
  };
}

export function getClassicSanaModelInfo(): PollinationsModelInfo {
  return {
    id: POLLINATIONS_DEFAULT_MODEL,
    title: "Sana (Classic Free)",
    description: "Official Pollinations Classic free text-to-image engine (no API key required).",
    publisher: "Pollinations AI",
    community: false,
    source: "classic",
    tier: "free",
    isVerifiedFree: true,
    paidOnly: false,
    hasSurcharges: false,
    priceLabel: "Free (1 img / 45s per IP)",
    resolutions: [],
    supportsEditing: false,
    maxReferenceImages: 0,
    healthStatus: "healthy",
    limitations: [
      "1 image every 45 seconds per IP network.",
      "Output area is scaled within 768 × 768 px while preserving aspect ratio.",
      "Pollinations watermark may be present.",
      "Text-to-image only (no native image editing).",
    ],
  };
}
