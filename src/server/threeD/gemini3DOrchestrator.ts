import { ThinkingLevel, Type } from "@google/genai";
import { getAI, isModelExhausted, markModelCooldownFromError } from "../core/aiClients.js";
import { classifyObjectCategory, getCategoryTemplateDefinition } from "./tools/astraObjectTemplates.js";
import type { Gemini3DSpec, ThreeDGenerationMode, ThreeDQualityLevel } from "./types.js";

const ANALYZER_CANDIDATE_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3-flash-preview",
  "gemini-3.1-flash-lite",
  "gemini-4-hydrogen",
];

const SPEC_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING, description: "Concise 2-5 word title for the 3D object." },
    category: { type: Type.STRING, description: "Object domain (e.g., tractor, excavator, drone, telescope, vehicle, robot, character, animal, building, furniture, spacecraft, scientific, watercraft, mechanical)." },
    objectCategory: {
      type: Type.STRING,
      description:
        "Exact category ID: quadcopter_drone, fixed_wing_aircraft, helicopter_rotorcraft, astronomical_telescope, scientific_instrument, car_vehicle, tractor_vehicle, construction_vehicle, agricultural_machinery, heavy_truck_bus, tracked_vehicle, watercraft, robot, human_character, animal_creature, building_architecture, furniture, spacecraft, mechanical_assembly, or generic_prop.",
    },
    orientationNotes: {
      type: Type.STRING,
      description: "Exact spatial orientation rule (e.g. horizontal X-Z footprint vs upright Y-axis standing pose).",
    },
    summary: { type: Type.STRING, description: "1-2 sentence geometric and visual summary." },
    silhouette: { type: Type.STRING, description: "Primary macro silhouette, pose, and stance." },
    parts: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING },
          shape: { type: Type.STRING },
          proportions: { type: Type.STRING },
          material: { type: Type.STRING },
        },
        required: ["name", "shape", "proportions", "material"],
      },
    },
    primaryMaterials: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    palette: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    surfaceTexture: { type: Type.STRING },
    canonicalPrompt: {
      type: Type.STRING,
      description: "Clean, coherent single-object 3D production prompt under 520 characters suitable for fal.ai 3D mesh generators.",
    },
    negativePrompt: { type: Type.STRING },
    complexityHint: {
      type: Type.STRING,
      description: "low, medium, or high",
    },
  },
  required: [
    "title",
    "category",
    "summary",
    "silhouette",
    "parts",
    "primaryMaterials",
    "palette",
    "surfaceTexture",
    "canonicalPrompt",
    "negativePrompt",
    "complexityHint",
  ],
};

function clampCanonicalPrompt(text: string): string {
  const cleaned = String(text || "").replace(/\s+/g, " ").trim();
  if (cleaned.length <= 540) return cleaned;
  return cleaned.slice(0, 537).trimEnd() + "...";
}

export interface Gemini3DReferenceImageInput {
  view?: "front" | "back" | "left" | "right" | "single";
  mimeType: string;
  base64Data: string;
}

/**
 * Uses Gemini strictly for prompt understanding, single/multi-view reference image analysis,
 * and structured 3D asset planning (never as a standalone mesh generator).
 */
export async function analyzeThreeDRequestWithGemini(options: {
  prompt?: string;
  quality: ThreeDQualityLevel;
  mode?: ThreeDGenerationMode;
  referenceImage?: Gemini3DReferenceImageInput | null;
  referenceImages?: Gemini3DReferenceImageInput[];
}): Promise<Gemini3DSpec | null> {
  const userPrompt = String(options.prompt || "").trim();
  const imagesList: Gemini3DReferenceImageInput[] = [];

  if (Array.isArray(options.referenceImages)) {
    for (const img of options.referenceImages) {
      if (img?.base64Data && img?.mimeType) imagesList.push(img);
    }
  }
  if (imagesList.length === 0 && options.referenceImage?.base64Data && options.referenceImage?.mimeType) {
    imagesList.push(options.referenceImage);
  }

  const hasImage = imagesList.length > 0;
  const isMultiView = imagesList.length > 1 || options.mode === "multi-view-to-3d";
  const isHighDetail = options.mode === "high-detail-3d";

  if (!userPrompt && !hasImage) {
    return null;
  }

  let ai;
  try {
    ai = getAI();
  } catch {
    return null;
  }

  const detectedCategory = classifyObjectCategory(userPrompt);
  const templateDef = getCategoryTemplateDefinition(detectedCategory);

  const systemInstruction = `You are a senior 3D Technical Artist and Asset Architect inside Adi Astra 3D Ultra preparing production specifications for real 3D mesh generators (Meshy v6 / Hunyuan3D v3.1 Pro / Tripo / Trellis-2) and multi-part CAD/procedural geometry builders.
Analyze the user's request${isMultiView ? " and multi-angle reference images" : hasImage ? " and attached reference image" : ""} carefully:
- Detected object class: ${templateDef.displayName} (${templateDef.category}).
- Spatial orientation requirement: ${templateDef.orientationRule}
- Required structural parts to recognize and specify: ${templateDef.plannerGuidance}
- Identify the single hero object or coherent assembly, its true structural parts, attachment relationships, realistic dimensions in meters, materials (metallic, roughness, glass, fabric, carbon fiber, rubber, clearcoat paint, wood, skin), colors, and surface micro-detail.
${isMultiView ? "- Cross-reference all provided camera angles (front, back, left, right) so rear geometry, side profiles, and depth proportions are consistent across 360 degrees." : ""}
${isHighDetail ? "- Emphasize fine mechanical bevels, panel seams, surface grain, and crisp PBR material separation for high-detail mesh generation." : ""}
- NEVER abstract complex machines/drones/cars/robots into a generic rectangle or box. Explicitly decompose all recognizable functional sub-assemblies.
- Write canonicalPrompt as a clean, concise, single-subject studio 3D asset description (max 500 chars) optimized for mesh reconstruction: describe form, components, PBR materials, clean silhouette, neutral background, no floating disconnected clutter, no buzzword filler like "8k masterpiece".
- Return strict JSON matching the schema.`;

  const parts: any[] = [];
  for (const img of imagesList) {
    if (img.view && img.view !== "single") {
      parts.push({ text: `[Reference view: ${img.view.toUpperCase()}]` });
    }
    parts.push({
      inlineData: {
        mimeType: img.mimeType,
        data: img.base64Data,
      },
    });
  }

  parts.push({
    text: userPrompt
      ? `Mode: ${options.mode || (isMultiView ? "multi-view-to-3d" : hasImage ? "image-to-3d" : "text-to-3d")}. Target quality tier: ${options.quality}. User prompt: "${userPrompt}".${hasImage ? " Combine the visual details of the reference image(s) with the user's instructions." : ""}`
      : `Mode: ${options.mode || (isMultiView ? "multi-view-to-3d" : "image-to-3d")}. Target quality tier: ${options.quality}. Analyze the attached reference image${isMultiView ? "s" : ""} in full structural and material detail to prepare an accurate 3D reconstruction specification.`,
  });

  let lastFailureMsg = "";
  const tStart = Date.now();
  for (const modelName of ANALYZER_CANDIDATE_MODELS) {
    if (isModelExhausted(modelName)) continue;
    if (Date.now() - tStart > 20000) break;

    try {
      const isGemini4 = modelName.startsWith("gemini-4-");
      const isFlashLite31 = modelName === "gemini-3.1-flash-lite";
      const response: any = await Promise.race([
        ai.models.generateContent({
          model: modelName,
          contents: [{ role: "user", parts }],
          config: {
            systemInstruction,
            ...(isGemini4
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
              : isFlashLite31
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW }, temperature: 0.3 }
              : { temperature: 0.3 }),
            responseMimeType: "application/json",
            responseSchema: SPEC_RESPONSE_SCHEMA,
          },
        }),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error(`Gemini 3D analysis timeout (${modelName})`)), 14000)
        ),
      ]);

      const rawText = typeof response?.text === "string" ? response.text.trim() : "";
      if (!rawText) continue;

      const parsed = JSON.parse(rawText);
      const hint = String(parsed.complexityHint || "medium").toLowerCase();
      const resolvedCategory = classifyObjectCategory(
        `${userPrompt} ${parsed.category || ""}`,
        parsed.objectCategory
      );
      return {
        title: String(parsed.title || userPrompt.slice(0, 48) || "3D Asset").trim(),
        category: String(parsed.category || resolvedCategory).trim(),
        objectCategory: resolvedCategory,
        orientationNotes: String(parsed.orientationNotes || templateDef.orientationRule).trim(),
        summary: String(parsed.summary || "").trim(),
        silhouette: String(parsed.silhouette || "").trim(),
        parts: Array.isArray(parsed.parts) ? parsed.parts.slice(0, 16) : [],
        primaryMaterials: Array.isArray(parsed.primaryMaterials) ? parsed.primaryMaterials.slice(0, 8) : [],
        palette: Array.isArray(parsed.palette) ? parsed.palette.slice(0, 8) : [],
        surfaceTexture: String(parsed.surfaceTexture || "").trim(),
        canonicalPrompt: clampCanonicalPrompt(parsed.canonicalPrompt || userPrompt || "detailed 3D object"),
        negativePrompt: String(parsed.negativePrompt || "blurry, broken geometry, floating parts, low detail, primitive box").trim(),
        complexityHint: hint === "low" || hint === "high" ? hint : "medium",
        analyzerModel: modelName,
      };
    } catch (err: any) {
      markModelCooldownFromError(modelName, err);
      lastFailureMsg = String(err?.message || "").slice(0, 200);
    }
  }

  if (lastFailureMsg) {
    console.warn("[Gemini 3D Orchestrator] All analyzer models unavailable:", lastFailureMsg);
  }
  return null;
}
