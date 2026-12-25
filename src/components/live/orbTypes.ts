export type AstraLiveOrbState =
  | "connecting"
  | "listening"
  | "user_speaking"
  | "thinking"
  | "speaking"
  | "hold"
  | "muted"
  | "reconnecting"
  | "error";

export interface LiveAudioFrame {
  /** Noise-gated normalized overall reactive energy [0..1] */
  energy: number;
  /** Noise-gated microphone energy [0..1] (0 when muted/hold) */
  micEnergy: number;
  /** AI output audio energy [0..1] (0 when on hold) */
  aiEnergy: number;
  /** Smoothed low-frequency energy [0..1] */
  bass: number;
  /** Smoothed mid-frequency vocal energy [0..1] */
  mid: number;
  /** Smoothed high-frequency brilliance energy [0..1] */
  treble: number;
  /** Current normalized spectrum bins for organic volumetric modulation (32 bins) */
  spectrum: Float32Array;
  /** True when live Web Audio analyser produced non-zero real data */
  hasLiveSignal: boolean;
}

export interface OrbStateConfig {
  label: string;
  speed: number;
  morphAmp: number;
  brightness: number;
  scaleBias: number;
  internalFlow: number;
  rippleStrength: number;
  particleSpeed: number;
  particleOpacity: number;
  /** 0..1 convergence (higher tightens internal energy toward center for thinking) */
  converge: number;
  /** 0..1 magenta secondary energy prominence */
  magentaMix: number;
  /** 0..1 subtle golden highlight intensity (kept sparing) */
  goldMix: number;
  /** 0..1 color saturation multiplier */
  saturation: number;
  /** Primary accent category */
  accent: "calm" | "mic" | "think" | "ai" | "hold" | "muted" | "reconnect" | "error";
}

// Official Adi AI brand palette
export const LIVE_BRAND = {
  deepNavy: "#07112B",
  sapphire: "#0B246A",
  blue: "#1768F5",
  cyan: "#35C9FF",
  violet: "#6339E9",
  magenta: "#D72BBD",
  gold: "#F5A52A",
  mutedSlate: "#64748B",
} as const;

export const ORB_STATE_CONFIGS: Record<AstraLiveOrbState, OrbStateConfig> = {
  connecting: {
    label: "Connecting",
    speed: 0.56,
    morphAmp: 0.58,
    brightness: 0.92,
    scaleBias: -0.05,
    internalFlow: 0.72,
    rippleStrength: 0.25,
    particleSpeed: 0.75,
    particleOpacity: 0.58,
    converge: 0.28,
    magentaMix: 0.28,
    goldMix: 0.08,
    saturation: 1.0,
    accent: "calm",
  },
  listening: {
    label: "Listening",
    speed: 0.46,
    morphAmp: 0.62,
    brightness: 0.98,
    scaleBias: 0.0,
    internalFlow: 0.70,
    rippleStrength: 0.24,
    particleSpeed: 0.44,
    particleOpacity: 0.46,
    converge: 0.02,
    magentaMix: 0.34,
    goldMix: 0.09,
    saturation: 1.06,
    accent: "calm",
  },
  user_speaking: {
    label: "Listening to you",
    speed: 0.84,
    morphAmp: 0.98,
    brightness: 1.04,
    scaleBias: 0.035,
    internalFlow: 1.10,
    rippleStrength: 0.68,
    particleSpeed: 0.86,
    particleOpacity: 0.62,
    converge: -0.06,
    magentaMix: 0.46,
    goldMix: 0.11,
    saturation: 1.12,
    accent: "mic",
  },
  thinking: {
    label: "Thinking",
    speed: 0.72,
    morphAmp: 0.90,
    brightness: 1.02,
    scaleBias: -0.02,
    internalFlow: 1.20,
    rippleStrength: 0.32,
    particleSpeed: 0.90,
    particleOpacity: 0.58,
    converge: 0.36,
    magentaMix: 0.50,
    goldMix: 0.11,
    saturation: 1.12,
    accent: "think",
  },
  speaking: {
    label: "Adi is speaking",
    speed: 0.92,
    morphAmp: 1.06,
    brightness: 1.08,
    scaleBias: 0.045,
    internalFlow: 1.28,
    rippleStrength: 0.74,
    particleSpeed: 0.90,
    particleOpacity: 0.66,
    converge: -0.08,
    magentaMix: 0.56,
    goldMix: 0.16,
    saturation: 1.16,
    accent: "ai",
  },
  hold: {
    label: "On hold",
    speed: 0.14,
    morphAmp: 0.24,
    brightness: 0.52,
    scaleBias: -0.05,
    internalFlow: 0.24,
    rippleStrength: 0.0,
    particleSpeed: 0.1,
    particleOpacity: 0.14,
    converge: 0.16,
    magentaMix: 0.12,
    goldMix: 0.0,
    saturation: 0.62,
    accent: "hold",
  },
  muted: {
    label: "Mic muted",
    speed: 0.28,
    morphAmp: 0.38,
    brightness: 0.72,
    scaleBias: -0.02,
    internalFlow: 0.42,
    rippleStrength: 0.04,
    particleSpeed: 0.2,
    particleOpacity: 0.22,
    converge: 0.08,
    magentaMix: 0.18,
    goldMix: 0.02,
    saturation: 0.76,
    accent: "muted",
  },
  reconnecting: {
    label: "Reconnecting",
    speed: 0.62,
    morphAmp: 0.6,
    brightness: 0.8,
    scaleBias: -0.03,
    internalFlow: 0.76,
    rippleStrength: 0.28,
    particleSpeed: 0.65,
    particleOpacity: 0.42,
    converge: 0.24,
    magentaMix: 0.24,
    goldMix: 0.08,
    saturation: 0.86,
    accent: "reconnect",
  },
  error: {
    label: "Error",
    speed: 0.18,
    morphAmp: 0.26,
    brightness: 0.6,
    scaleBias: -0.04,
    internalFlow: 0.28,
    rippleStrength: 0.0,
    particleSpeed: 0.14,
    particleOpacity: 0.16,
    converge: 0.18,
    magentaMix: 0.3,
    goldMix: 0.12,
    saturation: 0.7,
    accent: "error",
  },
};

export function resolveOrbState(params: {
  status:
    | "initializing"
    | "connecting"
    | "listening"
    | "user_speaking"
    | "thinking"
    | "speaking"
    | "error"
    | "reconnecting";
  isCallOnHold: boolean;
  isMicOn: boolean;
  isThinking: boolean;
  isSpeaking: boolean;
}): AstraLiveOrbState {
  if (params.isCallOnHold) return "hold";
  if (params.status === "error") return "error";
  if (params.status === "initializing" || params.status === "connecting") return "connecting";
  if (params.status === "reconnecting") return "reconnecting";
  if (params.isSpeaking || params.status === "speaking") return "speaking";
  if (params.isThinking || params.status === "thinking") return "thinking";
  if (!params.isMicOn) return "muted";
  if (params.status === "user_speaking") return "user_speaking";
  return "listening";
}

export function createLiveAudioFrame(): LiveAudioFrame {
  return {
    energy: 0,
    micEnergy: 0,
    aiEnergy: 0,
    bass: 0,
    mid: 0,
    treble: 0,
    spectrum: new Float32Array(32),
    hasLiveSignal: false,
  };
}

/**
 * Samples real Web Audio AnalyserNodes into a reusable LiveAudioFrame without GC churn.
 * Applies a subtle noise gate to microphone input so ambient room hiss doesn't jitter the orb.
 * Never fabricates random audio data.
 */
export function updateLiveAudioFrame(params: {
  frame: LiveAudioFrame;
  micAnalyser: AnalyserNode | null;
  aiAnalyser: AnalyserNode | null;
  micBuf: Uint8Array<ArrayBuffer>;
  aiBuf: Uint8Array<ArrayBuffer>;
  isMicOn: boolean;
  isCallOnHold: boolean;
  dt: number;
}): void {
  const { frame, micAnalyser, aiAnalyser, micBuf, aiBuf, isMicOn, isCallOnHold, dt } = params;

  let rawMic = 0;
  let rawAi = 0;
  let rawBass = 0;
  let rawMid = 0;
  let rawTreble = 0;
  let hasSignal = false;

  const smoothRate = 1 - Math.exp(-Math.min(0.08, dt) * 14);
  const decayRate = 1 - Math.exp(-Math.min(0.08, dt) * 7.2);

  if (!isCallOnHold && aiAnalyser) {
    try {
      aiAnalyser.getByteFrequencyData(aiBuf);
      let sum = 0;
      let bassSum = 0;
      let midSum = 0;
      let trebleSum = 0;
      const len = aiBuf.length;
      for (let i = 0; i < len; i++) {
        const v = aiBuf[i] / 255;
        sum += v;
        if (i < 8) bassSum += v;
        else if (i < 26) midSum += v;
        else if (i < 52) trebleSum += v;
      }
      const avg = sum / Math.max(1, len);
      rawAi = avg > 0.014 ? Math.min(1, (avg - 0.014) * 2.6) : 0;
      if (rawAi > 0.01) {
        hasSignal = true;
        rawBass = Math.min(1, (bassSum / 8) * 1.9);
        rawMid = Math.min(1, (midSum / 18) * 2.25);
        rawTreble = Math.min(1, (trebleSum / 26) * 2.45);
        for (let b = 0; b < 32; b++) {
          const v = aiBuf[Math.min(len - 1, b * 2)] / 255;
          frame.spectrum[b] = frame.spectrum[b] + (v - frame.spectrum[b]) * 0.32;
        }
      }
    } catch {
      rawAi = 0;
    }
  }

  if (!isCallOnHold && isMicOn && micAnalyser) {
    try {
      micAnalyser.getByteFrequencyData(micBuf);
      let sum = 0;
      let bassSum = 0;
      let midSum = 0;
      let trebleSum = 0;
      const len = micBuf.length;
      for (let i = 0; i < len; i++) {
        const v = micBuf[i] / 255;
        sum += v;
        if (i < 8) bassSum += v;
        else if (i < 26) midSum += v;
        else if (i < 52) trebleSum += v;
      }
      const avg = sum / Math.max(1, len);
      const gated = avg > 0.048 ? Math.min(1, (avg - 0.048) * 2.85) : 0;
      rawMic = gated;
      if (gated > rawAi) {
        hasSignal = true;
        rawBass = Math.min(1, Math.max(rawBass, (bassSum / 8) * 1.95));
        rawMid = Math.min(1, Math.max(rawMid, (midSum / 18) * 2.35));
        rawTreble = Math.min(1, Math.max(rawTreble, (trebleSum / 26) * 2.35));
        for (let b = 0; b < 32; b++) {
          const v = Math.max(0, micBuf[Math.min(len - 1, b * 2)] / 255 - 0.05) * 1.25;
          frame.spectrum[b] = frame.spectrum[b] + (Math.min(1, v) - frame.spectrum[b]) * 0.28;
        }
      }
    } catch {
      rawMic = 0;
    }
  }

  if (!hasSignal) {
    for (let b = 0; b < 32; b++) {
      frame.spectrum[b] *= 1 - decayRate;
    }
  }

  const targetEnergy = isCallOnHold ? 0 : Math.min(1, Math.max(rawAi * 1.1, rawMic));
  frame.micEnergy += (rawMic - frame.micEnergy) * (rawMic > frame.micEnergy ? smoothRate : decayRate);
  frame.aiEnergy += (rawAi - frame.aiEnergy) * (rawAi > frame.aiEnergy ? smoothRate : decayRate);
  frame.energy += (targetEnergy - frame.energy) * (targetEnergy > frame.energy ? smoothRate : decayRate);
  frame.bass += (rawBass - frame.bass) * (rawBass > frame.bass ? smoothRate : decayRate);
  frame.mid += (rawMid - frame.mid) * (rawMid > frame.mid ? smoothRate : decayRate);
  frame.treble += (rawTreble - frame.treble) * (rawTreble > frame.treble ? smoothRate : decayRate);
  frame.hasLiveSignal = hasSignal;
}

/** Detects software WebGL renderers (SwiftShader, llvmpipe, WARP) for pixel-ratio tuning only. */
export function detectSoftwareWebGL(): boolean {
  if (typeof document === "undefined") return false;
  try {
    const probe = document.createElement("canvas");
    const gl = probe.getContext("webgl") || probe.getContext("experimental-webgl");
    if (!gl) return true;
    const wgl = gl as WebGLRenderingContext;
    const ext = wgl.getExtension("WEBGL_debug_renderer_info");
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : wgl.RENDERER;
    const gpu = String(wgl.getParameter(param) || "");
    wgl.getExtension("WEBGL_lose_context")?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}
