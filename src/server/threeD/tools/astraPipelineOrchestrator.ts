import * as THREE from "three";
import type { Gemini3DReferenceImageInput } from "../gemini3DOrchestrator.ts";
import { validateThreeDBinary } from "../meshValidation.ts";
import type {
  AstraPipelineMethod,
  AstraPipelineTelemetry,
  Gemini3DSpec,
  MeshInspectionReport,
  ProceduralAssemblyBlueprint,
  SemanticValidationReport,
  ThreeDProviderId,
  ThreeDQualityLevel,
  ToolExecutionStep,
} from "../types.ts";
import { runAstraBlenderGenerator } from "./astraBlenderGenerator.ts";
import { exportGroupToGLB, parseGlbBufferToGroup } from "./astraExportStudio.ts";
import { inspectProceduralScene } from "./astraMeshInspector.ts";
import { repairProceduralScene } from "./astraMeshRepair.ts";
import { enforceObjectTemplateCompliance } from "./astraObjectTemplates.ts";
import {
  generateComponentBlueprintWithGemini,
  planMeshCorrectionsWithGemini,
} from "./astraPlanner.ts";
import { buildProceduralSceneFromBlueprint } from "./astraProceduralGenerator.ts";
import { inspectSemantics3D } from "./astraSemantic3DInspector.ts";
import { runAstraTextureStudio } from "./astraTextureStudio.ts";

export const MAX_CORRECTION_ATTEMPTS = 3;

export class ThreeDValidationError extends Error {
  statusCode = 422;
  validationFailed = true;
  semanticValidation: SemanticValidationReport;
  inspectionReport: MeshInspectionReport | null;
  pipelineTelemetry: AstraPipelineTelemetry;
  suggestedProviders: ThreeDProviderId[];

  constructor(options: {
    message: string;
    semanticValidation: SemanticValidationReport;
    inspectionReport: MeshInspectionReport | null;
    pipelineTelemetry: AstraPipelineTelemetry;
    suggestedProviders?: ThreeDProviderId[];
  }) {
    super(options.message);
    this.name = "ThreeDValidationError";
    this.semanticValidation = options.semanticValidation;
    this.inspectionReport = options.inspectionReport;
    this.pipelineTelemetry = options.pipelineTelemetry;
    this.suggestedProviders = options.suggestedProviders || ["gemini-fal", "gemini-tripo"];
  }
}

export interface LocalAstraPipelineResult {
  glbBuffer: Buffer;
  vertexCount?: number;
  title: string;
  enhancedPrompt: string;
  blueprint: ProceduralAssemblyBlueprint;
  inspectionReport: MeshInspectionReport | null;
  semanticValidation: SemanticValidationReport;
  telemetry: AstraPipelineTelemetry;
  blenderScript?: string;
  modelId: string;
  providerLabel: string;
}

export function disposeSceneResources(root: THREE.Object3D): void {
  const disposedMats = new Set<THREE.Material>();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }
    const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const mat of mats) {
      if (!disposedMats.has(mat)) {
        disposedMats.add(mat);
        mat.dispose();
      }
    }
  });
}

/**
 * Runs the Adi Astra 3D Ultra local multi-tool pipeline with strict Semantic + Mesh QA:
 * Planner -> Template Structural Audit -> (optional Blender AST + sandbox)
 * -> Geometry Builder + Procedural Generator
 * -> Iterative Semantic + Mesh Inspection & Repair Loop (up to 3 attempts)
 * -> Hard Validation Gate (rejects invalid models instead of exporting broken blocks)
 * -> Procedural PBR Texture Studio -> GLB Export Studio.
 */
export async function runLocalAstraMultiToolPipeline(options: {
  prompt: string;
  quality: ThreeDQualityLevel;
  method: Extract<AstraPipelineMethod, "gemini-procedural" | "gemini-blender">;
  routingReason: string;
  spec?: Gemini3DSpec | null;
  images?: Gemini3DReferenceImageInput[];
}): Promise<LocalAstraPipelineResult> {
  const toolsExecuted: ToolExecutionStep[] = [];
  const tStart = Date.now();

  // 1. Tool 1: Astra 3D Planner -> Component Blueprint
  const tPlanStart = Date.now();
  const { blueprint: rawBlueprint, plannerModel } = await generateComponentBlueprintWithGemini({
    prompt: options.prompt,
    quality: options.quality,
    preferredPipeline: options.method,
    spec: options.spec,
    images: options.images,
  });

  // Structural domain check against 20 specialized object categories
  const templateCheck = enforceObjectTemplateCompliance({
    blueprint: rawBlueprint,
    prompt: options.prompt,
    spec: options.spec,
  });
  let workingBlueprint = templateCheck.blueprint;

  toolsExecuted.push({
    tool: "astra_3d_planner",
    label: "Astra 3D Planner",
    status: "completed",
    detail: templateCheck.templateApplied
      ? `${plannerModel} planned ${rawBlueprint.components.length} parts; aligned to ${workingBlueprint.objectCategory} structural specification (${workingBlueprint.components.length} components: ${templateCheck.reason}).`
      : `${plannerModel} designed ${workingBlueprint.components.length} parametric components & ${workingBlueprint.materials.length} PBR materials.`,
    durationMs: Date.now() - tPlanStart,
  });

  if (options.images && options.images.length > 0) {
    toolsExecuted.push({
      tool: "astra_image_to_3d",
      label: "Astra Image-to-3D",
      status: "skipped",
      detail: `Performed Gemini Vision analysis on ${options.images.length} image(s); neural image-to-3D mesh synthesis requires cloud provider (fal.ai / Tripo).`,
      durationMs: 0,
    });
  }

  let blenderScript: string | undefined;
  let blenderExecutedNatively = false;

  // 2. Optional Tool 3: Astra Blender Generator
  if (options.method === "gemini-blender") {
    const tBlenderStart = Date.now();
    const blenderRes = await runAstraBlenderGenerator(workingBlueprint);
    blenderScript = blenderRes.script;
    blenderExecutedNatively = blenderRes.executedNatively;

    toolsExecuted.push({
      tool: "astra_blender_generator",
      label: "Astra Blender Generator",
      status: blenderRes.executedNatively ? "completed" : "skipped",
      detail: blenderRes.executionNote,
      durationMs: Date.now() - tBlenderStart,
    });

    if (blenderRes.executedNatively && blenderRes.glbBuffer) {
      const check = validateThreeDBinary(blenderRes.glbBuffer, "glb");
      if (check.valid) {
        // Still run Mesh & Semantic 3D Inspector on native Blender GLB before approving export!
        const parsed = parseGlbBufferToGroup(blenderRes.glbBuffer);
        try {
          const tSemStart = Date.now();
          const blenderMeshReport = inspectProceduralScene(parsed.group, 1, 2);
          const semanticReport = await inspectSemantics3D({
            root: parsed.group,
            prompt: options.prompt,
            blueprint: workingBlueprint,
            spec: options.spec,
            quality: options.quality,
            attempt: 1,
          });
          toolsExecuted.push({
            tool: "astra_mesh_inspector",
            label: "Astra Mesh Inspector",
            status: blenderMeshReport.passed ? "completed" : "failed",
            detail: `${blenderMeshReport.totalMeshes} meshes, ${blenderMeshReport.totalTriangles.toLocaleString()} triangles.`,
            durationMs: 0,
          });
          toolsExecuted.push({
            tool: "astra_semantic_3d_inspector",
            label: "Astra Semantic 3D Inspector",
            status: semanticReport.passed ? "completed" : "failed",
            detail: `Score ${semanticReport.score}/100 (${semanticReport.detectedObjectLabel}). Views: ${semanticReport.previewViewsRendered.join(", ")}.`,
            durationMs: Date.now() - tSemStart,
          });

          if (semanticReport.passed && blenderMeshReport.nanVertices === 0) {
            toolsExecuted.push({
              tool: "astra_export_studio",
              label: "Astra Export Studio",
              status: "completed",
              detail: `Validated native Blender GLB (${blenderRes.glbBuffer.length} bytes, formats ready: GLB, GLTF, OBJ, STL, BPY).`,
              durationMs: 0,
            });

            const telemetry: AstraPipelineTelemetry = {
              selectedMethod: "gemini-blender",
              costTier: "free-local",
              costEstimateLabel: "$0 (Local Blender Sandbox)",
              routingReason: options.routingReason,
              toolsExecuted,
              correctionAttempts: 0,
              maxCorrectionAttempts: MAX_CORRECTION_ATTEMPTS,
              blenderScriptGenerated: true,
              blenderExecutedNatively: true,
              textureGenerationMode: "procedural-pbr",
              exportFormatsReady: ["glb", "gltf", "obj", "stl"],
              inspectionPassed: blenderMeshReport.passed,
              semanticValidationPassed: true,
              semanticScore: semanticReport.score,
              componentCount: blenderMeshReport.totalMeshes || workingBlueprint.components.length,
            };

            return {
              glbBuffer: blenderRes.glbBuffer,
              vertexCount: check.vertexCount || blenderMeshReport.totalVertices,
              title: workingBlueprint.title,
              enhancedPrompt: options.spec?.canonicalPrompt || workingBlueprint.summary || options.prompt,
              blueprint: workingBlueprint,
              inspectionReport: blenderMeshReport,
              semanticValidation: semanticReport,
              telemetry,
              blenderScript,
              modelId: `${plannerModel}+blender-cli`,
              providerLabel: "Gemini + Blender 3D",
            };
          }
        } finally {
          disposeSceneResources(parsed.group);
        }
      }
    }
  }

  // 3. Tool 2 + Tool 4: Astra Procedural Generator & Geometry Builder
  const tBuildStart = Date.now();
  let { root } = buildProceduralSceneFromBlueprint(workingBlueprint);
  const buildDuration = Date.now() - tBuildStart;

  try {
    toolsExecuted.push({
      tool: "astra_geometry_builder",
      label: "Astra Geometry Builder",
      status: "completed",
      detail: "Constructed loft hulls, swept aerodynamic arms, hollow cylinders, pitched airfoil blades, yokes, gears & CSG geometry.",
      durationMs: buildDuration,
    });
    toolsExecuted.push({
      tool: "astra_procedural_generator",
      label: "Astra Procedural Generator",
      status: "completed",
      detail: "Assembled parent-child Three.js hierarchy with symmetry transforms and y=0 grounding.",
      durationMs: 0,
    });

    // 4. Iterative Quality Loop: Mesh Inspector + Semantic 3D Inspector + Repair up to 3 attempts
    let correctionAttempts = 0;
    const tInspectStart = Date.now();
    let meshReport = inspectProceduralScene(root, 1, 2);
    let semanticReport = await inspectSemantics3D({
      root,
      prompt: options.prompt,
      blueprint: workingBlueprint,
      spec: options.spec,
      quality: options.quality,
      attempt: 1,
    });

    while ((!meshReport.passed || !semanticReport.passed) && correctionAttempts < MAX_CORRECTION_ATTEMPTS) {
      correctionAttempts += 1;

      const templateFix = enforceObjectTemplateCompliance({
        blueprint: workingBlueprint,
        prompt: options.prompt,
        spec: options.spec,
        semanticReport,
      });

      const corrections = await planMeshCorrectionsWithGemini({
        prompt: options.prompt,
        blueprint: workingBlueprint,
        report: meshReport,
        semanticReport,
      });

      let fixes = 0;
      let repairNotes: string[] = [];

      if (templateFix.templateApplied) {
        workingBlueprint = templateFix.blueprint;
        disposeSceneResources(root);
        root = buildProceduralSceneFromBlueprint(workingBlueprint).root;
        fixes += workingBlueprint.components.length;
        repairNotes.push(templateFix.reason || "Applied structural template alignment");
      }

      if (corrections?.diagnosis) {
        repairNotes.push(corrections.diagnosis);
      }

      fixes += repairProceduralScene(root, meshReport, corrections);

      toolsExecuted.push({
        tool: "astra_mesh_repair",
        label: "Astra Mesh Repair",
        status: "repaired",
        detail: `Correction pass ${correctionAttempts}/${MAX_CORRECTION_ATTEMPTS}: applied ${fixes} structural/geometry fixes (${repairNotes.join("; ") || "re-aligned hierarchy & bounds"}).`,
        durationMs: 0,
      });

      meshReport = inspectProceduralScene(root, correctionAttempts + 1, 2);
      semanticReport = await inspectSemantics3D({
        root,
        prompt: options.prompt,
        blueprint: workingBlueprint,
        spec: options.spec,
        quality: options.quality,
        attempt: correctionAttempts + 1,
      });
    }

    toolsExecuted.push({
      tool: "astra_mesh_inspector",
      label: "Astra Mesh Inspector",
      status: meshReport.passed ? "completed" : "failed",
      detail: `${meshReport.totalMeshes} meshes, ${meshReport.totalTriangles.toLocaleString()} triangles, ${
        meshReport.disconnectedComponents.length === 0 ? "all components connected" : `${meshReport.disconnectedComponents.length} disconnected`
      }.`,
      durationMs: Date.now() - tInspectStart,
    });

    toolsExecuted.push({
      tool: "astra_semantic_3d_inspector",
      label: "Astra Semantic 3D Inspector",
      status: semanticReport.passed ? "completed" : "failed",
      detail: `Score ${semanticReport.score}/100 — Detected "${semanticReport.detectedObjectLabel}". ${semanticReport.silhouetteNotes}`,
      durationMs: Date.now() - tInspectStart,
    });

    // HARD VALIDATION GATE: Do NOT mark failed geometry as complete or export misleading GLB!
    if (!semanticReport.passed || !meshReport.passed) {
      const missingList = [
        ...semanticReport.missingComponents,
        ...semanticReport.dimensionOrPlacementIssues,
        ...meshReport.issues.filter((i) => i.severity === "error").map((i) => i.message),
      ];
      const failureTelemetry: AstraPipelineTelemetry = {
        selectedMethod: options.method,
        costTier: "free-local",
        costEstimateLabel: "$0 (Validation Rejected)",
        routingReason: options.routingReason,
        toolsExecuted,
        correctionAttempts,
        maxCorrectionAttempts: MAX_CORRECTION_ATTEMPTS,
        blenderScriptGenerated: Boolean(blenderScript),
        blenderExecutedNatively: false,
        textureGenerationMode: "none",
        exportFormatsReady: [],
        inspectionPassed: meshReport.passed,
        semanticValidationPassed: semanticReport.passed,
        semanticScore: semanticReport.score,
        componentCount: meshReport.totalMeshes,
        validationFailed: true,
        suggestedProviders: ["gemini-fal", "gemini-tripo"],
      };

      throw new ThreeDValidationError({
        message: `3D Semantic QA failed after ${correctionAttempts} repair attempts (score ${semanticReport.score}/100): ${
          missingList.slice(0, 3).join("; ") || semanticReport.silhouetteNotes
        }. Switch to Gemini + fal.ai or Tripo 3D, or refine your prompt and retry.`,
        semanticValidation: semanticReport,
        inspectionReport: meshReport,
        pipelineTelemetry: failureTelemetry,
        suggestedProviders: ["gemini-fal", "gemini-tripo"],
      });
    }

    // 5. Tool 5: Astra Texture Studio -> Procedural PNG PBR maps & guaranteed UVs
    const tTexStart = Date.now();
    const mapResolution = options.quality === "high" || options.quality === "ultra" ? 256 : 128;
    const textureSets = runAstraTextureStudio(root, options.quality);
    toolsExecuted.push({
      tool: "astra_texture_studio",
      label: "Astra Texture Studio",
      status: "completed",
      detail: `Synthesized ${textureSets.size} procedural PBR map sets (${mapResolution}px Base Color, Normal, Metallic-Roughness PNGs + UVs; procedural synthesis, not AI textures).`,
      durationMs: Date.now() - tTexStart,
    });

    // 6. Tool 9: Astra Export Studio -> GLB 2.0 binary + verification
    const tExpStart = Date.now();
    const glbBuffer = exportGroupToGLB(root, textureSets);
    const glbCheck = validateThreeDBinary(glbBuffer, "glb");
    if (!glbCheck.valid) {
      throw new Error(glbCheck.reason || "Generated 3D GLB failed final integrity check.");
    }

    toolsExecuted.push({
      tool: "astra_export_studio",
      label: "Astra Export Studio",
      status: "completed",
      detail: `Exported validated hierarchical GLB 2.0 (${(glbBuffer.length / 1024).toFixed(1)} KB); ready for GLB, GLTF, OBJ, STL.`,
      durationMs: Date.now() - tExpStart,
    });

    const telemetry: AstraPipelineTelemetry = {
      selectedMethod: options.method,
      costTier: "free-local",
      costEstimateLabel: "$0 (Free Local Pipeline)",
      routingReason: options.routingReason,
      toolsExecuted,
      correctionAttempts,
      maxCorrectionAttempts: MAX_CORRECTION_ATTEMPTS,
      blenderScriptGenerated: Boolean(blenderScript),
      blenderExecutedNatively,
      textureGenerationMode: "procedural-pbr",
      exportFormatsReady: ["glb", "gltf", "obj", "stl"],
      inspectionPassed: meshReport.passed,
      semanticValidationPassed: semanticReport.passed,
      semanticScore: semanticReport.score,
      componentCount: meshReport.totalMeshes,
    };

    return {
      glbBuffer,
      vertexCount: glbCheck.vertexCount || meshReport.totalVertices,
      title: workingBlueprint.title,
      enhancedPrompt:
        options.spec?.canonicalPrompt ||
        `${workingBlueprint.summary} (${meshReport.totalMeshes} components, ${meshReport.totalTriangles} triangles, semantic ${semanticReport.score}/100, built in ${Date.now() - tStart}ms)`,
      blueprint: workingBlueprint,
      inspectionReport: meshReport,
      semanticValidation: semanticReport,
      telemetry,
      blenderScript,
      modelId: `${plannerModel}+${options.method}`,
      providerLabel: options.method === "gemini-blender" ? "Gemini + Blender 3D" : "Gemini Procedural 3D",
    };
  } finally {
    disposeSceneResources(root);
  }
}
