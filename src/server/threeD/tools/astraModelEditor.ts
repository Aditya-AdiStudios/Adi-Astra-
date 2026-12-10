import crypto from "crypto";
import * as THREE from "three";
import { ThinkingLevel, Type } from "@google/genai";
import { getAI, isModelExhausted, markModelCooldownFromError } from "../../core/aiClients.js";
import { analyzeThreeDRequestWithGemini } from "../gemini3DOrchestrator.js";
import { validateThreeDBinary } from "../meshValidation.js";
import { getStored3DModelBinary, getStored3DModelById, saveGenerated3DModel } from "../threeDStorage.js";
import {
  ADI_ASTRA_3D_ENGINE_IDENTITY,
  type StoredThreeDModel,
  type ThreeDAiEditRequest,
  type ThreeDQualityLevel,
} from "../types.js";
import { exportGroupToGLB, parseGlbBufferToGroup } from "./astraExportStudio.js";
import { inspectProceduralScene } from "./astraMeshInspector.js";
import { disposeSceneResources, runLocalAstraMultiToolPipeline } from "./astraPipelineOrchestrator.js";
import { inspectSemantics3D } from "./astraSemantic3DInspector.js";
import { runAstraTextureStudio } from "./astraTextureStudio.js";

const EDITOR_MODELS = [
  "gemini-3.1-flash-lite",
  "gemini-3.8-flash",
  "gemini-4-hydrogen",
  "gemini-3.5-flash",
];

const EDIT_PLAN_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    strategy: {
      type: Type.STRING,
      description: "patch_existing_glb (for recoloring, changing roughness/metalness, scaling/moving, or removing existing named parts) OR rebuild_assembly (for adding new geometry parts or major structural redesign).",
    },
    summary: { type: Type.STRING, description: "1 sentence summary of the edit." },
    targetMatch: { type: Type.STRING, description: "Substring or keyword matching component name(s) to modify, or ALL." },
    removeMatched: { type: Type.BOOLEAN, description: "True to remove matching component(s)." },
    colorHex: { type: Type.STRING, description: "Optional new hex color e.g. #d4af37." },
    roughness: { type: Type.NUMBER, description: "Optional new roughness 0.04..1.0." },
    metalness: { type: Type.NUMBER, description: "Optional new metalness 0.0..1.0." },
    emissiveHex: { type: Type.STRING, description: "Optional emissive hex glow." },
    emissiveIntensity: { type: Type.NUMBER, description: "Optional emissive intensity 0..2." },
    scaleMultiplier: { type: Type.NUMBER, description: "Optional uniform scale multiplier 0.25..3.0." },
    rebuiltPrompt: {
      type: Type.STRING,
      description: "Complete updated single-object 3D prompt incorporating original object + requested additions/changes (used if strategy is rebuild_assembly).",
    },
  },
  required: ["strategy", "summary", "rebuiltPrompt"],
};

interface EditPlan {
  strategy: "patch_existing_glb" | "rebuild_assembly";
  summary: string;
  targetMatch?: string;
  removeMatched?: boolean;
  colorHex?: string;
  roughness?: number;
  metalness?: number;
  emissiveHex?: string;
  emissiveIntensity?: number;
  scaleMultiplier?: number;
  rebuiltPrompt: string;
}

async function planAiEditWithGemini(options: {
  basePrompt: string;
  editPrompt: string;
  selectedComponentName?: string;
  partNames: string[];
}): Promise<EditPlan> {
  const fallbackRebuild: EditPlan = {
    strategy: "rebuild_assembly",
    summary: `Applied edit: ${options.editPrompt}`,
    rebuiltPrompt: `${options.basePrompt ? `${options.basePrompt}. ` : ""}Apply modification: ${options.editPrompt}${
      options.selectedComponentName ? ` (focus on ${options.selectedComponentName})` : ""
    }`,
  };

  // Fast heuristic check if no AI client available
  let ai;
  try {
    ai = getAI();
  } catch {
    return fallbackRebuild;
  }

  const systemInstruction = `You are the AI 3D Model Editor inside Adi Astra 3D Ultra.
Given the base object prompt, existing mesh component names, optional selected component, and the user's edit instruction:
- Choose "patch_existing_glb" ONLY when the request is purely recoloring, changing material finish (metal, matte, glossy, glowing, glass, gold, carbon, etc.), deleting/hiding named parts, or scaling existing parts.
- Choose "rebuild_assembly" whenever the user asks to ADD new parts/details, change silhouette/proportions fundamentally, or generate missing components.
- Always write a clean, complete "rebuiltPrompt" that merges the base object and the edit request.`;

  for (const modelName of EDITOR_MODELS) {
    if (isModelExhausted(modelName)) continue;
    try {
      const response: any = await Promise.race([
        ai.models.generateContent({
          model: modelName,
          contents: [
            {
              role: "user",
              parts: [
                {
                  text: JSON.stringify({
                    basePrompt: options.basePrompt,
                    selectedComponentName: options.selectedComponentName || null,
                    existingComponents: options.partNames.slice(0, 35),
                    editInstruction: options.editPrompt,
                  }),
                },
              ],
            },
          ],
          config: {
            systemInstruction,
            ...(modelName.startsWith("gemini-4-")
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.XHIGH } }
              : modelName === "gemini-3.1-flash-lite"
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH }, temperature: 0.25 }
              : { temperature: 0.25 }),
            responseMimeType: "application/json",
            responseSchema: EDIT_PLAN_SCHEMA,
          },
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error("Edit planner timeout")), modelName.startsWith("gemini-4-") ? 28000 : 18000)),
      ]);

      const txt = typeof response?.text === "string" ? response.text : "";
      if (!txt) continue;
      const parsed = JSON.parse(txt);
      return {
        strategy: parsed.strategy === "patch_existing_glb" ? "patch_existing_glb" : "rebuild_assembly",
        summary: String(parsed.summary || fallbackRebuild.summary),
        targetMatch: parsed.targetMatch ? String(parsed.targetMatch) : undefined,
        removeMatched: Boolean(parsed.removeMatched),
        colorHex: parsed.colorHex ? String(parsed.colorHex) : undefined,
        roughness: typeof parsed.roughness === "number" ? parsed.roughness : undefined,
        metalness: typeof parsed.metalness === "number" ? parsed.metalness : undefined,
        emissiveHex: parsed.emissiveHex ? String(parsed.emissiveHex) : undefined,
        emissiveIntensity: typeof parsed.emissiveIntensity === "number" ? parsed.emissiveIntensity : undefined,
        scaleMultiplier: typeof parsed.scaleMultiplier === "number" ? parsed.scaleMultiplier : undefined,
        rebuiltPrompt: String(parsed.rebuiltPrompt || fallbackRebuild.rebuiltPrompt),
      };
    } catch (err: any) {
      markModelCooldownFromError(modelName, err);
    }
  }

  return fallbackRebuild;
}

export async function applyAiModelEdit(options: ThreeDAiEditRequest & { userId: string }): Promise<{
  modelRecord: StoredThreeDModel;
  summary: string;
  editStrategy: "patch_existing_glb" | "rebuild_assembly";
}> {
  const editPrompt = String(options.editPrompt || "").trim();
  if (!editPrompt) {
    const err: any = new Error("Enter an AI edit instruction describing what to change.");
    err.statusCode = 400;
    throw err;
  }

  const quality: ThreeDQualityLevel = options.quality || "high";
  const existingModel = options.sourceModelId
    ? await getStored3DModelById({ modelId: options.sourceModelId, userId: options.userId })
    : null;

  const basePrompt = String(options.basePrompt || existingModel?.prompt || existingModel?.title || "").trim();
  if (!basePrompt && !existingModel) {
    const err: any = new Error("Generate or open a 3D model before applying AI edits.");
    err.statusCode = 400;
    throw err;
  }

  const existingBin =
    existingModel && existingModel.format === "glb"
      ? await getStored3DModelBinary({ modelId: existingModel.id, userId: options.userId })
      : null;

  let partNames: string[] = existingModel?.inspectionReport?.components?.map((c) => c.name) || [];
  if (partNames.length === 0 && existingBin) {
    try {
      const parsed = parseGlbBufferToGroup(existingBin.buffer);
      const names: string[] = [];
      parsed.group.traverse((o) => {
        if ((o as THREE.Mesh).isMesh && o.name) names.push(o.name);
      });
      partNames = names;
      disposeSceneResources(parsed.group);
    } catch {}
  }

  const plan = await planAiEditWithGemini({
    basePrompt,
    editPrompt,
    selectedComponentName: options.selectedComponentName,
    partNames,
  });

  // Path A: Direct surgical patch on existing GLB mesh nodes (preserves exact existing geometry!)
  if (plan.strategy === "patch_existing_glb" && existingBin && existingModel) {
    const parsed = parseGlbBufferToGroup(existingBin.buffer);
    try {
      const targetFilter = String(options.selectedComponentName || plan.targetMatch || "ALL").trim().toLowerCase();
      const applyToAll = targetFilter === "all" || !targetFilter;
      const toRemove: THREE.Object3D[] = [];
      let modifiedCount = 0;

      parsed.group.traverse((obj) => {
        if (!(obj as THREE.Mesh).isMesh) return;
        const mesh = obj as THREE.Mesh;
        const mName = (mesh.name || "").toLowerCase();
        const isMatch = applyToAll || mName.includes(targetFilter) || targetFilter.includes(mName);
        if (!isMatch) return;

        if (plan.removeMatched) {
          toRemove.push(mesh);
          modifiedCount += 1;
          return;
        }

        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (!m || !(m as THREE.MeshStandardMaterial).isMeshStandardMaterial) continue;
          const std = m as THREE.MeshStandardMaterial;
          if (plan.colorHex && /^#[0-9a-f]{6}$/i.test(plan.colorHex)) {
            std.color.set(plan.colorHex);
          }
          if (typeof plan.roughness === "number") {
            std.roughness = THREE.MathUtils.clamp(plan.roughness, 0.04, 1);
          }
          if (typeof plan.metalness === "number") {
            std.metalness = THREE.MathUtils.clamp(plan.metalness, 0, 1);
          }
          if (plan.emissiveHex && /^#[0-9a-f]{6}$/i.test(plan.emissiveHex)) {
            std.emissive.set(plan.emissiveHex);
          }
          if (typeof plan.emissiveIntensity === "number") {
            std.emissiveIntensity = THREE.MathUtils.clamp(plan.emissiveIntensity, 0, 2);
          }
          std.needsUpdate = true;
        }

        if (typeof plan.scaleMultiplier === "number" && plan.scaleMultiplier > 0.2 && plan.scaleMultiplier <= 3.0) {
          mesh.scale.multiplyScalar(plan.scaleMultiplier);
        }
        modifiedCount += 1;
      });

      for (const rem of toRemove) {
        rem.parent?.remove(rem);
      }

      if (modifiedCount > 0) {
        const texSets = runAstraTextureStudio(parsed.group, quality);
        const newGlb = exportGroupToGLB(parsed.group, texSets);
        const check = validateThreeDBinary(newGlb, "glb");
        if (check.valid) {
          const meshReport = inspectProceduralScene(parsed.group, 1, 1);
          const semReport = await inspectSemantics3D({
            root: parsed.group,
            prompt: plan.rebuiltPrompt,
            spec: existingModel.geminiSpec,
            quality,
            attempt: 1,
          });
          const saved = await saveGenerated3DModel({
            id: crypto.randomUUID(),
            userId: options.userId,
            title: `${existingModel.title} · Edited`,
            prompt: plan.rebuiltPrompt,
            enhancedPrompt: plan.summary,
            provider: existingModel.provider || "Astra AI Editor",
            modelId: `${existingModel.modelId || ADI_ASTRA_3D_ENGINE_IDENTITY.id}+ai-edit`,
            quality,
            mode: existingModel.mode || "text-to-3d",
            format: "glb",
            meshBuffer: newGlb,
            vertexCount: check.vertexCount || meshReport.totalVertices,
            faceCount: meshReport.totalTriangles,
            geminiSpec: existingModel.geminiSpec,
            pipelineTelemetry: existingModel.pipelineTelemetry,
            inspectionReport: meshReport,
            semanticValidation: semReport,
            blenderScript: existingModel.blenderScript,
          });

          return {
            modelRecord: saved,
            summary: `${plan.summary} (updated ${modifiedCount} component${modifiedCount === 1 ? "" : "s"})`,
            editStrategy: "patch_existing_glb",
          };
        }
      }
    } finally {
      disposeSceneResources(parsed.group);
    }
  }

  // Path B: Full assembly structural rebuild with Gemini spec + Astra Multi-Tool Pipeline
  const updatedSpec = await analyzeThreeDRequestWithGemini({
    prompt: plan.rebuiltPrompt,
    quality,
    mode: "high-detail-3d",
  });

  const localRes = await runLocalAstraMultiToolPipeline({
    prompt: plan.rebuiltPrompt,
    quality,
    method: "gemini-procedural",
    routingReason: `AI Model Edit applied: ${plan.summary}`,
    spec: updatedSpec || options.geminiSpec || existingModel?.geminiSpec,
  });

  const saved = await saveGenerated3DModel({
    id: crypto.randomUUID(),
    userId: options.userId,
    title: existingModel ? `${existingModel.title} · Edited` : localRes.title,
    prompt: plan.rebuiltPrompt,
    enhancedPrompt: localRes.enhancedPrompt,
    provider: "Astra AI Edit",
    modelId: localRes.modelId,
    quality,
    mode: "high-detail-3d",
    format: "glb",
    meshBuffer: localRes.glbBuffer,
    vertexCount: localRes.vertexCount,
    faceCount: localRes.inspectionReport?.totalTriangles,
    geminiSpec: updatedSpec || existingModel?.geminiSpec || null,
    pipelineTelemetry: localRes.telemetry,
    inspectionReport: localRes.inspectionReport,
    semanticValidation: localRes.semanticValidation,
    blenderScript: localRes.blenderScript,
  });

  return {
    modelRecord: saved,
    summary: plan.summary,
    editStrategy: "rebuild_assembly",
  };
}
