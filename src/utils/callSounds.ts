/**
 * Modern starting and ending harmonic sound chimes for Adi AI Live Call mode
 * Inspired by OpenAI Advanced Voice and Google Gemini Live audio chimes.
 * Synthesized using the Web Audio API with zero external dependencies and zero latency.
 */

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  try {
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
  } catch (e) {
    return null;
  }
}

/**
 * Synchronously unlocks Web Audio playback inside a user gesture before async mic setup.
 */
export function unlockCallAudio(): void {
  const ctx = getAudioContext();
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
 * Modern ascending dual-harmonic chime when Live Call starts and connects.
 * Clean, futuristic, warm and uplifting.
 */
export function playCallStartSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime + 0.02;

  // Master gain
  const masterGain = ctx.createGain();
  masterGain.gain.setValueAtTime(0.22, now);
  masterGain.gain.exponentialRampToValueAtTime(0.001, now + 0.85);
  masterGain.connect(ctx.destination);

  // Soft low-pass filter for smooth warmth
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(3200, now);
  filter.connect(masterGain);

  // Note 1: First chord (C#5 -> E5 harmonic)
  const osc1 = ctx.createOscillator();
  const osc1Gain = ctx.createGain();
  osc1.type = "sine";
  osc1.frequency.setValueAtTime(554.37, now); // C#5
  osc1.frequency.exponentialRampToValueAtTime(659.25, now + 0.18); // E5

  osc1Gain.gain.setValueAtTime(0.001, now);
  osc1Gain.gain.exponentialRampToValueAtTime(0.7, now + 0.05);
  osc1Gain.gain.exponentialRampToValueAtTime(0.001, now + 0.65);

  osc1.connect(osc1Gain);
  osc1Gain.connect(filter);
  osc1.start(now);
  osc1.stop(now + 0.66);

  // Note 2: Higher shimmer bell (A5 -> B5 -> C#6)
  const osc2 = ctx.createOscillator();
  const osc2Gain = ctx.createGain();
  osc2.type = "sine";
  osc2.frequency.setValueAtTime(880.0, now + 0.06); // A5
  osc2.frequency.exponentialRampToValueAtTime(1108.73, now + 0.22); // C#6

  osc2Gain.gain.setValueAtTime(0.001, now + 0.06);
  osc2Gain.gain.exponentialRampToValueAtTime(0.85, now + 0.1);
  osc2Gain.gain.exponentialRampToValueAtTime(0.001, now + 0.8);

  osc2.connect(osc2Gain);
  osc2Gain.connect(filter);
  osc2.start(now + 0.06);
  osc2.stop(now + 0.82);

  // Note 3: Pristine crystalline harmonic sparkle
  const osc3 = ctx.createOscillator();
  const osc3Gain = ctx.createGain();
  osc3.type = "triangle";
  osc3.frequency.setValueAtTime(1318.51, now + 0.12); // E6
  osc3.frequency.exponentialRampToValueAtTime(1661.22, now + 0.28); // G#6

  osc3Gain.gain.setValueAtTime(0.001, now + 0.12);
  osc3Gain.gain.exponentialRampToValueAtTime(0.35, now + 0.16);
  osc3Gain.gain.exponentialRampToValueAtTime(0.001, now + 0.7);

  osc3.connect(osc3Gain);
  osc3Gain.connect(filter);
  osc3.start(now + 0.12);
  osc3.stop(now + 0.72);

  // Warm sub-bass cushion (110 Hz)
  const subOsc = ctx.createOscillator();
  const subGain = ctx.createGain();
  subOsc.type = "sine";
  subOsc.frequency.setValueAtTime(110.0, now);

  subGain.gain.setValueAtTime(0.001, now);
  subGain.gain.exponentialRampToValueAtTime(0.4, now + 0.06);
  subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);

  subOsc.connect(subGain);
  subGain.connect(masterGain);
  subOsc.start(now);
  subOsc.stop(now + 0.46);
}

/**
 * Modern descending harmonic chord when Live Call ends.
 * Soft, gentle, graceful closure.
 */
export function playCallEndSound(): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime + 0.01;

  const masterGain = ctx.createGain();
  masterGain.gain.setValueAtTime(0.2, now);
  masterGain.gain.exponentialRampToValueAtTime(0.001, now + 0.7);
  masterGain.connect(ctx.destination);

  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(2600, now);
  filter.connect(masterGain);

  // Descending Tone 1 (E5 -> C#5 -> A4)
  const osc1 = ctx.createOscillator();
  const osc1Gain = ctx.createGain();
  osc1.type = "sine";
  osc1.frequency.setValueAtTime(659.25, now);
  osc1.frequency.exponentialRampToValueAtTime(440.0, now + 0.28);

  osc1Gain.gain.setValueAtTime(0.001, now);
  osc1Gain.gain.exponentialRampToValueAtTime(0.65, now + 0.04);
  osc1Gain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);

  osc1.connect(osc1Gain);
  osc1Gain.connect(filter);
  osc1.start(now);
  osc1.stop(now + 0.56);

  // Descending Tone 2 (C#5 -> A4 -> F#4)
  const osc2 = ctx.createOscillator();
  const osc2Gain = ctx.createGain();
  osc2.type = "sine";
  osc2.frequency.setValueAtTime(554.37, now + 0.08);
  osc2.frequency.exponentialRampToValueAtTime(369.99, now + 0.36);

  osc2Gain.gain.setValueAtTime(0.001, now + 0.08);
  osc2Gain.gain.exponentialRampToValueAtTime(0.5, now + 0.12);
  osc2Gain.gain.exponentialRampToValueAtTime(0.001, now + 0.65);

  osc2.connect(osc2Gain);
  osc2Gain.connect(filter);
  osc2.start(now + 0.08);
  osc2.stop(now + 0.66);
}

/**
 * Soft subtle click / pop for hold or mute toggles
 */
export function playCallStateBeep(isPositive: boolean, targetCtx?: AudioContext | null): void {
  const ctx = targetCtx && targetCtx.state !== "closed" ? targetCtx : getAudioContext();
  if (!ctx) return;

  if (ctx.state === "suspended") {
    ctx.resume().catch(() => {});
  }

  const now = ctx.currentTime + 0.01;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = "sine";
  osc.frequency.setValueAtTime(isPositive ? 600 : 420, now);
  osc.frequency.exponentialRampToValueAtTime(isPositive ? 880 : 320, now + 0.08);

  gain.gain.setValueAtTime(0.08, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.1);
}
