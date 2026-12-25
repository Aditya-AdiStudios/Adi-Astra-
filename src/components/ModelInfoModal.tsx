import React, { useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  X,
  Copy,
  Check,
  Sparkles,
  Zap,
  Brain,
  Code2,
  Mic,
  Volume2,
  Image as ImageIcon,
  Box,
  Cpu,
  Layers,
  ArrowRight,
  Clock,
  Info,
} from "lucide-react";
import type { PublicAdiAstraModel } from "../config/adiAstraRegistry";
import { ADI_ASTRA_BRAND_POSITIONING } from "../config/adiAstraRegistry";

interface ModelInfoModalProps {
  model: PublicAdiAstraModel | null;
  isOpen: boolean;
  onClose: () => void;
  isDarkMode?: boolean;
}

function getModelIcon(family: PublicAdiAstraModel["family"]) {
  switch (family) {
    case "lite":
      return <Zap className="w-5 h-5 text-sky-400" />;
    case "flux":
      return <Sparkles className="w-5 h-5 text-pink-400" />;
    case "pro":
      return <Brain className="w-5 h-5 text-indigo-400" />;
    case "ultra":
      return <Sparkles className="w-5 h-5 text-amber-300" />;
    case "codex":
      return <Code2 className="w-5 h-5 text-emerald-400" />;
    case "live":
      return <Mic className="w-5 h-5 text-violet-400" />;
    case "tts":
      return <Volume2 className="w-5 h-5 text-rose-400" />;
    case "stt":
      return <Mic className="w-5 h-5 text-teal-400" />;
    case "imagen":
      return <ImageIcon className="w-5 h-5 text-amber-400" />;
    case "3d":
      return <Box className="w-5 h-5 text-cyan-400" />;
    default:
      return <Cpu className="w-5 h-5 text-blue-400" />;
  }
}

export const ModelInfoModal: React.FC<ModelInfoModalProps> = ({
  model,
  isOpen,
  onClose,
  isDarkMode = true,
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopyId = async () => {
    if (!model) return;
    try {
      await navigator.clipboard.writeText(model.publicId);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {}
  };

  const categoryLabel =
    model?.category === "chat"
      ? "Chat & Reasoning"
      : model?.category === "upcoming"
      ? "Upcoming Flagship"
      : "Specialized Model";

  const surfaceCls = isDarkMode
    ? "bg-slate-900 border-white/15 text-slate-100"
    : "bg-white border-slate-200 text-slate-900";
  const tileCls = isDarkMode
    ? "bg-white/[0.04] border-white/10"
    : "bg-slate-50 border-slate-200/80";
  const mutedCls = isDarkMode ? "text-slate-400" : "text-slate-600";

  return (
    <AnimatePresence>
      {isOpen && model && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={onClose}
          className="fixed inset-0 z-[160] bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <motion.div
            initial={{ y: 40, opacity: 0, scale: 0.97 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 32, opacity: 0, scale: 0.97 }}
            transition={{ type: "spring", damping: 28, stiffness: 360 }}
            onClick={(e) => e.stopPropagation()}
            className={`w-full sm:max-w-lg max-h-[88vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border shadow-2xl ${surfaceCls}`}
            role="dialog"
            aria-modal="true"
            aria-label={`${model.displayName} details`}
          >
            {/* Header */}
            <div className="sticky top-0 z-10 flex items-start justify-between gap-3 px-5 pt-5 pb-4 border-b border-current/10 backdrop-blur-md bg-inherit/95">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`w-11 h-11 rounded-2xl border flex items-center justify-center shrink-0 ${tileCls}`}
                >
                  {getModelIcon(model.family)}
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base sm:text-lg font-bold tracking-tight truncate">
                      {model.displayName}
                    </h3>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border shrink-0 ${
                        model.availability === "coming_soon"
                          ? "bg-pink-500/15 text-pink-400 border-pink-500/30"
                          : model.availability === "available"
                          ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                          : "bg-amber-500/15 text-amber-400 border-amber-500/30"
                      }`}
                    >
                      {model.availability === "coming_soon" && (
                        <Clock className="w-2.5 h-2.5 inline mr-1 -mt-0.5" />
                      )}
                      {model.statusBadge}
                    </span>
                  </div>
                  <p className={`text-xs mt-0.5 ${mutedCls}`}>{categoryLabel}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                  isDarkMode ? "hover:bg-white/10 text-slate-300" : "hover:bg-slate-100 text-slate-600"
                }`}
                aria-label="Close model details"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="px-5 py-4 space-y-4">
              {/* Description */}
              <div className="space-y-2">
                <p className={`text-sm leading-relaxed ${isDarkMode ? "text-slate-200" : "text-slate-700"}`}>
                  {model.description}
                </p>
                <div className={`text-xs px-3 py-2 rounded-xl border flex items-start gap-2 ${tileCls}`}>
                  <Info className="w-3.5 h-3.5 text-blue-400 shrink-0 mt-0.5" />
                  <span>
                    <strong className="font-semibold">Best for:</strong>{" "}
                    <span className={mutedCls}>{model.bestFor}</span>
                  </span>
                </div>
              </div>

              {/* Context Window & Limits */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className={`rounded-2xl border p-3 ${tileCls}`}>
                  <div className={`text-[10px] font-semibold uppercase tracking-wider ${mutedCls}`}>
                    Input Context Window
                  </div>
                  <div className="text-sm font-bold mt-1">
                    {model.contextWindowLabel}
                  </div>
                  {model.contextWindowTokens === null && (
                    <div className={`text-[11px] mt-0.5 ${mutedCls}`}>
                      Depends on active endpoint
                    </div>
                  )}
                </div>

                <div className={`rounded-2xl border p-3 ${tileCls}`}>
                  <div className={`text-[10px] font-semibold uppercase tracking-wider ${mutedCls}`}>
                    {model.maxOutputTokens !== null ? "Max Output Tokens" : "Output Format"}
                  </div>
                  <div className="text-sm font-bold mt-1">
                    {model.maxOutputLabel}
                  </div>
                  {model.maxOutputTokens !== null && (
                    <div className={`text-[11px] mt-0.5 ${mutedCls}`}>
                      Configured response limit
                    </div>
                  )}
                </div>

                {model.processingLimit && (
                  <div className={`rounded-2xl border p-3 sm:col-span-2 ${tileCls}`}>
                    <div className={`text-[10px] font-semibold uppercase tracking-wider ${mutedCls}`}>
                      Processing Limit
                    </div>
                    <div className="text-xs sm:text-sm font-semibold mt-1">
                      {model.processingLimit}
                    </div>
                  </div>
                )}
              </div>

              {/* Supported Inputs & Outputs */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className={`rounded-2xl border p-3 ${tileCls}`}>
                  <div className={`text-[10px] font-semibold uppercase tracking-wider mb-1.5 ${mutedCls}`}>
                    Supported Inputs
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {model.supportedInputs.map((item) => (
                      <span
                        key={item}
                        className={`text-[11px] font-medium px-2 py-0.5 rounded-md border ${
                          isDarkMode
                            ? "bg-white/5 border-white/10 text-slate-200"
                            : "bg-white border-slate-200 text-slate-700"
                        }`}
                      >
                        {item}
                      </span>
                    ))}
                  </div>
                </div>
                <div className={`rounded-2xl border p-3 ${tileCls}`}>
                  <div className={`text-[10px] font-semibold uppercase tracking-wider mb-1.5 ${mutedCls}`}>
                    Supported Outputs
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {model.supportedOutputs.map((item) => (
                      <span
                        key={item}
                        className={`text-[11px] font-medium px-2 py-0.5 rounded-md border ${
                          isDarkMode
                            ? "bg-blue-500/10 border-blue-500/25 text-blue-300"
                            : "bg-blue-50 border-blue-200 text-blue-700"
                        }`}
                      >
                        {item}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              {/* Capabilities */}
              <div>
                <div className={`text-[10px] font-semibold uppercase tracking-wider mb-2 ${mutedCls}`}>
                  Key Capabilities
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {model.capabilities.map((cap) => (
                    <div
                      key={cap}
                      className={`text-xs px-3 py-2 rounded-xl border flex items-center gap-2 ${tileCls}`}
                    >
                      <Layers className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                      <span>{cap}</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Model ID + Copy */}
              <div className={`rounded-2xl border p-3 flex flex-wrap items-center justify-between gap-2 ${tileCls}`}>
                <div className="min-w-0">
                  <div className={`text-[10px] font-semibold uppercase tracking-wider ${mutedCls}`}>
                    Model ID
                  </div>
                  <code className="text-xs font-mono font-semibold text-blue-400 break-all">
                    {model.publicId}
                  </code>
                  {model.aliases.length > 0 && (
                    <div className={`text-[10px] mt-0.5 ${mutedCls}`}>
                      Legacy aliases supported: {model.aliases.join(", ")}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleCopyId}
                  className={`px-3 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                    isDarkMode
                      ? "border-white/15 hover:bg-white/10 text-slate-200"
                      : "border-slate-300 hover:bg-slate-200/70 text-slate-800"
                  }`}
                >
                  {copied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      <span className="text-emerald-400">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy ID</span>
                    </>
                  )}
                </button>
              </div>

              {/* API Endpoints if callable */}
              {model.apiEndpoints.length > 0 && (
                <div className={`text-xs flex flex-wrap items-center gap-1.5 ${mutedCls}`}>
                  <ArrowRight className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                  <span className="font-semibold">API Endpoint:</span>
                  {model.apiEndpoints.map((ep) => (
                    <code
                      key={ep}
                      className={`font-mono text-[11px] px-2 py-0.5 rounded-md ${
                        isDarkMode ? "bg-black/40 text-blue-300" : "bg-slate-200/70 text-blue-800"
                      }`}
                    >
                      {ep}
                    </code>
                  ))}
                </div>
              )}

              {/* Brand positioning footnote */}
              <p className={`text-[11px] leading-relaxed pt-2 border-t border-current/10 ${mutedCls}`}>
                {ADI_ASTRA_BRAND_POSITIONING}
              </p>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default ModelInfoModal;
