import React, { useState, useEffect, useRef } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import {
  ChevronDown,
  ChevronUp,
  FileText,
  Edit3,
  Terminal,
  Lightbulb,
  CheckCircle2,
  Search,
  Check,
  Hammer,
  XCircle,
  Package,
  Wrench,
  Eye,
  Trash2,
  FlaskConical,
  ShieldCheck,
  Clock,
  Slash,
} from "lucide-react";
import { CodexAgentAction } from "../types/codex";

interface CodexActionHistoryProps {
  actions: CodexAgentAction[];
  modelName?: string;
  durationText?: string;
  isRunning?: boolean;
  startedAt?: number | null;
  isDarkMode?: boolean;
}

function formatLiveRunningTime(totalSec: number): string {
  const safeSec = Math.max(0, Math.floor(totalSec));
  if (safeSec < 60) {
    return `Running for ${safeSec} sec`;
  }
  const mins = Math.floor(safeSec / 60);
  const rem = safeSec % 60;
  return rem > 0 ? `Running for ${mins} min ${rem} sec` : `Running for ${mins} min`;
}

function formatActionTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], {
      hour12: false,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return "";
  }
}

function formatActionDuration(act: CodexAgentAction): string | null {
  if (typeof act.durationMs === "number" && act.durationMs >= 0) {
    if (act.durationMs < 1000) return `${Math.round(act.durationMs)}ms`;
    return `${(act.durationMs / 1000).toFixed(1)}s`;
  }
  if (typeof act.durationSec === "number" && act.durationSec >= 0) {
    return `${act.durationSec}s`;
  }
  return null;
}

const ACTION_REMARK_PLUGINS = [remarkGfm, remarkMath];
const ACTION_REHYPE_PLUGINS = [rehypeKatex];

const ThoughtMarkdown: React.FC<{ details: string; isDarkMode: boolean }> = React.memo(({ details, isDarkMode }) => (
  <ReactMarkdown
    remarkPlugins={ACTION_REMARK_PLUGINS}
    rehypePlugins={ACTION_REHYPE_PLUGINS}
    components={{
      p: ({ children }) => <p className="mb-1.5 last:mb-0">{children}</p>,
      strong: ({ children }) => (
        <strong className={`font-bold ${isDarkMode ? "text-white" : "text-slate-950"}`}>{children}</strong>
      ),
      code: ({ children }) => (
        <code
          className={`px-1 py-0.5 rounded font-mono text-[10px] ${
            isDarkMode ? "bg-slate-800/90 text-purple-300" : "bg-slate-200/80 text-purple-800"
          }`}
        >
          {children}
        </code>
      ),
      ul: ({ children }) => <ul className="list-disc pl-4 mb-1.5 space-y-0.5">{children}</ul>,
      ol: ({ children }) => <ol className="list-decimal pl-4 mb-1.5 space-y-0.5">{children}</ol>,
    }}
  >
    {details}
  </ReactMarkdown>
));

export const CodexActionHistory: React.FC<CodexActionHistoryProps> = React.memo(({
  actions,
  modelName = "Adi Codex 2.0",
  durationText,
  isRunning = false,
  startedAt,
  isDarkMode = true,
}) => {
  const [isExpanded, setIsExpanded] = useState(true);
  const [expandedDiagnostics, setExpandedDiagnostics] = useState<Record<string, boolean>>({});
  const fallbackStartRef = useRef<number>(Date.now());
  const firstActionStart = actions?.[0]?.startedAt || actions?.[0]?.timestamp;

  const [elapsedSec, setElapsedSec] = useState<number>(() => {
    if (!isRunning) return 0;
    const base = startedAt || firstActionStart || fallbackStartRef.current;
    return Math.max(0, Math.floor((Date.now() - base) / 1000));
  });

  useEffect(() => {
    if (!isRunning) {
      fallbackStartRef.current = Date.now();
      return;
    }
    const base = startedAt || firstActionStart || fallbackStartRef.current;
    const updateElapsed = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - base) / 1000)));
    };
    updateElapsed();
    const intervalId = setInterval(updateElapsed, 500);
    return () => clearInterval(intervalId);
  }, [isRunning, startedAt, firstActionStart]);

  if (!actions || actions.length === 0) return null;

  const toggleDiag = (id: string) => {
    setExpandedDiagnostics((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const failedCount = actions.filter((a) => a.status === "failed").length;
  const cancelledCount = actions.filter((a) => a.status === "cancelled").length;

  return (
    <div className="w-full mb-4 font-sans select-text">
      {/* Top Model and Runtime Line */}
      <div
        className={`flex items-center gap-2 px-1 mb-2 text-xs font-mono ${
          isDarkMode ? "text-slate-400" : "text-slate-600"
        }`}
      >
        <span className={`font-semibold ${isDarkMode ? "text-slate-200" : "text-slate-800"}`}>
          {modelName}
        </span>
        {durationText && (
          <>
            <span>•</span>
            <span className="tabular-nums">{durationText}</span>
          </>
        )}
        {isRunning && (
          <span className="flex items-center gap-1.5 font-sans font-semibold text-[11px] ml-auto">
            <span className="w-2 h-2 rounded-full bg-blue-400 animate-ping" />
            <span className={`tabular-nums ${isDarkMode ? "adi-status-shimmer-dark" : "adi-status-shimmer-light"}`}>
              {formatLiveRunningTime(elapsedSec)}
            </span>
          </span>
        )}
      </div>

      {/* Action History Collapsible Container */}
      <div
        className={`rounded-2xl border transition-all overflow-hidden shadow-md ${
          isDarkMode
            ? "bg-[#0b0f1f]/90 border-slate-800/90"
            : "bg-slate-50 border-slate-200"
        }`}
      >
        <button
          onClick={() => setIsExpanded(!isExpanded)}
          className={`w-full flex items-center justify-between px-4 py-3 text-left transition-colors border-b ${
            isDarkMode
              ? "border-slate-800/60 hover:bg-slate-800/30 text-slate-200"
              : "border-slate-200 hover:bg-slate-100/70 text-slate-800"
          }`}
        >
          <div className="flex items-center gap-2 flex-wrap">
            <FileText className="w-4 h-4 text-purple-500" />
            <span className="font-bold text-xs sm:text-sm tracking-tight">Action history</span>
            <span
              className={`text-[10px] px-2 py-0.5 rounded-md font-mono font-semibold border tabular-nums ${
                isDarkMode
                  ? "bg-purple-500/15 text-purple-300 border-purple-500/25"
                  : "bg-purple-100 text-purple-700 border-purple-200"
              }`}
            >
              {actions.length} {actions.length === 1 ? "step" : "steps"}
            </span>
            {failedCount > 0 && (
              <span className="text-[10px] px-2 py-0.5 rounded-md font-mono font-semibold border bg-red-500/15 text-red-400 border-red-500/30 tabular-nums">
                {failedCount} failed
              </span>
            )}
            {cancelledCount > 0 && (
              <span className="text-[10px] px-2 py-0.5 rounded-md font-mono font-semibold border bg-amber-500/15 text-amber-400 border-amber-500/30 tabular-nums">
                {cancelledCount} cancelled
              </span>
            )}
          </div>

          <div className={isDarkMode ? "text-slate-400 hover:text-white p-1" : "text-slate-500 hover:text-slate-900 p-1"}>
            {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </div>
        </button>

        {isExpanded && (
          <div className="p-3 sm:p-4 space-y-3.5 text-xs">
            {actions.map((act) => {
              const isPending = act.status === "pending";
              const isActRunning = act.status === "running" || act.status === "in_progress";
              const isFailed = act.status === "failed";
              const isCancelled = act.status === "cancelled";
              const op = act.operation;

              const isThought =
                op === "think" ||
                act.type === "THOUGHT" ||
                act.kind === "thought" ||
                act.label.toLowerCase().includes("thought");
              const isDelete = op === "delete" || act.kind === "delete_file";
              const isRead =
                op === "read" ||
                op === "inspect" ||
                op === "search" ||
                act.kind === "read_file" ||
                act.kind === "search_files" ||
                act.kind === "list_files" ||
                act.kind === "inspect_project" ||
                act.kind === "inspect_errors";
              const isEdit =
                op === "edit" ||
                op === "create" ||
                op === "rename" ||
                act.kind === "edit_file" ||
                act.kind === "create_file" ||
                act.kind === "rename_file";
              const isInstall = op === "install" || act.kind === "install";
              const isFix = op === "fix" || act.type === "ERROR_FIX" || act.kind === "fix_error";
              const isPreview = op === "preview" || act.kind === "restart_server";
              const isTypecheck = op === "typecheck" || act.type === "TYPECHECK_ACTION" || act.kind === "typecheck";
              const isTest = op === "test" || act.type === "TEST_ACTION" || act.kind === "test";
              const isLint =
                op === "lint" ||
                act.type === "LINT_ACTION" ||
                act.kind === "lint";
              const isBuild =
                op === "build" ||
                act.type === "BUILD_ACTION" ||
                act.kind === "build";
              const isCmd =
                op === "exec" ||
                act.kind === "command" ||
                (act.type === "COMMAND_EXECUTION" && !isPreview && !isInstall);

              const hasDiag = Boolean(act.errorDetails || (act.commandOutput && !act.command));
              const isDiagOpen = Boolean(expandedDiagnostics[act.id]) || isFailed;
              const durLabel = formatActionDuration(act);
              const timeLabel = formatActionTime(act.startedAt || act.timestamp);

              return (
                <div key={act.id} className="flex items-start gap-3 group">
                  <div className="shrink-0 pt-0.5">
                    {isFailed ? (
                      <XCircle className="w-4 h-4 text-red-500" />
                    ) : isCancelled ? (
                      <Slash className="w-4 h-4 text-amber-400" />
                    ) : isPending ? (
                      <Clock className="w-4 h-4 text-slate-400" />
                    ) : isThought ? (
                      <Lightbulb className="w-4 h-4 text-amber-400" />
                    ) : isDelete ? (
                      <Trash2 className="w-4 h-4 text-rose-400" />
                    ) : isRead ? (
                      <Search className="w-4 h-4 text-blue-400" />
                    ) : isEdit ? (
                      <Edit3 className="w-4 h-4 text-pink-400" />
                    ) : isInstall ? (
                      <Package className="w-4 h-4 text-violet-400" />
                    ) : isFix ? (
                      <Wrench className="w-4 h-4 text-orange-400" />
                    ) : isTest ? (
                      <FlaskConical className="w-4 h-4 text-emerald-400" />
                    ) : isTypecheck ? (
                      <ShieldCheck className="w-4 h-4 text-sky-400" />
                    ) : isCmd ? (
                      <Terminal className="w-4 h-4 text-emerald-400" />
                    ) : isLint ? (
                      <Search className="w-4 h-4 text-cyan-400" />
                    ) : isBuild ? (
                      <Hammer className="w-4 h-4 text-indigo-400" />
                    ) : isPreview ? (
                      <Eye className="w-4 h-4 text-teal-400" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap min-w-0">
                        <span
                          className={`font-semibold tracking-tight text-xs sm:text-[13px] ${
                            isFailed
                              ? "text-red-500"
                              : isCancelled
                              ? "text-amber-400"
                              : isActRunning
                              ? isDarkMode
                                ? "adi-status-shimmer-dark"
                                : "adi-status-shimmer-light"
                              : isDarkMode
                              ? "text-slate-200"
                              : "text-slate-800"
                          }`}
                        >
                          {act.label}
                        </span>

                        {op && (
                          <span
                            className={`font-mono text-[10px] uppercase px-1.5 py-0.5 rounded border ${
                              isDarkMode
                                ? "bg-slate-900 border-slate-700 text-slate-400"
                                : "bg-white border-slate-300 text-slate-600"
                            }`}
                          >
                            {op}
                          </span>
                        )}

                        {typeof act.exitCode === "number" && (
                          <span
                            className={`font-mono text-[10px] px-1.5 py-0.5 rounded border tabular-nums ${
                              act.exitCode === 0
                                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-500"
                                : "bg-red-500/10 border-red-500/30 text-red-500"
                            }`}
                          >
                            exit {act.exitCode}
                          </span>
                        )}

                        {durLabel && (
                          <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                            {durLabel}
                          </span>
                        )}

                        {timeLabel && (
                          <span className="font-mono text-[10px] text-slate-500/80 hidden sm:inline tabular-nums">
                            {timeLabel}
                          </span>
                        )}
                      </div>

                      {!act.affectedFile && (
                        <>
                          {isActRunning ? (
                            <div className="w-4 h-4 rounded-full border-2 border-pink-400 border-t-transparent animate-spin shrink-0" />
                          ) : isPending ? (
                            <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          ) : isCancelled ? (
                            <span className="text-[10px] font-mono text-amber-400 shrink-0">cancelled</span>
                          ) : isFailed ? (
                            <XCircle className="w-4 h-4 text-red-500 shrink-0" />
                          ) : act.status === "completed" && !isThought ? (
                            <div className="w-4 h-4 rounded-full border border-emerald-500/40 text-emerald-500 flex items-center justify-center shrink-0">
                              <Check className="w-2.5 h-2.5 stroke-[2.5]" />
                            </div>
                          ) : null}
                        </>
                      )}
                    </div>

                    {act.affectedFile && !act.command && (
                      <div className="mt-1.5 flex items-center justify-between gap-2">
                        <div
                          className={`font-mono text-[11px] border px-2.5 py-1 rounded-lg truncate max-w-[85%] ${
                            isDarkMode
                              ? "text-slate-300 bg-slate-900/70 border-slate-800/80"
                              : "text-slate-800 bg-white border-slate-300"
                          }`}
                        >
                          {act.affectedFile}
                        </div>
                        {isActRunning ? (
                          <div className="w-4 h-4 rounded-full border-2 border-pink-400 border-t-transparent animate-spin shrink-0" />
                        ) : isPending ? (
                          <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        ) : isCancelled ? (
                          <Slash className="w-4 h-4 text-amber-400 shrink-0" />
                        ) : isFailed ? (
                          <XCircle className="w-4 h-4 text-red-500 shrink-0" />
                        ) : (
                          <div
                            className="w-4 h-4 rounded-full border border-emerald-500/50 text-emerald-500 flex items-center justify-center shrink-0"
                            title="Completed"
                          >
                            <Check className="w-2.5 h-2.5 stroke-[2.5]" />
                          </div>
                        )}
                      </div>
                    )}

                    {act.details && !act.command && (
                      act.type === "THOUGHT" ? (
                        <div
                          className={`mt-1 text-[11px] leading-relaxed break-words max-h-56 overflow-y-auto markdown-body ${
                            isDarkMode ? "text-slate-300" : "text-slate-700"
                          }`}
                        >
                          <ThoughtMarkdown details={act.details} isDarkMode={isDarkMode} />
                        </div>
                      ) : (
                        <div
                          className={`mt-1 text-[11px] leading-relaxed font-mono whitespace-pre-wrap break-words max-h-48 overflow-y-auto ${
                            isDarkMode ? "text-slate-400" : "text-slate-600"
                          }`}
                        >
                          {act.details}
                        </div>
                      )
                    )}

                    {act.command && (
                      <div
                        className={`mt-2 rounded-xl border overflow-hidden font-mono text-[11px] ${
                          isDarkMode
                            ? "border-slate-800 bg-[#060812]"
                            : "border-slate-300 bg-slate-900 text-slate-100"
                        }`}
                      >
                        <div className="px-3 py-1.5 bg-slate-900/95 text-emerald-400 flex items-center justify-between gap-2 border-b border-slate-800/80">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 text-[10px] font-bold uppercase tracking-wider shrink-0">
                              Sandbox
                            </span>
                            <span className="text-slate-500 select-none">$</span>
                            <span className="text-slate-200 font-semibold truncate">{act.command}</span>
                          </div>
                          {typeof act.exitCode === "number" && (
                            <span
                              className={`text-[10px] shrink-0 tabular-nums ${
                                act.exitCode === 0 ? "text-emerald-400" : "text-red-400"
                              }`}
                            >
                              {act.exitCode === 0 ? "OK" : `ERR ${act.exitCode}`}
                            </span>
                          )}
                        </div>
                        {act.commandOutput && (
                          <pre className="p-3 text-slate-300 whitespace-pre-wrap leading-relaxed max-h-44 overflow-y-auto">
                            {act.commandOutput}
                          </pre>
                        )}
                      </div>
                    )}

                    {hasDiag && (
                      <div className="mt-1.5">
                        <button
                          onClick={() => toggleDiag(act.id)}
                          className={`text-[11px] font-mono underline ${
                            isFailed
                              ? "text-red-400 hover:text-red-300"
                              : isDarkMode
                              ? "text-slate-400 hover:text-slate-200"
                              : "text-slate-600 hover:text-slate-900"
                          }`}
                        >
                          {isDiagOpen ? "Hide diagnostics" : "View diagnostics"}
                        </button>
                        {isDiagOpen && (
                          <pre
                            className={`mt-1.5 p-2.5 rounded-lg border font-mono text-[11px] whitespace-pre-wrap max-h-44 overflow-y-auto ${
                              isFailed
                                ? "bg-red-950/40 border-red-500/30 text-red-300"
                                : isDarkMode
                                ? "bg-slate-950 border-slate-800 text-slate-300"
                                : "bg-slate-900 border-slate-700 text-slate-200"
                            }`}
                          >
                            {act.errorDetails || act.commandOutput}
                          </pre>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
});
