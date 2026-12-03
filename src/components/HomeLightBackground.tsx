import React from "react";

interface HomeLightBackgroundProps {
  isDarkMode?: boolean;
}

/**
 * HomeLightBackground
 * Zero-CPU, 60 FPS GPU-composited atmospheric background.
 * Replaces continuous 60fps canvas gradient redraws + live CSS blur filters
 * with static multi-stop radial textures (soft falloff baked into gradient stops)
 * animated solely on the GPU compositor thread via transform: translate3d().
 */
export const HomeLightBackground: React.FC<HomeLightBackgroundProps> = React.memo(
  ({ isDarkMode = false }) => {
    if (isDarkMode) {
      return (
        <div
          className="absolute inset-0 overflow-hidden pointer-events-none select-none z-0"
          style={{ backgroundColor: "#0a0c10", contain: "strict" }}
          aria-hidden="true"
        >
          <div
            className="absolute inset-0 pointer-events-none"
            style={{
              background:
                "radial-gradient(60% 45% at 50% 95%, rgba(59, 130, 246, 0.14) 0%, rgba(147, 51, 234, 0.08) 45%, rgba(10, 12, 16, 0) 100%)",
            }}
          />
        </div>
      );
    }

    return (
      <div
        className="absolute inset-0 overflow-hidden pointer-events-none select-none z-0 home-ambient-root"
        style={{ backgroundColor: "#F8F9FC", contain: "strict" }}
        aria-hidden="true"
      >
        {/* Light 1: Bottom-Left Blue & Cyan */}
        <div
          className="home-ambient-orb home-ambient-orb-1"
          style={{
            background:
              "radial-gradient(circle, rgba(6, 182, 212, 0.34) 0%, rgba(56, 189, 248, 0.26) 32%, rgba(96, 165, 250, 0.12) 58%, rgba(248, 249, 252, 0) 76%)",
          }}
        />

        {/* Light 2: Bottom-Right Pink & Purple */}
        <div
          className="home-ambient-orb home-ambient-orb-2"
          style={{
            background:
              "radial-gradient(circle, rgba(236, 72, 153, 0.32) 0%, rgba(217, 70, 239, 0.22) 32%, rgba(168, 85, 247, 0.11) 58%, rgba(248, 249, 252, 0) 76%)",
          }}
        />

        {/* Light 3: Lavender & Indigo Ribbon Across Bottom */}
        <div
          className="home-ambient-orb home-ambient-orb-3"
          style={{
            background:
              "radial-gradient(circle, rgba(192, 132, 252, 0.28) 0%, rgba(129, 140, 248, 0.20) 36%, rgba(34, 211, 238, 0.09) 62%, rgba(248, 249, 252, 0) 78%)",
          }}
        />

        {/* Light 4: Warm Golden Yellow / Peach Center Glow */}
        <div
          className="home-ambient-orb home-ambient-orb-4"
          style={{
            background:
              "radial-gradient(circle, rgba(253, 224, 71, 0.24) 0%, rgba(251, 146, 60, 0.11) 40%, rgba(248, 249, 252, 0) 74%)",
          }}
        />

        {/* Static upward dissolve overlay for crisp header/greeting readability */}
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              "linear-gradient(to bottom, #F8F9FC 0%, rgba(248, 249, 252, 0.94) 25%, rgba(248, 249, 252, 0.42) 52%, rgba(248, 249, 252, 0) 85%)",
          }}
        />
      </div>
    );
  }
);

export default HomeLightBackground;
