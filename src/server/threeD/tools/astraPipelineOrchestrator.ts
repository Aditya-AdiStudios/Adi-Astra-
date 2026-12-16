import * as THREE from "three";
import type { Gemini3DReferenceImageInput } from "../gemini3DOrchestrator.js";
import { validateThreeDBinary } from "../meshValidation.js";
import type {
  AstraPipelineMethod,
  AstraPipelineTelemetry,
  Gemini3DSpec,
  MeshInspectionReport,
  ProceduralAssemblyBlueprint,
  SemanticValidationReport,
  ThreeDExecutionLogItem,
  ThreeDJobStatus,
  ThreeDProgressivePreviewStage,
  ThreeDProgressStageId,
  ThreeDProviderId,
  ThreeDQualityLevel,
  ThreeDStageState,
  ToolExecutionStep,
} from "../types.js";
import { runAstraBlenderGenerator } from "./astraBlenderGenerator.js";
import { exportGroupToGLB, parseGlbBufferToGroup } from "./astraExportStudio.js";
import { inspectProceduralScene } from "./astraMeshInspector.js";
import { repairProceduralScene } from "./astraMeshRepair.js";
import { enforceObjectTemplateCompliance } from "./astraObjectTemplates.js";
import {
  generateComponentBlueprintWithGemini,
  planMeshCorrectionsWithGemini,
} from "./astraPlanner.js";
import { buildProceduralSceneFromBlueprint } from "./astraProceduralGenerator.js";
import { inspectSemantics3D } from "./astraSemantic3DInspector.js";
import { runAstraTextureStudio } from "./astraTextureStudio.js";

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

export interface PipelineStageUpdateEvent {
  stageId: ThreeDProgressStageId;
  status: ThreeDStageState["status"];
  jobStatus?: ThreeDJobStatus;
  progress?: number;
  statusMessage?: string;
  currentTool?: string;
  currentProvider?: string;
  detail?: string;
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

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new Error("3D generation aborted.");
  }
}

/**
 * Exports a neutral studio-clay GLB snapshot from either the full Three.js scene
 * or a base structural subset without disturbing materials on the live working scene.
 */
function exportClayPreviewBuffer(sourceRoot: THREE.Group, clayColorHex = "#c7cdd6"): Buffer {
  const clayMat = new THREE.MeshStandardMaterial({
    name: "AstraSculptingClay",
    color: new THREE.Color(clayColorHex),
    roughness: 0.78,
    metalness: 0.05,
  });
  const clayRoot = new THREE.Group();
  clayRoot.name = sourceRoot.name || "ClayPreview";

  const cloneWithClay = (src: THREE.Object3D, dstParent: THREE.Object3D) => {
    for (const child of src.children) {
      if ((child as THREE.Mesh).isMesh) {
        const srcMesh = child as THREE.Mesh;
        const clonedMesh = new THREE.Mesh(srcMesh.geometry.clone(), clayMat);
        clonedMesh.name = srcMesh.name;
        clonedMesh.position.copy(srcMesh.position);
        clonedMesh.rotation.copy(srcMesh.rotation);
        clonedMesh.scale.copy(srcMesh.scale);
        clonedMesh.userData = { ...srcMesh.userData };
        dstParent.add(clonedMesh);
        cloneWithClay(srcMesh, clonedMesh);
      } else {
        const grp = new THREE.Group();
        grp.name = child.name;
        grp.position.copy(child.position);
        grp.rotation.copy(child.rotation);
        grp.scale.copy(child.scale);
        dstParent.add(grp);
        cloneWithClay(child, grp);
      }
    }
  };

  try {
    cloneWithClay(sourceRoot, clayRoot);
    return exportGroupToGLB(clayRoot);
  } finally {
    disposeSceneResources(clayRoot);
  }
}

function buildPrimaryClaySubsetBlueprint(blueprint: ProceduralAssemblyBlueprint): ProceduralAssemblyBlueprint {
  const primaryIds = new Set<string>();
  const primaryOrSecondary = blueprint.components.filter(
    (c) => c.role === "primary" || c.role === "secondary"
  );
  // Pick core primary + first half of major structural secondary silhouettes so clay_base looks meaningfully coarse-to-detailed
  const subset = primaryOrSecondary.slice(0, Math.max(3, Math.ceil(primaryOrSecondary.length * 0.45)));
  for (const c of subset) primaryIds.add(c.id);

  // Ensure every selected component's parent chain is included
  let added = true;
  while (added) {
    added = false;
    for (const comp of blueprint.components) {
      if (primaryIds.has(comp.id) && comp.parentId && !primaryIds.has(comp.parentId)) {
        primaryIds.add(comp.parentId);
        added = true;
      }
    }
  }

  return {
    ...blueprint,
    components: blueprint.components.filter((c) => primaryIds.has(c.id)),
  };
}

/**
 * Runs the Adi Astra 3D Ultra local multi-tool pipeline with strict Semantic + Mesh QA
 * and emits progressive Tripo-style clay-to-PBR 3D preview GLBs at every milestone.
 */
export async function runLocalAstraMultiToolPipeline(options: {
  prompt: string;
  quality: ThreeDQualityLevel;
  method: Extract<AstraPipelineMethod, "gemini-procedural" | "gemini-blender">;
  routingReason: string;
  spec?: Gemini3DSpec | null;
  images?: Gemini3DReferenceImageInput[];
  abortSignal?: AbortSignal;
  onStageUpdate?: (event: PipelineStageUpdateEvent) => Promise<void> | void;
  onLog?: (entry: Omit<ThreeDExecutionLogItem, "id" | "timestamp">) => void;
  onPreviewGlb?: (stage: ThreeDProgressivePreviewStage, glbBuffer: Buffer, label: string) => Promise<void> | void;
}): Promise<LocalAstraPipelineResult> {
  const toolsExecuted: ToolExecutionStep[] = [];
  const tStart = Date.now();
  const providerLabel = options.method === "gemini-blender" ? "astra-blender" : "astra-procedural";

  const logEvent = (
    stage: string,
    tool: string,
    status: ThreeDExecutionLogItem["status"],
    message: string,
    provider = providerLabel,
    error?: string
  ) => {
    options.onLog?.({ stage, tool, provider, status, message, error });
  };

  throwIfAborted(options.abortSignal);

  // 1. Tool 1: Astra 3D Planner -> Component Blueprint
  const tPlanStart = Date.now();
  logEvent("blueprint", "astra_3d_planner", "started", "Generating hierarchical component blueprint with Gemini...", "gemini");
  const { blueprint: rawBlueprint, plannerModel } = await generateComponentBlueprintWithGemini({
    prompt: options.prompt,
    quality: options.quality,
    preferredPipeline: options.method,
    spec: options.spec,
    images: options.images,
    abortSignal: options.abortSignal,
    onLog: logEvent,
  });

  throwIfAborted(options.abortSignal);

  const templateCheck = enforceObjectTemplateCompliance({
    blueprint: rawBlueprint,
    prompt: options.prompt,
    spec: options.spec,
  });
  let workingBlueprint = templateCheck.blueprint;

  const planDetail = templateCheck.templateApplied
    ? `${plannerModel} planned ${rawBlueprint.components.length} parts; aligned to ${workingBlueprint.objectCategory} (${workingBlueprint.components.length} components: ${templateCheck.reason}).`
    : `${plannerModel} designed ${workingBlueprint.components.length} parametric components & ${workingBlueprint.materials.length} PBR materials.`;

  toolsExecuted.push({
    tool: "astra_3d_planner",
    label: "Astra 3D Planner",
    status: "completed",
    detail: planDetail,
    durationMs: Date.now() - tPlanStart,
  });
  logEvent("blueprint", "astra_3d_planner", "completed", planDetail, plannerModel);

  await options.onStageUpdate?.({
    stageId: "blueprint",
    status: "completed",
    jobStatus: "generating",
    progress: 28,
    statusMessage: `Blueprint ready (${workingBlueprint.components.length} hierarchical parts)`,
    currentTool: "astra_geometry_builder",
    currentProvider: providerLabel,
    detail: planDetail,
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
    throwIfAborted(options.abortSignal);
    logEvent("clay_base", "astra_blender_generator", "started", "Synthesizing AST-validated Blender bpy script...", "astra-blender");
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
    logEvent(
      "clay_base",
      "astra_blender_generator",
      blenderRes.executedNatively ? "completed" : "info",
      blenderRes.executionNote,
      "astra-blender"
    );

    if (blenderRes.executedNatively && blenderRes.glbBuffer) {
      const check = validateThreeDBinary(blenderRes.glbBuffer, "glb");
      if (check.valid) {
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
            await options.onPreviewGlb?.("final_export", blenderRes.glbBuffer, "Blender CLI Native GLB");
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

  throwIfAborted(options.abortSignal);

  // Stage A: Primary Structural Clay Geometry (Tripo-style coarse clay blockout preview)
  await options.onStageUpdate?.({
    stageId: "clay_base",
    status: "running",
    jobStatus: "generating",
    progress: 35,
    statusMessage: "Sculpting primary structural clay geometry...",
    currentTool: "astra_geometry_builder",
    currentProvider: providerLabel,
  });

  if (options.onPreviewGlb) {
    const baseBlueprint = buildPrimaryClaySubsetBlueprint(workingBlueprint);
    const baseBuilt = buildProceduralSceneFromBlueprint(baseBlueprint);
    try {
      const clayBaseGlb = exportClayPreviewBuffer(baseBuilt.root, "#c7cdd6");
      await options.onPreviewGlb("clay_base", clayBaseGlb, "Stage 1 · Primary Clay Silhouette");
      logEvent("clay_base", "astra_geometry_builder", "completed", `Emitted coarse clay blockout (${baseBlueprint.components.length} primary hulls).`);
    } finally {
      disposeSceneResources(baseBuilt.root);
    }
  }

  await options.onStageUpdate?.({
    stageId: "clay_base",
    status: "completed",
    jobStatus: "generating",
    progress: 44,
    statusMessage: "Primary clay hulls constructed",
    currentTool: "astra_procedural_generator",
    currentProvider: providerLabel,
  });

  throwIfAborted(options.abortSignal);

  // Stage B: Full Multi-Part Clay Assembly
  await options.onStageUpdate?.({
    stageId: "clay_assembly",
    status: "running",
    jobStatus: "generating",
    progress: 50,
    statusMessage: `Assembling all ${workingBlueprint.components.length} parametric components...`,
    currentTool: "astra_procedural_generator",
    currentProvider: providerLabel,
  });

  const tBuildStart = Date.now();
  let { root } = buildProceduralSceneFromBlueprint(workingBlueprint);
  const buildDuration = Date.now() - tBuildStart;

  try {
    toolsExecuted.push({
      tool: "astra_geometry_builder",
      label: "Astra Geometry Builder",
      status: "completed",
      detail: "Constructed loft hulls, swept aerodynamic wings/arms, canopies, intakes, nozzles, tires & gears.",
      durationMs: buildDuration,
    });
    toolsExecuted.push({
      tool: "astra_procedural_generator",
      label: "Astra Procedural Generator",
      status: "completed",
      detail: "Assembled parent-child Three.js hierarchy with symmetry transforms and y=0 grounding.",
      durationMs: 0,
    });

    if (options.onPreviewGlb) {
      const clayAssemblyGlb = exportClayPreviewBuffer(root, "#d1d5db");
      await options.onPreviewGlb("clay_assembly", clayAssemblyGlb, "Stage 2 · Full Clay Assembly");
    }

    logEvent("clay_assembly", "astra_procedural_generator", "completed", `Full ${workingBlueprint.components.length}-part assembly constructed.`);
    await options.onStageUpdate?.({
      stageId: "clay_assembly",
      status: "completed",
      jobStatus: "validating",
      progress: 60,
      statusMessage: "Running 3D geometry & semantic inspection...",
      currentTool: "astra_mesh_inspector",
      currentProvider: "gemini",
    });

    throwIfAborted(options.abortSignal);

    // Stage C: Iterative Quality Loop: Mesh Inspector + Semantic 3D Inspector + Repair up to 3 attempts
    await options.onStageUpdate?.({
      stageId: "validation_repair",
      status: "running",
      jobStatus: "validating",
      progress: 64,
      statusMessage: "Inspecting geometry topology, grounding & semantic accuracy...",
      currentTool: "astra_semantic_3d_inspector",
      currentProvider: "gemini",
    });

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
      abortSignal: options.abortSignal,
    });

    while ((!meshReport.passed || !semanticReport.passed) && correctionAttempts < MAX_CORRECTION_ATTEMPTS) {
      throwIfAborted(options.abortSignal);
      correctionAttempts += 1;

      await options.onStageUpdate?.({
        stageId: "validation_repair",
        status: "running",
        jobStatus: "repairing",
        progress: 64 + correctionAttempts * 4,
        statusMessage: `Repairing mesh alignment & structure (pass ${correctionAttempts}/${MAX_CORRECTION_ATTEMPTS})...`,
        currentTool: "astra_mesh_repair",
        currentProvider: providerLabel,
      });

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
      const repairNotes: string[] = [];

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

      const repairDetail = `Correction pass ${correctionAttempts}/${MAX_CORRECTION_ATTEMPTS}: applied ${fixes} fixes (${repairNotes.join("; ") || "re-aligned hierarchy & bounds"}).`;
      toolsExecuted.push({
        tool: "astra_mesh_repair",
        label: "Astra Mesh Repair",
        status: "repaired",
        detail: repairDetail,
        durationMs: 0,
      });
      logEvent("validation_repair", "astra_mesh_repair", "repaired", repairDetail);

      meshReport = inspectProceduralScene(root, correctionAttempts + 1, 2);
      semanticReport = await inspectSemantics3D({
        root,
        prompt: options.prompt,
        blueprint: workingBlueprint,
        spec: options.spec,
        quality: options.quality,
        attempt: correctionAttempts + 1,
        abortSignal: options.abortSignal,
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

    if (options.onPreviewGlb) {
      const clayRefinedGlb = exportClayPreviewBuffer(root, "#dbe1e8");
      await options.onPreviewGlb("clay_refined", clayRefinedGlb, "Stage 3 · Verified & Grounded Clay Mesh");
    }

    logEvent(
      "validation_repair",
      "astra_semantic_3d_inspector",
      "completed",
      `Verified ${meshReport.totalMeshes} meshes (${meshReport.totalTriangles.toLocaleString()} tris), semantic score ${semanticReport.score}/100.`,
      semanticReport.visionModel || "gemini"
    );

    await options.onStageUpdate?.({
      stageId: "validation_repair",
      status: "completed",
      jobStatus: "texturing",
      progress: 76,
      statusMessage: `Verified geometry (Semantic ${semanticReport.score}/100) · Synthesizing PBR textures...`,
      currentTool: "astra_texture_studio",
      currentProvider: providerLabel,
      detail: `Semantic ${semanticReport.score}/100 · ${meshReport.totalTriangles.toLocaleString()} triangles`,
    });

    throwIfAborted(options.abortSignal);

    // Stage D: Tool 5: Astra Texture Studio -> Procedural PNG PBR maps & guaranteed UVs
    await options.onStageUpdate?.({
      stageId: "pbr_texturing",
      status: "running",
      jobStatus: "texturing",
      progress: 82,
      statusMessage: "Baking procedural PBR Base Color, Normal, AO & Roughness maps...",
      currentTool: "astra_texture_studio",
      currentProvider: providerLabel,
    });

    const tTexStart = Date.now();
    const mapResolution = options.quality === "high" || options.quality === "ultra" ? 256 : 128;
    const textureSets = runAstraTextureStudio(root, options.quality);
    const texDetail = `Synthesized ${textureSets.size} procedural PBR map sets (${mapResolution}px Base Color, Normal, Metallic-Roughness + AO PNGs).`;

    toolsExecuted.push({
      tool: "astra_texture_studio",
      label: "Astra Texture Studio",
      status: "completed",
      detail: texDetail,
      durationMs: Date.now() - tTexStart,
    });
    logEvent("pbr_texturing", "astra_texture_studio", "completed", texDetail);

    throwIfAborted(options.abortSignal);

    // Stage E: Tool 9: Astra Export Studio -> GLB 2.0 binary + verification
    const tExpStart = Date.now();
    const glbBuffer = exportGroupToGLB(root, textureSets);
    const glbCheck = validateThreeDBinary(glbBuffer, "glb");
    if (!glbCheck.valid) {
      throw new Error(glbCheck.reason || "Generated 3D GLB failed final integrity check.");
    }

    if (options.onPreviewGlb) {
      await options.onPreviewGlb("pbr_materials", glbBuffer, "Stage 4 · Textured PBR Assembly");
    }

    await options.onStageUpdate?.({
      stageId: "pbr_texturing",
      status: "completed",
      jobStatus: "uploading",
      progress: 90,
      statusMessage: "Packaging verified GLB 2.0 & multi-format CAD exports...",
      currentTool: "astra_export_studio",
      currentProvider: providerLabel,
      detail: texDetail,
    });

    await options.onStageUpdate?.({
      stageId: "final_export",
      status: "running",
      jobStatus: "uploading",
      progress: 94,
      statusMessage: "Validating final GLB binary...",
      currentTool: "astra_export_studio",
      currentProvider: providerLabel,
    });

    await options.onPreviewGlb?.("final_export", glbBuffer, "Stage 5 · Final Exported GLB");

    toolsExecuted.push({
      tool: "astra_export_studio",
      label: "Astra Export Studio",
      status: "completed",
      detail: `Exported validated hierarchical GLB 2.0 (${(glbBuffer.length / 1024).toFixed(1)} KB); ready for GLB, GLTF, OBJ, STL.`,
      durationMs: Date.now() - tExpStart,
    });
    logEvent(
      "final_export",
      "astra_export_studio",
      "completed",
      `Validated GLB (${(glbBuffer.length / 1024).toFixed(1)} KB, ${meshReport.totalMeshes} parts).`
    );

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
