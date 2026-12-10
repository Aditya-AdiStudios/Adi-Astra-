import { analyzeThreeDRequestWithGemini, type Gemini3DReferenceImageInput } from "../gemini3DOrchestrator.js";
import type { Gemini3DSpec, ThreeDGenerationMode, ThreeDQualityLevel } from "../types.js";

/**
 * Tool 8: Astra Image-to-3D
 * Combines Gemini Vision reference image understanding with genuine
 * image-to-3D / multi-view reconstruction routing.
 */
export async function analyzeReferenceImagesFor3D(options: {
  prompt?: string;
  quality: ThreeDQualityLevel;
  mode: ThreeDGenerationMode;
  images: Gemini3DReferenceImageInput[];
}): Promise<{
  spec: Gemini3DSpec | null;
  requiresExternalReconstruction: boolean;
}> {
  const spec = await analyzeThreeDRequestWithGemini({
    prompt: options.prompt,
    quality: options.quality,
    mode: options.mode,
    referenceImages: options.images,
  });

  const isMultiView = options.images.length > 1 || options.mode === "multi-view-to-3d";
  const category = (spec?.category || "").toLowerCase();
  const isOrganic = /character|animal|creature|human|portrait|statue|figurine|organic/.test(category);

  return {
    spec,
    requiresExternalReconstruction: isMultiView || isOrganic,
  };
}
