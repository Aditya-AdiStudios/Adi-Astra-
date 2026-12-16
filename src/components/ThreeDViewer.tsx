import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import * as THREE from "three";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import {
  ContactShadows,
  Grid,
  OrbitControls,
  OrthographicCamera,
  PerspectiveCamera,
  TransformControls,
} from "@react-three/drei";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { OBJExporter } from "three/examples/jsm/exporters/OBJExporter.js";
import { STLExporter } from "three/examples/jsm/exporters/STLExporter.js";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import {
  AlertTriangle,
  Box,
  Boxes,
  ChevronDown,
  Crosshair,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileCode2,
  Grid3x3,
  Layers,
  Maximize2,
  Minimize2,
  Palette,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Sun,
  Upload,
} from "lucide-react";
import {
  type Gemini3DSpec,
  type ThreeDAssetFormats,
  type ThreeDFileFormat,
  type ThreeDJobProgress,
  type ThreeDQualityLevel,
  buildModelDownloadUrl,
  generateThreeDModelWithPolling,
  normalizeLegacyEngineSelection,
} from "../services/threeDGeneration";
import {
  type ExportSceneOptions,
  type LoadedThreeDAsset,
  type SceneHierarchyNode,
  type ThreeDMeshStats,
  type ThreeDRenderMode,
  applyRenderModeToObject,
  buildSceneHierarchyTree,
  detectThreeDFormat,
  disposeObject3D,
  exportSceneSubset,
  findObjectByUuid,
  isSoftwareGl,
  loadThreeDAssetFromUrl,
  recomputeMeshStats,
} from "../utils/threeDLoader";

export type ThreeDLightingPreset = "studio" | "warm" | "cool" | "dramatic";
export type StudioViewportTool = "select" | "move" | "rotate" | "scale" | "orbit";
export type CameraPresetView = "front" | "back" | "left" | "right" | "top" | "bottom" | "iso";
export type CameraProjectionMode = "perspective" | "orthographic";

interface LightingPresetConfig {
  label: string;
  keyColor: string;
  fillColor: string;
  rimColor: string;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  fillIntensity: number;
  rimIntensity: number;
  bgColor: string;
}

const LIGHTING_PRESETS: Record<ThreeDLightingPreset, LightingPresetConfig> = {
  studio: {
    label: "Studio",
    keyColor: "#ffffff",
    fillColor: "#bae6fd",
    rimColor: "#f8fafc",
    hemiSky: "#dbeafe",
    hemiGround: "#1e293b",
    hemiIntensity: 0.55,
    fillIntensity: 0.65,
    rimIntensity: 0.75,
    bgColor: "#0b111d",
  },
  warm: {
    label: "Warm",
    keyColor: "#fff3d6",
    fillColor: "#fed7aa",
    rimColor: "#fde68a",
    hemiSky: "#fef3c7",
    hemiGround: "#292524",
    hemiIntensity: 0.62,
    fillIntensity: 0.58,
    rimIntensity: 0.8,
    bgColor: "#111015",
  },
  cool: {
    label: "Cool",
    keyColor: "#e0f2fe",
    fillColor: "#7dd3fc",
    rimColor: "#93c5fd",
    hemiSky: "#bae6fd",
    hemiGround: "#0f172a",
    hemiIntensity: 0.58,
    fillIntensity: 0.72,
    rimIntensity: 0.85,
    bgColor: "#070d19",
  },
  dramatic: {
    label: "Dramatic",
    keyColor: "#ffffff",
    fillColor: "#38bdf8",
    rimColor: "#c084fc",
    hemiSky: "#64748b",
    hemiGround: "#090d16",
    hemiIntensity: 0.28,
    fillIntensity: 0.42,
    rimIntensity: 1.15,
    bgColor: "#05070e",
  },
};

export interface ViewerComponentInfo {
  uuid: string;
  name: string;
  triangleCount: number;
  materialName: string;
  colorHex: string;
  roughness: number;
  metalness: number;
  emissiveIntensity: number;
}

export interface SelectedObjectDetails {
  uuid: string;
  name: string;
  parentName: string;
  type: "Mesh" | "Group" | "Object3D";
  visible: boolean;
  locked: boolean;
  vertexCount: number;
  triangleCount: number;
  boundsSize: [number, number, number];
  position: [number, number, number];
  rotationDeg: [number, number, number];
  scale: [number, number, number];
  materialName: string;
  colorHex: string;
  roughness: number;
  metalness: number;
  opacity: number;
  emissiveIntensity: number;
}

export interface MaterialUpdatePayload {
  colorHex?: string;
  roughness?: number;
  metalness?: number;
  opacity?: number;
  emissiveIntensity?: number;
  materialName?: string;
  textures?: {
    baseColorDataUri?: string;
    normalDataUri?: string;
    metallicRoughnessDataUri?: string;
    repeatX?: number;
    repeatY?: number;
  };
}

export interface ThreeDViewerHandle {
  setObjectTransform: (
    uuid: string,
    position: [number, number, number],
    rotationDeg: [number, number, number],
    scale: [number, number, number]
  ) => void;
  setObjectVisible: (uuid: string, visible: boolean) => void;
  setObjectLocked: (uuid: string, locked: boolean) => void;
  renameObject: (uuid: string, name: string) => void;
  duplicateObject: (uuid: string) => string | null;
  deleteObject: (uuid: string) => void;
  updateObjectMaterial: (uuid: string | null, patch: MaterialUpdatePayload) => void;
  focusSelected: () => void;
  resetCamera: () => void;
  exportGlbBuffer: (options?: Partial<ExportSceneOptions>) => Promise<ArrayBuffer | null>;
  exportWithOptions: (
    options: ExportSceneOptions,
    format: "glb" | "gltf" | "obj" | "stl"
  ) => Promise<{ blob: Blob; buffer?: ArrayBuffer; fileExtension: "glb" | "gltf" | "obj" | "stl" } | null>;
  captureThumbnailDataUrl: () => string | null;
  getSelectedObjectDetails: (uuid?: string | null) => SelectedObjectDetails | null;
}

export interface ThreeDViewerProps {
  scene?: any;
  prompt?: string;
  modelType?: string;
  engine?: string;
  allowFallback?: boolean;
  modelUrl?: string | null;
  downloadUrl?: string | null;
  fileFormat?: ThreeDFileFormat;
  availableFormats?: ThreeDAssetFormats;
  blenderScript?: string;
  quality?: ThreeDQualityLevel;
  referenceImageData?: string;
  externalProgress?: ThreeDJobProgress | null;
  isGeneratingExternal?: boolean;
  externalError?: string | null;
  progressiveJobKey?: string | null;
  onRegenerate?: () => void;
  onModelGenerated?: (result: ThreeDJobProgress) => void;
  onOpenStudio?: (ctx: {
    prompt?: string;
    modelUrl?: string | null;
    format?: ThreeDFileFormat;
    geminiSpec?: Gemini3DSpec | null;
  }) => void;
  heightClass?: string;
  allowLocalImport?: boolean;

  // Extended Studio props (optional — inline MessageBubble viewer omits these)
  studioMode?: boolean;
  themeMode?: "dark" | "light";
  activeTool?: StudioViewportTool;
  renderMode?: ThreeDRenderMode;
  onRenderModeChange?: (mode: ThreeDRenderMode) => void;
  cameraProjection?: CameraProjectionMode;
  cameraViewPreset?: { view: CameraPresetView; nonce: number } | null;
  showGrid?: boolean;
  showGroundPlane?: boolean;
  showAxes?: boolean;
  autoRotate?: boolean;
  envIntensity?: number;
  shadowIntensity?: number;
  bgColorOverride?: string | null;
  selectedUuid?: string | null;
  onSelectUuid?: (uuid: string | null) => void;
  isolateSelected?: boolean;
  onAssetLoaded?: (stats: ThreeDMeshStats, hierarchy: SceneHierarchyNode[]) => void;
  onHierarchyChange?: (hierarchy: SceneHierarchyNode[], stats: ThreeDMeshStats | null) => void;
  onSelectionDetailsChange?: (details: SelectedObjectDetails | null) => void;
  onSceneMutated?: (description: string) => void;
}

function StudioEnvironmentRig({
  envIntensity,
  exposure,
}: {
  envIntensity: number;
  exposure: number;
}) {
  const { gl, scene } = useThree();
  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    pmrem.compileEquirectangularShader();
    const envScene = new RoomEnvironment();
    const target = pmrem.fromScene(envScene, 0.04);
    const prevEnv = scene.environment;
    scene.environment = target.texture;
    return () => {
      scene.environment = prevEnv;
      target.dispose();
      envScene.dispose();
      pmrem.dispose();
    };
  }, [gl, scene]);

  useEffect(() => {
    (scene as THREE.Scene & { environmentIntensity?: number }).environmentIntensity = envIntensity;
  }, [scene, envIntensity]);

  useEffect(() => {
    gl.toneMappingExposure = exposure;
  }, [gl, exposure]);

  return null;
}

interface AssetStageProps {
  asset: LoadedThreeDAsset;
  progressiveJobKey?: string | null;
  studioMode: boolean;
  activeTool: StudioViewportTool;
  renderMode: ThreeDRenderMode;
  cameraProjection: CameraProjectionMode;
  cameraViewPreset: { view: CameraPresetView; nonce: number } | null;
  autoRotate: boolean;
  showAxes: boolean;
  resetNonce: number;
  focusNonce: number;
  selectedUuid: string | null;
  isolateSelected: boolean;
  softwareGl: boolean;
  onSelectMesh: (uuid: string | null) => void;
  onTransformChange: () => void;
  onTransformCommit: () => void;
}

function AssetStage({
  asset,
  progressiveJobKey,
  studioMode,
  activeTool,
  renderMode,
  cameraProjection,
  cameraViewPreset,
  autoRotate,
  showAxes,
  resetNonce,
  focusNonce,
  selectedUuid,
  isolateSelected,
  softwareGl,
  onSelectMesh,
  onTransformChange,
  onTransformCommit,
}: AssetStageProps) {
  const { camera } = useThree();
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const rotGroupRef = useRef<THREE.Group | null>(null);
  const [gizmoDragging, setGizmoDragging] = useState(false);
  const lastFramedKeyRef = useRef<string | null>(null);
  const lastResetNonceRef = useRef<number>(resetNonce);
  const lastProjectionRef = useRef<CameraProjectionMode>(cameraProjection);

  const axesHelper = useMemo(() => {
    const helper = new THREE.AxesHelper(1.85);
    helper.userData.__isHelper = true;
    return helper;
  }, []);

  useEffect(() => {
    return () => {
      axesHelper.dispose();
    };
  }, [axesHelper]);

  useEffect(() => {
    applyRenderModeToObject(asset.root, renderMode);
  }, [asset, renderMode]);

  // Isolation visibility override (respecting user-hidden nodes via userData.__userHidden)
  useEffect(() => {
    asset.root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        if (isolateSelected && selectedUuid) {
          mesh.visible = mesh.uuid === selectedUuid && !mesh.userData.__userHidden;
        } else {
          mesh.visible = !mesh.userData.__userHidden;
        }
      }
    });
  }, [asset, selectedUuid, isolateSelected]);

  const applyCameraPose = useCallback(
    (pos: THREE.Vector3, target: THREE.Vector3, distForOrtho: number) => {
      camera.position.copy(pos);
      camera.lookAt(target);
      if ((camera as THREE.OrthographicCamera).isOrthographicCamera) {
        const ortho = camera as THREE.OrthographicCamera;
        ortho.zoom = Math.max(45, Math.min(260, 340 / Math.max(1.1, distForOrtho)));
      }
      camera.updateProjectionMatrix();
      if (controlsRef.current) {
        controlsRef.current.target.copy(target);
        controlsRef.current.update();
      }
    },
    [camera]
  );

  // Initial framing & Reset camera (preserves camera pose across progressive stage swaps for the same job)
  useEffect(() => {
    const framingKey = progressiveJobKey ? `job:${progressiveJobKey}` : `asset:${asset.root.uuid}`;
    const jobChanged = lastFramedKeyRef.current !== framingKey;
    const resetTriggered = lastResetNonceRef.current !== resetNonce;
    const projectionChanged = lastProjectionRef.current !== cameraProjection;

    if (!jobChanged && !resetTriggered && !projectionChanged) {
      return;
    }

    lastFramedKeyRef.current = framingKey;
    lastResetNonceRef.current = resetNonce;
    lastProjectionRef.current = cameraProjection;

    const dist = asset.stats.cameraDistance;
    const targetY = asset.stats.centerY;
    applyCameraPose(
      new THREE.Vector3(dist * 0.78, targetY + dist * 0.42, dist * 0.85),
      new THREE.Vector3(0, targetY, 0),
      dist
    );
    if (rotGroupRef.current) {
      rotGroupRef.current.rotation.set(0, 0, 0);
    }
  }, [asset, progressiveJobKey, resetNonce, cameraProjection, applyCameraPose]);

  // Standard Orthogonal / Isometric camera views
  useEffect(() => {
    if (!cameraViewPreset) return;
    const dist = asset.stats.cameraDistance;
    const targetY = asset.stats.centerY;
    const target = new THREE.Vector3(0, targetY, 0);
    let pos = new THREE.Vector3(dist * 0.78, targetY + dist * 0.42, dist * 0.85);
    switch (cameraViewPreset.view) {
      case "front":
        pos = new THREE.Vector3(0, targetY, dist);
        break;
      case "back":
        pos = new THREE.Vector3(0, targetY, -dist);
        break;
      case "right":
        pos = new THREE.Vector3(dist, targetY, 0);
        break;
      case "left":
        pos = new THREE.Vector3(-dist, targetY, 0);
        break;
      case "top":
        pos = new THREE.Vector3(0, targetY + dist, 0.002);
        break;
      case "bottom":
        pos = new THREE.Vector3(0, targetY - dist, 0.002);
        break;
      case "iso":
      default:
        pos = new THREE.Vector3(dist * 0.78, targetY + dist * 0.42, dist * 0.85);
        break;
    }
    applyCameraPose(pos, target, dist);
  }, [cameraViewPreset, asset, applyCameraPose]);

  // Focus camera tightly on selected object
  useEffect(() => {
    if (!focusNonce || !selectedUuid) return;
    const targetObj = findObjectByUuid(asset.root, selectedUuid);
    if (!targetObj) return;
    asset.root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(targetObj);
    if (box.isEmpty()) return;
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);
    const dist = Math.max(0.9, size.length() * 1.95);
    applyCameraPose(
      new THREE.Vector3(center.x + dist * 0.68, center.y + dist * 0.42, center.z + dist * 0.75),
      center,
      dist
    );
  }, [focusNonce, selectedUuid, asset, applyCameraPose]);

  useFrame((_, delta) => {
    if (autoRotate && !gizmoDragging && rotGroupRef.current) {
      rotGroupRef.current.rotation.y += Math.min(delta, 0.05) * 0.45;
    }
  });

  const selectedObject = useMemo(() => {
    if (!studioMode || !selectedUuid) return null;
    const obj = findObjectByUuid(asset.root, selectedUuid);
    if (!obj || obj.userData?.__locked) return null;
    return obj;
  }, [studioMode, asset, selectedUuid]);

  const gizmoMode: "translate" | "rotate" | "scale" | null =
    activeTool === "move"
      ? "translate"
      : activeTool === "rotate"
      ? "rotate"
      : activeTool === "scale"
      ? "scale"
      : null;

  return (
    <>
      <group ref={rotGroupRef}>
        <primitive
          object={asset.root}
          onClick={(e: any) => {
            if (e.delta !== undefined && e.delta > 5) return;
            e.stopPropagation();
            if (e.object && (e.object as THREE.Mesh).isMesh) {
              onSelectMesh(e.object.uuid);
            }
          }}
        />
        {showAxes && <primitive object={axesHelper} />}
      </group>

      {studioMode && selectedObject && gizmoMode && (
        <TransformControls
          object={selectedObject}
          mode={gizmoMode}
          size={0.75}
          onMouseDown={() => setGizmoDragging(true)}
          onMouseUp={() => {
            setGizmoDragging(false);
            onTransformCommit();
          }}
          onObjectChange={() => {
            onTransformChange();
          }}
        />
      )}

      <OrbitControls
        ref={controlsRef}
        makeDefault
        enabled={!gizmoDragging}
        enableDamping={!softwareGl}
        dampingFactor={0.07}
        enablePan
        enableZoom
        minDistance={0.35}
        maxDistance={32}
        maxPolarAngle={Math.PI * 0.94}
      />
    </>
  );
}

function getStandardMaterialFromMesh(mesh: THREE.Mesh): THREE.MeshStandardMaterial | null {
  const orig = mesh.userData?.__originalMaterial || mesh.material;
  const mat = Array.isArray(orig) ? orig[0] : orig;
  if (mat && (mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
    return mat as THREE.MeshStandardMaterial;
  }
  return null;
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function buildObjectDetails(root: THREE.Object3D, uuid: string | null | undefined): SelectedObjectDetails | null {
  const obj = findObjectByUuid(root, uuid);
  if (!obj) return null;

  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  const size = new THREE.Vector3();
  if (!box.isEmpty()) box.getSize(size);

  let vertexCount = 0;
  let triangleCount = 0;
  let firstMesh: THREE.Mesh | null = null;
  obj.traverse((child) => {
    if (!(child as THREE.Mesh).isMesh) return;
    const mesh = child as THREE.Mesh;
    if (!firstMesh) firstMesh = mesh;
    const pos = mesh.geometry?.attributes?.position;
    if (pos) vertexCount += pos.count;
    if (mesh.geometry?.index) {
      triangleCount += Math.floor(mesh.geometry.index.count / 3);
    } else if (pos) {
      triangleCount += Math.floor(pos.count / 3);
    }
  });

  const stdMat = firstMesh ? getStandardMaterialFromMesh(firstMesh) : null;
  const isMesh = Boolean((obj as THREE.Mesh).isMesh);
  const isGroup = Boolean((obj as THREE.Group).isGroup);

  return {
    uuid: obj.uuid,
    name: (obj.name || (isMesh ? "Mesh" : isGroup ? "Group" : "Object3D")).trim(),
    parentName: obj.parent?.name || "Scene Root",
    type: isMesh ? "Mesh" : isGroup ? "Group" : "Object3D",
    visible: obj.visible && !obj.userData?.__userHidden,
    locked: Boolean(obj.userData?.__locked),
    vertexCount,
    triangleCount,
    boundsSize: [
      Number(size.x.toFixed(3)),
      Number(size.y.toFixed(3)),
      Number(size.z.toFixed(3)),
    ],
    position: [
      Number(obj.position.x.toFixed(3)),
      Number(obj.position.y.toFixed(3)),
      Number(obj.position.z.toFixed(3)),
    ],
    rotationDeg: [
      Number(THREE.MathUtils.radToDeg(obj.rotation.x).toFixed(1)),
      Number(THREE.MathUtils.radToDeg(obj.rotation.y).toFixed(1)),
      Number(THREE.MathUtils.radToDeg(obj.rotation.z).toFixed(1)),
    ],
    scale: [
      Number(obj.scale.x.toFixed(3)),
      Number(obj.scale.y.toFixed(3)),
      Number(obj.scale.z.toFixed(3)),
    ],
    materialName: stdMat?.name || "PBRMaterial",
    colorHex: stdMat ? `#${stdMat.color.getHexString()}` : "#94a3b8",
    roughness: stdMat?.roughness ?? 0.45,
    metalness: stdMat?.metalness ?? 0.25,
    opacity: stdMat?.opacity ?? 1,
    emissiveIntensity: stdMat?.emissiveIntensity ?? 0,
  };
}

export const ThreeDViewer = forwardRef<ThreeDViewerHandle, ThreeDViewerProps>(function ThreeDViewer(
  {
    prompt,
    engine = "auto",
    modelUrl: externalModelUrl,
    downloadUrl: externalDownloadUrl,
    fileFormat: externalFileFormat,
    availableFormats: externalAvailableFormats,
    blenderScript: externalBlenderScript,
    quality = "high",
    referenceImageData,
    externalProgress,
    isGeneratingExternal,
    externalError,
    progressiveJobKey = null,
    onRegenerate,
    onModelGenerated,
    onOpenStudio,
    heightClass = "h-[440px]",
    allowLocalImport = true,
    studioMode = false,
    themeMode = "dark",
    activeTool = "select",
    renderMode: controlledRenderMode,
    onRenderModeChange,
    cameraProjection = "perspective",
    cameraViewPreset = null,
    showGrid: controlledShowGrid,
    showGroundPlane = false,
    showAxes = false,
    autoRotate: controlledAutoRotate,
    envIntensity: controlledEnvIntensity,
    shadowIntensity: controlledShadowIntensity,
    bgColorOverride = null,
    selectedUuid: controlledSelectedUuid,
    onSelectUuid,
    isolateSelected: controlledIsolateSelected,
    onAssetLoaded,
    onHierarchyChange,
    onSelectionDetailsChange,
    onSceneMutated,
  },
  ref
) {
  const softwareGl = useMemo(() => isSoftwareGl(), []);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasDomRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const localBlobUrlRef = useRef<string | null>(null);
  const textureLoaderRef = useRef<THREE.TextureLoader | null>(null);

  // Internal auto-generation state (used when rendered inline in MessageBubble)
  const [internalModelUrl, setInternalModelUrl] = useState<string | null>(null);
  const [internalDownloadUrl, setInternalDownloadUrl] = useState<string | null>(null);
  const [internalFormat, setInternalFormat] = useState<ThreeDFileFormat>("glb");
  const [internalProgress, setInternalProgress] = useState<ThreeDJobProgress | null>(null);
  const [internalGenerating, setInternalGenerating] = useState(false);
  const [internalError, setInternalError] = useState<string | null>(null);

  // Local file preview override
  const [localPreview, setLocalPreview] = useState<{
    url: string;
    format: ThreeDFileFormat;
    fileName: string;
  } | null>(null);

  // Loaded Three.js asset state
  const [loadedAsset, setLoadedAsset] = useState<LoadedThreeDAsset | null>(null);
  const [meshStats, setMeshStats] = useState<ThreeDMeshStats | null>(null);
  const [meshLoading, setMeshLoading] = useState(false);
  const [meshLoadError, setMeshLoadError] = useState<string | null>(null);
  const [contextLost, setContextLost] = useState(false);

  const onAssetLoadedRef = useRef(onAssetLoaded);
  const onHierarchyChangeRef = useRef(onHierarchyChange);
  const onSelectionDetailsChangeRef = useRef(onSelectionDetailsChange);
  const onSelectUuidRef = useRef(onSelectUuid);
  const onModelGeneratedRef = useRef(onModelGenerated);
  const onSceneMutatedRef = useRef(onSceneMutated);
  const onRenderModeChangeRef = useRef(onRenderModeChange);
  const isSelectionControlledRef = useRef(controlledSelectedUuid !== undefined);

  useEffect(() => {
    onAssetLoadedRef.current = onAssetLoaded;
    onHierarchyChangeRef.current = onHierarchyChange;
    onSelectionDetailsChangeRef.current = onSelectionDetailsChange;
    onSelectUuidRef.current = onSelectUuid;
    onModelGeneratedRef.current = onModelGenerated;
    onSceneMutatedRef.current = onSceneMutated;
    onRenderModeChangeRef.current = onRenderModeChange;
    isSelectionControlledRef.current = controlledSelectedUuid !== undefined;
  });

  // Viewer toolbar controls (supporting controlled Studio props OR internal inline defaults)
  const [internalRenderMode, setInternalRenderMode] = useState<ThreeDRenderMode>("material");
  const renderMode = controlledRenderMode ?? internalRenderMode;
  const setRenderMode = useCallback((m: ThreeDRenderMode) => {
    setInternalRenderMode(m);
    onRenderModeChangeRef.current?.(m);
  }, []);

  const [internalShowGrid, setInternalShowGrid] = useState(true);
  const showGrid = controlledShowGrid ?? internalShowGrid;

  const [internalAutoRotate, setInternalAutoRotate] = useState(!softwareGl && !studioMode);
  const autoRotate = controlledAutoRotate ?? internalAutoRotate;

  const [resetNonce, setResetNonce] = useState(0);
  const [focusNonce, setFocusNonce] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Selection state (controlled in Studio or uncontrolled inline)
  const [internalSelectedUuid, setInternalSelectedUuid] = useState<string | null>(null);
  const selectedComponentUuid =
    controlledSelectedUuid !== undefined ? controlledSelectedUuid : internalSelectedUuid;

  const setSelectedUuid = useCallback((uuid: string | null) => {
    if (!isSelectionControlledRef.current) {
      setInternalSelectedUuid(uuid);
    }
    onSelectUuidRef.current?.(uuid);
  }, []);

  const [internalIsolateSelected, setInternalIsolateSelected] = useState(false);
  const isolateSelected = controlledIsolateSelected ?? internalIsolateSelected;

  // Component selection + material editor + lighting drawers (used in inline chat mode)
  const [activeDrawer, setActiveDrawer] = useState<"none" | "lighting" | "components" | "material">("none");
  const [componentList, setComponentList] = useState<ViewerComponentInfo[]>([]);
  const [hasMaterialEdits, setHasMaterialEdits] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);

  // Live Material Editor control state (inline mode)
  const [matColor, setMatColor] = useState("#94a3b8");
  const [matRoughness, setMatRoughness] = useState(0.42);
  const [matMetalness, setMatMetalness] = useState(0.35);
  const [matEmissive, setMatEmissive] = useState(0);

  // Interactive lighting controls
  const [lightingPreset, setLightingPreset] = useState<ThreeDLightingPreset>("studio");
  const [keyIntensity, setKeyIntensity] = useState(1.65);
  const [internalEnvIntensity, setInternalEnvIntensity] = useState(1.0);
  const envIntensity = controlledEnvIntensity ?? internalEnvIntensity;
  const shadowIntensity = controlledShadowIntensity ?? 0.48;
  const [lightAzimuth, setLightAzimuth] = useState(45);
  const [exposure, setExposure] = useState(1.05);

  const isControlledExternally =
    externalModelUrl !== undefined || isGeneratingExternal !== undefined || externalError !== undefined;

  const activeModelUrl = localPreview?.url ?? (isControlledExternally ? externalModelUrl || null : internalModelUrl);
  const activeDownloadUrl =
    localPreview?.url ??
    (isControlledExternally ? externalDownloadUrl || externalModelUrl || null : internalDownloadUrl || internalModelUrl);
  const activeFormat =
    localPreview?.format ??
    (isControlledExternally
      ? externalFileFormat || (activeModelUrl ? detectThreeDFormat(activeModelUrl) : "glb")
      : internalFormat);

  const activeGenerating = Boolean(isControlledExternally ? isGeneratingExternal : internalGenerating);
  const activeProgress = isControlledExternally ? externalProgress : internalProgress;
  const activeError = externalError || internalError || meshLoadError;
  const activeBlenderScript = externalBlenderScript || activeProgress?.blenderScript;
  const activeFormats = externalAvailableFormats || activeProgress?.modelRecord?.availableFormats;

  const activeLightConfig = LIGHTING_PRESETS[lightingPreset];
  const resolvedBgColor =
    bgColorOverride || (themeMode === "light" ? "#e9eff6" : activeLightConfig.bgColor);

  const keyLightPosition = useMemo<[number, number, number]>(() => {
    const rad = (lightAzimuth * Math.PI) / 180;
    return [Math.sin(rad) * 8.5, 9, Math.cos(rad) * 8.5];
  }, [lightAzimuth]);

  const handleResetLighting = () => {
    setLightingPreset("studio");
    setKeyIntensity(1.65);
    setInternalEnvIntensity(1.0);
    setLightAzimuth(45);
    setExposure(1.05);
  };

  // Emit updated hierarchy + selection details cleanly
  const syncHierarchyAndSelection = useCallback(
    (asset: LoadedThreeDAsset, activeSelUuid?: string | null) => {
      const hierarchy = buildSceneHierarchyTree(asset.root);
      const nextStats = recomputeMeshStats(asset.root);
      setMeshStats(nextStats);
      onHierarchyChangeRef.current?.(hierarchy, nextStats);
      const targetUuid = activeSelUuid !== undefined ? activeSelUuid : selectedComponentUuid;
      onSelectionDetailsChangeRef.current?.(buildObjectDetails(asset.root, targetUuid));
    },
    [selectedComponentUuid]
  );

  // Extract component list and store original PBR snapshots whenever a model loads
  const extractComponents = useCallback((asset: LoadedThreeDAsset) => {
    const list: ViewerComponentInfo[] = [];
    let idx = 1;
    asset.root.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      const pos = mesh.geometry?.attributes?.position;
      const triCount = mesh.geometry?.index
        ? Math.floor(mesh.geometry.index.count / 3)
        : pos
        ? Math.floor(pos.count / 3)
        : 0;

      const origMat = getStandardMaterialFromMesh(mesh);
      if (origMat && !mesh.userData.__clonedForEdit) {
        const cloned = origMat.clone();
        mesh.userData.__originalMaterial = cloned;
        mesh.material = cloned;
        mesh.userData.__clonedForEdit = true;
        mesh.userData.__initialPbrProps = {
          colorHex: `#${cloned.color.getHexString()}`,
          roughness: typeof cloned.roughness === "number" ? cloned.roughness : 0.45,
          metalness: typeof cloned.metalness === "number" ? cloned.metalness : 0.25,
          emissiveHex: `#${cloned.emissive.getHexString()}`,
          emissiveIntensity: typeof cloned.emissiveIntensity === "number" ? cloned.emissiveIntensity : 0,
        };
      }

      const stdMat = getStandardMaterialFromMesh(mesh);
      list.push({
        uuid: mesh.uuid,
        name: (mesh.name || `Component ${idx}`).trim(),
        triangleCount: triCount,
        materialName: stdMat?.name || "PBRMaterial",
        colorHex: stdMat ? `#${stdMat.color.getHexString()}` : "#94a3b8",
        roughness: stdMat?.roughness ?? 0.45,
        metalness: stdMat?.metalness ?? 0.25,
        emissiveIntensity: stdMat?.emissiveIntensity ?? 0,
      });
      idx += 1;
    });
    setComponentList(list);
    setSelectedUuid(null);
    setInternalIsolateSelected(false);
    setHasMaterialEdits(false);
    if (list[0]) {
      setMatColor(list[0].colorHex);
      setMatRoughness(list[0].roughness);
      setMatMetalness(list[0].metalness);
      setMatEmissive(list[0].emissiveIntensity);
    }
  }, [setSelectedUuid]);

  // Sync Selection Details when selectedComponentUuid changes
  const hadSelectionAssetRef = useRef(false);
  useEffect(() => {
    if (!loadedAsset) {
      if (hadSelectionAssetRef.current) {
        hadSelectionAssetRef.current = false;
        onSelectionDetailsChangeRef.current?.(null);
      }
      return;
    }
    hadSelectionAssetRef.current = true;
    onSelectionDetailsChangeRef.current?.(buildObjectDetails(loadedAsset.root, selectedComponentUuid));
  }, [loadedAsset, selectedComponentUuid]);

  // Sync inline Material Editor sliders when user selects a component
  useEffect(() => {
    if (!loadedAsset) return;
    if (!selectedComponentUuid) {
      const first = componentList[0];
      if (first) {
        setMatColor(first.colorHex);
        setMatRoughness(first.roughness);
        setMatMetalness(first.metalness);
        setMatEmissive(first.emissiveIntensity);
      }
      return;
    }
    const target = componentList.find((c) => c.uuid === selectedComponentUuid);
    if (target) {
      setMatColor(target.colorHex);
      setMatRoughness(target.roughness);
      setMatMetalness(target.metalness);
      setMatEmissive(target.emissiveIntensity);
    }
  }, [selectedComponentUuid, componentList, loadedAsset]);

  const applyMaterialToScope = useCallback(
    (targetUuid: string | null, patch: MaterialUpdatePayload) => {
      if (!loadedAsset) return;
      const scopeRoot = targetUuid ? findObjectByUuid(loadedAsset.root, targetUuid) : loadedAsset.root;
      if (!scopeRoot) return;

      if (!textureLoaderRef.current) {
        textureLoaderRef.current = new THREE.TextureLoader();
      }
      const loader = textureLoaderRef.current;

      const applyTex = (
        mat: THREE.MeshStandardMaterial,
        slot: "map" | "normalMap" | "roughnessMap" | "metalnessMap",
        dataUri?: string,
        isSrgb?: boolean,
        repeatX = 1,
        repeatY = 1
      ) => {
        if (!dataUri) return;
        const tex = loader.load(dataUri);
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(repeatX, repeatY);
        if (isSrgb) tex.colorSpace = THREE.SRGBColorSpace;
        const old = (mat as any)[slot];
        if (old && old.userData?.__customStudioTex && typeof old.dispose === "function") {
          old.dispose();
        }
        tex.userData.__customStudioTex = true;
        (mat as any)[slot] = tex;
      };

      scopeRoot.traverse((obj) => {
        if (!(obj as THREE.Mesh).isMesh) return;
        const mesh = obj as THREE.Mesh;
        const mat = getStandardMaterialFromMesh(mesh);
        if (!mat) return;
        if (patch.colorHex !== undefined) mat.color.set(patch.colorHex);
        if (patch.roughness !== undefined) mat.roughness = patch.roughness;
        if (patch.metalness !== undefined) mat.metalness = patch.metalness;
        if (patch.opacity !== undefined) {
          mat.opacity = patch.opacity;
          mat.transparent = patch.opacity < 0.99;
          mat.depthWrite = patch.opacity >= 0.99;
        }
        if (patch.emissiveIntensity !== undefined) {
          const baseColor = patch.colorHex ? new THREE.Color(patch.colorHex) : mat.color;
          mat.emissive.copy(baseColor);
          mat.emissiveIntensity = patch.emissiveIntensity;
        }
        if (patch.materialName !== undefined) {
          mat.name = patch.materialName;
        }
        if (patch.textures) {
          const rx = patch.textures.repeatX ?? 1;
          const ry = patch.textures.repeatY ?? 1;
          applyTex(mat, "map", patch.textures.baseColorDataUri, true, rx, ry);
          applyTex(mat, "normalMap", patch.textures.normalDataUri, false, rx, ry);
          applyTex(mat, "roughnessMap", patch.textures.metallicRoughnessDataUri, false, rx, ry);
          applyTex(mat, "metalnessMap", patch.textures.metallicRoughnessDataUri, false, rx, ry);
        }
        mat.needsUpdate = true;
      });

      setHasMaterialEdits(true);
      syncHierarchyAndSelection(loadedAsset, selectedComponentUuid);
      onSceneMutatedRef.current?.("Material updated");
    },
    [loadedAsset, selectedComponentUuid, syncHierarchyAndSelection]
  );

  const applyMaterialUpdate = useCallback(
    (patch: Partial<{ colorHex: string; roughness: number; metalness: number; emissiveIntensity: number }>) => {
      if (!loadedAsset) return;
      const nextColor = patch.colorHex ?? matColor;
      const nextRough = patch.roughness ?? matRoughness;
      const nextMetal = patch.metalness ?? matMetalness;
      const nextEmissive = patch.emissiveIntensity ?? matEmissive;

      if (patch.colorHex !== undefined) setMatColor(nextColor);
      if (patch.roughness !== undefined) setMatRoughness(nextRough);
      if (patch.metalness !== undefined) setMatMetalness(nextMetal);
      if (patch.emissiveIntensity !== undefined) setMatEmissive(nextEmissive);

      applyMaterialToScope(selectedComponentUuid, patch);

      setComponentList((prev) =>
        prev.map((c) =>
          !selectedComponentUuid || c.uuid === selectedComponentUuid
            ? {
                ...c,
                colorHex: nextColor,
                roughness: nextRough,
                metalness: nextMetal,
                emissiveIntensity: nextEmissive,
              }
            : c
        )
      );
    },
    [loadedAsset, selectedComponentUuid, matColor, matRoughness, matMetalness, matEmissive, applyMaterialToScope]
  );

  const handleResetMaterials = () => {
    if (!loadedAsset) return;
    loadedAsset.root.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      if (selectedComponentUuid && mesh.uuid !== selectedComponentUuid) return;
      const mat = getStandardMaterialFromMesh(mesh);
      const init = mesh.userData?.__initialPbrProps;
      if (!mat || !init) return;
      mat.color.set(init.colorHex);
      mat.roughness = init.roughness;
      mat.metalness = init.metalness;
      mat.emissive.set(init.emissiveHex);
      mat.emissiveIntensity = init.emissiveIntensity;
      mat.opacity = 1;
      mat.transparent = false;
      mat.depthWrite = true;
      mat.needsUpdate = true;
    });
    setHasMaterialEdits(false);
    extractComponents(loadedAsset);
    syncHierarchyAndSelection(loadedAsset, selectedComponentUuid);
  };

  // Expose Imperative Handle for Studio Hierarchy, Inspector, Save, and Export Studio
  useImperativeHandle(
    ref,
    () => ({
      setObjectTransform: (uuid, position, rotationDeg, scale) => {
        if (!loadedAsset) return;
        const obj = findObjectByUuid(loadedAsset.root, uuid);
        if (!obj || obj.userData?.__locked) return;
        obj.position.set(position[0], position[1], position[2]);
        obj.rotation.set(
          THREE.MathUtils.degToRad(rotationDeg[0]),
          THREE.MathUtils.degToRad(rotationDeg[1]),
          THREE.MathUtils.degToRad(rotationDeg[2])
        );
        obj.scale.set(
          Math.max(0.01, scale[0]),
          Math.max(0.01, scale[1]),
          Math.max(0.01, scale[2])
        );
        obj.updateMatrixWorld(true);
        syncHierarchyAndSelection(loadedAsset, uuid);
        onSceneMutatedRef.current?.(`Transformed ${obj.name || "component"}`);
      },
      setObjectVisible: (uuid, visible) => {
        if (!loadedAsset) return;
        const obj = findObjectByUuid(loadedAsset.root, uuid);
        if (!obj) return;
        obj.traverse((child) => {
          child.visible = visible;
          child.userData.__userHidden = !visible;
        });
        syncHierarchyAndSelection(loadedAsset, selectedComponentUuid);
        onSceneMutatedRef.current?.(`${visible ? "Shown" : "Hidden"} ${obj.name || "component"}`);
      },
      setObjectLocked: (uuid, locked) => {
        if (!loadedAsset) return;
        const obj = findObjectByUuid(loadedAsset.root, uuid);
        if (!obj) return;
        obj.userData.__locked = locked;
        syncHierarchyAndSelection(loadedAsset, selectedComponentUuid);
      },
      renameObject: (uuid, name) => {
        if (!loadedAsset) return;
        const obj = findObjectByUuid(loadedAsset.root, uuid);
        if (!obj) return;
        obj.name = name.trim() || obj.name;
        syncHierarchyAndSelection(loadedAsset, selectedComponentUuid);
        onSceneMutatedRef.current?.(`Renamed to ${obj.name}`);
      },
      duplicateObject: (uuid) => {
        if (!loadedAsset) return null;
        const obj = findObjectByUuid(loadedAsset.root, uuid);
        if (!obj || !obj.parent) return null;
        const clone = obj.clone(true);
        clone.name = `${obj.name || "Part"}_Copy`;
        clone.position.x += 0.22;
        // Clone materials & geometries safely so edits stay independent
        clone.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            const m = child as THREE.Mesh;
            if (m.geometry) m.geometry = m.geometry.clone();
            const origMat = getStandardMaterialFromMesh(m);
            if (origMat) {
              const matClone = origMat.clone();
              m.userData.__originalMaterial = matClone;
              m.material = matClone;
              m.userData.__clonedForEdit = true;
            }
          }
        });
        obj.parent.add(clone);
        applyRenderModeToObject(loadedAsset.root, renderMode);
        setSelectedUuid(clone.uuid);
        syncHierarchyAndSelection(loadedAsset, clone.uuid);
        onSceneMutatedRef.current?.(`Duplicated ${obj.name || "component"}`);
        return clone.uuid;
      },
      deleteObject: (uuid) => {
        if (!loadedAsset) return;
        const obj = findObjectByUuid(loadedAsset.root, uuid);
        if (!obj || !obj.parent) return;
        const name = obj.name || "component";
        obj.parent.remove(obj);
        disposeObject3D(obj);
        const nextSel = selectedComponentUuid === uuid ? null : selectedComponentUuid;
        if (selectedComponentUuid === uuid) setSelectedUuid(null);
        syncHierarchyAndSelection(loadedAsset, nextSel);
        onSceneMutatedRef.current?.(`Deleted ${name}`);
      },
      updateObjectMaterial: (uuid, patch) => {
        applyMaterialToScope(uuid, patch);
      },
      focusSelected: () => {
        setFocusNonce((n) => n + 1);
      },
      resetCamera: () => {
        setInternalIsolateSelected(false);
        setResetNonce((n) => n + 1);
      },
      exportGlbBuffer: async (options) => {
        if (!loadedAsset) return null;
        const res = await exportSceneSubset(
          loadedAsset.root,
          {
            selectedUuid: options?.selectedUuid ?? selectedComponentUuid,
            scope: options?.scope ?? "scene",
            includeMaterials: options?.includeMaterials ?? true,
            includeTextures: options?.includeTextures ?? true,
            applyTransforms: options?.applyTransforms ?? false,
            metadata: options?.metadata,
          },
          "glb"
        );
        return res.buffer || null;
      },
      exportWithOptions: async (options, format) => {
        if (!loadedAsset) return null;
        return await exportSceneSubset(loadedAsset.root, options, format);
      },
      captureThumbnailDataUrl: () => {
        try {
          const canvas = canvasDomRef.current;
          if (!canvas) return null;
          return canvas.toDataURL("image/png");
        } catch {
          return null;
        }
      },
      getSelectedObjectDetails: (uuid) => {
        if (!loadedAsset) return null;
        return buildObjectDetails(
          loadedAsset.root,
          uuid !== undefined ? uuid : selectedComponentUuid
        );
      },
    }),
    [
      loadedAsset,
      renderMode,
      selectedComponentUuid,
      setSelectedUuid,
      syncHierarchyAndSelection,
      applyMaterialToScope,
    ]
  );

  const runInternalGeneration = useCallback(async () => {
    const cleanPrompt = String(prompt || "").trim();
    if (!cleanPrompt && !referenceImageData) return;

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setLocalPreview(null);
    setInternalGenerating(true);
    setInternalError(null);
    setMeshLoadError(null);
    setInternalProgress({
      engineId: "adi-astra-3d-ultra",
      jobId: "",
      jobToken: "",
      status: "analyzing",
      progress: 10,
      statusMessage: "Analyzing 3D request with Adi Astra 3D Ultra...",
      providerUsed: engine === "tripo" ? "tripo" : "astra-procedural",
      modelId: "",
      mode: referenceImageData ? "image-to-3d" : "text-to-3d",
      quality,
    });

    try {
      const result = await generateThreeDModelWithPolling({
        prompt: cleanPrompt,
        referenceImageData,
        provider: normalizeLegacyEngineSelection(engine),
        quality,
        signal: controller.signal,
        onProgress: (p) => {
          setInternalProgress(p);
          const latestPreview = p.previews?.[p.previews.length - 1];
          if (latestPreview?.url) {
            setInternalModelUrl(latestPreview.url);
            setInternalDownloadUrl(latestPreview.url);
            setInternalFormat("glb");
          }
        },
      });
      setInternalModelUrl(result.modelUrl || null);
      setInternalDownloadUrl(result.downloadUrl || result.modelUrl || null);
      setInternalFormat(result.format || "glb");
      onModelGeneratedRef.current?.(result);
    } catch (err: any) {
      if (err?.message === "3D generation was cancelled.") return;
      setInternalError(err?.message || "Failed to generate 3D model.");
    } finally {
      setInternalGenerating(false);
    }
  }, [prompt, referenceImageData, engine, quality]);

  // Trigger inline generation automatically ONLY when viewer is uncontrolled (e.g., chat message embed)
  const lastAutoKeyRef = useRef<string>("");
  useEffect(() => {
    if (isControlledExternally) return;
    const cleanPrompt = String(prompt || "").trim();
    if (!cleanPrompt && !referenceImageData) return;
    const key = `${cleanPrompt}::${engine}::${quality}`;
    if (lastAutoKeyRef.current === key) return;
    lastAutoKeyRef.current = key;
    void runInternalGeneration();
    return () => {
      abortControllerRef.current?.abort();
    };
  }, [isControlledExternally, prompt, referenceImageData, engine, quality, runInternalGeneration]);

  // Load 3D geometry whenever activeModelUrl or activeFormat changes
  const hadLoadedUrlRef = useRef(false);
  useEffect(() => {
    let cancelled = false;
    if (!activeModelUrl) {
      setLoadedAsset((prev) => {
        if (prev) disposeObject3D(prev.root);
        return null;
      });
      setMeshStats(null);
      setComponentList([]);
      if (hadLoadedUrlRef.current) {
        hadLoadedUrlRef.current = false;
        onHierarchyChangeRef.current?.([], null);
      }
      return;
    }

    hadLoadedUrlRef.current = true;
    setMeshLoading(true);
    setMeshLoadError(null);

    loadThreeDAssetFromUrl(activeModelUrl, activeFormat)
      .then((asset) => {
        if (cancelled) {
          disposeObject3D(asset.root);
          return;
        }
        setLoadedAsset((prev) => {
          if (prev) disposeObject3D(prev.root);
          return asset;
        });
        setMeshStats(asset.stats);
        extractComponents(asset);
        const tree = buildSceneHierarchyTree(asset.root);
        onAssetLoadedRef.current?.(asset.stats, tree);
        onHierarchyChangeRef.current?.(tree, asset.stats);
        setMeshLoading(false);
      })
      .catch((err: any) => {
        if (cancelled) return;
        setMeshLoadError(err?.message || "Failed to parse 3D mesh file.");
        setLoadedAsset((prev) => {
          if (prev) disposeObject3D(prev.root);
          return null;
        });
        setMeshStats(null);
        setComponentList([]);
        onHierarchyChangeRef.current?.([], null);
        setMeshLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeModelUrl, activeFormat, extractComponents]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      if (localBlobUrlRef.current) {
        URL.revokeObjectURL(localBlobUrlRef.current);
      }
    };
  }, []);

  useEffect(() => {
    return () => {
      if (loadedAsset) {
        disposeObject3D(loadedAsset.root);
      }
    };
  }, [loadedAsset]);

  // Fullscreen listener
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const handleToggleFullscreen = async () => {
    const el = containerRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await el.requestFullscreen();
      }
    } catch {}
  };

  const handleLocalFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const ext = file.name.split(".").pop()?.toLowerCase() as ThreeDFileFormat | undefined;
    if (!ext || !["glb", "gltf", "obj", "stl", "fbx", "ply"].includes(ext)) {
      setMeshLoadError("Unsupported 3D file extension. Supported formats: GLB, GLTF, OBJ, STL, FBX, PLY.");
      return;
    }
    if (localBlobUrlRef.current) {
      URL.revokeObjectURL(localBlobUrlRef.current);
    }
    const blobUrl = URL.createObjectURL(file);
    localBlobUrlRef.current = blobUrl;
    setInternalError(null);
    setMeshLoadError(null);
    setLocalPreview({ url: blobUrl, format: ext, fileName: file.name });
  };

  const safeBaseName =
    (prompt || localPreview?.fileName || activeProgress?.geminiSpec?.title || "adi-astra-3d-model")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "adi-astra-3d-model";

  const handleExportFormat = async (targetFormat: "glb" | "gltf" | "obj" | "stl" | "bpy") => {
    setShowExportMenu(false);

    if (targetFormat === "bpy") {
      if (activeBlenderScript) {
        triggerBlobDownload(new Blob([activeBlenderScript], { type: "text/x-python" }), `${safeBaseName}.py`);
        return;
      }
      if (activeFormats?.bpy) {
        const a = document.createElement("a");
        a.href = activeFormats.bpy;
        a.download = `${safeBaseName}.py`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        return;
      }
      return;
    }

    if (!hasMaterialEdits && !localPreview && activeDownloadUrl && activeDownloadUrl.includes("/api/3d/models/")) {
      const a = document.createElement("a");
      a.href = buildModelDownloadUrl(activeDownloadUrl, targetFormat);
      a.download = `${safeBaseName}.${targetFormat}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }

    if (!loadedAsset) return;
    const prevMode = renderMode;
    if (prevMode !== "material") {
      applyRenderModeToObject(loadedAsset.root, "material");
    }

    try {
      if (targetFormat === "glb" || targetFormat === "gltf") {
        const exporter = new GLTFExporter();
        const isBinary = targetFormat === "glb";
        const exported = await exporter.parseAsync(loadedAsset.root, { binary: isBinary });
        if (isBinary && exported instanceof ArrayBuffer) {
          triggerBlobDownload(new Blob([exported], { type: "model/gltf-binary" }), `${safeBaseName}.glb`);
        } else {
          triggerBlobDownload(
            new Blob([JSON.stringify(exported, null, 2)], { type: "model/gltf+json" }),
            `${safeBaseName}.gltf`
          );
        }
      } else if (targetFormat === "obj") {
        const exporter = new OBJExporter();
        const objText = exporter.parse(loadedAsset.root);
        triggerBlobDownload(new Blob([objText], { type: "text/plain" }), `${safeBaseName}.obj`);
      } else if (targetFormat === "stl") {
        const exporter = new STLExporter();
        const stlBin = exporter.parse(loadedAsset.root, { binary: true });
        triggerBlobDownload(new Blob([stlBin as any], { type: "model/stl" }), `${safeBaseName}.stl`);
      }
    } finally {
      if (prevMode !== "material") {
        applyRenderModeToObject(loadedAsset.root, prevMode);
      }
    }
  };

  const handleRetry = () => {
    setMeshLoadError(null);
    setInternalError(null);
    if (onRegenerate) {
      onRegenerate();
    } else {
      void runInternalGeneration();
    }
  };

  const handleOpenStudio = () => {
    const payload = {
      prompt,
      modelUrl: activeModelUrl,
      format: activeFormat,
      geminiSpec: activeProgress?.geminiSpec || null,
    };
    if (onOpenStudio) {
      onOpenStudio(payload);
    } else {
      window.dispatchEvent(new CustomEvent("adi-open-3d-studio", { detail: payload }));
    }
  };

  const showGeneratingPlaceholder = (activeGenerating || meshLoading) && !loadedAsset;
  const showErrorState = !activeGenerating && !meshLoading && Boolean(activeError) && !loadedAsset;
  const showIdleState = !activeGenerating && !meshLoading && !showErrorState && !loadedAsset;
  const activeProgressiveJobKey = progressiveJobKey || activeProgress?.jobId || null;

  const selectedInfo = componentList.find((c) => c.uuid === selectedComponentUuid) || null;
  const hideChrome = studioMode;

  return (
    <div
      ref={containerRef}
      className={`relative w-full ${isFullscreen ? "h-screen" : heightClass} ${
        themeMode === "light" ? "bg-[#e9eff6] text-slate-900" : "bg-[#090d16] text-slate-100"
      } ${hideChrome ? "" : "rounded-xl border border-slate-800/80"} overflow-hidden select-none flex flex-col`}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".glb,.gltf,.obj,.stl,.fbx,.ply"
        onChange={handleLocalFileChange}
        className="hidden"
      />

      {/* Inline Chat Mode Top Header (hidden in Studio Mode because Studio provides its own top bar) */}
      {!hideChrome && (
        <div className="absolute top-3 left-3 right-3 z-20 flex items-center justify-between gap-2 pointer-events-none">
          <div className="pointer-events-auto flex items-center gap-2 bg-[#0d1322] border border-slate-700/70 rounded-lg px-2.5 py-1.5 text-xs text-slate-300 shadow-lg max-w-[65%]">
            <Box className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
            <span className="truncate font-medium">
              {localPreview?.fileName || activeProgress?.geminiSpec?.title || prompt || "Adi Astra 3D Ultra"}
            </span>
            {meshStats && (
              <span className="hidden sm:inline text-[11px] text-slate-400 whitespace-nowrap shrink-0 tabular-nums">
                · {componentList.length} parts · {meshStats.triangleCount.toLocaleString()} tris
              </span>
            )}
          </div>

          <div className="pointer-events-auto flex items-center gap-1.5">
            {!isControlledExternally && (
              <button
                type="button"
                onClick={handleOpenStudio}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#0d1322] hover:bg-slate-800 border border-slate-700/70 text-xs font-medium text-cyan-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                title="Open Adi Astra 3D Ultra Studio"
              >
                <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                <span>Astra 3D Ultra</span>
              </button>
            )}
            {allowLocalImport && (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#0d1322] hover:bg-slate-800 border border-slate-700/70 text-xs font-medium text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                title="Import local GLB, GLTF, OBJ, STL, FBX, or PLY file"
              >
                <Upload className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">Import</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleToggleFullscreen}
              className="p-1.5 rounded-lg bg-[#0d1322] hover:bg-slate-800 border border-slate-700/70 text-slate-200 transition-colors shrink-0 cursor-pointer"
              title={isFullscreen ? "Exit Fullscreen" : "Fullscreen"}
              aria-label={isFullscreen ? "Exit Fullscreen" : "Fullscreen"}
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
          </div>
        </div>
      )}

      {/* Main WebGL Viewport or State Overlays */}
      <div className="relative flex-1 w-full h-full">
        {showGeneratingPlaceholder && (
          <div
            className={`absolute inset-0 z-10 flex flex-col items-center justify-center p-6 text-center ${
              themeMode === "light" ? "bg-[#e9eff6]/95 text-slate-900" : "bg-[#090d16]/95 text-slate-100"
            }`}
          >
            <div className="w-10 h-10 border-2 border-cyan-500 border-t-transparent rounded-full animate-spin mb-4" />
            <p className="text-sm font-semibold max-w-md">
              {meshLoading
                ? `Loading ${activeFormat.toUpperCase()} preview...`
                : activeProgress?.statusMessage || "Initializing Adi Astra 3D Ultra..."}
            </p>
            <div className="w-56 h-1.5 bg-slate-800/40 dark:bg-slate-800 rounded-full overflow-hidden mt-3">
              {activeProgress?.indeterminateProgress || typeof activeProgress?.progress !== "number" ? (
                <div className="h-full rounded-full bg-gradient-to-r from-cyan-400 via-blue-500 to-sky-400 astra-indeterminate-bar" />
              ) : (
                <div
                  className="h-full bg-gradient-to-r from-cyan-400 via-blue-500 to-sky-400 transition-all duration-300"
                  style={{ width: `${Math.max(4, Math.min(100, activeProgress.progress))}%` }}
                />
              )}
            </div>
            {activeProgress?.geminiSpec?.summary && (
              <p className="text-xs opacity-75 mt-3 max-w-md leading-relaxed">
                {activeProgress.geminiSpec.summary}
              </p>
            )}
          </div>
        )}

        {showErrorState && (
          <div
            className={`absolute inset-0 z-10 flex flex-col items-center justify-center p-6 text-center ${
              themeMode === "light" ? "bg-[#e9eff6] text-slate-900" : "bg-[#090d16] text-slate-100"
            }`}
          >
            <div className="w-11 h-11 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center mb-3">
              <AlertTriangle className="w-5 h-5 text-rose-400" />
            </div>
            <h4 className="text-sm font-semibold">3D Model Generation Failed</h4>
            <p className="text-xs opacity-75 mt-1.5 max-w-md leading-relaxed">{activeError}</p>
            <div className="flex items-center gap-2 mt-4">
              <button
                type="button"
                onClick={handleRetry}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                <span>Retry Generation</span>
              </button>
              {!isControlledExternally && (
                <button
                  type="button"
                  onClick={handleOpenStudio}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  <span>Open Astra 3D Ultra</span>
                </button>
              )}
            </div>
          </div>
        )}

        {showIdleState && (
          <div
            className={`absolute inset-0 z-10 flex flex-col items-center justify-center p-6 text-center ${
              themeMode === "light" ? "bg-[#e9eff6] text-slate-800" : "bg-[#090d16] text-slate-200"
            }`}
          >
            <Box className="w-10 h-10 opacity-40 mb-3" />
            <p className="text-sm font-medium">Adi Astra 3D Ultra Ready</p>
            <p className="text-xs opacity-65 mt-1 max-w-sm">
              Describe a 3D object, pick a template, or import a GLB/GLTF/OBJ/STL/FBX/PLY mesh to inspect and sculpt in real time.
            </p>
          </div>
        )}

        {contextLost && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-[#090d16]/95 text-center p-4">
            <p className="text-sm font-medium text-amber-300">WebGL rendering context paused. Restoring GPU view...</p>
          </div>
        )}

        {loadedAsset && (
          <>
            <Canvas
              shadows={!softwareGl}
              dpr={softwareGl ? 1 : [1, 2]}
              gl={{
                antialias: !softwareGl,
                powerPreference: "high-performance",
                preserveDrawingBuffer: true,
                toneMapping: THREE.ACESFilmicToneMapping,
                toneMappingExposure: exposure,
              }}
              onPointerMissed={() => setSelectedUuid(null)}
              onCreated={({ gl }) => {
                gl.outputColorSpace = THREE.SRGBColorSpace;
                const canvas = gl.domElement;
                canvasDomRef.current = canvas;
                canvas.addEventListener("webglcontextlost", (ev) => {
                  ev.preventDefault();
                  setContextLost(true);
                });
                canvas.addEventListener("webglcontextrestored", () => {
                  setContextLost(false);
                });
              }}
            >
              {cameraProjection === "orthographic" ? (
                <OrthographicCamera makeDefault position={[3.2, 2.2, 3.6]} zoom={135} near={-50} far={200} />
              ) : (
                <PerspectiveCamera makeDefault position={[3.2, 2.2, 3.6]} fov={42} near={0.05} far={200} />
              )}

              <color attach="background" args={[resolvedBgColor]} />
              <StudioEnvironmentRig envIntensity={envIntensity} exposure={exposure} />

              <hemisphereLight
                args={[
                  themeMode === "light" ? "#f8fafc" : activeLightConfig.hemiSky,
                  themeMode === "light" ? "#94a3b8" : activeLightConfig.hemiGround,
                  themeMode === "light" ? 0.72 : activeLightConfig.hemiIntensity,
                ]}
              />
              <directionalLight
                position={keyLightPosition}
                intensity={keyIntensity}
                color={activeLightConfig.keyColor}
                castShadow={!softwareGl}
                shadow-mapSize={[1024, 1024]}
                shadow-bias={-0.0004}
                shadow-normalBias={0.02}
              />
              <directionalLight
                position={[-5, 4, -4]}
                intensity={activeLightConfig.fillIntensity}
                color={activeLightConfig.fillColor}
              />
              <directionalLight
                position={[0, 5, -7]}
                intensity={activeLightConfig.rimIntensity}
                color={activeLightConfig.rimColor}
              />

              <AssetStage
                asset={loadedAsset}
                progressiveJobKey={activeProgressiveJobKey}
                studioMode={studioMode}
                activeTool={activeTool}
                renderMode={renderMode}
                cameraProjection={cameraProjection}
                cameraViewPreset={cameraViewPreset}
                autoRotate={autoRotate}
                showAxes={showAxes}
                resetNonce={resetNonce}
                focusNonce={focusNonce}
                selectedUuid={selectedComponentUuid}
                isolateSelected={isolateSelected}
                softwareGl={softwareGl}
                onSelectMesh={(uuid) => setSelectedUuid(uuid)}
                onTransformChange={() => {
                  if (loadedAsset && selectedComponentUuid) {
                    onSelectionDetailsChangeRef.current?.(buildObjectDetails(loadedAsset.root, selectedComponentUuid));
                  }
                }}
                onTransformCommit={() => {
                  if (loadedAsset) {
                    syncHierarchyAndSelection(loadedAsset, selectedComponentUuid);
                    onSceneMutatedRef.current?.("Updated object transform");
                  }
                }}
              />

              {showGroundPlane && (
                <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.003, 0]} receiveShadow>
                  <circleGeometry args={[9, 64]} />
                  <meshStandardMaterial
                    color={themeMode === "light" ? "#dbe4f0" : "#0d1424"}
                    roughness={0.92}
                    metalness={0.04}
                  />
                </mesh>
              )}

              {!softwareGl && (
                <ContactShadows
                  position={[0, 0.002, 0]}
                  opacity={Math.max(0, Math.min(1, shadowIntensity))}
                  scale={9}
                  blur={2.1}
                  far={4}
                  resolution={512}
                />
              )}

              {showGrid && (
                <Grid
                  position={[0, 0, 0]}
                  args={[12, 12]}
                  cellSize={0.5}
                  cellThickness={0.6}
                  cellColor={themeMode === "light" ? "#cbd5e1" : "#1e293b"}
                  sectionSize={2}
                  sectionThickness={1}
                  sectionColor={themeMode === "light" ? "#94a3b8" : "#334155"}
                  fadeDistance={18}
                  infiniteGrid
                />
              )}
            </Canvas>

            {/* Inline Chat Mode overlays */}
            {!hideChrome && selectedInfo && (
              <div className="absolute top-14 left-3 z-20 flex items-center gap-1.5 bg-[#0d1322] border border-cyan-500/40 rounded-lg px-2.5 py-1 text-[11px] text-cyan-200 shadow-lg">
                <Boxes className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                <span className="font-semibold truncate max-w-[160px]">{selectedInfo.name}</span>
                <button
                  type="button"
                  onClick={() => setFocusNonce((n) => n + 1)}
                  className="ml-1 px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer whitespace-nowrap"
                  title="Focus camera on selected part"
                >
                  Focus
                </button>
                <button
                  type="button"
                  onClick={() => setInternalIsolateSelected((v) => !v)}
                  className={`px-1.5 py-0.5 rounded cursor-pointer whitespace-nowrap ${
                    isolateSelected ? "bg-cyan-500 text-slate-950 font-semibold" : "bg-slate-800 text-slate-200"
                  }`}
                  title="Isolate selected component"
                >
                  {isolateSelected ? "Show All" : "Isolate"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedUuid(null);
                    setInternalIsolateSelected(false);
                  }}
                  className="text-slate-400 hover:text-white ml-0.5 cursor-pointer"
                  title="Clear selection"
                >
                  ×
                </button>
              </div>
            )}

            {!hideChrome && activeDrawer === "components" && (
              <div className="absolute bottom-3 right-3 z-20 w-72 max-h-[68%] flex flex-col rounded-xl bg-[#0d1322] border border-slate-700/90 shadow-2xl p-3 text-xs">
                <div className="flex items-center justify-between mb-2 shrink-0">
                  <span className="font-semibold text-slate-200 flex items-center gap-1.5">
                    <Boxes className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Components ({componentList.length})</span>
                  </span>
                  <div className="flex items-center gap-2">
                    {selectedComponentUuid && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedUuid(null);
                          setInternalIsolateSelected(false);
                        }}
                        className="text-[11px] text-cyan-400 hover:text-cyan-300 cursor-pointer whitespace-nowrap"
                      >
                        All Parts
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setActiveDrawer("none")}
                      className="text-slate-400 hover:text-white cursor-pointer"
                    >
                      ×
                    </button>
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto custom-scrollbar space-y-1 pr-1">
                  {componentList.map((comp) => {
                    const isSel = selectedComponentUuid === comp.uuid;
                    return (
                      <button
                        key={comp.uuid}
                        type="button"
                        onClick={() => setSelectedUuid(isSel ? null : comp.uuid)}
                        className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg border text-left transition-colors cursor-pointer ${
                          isSel
                            ? "bg-cyan-500/15 border-cyan-500/60 text-cyan-200"
                            : "bg-slate-900/75 border-slate-800 text-slate-300 hover:border-slate-700"
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-sm border border-white/20 shrink-0"
                            style={{ backgroundColor: comp.colorHex }}
                          />
                          <span className="truncate font-medium">{comp.name}</span>
                        </div>
                        <span className="text-[10px] text-slate-400 whitespace-nowrap shrink-0 tabular-nums">
                          {comp.triangleCount} tris
                        </span>
                      </button>
                    );
                  })}
                </div>

                {selectedInfo && (
                  <div className="pt-2 mt-2 border-t border-slate-800 flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setFocusNonce((n) => n + 1)}
                      className="flex-1 flex items-center justify-center gap-1 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium cursor-pointer"
                    >
                      <Crosshair className="w-3 h-3" />
                      <span>Focus</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setInternalIsolateSelected((v) => !v)}
                      className={`flex-1 flex items-center justify-center gap-1 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer ${
                        isolateSelected
                          ? "bg-cyan-500 text-slate-950 font-semibold"
                          : "bg-slate-800 hover:bg-slate-700 text-slate-200"
                      }`}
                    >
                      {isolateSelected ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                      <span>{isolateSelected ? "Show All" : "Isolate"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveDrawer("material")}
                      className="flex-1 flex items-center justify-center gap-1 py-1.5 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/40 text-cyan-300 text-[11px] font-medium cursor-pointer"
                    >
                      <Palette className="w-3 h-3" />
                      <span>Material</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {!hideChrome && activeDrawer === "material" && (
              <div className="absolute bottom-3 right-3 z-20 w-72 rounded-xl bg-[#0d1322] border border-slate-700/90 shadow-2xl p-3 space-y-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-200 flex items-center gap-1.5 truncate">
                    <Palette className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                    <span className="truncate">
                      {selectedInfo ? `Material: ${selectedInfo.name}` : "Material (All Parts)"}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={handleResetMaterials}
                    className="text-[11px] text-cyan-400 hover:text-cyan-300 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Reset
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400">Base Color</span>
                  <div className="flex items-center gap-1.5">
                    {["#e2e8f0", "#b8860b", "#38bdf8", "#dc2626", "#1e293b", "#7c4a2d"].map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => applyMaterialUpdate({ colorHex: hex })}
                        className={`w-4 h-4 rounded border cursor-pointer ${
                          matColor.toLowerCase() === hex ? "border-white scale-110" : "border-slate-700"
                        }`}
                        style={{ backgroundColor: hex }}
                        title={hex}
                      />
                    ))}
                    <input
                      type="color"
                      value={matColor}
                      onChange={(e) => applyMaterialUpdate({ colorHex: e.target.value })}
                      className="w-6 h-6 rounded bg-transparent border border-slate-700 cursor-pointer"
                      aria-label="Material Base Color"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="block">
                    <div className="flex justify-between text-[11px] text-slate-400 mb-0.5">
                      <span>Roughness</span>
                      <span className="text-slate-200 tabular-nums">{matRoughness.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0.04}
                      max={1.0}
                      step={0.02}
                      value={matRoughness}
                      onChange={(e) => applyMaterialUpdate({ roughness: Number(e.target.value) })}
                      className="w-full accent-cyan-400 cursor-pointer"
                    />
                  </label>

                  <label className="block">
                    <div className="flex justify-between text-[11px] text-slate-400 mb-0.5">
                      <span>Metalness</span>
                      <span className="text-slate-200 tabular-nums">{matMetalness.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0.0}
                      max={1.0}
                      step={0.02}
                      value={matMetalness}
                      onChange={(e) => applyMaterialUpdate({ metalness: Number(e.target.value) })}
                      className="w-full accent-cyan-400 cursor-pointer"
                    />
                  </label>

                  <label className="block">
                    <div className="flex justify-between text-[11px] text-slate-400 mb-0.5">
                      <span>Emissive Glow</span>
                      <span className="text-slate-200 tabular-nums">{matEmissive.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0.0}
                      max={1.5}
                      step={0.05}
                      value={matEmissive}
                      onChange={(e) => applyMaterialUpdate({ emissiveIntensity: Number(e.target.value) })}
                      className="w-full accent-cyan-400 cursor-pointer"
                    />
                  </label>
                </div>
              </div>
            )}

            {!hideChrome && activeDrawer === "lighting" && (
              <div className="absolute bottom-3 right-3 z-20 w-72 rounded-xl bg-[#0d1322] border border-slate-700/90 shadow-2xl p-3 space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-200 flex items-center gap-1.5">
                    <Sun className="w-3.5 h-3.5 text-amber-400" />
                    <span>Studio Lighting</span>
                  </span>
                  <button
                    type="button"
                    onClick={handleResetLighting}
                    className="text-[11px] text-cyan-400 hover:text-cyan-300 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Reset
                  </button>
                </div>

                <div className="grid grid-cols-4 gap-1">
                  {(Object.keys(LIGHTING_PRESETS) as ThreeDLightingPreset[]).map((presetKey) => (
                    <button
                      key={presetKey}
                      type="button"
                      onClick={() => setLightingPreset(presetKey)}
                      className={`px-1.5 py-1 rounded-md border text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        lightingPreset === presetKey
                          ? "bg-cyan-500 text-slate-950 border-cyan-400 font-semibold"
                          : "bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700"
                      }`}
                    >
                      {LIGHTING_PRESETS[presetKey].label}
                    </button>
                  ))}
                </div>

                <div className="space-y-2">
                  <label className="block">
                    <div className="flex justify-between text-[11px] text-slate-400 mb-0.5">
                      <span>Key Light</span>
                      <span className="text-slate-200 tabular-nums">{keyIntensity.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0.3}
                      max={3.0}
                      step={0.05}
                      value={keyIntensity}
                      onChange={(e) => setKeyIntensity(Number(e.target.value))}
                      className="w-full accent-cyan-400 cursor-pointer"
                    />
                  </label>

                  <label className="block">
                    <div className="flex justify-between text-[11px] text-slate-400 mb-0.5">
                      <span>Environment IBL</span>
                      <span className="text-slate-200 tabular-nums">{envIntensity.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0.2}
                      max={2.2}
                      step={0.05}
                      value={envIntensity}
                      onChange={(e) => setInternalEnvIntensity(Number(e.target.value))}
                      className="w-full accent-cyan-400 cursor-pointer"
                    />
                  </label>

                  <label className="block">
                    <div className="flex justify-between text-[11px] text-slate-400 mb-0.5">
                      <span>Light Angle</span>
                      <span className="text-slate-200 tabular-nums">{lightAzimuth}°</span>
                    </div>
                    <input
                      type="range"
                      min={-180}
                      max={180}
                      step={5}
                      value={lightAzimuth}
                      onChange={(e) => setLightAzimuth(Number(e.target.value))}
                      className="w-full accent-cyan-400 cursor-pointer"
                    />
                  </label>

                  <label className="block">
                    <div className="flex justify-between text-[11px] text-slate-400 mb-0.5">
                      <span>Exposure</span>
                      <span className="text-slate-200 tabular-nums">{exposure.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0.7}
                      max={1.5}
                      step={0.05}
                      value={exposure}
                      onChange={(e) => setExposure(Number(e.target.value))}
                      className="w-full accent-cyan-400 cursor-pointer"
                    />
                  </label>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Inline Chat Mode Bottom Studio Controls Bar */}
      {!hideChrome && loadedAsset && !showGeneratingPlaceholder && !showErrorState && (
        <div className="relative z-20 flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-[#0d1322] border-t border-slate-800/90 text-xs">
          <div className="flex items-center gap-1 bg-slate-900/90 p-0.5 rounded-lg border border-slate-800">
            <button
              type="button"
              onClick={() => setRenderMode("material")}
              className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                renderMode === "material" ? "bg-cyan-500 text-slate-950 font-semibold" : "text-slate-300 hover:text-white"
              }`}
              title="PBR Material Preview"
            >
              <Eye className="w-3 h-3 shrink-0" />
              <span>Material</span>
            </button>
            <button
              type="button"
              onClick={() => setRenderMode("solid")}
              className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                renderMode === "solid" ? "bg-cyan-500 text-slate-950 font-semibold" : "text-slate-300 hover:text-white"
              }`}
              title="Solid Clay Shading"
            >
              <Layers className="w-3 h-3 shrink-0" />
              <span>Solid</span>
            </button>
            <button
              type="button"
              onClick={() => setRenderMode("wireframe")}
              className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                renderMode === "wireframe" ? "bg-cyan-500 text-slate-950 font-semibold" : "text-slate-300 hover:text-white"
              }`}
              title="Wireframe Topology"
            >
              <Box className="w-3 h-3 shrink-0" />
              <span>Wireframe</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => setActiveDrawer((d) => (d === "components" ? "none" : "components"))}
              className={`flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeDrawer === "components"
                  ? "bg-cyan-500/20 border-cyan-400/50 text-cyan-300"
                  : "bg-slate-900/70 border-slate-800 text-slate-300 hover:text-white"
              }`}
              title="Inspect & Select Components"
            >
              <Boxes className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden md:inline">Parts ({componentList.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveDrawer((d) => (d === "material" ? "none" : "material"))}
              className={`flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeDrawer === "material"
                  ? "bg-cyan-500/20 border-cyan-400/50 text-cyan-300"
                  : "bg-slate-900/70 border-slate-800 text-slate-300 hover:text-white"
              }`}
              title="Edit PBR Material Properties"
            >
              <Palette className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden md:inline">Material</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveDrawer((d) => (d === "lighting" ? "none" : "lighting"))}
              className={`flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeDrawer === "lighting"
                  ? "bg-amber-500/20 border-amber-400/50 text-amber-300"
                  : "bg-slate-900/70 border-slate-800 text-slate-300 hover:text-white"
              }`}
              title="Adjust Studio Lighting"
            >
              <Sun className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden md:inline">Lighting</span>
            </button>

            <button
              type="button"
              onClick={() => setInternalShowGrid((v) => !v)}
              className={`flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                showGrid
                  ? "bg-slate-800 border-cyan-500/40 text-cyan-300"
                  : "bg-slate-900/70 border-slate-800 text-slate-400 hover:text-slate-200"
              }`}
              title="Toggle Studio Grid"
            >
              <Grid3x3 className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden lg:inline">Grid</span>
            </button>

            <button
              type="button"
              onClick={() => setInternalAutoRotate((v) => !v)}
              className={`flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                autoRotate
                  ? "bg-slate-800 border-cyan-500/40 text-cyan-300"
                  : "bg-slate-900/70 border-slate-800 text-slate-400 hover:text-slate-200"
              }`}
              title="Toggle Auto-Rotate"
            >
              <RotateCw className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden lg:inline">Spin</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setInternalIsolateSelected(false);
                setResetNonce((n) => n + 1);
              }}
              className="flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-900/70 hover:bg-slate-800 border border-slate-800 text-slate-300 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title="Reset Camera View"
            >
              <RotateCcw className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden lg:inline">Reset</span>
            </button>

            {(onRegenerate || !isControlledExternally) && (
              <button
                type="button"
                onClick={handleRetry}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900/70 hover:bg-slate-800 border border-slate-800 text-slate-200 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                title="Regenerate 3D Model"
              >
                <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">Regenerate</span>
              </button>
            )}

            {(activeDownloadUrl || loadedAsset) && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowExportMenu((v) => !v)}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-[11px] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  title="Export 3D Asset"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  <span>Export</span>
                  <ChevronDown className="w-3 h-3 shrink-0" />
                </button>

                {showExportMenu && (
                  <div className="absolute bottom-full right-0 mb-1.5 w-44 rounded-xl bg-[#0d1322] border border-slate-700 shadow-2xl p-1 z-30">
                    {(["glb", "gltf", "obj", "stl"] as const).map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => void handleExportFormat(fmt)}
                        className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[11px] text-slate-200 hover:bg-slate-800 cursor-pointer"
                      >
                        <span className="font-semibold">.{fmt.toUpperCase()}</span>
                        <span className="text-[10px] text-slate-400">
                          {fmt === "glb"
                            ? "PBR Binary"
                            : fmt === "gltf"
                            ? "Embedded JSON"
                            : fmt === "obj"
                            ? "Wavefront Mesh"
                            : "3D Print CAD"}
                        </span>
                      </button>
                    ))}
                    {(activeBlenderScript || activeFormats?.bpy) && (
                      <button
                        type="button"
                        onClick={() => void handleExportFormat("bpy")}
                        className="w-full flex items-center justify-between px-2.5 py-1.5 mt-0.5 border-t border-slate-800 rounded-lg text-[11px] text-cyan-300 hover:bg-slate-800 cursor-pointer"
                      >
                        <span className="font-semibold flex items-center gap-1">
                          <FileCode2 className="w-3 h-3" />
                          <span>Blender .PY</span>
                        </span>
                        <span className="text-[10px] text-slate-400">bpy script</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
});

export default ThreeDViewer;
