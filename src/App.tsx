import React, { Suspense, lazy, useState, useRef, useEffect, useMemo, useCallback } from "react";
import { GreetingManager } from "./utils/greetingManager";
import {
  Menu,
  Sparkles,
  BookOpen,
  BrainCircuit,
  PenTool,
  Code,
  Zap,
  Lightbulb,
  Volume2,
  GraduationCap,
  MessageSquare,
  BarChart2,
  Image as ImageIcon,
  User as UserIcon,
  Share,
  ChevronDown,
  ChevronRight,
  Check,
  Plus,
  Brain,
  WifiOff,
  SquarePen,
  MoreVertical,
  Share2,
  Pin,
  PinOff,
  Paperclip,
  Edit2,
  Archive,
  Trash2,
  BookmarkPlus,
  Loader2,
  AlertCircle,
  Info,
} from "lucide-react";
import Sidebar from "./components/Sidebar";
import {
  ADI_INLINE_STATUS_EVENT,
  ADI_INLINE_STATUS_CLEAR_EVENT,
  type InlineStatusPayload,
} from "./utils/inlineStatus";
import InputArea from "./components/InputArea";
import MessageBubble from "./components/MessageBubble";
import { Message, ChatSession, SavedAnswer, MediaMetadata, PendingToolConfirmation, AgentEvent } from "./types";
import { chatWithAdi } from "./services/gemini";
import { isSessionStarted } from "./services/indexedDBCache";
import { auth, db, signInWithGoogle, logout, loadSessionsFromFirebase, saveSessionToFirebase, deleteSessionFromFirebase, loadUserSettingsFromFirebase, saveUserSettingsToFirebase, UserSettings, getLocalUser, loadSessionsLocally, saveSessionsLocally } from "./services/firebase";
import { onAuthStateChanged, User } from "firebase/auth";
import { onSnapshot, doc, updateDoc } from "firebase/firestore";
import { motion, AnimatePresence } from "motion/react";
import { AdiLogo } from "./components/AdiLogo";
import { PluginConfirmationRequest } from "./types";
import { fetchPluginsWithStatus, PluginWithConnection } from "./services/plugins";
import { apiFetch } from "./config/api";

import SplashScreen from "./components/SplashScreen";
import HomeLightBackground from "./components/HomeLightBackground";
import HomeHeroLogo from "./components/HomeHeroLogo";
import VoiceOutputPlayer from "./components/VoiceOutputPlayer";
import ErrorBoundary from "./components/ErrorBoundary";
import SettingsModal from "./components/SettingsModal";
import ProfileMenu from "./components/ProfileMenu";
import CodexMode from "./components/CodexMode";
import { normalizeVoiceId } from "./utils/voice";
import { unlockCallAudio } from "./utils/callSounds";
import {
  getAdiAstraModelByPublicId,
  toPublicAdiAstraModel,
  type PublicAdiAstraModel,
} from "./config/adiAstraRegistry";
import { ModelInfoModal } from "./components/ModelInfoModal";
import { wakeServerInBackground } from "./services/serverWake";
import {
  loadImageStudioModal,
  loadThreeDStudioModal,
  preloadCorePanelsWhenIdle,
} from "./utils/panelPreload";
import {
  attachNotificationListeners,
  emitClientNotificationEvent,
  fetchNotificationHistory,
  refreshFcmTokenIfPermitted,
  type IncomingPushPayload,
} from "./services/notificationsClient";

const PanelSuspenseFallback = () => (
  <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/35 backdrop-blur-sm pointer-events-none">
    <div className="w-8 h-8 rounded-full border-2 border-blue-500/30 border-t-blue-500 animate-spin" />
  </div>
);

const LiveCall = lazy(() => import("./components/LiveCall"));
const ApiKeyScreen = lazy(() => import("./components/ApiKeyScreen"));
const DeveloperModeScreen = lazy(() => import("./components/DeveloperModeScreen"));
const CommunityMessageBox = lazy(() => import("./components/CommunityMessageBox"));
const UserMessageModal = lazy(() => import("./components/UserMessageModal"));
const UploadedFilesModal = lazy(() => import("./components/UploadedFilesModal").then((m) => ({ default: m.UploadedFilesModal })));
const AdiClonePopup = lazy(() => import("./components/AdiClonePopup"));
const BugReportsScreen = lazy(() => import("./components/BugReportsScreen"));
const PluginsScreen = lazy(() => import("./components/PluginsScreen"));
const PluginConfirmationModal = lazy(() => import("./components/PluginConfirmationModal"));
const AuthModal = lazy(() => import("./components/AuthModal"));
const PersonaStudioModal = lazy(() => import("./components/PersonaStudioModal").then((m) => ({ default: m.PersonaStudioModal })));
const GalleryModal = lazy(() => import("./components/GalleryModal").then((m) => ({ default: m.GalleryModal })));
const QuizMasterModal = lazy(() => import("./components/QuizMasterModal").then((m) => ({ default: m.QuizMasterModal })));
const AgentsAndToolsModal = lazy(() => import("./components/AgentsAndToolsModal").then((m) => ({ default: m.AgentsAndToolsModal })));
const ThreeDStudioModal = lazy(() => loadThreeDStudioModal().then((m) => ({ default: m.ThreeDStudioModal })));
const ImageStudioModal = lazy(() => loadImageStudioModal().then((m) => ({ default: m.ImageStudioModal })));
const NotificationCenterModal = lazy(() =>
  import("./components/NotificationCenter").then((m) => ({ default: m.NotificationCenterModal }))
);

export default function App() {
  const [showSplash, setShowSplash] = useState(true);
  const [isSidebarOpen, setIsSidebarOpen] = useState(window.innerWidth >= 1024);
  const [isLargeScreen, setIsLargeScreen] = useState(window.innerWidth >= 1024);
  const [isLiveMode, setIsLiveMode] = useState(false);
  const [isLiveVideoActive, setIsLiveVideoActive] = useState(false);
  const [liveModelMode, setLiveModelMode] = useState<"live" | "live_deep">("live");
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [settingsInitialSection, setSettingsInitialSection] = useState<string | null>(null);
  const [isNotificationCenterOpen, setIsNotificationCenterOpen] = useState(false);
  const [inspectedModel, setInspectedModel] = useState<PublicAdiAstraModel | null>(null);
  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState(0);
  const [foregroundPushToast, setForegroundPushToast] = useState<IncomingPushPayload | null>(null);
  const foregroundToastTimerRef = useRef<number | null>(null);
  const [isApiKeyScreenOpen, setIsApiKeyScreenOpen] = useState(false);
  const [isDeveloperModeOpen, setIsDeveloperModeOpen] = useState(false);
  const [isPluginsOpen, setIsPluginsOpen] = useState(false);
  const [isAgentsHubOpen, setIsAgentsHubOpen] = useState(false);
  const [isQuizOpen, setIsQuizOpen] = useState(false);
  const [isThreeDStudioOpen, setIsThreeDStudioOpen] = useState(false);
  const [threeDStudioContext, setThreeDStudioContext] = useState<any>(null);
  const [isImageStudioOpen, setIsImageStudioOpen] = useState(false);
  const [imageStudioContext, setImageStudioContext] = useState<{
    initialMode?: "generate" | "edit";
    initialReferenceUrl?: string;
  } | null>(null);

  // This warms a cold backend (Render free/slow-boot services) without spending model quota or creating a chat message.
  useEffect(() => {
    wakeServerInBackground();
    return preloadCorePanelsWhenIdle();
  }, []);

  useEffect(() => {
    const onOpenHub = () => setIsAgentsHubOpen(true);
    const onOpenThreeDStudio = (e: any) => {
      setThreeDStudioContext(e?.detail || null);
      setIsThreeDStudioOpen(true);
    };
    const onOpenImageStudio = (e: any) => {
      setImageStudioContext(e?.detail || null);
      setIsImageStudioOpen(true);
    };
    window.addEventListener("adi-open-agents-hub", onOpenHub);
    window.addEventListener("adi-open-3d-studio", onOpenThreeDStudio);
    window.addEventListener("adi-open-image-studio", onOpenImageStudio);

    try {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get("astraShare")) {
        setIsThreeDStudioOpen(true);
      }
    } catch {}

    return () => {
      window.removeEventListener("adi-open-agents-hub", onOpenHub);
      window.removeEventListener("adi-open-3d-studio", onOpenThreeDStudio);
      window.removeEventListener("adi-open-image-studio", onOpenImageStudio);
    };
  }, []);
  const [plugins, setPlugins] = useState<PluginWithConnection[]>([]);
  const [pendingPluginConfirmation, setPendingPluginConfirmation] = useState<PluginConfirmationRequest | null>(null);
  const [theme, setTheme] = useState<"dark" | "light" | "system">("system");
  const [accentColor, setAccentColor] = useState("blue");
  const [model, setModel] = useState<"auto" | "flash" | "standard" | "pro">("auto");
  const [adiAstraModel, setAdiAstraModel] = useState<"auto" | "lite" | "flux" | "pro">(() => {
    try {
      const saved = typeof localStorage !== "undefined" ? localStorage.getItem("adi_settings") : null;
      if (saved) {
        const s = JSON.parse(saved);
        if (s.adiAstraModel === "auto" || s.adiAstraModel === "lite" || s.adiAstraModel === "flux" || s.adiAstraModel === "pro") {
          return s.adiAstraModel;
        }
      }
      const direct = typeof localStorage !== "undefined" ? localStorage.getItem("adi_astra_model") : null;
      if (direct === "auto" || direct === "lite" || direct === "flux" || direct === "pro") return direct;
    } catch {}
    return "auto";
  });
  const [thinkingLevel, setThinkingLevel] = useState<"auto" | "deep">(() => {
    try {
      const saved = localStorage.getItem("adi_settings");
      if (saved) {
        const s = JSON.parse(saved);
        if (s.thinkingLevel === "deep") return "deep";
        if (s.thinkingLevel === "auto") return "auto";
      }
      const direct = localStorage.getItem("adi_thinking_level");
      if (direct === "deep") return "deep";
    } catch (e) {}
    return "auto";
  });
  const [textColor, setTextColor] = useState("White");
  const [language, setLanguage] = useState("Auto Detect");
  const [voice, setVoice] = useState("Nova");
  const [adiType, setAdiType] = useState("assistant");
  const [imageApiModel, setImageApiModel] = useState("auto");
  const [hasLoadedSettings, setHasLoadedSettings] = useState(false);
  const [videoApiModel, setVideoApiModel] = useState("auto");
  const [threeDGenerationEngine, setThreeDGenerationEngine] = useState("auto");
  const [allowThreeDFallback, setAllowThreeDFallback] = useState(true);
  const [adiEngine, setAdiEngine] = useState<"adi_ai" | "gemini" | "puter">(() => {
    try {
      const saved = typeof localStorage !== "undefined" ? localStorage.getItem("adi_engine") : null;
      if (saved === "adi_ai" || saved === "gemini" || saved === "puter") return saved;
    } catch {}
    return "adi_ai";
  });
  const initialFreshSessionId = useRef(crypto.randomUUID());
  const activeSessionIdRef = useRef<string>(initialFreshSessionId.current);
  const isHydratedRef = useRef(false);
  const [sessions, setSessions] = useState<ChatSession[]>(() => {
    const started = loadSessionsLocally().filter(isSessionStarted);
    const freshSession: ChatSession = {
      id: initialFreshSessionId.current,
      title: "New Chat",
      messages: [],
      createdAt: new Date(),
    };
    return [freshSession, ...started];
  });
  const [activeSessionId, setActiveSessionIdState] = useState<string | undefined>(() => {
    try {
      localStorage.removeItem("adi_active_session_id");
    } catch {}
    return initialFreshSessionId.current;
  });

  const setActiveSessionId = useCallback((action: string | undefined | ((prev: string | undefined) => string | undefined)) => {
    setActiveSessionIdState((prev) => {
      const nextId = typeof action === "function" ? action(prev) : action;
      if (nextId) {
        activeSessionIdRef.current = nextId;
        try {
          localStorage.setItem("adi_active_session_id", nextId);
        } catch {}
      } else {
        activeSessionIdRef.current = initialFreshSessionId.current;
        try {
          localStorage.removeItem("adi_active_session_id");
        } catch {}
      }
      return nextId;
    });
  }, []);
  const [savedAnswers, setSavedAnswers] = useState<SavedAnswer[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [user, setUser] = useState<User | any | null>(() => (typeof window !== "undefined" ? getLocalUser() as any : null));
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [isPersonaStudioOpen, setIsPersonaStudioOpen] = useState(false);
  const [isGalleryOpen, setIsGalleryOpen] = useState(false);
  const [shortcutToast, setShortcutToast] = useState<string | null>(null);
  const [inlineStatus, setInlineStatus] = useState<InlineStatusPayload | null>(null);
  const inlineStatusTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const clearTimer = () => {
      if (inlineStatusTimerRef.current !== null) {
        window.clearTimeout(inlineStatusTimerRef.current);
        inlineStatusTimerRef.current = null;
      }
    };

    const handleStatus = (event: Event) => {
      const detail = (event as CustomEvent<InlineStatusPayload>).detail;
      if (!detail || !detail.message) return;
      clearTimer();
      setInlineStatus(detail);
      if (detail.durationMs && detail.durationMs > 0) {
        inlineStatusTimerRef.current = window.setTimeout(() => {
          setInlineStatus((prev) => (prev?.id === detail.id ? null : prev));
          inlineStatusTimerRef.current = null;
        }, detail.durationMs);
      } else if (detail.variant !== "loading") {
        inlineStatusTimerRef.current = window.setTimeout(() => {
          setInlineStatus((prev) => (prev?.id === detail.id ? null : prev));
          inlineStatusTimerRef.current = null;
        }, 3200);
      }
    };

    const handleClear = (event: Event) => {
      const detail = (event as CustomEvent<{ id?: string }>).detail;
      setInlineStatus((prev) => {
        if (!prev) return null;
        if (!detail?.id || prev.id === detail.id) {
          clearTimer();
          return null;
        }
        return prev;
      });
    };

    window.addEventListener(ADI_INLINE_STATUS_EVENT, handleStatus);
    window.addEventListener(ADI_INLINE_STATUS_CLEAR_EVENT, handleClear);
    return () => {
      clearTimer();
      window.removeEventListener(ADI_INLINE_STATUS_EVENT, handleStatus);
      window.removeEventListener(ADI_INLINE_STATUS_CLEAR_EVENT, handleClear);
    };
  }, []);

  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const userRef = useRef(user);
  userRef.current = user;
  const isLoadingRef = useRef(isLoading);
  isLoadingRef.current = isLoading;
  const isSidebarOpenRef = useRef(isSidebarOpen);
  isSidebarOpenRef.current = isSidebarOpen;
  const isLargeScreenRef = useRef(isLargeScreen);
  isLargeScreenRef.current = isLargeScreen;

  useEffect(() => {
    const handleAuthEvent = (e: any) => {
      setUser(e.detail || (typeof window !== "undefined" ? getLocalUser() as any : null));
    };
    window.addEventListener("adi-auth-changed", handleAuthEvent);
    return () => window.removeEventListener("adi-auth-changed", handleAuthEvent);
  }, []);

  useEffect(() => {
    const handlePersonaChange = (e: any) => {
      const p = e.detail;
      if (p?.defaultModel) {
        if (p.defaultModel === 'thinking') {
          setModel('pro');
          setAdiAstraModel('pro');
          setThinkingLevel('deep');
        } else if (p.defaultModel === 'lite' || p.defaultModel === 'flash') {
          setAdiAstraModel('lite');
          setModel('flash');
          setThinkingLevel('auto');
        } else if (p.defaultModel === 'flux' || p.defaultModel === 'standard' || p.defaultModel === 'plus') {
          setAdiAstraModel('flux');
          setModel('standard');
          setThinkingLevel('auto');
        } else if (p.defaultModel === 'pro') {
          setAdiAstraModel('pro');
          setModel('pro');
          setThinkingLevel('auto');
        } else if (p.defaultModel === 'auto') {
          setAdiAstraModel('auto');
          setModel('auto');
          setThinkingLevel('auto');
        }
      }
    };
    window.addEventListener("adi-persona-changed", handlePersonaChange);
    return () => window.removeEventListener("adi-persona-changed", handlePersonaChange);
  }, []);
  
  const [selectionMenu, setSelectionMenu] = useState<{x: number, y: number, text: string} | null>(null);
  const selectionMenuActiveRef = useRef(false);
  selectionMenuActiveRef.current = Boolean(selectionMenu);
  const [adiCloneSelectedText, setAdiCloneSelectedText] = useState<string | null>(null);
  
  const [isOffline, setIsOffline] = useState(false);
  const [isSlowNetwork, setIsSlowNetwork] = useState(false);
  const userName = useMemo(() => {
    if (!user) return null;
    return user.displayName?.split(' ')[0] || (user.email ? user.email.split('@')[0] : null);
  }, [user]);

  const [greeting, setGreeting] = useState(() => {
    const initialUser = typeof window !== "undefined" ? getLocalUser() as any : null;
    const initialName = initialUser?.displayName?.split(' ')[0] || (initialUser?.email ? initialUser.email.split('@')[0] : null);
    return GreetingManager.getGreeting(initialName);
  });

  useEffect(() => {
    setGreeting(GreetingManager.getGreeting(userName));
  }, [userName]);

  useEffect(() => {
    fetchPluginsWithStatus(user?.uid)
      .then(setPlugins)
      .catch((err) => console.warn("Failed to load plugins in App:", err));
  }, [user?.uid]);

  const requestPluginConfirmation = (req: PluginConfirmationRequest): Promise<boolean> => {
    return new Promise<boolean>((resolve) => {
      setPendingPluginConfirmation({
        ...req,
        onConfirm: () => {
          setPendingPluginConfirmation(null);
          req.onConfirm();
          resolve(true);
        },
        onCancel: () => {
          setPendingPluginConfirmation(null);
          req.onCancel();
          resolve(false);
        },
      });
    });
  };

  useEffect(() => {
    let selectionTimeout: ReturnType<typeof setTimeout> | null = null;
    let isPointerActive = false;

    const clearPending = () => {
      if (selectionTimeout) {
        clearTimeout(selectionTimeout);
        selectionTimeout = null;
      }
    };

    const hideSelectionMenu = () => {
      if (selectionMenuActiveRef.current) {
        setSelectionMenu(null);
      }
    };

    const evaluateSelection = () => {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
        hideSelectionMenu();
        return;
      }
      const text = selection.toString().trim();
      if (text.length === 0) {
        hideSelectionMenu();
        return;
      }
      // Check if selection is within AI response
      let node: Node | null = selection.anchorNode;
      let inAIResponse = false;
      while (node) {
        if (node.nodeType === 1 && (node as Element).classList.contains('ai-response-text')) {
          inAIResponse = true;
          break;
        }
        node = node.parentNode;
      }
      if (!inAIResponse) {
        hideSelectionMenu();
        return;
      }

      const range = selection.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        hideSelectionMenu();
        return;
      }

      const safeX = Math.max(96, Math.min(window.innerWidth - 96, rect.left + rect.width / 2));
      const safeY = rect.top < 72 ? Math.min(window.innerHeight - 24, rect.bottom + 48) : rect.top - 10;

      setSelectionMenu({
        x: safeX,
        y: safeY,
        text
      });
    };

    const scheduleEvaluate = (delayMs = 200) => {
      clearPending();
      selectionTimeout = setTimeout(() => {
        if (!isPointerActive) {
          evaluateSelection();
        }
      }, delayMs);
    };

    const isInsideSelectionMenu = (target: EventTarget | null) => {
      return target instanceof Element && Boolean(target.closest('[data-adi-selection-menu="true"]'));
    };

    const handleSelectionChange = () => {
      // Immediately hide like native cut/copy/select-all menus when moving selection handles
      hideSelectionMenu();
      clearPending();
      if (!isPointerActive) {
        scheduleEvaluate(220);
      }
    };

    const handlePointerDown = (e: Event) => {
      if (isInsideSelectionMenu(e.target)) return;
      isPointerActive = true;
      hideSelectionMenu();
      clearPending();
      document.addEventListener('pointermove', handlePointerMove, { capture: true, passive: true });
      document.addEventListener('touchmove', handlePointerMove, { capture: true, passive: true });
    };

    const detachMoveListeners = () => {
      document.removeEventListener('pointermove', handlePointerMove, true);
      document.removeEventListener('touchmove', handlePointerMove, true);
    };

    const handlePointerMove = () => {
      if (isPointerActive) {
        hideSelectionMenu();
        clearPending();
      }
    };

    const handlePointerUp = (e: Event) => {
      detachMoveListeners();
      if (isInsideSelectionMenu(e.target)) return;
      isPointerActive = false;
      scheduleEvaluate(180);
    };

    const handleScroll = () => {
      hideSelectionMenu();
      clearPending();
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        document.documentElement.classList.add('adi-app-hidden');
      } else {
        document.documentElement.classList.remove('adi-app-hidden');
      }
    };
    handleVisibilityChange();

    document.addEventListener('selectionchange', handleSelectionChange);
    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('pointerup', handlePointerUp, true);
    document.addEventListener('pointercancel', handlePointerUp, true);
    document.addEventListener('touchstart', handlePointerDown, { capture: true, passive: true });
    document.addEventListener('touchend', handlePointerUp, { capture: true, passive: true });
    document.addEventListener('touchcancel', handlePointerUp, { capture: true, passive: true });
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('scroll', handleScroll, true);

    return () => {
      clearPending();
      detachMoveListeners();
      document.documentElement.classList.remove('adi-app-hidden');
      document.removeEventListener('selectionchange', handleSelectionChange);
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('pointerup', handlePointerUp, true);
      document.removeEventListener('pointercancel', handlePointerUp, true);
      document.removeEventListener('touchstart', handlePointerDown, true);
      document.removeEventListener('touchend', handlePointerUp, true);
      document.removeEventListener('touchcancel', handlePointerUp, true);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, []);

  useEffect(() => {
    // Initial check
    setIsOffline(!navigator.onLine);

    const handleOnline = () => { setIsOffline(false); window.sessionStorage.removeItem('offlineMsg'); };
    const handleOffline = () => setIsOffline(true);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    let connection = (navigator as any).connection || (navigator as any).mozConnection || (navigator as any).webkitConnection;
    const updateNetworkStatus = () => {
        if (connection) {
            if (connection.effectiveType === 'slow-2g' || connection.effectiveType === '2g') {
                setIsSlowNetwork(true);
            } else {
                setIsSlowNetwork(false);
            }
        }
    };
    if (connection) {
        connection.addEventListener('change', updateNetworkStatus);
        updateNetworkStatus();
    }

    return () => {
        window.removeEventListener("online", handleOnline);
        window.removeEventListener("offline", handleOffline);
        if (connection) {
            connection.removeEventListener('change', updateNetworkStatus);
        }
    };
  }, []);

  const scrollRef = useRef<HTMLDivElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const activeAmaiRunRef = useRef<{ runId: string; authTok: string } | null>(null);

  const resolveAmaiAuthToken = useCallback(async (): Promise<string> => {
    let authTok = "";
    try {
      if (auth.currentUser) authTok = await auth.currentUser.getIdToken();
      if (!authTok) authTok = localStorage.getItem("adi_api_keys_local_session") || "";
      if (!authTok) {
        const sRes = await apiFetch("/api/v1/keys/session", { method: "POST" });
        if (sRes.ok) {
          const sData = await sRes.json();
          const tok = sData?.token || sData?.sessionToken || "";
          if (tok) {
            authTok = tok;
            localStorage.setItem("adi_api_keys_local_session", authTok);
          }
        }
      }
    } catch {}
    return authTok;
  }, []);

  const streamAmaiExecution = useCallback(
    async (params: {
      sessionId: string;
      aiMessageId: string;
      amaiBody: Record<string, any>;
      abortSignal: AbortSignal;
      initialTimeline?: any[];
    }) => {
      const { sessionId, aiMessageId, amaiBody, abortSignal, initialTimeline } = params;
      const authTok = await resolveAmaiAuthToken();
      const amaiTimeline: any[] = Array.isArray(initialTimeline) ? [...initialTimeline] : [];
      let finalAmaiPayload: any = null;
      let streamedText = "";
      let pendingDeltaText: string | null = null;
      let deltaFlushTimer: ReturnType<typeof setTimeout> | null = null;

      const commitMessagePatch = (patch: Partial<Message>) => {
        setSessions((prev) =>
          prev.map((s) =>
            s.id === sessionId
              ? {
                  ...s,
                  messages: s.messages.map((m) => (m.id === aiMessageId ? { ...m, ...patch } : m)),
                }
              : s
          )
        );
      };

      const flushDeltaText = () => {
        if (deltaFlushTimer) {
          clearTimeout(deltaFlushTimer);
          deltaFlushTimer = null;
        }
        if (pendingDeltaText === null || abortSignal.aborted) return;
        const textToCommit = pendingDeltaText;
        pendingDeltaText = null;
        commitMessagePatch({ content: textToCommit });
      };

      commitMessagePatch({
        amaiIdempotencyKey: amaiBody.idempotencyKey,
        amaiRunStatus: "running",
        pendingConfirmations: [],
      });

      try {
        const amaiRes = await apiFetch("/api/amai/run/stream", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(authTok ? { Authorization: `Bearer ${authTok}` } : {}),
          },
          signal: abortSignal,
          body: JSON.stringify(amaiBody),
        });

        if (!amaiRes.ok || !amaiRes.body) {
          const errJson = await amaiRes.json().catch(() => ({}));
          throw new Error(errJson?.error || `AMAI Agent Mode failed (${amaiRes.status})`);
        }

        const reader = amaiRes.body.getReader();
        const decoder = new TextDecoder();
        let buf = "";

        const processSseChunk = (chunk: string) => {
          const trimmedChunk = chunk.trim();
          if (!trimmedChunk || trimmedChunk.startsWith(":")) return;
          const lines = trimmedChunk.split(/\r?\n/);
          let evType = "";
          const dataParts: string[] = [];
          for (const ln of lines) {
            if (ln.startsWith(":")) continue;
            if (ln.startsWith("event:")) evType = ln.slice(6).trim();
            else if (ln.startsWith("data:")) dataParts.push(ln.slice(5).trim());
          }
          if (dataParts.length === 0) return;
          const dataStr = dataParts.join("\n");
          if (dataStr === "[DONE]") return;
          let parsed: any;
          try {
            parsed = JSON.parse(dataStr);
          } catch {
            return;
          }

          const resolvedType = evType || parsed?.type || "";
          const payload = evType ? parsed : (parsed?.data ?? parsed);

          if (resolvedType === "run_started") {
            if (payload?.runId) {
              activeAmaiRunRef.current = { runId: payload.runId, authTok };
              commitMessagePatch({
                amaiRunId: payload.runId,
                amaiIdempotencyKey: payload.idempotencyKey || amaiBody.idempotencyKey,
                amaiRunStatus: "running",
              });
            }
          } else if (resolvedType === "timeline_card" || resolvedType === "timeline") {
            const idx = amaiTimeline.findIndex((x) => x.id === payload.id);
            if (idx >= 0) amaiTimeline[idx] = payload;
            else amaiTimeline.push(payload);
            commitMessagePatch({ agentEvents: [...amaiTimeline] });
          } else if (resolvedType === "text_delta") {
            streamedText = payload?.fullText || (streamedText + (payload?.delta || ""));
            pendingDeltaText = streamedText;
            if (!deltaFlushTimer) {
              deltaFlushTimer = setTimeout(flushDeltaText, 32);
            }
          } else if (resolvedType === "done") {
            flushDeltaText();
            finalAmaiPayload = payload;
            if (Array.isArray(payload?.timelineCards)) {
              commitMessagePatch({
                agentEvents: payload.timelineCards,
                amaiRunId: payload.runId || activeAmaiRunRef.current?.runId,
                amaiRunStatus: payload.runStatus || "completed",
                pendingConfirmations: payload.pendingConfirmations || [],
              });
            }
          } else if (resolvedType === "error") {
            throw new Error(payload?.error || "Multi-agent execution failed");
          }
        };

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const chunks = buf.split(/\r?\n\r?\n/);
          buf = chunks.pop() || "";
          for (const chunk of chunks) {
            processSseChunk(chunk);
          }
        }
        if (buf.trim()) {
          processSseChunk(buf);
        }
        flushDeltaText();

        // Recover gracefully from dropped SSE connections without duplicating side effects
        if (!finalAmaiPayload && !abortSignal.aborted) {
          const knownRunId = activeAmaiRunRef.current?.runId;
          if (knownRunId) {
            for (let attempt = 0; attempt < 20 && !abortSignal.aborted; attempt++) {
              await new Promise((r) => setTimeout(r, 800));
              if (abortSignal.aborted) break;
              const statusRes = await apiFetch(`/api/amai/runs/${encodeURIComponent(knownRunId)}`, {
                method: "GET",
                headers: authTok ? { Authorization: `Bearer ${authTok}` } : {},
                signal: abortSignal,
              }).catch(() => null);
              if (!statusRes || !statusRes.ok) continue;
              const rec = await statusRes.json().catch(() => null);
              if (!rec) continue;
              if (Array.isArray(rec.timelineCards)) {
                commitMessagePatch({ agentEvents: rec.timelineCards });
              }
              if (rec.streamedText) {
                streamedText = rec.streamedText;
                commitMessagePatch({ content: rec.streamedText });
              }
              if (rec.response && (rec.status === "completed" || rec.status === "requires_approval")) {
                finalAmaiPayload = rec.response;
                break;
              }
              if (rec.status === "failed") {
                throw new Error(rec.error || "Multi-agent execution failed.");
              }
              if (rec.status === "cancelled") {
                finalAmaiPayload = rec.response || {
                  runId: knownRunId,
                  runStatus: "cancelled",
                  finalResponse: streamedText || "Run cancelled.",
                  timelineCards: rec.timelineCards || amaiTimeline,
                };
                break;
              }
            }
          }

          if (!finalAmaiPayload && !abortSignal.aborted) {
            const fallbackRes = await apiFetch("/api/amai/run", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                ...(authTok ? { Authorization: `Bearer ${authTok}` } : {}),
              },
              signal: abortSignal,
              body: JSON.stringify(amaiBody),
            });
            if (fallbackRes.ok) {
              finalAmaiPayload = await fallbackRes.json();
              if (Array.isArray(finalAmaiPayload?.timelineCards)) {
                commitMessagePatch({
                  agentEvents: finalAmaiPayload.timelineCards,
                  amaiRunId: finalAmaiPayload.runId || knownRunId,
                  amaiRunStatus: finalAmaiPayload.runStatus || "completed",
                  pendingConfirmations: finalAmaiPayload.pendingConfirmations || [],
                });
              }
            } else {
              const errJson = await fallbackRes.json().catch(() => ({}));
              throw new Error(errJson?.error || "Multi-agent execution stopped before returning a response.");
            }
          }
        }

        return { finalAmaiPayload, streamedText, amaiTimeline };
      } finally {
        if (deltaFlushTimer) {
          clearTimeout(deltaFlushTimer);
          deltaFlushTimer = null;
        }
        activeAmaiRunRef.current = null;
      }
    },
    [resolveAmaiAuthToken]
  );

  const [mode, setMode] = useState<"study" | "general">("study");
  const [isCodexMode, setIsCodexMode] = useState(false);
  const isCodexModeRef = useRef(isCodexMode);
  isCodexModeRef.current = isCodexMode;
  const [isDarkMode, setIsDarkMode] = useState(true);

  const handleNotificationDeepLink = useCallback((deepLink: string) => {
    try {
      const url = new URL(deepLink || "/", window.location.origin);
      if (url.origin !== window.location.origin) return;
      const notifParam = url.searchParams.get("notification");
      const modeParam = url.searchParams.get("mode");
      const viewParam = url.searchParams.get("view");
      const sessionParam = url.searchParams.get("session");
      if (notifParam === "settings") {
        setSettingsInitialSection("notifications");
        setIsSettingsOpen(true);
        return;
      }
      if (modeParam === "codex") {
        setIsCodexMode(true);
        return;
      }
      if (viewParam === "gallery") {
        setIsGalleryOpen(true);
        return;
      }
      if (sessionParam) {
        setIsCodexMode(false);
        setActiveSessionId(sessionParam);
        return;
      }
      setIsCodexMode(false);
    } catch {}
  }, [setActiveSessionId]);

  const syncUnreadNotifications = useCallback(async () => {
    if (!user?.uid) {
      setUnreadNotificationsCount(0);
      return;
    }
    try {
      const res = await fetchNotificationHistory({ limit: 1 });
      setUnreadNotificationsCount(res.unreadCount);
    } catch {}
  }, [user?.uid]);

  useEffect(() => {
    attachNotificationListeners();

    try {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get("notification") === "settings") {
        setSettingsInitialSection("notifications");
        setIsSettingsOpen(true);
      } else if (sp.get("mode") === "codex") {
        setIsCodexMode(true);
      } else if (sp.get("view") === "gallery") {
        setIsGalleryOpen(true);
      }
    } catch {}

    const onReceived = (e: Event) => {
      const detail = (e as CustomEvent<IncomingPushPayload>).detail;
      if (!detail) return;
      setUnreadNotificationsCount((c) => c + 1);
      if (detail.foreground) {
        setForegroundPushToast(detail);
        if (foregroundToastTimerRef.current !== null) {
          window.clearTimeout(foregroundToastTimerRef.current);
        }
        foregroundToastTimerRef.current = window.setTimeout(() => {
          setForegroundPushToast(null);
          foregroundToastTimerRef.current = null;
        }, 6500);
      }
    };
    const onRefresh = () => {
      syncUnreadNotifications();
    };
    const onNavigate = (e: Event) => {
      const detail = (e as CustomEvent<{ deepLink?: string }>).detail;
      if (detail?.deepLink) handleNotificationDeepLink(detail.deepLink);
    };
    const onOnline = () => {
      syncUnreadNotifications();
      refreshFcmTokenIfPermitted().catch(() => {});
    };

    window.addEventListener("adi-notification-received", onReceived);
    window.addEventListener("adi-notification-refresh", onRefresh);
    window.addEventListener("adi-notification-navigate", onNavigate);
    window.addEventListener("online", onOnline);

    return () => {
      window.removeEventListener("adi-notification-received", onReceived);
      window.removeEventListener("adi-notification-refresh", onRefresh);
      window.removeEventListener("adi-notification-navigate", onNavigate);
      window.removeEventListener("online", onOnline);
      if (foregroundToastTimerRef.current !== null) {
        window.clearTimeout(foregroundToastTimerRef.current);
      }
    };
  }, [handleNotificationDeepLink, syncUnreadNotifications]);

  useEffect(() => {
    if (!user?.uid) {
      setUnreadNotificationsCount(0);
      return;
    }
    syncUnreadNotifications();
    refreshFcmTokenIfPermitted().catch(() => {});
  }, [user?.uid, syncUnreadNotifications]);
  const [isModelDropdownOpen, setIsModelDropdownOpen] = useState(false);
  const [logoRotation, setLogoRotation] = useState(0);
  const [logoSpinDuration, setLogoSpinDuration] = useState(0.8);
  const [isDeveloperUnlocked, setIsDeveloperUnlocked] = useState(false);
  const [isCommunityMessageBoxOpen, setIsCommunityMessageBoxOpen] = useState(false);
  const [isBugReportsOpen, setIsBugReportsOpen] = useState(false);
  const [messageBoxTargetUser, setMessageBoxTargetUser] = useState<any>(null);
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);
  const [isHeaderChatMenuOpen, setIsHeaderChatMenuOpen] = useState(false);
  const [isUploadedFilesOpen, setIsUploadedFilesOpen] = useState(false);
  const [renameModalSession, setRenameModalSession] = useState<ChatSession | null>(null);
  const [renameModalInput, setRenameModalInput] = useState("");
  const [isTemporaryChat, setIsTemporaryChat] = useState(false);
  const isTemporaryChatRef = useRef(false);
  isTemporaryChatRef.current = isTemporaryChat;
  const [tempChatMode, setTempChatMode] = useState<'personalized' | 'unpersonalized'>('unpersonalized');
  const [isTempChatSettingsOpen, setIsTempChatSettingsOpen] = useState(false);

  const [userMessage, setUserMessage] = useState<any>(null);
  const [showUserMessageModal, setShowUserMessageModal] = useState(false);

  useEffect(() => {
      if (user?.uid && auth.currentUser && auth.currentUser.uid === user.uid) {
          const unsub = onSnapshot(
            doc(db, "users", user.uid, "messages", "latest"),
            (docSnap) => {
                if (docSnap.exists()) {
                    const data = docSnap.data();
                    if (!data.isRead) {
                        setUserMessage({ id: docSnap.id, ...data });
                        setShowUserMessageModal(true);
                    }
                }
            },
            (err) => console.log("Snapshot listener error safely ignored:", err.message)
          );
          return () => unsub();
      }
  }, [user]);

  const handleReplyMessage = async (text: string) => {
      if (!user?.uid || !userMessage?.id) return;
      try {
          await updateDoc(doc(db, "users", user.uid, "messages", userMessage.id), {
              isRead: true,
              feedback: text,
              feedbackTimestamp: Date.now()
          });
          setShowUserMessageModal(false);
          setUserMessage(null);
      } catch(e) { console.warn(e); }
  };

  const handleCloseUserMessageModal = async () => {
      if (user?.uid && userMessage?.id) {
          try {
              await updateDoc(doc(db, "users", user.uid, "messages", userMessage.id), {
                  isRead: true
              });
          } catch(e) { console.warn(e); }
      }
      setShowUserMessageModal(false);
      setUserMessage(null);
  };

  useEffect(() => {
    setIsDeveloperUnlocked(localStorage.getItem("isDeveloper") === "true");
  }, []);

  const isDeveloper = ((user?.email === 'adistudios.ai.1010@gmail.com' || user?.email === 'adistudios.ai.10101@gmail.com' || user?.email === 'adityakushwaha5star@gmail.com')) || isDeveloperUnlocked;

  useEffect(() => {
    const handleSpin = (e: any) => {
      const { duration = 0.8, degrees = 180 } = e.detail || {};
      setLogoSpinDuration(duration);
      setLogoRotation((prev) => prev + degrees);
    };
    const handleOpenCommunityBox = (e: any) => {
        setMessageBoxTargetUser(e.detail.userTo);
        setIsCommunityMessageBoxOpen(true);
    }
    const handleOpenBugReports = () => {
        setIsBugReportsOpen(true);
    };
    window.addEventListener('spinLogo', handleSpin);
    window.addEventListener('open-community-message-box', handleOpenCommunityBox);
    window.addEventListener('open-bug-reports', handleOpenBugReports);
    return () => {
        window.removeEventListener('spinLogo', handleSpin);
        window.removeEventListener('open-community-message-box', handleOpenCommunityBox);
        window.removeEventListener('open-bug-reports', handleOpenBugReports);
    };
  }, []);

  const activeSession = useMemo(() => sessions.find((s) => s.id === activeSessionId), [sessions, activeSessionId]);
  const activeMessages = useMemo(() => activeSession?.messages || [], [activeSession]);
  const activeMessagesLength = activeMessages.length;
  const lastMessageContentLength = activeMessagesLength > 0 ? (activeMessages[activeMessagesLength - 1]?.content?.length || 0) : 0;
  const hasUserSentMessage = useMemo(() => {
    return Boolean(
      activeSession &&
      activeSession.messages &&
      activeSession.messages.some(
        (m) =>
          (m.content && m.content.trim().length > 0) ||
          (m.attachments && m.attachments.length > 0)
      )
    );
  }, [activeSession]);

  const isHomeScreen = !hasUserSentMessage;

  useEffect(() => {
    if (activeSession) {
      if (activeSession.isTemporary !== undefined && activeSession.messages && activeSession.messages.length > 0) {
        const nextTemp = !!activeSession.isTemporary;
        isTemporaryChatRef.current = nextTemp;
        setIsTemporaryChat(nextTemp);
      }
      if (activeSession.tempChatMode) {
        setTempChatMode(activeSession.tempChatMode);
      }
    }
  }, [activeSession?.id, activeSession?.isTemporary, activeSession?.tempChatMode, activeSession?.messages?.length]);

  useEffect(() => {
    const saved = localStorage.getItem("adi_settings");
    if (saved) {
      try {
        const s = JSON.parse(saved);
        if (s.theme) setTheme(s.theme);
        if (s.accentColor) setAccentColor(s.accentColor);
        if (s.textColor) setTextColor(s.textColor);
        if (s.model) {
          if (s.model === 'adi-5o-mini' || s.model === 'codex') setModel('auto');
          else setModel(s.model);
        }
        if (s.adiAstraModel === "auto" || s.adiAstraModel === "lite" || s.adiAstraModel === "flux" || s.adiAstraModel === "pro") {
          setAdiAstraModel(s.adiAstraModel);
        }
        if (s.thinkingLevel) setThinkingLevel(s.thinkingLevel === "deep" ? "deep" : "auto");
        if (s.imageApiModel) {
          const m = s.imageApiModel;
          if (m.startsWith('imagen-') || m.startsWith('gemini-')) {
            setImageApiModel('auto');
          } else {
            setImageApiModel(m);
          }
        }
        if (s.videoApiModel) setVideoApiModel(s.videoApiModel);
        if (s.threeDGenerationEngine) setThreeDGenerationEngine(s.threeDGenerationEngine);
        if (s.allowThreeDFallback !== undefined) setAllowThreeDFallback(s.allowThreeDFallback);
        if (s.adiType) setAdiType(s.adiType);
        if (s.voice) setVoice(normalizeVoiceId(s.voice));
        if (s.language) setLanguage(s.language === "Auto detect option" ? "Auto Detect" : s.language);
        if (s.adiEngine === "adi_ai" || s.adiEngine === "gemini" || s.adiEngine === "puter") setAdiEngine(s.adiEngine);
      } catch (e) {}
    }
    handleNewChat();
  }, []);

  useEffect(() => {
     localStorage.setItem("adi_settings", JSON.stringify({ theme, accentColor, textColor, model, adiAstraModel, thinkingLevel, adiType, voice, language, imageApiModel, videoApiModel, threeDGenerationEngine, allowThreeDFallback, adiEngine }));
     localStorage.setItem("adi_thinking_level", thinkingLevel);
     localStorage.setItem("adi_engine", adiEngine);
     localStorage.setItem("adi_astra_model", adiAstraModel);
  }, [theme, accentColor, textColor, model, adiAstraModel, thinkingLevel, adiType, voice, language, imageApiModel, videoApiModel, threeDGenerationEngine, allowThreeDFallback, adiEngine]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      if (currentUser) {
        try {
          localStorage.setItem('adi_current_user_uid', currentUser.uid);
          currentUser.getIdToken().then((t) => {
            localStorage.setItem('firebaseToken', t);
            localStorage.setItem('firebase_token', t);
          }).catch(() => {});
          const [{ loadUserSettingsFromSupabase }, fbSettingsRes] = await Promise.all([
            import('./services/supabase'),
            loadUserSettingsFromFirebase(currentUser.uid).catch(() => null),
          ]);
          const sbSettingsRes = await loadUserSettingsFromSupabase(currentUser.uid).catch(() => null);
          const userSettings =
            fbSettingsRes || sbSettingsRes
              ? { ...(fbSettingsRes || {}), ...(sbSettingsRes || {}) }
              : null;
          if (userSettings) {
              if (userSettings.isDarkMode !== undefined) setIsDarkMode(userSettings.isDarkMode);
              if (userSettings.theme) setTheme(userSettings.theme as any);
              if (userSettings.textColor) setTextColor(userSettings.textColor);
              if (userSettings.accentColor) setAccentColor(userSettings.accentColor);
              if (userSettings.language) setLanguage(userSettings.language === "Auto detect option" ? "Auto Detect" : userSettings.language);
              if (userSettings.voiceSetting !== undefined) setVoice(normalizeVoiceId(userSettings.voiceSetting as string));
              if (userSettings.model) setModel(userSettings.model as any);
              if (userSettings.adiAstraModel === "auto" || userSettings.adiAstraModel === "lite" || userSettings.adiAstraModel === "flux" || userSettings.adiAstraModel === "pro") {
                setAdiAstraModel(userSettings.adiAstraModel);
                localStorage.setItem("adi_astra_model", userSettings.adiAstraModel);
              }
              if (userSettings.thinkingLevel) setThinkingLevel(userSettings.thinkingLevel === "deep" ? "deep" : "auto");
              if (userSettings.imageApiModel) {
                const m = userSettings.imageApiModel;
                if (m.startsWith('imagen-') || m.startsWith('gemini-')) {
                  setImageApiModel('auto');
                } else {
                  setImageApiModel(m);
                }
              }
              if (userSettings.videoApiModel) setVideoApiModel(userSettings.videoApiModel);
              if (userSettings.threeDGenerationEngine) setThreeDGenerationEngine(userSettings.threeDGenerationEngine);
              if (userSettings.allowThreeDFallback !== undefined) setAllowThreeDFallback(userSettings.allowThreeDFallback);
              if (userSettings.adiType) setAdiType(userSettings.adiType);
              if (userSettings.adiEngine === "adi_ai" || userSettings.adiEngine === "gemini" || userSettings.adiEngine === "puter") {
                setAdiEngine(userSettings.adiEngine);
                localStorage.setItem("adi_engine", userSettings.adiEngine);
              }
          }
        } catch (e) {
          console.warn("Failed to load user settings:", e);
        }
        setHasLoadedSettings(true);

        try {
          const { loadSessionsFromSupabase } = await import('./services/supabase');
          const [fbRes, sbRes] = await Promise.allSettled([
            loadSessionsFromFirebase(currentUser.uid),
            loadSessionsFromSupabase(currentUser.uid),
          ]);
          const fbSessions = fbRes.status === "fulfilled" && Array.isArray(fbRes.value) ? fbRes.value : [];
          const sbSessions = sbRes.status === "fulfilled" && Array.isArray(sbRes.value) ? sbRes.value : [];

          const mergedRemoteMap = new Map<string, ChatSession>();
          for (const s of fbSessions) {
            if (isSessionStarted(s)) mergedRemoteMap.set(s.id, s);
          }
          for (const s of sbSessions) {
            if (!isSessionStarted(s)) continue;
            const existing = mergedRemoteMap.get(s.id);
            if (!existing) {
              mergedRemoteMap.set(s.id, s);
            } else {
              const existingMs = existing.updatedAt ? new Date(existing.updatedAt).getTime() : 0;
              const nextMs = s.updatedAt ? new Date(s.updatedAt).getTime() : 0;
              const existingCount = existing.messages?.length || 0;
              const nextCount = s.messages?.length || 0;
              if (nextCount > existingCount || (nextCount === existingCount && nextMs > existingMs)) {
                mergedRemoteMap.set(s.id, s);
              }
            }
          }
          const validSessions = Array.from(mergedRemoteMap.values());
          try {
            const uidWelcomeKey = `adi_welcome_uid_${currentUser.uid}`;
            if (validSessions.length === 0 && !localStorage.getItem(uidWelcomeKey)) {
              setGreeting(GreetingManager.setFirstTimeWelcomeGreeting());
              localStorage.setItem(uidWelcomeKey, "true");
            } else {
              localStorage.setItem(uidWelcomeKey, "true");
            }
          } catch {}
          setSessions((prev) => {
            const currentActiveId = activeSessionIdRef.current || activeSessionId || initialFreshSessionId.current;
            const activeInPrev = prev.find((s) => s.id === currentActiveId);
            const activeToKeep: ChatSession = activeInPrev || {
              id: currentActiveId,
              title: "New Chat",
              messages: [],
              createdAt: new Date(),
            };

            const map = new Map<string, ChatSession>();
            for (const s of validSessions) {
              map.set(s.id, s);
            }
            for (const s of prev) {
              if (isSessionStarted(s)) {
                map.set(s.id, s);
              }
            }

            if (isSessionStarted(activeToKeep)) {
              map.set(activeToKeep.id, activeToKeep);
              return Array.from(map.values());
            }

            map.delete(activeToKeep.id);
            return [activeToKeep, ...Array.from(map.values())];
          });
          const targetId = activeSessionIdRef.current || activeSessionId || initialFreshSessionId.current;
          setActiveSessionId(targetId);
        } catch (e) {
          console.warn("Failed to load sessions from cloud:", e);
        } finally {
          isHydratedRef.current = true;
        }
      } else {
        setHasLoadedSettings(true);
        try {
          const local = await loadIdbSessionsOnce();
          const validSessions = local.filter(isSessionStarted);
          setSessions((prev) => {
            const currentActiveId = activeSessionIdRef.current || activeSessionId || initialFreshSessionId.current;
            const activeInPrev = prev.find((s) => s.id === currentActiveId);
            const activeToKeep: ChatSession = activeInPrev || {
              id: currentActiveId,
              title: "New Chat",
              messages: [],
              createdAt: new Date(),
            };

            const map = new Map<string, ChatSession>();
            for (const s of validSessions) {
              map.set(s.id, s);
            }
            for (const s of prev) {
              if (isSessionStarted(s)) {
                map.set(s.id, s);
              }
            }

            if (isSessionStarted(activeToKeep)) {
              map.set(activeToKeep.id, activeToKeep);
              return Array.from(map.values());
            }

            map.delete(activeToKeep.id);
            return [activeToKeep, ...Array.from(map.values())];
          });
          const targetId = activeSessionIdRef.current || activeSessionId || initialFreshSessionId.current;
          setActiveSessionId(targetId);
        } catch (e) {
          console.warn("Failed to load local sessions:", e);
        } finally {
          isHydratedRef.current = true;
        }
      }
    });

    return () => unsubscribe();
  }, []);

  const idbHydrationPromiseRef = useRef<Promise<ChatSession[]> | null>(null);
  const loadIdbSessionsOnce = useCallback(() => {
    if (!idbHydrationPromiseRef.current) {
      idbHydrationPromiseRef.current = import("./services/indexedDBCache")
        .then(({ loadSessionsFromIndexedDB }) => loadSessionsFromIndexedDB())
        .catch(() => []);
    }
    return idbHydrationPromiseRef.current;
  }, []);

  // Hydrate full sessions from IndexedDB once on mount to restore all generated images and media
  useEffect(() => {
    loadIdbSessionsOnce().then((idbSessions) => {
      if (idbSessions && idbSessions.length > 0) {
        setSessions((prev) => {
          const currentActiveId = activeSessionIdRef.current || activeSessionId || initialFreshSessionId.current;
          const activeInPrev = prev.find((s) => s.id === currentActiveId);
          const activeToKeep: ChatSession = activeInPrev || {
            id: currentActiveId,
            title: "New Chat",
            messages: [],
            createdAt: new Date(),
          };

          const map = new Map<string, ChatSession>();
          for (const s of idbSessions) {
            if (isSessionStarted(s) && !s.isTemporary) map.set(s.id, s);
          }
          for (const s of prev) {
            if (isSessionStarted(s) && !s.isTemporary) {
              if (!map.has(s.id)) map.set(s.id, s);
            }
          }

          if (isSessionStarted(activeToKeep) && !activeToKeep.isTemporary) {
            map.set(activeToKeep.id, activeToKeep);
            return Array.from(map.values());
          }

          map.delete(activeToKeep.id);
          return [activeToKeep, ...Array.from(map.values())];
        });
      }
    }).catch(console.warn).finally(() => {
      isHydratedRef.current = true;
    });
  }, [loadIdbSessionsOnce]);

  // Synchronously persist activeSessionId only when session ID or temporary flag changes
  useEffect(() => {
    if (activeSessionId) {
      if (activeSession?.isTemporary) {
        try {
          localStorage.removeItem("adi_active_session_id");
        } catch (e) {}
      } else {
        try {
          localStorage.setItem("adi_active_session_id", activeSessionId);
        } catch (e) {}
      }
    }
  }, [activeSessionId, activeSession?.isTemporary]);

  // Immediate save on beforeunload (filter out temporary sessions)
  useEffect(() => {
    const handleBeforeUnload = () => {
      const currentSessions = sessionsRef.current;
      if (isHydratedRef.current && currentSessions.length > 0) {
        const nonTempSessions = currentSessions.filter((s) => !s.isTemporary);
        saveSessionsLocally(nonTempSessions, userRef.current?.uid, { immediate: true });
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, []);

  // Debounced persistence for sessions (skip during active token streaming; only save active session to IDB)
  useEffect(() => {
    if (!isHydratedRef.current || isLoading || sessions.length === 0) return;

    const saveTimer = setTimeout(async () => {
      // 1. Persist locally to IndexedDB/LocalStorage (excluding temporary sessions)
      const nonTempSessions = sessions.filter((s) => !s.isTemporary);
      const active = activeSessionId ? sessions.find((s) => s.id === activeSessionId) : undefined;
      saveSessionsLocally(nonTempSessions, user?.uid, {
        activeSessionOnly: active && isSessionStarted(active) && !active.isTemporary ? active : undefined,
      });

      // 2. Remote backend synchronization
      const effectiveUid = user?.uid || localStorage.getItem("adi_current_user_uid");
      if (effectiveUid && active && isSessionStarted(active) && !active.isTemporary) {
        // Supabase sync (bridge works via server SUPABASE_URL even without VITE_SUPABASE_*)
        try {
          const { saveSessionToSupabase } = await import("./services/supabase");
          await saveSessionToSupabase(active, effectiveUid);
        } catch (e) {
          console.warn("[Supabase] Debounced session sync notice:", e);
        }

        // Firebase sync
        try {
          await saveSessionToFirebase(effectiveUid, active);
        } catch (e) {
          console.warn("[Firebase] Debounced session sync notice:", e);
        }
      }
    }, 1500);

    return () => clearTimeout(saveTimer);
  }, [sessions, activeSessionId, user, isLoading]);

  useEffect(() => {
    const root = document.documentElement;
    
    const applyTheme = (isDark: boolean) => {
      let baseTextMain = "#f9fafb";
      if (!isDark) {
        root.style.setProperty("--bg-dark", "#F8F9FC");
        root.style.setProperty("--bg-sidebar", "#ffffff");
        root.style.setProperty("--bg-surface", "#F8F9FC");
        baseTextMain = "#111827";
        root.style.setProperty("--text-dim", "#4b5563");
        root.style.setProperty("--border-color", "#e5e7eb");
      } else {
        root.style.setProperty("--bg-dark", "#050505");
        root.style.setProperty("--bg-sidebar", "#0a0c10");
        root.style.setProperty("--bg-surface", "#111827");
        baseTextMain = "#f9fafb";
        root.style.setProperty("--text-dim", "#9ca3af");
        root.style.setProperty("--border-color", "#1f2937");
      }

      // Override with user's specific text color if chosen
      let finalTextColor = baseTextMain;
      if (isDark) {
        switch (textColor) {
          case "White": finalTextColor = "#ffffff"; break;
          case "Light Gray": finalTextColor = "#d1d5db"; break;
          case "Silver": finalTextColor = "#9ca3af"; break;
          case "Soft Blue": finalTextColor = "#bfdbfe"; break;
          case "Soft Green": finalTextColor = "#bbf7d0"; break;
        }
      } else {
        // In light mode, reverse the color logic so it's readable
        switch (textColor) {
          case "White": finalTextColor = "#111827"; break; // Black for White option
          case "Light Gray": finalTextColor = "#374151"; break; // Dark Gray for Light Gray
          case "Silver": finalTextColor = "#4b5563"; break; 
          case "Soft Blue": finalTextColor = "#1e3a8a"; break; // Dark Blue
          case "Soft Green": finalTextColor = "#14532d"; break; // Dark Green
        }
      }
      root.style.setProperty("--text-main", finalTextColor);
      root.classList.toggle("dark", isDark);
      setIsDarkMode(isDark);
    };

    if (theme === "system") {
      const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
      applyTheme(mediaQuery.matches);
      
      const handleChange = (e: MediaQueryListEvent) => applyTheme(e.matches);
      mediaQuery.addEventListener("change", handleChange);
      return () => mediaQuery.removeEventListener("change", handleChange);
    } else {
      applyTheme(theme === "dark");
    }
  }, [theme, textColor]);

  useEffect(() => {
    const root = document.documentElement;
    const colors: Record<string, { p: string; s: string }> = {
      blue: { p: "#3b82f6", s: "#1e40af" },
      purple: { p: "#a855f7", s: "#7e22ce" },
      green: { p: "#10b981", s: "#047857" },
      orange: { p: "#f97316", s: "#c2410c" },
      rose: { p: "#f43f5e", s: "#be123c" },
      cyan: { p: "#06b6d4", s: "#0891b2" },
      yellow: { p: "#eab308", s: "#ca8a04" },
      rgb: { p: "#ec4899", s: "#3b82f6" }, // Fallbacks for rgb mode
    };
    const c = colors[accentColor] || colors.blue;
    root.style.setProperty("--accent-primary", c.p);
    root.style.setProperty("--accent-secondary", c.s);
    
    if (accentColor === "rgb") {
      root.classList.add("theme-rgb");
    } else {
      root.classList.remove("theme-rgb");
    }
  }, [accentColor]);

  useEffect(() => {
    const handleResize = () => {
      const large = window.innerWidth >= 1024;
      setIsLargeScreen(large);
      if (large) setIsSidebarOpen(true);
      else setIsSidebarOpen(false);
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  useEffect(() => {
    if (user && hasLoadedSettings) {
        const settingsPayload = {
            isDarkMode,
            theme,
            textColor,
            accentColor,
            language,
            voiceSetting: voice,
            model,
            adiAstraModel,
            thinkingLevel,
            imageApiModel,
            videoApiModel,
            adiType,
            threeDGenerationEngine,
            allowThreeDFallback,
            adiEngine
        };
        saveUserSettingsToFirebase(user.uid, settingsPayload).catch((err) => {
            console.warn("[App] Error syncing settings to Firebase:", err?.message || err);
        });
        import("./services/supabase")
          .then(({ saveUserSettingsToSupabase }) => saveUserSettingsToSupabase(user.uid, settingsPayload))
          .catch(() => {});
    }
  }, [user, hasLoadedSettings, isDarkMode, theme, textColor, accentColor, language, voice, model, adiAstraModel, thinkingLevel, imageApiModel,
            videoApiModel, adiType, threeDGenerationEngine, allowThreeDFallback, adiEngine]);

  const handleNewChat = useCallback(() => {
    window.dispatchEvent(new CustomEvent('spinLogo', { detail: { degrees: 1440, duration: 4 } }));
    isTemporaryChatRef.current = false;
    setIsTemporaryChat(false);
    const newId = crypto.randomUUID();
    activeSessionIdRef.current = newId;
    initialFreshSessionId.current = newId;
    setActiveSessionId(newId);

    setSessions((prev) => {
      const started = prev.filter(isSessionStarted);
      const newSession: ChatSession = {
        id: newId,
        title: "New Chat",
        messages: [],
        createdAt: new Date(),
        updatedAt: new Date(),
        isTemporary: false,
      };
      return [newSession, ...started];
    });
  }, [setActiveSessionId]);

  const handleStartTemporaryChat = useCallback(() => {
    window.dispatchEvent(new CustomEvent('spinLogo', { detail: { degrees: 1440, duration: 4 } }));
    isTemporaryChatRef.current = true;
    setIsTemporaryChat(true);
    const newId = crypto.randomUUID();
    activeSessionIdRef.current = newId;
    initialFreshSessionId.current = newId;
    setActiveSessionId(newId);

    setSessions((prev) => {
      const started = prev.filter(isSessionStarted);
      const newSession: ChatSession = {
        id: newId,
        title: "Temporary Chat",
        messages: [],
        createdAt: new Date(),
        updatedAt: new Date(),
        isTemporary: true,
        tempChatMode: tempChatMode,
      };
      return [newSession, ...started];
    });
  }, [setActiveSessionId, tempChatMode]);

  const toggleTemporaryChat = useCallback(() => {
    window.dispatchEvent(new CustomEvent('spinLogo', { detail: { degrees: 180, duration: 0.8 } }));
    const nextVal = !isTemporaryChatRef.current;
    isTemporaryChatRef.current = nextVal;
    setIsTemporaryChat(nextVal);

    const existingId = activeSessionIdRef.current || activeSessionId;
    const existingSession = existingId ? sessionsRef.current.find((s) => s.id === existingId) : undefined;
    const hasExistingMessages = Boolean(existingSession && existingSession.messages && existingSession.messages.length > 0);

    if (!existingId || !existingSession || hasExistingMessages) {
      const newId = crypto.randomUUID();
      activeSessionIdRef.current = newId;
      initialFreshSessionId.current = newId;
      setActiveSessionId(newId);
      setSessions((curr) => {
        const started = curr.filter(isSessionStarted);
        const fresh: ChatSession = {
          id: newId,
          title: nextVal ? "Temporary Chat" : "New Chat",
          messages: [],
          createdAt: new Date(),
          updatedAt: new Date(),
          isTemporary: nextVal,
          tempChatMode: tempChatMode,
        };
        return [fresh, ...started];
      });
      return;
    }

    setSessions((curr) => {
      const idx = curr.findIndex((s) => s.id === existingId);
      if (idx === -1) {
        const fresh: ChatSession = {
          id: existingId,
          title: nextVal ? "Temporary Chat" : "New Chat",
          messages: [],
          createdAt: new Date(),
          updatedAt: new Date(),
          isTemporary: nextVal,
          tempChatMode: tempChatMode,
        };
        return [fresh, ...curr];
      }
      return curr.map((s) =>
        s.id === existingId
          ? {
              ...s,
              isTemporary: nextVal,
              title: nextVal ? "Temporary Chat" : "New Chat",
              tempChatMode: tempChatMode,
            }
          : s
      );
    });
  }, [activeSessionId, setActiveSessionId, tempChatMode]);

  const upsertLiveMessage = useCallback((msg: Message, options?: { finalize?: boolean }) => {
    const targetId = activeSessionIdRef.current || activeSessionId || initialFreshSessionId.current;
    if (!targetId) return;

    const existingBefore = sessionsRef.current.find((s) => s.id === targetId);
    if (!existingBefore || existingBefore.messages.length === 0) {
      initialFreshSessionId.current = crypto.randomUUID();
      if (!activeSessionIdRef.current) {
        activeSessionIdRef.current = targetId;
        setActiveSessionId(targetId);
      }
    }

    let titleCandidateMessages: Message[] | null = null;
    if (options?.finalize) {
      const existingMsgs = existingBefore?.messages || [];
      const hasIdx = existingMsgs.findIndex((m) => m.id === msg.id);
      const nextMsgs = hasIdx >= 0
        ? existingMsgs.map((m, i) => (i === hasIdx ? { ...m, ...msg } : m))
        : [...existingMsgs, msg];
      const isUntitled =
        !existingBefore ||
        !existingBefore.title ||
        existingBefore.title === "New Chat" ||
        existingBefore.title === "New Conversation" ||
        existingBefore.title === "Temporary Chat";
      if ((isUntitled || nextMsgs.length <= 2) && nextMsgs.some((m) => m.role === "user" && m.content.trim())) {
        titleCandidateMessages = nextMsgs;
      }
    }

    setSessions((prev) => {
      const idx = prev.findIndex((s) => s.id === targetId);
      if (idx === -1) {
        const cleanTitle = (msg.content || "").trim().replace(/\s+/g, " ");
        const freshSession: ChatSession = {
          id: targetId,
          title: cleanTitle ? cleanTitle.slice(0, 30) + (cleanTitle.length > 30 ? "..." : "") : "Live Voice Chat",
          messages: [msg],
          createdAt: new Date(),
          updatedAt: new Date(),
          isTemporary: isTemporaryChatRef.current || isTemporaryChat,
          tempChatMode,
        };
        return [freshSession, ...prev];
      }

      const existing = prev[idx];
      const existingIsEmpty = !existing.messages || existing.messages.length === 0;
      const isTemp = existingIsEmpty
        ? Boolean(isTemporaryChatRef.current || isTemporaryChat || existing.isTemporary)
        : Boolean(existing.isTemporary);
      const msgIdx = existing.messages.findIndex((m) => m.id === msg.id);
      const nextMessages =
        msgIdx >= 0
          ? existing.messages.map((m, i) => (i === msgIdx ? { ...m, ...msg } : m))
          : [...existing.messages, msg];

      const isUntitled =
        !existing.title ||
        existing.title === "New Chat" ||
        existing.title === "New Conversation" ||
        existing.title === "Temporary Chat";
      let nextTitle = existing.title;
      if (isTemp) {
        nextTitle = isUntitled ? "Temporary Chat" : existing.title;
      } else if (isUntitled && msg.role === "user" && msg.content.trim()) {
        const clean = msg.content.trim().replace(/\s+/g, " ");
        nextTitle = clean.slice(0, 30) + (clean.length > 30 ? "..." : "");
      }

      const updated: ChatSession = {
        ...existing,
        messages: nextMessages,
        title: nextTitle,
        updatedAt: new Date(),
        isTemporary: isTemp,
        tempChatMode: existingIsEmpty ? tempChatMode : (existing.tempChatMode !== undefined ? existing.tempChatMode : tempChatMode),
      };

      const next = [...prev];
      if (idx > 0) {
        next.splice(idx, 1);
        next.unshift(updated);
      } else {
        next[0] = updated;
      }
      return next;
    });

    if (
      titleCandidateMessages &&
      titleCandidateMessages.length > 0 &&
      !existingBefore?.isTemporary &&
      !isTemporaryChatRef.current &&
      !isTemporaryChat
    ) {
      import("./services/gemini")
        .then(({ generateSmartChatTitle }) => generateSmartChatTitle(titleCandidateMessages!))
        .then((res) => {
          if (res?.title && res.confidence > 0.4) {
            setSessions((prev) =>
              prev.map((s) => (s.id === targetId ? { ...s, title: res.title } : s))
            );
          }
        })
        .catch(() => {});
    }
  }, [activeSessionId, isTemporaryChat, setActiveSessionId, tempChatMode]);

  const activeSendLockRef = useRef<boolean>(false);

  const handleSend = async (content: string, attachments?: string[], customHistory?: Message[], retryMode?: string, mediaItems?: MediaMetadata[], mode?: string) => {
    window.dispatchEvent(new CustomEvent('spinLogo', { detail: { degrees: 180, duration: 0.8 } }));
    if (!content.trim() && (!attachments || attachments.length === 0)) return;
    if (activeSendLockRef.current || isLoadingRef.current) return;

    const userMessage: Message = {
      id: crypto.randomUUID(),
      role: "user",
      content,
      timestamp: new Date(),
      attachments,
      mediaItems,
      creationMode: mode as any,
      isStudyMode: mode === 'study',
    };

    let currentSessionId = activeSessionIdRef.current || activeSessionId;
    let targetSession = sessions.find((s) => s.id === currentSessionId);

    // If there is no active session, or the session doesn't exist in sessions,
    // anchor to a newly generated UUID instead of reverting to previous sessions.
    if (!currentSessionId || !targetSession) {
      const newSessionId = crypto.randomUUID();
      currentSessionId = newSessionId;
      activeSessionIdRef.current = newSessionId;
      initialFreshSessionId.current = newSessionId;
      setActiveSessionId(newSessionId);
    } else if (targetSession.messages.length === 0) {
      // First message in the empty/placeholder session:
      // Rotate initialFreshSessionId so subsequent "New Chat" actions receive unique UUIDs
      initialFreshSessionId.current = crypto.randomUUID();
    }

    const isFirstMessage = !targetSession || targetSession.messages.length === 0;
    const effectiveIsTemp = Boolean(
      isTemporaryChatRef.current ||
      isTemporaryChat ||
      targetSession?.isTemporary
    );
    const needsTitleUpdate =
      !effectiveIsTemp &&
      (isFirstMessage || (targetSession && (targetSession.title === "New Conversation" || targetSession.title === "New Chat")));

    // If the user toggled Temporary Chat while viewing a session that somehow already has messages,
    // route the message into a fresh temporary session rather than leaking it into a normal conversation.
    if (isTemporaryChatRef.current && targetSession && !targetSession.isTemporary && targetSession.messages.length > 0) {
      const freshTempId = crypto.randomUUID();
      currentSessionId = freshTempId;
      targetSession = undefined;
      activeSessionIdRef.current = freshTempId;
      initialFreshSessionId.current = freshTempId;
      setActiveSessionId(freshTempId);
    }

    // Atomically insert the user message and anchor the thread to currentSessionId
    setSessions((prev) => {
      const sessionIndex = prev.findIndex((s) => s.id === currentSessionId);
      if (sessionIndex === -1) {
        const freshSession: ChatSession = {
          id: currentSessionId!,
          title: effectiveIsTemp
            ? "Temporary Chat"
            : content.slice(0, 30) + (content.length > 30 ? "..." : ""),
          messages: [userMessage],
          createdAt: new Date(),
          updatedAt: new Date(),
          isTemporary: effectiveIsTemp,
          tempChatMode: tempChatMode,
        };
        return [freshSession, ...prev];
      }

      const existing = prev[sessionIndex];
      const existingIsEmpty = !existing.messages || existing.messages.length === 0;
      const resolvedIsTemp = existingIsEmpty
        ? effectiveIsTemp
        : Boolean(existing.isTemporary);
      const updatedSession: ChatSession = {
        ...existing,
        messages: [...existing.messages, userMessage],
        title:
          existing.title === "New Chat" || existing.title === "New Conversation" || existing.title === "Temporary Chat"
            ? (resolvedIsTemp ? "Temporary Chat" : content.slice(0, 30) + (content.length > 30 ? "..." : ""))
            : existing.title,
        updatedAt: new Date(),
        isTemporary: resolvedIsTemp,
        tempChatMode: existingIsEmpty ? tempChatMode : (existing.tempChatMode !== undefined ? existing.tempChatMode : tempChatMode),
      };

      const newSessions = [...prev];
      newSessions.splice(sessionIndex, 1);
      newSessions.unshift(updatedSession);
      return newSessions;
    });



    // Handle special codes directly for mode switching
    if (content.trim() === "Adidev.1010+" || content.trim() === "Adi#mod.dev@10110") {
      localStorage.setItem("isDeveloper", "true");
      setIsDeveloperUnlocked(true);
      const codeResponse: Message = {
        id: crypto.randomUUID(),
        role: "assistant",
        content: "Developer mode enabled. Admin access granted.",
        timestamp: new Date(),
      };
      setSessions((prev) =>
        prev.map((s) =>
          s.id === currentSessionId ? { ...s, messages: [...s.messages, codeResponse] } : s
        )
      );
      return;
    }

    if (content.trim() === "Adidev.1010-" || content.trim() === "Adi*#110010#*-" || content.trim() === "Adi*#110010#*") {
      localStorage.removeItem("isDeveloper");
      setIsDeveloperUnlocked(false);
      const codeResponse: Message = {
        id: crypto.randomUUID(),
        role: "assistant",
        content: "Developer mode disabled.",
        timestamp: new Date(),
      };
      setSessions((prev) =>
        prev.map((s) =>
          s.id === currentSessionId ? { ...s, messages: [...s.messages, codeResponse] } : s
        )
      );
      return;
    }

    if (content.trim() === "Adi#p0101") {
      setModel("pro");
      setAdiAstraModel("pro");
      const codeResponse: Message = {
        id: crypto.randomUUID(),
        role: "assistant",
        content: "switched to Adi pro mode",
        timestamp: new Date(),
      };
      setSessions((prev) =>
        prev.map((s) =>
          s.id === currentSessionId ? { ...s, messages: [...s.messages, codeResponse] } : s
        )
      );
      return;
    }

    if (content.trim() === "Adi#fr11010") {
      setAdiType("friendly");
      const codeResponse: Message = {
        id: crypto.randomUUID(),
        role: "assistant",
        content: "Switched to Adi friend mode! 💖✨ Let's chat!",
        timestamp: new Date(),
      };
      setSessions((prev) =>
        prev.map((s) =>
          s.id === currentSessionId ? { ...s, messages: [...s.messages, codeResponse] } : s
        )
      );
      return;
    }

    activeSendLockRef.current = true;
    setIsLoading(true);
    abortControllerRef.current = new AbortController();
    let aiMessageId = "";

    try {
      // if retryMode is provided, override the current model/thinking state just for this call
      let effectiveModel: string = adiEngine === "adi_ai" ? adiAstraModel : model;
      let effectiveThinking: "auto" | "deep" = thinkingLevel;
      if (retryMode === "auto") { effectiveModel = "auto"; effectiveThinking = "auto"; }
      else if (retryMode === "lite") { effectiveModel = "lite"; effectiveThinking = "auto"; }
      else if (retryMode === "flux") { effectiveModel = "flux"; effectiveThinking = "auto"; }
      else if (retryMode === "flash") { effectiveModel = adiEngine === "adi_ai" ? "lite" : "flash"; effectiveThinking = "auto"; }
      else if (retryMode === "standard") { effectiveModel = adiEngine === "adi_ai" ? "flux" : "standard"; effectiveThinking = "auto"; }
      else if (retryMode === "pro") { effectiveModel = "pro"; effectiveThinking = "auto"; }
      else if (retryMode === "pro-deep") { effectiveModel = "pro"; effectiveThinking = "deep"; }

      aiMessageId = crypto.randomUUID();
      const initialAiMessage: Message = {
        id: aiMessageId,
        role: "assistant",
        content: "",
        timestamp: new Date(),
        modelRequested: effectiveModel,
        adiEngineUsed: adiEngine,
      };

      setSessions((prev) =>
        prev.map((s) =>
          s.id === currentSessionId
            ? { ...s, messages: [...s.messages, initialAiMessage] }
            : s,
        ),
      );

      const history = customHistory !== undefined 
        ? customHistory 
        : sessions.find((s) => s.id === currentSessionId)?.messages || [];
        
      const abortSignal = abortControllerRef.current.signal;

      const sessionInState = sessionsRef.current.find((s) => s.id === currentSessionId) || targetSession;
      const isSessionTemp = Boolean(effectiveIsTemp || isTemporaryChatRef.current || isTemporaryChat || sessionInState?.isTemporary);
      const effectiveTempMode = sessionInState?.tempChatMode || tempChatMode || 'unpersonalized';
      const isUnpersonalized = isSessionTemp && effectiveTempMode === 'unpersonalized';

      // Move initial smart title helper to after response starts/finishes so Turn 1 TTFT isn't delayed
      const runSmartTitleIfNeeded = () => {
        if (!needsTitleUpdate || isSessionTemp) return;
        import("./services/gemini").then(({ generateSmartChatTitle }) => {
          const historyToAnalyze = targetSession ? [...targetSession.messages, userMessage] : [userMessage];
          generateSmartChatTitle(historyToAnalyze).then((result) => {
            if (result.confidence > 0.4 || isFirstMessage) {
              setSessions((prev) => {
                const sessionIndex = prev.findIndex((s) => s.id === currentSessionId);
                if (sessionIndex === -1) return prev;
                const updatedSession = {
                  ...prev[sessionIndex],
                  title: result.title
                };
                const newSessions = [...prev];
                newSessions[sessionIndex] = updatedSession;
                return newSessions;
              });
            }
          }).catch(() => {});
        }).catch(() => {});
      };

      // Throttle high-frequency token stream commits (~15fps) so ReactMarkdown & Sidebar don't freeze the main thread
      let pendingStreamPayload: {
        streamText: string;
        generatedImages?: string[];
        generatedVideos?: string[];
        generatedAudios?: string[];
        originalImageForEdit?: string;
        webSources?: any[];
        pluginSources?: any[];
        artifacts?: any[];
      } | null = null;
      let streamFlushTimer: ReturnType<typeof setTimeout> | null = null;

      const flushPendingStream = () => {
        if (streamFlushTimer) {
          clearTimeout(streamFlushTimer);
          streamFlushTimer = null;
        }
        const payload = pendingStreamPayload;
        if (!payload || abortSignal.aborted) return;
        pendingStreamPayload = null;
        setSessions((prev) =>
          prev.map((s) =>
            s.id === currentSessionId
              ? {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === aiMessageId
                      ? {
                          ...m,
                          content: payload.streamText,
                          generatedImages: payload.generatedImages ? [...payload.generatedImages] : m.generatedImages,
                          generatedVideos: payload.generatedVideos ? [...payload.generatedVideos] : m.generatedVideos,
                          generatedAudios: payload.generatedAudios ? [...payload.generatedAudios] : m.generatedAudios,
                          originalImageForEdit:
                            payload.originalImageForEdit !== undefined ? payload.originalImageForEdit : m.originalImageForEdit,
                          webSources: payload.webSources || m.webSources,
                          pluginSources: payload.pluginSources || m.pluginSources,
                          artifacts: payload.artifacts || m.artifacts,
                        }
                      : m
                  ),
                }
              : s
          )
        );
      };

      let pendingAgentEvents: AgentEvent[] | null = null;
      let agentEventFlushTimer: ReturnType<typeof setTimeout> | null = null;

      const flushPendingAgentEvents = () => {
        if (agentEventFlushTimer) {
          clearTimeout(agentEventFlushTimer);
          agentEventFlushTimer = null;
        }
        const eventsToCommit = pendingAgentEvents;
        if (!eventsToCommit || abortSignal.aborted) return;
        pendingAgentEvents = null;
        setSessions((prev) =>
          prev.map((s) =>
            s.id === currentSessionId
              ? {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === aiMessageId ? { ...m, agentEvents: [...eventsToCommit] } : m,
                  ),
                }
              : s,
          ),
        );
      };

      let response: any;
      try {
        if (mode === "agent") {
          const amaiStart = Date.now();
          const idempotencyKey = `idem_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
          const amaiBody = {
            prompt: content,
            mode: "agent",
            conversationId: currentSessionId,
            idempotencyKey,
            memoriesEnabled: localStorage.getItem("adi_reference_memories") !== "false" && !isUnpersonalized,
            isTemporaryChat: isSessionTemp,
            isUnpersonalized,
            attachments: (attachments || []).map((a, idx) => ({
              name: mediaItems?.[idx]?.fileName || `attachment-${idx + 1}`,
              type: mediaItems?.[idx]?.mimeType || "application/octet-stream",
              dataUrl: a,
            })),
            history: history.slice(-8).map((m) => ({ role: m.role, content: m.content })),
          };

          const { finalAmaiPayload, streamedText } = await streamAmaiExecution({
            sessionId: currentSessionId,
            aiMessageId,
            amaiBody,
            abortSignal,
          });

          const resolvedRunStatus = finalAmaiPayload?.runStatus || "completed";
          response = {
            text:
              finalAmaiPayload?.finalResponse ||
              streamedText ||
              (resolvedRunStatus === "requires_approval"
                ? "Authorization is required before running external or state-changing actions."
                : "Multi-agent orchestration completed."),
            actualModelUsed: "adi-amai-supervisor",
            actualThinkingUsed: "deep",
            responseMode: "Adi Multi-Agent (AMAI)",
            responseDurationMs: finalAmaiPayload?.durationMs || Date.now() - amaiStart,
            fallbackTriggered: false,
            webSources: finalAmaiPayload?.sources,
            pluginSources: finalAmaiPayload?.pluginSources,
            artifacts: finalAmaiPayload?.artifacts,
            pendingConfirmations: finalAmaiPayload?.pendingConfirmations,
            amaiRunId: finalAmaiPayload?.runId,
            amaiIdempotencyKey: idempotencyKey,
            amaiRunStatus: resolvedRunStatus,
          };
        } else {
          response = await chatWithAdi(
            [...history, userMessage],
            (streamText, generatedImages, generatedVideos, generatedAudios, originalImageForEdit, webSources, pluginSources, artifacts) => {
              if (abortSignal.aborted) return;
              const isInitialMediaPlaceholder = !pendingStreamPayload && !streamFlushTimer && (
                streamText.includes("<adi-generating-image") ||
                (generatedImages && generatedImages.length > 0)
              );
              pendingStreamPayload = {
                streamText,
                generatedImages,
                generatedVideos,
                generatedAudios,
                originalImageForEdit,
                webSources,
                pluginSources,
                artifacts,
              };
              if (isInitialMediaPlaceholder) {
                flushPendingStream();
              } else if (!streamFlushTimer) {
                streamFlushTimer = setTimeout(flushPendingStream, 32);
              }
            },
            abortControllerRef.current.signal,
            effectiveModel,
            language,
            adiType,
            imageApiModel,
            videoApiModel,
            threeDGenerationEngine,
            allowThreeDFallback,
            (events) => {
              if (abortSignal.aborted) return;
              pendingAgentEvents = events;
              if (!agentEventFlushTimer) {
                agentEventFlushTimer = setTimeout(flushPendingAgentEvents, 65);
              }
            },
            effectiveThinking,
            undefined,
            isUnpersonalized ? [] : plugins,
            requestPluginConfirmation,
            adiEngine,
            isSessionTemp,
            effectiveTempMode
          );
        }
      } finally {
        if (streamFlushTimer) {
          clearTimeout(streamFlushTimer);
          streamFlushTimer = null;
        }
        if (agentEventFlushTimer) {
          clearTimeout(agentEventFlushTimer);
          agentEventFlushTimer = null;
        }
        pendingStreamPayload = null;
        if (pendingAgentEvents && !abortSignal.aborted) {
          flushPendingAgentEvents();
        }
        pendingAgentEvents = null;
      }

      runSmartTitleIfNeeded();

      setSessions((prev) =>
        prev.map((s) =>
          s.id === currentSessionId
            ? {
                ...s,
                messages: s.messages.map((m) =>
                  m.id === aiMessageId ? { 
                    ...m, 
                    content: response.text || m.content, 
                    modelRequested: effectiveModel,
                    adiEngineUsed: adiEngine,
                    actualModelUsed: response.actualModelUsed, 
                    actualThinkingUsed: response.actualThinkingUsed, 
                    responseMode: response.responseMode,
                    responseDurationMs: response.responseDurationMs,
                    responseModelPublicId: response.responseModelPublicId,
                    fallbackTriggered: response.fallbackTriggered,
                    switchNotice: response.switchNotice || m.switchNotice,
                    generatedImages: response.images || m.generatedImages,
                    originalImageForEdit: response.originalImageForEdit || m.originalImageForEdit,
                    generatedVideos: response.videos || m.generatedVideos, 
                    generatedAudios: response.audios || m.generatedAudios,
                    webSources: response.webSources || m.webSources,
                    pluginSources: response.pluginSources || m.pluginSources,
                    artifacts: response.artifacts || m.artifacts,
                    pendingConfirmations: response.pendingConfirmations !== undefined ? response.pendingConfirmations : m.pendingConfirmations,
                    amaiRunId: response.amaiRunId || m.amaiRunId,
                    amaiIdempotencyKey: response.amaiIdempotencyKey || m.amaiIdempotencyKey,
                    amaiRunStatus: response.amaiRunStatus || m.amaiRunStatus,
                  } : m
                ),
              }
            : s
        )
      );

      if (!isSessionTemp && ((response.images && response.images.length > 0) || (response.videos && response.videos.length > 0) || (response.audios && response.audios.length > 0))) {
        (async () => {
          try {
            let tok = auth.currentUser ? await auth.currentUser.getIdToken() : "";
            if (!tok) tok = localStorage.getItem("adi_api_keys_local_session") || "";
            if (!tok) return;
            const saveMediaItem = async (dataUrl: string, kind: "image" | "video" | "audio") => {
              if (!dataUrl || !dataUrl.startsWith("data:")) return;
              await apiFetch("/api/media/save", {
                method: "POST",
                headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}` },
                body: JSON.stringify({ dataUrl, kind, prompt: content.slice(0, 200), model: response.actualModelUsed }),
              }).catch(() => {});
            };
            (response.images || []).forEach((img: string) => saveMediaItem(img, "image"));
            (response.videos || []).forEach((vid: string) => saveMediaItem(vid, "video"));
            (response.audios || []).forEach((aud: string) => saveMediaItem(aud, "audio"));
          } catch {}
        })();
      }

      if (response.images && response.images.length > 0 && !isSessionTemp) {
        const uid = user?.uid || localStorage.getItem("adi_current_user_uid") || "guest";
        import("./services/storageManager").then(({ persistGeneratedImageToSupabase }) => {
          response.images?.forEach((img: string, idx: number) => {
            persistGeneratedImageToSupabase(img, aiMessageId, idx, uid).then((res) => {
              if (res?.downloadURL && res.downloadURL !== img) {
                setSessions((prev) =>
                  prev.map((s) =>
                    s.id === currentSessionId
                      ? {
                          ...s,
                          messages: s.messages.map((m) =>
                            m.id === aiMessageId
                              ? {
                                  ...m,
                                  generatedImages: m.generatedImages?.map((existing, existingIdx) =>
                                    existingIdx === idx ? res.downloadURL : existing
                                  ),
                                }
                              : m
                          ),
                        }
                      : s
                  )
                );
              }
            }).catch(() => {});
          });
        }).catch(() => {});
      }

      // Memory extraction must NEVER run for temporary or unpersonalized sessions
      if (user?.uid && !isSessionTemp && !isUnpersonalized) {
          try {
              const { updateUserMemory } = await import('./services/gemini');
              updateUserMemory(user.uid, [...history, userMessage, { id: aiMessageId, role: 'assistant', content: response.text || "", timestamp: new Date() }], isSessionTemp, isUnpersonalized);
          } catch(e) {}
      }

      // Guarantee immediate persistence of the completed conversation (skip temporary chats)
      const completedUid = user?.uid || localStorage.getItem("adi_current_user_uid");
      if (completedUid && currentSessionId && !isSessionTemp) {
        setSessions((curr) => {
          const finishedSession = curr.find(s => s.id === currentSessionId);
          if (finishedSession && isSessionStarted(finishedSession) && !finishedSession.isTemporary) {
            saveSessionsLocally(curr, completedUid, { activeSessionOnly: finishedSession });
            import("./services/supabase").then(({ saveSessionToSupabase }) => {
              return saveSessionToSupabase(finishedSession, completedUid);
            }).catch(() => {});
            saveSessionToFirebase(completedUid, finishedSession).catch(() => {});
          }
          return curr;
        });
      }

      if (
        completedUid &&
        currentSessionId &&
        !isSessionTemp &&
        typeof document !== "undefined" &&
        document.visibilityState === "hidden"
      ) {
        const preview = String(response?.text || "").replace(/\s+/g, " ").trim().slice(0, 140);
        emitClientNotificationEvent({
          eventId: `resp_${aiMessageId}`,
          category: "responses",
          eventType: "response_ready",
          title: "Adi AI finished responding",
          body: preview || "Your reply is ready to view.",
          deepLink: `/?session=${encodeURIComponent(currentSessionId)}`,
          metadata: { sessionId: currentSessionId, messageId: aiMessageId },
        }).catch(() => {});
      }

    } catch (error: any) {
      const errStr = (typeof error?.message === 'string' ? error.message : JSON.stringify(error || '')).toLowerCase();
      const isQuota = errStr.includes('quota') || errStr.includes('resource_exhausted') || errStr.includes('429') || errStr.includes('rate-limit') || errStr.includes('rate_limit') || errStr.includes('limit reached');
      const is503 = errStr.includes('503') || errStr.includes('high demand') || errStr.includes('unavailable') || errStr.includes('capacity');

      if (isQuota) {
          let errorText = "Adi AI is temporarily rate-limited.\nToo many requests were made in a short time. Please try again in 30 seconds.";
          if (error?.message && (error.message.includes("limit reached") || error.message.includes("usage limit") || error.message.includes("rate-limited"))) {
            errorText = error.message;
          }
          
          if (!aiMessageId) {
             const errorMessage: Message = {
               id: crypto.randomUUID(),
               role: "assistant",
               content: errorText,
               timestamp: new Date(),
               isError: true,
             };
             setSessions(prev => prev.map(s => s.id === currentSessionId ? { ...s, messages: [...s.messages, errorMessage] } : s));
          } else {
             setSessions((prev) =>
              prev.map((s) => {
                if (s.id !== currentSessionId) return s;
                return {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === aiMessageId ? { ...m, content: errorText, isError: true } : m
                  ),
                };
              })
            );
          }
          setIsLoading(false);
          return;
      }

      if (is503) {
          let errorText = "Adi AI is currently experiencing temporary high demand. Please wait a moment and try again.";
          
          if (!aiMessageId) {
             const errorMessage: Message = {
               id: crypto.randomUUID(),
               role: "assistant",
               content: errorText,
               timestamp: new Date(),
               isError: true,
             };
             setSessions(prev => prev.map(s => s.id === currentSessionId ? { ...s, messages: [...s.messages, errorMessage] } : s));
          } else {
             setSessions((prev) =>
              prev.map((s) => {
                if (s.id !== currentSessionId) return s;
                return {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === aiMessageId ? { ...m, content: errorText, isError: true } : m
                  ),
                };
              })
            );
          }
          setIsLoading(false);
          return;
      }
      
      const isAbort = error?.name === 'AbortError' || error?.message?.toLowerCase().includes('abort') || error?.message?.includes('Request was stopped');
      if (!isAbort) {
          console.warn("[Adi AI] App caught non-critical error:", error?.message || error);
      }
      const rawErrMsg = typeof error?.message === "string" ? error.message.trim() : "";
      let errorText = rawErrMsg && rawErrMsg.length > 0 && rawErrMsg.length < 320
        ? `An error occurred: ${rawErrMsg}`
        : "An error occurred\nThe Response was Stopped";
      if (isAbort) {
         errorText = "You Stopped the Response";
      }

      setSessions((prev) =>
        prev.map((s) =>
          s.id === currentSessionId
            ? { 
                ...s, 
                messages: s.messages.map(m => 
                  m.id === aiMessageId 
                    ? { 
                        ...m, 
                        content: m.content 
                          ? (m.content.includes(errorText) ? m.content : m.content + `\n\n${errorText}`) 
                          : errorText 
                      }
                    : m
                ) 
              }
            : s,
        ),
      );
    } finally {
      activeSendLockRef.current = false;
      setIsLoading(false);
      abortControllerRef.current = null;
    }
  };

  const handleSendRef = useRef(handleSend);
  handleSendRef.current = handleSend;

  const handleRegenerate = useCallback(async (messageId: string, retryMode?: string) => {
    // Finds the message and triggers a rewrite
    const currentSessionId = activeSessionIdRef.current;
    if (!currentSessionId || isLoadingRef.current) return;

    const session = sessionsRef.current.find((s) => s.id === currentSessionId);
    if (!session) return;

    const messageIndex = session.messages.findIndex((m) => m.id === messageId);
    if (messageIndex === -1) return;

    // Find the last user message before this AI message
    let lastUserMessageIndex = -1;
    for (let i = messageIndex - 1; i >= 0; i--) {
      if (session.messages[i].role === "user") {
        lastUserMessageIndex = i;
        break;
      }
    }

    if (lastUserMessageIndex === -1) return;

    const lastUserMessage = session.messages[lastUserMessageIndex];
    // Remove the previous user message from history array to avoid duplicate when we send it again
    const historyBeforeUserMessage = session.messages.slice(0, lastUserMessageIndex);

    setSessions((prev) =>
      prev.map((s) =>
        s.id === currentSessionId ? { ...s, messages: historyBeforeUserMessage } : s,
      ),
    );

    handleSendRef.current(lastUserMessage.content, lastUserMessage.attachments, historyBeforeUserMessage, retryMode);
  }, []);

  const handleEditMessage = useCallback((messageId: string, newContent: string) => {
    const currentSessionId = activeSessionIdRef.current;
    if (!currentSessionId) return;

    const session = sessionsRef.current.find((s) => s.id === currentSessionId);
    if (!session) return;

    const messageIndex = session.messages.findIndex((m) => m.id === messageId);
    if (messageIndex === -1) return;

    // truncate history before resend
    const history = session.messages.slice(0, messageIndex);

    setSessions((prev) =>
      prev.map((s) =>
        s.id === currentSessionId ? { ...s, messages: history } : s,
      ),
    );

    handleSendRef.current(newContent, session.messages[messageIndex].attachments, history);
  }, []);

  const handleStop = useCallback(() => {
    if (typeof window !== "undefined" && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    if (activeAmaiRunRef.current?.runId) {
      const { runId, authTok } = activeAmaiRunRef.current;
      activeAmaiRunRef.current = null;
      apiFetch(`/api/amai/runs/${encodeURIComponent(runId)}/cancel`, {
        method: "POST",
        headers: authTok ? { Authorization: `Bearer ${authTok}` } : {},
      }).catch(() => {});
    }
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      setIsLoading(false);
      
      const currentSessionId = activeSessionId;
      if (currentSessionId) {
        setSessions((prev) =>
          prev.map((s) =>
            s.id === currentSessionId
              ? {
                  ...s,
                  messages: s.messages.map((m, i) =>
                    i === s.messages.length - 1 && m.role === "assistant"
                      ? { 
                          ...m, 
                          amaiRunStatus: m.amaiRunStatus === "running" ? "cancelled" : m.amaiRunStatus,
                          content: m.content 
                            ? (m.content.includes("You Stopped the Response") ? m.content : m.content + "\n\nYou Stopped the Response") 
                            : "You Stopped the Response" 
                        }
                      : m
                  ),
                }
              : s
          )
        );
      }
      abortControllerRef.current = null;
    }
  }, [activeSessionId]);

  const handleApproveAmaiConfirmation = useCallback(
    async (messageId: string, confirmations: PendingToolConfirmation[], approved: boolean) => {
      const currentSessions = sessionsRef.current;
      const targetSession =
        currentSessions.find((s) => s.id === activeSessionId && s.messages.some((m) => m.id === messageId)) ||
        currentSessions.find((s) => s.messages.some((m) => m.id === messageId));
      if (!targetSession) return;

      const msgIndex = targetSession.messages.findIndex((m) => m.id === messageId);
      if (msgIndex < 0) return;
      const assistantMsg = targetSession.messages[msgIndex];
      const sessionId = targetSession.id;

      if (!approved) {
        if (assistantMsg.amaiRunId) {
          const tok = await resolveAmaiAuthToken();
          apiFetch(`/api/amai/runs/${encodeURIComponent(assistantMsg.amaiRunId)}/cancel`, {
            method: "POST",
            headers: tok ? { Authorization: `Bearer ${tok}` } : {},
          }).catch(() => {});
        }
        setSessions((prev) =>
          prev.map((s) =>
            s.id === sessionId
              ? {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === messageId
                      ? {
                          ...m,
                          pendingConfirmations: [],
                          amaiRunStatus: "cancelled",
                          agentEvents: m.agentEvents?.map((ev) =>
                            ev.status === "requires_approval"
                              ? { ...ev, status: "cancelled", stateLabel: "Cancelled", resultSummary: "Declined by user." }
                              : ev
                          ),
                          content: m.content
                            ? `${m.content}\n\nAction declined by user.`
                            : "Action declined by user.",
                        }
                      : m
                  ),
                }
              : s
          )
        );
        return;
      }

      const precedingUserMsg = [...targetSession.messages.slice(0, msgIndex)]
        .reverse()
        .find((m) => m.role === "user");
      const userPrompt = precedingUserMsg?.content || "Execute the approved action.";
      const priorHistory = targetSession.messages
        .slice(0, Math.max(0, msgIndex - 1))
        .slice(-8)
        .map((m) => ({ role: m.role, content: m.content }));

      const isSessionTemp = isTemporaryChat || !!targetSession.isTemporary;
      const effectiveTempMode = targetSession.tempChatMode || tempChatMode || "unpersonalized";
      const isUnpersonalized = isSessionTemp && effectiveTempMode === "unpersonalized";

      setIsLoading(true);
      abortControllerRef.current = new AbortController();
      const abortSignal = abortControllerRef.current.signal;
      const resumeStart = Date.now();
      const idempotencyKey =
        assistantMsg.amaiIdempotencyKey || `idem_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

      try {
        const { finalAmaiPayload, streamedText } = await streamAmaiExecution({
          sessionId,
          aiMessageId: messageId,
          abortSignal,
          initialTimeline: assistantMsg.agentEvents || [],
          amaiBody: {
            prompt: userPrompt,
            mode: "agent",
            conversationId: sessionId,
            idempotencyKey,
            memoriesEnabled: localStorage.getItem("adi_reference_memories") !== "false" && !isUnpersonalized,
            isTemporaryChat: isSessionTemp,
            isUnpersonalized,
            attachments: (precedingUserMsg?.attachments || []).map((a, idx) => ({
              name: precedingUserMsg?.mediaItems?.[idx]?.fileName || `attachment-${idx + 1}`,
              type: precedingUserMsg?.mediaItems?.[idx]?.mimeType || "application/octet-stream",
              dataUrl: a,
            })),
            history: priorHistory,
            confirmationTokens: confirmations.map((c) => c.confirmationToken).filter(Boolean),
            confirmedActions: confirmations.map((c) => c.toolId || c.toolName).filter(Boolean),
          },
        });

        setSessions((prev) =>
          prev.map((s) =>
            s.id === sessionId
              ? {
                  ...s,
                  messages: s.messages.map((m) =>
                    m.id === messageId
                      ? {
                          ...m,
                          content: finalAmaiPayload?.finalResponse || streamedText || m.content,
                          responseDurationMs: finalAmaiPayload?.durationMs || Date.now() - resumeStart,
                          webSources: finalAmaiPayload?.sources || m.webSources,
                          pluginSources: finalAmaiPayload?.pluginSources || m.pluginSources,
                          artifacts: finalAmaiPayload?.artifacts || m.artifacts,
                          pendingConfirmations: finalAmaiPayload?.pendingConfirmations || [],
                          amaiRunId: finalAmaiPayload?.runId || m.amaiRunId,
                          amaiIdempotencyKey: idempotencyKey,
                          amaiRunStatus: finalAmaiPayload?.runStatus || "completed",
                        }
                      : m
                  ),
                }
              : s
          )
        );
      } catch (err: any) {
        if (!abortSignal.aborted) {
          setSessions((prev) =>
            prev.map((s) =>
              s.id === sessionId
                ? {
                    ...s,
                    messages: s.messages.map((m) =>
                      m.id === messageId
                        ? {
                            ...m,
                            amaiRunStatus: "failed",
                            pendingConfirmations: [],
                            content: err?.message || "Failed to execute approved action.",
                            isError: true,
                          }
                        : m
                    ),
                  }
                : s
            )
          );
        }
      } finally {
        setIsLoading(false);
        abortControllerRef.current = null;
      }
    },
    [activeSessionId, isTemporaryChat, tempChatMode, resolveAmaiAuthToken, streamAmaiExecution]
  );

  // Global Keyboard Shortcuts for Power Users:
  // - New Chat: Ctrl+N / Cmd+N
  // - Toggle Sidebar: Ctrl+B / Cmd+B
  // - Stop Response: Esc
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      // 1. Esc: Stop generation if AI is currently streaming
      if (e.key === "Escape") {
        if (isLoading) {
          e.preventDefault();
          handleStop();
          setShortcutToast("Response stopped (Esc)");
          setTimeout(() => setShortcutToast(null), 2000);
          return;
        }
      }

      // 2. Ctrl+N / Cmd+N: New Chat
      if ((e.ctrlKey || e.metaKey) && (e.key === "n" || e.key === "N")) {
        e.preventDefault();
        handleNewChat();
        setShortcutToast("New Chat started (Ctrl+N)");
        setTimeout(() => setShortcutToast(null), 2000);
        return;
      }

      // 3. Ctrl+B / Cmd+B: Toggle Sidebar
      if ((e.ctrlKey || e.metaKey) && (e.key === "b" || e.key === "B")) {
        e.preventDefault();
        setIsSidebarOpen((prev) => !prev);
        setShortcutToast("Sidebar toggled (Ctrl+B)");
        setTimeout(() => setShortcutToast(null), 2000);
        return;
      }
    };

    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => window.removeEventListener("keydown", handleGlobalKeyDown);
  }, [isLoading, handleNewChat, handleStop]);

  const deleteSession = useCallback(async (id: string) => {
    const targetSession = sessionsRef.current.find((s) => s.id === id);
    const wasTemporary = Boolean(targetSession?.isTemporary);
    const isDeletingActive = activeSessionIdRef.current === id || activeSessionId === id;
    const remaining = sessionsRef.current.filter((s) => s.id !== id);
    const remainingNonTemp = remaining.filter((s) => !s.isTemporary);

    saveSessionsLocally(remainingNonTemp, user?.uid, { immediate: true });

    if (isDeletingActive) {
      if (wasTemporary) {
        isTemporaryChatRef.current = false;
        setIsTemporaryChat(false);
      }
      const nextFreshId = crypto.randomUUID();
      activeSessionIdRef.current = nextFreshId;
      initialFreshSessionId.current = nextFreshId;
      setActiveSessionId(nextFreshId);
      setSessions([
        {
          id: nextFreshId,
          title: "New Chat",
          messages: [],
          createdAt: new Date(),
          updatedAt: new Date(),
          isTemporary: false,
        },
        ...remaining.filter(isSessionStarted),
      ]);
    } else {
      setSessions(remaining);
    }

    if (user && !wasTemporary) {
       try {
         await Promise.allSettled([
           deleteSessionFromFirebase(user.uid, id),
           import("./services/supabase").then(({ deleteSessionFromSupabase }) =>
             deleteSessionFromSupabase(id, user.uid)
           ),
         ]);
       } catch (error) {
         console.warn("Failed to delete session", error);
       }
    }
  }, [user, activeSessionId, setActiveSessionId]);

  const handleSaveTemporaryChat = useCallback(async () => {
    const currentId = activeSessionIdRef.current || activeSessionId;
    const target = sessionsRef.current.find((s) => s.id === currentId);
    if (!target) return;

    const firstUserMsg = target.messages.find((m) => m.role === "user" && m.content?.trim());
    let resolvedTitle = target.title;
    if (!resolvedTitle || resolvedTitle === "Temporary Chat" || resolvedTitle === "New Chat") {
      if (firstUserMsg?.content) {
        const clean = firstUserMsg.content.trim().replace(/\s+/g, " ");
        resolvedTitle = clean.slice(0, 36) + (clean.length > 36 ? "..." : "");
      } else {
        resolvedTitle = "Saved Chat";
      }
    }

    const savedSession: ChatSession = {
      ...target,
      title: resolvedTitle,
      isTemporary: false,
      updatedAt: new Date(),
    };

    isTemporaryChatRef.current = false;
    setIsTemporaryChat(false);
    setSessions((prev) => prev.map((s) => (s.id === savedSession.id ? savedSession : s)));

    try {
      localStorage.setItem("adi_active_session_id", savedSession.id);
    } catch {}

    const nonTempSessions = sessionsRef.current
      .map((s) => (s.id === savedSession.id ? savedSession : s))
      .filter((s) => !s.isTemporary);

    saveSessionsLocally(nonTempSessions, user?.uid, {
      activeSessionOnly: isSessionStarted(savedSession) ? savedSession : undefined,
      immediate: true,
    });

    const effectiveUid = user?.uid || (typeof localStorage !== "undefined" ? localStorage.getItem("adi_current_user_uid") : null);
    if (effectiveUid && isSessionStarted(savedSession)) {
      import("./services/supabase")
        .then(({ saveSessionToSupabase }) => saveSessionToSupabase(savedSession, effectiveUid))
        .catch(() => {});
      saveSessionToFirebase(effectiveUid, savedSession).catch(() => {});
    }

    if (firstUserMsg && target.messages.length > 0) {
      import("./services/gemini")
        .then(({ generateSmartChatTitle }) => generateSmartChatTitle(savedSession.messages))
        .then((res) => {
          if (res?.title && res.confidence > 0.4) {
            setSessions((prev) =>
              prev.map((s) => (s.id === savedSession.id ? { ...s, title: res.title } : s))
            );
          }
        })
        .catch(() => {});
    }

    setShortcutToast("Chat saved to history");
    setTimeout(() => setShortcutToast(null), 2500);
  }, [activeSessionId, user]);

  const renameSession = useCallback(async (id: string, newTitle: string) => {
    setSessions((prev) =>
      prev.map((s) => (s.id === id ? { ...s, title: newTitle } : s))
    );
    const sessionToSave = sessions.find(s => s.id === id);
    if (user && sessionToSave) {
      const updated = { ...sessionToSave, title: newTitle, updatedAt: new Date() };
      try {
        await Promise.allSettled([
          saveSessionToFirebase(user.uid, updated),
          import("./services/supabase").then(({ saveSessionToSupabase }) =>
            saveSessionToSupabase(updated, user.uid)
          ),
        ]);
      } catch (error) {
        console.warn("Failed to rename session", error);
      }
    }
  }, [user, sessions]);

  const togglePinSession = useCallback(async (id: string) => {
    setSessions((prev) =>
      prev.map((s) => (s.id === id ? { ...s, isPinned: !s.isPinned } : s))
    );
    const sessionToSave = sessions.find(s => s.id === id);
    if (user && sessionToSave) {
      const updated = { ...sessionToSave, isPinned: !sessionToSave.isPinned, updatedAt: new Date() };
      try {
        await Promise.allSettled([
          saveSessionToFirebase(user.uid, updated),
          import("./services/supabase").then(({ saveSessionToSupabase }) =>
            saveSessionToSupabase(updated, user.uid)
          ),
        ]);
      } catch (error) {
        console.warn("Failed to pin session", error);
      }
    }
  }, [user, sessions]);

  const handleArchiveSession = useCallback(async (id: string) => {
    const target = sessionsRef.current.find((s) => s.id === id) || sessions.find((s) => s.id === id);
    if (!target) return;
    if (target.isTemporary) {
      setShortcutToast("Temporary chats can't be archived");
      return;
    }
    const updatedTarget = { ...target, isArchived: true, updatedAt: new Date() };
    const nextSessions = sessionsRef.current.map((s) =>
      s.id === id ? updatedTarget : s
    );
    setSessions(nextSessions);
    saveSessionsLocally(
      nextSessions.filter((s) => !s.isTemporary),
      user?.uid,
      { immediate: true }
    );
    setShortcutToast("Chat archived");
    if (user) {
      try {
        await Promise.allSettled([
          saveSessionToFirebase(user.uid, updatedTarget),
          import("./services/supabase").then(({ saveSessionToSupabase }) =>
            saveSessionToSupabase(updatedTarget, user.uid)
          ),
        ]);
      } catch (error) {
        console.warn("Failed to archive session", error);
      }
    }
    if (activeSessionId === id) {
      handleNewChat();
    }
  }, [user, sessions, activeSessionId, handleNewChat]);

  const handleUnarchiveSession = useCallback(async (id: string) => {
    const target = sessionsRef.current.find((s) => s.id === id) || sessions.find((s) => s.id === id);
    if (!target) return;
    const updatedTarget = { ...target, isArchived: false, updatedAt: new Date() };
    const nextSessions = sessionsRef.current.map((s) =>
      s.id === id ? updatedTarget : s
    );
    setSessions(nextSessions);
    saveSessionsLocally(
      nextSessions.filter((s) => !s.isTemporary),
      user?.uid,
      { immediate: true }
    );
    setShortcutToast("Chat restored from archive");
    if (user) {
      try {
        await Promise.allSettled([
          saveSessionToFirebase(user.uid, updatedTarget),
          import("./services/supabase").then(({ saveSessionToSupabase }) =>
            saveSessionToSupabase(updatedTarget, user.uid)
          ),
        ]);
      } catch (error) {
        console.warn("Failed to unarchive session", error);
      }
    }
  }, [user, sessions]);

  const handleShare = async () => {
    if (!activeSession) return;
    
    // Create a shareable URL or export the conversation text.
    // For simplicity, we just share a text summary or the current URL.
    const shareText = `Check out my conversation with Adi AI: ${activeSession.title}`;
    // Add cache buster _v param so mobile always fetches latest html
    const cacheBuster = Date.now();
    const shareUrl = `${window.location.origin}?session=${activeSessionId}&_v=${cacheBuster}`;
    
    try {
      if (navigator.share) {
        await navigator.share({
          title: 'Adi AI Chat',
          text: shareText,
          url: shareUrl,
        });
      } else {
        await navigator.clipboard.writeText(`${shareText} - ${shareUrl}`);
        setShortcutToast('Link copied to clipboard!');
      }
    } catch (err) {
      console.error("Error sharing:", err);
    }
  };

  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const showScrollBottomRef = useRef(false);
  showScrollBottomRef.current = showScrollBottom;
  const scrollRafRef = useRef<number | null>(null);
  const autoScrollRafRef = useRef<number | null>(null);

  const [sidebarDragOffset, setSidebarDragOffset] = useState<number | undefined>(undefined);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const touchCurrentRef = useRef<{ x: number; y: number } | null>(null);
  const swipeDirectionRef = useRef<'horizontal' | 'vertical' | null>(null);
  const touchDragRafRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current);
      if (autoScrollRafRef.current !== null) cancelAnimationFrame(autoScrollRafRef.current);
      if (touchDragRafRef.current !== null) cancelAnimationFrame(touchDragRafRef.current);
    };
  }, []);

  const onTouchStart = useCallback((e: React.TouchEvent) => {
    if (isLargeScreenRef.current || isCodexModeRef.current || e.targetTouches.length !== 1) {
      touchStartRef.current = null;
      return;
    }
    const startX = e.targetTouches[0].clientX;
    const startY = e.targetTouches[0].clientY;
    const canOpenFromEdge = !isSidebarOpenRef.current && startX <= 40;
    const canCloseOpenDrawer = isSidebarOpenRef.current;
    if (!canOpenFromEdge && !canCloseOpenDrawer) {
      touchStartRef.current = null;
      return;
    }
    touchStartRef.current = { x: startX, y: startY };
    touchCurrentRef.current = null;
    swipeDirectionRef.current = null;
  }, []);

  const onTouchMove = useCallback((e: React.TouchEvent) => {
    const start = touchStartRef.current;
    if (!start || e.targetTouches.length !== 1) return;
    const currentX = e.targetTouches[0].clientX;
    const currentY = e.targetTouches[0].clientY;

    if (!swipeDirectionRef.current) {
      const dx = Math.abs(currentX - start.x);
      const dy = Math.abs(currentY - start.y);
      if (dx > 5 || dy > 5) {
        if (dy >= dx) {
          swipeDirectionRef.current = 'vertical';
          touchStartRef.current = null;
          setSidebarDragOffset((prev) => (prev !== undefined ? undefined : prev));
          return;
        }
        swipeDirectionRef.current = 'horizontal';
      } else {
        return;
      }
    }

    if (swipeDirectionRef.current !== 'horizontal') return;
    touchCurrentRef.current = { x: currentX, y: currentY };

    if (touchDragRafRef.current === null) {
      touchDragRafRef.current = requestAnimationFrame(() => {
        touchDragRafRef.current = null;
        const s = touchStartRef.current;
        const c = touchCurrentRef.current;
        if (!s || !c || swipeDirectionRef.current !== 'horizontal' || isLargeScreenRef.current) return;
        const distanceX = c.x - s.x;
        const nextOffset = !isSidebarOpenRef.current
          ? Math.round(Math.min(0, -window.innerWidth + distanceX))
          : Math.round(Math.min(0, distanceX));
        setSidebarDragOffset(nextOffset);
      });
    }
  }, []);

  const onTouchEnd = useCallback(() => {
    if (touchDragRafRef.current !== null) {
      cancelAnimationFrame(touchDragRafRef.current);
      touchDragRafRef.current = null;
    }
    const start = touchStartRef.current;
    const current = touchCurrentRef.current;
    const dir = swipeDirectionRef.current;
    touchStartRef.current = null;
    touchCurrentRef.current = null;
    swipeDirectionRef.current = null;
    setSidebarDragOffset((prev) => (prev !== undefined ? undefined : prev));

    if (!start || !current || dir !== 'horizontal') return;
    const distanceX = start.x - current.x;
    const minSwipeDistance = 50;
    const isLeftSwipe = distanceX > minSwipeDistance;
    const isRightSwipe = distanceX < -minSwipeDistance;

    if (isRightSwipe && !isSidebarOpenRef.current && start.x < 40) {
      setIsSidebarOpen(true);
    } else if (isLeftSwipe && isSidebarOpenRef.current && window.innerWidth < 1024) {
      setIsSidebarOpen(false);
    }
  }, []);

  useEffect(() => {
    if (!scrollRef.current || showScrollBottom) return;
    if (autoScrollRafRef.current !== null) cancelAnimationFrame(autoScrollRafRef.current);
    autoScrollRafRef.current = requestAnimationFrame(() => {
      autoScrollRafRef.current = null;
      if (scrollRef.current && !showScrollBottomRef.current) {
        scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      }
    });
  }, [activeSessionId, activeMessagesLength, lastMessageContentLength, isLoading, showScrollBottom, isLiveMode, hasUserSentMessage]);

  const saveGeneratedImageToGallery = useCallback(async (imgResult: any, studioPrompt: string, modeLabel: string) => {
    const { uploadMediaFile, dataUrlToBlob } = await import("./services/mediaStorage");
    const { cacheGeneratedImage, saveSessionToIndexedDB } = await import("./services/indexedDBCache");

    let storedUrl = imgResult.imageUrl;
    try {
      if (typeof imgResult.imageUrl === "string" && imgResult.imageUrl.startsWith("data:")) {
        const blob = dataUrlToBlob(imgResult.imageUrl);
        const uploadedMeta = await uploadMediaFile(blob, {
          type: "image",
          width: imgResult.width || 1024,
          height: imgResult.height || 1024,
        });
        if (uploadedMeta?.downloadURL) {
          storedUrl = uploadedMeta.downloadURL;
        }
      } else if (typeof imgResult.imageUrl === "string") {
        const ref = await cacheGeneratedImage(`studio_${Date.now()}`, imgResult.imageUrl, studioPrompt);
        if (ref) storedUrl = ref;
      }
    } catch (persistErr) {
      console.warn("[ImageStudio] Persistence fallback notice:", persistErr);
    }

    const now = new Date();
    const userMsgId = `studio_u_${Date.now()}`;
    const botMsgId = `studio_a_${Date.now() + 1}`;
    const dimsText =
      imgResult.width && imgResult.height ? `${imgResult.width}×${imgResult.height} px` : "Native size";
    const assistantSummary = `Generated via **${imgResult.providerUsed || modeLabel}** (${dimsText}${
      imgResult.resolvedRatio ? ` · ${imgResult.resolvedRatio}` : ""
    }${imgResult.fixedSteps ? ` · ${imgResult.fixedSteps} steps` : ""}).`;

    const newMessages: any[] = [
      {
        id: userMsgId,
        role: "user",
        content: studioPrompt,
        timestamp: now,
        creationMode: "image",
      },
      {
        id: botMsgId,
        role: "assistant",
        content: assistantSummary,
        timestamp: new Date(now.getTime() + 10),
        generatedImages: [storedUrl],
        creationMode: "image",
      },
    ];

    const studioSessionId = "adi_image_studio_creations";
    let updatedTargetSession: ChatSession | null = null;
    setSessions((prev) => {
      const existing = prev.find((s) => s.id === studioSessionId);
      if (existing) {
        updatedTargetSession = {
          ...existing,
          messages: [...existing.messages, ...newMessages],
          updatedAt: now,
        };
        const next = [updatedTargetSession, ...prev.filter((s) => s.id !== studioSessionId)];
        saveSessionsLocally(next.filter((s) => !s.isTemporary), userRef.current?.uid, {
          activeSessionOnly: updatedTargetSession,
        });
        return next;
      }
      updatedTargetSession = {
        id: studioSessionId,
        title: "Image Studio Creations",
        messages: newMessages,
        createdAt: now,
        updatedAt: now,
      };
      const next = [updatedTargetSession, ...prev];
      saveSessionsLocally(next.filter((s) => !s.isTemporary), userRef.current?.uid, {
        activeSessionOnly: updatedTargetSession,
      });
      return next;
    });

    if (updatedTargetSession) {
      const uid = userRef.current?.uid;
      saveSessionToIndexedDB(updatedTargetSession, uid).catch(() => {});
      if (uid) {
        saveSessionToFirebase(uid, updatedTargetSession).catch(() => {});
      }
    }
    setShortcutToast("Saved image to Adi AI History");
  }, []);

  useEffect(() => {
    const onSaveEvent = (e: Event) => {
      const detail = (e as CustomEvent<any>).detail;
      if (!detail?.imageUrl || !detail?.prompt) return;
      saveGeneratedImageToGallery(detail, detail.prompt, detail.modeLabel || detail.providerUsed || "Pollinations AI (sana)");
    };
    window.addEventListener("adi-save-image-to-gallery", onSaveEvent);
    return () => window.removeEventListener("adi-save-image-to-gallery", onSaveEvent);
  }, [saveGeneratedImageToGallery]);

  const handleScroll = useCallback(() => {
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      if (!scrollRef.current) return;
      const { scrollTop, scrollHeight, clientHeight } = scrollRef.current;
      const isScrolledUp = scrollHeight - scrollTop - clientHeight > 150;
      const changed = isScrolledUp !== showScrollBottomRef.current;
      if (changed) {
        showScrollBottomRef.current = isScrolledUp;
        setShowScrollBottom(isScrolledUp);
      }
      if (changed || isScrolledUp) {
        window.dispatchEvent(new CustomEvent('adi-chat-scrolled', { detail: { isScrolledUp } }));
      }
    });
  }, []);

  const handleCloseSidebar = useCallback(() => setIsSidebarOpen(false), []);
  const handleSelectSessionFromSidebar = useCallback((id: string) => {
    window.dispatchEvent(new CustomEvent('spinLogo', { detail: { degrees: 1440, duration: 4 } }));
    setActiveSessionId(id);
    if (window.innerWidth < 1024) setIsSidebarOpen(false);
  }, []);
  const handleOpenSettingsFromSidebar = useCallback(() => {
    setSettingsInitialSection(null);
    setIsSettingsOpen(true);
  }, []);
  const handleOpenApiKeyFromSidebar = useCallback(() => setIsApiKeyScreenOpen(true), []);
  const handleEnterCodexFromSidebar = useCallback(() => setIsCodexMode(true), []);
  const handleOpenDeveloperModeFromSidebar = useCallback(() => setIsDeveloperModeOpen(true), []);
  const handleOpenPluginsFromSidebar = useCallback(() => setIsPluginsOpen(true), []);
  const handleOpenProfileFromSidebar = useCallback(() => setIsProfileMenuOpen(true), []);
  const handleShareSessionFromSidebar = useCallback((session: ChatSession) => {
    const shareText = `Check out my conversation with Adi AI: ${session.title}`;
    const shareUrl = `${window.location.origin}?session=${session.id}&_v=${Date.now()}`;
    if (navigator.share) {
      navigator.share({ title: session.title, text: shareText, url: shareUrl }).catch(() => {});
    } else {
      navigator.clipboard?.writeText(`${shareText} - ${shareUrl}`);
      setShortcutToast('Link copied to clipboard!');
    }
  }, []);
  const handleTemporaryChatFromSidebar = useCallback(() => {
    handleStartTemporaryChat();
  }, [handleStartTemporaryChat]);
  const handleOpenPersonaStudioFromSidebar = useCallback(() => setIsPersonaStudioOpen(true), []);
  const handleOpenGalleryFromSidebar = useCallback(() => setIsGalleryOpen(true), []);
  const handleOpenAgentsHubFromSidebar = useCallback(() => setIsAgentsHubOpen(true), []);
  const handleOpenThreeDStudioFromSidebar = useCallback(() => {
    setThreeDStudioContext(null);
    setIsThreeDStudioOpen(true);
  }, []);
  const handleOpenImageStudioFromSidebar = useCallback(() => {
    setImageStudioContext(null);
    setIsImageStudioOpen(true);
  }, []);

  return (
    <>
      <AnimatePresence>
        {showSplash && <SplashScreen onComplete={() => setShowSplash(false)} />}
      </AnimatePresence>
      <div className="flex h-[100dvh] w-full bg-premium-dark text-premium-text font-sans overflow-hidden" onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}>
        <div className={isCodexMode ? "hidden" : "contents"}>
          <Sidebar
            isOpen={isSidebarOpen}
            dragOffset={sidebarDragOffset}
            isLargeScreen={isLargeScreen}
            onClose={handleCloseSidebar}
            sessions={sessions}
            savedAnswers={savedAnswers}
            onNewChat={handleNewChat}
            onSelectSession={handleSelectSessionFromSidebar}
            activeSessionId={activeSessionId}
            onDeleteSession={deleteSession}
            onRenameSession={renameSession}
            onTogglePinSession={togglePinSession}
            onArchiveSession={handleArchiveSession}
            onUnarchiveSession={handleUnarchiveSession}
            onOpenSettings={handleOpenSettingsFromSidebar}
            onOpenApiKey={handleOpenApiKeyFromSidebar}
            currentTheme={theme}
            onThemeChange={setTheme}
            model={model}
            onModelChange={setModel}
            onEnterCodex={handleEnterCodexFromSidebar}
            isDeveloper={isDeveloper}
            onOpenDeveloperMode={handleOpenDeveloperModeFromSidebar}
            isDarkMode={isDarkMode}
            onOpenPlugins={handleOpenPluginsFromSidebar}
            user={user}
            onOpenProfile={handleOpenProfileFromSidebar}
            onShareSession={handleShareSessionFromSidebar}
            onTemporaryChat={handleTemporaryChatFromSidebar}
            onOpenPersonaStudio={handleOpenPersonaStudioFromSidebar}
            onOpenGallery={handleOpenGalleryFromSidebar}
            onOpenAgentsHub={handleOpenAgentsHubFromSidebar}
            onOpenThreeDStudio={handleOpenThreeDStudioFromSidebar}
            onOpenImageStudio={handleOpenImageStudioFromSidebar}
          />
        </div>

      {isCodexMode && <CodexMode onClose={() => setIsCodexMode(false)} user={user} onOpenApiKey={() => setIsApiKeyScreenOpen(true)} />}

      <main
        className={isCodexMode ? "hidden" : "flex-1 flex flex-col relative h-full main-gradient min-w-0 overflow-hidden"}
      >
        {/* Gemini-Inspired Atmospheric Light Background - only visible on Home Screen (Greetings Screen) */}
        <AnimatePresence>
          {isHomeScreen && !isCodexMode && (
            <motion.div
              key="home-light-bg"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.35, ease: "easeOut" }}
              className="absolute inset-0 pointer-events-none z-0"
            >
              <HomeLightBackground isDarkMode={isDarkMode} />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Header */}
        <header
          className="h-16 flex items-center justify-between px-4 md:px-6 absolute top-0 left-0 right-0 z-30 bg-transparent border-0 pointer-events-none"
        >
          {/* Gemini-style feathered frosted blur scrim under floating top controls */}
          <div
            aria-hidden="true"
            className={`gemini-header-blur ${isLiveMode && isLiveVideoActive ? "gemini-header-blur--video" : ""}`}
          />
          <div className="relative z-10 flex items-center gap-2 md:gap-3 pointer-events-auto">
            <button
              onClick={() => setIsSidebarOpen((prev) => !prev)}
              className={`p-2.5 rounded-xl backdrop-blur-md border transition-colors text-premium-text-dim hover:text-premium-text flex items-center justify-center cursor-pointer shadow-sm ${
                isDarkMode || (isLiveMode && isLiveVideoActive)
                  ? "bg-gray-900/40 hover:bg-gray-900/60 border-white/15 text-white"
                  : "bg-white/30 hover:bg-white/50 border-black/10"
              }`}
              title="Toggle Menu"
              aria-label="Toggle menu"
            >
              {/* ChatGPT-style 2-line menu icon: first line is large, second line below is small */}
              <div className="w-5 h-4 flex flex-col justify-center items-start gap-1.5">
                <span className="w-5 h-[2.5px] rounded-full bg-current transition-all" />
                <span className="w-3.5 h-[2.5px] rounded-full bg-current transition-all" />
              </div>
            </button>
            <div className="flex items-center gap-1.5 font-extrabold text-xl md:text-2xl tracking-tighter text-premium-blue relative z-[60] px-0.5 py-0.5 bg-transparent">
              <motion.div
                animate={{ rotate: logoRotation }}
                transition={{ duration: logoSpinDuration, ease: "easeInOut" }}
                transformTemplate={(_latest, generated) =>
                  generated === "rotate(0deg)" || generated === "rotate(0deg) translateZ(0)" || generated === "none"
                    ? "none"
                    : generated
                }
                onClick={() => window.dispatchEvent(new CustomEvent('spinLogo', { detail: { degrees: 180, duration: 0.8 } }))}
                className="w-7 h-7 md:w-8 md:h-8 flex items-center justify-center cursor-pointer drop-shadow-sm select-none shrink-0"
              >
                <AdiLogo state="full" className="w-full h-full object-contain" />
              </motion.div>
              <button
                type="button"
                aria-label="Astra"
                onClick={() => window.dispatchEvent(new CustomEvent('spinLogo', { detail: { degrees: 180, duration: 0.8 } }))}
                className="cursor-pointer select-none flex items-center bg-transparent border-0 p-0 focus:outline-none shrink-0"
              >
                <svg
                  viewBox="0 12 164 50"
                  className="h-6 md:h-7 w-auto overflow-visible block"
                  role="img"
                  aria-label="Astra"
                >
                  <defs>
                    <linearGradient id="astra-wordmark-grad" gradientUnits="userSpaceOnUse" x1="4" y1="34" x2="152" y2="34">
                      <stop offset="0%" stopColor="#081e6b" />
                      <stop offset="22%" stopColor="#004cff" />
                      <stop offset="46%" stopColor="#8b1fe8" />
                      <stop offset="68%" stopColor="#ff0084" />
                      <stop offset="86%" stopColor="#ff6a2b" />
                      <stop offset="100%" stopColor="#ffe600" />
                    </linearGradient>
                    <linearGradient id="astra-spark-grad" gradientUnits="userSpaceOnUse" x1="146" y1="19" x2="160" y2="9">
                      <stop offset="0%" stopColor="#ff0084" />
                      <stop offset="50%" stopColor="#ff6a2b" />
                      <stop offset="100%" stopColor="#ffe600" />
                    </linearGradient>
                  </defs>
                  {/* Stylized slanted swoop-arch 'A' */}
                  <path
                    d="M 4 56 C 12 41, 25 22, 34 14 C 39 10, 47 10, 50 16 L 60 56 L 49 56 L 43 24 C 41 25, 35 33, 30 42 C 35 41.5, 41 42, 45 43.5 C 42.5 47, 39 49, 33 49 C 26 49, 19.5 52, 15 56 Z"
                    fill="url(#astra-wordmark-grad)"
                  />
                  {/* Bold italic geometric 'stra' */}
                  <text
                    x="63"
                    y="55"
                    fill="url(#astra-wordmark-grad)"
                    fontFamily="'Inter', 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif"
                    fontSize="50"
                    fontWeight="800"
                    fontStyle="italic"
                    letterSpacing="-1.6"
                  >
                    stra
                  </text>
                  {/* Tiny 4-point star spark right above the trailing 'a' */}
                  <path
                    d="M 153 7 Q 154 14 161 15 Q 154 16 153 23 Q 152 16 145 15 Q 152 14 153 7 Z"
                    fill="url(#astra-spark-grad)"
                  />
                </svg>
              </button>

              <div className="relative ml-0.5 md:ml-1 flex items-center self-center">
                <button 
                  onClick={() => {
                     window.dispatchEvent(new CustomEvent('spinLogo', { detail: { degrees: 180, duration: 0.8 } }));
                     setIsModelDropdownOpen(!isModelDropdownOpen);
                  }}
                  className={`h-6 md:h-7 px-1.5 text-xs font-medium leading-none rounded-lg hover:opacity-100 transition-all inline-flex items-center gap-1 cursor-pointer translate-y-[1px] whitespace-nowrap ${
                    isLiveMode && isLiveVideoActive
                      ? "bg-black/45 text-white border border-white/20 backdrop-blur-md px-2 opacity-100"
                      : "text-[var(--text-dim)] opacity-85 bg-transparent"
                  }`}
                >
                  {isLiveMode ? (
                    liveModelMode === "live_deep" ? "Live Deep" : "Live"
                  ) : (
                    <>
                      {adiEngine === "adi_ai"
                        ? (adiAstraModel === "auto" ? "Auto" : adiAstraModel === "lite" ? "Lite" : adiAstraModel === "flux" ? "Flux" : "Pro")
                        : (model === "auto" ? "Auto" : model === "flash" ? "Lite" : model === "standard" ? "Flux" : "Pro")}
                      {thinkingLevel === "deep" && (
                        <span className="text-[10px] bg-premium-blue/15 text-premium-blue font-semibold px-1.5 py-0.5 rounded-full border border-premium-blue/30 ml-0.5 leading-none">
                          Deep
                        </span>
                      )}
                    </>
                  )}
                  <ChevronDown className="w-3 h-3 shrink-0" />
                </button>
                {isModelDropdownOpen && (
                  <>
                    <div 
                      className="fixed inset-0 z-40" 
                      onClick={() => setIsModelDropdownOpen(false)} 
                    ></div>
                    <div
                      className={`absolute left-0 top-full mt-1 w-64 backdrop-blur-md border rounded-xl p-1.5 shadow-xl transition-all z-50 ${
                        isDarkMode ? "border-white/15" : "border-black/10"
                      }`}
                      style={{
                        backgroundColor: isDarkMode ? "rgba(17, 24, 39, 0.85)" : "rgba(255, 255, 255, 0.85)",
                      }}
                    >
                      {isLiveMode ? (
                        <>
                          <div className={`w-full rounded-lg transition-colors flex items-center gap-1 pr-1 ${isDarkMode ? "hover:bg-white/10" : "hover:bg-black/5"} ${liveModelMode === "live" ? (isDarkMode ? "bg-white/10" : "bg-black/5") : ""}`}>
                            <button
                              onClick={() => {
                                setLiveModelMode("live");
                                setIsModelDropdownOpen(false);
                                window.dispatchEvent(new CustomEvent('spinLogo', { detail: { degrees: 180, duration: 0.8 } }));
                              }}
                              className="flex-1 text-left px-3 py-2 text-sm flex items-start gap-2 min-w-0 cursor-pointer"
                            >
                              <div className="mt-0.5 text-blue-500">
                                {liveModelMode === "live" ? <Check className="w-4 h-4 text-premium-blue" /> : <Zap className="w-4 h-4" />}
                              </div>
                              <div className="min-w-0">
                                <div className={liveModelMode === "live" ? "text-premium-blue font-semibold" : "text-premium-text font-medium"}>Astra 3.2 Live</div>
                                <div className="text-[11px] text-[var(--text-dim)] truncate">Fast voice &amp; camera · Stream</div>
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                const spec = getAdiAstraModelByPublicId("adi-astra-2.2-live");
                                if (spec) setInspectedModel(toPublicAdiAstraModel(spec));
                                setIsModelDropdownOpen(false);
                              }}
                              className={`p-1.5 rounded-lg shrink-0 cursor-pointer ${isDarkMode ? "hover:bg-white/15 text-slate-400 hover:text-white" : "hover:bg-black/10 text-slate-500 hover:text-slate-900"}`}
                              title="Model details"
                              aria-label="View Adi Astra 3.2 Live details"
                            >
                              <Info className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <div className={`w-full rounded-lg transition-colors flex items-center gap-1 pr-1 ${isDarkMode ? "hover:bg-white/10" : "hover:bg-black/5"} ${liveModelMode === "live_deep" ? (isDarkMode ? "bg-white/10" : "bg-black/5") : ""}`}>
                            <button
                              onClick={() => {
                                setLiveModelMode("live_deep");
                                setIsModelDropdownOpen(false);
                                window.dispatchEvent(new CustomEvent('spinLogo', { detail: { degrees: 180, duration: 0.8 } }));
                              }}
                              className="flex-1 text-left px-3 py-2 text-sm flex items-start gap-2 min-w-0 cursor-pointer"
                            >
                              <div className="mt-0.5 text-purple-500">
                                {liveModelMode === "live_deep" ? <Check className="w-4 h-4 text-premium-blue" /> : <Brain className="w-4 h-4" />}
                              </div>
                              <div className="min-w-0">
                                <div className={liveModelMode === "live_deep" ? "text-premium-blue font-semibold" : "text-premium-text font-medium"}>Astra 3.5 Live Deep</div>
                                <div className="text-[11px] text-[var(--text-dim)] truncate">Extended reasoning · Stream</div>
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                const spec = getAdiAstraModelByPublicId("adi-astra-3.5-live-deep");
                                if (spec) setInspectedModel(toPublicAdiAstraModel(spec));
                                setIsModelDropdownOpen(false);
                              }}
                              className={`p-1.5 rounded-lg shrink-0 cursor-pointer ${isDarkMode ? "hover:bg-white/15 text-slate-400 hover:text-white" : "hover:bg-black/10 text-slate-500 hover:text-slate-900"}`}
                              title="Model details"
                              aria-label="View Adi Astra 3.5 Live Deep details"
                            >
                              <Info className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </>
                      ) : (
                        <>
                          {adiEngine === "adi_ai" ? (
                            <>
                              <button onClick={() => { setAdiAstraModel('auto'); setIsModelDropdownOpen(false); window.dispatchEvent(new CustomEvent('spinLogo', { detail: { degrees: 180, duration: 0.8 } })); }} className={`w-full text-left px-3 py-2 text-sm rounded-lg transition-colors flex items-start gap-2 cursor-pointer ${isDarkMode ? "hover:bg-white/10" : "hover:bg-black/5"} ${adiAstraModel === 'auto' ? (isDarkMode ? 'bg-white/10' : 'bg-black/5') : ''}`}>
                                <div className="mt-0.5">{adiAstraModel === 'auto' ? <Check className="w-4 h-4 text-premium-blue" /> : <Sparkles className="w-4 h-4 text-premium-blue" />}</div>
                                <div>
                                  <div className={adiAstraModel === 'auto' ? 'text-premium-blue font-semibold' : 'text-premium-text font-medium'}>Auto</div>
                                  <div className="text-[11px] text-[var(--text-dim)]">Best model for your request</div>
                                </div>
                              </button>

                              <div className={`my-1 border-t ${isDarkMode ? "border-white/10" : "border-black/10"}`}></div>

                              {[
                                { key: 'lite' as const, label: 'Astra Lite', desc: 'Fast & efficient · 65.5K out', id: 'adi-astra-1.8-lite', icon: <Zap className="w-4 h-4" />, color: 'text-blue-500' },
                                { key: 'flux' as const, label: 'Astra Flux', desc: 'Balanced · 65.5K out', id: 'adi-astra-2.8-flux', icon: <Sparkles className="w-4 h-4" />, color: 'text-indigo-500' },
                                { key: 'pro' as const, label: 'Astra Pro', desc: 'Deep reasoning · 65.5K out', id: 'adi-astra-3.5-pro', icon: <Brain className="w-4 h-4" />, color: 'text-purple-500' },
                              ].map((opt) => (
                                <div key={opt.key} className={`w-full rounded-lg transition-colors flex items-center gap-1 pr-1 ${isDarkMode ? "hover:bg-white/10" : "hover:bg-black/5"} ${adiAstraModel === opt.key ? (isDarkMode ? 'bg-white/10' : 'bg-black/5') : ''}`}>
                                  <button
                                    onClick={() => { setAdiAstraModel(opt.key); setIsModelDropdownOpen(false); window.dispatchEvent(new CustomEvent('spinLogo', { detail: { degrees: 180, duration: 0.8 } })); }}
                                    className="flex-1 text-left px-3 py-2 text-sm flex items-start gap-2 min-w-0 cursor-pointer"
                                  >
                                    <div className={`mt-0.5 ${opt.color}`}>{adiAstraModel === opt.key ? <Check className="w-4 h-4 text-premium-blue" /> : opt.icon}</div>
                                    <div className="min-w-0">
                                      <div className={adiAstraModel === opt.key ? 'text-premium-blue font-semibold' : 'text-premium-text font-medium'}>{opt.label}</div>
                                      <div className="text-[11px] text-[var(--text-dim)] truncate">{opt.desc}</div>
                                    </div>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      const spec = getAdiAstraModelByPublicId(opt.id);
                                      if (spec) setInspectedModel(toPublicAdiAstraModel(spec));
                                      setIsModelDropdownOpen(false);
                                    }}
                                    className={`p-1.5 rounded-lg shrink-0 cursor-pointer ${isDarkMode ? "hover:bg-white/15 text-slate-400 hover:text-white" : "hover:bg-black/10 text-slate-500 hover:text-slate-900"}`}
                                    title={`${opt.label} details`}
                                    aria-label={`View ${opt.label} details`}
                                  >
                                    <Info className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ))}
                            </>
                          ) : (
                            <>
                              <button onClick={() => { setModel('auto'); setIsModelDropdownOpen(false); window.dispatchEvent(new CustomEvent('spinLogo', { detail: { degrees: 180, duration: 0.8 } })); }} className={`w-full text-left px-3 py-2 text-sm rounded-lg transition-colors flex items-start gap-2 ${isDarkMode ? "hover:bg-white/10" : "hover:bg-black/5"} ${model === 'auto' ? (isDarkMode ? 'bg-white/10' : 'bg-black/5') : ''}`}>
                                <div className="mt-0.5">{model === 'auto' ? <Check className="w-4 h-4 text-premium-blue" /> : <Sparkles className="w-4 h-4 text-premium-blue" />}</div>
                                <div>
                                  <div className={model === 'auto' ? 'text-premium-blue font-semibold' : 'text-premium-text font-medium'}>Auto</div>
                                  <div className="text-xs text-[var(--text-dim)]">Best model for your request</div>
                                </div>
                              </button>

                              <div className={`my-1 border-t ${isDarkMode ? "border-white/10" : "border-black/10"}`}></div>

                              <button onClick={() => { setModel('flash'); setIsModelDropdownOpen(false); window.dispatchEvent(new CustomEvent('spinLogo', { detail: { degrees: 180, duration: 0.8 } })); }} className={`w-full text-left px-3 py-2 text-sm rounded-lg transition-colors flex items-start gap-2 ${isDarkMode ? "hover:bg-white/10" : "hover:bg-black/5"} ${model === 'flash' ? (isDarkMode ? 'bg-white/10' : 'bg-black/5') : ''}`}>
                                <div className="mt-0.5 text-blue-500">{model === 'flash' ? <Check className="w-4 h-4 text-premium-blue" /> : <Zap className="w-4 h-4" />}</div>
                                <div>
                                  <div className={model === 'flash' ? 'text-premium-blue font-semibold' : 'text-premium-text font-medium'}>Astra Lite</div>
                                  <div className="text-xs text-[var(--text-dim)]">Very fast and efficient.</div>
                                </div>
                              </button>

                              <button onClick={() => { setModel('standard'); setIsModelDropdownOpen(false); window.dispatchEvent(new CustomEvent('spinLogo', { detail: { degrees: 180, duration: 0.8 } })); }} className={`w-full text-left px-3 py-2 text-sm rounded-lg transition-colors flex items-start gap-2 ${isDarkMode ? "hover:bg-white/10" : "hover:bg-black/5"} ${model === 'standard' ? (isDarkMode ? 'bg-white/10' : 'bg-black/5') : ''}`}>
                                <div className="mt-0.5 text-indigo-500">{model === 'standard' ? <Check className="w-4 h-4 text-premium-blue" /> : <Sparkles className="w-4 h-4" />}</div>
                                <div>
                                  <div className={model === 'standard' ? 'text-premium-blue font-semibold' : 'text-premium-text font-medium'}>Astra Flux</div>
                                  <div className="text-xs text-[var(--text-dim)]">Smart and balanced reasoning.</div>
                                </div>
                              </button>

                              <button onClick={() => { setModel('pro'); setIsModelDropdownOpen(false); window.dispatchEvent(new CustomEvent('spinLogo', { detail: { degrees: 180, duration: 0.8 } })); }} className={`w-full text-left px-3 py-2 text-sm rounded-lg transition-colors flex items-start gap-2 ${isDarkMode ? "hover:bg-white/10" : "hover:bg-black/5"} ${model === 'pro' ? (isDarkMode ? 'bg-white/10' : 'bg-black/5') : ''}`}>
                                <div className="mt-0.5 text-purple-500">{model === 'pro' ? <Check className="w-4 h-4 text-premium-blue" /> : <Brain className="w-4 h-4" />}</div>
                                <div>
                                  <div className={model === 'pro' ? 'text-premium-blue font-semibold' : 'text-premium-text font-medium'}>Astra Pro</div>
                                  <div className="text-xs text-[var(--text-dim)]">Deep reasoning.</div>
                                </div>
                              </button>
                            </>
                          )}

                          <div className={`my-1 border-t ${isDarkMode ? "border-white/10" : "border-black/10"}`}></div>

                          <button
                            onClick={() => {
                              setThinkingLevel(thinkingLevel === 'deep' ? 'auto' : 'deep');
                              setIsModelDropdownOpen(false);
                            }}
                            className={`w-full text-left px-3 py-2 text-sm rounded-lg transition-colors flex items-center justify-between gap-2 ${
                              isDarkMode ? "hover:bg-white/10" : "hover:bg-black/5"
                            } ${thinkingLevel === 'deep' ? 'bg-premium-blue/15 text-premium-blue' : 'text-premium-text'}`}
                          >
                            <div className="flex items-center gap-2">
                              <Brain className={`w-4 h-4 ${thinkingLevel === 'deep' ? 'text-premium-blue' : 'text-purple-400'}`} />
                              <div>
                                <div className={thinkingLevel === 'deep' ? 'text-premium-blue font-semibold' : 'text-premium-text font-medium'}>Deep Thinking</div>
                                <div className="text-xs text-[var(--text-dim)]">Highest reasoning effort</div>
                              </div>
                            </div>
                            <div className={`w-4 h-4 rounded-full flex items-center justify-center border ${
                              thinkingLevel === 'deep' ? 'border-premium-blue bg-premium-blue text-white' : (isDarkMode ? 'border-white/25' : 'border-black/25')
                            }`}>
                              {thinkingLevel === 'deep' && <Check className="w-3 h-3" />}
                            </div>
                          </button>
                        </>
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="pointer-events-auto relative z-10">
            {/* Merged header pill border: (Temporary Chat + Profile) OR (New Chat + Three-dot Menu) */}
            <div
              className={`flex items-center gap-0.5 p-1 rounded-full backdrop-blur-md border shadow-sm transition-colors ${
                isDarkMode || (isLiveMode && isLiveVideoActive)
                  ? "bg-gray-900/45 border-white/15 text-white"
                  : "bg-white/30 border-black/10"
              }`}
            >
              {!hasUserSentMessage ? (
                <>
                  <button
                    onClick={toggleTemporaryChat}
                    className={`p-2 rounded-full transition-all cursor-pointer flex items-center justify-center ${
                      isTemporaryChat
                        ? isDarkMode
                          ? 'bg-white/25 text-white'
                          : 'bg-black/15 text-black'
                        : isDarkMode
                          ? 'hover:bg-white/10 text-premium-text-dim hover:text-premium-text'
                          : 'hover:bg-black/5 text-premium-text-dim hover:text-premium-text'
                    }`}
                    title={isTemporaryChat ? "Exit Temporary Chat" : "Temporary Chat"}
                    aria-label="Temporary Chat"
                  >
                    {/* Temporary Chat symbol matching ChatGPT Screenshot: dashed circle with checkmark */}
                    <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="9" strokeDasharray="3.5 2.5" />
                      <polyline points="9 12 11.5 14.5 15.5 9.5" />
                    </svg>
                  </button>
                  <div className={`w-px h-4 mx-0.5 ${isDarkMode ? "bg-white/15" : "bg-black/10"}`} />
                  {user ? (
                    <div
                      onClick={() => setIsProfileMenuOpen(true)}
                      className="w-8 h-8 rounded-full bg-premium-blue/20 text-premium-blue flex items-center justify-center font-bold text-sm overflow-hidden cursor-pointer hover:ring-2 hover:ring-premium-blue transition-all"
                      title={user.displayName || "User"}
                    >
                      {user.photoURL ? <img src={user.photoURL} alt="Avatar" className="w-full h-full object-cover" /> : user.displayName?.charAt(0) || "U"}
                    </div>
                  ) : (
                    <button
                      onClick={() => setIsAuthModalOpen(true)}
                      className="px-2.5 py-1.5 bg-premium-blue/90 hover:bg-premium-blue text-white rounded-full text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <UserIcon className="w-3.5 h-3.5" />
                      Sign In
                    </button>
                  )}
                </>
              ) : (
                <>
                  <button
                    onClick={handleNewChat}
                    className={`p-2 rounded-full transition-colors text-premium-text-dim hover:text-premium-text cursor-pointer flex items-center justify-center ${
                      isDarkMode ? "hover:bg-white/10" : "hover:bg-black/5"
                    }`}
                    title="New Chat"
                    aria-label="New Chat"
                  >
                    <SquarePen className="w-5 h-5" />
                  </button>
                  <div className={`w-px h-4 mx-0.5 ${isDarkMode ? "bg-white/15" : "bg-black/10"}`} />
                  <button
                    onClick={() => setIsHeaderChatMenuOpen((prev) => !prev)}
                    className={`p-2 rounded-full transition-colors text-premium-text-dim hover:text-premium-text cursor-pointer flex items-center justify-center ${
                      isDarkMode ? "hover:bg-white/10" : "hover:bg-black/5"
                    }`}
                    title="Chat Options"
                    aria-label="Chat Options"
                  >
                    <MoreVertical className="w-5 h-5" />
                  </button>
                </>
              )}
            </div>

            {hasUserSentMessage && (
              <>
                {/* Dropdown Box matching Screenshot_20261103_202646_ChatGPT.jpg */}
                <AnimatePresence>
                  {isHeaderChatMenuOpen && (
                    <>
                      {/* Click outside to close */}
                      <div
                        className="fixed inset-0 z-40"
                        onClick={() => setIsHeaderChatMenuOpen(false)}
                      />

                      <motion.div
                        initial={{ opacity: 0, scale: 0.95, y: -6 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.95, y: -6 }}
                        transition={{ duration: 0.15 }}
                        className={`absolute right-0 top-full mt-2 z-50 backdrop-blur-md rounded-3xl shadow-2xl border p-2 min-w-[230px] w-max select-none ${
                          isDarkMode
                            ? "text-gray-100 border-white/15"
                            : "text-gray-800 border-black/10"
                        }`}
                        style={{
                          backgroundColor: isDarkMode ? "rgba(24, 26, 36, 0.85)" : "rgba(255, 255, 255, 0.85)",
                        }}
                      >
                        {/* Chat Title at top */}
                        <div className={`px-4 py-2.5 text-sm font-semibold truncate max-w-[240px] ${isDarkMode ? "text-gray-400" : "text-gray-500"}`}>
                          {(isTemporaryChat || activeSession?.isTemporary) ? "Temporary chat" : (activeSession?.title || "Conversation")}
                        </div>

                        {(isTemporaryChat || activeSession?.isTemporary) ? (
                          <div className="space-y-1">
                            {/* Save this chat */}
                            <button
                              onClick={() => {
                                setIsHeaderChatMenuOpen(false);
                                handleSaveTemporaryChat();
                              }}
                              className={`w-full flex items-center gap-3.5 px-3.5 py-2.5 rounded-2xl text-[15px] font-medium transition-colors text-left cursor-pointer ${
                                isDarkMode ? "hover:bg-white/10 text-gray-100" : "hover:bg-black/5 text-gray-800"
                              }`}
                            >
                              <BookmarkPlus className={`w-5 h-5 shrink-0 ${isDarkMode ? "text-blue-400" : "text-blue-600"}`} />
                              <span>Save this chat</span>
                            </button>

                            {/* Uploaded files */}
                            <button
                              onClick={() => {
                                setIsHeaderChatMenuOpen(false);
                                setIsUploadedFilesOpen(true);
                              }}
                              className={`w-full flex items-center gap-3.5 px-3.5 py-2.5 rounded-2xl text-[15px] font-medium transition-colors text-left cursor-pointer ${
                                isDarkMode ? "hover:bg-white/10 text-gray-100" : "hover:bg-black/5 text-gray-800"
                              }`}
                            >
                              <Paperclip className={`w-5 h-5 shrink-0 ${isDarkMode ? "text-gray-300" : "text-gray-700"}`} />
                              <span>Uploaded files</span>
                            </button>

                            {/* Delete */}
                            <button
                              onClick={() => {
                                setIsHeaderChatMenuOpen(false);
                                if (activeSession) {
                                  deleteSession(activeSession.id);
                                }
                              }}
                              className={`w-full flex items-center gap-3.5 px-3.5 py-2.5 rounded-2xl text-[15px] font-medium text-red-500 transition-colors text-left cursor-pointer ${
                                isDarkMode ? "hover:bg-red-950/30" : "hover:bg-red-50/70"
                              }`}
                            >
                              <Trash2 className="w-5 h-5 text-red-500 shrink-0" />
                              <span>Delete</span>
                            </button>
                          </div>
                        ) : (
                          <div className="space-y-1">
                            {/* Share */}
                            <button
                              onClick={() => {
                                setIsHeaderChatMenuOpen(false);
                                handleShare();
                              }}
                              className={`w-full flex items-center gap-3.5 px-3.5 py-2.5 rounded-2xl text-[15px] font-medium transition-colors text-left cursor-pointer ${
                                isDarkMode ? "hover:bg-white/10 text-gray-100" : "hover:bg-black/5 text-gray-800"
                              }`}
                            >
                              <Share2 className={`w-5 h-5 shrink-0 ${isDarkMode ? "text-gray-300" : "text-gray-700"}`} />
                              <span>Share</span>
                            </button>

                            {/* Pin */}
                            <button
                              onClick={() => {
                                setIsHeaderChatMenuOpen(false);
                                if (activeSession) togglePinSession(activeSession.id);
                              }}
                              className={`w-full flex items-center gap-3.5 px-3.5 py-2.5 rounded-2xl text-[15px] font-medium transition-colors text-left cursor-pointer ${
                                isDarkMode ? "hover:bg-white/10 text-gray-100" : "hover:bg-black/5 text-gray-800"
                              }`}
                            >
                              {activeSession?.isPinned ? (
                                <PinOff className="w-5 h-5 text-amber-500 shrink-0" />
                              ) : (
                                <Pin className={`w-5 h-5 shrink-0 ${isDarkMode ? "text-gray-300" : "text-gray-700"}`} />
                              )}
                              <span>{activeSession?.isPinned ? "Unpin" : "Pin"}</span>
                            </button>

                            {/* Uploaded files */}
                            <button
                              onClick={() => {
                                setIsHeaderChatMenuOpen(false);
                                setIsUploadedFilesOpen(true);
                              }}
                              className={`w-full flex items-center gap-3.5 px-3.5 py-2.5 rounded-2xl text-[15px] font-medium transition-colors text-left cursor-pointer ${
                                isDarkMode ? "hover:bg-white/10 text-gray-100" : "hover:bg-black/5 text-gray-800"
                              }`}
                            >
                              <Paperclip className={`w-5 h-5 shrink-0 ${isDarkMode ? "text-gray-300" : "text-gray-700"}`} />
                              <span>Uploaded files</span>
                            </button>

                            {/* Rename */}
                            <button
                              onClick={() => {
                                setIsHeaderChatMenuOpen(false);
                                if (activeSession) {
                                  setRenameModalSession(activeSession);
                                  setRenameModalInput(activeSession.title || "");
                                }
                              }}
                              className={`w-full flex items-center gap-3.5 px-3.5 py-2.5 rounded-2xl text-[15px] font-medium transition-colors text-left cursor-pointer ${
                                isDarkMode ? "hover:bg-white/10 text-gray-100" : "hover:bg-black/5 text-gray-800"
                              }`}
                            >
                              <Edit2 className={`w-5 h-5 shrink-0 ${isDarkMode ? "text-gray-300" : "text-gray-700"}`} />
                              <span>Rename</span>
                            </button>

                            {/* Archive */}
                            <button
                              onClick={() => {
                                setIsHeaderChatMenuOpen(false);
                                if (!activeSession) return;
                                if (activeSession.isArchived) {
                                  handleUnarchiveSession(activeSession.id);
                                } else {
                                  handleArchiveSession(activeSession.id);
                                }
                              }}
                              className={`w-full flex items-center gap-3.5 px-3.5 py-2.5 rounded-2xl text-[15px] font-medium transition-colors text-left cursor-pointer ${
                                isDarkMode ? "hover:bg-white/10 text-gray-100" : "hover:bg-black/5 text-gray-800"
                              }`}
                            >
                              <Archive className={`w-5 h-5 shrink-0 ${isDarkMode ? "text-gray-300" : "text-gray-700"}`} />
                              <span>{activeSession?.isArchived ? "Unarchive" : "Archive"}</span>
                            </button>

                            {/* Delete */}
                            <button
                              onClick={() => {
                                setIsHeaderChatMenuOpen(false);
                                if (activeSession) {
                                  deleteSession(activeSession.id);
                                }
                              }}
                              className={`w-full flex items-center gap-3.5 px-3.5 py-2.5 rounded-2xl text-[15px] font-medium text-red-500 transition-colors text-left cursor-pointer ${
                                isDarkMode ? "hover:bg-red-950/30" : "hover:bg-red-50/70"
                              }`}
                            >
                              <Trash2 className="w-5 h-5 text-red-500 shrink-0" />
                              <span>Delete</span>
                            </button>
                          </div>
                        )}
                      </motion.div>
                    </>
                  )}
                </AnimatePresence>
              </>
            )}
          </div>
        </header>

        {/* Floating ChatGPT-style Voice Output Player Bar */}
        <VoiceOutputPlayer isDarkMode={isDarkMode} />

        {/* Chat Content & Inline Live Call Workspace */}
        {isLiveMode ? (
          <Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center pt-16">
                <div className="w-8 h-8 rounded-full border-2 border-blue-500 border-t-transparent animate-spin" />
              </div>
            }
          >
            <LiveCall
              onClose={() => {
                setIsLiveMode(false);
                setIsLiveVideoActive(false);
              }}
              onUpsertMessage={upsertLiveMessage}
              onVideoStateChange={setIsLiveVideoActive}
              activeSessionId={activeSessionId}
              sessions={sessions}
              hasConversationMessages={hasUserSentMessage}
              isDarkMode={isDarkMode}
              userId={user?.uid || (typeof window !== "undefined" ? localStorage.getItem("adi_current_user_uid") || undefined : undefined)}
              userDisplayName={user?.displayName || user?.email?.split("@")[0] || ""}
              voiceSetting={voice}
              language={language}
              onVoiceChange={setVoice}
              onLanguageChange={setLanguage}
              adiType={adiType}
              adiEngine={adiEngine}
              model={adiEngine === "adi_ai" ? adiAstraModel : model}
              liveModelMode={liveModelMode}
              onLiveModelModeChange={setLiveModelMode}
            >
              {hasUserSentMessage && (
                <div
                  ref={scrollRef}
                  onScroll={handleScroll}
                  className={`flex-1 overflow-y-auto overflow-x-hidden scroll-smooth chat-scroll px-4 md:px-8 pt-3 pb-4 flex flex-col relative z-10 min-w-0 ${
                    isLiveVideoActive ? "text-white" : ""
                  }`}
                >
                  <div className="max-w-5xl xl:max-w-6xl mx-auto w-full min-w-0">
                    <AnimatePresence initial={true}>
                      {activeSession?.messages.map((msg, index) => (
                        <motion.div
                          key={`live-msg-${msg.id || 'm'}-${index}`}
                          layout="position"
                          initial={{ opacity: 0, y: 14, scale: 0.985 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, y: -8 }}
                          transition={{
                            layout: { duration: 0.22, ease: [0.22, 1, 0.36, 1] },
                            opacity: { duration: 0.24, ease: "easeOut" },
                            y: { duration: 0.28, ease: [0.22, 1, 0.36, 1] },
                            scale: { duration: 0.26, ease: [0.22, 1, 0.36, 1] },
                          }}
                        >
                          <MessageBubble
                            message={msg}
                            onEdit={handleEditMessage}
                            onRegenerate={handleRegenerate}
                            voiceSetting={voice}
                            isDarkMode={isDarkMode || isLiveVideoActive}
                            modelType={adiEngine === "adi_ai" ? adiAstraModel : model}
                            adiEngine={msg.adiEngineUsed || adiEngine}
                            userQuery={index > 0 ? activeSession.messages[index - 1].content : ""}
                            userCreationMode={index > 0 ? activeSession.messages[index - 1].creationMode : msg.creationMode}
                            userAttachments={index > 0 ? activeSession.messages[index - 1].attachments : undefined}
                            userMediaItems={index > 0 ? activeSession.messages[index - 1].mediaItems : undefined}
                            userPhotoURL={user?.photoURL}
                            threeDGenerationEngine={threeDGenerationEngine}
                            allowThreeDFallback={allowThreeDFallback}
                            language={language}
                            accentColor={accentColor}
                            isLoading={isLoading}
                            isLatestMessage={index === (activeSession.messages.length - 1)}
                            onApproveConfirmation={handleApproveAmaiConfirmation}
                          />
                        </motion.div>
                      ))}
                    </AnimatePresence>
                  </div>
                </div>
              )}
            </LiveCall>
          </Suspense>
        ) : (
          <>
            <div
              ref={scrollRef}
              onScroll={handleScroll}
              className="flex-1 overflow-y-auto overflow-x-hidden chat-scroll px-4 md:px-8 pt-20 pb-8 flex flex-col relative z-10 min-w-0"
            >
              {/* Network Status Banner */}
              <AnimatePresence>
                {(isOffline || isSlowNetwork) && (
                  <motion.div
                    initial={{ opacity: 0, y: -20 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -20 }}
                    className="absolute top-20 left-1/2 -translate-x-1/2 z-20 flex items-center gap-3 bg-premium-surface border border-premium-border px-4 py-2 rounded-full shadow-lg"
                  >
                    {isOffline ? (
                      <>
                        <WifiOff className="w-4 h-4 text-amber-500" />
                        <span className="text-sm font-medium text-premium-text">
                          Offline Mode — Cached app &amp; conversations available
                        </span>
                      </>
                    ) : isSlowNetwork ? (
                      <>
                        <div className="relative flex items-center justify-center w-5 h-5">
                           <svg className="absolute inset-0 w-full h-full animate-[spin_1.5s_linear_infinite]" viewBox="0 0 24 24" fill="none">
                              <circle cx="12" cy="12" r="10" stroke="url(#gradient-spark)" strokeWidth="2" strokeDasharray="16 48" strokeLinecap="round" />
                              <defs>
                                <linearGradient id="gradient-spark" x1="0%" y1="0%" x2="100%" y2="100%">
                                  <stop offset="0%" stopColor="#1e3a8a" />
                                  <stop offset="100%" stopColor="#ec4899" />
                                </linearGradient>
                              </defs>
                           </svg>
                        </div>
                        <span className="text-sm font-medium text-premium-text">Reconnecting...</span>
                      </>
                    ) : null}
                  </motion.div>
                )}
              </AnimatePresence>
              {!activeSessionId ||
              !activeSession ||
              activeSession.messages.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-between max-w-5xl xl:max-w-6xl mx-auto w-full min-w-0 pb-2">
                  <div className="flex-1 flex flex-col justify-center items-center text-center px-4">
                    <AnimatePresence mode="wait">
                      {isTemporaryChat ? (
                        <motion.div
                          key="temp-chat-greeting"
                          initial={{ opacity: 0, y: 15 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -15 }}
                          transition={{ duration: 0.25, ease: "easeOut" }}
                          transformTemplate={(_latest, generated) =>
                            generated === "translateY(0px)" || generated === "translateY(0px) translateZ(0)" || generated === "none"
                              ? "none"
                              : generated
                          }
                          className="flex flex-col items-center justify-center text-center max-w-lg mx-auto select-none px-4"
                        >
                          <h1
                            className="text-3xl sm:text-4xl md:text-5xl font-black tracking-tight leading-tight mb-2.5 animate-shine"
                            style={{
                              backgroundImage: isDarkMode
                                ? 'linear-gradient(90deg, #f4f4f5 0%, #60a5fa 25%, #c084fc 50%, #60a5fa 75%, #f4f4f5 100%)'
                                : 'linear-gradient(90deg, #18181b 0%, #3b82f6 25%, #a855f7 50%, #3b82f6 75%, #18181b 100%)',
                              backgroundSize: '200% 100%',
                              WebkitBackgroundClip: 'text',
                              WebkitTextFillColor: 'transparent',
                              color: 'transparent'
                            }}
                          >
                            Temporary chat
                          </h1>
                          <p className="text-base sm:text-lg font-medium text-gray-700 dark:text-zinc-300 mb-4">
                            This chat won't save or appear in history
                          </p>

                          {/* Selected option showing below this: Personalized / Unpersonalized */}
                          <button
                            onClick={() => setIsTempChatSettingsOpen(true)}
                            className="inline-flex items-center gap-2 px-4 py-2 rounded-full border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-sm font-semibold text-black dark:text-white shadow-sm hover:bg-gray-50 dark:hover:bg-zinc-700 transition-all cursor-pointer group"
                          >
                            <span className="capitalize">{tempChatMode === "personalized" ? "Personalized" : "Unpersonalized"}</span>
                            <ChevronDown className="w-4 h-4 text-gray-500 group-hover:text-black dark:group-hover:text-white transition-colors" />
                          </button>
                        </motion.div>
                      ) : (
                        <motion.div
                          key={greeting.id}
                          initial={{ opacity: 0, y: 15 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -15 }}
                          transition={{ duration: 0.25, ease: "easeOut" }}
                          transformTemplate={(_latest, generated) =>
                            generated === "translateY(0px)" || generated === "translateY(0px) translateZ(0)" || generated === "none"
                              ? "none"
                              : generated
                          }
                          className="flex flex-col items-center justify-center text-center max-w-2xl mx-auto select-none"
                        >
                          {/* Adi AI Logo at top middle on screen with smooth entrance choreography */}
                          <div className="w-32 h-32 sm:w-40 sm:h-40 md:w-48 md:h-48 mb-6 sm:mb-8 flex items-center justify-center">
                            <HomeHeroLogo className="w-full h-full" title="Adi AI" ready={!showSplash} />
                          </div>

                          <h1 
                            className="text-4xl sm:text-5xl md:text-6xl font-black tracking-tight leading-tight mb-2 pb-1 animate-shine"
                            style={{ 
                              backgroundImage: 'linear-gradient(90deg, #1e3a8a 0%, #2563eb 14%, #9333ea 27%, #ec4899 39%, #fb7185 45%, #fef08a 50%, #fb7185 55%, #ec4899 61%, #9333ea 73%, #2563eb 86%, #1e3a8a 100%)',
                              backgroundSize: '200% 100%',
                              WebkitBackgroundClip: 'text',
                              WebkitTextFillColor: 'transparent',
                              color: 'transparent'
                            }}
                          >
                            {greeting.title}
                          </h1>
                          <h3
                            className={`text-xl sm:text-2xl md:text-3xl font-medium tracking-tight ${
                              greeting.id === "12" ? "text-black" : "text-premium-text-dim"
                            }`}
                            style={greeting.id === "12" ? { color: "#000000" } : undefined}
                          >
                            {greeting.subtitle}
                          </h3>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>

                  {/* Flash Cards: Only show to new users who haven't signed in, and not in temporary chat */}
                  {!user && !isTemporaryChat && (
                    <div className="flex overflow-x-auto w-full gap-2 pb-2 no-scrollbar snap-x animate-fadeIn">
                      <div className="min-w-[140px] md:min-w-[160px] flex-1 snap-start">
                        <PromptCard
                          icon={
                            <svg
                              className="w-4 h-4 text-premium-blue fill-current"
                              viewBox="0 0 24 24"
                              xmlns="http://www.w3.org/2000/svg"
                            >
                              <path d="M12 0C12 6.627 17.373 12 24 12C17.373 12 12 17.373 12 24C12 17.373 6.627 12 0 12C6.627 12 12 6.627 12 0Z" />
                            </svg>
                          }
                          title="Explain a concept"
                          desc="Break down ideas and topics in a simple way"
                          onClick={() =>
                            handleSend(
                              "Explain a concept: Break down ideas and topics in a simple way",
                            )
                          }
                        />
                      </div>
                      <div className="min-w-[140px] md:min-w-[160px] flex-1 snap-start">
                        <PromptCard
                          icon={<svg className="w-4 h-4 text-premium-blue" viewBox="0 0 24 24" fill="currentColor"><path d="M12 3L1 9L12 15L21 10.09V17H23V9M5 13.18V17.18L12 21L19 17.18V13.18L12 17L5 13.18Z" /></svg>}
                          title="Homework Helper"
                          desc="Step-by-step guidance and adaptive hints for your assignments"
                          onClick={() =>
                            handleSend(
                              "I need help with my homework. Please act as my Homework Helper. Guide me step-by-step and track my understanding.",
                            )
                          }
                        />
                      </div>
                      <div className="min-w-[140px] md:min-w-[160px] flex-1 snap-start">
                        <PromptCard
                          icon={<svg className="w-4 h-4 text-premium-blue" viewBox="0 0 24 24" fill="currentColor"><path d="M12 20C7.59 20 4 16.41 4 12C4 7.59 7.59 4 12 4C16.41 4 20 7.59 20 12C20 16.41 16.41 20 12 20M12 2A10 10 0 0 0 2 12A10 10 0 0 0 12 22A10 10 0 0 0 22 12A10 10 0 0 0 12 2M13 7H11V13H16.2L15 14.5L11.5 12.5V7Z" /></svg>}
                          title="Revision Mode"
                          desc="Review key concepts and take quick quizzes to test your memory"
                          onClick={() =>
                            handleSend(
                              "Let's enter Revision Mode. Give me a quick review of my weak areas and quiz me to test my memory.",
                            )
                          }
                        />
                      </div>
                      <div className="min-w-[140px] md:min-w-[160px] flex-1 snap-start">
                        <PromptCard
                          icon={<svg className="w-4 h-4 text-premium-blue" viewBox="0 0 24 24" fill="currentColor"><path d="M18,22A2,2 0 0,0 20,20V4C20,2.89 19.1,2 18,2H12V9L9.5,7.5L7,9V2H6A2,2 0 0,0 4,4V20A2,2 0 0,0 6,22H18Z" /></svg>}
                          title="Chapter-wise Study Helper"
                          desc="Master topics chapter by chapter with structured learning"
                          onClick={() =>
                            handleSend(
                              "I want to study chapter-wise. Please act as my Chapter-wise Study Helper. Break down the topic into logical chapters and let's go through them one by one.",
                            )
                          }
                        />
                      </div>
                      <div className="min-w-[140px] md:min-w-[160px] flex-1 snap-start">
                        <PromptCard
                          icon={<MessageSquare className="w-4 h-4 text-premium-blue" />}
                          title="Help me write"
                          desc="Write stories, emails, blogs and more"
                          onClick={() =>
                            handleSend(
                              "Help me write: Write stories, emails, blogs and more",
                            )
                          }
                        />
                      </div>
                      <div className="min-w-[140px] md:min-w-[160px] flex-1 snap-start">
                        <PromptCard
                          icon={<Lightbulb className="w-4 h-4 text-premium-blue" />}
                          title="Give me ideas"
                          desc="Get inspiration and suggestions for any topic"
                          onClick={() =>
                            handleSend(
                              "Give me ideas: Get inspiration and suggestions for any topic",
                            )
                          }
                        />
                      </div>
                      <div className="min-w-[140px] md:min-w-[160px] flex-1 snap-start">
                        <PromptCard
                          icon={<BarChart2 className="w-4 h-4 text-premium-blue" />}
                          title="Analyze data"
                          desc="Solve problemo and analyze data"
                          onClick={() =>
                            handleSend(
                              "Analyze data: Solve problemo and analyze data",
                            )
                          }
                        />
                      </div>
                      <div className="min-w-[140px] md:min-w-[160px] flex-1 snap-start">
                        <PromptCard
                          icon={<ImageIcon className="w-4 h-4 text-premium-blue" />}
                          title="Enhance Images"
                          desc="Upscale and enhance to ultra HD quality"
                          onClick={() =>
                            handleSend(
                              "I want to enhance an image. Let me upload it to you first, and then you can enhance it to ultra HD quality.",
                            )
                          }
                        />
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="max-w-5xl xl:max-w-6xl mx-auto w-full min-w-0">
                  {activeSession?.messages.map((msg, index) => (
                    <MessageBubble
                      key={`msg-${msg.id || 'm'}-${index}`}
                      message={msg}
                      onEdit={handleEditMessage}
                      onRegenerate={handleRegenerate}
                      voiceSetting={voice}
                      isDarkMode={isDarkMode}
                      modelType={adiEngine === "adi_ai" ? adiAstraModel : model}
                      adiEngine={msg.adiEngineUsed || adiEngine}
                      userQuery={index > 0 ? activeSession.messages[index - 1].content : ""}
                      userCreationMode={index > 0 ? activeSession.messages[index - 1].creationMode : msg.creationMode}
                      userAttachments={index > 0 ? activeSession.messages[index - 1].attachments : undefined}
                      userMediaItems={index > 0 ? activeSession.messages[index - 1].mediaItems : undefined}
                      userPhotoURL={user?.photoURL}
                      threeDGenerationEngine={threeDGenerationEngine}
                      allowThreeDFallback={allowThreeDFallback}
                      language={language}
                      accentColor={accentColor}
                      isLoading={isLoading}
                      isLatestMessage={index === (activeSession.messages.length - 1)}
                      onApproveConfirmation={handleApproveAmaiConfirmation}
                    />
                  ))}
                  {/* Removed redundant indicator as MessageBubble handles it */}
                </div>
              )}
            </div>

            {/* Animated inline status box directly above the input area */}
            <AnimatePresence mode="wait">
              {inlineStatus && (
                <motion.div
                  key={inlineStatus.id}
                  initial={{ opacity: 0, y: 12, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 10, scale: 0.96 }}
                  transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  className="max-w-4xl mx-auto w-full px-3 sm:px-4 mb-1.5 relative z-30 flex justify-center pointer-events-none"
                  role="status"
                  aria-live="polite"
                >
                  <div
                    className={`pointer-events-auto relative overflow-hidden flex items-center gap-2.5 px-4 py-2.5 rounded-2xl border backdrop-blur-xl shadow-lg max-w-full ${
                      isDarkMode
                        ? "bg-premium-surface/95 border-premium-border text-premium-text shadow-black/40"
                        : "bg-white/95 border-slate-200 text-slate-900 shadow-slate-900/10"
                    } ${
                      inlineStatus.variant === "error"
                        ? isDarkMode
                          ? "border-red-500/40"
                          : "border-red-300"
                        : inlineStatus.variant === "success"
                          ? isDarkMode
                            ? "border-emerald-500/35"
                            : "border-emerald-300"
                          : isDarkMode
                            ? "border-blue-500/35"
                            : "border-blue-200"
                    }`}
                  >
                    {inlineStatus.variant === "loading" && (
                      <motion.span
                        initial={{ rotate: 0 }}
                        animate={{ rotate: 360 }}
                        transition={{ repeat: Infinity, duration: 1, ease: "linear" }}
                        className="flex items-center justify-center shrink-0"
                      >
                        <Loader2 className={`w-4 h-4 ${isDarkMode ? "text-blue-400" : "text-blue-600"}`} />
                      </motion.span>
                    )}
                    {inlineStatus.variant === "success" && (
                      <motion.span
                        initial={{ scale: 0.6, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        transition={{ type: "spring", stiffness: 450, damping: 22 }}
                        className={`flex items-center justify-center w-5 h-5 rounded-full shrink-0 ${
                          isDarkMode ? "bg-emerald-500/20 text-emerald-400" : "bg-emerald-100 text-emerald-600"
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" />
                      </motion.span>
                    )}
                    {inlineStatus.variant === "error" && (
                      <span
                        className={`flex items-center justify-center w-5 h-5 rounded-full shrink-0 ${
                          isDarkMode ? "bg-red-500/20 text-red-400" : "bg-red-100 text-red-600"
                        }`}
                      >
                        <AlertCircle className="w-3.5 h-3.5" />
                      </span>
                    )}

                    <span
                      className={`text-sm font-medium tracking-tight truncate ${
                        inlineStatus.variant === "loading"
                          ? isDarkMode
                            ? "adi-status-shimmer-dark"
                            : "adi-status-shimmer-light"
                          : ""
                      }`}
                    >
                      {inlineStatus.message}
                    </span>

                    {inlineStatus.variant === "loading" && (
                      <div className="flex items-center gap-1 ml-0.5 shrink-0" aria-hidden="true">
                        <motion.span
                          animate={{ opacity: [0.3, 1, 0.3], y: [0, -2, 0] }}
                          transition={{ repeat: Infinity, duration: 1.1, delay: 0 }}
                          className={`w-1.5 h-1.5 rounded-full ${isDarkMode ? "bg-blue-400" : "bg-blue-600"}`}
                        />
                        <motion.span
                          animate={{ opacity: [0.3, 1, 0.3], y: [0, -2, 0] }}
                          transition={{ repeat: Infinity, duration: 1.1, delay: 0.18 }}
                          className={`w-1.5 h-1.5 rounded-full ${isDarkMode ? "bg-blue-400" : "bg-blue-600"}`}
                        />
                        <motion.span
                          animate={{ opacity: [0.3, 1, 0.3], y: [0, -2, 0] }}
                          transition={{ repeat: Infinity, duration: 1.1, delay: 0.36 }}
                          className={`w-1.5 h-1.5 rounded-full ${isDarkMode ? "bg-blue-400" : "bg-blue-600"}`}
                        />
                      </div>
                    )}

                    {inlineStatus.variant === "loading" && (
                      <div
                        className={`absolute bottom-0 left-0 right-0 h-[2px] overflow-hidden ${
                          isDarkMode ? "bg-blue-500/15" : "bg-blue-100"
                        }`}
                      >
                        {typeof inlineStatus.progress === "number" && inlineStatus.progress > 0 ? (
                          <motion.div
                            initial={{ width: "8%" }}
                            animate={{ width: `${Math.min(100, Math.max(8, inlineStatus.progress))}%` }}
                            transition={{ duration: 0.25, ease: "easeOut" }}
                            className="h-full bg-gradient-to-r from-blue-600 via-sky-400 to-pink-500"
                          />
                        ) : (
                          <div className="astra-indeterminate-bar h-full bg-gradient-to-r from-blue-600 via-sky-400 to-pink-500" />
                        )}
                      </div>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Input Area */}
            <InputArea
              accentColor={accentColor}
              language={language}
              thinkingLevel={thinkingLevel}
              onThinkingLevelChange={setThinkingLevel}
              onSend={(text, imgs, mediaMetas, mode) => handleSend(text, imgs, undefined, undefined, mediaMetas, mode)}
              onStop={handleStop}
              isLoading={isLoading}
              showScrollBottom={showScrollBottom}
              onScrollToBottom={() => scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' })}
              onLiveModeClick={() => {
                unlockCallAudio();
                if (typeof window !== "undefined" && window.speechSynthesis) {
                  window.speechSynthesis.getVoices();
                  const u = new SpeechSynthesisUtterance("");
                  u.volume = 0;
                  window.speechSynthesis.speak(u);
                }
                setIsLiveMode(true);
              }}
              onOpenPlugins={() => setIsPluginsOpen(true)}
              isDarkMode={isDarkMode}
              onOpenQuiz={() => setIsQuizOpen(true)}
            />
          </>
        )}
      </main>

      <ModelInfoModal
        model={inspectedModel}
        isOpen={Boolean(inspectedModel)}
        onClose={() => setInspectedModel(null)}
        isDarkMode={isDarkMode}
      />

      <ErrorBoundary
        inline
        fallbackTitle="Panel couldn't load"
        fallbackMessage="A temporary connection issue interrupted loading this panel. Tap Retry to reload it safely."
        onReset={() => {
          setIsSettingsOpen(false);
          setIsProfileMenuOpen(false);
        }}
      >
      <Suspense fallback={null}>
        {isSettingsOpen && (
          <SettingsModal
            isOpen={isSettingsOpen}
            initialSection={settingsInitialSection}
            onClose={() => {
              setIsSettingsOpen(false);
              setSettingsInitialSection(null);
            }}
            userEmail={user?.email || ""}
            currentTheme={theme}
            onThemeChange={setTheme}
            currentAccent={accentColor}
            onAccentChange={setAccentColor}
            selectedModel={model}
            onModelChange={setModel}
            adiAstraModel={adiAstraModel}
            onAdiAstraModelChange={setAdiAstraModel}
            thinkingLevel={thinkingLevel}
            onThinkingLevelChange={setThinkingLevel}
            textColor={textColor}
            onTextColorChange={setTextColor}
            language={language}
            onLanguageChange={setLanguage}
            voice={voice}
            onVoiceChange={setVoice}
            adiType={adiType}
            onAdiTypeChange={setAdiType}
            imageApiModel={imageApiModel}
            onImageApiModelChange={setImageApiModel}
            videoApiModel={videoApiModel}
            onVideoApiModelChange={setVideoApiModel}
            threeDGenerationEngine={threeDGenerationEngine}
            onThreeDGenerationEngineChange={setThreeDGenerationEngine}
            allowThreeDFallback={allowThreeDFallback}
            onAllowThreeDFallbackChange={setAllowThreeDFallback}
            adiEngine={adiEngine}
            onAdiEngineChange={(newEngine) => {
              setAdiEngine(newEngine);
              if (typeof localStorage !== "undefined") localStorage.setItem("adi_engine", newEngine);
            }}
            onOpenPlugins={() => setIsPluginsOpen(true)}
            onOpenImageStudio={() => {
              setImageStudioContext(null);
              setIsImageStudioOpen(true);
            }}
          />
        )}

        {isNotificationCenterOpen && (
          <NotificationCenterModal
            isOpen={isNotificationCenterOpen}
            onClose={() => setIsNotificationCenterOpen(false)}
            onOpenSettings={() => {
              setSettingsInitialSection("notifications");
              setIsSettingsOpen(true);
            }}
            onNavigate={handleNotificationDeepLink}
            onUnreadCountChange={setUnreadNotificationsCount}
            isDarkMode={isDarkMode}
          />
        )}

        {isApiKeyScreenOpen && (
          <ApiKeyScreen
            isOpen={isApiKeyScreenOpen}
            onClose={() => setIsApiKeyScreenOpen(false)}
          />
        )}

        {isDeveloperModeOpen && (
          <DeveloperModeScreen
            isOpen={isDeveloperModeOpen}
            onClose={() => setIsDeveloperModeOpen(false)}
            user={user}
          />
        )}

        {isCommunityMessageBoxOpen && (
          <CommunityMessageBox
            isOpen={isCommunityMessageBoxOpen}
            onClose={() => setIsCommunityMessageBoxOpen(false)}
            userFrom={user}
            userTo={messageBoxTargetUser}
          />
        )}

        <AnimatePresence>
          {showUserMessageModal && userMessage && (
             <UserMessageModal
                 message={userMessage}
                 onClose={handleCloseUserMessageModal}
                 onReply={handleReplyMessage}
             />
          )}
        </AnimatePresence>

        {isProfileMenuOpen && (
          <ProfileMenu
            isOpen={isProfileMenuOpen}
            onClose={() => setIsProfileMenuOpen(false)}
            user={user}
            onOpenSettings={() => setIsSettingsOpen(true)}
            onOpenDeveloperMode={() => setIsDeveloperModeOpen(true)}
            isDarkMode={isDarkMode}
            currentTheme={theme}
            accentColor={accentColor}
            adiEngine={adiEngine}
            onLogout={() => {
              setIsProfileMenuOpen(false);
              logout();
            }}
          />
        )}
      </Suspense>
      </ErrorBoundary>
      
      {/* Context Menu for Adi Clone */}
      <AnimatePresence>
        {selectionMenu && (
          <motion.div
            data-adi-selection-menu="true"
            initial={{ opacity: 0, scale: 0.9, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.9, y: 10 }}
            transition={{ duration: 0.15 }}
            className="fixed z-50 flex items-center shadow-lg"
            style={{ left: selectionMenu.x, top: selectionMenu.y, transform: 'translate(-50%, -100%)' }}
          >
            <button
              type="button"
              data-adi-selection-menu="true"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setAdiCloneSelectedText(selectionMenu.text);
                setSelectionMenu(null);
                window.getSelection()?.removeAllRanges();
              }}
              className="px-4 py-2 bg-white text-gray-800 rounded-full shadow-[0_4px_20px_rgba(0,0,0,0.15)] font-medium text-sm border border-gray-100 flex items-center gap-2 hover:bg-gray-50 transition-colors whitespace-nowrap cursor-pointer"
            >
              <img src="/spark-logo.svg" alt="" className="w-4 h-4 object-contain shrink-0" />
              <span>Ask to Adi Clone</span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <Suspense fallback={isThreeDStudioOpen || isImageStudioOpen ? <PanelSuspenseFallback /> : null}>
        {/* Adi Clone Popup */}
        <AnimatePresence>
          {adiCloneSelectedText && (
            <AdiClonePopup 
              selectedText={adiCloneSelectedText}
              onClose={() => setAdiCloneSelectedText(null)}
              onMergeInChat={(text) => {
                handleSend(text);
              }}
              onMergeInNewChat={(text) => {
                handleNewChat();
                // use timeout to ensure new chat is setup
                setTimeout(() => {
                  handleSend(text);
                }, 100);
              }}
            />
          )}
        </AnimatePresence>

        {isBugReportsOpen && (
          <BugReportsScreen
            isOpen={isBugReportsOpen}
            onClose={() => setIsBugReportsOpen(false)}
          />
        )}

        {isPluginsOpen && (
          <PluginsScreen
            isOpen={isPluginsOpen}
            onClose={() => {
              setIsPluginsOpen(false);
              fetchPluginsWithStatus(user?.uid).then(setPlugins).catch(console.warn);
            }}
            userId={user?.uid}
          />
        )}

        {pendingPluginConfirmation && (
          <PluginConfirmationModal
            request={pendingPluginConfirmation}
            onConfirm={pendingPluginConfirmation.onConfirm}
            onCancel={pendingPluginConfirmation.onCancel}
          />
        )}

        {isAuthModalOpen && (
          <AuthModal
            isOpen={isAuthModalOpen}
            onClose={() => setIsAuthModalOpen(false)}
            onSuccess={(signedUser) => {
              setUser(signedUser);
            }}
          />
        )}

        {isQuizOpen && (
          <QuizMasterModal
            isOpen={isQuizOpen}
            onClose={() => setIsQuizOpen(false)}
            isDarkMode={isDarkMode}
            defaultUserName={user?.displayName || "Student"}
          />
        )}

        {isPersonaStudioOpen && (
          <PersonaStudioModal
            isOpen={isPersonaStudioOpen}
            onClose={() => setIsPersonaStudioOpen(false)}
            isDarkMode={isDarkMode}
          />
        )}

        {/* Uploaded & Generated Files Workspace Explorer */}
        {isUploadedFilesOpen && (
          <UploadedFilesModal
            isOpen={isUploadedFilesOpen}
            onClose={() => setIsUploadedFilesOpen(false)}
            session={activeSession || null}
            onEnterCodex={() => setIsCodexMode(true)}
            isDarkMode={isDarkMode}
          />
        )}

        {/* Gallery Media Library Modal */}
        {isGalleryOpen && (
          <GalleryModal
            isOpen={isGalleryOpen}
            onClose={() => setIsGalleryOpen(false)}
            sessions={sessions}
            isDarkMode={isDarkMode}
            onOpenSession={(id) => {
              setActiveSessionId(id);
              setIsGalleryOpen(false);
            }}
            onUseInChat={(imgUrl) => {
              handleSend("Analyze and describe this creation:", [imgUrl]);
              setIsGalleryOpen(false);
            }}
          />
        )}

        {/* Adi Multi-Agent, Automation, File/Data Lab, Memory & Dev Tools Hub */}
        {isAgentsHubOpen && (
          <AgentsAndToolsModal
            isOpen={isAgentsHubOpen}
            onClose={() => setIsAgentsHubOpen(false)}
            isDarkMode={isDarkMode}
          />
        )}

        {isThreeDStudioOpen && (
          <ThreeDStudioModal
            isOpen={isThreeDStudioOpen}
            onClose={() => setIsThreeDStudioOpen(false)}
            defaultProvider={
              threeDGenerationEngine === "gemini-procedural"
                ? "gemini-procedural"
                : threeDGenerationEngine === "gemini-blender"
                ? "gemini-blender"
                : threeDGenerationEngine === "gemini-tripo"
                ? "gemini-tripo"
                : threeDGenerationEngine === "tripo"
                ? "tripo"
                : threeDGenerationEngine === "fal"
                ? "fal"
                : threeDGenerationEngine === "gemini-fal" || threeDGenerationEngine === "adi3d"
                ? "gemini-fal"
                : "auto"
            }
            initialContext={threeDStudioContext}
            isDarkMode={isDarkMode}
          />
        )}

        {isImageStudioOpen && (
          <ImageStudioModal
            isOpen={isImageStudioOpen}
            onClose={() => setIsImageStudioOpen(false)}
            isDarkMode={isDarkMode}
            sessions={sessions}
            selectedProvider={imageApiModel}
            onSelectProvider={(providerId) => setImageApiModel(providerId)}
            initialMode={imageStudioContext?.initialMode}
            initialReferenceUrl={imageStudioContext?.initialReferenceUrl}
            onSaveToHistory={saveGeneratedImageToGallery}
          />
        )}
      </Suspense>

      {/* Global Shortcut Notification Toast */}
      <AnimatePresence>
        {shortcutToast && (
          <motion.div
            initial={{ opacity: 0, y: 15, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 15, scale: 0.95 }}
            className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[250] flex items-center gap-2 px-4 py-2 rounded-full bg-blue-600/90 text-white font-bold text-xs shadow-2xl backdrop-blur-md border border-white/20 pointer-events-none"
          >
            <Sparkles className="w-3.5 h-3.5 text-blue-200" />
            <span>{shortcutToast}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Rename Conversation Modal from Header Menu */}
      <AnimatePresence>
        {renameModalSession && (
          <div className="fixed inset-0 z-[115] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white dark:bg-gray-800 rounded-3xl p-5 max-w-sm w-full shadow-2xl border border-gray-100 dark:border-gray-700"
            >
              <h3 className="text-base font-bold text-gray-800 dark:text-gray-100 mb-3">
                Rename Conversation
              </h3>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (renameModalSession && renameModalInput.trim()) {
                    renameSession(renameModalSession.id, renameModalInput.trim());
                  }
                  setRenameModalSession(null);
                  setRenameModalInput("");
                }}
                className="space-y-3.5"
              >
                <input
                  type="text"
                  autoFocus
                  value={renameModalInput}
                  onChange={(e) => setRenameModalInput(e.target.value)}
                  placeholder="Enter new conversation title..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 text-sm text-gray-800 dark:text-gray-100 focus:outline-none focus:border-blue-500"
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setRenameModalSession(null);
                      setRenameModalInput("");
                    }}
                    className="px-3.5 py-2 rounded-xl text-xs font-semibold text-gray-500 hover:text-gray-700 dark:text-gray-400"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm cursor-pointer"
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

      {/* Temporary Chat Settings Bottom Sheet / Modal matching Screenshot_20261104_193231_ChatGPT_98373b24.jpg */}
      <AnimatePresence>
        {isTempChatSettingsOpen && (
          <div className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center p-0 sm:p-4">
            {/* Backdrop */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsTempChatSettingsOpen(false)}
              className="absolute inset-0 bg-black/60 backdrop-blur-xs cursor-pointer"
            />

            {/* Bottom Sheet Box */}
            <motion.div
              initial={{ y: "100%", opacity: 0.5 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: "100%", opacity: 0 }}
              transition={{ type: "spring", damping: 28, stiffness: 320 }}
              className="relative w-full sm:max-w-md bg-white dark:bg-[#18181b] rounded-t-[32px] sm:rounded-3xl p-6 sm:p-7 shadow-2xl z-10 border-t sm:border border-gray-100 dark:border-zinc-800"
            >
              {/* Drag Handle Bar */}
              <div className="w-10 h-1.5 bg-gray-300 dark:bg-zinc-700 rounded-full mx-auto mb-5" />

              {/* Title */}
              <h2 className="text-xl sm:text-2xl font-bold text-center text-gray-950 dark:text-white mb-6">
                Temporary chat settings
              </h2>

              {/* Radio options container */}
              <div className="space-y-4">
                {/* Personalized option */}
                <div
                  onClick={() => {
                    setTempChatMode("personalized");
                    const targetId = activeSessionIdRef.current || activeSessionId;
                    if (targetId) {
                      setSessions((curr) =>
                        curr.map((s) => (s.id === targetId ? { ...s, tempChatMode: "personalized" } : s))
                      );
                    }
                  }}
                  className="flex items-start gap-4 p-3 rounded-2xl cursor-pointer hover:bg-gray-50 dark:hover:bg-zinc-800/50 transition-colors select-none"
                >
                  <div
                    className={`mt-0.5 w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors ${
                      tempChatMode === "personalized"
                        ? "border-black dark:border-white"
                        : "border-gray-400 dark:border-zinc-600"
                    }`}
                  >
                    {tempChatMode === "personalized" && (
                      <div className="w-2.5 h-2.5 rounded-full bg-black dark:bg-white" />
                    )}
                  </div>
                  <div className="flex-1">
                    <div className="font-semibold text-base text-gray-950 dark:text-white leading-tight">
                      Personalized
                    </div>
                    <div className="text-sm text-gray-500 dark:text-gray-400 mt-1 leading-snug">
                      This can use Memories, Plugins and custom Adi AI instructions.
                    </div>
                  </div>
                </div>

                {/* Unpersonalized option */}
                <div
                  onClick={() => {
                    setTempChatMode("unpersonalized");
                    const targetId = activeSessionIdRef.current || activeSessionId;
                    if (targetId) {
                      setSessions((curr) =>
                        curr.map((s) => (s.id === targetId ? { ...s, tempChatMode: "unpersonalized" } : s))
                      );
                    }
                  }}
                  className="flex items-start gap-4 p-3 rounded-2xl cursor-pointer hover:bg-gray-50 dark:hover:bg-zinc-800/50 transition-colors select-none"
                >
                  <div
                    className={`mt-0.5 w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors ${
                      tempChatMode === "unpersonalized"
                        ? "border-black dark:border-white"
                        : "border-gray-400 dark:border-zinc-600"
                    }`}
                  >
                    {tempChatMode === "unpersonalized" && (
                      <div className="w-2.5 h-2.5 rounded-full bg-black dark:bg-white" />
                    )}
                  </div>
                  <div className="flex-1">
                    <div className="font-semibold text-base text-gray-950 dark:text-white leading-tight">
                      Unpersonalized
                    </div>
                    <div className="text-sm text-gray-500 dark:text-gray-400 mt-1 leading-snug">
                      This chat will not use Memories, Plugins and custom Adi AI instructions
                    </div>
                  </div>
                </div>
              </div>

              {/* Done button */}
              <button
                type="button"
                onClick={() => setIsTempChatSettingsOpen(false)}
                className="w-full mt-6 py-3.5 px-4 bg-black dark:bg-white text-white dark:text-black font-semibold rounded-full hover:opacity-90 active:scale-[0.99] transition-all cursor-pointer text-base shadow-sm"
              >
                Done
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {foregroundPushToast && (
          <motion.div
            initial={{ opacity: 0, y: -16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -16, scale: 0.96 }}
            className="fixed top-4 right-4 z-[140] w-[calc(100vw-2rem)] max-w-sm"
          >
            <div
              role="status"
              onClick={() => {
                const target = foregroundPushToast.deepLink;
                setForegroundPushToast(null);
                handleNotificationDeepLink(target);
              }}
              className={`flex items-start gap-3 p-3.5 rounded-2xl border shadow-2xl backdrop-blur-xl cursor-pointer transition-colors ${
                isDarkMode
                  ? "bg-gray-900/95 border-white/15 text-white hover:bg-gray-800/95"
                  : "bg-white/95 border-black/10 text-gray-900 hover:bg-gray-50"
              }`}
            >
              <img
                src="/astra-icon-192.png"
                alt="Adi AI"
                className="w-9 h-9 rounded-xl shrink-0 object-cover border border-white/10"
              />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-bold truncate">{foregroundPushToast.title}</div>
                <div className="text-xs text-premium-text-dim line-clamp-2 mt-0.5">
                  {foregroundPushToast.body}
                </div>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setForegroundPushToast(null);
                }}
                className="p-1 rounded-lg text-premium-text-dim hover:text-premium-text cursor-pointer"
                aria-label="Dismiss notification"
              >
                <span className="sr-only">Close</span>×
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
    </>
  );
}

function PromptCard({
  icon,
  title,
  desc,
  onClick,
}: {
  icon: React.ReactNode;
  title: string;
  desc: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="p-3 bg-premium-sidebar border border-premium-border rounded-2xl text-left hover:bg-premium-surface transition-all group active:scale-[0.98] h-[100px] flex flex-col justify-start gap-2 w-full"
    >
      <div className="flex items-center gap-2">
        {icon}
        <span className="text-[12px] font-semibold text-premium-text">{title}</span>
      </div>
      <p className="text-[10px] leading-relaxed text-premium-text-dim transition-colors line-clamp-3">
        {desc}
      </p>
    </button>
  );
}
