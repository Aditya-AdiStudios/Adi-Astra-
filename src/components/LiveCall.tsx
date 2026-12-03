import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import {
  Camera,
  Mic,
  MicOff,
  MoreVertical,
  Pause,
  Play,
  Check,
  X,
  RotateCcw,
  Sliders,
  Info,
  PhoneOff,
  Phone,
  Sparkles,
  Globe,
  Brain,
  Volume2,
  FileText,
  Copy,
  Search,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { Message, ChatSession } from "../types";
import { apiFetch, resolveWsUrl } from "../config/api";
import { ALL_LANGUAGES, AUTO_LANGUAGE, Language, getLanguageById } from "../config/languages";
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
  onNewMessage: (msg: Message) => void;
  activeSessionId?: string;
  sessions: ChatSession[];
  userId?: string;
  userDisplayName?: string;
  voiceSetting?: string;
  language?: string;
  onVoiceChange?: (voice: string) => void;
  onLanguageChange?: (lang: string) => void;
  adiType?: string;
  adiEngine?: "adi_ai" | "gemini" | "puter";
  model?: "auto" | "lite" | "flux" | "flash" | "standard" | "pro" | "codex";
}

const SUPPORTED_VOICES = VOICE_OPTIONS;

function LiveCallComponent({
  onClose,
  onNewMessage,
  activeSessionId,
  sessions,
  userId,
  userDisplayName,
  voiceSetting = "Nova",
  language = "Auto detect option",
  onVoiceChange,
  onLanguageChange,
  adiType = "assistant",
  adiEngine = "adi_ai",
  model = "standard",
}: LiveCallProps) {
  const [isMicOn, setIsMicOnState] = useState(true);
  const [isVideoOn, setIsVideoOnState] = useState(false);
  const [facingMode, setFacingMode] = useState<"user" | "environment">("user");
  const [isHold, setIsHold] = useState(false);
  const [audioOutputMode, setAudioOutputMode] = useState<"phone" | "speaker">(() => {
    try {
      const saved = localStorage.getItem("adi_live_audio_route");
      return saved === "phone" ? "phone" : "speaker";
    } catch {
      return "speaker";
    }
  });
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
  const [showTranscriptModal, setShowTranscriptModal] = useState(false);
  const [activeSettingsTab, setActiveSettingsTab] = useState<"menu" | "language" | "thinking" | "voices">("menu");
  const [languageSearch, setLanguageSearch] = useState("");

  const [selectedVoice, setSelectedVoice] = useState<string>(() =>
    normalizeVoiceId(voiceSetting || getUserVoiceLanguageSettings().voice)
  );

  const [selectedLanguage, setSelectedLanguage] = useState<string>(() => {
    const raw = language || getUserVoiceLanguageSettings().language || "Auto Detect";
    return raw === "Auto detect option" ? "Auto Detect" : raw;
  });
  const [thinkingLevel, setThinkingLevel] = useState<"standard" | "extended">("standard");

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

  const [status, setStatus] = useState<
    "connecting" | "listening" | "user_speaking" | "thinking" | "speaking" | "error" | "reconnecting"
  >("connecting");
  const [isSearchingWeb, setIsSearchingWeb] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [hasStarted, setHasStarted] = useState(true);

  // Transcripts storage
  const [transcriptTurns, setTranscriptTurns] = useState<{ role: "user" | "ai"; text: string; time: string }[]>([]);
  const [currentAiTurn, setCurrentAiTurn] = useState("");
  const [copiedTranscript, setCopiedTranscript] = useState(false);

  // Audio State Machine
  const [audioState, setAudioState] = useState<AudioState>("NO_AUDIO");
  const [actualAudioBytesReceived, setActualAudioBytesReceived] = useState(0);
  const [speechDetected, setSpeechDetected] = useState(false);

  // Verified engine states
  const [verifiedModel, setVerifiedModel] = useState<"gemini-3.8-live" | "gemini-3.8-live-extended-thinking">("gemini-3.8-live");
  const [interactionStatus, setInteractionStatus] = useState<"IDLE" | "IN_PROGRESS">("IDLE");
  const [audioBytesSent, setAudioBytesSent] = useState(0);

  const isMicOnRef = useRef(isMicOn);
  const isVideoOnRef = useRef(isVideoOn);
  const isHoldRef = useRef(isHold);
  const statusRef = useRef(status);
  const audioOutputModeRef = useRef<"phone" | "speaker">(audioOutputMode);
  const memoriesEnabledRef = useRef<boolean>(memoriesEnabled);

  const isModelTurnCompleteRef = useRef<boolean>(true);
  const interactionStatusRef = useRef<"IDLE" | "IN_PROGRESS">("IDLE");
  const consecutiveSpeechFramesRef = useRef<number>(0);
  const actualBytesSentRef = useRef<number>(0);
  const currentAiTurnRef = useRef<string>("");
  const currentUserTurnRef = useRef<string>("");
  const transcriptTurnsRef = useRef<{ role: "user" | "ai"; text: string; time: string }[]>([]);
  const memorySavedOnCloseRef = useRef<boolean>(false);

  const setIsMicOn = (val: boolean) => {
    setIsMicOnState(val);
    isMicOnRef.current = val;
  };
  const setIsVideoOn = (val: boolean) => {
    setIsVideoOnState(val);
    isVideoOnRef.current = val;
  };

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const videoStreamRef = useRef<MediaStream | null>(null);
  const allTracksRef = useRef<Set<MediaStreamTrack>>(new Set());
  const isTerminatedRef = useRef<boolean>(false);
  const startChimePlayedRef = useRef<boolean>(false);
  const hasServerErrorRef = useRef<boolean>(false);

  // WebSocket and Audio context refs
  const wsRef = useRef<WebSocket | null>(null);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const masterGainRef = useRef<GainNode | null>(null);
  const clarityFilterRef = useRef<BiquadFilterNode | null>(null);
  const compressorRef = useRef<DynamicsCompressorNode | null>(null);
  const sinkDestinationRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const sinkAudioElRef = useRef<HTMLAudioElement | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const micSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const micSilentGainRef = useRef<GainNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const aiAnalyserRef = useRef<AnalyserNode | null>(null);

  const audioScheduleTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const videoIntervalRef = useRef<any>(null);

  // Animated Waveform Canvas Ref
  const waveCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Sync refs
  useEffect(() => {
    isHoldRef.current = isHold;
  }, [isHold]);

  useEffect(() => {
    isMicOnRef.current = isMicOn;
  }, [isMicOn]);

  useEffect(() => {
    isVideoOnRef.current = isVideoOn;
  }, [isVideoOn]);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    audioOutputModeRef.current = audioOutputMode;
    try {
      localStorage.setItem("adi_live_audio_route", audioOutputMode);
    } catch {}
  }, [audioOutputMode]);

  useEffect(() => {
    memoriesEnabledRef.current = memoriesEnabled;
  }, [memoriesEnabled]);

  useEffect(() => {
    transcriptTurnsRef.current = transcriptTurns;
  }, [transcriptTurns]);

  const getEffectiveUserId = useCallback(() => {
    if (userId) return userId;
    try {
      return localStorage.getItem("adi_current_user_uid") || "";
    } catch {
      return "";
    }
  }, [userId]);

  // Apply Phone (handset/earpiece) vs Speaker (loudspeaker) mastering without routing to dead/silent sinks
  const applyAudioOutputRoute = useCallback(async (mode: "phone" | "speaker") => {
    const inCtx = inputAudioCtxRef.current;
    if (inCtx && inCtx.state === "suspended") {
      inCtx.resume().catch(() => {});
    }

    const ctx = outputAudioCtxRef.current;
    const masterGain = masterGainRef.current;
    const clarityFilter = clarityFilterRef.current;

    if (ctx) {
      if (ctx.state === "suspended") {
        await ctx.resume().catch(() => {});
      }
      // Always keep playback anchored on the active system output ("") rather than guessing
      // hardware sinks like audioOutputs[0] or "communications" which silently mute web audio on many devices.
      if (typeof (ctx as any).setSinkId === "function") {
        try {
          const currentSink = (ctx as any).sinkId;
          if (currentSink && currentSink !== "" && currentSink !== "default") {
            await (ctx as any).setSinkId("").catch(() => {});
          }
        } catch {}
      }
    }

    if (ctx && masterGain) {
      const now = ctx.currentTime;
      const targetGain = mode === "speaker" ? 2.25 : 1.55;
      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setValueAtTime(masterGain.gain.value || targetGain, now);
      masterGain.gain.setTargetAtTime(targetGain, now, 0.03);
    }

    if (ctx && clarityFilter) {
      const now = ctx.currentTime;
      if (mode === "phone") {
        clarityFilter.type = "peaking";
        clarityFilter.frequency.setTargetAtTime(2100, now, 0.03);
        clarityFilter.Q.setTargetAtTime(1.0, now, 0.03);
        clarityFilter.gain.setTargetAtTime(3.8, now, 0.03);
      } else {
        clarityFilter.type = "peaking";
        clarityFilter.frequency.setTargetAtTime(2550, now, 0.03);
        clarityFilter.Q.setTargetAtTime(0.8, now, 0.03);
        clarityFilter.gain.setTargetAtTime(2.2, now, 0.03);
      }
    }
  }, []);

  // Load user's saved memories + custom instructions + active session context for Live Call
  const loadLiveContextPayload = useCallback(async () => {
    const uid = getEffectiveUserId();
    let memoryContext = "";
    let customInstructions = "";
    let recentContext = "";

    const currentSession = sessions.find((s) => s.id === activeSessionId);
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
      userName: isUnpersonalized ? "" : (userDisplayName || ""),
      recentContext,
      videoEnabled: isVideoOnRef.current,
      isTemporaryChat,
      isUnpersonalized,
      memoriesEnabled: memoriesEnabledRef.current,
      language: langMeta.name,
      languageCode: langMeta.bcp47,
      languageScript: langMeta.script,
    };
  }, [getEffectiveUserId, sessions, activeSessionId, userDisplayName, selectedLanguage]);

  const mediaSessionIdRef = useRef<number>(0);

  // Connect WebSocket to /live backend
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
      } catch (e) {}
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

      // Immediately push memories & user context so server injects them before/at live session setup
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
          if (isVideoOnRef.current) {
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

        // User spoken live transcription
        if (msg.inputTranscript) {
          currentUserTurnRef.current = currentUserTurnRef.current
            ? `${currentUserTurnRef.current} ${msg.inputTranscript}`.trim()
            : msg.inputTranscript;
        }

        // AI spoken live transcription or text
        const textPiece = msg.outputTranscript || msg.text;
        if (textPiece) {
          const flushUserTurn = currentUserTurnRef.current.trim();
          if (flushUserTurn) {
            const nowTime = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
            setTranscriptTurns((prev) => [...prev, { role: "user", text: flushUserTurn, time: nowTime }]);
            currentUserTurnRef.current = "";
          }
          currentAiTurnRef.current = currentAiTurnRef.current
            ? `${currentAiTurnRef.current} ${textPiece}`.trim()
            : textPiece;
          setCurrentAiTurn(currentAiTurnRef.current);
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
          if (currentAiTurnRef.current.trim()) {
            const nowTime = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
            setTranscriptTurns((prev) => [...prev, { role: "ai", text: currentAiTurnRef.current.trim(), time: nowTime }]);
            currentAiTurnRef.current = "";
            setCurrentAiTurn("");
          }
          if (!isHoldRef.current) setStatus("listening");
        }

        if (msg.turnComplete) {
          isModelTurnCompleteRef.current = true;
          setIsSearchingWeb(false);
          const interStatus = msg.interactionStatus || "IDLE";
          interactionStatusRef.current = interStatus;
          setInteractionStatus(interStatus);

          const pendingUserText = currentUserTurnRef.current.trim();
          if (pendingUserText) {
            const nowTime = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
            setTranscriptTurns((prev) => [...prev, { role: "user", text: pendingUserText, time: nowTime }]);
            currentUserTurnRef.current = "";
          }

          const completedAiText = currentAiTurnRef.current.trim();
          if (completedAiText) {
            const nowTime = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
            setTranscriptTurns((prev) => [...prev, { role: "ai", text: completedAiText, time: nowTime }]);
            currentAiTurnRef.current = "";
            setCurrentAiTurn("");
          }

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
            if (interStatus === "IN_PROGRESS") {
              if (!isHoldRef.current) setStatus("thinking");
            } else {
              if (!isHoldRef.current) setStatus("listening");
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
        if (hasStarted && wsRef.current === ws && !isTerminatedRef.current) connectLiveAPI();
      }, 4000);
    };
  }, [selectedVoice, selectedLanguage, thinkingLevel, adiEngine, hasStarted, loadLiveContextPayload]);

  const handleFunctionCall = async (call: any) => {
    const actionName = call.name;
    const args = call.args || call.arguments || {};
    let resultStr = "Action completed";

    if (actionName === "saveMemory") {
      const fact = typeof args.fact === "string" ? args.fact.trim() : "";
      const uid = getEffectiveUserId();
      const activeSess = sessions.find((s) => s.id === activeSessionId);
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
        } catch (err: any) {
          resultStr = `Could not save memory remotely, cached locally if possible.`;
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

  const ensureOutputMasteringChain = (ctx: AudioContext) => {
    if (!masterGainRef.current || !clarityFilterRef.current || !compressorRef.current || !aiAnalyserRef.current) {
      const masterGain = ctx.createGain();
      masterGain.gain.value = audioOutputModeRef.current === "speaker" ? 2.25 : 1.55;

      const clarityFilter = ctx.createBiquadFilter();
      clarityFilter.type = "peaking";
      clarityFilter.frequency.value = audioOutputModeRef.current === "phone" ? 2100 : 2550;
      clarityFilter.Q.value = audioOutputModeRef.current === "phone" ? 1.0 : 0.8;
      clarityFilter.gain.value = audioOutputModeRef.current === "phone" ? 3.8 : 2.2;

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

    // Adaptive chunk normalizer: lift quiet speech chunks cleanly without clipping peaks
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
      try { chunkGain.disconnect(); } catch {}
      activeSourcesRef.current = activeSourcesRef.current.filter((s) => s !== source);
      if (activeSourcesRef.current.length === 0) {
        if (isModelTurnCompleteRef.current) {
          if (interactionStatusRef.current === "IN_PROGRESS") {
            if (!isHoldRef.current) setStatus("thinking");
          } else {
            if (!isHoldRef.current) setStatus("listening");
          }
        }
      }
    };
  };

  const stopAiAudio = () => {
    activeSourcesRef.current.forEach((s) => {
      try {
        s.stop();
        s.disconnect();
      } catch (e) {}
    });
    activeSourcesRef.current = [];
    if (outputAudioCtxRef.current) {
      audioScheduleTimeRef.current = outputAudioCtxRef.current.currentTime;
    }
  };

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
          } catch (e) {}
        });
        return;
      }

      streamRef.current = stream;
      stream.getTracks().forEach((t) => allTracksRef.current.add(t));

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
      await applyAudioOutputRoute(audioOutputModeRef.current);
      if (isTerminatedRef.current || mediaSessionIdRef.current !== sessionId) return;

      const source = inputCtx.createMediaStreamSource(stream);
      micSourceRef.current = source;

      const analyser = inputCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      analyserRef.current = analyser;

      const processor = inputCtx.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;

      // Connect processor through a silent GainNode (gain = 0) to keep ScriptProcessor active
      // without triggering OS voice-call playback attenuation or mic feedback.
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
        setAudioBytesSent(actualBytesSentRef.current);
        setActualAudioBytesReceived(actualBytesSentRef.current);

        // Adaptive barge-in threshold: prevent AI playback bleed in Phone or Speaker mode from self-interrupting
        const aiCurrentlyPlaying = activeSourcesRef.current.length > 0;
        const speechThreshold = aiCurrentlyPlaying
          ? audioOutputModeRef.current === "speaker"
            ? 0.082
            : 0.068
          : 0.028;

        const isUserSpeakingNow = rms > speechThreshold;
        if (isUserSpeakingNow) {
          consecutiveSpeechFramesRef.current++;
          setSpeechDetected(true);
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

  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const captureVideoFrame = useCallback(() => {
    if (!isVideoOnRef.current || !videoRef.current || isHoldRef.current || isTerminatedRef.current) return;
    const videoEl = videoRef.current;
    if (videoEl.readyState < 2 || videoEl.videoWidth === 0 || videoEl.videoHeight === 0) return;

    if (!captureCanvasRef.current) {
      captureCanvasRef.current = document.createElement("canvas");
    }
    const canvas = captureCanvasRef.current;

    // Normalize frame to max 768px wide/tall while preserving exact camera aspect ratio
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
      } catch (e) {}
    }
    if (videoStreamRef.current) {
      videoStreamRef.current.getTracks().forEach((t) => {
        try {
          t.enabled = false;
          t.stop();
          allTracksRef.current.delete(t);
        } catch (e) {}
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
        } catch (e) {}
      });
    }
    allTracksRef.current.forEach((t) => {
      if (t.kind === "video") {
        try {
          t.enabled = false;
          t.stop();
          allTracksRef.current.delete(t);
        } catch (e) {}
      }
    });
  }, []);

  // Acquire camera stream reliably & stream 1 FPS JPEG frames to Gemini Live AFTER tracks stop
  useEffect(() => {
    if (isTerminatedRef.current) return;
    let cancelled = false;
    let attachRetry1: any = null;
    let attachRetry2: any = null;

    if (!isVideoOn) {
      setCameraError(null);
      stopVideoTracks();
      return;
    }

    const startCameraStream = async () => {
      setCameraError(null);
      // Stop any prior video stream FIRST before acquiring new stream & starting interval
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
              ? "Camera permission denied. Please allow camera access."
              : "Could not access camera."
          );
          setIsVideoOn(false);
        }
        return;
      }

      if (cancelled || isTerminatedRef.current || !isVideoOnRef.current) {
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

      // Attach immediately and retry briefly until <video> element mounts inside motion.div
      attachAndPlay();
      attachRetry1 = setTimeout(attachAndPlay, 100);
      attachRetry2 = setTimeout(attachAndPlay, 350);

      // Stream at 1 FPS (1000ms) matching Gemini Live API video guidelines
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
  }, [isVideoOn, facingMode, captureVideoFrame, stopVideoTracks]);

  // Auto-resume suspended AudioContexts on any user interaction during active call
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

  useEffect(() => {
    isTerminatedRef.current = false;
    if (hasStarted) {
      startMedia();
    }
    return () => {
      stopAll();
    };
  }, [hasStarted]);

  useEffect(() => {
    if (!isTerminatedRef.current && wsRef.current && hasStarted) {
      connectLiveAPI();
    }
  }, [selectedVoice, selectedLanguage, thinkingLevel]);

  const persistLiveSessionMemory = useCallback(() => {
    if (memorySavedOnCloseRef.current || !memoriesEnabledRef.current) return;
    const uid = getEffectiveUserId();
    const turns = transcriptTurnsRef.current;
    if (!uid || turns.length < 2) return;

    const currentSession = sessions.find((s) => s.id === activeSessionId);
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
  }, [getEffectiveUserId, sessions, activeSessionId]);

  const stopAll = () => {
    persistLiveSessionMemory();
    isTerminatedRef.current = true;
    mediaSessionIdRef.current++;
    stopAiAudio();

    stopVideoTracks();

    allTracksRef.current.forEach((track) => {
      try {
        track.enabled = false;
        track.stop();
      } catch (e) {}
    });
    allTracksRef.current.clear();

    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
        processorRef.current.onaudioprocess = null;
      } catch (e) {}
    }
    if (micSourceRef.current) {
      try {
        micSourceRef.current.disconnect();
      } catch (e) {}
    }
    if (micSilentGainRef.current) {
      try {
        micSilentGainRef.current.disconnect();
      } catch (e) {}
    }
    if (analyserRef.current) {
      try {
        analyserRef.current.disconnect();
      } catch (e) {}
    }
    if (masterGainRef.current) {
      try {
        masterGainRef.current.disconnect();
      } catch (e) {}
      masterGainRef.current = null;
    }
    if (clarityFilterRef.current) {
      try {
        clarityFilterRef.current.disconnect();
      } catch (e) {}
      clarityFilterRef.current = null;
    }
    if (compressorRef.current) {
      try {
        compressorRef.current.disconnect();
      } catch (e) {}
      compressorRef.current = null;
    }
    if (aiAnalyserRef.current) {
      try {
        aiAnalyserRef.current.disconnect();
      } catch (e) {}
      aiAnalyserRef.current = null;
    }
    if (sinkAudioElRef.current) {
      try {
        sinkAudioElRef.current.pause();
        sinkAudioElRef.current.srcObject = null;
      } catch (e) {}
      sinkAudioElRef.current = null;
    }
    if (inputAudioCtxRef.current) {
      try {
        inputAudioCtxRef.current.close();
      } catch (e) {}
      inputAudioCtxRef.current = null;
    }
    if (outputAudioCtxRef.current) {
      try {
        outputAudioCtxRef.current.close();
      } catch (e) {}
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
      } catch (e) {}
      wsRef.current = null;
    }
  };

  const handleSelectAudioOutputMode = async (mode: "phone" | "speaker") => {
    setAudioOutputMode(mode);
    audioOutputModeRef.current = mode;
    // Resume audio contexts directly inside user gesture so browser never stays suspended
    if (inputAudioCtxRef.current?.state === "suspended") {
      await inputAudioCtxRef.current.resume().catch(() => {});
    }
    if (outputAudioCtxRef.current?.state === "suspended") {
      await outputAudioCtxRef.current.resume().catch(() => {});
    }
    await applyAudioOutputRoute(mode);
    // Play confirmation tone on the active output context to avoid secondary AudioContext focus stealing
    playCallStateBeep(true, outputAudioCtxRef.current);
  };

  const handleToggleMic = () => {
    const nextState = !isMicOn;
    setIsMicOn(nextState);
    playCallStateBeep(nextState, outputAudioCtxRef.current);
  };

  const handleToggleHold = () => {
    const nextHold = !isHold;
    setIsHold(nextHold);
    playCallStateBeep(!nextHold, outputAudioCtxRef.current);
    if (nextHold) {
      stopAiAudio();
    }
  };

  const handleToggleCamera = () => {
    setIsVideoOn(!isVideoOn);
  };

  const handleFlipCamera = () => {
    setFacingMode((prev) => (prev === "user" ? "environment" : "user"));
  };

  const handleEndCall = () => {
    playCallEndSound();
    stopAll();
    onClose();
  };

  // Activity normalized [0..1]
  const isSpeaking = status === "speaking";
  const isUserSpeaking = status === "user_speaking";
  const isThinking = status === "thinking";
  // Status text matching specification
  const getStatusText = () => {
    if (isHold) return "Call paused";
    if (!isMicOn) return "Muted";
    if (status === "connecting") return "Connecting...";
    if (status === "reconnecting") return "Reconnecting...";
    if (status === "error") return errorMessage || "Connection Error";
    if (isSearchingWeb) return "Searching the web...";
    if (status === "thinking") return "Thinking...";
    if (status === "speaking") return "Adi AI is speaking...";
    return "Listening...";
  };

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  // ANIMATED AUDIO WAVEFORM (Matches IMG_35202957 and sketch)
  // High-performance, zero-garbage-collection render loop.
  // Directly samples AnalyserNode without triggering React re-renders.
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  useEffect(() => {
    const canvas = waveCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    let animId: number;
    let phase = 0;
    const numLines = 16;
    const smoothedAmps = new Float32Array(numLines).fill(3.5);
    let smoothedMasterAmp = 3.5;

    // Pre-allocated typed arrays for analyzer reads (zero GC allocations)
    const micData = new Uint8Array(64);
    const aiData = new Uint8Array(64);

    // Color stops across the ribbon spectrum (blue -> violet -> magenta -> pink -> orange -> yellow)
    const ribbonColors = [
      "rgba(37, 99, 235, 0.42)",   // 0: royal blue
      "rgba(14, 165, 233, 0.48)",  // 1: sky blue
      "rgba(6, 182, 212, 0.54)",   // 2: cyan
      "rgba(59, 130, 246, 0.60)",  // 3: blue
      "rgba(99, 102, 241, 0.66)",  // 4: indigo
      "rgba(139, 92, 246, 0.72)",  // 5: purple
      "rgba(168, 85, 247, 0.78)",  // 6: violet
      "rgba(217, 70, 239, 0.84)",  // 7: fuchsia
      "rgba(236, 72, 153, 0.88)",  // 8: magenta/hot pink
      "rgba(244, 63, 94, 0.84)",   // 9: rose
      "rgba(249, 115, 22, 0.78)",  // 10: orange
      "rgba(234, 179, 8, 0.72)",   // 11: yellow
      "rgba(245, 158, 11, 0.66)",  // 12: amber
      "rgba(236, 72, 153, 0.58)",  // 13: pink
      "rgba(168, 85, 247, 0.50)",  // 14: violet
      "rgba(37, 99, 235, 0.42)",   // 15: blue
    ];

    let lastTime = performance.now();

    const render = (time: number) => {
      animId = requestAnimationFrame(render);
      const dt = Math.min((time - lastTime) / 1000, 0.08);
      lastTime = time;

      // Time-based smooth continuous phase progression
      phase += dt * 2.2;

      // Handle HiDPI displays crisply without blur
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const targetW = Math.round((rect.width || 380) * dpr);
      const targetH = Math.round((rect.height || 80) * dpr);

      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const w = canvas.width / dpr;
      const h = canvas.height / dpr;
      ctx.clearRect(0, 0, w, h);

      const midY = h / 2;

      // Read audio energy directly without triggering React renders
      let activeEnergy = 0;
      if (aiAnalyserRef.current && !isHoldRef.current) {
        aiAnalyserRef.current.getByteFrequencyData(aiData);
        let sum = 0;
        for (let j = 0; j < 64; j++) sum += aiData[j];
        activeEnergy = Math.max(activeEnergy, (sum / 64) * 1.55);
      }
      if (analyserRef.current && isMicOnRef.current && !isHoldRef.current) {
        analyserRef.current.getByteFrequencyData(micData);
        let sum = 0;
        for (let j = 0; j < 64; j++) sum += micData[j];
        activeEnergy = Math.max(activeEnergy, sum / 64);
      }

      const curStatus = statusRef.current;
      const curHold = isHoldRef.current;
      const curMic = isMicOnRef.current;

      let targetAmp = 3.6; // Gentle breathing idle
      if (curHold || !curMic) {
        targetAmp = 0.9;
      } else if (curStatus === "speaking") {
        targetAmp = 7.5 + Math.min(28, (activeEnergy / 65) * 28);
      } else if (curStatus === "user_speaking") {
        targetAmp = 6.0 + Math.min(24, (activeEnergy / 60) * 24);
      } else if (curStatus === "thinking") {
        targetAmp = 5.2 + Math.sin(phase * 2.6) * 2.8;
      }

      // Smooth master amplitude damping
      smoothedMasterAmp = smoothedMasterAmp * 0.88 + targetAmp * 0.12;

      const startX = w * 0.05;
      const endX = w * 0.95;
      const spanW = endX - startX;

      // Draw flowing layered contour strands
      for (let i = 0; i < numLines; i++) {
        const normIndex = (i - numLines / 2) / (numLines / 2); // [-1 .. 1]
        const lineOffset = normIndex * 11;
        const freq = 0.011 + Math.abs(normIndex) * 0.0028;
        const linePhase = phase * (i % 2 === 0 ? 1 : -0.85) + i * 0.32;

        smoothedAmps[i] = smoothedAmps[i] * 0.86 + smoothedMasterAmp * 0.14;
        const currentAmp = smoothedAmps[i] * (1 - Math.abs(normIndex) * 0.32);

        ctx.beginPath();
        ctx.lineWidth = i === 7 || i === 8 ? 2.2 : 1.3;
        ctx.strokeStyle = ribbonColors[i] || "rgba(236, 72, 153, 0.6)";

        for (let x = startX; x <= endX; x += 4) {
          const progress = (x - startX) / spanW;
          const envelope = Math.sin(progress * Math.PI);
          const y =
            midY +
            lineOffset * envelope +
            envelope *
              (Math.sin((x - startX) * freq + linePhase) * currentAmp +
                Math.sin((x - startX) * (freq * 1.7) - linePhase * 0.75) * (currentAmp * 0.38));

          if (x === startX) {
            ctx.moveTo(x, y);
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.stroke();
      }

      // Center luminous radiant core (GPU-friendly bloom layers without expensive shadowBlur stalls)
      // Layer 1: Soft wide pink/magenta glow aura
      ctx.beginPath();
      ctx.lineWidth = 5.5;
      ctx.strokeStyle = "rgba(236, 72, 153, 0.28)";
      for (let x = startX; x <= endX; x += 4) {
        const progress = (x - startX) / spanW;
        const envelope = Math.sin(progress * Math.PI);
        const y =
          midY +
          envelope *
            (Math.sin((x - startX) * 0.012 + phase) * (smoothedAmps[7] * 0.88) +
              Math.sin((x - startX) * 0.022 - phase * 0.7) * (smoothedAmps[7] * 0.32));
        if (x === startX) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Layer 2: Radiant golden glow beam
      ctx.beginPath();
      ctx.lineWidth = 3.2;
      ctx.strokeStyle = "rgba(253, 224, 71, 0.75)";
      for (let x = startX; x <= endX; x += 4) {
        const progress = (x - startX) / spanW;
        const envelope = Math.sin(progress * Math.PI);
        const y =
          midY +
          envelope *
            (Math.sin((x - startX) * 0.012 + phase) * (smoothedAmps[7] * 0.88) +
              Math.sin((x - startX) * 0.022 - phase * 0.7) * (smoothedAmps[7] * 0.32));
        if (x === startX) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Layer 3: Ultra-sharp white core spine
      ctx.beginPath();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = "rgba(255, 255, 255, 0.98)";
      for (let x = startX; x <= endX; x += 4) {
        const progress = (x - startX) / spanW;
        const envelope = Math.sin(progress * Math.PI);
        const y =
          midY +
          envelope *
            (Math.sin((x - startX) * 0.012 + phase) * (smoothedAmps[7] * 0.88) +
              Math.sin((x - startX) * 0.022 - phase * 0.7) * (smoothedAmps[7] * 0.32));
        if (x === startX) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    };

    animId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(animId);
  }, []);

  // Languages list filtered by search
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

  const copyTranscriptToClipboard = () => {
    const fullText = transcriptTurns
      .map((t) => `[${t.time}] ${t.role === "user" ? "You" : "Adi AI"}: ${t.text}`)
      .join("\n\n");
    if (fullText) {
      navigator.clipboard.writeText(fullText).then(() => {
        setCopiedTranscript(true);
        setTimeout(() => setCopiedTranscript(false), 2000);
      });
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.25, ease: "easeOut" }}
      className="fixed inset-0 z-[100] bg-[#ffffff] flex flex-col items-center justify-between font-sans select-none overflow-hidden touch-none"
      style={{
        background: "linear-gradient(180deg, #ffffff 0%, #f9fbff 40%, #f4f8fe 100%)",
      }}
    >
      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          HARDWARE-ACCELERATED GPU KEYFRAMES (Ultra-smooth 60-120fps)
          ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      <style>{`
        @keyframes adiLiveSwirl {
          from { transform: rotate(0deg) translateZ(0); }
          to { transform: rotate(360deg) translateZ(0); }
        }
        @keyframes adiLiveSwirlReverse {
          from { transform: rotate(360deg) translateZ(0); }
          to { transform: rotate(0deg) translateZ(0); }
        }
        @keyframes adiLiveBreathe {
          0%, 100% { transform: scale(1) translateZ(0); }
          50% { transform: scale(1.038) translateZ(0); }
        }
        @keyframes adiLiveGlowPulse {
          0%, 100% { transform: scale(1) translateZ(0); opacity: 0.45; }
          50% { transform: scale(1.06) translateZ(0); opacity: 0.72; }
        }
        @keyframes adiLiveRipple {
          0% { transform: scale(0.9) translateZ(0); opacity: 0.65; }
          100% { transform: scale(1.4) translateZ(0); opacity: 0; }
        }
      `}</style>

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          AMBIENT BACKGROUND GLOWS (Subtle Light Blue, Pink, Purple, Yellow)
          ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden z-0">
        {/* Top-center soft light blue glow */}
        <div
          className="absolute -top-16 left-1/2 -translate-x-1/2 w-[380px] h-[340px] rounded-full pointer-events-none"
          style={{
            background: "radial-gradient(circle, rgba(56, 137, 251, 0.08) 0%, rgba(14, 165, 233, 0.04) 50%, transparent 75%)",
            filter: "blur(40px)",
          }}
        />

        {/* Center-right soft pink glow */}
        <div
          className="absolute top-1/4 -right-16 w-[360px] h-[400px] rounded-full pointer-events-none"
          style={{
            background: "radial-gradient(circle, rgba(236, 72, 153, 0.08) 0%, rgba(217, 70, 239, 0.04) 55%, transparent 75%)",
            filter: "blur(50px)",
          }}
        />

        {/* Center-left soft purple aura */}
        <div
          className="absolute top-1/3 -left-20 w-[340px] h-[380px] rounded-full pointer-events-none"
          style={{
            background: "radial-gradient(circle, rgba(140, 32, 250, 0.06) 0%, rgba(99, 102, 241, 0.03) 60%, transparent 75%)",
            filter: "blur(45px)",
          }}
        />

        {/* Lower soft amber/yellow radiant highlight */}
        <div
          className="absolute bottom-28 left-1/3 w-[300px] h-[260px] rounded-full pointer-events-none"
          style={{
            background: "radial-gradient(circle, rgba(253, 224, 71, 0.06) 0%, rgba(249, 115, 22, 0.03) 50%, transparent 70%)",
            filter: "blur(48px)",
          }}
        />
      </div>

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          MAIN CONTAINER (Mobile Optimized Full Height Layout)
          ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      <div className="relative z-10 w-full max-w-[420px] h-full flex flex-col justify-between px-5 pt-3 pb-6 mx-auto">

        {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
            TOP HEADER (Title: "Adi Live •" + Phone/Speaker Output + 3-Dot Menu)
            ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
        <header className="w-full flex flex-col gap-2.5 pt-2 sm:pt-3">
          <div className="w-full flex items-center justify-between">
            {/* Spacer on left for balanced centering */}
            <div className="w-10 h-10" />

            {/* Centered Title with Dark-Blue-to-Pink Gradient */}
            <div className="flex items-center justify-center gap-1.5 select-none">
              <span
                className="text-2xl sm:text-[26px] font-bold tracking-tight bg-clip-text text-transparent"
                style={{
                  backgroundImage: "linear-gradient(135deg, #0f2756 0%, #1e3a8a 35%, #7c3aed 70%, #ec4899 100%)",
                }}
              >
                Adi Live
              </span>
              <span className="w-2.5 h-2.5 rounded-full bg-[#ec4899] shadow-[0_0_8px_rgba(236,72,153,0.7)] animate-pulse" />
            </div>

            {/* Three-Dot Menu in Top-Right Corner */}
            <button
              onClick={() => {
                setActiveSettingsTab("menu");
                setShowSettingsMenu(true);
              }}
              className="w-10 h-10 rounded-full bg-white/90 hover:bg-white border border-slate-200/80 shadow-[0_2px_8px_rgba(15,23,42,0.06)] flex items-center justify-center text-slate-700 hover:text-slate-900 active:scale-95 transition-all"
              title="Call settings"
              aria-label="Call settings"
            >
              <MoreVertical className="w-5 h-5 text-slate-700" />
            </button>
          </div>

          {/* Phone / Speaker Output Selector at Top */}
          <div className="w-full flex items-center justify-center">
            <div
              className="inline-flex items-center p-1 rounded-xl bg-white/90 border border-slate-200/80 shadow-[0_2px_10px_rgba(15,23,42,0.06)] gap-1"
              role="group"
              aria-label="Audio output mode"
            >
              <button
                type="button"
                onClick={() => handleSelectAudioOutputMode("phone")}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all active:scale-95 ${
                  audioOutputMode === "phone"
                    ? "bg-blue-600 text-white shadow-sm"
                    : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/80"
                }`}
                title="Phone handset audio mode"
                aria-pressed={audioOutputMode === "phone"}
              >
                <Phone className="w-3.5 h-3.5" />
                <span>Phone</span>
              </button>
              <button
                type="button"
                onClick={() => handleSelectAudioOutputMode("speaker")}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all active:scale-95 ${
                  audioOutputMode === "speaker"
                    ? "bg-gradient-to-r from-indigo-600 to-pink-600 text-white shadow-sm"
                    : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/80"
                }`}
                title="Loudspeaker audio mode"
                aria-pressed={audioOutputMode === "speaker"}
              >
                <Volume2 className="w-3.5 h-3.5" />
                <span>Speaker</span>
              </button>
            </div>
          </div>
        </header>

        {/* Camera Permission / Device Error Toast */}
        {cameraError && (
          <div className="mt-2 mx-auto px-3 py-1.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium text-center max-w-[320px] shadow-sm">
            {cameraError}
          </div>
        )}

        {/* Floating PiP Camera Viewfinder when enabled */}
        {isVideoOn && (
          <motion.div
            initial={{ scale: 0.8, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.8, opacity: 0 }}
            className="absolute top-28 right-5 z-40 w-28 h-36 rounded-2xl overflow-hidden border-2 border-pink-400/80 shadow-[0_8px_24px_rgba(236,72,153,0.25)] bg-slate-950"
          >
            <video
              ref={(el) => {
                (videoRef as any).current = el;
                if (el && videoStreamRef.current && el.srcObject !== videoStreamRef.current) {
                  el.srcObject = videoStreamRef.current;
                  el.play().then(() => captureVideoFrame()).catch(() => {});
                }
              }}
              autoPlay
              muted
              playsInline
              className={`w-full h-full object-cover ${facingMode === "user" ? "scale-x-[-1]" : ""}`}
            />
            <div className="absolute top-1.5 left-1.5 flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-black/55 backdrop-blur-sm">
              <span
                className={`w-1.5 h-1.5 rounded-full animate-pulse ${
                  isVideoStreamingActive ? "bg-emerald-400" : "bg-amber-400"
                }`}
              />
              <span className="text-[9px] font-bold tracking-wider text-white uppercase">
                {isVideoStreamingActive ? "AI Seeing" : "Starting"}
              </span>
            </div>
            <div className="absolute bottom-1 right-1 flex gap-1">
              <button
                onClick={handleFlipCamera}
                className="p-1.5 rounded-full bg-white/80 text-slate-800 hover:bg-white shadow-sm"
                title="Flip camera"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>
          </motion.div>
        )}


        {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
            CENTER ADI AI LOGO & LISTENING ANIMATION
            Concentric rotating glowing rings, breathing pulse, and status
            ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
        <div className="relative flex-1 flex flex-col items-center justify-center my-auto w-full">
          
          {/* Logo Container with Concentric Glowing Rings */}
          <div className="relative flex items-center justify-center">

            {/* Outermost ambient soft glow */}
            <div
              className="absolute w-64 h-64 sm:w-72 sm:h-72 rounded-full pointer-events-none blur-3xl transition-opacity duration-700"
              style={{
                background: "radial-gradient(circle, rgba(56, 137, 251, 0.22) 0%, rgba(140, 32, 250, 0.16) 45%, rgba(236, 72, 153, 0.18) 70%, transparent 80%)",
                animation: isHold ? "none" : "adiLiveGlowPulse 4s ease-in-out infinite",
                opacity: isHold ? 0.2 : 0.65,
                willChange: "transform, opacity",
                transform: "translateZ(0)",
              }}
            />

            {/* Concentric Thin Outer Guide Ring 1 (Smooth Clockwise Rotation) */}
            <div
              className="absolute w-56 h-56 sm:w-64 sm:h-64 rounded-full border border-dashed border-blue-400/25 pointer-events-none"
              style={{
                animation: isHold ? "none" : "adiLiveSwirl 28s linear infinite",
                willChange: "transform",
                transform: "translateZ(0)",
              }}
            />

            {/* Concentric Thin Guide Ring 2 (Counter-Clockwise Rotation) */}
            <div
              className="absolute w-50 h-50 sm:w-56 sm:h-56 rounded-full border border-pink-400/20 pointer-events-none"
              style={{
                animation: isHold ? "none" : "adiLiveSwirlReverse 22s linear infinite",
                willChange: "transform",
                transform: "translateZ(0)",
              }}
            />

            {/* Segmented Light Arc 1 (Smooth Clockwise Rotation via GPU) */}
            <div
              className="absolute w-48 h-48 sm:w-54 sm:h-54 rounded-full border-2 border-t-blue-400/50 border-r-pink-400/40 border-b-transparent border-l-transparent pointer-events-none"
              style={{
                animation: isHold ? "none" : "adiLiveSwirl 16s linear infinite",
                willChange: "transform",
                transform: "translateZ(0)",
              }}
            />

            {/* Expanding Speech Ripple Ring */}
            {(isSpeaking || isUserSpeaking) && (
              <div
                className="absolute inset-0 rounded-full border-2 border-pink-400/50 pointer-events-none"
                style={{
                  animation: "adiLiveRipple 1.8s cubic-bezier(0.1, 0.7, 0.1, 1) infinite",
                  willChange: "transform, opacity",
                  transform: "translateZ(0)",
                }}
              />
            )}

            {/* Inner Glowing White Orb Plate */}
            <div
              className="relative w-44 h-44 sm:w-48 sm:h-48 rounded-full p-[3px] flex items-center justify-center transition-all duration-300"
              style={{
                background: "linear-gradient(135deg, rgba(56, 137, 251, 0.45) 0%, rgba(140, 32, 250, 0.35) 50%, rgba(236, 72, 153, 0.45) 100%)",
                boxShadow: isSpeaking
                  ? "0 10px 35px rgba(236, 72, 153, 0.25), 0 4px 16px rgba(56, 137, 251, 0.2)"
                  : "0 8px 30px rgba(56, 137, 251, 0.15), 0 2px 12px rgba(236, 72, 153, 0.12)",
              }}
            >
              {/* Pure White Core Bed */}
              <div className="w-full h-full rounded-full bg-white flex items-center justify-center relative overflow-hidden shadow-inner">
                {/* Subtle soft backdrop radial glow inside white bed */}
                <div className="absolute inset-0 bg-gradient-to-tr from-blue-50/60 via-purple-50/40 to-pink-50/60 rounded-full pointer-events-none" />

                {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
                    OFFICIAL ADI AI LOGO (Preserving original logo.svg artwork)
                    Independent GPU rotation and breathing pulse layers
                    ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
                <div
                  className="relative w-32 h-32 sm:w-36 sm:h-36 flex items-center justify-center select-none"
                  style={{
                    animation: isHold
                      ? "none"
                      : `adiLiveSwirl ${isThinking ? "5s" : isSpeaking ? "9s" : "18s"} linear infinite`,
                    willChange: "transform",
                    transform: "translateZ(0)",
                  }}
                >
                  <div
                    className="w-full h-full flex items-center justify-center"
                    style={{
                      animation: isHold ? "none" : "adiLiveBreathe 3.4s ease-in-out infinite",
                      willChange: "transform",
                      transform: "translateZ(0)",
                    }}
                  >
                    <img
                      src="/logo.svg"
                      alt="Adi AI Logo"
                      className="w-full h-full object-contain pointer-events-none drop-shadow-[0_4px_16px_rgba(56,137,251,0.2)]"
                      style={{ transform: "translateZ(0)" }}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Text beneath Logo: "Adi AI" with dark-blue-to-pink gradient text */}
          <div className="mt-5 mb-1 flex items-center justify-center select-none">
            <h2
              className="text-2xl sm:text-[27px] font-extrabold tracking-tight bg-clip-text text-transparent"
              style={{
                backgroundImage: "linear-gradient(135deg, #0f2756 0%, #1e3a8a 30%, #7c3aed 65%, #ec4899 100%)",
              }}
            >
              Adi AI
            </h2>
          </div>

          {/* Animated Status Text: "Listening..." */}
          <div className="flex items-center justify-center text-center">
            <motion.p
              animate={{ opacity: [0.75, 1, 0.75] }}
              transition={{ duration: 2, repeat: Infinity, ease: "easeInOut" }}
              className="text-[15px] sm:text-base font-medium tracking-wide text-slate-600 flex items-center gap-1"
            >
              <span>{getStatusText()}</span>
            </motion.p>
          </div>
        </div>

        {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
            ANIMATED AI VOICE WAVES (Placed Below Logo & Above Control Options)
            Horizontally centered, 90% screen width, flowing ribbon spectrum
            ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
        <div className="w-full flex items-center justify-center my-1 select-none pointer-events-none">
          <canvas
            ref={waveCanvasRef}
            width={380}
            height={74}
            className="w-full max-w-[380px] h-[66px] sm:h-[74px]"
          />
        </div>

        {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
            BOTTOM CALL CONTROLS (Floating Capsule Bar with 5 Controls)
            Order: 1. Spark Icon | 2. Hold | 3. End Call | 4. Mic | 5. Video
            ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
        <div className="relative z-20 w-full flex items-center justify-center pt-1 pb-1">
          <div
            className="w-full max-w-[390px] rounded-full px-4 sm:px-5 py-3 flex items-center justify-between transition-all duration-300"
            style={{
              background: "rgba(255, 255, 255, 0.88)",
              backdropFilter: "blur(20px)",
              WebkitBackdropFilter: "blur(20px)",
              border: "1px solid rgba(226, 232, 240, 0.85)",
              boxShadow: "0 14px 42px rgba(15, 23, 42, 0.08), 0 2px 10px rgba(56, 137, 251, 0.06)",
            }}
          >
            {/* 1. SPARK ICON (Shows Text of AI Response) */}
            <button
              onClick={() => setShowTranscriptModal(true)}
              className="w-12 h-12 rounded-full flex items-center justify-center bg-white hover:bg-slate-50 border border-slate-200/80 shadow-[0_2px_8px_rgba(15,23,42,0.05)] active:scale-95 transition-all group"
              title="View conversation text"
              aria-label="View conversation text"
            >
              <Sparkles
                className="w-5 h-5 transition-transform group-hover:scale-110"
                style={{
                  stroke: "url(#sparkle-gradient)",
                  fill: "url(#sparkle-gradient)",
                  fillOpacity: 0.25,
                }}
              />
              <svg width="0" height="0">
                <linearGradient id="sparkle-gradient" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#3889fb" />
                  <stop offset="50%" stopColor="#8c20fa" />
                  <stop offset="100%" stopColor="#ec4899" />
                </linearGradient>
              </svg>
            </button>

            {/* 2. HOLD BUTTON (Pause/Resume Toggle) */}
            <button
              onClick={handleToggleHold}
              className={`w-12 h-12 rounded-full flex items-center justify-center border shadow-[0_2px_8px_rgba(15,23,42,0.05)] active:scale-95 transition-all ${
                isHold
                  ? "bg-amber-50 border-amber-300 text-amber-600 shadow-[0_0_16px_rgba(245,158,11,0.25)]"
                  : "bg-white hover:bg-slate-50 border-slate-200/80 text-slate-700 hover:text-slate-900"
              }`}
              title={isHold ? "Resume call" : "Hold call"}
              aria-label={isHold ? "Resume call" : "Hold call"}
            >
              {isHold ? (
                <Play className="w-5 h-5 text-amber-600 fill-amber-600/30 ml-0.5" />
              ) : (
                <Pause className="w-5 h-5 text-slate-700 stroke-[2.2]" />
              )}
            </button>

            {/* 3. CALL END BUTTON (Center - Circular Coral-Red) */}
            <button
              onClick={handleEndCall}
              className="w-14 h-14 sm:w-15 sm:h-15 rounded-full flex items-center justify-center text-white active:scale-95 transition-all shadow-[0_8px_24px_rgba(244,63,94,0.4)] hover:shadow-[0_10px_28px_rgba(244,63,94,0.55)]"
              style={{
                background: "linear-gradient(135deg, #ff3355 0%, #ef4444 60%, #dc2626 100%)",
              }}
              title="End Call"
              aria-label="End Call"
            >
              <PhoneOff className="w-6 h-6 text-white stroke-[2.4]" />
            </button>

            {/* 4. MICROPHONE BUTTON (Mute/Unmute Toggle) */}
            <button
              onClick={handleToggleMic}
              className={`w-12 h-12 rounded-full flex items-center justify-center border shadow-[0_2px_8px_rgba(15,23,42,0.05)] active:scale-95 transition-all ${
                isMicOn && !isHold
                  ? "bg-blue-50/80 hover:bg-blue-100/80 border-blue-200/80 text-blue-600"
                  : "bg-red-50 hover:bg-red-100 border-red-200 text-red-500 shadow-[0_0_12px_rgba(239,68,68,0.2)]"
              }`}
              title={isMicOn ? "Mute microphone" : "Unmute microphone"}
              aria-label={isMicOn ? "Mute microphone" : "Unmute microphone"}
            >
              {isMicOn && !isHold ? (
                <Mic className="w-5 h-5 text-blue-600 stroke-[2.2]" />
              ) : (
                <MicOff className="w-5 h-5 text-red-500 stroke-[2.2]" />
              )}
            </button>

            {/* 5. VIDEO BUTTON (Camera Toggle) */}
            <button
              onClick={handleToggleCamera}
              className={`w-12 h-12 rounded-full flex items-center justify-center border shadow-[0_2px_8px_rgba(15,23,42,0.05)] active:scale-95 transition-all ${
                isVideoOn
                  ? "bg-pink-50 border-pink-300 text-pink-600 shadow-[0_0_14px_rgba(236,72,153,0.25)]"
                  : "bg-white hover:bg-slate-50 border-slate-200/80 text-slate-700 hover:text-slate-900"
              }`}
              title={isVideoOn ? "Turn off camera" : "Turn on camera"}
              aria-label={isVideoOn ? "Turn off camera" : "Turn on camera"}
            >
              <Camera className="w-5 h-5" />
            </button>
          </div>
        </div>
      </div>

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          1. THREE-DOT SETTINGS SHEET (Light Theme UI)
          Options: 1. Language | 2. Thinking Levels | 3. Voices
          ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      <AnimatePresence>
        {showSettingsMenu && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[120] bg-slate-900/40 backdrop-blur-sm flex items-end sm:items-center justify-center p-3"
            onClick={() => setShowSettingsMenu(false)}
          >
            <motion.div
              initial={{ y: 80, scale: 0.95 }}
              animate={{ y: 0, scale: 1 }}
              exit={{ y: 80, scale: 0.95 }}
              transition={{ type: "spring", damping: 25, stiffness: 350 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-3xl bg-white border border-slate-200 p-5 shadow-[0_20px_50px_rgba(15,23,42,0.18)] text-slate-800 flex flex-col gap-4 max-h-[85vh] overflow-y-auto"
            >
              {/* Header */}
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <Sliders className="w-4 h-4 text-blue-600" />
                  <h3 className="text-base font-bold text-slate-900">
                    {activeSettingsTab === "menu" && "Adi Live Settings"}
                    {activeSettingsTab === "language" && "Select Spoken Language"}
                    {activeSettingsTab === "thinking" && "Thinking Levels"}
                    {activeSettingsTab === "voices" && "Adi AI Voices"}
                  </h3>
                </div>
                <div className="flex items-center gap-1.5">
                  {activeSettingsTab !== "menu" && (
                    <button
                      onClick={() => setActiveSettingsTab("menu")}
                      className="px-2.5 py-1 text-xs font-medium text-blue-600 hover:text-blue-700 bg-blue-50 rounded-lg"
                    >
                      Back
                    </button>
                  )}
                  <button
                    onClick={() => setShowSettingsMenu(false)}
                    className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-500 hover:text-slate-800"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* TAB: MAIN MENU */}
              {activeSettingsTab === "menu" && (
                <div className="flex flex-col gap-2.5">
                  {/* Option 1: Language */}
                  <button
                    onClick={() => setActiveSettingsTab("language")}
                    className="w-full p-3.5 rounded-2xl bg-slate-50 hover:bg-slate-100 border border-slate-200/70 flex items-center justify-between transition-colors text-left"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-blue-100 flex items-center justify-center text-blue-600">
                        <Globe className="w-5 h-5" />
                      </div>
                      <div>
                        <p className="text-sm font-semibold text-slate-900">1. Language</p>
                        <p className="text-xs text-slate-500">
                          {selectedLanguage === "Auto Detect" ? "Auto Detect Language" : selectedLanguage}
                        </p>
                      </div>
                    </div>
                    <span className="text-xs font-medium text-blue-600 bg-blue-50 px-2 py-1 rounded-md">
                      Change
                    </span>
                  </button>

                  {/* Option 2: Thinking Levels */}
                  <button
                    onClick={() => setActiveSettingsTab("thinking")}
                    className="w-full p-3.5 rounded-2xl bg-slate-50 hover:bg-slate-100 border border-slate-200/70 flex items-center justify-between transition-colors text-left"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-purple-100 flex items-center justify-center text-purple-600">
                        <Brain className="w-5 h-5" />
                      </div>
                      <div>
                        <p className="text-sm font-semibold text-slate-900">2. Thinking Levels</p>
                        <p className="text-xs text-slate-500">
                          {adiEngine !== "gemini"
                            ? (thinkingLevel === "standard"
                                ? "Fast (Adi Astra 2.2 Live)"
                                : "High (Adi Astra 2.5 Live Extended)")
                            : (thinkingLevel === "standard"
                                ? "Fast (Gemini 4.2 Live)"
                                : "High (Gemini 4.2 Live Extended Deep)")}
                        </p>
                      </div>
                    </div>
                    <span className="text-xs font-medium text-purple-600 bg-purple-50 px-2 py-1 rounded-md">
                      Change
                    </span>
                  </button>

                  {/* Option 3: Voices */}
                  <button
                    onClick={() => setActiveSettingsTab("voices")}
                    className="w-full p-3.5 rounded-2xl bg-slate-50 hover:bg-slate-100 border border-slate-200/70 flex items-center justify-between transition-colors text-left"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-pink-100 flex items-center justify-center text-pink-600">
                        <Volume2 className="w-5 h-5" />
                      </div>
                      <div>
                        <p className="text-sm font-semibold text-slate-900">3. Voices</p>
                        <p className="text-xs text-slate-500">
                          Voice: {selectedVoice}
                        </p>
                      </div>
                    </div>
                    <span className="text-xs font-medium text-pink-600 bg-pink-50 px-2 py-1 rounded-md">
                      Change
                    </span>
                  </button>

                  {/* Option 4: Memories */}
                  <button
                    onClick={() => {
                      const next = !memoriesEnabled;
                      setMemoriesEnabled(next);
                      memoriesEnabledRef.current = next;
                      try {
                        localStorage.setItem("adi_reference_memories", String(next));
                      } catch {}
                      if (!isTerminatedRef.current && wsRef.current && hasStarted) {
                        connectLiveAPI();
                      }
                    }}
                    className="w-full p-3.5 rounded-2xl bg-slate-50 hover:bg-slate-100 border border-slate-200/70 flex items-center justify-between transition-colors text-left"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-emerald-100 flex items-center justify-center text-emerald-600">
                        <Sparkles className="w-5 h-5" />
                      </div>
                      <div>
                        <p className="text-sm font-semibold text-slate-900">4. Memories</p>
                        <p className="text-xs text-slate-500">
                          {memoriesEnabled ? "Using & saving personal memories" : "Memories disabled in Live Call"}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`text-xs font-semibold px-2.5 py-1 rounded-md ${
                        memoriesEnabled ? "bg-emerald-100 text-emerald-700" : "bg-slate-200 text-slate-600"
                      }`}
                    >
                      {memoriesEnabled ? "On" : "Off"}
                    </span>
                  </button>

                  {/* Disconnect Option */}
                  <button
                    onClick={() => {
                      setShowSettingsMenu(false);
                      handleEndCall();
                    }}
                    className="w-full mt-2 py-3 rounded-2xl bg-red-50 hover:bg-red-100 text-red-600 border border-red-200 text-xs font-bold flex items-center justify-center gap-2 active:scale-95 transition-all"
                  >
                    <PhoneOff className="w-4 h-4" />
                    <span>Disconnect Call</span>
                  </button>
                </div>
              )}

              {/* TAB: 1. LANGUAGE */}
              {activeSettingsTab === "language" && (
                <div className="flex flex-col gap-3">
                  {/* Search input */}
                  <div className="relative">
                    <Search className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
                    <input
                      type="text"
                      value={languageSearch}
                      onChange={(e) => setLanguageSearch(e.target.value)}
                      placeholder="Search language..."
                      className="w-full pl-9 pr-3 py-2 bg-slate-100 rounded-xl text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5 max-h-[300px] overflow-y-auto pr-1">
                    {filteredLanguages.map((l) => (
                      <button
                        key={l.id}
                        onClick={() => {
                          setSelectedLanguage(l.id);
                          onLanguageChange?.(l.id);
                          setActiveSettingsTab("menu");
                        }}
                        className={`w-full px-3.5 py-2.5 rounded-xl border text-xs font-medium flex items-center justify-between transition-colors ${
                          selectedLanguage === l.id
                            ? "bg-blue-50 border-blue-400 text-blue-700"
                            : "bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700"
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <span>{l.emoji || "🌐"}</span>
                          <span>{l.name}</span>
                          <span className="text-slate-400 text-[11px]">({l.native})</span>
                        </div>
                        {selectedLanguage === l.id && <Check className="w-4 h-4 text-blue-600" />}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* TAB: 2. THINKING LEVELS */}
              {activeSettingsTab === "thinking" && (
                <div className="flex flex-col gap-2.5">
                  <p className="text-xs text-slate-500 mb-1">
                    {adiEngine !== "gemini"
                      ? "Select Live Call reasoning model (powered by Adi Astra 1.0 Voice & combined LLMs):"
                      : "Select reasoning engine for your Live conversation:"}
                  </p>

                  {/* Level a: Fast */}
                  <button
                    onClick={() => {
                      setThinkingLevel("standard");
                      setActiveSettingsTab("menu");
                    }}
                    className={`w-full p-4 rounded-2xl border text-left flex items-start justify-between transition-all ${
                      thinkingLevel === "standard"
                        ? "bg-blue-50 border-blue-400 shadow-sm"
                        : "bg-slate-50 hover:bg-slate-100 border-slate-200"
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold text-slate-900">a. Fast</span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-600 text-white">
                          {adiEngine !== "gemini" ? "Adi Astra 2.2 Live" : "Gemini 4.2 Live"}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 mt-1">
                        {adiEngine !== "gemini"
                          ? "Ultra-low latency duplex voice & live camera replies (adi-astra-2.2-live). Powered by combined LLMs & Adi Astra 1.0 Voice."
                          : "Ultra-low latency, fluid interruptions, lightning fast conversational replies."}
                      </p>
                    </div>
                    {thinkingLevel === "standard" && <Check className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />}
                  </button>

                  {/* Level b: High */}
                  <button
                    onClick={() => {
                      setThinkingLevel("extended");
                      setActiveSettingsTab("menu");
                    }}
                    className={`w-full p-4 rounded-2xl border text-left flex items-start justify-between transition-all ${
                      thinkingLevel === "extended"
                        ? "bg-purple-50 border-purple-400 shadow-sm"
                        : "bg-slate-50 hover:bg-slate-100 border-slate-200"
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold text-slate-900">b. High</span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-gradient-to-r from-purple-600 to-pink-600 text-white">
                          {adiEngine !== "gemini" ? "Adi Astra 2.5 Live Extended Thinking" : "Gemini 4.2 Live Extended Deep"}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 mt-1">
                        {adiEngine !== "gemini"
                          ? "Deeper reasoning, STEM & complex analysis in live calls (adi-astra-2.5-live-extended). Powered by combined LLMs & Adi Astra 1.0 Voice."
                          : "Deep multi-step reasoning, complex STEM / logic thinking during live voice."}
                      </p>
                    </div>
                    {thinkingLevel === "extended" && <Check className="w-5 h-5 text-purple-600 shrink-0 mt-0.5" />}
                  </button>
                </div>
              )}

              {/* TAB: 3. VOICES */}
              {activeSettingsTab === "voices" && (
                <div className="flex flex-col gap-2">
                  <p className="text-xs text-slate-500 mb-1">
                    Choose the vocal identity for Adi AI:
                  </p>
                  <div className="grid grid-cols-1 gap-2">
                    {SUPPORTED_VOICES.map((v) => (
                      <button
                        key={v.id}
                        onClick={() => {
                          setSelectedVoice(v.id);
                          onVoiceChange?.(v.id);
                          setActiveSettingsTab("menu");
                        }}
                        className={`w-full p-3 rounded-2xl border flex items-center justify-between transition-all text-left ${
                          selectedVoice === v.id
                            ? "bg-pink-50 border-pink-400 text-pink-900 shadow-sm"
                            : "bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-800"
                        }`}
                      >
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-bold text-slate-900">{v.name}</span>
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-pink-100 text-pink-700">
                              {v.personality}
                            </span>
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-200/80 text-slate-700">
                              {v.gender}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 mt-0.5">{v.desc}</p>
                        </div>
                        {selectedVoice === v.id && <Check className="w-5 h-5 text-pink-600" />}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          2. TRANSCRIPT MODAL (Opened via Spark Icon)
          Shows text of conversation and AI responses
          ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      <AnimatePresence>
        {showTranscriptModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[120] bg-slate-900/40 backdrop-blur-sm flex items-end sm:items-center justify-center p-3"
            onClick={() => setShowTranscriptModal(false)}
          >
            <motion.div
              initial={{ y: 80, scale: 0.95 }}
              animate={{ y: 0, scale: 1 }}
              exit={{ y: 80, scale: 0.95 }}
              transition={{ type: "spring", damping: 25, stiffness: 350 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-3xl bg-white border border-slate-200 p-5 shadow-[0_20px_50px_rgba(15,23,42,0.18)] text-slate-800 flex flex-col gap-4 max-h-[80vh]"
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-pink-500" />
                  <h3 className="text-base font-bold text-slate-900">Live AI Transcript</h3>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={copyTranscriptToClipboard}
                    className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs flex items-center gap-1"
                    title="Copy transcript"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>{copiedTranscript ? "Copied!" : "Copy"}</span>
                  </button>
                  <button
                    onClick={() => setShowTranscriptModal(false)}
                    className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-500 hover:text-slate-800"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Conversation turns list */}
              <div className="flex-1 overflow-y-auto pr-1 flex flex-col gap-3 min-h-[200px]">
                {transcriptTurns.length === 0 && !currentAiTurn && (
                  <div className="flex-1 flex flex-col items-center justify-center text-slate-400 py-10">
                    <FileText className="w-8 h-8 mb-2 opacity-50" />
                    <p className="text-xs font-medium">No live transcript yet.</p>
                    <p className="text-[11px] text-slate-400 mt-1">
                      Speak with Adi AI to see responses in real time.
                    </p>
                  </div>
                )}

                {transcriptTurns.map((turn, idx) => (
                  <div
                    key={idx}
                    className={`p-3 rounded-2xl text-xs ${
                      turn.role === "user"
                        ? "bg-blue-50 text-blue-950 border border-blue-100 self-end max-w-[85%]"
                        : "bg-slate-50 text-slate-900 border border-slate-200/80 self-start max-w-[90%]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="font-bold text-[11px] text-slate-500">
                        {turn.role === "user" ? "You" : "Adi AI"}
                      </span>
                      <span className="text-[10px] text-slate-400">{turn.time}</span>
                    </div>
                    <p className="leading-relaxed whitespace-pre-wrap">{turn.text}</p>
                  </div>
                ))}

                {/* Streaming Current Turn */}
                {currentAiTurn && (
                  <div className="p-3 rounded-2xl text-xs bg-slate-50 border border-purple-200/80 self-start max-w-[90%] animate-pulse">
                    <div className="flex items-center gap-1.5 mb-1">
                      <span className="font-bold text-[11px] text-purple-600">Adi AI (Speaking)</span>
                    </div>
                    <p className="leading-relaxed whitespace-pre-wrap text-slate-800">{currentAiTurn}</p>
                  </div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

export default React.memo(LiveCallComponent);
