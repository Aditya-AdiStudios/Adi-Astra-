import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Axis3d,
  Box,
  Boxes,
  Compass,
  Crosshair,
  FolderKanban,
  Grid3x3,
  Layers,
  Maximize,
  Minimize2,
  Move,
  PanelBottomClose,
  PanelBottomOpen,
  RotateCcw,
  RotateCw,
  Scale,
  Sliders,
  Sparkles,
  Square,
  Wand2,
  X,
} from "lucide-react";
import {
  type Gemini3DSpec,
  type MaterialPresetDefinition,
  type MeshInspectionReport,
  type SemanticValidationReport,
  type StoredThreeDModel,
  type StudioTemplateDefinition,
  type ThreeDAssetFormats,
  type ThreeDCapabilitiesResponse,
  type ThreeDFileFormat,
  type ThreeDGenerationMode,
  type ThreeDJobProgress,
  type ThreeDMultiViewImages,
  type ThreeDProjectRecord,
  type ThreeDProviderId,
  type ThreeDQualityLevel,
  type ThreeDSceneSettings,
  ThreeDGenerationError,
  applyAi3DEdit,
  buildModelDownloadUrl,
  cancelThreeDJob,
  clearActive3DJobRef,
  create3DProject,
  delete3DProject,
  deleteSavedThreeDModel,
  duplicate3DProject,
  duplicateSavedThreeDModel,
  enhance3DPrompt,
  fetchThreeDCapabilities,
  generateProceduralTextureMaps,
  list3DProjects,
  listSavedThreeDModels,
  loadActive3DJobRef,
  renameSavedThreeDModel,
  resolveSharedThreeDModel,
  retryThreeDJob,
  saveActive3DJobRef,
  saveEditedThreeDModelBinary,
  shareSavedThreeDModel,
  startThreeDJob,
  streamThreeDJob,
  subscribeExistingThreeDJob,
  update3DProject,
  uploadThreeDReferenceImage,
  uploadThreeDSourceMesh,
} from "../services/threeDGeneration";
import type {
  CameraPresetView,
  CameraProjectionMode,
  SelectedObjectDetails,
  StudioViewportTool,
  ThreeDViewerHandle,
} from "./ThreeDViewer";
import type {
  ExportSceneOptions,
  SceneHierarchyNode,
  ThreeDMeshStats,
  ThreeDRenderMode,
} from "../utils/threeDLoader";

const ThreeDViewer = React.lazy(() => import("./ThreeDViewer"));

const SUPPORTED_3D_EXTENSIONS: ThreeDFileFormat[] = ["glb", "gltf", "obj", "stl", "fbx", "ply"];

function detectThreeDFormat(urlOrFileName: string, explicitFormat?: ThreeDFileFormat): ThreeDFileFormat {
  if (explicitFormat && SUPPORTED_3D_EXTENSIONS.includes(explicitFormat)) {
    return explicitFormat;
  }
  const clean = String(urlOrFileName || "").split("?")[0].split("#")[0].toLowerCase();
  for (const ext of SUPPORTED_3D_EXTENSIONS) {
    if (clean.endsWith(`.${ext}`)) return ext;
  }
  try {
    const u = new URL(urlOrFileName, window.location.origin);
    const extParam = (u.searchParams.get("ext") || "").replace(/^\./, "").toLowerCase();
    if (SUPPORTED_3D_EXTENSIONS.includes(extParam as ThreeDFileFormat)) {
      return extParam as ThreeDFileFormat;
    }
  } catch {}
  return "glb";
}

function ViewportLoadingFallback({ isDark }: { isDark: boolean }) {
  return (
    <div
      className={`w-full h-full flex flex-col items-center justify-center gap-3 ${
        isDark ? "bg-[#0b111d] text-slate-300" : "bg-[#e9eff6] text-slate-700"
      }`}
    >
      <div className="w-8 h-8 rounded-full border-2 border-cyan-500/30 border-t-cyan-400 animate-spin" />
      <span className="text-xs font-medium opacity-75">Loading 3D viewport…</span>
    </div>
  );
}
import { StudioTopBar, type SaveStatusState } from "./threeD/StudioTopBar";
import { StudioSidebar, type StudioNavSection } from "./threeD/StudioSidebar";
import { ObjectHierarchyPanel } from "./threeD/ObjectHierarchyPanel";
import { RightInspectorPanel } from "./threeD/RightInspectorPanel";
import { AiGenerationDock, type StudioPromptMode } from "./threeD/AiGenerationDock";
import { AstraCopilotDrawer } from "./threeD/AstraCopilotDrawer";
import { ExportStudioModal } from "./threeD/ExportStudioModal";
import { StudioWorkspaceViews } from "./threeD/StudioWorkspaceViews";
import { GenerationActivityCard } from "./threeD/GenerationActivityCard";

export interface ThreeDStudioLaunchContext {
  prompt?: string;
  modelUrl?: string | null;
  format?: ThreeDFileFormat;
  geminiSpec?: Gemini3DSpec | null;
  mode?: ThreeDGenerationMode;
}

interface ThreeDStudioModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultProvider?: ThreeDProviderId;
  initialContext?: ThreeDStudioLaunchContext | null;
  isDarkMode?: boolean;
}

interface StudioHistoryEntry {
  id: string;
  label: string;
  modelUrl: string;
  downloadUrl: string;
  format: ThreeDFileFormat;
  title: string;
  prompt: string;
  modelRecord: StoredThreeDModel | null;
  geminiSpec: Gemini3DSpec | null;
  inspectionReport: MeshInspectionReport | null;
  semanticValidation: SemanticValidationReport | null;
  blenderScript?: string;
  availableFormats?: ThreeDAssetFormats;
}

type MobileDrawerTab = "none" | "create" | "view" | "tree" | "inspect" | "copilot";

function triggerDownloadFromBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function flattenHierarchyNames(nodes: SceneHierarchyNode[]): string[] {
  const out: string[] = [];
  const walk = (list: SceneHierarchyNode[]) => {
    for (const n of list) {
      out.push(n.name);
      if (n.children.length > 0) walk(n.children);
    }
  };
  walk(nodes);
  return out;
}

export function ThreeDStudioModal({
  isOpen,
  onClose,
  defaultProvider = "auto",
  initialContext,
  isDarkMode = true,
}: ThreeDStudioModalProps) {
  const viewerRef = useRef<ThreeDViewerHandle | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const createdBlobUrlsRef = useRef<string[]>([]);
  const mutationTimerRef = useRef<number | null>(null);
  const suppressNextMutationSnapshotRef = useRef(false);

  // Theme & Layout State
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.matchMedia("(min-width: 1024px)").matches : true
  );
  const [themeMode, setThemeMode] = useState<"dark" | "light">(isDarkMode ? "dark" : "light");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [activeSection, setActiveSection] = useState<StudioNavSection>("viewport");
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<MobileDrawerTab>("none");

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(min-width: 1024px)");
    const update = () => setIsDesktop(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  // Capabilities, Projects & Saved Library
  const [capabilities, setCapabilities] = useState<ThreeDCapabilitiesResponse | null>(null);
  const [projects, setProjects] = useState<ThreeDProjectRecord[]>([]);
  const [activeProject, setActiveProject] = useState<ThreeDProjectRecord | null>(null);
  const [projectName, setProjectName] = useState("Untitled Astra 3D Project");
  const [saveStatus, setSaveStatus] = useState<SaveStatusState>("idle");
  const [saveError, setSaveError] = useState<string | null>(null);

  const [savedModels, setSavedModels] = useState<StoredThreeDModel[]>([]);
  const [sessionHistory, setSessionHistory] = useState<StoredThreeDModel[]>([]);

  // Active 3D Asset & Undo/Redo Stack
  const [history, setHistory] = useState<StudioHistoryEntry[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const historyRef = useRef<StudioHistoryEntry[]>([]);
  const historyIndexRef = useRef(-1);

  const currentEntry = historyIndex >= 0 ? history[historyIndex] || null : null;
  const [activeModelUrl, setActiveModelUrl] = useState<string | null>(null);
  const [activeDownloadUrl, setActiveDownloadUrl] = useState<string | null>(null);
  const [activeFormat, setActiveFormat] = useState<ThreeDFileFormat>("glb");
  const [activeModelRecord, setActiveModelRecord] = useState<StoredThreeDModel | null>(null);
  const [activeTitle, setActiveTitle] = useState("Adi Astra 3D Scene");
  const [activeGeminiSpec, setActiveGeminiSpec] = useState<Gemini3DSpec | null>(null);
  const [activeInspection, setActiveInspection] = useState<MeshInspectionReport | null>(null);
  const [activeSemantic, setActiveSemantic] = useState<SemanticValidationReport | null>(null);
  const [activeBlenderScript, setActiveBlenderScript] = useState<string | undefined>(undefined);
  const [activeAvailableFormats, setActiveAvailableFormats] = useState<ThreeDAssetFormats | undefined>(undefined);

  // Viewport Interactive State
  const [activeTool, setActiveTool] = useState<StudioViewportTool>("select");
  const [cameraViewPreset, setCameraViewPreset] = useState<{ view: CameraPresetView; nonce: number } | null>(null);
  const [autoRotate, setAutoRotate] = useState(false);
  const [isolateSelected, setIsolateSelected] = useState(false);
  const [selectedUuid, setSelectedUuid] = useState<string | null>(null);
  const [hierarchyNodes, setHierarchyNodes] = useState<SceneHierarchyNode[]>([]);
  const [meshStats, setMeshStats] = useState<ThreeDMeshStats | null>(null);
  const [selectedDetails, setSelectedDetails] = useState<SelectedObjectDetails | null>(null);

  const [sceneSettings, setSceneSettings] = useState<ThreeDSceneSettings>({
    backgroundMode: isDarkMode ? "dark-studio" : "light-studio",
    backgroundColor: isDarkMode ? "#0b111d" : "#e9eff6",
    gridVisible: true,
    groundPlaneVisible: false,
    axesVisible: false,
    envIntensity: 1.0,
    shadowIntensity: 0.48,
    renderMode: "material",
    cameraProjection: "perspective",
  });

  // Generation / AI Edit Controls
  const [promptMode, setPromptMode] = useState<StudioPromptMode>("text-to-3d");
  const [prompt, setPrompt] = useState("");
  const [negativePrompt, setNegativePrompt] = useState("");
  const [provider, setProvider] = useState<ThreeDProviderId>(defaultProvider);
  const [allowPaidInAuto, setAllowPaidInAuto] = useState(false);
  const [quality, setQuality] = useState<ThreeDQualityLevel>("high");
  const [referencePreview, setReferencePreview] = useState<string | null>(null);
  const [referenceDataUri, setReferenceDataUri] = useState<string | null>(null);
  const [multiViewData, setMultiViewData] = useState<ThreeDMultiViewImages>({});
  const [sourceMeshFileName, setSourceMeshFileName] = useState<string | null>(null);
  const [sourceMeshFormat, setSourceMeshFormat] = useState<ThreeDFileFormat | null>(null);
  const [sourceMeshUrl, setSourceMeshUrl] = useState<string | null>(null);

  const [isGenerating, setIsGenerating] = useState(false);
  const [isEnhancingPrompt, setIsEnhancingPrompt] = useState(false);
  const [liveProgress, setLiveProgress] = useState<ThreeDJobProgress | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activityDismissed, setActivityDismissed] = useState(false);
  const lastAppliedPreviewUrlRef = useRef<string | null>(null);
  const activeJobRef = useRef<{ jobId: string; jobToken: string } | null>(null);

  // Sync initial app dark mode when modal opens
  useEffect(() => {
    setThemeMode(isDarkMode ? "dark" : "light");
    setSceneSettings((prev) => ({
      ...prev,
      backgroundMode: isDarkMode ? "dark-studio" : "light-studio",
      backgroundColor: isDarkMode ? "#0b111d" : "#e9eff6",
    }));
  }, [isDarkMode]);

  // Elapsed timer while generating
  useEffect(() => {
    if (!isGenerating) {
      setElapsedSeconds(0);
      return;
    }
    const started = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - started) / 1000));
    }, 500);
    return () => window.clearInterval(timer);
  }, [isGenerating]);

  // Cleanup temporary blob URLs on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (mutationTimerRef.current) window.clearTimeout(mutationTimerRef.current);
      createdBlobUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  const pushHistoryEntry = useCallback((entry: StudioHistoryEntry) => {
    const sliced = historyRef.current.slice(0, historyIndexRef.current + 1);
    const next = [...sliced, entry].slice(-25);
    const nextIdx = next.length - 1;
    historyRef.current = next;
    historyIndexRef.current = nextIdx;
    setHistory(next);
    setHistoryIndex(nextIdx);
  }, []);

  const applyHistoryEntry = useCallback((entry: StudioHistoryEntry) => {
    suppressNextMutationSnapshotRef.current = true;
    setActiveModelUrl(entry.modelUrl);
    setActiveDownloadUrl(entry.downloadUrl);
    setActiveFormat(entry.format);
    setActiveTitle(entry.title);
    setActiveModelRecord(entry.modelRecord);
    setActiveGeminiSpec(entry.geminiSpec);
    setActiveInspection(entry.inspectionReport);
    setActiveSemantic(entry.semanticValidation);
    setActiveBlenderScript(entry.blenderScript);
    setActiveAvailableFormats(entry.availableFormats);
    if (entry.prompt) setPrompt(entry.prompt);
    setSelectedUuid(null);
    setIsolateSelected(false);
    setTimeout(() => {
      suppressNextMutationSnapshotRef.current = false;
    }, 450);
  }, []);

  const loadModelIntoWorkspace = useCallback(
    (model: StoredThreeDModel, pushHistory = true) => {
      suppressNextMutationSnapshotRef.current = true;
      setActiveSection("viewport");
      setActiveModelUrl(model.modelUrl);
      setActiveDownloadUrl(model.downloadUrl || model.modelUrl);
      setActiveFormat(model.format || "glb");
      setActiveModelRecord(model);
      setActiveTitle(model.title || "Adi Astra 3D Model");
      setActiveGeminiSpec(model.geminiSpec || null);
      setActiveInspection(model.inspectionReport || null);
      setActiveSemantic(model.semanticValidation || null);
      setActiveBlenderScript(model.blenderScript);
      setActiveAvailableFormats(model.availableFormats);
      setPrompt(model.prompt || "");
      setSelectedUuid(null);
      setIsolateSelected(false);
      setErrorMsg(null);
      setSaveStatus("saved");
      if (pushHistory) {
        pushHistoryEntry({
          id: `hist_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          label: `Loaded ${model.title}`,
          modelUrl: model.modelUrl,
          downloadUrl: model.downloadUrl || model.modelUrl,
          format: model.format || "glb",
          title: model.title || "Adi Astra 3D Model",
          prompt: model.prompt || "",
          modelRecord: model,
          geminiSpec: model.geminiSpec || null,
          inspectionReport: model.inspectionReport || null,
          semanticValidation: model.semanticValidation || null,
          blenderScript: model.blenderScript,
          availableFormats: model.availableFormats,
        });
      }
      setTimeout(() => {
        suppressNextMutationSnapshotRef.current = false;
      }, 450);
    },
    [pushHistoryEntry]
  );

  const applyLiveProgressUpdate = useCallback((p: ThreeDJobProgress) => {
    setLiveProgress(p);
    if (p.jobId) {
      activeJobRef.current = { jobId: p.jobId, jobToken: p.jobToken || "" };
      if (p.status === "cancelled" || p.status === "failed" || p.status === "timed_out") {
        clearActive3DJobRef();
      } else if (p.status !== "completed" && p.jobToken) {
        const currentStored = loadActive3DJobRef();
        if (!currentStored || currentStored.jobId !== p.jobId || currentStored.jobToken !== p.jobToken) {
          saveActive3DJobRef({
            jobId: p.jobId,
            jobToken: p.jobToken,
            prompt: p.geminiSpec?.canonicalPrompt || p.geminiSpec?.title || prompt.trim() || "3D Asset",
            provider,
            quality,
            mode: p.mode || (promptMode === "ai-edit" ? "text-to-3d" : promptMode),
            allowPaid3D: provider === "auto" ? allowPaidInAuto : provider !== "gemini-procedural" && provider !== "gemini-blender",
            startedAt: currentStored?.jobId === p.jobId ? currentStored.startedAt : Date.now(),
          });
        }
      }
    }
    if (p.geminiSpec) setActiveGeminiSpec(p.geminiSpec);
    if (p.inspectionReport) setActiveInspection(p.inspectionReport);
    if (p.semanticValidation) setActiveSemantic(p.semanticValidation);
    if (p.blenderScript) setActiveBlenderScript(p.blenderScript);

    const latestPreview = p.previews?.[p.previews.length - 1];
    if (latestPreview?.url && latestPreview.url !== lastAppliedPreviewUrlRef.current) {
      lastAppliedPreviewUrlRef.current = latestPreview.url;
      suppressNextMutationSnapshotRef.current = true;
      setActiveSection("viewport");
      setActiveModelUrl(latestPreview.url);
      setActiveDownloadUrl(latestPreview.url);
      setActiveFormat("glb");
      if (p.geminiSpec?.title) setActiveTitle(p.geminiSpec.title);
      window.setTimeout(() => {
        suppressNextMutationSnapshotRef.current = false;
      }, 300);
    }
  }, [allowPaidInAuto, prompt, promptMode, provider, quality]);

  const finalizeCompletedJob = useCallback(
    (result: ThreeDJobProgress) => {
      clearActive3DJobRef();
      applyLiveProgressUpdate(result);
      if (result.modelRecord) {
        loadModelIntoWorkspace(result.modelRecord, true);
        setSavedModels((prev) => [result.modelRecord!, ...prev.filter((m) => m.id !== result.modelRecord!.id)]);
        setSessionHistory((prev) => [result.modelRecord!, ...prev.filter((m) => m.id !== result.modelRecord!.id)]);
      } else if (result.modelUrl) {
        setActiveModelUrl(result.modelUrl);
        setActiveDownloadUrl(result.downloadUrl || result.modelUrl);
        setActiveFormat(result.format || "glb");
        setActiveGeminiSpec(result.geminiSpec || null);
        setActiveInspection(result.inspectionReport || null);
        setActiveSemantic(result.semanticValidation || null);
        setActiveBlenderScript(result.blenderScript);
      }

      if (activeProject && result.modelRecord) {
        const nextIds = Array.from(new Set([result.modelRecord.id, ...activeProject.modelIds]));
        void update3DProject(activeProject.id, {
          activeModelId: result.modelRecord.id,
          modelIds: nextIds,
          sceneSettings,
        })
          .then((updated) => {
            setActiveProject(updated);
            setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
          })
          .catch(() => {});
      }

      setMobileTab("none");
    },
    [activeProject, applyLiveProgressUpdate, loadModelIntoWorkspace, sceneSettings]
  );

  // Bootstrap capabilities, projects, saved models, share links, and active job recovery
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    const init = async () => {
      const [capsRes, modelsRes, projectsRes] = await Promise.allSettled([
        fetchThreeDCapabilities(),
        listSavedThreeDModels(),
        list3DProjects(),
      ]);

      if (cancelled) return;

      if (capsRes.status === "fulfilled") setCapabilities(capsRes.value);
      const loadedModels = modelsRes.status === "fulfilled" ? modelsRes.value : [];
      if (modelsRes.status === "fulfilled") {
        setSavedModels(loadedModels);
        setSessionHistory((prev) => (prev.length > 0 ? prev : loadedModels));
      }

      if (projectsRes.status === "fulfilled") {
        setProjects(projectsRes.value);
        if (projectsRes.value[0] && !activeProject) {
          const firstProj = projectsRes.value[0];
          setActiveProject(firstProj);
          setProjectName(firstProj.name);
          if (firstProj.sceneSettings) {
            setSceneSettings((prev) => ({ ...prev, ...firstProj.sceneSettings }));
          }
        }
      }

      // Check URL share token if present
      if (typeof window !== "undefined") {
        const sp = new URLSearchParams(window.location.search);
        const shareToken = sp.get("astraShare");
        if (shareToken) {
          try {
            const sharedModel = await resolveSharedThreeDModel(shareToken);
            if (!cancelled) {
              loadModelIntoWorkspace(sharedModel, true);
              return;
            }
          } catch {}
        }
      }

      // Apply initialContext if launched from Chat ThreeDViewer or Command
      if (initialContext) {
        if (initialContext.prompt) setPrompt(initialContext.prompt);
        if (initialContext.mode) setPromptMode(initialContext.mode);
        if (initialContext.geminiSpec) setActiveGeminiSpec(initialContext.geminiSpec);
        if (initialContext.modelUrl) {
          const fmt = initialContext.format || detectThreeDFormat(initialContext.modelUrl);
          setActiveSection("viewport");
          setActiveModelUrl(initialContext.modelUrl);
          setActiveDownloadUrl(initialContext.modelUrl);
          setActiveFormat(fmt);
          setActiveTitle(initialContext.geminiSpec?.title || initialContext.prompt || "Astra 3D Asset");
          pushHistoryEntry({
            id: `hist_init_${Date.now()}`,
            label: "Opened from Chat",
            modelUrl: initialContext.modelUrl,
            downloadUrl: initialContext.modelUrl,
            format: fmt,
            title: initialContext.geminiSpec?.title || initialContext.prompt || "Astra 3D Asset",
            prompt: initialContext.prompt || "",
            modelRecord: null,
            geminiSpec: initialContext.geminiSpec || null,
            inspectionReport: null,
            semanticValidation: null,
          });
          return;
        }
      }

      // Recover interrupted 3D generation job from localStorage after page reload
      const savedJob = loadActive3DJobRef();
      if (savedJob && !cancelled) {
        if (savedJob.prompt) setPrompt(savedJob.prompt);
        if (savedJob.provider) setProvider(savedJob.provider);
        if (savedJob.quality) setQuality(savedJob.quality);
        if (savedJob.mode) setPromptMode(savedJob.mode);
        setActiveSection("viewport");
        setActivityDismissed(false);
        setErrorMsg(null);
        setIsGenerating(true);

        abortRef.current?.abort();
        const recoveryController = new AbortController();
        abortRef.current = recoveryController;

        try {
          const recovered = await subscribeExistingThreeDJob(savedJob.jobId, savedJob.jobToken, {
            signal: recoveryController.signal,
            onProgress: (p) => {
              if (!cancelled) applyLiveProgressUpdate(p);
            },
          });
          if (!cancelled) {
            finalizeCompletedJob(recovered);
          }
        } catch (err: any) {
          if (cancelled || recoveryController.signal.aborted) return;
          clearActive3DJobRef();
          if (err instanceof ThreeDGenerationError) {
            if (err.cancelled) {
              setErrorMsg("3D generation was cancelled.");
            } else {
              setErrorMsg(err.message);
            }
          } else {
            // Job expired or unavailable on server; clean recovery silently if 404
            const status = (err as any)?.status;
            if (status !== 404 && status !== 403) {
              setErrorMsg(err?.message || "3D generation failed.");
            }
          }
        } finally {
          if (!cancelled) {
            setIsGenerating(false);
          }
        }
      }
    };

    void init();
    return () => {
      cancelled = true;
    };
  }, [isOpen, initialContext]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keyboard shortcuts (Ctrl+Z Undo, Ctrl+Y / Ctrl+Shift+Z Redo, Delete selected, 1-4 tools)
  const canUndo = historyIndex > 0;
  const canRedo = historyIndex >= 0 && historyIndex < history.length - 1;

  const handleUndo = useCallback(() => {
    if (!canUndo) return;
    const nextIdx = historyIndex - 1;
    historyIndexRef.current = nextIdx;
    setHistoryIndex(nextIdx);
    applyHistoryEntry(history[nextIdx]);
    setSaveStatus("unsaved");
  }, [canUndo, historyIndex, history, applyHistoryEntry]);

  const handleRedo = useCallback(() => {
    if (!canRedo) return;
    const nextIdx = historyIndex + 1;
    historyIndexRef.current = nextIdx;
    setHistoryIndex(nextIdx);
    applyHistoryEntry(history[nextIdx]);
    setSaveStatus("unsaved");
  }, [canRedo, historyIndex, history, applyHistoryEntry]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable;
      if (isInput) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedo();
      } else if (e.key === "1") setActiveTool("select");
      else if (e.key === "2") setActiveTool("move");
      else if (e.key === "3") setActiveTool("rotate");
      else if (e.key === "4") setActiveTool("scale");
      else if (e.key === "f" || e.key === "F") viewerRef.current?.focusSelected();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, handleUndo, handleRedo]);

  // Capture binary snapshot onto Undo stack when user edits scene (transforms, hierarchy, materials)
  const handleSceneMutated = useCallback(
    (description: string) => {
      if (suppressNextMutationSnapshotRef.current) return;
      setSaveStatus("unsaved");
      if (mutationTimerRef.current) window.clearTimeout(mutationTimerRef.current);
      mutationTimerRef.current = window.setTimeout(async () => {
        const buffer = await viewerRef.current?.exportGlbBuffer();
        if (!buffer) return;
        const blobUrl = URL.createObjectURL(new Blob([buffer], { type: "model/gltf-binary" }));
        createdBlobUrlsRef.current.push(blobUrl);
        pushHistoryEntry({
          id: `edit_${Date.now()}`,
          label: description,
          modelUrl: blobUrl,
          downloadUrl: blobUrl,
          format: "glb",
          title: activeTitle,
          prompt,
          modelRecord: activeModelRecord,
          geminiSpec: activeGeminiSpec,
          inspectionReport: activeInspection,
          semanticValidation: activeSemantic,
          blenderScript: activeBlenderScript,
          availableFormats: activeAvailableFormats,
        });
      }, 320);
    },
    [
      pushHistoryEntry,
      activeTitle,
      prompt,
      activeModelRecord,
      activeGeminiSpec,
      activeInspection,
      activeSemantic,
      activeBlenderScript,
      activeAvailableFormats,
    ]
  );

  // Real Save (persists edited GLB binary + Project metadata)
  const handleSave = useCallback(async () => {
    setSaveStatus("saving");
    setSaveError(null);
    try {
      let savedModelId = activeModelRecord?.id || null;
      const thumbDataUri = viewerRef.current?.captureThumbnailDataUrl() || undefined;

      if (savedModelId && viewerRef.current && activeModelUrl) {
        const buffer = await viewerRef.current.exportGlbBuffer();
        if (buffer) {
          const updatedModel = await saveEditedThreeDModelBinary(savedModelId, buffer, {
            title: activeTitle,
            vertexCount: meshStats?.vertexCount,
            faceCount: meshStats?.triangleCount,
            thumbnailDataUri: thumbDataUri,
          });
          setActiveModelRecord(updatedModel);
          setSavedModels((prev) => prev.map((m) => (m.id === updatedModel.id ? updatedModel : m)));
        }
      }

      if (activeProject) {
        const modelIds = savedModelId
          ? Array.from(new Set([savedModelId, ...activeProject.modelIds]))
          : activeProject.modelIds;
        const updatedProj = await update3DProject(activeProject.id, {
          name: projectName,
          activeModelId: savedModelId,
          modelIds,
          sceneSettings,
        });
        setActiveProject(updatedProj);
        setProjects((prev) => prev.map((p) => (p.id === updatedProj.id ? updatedProj : p)));
      } else {
        const createdProj = await create3DProject({
          name: projectName,
          activeModelId: savedModelId,
          modelIds: savedModelId ? [savedModelId] : [],
          sceneSettings,
        });
        setActiveProject(createdProj);
        setProjects((prev) => [createdProj, ...prev]);
      }

      setSaveStatus("saved");
    } catch (err: any) {
      setSaveStatus("error");
      setSaveError(err?.message || "Failed to save project.");
    }
  }, [activeModelRecord, activeModelUrl, activeTitle, meshStats, activeProject, projectName, sceneSettings]);

  const handleProjectNameChange = useCallback(
    (name: string) => {
      setProjectName(name);
      setSaveStatus("unsaved");
      if (activeProject) {
        void update3DProject(activeProject.id, { name })
          .then((updated) => {
            setActiveProject(updated);
            setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
          })
          .catch(() => {});
      }
    },
    [activeProject]
  );

  const handleUpdateSceneSettings = useCallback((patch: Partial<ThreeDSceneSettings>) => {
    setSceneSettings((prev) => ({ ...prev, ...patch }));
    setSaveStatus("unsaved");
  }, []);

  const handleHierarchyChange = useCallback(
    (nodes: SceneHierarchyNode[], stats: ThreeDMeshStats | null) => {
      setHierarchyNodes(nodes);
      setMeshStats(stats);
    },
    []
  );

  const handleRenderModeChange = useCallback(
    (mode: ThreeDRenderMode) => {
      handleUpdateSceneSettings({ renderMode: mode });
    },
    [handleUpdateSceneSettings]
  );

  const handleToggleTheme = useCallback(() => {
    setThemeMode((prev) => {
      const next = prev === "dark" ? "light" : "dark";
      setSceneSettings((s) => ({
        ...s,
        backgroundMode: next === "dark" ? "dark-studio" : "light-studio",
        backgroundColor: next === "dark" ? "#0b111d" : "#e9eff6",
      }));
      return next;
    });
  }, []);

  // Project CRUD
  const handleCreateNewProject = async (customName?: string, folder?: string) => {
    try {
      const proj = await create3DProject({
        name: customName || `Astra 3D Project ${projects.length + 1}`,
        folder: folder || "General",
        sceneSettings,
      });
      setProjects((prev) => [proj, ...prev]);
      setActiveProject(proj);
      setProjectName(proj.name);
      setActiveSection("viewport");
      setSaveStatus("saved");
    } catch (err: any) {
      setErrorMsg(err?.message || "Could not create project.");
    }
  };

  const handleOpenProject = (proj: ThreeDProjectRecord) => {
    setActiveProject(proj);
    setProjectName(proj.name);
    if (proj.sceneSettings) {
      setSceneSettings((prev) => ({ ...prev, ...proj.sceneSettings }));
    }
    if (proj.activeModelId) {
      const match = savedModels.find((m) => m.id === proj.activeModelId);
      if (match) loadModelIntoWorkspace(match, true);
    }
    setActiveSection("viewport");
  };

  const handleRenameProject = async (projectId: string, name: string) => {
    try {
      const updated = await update3DProject(projectId, { name });
      setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      if (activeProject?.id === projectId) {
        setActiveProject(updated);
        setProjectName(updated.name);
      }
    } catch {}
  };

  const handleDuplicateProject = async (projectId: string) => {
    try {
      const dup = await duplicate3DProject(projectId);
      setProjects((prev) => [dup, ...prev]);
    } catch {}
  };

  const handleDeleteProject = async (projectId: string) => {
    try {
      await delete3DProject(projectId);
      setProjects((prev) => prev.filter((p) => p.id !== projectId));
      if (activeProject?.id === projectId) {
        setActiveProject(null);
      }
    } catch {}
  };

  // Model CRUD
  const handleRenameModel = async (modelId: string, title: string) => {
    try {
      const updated = await renameSavedThreeDModel(modelId, title);
      setSavedModels((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      if (activeModelRecord?.id === modelId) {
        setActiveModelRecord(updated);
        setActiveTitle(updated.title);
      }
    } catch {}
  };

  const handleDuplicateModel = async (modelId: string) => {
    try {
      const dup = await duplicateSavedThreeDModel(modelId);
      setSavedModels((prev) => [dup, ...prev]);
    } catch {}
  };

  const handleDeleteModel = async (modelId: string) => {
    try {
      await deleteSavedThreeDModel(modelId);
      setSavedModels((prev) => prev.filter((m) => m.id !== modelId));
      if (activeModelRecord?.id === modelId) {
        setActiveModelRecord(null);
      }
    } catch {}
  };

  // Uploads for Reference / Multi-View / Source Mesh / Assets Import
  const handleUploadReferenceFile = async (file: File) => {
    setErrorMsg(null);
    try {
      const res = await uploadThreeDReferenceImage(file);
      setReferencePreview(res.previewUrl);
      setReferenceDataUri(res.dataUri);
    } catch (err: any) {
      setErrorMsg(err?.message || "Reference image upload failed.");
    }
  };

  const handleUploadMultiViewSlot = async (slot: keyof ThreeDMultiViewImages, file: File) => {
    setErrorMsg(null);
    try {
      const res = await uploadThreeDReferenceImage(file);
      setMultiViewData((prev) => ({ ...prev, [slot]: res.dataUri }));
    } catch (err: any) {
      setErrorMsg(err?.message || "Multi-view image upload failed.");
    }
  };

  const handleUploadSourceMeshFile = async (file: File) => {
    setErrorMsg(null);
    try {
      const res = await uploadThreeDSourceMesh(file);
      setSourceMeshFileName(res.fileName);
      setSourceMeshFormat(res.format);
      setSourceMeshUrl(res.signedUrl);
    } catch (err: any) {
      setErrorMsg(err?.message || "Source mesh upload failed.");
    }
  };

  const handleImportLocalMeshFile = (file: File) => {
    const ext = file.name.split(".").pop()?.toLowerCase() as ThreeDFileFormat | undefined;
    if (!ext || !["glb", "gltf", "obj", "stl", "fbx", "ply"].includes(ext)) {
      setErrorMsg("Unsupported 3D file format.");
      return;
    }
    const blobUrl = URL.createObjectURL(file);
    createdBlobUrlsRef.current.push(blobUrl);
    setActiveSection("viewport");
    setActiveModelUrl(blobUrl);
    setActiveDownloadUrl(blobUrl);
    setActiveFormat(ext);
    setActiveModelRecord(null);
    setActiveTitle(file.name.replace(/\.[^.]+$/, ""));
    pushHistoryEntry({
      id: `local_${Date.now()}`,
      label: `Imported ${file.name}`,
      modelUrl: blobUrl,
      downloadUrl: blobUrl,
      format: ext,
      title: file.name,
      prompt: "",
      modelRecord: null,
      geminiSpec: null,
      inspectionReport: null,
      semanticValidation: null,
    });
  };

  // Prompt Enhancement
  const handleEnhancePrompt = async () => {
    if (!prompt.trim() || isEnhancingPrompt) return;
    setIsEnhancingPrompt(true);
    setErrorMsg(null);
    try {
      const res = await enhance3DPrompt({
        prompt: prompt.trim(),
        mode: promptMode === "ai-edit" ? "text-to-3d" : promptMode,
        referenceImageData: referenceDataUri || undefined,
      });
      setPrompt(res.enhancedPrompt);
      if (res.negativePrompt) setNegativePrompt(res.negativePrompt);
    } catch (err: any) {
      setErrorMsg(err?.message || "Prompt enhancement failed.");
    } finally {
      setIsEnhancingPrompt(false);
    }
  };

  // Primary Generation & AI Model Edit Runner
  const handleSubmitGenerate = async (
    overridePrompt?: string,
    overrideMode?: StudioPromptMode,
    overrideProvider?: ThreeDProviderId
  ) => {
    const effectiveMode = overrideMode || promptMode;
    const effectivePrompt = (overridePrompt ?? prompt).trim();
    const effectiveProvider = overrideProvider || provider;

    setErrorMsg(null);
    setActivityDismissed(false);

    if (effectiveMode === "ai-edit") {
      if (!effectivePrompt) {
        setErrorMsg("Describe the AI edit you want to apply to the current 3D model.");
        return;
      }
      setIsGenerating(true);
      setLiveProgress({
        engineId: "adi-astra-3d-ultra",
        jobId: `edit_${Date.now()}`,
        jobToken: "",
        status: "generating",
        progress: 0,
        indeterminateProgress: true,
        statusMessage: "Applying Gemini AI 3D Edit…",
        currentTool: "astra_model_editor",
        currentProvider: "astra-procedural",
        providerUsed: "astra-procedural",
        modelId: activeModelRecord?.id || "",
        mode: "text-to-3d",
        quality,
      });
      try {
        const res = await applyAi3DEdit({
          sourceModelId: activeModelRecord?.id,
          basePrompt: activeModelRecord?.prompt || activeTitle,
          editPrompt: effectivePrompt,
          selectedComponentName: selectedDetails?.name,
          quality,
          geminiSpec: activeGeminiSpec,
        });
        loadModelIntoWorkspace(res.modelRecord, true);
        setSavedModels((prev) => [res.modelRecord, ...prev.filter((m) => m.id !== res.modelRecord.id)]);
        setSessionHistory((prev) => [res.modelRecord, ...prev]);
        setLiveProgress(null);
        setMobileTab("none");
      } catch (err: any) {
        setErrorMsg(err?.message || "AI 3D edit failed.");
      } finally {
        setIsGenerating(false);
      }
      return;
    }

    if (effectiveMode === "text-to-3d" && !effectivePrompt) {
      setErrorMsg("Enter a 3D prompt to generate.");
      return;
    }
    if (effectiveMode === "image-to-3d" && !referenceDataUri) {
      setErrorMsg("Please upload a reference image for Image to 3D.");
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    lastAppliedPreviewUrlRef.current = null;
    activeJobRef.current = null;

    setActiveSection("viewport");
    setIsGenerating(true);
    setLiveProgress({
      engineId: "adi-astra-3d-ultra",
      jobId: "",
      jobToken: "",
      status: "queued",
      progress: 0,
      indeterminateProgress: true,
      statusMessage: "Submitting job to Adi Astra 3D Ultra…",
      currentTool: "astra_3d_planner",
      currentProvider: effectiveProvider,
      stages: [],
      executionLogs: [],
      previews: [],
      providerUsed: "astra-procedural",
      modelId: "",
      mode: effectiveMode,
      quality,
    });

    const combinedPrompt = negativePrompt.trim()
      ? `${effectivePrompt} (Avoid: ${negativePrompt.trim()})`
      : effectivePrompt;

    const allowPaid3D =
      effectiveProvider === "auto"
        ? allowPaidInAuto
        : effectiveProvider === "gemini-fal" ||
          effectiveProvider === "gemini-tripo" ||
          effectiveProvider === "fal" ||
          effectiveProvider === "tripo";

    try {
      const started = await startThreeDJob({
        mode: effectiveMode,
        prompt: combinedPrompt,
        referenceImageData: referenceDataUri || undefined,
        multiViewImages: effectiveMode === "multi-view-to-3d" ? multiViewData : undefined,
        sourceModelId: effectiveMode === "enhance-3d" && !sourceMeshUrl ? activeModelRecord?.id : undefined,
        sourceMeshUrl: effectiveMode === "enhance-3d" ? sourceMeshUrl || activeModelUrl || undefined : undefined,
        sourceMeshFormat: effectiveMode === "enhance-3d" ? sourceMeshFormat || activeFormat : undefined,
        provider: effectiveProvider,
        quality,
        allowPaid3D,
      });

      if (controller.signal.aborted) return;

      applyLiveProgressUpdate(started);
      if (started.jobId && started.status !== "completed") {
        saveActive3DJobRef({
          jobId: started.jobId,
          jobToken: started.jobToken,
          prompt: combinedPrompt,
          provider: effectiveProvider,
          quality,
          mode: effectiveMode,
          allowPaid3D,
          startedAt: Date.now(),
        });
      }

      const result =
        started.status === "completed"
          ? started
          : await streamThreeDJob(started.jobId, started.jobToken, {
              initialJob: started,
              signal: controller.signal,
              onProgress: applyLiveProgressUpdate,
            });

      finalizeCompletedJob(result);
    } catch (err: any) {
      clearActive3DJobRef();
      if (err instanceof ThreeDGenerationError) {
        if (err.cancelled) {
          setErrorMsg("3D generation was cancelled.");
        } else {
          setErrorMsg(err.message);
        }
        if (err.inspectionReport) setActiveInspection(err.inspectionReport);
        if (err.semanticValidation) setActiveSemantic(err.semanticValidation);
      } else if (err?.name !== "AbortError") {
        setErrorMsg(err?.message || "3D generation failed.");
      }
    } finally {
      setIsGenerating(false);
    }
  };

  const handleCancelGenerate = useCallback(() => {
    abortRef.current?.abort();
    clearActive3DJobRef();
    setIsGenerating(false);
    const target = activeJobRef.current || (liveProgress?.jobId ? { jobId: liveProgress.jobId, jobToken: liveProgress.jobToken } : null);
    if (target?.jobId) {
      void cancelThreeDJob(target.jobId, target.jobToken)
        .then((cancelledJob) => {
          applyLiveProgressUpdate(cancelledJob);
          setErrorMsg("3D generation was cancelled.");
        })
        .catch(() => {
          setErrorMsg("3D generation was cancelled.");
        });
    } else {
      setErrorMsg("3D generation was cancelled.");
    }
  }, [applyLiveProgressUpdate, liveProgress?.jobId, liveProgress?.jobToken]);

  const handleRetryGenerate = useCallback(async () => {
    const jobId = activeJobRef.current?.jobId || liveProgress?.jobId;
    const jobToken = activeJobRef.current?.jobToken || liveProgress?.jobToken;
    if (!jobId) {
      void handleSubmitGenerate();
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    lastAppliedPreviewUrlRef.current = null;
    setErrorMsg(null);
    setActivityDismissed(false);
    setIsGenerating(true);

    const allowPaid3D =
      provider === "auto"
        ? allowPaidInAuto
        : provider === "gemini-fal" ||
          provider === "gemini-tripo" ||
          provider === "fal" ||
          provider === "tripo";

    clearActive3DJobRef();

    try {
      const result = await retryThreeDJob(jobId, jobToken, {
        allowPaid3D,
        signal: controller.signal,
        onProgress: applyLiveProgressUpdate,
      });
      finalizeCompletedJob(result);
    } catch (err: any) {
      clearActive3DJobRef();
      if (err instanceof ThreeDGenerationError) {
        setErrorMsg(err.cancelled ? "3D generation was cancelled." : err.message);
        if (err.inspectionReport) setActiveInspection(err.inspectionReport);
        if (err.semanticValidation) setActiveSemantic(err.semanticValidation);
      } else if (err?.name !== "AbortError") {
        setErrorMsg(err?.message || "3D generation retry failed.");
      }
    } finally {
      setIsGenerating(false);
    }
  }, [
    allowPaidInAuto,
    applyLiveProgressUpdate,
    finalizeCompletedJob,
    liveProgress?.jobId,
    liveProgress?.jobToken,
    prompt,
    promptMode,
    provider,
    quality,
  ]);

  // Apply Material Library preset (plus real procedural texture maps)
  const handleApplyMaterialPreset = async (preset: MaterialPresetDefinition) => {
    setActiveSection("viewport");
    viewerRef.current?.updateObjectMaterial(selectedUuid, {
      colorHex: preset.colorHex,
      roughness: preset.roughness,
      metalness: preset.metalness,
      opacity: preset.opacity,
      emissiveIntensity: preset.emissiveIntensity,
      materialName: preset.name,
    });
    try {
      const maps = await generateProceduralTextureMaps({
        colorHex: preset.colorHex,
        roughness: preset.roughness,
        metalness: preset.metalness,
        opacity: preset.opacity,
        pattern: preset.pattern,
        resolution: 256,
      });
      viewerRef.current?.updateObjectMaterial(selectedUuid, {
        textures: {
          baseColorDataUri: maps.baseColorDataUri,
          normalDataUri: maps.normalDataUri,
          metallicRoughnessDataUri: maps.metallicRoughnessDataUri,
          repeatX: 2,
          repeatY: 2,
        },
      });
    } catch {}
  };

  const handleLaunchTemplate = (tpl: StudioTemplateDefinition, autoGenerate: boolean) => {
    setPrompt(tpl.prompt);
    setPromptMode("text-to-3d");
    setProvider(tpl.recommendedProvider);
    setQuality(tpl.recommendedQuality);
    setActiveSection("viewport");
    if (autoGenerate) {
      void handleSubmitGenerate(tpl.prompt, "text-to-3d", tpl.recommendedProvider);
    }
  };

  // Export Studio handlers
  const handleExportMesh = async (
    options: ExportSceneOptions,
    format: "glb" | "gltf" | "obj" | "stl"
  ) => {
    const safeName =
      (activeTitle || "adi-astra-3d-model")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "adi-astra-3d-model";

    const res = await viewerRef.current?.exportWithOptions(
      { ...options, selectedUuid },
      format
    );
    if (res) {
      triggerDownloadFromBlob(res.blob, `${safeName}.${res.fileExtension}`);
      return;
    }

    if (activeDownloadUrl && activeDownloadUrl.includes("/api/3d/models/")) {
      const a = document.createElement("a");
      a.href = buildModelDownloadUrl(activeDownloadUrl, format);
      a.download = `${safeName}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
  };

  const handleExportBlenderScript = () => {
    const safeName =
      (activeTitle || "adi-astra-3d-model")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "adi-astra-3d-model";

    if (activeBlenderScript) {
      triggerDownloadFromBlob(new Blob([activeBlenderScript], { type: "text/x-python" }), `${safeName}.py`);
    } else if (activeAvailableFormats?.bpy) {
      const a = document.createElement("a");
      a.href = activeAvailableFormats.bpy;
      a.download = `${safeName}.py`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
  };

  const handleShareModel = async (): Promise<string | null> => {
    if (!activeModelRecord?.id) return null;
    const res = await shareSavedThreeDModel(activeModelRecord.id);
    if (typeof window !== "undefined") {
      return `${window.location.origin}/?astraShare=${encodeURIComponent(res.token)}`;
    }
    return res.shareUrl;
  };

  const componentNames = useMemo(() => flattenHierarchyNames(hierarchyNodes), [hierarchyNodes]);

  if (!isOpen) return null;

  const activeProviderLabel =
    provider === "auto"
      ? "Auto Smart Router ($0 Local First)"
      : provider === "gemini-procedural"
      ? "Gemini Procedural 3D"
      : provider === "gemini-blender"
      ? "Gemini + Blender 3D"
      : provider === "gemini-fal"
      ? "Gemini + fal.ai Cloud"
      : "Gemini + Tripo Cloud";

  const renderViewportOverlays = (isMobile: boolean) => (
    <>
      {/* Left Floating Viewport Tools */}
      <div
        className={`absolute ${isMobile ? "top-2.5 left-2.5" : "top-3 left-3"} z-20 flex flex-col gap-1 p-1 rounded-xl bg-white/95 dark:bg-[#0d1322]/95 border border-slate-200 dark:border-slate-800 shadow-lg`}
      >
        {(
          [
            { id: "select", icon: Square, label: "Select (1)" },
            { id: "move", icon: Move, label: "Move (2)" },
            { id: "rotate", icon: RotateCw, label: "Rotate (3)" },
            { id: "scale", icon: Scale, label: "Scale (4)" },
          ] as const
        ).map((tool) => {
          const Icon = tool.icon;
          const active = activeTool === tool.id;
          return (
            <button
              key={tool.id}
              type="button"
              onClick={() => setActiveTool(tool.id)}
              title={tool.label}
              className={`${
                isMobile ? "w-10 h-10" : "w-8 h-8"
              } rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                active
                  ? "bg-gradient-to-br from-blue-600 to-cyan-500 text-white shadow-sm"
                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              }`}
            >
              <Icon className="w-4 h-4" />
            </button>
          );
        })}

        <div className="h-px bg-slate-200 dark:bg-slate-800 my-0.5" />

        <button
          type="button"
          onClick={() => viewerRef.current?.focusSelected()}
          disabled={!selectedUuid}
          title="Focus Selected (F)"
          className={`${
            isMobile ? "w-10 h-10" : "w-8 h-8"
          } rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 cursor-pointer`}
        >
          <Crosshair className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => {
            setIsolateSelected(false);
            viewerRef.current?.resetCamera();
          }}
          title="Reset Camera"
          className={`${
            isMobile ? "w-10 h-10" : "w-8 h-8"
          } rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer`}
        >
          <RotateCcw className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => setAutoRotate((v) => !v)}
          title={autoRotate ? "Pause Auto-Spin" : "Start Auto-Spin"}
          className={`${
            isMobile ? "w-10 h-10" : "w-8 h-8"
          } rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
            autoRotate
              ? "bg-cyan-500/20 text-cyan-600 dark:text-cyan-300"
              : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          }`}
        >
          <Compass className="w-4 h-4" />
        </button>
      </div>

      {/* Top-Right Camera View Presets + Projection + Grid/Ground/Axes */}
      <div
        className={`absolute ${
          isMobile ? "top-2.5 right-2.5 max-w-[72%]" : "top-3 right-3"
        } z-20 flex flex-wrap items-center justify-end gap-1.5`}
      >
        <div className="flex items-center gap-0.5 p-1 rounded-xl bg-white/95 dark:bg-[#0d1322]/95 border border-slate-200 dark:border-slate-800 shadow-lg">
          <button
            type="button"
            onClick={() =>
              handleUpdateSceneSettings({
                cameraProjection:
                  (sceneSettings.cameraProjection || "perspective") === "perspective"
                    ? "orthographic"
                    : "perspective",
              })
            }
            className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-blue-600 hover:text-white text-[10px] font-bold uppercase tracking-wider cursor-pointer whitespace-nowrap"
            title="Toggle Perspective / Orthographic Projection"
          >
            {(sceneSettings.cameraProjection || "perspective") === "perspective" ? "Persp" : "Ortho"}
          </button>

          {!isMobile &&
            (["iso", "front", "back", "left", "right", "top", "bottom"] as CameraPresetView[]).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setCameraViewPreset({ view: v, nonce: Date.now() })}
                className="px-1.5 py-1 rounded-md text-[10px] font-medium capitalize text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                {v}
              </button>
            ))}
        </div>

        {!isMobile && (
          <div className="flex items-center gap-0.5 p-1 rounded-xl bg-white/95 dark:bg-[#0d1322]/95 border border-slate-200 dark:border-slate-800 shadow-lg">
            <button
              type="button"
              onClick={() => handleUpdateSceneSettings({ gridVisible: !(sceneSettings.gridVisible ?? true) })}
              title="Toggle Grid"
              className={`p-1.5 rounded-lg cursor-pointer ${
                sceneSettings.gridVisible ?? true
                  ? "bg-cyan-500/20 text-cyan-600 dark:text-cyan-300"
                  : "text-slate-500 dark:text-slate-400"
              }`}
            >
              <Grid3x3 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() =>
                handleUpdateSceneSettings({ groundPlaneVisible: !(sceneSettings.groundPlaneVisible ?? false) })
              }
              title="Toggle Ground Plane"
              className={`p-1.5 rounded-lg cursor-pointer ${
                sceneSettings.groundPlaneVisible
                  ? "bg-cyan-500/20 text-cyan-600 dark:text-cyan-300"
                  : "text-slate-500 dark:text-slate-400"
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => handleUpdateSceneSettings({ axesVisible: !(sceneSettings.axesVisible ?? false) })}
              title="Toggle XYZ Axes"
              className={`p-1.5 rounded-lg cursor-pointer ${
                sceneSettings.axesVisible
                  ? "bg-cyan-500/20 text-cyan-600 dark:text-cyan-300"
                  : "text-slate-500 dark:text-slate-400"
              }`}
            >
              <Axis3d className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Bottom-Left Compact Telemetry Readout */}
      {meshStats && (
        <div className="absolute bottom-3 left-3 z-20 hidden sm:flex items-center gap-2 px-2.5 py-1 rounded-lg bg-white/95 dark:bg-[#0d1322]/95 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300 shadow-md tabular-nums">
          <Box className="w-3 h-3 text-cyan-500 shrink-0" />
          <span className="font-semibold truncate max-w-[160px]">{activeTitle}</span>
          <span className="text-slate-400">·</span>
          <span>{meshStats.meshCount} parts</span>
          <span className="text-slate-400">·</span>
          <span>{meshStats.triangleCount.toLocaleString()} tris</span>
          <span className="text-slate-400">·</span>
          <span>
            {meshStats.boundsSize[0]}×{meshStats.boundsSize[1]}×{meshStats.boundsSize[2]}m
          </span>
        </div>
      )}

      {/* Floating Non-Blocking Live Activity Card (keeps WebGL interactive) */}
      {!activityDismissed && (isGenerating || liveProgress || errorMsg) && (
        <GenerationActivityCard
          isMobile={isMobile}
          isGenerating={isGenerating}
          progress={liveProgress}
          errorMsg={errorMsg}
          elapsedSeconds={elapsedSeconds}
          activePreviewUrl={activeModelUrl}
          onSelectPreviewUrl={(url) => {
            suppressNextMutationSnapshotRef.current = true;
            setActiveModelUrl(url);
            setActiveDownloadUrl(url);
            setActiveFormat("glb");
            window.setTimeout(() => {
              suppressNextMutationSnapshotRef.current = false;
            }, 300);
          }}
          onCancel={handleCancelGenerate}
          onRetry={() => void handleRetryGenerate()}
          onDismiss={() => setActivityDismissed(true)}
        />
      )}

      {/* Desktop Dock Collapse Button */}
      {!isMobile && (
        <button
          type="button"
          onClick={() => setDockCollapsed((v) => !v)}
          className="absolute bottom-3 right-3 z-20 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/95 dark:bg-[#0d1322]/95 border border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-700 dark:text-slate-200 shadow-md cursor-pointer"
          title={dockCollapsed ? "Show AI Creation Dock" : "Maximize 3D Viewport"}
        >
          {dockCollapsed ? <PanelBottomOpen className="w-3.5 h-3.5" /> : <PanelBottomClose className="w-3.5 h-3.5" />}
          <span>{dockCollapsed ? "AI Generator" : "Hide Dock"}</span>
        </button>
      )}
    </>
  );

  return (
    <div
      className={`fixed inset-0 z-[220] flex flex-col overflow-hidden ${
        themeMode === "dark" ? "dark bg-[#070b14] text-slate-100" : "bg-slate-50 text-slate-900"
      }`}
    >
      <StudioTopBar
        projectName={projectName}
        onProjectNameChange={handleProjectNameChange}
        saveStatus={saveStatus}
        saveError={saveError}
        onSave={() => void handleSave()}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={handleUndo}
        onRedo={handleRedo}
        renderMode={sceneSettings.renderMode || "material"}
        onRenderModeChange={(m) => handleUpdateSceneSettings({ renderMode: m })}
        copilotOpen={copilotOpen}
        onToggleCopilot={() => setCopilotOpen((v) => !v)}
        sidebarOpen={!sidebarCollapsed}
        onToggleSidebar={() => setSidebarCollapsed((v) => !v)}
        themeMode={themeMode}
        onToggleTheme={handleToggleTheme}
        hasModel={Boolean(activeModelUrl)}
        canShare={Boolean(activeModelRecord?.id)}
        onShare={handleShareModel}
        onOpenExport={() => setExportModalOpen(true)}
        onClose={onClose}
        activeProviderLabel={activeProviderLabel}
      />

      {/* DESKTOP STUDIO WORKSPACE (>= 1024px) */}
      <div className="hidden lg:flex flex-1 min-h-0 overflow-hidden">
        <StudioSidebar
          collapsed={sidebarCollapsed}
          activeSection={activeSection}
          onSelectSection={(sec) => setActiveSection(sec)}
          onCreateNewProject={() => void handleCreateNewProject()}
          recentProjects={projects}
          activeProjectId={activeProject?.id || null}
          onOpenProject={handleOpenProject}
          onDuplicateProject={(id) => void handleDuplicateProject(id)}
          onDeleteProject={(id) => void handleDeleteProject(id)}
          savedModelsCount={savedModels.length}
          historyCount={sessionHistory.length}
        />

        {/* Center Canvas / Workspace */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          {activeSection === "viewport" ? (
            <>
              <div className="relative flex-1 min-h-0">
                {isDesktop && (
                  <React.Suspense fallback={<ViewportLoadingFallback isDark={themeMode === "dark"} />}>
                    <ThreeDViewer
                      ref={viewerRef}
                      studioMode
                      themeMode={themeMode}
                      heightClass="h-full"
                      prompt={prompt}
                      modelUrl={activeModelUrl}
                      downloadUrl={activeDownloadUrl}
                      fileFormat={activeFormat}
                      availableFormats={activeAvailableFormats}
                      blenderScript={activeBlenderScript}
                      quality={quality}
                      externalProgress={liveProgress}
                      isGeneratingExternal={isGenerating}
                      externalError={errorMsg}
                      progressiveJobKey={liveProgress?.jobId || activeModelRecord?.id || null}
                      activeTool={activeTool}
                      renderMode={sceneSettings.renderMode || "material"}
                      onRenderModeChange={handleRenderModeChange}
                      cameraProjection={sceneSettings.cameraProjection || "perspective"}
                      cameraViewPreset={cameraViewPreset}
                      showGrid={sceneSettings.gridVisible ?? true}
                      showGroundPlane={sceneSettings.groundPlaneVisible ?? false}
                      showAxes={sceneSettings.axesVisible ?? false}
                      autoRotate={autoRotate}
                      envIntensity={sceneSettings.envIntensity ?? 1.0}
                      shadowIntensity={sceneSettings.shadowIntensity ?? 0.48}
                      bgColorOverride={
                        sceneSettings.backgroundMode === "custom" ? sceneSettings.backgroundColor || null : null
                      }
                      selectedUuid={selectedUuid}
                      onSelectUuid={setSelectedUuid}
                      isolateSelected={isolateSelected}
                      onHierarchyChange={handleHierarchyChange}
                      onSelectionDetailsChange={setSelectedDetails}
                      onSceneMutated={handleSceneMutated}
                    />
                  </React.Suspense>
                )}
                {renderViewportOverlays(false)}
              </div>

              {!dockCollapsed && (
                <AiGenerationDock
                  mode={promptMode}
                  onModeChange={setPromptMode}
                  prompt={prompt}
                  onPromptChange={setPrompt}
                  negativePrompt={negativePrompt}
                  onNegativePromptChange={setNegativePrompt}
                  provider={provider}
                  onProviderChange={setProvider}
                  quality={quality}
                  onQualityChange={setQuality}
                  capabilities={capabilities}
                  referencePreview={referencePreview}
                  onUploadReferenceFile={(f) => void handleUploadReferenceFile(f)}
                  onClearReference={() => {
                    setReferencePreview(null);
                    setReferenceDataUri(null);
                  }}
                  multiView={multiViewData}
                  onUploadMultiViewSlot={(slot, f) => void handleUploadMultiViewSlot(slot, f)}
                  sourceMeshFileName={sourceMeshFileName}
                  sourceMeshFormat={sourceMeshFormat}
                  onUploadSourceMeshFile={(f) => void handleUploadSourceMeshFile(f)}
                  hasActiveModel={Boolean(activeModelUrl)}
                  selectedComponentName={selectedDetails?.name}
                  isGenerating={isGenerating}
                  isEnhancingPrompt={isEnhancingPrompt}
                  onEnhancePrompt={() => void handleEnhancePrompt()}
                  onSubmitGenerate={() => void handleSubmitGenerate()}
                  onCancelGenerate={handleCancelGenerate}
                  liveProgress={liveProgress}
                  elapsedSeconds={elapsedSeconds}
                  errorMsg={errorMsg}
                  allowPaidInAuto={allowPaidInAuto}
                  onAllowPaidInAutoChange={setAllowPaidInAuto}
                  activityDismissed={activityDismissed}
                  onReopenActivity={() => setActivityDismissed(false)}
                />
              )}
            </>
          ) : (
            <StudioWorkspaceViews
              section={activeSection}
              onReturnToViewport={() => setActiveSection("viewport")}
              projects={projects}
              activeProjectId={activeProject?.id || null}
              onCreateProject={(n, f) => void handleCreateNewProject(n, f)}
              onOpenProject={handleOpenProject}
              onRenameProject={(id, n) => void handleRenameProject(id, n)}
              onDuplicateProject={(id) => void handleDuplicateProject(id)}
              onDeleteProject={(id) => void handleDeleteProject(id)}
              savedModels={savedModels}
              sessionHistory={sessionHistory}
              onLoadModel={(m) => loadModelIntoWorkspace(m, true)}
              onRenameModel={(id, t) => void handleRenameModel(id, t)}
              onDuplicateModel={(id) => void handleDuplicateModel(id)}
              onDeleteModel={(id) => void handleDeleteModel(id)}
              onApplyMaterialPreset={(p) => void handleApplyMaterialPreset(p)}
              hasSelectedObject={Boolean(selectedDetails)}
              selectedObjectName={selectedDetails?.name}
              hasActiveModel={Boolean(activeModelUrl)}
              onLaunchTemplate={handleLaunchTemplate}
              onImportLocalMeshFile={handleImportLocalMeshFile}
              capabilities={capabilities}
              themeMode={themeMode}
              onToggleTheme={handleToggleTheme}
              sceneSettings={sceneSettings}
              onUpdateSceneSettings={handleUpdateSceneSettings}
            />
          )}
        </main>

        {/* Right Split Hierarchy + Contextual Inspector */}
        {activeSection === "viewport" && (
          <aside className="w-72 xl:w-80 shrink-0 border-l border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0b101d] flex flex-col min-h-0">
            <div className="h-[40%] min-h-[180px] border-b border-slate-200 dark:border-slate-800/90 flex flex-col min-h-0">
              <ObjectHierarchyPanel
                nodes={hierarchyNodes}
                selectedUuid={selectedUuid}
                isolateSelected={isolateSelected}
                onSelect={setSelectedUuid}
                onFocusSelected={() => viewerRef.current?.focusSelected()}
                onToggleIsolate={() => setIsolateSelected((v) => !v)}
                onToggleVisible={(uuid, vis) => viewerRef.current?.setObjectVisible(uuid, vis)}
                onToggleLocked={(uuid, locked) => viewerRef.current?.setObjectLocked(uuid, locked)}
                onRename={(uuid, name) => viewerRef.current?.renameObject(uuid, name)}
                onDuplicate={(uuid) => viewerRef.current?.duplicateObject(uuid)}
                onDelete={(uuid) => viewerRef.current?.deleteObject(uuid)}
              />
            </div>

            <div className="flex-1 min-h-0">
              <RightInspectorPanel
                selectedDetails={selectedDetails}
                meshStats={meshStats}
                sceneSettings={sceneSettings}
                onUpdateSceneSettings={handleUpdateSceneSettings}
                onUpdateTransform={(uuid, pos, rot, scale) =>
                  viewerRef.current?.setObjectTransform(uuid, pos, rot, scale)
                }
                onUpdateMaterial={(uuid, patch) => viewerRef.current?.updateObjectMaterial(uuid, patch)}
                onToggleVisible={(uuid, vis) => viewerRef.current?.setObjectVisible(uuid, vis)}
                onToggleLocked={(uuid, locked) => viewerRef.current?.setObjectLocked(uuid, locked)}
                onFocusSelected={() => viewerRef.current?.focusSelected()}
                inspectionReport={activeInspection}
                semanticValidation={activeSemantic}
                pipelineTelemetry={activeModelRecord?.pipelineTelemetry || liveProgress?.pipelineTelemetry || null}
              />
            </div>
          </aside>
        )}

        {/* Astra AI Copilot Slide-In Panel */}
        {copilotOpen && (
          <div className="w-80 shrink-0 h-full min-h-0">
            <AstraCopilotDrawer
              isOpen={copilotOpen}
              onClose={() => setCopilotOpen(false)}
              prompt={prompt}
              mode={promptMode === "ai-edit" ? "text-to-3d" : promptMode}
              provider={provider}
              quality={quality}
              modelTitle={activeTitle}
              selectedComponentName={selectedDetails?.name}
              componentNames={componentNames}
              geminiSpec={activeGeminiSpec}
              inspectionReport={activeInspection}
              semanticValidation={activeSemantic}
              onExecuteAction={(act) => {
                if (act.type === "apply_prompt") {
                  setPrompt(act.payload);
                  setPromptMode("text-to-3d");
                } else if (act.type === "ai_edit") {
                  setPrompt(act.payload);
                  setPromptMode("ai-edit");
                } else if (act.type === "switch_provider") {
                  setProvider(act.payload as ThreeDProviderId);
                } else if (act.type === "apply_material") {
                  try {
                    const parsed = JSON.parse(act.payload);
                    viewerRef.current?.updateObjectMaterial(selectedUuid, parsed);
                  } catch {
                    setPrompt(act.payload);
                    setPromptMode("ai-edit");
                  }
                }
              }}
            />
          </div>
        )}
      </div>

      {/* PURPOSE-BUILT MOBILE STUDIO (< 1024px) */}
      <div className="flex lg:hidden flex-1 flex-col min-h-0 relative overflow-hidden">
        <div className="relative flex-1 min-h-0">
          {activeSection === "viewport" ? (
            <>
              {!isDesktop && (
                <React.Suspense fallback={<ViewportLoadingFallback isDark={themeMode === "dark"} />}>
                  <ThreeDViewer
                    ref={viewerRef}
                    studioMode
                    themeMode={themeMode}
                    heightClass="h-full"
                    prompt={prompt}
                    modelUrl={activeModelUrl}
                    downloadUrl={activeDownloadUrl}
                    fileFormat={activeFormat}
                    availableFormats={activeAvailableFormats}
                    blenderScript={activeBlenderScript}
                    quality={quality}
                    externalProgress={liveProgress}
                    isGeneratingExternal={isGenerating}
                    externalError={errorMsg}
                    progressiveJobKey={liveProgress?.jobId || activeModelRecord?.id || null}
                    activeTool={activeTool}
                    renderMode={sceneSettings.renderMode || "material"}
                    onRenderModeChange={handleRenderModeChange}
                    cameraProjection={sceneSettings.cameraProjection || "perspective"}
                    cameraViewPreset={cameraViewPreset}
                    showGrid={sceneSettings.gridVisible ?? true}
                    showGroundPlane={sceneSettings.groundPlaneVisible ?? false}
                    showAxes={sceneSettings.axesVisible ?? false}
                    autoRotate={autoRotate}
                    envIntensity={sceneSettings.envIntensity ?? 1.0}
                    shadowIntensity={sceneSettings.shadowIntensity ?? 0.48}
                    bgColorOverride={
                      sceneSettings.backgroundMode === "custom" ? sceneSettings.backgroundColor || null : null
                    }
                    selectedUuid={selectedUuid}
                    onSelectUuid={setSelectedUuid}
                    isolateSelected={isolateSelected}
                    onHierarchyChange={handleHierarchyChange}
                    onSelectionDetailsChange={setSelectedDetails}
                    onSceneMutated={handleSceneMutated}
                  />
                </React.Suspense>
              )}
              {renderViewportOverlays(true)}
            </>
          ) : (
            <StudioWorkspaceViews
              section={activeSection}
              onReturnToViewport={() => setActiveSection("viewport")}
              projects={projects}
              activeProjectId={activeProject?.id || null}
              onCreateProject={(n, f) => void handleCreateNewProject(n, f)}
              onOpenProject={handleOpenProject}
              onRenameProject={(id, n) => void handleRenameProject(id, n)}
              onDuplicateProject={(id) => void handleDuplicateProject(id)}
              onDeleteProject={(id) => void handleDeleteProject(id)}
              savedModels={savedModels}
              sessionHistory={sessionHistory}
              onLoadModel={(m) => loadModelIntoWorkspace(m, true)}
              onRenameModel={(id, t) => void handleRenameModel(id, t)}
              onDuplicateModel={(id) => void handleDuplicateModel(id)}
              onDeleteModel={(id) => void handleDeleteModel(id)}
              onApplyMaterialPreset={(p) => void handleApplyMaterialPreset(p)}
              hasSelectedObject={Boolean(selectedDetails)}
              selectedObjectName={selectedDetails?.name}
              hasActiveModel={Boolean(activeModelUrl)}
              onLaunchTemplate={handleLaunchTemplate}
              onImportLocalMeshFile={handleImportLocalMeshFile}
              capabilities={capabilities}
              themeMode={themeMode}
              onToggleTheme={handleToggleTheme}
              sceneSettings={sceneSettings}
              onUpdateSceneSettings={handleUpdateSceneSettings}
            />
          )}
        </div>

        {/* Mobile Slide-Up Bottom Sheet */}
        {mobileTab !== "none" && (
          <div className="absolute inset-x-0 bottom-14 z-30 max-h-[65vh] flex flex-col rounded-t-2xl bg-white dark:bg-[#0b101d] border-t border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                {mobileTab === "create"
                  ? "Create & Generate 3D"
                  : mobileTab === "view"
                  ? "View & Workspaces"
                  : mobileTab === "tree"
                  ? "Object Hierarchy"
                  : mobileTab === "inspect"
                  ? "Inspector & Materials"
                  : "Astra AI Copilot"}
              </span>
              <button
                type="button"
                onClick={() => setMobileTab("none")}
                className="min-w-[44px] min-h-[36px] flex items-center justify-end text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto custom-scrollbar min-h-0">
              {mobileTab === "create" && (
                <AiGenerationDock
                  mode={promptMode}
                  onModeChange={setPromptMode}
                  prompt={prompt}
                  onPromptChange={setPrompt}
                  negativePrompt={negativePrompt}
                  onNegativePromptChange={setNegativePrompt}
                  provider={provider}
                  onProviderChange={setProvider}
                  quality={quality}
                  onQualityChange={setQuality}
                  capabilities={capabilities}
                  referencePreview={referencePreview}
                  onUploadReferenceFile={(f) => void handleUploadReferenceFile(f)}
                  onClearReference={() => {
                    setReferencePreview(null);
                    setReferenceDataUri(null);
                  }}
                  multiView={multiViewData}
                  onUploadMultiViewSlot={(slot, f) => void handleUploadMultiViewSlot(slot, f)}
                  sourceMeshFileName={sourceMeshFileName}
                  sourceMeshFormat={sourceMeshFormat}
                  onUploadSourceMeshFile={(f) => void handleUploadSourceMeshFile(f)}
                  hasActiveModel={Boolean(activeModelUrl)}
                  selectedComponentName={selectedDetails?.name}
                  isGenerating={isGenerating}
                  isEnhancingPrompt={isEnhancingPrompt}
                  onEnhancePrompt={() => void handleEnhancePrompt()}
                  onSubmitGenerate={() => void handleSubmitGenerate()}
                  onCancelGenerate={handleCancelGenerate}
                  liveProgress={liveProgress}
                  elapsedSeconds={elapsedSeconds}
                  errorMsg={errorMsg}
                  allowPaidInAuto={allowPaidInAuto}
                  onAllowPaidInAutoChange={setAllowPaidInAuto}
                  activityDismissed={activityDismissed}
                  onReopenActivity={() => setActivityDismissed(false)}
                />
              )}

              {mobileTab === "view" && (
                <div className="p-4 space-y-4 text-xs">
                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold uppercase text-slate-400">Display Mode</div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(["material", "solid", "wireframe", "rendered", "xray"] as ThreeDRenderMode[]).map((rm) => (
                        <button
                          key={rm}
                          type="button"
                          onClick={() => handleUpdateSceneSettings({ renderMode: rm })}
                          className={`min-h-[44px] rounded-xl border font-semibold capitalize cursor-pointer ${
                            (sceneSettings.renderMode || "material") === rm
                              ? "border-cyan-500 bg-cyan-500/15 text-blue-700 dark:text-cyan-300"
                              : "border-slate-200 dark:border-slate-800"
                          }`}
                        >
                          {rm}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold uppercase text-slate-400">Camera Views</div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {(["iso", "front", "back", "left", "right", "top", "bottom"] as CameraPresetView[]).map((v) => (
                        <button
                          key={v}
                          type="button"
                          onClick={() => {
                            setCameraViewPreset({ view: v, nonce: Date.now() });
                            setMobileTab("none");
                          }}
                          className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-800 font-medium capitalize cursor-pointer"
                        >
                          {v}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold uppercase text-slate-400">Workspace Sections</div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(
                        [
                          { id: "viewport", label: "3D Viewport" },
                          { id: "home", label: "Home" },
                          { id: "projects", label: "My Projects" },
                          { id: "models", label: "My 3D Models" },
                          { id: "materials", label: "Materials Library" },
                          { id: "templates", label: "Templates" },
                          { id: "assets", label: "Import Asset" },
                          { id: "settings", label: "Settings" },
                        ] as const
                      ).map((sec) => (
                        <button
                          key={sec.id}
                          type="button"
                          onClick={() => {
                            setActiveSection(sec.id);
                            setMobileTab("none");
                          }}
                          className={`min-h-[44px] px-3 rounded-xl border font-semibold text-left cursor-pointer ${
                            activeSection === sec.id
                              ? "border-blue-500 bg-blue-500/15 text-blue-700 dark:text-cyan-300"
                              : "border-slate-200 dark:border-slate-800"
                          }`}
                        >
                          {sec.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {mobileTab === "tree" && (
                <div className="h-[52vh]">
                  <ObjectHierarchyPanel
                    nodes={hierarchyNodes}
                    selectedUuid={selectedUuid}
                    isolateSelected={isolateSelected}
                    onSelect={setSelectedUuid}
                    onFocusSelected={() => viewerRef.current?.focusSelected()}
                    onToggleIsolate={() => setIsolateSelected((v) => !v)}
                    onToggleVisible={(uuid, vis) => viewerRef.current?.setObjectVisible(uuid, vis)}
                    onToggleLocked={(uuid, locked) => viewerRef.current?.setObjectLocked(uuid, locked)}
                    onRename={(uuid, name) => viewerRef.current?.renameObject(uuid, name)}
                    onDuplicate={(uuid) => viewerRef.current?.duplicateObject(uuid)}
                    onDelete={(uuid) => viewerRef.current?.deleteObject(uuid)}
                  />
                </div>
              )}

              {mobileTab === "inspect" && (
                <RightInspectorPanel
                  selectedDetails={selectedDetails}
                  meshStats={meshStats}
                  sceneSettings={sceneSettings}
                  onUpdateSceneSettings={handleUpdateSceneSettings}
                  onUpdateTransform={(uuid, pos, rot, scale) =>
                    viewerRef.current?.setObjectTransform(uuid, pos, rot, scale)
                  }
                  onUpdateMaterial={(uuid, patch) => viewerRef.current?.updateObjectMaterial(uuid, patch)}
                  onToggleVisible={(uuid, vis) => viewerRef.current?.setObjectVisible(uuid, vis)}
                  onToggleLocked={(uuid, locked) => viewerRef.current?.setObjectLocked(uuid, locked)}
                  onFocusSelected={() => viewerRef.current?.focusSelected()}
                  inspectionReport={activeInspection}
                  semanticValidation={activeSemantic}
                  pipelineTelemetry={activeModelRecord?.pipelineTelemetry || liveProgress?.pipelineTelemetry || null}
                />
              )}

              {mobileTab === "copilot" && (
                <div className="h-[55vh]">
                  <AstraCopilotDrawer
                    isOpen
                    onClose={() => setMobileTab("none")}
                    prompt={prompt}
                    mode={promptMode === "ai-edit" ? "text-to-3d" : promptMode}
                    provider={provider}
                    quality={quality}
                    modelTitle={activeTitle}
                    selectedComponentName={selectedDetails?.name}
                    componentNames={componentNames}
                    geminiSpec={activeGeminiSpec}
                    inspectionReport={activeInspection}
                    semanticValidation={activeSemantic}
                    onExecuteAction={(act) => {
                      if (act.type === "apply_prompt") {
                        setPrompt(act.payload);
                        setPromptMode("text-to-3d");
                        setMobileTab("create");
                      } else if (act.type === "ai_edit") {
                        setPrompt(act.payload);
                        setPromptMode("ai-edit");
                        setMobileTab("create");
                      } else if (act.type === "switch_provider") {
                        setProvider(act.payload as ThreeDProviderId);
                      }
                    }}
                  />
                </div>
              )}
            </div>
          </div>
        )}

        {/* Mobile Bottom Tab Navigation (5 tabs, >=44px tap targets) */}
        <nav className="h-14 shrink-0 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0a0f1c] grid grid-cols-5 items-center z-40">
          {(
            [
              { id: "create", label: "Create", icon: Wand2 },
              { id: "view", label: "View", icon: Maximize },
              { id: "tree", label: "Tree", icon: FolderKanban },
              { id: "inspect", label: "Inspect", icon: Sliders },
              { id: "copilot", label: "Copilot", icon: Sparkles },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = mobileTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setMobileTab((prev) => (prev === t.id ? "none" : t.id))}
                className={`min-h-[44px] h-full flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold cursor-pointer ${
                  active ? "text-blue-600 dark:text-cyan-400" : "text-slate-500 dark:text-slate-400"
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Export Studio Modal */}
      <ExportStudioModal
        isOpen={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        modelTitle={activeTitle}
        meshStats={meshStats}
        selectedName={selectedDetails?.name}
        hasSelected={Boolean(selectedUuid)}
        blenderScript={activeBlenderScript}
        availableFormats={activeAvailableFormats}
        onExportMesh={handleExportMesh}
        onExportBlenderScript={handleExportBlenderScript}
      />
    </div>
  );
}

export default ThreeDStudioModal;
