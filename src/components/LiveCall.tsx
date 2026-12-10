import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import {
  Video,
  VideoOff,
  Mic,
  MicOff,
  Pause,
  Play,
  Check,
  X,
  RotateCcw,
  Sliders,
  PhoneOff,
  Sparkles,
  Globe,
  Brain,
  Volume2,
  Search,
  RefreshCw,
  AlertCircle,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { Message, ChatSession } from "../types";
import { apiFetch, resolveWsUrl } from "../config/api";
import { ALL_LANGUAGES, AUTO_LANGUAGE, getLanguageById } from "../config/languages";
import {
  VOICE_OPTIONS,
  normalizeVoiceId,
  resolveLiveVoiceName,
  getUserVoiceLanguageSettings,
  fetchRemoteVoiceConfig,
} from "../utils/voice";
import {
  playCallStartSound,
  playCallEndSound,
  playCallStateBeep,
} from "../utils/callSounds";

// Base64 PCM helpers for Live Audio Streaming
function pcmToBase64(pcmData: Float32Array): string {
  const pcm16 = new Int16Array(pcmData.length);
  for (let i = 0; i < pcmData.length; i++) {
    const s = Math.max(-1, Math.min(1, pcmData[i]));
    pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const buffer = new Uint8Array(pcm16.buffer);
  let binary = "";
  for (let i = 0; i < buffer.byteLength; i += 1024) {
    binary += String.fromCharCode.apply(null, Array.from(buffer.slice(i, i + 1024)));
  }
  return btoa(binary);
}

function base64ToPcm16(base64: string): Int16Array {
  const binaryStr = atob(base64);
  const buffer = new ArrayBuffer(binaryStr.length);
  const view = new DataView(buffer);
  for (let i = 0; i < binaryStr.length; i++) {
    view.setUint8(i, binaryStr.charCodeAt(i));
  }
  return new Int16Array(buffer);
}

// Preserve exact spacing/subword boundaries from Gemini Live transcription chunks
function appendLiveTranscriptChunk(prev: string, chunk: string): string {
  if (!chunk) return prev;
  if (!prev) return chunk.trimStart();
  if (chunk.length >= prev.length && chunk.startsWith(prev)) {
    return chunk;
  }
  const prevEndsSpace = /\s$/.test(prev);
  const chunkStartsSpace = /^\s/.test(chunk);
  const chunkStartsPunct = /^[.,!?;:'")\]}%]/.test(chunk);
  if (prevEndsSpace || chunkStartsSpace || chunkStartsPunct) {
    return prev + chunk;
  }
  if (/[.!?]$/.test(prev) && /^[A-Za-z0-9]/.test(chunk)) {
    return `${prev} ${chunk}`;
  }
  return prev + chunk;
}

export type AudioState =
  | "NO_AUDIO"
  | "RECEIVING_AUDIO"
  | "AUDIO_RECEIVED"
  | "SPEECH_DETECTED"
  | "SILENCE"
  | "AUDIO_UNAVAILABLE"
  | "AUDIO_INTERRUPTED";

interface LiveCallProps {
  onClose: () => void;
  onUpsertMessage: (msg: Message, options?: { finalize?: boolean }) => void;
  onVideoStateChange?: (isVideoEnabled: boolean) => void;
  activeSessionId?: string;
  sessions: ChatSession[];
  hasConversationMessages?: boolean;
  isDarkMode?: boolean;
  userId?: string;
  userDisplayName?: string;
  voiceSetting?: string;
  language?: string;
  onVoiceChange?: (voice: string) => void;
  onLanguageChange?: (lang: string) => void;
  adiType?: string;
  adiEngine?: "adi_ai" | "gemini" | "puter";
  model?: "auto" | "lite" | "flux" | "flash" | "standard" | "pro" | "codex";
  liveModelMode?: "live" | "live_deep";
  onLiveModelModeChange?: (mode: "live" | "live_deep") => void;
  children?: React.ReactNode;
}

const SUPPORTED_VOICES = VOICE_OPTIONS;

function LiveCallComponent({
  onClose,
  onUpsertMessage,
  onVideoStateChange,
  activeSessionId,
  sessions,
  hasConversationMessages = false,
  isDarkMode = false,
  userId,
  userDisplayName,
  voiceSetting = "Nova",
  language = "Auto detect option",
  onVoiceChange,
  onLanguageChange,
  adiEngine = "adi_ai",
  liveModelMode = "live",
  onLiveModelModeChange,
  children,
}: LiveCallProps) {
  const isLiveCallActive = true;
  const [isMicOn, setIsMicOnState] = useState(true);
  const [isVideoEnabled, setIsVideoEnabledState] = useState(false);
  const [facingMode, setFacingMode] = useState<"user" | "environment">("user");
  const [isCallOnHold, setIsCallOnHold] = useState(false);

  const [memoriesEnabled, setMemoriesEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem("adi_reference_memories") !== "false";
    } catch {
      return true;
    }
  });
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [isVideoStreamingActive, setIsVideoStreamingActive] = useState(false);
  const [showSettingsMenu, setShowSettingsMenu] = useState(false);
  const [activeSettingsTab, setActiveSettingsTab] = useState<"menu" | "language" | "thinking" | "voices">("menu");
  const [languageSearch, setLanguageSearch] = useState("");

  const [showLiveConversations, setShowLiveConversations] = useState(false);
  const chatStageContainerRef = useRef<HTMLDivElement | null>(null);

  const [selectedVoice, setSelectedVoice] = useState<string>(() =>
    normalizeVoiceId(voiceSetting || getUserVoiceLanguageSettings().voice)
  );
  const [selectedLanguage, setSelectedLanguage] = useState<string>(() => {
    const raw = language || getUserVoiceLanguageSettings().language || "Auto Detect";
    return raw === "Auto detect option" ? "Auto Detect" : raw;
  });
  const [thinkingLevel, setThinkingLevel] = useState<"standard" | "extended">(
    liveModelMode === "live_deep" ? "extended" : "standard"
  );

  useEffect(() => {
    const nextLevel = liveModelMode === "live_deep" ? "extended" : "standard";
    setThinkingLevel((prev) => (prev === nextLevel ? prev : nextLevel));
  }, [liveModelMode]);

  useEffect(() => {
    if (!showLiveConversations) return;
    const raf = requestAnimationFrame(() => {
      const container = chatStageContainerRef.current;
      if (!container) return;
      const scroller = container.querySelector(".chat-scroll") as HTMLElement | null;
      if (scroller) {
        scroller.scrollTop = scroller.scrollHeight;
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [showLiveConversations, hasConversationMessages]);

  useEffect(() => {
    fetchRemoteVoiceConfig().catch(() => {});
  }, []);

  useEffect(() => {
    if (voiceSetting) {
      setSelectedVoice(normalizeVoiceId(voiceSetting));
    }
  }, [voiceSetting]);

  useEffect(() => {
    if (language) {
      setSelectedLanguage(language === "Auto detect option" ? "Auto Detect" : language);
    }
  }, [language]);

  useEffect(() => {
    onVideoStateChange?.(isVideoEnabled);
    return () => {
      onVideoStateChange?.(false);
    };
  }, [isVideoEnabled, onVideoStateChange]);

  const [status, setStatus] = useState<
    "connecting" | "listening" | "user_speaking" | "thinking" | "speaking" | "error" | "reconnecting"
  >("connecting");
  const [isSearchingWeb, setIsSearchingWeb] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [verifiedModel, setVerifiedModel] = useState<
    "gemini-3.8-live" | "gemini-3.8-live-extended-thinking"
  >("gemini-3.8-live");
  const [, setAudioState] = useState<AudioState>("NO_AUDIO");

  const isMicrophoneMuted = !isMicOn;
  const isListening = status === "listening" || status === "user_speaking";
  const isSpeaking = status === "speaking";
  const isThinking = status === "thinking" || isSearchingWeb;

  // Refs synced for 60fps audio & WS callbacks without forcing reconnects
  const isMicOnRef = useRef(isMicOn);
  const isVideoEnabledRef = useRef(isVideoEnabled);
  const isHoldRef = useRef(isCallOnHold);
  const statusRef = useRef(status);
  const memoriesEnabledRef = useRef<boolean>(memoriesEnabled);
  const verifiedModelRef = useRef(verifiedModel);
  const thinkingLevelRef = useRef(thinkingLevel);
  const adiEngineRef = useRef(adiEngine);
  const onUpsertMessageRef = useRef(onUpsertMessage);
  const sessionsRef = useRef(sessions);
  const activeSessionIdRef = useRef(activeSessionId);

  isMicOnRef.current = isMicOn;
  isVideoEnabledRef.current = isVideoEnabled;
  isHoldRef.current = isCallOnHold;
  statusRef.current = status;
  verifiedModelRef.current = verifiedModel;
  thinkingLevelRef.current = thinkingLevel;
  adiEngineRef.current = adiEngine;
  onUpsertMessageRef.current = onUpsertMessage;
  sessionsRef.current = sessions;
  activeSessionIdRef.current = activeSessionId;

  const isModelTurnCompleteRef = useRef<boolean>(true);
  const interactionStatusRef = useRef<"IDLE" | "IN_PROGRESS">("IDLE");
  const consecutiveSpeechFramesRef = useRef<number>(0);
  const actualBytesSentRef = useRef<number>(0);

  // Live conversation message synchronization refs
  const currentUserMsgIdRef = useRef<string | null>(null);
  const currentUserTurnRef = useRef<string>("");
  const currentUserTimestampRef = useRef<Date | null>(null);
  const currentAiMsgIdRef = useRef<string | null>(null);
  const currentAiTurnRef = useRef<string>("");
  const currentAiTimestampRef = useRef<Date | null>(null);
  const hasOutputTranscriptThisTurnRef = useRef<boolean>(false);
  const transcriptTurnsRef = useRef<{ role: "user" | "ai"; text: string }[]>([]);
  const memorySavedOnCloseRef = useRef<boolean>(false);

  const setIsMicOn = (val: boolean) => {
    setIsMicOnState(val);
    isMicOnRef.current = val;
    if (streamRef.current) {
      streamRef.current.getAudioTracks().forEach((track) => {
        try {
          track.enabled = val;
        } catch {}
      });
    }
  };

  const setIsVideoEnabled = (val: boolean) => {
    setIsVideoEnabledState(val);
    isVideoEnabledRef.current = val;
  };

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const videoStreamRef = useRef<MediaStream | null>(null);
  const allTracksRef = useRef<Set<MediaStreamTrack>>(new Set());
  const isTerminatedRef = useRef<boolean>(false);
  const startChimePlayedRef = useRef<boolean>(false);
  const hasServerErrorRef = useRef<boolean>(false);

  // WebSocket & Audio refs
  const wsRef = useRef<WebSocket | null>(null);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const masterGainRef = useRef<GainNode | null>(null);
  const clarityFilterRef = useRef<BiquadFilterNode | null>(null);
  const compressorRef = useRef<DynamicsCompressorNode | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const micSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const micSilentGainRef = useRef<GainNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const aiAnalyserRef = useRef<AnalyserNode | null>(null);

  const audioScheduleTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const videoIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const mediaSessionIdRef = useRef<number>(0);

  // Direct DOM refs for 60fps zero-GC audio-reactive swirl & waveform
  const swirlOuterRef = useRef<HTMLDivElement | null>(null);
  const swirlInnerRef = useRef<HTMLDivElement | null>(null);
  const swirlAuraRef = useRef<HTMLDivElement | null>(null);
  const swirlPulseRingRef = useRef<HTMLDivElement | null>(null);
  const logoScaleRef = useRef<HTMLDivElement | null>(null);
  const waveCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    memoriesEnabledRef.current = memoriesEnabled;
  }, [memoriesEnabled]);

  const getEffectiveUserId = useCallback(() => {
    if (userId) return userId;
    try {
      return localStorage.getItem("adi_current_user_uid") || "";
    } catch {
      return "";
    }
  }, [userId]);

  const flushOpenUserTurn = useCallback((finalize: boolean = true) => {
    const text = currentUserTurnRef.current.trim();
    if (currentUserMsgIdRef.current && text) {
      onUpsertMessageRef.current(
        {
          id: currentUserMsgIdRef.current,
          role: "user",
          content: text,
          timestamp: currentUserTimestampRef.current || new Date(),
        },
        { finalize }
      );
      if (finalize) {
        transcriptTurnsRef.current.push({ role: "user", text });
      }
    }
    if (finalize) {
      currentUserMsgIdRef.current = null;
      currentUserTurnRef.current = "";
      currentUserTimestampRef.current = null;
    }
  }, []);

  const flushOpenAiTurn = useCallback((finalize: boolean = true) => {
    const text = currentAiTurnRef.current.trim();
    if (currentAiMsgIdRef.current && text) {
      const isDeepLive = thinkingLevelRef.current === "extended";
      onUpsertMessageRef.current(
        {
          id: currentAiMsgIdRef.current,
          role: "assistant",
          content: text,
          timestamp: currentAiTimestampRef.current || new Date(),
          isGenerating: !finalize,
          actualModelUsed: verifiedModelRef.current,
          responseMode: isDeepLive ? "Astra Deep" : "Astra Live",
          responseModelPublicId: isDeepLive ? "adi-astra-live-deep" : "adi-astra-live",
          adiEngineUsed: adiEngineRef.current === "gemini" ? "gemini" : "adi_ai",
        },
        { finalize }
      );
      if (finalize) {
        transcriptTurnsRef.current.push({ role: "ai", text });
      }
    }
    if (finalize) {
      currentAiMsgIdRef.current = null;
      currentAiTurnRef.current = "";
      currentAiTimestampRef.current = null;
      hasOutputTranscriptThisTurnRef.current = false;
    }
  }, []);

  const loadLiveContextPayload = useCallback(async () => {
    const uid = getEffectiveUserId();
    let memoryContext = "";
    let customInstructions = "";
    let recentContext = "";

    const currentSession = sessionsRef.current.find((s) => s.id === activeSessionIdRef.current);
    const isTemporaryChat = Boolean(currentSession?.isTemporary);
    const isUnpersonalized = isTemporaryChat && currentSession?.tempChatMode === "unpersonalized";

    if (!isUnpersonalized && memoriesEnabledRef.current && uid) {
      try {
        const { getUserMemory } = await import("../services/gemini");
        memoryContext = (await getUserMemory(uid)) || "";
      } catch {
        try {
          const saved = localStorage.getItem(`adi_memory_${uid}`);
          if (saved) {
            const parsed = JSON.parse(saved);
            const parts: string[] = [];
            if (parsed.summary) parts.push(parsed.summary);
            if (Array.isArray(parsed.memories) && parsed.memories.length > 0) {
              parts.push("Key Facts:\n" + parsed.memories.map((m: string) => `• ${m}`).join("\n"));
            }
            memoryContext = parts.join("\n\n");
          }
        } catch {}
      }
    }

    if (!isUnpersonalized) {
      try {
        customInstructions = localStorage.getItem("adi_custom_instructions") || "";
      } catch {}
    }

    try {
      if (currentSession && !currentSession.isTemporary && currentSession.messages?.length > 0) {
        recentContext = currentSession.messages
          .slice(-6)
          .map((m) => `${m.role === "user" ? "User" : "Adi AI"}: ${(m.content || "").slice(0, 400)}`)
          .join("\n");
      }
    } catch {}

    const langMeta = getLanguageById(selectedLanguage || getUserVoiceLanguageSettings().language);

    return {
      type: "init",
      memoryContext,
      customInstructions,
      userName: isUnpersonalized ? "" : userDisplayName || "",
      recentContext,
      videoEnabled: isVideoEnabledRef.current,
      isTemporaryChat,
      isUnpersonalized,
      memoriesEnabled: memoriesEnabledRef.current,
      language: langMeta.name,
      languageCode: langMeta.bcp47,
      languageScript: langMeta.script,
      geminiApiKeys: (() => {
        try {
          const raw = localStorage.getItem("adi_user_gemini_api_keys");
          const parsed = raw ? JSON.parse(raw) : [];
          return Array.isArray(parsed) ? parsed : [];
        } catch {
          return [];
        }
      })(),
    };
  }, [getEffectiveUserId, userDisplayName, selectedLanguage]);

  const stopAiAudio = useCallback(() => {
    activeSourcesRef.current.forEach((s) => {
      try {
        s.stop();
        s.disconnect();
      } catch {}
    });
    activeSourcesRef.current = [];
    if (outputAudioCtxRef.current) {
      audioScheduleTimeRef.current = outputAudioCtxRef.current.currentTime;
    }
  }, []);

  const ensureOutputMasteringChain = (ctx: AudioContext) => {
    if (!masterGainRef.current || !clarityFilterRef.current || !compressorRef.current || !aiAnalyserRef.current) {
      const masterGain = ctx.createGain();
      masterGain.gain.value = 2.15;

      const clarityFilter = ctx.createBiquadFilter();
      clarityFilter.type = "peaking";
      clarityFilter.frequency.value = 2450;
      clarityFilter.Q.value = 0.85;
      clarityFilter.gain.value = 2.4;

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -18;
      compressor.knee.value = 12;
      compressor.ratio.value = 3.5;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.14;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;

      masterGain.connect(clarityFilter);
      clarityFilter.connect(compressor);
      compressor.connect(analyser);
      analyser.connect(ctx.destination);

      masterGainRef.current = masterGain;
      clarityFilterRef.current = clarityFilter;
      compressorRef.current = compressor;
      aiAnalyserRef.current = analyser;
    }
    return masterGainRef.current;
  };

  const playAudioChunk = (base64PCM: string) => {
    if (!outputAudioCtxRef.current) return;
    const ctx = outputAudioCtxRef.current;

    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }

    const pcm16 = base64ToPcm16(base64PCM);
    if (pcm16.length === 0) return;

    const audioBuffer = ctx.createBuffer(1, pcm16.length, 24000);
    const channelData = audioBuffer.getChannelData(0);
    let sumSq = 0;
    let peak = 0;
    for (let i = 0; i < pcm16.length; i++) {
      const sample = pcm16[i] / 32768;
      channelData[i] = sample;
      sumSq += sample * sample;
      const abs = Math.abs(sample);
      if (abs > peak) peak = abs;
    }

    const rms = Math.sqrt(sumSq / pcm16.length);
    let adaptiveChunkGain = 1.0;
    if (rms > 0.003 && rms < 0.18) {
      const desiredGain = 0.18 / rms;
      const maxSafePeakGain = peak > 0.01 ? 0.94 / peak : 2.6;
      adaptiveChunkGain = Math.min(2.6, desiredGain, maxSafePeakGain);
    }

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;

    const chunkGain = ctx.createGain();
    chunkGain.gain.value = adaptiveChunkGain;

    const masterGain = ensureOutputMasteringChain(ctx);
    source.connect(chunkGain);
    chunkGain.connect(masterGain);

    const currentTime = ctx.currentTime;
    const scheduleTime = Math.max(audioScheduleTimeRef.current, currentTime + 0.025);

    source.start(scheduleTime);
    audioScheduleTimeRef.current = scheduleTime + audioBuffer.duration;

    activeSourcesRef.current.push(source);
    source.onended = () => {
      try {
        chunkGain.disconnect();
      } catch {}
      activeSourcesRef.current = activeSourcesRef.current.filter((s) => s !== source);
      if (activeSourcesRef.current.length === 0 && isModelTurnCompleteRef.current) {
        if (!isHoldRef.current) {
          setStatus(interactionStatusRef.current === "IN_PROGRESS" ? "thinking" : "listening");
        }
      }
    };
  };

  const handleFunctionCall = async (call: any) => {
    const actionName = call.name;
    const args = call.args || call.arguments || {};
    let resultStr = "Action completed";

    if (actionName === "saveMemory") {
      const fact = typeof args.fact === "string" ? args.fact.trim() : "";
      const uid = getEffectiveUserId();
      const activeSess = sessionsRef.current.find((s) => s.id === activeSessionIdRef.current);
      const isSessTemp = Boolean(activeSess?.isTemporary);
      const isSessUnpersonalized = isSessTemp && activeSess?.tempChatMode === "unpersonalized";
      if (isSessTemp || isSessUnpersonalized) {
        resultStr = "Cannot save long-term memories during a temporary or unpersonalized session.";
      } else if (!memoriesEnabledRef.current) {
        resultStr = "Memory saving is currently turned off by the user in settings.";
      } else if (fact && uid) {
        try {
          const { addUserMemoryFact } = await import("../services/firebase");
          await addUserMemoryFact(uid, fact);
          resultStr = `Saved to long-term memory: "${fact}"`;
        } catch {
          resultStr = "Could not save memory remotely, cached locally if possible.";
        }
      } else if (fact) {
        try {
          const guestRaw = localStorage.getItem("adi_memory_guest") || '{"summary":"","memories":[]}';
          const parsed = JSON.parse(guestRaw);
          const list = Array.isArray(parsed.memories) ? parsed.memories : [];
          if (!list.includes(fact)) list.push(fact);
          localStorage.setItem("adi_memory_guest", JSON.stringify({ ...parsed, memories: list, updatedAt: Date.now() }));
          resultStr = `Remembered for this device: "${fact}"`;
        } catch {
          resultStr = "No signed-in account found to persist cloud memory.";
        }
      }
    } else if (actionName === "searchWeb" || (args && /search|weather|news|lookup|web/i.test(String(args.action || "")))) {
      const q = String(args.query || args.parameters?.query || args.parameters?.topic || args.action || "latest news").trim();
      setIsSearchingWeb(true);
      try {
        const resp = await apiFetch("/api/web-search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query: q }),
        });
        const data = await resp.json();
        if (Array.isArray(data?.results) && data.results.length > 0) {
          resultStr = data.results
            .slice(0, 5)
            .map((r: any, idx: number) => `${idx + 1}. ${r.title} (${r.domain || "web"}): ${r.snippet}`)
            .join("\n");
        } else {
          resultStr = `No web search snippets found for "${q}".`;
        }
      } catch {
        resultStr = `Web search temporarily unavailable for "${q}".`;
      } finally {
        setIsSearchingWeb(false);
      }
    } else if (args && args.action) {
      if (args.action === "set_alarm") resultStr = "Alarm set successfully";
    }

    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          functionResult: {
            id: call.id,
            name: actionName,
            response: { result: resultStr },
          },
        })
      );
    }
  };

  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const captureVideoFrame = useCallback(() => {
    if (!isVideoEnabledRef.current || !videoRef.current || isHoldRef.current || isTerminatedRef.current) return;
    const videoEl = videoRef.current;
    if (videoEl.readyState < 2 || videoEl.videoWidth === 0 || videoEl.videoHeight === 0) return;

    if (!captureCanvasRef.current) {
      captureCanvasRef.current = document.createElement("canvas");
    }
    const canvas = captureCanvasRef.current;

    const maxDim = 768;
    const scale = Math.min(1, maxDim / Math.max(videoEl.videoWidth, videoEl.videoHeight));
    const targetW = Math.max(160, Math.round(videoEl.videoWidth * scale));
    const targetH = Math.max(120, Math.round(videoEl.videoHeight * scale));

    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.drawImage(videoEl, 0, 0, targetW, targetH);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.75);
      const base64 = dataUrl.split(",")[1];
      if (base64 && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ video: base64 }));
      }
    }
  }, []);

  const connectLiveAPI = useCallback(() => {
    hasServerErrorRef.current = false;
    setStatus("connecting");
    stopAiAudio();
    if (wsRef.current) {
      const oldWs = wsRef.current;
      oldWs.onopen = null;
      oldWs.onmessage = null;
      oldWs.onerror = null;
      oldWs.onclose = null;
      try {
        oldWs.close(1000, "Reconnecting");
      } catch {}
      wsRef.current = null;
    }

    const canonicalAdiVoice = normalizeVoiceId(selectedVoice);
    const voiceName = resolveLiveVoiceName(canonicalAdiVoice);
    const langMeta = getLanguageById(selectedLanguage || getUserVoiceLanguageSettings().language);
    const liveModel =
      thinkingLevel === "extended"
        ? "gemini-3.8-live-extended-thinking"
        : "gemini-3.8-live";
    const adiLiveModelId =
      thinkingLevel === "extended"
        ? "adi-astra-2.5-live-extended"
        : "adi-astra-2.2-live";
    const wsUrl = resolveWsUrl(
      `/live?voice=${encodeURIComponent(
        voiceName
      )}&adiVoice=${encodeURIComponent(canonicalAdiVoice)}&model=${encodeURIComponent(
        liveModel
      )}&adiModel=${encodeURIComponent(adiLiveModelId)}&engine=${encodeURIComponent(
        adiEngine === "gemini" ? "gemini" : "adi_ai"
      )}&thinkingLevel=${encodeURIComponent(
        thinkingLevel
      )}&language=${encodeURIComponent(langMeta.id)}&languageCode=${encodeURIComponent(
        langMeta.bcp47
      )}&languageScript=${encodeURIComponent(langMeta.script)}`
    );

    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = async () => {
      if (wsRef.current !== ws) return;
      try {
        const initPayload = await loadLiveContextPayload();
        if (wsRef.current === ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify(initPayload));
        }
      } catch {
        if (wsRef.current === ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "init" }));
        }
      }
      setErrorMessage("");
    };

    ws.onmessage = (e) => {
      if (wsRef.current !== ws) return;
      try {
        const msg = JSON.parse(e.data);
        if (msg.error) {
          console.warn("Live API Error:", msg.error);
          hasServerErrorRef.current = true;
          setIsSearchingWeb(false);
          setStatus("error");
          setErrorMessage(
            typeof msg.error === "string" ? msg.error : "Connection to Live API failed."
          );
          return;
        }

        if (typeof msg.searchingWeb === "boolean") {
          setIsSearchingWeb(msg.searchingWeb);
          if (msg.searchingWeb && !isHoldRef.current) {
            setStatus("thinking");
          }
          if (msg.searchingWeb && Object.keys(msg).length <= 3) return;
        }

        if (msg.connected) {
          hasServerErrorRef.current = false;
          if (msg.model) setVerifiedModel(msg.model);
          if (msg.audioState) setAudioState(msg.audioState);
          setStatus("listening");
          if (isVideoEnabledRef.current) {
            setTimeout(() => captureVideoFrame(), 60);
          }
          if (!startChimePlayedRef.current) {
            startChimePlayedRef.current = true;
            playCallStartSound();
          }
          return;
        }

        if (msg.videoAck) {
          setIsVideoStreamingActive(true);
          return;
        }

        if (msg.model) setVerifiedModel(msg.model);
        if (msg.audioState) setAudioState(msg.audioState);

        // User spoken live transcription -> stream directly into active ChatSession
        if (msg.inputTranscript) {
          if (currentAiMsgIdRef.current) {
            flushOpenAiTurn(true);
          }
          if (!currentUserMsgIdRef.current) {
            currentUserMsgIdRef.current = crypto.randomUUID();
            currentUserTimestampRef.current = new Date();
            currentUserTurnRef.current = "";
          }
          currentUserTurnRef.current = appendLiveTranscriptChunk(
            currentUserTurnRef.current,
            String(msg.inputTranscript)
          );
          const trimmed = currentUserTurnRef.current.trim();
          if (trimmed) {
            onUpsertMessageRef.current({
              id: currentUserMsgIdRef.current,
              role: "user",
              content: trimmed,
              timestamp: currentUserTimestampRef.current || new Date(),
            });
          }
        }

        // AI spoken live transcription / text -> stream progressively into active ChatSession
        const isOutTranscript = Boolean(msg.outputTranscript);
        if (isOutTranscript) {
          hasOutputTranscriptThisTurnRef.current = true;
        }
        const rawTextPiece = msg.outputTranscript || (!hasOutputTranscriptThisTurnRef.current ? msg.text : "");
        if (rawTextPiece) {
          if (currentUserMsgIdRef.current) {
            flushOpenUserTurn(true);
          }
          if (!currentAiMsgIdRef.current) {
            currentAiMsgIdRef.current = crypto.randomUUID();
            currentAiTimestampRef.current = new Date();
            currentAiTurnRef.current = "";
          }
          currentAiTurnRef.current = appendLiveTranscriptChunk(
            currentAiTurnRef.current,
            String(rawTextPiece)
          );
          const trimmedAi = currentAiTurnRef.current.trim();
          if (trimmedAi) {
            const isDeepLive = thinkingLevelRef.current === "extended";
            onUpsertMessageRef.current({
              id: currentAiMsgIdRef.current,
              role: "assistant",
              content: trimmedAi,
              timestamp: currentAiTimestampRef.current || new Date(),
              isGenerating: true,
              actualModelUsed: verifiedModelRef.current,
              responseMode: isDeepLive ? "Astra Deep" : "Astra Live",
              responseModelPublicId: isDeepLive ? "adi-astra-live-deep" : "adi-astra-live",
              adiEngineUsed: adiEngineRef.current === "gemini" ? "gemini" : "adi_ai",
            });
          }
        }

        if (msg.audio) {
          if (!isHoldRef.current) {
            isModelTurnCompleteRef.current = false;
            setIsSearchingWeb(false);
            setStatus("speaking");
            playAudioChunk(msg.audio);
          }
        }

        if (msg.interrupted) {
          stopAiAudio();
          isModelTurnCompleteRef.current = true;
          setIsSearchingWeb(false);
          setAudioState("AUDIO_INTERRUPTED");
          flushOpenAiTurn(true);
          if (!isHoldRef.current) setStatus("listening");
        }

        if (msg.turnComplete) {
          isModelTurnCompleteRef.current = true;
          setIsSearchingWeb(false);
          const interStatus = msg.interactionStatus || "IDLE";
          interactionStatusRef.current = interStatus;

          flushOpenUserTurn(true);
          flushOpenAiTurn(true);

          if (actualBytesSentRef.current > 0) {
            setAudioState("AUDIO_RECEIVED");
          } else {
            setAudioState("NO_AUDIO");
          }

          if (
            activeSourcesRef.current.length === 0 &&
            outputAudioCtxRef.current &&
            outputAudioCtxRef.current.currentTime >= audioScheduleTimeRef.current - 0.05
          ) {
            if (!isHoldRef.current) {
              setStatus(interStatus === "IN_PROGRESS" ? "thinking" : "listening");
            }
          }
        }

        if (msg.functionCall) {
          handleFunctionCall(msg.functionCall);
        }
      } catch (err) {
        console.warn("WS parse warning", err);
      }
    };

    ws.onerror = () => {
      if (wsRef.current !== ws) return;
      if (hasServerErrorRef.current) return;
      if (ws.readyState === WebSocket.CLOSING || ws.readyState === WebSocket.CLOSED) return;
      setStatus("reconnecting");
    };

    ws.onclose = (event) => {
      if (wsRef.current !== ws) return;
      if (event.code === 1000 || hasServerErrorRef.current) return;
      setStatus("reconnecting");
      setTimeout(() => {
        if (wsRef.current === ws && !isTerminatedRef.current) connectLiveAPI();
      }, 4000);
    };
  }, [
    selectedVoice,
    selectedLanguage,
    thinkingLevel,
    adiEngine,
    loadLiveContextPayload,
    captureVideoFrame,
    flushOpenUserTurn,
    flushOpenAiTurn,
    stopAiAudio,
  ]);

  const startMedia = async () => {
    if (isTerminatedRef.current) return;
    const sessionId = ++mediaSessionIdRef.current;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: false,
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });

      if (isTerminatedRef.current || mediaSessionIdRef.current !== sessionId) {
        stream.getTracks().forEach((t) => {
          try {
            t.enabled = false;
            t.stop();
          } catch {}
        });
        return;
      }

      streamRef.current = stream;
      stream.getTracks().forEach((t) => {
        allTracksRef.current.add(t);
        if (t.kind === "audio") {
          t.enabled = isMicOnRef.current;
        }
      });

      const inputCtx = new (window.AudioContext || (window as any).webkitAudioContext)({
        sampleRate: 16000,
      });
      inputAudioCtxRef.current = inputCtx;
      if (inputCtx.state === "suspended") {
        await inputCtx.resume().catch(() => {});
      }
      if (isTerminatedRef.current || mediaSessionIdRef.current !== sessionId) {
        try { inputCtx.close(); } catch {}
        return;
      }

      const outputCtx = new (window.AudioContext || (window as any).webkitAudioContext)({
        sampleRate: 24000,
      });
      outputAudioCtxRef.current = outputCtx;
      if (outputCtx.state === "suspended") {
        await outputCtx.resume().catch(() => {});
      }
      if (isTerminatedRef.current || mediaSessionIdRef.current !== sessionId) {
        try { inputCtx.close(); } catch {}
        try { outputCtx.close(); } catch {}
        return;
      }
      ensureOutputMasteringChain(outputCtx);
      if (isTerminatedRef.current || mediaSessionIdRef.current !== sessionId) return;

      const source = inputCtx.createMediaStreamSource(stream);
      micSourceRef.current = source;

      const analyser = inputCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      analyserRef.current = analyser;

      const processor = inputCtx.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;

      const silentSink = inputCtx.createGain();
      silentSink.gain.value = 0;
      micSilentGainRef.current = silentSink;

      source.connect(processor);
      processor.connect(silentSink);
      silentSink.connect(inputCtx.destination);

      processor.onaudioprocess = (e) => {
        if (!isMicOnRef.current || isHoldRef.current || isTerminatedRef.current) return;
        const channelData = e.inputBuffer.getChannelData(0);

        let sumSquares = 0;
        for (let i = 0; i < channelData.length; i++) {
          sumSquares += channelData[i] * channelData[i];
        }
        const rms = Math.sqrt(sumSquares / channelData.length);

        const chunkBytes = channelData.length * 2;
        actualBytesSentRef.current += chunkBytes;

        const aiCurrentlyPlaying = activeSourcesRef.current.length > 0;
        const speechThreshold = aiCurrentlyPlaying ? 0.078 : 0.028;

        const isUserSpeakingNow = rms > speechThreshold;
        if (isUserSpeakingNow) {
          consecutiveSpeechFramesRef.current++;
          setAudioState("SPEECH_DETECTED");

          if (aiCurrentlyPlaying && consecutiveSpeechFramesRef.current >= 3) {
            stopAiAudio();
            isModelTurnCompleteRef.current = true;
            setAudioState("AUDIO_INTERRUPTED");
            if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
              wsRef.current.send(JSON.stringify({ interrupt: true }));
            }
            if (!isHoldRef.current) setStatus("user_speaking");
          } else if (!aiCurrentlyPlaying && !isHoldRef.current && statusRef.current !== "speaking") {
            setStatus("user_speaking");
          }
        } else {
          consecutiveSpeechFramesRef.current = Math.max(0, consecutiveSpeechFramesRef.current - 1);
          if (consecutiveSpeechFramesRef.current === 0) {
            setAudioState((prev) => (prev === "SPEECH_DETECTED" ? "SILENCE" : prev));
          }
          if (statusRef.current === "user_speaking" && !isHoldRef.current && consecutiveSpeechFramesRef.current === 0) {
            setStatus("listening");
          }
        }

        const base64 = pcmToBase64(channelData);
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ audio: base64 }));
        }
      };

      connectLiveAPI();
    } catch (err: any) {
      if (isTerminatedRef.current) return;
      console.warn("Camera/Mic Error:", err);
      setStatus("error");
      setErrorMessage(
        "Microphone permission is required for Live Call. Please allow permissions and try again."
      );
    }
  };

  const stopVideoTracks = useCallback(() => {
    setIsVideoStreamingActive(false);
    if (videoIntervalRef.current) {
      clearInterval(videoIntervalRef.current);
      videoIntervalRef.current = null;
    }
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      try {
        wsRef.current.send(JSON.stringify({ videoStopped: true }));
      } catch {}
    }
    if (videoRef.current) {
      try {
        videoRef.current.pause();
        videoRef.current.srcObject = null;
        videoRef.current.load();
      } catch {}
    }
    if (videoStreamRef.current) {
      videoStreamRef.current.getTracks().forEach((t) => {
        try {
          t.enabled = false;
          t.stop();
          allTracksRef.current.delete(t);
        } catch {}
      });
      videoStreamRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getVideoTracks().forEach((t) => {
        try {
          t.enabled = false;
          t.stop();
          allTracksRef.current.delete(t);
          streamRef.current?.removeTrack(t);
        } catch {}
      });
    }
    allTracksRef.current.forEach((t) => {
      if (t.kind === "video") {
        try {
          t.enabled = false;
          t.stop();
          allTracksRef.current.delete(t);
        } catch {}
      }
    });
  }, []);

  // Acquire real browser camera stream for full-area chat background + 1 FPS frames
  useEffect(() => {
    if (isTerminatedRef.current) return;
    let cancelled = false;
    let attachRetry1: ReturnType<typeof setTimeout> | null = null;
    let attachRetry2: ReturnType<typeof setTimeout> | null = null;

    if (!isVideoEnabled) {
      setCameraError(null);
      stopVideoTracks();
      return;
    }

    const startCameraStream = async () => {
      setCameraError(null);
      stopVideoTracks();

      let vStream: MediaStream | null = null;
      const candidateConstraints: MediaStreamConstraints[] = [
        { video: { facingMode, width: { ideal: 1280 }, height: { ideal: 720 } } },
        { video: { facingMode } },
        { video: true },
      ];

      let lastErr: any = null;
      for (const constraints of candidateConstraints) {
        try {
          vStream = await navigator.mediaDevices.getUserMedia(constraints);
          if (vStream) break;
        } catch (err: any) {
          lastErr = err;
        }
      }

      if (!vStream) {
        if (!cancelled && !isTerminatedRef.current) {
          console.warn("Could not start video track:", lastErr);
          setCameraError(
            lastErr?.name === "NotAllowedError"
              ? "Camera permission denied. Allow camera access in browser settings to use Video."
              : "Camera unavailable on this device or blocked by browser."
          );
          setIsVideoEnabled(false);
        }
        return;
      }

      if (cancelled || isTerminatedRef.current || !isVideoEnabledRef.current) {
        vStream.getTracks().forEach((t) => {
          try {
            t.enabled = false;
            t.stop();
          } catch {}
        });
        return;
      }

      videoStreamRef.current = vStream;
      vStream.getTracks().forEach((t) => {
        allTracksRef.current.add(t);
      });

      const attachAndPlay = () => {
        if (cancelled || !videoRef.current || !videoStreamRef.current) return;
        const vid = videoRef.current;
        if (vid.srcObject !== videoStreamRef.current) {
          vid.srcObject = videoStreamRef.current;
        }
        const onFrameReady = () => {
          captureVideoFrame();
        };
        vid.onloadedmetadata = onFrameReady;
        vid.onloadeddata = onFrameReady;
        vid.oncanplay = onFrameReady;
        vid.onplaying = onFrameReady;
        vid.play().then(onFrameReady).catch(() => {});
      };

      attachAndPlay();
      attachRetry1 = setTimeout(attachAndPlay, 100);
      attachRetry2 = setTimeout(attachAndPlay, 350);

      if (videoIntervalRef.current) clearInterval(videoIntervalRef.current);
      videoIntervalRef.current = setInterval(captureVideoFrame, 1000);
    };

    startCameraStream();

    return () => {
      cancelled = true;
      if (attachRetry1) clearTimeout(attachRetry1);
      if (attachRetry2) clearTimeout(attachRetry2);
      stopVideoTracks();
    };
  }, [isVideoEnabled, facingMode, captureVideoFrame, stopVideoTracks]);

  // Resume suspended AudioContexts on pointer interaction
  useEffect(() => {
    const resumeSuspendedAudio = () => {
      if (inputAudioCtxRef.current?.state === "suspended") {
        inputAudioCtxRef.current.resume().catch(() => {});
      }
      if (outputAudioCtxRef.current?.state === "suspended") {
        outputAudioCtxRef.current.resume().catch(() => {});
      }
    };
    window.addEventListener("pointerdown", resumeSuspendedAudio, { passive: true });
    window.addEventListener("touchstart", resumeSuspendedAudio, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", resumeSuspendedAudio);
      window.removeEventListener("touchstart", resumeSuspendedAudio);
    };
  }, []);

  const persistLiveSessionMemory = useCallback(() => {
    if (memorySavedOnCloseRef.current || !memoriesEnabledRef.current) return;
    const uid = getEffectiveUserId();
    const turns = transcriptTurnsRef.current;
    if (!uid || turns.length < 2) return;

    const currentSession = sessionsRef.current.find((s) => s.id === activeSessionIdRef.current);
    if (currentSession?.isTemporary) return;

    memorySavedOnCloseRef.current = true;
    const messagesForMemory: Message[] = turns.map((t, idx) => ({
      id: `live_${Date.now()}_${idx}`,
      role: t.role === "user" ? "user" : "assistant",
      content: t.text,
      timestamp: new Date(),
    }));

    import("../services/gemini")
      .then(({ updateUserMemory }) => updateUserMemory(uid, messagesForMemory, false))
      .catch(() => {});
  }, [getEffectiveUserId]);

  const stopAll = useCallback(() => {
    flushOpenUserTurn(true);
    flushOpenAiTurn(true);
    persistLiveSessionMemory();
    isTerminatedRef.current = true;
    mediaSessionIdRef.current++;
    stopAiAudio();
    stopVideoTracks();

    allTracksRef.current.forEach((track) => {
      try {
        track.enabled = false;
        track.stop();
      } catch {}
    });
    allTracksRef.current.clear();

    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
        processorRef.current.onaudioprocess = null;
      } catch {}
    }
    if (micSourceRef.current) {
      try { micSourceRef.current.disconnect(); } catch {}
    }
    if (micSilentGainRef.current) {
      try { micSilentGainRef.current.disconnect(); } catch {}
    }
    if (analyserRef.current) {
      try { analyserRef.current.disconnect(); } catch {}
    }
    if (masterGainRef.current) {
      try { masterGainRef.current.disconnect(); } catch {}
      masterGainRef.current = null;
    }
    if (clarityFilterRef.current) {
      try { clarityFilterRef.current.disconnect(); } catch {}
      clarityFilterRef.current = null;
    }
    if (compressorRef.current) {
      try { compressorRef.current.disconnect(); } catch {}
      compressorRef.current = null;
    }
    if (aiAnalyserRef.current) {
      try { aiAnalyserRef.current.disconnect(); } catch {}
      aiAnalyserRef.current = null;
    }
    if (inputAudioCtxRef.current) {
      try { inputAudioCtxRef.current.close(); } catch {}
      inputAudioCtxRef.current = null;
    }
    if (outputAudioCtxRef.current) {
      try { outputAudioCtxRef.current.close(); } catch {}
      outputAudioCtxRef.current = null;
    }
    if (wsRef.current) {
      const ws = wsRef.current;
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        ws.close(1000, "Call Ended");
      } catch {}
      wsRef.current = null;
    }
  }, [flushOpenAiTurn, flushOpenUserTurn, persistLiveSessionMemory, stopAiAudio, stopVideoTracks]);

  useEffect(() => {
    isTerminatedRef.current = false;
    startMedia();
    return () => {
      stopAll();
    };
  }, []);

  useEffect(() => {
    if (!isTerminatedRef.current && wsRef.current) {
      connectLiveAPI();
    }
  }, [selectedVoice, selectedLanguage, thinkingLevel]);

  const handleToggleMic = () => {
    const nextState = !isMicOn;
    setIsMicOn(nextState);
    playCallStateBeep(nextState, outputAudioCtxRef.current);
  };

  const handleToggleHold = () => {
    const nextHold = !isCallOnHold;
    setIsCallOnHold(nextHold);
    isHoldRef.current = nextHold;
    playCallStateBeep(!nextHold, outputAudioCtxRef.current);
    if (nextHold) {
      stopAiAudio();
    } else {
      if (inputAudioCtxRef.current?.state === "suspended") {
        inputAudioCtxRef.current.resume().catch(() => {});
      }
      if (outputAudioCtxRef.current?.state === "suspended") {
        outputAudioCtxRef.current.resume().catch(() => {});
      }
      if (statusRef.current === "speaking") {
        setStatus("listening");
      }
    }
  };

  const handleToggleCamera = () => {
    setIsVideoEnabled(!isVideoEnabled);
  };

  const handleFlipCamera = () => {
    setFacingMode((prev) => (prev === "user" ? "environment" : "user"));
  };

  const handleEndCall = () => {
    playCallEndSound();
    stopAll();
    onClose();
  };

  const getStatusText = () => {
    if (isCallOnHold) return "Call paused";
    if (isMicrophoneMuted) return "Mic muted";
    if (status === "connecting") return "Connecting...";
    if (status === "reconnecting") return "Reconnecting...";
    if (status === "error") return errorMessage || "Connection Error";
    if (isSearchingWeb) return "Searching the web...";
    if (isThinking) return "Thinking...";
    if (isSpeaking) return "Adi AI is speaking...";
    if (status === "user_speaking") return "Listening to you...";
    return "Listening...";
  };

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // REAL-AUDIO-REACTIVE GPU SWIRL & WAVEFORM ENGINE
  // Drives logo swirls & waveform directly from Web Audio AnalyserNodes
  // without React re-renders or random values.
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  useEffect(() => {
    let animId = 0;
    let lastTime = performance.now();
    let outerAngle = 0;
    let innerAngle = 0;
    let wavePhase = 0;
    let smoothedEnergy = 0;
    let smoothedMasterAmp = 3.0;
    const numLines = 12;
    const smoothedAmps = new Float32Array(numLines).fill(2.5);
    const micData = new Uint8Array(64);
    const aiData = new Uint8Array(64);

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

    const ribbonColors = [
      "rgba(30, 58, 138, 0.48)",
      "rgba(37, 99, 235, 0.56)",
      "rgba(59, 130, 246, 0.64)",
      "rgba(99, 102, 241, 0.70)",
      "rgba(147, 51, 234, 0.76)",
      "rgba(217, 70, 239, 0.84)",
      "rgba(236, 72, 153, 0.86)",
      "rgba(244, 63, 94, 0.78)",
      "rgba(254, 240, 138, 0.72)",
      "rgba(236, 72, 153, 0.64)",
      "rgba(147, 51, 234, 0.56)",
      "rgba(37, 99, 235, 0.48)",
    ];

    const render = (now: number) => {
      animId = requestAnimationFrame(render);
      const dt = Math.min((now - lastTime) / 1000, 0.08);
      lastTime = now;

      const curStatus = statusRef.current;
      const curHold = isHoldRef.current;
      const curMic = isMicOnRef.current;

      // Sample real Web Audio frequency energy [0..1]
      let rawAiEnergy = 0;
      let rawMicEnergy = 0;
      if (aiAnalyserRef.current && !curHold) {
        aiAnalyserRef.current.getByteFrequencyData(aiData);
        let sum = 0;
        for (let j = 0; j < 48; j++) sum += aiData[j];
        rawAiEnergy = Math.min(1, (sum / (48 * 140)));
      }
      if (analyserRef.current && curMic && !curHold) {
        analyserRef.current.getByteFrequencyData(micData);
        let sum = 0;
        for (let j = 0; j < 48; j++) sum += micData[j];
        rawMicEnergy = Math.min(1, (sum / (48 * 135)));
      }

      const targetEnergy = curHold
        ? 0
        : Math.max(rawAiEnergy * 1.15, curMic ? rawMicEnergy : 0);

      smoothedEnergy = smoothedEnergy * 0.84 + Math.min(1, targetEnergy) * 0.16;

      // Speed & scale depend deterministically on real audio + session state
      let spinRateDegPerSec = 16;
      if (curHold) spinRateDegPerSec = 0;
      else if (curStatus === "thinking") spinRateDegPerSec = 78;
      else if (curStatus === "speaking") spinRateDegPerSec = 36 + smoothedEnergy * 64;
      else if (curStatus === "user_speaking") spinRateDegPerSec = 28 + smoothedEnergy * 48;
      else if (curMic) spinRateDegPerSec = 16 + smoothedEnergy * 24;
      else spinRateDegPerSec = 8;

      if (!prefersReducedMotion) {
        outerAngle = (outerAngle + spinRateDegPerSec * dt) % 360;
        innerAngle = (innerAngle - spinRateDegPerSec * 1.35 * dt + 360) % 360;
        wavePhase += dt * (curHold ? 0 : 2.1 + smoothedEnergy * 1.8);
      }

      const outerScale = 1 + smoothedEnergy * 0.14;
      const logoScale = curHold
        ? 0.96
        : 1 + smoothedEnergy * 0.1 + (curStatus === "thinking" && !prefersReducedMotion ? Math.sin(wavePhase * 2) * 0.025 : 0);
      const auraScale = 0.95 + smoothedEnergy * 0.34;
      const auraOpacity = curHold ? 0.18 : 0.42 + smoothedEnergy * 0.52;

      if (swirlOuterRef.current) {
        swirlOuterRef.current.style.transform = `rotate(${outerAngle.toFixed(2)}deg) scale(${outerScale.toFixed(3)}) translateZ(0)`;
        swirlOuterRef.current.style.opacity = curHold ? "0.3" : (0.68 + smoothedEnergy * 0.32).toFixed(3);
      }
      if (swirlInnerRef.current) {
        swirlInnerRef.current.style.transform = `rotate(${innerAngle.toFixed(2)}deg) scale(${(1 + smoothedEnergy * 0.09).toFixed(3)}) translateZ(0)`;
        swirlInnerRef.current.style.opacity = curHold ? "0.25" : (0.55 + smoothedEnergy * 0.4).toFixed(3);
      }
      if (swirlAuraRef.current) {
        swirlAuraRef.current.style.transform = `scale(${auraScale.toFixed(3)}) translateZ(0)`;
        swirlAuraRef.current.style.opacity = auraOpacity.toFixed(3);
      }
      if (swirlPulseRingRef.current) {
        const ringScale = 1 + smoothedEnergy * 0.28;
        swirlPulseRingRef.current.style.transform = `scale(${ringScale.toFixed(3)}) translateZ(0)`;
        swirlPulseRingRef.current.style.opacity = curHold ? "0.1" : (0.22 + smoothedEnergy * 0.62).toFixed(3);
      }
      if (logoScaleRef.current) {
        logoScaleRef.current.style.transform = `scale(${logoScale.toFixed(3)}) translateZ(0)`;
      }

      // Draw crisp audio-reactive ribbon waveform if mounted
      const canvas = waveCanvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext("2d", { alpha: true });
        if (ctx) {
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          const rect = canvas.getBoundingClientRect();
          const targetW = Math.round((rect.width || 320) * dpr);
          const targetH = Math.round((rect.height || 52) * dpr);
          if (targetW > 0 && targetH > 0 && (canvas.width !== targetW || canvas.height !== targetH)) {
            canvas.width = targetW;
            canvas.height = targetH;
          }
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          const w = canvas.width / dpr;
          const h = canvas.height / dpr;
          ctx.clearRect(0, 0, w, h);

          const midY = h / 2;
          let targetAmp = 2.6;
          if (curHold || !curMic) targetAmp = 0.8;
          else if (curStatus === "speaking" || curStatus === "user_speaking") {
            targetAmp = 4.5 + smoothedEnergy * 21;
          } else if (curStatus === "thinking") {
            targetAmp = 4.2 + Math.sin(wavePhase * 2.2) * 2.2;
          } else {
            targetAmp = 2.6 + smoothedEnergy * 16;
          }
          smoothedMasterAmp = smoothedMasterAmp * 0.86 + targetAmp * 0.14;

          const startX = w * 0.06;
          const endX = w * 0.94;
          const spanW = Math.max(1, endX - startX);

          for (let i = 0; i < numLines; i++) {
            const normIndex = (i - numLines / 2) / (numLines / 2);
            const lineOffset = normIndex * 7;
            const freq = 0.013 + Math.abs(normIndex) * 0.003;
            const linePhase = wavePhase * (i % 2 === 0 ? 1 : -0.85) + i * 0.35;
            smoothedAmps[i] = smoothedAmps[i] * 0.86 + smoothedMasterAmp * 0.14;
            const currentAmp = smoothedAmps[i] * (1 - Math.abs(normIndex) * 0.32);

            ctx.beginPath();
            ctx.lineWidth = i === 5 || i === 6 ? 1.9 : 1.15;
            ctx.strokeStyle = ribbonColors[i] || "rgba(236, 72, 153, 0.65)";

            for (let x = startX; x <= endX; x += 4) {
              const progress = (x - startX) / spanW;
              const envelope = Math.sin(progress * Math.PI);
              const y =
                midY +
                lineOffset * envelope +
                envelope *
                  (Math.sin((x - startX) * freq + linePhase) * currentAmp +
                    Math.sin((x - startX) * (freq * 1.65) - linePhase * 0.7) * (currentAmp * 0.35));
              if (x === startX) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.stroke();
          }
        }
      }
    };

    animId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(animId);
  }, []);

  const filteredLanguages = useMemo(() => {
    const list = [AUTO_LANGUAGE, ...ALL_LANGUAGES];
    if (!languageSearch.trim()) return list;
    const q = languageSearch.toLowerCase().trim();
    return list.filter(
      (l) =>
        l.name.toLowerCase().includes(q) ||
        l.native.toLowerCase().includes(q) ||
        l.id.toLowerCase().includes(q)
    );
  }, [languageSearch]);

  const onVideoText = isVideoEnabled;
  const controlGlassClass = onVideoText
    ? "bg-black/45 hover:bg-black/60 text-white border-white/25 backdrop-blur-md"
    : isDarkMode
      ? "bg-slate-900/75 hover:bg-slate-800/90 text-slate-100 border-white/15 backdrop-blur-md"
      : "bg-white/85 hover:bg-white text-slate-800 border-slate-200/90 backdrop-blur-md shadow-[0_6px_22px_rgba(15,23,42,0.08)]";

  const labelTextClass = onVideoText
    ? "text-white/95 drop-shadow-sm"
    : isDarkMode
      ? "text-slate-300"
      : "text-slate-700";

  return (
    <motion.div
      data-live-call-active={isLiveCallActive ? "true" : "false"}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.25, ease: "easeOut" }}
      className="relative z-10 flex-1 flex flex-col w-full h-full min-h-0 min-w-0 overflow-hidden select-none"
    >
      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          FULL-AREA OPAQUE LIVE CAMERA BACKGROUND (When Video is enabled)
          Fully opaque video feed with zero darkening overlay over the stream.
          ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      {isVideoEnabled && (
        <div className="absolute inset-0 z-[1] bg-black opacity-100 overflow-hidden">
          <video
            ref={(el) => {
              videoRef.current = el;
              if (el && videoStreamRef.current && el.srcObject !== videoStreamRef.current) {
                el.srcObject = videoStreamRef.current;
                el.play().then(() => captureVideoFrame()).catch(() => {});
              }
            }}
            autoPlay
            muted
            playsInline
            className={`w-full h-full object-cover opacity-100 bg-black ${facingMode === "user" ? "scale-x-[-1]" : ""}`}
          />
        </div>
      )}

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          TOP SUB-CONTROLS BAR (Starts below existing z-30 App Header)
          Live Status Chip + Camera Status/Flip (on Video) + Live Settings Trigger
          ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      <div className="relative z-20 pt-16 px-4 flex flex-col items-center shrink-0">
        <div
          className={`w-full max-w-2xl flex flex-wrap items-center gap-2 py-1.5 ${
            showLiveConversations || isVideoEnabled ? "justify-between" : "justify-end"
          }`}
        >
          {/* Live Status Chip when conversations or video are active */}
          {(showLiveConversations || isVideoEnabled) && (
            <div
              className={`inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold border ${
                onVideoText
                  ? "bg-black/60 border-white/25 text-white backdrop-blur-md"
                  : isDarkMode
                    ? "bg-slate-900/70 border-white/10 text-slate-200 backdrop-blur-md"
                    : "bg-white/80 border-black/10 text-slate-700 backdrop-blur-md shadow-sm"
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  isCallOnHold
                    ? "bg-amber-400"
                    : isMicrophoneMuted
                      ? "bg-red-500"
                      : isSpeaking
                        ? "bg-pink-500 animate-pulse"
                        : isThinking
                          ? "bg-purple-500 animate-pulse"
                          : "bg-emerald-500 animate-pulse"
                }`}
              />
              <span>{getStatusText()}</span>
            </div>
          )}

          <div className="flex items-center gap-2 ml-auto">
            {/* Live Camera Indicator + Flip Camera Control */}
            {isVideoEnabled && (
              <>
                <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-black/60 backdrop-blur-md border border-white/20">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      isVideoStreamingActive ? "bg-emerald-400 animate-pulse" : "bg-amber-400 animate-pulse"
                    }`}
                  />
                  <span className="text-[11px] font-semibold text-white tracking-wide whitespace-nowrap">
                    {isVideoStreamingActive ? "AI Seeing" : "Starting Camera"}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleFlipCamera}
                  className="w-8 h-8 rounded-full bg-black/60 hover:bg-black/80 border border-white/25 backdrop-blur-md flex items-center justify-center text-white active:scale-95 transition-all cursor-pointer"
                  title="Flip camera"
                  aria-label="Flip camera"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
              </>
            )}

            {/* Call Settings Trigger */}
            <button
              type="button"
              onClick={() => {
                setActiveSettingsTab("menu");
                setShowSettingsMenu(true);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition-all cursor-pointer whitespace-nowrap ${
                onVideoText
                  ? "bg-black/60 hover:bg-black/80 border-white/25 text-white backdrop-blur-md"
                  : isDarkMode
                    ? "bg-slate-900/70 hover:bg-slate-800 border-white/10 text-slate-200 backdrop-blur-md"
                    : "bg-white/80 hover:bg-white border-black/10 text-slate-700 backdrop-blur-md shadow-sm"
              }`}
              title="Live Call settings"
              aria-label="Live Call settings"
            >
              <Sliders className="w-3.5 h-3.5" />
              <span className="hidden xs:inline sm:inline">Voice &amp; Language</span>
            </button>
          </div>
        </div>

        {/* Camera Permission / Device Error Banner */}
        {cameraError && (
          <div className="mt-1.5 px-3.5 py-2 rounded-2xl bg-red-500/90 text-white text-xs font-medium flex items-center gap-2 shadow-lg max-w-md backdrop-blur-md">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="flex-1">{cameraError}</span>
            <button
              type="button"
              onClick={() => setCameraError(null)}
              className="p-0.5 rounded-full hover:bg-white/20 cursor-pointer"
              aria-label="Dismiss camera error"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          MIDDLE STAGE:
          - Conversations Hidden (Default): Prominent centered logo.svg + swirls (hidden when Video is active)
          - Conversations Shown (Toggled via center logo.svg button): Smooth live chat feed
          ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      <AnimatePresence mode="wait" initial={false}>
        {showLiveConversations ? (
          <motion.div
            key="live-chat-stage"
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
            className="relative z-10 flex-1 flex flex-col min-h-0 min-w-0 w-full overflow-hidden"
          >
            {/* Compact Fixed Live Animated Logo Strip (hidden during active Video mode) */}
            {!isVideoEnabled && (
              <motion.div
                initial={{ opacity: 0, scale: 0.92, y: -8 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
                className="shrink-0 flex flex-col items-center justify-center py-1.5 px-4"
              >
                <div className="relative flex items-center justify-center w-20 h-20 sm:w-24 sm:h-24 shrink-0">
                  {/* Reactive Aura */}
                  <div
                    ref={swirlAuraRef}
                    className="absolute -inset-4 rounded-full pointer-events-none blur-2xl"
                    style={{
                      background:
                        "radial-gradient(circle, rgba(30, 58, 138, 0.35) 0%, rgba(59, 130, 246, 0.32) 28%, rgba(147, 51, 234, 0.30) 52%, rgba(236, 72, 153, 0.32) 72%, rgba(254, 240, 138, 0.22) 86%, transparent 96%)",
                      willChange: "transform, opacity",
                    }}
                  />
                  {/* Outer Swirl Ring */}
                  <div
                    ref={swirlOuterRef}
                    className="absolute inset-0 rounded-full pointer-events-none"
                    style={{
                      background:
                        "conic-gradient(from 0deg, #1e3a8a, #3b82f6, #9333ea, #ec4899, #fef08a, transparent 78%)",
                      WebkitMask: "radial-gradient(farthest-side, transparent calc(100% - 3px), #000 calc(100% - 2px))",
                      mask: "radial-gradient(farthest-side, transparent calc(100% - 3px), #000 calc(100% - 2px))",
                      willChange: "transform, opacity",
                    }}
                  />
                  {/* Inner Counter Swirl */}
                  <div
                    ref={swirlInnerRef}
                    className="absolute inset-1.5 rounded-full pointer-events-none"
                    style={{
                      background:
                        "conic-gradient(from 180deg, transparent 22%, #3b82f6, #9333ea, #ec4899, #fef08a)",
                      WebkitMask: "radial-gradient(farthest-side, transparent calc(100% - 2.5px), #000 calc(100% - 1.5px))",
                      mask: "radial-gradient(farthest-side, transparent calc(100% - 2.5px), #000 calc(100% - 1.5px))",
                      willChange: "transform, opacity",
                    }}
                  />
                  {/* Pulse Ring */}
                  <div
                    ref={swirlPulseRingRef}
                    className="absolute -inset-1 rounded-full border border-pink-400/50 pointer-events-none"
                    style={{ willChange: "transform, opacity" }}
                  />
                  {/* Original /logo.svg */}
                  <div
                    ref={logoScaleRef}
                    className={`relative w-14 h-14 sm:w-16 sm:h-16 rounded-full flex items-center justify-center p-2 ${
                      isDarkMode
                        ? "bg-slate-950/75 backdrop-blur-md border border-white/10"
                        : "bg-white/85 backdrop-blur-md border border-white shadow-md"
                    }`}
                    style={{ willChange: "transform" }}
                  >
                    <img
                      src="/logo.svg"
                      alt="Adi AI"
                      loading="eager"
                      decoding="sync"
                      className="w-full h-full object-contain pointer-events-none"
                    />
                  </div>
                </div>

                <div className="mt-1 flex items-center gap-2 text-center">
                  <span
                    className={`text-xs font-semibold tracking-wide ${
                      isDarkMode ? "text-slate-300" : "text-slate-600"
                    }`}
                  >
                    {getStatusText()}
                  </span>
                  {status === "error" && (
                    <button
                      type="button"
                      onClick={() => connectLiveAPI()}
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-blue-600 text-white text-[11px] font-semibold hover:bg-blue-700 cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Retry
                    </button>
                  )}
                </div>
              </motion.div>
            )}

            {/* Live Scrollable Chat Conversation Feed with Smooth Entry Animation */}
            <motion.div
              ref={chatStageContainerRef}
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, delay: 0.03, ease: [0.22, 1, 0.36, 1] }}
              className={`flex-1 min-h-0 min-w-0 flex flex-col relative overflow-hidden ${
                onVideoText ? "mx-2 sm:mx-4 rounded-3xl bg-black/55 backdrop-blur-md border border-white/15" : ""
              }`}
            >
              {hasConversationMessages ? (
                children
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center px-6 text-center">
                  <p
                    className={`text-sm font-medium ${
                      onVideoText ? "text-white/90" : isDarkMode ? "text-slate-300" : "text-slate-600"
                    }`}
                  >
                    Live conversation is active. Start speaking and messages will appear here.
                  </p>
                </div>
              )}
            </motion.div>
          </motion.div>
        ) : (
          <motion.div
            key="live-orb-stage"
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: -10 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            className="relative z-10 flex-1 flex flex-col items-center justify-center px-6 py-2 text-center min-h-0 overflow-y-auto overflow-x-hidden"
          >
            {!isVideoEnabled && (
              <>
                {/* Prominent Centered Logo + Multi-Layer Audio-Reactive Swirls */}
                <div className="relative flex items-center justify-center w-48 h-48 sm:w-64 sm:h-64 shrink-0">
                  {/* Ambient Gradient Aura */}
                  <div
                    ref={swirlAuraRef}
                    className="absolute -inset-8 rounded-full pointer-events-none blur-3xl"
                    style={{
                      background:
                        "radial-gradient(circle, rgba(30, 58, 138, 0.34) 0%, rgba(59, 130, 246, 0.30) 28%, rgba(147, 51, 234, 0.28) 50%, rgba(236, 72, 153, 0.30) 70%, rgba(254, 240, 138, 0.24) 84%, transparent 95%)",
                      willChange: "transform, opacity",
                    }}
                  />

                  {/* Outer Swirl Gradient Crescent */}
                  <div
                    ref={swirlOuterRef}
                    className="absolute inset-2 rounded-full pointer-events-none"
                    style={{
                      background:
                        "conic-gradient(from 0deg, #1e3a8a 0deg, #2563eb 65deg, #9333ea 145deg, #ec4899 215deg, #fef08a 265deg, transparent 310deg)",
                      WebkitMask: "radial-gradient(farthest-side, transparent calc(100% - 5px), #000 calc(100% - 3px))",
                      mask: "radial-gradient(farthest-side, transparent calc(100% - 5px), #000 calc(100% - 3px))",
                      willChange: "transform, opacity",
                    }}
                  />

                  {/* Inner Counter-Rotating Swirl Ribbon */}
                  <div
                    ref={swirlInnerRef}
                    className="absolute inset-6 rounded-full pointer-events-none"
                    style={{
                      background:
                        "conic-gradient(from 180deg, transparent 50deg, #2563eb 110deg, #9333ea 185deg, #ec4899 255deg, #fef08a 315deg, transparent 360deg)",
                      WebkitMask: "radial-gradient(farthest-side, transparent calc(100% - 4px), #000 calc(100% - 2px))",
                      mask: "radial-gradient(farthest-side, transparent calc(100% - 4px), #000 calc(100% - 2px))",
                      willChange: "transform, opacity",
                    }}
                  />

                  {/* Real Audio Pulse Ring */}
                  <div
                    ref={swirlPulseRingRef}
                    className="absolute inset-0 rounded-full border border-purple-400/35 pointer-events-none"
                    style={{ willChange: "transform, opacity" }}
                  />

                  {/* Original /logo.svg */}
                  <div
                    ref={logoScaleRef}
                    className={`relative w-32 h-32 sm:w-40 sm:h-40 rounded-full flex items-center justify-center p-4 ${
                      isDarkMode
                        ? "bg-slate-950/60 backdrop-blur-md border border-white/10 shadow-[0_12px_40px_rgba(37,99,235,0.22)]"
                        : "bg-white/75 backdrop-blur-md border border-white/90 shadow-[0_12px_40px_rgba(59,130,246,0.16)]"
                    }`}
                    style={{ willChange: "transform" }}
                  >
                    <img
                      src="/logo.svg"
                      alt="Adi AI"
                      loading="eager"
                      decoding="sync"
                      className="w-full h-full object-contain pointer-events-none drop-shadow-md"
                    />
                  </div>
                </div>

                {/* Live Brand & Real-Time Status */}
                <h2
                  className="mt-3 sm:mt-4 text-2xl sm:text-3xl font-extrabold tracking-tight bg-clip-text text-transparent"
                  style={{
                    backgroundImage:
                      "linear-gradient(90deg, #1e3a8a 0%, #2563eb 28%, #9333ea 58%, #ec4899 88%, #f59e0b 100%)",
                  }}
                >
                  Adi Live
                </h2>

                <p
                  className={`mt-1 text-sm sm:text-base font-medium tracking-wide ${
                    isDarkMode ? "text-slate-300" : "text-slate-600"
                  }`}
                >
                  {getStatusText()}
                </p>

                {/* Subtle Audio-Reactive Ribbon Waveform */}
                <div className="w-full flex items-center justify-center mt-3 sm:mt-4 pointer-events-none shrink-0">
                  <canvas
                    ref={waveCanvasRef}
                    width={320}
                    height={48}
                    className="w-full max-w-[300px] h-11"
                  />
                </div>
              </>
            )}

            {status === "error" && (
              <button
                type="button"
                onClick={() => startMedia()}
                className="mt-3 inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-md transition-all cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Reconnect Live Call
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          BOTTOM-MIDDLE CONTROLS WITH CENTERED /logo.svg MEDALLION
          Video | Hold | [logo.svg] | Mic | End Call
          ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      <div className="relative z-20 shrink-0 w-full px-3 sm:px-4 pt-2 pb-5 sm:pb-6 flex items-center justify-center">
        <div className="flex items-start justify-center gap-3 sm:gap-7">
          {/* 1. VIDEO (Camera Toggle) */}
          <div className="flex flex-col items-center gap-1.5">
            <button
              type="button"
              onClick={handleToggleCamera}
              className={`w-[50px] h-[50px] sm:w-14 sm:h-14 rounded-full border flex items-center justify-center active:scale-95 transition-all cursor-pointer ${
                isVideoEnabled
                  ? "bg-pink-500 border-pink-400 text-white shadow-[0_6px_22px_rgba(236,72,153,0.45)]"
                  : controlGlassClass
              }`}
              title={isVideoEnabled ? "Turn off camera" : "Turn on camera"}
              aria-label={isVideoEnabled ? "Turn off camera" : "Turn on camera"}
              aria-pressed={isVideoEnabled}
            >
              {isVideoEnabled ? <VideoOff className="w-5 h-5 sm:w-6 sm:h-6" /> : <Video className="w-5 h-5 sm:w-6 sm:h-6" />}
            </button>
            <span className={`text-xs font-medium ${labelTextClass}`}>Video</span>
          </div>

          {/* 2. HOLD (Pause / Resume without terminating session) */}
          <div className="flex flex-col items-center gap-1.5">
            <button
              type="button"
              onClick={handleToggleHold}
              className={`w-[50px] h-[50px] sm:w-14 sm:h-14 rounded-full border flex items-center justify-center active:scale-95 transition-all cursor-pointer ${
                isCallOnHold
                  ? "bg-amber-500 border-amber-400 text-white shadow-[0_6px_22px_rgba(245,158,11,0.45)]"
                  : controlGlassClass
              }`}
              title={isCallOnHold ? "Resume call" : "Hold call"}
              aria-label={isCallOnHold ? "Resume call" : "Hold call"}
              aria-pressed={isCallOnHold}
            >
              {isCallOnHold ? <Play className="w-5 h-5 sm:w-6 sm:h-6 fill-current ml-0.5" /> : <Pause className="w-5 h-5 sm:w-6 sm:h-6" />}
            </button>
            <span className={`text-xs font-medium ${labelTextClass}`}>
              {isCallOnHold ? "Resume" : "Hold"}
            </span>
          </div>

          {/* CENTER MEDALLION BUTTON: /logo.svg in the middle of Video, Hold, Mic, End Call — toggles live chat conversations */}
          <div className="flex flex-col items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowLiveConversations((prev) => !prev)}
              aria-pressed={showLiveConversations}
              aria-label={showLiveConversations ? "Hide conversations" : "Show conversations"}
              title={showLiveConversations ? "Hide conversations" : "Show conversations"}
              className={`relative w-[50px] h-[50px] sm:w-14 sm:h-14 rounded-full border flex items-center justify-center p-1.5 active:scale-95 transition-all duration-300 cursor-pointer ${
                isSpeaking || isThinking
                  ? "scale-105"
                  : isCallOnHold
                    ? "opacity-65"
                    : "scale-100"
              } ${
                showLiveConversations
                  ? "ring-2 ring-blue-500/80 shadow-[0_6px_24px_rgba(59,130,246,0.45)]"
                  : ""
              } ${
                onVideoText
                  ? "bg-black/60 hover:bg-black/75 border-white/30 backdrop-blur-md shadow-[0_6px_22px_rgba(59,130,246,0.34)]"
                  : isDarkMode
                    ? "bg-slate-900/90 hover:bg-slate-800 border-white/15 backdrop-blur-md shadow-[0_6px_22px_rgba(59,130,246,0.28)]"
                    : "bg-white/95 hover:bg-white border-slate-200/95 backdrop-blur-md shadow-[0_6px_22px_rgba(59,130,246,0.2)]"
              }`}
            >
              <span
                className={`absolute -inset-[2px] rounded-full pointer-events-none ${
                  isCallOnHold ? "opacity-30" : isThinking || isSpeaking ? "animate-[spin_2.2s_linear_infinite] opacity-90" : "animate-[spin_7s_linear_infinite] opacity-70"
                }`}
                style={{
                  background: "conic-gradient(from 0deg, #2563eb, #9333ea, #ec4899, #fef08a, transparent 70%)",
                  WebkitMask: "radial-gradient(farthest-side, transparent calc(100% - 2.5px), #000 calc(100% - 1.5px))",
                  mask: "radial-gradient(farthest-side, transparent calc(100% - 2.5px), #000 calc(100% - 1.5px))",
                }}
              />
              <img
                src="/logo.svg"
                alt="Adi AI"
                loading="eager"
                decoding="sync"
                className="relative z-10 w-full h-full object-contain pointer-events-none select-none"
              />
            </button>
            <span className={`text-[11px] font-semibold tracking-tight ${labelTextClass}`}>
              {showLiveConversations ? "Hide Chat" : "Adi"}
            </span>
          </div>

          {/* 3. MICROPHONE (Mute / Unmute independent of Hold) */}
          <div className="flex flex-col items-center gap-1.5">
            <button
              type="button"
              onClick={handleToggleMic}
              className={`w-[50px] h-[50px] sm:w-14 sm:h-14 rounded-full border flex items-center justify-center active:scale-95 transition-all cursor-pointer ${
                isMicrophoneMuted
                  ? "bg-red-500 border-red-400 text-white shadow-[0_6px_22px_rgba(239,68,68,0.4)]"
                  : controlGlassClass
              }`}
              title={isMicrophoneMuted ? "Unmute microphone" : "Mute microphone"}
              aria-label={isMicrophoneMuted ? "Unmute microphone" : "Mute microphone"}
              aria-pressed={isMicrophoneMuted}
            >
              {isMicrophoneMuted ? <MicOff className="w-5 h-5 sm:w-6 sm:h-6" /> : <Mic className="w-5 h-5 sm:w-6 sm:h-6" />}
            </button>
            <span className={`text-xs font-medium ${labelTextClass}`}>
              {isMicrophoneMuted ? "Muted" : "Mic"}
            </span>
          </div>

          {/* 4. END CALL (Coral-Red, exits Live Call and restores normal chat + InputArea) */}
          <div className="flex flex-col items-center gap-1.5">
            <button
              type="button"
              onClick={handleEndCall}
              className="w-[50px] h-[50px] sm:w-14 sm:h-14 rounded-full flex items-center justify-center text-white active:scale-95 transition-all shadow-[0_8px_24px_rgba(239,68,68,0.45)] hover:shadow-[0_10px_28px_rgba(239,68,68,0.6)] cursor-pointer"
              style={{
                background: "linear-gradient(135deg, #ff3b5c 0%, #ef4444 60%, #dc2626 100%)",
              }}
              title="End Call"
              aria-label="End Call"
            >
              <PhoneOff className="w-5 h-5 sm:w-6 sm:h-6" />
            </button>
            <span className={`text-xs font-medium ${labelTextClass}`}>End Call</span>
          </div>
        </div>
      </div>

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          LIVE CALL SETTINGS SHEET (Language, Thinking Levels, Voices, Memories)
          ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      <AnimatePresence>
        {showSettingsMenu && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[120] bg-slate-900/45 backdrop-blur-sm flex items-end sm:items-center justify-center p-3"
            onClick={() => setShowSettingsMenu(false)}
          >
            <motion.div
              initial={{ y: 80, scale: 0.95 }}
              animate={{ y: 0, scale: 1 }}
              exit={{ y: 80, scale: 0.95 }}
              transition={{ type: "spring", damping: 25, stiffness: 350 }}
              onClick={(e) => e.stopPropagation()}
              className={`w-full max-w-sm rounded-3xl border p-5 shadow-2xl flex flex-col gap-4 max-h-[85vh] overflow-y-auto ${
                isDarkMode
                  ? "bg-slate-900 border-white/15 text-slate-100"
                  : "bg-white border-slate-200 text-slate-800"
              }`}
            >
              <div className="flex items-center justify-between border-b border-current/10 pb-3">
                <div className="flex items-center gap-2">
                  <Sliders className="w-4 h-4 text-blue-500" />
                  <h3 className="text-base font-bold">
                    {activeSettingsTab === "menu" && "Adi Live Settings"}
                    {activeSettingsTab === "language" && "Select Spoken Language"}
                    {activeSettingsTab === "thinking" && "Thinking Levels"}
                    {activeSettingsTab === "voices" && "Adi AI Voices"}
                  </h3>
                </div>
                <div className="flex items-center gap-1.5">
                  {activeSettingsTab !== "menu" && (
                    <button
                      type="button"
                      onClick={() => setActiveSettingsTab("menu")}
                      className="px-2.5 py-1 text-xs font-medium text-blue-500 bg-blue-500/10 rounded-lg cursor-pointer"
                    >
                      Back
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowSettingsMenu(false)}
                    className={`w-8 h-8 rounded-full flex items-center justify-center cursor-pointer ${
                      isDarkMode ? "bg-white/10 hover:bg-white/20 text-slate-300" : "bg-slate-100 hover:bg-slate-200 text-slate-600"
                    }`}
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {activeSettingsTab === "menu" && (
                <div className="flex flex-col gap-2.5">
                  <button
                    type="button"
                    onClick={() => setActiveSettingsTab("language")}
                    className={`w-full p-3.5 rounded-2xl border flex items-center justify-between transition-colors text-left cursor-pointer ${
                      isDarkMode ? "bg-white/5 hover:bg-white/10 border-white/10" : "bg-slate-50 hover:bg-slate-100 border-slate-200/70"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-blue-500/15 flex items-center justify-center text-blue-500">
                        <Globe className="w-5 h-5" />
                      </div>
                      <div>
                        <p className="text-sm font-semibold">1. Language</p>
                        <p className="text-xs opacity-70">
                          {selectedLanguage === "Auto Detect" ? "Auto Detect Language" : selectedLanguage}
                        </p>
                      </div>
                    </div>
                    <span className="text-xs font-medium text-blue-500 bg-blue-500/10 px-2 py-1 rounded-md">
                      Change
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveSettingsTab("thinking")}
                    className={`w-full p-3.5 rounded-2xl border flex items-center justify-between transition-colors text-left cursor-pointer ${
                      isDarkMode ? "bg-white/5 hover:bg-white/10 border-white/10" : "bg-slate-50 hover:bg-slate-100 border-slate-200/70"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-purple-500/15 flex items-center justify-center text-purple-500">
                        <Brain className="w-5 h-5" />
                      </div>
                      <div>
                        <p className="text-sm font-semibold">2. Thinking Levels</p>
                        <p className="text-xs opacity-70">
                          {adiEngine !== "gemini"
                            ? thinkingLevel === "standard"
                              ? "Fast (Astra Live)"
                              : "High (Astra Live Deep)"
                            : thinkingLevel === "standard"
                              ? "Fast (Gemini 4.2 Live)"
                              : "High (Gemini 4.2 Live Extended Deep)"}
                        </p>
                      </div>
                    </div>
                    <span className="text-xs font-medium text-purple-500 bg-purple-500/10 px-2 py-1 rounded-md">
                      Change
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveSettingsTab("voices")}
                    className={`w-full p-3.5 rounded-2xl border flex items-center justify-between transition-colors text-left cursor-pointer ${
                      isDarkMode ? "bg-white/5 hover:bg-white/10 border-white/10" : "bg-slate-50 hover:bg-slate-100 border-slate-200/70"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-pink-500/15 flex items-center justify-center text-pink-500">
                        <Volume2 className="w-5 h-5" />
                      </div>
                      <div>
                        <p className="text-sm font-semibold">3. Voices</p>
                        <p className="text-xs opacity-70">Voice: {selectedVoice}</p>
                      </div>
                    </div>
                    <span className="text-xs font-medium text-pink-500 bg-pink-500/10 px-2 py-1 rounded-md">
                      Change
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const next = !memoriesEnabled;
                      setMemoriesEnabled(next);
                      memoriesEnabledRef.current = next;
                      try {
                        localStorage.setItem("adi_reference_memories", String(next));
                      } catch {}
                      if (!isTerminatedRef.current && wsRef.current) {
                        connectLiveAPI();
                      }
                    }}
                    className={`w-full p-3.5 rounded-2xl border flex items-center justify-between transition-colors text-left cursor-pointer ${
                      isDarkMode ? "bg-white/5 hover:bg-white/10 border-white/10" : "bg-slate-50 hover:bg-slate-100 border-slate-200/70"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-emerald-500/15 flex items-center justify-center text-emerald-500">
                        <Sparkles className="w-5 h-5" />
                      </div>
                      <div>
                        <p className="text-sm font-semibold">4. Memories</p>
                        <p className="text-xs opacity-70">
                          {memoriesEnabled ? "Using & saving personal memories" : "Memories disabled in Live Call"}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`text-xs font-semibold px-2.5 py-1 rounded-md ${
                        memoriesEnabled ? "bg-emerald-500/20 text-emerald-500" : "bg-slate-500/20 opacity-70"
                      }`}
                    >
                      {memoriesEnabled ? "On" : "Off"}
                    </span>
                  </button>
                </div>
              )}

              {activeSettingsTab === "language" && (
                <div className="flex flex-col gap-3">
                  <div className="relative">
                    <Search className="w-4 h-4 absolute left-3 top-2.5 opacity-50" />
                    <input
                      type="text"
                      value={languageSearch}
                      onChange={(e) => setLanguageSearch(e.target.value)}
                      placeholder="Search language..."
                      className={`w-full pl-9 pr-3 py-2 rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-blue-500 ${
                        isDarkMode ? "bg-white/10 text-white placeholder-slate-400" : "bg-slate-100 text-slate-800 placeholder-slate-400"
                      }`}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5 max-h-[300px] overflow-y-auto pr-1">
                    {filteredLanguages.map((l) => (
                      <button
                        type="button"
                        key={l.id}
                        onClick={() => {
                          setSelectedLanguage(l.id);
                          onLanguageChange?.(l.id);
                          setActiveSettingsTab("menu");
                        }}
                        className={`w-full px-3.5 py-2.5 rounded-xl border text-xs font-medium flex items-center justify-between transition-colors cursor-pointer ${
                          selectedLanguage === l.id
                            ? "bg-blue-500/15 border-blue-500/50 text-blue-500"
                            : isDarkMode
                              ? "bg-white/5 hover:bg-white/10 border-white/10"
                              : "bg-slate-50 hover:bg-slate-100 border-slate-200"
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <span>{l.emoji || "🌐"}</span>
                          <span>{l.name}</span>
                          <span className="opacity-60 text-[11px]">({l.native})</span>
                        </div>
                        {selectedLanguage === l.id && <Check className="w-4 h-4 text-blue-500" />}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {activeSettingsTab === "thinking" && (
                <div className="flex flex-col gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setThinkingLevel("standard");
                      onLiveModelModeChange?.("live");
                      setActiveSettingsTab("menu");
                    }}
                    className={`w-full p-4 rounded-2xl border text-left flex items-start justify-between transition-all cursor-pointer ${
                      thinkingLevel === "standard"
                        ? "bg-blue-500/15 border-blue-500/50"
                        : isDarkMode
                          ? "bg-white/5 hover:bg-white/10 border-white/10"
                          : "bg-slate-50 hover:bg-slate-100 border-slate-200"
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold">Fast</span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-600 text-white">
                          {adiEngine !== "gemini" ? "Astra Live" : "Gemini 4.2 Live"}
                        </span>
                      </div>
                      <p className="text-xs opacity-75 mt-1">
                        Ultra-low latency duplex voice &amp; live camera replies.
                      </p>
                    </div>
                    {thinkingLevel === "standard" && <Check className="w-5 h-5 text-blue-500 shrink-0 mt-0.5" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setThinkingLevel("extended");
                      onLiveModelModeChange?.("live_deep");
                      setActiveSettingsTab("menu");
                    }}
                    className={`w-full p-4 rounded-2xl border text-left flex items-start justify-between transition-all cursor-pointer ${
                      thinkingLevel === "extended"
                        ? "bg-purple-500/15 border-purple-500/50"
                        : isDarkMode
                          ? "bg-white/5 hover:bg-white/10 border-white/10"
                          : "bg-slate-50 hover:bg-slate-100 border-slate-200"
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold">High (Extended Thinking)</span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-gradient-to-r from-purple-600 to-pink-600 text-white">
                          {adiEngine !== "gemini" ? "Astra Live Deep" : "Gemini 4.2 Live"}
                        </span>
                      </div>
                      <p className="text-xs opacity-75 mt-1">
                        Deeper multi-step reasoning for complex STEM &amp; analysis in live calls.
                      </p>
                    </div>
                    {thinkingLevel === "extended" && <Check className="w-5 h-5 text-purple-500 shrink-0 mt-0.5" />}
                  </button>
                </div>
              )}

              {activeSettingsTab === "voices" && (
                <div className="flex flex-col gap-2">
                  {SUPPORTED_VOICES.map((v) => (
                    <button
                      type="button"
                      key={v.id}
                      onClick={() => {
                        setSelectedVoice(v.id);
                        onVoiceChange?.(v.id);
                        setActiveSettingsTab("menu");
                      }}
                      className={`w-full p-3 rounded-2xl border flex items-center justify-between transition-all text-left cursor-pointer ${
                        selectedVoice === v.id
                          ? "bg-pink-500/15 border-pink-500/50"
                          : isDarkMode
                            ? "bg-white/5 hover:bg-white/10 border-white/10"
                            : "bg-slate-50 hover:bg-slate-100 border-slate-200"
                      }`}
                    >
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-bold">{v.name}</span>
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-pink-500/15 text-pink-500">
                            {v.personality}
                          </span>
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-500/15 opacity-80">
                            {v.gender}
                          </span>
                        </div>
                        <p className="text-xs opacity-70 mt-0.5">{v.desc}</p>
                      </div>
                      {selectedVoice === v.id && <Check className="w-5 h-5 text-pink-500 shrink-0" />}
                    </button>
                  ))}
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

export default React.memo(LiveCallComponent);
