import { ThinkingLevel, Type } from "@google/genai";
import { getAI, isModelExhausted, markModelCooldownFromError } from "../../core/aiClients.js";
import type {
  AstraCopilotRequest,
  AstraCopilotResponse,
  ThreeDCapabilitiesResponse,
  ThreeDProviderId,
} from "../types.js";

const COPILOT_MODELS = [
  "gemini-4-hydrogen",
  "gemini-3.5-flash-lite",
  "gemini-3-flash-preview",
  "gemini-3.1-flash-lite",
];

const COPILOT_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    reply: {
      type: Type.STRING,
      description: "Clear, concise technical response tailored to the active 3D project, selected part, and question.",
    },
    suggestedPrompt: {
      type: Type.STRING,
      description: "Optional improved or ready-to-generate 3D prompt when prompt enhancement or generation help is relevant.",
    },
    suggestedProvider: {
      type: Type.STRING,
      description: "Optional recommended provider ID: auto, gemini-procedural, gemini-blender, gemini-fal, or gemini-tripo.",
    },
    recommendedActions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          label: { type: Type.STRING, description: "Short 2-5 word action button label." },
          type: {
            type: Type.STRING,
            description: "One of: apply_prompt, ai_edit, switch_provider, apply_material",
          },
          payload: {
            type: Type.STRING,
            description: "Exact prompt text, AI edit instruction, provider ID, or JSON material spec {colorHex,roughness,metalness}.",
          },
        },
        required: ["label", "type", "payload"],
      },
    },
  },
  required: ["reply"],
};

function sanitizeProvider(raw?: string): ThreeDProviderId | undefined {
  const v = String(raw || "").trim().toLowerCase();
  if (
    v === "auto" ||
    v === "gemini-procedural" ||
    v === "gemini-blender" ||
    v === "gemini-fal" ||
    v === "gemini-tripo"
  ) {
    return v;
  }
  return undefined;
}

function buildDeterministicFallbackCopilot(
  req: AstraCopilotRequest,
  caps?: ThreeDCapabilitiesResponse
): AstraCopilotResponse {
  const basePrompt = String(req.prompt || "").trim();
  const compCount = req.componentNames?.length || req.inspectionReport?.totalMeshes || 0;
  const tris = req.inspectionReport?.totalTriangles || 0;
  const missing = req.semanticValidation?.missingComponents || [];
  const issues = req.semanticValidation?.dimensionOrPlacementIssues || [];
  const meshIssues = req.inspectionReport?.issues?.map((i) => i.message) || [];

  if (req.action === "improve_prompt") {
    const enhanced = basePrompt
      ? `${basePrompt}, multi-part mechanical assembly with clean silhouette, brushed metal & matte composite PBR materials, crisp bevels, realistic proportions, studio lighting`
      : "Sleek industrial robotic arm with articulated titanium joints, anodized aluminum housing, cable conduit, and heavy machined baseplate, clean studio PBR materials";
    return {
      reply: `Enhanced your 3D prompt with structural decomposition, surface finish cues, and clean silhouette constraints.`,
      suggestedPrompt: enhanced,
      recommendedActions: [{ label: "Use Enhanced Prompt", type: "apply_prompt", payload: enhanced }],
      modelUsed: "deterministic-fallback",
    };
  }

  if (req.action === "recommend_provider") {
    const hasFal = Boolean(caps?.providers["gemini-fal"]?.configured);
    const hasTripo = Boolean(caps?.providers["gemini-tripo"]?.configured);
    const suggested: ThreeDProviderId =
      req.mode === "multi-view-to-3d" || req.mode === "enhance-3d"
        ? hasFal
          ? "gemini-fal"
          : "auto"
        : /character|human|animal|creature|organic|sculpture/i.test(basePrompt) && (hasFal || hasTripo)
        ? hasFal
          ? "gemini-fal"
          : "gemini-tripo"
        : "gemini-procedural";
    return {
      reply:
        suggested === "gemini-fal"
          ? `For organic sculpts or multi-view/remesh workflows, Gemini + fal.ai 3D produces the strongest topology.`
          : `For structured mechanical, architectural, furniture, or drone assemblies, Gemini Procedural 3D runs locally at $0 API cost with instant CAD exports.`,
      suggestedProvider: suggested,
      recommendedActions: [{ label: `Switch to ${suggested}`, type: "switch_provider", payload: suggested }],
      modelUsed: "deterministic-fallback",
    };
  }

  const lines: string[] = [];
  if (req.modelTitle || compCount > 0) {
    lines.push(
      `Active model "${req.modelTitle || "Scene"}" has ${compCount} mesh component(s) and ${tris.toLocaleString()} triangles.`
    );
  }
  if (req.selectedComponentName) {
    lines.push(`Selected part: "${req.selectedComponentName}". You can transform it directly with Move/Rotate/Scale gizmos or apply PBR textures in the Inspector.`);
  }
  if (missing.length > 0) {
    lines.push(`Missing semantic parts detected: ${missing.join(", ")}.`);
  }
  if (issues.length > 0 || meshIssues.length > 0) {
    lines.push(`Geometry notes: ${[...issues, ...meshIssues].slice(0, 3).join("; ")}.`);
  }
  if (lines.length === 0) {
    lines.push("Share a prompt or select a component in the viewport/hierarchy and I can optimize geometry, materials, positioning, or provider routing.");
  }

  const actions: AstraCopilotResponse["recommendedActions"] = [];
  if (missing.length > 0) {
    actions.push({
      label: "Add Missing Parts",
      type: "ai_edit",
      payload: `Add ${missing.slice(0, 3).join(", ")} with realistic proportions and clean attachments`,
    });
  }
  return {
    reply: lines.join(" "),
    recommendedActions: actions.length ? actions : undefined,
    modelUsed: "deterministic-fallback",
  };
}

export async function runAstraCopilotWithGemini(
  req: AstraCopilotRequest,
  capabilities?: ThreeDCapabilitiesResponse
): Promise<AstraCopilotResponse> {
  let ai;
  try {
    ai = getAI();
  } catch {
    return buildDeterministicFallbackCopilot(req, capabilities);
  }

  const actionContextMap: Record<NonNullable<AstraCopilotRequest["action"]>, string> = {
    chat: "Answer the user's 3D studio question concisely and provide concrete next actions.",
    improve_prompt: "Rewrite the user's prompt into an accurate, structured 3D generation prompt specifying silhouette, key mechanical/organic parts, materials, and neutral framing.",
    analyze_model: "Inspect the active model's component list, triangle count, inspection report, and semantic score. Summarize strengths and any flaws.",
    suggest_missing_parts: "Identify missing sub-assemblies or structural details on this object and provide an actionable ai_edit instruction to add them.",
    explain_geometry: "Explain the geometry structure, topology density, and any mesh/alignment issues reported by the Mesh & Semantic Inspectors.",
    suggest_materials: "Recommend realistic PBR materials (Base Color hex, Roughness, Metalness) for the selected component or whole object.",
    positioning_help: "Give clear spatial positioning/orientation/scale guidance for the selected component or assembly (Y-up right-handed coordinates).",
    recommend_provider: "Recommend the best available configured provider for this prompt and mode.",
  };

  const availableProviders = capabilities
    ? Object.entries(capabilities.providers)
        .filter(([, meta]) => meta?.available)
        .map(([id, meta]) => `${id} (${meta?.label})`)
        .join(", ")
    : "auto, gemini-procedural, gemini-blender";

  const contextPayload = {
    action: req.action || "chat",
    userMessage: req.message,
    currentPrompt: req.prompt || "",
    mode: req.mode || "text-to-3d",
    provider: req.provider || "auto",
    quality: req.quality || "high",
    availableProviders,
    modelTitle: req.modelTitle || null,
    selectedComponentName: req.selectedComponentName || null,
    componentNames: (req.componentNames || []).slice(0, 30),
    geminiSpec: req.geminiSpec
      ? {
          title: req.geminiSpec.title,
          category: req.geminiSpec.category,
          silhouette: req.geminiSpec.silhouette,
          partsCount: req.geminiSpec.parts?.length || 0,
          primaryMaterials: req.geminiSpec.primaryMaterials,
        }
      : null,
    inspectionSummary: req.inspectionReport
      ? {
          passed: req.inspectionReport.passed,
          totalMeshes: req.inspectionReport.totalMeshes,
          totalTriangles: req.inspectionReport.totalTriangles,
          boundsSize: req.inspectionReport.boundsSize,
          disconnectedComponents: req.inspectionReport.disconnectedComponents,
          issues: req.inspectionReport.issues?.slice(0, 5),
        }
      : null,
    semanticValidation: req.semanticValidation
      ? {
          passed: req.semanticValidation.passed,
          score: req.semanticValidation.score,
          detectedObjectLabel: req.semanticValidation.detectedObjectLabel,
          missingComponents: req.semanticValidation.missingComponents,
          dimensionOrPlacementIssues: req.semanticValidation.dimensionOrPlacementIssues,
          recommendedFixes: req.semanticValidation.recommendedFixes,
        }
      : null,
  };

  const systemInstruction = `You are Astra AI Copilot inside Adi Astra 3D Ultra Studio (developed by Adi Studios).
Task directive: ${actionContextMap[req.action || "chat"]}
Rules:
- Only cite factual telemetry, parts, and configured providers present in the context JSON.
- Never invent fake stats or unavailable providers.
- Keep "reply" focused, expert, and concise (2–5 sentences).
- When suggesting a material action (type: "apply_material"), payload MUST be valid JSON like {"colorHex":"#b8860b","roughness":0.25,"metalness":0.88}.
- When suggesting a prompt improvement (type: "apply_prompt"), include the clean prompt in both suggestedPrompt and recommendedActions.
- Return valid JSON matching the schema.`;

  for (const modelName of COPILOT_MODELS) {
    if (isModelExhausted(modelName)) continue;
    try {
      const response: any = await Promise.race([
        ai.models.generateContent({
          model: modelName,
          contents: [{ role: "user", parts: [{ text: JSON.stringify(contextPayload) }] }],
          config: {
            systemInstruction,
            ...(modelName.startsWith("gemini-4-")
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.XHIGH } }
              : modelName === "gemini-3.1-flash-lite"
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH }, temperature: 0.35 }
              : { temperature: 0.35 }),
            responseMimeType: "application/json",
            responseSchema: COPILOT_RESPONSE_SCHEMA,
          },
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error(`Copilot timeout (${modelName})`)), modelName.startsWith("gemini-4-") ? 28000 : 18000)),
      ]);

      const rawText = typeof response?.text === "string" ? response.text : "";
      if (!rawText) continue;
      const parsed = JSON.parse(rawText);
      return {
        reply: String(parsed.reply || "Ready to assist with your 3D scene."),
        suggestedPrompt: parsed.suggestedPrompt ? String(parsed.suggestedPrompt) : undefined,
        suggestedProvider: sanitizeProvider(parsed.suggestedProvider),
        recommendedActions: Array.isArray(parsed.recommendedActions)
          ? parsed.recommendedActions.slice(0, 3).map((a: any) => ({
              label: String(a.label || "Apply"),
              type: (["apply_prompt", "ai_edit", "switch_provider", "apply_material"].includes(a.type)
                ? a.type
                : "apply_prompt") as "apply_prompt" | "ai_edit" | "switch_provider" | "apply_material",
              payload: String(a.payload || ""),
            }))
          : undefined,
        modelUsed: modelName,
      };
    } catch (err: any) {
      markModelCooldownFromError(modelName, err);
    }
  }

  return buildDeterministicFallbackCopilot(req, capabilities);
}

export async function enhancePromptWithGemini(rawPrompt: string, mode?: string): Promise<{
  enhancedPrompt: string;
  modelUsed: string;
}> {
  const clean = String(rawPrompt || "").trim();
  if (!clean) {
    return {
      enhancedPrompt:
        "Precision multi-part mechanical camera drone with carbon-fiber fuselage, four rotor arms, pitched propellers, optical gimbal lens, and brushed aluminum accents",
      modelUsed: "deterministic-fallback",
    };
  }

  const copilotRes = await runAstraCopilotWithGemini({
    action: "improve_prompt",
    message: `Improve this ${mode || "text-to-3d"} prompt for clean, high-detail 3D mesh generation: ${clean}`,
    prompt: clean,
    mode: (mode as any) || "text-to-3d",
  });

  return {
    enhancedPrompt: copilotRes.suggestedPrompt || `${clean}, clean multi-component silhouette, calibrated PBR materials, crisp bevels`,
    modelUsed: copilotRes.modelUsed,
  };
}
