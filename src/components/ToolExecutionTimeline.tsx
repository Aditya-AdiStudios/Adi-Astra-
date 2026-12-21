import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  Ban,
  Box,
  Brain,
  Calculator,
  Check,
  ChevronDown,
  ChevronRight,
  CloudUpload,
  Cpu,
  Database,
  FileCode2,
  FileSearch,
  FileText,
  Globe,
  Image as ImageIcon,
  Loader2,
  Minus,
  Music,
  Paperclip,
  Plug,
  Search,
  ShieldAlert,
  Sparkles,
  Terminal,
  Video,
  Wrench,
  XCircle,
} from "lucide-react";
import type { AgentEvent, AgentEventType } from "../types";
import {
  getAdiAstraModelByPublicId,
  resolveAdiAstraPublicByProviderModel,
} from "../config/adiAstraRegistry";

interface ToolExecutionTimelineProps {
  events?: AgentEvent[];
  isGenerating?: boolean;
  isDarkMode?: boolean;
}

type ToolKind =
  | "command"
  | "write"
  | "read"
  | "web"
  | "attachment"
  | "memory"
  | "model"
  | "upload"
  | "image"
  | "video"
  | "music"
  | "three_d"
  | "planning"
  | "other";

type EffectiveStatus =
  | "running"
  | "completed"
  | "failed"
  | "cancelled"
  | "requires_approval"
  | "no_result";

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
  thoughtDurationLine?: string;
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

type EventIconComponent = React.FC<{ className?: string }>;

interface EventTypeDescriptor {
  icon: EventIconComponent;
  kind: ToolKind;
  getLabel: (ev: AgentEvent, status: EffectiveStatus) => string;
}

const MAX_OUTPUT_CHARS = 12000;
const warnedUnknownTypes = new Set<string>();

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
  const cleaned = rawName
    .replace(/[._-]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim()
    .toLowerCase();
  if (!cleaned || cleaned === "completed" || cleaned === "processing") {
    return "action";
  }
  return cleaned;
}

function formatFriendlyModelName(rawModel?: string): string {
  const m = String(rawModel || "").trim();
  if (!m) return "AI model";
  const lower = m.toLowerCase().replace(/^models\//, "");
  if (lower.startsWith("gemini-")) {
    const rest = lower.slice("gemini-".length).split("-");
    const titled = rest.map((tok) => {
      if (/^\d/.test(tok)) return tok;
      return tok.charAt(0).toUpperCase() + tok.slice(1);
    });
    return `Gemini ${titled.join(" ")}`;
  }
  if (lower === "gpt-4o-mini") return "GPT-4o mini";
  if (lower === "gpt-4o") return "GPT-4o";
  if (lower.startsWith("claude-")) {
    return m
      .replace(/^claude-/i, "Claude ")
      .replace(/-/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }
  return m;
}

function isVideoMimeOrName(mime?: string, name?: string): boolean {
  if (mime && mime.toLowerCase().startsWith("video/")) return true;
  if (name && /\.(mp4|webm|mov|mkv|avi|m4v|3gp)$/i.test(name)) return true;
  return false;
}

function isAudioMimeOrName(mime?: string, name?: string): boolean {
  if (mime && mime.toLowerCase().startsWith("audio/")) return true;
  if (name && /\.(mp3|wav|ogg|m4a|flac|aac|opus)$/i.test(name)) return true;
  return false;
}

function isImageMimeOrName(mime?: string, name?: string): boolean {
  if (mime && mime.toLowerCase().startsWith("image/")) return true;
  if (name && /\.(png|jpe?g|webp|gif|svg|bmp|heic)$/i.test(name)) return true;
  return false;
}

function isDocMimeOrName(mime?: string, name?: string): boolean {
  const m = String(mime || "").toLowerCase();
  const n = String(name || "").toLowerCase();
  return (
    m.includes("pdf") ||
    m.includes("word") ||
    m.includes("document") ||
    m.includes("text/") ||
    m.includes("json") ||
    m.includes("csv") ||
    /\.(pdf|docx?|txt|md|csv|json|xml|yaml|yml|xlsx?|pptx?)$/i.test(n)
  );
}

function buildAttachmentLabel(ev: AgentEvent, status: EffectiveStatus): string {
  if (status === "cancelled") return "Stopped";
  const args = ev.argsSummary || {};
  const details = ev.details || {};
  const mime = typeof args.mimeType === "string" ? args.mimeType : typeof details.mimeType === "string" ? details.mimeType : "";
  const fileName = typeof args.fileName === "string" ? args.fileName : typeof details.fileName === "string" ? details.fileName : "";
  const category = typeof details.category === "string" ? details.category : typeof args.category === "string" ? args.category : "";
  const isVid =
    category === "video" ||
    Boolean(details.isVideo) ||
    isVideoMimeOrName(mime, fileName) ||
    /\bvideo\b/i.test(ev.title || "");
  const isAud =
    !isVid &&
    (category === "audio" ||
      Boolean(details.isAudio) ||
      isAudioMimeOrName(mime, fileName) ||
      /\baudio\b/i.test(ev.title || ""));
  const isImg =
    !isVid &&
    !isAud &&
    (category === "image" ||
      Boolean(details.isImage) ||
      isImageMimeOrName(mime, fileName) ||
      /\bimage\b/i.test(ev.title || ""));
  const isDoc =
    !isVid &&
    !isAud &&
    !isImg &&
    (category === "document" || isDocMimeOrName(mime, fileName) || /document|pdf|file/i.test(ev.title || ""));

  if (isVid) {
    if (status === "running") return "Analysing video";
    if (status === "failed") return "Video analysis failed";
    return "Analysed video";
  }
  if (isAud) {
    if (status === "running") return "Analysing audio";
    if (status === "failed") return "Audio analysis failed";
    return "Analysed audio";
  }
  if (isImg) {
    if (status === "running") return "Analysing image";
    if (status === "failed") return "Image analysis failed";
    return "Analysed image";
  }
  if (isDoc) {
    if (status === "running") return "Reading document";
    if (status === "failed") return "Could not read document";
    return "Read document";
  }
  if (status === "running") return "Handling attachment";
  if (status === "failed") return "Attachment failed";
  return "Handled attachment";
}

function buildMemoryLabel(ev: AgentEvent, status: EffectiveStatus): string {
  if (status === "cancelled") return "Stopped";
  if (status === "running") return "Recalling memories";
  if (status === "failed") return "Memory lookup failed";
  const t = String(ev.title || "").trim().toLowerCase();
  if (t === "loaded learning profile") return "Loaded learning profile";
  if (t === "checked memories") return "Checked memories";
  return "Recalled memories";
}

function getActiveEngineSetting(): "adi_ai" | "gemini" | "puter" {
  if (typeof window !== "undefined") {
    try {
      const saved = window.localStorage.getItem("adi_engine");
      if (saved === "gemini" || saved === "puter" || saved === "adi_ai") {
        return saved;
      }
    } catch {}
  }
  return "adi_ai";
}

function resolveModelCallDisplayName(ev: AgentEvent): string {
  const args = ev.argsSummary || {};
  const details = ev.details || {};
  const explicitEngine =
    (args.engine === "adi_ai" || args.engine === "gemini" || args.engine === "puter"
      ? args.engine
      : undefined) ||
    (details.engine === "adi_ai" || details.engine === "gemini" || details.engine === "puter"
      ? details.engine
      : undefined);
  const engine = explicitEngine || getActiveEngineSetting();

  const rawDisplay =
    (typeof args.displayName === "string" && args.displayName.trim()) ||
    (typeof details.displayName === "string" && details.displayName.trim()) ||
    "";
  const rawPublicId =
    (typeof args.modelPublicId === "string" && args.modelPublicId.trim()) ||
    (typeof details.modelPublicId === "string" && details.modelPublicId.trim()) ||
    "";
  const rawModel =
    (typeof args.modelId === "string" && args.modelId.trim()) ||
    (typeof details.modelId === "string" && details.modelId.trim()) ||
    (ev.title || "").replace(/^(?:Called|Calling)\s+/i, "").replace(/\s+failed$/i, "").trim() ||
    "";

  if (engine === "adi_ai") {
    if (/^adi\s+/i.test(rawDisplay)) return rawDisplay;
    if (rawPublicId) {
      const byPub = getAdiAstraModelByPublicId(rawPublicId);
      if (byPub) return byPub.displayName;
    }
    if (rawModel) {
      const byPub = getAdiAstraModelByPublicId(rawModel);
      if (byPub) return byPub.displayName;
      const byProvider = resolveAdiAstraPublicByProviderModel(rawModel);
      if (byProvider) return byProvider.displayName;
      if (/^adi\s+/i.test(rawModel)) return rawModel;
      // Never expose Gemini or third-party model names when Adi AI engine is selected
      if (/gemini|gpt|claude|deepseek|llama|mistral|qwen|openai|anthropic|google/i.test(rawModel)) {
        return "Adi Astra";
      }
    }
    if (rawDisplay && !/gemini|gpt|claude|deepseek|llama|mistral|qwen|openai|anthropic|google/i.test(rawDisplay)) {
      return rawDisplay;
    }
    return "Adi Astra";
  }

  // Gemini or Puter engine: show the real model name used
  return formatFriendlyModelName(rawDisplay || rawModel || "AI model");
}

function resolveModelCallDetailId(ev: AgentEvent): string {
  const args = ev.argsSummary || {};
  const details = ev.details || {};
  const explicitEngine =
    (args.engine === "adi_ai" || args.engine === "gemini" || args.engine === "puter"
      ? args.engine
      : undefined) ||
    (details.engine === "adi_ai" || details.engine === "gemini" || details.engine === "puter"
      ? details.engine
      : undefined);
  const engine = explicitEngine || getActiveEngineSetting();

  const rawPublicId =
    (typeof args.modelPublicId === "string" && args.modelPublicId.trim()) ||
    (typeof details.modelPublicId === "string" && details.modelPublicId.trim()) ||
    "";
  const rawModel =
    (typeof args.modelId === "string" && args.modelId.trim()) ||
    (typeof details.modelId === "string" && details.modelId.trim()) ||
    "";
  const rawDisplay =
    (typeof args.displayName === "string" && args.displayName.trim()) ||
    (typeof details.displayName === "string" && details.displayName.trim()) ||
    (ev.title || "").replace(/^(?:Called|Calling)\s+/i, "").replace(/\s+failed$/i, "").trim() ||
    "";

  if (engine === "adi_ai") {
    if (rawPublicId) {
      const byPub = getAdiAstraModelByPublicId(rawPublicId);
      if (byPub) return byPub.publicId;
      if (/^adi-/i.test(rawPublicId)) return rawPublicId;
    }
    if (rawModel) {
      const byPub = getAdiAstraModelByPublicId(rawModel);
      if (byPub) return byPub.publicId;
      const byProvider = resolveAdiAstraPublicByProviderModel(rawModel);
      if (byProvider) return byProvider.publicId;
      if (/^adi-/i.test(rawModel)) return rawModel;
      // Check display-style strings like "Adi Astra 1.5 Lite"
      if (/^adi\s+astra/i.test(rawModel)) {
        const slug = rawModel.toLowerCase().trim().replace(/\s+/g, "-");
        const bySlug = getAdiAstraModelByPublicId(slug);
        if (bySlug) return bySlug.publicId;
      }
      // Never leak Gemini or third-party model IDs when Adi AI engine is selected
      if (/gemini|gpt|claude|deepseek|llama|mistral|qwen|openai|anthropic|google/i.test(rawModel)) {
        return "adi-astra";
      }
    }
    if (rawDisplay) {
      const slug = rawDisplay.toLowerCase().trim().replace(/\s+/g, "-");
      const bySlug = getAdiAstraModelByPublicId(slug);
      if (bySlug) return bySlug.publicId;
      if (/^adi-/i.test(rawDisplay)) return rawDisplay;
    }
    return "adi-astra";
  }

  return rawModel || rawDisplay || "unknown-model";
}

function formatThoughtDurationSeconds(durationMs: number): string {
  const secs = Math.max(0.01, durationMs / 1000);
  if (secs < 0.1) return secs.toFixed(2);
  return secs.toFixed(1).replace(/\.0$/, "");
}

function resolveModelCallThoughtLine(
  ev: AgentEvent,
  durationMs: number | undefined,
  status: EffectiveStatus
): string | undefined {
  if (ev.type !== "MODEL_CALL") return undefined;
  if (status === "running" || typeof durationMs !== "number" || durationMs < 0) return undefined;
  const args = ev.argsSummary || {};
  const details = ev.details || {};
  const isDeep =
    Boolean(args.isDeepThinking ?? details.isDeepThinking) ||
    args.thinkingMode === "deep" ||
    details.thinkingMode === "deep" ||
    args.thinkingLevel === "deep" ||
    details.thinkingLevel === "deep";
  const secStr = formatThoughtDurationSeconds(durationMs);
  return isDeep ? `Thought Deep for ${secStr} sec` : `Thought for ${secStr} sec`;
}

function buildModelCallLabel(ev: AgentEvent, status: EffectiveStatus): string {
  if (status === "cancelled") return "Stopped";
  const modelName = resolveModelCallDisplayName(ev);
  if (status === "running") return `Calling ${modelName}`;
  if (status === "failed") return `${modelName} failed`;
  return `Called ${modelName}`;
}

function buildWebSearchLabel(ev: AgentEvent, status: EffectiveStatus): string {
  if (status === "cancelled") return "Stopped";
  const rawQ =
    (typeof ev.argsSummary?.query === "string" && ev.argsSummary.query) ||
    (Array.isArray(ev.argsSummary?.queries) && typeof ev.argsSummary.queries[0] === "string"
      ? ev.argsSummary.queries[0]
      : "");
  const shortQ = rawQ.replace(/\s+/g, " ").trim().slice(0, 48);
  if (status === "running") return shortQ ? `Searching the web for ${shortQ}` : "Searching the web";
  if (status === "failed") return "Web search failed";
  return shortQ ? `Searched the web for ${shortQ}` : "Searched the web";
}

function buildCommandLabel(ev: AgentEvent, status: EffectiveStatus): string {
  if (status === "cancelled") return "Stopped";
  const n = String(ev.toolName || ev.toolId || "").toLowerCase();
  const isShell = n === "run_command" || n === "execute_command" || !n;
  if (isShell) {
    if (status === "running") return "Running a command";
    if (status === "failed") return "Command failed";
    return "Ran a command";
  }
  if (status === "running") return "Running code";
  if (status === "failed") return "Code failed";
  return "Ran code";
}

// Explicit mapping for EVERY AgentEventType — guarantees no type is ever silently dropped
const EVENT_TYPE_CONFIG: Record<AgentEventType, EventTypeDescriptor> = {
  ATTACHMENT_PROCESSING: {
    icon: Paperclip,
    kind: "attachment",
    getLabel: buildAttachmentLabel,
  },
  MEMORY_RETRIEVAL: {
    icon: Database,
    kind: "memory",
    getLabel: buildMemoryLabel,
  },
  MODEL_CALL: {
    icon: Cpu,
    kind: "model",
    getLabel: buildModelCallLabel,
  },
  STORAGE_UPLOAD: {
    icon: CloudUpload,
    kind: "upload",
    getLabel: (_ev, status) =>
      status === "cancelled"
        ? "Stopped"
        : status === "running"
        ? "Uploading to storage"
        : status === "failed"
        ? "Upload failed"
        : "Uploaded to storage",
  },
  IMAGE_GENERATION: {
    icon: ImageIcon,
    kind: "image",
    getLabel: (_ev, status) =>
      status === "cancelled"
        ? "Stopped"
        : status === "running"
        ? "Generating image"
        : status === "failed"
        ? "Image generation failed"
        : "Generated image",
  },
  VIDEO_GENERATION: {
    icon: Video,
    kind: "video",
    getLabel: (_ev, status) =>
      status === "cancelled"
        ? "Stopped"
        : status === "running"
        ? "Generating video"
        : status === "failed"
        ? "Video generation failed"
        : "Generated video",
  },
  MUSIC_GENERATION: {
    icon: Music,
    kind: "music",
    getLabel: (_ev, status) =>
      status === "cancelled"
        ? "Stopped"
        : status === "running"
        ? "Generating music"
        : status === "failed"
        ? "Music generation failed"
        : "Generated music",
  },
  THREE_D_GENERATION: {
    icon: Box,
    kind: "three_d",
    getLabel: (_ev, status) =>
      status === "cancelled"
        ? "Stopped"
        : status === "running"
        ? "Generating 3D model"
        : status === "failed"
        ? "3D generation failed"
        : "Generated 3D model",
  },
  IMAGE_ANALYSIS: {
    icon: ImageIcon,
    kind: "attachment",
    getLabel: (_ev, status) =>
      status === "cancelled"
        ? "Stopped"
        : status === "running"
        ? "Analysing image"
        : status === "failed"
        ? "Image analysis failed"
        : "Analysed image",
  },
  PDF_ANALYSIS: {
    icon: FileText,
    kind: "attachment",
    getLabel: (_ev, status) =>
      status === "cancelled"
        ? "Stopped"
        : status === "running"
        ? "Reading document"
        : status === "failed"
        ? "Could not read document"
        : "Read document",
  },
  WEB_SEARCH: {
    icon: Globe,
    kind: "web",
    getLabel: buildWebSearchLabel,
  },
  WEB_READING: {
    icon: Search,
    kind: "web",
    getLabel: (_ev, status) =>
      status === "cancelled"
        ? "Stopped"
        : status === "running"
        ? "Opening a page"
        : status === "failed"
        ? "Could not open page"
        : "Opened a page",
  },
  BROWSER_ACTION: {
    icon: Globe,
    kind: "web",
    getLabel: (_ev, status) =>
      status === "cancelled"
        ? "Stopped"
        : status === "running"
        ? "Using browser"
        : status === "failed"
        ? "Browser action failed"
        : "Used browser",
  },
  DEEP_RESEARCH: {
    icon: Search,
    kind: "web",
    getLabel: (_ev, status) =>
      status === "cancelled"
        ? "Stopped"
        : status === "running"
        ? "Researching sources"
        : status === "failed"
        ? "Research failed"
        : "Researched sources",
  },
  FILE_READING: {
    icon: FileSearch,
    kind: "read",
    getLabel: (ev, status) => {
      if (status === "cancelled") return "Stopped";
      const n = String(ev.toolName || ev.toolId || "").toLowerCase();
      if (n === "workspace_list_files" || n === "file_list_vault") {
        return status === "running" ? "Listing files" : status === "failed" ? "Could not list files" : "Listed files";
      }
      return status === "running" ? "Reading file" : status === "failed" ? "Read failed" : "Read file";
    },
  },
  file_generation: {
    icon: FileText,
    kind: "write",
    getLabel: (_ev, status) =>
      status === "cancelled"
        ? "Stopped"
        : status === "running"
        ? "Writing file"
        : status === "failed"
        ? "Write failed"
        : "Wrote file",
  },
  CODE_EXECUTION: {
    icon: Terminal,
    kind: "command",
    getLabel: buildCommandLabel,
  },
  CODE_GENERATION: {
    icon: FileCode2,
    kind: "write",
    getLabel: (_ev, status) =>
      status === "cancelled"
        ? "Stopped"
        : status === "running"
        ? "Generating code"
        : status === "failed"
        ? "Code generation failed"
        : "Generated code",
  },
  CODE_EDITING: {
    icon: FileCode2,
    kind: "write",
    getLabel: (_ev, status) =>
      status === "cancelled"
        ? "Stopped"
        : status === "running"
        ? "Editing code"
        : status === "failed"
        ? "Code edit failed"
        : "Edited code",
  },
  CODE_CHECK: {
    icon: Check,
    kind: "command",
    getLabel: (_ev, status) =>
      status === "cancelled"
        ? "Stopped"
        : status === "running"
        ? "Checking code"
        : status === "failed"
        ? "Code check failed"
        : "Checked code",
  },
  CALCULATION: {
    icon: Calculator,
    kind: "other",
    getLabel: (_ev, status) =>
      status === "cancelled"
        ? "Stopped"
        : status === "running"
        ? "Calculating"
        : status === "failed"
        ? "Calculation failed"
        : "Calculated result",
  },
  DATA_ANALYSIS: {
    icon: Database,
    kind: "other",
    getLabel: (_ev, status) =>
      status === "cancelled"
        ? "Stopped"
        : status === "running"
        ? "Analysing data"
        : status === "failed"
        ? "Data analysis failed"
        : "Analysed data",
  },
  KNOWLEDGE_RETRIEVAL: {
    icon: Database,
    kind: "memory",
    getLabel: (_ev, status) =>
      status === "cancelled"
        ? "Stopped"
        : status === "running"
        ? "Searching knowledge"
        : status === "failed"
        ? "Knowledge lookup failed"
        : "Searched knowledge",
  },
  PLUGIN_EXECUTION: {
    icon: Plug,
    kind: "other",
    getLabel: (ev, status) => {
      if (status === "cancelled") return "Stopped";
      const label = humanizeToolName(ev.toolName || ev.title || "plugin action");
      return status === "running" ? `Running ${label}` : status === "failed" ? `Failed ${label}` : `Ran ${label}`;
    },
  },
  MCP_TOOL: {
    icon: Plug,
    kind: "other",
    getLabel: (ev, status) => {
      if (status === "cancelled") return "Stopped";
      const label = humanizeToolName(ev.toolName || ev.title || "external tool");
      return status === "running" ? `Calling ${label}` : status === "failed" ? `Failed ${label}` : `Called ${label}`;
    },
  },
  TOOL_CALL: {
    icon: Wrench,
    kind: "other",
    getLabel: (ev, status) => {
      if (status === "cancelled") return "Stopped";
      const label = humanizeToolName(ev.toolName || ev.toolId || ev.title || "tool");
      return status === "running" ? `Using ${label}` : status === "failed" ? `Failed ${label}` : `Used ${label}`;
    },
  },
  ANALYSIS: {
    icon: Sparkles,
    kind: "planning",
    getLabel: (ev, status) =>
      status === "cancelled" ? "Stopped" : ev.title && !/^(completed|processing)$/i.test(ev.title) ? ev.title : "Analysed request",
  },
  PLANNING: {
    icon: Brain,
    kind: "planning",
    getLabel: (ev, status) =>
      status === "cancelled" ? "Stopped" : ev.title && !/^(completed|processing)$/i.test(ev.title) ? ev.title : "Planned steps",
  },
  THINKING: {
    icon: Brain,
    kind: "planning",
    getLabel: (ev, status) =>
      status === "cancelled" ? "Stopped" : ev.title && !/^(completed|processing)$/i.test(ev.title) ? ev.title : "Thought through steps",
  },
  TOOL_SELECTION: {
    icon: Wrench,
    kind: "planning",
    getLabel: (ev, status) =>
      status === "cancelled" ? "Stopped" : ev.title && !/^(completed|processing)$/i.test(ev.title) ? ev.title : "Selected tools",
  },
  VERIFICATION: {
    icon: Check,
    kind: "other",
    getLabel: (_ev, status) =>
      status === "cancelled"
        ? "Stopped"
        : status === "running"
        ? "Verifying output"
        : status === "failed"
        ? "Verification failed"
        : "Verified output",
  },
  FINALIZING: {
    icon: Check,
    kind: "other",
    getLabel: (ev, status) =>
      status === "cancelled" ? "Stopped" : ev.title && !/^(completed|processing)$/i.test(ev.title) ? ev.title : "Prepared response",
  },
};

function getEventTypeDescriptor(ev: AgentEvent): EventTypeDescriptor {
  const key = ev.type as AgentEventType;
  if (Object.prototype.hasOwnProperty.call(EVENT_TYPE_CONFIG, key)) {
    return EVENT_TYPE_CONFIG[key];
  }
  const rawType = String(ev.type || "UNKNOWN");
  if (import.meta.env?.DEV && !warnedUnknownTypes.has(rawType)) {
    warnedUnknownTypes.add(rawType);
    console.warn(`[ToolExecutionTimeline] Unmapped AgentEventType rendered via default branch: "${rawType}"`);
  }
  return {
    icon: Wrench,
    kind: "other",
    getLabel: (item, status) => {
      if (status === "cancelled") return "Stopped";
      const fallback = item.title && !/^(completed|processing)$/i.test(item.title) ? item.title : humanizeToolName(rawType);
      return fallback;
    },
  };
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

function extractPrimaryArg(ev: AgentEvent): string {
  const args = ev.argsSummary || ev.details?.args;
  if (ev.type === "MODEL_CALL") {
    if (args?.fallbackUsed) return "fallback";
    return "";
  }
  if (ev.type === "ATTACHMENT_PROCESSING") {
    const file = typeof args?.fileName === "string" ? args.fileName : "";
    const outcome = typeof ev.resultSummary === "string" && ev.resultSummary.trim() ? ev.resultSummary.trim() : "";
    if (file && outcome) return `${file} · ${outcome}`;
    return file || outcome;
  }
  if (ev.type === "MEMORY_RETRIEVAL") {
    return "";
  }
  if (ev.type === "WEB_SEARCH") {
    // Query is already included in the label; show source count if available
    if (typeof ev.details?.sourceCount === "number") {
      return `${ev.details.sourceCount} ${ev.details.sourceCount === 1 ? "source" : "sources"}`;
    }
    return "";
  }
  if (!args || typeof args !== "object") {
    if (typeof ev.details?.command === "string") return ev.details.command;
    return "";
  }
  const preferredKeys = [
    "command",
    "cmd",
    "url",
    "filePath",
    "filepath",
    "filename",
    "fileName",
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
  const descriptor = getEventTypeDescriptor(ev);
  const registeredName = String(ev.toolName || ev.toolId || ev.type || "action").trim();
  const kind = descriptor.kind;
  const status = resolveEffectiveStatus(ev, isGenerating);
  const baseLabel = descriptor.getLabel(ev, status);
  const label = status === "no_result" ? `${baseLabel} · No result` : baseLabel;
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
      : typeof ev.argsSummary?.command === "string"
      ? ev.argsSummary.command
      : typeof details.args?.command === "string"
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
  if (ev.type === "MODEL_CALL") {
    if (ev.error) {
      detailText = ev.error;
    } else {
      const modelIdText = resolveModelCallDetailId(ev);
      const usedFallback = Boolean(ev.argsSummary?.fallbackUsed ?? details.fallbackUsed);
      detailText = usedFallback ? `${modelIdText} (fallback)` : modelIdText;
    }
  } else if (ev.type === "MEMORY_RETRIEVAL") {
    detailText = ev.error ? ev.error : buildMemoryLabel(ev, status);
  } else if (!command && stdout === undefined && stderr === undefined) {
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

  const thoughtDurationLine =
    ev.type === "MODEL_CALL"
      ? resolveModelCallThoughtLine(ev, durationMs, status)
      : undefined;

  const timestamp = ev.startTime || ev.timestamp;
  const hasDetails = Boolean(
    command ||
      (stdout !== undefined && stdout.length > 0) ||
      stderr ||
      detailText ||
      thoughtDurationLine ||
      ev.error ||
      (ev.argsSummary && Object.keys(ev.argsSummary).length > 0)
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
    thoughtDurationLine,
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
  let attachmentCount = 0;
  let imageGenCount = 0;
  let videoGenCount = 0;
  let musicGenCount = 0;
  let threeDCount = 0;
  let memoryStep: NormalizedToolStep | undefined;
  let modelStep: NormalizedToolStep | undefined;
  let otherCount = 0;

  for (const s of steps) {
    if (s.kind === "command") commandCount++;
    else if (s.kind === "write") writeCount++;
    else if (s.kind === "read") readCount++;
    else if (s.kind === "web") webCount++;
    else if (s.kind === "attachment") attachmentCount++;
    else if (s.kind === "image") imageGenCount++;
    else if (s.kind === "video") videoGenCount++;
    else if (s.kind === "music") musicGenCount++;
    else if (s.kind === "three_d") threeDCount++;
    else if (s.kind === "memory") memoryStep = s;
    else if (s.kind === "model") modelStep = s;
    else if (s.kind !== "upload") otherCount++;
  }

  const parts: string[] = [];
  if (memoryStep) parts.push(memoryStep.label.replace(/ · No result$/, ""));
  if (modelStep) parts.push(modelStep.label.replace(/ · No result$/, ""));
  if (attachmentCount > 0) {
    const firstAtt = steps.find((s) => s.kind === "attachment");
    parts.push(attachmentCount === 1 && firstAtt ? firstAtt.label.replace(/ · No result$/, "") : `Processed ${attachmentCount} attachments`);
  }
  if (commandCount > 0) parts.push("Ran code");
  if (writeCount > 0 && readCount > 0) parts.push("Managed files");
  else if (writeCount > 0) parts.push(writeCount === 1 ? "Wrote a file" : `Wrote ${writeCount} files`);
  else if (readCount > 0) parts.push(readCount === 1 ? "Read a file" : `Read ${readCount} files`);
  if (webCount > 0) parts.push(webCount === 1 ? "Searched the web" : `Searched ${webCount} times`);
  if (imageGenCount > 0) parts.push(imageGenCount === 1 ? "Generated image" : `Generated ${imageGenCount} images`);
  if (videoGenCount > 0) parts.push(videoGenCount === 1 ? "Generated video" : `Generated ${videoGenCount} videos`);
  if (musicGenCount > 0) parts.push(musicGenCount === 1 ? "Generated music" : `Generated ${musicGenCount} tracks`);
  if (threeDCount > 0) parts.push(threeDCount === 1 ? "Generated 3D model" : `Generated ${threeDCount} 3D models`);
  if (otherCount > 0) parts.push(otherCount === 1 ? "Used 1 tool" : `Used ${otherCount} tools`);

  if (parts.length === 0) {
    return steps[0]?.label || "No result";
  }
  return parts.join(" · ");
}

function StepLeadingIcon({
  status,
  event,
  isDarkMode,
}: {
  status: EffectiveStatus;
  event: AgentEvent;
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
  const IconComp = getEventTypeDescriptor(event).icon;
  return <IconComp className={`w-4 h-4 shrink-0 ${isDarkMode ? "text-slate-400" : "text-slate-500"}`} />;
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

  const summaryBlock =
    !step.detailText && !step.stdout && !step.stderr && step.event.argsSummary
      ? (() => {
          try {
            return JSON.stringify(step.event.argsSummary, null, 2);
          } catch {
            return undefined;
          }
        })()
      : undefined;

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

      {step.thoughtDurationLine && (
        <div
          className={`rounded-md border px-2.5 py-1.5 text-xs font-medium ${monoSurface}`}
        >
          {step.thoughtDurationLine}
        </div>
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

      {summaryBlock && (
        <pre
          className={`rounded-md border px-2.5 py-2 font-mono text-xs leading-relaxed overflow-auto max-h-[240px] whitespace-pre-wrap break-words ${monoSurface}`}
        >
          {truncateText(summaryBlock)}
        </pre>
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

  // Render real "tool" and "system" events only; never render "model" (or missing source, which defaults to "model").
  // Ensure ATTACHMENT_PROCESSING actions (image/video/audio/file analysis) appear after the MODEL_CALL action.
  const steps = useMemo<NormalizedToolStep[]>(() => {
    const normalized = (events || [])
      .filter((ev) => Boolean(ev) && (ev.source === "tool" || ev.source === "system"))
      .map((ev) => normalizeToolEvent(ev, isGenerating));

    const hasModelCall = normalized.some((s) => s.event.type === "MODEL_CALL");
    const hasAttachment = normalized.some((s) => s.event.type === "ATTACHMENT_PROCESSING");
    if (!hasModelCall || !hasAttachment) {
      return normalized;
    }

    const attachmentSteps = normalized.filter((s) => s.event.type === "ATTACHMENT_PROCESSING");
    const otherSteps = normalized.filter((s) => s.event.type !== "ATTACHMENT_PROCESSING");
    let lastModelIdx = -1;
    for (let i = 0; i < otherSteps.length; i++) {
      if (otherSteps[i].event.type === "MODEL_CALL") {
        lastModelIdx = i;
      }
    }
    if (lastModelIdx === -1) return normalized;
    return [
      ...otherSteps.slice(0, lastModelIdx + 1),
      ...attachmentSteps,
      ...otherSteps.slice(lastModelIdx + 1),
    ];
  }, [events, isGenerating]);

  // Merge consecutive identical calls into one row with a count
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
    const failedReason =
      step.status === "failed" && step.event.error
        ? step.event.error.replace(/\s+/g, " ").trim()
        : "";

    return (
      <div key={key} className="min-w-0 max-w-full">
        <button
          type="button"
          onClick={() => step.hasDetails && toggleStep(key)}
          className={`w-full min-h-[32px] px-2 py-1 rounded-md flex items-center gap-2 text-left text-[13px] transition-colors ${
            step.hasDetails ? `cursor-pointer ${hoverSurface}` : "cursor-default"
          } min-w-0 max-w-full`}
        >
          <StepLeadingIcon status={step.status} event={step.event} isDarkMode={isDarkMode} />

          <span
            className={`shrink-0 truncate max-w-[60%] ${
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
        const mergedLabel =
          group.kind === "read" && baseStep.label.startsWith("Read file")
            ? `Read ${group.steps.length} files`
            : `${baseStep.label.replace(/ · No result$/, "")} ×${group.steps.length}`;

        return (
          <div key={group.id} className="min-w-0 max-w-full">
            <button
              type="button"
              onClick={() => toggleGroup(group.id)}
              className={`w-full min-h-[32px] px-2 py-1 rounded-md flex items-center gap-2 text-left text-[13px] cursor-pointer transition-colors ${hoverSurface} min-w-0 max-w-full`}
            >
              <StepLeadingIcon status={groupStatus} event={baseStep.event} isDarkMode={isDarkMode} />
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
