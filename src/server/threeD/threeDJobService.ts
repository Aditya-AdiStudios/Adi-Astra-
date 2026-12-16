import crypto from "crypto";
import { analyzeThreeDRequestWithGemini, type Gemini3DReferenceImageInput } from "./gemini3DOrchestrator.js";
import {
  fetchFal3DOutput,
  isFalConfigured,
  pollFal3DStatus,
  submitFal3DJob,
} from "./fal3DClient.js";
import {
  inferFormatFromUrlOrContentType,
  validateReferenceImageInput,
  validateThreeDBinary,
  type ValidatedReferenceImage,
} from "./meshValidation.js";
import {
  abortJobExecution,
  clearJobAbortController,
  emitJobEvent,
  registerJobAbortController,
  storePreviewGlb,
} from "./threeDJobEvents.js";
import {
  getSignedMeshUrlForSavedModel,
  isSupabase3DStorageConfigured,
  saveGenerated3DModel,
  uploadReferenceImageToStorage,
  uploadSourceMeshForEnhancement,
} from "./threeDStorage.js";
import { isBlenderAvailable } from "./tools/astraBlenderGenerator.js";
import { parseGlbBufferToGroup } from "./tools/astraExportStudio.js";
import { analyzeReferenceImagesFor3D } from "./tools/astraImageTo3D.js";
import { inspectProceduralScene } from "./tools/astraMeshInspector.js";
import {
  disposeSceneResources,
  MAX_CORRECTION_ATTEMPTS,
  runLocalAstraMultiToolPipeline,
} from "./tools/astraPipelineOrchestrator.js";
import { selectPipelineAndToolsWithGemini } from "./tools/astraPlanner.js";
import { inspectSemantics3D } from "./tools/astraSemantic3DInspector.js";
import {
  getTripoApiKey,
  isTripoConfigured,
  pollTripoTask,
  submitTripoTask,
} from "./tripo3DClient.js";
import { hasGeminiApiKey } from "../core/aiClients.js";
import {
  getRecentDeduplicatedJob,
  getThreeDJobForUser,
  listUserThreeDJobs,
  recordDeduplicatedJob,
  saveThreeDJob,
  signJobResumeToken,
  verifyJobResumeToken,
} from "./threeDJobStore.js";
import {
  ADI_ASTRA_3D_ENGINE_IDENTITY,
  type AstraPipelineMethod,
  type AstraPipelineTelemetry,
  type Gemini3DSpec,
  type SemanticValidationReport,
  type ThreeDCapabilitiesResponse,
  type ThreeDEnhanceOptions,
  type ThreeDExecutionLogItem,
  type ThreeDFileFormat,
  type ThreeDGenerationMode,
  type ThreeDJobState,
  type ThreeDJobStatus,
  type ThreeDMultiViewImages,
  type ThreeDPreviewStageRef,
  type ThreeDProgressivePreviewStage,
  type ThreeDProgressStageId,
  type ThreeDProviderId,
  type ThreeDQualityLevel,
  type ThreeDStageState,
} from "./types.js";

export { getTripoApiKey, isTripoConfigured };

const LOCAL_JOB_TIMEOUT_MS = 180_000;
const CLOUD_JOB_TIMEOUT_MS = 5 * 60_000;
const activeCloudPollers = new Set<string>();

function createInitialStages(providerHint: string): ThreeDStageState[] {
  return [
    {
      id: "prompt_analysis",
      label: "Prompt & Intent Analysis",
      tool: "astra_image_to_3d",
      provider: "gemini",
      status: "waiting",
    },
    {
      id: "routing",
      label: "Multi-Tool Pipeline Routing",
      tool: "astra_3d_planner",
      provider: "gemini",
      status: "waiting",
    },
    {
      id: "blueprint",
      label: "Hierarchical Component Blueprint",
      tool: "astra_3d_planner",
      provider: "gemini",
      status: "waiting",
    },
    {
      id: "clay_base",
      label: "Primary Structural Clay Geometry",
      tool: "astra_geometry_builder",
      provider: providerHint,
      status: "waiting",
    },
    {
      id: "clay_assembly",
      label: "Full Multi-Part Assembly",
      tool: "astra_procedural_generator",
      provider: providerHint,
      status: "waiting",
    },
    {
      id: "validation_repair",
      label: "Mesh & Semantic Verification",
      tool: "astra_semantic_3d_inspector",
      provider: "gemini",
      status: "waiting",
    },
    {
      id: "pbr_texturing",
      label: "PBR Material & Texture Synthesis",
      tool: "astra_texture_studio",
      provider: providerHint,
      status: "waiting",
    },
    {
      id: "final_export",
      label: "GLB Packaging & Final Export",
      tool: "astra_export_studio",
      provider: "adi-astra-3d-ultra",
      status: "waiting",
    },
  ];
}

function updateStageInJob(
  job: ThreeDJobState,
  stageId: ThreeDProgressStageId,
  status: ThreeDStageState["status"],
  options?: { detail?: string; tool?: string; provider?: string }
): void {
  const stages = Array.isArray(job.stages) ? [...job.stages] : createInitialStages(job.providerUsed);
  const now = Date.now();
  const nextStages = stages.map((stage) => {
    if (stage.id !== stageId) return stage;
    return {
      ...stage,
      status,
      ...(options?.detail !== undefined ? { detail: options.detail } : {}),
      ...(options?.tool ? { tool: options.tool } : {}),
      ...(options?.provider ? { provider: options.provider } : {}),
      startedAt: stage.startedAt || (status === "running" || status === "completed" ? now : undefined),
      completedAt:
        status === "completed" || status === "failed" || status === "cancelled" || status === "skipped"
          ? now
          : stage.completedAt,
    };
  });
  job.stages = nextStages;
}

function appendLogToJob(
  job: ThreeDJobState,
  entry: Omit<ThreeDExecutionLogItem, "id" | "timestamp">
): ThreeDExecutionLogItem {
  const item: ThreeDExecutionLogItem = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: Date.now(),
    ...entry,
  };
  const existing = Array.isArray(job.executionLogs) ? job.executionLogs : [];
  job.executionLogs = [...existing, item].slice(-60);
  const legacyLine = `[${item.tool}] ${item.message}${item.error ? ` (${item.error})` : ""}`;
  job.logs = [...(job.logs || []), legacyLine].slice(-30);
  return item;
}

async function persistAndEmitJob(
  job: ThreeDJobState,
  eventType: "stage" | "progress" | "done" | "error"
): Promise<void> {
  job.updatedAt = Date.now();
  await saveThreeDJob(job);
  emitJobEvent(job.jobId, { type: eventType, job: { ...job } });
}

export async function listThreeDJobsForUser(userId: string, limit = 30): Promise<ThreeDJobState[]> {
  return await listUserThreeDJobs(userId, limit);
}

export async function getThreeDCapabilities(): Promise<ThreeDCapabilitiesResponse> {
  const falReady = isFalConfigured();
  const tripoReady = isTripoConfigured();
  const blenderBinaryAvailable = await isBlenderAvailable();
  const geminiReady = hasGeminiApiKey();

  return {
    engineIdentity: { ...ADI_ASTRA_3D_ENGINE_IDENTITY },
    providers: {
      auto: {
        available: geminiReady || falReady || tripoReady,
        label: "Automatic 3D",
        description: "Gemini evaluates complexity and routes to the optimal local or cloud 3D pipeline.",
        costTier: "free-local",
      },
      "gemini-procedural": {
        available: geminiReady,
        configured: geminiReady,
        label: "Gemini Procedural 3D",
        description: "Multi-component Three.js + Geometry Builder + Texture Studio + Inspector/Repair ($0 local).",
        costTier: "free-local",
      },
      "gemini-blender": {
        available: geminiReady,
        configured: geminiReady,
        blenderBinaryAvailable,
        label: "Gemini + Blender 3D",
        description: blenderBinaryAvailable
          ? "AST-validated Blender bpy assembly inside isolated sandbox + PBR Texture Studio ($0 local)."
          : "Generates AST-validated Blender bpy script & compiles multi-part GLB via Geometry Builder ($0 local).",
        costTier: "free-local",
      },
      "gemini-fal": {
        available: falReady,
        configured: falReady,
        label: "Gemini + fal.ai 3D",
        description: "Gemini architectural planner paired with fal.ai cloud PBR mesh synthesis.",
        costTier: "external-paid",
      },
      "gemini-tripo": {
        available: tripoReady,
        configured: tripoReady,
        label: "Gemini + Tripo 3D",
        description: "Gemini architectural planner paired with Tripo V3.1 cloud PBR generation.",
        costTier: "external-paid",
      },
      fal: {
        available: falReady,
        configured: falReady,
        label: "fal.ai Direct",
        description: "Direct Text, Image, Multi-view, and Remesh 3D generation on fal.ai.",
      },
      tripo: {
        available: tripoReady,
        configured: tripoReady,
        label: "Tripo V3.1",
        description: "Direct Tripo V3.1 PBR Text-to-3D and Image-to-3D generation.",
      },
    },
    toolsRegistered: [
      "astra_3d_planner",
      "astra_procedural_generator",
      "astra_blender_generator",
      "astra_geometry_builder",
      "astra_texture_studio",
      "astra_mesh_inspector",
      "astra_semantic_3d_inspector",
      "astra_mesh_repair",
      "astra_image_to_3d",
      "astra_export_studio",
    ],
    blenderBinaryAvailable,
    geminiAnalyzerAvailable: geminiReady,
    supabaseStorageAvailable: isSupabase3DStorageConfigured(),
    supportedModes: ["text-to-3d", "image-to-3d", "multi-view-to-3d", "high-detail-3d", "enhance-3d"],
    modeSupport: [
      {
        id: "text-to-3d",
        label: "Text to 3D",
        description: "Generate complete multi-component PBR 3D geometry and textures from a text prompt.",
        supported: geminiReady || falReady || tripoReady,
        supportedProviders: ["gemini-procedural", "gemini-blender", "gemini-fal", "gemini-tripo", "fal", "tripo"],
      },
      {
        id: "image-to-3d",
        label: "Image to 3D",
        description: "Analyze a reference photo with Gemini Vision and reconstruct 3D geometry & PBR materials.",
        supported: geminiReady || falReady || tripoReady,
        supportedProviders: ["gemini-procedural", "gemini-blender", "gemini-fal", "gemini-tripo", "fal", "tripo"],
      },
      {
        id: "multi-view-to-3d",
        label: "Multi-view to 3D",
        description: "Reconstruct 360° consistent 3D geometry from Front, Back, Left, and Right views (fal.ai / Tripo V3.1).",
        supported: falReady || tripoReady,
        supportedProviders: ["gemini-fal", "gemini-tripo", "fal", "tripo"],
        requiresMultiView: true,
      },
      {
        id: "high-detail-3d",
        label: "High-detail 3D",
        description: "Multi-pass component assembly, CSG booleans, PBR PNG textures, or maximum cloud polycount.",
        supported: geminiReady || falReady || tripoReady,
        supportedProviders: ["gemini-blender", "gemini-procedural", "gemini-fal", "gemini-tripo", "fal", "tripo"],
      },
      {
        id: "enhance-3d",
        label: "Enhance 3D Asset",
        description: "Remesh, clean topology (quad/triangle), and bake PBR textures onto an existing 3D asset via fal.ai tripo3d/remesh.",
        supported: falReady && isSupabase3DStorageConfigured(),
        supportedProviders: ["gemini-fal", "fal"],
        requiresSourceMesh: true,
      },
    ],
    supportedImageFormats: ["image/jpeg", "image/png", "image/webp"],
    supportedMeshFormats: ["glb", "gltf", "obj", "stl", "fbx", "ply"],
    exportFormats: ["glb", "gltf", "obj", "stl"],
    maxReferenceImageBytes: 10 * 1024 * 1024,
    maxCorrectionAttempts: MAX_CORRECTION_ATTEMPTS,
    qualityTiers: [
      {
        id: "standard",
        label: "Standard",
        description: "Fast 6+ component assembly or optimized cloud mesh generation.",
        providerCapabilities: "6+ procedural parts + 128px PNG PBR maps · Cloud ~30k polys",
      },
      {
        id: "high",
        label: "High",
        description: "Detailed 8+ component geometry, lathes/extrudes/gears, PBR maps & auto-repair.",
        providerCapabilities: "8+ parametric parts + CSG/bevels + 3-pass inspection · Cloud ~60k polys",
      },
      {
        id: "ultra",
        label: "Ultra",
        description: "Maximum component breakdown (10–24 parts), Blender script + PBR studio or Ultra cloud.",
        providerCapabilities: "10-24 detailed components + Blender bpy + multi-format CAD export · Cloud up to 120k",
      },
    ],
    billingEstimate: {
      localCostLabel: "$0 (Local Gemini Procedural & Blender bpy)",
      cloudAvailable: falReady || tripoReady,
      cloudNote: falReady || tripoReady
        ? `Cloud AI providers enabled (${[falReady ? "fal.ai" : "", tripoReady ? "Tripo V3.1" : ""].filter(Boolean).join(" & ")}) — consumes external API credits.`
        : "No external cloud 3D API keys configured — local $0 pipelines active.",
    },
  };
}

function normalizeProvider(raw?: string): ThreeDProviderId {
  const p = String(raw || "auto").toLowerCase().trim();
  if (p === "gemini-procedural" || p === "procedural") return "gemini-procedural";
  if (p === "gemini-blender" || p === "blender") return "gemini-blender";
  if (p === "gemini-fal" || p === "gemini" || p === "adi3d" || p === "adi-astra-3d-ultra") return "gemini-fal";
  if (p === "gemini-tripo") return "gemini-tripo";
  if (p === "fal" || p === "fal.ai") return "fal";
  if (p === "tripo") return "tripo";
  return "auto";
}

function normalizeQuality(raw?: string): ThreeDQualityLevel {
  const q = String(raw || "high").toLowerCase().trim();
  if (q === "standard" || q === "fast") return "standard";
  if (q === "ultra" || q === "extreme") return "ultra";
  return "high";
}

function normalizeMode(raw?: string, hasMultiView?: boolean, hasSingleImage?: boolean, hasSourceMesh?: boolean): ThreeDGenerationMode {
  const m = String(raw || "").toLowerCase().trim();
  if (m === "text-to-3d" || m === "image-to-3d" || m === "multi-view-to-3d" || m === "high-detail-3d" || m === "enhance-3d") {
    return m;
  }
  if (hasSourceMesh) return "enhance-3d";
  if (hasMultiView) return "multi-view-to-3d";
  if (hasSingleImage) return "image-to-3d";
  return "text-to-3d";
}

export function checkPaid3DProviderAuthorization(options: {
  userId: string;
  provider: "fal" | "tripo";
  billingAuthorized?: boolean;
}): { authorized: boolean; reason?: string } {
  const isConfigured = options.provider === "tripo" ? isTripoConfigured() : isFalConfigured();
  if (!isConfigured) {
    return {
      authorized: false,
      reason:
        options.provider === "tripo"
          ? "TRIPO_API_KEY is not configured on the server."
          : "FAL_KEY is not configured on the server.",
    };
  }
  if (process.env.ADI_PAID_3D_BILLING_ACTIVE === "false" || options.billingAuthorized === false) {
    return {
      authorized: false,
      reason: "Paid cloud 3D billing/account authorization is disabled for this session.",
    };
  }
  if (process.env.REQUIRE_AUTH_FOR_PAID_3D === "true" && options.userId === "guest") {
    return {
      authorized: false,
      reason: "Sign in to an authorized account with active billing to run paid cloud 3D providers.",
    };
  }
  return { authorized: true };
}

function isTerminalJobStatus(status: ThreeDJobStatus): boolean {
  return (
    status === "completed" ||
    status === "failed" ||
    status === "cancelled" ||
    status === "timed_out"
  );
}

export function startCloudJobMonitorIfNeeded(jobId: string, userId: string): void {
  if (activeCloudPollers.has(jobId)) return;
  activeCloudPollers.add(jobId);

  void (async () => {
    try {
      while (activeCloudPollers.has(jobId)) {
        await new Promise((resolve) => setTimeout(resolve, 2500));
        const current = await getThreeDJobForUser(jobId, userId);
        if (!current || isTerminalJobStatus(current.status)) {
          break;
        }
        if (current.providerUsed !== "fal" && current.providerUsed !== "tripo") {
          break;
        }
        const res = await pollThreeDJobProgress({ jobId, userId });
        if (isTerminalJobStatus(res.job.status)) {
          break;
        }
      }
    } catch {
      // Poller stops quietly; explicit client GET polling or next SSE connect can still inspect status
    } finally {
      activeCloudPollers.delete(jobId);
    }
  })();
}

/**
 * Orchestrates Adi Astra 3D Ultra jobs asynchronously across all 5 supported modes.
 * Always validates inputs & paid authorization synchronously, saves the initial job immediately,
 * kicks off background execution, and returns immediately so HTTP POST /api/3d/generate responds with 202.
 */
export async function startThreeDGenerationJob(options: {
  userId: string;
  mode?: string;
  prompt?: string;
  referenceImageData?: string;
  multiViewImages?: ThreeDMultiViewImages;
  sourceModelId?: string;
  sourceMeshUrl?: string;
  sourceMeshData?: string;
  sourceMeshFormat?: ThreeDFileFormat;
  enhanceOptions?: ThreeDEnhanceOptions;
  provider?: string;
  quality?: string;
  billingAuthorized?: boolean;
}): Promise<{ job: ThreeDJobState; jobToken: string; deduplicated: boolean }> {
  const rawPrompt = String(options.prompt || "").trim();
  const hasRefImage = Boolean(options.referenceImageData && String(options.referenceImageData).trim());
  const rawViews = options.multiViewImages || {};
  const viewEntries = (["front", "back", "left", "right"] as const)
    .map((k) => [k, String(rawViews[k] || "").trim()] as const)
    .filter(([, val]) => Boolean(val));
  const hasMultiView = viewEntries.length > 0;
  const hasSourceMesh = Boolean(
    (options.sourceModelId && String(options.sourceModelId).trim()) ||
      (options.sourceMeshUrl && String(options.sourceMeshUrl).trim()) ||
      (options.sourceMeshData && String(options.sourceMeshData).trim())
  );

  const mode = normalizeMode(options.mode, hasMultiView, hasRefImage, hasSourceMesh);
  const providerRequested = normalizeProvider(options.provider);
  let quality = normalizeQuality(options.quality);

  if (mode === "high-detail-3d" && quality === "standard") {
    quality = "high";
  }

  if (rawPrompt.length > 1500) {
    const err: any = new Error("3D prompt exceeds 1500 characters.");
    err.statusCode = 400;
    throw err;
  }
  if (mode === "text-to-3d" && !rawPrompt) {
    const err: any = new Error("Please enter a 3D prompt describing the object you want to generate.");
    err.statusCode = 400;
    throw err;
  }
  if (mode === "image-to-3d" && !hasRefImage) {
    const err: any = new Error("Image-to-3D mode requires an uploaded JPG, PNG, or WEBP reference image.");
    err.statusCode = 400;
    throw err;
  }
  if (mode === "high-detail-3d" && !rawPrompt && !hasRefImage && !hasMultiView) {
    const err: any = new Error("High-detail 3D mode requires a prompt or reference image.");
    err.statusCode = 400;
    throw err;
  }
  if (mode === "multi-view-to-3d") {
    if (viewEntries.length < 2) {
      const err: any = new Error("Multi-view Image to 3D requires at least 2 view images (Front plus Back, Left, or Right).");
      err.statusCode = 400;
      throw err;
    }
    if (!rawViews.front) {
      const err: any = new Error("Multi-view Image to 3D requires a Front view image.");
      err.statusCode = 400;
      throw err;
    }
  }
  if (mode === "enhance-3d" && !hasSourceMesh) {
    const err: any = new Error("3D Asset Enhancement requires selecting an existing saved 3D model or uploading a GLB/OBJ/FBX/STL mesh file.");
    err.statusCode = 400;
    throw err;
  }

  let validatedImg: ValidatedReferenceImage | null = null;
  let imageHash = "";
  if (hasRefImage) {
    try {
      validatedImg = validateReferenceImageInput({ base64OrDataUri: String(options.referenceImageData) });
      imageHash = crypto.createHash("sha256").update(validatedImg.buffer).digest("hex").slice(0, 16);
    } catch (imgErr: any) {
      imgErr.statusCode = 400;
      throw imgErr;
    }
  }

  const validatedViews: Partial<Record<"front" | "back" | "left" | "right", ValidatedReferenceImage>> = {};
  let multiViewHash = "";
  if (hasMultiView) {
    const hashParts: string[] = [];
    for (const [viewKey, rawData] of viewEntries) {
      try {
        const vImg = validateReferenceImageInput({ base64OrDataUri: rawData });
        validatedViews[viewKey] = vImg;
        hashParts.push(`${viewKey}:${crypto.createHash("sha256").update(vImg.buffer).digest("hex").slice(0, 12)}`);
      } catch (imgErr: any) {
        imgErr.statusCode = 400;
        imgErr.message = `${viewKey.toUpperCase()} view image error: ${imgErr.message}`;
        throw imgErr;
      }
    }
    multiViewHash = hashParts.join(",");
  }

  const dedupKey = crypto
    .createHash("sha256")
    .update(
      `${options.userId}|${providerRequested}|${quality}|${mode}|${rawPrompt.toLowerCase()}|${imageHash}|${multiViewHash}|${options.sourceModelId || ""}|${options.sourceMeshUrl || ""}`
    )
    .digest("hex");

  const existingDedup = await getRecentDeduplicatedJob(dedupKey);
  if (existingDedup && existingDedup.job.userId === options.userId) {
    return { job: existingDedup.job, jobToken: existingDedup.jobToken, deduplicated: true };
  }

  const falReady = isFalConfigured();
  const tripoReady = isTripoConfigured();
  const falAuth = checkPaid3DProviderAuthorization({
    userId: options.userId,
    provider: "fal",
    billingAuthorized: options.billingAuthorized,
  });
  const tripoAuth = checkPaid3DProviderAuthorization({
    userId: options.userId,
    provider: "tripo",
    billingAuthorized: options.billingAuthorized,
  });
  const paidProviderAuthorized = falAuth.authorized || tripoAuth.authorized;
  const modeRequiresCloud = mode === "multi-view-to-3d" || mode === "enhance-3d";
  const modeRequiresFal = mode === "enhance-3d";

  if (
    (modeRequiresFal && (providerRequested === "tripo" || providerRequested === "gemini-tripo" || providerRequested === "gemini-procedural" || providerRequested === "gemini-blender")) ||
    (modeRequiresCloud && (providerRequested === "gemini-procedural" || providerRequested === "gemini-blender"))
  ) {
    const err: any = new Error(
      mode === "multi-view-to-3d"
        ? "Multi-view Image to 3D requires cloud reconstruction (choose Automatic 3D, Gemini + fal.ai 3D, or Gemini + Tripo 3D)."
        : "3D Asset Enhancement (remeshing & texture baking) requires fal.ai cloud remesh (choose Automatic 3D or Gemini + fal.ai 3D)."
    );
    err.statusCode = 400;
    throw err;
  }

  // Enforce explicit paid provider checks synchronously before accepting the async job
  if ((providerRequested === "tripo" || providerRequested === "gemini-tripo") && !tripoAuth.authorized) {
    const err: any = new Error(tripoAuth.reason || "Tripo V3.1 requires TRIPO_API_KEY and billing authorization.");
    err.statusCode = 402;
    throw err;
  }
  if ((providerRequested === "fal" || providerRequested === "gemini-fal") && !falAuth.authorized) {
    const err: any = new Error(falAuth.reason || "fal.ai 3D requires FAL_KEY and billing authorization.");
    err.statusCode = 402;
    throw err;
  }
  if (modeRequiresCloud && !paidProviderAuthorized) {
    const err: any = new Error(
      mode === "enhance-3d"
        ? falAuth.reason || "3D Asset Enhancement requires fal.ai configuration and billing authorization."
        : "Multi-view 3D requires either fal.ai or Tripo V3.1 configured with billing authorization."
    );
    err.statusCode = 402;
    throw err;
  }

  // Validate source mesh synchronously for enhance-3d so invalid payloads return 400 immediately
  let resolvedSourceMeshUrl: string | undefined;
  let enhancedTitleFallback = "Enhanced 3D Asset";
  if (mode === "enhance-3d") {
    if (options.sourceMeshUrl && /^https:\/\//i.test(options.sourceMeshUrl.trim())) {
      resolvedSourceMeshUrl = options.sourceMeshUrl.trim();
    } else if (options.sourceModelId) {
      const savedSource = await getSignedMeshUrlForSavedModel({
        modelId: String(options.sourceModelId).trim(),
        userId: options.userId,
      });
      if (!savedSource?.signedUrl) {
        const err: any = new Error(
          "Selected source 3D model could not be signed for enhancement. Ensure Supabase Storage is configured and you own the model."
        );
        err.statusCode = 400;
        throw err;
      }
      resolvedSourceMeshUrl = savedSource.signedUrl;
      enhancedTitleFallback = `${savedSource.title} (Enhanced)`;
    } else if (options.sourceMeshData) {
      const rawMesh = String(options.sourceMeshData).trim();
      const base64Clean = rawMesh.includes(",") ? rawMesh.split(",")[1] || "" : rawMesh;
      const meshBuffer = Buffer.from(base64Clean, "base64");
      const fmt: ThreeDFileFormat = options.sourceMeshFormat || "glb";
      const validation = validateThreeDBinary(meshBuffer, fmt);
      if (!validation.valid) {
        const err: any = new Error(validation.reason || "Uploaded 3D mesh failed integrity validation.");
        err.statusCode = 400;
        throw err;
      }
      const uploadedMesh = await uploadSourceMeshForEnhancement({
        userId: options.userId,
        buffer: meshBuffer,
        format: validation.format,
      });
      if (!uploadedMesh.signedUrl) {
        const err: any = new Error(
          "3D Asset Enhancement requires Supabase Storage to generate a signed mesh URL for the external remesh worker."
        );
        err.statusCode = 503;
        throw err;
      }
      resolvedSourceMeshUrl = uploadedMesh.signedUrl;
    }
  }

  const jobId = crypto.randomUUID();
  const now = Date.now();
  const initialProviderUsed: ThreeDJobState["providerUsed"] =
    providerRequested === "gemini-blender"
      ? "astra-blender"
      : providerRequested === "tripo" || providerRequested === "gemini-tripo"
      ? "tripo"
      : providerRequested === "fal" || providerRequested === "gemini-fal"
      ? "fal"
      : "astra-procedural";

  const initialJob: ThreeDJobState = {
    jobId,
    userId: options.userId,
    engineId: ADI_ASTRA_3D_ENGINE_IDENTITY.id,
    status: "analyzing",
    progress: 4,
    indeterminateProgress: false,
    statusMessage: "Analyzing 3D prompt & preparing multi-tool execution...",
    currentTool: "astra_3d_planner",
    currentProvider: "gemini",
    stages: createInitialStages(initialProviderUsed),
    executionLogs: [],
    previews: [],
    providerRequested,
    providerUsed: initialProviderUsed,
    modelId: providerRequested === "gemini-blender" ? "adi-astra-blender-v2" : "adi-astra-3d-ultra",
    quality,
    mode,
    prompt:
      rawPrompt ||
      (mode === "enhance-3d"
        ? enhancedTitleFallback
        : mode === "multi-view-to-3d"
        ? "Multi-view 3D Asset"
        : "Image to 3D Asset"),
    enhancedPrompt: rawPrompt || enhancedTitleFallback,
    createdAt: now,
    updatedAt: now,
  };

  updateStageInJob(initialJob, "prompt_analysis", "running", {
    detail: "Evaluating subject geometry, materials, and structural intent...",
    provider: "gemini",
  });
  appendLogToJob(initialJob, {
    stage: "prompt_analysis",
    tool: "astra_3d_planner",
    provider: "gemini",
    status: "started",
    message: `Job accepted (${mode}, ${quality}, requested=${providerRequested}).`,
  });

  await saveThreeDJob(initialJob);
  const jobToken = signJobResumeToken(initialJob);
  recordDeduplicatedJob(dedupKey, jobId, jobToken);

  // Run the entire analysis, routing, progressive geometry & texturing in the background so POST /api/3d/generate returns 202 immediately
  void runAsyncJobWorker({
    job: initialJob,
    jobToken,
    rawPrompt,
    hasRefImage,
    hasMultiView,
    validatedImg,
    validatedViews,
    mode,
    quality,
    providerRequested,
    falReady,
    tripoReady,
    paidProviderAuthorized,
    modeRequiresCloud,
    resolvedSourceMeshUrl,
    enhancedTitleFallback,
    enhanceOptions: options.enhanceOptions,
  });

  return { job: initialJob, jobToken, deduplicated: false };
}

async function runAsyncJobWorker(params: {
  job: ThreeDJobState;
  jobToken: string;
  rawPrompt: string;
  hasRefImage: boolean;
  hasMultiView: boolean;
  validatedImg: ValidatedReferenceImage | null;
  validatedViews: Partial<Record<"front" | "back" | "left" | "right", ValidatedReferenceImage>>;
  mode: ThreeDGenerationMode;
  quality: ThreeDQualityLevel;
  providerRequested: ThreeDProviderId;
  falReady: boolean;
  tripoReady: boolean;
  paidProviderAuthorized: boolean;
  modeRequiresCloud: boolean;
  resolvedSourceMeshUrl?: string;
  enhancedTitleFallback: string;
  enhanceOptions?: ThreeDEnhanceOptions;
}): Promise<void> {
  const { job, jobToken } = params;
  const abortController = registerJobAbortController(job.jobId);
  let timedOut = false;
  const timeoutTimer = setTimeout(() => {
    timedOut = true;
    abortController.abort(new Error("3D generation job timed out after 180 seconds."));
  }, LOCAL_JOB_TIMEOUT_MS);

  const checkCancelledOrTimeout = (): boolean => {
    if (job.status === "cancelled" || job.status === "timed_out") return true;
    if (abortController.signal.aborted) {
      if (timedOut) {
        job.status = "timed_out";
        job.timedOutAt = Date.now();
        job.indeterminateProgress = false;
        job.error = "3D generation timed out before completion.";
        job.statusMessage = job.error;
        appendLogToJob(job, {
          stage: "timeout",
          tool: job.currentTool || "astra_3d_planner",
          provider: job.currentProvider || job.providerUsed,
          status: "failed",
          message: "Job exceeded execution timeout.",
          error: job.error,
        });
      } else {
        job.status = "cancelled";
        job.cancelledAt = job.cancelledAt || Date.now();
      }
      return true;
    }
    return false;
  };
  const isJobTimedOut = (): boolean => job.status === "timed_out";

  try {
    const geminiImages: Gemini3DReferenceImageInput[] = [];
    if (params.hasMultiView) {
      for (const viewKey of ["front", "back", "left", "right"] as const) {
        const vImg = params.validatedViews[viewKey];
        if (vImg) {
          geminiImages.push({
            view: viewKey,
            mimeType: vImg.mimeType,
            base64Data: vImg.buffer.toString("base64"),
          });
        }
      }
    } else if (params.validatedImg) {
      geminiImages.push({
        view: "single",
        mimeType: params.validatedImg.mimeType,
        base64Data: params.validatedImg.buffer.toString("base64"),
      });
    }

    // Step 1: Gemini Prompt / Vision Spec Analysis
    let geminiSpec: Gemini3DSpec | null = null;
    if (params.providerRequested !== "fal" && params.mode !== "enhance-3d") {
      if (geminiImages.length > 0) {
        const imgRes = await analyzeReferenceImagesFor3D({
          prompt: params.rawPrompt,
          quality: params.quality,
          mode: params.mode,
          images: geminiImages,
        });
        geminiSpec = imgRes.spec;
      } else {
        geminiSpec = await analyzeThreeDRequestWithGemini({
          prompt: params.rawPrompt,
          quality: params.quality,
          mode: params.mode,
          referenceImages: [],
        });
      }
    }

    if (checkCancelledOrTimeout()) {
      if (isJobTimedOut()) {
        await persistAndEmitJob(job, "error");
      }
      return;
    }

    updateStageInJob(job, "prompt_analysis", "completed", {
      detail: geminiSpec
        ? `Classified as ${geminiSpec.objectCategory || geminiSpec.category} (${geminiSpec.parts?.length || 0} components)`
        : "Prompt intent parsed",
      provider: geminiSpec?.analyzerModel || "gemini",
    });
    updateStageInJob(job, "routing", "running", {
      detail: "Selecting optimal 3D pipeline and geometry tools...",
      provider: "gemini",
    });
    job.geminiSpec = geminiSpec;
    job.progress = 12;
    job.statusMessage = "Routing 3D generation tools...";
    job.currentTool = "astra_3d_planner";
    const routeStartEntry = appendLogToJob(job, {
      stage: "routing",
      tool: "astra_3d_planner",
      provider: "gemini",
      status: "started",
      message: "Evaluating model complexity and selecting 3D pipeline...",
    });
    emitJobEvent(job.jobId, { type: "log", jobId: job.jobId, entry: routeStartEntry });
    await persistAndEmitJob(job, "stage");

    // Step 2: Gemini Tool Routing
    const blenderAvailable = await isBlenderAvailable();
    const routingDecision = await selectPipelineAndToolsWithGemini({
      prompt: params.rawPrompt,
      mode: params.mode,
      quality: params.quality,
      requestedProvider: params.providerRequested,
      hasReferenceImage: params.hasRefImage,
      hasMultiView: params.hasMultiView,
      blenderAvailable,
      falConfigured: params.falReady,
      tripoConfigured: params.tripoReady,
      paidProviderAuthorized: params.paidProviderAuthorized,
      images: geminiImages,
    });

    if (checkCancelledOrTimeout()) {
      if (isJobTimedOut()) {
        await persistAndEmitJob(job, "error");
      }
      return;
    }

    if (geminiSpec) {
      geminiSpec.pipelineMethod = routingDecision.selectedMethod;
      geminiSpec.costTier = routingDecision.costTier;
      geminiSpec.routingRationale = routingDecision.rationale;
    }

    updateStageInJob(job, "routing", "completed", {
      detail: `${routingDecision.selectedMethod} (${routingDecision.rationale})`,
      provider: routingDecision.plannerModel,
    });
    job.progress = 18;
    const routeDoneEntry = appendLogToJob(job, {
      stage: "routing",
      tool: "astra_3d_planner",
      provider: routingDecision.plannerModel,
      status: "completed",
      message: `Selected ${routingDecision.selectedMethod}: ${routingDecision.rationale}`,
    });
    emitJobEvent(job.jobId, { type: "log", jobId: job.jobId, entry: routeDoneEntry });

    const runLocalExecution = async (
      localMethod: Extract<AstraPipelineMethod, "gemini-procedural" | "gemini-blender">,
      reasonNote: string
    ) => {
      job.providerUsed = localMethod === "gemini-blender" ? "astra-blender" : "astra-procedural";
      job.currentProvider = job.providerUsed;
      job.status = "generating";
      job.statusMessage = "Generating hierarchical component blueprint...";
      updateStageInJob(job, "blueprint", "running", {
        detail: "Building hierarchical transforms and part specifications...",
        provider: "gemini",
      });
      await persistAndEmitJob(job, "stage");

      const localRes = await runLocalAstraMultiToolPipeline({
        prompt: params.rawPrompt || geminiSpec?.canonicalPrompt || "Detailed multi-part 3D object",
        quality: params.quality,
        method: localMethod,
        routingReason: reasonNote,
        spec: geminiSpec,
        images: geminiImages,
        abortSignal: abortController.signal,
        onStageUpdate: async (evt) => {
          if (checkCancelledOrTimeout()) return;
          if (evt.jobStatus) job.status = evt.jobStatus;
          if (typeof evt.progress === "number") job.progress = evt.progress;
          if (evt.statusMessage) job.statusMessage = evt.statusMessage;
          if (evt.currentTool) job.currentTool = evt.currentTool;
          if (evt.currentProvider) job.currentProvider = evt.currentProvider;
          job.indeterminateProgress = false;
          updateStageInJob(job, evt.stageId, evt.status, {
            detail: evt.detail,
            tool: evt.currentTool,
            provider: evt.currentProvider,
          });
          await persistAndEmitJob(job, "stage");
        },
        onLog: (logEntry) => {
          const item = appendLogToJob(job, logEntry);
          emitJobEvent(job.jobId, { type: "log", jobId: job.jobId, entry: item });
        },
        onPreviewGlb: async (stage: ThreeDProgressivePreviewStage, glbBuffer: Buffer, label: string) => {
          if (checkCancelledOrTimeout()) return;
          const byteLength = storePreviewGlb(job.jobId, stage, glbBuffer);
          const url = `/api/3d/jobs/${encodeURIComponent(job.jobId)}/preview/${stage}?jobToken=${encodeURIComponent(jobToken)}`;
          const previewRef: ThreeDPreviewStageRef = {
            stage,
            label,
            url,
            createdAt: Date.now(),
            byteLength,
          };
          const prevList = Array.isArray(job.previews) ? job.previews.filter((p) => p.stage !== stage) : [];
          job.previews = [...prevList, previewRef];
          job.updatedAt = Date.now();
          await saveThreeDJob(job);
          emitJobEvent(job.jobId, {
            type: "preview",
            jobId: job.jobId,
            preview: previewRef,
            job: { ...job },
          });
        },
      });

      if (checkCancelledOrTimeout()) {
        if (isJobTimedOut()) {
          await persistAndEmitJob(job, "error");
        }
        return;
      }

      job.status = "uploading";
      job.progress = 96;
      job.statusMessage = "Saving verified GLB model to studio library...";
      await persistAndEmitJob(job, "progress");

      const saved = await saveGenerated3DModel({
        id: job.jobId,
        userId: job.userId,
        title: localRes.title || geminiSpec?.title || params.rawPrompt.slice(0, 48) || "Adi 3D Asset",
        prompt: params.rawPrompt || geminiSpec?.title || localRes.title,
        enhancedPrompt: localRes.enhancedPrompt,
        provider: localRes.providerLabel,
        modelId: localRes.modelId,
        quality: params.quality,
        mode: params.mode,
        format: "glb",
        meshBuffer: localRes.glbBuffer,
        vertexCount: localRes.vertexCount,
        faceCount: localRes.inspectionReport?.totalTriangles,
        geminiSpec,
        pipelineTelemetry: localRes.telemetry,
        inspectionReport: localRes.inspectionReport,
        semanticValidation: localRes.semanticValidation,
        blenderScript: localRes.blenderScript,
      });

      updateStageInJob(job, "final_export", "completed", {
        detail: `Exported ${(saved.fileSize / 1024).toFixed(1)} KB GLB (${localRes.telemetry.componentCount} parts)`,
        provider: localRes.providerLabel,
      });

      job.status = "completed";
      job.progress = 100;
      job.indeterminateProgress = false;
      job.statusMessage = `${localRes.providerLabel} ready (${localRes.telemetry.componentCount} parts · Semantic ${localRes.semanticValidation.score}/100)`;
      job.modelId = localRes.modelId;
      job.enhancedPrompt = localRes.enhancedPrompt;
      job.pipelineTelemetry = localRes.telemetry;
      job.inspectionReport = localRes.inspectionReport;
      job.semanticValidation = localRes.semanticValidation;
      job.blenderScript = localRes.blenderScript;
      job.format = saved.format;
      job.modelUrl = saved.modelUrl;
      job.downloadUrl = saved.downloadUrl;
      job.thumbnailUrl = saved.thumbnailUrl;
      job.fileSize = saved.fileSize;
      job.modelRecord = saved;

      const doneLog = appendLogToJob(job, {
        stage: "final_export",
        tool: "astra_export_studio",
        provider: localRes.providerLabel,
        status: "completed",
        message: job.statusMessage,
      });
      emitJobEvent(job.jobId, { type: "log", jobId: job.jobId, entry: doneLog });
      await persistAndEmitJob(job, "done");
    };

    if (
      routingDecision.selectedMethod === "gemini-procedural" ||
      routingDecision.selectedMethod === "gemini-blender"
    ) {
      await runLocalExecution(routingDecision.selectedMethod, routingDecision.rationale);
      return;
    }

    // Cloud execution path (fal.ai or Tripo V3.1)
    const providerUsed: "fal" | "tripo" =
      routingDecision.selectedMethod === "gemini-tripo" ? "tripo" : "fal";
    job.providerUsed = providerUsed;
    job.currentProvider = providerUsed;

    const enhancedPrompt =
      geminiSpec?.canonicalPrompt ||
      params.rawPrompt ||
      (params.mode === "enhance-3d"
        ? params.enhancedTitleFallback
        : "High-detail realistic 3D object reconstructed cleanly from reference views");
    job.enhancedPrompt = enhancedPrompt;

    let workerImageInput: string | undefined;
    if (params.validatedImg) {
      const uploadedRef = await uploadReferenceImageToStorage({
        userId: job.userId,
        buffer: params.validatedImg.buffer,
        mimeType: params.validatedImg.mimeType,
        extension: params.validatedImg.extension,
      });
      workerImageInput = uploadedRef.publicSignedUrl || params.validatedImg.dataUri;
    }

    let workerMultiViewInputs: ThreeDMultiViewImages | undefined;
    if (params.hasMultiView) {
      workerMultiViewInputs = {};
      for (const viewKey of ["front", "back", "left", "right"] as const) {
        const vImg = params.validatedViews[viewKey];
        if (!vImg) continue;
        const uploadedRef = await uploadReferenceImageToStorage({
          userId: job.userId,
          buffer: vImg.buffer,
          mimeType: vImg.mimeType,
          extension: vImg.extension,
        });
        workerMultiViewInputs[viewKey] = uploadedRef.publicSignedUrl || vImg.dataUri;
      }
    }

    const externalTelemetry: AstraPipelineTelemetry = {
      selectedMethod: providerUsed === "tripo" ? "gemini-tripo" : "gemini-fal",
      costTier: "external-paid",
      costEstimateLabel: "External Cloud API",
      routingReason: routingDecision.rationale,
      actualProvider: providerUsed === "tripo" ? "Tripo V3.1" : "fal.ai 3D",
      toolsExecuted: [
        {
          tool: "astra_3d_planner",
          label: "Astra 3D Planner",
          status: "completed",
          detail: `${routingDecision.plannerModel} routed job to ${providerUsed === "tripo" ? "Tripo V3.1" : "fal.ai 3D"}.`,
          durationMs: 0,
        },
        ...(geminiImages.length > 0
          ? [
              {
                tool: "astra_image_to_3d" as const,
                label: "Astra Image-to-3D",
                status: "completed" as const,
                detail: `Sent ${geminiImages.length} reference image(s) to ${providerUsed === "tripo" ? "Tripo V3.1" : "fal.ai 3D"}.`,
                durationMs: 0,
              },
            ]
          : []),
      ],
      correctionAttempts: 0,
      maxCorrectionAttempts: MAX_CORRECTION_ATTEMPTS,
      blenderScriptGenerated: false,
      blenderExecutedNatively: false,
      textureGenerationMode: "cloud-baked",
      exportFormatsReady: ["glb", "gltf", "obj", "stl"],
      inspectionPassed: true,
      semanticValidationPassed: true,
      semanticScore: 0,
      componentCount: geminiSpec?.parts?.length || 1,
    };
    job.pipelineTelemetry = externalTelemetry;

    try {
      updateStageInJob(job, "blueprint", "completed", {
        detail: `Submitted prompt & structural guide to ${providerUsed}`,
        provider: providerUsed,
      });
      updateStageInJob(job, "clay_base", "running", {
        detail: `Dispatching cloud 3D synthesis on ${providerUsed}...`,
        provider: providerUsed,
      });

      if (providerUsed === "fal") {
        const submitted = await submitFal3DJob({
          mode: params.mode,
          prompt: enhancedPrompt,
          imageUrlOrDataUri: workerImageInput,
          multiViewImages: workerMultiViewInputs,
          sourceMeshUrl: params.resolvedSourceMeshUrl,
          enhanceOptions: params.enhanceOptions,
          quality: params.quality,
        });
        job.falRequestId = submitted.requestId;
        job.falStatusUrl = submitted.statusUrl;
        job.falResponseUrl = submitted.responseUrl;
        job.falEndpoint = submitted.endpoint;
        job.modelId = submitted.endpoint;
        job.queuePosition = submitted.queuePosition ?? null;
        job.status = "queued";
        job.progress = 24;
        job.indeterminateProgress = true;
        job.statusMessage = `Queued on fal.ai (${submitted.endpoint})`;
      } else {
        const tripoMultiView = params.hasMultiView
          ? {
              front: params.validatedViews.front
                ? { base64: params.validatedViews.front.buffer.toString("base64"), extension: params.validatedViews.front.extension }
                : undefined,
              back: params.validatedViews.back
                ? { base64: params.validatedViews.back.buffer.toString("base64"), extension: params.validatedViews.back.extension }
                : undefined,
              left: params.validatedViews.left
                ? { base64: params.validatedViews.left.buffer.toString("base64"), extension: params.validatedViews.left.extension }
                : undefined,
              right: params.validatedViews.right
                ? { base64: params.validatedViews.right.buffer.toString("base64"), extension: params.validatedViews.right.extension }
                : undefined,
            }
          : undefined;

        const tripoSubmitted = await submitTripoTask({
          mode: params.mode,
          prompt: enhancedPrompt,
          imageBase64: params.validatedImg ? params.validatedImg.buffer.toString("base64") : undefined,
          imageExtension: params.validatedImg?.extension,
          multiViewImages: tripoMultiView,
          quality: params.quality,
        });
        job.tripoTaskId = tripoSubmitted.taskId;
        job.modelId = `tripo-${tripoSubmitted.modelVersion}`;
        job.status = "queued";
        job.progress = 24;
        job.indeterminateProgress = true;
        job.statusMessage = `Submitted to Tripo V3.1 (${tripoSubmitted.modelVersion})`;
      }

      const subLog = appendLogToJob(job, {
        stage: "clay_base",
        tool: "astra_3d_planner",
        provider: providerUsed,
        status: "started",
        message: job.statusMessage,
      });
      emitJobEvent(job.jobId, { type: "log", jobId: job.jobId, entry: subLog });
      await persistAndEmitJob(job, "stage");
      startCloudJobMonitorIfNeeded(job.jobId, job.userId);
    } catch (externalErr: any) {
      if (params.providerRequested === "auto" && !params.modeRequiresCloud) {
        const fallbackMsg = `Cloud ${providerUsed} unavailable (${externalErr?.message || "error"}); switching to local Gemini Procedural 3D ($0).`;
        const fbLog = appendLogToJob(job, {
          stage: "routing",
          tool: "astra_3d_planner",
          provider: "astra-procedural",
          status: "info",
          message: fallbackMsg,
        });
        emitJobEvent(job.jobId, { type: "log", jobId: job.jobId, entry: fbLog });
        await runLocalExecution("gemini-procedural", fallbackMsg);
        return;
      }
      throw externalErr;
    }
  } catch (err: any) {
    if (checkCancelledOrTimeout()) {
      if (isJobTimedOut()) {
        await persistAndEmitJob(job, "error");
      }
      return;
    }
    job.status = "failed";
    job.indeterminateProgress = false;
    job.error = err?.message || "3D generation pipeline failed.";
    job.statusMessage = job.error || "3D generation failed";
    if (err?.semanticValidation) job.semanticValidation = err.semanticValidation;
    if (err?.inspectionReport) job.inspectionReport = err.inspectionReport;
    if (err?.pipelineTelemetry) job.pipelineTelemetry = err.pipelineTelemetry;
    if (err?.suggestedProviders) job.suggestedProviders = err.suggestedProviders;
    for (const s of job.stages || []) {
      if (s.status === "running") {
        updateStageInJob(job, s.id, "failed", { detail: job.error });
      }
    }
    const failLog = appendLogToJob(job, {
      stage: "error",
      tool: job.currentTool || "astra_3d_planner",
      provider: job.currentProvider || job.providerUsed,
      status: "failed",
      message: "3D generation pipeline stopped with error.",
      error: job.error,
    });
    emitJobEvent(job.jobId, { type: "log", jobId: job.jobId, entry: failLog });
    await persistAndEmitJob(job, "error");
  } finally {
    clearTimeout(timeoutTimer);
    clearJobAbortController(job.jobId);
  }
}

async function downloadAndValidateAsset(options: {
  url: string;
  fallbackFormat?: ThreeDJobState["format"];
}): Promise<{ buffer: Buffer; format: NonNullable<ThreeDJobState["format"]>; vertexCount?: number }> {
  const response = await fetch(options.url, {
    method: "GET",
    signal: AbortSignal.timeout(45000),
  });
  if (!response.ok) {
    throw new Error(`Failed to download generated 3D file (${response.status}).`);
  }
  const contentType = response.headers.get("content-type") || "";
  const format = inferFormatFromUrlOrContentType(options.url, contentType, options.fallbackFormat || "glb");
  const buffer = Buffer.from(await response.arrayBuffer());
  const validation = validateThreeDBinary(buffer, format);
  if (!validation.valid) {
    throw new Error(validation.reason || "Generated 3D file failed mesh integrity validation.");
  }
  return {
    buffer,
    format: validation.format,
    vertexCount: validation.vertexCount,
  };
}

async function fetchOptionalThumbnail(url?: string): Promise<Buffer | null> {
  if (!url) return null;
  try {
    const resp = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!resp.ok) return null;
    const ct = (resp.headers.get("content-type") || "").toLowerCase();
    if (!ct.startsWith("image/")) return null;
    const buf = Buffer.from(await resp.arrayBuffer());
    return buf.length > 0 && buf.length <= 8 * 1024 * 1024 ? buf : null;
  } catch {
    return null;
  }
}

export async function pollThreeDJobProgress(options: {
  jobId: string;
  userId: string;
  jobToken?: string;
}): Promise<{ job: ThreeDJobState; jobToken: string }> {
  let job = await getThreeDJobForUser(options.jobId, options.userId);
  if (!job && options.jobToken) {
    const restored = verifyJobResumeToken(options.jobToken);
    if (restored && restored.jobId === options.jobId) {
      job = {
        ...(restored as ThreeDJobState),
        engineId: restored.engineId || ADI_ASTRA_3D_ENGINE_IDENTITY.id,
        status: "generating",
        progress: 24,
        indeterminateProgress: true,
        statusMessage: "Checking Adi Astra 3D Ultra status...",
        updatedAt: Date.now(),
      };
      await saveThreeDJob(job);
    }
  }

  if (!job) {
    const err: any = new Error("3D generation job not found or expired.");
    err.statusCode = 404;
    throw err;
  }

  if (job.userId !== options.userId) {
    const err: any = new Error("Forbidden: You do not own this 3D generation job.");
    err.statusCode = 403;
    throw err;
  }

  if (isTerminalJobStatus(job.status)) {
    return { job, jobToken: signJobResumeToken(job) };
  }

  // Local async pipelines push their own progress/SSE updates directly to the job store
  if (job.providerUsed === "astra-procedural" || job.providerUsed === "astra-blender") {
    return { job, jobToken: signJobResumeToken(job) };
  }

  // Enforce wall-clock timeout for external cloud providers
  if (Date.now() - job.createdAt > CLOUD_JOB_TIMEOUT_MS) {
    job.status = "timed_out";
    job.timedOutAt = Date.now();
    job.indeterminateProgress = false;
    job.error = "Cloud 3D worker timed out after 5 minutes without completion.";
    job.statusMessage = job.error;
    appendLogToJob(job, {
      stage: "timeout",
      tool: "astra_3d_planner",
      provider: job.providerUsed,
      status: "failed",
      message: "Cloud job timed out.",
      error: job.error,
    });
    await persistAndEmitJob(job, "error");
    return { job, jobToken: signJobResumeToken(job) };
  }

  if (job.providerUsed === "fal") {
    if (!job.falStatusUrl || !job.falResponseUrl) {
      job.status = "failed";
      job.indeterminateProgress = false;
      job.error = "Missing fal.ai tracking URLs.";
      job.statusMessage = job.error;
      await persistAndEmitJob(job, "error");
      return { job, jobToken: signJobResumeToken(job) };
    }

    const statusRes = await pollFal3DStatus(job.falStatusUrl);
    if (statusRes.logs) job.logs = statusRes.logs;
    job.queuePosition = statusRes.queuePosition ?? null;

    if (statusRes.status === "FAILED") {
      job.status = "failed";
      job.indeterminateProgress = false;
      job.error = statusRes.error || "fal.ai generation failed.";
      job.statusMessage = job.error;
      updateStageInJob(job, "clay_assembly", "failed", { detail: job.error, provider: "fal" });
      await persistAndEmitJob(job, "error");
      return { job, jobToken: signJobResumeToken(job) };
    }

    if (statusRes.status === "IN_QUEUE") {
      job.status = "queued";
      job.progress = 24;
      job.indeterminateProgress = true;
      job.statusMessage =
        typeof statusRes.queuePosition === "number"
          ? `Queued on fal.ai (position #${statusRes.queuePosition + 1})...`
          : "Queued on fal.ai worker...";
      await persistAndEmitJob(job, "progress");
      return { job, jobToken: signJobResumeToken(job) };
    }

    if (statusRes.status === "IN_PROGRESS") {
      job.status = "generating";
      job.progress = 45;
      job.indeterminateProgress = true;
      job.statusMessage =
        job.mode === "enhance-3d"
          ? "Remeshing & baking PBR textures on fal.ai..."
          : job.mode === "multi-view-to-3d"
          ? "Synthesizing 360° multi-view 3D geometry & textures on fal.ai..."
          : "Generating 3D geometry & PBR textures on fal.ai...";
      updateStageInJob(job, "clay_base", "completed", { provider: "fal" });
      updateStageInJob(job, "clay_assembly", "running", { detail: job.statusMessage, provider: "fal" });
      await persistAndEmitJob(job, "progress");
      return { job, jobToken: signJobResumeToken(job) };
    }

    job.status = "validating";
    job.progress = 84;
    job.indeterminateProgress = false;
    job.statusMessage = "Validating downloaded 3D mesh integrity...";
    updateStageInJob(job, "clay_assembly", "completed", { provider: "fal" });
    updateStageInJob(job, "validation_repair", "running", { detail: job.statusMessage, provider: "gemini" });
    await persistAndEmitJob(job, "stage");

    try {
      const falAsset = await fetchFal3DOutput(job.falResponseUrl);
      const downloaded = await downloadAndValidateAsset({
        url: falAsset.primaryUrl,
        fallbackFormat: falAsset.primaryFormat,
      });

      let semanticValidation: SemanticValidationReport | null = null;
      if (downloaded.format === "glb") {
        const parsed = parseGlbBufferToGroup(downloaded.buffer);
        try {
          const meshCheck = inspectProceduralScene(parsed.group, 1, 1);
          semanticValidation = await inspectSemantics3D({
            root: parsed.group,
            prompt: job.prompt,
            spec: job.geminiSpec,
            quality: job.quality,
            attempt: 1,
            isCloudMesh: true,
          });
          if (meshCheck.nanVertices > 0 || (meshCheck.totalMeshes <= 1 && meshCheck.totalTriangles <= 48)) {
            semanticValidation.passed = false;
            semanticValidation.score = Math.min(semanticValidation.score, 25);
            semanticValidation.dimensionOrPlacementIssues.push(
              `Cloud GLB failed minimum geometry threshold (${meshCheck.totalTriangles} triangles, ${meshCheck.nanVertices} NaN vertices).`
            );
          }
          if (job.pipelineTelemetry) {
            job.pipelineTelemetry.inspectionPassed = meshCheck.nanVertices === 0 && meshCheck.totalTriangles > 48;
            job.pipelineTelemetry.semanticValidationPassed = semanticValidation.passed;
            job.pipelineTelemetry.semanticScore = semanticValidation.score;
            job.pipelineTelemetry.componentCount = meshCheck.totalMeshes;
            job.pipelineTelemetry.toolsExecuted.push({
              tool: "astra_mesh_inspector",
              label: "Astra Mesh Inspector",
              status: job.pipelineTelemetry.inspectionPassed ? "completed" : "failed",
              detail: `${meshCheck.totalMeshes} mesh(es), ${meshCheck.totalTriangles.toLocaleString()} triangles.`,
              durationMs: 0,
            });
            job.pipelineTelemetry.toolsExecuted.push({
              tool: "astra_semantic_3d_inspector",
              label: "Astra Semantic 3D Inspector",
              status: semanticValidation.passed ? "completed" : "failed",
              detail: `Score ${semanticValidation.score}/100 — ${semanticValidation.detectedObjectLabel}.`,
              durationMs: 0,
            });
          }
        } finally {
          disposeSceneResources(parsed.group);
        }

        if (semanticValidation && !semanticValidation.passed) {
          if (job.pipelineTelemetry) {
            job.pipelineTelemetry.validationFailed = true;
          }
          job.status = "failed";
          job.semanticValidation = semanticValidation;
          job.error = `Cloud 3D Semantic QA rejected generated mesh (score ${semanticValidation.score}/100): ${semanticValidation.silhouetteNotes}`;
          job.statusMessage = job.error;
          updateStageInJob(job, "validation_repair", "failed", { detail: job.error, provider: "gemini" });
          await persistAndEmitJob(job, "error");
          return { job, jobToken: signJobResumeToken(job) };
        }
      }

      updateStageInJob(job, "validation_repair", "completed", {
        detail: semanticValidation ? `Semantic QA score ${semanticValidation.score}/100` : "Binary mesh validated",
        provider: "gemini",
      });
      updateStageInJob(job, "pbr_texturing", "completed", { detail: "Cloud PBR textures included", provider: "fal" });
      updateStageInJob(job, "final_export", "running", { detail: "Saving model to studio library...", provider: "fal" });
      job.status = "uploading";
      job.progress = 94;
      job.statusMessage = "Saving 3D model to cloud library...";
      await persistAndEmitJob(job, "stage");

      const thumbBuf = await fetchOptionalThumbnail(falAsset.thumbnailUrl);
      const saved = await saveGenerated3DModel({
        id: job.jobId,
        userId: job.userId,
        title: job.geminiSpec?.title || job.prompt.slice(0, 48) || "3D Asset",
        prompt: job.prompt,
        enhancedPrompt: job.enhancedPrompt,
        provider: job.providerRequested === "gemini-fal" || job.geminiSpec ? "Gemini + fal.ai 3D" : "fal.ai",
        modelId: job.falEndpoint || job.modelId,
        quality: job.quality,
        mode: job.mode,
        format: downloaded.format,
        meshBuffer: downloaded.buffer,
        thumbnailBuffer: thumbBuf,
        vertexCount: downloaded.vertexCount,
        availableFormats: falAsset.availableFormats,
        geminiSpec: job.geminiSpec,
        pipelineTelemetry: job.pipelineTelemetry || null,
        semanticValidation,
      });

      updateStageInJob(job, "final_export", "completed", { detail: "GLB ready", provider: "fal" });
      job.status = "completed";
      job.progress = 100;
      job.indeterminateProgress = false;
      job.statusMessage = "3D model ready";
      job.format = saved.format;
      job.modelUrl = saved.modelUrl;
      job.downloadUrl = saved.downloadUrl;
      job.thumbnailUrl = saved.thumbnailUrl;
      job.fileSize = saved.fileSize;
      job.semanticValidation = semanticValidation;
      job.modelRecord = saved;
      await persistAndEmitJob(job, "done");
      return { job, jobToken: signJobResumeToken(job) };
    } catch (finalizeErr: any) {
      job.status = "failed";
      job.indeterminateProgress = false;
      job.error = finalizeErr?.message || "Failed to validate or save generated 3D model.";
      job.statusMessage = job.error || "3D generation failed";
      await persistAndEmitJob(job, "error");
      return { job, jobToken: signJobResumeToken(job) };
    }
  }

  // Tripo V3.1 polling path
  if (!isTripoConfigured() || !job.tripoTaskId) {
    job.status = "failed";
    job.indeterminateProgress = false;
    job.error = "Missing TRIPO_API_KEY or task ID.";
    job.statusMessage = job.error;
    await persistAndEmitJob(job, "error");
    return { job, jobToken: signJobResumeToken(job) };
  }

  let tripoStatus;
  try {
    tripoStatus = await pollTripoTask(job.tripoTaskId);
  } catch (pollErr: any) {
    job.status = "failed";
    job.indeterminateProgress = false;
    job.error = pollErr?.message || "Tripo V3.1 status error.";
    job.statusMessage = job.error;
    await persistAndEmitJob(job, "error");
    return { job, jobToken: signJobResumeToken(job) };
  }

  if (tripoStatus.status === "failed") {
    job.status = "failed";
    job.indeterminateProgress = false;
    job.error = tripoStatus.error || "Tripo V3.1 task failed.";
    job.statusMessage = job.error || "Tripo V3.1 failed";
    updateStageInJob(job, "clay_assembly", "failed", { detail: job.error, provider: "tripo" });
    await persistAndEmitJob(job, "error");
    return { job, jobToken: signJobResumeToken(job) };
  }

  if (tripoStatus.status !== "success") {
    job.status = tripoStatus.status === "queued" ? "queued" : "generating";
    const hasRealPct = typeof tripoStatus.progress === "number" && tripoStatus.progress > 0;
    if (hasRealPct) {
      job.progress = Math.max(25, Math.min(82, Math.round(24 + Number(tripoStatus.progress) * 0.58)));
      job.indeterminateProgress = false;
      job.statusMessage = `Tripo V3.1 crafting 3D mesh (${Math.round(Number(tripoStatus.progress))}%)...`;
    } else {
      job.progress = 32;
      job.indeterminateProgress = true;
      job.statusMessage =
        tripoStatus.status === "queued" ? "Queued on Tripo V3.1 worker..." : "Tripo V3.1 generating 3D mesh...";
    }
    updateStageInJob(job, "clay_base", "completed", { provider: "tripo" });
    updateStageInJob(job, "clay_assembly", "running", { detail: job.statusMessage, provider: "tripo" });
    await persistAndEmitJob(job, "progress");
    return { job, jobToken: signJobResumeToken(job) };
  }

  if (!tripoStatus.primaryModelUrl) {
    job.status = "failed";
    job.indeterminateProgress = false;
    job.error = "Tripo V3.1 succeeded but returned no model URL.";
    job.statusMessage = job.error;
    await persistAndEmitJob(job, "error");
    return { job, jobToken: signJobResumeToken(job) };
  }

  try {
    job.status = "validating";
    job.progress = 85;
    job.indeterminateProgress = false;
    job.statusMessage = "Validating Tripo 3D mesh integrity...";
    updateStageInJob(job, "clay_assembly", "completed", { provider: "tripo" });
    updateStageInJob(job, "validation_repair", "running", { detail: job.statusMessage, provider: "gemini" });
    await persistAndEmitJob(job, "stage");

    const downloaded = await downloadAndValidateAsset({
      url: tripoStatus.primaryModelUrl,
      fallbackFormat: "glb",
    });
    let semanticValidation: SemanticValidationReport | null = null;
    if (downloaded.format === "glb") {
      const parsed = parseGlbBufferToGroup(downloaded.buffer);
      try {
        const meshCheck = inspectProceduralScene(parsed.group, 1, 1);
        semanticValidation = await inspectSemantics3D({
          root: parsed.group,
          prompt: job.prompt,
          spec: job.geminiSpec,
          quality: job.quality,
          attempt: 1,
          isCloudMesh: true,
        });
        if (meshCheck.nanVertices > 0 || (meshCheck.totalMeshes <= 1 && meshCheck.totalTriangles <= 48)) {
          semanticValidation.passed = false;
          semanticValidation.score = Math.min(semanticValidation.score, 25);
          semanticValidation.dimensionOrPlacementIssues.push(
            `Tripo GLB failed minimum geometry threshold (${meshCheck.totalTriangles} triangles, ${meshCheck.nanVertices} NaN vertices).`
          );
        }
        if (job.pipelineTelemetry) {
          job.pipelineTelemetry.inspectionPassed = meshCheck.nanVertices === 0 && meshCheck.totalTriangles > 48;
          job.pipelineTelemetry.semanticValidationPassed = semanticValidation.passed;
          job.pipelineTelemetry.semanticScore = semanticValidation.score;
          job.pipelineTelemetry.componentCount = meshCheck.totalMeshes;
          job.pipelineTelemetry.toolsExecuted.push({
            tool: "astra_mesh_inspector",
            label: "Astra Mesh Inspector",
            status: job.pipelineTelemetry.inspectionPassed ? "completed" : "failed",
            detail: `${meshCheck.totalMeshes} mesh(es), ${meshCheck.totalTriangles.toLocaleString()} triangles.`,
            durationMs: 0,
          });
          job.pipelineTelemetry.toolsExecuted.push({
            tool: "astra_semantic_3d_inspector",
            label: "Astra Semantic 3D Inspector",
            status: semanticValidation.passed ? "completed" : "failed",
            detail: `Score ${semanticValidation.score}/100 — ${semanticValidation.detectedObjectLabel}.`,
            durationMs: 0,
          });
        }
      } finally {
        disposeSceneResources(parsed.group);
      }

      if (semanticValidation && !semanticValidation.passed) {
        if (job.pipelineTelemetry) {
          job.pipelineTelemetry.validationFailed = true;
        }
        job.status = "failed";
        job.semanticValidation = semanticValidation;
        job.error = `Tripo 3D Semantic QA rejected generated mesh (score ${semanticValidation.score}/100): ${semanticValidation.silhouetteNotes}`;
        job.statusMessage = job.error;
        updateStageInJob(job, "validation_repair", "failed", { detail: job.error, provider: "gemini" });
        await persistAndEmitJob(job, "error");
        return { job, jobToken: signJobResumeToken(job) };
      }
    }

    updateStageInJob(job, "validation_repair", "completed", { provider: "gemini" });
    updateStageInJob(job, "pbr_texturing", "completed", { detail: "Tripo PBR baked", provider: "tripo" });
    updateStageInJob(job, "final_export", "running", { detail: "Saving Tripo GLB...", provider: "tripo" });
    job.status = "uploading";
    job.progress = 94;
    job.statusMessage = "Saving Tripo 3D model to studio library...";
    await persistAndEmitJob(job, "stage");

    const thumbBuf = await fetchOptionalThumbnail(tripoStatus.renderedImageUrl);
    const saved = await saveGenerated3DModel({
      id: job.jobId,
      userId: job.userId,
      title: job.geminiSpec?.title || job.prompt.slice(0, 48) || "3D Asset",
      prompt: job.prompt,
      enhancedPrompt: job.enhancedPrompt,
      provider: job.geminiSpec ? "Gemini + Tripo 3D" : "Tripo V3.1",
      modelId: job.modelId,
      quality: job.quality,
      mode: job.mode,
      format: downloaded.format,
      meshBuffer: downloaded.buffer,
      thumbnailBuffer: thumbBuf,
      vertexCount: downloaded.vertexCount,
      geminiSpec: job.geminiSpec,
      pipelineTelemetry: job.pipelineTelemetry || null,
      semanticValidation,
    });

    updateStageInJob(job, "final_export", "completed", { detail: "GLB ready", provider: "tripo" });
    job.status = "completed";
    job.progress = 100;
    job.indeterminateProgress = false;
    job.statusMessage = "3D model ready";
    job.format = saved.format;
    job.modelUrl = saved.modelUrl;
    job.downloadUrl = saved.downloadUrl;
    job.thumbnailUrl = saved.thumbnailUrl;
    job.fileSize = saved.fileSize;
    job.semanticValidation = semanticValidation;
    job.modelRecord = saved;
    await persistAndEmitJob(job, "done");
    return { job, jobToken: signJobResumeToken(job) };
  } catch (err: any) {
    job.status = "failed";
    job.indeterminateProgress = false;
    job.error = err?.message || "Failed to persist Tripo 3D model.";
    job.statusMessage = job.error;
    await persistAndEmitJob(job, "error");
    return { job, jobToken: signJobResumeToken(job) };
  }
}

export async function cancelThreeDJob(options: {
  jobId: string;
  userId: string;
  jobToken?: string;
}): Promise<{ job: ThreeDJobState; jobToken: string }> {
  let job = await getThreeDJobForUser(options.jobId, options.userId);
  if (!job && options.jobToken) {
    const restored = verifyJobResumeToken(options.jobToken);
    if (restored && restored.jobId === options.jobId && restored.userId === options.userId) {
      job = restored as ThreeDJobState;
    }
  }
  if (!job) {
    const err: any = new Error("3D generation job not found.");
    err.statusCode = 404;
    throw err;
  }
  if (job.userId !== options.userId) {
    const err: any = new Error("Forbidden: You do not own this 3D generation job.");
    err.statusCode = 403;
    throw err;
  }
  if (isTerminalJobStatus(job.status)) {
    return { job, jobToken: signJobResumeToken(job) };
  }

  abortJobExecution(job.jobId, "Cancelled by user");
  activeCloudPollers.delete(job.jobId);

  job.status = "cancelled";
  job.cancelledAt = Date.now();
  job.indeterminateProgress = false;
  job.statusMessage = "Generation cancelled by user.";
  job.error = undefined;

  if (Array.isArray(job.stages)) {
    job.stages = job.stages.map((s) =>
      s.status === "running" || s.status === "waiting"
        ? { ...s, status: s.status === "running" ? "cancelled" : "skipped", completedAt: Date.now() }
        : s
    );
  }
  const logEntry = appendLogToJob(job, {
    stage: "cancelled",
    tool: job.currentTool || "astra_3d_planner",
    provider: job.currentProvider || job.providerUsed,
    status: "cancelled",
    message: "Generation job cancelled by user.",
  });
  emitJobEvent(job.jobId, { type: "log", jobId: job.jobId, entry: logEntry });
  await persistAndEmitJob(job, "done");
  return { job, jobToken: signJobResumeToken(job) };
}

export async function retryThreeDJob(options: {
  jobId: string;
  userId: string;
  jobToken?: string;
  billingAuthorized?: boolean;
}): Promise<{ job: ThreeDJobState; jobToken: string }> {
  let prev = await getThreeDJobForUser(options.jobId, options.userId);
  if (!prev && options.jobToken) {
    const restored = verifyJobResumeToken(options.jobToken);
    if (restored && restored.jobId === options.jobId && restored.userId === options.userId) {
      prev = restored as ThreeDJobState;
    }
  }
  if (!prev) {
    const err: any = new Error("Previous 3D generation job not found.");
    err.statusCode = 404;
    throw err;
  }
  if (prev.userId !== options.userId) {
    const err: any = new Error("Forbidden: You do not own this 3D generation job.");
    err.statusCode = 403;
    throw err;
  }

  const safeMode: ThreeDGenerationMode =
    prev.mode === "text-to-3d" || prev.mode === "high-detail-3d" ? prev.mode : "text-to-3d";

  const started = await startThreeDGenerationJob({
    userId: options.userId,
    mode: safeMode,
    prompt: prev.prompt || prev.enhancedPrompt,
    provider: prev.providerRequested,
    quality: prev.quality,
    billingAuthorized: options.billingAuthorized,
  });

  return { job: started.job, jobToken: started.jobToken };
}
