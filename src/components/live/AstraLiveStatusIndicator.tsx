import React, { useEffect, useRef } from "react";
import { motion } from "motion/react";
import {
  AstraLiveOrbState,
  LiveAudioFrame,
  ORB_STATE_CONFIGS,
  createLiveAudioFrame,
  updateLiveAudioFrame,
} from "./orbTypes";

export interface AstraLiveStatusIndicatorProps {
  state: AstraLiveOrbState;
  isDarkMode?: boolean;
  micAnalyserRef: React.RefObject<AnalyserNode | null>;
  aiAnalyserRef: React.RefObject<AnalyserNode | null>;
  isMicOn: boolean;
  isCallOnHold: boolean;
  sharedAudioRef?: React.MutableRefObject<LiveAudioFrame>;
  sampleOwnAudio?: boolean;
  className?: string;
}

/**
 * AstraLiveStatusIndicator — Animated Adi AI Official Logo Mini-Orb
 *
 * Replaces the plain blue circle inside the bottom-center Live Call medallion button
 * with a glossy, iridescent live energy orb showcasing the real official /logo.svg
 * with smooth voice-reactive breathing, rotating multi-hue spectrum halo, and
 * polished glass sheen.
 */
export const AstraLiveStatusIndicator: React.FC<AstraLiveStatusIndicatorProps> = ({
  state,
  isDarkMode = false,
  micAnalyserRef,
  aiAnalyserRef,
  isMicOn,
  isCallOnHold,
  sharedAudioRef,
  sampleOwnAudio = false,
  className = "",
}) => {
  const logoWrapRef = useRef<HTMLDivElement | null>(null);
  const ringRef = useRef<HTMLDivElement | null>(null);
  const glowRef = useRef<HTMLDivElement | null>(null);
  const localAudioRef = useRef<LiveAudioFrame>(createLiveAudioFrame());
  const micBufRef = useRef<Uint8Array<ArrayBuffer>>(new Uint8Array(new ArrayBuffer(128)));
  const aiBufRef = useRef<Uint8Array<ArrayBuffer>>(new Uint8Array(new ArrayBuffer(128)));

  const stateRef = useRef(state);
  const isMicOnRef = useRef(isMicOn);
  const isHoldRef = useRef(isCallOnHold);
  const sampleOwnRef = useRef(sampleOwnAudio);
  stateRef.current = state;
  isMicOnRef.current = isMicOn;
  isHoldRef.current = isCallOnHold;
  sampleOwnRef.current = sampleOwnAudio;

  useEffect(() => {
    const prefersReducedMotion =
      typeof window !== "undefined" &&
      Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);

    let rafId = 0;
    let lastNow = performance.now();
    let angle = 0;
    let logoRot = 0;
    let breathPhase = 0;
    let smoothEnergy = 0;

    const tick = (now: number) => {
      rafId = window.requestAnimationFrame(tick);
      const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
      lastNow = now;

      const curState = stateRef.current;
      const cfg = ORB_STATE_CONFIGS[curState];
      const audio = sharedAudioRef ? sharedAudioRef.current : localAudioRef.current;

      if (sampleOwnRef.current) {
        updateLiveAudioFrame({
          frame: audio,
          micAnalyser: micAnalyserRef.current,
          aiAnalyser: aiAnalyserRef.current,
          micBuf: micBufRef.current,
          aiBuf: aiBufRef.current,
          isMicOn: isMicOnRef.current,
          isCallOnHold: isHoldRef.current,
          dt,
        });
      }

      const targetE =
        curState === "hold" || curState === "error"
          ? 0
          : curState === "muted"
            ? audio.aiEnergy * 0.75
            : audio.energy;
      smoothEnergy += (targetE - smoothEnergy) * Math.min(1, dt * 11);

      if (!prefersReducedMotion) {
        const ringSpeed =
          curState === "speaking"
            ? 150 + smoothEnergy * 180
            : curState === "user_speaking"
              ? 120 + smoothEnergy * 140
              : curState === "thinking" || curState === "connecting" || curState === "reconnecting"
                ? 135
                : curState === "hold" || curState === "error"
                  ? 12
                  : 48;
        angle = (angle + dt * ringSpeed) % 360;

        // Smooth swirl motion for official Adi AI logo inside the mini-orb
        const logoSpinRate =
          curState === "thinking" || curState === "connecting" || curState === "reconnecting"
            ? 88
            : curState === "speaking"
              ? 36 + smoothEnergy * 64
              : curState === "user_speaking"
                ? 24 + smoothEnergy * 42
                : curState === "hold" || curState === "error"
                  ? 0
                  : 10;
        logoRot = (logoRot + dt * logoSpinRate) % 360;
        breathPhase += dt * (cfg.speed * 2.2 + smoothEnergy * 2.4);
      }

      const breathScale =
        curState === "hold"
          ? 0.90
          : 0.96 + Math.sin(breathPhase) * 0.045 + smoothEnergy * 0.11;

      if (ringRef.current) {
        ringRef.current.style.transform = `rotate(${angle.toFixed(2)}deg)`;
      }
      if (glowRef.current) {
        const glowOpacity = curState === "hold" ? 0.25 : Math.min(0.95, 0.45 + smoothEnergy * 0.50);
        glowRef.current.style.opacity = glowOpacity.toFixed(2);
      }
      if (logoWrapRef.current) {
        logoWrapRef.current.style.transform = `scale(${breathScale.toFixed(3)}) rotate(${logoRot.toFixed(2)}deg)`;
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [aiAnalyserRef, micAnalyserRef, sharedAudioRef]);

  const isActive = state === "speaking" || state === "user_speaking" || state === "thinking";

  return (
    <div
      className={`relative w-full h-full rounded-full overflow-hidden pointer-events-none select-none flex items-center justify-center ${className}`}
      aria-hidden="true"
    >
      {/* Rotating iridescent spectrum aura matching official Adi AI logo.svg colors */}
      <div
        ref={ringRef}
        className="absolute inset-[-12%] rounded-full"
        style={{
          background:
            "conic-gradient(from 0deg, #0838f8, #38bdf8, #7f36fa, #fd2ebe, #fe9139, #fee422, #fd2ebe, #0838f8)",
          filter: "blur(1.5px)",
          willChange: "transform",
        }}
      />

      {/* Luminous translucent glass core behind the real Adi AI logo */}
      <div
        className="absolute inset-[2px] rounded-full"
        style={{
          background: isDarkMode
            ? "radial-gradient(circle at 32% 28%, rgba(30, 41, 82, 0.92), rgba(9, 14, 34, 0.96))"
            : "radial-gradient(circle at 32% 28%, rgba(255, 255, 255, 0.96), rgba(235, 241, 255, 0.94))",
          boxShadow: isDarkMode
            ? "inset 0 1px 4px rgba(255,255,255,0.28), inset 0 -2px 6px rgba(127,54,250,0.35)"
            : "inset 0 1px 4px rgba(255,255,255,0.9), inset 0 -2px 6px rgba(8,56,248,0.18)",
        }}
      />

      {/* Soft reactive inner glow pulse */}
      <div
        ref={glowRef}
        className="absolute inset-[3px] rounded-full"
        style={{
          background:
            "radial-gradient(circle, rgba(56,189,248,0.38) 0%, rgba(253,46,190,0.26) 52%, rgba(254,145,57,0.16) 78%, rgba(255,255,255,0) 100%)",
          opacity: 0.45,
          willChange: "opacity",
        }}
      />

      {/* Official Adi AI logo.svg with smooth voice-reactive breathing & spin */}
      <div
        ref={logoWrapRef}
        className="relative z-[2] w-[82%] h-[82%] flex items-center justify-center"
        style={{ willChange: "transform" }}
      >
        <img
          src="/logo.svg"
          alt=""
          className="w-full h-full object-contain pointer-events-none select-none drop-shadow-[0_1px_4px_rgba(99,57,233,0.35)]"
        />
      </div>

      {/* Subtle glossy curved glass specular sheen across top-left rim */}
      <div
        className="absolute inset-[2px] rounded-full z-[3]"
        style={{
          background:
            "radial-gradient(ellipse 68% 42% at 34% 18%, rgba(255,255,255,0.62) 0%, rgba(255,255,255,0.16) 48%, rgba(255,255,255,0) 80%)",
        }}
      />

      {/* Gentle shimmer sweep while speaking or thinking */}
      {isActive && (
        <motion.div
          initial={{ x: "-120%", opacity: 0 }}
          animate={{ x: "140%", opacity: [0, 0.55, 0] }}
          transition={{ duration: 1.8, repeat: Infinity, repeatDelay: 0.8, ease: "easeInOut" }}
          className="absolute inset-0 z-[4]"
          style={{
            background:
              "linear-gradient(115deg, rgba(255,255,255,0) 32%, rgba(255,255,255,0.52) 50%, rgba(255,255,255,0) 68%)",
          }}
        />
      )}
    </div>
  );
};

export default AstraLiveStatusIndicator;
