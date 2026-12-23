import React, { useEffect, useId, useMemo, useRef, useState } from "react";

export type AstraMorphingIntelligenceState =
  | "thinking"
  | "processing"
  | "generating"
  | "completed"
  | "error";

export interface AstraMorphingIntelligenceProps {
  state: AstraMorphingIntelligenceState;
  isDarkMode?: boolean;
  className?: string;
  title?: string;
}

const CX = 50;
const CY = 50;
const N = 80; // High uniform angular resolution for silky-smooth closed curves
const STRAND_COUNT = 8; // Tight, crisp concentric Sarvam-style nested ribbon contours

// Official Adi AI brand palette
const ADI_BLUE = "#1768F5";
const ADI_VIOLET = "#6339E9";
const ADI_MAGENTA = "#D72BBD";
const ADI_GOLD = "#F5A52A";

// Exact Adi AI center spark vector (centered at (636.2, 625.2) in native viewBox "485 476 302 298")
const ADI_SPARK_PATH =
  "M636.0,763.4L634.0,752.2L631.5,741.0L626.3,726.0L621.5,715.0L616.4,705.0L608.1,692.0L599.0,680.3L590.5,671.0L581.7,663.0L572.9,656.0L564.0,649.9L550.0,641.9L539.0,636.8L525.0,631.8L514.0,628.6L495.6,625.0L500.0,623.8L513.0,621.4L528.0,617.1L541.0,612.1L551.0,607.4L562.0,601.3L574.0,593.3L585.0,584.3L592.7,577.0L601.1,568.0L607.3,560.0L615.2,548.0L620.4,538.0L625.4,527.0L630.4,513.0L633.5,501.0L636.0,487.0L637.0,488.8L639.7,503.0L642.9,515.0L644.6,520.0L651.7,537.0L660.7,553.0L664.9,559.0L676.9,574.0L683.0,580.5L693.0,589.7L699.0,594.5L713.0,603.3L725.0,609.5L736.0,614.3L751.0,619.4L759.0,621.4L776.8,625.0L764.0,627.5L751.0,630.7L739.0,634.7L729.0,638.9L717.0,644.8L704.0,652.7L697.0,657.6L686.0,666.4L676.7,676.0L664.8,691.0L657.7,702.0L651.6,713.0L643.6,732.0L639.9,745.0L637.2,759.0Z";

interface MorphShape {
  name: string;
  /** Strictly periodic, seamless polar radii bounded compactly inside [12, 38.5] */
  radii: Float32Array;
  /** Progressive uniform twist across nested strands (radians, zero self-intersection) */
  twist: number;
  /** Innermost strand scale (clean negative-space aperture around the spark) */
  innerScale: number;
  /** Center spark scale inside the shape */
  sparkScale: number;
  /** Center spark opacity */
  sparkOpacity: number;
  /** Soft translucent base fill opacity */
  fillOpacity: number;
  /** Resting tilt angle (degrees) */
  tiltDeg: number;
}

function samplePeriodicRadii(fn: (theta: number) => number): Float32Array {
  const out = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const theta = (i / N) * Math.PI * 2 - Math.PI / 2;
    out[i] = Math.max(12, Math.min(38.5, fn(theta)));
  }
  return out;
}

/**
 * 9 pure, compact, symmetrical morphing silhouettes.
 * The opening Adi AI spark + 4-part swirl plays once smoothly during intro, then
 * cleanly hands off to ONE single unified concentric morphing shape — ZERO overlapping
 * dual shapes at any point during the animation loop!
 */
function buildMorphShapes(): MorphShape[] {
  return [
    // 1. Gemini Four-Point Star — crisp silky concave 4-point star
    {
      name: "gemini-four-point",
      radii: samplePeriodicRadii((t) => {
        const lobe = Math.pow(0.5 + 0.5 * Math.cos(4 * t), 1.6);
        return 13.5 + 24.5 * lobe;
      }),
      twist: 0.22,
      innerScale: 0.36,
      sparkScale: 0.22,
      sparkOpacity: 0.9,
      fillOpacity: 0.3,
      tiltDeg: 0,
    },

    // 2. Sarvam Six-Petal Bloom — luminous 6-fold curved swirling wave flower
    {
      name: "sarvam-six-petal",
      radii: samplePeriodicRadii((t) => {
        const p = Math.pow(0.5 + 0.5 * Math.cos(6 * t), 0.76);
        return 17.5 + 19.5 * p;
      }),
      twist: 0.68,
      innerScale: 0.42,
      sparkScale: 0.16,
      sparkOpacity: 0.55,
      fillOpacity: 0.18,
      tiltDeg: 15,
    },

    // 3. Swept Four-Blade Pinwheel — fast dynamic spiral vortex
    {
      name: "four-blade-pinwheel",
      radii: samplePeriodicRadii((t) => {
        const b = Math.pow(0.5 + 0.5 * Math.cos(4 * t), 1.18);
        return 15.0 + 22.5 * b;
      }),
      twist: 1.12,
      innerScale: 0.38,
      sparkScale: 0.2,
      sparkOpacity: 0.72,
      fillOpacity: 0.2,
      tiltDeg: 22,
    },

    // 4. Five-Petal Lotus — serene 5-fold flowing Sarvam flower
    {
      name: "five-petal-lotus",
      radii: samplePeriodicRadii((t) => {
        const p = Math.pow(0.5 + 0.5 * Math.cos(5 * t), 0.8);
        return 17.0 + 20.0 * p;
      }),
      twist: 0.58,
      innerScale: 0.4,
      sparkScale: 0.16,
      sparkOpacity: 0.55,
      fillOpacity: 0.2,
      tiltDeg: -12,
    },

    // 5. Cushioned Four-Point Gem — crisp smooth rounded diamond
    {
      name: "cushioned-diamond",
      radii: samplePeriodicRadii((t) => {
        const soft = Math.pow(0.5 + 0.5 * Math.cos(4 * t), 0.9);
        return 22.0 + 15.0 * soft;
      }),
      twist: 0.32,
      innerScale: 0.4,
      sparkScale: 0.24,
      sparkOpacity: 0.88,
      fillOpacity: 0.26,
      tiltDeg: 45,
    },

    // 6. Eight-Petal Rosette — delicate symmetrical mandala wave
    {
      name: "eight-petal-rosette",
      radii: samplePeriodicRadii((t) => {
        const p = Math.pow(0.5 + 0.5 * Math.cos(8 * t), 0.82);
        return 20.5 + 16.5 * p;
      }),
      twist: 0.46,
      innerScale: 0.42,
      sparkScale: 0.15,
      sparkOpacity: 0.5,
      fillOpacity: 0.18,
      tiltDeg: 0,
    },

    // 7. Lush Four-Leaf Bloom — rounded full 4-petal flower
    {
      name: "four-leaf-bloom",
      radii: samplePeriodicRadii((t) => {
        const p = Math.pow(0.5 + 0.5 * Math.cos(4 * t), 0.54);
        return 15.5 + 21.5 * p;
      }),
      twist: 0.42,
      innerScale: 0.38,
      sparkScale: 0.2,
      sparkOpacity: 0.75,
      fillOpacity: 0.22,
      tiltDeg: 10,
    },

    // 8. Sculptural Three-Fold Trefoil — sleek curved triangular knot
    {
      name: "sculptural-trefoil",
      radii: samplePeriodicRadii((t) => {
        const p = Math.pow(0.5 + 0.5 * Math.cos(3 * t), 0.78);
        return 16.5 + 20.5 * p;
      }),
      twist: 0.8,
      innerScale: 0.38,
      sparkScale: 0.18,
      sparkOpacity: 0.65,
      fillOpacity: 0.2,
      tiltDeg: 18,
    },

    // 9. Harmonic Wave Halo — crisp shimmering crown
    {
      name: "harmonic-wave-halo",
      radii: samplePeriodicRadii((t) => {
        return 27.0 + 6.5 * Math.cos(12 * t) + 2.0 * Math.cos(4 * t);
      }),
      twist: 0.3,
      innerScale: 0.52,
      sparkScale: 0.24,
      sparkOpacity: 0.88,
      fillOpacity: 0.15,
      tiltDeg: 0,
    },
  ];
}

const SHAPES = buildMorphShapes();
const SHAPE_COUNT = SHAPES.length;

/**
 * Builds the luminous 6-petal ribbed swirl vortex matching the user's reference
 * (Screenshot_20261221_133103_ChatGPT.jpg): 6 symmetrical swept spiral petals with
 * concentric fine ribbon ribs fanning smoothly from a glowing leading edge crest
 * around a clean open center housing the small Adi AI spark.
 * Appears ONLY during the one-time intro beat, then dissolves cleanly to 0 before
 * the subsequent morphing shapes begin (ZERO dual-shape overlap).
 */
interface IntroVortexPetal {
  fillD: string;
  ribs: { d: string; opacity: number; width: number }[];
  crestD: string;
}

function buildPetalCurve(
  baseDeg: number,
  ribFrac: number,
  rInner: number,
  rOuter: number,
  steps = 14
): { xs: number[]; ys: number[] } {
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < steps; i++) {
    const u = i / (steps - 1);
    const r =
      rInner +
      (rOuter - rInner) *
        (Math.pow(Math.sin(Math.pow(u, 0.72) * Math.PI * 0.94), 0.78) * (1 - 0.14 * ribFrac) +
          0.08 * (1 - u));
    const swirlDeg = u * 48 - ribFrac * (18 + 14 * Math.sin(u * Math.PI * 0.85));
    const rad = ((baseDeg + swirlDeg) * Math.PI) / 180;
    xs.push(CX + r * Math.cos(rad));
    ys.push(CY + r * Math.sin(rad));
  }
  return { xs, ys };
}

function pointsToSmoothOpenPath(xs: number[], ys: number[]): string {
  const n = xs.length;
  let d = `M${xs[0].toFixed(2)} ${ys[0].toFixed(2)}`;
  for (let i = 1; i < n; i++) {
    const p = i - 1;
    const mx = (xs[p] + xs[i]) * 0.5;
    const my = (ys[p] + ys[i]) * 0.5;
    d += `Q${xs[p].toFixed(2)} ${ys[p].toFixed(2)} ${mx.toFixed(2)} ${my.toFixed(2)}`;
  }
  d += `L${xs[n - 1].toFixed(2)} ${ys[n - 1].toFixed(2)}`;
  return d;
}

function buildIntroVortexPetals(): IntroVortexPetal[] {
  const petalCount = 6;
  const ribCount = 6;
  const rInner = 11.5;
  const rOuter = 38.0;
  const petals: IntroVortexPetal[] = [];

  for (let p = 0; p < petalCount; p++) {
    const baseDeg = p * (360 / petalCount) - 90;
    const leading = buildPetalCurve(baseDeg, 0, rInner, rOuter);
    const trailing = buildPetalCurve(baseDeg, 1, rInner + 1.5, rOuter - 2.5);

    const crestD = pointsToSmoothOpenPath(leading.xs, leading.ys);

    let fillD = pointsToSmoothOpenPath(leading.xs, leading.ys);
    for (let i = trailing.xs.length - 1; i >= 0; i--) {
      fillD += `L${trailing.xs[i].toFixed(2)} ${trailing.ys[i].toFixed(2)}`;
    }
    fillD += "Z";

    const ribs: { d: string; opacity: number; width: number }[] = [];
    for (let r = 1; r <= ribCount; r++) {
      const f = r / (ribCount + 0.35);
      const curve = buildPetalCurve(baseDeg, f, rInner + f * 1.4, rOuter - f * 2.2);
      ribs.push({
        d: pointsToSmoothOpenPath(curve.xs, curve.ys),
        opacity: +(0.68 - f * 0.44).toFixed(3),
        width: +(0.82 - f * 0.3).toFixed(2),
      });
    }

    petals.push({ fillD, ribs, crestD });
  }
  return petals;
}

const INTRO_VORTEX_PETALS = buildIntroVortexPetals();

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpAngleDeg(a: number, b: number, t: number): number {
  const diff = ((b - a + 540) % 360) - 180;
  return a + diff * t;
}

/**
 * Fast, snappy, ultra-smooth quintic glide with brief silhouette dwell.
 */
function fastDwellGlide(u: number): number {
  const dwell = 0.16;
  if (u <= dwell) return 0;
  const g = Math.min(1, (u - dwell) / (1 - dwell));
  return g * g * g * (g * (g * 6 - 15) + 10);
}

// Reusable scratch buffers (zero GC allocation at 60+ FPS in Chromium)
const curRadii = new Float32Array(N);
const px = new Float32Array(N);
const py = new Float32Array(N);

function buildClosedPath(xs: Float32Array, ys: Float32Array, tension = 0.18): string {
  let d = `M${xs[0].toFixed(2)} ${ys[0].toFixed(2)}`;
  for (let i = 0; i < N; i++) {
    const i0 = (i - 1 + N) % N;
    const i2 = (i + 1) % N;
    const i3 = (i + 2) % N;
    const c1x = xs[i] + (xs[i2] - xs[i0]) * tension;
    const c1y = ys[i] + (ys[i2] - ys[i0]) * tension;
    const c2x = xs[i2] - (xs[i3] - xs[i]) * tension;
    const c2y = ys[i2] - (ys[i3] - ys[i]) * tension;
    d += `C${c1x.toFixed(2)} ${c1y.toFixed(2)} ${c2x.toFixed(2)} ${c2y.toFixed(2)} ${xs[i2].toFixed(2)} ${ys[i2].toFixed(2)}`;
  }
  return d + "Z";
}

function buildMonotonicStrand(radii: Float32Array, scale: number, twistRad: number): string {
  for (let i = 0; i < N; i++) {
    const theta = (i / N) * Math.PI * 2 - Math.PI / 2 + twistRad;
    const r = radii[i] * scale;
    px[i] = CX + r * Math.cos(theta);
    py[i] = CY + r * Math.sin(theta);
  }
  return buildClosedPath(px, py, 0.18);
}

const STRAND_SPECS = Array.from({ length: STRAND_COUNT }, (_, idx) => {
  const frac = idx / (STRAND_COUNT - 1);
  const isOuter = idx === 0;
  return {
    frac,
    strokeDark: isOuter ? 2.1 : idx <= 2 ? 1.35 : 0.95,
    strokeLight: isOuter ? 2.0 : idx <= 2 ? 1.3 : 0.9,
    opDark: isOuter ? 0.96 : 0.8 - frac * 0.44,
    opLight: isOuter ? 0.94 : 0.74 - frac * 0.4,
    altGrad: idx % 2 === 1,
  };
});

// Duration of the one-time Adi AI logo swirl intro before handing off to morphing shapes (seconds)
const INTRO_DURATION_S = 0.65;
const HANDOFF_DURATION_S = 0.35;

function AstraMorphingIntelligenceInner({
  state,
  isDarkMode = false,
  className = "",
  title = "Adi AI",
}: AstraMorphingIntelligenceProps) {
  const rawId = useId();
  const uid = useMemo(() => rawId.replace(/[^a-zA-Z0-9_-]/g, "") || "ami3", [rawId]);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const introGroupRef = useRef<SVGGElement | null>(null);
  const morphGroupRef = useRef<SVGGElement | null>(null);
  const assemblyRef = useRef<SVGGElement | null>(null);
  const sparkGroupRef = useRef<SVGGElement | null>(null);
  const outerFillRef = useRef<SVGPathElement | null>(null);
  const crestRimRef = useRef<SVGPathElement | null>(null);
  const strandRefs = useRef<(SVGPathElement | null)[]>([]);
  const coreGlowRef = useRef<SVGCircleElement | null>(null);
  const pulseRingRef = useRef<SVGCircleElement | null>(null);
  const gradARef = useRef<SVGLinearGradientElement | null>(null);
  const gradBRef = useRef<SVGLinearGradientElement | null>(null);

  const stateRef = useRef<AstraMorphingIntelligenceState>(state);
  const isDarkRef = useRef(isDarkMode);
  const elapsedRef = useRef(0);
  const progressRef = useRef(0);
  const clockRef = useRef(0);
  const settleRef = useRef(0);
  const lastFrameRef = useRef<number | null>(null);

  stateRef.current = state;
  isDarkRef.current = isDarkMode;

  const [isVisible, setIsVisible] = useState(true);
  const [isTabVisible, setIsTabVisible] = useState(true);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  const showRestSpark = state === "completed" || state === "error";

  // Precomputed initial Gemini 4-point contour (hidden during the 0.65s intro swirl)
  const initialFrame = useMemo(() => {
    const s0 = SHAPES[0];
    const strands = STRAND_SPECS.map((m) => {
      const sc = lerp(0.98, s0.innerScale, Math.pow(m.frac, 0.9));
      return buildMonotonicStrand(s0.radii, sc, s0.twist * m.frac);
    });
    return { strands, outer: strands[0] };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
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
    const el = rootRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]) setIsVisible(entries[0].isIntersecting);
      },
      { threshold: 0.01 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVis = () => setIsTabVisible(document.visibilityState !== "hidden");
    onVis();
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  useEffect(() => {
    const shouldRun =
      (state === "thinking" ||
        state === "processing" ||
        state === "generating" ||
        state === "completed") &&
      isVisible &&
      isTabVisible &&
      !prefersReducedMotion;

    if (!shouldRun) {
      lastFrameRef.current = null;
      return undefined;
    }

    let rafId = 0;
    let settledFrames = 0;

    const tick = (now: number) => {
      const prev = lastFrameRef.current ?? now;
      lastFrameRef.current = now;
      const dt = Math.min(0.05, Math.max(0.001, (now - prev) / 1000));
      const curState = stateRef.current;
      const dark = isDarkRef.current;

      elapsedRef.current += dt;

      // Snappy, energetic Sarvam/Gemini pacing
      const shapeSpeed =
        curState === "generating"
          ? 0.8 // ~1.25s per transformation
          : curState === "processing"
          ? 0.68 // ~1.47s per transformation
          : curState === "thinking"
          ? 0.56 // ~1.78s per transformation
          : 0;

      const flowSpeed =
        curState === "generating" ? 2.5 : curState === "processing" ? 2.0 : 1.55;

      clockRef.current += dt * flowSpeed;
      const t = clockRef.current;

      // Strictly sequential one-time intro handoff (ZERO frames with two shapes visible):
      // 0.00..0.65s  -> ONLY Adi AI spark + 4 swirl arcs (morph opacity = 0)
      // 0.65..0.825s -> intro contracts & fades to 0 (morph STILL opacity = 0)
      // 0.825..1.00s -> morph blooms cleanly from 0 -> 1 (intro ALREADY opacity = 0)
      // > 1.00s      -> ONLY the single morphing shape (intro opacity = 0 permanently)
      const e = elapsedRef.current;
      const halfHandoff = HANDOFF_DURATION_S * 0.5;
      let introOp = 1;
      let morphOp = 0;
      let introScale = 1;
      let morphScale = 0.84;
      if (e > INTRO_DURATION_S) {
        const dtIntro = e - INTRO_DURATION_S;
        if (dtIntro < halfHandoff) {
          const hOut = Math.min(1, dtIntro / halfHandoff);
          const sOut = hOut * hOut * (3 - 2 * hOut);
          introOp = 1 - sOut;
          introScale = 1 - sOut * 0.14;
          morphOp = 0;
          morphScale = 0.84;
        } else {
          const hIn = Math.min(1, (dtIntro - halfHandoff) / halfHandoff);
          const sIn = hIn * hIn * (3 - 2 * hIn);
          introOp = 0;
          introScale = 0.86;
          morphOp = sIn;
          morphScale = 0.84 + sIn * 0.16;
        }
      }

      if (curState === "completed") {
        settleRef.current = Math.min(1, settleRef.current + dt * 3.0);
        introOp = 0;
      } else {
        settleRef.current = Math.max(0, settleRef.current - dt * 3.2);
        if (e > INTRO_DURATION_S + halfHandoff) {
          progressRef.current = (progressRef.current + dt * shapeSpeed) % SHAPE_COUNT;
        }
      }

      const raw = progressRef.current;
      const iA = Math.floor(raw) % SHAPE_COUNT;
      const iB = (iA + 1) % SHAPE_COUNT;
      const ease = fastDwellGlide(raw - Math.floor(raw));
      const settle = settleRef.current * settleRef.current * (3 - 2 * settleRef.current);

      const sA = SHAPES[iA];
      const sB = SHAPES[iB];
      const sHome = SHAPES[0];

      const breathe = 1 + 0.032 * Math.sin(t * 1.45);

      for (let i = 0; i < N; i++) {
        const rAB = lerp(sA.radii[i], sB.radii[i], ease);
        curRadii[i] = lerp(rAB, sHome.radii[i], settle) * breathe;
      }

      const baseTwist = lerp(lerp(sA.twist, sB.twist, ease), sHome.twist, settle);
      const twistNow = baseTwist * (0.86 + 0.28 * Math.sin(t * 1.1)) * (1 - settle * 0.4);
      const innerScale = lerp(lerp(sA.innerScale, sB.innerScale, ease), sHome.innerScale, settle);
      const fillOp = lerp(lerp(sA.fillOpacity, sB.fillOpacity, ease), sHome.fillOpacity, settle);

      const targetSparkScale = lerp(lerp(sA.sparkScale, sB.sparkScale, ease), 0.32, settle);
      const introActive = Math.min(1, introOp);
      const sparkScale =
        lerp(targetSparkScale, 0.32, introActive) * (0.94 + 0.1 * Math.sin(t * 1.9));
      const targetSparkOp = lerp(lerp(sA.sparkOpacity, sB.sparkOpacity, ease), 1, settle);
      const sparkOp = lerp(targetSparkOp, 1, introActive);

      const tilt =
        lerp(lerpAngleDeg(sA.tiltDeg, sB.tiltDeg, ease), 0, settle) +
        (1 - settle) * (t * 28 + Math.sin(t * 0.52) * 18);

      // Rotate the one-time intro swirl arcs cleanly
      if (introGroupRef.current) {
        introGroupRef.current.setAttribute("opacity", introOp.toFixed(3));
        introGroupRef.current.setAttribute(
          "transform",
          `translate(${CX} ${CY}) rotate(${(t * 68).toFixed(2)}) scale(${introScale.toFixed(3)}) translate(${-CX} ${-CY})`
        );
      }

      // Single unified morphing shape group (never co-visible with intro arcs after handoff)
      if (morphGroupRef.current) {
        morphGroupRef.current.setAttribute("opacity", morphOp.toFixed(3));
        morphGroupRef.current.setAttribute(
          "transform",
          `translate(${CX} ${CY}) scale(${morphScale.toFixed(3)}) translate(${-CX} ${-CY})`
        );
      }

      if (assemblyRef.current) {
        assemblyRef.current.setAttribute(
          "transform",
          `rotate(${(tilt % 360).toFixed(2)} ${CX} ${CY})`
        );
      }

      // Center Adi AI spark (always singular & crisp at the heart)
      if (sparkGroupRef.current) {
        const unitScale = sparkScale * 0.32;
        const sparkRot = (1 - settle) * Math.sin(t * 0.9) * 14;
        sparkGroupRef.current.setAttribute(
          "transform",
          `translate(${CX} ${CY}) rotate(${sparkRot.toFixed(2)}) scale(${unitScale.toFixed(4)}) translate(-636.2 -625.2)`
        );
        sparkGroupRef.current.setAttribute("opacity", sparkOp.toFixed(3));
      }

      // Update all 8 concentric silky Sarvam strands from the single pure contour
      if (morphOp > 0.01) {
        let outerD = "";
        for (let s = 0; s < STRAND_SPECS.length; s++) {
          const meta = STRAND_SPECS[s];
          const sc = lerp(0.98, innerScale, Math.pow(meta.frac, 0.92));
          const strandTwist =
            twistNow * (meta.frac - 0.1) +
            Math.sin(t * 0.95 - meta.frac * 1.4) * 0.07 * (1 - settle);
          const d = buildMonotonicStrand(curRadii, sc, strandTwist);
          if (s === 0) outerD = d;
          const el = strandRefs.current[s];
          if (el) el.setAttribute("d", d);
        }

        if (outerFillRef.current) {
          outerFillRef.current.setAttribute("d", outerD);
          outerFillRef.current.setAttribute(
            "opacity",
            (fillOp * (dark ? 0.95 : 0.78)).toFixed(3)
          );
        }
        if (crestRimRef.current) {
          crestRimRef.current.setAttribute("d", outerD);
        }
      }

      // Counter-rotating luminous brand gradients
      if (gradARef.current) {
        gradARef.current.setAttribute(
          "gradientTransform",
          `rotate(${((t * 42) % 360).toFixed(1)} ${CX} ${CY})`
        );
      }
      if (gradBRef.current) {
        gradBRef.current.setAttribute(
          "gradientTransform",
          `rotate(${((-t * 34) % 360).toFixed(1)} ${CX} ${CY})`
        );
      }

      if (coreGlowRef.current) {
        const cr = (innerScale * 38) * (0.9 + 0.12 * Math.sin(t * 1.8));
        coreGlowRef.current.setAttribute("r", cr.toFixed(2));
        coreGlowRef.current.setAttribute("opacity", (dark ? 0.56 : 0.34).toFixed(3));
      }

      if (pulseRingRef.current) {
        if (curState === "generating" && morphOp > 0.5) {
          const p = (t * 0.55) % 1;
          pulseRingRef.current.setAttribute("r", (22 + p * 20).toFixed(2));
          pulseRingRef.current.setAttribute(
            "opacity",
            ((1 - p) * (dark ? 0.44 : 0.28)).toFixed(3)
          );
        } else {
          pulseRingRef.current.setAttribute("opacity", "0");
        }
      }

      if (curState === "completed" && settleRef.current >= 1) {
        settledFrames += 1;
        if (settledFrames > 2) return;
      } else {
        settledFrames = 0;
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      lastFrameRef.current = null;
    };
  }, [state, isVisible, isTabVisible, prefersReducedMotion]);

  const themeClass = isDarkMode ? "astra-ami-dark" : "astra-ami-light";

  return (
    <div
      ref={rootRef}
      role="img"
      aria-label={title}
      data-astra-morph-state={state}
      className={`relative flex items-center justify-center bg-transparent select-none ${className}`}
      style={{ backgroundColor: "transparent", willChange: "transform", transform: "translateZ(0)" }}
    >
      {/* Active Astra Morphing Intelligence 3.0 */}
      <div
        className={`absolute inset-0 flex items-center justify-center transition-all duration-300 ease-out ${
          showRestSpark
            ? "opacity-0 scale-75 pointer-events-none"
            : "opacity-100 scale-100"
        }`}
      >
        <svg
          viewBox="0 0 100 100"
          shapeRendering="geometricPrecision"
          className={`w-full h-full overflow-visible ${themeClass}`}
          style={{ background: "transparent", willChange: "transform" }}
          aria-hidden="true"
        >
          <defs>
            <linearGradient
              ref={gradARef}
              id={`${uid}-grad-a`}
              gradientUnits="userSpaceOnUse"
              x1="12"
              y1="12"
              x2="88"
              y2="88"
            >
              <stop offset="0%" stopColor={ADI_BLUE} />
              <stop offset="34%" stopColor={ADI_VIOLET} />
              <stop offset="68%" stopColor={ADI_MAGENTA} />
              <stop offset="100%" stopColor={ADI_GOLD} />
            </linearGradient>

            <linearGradient
              ref={gradBRef}
              id={`${uid}-grad-b`}
              gradientUnits="userSpaceOnUse"
              x1="88"
              y1="14"
              x2="12"
              y2="86"
            >
              <stop offset="0%" stopColor={ADI_GOLD} />
              <stop offset="34%" stopColor={ADI_MAGENTA} />
              <stop offset="66%" stopColor={ADI_BLUE} />
              <stop offset="100%" stopColor={ADI_VIOLET} />
            </linearGradient>

            <radialGradient id={`${uid}-vol-fill`} cx="50%" cy="50%" r="52%">
              <stop
                offset="0%"
                stopColor={isDarkMode ? "#FFFFFF" : ADI_GOLD}
                stopOpacity={isDarkMode ? "0.22" : "0.14"}
              />
              <stop
                offset="48%"
                stopColor={ADI_VIOLET}
                stopOpacity={isDarkMode ? "0.4" : "0.32"}
              />
              <stop
                offset="82%"
                stopColor={ADI_MAGENTA}
                stopOpacity={isDarkMode ? "0.32" : "0.24"}
              />
              <stop
                offset="100%"
                stopColor={ADI_BLUE}
                stopOpacity={isDarkMode ? "0.48" : "0.38"}
              />
            </radialGradient>

            <linearGradient id={`${uid}-crest`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop
                offset="0%"
                stopColor={isDarkMode ? "#E0F2FE" : "#FFFFFF"}
                stopOpacity={isDarkMode ? "0.66" : "0.48"}
              />
              <stop offset="50%" stopColor="#FFFFFF" stopOpacity="0" />
              <stop
                offset="100%"
                stopColor={isDarkMode ? "#FDE68A" : "#E0E7FF"}
                stopOpacity={isDarkMode ? "0.52" : "0.34"}
              />
            </linearGradient>

            {/* Luminous 6-petal vortex gradients (matches reference Screenshot_20261221_133103_ChatGPT.jpg) */}
            <radialGradient id={`${uid}-vortex-fan`} cx="50%" cy="50%" r="46%">
              <stop offset="0%" stopColor={ADI_VIOLET} stopOpacity={isDarkMode ? "0.08" : "0.06"} />
              <stop offset="52%" stopColor={ADI_BLUE} stopOpacity={isDarkMode ? "0.28" : "0.2"} />
              <stop offset="86%" stopColor={ADI_VIOLET} stopOpacity={isDarkMode ? "0.34" : "0.24"} />
              <stop offset="100%" stopColor={ADI_MAGENTA} stopOpacity={isDarkMode ? "0.26" : "0.18"} />
            </radialGradient>

            <linearGradient id={`${uid}-vortex-crest`} x1="0%" y1="100%" x2="100%" y2="0%">
              <stop offset="0%" stopColor={ADI_BLUE} />
              <stop offset="36%" stopColor={isDarkMode ? "#E0E7FF" : "#FFFFFF"} />
              <stop offset="68%" stopColor={ADI_MAGENTA} />
              <stop offset="100%" stopColor={isDarkMode ? "#67E8F9" : ADI_VIOLET} />
            </linearGradient>

            <linearGradient id={`${uid}-vortex-rib`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor={isDarkMode ? "#67E8F9" : ADI_BLUE} />
              <stop offset="52%" stopColor={ADI_VIOLET} />
              <stop offset="100%" stopColor={ADI_MAGENTA} />
            </linearGradient>

            <linearGradient
              id={`${uid}-spark-grad`}
              gradientUnits="userSpaceOnUse"
              x1="495.6"
              y1="625.0"
              x2="776.8"
              y2="625.0"
            >
              <stop offset="0.05" stopColor="#3889fb" />
              <stop offset="0.22" stopColor="#0f51fb" />
              <stop offset="0.4" stopColor="#6339E9" />
              <stop offset="0.65" stopColor="#D72BBD" />
              <stop offset="0.95" stopColor="#F5A52A" />
            </linearGradient>

            <radialGradient id={`${uid}-core`} cx="50%" cy="50%" r="50%">
              <stop
                offset="0%"
                stopColor={isDarkMode ? "#FFFFFF" : ADI_BLUE}
                stopOpacity={isDarkMode ? "0.5" : "0.14"}
              />
              <stop
                offset="58%"
                stopColor={ADI_VIOLET}
                stopOpacity={isDarkMode ? "0.22" : "0.06"}
              />
              <stop offset="100%" stopColor={ADI_BLUE} stopOpacity="0" />
            </radialGradient>
          </defs>

          {/* Subtle expanding streaming pulse ring (GENERATING state only) */}
          <circle
            ref={pulseRingRef}
            cx={CX}
            cy={CY}
            r={24}
            fill="none"
            stroke={`url(#${uid}-grad-b)`}
            strokeWidth="1.2"
            opacity="0"
          />

          {/* Soft central light bloom */}
          <circle
            ref={coreGlowRef}
            cx={CX}
            cy={CY}
            r={14}
            fill={`url(#${uid}-core)`}
            opacity={isDarkMode ? "0.48" : "0.28"}
          />

          {/* One-time opening 6-petal luminous swirl vortex (fades cleanly to 0 before morphing begins) */}
          <g ref={introGroupRef} opacity={prefersReducedMotion ? "0" : "1"}>
            {INTRO_VORTEX_PETALS.map((petal, idx) => (
              <g key={idx}>
                <path d={petal.fillD} fill={`url(#${uid}-vortex-fan)`} opacity="0.72" />
                {petal.ribs.map((rib, rIdx) => (
                  <path
                    key={rIdx}
                    d={rib.d}
                    fill="none"
                    stroke={`url(#${uid}-vortex-rib)`}
                    strokeWidth={isDarkMode ? rib.width : rib.width * 0.95}
                    strokeOpacity={isDarkMode ? rib.opacity : rib.opacity * 0.85}
                    strokeLinecap="round"
                  />
                ))}
                <path
                  d={petal.crestD}
                  fill="none"
                  stroke={`url(#${uid}-vortex-crest)`}
                  strokeWidth={isDarkMode ? "1.65" : "1.45"}
                  strokeOpacity={isDarkMode ? "0.95" : "0.88"}
                  strokeLinecap="round"
                />
              </g>
            ))}
          </g>

          {/* Single unified concentric morphing shape (NEVER co-visible with intro arcs after handoff) */}
          <g ref={morphGroupRef} opacity={prefersReducedMotion ? "1" : "0"}>
            <g ref={assemblyRef}>
              {/* Single clean soft volumetric fill */}
              <path
                ref={outerFillRef}
                d={initialFrame.outer}
                fill={`url(#${uid}-vol-fill)`}
                opacity="0.28"
              />

              {/* 8 concentric silky Sarvam strands from the exact same pure contour */}
              {STRAND_SPECS.map((meta, idx) => (
                <path
                  key={idx}
                  ref={(el) => {
                    strandRefs.current[idx] = el;
                  }}
                  d={initialFrame.strands[idx]}
                  fill="none"
                  stroke={`url(#${uid}-grad-${meta.altGrad ? "b" : "a"})`}
                  strokeWidth={isDarkMode ? meta.strokeDark : meta.strokeLight}
                  strokeOpacity={isDarkMode ? meta.opDark : meta.opLight}
                  strokeLinejoin="round"
                />
              ))}

              {/* Crisp specular outer rim sheen */}
              <path
                ref={crestRimRef}
                d={initialFrame.outer}
                fill="none"
                stroke={`url(#${uid}-crest)`}
                strokeWidth={isDarkMode ? "0.95" : "0.8"}
                strokeLinejoin="round"
              />
            </g>
          </g>

          {/* Single exact Adi AI center spark (always singular & crisp at the center) */}
          <g
            ref={sparkGroupRef}
            transform={`translate(${CX} ${CY}) scale(${(0.32 * 0.32).toFixed(4)}) translate(-636.2 -625.2)`}
            opacity="1"
          >
            <path d={ADI_SPARK_PATH} fill={`url(#${uid}-spark-grad)`} />
          </g>
        </svg>
      </div>

      {/* Smooth handoff to resting permanent Adi AI spark emblem on completed / error */}
      <img
        src="/spark-logo.svg"
        alt="Adi AI"
        draggable={false}
        className={`w-[72%] h-[72%] object-contain select-none transition-all duration-300 ease-out ${
          showRestSpark
            ? "opacity-100 scale-100"
            : "opacity-0 scale-50 pointer-events-none"
        } ${state === "error" ? "opacity-80 saturate-75" : ""}`}
      />
    </div>
  );
}

export const AstraMorphingIntelligence = React.memo(
  AstraMorphingIntelligenceInner,
  (prev, next) =>
    prev.state === next.state &&
    prev.isDarkMode === next.isDarkMode &&
    prev.className === next.className &&
    prev.title === next.title
);

export default AstraMorphingIntelligence;
