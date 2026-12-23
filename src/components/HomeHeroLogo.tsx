import React, { useEffect, useState } from "react";
import { motion } from "motion/react";

// Plays ONLY ONCE on initial app launch after the SplashScreen clears.
// Navigating back to the home screen or opening a new chat renders /logo.svg statically.
let hasPlayedHomeLogoEntrance = false;

export interface HomeHeroLogoProps {
  className?: string;
  title?: string;
  /** True once any full-screen splash overlay has finished so the entrance plays visibly. */
  ready?: boolean;
}

/**
 * HomeHeroLogo — Animates the REAL official Adi AI `/logo.svg` with its exact
 * authentic colors (violet, electric blue, cyan, hot magenta, orange & gold).
 * Uses pure GPU transform/opacity choreography so it plays silky-smooth on every
 * mobile and desktop browser, triggered strictly once after SplashScreen dismisses.
 */
export const HomeHeroLogo: React.FC<HomeHeroLogoProps> = ({
  className = "w-full h-full",
  title = "Adi AI",
  ready = true,
}) => {
  // Captured once per mount: true only if this session has NOT yet played the intro.
  const [eligibleForIntro] = useState<boolean>(() => !hasPlayedHomeLogoEntrance);
  const [phase, setPhase] = useState<"waiting" | "playing" | "done">(() => {
    if (hasPlayedHomeLogoEntrance) return "done";
    return "waiting";
  });

  useEffect(() => {
    if (!eligibleForIntro || !ready || phase !== "waiting") return;

    // Slight pause so SplashScreen exit fade finishes cleanly before logo blooms in
    const startTimer = window.setTimeout(() => {
      hasPlayedHomeLogoEntrance = true;
      setPhase("playing");
    }, 90);

    return () => window.clearTimeout(startTimer);
  }, [eligibleForIntro, ready, phase]);

  // After initial intro has already played, render crisp static /logo.svg immediately
  if (!eligibleForIntro || phase === "done") {
    return (
      <div
        className={`relative flex items-center justify-center ${className}`}
        role="img"
        aria-label={title}
      >
        <img
          src="/logo.svg"
          alt={title}
          className="w-full h-full object-contain pointer-events-none select-none drop-shadow-md"
        />
      </div>
    );
  }

  const isPlaying = phase === "playing";

  return (
    <div
      className={`relative flex items-center justify-center ${className}`}
      role="img"
      aria-label={title}
    >
      {/* Multi-hue ambient halo matching real /logo.svg colors */}
      <motion.div
        aria-hidden="true"
        initial={{ opacity: 0, scale: 0.25 }}
        animate={
          isPlaying
            ? { opacity: [0, 0.55, 0], scale: [0.25, 1.18, 1.05] }
            : { opacity: 0, scale: 0.25 }
        }
        transition={{ duration: 1.35, ease: [0.16, 1, 0.3, 1], times: [0, 0.42, 1] }}
        className="pointer-events-none absolute inset-[-14%] rounded-full"
        style={{
          background:
            "conic-gradient(from 0deg, rgba(8,56,248,0.52), rgba(86,170,250,0.42), rgba(127,54,250,0.52), rgba(253,46,190,0.55), rgba(254,145,57,0.50), rgba(254,228,34,0.44), rgba(8,56,248,0.52))",
          filter: "blur(18px)",
        }}
      />

      {/* Real official /logo.svg — pure GPU scale + spiral rotate + spring settle */}
      <motion.img
        src="/logo.svg"
        alt={title}
        initial={{ opacity: 0, scale: 0.2, rotate: -72, y: 12 }}
        animate={
          isPlaying
            ? { opacity: 1, scale: [0.2, 1.09, 0.97, 1], rotate: 0, y: 0 }
            : { opacity: 0, scale: 0.2, rotate: -72, y: 12 }
        }
        transition={{
          duration: 1.05,
          ease: [0.16, 1, 0.3, 1],
          scale: { duration: 1.05, times: [0, 0.62, 0.84, 1], ease: [0.16, 1, 0.3, 1] },
          opacity: { duration: 0.45, ease: "easeOut" },
        }}
        className="relative z-[2] w-full h-full object-contain pointer-events-none select-none drop-shadow-md"
        style={{ willChange: "transform, opacity" }}
      />

      {/* Soft glossy diagonal shimmer sweep clipped strictly to the official logo silhouette */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[3] overflow-hidden"
        style={{
          WebkitMaskImage: 'url("/logo.svg")',
          maskImage: 'url("/logo.svg")',
          WebkitMaskSize: "contain",
          maskSize: "contain",
          WebkitMaskRepeat: "no-repeat",
          maskRepeat: "no-repeat",
          WebkitMaskPosition: "center",
          maskPosition: "center",
        }}
      >
        <motion.div
          initial={{ x: "-135%", opacity: 0 }}
          animate={
            isPlaying
              ? { x: "135%", opacity: [0, 0.78, 0] }
              : { x: "-135%", opacity: 0 }
          }
          transition={{ duration: 0.82, delay: 0.46, ease: "easeInOut" }}
          className="w-full h-full"
          style={{
            background:
              "linear-gradient(120deg, rgba(255,255,255,0) 32%, rgba(255,255,255,0.8) 50%, rgba(255,255,255,0) 68%)",
          }}
        />
      </div>
    </div>
  );
};

export default HomeHeroLogo;
