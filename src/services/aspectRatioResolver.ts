export interface UploadedImageMetadata {
  width: number;
  height: number;
  aspectRatio: string;
  orientation: "portrait" | "landscape" | "square";
}

export interface AspectRatioResolutionContext {
  uiSelectedRatio?: string;
  isEditing?: boolean;
  uploadedImageMetadata?: UploadedImageMetadata;
  lastConversationRatio?: string;
}

export type AspectRatioSource = "user" | "user_dimensions" | "ui_selector" | "uploaded_image" | "format_inference" | "conversation_context" | "default";

export interface ResolvedAspectRatio {
  ratio: string;
  source: AspectRatioSource;
  width?: number;
  height?: number;
  closestSupported?: string;
}

export interface ProviderCapabilities {
  supportsAspectRatio: boolean;
  supportedRatios: string[];
  supportsImageEditing: boolean;
  supportsOutpainting: boolean;
  supportsDimensions: boolean;
}

export const STANDARD_RATIOS = [
  "1:1",
  "16:9",
  "9:16",
  "4:3",
  "3:4",
  "3:2",
  "2:3",
  "21:9",
  "9:21",
  "5:4",
  "4:5"
] as const;

export const IMAGE_PROVIDER_CAPABILITIES: Record<string, ProviderCapabilities> = {
  "imagen-3.0-generate-002": {
    supportsAspectRatio: true,
    supportedRatios: ["1:1", "16:9", "9:16", "4:3", "3:4"],
    supportsImageEditing: true,
    supportsOutpainting: true,
    supportsDimensions: false,
  },
  "imagen-3.0-fast-generate-001": {
    supportsAspectRatio: true,
    supportedRatios: ["1:1", "16:9", "9:16", "4:3", "3:4"],
    supportsImageEditing: true,
    supportsOutpainting: true,
    supportsDimensions: false,
  },
  "gemini-3.1-flash-image": {
    supportsAspectRatio: true,
    supportedRatios: ["1:1", "16:9", "9:16", "4:3", "3:4"],
    supportsImageEditing: true,
    supportsOutpainting: true,
    supportsDimensions: false,
  },
  "gemini-3.1-flash-lite-image": {
    supportsAspectRatio: true,
    supportedRatios: ["1:1", "16:9", "9:16", "4:3", "3:4"],
    supportsImageEditing: true,
    supportsOutpainting: true,
    supportsDimensions: false,
  },
  "flux-2": {
    supportsAspectRatio: true,
    supportedRatios: ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "21:9", "9:21", "4:5", "5:4"],
    supportsImageEditing: true,
    supportsOutpainting: true,
    supportsDimensions: true,
  },
  "gemini-3.1-flash": {
    supportsAspectRatio: true,
    supportedRatios: ["1:1", "16:9", "9:16", "4:3", "3:4"],
    supportsImageEditing: true,
    supportsOutpainting: true,
    supportsDimensions: false,
  },
  "nano-banana-flash-lite": {
    supportsAspectRatio: true,
    supportedRatios: ["1:1", "16:9", "9:16", "4:3", "3:4"],
    supportsImageEditing: true,
    supportsOutpainting: true,
    supportsDimensions: false,
  },
  "gemini-omini-flash": {
    supportsAspectRatio: true,
    supportedRatios: ["1:1", "16:9", "9:16", "4:3", "3:4", "21:9"],
    supportsImageEditing: true,
    supportsOutpainting: true,
    supportsDimensions: false,
  },
  "pollinations-3.5-nano": {
    supportsAspectRatio: true,
    supportedRatios: ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "21:9", "9:21", "4:5", "5:4"],
    supportsImageEditing: true,
    supportsOutpainting: false,
    supportsDimensions: true,
  },
  "puter": {
    supportsAspectRatio: true,
    supportedRatios: ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "21:9", "9:21", "4:5", "5:4"],
    supportsImageEditing: true,
    supportsOutpainting: false,
    supportsDimensions: true,
  },
  "adi_imagen_1": {
    supportsAspectRatio: true,
    supportedRatios: ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "21:9", "9:21", "4:5", "5:4"],
    supportsImageEditing: true,
    supportsOutpainting: true,
    supportsDimensions: true,
  },
  "cloudflare-flux": {
    supportsAspectRatio: false,
    supportedRatios: ["1:1"],
    supportsImageEditing: false,
    supportsOutpainting: false,
    supportsDimensions: false,
  },
  "cloudflare-flux-2-klein-4b": {
    supportsAspectRatio: true,
    supportedRatios: ["1:1", "16:9", "9:16", "4:5", "5:4", "3:2", "2:3", "4:3", "3:4", "2:1", "1:2", "21:9", "9:21"],
    supportsImageEditing: true,
    supportsOutpainting: true,
    supportsDimensions: true,
  }
};

/**
 * Parses numeric ratio from string like "16:9", "4/3", "1:1"
 */
export function parseRatioValue(ratioStr: string): number | null {
  if (!ratioStr) return null;
  const parts = ratioStr.replace(/\s+/g, "").split(/[:/]/);
  if (parts.length === 2) {
    const w = parseFloat(parts[0]);
    const h = parseFloat(parts[1]);
    if (!isNaN(w) && !isNaN(h) && h !== 0) {
      return w / h;
    }
  }
  return null;
}

/**
 * Finds the closest supported ratio from a list of supported ratios
 */
export function findClosestSupportedRatio(
  requestedRatio: string,
  supportedRatios: string[] = ["1:1", "16:9", "9:16", "4:3", "3:4"]
): string {
  const cleaned = requestedRatio.replace(/\s+/g, "");
  if (supportedRatios.includes(cleaned)) {
    return cleaned;
  }

  const targetVal = parseRatioValue(cleaned);
  if (targetVal === null) {
    return supportedRatios[0] || "1:1";
  }

  let closestRatio = supportedRatios[0] || "1:1";
  let minDiff = Infinity;

  // Determine target orientation: > 1.05 landscape, < 0.95 portrait, ~1 square
  const isTargetLandscape = targetVal > 1.05;
  const isTargetPortrait = targetVal < 0.95;
  const isTargetSquare = !isTargetLandscape && !isTargetPortrait;

  for (const ratio of supportedRatios) {
    const val = parseRatioValue(ratio);
    if (val === null) continue;

    let diff = Math.abs(targetVal - val);

    // Penalize orientation mismatch to preserve portrait/landscape/square intent
    const isRatioLandscape = val > 1.05;
    const isRatioPortrait = val < 0.95;
    const isRatioSquare = !isRatioLandscape && !isRatioPortrait;

    if (
      (isTargetLandscape && !isRatioLandscape) ||
      (isTargetPortrait && !isRatioPortrait) ||
      (isTargetSquare && !isRatioSquare)
    ) {
      diff += 2.0; // Penalty
    }

    if (diff < minDiff) {
      minDiff = diff;
      closestRatio = ratio;
    }
  }

  return closestRatio;
}

/**
 * Maps width and height to closest standard ratio string
 */
export function mapDimensionsToRatio(width: number, height: number): string {
  if (!width || !height || height <= 0 || width <= 0) return "1:1";
  const val = width / height;

  const candidateRatios = [
    { ratio: "1:1", val: 1.0 },
    { ratio: "16:9", val: 16 / 9 },
    { ratio: "9:16", val: 9 / 16 },
    { ratio: "4:3", val: 4 / 3 },
    { ratio: "3:4", val: 3 / 4 },
    { ratio: "3:2", val: 3 / 2 },
    { ratio: "2:3", val: 2 / 3 },
    { ratio: "21:9", val: 21 / 9 },
    { ratio: "9:21", val: 9 / 21 },
    { ratio: "5:4", val: 5 / 4 },
    { ratio: "4:5", val: 4 / 5 },
  ];

  let closest = "1:1";
  let minDiff = Infinity;
  for (const c of candidateRatios) {
    const diff = Math.abs(val - c.val);
    if (diff < minDiff) {
      minDiff = diff;
      closest = c.ratio;
    }
  }
  return closest;
}

/**
 * Calculates width and height for a target pixel count and aspect ratio
 */
export function calculateDimensionsForRatio(
  ratioStr: string,
  targetPixelCount: number = 1024 * 1024
): { width: number; height: number } {
  const parts = ratioStr.replace(/\s+/g, "").split(/[:/]/);
  let rw = 1;
  let rh = 1;
  if (parts.length === 2) {
    const parsedW = parseFloat(parts[0]);
    const parsedH = parseFloat(parts[1]);
    if (!isNaN(parsedW) && !isNaN(parsedH) && parsedH > 0 && parsedW > 0) {
      rw = parsedW;
      rh = parsedH;
    }
  }

  const scale = Math.sqrt(targetPixelCount / (rw * rh));
  // Round to multiples of 8 or 16 for standard image model compatibility
  let width = Math.round((rw * scale) / 8) * 8;
  let height = Math.round((rh * scale) / 8) * 8;

  // Enforce sensible bounds (between 256 and 2048)
  width = Math.max(256, Math.min(2048, width));
  height = Math.max(256, Math.min(2048, height));

  return { width, height };
}

/**
 * Centralized aspect-ratio resolver:
 * Priority:
 * 1. Explicit ratio requested by the user in prompt (e.g. "9:16", "1:1", "16:9", "ratio 3:4")
 * 2. Explicit dimensions requested by the user in prompt (e.g. "1920x1080", "1080x1920", "1200x1500")
 * 3. UI aspect-ratio selector (if not 'Auto' or undefined)
 * 4. Uploaded image's original aspect ratio when editing
 * 5. Format / context / natural-language inference
 * 6. Conversation context memory (previous ratio)
 * 7. Adi AI default ratio
 */
export function resolveAspectRatio(
  userPrompt: string,
  context?: AspectRatioResolutionContext
): ResolvedAspectRatio {
  const prompt = (userPrompt || "").trim();
  const lower = prompt.toLowerCase();

  // 1. Explicit ratio in prompt (e.g., "16:9", "9:16", "1:1", "4:3", "3:4", "3:2", "2:3", "21:9", "9:21", "5:4", "4:5")
  const explicitRatioRegex = /\b(?:aspect(?:\s*ratio)?[:\s]*)?([1-9]\d?)\s*[:/]\s*([1-9]\d?)\b/i;
  const ratioMatch = prompt.match(explicitRatioRegex);
  if (ratioMatch) {
    const rawW = ratioMatch[1];
    const rawH = ratioMatch[2];
    const candidateRatio = `${rawW}:${rawH}`;
    const mapped = mapDimensionsToRatio(parseInt(rawW, 10), parseInt(rawH, 10));
    // If standard ratio matched or exact numeric form
    const finalRatio = STANDARD_RATIOS.includes(candidateRatio as any) ? candidateRatio : mapped;
    return {
      ratio: finalRatio,
      source: "user"
    };
  }

  // 2. Explicit dimensions requested by user (e.g., "1920x1080", "1080x1920", "1024x1024", "1200 by 1500", "1080*1920")
  const dimensionRegex = /\b(\d{3,5})\s*(?:x|×|by|\*)\s*(\d{3,5})\b/i;
  const dimMatch = prompt.match(dimensionRegex);
  if (dimMatch) {
    const w = parseInt(dimMatch[1], 10);
    const h = parseInt(dimMatch[2], 10);
    if (w > 0 && h > 0) {
      const derivedRatio = mapDimensionsToRatio(w, h);
      return {
        ratio: derivedRatio,
        source: "user_dimensions",
        width: w,
        height: h
      };
    }
  }

  // 3. Uploaded image's original aspect ratio when editing or with attachment
  // If the user uploaded an image (e.g. 9:16 portrait), preserve its exact ratio unless user explicitly requested a different ratio in prompt (Rule 1 & 2)
  if ((context?.isEditing || context?.uploadedImageMetadata) && context.uploadedImageMetadata && context.uploadedImageMetadata.width > 0) {
    const origRatio = context.uploadedImageMetadata.aspectRatio || mapDimensionsToRatio(
      context.uploadedImageMetadata.width,
      context.uploadedImageMetadata.height
    );
    return {
      ratio: origRatio,
      source: "uploaded_image",
      width: context.uploadedImageMetadata.width,
      height: context.uploadedImageMetadata.height
    };
  }

  // 4. UI aspect-ratio selector (if user explicitly selected a ratio other than 'auto' or 'Auto')
  if (context?.uiSelectedRatio && context.uiSelectedRatio.toLowerCase() !== "auto") {
    const cleanedUi = context.uiSelectedRatio.replace(/\s+/g, "");
    return {
      ratio: cleanedUi,
      source: "ui_selector"
    };
  }

  // 5. Natural-language format and context inference
  // Square / profile / avatar
  if (
    lower.includes("square") ||
    lower.includes("profile picture") ||
    lower.includes("profile photo") ||
    lower.includes("pfp") ||
    lower.includes("avatar") ||
    lower.includes("instagram square") ||
    lower.includes("ig square") ||
    lower.includes("logo") ||
    lower.includes("icon") ||
    lower.includes("favicon") ||
    lower.includes("badge") ||
    lower.includes("emblem")
  ) {
    return {
      ratio: "1:1",
      source: "format_inference"
    };
  }

  // Instagram portrait (4:5)
  if (
    lower.includes("instagram portrait") ||
    lower.includes("ig portrait") ||
    lower.includes("instagram post portrait") ||
    lower.includes("insta portrait")
  ) {
    return {
      ratio: "4:5",
      source: "format_inference"
    };
  }

  // Phone / Vertical / Mobile / Reels / TikTok / Shorts (9:16)
  if (
    lower.includes("phone wallpaper") ||
    lower.includes("mobile wallpaper") ||
    lower.includes("lock screen") ||
    lower.includes("lockscreen") ||
    lower.includes("home screen") ||
    lower.includes("reels") ||
    lower.includes("reel") ||
    lower.includes("shorts") ||
    lower.includes("short") ||
    lower.includes("tiktok") ||
    lower.includes("tik tok") ||
    lower.includes("story") ||
    lower.includes("stories") ||
    lower.includes("vertical") ||
    lower.includes("phone screen") ||
    lower.includes("smartphone wallpaper") ||
    lower.includes("tall image") ||
    lower.includes("portrait photo") ||
    lower.includes("portrait mode")
  ) {
    return {
      ratio: "9:16",
      source: "format_inference"
    };
  }

  // Cinematic Ultra-Wide (21:9)
  if (
    lower.includes("cinematic ultra-wide") ||
    lower.includes("cinematic ultrawide") ||
    lower.includes("ultrawide") ||
    lower.includes("ultra-wide") ||
    lower.includes("cinemascope") ||
    lower.includes("21:9")
  ) {
    return {
      ratio: "21:9",
      source: "format_inference"
    };
  }

  // YouTube / Landscape / Desktop Wallpaper / Wide / Banner / Header (16:9)
  if (
    lower.includes("youtube thumbnail") ||
    lower.includes("yt thumbnail") ||
    lower.includes("youtube banner") ||
    lower.includes("youtube video") ||
    lower.includes("desktop wallpaper") ||
    lower.includes("pc wallpaper") ||
    lower.includes("computer wallpaper") ||
    lower.includes("laptop wallpaper") ||
    lower.includes("landscape") ||
    lower.includes("wide landscape") ||
    lower.includes("cinematic landscape") ||
    lower.includes("cinematic scene") ||
    lower.includes("cinematic view") ||
    lower.includes("horizontal") ||
    lower.includes("panoramic") ||
    lower.includes("panorama") ||
    lower.includes("wide banner") ||
    lower.includes("hero banner") ||
    lower.includes("header image") ||
    lower.includes("twitter banner") ||
    lower.includes("x banner") ||
    lower.includes("banner")
  ) {
    return {
      ratio: "16:9",
      source: "format_inference"
    };
  }

  // Poster / Flyer / Magazine cover (3:4 or 4:5)
  if (
    lower.includes("poster") ||
    lower.includes("flyer") ||
    lower.includes("magazine cover") ||
    lower.includes("book cover") ||
    lower.includes("album cover")
  ) {
    return {
      ratio: lower.includes("album cover") ? "1:1" : "3:4",
      source: "format_inference"
    };
  }

  // General portrait keyword
  if (lower.includes("portrait")) {
    return {
      ratio: "3:4",
      source: "format_inference"
    };
  }

  // 6. Conversation context memory
  if (context?.lastConversationRatio && context.lastConversationRatio !== "auto") {
    return {
      ratio: context.lastConversationRatio,
      source: "conversation_context"
    };
  }

  // 7. Adi AI Default ratio
  return {
    ratio: "1:1",
    source: "default"
  };
}

/**
 * Extracts metadata (dimensions, ratio, orientation) from image URL / base64
 */
export async function extractImageMetadata(imageUrl: string): Promise<UploadedImageMetadata | null> {
  if (typeof document === "undefined") return null;

  return new Promise((resolve) => {
    try {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        const width = img.naturalWidth || img.width;
        const height = img.naturalHeight || img.height;
        if (width > 0 && height > 0) {
          const ratioVal = width / height;
          let orientation: "portrait" | "landscape" | "square" = "square";
          if (ratioVal > 1.05) orientation = "landscape";
          else if (ratioVal < 0.95) orientation = "portrait";

          const aspectRatio = mapDimensionsToRatio(width, height);
          resolve({
            width,
            height,
            aspectRatio,
            orientation
          });
        } else {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = imageUrl;
    } catch {
      resolve(null);
    }
  });
}

/**
 * Internal logging for validation before image generation
 */
export function logImageRequestValidation(details: {
  prompt: string;
  mode: "generation" | "edit";
  requestedRatio: string;
  resolvedRatio: string;
  source: string;
  provider: string;
  providerSupportedRatio: boolean;
  nativeRatioGeneration: boolean;
  originalDimensions?: { width: number; height: number };
  originalRatio?: string;
}) {
  console.log("-----------------------------------------");
  console.log("Image", details.mode === "edit" ? "Editing" : "Generation", "Request Validation");
  console.log("-----------------------------------------");
  console.log("Prompt:", details.prompt.substring(0, 100) + (details.prompt.length > 100 ? "..." : ""));
  console.log("Mode:", details.mode);
  if (details.mode === "edit" && details.originalDimensions) {
    console.log("Original dimensions:", `${details.originalDimensions.width}x${details.originalDimensions.height}`);
    console.log("Original ratio:", details.originalRatio || "N/A");
  }
  console.log("Requested ratio:", details.requestedRatio);
  console.log("Resolved ratio:", details.resolvedRatio);
  console.log("Source:", details.source);
  console.log("Provider:", details.provider);
  console.log("Provider-supported ratio:", details.providerSupportedRatio);
  console.log("Native ratio generation:", details.nativeRatioGeneration);
  console.log("-----------------------------------------");
}
