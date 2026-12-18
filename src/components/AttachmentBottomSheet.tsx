import React, { useState, useRef, useEffect } from "react";
import { motion, AnimatePresence } from "motion/react";
import { X, FolderPlus, ChevronUp, ChevronDown } from "lucide-react";
import { AmaiAvatar } from "./AmaiAvatar";

export interface AttachmentBottomSheetProps {
  isOpen: boolean;
  onClose: () => void;
  isDarkMode: boolean;
  onSelectPhotos: () => void;
  onSelectCamera: () => void;
  onSelectFiles: () => void;
  onSelectConnectors: () => void;
  onSelectImage: () => void;
  onSelectVideo: () => void;
  onSelectMusic: () => void;
  onSelectCanvas: () => void;
  onSelectDeepResearch: () => void;
  onSelectAgentMode?: () => void;
  onSelectQuiz: () => void;
  onOpenImageStudio?: () => void;
}

export const AttachmentBottomSheet: React.FC<AttachmentBottomSheetProps> = ({
  isOpen,
  onClose,
  isDarkMode,
  onSelectPhotos,
  onSelectCamera,
  onSelectFiles,
  onSelectConnectors,
  onSelectImage,
  onSelectVideo,
  onSelectMusic,
  onSelectCanvas,
  onSelectDeepResearch,
  onSelectAgentMode,
  onSelectQuiz,
  onOpenImageStudio
}) => {
  const sheetRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const touchStartY = useRef<number | null>(null);

  // Initial state is half-screen (isExpanded = false)
  const [isExpanded, setIsExpanded] = useState<boolean>(false);

  // Reset to half-screen whenever sheet opens
  useEffect(() => {
    if (isOpen) {
      setIsExpanded(false);
    }
  }, [isOpen]);

  // Close on Escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isOpen) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  // Handle scroll inside list: scrolling up (content moving down) triggers expansion
  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const target = e.currentTarget;
    if (target.scrollTop > 8 && !isExpanded) {
      setIsExpanded(true);
    }
  };

  // Touch gesture handling on drawer handle / header
  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartY.current = e.touches[0].clientY;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (touchStartY.current === null) return;
    const deltaY = e.touches[0].clientY - touchStartY.current;

    // Swiping up -> Expand sheet
    if (deltaY < -25 && !isExpanded) {
      setIsExpanded(true);
    } 
    // Swiping down
    else if (deltaY > 50) {
      if (contentRef.current && contentRef.current.scrollTop <= 2) {
        if (isExpanded) {
          setIsExpanded(false);
          touchStartY.current = null;
        } else {
          onClose();
          touchStartY.current = null;
        }
      }
    }
  };

  const handleTouchEnd = () => {
    touchStartY.current = null;
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
            className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px]"
          />

          {/* Bottom Sheet Drawer */}
          <motion.div
            ref={sheetRef}
            initial={{ y: "100%", opacity: 0.8 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: "100%", opacity: 0 }}
            transition={{ type: "spring", damping: 30, stiffness: 340 }}
            className={`fixed bottom-0 left-0 right-0 z-50 mx-auto max-w-lg md:max-w-xl rounded-t-[32px] shadow-2xl overflow-hidden select-none flex flex-col transition-[height,max-height] duration-300 ease-out ${
              isDarkMode
                ? "bg-[#000000] text-white border-t border-white/10"
                : "bg-white text-gray-900 border-t border-gray-200"
            }`}
            style={{
              height: isExpanded ? "88vh" : "52vh",
              maxHeight: isExpanded ? "88vh" : "52vh"
            }}
          >
            {/* Top Drag Handle & Expansion Bar */}
            <div
              onTouchStart={handleTouchStart}
              onTouchMove={handleTouchMove}
              onTouchEnd={handleTouchEnd}
              onClick={() => setIsExpanded(prev => !prev)}
              className="pt-3 pb-1 flex flex-col items-center justify-center cursor-pointer group"
              title={isExpanded ? "Collapse to half screen" : "Scroll or drag up for more options"}
            >
              <div
                className={`w-12 h-1.5 rounded-full transition-all duration-200 group-hover:scale-x-110 ${
                  isDarkMode ? "bg-white/20 group-hover:bg-white/40" : "bg-gray-300 group-hover:bg-gray-400"
                }`}
              />
            </div>

            {/* Header with Close & State Hint */}
            <div
              onTouchStart={handleTouchStart}
              onTouchMove={handleTouchMove}
              onTouchEnd={handleTouchEnd}
              className="px-6 pb-2 pt-0.5 flex items-center justify-between shrink-0"
            >
              <div className="flex items-center gap-2">
                <span className={`text-[11.5px] font-semibold uppercase tracking-wider ${
                  isDarkMode ? "text-gray-400" : "text-gray-500"
                }`}>
                  Add to conversation
                </span>
                {!isExpanded && (
                  <span className={`text-[11px] font-normal tracking-tight px-2 py-0.5 rounded-full flex items-center gap-1 ${
                    isDarkMode ? "bg-white/10 text-gray-300" : "bg-gray-100 text-gray-600"
                  }`}>
                    <ChevronUp className="w-3 h-3 animate-bounce" />
                    Swipe up for Canvas & Quiz
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setIsExpanded(prev => !prev)}
                  className={`p-1.5 rounded-full transition-colors hidden sm:flex items-center justify-center ${
                    isDarkMode
                      ? "hover:bg-white/10 text-gray-400 hover:text-white"
                      : "hover:bg-gray-100 text-gray-500 hover:text-gray-800"
                  }`}
                  title={isExpanded ? "Collapse to half screen" : "Expand sheet"}
                >
                  {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className={`p-1.5 rounded-full transition-colors ${
                    isDarkMode
                      ? "hover:bg-white/10 text-gray-400 hover:text-white"
                      : "hover:bg-gray-100 text-gray-500 hover:text-gray-800"
                  }`}
                  title="Close"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Scrollable Options Container */}
            <div
              ref={contentRef}
              onScroll={handleScroll}
              onTouchStart={handleTouchStart}
              onTouchMove={handleTouchMove}
              onTouchEnd={handleTouchEnd}
              className="px-6 py-1 overflow-y-auto flex-1 custom-scrollbar scroll-smooth"
            >
              {/* Top Row: 4 Rounded Squircle Tiles (Photos, Camera, Files, Connectors) */}
              <div className="grid grid-cols-4 gap-2.5 pt-1 pb-3 shrink-0">
                {/* 1. Photos */}
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onSelectPhotos();
                  }}
                  className="flex flex-col items-center gap-1.5 group cursor-pointer focus:outline-none"
                >
                  <div
                    className={`w-[62px] h-[62px] rounded-[20px] flex items-center justify-center transition-all duration-200 group-hover:scale-105 group-active:scale-95 shadow-sm ${
                      isDarkMode
                        ? "bg-[#1d1f27] text-white border border-white/10 group-hover:bg-[#262833]"
                        : "bg-[#f2f4f7] text-gray-800 border border-gray-200/80 group-hover:bg-[#e7eaf0]"
                    }`}
                  >
                    {/* Double Photos Stack Icon */}
                    <svg
                      className="w-6 h-6"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <rect x="3" y="3" width="13" height="13" rx="3" />
                      <circle cx="7.5" cy="7.5" r="1.5" />
                      <path d="M16 12l-3.5-3.5-5.5 5.5" />
                      <path d="M8 21h9a4 4 0 0 0 4-4V8" />
                    </svg>
                  </div>
                  <span
                    className={`text-[12px] font-medium tracking-tight ${
                      isDarkMode ? "text-gray-200" : "text-gray-800"
                    }`}
                  >
                    Photos
                  </span>
                </button>

                {/* 2. Camera */}
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onSelectCamera();
                  }}
                  className="flex flex-col items-center gap-1.5 group cursor-pointer focus:outline-none"
                >
                  <div
                    className={`w-[62px] h-[62px] rounded-[20px] flex items-center justify-center transition-all duration-200 group-hover:scale-105 group-active:scale-95 shadow-sm ${
                      isDarkMode
                        ? "bg-[#1d1f27] text-white border border-white/10 group-hover:bg-[#262833]"
                        : "bg-[#f2f4f7] text-gray-800 border border-gray-200/80 group-hover:bg-[#e7eaf0]"
                    }`}
                  >
                    <svg
                      className="w-6 h-6"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" />
                      <circle cx="12" cy="13" r="3.5" />
                    </svg>
                  </div>
                  <span
                    className={`text-[12px] font-medium tracking-tight ${
                      isDarkMode ? "text-gray-200" : "text-gray-800"
                    }`}
                  >
                    Camera
                  </span>
                </button>

                {/* 3. Files */}
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onSelectFiles();
                  }}
                  className="flex flex-col items-center gap-1.5 group cursor-pointer focus:outline-none"
                >
                  <div
                    className={`w-[62px] h-[62px] rounded-[20px] flex items-center justify-center transition-all duration-200 group-hover:scale-105 group-active:scale-95 shadow-sm ${
                      isDarkMode
                        ? "bg-[#1d1f27] text-white border border-white/10 group-hover:bg-[#262833]"
                        : "bg-[#f2f4f7] text-gray-800 border border-gray-200/80 group-hover:bg-[#e7eaf0]"
                    }`}
                  >
                    <FolderPlus className="w-6 h-6 stroke-[2]" />
                  </div>
                  <span
                    className={`text-[12px] font-medium tracking-tight ${
                      isDarkMode ? "text-gray-200" : "text-gray-800"
                    }`}
                  >
                    Files
                  </span>
                </button>

                {/* 4. Connectors (Renamed from Adi Plugins) */}
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onSelectConnectors();
                  }}
                  className="flex flex-col items-center gap-1.5 group cursor-pointer focus:outline-none"
                >
                  <div
                    className={`w-[62px] h-[62px] rounded-[20px] flex items-center justify-center transition-all duration-200 group-hover:scale-105 group-active:scale-95 shadow-sm ${
                      isDarkMode
                        ? "bg-[#1d1f27] text-white border border-white/10 group-hover:bg-[#262833]"
                        : "bg-[#f2f4f7] text-gray-800 border border-gray-200/80 group-hover:bg-[#e7eaf0]"
                    }`}
                  >
                    {/* Interlocking Double Loops Icon */}
                    <svg
                      className="w-6 h-6"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                    </svg>
                  </div>
                  <span
                    className={`text-[12px] font-medium tracking-tight ${
                      isDarkMode ? "text-gray-200" : "text-gray-800"
                    }`}
                  >
                    Connectors
                  </span>
                </button>
              </div>

              {/* Divider Line */}
              <div
                className={`h-px w-full my-1.5 ${
                  isDarkMode ? "bg-white/10" : "bg-gray-200"
                }`}
              />

              {/* Bottom List Options (Vertical with Icon + Title + Subtitle) */}
              <div className="flex flex-col gap-0.5 pb-6">
                {/* 1. Image */}
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onSelectImage();
                  }}
                  className={`w-full flex items-center gap-3.5 px-3 py-2.5 rounded-2xl transition-all cursor-pointer text-left ${
                    isDarkMode
                      ? "hover:bg-white/5 active:bg-white/10"
                      : "hover:bg-gray-100 active:bg-gray-200/70"
                  }`}
                >
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      isDarkMode ? "text-white" : "text-gray-800"
                    }`}
                  >
                    <svg
                      className="w-5 h-5"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <rect width="18" height="18" x="3" y="3" rx="3" />
                      <path d="m3 16 5-5c.9-.9 2.2-.9 3.1 0l6 6" />
                      <path d="m14 14 1-1c.9-.9 2.2-.9 3.1 0l2.9 2.9" />
                      <circle cx="9" cy="8" r="1.5" />
                    </svg>
                  </div>
                  <div className="flex flex-col min-w-0">
                    <span
                      className={`text-[15px] font-semibold leading-tight ${
                        isDarkMode ? "text-white" : "text-gray-900"
                      }`}
                    >
                      Image
                    </span>
                    <span
                      className={`text-[12.5px] leading-snug mt-0.5 ${
                        isDarkMode ? "text-gray-400" : "text-gray-500"
                      }`}
                    >
                      create images with Adi Imagine
                    </span>
                  </div>
                </button>

                {/* 1b. Image Studio */}
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    if (onOpenImageStudio) onOpenImageStudio();
                    else window.dispatchEvent(new CustomEvent("adi-open-image-studio"));
                  }}
                  className={`w-full flex items-center gap-3.5 px-3 py-2.5 rounded-2xl transition-all cursor-pointer text-left ${
                    isDarkMode
                      ? "hover:bg-white/5 active:bg-white/10"
                      : "hover:bg-gray-100 active:bg-gray-200/70"
                  }`}
                >
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      isDarkMode ? "text-blue-400" : "text-blue-600"
                    }`}
                  >
                    <svg
                      className="w-5 h-5"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <rect width="18" height="18" x="3" y="3" rx="3" />
                      <path d="M9 3v18" />
                      <path d="m14 9 3 3-3 3" />
                    </svg>
                  </div>
                  <div className="flex flex-col min-w-0">
                    <span
                      className={`text-[15px] font-semibold leading-tight ${
                        isDarkMode ? "text-white" : "text-gray-900"
                      }`}
                    >
                      Image Studio (FLUX.2 Klein 4B)
                    </span>
                    <span
                      className={`text-[12.5px] leading-snug mt-0.5 ${
                        isDarkMode ? "text-gray-400" : "text-gray-500"
                      }`}
                    >
                      Custom ratios, 256–1920px dimensions &amp; multi-reference editing
                    </span>
                  </div>
                </button>

                {/* 2. Video */}
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onSelectVideo();
                  }}
                  className={`w-full flex items-center gap-3.5 px-3 py-2.5 rounded-2xl transition-all cursor-pointer text-left ${
                    isDarkMode
                      ? "hover:bg-white/5 active:bg-white/10"
                      : "hover:bg-gray-100 active:bg-gray-200/70"
                  }`}
                >
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      isDarkMode ? "text-white" : "text-gray-800"
                    }`}
                  >
                    <svg
                      className="w-5 h-5"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M4 11v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8H4Z" />
                      <path d="m4 11 3-7h3l-3 7" />
                      <path d="m10 11 3-7h3l-3 7" />
                      <path d="m16 11 3-7h1a2 2 0 0 1 2 2v5H4" />
                    </svg>
                  </div>
                  <div className="flex flex-col min-w-0">
                    <span
                      className={`text-[15px] font-semibold leading-tight ${
                        isDarkMode ? "text-white" : "text-gray-900"
                      }`}
                    >
                      Video
                    </span>
                    <span
                      className={`text-[12.5px] leading-snug mt-0.5 ${
                        isDarkMode ? "text-gray-400" : "text-gray-500"
                      }`}
                    >
                      create videos with Adi Omni
                    </span>
                  </div>
                </button>

                {/* 3. Music */}
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onSelectMusic();
                  }}
                  className={`w-full flex items-center gap-3.5 px-3 py-2.5 rounded-2xl transition-all cursor-pointer text-left ${
                    isDarkMode
                      ? "hover:bg-white/5 active:bg-white/10"
                      : "hover:bg-gray-100 active:bg-gray-200/70"
                  }`}
                >
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      isDarkMode ? "text-white" : "text-gray-800"
                    }`}
                  >
                    <svg
                      className="w-5 h-5"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M9 18V5l12-2v13" />
                      <circle cx="6" cy="18" r="3" />
                      <circle cx="18" cy="16" r="3" />
                    </svg>
                  </div>
                  <div className="flex flex-col min-w-0">
                    <span
                      className={`text-[15px] font-semibold leading-tight ${
                        isDarkMode ? "text-white" : "text-gray-900"
                      }`}
                    >
                      Music
                    </span>
                    <span
                      className={`text-[12.5px] leading-snug mt-0.5 ${
                        isDarkMode ? "text-gray-400" : "text-gray-500"
                      }`}
                    >
                      create musics, tracks
                    </span>
                  </div>
                </button>

                {/* --- Options visible upon scrolling up / expanding --- */}
                {/* 4. Canvas */}
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onSelectCanvas();
                  }}
                  className={`w-full flex items-center gap-3.5 px-3 py-2.5 rounded-2xl transition-all cursor-pointer text-left ${
                    isDarkMode
                      ? "hover:bg-white/5 active:bg-white/10"
                      : "hover:bg-gray-100 active:bg-gray-200/70"
                  }`}
                >
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      isDarkMode ? "text-white" : "text-gray-800"
                    }`}
                  >
                    <svg
                      className="w-5 h-5"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <polyline points="16 18 22 12 16 6" />
                      <polyline points="8 6 2 12 8 18" />
                    </svg>
                  </div>
                  <div className="flex flex-col min-w-0">
                    <span
                      className={`text-[15px] font-semibold leading-tight ${
                        isDarkMode ? "text-white" : "text-gray-900"
                      }`}
                    >
                      Canvas
                    </span>
                    <span
                      className={`text-[12.5px] leading-snug mt-0.5 ${
                        isDarkMode ? "text-gray-400" : "text-gray-500"
                      }`}
                    >
                      create code preview & apps
                    </span>
                  </div>
                </button>

                {/* 5. Deep research */}
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onSelectDeepResearch();
                  }}
                  className={`w-full flex items-center gap-3.5 px-3 py-2.5 rounded-2xl transition-all cursor-pointer text-left ${
                    isDarkMode
                      ? "hover:bg-white/5 active:bg-white/10"
                      : "hover:bg-gray-100 active:bg-gray-200/70"
                  }`}
                >
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      isDarkMode ? "text-white" : "text-gray-800"
                    }`}
                  >
                    <svg
                      className="w-5 h-5"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <circle cx="12" cy="12" r="2.5" fill="currentColor" />
                      <ellipse cx="12" cy="12" rx="9" ry="3.5" transform="rotate(30 12 12)" />
                      <ellipse cx="12" cy="12" rx="9" ry="3.5" transform="rotate(90 12 12)" />
                      <ellipse cx="12" cy="12" rx="9" ry="3.5" transform="rotate(150 12 12)" />
                    </svg>
                  </div>
                  <div className="flex flex-col min-w-0">
                    <span
                      className={`text-[15px] font-semibold leading-tight ${
                        isDarkMode ? "text-white" : "text-gray-900"
                      }`}
                    >
                      Deep research
                    </span>
                    <span
                      className={`text-[12.5px] leading-snug mt-0.5 ${
                        isDarkMode ? "text-gray-400" : "text-gray-500"
                      }`}
                    >
                      Find deep informations about your topics
                    </span>
                  </div>
                </button>

                {/* 5b. Agent Mode (AMAI Multi-Agent) */}
                {onSelectAgentMode && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onSelectAgentMode();
                    }}
                    className={`w-full flex items-center gap-3.5 px-3 py-2.5 rounded-2xl transition-all cursor-pointer text-left ${
                      isDarkMode
                        ? "hover:bg-white/5 active:bg-white/10"
                        : "hover:bg-gray-100 active:bg-gray-200/70"
                    }`}
                  >
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                        isDarkMode
                          ? "bg-indigo-500/10 border-indigo-500/25"
                          : "bg-indigo-50 border-indigo-200/80"
                      }`}
                    >
                      <AmaiAvatar size={22} active isDarkMode={isDarkMode} />
                    </div>
                    <div className="flex flex-col min-w-0">
                      <span
                        className={`text-[15px] font-semibold leading-tight ${
                          isDarkMode ? "text-white" : "text-gray-900"
                        }`}
                      >
                        Agent Mode (AMAI)
                      </span>
                      <span
                        className={`text-[12.5px] leading-snug mt-0.5 ${
                          isDarkMode ? "text-gray-400" : "text-gray-500"
                        }`}
                      >
                        Collaborate across Research, Data, File, Browser &amp; Verification agents
                      </span>
                    </div>
                  </button>
                )}

                {/* 6. Quiz */}
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onSelectQuiz();
                  }}
                  className={`w-full flex items-center gap-3.5 px-3 py-2.5 rounded-2xl transition-all cursor-pointer text-left ${
                    isDarkMode
                      ? "hover:bg-white/5 active:bg-white/10"
                      : "hover:bg-gray-100 active:bg-gray-200/70"
                  }`}
                >
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      isDarkMode ? "text-white" : "text-gray-800"
                    }`}
                  >
                    <svg
                      className="w-5 h-5"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <circle cx="12" cy="12" r="9" />
                      <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
                      <line x1="12" y1="17" x2="12.01" y2="17" />
                    </svg>
                  </div>
                  <div className="flex flex-col min-w-0">
                    <span
                      className={`text-[15px] font-semibold leading-tight ${
                        isDarkMode ? "text-white" : "text-gray-900"
                      }`}
                    >
                      Quiz
                    </span>
                    <span
                      className={`text-[12.5px] leading-snug mt-0.5 ${
                        isDarkMode ? "text-gray-400" : "text-gray-500"
                      }`}
                    >
                      Start quiz on any topics
                    </span>
                  </div>
                </button>
              </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
};

export default AttachmentBottomSheet;
