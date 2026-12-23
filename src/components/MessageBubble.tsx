import React, { useState, useEffect, useRef, useCallback, useMemo, useId } from "react";
import { createPortal } from "react-dom";
import ReactMarkdown from "react-markdown";
import { SyntaxHighlighter, vscDarkPlus, vs, createElement } from "./CodeSyntaxHighlighter";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import rehypeRaw from "rehype-raw";
import { rehypeStreamHighlight } from "../utils/rehypeStreamHighlight";
import "katex/dist/katex.min.css";
const ThreeDViewer = React.lazy(() => import("./ThreeDViewer"));
import { DeviceActionCard } from "./DeviceActionCard";
import { voicePlayer, useVoiceOutputState } from "../utils/voicePlayer";
import { resolveApiUrl } from "../config/api";
import { emitInlineStatus } from "../utils/inlineStatus";
import { auth, db } from "../services/firebase";
import { collection, addDoc, getDocs, query, orderBy, limit } from "firebase/firestore";
import { APP_FULL_VERSION } from "../utils/versionCheck";
import { RELEASE_METADATA } from "../shared/releaseInfo";
import { useResolvedMediaUrl } from "../hooks/useResolvedMediaUrl";

const ResolvedAttachmentItem: React.FC<{
  att: string;
  isImage: boolean;
  isVideo: boolean;
  isAudio: boolean;
  fileName: string;
  onImageClick: (rawUrl: string) => void;
}> = ({ att, isImage, isVideo, isAudio, fileName, onImageClick }) => {
  const resolved = useResolvedMediaUrl(att, { thumbnail: isImage });
  const src = resolved || (att.startsWith("idb-") ? "" : att);

  if (isVideo) {
    return (
      <div className="flex flex-col gap-1 w-48 rounded-xl border border-premium-border bg-black/40 overflow-hidden shadow">
        {src ? (
          <video src={src} controls className="w-full h-28 object-cover bg-black" />
        ) : (
          <div className="w-full h-28 bg-black/60 animate-pulse" />
        )}
        <span className="text-[10px] text-premium-text-dim px-2 pb-1 truncate">{fileName}</span>
      </div>
    );
  }

  if (isAudio) {
    return (
      <div className="flex flex-col gap-1 w-56 p-2 rounded-xl border border-premium-border bg-premium-surface shadow">
        <div className="flex items-center gap-2">
          <Music className="w-4 h-4 text-premium-blue shrink-0" />
          <span className="text-xs text-premium-text font-medium truncate">{fileName}</span>
        </div>
        {src && <audio src={src} controls className="w-full h-8 mt-1" />}
      </div>
    );
  }

  if (isImage) {
    return (
      <div
        className="w-24 h-24 rounded-lg border-2 border-premium-blue overflow-hidden relative cursor-pointer group/att bg-black/30"
        onClick={() => onImageClick(att)}
      >
        {src ? (
          <img
            src={src}
            alt="Attachment"
            className="w-full h-full object-cover transition-transform group-hover/att:scale-105"
            loading="lazy"
          />
        ) : (
          <div className="w-full h-full bg-white/5 animate-pulse" />
        )}
        <div className="absolute bottom-0 w-full bg-premium-blue text-[8px] text-white text-center font-bold py-0.5 uppercase">
          IMAGE
        </div>
      </div>
    );
  }

  return (
    <a
      href={src || "#"}
      target="_blank"
      rel="noopener noreferrer"
      className="flex items-center gap-2 p-2 rounded-xl border border-premium-border bg-premium-surface text-premium-text hover:bg-premium-border/30 transition-colors shadow-sm"
    >
      <FileText className="w-5 h-5 text-premium-blue shrink-0" />
      <span className="text-xs font-medium truncate max-w-[140px]">{fileName}</span>
    </a>
  );
};

import {
  Copy,
  Share2,
  Download,
  Volume2,
  VolumeX,
  User,
  Sparkles,
  ThumbsUp,
  ThumbsDown,
  RefreshCw,
  Check,
  Pencil,
  X,
  Wand2,
  MoreVertical,
  Loader2,
  Square,
  FileText,
  ZoomIn,
  ZoomOut,
  Box,
  Globe,
  Plug,
  Music,
  Brain,
  Eye,
  Code2,
  Maximize2,
  Palette,
  Sun,
  Moon,
  Compass,
  ExternalLink,
  Layers,
  Search,
  AlertCircle,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { Message, ChatSession, WebSource, FileArtifact, AgentEvent, MediaMetadata } from "../types";
import { GeneratingVideoCard, GeneratedVideoCard } from "./VideoComponents";
import { SourcesModal } from "./SourcesModal";
import { SourceAvatarStack, SourceFavicon } from "./SourceAvatarStack";
import { ArtifactCard } from "./ArtifactCard";
import { CanvasAppCard } from "./CanvasAppCard";
import { CanvasFullScreenModal } from "./CanvasFullScreenModal";
import { fileEventEmitter, createTextFile } from "../services/fileEngine";
import { AstraMorphingIntelligence, type AstraMorphingIntelligenceState } from "./AstraMorphingIntelligence";
import { ToolExecutionTimeline } from "./ToolExecutionTimeline";

interface MessageBubbleProps {
  message: Message;
  onEdit?: (messageId: string, newContent: string) => void;
  onRegenerate?: (messageId: string, mode?: string) => void;
  voiceSetting?: string;
  isDarkMode?: boolean;
  modelType?: string;
  userQuery?: string;
  userCreationMode?: string;
  userAttachments?: string[];
  userMediaItems?: MediaMetadata[];
  userPhotoURL?: string | null;
  threeDGenerationEngine?: string;
  allowThreeDFallback?: boolean;
  language?: string;
  accentColor?: string;
  isLoading?: boolean;
  isLatestMessage?: boolean;
  adiEngine?: "adi_ai" | "gemini" | "puter";
  onApproveConfirmation?: (
    messageId: string,
    confirmations: NonNullable<Message["pendingConfirmations"]>,
    approved: boolean
  ) => void;
}

const SPARK_WATERMARK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200" role="img" aria-label="Spark">
  <defs>
    <linearGradient id="sparkGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="10%"   stop-color="#0B1E5B"/>
      <stop offset="35%"  stop-color="#4B2FA8"/>
      <stop offset="65%"  stop-color="#FF4FA3"/>
      <stop offset="100%" stop-color="#FFF7B0"/>
    </linearGradient>
    <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
      <feGaussianBlur stdDeviation="6" result="blur"/>
      <feMerge>
        <feMergeNode in="blur"/>
        <feMergeNode in="SourceGraphic"/>
      </feMerge>
    </filter>
  </defs>
  <path d="M100 8 Q110 90 192 100 Q110 110 100 192 Q90 110 8 100 Q90 90 100 8 Z"
        fill="url(#sparkGrad)" filter="url(#glow)"/>
</svg>`;

const REMARK_PLUGINS = [remarkGfm, remarkMath];
const REHYPE_PLUGINS_IDLE = [rehypeRaw, rehypeKatex];
const REHYPE_PLUGINS_TYPING_FAST = [[rehypeStreamHighlight, { isTyping: true }]];
const REHYPE_PLUGINS_TYPING = [rehypeRaw, rehypeKatex, [rehypeStreamHighlight, { isTyping: true }]];

const SparkWatermark = React.memo(({ className = "w-8 h-8" }: { className?: string }) => {
  const uid = useId().replace(/:/g, "");
  const gradId = `sparkGrad-${uid}`;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 200 200"
      width="200"
      height="200"
      role="img"
      aria-label="Spark"
      className={className}
      style={{ filter: "drop-shadow(0 0 2px rgba(255, 79, 163, 0.5))" }}
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="10%" stopColor="#0B1E5B" />
          <stop offset="35%" stopColor="#4B2FA8" />
          <stop offset="65%" stopColor="#FF4FA3" />
          <stop offset="100%" stopColor="#FFF7B0" />
        </linearGradient>
      </defs>
      <path
        d="M100 8 Q110 90 192 100 Q110 110 100 192 Q90 110 8 100 Q90 90 100 8 Z"
        fill={`url(#${gradId})`}
      />
    </svg>
  );
});

async function compositeSparkWatermark(srcUrl: string): Promise<Blob | null> {
  if (typeof document === "undefined" || srcUrl.includes("image/svg+xml")) return null;
  try {
    const baseImg = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = (e) => reject(e);
      img.src = srcUrl;
    });

    const w = baseImg.naturalWidth || baseImg.width;
    const h = baseImg.naturalHeight || baseImg.height;
    if (!w || !h) return null;

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    ctx.drawImage(baseImg, 0, 0, w, h);

    const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(SPARK_WATERMARK_SVG)}`;
    const wmImg = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = (e) => reject(e);
      img.src = svgDataUrl;
    });

    const shortestSide = Math.min(w, h);
    const wmSize = Math.max(18, Math.round(shortestSide * 0.055));
    const margin = Math.max(6, Math.round(shortestSide * 0.018));
    ctx.drawImage(wmImg, w - wmSize - margin, h - wmSize - margin, wmSize, wmSize);

    return await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((blob) => resolve(blob), "image/png")
    );
  } catch {
    return null;
  }
}

const GeneratedImageCard = React.memo(({ src, onClick, renderActions, onRegenerate, onUpscale, originalImageForEdit }: { src: string, onClick?: () => void, renderActions?: (handleUpscale: () => void) => React.ReactNode, onRegenerate?: () => void, onUpscale?: () => void, originalImageForEdit?: string }) => {
  const [resolvedSrc, setResolvedSrc] = useState(src);
  const [isLoading, setIsLoading] = useState(() => !src?.startsWith('data:image'));
  const [hasError, setHasError] = useState(false);
  const [isUpscaling, setIsUpscaling] = useState(false);
  const [isUpscaled, setIsUpscaled] = useState(false);
  const [showRevealAnim, setShowRevealAnim] = useState(!!originalImageForEdit);
  const [revealProgress, setRevealProgress] = useState(0); // 0 to 100
  const [naturalDims, setNaturalDims] = useState<{ width: number; height: number } | null>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  // Resolve media URL from IndexedDB cache or remote storage
  useEffect(() => {
    let isMounted = true;
    if (src) {
      setResolvedSrc(src);
      setNaturalDims(null);
      if (src.startsWith('blob:') || src.startsWith('data:')) {
        setIsLoading(false);
      } else {
        setIsLoading(true);
        setHasError(false);
        import('../services/mediaStorage').then(({ resolveMediaUrl }) => {
          resolveMediaUrl(src).then((resolved) => {
            if (isMounted && resolved && resolved !== src) {
              setResolvedSrc(resolved);
            }
          }).catch(() => {});
        }).catch(() => {});
      }
    }
    return () => { isMounted = false; };
  }, [src]);

  // If image is already complete or cached in browser DOM
  useEffect(() => {
    if (imgRef.current && imgRef.current.complete && imgRef.current.naturalWidth > 0) {
      setIsLoading(false);
      setNaturalDims({ width: imgRef.current.naturalWidth, height: imgRef.current.naturalHeight });
    }
  }, [resolvedSrc]);

  // Safety fallback: ensure loading spinner is cleared after 20s once src exists (Pollinations takes 4-12s)
  useEffect(() => {
    if (resolvedSrc && isLoading && !hasError) {
      const timer = setTimeout(() => {
        setIsLoading(false);
      }, 20000);
      return () => clearTimeout(timer);
    }
  }, [resolvedSrc, isLoading, hasError]);

  // As a fallback, clear loading state after 100ms in case onLoad does not fire for data URIs
  useEffect(() => {
    if (resolvedSrc && resolvedSrc.startsWith('data:image')) {
       setIsLoading(false);
    }
  }, [resolvedSrc]);

  useEffect(() => {
    if (!isLoading && !hasError && originalImageForEdit && showRevealAnim) {
      let rafId: number | null = null;
      let fadeTimer: ReturnType<typeof setTimeout> | null = null;
      let cancelled = false;

      const timer1 = setTimeout(() => {
        let start: number | null = null;
        const duration = 2000;

        const animate = (timestamp: number) => {
          if (cancelled) return;
          if (!start) start = timestamp;
          const progress = Math.min((timestamp - start) / duration, 1);
          setRevealProgress(progress * 100);
          if (progress < 1) {
            rafId = requestAnimationFrame(animate);
          } else {
            fadeTimer = setTimeout(() => {
              if (!cancelled) setShowRevealAnim(false);
            }, 500);
          }
        };
        rafId = requestAnimationFrame(animate);
      }, 300);

      return () => {
        cancelled = true;
        clearTimeout(timer1);
        if (fadeTimer) clearTimeout(fadeTimer);
        if (rafId !== null) cancelAnimationFrame(rafId);
      };
    }
  }, [isLoading, hasError, originalImageForEdit, showRevealAnim]);

  const handleUpscale = () => {
    if (isUpscaled) return;
    setIsUpscaling(true);
    // Simulate high-quality API upscaling flow
    setTimeout(() => {
      setIsUpscaling(false);
      setIsUpscaled(true);
      if (onUpscale) onUpscale();
    }, 3500);
  };
  
  return (
    <div className="flex flex-col gap-3 bg-premium-dark p-3 rounded-2xl border border-premium-border w-fit max-w-full shadow-lg shadow-black/10">
      <div className={`relative w-[320px] max-w-full rounded-xl overflow-hidden bg-gray-100 dark:bg-[#0d0d1f] transition-all duration-300 ${isLoading ? 'aspect-[4/5]' : ''}`}>
        {(isLoading || isUpscaling) && !hasError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-5 z-20 w-full h-full bg-[#f8f9fa]/80 dark:bg-[#1a1a2e]/80 backdrop-blur-sm">
            <motion.div animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 2, ease: "linear" }} className="drop-shadow-[0_0_8px_rgba(59,130,246,0.5)] mb-3">
              <svg
                className="w-8 h-8 text-blue-500 fill-current"
                viewBox="0 0 24 24"
                xmlns="http://www.w3.org/2000/svg"
              >
                <path d="M12 0C12 6.627 17.373 12 24 12C17.373 12 12 17.373 12 24C12 17.373 6.627 12 0 12C6.627 12 12 6.627 12 0Z" />
              </svg>
            </motion.div>
            <span className="text-[15px] font-medium text-gray-800 dark:text-gray-200">
              {isUpscaling ? 'Upscaling to Ultra HD...' : 'Loading your image...'}
            </span>
          </div>
        )}
        {hasError && (
          <div className="flex flex-col items-center justify-center p-6 bg-red-900/20 border border-red-500/40 rounded-xl text-red-100 shadow-[0_0_15px_rgba(239,68,68,0.2)] z-30 gap-2 min-h-[160px]">
            <span className="font-medium text-center text-sm">Image could not be loaded directly.</span>
            {onRegenerate ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setHasError(false);
                  setIsLoading(true);
                  onRegenerate();
                }}
                className="mt-1 px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors shadow"
              >
                <RefreshCw className="w-3.5 h-3.5 animate-spin-reverse" />
                Regenerate Image
              </button>
            ) : (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setHasError(false);
                  setIsLoading(true);
                  if (resolvedSrc.startsWith("http") && !resolvedSrc.includes("/api/image/proxy")) {
                    setResolvedSrc(resolveApiUrl(`/api/image/proxy?url=${encodeURIComponent(resolvedSrc)}`));
                  } else {
                    setResolvedSrc(src);
                  }
                }}
                className="mt-1 px-3 py-1.5 bg-neutral-700 hover:bg-neutral-600 text-white rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry
              </button>
            )}
          </div>
        )}
        
        <div className="relative w-full h-full cursor-pointer z-0" onClick={onClick}>
          {originalImageForEdit && showRevealAnim ? (
            <>
              {/* Original Image as background */}
              <img 
                className="w-full h-auto block"
                src={originalImageForEdit}
                alt="Original"
                referrerPolicy="no-referrer"
              />
              
              {/* Edited Image overlaid and clipped */}
              <img 
                className="w-full h-auto block absolute top-0 left-0"
                src={resolvedSrc}
                alt="Edited Reveal"
                referrerPolicy="no-referrer"
                onLoad={() => setIsLoading(false)}
                onError={() => {
                  if (resolvedSrc.startsWith("http") && !resolvedSrc.includes("/api/image/proxy")) {
                    setIsLoading(true);
                    setResolvedSrc(resolveApiUrl(`/api/image/proxy?url=${encodeURIComponent(resolvedSrc)}`));
                  } else {
                    setIsLoading(false);
                    setHasError(true);
                  }
                }}
                style={{ 
                  clipPath: `inset(0 0 ${100 - revealProgress}% 0)`
                }}
              />
              
              {/* Magic Scan Line */}
              {revealProgress > 0 && revealProgress < 100 && (
                <div 
                  className="absolute left-0 w-full z-10 pointer-events-none"
                  style={{
                    top: `${revealProgress}%`,
                    height: '2px',
                    background: 'linear-gradient(90deg, transparent, #ec4899, #3b82f6, #ec4899, transparent)',
                    boxShadow: '0px 0px 15px 4px rgba(236,72,153,0.8), 0px 0px 8px rgba(59,130,246,0.8)'
                  }}
                />
              )}
            </>
          ) : (
            <img 
              ref={imgRef}
              loading="eager"
              decoding="async"
              referrerPolicy="no-referrer"
              className={`w-full h-auto block transition-all duration-300 ${isLoading ? 'opacity-0' : 'opacity-100 hover:opacity-95'} ${isUpscaled ? 'contrast-125 saturate-110 brightness-105' : ''}`}
              src={resolvedSrc}
              alt="Generated"
              onLoad={(e) => {
                setIsLoading(false);
                const el = e.currentTarget;
                if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                  setNaturalDims({ width: el.naturalWidth, height: el.naturalHeight });
                }
              }}
              onError={() => {
                if (resolvedSrc.startsWith("http") && !resolvedSrc.includes("/api/image/proxy")) {
                  // Fallback through server-side proxy
                  setIsLoading(true);
                  setResolvedSrc(resolveApiUrl(`/api/image/proxy?url=${encodeURIComponent(resolvedSrc)}`));
                } else if (resolvedSrc !== src) {
                  setIsLoading(true);
                  setResolvedSrc(src);
                } else {
                  setIsLoading(false);
                  setHasError(true);
                }
              }}
              style={isUpscaled ? { filter: 'drop-shadow(0 0 10px rgba(59,130,246,0.3))' } : {}}
            />
          )}
        </div>

        {!isLoading && !hasError && (
          <>
            <div className="absolute top-2 right-2 flex gap-2 z-20 pointer-events-none">
              {isUpscaled && (
                <span className="bg-blue-500/90 text-white text-[10px] font-bold px-2 py-0.5 rounded shadow-lg backdrop-blur-sm border border-blue-400">
                  ULTRA HD
                </span>
              )}
            </div>
            <div className="absolute bottom-1.5 right-1.5 z-20 pointer-events-none select-none">
              <SparkWatermark className="w-5 h-5" />
            </div>
          </>
        )}
      </div>
      {!isLoading && !hasError && naturalDims && (
        <div className="text-[11px] font-mono tabular-nums text-gray-500 dark:text-gray-400 px-0.5">
          {naturalDims.width} × {naturalDims.height} px
        </div>
      )}
      {!isLoading && !hasError && renderActions && renderActions(handleUpscale)}
    </div>
  );
});

export const ImageZoomModal = ({ src, onClose, handleDownload, handleShare, showWatermark = true }: any) => {
  const resolvedZoomSrc = useResolvedMediaUrl(src, { thumbnail: false });
  const displaySrc = resolvedZoomSrc || (typeof src === "string" && !src.startsWith("idb-") ? src : "");
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [zoomNaturalDims, setZoomNaturalDims] = useState<{ width: number; height: number } | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 2500);
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === '=' || e.key === '+') setZoom(z => Math.min(z + 0.25, 5));
      if (e.key === '-') setZoom(z => Math.max(z - 0.25, 0.5));
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  useEffect(() => {
     if (zoom <= 1) setPan({ x: 0, y: 0 });
  }, [zoom]);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  const handleWheel = (e: any) => {
    e.preventDefault();
    setZoom(z => Math.min(Math.max(z - e.deltaY * 0.005, 0.5), 5));
  };

  const handleMouseDown = (e: any) => {
    if (zoom > 1) {
      setIsDragging(true);
      setDragStart({ x: e.clientX - pan.x, y: e.clientY - pan.y });
    }
  };

  const handleMouseMove = (e: any) => {
    if (isDragging) {
      setPan({ x: e.clientX - dragStart.x, y: e.clientY - dragStart.y });
    }
  };

  const handleMouseUp = () => setIsDragging(false);

  const handleNativeShare = async () => {
    if (handleShare) {
      handleShare(src, showWatermark);
      showToast("Link shared or copied!");
      return;
    }
    if (navigator.share) {
      try {
        await navigator.share({
          title: "Adi AI Generated Image",
          url: src.startsWith("data:") ? window.location.href : src
        });
        showToast("Shared successfully!");
      } catch {
        navigator.clipboard?.writeText(src);
        showToast("Image copied to clipboard!");
      }
    } else {
      navigator.clipboard?.writeText(src);
      showToast("Image link copied to clipboard!");
    }
  };

  const handleEditDispatch = () => {
    const event = new CustomEvent('edit-image', { detail: { url: src } });
    window.dispatchEvent(event);
    showToast("Opening in Adi AI Image Editor...");
    setTimeout(() => onClose(), 300);
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      className="fixed inset-0 z-[999999] flex items-center justify-center bg-black/95 backdrop-blur-md p-4 overflow-hidden select-none"
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        width: '100vw',
        height: '100vh',
        zIndex: 999999,
        touchAction: 'none'
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !isDragging) {
          onClose();
        }
      }}
      onWheel={handleWheel}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
    >
      {/* Toast Notification */}
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="absolute top-20 left-1/2 -translate-x-1/2 z-[130] bg-blue-600/90 text-white font-medium text-xs md:text-sm px-4 py-2 rounded-full shadow-2xl backdrop-blur-md border border-white/20 pointer-events-none"
          >
            {toastMessage}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Top Floating Control Bar */}
      <div className="absolute top-4 left-0 right-0 px-4 flex justify-between items-start z-[110] pointer-events-none w-full max-w-5xl mx-auto">
        <div className="flex flex-wrap gap-2 pointer-events-auto max-w-[85%] sm:max-w-none items-center">
          {/* Download Button */}
          <button
            onClick={(e) => handleDownload(e, src, showWatermark)}
            className="flex items-center gap-1.5 md:gap-2 px-3 md:px-4 py-2 bg-white/10 hover:bg-white/20 active:scale-95 backdrop-blur-md text-white rounded-full transition-all text-xs md:text-sm font-semibold shadow-lg border border-white/15 cursor-pointer"
            title="Download image to device"
          >
            <Download className="w-3.5 h-3.5 md:w-4 md:h-4 text-emerald-400" />
            <span>Download</span>
          </button>

          {/* Share Button */}
          <button
            onClick={handleNativeShare}
            className="flex items-center gap-1.5 md:gap-2 px-3 md:px-4 py-2 bg-white/10 hover:bg-white/20 active:scale-95 backdrop-blur-md text-white rounded-full transition-all text-xs md:text-sm font-semibold shadow-lg border border-white/15 cursor-pointer"
            title="Share image"
          >
            <Share2 className="w-3.5 h-3.5 md:w-4 md:h-4 text-cyan-400" />
            <span>Share</span>
          </button>

          {/* Edit Button */}
          <button
            onClick={handleEditDispatch}
            className="flex items-center gap-1.5 md:gap-2 px-3 md:px-4 py-2 bg-white/10 hover:bg-white/20 active:scale-95 backdrop-blur-md text-white rounded-full transition-all text-xs md:text-sm font-semibold shadow-lg border border-white/15 cursor-pointer"
            title="Edit this image with Adi AI prompt"
          >
            <Pencil className="w-3.5 h-3.5 md:w-4 md:h-4 text-amber-400" />
            <span>Edit</span>
          </button>

          {/* Zoom controls */}
          <div className="flex bg-white/10 backdrop-blur-md text-white rounded-full border border-white/15 items-center overflow-hidden ml-1">
            <button onClick={() => setZoom(z => Math.max(z - 0.25, 0.5))} className="p-2 md:p-2.5 hover:bg-white/20 transition-colors pointer-events-auto cursor-pointer" title="Zoom Out">
              <ZoomOut className="w-4 h-4 md:w-5 md:h-5 text-gray-300" />
            </button>
            <span className="text-xs md:text-sm font-mono font-medium px-2 md:px-3 text-gray-200 pointer-events-auto min-w-[3rem] text-center">{Math.round(zoom * 100)}%</span>
            <button onClick={() => setZoom(z => Math.min(z + 0.25, 5))} className="p-2 md:p-2.5 hover:bg-white/20 transition-colors pointer-events-auto cursor-pointer" title="Zoom In">
              <ZoomIn className="w-4 h-4 md:w-5 md:h-5 text-gray-300" />
            </button>
          </div>
        </div>
        
        {/* Close Button */}
        <button
          onClick={onClose}
          className="p-2 md:p-2.5 bg-white/10 hover:bg-white/25 active:scale-95 backdrop-blur-md text-white rounded-full transition-all pointer-events-auto flex-shrink-0 shadow-lg border border-white/15 ml-2 cursor-pointer"
          title="Close fullscreen view"
        >
          <X className="w-5 h-5 md:w-6 md:h-6" />
        </button>
      </div>

      {/* Image Container with Zoom */}
      <motion.div
        initial={{ scale: 0.9 }}
        animate={{ scale: zoom, x: pan.x, y: pan.y }}
        exit={{ scale: 0.9 }}
        transition={{ type: "spring", damping: 25, stiffness: 300, mass: 0.5 }}
        className="relative inline-block max-w-full max-h-[85vh] shadow-2xl rounded-xl pointer-events-auto overflow-hidden"
      >
        <img
          ref={imgRef}
          src={displaySrc}
          alt="Fullscreen generated image"
          className="max-w-full max-h-[85vh] object-contain rounded-xl cursor-grab active:cursor-grabbing block"
          onMouseDown={handleMouseDown}
          onLoad={(e) => {
            const el = e.currentTarget;
            if (el.naturalWidth > 0 && el.naturalHeight > 0) {
              setZoomNaturalDims({ width: el.naturalWidth, height: el.naturalHeight });
            }
          }}
          draggable={false}
        />
        {zoomNaturalDims && (
          <div className="absolute bottom-2.5 left-2.5 z-20 px-2 py-0.5 rounded bg-black/60 text-white text-[11px] font-mono tabular-nums pointer-events-none">
            {zoomNaturalDims.width} × {zoomNaturalDims.height} px
          </div>
        )}
        {showWatermark && (
          <div className="absolute bottom-2.5 right-2.5 z-20 pointer-events-none select-none">
            <SparkWatermark className="w-6 h-6 md:w-7 md:h-7" />
          </div>
        )}
      </motion.div>
    </motion.div>,
    document.body
  );
};

const AdiGeneratingImage = (props: any) => {
  const ratioObj: Record<string, string> = {
    "1:1": "100%",
    "3:4": "133.33%",
    "4:3": "75%",
    "9:16": "177.77%",
    "16:9": "56.25%",
    "4:5": "125%",
    "5:4": "80%",
    "3:2": "66.67%",
    "2:3": "150%",
    "21:9": "42.86%",
    "9:21": "233.33%",
  };
  const ratioStr = typeof props['data-ratio'] === 'string' ? props['data-ratio'] : '1:1';
  let paddingTop = ratioObj[ratioStr];
  if (!paddingTop) {
    const parts = ratioStr.replace(/\s+/g, "").split(/[:/]/);
    if (parts.length === 2) {
      const w = parseFloat(parts[0]);
      const h = parseFloat(parts[1]);
      if (!isNaN(w) && !isNaN(h) && w > 0 && h > 0) {
        paddingTop = `${((h / w) * 100).toFixed(2)}%`;
      }
    }
  }
  if (!paddingTop) paddingTop = '100%';
  const statusAttr = props['data-status'];
  const isEnhancing = props['data-enhancing'] === 'true';
  const isEditing = props['data-editing'] === 'true';
  const isError = props['data-error'] === 'true';
  let providerName = props['data-provider'] || '';
  const modelId = props['data-model'] || '';
  
  if (!providerName && modelId) {
      if (modelId === 'cloudflare-flux') providerName = "Cloudflare FLUX.1 Schnell";
      else if (modelId === 'cloudflare-flux-2-klein-4b') providerName = "Cloudflare FLUX.2 Klein 4B";
      else if (modelId === 'gemini-3.1-flash') providerName = "Gemini 3.1 Flux";
      else if (modelId === 'nano-banana-flash-lite') providerName = "Adi Nano Banana 2 Lite";
      else if (modelId === 'gemini-omini-flash') providerName = "Adi Omni Flux";
      else if (modelId === 'pollinations-3.5-nano') providerName = "Adi 3.5 Nano Flux";
      else if (modelId === 'auto') providerName = "Auto model";
  }

  const safeDecode = (s: string) => {
    try { return decodeURIComponent(s); } catch { return s; }
  };
  const encodedPrompt = props['data-prompt'] || '';
  const promptText = safeDecode(encodedPrompt).toLowerCase();
  
  const [progressIndex, setProgressIndex] = useState(0);
  const [creationIndex, setCreationIndex] = useState(0);
  const [createdStep, setCreatedStep] = useState<'finalizing' | 'loading'>('finalizing');

  const editMessages = [
    "Editing your image...",
    "Preparing edit...",
    "Analyzing image...",
    "Detecting objects...",
    "Applying local edits...",
    "Matching lighting...",
    "Blending textures...",
    "Rendering final image...",
    "Almost finished..."
  ];

  const creationSequence = [
    providerName === "Cloudflare FLUX"
      ? "Generating your image with Cloudflare FLUX..."
      : "Create your image With Adi Flux 2.2...",
    "Planning the composition…",
    "Visualizing the scene…",
    "Selecting the best details…",
    "Creating the image scene…",
    "Rendering visual details…",
    "Refining lighting and textures…",
    "Improving fine details…",
    "Checking the final composition…",
    "Finalizing your image…",
    "Loading your image..."
  ];

  useEffect(() => {
    if (statusAttr === 'completed' || statusAttr === 'done' || isError) return;

    if (isEditing) {
      const interval = setInterval(() => {
        setProgressIndex(prev => {
          if (prev >= editMessages.length - 1) {
            clearInterval(interval);
            return prev;
          }
          return prev + 1;
        });
      }, 1500);
      return () => clearInterval(interval);
    } else {
      const interval = setInterval(() => {
        setCreationIndex(prev => {
          if (prev >= creationSequence.length - 1) {
            clearInterval(interval);
            return prev;
          }
          return prev + 1;
        });
      }, 1400);
      return () => clearInterval(interval);
    }
  }, [isEditing, isError, statusAttr]);

  useEffect(() => {
    if (isEnhancing && !isError) {
      setCreatedStep('finalizing');
      const timer = setTimeout(() => {
        setCreatedStep('loading');
      }, 900);
      return () => clearTimeout(timer);
    }
  }, [isEnhancing, isError]);

  let loadingText = "";
  if (isError) {
    loadingText = "Failed to create image.";
  } else if (isEditing) {
    if (progressIndex === 0 && providerName) {
      loadingText = `Editing your image with ${providerName}...`;
    } else if (progressIndex === 1 && providerName) {
      loadingText = "Loading your image...";
    } else {
      loadingText = editMessages[progressIndex];
    }
  } else if (statusAttr === 'loading') {
    loadingText = "Loading your image...";
  } else if (statusAttr === 'finalizing') {
    loadingText = "Finalizing your image…";
  } else if (isEnhancing) {
    loadingText = createdStep === 'finalizing' ? "Finalizing your image…" : "Loading your image...";
  } else {
    loadingText = creationSequence[creationIndex];
  }

  return (
    <div className="flex flex-col gap-2 w-full max-w-[400px] my-4">
      <div className="flex items-center gap-3 ml-2 mt-1">
        <motion.div
          animate={{ rotate: isError ? 0 : 360 }}
          transition={{ duration: 4, repeat: Infinity, ease: "linear" }}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M12 0C12 6.627 17.373 12 24 12C17.373 12 12 17.373 12 24C12 17.373 6.627 12 0 12C6.627 12 12 6.627 12 0Z" fill={isError ? "#ef4444" : "url(#spark-gradient-text)"}/>
            <defs>
              <linearGradient id="spark-gradient-text" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop stopColor="#3b82f6" offset="0%" />
                <stop stopColor="#3b82f6" offset="50%" />
                <stop stopColor="#ec4899" offset="100%" />
              </linearGradient>
            </defs>
          </svg>
        </motion.div>
        <AnimatePresence mode="wait">
          <motion.span 
            key={loadingText}
            initial={{ opacity: 0, y: 3 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -3 }}
            transition={{ duration: 0.35, ease: "easeOut" }}
            className={`font-semibold text-[15px] ${isError ? "text-red-500" : "bg-clip-text text-transparent"}`} 
            style={isError ? {} : { 
              backgroundImage: 'linear-gradient(135deg, #1e40af 0%, #3b82f6 35%, #ec4899 100%)',
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent'
            }}
          >
            {loadingText}
          </motion.span>
        </AnimatePresence>
      </div>
      
      <div className="relative w-full overflow-hidden rounded-[24px] bg-[#f8f9fa] dark:bg-[#1a1a2e] border border-gray-200/60 dark:border-premium-border/50 shadow-sm transition-all" style={{ paddingTop }}>
        <motion.div
          animate={{ opacity: [0.3, 0.55, 0.3] }}
          transition={{ duration: 3.5, repeat: Infinity, ease: "easeInOut" }}
          className="absolute inset-0 z-0 pointer-events-none"
          style={{
            background: 'radial-gradient(circle at 30% 40%, rgba(59,130,246,0.35), transparent 60%), radial-gradient(circle at 70% 60%, rgba(236,72,153,0.35), transparent 60%)',
            willChange: 'opacity'
          }}
        />
        <div className="absolute inset-0 flex flex-col items-center justify-center p-4 z-10">
          <div className="relative flex items-center justify-center w-24 h-24">
            <motion.div
              animate={{ rotate: 360, scale: [0.92, 1.08, 0.92] }}
              transition={{ duration: 3, repeat: Infinity, ease: "easeInOut" }}
              className="absolute z-10 flex items-center justify-center"
              style={{ willChange: 'transform' }}
            >
              <svg width="64" height="64" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M12 0C12 6.627 17.373 12 24 12C17.373 12 12 17.373 12 24C12 17.373 6.627 12 0 12C6.627 12 12 6.627 12 0Z" fill="url(#spark-gradient-box)"/>
                <defs>
                  <linearGradient id="spark-gradient-box" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop stopColor="#3b82f6" offset="0%" />
                    <stop stopColor="#3b82f6" offset="50%" />
                    <stop stopColor="#ec4899" offset="100%" />
                  </linearGradient>
                </defs>
              </svg>
            </motion.div>
            <motion.div
              animate={{ scale: [1, 1.2, 1], opacity: [0.35, 0.65, 0.35] }}
              transition={{ duration: 2.2, repeat: Infinity, ease: "easeInOut" }}
              className="absolute inset-0 rounded-full z-0 pointer-events-none"
              style={{
                background: 'radial-gradient(circle, rgba(236,72,153,0.45) 0%, rgba(30,58,138,0.28) 50%, transparent 72%)',
                willChange: 'transform, opacity'
              }}
            />
          </div>
        </div>
        {!isEnhancing && (
          <div className="absolute -bottom-2 right-2 px-2 py-1 z-20 drop-shadow-lg pointer-events-none">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" style={{ filter: 'drop-shadow(0px 0px 3px rgba(236,72,153,0.9))' }}>
              <path d="M12 0C12 6.627 17.373 12 24 12C17.373 12 12 17.373 12 24C12 17.373 6.627 12 0 12C6.627 12 12 6.627 12 0Z" fill="url(#gemini-gradient-gen)"/>
              <defs>
                <linearGradient id="gemini-gradient-gen" x1="0" y1="0" x2="24" y2="24" gradientUnits="userSpaceOnUse">
                  <stop stopColor="#3b82f6" />
                  <stop offset="1" stopColor="#ec4899" />
                </linearGradient>
              </defs>
            </svg>
          </div>
        )}
      </div>
    </div>
  );
};

const SparkCursor = () => (
  <span className="inline-flex items-center justify-center align-middle mx-1 spark-cursor-wrapper">
    <svg className="w-4 h-4 spark-cursor-svg" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="spark-accent-gradient" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop stopColor="var(--accent-primary, #3b82f6)" offset="0%" />
          <stop stopColor="var(--accent-secondary, #ec4899)" offset="100%" />
        </linearGradient>
        <linearGradient id="rgb-gradient" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop stopColor="#3b82f6" offset="0%" />
          <stop stopColor="#a855f7" offset="50%" />
          <stop stopColor="#ec4899" offset="100%" />
        </linearGradient>
      </defs>
      <path
        d="M12 0C12 6.627 17.373 12 24 12C17.373 12 12 17.373 12 24C12 17.373 6.627 12 0 12C6.627 12 12 6.627 12 0Z"
        fill="url(#spark-accent-gradient)"
      />
    </svg>
  </span>
);

interface SvgPreviewBlockProps {
  codeString: string;
  language: string;
  isDarkMode: boolean;
  copiedCode: string | null;
  onCopy: (code: string) => void;
  onDownload: (code: string, language: string) => void;
  downloadingCode: string | null;
  onOpenCanvasModal?: (name: string, code: string) => void;
  messageId: string;
}

const SvgPreviewBlock: React.FC<SvgPreviewBlockProps> = ({
  codeString,
  language,
  isDarkMode,
  copiedCode,
  onCopy,
  onDownload,
  downloadingCode,
  onOpenCanvasModal,
  messageId,
}) => {
  const [viewMode, setViewMode] = useState<"preview" | "code">("preview");
  const [zoom, setZoom] = useState<number>(1);
  const [bgMode, setBgMode] = useState<"system" | "checker" | "dark" | "light">("system");

  // Extract clean SVG markup
  const cleanSvg = useMemo(() => {
    let raw = codeString.trim();
    const match = raw.match(/<svg[\s\S]*?<\/svg>/i);
    if (match) return match[0];
    return raw;
  }, [codeString]);

  // Extract SVG viewBox or dimensions for header chip
  const svgMeta = useMemo(() => {
    const viewBoxMatch = cleanSvg.match(/viewBox=["']([^"']+)["']/i);
    const widthMatch = cleanSvg.match(/width=["']([^"']+)["']/i);
    const heightMatch = cleanSvg.match(/height=["']([^"']+)["']/i);
    const vb = viewBoxMatch ? viewBoxMatch[1] : null;
    const w = widthMatch ? widthMatch[1].replace(/px$/i, '') : null;
    const h = heightMatch ? heightMatch[1].replace(/px$/i, '') : null;
    return {
      viewBox: vb,
      dimensions: (w && h) ? `${w} × ${h}` : vb ? `vb: ${vb}` : null,
    };
  }, [cleanSvg]);

  // Dynamic secure Data URI using UTF-8 URL encoding
  const secureDataUri = useMemo(() => {
    try {
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cleanSvg)}`;
    } catch {
      return "";
    }
  }, [cleanSvg]);

  // Dynamic secure Blob URL with automatic revocation
  const [blobUrl, setBlobUrl] = useState<string>("");
  useEffect(() => {
    let url = "";
    try {
      const blob = new Blob([cleanSvg], { type: "image/svg+xml;charset=utf-8" });
      url = URL.createObjectURL(blob);
      setBlobUrl(url);
    } catch (e) {
      console.warn("Failed creating SVG blob URL:", e);
    }
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [cleanSvg]);

  const secureSource = blobUrl || secureDataUri;

  const handleZoomIn = () => setZoom(prev => Math.min(Math.round((prev + 0.25) * 100) / 100, 3));
  const handleZoomOut = () => setZoom(prev => Math.max(Math.round((prev - 0.25) * 100) / 100, 0.25));
  const handleResetZoom = () => setZoom(1);

  return (
    <div className="my-4 rounded-xl overflow-hidden border border-premium-border bg-premium-dark shadow-lg w-full max-w-full">
      {/* Top Header Bar */}
      <div className="flex items-center justify-between px-3.5 py-2.5 bg-premium-surface border-b border-premium-border/80 flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-pink-500/10 border border-pink-500/20 text-pink-400 text-xs font-semibold">
            <Palette className="w-3.5 h-3.5 text-pink-400" />
            <span>SVG Graphic</span>
          </div>
          {svgMeta.dimensions && (
            <span className="hidden sm:inline-block text-[11px] font-mono text-premium-text-dim px-2 py-0.5 bg-premium-dark/60 rounded border border-premium-border/40">
              {svgMeta.dimensions}
            </span>
          )}
        </div>

        {/* Dedicated Preview / Code Toggle Button */}
        <div className="flex items-center bg-premium-dark/70 p-0.5 rounded-lg border border-premium-border/60">
          <button
            onClick={() => setViewMode("preview")}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-all ${
              viewMode === "preview"
                ? "bg-blue-500/20 text-blue-400 border border-blue-500/30 shadow-sm"
                : "text-premium-text-dim hover:text-premium-text"
            }`}
            title="Preview SVG dynamically"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Preview</span>
          </button>
          <button
            onClick={() => setViewMode("code")}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-all ${
              viewMode === "code"
                ? "bg-blue-500/20 text-blue-400 border border-blue-500/30 shadow-sm"
                : "text-premium-text-dim hover:text-premium-text"
            }`}
            title="View SVG Source Code"
          >
            <Code2 className="w-3.5 h-3.5" />
            <span>Code</span>
          </button>
        </div>

        {/* Actions Bar */}
        <div className="flex items-center gap-2">
          {viewMode === "preview" && (
            <div className="flex items-center gap-1 mr-1 border-r border-premium-border/60 pr-2">
              <button
                onClick={() => setBgMode(prev => prev === "system" ? "light" : prev === "light" ? "dark" : prev === "dark" ? "checker" : "system")}
                className="p-1 text-premium-text-dim hover:text-premium-text transition-colors rounded hover:bg-white/5 text-[11px] flex items-center gap-1"
                title={`Background: ${bgMode === "system" ? "System Default" : bgMode} (click to switch)`}
              >
                {bgMode === "light" ? (
                  <Sun className="w-3.5 h-3.5 text-amber-400" />
                ) : bgMode === "system" ? (
                  isDarkMode ? <Moon className="w-3.5 h-3.5 text-blue-400" /> : <Sun className="w-3.5 h-3.5 text-amber-400" />
                ) : (
                  <Moon className="w-3.5 h-3.5 text-blue-400" />
                )}
                <span className="hidden md:inline capitalize">{bgMode === "system" ? "Default" : bgMode}</span>
              </button>
              <div className="h-3.5 w-px bg-premium-border/40 mx-0.5" />
              <button
                onClick={handleZoomOut}
                disabled={zoom <= 0.25}
                className="p-1 text-premium-text-dim hover:text-premium-text disabled:opacity-30 rounded hover:bg-white/5"
                title="Zoom Out"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={handleResetZoom}
                className="text-[11px] font-mono text-premium-text-dim hover:text-premium-text px-1 rounded hover:bg-white/5 min-w-[36px] text-center"
                title="Reset Zoom to 100%"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                onClick={handleZoomIn}
                disabled={zoom >= 3}
                className="p-1 text-premium-text-dim hover:text-premium-text disabled:opacity-30 rounded hover:bg-white/5"
                title="Zoom In"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {onOpenCanvasModal && (
            <button
              onClick={() => onOpenCanvasModal("SVG Vector Graphic", codeString)}
              className="p-1.5 text-premium-text-dim hover:text-premium-text rounded hover:bg-white/5 transition-colors"
              title="Open in Fullscreen Canvas"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            onClick={() => onCopy(codeString)}
            className="flex items-center gap-1 text-xs text-premium-text-dim hover:text-premium-text transition-colors min-w-[55px]"
            title="Copy SVG Code"
          >
            {copiedCode === codeString ? (
              <>
                <Check className="w-3.5 h-3.5 text-green-400" />
                <span className="text-green-400">Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copy</span>
              </>
            )}
          </button>

          <button
            onClick={() => onDownload(codeString, "svg")}
            disabled={downloadingCode === codeString}
            className="flex items-center gap-1 text-xs text-premium-text-dim hover:text-premium-text transition-colors disabled:opacity-60"
            title="Download .svg File"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{downloadingCode === codeString ? "..." : "SVG"}</span>
          </button>
        </div>
      </div>

      {/* Body Area */}
      {viewMode === "preview" ? (
        <div
          className={`relative min-h-[220px] max-h-[460px] overflow-auto flex items-center justify-center p-6 transition-colors custom-scrollbar ${
            bgMode === "system"
              ? "bg-premium-dark"
              : bgMode === "checker"
              ? isDarkMode ? "bg-[#0d0e15]" : "bg-[#f1f5f9]"
              : bgMode === "light"
              ? "bg-white"
              : "bg-[#0a0a10]"
          }`}
          style={
            bgMode === "checker"
              ? {
                  backgroundImage: isDarkMode
                    ? `
                      linear-gradient(45deg, rgba(255, 255, 255, 0.05) 25%, transparent 25%), 
                      linear-gradient(-45deg, rgba(255, 255, 255, 0.05) 25%, transparent 25%), 
                      linear-gradient(45deg, transparent 75%, rgba(255, 255, 255, 0.05) 75%), 
                      linear-gradient(-45deg, transparent 75%, rgba(255, 255, 255, 0.05) 75%)
                    `
                    : `
                      linear-gradient(45deg, rgba(15, 23, 42, 0.06) 25%, transparent 25%), 
                      linear-gradient(-45deg, rgba(15, 23, 42, 0.06) 25%, transparent 25%), 
                      linear-gradient(45deg, transparent 75%, rgba(15, 23, 42, 0.06) 75%), 
                      linear-gradient(-45deg, transparent 75%, rgba(15, 23, 42, 0.06) 75%)
                    `,
                  backgroundSize: "20px 20px",
                  backgroundPosition: "0 0, 0 10px, 10px -10px, -10px 0px",
                }
              : undefined
          }
        >
          {secureSource ? (
            <div
              className="flex items-center justify-center transition-transform duration-150 ease-out select-none"
              style={{ transform: `scale(${zoom})`, transformOrigin: "center center" }}
            >
              <img
                src={secureSource}
                alt="Rendered SVG Vector Preview"
                className="max-h-[380px] max-w-full object-contain pointer-events-none drop-shadow-md"
                onError={(e) => {
                  console.warn("SVG Image failed to render via secure URI:", e);
                }}
              />
            </div>
          ) : (
            <div className="text-xs text-premium-text-dim italic">
              Unable to render SVG preview. Switch to Code tab to view markup.
            </div>
          )}
        </div>
      ) : (
        <div className="text-[13.5px] font-mono leading-relaxed overflow-auto custom-scrollbar max-w-full lg:max-w-[calc(100vw-180px)] xl:max-w-none">
          <SyntaxHighlighter
            language="svg"
            style={{
              ...(isDarkMode ? vscDarkPlus : vs),
              'code[class*="language-"]': {
                ...(isDarkMode ? vscDarkPlus : vs)['code[class*="language-"]'],
                color: isDarkMode ? 'white' : 'black',
              },
              'pre[class*="language-"]': {
                ...(isDarkMode ? vscDarkPlus : vs)['pre[class*="language-"]'],
                color: isDarkMode ? 'white' : 'black',
              },
            }}
            PreTag="div"
            showLineNumbers={true}
            wrapLines={true}
            lineNumberStyle={{ minWidth: '2.5em', paddingRight: '1em', color: '#64748b', textAlign: 'right', userSelect: 'none' }}
            customStyle={{ margin: 0, padding: '1rem', background: isDarkMode ? '#0d0d1f' : '#f8fafc', border: 'none', borderRadius: '0 0 12px 12px' }}
          >
            {codeString}
          </SyntaxHighlighter>
        </div>
      )}
    </div>
  );
};

const sanitizeMath = (text: string) => {
  if (!text) return text;
  let sanitized = text.replace(/\\\[([\s\S]*?)\\\]/g, '$$$$$1$$$$');
  sanitized = sanitized.replace(/\\\(([\s\S]*?)\\\)/g, '$$$1$$');
  return sanitized;
};

const CitationBadge: React.FC<{
  index: number;
  source?: WebSource;
  onClick: () => void;
}> = ({ index, source, onClick }) => {
  const [showTooltip, setShowTooltip] = useState(false);

  return (
    <span className="relative inline-block align-baseline mx-0.5 group/cite">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onClick();
        }}
        onMouseEnter={() => setShowTooltip(true)}
        onMouseLeave={() => setShowTooltip(false)}
        className="inline-flex items-center gap-1 min-w-[1.25rem] h-[1.15rem] px-1 text-[10px] font-bold text-blue-400 bg-blue-500/10 hover:bg-blue-500/25 border border-blue-500/30 hover:border-blue-500/60 rounded-full transition-all duration-150 align-super select-none active:scale-95 cursor-pointer shadow-sm"
        title={source ? `${source.title || source.domain} (${source.domain})` : `Source [${index}]`}
      >
        {source && (
          <SourceFavicon
            domain={source.domain}
            url={source.url}
            faviconUrl={source.faviconUrl || source.favicon}
            title={source.publisherName || source.title}
            size={12}
            className="w-3 h-3 shrink-0"
          />
        )}
        <span>{index}</span>
      </button>

      {/* Hover preview card */}
      <AnimatePresence>
        {showTooltip && source && (
          <motion.div
            initial={{ opacity: 0, y: 5, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 5, scale: 0.95 }}
            transition={{ duration: 0.15 }}
            className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 w-64 p-3 bg-premium-surface border border-premium-border/90 rounded-xl shadow-2xl z-50 pointer-events-none text-left"
          >
            <div className="flex items-center gap-1.5 text-[11px] text-blue-400 font-semibold mb-1 truncate">
              <SourceFavicon
                domain={source.domain}
                url={source.url}
                faviconUrl={source.faviconUrl || source.favicon}
                title={source.publisherName || source.title}
                size={14}
                className="w-3.5 h-3.5 shrink-0"
              />
              <span className="truncate">{source.publisherName || source.domain}</span>
            </div>
            <div className="text-[12px] font-semibold text-premium-text line-clamp-2 leading-tight">
              {source.title || source.domain}
            </div>
            {source.snippet && (
              <p className="text-[10px] text-premium-text-dim line-clamp-2 mt-1.5 leading-relaxed">
                {source.snippet}
              </p>
            )}
            <div className="text-[9.5px] text-blue-400/90 mt-2 font-medium flex items-center gap-1">
              Click to view source card ↗
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </span>
  );
};

function injectCitationsIntoMarkdown(text: string, webSources?: WebSource[]): string {
  if (!webSources || webSources.length === 0 || !text) return text;

  // Split by code blocks ```...``` and inline code `...`
  const codeBlockRegex = /(```[\s\S]*?```|`[^`\n]+`)/g;
  const parts = text.split(codeBlockRegex);

  return parts.map((part, i) => {
    // Odd indexed parts are code blocks - leave untouched
    if (i % 2 === 1) {
      return part;
    }

    // Match [1], [2], [1, 2], [1][2], etc. only when NOT part of a markdown link [text](url)
    let transformed = part.replace(/\[(\d+(?:\s*,\s*\d+)*)\](?!\()/g, (match, numsStr) => {
      const nums = numsStr.split(',').map((n: string) => parseInt(n.trim(), 10));
      const validCites = nums.filter((n: number) => n >= 1 && n <= webSources.length);
      if (validCites.length === 0) return match;

      return validCites
        .map((n: number) => `<adi-cite data-index="${n}">${n}</adi-cite>`)
        .join('');
    });

    // Also match superscripts ¹, ², ³, ⁴, ⁵, ⁶, ⁷, ⁸, ⁹
    const superscriptMap: Record<string, number> = {
      '¹': 1, '²': 2, '³': 3, '⁴': 4, '⁵': 5,
      '⁶': 6, '⁷': 7, '⁸': 8, '⁹': 9
    };
    transformed = transformed.replace(/([¹²³⁴⁵⁶⁷⁸⁹])/g, (match, char) => {
      const n = superscriptMap[char];
      if (n && n <= webSources.length) {
        return `<adi-cite data-index="${n}">${n}</adi-cite>`;
      }
      return match;
    });

    return transformed;
  }).join('');
}

const MessageBubble = ({ 
  message, 
  onEdit, 
  onRegenerate, 
  voiceSetting = "Nova", 
  isDarkMode = true, 
  modelType = "standard", 
  userQuery = "", 
  userCreationMode = "",
  userAttachments,
  userMediaItems,
  userPhotoURL = null, 
  threeDGenerationEngine = "auto", 
  allowThreeDFallback = true, 
  language = "Auto Detect",
  accentColor = "blue",
  isLoading = false,
  isLatestMessage = false,
  adiEngine = "adi_ai",
  onApproveConfirmation,
}: MessageBubbleProps) => {
  const isUser = message.role === "user";
  const fullContent = message.content || "";
  const isStreamingTarget =
    !isUser &&
    !message.isError &&
    !fullContent.includes("You Stopped the Response") &&
    !fullContent.includes("An error occurred") &&
    ((Boolean(isLoading && isLatestMessage)) || Boolean(message.isGenerating));
  const [revealedLen, setRevealedLen] = useState<number>(() =>
    isStreamingTarget ? 0 : fullContent.length
  );
  const revealedLenRef = useRef<number>(revealedLen);
  revealedLenRef.current = revealedLen;

  useEffect(() => {
    if (
      isUser ||
      message.isError ||
      fullContent.includes("You Stopped the Response") ||
      fullContent.includes("An error occurred") ||
      (typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches)
    ) {
      setRevealedLen(fullContent.length);
      return;
    }

    if (fullContent.length < revealedLenRef.current) {
      setRevealedLen(isStreamingTarget ? 0 : fullContent.length);
      return;
    }

    if (revealedLenRef.current >= fullContent.length) {
      return;
    }

    if (!isStreamingTarget && !isLatestMessage) {
      setRevealedLen(fullContent.length);
      return;
    }

    let rafId = 0;
    let lastTs = performance.now();

    const stepReveal = (now: number) => {
      const dt = Math.min(48, Math.max(8, now - lastTs));
      lastTs = now;
      const cur = revealedLenRef.current;
      const total = fullContent.length;
      if (cur >= total) return;

      const remaining = total - cur;
      const rateMultiplier = isStreamingTarget ? 1 : 2.6;
      const baseChars = Math.max(2, Math.ceil((remaining * 0.18 * rateMultiplier * dt) / 16));
      let next = Math.min(total, cur + (remaining <= 4 ? remaining : baseChars));

      // Keep UTF-16 surrogate pairs intact (emojis, symbols)
      if (next < total) {
        const code = fullContent.charCodeAt(next - 1);
        if (code >= 0xd800 && code <= 0xdbff) {
          next = Math.min(total, next + 1);
        }
      }

      // Avoid slicing mid-<adi-...> custom tag while streaming
      if (next < total) {
        const lastOpen = fullContent.lastIndexOf("<adi-", next);
        if (lastOpen !== -1) {
          const closeIdx = fullContent.indexOf(">", lastOpen);
          if (closeIdx === -1) {
            next = total;
          } else if (closeIdx >= next) {
            next = Math.min(total, closeIdx + 1);
          }
        }
      }

      revealedLenRef.current = next;
      setRevealedLen(next);
      if (next < total) {
        rafId = requestAnimationFrame(stepReveal);
      }
    };

    rafId = requestAnimationFrame(stepReveal);
    return () => cancelAnimationFrame(rafId);
  }, [fullContent, isUser, message.isError, isStreamingTarget, isLatestMessage]);

  const isCatchingUp =
    !isUser &&
    revealedLen < fullContent.length &&
    !fullContent.includes("You Stopped the Response") &&
    !fullContent.includes("An error occurred");

  const displayText = isUser
    ? fullContent
    : revealedLen >= fullContent.length
      ? fullContent
      : fullContent.slice(0, revealedLen);
  const [isTyping, setIsTyping] = useState(false);
  const typingIdleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Clean user display text: strip any technical bracketed tags (e.g. from legacy chats)
  const userDisplayText = React.useMemo(() => {
    if (!isUser) return displayText;
    return (displayText || "")
      .replace(/^\[Canvas App Creation Request\]:\s*/i, "")
      .replace(/^\[Deep Research & Multi-Step Browsing Request\]:\s*/i, "")
      .replace(/^\[Deep Research & Reasoning Request\]:\s*/i, "")
      .replace(/^\[Music Track Generation\]:\s*/i, "")
      .replace(/^\[Video Generation Request\]:\s*/i, "")
      .replace(/^\[Web Search Active:[^\]]*\]:\s*/i, "")
      .replace(/^\[Deep Think Active:[^\]]*\]:\s*/i, "")
      .trim();
  }, [isUser, displayText]);

  // Logo Animation State Handler Logic
  // State 1: Message Sent / Analyzing State (User sends message, waiting for AI)
  const isAnalyzing = !isUser && (
    (!fullContent || fullContent === "Analysing your video...") &&
    (Boolean(isLoading && isLatestMessage) || Boolean(message.isGenerating))
  );

  // State 2: Responding State (AI starts streaming/generating the response)
  const isGenerating = !isUser && (
    Boolean(fullContent) &&
    fullContent !== "Analysing your video..." &&
    (isTyping || isCatchingUp || ((Boolean(isLoading && isLatestMessage) || Boolean(message.isGenerating)) && !message.isError))
  );

  // State 3: Completion State (AI finishes responding, only spark logo visible)
  const isIdle = !isUser && !isAnalyzing && !isGenerating;
  const hasSentToModel =
    Boolean(message.content) ||
    Boolean(
      message.agentEvents?.some(
        (ev) => ev.type === "MODEL_CALL" || ev.source === "tool"
      )
    );
  const swirlState: AstraMorphingIntelligenceState = message.isError
    ? "error"
    : isIdle
    ? "completed"
    : isGenerating
    ? "generating"
    : isAnalyzing && hasSentToModel
    ? "processing"
    : isAnalyzing
    ? "thinking"
    : "completed";
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [editedText, setEditedText] = useState(() => isUser ? (message.content || "").replace(/^\[(?:Canvas App Creation Request|Deep Research & Multi-Step Browsing Request|Deep Research & Reasoning Request|Music Track Generation|Video Generation Request|Web Search Active:[^\]]*|Deep Think Active:[^\]]*)\]:\s*/i, "").trim() : message.content);
  const reactVoiceId = useId();
  const stableVoiceMsgId = message.id || reactVoiceId;
  const voiceOutputState = useVoiceOutputState();
  const isThisMessageSpeaking = voiceOutputState.activeMessageId === stableVoiceMsgId;
  const isPreparingVoice = isThisMessageSpeaking && voiceOutputState.status === "loading";
  const isSpeaking = isThisMessageSpeaking && (voiceOutputState.status === "playing" || voiceOutputState.status === "paused");
  const [fullscreenImage, setFullscreenImage] = useState<string | null>(null);
  const [fullscreenIsGenerated, setFullscreenIsGenerated] = useState<boolean>(false);
  const [runningHtml, setRunningHtml] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<"like" | "dislike" | null>(null);
  const [showMore, setShowMore] = useState(false);
  const [isCopied, setIsCopied] = useState(false);
  const [showDislikeModal, setShowDislikeModal] = useState(false);
  const [dislikeReason, setDislikeReason] = useState<string | null>(null);
  const [otherReason, setOtherReason] = useState("");
  const [isSubmittingFeedback, setIsSubmittingFeedback] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [showAiMenu, setShowAiMenu] = useState(false);
  const [isSourcesOpen, setIsSourcesOpen] = useState(false);
  const [highlightedSourceIndex, setHighlightedSourceIndex] = useState<number | undefined>(undefined);
  const [showSwitchNotice, setShowSwitchNotice] = useState<boolean>(Boolean(message.switchNotice));
  const textRef = useRef(message.content);

  useEffect(() => {
    if (!message.switchNotice) {
      setShowSwitchNotice(false);
      return;
    }
    setShowSwitchNotice(true);
    if (isGenerating || isAnalyzing) return;
    const timer = setTimeout(() => {
      setShowSwitchNotice(false);
    }, 6500);
    return () => clearTimeout(timer);
  }, [message.switchNotice, isGenerating, isAnalyzing]);

  const combinedArtifacts = React.useMemo(() => {
    return message.artifacts || [];
  }, [message.artifacts]);

  const [activeCanvasModal, setActiveCanvasModal] = useState<{ appName: string; code: string; language?: string } | null>(null);

  const canvasAppInfo = React.useMemo(() => {
    if (!displayText || isUser) return null;
    
    // Strict Canvas requirement: Only activate when Canvas was selected from the Plus icon or tagged
    const isCanvasRequest = Boolean(
      userCreationMode === "canvas" ||
      message.creationMode === "canvas" ||
      userQuery?.includes("[Canvas App Creation Request]")
    );

    if (!isCanvasRequest) {
      return null;
    }

    const isSvgCode = displayText.includes("<svg") && (displayText.includes("</svg>") || isTyping);

    // Extract appName
    const nameMatch = displayText.match(/<adi-canvas(?:\s+app-name="([^"]*)")?/i) ||
                      displayText.match(/```(?:canvas|html|jsx|tsx|css|js|javascript|ts|typescript|py|python|md|markdown|svg):?([^\n]*)/i);
    let appName = nameMatch?.[1]?.trim();

    // Extract code and preserve explicit fence language
    let code = "";
    let detectedFenceLang: string | undefined;
    const adiCanvasMatch = displayText.match(/<adi-canvas(?:\s+app-name="[^"]*")?>([\s\S]*?)(?:<\/adi-canvas>|$)/i);
    if (adiCanvasMatch) {
      code = adiCanvasMatch[1].trim();
      const innerFence = code.match(/```(html|jsx|tsx|css|javascript|js|typescript|ts|python|py|markdown|md|svg|xml)?\s*([\s\S]*?)(?:```|$)/i);
      if (innerFence) {
        if (innerFence[1]) detectedFenceLang = innerFence[1].toLowerCase();
        code = innerFence[2].trim();
      }
    } else {
      const match = displayText.match(/```(html|jsx|tsx|css|javascript|js|typescript|ts|python|py|markdown|md|svg|xml)?\s*([\s\S]*?)(?:```|$)/i);
      if (match) {
        if (match[1]) detectedFenceLang = match[1].toLowerCase();
        code = match[2].trim();
      } else if (displayText.includes("<!DOCTYPE html>")) {
        const docIdx = displayText.indexOf("<!DOCTYPE html>");
        code = displayText.substring(docIdx).trim();
        detectedFenceLang = "html";
      } else if (displayText.includes("<svg")) {
        const svgIdx = displayText.indexOf("<svg");
        code = displayText.substring(svgIdx).trim();
        detectedFenceLang = "svg";
      } else {
        code = displayText.trim();
      }
    }

    // Clean code: remove leading and trailing code fence markers if present
    code = code.replace(/^```(?:html|jsx|tsx|css|javascript|js|typescript|ts|python|py|markdown|md|svg|xml)?\s*/i, '').replace(/```$/i, '').trim();

    if (!appName) {
      if (code.includes("<svg") || isSvgCode) {
        appName = "SVG Vector Graphic";
      } else {
        appName = "Interactive Canvas App";
      }
    }

    return {
      appName,
      code,
      language: detectedFenceLang
    };
  }, [displayText, isUser, userQuery, isTyping]);

  const isDeepResearch = React.useMemo(() => {
    if (isUser) return false;
    return Boolean(
      userCreationMode === "deep-research" ||
      message.creationMode === "deep-research" ||
      userQuery?.includes("[Deep Research") ||
      userQuery?.toLowerCase().includes("deep research") ||
      displayText.includes("<adi-deep-research")
    );
  }, [isUser, userCreationMode, message.creationMode, userQuery, displayText]);

  const deepResearchMeta = React.useMemo(() => {
    if (!displayText) return { topic: "", subqueries: [] as string[] };
    const match = displayText.match(/<adi-deep-research(?:\s+topic="([^"]*)")?(?:\s+subqueries="([^"]*)")?/i);
    const topic = match?.[1] || "";
    const rawSub = match?.[2] || "";
    const subqueries = rawSub ? rawSub.split(';').map(s => s.trim()).filter(Boolean) : [];
    return { topic, subqueries };
  }, [displayText]);

  const [showActions, setShowActions] = useState(false);

  const handleLike = useCallback(() => {
    setFeedback((prev) => {
      const next = prev === 'like' ? null : 'like';
      if (next === 'like') {
        emitInlineStatus({
          id: `feedback-like-${Date.now()}`,
          message: "Feedback Submitted to Adi Studios",
          variant: "success",
          durationMs: 3200,
        });
      }
      return next;
    });
  }, []);

  const handleDislike = useCallback(() => {
    setFeedback((prev) => {
      const next = prev === 'dislike' ? null : 'dislike';
      if (next === 'dislike') {
        setShowDislikeModal(true);
        setDislikeReason(null);
        setOtherReason("");
        setFeedbackError(null);
      }
      return next;
    });
  }, []);

  const submitFeedback = useCallback(async () => {
    const reasonText = (dislikeReason === "Other" ? otherReason.trim() : dislikeReason) || "";
    if (!reasonText || isSubmittingFeedback) return;

    const currentUser = auth.currentUser;
    if (!currentUser) {
      setFeedbackError("Please sign in to send this feedback to Bug Reports.");
      return;
    }

    setIsSubmittingFeedback(true);
    setFeedbackError(null);

    try {
      const bugReportsCol = collection(db, "users", currentUser.uid, "bug_reports");
      let nextReportNumber = 1;
      try {
        const latestSnap = await getDocs(query(bugReportsCol, orderBy("createdTimestamp", "desc"), limit(1)));
        if (!latestSnap.empty) {
          const latestData = latestSnap.docs[0].data();
          const lastNum = typeof latestData?.reportNumber === "number" ? latestData.reportNumber : 0;
          nextReportNumber = lastNum + 1;
        }
      } catch {
        nextReportNumber = 1;
      }

      const now = new Date();
      const cleanedPrompt = (userQuery || "").trim().slice(0, 400);
      const responseExcerpt = (message.content || "").trim().slice(0, 1200);
      const reportLines = [
        `[Disliked AI Response] ${reasonText}`,
        ...(cleanedPrompt ? ["", `User Prompt: ${cleanedPrompt}`] : []),
        ...(responseExcerpt ? ["", `AI Response: ${responseExcerpt}`] : []),
      ];

      await addDoc(bugReportsCol, {
        reportNumber: nextReportNumber,
        userName: currentUser.displayName || "Unknown User",
        userId: currentUser.uid,
        reportText: reportLines.join("\n"),
        screenshot: null,
        date: now.toLocaleDateString(),
        time: now.toLocaleTimeString(),
        appVersion: APP_FULL_VERSION || RELEASE_METADATA.fullVersion,
        releaseId: RELEASE_METADATA.releaseId,
        platform: navigator.platform,
        device: "Web",
        androidVersion: "N/A",
        model: navigator.userAgent,
        browserApp: "Web App",
        language: navigator.language,
        status: "sent",
        createdTimestamp: Date.now(),
        feedbackType: "dislike",
        feedbackReason: reasonText,
        messageId: message.id || null,
      });

      setShowDislikeModal(false);
      setDislikeReason(null);
      setOtherReason("");
      emitInlineStatus({
        id: `feedback-dislike-${Date.now()}`,
        message: "Feedback Submitted to Adi Studios",
        variant: "success",
        durationMs: 3500,
      });
    } catch (err) {
      console.warn("Failed to submit dislike report to bug_reports:", err);
      setFeedbackError("Failed to send report. Please try again.");
    } finally {
      setIsSubmittingFeedback(false);
    }
  }, [dislikeReason, otherReason, isSubmittingFeedback, message.content, message.id, userQuery]);

  const handleDownloadImage = useCallback(async (e: React.MouseEvent | undefined, url: string, applyWatermark: boolean = true) => {
    if (e) {
      e.stopPropagation();
    }
    try {
      let sourceForCanvas = url;
      let tempObjectUrl: string | null = null;

      if (url.startsWith("idb-media:") || url.startsWith("idb-img:")) {
        const { resolveMediaUrl } = await import("../services/mediaStorage");
        const resolved = await resolveMediaUrl(url, { thumbnail: false });
        if (resolved) sourceForCanvas = resolved;
      } else if (!url.startsWith("data:") && !url.startsWith("blob:")) {
        const fetchUrl = url.startsWith("http") && !url.includes("/api/image/proxy")
          ? resolveApiUrl(`/api/image/proxy?url=${encodeURIComponent(url)}`)
          : url;
        const response = await fetch(fetchUrl);
        const blob = await response.blob();
        tempObjectUrl = URL.createObjectURL(blob);
        sourceForCanvas = tempObjectUrl;
      }

      if (applyWatermark) {
        const watermarkedBlob = await compositeSparkWatermark(sourceForCanvas);
        if (watermarkedBlob) {
          const wmUrl = URL.createObjectURL(watermarkedBlob);
          const a = document.createElement("a");
          a.href = wmUrl;
          a.download = `adi-ai-generated-${Date.now()}.png`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          setTimeout(() => {
            URL.revokeObjectURL(wmUrl);
            if (tempObjectUrl) URL.revokeObjectURL(tempObjectUrl);
          }, 2000);
          return;
        }
      }

      const a = document.createElement("a");
      a.href = sourceForCanvas;
      a.download = `adi-ai-generated-${Date.now()}.${url.includes("svg") ? "svg" : "png"}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      if (tempObjectUrl) {
        setTimeout(() => URL.revokeObjectURL(tempObjectUrl), 2000);
      }
    } catch {
      const a = document.createElement("a");
      a.href = url;
      a.target = "_blank";
      a.download = `adi-ai-generated-${Date.now()}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
  }, []);

  const handleDownloadMedia = useCallback(async (e: React.MouseEvent | undefined, url: string, kind: "audio" | "video") => {
    if (e) {
      e.stopPropagation();
    }
    const defaultExt = kind === "video" ? "mp4" : (url.includes("audio/wav") || url.endsWith(".wav") ? "wav" : "mp3");
    const fileName = `adi-ai-${kind}-${Date.now()}.${defaultExt}`;
    try {
      let href = url;
      let tempUrl: string | null = null;
      if (!url.startsWith("data:") && !url.startsWith("blob:")) {
        const res = await fetch(url);
        if (res.ok) {
          const blob = await res.blob();
          tempUrl = URL.createObjectURL(blob);
          href = tempUrl;
        }
      }
      const a = document.createElement("a");
      a.href = href;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      if (tempUrl) {
        setTimeout(() => URL.revokeObjectURL(tempUrl!), 2000);
      }
    } catch {
      const a = document.createElement("a");
      a.href = url;
      a.target = "_blank";
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
  }, []);

  const handleShareImage = useCallback(async (url: string, applyWatermark: boolean = true) => {
    try {
      const fetchUrl = url.startsWith("http") && !url.includes("/api/image/proxy")
        ? resolveApiUrl(`/api/image/proxy?url=${encodeURIComponent(url)}`)
        : url;
      const response = await fetch(fetchUrl);
      let blob = await response.blob();
      if (applyWatermark) {
        const objUrl = URL.createObjectURL(blob);
        const wmBlob = await compositeSparkWatermark(objUrl);
        URL.revokeObjectURL(objUrl);
        if (wmBlob) blob = wmBlob;
      }
      const file = new File([blob], "adi-ai-generated.png", { type: blob.type || "image/png" });
      if (navigator.share) {
        await navigator.share({
          title: "Image from Adi AI",
          files: [file],
        });
      } else {
        await navigator.clipboard?.writeText(url);
      }
    } catch (err) {
      console.error("Error sharing image", err);
      navigator.clipboard?.writeText(url);
    }
  }, []);

  useEffect(() => {
    if (isUser) {
      setIsTyping(false);
      return;
    }

    if (
      message.content.includes("You Stopped the Response") ||
      message.content.includes("An error occurred")
    ) {
      if (typingIdleTimerRef.current) clearTimeout(typingIdleTimerRef.current);
      setIsTyping(false);
      textRef.current = message.content;
      return;
    }

    if (message.content !== textRef.current) {
      textRef.current = message.content;
      setIsTyping((prev) => (prev ? prev : true));
      if (typingIdleTimerRef.current) clearTimeout(typingIdleTimerRef.current);
      typingIdleTimerRef.current = setTimeout(() => {
        setIsTyping(false);
      }, 500);
    }
  }, [message.content, isUser]);

  const isActivelyStreaming =
    isTyping ||
    isCatchingUp ||
    (Boolean(isLoading && isLatestMessage) &&
      !isUser &&
      !message.isError &&
      !message.content.includes("You Stopped the Response"));
  const isActivelyStreamingRef = useRef(isActivelyStreaming);
  isActivelyStreamingRef.current = isActivelyStreaming;

  useEffect(() => {
    return () => {
      if (typingIdleTimerRef.current) clearTimeout(typingIdleTimerRef.current);
    };
  }, []);

  const copyToClipboard = useCallback(() => {
    navigator.clipboard.writeText(message.content);
    setIsCopied(true);
    setTimeout(() => setIsCopied(false), 2000);
  }, [message.content]);

  useEffect(() => {
    return () => {
      if (voicePlayer.getSnapshot().activeMessageId === stableVoiceMsgId) {
        voicePlayer.stop();
      }
    };
  }, [stableVoiceMsgId]);

  const speak = useCallback(() => {
    voicePlayer.play({
      messageId: stableVoiceMsgId,
      text: message.content,
      voiceSetting,
      language,
    });
  }, [stableVoiceMsgId, message.content, voiceSetting, language]);

  const handleShare = useCallback(async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: "Adi AI Answer",
          text: message.content,
        });
        return;
      } catch (err: any) {
        if (err.name === 'AbortError') return;
      }
    }
    copyToClipboard();
  }, [message.content, copyToClipboard]);

  const downloadPDF = useCallback(async () => {
    const statusId = `export-pdf-${Date.now()}`;
    emitInlineStatus({
      id: statusId,
      message: "Creating your PDF File",
      variant: "loading",
      progress: 12,
    });
    try {
      const [{ generateNotesPDF }, { deriveDocumentTitle }] = await Promise.all([
        import("../lib/pdf"),
        import("../lib/documentEngine"),
      ]);
      const docTitle = deriveDocumentTitle(message.content || "", "Adi AI Answer") || "Adi AI Answer";
      await generateNotesPDF(docTitle, message.content || "", undefined, {
        onProgress: (percent) => {
          emitInlineStatus({
            id: statusId,
            message: "Creating your PDF File",
            variant: "loading",
            progress: percent,
          });
        },
      });
      emitInlineStatus({
        id: statusId,
        message: "PDF File Ready",
        variant: "success",
        durationMs: 3000,
      });
    } catch (err) {
      console.error("Direct PDF export failed:", err);
      emitInlineStatus({
        id: statusId,
        message: "Failed to create PDF File",
        variant: "error",
        durationMs: 4200,
      });
    }
  }, [message.content]);

  const downloadDoc = useCallback(async () => {
    const statusId = `export-doc-${Date.now()}`;
    emitInlineStatus({
      id: statusId,
      message: "Creating your Doc File",
      variant: "loading",
      progress: 12,
    });
    try {
      const [{ exportToWordDoc }, { deriveDocumentTitle }] = await Promise.all([
        import("../lib/exportDoc"),
        import("../lib/documentEngine"),
      ]);
      const docTitle = deriveDocumentTitle(message.content || "", "Adi AI Answer") || "Adi AI Answer";
      await exportToWordDoc(docTitle, message.content || "", undefined, {
        onProgress: (percent) => {
          emitInlineStatus({
            id: statusId,
            message: "Creating your Doc File",
            variant: "loading",
            progress: percent,
          });
        },
      });
      emitInlineStatus({
        id: statusId,
        message: "Doc File Ready",
        variant: "success",
        durationMs: 3000,
      });
    } catch (err) {
      console.error("Direct DOCX export failed:", err);
      emitInlineStatus({
        id: statusId,
        message: "Failed to create Doc File",
        variant: "error",
        durationMs: 4200,
      });
    }
  }, [message.content]);

  const downloadMarkdown = useCallback(async () => {
    const statusId = `export-md-${Date.now()}`;
    emitInlineStatus({
      id: statusId,
      message: "Creating your Markdown File",
      variant: "loading",
      progress: 28,
    });
    try {
      const {
        deriveDocumentTitle,
        exportCleanMarkdown,
        sanitizeFileBaseName,
        triggerFileDownload,
      } = await import("../lib/documentEngine");
      const docTitle = deriveDocumentTitle(message.content || "", "Adi AI Answer") || "Adi AI Answer";
      const cleanMd = exportCleanMarkdown(message.content || "", docTitle);
      emitInlineStatus({
        id: statusId,
        message: "Creating your Markdown File",
        variant: "loading",
        progress: 78,
      });
      await new Promise((resolve) => window.setTimeout(resolve, 350));
      const blob = new Blob([cleanMd], { type: "text/markdown;charset=utf-8" });
      triggerFileDownload(blob, `${sanitizeFileBaseName(docTitle)}.md`);
      emitInlineStatus({
        id: statusId,
        message: "Markdown File Ready",
        variant: "success",
        durationMs: 3000,
      });
    } catch (err) {
      console.error("Direct Markdown export failed:", err);
      emitInlineStatus({
        id: statusId,
        message: "Failed to create Markdown File",
        variant: "error",
        durationMs: 4200,
      });
    }
  }, [message.content]);

  const [downloadingCode, setDownloadingCode] = useState<string | null>(null);

  const handleDownloadCode = useCallback(async (code: string, lang: string) => {
    const cleanLang = (lang || 'txt').toLowerCase();
    const ext = cleanLang === 'javascript' || cleanLang === 'js' ? 'js' 
      : cleanLang === 'typescript' || cleanLang === 'ts' ? 'ts' 
      : cleanLang === 'python' || cleanLang === 'py' ? 'py' 
      : cleanLang === 'react' || cleanLang === 'jsx' ? 'jsx' 
      : cleanLang === 'tsx' ? 'tsx' 
      : cleanLang === 'json' ? 'json' 
      : cleanLang === 'html' ? 'html' 
      : cleanLang === 'css' ? 'css' 
      : cleanLang === 'markdown' || cleanLang === 'md' ? 'md'
      : cleanLang === 'sql' ? 'sql'
      : cleanLang === 'cpp' ? 'cpp'
      : cleanLang === 'c' ? 'c'
      : 'txt';
    const fname = `code-${Date.now()}.${ext}`;
    setDownloadingCode(code);
    try {
      const res = await createTextFile(fname, code);
      const a = document.createElement('a');
      a.href = res.url;
      a.download = res.filename;
      a.click();
    } catch (e) {
      console.error('Download code error:', e);
    } finally {
      setTimeout(() => setDownloadingCode(null), 1200);
    }
  }, []);

  const handleCopyCode = useCallback((code: string) => {
    navigator.clipboard.writeText(code);
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(null), 2000);
  }, []);

  const handleShareCode = useCallback(async (code: string) => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: "Code Snippet",
          text: code,
        });
      } catch (err) {
        console.error(err);
      }
    } else {
      handleCopyCode(code);
    }
  }, [handleCopyCode]);

  const renderWithCursor = useCallback(
    (tagType: any, isParagraph: boolean = false) =>
    ({ node, children, ...props }: any) => {
      const newChildren = React.Children.map(children, (child, cIdx) => {
        if (typeof child === "string" && child.includes("⚆_⚆")) {
          const parts = child.split("⚆_⚆");
          return (
            <React.Fragment key={`cursor-chunk-${cIdx}`}>
              {parts[0]}
              <SparkCursor />
              {parts[1]}
            </React.Fragment>
          );
        }
        return child;
      });
      let tagClass = props.className || "";
      if (tagType === "h1") tagClass += " text-3xl font-bold mt-8 mb-4";
      else if (tagType === "h2") tagClass += " text-2xl font-bold mt-6 mb-3";
      else if (tagType === "h3") tagClass += " text-xl font-bold mt-4 mb-2";
      else if (tagType === "h4" || tagType === "h5" || tagType === "h6") tagClass += " text-lg font-bold mt-3 mb-2";
      else if (isParagraph || tagType === "p") tagClass += " mb-4 last:mb-0 leading-[1.7]";
      else if (tagType === "strong") tagClass += " font-bold";
      else if (tagType === "a") tagClass += " text-premium-blue hover:underline";
      else if (tagType === "ul") tagClass += " list-disc ml-6 mb-4 leading-[1.7]";
      else if (tagType === "ol") tagClass += " list-decimal ml-6 mb-4 leading-[1.7]";

      const Tag = tagType;
      if (tagType === "a") {
        return <Tag {...props} target="_blank" rel="noopener noreferrer" className={tagClass.trim()}>{newChildren}</Tag>;
      }
      return <Tag {...props} className={tagClass.trim()}>{newChildren}</Tag>;
    }, []);

  const markdownComponents = React.useMemo(() => {
    return {
      p: renderWithCursor("div", true),
      h1: renderWithCursor("h1"),
      h2: renderWithCursor("h2"),
      h3: renderWithCursor("h3"),
      h4: renderWithCursor("h4"),
      h5: renderWithCursor("h5"),
      h6: renderWithCursor("h6"),
      li: renderWithCursor("li"),
      span: renderWithCursor("span"),
      a: renderWithCursor("a"),
      table: ({ node, children, ...props }: any) => (
        <div className="grid grid-cols-[minmax(0,1fr)] w-full max-w-full min-w-0 my-4">
          <div className="w-full max-w-full min-w-0 overflow-x-auto overflow-y-hidden rounded-xl border border-premium-border/60 custom-scrollbar">
            <table className="w-max min-w-full border-collapse !my-0 text-sm whitespace-normal" {...props}>
              {children}
            </table>
          </div>
        </div>
      ),
      // @ts-ignore - custom components
      "pdf_document": ({ title, children }: any) => {
        const handlePdfDownload = async () => {
          try {
             const html2pdf = (await import('html2pdf.js')).default;
             
             const el = document.getElementById(`pdf-content-${title?.replace(/[^a-zA-Z]/g, '')}`);
             if (el) {
                const opt = {
                   margin:       0.5,
                   filename:     `${title || 'document'}.pdf`,
                   image:        { type: 'jpeg' as const, quality: 0.98 },
                   html2canvas:  { scale: 2 },
                   jsPDF:        { unit: 'in', format: 'letter', orientation: 'portrait' as const }
                };
                html2pdf().set(opt).from(el).save();
             }
          } catch (e) {
             console.error('PDF error', e);
          }
        };

        return (
          <div className="relative w-full max-w-lg my-4 p-5 rounded-[24px] bg-[#f8f9fa] dark:bg-[#1a1a2e] border border-gray-200/60 dark:border-premium-border/50 shadow-sm flex flex-col gap-4">
             <div className="flex items-center justify-between border-b border-gray-200 dark:border-white/10 pb-3">
                 <div className="flex items-center gap-2">
                    <FileText className="w-6 h-6 text-blue-500" />
                    <span className="font-semibold text-gray-800 dark:text-gray-200">{title || "Generated PDF Document"}</span>
                 </div>
                 <button onClick={handlePdfDownload} className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-500 hover:bg-blue-600 text-white rounded-full text-xs font-medium transition-colors">
                    <Download className="w-3.5 h-3.5" /> Download PDF
                 </button>
             </div>
             
             <div id={`pdf-content-${title?.replace(/[^a-zA-Z]/g, '')}`} className="bg-white dark:bg-[#12121e] border border-gray-200 dark:border-white/5 p-4 rounded-xl text-black dark:text-gray-300 max-h-[300px] overflow-y-auto custom-scrollbar markdown-body">
                 {children}
             </div>
          </div>
        );
      },
      "adi-generating-image": (props: any) => <AdiGeneratingImage {...props} />,
      // @ts-ignore - custom components
      "adi-generating-3d": (props: any) => {
        return (
          <div className="flex flex-col items-center justify-center p-8 border border-[var(--border-color)] rounded-xl bg-[var(--bg-sidebar)] my-4">
            <div className="relative">
              <div className="w-12 h-12 rounded-full border-2 border-premium-border border-t-premium-blue animate-spin"></div>
              <div className="absolute inset-0 flex items-center justify-center">
                <Box className="w-5 h-5 text-premium-blue opacity-80" />
              </div>
            </div>
            <p className="mt-4 text-sm font-medium text-premium-text">Generating 3D model...</p>
          </div>
        );
      },
      // @ts-ignore - custom components
      "adi-generating-video": (props: any) => {
        const safeDecodeAttr = (val?: string) => {
          if (!val) return undefined;
          try { return decodeURIComponent(val); } catch { return val; }
        };
        const isError = props['data-error'] === 'true';
        const errorMsg = safeDecodeAttr(props['data-error-msg']);
        const prompt = safeDecodeAttr(props['data-prompt']);
        const provider = safeDecodeAttr(props['data-provider']);
        return <GeneratingVideoCard prompt={prompt} error={isError} errorMsg={errorMsg} provider={provider} />;
      },
      // @ts-ignore - custom components
      "adi-video": (props: any) => {
        const safeDecodeAttr = (val?: string) => {
          if (!val) return undefined;
          try { return decodeURIComponent(val); } catch { return val; }
        };
        const prompt = safeDecodeAttr(props['data-prompt']);
        const provider = safeDecodeAttr(props['data-provider']);
        return <GeneratedVideoCard src={props.src} prompt={prompt} provider={provider} onRegenerate={onRegenerate ? () => onRegenerate(message.id) : undefined} />;
      },
      // @ts-ignore - custom components

      // @ts-ignore
      "adi-device-action": (props: any) => {
        const safeDecodeAttr = (val?: string, fallback = '') => {
          if (!val) return fallback;
          try { return decodeURIComponent(val); } catch { return val; }
        };
        const action = safeDecodeAttr(props['data-action'], '');
        const params = safeDecodeAttr(props['data-params'], '{}');
        return <DeviceActionCard actionString={action} paramsString={params} />;
      },
      // @ts-ignore
      "adi-cite": (props: any) => {
        const rawIndex = props['data-index'] || props.children;
        const idx = parseInt(String(rawIndex), 10);
        const source = message.webSources?.find((s) => s.sourceIndex === idx) || message.webSources?.[idx - 1];
        return (
          <CitationBadge
            index={idx}
            source={source}
            onClick={() => {
              setHighlightedSourceIndex(idx);
              setIsSourcesOpen(true);
            }}
          />
        );
      },
      "adi-generating-music": () => (
        <div className="flex flex-col gap-3 p-4 bg-premium-dark rounded-xl border border-premium-border/50 text-premium-text shadow-sm my-4 w-fit max-w-[320px]">
          <div className="flex items-center gap-3">
            <motion.div
              animate={{ rotate: 360 }}
              transition={{ repeat: Infinity, duration: 1.5, ease: "linear" }}
              className="drop-shadow-[0_0_8px_rgba(59,130,246,0.8)]"
            >
              <svg
                className="w-5 h-5 text-premium-blue fill-current"
                viewBox="0 0 24 24"
                xmlns="http://www.w3.org/2000/svg"
              >
                <path d="M12 0C12 6.627 17.373 12 24 12C17.373 12 12 17.373 12 24C12 17.373 6.627 12 0 12C6.627 12 12 6.627 12 0Z" />
              </svg>
            </motion.div>
            <span className="text-sm font-medium animate-pulse">Composing music...</span>
          </div>
        </div>
      ),
      "adi-generated-image": ({src}: any) => (
        <GeneratedImageCard originalImageForEdit={message.originalImageForEdit} 
            src={src} 
            onClick={() => {
              setFullscreenIsGenerated(true);
              setFullscreenImage(src);
            }} 
            onRegenerate={onRegenerate ? () => onRegenerate(message.id) : undefined}
            renderActions={() => (
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-1 w-full mt-1 border-t border-premium-border/60 pt-2 text-premium-text-dim relative">
                  <ActionButton icon={<Download className="w-4 h-4"/>} title="Download" onClick={(e) => handleDownloadImage(e, src)} />
                  <ActionButton icon={<ThumbsUp className={`w-4 h-4 ${feedback === 'like' ? 'fill-current text-white' : ''}`}/>} title="Like" onClick={handleLike} />
                  <ActionButton icon={<ThumbsDown className={`w-4 h-4 ${feedback === 'dislike' ? 'fill-current text-white' : ''}`}/>} title="Unlike" onClick={handleDislike} />
                  {onRegenerate && <ActionButton icon={<RefreshCw className="w-4 h-4"/>} title="Redo" onClick={(e) => { e.preventDefault(); e.stopPropagation(); onRegenerate(message.id); }} />}
                  
                  <div className="relative ml-auto">
                    <ActionButton icon={<MoreVertical className="w-4 h-4" />} title="More options" onClick={() => setShowMore(!showMore)} />
                    <AnimatePresence>
                      {showMore && (
                        <>
                          <div className="fixed inset-0 z-40" onClick={() => setShowMore(false)} />
                          <motion.div initial={{ opacity: 0, y: 10, scale: 0.95 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 10, scale: 0.95 }} className="absolute bottom-full right-0 mb-2 w-44 bg-premium-surface border border-premium-border rounded-xl shadow-xl overflow-hidden z-50 p-1">
                            <button onClick={() => { handleShare(); setShowMore(false); }} className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-premium-text hover:bg-premium-border/30 rounded-lg transition-colors text-left">
                              <Share2 className="w-3.5 h-3.5 text-premium-blue" /> Share
                            </button>
                            <button onClick={() => { downloadPDF(); setShowMore(false); }} className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-premium-text hover:bg-premium-border/30 rounded-lg transition-colors text-left">
                              <Download className="w-3.5 h-3.5 text-emerald-400" /> Export PDF
                            </button>
                            <button onClick={() => { downloadDoc(); setShowMore(false); }} className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-premium-text hover:bg-premium-border/30 rounded-lg transition-colors text-left">
                              <FileText className="w-3.5 h-3.5 text-blue-400" /> Export Word (.docx)
                            </button>
                            <button onClick={() => { downloadMarkdown(); setShowMore(false); }} className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-premium-text hover:bg-premium-border/30 rounded-lg transition-colors text-left">
                              <FileText className="w-3.5 h-3.5 text-purple-400" /> Export Markdown (.md)
                            </button>
                          </motion.div>
                        </>
                      )}
                    </AnimatePresence>
                  </div>
                </div>
              </div>
            )}
        />
      ),
      img: ({node, ...props}: any) => <motion.img initial={{opacity: 0, scale: 0.95}} animate={{opacity: 1, scale: 1}} transition={{duration: 0.4}} className="rounded-xl shadow-lg shadow-black/20 border border-premium-border/50 max-w-[min(100%,300px)] mt-4 mb-2 object-contain w-full h-auto cursor-pointer hover:opacity-90 transition-opacity" onClick={() => { if (props.src) { setFullscreenIsGenerated(!isUser); setFullscreenImage(props.src); } }} {...props} />,
      pre: ({ node, children, ...props }: any) => (
        <>{children}</>
      ),
      code: ({
        node,
        inline,
        className,
        children,
        ...props
      }: any) => {
        const match = /language-([\w-]+)/.exec(className || "");
        const rawString = String(children);
        const hasCursor = rawString.includes("⚆_⚆");
        const displayString = rawString.replace("⚆_⚆", "");
        const isInlineCode = inline || (!match && !className && !displayString.includes('\n'));

        if (isInlineCode) {
          return (
            <code
              className="bg-premium-surface text-premium-blue border border-premium-border px-1.5 py-0.5 rounded-md text-[13px] font-mono font-medium"
              {...props}
            >
              {displayString}
              {hasCursor && <SparkCursor />}
            </code>
          );
        }

        // When Canvas mode is active, never render code box in chat!
        if (canvasAppInfo) {
          return null;
        }

        const language = match ? match[1] : "text";
        const codeString = displayString.replace(/\n$/, "");

        if (language === "3d-scene") {
          let sceneData: any;
          try {
            sceneData = JSON.parse(codeString);
          } catch (e) {
            return (
              <div className="my-6 rounded-xl overflow-hidden shadow-lg border border-premium-border/50">
                <div className="w-full h-[400px] bg-[#090d16] flex flex-col items-center justify-center">
                  <div className="w-10 h-10 border-4 border-cyan-400 border-t-transparent rounded-full animate-spin mb-4" />
                  <p className="text-cyan-200 font-medium">Preparing your 3D model...</p>
                  <p className="text-gray-500 text-sm mt-2">Parsing 3D specification</p>
                </div>
              </div>
            );
          }
          const resolved3DPrompt =
            (typeof sceneData?.prompt === "string" && sceneData.prompt.trim()) ||
            (typeof sceneData?.description === "string" && sceneData.description.trim()) ||
            userQuery;
          return (
            <div 
              className="my-6 rounded-xl overflow-hidden shadow-lg border border-premium-border/50"
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <div className="bg-premium-surface px-4 py-2 flex justify-between items-center text-xs text-premium-text-dim border-b border-premium-border/50">
                <span>Adi Astra 3D Ultra Viewer</span>
              </div>
              <React.Suspense
                fallback={
                  <div className="h-[360px] flex items-center justify-center bg-black/5 dark:bg-white/5 text-xs text-premium-text-dim gap-2">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Loading 3D viewer...</span>
                  </div>
                }
              >
                <ThreeDViewer scene={sceneData} prompt={resolved3DPrompt} modelType={modelType} engine={threeDGenerationEngine} allowFallback={allowThreeDFallback} />
              </React.Suspense>
            </div>
          );
        }

        if (language === "document") {
          return (
            <div className="my-6 rounded-sm bg-[#fcfaf7] shadow-[0_4px_12px_rgba(0,0,0,0.1)] border border-gray-200/60 w-full text-gray-800 flex flex-col font-serif relative overflow-hidden">
              {/* Paper top edge noise/texture effect */}
              <div className="absolute top-0 left-0 w-full h-1.5 bg-gradient-to-b from-gray-200/40 to-transparent"></div>
              
              <div className="flex items-center justify-end px-4 py-2 bg-gray-50/80 border-b border-gray-200/60 transition-colors font-sans relative z-10">
                <div className="flex items-center gap-4">
                  <button
                    onClick={() => handleShareCode(codeString)}
                    className="flex items-center gap-1.5 text-xs font-medium text-gray-500 hover:text-gray-800 transition-colors"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>Share</span>
                  </button>
                  <button
                    onClick={() => handleCopyCode(codeString)}
                    className="flex items-center gap-1.5 text-xs font-medium text-gray-500 hover:text-gray-800 transition-colors w-[70px] justify-start"
                  >
                    {copiedCode === codeString ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-green-600" />
                        <span className="text-green-600">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
              
              <div id={`pdf-content-${message.id}`} className="p-8 sm:p-10 pb-12 text-[15.5px] leading-relaxed whitespace-pre-wrap">
                <ReactMarkdown 
                  urlTransform={(value) => value}
                  remarkPlugins={[remarkGfm, remarkMath]}
                  rehypePlugins={[rehypeRaw, rehypeKatex]}
                  components={{
                    p: ({children}) => <div className="text-gray-800 mb-4 last:mb-0 leading-[1.7]">{React.Children.map(children, (child, cIdx) => {
                      if (typeof child === "string" && child.includes("⚆_⚆")) {
                        const parts = child.split("⚆_⚆");
                        return <React.Fragment key={`cb-p-${cIdx}`}>{parts[0]}<SparkCursor />{parts[1]}</React.Fragment>;
                      }
                      return child;
                    })}</div>,
                    h1: ({children}) => <h1 className="text-gray-900 font-bold text-2xl mb-4 mt-6">{React.Children.map(children, (child, cIdx) => {
                      if (typeof child === "string" && child.includes("⚆_⚆")) {
                        const parts = child.split("⚆_⚆");
                        return <React.Fragment key={`cb-h1-${cIdx}`}>{parts[0]}<SparkCursor />{parts[1]}</React.Fragment>;
                      }
                      return child;
                    })}</h1>,
                    h2: ({children}) => <h2 className="text-gray-900 font-bold text-xl mb-3 mt-5">{React.Children.map(children, (child, cIdx) => {
                      if (typeof child === "string" && child.includes("⚆_⚆")) {
                        const parts = child.split("⚆_⚆");
                        return <React.Fragment key={`cb-h2-${cIdx}`}>{parts[0]}<SparkCursor />{parts[1]}</React.Fragment>;
                      }
                      return child;
                    })}</h2>,
                    h3: ({children}) => <h3 className="text-gray-900 font-bold text-lg mb-2 mt-4">{React.Children.map(children, (child, cIdx) => {
                      if (typeof child === "string" && child.includes("⚆_⚆")) {
                        const parts = child.split("⚆_⚆");
                        return <React.Fragment key={`cb-h3-${cIdx}`}>{parts[0]}<SparkCursor />{parts[1]}</React.Fragment>;
                      }
                      return child;
                    })}</h3>,
                    li: ({children}) => <li className="text-gray-800 list-disc ml-6 mb-1">{React.Children.map(children, (child, cIdx) => {
                      if (typeof child === "string" && child.includes("⚆_⚆")) {
                        const parts = child.split("⚆_⚆");
                        return <React.Fragment key={`cb-li-${cIdx}`}>{parts[0]}<SparkCursor />{parts[1]}</React.Fragment>;
                      }
                      return child;
                    })}</li>,
                    ul: ({children}) => <ul className="mb-4">{children}</ul>,
                    ol: ({children}) => <ol className="mb-4 list-decimal ml-6">{children}</ol>,
                    strong: ({children}) => <strong className="font-bold text-gray-900">{React.Children.map(children, (child, cIdx) => {
                      if (typeof child === "string" && child.includes("⚆_⚆")) {
                        const parts = child.split("⚆_⚆");
                        return <React.Fragment key={`cb-strong-${cIdx}`}>{parts[0]}<SparkCursor />{parts[1]}</React.Fragment>;
                      }
                      return child;
                    })}</strong>,
                    em: ({children}) => <em className="italic text-gray-700">{React.Children.map(children, (child, cIdx) => {
                      if (typeof child === "string" && child.includes("⚆_⚆")) {
                        const parts = child.split("⚆_⚆");
                        return <React.Fragment key={`cb-em-${cIdx}`}>{parts[0]}<SparkCursor />{parts[1]}</React.Fragment>;
                      }
                      return child;
                    })}</em>,
                    a: ({children, href}) => <a href={href} target="_blank" rel="noopener noreferrer" className="text-blue-500 hover:text-blue-600 hover:underline">{children}</a>
                  }}
                >
                  {sanitizeMath(codeString)}
                </ReactMarkdown>
              </div>
            </div>
          );
        }

        const isSvgCode = (
          language === 'svg' ||
          (language !== 'html' &&
           !codeString.includes('<!DOCTYPE html') &&
           !codeString.includes('<html') &&
           !codeString.includes('<body') &&
           codeString.trim().startsWith('<svg') &&
           codeString.includes('</svg>'))
        );

        if (isSvgCode) {
          return (
            <SvgPreviewBlock
              codeString={codeString}
              language={language || "svg"}
              isDarkMode={isDarkMode}
              copiedCode={copiedCode}
              onCopy={handleCopyCode}
              onDownload={handleDownloadCode}
              downloadingCode={downloadingCode}
              onOpenCanvasModal={(appName, code) => setActiveCanvasModal({ appName, code })}
              messageId={message.id}
            />
          );
        }

        return (
          <div className="my-4 rounded-xl overflow-hidden border border-premium-border bg-premium-dark shadow-md w-full max-w-full min-w-0">
            <div className="flex items-center justify-between px-4 py-2 bg-premium-surface border-b border-premium-border gap-2 flex-wrap">
              <span className="text-xs font-mono text-premium-text-dim capitalize">
                {language}
              </span>
              <div className="flex items-center gap-3">
                {['html', 'jsx', 'tsx', 'css', 'js', 'javascript', 'ts', 'typescript', 'py', 'python', 'md', 'markdown'].includes((language || '').toLowerCase()) ? (
                  <button
                    onClick={() => setActiveCanvasModal({
                      appName: `Canvas ${(language || 'html').toUpperCase()}`,
                      code: codeString,
                      language: (language || 'html').toLowerCase()
                    })}
                    className="flex items-center gap-1.5 text-xs text-blue-400 hover:text-blue-300 font-semibold transition-colors bg-blue-500/10 hover:bg-blue-500/20 px-2.5 py-1 rounded-lg"
                    title="Run & Preview in Canvas"
                  >
                    <Eye className="w-3.5 h-3.5 text-blue-400" />
                    <span>Preview</span>
                  </button>
                ) : (
                  <button
                    onClick={() => handleShareCode(codeString)}
                    className="flex items-center gap-1 text-xs text-premium-text-dim hover:text-premium-text transition-colors"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>Share</span>
                  </button>
                )}
                <button
                  onClick={() => handleCopyCode(codeString)}
                  className="flex items-center gap-1 text-xs text-premium-text-dim hover:text-premium-text transition-colors w-[70px] justify-start"
                >
                  {copiedCode === codeString ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-green-400" />
                      <span className="text-green-400">
                        Copied
                      </span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
                <button
                  onClick={() => handleDownloadCode(codeString, language)}
                  disabled={downloadingCode === codeString}
                  className="flex items-center gap-1 text-xs text-premium-text-dim hover:text-premium-text transition-colors disabled:opacity-60"
                  title="Download Code File"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{downloadingCode === codeString ? "Working..." : "Download"}</span>
                </button>
              </div>
            </div>
            <div className="text-[13.5px] font-mono leading-relaxed overflow-x-auto custom-scrollbar w-full max-w-full min-w-0">
              {isActivelyStreamingRef.current ? (
                <pre
                  style={{
                    margin: 0,
                    padding: '1rem',
                    background: isDarkMode ? '#0d0d1f' : '#f8fafc',
                    color: isDarkMode ? '#e2e8f0' : '#0f172a',
                    borderRadius: '0 0 12px 12px',
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    fontFamily: 'var(--font-mono)',
                  }}
                >
                  <code>{codeString}</code>
                  {hasCursor && <SparkCursor />}
                </pre>
              ) : (
                <SyntaxHighlighter
                  language={language}
                  style={{
                    ...(isDarkMode ? vscDarkPlus : vs),
                    'code[class*="language-"]': {
                        ...(isDarkMode ? vscDarkPlus : vs)['code[class*="language-"]'],
                        color: isDarkMode ? 'white' : 'black',
                    },
                    'pre[class*="language-"]': {
                        ...(isDarkMode ? vscDarkPlus : vs)['pre[class*="language-"]'],
                        color: isDarkMode ? 'white' : 'black',
                    },
                    keyword: { color: "blue" },
                    string: { color: "red" },
                    function: { color: "blue" },
                    property: { color: "blue" },
                    number: { color: "red" },
                    operator: { color: isDarkMode ? 'white' : 'black' },
                    punctuation: { color: isDarkMode ? 'white' : 'black' },
                    boolean: { color: "red" }
                  }}
                  PreTag="div"
                  showLineNumbers={true}
                  wrapLines={true}
                  lineNumberStyle={{ minWidth: '2.5em', paddingRight: '1em', color: '#64748b', textAlign: 'right', userSelect: 'none' }}
                  customStyle={{ margin: 0, padding: '1rem', background: isDarkMode ? '#0d0d1f' : '#f8fafc', border: 'none', borderRadius: '0 0 12px 12px' }}
                  renderer={({ rows, stylesheet, useInlineStyles }: any) => {
                    return (
                      <>
                        {rows.map((row: any, i: number) => {
                          const isLastRow = i === rows.length - 1;
                          return (
                            <div key={`code-row-${message.id}-${i}`} style={{ display: 'flex' }}>
                              {createElement({
                                node: row,
                                stylesheet,
                                useInlineStyles,
                                key: `line-${message.id}-${i}`
                              })}
                              {isLastRow && hasCursor && <SparkCursor />}
                            </div>
                          );
                        })}
                      </>
                    );
                  }}
                  {...props}
                >
                  {codeString}
                </SyntaxHighlighter>
              )}
            </div>
          </div>
        );
      },
    };
  }, [copiedCode, downloadingCode, isDarkMode, message.id, Boolean(canvasAppInfo), onRegenerate]);

  const preparedMarkdownText = React.useMemo(() => {
    if (isUser || !displayText) return "";
    const imageMatch = displayText.match(/(<adi-generating-image[\s\S]*?(?:<\/adi-generating-image>|\/?>))/i);
    const threeDMatch = displayText.match(/(<adi-generating-3d[\s\S]*?(?:<\/adi-generating-3d>|\/?>))/i);
    const hasImagesGenerated = Boolean(message.generatedImages && message.generatedImages.length > 0);
    const hasImage = !hasImagesGenerated && !!imageMatch;
    const has3D = !!threeDMatch;
    let cleanText = displayText.replace(/(<adi-generating-image[\s\S]*?(?:<\/adi-generating-image>|\/?>)[\s\n]*)+/gi, '');
    cleanText = cleanText.replace(/(<adi-generating-3d[\s\S]*?(?:<\/adi-generating-3d>|\/?>)[\s\n]*)+/gi, '');
    cleanText = cleanText.replace(/<adi-deep-research[\s\S]*?(?:<\/adi-deep-research>|\/?>)/gi, '');
    cleanText = cleanText.replace(/<adi-memory[\s\S]*?(?:<\/adi-memory>|\/?>)/gi, '');
    cleanText = cleanText.replace(/```(?:file-manifest|json:manifest)[\s\S]*?```/gi, '');
    if (canvasAppInfo) {
      cleanText = cleanText.replace(/<adi-canvas[\s\S]*?(?:<\/adi-canvas>|$)/gi, '');
      cleanText = cleanText.replace(/```canvas:?[\s\S]*?(?:```|$)/gi, '');
      cleanText = cleanText.replace(/```(?:html|jsx|tsx|xml|javascript|js|svg)?\s*[\s\S]*?(?:```|$)/gi, '');
      if (cleanText.includes("<!DOCTYPE html>")) {
        const docIdx = cleanText.indexOf("<!DOCTYPE html>");
        cleanText = cleanText.substring(0, docIdx).trim();
      }
      if (cleanText.includes("<svg")) {
        const svgIdx = cleanText.indexOf("<svg");
        cleanText = cleanText.substring(0, svgIdx).trim();
      }
    } else {
      cleanText = cleanText.replace(/<\/?adi-canvas(?:\s+app-name="[^"]*")?>/gi, '');
    }
    cleanText = sanitizeMath(cleanText);
    cleanText = injectCitationsIntoMarkdown(cleanText, message.webSources);
    if (hasImage && imageMatch) cleanText += `\n\n${imageMatch[1]}\n\n`;
    if (has3D && threeDMatch) cleanText += `\n\n${threeDMatch[1]}\n\n`;
    return cleanText + ((isTyping || isCatchingUp) && displayText ? " ⚆_⚆" : "");
  }, [isUser, displayText, message.generatedImages, message.webSources, Boolean(canvasAppInfo), isTyping, isCatchingUp]);

  return (
    <>
      {activeCanvasModal && (
        <CanvasFullScreenModal
          isOpen={true}
          onClose={() => setActiveCanvasModal(null)}
          appName={activeCanvasModal.appName}
          code={activeCanvasModal.code}
          language={activeCanvasModal.language}
          isDarkMode={Boolean(isDarkMode)}
        />
      )}
      {runningHtml !== null && (
        <CanvasFullScreenModal
          isOpen={true}
          onClose={() => setRunningHtml(null)}
          appName={runningHtml.includes("<svg") ? "SVG Vector Graphic" : "HTML Live Preview"}
          code={runningHtml}
          isDarkMode={Boolean(isDarkMode)}
        />
      )}
    <motion.div
      initial={isLatestMessage ? { opacity: 0, y: 12 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={{
        duration: 0.22,
        ease: [0.16, 1, 0.3, 1]
      }}
      className={`flex w-full min-w-0 max-w-full mb-8 ${isUser ? "justify-end" : "justify-start"}`}
    >
      <div
        className={`flex min-w-0 max-w-full ${isUser ? "w-full max-w-[90%] lg:max-w-[80%] flex-row-reverse gap-3 sm:gap-4" : "w-full flex-col gap-1"}`}
      >
        {/* Avatar / Header */}
        {isUser ? (
          <div
            className="w-9 h-9 flex-shrink-0 flex items-center justify-center relative rounded-lg bg-premium-surface border border-premium-border"
          >
            {userPhotoURL ? (
              <img src={userPhotoURL} alt="User" className="w-full h-full object-cover rounded-lg" />
            ) : (
              <User className="w-5 h-5 text-premium-text-dim" />
            )}
          </div>
        ) : (
          <div className="flex items-center gap-3 w-full mb-1">
            <div className="w-9 h-9 md:w-10 md:h-10 flex-shrink-0 flex items-center justify-center relative select-none">
              <AstraMorphingIntelligence
                state={swirlState}
                isDarkMode={Boolean(isDarkMode)}
                className="w-full h-full"
              />
            </div>

            {isAnalyzing && hasSentToModel && (
              <div className="flex items-center min-w-0">
                <TypingStatus
                  modelType={modelType}
                  query={userQuery}
                  userCreationMode={userCreationMode}
                  userAttachments={userAttachments}
                  userMediaItems={userMediaItems}
                  agentEvents={message.agentEvents}
                  isDarkMode={Boolean(isDarkMode)}
                />
              </div>
            )}
            
            {message.content && !isTyping && !isCatchingUp && !isAnalyzing && (
              <div className="flex-1 flex items-center justify-between min-w-0">
                <div className="text-[13px] font-semibold text-premium-blue truncate flex items-center gap-1.5">
                  <span>
                    {(() => {
                      const rm = message.responseMode;
                      if (rm === 'Astra Live' || rm === 'Live') return 'Astra Live';
                      if (rm === 'Astra Deep' || rm === 'Astra Live Deep' || rm === 'Live Deep') return 'Astra Deep';
                      if (rm === 'Astra Lite' || rm === 'Adi Lite' || rm === 'Lite') return 'Astra Lite';
                      if (rm === 'Astra Flux' || rm === 'Adi Flux' || rm === 'Flux') return 'Astra Flux';
                      if (rm === 'Astra Pro' || rm === 'Adi Pro' || rm === 'Pro') return 'Astra Pro';
                      if (rm === 'Adi Codex Pro') return 'Adi Codex Pro';
                      if (rm === 'Fastest Answer') return 'Astra Lite';

                      const pubId = (message.responseModelPublicId || '').toLowerCase();
                      if (pubId.includes('live-deep') || pubId.includes('live-extended')) return 'Astra Deep';
                      if (pubId.includes('-live') || pubId === 'adi-astra-live') return 'Astra Live';
                      if (pubId.includes('-lite')) return 'Astra Lite';
                      if (pubId.includes('-flux')) return 'Astra Flux';
                      if (pubId.includes('-pro')) return 'Astra Pro';
                      if (pubId.includes('-codex')) return 'Adi Codex Pro';

                      const m = message.actualModelUsed?.toLowerCase() || '';
                      if (m.includes('live-extended') || m.includes('live-deep')) return 'Astra Deep';
                      if (m.includes('live')) return 'Astra Live';
                      if (m.includes('codex')) return 'Adi Codex Pro';
                      if (m.includes('pro-preview') || m.includes('deep') || m === 'pro' || m.includes('pro deep') || m.includes('r1')) {
                        return 'Astra Pro';
                      }
                      if (m === 'lite' || m === 'flash' || m.includes('lite') || m.includes('mini')) {
                        return 'Astra Lite';
                      }
                      if (m === 'standard' || m === 'plus' || m === 'flux' || m.includes('flux') || m.includes('gemini-4') || m.includes('3.8-flash') || m.includes('3.7') || m.includes('3.6-flash') || m.includes('gpt-4o') || m.includes('haiku')) {
                        return 'Astra Flux';
                      }
                      if (m.includes('puter')) return `Puter (${message.actualModelUsed})`;
                      const req = (message.modelRequested || modelType || '').toLowerCase();
                      if (req === 'lite' || req === 'flash') return 'Astra Lite';
                      if (req === 'pro') return 'Astra Pro';
                      if (req === 'standard' || req === 'plus' || req === 'flux') return 'Astra Flux';
                      return adiEngine === 'adi_ai' ? 'Astra Flux' : 'Auto';
                    })()}
                  </span>
                </div>
                
                <div className="flex items-center gap-2 flex-shrink-0 relative">
                  {(message.actualThinkingUsed === 'deep' || message.actualModelUsed?.toLowerCase().includes('codex')) && (
                     <div className="text-[10px] font-medium text-premium-text-dim uppercase tracking-wider bg-premium-surface border border-premium-border px-2 py-0.5 rounded-full flex items-center gap-1">
                       <Brain className="w-3 h-3 text-premium-blue" />
                       <span>Deep Thinking</span>
                     </div>
                  )}
                  <button onClick={() => setShowAiMenu(!showAiMenu)} className="p-1 rounded-md text-premium-text-dim hover:text-premium-text hover:bg-premium-surface transition-colors">
                     <MoreVertical className="w-4 h-4" />
                  </button>
                  
                  {showAiMenu && (
                     <>
                       <div className="fixed inset-0 z-40" onClick={() => setShowAiMenu(false)} />
                       <div className="absolute right-0 top-full mt-1 w-56 bg-[var(--bg-surface)] backdrop-blur-md border border-[var(--border-color)] rounded-xl p-1 shadow-xl z-50">
                         <button onClick={() => { setShowAiMenu(false); if (onRegenerate) onRegenerate(message.id); }} className="w-full text-left px-3 py-2 text-sm rounded-lg hover:bg-[var(--bg-sidebar)] text-[var(--text-dim)] hover:text-premium-text transition-colors">
                           Retry
                         </button>
                         <button onClick={() => { setShowAiMenu(false); copyToClipboard(); }} className="w-full text-left px-3 py-2 text-sm rounded-lg hover:bg-[var(--bg-sidebar)] text-[var(--text-dim)] hover:text-premium-text transition-colors">
                           Copy
                         </button>
                         
                         <div className="my-1 border-t border-[var(--border-color)]"></div>
                         <div className="px-3 py-1 text-[10px] uppercase font-bold text-premium-text-dim tracking-wider">Retry with Mode</div>
                         
                         {adiEngine === 'adi_ai' ? (
                           <>
                             <button onClick={() => { setShowAiMenu(false); if (onRegenerate) onRegenerate(message.id, 'lite'); }} className="w-full text-left px-3 py-2 text-sm rounded-lg hover:bg-[var(--bg-sidebar)] text-[var(--text-dim)] hover:text-premium-text transition-colors">
                               Astra Lite (Very fast)
                             </button>
                             <button onClick={() => { setShowAiMenu(false); if (onRegenerate) onRegenerate(message.id, 'flux'); }} className="w-full text-left px-3 py-2 text-sm rounded-lg hover:bg-[var(--bg-sidebar)] text-[var(--text-dim)] hover:text-premium-text transition-colors">
                               Astra Flux (Balanced)
                             </button>
                             <button onClick={() => { setShowAiMenu(false); if (onRegenerate) onRegenerate(message.id, 'pro'); }} className="w-full text-left px-3 py-2 text-sm rounded-lg hover:bg-[var(--bg-sidebar)] text-[var(--text-dim)] hover:text-premium-text transition-colors">
                               Astra Pro (Deep reasoning)
                             </button>
                             <button onClick={() => { setShowAiMenu(false); if (onRegenerate) onRegenerate(message.id, 'pro-deep'); }} className="w-full text-left px-3 py-2 text-sm rounded-lg hover:bg-[var(--bg-sidebar)] text-[var(--text-dim)] hover:text-premium-text transition-colors text-premium-blue font-medium">
                               Astra Pro (Deep Thinking)
                             </button>
                           </>
                         ) : (
                           <>
                             <button onClick={() => { setShowAiMenu(false); if (onRegenerate) onRegenerate(message.id, 'flash'); }} className="w-full text-left px-3 py-2 text-sm rounded-lg hover:bg-[var(--bg-sidebar)] text-[var(--text-dim)] hover:text-premium-text transition-colors">
                               Astra Lite (Very fast)
                             </button>
                             <button onClick={() => { setShowAiMenu(false); if (onRegenerate) onRegenerate(message.id, 'standard'); }} className="w-full text-left px-3 py-2 text-sm rounded-lg hover:bg-[var(--bg-sidebar)] text-[var(--text-dim)] hover:text-premium-text transition-colors">
                               Astra Flux (Balanced)
                             </button>
                             <button onClick={() => { setShowAiMenu(false); if (onRegenerate) onRegenerate(message.id, 'pro'); }} className="w-full text-left px-3 py-2 text-sm rounded-lg hover:bg-[var(--bg-sidebar)] text-[var(--text-dim)] hover:text-premium-text transition-colors">
                               Astra Pro (Deep reasoning)
                             </button>
                             <button onClick={() => { setShowAiMenu(false); if (onRegenerate) onRegenerate(message.id, 'pro-deep'); }} className="w-full text-left px-3 py-2 text-sm rounded-lg hover:bg-[var(--bg-sidebar)] text-[var(--text-dim)] hover:text-premium-text transition-colors text-premium-blue font-medium">
                               Astra Pro (Deep Thinking)
                             </button>
                           </>
                         )}
                       </div>
                     </>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Content Area */}
        <div
          className={`flex flex-col gap-2 min-w-0 w-full`}
        >
          <div
            className={`text-[15px] leading-relaxed w-full min-w-0 max-w-full ${
              isUser
                ? "whitespace-pre-wrap bg-premium-surface border border-premium-border text-premium-text p-4 rounded-3xl rounded-tr-sm shadow-sm"
                : "whitespace-normal bg-transparent border-none text-premium-text py-0"
            }`}
          >
            {message.attachments && message.attachments.length > 0 && (
              <div className="flex gap-2 mb-4 flex-wrap">
                {message.attachments.filter(att => !att.includes("PHN2ZyB4bX")).map((att, idx) => {
                  const matchedMeta = message.mediaItems?.find(m => m.downloadURL === att || (m.mediaId && att.includes(m.mediaId)));
                  const mime = (matchedMeta?.mimeType || "").toLowerCase();
                  const isImage = matchedMeta?.type === "image" || mime.startsWith("image/") || att.startsWith("idb-img:") || att.startsWith("data:image/") || /\.(png|jpg|jpeg|webp|gif|svg)($|\?)/i.test(att);
                  const isVideo = matchedMeta?.type === "video" || mime.startsWith("video/") || att.startsWith("data:video/") || /\.(mp4|webm|mov|m4v)($|\?)/i.test(att);
                  const isAudio = matchedMeta?.type === "audio" || mime.startsWith("audio/") || att.startsWith("data:audio/") || /\.(mp3|wav|ogg|m4a)($|\?)/i.test(att);
                  const fileName = matchedMeta?.fileName || (att.split("/").pop()?.split("?")[0] || "Attachment");

                  return (
                    <ResolvedAttachmentItem
                      key={`att-${message.id}-${idx}`}
                      att={att}
                      isImage={isImage}
                      isVideo={isVideo}
                      isAudio={isAudio}
                      fileName={fileName}
                      onImageClick={(rawUrl) => {
                        setFullscreenIsGenerated(false);
                        setFullscreenImage(rawUrl);
                      }}
                    />
                  );
                })}
              </div>
            )}

            <div className="markdown-body text-premium-text w-full min-w-0 max-w-full relative flex flex-col group/msg">
              {isUser ? (
                isEditing ? (
                  <div className="flex flex-col gap-3 w-full">
                    <textarea
                      className="w-full bg-premium-surface border border-premium-border rounded-lg p-3 text-[14px] text-premium-text focus:outline-none focus:border-premium-blue resize-none min-h-[100px]"
                      value={editedText}
                      onChange={(e) => setEditedText(e.target.value)}
                    />
                    <div className="flex justify-end gap-2 mt-2">
                      <button
                        onClick={() => {
                          setIsEditing(false);
                          setEditedText(message.content);
                        }}
                        className="px-4 py-1.5 rounded-full text-xs font-semibold bg-premium-sidebar text-premium-text-dim hover:bg-premium-border hover:text-premium-text transition-colors"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={() => {
                          setIsEditing(false);
                          if (onEdit) onEdit(message.id, editedText);
                        }}
                        className="px-4 py-1.5 rounded-full text-xs font-semibold bg-premium-blue text-white hover:opacity-80 transition-colors"
                      >
                        Save & Submit
                      </button>
                    </div>
                  </div>
                ) : (
                  <div 
                    className="relative cursor-text hover:bg-premium-border/10 p-2 rounded-lg -m-2 transition-colors"
                    onClick={() => setShowActions(!showActions)}
                    title="Click for options"
                  >
                    <div className="whitespace-pre-wrap leading-relaxed">{userDisplayText}</div>
                  </div>
                )
              ) : (
                <div className="flex flex-col w-full min-w-0 max-w-full">
                  {message.agentEvents &&
                    message.agentEvents.length > 0 &&
                    (Boolean(message.content) ||
                      message.agentEvents.some(
                        (ev) => ev.type === "MODEL_CALL" || ev.source === "tool"
                      )) && (
                    <ToolExecutionTimeline
                      events={message.agentEvents}
                      isGenerating={Boolean(isLoading && isLatestMessage)}
                      isDarkMode={Boolean(isDarkMode)}
                    />
                  )}
                  {message.pendingConfirmations &&
                    message.pendingConfirmations.length > 0 &&
                    message.amaiRunStatus === "requires_approval" &&
                    onApproveConfirmation && (
                      <div
                        className={`my-2 rounded-xl border p-3.5 text-xs space-y-2.5 max-w-2xl ${
                          isDarkMode
                            ? "border-amber-500/40 bg-amber-950/25 text-amber-100"
                            : "border-amber-300 bg-amber-50 text-amber-950"
                        }`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="font-semibold flex items-center gap-2">
                          <span>Authorization required before running external action</span>
                        </div>
                        <div className="space-y-1.5">
                          {message.pendingConfirmations.map((c, idx) => (
                            <div key={`${c.toolName}-${idx}`} className="text-[11px] leading-snug">
                              <span className="font-mono font-semibold">{c.displayName || c.toolName}</span>
                              {": "}
                              <span>{c.reason}</span>
                              {c.argsSummary && Object.keys(c.argsSummary).length > 0 && (
                                <pre className="mt-1 p-2 rounded bg-black/25 text-[10px] font-mono overflow-x-auto">
                                  {JSON.stringify(c.argsSummary, null, 2)}
                                </pre>
                              )}
                            </div>
                          ))}
                        </div>
                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            disabled={Boolean(isLoading)}
                            onClick={() =>
                              onApproveConfirmation(message.id, message.pendingConfirmations!, true)
                            }
                            className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold cursor-pointer disabled:opacity-50"
                          >
                            Approve & Execute
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(isLoading)}
                            onClick={() =>
                              onApproveConfirmation(message.id, message.pendingConfirmations!, false)
                            }
                            className={`px-3.5 py-1.5 rounded-lg border font-medium cursor-pointer disabled:opacity-50 ${
                              isDarkMode
                                ? "border-amber-500/30 hover:bg-white/10"
                                : "border-amber-400 hover:bg-amber-100"
                            }`}
                          >
                            Decline
                          </button>
                        </div>
                      </div>
                    )}
                  <div 
                    id={`pdf-content-${message.id}`}
                    className="relative w-full min-w-0 max-w-full"
                    onClick={() => setShowActions(!showActions)}
                  >
                  {!displayText || displayText === "You Stopped the Response" || displayText === "An error occurred\nThe Response was Stopped" ? (
                    displayText === "You Stopped the Response" || displayText === "An error occurred\nThe Response was Stopped" ? (
                      <div className="text-premium-text-dim text-[15px] py-1 font-medium">
                        {displayText.split('\n').map((line, i) => (
                          <div key={`stopped-line-${message.id}-${i}`}>{line}</div>
                        ))}
                      </div>
                    ) : (
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      className="flex flex-col gap-2 py-2"
                    >
                      {/* Skeleton pulsing lines below swirl logo */}
                      <div className="flex flex-col gap-2">
                        <div className="h-2 w-3/4 bg-premium-blue/10 rounded-full animate-pulse" />
                        <div className="h-2 w-1/2 bg-premium-blue/10 rounded-full animate-pulse [animation-delay:0.2s]" />
                        <div className="h-2 w-2/3 bg-premium-blue/10 rounded-full animate-pulse [animation-delay:0.4s]" />
                      </div>
                    </motion.div>
                    )
                  ) : (
                    <div className="ai-response-text grid grid-cols-[minmax(0,1fr)] w-full min-w-0 max-w-full">
                      {isDeepResearch && (
                        <div className={`mb-5 p-4 sm:p-5 rounded-2xl border transition-all shadow-md w-full ${
                          isDarkMode
                            ? "bg-gradient-to-br from-[#0c1424] via-[#09101c] to-[#0c1829] border-cyan-500/30 text-white"
                            : "bg-gradient-to-br from-cyan-50/80 via-white to-blue-50/60 border-cyan-200 text-gray-900"
                        }`}>
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-cyan-600 to-blue-600 flex items-center justify-center text-white shrink-0 shadow-md shadow-cyan-500/20">
                                <Globe className={`w-5 h-5 ${isTyping ? "animate-spin" : ""}`} />
                              </div>
                              <div className="flex flex-col min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-xs font-bold text-cyan-500 uppercase tracking-wider flex items-center gap-1">
                                    <Brain className="w-3.5 h-3.5" /> Deep Research Agent
                                  </span>
                                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-cyan-500/10 text-cyan-400 font-semibold border border-cyan-500/20">
                                    Multi-Step Browsing
                                  </span>
                                </div>
                                <h4 className="text-sm sm:text-base font-bold mt-0.5 truncate">
                                  {deepResearchMeta.topic || (userQuery ? userQuery.replace(/\[.*?\]:?\s*/g, '') : "Autonomous Deep Web Investigation")}
                                </h4>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0 self-start sm:self-center">
                              {isTyping ? (
                                <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-cyan-500/10 text-cyan-400 text-xs font-medium border border-cyan-500/20 animate-pulse">
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  <span>Browsing & Analyzing...</span>
                                </div>
                              ) : (
                                <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/10 text-emerald-400 text-xs font-medium border border-emerald-500/20">
                                  <Check className="w-3.5 h-3.5" />
                                  <span>Research Verified</span>
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Sub-queries explored */}
                          {deepResearchMeta.subqueries.length > 0 && (
                            <div className="mt-3.5 pt-3 border-t border-cyan-500/15 flex flex-col gap-1.5">
                              <span className="text-[11px] font-semibold text-cyan-400/90 flex items-center gap-1">
                                <Compass className="w-3.5 h-3.5" /> Investigated Sub-Angles ({deepResearchMeta.subqueries.length}):
                              </span>
                              <div className="flex flex-wrap gap-1.5">
                                {deepResearchMeta.subqueries.map((q, idx) => (
                                  <span key={idx} className={`text-[11px] px-2.5 py-1 rounded-lg border ${
                                    isDarkMode ? "bg-black/30 border-cyan-500/20 text-cyan-200" : "bg-cyan-50/80 border-cyan-200 text-cyan-900"
                                  }`}>
                                    {q}
                                  </span>
                                ))}
                              </div>
                            </div>
                          )}

                          {/* Vetted Web Sources */}
                          {message.webSources && message.webSources.length > 0 && (
                            <div className="mt-3.5 pt-3 border-t border-cyan-500/15 flex flex-col gap-1.5">
                              <div className="flex items-center justify-between">
                                <span className="text-[11px] font-semibold text-gray-400 flex items-center gap-1">
                                  <Search className="w-3 h-3 text-cyan-400" /> Vetted Live Web Sources ({message.webSources.length}):
                                </span>
                                {message.webSources.length > 4 && (
                                  <button
                                    onClick={() => setIsSourcesOpen(true)}
                                    className="text-[11px] text-cyan-400 hover:underline font-semibold cursor-pointer"
                                  >
                                    View all {message.webSources.length} sources →
                                  </button>
                                )}
                              </div>
                              <div className="flex items-center gap-1.5 flex-wrap">
                                {message.webSources.slice(0, 5).map((ws, i) => {
                                  const domain = (() => {
                                    try { return new URL(ws.url).hostname.replace('www.', ''); } catch { return ws.title || 'source'; }
                                  })();
                                  return (
                                    <a
                                      key={i}
                                      href={ws.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] border transition-colors ${
                                        isDarkMode
                                          ? "bg-white/5 hover:bg-white/10 text-cyan-300 border-cyan-500/20 hover:border-cyan-500/40"
                                          : "bg-white hover:bg-cyan-50 text-cyan-800 border-cyan-200"
                                      }`}
                                      title={ws.title}
                                    >
                                      <Globe className="w-3 h-3 text-cyan-500 shrink-0" />
                                      <span className="max-w-[120px] truncate">{domain}</span>
                                      <ExternalLink className="w-2.5 h-2.5 opacity-60 shrink-0" />
                                    </a>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                      <ReactMarkdown
                        urlTransform={(value) => value}
                        remarkPlugins={REMARK_PLUGINS}
                        rehypePlugins={
                          isActivelyStreaming
                            ? (!preparedMarkdownText.includes("$") &&
                               !preparedMarkdownText.includes("\\(") &&
                               !preparedMarkdownText.includes("<adi-")
                                ? (REHYPE_PLUGINS_TYPING_FAST as any)
                                : (REHYPE_PLUGINS_TYPING as any))
                            : REHYPE_PLUGINS_IDLE
                        }
                        components={markdownComponents}
                      >
                        {preparedMarkdownText}
                      </ReactMarkdown>
                      {canvasAppInfo && (
                        <CanvasAppCard
                          appName={canvasAppInfo.appName}
                          code={canvasAppInfo.code}
                          language={canvasAppInfo.language}
                          isWriting={Boolean(isTyping || isCatchingUp || isLoading)}
                          isDarkMode={Boolean(isDarkMode)}
                        />
                      )}
                    </div>
                  )}
                  {/* Render generated images outside of ReactMarkdown to prevent lag from huge base64 strings */}
                  {message.generatedImages && message.generatedImages.length > 0 && (
                    <div className="flex flex-col gap-4 mt-4">
                      {message.generatedImages.map((src, idx) => (
                        <div key={`gen-img-container-${message.id}-${idx}`} className="flex flex-col gap-1.5">
                          <GeneratedImageCard originalImageForEdit={message.originalImageForEdit} 
                            key={`gen-img-${message.id}-${idx}`}
                            src={src} 
                            onClick={() => {
                              setFullscreenIsGenerated(true);
                              setFullscreenImage(src);
                            }} 
                            onRegenerate={onRegenerate ? () => onRegenerate(message.id) : undefined}
                            renderActions={(handleUpscale) => (
                              <div className="flex flex-col gap-2">
                                <div className="flex items-center gap-1 w-full mt-1 border-t border-premium-border/60 pt-2 text-premium-text-dim relative flex-wrap">
                                  <ActionButton icon={<Download className="w-4 h-4"/>} title="Download" onClick={(e) => handleDownloadImage(e, src)} />
                                  <ActionButton icon={<Wand2 className="w-4 h-4"/>} title="Upscale (Ultra HD)" onClick={handleUpscale} />
                                  <ActionButton icon={<ThumbsUp className={`w-4 h-4 ${feedback === 'like' ? 'fill-current text-white' : ''}`}/>} title="Like" onClick={handleLike} />
                                  <ActionButton icon={<ThumbsDown className={`w-4 h-4 ${feedback === 'dislike' ? 'fill-current text-white' : ''}`}/>} title="Unlike" onClick={handleDislike} />
                                  {onRegenerate && <ActionButton icon={<RefreshCw className="w-4 h-4"/>} title="Redo" onClick={(e) => { e.preventDefault(); e.stopPropagation(); onRegenerate(message.id); }} />}
                                  <div className="relative ml-auto">
                                    <ActionButton icon={<MoreVertical className="w-4 h-4" />} title="More options" onClick={() => setShowMore(!showMore)} />
                                    <AnimatePresence>
                                      {showMore && (
                                        <motion.div initial={{ opacity: 0, y: 10, scale: 0.95 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 10, scale: 0.95 }} className="absolute bottom-full right-0 mb-2 w-48 bg-premium-surface border border-premium-border rounded-xl shadow-xl overflow-hidden z-20">
                                          <button onClick={() => { handleShare(); setShowMore(false); }} className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-premium-text hover:bg-premium-border/20 transition-colors">
                                            <Share2 className="w-4 h-4" /> Share
                                          </button>
                                          <button onClick={() => { downloadPDF(); setShowMore(false); }} className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-premium-text hover:bg-premium-border/20 transition-colors">
                                            <Download className="w-4 h-4" /> Export PDF
                                          </button>
                                          <button onClick={() => { downloadDoc(); setShowMore(false); }} className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-premium-text hover:bg-premium-border/20 transition-colors">
                                            <FileText className="w-4 h-4" /> Export Word (.docx)
                                          </button>
                                          <button onClick={() => { downloadMarkdown(); setShowMore(false); }} className="w-full flex items-center gap-2 px-3 py-2.5 text-sm text-premium-text hover:bg-premium-border/20 transition-colors">
                                            <FileText className="w-4 h-4" /> Export Markdown (.md)
                                          </button>
                                        </motion.div>
                                      )}
                                    </AnimatePresence>
                                  </div>
                                </div>
                              </div>
                            )}
                          />
                        </div>
                      ))}
                    </div>
                  )}

                  {message.generatedVideos && message.generatedVideos.length > 0 && !message.content?.includes("<adi-video") && (
                    <div className="flex flex-col gap-4 mt-4">
                      {message.generatedVideos.map((uri, idx) => {
                         return (
                           <div key={`gen-vid-container-${message.id}-${idx}`} className="flex flex-col gap-1.5">
                             <div className="flex items-center gap-1.5 text-xs font-semibold text-premium-blue px-1">
                               <span className="text-amber-400">✦</span> Adi AI FLUX 3 Video
                             </div>
                             <div key={`gen-vid-${message.id}-${idx}`} className="flex flex-col gap-3 bg-premium-dark p-3 rounded-2xl border border-premium-border w-fit max-w-full shadow-lg shadow-black/10">
                                <video 
                                  controls 
                                  className="rounded-xl w-full max-w-[320px] cursor-pointer"
                                  src={uri}
                                />
                                <div className="flex items-center justify-between gap-2 pt-1 border-t border-premium-border/60">
                                  <button
                                    onClick={(e) => handleDownloadMedia(e, uri, "video")}
                                    className="flex items-center gap-1.5 text-xs text-premium-text-dim hover:text-white px-2 py-1 rounded-lg transition-colors"
                                  >
                                    <Download className="w-3.5 h-3.5" /> Download
                                  </button>
                                  <span className="adi-ai-credit flex items-end justify-end">
                                    <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" className="w-5 h-5 opacity-80 drop-shadow-sm">
                                      <defs>
                                        <linearGradient id="grad" x1="0%" y1="100%" x2="100%" y2="0%">
                                          <stop offset="0%" stopColor="#3b82f6"/>
                                          <stop offset="100%" stopColor="#ec4899"/>
                                        </linearGradient>
                                      </defs>
                                      <path d="M12 2 Q 12 12 2 12 Q 12 12 12 22 Q 12 12 22 12 Q 12 12 12 2 Z" fill="url(#grad)" />
                                    </svg>
                                  </span>
                                </div>
                             </div>
                           </div>
                         );
                      })}
                    </div>
                  )}

                  {message.generatedAudios && message.generatedAudios.length > 0 && (
                    <div className="flex flex-col gap-4 mt-4">
                      {message.generatedAudios.map((uri, idx) => {
                         return (
                           <div key={`gen-aud-container-${message.id}-${idx}`} className="flex flex-col gap-1.5">
                             <div className="flex items-center gap-1.5 text-xs font-semibold text-premium-blue px-1">
                               <span className="text-amber-400">✦</span> Adi AI Generated Music
                             </div>
                             <div key={`gen-aud-${message.id}-${idx}`} className="flex flex-col gap-3 bg-premium-dark p-3 rounded-2xl border border-premium-border w-fit max-w-full shadow-lg shadow-black/10">
                               <audio controls className="w-full max-w-[320px]" src={uri} />
                               <div className="flex items-center justify-between gap-2 pt-1 border-t border-premium-border/60">
                                 <button
                                   onClick={(e) => handleDownloadMedia(e, uri, "audio")}
                                   className="flex items-center gap-1.5 text-xs text-premium-text-dim hover:text-white px-2 py-1 rounded-lg transition-colors"
                                 >
                                   <Download className="w-3.5 h-3.5" /> Download Audio
                                 </button>
                               </div>
                             </div>
                           </div>
                         );
                      })}
                    </div>
                  )}

                  {/* Generated File Artifacts (Adi File Engine) */}
                  {combinedArtifacts && combinedArtifacts.length > 0 && (
                    <div className="flex flex-col gap-3 mt-3 w-full">
                      {combinedArtifacts.map((artifact) => (
                        <ArtifactCard
                          key={artifact.id || artifact.name}
                          artifact={artifact}
                        />
                      ))}
                    </div>
                  )}
                </div>
                </div>
              )}
            </div>
          </div>

          {/* User Action Buttons */}
          {isUser && !isEditing && (
            <div className={`flex items-center gap-1 transition-opacity py-1 justify-end ${showActions ? "opacity-100" : "opacity-0 md:group-hover/msg:opacity-60 md:hover:!opacity-100"}`}>
              <ActionButton
                icon={<Pencil className="w-3.5 h-3.5" />}
                title="Edit"
                onClick={() => setIsEditing(true)}
              />
              <ActionButton
                icon={isCopied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                title={isCopied ? "Copied!" : "Copy"}
                onClick={copyToClipboard}
              />
            </div>
          )}
          
          {/* Intra-family fallback notification banner (auto-dismisses after ~6.5s) */}
          <AnimatePresence>
            {!isUser && showSwitchNotice && message.switchNotice && message.content && message.content.trim().length > 0 && (
              <motion.div
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.25 }}
                className="mt-2 px-3 py-2 rounded-xl border border-blue-500/25 bg-blue-500/10 text-xs text-blue-400 flex items-center gap-2 max-w-full"
              >
                <Sparkles className="w-3.5 h-3.5 shrink-0 text-pink-400" />
                <span className="leading-snug">{message.switchNotice}</span>
              </motion.div>
            )}
          </AnimatePresence>

          {/* AI Action Buttons */}
          {!isUser && message.content && message.content.trim().length > 0 && (
            <div className="flex items-start justify-between gap-2 relative w-full mt-2 text-premium-text-dim py-0.5">
              <div className="flex items-center gap-1 sm:gap-1.5 flex-wrap min-w-0 flex-1">
                {/* 1. Listen / Speaker */}
                <ActionButton
                  icon={isPreparingVoice ? <Loader2 className="w-4 h-4 animate-spin" /> : (isSpeaking ? <Square className="w-4 h-4" /> : <Volume2 className="w-4 h-4 text-premium-blue hover:text-blue-400" />)}
                  title={isPreparingVoice ? "Downloading voice..." : (isSpeaking ? "Stop" : "Listen")}
                  onClick={speak}
                />

                {/* 2. Like */}
                <ActionButton
                  icon={<ThumbsUp className={`w-4 h-4 ${feedback === 'like' ? 'fill-current text-white' : ''}`} />}
                  title="Like"
                  onClick={handleLike}
                />

                {/* 3. Dislike */}
                <ActionButton
                  icon={<ThumbsDown className={`w-4 h-4 ${feedback === 'dislike' ? 'fill-current text-white' : ''}`} />}
                  title="Dislike"
                  onClick={handleDislike}
                />

                {/* 4. Copy */}
                <ActionButton
                  icon={isCopied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                  title={isCopied ? "Copied!" : "Copy"}
                  onClick={copyToClipboard}
                />

                {/* 5. Real Web Search Source Avatars Stack Button */}
                {message.webSources && message.webSources.length > 0 && (
                  <div className="flex items-center shrink-0 ml-1">
                    <SourceAvatarStack
                      sources={message.webSources}
                      onClick={() => {
                        setHighlightedSourceIndex(undefined);
                        setIsSourcesOpen(true);
                      }}
                    />
                  </div>
                )}

                {/* 5b. Plugin Provenance Sources Badge */}
                {message.pluginSources && message.pluginSources.length > 0 && (
                  <div className="flex items-center shrink-0 ml-1">
                    <div
                      className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-500/10 border border-blue-500/30 text-blue-400 text-xs font-medium cursor-default shadow-sm"
                      title={message.pluginSources.map((s) => `${s.pluginName}: ${s.title}`).join('\n')}
                    >
                      {message.pluginSources[0]?.icon ? (
                        <img src={message.pluginSources[0].icon} alt="" className="w-3.5 h-3.5 rounded-full object-contain" />
                      ) : (
                        <Plug className="w-3.5 h-3.5" />
                      )}
                      <span className="font-semibold text-[11px]">
                        {message.pluginSources.length === 1
                          ? message.pluginSources[0].pluginName
                          : `${message.pluginSources.length} Plugins Used`}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* 6. More options pinned at top-right so it never drops below Sources */}
              <div className="relative shrink-0 self-start">
                <ActionButton
                  icon={<MoreVertical className="w-4 h-4" />}
                  title="More options"
                  onClick={() => setShowMore(!showMore)}
                />
                
                <AnimatePresence>
                  {showMore && (
                    <>
                      <div className="fixed inset-0 z-40" onClick={() => setShowMore(false)} />
                      <motion.div
                        initial={{ opacity: 0, y: 8, scale: 0.95 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 8, scale: 0.95 }}
                        className="absolute bottom-full right-0 mb-2 w-48 bg-premium-surface border border-premium-border rounded-xl shadow-2xl overflow-hidden z-50 p-1 divide-y divide-premium-border/40"
                      >
                        <div className="py-0.5">
                          <button
                            onClick={() => {
                              handleShare();
                              setShowMore(false);
                            }}
                            className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-premium-text hover:bg-premium-border/40 rounded-lg transition-colors text-left cursor-pointer"
                          >
                            <Share2 className="w-3.5 h-3.5 text-premium-blue" /> Share Response
                          </button>
                          <button
                            onClick={() => {
                              copyToClipboard();
                              setShowMore(false);
                            }}
                            className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-premium-text hover:bg-premium-border/40 rounded-lg transition-colors text-left cursor-pointer"
                          >
                            <Copy className="w-3.5 h-3.5 text-premium-text-dim" /> Copy Raw Text
                          </button>
                        </div>

                        <div className="py-0.5">
                          <button
                            onClick={() => {
                              downloadPDF();
                              setShowMore(false);
                            }}
                            className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-premium-text hover:bg-premium-border/40 rounded-lg transition-colors text-left cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5 text-emerald-400" /> Export as PDF
                          </button>
                          <button
                            onClick={() => {
                              downloadDoc();
                              setShowMore(false);
                            }}
                            className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-premium-text hover:bg-premium-border/40 rounded-lg transition-colors text-left cursor-pointer"
                          >
                            <FileText className="w-3.5 h-3.5 text-blue-400" /> Export as Word (.docx)
                          </button>
                          <button
                            onClick={() => {
                              downloadMarkdown();
                              setShowMore(false);
                            }}
                            className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-premium-text hover:bg-premium-border/40 rounded-lg transition-colors text-left cursor-pointer"
                          >
                            <FileText className="w-3.5 h-3.5 text-purple-400" /> Export as Markdown (.md)
                          </button>
                        </div>

                        {onRegenerate && (
                          <div className="py-0.5">
                            <button
                              onClick={() => {
                                setShowMore(false);
                                onRegenerate(message.id);
                              }}
                              className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-premium-text hover:bg-premium-border/40 rounded-lg transition-colors text-left cursor-pointer"
                            >
                              <RefreshCw className="w-3.5 h-3.5 text-amber-400" /> Regenerate Response
                            </button>
                          </div>
                        )}
                      </motion.div>
                    </>
                  )}
                </AnimatePresence>
              </div>
            </div>
          )}
        </div>
      </div>
      <AnimatePresence>
        {fullscreenImage && (
          <ImageZoomModal 
            src={fullscreenImage} 
            showWatermark={fullscreenIsGenerated}
            onClose={() => setFullscreenImage(null)} 
            handleDownload={handleDownloadImage} 
            handleShare={handleShareImage} 
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showDislikeModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => !isSubmittingFeedback && setShowDislikeModal(false)}
            className={`fixed inset-0 z-[100] flex items-center justify-center backdrop-blur-sm p-4 ${
              isDarkMode ? "bg-black/60" : "bg-slate-900/35"
            }`}
          >
            <motion.div
              initial={{ scale: 0.95, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 20 }}
              onClick={(e) => e.stopPropagation()}
              className={`w-full max-w-sm rounded-[24px] border overflow-hidden flex flex-col shadow-2xl ${
                isDarkMode
                  ? "bg-premium-surface border-premium-border text-premium-text shadow-black/50"
                  : "bg-white border-slate-200 text-slate-900 shadow-slate-900/15"
              }`}
            >
              <div
                className={`p-4 flex justify-between items-center relative border-b ${
                  isDarkMode ? "border-premium-border" : "border-slate-200"
                }`}
              >
                <div className="flex-1 flex justify-center">
                  <h3 className={`font-bold text-lg ${isDarkMode ? "text-premium-text" : "text-slate-900"}`}>
                    Bad response
                  </h3>
                </div>
                <button
                  onClick={() => setShowDislikeModal(false)}
                  disabled={isSubmittingFeedback}
                  aria-label="Close feedback dialog"
                  className={`absolute right-4 p-1.5 rounded-full transition-colors disabled:opacity-50 ${
                    isDarkMode
                      ? "hover:bg-white/10 text-premium-text-dim hover:text-premium-text"
                      : "hover:bg-slate-100 text-slate-500 hover:text-slate-900"
                  }`}
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-6 overflow-y-auto max-h-[70vh]">
                <p
                  className={`text-[15px] font-medium mb-5 text-center ${
                    isDarkMode ? "text-premium-text-dim" : "text-slate-600"
                  }`}
                >
                  Please tell us about what went wrong?
                </p>

                <div className="space-y-2.5">
                  {[
                    "Not understandable",
                    "Not accurate",
                    "Not good explanation",
                    "Harmful and bad",
                    "Other"
                  ].map((reason) => (
                    <button
                      key={reason}
                      type="button"
                      onClick={() => {
                        setDislikeReason(reason);
                        setFeedbackError(null);
                      }}
                      className={`w-full text-left px-4 py-3.5 rounded-2xl border transition-all ${
                        dislikeReason === reason
                          ? isDarkMode
                            ? "bg-blue-600/20 border-blue-500 text-white font-medium shadow-[0_0_15px_rgba(59,130,246,0.2)]"
                            : "bg-blue-50 border-blue-500 text-blue-900 font-medium shadow-sm"
                          : isDarkMode
                            ? "bg-white/5 border-transparent text-premium-text-dim hover:bg-white/10 hover:text-premium-text"
                            : "bg-slate-50 border-slate-200/80 text-slate-700 hover:bg-slate-100 hover:text-slate-900"
                      }`}
                    >
                      {reason}
                    </button>
                  ))}
                </div>

                <AnimatePresence>
                  {dislikeReason === "Other" && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      className="mt-4 overflow-hidden"
                    >
                      <textarea
                        placeholder="Describe your problem..."
                        value={otherReason}
                        onChange={(e) => {
                          setOtherReason(e.target.value);
                          if (feedbackError) setFeedbackError(null);
                        }}
                        className={`w-full rounded-2xl border p-4 text-[15px] focus:outline-none focus:border-blue-500 resize-none min-h-[120px] shadow-inner ${
                          isDarkMode
                            ? "bg-premium-dark/60 border-premium-border text-premium-text placeholder:text-premium-text-dim/60"
                            : "bg-slate-50 border-slate-300 text-slate-900 placeholder:text-slate-400"
                        }`}
                      />
                    </motion.div>
                  )}
                </AnimatePresence>

                {feedbackError && (
                  <div
                    className={`mt-4 flex items-start gap-2 rounded-xl border px-3 py-2.5 text-sm ${
                      isDarkMode
                        ? "bg-red-500/10 border-red-500/30 text-red-300"
                        : "bg-red-50 border-red-200 text-red-700"
                    }`}
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{feedbackError}</span>
                  </div>
                )}
              </div>

              <div
                className={`p-4 border-t flex gap-3 ${
                  isDarkMode
                    ? "border-premium-border bg-premium-dark/40"
                    : "border-slate-200 bg-slate-50/80"
                }`}
              >
                <button
                  type="button"
                  onClick={submitFeedback}
                  disabled={
                    isSubmittingFeedback ||
                    !dislikeReason ||
                    (dislikeReason === "Other" && !otherReason.trim())
                  }
                  className={`flex-1 py-3.5 rounded-xl font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed text-[15px] flex items-center justify-center gap-2 ${
                    isDarkMode
                      ? "bg-white text-slate-950 hover:bg-slate-200"
                      : "bg-slate-900 text-white hover:bg-slate-800"
                  }`}
                >
                  {isSubmittingFeedback ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Submitting...</span>
                    </>
                  ) : (
                    <span>Submit</span>
                  )}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Sources Bottom Sheet / Modal */}
      {message.webSources && message.webSources.length > 0 && (
        <SourcesModal
          isOpen={isSourcesOpen}
          onClose={() => setIsSourcesOpen(false)}
          sources={message.webSources}
          highlightedIndex={highlightedSourceIndex}
        />
      )}
    </motion.div>
    </>
  );
}

function ActionButton({
  icon,
  onClick,
  title,
}: {
  icon: React.ReactNode;
  onClick?: (e: React.MouseEvent) => void;
  title: string;
}) {
  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        onClick?.(e);
      }}
      className="p-2 text-premium-text-dim hover:text-premium-blue hover:bg-premium-blue/10 rounded-lg transition-all group relative shrink-0"
    >
      {icon}
      <span className="absolute -top-8 left-1/2 -translate-x-1/2 bg-gray-800 text-white text-[10px] px-2 py-1 rounded opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap z-10">
        {title}
      </span>
    </button>
  );
}

function TypingStatus({
  modelType = "standard",
  query = "",
  userCreationMode = "",
  userAttachments,
  userMediaItems,
  agentEvents,
  isDarkMode = false,
}: {
  modelType?: string;
  query?: string;
  userCreationMode?: string;
  userAttachments?: string[];
  userMediaItems?: MediaMetadata[];
  agentEvents?: AgentEvent[];
  isDarkMode?: boolean;
}) {
  const [statusIndex, setStatusIndex] = useState(0);
  const [minAnalysisElapsed, setMinAnalysisElapsed] = useState(false);
  const [analysisSafetyElapsed, setAnalysisSafetyElapsed] = useState(false);
  const [activeFilePhase, setActiveFilePhase] = useState<string | null>(null);

  // Central event listener for file engine operations
  useEffect(() => {
    const unsub = fileEventEmitter.subscribe((event) => {
      if (event.status === 'queued') {
        setActiveFilePhase('Thinking...');
      } else if (event.status === 'running') {
        setActiveFilePhase('Working...');
      } else if (event.status === 'completed' || event.status === 'failed') {
        setTimeout(() => setActiveFilePhase(null), 1500);
      }
    });
    return () => unsub();
  }, []);

  const statuses = useMemo(() => {
    const rawQuery = typeof query === "string" ? query : "";
    const text = rawQuery.toLowerCase();

    const isCanvas =
      userCreationMode === "canvas" ||
      text.includes("[canvas app creation request]");
    const isDeepResearch =
      userCreationMode === "deep-research" ||
      text.includes("[deep research");
    const isWebTag = text.includes("[web search active");
    const isWebQuery =
      /\b(search|find|latest|news|current|today|weather|live|score|price|trending|update|who is|what happened|202[4-9]|203\d|launch|launched|release|released|kab|kitne|kitna|diwali)\b/i.test(text);
    const hasRunningWebEvent = agentEvents?.some((ev) => ev.type === "WEB_SEARCH");
    const isWeb = !isCanvas && (isWebTag || isDeepResearch || isWebQuery || Boolean(hasRunningWebEvent));

    const hasBashEvent = agentEvents?.some((ev) => ev.type === "CODE_EXECUTION");
    const isBashIntent = /\b(bash|shell\s*script|terminal\s*command|run\s+command|command\s+line|cli\s+command)\b/i.test(text) || /```(?:bash|sh|zsh)/i.test(rawQuery);
    const isBash = Boolean(hasBashEvent || isBashIntent);

    const isMath = /\b(solve|math|calculate|equation|prove|theorem|integral|derivative)\b/i.test(text);
    const isCreatingLink =
      /\b(zip|pdf|download|downloadable|lk!|archive|export|docx|xlsx|csv|pptx)\b/i.test(text) ||
      /\.(zip|pdf|csv|docx|xlsx)\b/i.test(text);
    const hasWorkEvent = Boolean(
      agentEvents?.some((ev) => ev.type === "CODE_GENERATION" && ev.title === "Working...")
    );
    const isCodingTask =
      isCanvas ||
      hasWorkEvent ||
      /\b(code|coding|program|programming|script|html|css|javascript|typescript|jsx|tsx|python|java|c\+\+|cpp|rust|go|golang|sql|php|ruby|swift|kotlin|react|next\.?js|vue|angular|svelte|node\.?js|express|tailwind|api|backend|frontend|fullstack|full-stack|component|function|algorithm|debug|fix\s+(?:the\s+|this\s+|my\s+)?(?:code|bug|error)|build\s+(?:a|an|the)|create\s+(?:a|an|the)\s+(?:app|website|web\s*app|page|game|bot|tool|calculator|dashboard|portfolio|ui|interface)|website|web\s*app|webapp)\b/i.test(text);

    // Detect uploaded attachment categories (Image / Video / File)
    const attachmentLabels: string[] = [];
    const seenLabels = new Set<string>();
    const addAttachmentStatus = (label: "Image" | "Video" | "File") => {
      const statusStr = `Analysing your ${label}...`;
      if (!seenLabels.has(statusStr)) {
        seenLabels.add(statusStr);
        attachmentLabels.push(statusStr);
      }
    };

    if (userMediaItems && userMediaItems.length > 0) {
      userMediaItems.forEach((item) => {
        const mime = (item.mimeType || "").toLowerCase();
        if (item.type === "image" || mime.startsWith("image/")) addAttachmentStatus("Image");
        else if (item.type === "video" || mime.startsWith("video/")) addAttachmentStatus("Video");
        else addAttachmentStatus("File");
      });
    }

    if (userAttachments && userAttachments.length > 0) {
      userAttachments.forEach((att, idx) => {
        if (!att) return;
        const meta = userMediaItems?.[idx];
        const mime = (meta?.mimeType || "").toLowerCase();
        if (mime.startsWith("image/") || att.startsWith("data:image/") || /\.(png|jpe?g|webp|gif|bmp|svg)($|\?)/i.test(att)) {
          addAttachmentStatus("Image");
        } else if (mime.startsWith("video/") || att.startsWith("data:video/") || /\.(mp4|webm|mov|m4v|mkv)($|\?)/i.test(att)) {
          addAttachmentStatus("Video");
        } else {
          addAttachmentStatus("File");
        }
      });
    }

    if (rawQuery.includes("\n\nAttached Files:\n")) {
      const attachedBlock = rawQuery.split("\n\nAttached Files:\n")[1];
      const fileBlocks = attachedBlock.split("\n\n");
      fileBlocks.forEach((b) => {
        const match = b.match(/--- (.*?) ---/);
        if (match) {
          const fname = match[1].toLowerCase();
          if (/\.(png|jpe?g|webp|gif|bmp|svg)$/.test(fname)) addAttachmentStatus("Image");
          else if (/\.(mp4|webm|mov|m4v|mkv)$/.test(fname)) addAttachmentStatus("Video");
          else addAttachmentStatus("File");
        }
      });
    }

    const s: string[] = ["Analysing..."];

    if (attachmentLabels.length > 0) {
      s.push(...attachmentLabels);
    }

    if (isWeb) {
      s.push("Searching the web...");
    } else if (isBash) {
      s.push("Bash");
    } else if (isMath && modelType !== "flash" && modelType !== "lite" && !isCanvas) {
      s.push("Solving...");
    }

    const needsWorkingPhase = isCanvas || isCreatingLink || isCodingTask;
    const isReasoningTask =
      modelType === "pro" ||
      text.includes("[deep think active") ||
      /\b(why|explain|compare|analyze|reasoning|reason|prove|evaluate|architecture)\b/i.test(text);

    if (needsWorkingPhase) {
      s.push("Thinking...");
      s.push("Working...");
    } else if (isReasoningTask) {
      s.push("Reasoning...");
      s.push("Thinking...");
    } else {
      s.push("Thinking...");
    }

    if (isBash && !s.includes("Bash")) {
      s.push("Bash");
    }

    return s;
  }, [modelType, query, userCreationMode, userAttachments, userMediaItems, agentEvents]);

  // Determine whether the message has actually been sent to the AI and the AI has started thinking/processing
  const aiStartedThinking = useMemo(() => {
    if (!agentEvents || agentEvents.length === 0) return false;
    return agentEvents.some(
      (ev) =>
        (ev.type === "ANALYSIS" && ev.status === "completed") ||
        ev.type === "PLANNING" ||
        ev.type === "WEB_SEARCH" ||
        ev.type === "CODE_EXECUTION" ||
        ev.type === "CODE_GENERATION"
    );
  }, [agentEvents]);

  const canLeaveAnalysing = minAnalysisElapsed && (aiStartedThinking || analysisSafetyElapsed);

  const hasRunningWebSearch = useMemo(
    () => Boolean(agentEvents?.some((e) => e.type === "WEB_SEARCH" && e.status === "running")),
    [agentEvents]
  );

  // Live backend event override after Analysing... completes:
  // - Keeps "Searching the web..." visible until WEB_SEARCH finishes
  // - Shows "Working..." only AFTER "Thinking..." has been displayed
  const liveEventLabel = useMemo(() => {
    if (!canLeaveAnalysing || statusIndex < 1 || !agentEvents || agentEvents.length === 0) return null;
    if (hasRunningWebSearch) return "Searching the web...";
    const runningEvents = agentEvents.filter((e) => e.status === "running");
    if (runningEvents.length === 0) return null;
    const latestRunning = runningEvents[runningEvents.length - 1];
    if (latestRunning.type === "CODE_EXECUTION" || latestRunning.title === "Bash") return "Bash";
    const thinkingIdx = statuses.indexOf("Thinking...");
    const hasShownThinking = thinkingIdx === -1 || statusIndex > thinkingIdx;
    if (hasShownThinking && latestRunning.type === "CODE_GENERATION" && latestRunning.title === "Working...") {
      return "Working...";
    }
    return null;
  }, [agentEvents, canLeaveAnalysing, statusIndex, hasRunningWebSearch, statuses]);

  useEffect(() => {
    setStatusIndex(0);
    setMinAnalysisElapsed(false);
    setAnalysisSafetyElapsed(false);

    const minTimer = setTimeout(() => setMinAnalysisElapsed(true), 550);
    const safetyTimer = setTimeout(() => setAnalysisSafetyElapsed(true), 12000);
    return () => {
      clearTimeout(minTimer);
      clearTimeout(safetyTimer);
    };
  }, [query, userCreationMode]);

  useEffect(() => {
    if (!canLeaveAnalysing) return;

    // Immediately move out of "Analysing..." once the message is dispatched to the AI
    setStatusIndex((prev) => (prev === 0 && statuses.length > 1 ? 1 : prev));

    // Pause advancing planned steps while an active web search is in progress
    if (hasRunningWebSearch) return;

    const interval = setInterval(() => {
      setStatusIndex((prev) => {
        if (prev + 1 >= statuses.length) {
          clearInterval(interval);
          return prev;
        }
        return prev + 1;
      });
    }, 950);
    return () => clearInterval(interval);
  }, [canLeaveAnalysing, statuses.length, hasRunningWebSearch]);

  const displayedStatus = !canLeaveAnalysing
    ? "Analysing..."
    : (activeFilePhase || liveEventLabel || statuses[Math.min(statusIndex, statuses.length - 1)] || "Thinking...");

  return (
    <motion.span
      key={displayedStatus}
      initial={{ opacity: 0.4, x: -3 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 3 }}
      transition={{ duration: 0.18, ease: "easeOut" }}
      className={`text-sm font-semibold italic tracking-tight select-none truncate ${
        isDarkMode ? "adi-status-shimmer-dark" : "adi-status-shimmer-light"
      }`}
    >
      {displayedStatus}
    </motion.span>
  );
}

// Simple HandThumb icons because Lucide might have different names
function HandThumbUp({ size, className }: { size: number; className: string }) {
  return (
    <path
      className={className}
      d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"
    />
  );
}

function HandThumbDown({
  size,
  className,
}: {
  size: number;
  className: string;
}) {
  return (
    <path
      className={className}
      d="M10 15v4a3 3 0 0 0 3 3l4-9V2H5.72a2 2 0 0 0-2 1.7l-1.38 9a2 2 0 0 0 2 2.3zM17 2h3a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-3"
    />
  );
}

export default React.memo(MessageBubble, (prevProps, nextProps) => {
  const involvesLatest = prevProps.isLatestMessage || nextProps.isLatestMessage;
  return (
    prevProps.message.id === nextProps.message.id &&
    prevProps.message.content === nextProps.message.content &&
    prevProps.message.isGenerating === nextProps.message.isGenerating &&
    prevProps.message.isError === nextProps.message.isError &&
    (!involvesLatest || prevProps.isLoading === nextProps.isLoading) &&
    prevProps.isLatestMessage === nextProps.isLatestMessage &&
    prevProps.accentColor === nextProps.accentColor &&
    prevProps.isDarkMode === nextProps.isDarkMode &&
    prevProps.userPhotoURL === nextProps.userPhotoURL &&
    prevProps.voiceSetting === nextProps.voiceSetting &&
    prevProps.language === nextProps.language &&
    prevProps.message.attachments === nextProps.message.attachments &&
    prevProps.message.generatedImages === nextProps.message.generatedImages &&
    prevProps.message.generatedVideos === nextProps.message.generatedVideos &&
    prevProps.message.webSources === nextProps.message.webSources &&
    prevProps.message.pluginSources === nextProps.message.pluginSources &&
    prevProps.message.artifacts === nextProps.message.artifacts &&
    prevProps.message.agentEvents === nextProps.message.agentEvents &&
    prevProps.message.pendingConfirmations === nextProps.message.pendingConfirmations &&
    prevProps.message.amaiRunStatus === nextProps.message.amaiRunStatus &&
    prevProps.message.actualModelUsed === nextProps.message.actualModelUsed &&
    prevProps.message.actualThinkingUsed === nextProps.message.actualThinkingUsed &&
    prevProps.message.responseMode === nextProps.message.responseMode &&
    prevProps.message.responseDurationMs === nextProps.message.responseDurationMs &&
    prevProps.message.modelRequested === nextProps.message.modelRequested &&
    prevProps.message.switchNotice === nextProps.message.switchNotice &&
    prevProps.message.responseModelPublicId === nextProps.message.responseModelPublicId &&
    prevProps.modelType === nextProps.modelType &&
    prevProps.adiEngine === nextProps.adiEngine &&
    prevProps.userCreationMode === nextProps.userCreationMode
  );
});