import React from "react";
import { Pause, Play, X, Loader2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useVoiceOutputState, voicePlayer } from "../utils/voicePlayer";

interface VoiceOutputPlayerProps {
  isDarkMode?: boolean;
}

function formatTime(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export const VoiceOutputPlayer: React.FC<VoiceOutputPlayerProps> = ({ isDarkMode = false }) => {
  const { activeMessageId, status, elapsedSeconds, waveformBars } = useVoiceOutputState();
  const isVisible = Boolean(activeMessageId && status !== "idle");

  return (
    <AnimatePresence>
      {isVisible && (
        <motion.div
          initial={{ opacity: 0, y: -14, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -12, scale: 0.96 }}
          transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
          className="absolute top-[66px] left-1/2 -translate-x-1/2 z-30 w-[calc(100%-24px)] max-w-[440px] pointer-events-auto"
        >
          <div
            className={`flex items-center gap-3 px-3 py-2 rounded-full backdrop-blur-2xl border transition-colors ${
              isDarkMode
                ? "bg-[#1b1d24]/90 border-white/15 text-gray-100 shadow-[0_10px_32px_rgba(0,0,0,0.48)]"
                : "bg-white/92 border-black/10 text-gray-900 shadow-[0_10px_30px_rgba(0,0,0,0.10)]"
            }`}
          >
            {/* Play / Pause / Loading circular action button */}
            <button
              type="button"
              onClick={() => voicePlayer.togglePause()}
              disabled={status === "loading"}
              aria-label={
                status === "loading"
                  ? "Preparing voice"
                  : status === "playing"
                  ? "Pause voice output"
                  : "Resume voice output"
              }
              title={status === "playing" ? "Pause" : status === "paused" ? "Resume" : "Preparing..."}
              className={`w-10 h-10 rounded-full shrink-0 flex items-center justify-center transition-transform active:scale-95 cursor-pointer disabled:cursor-wait ${
                isDarkMode
                  ? "bg-white text-black hover:bg-gray-100"
                  : "bg-black text-white hover:bg-neutral-800"
              }`}
            >
              {status === "loading" ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : status === "playing" ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current ml-0.5" />
              )}
            </button>

            {/* Elapsed timer (00:01) */}
            <span
              className={`font-mono tabular-nums text-[14px] font-medium tracking-tight shrink-0 select-none ${
                isDarkMode ? "text-gray-200" : "text-gray-800"
              }`}
            >
              {formatTime(elapsedSeconds)}
            </span>

            {/* Center waveform bars */}
            <div
              className="flex-1 h-8 flex items-center justify-center gap-[2.5px] overflow-hidden px-1"
              aria-hidden="true"
            >
              {waveformBars.map((level, idx) => {
                const heightPx = Math.max(4, Math.round(level * 26));
                return (
                  <span
                    key={idx}
                    className={`w-[2px] rounded-full transition-[height,opacity] duration-75 ${
                      isDarkMode ? "bg-gray-300" : "bg-neutral-500/80"
                    } ${status === "paused" ? "opacity-55" : "opacity-90"}`}
                    style={{ height: `${heightPx}px` }}
                  />
                );
              })}
            </div>

            {/* Close (X) button */}
            <button
              type="button"
              onClick={() => voicePlayer.stop()}
              aria-label="Close voice player"
              title="Stop & Close"
              className={`w-9 h-9 rounded-full shrink-0 flex items-center justify-center transition-colors cursor-pointer ${
                isDarkMode
                  ? "text-gray-300 hover:text-white hover:bg-white/10"
                  : "text-neutral-700 hover:text-black hover:bg-black/5"
              }`}
            >
              <X className="w-5 h-5 stroke-[1.9]" />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default VoiceOutputPlayer;
