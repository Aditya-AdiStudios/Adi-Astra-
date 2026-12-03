import React, { useId } from "react";

export interface AmaiAvatarProps {
  size?: number;
  active?: boolean;
  isDarkMode?: boolean;
  className?: string;
}

/**
 * Modern Multi-Agent Intelligence (AMAI) emblem:
 * Three satellite agent nodes linked via a precision orbital ring into a central geometric core.
 */
export const AmaiAvatar: React.FC<AmaiAvatarProps> = ({
  size = 16,
  active = false,
  isDarkMode = false,
  className = "",
}) => {
  const uid = useId().replace(/:/g, "");
  const gradId = `amai-grad-${uid}`;
  const coreId = `amai-core-${uid}`;

  const primaryStart = active ? "#6366f1" : isDarkMode ? "#cbd5e1" : "#475569";
  const primaryMid = active ? "#3b82f6" : isDarkMode ? "#94a3b8" : "#64748b";
  const primaryEnd = active ? "#06b6d4" : isDarkMode ? "#cbd5e1" : "#334155";
  const coreFill = active
    ? `url(#${coreId})`
    : isDarkMode
    ? "rgba(148, 163, 184, 0.25)"
    : "rgba(71, 85, 105, 0.14)";

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`shrink-0 ${className}`}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={primaryStart} />
          <stop offset="50%" stopColor={primaryMid} />
          <stop offset="100%" stopColor={primaryEnd} />
        </linearGradient>
        <linearGradient id={coreId} x1="8" y1="8" x2="16" y2="16" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#818cf8" />
          <stop offset="55%" stopColor="#38bdf8" />
          <stop offset="100%" stopColor="#34d399" />
        </linearGradient>
      </defs>

      {/* Broken precision orbital ring connecting agent roles */}
      <path
        d="M12 3.2A8.8 8.8 0 0 1 20.5 9.8"
        stroke={`url(#${gradId})`}
        strokeWidth="1.65"
        strokeLinecap="round"
      />
      <path
        d="M20.2 15.1A8.8 8.8 0 0 1 8.5 20.1"
        stroke={`url(#${gradId})`}
        strokeWidth="1.65"
        strokeLinecap="round"
      />
      <path
        d="M4.2 16A8.8 8.8 0 0 1 8.3 4"
        stroke={`url(#${gradId})`}
        strokeWidth="1.65"
        strokeLinecap="round"
      />

      {/* Tri-agent signal spokes */}
      <path
        d="M12 5.4V8.5M17.7 15.3L15.1 13.8M6.3 15.3L8.9 13.8"
        stroke={`url(#${gradId})`}
        strokeWidth="1.45"
        strokeLinecap="round"
        opacity={active ? 0.95 : 0.72}
      />

      {/* Central unified orchestrator prism core */}
      <polygon
        points="12,8.1 15.5,10.1 15.5,13.9 12,15.9 8.5,13.9 8.5,10.1"
        fill={coreFill}
        stroke={`url(#${gradId})`}
        strokeWidth="1.65"
        strokeLinejoin="round"
      />
      <circle
        cx="12"
        cy="12"
        r="1.35"
        fill={active ? "#ffffff" : isDarkMode ? "#e2e8f0" : "#334155"}
      />

      {/* Three specialist agent nodes on the orbital perimeter */}
      <circle
        cx="12"
        cy="3.4"
        r="1.7"
        fill={active ? "#818cf8" : isDarkMode ? "#cbd5e1" : "#475569"}
      />
      <circle
        cx="19.3"
        cy="16.2"
        r="1.7"
        fill={active ? "#38bdf8" : isDarkMode ? "#cbd5e1" : "#475569"}
      />
      <circle
        cx="4.7"
        cy="16.2"
        r="1.7"
        fill={active ? "#6366f1" : isDarkMode ? "#cbd5e1" : "#475569"}
      />
    </svg>
  );
};
