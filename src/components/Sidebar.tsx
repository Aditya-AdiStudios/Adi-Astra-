import React, { useState, useRef, useEffect, useCallback, useMemo } from "react";
import {
  X,
  MessageSquare,
  Trash2,
  User,
  ChevronRight,
  ChevronDown,
  Pencil,
  Search,
  Clock,
  Plug,
  Pin,
  PinOff,
  Edit2,
  Share2,
  Check,
  Settings,
  Sparkles,
  Plus,
  Image as ImageIcon,
  Bot,
  Box,
  Archive,
  ArchiveRestore,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { ChatSession, SavedAnswer, AdiPersona } from "../types";
import { getAllPersonas, getActivePersonaId, setActivePersonaId } from "../services/personas";
import { AdiLogo } from "./AdiLogo";
import {
  loadCodexMode,
  loadImageStudioModal,
  loadProfileMenu,
  loadSettingsModal,
  loadThreeDStudioModal,
} from "../utils/panelPreload";
import { PWAInstallButton } from "./PWAInstallButton";

interface SidebarProps {
  isOpen: boolean;
  isLargeScreen: boolean;
  dragOffset?: number;
  onClose: () => void;
  sessions: ChatSession[];
  savedAnswers?: SavedAnswer[];
  onNewChat: () => void;
  onOpenPlugins?: () => void;
  onSelectSession: (id: string) => void;
  activeSessionId?: string;
  onDeleteSession: (id: string) => void;
  onRenameSession?: (id: string, newTitle: string) => void;
  onTogglePinSession?: (id: string) => void;
  onArchiveSession?: (id: string) => void;
  onUnarchiveSession?: (id: string) => void;
  onOpenSettings: () => void;
  onOpenApiKey?: () => void;
  currentTheme?: "dark" | "light" | "system";
  onThemeChange?: (theme: "dark" | "light" | "system") => void;
  model?: "auto" | "flash" | "standard" | "pro";
  onModelChange?: (model: "auto" | "flash" | "standard" | "pro") => void;
  puterModel?: string;
  onPuterModelChange?: (model: string) => void;
  onEnterCodex: () => void;
  isDeveloper?: boolean;
  onOpenDeveloperMode?: () => void;
  isDarkMode?: boolean;
  user?: any;
  onOpenProfile?: () => void;
  onShareSession?: (session: ChatSession) => void;
  onTemporaryChat?: () => void;
  onOpenPersonaStudio?: () => void;
  onOpenGallery?: () => void;
  onOpenAgentsHub?: () => void;
  onOpenThreeDStudio?: () => void;
  onOpenImageStudio?: () => void;
}

const ANON_USER_TAG_KEY = "adi_anon_user_tag";

function getOrCreateAnonTag(): string {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      const existing = window.localStorage.getItem(ANON_USER_TAG_KEY);
      if (existing && /^[a-z0-9]{6}$/i.test(existing)) {
        return existing;
      }
      let generated = "";
      if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
        const bytes = new Uint8Array(6);
        crypto.getRandomValues(bytes);
        const alphabet = "0123456789abcdefghijklmnopqrstuvwxyz";
        for (let i = 0; i < 6; i++) {
          generated += alphabet[bytes[i] % alphabet.length];
        }
      } else {
        generated = Math.random().toString(36).slice(2, 8).padEnd(6, "0");
      }
      window.localStorage.setItem(ANON_USER_TAG_KEY, generated);
      return generated;
    }
  } catch {
    // ignore storage errors
  }
  return "1a5hj6";
}

function getGuestOrUserDisplayName(user: any, anonTag: string): string {
  const displayName = typeof user?.displayName === "string" ? user.displayName.trim() : "";
  if (displayName) return displayName;
  if (user?.uid) {
    const shortUid = String(user.uid).replace(/[^a-z0-9]/gi, "").slice(0, 6) || anonTag;
    return `Adi AI user ${shortUid}...`;
  }
  return `Adi AI user ${anonTag}...`;
}

function computeSessionDisplayTitle(session: ChatSession): string {
  if (
    session.title &&
    session.title !== "New Chat" &&
    session.title !== "New Conversation" &&
    session.title !== "Untitled Chat"
  ) {
    return session.title;
  }
  const firstUserMsg = (session.messages || []).find(
    (m) =>
      m.role === "user" &&
      ((m.content && m.content.trim()) ||
        (m.attachments && m.attachments.length > 0))
  );
  if (firstUserMsg && firstUserMsg.content && firstUserMsg.content.trim()) {
    const text = firstUserMsg.content.trim();
    return text.length > 28 ? text.slice(0, 28) + "..." : text;
  }
  if (
    firstUserMsg &&
    firstUserMsg.attachments &&
    firstUserMsg.attachments.length > 0
  ) {
    return "Media Conversation";
  }
  return "Conversation";
}

function Sidebar({
  isOpen,
  isLargeScreen,
  dragOffset,
  onClose,
  sessions,
  onNewChat,
  onOpenPlugins,
  onSelectSession,
  activeSessionId,
  onDeleteSession,
  onRenameSession,
  onTogglePinSession,
  onArchiveSession,
  onUnarchiveSession,
  onOpenSettings,
  onEnterCodex,
  isDarkMode = false,
  user,
  onOpenProfile,
  onShareSession,
  onTemporaryChat,
  onOpenPersonaStudio,
  onOpenGallery,
  onOpenAgentsHub,
  onOpenThreeDStudio,
  onOpenImageStudio,
}: SidebarProps) {
  // Personas state
  const [personas, setPersonas] = useState<AdiPersona[]>(() => getAllPersonas());
  const [activePersonaId, setActivePersonaIdState] = useState<string>(() => getActivePersonaId());
  const [isPersonasExpanded, setIsPersonasExpanded] = useState<boolean>(false);

  useEffect(() => {
    const handleUpdate = () => {
      setPersonas(getAllPersonas());
      setActivePersonaIdState(getActivePersonaId());
    };
    window.addEventListener("adi-persona-changed", handleUpdate);
    window.addEventListener("adi-personas-updated", handleUpdate);
    return () => {
      window.removeEventListener("adi-persona-changed", handleUpdate);
      window.removeEventListener("adi-personas-updated", handleUpdate);
    };
  }, []);

  const activePersona = useMemo(() => {
    return personas.find((p) => p.id === activePersonaId) || personas[0];
  }, [personas, activePersonaId]);

  // Search state
  const [isSearching, setIsSearching] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  // Long press / Action popup & Archive modal state
  const [actionSession, setActionSession] = useState<ChatSession | null>(null);
  const [renamingSession, setRenamingSession] = useState<ChatSession | null>(null);
  const [renameInput, setRenameInput] = useState("");
  const [showArchivedModal, setShowArchivedModal] = useState(false);
  const [isDrawerMoving, setIsDrawerMoving] = useState(false);
  const longPressTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const isLongPressTriggeredRef = useRef(false);

  // Clear timer helper
  const cancelLongPress = useCallback(() => {
    if (longPressTimeoutRef.current) {
      clearTimeout(longPressTimeoutRef.current);
      longPressTimeoutRef.current = null;
    }
  }, []);

  const handleStartPress = useCallback((session: ChatSession) => {
    cancelLongPress();
    isLongPressTriggeredRef.current = false;
    longPressTimeoutRef.current = setTimeout(() => {
      isLongPressTriggeredRef.current = true;
      setActionSession(session);
    }, 500);
  }, [cancelLongPress]);

  const handleEndPress = useCallback(() => {
    cancelLongPress();
  }, [cancelLongPress]);

  const handleSessionClick = useCallback((session: ChatSession) => {
    if (isLongPressTriggeredRef.current) {
      isLongPressTriggeredRef.current = false;
      return;
    }
    onSelectSession(session.id);
    if (!isLargeScreen) {
      onClose();
    }
  }, [onSelectSession, isLargeScreen, onClose]);

  // Rename commit
  const handleRenameSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (renamingSession && renameInput.trim() && onRenameSession) {
      onRenameSession(renamingSession.id, renameInput.trim());
    }
    setRenamingSession(null);
    setRenameInput("");
  };

  // Stable anonymous tag for signed-out display name
  const anonTag = useMemo(() => getOrCreateAnonTag(), []);
  const accountDisplayName = useMemo(
    () => getGuestOrUserDisplayName(user, anonTag),
    [user, anonTag]
  );

  // Filter & sort visible sessions with high-performance light scan and precomputed titles
  const visibleSessions = useMemo(() => {
    if (!sessions || sessions.length === 0) return [];

    const q = searchQuery.toLowerCase().trim();
    const list = sessions.filter(
      (s) => s && !s.isTemporary && !s.isArchived && s.messages && s.messages.length > 0
    );

    const filtered = q
      ? list.filter((s) => {
          if (s.title && s.title.toLowerCase().includes(q)) return true;
          // Only check last 2 messages for search
          const lastMsgs = s.messages.slice(-2);
          return lastMsgs.some((m) => m.content && m.content.toLowerCase().includes(q));
        })
      : list;

    const sorted = [...filtered].sort((a, b) => {
      if (a.isPinned && !b.isPinned) return -1;
      if (!a.isPinned && b.isPinned) return 1;
      const timeA = typeof a.updatedAt === "number" ? a.updatedAt : (a.updatedAt ? new Date(a.updatedAt).getTime() : 0);
      const timeB = typeof b.updatedAt === "number" ? b.updatedAt : (b.updatedAt ? new Date(b.updatedAt).getTime() : 0);
      return timeB - timeA;
    });

    // Limit to top 50 recent items and precompute titles once per sessions/search change
    return sorted.slice(0, 50).map((session) => ({
      session,
      title: computeSessionDisplayTitle(session),
    }));
  }, [sessions, searchQuery]);

  // Archived sessions for ChatGPT-style Archive manager
  const archivedSessions = useMemo(() => {
    if (!sessions || sessions.length === 0) return [];
    return sessions
      .filter((s) => s && !s.isTemporary && Boolean(s.isArchived))
      .sort((a, b) => {
        const timeA = typeof a.updatedAt === "number" ? a.updatedAt : (a.updatedAt ? new Date(a.updatedAt).getTime() : 0);
        const timeB = typeof b.updatedAt === "number" ? b.updatedAt : (b.updatedAt ? new Date(b.updatedAt).getTime() : 0);
        return timeB - timeA;
      })
      .map((session) => ({
        session,
        title: computeSessionDisplayTitle(session),
      }));
  }, [sessions]);

  const getSessionDisplayTitle = computeSessionDisplayTitle;

  // Close on Escape
  useEffect(() => {
    if (!isOpen && !showArchivedModal) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (actionSession) setActionSession(null);
        else if (renamingSession) setRenamingSession(null);
        else if (showArchivedModal) setShowArchivedModal(false);
        else onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose, actionSession, renamingSession, showArchivedModal]);

  return (
    <>
      {/* Dimmed backdrop covering the remainder of the mobile screen (~18%) */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            onClick={onClose}
            style={{ willChange: "opacity" }}
            className="fixed inset-0 bg-black/55 z-40 lg:hidden"
          >
            {/* Close 'X' button visible on the dark backdrop area at top right like in screenshot */}
            <button
              onClick={(e) => {
                e.stopPropagation();
                onClose();
              }}
              className="absolute top-4 right-4 p-2.5 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
              aria-label="Close sidebar"
            >
              <X className="w-5 h-5 text-white" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Slide-over Drawer: Occupies more than half mobile screen (~82% width) with rounded-r-[32px] */}
      <motion.aside
        initial={false}
        animate={{
          x: isLargeScreen
            ? isOpen
              ? 0
              : -360
            : dragOffset !== undefined
            ? dragOffset
            : isOpen
            ? 0
            : "-100%",
          opacity: 1,
        }}
        transition={{
          type: dragOffset !== undefined ? false : "tween",
          ease: [0.22, 1, 0.36, 1],
          duration: 0.24,
        }}
        onAnimationStart={() => setIsDrawerMoving(true)}
        onAnimationComplete={() => setIsDrawerMoving(false)}
        transformTemplate={(_latest, generated) =>
          isOpen && !isDrawerMoving && dragOffset === undefined
            ? "none"
            : generated
        }
        style={{
          willChange: isDrawerMoving || dragOffset !== undefined ? "transform" : "auto",
        }}
        className="fixed inset-y-0 left-0 z-50 flex flex-col justify-between w-[82vw] sm:w-[360px] max-w-[385px] bg-[#fbfbfe] dark:bg-[#12141a] rounded-r-[32px] sm:rounded-r-[36px] shadow-[0_10px_40px_rgba(0,0,0,0.35)] border-r border-gray-200/60 dark:border-gray-800/80 overflow-hidden select-none antialiased"
      >
        {/* Top Header with fluid pastel rainbow watercolor background */}
        <div
          className="relative px-5 pt-6 pb-6 overflow-hidden border-b border-gray-100/90 dark:border-gray-800/80"
          style={{
            background:
              "linear-gradient(135deg, rgba(186, 230, 253, 0.5) 0%, rgba(245, 208, 254, 0.5) 45%, rgba(254, 240, 138, 0.45) 100%), #ffffff",
          }}
        >
          {/* Subtle overlay for dark mode contrast */}
          <div className="absolute inset-0 bg-white/30 dark:bg-gray-950/75 pointer-events-none" />

          <div className="relative z-10 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 flex items-center justify-center shrink-0">
                <AdiLogo state="full" className="w-full h-full object-contain" />
              </div>
              <div className="flex flex-col">
                <span
                  className="font-black text-2xl tracking-tight leading-none"
                  style={{
                    backgroundImage:
                      "linear-gradient(to right, #0052D4, #7C3AED, #FF1493)",
                    WebkitBackgroundClip: "text",
                    WebkitTextFillColor: "transparent",
                    color: "transparent",
                  }}
                >
                  Adi AI
                </span>
                <span
                  className="text-[10px] font-extrabold tracking-widest mt-1.5 uppercase leading-none"
                  style={{
                    backgroundImage:
                      "linear-gradient(to right, #0044EE, #4F46E5, #9333EA, #E11D48, #FF1493)",
                    WebkitBackgroundClip: "text",
                    WebkitTextFillColor: "transparent",
                    color: "transparent",
                  }}
                >
                  THINK • CHAT • CREATE
                </span>
              </div>
            </div>

            {/* Down chevron icon like in screenshot */}
            <div className="text-gray-800 dark:text-gray-200 pr-1">
              <ChevronDown className="w-5 h-5" />
            </div>
          </div>
        </div>

        {/* Scrollable Center Content */}
        <div className="flex-1 overflow-y-auto chat-scroll px-3 py-2 space-y-2">
          {/* Top Options without boxes */}
          <div className="space-y-0.5">
            {/* New Chat */}
            <button
              onClick={() => {
                onNewChat();
                if (!isLargeScreen) onClose();
              }}
              className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl hover:bg-gray-200/50 dark:hover:bg-gray-800/60 transition-colors text-left cursor-pointer group"
            >
              <Pencil className="w-5 h-5 text-gray-600 dark:text-gray-300 group-hover:text-blue-600 transition-colors shrink-0" />
              <span className="text-[15px] font-medium text-gray-800 dark:text-gray-200 flex-1">
                New Chat
              </span>
            </button>

            {/* Search Chat */}
            <button
              onClick={() => setIsSearching((prev) => !prev)}
              className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl hover:bg-gray-200/50 dark:hover:bg-gray-800/60 transition-colors text-left cursor-pointer group"
            >
              <Search className="w-5 h-5 text-gray-600 dark:text-gray-300 group-hover:text-blue-600 transition-colors shrink-0" />
              <span className="text-[15px] font-medium text-gray-800 dark:text-gray-200 flex-1">
                Search Chat
              </span>
            </button>

            {/* Search Input Filter */}
            {isSearching && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                className="px-2 py-1"
              >
                <div className="relative flex items-center">
                  <input
                    type="text"
                    autoFocus
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search recent conversations..."
                    className="w-full pl-8 pr-8 py-2 rounded-xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/50 dark:bg-blue-950/20 text-xs text-gray-800 dark:text-gray-100 placeholder:text-gray-400 focus:outline-none"
                  />
                  <Search className="w-3.5 h-3.5 text-blue-500 absolute left-2.5 pointer-events-none" />
                  {searchQuery && (
                    <button
                      onClick={() => setSearchQuery("")}
                      className="absolute right-2.5 p-0.5 text-gray-400 hover:text-gray-600"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </motion.div>
            )}

            {/* Temporary Chat */}
            <button
              onClick={() => {
                if (onTemporaryChat) onTemporaryChat();
                else onNewChat();
                if (!isLargeScreen) onClose();
              }}
              className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl hover:bg-gray-200/50 dark:hover:bg-gray-800/60 transition-colors text-left cursor-pointer group"
            >
              <Clock className="w-5 h-5 text-gray-600 dark:text-gray-300 group-hover:text-blue-600 transition-colors shrink-0" />
              <span className="text-[15px] font-medium text-gray-800 dark:text-gray-200 flex-1">
                Temporary Chat
              </span>
            </button>

            {/* Connectors */}
            <button
              onClick={() => {
                if (onOpenPlugins) onOpenPlugins();
                if (!isLargeScreen) onClose();
              }}
              className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl hover:bg-gray-200/50 dark:hover:bg-gray-800/60 transition-colors text-left cursor-pointer group"
            >
              <Plug className="w-5 h-5 text-gray-600 dark:text-gray-300 group-hover:text-blue-600 transition-colors shrink-0" />
              <span className="text-[15px] font-medium text-gray-800 dark:text-gray-200 flex-1">
                Connectors
              </span>
            </button>

            {/* Agents & Tools Hub */}
            <button
              onClick={() => {
                if (onOpenAgentsHub) onOpenAgentsHub();
                else window.dispatchEvent(new CustomEvent("adi-open-agents-hub"));
                if (!isLargeScreen) onClose();
              }}
              className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl hover:bg-gray-200/50 dark:hover:bg-gray-800/60 transition-colors text-left cursor-pointer group"
            >
              <Bot className="w-5 h-5 text-gray-600 dark:text-gray-300 group-hover:text-blue-600 transition-colors shrink-0" />
              <span className="text-[15px] font-medium text-gray-800 dark:text-gray-200 flex-1">
                Agents &amp; Tools
              </span>
            </button>

            {/* Gallery / Media Library Option */}
            <button
              onClick={() => {
                if (onOpenGallery) onOpenGallery();
                if (!isLargeScreen) onClose();
              }}
              className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl hover:bg-gray-200/50 dark:hover:bg-gray-800/60 transition-colors text-left cursor-pointer group"
            >
              <div className="w-7 h-7 rounded-xl bg-gradient-to-tr from-pink-500 via-rose-500 to-amber-400 p-[1.5px] flex items-center justify-center text-white shadow-md shadow-pink-500/20 group-hover:scale-105 transition-transform shrink-0">
                <div className="w-full h-full rounded-[10px] bg-[#fbfbfe] dark:bg-[#12141a] flex items-center justify-center">
                  <ImageIcon className="w-3.5 h-3.5 text-pink-500" />
                </div>
              </div>
              <div className="flex-1 min-w-0 flex items-center justify-between">
                <span className="text-[15px] font-medium text-gray-800 dark:text-gray-200">
                  Gallery
                </span>
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-pink-500/15 text-pink-600 dark:text-pink-400 border border-pink-500/20">
                  Library
                </span>
              </div>
            </button>

            {/* Image Studio Button */}
            <button
              onPointerEnter={() => { void loadImageStudioModal().catch(() => {}); }}
              onPointerDown={() => { void loadImageStudioModal().catch(() => {}); }}
              onFocus={() => { void loadImageStudioModal().catch(() => {}); }}
              onClick={() => {
                if (onOpenImageStudio) onOpenImageStudio();
                else window.dispatchEvent(new CustomEvent("adi-open-image-studio"));
                if (!isLargeScreen) onClose();
              }}
              className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl hover:bg-gray-200/50 dark:hover:bg-gray-800/60 transition-colors text-left cursor-pointer group"
            >
              <div className="w-7 h-7 rounded-xl bg-gradient-to-tr from-blue-500 to-indigo-600 p-[1.5px] flex items-center justify-center text-white shadow-md shadow-blue-500/20 group-hover:scale-105 transition-transform shrink-0">
                <div className="w-full h-full rounded-[10px] bg-[#fbfbfe] dark:bg-[#12141a] flex items-center justify-center">
                  <ImageIcon className="w-3.5 h-3.5 text-blue-500" />
                </div>
              </div>
              <div className="flex-1 min-w-0 flex items-center justify-between">
                <span className="text-[15px] font-medium text-gray-800 dark:text-gray-200">
                  Image Studio
                </span>
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-blue-500/15 text-blue-600 dark:text-blue-400 border border-blue-500/20">
                  FLUX.2
                </span>
              </div>
            </button>

            {/* 3D Studio Button */}
            <button
              onPointerEnter={() => { void loadThreeDStudioModal().catch(() => {}); }}
              onPointerDown={() => { void loadThreeDStudioModal().catch(() => {}); }}
              onFocus={() => { void loadThreeDStudioModal().catch(() => {}); }}
              onClick={() => {
                if (onOpenThreeDStudio) onOpenThreeDStudio();
                else window.dispatchEvent(new CustomEvent("adi-open-3d-studio"));
                if (!isLargeScreen) onClose();
              }}
              className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl hover:bg-gray-200/50 dark:hover:bg-gray-800/60 transition-colors text-left cursor-pointer group"
            >
              <div className="w-7 h-7 rounded-xl bg-gradient-to-tr from-cyan-500 to-blue-600 p-[1.5px] flex items-center justify-center text-white shadow-md shadow-cyan-500/20 group-hover:scale-105 transition-transform shrink-0">
                <div className="w-full h-full rounded-[10px] bg-[#fbfbfe] dark:bg-[#12141a] flex items-center justify-center">
                  <Box className="w-3.5 h-3.5 text-cyan-500" />
                </div>
              </div>
              <div className="flex-1 min-w-0 flex items-center justify-between">
                <span className="text-[15px] font-medium text-gray-800 dark:text-gray-200">
                  Astra 3D Ultra
                </span>
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-cyan-500/15 text-cyan-600 dark:text-cyan-400 border border-cyan-500/20">
                  3D Ultra
                </span>
              </div>
            </button>

            {/* Persona Studio Button */}
            <button
              onClick={() => {
                if (onOpenPersonaStudio) onOpenPersonaStudio();
                if (!isLargeScreen) onClose();
              }}
              className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl hover:bg-gray-200/50 dark:hover:bg-gray-800/60 transition-colors text-left cursor-pointer group"
            >
              <img
                src="/spark-logo.svg"
                alt="Adi Spark"
                className="w-5 h-5 object-contain group-hover:scale-110 transition-transform shrink-0"
              />
              <div className="flex-1 min-w-0 flex items-center justify-between">
                <span className="text-[15px] font-medium text-gray-800 dark:text-gray-200">
                  Persona Studio
                </span>
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-purple-500/15 text-purple-600 dark:text-purple-400 border border-purple-500/20">
                  Studio
                </span>
              </div>
            </button>
          </div>

          {/* PERSONAS Header & Switcher */}
          <div className="pt-2 pb-0.5 px-1">
            <div className="flex items-center justify-between py-1">
              <button
                type="button"
                onClick={() => setIsPersonasExpanded(!isPersonasExpanded)}
                className="flex items-center gap-1.5 text-xs font-bold text-gray-600 dark:text-gray-400 uppercase tracking-wider hover:text-gray-900 dark:hover:text-gray-200 transition-colors cursor-pointer"
              >
                <img
                  src="/spark-logo.svg"
                  alt=""
                  className="w-3.5 h-3.5 object-contain shrink-0"
                />
                <span>PERSONAS:</span>
                <span className="text-[11px] font-normal text-purple-600 dark:text-purple-400 lowercase truncate max-w-[120px]">
                  {activePersona?.name || "Adi AI"}
                </span>
                {isPersonasExpanded ? (
                  <ChevronDown className="w-3.5 h-3.5 opacity-60" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 opacity-60" />
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (onOpenPersonaStudio) onOpenPersonaStudio();
                  if (!isLargeScreen) onClose();
                }}
                className="p-1 rounded-lg hover:bg-purple-500/10 text-gray-500 dark:text-gray-400 hover:text-purple-600 dark:hover:text-purple-400 transition-colors cursor-pointer"
                title="Create or Manage Custom Personas"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Persona Switch List */}
            {isPersonasExpanded && (
              <div className="space-y-1 mt-1 mb-2 max-h-72 overflow-y-auto chat-scroll pr-0.5">
                {personas.map((persona) => {
                  const isActive = activePersonaId === persona.id;
                  return (
                    <button
                      key={persona.id}
                      type="button"
                      onClick={() => {
                        setActivePersonaId(persona.id);
                        setActivePersonaIdState(persona.id);
                      }}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl text-left transition-all cursor-pointer ${
                        isActive
                          ? "bg-purple-500/15 text-purple-700 dark:text-purple-300 font-semibold border border-purple-500/30"
                          : "text-gray-700 dark:text-gray-300 hover:bg-gray-200/50 dark:hover:bg-gray-800/60 border border-transparent"
                      }`}
                    >
                      <span className="w-6 h-6 rounded-lg bg-gray-100 dark:bg-gray-800 flex items-center justify-center text-xs shrink-0 shadow-xs">
                        {persona.avatar || "✦"}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="text-[13px] truncate leading-tight">{persona.name}</div>
                        <div className="text-[10px] text-gray-400 truncate leading-none mt-0.5">{persona.tagline}</div>
                      </div>
                      {isActive && (
                        <Check className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400 shrink-0" />
                      )}
                    </button>
                  );
                })}
                {onOpenPersonaStudio && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenPersonaStudio();
                      if (!isLargeScreen) onClose();
                    }}
                    className="w-full text-center py-1.5 text-[11px] font-semibold text-purple-600 dark:text-purple-400 hover:underline cursor-pointer"
                  >
                    Manage or create in Persona Studio →
                  </button>
                )}
              </div>
            )}
          </div>

          {/* RECENT CHATS Header with vibrant rainbow gradient line */}
          <div className="pt-3 pb-1 px-1 flex items-center">
            <span className="text-xs font-bold text-gray-600 dark:text-gray-400 uppercase tracking-wider whitespace-nowrap">
              RECENT CHATS:
            </span>
            <div className="h-[2px] flex-1 ml-3 rounded-full bg-gradient-to-r from-purple-500 via-pink-500 to-amber-400 opacity-90" />
          </div>

          {/* Recent Chats List without boxes */}
          <div className="space-y-0.5">
            {visibleSessions.length === 0 ? (
              <div className="py-4 text-center text-xs text-gray-400 dark:text-gray-500 italic">
                {searchQuery ? "No matching chats found" : "No recent chats yet"}
              </div>
            ) : (
              visibleSessions.map(({ session, title }) => {
                const isActive = activeSessionId === session.id;

                return (
                  <div
                    key={session.id}
                    onClick={() => handleSessionClick(session)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setActionSession(session);
                    }}
                    onTouchStart={() => handleStartPress(session)}
                    onTouchEnd={handleEndPress}
                    onTouchMove={handleEndPress}
                    onMouseDown={() => handleStartPress(session)}
                    onMouseUp={handleEndPress}
                    onMouseLeave={handleEndPress}
                    style={{ contentVisibility: "auto", containIntrinsicSize: "40px" }}
                    className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl transition-colors cursor-pointer select-none group ${
                      isActive
                        ? "bg-blue-500/10 text-blue-600 dark:text-blue-400 font-semibold"
                        : "text-gray-800 dark:text-gray-200 hover:bg-gray-200/50 dark:hover:bg-gray-800/60"
                    }`}
                  >
                    <MessageSquare
                      className={`w-4 h-4 shrink-0 ${
                        isActive
                          ? "text-blue-600 dark:text-blue-400"
                          : "text-gray-500 dark:text-gray-400"
                      }`}
                    />
                    <span className="text-[14px] truncate flex-1 text-left">
                      {session.isPinned && "📌 "}
                      {title}
                    </span>
                  </div>
                );
              })
            )}
          </div>

          {/* Archived Chats row (visible when user has archived conversations) */}
          {archivedSessions.length > 0 && (
            <div className="pt-2 px-1">
              <button
                type="button"
                onClick={() => setShowArchivedModal(true)}
                className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-gray-600 dark:text-gray-300 hover:bg-gray-200/50 dark:hover:bg-gray-800/60 transition-colors cursor-pointer group"
              >
                <Archive className="w-4 h-4 text-gray-500 dark:text-gray-400 group-hover:text-blue-600 dark:group-hover:text-blue-400 shrink-0" />
                <span className="text-[14px] font-medium flex-1 text-left">
                  Archived Chats
                </span>
                <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded-md bg-gray-200/80 dark:bg-gray-800 text-gray-600 dark:text-gray-300">
                  {archivedSessions.length}
                </span>
              </button>
            </div>
          )}
        </div>

        {/* Bottom Area: Adi Codex option + User profile with settings icon */}
        <div
          className="p-3.5 border-t border-gray-100/90 dark:border-gray-800/90 relative overflow-hidden"
          style={{
            background:
              "linear-gradient(135deg, rgba(254, 240, 138, 0.25) 0%, rgba(245, 208, 254, 0.35) 50%, rgba(186, 230, 253, 0.35) 100%), #ffffff",
          }}
        >
          {/* Subtle overlay for dark mode */}
          <div className="absolute inset-0 bg-white/20 dark:bg-gray-950/80 pointer-events-none" />

          <div className="relative z-10 space-y-1">
            {/* In-App PWA Install Prompt */}
            <PWAInstallButton
              variant="sidebar"
              onInstalled={() => {
                if (!isLargeScreen) onClose();
              }}
            />

            {/* Adi Codex Option */}
            <button
              onPointerEnter={() => { void loadCodexMode().catch(() => {}); }}
              onPointerDown={() => { void loadCodexMode().catch(() => {}); }}
              onFocus={() => { void loadCodexMode().catch(() => {}); }}
              onClick={() => {
                onEnterCodex();
                if (!isLargeScreen) onClose();
              }}
              className="w-full flex items-center gap-3.5 px-3 py-2.5 rounded-2xl hover:bg-white/80 dark:hover:bg-gray-800/80 transition-colors cursor-pointer text-left group"
            >
              <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0">
                <img
                  src="/Codex.svg"
                  className="w-7 h-7 object-contain group-hover:scale-105 transition-transform"
                  alt="Adi Codex"
                />
              </div>
              <span className="text-[15px] font-bold text-gray-900 dark:text-gray-100">
                Adi Codex
              </span>
            </button>

            {/* Very Bottom: User Profile with Settings Icon */}
            <div className="flex items-center justify-between px-2 pt-1 pb-1">
              {/* Profile click area */}
              <div
                onPointerEnter={() => { void loadProfileMenu().catch(() => {}); }}
                onPointerDown={() => { void loadProfileMenu().catch(() => {}); }}
                onClick={() => {
                  if (onOpenProfile) onOpenProfile();
                  if (!isLargeScreen) onClose();
                }}
                className="flex items-center gap-3 flex-1 min-w-0 cursor-pointer group"
                title="Open Profile"
              >
                <div className="w-10 h-10 rounded-full bg-gradient-to-tr from-amber-400 to-orange-400 text-white flex items-center justify-center font-bold text-sm shrink-0 overflow-hidden shadow-sm group-hover:ring-2 group-hover:ring-orange-400 transition-all">
                  {user?.photoURL ? (
                    <img
                      src={user.photoURL}
                      alt="Avatar"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <User className="w-5 h-5 text-white" />
                  )}
                </div>
                <div className="flex flex-col min-w-0">
                  <span className="text-[15px] font-bold text-gray-900 dark:text-gray-100 truncate group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
                    {accountDisplayName}
                  </span>
                </div>
              </div>

              {/* Settings Gear Icon at side */}
              <button
                onPointerEnter={() => { void loadSettingsModal().catch(() => {}); }}
                onPointerDown={() => { void loadSettingsModal().catch(() => {}); }}
                onFocus={() => { void loadSettingsModal().catch(() => {}); }}
                onClick={() => {
                  onOpenSettings();
                  if (!isLargeScreen) onClose();
                }}
                title="Settings"
                aria-label="Settings"
                className="p-2 hover:bg-white/80 dark:hover:bg-gray-800/80 rounded-xl transition-all cursor-pointer text-gray-700 dark:text-gray-300 hover:text-blue-600 hover:rotate-45 shrink-0 ml-2"
              >
                <Settings className="w-5 h-5" />
              </button>
            </div>
          </div>
        </div>
      </motion.aside>

      {/* Long-Press Action Modal Box: Share Conversation, Pin, Rename, Delete */}
      <AnimatePresence>
        {actionSession && (
          <div className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              transition={{ duration: 0.15 }}
              className="bg-white dark:bg-gray-800 rounded-3xl p-5 max-w-xs w-full shadow-2xl border border-gray-100 dark:border-gray-700"
            >
              <div className="flex items-center justify-between pb-3 mb-2 border-b border-gray-100 dark:border-gray-700">
                <div className="flex items-center gap-2 truncate pr-2">
                  <MessageSquare className="w-4 h-4 text-blue-500 shrink-0" />
                  <span className="text-sm font-bold text-gray-800 dark:text-gray-100 truncate">
                    {getSessionDisplayTitle(actionSession)}
                  </span>
                </div>
                <button
                  onClick={() => setActionSession(null)}
                  className="p-1 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-1.5">
                {/* Share Conversation */}
                <button
                  onClick={() => {
                    onShareSession?.(actionSession);
                    setActionSession(null);
                  }}
                  className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl hover:bg-gray-100 dark:hover:bg-gray-700/60 text-sm font-semibold text-gray-700 dark:text-gray-200 transition-colors text-left"
                >
                  <Share2 className="w-4 h-4 text-blue-500 shrink-0" />
                  <span>Share Conversation</span>
                </button>

                {/* Pin / Unpin */}
                {onTogglePinSession && (
                  <button
                    onClick={() => {
                      onTogglePinSession(actionSession.id);
                      setActionSession(null);
                    }}
                    className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl hover:bg-gray-100 dark:hover:bg-gray-700/60 text-sm font-semibold text-gray-700 dark:text-gray-200 transition-colors text-left"
                  >
                    {actionSession.isPinned ? (
                      <PinOff className="w-4 h-4 text-amber-500 shrink-0" />
                    ) : (
                      <Pin className="w-4 h-4 text-amber-500 shrink-0" />
                    )}
                    <span>
                      {actionSession.isPinned ? "Unpin Conversation" : "Pin Conversation"}
                    </span>
                  </button>
                )}

                {/* Rename */}
                {onRenameSession && (
                  <button
                    onClick={() => {
                      const sessionToRename = actionSession;
                      setActionSession(null);
                      setRenamingSession(sessionToRename);
                      setRenameInput(sessionToRename.title || "");
                    }}
                    className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl hover:bg-gray-100 dark:hover:bg-gray-700/60 text-sm font-semibold text-gray-700 dark:text-gray-200 transition-colors text-left"
                  >
                    <Edit2 className="w-4 h-4 text-emerald-500 shrink-0" />
                    <span>Rename</span>
                  </button>
                )}

                {/* Archive / Unarchive */}
                {actionSession.isArchived
                  ? onUnarchiveSession && (
                      <button
                        onClick={() => {
                          onUnarchiveSession(actionSession.id);
                          setActionSession(null);
                        }}
                        className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl hover:bg-gray-100 dark:hover:bg-gray-700/60 text-sm font-semibold text-gray-700 dark:text-gray-200 transition-colors text-left"
                      >
                        <ArchiveRestore className="w-4 h-4 text-indigo-500 shrink-0" />
                        <span>Unarchive</span>
                      </button>
                    )
                  : onArchiveSession && (
                      <button
                        onClick={() => {
                          onArchiveSession(actionSession.id);
                          setActionSession(null);
                        }}
                        className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl hover:bg-gray-100 dark:hover:bg-gray-700/60 text-sm font-semibold text-gray-700 dark:text-gray-200 transition-colors text-left"
                      >
                        <Archive className="w-4 h-4 text-indigo-500 shrink-0" />
                        <span>Archive</span>
                      </button>
                    )}

                <div className="h-px bg-gray-100 dark:bg-gray-700 my-1" />

                {/* Delete */}
                <button
                  onClick={() => {
                    onDeleteSession(actionSession.id);
                    setActionSession(null);
                  }}
                  className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl hover:bg-red-50 dark:hover:bg-red-950/30 text-sm font-semibold text-red-500 transition-colors text-left"
                >
                  <Trash2 className="w-4 h-4 text-red-500 shrink-0" />
                  <span>Delete</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Rename Dialog Modal */}
      <AnimatePresence>
        {renamingSession && (
          <div className="fixed inset-0 z-[110] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white dark:bg-gray-800 rounded-3xl p-5 max-w-sm w-full shadow-2xl border border-gray-100 dark:border-gray-700"
            >
              <h3 className="text-base font-bold text-gray-800 dark:text-gray-100 mb-3">
                Rename Conversation
              </h3>
              <form onSubmit={handleRenameSubmit} className="space-y-3.5">
                <input
                  type="text"
                  autoFocus
                  value={renameInput}
                  onChange={(e) => setRenameInput(e.target.value)}
                  placeholder="Enter new conversation title..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 text-sm text-gray-800 dark:text-gray-100 focus:outline-none focus:border-blue-500"
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setRenamingSession(null);
                      setRenameInput("");
                    }}
                    className="px-3.5 py-2 rounded-xl text-xs font-semibold text-gray-500 hover:text-gray-700 dark:text-gray-400"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Save
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
      {/* Archived Chats Modal (ChatGPT-style manager) */}
      <AnimatePresence>
        {showArchivedModal && (
          <div
            className="fixed inset-0 z-[115] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setShowArchivedModal(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 12 }}
              transition={{ duration: 0.16 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white dark:bg-[#161922] rounded-3xl p-5 max-w-md w-full max-h-[80vh] flex flex-col shadow-2xl border border-gray-200/80 dark:border-gray-700/80"
            >
              <div className="flex items-center justify-between pb-3 mb-3 border-b border-gray-100 dark:border-gray-800">
                <div className="flex items-center gap-2.5">
                  <Archive className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                  <h3 className="text-base font-bold text-gray-900 dark:text-gray-100">
                    Archived Chats
                  </h3>
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300">
                    {archivedSessions.length}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowArchivedModal(false)}
                  className="p-1.5 rounded-xl text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors cursor-pointer"
                  aria-label="Close archived chats"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto chat-scroll space-y-1.5 pr-1">
                {archivedSessions.length === 0 ? (
                  <div className="py-10 text-center text-sm text-gray-500 dark:text-gray-400">
                    No archived conversations
                  </div>
                ) : (
                  archivedSessions.map(({ session, title }) => (
                    <div
                      key={session.id}
                      className="flex items-center gap-2 px-3 py-2.5 rounded-2xl border border-gray-100 dark:border-gray-800 bg-gray-50/70 dark:bg-gray-900/50 hover:bg-gray-100/90 dark:hover:bg-gray-800/70 transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectSession(session.id);
                          setShowArchivedModal(false);
                          if (!isLargeScreen) onClose();
                        }}
                        className="flex items-center gap-2.5 flex-1 min-w-0 text-left cursor-pointer"
                      >
                        <MessageSquare className="w-4 h-4 text-gray-500 dark:text-gray-400 shrink-0" />
                        <span className="text-sm font-medium text-gray-800 dark:text-gray-100 truncate">
                          {title}
                        </span>
                      </button>

                      {onUnarchiveSession && (
                        <button
                          type="button"
                          onClick={() => onUnarchiveSession(session.id)}
                          title="Unarchive conversation"
                          aria-label="Unarchive conversation"
                          className="p-2 rounded-xl text-blue-600 dark:text-blue-400 hover:bg-blue-500/10 transition-colors cursor-pointer shrink-0"
                        >
                          <ArchiveRestore className="w-4 h-4" />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onDeleteSession(session.id)}
                        title="Delete conversation"
                        aria-label="Delete conversation"
                        className="p-2 rounded-xl text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}

export default React.memo(Sidebar);
