import React, { useEffect } from 'react';
import { motion } from 'motion/react';

interface SplashScreenProps {
  onComplete: () => void;
}

// Subtle ambient RGB particles floating around the logo
const AMBIENT_PARTICLES = [
  { id: 1, top: '42%', left: '46%', size: 3.5, color: '#3B82F6', delay: 0.1, duration: 3.2, dx: 6, dy: -8 },
  { id: 2, top: '44%', left: '55%', size: 4, color: '#8B5CF6', delay: 0.3, duration: 3.6, dx: -8, dy: -6 },
  { id: 3, top: '56%', left: '44%', size: 3, color: '#EC4899', delay: 0.5, duration: 4.0, dx: 7, dy: 7 },
  { id: 4, top: '54%', left: '56%', size: 3.5, color: '#06B6D4', delay: 0.2, duration: 3.4, dx: -6, dy: 8 },
  { id: 5, top: '38%', left: '52%', size: 2.5, color: '#A855F7', delay: 0.4, duration: 3.8, dx: 5, dy: -5 },
];

export const SplashScreen: React.FC<SplashScreenProps> = ({ onComplete }) => {
  useEffect(() => {
    // 0.00s launch -> 0.50s text -> 0.75s tagline -> 1.50s hold -> 2.05s navigate to Home
    const timer = setTimeout(() => {
      onComplete();
    }, 2050);

    return () => clearTimeout(timer);
  }, [onComplete]);

  return (
    <motion.div
      className="fixed inset-0 z-[9999] flex flex-col items-center justify-center overflow-hidden select-none pointer-events-auto"
      initial={{ opacity: 1 }}
      animate={{ opacity: 1 }}
      exit={{
        opacity: 0,
        scale: 1.02,
        transition: { duration: 0.4, ease: [0.16, 1, 0.3, 1] },
      }}
      style={{
        background: 'radial-gradient(circle at 50% 50%, #FFFFFF 0%, #FAFBFC 60%, #F1F4F9 100%)',
      }}
    >
      {/* =========================================================================
          BACKGROUND EFFECTS: Soft blurred RGB ambient lights around corners & edges
          (Blue, Purple, Pink) slowly breathing in brightness (8% - 15% opacity).
          Rendered via zero-cost GPU radial gradients to maintain 60 FPS on all devices.
         ========================================================================= */}
      <motion.div
        className="absolute inset-0 pointer-events-none"
        initial={{ opacity: 0.08 }}
        animate={{ opacity: [0.08, 0.15, 0.08] }}
        transition={{
          duration: 3.8,
          repeat: Infinity,
          ease: 'easeInOut',
        }}
        style={{ willChange: 'opacity' }}
      >
        {/* Top-Left Ambient: Google Blue */}
        <div
          className="absolute -top-[10%] -left-[10%] w-[55vw] h-[55vw] max-w-[550px] max-h-[550px] rounded-full"
          style={{
            background: 'radial-gradient(circle, rgba(59, 130, 246, 0.85) 0%, rgba(37, 99, 235, 0.35) 45%, transparent 70%)',
          }}
        />

        {/* Top-Right Ambient: Deep Purple */}
        <div
          className="absolute -top-[10%] -right-[10%] w-[55vw] h-[55vw] max-w-[550px] max-h-[550px] rounded-full"
          style={{
            background: 'radial-gradient(circle, rgba(139, 92, 246, 0.85) 0%, rgba(124, 58, 237, 0.35) 45%, transparent 70%)',
          }}
        />

        {/* Bottom-Left Ambient: Radiant Pink */}
        <div
          className="absolute -bottom-[10%] -left-[10%] w-[55vw] h-[55vw] max-w-[550px] max-h-[550px] rounded-full"
          style={{
            background: 'radial-gradient(circle, rgba(236, 72, 153, 0.85) 0%, rgba(219, 39, 119, 0.35) 45%, transparent 70%)',
          }}
        />

        {/* Bottom-Right Ambient: Indigo / Blue blend */}
        <div
          className="absolute -bottom-[10%] -right-[10%] w-[55vw] h-[55vw] max-w-[550px] max-h-[550px] rounded-full"
          style={{
            background: 'radial-gradient(circle, rgba(99, 102, 241, 0.8) 0%, rgba(59, 130, 246, 0.3) 45%, transparent 70%)',
          }}
        />
      </motion.div>

      {/* Center Ambient Glow behind logo */}
      <motion.div
        className="absolute w-[360px] h-[360px] sm:w-[420px] sm:h-[420px] rounded-full pointer-events-none"
        initial={{ opacity: 0.1, scale: 0.85 }}
        animate={{
          opacity: [0.1, 0.16, 0.1],
          scale: [0.95, 1.05, 0.95],
        }}
        transition={{
          duration: 3.2,
          repeat: Infinity,
          ease: 'easeInOut',
        }}
        style={{
          background: 'radial-gradient(circle, rgba(59, 130, 246, 0.45) 0%, rgba(147, 51, 234, 0.3) 40%, rgba(236, 72, 153, 0.2) 60%, transparent 75%)',
          willChange: 'transform, opacity',
        }}
      />

      {/* Tiny glowing particles gently floating around the logo */}
      {AMBIENT_PARTICLES.map((p) => (
        <motion.div
          key={p.id}
          className="absolute rounded-full pointer-events-none"
          style={{
            top: p.top,
            left: p.left,
            width: `${p.size}px`,
            height: `${p.size}px`,
            backgroundColor: p.color,
            boxShadow: `0 0 8px 1px ${p.color}`,
            willChange: 'transform, opacity',
          }}
          initial={{ opacity: 0, scale: 0 }}
          animate={{
            opacity: [0.2, 0.75, 0.2],
            scale: [0.8, 1.25, 0.8],
            x: [0, p.dx, 0],
            y: [0, p.dy, 0],
          }}
          transition={{
            delay: p.delay,
            duration: p.duration,
            repeat: Infinity,
            ease: 'easeInOut',
          }}
        />
      ))}

      {/* =========================================================================
          CENTER LOGO & ANIMATION
          0.00s:
          - Logo fades in from 0% to 100%
          - Scale from 0.75x -> 1.0x
          - Rotate smoothly while the swirl performs one elegant clockwise spin (360°)
          - Ease-out animation
          - Soft glow around the logo + subtle shadow beneath
          - Gentle floating effect (2-3px vertically)
         ========================================================================= */}
      <div className="relative z-10 flex flex-col items-center">
        {/* Floating wrapper (2-3px vertical floating) */}
        <motion.div
          animate={{
            y: [-2.5, 2.5, -2.5],
          }}
          transition={{
            duration: 2.6,
            repeat: Infinity,
            ease: 'easeInOut',
            delay: 0.9, // starts gentle floating after the entry spin completes
          }}
          className="relative flex flex-col items-center"
          style={{ willChange: 'transform' }}
        >
          {/* Logo Entry: 0.00s - fade in (0->100%), scale (0.75x -> 1.0x), 360° clockwise spin */}
          <motion.div
            initial={{ opacity: 0, scale: 0.75, rotate: 0 }}
            animate={{ opacity: 1, scale: 1, rotate: 360 }}
            transition={{
              duration: 0.85,
              ease: [0.16, 1, 0.3, 1], // premium cubic ease-out
            }}
            className="relative flex items-center justify-center"
            style={{ willChange: 'transform, opacity' }}
          >
            {/* Soft inner glow behind logo */}
            <div
              className="absolute inset-0 rounded-full scale-110 pointer-events-none"
              style={{
                background: 'radial-gradient(circle, rgba(59, 130, 246, 0.22) 0%, rgba(236, 72, 153, 0.12) 55%, transparent 75%)',
                filter: 'drop-shadow(0 0 12px rgba(99, 102, 241, 0.25))',
              }}
            />

            {/* Adi AI Spark + Swirl logo (/logo.svg) */}
            <img
              src="/logo.svg"
              alt="Adi AI"
              className="w-24 h-24 sm:w-28 sm:h-28 object-contain pointer-events-none select-none relative z-10 drop-shadow-[0_10px_22px_rgba(30,58,138,0.18)]"
              style={{ willChange: 'transform' }}
            />
          </motion.div>

          {/* Subtle Shadow beneath the logo that breathes with the float */}
          <motion.div
            className="w-16 h-2 rounded-full mt-3 pointer-events-none"
            style={{
              background: 'radial-gradient(ellipse at center, rgba(15, 23, 42, 0.16) 0%, rgba(15, 23, 42, 0.04) 50%, transparent 75%)',
              willChange: 'transform, opacity',
            }}
            animate={{
              scaleX: [1, 0.88, 1],
              opacity: [0.75, 0.5, 0.75],
            }}
            transition={{
              duration: 2.6,
              repeat: Infinity,
              ease: 'easeInOut',
              delay: 0.9,
            }}
          />
        </motion.div>

        {/* =========================================================================
            TEXT ANIMATION ("Adi AI")
            0.50s:
            - After exactly 500ms, reveal the text "Adi AI"
            - Centered below the logo
            - Font: Google Sans / Product Sans
            - "Adi" in dark gray (#202124)
            - "AI" in Blue -> Purple -> Pink gradient
            - Fade in from opacity 0 -> 100%
            - Slide upward by 12px while appearing
            - Duration: 350ms
            - Ease-out cubic
           ========================================================================= */}
        <div className="mt-4 flex flex-col items-center">
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              delay: 0.5, // exactly 500ms
              duration: 0.35, // exactly 350ms
              ease: [0.16, 1, 0.3, 1], // ease-out cubic
            }}
            transformTemplate={(_latest, generated) =>
              generated === "translateY(0px)" || generated === "translate3d(0px, 0px, 0px)" || generated === "none"
                ? "none"
                : generated
            }
            style={{
              fontFamily: "var(--font-sans, 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif)",
              textRendering: 'geometricPrecision',
              WebkitFontSmoothing: 'antialiased',
            }}
            className="text-3xl sm:text-4xl font-semibold tracking-tight select-none antialiased"
          >
            {/* "Adi" in crisp dark slate */}
            <span className="text-[#181B20] font-semibold mr-1.5">Adi</span>

            {/* "AI" in crisp Blue -> Purple -> Pink gradient */}
            <span
              className="font-bold inline-block"
              style={{
                backgroundImage: 'linear-gradient(135deg, #1A73E8 0%, #8E24AA 50%, #E91E63 100%)',
                WebkitBackgroundClip: 'text',
                backgroundClip: 'text',
                WebkitTextFillColor: 'transparent',
                color: 'transparent',
              }}
            >
              AI
            </span>
          </motion.div>

          {/* TAGLINE ("THINK • CHAT • CREATE") */}
          <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              delay: 0.75, // exactly 750ms
              duration: 0.35,
              ease: [0.16, 1, 0.3, 1],
            }}
            transformTemplate={(_latest, generated) =>
              generated === "translateY(0px)" || generated === "translate3d(0px, 0px, 0px)" || generated === "none"
                ? "none"
                : generated
            }
            style={{
              fontFamily: "var(--font-sans, 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif)",
              textRendering: 'geometricPrecision',
              WebkitFontSmoothing: 'antialiased',
            }}
            className="mt-3 text-[11px] sm:text-xs font-bold tracking-[0.26em] uppercase select-none antialiased"
          >
            <span
              className="inline-block"
              style={{
                backgroundImage: 'linear-gradient(90deg, #1A73E8 0%, #8E24AA 50%, #E91E63 100%)',
                WebkitBackgroundClip: 'text',
                backgroundClip: 'text',
                WebkitTextFillColor: 'transparent',
                color: 'transparent',
              }}
            >
              THINK • CHAT • CREATE
            </span>
          </motion.div>
        </div>
      </div>
    </motion.div>
  );
};

export default SplashScreen;
