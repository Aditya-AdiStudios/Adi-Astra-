import { apiFetch, resolveApiUrl } from "../config/api";
import { auth } from "./firebase";

export type ThreeDProviderId =
  | "auto"
  | "gemini-procedural"
  | "gemini-blender"
  | "gemini-fal"
  | "gemini-tripo"
  | "fal"
  | "tripo";
export type ThreeDQualityLevel = "standard" | "high" | "ultra";
export type ThreeDGenerationMode =
  | "text-to-3d"
  | "image-to-3d"
  | "multi-view-to-3d"
  | "high-detail-3d"
  | "enhance-3d";
export type ThreeDFileFormat = "glb" | "gltf" | "obj" | "stl" | "fbx" | "ply";

export type AstraToolName =
  | "astra_3d_planner"
  | "astra_procedural_generator"
  | "astra_blender_generator"
  | "astra_geometry_builder"
  | "astra_texture_studio"
  | "astra_mesh_inspector"
  | "astra_semantic_3d_inspector"
  | "astra_mesh_repair"
  | "astra_image_to_3d"
  | "astra_export_studio";

export type ObjectCategoryId =
  | "quadcopter_drone"
  | "fixed_wing_aircraft"
  | "helicopter_rotorcraft"
  | "astronomical_telescope"
  | "scientific_instrument"
  | "car_vehicle"
  | "tractor_vehicle"
  | "construction_vehicle"
  | "agricultural_machinery"
  | "heavy_truck_bus"
  | "tracked_vehicle"
  | "watercraft"
  | "robot"
  | "human_character"
  | "animal_creature"
  | "building_architecture"
  | "furniture"
  | "spacecraft"
  | "mechanical_assembly"
  | "generic_prop";

export type AstraPipelineMethod =
  | "gemini-procedural"
  | "gemini-blender"
  | "gemini-fal"
  | "gemini-tripo";

export type AstraCostTier = "free-local" | "external-paid";

export const ADI_ASTRA_3D_ULTRA_IDENTITY = {
  id: "adi-astra-3d-ultra",
  name: "Adi Astra 3D Ultra",
  category: "AI 3D Generation",
  developer: "Adi Studios",
} as const;

export interface ThreeDMultiViewImages {
  front?: string;
  back?: string;
  left?: string;
  right?: string;
}

export interface ThreeDEnhanceOptions {
  quad?: boolean;
  faceLimit?: number;
  bake?: boolean;
}

export interface Gemini3DPartSpec {
  name: string;
  shape: string;
  proportions: string;
  material: string;
}

export interface Gemini3DSpec {
  title: string;
  category: string;
  objectCategory?: ObjectCategoryId;
  orientationNotes?: string;
  summary: string;
  silhouette: string;
  parts: Gemini3DPartSpec[];
  primaryMaterials: string[];
  palette: string[];
  surfaceTexture: string;
  canonicalPrompt: string;
  negativePrompt: string;
  complexityHint: "low" | "medium" | "high";
  analyzerModel: string;
  pipelineMethod?: AstraPipelineMethod;
  costTier?: AstraCostTier;
  routingRationale?: string;
}

export interface MeshInspectionIssue {
  code: string;
  severity: "warning" | "error";
  componentName: string;
  message: string;
  suggestedFix: string;
}

export interface MeshComponentSummary {
  name: string;
  vertexCount: number;
  triangleCount: number;
  materialName: string;
  boundsMin: [number, number, number];
  boundsMax: [number, number, number];
  hasUvs: boolean;
  hasNormals: boolean;
}

export interface MeshInspectionReport {
  passed: boolean;
  attempt: number;
  totalMeshes: number;
  totalVertices: number;
  totalTriangles: number;
  degenerateTriangles: number;
  nanVertices: number;
  missingNormalsCount: number;
  invertedWindingMeshes: number;
  missingUvCount: number;
  missingMaterialCount: number;
  disconnectedComponents: string[];
  groundMinY: number;
  boundsSize: [number, number, number];
  components: MeshComponentSummary[];
  issues: MeshInspectionIssue[];
}

export type SemanticPreviewAngle = "front" | "back" | "left" | "right" | "top" | "perspective";

export interface SemanticCheckItem {
  id: string;
  label: string;
  requiredCount: number;
  actualCount: number;
  passed: boolean;
  detail: string;
}

export interface SemanticValidationReport {
  passed: boolean;
  score: number;
  attempt: number;
  detectedCategory: ObjectCategoryId;
  detectedObjectLabel: string;
  silhouetteMatches: boolean;
  silhouetteNotes: string;
  missingComponents: string[];
  dimensionOrPlacementIssues: string[];
  recommendedFixes: string[];
  checks: SemanticCheckItem[];
  previewViewsRendered: SemanticPreviewAngle[];
  visionModel?: string;
  visionVerified: boolean;
  structuralAccuracy?: number;
  geometricAccuracy?: number;
  surfaceQuality?: number;
  componentAlignment?: number;
  materialQuality?: number;
  overallSimilarity?: number;
  attachmentIssues?: string[];
  qaStageStatus?: "semantic_qa_passed" | "semantic_qa_failed" | "semantic_qa_warning" | string;
}

export interface ToolExecutionStep {
  tool: AstraToolName;
  label: string;
  status: "planned" | "running" | "completed" | "skipped" | "failed" | "repaired";
  detail: string;
  durationMs: number;
}

export interface AstraPipelineTelemetry {
  selectedMethod: AstraPipelineMethod;
  costTier: AstraCostTier;
  costEstimateLabel: string;
  routingReason: string;
  toolsExecuted: ToolExecutionStep[];
  correctionAttempts: number;
  maxCorrectionAttempts: number;
  blenderScriptGenerated: boolean;
  blenderExecutedNatively: boolean;
  textureGenerationMode?: "procedural-pbr" | "cloud-baked" | "none";
  exportFormatsReady: ThreeDFileFormat[];
  inspectionPassed: boolean;
  semanticValidationPassed?: boolean;
  semanticScore?: number;
  componentCount: number;
  validationFailed?: boolean;
  suggestedProviders?: ThreeDProviderId[];
  qaStageStatus?: "semantic_qa_passed" | "semantic_qa_failed" | "semantic_qa_warning" | string;
  actualProvider?: string;
  repairAttempts?: number;
  fallbackAttempts?: Array<{ provider: string; status: string; reason?: string }>;
}

export interface ThreeDAssetFormats extends Partial<Record<ThreeDFileFormat, string>> {
  bpy?: string;
}

export interface StoredThreeDModel {
  id: string;
  userId: string;
  engineId?: string;
  title: string;
  prompt: string;
  enhancedPrompt: string;
  provider: string;
  modelId: string;
  quality: ThreeDQualityLevel;
  mode: ThreeDGenerationMode;
  format: ThreeDFileFormat;
  storagePath: string;
  modelUrl: string;
  downloadUrl: string;
  thumbnailPath?: string;
  thumbnailUrl?: string;
  referenceImageUrl?: string;
  fileSize: number;
  vertexCount?: number;
  faceCount?: number;
  availableFormats?: ThreeDAssetFormats;
  geminiSpec?: Gemini3DSpec | null;
  pipelineTelemetry?: AstraPipelineTelemetry | null;
  inspectionReport?: MeshInspectionReport | null;
  semanticValidation?: SemanticValidationReport | null;
  suggestedProviders?: ThreeDProviderId[];
  blenderScript?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ThreeDModeSupportInfo {
  id: ThreeDGenerationMode;
  label: string;
  description: string;
  supported: boolean;
  supportedProviders: Array<Exclude<ThreeDProviderId, "auto">>;
  requiresSourceMesh?: boolean;
  requiresMultiView?: boolean;
}

export interface ThreeDCapabilitiesResponse {
  engineIdentity: {
    id: string;
    name: string;
    category: string;
    developer: string;
  };
  providers: {
    auto: { available: boolean; label: string; description: string; costTier?: AstraCostTier };
    "gemini-procedural"?: { available: boolean; label: string; description: string; configured: boolean; costTier?: AstraCostTier };
    "gemini-blender"?: { available: boolean; label: string; description: string; configured: boolean; blenderBinaryAvailable?: boolean; costTier?: AstraCostTier };
    "gemini-fal": { available: boolean; label: string; description: string; configured: boolean; costTier?: AstraCostTier };
    "gemini-tripo"?: { available: boolean; label: string; description: string; configured: boolean; costTier?: AstraCostTier };
    fal: { available: boolean; label: string; description: string; configured: boolean };
    tripo: { available: boolean; label: string; description: string; configured: boolean };
  };
  toolsRegistered?: AstraToolName[];
  blenderBinaryAvailable?: boolean;
  geminiAnalyzerAvailable: boolean;
  supabaseStorageAvailable: boolean;
  supportedModes: ThreeDGenerationMode[];
  modeSupport: ThreeDModeSupportInfo[];
  supportedImageFormats: string[];
  supportedMeshFormats: ThreeDFileFormat[];
  exportFormats?: ThreeDFileFormat[];
  maxReferenceImageBytes: number;
  maxCorrectionAttempts?: number;
  qualityTiers: Array<{
    id: ThreeDQualityLevel;
    label: string;
    description: string;
    providerCapabilities: string;
  }>;
  billingEstimate?: {
    localCostLabel: string;
    cloudAvailable: boolean;
    cloudNote: string;
  };
}

export type ProceduralTexturePattern =
  | "brushed_metal"
  | "anodized"
  | "wood_grain"
  | "carbon_weave"
  | "rubber_tread"
  | "car_paint_clearcoat"
  | "knurled"
  | "stone_masonry"
  | "leather"
  | "fabric"
  | "painted_metal"
  | "glass_optic"
  | "matte_ceramic"
  | "rustic_iron";

export interface ThreeDSceneSettings {
  backgroundMode?: "dark-studio" | "light-studio" | "midnight" | "slate" | "custom";
  backgroundColor?: string;
  gridVisible?: boolean;
  groundPlaneVisible?: boolean;
  axesVisible?: boolean;
  envIntensity?: number;
  shadowIntensity?: number;
  renderMode?: "material" | "solid" | "wireframe" | "rendered" | "xray";
  cameraProjection?: "perspective" | "orthographic";
}

export interface ThreeDProjectRecord {
  id: string;
  userId: string;
  name: string;
  description?: string;
  folder?: string;
  activeModelId?: string | null;
  modelIds: string[];
  thumbnailUrl?: string;
  sceneSettings?: ThreeDSceneSettings;
  createdAt: string;
  updatedAt: string;
}

export interface AstraCopilotRequest {
  message: string;
  action?:
    | "chat"
    | "improve_prompt"
    | "analyze_model"
    | "suggest_missing_parts"
    | "explain_geometry"
    | "suggest_materials"
    | "positioning_help"
    | "recommend_provider";
  prompt?: string;
  mode?: ThreeDGenerationMode;
  provider?: ThreeDProviderId;
  quality?: ThreeDQualityLevel;
  modelTitle?: string;
  selectedComponentName?: string;
  componentNames?: string[];
  geminiSpec?: Gemini3DSpec | null;
  inspectionReport?: MeshInspectionReport | null;
  semanticValidation?: SemanticValidationReport | null;
}

export interface AstraCopilotResponse {
  reply: string;
  suggestedPrompt?: string;
  suggestedProvider?: ThreeDProviderId;
  recommendedActions?: Array<{
    label: string;
    type: "apply_prompt" | "ai_edit" | "switch_provider" | "apply_material";
    payload: string;
  }>;
  modelUsed: string;
}

export interface ThreeDAiEditRequest {
  sourceModelId?: string;
  basePrompt?: string;
  editPrompt: string;
  selectedComponentName?: string;
  quality?: ThreeDQualityLevel;
  geminiSpec?: Gemini3DSpec | null;
}

export interface TextureStudioGenerateRequest {
  colorHex: string;
  roughness: number;
  metalness: number;
  opacity?: number;
  pattern: ProceduralTexturePattern;
  resolution?: 128 | 256;
}

export interface TextureStudioGenerateResponse {
  pattern: ProceduralTexturePattern;
  resolution: number;
  baseColorDataUri: string;
  normalDataUri: string;
  metallicRoughnessDataUri: string;
}

export interface MaterialPresetDefinition {
  id: string;
  name: string;
  category: "Metal" | "Polymer" | "Glass" | "Organic" | "Composite" | "Architectural";
  colorHex: string;
  roughness: number;
  metalness: number;
  opacity: number;
  emissiveIntensity: number;
  pattern: ProceduralTexturePattern;
  description: string;
}

export interface StudioTemplateDefinition {
  id: string;
  title: string;
  category: string;
  objectCategory: ObjectCategoryId;
  prompt: string;
  summary: string;
  recommendedProvider: ThreeDProviderId;
  recommendedQuality: ThreeDQualityLevel;
  accentHex: string;
}

export type ThreeDJobStatus =
  | "queued"
  | "analyzing"
  | "generating"
  | "repairing"
  | "texturing"
  | "validating"
  | "uploading"
  | "completed"
  | "failed"
  | "cancelled"
  | "timed_out";

export type ThreeDProgressStageId =
  | "prompt_analysis"
  | "routing"
  | "blueprint"
  | "clay_base"
  | "clay_assembly"
  | "validation_repair"
  | "pbr_texturing"
  | "final_export";

export type ThreeDProgressivePreviewStage =
  | "clay_base"
  | "clay_assembly"
  | "clay_refined"
  | "pbr_materials"
  | "final_export";

export interface ThreeDStageState {
  id: ThreeDProgressStageId;
  label: string;
  tool: string;
  provider?: string;
  status: "waiting" | "running" | "completed" | "failed" | "cancelled" | "skipped";
  detail?: string;
  startedAt?: number;
  completedAt?: number;
}

export interface ThreeDExecutionLogItem {
  id: string;
  timestamp: number;
  stage: string;
  tool: string;
  provider: string;
  status: "started" | "completed" | "failed" | "cancelled" | "repaired" | "info";
  message: string;
  error?: string;
}

export interface ThreeDPreviewStageRef {
  stage: ThreeDProgressivePreviewStage;
  label: string;
  url: string;
  createdAt: number;
  byteLength: number;
}

export interface ThreeDJobProgress {
  engineId?: string;
  jobId: string;
  jobToken: string;
  status: ThreeDJobStatus;
  progress: number;
  indeterminateProgress?: boolean;
  statusMessage: string;
  currentTool?: string;
  currentProvider?: string;
  stages?: ThreeDStageState[];
  executionLogs?: ThreeDExecutionLogItem[];
  previews?: ThreeDPreviewStageRef[];
  providerUsed: "fal" | "tripo" | "astra-procedural" | "astra-blender";
  modelId: string;
  mode: ThreeDGenerationMode;
  quality: ThreeDQualityLevel;
  prompt?: string;
  enhancedPrompt?: string;
  geminiSpec?: Gemini3DSpec | null;
  pipelineTelemetry?: AstraPipelineTelemetry | null;
  inspectionReport?: MeshInspectionReport | null;
  semanticValidation?: SemanticValidationReport | null;
  suggestedProviders?: ThreeDProviderId[];
  blenderScript?: string;
  queuePosition?: number | null;
  logs?: string[];
  format?: ThreeDFileFormat;
  modelUrl?: string;
  downloadUrl?: string;
  thumbnailUrl?: string;
  fileSize?: number;
  modelRecord?: StoredThreeDModel;
  error?: string;
  createdAt?: number;
  updatedAt?: number;
  cancelledAt?: number;
  timedOutAt?: number;
}

export class ThreeDGenerationError extends Error {
  status?: number;
  validationFailed?: boolean;
  paymentRequired?: boolean;
  cancelled?: boolean;
  timedOut?: boolean;
  jobId?: string;
  jobToken?: string;
  semanticValidation?: SemanticValidationReport | null;
  inspectionReport?: MeshInspectionReport | null;
  pipelineTelemetry?: AstraPipelineTelemetry | null;
  suggestedProviders?: ThreeDProviderId[];

  constructor(
    message: string,
    extra?: {
      status?: number;
      validationFailed?: boolean;
      paymentRequired?: boolean;
      cancelled?: boolean;
      timedOut?: boolean;
      jobId?: string;
      jobToken?: string;
      semanticValidation?: SemanticValidationReport | null;
      inspectionReport?: MeshInspectionReport | null;
      pipelineTelemetry?: AstraPipelineTelemetry | null;
      suggestedProviders?: ThreeDProviderId[];
    }
  ) {
    super(message);
    this.name = "ThreeDGenerationError";
    this.status = extra?.status;
    this.validationFailed = extra?.validationFailed;
    this.paymentRequired = extra?.paymentRequired;
    this.cancelled = extra?.cancelled;
    this.timedOut = extra?.timedOut;
    this.jobId = extra?.jobId;
    this.jobToken = extra?.jobToken;
    this.semanticValidation = extra?.semanticValidation;
    this.inspectionReport = extra?.inspectionReport;
    this.pipelineTelemetry = extra?.pipelineTelemetry;
    this.suggestedProviders = extra?.suggestedProviders;
  }
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  try {
    if (auth.currentUser && typeof auth.currentUser.getIdToken === "function") {
      const token = await auth.currentUser.getIdToken();
      if (token) {
        headers.Authorization = `Bearer ${token}`;
        return headers;
      }
    }
  } catch {}
  try {
    if (typeof localStorage !== "undefined") {
      const stored = localStorage.getItem("adi_session_token") || localStorage.getItem("firebaseToken");
      if (stored && stored !== "local-token") {
        headers.Authorization = `Bearer ${stored}`;
      }
    }
  } catch {}
  return headers;
}

export async function fetchThreeDCapabilities(): Promise<ThreeDCapabilitiesResponse> {
  const res = await apiFetch("/api/3d/capabilities");
  if (!res.ok) {
    throw new Error(`Failed to fetch 3D capabilities (${res.status}).`);
  }
  return await res.json();
}

export async function uploadThreeDReferenceImage(file: File): Promise<{
  previewUrl: string;
  dataUri: string;
  mimeType: string;
  size: number;
}> {
  const allowed = ["image/jpeg", "image/png", "image/webp"];
  if (!allowed.includes(file.type)) {
    throw new Error("Unsupported reference image format. Please upload a JPG, PNG, or WEBP image.");
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error("Reference image exceeds the 10 MB size limit.");
  }

  const dataUri = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Failed to read selected image file."));
    reader.readAsDataURL(file);
  });

  const headers = await getAuthHeaders();
  const res = await apiFetch("/api/3d/upload-reference", {
    method: "POST",
    headers,
    body: JSON.stringify({ fileData: dataUri, mimeType: file.type }),
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.error || `Failed to upload reference image (${res.status}).`);
  }

  return {
    previewUrl: payload.previewUrl || dataUri,
    dataUri,
    mimeType: payload.mimeType || file.type,
    size: payload.size || file.size,
  };
}

export async function uploadThreeDSourceMesh(file: File): Promise<{
  format: ThreeDFileFormat;
  size: number;
  vertexCount?: number;
  storagePath: string;
  signedUrl: string;
  fileName: string;
}> {
  const ext = file.name.split(".").pop()?.toLowerCase() || "";
  if (!["glb", "gltf", "obj", "stl", "fbx"].includes(ext)) {
    throw new Error("Unsupported 3D mesh format for enhancement. Upload GLB, GLTF, OBJ, STL, or FBX.");
  }
  if (file.size > 40 * 1024 * 1024) {
    throw new Error("Source 3D mesh exceeds the 40 MB upload limit.");
  }

  const dataUri = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Failed to read selected 3D mesh file."));
    reader.readAsDataURL(file);
  });

  const headers = await getAuthHeaders();
  const res = await apiFetch("/api/3d/upload-mesh", {
    method: "POST",
    headers,
    body: JSON.stringify({
      fileData: dataUri,
      fileName: file.name,
      mimeType: file.type || undefined,
    }),
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.error || `Failed to upload source 3D mesh (${res.status}).`);
  }

  return {
    format: payload.format || (ext as ThreeDFileFormat),
    size: payload.size || file.size,
    vertexCount: payload.vertexCount,
    storagePath: payload.storagePath,
    signedUrl: payload.signedUrl,
    fileName: file.name,
  };
}

export interface StartThreeDJobOptions {
  mode?: ThreeDGenerationMode;
  prompt?: string;
  referenceImageData?: string;
  multiViewImages?: ThreeDMultiViewImages;
  sourceModelId?: string;
  sourceMeshUrl?: string;
  sourceMeshData?: string;
  sourceMeshFormat?: ThreeDFileFormat;
  enhanceOptions?: ThreeDEnhanceOptions;
  provider?: ThreeDProviderId;
  quality?: ThreeDQualityLevel;
  allowPaid3D?: boolean;
}

export const ACTIVE_3D_JOB_STORAGE_KEY = "adi_astra_active_3d_job_v1";

export interface Active3DJobRef {
  jobId: string;
  jobToken: string;
  prompt?: string;
  provider?: ThreeDProviderId;
  quality?: ThreeDQualityLevel;
  mode?: ThreeDGenerationMode;
  allowPaid3D?: boolean;
  startedAt: number;
}

export function saveActive3DJobRef(ref: Active3DJobRef): void {
  try {
    if (typeof localStorage !== "undefined" && ref.jobId) {
      localStorage.setItem(ACTIVE_3D_JOB_STORAGE_KEY, JSON.stringify(ref));
    }
  } catch {}
}

export function loadActive3DJobRef(): Active3DJobRef | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(ACTIVE_3D_JOB_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.jobId !== "string" || !parsed.jobId) return null;
    // Expire local recovery pointer after 30 minutes
    if (typeof parsed.startedAt === "number" && Date.now() - parsed.startedAt > 30 * 60 * 1000) {
      localStorage.removeItem(ACTIVE_3D_JOB_STORAGE_KEY);
      return null;
    }
    return parsed as Active3DJobRef;
  } catch {
    return null;
  }
}

export function clearActive3DJobRef(): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(ACTIVE_3D_JOB_STORAGE_KEY);
    }
  } catch {}
}

function appendJobTokenToUrl(url: string, jobToken?: string): string {
  const resolved = resolveApiUrl(url);
  if (!jobToken || resolved.includes("jobToken=")) return resolved;
  const sep = resolved.includes("?") ? "&" : "?";
  return `${resolved}${sep}jobToken=${encodeURIComponent(jobToken)}`;
}

function normalizePreviews(previews: unknown, jobToken?: string): ThreeDPreviewStageRef[] | undefined {
  if (!Array.isArray(previews)) return undefined;
  return previews.map((p: any) => ({
    stage: p.stage,
    label: String(p.label || p.stage || ""),
    url: p.url ? appendJobTokenToUrl(String(p.url), jobToken) : "",
    createdAt: Number(p.createdAt) || Date.now(),
    byteLength: Number(p.byteLength) || 0,
  }));
}

function normalizeJobProgressPayload(
  data: any,
  fallback?: Partial<ThreeDJobProgress>
): ThreeDJobProgress {
  const token = String(data?.jobToken || fallback?.jobToken || "");
  return {
    engineId: data?.engineId || fallback?.engineId || ADI_ASTRA_3D_ULTRA_IDENTITY.id,
    jobId: String(data?.jobId || fallback?.jobId || ""),
    jobToken: token,
    status: data?.status || fallback?.status || "queued",
    progress: typeof data?.progress === "number" ? Number(data.progress) : (fallback?.progress ?? 0),
    indeterminateProgress: Boolean(data?.indeterminateProgress),
    statusMessage: String(data?.statusMessage || fallback?.statusMessage || "Queued for 3D generation..."),
    currentTool: data?.currentTool || fallback?.currentTool,
    currentProvider: data?.currentProvider || fallback?.currentProvider,
    stages: Array.isArray(data?.stages) ? data.stages : fallback?.stages,
    executionLogs: Array.isArray(data?.executionLogs) ? data.executionLogs : fallback?.executionLogs,
    previews: normalizePreviews(data?.previews, token) ?? fallback?.previews,
    providerUsed: data?.providerUsed || fallback?.providerUsed || "astra-procedural",
    modelId: String(data?.modelId || fallback?.modelId || ""),
    mode: data?.mode || fallback?.mode || "text-to-3d",
    quality: data?.quality || fallback?.quality || "high",
    prompt: typeof data?.prompt === "string" ? data.prompt : fallback?.prompt,
    enhancedPrompt: data?.enhancedPrompt ?? fallback?.enhancedPrompt,
    geminiSpec: data?.geminiSpec !== undefined ? data.geminiSpec : (fallback?.geminiSpec ?? null),
    pipelineTelemetry:
      data?.pipelineTelemetry !== undefined ? data.pipelineTelemetry : (fallback?.pipelineTelemetry ?? null),
    inspectionReport:
      data?.inspectionReport !== undefined ? data.inspectionReport : (fallback?.inspectionReport ?? null),
    semanticValidation:
      data?.semanticValidation !== undefined ? data.semanticValidation : (fallback?.semanticValidation ?? null),
    suggestedProviders: Array.isArray(data?.suggestedProviders)
      ? data.suggestedProviders
      : fallback?.suggestedProviders,
    blenderScript: data?.blenderScript ?? fallback?.blenderScript,
    queuePosition: data?.queuePosition ?? fallback?.queuePosition,
    logs: Array.isArray(data?.logs) ? data.logs : fallback?.logs,
    format: data?.format ?? fallback?.format,
    modelUrl: data?.modelUrl ? resolveApiUrl(data.modelUrl) : fallback?.modelUrl,
    downloadUrl: data?.downloadUrl ? resolveApiUrl(data.downloadUrl) : fallback?.downloadUrl,
    thumbnailUrl: data?.thumbnailUrl ?? fallback?.thumbnailUrl,
    fileSize: data?.fileSize ?? fallback?.fileSize,
    modelRecord: data?.modelRecord
      ? {
          ...data.modelRecord,
          modelUrl: resolveApiUrl(data.modelRecord.modelUrl),
          downloadUrl: resolveApiUrl(data.modelRecord.downloadUrl),
        }
      : fallback?.modelRecord,
    error: data?.error ?? fallback?.error,
    createdAt: data?.createdAt ?? fallback?.createdAt,
    updatedAt: data?.updatedAt ?? fallback?.updatedAt,
    cancelledAt: data?.cancelledAt ?? fallback?.cancelledAt,
    timedOutAt: data?.timedOutAt ?? fallback?.timedOutAt,
  };
}

function isTerminalJobStatus(status?: string): boolean {
  return status === "completed" || status === "failed" || status === "cancelled" || status === "timed_out";
}

function throwForTerminalFailure(latest: ThreeDJobProgress): never {
  if (latest.status === "cancelled") {
    throw new ThreeDGenerationError(latest.error || latest.statusMessage || "3D generation was cancelled.", {
      cancelled: true,
      jobId: latest.jobId,
      jobToken: latest.jobToken,
      semanticValidation: latest.semanticValidation || null,
      inspectionReport: latest.inspectionReport || null,
      pipelineTelemetry: latest.pipelineTelemetry || null,
      suggestedProviders: latest.suggestedProviders,
    });
  }
  if (latest.status === "timed_out") {
    throw new ThreeDGenerationError(latest.error || latest.statusMessage || "3D generation timed out.", {
      timedOut: true,
      jobId: latest.jobId,
      jobToken: latest.jobToken,
      semanticValidation: latest.semanticValidation || null,
      inspectionReport: latest.inspectionReport || null,
      pipelineTelemetry: latest.pipelineTelemetry || null,
      suggestedProviders: latest.suggestedProviders,
    });
  }
  throw new ThreeDGenerationError(latest.error || latest.statusMessage || "3D model generation failed.", {
    validationFailed: Boolean(latest.pipelineTelemetry?.validationFailed),
    jobId: latest.jobId,
    jobToken: latest.jobToken,
    semanticValidation: latest.semanticValidation || null,
    inspectionReport: latest.inspectionReport || null,
    pipelineTelemetry: latest.pipelineTelemetry || null,
    suggestedProviders: latest.suggestedProviders,
  });
}

export async function startThreeDJob(options: StartThreeDJobOptions): Promise<ThreeDJobProgress> {
  const headers = await getAuthHeaders();
  const res = await apiFetch("/api/3d/generate", {
    method: "POST",
    headers,
    body: JSON.stringify({
      mode: options.mode,
      prompt: options.prompt || "",
      referenceImageData: options.referenceImageData,
      multiViewImages: options.multiViewImages,
      sourceModelId: options.sourceModelId,
      sourceMeshUrl: options.sourceMeshUrl,
      sourceMeshData: options.sourceMeshData,
      sourceMeshFormat: options.sourceMeshFormat,
      enhanceOptions: options.enhanceOptions,
      provider: options.provider || "auto",
      quality: options.quality || "high",
      allowPaid3D: options.allowPaid3D,
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ThreeDGenerationError(
      data?.error || `3D generation failed to start (${res.status}).`,
      {
        status: res.status,
        validationFailed: Boolean(data?.validationFailed),
        paymentRequired: res.status === 402 || Boolean(data?.paymentRequired),
        semanticValidation: data?.semanticValidation || null,
        inspectionReport: data?.inspectionReport || null,
        pipelineTelemetry: data?.pipelineTelemetry || null,
        suggestedProviders: Array.isArray(data?.suggestedProviders) ? data.suggestedProviders : undefined,
      }
    );
  }

  return normalizeJobProgressPayload(data, {
    mode: options.mode || (options.referenceImageData ? "image-to-3d" : "text-to-3d"),
    quality: options.quality || "high",
    prompt: options.prompt || "",
  });
}

export async function pollThreeDJobOnce(jobId: string, jobToken?: string): Promise<ThreeDJobProgress> {
  const headers = await getAuthHeaders();
  if (jobToken) {
    headers["x-adi-job-token"] = jobToken;
  }
  const res = await apiFetch(`/api/3d/jobs/${encodeURIComponent(jobId)}`, {
    method: "GET",
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new ThreeDGenerationError(
      data?.error || `Failed to check 3D job status (${res.status}).`,
      { status: res.status, jobId, jobToken }
    );
    throw err;
  }
  return normalizeJobProgressPayload(data, { jobId, jobToken });
}

export async function cancelThreeDJob(jobId: string, jobToken?: string): Promise<ThreeDJobProgress> {
  const headers = await getAuthHeaders();
  if (jobToken) {
    headers["x-adi-job-token"] = jobToken;
  }
  const res = await apiFetch(`/api/3d/jobs/${encodeURIComponent(jobId)}/cancel`, {
    method: "POST",
    headers,
    body: JSON.stringify({ jobToken }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ThreeDGenerationError(data?.error || `Failed to cancel 3D job (${res.status}).`, {
      status: res.status,
      jobId,
      jobToken,
    });
  }
  return normalizeJobProgressPayload(data, { jobId, jobToken });
}

export async function retryThreeDJob(
  jobId: string,
  jobToken?: string,
  options?: {
    allowPaid3D?: boolean;
    signal?: AbortSignal;
    onProgress?: (progress: ThreeDJobProgress) => void;
  }
): Promise<ThreeDJobProgress> {
  const headers = await getAuthHeaders();
  if (jobToken) {
    headers["x-adi-job-token"] = jobToken;
  }
  const res = await apiFetch(`/api/3d/jobs/${encodeURIComponent(jobId)}/retry`, {
    method: "POST",
    headers,
    body: JSON.stringify({ jobToken, allowPaid3D: options?.allowPaid3D }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ThreeDGenerationError(data?.error || `Failed to retry 3D job (${res.status}).`, {
      status: res.status,
      jobId,
      jobToken,
    });
  }
  const restarted = normalizeJobProgressPayload(data, { jobId, jobToken });
  options?.onProgress?.(restarted);
  return await streamThreeDJob(restarted.jobId, restarted.jobToken || jobToken, {
    initialJob: restarted,
    signal: options?.signal,
    onProgress: options?.onProgress,
  });
}

export async function streamThreeDJob(
  jobId: string,
  jobToken: string | undefined,
  options?: {
    initialJob?: ThreeDJobProgress;
    signal?: AbortSignal;
    onProgress?: (progress: ThreeDJobProgress) => void;
  }
): Promise<ThreeDJobProgress> {
  let currentJob: ThreeDJobProgress | null = options?.initialJob || null;
  let currentToken = jobToken || currentJob?.jobToken || "";

  if (currentJob?.status === "completed") {
    if (!currentJob.modelUrl) {
      throw new Error("3D generation completed without a valid downloadable mesh URL.");
    }
    return currentJob;
  }
  if (isTerminalJobStatus(currentJob?.status)) {
    throwForTerminalFailure(currentJob!);
  }

  const applyAndNotify = (next: ThreeDJobProgress) => {
    if (next.jobToken) currentToken = next.jobToken;
    currentJob = next;
    options?.onProgress?.(next);
  };

  // Primary: real-time Server-Sent Events stream via fetch readable stream
  try {
    const headers = await getAuthHeaders();
    headers.Accept = "text/event-stream";
    if (currentToken) {
      headers["x-adi-job-token"] = currentToken;
    }
    const streamRes = await apiFetch(`/api/3d/jobs/${encodeURIComponent(jobId)}/stream`, {
      method: "GET",
      headers,
      signal: options?.signal,
    });

    if (streamRes.ok && streamRes.body) {
      const reader = streamRes.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      const processEventBlock = (block: string) => {
        const trimmed = block.trim();
        if (!trimmed || trimmed.startsWith(":")) return;
        let eventName = "message";
        const dataLines: string[] = [];
        for (const rawLine of trimmed.split(/\r?\n/)) {
          if (rawLine.startsWith(":")) continue;
          if (rawLine.startsWith("event:")) {
            eventName = rawLine.slice(6).trim();
          } else if (rawLine.startsWith("data:")) {
            dataLines.push(rawLine.slice(5).trim());
          }
        }
        if (dataLines.length === 0) return;
        let parsed: any = null;
        try {
          parsed = JSON.parse(dataLines.join("\n"));
        } catch {
          return;
        }

        if (eventName === "log" && parsed?.entry && currentJob) {
          const entry = parsed.entry as ThreeDExecutionLogItem;
          const existing = currentJob.executionLogs || [];
          if (!existing.some((item) => item.id === entry.id)) {
            applyAndNotify({
              ...currentJob,
              executionLogs: [...existing, entry].slice(-60),
            });
          }
          return;
        }

        if (eventName === "preview") {
          const previewPayload = parsed?.preview;
          const jobPayload = parsed?.job || parsed;
          const base = normalizeJobProgressPayload(jobPayload, currentJob || { jobId, jobToken: currentToken });
          if (previewPayload?.url) {
            const normPreview: ThreeDPreviewStageRef = {
              stage: previewPayload.stage,
              label: String(previewPayload.label || previewPayload.stage || ""),
              url: appendJobTokenToUrl(String(previewPayload.url), currentToken),
              createdAt: Number(previewPayload.createdAt) || Date.now(),
              byteLength: Number(previewPayload.byteLength) || 0,
            };
            const mergedPreviews = [...(base.previews || [])];
            const existingIdx = mergedPreviews.findIndex((p) => p.stage === normPreview.stage);
            if (existingIdx >= 0) mergedPreviews[existingIdx] = normPreview;
            else mergedPreviews.push(normPreview);
            base.previews = mergedPreviews;
          }
          applyAndNotify(base);
          return;
        }

        const next = normalizeJobProgressPayload(parsed, currentJob || { jobId, jobToken: currentToken });
        applyAndNotify(next);
      };

      while (true) {
        if (options?.signal?.aborted) {
          try {
            await reader.cancel();
          } catch {}
          throw new ThreeDGenerationError("3D generation was cancelled.", { cancelled: true, jobId, jobToken: currentToken });
        }
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split(/\r?\n\r?\n/);
        buffer = chunks.pop() || "";
        for (const chunk of chunks) {
          processEventBlock(chunk);
          if (currentJob && isTerminalJobStatus(currentJob.status)) {
            try {
              await reader.cancel();
            } catch {}
            break;
          }
        }
        if (currentJob && isTerminalJobStatus(currentJob.status)) {
          break;
        }
      }
      if (buffer.trim()) {
        processEventBlock(buffer);
      }

      const latestAfterSse = currentJob as ThreeDJobProgress | null;
      if (latestAfterSse?.status === "completed") {
        if (!latestAfterSse.modelUrl) {
          throw new Error("3D generation finished without a valid downloadable mesh URL.");
        }
        return latestAfterSse;
      }
      if (latestAfterSse && isTerminalJobStatus(latestAfterSse.status)) {
        throwForTerminalFailure(latestAfterSse);
      }
    }
  } catch (err: any) {
    if (options?.signal?.aborted || err?.name === "AbortError" || err instanceof ThreeDGenerationError) {
      throw err;
    }
    // Otherwise fall through cleanly to HTTP polling fallback
  }

  // Fallback: adaptive HTTP polling
  const maxAttempts = 120;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (options?.signal?.aborted) {
      throw new ThreeDGenerationError("3D generation was cancelled.", { cancelled: true, jobId, jobToken: currentToken });
    }
    const waitMs = attempt < 4 ? 1400 : attempt < 15 ? 2200 : 3200;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, waitMs);
      const onAbort = () => {
        clearTimeout(timer);
        reject(new ThreeDGenerationError("3D generation was cancelled.", { cancelled: true, jobId, jobToken: currentToken }));
      };
      options?.signal?.addEventListener("abort", onAbort, { once: true });
    });

    const latest = await pollThreeDJobOnce(jobId, currentToken);
    applyAndNotify(latest);

    if (latest.status === "completed") {
      if (!latest.modelUrl) {
        throw new Error("3D generation finished without a valid downloadable mesh URL.");
      }
      return latest;
    }

    if (isTerminalJobStatus(latest.status)) {
      throwForTerminalFailure(latest);
    }
  }

  throw new ThreeDGenerationError("3D model generation timed out waiting for worker completion.", {
    timedOut: true,
    jobId,
    jobToken: currentToken,
  });
}

export async function subscribeExistingThreeDJob(
  jobId: string,
  jobToken?: string,
  options?: {
    signal?: AbortSignal;
    onProgress?: (progress: ThreeDJobProgress) => void;
  }
): Promise<ThreeDJobProgress> {
  const snapshot = await pollThreeDJobOnce(jobId, jobToken);
  options?.onProgress?.(snapshot);
  if (snapshot.status === "completed") {
    return snapshot;
  }
  if (isTerminalJobStatus(snapshot.status)) {
    throwForTerminalFailure(snapshot);
  }
  return await streamThreeDJob(jobId, snapshot.jobToken || jobToken, {
    initialJob: snapshot,
    signal: options?.signal,
    onProgress: options?.onProgress,
  });
}

export async function generateThreeDModelWithPolling(
  options: StartThreeDJobOptions & {
    signal?: AbortSignal;
    onProgress?: (progress: ThreeDJobProgress) => void;
  }
): Promise<ThreeDJobProgress> {
  const started = await startThreeDJob(options);
  options.onProgress?.(started);

  if (started.status === "completed") {
    if (!started.modelUrl) {
      throw new Error("3D generation completed without a valid downloadable mesh URL.");
    }
    return started;
  }

  return await streamThreeDJob(started.jobId, started.jobToken, {
    initialJob: started,
    signal: options.signal,
    onProgress: options.onProgress,
  });
}

export async function listSavedThreeDModels(): Promise<StoredThreeDModel[]> {
  const headers = await getAuthHeaders();
  const res = await apiFetch("/api/3d/models", { headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Failed to load 3D model library (${res.status}).`);
  }
  const rows: StoredThreeDModel[] = Array.isArray(data?.models) ? data.models : [];
  return rows.map((m) => ({
    ...m,
    modelUrl: resolveApiUrl(m.modelUrl),
    downloadUrl: resolveApiUrl(m.downloadUrl),
  }));
}

export async function renameSavedThreeDModel(modelId: string, title: string): Promise<StoredThreeDModel> {
  const headers = await getAuthHeaders();
  const res = await apiFetch(`/api/3d/models/${encodeURIComponent(modelId)}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ title }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Failed to rename 3D model (${res.status}).`);
  }
  const m: StoredThreeDModel = data.model;
  return {
    ...m,
    modelUrl: resolveApiUrl(m.modelUrl),
    downloadUrl: resolveApiUrl(m.downloadUrl),
  };
}

export async function duplicateSavedThreeDModel(modelId: string): Promise<StoredThreeDModel> {
  const headers = await getAuthHeaders();
  const res = await apiFetch(`/api/3d/models/${encodeURIComponent(modelId)}/duplicate`, {
    method: "POST",
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Failed to duplicate 3D model (${res.status}).`);
  }
  const m: StoredThreeDModel = data.model;
  return {
    ...m,
    modelUrl: resolveApiUrl(m.modelUrl),
    downloadUrl: resolveApiUrl(m.downloadUrl),
  };
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export async function saveEditedThreeDModelBinary(
  modelId: string,
  glbBuffer: ArrayBuffer,
  meta?: { title?: string; vertexCount?: number; faceCount?: number; thumbnailDataUri?: string }
): Promise<StoredThreeDModel> {
  const headers = await getAuthHeaders();
  const glbBase64 = arrayBufferToBase64(glbBuffer);
  const res = await apiFetch(`/api/3d/models/${encodeURIComponent(modelId)}/binary`, {
    method: "PUT",
    headers,
    body: JSON.stringify({
      fileData: glbBase64,
      format: "glb",
      title: meta?.title,
      vertexCount: meta?.vertexCount,
      faceCount: meta?.faceCount,
      thumbnailDataUri: meta?.thumbnailDataUri,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Failed to save edited 3D model (${res.status}).`);
  }
  const m: StoredThreeDModel = data.model;
  return {
    ...m,
    modelUrl: resolveApiUrl(m.modelUrl),
    downloadUrl: resolveApiUrl(m.downloadUrl),
  };
}

export async function shareSavedThreeDModel(modelId: string): Promise<{
  token: string;
  shareUrl: string;
  expiresAt: string;
}> {
  const headers = await getAuthHeaders();
  const res = await apiFetch(`/api/3d/models/${encodeURIComponent(modelId)}/share`, {
    method: "POST",
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Failed to generate share link (${res.status}).`);
  }
  return {
    token: String(data.token || data.shareToken || ""),
    shareUrl: String(data.shareUrl || data.sharePath || ""),
    expiresAt: String(data.expiresAt || ""),
  };
}

export async function resolveSharedThreeDModel(token: string): Promise<StoredThreeDModel> {
  const res = await apiFetch(`/api/3d/share/${encodeURIComponent(token)}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Shared 3D model could not be loaded (${res.status}).`);
  }
  const m: StoredThreeDModel = data.model;
  return {
    ...m,
    modelUrl: resolveApiUrl(m.modelUrl),
    downloadUrl: resolveApiUrl(m.downloadUrl),
  };
}

export async function list3DProjects(): Promise<ThreeDProjectRecord[]> {
  const headers = await getAuthHeaders();
  const res = await apiFetch("/api/3d/projects", { headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Failed to load 3D projects (${res.status}).`);
  }
  return Array.isArray(data.projects) ? data.projects : [];
}

export async function create3DProject(input: {
  name?: string;
  description?: string;
  folder?: string;
  activeModelId?: string | null;
  modelIds?: string[];
  thumbnailUrl?: string;
  sceneSettings?: ThreeDSceneSettings;
}): Promise<ThreeDProjectRecord> {
  const headers = await getAuthHeaders();
  const res = await apiFetch("/api/3d/projects", {
    method: "POST",
    headers,
    body: JSON.stringify(input),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Failed to create 3D project (${res.status}).`);
  }
  return data.project;
}

export async function update3DProject(
  projectId: string,
  patch: Partial<{
    name: string;
    description: string;
    folder: string;
    activeModelId: string | null;
    modelIds: string[];
    thumbnailUrl: string;
    sceneSettings: ThreeDSceneSettings;
  }>
): Promise<ThreeDProjectRecord> {
  const headers = await getAuthHeaders();
  const res = await apiFetch(`/api/3d/projects/${encodeURIComponent(projectId)}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify(patch),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Failed to update 3D project (${res.status}).`);
  }
  return data.project;
}

export async function duplicate3DProject(projectId: string): Promise<ThreeDProjectRecord> {
  const headers = await getAuthHeaders();
  const res = await apiFetch(`/api/3d/projects/${encodeURIComponent(projectId)}/duplicate`, {
    method: "POST",
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Failed to duplicate 3D project (${res.status}).`);
  }
  return data.project;
}

export async function delete3DProject(projectId: string): Promise<void> {
  const headers = await getAuthHeaders();
  const res = await apiFetch(`/api/3d/projects/${encodeURIComponent(projectId)}`, {
    method: "DELETE",
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Failed to delete 3D project (${res.status}).`);
  }
}

export async function deleteSavedThreeDModel(modelId: string): Promise<void> {
  const headers = await getAuthHeaders();
  const res = await apiFetch(`/api/3d/models/${encodeURIComponent(modelId)}`, {
    method: "DELETE",
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Failed to delete 3D model (${res.status}).`);
  }
}

export async function enhance3DPrompt(input: {
  prompt: string;
  mode?: ThreeDGenerationMode;
  referenceImageData?: string;
}): Promise<{
  enhancedPrompt: string;
  negativePrompt: string;
  title: string;
  category: string;
  modelUsed: string;
}> {
  const headers = await getAuthHeaders();
  const res = await apiFetch("/api/3d/enhance-prompt", {
    method: "POST",
    headers,
    body: JSON.stringify(input),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Failed to enhance 3D prompt (${res.status}).`);
  }
  return data;
}

export async function askAstraCopilot(input: AstraCopilotRequest): Promise<AstraCopilotResponse> {
  const headers = await getAuthHeaders();
  const res = await apiFetch("/api/3d/copilot", {
    method: "POST",
    headers,
    body: JSON.stringify(input),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Astra Copilot request failed (${res.status}).`);
  }
  return data;
}

export async function applyAi3DEdit(input: ThreeDAiEditRequest): Promise<{
  modelRecord: StoredThreeDModel;
  mode: string;
  editSummary: string;
}> {
  const headers = await getAuthHeaders();
  const res = await apiFetch("/api/3d/edit", {
    method: "POST",
    headers,
    body: JSON.stringify(input),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `AI 3D edit failed (${res.status}).`);
  }
  const m: StoredThreeDModel = data.modelRecord;
  return {
    modelRecord: {
      ...m,
      modelUrl: resolveApiUrl(m.modelUrl),
      downloadUrl: resolveApiUrl(m.downloadUrl),
    },
    mode: String(data.mode || "edit"),
    editSummary: String(data.editSummary || "Applied AI 3D edit."),
  };
}

export async function generateProceduralTextureMaps(
  input: TextureStudioGenerateRequest
): Promise<TextureStudioGenerateResponse> {
  const headers = await getAuthHeaders();
  const res = await apiFetch("/api/3d/textures/generate", {
    method: "POST",
    headers,
    body: JSON.stringify(input),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Procedural texture generation failed (${res.status}).`);
  }
  return data;
}

export function buildModelDownloadUrl(
  baseDownloadUrl: string,
  format: "glb" | "gltf" | "obj" | "stl" | "bpy"
): string {
  try {
    const u = new URL(baseDownloadUrl, typeof window !== "undefined" ? window.location.origin : "http://localhost:3000");
    u.searchParams.set("download", "1");
    u.searchParams.set("format", format);
    u.searchParams.set("ext", format === "bpy" ? ".py" : `.${format}`);
    return u.toString();
  } catch {
    return baseDownloadUrl;
  }
}

export function normalizeLegacyEngineSelection(engine?: string): ThreeDProviderId {
  const val = String(engine || "auto").toLowerCase().trim();
  if (val === "gemini-procedural" || val === "procedural") return "gemini-procedural";
  if (val === "gemini-blender" || val === "blender") return "gemini-blender";
  if (val === "gemini-tripo") return "gemini-tripo";
  if (val === "tripo") return "tripo";
  if (val === "fal" || val === "fal.ai") return "fal";
  if (val === "gemini-fal" || val === "gemini" || val === "adi3d" || val === "adi-astra-3d-ultra") {
    return "gemini-fal";
  }
  return "auto";
}

export const MATERIAL_LIBRARY_PRESETS: MaterialPresetDefinition[] = [
  {
    id: "brushed-aluminum",
    name: "Brushed Aluminum",
    category: "Metal",
    colorHex: "#cbd5e1",
    roughness: 0.26,
    metalness: 0.92,
    opacity: 1,
    emissiveIntensity: 0,
    pattern: "brushed_metal",
    description: "Machined aerospace alloy with fine directional grain",
  },
  {
    id: "anodized-titanium",
    name: "Anodized Titanium",
    category: "Metal",
    colorHex: "#475569",
    roughness: 0.34,
    metalness: 0.88,
    opacity: 1,
    emissiveIntensity: 0,
    pattern: "anodized",
    description: "Dark satin anodized metal housing finish",
  },
  {
    id: "gold-brass",
    name: "Machined Brass",
    category: "Metal",
    colorHex: "#d4af37",
    roughness: 0.22,
    metalness: 0.94,
    opacity: 1,
    emissiveIntensity: 0,
    pattern: "brushed_metal",
    description: "Warm precision-milled optical & mechanical brass",
  },
  {
    id: "carbon-fiber",
    name: "Carbon Fiber Weave",
    category: "Composite",
    colorHex: "#181c24",
    roughness: 0.32,
    metalness: 0.28,
    opacity: 1,
    emissiveIntensity: 0,
    pattern: "carbon_weave",
    description: "Twill carbon composite with glossy resin sheen",
  },
  {
    id: "matte-abs-plastic",
    name: "Matte Engineering ABS",
    category: "Polymer",
    colorHex: "#334155",
    roughness: 0.56,
    metalness: 0.04,
    opacity: 1,
    emissiveIntensity: 0,
    pattern: "matte_ceramic",
    description: "Clean industrial polymer shell finish",
  },
  {
    id: "gloss-clearcoat",
    name: "Studio Clearcoat Paint",
    category: "Polymer",
    colorHex: "#0ea5e9",
    roughness: 0.14,
    metalness: 0.22,
    opacity: 1,
    emissiveIntensity: 0,
    pattern: "car_paint_clearcoat",
    description: "Automotive high-gloss metallic clearcoat lacquer",
  },
  {
    id: "optical-glass",
    name: "Optical Lens Glass",
    category: "Glass",
    colorHex: "#7dd3fc",
    roughness: 0.06,
    metalness: 0.08,
    opacity: 0.42,
    emissiveIntensity: 0.08,
    pattern: "glass_optic",
    description: "Anti-reflective translucent optical crystal glass",
  },
  {
    id: "vulcanized-rubber",
    name: "Vulcanized Grip Rubber",
    category: "Polymer",
    colorHex: "#111827",
    roughness: 0.88,
    metalness: 0.02,
    opacity: 1,
    emissiveIntensity: 0,
    pattern: "rubber_tread",
    description: "High-friction matte tire & grip elastomer",
  },
  {
    id: "oak-hardwood",
    name: "Natural Oak Wood",
    category: "Organic",
    colorHex: "#9a6b42",
    roughness: 0.68,
    metalness: 0.02,
    opacity: 1,
    emissiveIntensity: 0,
    pattern: "wood_grain",
    description: "Warm natural timber grain for furniture & props",
  },
  {
    id: "stone-masonry",
    name: "Cut Basalt Stone",
    category: "Architectural",
    colorHex: "#64748b",
    roughness: 0.86,
    metalness: 0.03,
    opacity: 1,
    emissiveIntensity: 0,
    pattern: "stone_masonry",
    description: "Architectural dressed stone surface with mineral grain",
  },
  {
    id: "woven-fabric",
    name: "Acoustic Woven Fabric",
    category: "Organic",
    colorHex: "#4b5563",
    roughness: 0.92,
    metalness: 0.0,
    opacity: 1,
    emissiveIntensity: 0,
    pattern: "fabric",
    description: "Soft woven upholstery & speaker grille textile",
  },
];

export const STUDIO_TEMPLATES: StudioTemplateDefinition[] = [
  {
    id: "tpl-quadcopter",
    title: "Mavic-Class Quadcopter Drone",
    category: "Aerospace",
    objectCategory: "quadcopter_drone",
    prompt: "Realistic folding carbon-fiber quadcopter camera drone with four pitched rotors, brushless motors, front 3-axis gimbal camera, top battery pack, and landing skids",
    summary: "Aerodynamic lofted fuselage, 4 X-arms, opposing pitched rotors, and front optical gimbal.",
    recommendedProvider: "gemini-procedural",
    recommendedQuality: "high",
    accentHex: "#38bdf8",
  },
  {
    id: "tpl-telescope",
    title: "Equatorial Refractor Telescope",
    category: "Optics",
    objectCategory: "astronomical_telescope",
    prompt: "Precision brass and matte-white astronomical refractor telescope with dew shield, coated objective lens, finderscope, focuser knobs, counterweight shaft, and tall tripod",
    summary: "Optical tube assembly, equatorial mount, counterweight rod, and 3-leg ground tripod.",
    recommendedProvider: "gemini-procedural",
    recommendedQuality: "high",
    accentHex: "#f59e0b",
  },
  {
    id: "tpl-supercar",
    title: "Aerodynamic GT Coupe",
    category: "Automotive",
    objectCategory: "car_vehicle",
    prompt: "Sleek mid-engine GT sports car coupe with sculpted cabin, front splitter, rear diffuser, twin exhausts, LED headlights, and multi-spoke alloy wheels",
    summary: "Lofted widebody silhouette, flush glass canopy, brake calipers, and 4 treaded wheels.",
    recommendedProvider: "gemini-procedural",
    recommendedQuality: "high",
    accentHex: "#ec4899",
  },
  {
    id: "tpl-robot",
    title: "Articulated Service Humanoid",
    category: "Robotics",
    objectCategory: "robot",
    prompt: "Modern bipedal humanoid robotics chassis with articulated shoulder, elbow, and knee servos, backlit visor head, chest core, and stabilized foot pads",
    summary: "Symmetrical servo joints, articulated torso/limbs, and luminous optical sensor head.",
    recommendedProvider: "gemini-procedural",
    recommendedQuality: "high",
    accentHex: "#60a5fa",
  },
  {
    id: "tpl-spacecraft",
    title: "Orbital Crew Capsule & Solar Wings",
    category: "Space",
    objectCategory: "spacecraft",
    prompt: "Deep-space orbital exploration spacecraft with conical crew capsule, service module thrusters, parabolic high-gain dish antenna, and twin solar array wings",
    summary: "Thermal shield nose, docking adapter, RCS thruster pods, and symmetrical solar arrays.",
    recommendedProvider: "gemini-procedural",
    recommendedQuality: "high",
    accentHex: "#22d3ee",
  },
  {
    id: "tpl-turbine",
    title: "Precision Planetary Gearbox",
    category: "Mechanical",
    objectCategory: "mechanical_assembly",
    prompt: "Cutaway industrial planetary gearbox and turbine rotor assembly with meshing spur gears, keyed drive shaft, flanged bearing housing, and stainless bolts",
    summary: "Involute toothed gears, concentric bearing rings, and precision fastener array.",
    recommendedProvider: "gemini-procedural",
    recommendedQuality: "high",
    accentHex: "#a78bfa",
  },
  {
    id: "tpl-chair",
    title: "Mid-Century Lounge Armchair",
    category: "Furniture",
    objectCategory: "furniture",
    prompt: "Sculpted walnut and leather mid-century modern lounge armchair with curved shell backrest, padded seat cushion, tapered wooden legs, and brass ferrules",
    summary: "Ergonomic curved seat & backrest shell resting on balanced 4-leg timber frame.",
    recommendedProvider: "gemini-procedural",
    recommendedQuality: "high",
    accentHex: "#fbbf24",
  },
  {
    id: "tpl-pavilion",
    title: "Modernist Glass & Concrete Pavilion",
    category: "Architecture",
    objectCategory: "building_architecture",
    prompt: "Contemporary architectural cantilever pavilion with terraced concrete plinth, full-height mullioned glass curtain walls, timber soffit roof overhang, and entry steps",
    summary: "Multi-level plinth, structural columns, glazed facade bays, and cantilevered roof slab.",
    recommendedProvider: "gemini-procedural",
    recommendedQuality: "high",
    accentHex: "#34d399",
  },
  {
    id: "tpl-tractor",
    title: "Heavy Agricultural Tractor",
    category: "Agriculture",
    objectCategory: "tractor_vehicle",
    prompt: "Modern agricultural farm tractor with sculpted tapered green engine hood, vertical exhaust stack, glazed ROPS cab, large rear lugged chevron tires, smaller front steering tires, rear fenders, headlights, and 3-point hydraulic hitch",
    summary: "Stepped chassis, sculpted forward hood, glazed cabin, oversized rear lugged tires, and 3-point hitch.",
    recommendedProvider: "gemini-procedural",
    recommendedQuality: "high",
    accentHex: "#22c55e",
  },
  {
    id: "tpl-excavator",
    title: "Tracked Hydraulic Excavator",
    category: "Construction",
    objectCategory: "construction_vehicle",
    prompt: "Heavy tracked hydraulic crawler excavator with steel track belts, slew turret, glazed operator cab, counterweight, articulated boom and stick arms, hydraulic cylinders, and toothed digging bucket",
    summary: "Crawler tracks, revolving cab & counterweight, articulated boom-stick-bucket, and hydraulic rams.",
    recommendedProvider: "gemini-procedural",
    recommendedQuality: "high",
    accentHex: "#eab308",
  },
];
