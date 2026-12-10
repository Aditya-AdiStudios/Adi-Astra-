import React, { useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Sparkles,
  Upload,
  Wand2,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";
import {
  type ThreeDCapabilitiesResponse,
  type ThreeDFileFormat,
  type ThreeDGenerationMode,
  type ThreeDJobProgress,
  type ThreeDMultiViewImages,
  type ThreeDProviderId,
  type ThreeDQualityLevel,
} from "../../services/threeDGeneration";

export type StudioPromptMode = ThreeDGenerationMode | "ai-edit";

interface AiGenerationDockProps {
  mode: StudioPromptMode;
  onModeChange: (mode: StudioPromptMode) => void;
  prompt: string;
  onPromptChange: (val: string) => void;
  negativePrompt: string;
  onNegativePromptChange: (val: string) => void;
  provider: ThreeDProviderId;
  onProviderChange: (provider: ThreeDProviderId) => void;
  quality: ThreeDQualityLevel;
  onQualityChange: (q: ThreeDQualityLevel) => void;
  capabilities: ThreeDCapabilitiesResponse | null;
  referencePreview: string | null;
  onUploadReferenceFile: (file: File) => void;
  onClearReference: () => void;
  multiView: ThreeDMultiViewImages;
  onUploadMultiViewSlot: (slot: keyof ThreeDMultiViewImages, file: File) => void;
  sourceMeshFileName: string | null;
  sourceMeshFormat: ThreeDFileFormat | null;
  onUploadSourceMeshFile: (file: File) => void;
  hasActiveModel: boolean;
  selectedComponentName?: string | null;
  isGenerating: boolean;
  isEnhancingPrompt: boolean;
  onEnhancePrompt: () => void;
  onSubmitGenerate: () => void;
  onCancelGenerate: () => void;
  liveProgress: ThreeDJobProgress | null;
  elapsedSeconds: number;
  errorMsg: string | null;
  allowPaidInAuto?: boolean;
  onAllowPaidInAutoChange?: (allow: boolean) => void;
}

export function AiGenerationDock({
  mode,
  onModeChange,
  prompt,
  onPromptChange,
  negativePrompt,
  onNegativePromptChange,
  provider,
  onProviderChange,
  quality,
  onQualityChange,
  capabilities,
  referencePreview,
  onUploadReferenceFile,
  onClearReference,
  multiView,
  onUploadMultiViewSlot,
  sourceMeshFileName,
  sourceMeshFormat,
  onUploadSourceMeshFile,
  hasActiveModel,
  selectedComponentName,
  isGenerating,
  isEnhancingPrompt,
  onEnhancePrompt,
  onSubmitGenerate,
  onCancelGenerate,
  liveProgress,
  elapsedSeconds,
  errorMsg,
  allowPaidInAuto = false,
  onAllowPaidInAutoChange,
}: AiGenerationDockProps) {
  const [showNegative, setShowNegative] = useState(false);
  const [activityExpanded, setActivityExpanded] = useState(false);

  // Build truthful list of configured & available providers only
  const providerOptions: Array<{
    id: ThreeDProviderId;
    label: string;
    costLabel: string;
  }> = [{ id: "auto", label: "Auto Smart Router", costLabel: "Free Local First" }];

  if (capabilities?.providers["gemini-procedural"]?.available) {
    providerOptions.push({
      id: "gemini-procedural",
      label: "Gemini Procedural 3D",
      costLabel: "$0 Local",
    });
  }
  if (capabilities?.providers["gemini-blender"]?.available) {
    providerOptions.push({
      id: "gemini-blender",
      label: capabilities.blenderBinaryAvailable
        ? "Gemini + Blender 3D"
        : "Gemini + Blender Script",
      costLabel: "$0 Local",
    });
  }
  if (capabilities?.providers["gemini-fal"]?.configured) {
    providerOptions.push({
      id: "gemini-fal",
      label: "Gemini + fal.ai Cloud 3D",
      costLabel: "Cloud Credits",
    });
  }
  if (capabilities?.providers["gemini-tripo"]?.configured) {
    providerOptions.push({
      id: "gemini-tripo",
      label: "Gemini + Tripo 3D",
      costLabel: "Cloud Credits",
    });
  }

  const modeTabs: Array<{ id: StudioPromptMode; label: string; disabled?: boolean }> = [
    { id: "text-to-3d", label: "Text to 3D" },
    { id: "image-to-3d", label: "Image to 3D" },
    {
      id: "multi-view-to-3d",
      label: "Multi-view",
      disabled:
        capabilities !== null &&
        !capabilities.providers["gemini-fal"]?.configured &&
        !capabilities.providers["gemini-tripo"]?.configured,
    },
    { id: "ai-edit", label: "AI Edit", disabled: !hasActiveModel },
    { id: "enhance-3d", label: "Enhance 3D" },
  ];

  const isPaidSelected = provider === "gemini-fal" || provider === "gemini-tripo" || provider === "fal" || provider === "tripo";
  const steps = liveProgress?.pipelineTelemetry?.toolsExecuted || [];

  return (
    <div className="border-t border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0b101d] text-slate-900 dark:text-slate-100 px-3 py-2.5 space-y-2 shrink-0">
      {/* Live Generation Activity Strip (visible while generating, or when steps/errors exist) */}
      {(isGenerating || liveProgress || errorMsg) && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/90 px-3 py-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {isGenerating ? (
                <Loader2 className="w-3.5 h-3.5 text-cyan-500 animate-spin shrink-0" />
              ) : errorMsg ? (
                <AlertCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              )}
              <span className="font-medium truncate">
                {errorMsg
                  ? errorMsg
                  : liveProgress?.statusMessage || "Preparing 3D pipeline…"}
              </span>
              {liveProgress?.pipelineTelemetry?.qaStageStatus && (
                <span
                  className={`hidden sm:inline text-[10px] font-semibold whitespace-nowrap shrink-0 ${
                    liveProgress.pipelineTelemetry.qaStageStatus === "semantic_qa_passed"
                      ? "text-emerald-600 dark:text-emerald-400"
                      : liveProgress.pipelineTelemetry.qaStageStatus === "semantic_qa_failed"
                      ? "text-rose-500"
                      : "text-cyan-600 dark:text-cyan-400"
                  }`}
                >
                  · {liveProgress.pipelineTelemetry.qaStageStatus.replace(/_/g, " ")}
                </span>
              )}
              {liveProgress?.pipelineTelemetry?.costEstimateLabel && (
                <span className="hidden md:inline text-[10px] text-slate-400 whitespace-nowrap shrink-0">
                  · {liveProgress.pipelineTelemetry.costEstimateLabel}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {isGenerating && (
                <span className="text-[11px] font-semibold tabular-nums text-cyan-600 dark:text-cyan-400">
                  {liveProgress?.progress ?? 10}% · {elapsedSeconds}s
                </span>
              )}
              {steps.length > 0 && (
                <button
                  type="button"
                  onClick={() => setActivityExpanded((v) => !v)}
                  className="text-[11px] text-slate-500 hover:text-slate-900 dark:hover:text-white flex items-center gap-0.5 cursor-pointer"
                >
                  <span>Steps ({steps.length})</span>
                  {activityExpanded ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
                </button>
              )}
            </div>
          </div>

          {isGenerating && (
            <div className="w-full h-1 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden mt-1.5">
              <div
                className="h-full bg-gradient-to-r from-blue-600 via-cyan-400 to-pink-500 transition-all duration-300"
                style={{ width: `${Math.max(8, Math.min(100, liveProgress?.progress ?? 12))}%` }}
              />
            </div>
          )}

          {activityExpanded && steps.length > 0 && (
            <div className="mt-2 pt-2 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
              {steps.map((st, idx) => (
                <div
                  key={`${st.tool}-${idx}`}
                  className="px-2 py-1 rounded-md bg-white dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 text-[11px] flex items-center justify-between gap-2"
                >
                  <span className="truncate font-medium">{st.label}</span>
                  <span
                    className={`text-[10px] shrink-0 capitalize ${
                      st.status === "failed"
                        ? "text-rose-500"
                        : st.status === "repaired"
                        ? "text-amber-500"
                        : "text-emerald-500"
                    }`}
                  >
                    {st.status} · {st.durationMs}ms
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Mode Selector + Engine / Quality Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
          {modeTabs.map((tab) => {
            const active = mode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                disabled={tab.disabled}
                onClick={() => onModeChange(tab.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                  active
                    ? "bg-gradient-to-r from-blue-600 to-cyan-500 text-white"
                    : "bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {mode !== "ai-edit" && (
          <div className="flex items-center gap-2 flex-wrap">
            <select
              value={provider}
              onChange={(e) => onProviderChange(e.target.value as ThreeDProviderId)}
              className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] font-medium outline-none cursor-pointer"
              title="Select 3D generation provider"
            >
              {providerOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label} ({opt.costLabel})
                </option>
              ))}
            </select>

            <div className="flex items-center gap-0.5 bg-slate-100 dark:bg-slate-900 p-0.5 rounded-lg border border-slate-200 dark:border-slate-800">
              {(["standard", "high", "ultra"] as ThreeDQualityLevel[]).map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => onQualityChange(q)}
                  className={`px-2 py-0.5 rounded-md text-[11px] font-medium capitalize cursor-pointer ${
                    quality === q
                      ? "bg-white dark:bg-slate-800 text-blue-600 dark:text-cyan-300 shadow-sm"
                      : "text-slate-500 dark:text-slate-400"
                  }`}
                >
                  {q}
                </button>
              ))}
            </div>

            {provider === "auto" && capabilities?.billingEstimate?.cloudAvailable && onAllowPaidInAutoChange && (
              <label
                className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-[10px] font-medium text-slate-600 dark:text-slate-300 cursor-pointer select-none"
                title="Allow Automatic Router to escalate to paid cloud 3D APIs (fal.ai / Tripo) if local pipelines cannot satisfy QA"
              >
                <input
                  type="checkbox"
                  checked={allowPaidInAuto}
                  onChange={(e) => onAllowPaidInAutoChange(e.target.checked)}
                  className="accent-cyan-500 w-3 h-3"
                />
                <span>Cloud fallback</span>
              </label>
            )}
          </div>
        )}
      </div>

      {/* Mode-specific Media Inputs */}
      {mode === "image-to-3d" && (
        <div className="flex items-center gap-3 p-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          {referencePreview ? (
            <img
              src={referencePreview}
              alt="Reference"
              className="w-12 h-12 rounded-lg object-cover border border-slate-300 dark:border-slate-700 shrink-0"
            />
          ) : (
            <div className="w-12 h-12 rounded-lg bg-slate-200 dark:bg-slate-800 flex items-center justify-center shrink-0">
              <ImageIcon className="w-5 h-5 text-slate-400" />
            </div>
          )}
          <div className="flex-1 min-w-0 text-xs">
            <div className="font-medium truncate">
              {referencePreview ? "Reference image loaded" : "Upload reference image (JPG, PNG, WEBP)"}
            </div>
            <div className="text-[11px] text-slate-400">
              Gemini analyzes geometry, materials, and proportions before 3D synthesis.
            </div>
          </div>
          <label className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0">
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) onUploadReferenceFile(f);
              }}
            />
            {referencePreview ? "Replace" : "Upload Image"}
          </label>
          {referencePreview && (
            <button
              type="button"
              onClick={onClearReference}
              className="px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>
      )}

      {mode === "multi-view-to-3d" && (
        <div className="grid grid-cols-4 gap-2">
          {(["front", "back", "left", "right"] as const).map((slot) => (
            <label
              key={slot}
              className="flex flex-col items-center justify-center gap-1 p-2 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 hover:border-cyan-500 cursor-pointer text-[11px]"
            >
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) onUploadMultiViewSlot(slot, f);
                }}
              />
              {multiView[slot] ? (
                <img src={multiView[slot]} alt={slot} className="w-10 h-10 rounded object-cover" />
              ) : (
                <Upload className="w-4 h-4 text-slate-400" />
              )}
              <span className="capitalize font-medium">{slot} View</span>
            </label>
          ))}
        </div>
      )}

      {mode === "enhance-3d" && (
        <div className="flex items-center justify-between gap-3 p-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs">
          <div className="min-w-0">
            <div className="font-medium truncate">
              {sourceMeshFileName
                ? `${sourceMeshFileName} (${sourceMeshFormat?.toUpperCase()})`
                : hasActiveModel
                ? "Using currently active studio 3D model"
                : "Upload a source GLB, GLTF, OBJ, STL, or FBX mesh"}
            </div>
            <div className="text-[11px] text-slate-400">
              Runs mesh cleanup, topology upgrade, and PBR enhancement.
            </div>
          </div>
          <label className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-[11px] font-medium cursor-pointer whitespace-nowrap shrink-0">
            <input
              type="file"
              accept=".glb,.gltf,.obj,.stl,.fbx"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) onUploadSourceMeshFile(f);
              }}
            />
            Upload Mesh
          </label>
        </div>
      )}

      {/* Prompt Box + Gemini Enhance + Generate CTA */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-2">
        <div className="flex-1 space-y-1.5">
          <div className="flex items-center gap-2">
            <textarea
              rows={2}
              value={prompt}
              onChange={(e) => onPromptChange(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !isGenerating) {
                  e.preventDefault();
                  onSubmitGenerate();
                }
              }}
              placeholder={
                mode === "ai-edit"
                  ? `Describe an AI edit${selectedComponentName ? ` for "${selectedComponentName}"` : ""} (e.g. "Make the rotors brushed titanium and widen the arms")`
                  : "Describe any 3D object, vehicle, gadget, architecture, or character in detail..."
              }
              className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none focus:border-cyan-500 resize-none"
            />
          </div>

          {showNegative && mode !== "ai-edit" && (
            <input
              type="text"
              value={negativePrompt}
              onChange={(e) => onNegativePromptChange(e.target.value)}
              placeholder="Negative prompt (elements to avoid, e.g., melted geometry, floating parts)..."
              className="w-full px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] outline-none focus:border-cyan-500"
            />
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {mode !== "ai-edit" && (
            <button
              type="button"
              onClick={() => setShowNegative((v) => !v)}
              className="px-2.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap cursor-pointer"
              title="Toggle Negative Prompt"
            >
              {showNegative ? "Hide Neg" : "+ Neg"}
            </button>
          )}

          {mode !== "ai-edit" && (
            <button
              type="button"
              onClick={onEnhancePrompt}
              disabled={isEnhancingPrompt || !prompt.trim()}
              className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl border border-blue-500/35 bg-blue-500/10 hover:bg-blue-500/20 disabled:opacity-40 text-blue-700 dark:text-cyan-300 text-xs font-semibold whitespace-nowrap cursor-pointer"
              title="Enhance prompt with Gemini 3D Planner"
            >
              {isEnhancingPrompt ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <Wand2 className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>Enhance</span>
            </button>
          )}

          {isGenerating ? (
            <button
              type="button"
              onClick={onCancelGenerate}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-500 hover:bg-rose-400 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Cancel</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onSubmitGenerate}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#1d4ed8] via-[#0ea5e9] to-[#ec4899] hover:brightness-110 text-white text-xs font-semibold whitespace-nowrap cursor-pointer shadow-sm"
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span>{mode === "ai-edit" ? "Apply AI Edit" : "Generate 3D"}</span>
            </button>
          )}
        </div>
      </div>

      {/* Cost transparency note when external cloud engine is selected */}
      {isPaidSelected && capabilities?.billingEstimate?.cloudNote && (
        <div className="text-[10px] text-amber-600 dark:text-amber-300/90 px-1">
          {capabilities.billingEstimate.cloudNote}
        </div>
      )}
    </div>
  );
}
