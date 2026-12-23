import React, { useState, useRef, useEffect, useMemo, useCallback } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";
import { motion, AnimatePresence } from "motion/react";
import { apiFetch, resolveApiUrl } from "../config/api";
import {
  Menu,
  Settings as SettingsIcon,
  User as UserIcon,
  Sparkles,
  Plus,
  Mic,
  Send,
  Square,
  Smartphone,
  Gamepad2,
  Box,
  Dna,
  ArrowRight,
  ChevronDown,
  X,
  Camera,
  Image as ImageIcon,
  HardDrive,
  FileCode,
  Github,
  MessageSquare,
  Code2,
  Eye,
  RefreshCw,
  FolderOpen,
  Layers,
  Search,
  BookOpen,
  LayoutDashboard,
  ArrowLeft,
  Check,
  Copy,
  Download,
  AlertCircle,
  ExternalLink,
  FileText,
  Save,
  MoreVertical,
  Share2,
  Terminal,
  Monitor,
  Tablet,
  Trash2,
  Play,
  Hammer,
  Wrench,
  FilePlus,
  ChevronUp,
  Package,
  Key,
  ShieldCheck,
  FlaskConical,
  ListChecks,
  Maximize2,
  Minimize2,
  RotateCcw,
  Grid,
  Pause,
  PlayCircle,
  Bug,
  CheckCircle2,
  Loader2,
  Folder,
  FolderPlus,
  ChevronRight,
  Pencil,
  Shield,
  Video,
} from "lucide-react";
import {
  CodexAttachment,
  CodexProject,
  CodexFramework,
  CodexModelName,
  CodexModeType,
  CodexAgentAction,
  CodexExecutionPlan,
  CodexStreamChunk,
  CodexVersion,
  CodexMessage,
  CodexRuntimeStatus,
  CodexRuntimePhase,
  CodexConsoleEntry,
  CodexBuildLog,
  CodexTerminalEntry,
  normalizeCodexModelName,
} from "../types/codex";
import {
  loadCodexSettings,
  saveCodexSettings,
  loadCloudCodexSettings,
  loadLocalProjects,
  scheduleProjectsPersistence,
  flushProjectsPersistence,
  loadCloudProjects,
  deleteCloudProject,
  getActiveProjectId,
  setActiveProjectId,
  createNewProject,
  CodexUserSettings,
} from "../services/codexStorage";
import {
  getCodexAuthHeaders,
  runCodexAgent,
  extractProjectNameFromPrompt,
  type CodexAgentStatusText,
} from "../services/codexAgent";
import {
  FileSystem,
  type FileTreeNode,
  detectFileLanguage,
  getParentDirectoryChain,
  normalizeVfsPath,
} from "../services/codexFileSystem";
import {
  buildVfsHtmlPreviewDocument,
  isDirectVfsHtmlArtifact,
} from "../services/codexVfsPreview";
import { CodexSettingsModal } from "./CodexSettingsModal";
import { CodexAuxScreens } from "./CodexAuxScreens";
import { CodexActionHistory } from "./CodexActionHistory";

const CODEX_REMARK_PLUGINS = [remarkGfm, remarkMath];
const CODEX_REHYPE_PLUGINS = [rehypeKatex];

function sanitizeCodexMarkdown(text: string): string {
  if (!text) return "";
  let sanitized = text.replace(/\\\[([\s\S]*?)\\\]/g, "$$$$$1$$$$");
  sanitized = sanitized.replace(/\\\(([\s\S]*?)\\\)/g, "$$$1$$");
  return sanitized;
}

const CodexMarkdown: React.FC<{ text: string; isDarkMode: boolean }> = React.memo(({ text, isDarkMode }) => {
  const prepared = useMemo(() => sanitizeCodexMarkdown(text), [text]);
  return (
    <div className={`markdown-body text-sm leading-relaxed break-words ${isDarkMode ? "text-slate-100" : "text-slate-800"}`}>
      <ReactMarkdown
        remarkPlugins={CODEX_REMARK_PLUGINS}
        rehypePlugins={CODEX_REHYPE_PLUGINS}
        components={{
          p: ({ children }) => <p className="mb-2.5 last:mb-0 leading-relaxed">{children}</p>,
          h1: ({ children }) => (
            <h1 className={`text-lg font-extrabold mt-3 mb-2 first:mt-0 ${isDarkMode ? "text-white" : "text-slate-950"}`}>
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className={`text-base font-bold mt-3 mb-1.5 first:mt-0 ${isDarkMode ? "text-white" : "text-slate-950"}`}>
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className={`text-[15px] font-bold mt-2.5 mb-1.5 first:mt-0 ${isDarkMode ? "text-purple-200" : "text-purple-900"}`}>
              {children}
            </h3>
          ),
          h4: ({ children }) => (
            <h4 className={`text-sm font-bold mt-2 mb-1 first:mt-0 ${isDarkMode ? "text-slate-100" : "text-slate-900"}`}>
              {children}
            </h4>
          ),
          strong: ({ children }) => (
            <strong className={`font-bold ${isDarkMode ? "text-white" : "text-slate-950"}`}>{children}</strong>
          ),
          em: ({ children }) => (
            <em className={`italic ${isDarkMode ? "text-slate-200" : "text-slate-700"}`}>{children}</em>
          ),
          ul: ({ children }) => <ul className="list-disc pl-5 mb-2.5 last:mb-0 space-y-1">{children}</ul>,
          ol: ({ children }) => <ol className="list-decimal pl-5 mb-2.5 last:mb-0 space-y-1">{children}</ol>,
          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote
              className={`border-l-2 pl-3 my-2.5 italic ${
                isDarkMode ? "border-purple-500/60 text-slate-300" : "border-purple-400 text-slate-700"
              }`}
            >
              {children}
            </blockquote>
          ),
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-blue-400 hover:text-blue-300 underline underline-offset-2"
            >
              {children}
            </a>
          ),
          pre: ({ children }) => (
            <pre
              className={`my-2.5 p-3 rounded-xl overflow-x-auto font-mono text-xs border ${
                isDarkMode
                  ? "bg-[#060812] border-slate-800 text-slate-200"
                  : "bg-slate-900 border-slate-700 text-slate-100"
              }`}
            >
              {children}
            </pre>
          ),
          code: ({ className, children }) => {
            const isBlock = Boolean(className && /language-/.test(className));
            if (isBlock) {
              return <code className="font-mono text-xs whitespace-pre">{children}</code>;
            }
            return (
              <code
                className={`px-1.5 py-0.5 rounded-md font-mono text-[12px] ${
                  isDarkMode
                    ? "bg-slate-800/90 text-purple-300 border border-slate-700/60"
                    : "bg-slate-200/80 text-purple-800 border border-slate-300/80"
                }`}
              >
                {children}
              </code>
            );
          },
          hr: () => <hr className={`my-3 border-t ${isDarkMode ? "border-slate-800" : "border-slate-200"}`} />,
          table: ({ children }) => (
            <div className={`w-full overflow-x-auto my-2.5 rounded-xl border ${isDarkMode ? "border-slate-800" : "border-slate-300"}`}>
              <table className="w-full border-collapse text-xs">{children}</table>
            </div>
          ),
          th: ({ children }) => (
            <th
              className={`px-3 py-1.5 text-left font-bold border-b ${
                isDarkMode ? "bg-slate-900/90 border-slate-800 text-slate-100" : "bg-slate-100 border-slate-300 text-slate-900"
              }`}
            >
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className={`px-3 py-1.5 border-b ${isDarkMode ? "border-slate-800/70" : "border-slate-200"}`}>
              {children}
            </td>
          ),
        }}
      >
        {prepared}
      </ReactMarkdown>
    </div>
  );
});

interface CodexChatMessagesProps {
  messages: CodexMessage[];
  defaultModel: CodexModelName;
  isDarkMode: boolean;
  isGenerating: boolean;
  mutedText: string;
  onApprovePlan: (plan: CodexExecutionPlan, mode: "default" | "advanced" | "max") => void;
  onRevisePlan: () => void;
}

const CodexChatMessages: React.FC<CodexChatMessagesProps> = React.memo(
  ({ messages, defaultModel, isDarkMode, isGenerating, mutedText, onApprovePlan, onRevisePlan }) => {
    return (
      <>
        {messages.map((msg, idx) => (
          <div
            key={msg.id || idx}
            className={`flex flex-col w-full ${msg.role === "user" ? "items-end" : "items-start"}`}
          >
            {msg.role === "user" ? (
              <div
                className={`max-w-[90%] lg:max-w-[80%] p-4 rounded-3xl rounded-tr-sm text-sm leading-relaxed border shadow-sm ${
                  isDarkMode
                    ? "bg-gradient-to-r from-blue-900/40 to-purple-900/40 border-purple-500/30 text-white"
                    : "bg-gradient-to-r from-blue-50 to-purple-50 border-purple-200 text-slate-900"
                }`}
              >
                <div className="font-semibold text-xs text-purple-500 mb-1">You</div>
                {msg.attachments && msg.attachments.length > 0 && (
                  <div className="flex flex-wrap gap-2 mb-2">
                    {msg.attachments.map((att) => {
                      const isImg = att.type?.startsWith("image/");
                      const isVid = att.type?.startsWith("video/");
                      return (
                        <div
                          key={att.id}
                          className={`flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-xs border ${
                            isDarkMode
                              ? "bg-slate-950/60 border-slate-700/70 text-slate-200"
                              : "bg-white/80 border-slate-200 text-slate-800"
                          }`}
                        >
                          {isImg && att.dataUrl ? (
                            <img
                              src={att.dataUrl}
                              alt={att.name}
                              className="w-8 h-8 rounded-lg object-cover border border-white/10 shrink-0"
                            />
                          ) : isVid ? (
                            <Video className="w-4 h-4 text-purple-400 shrink-0" />
                          ) : isImg ? (
                            <ImageIcon className="w-4 h-4 text-blue-400 shrink-0" />
                          ) : (
                            <FileText className="w-4 h-4 text-blue-400 shrink-0" />
                          )}
                          <span className="max-w-[150px] truncate font-medium">{att.name}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
                <div className="whitespace-pre-wrap">{msg.content}</div>
              </div>
            ) : (
              <div className="w-full min-w-0 flex flex-col gap-2.5 text-sm leading-relaxed bg-transparent border-none p-0">
                <div className="flex items-center gap-3 w-full mb-0.5">
                  <div className="w-7 h-7 sm:w-8 sm:h-8 shrink-0 flex items-center justify-center relative select-none">
                    <img src="/Codex.svg" className="w-full h-full object-contain" alt="Codex" />
                  </div>
                  <span className="font-bold text-[13px] bg-gradient-to-r from-blue-500 to-pink-500 bg-clip-text text-transparent">
                    Adi Codex Agent
                  </span>
                </div>

                {msg.actions && msg.actions.length > 0 && (
                  <CodexActionHistory
                    actions={msg.actions}
                    modelName={msg.modelUsed || defaultModel}
                    durationText={msg.durationText}
                    isDarkMode={isDarkMode}
                  />
                )}

                <div className="w-full min-w-0">
                  <CodexMarkdown text={msg.content || ""} isDarkMode={isDarkMode} />
                </div>

                {msg.plan && (
                  <div
                    className={`mt-3 rounded-2xl border p-4 space-y-3 ${
                      isDarkMode
                        ? "bg-[#080b18] border-purple-500/30 text-slate-200"
                        : "bg-white border-purple-200 text-slate-800"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2">
                        <ListChecks className="w-4 h-4 text-purple-400" />
                        <span className="font-bold text-xs uppercase tracking-wider text-purple-400">
                          Implementation Plan (Read-Only Review)
                        </span>
                      </div>
                      {msg.plan.approved ? (
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                          Approved &amp; Executed
                        </span>
                      ) : (
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-amber-500/15 text-amber-400 border border-amber-500/30">
                          Awaiting Approval
                        </span>
                      )}
                    </div>

                    <div className="text-xs opacity-90">
                      <CodexMarkdown text={msg.plan.summary || ""} isDarkMode={isDarkMode} />
                    </div>

                    {msg.plan.steps && msg.plan.steps.length > 0 && (
                      <div className="space-y-2">
                        {msg.plan.steps.map((st, sIdx) => (
                          <div
                            key={sIdx}
                            className={`p-2.5 rounded-xl border text-xs ${
                              isDarkMode ? "bg-slate-900/60 border-slate-800" : "bg-slate-50 border-slate-200"
                            }`}
                          >
                            <div className="font-semibold">
                              {sIdx + 1}. {st.title}
                            </div>
                            {st.description && (
                              <div className={`mt-0.5 text-[11px] ${mutedText}`}>{st.description}</div>
                            )}
                            {st.files && st.files.length > 0 && (
                              <div className="mt-1 flex flex-wrap gap-1">
                                {st.files.map((f) => (
                                  <span
                                    key={f}
                                    className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-purple-500/10 text-purple-300 border border-purple-500/20"
                                  >
                                    {f}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] font-mono">
                      {msg.plan.filesToCreate?.length > 0 && (
                        <div>
                          <span className="text-emerald-400 font-bold">Create:</span>{" "}
                          {msg.plan.filesToCreate.join(", ")}
                        </div>
                      )}
                      {msg.plan.filesToEdit?.length > 0 && (
                        <div>
                          <span className="text-blue-400 font-bold">Edit:</span>{" "}
                          {msg.plan.filesToEdit.join(", ")}
                        </div>
                      )}
                      {msg.plan.dependenciesToInstall?.length > 0 && (
                        <div>
                          <span className="text-violet-400 font-bold">Install:</span>{" "}
                          {msg.plan.dependenciesToInstall.join(", ")}
                        </div>
                      )}
                      {msg.plan.verificationPlan?.length > 0 && (
                        <div>
                          <span className="text-cyan-400 font-bold">Verify:</span>{" "}
                          {msg.plan.verificationPlan.join(" • ")}
                        </div>
                      )}
                    </div>

                    {!msg.plan.approved && (
                      <div className="flex items-center gap-2 pt-1 flex-wrap">
                        <button
                          onClick={() => onApprovePlan(msg.plan!, "default")}
                          disabled={isGenerating}
                          className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-purple-600 hover:opacity-95 text-white font-bold text-xs disabled:opacity-40"
                        >
                          Approve &amp; Execute Plan
                        </button>
                        <button
                          onClick={() => onApprovePlan(msg.plan!, "advanced")}
                          disabled={isGenerating}
                          className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs disabled:opacity-40"
                        >
                          Advanced Mode
                        </button>
                        <button
                          onClick={() => onApprovePlan(msg.plan!, "max")}
                          disabled={isGenerating}
                          className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-purple-600 to-pink-600 hover:opacity-95 text-white font-bold text-xs disabled:opacity-40"
                        >
                          Execute in Max Mode
                        </button>
                        <button
                          onClick={onRevisePlan}
                          disabled={isGenerating}
                          className={`px-3 py-1.5 rounded-xl border text-xs font-semibold ${
                            isDarkMode
                              ? "border-slate-700 text-slate-300 hover:bg-slate-800"
                              : "border-slate-300 text-slate-700 hover:bg-slate-100"
                          }`}
                        >
                          Revise
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
      </>
    );
  }
);

interface CodexModeProps {
  onClose: () => void;
  user?: any;
  onOpenApiKey?: () => void;
}

export default function CodexMode({ onClose, user }: CodexModeProps) {
  const effectiveUid: string = user?.uid || "anonymous";

  // Settings & Theme
  const [settings, setSettings] = useState<CodexUserSettings>(() => loadCodexSettings(user?.uid));
  const [systemIsDark, setSystemIsDark] = useState(() => {
    return typeof window !== "undefined"
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
      : true;
  });

  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = (e: MediaQueryListEvent) => setSystemIsDark(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  const isDarkMode = useMemo(() => {
    if (settings.theme === "system") return systemIsDark;
    return settings.theme === "dark";
  }, [settings.theme, systemIsDark]);

  // Projects & Active Workspace (per-user scoped + ?codex_project= deep-link support)
  const initialCodexProjectParam = useMemo(() => {
    try {
      return new URLSearchParams(window.location.search).get("codex_project");
    } catch {
      return null;
    }
  }, []);
  const [projects, setProjects] = useState<CodexProject[]>(() => loadLocalProjects(user?.uid));
  const [activeProjectId, setActiveId] = useState<string | null>(() => {
    if (initialCodexProjectParam) return initialCodexProjectParam;
    return getActiveProjectId(user?.uid);
  });
  const hydratedUidRef = useRef<string | undefined>(user?.uid);
  const skipNextPersistRef = useRef(true);

  // Hydrate user-scoped projects & settings from Firestore (skip duplicate synchronous localStorage parse on mount)
  useEffect(() => {
    const uid = user?.uid;
    if (hydratedUidRef.current !== uid) {
      hydratedUidRef.current = uid;
      skipNextPersistRef.current = true;
      setSettings(loadCodexSettings(uid));
      setProjects(loadLocalProjects(uid));
      setActiveId(initialCodexProjectParam || getActiveProjectId(uid));
    }

    if (!uid) return;
    let cancelled = false;
    loadCloudCodexSettings(uid).then((cloudSettings) => {
      if (!cancelled && cloudSettings) setSettings(cloudSettings);
    });
    loadCloudProjects(uid).then((cloudProjects) => {
      if (!cancelled && cloudProjects.length > 0) {
        skipNextPersistRef.current = true;
        setProjects(cloudProjects);
        if (initialCodexProjectParam && cloudProjects.some((p) => p.id === initialCodexProjectParam)) {
          setActiveId(initialCodexProjectParam);
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, [user?.uid, initialCodexProjectParam]);

  const activeProject = useMemo(() => {
    if (!activeProjectId) return null;
    return projects.find((p) => p.id === activeProjectId) || null;
  }, [projects, activeProjectId]);

  useEffect(() => {
    if (skipNextPersistRef.current) {
      skipNextPersistRef.current = false;
      return;
    }
    scheduleProjectsPersistence(projects, user?.uid);
  }, [projects, user?.uid]);

  useEffect(() => {
    return () => {
      flushProjectsPersistence();
    };
  }, []);

  useEffect(() => {
    setActiveProjectId(activeProjectId, user?.uid);
  }, [activeProjectId, user?.uid]);

  const updateProjectById = useCallback((projectId: string, updatedFields: Partial<CodexProject>) => {
    setProjects((prev) =>
      prev.map((p) =>
        p.id === projectId
          ? {
              ...p,
              ...updatedFields,
              updatedAt: Date.now(),
            }
          : p
      )
    );
  }, []);

  const updateActiveProject = useCallback(
    (updatedFields: Partial<CodexProject>) => {
      if (!activeProjectId) return;
      updateProjectById(activeProjectId, updatedFields);
    },
    [activeProjectId, updateProjectById]
  );

  // Toast helper (replaces window.alert everywhere)
  const [toastMsg, setToastMsg] = useState<{ text: string; tone?: "info" | "error" | "success" } | null>(null);
  const showToast = useCallback((text: string, tone: "info" | "error" | "success" = "info") => {
    setToastMsg({ text, tone });
    setTimeout(() => setToastMsg((prev) => (prev?.text === text ? null : prev)), 3200);
  }, []);

  // Navigation Modals & Drawers
  const currentView = activeProject ? "workspace" : "welcome";
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [auxScreenType, setAuxScreenType] = useState<
    "my_apps" | "android_apps" | "dashboard" | "docs" | "search" | "api_key" | null
  >(null);

  // Inline Modals (replaces window.prompt / alert)
  const [isGithubModalOpen, setIsGithubModalOpen] = useState(false);
  const [githubRepoInput, setGithubRepoInput] = useState("");
  const [isDriveModalOpen, setIsDriveModalOpen] = useState(false);

  // Composer State
  const [promptInput, setPromptInput] = useState("");
  const [selectedMode, setSelectedMode] = useState<CodexModeType>("default");
  const [isModeDropdownOpen, setIsModeDropdownOpen] = useState(false);
  const [isFrameworkDropdownOpen, setIsFrameworkDropdownOpen] = useState(false);
  const [isPlusMenuOpen, setIsPlusMenuOpen] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [attachments, setAttachments] = useState<CodexAttachment[]>([]);
  const [isReadingAttachments, setIsReadingAttachments] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Agent Streaming State
  const [isGenerating, setIsGenerating] = useState(false);
  const [agentRunStartedAt, setAgentRunStartedAt] = useState<number | null>(null);
  const [agentStatus, setAgentStatus] = useState<CodexAgentStatusText>(null);
  const [minAnalysingElapsed, setMinAnalysingElapsed] = useState(false);
  const [liveActions, setLiveActions] = useState<CodexAgentAction[]>([]);
  const [streamingText, setStreamingText] = useState("");
  const [agentError, setAgentError] = useState<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const liveActionsRef = useRef<CodexAgentAction[]>([]);
  const minAnalysingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const streamingBufferRef = useRef("");
  const streamingFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const terminalAbortRef = useRef<AbortController | null>(null);

  const displayedAgentStatus = useMemo(() => {
    if (!isGenerating) return null;
    if (
      !minAnalysingElapsed &&
      (!agentStatus ||
        agentStatus === "Analysing..." ||
        agentStatus === "Analyzing..." ||
        agentStatus === "Thinking...")
    ) {
      return "Analysing...";
    }
    return agentStatus || "Analysing...";
  }, [isGenerating, minAnalysingElapsed, agentStatus]);

  // Workspace Tabs & Code Editor (backed by Virtual FileSystem)
  const [workspaceTab, setWorkspaceTab] = useState<"chat" | "code" | "preview">("chat");
  const [selectedFile, setSelectedFile] = useState<string>("");
  const [codeEditorContent, setCodeEditorContent] = useState<string>("");
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [fileSearchQuery, setFileSearchQuery] = useState("");
  const [creatingEntryMode, setCreatingEntryMode] = useState<"file" | "folder" | null>(null);
  const [newEntryPath, setNewEntryPath] = useState("");
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(() => new Set());
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  const projectFs = useMemo(
    () => FileSystem.fromProject(activeProject),
    [activeProject?.files, activeProject?.directories]
  );
  const vfsStats = useMemo(() => projectFs.getStats(), [projectFs]);
  const vfsTree = useMemo(() => projectFs.getTree(fileSearchQuery), [projectFs, fileSearchQuery]);

  // Runtime, Preview, Build & Terminal State
  const [previewViewport, setPreviewViewport] = useState<"desktop" | "tablet" | "mobile">("desktop");
  const [previewRefreshKey, setPreviewRefreshKey] = useState(0);
  const [isPreviewMenuOpen, setIsPreviewMenuOpen] = useState(false);
  const [previewRoute, setPreviewRoute] = useState<string>("/");
  const [isSyncingSandbox, setIsSyncingSandbox] = useState(false);
  const [isPreviewFullscreen, setIsPreviewFullscreen] = useState(false);
  const [previewInspectorTab, setPreviewInspectorTab] = useState<"closed" | "console" | "logs" | "errors">("closed");
  const [previewConsoleEntries, setPreviewConsoleEntries] = useState<CodexConsoleEntry[]>([]);
  const [xrWebxrSupported, setXrWebxrSupported] = useState<boolean | null>(null);
  const [xrPaused, setXrPaused] = useState(false);
  const [xrGridVisible, setXrGridVisible] = useState(true);
  const [isSwitchingFramework, setIsSwitchingFramework] = useState(false);
  const previewIframeRef = useRef<HTMLIFrameElement | null>(null);
  const [previewRuntimeErrors, setPreviewRuntimeErrors] = useState<
    Array<{ message: string; stack?: string; type: string; ts: number }>
  >([]);

  const [isTerminalOpen, setIsTerminalOpen] = useState(false);
  const [terminalTab, setTerminalTab] = useState<"terminal" | "logs" | "build">("terminal");
  const [terminalEntries, setTerminalEntries] = useState<CodexTerminalEntry[]>([]);
  const [terminalCmdInput, setTerminalCmdInput] = useState("");
  const [isRunningCmd, setIsRunningCmd] = useState(false);
  const [isRunningSandboxAction, setIsRunningSandboxAction] = useState<string | null>(null);
  const terminalEndRef = useRef<HTMLDivElement>(null);
  const activeProjectRef = useRef<CodexProject | null>(null);
  const syncedProjectsThisSessionRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    activeProjectRef.current = activeProject || null;
  }, [activeProject]);

  useEffect(() => {
    if (activeProject) {
      const fs = FileSystem.fromProject(activeProject);
      const allPaths = fs.getAllFilePaths();
      const activeF =
        (activeProject.activeFilePath && fs.isFile(activeProject.activeFilePath)
          ? activeProject.activeFilePath
          : "") ||
        allPaths[0] ||
        "";
      setSelectedFile(activeF);
      setCodeEditorContent(activeF ? fs.readFile(activeF) || "" : "");
      setHasUnsavedChanges(false);
      setCreatingEntryMode(null);
      setRenamingPath(null);
      const initialExpanded = new Set<string>(fs.getDirectoryPaths());
      if (activeF) {
        for (const anc of getParentDirectoryChain(activeF)) {
          initialExpanded.add(anc);
        }
      }
      setExpandedDirs(initialExpanded);
      setPreviewRoute("/");
      setPreviewRuntimeErrors([]);
      setPreviewConsoleEntries(activeProject.runtimeStatus?.consoleEntries || []);
      setXrWebxrSupported(null);
      setXrPaused(false);
      setXrGridVisible(true);
      setIsPreviewFullscreen(false);
    }
  }, [activeProject?.id]);

  // Auto-expand ancestor folders when AI or user selects a file
  useEffect(() => {
    if (!selectedFile) return;
    const ancestors = getParentDirectoryChain(selectedFile);
    if (ancestors.length === 0) return;
    setExpandedDirs((prev) => {
      let changed = false;
      for (const a of ancestors) {
        if (!prev.has(a)) {
          changed = true;
          break;
        }
      }
      if (!changed) return prev;
      const next = new Set(prev);
      for (const a of ancestors) next.add(a);
      return next;
    });
  }, [selectedFile]);

  // Listen for iframe runtime errors, console entries, & XR status sent via postMessage bridge
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const data = ev.data;
      if (!data) return;

      if (data.source === "adi-codex-xr") {
        if (typeof data.webxrSupported === "boolean") {
          setXrWebxrSupported(data.webxrSupported);
        }
        return;
      }

      if (data.source === "adi-codex-preview" && data.type === "vfs-navigate" && data.route) {
        setPreviewRoute(String(data.route));
        return;
      }

      if (data.source === "adi-codex-preview" && data.message) {
        const msgStr = String(data.message);
        const typeStr = String(data.type || "runtime-error");
        const stackStr = data.stack ? String(data.stack) : undefined;
        const level: CodexConsoleEntry["level"] =
          typeStr === "console-log"
            ? "log"
            : typeStr === "console-warn"
            ? "warn"
            : "error";

        setPreviewConsoleEntries((prev) => [
          ...prev.slice(-99),
          {
            id: `pcon_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            level,
            source: "browser",
            message: msgStr,
            stack: stackStr,
            timestamp: Date.now(),
          },
        ]);

        if (level === "error") {
          setPreviewRuntimeErrors((prev) => {
            const dup = prev.some((e) => e.message === msgStr && Date.now() - e.ts < 3000);
            if (dup) return prev;
            return [
              ...prev.slice(-14),
              {
                message: msgStr,
                stack: stackStr,
                type: typeStr,
                ts: Date.now(),
              },
            ];
          });

          const proj = activeProjectRef.current;
          if (proj?.id) {
            getCodexAuthHeaders(proj.ownerId || effectiveUid, true)
              .then((headers) =>
                apiFetch(`/api/codex/sandbox/${encodeURIComponent(proj.id)}/runtime/error`, {
                  method: "POST",
                  headers,
                  body: JSON.stringify({
                    level: "error",
                    source: "browser",
                    message: msgStr,
                    stack: stackStr,
                  }),
                })
              )
              .catch(() => {});
          }
        }
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [effectiveUid]);

  // Sync workspace to real sandbox container
  const syncProjectToSandbox = useCallback(
    async (proj: CodexProject, startServer = true): Promise<CodexRuntimeStatus | null> => {
      setIsSyncingSandbox(true);
      try {
        const syncHeaders = await getCodexAuthHeaders(proj.ownerId || effectiveUid, true);
        const res = await apiFetch(`/api/codex/sandbox/${encodeURIComponent(proj.id)}/sync`, {
          method: "POST",
          headers: syncHeaders,
          body: JSON.stringify({
            files: proj.files,
            projectName: proj.name,
            framework: proj.detectedFramework || proj.framework,
            secrets: proj.secrets || {},
            isPublic: Boolean(proj.isPublic),
            startServer,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error || `Sandbox sync failed (${res.status})`);
        }
        const rt: CodexRuntimeStatus | undefined = data.runtime;
        if (rt) {
          syncedProjectsThisSessionRef.current.add(proj.id);
          updateProjectById(proj.id, {
            detectedFramework: data.framework || proj.framework,
            runtimeStatus: rt,
          });
          if (Array.isArray(rt.consoleEntries)) {
            setPreviewConsoleEntries(rt.consoleEntries);
          }
          setPreviewRefreshKey((k) => k + 1);
          return rt;
        }
        return null;
      } catch (err: any) {
        const errMsg = err?.message || "Failed to sync sandbox";
        updateProjectById(proj.id, {
          runtimeStatus: {
            framework: proj.detectedFramework || proj.framework,
            detectedFrom: "sync-error",
            state: "error",
            previewUrl: null,
            previewMode: "unbuilt",
            logs: [],
            errors: [errMsg],
            updatedAt: Date.now(),
          },
        });
        return null;
      } finally {
        setIsSyncingSandbox(false);
      }
    },
    [effectiveUid, updateProjectById]
  );

  // Ensure sandbox is synced and running when switching into Preview tab (including stale localStorage reloads)
  useEffect(() => {
    if (
      workspaceTab === "preview" &&
      activeProject &&
      Object.keys(activeProject.files || {}).length > 0 &&
      !isGenerating &&
      !isSyncingSandbox &&
      (!syncedProjectsThisSessionRef.current.has(activeProject.id) ||
        (!activeProject.runtimeStatus?.previewUrl &&
          activeProject.runtimeStatus?.phase !== "build_failed" &&
          activeProject.runtimeStatus?.phase !== "unavailable") ||
        activeProject.runtimeStatus?.state === "stopped")
    ) {
      syncProjectToSandbox(activeProject, true);
    }
  }, [
    workspaceTab,
    activeProject?.id,
    activeProject?.runtimeStatus?.previewUrl,
    activeProject?.runtimeStatus?.state,
    activeProject?.runtimeStatus?.phase,
    isGenerating,
    isSyncingSandbox,
    syncProjectToSandbox,
  ]);

  // Run sandbox adapter action (install | lint | typecheck | test | build | start | stop)
  const runSandboxAction = useCallback(
    async (action: "install" | "lint" | "typecheck" | "test" | "build" | "start" | "stop") => {
      if (!activeProject || isRunningSandboxAction) return;
      setIsRunningSandboxAction(action);
      try {
        const actionHeaders = await getCodexAuthHeaders(activeProject.ownerId || effectiveUid, true);
        const res = await apiFetch(`/api/codex/sandbox/${encodeURIComponent(activeProject.id)}/${action}`, {
          method: "POST",
          headers: actionHeaders,
          body: JSON.stringify({
            files: activeProject.files,
            projectName: activeProject.name,
            framework: activeProject.detectedFramework || activeProject.framework,
            secrets: activeProject.secrets || {},
            isPublic: Boolean(activeProject.isPublic),
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error || `${action} failed`);
        }

        if (action === "start" || action === "stop") {
          syncedProjectsThisSessionRef.current.add(activeProject.id);
          const nextState = data.state || (action === "stop" ? "stopped" : "running");
          const nextPhase =
            data.phase ||
            (action === "stop" ? "stopped" : nextState === "running" ? "ready" : "build_failed");
          updateActiveProject({
            detectedFramework: data.framework || activeProject.detectedFramework || activeProject.framework,
            runtimeStatus: {
              framework: data.framework || activeProject.framework,
              detectedFrom: data.detectedFrom || activeProject.runtimeStatus?.detectedFrom || "adapter",
              runtimeEngine: data.runtimeEngine || activeProject.runtimeStatus?.runtimeEngine,
              buildStatus: data.buildStatus || activeProject.runtimeStatus?.buildStatus,
              packageManager: data.packageManager || activeProject.runtimeStatus?.packageManager,
              entryPoint: data.entryPoint || activeProject.runtimeStatus?.entryPoint,
              state: nextState,
              phase: nextPhase,
              statusText: data.statusText || activeProject.runtimeStatus?.statusText,
              previewUrl: action === "stop" ? null : data.previewUrl || activeProject.runtimeStatus?.previewUrl || null,
              previewMode: data.previewMode || activeProject.runtimeStatus?.previewMode || "dev_server",
              port: data.port ?? activeProject.runtimeStatus?.port ?? null,
              logs: data.logs || activeProject.runtimeStatus?.logs || [],
              errors: data.errors || [],
              limitations: data.limitations || [],
              updatedAt: Date.now(),
            },
          });
          setPreviewRefreshKey((k) => k + 1);
          showToast(action === "start" ? "Dev server started" : "Dev server stopped", "success");
        } else {
          const buildLog: CodexBuildLog = {
            success: Boolean(data.success),
            exitCode: typeof data.exitCode === "number" ? data.exitCode : data.success ? 0 : 1,
            command: data.command || action,
            stdout: data.stdout || "",
            stderr: data.stderr || "",
            errors: data.errors || [],
            warnings: data.warnings || [],
            apkAvailable: Boolean(data.apkAvailable),
            apkPath: data.apkPath || null,
            timestamp: Date.now(),
          };
          if (action === "build") {
            updateActiveProject({ lastBuild: buildLog });
          }
          setTerminalEntries((prev) => [
            ...prev,
            {
              id: `act_${Date.now()}`,
              command: data.command || action,
              stdout: data.stdout || "",
              stderr: data.stderr || "",
              exitCode: buildLog.exitCode,
              durationMs: data.durationMs || 0,
              timestamp: Date.now(),
              status: data.success ? "completed" : "failed",
            },
          ]);
          setIsTerminalOpen(true);
          setTerminalTab(action === "build" ? "build" : "terminal");
          showToast(
            data.success ? `${action} passed (exit 0)` : `${action} failed (exit ${buildLog.exitCode})`,
            data.success ? "success" : "error"
          );
        }
      } catch (err: any) {
        showToast(err?.message || `Sandbox ${action} failed`, "error");
      } finally {
        setIsRunningSandboxAction(null);
      }
    },
    [activeProject, isRunningSandboxAction, effectiveUid, updateActiveProject, showToast]
  );

  // Stop running terminal command
  const handleStopTerminalCommand = async () => {
    if (!activeProject) return;
    terminalAbortRef.current?.abort();
    const stopHeaders = await getCodexAuthHeaders(activeProject.ownerId || effectiveUid, true);
    await apiFetch(`/api/codex/sandbox/${encodeURIComponent(activeProject.id)}/exec/stop`, {
      method: "POST",
      headers: stopHeaders,
    }).catch(() => {});
    setIsRunningCmd(false);
  };

  // Interactive real-time streaming terminal command execution
  const handleRunTerminalCommand = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cmd = terminalCmdInput.trim();
    if (!cmd || !activeProject || isRunningCmd) return;

    setTerminalCmdInput("");
    setIsRunningCmd(true);
    const entryId = `term_${Date.now()}`;
    const abortCtrl = new AbortController();
    terminalAbortRef.current = abortCtrl;

    setTerminalEntries((prev) => [
      ...prev,
      {
        id: entryId,
        command: cmd,
        stdout: "",
        stderr: "",
        exitCode: 0,
        durationMs: 0,
        timestamp: Date.now(),
        status: "running",
      },
    ]);

    try {
      const streamHeaders = await getCodexAuthHeaders(activeProject.ownerId || effectiveUid, true);
      const res = await apiFetch(`/api/codex/sandbox/${encodeURIComponent(activeProject.id)}/exec/stream`, {
        method: "POST",
        headers: streamHeaders,
        body: JSON.stringify({ command: cmd, files: activeProject.files }),
        signal: abortCtrl.signal,
      });

      if (!res.ok || !res.body) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData?.error || `HTTP ${res.status}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";

      const applyLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) return;
        const raw = trimmed.slice(5).trim();
        if (!raw || raw === "[DONE]") return;
        let msg: any;
        try {
          msg = JSON.parse(raw);
        } catch {
          return;
        }
        if (msg.type === "output") {
          setTerminalEntries((prev) =>
            prev.map((ent) =>
              ent.id !== entryId
                ? ent
                : {
                    ...ent,
                    stdout: msg.stream === "stdout" ? ent.stdout + msg.chunk : ent.stdout,
                    stderr: msg.stream === "stderr" ? ent.stderr + msg.chunk : ent.stderr,
                  }
            )
          );
        } else if (msg.type === "done" && msg.result) {
          const r = msg.result;
          setTerminalEntries((prev) =>
            prev.map((ent) =>
              ent.id !== entryId
                ? ent
                : {
                    ...ent,
                    stdout: r.stdout || ent.stdout,
                    stderr: r.stderr || ent.stderr,
                    exitCode: typeof r.exitCode === "number" ? r.exitCode : 1,
                    durationMs: r.durationMs || 0,
                    status: r.cancelled ? "cancelled" : r.success ? "completed" : "failed",
                  }
            )
          );
        } else if (msg.type === "error") {
          setTerminalEntries((prev) =>
            prev.map((ent) =>
              ent.id !== entryId
                ? ent
                : {
                    ...ent,
                    stderr: (ent.stderr ? ent.stderr + "\n" : "") + String(msg.error),
                    exitCode: 1,
                    status: "failed",
                  }
            )
          );
        }
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx: number;
        while ((idx = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, idx);
          buf = buf.slice(idx + 1);
          applyLine(line);
        }
      }
      if (buf.trim()) applyLine(buf);
      setTimeout(() => terminalEndRef.current?.scrollIntoView({ behavior: "smooth" }), 50);
    } catch (err: any) {
      const cancelled = err?.name === "AbortError";
      setTerminalEntries((prev) =>
        prev.map((ent) =>
          ent.id !== entryId
            ? ent
            : {
                ...ent,
                stderr: (ent.stderr ? ent.stderr + "\n" : "") + (cancelled ? "Command cancelled by user." : err?.message || "Command execution failed"),
                exitCode: cancelled ? 130 : 1,
                status: cancelled ? "cancelled" : "failed",
              }
        )
      );
    } finally {
      setIsRunningCmd(false);
      terminalAbortRef.current = null;
    }
  };

  // Code Editor Virtual FileSystem Actions
  const handleSelectFile = (fname: string) => {
    if (!activeProject) return;
    const norm = normalizeVfsPath(fname);
    setSelectedFile(norm);
    setCodeEditorContent(projectFs.readFile(norm) ?? "");
    setHasUnsavedChanges(false);
    updateActiveProject({ activeFilePath: norm });
  };

  const toggleDirExpanded = (dirPath: string) => {
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
  };

  const handleSaveCode = async () => {
    if (!activeProject || !selectedFile) return;
    const nextFs = projectFs.clone();
    nextFs.writeFile(selectedFile, codeEditorContent);
    const updatedFiles = nextFs.toFileMap();
    const updatedDirs = nextFs.getDirectoryPaths();
    const updatedProj = { ...activeProject, files: updatedFiles, directories: updatedDirs };
    updateActiveProject({ files: updatedFiles, directories: updatedDirs });
    setHasUnsavedChanges(false);

    try {
      const fileHeaders = await getCodexAuthHeaders(activeProject.ownerId || effectiveUid, true);
      await apiFetch(`/api/codex/sandbox/${encodeURIComponent(activeProject.id)}/file`, {
        method: "POST",
        headers: fileHeaders,
        body: JSON.stringify({ action: "write", path: selectedFile, content: codeEditorContent }),
      });
      const needsRestart =
        !syncedProjectsThisSessionRef.current.has(activeProject.id) ||
        /^(package\.json|tsconfig.*\.json|vite\.config\..*|next\.config\..*|postcss\.config\..*|angular\.json)$/i.test(
          selectedFile
        ) ||
        activeProject.runtimeStatus?.state !== "running";
      if (needsRestart) {
        await syncProjectToSandbox(updatedProj, true);
      } else {
        setPreviewRefreshKey((k) => k + 1);
      }
      showToast(`Saved ${selectedFile} to sandbox`, "success");
    } catch (err: any) {
      showToast(err?.message || "Saved locally; sandbox sync failed", "error");
    }
  };

  const handleCreateVfsEntry = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const clean = normalizeVfsPath(newEntryPath);
    if (!clean || !activeProject || !creatingEntryMode) return;

    const nextFs = projectFs.clone();
    try {
      if (creatingEntryMode === "folder") {
        if (nextFs.exists(clean)) {
          showToast(`Path ${clean} already exists`, "error");
          return;
        }
        nextFs.mkdir(clean);
        const updatedDirs = nextFs.getDirectoryPaths();
        updateActiveProject({ directories: updatedDirs });
        setExpandedDirs((prev) => {
          const next = new Set(prev);
          for (const anc of getParentDirectoryChain(clean)) next.add(anc);
          next.add(clean);
          return next;
        });
        setCreatingEntryMode(null);
        setNewEntryPath("");
        const mkdirHeaders = await getCodexAuthHeaders(activeProject.ownerId || effectiveUid, true);
        await apiFetch(`/api/codex/sandbox/${encodeURIComponent(activeProject.id)}/file`, {
          method: "POST",
          headers: mkdirHeaders,
          body: JSON.stringify({ action: "mkdir", path: clean }),
        }).catch(() => {});
        showToast(`Created folder ${clean}`, "success");
        return;
      }

      if (nextFs.exists(clean)) {
        showToast(`File or folder ${clean} already exists`, "error");
        return;
      }
      nextFs.writeFile(clean, "");
      const updatedFiles = nextFs.toFileMap();
      const updatedDirs = nextFs.getDirectoryPaths();
      updateActiveProject({ files: updatedFiles, directories: updatedDirs, activeFilePath: clean });
      setSelectedFile(clean);
      setCodeEditorContent("");
      setHasUnsavedChanges(false);
      setExpandedDirs((prev) => {
        const next = new Set(prev);
        for (const anc of getParentDirectoryChain(clean)) next.add(anc);
        return next;
      });
      setCreatingEntryMode(null);
      setNewEntryPath("");

      const newFileHeaders = await getCodexAuthHeaders(activeProject.ownerId || effectiveUid, true);
      await apiFetch(`/api/codex/sandbox/${encodeURIComponent(activeProject.id)}/file`, {
        method: "POST",
        headers: newFileHeaders,
        body: JSON.stringify({ action: "write", path: clean, content: "" }),
      }).catch(() => {});
    } catch (err: any) {
      showToast(err?.message || "Failed to create path", "error");
    }
  };

  const handleRenameVfsNode = async (oldPath: string, nextRawPath: string) => {
    if (!activeProject) return;
    const cleanNew = normalizeVfsPath(nextRawPath);
    setRenamingPath(null);
    setRenameDraft("");
    if (!cleanNew || cleanNew === oldPath) return;

    const nextFs = projectFs.clone();
    const res = nextFs.rename(oldPath, cleanNew);
    if (!res.ok) {
      showToast(res.error || "Rename failed", "error");
      return;
    }

    const updatedFiles = nextFs.toFileMap();
    const updatedDirs = nextFs.getDirectoryPaths();
    let nextSelected = selectedFile;
    if (res.kind === "file" && selectedFile === oldPath) {
      nextSelected = cleanNew;
    } else if (res.kind === "directory" && selectedFile.startsWith(`${oldPath}/`)) {
      nextSelected = `${cleanNew}/${selectedFile.slice(oldPath.length + 1)}`;
    }
    updateActiveProject({
      files: updatedFiles,
      directories: updatedDirs,
      activeFilePath: nextSelected,
    });
    setSelectedFile(nextSelected);
    setCodeEditorContent(nextSelected ? updatedFiles[nextSelected] || "" : "");

    const renHeaders = await getCodexAuthHeaders(activeProject.ownerId || effectiveUid, true);
    await apiFetch(`/api/codex/sandbox/${encodeURIComponent(activeProject.id)}/file`, {
      method: "POST",
      headers: renHeaders,
      body: JSON.stringify({ action: "rename", path: oldPath, newPath: cleanNew }),
    }).catch(() => {});
    showToast(`Renamed ${oldPath} → ${cleanNew}`, "success");
  };

  const handleDeleteFile = async (fname: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!activeProject) return;
    const nextFs = projectFs.clone();
    nextFs.deleteFile(fname);
    const updatedFiles = nextFs.toFileMap();
    const updatedDirs = nextFs.getDirectoryPaths();
    const remainingKeys = nextFs.getAllFilePaths();
    const nextFile = selectedFile === fname ? remainingKeys[0] || "" : selectedFile;
    updateActiveProject({ files: updatedFiles, directories: updatedDirs, activeFilePath: nextFile });
    setSelectedFile(nextFile);
    setCodeEditorContent(nextFile ? updatedFiles[nextFile] || "" : "");

    const delFileHeaders = await getCodexAuthHeaders(activeProject.ownerId || effectiveUid, true);
    await apiFetch(`/api/codex/sandbox/${encodeURIComponent(activeProject.id)}/file`, {
      method: "POST",
      headers: delFileHeaders,
      body: JSON.stringify({ action: "delete", path: fname }),
    }).catch(() => {});
  };

  const handleDeleteDirectory = async (dirPath: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!activeProject) return;
    const nextFs = projectFs.clone();
    const { deletedFiles } = nextFs.deleteDirectory(dirPath);
    const updatedFiles = nextFs.toFileMap();
    const updatedDirs = nextFs.getDirectoryPaths();
    const remainingKeys = nextFs.getAllFilePaths();
    const nextFile =
      selectedFile === dirPath || selectedFile.startsWith(`${dirPath}/`)
        ? remainingKeys[0] || ""
        : selectedFile;
    updateActiveProject({ files: updatedFiles, directories: updatedDirs, activeFilePath: nextFile });
    setSelectedFile(nextFile);
    setCodeEditorContent(nextFile ? updatedFiles[nextFile] || "" : "");

    const delDirHeaders = await getCodexAuthHeaders(activeProject.ownerId || effectiveUid, true);
    await apiFetch(`/api/codex/sandbox/${encodeURIComponent(activeProject.id)}/file`, {
      method: "POST",
      headers: delDirHeaders,
      body: JSON.stringify({ action: "delete_dir", path: dirPath }),
    }).catch(() => {});
    showToast(
      `Deleted folder ${dirPath}${deletedFiles.length > 0 ? ` (${deletedFiles.length} file${deletedFiles.length === 1 ? "" : "s"})` : ""}`,
      "info"
    );
  };

  const handleCopyCode = () => {
    if (!codeEditorContent) return;
    navigator.clipboard.writeText(codeEditorContent);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  // Resolved Preview URL preserving route + ?token=...
  const resolvedPreviewUrl = useMemo(() => {
    const rawBase = activeProject?.runtimeStatus?.previewUrl;
    if (!rawBase) return null;
    const base = resolveApiUrl(rawBase);
    if (base.includes("/android-preview")) {
      return `${base}${base.includes("?") ? "&" : "?"}name=${encodeURIComponent(activeProject?.name || "Android App")}`;
    }
    const [pathPart, queryPart] = base.split("?");
    const cleanRoute = (previewRoute || "/").replace(/^\/+/, "");
    const normalizedBase = pathPart.replace(/\/+$/, "");
    const targetPath = cleanRoute ? `${normalizedBase}/${cleanRoute}` : `${normalizedBase}/`;
    return queryPart ? `${targetPath}?${queryPart}` : targetPath;
  }, [activeProject?.runtimeStatus?.previewUrl, activeProject?.name, previewRoute]);

  // Direct opaque-origin Virtual FileSystem srcDoc bundle for static HTML/CSS/JS web artifacts
  const vfsHtmlBundle = useMemo(() => {
    if (!activeProject) return null;
    const fw = activeProject.detectedFramework || activeProject.framework;
    if (!isDirectVfsHtmlArtifact(projectFs, fw)) return null;
    return buildVfsHtmlPreviewDocument(projectFs, {
      route: previewRoute,
      projectName: activeProject.name,
    });
  }, [activeProject?.id, activeProject?.name, activeProject?.detectedFramework, activeProject?.framework, projectFs, previewRoute]);

  const handleSharePreview = useCallback(async () => {
    try {
      const shareUrl = `${window.location.origin}?codex_project=${activeProject?.id || ""}`;
      if (navigator.share) {
        await navigator.share({
          title: activeProject?.name || "Adi Codex Project",
          text: `Check out ${activeProject?.name || "my project"} created with Adi Codex!`,
          url: shareUrl,
        });
      } else {
        await navigator.clipboard.writeText(shareUrl);
        showToast("Project link copied to clipboard!", "success");
      }
    } catch {
      try {
        await navigator.clipboard.writeText(window.location.href);
        showToast("Project link copied to clipboard!", "success");
      } catch {}
    }
  }, [activeProject, showToast]);

  // Auto-resize composer textarea
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 180)}px`;
    }
  }, [promptInput]);

  // Voice Recognition
  const handleToggleMic = () => {
    if (isRecording) {
      setIsRecording(false);
      return;
    }
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      showToast("Speech recognition is not supported in this browser.", "error");
      return;
    }
    try {
      const recognition = new SpeechRecognition();
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.lang = "en-US";
      recognition.onstart = () => setIsRecording(true);
      recognition.onresult = (e: any) => {
        const transcript = e.results[0][0].transcript;
        setPromptInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
        setIsRecording(false);
      };
      recognition.onerror = () => setIsRecording(false);
      recognition.onend = () => setIsRecording(false);
      recognition.start();
    } catch {
      setIsRecording(false);
    }
  };

  // File Upload Handlers
  const fileInputRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);

  const inferAttachmentMimeType = (fileName: string, rawType: string): string => {
    if (rawType && rawType !== "application/octet-stream") return rawType;
    const ext = fileName.toLowerCase().split(".").pop() || "";
    const map: Record<string, string> = {
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      webp: "image/webp",
      gif: "image/gif",
      svg: "image/svg+xml",
      mp4: "video/mp4",
      webm: "video/webm",
      mov: "video/quicktime",
      mkv: "video/x-matroska",
      avi: "video/x-msvideo",
      mp3: "audio/mpeg",
      wav: "audio/wav",
      ogg: "audio/ogg",
      m4a: "audio/mp4",
      pdf: "application/pdf",
      json: "application/json",
      csv: "text/csv",
      md: "text/markdown",
      txt: "text/plain",
      html: "text/html",
      css: "text/css",
      js: "text/javascript",
      jsx: "text/javascript",
      ts: "text/typescript",
      tsx: "text/typescript",
      py: "text/x-python",
      xml: "application/xml",
      yaml: "text/yaml",
      yml: "text/yaml",
    };
    return map[ext] || rawType || "application/octet-stream";
  };

  const isTextLikeFile = (fileName: string, mimeType: string): boolean => {
    if (
      mimeType.startsWith("text/") ||
      mimeType === "application/json" ||
      mimeType === "application/xml" ||
      mimeType === "application/javascript" ||
      mimeType === "image/svg+xml"
    ) {
      return true;
    }
    return /\.(txt|md|markdown|json|csv|tsv|xml|ya?ml|toml|ini|env|log|html?|css|scss|sass|less|jsx?|tsx?|mjs|cjs|py|kt|kts|java|dart|go|rs|rb|php|sh|sql|gradle|svg)$/i.test(
      fileName
    );
  };

  const readFileAsDataUrl = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
      reader.onerror = () => reject(reader.error || new Error(`Failed reading ${file.name}`));
      reader.readAsDataURL(file);
    });

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const picked = Array.from(files);
    e.target.value = "";
    setIsPlusMenuOpen(false);
    setIsReadingAttachments(true);

    try {
      const parsed: CodexAttachment[] = [];
      for (const f of picked) {
        if (f.size > 28 * 1024 * 1024) {
          showToast(`"${f.name}" exceeds the 28 MB upload limit.`, "error");
          continue;
        }
        const mimeType = inferAttachmentMimeType(f.name, f.type);
        const id = `${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;

        if (isTextLikeFile(f.name, mimeType)) {
          const rawText = await f.text();
          const maxTextChars = 120000;
          const textContent =
            rawText.length > maxTextChars
              ? `${rawText.slice(0, maxTextChars)}\n... [truncated after ${maxTextChars} characters]`
              : rawText;
          let dataUrl: string | undefined;
          if (mimeType === "image/svg+xml" && f.size <= 2 * 1024 * 1024) {
            dataUrl = await readFileAsDataUrl(f);
          }
          parsed.push({
            id,
            name: f.name,
            type: mimeType,
            size: f.size,
            textContent,
            ...(dataUrl ? { dataUrl } : {}),
          });
        } else {
          const dataUrl = await readFileAsDataUrl(f);
          parsed.push({
            id,
            name: f.name,
            type: mimeType,
            size: f.size,
            dataUrl,
          });
        }
      }
      if (parsed.length > 0) {
        setAttachments((prev) => [...prev, ...parsed]);
      }
    } catch (err: any) {
      showToast(err?.message || "Failed reading uploaded file(s).", "error");
    } finally {
      setIsReadingAttachments(false);
    }
  };

  // Create Project & Run Real Agent Workflow
  const handleExecutePromptRef = useRef<
    ((
      promptText: string,
      specificFramework?: CodexFramework,
      options?: { approvedPlan?: CodexExecutionPlan; modeOverride?: CodexModeType }
    ) => Promise<void>) | null
  >(null);

  const handleExecutePrompt = async (
    promptText: string,
    specificFramework?: CodexFramework,
    options?: { approvedPlan?: CodexExecutionPlan; modeOverride?: CodexModeType }
  ) => {
    const rawText = promptText.trim();
    const currentAttachments = [...attachments];
    if ((!rawText && currentAttachments.length === 0) || isGenerating || isReadingAttachments) return;
    const text =
      rawText ||
      `Inspect the attached file(s)/media (${currentAttachments.map((a) => a.name).join(", ")}) and implement the project or requested changes.`;

    const modeToRun = options?.modeOverride || selectedMode;
    setPromptInput("");
    setAttachments([]);
    setLiveActions([]);
    liveActionsRef.current = [];
    setStreamingText("");
    streamingBufferRef.current = "";
    if (streamingFlushTimerRef.current) {
      clearTimeout(streamingFlushTimerRef.current);
      streamingFlushTimerRef.current = null;
    }
    setAgentError(null);
    setPreviewRuntimeErrors([]);
    if (textareaRef.current) textareaRef.current.style.height = "auto";

    const abortController = new AbortController();
    abortControllerRef.current = abortController;
    if (minAnalysingTimerRef.current) {
      clearTimeout(minAnalysingTimerRef.current);
      minAnalysingTimerRef.current = null;
    }
    setMinAnalysingElapsed(false);
    minAnalysingTimerRef.current = setTimeout(() => {
      setMinAnalysingElapsed(true);
    }, 750);
    setAgentRunStartedAt(Date.now());
    setIsGenerating(true);
    setAgentStatus("Analysing...");

    let targetProject = activeProject;
    const activeModel = normalizeCodexModelName(settings.model);

    if (!targetProject) {
      const fw = specificFramework || settings.defaultFramework || "Auto";
      const smartTitle = rawText
        ? extractProjectNameFromPrompt(rawText)
        : currentAttachments[0]?.name
        ? currentAttachments[0].name.replace(/\.[^.]+$/, "") || "Adi Codex App"
        : "Adi Codex App";
      const newProj = createNewProject(
        smartTitle,
        fw,
        text,
        activeModel,
        effectiveUid,
        false,
        currentAttachments
      );
      setProjects((prev) => [newProj, ...prev]);
      setActiveId(newProj.id);
      targetProject = newProj;
    } else {
      const userMsg: CodexMessage = {
        id: "msg_user_" + Date.now(),
        role: "user",
        content: text,
        timestamp: Date.now(),
        attachments: currentAttachments.length > 0 ? currentAttachments : undefined,
      };
      const updatedMessages = [...(targetProject.messages || []), userMsg];
      updateProjectById(targetProject.id, { messages: updatedMessages });
      targetProject = { ...targetProject, messages: updatedMessages };
    }

    const projectId = targetProject.id;

    try {
      const agentResult = await runCodexAgent({
        prompt: text,
        project: targetProject,
        framework: targetProject.detectedFramework || targetProject.framework,
        modelName: activeModel,
        mode: modeToRun,
        approvedPlan: options?.approvedPlan,
        ownerId: targetProject.ownerId || effectiveUid,
        attachments: currentAttachments,
        callbacks: {
          onStatusChange: (status) => {
            setAgentStatus(status);
          },
          onAction: (newAction: CodexAgentAction) => {
            setLiveActions((prev) => {
              const idx = prev.findIndex((a) => a.id === newAction.id);
              const next = idx >= 0 ? [...prev.slice(0, idx), newAction, ...prev.slice(idx + 1)] : [...prev, newAction];
              liveActionsRef.current = next;
              return next;
            });
          },
          onTextChunk: (chunk, fullText) => {
            if (typeof fullText === "string") {
              streamingBufferRef.current = fullText;
            } else {
              streamingBufferRef.current += chunk;
            }
            if (!streamingFlushTimerRef.current) {
              streamingFlushTimerRef.current = setTimeout(() => {
                streamingFlushTimerRef.current = null;
                setStreamingText(streamingBufferRef.current);
              }, 75);
            }
          },
          onUpdateFiles: (newFiles, activeFile, detectedFw) => {
            updateProjectById(projectId, {
              files: newFiles,
              activeFilePath: activeFile,
              ...(detectedFw ? { detectedFramework: detectedFw, framework: detectedFw } : {}),
            });
            setSelectedFile(activeFile);
            setCodeEditorContent(newFiles[activeFile] || "");
            setPreviewRefreshKey((k) => k + 1);
          },
          onTerminalOutput: (entry) => {
            setTerminalEntries((prev) => [
              ...prev.slice(-80),
              {
                id: `agent_term_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                command: entry.command || "sandbox",
                stdout: entry.stream === "stdout" ? entry.output : "",
                stderr: entry.stream === "stderr" ? entry.output : "",
                exitCode: typeof entry.exitCode === "number" ? entry.exitCode : 0,
                durationMs: 0,
                timestamp: Date.now(),
                status: entry.exitCode === 0 ? "completed" : typeof entry.exitCode === "number" ? "failed" : "running",
              },
            ]);
          },
          onRuntimeUpdate: (runtime) => {
            updateProjectById(projectId, {
              runtimeStatus: runtime,
              detectedFramework: runtime.framework,
              framework: runtime.framework,
            });
            setPreviewRefreshKey((k) => k + 1);
          },
          onBuildUpdate: (build) => {
            updateProjectById(projectId, { lastBuild: build });
          },
          onError: (errMsg) => {
            setAgentError(errMsg);
          },
        },
        signal: abortController.signal,
      });

      setProjects((prev) =>
        prev.map((p) => {
          if (p.id !== projectId) return p;
          const shouldCreateVersion = !agentResult.requiresApproval && !agentResult.cancelled;
          const newVersion: CodexVersion | null = shouldCreateVersion
            ? {
                id: "v_" + Date.now(),
                timestamp: Date.now(),
                summary: text.slice(0, 60),
                files: { ...agentResult.files },
              }
            : null;

          // Mark previously approved plan message as approved if applicable
          const priorMsgs = (p.messages || []).map((m) =>
            options?.approvedPlan && m.plan?.id === options.approvedPlan.id
              ? { ...m, plan: { ...m.plan, approved: true } }
              : m
          );

          const assistantMsg: CodexMessage = {
            id: "msg_asst_" + Date.now(),
            role: "assistant",
            content: agentResult.summary,
            timestamp: Date.now(),
            actions: agentResult.actions,
            plan: agentResult.pendingPlan,
            durationText: agentResult.durationText,
            modelUsed: agentResult.modelUsed || activeModel,
          };

          return {
            ...p,
            name: agentResult.projectName || p.name,
            framework: agentResult.detectedFramework || p.framework,
            detectedFramework: agentResult.detectedFramework || p.detectedFramework,
            files: agentResult.files,
            activeFilePath: agentResult.activeFile,
            runtimeStatus: agentResult.runtime || p.runtimeStatus,
            lastBuild: agentResult.buildLog || p.lastBuild,
            versions: newVersion ? [newVersion, ...(p.versions || [])] : p.versions || [],
            messages: [...priorMsgs, assistantMsg],
            actions: agentResult.actions,
            updatedAt: Date.now(),
          };
        })
      );

      if (agentResult.runtime) {
        syncedProjectsThisSessionRef.current.add(projectId);
      }
      setSelectedFile(agentResult.activeFile);
      setCodeEditorContent(agentResult.files[agentResult.activeFile] || "");
      setPreviewRefreshKey((k) => k + 1);
    } catch (err: any) {
      if (err?.message !== "Agent cancelled by user") {
        const msg = err?.message || "Agent execution failed";
        setAgentError(msg);
        showToast(msg, "error");
        const snapshotActions = [...liveActionsRef.current];
        let recoveredProj: CodexProject | null = null;
        setProjects((prev) =>
          prev.map((p) => {
            if (p.id !== projectId) return p;
            const errMsgObj: CodexMessage = {
              id: "msg_err_" + Date.now(),
              role: "assistant",
              content: `Execution encountered an error: ${msg}`,
              timestamp: Date.now(),
              actions: snapshotActions.length > 0 ? snapshotActions : undefined,
            };
            recoveredProj = {
              ...p,
              messages: [...(p.messages || []), errMsgObj],
              updatedAt: Date.now(),
            };
            return recoveredProj;
          })
        );
        setTimeout(() => {
          const latest = activeProjectRef.current || recoveredProj;
          if (latest && latest.id === projectId && Object.keys(latest.files || {}).length > 0 && !latest.runtimeStatus?.previewUrl) {
            syncProjectToSandbox(latest, true);
          }
        }, 50);
      }
    } finally {
      if (minAnalysingTimerRef.current) {
        clearTimeout(minAnalysingTimerRef.current);
        minAnalysingTimerRef.current = null;
      }
      if (streamingFlushTimerRef.current) {
        clearTimeout(streamingFlushTimerRef.current);
        streamingFlushTimerRef.current = null;
      }
      streamingBufferRef.current = "";
      setMinAnalysingElapsed(false);
      setIsGenerating(false);
      setAgentRunStartedAt(null);
      setAgentStatus(null);
      setLiveActions([]);
      liveActionsRef.current = [];
      setStreamingText("");
      abortControllerRef.current = null;
    }
  };

  const handleStopGeneration = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      if (activeProject) {
        getCodexAuthHeaders(activeProject.ownerId || effectiveUid, true)
          .then((headers) =>
            apiFetch(`/api/codex/sandbox/${encodeURIComponent(activeProject.id)}/exec/stop`, {
              method: "POST",
              headers,
            })
          )
          .catch(() => {});

        const cancelledActions = liveActionsRef.current.map((a) =>
          a.status === "running" || a.status === "in_progress" || a.status === "pending"
            ? { ...a, status: "cancelled" as const, completedAt: Date.now() }
            : a
        );
        const cancelMsg: CodexMessage = {
          id: "msg_cancel_" + Date.now(),
          role: "assistant",
          content: "Agent execution stopped by user.",
          timestamp: Date.now(),
          actions: cancelledActions.length > 0 ? cancelledActions : undefined,
        };
        updateProjectById(activeProject.id, {
          messages: [...(activeProject.messages || []), cancelMsg],
        });
      }
      if (minAnalysingTimerRef.current) {
        clearTimeout(minAnalysingTimerRef.current);
        minAnalysingTimerRef.current = null;
      }
      if (streamingFlushTimerRef.current) {
        clearTimeout(streamingFlushTimerRef.current);
        streamingFlushTimerRef.current = null;
      }
      streamingBufferRef.current = "";
      setMinAnalysingElapsed(false);
      setIsGenerating(false);
      setAgentRunStartedAt(null);
      setAgentStatus(null);
      setLiveActions([]);
      liveActionsRef.current = [];
      setStreamingText("");
    }
  };

  handleExecutePromptRef.current = handleExecutePrompt;

  const handleApprovePlan = useCallback((plan: CodexExecutionPlan, mode: "default" | "advanced" | "max") => {
    setSelectedMode(mode);
    handleExecutePromptRef.current?.(
      mode === "max"
        ? `Execute the approved implementation plan in Max mode with tests & full verification:\n${plan.summary}`
        : mode === "advanced"
        ? `Execute the approved implementation plan in Advanced mode with architecture checks & verification:\n${plan.summary}`
        : `Execute the approved implementation plan:\n${plan.summary}`,
      undefined,
      { approvedPlan: plan, modeOverride: mode }
    );
  }, []);

  const handleRevisePlan = useCallback(() => {
    setPromptInput("Revise the plan: ");
    textareaRef.current?.focus();
  }, []);

  // Download project as ZIP
  const handleDownloadZip = async () => {
    if (!activeProject) return;
    const entries = Object.entries(activeProject.files || {});
    if (entries.length === 0) {
      showToast("No code files generated yet to download.", "info");
      return;
    }
    const { default: JSZip } = await import("jszip");
    const zip = new JSZip();
    for (const [fname, content] of entries) {
      zip.file(fname, content);
    }
    const blob = await zip.generateAsync({ type: "blob" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${activeProject.name.toLowerCase().replace(/\s+/g, "-")}-source.zip`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Restore earlier version & sync to sandbox
  const handleRestoreVersion = (version: CodexVersion) => {
    if (!activeProject) return;
    const firstFile = Object.keys(version.files)[0] || "index.html";
    const updatedProj: CodexProject = {
      ...activeProject,
      files: { ...version.files },
      activeFilePath: firstFile,
    };
    updateActiveProject({
      files: updatedProj.files,
      activeFilePath: firstFile,
    });
    setSelectedFile(firstFile);
    setCodeEditorContent(version.files[firstFile] || "");
    setIsSettingsOpen(false);
    syncProjectToSandbox(updatedProj, true);
  };

  const handleSuggestionClick = (prompt: string, fw: CodexFramework) => {
    handleExecutePrompt(prompt, fw);
  };

  const handleAutoFixRuntimeErrors = () => {
    const backendErrors = activeProject?.runtimeStatus?.errors || [];
    const combined = [
      ...previewRuntimeErrors.map((e, i) => `${i + 1}. [${e.type}] ${e.message}${e.stack ? `\n${e.stack}` : ""}`),
      ...backendErrors.map((msg, i) => `Server/Build Error ${i + 1}: ${msg}`),
    ];
    if (combined.length === 0) return;
    setWorkspaceTab("chat");
    setIsPreviewFullscreen(false);
    handleExecutePrompt(
      `The live runtime/preview reported errors. Inspect the project files, fix the root cause, verify lint/typecheck/build, and restart the runtime server:\n\n${combined.join("\n\n")}`
    );
  };

  const handleRestartRuntime = useCallback(async () => {
    if (!activeProject || isSyncingSandbox) return;
    setIsSyncingSandbox(true);
    setPreviewRuntimeErrors([]);
    try {
      const restartHeaders = await getCodexAuthHeaders(activeProject.ownerId || effectiveUid, true);
      const res = await apiFetch(`/api/codex/sandbox/${encodeURIComponent(activeProject.id)}/runtime/restart`, {
        method: "POST",
        headers: restartHeaders,
        body: JSON.stringify({
          files: activeProject.files,
          projectName: activeProject.name,
          framework: activeProject.detectedFramework || activeProject.framework,
          secrets: activeProject.secrets || {},
          isPublic: Boolean(activeProject.isPublic),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || `Restart failed (${res.status})`);
      if (data.runtime) {
        updateProjectById(activeProject.id, {
          detectedFramework: data.framework || activeProject.framework,
          runtimeStatus: data.runtime,
        });
        if (Array.isArray(data.runtime.consoleEntries)) {
          setPreviewConsoleEntries(data.runtime.consoleEntries);
        }
        setPreviewRefreshKey((k) => k + 1);
        showToast(data.runtime.statusText || "Runtime restarted", data.runtime.phase === "ready" ? "success" : "error");
      }
    } catch (err: any) {
      showToast(err?.message || "Failed to restart runtime", "error");
    } finally {
      setIsSyncingSandbox(false);
    }
  }, [activeProject, isSyncingSandbox, effectiveUid, updateProjectById, showToast]);

  const handleSwitchFramework = useCallback(
    async (nextFramework: CodexFramework) => {
      if (!activeProject || isSwitchingFramework) return;
      setIsSwitchingFramework(true);
      setPreviewRuntimeErrors([]);
      try {
        const fwHeaders = await getCodexAuthHeaders(activeProject.ownerId || effectiveUid, true);
        const res = await apiFetch(`/api/codex/sandbox/${encodeURIComponent(activeProject.id)}/runtime/framework`, {
          method: "POST",
          headers: fwHeaders,
          body: JSON.stringify({
            framework: nextFramework,
            files: activeProject.files,
            projectName: activeProject.name,
            secrets: activeProject.secrets || {},
            isPublic: Boolean(activeProject.isPublic),
            restart: true,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error || `Switch failed (${res.status})`);
        updateProjectById(activeProject.id, {
          framework: nextFramework,
          detectedFramework: nextFramework,
          ...(data.runtime ? { runtimeStatus: data.runtime } : {}),
        });
        setPreviewRefreshKey((k) => k + 1);
        showToast(`Switched runtime adapter to ${nextFramework}`, "success");
      } catch (err: any) {
        showToast(err?.message || `Failed to switch to ${nextFramework}`, "error");
      } finally {
        setIsSwitchingFramework(false);
      }
    },
    [activeProject, isSwitchingFramework, effectiveUid, updateProjectById, showToast]
  );

  const handleSendXrCommand = useCallback((action: "reset-camera" | "toggle-grid" | "toggle-pause" | "check-webxr") => {
    try {
      previewIframeRef.current?.contentWindow?.postMessage({ source: "adi-codex-xr-cmd", action }, "*");
      if (action === "toggle-pause") setXrPaused((v) => !v);
      if (action === "toggle-grid") setXrGridVisible((v) => !v);
    } catch {}
  }, []);

  const mutedText = isDarkMode ? "text-slate-400" : "text-slate-600";
  const effectiveFramework = activeProject?.detectedFramework || activeProject?.framework || "React";
  const runtimePhase: CodexRuntimePhase = useMemo(() => {
    if (isSyncingSandbox) return "starting";
    if (activeProject?.runtimeStatus?.phase) return activeProject.runtimeStatus.phase;
    const s = activeProject?.runtimeStatus?.state;
    if (s === "running") return "ready";
    if (s === "starting") return "starting";
    if (s === "error") return "build_failed";
    return "stopped";
  }, [isSyncingSandbox, activeProject?.runtimeStatus]);
  const runtimeStatusLabel = useMemo(() => {
    if (isSyncingSandbox) return "Starting runtime...";
    if (activeProject?.runtimeStatus?.statusText) return activeProject.runtimeStatus.statusText;
    switch (runtimePhase) {
      case "detecting":
        return "Detecting framework...";
      case "installing":
        return "Installing dependencies...";
      case "starting":
        return "Starting runtime...";
      case "compiling":
        return "Compiling...";
      case "ready":
        return "Preview ready.";
      case "build_failed":
        return "Build failed.";
      case "unavailable":
        return "Runtime unavailable.";
      default:
        return "Stopped";
    }
  }, [isSyncingSandbox, activeProject?.runtimeStatus?.statusText, runtimePhase]);

  return (
    <div
      className={`fixed inset-0 z-50 flex flex-col overflow-hidden font-sans select-none transition-colors duration-300 ${
        isDarkMode ? "bg-[#080B16] text-white" : "bg-white text-slate-900"
      }`}
    >
      {/* Hidden File Pickers */}
      <input
        type="file"
        ref={fileInputRef}
        className="hidden"
        multiple
        onChange={handleFileUpload}
      />
      <input
        type="file"
        ref={photoInputRef}
        accept="image/*,video/*"
        className="hidden"
        multiple
        onChange={handleFileUpload}
      />

      {/* Non-blocking Notification Toast */}
      <AnimatePresence>
        {toastMsg && (
          <motion.div
            initial={{ opacity: 0, y: -16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -16 }}
            className={`fixed top-16 left-1/2 -translate-x-1/2 z-[70] px-4 py-2 rounded-full text-xs font-semibold shadow-2xl border flex items-center gap-2 ${
              toastMsg.tone === "error"
                ? "bg-red-950/95 border-red-500/40 text-red-100"
                : toastMsg.tone === "success"
                ? "bg-emerald-950/95 border-emerald-500/40 text-emerald-100"
                : "bg-slate-900/95 border-slate-700 text-white"
            }`}
          >
            {toastMsg.tone === "error" ? (
              <AlertCircle className="w-3.5 h-3.5 text-red-400" />
            ) : (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            )}
            <span>{toastMsg.text}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Inline GitHub Import Modal */}
      {isGithubModalOpen && (
        <div className="fixed inset-0 z-[65] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div
            className={`w-full max-w-md rounded-2xl border p-5 shadow-2xl space-y-4 ${
              isDarkMode
                ? "bg-[#0d1224] border-slate-800 text-white"
                : "bg-white border-slate-200 text-slate-900"
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-sm">
                <Github className="w-4 h-4 text-amber-500" />
                <span>Import from GitHub</span>
              </div>
              <button
                onClick={() => setIsGithubModalOpen(false)}
                className={`p-1 rounded-lg ${mutedText}`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className={`text-xs ${mutedText}`}>
              Enter a public repository (e.g. <code className="font-mono">owner/repo</code> or full URL) for the agent to scaffold into your sandbox.
            </p>
            <input
              type="text"
              value={githubRepoInput}
              onChange={(e) => setGithubRepoInput(e.target.value)}
              placeholder="owner/repository"
              autoFocus
              className={`w-full px-3.5 py-2 text-xs rounded-xl border font-mono ${
                isDarkMode
                  ? "bg-slate-950 border-slate-800 text-white"
                  : "bg-slate-50 border-slate-300 text-slate-900"
              }`}
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setIsGithubModalOpen(false)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold ${mutedText}`}
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  const repo = githubRepoInput.trim();
                  if (!repo) return;
                  setIsGithubModalOpen(false);
                  setGithubRepoInput("");
                  handleExecutePrompt(`Import and scaffold GitHub repository into a runnable sandbox workspace: ${repo}`);
                }}
                disabled={!githubRepoInput.trim()}
                className="px-4 py-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-pink-600 text-white text-xs font-bold disabled:opacity-40"
              >
                Import &amp; Build
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Inline Drive Picker Info Modal */}
      {isDriveModalOpen && (
        <div className="fixed inset-0 z-[65] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div
            className={`w-full max-w-md rounded-2xl border p-5 shadow-2xl space-y-4 ${
              isDarkMode
                ? "bg-[#0d1224] border-slate-800 text-white"
                : "bg-white border-slate-200 text-slate-900"
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-sm">
                <HardDrive className="w-4 h-4 text-emerald-500" />
                <span>Drive &amp; Local Files</span>
              </div>
              <button onClick={() => setIsDriveModalOpen(false)} className={`p-1 rounded-lg ${mutedText}`}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className={`text-xs leading-relaxed ${mutedText}`}>
              Select exported source files or design assets from your device or synced Drive folder to attach to your Codex prompt.
            </p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setIsDriveModalOpen(false)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold ${mutedText}`}
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  setIsDriveModalOpen(false);
                  fileInputRef.current?.click();
                }}
                className="px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
              >
                Choose Files
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TOP COMPACT HEADER */}
      <header
        className={`h-14 sm:h-16 flex items-center justify-between px-3 sm:px-6 border-b shrink-0 z-30 transition-colors ${
          isDarkMode
            ? "border-slate-800/80 bg-[#080B16]"
            : "border-slate-200/80 bg-white"
        }`}
      >
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          {(!activeProject || workspaceTab === "chat") && (
            <button
              onClick={() => setIsSidebarOpen(true)}
              className={`p-2 rounded-xl transition-colors ${
                isDarkMode
                  ? "hover:bg-slate-800 text-slate-300 hover:text-white"
                  : "hover:bg-slate-100 text-slate-700 hover:text-slate-900"
              }`}
              title="Open Menu"
              aria-label="Open Navigation Drawer"
            >
              <Menu className="w-5 h-5 sm:w-6 sm:h-6" />
            </button>
          )}

          <div
            onClick={() => setActiveId(null)}
            className="flex items-center gap-2 cursor-pointer group min-w-0"
          >
            <div className="w-7 h-7 sm:w-8 sm:h-8 flex items-center justify-center shrink-0 drop-shadow-sm group-hover:scale-105 transition-transform">
              <img src="/Codex.svg" className="w-full h-full object-contain" alt="Adi Codex" />
            </div>

            <div className="flex flex-col min-w-0">
              <span className="font-extrabold text-base sm:text-xl tracking-tight bg-gradient-to-r from-blue-600 via-purple-600 to-pink-500 bg-clip-text text-transparent truncate">
                {activeProject ? activeProject.name : "Adi Codex"}
              </span>
              {activeProject && (
                <div className={`text-[10px] font-semibold tracking-wider flex items-center gap-1.5 -mt-0.5 ${mutedText}`}>
                  {runtimePhase === "ready" ? (
                    <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
                  ) : runtimePhase === "build_failed" || runtimePhase === "unavailable" ? (
                    <AlertCircle className="w-3 h-3 text-red-400 shrink-0" />
                  ) : runtimePhase === "stopped" ? (
                    <Square className="w-2.5 h-2.5 text-slate-400 shrink-0" />
                  ) : (
                    <Loader2 className="w-3 h-3 text-amber-400 animate-spin shrink-0" />
                  )}
                  <select
                    value={effectiveFramework}
                    disabled={isSwitchingFramework || isGenerating}
                    onChange={(e) => handleSwitchFramework(e.target.value as CodexFramework)}
                    aria-label="Runtime Framework Selector"
                    className={`bg-transparent uppercase font-semibold tracking-wider focus:outline-none cursor-pointer rounded px-1 py-0.5 transition-colors ${
                      isDarkMode ? "hover:bg-slate-800 text-slate-300" : "hover:bg-slate-200/70 text-slate-700"
                    }`}
                  >
                    <option value="Auto" className="bg-slate-900 text-white">Auto</option>
                    <option value="HTML" className="bg-slate-900 text-white">HTML</option>
                    <option value="React" className="bg-slate-900 text-white">React</option>
                    <option value="Next.js" className="bg-slate-900 text-white">Next.js</option>
                    <option value="Vue" className="bg-slate-900 text-white">Vue</option>
                    <option value="Angular" className="bg-slate-900 text-white">Angular</option>
                    <option value="TypeScript" className="bg-slate-900 text-white">TypeScript</option>
                    <option value="Node.js" className="bg-slate-900 text-white">Node.js</option>
                    <option value="XR Blocks" className="bg-slate-900 text-white">XR Blocks</option>
                    <option value="Android" className="bg-slate-900 text-white">Android</option>
                    <option value="Flutter" className="bg-slate-900 text-white">Flutter</option>
                    <option value="Python" className="bg-slate-900 text-white">Python</option>
                  </select>
                  <span className="font-mono opacity-80 hidden sm:inline truncate max-w-[180px]">
                    • {runtimeStatusLabel}
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-2">
          {activeProject && (
            <button
              onClick={() => setIsTerminalOpen((v) => !v)}
              className={`p-2 rounded-xl transition-colors flex items-center gap-1.5 text-xs font-semibold ${
                isTerminalOpen
                  ? "bg-purple-600 text-white"
                  : isDarkMode
                  ? "bg-slate-800/80 hover:bg-slate-700 text-slate-300"
                  : "bg-slate-100 hover:bg-slate-200 text-slate-700"
              }`}
              title="Toggle Terminal & Server Logs"
            >
              <Terminal className="w-4 h-4" />
              <span className="hidden md:inline">Console</span>
            </button>
          )}

          {(!activeProject || workspaceTab === "chat") && (
            <>
              {activeProject && (
                <button
                  onClick={handleDownloadZip}
                  className={`p-2 rounded-xl transition-colors hidden sm:flex items-center gap-1.5 text-xs font-semibold ${
                    isDarkMode
                      ? "bg-slate-800/80 hover:bg-slate-700 text-slate-300"
                      : "bg-slate-100 hover:bg-slate-200 text-slate-700"
                  }`}
                  title="Download Source ZIP"
                >
                  <Download className="w-4 h-4" />
                  <span>Export</span>
                </button>
              )}

              <button
                onClick={() => setIsSettingsOpen(true)}
                className={`p-2 rounded-xl transition-colors ${
                  isDarkMode
                    ? "hover:bg-slate-800 text-slate-300 hover:text-white"
                    : "hover:bg-slate-100 text-slate-700 hover:text-slate-900"
                }`}
                title="Settings"
                aria-label="Settings"
              >
                <SettingsIcon className="w-5 h-5" />
              </button>

              <button
                onClick={() => setAuxScreenType("dashboard")}
                className={`w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center font-bold text-xs shadow-md border ${
                  isDarkMode
                    ? "bg-gradient-to-tr from-purple-600 to-pink-600 border-purple-500/30 text-white"
                    : "bg-gradient-to-tr from-blue-500 to-purple-600 border-blue-400/30 text-white"
                }`}
                title="Profile & Dashboard"
              >
                {user?.displayName ? (
                  user.displayName.slice(0, 2).toUpperCase()
                ) : (
                  <UserIcon className="w-4 h-4" />
                )}
              </button>
            </>
          )}
        </div>
      </header>

      {/* MAIN BODY */}
      <div className="flex-1 flex flex-col relative overflow-hidden min-h-0">
        {currentView === "welcome" ? (
          <div className="flex-1 overflow-y-auto px-4 py-6 sm:py-10 flex flex-col items-center justify-start min-h-full">
            <div className="w-full max-w-xl flex flex-col items-center">
              <div className="relative mb-4 flex items-center justify-center">
                <div
                  className="absolute w-36 h-36 sm:w-48 sm:h-48 rounded-full pointer-events-none"
                  style={{
                    background:
                      "radial-gradient(circle, rgba(147, 51, 234, 0.28) 0%, rgba(236, 72, 153, 0.16) 44%, rgba(8, 11, 22, 0) 72%)",
                  }}
                />
                <div className="relative z-10 w-24 h-24 sm:w-32 sm:h-32 flex items-center justify-center">
                  <img
                    src="/Codex.svg"
                    className="w-full h-full object-contain pointer-events-none"
                    alt="Adi Codex Logo"
                  />
                </div>
              </div>

              <div className="text-center mb-4">
                <div
                  className={`font-extrabold text-2xl sm:text-3xl tracking-tight ${
                    isDarkMode ? "text-white" : "text-slate-900"
                  }`}
                >
                  Adi Codex
                </div>
                <div className={`text-xs sm:text-sm font-medium tracking-wide mt-0.5 ${mutedText}`}>
                  by Adi Studios
                </div>
              </div>

              <div className="text-center mb-8 sm:mb-10">
                <h1 className="text-3xl sm:text-5xl font-black tracking-tight leading-[1.15]">
                  <span className="bg-gradient-to-r from-blue-600 via-purple-600 to-pink-500 bg-clip-text text-transparent">
                    Turn your Ideas
                  </span>
                  <br />
                  <span className="bg-gradient-to-r from-blue-600 via-indigo-600 to-pink-500 bg-clip-text text-transparent">
                    with Adi Codex
                  </span>
                  <span className="text-amber-400 drop-shadow-[0_0_8px_rgba(251,191,36,0.5)]">!</span>
                </h1>
              </div>

              {/* PROMPT INPUT COMPOSER */}
              <div className="w-full mb-8">
                <div className="codex-animated-border-wrapper">
                  <div
                    className={`rounded-[1.4rem] p-3 sm:p-4 transition-colors flex flex-col justify-between min-h-[140px] sm:min-h-[160px] ${
                      isDarkMode ? "bg-[#0b0f1f]" : "bg-white"
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <div className="pt-1 text-purple-500 shrink-0">
                        <Sparkles className="w-5 h-5 drop-shadow-[0_0_6px_rgba(168,85,247,0.4)]" />
                      </div>
                      <textarea
                        ref={textareaRef}
                        rows={2}
                        value={promptInput}
                        onChange={(e) => setPromptInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault();
                            handleExecutePrompt(promptInput);
                          }
                        }}
                        placeholder="Type and ask Adi Codex..."
                        className={`w-full bg-transparent border-0 resize-none text-sm sm:text-base leading-relaxed focus:outline-none placeholder-slate-400 ${
                          isDarkMode ? "text-white" : "text-slate-900"
                        }`}
                      />
                    </div>

                    {attachments.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 my-2 px-1">
                        {attachments.map((att) => {
                          const isImg = att.type?.startsWith("image/");
                          const isVid = att.type?.startsWith("video/");
                          return (
                            <div
                              key={att.id}
                              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-medium border ${
                                isDarkMode
                                  ? "bg-slate-900 border-slate-800 text-slate-300"
                                  : "bg-slate-100 border-slate-200 text-slate-700"
                              }`}
                            >
                              {isImg && att.dataUrl ? (
                                <img
                                  src={att.dataUrl}
                                  alt={att.name}
                                  className="w-5 h-5 rounded object-cover shrink-0"
                                />
                              ) : isVid ? (
                                <Video className="w-3.5 h-3.5 text-purple-500 shrink-0" />
                              ) : (
                                <FileText className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                              )}
                              <span className="max-w-[130px] truncate">{att.name}</span>
                              <button
                                onClick={() => setAttachments((prev) => prev.filter((a) => a.id !== att.id))}
                                className="text-slate-400 hover:text-red-500 ml-0.5"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div className="flex items-center justify-between pt-2 border-t border-slate-500/10 mt-2">
                      <div className="flex items-center gap-2 relative">
                        <button
                          onClick={() => setIsPlusMenuOpen(!isPlusMenuOpen)}
                          className={`w-9 h-9 rounded-full flex items-center justify-center transition-all ${
                            isDarkMode
                              ? "bg-slate-800/80 hover:bg-slate-700 text-slate-300"
                              : "bg-slate-100 hover:bg-slate-200 text-slate-700"
                          }`}
                          title="Add Attachments"
                        >
                          <Plus className="w-5 h-5" />
                        </button>

                        <AnimatePresence>
                          {isPlusMenuOpen && (
                            <motion.div
                              initial={{ opacity: 0, y: 10, scale: 0.95 }}
                              animate={{ opacity: 1, y: 0, scale: 1 }}
                              exit={{ opacity: 0, y: 10, scale: 0.95 }}
                              className={`absolute left-0 bottom-full mb-2 w-56 rounded-2xl shadow-2xl border p-1.5 z-40 ${
                                isDarkMode
                                  ? "bg-[#0d1224] border-slate-800 text-slate-200"
                                  : "bg-white border-slate-200 text-slate-800"
                              }`}
                            >
                              <button
                                onClick={() => {
                                  setIsPlusMenuOpen(false);
                                  photoInputRef.current?.click();
                                }}
                                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-xl hover:bg-slate-500/10 transition-colors"
                              >
                                <Camera className="w-4 h-4 text-blue-500" />
                                <span>Camera</span>
                              </button>
                              <button
                                onClick={() => {
                                  setIsPlusMenuOpen(false);
                                  photoInputRef.current?.click();
                                }}
                                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-xl hover:bg-slate-500/10 transition-colors"
                              >
                                <ImageIcon className="w-4 h-4 text-purple-500" />
                                <span>Photos &amp; Videos</span>
                              </button>
                              <button
                                onClick={() => {
                                  setIsPlusMenuOpen(false);
                                  setIsDriveModalOpen(true);
                                }}
                                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-xl hover:bg-slate-500/10 transition-colors"
                              >
                                <HardDrive className="w-4 h-4 text-emerald-500" />
                                <span>Drive</span>
                              </button>
                              <button
                                onClick={() => {
                                  setIsPlusMenuOpen(false);
                                  fileInputRef.current?.click();
                                }}
                                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-xl hover:bg-slate-500/10 transition-colors"
                              >
                                <FileCode className="w-4 h-4 text-pink-500" />
                                <span>Upload from files</span>
                              </button>
                              <button
                                onClick={() => {
                                  setIsPlusMenuOpen(false);
                                  setIsGithubModalOpen(true);
                                }}
                                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-xl hover:bg-slate-500/10 transition-colors"
                              >
                                <Github className="w-4 h-4 text-amber-500" />
                                <span>Import from GitHub</span>
                              </button>
                            </motion.div>
                          )}
                        </AnimatePresence>

                        <div className="relative">
                          <button
                            onClick={() => setIsModeDropdownOpen(!isModeDropdownOpen)}
                            className={`h-9 px-3 rounded-full flex items-center gap-1.5 text-xs font-bold border transition-all ${
                              isDarkMode
                                ? "bg-slate-800/80 border-slate-700/60 text-slate-300 hover:text-white"
                                : "bg-slate-100 border-slate-200 text-slate-700 hover:text-slate-900"
                            }`}
                          >
                            <span className="capitalize">{selectedMode}</span>
                            <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                          </button>

                          <AnimatePresence>
                            {isModeDropdownOpen && (
                              <motion.div
                                initial={{ opacity: 0, y: 10, scale: 0.95 }}
                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                exit={{ opacity: 0, y: 10, scale: 0.95 }}
                                className={`absolute left-0 bottom-full mb-2 w-64 rounded-2xl shadow-2xl border p-2 z-40 ${
                                  isDarkMode
                                    ? "bg-[#0d1224] border-slate-800 text-slate-200"
                                    : "bg-white border-slate-200 text-slate-800"
                                }`}
                              >
                                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-2 py-1">
                                  Agent Mode
                                </div>
                                {(["plan", "default", "advanced", "max"] as CodexModeType[]).map((m) => (
                                  <button
                                    key={m}
                                    onClick={() => {
                                      setSelectedMode(m);
                                      setIsModeDropdownOpen(false);
                                    }}
                                    className={`w-full text-left p-2 rounded-xl text-xs transition-colors mb-1 ${
                                      selectedMode === m
                                        ? "bg-purple-500/15 text-purple-500 font-bold"
                                        : isDarkMode
                                        ? "hover:bg-slate-500/10 text-slate-300 font-medium"
                                        : "hover:bg-slate-100 text-slate-700 font-medium"
                                    }`}
                                  >
                                    <div className="capitalize font-bold text-sm">{m}</div>
                                    <div className={`text-[11px] font-normal ${mutedText}`}>
                                      {m === "plan" && "Read-only codebase analysis & structured plan approval before edits."}
                                      {m === "default" && "Balanced autonomous tool calls, typecheck/build & preview."}
                                      {m === "advanced" && "Multi-file refactoring, git diagnostics, lint & thorough verification."}
                                      {m === "max" && "Deep indexing, tests, lint/typecheck/build & up to 4 auto-repairs."}
                                    </div>
                                  </button>
                                ))}
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>

                        <div className="relative">
                          <button
                            onClick={() => {
                              setIsFrameworkDropdownOpen(!isFrameworkDropdownOpen);
                              setIsModeDropdownOpen(false);
                            }}
                            className={`h-9 px-3 rounded-full flex items-center gap-1.5 text-xs font-bold border transition-all ${
                              isDarkMode
                                ? "bg-slate-800/80 border-slate-700/60 text-slate-300 hover:text-white"
                                : "bg-slate-100 border-slate-200 text-slate-700 hover:text-slate-900"
                            }`}
                            title="Select code framework (Auto chooses the best framework automatically)"
                          >
                            <Layers className="w-3.5 h-3.5 text-blue-400" />
                            <span>{settings.defaultFramework || "Auto"}</span>
                            <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                          </button>

                          <AnimatePresence>
                            {isFrameworkDropdownOpen && (
                              <motion.div
                                initial={{ opacity: 0, y: 10, scale: 0.95 }}
                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                exit={{ opacity: 0, y: 10, scale: 0.95 }}
                                className={`absolute left-0 bottom-full mb-2 w-60 max-h-72 overflow-y-auto rounded-2xl shadow-2xl border p-2 z-40 ${
                                  isDarkMode
                                    ? "bg-[#0d1224] border-slate-800 text-slate-200"
                                    : "bg-white border-slate-200 text-slate-800"
                                }`}
                              >
                                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-2 py-1">
                                  Framework
                                </div>
                                {(
                                  [
                                    "Auto",
                                    "HTML",
                                    "React",
                                    "Next.js",
                                    "Vue",
                                    "Angular",
                                    "TypeScript",
                                    "Node.js",
                                    "XR Blocks",
                                    "Android",
                                    "Flutter",
                                    "Python",
                                  ] as CodexFramework[]
                                ).map((fw) => (
                                  <button
                                    key={fw}
                                    onClick={() => {
                                      const updated = { ...settings, defaultFramework: fw };
                                      setSettings(updated);
                                      saveCodexSettings(updated, user?.uid);
                                      setIsFrameworkDropdownOpen(false);
                                    }}
                                    className={`w-full text-left px-2.5 py-2 rounded-xl text-xs transition-colors mb-0.5 flex items-center justify-between ${
                                      settings.defaultFramework === fw
                                        ? "bg-blue-500/15 text-blue-400 font-bold"
                                        : isDarkMode
                                        ? "hover:bg-slate-500/10 text-slate-300 font-medium"
                                        : "hover:bg-slate-100 text-slate-700 font-medium"
                                    }`}
                                  >
                                    <span>{fw === "Auto" ? "Auto (Best Match)" : fw}</span>
                                    {settings.defaultFramework === fw && <Check className="w-3.5 h-3.5" />}
                                  </button>
                                ))}
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          onClick={handleToggleMic}
                          className={`w-9 h-9 rounded-full flex items-center justify-center transition-all ${
                            isRecording
                              ? "bg-red-500 text-white animate-pulse"
                              : isDarkMode
                              ? "bg-slate-800/80 hover:bg-slate-700 text-slate-300"
                              : "bg-slate-100 hover:bg-slate-200 text-slate-700"
                          }`}
                          title={isRecording ? "Listening..." : "Voice input"}
                        >
                          <Mic className="w-4 h-4" />
                        </button>

                        {isGenerating ? (
                          <button
                            onClick={handleStopGeneration}
                            className="w-10 h-10 rounded-full bg-red-600 hover:bg-red-500 text-white flex items-center justify-center shadow-lg transition-transform active:scale-95"
                            title="Stop generation"
                          >
                            <Square className="w-4 h-4 fill-white" />
                          </button>
                        ) : (
                          <button
                            onClick={() => handleExecutePrompt(promptInput)}
                            disabled={(!promptInput.trim() && attachments.length === 0) || isReadingAttachments}
                            className="w-10 h-10 rounded-full bg-gradient-to-tr from-blue-600 via-purple-600 to-pink-500 hover:opacity-95 disabled:opacity-40 text-white flex items-center justify-center shadow-lg shadow-purple-500/25 transition-transform active:scale-95"
                            title="Send prompt"
                          >
                            <Send className="w-4 h-4 ml-0.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* FOUR SUGGESTION CARDS */}
              <div className="w-full grid grid-cols-2 gap-3 sm:gap-4">
                <button
                  onClick={() =>
                    handleSuggestionClick(
                      "Create a modern Android Jetpack Compose application with Material 3 interactive cards and clean architecture.",
                      "Android"
                    )
                  }
                  className={`p-3.5 sm:p-4 rounded-2xl border text-left transition-all group flex flex-col justify-between ${
                    isDarkMode
                      ? "bg-emerald-950/20 border-emerald-900/30 hover:border-emerald-700/60 hover:bg-emerald-950/30"
                      : "bg-emerald-50/70 border-emerald-100 hover:border-emerald-300 hover:bg-emerald-50"
                  }`}
                >
                  <div className="flex items-start justify-between mb-3">
                    <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-500 flex items-center justify-center shadow-sm">
                      <Smartphone className="w-5 h-5" />
                    </div>
                    <ArrowRight className="w-4 h-4 text-emerald-500 group-hover:translate-x-0.5 transition-transform" />
                  </div>
                  <div>
                    <h3 className={`font-bold text-sm mb-1 ${isDarkMode ? "text-white" : "text-slate-900"}`}>
                      Build an Android App
                    </h3>
                    <p className={`text-xs leading-snug ${mutedText}`}>
                      Turn your ideas into Android apps.
                    </p>
                  </div>
                </button>

                <button
                  onClick={() =>
                    handleSuggestionClick(
                      "Design and build an interactive 2D arcade game with canvas physics, score tracking, and controls.",
                      "HTML"
                    )
                  }
                  className={`p-3.5 sm:p-4 rounded-2xl border text-left transition-all group flex flex-col justify-between ${
                    isDarkMode
                      ? "bg-purple-950/20 border-purple-900/30 hover:border-purple-700/60 hover:bg-purple-950/30"
                      : "bg-purple-50/70 border-purple-100 hover:border-purple-300 hover:bg-purple-50"
                  }`}
                >
                  <div className="flex items-start justify-between mb-3">
                    <div className="w-10 h-10 rounded-xl bg-purple-500/20 text-purple-500 flex items-center justify-center shadow-sm">
                      <Gamepad2 className="w-5 h-5" />
                    </div>
                    <ArrowRight className="w-4 h-4 text-purple-500 group-hover:translate-x-0.5 transition-transform" />
                  </div>
                  <div>
                    <h3 className={`font-bold text-sm mb-1 ${isDarkMode ? "text-white" : "text-slate-900"}`}>
                      Create a Game
                    </h3>
                    <p className={`text-xs leading-snug ${mutedText}`}>
                      Design and build interactive games.
                    </p>
                  </div>
                </button>

                <button
                  onClick={() =>
                    handleSuggestionClick(
                      "Create an interactive XR Blocks spatial 3D WebXR scene with Three.js lighting and orbiting geometry.",
                      "XR Blocks"
                    )
                  }
                  className={`p-3.5 sm:p-4 rounded-2xl border text-left transition-all group flex flex-col justify-between ${
                    isDarkMode
                      ? "bg-cyan-950/20 border-cyan-900/30 hover:border-cyan-700/60 hover:bg-cyan-950/30"
                      : "bg-cyan-50/70 border-cyan-100 hover:border-cyan-300 hover:bg-cyan-50"
                  }`}
                >
                  <div className="flex items-start justify-between mb-3">
                    <div className="w-10 h-10 rounded-xl bg-cyan-500/20 text-cyan-500 flex items-center justify-center shadow-sm">
                      <Box className="w-5 h-5" />
                    </div>
                    <ArrowRight className="w-4 h-4 text-cyan-500 group-hover:translate-x-0.5 transition-transform" />
                  </div>
                  <div>
                    <h3 className={`font-bold text-sm mb-1 ${isDarkMode ? "text-white" : "text-slate-900"}`}>
                      XR Blocks 3D Scenes
                    </h3>
                    <p className={`text-xs leading-snug ${mutedText}`}>
                      Create spatial 3D &amp; WebXR experiences.
                    </p>
                  </div>
                </button>

                <button
                  onClick={() =>
                    handleSuggestionClick(
                      "Build an interactive bioscience genomics visualization workspace in React with DNA sequence viewer and analysis.",
                      "React"
                    )
                  }
                  className={`p-3.5 sm:p-4 rounded-2xl border text-left transition-all group flex flex-col justify-between ${
                    isDarkMode
                      ? "bg-pink-950/20 border-pink-900/30 hover:border-pink-700/60 hover:bg-pink-950/30"
                      : "bg-pink-50/70 border-pink-100 hover:border-pink-300 hover:bg-pink-50"
                  }`}
                >
                  <div className="flex items-start justify-between mb-3">
                    <div className="w-10 h-10 rounded-xl bg-pink-500/20 text-pink-500 flex items-center justify-center shadow-sm">
                      <Dna className="w-5 h-5" />
                    </div>
                    <ArrowRight className="w-4 h-4 text-pink-500 group-hover:translate-x-0.5 transition-transform" />
                  </div>
                  <div>
                    <h3 className={`font-bold text-sm mb-1 ${isDarkMode ? "text-white" : "text-slate-900"}`}>
                      Add Bioscience Skills
                    </h3>
                    <p className={`text-xs leading-snug ${mutedText}`}>
                      Explore biology, research and more.
                    </p>
                  </div>
                </button>
              </div>
            </div>
          </div>
        ) : (
          /* PROJECT WORKSPACE */
          <div className="flex-1 flex flex-col min-h-0 relative">
            <div className="flex-1 overflow-hidden relative min-h-0">
              {/* TAB 1: CHAT & LIVE AGENT ACTIVITY */}
              {workspaceTab === "chat" && (
                <div className="h-full overflow-y-auto px-4 sm:px-6 md:px-10 py-5 space-y-6 w-full max-w-5xl xl:max-w-6xl mx-auto">
                  <CodexChatMessages
                    messages={activeProject.messages || []}
                    defaultModel={settings.model}
                    isDarkMode={isDarkMode}
                    isGenerating={isGenerating}
                    mutedText={mutedText}
                    onApprovePlan={handleApprovePlan}
                    onRevisePlan={handleRevisePlan}
                  />

                  {isGenerating && (
                    <div className="w-full min-w-0 flex flex-col gap-3">
                      <div className="flex items-center gap-3 w-full">
                        <div className="w-8 h-8 md:w-9 md:h-9 shrink-0 flex items-center justify-center relative select-none">
                          <img
                            src="/Codex.svg"
                            alt="Codex"
                            className="w-full h-full object-contain adi-gpu-spark-spin drop-shadow-sm pointer-events-none select-none"
                          />
                        </div>

                        <div className="flex items-center min-w-0">
                          <AnimatePresence mode="wait">
                            <motion.span
                              key={displayedAgentStatus || "Analysing..."}
                              initial={{ opacity: 0.4, x: -3 }}
                              animate={{ opacity: 1, x: 0 }}
                              exit={{ opacity: 0, x: 3 }}
                              transition={{ duration: 0.18, ease: "easeOut" }}
                              className={`text-sm font-semibold italic tracking-tight select-none truncate ${
                                isDarkMode ? "adi-status-shimmer-dark" : "adi-status-shimmer-light"
                              }`}
                            >
                              {displayedAgentStatus || "Analysing..."}
                            </motion.span>
                          </AnimatePresence>
                        </div>
                      </div>

                      {liveActions.length > 0 && (
                        <CodexActionHistory
                          actions={liveActions}
                          modelName={settings.model}
                          isRunning={true}
                          startedAt={agentRunStartedAt}
                          isDarkMode={isDarkMode}
                        />
                      )}

                      {streamingText && (
                        <div className="w-full min-w-0">
                          <CodexMarkdown text={streamingText} isDarkMode={isDarkMode} />
                        </div>
                      )}
                    </div>
                  )}

                  {agentError && !isGenerating && (
                    <div className="p-3 rounded-2xl border border-red-500/30 bg-red-500/10 text-red-400 text-xs flex items-center justify-between gap-2">
                      <span className="truncate">{agentError}</span>
                      <button
                        onClick={() => setAgentError(null)}
                        className="text-red-300 hover:text-white shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 2: CODE EDITOR & VIRTUAL FILESYSTEM EXPLORER */}
              {workspaceTab === "code" && (
                <div className="h-full w-full flex flex-col md:flex-row overflow-hidden bg-[#070a14] select-text">
                  {/* LEFT PANE: VIRTUAL FILESYSTEM DIRECTORY TREE */}
                  <div className="w-full md:w-[36%] lg:w-[32%] h-1/2 md:h-full flex flex-col border-b md:border-b-0 md:border-r border-slate-800/90 bg-[#090d1c]/95 min-w-0">
                    <div className="h-12 px-3 sm:px-4 border-b border-slate-800 flex items-center justify-between text-xs bg-slate-900/70 shrink-0 gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <FolderOpen className="w-4 h-4 text-purple-400 shrink-0" />
                        <span className="font-semibold text-slate-200 truncate">Explorer</span>
                        <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                          {vfsStats.fileCount}f · {vfsStats.directoryCount}d
                        </span>
                        {activeProject.lastBuild && (
                          <span
                            className={`text-[10px] font-mono px-1.5 py-0.5 rounded border shrink-0 ${
                              activeProject.lastBuild.success
                                ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                                : "bg-red-500/10 border-red-500/30 text-red-300"
                            }`}
                          >
                            {activeProject.lastBuild.success ? "Build OK" : "Build Err"}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          onClick={() => {
                            setCreatingEntryMode((m) => (m === "file" ? null : "file"));
                            setNewEntryPath("");
                          }}
                          className={`p-1.5 rounded-lg border transition-colors ${
                            creatingEntryMode === "file"
                              ? "bg-purple-600/20 border-purple-500/50 text-purple-200"
                              : "bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border-slate-700/60"
                          }`}
                          title="New File"
                        >
                          <FilePlus className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => {
                            setCreatingEntryMode((m) => (m === "folder" ? null : "folder"));
                            setNewEntryPath("");
                          }}
                          className={`p-1.5 rounded-lg border transition-colors ${
                            creatingEntryMode === "folder"
                              ? "bg-purple-600/20 border-purple-500/50 text-purple-200"
                              : "bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border-slate-700/60"
                          }`}
                          title="New Folder"
                        >
                          <FolderPlus className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => {
                            const dirs = projectFs.getDirectoryPaths();
                            if (expandedDirs.size > 0) {
                              setExpandedDirs(new Set());
                            } else {
                              setExpandedDirs(new Set(dirs));
                            }
                          }}
                          className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700/60"
                          title={expandedDirs.size > 0 ? "Collapse All Folders" : "Expand All Folders"}
                        >
                          <ChevronDown
                            className={`w-3.5 h-3.5 transition-transform ${
                              expandedDirs.size > 0 ? "" : "-rotate-90"
                            }`}
                          />
                        </button>
                        <button
                          onClick={handleDownloadZip}
                          className="flex items-center gap-1 px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white font-medium text-xs transition-colors border border-slate-700/60"
                          title="Download Source ZIP"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">ZIP</span>
                        </button>
                      </div>
                    </div>

                    {creatingEntryMode && (
                      <form
                        onSubmit={handleCreateVfsEntry}
                        className="px-3 py-2 border-b border-slate-800 bg-slate-900 flex items-center gap-2 shrink-0"
                      >
                        {creatingEntryMode === "folder" ? (
                          <FolderPlus className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        ) : (
                          <FilePlus className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                        )}
                        <input
                          type="text"
                          value={newEntryPath}
                          onChange={(e) => setNewEntryPath(e.target.value)}
                          placeholder={
                            creatingEntryMode === "folder"
                              ? "e.g. src/components"
                              : "e.g. src/components/Card.tsx"
                          }
                          autoFocus
                          className="flex-1 px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white font-mono focus:outline-none focus:border-purple-500"
                        />
                        <button
                          type="submit"
                          className="px-2.5 py-1 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-semibold"
                        >
                          Create
                        </button>
                        <button
                          type="button"
                          onClick={() => setCreatingEntryMode(null)}
                          className="p-1 text-slate-400 hover:text-white"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </form>
                    )}

                    <div className="px-3 py-2 border-b border-slate-800/70 bg-slate-950/60 flex items-center gap-1.5 shrink-0">
                      <div className="relative flex-1 min-w-0">
                        <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-slate-400 pointer-events-none" />
                        <input
                          type="text"
                          value={fileSearchQuery}
                          onChange={(e) => setFileSearchQuery(e.target.value)}
                          placeholder="Filter files & folders..."
                          className="w-full pl-8 pr-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-purple-500/60"
                        />
                      </div>
                      <button
                        onClick={() => runSandboxAction("install")}
                        disabled={Boolean(isRunningSandboxAction)}
                        className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-mono text-slate-300 disabled:opacity-40 shrink-0"
                        title="Install Dependencies"
                      >
                        {isRunningSandboxAction === "install" ? "..." : "Install"}
                      </button>
                      <button
                        onClick={() => runSandboxAction("lint")}
                        disabled={Boolean(isRunningSandboxAction)}
                        className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-mono text-cyan-300 disabled:opacity-40 shrink-0"
                        title="Run Lint"
                      >
                        {isRunningSandboxAction === "lint" ? "..." : "Lint"}
                      </button>
                      <button
                        onClick={() => runSandboxAction("typecheck")}
                        disabled={Boolean(isRunningSandboxAction)}
                        className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-mono text-sky-300 disabled:opacity-40 hidden sm:inline-block shrink-0"
                        title="Run TypeScript Check"
                      >
                        {isRunningSandboxAction === "typecheck" ? "..." : "Types"}
                      </button>
                      <button
                        onClick={() => runSandboxAction("build")}
                        disabled={Boolean(isRunningSandboxAction)}
                        className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-mono text-emerald-300 disabled:opacity-40 shrink-0"
                        title="Run Production Build"
                      >
                        {isRunningSandboxAction === "build" ? "..." : "Build"}
                      </button>
                    </div>

                    <div className="flex-1 overflow-y-auto p-2 space-y-0.5 select-none">
                      {vfsStats.fileCount === 0 && vfsStats.directoryCount === 0 ? (
                        <div className="h-full flex flex-col items-center justify-center text-center px-4 py-8 text-xs text-slate-400 space-y-2">
                          <FileCode className="w-7 h-7 text-slate-600" />
                          <div className="font-semibold text-slate-300">No files or folders yet</div>
                          <p className="text-[11px] leading-relaxed text-slate-500 max-w-[230px]">
                            Virtual files and directories appear here when Adi Codex creates or updates code, or when you add one manually.
                          </p>
                        </div>
                      ) : vfsTree.length === 0 ? (
                        <div className="py-8 text-center text-xs text-slate-500">
                          No matching paths for &ldquo;{fileSearchQuery}&rdquo;
                        </div>
                      ) : (
                        (() => {
                          const activeF =
                            selectedFile && projectFs.isFile(selectedFile)
                              ? selectedFile
                              : activeProject.activeFilePath && projectFs.isFile(activeProject.activeFilePath)
                              ? activeProject.activeFilePath
                              : projectFs.getAllFilePaths()[0] || "";

                          const renderNodes = (nodes: FileTreeNode[], depth = 0): React.ReactNode =>
                            nodes.map((node) => {
                              const indentPx = 8 + depth * 14;
                              if (node.kind === "directory") {
                                const isExpanded = fileSearchQuery.trim()
                                  ? true
                                  : expandedDirs.has(node.path);
                                const isRenaming = renamingPath === node.path;

                                return (
                                  <div key={`dir:${node.path}`}>
                                    <div
                                      onClick={() => toggleDirExpanded(node.path)}
                                      style={{ paddingLeft: `${indentPx}px` }}
                                      className="group pr-2 py-1.5 rounded-lg flex items-center justify-between gap-1 cursor-pointer hover:bg-slate-800/60 text-slate-200 transition-colors"
                                    >
                                      <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                        {isExpanded ? (
                                          <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                        ) : (
                                          <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                        )}
                                        {isExpanded ? (
                                          <FolderOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                        ) : (
                                          <Folder className="w-3.5 h-3.5 text-amber-400/90 shrink-0" />
                                        )}
                                        {isRenaming ? (
                                          <input
                                            type="text"
                                            value={renameDraft}
                                            onChange={(e) => setRenameDraft(e.target.value)}
                                            onClick={(e) => e.stopPropagation()}
                                            onKeyDown={(e) => {
                                              if (e.key === "Enter") {
                                                e.preventDefault();
                                                handleRenameVfsNode(node.path, renameDraft);
                                              } else if (e.key === "Escape") {
                                                setRenamingPath(null);
                                              }
                                            }}
                                            onBlur={() => handleRenameVfsNode(node.path, renameDraft)}
                                            autoFocus
                                            className="flex-1 min-w-0 px-1.5 py-0.5 rounded bg-slate-950 border border-purple-500 text-xs font-mono text-white focus:outline-none"
                                          />
                                        ) : (
                                          <>
                                            <span className="font-mono text-xs font-medium truncate">
                                              {node.name}
                                            </span>
                                            <span className="text-[10px] font-mono tabular-nums text-slate-500 shrink-0">
                                              {node.fileCount}
                                            </span>
                                          </>
                                        )}
                                      </div>

                                      {!isRenaming && (
                                        <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                                          <button
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              setCreatingEntryMode("file");
                                              setNewEntryPath(`${node.path}/`);
                                              setExpandedDirs((prev) => new Set(prev).add(node.path));
                                            }}
                                            className="p-1 rounded hover:bg-slate-700 text-slate-400 hover:text-white"
                                            title={`New file in ${node.path}`}
                                          >
                                            <FilePlus className="w-3 h-3" />
                                          </button>
                                          <button
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              setCreatingEntryMode("folder");
                                              setNewEntryPath(`${node.path}/`);
                                              setExpandedDirs((prev) => new Set(prev).add(node.path));
                                            }}
                                            className="p-1 rounded hover:bg-slate-700 text-slate-400 hover:text-amber-300"
                                            title={`New subfolder in ${node.path}`}
                                          >
                                            <FolderPlus className="w-3 h-3" />
                                          </button>
                                          <button
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              setRenamingPath(node.path);
                                              setRenameDraft(node.path);
                                            }}
                                            className="p-1 rounded hover:bg-slate-700 text-slate-400 hover:text-cyan-300"
                                            title={`Rename ${node.path}`}
                                          >
                                            <Pencil className="w-3 h-3" />
                                          </button>
                                          <button
                                            onClick={(e) => handleDeleteDirectory(node.path, e)}
                                            className="p-1 rounded hover:bg-red-500/20 text-slate-400 hover:text-red-400"
                                            title={`Delete folder ${node.path}`}
                                          >
                                            <Trash2 className="w-3 h-3" />
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                    {isExpanded && node.children.length > 0 && (
                                      <div>{renderNodes(node.children, depth + 1)}</div>
                                    )}
                                  </div>
                                );
                              }

                              const isSelected = activeF === node.path;
                              const isRenaming = renamingPath === node.path;
                              const extBadgeColor =
                                node.language === "tsx" || node.language === "typescript"
                                  ? "text-sky-400"
                                  : node.language === "vue"
                                  ? "text-emerald-400"
                                  : node.language === "html"
                                  ? "text-orange-400"
                                  : node.language === "css" || node.language === "scss"
                                  ? "text-indigo-400"
                                  : node.language === "json"
                                  ? "text-amber-300"
                                  : "text-slate-400";

                              return (
                                <div
                                  key={`file:${node.path}`}
                                  onClick={() => handleSelectFile(node.path)}
                                  style={{ paddingLeft: `${indentPx + 14}px` }}
                                  className={`group pr-2 py-1.5 rounded-lg flex items-center justify-between gap-2 cursor-pointer transition-colors border ${
                                    isSelected
                                      ? "bg-purple-950/50 border-purple-500/50 text-purple-100"
                                      : "border-transparent hover:bg-slate-800/60 text-slate-300"
                                  }`}
                                >
                                  <div className="flex items-center gap-2 min-w-0 flex-1">
                                    <FileCode className={`w-3.5 h-3.5 shrink-0 ${extBadgeColor}`} />
                                    {isRenaming ? (
                                      <input
                                        type="text"
                                        value={renameDraft}
                                        onChange={(e) => setRenameDraft(e.target.value)}
                                        onClick={(e) => e.stopPropagation()}
                                        onKeyDown={(e) => {
                                          if (e.key === "Enter") {
                                            e.preventDefault();
                                            handleRenameVfsNode(node.path, renameDraft);
                                          } else if (e.key === "Escape") {
                                            setRenamingPath(null);
                                          }
                                        }}
                                        onBlur={() => handleRenameVfsNode(node.path, renameDraft)}
                                        autoFocus
                                        className="flex-1 min-w-0 px-1.5 py-0.5 rounded bg-slate-950 border border-purple-500 text-xs font-mono text-white focus:outline-none"
                                      />
                                    ) : (
                                      <span
                                        className={`font-mono text-xs truncate ${
                                          isSelected ? "font-semibold text-white" : ""
                                        }`}
                                        title={node.path}
                                      >
                                        {node.name}
                                      </span>
                                    )}
                                  </div>

                                  {!isRenaming && (
                                    <div className="flex items-center gap-1 shrink-0">
                                      <span className="text-[10px] font-mono tabular-nums text-slate-500 group-hover:hidden">
                                        {node.lineCount}L
                                      </span>
                                      <button
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setRenamingPath(node.path);
                                          setRenameDraft(node.path);
                                        }}
                                        className="p-1 rounded hover:bg-slate-700 text-slate-400 hover:text-cyan-300 opacity-0 group-hover:opacity-100 transition-opacity"
                                        title={`Rename ${node.path}`}
                                      >
                                        <Pencil className="w-3 h-3" />
                                      </button>
                                      <button
                                        onClick={(e) => handleDeleteFile(node.path, e)}
                                        className="p-1 rounded hover:bg-red-500/20 text-slate-500 hover:text-red-400 opacity-0 group-hover:opacity-100 transition-opacity"
                                        title={`Delete ${node.path}`}
                                      >
                                        <Trash2 className="w-3 h-3" />
                                      </button>
                                    </div>
                                  )}
                                </div>
                              );
                            });

                          return renderNodes(vfsTree);
                        })()
                      )}
                    </div>
                  </div>

                  {/* RIGHT PANE: ACTIVE CODE EDITOR WITH PATH BREADCRUMBS */}
                  {(() => {
                    const currentActiveFile =
                      (selectedFile && projectFs.isFile(selectedFile) ? selectedFile : "") ||
                      (activeProject.activeFilePath && projectFs.isFile(activeProject.activeFilePath)
                        ? activeProject.activeFilePath
                        : "") ||
                      projectFs.getAllFilePaths()[0] ||
                      "";
                    const hasOpenFile = Boolean(currentActiveFile && projectFs.isFile(currentActiveFile));
                    const currentCode = hasOpenFile
                      ? hasUnsavedChanges
                        ? codeEditorContent
                        : projectFs.readFile(currentActiveFile) ?? codeEditorContent
                      : "";
                    const breadcrumbs = currentActiveFile ? currentActiveFile.split("/") : [];

                    return (
                      <div className="w-full md:w-[64%] lg:w-[68%] h-1/2 md:h-full flex flex-col bg-[#060812] min-w-0">
                        <div className="h-12 px-4 border-b border-slate-800 flex items-center justify-between text-xs bg-slate-900/70 shrink-0 gap-2">
                          <div className="flex items-center gap-1.5 min-w-0 font-mono overflow-x-auto no-scrollbar">
                            <FileCode className="w-4 h-4 text-purple-400 shrink-0" />
                            {hasOpenFile ? (
                              <div className="flex items-center gap-1 min-w-0">
                                {breadcrumbs.map((seg, i) => (
                                  <React.Fragment key={`${seg}-${i}`}>
                                    {i > 0 && <span className="text-slate-600">/</span>}
                                    <span
                                      className={
                                        i === breadcrumbs.length - 1
                                          ? "font-semibold text-purple-200 truncate"
                                          : "text-slate-400 truncate"
                                      }
                                    >
                                      {seg}
                                    </span>
                                  </React.Fragment>
                                ))}
                              </div>
                            ) : (
                              <span className="font-semibold text-slate-400">No file selected</span>
                            )}
                            {hasOpenFile && (
                              <span className="text-[11px] font-mono tabular-nums text-slate-500 hidden sm:inline shrink-0 ml-1">
                                ({detectFileLanguage(currentActiveFile)} · {(currentCode || "").split("\n").length}L)
                              </span>
                            )}
                            {hasOpenFile && hasUnsavedChanges && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 font-semibold shrink-0 ml-1">
                                Unsaved
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              onClick={handleCopyCode}
                              disabled={!hasOpenFile || !currentCode}
                              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:pointer-events-none text-slate-300 hover:text-white font-medium text-xs transition-colors shadow"
                            >
                              {copiedCode ? (
                                <>
                                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                                  <span className="text-emerald-400 font-semibold">Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5" />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>
                            {hasOpenFile && hasUnsavedChanges && (
                              <button
                                onClick={handleSaveCode}
                                className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-purple-600 hover:opacity-95 text-white font-bold text-xs flex items-center gap-1.5 shadow"
                              >
                                <Save className="w-3.5 h-3.5" />
                                <span>Save to Sandbox</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {hasOpenFile ? (
                          <div className="flex-1 flex overflow-hidden relative select-text font-mono text-xs sm:text-[13px] leading-relaxed">
                            <pre className="w-12 py-4 select-none text-right pr-3 text-slate-600 bg-[#05060f] border-r border-slate-800/80 overflow-hidden font-mono shrink-0 leading-5 text-[11px] m-0">
                              {Array.from(
                                { length: (currentCode || "").split("\n").length },
                                (_, i) => i + 1
                              ).join("\n")}
                            </pre>

                            <textarea
                              value={currentCode}
                              onChange={(e) => {
                                setCodeEditorContent(e.target.value);
                                setHasUnsavedChanges(true);
                              }}
                              className="flex-1 h-full p-4 bg-[#060812] text-slate-200 resize-none focus:outline-none font-mono leading-5 text-[12px] sm:text-[13px] whitespace-pre overflow-auto select-text selection:bg-purple-600/40"
                              spellCheck={false}
                            />
                          </div>
                        ) : (
                          <div className="flex-1 flex flex-col items-center justify-center text-center p-6 text-xs text-slate-400 space-y-3">
                            {isGenerating ? (
                              <Loader2 className="w-7 h-7 animate-spin text-purple-400" />
                            ) : (
                              <Code2 className="w-8 h-8 text-slate-600" />
                            )}
                            <div className="space-y-1 max-w-sm">
                              <div className="font-bold text-sm text-slate-200">
                                {isGenerating ? "Waiting for AI to write files..." : "Code workspace is empty"}
                              </div>
                              <p className="text-slate-400 leading-relaxed">
                                No boilerplate files were pre-created. Source files will appear here as soon as Adi Codex creates or updates them.
                              </p>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* TAB 3: LIVE MULTI-FRAMEWORK PREVIEW */}
              {workspaceTab === "preview" && (
                <div
                  className={
                    isPreviewFullscreen
                      ? "fixed inset-0 z-[55] flex flex-col bg-slate-950 overflow-hidden"
                      : "h-full flex flex-col bg-slate-950 relative overflow-hidden"
                  }
                >
                  {/* Preview Toolbar */}
                  <div className="h-11 px-3 sm:px-4 border-b border-slate-800/80 flex items-center justify-between text-xs text-slate-300 bg-slate-900 shrink-0 z-20 gap-2">
                    {/* Left: Route Input, Granular Phase Pill & Framework Badge */}
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          setPreviewRefreshKey((k) => k + 1);
                        }}
                        className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-[11px] font-mono text-slate-300 flex-1 max-w-sm min-w-0"
                      >
                        {runtimePhase === "ready" ? (
                          <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
                        ) : runtimePhase === "build_failed" || runtimePhase === "unavailable" ? (
                          <AlertCircle className="w-3 h-3 text-red-400 shrink-0" />
                        ) : runtimePhase === "stopped" ? (
                          <Square className="w-2.5 h-2.5 text-slate-400 shrink-0" />
                        ) : (
                          <Loader2 className="w-3 h-3 text-amber-400 animate-spin shrink-0" />
                        )}
                        <span className="text-slate-500 hidden sm:inline shrink-0">sandbox://</span>
                        <input
                          type="text"
                          value={previewRoute}
                          onChange={(e) => setPreviewRoute(e.target.value)}
                          placeholder="/"
                          className="bg-transparent text-slate-200 focus:outline-none w-full min-w-0"
                        />
                      </form>

                      <span
                        className={`hidden md:inline-flex items-center gap-1.5 px-2 py-0.5 rounded font-mono text-[10px] border shrink-0 whitespace-nowrap ${
                          vfsHtmlBundle || runtimePhase === "ready"
                            ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/30"
                            : runtimePhase === "build_failed" || runtimePhase === "unavailable"
                            ? "bg-red-500/10 text-red-300 border-red-500/30"
                            : "bg-amber-500/10 text-amber-200 border-amber-500/30"
                        }`}
                        title={
                          vfsHtmlBundle
                            ? "Isolated Virtual FileSystem Iframe Sandbox (opaque origin)"
                            : `Build Status: ${activeProject.runtimeStatus?.buildStatus || runtimePhase}`
                        }
                      >
                        <Shield className="w-3 h-3 shrink-0" />
                        <span>{vfsHtmlBundle ? "VFS Sandbox Ready" : runtimeStatusLabel}</span>
                      </span>

                      <span className="hidden lg:inline-flex items-center px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 font-mono text-[10px] shrink-0 whitespace-nowrap">
                        {effectiveFramework}
                      </span>

                      {activeProject.runtimeStatus?.runtimeEngine && (
                        <span className="hidden xl:inline-flex items-center px-2 py-0.5 rounded bg-slate-800/80 text-slate-300 border border-slate-700 font-mono text-[10px] shrink-0 whitespace-nowrap">
                          {activeProject.runtimeStatus.runtimeEngine}
                        </span>
                      )}

                      {activeProject.runtimeStatus?.port && (
                        <span className="hidden xl:inline-flex items-center px-2 py-0.5 rounded bg-cyan-500/10 text-cyan-300 border border-cyan-500/30 font-mono text-[10px] shrink-0 whitespace-nowrap">
                          :{activeProject.runtimeStatus.port}
                        </span>
                      )}
                    </div>

                    {/* Center: Viewport Switcher */}
                    <div className="hidden sm:flex items-center gap-1 bg-slate-950 border border-slate-800 rounded-lg p-0.5 shrink-0">
                      <button
                        onClick={() => setPreviewViewport("desktop")}
                        className={`p-1 rounded ${
                          previewViewport === "desktop" ? "bg-slate-800 text-white" : "text-slate-400 hover:text-white"
                        }`}
                        title="Desktop viewport"
                      >
                        <Monitor className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => setPreviewViewport("tablet")}
                        className={`p-1 rounded ${
                          previewViewport === "tablet" ? "bg-slate-800 text-white" : "text-slate-400 hover:text-white"
                        }`}
                        title="Tablet viewport"
                      >
                        <Tablet className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => setPreviewViewport("mobile")}
                        className={`p-1 rounded ${
                          previewViewport === "mobile" ? "bg-slate-800 text-white" : "text-slate-400 hover:text-white"
                        }`}
                        title="Mobile viewport"
                      >
                        <Smartphone className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {/* Right: Runtime Actions, Inspector Toggle & Fullscreen */}
                    <div className="flex items-center gap-1 shrink-0 relative">
                      {effectiveFramework === "Android" && (
                        <>
                          <button
                            onClick={() => runSandboxAction("build")}
                            disabled={Boolean(isRunningSandboxAction)}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-[11px] flex items-center gap-1 disabled:opacity-40 whitespace-nowrap"
                          >
                            <Hammer className="w-3 h-3" />
                            <span>{isRunningSandboxAction === "build" ? "Building..." : "Build APK"}</span>
                          </button>
                          {(activeProject.lastBuild?.apkAvailable || activeProject.runtimeStatus?.apkAvailable) && (
                            <a
                              href={resolveApiUrl(`/api/codex/sandbox/${encodeURIComponent(activeProject.id)}/apk`)}
                              download
                              className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold text-[11px] flex items-center gap-1 whitespace-nowrap"
                            >
                              <Download className="w-3 h-3" />
                              <span>Download APK</span>
                            </a>
                          )}
                        </>
                      )}

                      <button
                        onClick={() =>
                          setPreviewInspectorTab((cur) => (cur === "closed" ? "console" : "closed"))
                        }
                        className={`px-2 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 transition-colors whitespace-nowrap ${
                          previewInspectorTab !== "closed"
                            ? "bg-purple-600 text-white"
                            : "bg-slate-800/80 hover:bg-slate-700 text-slate-300"
                        }`}
                        title="Toggle Preview Console, Build Logs & Error Details"
                      >
                        <Bug className="w-3.5 h-3.5" />
                        <span className="hidden md:inline">Inspector</span>
                        {(previewRuntimeErrors.length > 0 || (activeProject.runtimeStatus?.errors?.length || 0) > 0) && (
                          <span className="px-1 rounded bg-red-500 text-white text-[10px] font-mono">
                            {previewRuntimeErrors.length + (activeProject.runtimeStatus?.errors?.length || 0)}
                          </span>
                        )}
                      </button>

                      <button
                        onClick={() => {
                          setIsTerminalOpen((v) => !v);
                          setTerminalTab("terminal");
                        }}
                        className={`px-2 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 transition-colors whitespace-nowrap ${
                          isTerminalOpen
                            ? "bg-indigo-600 text-white"
                            : "bg-slate-800/80 hover:bg-slate-700 text-slate-300"
                        }`}
                        title="Toggle Sandbox Terminal & Build Logs"
                      >
                        <Terminal className="w-3.5 h-3.5" />
                        <span className="hidden lg:inline">Terminal</span>
                      </button>

                      <button
                        onClick={() => setPreviewRefreshKey((k) => k + 1)}
                        className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 hover:text-white transition-colors"
                        title="Reload Preview Frame"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                      </button>

                      <button
                        onClick={handleRestartRuntime}
                        disabled={isSyncingSandbox}
                        className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 hover:text-white transition-colors disabled:opacity-40"
                        title="Restart Runtime Server"
                      >
                        <RotateCcw className={`w-3.5 h-3.5 ${isSyncingSandbox ? "animate-spin" : ""}`} />
                      </button>

                      <button
                        onClick={() => setIsPreviewFullscreen((v) => !v)}
                        className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 hover:text-white transition-colors"
                        title={isPreviewFullscreen ? "Exit Fullscreen" : "Fullscreen Preview"}
                      >
                        {isPreviewFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                      </button>

                      {resolvedPreviewUrl && (
                        <a
                          href={resolvedPreviewUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 hover:text-white transition-colors hidden sm:flex"
                          title="Open Preview in New Tab"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}

                      <button
                        onClick={() => setIsPreviewMenuOpen(!isPreviewMenuOpen)}
                        className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 hover:text-white"
                        title="Preview options"
                      >
                        <MoreVertical className="w-4 h-4" />
                      </button>

                      <AnimatePresence>
                        {isPreviewMenuOpen && (
                          <>
                            <div className="fixed inset-0 z-40" onClick={() => setIsPreviewMenuOpen(false)} />
                            <motion.div
                              initial={{ opacity: 0, scale: 0.95, y: -4 }}
                              animate={{ opacity: 1, scale: 1, y: 0 }}
                              exit={{ opacity: 0, scale: 0.95, y: -4 }}
                              transition={{ duration: 0.12 }}
                              className="absolute right-0 top-full mt-1.5 w-56 rounded-xl border p-1 shadow-2xl z-50 bg-[#0d1224] border-slate-800 text-slate-200"
                            >
                              <button
                                onClick={() => {
                                  setIsPreviewMenuOpen(false);
                                  handleRestartRuntime();
                                }}
                                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg hover:bg-slate-800/80 text-slate-300 hover:text-white text-left"
                              >
                                <RotateCcw className="w-3.5 h-3.5 text-blue-400" />
                                <span>Restart Runtime Server</span>
                              </button>
                              <button
                                onClick={() => {
                                  setIsPreviewMenuOpen(false);
                                  syncProjectToSandbox(activeProject, true);
                                }}
                                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg hover:bg-slate-800/80 text-slate-300 hover:text-white text-left"
                              >
                                <RefreshCw className="w-3.5 h-3.5 text-indigo-400" />
                                <span>Resync Workspace Files</span>
                              </button>
                              <button
                                onClick={() => {
                                  setIsPreviewMenuOpen(false);
                                  handleSharePreview();
                                }}
                                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg hover:bg-slate-800/80 text-slate-300 hover:text-white text-left"
                              >
                                <Share2 className="w-3.5 h-3.5 text-pink-400" />
                                <span>Share Project Link</span>
                              </button>
                              {resolvedPreviewUrl && (
                                <a
                                  href={resolvedPreviewUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={() => setIsPreviewMenuOpen(false)}
                                  className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg hover:bg-slate-800/80 text-slate-300 hover:text-white text-left"
                                >
                                  <ExternalLink className="w-3.5 h-3.5 text-emerald-400" />
                                  <span>Open in New Tab</span>
                                </a>
                              )}
                              <div className="h-px bg-slate-800 my-1" />
                              <button
                                onClick={() => {
                                  setIsPreviewMenuOpen(false);
                                  handleDownloadZip();
                                }}
                                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg hover:bg-slate-800/80 text-slate-300 hover:text-white text-left"
                              >
                                <Download className="w-3.5 h-3.5 text-purple-400" />
                                <span>Export Source ZIP</span>
                              </button>
                            </motion.div>
                          </>
                        )}
                      </AnimatePresence>
                    </div>
                  </div>

                  {/* Framework-Specific Contextual Toolbar: XR Blocks */}
                  {effectiveFramework === "XR Blocks" && (
                    <div className="px-3 sm:px-4 py-1.5 bg-indigo-950/60 border-b border-indigo-500/30 text-indigo-100 text-[11px] flex items-center justify-between gap-2 shrink-0">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-indigo-200 whitespace-nowrap">XR Blocks 3D Runtime</span>
                        <span className="px-2 py-0.5 rounded bg-slate-900/90 border border-indigo-500/30 font-mono text-[10px] whitespace-nowrap">
                          {xrWebxrSupported === true
                            ? "WebXR: Supported"
                            : xrWebxrSupported === false
                            ? "Desktop 3D Fallback Mode"
                            : "WebXR: Checking..."}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          onClick={() => handleSendXrCommand("reset-camera")}
                          className="px-2 py-0.5 rounded bg-slate-900/90 hover:bg-slate-800 border border-slate-700 text-slate-200 flex items-center gap-1 whitespace-nowrap"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Reset Camera</span>
                        </button>
                        <button
                          onClick={() => handleSendXrCommand("toggle-grid")}
                          className={`px-2 py-0.5 rounded border flex items-center gap-1 whitespace-nowrap ${
                            xrGridVisible
                              ? "bg-indigo-600/30 border-indigo-400/40 text-white"
                              : "bg-slate-900/90 border-slate-700 text-slate-300"
                          }`}
                        >
                          <Grid className="w-3 h-3" />
                          <span>Grid</span>
                        </button>
                        <button
                          onClick={() => handleSendXrCommand("toggle-pause")}
                          className={`px-2 py-0.5 rounded border flex items-center gap-1 whitespace-nowrap ${
                            xrPaused
                              ? "bg-amber-600/30 border-amber-400/40 text-amber-200"
                              : "bg-slate-900/90 border-slate-700 text-slate-200"
                          }`}
                        >
                          {xrPaused ? <PlayCircle className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                          <span>{xrPaused ? "Resume" : "Pause"}</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Framework-Specific Contextual Toolbar: Android */}
                  {effectiveFramework === "Android" && (
                    <div className="px-4 py-1.5 bg-amber-950/60 border-b border-amber-500/30 text-amber-200 text-[11px] flex items-center justify-between gap-2 shrink-0">
                      <span className="font-semibold">
                        {activeProject.runtimeStatus?.emulatorUrl
                          ? "Remote Android Emulator Connected"
                          : "Android UI Design Preview (Not a Native Emulator)"}
                      </span>
                      <span className="font-mono text-amber-300/80 hidden sm:inline">
                        {activeProject.lastBuild?.apkAvailable || activeProject.runtimeStatus?.apkAvailable
                          ? "Compiled APK ready for download"
                          : "Host Android SDK/Emulator unavailable — export ZIP for Android Studio or click Build APK"}
                      </span>
                    </div>
                  )}

                  {/* Framework-Specific Contextual Toolbar: Flutter */}
                  {effectiveFramework === "Flutter" && (
                    <div className="px-4 py-1.5 bg-sky-950/60 border-b border-sky-500/30 text-sky-100 text-[11px] flex items-center justify-between gap-2 shrink-0">
                      <span className="font-semibold">
                        Flutter UI Design Preview (Dart/Flutter Native Build Not Emulated In Browser Iframe)
                      </span>
                      <span className="font-mono text-sky-300/80 hidden sm:inline">
                        Use Terminal or export ZIP to run flutter run / flutter build on target SDK
                      </span>
                    </div>
                  )}

                  {/* Framework-Specific Contextual Toolbar: Node.js */}
                  {effectiveFramework === "Node.js" && (
                    <div className="px-4 py-1.5 bg-emerald-950/50 border-b border-emerald-500/30 text-emerald-100 text-[11px] flex items-center justify-between gap-2 shrink-0">
                      <span className="font-semibold">Isolated Node.js Runtime Sandbox</span>
                      <span className="font-mono text-emerald-300/80 hidden sm:inline">
                        Serves live HTTP output &amp; runtime logs in Console
                      </span>
                    </div>
                  )}

                  {/* Framework-Specific Contextual Toolbar: Python */}
                  {effectiveFramework === "Python" && (
                    <div className="px-4 py-1.5 bg-emerald-950/50 border-b border-emerald-500/30 text-emerald-100 text-[11px] flex items-center justify-between gap-2 shrink-0">
                      <span className="font-semibold">Python Sandbox Runtime</span>
                      <button
                        onClick={() => {
                          setIsTerminalOpen(true);
                          setTerminalTab("terminal");
                          const entryPy = Object.keys(activeProject.files).find((k) => k === "main.py" || k === "app.py" || k.endsWith(".py")) || "main.py";
                          setTerminalCmdInput(`python3 ${entryPy}`);
                        }}
                        className="px-2.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold flex items-center gap-1 whitespace-nowrap"
                      >
                        <Play className="w-3 h-3" />
                        <span>Run in Terminal</span>
                      </button>
                    </div>
                  )}

                  {/* Runtime Error Overlay Banner with 1-click Auto-Fix */}
                  {previewRuntimeErrors.length > 0 && (
                    <div className="px-4 py-2 bg-red-950/85 border-b border-red-500/40 text-red-100 text-xs flex items-center justify-between gap-3 shrink-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                        <span className="truncate font-mono">
                          Runtime Error: {previewRuntimeErrors[previewRuntimeErrors.length - 1].message}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          onClick={() => setPreviewInspectorTab("errors")}
                          className="px-2 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-200 font-semibold text-[11px] whitespace-nowrap"
                        >
                          Inspect
                        </button>
                        <button
                          onClick={handleAutoFixRuntimeErrors}
                          className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-white font-bold text-[11px] flex items-center gap-1 whitespace-nowrap"
                        >
                          <Wrench className="w-3 h-3" />
                          <span>Fix with Adi Codex</span>
                        </button>
                        <button
                          onClick={() => setPreviewRuntimeErrors([])}
                          className="p-1 text-red-300 hover:text-white"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Sandbox Preview Canvas (Opaque-Origin VFS Iframe for static artifacts + Live Runtime Proxy Iframe) */}
                  <div className="flex-1 w-full h-full overflow-auto p-0 flex items-center justify-center bg-[#060913] min-h-0">
                    {vfsHtmlBundle ? (
                      <div
                        className={`h-full transition-all duration-200 bg-white ${
                          previewViewport === "desktop"
                            ? "w-full"
                            : previewViewport === "tablet"
                            ? "w-[768px] max-w-full border-x border-slate-800 shadow-2xl"
                            : "w-[390px] max-w-full border-x border-slate-800 shadow-2xl"
                        }`}
                      >
                        <iframe
                          ref={previewIframeRef}
                          key={`vfs-${previewRefreshKey}-${vfsHtmlBundle.entryFile}`}
                          srcDoc={vfsHtmlBundle.html}
                          title={`${activeProject.name} — VFS Preview`}
                          sandbox="allow-scripts allow-forms allow-modals allow-popups"
                          referrerPolicy="no-referrer"
                          className="w-full h-full border-0 bg-white"
                        />
                      </div>
                    ) : isSyncingSandbox ||
                      runtimePhase === "detecting" ||
                      runtimePhase === "installing" ||
                      runtimePhase === "starting" ||
                      runtimePhase === "compiling" ? (
                      <div className="flex flex-col items-center gap-3 text-slate-300 text-xs">
                        <Loader2 className="w-6 h-6 animate-spin text-purple-400" />
                        <span>{runtimeStatusLabel}</span>
                      </div>
                    ) : resolvedPreviewUrl &&
                      runtimePhase !== "build_failed" &&
                      runtimePhase !== "unavailable" &&
                      runtimePhase !== "stopped" ? (
                      <div
                        className={`h-full transition-all duration-200 bg-white ${
                          previewViewport === "desktop"
                            ? "w-full"
                            : previewViewport === "tablet"
                            ? "w-[768px] max-w-full border-x border-slate-800 shadow-2xl"
                            : "w-[390px] max-w-full border-x border-slate-800 shadow-2xl"
                        }`}
                      >
                        <iframe
                          ref={previewIframeRef}
                          key={`${previewRefreshKey}-${resolvedPreviewUrl}`}
                          src={resolvedPreviewUrl}
                          title={activeProject.name}
                          sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads"
                          referrerPolicy="unsafe-url"
                          onLoad={() => {
                            if (effectiveFramework === "XR Blocks") {
                              setTimeout(() => handleSendXrCommand("check-webxr"), 250);
                            }
                          }}
                          className="w-full h-full border-0 bg-white"
                        />
                      </div>
                    ) : Object.keys(activeProject.files || {}).length === 0 ? (
                      <div className="max-w-lg w-full text-center p-6 space-y-3 text-xs text-slate-300">
                        {isGenerating ? (
                          <Loader2 className="w-8 h-8 animate-spin text-purple-400 mx-auto" />
                        ) : (
                          <Eye className="w-8 h-8 text-slate-500 mx-auto" />
                        )}
                        <div className="space-y-1">
                          <div className="font-bold text-sm text-white">
                            {isGenerating ? "Creating application files..." : "No files to preview yet"}
                          </div>
                          <p className="text-slate-400">
                            Preview will launch automatically once Adi Codex generates your {effectiveFramework} project files.
                          </p>
                        </div>
                      </div>
                    ) : (
                      <div className="max-w-lg w-full text-center p-6 space-y-4 text-xs text-slate-300">
                        <AlertCircle className="w-9 h-9 text-amber-400 mx-auto" />
                        <div className="space-y-1">
                          <div className="font-bold text-sm text-white">{runtimeStatusLabel}</div>
                          <p className="text-slate-400">
                            {runtimePhase === "unavailable"
                              ? "This runtime environment cannot execute in the current host configuration."
                              : runtimePhase === "build_failed"
                              ? "The sandbox runtime encountered a build or startup error."
                              : "Start or restart the sandbox runtime to inspect the live application."}
                          </p>
                        </div>

                        {activeProject.runtimeStatus?.errors && activeProject.runtimeStatus.errors.length > 0 && (
                          <pre className="p-3 rounded-xl bg-red-950/40 border border-red-500/30 text-red-200 font-mono text-left whitespace-pre-wrap max-h-44 overflow-y-auto">
                            {activeProject.runtimeStatus.errors.join("\n")}
                          </pre>
                        )}

                        {activeProject.runtimeStatus?.limitations && activeProject.runtimeStatus.limitations.length > 0 && (
                          <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 text-left space-y-1">
                            {activeProject.runtimeStatus.limitations.map((lim, i) => (
                              <div key={i}>• {lim}</div>
                            ))}
                          </div>
                        )}

                        <div className="flex items-center justify-center gap-2 pt-1">
                          <button
                            onClick={handleRestartRuntime}
                            disabled={isSyncingSandbox}
                            className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold flex items-center gap-1.5 disabled:opacity-40"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Restart {effectiveFramework} Runtime</span>
                          </button>
                          {(activeProject.runtimeStatus?.errors?.length || 0) > 0 && (
                            <button
                              onClick={handleAutoFixRuntimeErrors}
                              className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white font-bold flex items-center gap-1.5"
                            >
                              <Wrench className="w-3.5 h-3.5" />
                              <span>Fix with Adi Codex</span>
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Docked Preview Console / Build Logs / Error Details Inspector */}
                  {previewInspectorTab !== "closed" && (
                    <div className="h-52 border-t border-slate-800 bg-[#050711] text-slate-200 flex flex-col shrink-0 z-20 select-text">
                      <div className="h-8 px-3 border-b border-slate-800 bg-slate-900/90 flex items-center justify-between text-[11px] shrink-0">
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => setPreviewInspectorTab("console")}
                            className={`px-2.5 py-1 rounded font-semibold ${
                              previewInspectorTab === "console"
                                ? "bg-slate-800 text-white"
                                : "text-slate-400 hover:text-slate-200"
                            }`}
                          >
                            Preview Console ({previewConsoleEntries.length})
                          </button>
                          <button
                            onClick={() => setPreviewInspectorTab("logs")}
                            className={`px-2.5 py-1 rounded font-semibold ${
                              previewInspectorTab === "logs"
                                ? "bg-slate-800 text-white"
                                : "text-slate-400 hover:text-slate-200"
                            }`}
                          >
                            Build Logs ({activeProject.runtimeStatus?.logs?.length || 0})
                          </button>
                          <button
                            onClick={() => setPreviewInspectorTab("errors")}
                            className={`px-2.5 py-1 rounded font-semibold ${
                              previewInspectorTab === "errors"
                                ? "bg-slate-800 text-red-300"
                                : "text-slate-400 hover:text-slate-200"
                            }`}
                          >
                            Error Details (
                            {previewRuntimeErrors.length + (activeProject.runtimeStatus?.errors?.length || 0)})
                          </button>
                        </div>

                        <div className="flex items-center gap-2">
                          {(previewRuntimeErrors.length > 0 || (activeProject.runtimeStatus?.errors?.length || 0) > 0) && (
                            <button
                              onClick={handleAutoFixRuntimeErrors}
                              className="px-2 py-0.5 rounded bg-red-600 hover:bg-red-500 text-white font-semibold text-[10px] flex items-center gap-1"
                            >
                              <Wrench className="w-3 h-3" />
                              <span>Fix with Adi Codex</span>
                            </button>
                          )}
                          <button
                            onClick={() => {
                              setPreviewConsoleEntries([]);
                              setPreviewRuntimeErrors([]);
                            }}
                            className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px]"
                          >
                            Clear
                          </button>
                          <button
                            onClick={() => setPreviewInspectorTab("closed")}
                            className="p-1 text-slate-400 hover:text-white"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="flex-1 overflow-y-auto p-3 font-mono text-[11px] space-y-1.5">
                        {previewInspectorTab === "console" && (
                          <>
                            {previewConsoleEntries.length === 0 ? (
                              <div className="text-slate-500">
                                No browser console output captured yet. `console.log`, warnings, and uncaught exceptions appear here automatically.
                              </div>
                            ) : (
                              previewConsoleEntries.map((ent) => (
                                <div
                                  key={ent.id}
                                  className={`px-2 py-1 rounded border ${
                                    ent.level === "error"
                                      ? "bg-red-950/40 border-red-500/30 text-red-200"
                                      : ent.level === "warn"
                                      ? "bg-amber-950/30 border-amber-500/30 text-amber-200"
                                      : "bg-slate-900/50 border-slate-800/80 text-slate-300"
                                  }`}
                                >
                                  <span className="opacity-60 mr-2">[{ent.level}]</span>
                                  <span className="whitespace-pre-wrap break-all">{ent.message}</span>
                                </div>
                              ))
                            )}
                          </>
                        )}

                        {previewInspectorTab === "logs" && (
                          <>
                            {(!activeProject.runtimeStatus?.logs || activeProject.runtimeStatus.logs.length === 0) ? (
                              <div className="text-slate-500">No runtime or build logs recorded yet.</div>
                            ) : (
                              activeProject.runtimeStatus.logs.map((line, i) => (
                                <div key={i} className="text-slate-300 whitespace-pre-wrap break-all">
                                  {line}
                                </div>
                              ))
                            )}
                          </>
                        )}

                        {previewInspectorTab === "errors" && (
                          <>
                            {previewRuntimeErrors.length === 0 &&
                            (!activeProject.runtimeStatus?.errors || activeProject.runtimeStatus.errors.length === 0) ? (
                              <div className="text-emerald-400">No runtime or build errors detected.</div>
                            ) : (
                              <>
                                {(activeProject.runtimeStatus?.errors || []).map((err, i) => (
                                  <div key={`srv_${i}`} className="p-2 rounded bg-red-950/40 border border-red-500/30 text-red-200 whitespace-pre-wrap break-all">
                                    [Server/Build] {err}
                                  </div>
                                ))}
                                {previewRuntimeErrors.map((err, i) => (
                                  <div key={`brw_${i}`} className="p-2 rounded bg-red-950/40 border border-red-500/30 text-red-200 whitespace-pre-wrap break-all">
                                    <div>[Browser {err.type}] {err.message}</div>
                                    {err.stack && <div className="mt-1 opacity-75 text-[10px]">{err.stack}</div>}
                                  </div>
                                ))}
                              </>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* INTERACTIVE TERMINAL & SERVER CONSOLE DRAWER */}
            {isTerminalOpen && activeProject && (
              <div className="h-56 sm:h-64 border-t border-slate-800 bg-[#050711] text-slate-200 flex flex-col shrink-0 z-20 select-text">
                <div className="h-9 px-3 border-b border-slate-800 bg-slate-900/90 flex items-center justify-between text-[11px] shrink-0">
                  <div className="flex items-center gap-1">
                    {(["terminal", "logs", "build"] as const).map((t) => (
                      <button
                        key={t}
                        onClick={() => setTerminalTab(t)}
                        className={`px-2.5 py-1 rounded font-mono capitalize ${
                          terminalTab === t
                            ? "bg-purple-600 text-white font-bold"
                            : "text-slate-400 hover:text-white"
                        }`}
                      >
                        {t}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      onClick={() => runSandboxAction("start")}
                      disabled={Boolean(isRunningSandboxAction)}
                      className="px-2 py-0.5 rounded bg-emerald-600/20 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-600/30 flex items-center gap-1"
                    >
                      <Play className="w-3 h-3" />
                      <span>Start/Restart</span>
                    </button>
                    <button
                      onClick={() => runSandboxAction("stop")}
                      disabled={Boolean(isRunningSandboxAction)}
                      className="px-2 py-0.5 rounded bg-red-600/20 text-red-300 border border-red-500/30 hover:bg-red-600/30 flex items-center gap-1"
                    >
                      <Square className="w-3 h-3" />
                      <span>Stop</span>
                    </button>
                    <button
                      onClick={() => runSandboxAction("lint")}
                      disabled={Boolean(isRunningSandboxAction)}
                      className="px-2 py-0.5 rounded bg-slate-800 text-cyan-300 hover:bg-slate-700"
                    >
                      Lint
                    </button>
                    <button
                      onClick={() => runSandboxAction("typecheck")}
                      disabled={Boolean(isRunningSandboxAction)}
                      className="px-2 py-0.5 rounded bg-slate-800 text-sky-300 hover:bg-slate-700 flex items-center gap-1"
                    >
                      <ShieldCheck className="w-3 h-3" />
                      <span>Typecheck</span>
                    </button>
                    <button
                      onClick={() => runSandboxAction("test")}
                      disabled={Boolean(isRunningSandboxAction)}
                      className="px-2 py-0.5 rounded bg-slate-800 text-amber-300 hover:bg-slate-700 flex items-center gap-1"
                    >
                      <FlaskConical className="w-3 h-3" />
                      <span>Test</span>
                    </button>
                    <button
                      onClick={() => runSandboxAction("build")}
                      disabled={Boolean(isRunningSandboxAction)}
                      className="px-2 py-0.5 rounded bg-slate-800 text-indigo-300 hover:bg-slate-700"
                    >
                      Build
                    </button>
                    <button
                      onClick={() => setIsTerminalOpen(false)}
                      className="p-1 text-slate-400 hover:text-white"
                    >
                      <ChevronUp className="w-4 h-4 rotate-180" />
                    </button>
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto p-3 font-mono text-[11px] space-y-2">
                  {terminalTab === "terminal" && (
                    <>
                      {terminalEntries.length === 0 && (
                        <div className="text-slate-500">
                          Isolated sandbox terminal ready (npm, npx, node, tsc, vite, next, vitest, python3, pytest, git, ls, cat).
                        </div>
                      )}
                      {terminalEntries.map((entry) => (
                        <div key={entry.id} className="space-y-1 border-b border-slate-800/60 pb-2">
                          <div className="flex items-center justify-between text-emerald-400">
                            <span>$ {entry.command}</span>
                            <span
                              className={`text-[10px] tabular-nums ${
                                entry.status === "running"
                                  ? "text-pink-400 animate-pulse"
                                  : entry.status === "cancelled"
                                  ? "text-amber-400"
                                  : entry.exitCode === 0
                                  ? "text-emerald-400"
                                  : "text-red-400"
                              }`}
                            >
                              {entry.status === "running"
                                ? "running..."
                                : entry.status === "cancelled"
                                ? "cancelled (130)"
                                : `exit ${entry.exitCode}${entry.durationMs ? ` • ${entry.durationMs}ms` : ""}`}
                            </span>
                          </div>
                          {entry.stdout && (
                            <pre className="text-slate-300 whitespace-pre-wrap">{entry.stdout}</pre>
                          )}
                          {entry.stderr && (
                            <pre className="text-red-300 whitespace-pre-wrap">{entry.stderr}</pre>
                          )}
                        </div>
                      ))}
                      <div ref={terminalEndRef} />
                    </>
                  )}

                  {terminalTab === "logs" && (
                    <div className="space-y-1">
                      {(activeProject.runtimeStatus?.logs || []).length === 0 ? (
                        <div className="text-slate-500">No runtime server logs recorded yet.</div>
                      ) : (
                        activeProject.runtimeStatus?.logs.map((line, i) => (
                          <div key={i} className="text-slate-300 whitespace-pre-wrap">
                            {line}
                          </div>
                        ))
                      )}
                      {(activeProject.runtimeStatus?.errors || []).map((err, i) => (
                        <div key={`err_${i}`} className="text-red-400 whitespace-pre-wrap">
                          [ERROR] {err}
                        </div>
                      ))}
                    </div>
                  )}

                  {terminalTab === "build" && (
                    <div className="space-y-2">
                      {!activeProject.lastBuild ? (
                        <div className="text-slate-500">No build run executed yet.</div>
                      ) : (
                        <>
                          <div
                            className={`font-bold ${
                              activeProject.lastBuild.success ? "text-emerald-400" : "text-red-400"
                            }`}
                          >
                            $ {activeProject.lastBuild.command} (exit {activeProject.lastBuild.exitCode})
                          </div>
                          {activeProject.lastBuild.stdout && (
                            <pre className="text-slate-300 whitespace-pre-wrap">
                              {activeProject.lastBuild.stdout}
                            </pre>
                          )}
                          {activeProject.lastBuild.stderr && (
                            <pre className="text-red-300 whitespace-pre-wrap">
                              {activeProject.lastBuild.stderr}
                            </pre>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>

                {terminalTab === "terminal" && (
                  <form
                    onSubmit={handleRunTerminalCommand}
                    className="px-3 py-1.5 border-t border-slate-800 bg-[#080b18] flex items-center gap-2 shrink-0"
                  >
                    <span className="font-mono text-xs text-emerald-400">$</span>
                    <input
                      type="text"
                      value={terminalCmdInput}
                      onChange={(e) => setTerminalCmdInput(e.target.value)}
                      placeholder="Run allowlisted sandbox command (e.g. npm run lint, npx tsc --noEmit, ls)..."
                      disabled={isRunningCmd}
                      className="flex-1 bg-transparent font-mono text-xs text-white focus:outline-none placeholder-slate-500"
                    />
                    {isRunningCmd ? (
                      <button
                        type="button"
                        onClick={handleStopTerminalCommand}
                        className="px-2.5 py-1 rounded bg-red-600 hover:bg-red-500 text-white text-[11px] font-bold flex items-center gap-1"
                      >
                        <Square className="w-3 h-3 fill-white" />
                        <span>Stop</span>
                      </button>
                    ) : (
                      <button
                        type="submit"
                        disabled={!terminalCmdInput.trim()}
                        className="px-2.5 py-1 rounded bg-purple-600 hover:bg-purple-500 text-white text-[11px] font-bold disabled:opacity-40"
                      >
                        Run
                      </button>
                    )}
                  </form>
                )}
              </div>
            )}

            {/* WORKSPACE CHAT COMPOSER */}
            {workspaceTab === "chat" && (
              <div
                className={`p-3 sm:p-4 border-t shrink-0 ${
                  isDarkMode ? "bg-[#070a14] border-slate-800/80" : "bg-white border-slate-200"
                }`}
              >
                <div className="max-w-3xl mx-auto">
                  <div className="codex-animated-border-wrapper">
                    <div
                      className={`rounded-[1.4rem] p-2.5 sm:p-3 transition-colors flex flex-col justify-between ${
                        isDarkMode ? "bg-[#0b0f1f]" : "bg-white"
                      }`}
                    >
                      <textarea
                        ref={textareaRef}
                        rows={1}
                        value={promptInput}
                        onChange={(e) => setPromptInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault();
                            handleExecutePrompt(promptInput);
                          }
                        }}
                        placeholder="Tell Adi Codex what to add, fix, or change..."
                        className={`w-full bg-transparent border-0 resize-none text-xs sm:text-sm leading-relaxed focus:outline-none placeholder-slate-400 max-h-32 ${
                          isDarkMode ? "text-white" : "text-slate-900"
                        }`}
                      />

                      {attachments.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 my-2">
                          {attachments.map((att) => {
                            const isImg = att.type?.startsWith("image/");
                            const isVid = att.type?.startsWith("video/");
                            return (
                              <div
                                key={att.id}
                                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-medium border ${
                                  isDarkMode
                                    ? "bg-slate-900 border-slate-800 text-slate-300"
                                    : "bg-slate-100 border-slate-200 text-slate-700"
                                }`}
                              >
                                {isImg && att.dataUrl ? (
                                  <img
                                    src={att.dataUrl}
                                    alt={att.name}
                                    className="w-5 h-5 rounded object-cover shrink-0"
                                  />
                                ) : isVid ? (
                                  <Video className="w-3.5 h-3.5 text-purple-500 shrink-0" />
                                ) : (
                                  <FileText className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                                )}
                                <span className="max-w-[130px] truncate">{att.name}</span>
                                <button
                                  onClick={() => setAttachments((prev) => prev.filter((a) => a.id !== att.id))}
                                  className="text-slate-400 hover:text-red-500 ml-0.5"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      <div className="flex items-center justify-between pt-2 border-t border-slate-500/10 mt-1">
                        <div className="flex items-center gap-2 relative">
                          <button
                            onClick={() => setIsPlusMenuOpen(!isPlusMenuOpen)}
                            className={`w-8 h-8 rounded-full flex items-center justify-center transition-all ${
                              isDarkMode
                                ? "bg-slate-800 hover:bg-slate-700 text-slate-300"
                                : "bg-slate-100 hover:bg-slate-200 text-slate-700"
                            }`}
                          >
                            <Plus className="w-4 h-4" />
                          </button>

                          <AnimatePresence>
                            {isPlusMenuOpen && (
                              <motion.div
                                initial={{ opacity: 0, y: 10, scale: 0.95 }}
                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                exit={{ opacity: 0, y: 10, scale: 0.95 }}
                                className={`absolute left-0 bottom-full mb-2 w-52 rounded-2xl shadow-2xl border p-1.5 z-40 ${
                                  isDarkMode
                                    ? "bg-[#0d1224] border-slate-800 text-slate-200"
                                    : "bg-white border-slate-200 text-slate-800"
                                }`}
                              >
                                <button
                                  onClick={() => {
                                    setIsPlusMenuOpen(false);
                                    photoInputRef.current?.click();
                                  }}
                                  className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-xl hover:bg-slate-500/10"
                                >
                                  <ImageIcon className="w-4 h-4 text-purple-500" />
                                  <span>Photos &amp; Videos</span>
                                </button>
                                <button
                                  onClick={() => {
                                    setIsPlusMenuOpen(false);
                                    fileInputRef.current?.click();
                                  }}
                                  className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-xl hover:bg-slate-500/10"
                                >
                                  <FileCode className="w-4 h-4 text-pink-500" />
                                  <span>Upload from files</span>
                                </button>
                                <button
                                  onClick={() => {
                                    setIsPlusMenuOpen(false);
                                    setIsGithubModalOpen(true);
                                  }}
                                  className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-xl hover:bg-slate-500/10"
                                >
                                  <Github className="w-4 h-4 text-amber-500" />
                                  <span>Import from GitHub</span>
                                </button>
                              </motion.div>
                            )}
                          </AnimatePresence>

                          <span className={`text-[10px] font-bold uppercase tracking-wider ${mutedText}`}>
                            {selectedMode}
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            onClick={handleToggleMic}
                            className={`w-8 h-8 rounded-full flex items-center justify-center transition-all ${
                              isRecording
                                ? "bg-red-500 text-white animate-pulse"
                                : isDarkMode
                                ? "bg-slate-800 hover:bg-slate-700 text-slate-300"
                                : "bg-slate-100 hover:bg-slate-200 text-slate-700"
                            }`}
                          >
                            <Mic className="w-4 h-4" />
                          </button>

                          {isGenerating ? (
                            <button
                              onClick={handleStopGeneration}
                              className="w-8 h-8 rounded-full bg-red-600 text-white flex items-center justify-center shadow"
                            >
                              <Square className="w-3.5 h-3.5 fill-white" />
                            </button>
                          ) : (
                            <button
                              onClick={() => handleExecutePrompt(promptInput)}
                              disabled={(!promptInput.trim() && attachments.length === 0) || isReadingAttachments}
                              className="w-8 h-8 rounded-full bg-gradient-to-tr from-blue-600 to-pink-500 disabled:opacity-40 text-white flex items-center justify-center shadow transition-all active:scale-95"
                            >
                              <Send className="w-3.5 h-3.5 ml-0.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* THREE WORKSPACE TABS: CHAT / CODE / PREVIEW */}
            <div
              className={`h-12 px-4 border-t flex items-center justify-center gap-2 shrink-0 z-20 ${
                isDarkMode ? "bg-[#090d1c] border-slate-800" : "bg-slate-100 border-slate-200"
              }`}
            >
              <button
                onClick={() => setWorkspaceTab("chat")}
                className={`flex items-center gap-1.5 px-5 py-2 rounded-full text-xs font-bold transition-all ${
                  workspaceTab === "chat"
                    ? "bg-gradient-to-r from-blue-600 to-purple-600 text-white shadow-lg shadow-purple-500/20"
                    : isDarkMode
                    ? "text-slate-400 hover:text-white"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Chat</span>
              </button>

              <button
                onClick={() => {
                  setWorkspaceTab("code");
                  const projectFiles = activeProject?.files || {};
                  const f =
                    (selectedFile && projectFiles[selectedFile] !== undefined ? selectedFile : "") ||
                    (activeProject?.activeFilePath && projectFiles[activeProject.activeFilePath] !== undefined
                      ? activeProject.activeFilePath
                      : "") ||
                    Object.keys(projectFiles)[0] ||
                    "";
                  if (f && projectFiles[f] !== undefined) {
                    setSelectedFile(f);
                    setCodeEditorContent(projectFiles[f]);
                  } else {
                    setSelectedFile("");
                    setCodeEditorContent("");
                  }
                }}
                className={`flex items-center gap-1.5 px-5 py-2 rounded-full text-xs font-bold transition-all ${
                  workspaceTab === "code"
                    ? "bg-gradient-to-r from-purple-600 to-pink-600 text-white shadow-lg shadow-pink-500/20"
                    : isDarkMode
                    ? "text-slate-400 hover:text-white"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Code2 className="w-3.5 h-3.5" />
                <span>Code</span>
              </button>

              <button
                onClick={() => setWorkspaceTab("preview")}
                className={`flex items-center gap-1.5 px-5 py-2 rounded-full text-xs font-bold transition-all ${
                  workspaceTab === "preview"
                    ? "bg-gradient-to-r from-pink-600 to-amber-500 text-white shadow-lg shadow-amber-500/20"
                    : isDarkMode
                    ? "text-slate-400 hover:text-white"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Preview</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* FUNCTIONAL SIDEBAR DRAWER */}
      <AnimatePresence>
        {isSidebarOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsSidebarOpen(false)}
              className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50"
            />

            <motion.div
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ type: "spring", damping: 25, stiffness: 300 }}
              className={`fixed top-0 left-0 bottom-0 w-[280px] sm:w-[320px] z-50 shadow-2xl flex flex-col justify-between border-r ${
                isDarkMode
                  ? "bg-[#090d1c] border-slate-800 text-white"
                  : "bg-white border-slate-200 text-slate-900"
              }`}
            >
              <div className="p-4 border-b border-slate-500/15 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-7 h-7 flex items-center justify-center shrink-0">
                    <img src="/Codex.svg" className="w-full h-full object-contain" alt="Codex" />
                  </div>
                  <span className="font-extrabold text-lg bg-gradient-to-r from-blue-600 via-purple-600 to-pink-500 bg-clip-text text-transparent">
                    Adi Codex
                  </span>
                </div>
                <button
                  onClick={() => setIsSidebarOpen(false)}
                  className={`p-1.5 rounded-lg hover:bg-slate-500/10 ${mutedText}`}
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-6">
                <div className="space-y-1">
                  <div className={`text-[11px] font-bold uppercase tracking-wider px-3 py-1 ${mutedText}`}>
                    BUILD
                  </div>
                  <button
                    onClick={() => {
                      setActiveId(null);
                      setIsSidebarOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold transition-colors ${
                      !activeProject
                        ? "bg-purple-600 text-white font-bold"
                        : isDarkMode
                        ? "hover:bg-slate-500/10 text-slate-200"
                        : "hover:bg-slate-100 text-slate-800"
                    }`}
                  >
                    <Plus className="w-4 h-4 text-pink-400" />
                    <span>+ New App</span>
                  </button>

                  <button
                    onClick={() => {
                      setIsSidebarOpen(false);
                      setAuxScreenType("my_apps");
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold transition-colors ${
                      isDarkMode ? "hover:bg-slate-500/10 text-slate-200" : "hover:bg-slate-100 text-slate-800"
                    }`}
                  >
                    <Layers className="w-4 h-4 text-blue-500" />
                    <span>My Apps</span>
                  </button>

                  <button
                    onClick={() => {
                      setIsSidebarOpen(false);
                      setAuxScreenType("android_apps");
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold transition-colors ${
                      isDarkMode ? "hover:bg-slate-500/10 text-slate-200" : "hover:bg-slate-100 text-slate-800"
                    }`}
                  >
                    <Smartphone className="w-4 h-4 text-emerald-500" />
                    <span>Android Apps</span>
                  </button>
                </div>

                <div className="space-y-1">
                  <div className={`text-[11px] font-bold uppercase tracking-wider px-3 py-1 ${mutedText}`}>
                    MANAGE
                  </div>
                  <button
                    onClick={() => {
                      setIsSidebarOpen(false);
                      setAuxScreenType("dashboard");
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold transition-colors ${
                      isDarkMode ? "hover:bg-slate-500/10 text-slate-200" : "hover:bg-slate-100 text-slate-800"
                    }`}
                  >
                    <LayoutDashboard className="w-4 h-4 text-cyan-500" />
                    <span>Dashboard</span>
                  </button>

                  <button
                    onClick={() => {
                      setIsSidebarOpen(false);
                      setAuxScreenType("docs");
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold transition-colors ${
                      isDarkMode ? "hover:bg-slate-500/10 text-slate-200" : "hover:bg-slate-100 text-slate-800"
                    }`}
                  >
                    <BookOpen className="w-4 h-4 text-amber-500" />
                    <span>Documentation</span>
                  </button>
                </div>
              </div>

              <div className="p-3 border-t border-slate-500/15 space-y-3 shrink-0">
                <div className="grid grid-cols-4 gap-1.5">
                  <button
                    onClick={() => {
                      setIsSidebarOpen(false);
                      setAuxScreenType("my_apps");
                    }}
                    className="flex flex-col items-center justify-center p-2 rounded-xl hover:bg-slate-500/10 transition-colors group"
                    title="Projects"
                  >
                    <div className="w-7 h-7 rounded-lg bg-blue-500/15 text-blue-500 flex items-center justify-center mb-1 group-hover:scale-110 transition-transform">
                      <FolderOpen className="w-4 h-4" />
                    </div>
                    <span className={`text-[10px] ${mutedText}`}>Projects</span>
                  </button>

                  <button
                    onClick={() => {
                      setIsSidebarOpen(false);
                      setIsSettingsOpen(true);
                    }}
                    className="flex flex-col items-center justify-center p-2 rounded-xl hover:bg-slate-500/10 transition-colors group"
                    title="Settings"
                  >
                    <div className="w-7 h-7 rounded-lg bg-purple-500/15 text-purple-500 flex items-center justify-center mb-1 group-hover:scale-110 transition-transform">
                      <SettingsIcon className="w-4 h-4" />
                    </div>
                    <span className={`text-[10px] ${mutedText}`}>Settings</span>
                  </button>

                  <button
                    onClick={() => {
                      setIsSidebarOpen(false);
                      setAuxScreenType("search");
                    }}
                    className="flex flex-col items-center justify-center p-2 rounded-xl hover:bg-slate-500/10 transition-colors group"
                    title="Search"
                  >
                    <div className="w-7 h-7 rounded-lg bg-pink-500/15 text-pink-500 flex items-center justify-center mb-1 group-hover:scale-110 transition-transform">
                      <Search className="w-4 h-4" />
                    </div>
                    <span className={`text-[10px] ${mutedText}`}>Search</span>
                  </button>

                  <button
                    onClick={() => {
                      setIsSidebarOpen(false);
                      setAuxScreenType("api_key");
                    }}
                    className="flex flex-col items-center justify-center p-2 rounded-xl hover:bg-slate-500/10 transition-colors group"
                    title="API Keys"
                  >
                    <div className="w-7 h-7 rounded-lg bg-amber-500/15 text-amber-500 flex items-center justify-center mb-1 group-hover:scale-110 transition-transform">
                      <Key className="w-4 h-4" />
                    </div>
                    <span className={`text-[10px] ${mutedText}`}>API Keys</span>
                  </button>
                </div>

                <button
                  onClick={onClose}
                  className={`w-full flex items-center justify-center gap-2 p-2.5 rounded-xl border text-xs font-bold transition-colors ${
                    isDarkMode
                      ? "border-slate-700/60 hover:bg-slate-800 text-slate-200"
                      : "border-slate-300 hover:bg-slate-100 text-slate-800"
                  }`}
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Back to Adi AI</span>
                </button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* SETTINGS MODAL */}
      <CodexSettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        settings={settings}
        onUpdateSettings={(newVals) => {
          const updated = { ...settings, ...newVals };
          setSettings(updated);
          saveCodexSettings(updated, user?.uid);
        }}
        activeProject={activeProject}
        onUpdateProject={(updatedFields) => {
          updateActiveProject(updatedFields);
          if (activeProject && (updatedFields.secrets !== undefined || updatedFields.isPublic !== undefined)) {
            syncProjectToSandbox(
              { ...activeProject, ...updatedFields },
              false
            );
          }
        }}
        onRestoreVersion={handleRestoreVersion}
        isDarkMode={isDarkMode}
      />

      {/* AUXILIARY SCREENS */}
      {auxScreenType && (
        <CodexAuxScreens
          type={auxScreenType}
          isOpen={Boolean(auxScreenType)}
          onClose={() => setAuxScreenType(null)}
          projects={projects}
          onOpenProject={(id) => {
            setActiveId(id);
            setAuxScreenType(null);
            const target = projects.find((p) => p.id === id);
            if (target) {
              syncProjectToSandbox(target, true);
            }
          }}
          onDeleteProject={(id) => {
            setProjects((prev) => prev.filter((p) => p.id !== id));
            deleteCloudProject(user?.uid, id);
            if (activeProjectId === id) setActiveId(null);
          }}
          onRenameProject={(id, newName) => {
            setProjects((prev) =>
              prev.map((p) => (p.id === id ? { ...p, name: newName, updatedAt: Date.now() } : p))
            );
          }}
          isDarkMode={isDarkMode}
          onNewApp={() => {
            setActiveId(null);
            setAuxScreenType(null);
          }}
        />
      )}
    </div>
  );
}