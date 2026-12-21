import React, { useEffect, useId, useMemo, useRef, useState } from "react";

export type AstraInfinitySwirlState =
  | "thinking"
  | "processing"
  | "generating"
  | "completed"
  | "error";

export interface AstraInfinitySwirlProps {
  state: AstraInfinitySwirlState;
  isDarkMode?: boolean;
  className?: string;
  title?: string;
}

const CX = 50;
const CY = 50;

// Official Adi AI color identity
const ADI_BLUE = "#1768F5";
const ADI_PURPLE = "#6339E9";
const ADI_PINK = "#D72BBD";
const ADI_YELLOW = "#F5A52A";

// Flowing Sarvam-style multi-stop color waves cycling smoothly across each blade
const BLADE_GRADIENTS = [
  // Blade 0: Blue -> Electric Indigo -> Purple (shimmers into cyan-violet-magenta)
  {
    stops: [
      {
        offset: "0%",
        base: ADI_BLUE,
        wave: `${ADI_BLUE};#2F5BFF;${ADI_PURPLE};#1E8BFF;${ADI_BLUE}`,
      },
      {
        offset: "50%",
        base: "#3457F2",
        wave: `#3457F2;${ADI_PURPLE};${ADI_PINK};${ADI_BLUE};#3457F2`,
      },
      {
        offset: "100%",
        base: ADI_PURPLE,
        wave: `${ADI_PURPLE};${ADI_PINK};#4F46E5;${ADI_PURPLE};${ADI_PURPLE}`,
      },
    ],
    highlight: "#A9CEFF",
    ribbon: "#E0F2FE",
  },
  // Blade 1: Golden Yellow -> Coral Rose -> Magenta
  {
    stops: [
      {
        offset: "0%",
        base: ADI_YELLOW,
        wave: `${ADI_YELLOW};#F97316;${ADI_PINK};#FBBF24;${ADI_YELLOW}`,
      },
      {
        offset: "50%",
        base: "#F26E6F",
        wave: `#F26E6F;${ADI_PINK};${ADI_YELLOW};#FB7185;#F26E6F`,
      },
      {
        offset: "100%",
        base: ADI_PINK,
        wave: `${ADI_PINK};${ADI_PURPLE};#F43F5E;${ADI_YELLOW};${ADI_PINK}`,
      },
    ],
    highlight: "#FFE4A3",
    ribbon: "#FEF3C7",
  },
  // Blade 2: Magenta -> Violet -> Royal Purple
  {
    stops: [
      {
        offset: "0%",
        base: ADI_PINK,
        wave: `${ADI_PINK};#EC4899;${ADI_YELLOW};${ADI_PURPLE};${ADI_PINK}`,
      },
      {
        offset: "50%",
        base: "#A233D8",
        wave: `#A233D8;${ADI_BLUE};${ADI_PINK};#C026D3;#A233D8`,
      },
      {
        offset: "100%",
        base: ADI_PURPLE,
        wave: `${ADI_PURPLE};${ADI_BLUE};#9333EA;${ADI_PINK};${ADI_PURPLE}`,
      },
    ],
    highlight: "#F7B5F0",
    ribbon: "#FAE8FF",
  },
  // Blade 3: Purple -> Indigo -> Electric Blue
  {
    stops: [
      {
        offset: "0%",
        base: ADI_PURPLE,
        wave: `${ADI_PURPLE};${ADI_PINK};${ADI_BLUE};#7C3AED;${ADI_PURPLE}`,
      },
      {
        offset: "50%",
        base: "#3E52F0",
        wave: `#3E52F0;${ADI_BLUE};#8B5CF6;${ADI_PINK};#3E52F0`,
      },
      {
        offset: "100%",
        base: ADI_BLUE,
        wave: `${ADI_BLUE};#06B6D4;${ADI_PURPLE};#2563EB;${ADI_BLUE}`,
      },
    ],
    highlight: "#C4B5FD",
    ribbon: "#EDE9FE",
  },
] as const;

const BLADE_ANGLES = [0, 90, 180, 270] as const;
// Gentle liquid wave phase lag across blades (verified zero collisions across all transitions)
const BLADE_PHASE_OFFSETS = [0, -0.14, -0.28, -0.42] as const;

const KEY_SPLINES = "0.45 0 0.55 1;0.42 0 0.58 1;0.45 0 0.55 1;0.42 0 0.58 1";
const KEY_TIMES = "0;0.25;0.5;0.75;1";

interface Point {
  x: number;
  y: number;
}

/**
 * Generates a single silky-smooth interlocking crescent blade plus two delicate
 * internal ribbon-sheen curves. Guaranteed identical Bezier command count across
 * all 4 morph keyframes so SMIL interpolation stays fluid with zero glitches.
 */
function buildInterlockingBlade(opts: {
  startDeg: number;
  sweepDeg: number;
  rStart: number;
  rEnd: number;
  rMidBow: number;
  maxW: number;
  wPower: number;
  bellyBias: number;
  rEase: number;
}): { bodyPath: string; highlightPath: string; innerRibbonPath: string } {
  const N = 14;
  const outer: Point[] = [];
  const inner: Point[] = [];
  const highlight: Point[] = [];
  const innerRibbon: Point[] = [];

  for (let i = 0; i < N; i++) {
    const t = i / (N - 1);
    const te = 1 - Math.pow(1 - t, opts.rEase);
    const rCenter =
      opts.rStart +
      (opts.rEnd - opts.rStart) * te +
      opts.rMidBow * Math.sin(t * Math.PI);
    const ang = opts.startDeg + opts.sweepDeg * t;
    const rad = (ang * Math.PI) / 180;
    const nx = Math.cos(rad);
    const ny = Math.sin(rad);

    const tb = Math.max(0, Math.min(1, t + opts.bellyBias * t * (1 - t)));
    const w = opts.maxW * Math.pow(Math.sin(tb * Math.PI), opts.wPower);

    outer.push({ x: CX + (rCenter + w * 0.5) * nx, y: CY + (rCenter + w * 0.5) * ny });
    inner.push({ x: CX + (rCenter - w * 0.5) * nx, y: CY + (rCenter - w * 0.5) * ny });

    if (i >= 1 && i <= N - 2) {
      highlight.push({
        x: CX + (rCenter + w * 0.25) * nx,
        y: CY + (rCenter + w * 0.25) * ny,
      });
      innerRibbon.push({
        x: CX + (rCenter - w * 0.08) * nx,
        y: CY + (rCenter - w * 0.08) * ny,
      });
    }
  }

  const back = [...inner].reverse();
  const ring = [...outer, ...back.slice(1, back.length - 1)];
  const M = ring.length;

  let bodyPath = `M ${ring[0].x.toFixed(2)} ${ring[0].y.toFixed(2)}`;
  for (let i = 0; i < M; i++) {
    const p0 = ring[(i - 1 + M) % M];
    const p1 = ring[i];
    const p2 = ring[(i + 1) % M];
    const p3 = ring[(i + 2) % M];
    const isTip = i === 0 || i === N - 2 || i === N - 1 || i === M - 1;
    const tns = isTip ? 0.12 : 0.2;
    const c1x = p1.x + (p2.x - p0.x) * tns;
    const c1y = p1.y + (p2.y - p0.y) * tns;
    const c2x = p2.x - (p3.x - p1.x) * tns;
    const c2y = p2.y - (p3.y - p1.y) * tns;
    bodyPath += ` C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  bodyPath += " Z";

  const makeSmoothCurve = (pts: Point[]): string => {
    let d = `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[Math.min(pts.length - 1, i + 2)];
      const c1x = p1.x + (p2.x - p0.x) * 0.2;
      const c1y = p1.y + (p2.y - p0.y) * 0.2;
      const c2x = p2.x - (p3.x - p1.x) * 0.2;
      const c2y = p2.y - (p3.y - p1.y) * 0.2;
      d += ` C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
    }
    return d;
  };

  return {
    bodyPath,
    highlightPath: makeSmoothCurve(highlight),
    innerRibbonPath: makeSmoothCurve(innerRibbon),
  };
}

// 4 distinctly different Sarvam-style interlocking formations (verified 0 overlaps across all states & midpoints)
const FRAME_VORTEX = buildInterlockingBlade({
  startDeg: 112,
  sweepDeg: 132,
  rStart: 12.2,
  rEnd: 33.4,
  rMidBow: 2.0,
  maxW: 11.2,
  wPower: 0.62,
  bellyBias: -0.22,
  rEase: 1.5,
});

const FRAME_BLOOM = buildInterlockingBlade({
  startDeg: 100,
  sweepDeg: 146,
  rStart: 18.6,
  rEnd: 41.2,
  rMidBow: 4.3,
  maxW: 12.4,
  wPower: 0.56,
  bellyBias: -0.1,
  rEase: 1.4,
});

const FRAME_TWIST = buildInterlockingBlade({
  startDeg: 122,
  sweepDeg: 152,
  rStart: 15.8,
  rEnd: 40.2,
  rMidBow: 1.8,
  maxW: 8.8,
  wPower: 0.7,
  bellyBias: 0.16,
  rEase: 1.75,
});

const FRAME_HALO = buildInterlockingBlade({
  startDeg: 108,
  sweepDeg: 122,
  rStart: 25.0,
  rEnd: 39.8,
  rMidBow: 3.4,
  maxW: 10.4,
  wPower: 0.58,
  bellyBias: -0.18,
  rEase: 1.25,
});

// Unified choreography: Tight Vortex -> Wide Bloom -> Helical Twist -> Open Halo -> back to Vortex
const BODY_MORPH_VALUES = `${FRAME_VORTEX.bodyPath};${FRAME_BLOOM.bodyPath};${FRAME_TWIST.bodyPath};${FRAME_HALO.bodyPath};${FRAME_VORTEX.bodyPath}`;
const HIGHLIGHT_MORPH_VALUES = `${FRAME_VORTEX.highlightPath};${FRAME_BLOOM.highlightPath};${FRAME_TWIST.highlightPath};${FRAME_HALO.highlightPath};${FRAME_VORTEX.highlightPath}`;
const RIBBON_MORPH_VALUES = `${FRAME_VORTEX.innerRibbonPath};${FRAME_BLOOM.innerRibbonPath};${FRAME_TWIST.innerRibbonPath};${FRAME_HALO.innerRibbonPath};${FRAME_VORTEX.innerRibbonPath}`;

function AstraInfinitySwirlInner({
  state,
  isDarkMode = false,
  className = "",
  title = "Adi AI",
}: AstraInfinitySwirlProps) {
  const rawId = useId();
  const uid = useMemo(() => rawId.replace(/[^a-zA-Z0-9_-]/g, "") || "swirl", [rawId]);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [isVisible, setIsVisible] = useState(true);
  const [isTabVisible, setIsTabVisible] = useState(true);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  const isActive =
    state === "thinking" || state === "processing" || state === "generating";
  const showSpark = state === "completed" || state === "error";

  // Reduced motion preference
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setPrefersReducedMotion(mq.matches);
    const onChange = (event: MediaQueryListEvent) => setPrefersReducedMotion(event.matches);
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    }
    return undefined;
  }, []);

  // Pause when scrolled out of viewport
  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setIsVisible(entry.isIntersecting);
      },
      { threshold: 0.01 }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // Pause when tab is hidden
  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVisibility = () => setIsTabVisible(document.visibilityState !== "hidden");
    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  const shouldAnimate = isActive && isVisible && isTabVisible && !prefersReducedMotion;

  // Pause/resume SMIL SVG animations cleanly
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    try {
      if (shouldAnimate) {
        if (typeof svg.unpauseAnimations === "function") svg.unpauseAnimations();
      } else {
        if (typeof svg.pauseAnimations === "function") svg.pauseAnimations();
      }
    } catch {
      // ignore unsupported SVG DOM animation APIs
    }
  }, [shouldAnimate]);

  const morphDuration =
    state === "generating" ? 3.2 : state === "processing" ? 4.2 : 5.4;
  const waveDuration =
    state === "generating" ? 3.6 : state === "processing" ? 4.6 : 6.0;
  const showEnergyRing = state === "generating" && !prefersReducedMotion;
  const stateClass =
    state === "generating"
      ? "astra-swirl-state-generating"
      : state === "processing"
      ? "astra-swirl-state-processing"
      : "astra-swirl-state-thinking";

  return (
    <div
      ref={rootRef}
      role="img"
      aria-label={title}
      data-astra-swirl-state={state}
      className={`astra-swirl-root relative flex items-center justify-center bg-transparent select-none ${
        !shouldAnimate ? "astra-swirl-paused" : ""
      } ${className}`}
      style={{ backgroundColor: "transparent" }}
    >
      {/* Active Four-Part Interlocking Swirl Symbol with Sarvam-style Formation Morphing */}
      <div
        className={`astra-swirl-layer absolute inset-0 flex items-center justify-center transition-all duration-500 ease-out ${
          showSpark
            ? "opacity-0 scale-75 pointer-events-none"
            : "opacity-100 scale-100"
        }`}
      >
        <svg
          ref={svgRef}
          viewBox="0 0 100 100"
          className={`w-full h-full overflow-visible ${
            isDarkMode ? "astra-swirl-dark" : "astra-swirl-light"
          } ${stateClass}`}
          style={{ background: "transparent" }}
          aria-hidden="true"
        >
          <defs>
            {/* Flowing multi-stop color-wave gradients aligned with each blade's inner -> outer curve */}
            {BLADE_GRADIENTS.map((g, idx) => (
              <linearGradient
                key={idx}
                id={`${uid}-blade-grad-${idx}`}
                gradientUnits="userSpaceOnUse"
                x1="44"
                y1="68"
                x2="34"
                y2="10"
              >
                {g.stops.map((stop) => (
                  <stop key={stop.offset} offset={stop.offset} stopColor={stop.base}>
                    {shouldAnimate && (
                      <animate
                        attributeName="stop-color"
                        values={stop.wave}
                        dur={`${(waveDuration + idx * 0.35).toFixed(2)}s`}
                        repeatCount="indefinite"
                      />
                    )}
                  </stop>
                ))}
                {shouldAnimate && (
                  <animateTransform
                    attributeName="gradientTransform"
                    type="rotate"
                    values="-28 50 50;30 50 50;-28 50 50"
                    dur={`${(waveDuration * 0.92 + idx * 0.25).toFixed(2)}s`}
                    repeatCount="indefinite"
                  />
                )}
              </linearGradient>
            ))}

            {/* Luminous outer-spine specular highlight gradient */}
            {BLADE_GRADIENTS.map((g, idx) => (
              <linearGradient
                key={`hl-${idx}`}
                id={`${uid}-blade-hl-${idx}`}
                gradientUnits="userSpaceOnUse"
                x1="42"
                y1="64"
                x2="38"
                y2="12"
              >
                <stop offset="0%" stopColor={g.highlight} stopOpacity="0" />
                <stop
                  offset="36%"
                  stopColor={g.highlight}
                  stopOpacity={isDarkMode ? "0.9" : "0.72"}
                />
                <stop
                  offset="68%"
                  stopColor="#FFFFFF"
                  stopOpacity={isDarkMode ? "0.78" : "0.52"}
                />
                <stop offset="100%" stopColor={g.highlight} stopOpacity="0" />
              </linearGradient>
            ))}

            {/* Soft internal ribbon sheen gradient (layered Sarvam-like energy lines) */}
            {BLADE_GRADIENTS.map((g, idx) => (
              <linearGradient
                key={`rb-${idx}`}
                id={`${uid}-blade-rb-${idx}`}
                gradientUnits="userSpaceOnUse"
                x1="44"
                y1="62"
                x2="36"
                y2="16"
              >
                <stop offset="0%" stopColor={g.ribbon} stopOpacity="0" />
                <stop
                  offset="50%"
                  stopColor={g.ribbon}
                  stopOpacity={isDarkMode ? "0.5" : "0.34"}
                />
                <stop offset="100%" stopColor={g.ribbon} stopOpacity="0" />
              </linearGradient>
            ))}

            {/* Outward luminous energy ring gradient (generating state only) */}
            <linearGradient id={`${uid}-ring-grad`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor={ADI_BLUE} stopOpacity="0.68" />
              <stop offset="35%" stopColor={ADI_PURPLE} stopOpacity="0.58" />
              <stop offset="70%" stopColor={ADI_PINK} stopOpacity="0.52" />
              <stop offset="100%" stopColor={ADI_YELLOW} stopOpacity="0.48" />
            </linearGradient>

            {/* Restrained central ambient illumination */}
            <radialGradient id={`${uid}-core-glow`} cx="50%" cy="50%" r="50%">
              <stop
                offset="0%"
                stopColor={isDarkMode ? "#FFFFFF" : ADI_PURPLE}
                stopOpacity={isDarkMode ? "0.24" : "0.1"}
              />
              <stop
                offset="52%"
                stopColor={ADI_BLUE}
                stopOpacity={isDarkMode ? "0.14" : "0.05"}
              />
              <stop offset="100%" stopColor={ADI_BLUE} stopOpacity="0" />
            </radialGradient>
          </defs>

          {/* Subtle outward energy wave ring (generating state only) */}
          {showEnergyRing && (
            <circle
              cx={CX}
              cy={CY}
              r={36}
              fill="none"
              stroke={`url(#${uid}-ring-grad)`}
              strokeWidth="1.5"
              className="astra-swirl-energy-ring"
            />
          )}

          {/* Soft central ambient glow */}
          <circle
            cx={CX}
            cy={CY}
            r={26}
            fill={`url(#${uid}-core-glow)`}
            className="astra-swirl-core-glow"
          />

          {/* Main unified 4-part interlocking swirl assembly */}
          <g className="astra-swirl-assembly">
            {BLADE_ANGLES.map((angle, idx) => {
              const beginOffset = `${BLADE_PHASE_OFFSETS[idx].toFixed(2)}s`;
              const dur = `${morphDuration.toFixed(2)}s`;
              return (
                <g
                  key={angle}
                  className={`astra-swirl-blade astra-swirl-blade-${idx}`}
                  data-blade-index={idx}
                >
                  <g transform={`rotate(${angle} ${CX} ${CY})`}>
                    {/* Primary interlocking spiral blade body */}
                    <path
                      d={FRAME_VORTEX.bodyPath}
                      fill={`url(#${uid}-blade-grad-${idx})`}
                      className="astra-swirl-blade-fill"
                    >
                      <animate
                        attributeName="d"
                        dur={dur}
                        begin={beginOffset}
                        values={BODY_MORPH_VALUES}
                        keyTimes={KEY_TIMES}
                        keySplines={KEY_SPLINES}
                        calcMode="spline"
                        repeatCount="indefinite"
                      />
                    </path>

                    {/* Inner silky ribbon echo line */}
                    <path
                      d={FRAME_VORTEX.innerRibbonPath}
                      fill="none"
                      stroke={`url(#${uid}-blade-rb-${idx})`}
                      strokeWidth={isDarkMode ? "1.0" : "0.85"}
                      strokeLinecap="round"
                      pointerEvents="none"
                    >
                      <animate
                        attributeName="d"
                        dur={dur}
                        begin={beginOffset}
                        values={RIBBON_MORPH_VALUES}
                        keyTimes={KEY_TIMES}
                        keySplines={KEY_SPLINES}
                        calcMode="spline"
                        repeatCount="indefinite"
                      />
                    </path>

                    {/* Delicate luminous specular highlight along the outer convex arc */}
                    <path
                      d={FRAME_VORTEX.highlightPath}
                      fill="none"
                      stroke={`url(#${uid}-blade-hl-${idx})`}
                      strokeWidth={isDarkMode ? "1.5" : "1.2"}
                      strokeLinecap="round"
                      pointerEvents="none"
                    >
                      <animate
                        attributeName="d"
                        dur={dur}
                        begin={beginOffset}
                        values={HIGHLIGHT_MORPH_VALUES}
                        keyTimes={KEY_TIMES}
                        keySplines={KEY_SPLINES}
                        calcMode="spline"
                        repeatCount="indefinite"
                      />
                    </path>
                  </g>
                </g>
              );
            })}
          </g>
        </svg>
      </div>

      {/* Completed / Error Spark Logo (smooth transition when response finishes) */}
      <img
        src="/spark-logo.svg"
        alt="Adi AI"
        draggable={false}
        className={`w-[78%] h-[78%] object-contain select-none transition-all duration-500 ease-out ${
          showSpark
            ? "opacity-100 scale-100"
            : "opacity-0 scale-50 pointer-events-none"
        } ${state === "error" ? "opacity-80 saturate-75" : ""}`}
      />
    </div>
  );
}

export const AstraInfinitySwirl = React.memo(
  AstraInfinitySwirlInner,
  (prev, next) =>
    prev.state === next.state &&
    prev.isDarkMode === next.isDarkMode &&
    prev.className === next.className &&
    prev.title === next.title
);

export default AstraInfinitySwirl;
