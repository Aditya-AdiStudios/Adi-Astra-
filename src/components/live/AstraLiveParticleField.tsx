import React, { useEffect, useImperativeHandle, useRef } from "react";
import { AstraLiveOrbState, LiveAudioFrame, ORB_STATE_CONFIGS } from "./orbTypes";

export interface AstraLiveParticleFieldHandle {
  drawFrame: (params: {
    time: number;
    dt: number;
    state: AstraLiveOrbState;
    isDarkMode: boolean;
    audio: LiveAudioFrame;
    smoothEnergy: number;
    materialization: number;
    prefersReducedMotion: boolean;
  }) => void;
}

export interface AstraLiveParticleFieldProps {
  isDarkMode?: boolean;
  particleCount?: number;
  className?: string;
}

interface FloatingMote {
  angle: number;
  radiusNorm: number;
  speed: number;
  size: number;
  phase: number;
  hueType: 0 | 1 | 2; // 0: cyan, 1: violet, 2: magenta
  baseOpacity: number;
}

function createMotes(count: number): FloatingMote[] {
  const list: FloatingMote[] = [];
  for (let i = 0; i < count; i++) {
    const t = i / Math.max(1, count);
    const seed = Math.sin(i * 127.1 + 31.7) * 43758.5453;
    const rand = seed - Math.floor(seed);
    list.push({
      angle: t * Math.PI * 2 + rand * 0.65,
      radiusNorm: 0.72 + rand * 0.24, // Keep clearly outside main sphere silhouette
      speed: (i % 2 === 0 ? 1 : -1) * (0.045 + rand * 0.085),
      size: 1.0 + rand * 1.45,
      phase: rand * Math.PI * 2,
      hueType: (i % 3) as 0 | 1 | 2,
      baseOpacity: 0.22 + rand * 0.36,
    });
  }
  return list;
}

/**
 * AstraLiveParticleField — Ultra-subtle atmospheric bokeh motes around the volumetric sphere.
 * Intentionally restrained so the 3D volumetric energy sphere remains the hero visual.
 */
export const AstraLiveParticleField = React.forwardRef<
  AstraLiveParticleFieldHandle,
  AstraLiveParticleFieldProps
>(({ isDarkMode = false, particleCount = 16, className = "" }, ref) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const motesRef = useRef<FloatingMote[]>(createMotes(particleCount));
  const dimsRef = useRef<{ w: number; h: number; dpr: number }>({ w: 320, h: 320, dpr: 1 });

  useEffect(() => {
    motesRef.current = createMotes(particleCount);
  }, [particleCount]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(64, rect.width || 320);
      const h = Math.max(64, rect.height || 320);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      dimsRef.current = { w, h, dpr };
    };

    resize();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    ro?.observe(canvas);
    window.addEventListener("resize", resize);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", resize);
    };
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      drawFrame: ({
        time,
        dt,
        state,
        isDarkMode: darkFlag,
        smoothEnergy,
        materialization,
        prefersReducedMotion,
      }) => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        const { w, h, dpr } = dimsRef.current;
        const cx = w * 0.5;
        const cy = h * 0.5;
        const maxR = Math.min(w, h) * 0.5;
        const cfg = ORB_STATE_CONFIGS[state];
        const dark = darkFlag ?? isDarkMode;

        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);

        const motes = motesRef.current;
        const speedMult = prefersReducedMotion ? 0.1 : cfg.particleSpeed * (1 + smoothEnergy * 0.6);
        const alphaBase = cfg.particleOpacity * (dark ? 0.72 : 0.45) * materialization;

        for (let i = 0; i < motes.length; i++) {
          const m = motes[i];
          m.angle += m.speed * dt * speedMult * 2.1;

          const drift = Math.sin(time * 0.8 + m.phase) * 0.03;
          const r = maxR * (m.radiusNorm + drift + smoothEnergy * 0.04);
          const x = cx + Math.cos(m.angle) * r;
          const y = cy + Math.sin(m.angle) * r;

          const twinkle = 0.6 + 0.4 * Math.sin(time * 1.9 + m.phase * 1.7);
          const alpha = Math.min(0.68, m.baseOpacity * twinkle * alphaBase);
          if (alpha < 0.02) continue;

          const color =
            m.hueType === 0
              ? `rgba(53, 201, 255, ${alpha.toFixed(3)})`
              : m.hueType === 1
                ? `rgba(99, 57, 233, ${alpha.toFixed(3)})`
                : `rgba(215, 43, 189, ${(alpha * 0.85).toFixed(3)})`;

          const glowR = m.size * (dark ? 3.2 : 2.6);
          const g = ctx.createRadialGradient(x, y, 0, x, y, glowR);
          g.addColorStop(0, color);
          g.addColorStop(1, "rgba(0, 0, 0, 0)");
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(x, y, glowR, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.restore();
      },
    }),
    [isDarkMode]
  );

  return (
    <canvas
      ref={canvasRef}
      className={`absolute inset-0 w-full h-full pointer-events-none select-none z-[1] ${className}`}
      style={{ backgroundColor: "transparent" }}
      aria-hidden="true"
    />
  );
});

AstraLiveParticleField.displayName = "AstraLiveParticleField";
