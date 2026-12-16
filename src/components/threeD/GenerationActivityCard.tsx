import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Layers,
  Loader2,
  Minimize2,
  Maximize2,
  RefreshCw,
  Terminal,
  Wrench,
  X,
} from "lucide-react";
import {
  type ThreeDJobProgress,
  type ThreeDProgressivePreviewStage,
} from "../../services/threeDGeneration";

interface GenerationActivityCardProps {
  isMobile: boolean;
  isGenerating: boolean;
  progress: ThreeDJobProgress | null;
  errorMsg: string | null;
  elapsedSeconds: number;
  activePreviewUrl?: string | null;
  onSelectPreviewUrl?: (url: string) => void;
  onCancel: () => void;
  onRetry: () => void;
  onDismiss: () => void;
}

const PROGRESSIVE_STAGE_ORDER: Array<{
  id: ThreeDProgressivePreviewStage;
  shortLabel: string;
}> = [
  { id: "clay_base", shortLabel: "1. Clay" },
  { id: "clay_assembly", shortLabel: "2. Parts" },
  { id: "clay_refined", shortLabel: "3. QA Mesh" },
  { id: "pbr_materials", shortLabel: "4. PBR" },
  { id: "final_export", shortLabel: "5. Final" },
];

function formatTimeStamp(ts: number): string {
  try {
    const d = new Date(ts);
    return d.toLocaleTimeString([], {
      hour12: false,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return "";
  }
}

function formatProviderLabel(provider?: string): string {
  switch (provider) {
    case "astra-procedural":
      return "Gemini Procedural 3D";
    case "astra-blender":
      return "Gemini + Blender Engine";
    case "fal":
    case "gemini-fal":
      return "Gemini + fal.ai Cloud";
    case "tripo":
    case "gemini-tripo":
      return "Gemini + Tripo 3D";
    case "gemini":
      return "Gemini 3D Architect";
    default:
      return provider || "Adi Astra 3D";
  }
}

export function GenerationActivityCard({
  isMobile,
  isGenerating,
  progress,
  errorMsg,
  elapsedSeconds,
  activePreviewUrl,
  onSelectPreviewUrl,
  onCancel,
  onRetry,
  onDismiss,
}: GenerationActivityCardProps) {
  const [minimized, setMinimized] = useState(false);
  const [logsExpanded, setLogsExpanded] = useState(false);

  const status = progress?.status;
  const isCancelled = status === "cancelled";
  const isTimedOut = status === "timed_out";
  const isFailed = status === "failed" || (!isGenerating && Boolean(errorMsg) && !isCancelled && !isTimedOut);
  const isCompleted = status === "completed" && !errorMsg;
  const isRunning =
    isGenerating ||
    status === "queued" ||
    status === "analyzing" ||
    status === "generating" ||
    status === "repairing" ||
    status === "texturing" ||
    status === "validating" ||
    status === "uploading";

  const indeterminate = Boolean(progress?.indeterminateProgress);
  const pct = Math.max(0, Math.min(100, Math.round(progress?.progress ?? 0)));

  const stages = progress?.stages || [];
  const executionLogs = progress?.executionLogs || [];
  const previews = progress?.previews || [];

  const previewMap = useMemo(() => {
    const map = new Map<ThreeDProgressivePreviewStage, { url: string; label: string }>();
    for (const p of previews) {
      map.set(p.stage, { url: p.url, label: p.label });
    }
    return map;
  }, [previews]);

  const headlineText = useMemo(() => {
    if (errorMsg && !isRunning) return errorMsg;
    if (progress?.statusMessage) return progress.statusMessage;
    if (isRunning) return "Initializing Adi Astra 3D pipeline...";
    return "Generation activity";
  }, [errorMsg, isRunning, progress?.statusMessage]);

  const statusAccentClass = isRunning
    ? "border-cyan-500/40"
    : isCompleted
    ? "border-emerald-500/40"
    : isCancelled
    ? "border-amber-500/45"
    : "border-rose-500/45";

  const renderStatusIcon = () => {
    if (isRunning) return <Loader2 className="w-4 h-4 text-cyan-500 animate-spin shrink-0" />;
    if (isCompleted) return <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />;
    if (isCancelled) return <Ban className="w-4 h-4 text-amber-500 shrink-0" />;
    if (isTimedOut) return <Clock className="w-4 h-4 text-rose-500 shrink-0" />;
    return <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" />;
  };

  if (!progress && !isGenerating && !errorMsg) {
    return null;
  }

  return (
    <section
      aria-label="3D Generation Activity"
      data-testid="generation-activity-card"
      className={`pointer-events-auto absolute z-20 ${
        isMobile
          ? "bottom-2.5 left-2.5 right-2.5"
          : minimized
          ? "top-3 left-14 w-[290px]"
          : "top-3 left-14 w-[338px] max-w-[calc(100%-8.5rem)]"
      } rounded-xl bg-white/95 dark:bg-[#0d1322]/95 border ${statusAccentClass} shadow-xl text-slate-900 dark:text-slate-100 overflow-hidden`}
    >
      {/* Card Header */}
      <div className="px-3 py-2 flex items-center justify-between gap-2 border-b border-slate-200/80 dark:border-slate-800/90">
        <div className="flex items-center gap-2 min-w-0">
          {renderStatusIcon()}
          <div className="min-w-0">
            <div className="text-[11px] font-bold tracking-tight truncate">
              {isRunning
                ? progress?.currentTool
                  ? `${progress.currentTool}`
                  : "Adi Astra 3D Pipeline"
                : isCompleted
                ? "3D Generation Complete"
                : isCancelled
                ? "Generation Cancelled"
                : isTimedOut
                ? "Generation Timed Out"
                : "Generation Failed"}
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
              {formatProviderLabel(progress?.currentProvider || progress?.providerUsed)}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span
            className="text-[11px] font-semibold tabular-nums text-cyan-600 dark:text-cyan-400"
            data-testid="activity-progress-label"
          >
            {isRunning
              ? indeterminate
                ? `${elapsedSeconds}s`
                : `${pct}% · ${elapsedSeconds}s`
              : isCompleted
              ? "100%"
              : `${pct}%`}
          </span>

          <button
            type="button"
            onClick={() => setMinimized((v) => !v)}
            title={minimized ? "Expand activity panel" : "Minimize activity panel"}
            aria-label={minimized ? "Expand activity panel" : "Minimize activity panel"}
            className={`${
              isMobile ? "min-w-[36px] min-h-[36px]" : "p-1"
            } rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer`}
          >
            {minimized ? <Maximize2 className="w-3.5 h-3.5" /> : <Minimize2 className="w-3.5 h-3.5" />}
          </button>

          {!isRunning && (
            <button
              type="button"
              onClick={onDismiss}
              title="Dismiss"
              aria-label="Dismiss activity card"
              className={`${
                isMobile ? "min-w-[36px] min-h-[36px]" : "p-1"
              } rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer`}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Progress Track (always visible even when minimized) */}
      <div className="h-1.5 w-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
        {isRunning && indeterminate ? (
          <div className="h-full rounded-full bg-gradient-to-r from-blue-600 via-cyan-400 to-sky-500 astra-indeterminate-bar" />
        ) : (
          <div
            className={`h-full transition-all duration-300 ${
              isFailed || isTimedOut
                ? "bg-rose-500"
                : isCancelled
                ? "bg-amber-500"
                : isCompleted
                ? "bg-emerald-500"
                : "bg-gradient-to-r from-blue-600 via-cyan-400 to-sky-400"
            }`}
            style={{ width: `${isCompleted ? 100 : pct}%` }}
          />
        )}
      </div>

      {/* Expanded Body */}
      {!minimized && (
        <div className="p-3 space-y-2.5 text-xs">
          {/* Live Status Text */}
          <p className="text-[11px] leading-snug text-slate-700 dark:text-slate-200 font-medium">
            {headlineText}
          </p>

          {/* Progressive 3D Viewport Stage Strip (Tripo-style Clay -> Assembly -> QA -> PBR -> Final) */}
          {previews.length > 0 && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <span className="flex items-center gap-1">
                  <Layers className="w-3 h-3 text-cyan-500" />
                  <span>Progressive 3D View</span>
                </span>
                <span className="tabular-nums">{previews.length}/5 stages</span>
              </div>
              <div className="grid grid-cols-5 gap-1">
                {PROGRESSIVE_STAGE_ORDER.map((item) => {
                  const ref = previewMap.get(item.id);
                  const isCurrent = Boolean(ref?.url && activePreviewUrl === ref.url);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={!ref?.url || !onSelectPreviewUrl}
                      onClick={() => ref?.url && onSelectPreviewUrl?.(ref.url)}
                      title={ref ? `${ref.label} — click to inspect` : `${item.shortLabel} pending`}
                      className={`px-1 py-1 rounded-md text-[10px] font-semibold truncate border text-center transition-colors ${
                        isCurrent
                          ? "bg-cyan-500/20 border-cyan-500 text-cyan-700 dark:text-cyan-300 cursor-pointer"
                          : ref
                          ? "bg-slate-100 dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-cyan-500 cursor-pointer"
                          : "bg-slate-50 dark:bg-slate-950/60 border-slate-200/70 dark:border-slate-800/80 text-slate-400 dark:text-slate-600 cursor-default"
                      }`}
                    >
                      {item.shortLabel}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Pipeline Stages Checklist */}
          {stages.length > 0 && (
            <div className="max-h-36 overflow-y-auto custom-scrollbar space-y-1 pr-0.5">
              {stages.map((st) => (
                <div
                  key={st.id}
                  className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg bg-slate-50 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800/80 text-[11px]"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    {st.status === "running" ? (
                      <Loader2 className="w-3 h-3 text-cyan-500 animate-spin shrink-0" />
                    ) : st.status === "completed" ? (
                      <CheckCircle2 className="w-3 h-3 text-emerald-500 shrink-0" />
                    ) : st.status === "failed" ? (
                      <AlertTriangle className="w-3 h-3 text-rose-500 shrink-0" />
                    ) : st.status === "cancelled" ? (
                      <Ban className="w-3 h-3 text-amber-500 shrink-0" />
                    ) : (
                      <Wrench className="w-3 h-3 text-slate-400 dark:text-slate-600 shrink-0" />
                    )}
                    <span className="truncate font-medium">{st.label}</span>
                  </div>
                  <span
                    className={`text-[10px] font-semibold capitalize shrink-0 ${
                      st.status === "running"
                        ? "text-cyan-600 dark:text-cyan-400"
                        : st.status === "completed"
                        ? "text-emerald-600 dark:text-emerald-400"
                        : st.status === "failed"
                        ? "text-rose-500"
                        : st.status === "cancelled"
                        ? "text-amber-500"
                        : "text-slate-400 dark:text-slate-500"
                    }`}
                  >
                    {st.status}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Action Row + Logs Toggle */}
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => setLogsExpanded((v) => !v)}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-cyan-600 dark:hover:text-cyan-300 cursor-pointer min-h-[32px]"
            >
              <Terminal className="w-3.5 h-3.5 shrink-0" />
              <span>Logs ({executionLogs.length})</span>
              {logsExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>

            <div className="flex items-center gap-1.5">
              {isRunning && (
                <button
                  type="button"
                  onClick={onCancel}
                  data-testid="activity-cancel-btn"
                  className={`inline-flex items-center gap-1 px-2.5 ${
                    isMobile ? "min-h-[44px]" : "py-1"
                  } rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-rose-600 dark:text-rose-300 text-[11px] font-semibold cursor-pointer`}
                >
                  <Ban className="w-3 h-3" />
                  <span>Cancel</span>
                </button>
              )}

              {(isFailed || isCancelled || isTimedOut) && (
                <button
                  type="button"
                  onClick={onRetry}
                  data-testid="activity-retry-btn"
                  className={`inline-flex items-center gap-1 px-2.5 ${
                    isMobile ? "min-h-[44px]" : "py-1"
                  } rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-[11px] font-semibold cursor-pointer`}
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Retry</span>
                </button>
              )}
            </div>
          </div>

          {/* Expandable Execution Log Panel */}
          {logsExpanded && (
            <div
              data-testid="activity-execution-logs"
              className="max-h-40 overflow-y-auto custom-scrollbar rounded-lg bg-slate-950 text-slate-200 p-2 space-y-1.5 border border-slate-800 font-mono text-[10px]"
            >
              {executionLogs.length === 0 ? (
                <div className="text-slate-500">Waiting for tool telemetry…</div>
              ) : (
                executionLogs.map((entry) => (
                  <div key={entry.id} className="leading-snug border-b border-slate-900 pb-1 last:border-b-0 last:pb-0">
                    <div className="flex items-center justify-between gap-2 text-slate-400">
                      <span className="truncate text-cyan-400">
                        [{entry.tool}] · {entry.provider}
                      </span>
                      <span className="shrink-0 tabular-nums">{formatTimeStamp(entry.timestamp)}</span>
                    </div>
                    <div
                      className={
                        entry.status === "failed"
                          ? "text-rose-300"
                          : entry.status === "repaired"
                          ? "text-amber-300"
                          : entry.status === "cancelled"
                          ? "text-amber-200"
                          : "text-slate-200"
                      }
                    >
                      {entry.message}
                    </div>
                    {entry.error && <div className="text-rose-400">{entry.error}</div>}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
