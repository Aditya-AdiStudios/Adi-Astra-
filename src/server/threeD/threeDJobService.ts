import crypto from "crypto";
import { analyzeThreeDRequestWithGemini, type Gemini3DReferenceImageInput } from "./gemini3DOrchestrator.ts";
import {
  fetchFal3DOutput,
  isFalConfigured,
  pollFal3DStatus,
  submitFal3DJob,
} from "./fal3DClient.ts";
import {
  inferFormatFromUrlOrContentType,
  validateReferenceImageInput,
  validateThreeDBinary,
  type ValidatedReferenceImage,
} from "./meshValidation.ts";
import {
  getSignedMeshUrlForSavedModel,
  isSupabase3DStorageConfigured,
  saveGenerated3DModel,
  uploadReferenceImageToStorage,
  uploadSourceMeshForEnhancement,
} from "./threeDStorage.ts";
import { isBlenderAvailable } from "./tools/astraBlenderGenerator.ts";
import { parseGlbBufferToGroup } from "./tools/astraExportStudio.ts";
import { analyzeReferenceImagesFor3D } from "./tools/astraImageTo3D.ts";
import { inspectProceduralScene } from "./tools/astraMeshInspector.ts";
import {
  disposeSceneResources,
  MAX_CORRECTION_ATTEMPTS,
  runLocalAstraMultiToolPipeline,
} from "./tools/astraPipelineOrchestrator.ts";
import { selectPipelineAndToolsWithGemini } from "./tools/astraPlanner.ts";
import { inspectSemantics3D } from "./tools/astraSemantic3DInspector.ts";
import {
  getTripoApiKey,
  isTripoConfigured,
  pollTripoTask,
  submitTripoTask,
} from "./tripo3DClient.ts";
import { hasGeminiApiKey } from "../core/aiClients.ts";
import {
  getRecentDeduplicatedJob,
  getThreeDJobForUser,
  listUserThreeDJobs,
  recordDeduplicatedJob,
  saveThreeDJob,
  signJobResumeToken,
  verifyJobResumeToken,
} from "./threeDJobStore.ts";
import {
  ADI_ASTRA_3D_ENGINE_IDENTITY,
  type AstraPipelineTelemetry,
  type Gemini3DSpec,
  type SemanticValidationReport,
  type ThreeDCapabilitiesResponse,
  type ThreeDEnhanceOptions,
  type ThreeDFileFormat,
  type ThreeDGenerationMode,
  type ThreeDJobState,
  type ThreeDMultiViewImages,
  type ThreeDProviderId,
  type ThreeDQualityLevel,
} from "./types.ts";

export { getTripoApiKey, isTripoConfigured };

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
        description: "Maximum component breakdown (10–16 parts), Blender script + PBR studio or Ultra cloud.",
        providerCapabilities: "10-16 detailed components + Blender bpy + multi-format CAD export · Cloud up to 120k",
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

/**
 * Orchestrates Adi Astra 3D Ultra jobs across all 5 supported modes:
 * - text-to-3d
 * - image-to-3d
 * - multi-view-to-3d
 * - high-detail-3d
 * - enhance-3d (remesh + texture bake)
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

  // Validate single image if provided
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

  // Validate multi-view images if provided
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

  // 1. Gather Gemini Vision / structural analysis inputs
  const geminiImages: Gemini3DReferenceImageInput[] = [];
  if (hasMultiView) {
    for (const viewKey of ["front", "back", "left", "right"] as const) {
      const vImg = validatedViews[viewKey];
      if (vImg) {
        geminiImages.push({
          view: viewKey,
          mimeType: vImg.mimeType,
          base64Data: vImg.buffer.toString("base64"),
        });
      }
    }
  } else if (validatedImg) {
    geminiImages.push({
      view: "single",
      mimeType: validatedImg.mimeType,
      base64Data: validatedImg.buffer.toString("base64"),
    });
  }

  // 2. Check mode constraints & billing authorization against providers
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
  const blenderAvailable = await isBlenderAvailable();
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

  // 3. Tool 1 (Function Calling Routing): Ask Gemini to pick the optimal 3D pipeline & tool chain
  const routingDecision = await selectPipelineAndToolsWithGemini({
    prompt: rawPrompt,
    mode,
    quality,
    requestedProvider: providerRequested,
    hasReferenceImage: hasRefImage,
    hasMultiView,
    blenderAvailable,
    falConfigured: falReady,
    tripoConfigured: tripoReady,
    paidProviderAuthorized,
    images: geminiImages,
  });

  // 4. Gemini structural & image understanding (Tool 8 / Orchestrator)
  let geminiSpec: Gemini3DSpec | null = null;
  if (providerRequested !== "fal" && mode !== "enhance-3d") {
    if (geminiImages.length > 0) {
      const imgRes = await analyzeReferenceImagesFor3D({
        prompt: rawPrompt,
        quality,
        mode,
        images: geminiImages,
      });
      geminiSpec = imgRes.spec;
    } else {
      geminiSpec = await analyzeThreeDRequestWithGemini({
        prompt: rawPrompt,
        quality,
        mode,
        referenceImages: [],
      });
    }
    if (geminiSpec) {
      geminiSpec.pipelineMethod = routingDecision.selectedMethod;
      geminiSpec.costTier = routingDecision.costTier;
      geminiSpec.routingRationale = routingDecision.rationale;
    }
  }

  const jobId = crypto.randomUUID();
  const now = Date.now();

  const executeLocalPipelineAndSave = async (
    localMethod: "gemini-procedural" | "gemini-blender",
    reasonNote: string
  ): Promise<{ job: ThreeDJobState; jobToken: string; deduplicated: boolean }> => {
    const localRes = await runLocalAstraMultiToolPipeline({
      prompt: rawPrompt || geminiSpec?.canonicalPrompt || "Detailed multi-part 3D object",
      quality,
      method: localMethod,
      routingReason: reasonNote,
      spec: geminiSpec,
      images: geminiImages,
    });

    const saved = await saveGenerated3DModel({
      id: jobId,
      userId: options.userId,
      title: localRes.title || geminiSpec?.title || rawPrompt.slice(0, 48) || "Adi 3D Asset",
      prompt: rawPrompt || geminiSpec?.title || localRes.title,
      enhancedPrompt: localRes.enhancedPrompt,
      provider: localRes.providerLabel,
      modelId: localRes.modelId,
      quality,
      mode,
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

    const completedJob: ThreeDJobState = {
      jobId,
      userId: options.userId,
      engineId: ADI_ASTRA_3D_ENGINE_IDENTITY.id,
      status: "completed",
      progress: 100,
      statusMessage: `${localRes.providerLabel} ready (${localRes.telemetry.componentCount} parts · Semantic ${localRes.semanticValidation.score}/100)`,
      providerRequested,
      providerUsed: localMethod === "gemini-blender" ? "astra-blender" : "astra-procedural",
      modelId: localRes.modelId,
      quality,
      mode,
      prompt: rawPrompt || saved.title,
      enhancedPrompt: localRes.enhancedPrompt,
      geminiSpec,
      pipelineTelemetry: localRes.telemetry,
      inspectionReport: localRes.inspectionReport,
      semanticValidation: localRes.semanticValidation,
      blenderScript: localRes.blenderScript,
      format: saved.format,
      modelUrl: saved.modelUrl,
      downloadUrl: saved.downloadUrl,
      thumbnailUrl: saved.thumbnailUrl,
      fileSize: saved.fileSize,
      modelRecord: saved,
      createdAt: now,
      updatedAt: Date.now(),
    };

    await saveThreeDJob(completedJob);
    const jobToken = signJobResumeToken(completedJob);
    recordDeduplicatedJob(dedupKey, jobId, jobToken);
    return { job: completedJob, jobToken, deduplicated: false };
  };

  // 5. Execute zero-cost local pipeline when selected
  if (
    routingDecision.selectedMethod === "gemini-procedural" ||
    routingDecision.selectedMethod === "gemini-blender"
  ) {
    return await executeLocalPipelineAndSave(routingDecision.selectedMethod, routingDecision.rationale);
  }

  // 6. Cloud external 3D providers (fal.ai or Tripo V3.1) — enforce billing/key authorization BEFORE starting
  let providerUsed: "fal" | "tripo" =
    routingDecision.selectedMethod === "gemini-tripo" ? "tripo" : "fal";

  if (providerUsed === "tripo" && !tripoAuth.authorized) {
    const err: any = new Error(
      tripoAuth.reason || "Tripo V3.1 requires TRIPO_API_KEY and billing authorization."
    );
    err.statusCode = 402;
    throw err;
  }

  if (providerUsed === "fal" && !falAuth.authorized) {
    const err: any = new Error(
      falAuth.reason || "fal.ai 3D requires FAL_KEY and billing authorization."
    );
    err.statusCode = 402;
    throw err;
  }

  // Resolve source mesh URL if in enhance-3d mode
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

  const enhancedPrompt =
    geminiSpec?.canonicalPrompt ||
    rawPrompt ||
    (mode === "enhance-3d"
      ? enhancedTitleFallback
      : "High-detail realistic 3D object reconstructed cleanly from reference views");

  // Upload single or multi-view images to Supabase Storage for lightweight HTTPS URLs
  let workerImageInput: string | undefined;
  if (validatedImg) {
    const uploadedRef = await uploadReferenceImageToStorage({
      userId: options.userId,
      buffer: validatedImg.buffer,
      mimeType: validatedImg.mimeType,
      extension: validatedImg.extension,
    });
    workerImageInput = uploadedRef.publicSignedUrl || validatedImg.dataUri;
  }

  let workerMultiViewInputs: ThreeDMultiViewImages | undefined;
  if (hasMultiView) {
    workerMultiViewInputs = {};
    for (const viewKey of ["front", "back", "left", "right"] as const) {
      const vImg = validatedViews[viewKey];
      if (!vImg) continue;
      const uploadedRef = await uploadReferenceImageToStorage({
        userId: options.userId,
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

  let job: ThreeDJobState;
  try {
    if (providerUsed === "fal") {
      const submitted = await submitFal3DJob({
        mode,
        prompt: enhancedPrompt,
        imageUrlOrDataUri: workerImageInput,
        multiViewImages: workerMultiViewInputs,
        sourceMeshUrl: resolvedSourceMeshUrl,
        enhanceOptions: options.enhanceOptions,
        quality,
      });

      job = {
        jobId,
        userId: options.userId,
        engineId: ADI_ASTRA_3D_ENGINE_IDENTITY.id,
        status: "generating",
        progress: 20,
        statusMessage: `Adi Astra 3D Ultra queued on fal.ai (${submitted.endpoint})`,
        providerRequested,
        providerUsed: "fal",
        modelId: submitted.endpoint,
        quality,
        mode,
        prompt:
          rawPrompt ||
          geminiSpec?.title ||
          (mode === "enhance-3d"
            ? enhancedTitleFallback
            : mode === "multi-view-to-3d"
            ? "Multi-view 3D Asset"
            : "Image to 3D Asset"),
        enhancedPrompt,
        geminiSpec,
        pipelineTelemetry: externalTelemetry,
        falRequestId: submitted.requestId,
        falStatusUrl: submitted.statusUrl,
        falResponseUrl: submitted.responseUrl,
        falEndpoint: submitted.endpoint,
        queuePosition: submitted.queuePosition ?? null,
        createdAt: now,
        updatedAt: now,
      };
    } else {
      const tripoMultiView = hasMultiView
        ? {
            front: validatedViews.front
              ? { base64: validatedViews.front.buffer.toString("base64"), extension: validatedViews.front.extension }
              : undefined,
            back: validatedViews.back
              ? { base64: validatedViews.back.buffer.toString("base64"), extension: validatedViews.back.extension }
              : undefined,
            left: validatedViews.left
              ? { base64: validatedViews.left.buffer.toString("base64"), extension: validatedViews.left.extension }
              : undefined,
            right: validatedViews.right
              ? { base64: validatedViews.right.buffer.toString("base64"), extension: validatedViews.right.extension }
              : undefined,
          }
        : undefined;

      const tripoSubmitted = await submitTripoTask({
        mode,
        prompt: enhancedPrompt,
        imageBase64: validatedImg ? validatedImg.buffer.toString("base64") : undefined,
        imageExtension: validatedImg?.extension,
        multiViewImages: tripoMultiView,
        quality,
      });

      job = {
        jobId,
        userId: options.userId,
        engineId: ADI_ASTRA_3D_ENGINE_IDENTITY.id,
        status: "generating",
        progress: 20,
        statusMessage: `Adi Astra 3D Ultra submitted to Tripo V3.1 queue (${tripoSubmitted.modelVersion})`,
        providerRequested,
        providerUsed: "tripo",
        modelId: `tripo-${tripoSubmitted.modelVersion}`,
        quality,
        mode,
        prompt: rawPrompt || geminiSpec?.title || (hasMultiView ? "Multi-view 3D Asset" : "Image to 3D Asset"),
        enhancedPrompt,
        geminiSpec,
        pipelineTelemetry: externalTelemetry,
        tripoTaskId: tripoSubmitted.taskId,
        createdAt: now,
        updatedAt: now,
      };
    }
  } catch (externalErr: any) {
    // If user chose Automatic 3D and cloud API has quota/billing error, fall back gracefully to local $0 pipeline
    if (providerRequested === "auto" && !modeRequiresCloud) {
      return await executeLocalPipelineAndSave(
        "gemini-procedural",
        `Cloud ${providerUsed} returned an error (${externalErr?.message || "unavailable"}); Automatic 3D switched to Gemini Procedural 3D ($0 local pipeline).`
      );
    }
    throw externalErr;
  }

  await saveThreeDJob(job);
  const jobToken = signJobResumeToken(job);
  recordDeduplicatedJob(dedupKey, jobId, jobToken);

  return { job, jobToken, deduplicated: false };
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
        progress: 35,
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

  if (job.status === "completed" || job.status === "failed") {
    return { job, jobToken: signJobResumeToken(job) };
  }

  if (job.providerUsed === "fal") {
    if (!job.falStatusUrl || !job.falResponseUrl) {
      job.status = "failed";
      job.error = "Missing fal.ai tracking URLs.";
      job.updatedAt = Date.now();
      return { job, jobToken: signJobResumeToken(job) };
    }

    const statusRes = await pollFal3DStatus(job.falStatusUrl);
    if (statusRes.logs) job.logs = statusRes.logs;
    job.queuePosition = statusRes.queuePosition ?? null;

    if (statusRes.status === "FAILED") {
      job.status = "failed";
      job.error = statusRes.error || "fal.ai generation failed.";
      job.statusMessage = job.error;
      job.updatedAt = Date.now();
      return { job, jobToken: signJobResumeToken(job) };
    }

    if (statusRes.status === "IN_QUEUE") {
      job.status = "queued";
      job.progress = 25;
      job.statusMessage =
        typeof statusRes.queuePosition === "number"
          ? `Queued on fal.ai (position #${statusRes.queuePosition + 1})...`
          : "Queued on fal.ai worker...";
      job.updatedAt = Date.now();
      return { job, jobToken: signJobResumeToken(job) };
    }

    if (statusRes.status === "IN_PROGRESS") {
      job.status = "generating";
      job.progress = Math.min(82, Math.max(40, job.progress + 10));
      job.statusMessage =
        job.mode === "enhance-3d"
          ? "Remeshing & baking PBR textures..."
          : job.mode === "multi-view-to-3d"
          ? "Synthesizing 360° multi-view 3D geometry & textures..."
          : "Generating detailed 3D geometry & PBR textures...";
      job.updatedAt = Date.now();
      return { job, jobToken: signJobResumeToken(job) };
    }

    job.status = "validating";
    job.progress = 88;
    job.statusMessage = "Validating 3D mesh integrity...";
    job.updatedAt = Date.now();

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
          job.updatedAt = Date.now();
          return { job, jobToken: signJobResumeToken(job) };
        }
      }

      job.status = "uploading";
      job.progress = 94;
      job.statusMessage = "Saving 3D model to cloud library...";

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

      job.status = "completed";
      job.progress = 100;
      job.statusMessage = "3D model ready";
      job.format = saved.format;
      job.modelUrl = saved.modelUrl;
      job.downloadUrl = saved.downloadUrl;
      job.thumbnailUrl = saved.thumbnailUrl;
      job.fileSize = saved.fileSize;
      job.semanticValidation = semanticValidation;
      job.modelRecord = saved;
      job.updatedAt = Date.now();
      return { job, jobToken: signJobResumeToken(job) };
    } catch (finalizeErr: any) {
      job.status = "failed";
      job.error = finalizeErr?.message || "Failed to validate or save generated 3D model.";
      job.statusMessage = job.error || "3D generation failed";
      job.updatedAt = Date.now();
      return { job, jobToken: signJobResumeToken(job) };
    }
  }

  // Tripo V3.1 polling path
  if (!isTripoConfigured() || !job.tripoTaskId) {
    job.status = "failed";
    job.error = "Missing TRIPO_API_KEY or task ID.";
    job.updatedAt = Date.now();
    return { job, jobToken: signJobResumeToken(job) };
  }

  let tripoStatus;
  try {
    tripoStatus = await pollTripoTask(job.tripoTaskId);
  } catch (pollErr: any) {
    job.status = "failed";
    job.error = pollErr?.message || "Tripo V3.1 status error.";
    job.updatedAt = Date.now();
    return { job, jobToken: signJobResumeToken(job) };
  }

  if (tripoStatus.status === "failed") {
    job.status = "failed";
    job.error = tripoStatus.error || "Tripo V3.1 task failed.";
    job.statusMessage = job.error || "Tripo V3.1 failed";
    job.updatedAt = Date.now();
    return { job, jobToken: signJobResumeToken(job) };
  }

  if (tripoStatus.status !== "success") {
    job.status = tripoStatus.status === "queued" ? "queued" : "generating";
    job.progress = Math.max(25, Math.min(85, tripoStatus.progress || job.progress + 8));
    job.statusMessage = `Tripo V3.1 crafting 3D mesh (${Math.round(job.progress)}%)...`;
    job.updatedAt = Date.now();
    return { job, jobToken: signJobResumeToken(job) };
  }

  if (!tripoStatus.primaryModelUrl) {
    job.status = "failed";
    job.error = "Tripo V3.1 succeeded but returned no model URL.";
    job.updatedAt = Date.now();
    return { job, jobToken: signJobResumeToken(job) };
  }

  try {
    job.status = "validating";
    job.progress = 88;
    job.statusMessage = "Validating Tripo 3D mesh integrity...";
    job.updatedAt = Date.now();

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
        job.updatedAt = Date.now();
        return { job, jobToken: signJobResumeToken(job) };
      }
    }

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

    job.status = "completed";
    job.progress = 100;
    job.statusMessage = "3D model ready";
    job.format = saved.format;
    job.modelUrl = saved.modelUrl;
    job.downloadUrl = saved.downloadUrl;
    job.thumbnailUrl = saved.thumbnailUrl;
    job.fileSize = saved.fileSize;
    job.semanticValidation = semanticValidation;
    job.modelRecord = saved;
    job.updatedAt = Date.now();
    return { job, jobToken: signJobResumeToken(job) };
  } catch (err: any) {
    job.status = "failed";
    job.error = err?.message || "Failed to persist Tripo 3D model.";
    job.updatedAt = Date.now();
    return { job, jobToken: signJobResumeToken(job) };
  }
}
