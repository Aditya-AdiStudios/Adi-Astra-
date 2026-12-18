export const CLOUDFLARE_FLUX_1_SCHNELL_MODEL = "@cf/black-forest-labs/flux-1-schnell" as const;
export const CLOUDFLARE_FLUX_2_KLEIN_4B_MODEL = "@cf/black-forest-labs/flux-2-klein-4b" as const;

export const FLUX2_MIN_DIMENSION = 256;
export const FLUX2_MAX_DIMENSION = 1920;
export const FLUX2_FIXED_STEPS = 4;
export const FLUX2_MAX_REFERENCE_IMAGES = 4;
export const FLUX2_MAX_REFERENCE_EDGE_EXCLUSIVE = 512; // Strictly < 512x512 (max 511px)
export const FLUX2_NEURONS_PER_OUTPUT_TILE = 26.05;
export const FLUX2_NEURONS_PER_INPUT_TILE = 5.37;

export interface CloudflareImageModelInfo {
  id: "cloudflare-flux" | "cloudflare-flux-2-klein-4b";
  displayName: string;
  badge: string;
  cfModelId: string;
  shortDescription: string;
  supportsTextToImage: boolean;
  supportsImageEditing: boolean;
  supportsCustomDimensions: boolean;
  maxReferenceImages: number;
  fixedSteps?: number;
}

export const CLOUDFLARE_IMAGE_MODELS: CloudflareImageModelInfo[] = [
  {
    id: "cloudflare-flux",
    displayName: "Cloudflare FLUX.1 Schnell",
    badge: "FLUX.1 Schnell",
    cfModelId: CLOUDFLARE_FLUX_1_SCHNELL_MODEL,
    shortDescription: "Fast text-to-image generation at native 1:1 (1024×1024) with 1–8 inference steps.",
    supportsTextToImage: true,
    supportsImageEditing: false,
    supportsCustomDimensions: false,
    maxReferenceImages: 0,
  },
  {
    id: "cloudflare-flux-2-klein-4b",
    displayName: "Cloudflare FLUX.2 Klein 4B",
    badge: "FLUX.2 Klein 4B",
    cfModelId: CLOUDFLARE_FLUX_2_KLEIN_4B_MODEL,
    shortDescription:
      "Fixed 4-step text-to-image & multi-reference editing (up to 4 images < 512×512) with 13 ratios & custom dimensions (256–1920).",
    supportsTextToImage: true,
    supportsImageEditing: true,
    supportsCustomDimensions: true,
    maxReferenceImages: FLUX2_MAX_REFERENCE_IMAGES,
    fixedSteps: FLUX2_FIXED_STEPS,
  },
];

export interface Flux2AspectRatioPreset {
  id: string;
  label: string;
  category: "Square" | "Landscape" | "Portrait" | "Wide" | "Tall";
  width: number;
  height: number;
}

export const FLUX2_ASPECT_RATIO_PRESETS: Flux2AspectRatioPreset[] = [
  { id: "1:1", label: "1:1 Square", category: "Square", width: 1024, height: 1024 },
  { id: "16:9", label: "16:9 Landscape", category: "Landscape", width: 1280, height: 720 },
  { id: "9:16", label: "9:16 Portrait", category: "Portrait", width: 720, height: 1280 },
  { id: "4:5", label: "4:5 Portrait", category: "Portrait", width: 896, height: 1120 },
  { id: "5:4", label: "5:4 Landscape", category: "Landscape", width: 1120, height: 896 },
  { id: "3:2", label: "3:2 Landscape", category: "Landscape", width: 1200, height: 800 },
  { id: "2:3", label: "2:3 Portrait", category: "Portrait", width: 800, height: 1200 },
  { id: "4:3", label: "4:3 Landscape", category: "Landscape", width: 1152, height: 864 },
  { id: "3:4", label: "3:4 Portrait", category: "Portrait", width: 864, height: 1152 },
  { id: "2:1", label: "2:1 Wide", category: "Wide", width: 1408, height: 704 },
  { id: "1:2", label: "1:2 Tall", category: "Tall", width: 704, height: 1408 },
  { id: "21:9", label: "21:9 Ultra-wide", category: "Wide", width: 1512, height: 648 },
  { id: "9:21", label: "9:21 Ultra-tall", category: "Tall", width: 648, height: 1512 },
];

export const FLUX2_SUPPORTED_RATIOS = FLUX2_ASPECT_RATIO_PRESETS.map((p) => p.id);

export function resolveFlux2PresetDimensions(aspectRatio?: string): { width: number; height: number; ratio: string } {
  const cleaned = (aspectRatio || "1:1").replace(/\s+/g, "").toLowerCase();
  const preset = FLUX2_ASPECT_RATIO_PRESETS.find((p) => p.id === cleaned);
  if (preset) {
    return { width: preset.width, height: preset.height, ratio: preset.id };
  }

  const parts = cleaned.split(/[:/]/);
  if (parts.length === 2) {
    const rw = parseFloat(parts[0]);
    const rh = parseFloat(parts[1]);
    if (Number.isFinite(rw) && Number.isFinite(rh) && rw > 0 && rh > 0) {
      const targetPixels = 1024 * 1024;
      const scale = Math.sqrt(targetPixels / (rw * rh));
      let width = Math.round((rw * scale) / 8) * 8;
      let height = Math.round((rh * scale) / 8) * 8;
      width = Math.max(FLUX2_MIN_DIMENSION, Math.min(FLUX2_MAX_DIMENSION, width));
      height = Math.max(FLUX2_MIN_DIMENSION, Math.min(FLUX2_MAX_DIMENSION, height));
      return { width, height, ratio: `${rw}:${rh}` };
    }
  }

  return { width: 1024, height: 1024, ratio: "1:1" };
}

export function validateFlux2Dimensions(
  widthRaw: unknown,
  heightRaw: unknown
): { valid: true; width: number; height: number } | { valid: false; error: string } {
  if (widthRaw === undefined || widthRaw === null || heightRaw === undefined || heightRaw === null) {
    return { valid: false, error: "Both width and height must be provided." };
  }
  const width = typeof widthRaw === "number" ? widthRaw : Number(widthRaw);
  const height = typeof heightRaw === "number" ? heightRaw : Number(heightRaw);

  if (!Number.isInteger(width) || !Number.isInteger(height)) {
    return {
      valid: false,
      error: `Width and height must be whole integers (received ${String(widthRaw)} × ${String(heightRaw)}).`,
    };
  }

  if (
    width < FLUX2_MIN_DIMENSION ||
    width > FLUX2_MAX_DIMENSION ||
    height < FLUX2_MIN_DIMENSION ||
    height > FLUX2_MAX_DIMENSION
  ) {
    return {
      valid: false,
      error: `FLUX.2 Klein 4B dimensions must each be between ${FLUX2_MIN_DIMENSION} and ${FLUX2_MAX_DIMENSION} pixels (received ${width} × ${height}).`,
    };
  }

  return { valid: true, width, height };
}

export interface Flux2NeuronsEstimate {
  outputTiles: number;
  inputTiles: number;
  outputNeurons: number;
  inputNeurons: number;
  totalEstimatedNeurons: number;
  isEstimate: true;
  note: string;
}

export function estimateFlux2Neurons(
  width: number,
  height: number,
  referenceImages: Array<{ width?: number; height?: number }> = []
): Flux2NeuronsEstimate {
  const safeW = Math.max(1, Math.round(width || 1024));
  const safeH = Math.max(1, Math.round(height || 1024));
  const outputTiles = Math.ceil(safeW / 512) * Math.ceil(safeH / 512);
  let inputTiles = 0;
  for (const ref of referenceImages.slice(0, FLUX2_MAX_REFERENCE_IMAGES)) {
    const rw = Math.max(1, Math.round(ref?.width || 511));
    const rh = Math.max(1, Math.round(ref?.height || 511));
    inputTiles += Math.ceil(rw / 512) * Math.ceil(rh / 512);
  }
  const outputNeurons = Number((outputTiles * FLUX2_NEURONS_PER_OUTPUT_TILE).toFixed(2));
  const inputNeurons = Number((inputTiles * FLUX2_NEURONS_PER_INPUT_TILE).toFixed(2));
  const totalEstimatedNeurons = Number((outputNeurons + inputNeurons).toFixed(2));

  return {
    outputTiles,
    inputTiles,
    outputNeurons,
    inputNeurons,
    totalEstimatedNeurons,
    isEstimate: true,
    note: `Estimate only: ${outputTiles} output 512px tile${outputTiles === 1 ? "" : "s"} × 26.05 + ${inputTiles} input tile${inputTiles === 1 ? "" : "s"} × 5.37 Neurons.`,
  };
}
