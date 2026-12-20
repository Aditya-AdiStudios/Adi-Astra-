import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  Ban,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  FileSearch,
  FileText,
  Globe,
  Loader2,
  Minus,
  ShieldAlert,
  Terminal,
  Wrench,
  XCircle,
} from "lucide-react";
import type { AgentEvent } from "../types";

interface ToolExecutionTimelineProps {
  events?: AgentEvent[];
  isGenerating?: boolean;
  isDarkMode?: boolean;
}

type ToolKind = "command" | "write" | "read" | "web" | "planning" | "other";
type EffectiveStatus = "running" | "completed" | "failed" | "cancelled" | "requires_approval" | "no_result";

interface NormalizedToolStep {
  event: AgentEvent;
  toolKey: string;
  registeredName: string;
  kind: ToolKind;
  status: EffectiveStatus;
  label: string;
  argPreview: string;
  durationMs?: number;
  command?: string;
  workdir?: string;
  exitCode?: number;
  stdout?: string;
  stderr?: string;
  detailText?: string;
  timestamp?: number;
  hasDetails: boolean;
}

interface ToolGroup {
  id: string;
  toolKey: string;
  kind: ToolKind;
  steps: NormalizedToolStep[];
  isMerged: boolean;
}

const MAX_OUTPUT_CHARS = 12000;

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

function humanizeToolName(rawName: string): string {
  return rawName
    .replace(/[._-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim()
    .toLowerCase();
}

function classifyToolKind(toolName: string, ev: AgentEvent): ToolKind {
  const n = toolName.toLowerCase();
  if (
    n === "run_command" ||
    n === "code_execute_sandbox" ||
    n === "codex_run_task" ||
    n === "data_run_python" ||
    n === "execute_command" ||
    ev.type === "CODE_EXECUTION"
  ) {
    return "command";
  }
  if (
    n === "createfileartifact" ||
    n === "create_spreadsheet_csv" ||
    n === "file_generate_document" ||
    n === "file_convert_format" ||
    n === "file_create_zip" ||
    n === "write_file" ||
    ev.type === "file_generation"
  ) {
    return "write";
  }
  if (
    n === "workspace_read_file" ||
    n === "workspace_list_files" ||
    n === "file_read_document" ||
    n === "file_list_vault" ||
    n === "file_search_document" ||
    n === "file_compare_documents" ||
    ev.type === "FILE_READING"
  ) {
    return "read";
  }
  if (
    n === "web_search" ||
    n === "google_search" ||
    n === "open_webpage" ||
    n === "extract_page_info" ||
    n === "deep_research" ||
    n === "browser_agent" ||
    ev.type === "WEB_SEARCH" ||
    ev.type === "WEB_READING" ||
    ev.type === "BROWSER_ACTION"
  ) {
    return "web";
  }
  if (ev.type === "PLANNING" || ev.type === "THINKING") {
    return "planning";
  }
  return "other";
}

function hasRealResult(ev: AgentEvent): boolean {
  if (ev.hasResult === true) return true;
  if (ev.hasResult === false) return false;
  if (ev.handlerExecuted === true) return true;
  if (ev.output !== undefined && ev.output !== null) return true;
  const d = ev.details;
  if (
    d &&
    (d.stdout !== undefined ||
      d.stderr !== undefined ||
      d.exitCode !== undefined ||
      d.sourceCount !== undefined ||
      d.hitsFound !== undefined ||
      d.opened !== undefined ||
      d.entries !== undefined ||
      d.result !== undefined)
  ) {
    return true;
  }
  if (typeof ev.resultSummary === "string" && ev.resultSummary.trim().length > 0) return true;
  if (ev.error) return true;
  return false;
}

function resolveEffectiveStatus(ev: AgentEvent, isGenerating: boolean): EffectiveStatus {
  if (ev.status === "cancelled") return "cancelled";
  if (ev.status === "requires_approval") return "requires_approval";
  if (ev.status === "failed" || Boolean(ev.error)) return "failed";
  if (ev.status === "running" || ev.status === "pending" || ev.status === "waiting") {
    return isGenerating ? "running" : "no_result";
  }
  if (ev.status === "completed") {
    return hasRealResult(ev) ? "completed" : "no_result";
  }
  return "no_result";
}

function getRegisteredLabel(toolName: string, kind: ToolKind, status: EffectiveStatus): string {
  const n = toolName.toLowerCase();
  if (status === "cancelled") return "Stopped";

  const isRunning = status === "running";
  const isFailed = status === "failed";
  const isNoResult = status === "no_result";

  if (n === "run_command" || n === "execute_command") {
    if (isRunning) return "Running a command";
    if (isFailed) return "Command failed";
    if (isNoResult) return "Ran a command · No result";
    return "Ran a command";
  }
  if (n === "code_execute_sandbox" || n === "data_run_python" || n === "codex_run_task" || kind === "command") {
    if (isRunning) return "Running code";
    if (isFailed) return "Code failed";
    if (isNoResult) return "Ran code · No result";
    return "Ran code";
  }
  if (n === "web_search" || n === "google_search") {
    if (isRunning) return "Searching the web";
    if (isFailed) return "Search failed";
    if (isNoResult) return "Searched the web · No result";
    return "Searched the web";
  }
  if (n === "open_webpage" || n === "extract_page_info" || n === "browser_agent") {
    if (isRunning) return "Opening a page";
    if (isFailed) return "Could not open page";
    if (isNoResult) return "Opened a page · No result";
    return "Opened a page";
  }
  if (n === "workspace_list_files" || n === "file_list_vault") {
    if (isRunning) return "Listing files";
    if (isFailed) return "Could not list files";
    if (isNoResult) return "Listed files · No result";
    return "Listed files";
  }
  if (kind === "read") {
    if (isRunning) return "Reading file";
    if (isFailed) return "Read failed";
    if (isNoResult) return "Read file · No result";
    return "Read file";
  }
  if (kind === "write") {
    if (isRunning) return "Writing file";
    if (isFailed) return "Write failed";
    if (isNoResult) return "Wrote file · No result";
    return "Wrote file";
  }
  if (n === "generateimage" || n === "generate_image") {
    if (isRunning) return "Generating image";
    if (isFailed) return "Image failed";
    if (isNoResult) return "Generate image · No result";
    return "Generated image";
  }

  const clean = humanizeToolName(toolName || "tool");
  if (isRunning) return `Using ${clean}`;
  if (isFailed) return `${clean} failed`;
  if (isNoResult) return `Used ${clean} · No result`;
  return `Used ${clean}`;
}

function extractPrimaryArg(ev: AgentEvent): string {
  const args = ev.argsSummary || ev.details?.args;
  if (!args || typeof args !== "object") {
    if (typeof ev.details?.command === "string") return ev.details.command;
    return "";
  }
  const preferredKeys = [
    "command",
    "cmd",
    "query",
    "url",
    "filePath",
    "filepath",
    "filename",
    "path",
    "directory",
    "dir",
    "language",
    "prompt",
    "action",
  ];
  for (const key of preferredKeys) {
    const val = args[key];
    if (typeof val === "string" && val.trim()) {
      return val.replace(/\s+/g, " ").trim();
    }
  }
  if (Array.isArray(args.queries) && typeof args.queries[0] === "string") {
    return args.queries[0].replace(/\s+/g, " ").trim();
  }
  if (Array.isArray(args.urls) && typeof args.urls[0] === "string") {
    return args.urls[0].replace(/\s+/g, " ").trim();
  }
  return "";
}

function truncateText(text: string, maxLen = MAX_OUTPUT_CHARS): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen)}\n... (truncated)`;
}

function normalizeToolEvent(ev: AgentEvent, isGenerating: boolean): NormalizedToolStep {
  const registeredName = String(ev.toolName || ev.toolId || ev.type || "tool").trim();
  const kind = classifyToolKind(registeredName, ev);
  const status = resolveEffectiveStatus(ev, isGenerating);
  const label = getRegisteredLabel(registeredName, kind, status);
  const argPreview = extractPrimaryArg(ev);
  const durationMs =
    typeof ev.durationMs === "number" && ev.durationMs >= 0
      ? ev.durationMs
      : ev.endTime && ev.startTime
      ? Math.max(0, ev.endTime - ev.startTime)
      : undefined;

  const details = ev.details || {};
  const command =
    typeof details.command === "string"
      ? details.command
      : typeof (ev.argsSummary?.command) === "string"
      ? ev.argsSummary.command
      : typeof (details.args?.command) === "string"
      ? details.args.command
      : undefined;
  const workdir = typeof details.workdir === "string" ? details.workdir : undefined;
  const exitCode = typeof details.exitCode === "number" ? details.exitCode : undefined;
  const stdout =
    typeof details.stdout === "string"
      ? details.stdout
      : typeof ev.output === "string" && command
      ? ev.output
      : undefined;
  const stderr = typeof details.stderr === "string" && details.stderr.trim() ? details.stderr : undefined;

  let detailText: string | undefined;
  if (!command && stdout === undefined && stderr === undefined) {
    if (typeof ev.output === "string" && ev.output.trim()) {
      detailText = ev.output;
    } else if (ev.error) {
      detailText = ev.error;
    } else if (ev.resultSummary && ev.resultSummary.trim()) {
      detailText = ev.resultSummary;
    } else if (details.entries && Array.isArray(details.entries)) {
      detailText = details.entries.map((e: any) => `${e.type === "directory" ? "d" : "-"} ${e.name}`).join("\n");
    } else if (details && Object.keys(details).length > 0) {
      try {
        detailText = JSON.stringify(details, null, 2);
      } catch {
        detailText = undefined;
      }
    }
  }

  const timestamp = ev.startTime || ev.timestamp;
  const hasDetails = Boolean(
    command ||
      (stdout !== undefined && stdout.length > 0) ||
      stderr ||
      detailText ||
      ev.error ||
      (status === "no_result" && argPreview)
  );

  return {
    event: ev,
    toolKey: `${registeredName.toLowerCase()}::${kind}`,
    registeredName,
    kind,
    status,
    label,
    argPreview,
    durationMs,
    command,
    workdir,
    exitCode,
    stdout,
    stderr,
    detailText,
    timestamp,
    hasDetails,
  };
}

function buildCollapsedSummary(steps: NormalizedToolStep[], isGenerating: boolean): string {
  const runningStep = isGenerating ? [...steps].reverse().find((s) => s.status === "running") : undefined;
  if (runningStep) {
    return runningStep.label;
  }

  let commandCount = 0;
  let writeCount = 0;
  let readCount = 0;
  let webCount = 0;
  let otherCount = 0;

  for (const s of steps) {
    if (s.kind === "command") commandCount++;
    else if (s.kind === "write") writeCount++;
    else if (s.kind === "read") readCount++;
    else if (s.kind === "web") webCount++;
    else otherCount++;
  }

  const parts: string[] = [];
  if (commandCount > 0) parts.push("Ran code");
  if (writeCount > 0 && readCount > 0) parts.push("Managed files");
  else if (writeCount > 0) parts.push(writeCount === 1 ? "Wrote a file" : `Wrote ${writeCount} files`);
  else if (readCount > 0) parts.push(readCount === 1 ? "Read a file" : `Read ${readCount} files`);
  if (webCount > 0) parts.push(webCount === 1 ? "Searched the web" : `Searched ${webCount} times`);
  if (otherCount > 0) parts.push(otherCount === 1 ? "Used 1 tool" : `Used ${otherCount} tools`);

  if (parts.length === 0) return "No result";
  return parts.join(" · ");
}

function KindIcon({ kind, className }: { kind: ToolKind; className: string }) {
  switch (kind) {
    case "command":
      return <Terminal className={className} />;
    case "write":
      return <FileText className={className} />;
    case "read":
      return <FileSearch className={className} />;
    case "web":
      return <Globe className={className} />;
    case "planning":
      return <Brain className={className} />;
    case "other":
    default:
      return <Wrench className={className} />;
  }
}

function StepLeadingIcon({
  status,
  kind,
  isDarkMode,
}: {
  status: EffectiveStatus;
  kind: ToolKind;
  isDarkMode: boolean;
}) {
  if (status === "running") {
    return (
      <Loader2
        className={`w-4 h-4 shrink-0 motion-safe:animate-spin ${
          isDarkMode ? "text-blue-400" : "text-blue-600"
        }`}
      />
    );
  }
  if (status === "failed") {
    return <XCircle className="w-4 h-4 shrink-0 text-rose-500" />;
  }
  if (status === "cancelled") {
    return <Ban className={`w-4 h-4 shrink-0 ${isDarkMode ? "text-slate-400" : "text-slate-500"}`} />;
  }
  if (status === "requires_approval") {
    return <ShieldAlert className="w-4 h-4 shrink-0 text-amber-500" />;
  }
  if (status === "no_result") {
    return <Minus className={`w-4 h-4 shrink-0 ${isDarkMode ? "text-slate-500" : "text-slate-400"}`} />;
  }
  return (
    <KindIcon
      kind={kind}
      className={`w-4 h-4 shrink-0 ${isDarkMode ? "text-slate-400" : "text-slate-500"}`}
    />
  );
}

function ExpandedDetailsBlock({
  step,
  isDarkMode,
}: {
  step: NormalizedToolStep;
  isDarkMode: boolean;
}) {
  const monoSurface = isDarkMode
    ? "bg-white/[0.04] text-slate-200 border-premium-border/60"
    : "bg-slate-100/90 text-slate-800 border-slate-200";
  const mutedText = isDarkMode ? "text-slate-400" : "text-slate-500";
  const timeStr = formatClockTime(step.timestamp);
  const metaBits: string[] = [];
  if (step.workdir) metaBits.push(`workdir ${step.workdir}`);
  if (step.exitCode !== undefined) metaBits.push(`exit ${step.exitCode}`);
  if (timeStr) metaBits.push(timeStr);

  return (
    <div className="pl-6 pr-1 pb-2 pt-1 space-y-1.5 min-w-0 max-w-full overflow-hidden">
      {step.command && (
        <div
          className={`rounded-md border px-2.5 py-1.5 font-mono text-xs overflow-x-auto whitespace-pre ${monoSurface}`}
        >
          <span className={mutedText}>$ </span>
          {step.command}
        </div>
      )}

      {metaBits.length > 0 && (
        <div className={`text-[11px] font-mono tabular-nums ${mutedText} truncate`}>
          {metaBits.join(" · ")}
        </div>
      )}

      {step.stdout !== undefined && step.stdout.length > 0 && (
        <div className="space-y-1">
          <div className={`text-[11px] font-medium tracking-wide ${mutedText}`}>STDOUT</div>
          <pre
            className={`rounded-md border px-2.5 py-2 font-mono text-xs leading-relaxed overflow-auto max-h-[240px] whitespace-pre-wrap break-words ${monoSurface}`}
          >
            {truncateText(step.stdout)}
          </pre>
        </div>
      )}

      {step.stderr && (
        <div className="space-y-1">
          <div className="text-[11px] font-medium tracking-wide text-rose-500">STDERR</div>
          <pre
            className={`rounded-md border px-2.5 py-2 font-mono text-xs leading-relaxed overflow-auto max-h-[240px] whitespace-pre-wrap break-words ${
              isDarkMode
                ? "bg-rose-950/25 border-rose-500/30 text-rose-200"
                : "bg-rose-50 border-rose-200 text-rose-800"
            }`}
          >
            {truncateText(step.stderr)}
          </pre>
        </div>
      )}

      {step.detailText && (
        <pre
          className={`rounded-md border px-2.5 py-2 font-mono text-xs leading-relaxed overflow-auto max-h-[240px] whitespace-pre-wrap break-words ${
            step.status === "failed"
              ? isDarkMode
                ? "bg-rose-950/25 border-rose-500/30 text-rose-200"
                : "bg-rose-50 border-rose-200 text-rose-800"
              : monoSurface
          }`}
        >
          {truncateText(step.detailText)}
        </pre>
      )}

      {step.status === "failed" && !step.stderr && !step.detailText && step.event.error && (
        <pre
          className={`rounded-md border px-2.5 py-2 font-mono text-xs leading-relaxed overflow-auto max-h-[240px] whitespace-pre-wrap break-words ${
            isDarkMode
              ? "bg-rose-950/25 border-rose-500/30 text-rose-200"
              : "bg-rose-50 border-rose-200 text-rose-800"
          }`}
        >
          {truncateText(step.event.error)}
        </pre>
      )}

      {step.status === "no_result" && !step.detailText && !step.stdout && step.argPreview && (
        <div className={`text-xs font-mono ${mutedText} break-words`}>{step.argPreview}</div>
      )}
    </div>
  );
}

export const ToolExecutionTimeline: React.FC<ToolExecutionTimelineProps> = ({
  events = [],
  isGenerating = false,
  isDarkMode = false,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [expanded, setExpanded] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const [openSteps, setOpenSteps] = useState<Record<string, boolean>>({});
  const prevGeneratingRef = useRef(isGenerating);

  // Always collapse once generation finishes
  useEffect(() => {
    if (prevGeneratingRef.current && !isGenerating) {
      setExpanded(false);
    }
    prevGeneratingRef.current = isGenerating;
  }, [isGenerating]);

  // Task 1b/1f: strictly show ONLY source === "tool" events (missing source defaults to "model" and is hidden)
  const steps = useMemo<NormalizedToolStep[]>(() => {
    return (events || [])
      .filter((ev) => Boolean(ev) && ev.source === "tool")
      .map((ev) => normalizeToolEvent(ev, isGenerating));
  }, [events, isGenerating]);

  // Task 1d: merge consecutive identical tool calls into one row with count
  const groups = useMemo<ToolGroup[]>(() => {
    const out: ToolGroup[] = [];
    for (const step of steps) {
      const prev = out[out.length - 1];
      if (prev && prev.toolKey === step.toolKey) {
        prev.steps.push(step);
        prev.isMerged = prev.steps.length > 1;
      } else {
        out.push({
          id: `${step.event.id}-${out.length}`,
          toolKey: step.toolKey,
          kind: step.kind,
          steps: [step],
          isMerged: false,
        });
      }
    }
    return out;
  }, [steps]);

  const headerState = useMemo(() => {
    if (steps.length === 0) return null;
    const hasRunning = isGenerating && steps.some((s) => s.status === "running");
    const hasFailed = steps.some((s) => s.status === "failed");
    const hasApproval = steps.some((s) => s.status === "requires_approval");
    const hasCancelled = steps.every((s) => s.status === "cancelled");
    const allNoResult = steps.every((s) => s.status === "no_result");
    const summaryText = buildCollapsedSummary(steps, isGenerating);
    return { hasRunning, hasFailed, hasApproval, hasCancelled, allNoResult, summaryText };
  }, [steps, isGenerating]);

  if (!headerState) {
    return null;
  }

  const mutedText = isDarkMode ? "text-premium-text-dim" : "text-slate-500";
  const primaryText = isDarkMode ? "text-premium-text" : "text-slate-800";
  const railColor = isDarkMode ? "border-premium-border" : "border-slate-200";
  const hoverSurface = isDarkMode ? "hover:bg-white/[0.04]" : "hover:bg-slate-900/[0.04]";

  const toggleGroup = (id: string) => {
    setOpenGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleStep = (id: string) => {
    setOpenSteps((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const renderSingleStep = (step: NormalizedToolStep, key: string) => {
    const isStepOpen = Boolean(openSteps[key]);
    const durText = formatDurationMs(step.durationMs);
    const failedReason = step.status === "failed" && step.event.error ? step.event.error.replace(/\s+/g, " ").trim() : "";

    return (
      <div key={key} className="min-w-0 max-w-full">
        <button
          type="button"
          onClick={() => step.hasDetails && toggleStep(key)}
          className={`w-full min-h-[32px] px-2 py-1 rounded-md flex items-center gap-2 text-left text-[13px] transition-colors ${
            step.hasDetails ? `cursor-pointer ${hoverSurface}` : "cursor-default"
          } min-w-0 max-w-full`}
        >
          <StepLeadingIcon status={step.status} kind={step.kind} isDarkMode={isDarkMode} />

          <span
            className={`shrink-0 truncate max-w-[55%] ${
              step.status === "failed"
                ? "text-rose-500 font-medium"
                : step.status === "no_result" || step.status === "cancelled"
                ? mutedText
                : primaryText
            }`}
          >
            {step.label}
          </span>

          {step.status === "failed" && failedReason ? (
            <span className="min-w-0 flex-1 truncate text-xs text-rose-500/90 font-mono">
              {failedReason}
            </span>
          ) : step.argPreview ? (
            <span className={`min-w-0 flex-1 truncate text-xs font-mono ${mutedText}`}>
              {step.argPreview}
            </span>
          ) : (
            <span className="flex-1" />
          )}

          {durText && (
            <span className={`shrink-0 text-xs font-mono tabular-nums ${mutedText}`}>{durText}</span>
          )}

          {step.hasDetails &&
            (isStepOpen ? (
              <ChevronDown className={`w-3.5 h-3.5 shrink-0 ${mutedText}`} />
            ) : (
              <ChevronRight className={`w-3.5 h-3.5 shrink-0 ${mutedText}`} />
            ))}
        </button>

        {step.hasDetails && isStepOpen && <ExpandedDetailsBlock step={step} isDarkMode={isDarkMode} />}
      </div>
    );
  };

  const renderGroupContent = () => (
    <div
      className={`mt-1 ml-4 pl-3 border-l ${railColor} space-y-0.5 min-w-0 max-w-full overflow-hidden`}
    >
      {groups.map((group) => {
        if (!group.isMerged) {
          return renderSingleStep(group.steps[0], group.id);
        }

        const isGroupOpen = Boolean(openGroups[group.id]);
        const hasRunning = isGenerating && group.steps.some((s) => s.status === "running");
        const hasFailed = group.steps.some((s) => s.status === "failed");
        const allNoResult = group.steps.every((s) => s.status === "no_result");
        const allCancelled = group.steps.every((s) => s.status === "cancelled");
        const groupStatus: EffectiveStatus = hasRunning
          ? "running"
          : hasFailed
          ? "failed"
          : allCancelled
          ? "cancelled"
          : allNoResult
          ? "no_result"
          : "completed";
        const baseStep = hasRunning
          ? [...group.steps].reverse().find((s) => s.status === "running") || group.steps[0]
          : group.steps[group.steps.length - 1];
        const totalDur = group.steps.reduce((acc, s) => acc + (s.durationMs || 0), 0);
        const durText = totalDur > 0 ? formatDurationMs(totalDur) : "";
        const mergedLabel = `${baseStep.label.replace(/ · No result$/, "")} ×${group.steps.length}`;

        return (
          <div key={group.id} className="min-w-0 max-w-full">
            <button
              type="button"
              onClick={() => toggleGroup(group.id)}
              className={`w-full min-h-[32px] px-2 py-1 rounded-md flex items-center gap-2 text-left text-[13px] cursor-pointer transition-colors ${hoverSurface} min-w-0 max-w-full`}
            >
              <StepLeadingIcon status={groupStatus} kind={group.kind} isDarkMode={isDarkMode} />
              <span
                className={`min-w-0 flex-1 truncate tabular-nums ${
                  groupStatus === "failed"
                    ? "text-rose-500 font-medium"
                    : groupStatus === "no_result" || groupStatus === "cancelled"
                    ? mutedText
                    : primaryText
                }`}
              >
                {mergedLabel}
              </span>
              {durText && (
                <span className={`shrink-0 text-xs font-mono tabular-nums ${mutedText}`}>{durText}</span>
              )}
              {isGroupOpen ? (
                <ChevronDown className={`w-3.5 h-3.5 shrink-0 ${mutedText}`} />
              ) : (
                <ChevronRight className={`w-3.5 h-3.5 shrink-0 ${mutedText}`} />
              )}
            </button>

            {isGroupOpen && (
              <div className={`ml-3 pl-2.5 mt-0.5 border-l ${railColor} space-y-0.5 min-w-0 max-w-full`}>
                {group.steps.map((sub, idx) => renderSingleStep(sub, `${group.id}_sub_${idx}`))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

  return (
    <div
      className="my-1.5 w-full max-w-2xl min-w-0 overflow-hidden"
      onClick={(e) => e.stopPropagation()}
    >
      {/* Collapsed one-line trigger (ChatGPT / Sarvam style) */}
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className={`w-full min-h-[32px] py-1 px-1 rounded-md inline-flex items-center gap-2 text-left text-[13px] cursor-pointer transition-colors ${mutedText} ${hoverSurface} min-w-0 max-w-full`}
      >
        {headerState.hasRunning ? (
          <Loader2
            className={`w-4 h-4 shrink-0 motion-safe:animate-spin ${
              isDarkMode ? "text-blue-400" : "text-blue-600"
            }`}
          />
        ) : headerState.hasFailed ? (
          <XCircle className="w-4 h-4 shrink-0 text-rose-500" />
        ) : headerState.hasApproval ? (
          <ShieldAlert className="w-4 h-4 shrink-0 text-amber-500" />
        ) : headerState.hasCancelled ? (
          <Ban className={`w-4 h-4 shrink-0 ${mutedText}`} />
        ) : headerState.allNoResult ? (
          <Minus className={`w-4 h-4 shrink-0 ${mutedText}`} />
        ) : (
          <Check className={`w-4 h-4 shrink-0 ${mutedText}`} />
        )}

        <span className="truncate min-w-0">{headerState.summaryText}</span>

        {expanded ? (
          <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-75" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-75" />
        )}
      </button>

      {/* Expandable vertical-rail steps */}
      {prefersReducedMotion ? (
        expanded ? renderGroupContent() : null
      ) : (
        <AnimatePresence initial={false}>
          {expanded && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.16, ease: "easeOut" }}
              className="overflow-hidden"
            >
              {renderGroupContent()}
            </motion.div>
          )}
        </AnimatePresence>
      )}
    </div>
  );
};
