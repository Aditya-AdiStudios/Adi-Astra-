import { useSyncExternalStore } from "react";
import {
  applyVoiceSettings,
  fetchRemoteVoiceConfig,
  getUserVoiceLanguageSettings,
  resolveDynamicVoiceConfig,
  ResolvedVoiceProfile,
  synthesizeSpeech,
} from "./voice";
import { apiFetch } from "../config/api";

export type VoicePlayerStatus = "idle" | "loading" | "playing" | "paused";

export interface VoicePlayerSnapshot {
  activeMessageId: string | null;
  status: VoicePlayerStatus;
  elapsedSeconds: number;
  waveformBars: number[];
}

const BAR_COUNT = 34;
const IDLE_BARS = Array.from({ length: BAR_COUNT }, (_, i) => {
  const pattern = [
    0.16, 0.28, 0.14, 0.42, 0.22, 0.62, 0.35, 0.18, 0.48, 0.72, 0.28, 0.54,
    0.85, 0.36, 0.2, 0.64, 0.45, 0.9, 0.38, 0.22, 0.58, 0.75, 0.3, 0.46, 0.68,
    0.25, 0.52, 0.34, 0.6, 0.24, 0.42, 0.2, 0.3, 0.16,
  ];
  return pattern[i % pattern.length];
});

// ~0.45s frame at 24kHz 16-bit mono = 21,600 bytes (prevents hundreds of tiny Web Audio nodes)
const TARGET_PCM_FRAME_BYTES = 21600;
// Flush the very first frame quickly (~120ms) for instant voice response
const FIRST_PCM_FRAME_BYTES = 5760;

function cleanTextForSpeech(rawText: string): string {
  return rawText
    .replace(/```[\s\S]*?```/g, "Code block omitted.")
    .replace(/<adi-[\s\S]*?(?:<\/adi-[a-z-]+>|\/?>)/gi, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*#_`~>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function splitSpeechSegments(cleanText: string, maxLen = 520): string[] {
  const rawSentences: string[] = cleanText.match(/[^.!?\u0964\n]+[.!?\u0964\n]*/g) || [cleanText];
  const segments: string[] = [];
  let buf = "";

  for (const rawSentence of rawSentences) {
    const s = rawSentence.trim();
    if (!s) continue;

    // Split overly long single sentences cleanly on word boundaries
    if (s.length > maxLen) {
      if (buf.trim()) {
        segments.push(buf.trim());
        buf = "";
      }
      let wordBuf = "";
      for (const word of s.split(/\s+/)) {
        if ((wordBuf + " " + word).trim().length > maxLen && wordBuf.trim()) {
          segments.push(wordBuf.trim());
          wordBuf = word;
        } else {
          wordBuf = (wordBuf + " " + word).trim();
        }
      }
      if (wordBuf.trim()) buf = wordBuf.trim();
      continue;
    }

    if ((buf + " " + s).trim().length > maxLen && buf.trim()) {
      segments.push(buf.trim());
      buf = s;
    } else {
      buf = (buf + " " + s).trim();
    }
  }
  if (buf.trim()) segments.push(buf.trim());
  return segments.length > 0 ? segments : [cleanText];
}

function decodeBase64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function concatByteChunks(chunks: Uint8Array[], totalLen: number): Uint8Array {
  const merged = new Uint8Array(totalLen);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

class VoiceOutputController {
  private snapshot: VoicePlayerSnapshot = {
    activeMessageId: null,
    status: "idle",
    elapsedSeconds: 0,
    waveformBars: IDLE_BARS,
  };

  private listeners = new Set<() => void>();
  private runId = 0;
  private abortController: AbortController | null = null;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private gainNode: GainNode | null = null;
  private activeSources = new Set<AudioBufferSourceNode>();
  private nextScheduleTime = 0;
  private timerInterval: number | null = null;
  private waveInterval: number | null = null;
  private playingElapsedMs = 0;
  private lastTickAt = 0;
  private isUsingBrowserTts = false;
  private lockedBrowserVoice: SpeechSynthesisVoice | undefined = undefined;
  private visibilityListener: (() => void) | null = null;

  // Per-stream PCM batching accumulator to avoid lag from hundreds of tiny Web Audio nodes
  private pcmBatchQueue: Uint8Array[] = [];
  private pcmBatchByteLen = 0;
  private pcmBatchSampleRate = 24000;
  private pcmFlushTimer: number | null = null;
  private hasFlushedFirstFrame = false;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): VoicePlayerSnapshot => {
    return this.snapshot;
  };

  private emit(partial: Partial<VoicePlayerSnapshot>) {
    this.snapshot = { ...this.snapshot, ...partial };
    this.listeners.forEach((l) => l());
  }

  private startTimers() {
    this.stopTimers();
    this.lastTickAt = performance.now();

    this.timerInterval = window.setInterval(() => {
      if (this.snapshot.status === "playing") {
        const now = performance.now();
        this.playingElapsedMs += Math.max(0, now - this.lastTickAt);
        this.lastTickAt = now;
        const secs = Math.floor(this.playingElapsedMs / 1000);
        if (secs !== this.snapshot.elapsedSeconds) {
          this.emit({ elapsedSeconds: secs });
        }
      } else {
        this.lastTickAt = performance.now();
      }
    }, 250);

    const freqBuf = new Uint8Array(64);
    let phase = 0;

    this.waveInterval = window.setInterval(() => {
      const status = this.snapshot.status;
      if (status === "idle") return;

      if (status === "loading") {
        phase += 0.3;
        const bars = Array.from({ length: BAR_COUNT }, (_, i) => {
          const wave = 0.22 + 0.22 * Math.sin(phase + i * 0.45);
          return Math.max(0.12, Math.min(0.95, wave));
        });
        this.emit({ waveformBars: bars });
        return;
      }

      if (status === "paused") {
        return;
      }

      phase += 0.42;
      if (this.analyser && !this.isUsingBrowserTts) {
        this.analyser.getByteFrequencyData(freqBuf);
        const bars = Array.from({ length: BAR_COUNT }, (_, i) => {
          const binIdx = Math.min(freqBuf.length - 1, Math.floor((i / BAR_COUNT) * 28));
          const energy = freqBuf[binIdx] / 255;
          const baseShape = IDLE_BARS[i] * 0.28;
          return Math.max(0.14, Math.min(1.0, baseShape + energy * 0.92));
        });
        this.emit({ waveformBars: bars });
      } else {
        const bars = Array.from({ length: BAR_COUNT }, (_, i) => {
          const mod = 0.25 + 0.55 * Math.abs(Math.sin(phase * 0.9 + i * 0.65)) * IDLE_BARS[i];
          return Math.max(0.15, Math.min(0.95, mod + 0.12));
        });
        this.emit({ waveformBars: bars });
      }
    }, 100);
  }

  private stopTimers() {
    if (this.timerInterval !== null) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
    if (this.waveInterval !== null) {
      clearInterval(this.waveInterval);
      this.waveInterval = null;
    }
    if (this.pcmFlushTimer !== null) {
      clearTimeout(this.pcmFlushTimer);
      this.pcmFlushTimer = null;
    }
  }

  private resetPcmBatch() {
    if (this.pcmFlushTimer !== null) {
      clearTimeout(this.pcmFlushTimer);
      this.pcmFlushTimer = null;
    }
    this.pcmBatchQueue = [];
    this.pcmBatchByteLen = 0;
  }

  private cleanupAudio() {
    this.stopTimers();
    this.resetPcmBatch();
    this.hasFlushedFirstFrame = false;

    if (this.visibilityListener && typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.visibilityListener);
      this.visibilityListener = null;
    }

    if (this.abortController) {
      try {
        this.abortController.abort();
      } catch {}
      this.abortController = null;
    }

    this.activeSources.forEach((src) => {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {}
    });
    this.activeSources.clear();

    if (this.audioCtx) {
      try {
        this.audioCtx.onstatechange = null;
        this.audioCtx.close();
      } catch {}
      this.audioCtx = null;
    }
    this.analyser = null;
    this.gainNode = null;
    this.nextScheduleTime = 0;
    this.isUsingBrowserTts = false;
    this.lockedBrowserVoice = undefined;

    if (typeof window !== "undefined" && window.speechSynthesis) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }
  }

  stop() {
    this.runId++;
    this.cleanupAudio();
    this.playingElapsedMs = 0;
    this.emit({
      activeMessageId: null,
      status: "idle",
      elapsedSeconds: 0,
      waveformBars: IDLE_BARS,
    });
  }

  async togglePause() {
    const status = this.snapshot.status;
    if (status === "idle" || status === "loading") return;

    if (status === "playing") {
      if (this.isUsingBrowserTts && typeof window !== "undefined" && window.speechSynthesis) {
        try {
          window.speechSynthesis.pause();
        } catch {}
      } else if (this.audioCtx && this.audioCtx.state === "running") {
        await this.audioCtx.suspend().catch(() => {});
      }
      this.emit({ status: "paused" });
    } else if (status === "paused") {
      this.lastTickAt = performance.now();
      if (this.isUsingBrowserTts && typeof window !== "undefined" && window.speechSynthesis) {
        try {
          window.speechSynthesis.resume();
        } catch {}
      } else if (this.audioCtx && this.audioCtx.state === "suspended") {
        await this.audioCtx.resume().catch(() => {});
      }
      this.emit({ status: "playing" });
    }
  }

  private ensureAudioContext(): AudioContext {
    if (!this.audioCtx || this.audioCtx.state === "closed") {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      let ctx: AudioContext;
      try {
        ctx = new AudioCtx({ sampleRate: 24000, latencyHint: "playback" });
      } catch {
        ctx = new AudioCtx();
      }

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.65;

      const gain = ctx.createGain();
      gain.gain.value = 1.05;

      gain.connect(analyser);
      analyser.connect(ctx.destination);

      // Auto-resume if hardware/browser temporarily suspends context during active playback
      ctx.onstatechange = () => {
        if (this.audioCtx === ctx && ctx.state === "suspended" && this.snapshot.status === "playing") {
          ctx.resume().catch(() => {});
        }
      };

      if (typeof document !== "undefined" && !this.visibilityListener) {
        this.visibilityListener = () => {
          if (
            document.visibilityState === "visible" &&
            this.audioCtx &&
            this.audioCtx.state === "suspended" &&
            this.snapshot.status === "playing"
          ) {
            this.audioCtx.resume().catch(() => {});
          }
        };
        document.addEventListener("visibilitychange", this.visibilityListener);
      }

      this.audioCtx = ctx;
      this.analyser = analyser;
      this.gainNode = gain;
      this.nextScheduleTime = ctx.currentTime + 0.045;
    }

    if (this.audioCtx.state === "suspended" && this.snapshot.status !== "paused") {
      this.audioCtx.resume().catch(() => {});
    }
    return this.audioCtx;
  }

  private scheduleAudioBuffer(buffer: AudioBuffer, onFirstPlay: () => void) {
    const ctx = this.ensureAudioContext();
    if (!this.gainNode) return;

    if (ctx.state === "suspended" && this.snapshot.status !== "paused") {
      ctx.resume().catch(() => {});
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.gainNode);

    const now = ctx.currentTime;
    // Guard against underruns without accumulating stalls
    const startAt = this.nextScheduleTime > now + 0.01 ? this.nextScheduleTime : now + 0.045;
    src.start(startAt);
    this.nextScheduleTime = startAt + buffer.duration;
    this.activeSources.add(src);

    src.onended = () => {
      this.activeSources.delete(src);
      try {
        src.disconnect();
      } catch {}
    };

    onFirstPlay();
  }

  private flushPcmBatch(onFirstPlay: () => void) {
    if (this.pcmFlushTimer !== null) {
      clearTimeout(this.pcmFlushTimer);
      this.pcmFlushTimer = null;
    }
    if (this.pcmBatchQueue.length === 0 || this.pcmBatchByteLen < 2) {
      return;
    }

    const merged = concatByteChunks(this.pcmBatchQueue, this.pcmBatchByteLen);
    const evenLen = merged.byteLength - (merged.byteLength % 2);
    const leftover = merged.byteLength - evenLen;

    this.pcmBatchQueue = leftover > 0 ? [merged.slice(evenLen)] : [];
    this.pcmBatchByteLen = leftover;

    if (evenLen <= 0) return;

    const ctx = this.ensureAudioContext();
    const sampleRate = this.pcmBatchSampleRate || 24000;
    const sampleCount = evenLen / 2;
    const buffer = ctx.createBuffer(1, sampleCount, sampleRate);
    const ch = buffer.getChannelData(0);
    const view = new DataView(merged.buffer, merged.byteOffset, evenLen);

    for (let i = 0; i < sampleCount; i++) {
      ch[i] = view.getInt16(i * 2, true) / 32768;
    }

    this.hasFlushedFirstFrame = true;
    this.scheduleAudioBuffer(buffer, onFirstPlay);
  }

  private enqueuePcmChunk(pcmBytes: Uint8Array, sampleRate: number, onFirstPlay: () => void) {
    if (pcmBytes.byteLength === 0) return;

    if (this.pcmBatchQueue.length > 0 && this.pcmBatchSampleRate !== sampleRate) {
      this.flushPcmBatch(onFirstPlay);
    }

    this.pcmBatchSampleRate = sampleRate || 24000;
    this.pcmBatchQueue.push(pcmBytes);
    this.pcmBatchByteLen += pcmBytes.byteLength;

    const threshold = this.hasFlushedFirstFrame ? TARGET_PCM_FRAME_BYTES : FIRST_PCM_FRAME_BYTES;
    if (this.pcmBatchByteLen >= threshold) {
      this.flushPcmBatch(onFirstPlay);
      return;
    }

    if (this.pcmFlushTimer === null) {
      this.pcmFlushTimer = window.setTimeout(() => {
        this.pcmFlushTimer = null;
        this.flushPcmBatch(onFirstPlay);
      }, 140);
    }
  }

  private async waitForBufferedLead(currentRunId: number, maxLeadSeconds = 10): Promise<void> {
    while (this.runId === currentRunId && this.audioCtx) {
      const lead = this.nextScheduleTime - this.audioCtx.currentTime;
      if (lead <= maxLeadSeconds) return;
      await new Promise((r) => setTimeout(r, 180));
    }
  }

  private async waitForDrain(currentRunId: number): Promise<void> {
    while (this.runId === currentRunId && this.activeSources.size > 0) {
      if (this.audioCtx && this.audioCtx.state === "suspended" && this.snapshot.status === "playing") {
        this.audioCtx.resume().catch(() => {});
      }
      // Safety guard in case an audio node's onended fails to fire after its scheduled end
      if (this.audioCtx && this.nextScheduleTime > 0 && this.audioCtx.currentTime > this.nextScheduleTime + 1.5) {
        break;
      }
      await new Promise((r) => setTimeout(r, 90));
    }
  }

  private playSegmentWithBrowserSpeechSynthesis(
    segmentText: string,
    effectiveVoice: string,
    effectiveLanguage: string,
    lockedProfile: ResolvedVoiceProfile,
    currentRunId: number,
    onFirstPlay: () => void
  ): Promise<void> {
    return new Promise<void>((resolve) => {
      if (typeof window === "undefined" || !window.speechSynthesis || this.runId !== currentRunId) {
        resolve();
        return;
      }

      this.isUsingBrowserTts = true;

      let sentences: string[] = segmentText.match(/[^.!?\u0964\n]+[.!?\u0964\n]+/g) || [];
      const tail = segmentText.match(/[^.!?\u0964\n]+$/);
      if (tail && tail[0].trim()) sentences.push(tail[0].trim());
      if (sentences.length === 0) sentences.push(segmentText);

      // Keep chunks compact (~150 chars) so Chromium SpeechSynthesis never freezes mid-utterance
      sentences = sentences.flatMap((s) => {
        if (s.length <= 150) return [s];
        const chunks: string[] = [];
        let cur = "";
        for (const w of s.split(/\s+/)) {
          if ((cur + " " + w).trim().length > 150 && cur.trim()) {
            chunks.push(cur.trim());
            cur = w;
          } else {
            cur = (cur + " " + w).trim();
          }
        }
        if (cur.trim()) chunks.push(cur.trim());
        return chunks;
      });

      let finished = false;
      const finishAll = () => {
        if (finished) return;
        finished = true;
        resolve();
      };

      const startPlayback = (allVoices: SpeechSynthesisVoice[]) => {
        if (this.runId !== currentRunId) {
          finishAll();
          return;
        }
        onFirstPlay();

        let idx = 0;
        (window as any)._speechUtterances = [];

        const playNext = () => {
          if (this.runId !== currentRunId || idx >= sentences.length) {
            finishAll();
            return;
          }

          const chunk = sentences[idx].trim();
          if (!chunk) {
            idx++;
            playNext();
            return;
          }

          const utterance = new SpeechSynthesisUtterance(chunk);
          (window as any)._speechUtterances.push(utterance);
          const chosenVoice = applyVoiceSettings(
            utterance,
            allVoices,
            effectiveVoice,
            undefined,
            effectiveLanguage,
            lockedProfile,
            this.lockedBrowserVoice
          );
          if (!this.lockedBrowserVoice && chosenVoice) {
            this.lockedBrowserVoice = chosenVoice;
          }

          let advanced = false;
          let watchdog: number | null = null;
          let keepAliveInterval: number | null = null;

          const clearTimers = () => {
            if (watchdog !== null) {
              clearTimeout(watchdog);
              watchdog = null;
            }
            if (keepAliveInterval !== null) {
              clearInterval(keepAliveInterval);
              keepAliveInterval = null;
            }
          };

          const advance = () => {
            if (advanced) return;
            advanced = true;
            clearTimers();
            if (this.runId !== currentRunId) {
              finishAll();
              return;
            }
            idx++;
            playNext();
          };

          utterance.onend = advance;
          utterance.onerror = (e) => {
            clearTimers();
            if (e.error === "canceled" || e.error === "interrupted") {
              finishAll();
              return;
            }
            advance();
          };

          // Chromium desktop keepalive prevents silent 15s stall; skip on Android where pause() can drop utterances
          const isAndroid = typeof navigator !== "undefined" && /android/i.test(navigator.userAgent);
          if (!isAndroid) {
            keepAliveInterval = window.setInterval(() => {
              if (this.runId !== currentRunId || this.snapshot.status === "paused") return;
              if (window.speechSynthesis.speaking && !window.speechSynthesis.paused) {
                window.speechSynthesis.pause();
                window.speechSynthesis.resume();
              }
            }, 9000);
          }

          // Watchdog recovers cleanly if browser speech synthesis silently drops onend
          const maxUtteranceMs = Math.max(10000, chunk.length * 160);
          watchdog = window.setTimeout(() => {
            if (!advanced && this.runId === currentRunId && this.snapshot.status !== "paused") {
              try {
                window.speechSynthesis.cancel();
              } catch {}
              advance();
            }
          }, maxUtteranceMs);

          window.speechSynthesis.speak(utterance);
        };

        playNext();
      };

      const voices = window.speechSynthesis.getVoices();
      if (voices.length > 0) {
        startPlayback(voices);
      } else {
        let resolved = false;
        const done = () => {
          if (resolved) return;
          resolved = true;
          window.speechSynthesis.removeEventListener("voiceschanged", done);
          startPlayback(window.speechSynthesis.getVoices());
        };
        window.speechSynthesis.addEventListener("voiceschanged", done);
        setTimeout(done, 400);
      }
    });
  }

  private async streamSegment(
    seg: string,
    profile: ResolvedVoiceProfile,
    currentRunId: number,
    signal: AbortSignal,
    onFirstPlay: () => void
  ): Promise<{ chunkCount: number; usedModel?: string; usedVoice?: string }> {
    const response = await apiFetch("/api/tts/stream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({
        text: seg,
        language: profile.languageName,
        languageCode: profile.languageCode,
        script: profile.script,
        voice: profile.presetName,
        ttsModel: profile.ttsModel,
      }),
    });

    if (!response.ok || !response.body) {
      throw new Error(`TTS stream failed (${response.status})`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let lineBuffer = "";
    let segChunkCount = 0;
    let usedModel: string | undefined;
    let usedVoice: string | undefined;

    const processLine = async (rawLine: string) => {
      const line = rawLine.trim();
      if (!line) return;

      const evt = JSON.parse(line);
      if (evt.error) {
        throw new Error(evt.error);
      }
      if (evt.done) {
        if (typeof evt.model === "string") usedModel = evt.model;
        if (typeof evt.voiceName === "string") usedVoice = evt.voiceName;
      }
      if (evt.audio) {
        const rawBytes = decodeBase64ToBytes(evt.audio);
        const mime = String(evt.mimeType || "").toLowerCase();
        const isWavContainer =
          rawBytes.length >= 44 &&
          rawBytes[0] === 0x52 &&
          rawBytes[1] === 0x49 &&
          rawBytes[2] === 0x46 &&
          rawBytes[3] === 0x46;

        if (isWavContainer || mime.includes("wav")) {
          this.flushPcmBatch(onFirstPlay);
          const ctx = this.ensureAudioContext();
          const copyBuf = rawBytes.slice().buffer;
          const decoded = await ctx.decodeAudioData(copyBuf);
          if (this.runId !== currentRunId) return;
          this.scheduleAudioBuffer(decoded, onFirstPlay);
        } else {
          const rateMatch = mime.match(/rate=(\d+)/);
          const sampleRate = rateMatch ? parseInt(rateMatch[1], 10) : 24000;
          this.enqueuePcmChunk(rawBytes, sampleRate, onFirstPlay);
        }
        segChunkCount++;
      }
    };

    const readChunkWithTimeout = async (): Promise<ReadableStreamReadResult<Uint8Array>> => {
      let timer: number | null = null;
      try {
        return await Promise.race([
          reader.read(),
          new Promise<never>((_, reject) => {
            timer = window.setTimeout(() => reject(new Error("TTS stream chunk timeout")), 15000);
          }),
        ]);
      } finally {
        if (timer !== null) clearTimeout(timer);
      }
    };

    while (true) {
      if (this.runId !== currentRunId || signal.aborted) {
        try {
          await reader.cancel();
        } catch {}
        return { chunkCount: segChunkCount, usedModel, usedVoice };
      }

      const { value, done } = await readChunkWithTimeout();
      if (done) {
        lineBuffer += decoder.decode();
        break;
      }

      lineBuffer += decoder.decode(value, { stream: true });
      let newlineIdx: number;
      while ((newlineIdx = lineBuffer.indexOf("\n")) !== -1) {
        const line = lineBuffer.slice(0, newlineIdx);
        lineBuffer = lineBuffer.slice(newlineIdx + 1);
        await processLine(line);
      }
    }

    if (lineBuffer.trim()) {
      await processLine(lineBuffer);
    }

    this.flushPcmBatch(onFirstPlay);
    return { chunkCount: segChunkCount, usedModel, usedVoice };
  }

  private async playUnarySegment(
    seg: string,
    profile: ResolvedVoiceProfile,
    currentRunId: number,
    signal: AbortSignal,
    onFirstPlay: () => void
  ): Promise<{ usedModel?: string; usedVoice?: string }> {
    const result = await synthesizeSpeech({
      text: seg,
      voiceSetting: profile.presetName,
      languageSetting: profile.languageName,
      signal,
      profile,
    });

    if (this.runId !== currentRunId || signal.aborted) {
      URL.revokeObjectURL(result.audioUrl);
      return { usedModel: result.model, usedVoice: result.voiceName };
    }

    try {
      const ctx = this.ensureAudioContext();
      const wavBytes = await (await fetch(result.audioUrl)).arrayBuffer();
      const decoded = await ctx.decodeAudioData(wavBytes);
      if (this.runId !== currentRunId) {
        return { usedModel: result.model, usedVoice: result.voiceName };
      }
      this.scheduleAudioBuffer(decoded, onFirstPlay);
      return { usedModel: result.model, usedVoice: result.voiceName };
    } finally {
      URL.revokeObjectURL(result.audioUrl);
    }
  }

  async play(options: {
    messageId: string;
    text: string;
    voiceSetting?: string;
    language?: string;
  }) {
    if (this.snapshot.activeMessageId === options.messageId && this.snapshot.status !== "idle") {
      this.stop();
      return;
    }

    const cleanText = cleanTextForSpeech(options.text);
    if (!cleanText) return;

    this.runId++;
    const currentRunId = this.runId;
    this.cleanupAudio();
    this.playingElapsedMs = 0;

    try {
      this.ensureAudioContext();
    } catch {}

    const abortController = new AbortController();
    this.abortController = abortController;

    this.emit({
      activeMessageId: options.messageId,
      status: "loading",
      elapsedSeconds: 0,
      waveformBars: IDLE_BARS,
    });
    this.startTimers();

    const remoteConfig = await Promise.race([
      fetchRemoteVoiceConfig().catch(() => null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 1200)),
    ]);

    if (this.runId !== currentRunId || abortController.signal.aborted) return;

    const stored = getUserVoiceLanguageSettings();
    const effectiveVoice = options.voiceSetting || stored.voice || "Nova";
    const effectiveLanguage = options.language || stored.language || "Auto Detect";

    // Lock voice, language, script, and model ONCE for the entire message so chunks never drift mid-speech
    let lockedProfile: ResolvedVoiceProfile = resolveDynamicVoiceConfig({
      text: cleanText,
      voiceSetting: effectiveVoice,
      languageSetting: effectiveLanguage,
      remoteConfig,
    });

    const segments = splitSpeechSegments(cleanText, 520);

    let hasStartedAudio = false;
    let lockedToBrowserTts = false;
    const markPlaying = () => {
      if (!hasStartedAudio && this.runId === currentRunId) {
        hasStartedAudio = true;
        this.lastTickAt = performance.now();
        this.emit({ status: "playing" });
      }
    };

    try {
      for (let i = 0; i < segments.length; i++) {
        if (this.runId !== currentRunId || abortController.signal.aborted) return;

        // Once switched to browser TTS for this message, stay on the locked browser voice to avoid jarring voice flips
        if (lockedToBrowserTts) {
          await this.playSegmentWithBrowserSpeechSynthesis(
            segments[i],
            effectiveVoice,
            effectiveLanguage,
            lockedProfile,
            currentRunId,
            markPlaying
          );
          continue;
        }

        // Avoid runaway pre-buffering while still overlapping next segment fetch seamlessly
        await this.waitForBufferedLead(currentRunId, 10);
        if (this.runId !== currentRunId || abortController.signal.aborted) return;

        const seg = segments[i];
        let segPlayed = false;

        // Tier 1: Streaming TTS for current segment (always locked voice & profile)
        try {
          const streamResult = await this.streamSegment(
            seg,
            lockedProfile,
            currentRunId,
            abortController.signal,
            markPlaying
          );
          if (streamResult.chunkCount > 0) {
            segPlayed = true;
            if (streamResult.usedModel && streamResult.usedModel !== lockedProfile.ttsModel) {
              lockedProfile = { ...lockedProfile, ttsModel: streamResult.usedModel };
            }
          }
        } catch (segStreamErr: any) {
          if (this.runId !== currentRunId || abortController.signal.aborted || segStreamErr?.name === "AbortError") {
            return;
          }
          console.warn(`[VoicePlayer] Segment ${i + 1} stream issue, trying unary TTS:`, segStreamErr?.message || segStreamErr);
        }

        // Tier 2: Unary /api/tts fallback with one quick retry on the exact same voice & locked profile
        if (!segPlayed) {
          for (let attempt = 0; attempt < 2 && !segPlayed; attempt++) {
            if (this.runId !== currentRunId || abortController.signal.aborted) return;
            if (attempt > 0) {
              await new Promise((resolve) => setTimeout(resolve, 350));
              if (this.runId !== currentRunId || abortController.signal.aborted) return;
            }
            try {
              const unaryResult = await this.playUnarySegment(
                seg,
                lockedProfile,
                currentRunId,
                abortController.signal,
                markPlaying
              );
              segPlayed = true;
              if (unaryResult.usedModel && unaryResult.usedModel !== lockedProfile.ttsModel) {
                lockedProfile = { ...lockedProfile, ttsModel: unaryResult.usedModel };
              }
            } catch (unaryErr: any) {
              if (this.runId !== currentRunId || abortController.signal.aborted || unaryErr?.name === "AbortError") {
                return;
              }
              if (attempt === 1) {
                console.warn(
                  `[VoicePlayer] Segment ${i + 1} unary TTS issue, falling back to browser speech:`,
                  unaryErr?.message || unaryErr
                );
              }
            }
          }
        }

        // Tier 3: Browser SpeechSynthesis fallback after queued Web Audio drains (locked for remainder of this message)
        if (!segPlayed) {
          await this.waitForDrain(currentRunId);
          if (this.runId !== currentRunId || abortController.signal.aborted) return;
          lockedToBrowserTts = true;
          await this.playSegmentWithBrowserSpeechSynthesis(
            seg,
            effectiveVoice,
            effectiveLanguage,
            lockedProfile,
            currentRunId,
            markPlaying
          );
        }
      }

      await this.waitForDrain(currentRunId);
      if (this.runId === currentRunId) {
        this.stop();
      }
    } catch (err: any) {
      if (this.runId !== currentRunId || abortController.signal.aborted || err?.name === "AbortError") {
        return;
      }
      console.warn("[VoicePlayer] Unexpected playback interruption:", err?.message || err);
      await this.waitForDrain(currentRunId);
      if (this.runId === currentRunId) {
        this.stop();
      }
    }
  }
}

export const voicePlayer = new VoiceOutputController();

export function useVoiceOutputState(): VoicePlayerSnapshot {
  return useSyncExternalStore(voicePlayer.subscribe, voicePlayer.getSnapshot, voicePlayer.getSnapshot);
}
