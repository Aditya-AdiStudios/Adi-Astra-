import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  X,
  Upload,
  RefreshCw,
  Download,
  BookmarkCheck,
  BookmarkPlus,
  ArrowLeftRight,
  Wand2,
  Trash2,
  History,
  AlertCircle,
  Loader2,
  SlidersHorizontal,
  Shuffle,
  Image as ImageIcon,
} from "lucide-react";
import { apiFetch } from "../config/api";
import {
  CLOUDFLARE_IMAGE_MODELS,
  FLUX2_ASPECT_RATIO_PRESETS,
  FLUX2_FIXED_STEPS,
  FLUX2_MAX_DIMENSION,
  FLUX2_MAX_REFERENCE_IMAGES,
  FLUX2_MIN_DIMENSION,
  estimateFlux2Neurons,
  resolveFlux2PresetDimensions,
  validateFlux2Dimensions,
} from "../shared/cloudflareModels";
import {
  ImageGenerationService,
  type ImageProviderResult,
} from "../services/imageProviders";
import { resolveMediaUrl } from "../services/mediaStorage";
import { prepareCloudflareReferenceImage } from "../utils/cloudflareImagePrep";
import type { ChatSession } from "../types";

export interface ImageStudioModalProps {
  isOpen: boolean;
  onClose: () => void;
  isDarkMode: boolean;
  sessions: ChatSession[];
  selectedProvider: string;
  onSelectProvider: (id: string) => void;
  onSaveToHistory: (result: ImageProviderResult, prompt: string, modeLabel: string) => Promise<void> | void;
  initialMode?: "generate" | "edit";
  initialReferenceUrl?: string;
}

interface StudioReferenceSlot {
  id: string;
  dataUrl: string;
  mimeType: string;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  wasResized: boolean;
  fileName: string;
}

interface HistoryImageCandidate {
  id: string;
  rawUrl: string;
  resolvedUrl: string;
  sessionTitle: string;
  timestamp: number;
}

const EDIT_PROMPT_SUGGESTIONS = [
  "Keep the subject from Image 1 intact and change the background to a golden sunset mountain overlook",
  "Combine the character from Image 1 into the lighting and environment of Image 2",
  "Transform the style into a detailed watercolor architectural illustration while preserving proportions",
  "Add soft studio rim lighting and subtle atmospheric fog",
];

function extractHistoryImages(sessions: ChatSession[]): Array<{ id: string; rawUrl: string; sessionTitle: string; timestamp: number }> {
  const seen = new Set<string>();
  const items: Array<{ id: string; rawUrl: string; sessionTitle: string; timestamp: number }> = [];

  for (const session of sessions) {
    if (!session || session.isTemporary) continue;
    const msgs = Array.isArray(session.messages) ? session.messages : [];
    for (let mIdx = msgs.length - 1; mIdx >= 0; mIdx--) {
      const msg = msgs[mIdx];
      const ts = msg.timestamp ? new Date(msg.timestamp).getTime() : Date.now();
      const candidates: string[] = [];
      if (Array.isArray(msg.generatedImages)) candidates.push(...msg.generatedImages);
      if (Array.isArray(msg.attachments)) {
        for (const att of msg.attachments) {
          if (typeof att === "string" && (att.startsWith("data:image/") || att.startsWith("http") || att.startsWith("idb-") || /\.(png|jpe?g|webp)$/i.test(att))) {
            candidates.push(att);
          }
        }
      }
      for (const rawUrl of candidates) {
        if (!rawUrl || seen.has(rawUrl)) continue;
        if (rawUrl.startsWith("data:image/svg+xml")) continue;
        seen.add(rawUrl);
        items.push({
          id: `${session.id}_${mIdx}_${items.length}`,
          rawUrl,
          sessionTitle: session.title || "Adi AI Session",
          timestamp: Number.isFinite(ts) ? ts : Date.now(),
        });
        if (items.length >= 24) return items;
      }
    }
  }
  return items;
}

export const ImageStudioModal: React.FC<ImageStudioModalProps> = ({
  isOpen,
  onClose,
  isDarkMode,
  sessions,
  selectedProvider,
  onSelectProvider,
  onSaveToHistory,
  initialMode,
  initialReferenceUrl,
}) => {
  const activeCfModelId: "cloudflare-flux" | "cloudflare-flux-2-klein-4b" =
    selectedProvider === "cloudflare-flux" ? "cloudflare-flux" : "cloudflare-flux-2-klein-4b";

  const [mode, setMode] = useState<"generate" | "edit">(initialMode || "generate");
  const [prompt, setPrompt] = useState("");
  const [schnellSteps, setSchnellSteps] = useState<number>(4);

  // FLUX.2 Klein 4B ratio & custom dimensions state
  const [selectedPreset, setSelectedPreset] = useState<string>("1:1");
  const [customWidth, setCustomWidth] = useState<string>("1024");
  const [customHeight, setCustomHeight] = useState<string>("1024");
  const [guidanceInput, setGuidanceInput] = useState<string>("");
  const [seedInput, setSeedInput] = useState<string>("");
  const [showAdvanced, setShowAdvanced] = useState<boolean>(false);

  // Reference images (up to 4 for FLUX.2 Klein 4B)
  const [referenceSlots, setReferenceSlots] = useState<StudioReferenceSlot[]>([]);
  const [isPreparingRef, setIsPreparingRef] = useState(false);
  const [showHistoryPicker, setShowHistoryPicker] = useState(false);
  const [historyItems, setHistoryItems] = useState<HistoryImageCandidate[]>([]);

  // Live status, generation, and output state
  const [cfStatusMap, setCfStatusMap] = useState<any>(null);
  const [statusLoading, setStatusLoading] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<ImageProviderResult | null>(null);
  const [resultNaturalDims, setResultNaturalDims] = useState<{ width: number; height: number } | null>(null);
  const [isSavingHistory, setIsSavingHistory] = useState(false);
  const [savedToHistory, setSavedToHistory] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageServiceRef = useRef<ImageGenerationService | null>(null);
  if (!imageServiceRef.current) {
    imageServiceRef.current = new ImageGenerationService(null);
  }

  const fetchStatus = async () => {
    setStatusLoading(true);
    try {
      const res = await apiFetch("/api/image/cloudflare/status");
      if (res.ok) {
        const data = await res.json();
        setCfStatusMap(data);
      }
    } catch {
      // Ignore network hiccup
    } finally {
      setStatusLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    fetchStatus();
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (initialMode) setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    if (!isOpen || !initialReferenceUrl) return;
    let cancelled = false;
    setIsPreparingRef(true);
    prepareCloudflareReferenceImage(initialReferenceUrl, 511)
      .then((prep) => {
        if (cancelled) return;
        setReferenceSlots([
          {
            id: `ref_${Date.now()}`,
            ...prep,
          },
        ]);
        setMode("edit");
        onSelectProvider("cloudflare-flux-2-klein-4b");
      })
      .catch((err) => {
        if (!cancelled) setErrorMsg(err?.message || "Failed to load reference image.");
      })
      .finally(() => {
        if (!cancelled) setIsPreparingRef(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, initialReferenceUrl, onSelectProvider]);

  useEffect(() => {
    if (!isOpen || !showHistoryPicker) return;
    let cancelled = false;
    const rawList = extractHistoryImages(sessions);
    Promise.all(
      rawList.map(async (item) => {
        try {
          const resolvedUrl = await resolveMediaUrl(item.rawUrl);
          return { ...item, resolvedUrl: resolvedUrl || item.rawUrl };
        } catch {
          return { ...item, resolvedUrl: item.rawUrl };
        }
      })
    ).then((resolvedList) => {
      if (!cancelled) setHistoryItems(resolvedList);
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, showHistoryPicker, sessions]);

  const activeDimensions = useMemo(() => {
    if (activeCfModelId === "cloudflare-flux") {
      return { valid: true as const, width: 1024, height: 1024, ratio: "1:1" };
    }
    if (selectedPreset !== "custom") {
      const dims = resolveFlux2PresetDimensions(selectedPreset);
      return { valid: true as const, width: dims.width, height: dims.height, ratio: dims.ratio };
    }
    const check = validateFlux2Dimensions(customWidth.trim(), customHeight.trim());
    if (check.valid === false) {
      return { valid: false as const, error: check.error, width: 1024, height: 1024, ratio: "custom" };
    }
    return { valid: true as const, width: check.width, height: check.height, ratio: `${check.width}:${check.height}` };
  }, [activeCfModelId, selectedPreset, customWidth, customHeight]);

  const neuronsEstimate = useMemo(() => {
    if (activeCfModelId !== "cloudflare-flux-2-klein-4b") return null;
    const refs = mode === "edit" ? referenceSlots : [];
    return estimateFlux2Neurons(activeDimensions.width, activeDimensions.height, refs);
  }, [activeCfModelId, activeDimensions.width, activeDimensions.height, mode, referenceSlots]);

  const currentModelStatus = useMemo(() => {
    if (!cfStatusMap) return null;
    if (activeCfModelId === "cloudflare-flux-2-klein-4b") {
      return cfStatusMap.klein4b || cfStatusMap.models?.["cloudflare-flux-2-klein-4b"] || null;
    }
    return cfStatusMap.schnell || cfStatusMap.models?.["cloudflare-flux"] || cfStatusMap;
  }, [cfStatusMap, activeCfModelId]);

  const handlePresetClick = (presetId: string) => {
    setSelectedPreset(presetId);
    if (presetId !== "custom") {
      const dims = resolveFlux2PresetDimensions(presetId);
      setCustomWidth(String(dims.width));
      setCustomHeight(String(dims.height));
    }
  };

  const handleSwapDimensions = () => {
    setSelectedPreset("custom");
    setCustomWidth(customHeight);
    setCustomHeight(customWidth);
  };

  const handleUploadReferences = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setErrorMsg(null);
    const remainingSlots = FLUX2_MAX_REFERENCE_IMAGES - referenceSlots.length;
    if (remainingSlots <= 0) {
      setErrorMsg(`Maximum ${FLUX2_MAX_REFERENCE_IMAGES} reference images reached.`);
      return;
    }

    setIsPreparingRef(true);
    try {
      const chosen = Array.from(files).slice(0, remainingSlots);
      const preparedList: StudioReferenceSlot[] = [];
      for (const file of chosen) {
        const prepped = await prepareCloudflareReferenceImage(file, 511);
        preparedList.push({
          id: `ref_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          ...prepped,
        });
      }
      setReferenceSlots((prev) => [...prev, ...preparedList].slice(0, FLUX2_MAX_REFERENCE_IMAGES));
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to prepare reference image.");
    } finally {
      setIsPreparingRef(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleAddHistoryReference = async (candidate: HistoryImageCandidate) => {
    setErrorMsg(null);
    if (referenceSlots.length >= FLUX2_MAX_REFERENCE_IMAGES) {
      setErrorMsg(`Maximum ${FLUX2_MAX_REFERENCE_IMAGES} reference images reached.`);
      return;
    }
    setIsPreparingRef(true);
    try {
      const prepped = await prepareCloudflareReferenceImage(candidate.resolvedUrl || candidate.rawUrl, 511);
      setReferenceSlots((prev) =>
        [
          ...prev,
          {
            id: `ref_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            ...prepped,
          },
        ].slice(0, FLUX2_MAX_REFERENCE_IMAGES)
      );
      setShowHistoryPicker(false);
    } catch (err: any) {
      setErrorMsg(err?.message || "Could not load selected image from Adi AI history.");
    } finally {
      setIsPreparingRef(false);
    }
  };

  const handleGenerate = async () => {
    if (isGenerating) return;
    setErrorMsg(null);

    const trimmedPrompt = prompt.trim();
    if (!trimmedPrompt) {
      setErrorMsg("Enter a prompt to generate an image.");
      return;
    }

    if (activeCfModelId === "cloudflare-flux-2-klein-4b") {
      if (activeDimensions.valid === false) {
        setErrorMsg(activeDimensions.error);
        return;
      }
      if (mode === "edit" && referenceSlots.length === 0) {
        setErrorMsg("Upload or pick at least one reference image (< 512×512) for Edit Image mode.");
        return;
      }
      if (guidanceInput.trim() !== "") {
        const g = Number(guidanceInput.trim());
        if (!Number.isFinite(g) || g < 0 || g > 20) {
          setErrorMsg("Guidance must be a number between 0 and 20.");
          return;
        }
      }
      if (seedInput.trim() !== "") {
        const s = Number(seedInput.trim());
        if (!Number.isInteger(s) || s < 0 || s > 4294967295) {
          setErrorMsg("Seed must be a whole integer between 0 and 4294967295.");
          return;
        }
      }
    }

    setIsGenerating(true);
    setSavedToHistory(false);
    setResultNaturalDims(null);

    try {
      const svc = imageServiceRef.current!;
      const res =
        activeCfModelId === "cloudflare-flux"
          ? await svc.generate("cloudflare-flux", {
              prompt: trimmedPrompt,
              aspectRatio: "1:1",
              steps: schnellSteps,
            })
          : await svc.generate("cloudflare-flux-2-klein-4b", {
              prompt: trimmedPrompt,
              aspectRatio: activeDimensions.ratio,
              width: activeDimensions.width,
              height: activeDimensions.height,
              ...(guidanceInput.trim() !== "" ? { guidance: Number(guidanceInput.trim()) } : {}),
              ...(seedInput.trim() !== "" ? { seed: Number(seedInput.trim()) } : {}),
              ...(mode === "edit" && referenceSlots.length > 0
                ? {
                    inputImages: referenceSlots.map((slot, idx) => ({
                      fieldName: `input_image_${idx}`,
                      dataUrl: slot.dataUrl,
                      mimeType: slot.mimeType,
                      fileName: slot.fileName,
                    })),
                  }
                : {}),
            });

      setResult(res.result);
      fetchStatus();
    } catch (err: any) {
      setErrorMsg(err?.message || "Image generation failed.");
      fetchStatus();
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDownloadResult = () => {
    if (!result?.imageUrl) return;
    const link = document.createElement("a");
    link.href = result.imageUrl;
    const ext = result.imageUrl.startsWith("data:image/jpeg") ? "jpg" : "png";
    link.download = `adi-${activeCfModelId}-${Date.now()}.${ext}`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleUseResultAsReference = async () => {
    if (!result?.imageUrl) return;
    setIsPreparingRef(true);
    setErrorMsg(null);
    try {
      const prepped = await prepareCloudflareReferenceImage(result.imageUrl, 511);
      onSelectProvider("cloudflare-flux-2-klein-4b");
      setMode("edit");
      setReferenceSlots([
        {
          id: `ref_${Date.now()}`,
          ...prepped,
        },
      ]);
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to prepare generated image as reference.");
    } finally {
      setIsPreparingRef(false);
    }
  };

  const handleSave = async () => {
    if (!result || isSavingHistory || savedToHistory) return;
    setIsSavingHistory(true);
    try {
      const modeLabel =
        activeCfModelId === "cloudflare-flux"
          ? "Cloudflare FLUX.1 Schnell"
          : mode === "edit"
          ? "Cloudflare FLUX.2 Klein 4B (Edit)"
          : "Cloudflare FLUX.2 Klein 4B";
      await onSaveToHistory(result, prompt.trim(), modeLabel);
      setSavedToHistory(true);
    } catch (err: any) {
      setErrorMsg(err?.message || "Could not save image to Adi AI history.");
    } finally {
      setIsSavingHistory(false);
    }
  };

  if (!isOpen) return null;

  const surfaceBg = isDarkMode ? "bg-[#0d1117] text-slate-100 border-slate-800" : "bg-white text-slate-900 border-slate-200";
  const panelBg = isDarkMode ? "bg-[#161b22] border-slate-800" : "bg-slate-50 border-slate-200";
  const mutedText = isDarkMode ? "text-slate-400" : "text-slate-600";
  const inputClass = isDarkMode
    ? "bg-[#0d1117] border-slate-700 text-slate-100 placeholder:text-slate-500 focus:border-blue-500"
    : "bg-white border-slate-300 text-slate-900 placeholder:text-slate-400 focus:border-blue-600";

  const displayWidth = resultNaturalDims?.width || result?.width;
  const displayHeight = resultNaturalDims?.height || result?.height;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 backdrop-blur-sm p-2 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Adi Image Studio"
        className={`w-full max-w-6xl h-[92vh] sm:h-[88vh] rounded-2xl border shadow-2xl flex flex-col overflow-hidden ${surfaceBg}`}
      >
        {/* Top Bar (3 clean zones, zero pill clutter) */}
        <header
          className={`px-4 sm:px-6 py-3 border-b flex flex-wrap items-center justify-between gap-4 shrink-0 ${
            isDarkMode ? "border-slate-800" : "border-slate-200"
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <ImageIcon className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
            <h2 className="text-base sm:text-lg font-semibold tracking-tight whitespace-nowrap truncate">
              Image Studio
            </h2>
          </div>

          {/* Model Selector Segmented Control */}
          <div
            role="tablist"
            aria-label="Cloudflare FLUX model selector"
            className={`flex items-center gap-1 p-1 rounded-lg border ${
              isDarkMode ? "bg-[#161b22] border-slate-800" : "bg-slate-100 border-slate-200"
            }`}
          >
            {CLOUDFLARE_IMAGE_MODELS.map((m, index) => {
              const active = activeCfModelId === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    onSelectProvider(m.id);
                    setErrorMsg(null);
                  }}
                  className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? isDarkMode
                        ? "bg-slate-800 text-white shadow-sm"
                        : "bg-white text-slate-900 shadow-sm"
                      : isDarkMode
                      ? "text-slate-400 hover:text-slate-200"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {index + 1}. {m.displayName}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={fetchStatus}
              disabled={statusLoading}
              title="Refresh Cloudflare provider status"
              className={`min-h-[40px] min-w-[40px] px-2.5 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
                isDarkMode
                  ? "border-slate-800 hover:bg-slate-800 text-slate-300"
                  : "border-slate-200 hover:bg-slate-100 text-slate-700"
              }`}
            >
              <RefreshCw className={`w-4 h-4 ${statusLoading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Image Studio"
              className={`min-h-[44px] min-w-[44px] rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                isDarkMode ? "hover:bg-slate-800 text-slate-300" : "hover:bg-slate-100 text-slate-700"
              }`}
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </header>

        {/* Main Studio Split Layout */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          {/* Controls Column */}
          <div
            className={`w-full lg:w-[440px] xl:w-[470px] shrink-0 overflow-y-auto p-4 sm:p-5 border-b lg:border-b-0 lg:border-r space-y-5 ${
              isDarkMode ? "border-slate-800" : "border-slate-200"
            }`}
          >
            {/* Status Metadata Strip (plain unboxed typography) */}
            <div className={`flex flex-wrap items-center gap-x-2 gap-y-1 text-xs pb-3 border-b ${isDarkMode ? "border-slate-800" : "border-slate-200"} ${mutedText}`}>
              <span className="font-medium text-slate-900 dark:text-slate-100">
                {activeCfModelId === "cloudflare-flux-2-klein-4b"
                  ? "Cloudflare FLUX.2 Klein 4B"
                  : "Cloudflare FLUX.1 Schnell"}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {!currentModelStatus
                  ? "Checking status"
                  : !currentModelStatus.configured
                  ? "Missing server credentials"
                  : currentModelStatus.quotaExhausted
                  ? "Daily free quota exhausted"
                  : "Connected"}
              </span>
              {currentModelStatus?.usage && typeof currentModelStatus.usage.remaining === "number" && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {typeof currentModelStatus.usage.limit === "number"
                      ? `${currentModelStatus.usage.remaining}/${currentModelStatus.usage.limit} remaining`
                      : `${currentModelStatus.usage.remaining} remaining`}
                  </span>
                </>
              )}
            </div>

            {activeCfModelId === "cloudflare-flux-2-klein-4b" ? (
              <>
                {/* Mode Toggle: Text to Image vs Edit Image */}
                <div>
                  <label className={`block text-xs font-medium mb-1.5 ${mutedText}`}>Workflow Mode</label>
                  <div
                    className={`grid grid-cols-2 gap-1 p-1 rounded-lg border ${
                      isDarkMode ? "bg-[#161b22] border-slate-800" : "bg-slate-100 border-slate-200"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setMode("generate");
                        setErrorMsg(null);
                      }}
                      className={`min-h-[40px] px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                        mode === "generate"
                          ? isDarkMode
                            ? "bg-slate-800 text-white"
                            : "bg-white text-slate-900 shadow-sm"
                          : mutedText
                      }`}
                    >
                      Text to Image
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMode("edit");
                        setErrorMsg(null);
                      }}
                      className={`min-h-[40px] px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                        mode === "edit"
                          ? isDarkMode
                            ? "bg-slate-800 text-white"
                            : "bg-white text-slate-900 shadow-sm"
                          : mutedText
                      }`}
                    >
                      Edit Image ({referenceSlots.length}/{FLUX2_MAX_REFERENCE_IMAGES})
                    </button>
                  </div>
                  <p className={`mt-1.5 text-[11px] ${mutedText}`}>
                    Fixed {FLUX2_FIXED_STEPS}-step distilled inference · Multipart REST API · 256–1920 px
                  </p>
                </div>

                {/* Reference Images Panel (Edit Image mode) */}
                {mode === "edit" && (
                  <div className={`p-3.5 rounded-xl border space-y-3 ${panelBg}`}>
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold">Reference Images (up to 4)</div>
                        <div className={`text-[11px] ${mutedText}`}>
                          Auto-resized proportionally below 512 × 512 px
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        multiple
                        className="hidden"
                        onChange={(e) => handleUploadReferences(e.target.files)}
                      />
                      <button
                        type="button"
                        disabled={isPreparingRef || referenceSlots.length >= FLUX2_MAX_REFERENCE_IMAGES}
                        onClick={() => fileInputRef.current?.click()}
                        className={`min-h-[40px] px-3 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 ${
                          isDarkMode
                            ? "border-slate-700 bg-[#0d1117] hover:bg-slate-800 text-slate-200"
                            : "border-slate-300 bg-white hover:bg-slate-100 text-slate-800"
                        }`}
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>Upload Image</span>
                      </button>

                      <button
                        type="button"
                        disabled={isPreparingRef || referenceSlots.length >= FLUX2_MAX_REFERENCE_IMAGES}
                        onClick={() => setShowHistoryPicker((v) => !v)}
                        className={`min-h-[40px] px-3 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 ${
                          isDarkMode
                            ? "border-slate-700 bg-[#0d1117] hover:bg-slate-800 text-slate-200"
                            : "border-slate-300 bg-white hover:bg-slate-100 text-slate-800"
                        }`}
                      >
                        <History className="w-3.5 h-3.5" />
                        <span>{showHistoryPicker ? "Hide History" : "Pick from History"}</span>
                      </button>
                    </div>

                    {isPreparingRef && (
                      <div className={`text-xs flex items-center gap-2 ${mutedText}`}>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Preparing reference image under 512 × 512 px...</span>
                      </div>
                    )}

                    {showHistoryPicker && (
                      <div
                        className={`p-2.5 rounded-lg border max-h-48 overflow-y-auto ${
                          isDarkMode ? "bg-[#0d1117] border-slate-800" : "bg-white border-slate-200"
                        }`}
                      >
                        {historyItems.length === 0 ? (
                          <div className={`text-xs py-3 text-center ${mutedText}`}>
                            No recent images found in Adi AI sessions.
                          </div>
                        ) : (
                          <div className="grid grid-cols-4 gap-2">
                            {historyItems.map((item) => (
                              <button
                                key={item.id}
                                type="button"
                                onClick={() => handleAddHistoryReference(item)}
                                title={item.sessionTitle}
                                className="aspect-square rounded-md overflow-hidden border border-transparent hover:border-blue-500 transition-colors cursor-pointer bg-black/20"
                              >
                                <img
                                  src={item.resolvedUrl}
                                  alt={item.sessionTitle}
                                  className="w-full h-full object-cover"
                                  referrerPolicy="no-referrer"
                                />
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {referenceSlots.length > 0 && (
                      <div className="grid grid-cols-2 gap-2.5">
                        {referenceSlots.map((slot, idx) => (
                          <div
                            key={slot.id}
                            className={`rounded-lg border overflow-hidden flex flex-col ${
                              isDarkMode ? "bg-[#0d1117] border-slate-800" : "bg-white border-slate-200"
                            }`}
                          >
                            <div className="relative h-24 bg-black/15 flex items-center justify-center">
                              <img
                                src={slot.dataUrl}
                                alt={`Reference ${idx + 1}`}
                                className="max-h-full max-w-full object-contain"
                              />
                              <button
                                type="button"
                                aria-label={`Remove input_image_${idx}`}
                                onClick={() =>
                                  setReferenceSlots((prev) => prev.filter((item) => item.id !== slot.id))
                                }
                                className="absolute top-1.5 right-1.5 p-1 rounded-md bg-black/70 text-white hover:bg-red-600 transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            <div className="px-2 py-1.5 text-[11px] flex items-center justify-between gap-1 font-mono tabular-nums">
                              <span className="truncate font-medium">input_image_{idx}</span>
                              <span className={mutedText}>
                                {slot.width}×{slot.height}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Quick Edit Prompt Suggestions */}
                    <div className="space-y-1">
                      <div className={`text-[11px] ${mutedText}`}>Quick edit instructions:</div>
                      <div className="flex flex-wrap gap-1.5">
                        {EDIT_PROMPT_SUGGESTIONS.slice(0, 3).map((sugg, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => setPrompt(sugg)}
                            className={`text-left text-[11px] px-2 py-1 rounded border transition-colors cursor-pointer ${
                              isDarkMode
                                ? "border-slate-700 hover:bg-slate-800 text-slate-300"
                                : "border-slate-300 hover:bg-slate-100 text-slate-700"
                            }`}
                          >
                            {sugg.slice(0, 42)}…
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* Aspect Ratio Presets + Custom Dimensions */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <label className={`text-xs font-medium ${mutedText}`}>Aspect Ratio &amp; Dimensions</label>
                    <span className="text-xs font-mono tabular-nums">
                      {activeDimensions.width} × {activeDimensions.height} px
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                    {FLUX2_ASPECT_RATIO_PRESETS.map((preset) => {
                      const active = selectedPreset === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => handlePresetClick(preset.id)}
                          className={`min-h-[38px] px-2.5 py-1.5 rounded-lg border text-left transition-colors cursor-pointer ${
                            active
                              ? "border-blue-600 bg-blue-600/10 text-blue-600 dark:text-blue-400"
                              : isDarkMode
                              ? "border-slate-800 hover:border-slate-700 text-slate-300"
                              : "border-slate-200 hover:border-slate-300 text-slate-700"
                          }`}
                        >
                          <div className="text-xs font-medium leading-tight truncate">{preset.label}</div>
                          <div className={`text-[10px] font-mono tabular-nums ${mutedText}`}>
                            {preset.width}×{preset.height}
                          </div>
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => setSelectedPreset("custom")}
                      className={`min-h-[38px] px-2.5 py-1.5 rounded-lg border text-left transition-colors cursor-pointer ${
                        selectedPreset === "custom"
                          ? "border-blue-600 bg-blue-600/10 text-blue-600 dark:text-blue-400"
                          : isDarkMode
                          ? "border-slate-800 hover:border-slate-700 text-slate-300"
                          : "border-slate-200 hover:border-slate-300 text-slate-700"
                      }`}
                    >
                      <div className="text-xs font-medium leading-tight">Custom</div>
                      <div className={`text-[10px] font-mono tabular-nums ${mutedText}`}>256–1920 px</div>
                    </button>
                  </div>

                  {selectedPreset === "custom" && (
                    <div className={`p-3 rounded-xl border space-y-2 ${panelBg}`}>
                      <div className="flex items-end gap-2">
                        <div className="flex-1">
                          <label className={`block text-[11px] mb-1 ${mutedText}`}>Width (px)</label>
                          <input
                            type="number"
                            min={FLUX2_MIN_DIMENSION}
                            max={FLUX2_MAX_DIMENSION}
                            step={1}
                            value={customWidth}
                            onChange={(e) => setCustomWidth(e.target.value)}
                            className={`w-full min-h-[38px] px-2.5 py-1.5 text-sm font-mono tabular-nums rounded-lg border outline-none ${inputClass}`}
                          />
                        </div>
                        <button
                          type="button"
                          onClick={handleSwapDimensions}
                          title="Swap width and height"
                          className={`min-h-[38px] min-w-[38px] rounded-lg border flex items-center justify-center cursor-pointer ${
                            isDarkMode
                              ? "border-slate-700 hover:bg-slate-800 text-slate-300"
                              : "border-slate-300 hover:bg-slate-100 text-slate-700"
                          }`}
                        >
                          <ArrowLeftRight className="w-4 h-4" />
                        </button>
                        <div className="flex-1">
                          <label className={`block text-[11px] mb-1 ${mutedText}`}>Height (px)</label>
                          <input
                            type="number"
                            min={FLUX2_MIN_DIMENSION}
                            max={FLUX2_MAX_DIMENSION}
                            step={1}
                            value={customHeight}
                            onChange={(e) => setCustomHeight(e.target.value)}
                            className={`w-full min-h-[38px] px-2.5 py-1.5 text-sm font-mono tabular-nums rounded-lg border outline-none ${inputClass}`}
                          />
                        </div>
                      </div>
                      {activeDimensions.valid === false && (
                        <p className="text-xs text-red-500">{activeDimensions.error}</p>
                      )}
                    </div>
                  )}
                </div>

                {/* Advanced Guidance & Seed */}
                <div>
                  <button
                    type="button"
                    onClick={() => setShowAdvanced((v) => !v)}
                    className={`flex items-center gap-1.5 text-xs font-medium cursor-pointer ${mutedText} hover:text-slate-900 dark:hover:text-white`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>{showAdvanced ? "Hide Guidance & Seed" : "Optional Guidance & Seed"}</span>
                  </button>

                  {showAdvanced && (
                    <div className={`mt-2 p-3 rounded-xl border grid grid-cols-2 gap-2.5 ${panelBg}`}>
                      <div>
                        <label className={`block text-[11px] mb-1 ${mutedText}`}>Guidance (0–20)</label>
                        <input
                          type="number"
                          min={0}
                          max={20}
                          step={0.1}
                          placeholder="Default"
                          value={guidanceInput}
                          onChange={(e) => setGuidanceInput(e.target.value)}
                          className={`w-full min-h-[36px] px-2.5 text-xs font-mono tabular-nums rounded-lg border outline-none ${inputClass}`}
                        />
                      </div>
                      <div>
                        <label className={`block text-[11px] mb-1 ${mutedText}`}>Seed (optional)</label>
                        <div className="flex gap-1">
                          <input
                            type="number"
                            min={0}
                            max={4294967295}
                            step={1}
                            placeholder="Random"
                            value={seedInput}
                            onChange={(e) => setSeedInput(e.target.value)}
                            className={`w-full min-h-[36px] px-2.5 text-xs font-mono tabular-nums rounded-lg border outline-none ${inputClass}`}
                          />
                          <button
                            type="button"
                            title="Randomize seed"
                            onClick={() => setSeedInput(String(Math.floor(Math.random() * 99999999)))}
                            className={`min-h-[36px] min-w-[36px] rounded-lg border flex items-center justify-center cursor-pointer ${
                              isDarkMode
                                ? "border-slate-700 hover:bg-slate-800 text-slate-300"
                                : "border-slate-300 hover:bg-slate-100 text-slate-700"
                            }`}
                          >
                            <Shuffle className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Neurons Usage Estimate */}
                {neuronsEstimate && (
                  <div className={`text-xs font-mono tabular-nums border-t pt-3 ${isDarkMode ? "border-slate-800" : "border-slate-200"} ${mutedText}`}>
                    <div>
                      Estimate only: ~{neuronsEstimate.totalEstimatedNeurons} Neurons
                    </div>
                    <div className="text-[11px] opacity-80">
                      {neuronsEstimate.outputTiles} output tile{neuronsEstimate.outputTiles === 1 ? "" : "s"} × 26.05
                      {neuronsEstimate.inputTiles > 0
                        ? ` + ${neuronsEstimate.inputTiles} input tile${neuronsEstimate.inputTiles === 1 ? "" : "s"} × 5.37`
                        : ""}
                    </div>
                  </div>
                )}
              </>
            ) : (
              /* FLUX.1 Schnell Controls */
              <div className={`p-3.5 rounded-xl border space-y-3 ${panelBg}`}>
                <div className="text-xs font-semibold">FLUX.1 Schnell Configuration</div>
                <p className={`text-xs ${mutedText}`}>
                  Fast text-to-image generation at native 1:1 (1024 × 1024 px). Custom aspect ratios and reference-image editing require FLUX.2 Klein 4B.
                </p>
                <button
                  type="button"
                  onClick={() => onSelectProvider("cloudflare-flux-2-klein-4b")}
                  className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  Switch to FLUX.2 Klein 4B for custom ratios &amp; image editing
                </button>

                <div>
                  <label className={`block text-xs font-medium mb-1.5 ${mutedText}`}>
                    Inference Steps (1–8)
                  </label>
                  <div className="grid grid-cols-4 gap-1.5">
                    {[2, 4, 6, 8].map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setSchnellSteps(s)}
                        className={`min-h-[38px] rounded-lg border text-xs font-mono tabular-nums cursor-pointer transition-colors ${
                          schnellSteps === s
                            ? "border-blue-600 bg-blue-600/10 text-blue-600 dark:text-blue-400 font-semibold"
                            : isDarkMode
                            ? "border-slate-800 hover:border-slate-700 text-slate-300"
                            : "border-slate-200 hover:border-slate-300 text-slate-700"
                        }`}
                      >
                        {s} steps
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Prompt Input */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="studio-prompt-input" className={`text-xs font-medium ${mutedText}`}>
                  {activeCfModelId === "cloudflare-flux-2-klein-4b" && mode === "edit"
                    ? "Edit Instruction"
                    : "Image Prompt"}
                </label>
                <span className={`text-[11px] font-mono tabular-nums ${mutedText}`}>
                  {prompt.length}/2048
                </span>
              </div>
              <textarea
                id="studio-prompt-input"
                rows={4}
                maxLength={2048}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder={
                  activeCfModelId === "cloudflare-flux-2-klein-4b" && mode === "edit"
                    ? "Describe how to modify or combine the reference images..."
                    : "Describe the image you want to generate..."
                }
                className={`w-full px-3 py-2.5 text-sm rounded-xl border outline-none resize-y ${inputClass}`}
              />
            </div>

            <button
              type="button"
              disabled={isGenerating || isPreparingRef || (activeCfModelId === "cloudflare-flux-2-klein-4b" && !activeDimensions.valid)}
              onClick={handleGenerate}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Generating with {activeCfModelId === "cloudflare-flux-2-klein-4b" ? "FLUX.2 Klein 4B" : "FLUX.1 Schnell"}…</span>
                </>
              ) : (
                <>
                  <Wand2 className="w-4 h-4" />
                  <span>{activeCfModelId === "cloudflare-flux-2-klein-4b" && mode === "edit" ? "Generate Edited Image" : "Generate Image"}</span>
                </>
              )}
            </button>
          </div>

          {/* Output Canvas Column */}
          <div className="flex-1 min-w-0 flex flex-col overflow-y-auto p-4 sm:p-6">
            {errorMsg && (
              <div
                role="alert"
                className="mb-4 p-3.5 rounded-xl border border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-300 text-xs sm:text-sm flex items-start justify-between gap-3"
              >
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
                <button
                  type="button"
                  onClick={handleGenerate}
                  disabled={isGenerating}
                  className="px-3 py-1.5 rounded-lg border border-red-500/40 hover:bg-red-500/20 text-xs font-medium shrink-0 cursor-pointer"
                >
                  Retry
                </button>
              </div>
            )}

            <div
              className={`flex-1 min-h-[320px] rounded-2xl border flex flex-col items-center justify-center p-4 ${panelBg}`}
            >
              {isGenerating ? (
                <div className="text-center space-y-3 max-w-sm">
                  <Loader2 className="w-8 h-8 animate-spin text-blue-600 dark:text-blue-400 mx-auto" />
                  <div className="text-sm font-medium">
                    Running {activeCfModelId === "cloudflare-flux-2-klein-4b" ? "Cloudflare FLUX.2 Klein 4B" : "Cloudflare FLUX.1 Schnell"}
                  </div>
                  <div className={`text-xs font-mono tabular-nums ${mutedText}`}>
                    Target {activeDimensions.width} × {activeDimensions.height} px
                    {activeCfModelId === "cloudflare-flux-2-klein-4b" ? ` · ${FLUX2_FIXED_STEPS} fixed steps` : ` · ${schnellSteps} steps`}
                  </div>
                </div>
              ) : result?.imageUrl ? (
                <div className="w-full h-full flex flex-col items-center justify-center gap-4">
                  <div className="max-h-[60vh] max-w-full flex items-center justify-center overflow-hidden rounded-xl border border-black/10 dark:border-white/10 bg-black/5 dark:bg-black/30">
                    <img
                      src={result.imageUrl}
                      alt={prompt.trim() || "Generated output"}
                      referrerPolicy="no-referrer"
                      onLoad={(e) => {
                        const img = e.currentTarget;
                        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                          setResultNaturalDims({ width: img.naturalWidth, height: img.naturalHeight });
                        }
                      }}
                      className="max-h-[60vh] max-w-full w-auto h-auto object-contain block"
                    />
                  </div>

                  {/* Result Metadata & Actions */}
                  <div className="w-full max-w-2xl flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div className={`text-xs flex flex-wrap items-center gap-x-2 gap-y-1 font-mono tabular-nums ${mutedText}`}>
                      <span className="font-sans font-medium text-slate-900 dark:text-slate-100">
                        {result.providerUsed || "Cloudflare FLUX"}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {displayWidth && displayHeight ? `${displayWidth} × ${displayHeight} px` : "Loaded"}
                      </span>
                      {result.resolvedRatio && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{result.resolvedRatio}</span>
                        </>
                      )}
                      {result.fixedSteps && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{result.fixedSteps} steps</span>
                        </>
                      )}
                      {result.estimatedNeurons && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>~{result.estimatedNeurons.totalEstimatedNeurons} Neurons (est.)</span>
                        </>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleUseResultAsReference}
                        disabled={isPreparingRef}
                        className={`min-h-[38px] px-3 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                          isDarkMode
                            ? "border-slate-700 hover:bg-slate-800 text-slate-200"
                            : "border-slate-300 hover:bg-slate-100 text-slate-800"
                        }`}
                      >
                        <Wand2 className="w-3.5 h-3.5" />
                        <span>Use as Reference</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleSave}
                        disabled={isSavingHistory || savedToHistory}
                        className={`min-h-[38px] px-3 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                          savedToHistory
                            ? "border-emerald-600/40 bg-emerald-600/10 text-emerald-600 dark:text-emerald-400"
                            : isDarkMode
                            ? "border-slate-700 hover:bg-slate-800 text-slate-200"
                            : "border-slate-300 hover:bg-slate-100 text-slate-800"
                        }`}
                      >
                        {savedToHistory ? <BookmarkCheck className="w-3.5 h-3.5" /> : <BookmarkPlus className="w-3.5 h-3.5" />}
                        <span>{savedToHistory ? "Saved to History" : "Save to History"}</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleDownloadResult}
                        className="min-h-[38px] px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download</span>
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="text-center max-w-md space-y-2">
                  <ImageIcon className={`w-8 h-8 mx-auto opacity-50 ${mutedText}`} />
                  <h3 className="text-sm font-medium">Ready to generate</h3>
                  <p className={`text-xs leading-relaxed ${mutedText}`}>
                    Select Cloudflare FLUX.1 Schnell for rapid 1:1 text-to-image, or Cloudflare FLUX.2 Klein 4B for 13 aspect ratios, custom dimensions (256–1920 px), and up to 4-image reference editing.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ImageStudioModal;
