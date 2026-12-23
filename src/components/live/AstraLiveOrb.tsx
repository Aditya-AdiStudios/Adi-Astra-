import React, { useEffect, useRef, useState } from "react";
import {
  AstraLiveParticleField,
  AstraLiveParticleFieldHandle,
} from "./AstraLiveParticleField";
import {
  ASTRA_ORB_FRAGMENT_SHADER,
  ASTRA_ORB_VERTEX_SHADER,
} from "./orbShaders";
import {
  AstraLiveOrbState,
  LiveAudioFrame,
  ORB_STATE_CONFIGS,
  createLiveAudioFrame,
  detectSoftwareWebGL,
  updateLiveAudioFrame,
} from "./orbTypes";

export interface AstraLiveOrbProps {
  state: AstraLiveOrbState;
  isDarkMode?: boolean;
  micAnalyserRef: React.RefObject<AnalyserNode | null>;
  aiAnalyserRef: React.RefObject<AnalyserNode | null>;
  isMicOn: boolean;
  isCallOnHold: boolean;
  sharedAudioRef?: React.MutableRefObject<LiveAudioFrame>;
  className?: string;
}

interface UniformLocations {
  uTime: WebGLUniformLocation | null;
  uMorphPhase: WebGLUniformLocation | null;
  uFlowTime: WebGLUniformLocation | null;
  uEnergy: WebGLUniformLocation | null;
  uBass: WebGLUniformLocation | null;
  uMid: WebGLUniformLocation | null;
  uTreble: WebGLUniformLocation | null;
  uMorphAmp: WebGLUniformLocation | null;
  uBrightness: WebGLUniformLocation | null;
  uScaleBias: WebGLUniformLocation | null;
  uConverge: WebGLUniformLocation | null;
  uMagentaMix: WebGLUniformLocation | null;
  uGoldMix: WebGLUniformLocation | null;
  uSaturation: WebGLUniformLocation | null;
  uDark: WebGLUniformLocation | null;
  uPulseWave: WebGLUniformLocation | null;
  uMaterialize: WebGLUniformLocation | null;
  uQuality: WebGLUniformLocation | null;
}

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

/**
 * Lightweight Canvas 2D volumetric nebula sphere fallback for devices without WebGL.
 * Smooth layered translucent plasma clouds + spherical specular sheen (zero folded lines).
 */
function renderVolumetricFallback2D(
  ctx: CanvasRenderingContext2D,
  size: number,
  time: number,
  morphPhase: number,
  energy: number,
  brightness: number,
  magentaMix: number,
  isDark: boolean,
  materialize: number
): void {
  const cx = size * 0.5;
  const cy = size * 0.5;
  const breath = 1 + Math.sin(time * 1.15) * 0.02 + energy * 0.08;
  const r = size * 0.34 * breath * (0.72 + 0.28 * materialize);

  ctx.clearRect(0, 0, size, size);

  // Outer atmospheric soft halo (never a black circle in light mode)
  const aura = ctx.createRadialGradient(cx, cy, r * 0.55, cx, cy, r * 1.48);
  if (isDark) {
    aura.addColorStop(0, `rgba(53, 201, 255, ${(0.34 + energy * 0.2) * brightness})`);
    aura.addColorStop(0.42, `rgba(99, 57, 233, ${(0.24 + energy * 0.14) * brightness})`);
    aura.addColorStop(0.75, `rgba(215, 43, 189, ${(0.08 + magentaMix * 0.1) * brightness})`);
    aura.addColorStop(1, "rgba(11, 36, 106, 0)");
  } else {
    aura.addColorStop(0, `rgba(23, 104, 245, ${(0.22 + energy * 0.12) * brightness})`);
    aura.addColorStop(0.5, `rgba(99, 57, 233, ${(0.14 + energy * 0.08) * brightness})`);
    aura.addColorStop(1, "rgba(53, 201, 255, 0)");
  }
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 1.48, 0, Math.PI * 2);
  ctx.fill();

  // Strictly spherical optical glass body clipped cleanly (zero irregular distortion)
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();

  const body = ctx.createRadialGradient(
    cx - r * 0.24,
    cy - r * 0.26,
    r * 0.12,
    cx,
    cy,
    r * 1.05
  );
  if (isDark) {
    body.addColorStop(0, "#2563EB");
    body.addColorStop(0.45, "#4F46E5");
    body.addColorStop(0.80, "#9333EA");
    body.addColorStop(1, "#1E1B4B");
  } else {
    body.addColorStop(0, "#7DD3FC");
    body.addColorStop(0.46, "#3B82F6");
    body.addColorStop(0.80, "#7C3AED");
    body.addColorStop(1, "#4C1D95");
  }
  ctx.fillStyle = body;
  ctx.fillRect(cx - r * 1.2, cy - r * 1.2, r * 2.4, r * 2.4);

  // Swirling luminous volumetric aurora clouds inside sphere
  ctx.globalCompositeOperation = "screen";
  const clouds = [
    { x: Math.cos(time * 0.65) * 0.32, y: Math.sin(time * 0.52) * 0.26, rad: 0.72, c: "rgba(56, 214, 255, 0.74)" },
    { x: Math.sin(time * 0.48 + 2.1) * 0.34, y: Math.cos(time * 0.62 + 1.2) * 0.30, rad: 0.76, c: `rgba(244, 63, 210, ${0.46 + magentaMix * 0.28})` },
    { x: Math.cos(time * 0.41 + 4.0) * 0.24, y: Math.sin(time * 0.55 + 3.4) * 0.32, rad: 0.66, c: "rgba(139, 92, 246, 0.66)" },
    { x: Math.sin(time * 0.78 + 0.8) * 0.20, y: Math.cos(time * 0.71 + 0.6) * 0.20, rad: 0.46, c: `rgba(251, 146, 60, ${0.22 + energy * 0.14})` },
  ];
  for (let i = 0; i < clouds.length; i++) {
    const cl = clouds[i];
    const gx = cx + cl.x * r;
    const gy = cy + cl.y * r;
    const gr = r * (cl.rad + energy * 0.09);
    const cg = ctx.createRadialGradient(gx, gy, gr * 0.05, gx, gy, gr);
    cg.addColorStop(0, cl.c);
    cg.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.arc(gx, gy, gr, 0, Math.PI * 2);
    ctx.fill();
  }

  // Mirror-gloss top-left studio glass specular crescent
  const spec = ctx.createRadialGradient(
    cx - r * 0.34,
    cy - r * 0.36,
    r * 0.02,
    cx - r * 0.28,
    cy - r * 0.30,
    r * 0.46
  );
  spec.addColorStop(0, "rgba(255, 255, 255, 0.88)");
  spec.addColorStop(0.28, "rgba(224, 242, 254, 0.48)");
  spec.addColorStop(0.60, "rgba(125, 211, 252, 0.16)");
  spec.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = spec;
  ctx.beginPath();
  ctx.arc(cx - r * 0.28, cy - r * 0.30, r * 0.46, 0, Math.PI * 2);
  ctx.fill();

  // Crisp iridescent Fresnel glass rim
  ctx.globalCompositeOperation = "source-over";
  const rim = ctx.createRadialGradient(cx, cy, r * 0.70, cx, cy, r * 1.01);
  rim.addColorStop(0, "rgba(56, 214, 255, 0)");
  rim.addColorStop(0.74, "rgba(56, 214, 255, 0.36)");
  rim.addColorStop(0.92, "rgba(244, 63, 210, 0.54)");
  rim.addColorStop(1, "rgba(255, 255, 255, 0.72)");
  ctx.fillStyle = rim;
  ctx.fillRect(cx - r * 1.1, cy - r * 1.1, r * 2.2, r * 2.2);
  ctx.restore();
}

/**
 * AstraLiveOrb — ASTRA LIVE ORB 3.0
 *
 * True 3D volumetric ray-marched plasma/nebula energy sphere rendered via a
 * lightweight native WebGL fragment shader (zero extra Three.js chunk cost in
 * Live Call, crisp 60 FPS on mobile Android, full Canvas 2D volumetric fallback).
 */
export const AstraLiveOrb: React.FC<AstraLiveOrbProps> = ({
  state,
  isDarkMode = false,
  micAnalyserRef,
  aiAnalyserRef,
  isMicOn,
  isCallOnHold,
  sharedAudioRef,
  className = "",
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const particleRef = useRef<AstraLiveParticleFieldHandle | null>(null);

  const localAudioRef = useRef<LiveAudioFrame>(createLiveAudioFrame());
  const micBufRef = useRef<Uint8Array<ArrayBuffer>>(new Uint8Array(new ArrayBuffer(128)));
  const aiBufRef = useRef<Uint8Array<ArrayBuffer>>(new Uint8Array(new ArrayBuffer(128)));

  const stateRef = useRef(state);
  const isDarkRef = useRef(isDarkMode);
  const isMicOnRef = useRef(isMicOn);
  const isHoldRef = useRef(isCallOnHold);
  stateRef.current = state;
  isDarkRef.current = isDarkMode;
  isMicOnRef.current = isMicOn;
  isHoldRef.current = isCallOnHold;

  const [isTabVisible, setIsTabVisible] = useState(true);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setPrefersReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    }
    return undefined;
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVis = () => setIsTabVisible(document.visibilityState !== "hidden");
    onVis();
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  useEffect(() => {
    const mount = canvasMountRef.current;
    if (!mount || !isTabVisible) return undefined;

    const canvas = document.createElement("canvas");
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.display = "block";
    canvas.style.background = "transparent";
    mount.appendChild(canvas);

    const isSoftwareGl = detectSoftwareWebGL();
    const isSmallScreen = typeof window !== "undefined" && window.innerWidth < 640;

    let gl: WebGLRenderingContext | null = null;
    let program: WebGLProgram | null = null;
    let vertexBuffer: WebGLBuffer | null = null;
    let vertShader: WebGLShader | null = null;
    let fragShader: WebGLShader | null = null;
    let uniforms: UniformLocations | null = null;
    let fallbackCtx: CanvasRenderingContext2D | null = null;
    let contextLost = false;
    let usingWebGL = false;

    const initWebGL = (): boolean => {
      try {
        const ctx =
          (canvas.getContext("webgl", {
            alpha: true,
            antialias: !isSoftwareGl,
            premultipliedAlpha: true,
            powerPreference: "high-performance",
            depth: false,
            stencil: false,
          }) as WebGLRenderingContext | null) ||
          (canvas.getContext("experimental-webgl", {
            alpha: true,
            premultipliedAlpha: true,
            depth: false,
            stencil: false,
          }) as WebGLRenderingContext | null);

        if (!ctx) return false;
        gl = ctx;

        vertShader = compileShader(gl, gl.VERTEX_SHADER, ASTRA_ORB_VERTEX_SHADER);
        fragShader = compileShader(gl, gl.FRAGMENT_SHADER, ASTRA_ORB_FRAGMENT_SHADER);
        if (!vertShader || !fragShader) return false;

        program = gl.createProgram();
        if (!program) return false;
        gl.attachShader(program, vertShader);
        gl.attachShader(program, fragShader);
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
          gl.deleteProgram(program);
          program = null;
          return false;
        }

        gl.useProgram(program);

        vertexBuffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
        gl.bufferData(
          gl.ARRAY_BUFFER,
          new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
          gl.STATIC_DRAW
        );

        const posLoc = gl.getAttribLocation(program, "aPosition");
        gl.enableVertexAttribArray(posLoc);
        gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

        uniforms = {
          uTime: gl.getUniformLocation(program, "uTime"),
          uMorphPhase: gl.getUniformLocation(program, "uMorphPhase"),
          uFlowTime: gl.getUniformLocation(program, "uFlowTime"),
          uEnergy: gl.getUniformLocation(program, "uEnergy"),
          uBass: gl.getUniformLocation(program, "uBass"),
          uMid: gl.getUniformLocation(program, "uMid"),
          uTreble: gl.getUniformLocation(program, "uTreble"),
          uMorphAmp: gl.getUniformLocation(program, "uMorphAmp"),
          uBrightness: gl.getUniformLocation(program, "uBrightness"),
          uScaleBias: gl.getUniformLocation(program, "uScaleBias"),
          uConverge: gl.getUniformLocation(program, "uConverge"),
          uMagentaMix: gl.getUniformLocation(program, "uMagentaMix"),
          uGoldMix: gl.getUniformLocation(program, "uGoldMix"),
          uSaturation: gl.getUniformLocation(program, "uSaturation"),
          uDark: gl.getUniformLocation(program, "uDark"),
          uPulseWave: gl.getUniformLocation(program, "uPulseWave"),
          uMaterialize: gl.getUniformLocation(program, "uMaterialize"),
          uQuality: gl.getUniformLocation(program, "uQuality"),
        };

        gl.clearColor(0, 0, 0, 0);
        gl.disable(gl.DEPTH_TEST);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        return true;
      } catch {
        return false;
      }
    };

    const cleanupWebGL = () => {
      if (gl) {
        try {
          if (vertexBuffer) gl.deleteBuffer(vertexBuffer);
          if (vertShader) gl.deleteShader(vertShader);
          if (fragShader) gl.deleteShader(fragShader);
          if (program) gl.deleteProgram(program);
        } catch {
          // ignore cleanup errors on lost contexts
        }
      }
      vertexBuffer = null;
      vertShader = null;
      fragShader = null;
      program = null;
      uniforms = null;
    };

    usingWebGL = initWebGL();
    if (!usingWebGL) {
      cleanupWebGL();
      fallbackCtx = canvas.getContext("2d");
    }

    const onContextLost = (e: Event) => {
      e.preventDefault();
      contextLost = true;
    };
    const onContextRestored = () => {
      contextLost = false;
      cleanupWebGL();
      usingWebGL = initWebGL();
    };
    canvas.addEventListener("webglcontextlost", onContextLost, false);
    canvas.addEventListener("webglcontextrestored", onContextRestored, false);

    let cssSize = 320;
    const resize = () => {
      const rect = mount.getBoundingClientRect();
      const targetCss = Math.max(120, Math.round(Math.min(rect.width || 320, rect.height || 320)));
      cssSize = targetCss;
      const dprCap = isSoftwareGl ? 1 : isSmallScreen ? 1.5 : 2;
      const dpr = Math.min(window.devicePixelRatio || 1, dprCap);
      const px = Math.max(120, Math.round(targetCss * dpr));
      if (canvas.width !== px || canvas.height !== px) {
        canvas.width = px;
        canvas.height = px;
        if (gl && usingWebGL && !contextLost) {
          gl.viewport(0, 0, px, px);
        }
      }
    };
    resize();

    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    ro?.observe(mount);
    window.addEventListener("resize", resize);

    // Smoothly damped state values (frame-rate independent exponential damping)
    const initCfg = ORB_STATE_CONFIGS[stateRef.current];
    let rafId = 0;
    let lastNow = performance.now();
    let time = 0;
    let morphPhase = 0;
    let flowTime = 0;
    let smoothEnergy = 0;
    let smoothBass = 0;
    let smoothMid = 0;
    let smoothTreble = 0;
    let smoothSpeed = initCfg.speed;
    let smoothMorphAmp = initCfg.morphAmp;
    let smoothBrightness = initCfg.brightness;
    let smoothScaleBias = initCfg.scaleBias;
    let smoothFlow = initCfg.internalFlow;
    let smoothConverge = initCfg.converge;
    let smoothMagenta = initCfg.magentaMix;
    let smoothGold = initCfg.goldMix;
    let smoothSat = initCfg.saturation;
    let smoothDark = isDarkRef.current ? 1 : 0;
    let materialization = stateRef.current === "connecting" ? 0.16 : 1;
    let pulseWave = 0;
    let pulseCooldown = 1.2;

    const tick = (now: number) => {
      rafId = window.requestAnimationFrame(tick);
      const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
      lastNow = now;

      const curState = stateRef.current;
      const dark = isDarkRef.current;
      const cfg = ORB_STATE_CONFIGS[curState];
      const audio = sharedAudioRef ? sharedAudioRef.current : localAudioRef.current;

      // Sample real Web Audio analysers only (zero synthetic audio jitter)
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

      const targetEnergy =
        curState === "hold" || curState === "error"
          ? 0
          : curState === "muted"
            ? audio.aiEnergy * 0.85
            : audio.energy;

      const kFast = 1 - Math.exp(-dt * 7.5);
      const kMed = 1 - Math.exp(-dt * 4.2);
      const kSlow = 1 - Math.exp(-dt * 3.0);

      smoothEnergy += (targetEnergy - smoothEnergy) * kFast;
      smoothBass += ((curState === "hold" || curState === "error" ? 0 : audio.bass) - smoothBass) * kFast;
      smoothMid += ((curState === "hold" || curState === "error" ? 0 : audio.mid) - smoothMid) * kFast;
      smoothTreble += ((curState === "hold" || curState === "error" ? 0 : audio.treble) - smoothTreble) * kFast;

      const targetSpeed =
        cfg.speed +
        smoothEnergy * (curState === "speaking" ? 0.95 : curState === "user_speaking" ? 0.82 : 0.45);
      smoothSpeed += (targetSpeed - smoothSpeed) * kMed;
      smoothMorphAmp += (cfg.morphAmp - smoothMorphAmp) * kMed;
      smoothBrightness += (cfg.brightness - smoothBrightness) * kMed;
      smoothScaleBias += (cfg.scaleBias - smoothScaleBias) * kMed;
      smoothFlow += (cfg.internalFlow - smoothFlow) * kMed;
      smoothConverge += (cfg.converge - smoothConverge) * kSlow;
      smoothMagenta += (cfg.magentaMix - smoothMagenta) * kSlow;
      smoothGold += (cfg.goldMix - smoothGold) * kSlow;
      smoothSat += (cfg.saturation - smoothSat) * kSlow;
      smoothDark += ((dark ? 1 : 0) - smoothDark) * (1 - Math.exp(-dt * 7));

      if (curState === "connecting") {
        materialization = Math.min(0.95, materialization + dt * 0.55);
      } else {
        materialization = Math.min(1, materialization + dt * 2.2);
      }

      // Soft outward atmospheric pulse triggered gently on real speech peaks or slow idle cycle
      pulseCooldown -= dt;
      if (
        !prefersReducedMotion &&
        curState !== "hold" &&
        curState !== "error" &&
        pulseWave <= 0.001 &&
        ((smoothEnergy > 0.24 && pulseCooldown <= 0) || pulseCooldown <= -2.8)
      ) {
        pulseWave = 0.02;
        pulseCooldown = curState === "speaking" || curState === "user_speaking" ? 1.15 : 2.6;
      }
      if (pulseWave > 0) {
        pulseWave += dt * (0.48 + smoothEnergy * 0.42);
        if (pulseWave >= 1) pulseWave = 0;
      }

      if (!prefersReducedMotion) {
        time += dt * smoothSpeed;
        morphPhase += dt * (0.38 + smoothSpeed * 0.62);
        flowTime += dt * (smoothFlow * 0.85 + smoothEnergy * 0.9);
      } else {
        time += dt * 0.08;
        morphPhase += dt * 0.06;
        flowTime += dt * 0.09;
      }

      if (usingWebGL && gl && program && uniforms && !contextLost) {
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.uniform1f(uniforms.uTime, time);
        gl.uniform1f(uniforms.uMorphPhase, morphPhase);
        gl.uniform1f(uniforms.uFlowTime, flowTime);
        gl.uniform1f(uniforms.uEnergy, smoothEnergy);
        gl.uniform1f(uniforms.uBass, smoothBass);
        gl.uniform1f(uniforms.uMid, smoothMid);
        gl.uniform1f(uniforms.uTreble, smoothTreble);
        gl.uniform1f(uniforms.uMorphAmp, smoothMorphAmp);
        gl.uniform1f(uniforms.uBrightness, smoothBrightness);
        gl.uniform1f(uniforms.uScaleBias, smoothScaleBias);
        gl.uniform1f(uniforms.uConverge, smoothConverge);
        gl.uniform1f(uniforms.uMagentaMix, smoothMagenta);
        gl.uniform1f(uniforms.uGoldMix, smoothGold);
        gl.uniform1f(uniforms.uSaturation, smoothSat);
        gl.uniform1f(uniforms.uDark, smoothDark);
        gl.uniform1f(uniforms.uPulseWave, pulseWave);
        gl.uniform1f(uniforms.uMaterialize, materialization);
        gl.uniform1f(uniforms.uQuality, isSoftwareGl || isSmallScreen ? 0.65 : 1.0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      } else if (fallbackCtx) {
        const dprCap = isSmallScreen ? 1.5 : 2;
        const dpr = Math.min(window.devicePixelRatio || 1, dprCap);
        fallbackCtx.save();
        fallbackCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        renderVolumetricFallback2D(
          fallbackCtx,
          cssSize,
          time,
          morphPhase,
          smoothEnergy,
          smoothBrightness,
          smoothMagenta,
          dark,
          materialization
        );
        fallbackCtx.restore();
      }

      particleRef.current?.drawFrame({
        time,
        dt,
        state: curState,
        isDarkMode: dark,
        audio,
        smoothEnergy,
        materialization,
        prefersReducedMotion,
      });
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener("resize", resize);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      cleanupWebGL();
      if (canvas.parentNode === mount) {
        mount.removeChild(canvas);
      }
    };
  }, [aiAnalyserRef, isTabVisible, micAnalyserRef, prefersReducedMotion, sharedAudioRef]);

  return (
    <div
      ref={containerRef}
      role="img"
      aria-label={`Adi Live — ${ORB_STATE_CONFIGS[state].label}`}
      data-astra-live-state={state}
      className={`relative flex items-center justify-center shrink-0 select-none bg-transparent ${
        className ||
        "w-[258px] h-[258px] sm:w-[312px] sm:h-[312px] lg:w-[360px] lg:h-[360px] max-h-[45vh] max-w-[45vh]"
      }`}
      style={{
        backgroundColor: "transparent",
        willChange: "transform",
        transform: "translateZ(0)",
      }}
    >
      {/* Ultra-soft secondary floating ambient motes */}
      <AstraLiveParticleField ref={particleRef} isDarkMode={isDarkMode} />

      {/* Dedicated isolated WebGL canvas container (never re-created by React state changes) */}
      <div
        ref={canvasMountRef}
        className="relative z-[2] w-full h-full pointer-events-none"
        style={{ backgroundColor: "transparent" }}
      />

      {state === "muted" && (
        <div
          aria-hidden="true"
          className={`absolute bottom-[8%] z-[4] px-2.5 py-0.5 rounded-full text-[10px] font-semibold tracking-wide pointer-events-none ${
            isDarkMode
              ? "bg-slate-900/80 text-slate-200 border border-white/15"
              : "bg-white/90 text-slate-700 border border-slate-200/85 shadow-sm"
          }`}
        >
          Muted
        </div>
      )}
    </div>
  );
};

export default AstraLiveOrb;
