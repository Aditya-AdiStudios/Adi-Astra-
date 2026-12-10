import React, { useState, useMemo } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  ChevronDown,
  ChevronRight,
  CheckCircle2,
  XCircle,
  Loader2,
  Clock,
  Wrench,
  Globe,
  FileText,
  FileSearch,
  Terminal,
  Brain,
  Plug,
  Sparkles,
  ShieldCheck,
  ShieldAlert,
  Ban,
  Compass,
  Users,
  ListFilter,
  Code2,
} from "lucide-react";
import type { AgentCardCategory, AgentEvent, AgentEventStatus } from "../types";

interface ToolExecutionTimelineProps {
  events?: AgentEvent[];
  isGenerating?: boolean;
  isDarkMode?: boolean;
}

function formatDurationMs(ms?: number): string {
  if (typeof ms !== "number" || ms < 0 || Number.isNaN(ms)) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatClockTime(ts?: number): string {
  if (!ts) return "";
  try {
    return new Date(ts).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return "";
  }
}

function resolveCardCategory(ev: AgentEvent): AgentCardCategory {
  if (ev.cardType) return ev.cardType;
  if (ev.status === "failed" || ev.error) return "error";
  switch (ev.type) {
    case "PLANNING":
    case "ANALYSIS":
      return "agent_planning";
    case "THINKING":
      return "agent_thinking";
    case "TOOL_SELECTION":
      return "tool_selection";
    case "PLUGIN_EXECUTION":
    case "MCP_TOOL":
      return "plugin_execution";
    case "WEB_READING":
      return "browser_navigation";
    case "BROWSER_ACTION":
      return "browser_action";
    case "WEB_SEARCH":
    case "DEEP_RESEARCH":
      return "tool_execution";
    case "FILE_READING":
    case "PDF_ANALYSIS":
      return "file_reading";
    case "file_generation":
      return "file_operation";
    case "CODE_GENERATION":
    case "CODE_EDITING":
      return "code_generation";
    case "CODE_EXECUTION":
    case "CODE_CHECK":
      return "code_execution";
    case "VERIFICATION":
      return "verification";
    default:
      return "tool_execution";
  }
}

function getCategoryLabel(cat: AgentCardCategory): string {
  switch (cat) {
    case "agent_planning":
      return "Agent Planning";
    case "agent_thinking":
      return "Agent Thinking";
    case "agent_selection":
      return "Agent Selection";
    case "tool_selection":
      return "Tool Selection";
    case "plugin_execution":
      return "Plugin Execution";
    case "browser_navigation":
      return "Browser Navigation";
    case "browser_action":
      return "Browser Action";
    case "file_reading":
      return "File Reading";
    case "file_operation":
      return "File Operation";
    case "code_generation":
      return "Code Generation";
    case "code_execution":
      return "Code Execution";
    case "verification":
      return "Verification";
    case "error":
      return "Error";
    case "tool_execution":
    default:
      return "Tool Execution";
  }
}

function getStatusLabel(status: AgentEventStatus): string {
  switch (status) {
    case "waiting":
      return "Waiting";
    case "pending":
      return "Pending";
    case "running":
      return "Running";
    case "completed":
      return "Completed";
    case "failed":
      return "Failed";
    case "requires_approval":
      return "Approval Required";
    case "cancelled":
      return "Cancelled";
    default:
      return String(status);
  }
}

function getStepIcon(ev: AgentEvent, category: AgentCardCategory) {
  if (ev.status === "requires_approval") {
    return <ShieldAlert className="w-3.5 h-3.5 text-amber-500 shrink-0" />;
  }
  if (ev.status === "cancelled") {
    return <Ban className="w-3.5 h-3.5 text-slate-400 shrink-0" />;
  }
  if (ev.status === "failed" || category === "error") {
    return <XCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />;
  }
  if (ev.status === "running") {
    return <Loader2 className="w-3.5 h-3.5 text-blue-500 animate-spin shrink-0" />;
  }
  switch (category) {
    case "agent_planning":
      return <Brain className="w-3.5 h-3.5 text-purple-500 shrink-0" />;
    case "agent_thinking":
      return <Sparkles className="w-3.5 h-3.5 text-indigo-400 shrink-0" />;
    case "agent_selection":
      return <Users className="w-3.5 h-3.5 text-indigo-500 shrink-0" />;
    case "tool_selection":
      return <ListFilter className="w-3.5 h-3.5 text-blue-400 shrink-0" />;
    case "plugin_execution":
      return <Plug className="w-3.5 h-3.5 text-cyan-500 shrink-0" />;
    case "browser_navigation":
    case "browser_action":
      return <Compass className="w-3.5 h-3.5 text-sky-500 shrink-0" />;
    case "file_reading":
      return <FileSearch className="w-3.5 h-3.5 text-amber-500 shrink-0" />;
    case "file_operation":
      return <FileText className="w-3.5 h-3.5 text-amber-500 shrink-0" />;
    case "code_generation":
      return <Code2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
    case "code_execution":
      return <Terminal className="w-3.5 h-3.5 text-emerald-500 shrink-0" />;
    case "verification":
      return <ShieldCheck className="w-3.5 h-3.5 text-teal-500 shrink-0" />;
    case "tool_execution":
    default:
      return ev.type === "WEB_SEARCH" ? (
        <Globe className="w-3.5 h-3.5 text-cyan-500 shrink-0" />
      ) : ev.status === "completed" ? (
        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
      ) : (
        <Wrench className="w-3.5 h-3.5 text-blue-500 shrink-0" />
      );
  }
}

export const ToolExecutionTimeline: React.FC<ToolExecutionTimelineProps> = ({
  events = [],
  isGenerating = false,
  isDarkMode = false,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [expandedStepIds, setExpandedStepIds] = useState<Record<string, boolean>>({});

  const visibleEvents = useMemo(() => {
    return (events || []).filter((e) => Boolean(e && (e.title || e.stateLabel || e.agentName)));
  }, [events]);

  const summary = useMemo(() => {
    if (visibleEvents.length === 0) return null;
    const hasFailed = visibleEvents.some((e) => e.status === "failed");
    const hasApproval = visibleEvents.some((e) => e.status === "requires_approval");
    const hasCancelled = visibleEvents.some((e) => e.status === "cancelled");
    const runningEvent = [...visibleEvents].reverse().find((e) => e.status === "running");
    const lastEvent = visibleEvents[visibleEvents.length - 1];
    const startTs = visibleEvents.reduce((min, e) => {
      const t = e.startTime || e.timestamp;
      return t && t < min ? t : min;
    }, visibleEvents[0].startTime || visibleEvents[0].timestamp || Date.now());
    const endTs = visibleEvents.reduce((max, e) => {
      const t = e.endTime || e.timestamp || startTs;
      return t > max ? t : max;
    }, startTs);
    const totalDurationMs = Math.max(0, endTs - startTs);
    const activeLabel = runningEvent
      ? `${runningEvent.agentName ? `${runningEvent.agentName}: ` : ""}${runningEvent.stateLabel || runningEvent.title}`
      : hasApproval
      ? "Awaiting user approval"
      : hasCancelled
      ? "Cancelled by user"
      : hasFailed
      ? "Completed with tool errors"
      : lastEvent?.stateLabel === "Research completed"
      ? "Research completed"
      : "Activity completed";

    const completedCount = visibleEvents.filter((e) => e.status === "completed").length;

    return {
      hasRunning: Boolean(runningEvent && isGenerating),
      hasFailed,
      hasApproval,
      hasCancelled,
      activeLabel,
      totalDurationMs,
      completedCount,
      stepCount: visibleEvents.length,
    };
  }, [visibleEvents, isGenerating]);

  if (!summary) {
    return null;
  }

  const toggleStepDetails = (id: string) => {
    setExpandedStepIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div
      className={`my-2.5 rounded-xl border transition-colors w-full max-w-2xl overflow-hidden ${
        isDarkMode
          ? "bg-premium-surface/55 border-premium-border/75 text-premium-text"
          : "bg-slate-50/95 border-slate-200/90 text-slate-800"
      }`}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Top accent line strictly indicating live activity without fabricated percentages */}
      {summary.hasRunning && (
        <div
          className="h-0.5 w-full animate-pulse"
          style={{
            backgroundImage: "linear-gradient(90deg, #1e3a8a, #3b82f6, #ec4899, #fde047)",
          }}
        />
      )}

      {/* Expandable Summary Header */}
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left cursor-pointer hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
      >
        <div className="flex items-center gap-2 min-w-0">
          {summary.hasRunning ? (
            <Loader2 className="w-3.5 h-3.5 text-blue-500 animate-spin shrink-0" />
          ) : summary.hasApproval ? (
            <ShieldAlert className="w-3.5 h-3.5 text-amber-500 shrink-0" />
          ) : summary.hasCancelled ? (
            <Ban className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          ) : summary.hasFailed ? (
            <XCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
          )}
          <span
            className={`text-xs font-semibold truncate ${
              summary.hasRunning
                ? isDarkMode
                  ? "adi-status-shimmer-dark"
                  : "adi-status-shimmer-light"
                : ""
            }`}
          >
            {summary.activeLabel}
          </span>
          <span className="text-[11px] font-mono tabular-nums text-premium-text-dim shrink-0">
            · {summary.completedCount}/{summary.stepCount} step{summary.stepCount === 1 ? "" : "s"}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0 text-[11px] text-premium-text-dim tabular-nums font-mono">
          {summary.totalDurationMs > 0 && (
            <span className="inline-flex items-center gap-1">
              <Clock className="w-3 h-3" />
              {formatDurationMs(summary.totalDurationMs)}
            </span>
          )}
          {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </div>
      </button>

      {/* Expandable Cards List */}
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="overflow-hidden border-t border-premium-border/50"
          >
            <div className="px-3 py-2.5 space-y-2 max-h-80 overflow-y-auto custom-scrollbar">
              {visibleEvents.map((ev, idx) => {
                const category = resolveCardCategory(ev);
                const categoryLabel = getCategoryLabel(category);
                const dur =
                  ev.durationMs ??
                  (ev.endTime && ev.startTime ? Math.max(0, ev.endTime - ev.startTime) : undefined);
                const detailsObj = ev.details || ev.metadata?.details || ev.argsSummary;
                const hasDetails = Boolean(detailsObj || ev.description);
                const isStepOpen = Boolean(expandedStepIds[ev.id]);
                const statusColor =
                  ev.status === "failed"
                    ? "text-rose-500"
                    : ev.status === "requires_approval"
                    ? "text-amber-500"
                    : ev.status === "cancelled"
                    ? "text-slate-400"
                    : ev.status === "running"
                    ? "text-blue-500"
                    : ev.status === "completed"
                    ? "text-emerald-500"
                    : "text-premium-text-dim";

                return (
                  <div
                    key={`${ev.id}-${idx}`}
                    className={`rounded-lg border px-3 py-2.5 text-xs transition-colors ${
                      ev.status === "failed"
                        ? isDarkMode
                          ? "border-rose-500/35 bg-rose-950/20"
                          : "border-rose-200 bg-rose-50/70"
                        : ev.status === "requires_approval"
                        ? isDarkMode
                          ? "border-amber-500/35 bg-amber-950/20"
                          : "border-amber-200 bg-amber-50/70"
                        : isDarkMode
                        ? "border-premium-border/55 bg-black/25"
                        : "border-slate-200/85 bg-white"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2 min-w-0">
                        <div className="mt-0.5">{getStepIcon(ev, category)}</div>
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
                            <span className="font-semibold text-premium-text">
                              {ev.agentName || "Adi Agent"}
                            </span>
                            <span className="text-premium-text-dim">·</span>
                            <span className="text-premium-text-dim font-medium">{categoryLabel}</span>
                            {(ev.toolName || ev.toolId) && (
                              <>
                                <span className="text-premium-text-dim">·</span>
                                <span className="font-mono text-blue-500 dark:text-blue-400">
                                  {ev.toolName || ev.toolId}
                                </span>
                              </>
                            )}
                            <span className="text-premium-text-dim">·</span>
                            <span className={`font-medium ${statusColor}`}>{getStatusLabel(ev.status)}</span>
                          </div>

                          <div className="font-medium text-xs text-premium-text break-words">
                            {ev.stateLabel || ev.title}
                          </div>

                          {(ev.resultSummary || ev.description) && (
                            <p className="text-[11px] text-premium-text-dim leading-snug break-words">
                              {ev.resultSummary || ev.description}
                            </p>
                          )}

                          {ev.error && (
                            <p
                              className={`text-[11px] font-medium break-words ${
                                ev.status === "requires_approval" ? "text-amber-500" : "text-rose-500"
                              }`}
                            >
                              {ev.status === "requires_approval" ? `Approval needed: ${ev.error}` : `Error: ${ev.error}`}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0 text-[10px] font-mono tabular-nums text-premium-text-dim">
                        {dur !== undefined && <span>{formatDurationMs(dur)}</span>}
                        <span>{formatClockTime(ev.startTime || ev.timestamp)}</span>
                        {hasDetails && (
                          <button
                            type="button"
                            onClick={() => toggleStepDetails(ev.id)}
                            className="px-1.5 py-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10 text-premium-text-dim hover:text-premium-text font-sans cursor-pointer"
                          >
                            {isStepOpen ? "Hide" : "Details"}
                          </button>
                        )}
                      </div>
                    </div>

                    {hasDetails && isStepOpen && (
                      <pre className="mt-2 p-2.5 rounded-lg bg-black/45 border border-premium-border/40 text-[10px] font-mono text-slate-200 overflow-x-auto max-h-40 whitespace-pre-wrap break-all">
                        {JSON.stringify(
                          {
                            ...(ev.startTime ? { startedAt: new Date(ev.startTime).toISOString() } : {}),
                            ...(ev.endTime ? { endedAt: new Date(ev.endTime).toISOString() } : {}),
                            ...(typeof dur === "number" ? { durationMs: dur } : {}),
                            ...(typeof ev.handlerExecuted === "boolean"
                              ? { handlerExecuted: ev.handlerExecuted }
                              : {}),
                            ...(detailsObj && typeof detailsObj === "object"
                              ? detailsObj
                              : ev.description
                              ? { description: ev.description }
                              : {}),
                          },
                          null,
                          2
                        )}
                      </pre>
                    )}
                  </div>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
