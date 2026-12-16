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

export const ADI_ASTRA_3D_ENGINE_IDENTITY = {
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

export type ProceduralGeometryType =
  | "box"
  | "beveled_panel"
  | "cylinder"
  | "hollow_cylinder"
  | "cone"
  | "sphere"
  | "capsule"
  | "torus"
  | "ring"
  | "lathe"
  | "extrude"
  | "tube"
  | "loft"
  | "airfoil_blade"
  | "gimbal_yoke"
  | "aerodynamic_arm"
  | "gear"
  | "thread"
  | "subdivided_hull"
  | "boolean_cut"
  | "treaded_tire"
  | "wheel_rim"
  | "hydraulic_cylinder"
  | "tracked_tread"
  | "cab_frame"
  | "swept_wing"
  | "canopy_bubble"
  | "jet_intake"
  | "afterburner_nozzle";

export type ProceduralSymmetryMode =
  | "none"
  | "mirror_x"
  | "mirror_z"
  | "radial_3"
  | "radial_4"
  | "radial_6"
  | "radial_8";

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

export interface ProceduralMaterialSpec {
  id: string;
  name: string;
  colorHex: string;
  roughness: number;
  metalness: number;
  clearcoat?: number;
  opacity?: number;
  emissiveHex?: string;
  emissiveIntensity?: number;
  pattern: ProceduralTexturePattern;
}

export interface ProceduralComponentSpec {
  id: string;
  name: string;
  parentId?: string;
  semanticRole?: string;
  role: "primary" | "secondary" | "accent" | "fastener";
  geometryType: ProceduralGeometryType;
  materialId: string;
  position: [number, number, number];
  rotationDeg: [number, number, number];
  scale: [number, number, number];
  symmetry?: ProceduralSymmetryMode;
  attachmentPoint?: [number, number, number];
  connectsTo?: string;
  groundContact?: boolean;
  surfaceFinish?: string;
  dimensions: {
    width?: number;
    height?: number;
    depth?: number;
    radius?: number;
    radiusTop?: number;
    radiusBottom?: number;
    innerRadius?: number;
    tubeRadius?: number;
    bevel?: number;
    teeth?: number;
    segments?: number;
    subdivisions?: number;
    hollowWall?: number;
    bladeCount?: number;
    pitchSign?: 1 | -1;
    lugCount?: number;
    lugHeight?: number;
    spokeCount?: number;
    dishDepth?: number;
    trackLength?: number;
    trackHeight?: number;
    windowInset?: number;
    profilePoints?: Array<[number, number]>;
    curvePoints?: Array<[number, number, number]>;
    loftSections?: Array<{
      z: number;
      y?: number;
      width: number;
      height: number;
      bevelRatio?: number;
    }>;
    booleanOperation?: "subtract" | "union";
    cutTargetId?: string;
  };
}

export interface ProceduralAssemblyBlueprint {
  title: string;
  category: string;
  objectCategory: ObjectCategoryId;
  summary: string;
  overallDimensions: {
    width: number;
    height: number;
    depth: number;
  };
  materials: ProceduralMaterialSpec[];
  components: ProceduralComponentSpec[];
  preferredPipeline: AstraPipelineMethod;
  routingRationale: string;
}

export interface MeshInspectionIssue {
  code:
    | "DEGENERATE_TRIANGLES"
    | "NAN_VERTICES"
    | "MISSING_NORMALS"
    | "INVERTED_WINDING"
    | "MISSING_UVS"
    | "MISSING_MATERIAL"
    | "DISCONNECTED_COMPONENT"
    | "FLOATING_ABOVE_GROUND"
    | "TRIVIAL_GEOMETRY"
    | "LOW_COMPONENT_COUNT";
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
  textureGenerationMode: "procedural-pbr" | "cloud-baked" | "none";
  exportFormatsReady: ThreeDFileFormat[];
  inspectionPassed: boolean;
  semanticValidationPassed: boolean;
  semanticScore: number;
  componentCount: number;
  validationFailed?: boolean;
  suggestedProviders?: ThreeDProviderId[];
  qaStageStatus?: "semantic_qa_passed" | "semantic_qa_failed" | "semantic_qa_warning" | string;
  actualProvider?: string;
  repairAttempts?: number;
  fallbackAttempts?: Array<{ provider: string; status: string; reason?: string }>;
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

export interface ThreeDAssetFormats {
  glb?: string;
  gltf?: string;
  obj?: string;
  stl?: string;
  fbx?: string;
  ply?: string;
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

export interface ThreeDJobState {
  jobId: string;
  userId: string;
  engineId: string;
  status: ThreeDJobStatus;
  progress: number;
  indeterminateProgress?: boolean;
  statusMessage: string;
  currentTool?: string;
  currentProvider?: string;
  stages?: ThreeDStageState[];
  executionLogs?: ThreeDExecutionLogItem[];
  previews?: ThreeDPreviewStageRef[];
  providerRequested: ThreeDProviderId;
  providerUsed: "fal" | "tripo" | "astra-procedural" | "astra-blender";
  modelId: string;
  quality: ThreeDQualityLevel;
  mode: ThreeDGenerationMode;
  prompt: string;
  enhancedPrompt: string;
  geminiSpec?: Gemini3DSpec | null;
  pipelineTelemetry?: AstraPipelineTelemetry | null;
  inspectionReport?: MeshInspectionReport | null;
  semanticValidation?: SemanticValidationReport | null;
  suggestedProviders?: ThreeDProviderId[];
  blenderScript?: string;
  referenceImageUrl?: string;
  falRequestId?: string;
  falStatusUrl?: string;
  falResponseUrl?: string;
  falEndpoint?: string;
  tripoTaskId?: string;
  queuePosition?: number | null;
  logs?: string[];
  format?: ThreeDFileFormat;
  modelUrl?: string;
  downloadUrl?: string;
  thumbnailUrl?: string;
  fileSize?: number;
  modelRecord?: StoredThreeDModel;
  error?: string;
  createdAt: number;
  updatedAt: number;
  cancelledAt?: number;
  timedOutAt?: number;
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
    auto: { available: boolean; label: string; description: string; costTier: AstraCostTier };
    "gemini-procedural": { available: boolean; label: string; description: string; configured: boolean; costTier: AstraCostTier };
    "gemini-blender": { available: boolean; label: string; description: string; configured: boolean; blenderBinaryAvailable: boolean; costTier: AstraCostTier };
    "gemini-fal": { available: boolean; label: string; description: string; configured: boolean; costTier: AstraCostTier };
    "gemini-tripo": { available: boolean; label: string; description: string; configured: boolean; costTier: AstraCostTier };
    fal: { available: boolean; label: string; description: string; configured: boolean };
    tripo: { available: boolean; label: string; description: string; configured: boolean };
  };
  toolsRegistered: AstraToolName[];
  blenderBinaryAvailable: boolean;
  geminiAnalyzerAvailable: boolean;
  supabaseStorageAvailable: boolean;
  supportedModes: ThreeDGenerationMode[];
  modeSupport: ThreeDModeSupportInfo[];
  supportedImageFormats: string[];
  supportedMeshFormats: ThreeDFileFormat[];
  exportFormats: ThreeDFileFormat[];
  maxReferenceImageBytes: number;
  maxCorrectionAttempts: number;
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

