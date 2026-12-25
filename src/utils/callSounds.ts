/**
 * Original futuristic harmonic audio cues for Adi AI Live Call mode.
 * Synthesized cleanly with the Web Audio API — zero external asset fetches, zero startup lag.
 * Includes overlap protection, safe autoplay unlocking, shared AudioContext reuse,
 * and a persisted Sound Effects on/off preference.
 */

const CALL_SOUNDS_STORAGE_KEY = "adi_live_call_sounds_enabled";

let sharedAudioCtx: AudioContext | null = null;
let activeChimeGain: GainNode | null = null;
let activeChimeTimer: ReturnType<typeof setTimeout> | null = null;

export function isLiveCallSoundsEnabled(): boolean {
  try {
    return localStorage.getItem(CALL_SOUNDS_STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
}

export function setLiveCallSoundsEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(CALL_SOUNDS_STORAGE_KEY, enabled ? "true" : "false");
  } catch {}
}

/**
 * Returns or lazily creates the shared Web Audio context for UI chimes.
 */
export function getSharedCallAudioContext(): AudioContext | null {
  try {
    if (typeof window === "undefined") return null;
    if (!sharedAudioCtx || sharedAudioCtx.state === "closed") {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtx) {
        sharedAudioCtx = new AudioCtx();
      }
    }
    if (sharedAudioCtx && sharedAudioCtx.state === "suspended") {
      sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

/**
 * Synchronously unlocks Web Audio playback inside a user gesture (e.g., tapping Live Call)
 * so chimes and session audio start immediately without autoplay delays.
 */
export function unlockCallAudio(): void {
  const ctx = getSharedCallAudioContext();
  if (!ctx) return;
  try {
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    const buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    src.start(0);
  } catch {}
}

/**
 * Smoothly cancels any currently playing chime to avoid overlapping audio on rapid open/close.
 */
function cancelActiveChime(ctx: AudioContext): void {
  if (activeChimeTimer) {
    clearTimeout(activeChimeTimer);
    activeChimeTimer = null;
  }
  if (activeChimeGain) {
    const prevGain = activeChimeGain;
    activeChimeGain = null;
    try {
      const t = ctx.currentTime;
      prevGain.gain.cancelScheduledValues(t);
      prevGain.gain.setValueAtTime(Math.max(0.0001, prevGain.gain.value), t);
      prevGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.035);
      setTimeout(() => {
        try {
          prevGain.disconnect();
        } catch {}
      }, 60);
    } catch {}
  }
}

function createStereoPannerSafe(ctx: AudioContext, pan: number): AudioNode | null {
  try {
    if (typeof ctx.createStereoPanner === "function") {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan));
      return p;
    }
  } catch {}
  return null;
}

/**
 * Plays a polished 620 ms rising activation chime when Live Call genuinely connects.
 * Respects user Sound Effects preference and never overlaps a previous chime.
 */
export function playCallStartSound(): void {
  if (!isLiveCallSoundsEnabled()) return;
  const ctx = getSharedCallAudioContext();
  if (!ctx) return;

  cancelActiveChime(ctx);

  const now = ctx.currentTime + 0.015;
  const masterGain = ctx.createGain();
  masterGain.gain.setValueAtTime(0.0001, now);
  masterGain.gain.exponentialRampToValueAtTime(0.24, now + 0.045);
  masterGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.68);
  masterGain.connect(ctx.destination);
  activeChimeGain = masterGain;

  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(1400, now);
  filter.frequency.exponentialRampToValueAtTime(4200, now + 0.24);
  filter.frequency.exponentialRampToValueAtTime(2200, now + 0.62);
  filter.connect(masterGain);

  // Layer 1: Warm grounding harmonic fifth (D4 -> A4 bloom)
  const bassOsc = ctx.createOscillator();
  const bassGain = ctx.createGain();
  bassOsc.type = "sine";
  bassOsc.frequency.setValueAtTime(293.66, now); // D4
  bassOsc.frequency.exponentialRampToValueAtTime(440.0, now + 0.2); // A4
  bassGain.gain.setValueAtTime(0.0001, now);
  bassGain.gain.exponentialRampToValueAtTime(0.36, now + 0.05);
  bassGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.48);
  bassOsc.connect(bassGain);
  bassGain.connect(filter);
  bassOsc.start(now);
  bassOsc.stop(now + 0.5);

  // Layer 2: Primary rising voice (F#5 -> A5, slightly left)
  const osc1 = ctx.createOscillator();
  const osc1Gain = ctx.createGain();
  osc1.type = "sine";
  osc1.frequency.setValueAtTime(739.99, now + 0.03); // F#5
  osc1.frequency.exponentialRampToValueAtTime(880.0, now + 0.19); // A5
  osc1Gain.gain.setValueAtTime(0.0001, now + 0.03);
  osc1Gain.gain.exponentialRampToValueAtTime(0.58, now + 0.075);
  osc1Gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.56);
  const panL = createStereoPannerSafe(ctx, -0.22);
  osc1.connect(osc1Gain);
  if (panL) {
    osc1Gain.connect(panL);
    panL.connect(filter);
  } else {
    osc1Gain.connect(filter);
  }
  osc1.start(now + 0.03);
  osc1.stop(now + 0.58);

  // Layer 3: Airy shimmer harmonic (C#6 -> D6, slightly right)
  const osc2 = ctx.createOscillator();
  const osc2Gain = ctx.createGain();
  osc2.type = "triangle";
  osc2.frequency.setValueAtTime(1108.73, now + 0.09); // C#6
  osc2.frequency.exponentialRampToValueAtTime(1174.66, now + 0.25); // D6
  osc2Gain.gain.setValueAtTime(0.0001, now + 0.09);
  osc2Gain.gain.exponentialRampToValueAtTime(0.3, now + 0.13);
  osc2Gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.62);
  const panR = createStereoPannerSafe(ctx, 0.24);
  osc2.connect(osc2Gain);
  if (panR) {
    osc2Gain.connect(panR);
    panR.connect(filter);
  } else {
    osc2Gain.connect(filter);
  }
  osc2.start(now + 0.09);
  osc2.stop(now + 0.64);

  activeChimeTimer = setTimeout(() => {
    if (activeChimeGain === masterGain) activeChimeGain = null;
    try {
      masterGain.disconnect();
    } catch {}
  }, 720);
}

/**
 * Plays a gentle 520 ms descending deactivation tone when ending an active Live Call.
 */
export function playCallEndSound(): void {
  if (!isLiveCallSoundsEnabled()) return;
  const ctx = getSharedCallAudioContext();
  if (!ctx) return;

  cancelActiveChime(ctx);

  const now = ctx.currentTime + 0.01;
  const masterGain = ctx.createGain();
  masterGain.gain.setValueAtTime(0.0001, now);
  masterGain.gain.exponentialRampToValueAtTime(0.2, now + 0.03);
  masterGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.56);
  masterGain.connect(ctx.destination);
  activeChimeGain = masterGain;

  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(2800, now);
  filter.frequency.exponentialRampToValueAtTime(900, now + 0.52);
  filter.connect(masterGain);

  // Layer 1: Soft falling fifth (A5 -> E5)
  const osc1 = ctx.createOscillator();
  const osc1Gain = ctx.createGain();
  osc1.type = "sine";
  osc1.frequency.setValueAtTime(880.0, now); // A5
  osc1.frequency.exponentialRampToValueAtTime(659.25, now + 0.22); // E5
  osc1Gain.gain.setValueAtTime(0.0001, now);
  osc1Gain.gain.exponentialRampToValueAtTime(0.54, now + 0.03);
  osc1Gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.44);
  osc1.connect(osc1Gain);
  osc1Gain.connect(filter);
  osc1.start(now);
  osc1.stop(now + 0.46);

  // Layer 2: Grounding resolution (D5 -> A4)
  const osc2 = ctx.createOscillator();
  const osc2Gain = ctx.createGain();
  osc2.type = "sine";
  osc2.frequency.setValueAtTime(587.33, now + 0.08); // D5
  osc2.frequency.exponentialRampToValueAtTime(440.0, now + 0.34); // A4
  osc2Gain.gain.setValueAtTime(0.0001, now + 0.08);
  osc2Gain.gain.exponentialRampToValueAtTime(0.45, now + 0.115);
  osc2Gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.52);
  osc2.connect(osc2Gain);
  osc2Gain.connect(filter);
  osc2.start(now + 0.08);
  osc2.stop(now + 0.54);

  activeChimeTimer = setTimeout(() => {
    if (activeChimeGain === masterGain) activeChimeGain = null;
    try {
      masterGain.disconnect();
    } catch {}
  }, 600);
}

/**
 * Subtle tactile feedback tone for mute / hold toggles.
 */
export function playCallStateBeep(isPositive: boolean, targetCtx?: AudioContext | null): void {
  if (!isLiveCallSoundsEnabled()) return;
  const ctx = targetCtx && targetCtx.state !== "closed" ? targetCtx : getSharedCallAudioContext();
  if (!ctx) return;

  if (ctx.state === "suspended") {
    ctx.resume().catch(() => {});
  }

  const now = ctx.currentTime + 0.005;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = "sine";
  osc.frequency.setValueAtTime(isPositive ? 620 : 440, now);
  osc.frequency.exponentialRampToValueAtTime(isPositive ? 920 : 310, now + 0.075);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.075, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.095);
}
