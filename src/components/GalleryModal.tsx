import React, { useState, useMemo, useEffect } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  X,
  Search,
  Download,
  Copy,
  Check,
  ExternalLink,
  Sparkles,
  Image as ImageIcon,
  Video,
  Music,
  FileText,
  Eye,
  Maximize2,
  Minimize2,
  Calendar,
  Layers,
  ArrowUpRight,
  Filter,
  Share2,
  RefreshCw,
  HardDrive,
  Cloud,
  Database,
  Trash2,
  Info,
  CheckCircle2,
  Zap,
  AlertCircle,
} from "lucide-react";
import { ChatSession, Message } from "../types";
import { useStorageStats, cleanTemporaryMediaCache } from "../services/storageManager";
import { resolveMediaUrl } from "../services/mediaStorage";
import { getMediaRecordMimeType } from "../services/indexedDBCache";
import { useResolvedMediaUrl } from "../hooks/useResolvedMediaUrl";
import { formatFileSize } from "../utils/fileValidation";

const GalleryMediaPreview: React.FC<{ item: GalleryItem }> = ({ item }) => {
  const [detectedType, setDetectedType] = useState<GalleryItem["type"]>(item.type);

  useEffect(() => {
    setDetectedType(item.type);
    if (item.type === "file" && item.url.startsWith("idb-media:")) {
      let active = true;
      getMediaRecordMimeType(item.url).then((mime) => {
        if (!active || !mime) return;
        const m = mime.toLowerCase();
        if (m.startsWith("image/")) setDetectedType("image");
        else if (m.startsWith("video/")) setDetectedType("video");
        else if (m.startsWith("audio/")) setDetectedType("audio");
      }).catch(() => {});
      return () => { active = false; };
    }
  }, [item.type, item.url]);

  const src = useResolvedMediaUrl(item.url, { thumbnail: detectedType === "image" });
  if (detectedType === "image") {
    return src ? (
      <img
        src={src}
        alt={item.title}
        loading="lazy"
        className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
      />
    ) : (
      <div className="w-full h-full bg-gray-500/15 animate-pulse" />
    );
  }
  if (detectedType === "video") {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-purple-950/40 relative">
        {src && <video src={src} className="w-full h-full object-cover" muted />}
        <div className="absolute inset-0 flex items-center justify-center bg-black/30 group-hover:bg-black/10 transition-colors">
          <div className="w-10 h-10 rounded-full bg-pink-600/90 text-white flex items-center justify-center shadow-lg">
            <Video className="w-5 h-5 ml-0.5" />
          </div>
        </div>
      </div>
    );
  }
  if (detectedType === "audio") {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-tr from-amber-600/30 to-rose-600/30 p-4 text-center">
        <div className="w-12 h-12 rounded-full bg-amber-500 text-white flex items-center justify-center mb-2 shadow-lg">
          <Music className="w-6 h-6" />
        </div>
        <span className="text-[11px] font-bold text-amber-300 line-clamp-1">
          Audio Track
        </span>
      </div>
    );
  }
  return (
    <div className="w-full h-full flex flex-col items-center justify-center bg-blue-950/30 p-4 text-center">
      <FileText className="w-8 h-8 text-blue-400 mb-1" />
      <span className="text-[10px] text-gray-300 line-clamp-1">{item.title}</span>
    </div>
  );
};

const GalleryLightboxMedia: React.FC<{
  item: GalleryItem;
  isZoomed: boolean;
  onToggleZoom: () => void;
}> = ({ item, isZoomed, onToggleZoom }) => {
  const [detectedType, setDetectedType] = useState<GalleryItem["type"]>(item.type);

  useEffect(() => {
    setDetectedType(item.type);
    if (item.type === "file" && item.url.startsWith("idb-media:")) {
      let active = true;
      getMediaRecordMimeType(item.url).then((mime) => {
        if (!active || !mime) return;
        const m = mime.toLowerCase();
        if (m.startsWith("image/")) setDetectedType("image");
        else if (m.startsWith("video/")) setDetectedType("video");
        else if (m.startsWith("audio/")) setDetectedType("audio");
      }).catch(() => {});
      return () => { active = false; };
    }
  }, [item.type, item.url]);

  const fullSrc = useResolvedMediaUrl(item.url, { thumbnail: false });
  if (detectedType === "image") {
    return fullSrc ? (
      <img
        src={fullSrc}
        alt={item.title}
        className={`max-w-full max-h-full object-contain rounded-xl transition-transform duration-200 ${
          isZoomed ? "scale-150 cursor-zoom-out" : "cursor-zoom-in"
        }`}
        onClick={onToggleZoom}
      />
    ) : (
      <div className="w-48 h-48 rounded-xl bg-white/10 animate-pulse" />
    );
  }
  if (detectedType === "video") {
    return fullSrc ? (
      <video
        src={fullSrc}
        controls
        autoPlay
        className="max-w-full max-h-full rounded-xl shadow-2xl"
      />
    ) : (
      <div className="w-48 h-32 rounded-xl bg-white/10 animate-pulse" />
    );
  }
  if (detectedType === "audio") {
    return (
      <div className="p-8 flex flex-col items-center justify-center text-center">
        <div className="w-20 h-20 rounded-full bg-amber-500/20 text-amber-400 border border-amber-500/30 flex items-center justify-center mb-4">
          <Music className="w-10 h-10" />
        </div>
        <h4 className="text-base font-bold text-white mb-3">{item.title}</h4>
        {fullSrc && <audio src={fullSrc} controls className="w-80 max-w-full" />}
      </div>
    );
  }
  return (
    <div className="text-center p-8">
      <FileText className="w-16 h-16 text-blue-400 mx-auto mb-2" />
      <p className="text-sm font-semibold">{item.title}</p>
    </div>
  );
};

export interface GalleryItem {
  id: string;
  url: string;
  type: "image" | "video" | "audio" | "file";
  source: "generated" | "uploaded";
  title: string;
  prompt?: string;
  timestamp: Date | number;
  sessionId: string;
  sessionTitle: string;
  size?: number | string;
}

interface GalleryModalProps {
  isOpen: boolean;
  onClose: () => void;
  sessions: ChatSession[];
  isDarkMode?: boolean;
  onOpenSession?: (sessionId: string) => void;
  onUseInChat?: (imageUrl: string) => void;
}

export const GalleryModal: React.FC<GalleryModalProps> = ({
  isOpen,
  onClose,
  sessions,
  isDarkMode = true,
  onOpenSession,
  onUseInChat,
}) => {
  const [activeFilter, setActiveFilter] = useState<"all" | "images" | "generated" | "videos" | "audio">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedItem, setSelectedItem] = useState<GalleryItem | null>(null);
  const [isCopied, setIsCopied] = useState<string | null>(null);
  const [isZoomed, setIsZoomed] = useState(false);

  // Storage Manager & Quota Stats (Tip #4) - Only active when modal is open
  const currentUserId = useMemo(() => {
    return localStorage.getItem("adi_current_user_uid") || "";
  }, []);
  const { stats, loading: statsLoading, refresh: refreshStats } = useStorageStats(currentUserId, isOpen);
  const [isCleaning, setIsCleaning] = useState(false);
  const [cleanupMessage, setCleanupMessage] = useState<string | null>(null);
  const [showStorageBreakdown, setShowStorageBreakdown] = useState(false);

  const handleCleanCache = async () => {
    if (isCleaning) return;
    setIsCleaning(true);
    try {
      const res = await cleanTemporaryMediaCache(14);
      await refreshStats();
      if (res.freedBytes > 0 || res.deletedCount > 0) {
        const parts: string[] = [];
        if (res.duplicatesRemoved > 0) parts.push(`${res.duplicatesRemoved} dupes`);
        if (res.unreferencedRemoved > 0) parts.push(`${res.unreferencedRemoved} unused`);
        if (res.expiredRemoved > 0) parts.push(`${res.expiredRemoved} expired`);
        if (res.legacyImagesRemoved > 0) parts.push(`${res.legacyImagesRemoved} legacy`);
        if (res.cacheStorageEntriesRemoved > 0) parts.push(`${res.cacheStorageEntriesRemoved} SW`);
        const detail = parts.length > 0 ? ` (${parts.join(", ")})` : "";
        setCleanupMessage(`Reclaimed ${formatFileSize(res.freedBytes)}${detail}`);
      } else {
        setCleanupMessage("Cache is already clean — 0 duplicates found.");
      }
      setTimeout(() => setCleanupMessage(null), 4500);
    } catch {
      setCleanupMessage("Clean cache notice: already optimized.");
      setTimeout(() => setCleanupMessage(null), 3000);
    } finally {
      setIsCleaning(false);
    }
  };

  // Keyboard shortcut Esc to close lightbox or modal
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isOpen) {
        if (selectedItem) {
          setSelectedItem(null);
          setIsZoomed(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, selectedItem, onClose]);

  // Extract all media items from all sessions across Adi AI (only when modal is open)
  const allGalleryItems: GalleryItem[] = useMemo(() => {
    if (!isOpen || !sessions || sessions.length === 0) return [];

    const items: GalleryItem[] = [];
    const seenUrls = new Set<string>();

    sessions.forEach((session) => {
      if (!session.messages) return;

      session.messages.forEach((msg: Message, msgIdx: number) => {
        const msgTime = msg.timestamp || session.createdAt || new Date();

        // 1. AI Generated Images
        if (msg.generatedImages && msg.generatedImages.length > 0) {
          msg.generatedImages.forEach((imgUrl, imgIdx) => {
            if (!imgUrl || seenUrls.has(imgUrl)) return;
            seenUrls.add(imgUrl);

            // Extract prompt from user message or msg content
            const promptCandidate =
              msgIdx > 0 && session.messages[msgIdx - 1]?.role === "user"
                ? session.messages[msgIdx - 1].content
                : "AI Generated Artwork";

            items.push({
              id: `gen-img-${session.id}-${msg.id || msgIdx}-${imgIdx}`,
              url: imgUrl,
              type: "image",
              source: "generated",
              title: `Creation #${items.length + 1}`,
              prompt: promptCandidate.replace(/^Generate a high quality visual image:\s*/i, ""),
              timestamp: msgTime,
              sessionId: session.id,
              sessionTitle: session.title || "Chat Creation",
            });
          });
        }

        // 2. AI Generated Videos
        if (msg.generatedVideos && msg.generatedVideos.length > 0) {
          msg.generatedVideos.forEach((vidUrl, vidIdx) => {
            if (!vidUrl || seenUrls.has(vidUrl)) return;
            seenUrls.add(vidUrl);

            const promptCandidate =
              msgIdx > 0 && session.messages[msgIdx - 1]?.role === "user"
                ? session.messages[msgIdx - 1].content
                : "AI Generated Video";

            items.push({
              id: `gen-vid-${session.id}-${msg.id || msgIdx}-${vidIdx}`,
              url: vidUrl,
              type: "video",
              source: "generated",
              title: `Video Creation #${items.length + 1}`,
              prompt: promptCandidate,
              timestamp: msgTime,
              sessionId: session.id,
              sessionTitle: session.title || "Video Studio",
            });
          });
        }

        // 3. AI Generated Audios / Music
        if (msg.generatedAudios && msg.generatedAudios.length > 0) {
          msg.generatedAudios.forEach((audioUrl, audioIdx) => {
            if (!audioUrl || seenUrls.has(audioUrl)) return;
            seenUrls.add(audioUrl);

            items.push({
              id: `gen-aud-${session.id}-${msg.id || msgIdx}-${audioIdx}`,
              url: audioUrl,
              type: "audio",
              source: "generated",
              title: `Audio Track #${items.length + 1}`,
              prompt: "Adi AI Music Engine Track",
              timestamp: msgTime,
              sessionId: session.id,
              sessionTitle: session.title || "Music Studio",
            });
          });
        }

        // 4. User Uploaded Attachments & Media
        if (msg.attachments && msg.attachments.length > 0) {
          msg.attachments.forEach((attUrl, attIdx) => {
            if (!attUrl || seenUrls.has(attUrl)) return;
            seenUrls.add(attUrl);

            const matchedMeta = msg.mediaItems?.find(
              (m) => m.downloadURL === attUrl || (m.mediaId && attUrl.includes(m.mediaId))
            );
            const metaMime = (matchedMeta?.mimeType || "").toLowerCase();
            const isImg =
              matchedMeta?.type === "image" ||
              metaMime.startsWith("image/") ||
              attUrl.startsWith("idb-img:") ||
              attUrl.startsWith("data:image/") ||
              attUrl.match(/\.(jpeg|jpg|gif|png|webp|svg)(\?.*)?$/i);
            const isVid =
              matchedMeta?.type === "video" ||
              metaMime.startsWith("video/") ||
              attUrl.startsWith("data:video/") ||
              attUrl.match(/\.(mp4|webm|ogg|mov)(\?.*)?$/i);
            const isAud =
              matchedMeta?.type === "audio" ||
              metaMime.startsWith("audio/") ||
              attUrl.startsWith("data:audio/") ||
              attUrl.match(/\.(mp3|wav|ogg|m4a)(\?.*)?$/i);

            let type: "image" | "video" | "audio" | "file" = "file";
            if (isImg) type = "image";
            else if (isVid) type = "video";
            else if (isAud) type = "audio";

            let name = `Upload_${type}_${attIdx + 1}`;
            if (attUrl.includes("fileName=")) {
              try {
                const params = new URLSearchParams(attUrl.split("?")[1]);
                name = params.get("fileName") || name;
              } catch {}
            }

            items.push({
              id: `upload-${session.id}-${msg.id || msgIdx}-${attIdx}`,
              url: attUrl,
              type,
              source: "uploaded",
              title: name,
              prompt: msg.content || "Uploaded by User",
              timestamp: msgTime,
              sessionId: session.id,
              sessionTitle: session.title || "Uploaded Media",
            });
          });
        }
      });
    });

    // Sort newest first
    return items.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }, [isOpen, sessions]);

  // Single-pass tab counts to avoid repeated array filtering on mobile renders
  const categoryCounts = useMemo(() => {
    let generatedImages = 0;
    let images = 0;
    let videos = 0;
    let audio = 0;
    for (const item of allGalleryItems) {
      if (item.type === "image") {
        images++;
        if (item.source === "generated") generatedImages++;
      } else if (item.type === "video") {
        videos++;
      } else if (item.type === "audio") {
        audio++;
      }
    }
    return {
      all: allGalleryItems.length,
      generatedImages,
      images,
      videos,
      audio,
    };
  }, [allGalleryItems]);

  // Filter items
  const filteredItems = useMemo(() => {
    return allGalleryItems.filter((item) => {
      // Category tabs
      if (activeFilter === "images" && item.type !== "image") return false;
      if (activeFilter === "generated" && item.source !== "generated") return false;
      if (activeFilter === "videos" && item.type !== "video") return false;
      if (activeFilter === "audio" && item.type !== "audio") return false;

      // Search query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchesTitle = item.title.toLowerCase().includes(q);
        const matchesPrompt = item.prompt && item.prompt.toLowerCase().includes(q);
        const matchesSession = item.sessionTitle.toLowerCase().includes(q);
        return matchesTitle || matchesPrompt || matchesSession;
      }
      return true;
    });
  }, [allGalleryItems, activeFilter, searchQuery]);

  const handleCopyUrl = async (item: GalleryItem) => {
    try {
      await navigator.clipboard.writeText(item.url);
      setIsCopied(item.id);
      setTimeout(() => setIsCopied(null), 2000);
    } catch {}
  };

  const handleDownload = async (item: GalleryItem) => {
    const resolved = await resolveMediaUrl(item.url, { thumbnail: false });
    const href = resolved || item.url;
    const ext = item.type === "image" ? "webp" : item.type === "video" ? "mp4" : "mp3";
    const a = document.createElement("a");
    a.href = href;
    a.download = `${item.title.replace(/\s+/g, "_")}.${ext}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, scale: 0.98 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.98 }}
        transition={{ duration: 0.2 }}
        className={`fixed inset-0 z-[130] flex flex-col w-full h-[100dvh] overflow-hidden select-none ${
          isDarkMode ? "bg-[#090b10] text-gray-100" : "bg-[#f8fafc] text-gray-900"
        }`}
      >
        {/* Top Header */}
        <header
          className={`h-16 px-4 sm:px-6 border-b flex items-center justify-between shrink-0 z-20 ${
            isDarkMode
              ? "bg-[#0d1017]/95 border-white/10 backdrop-blur-md"
              : "bg-white/95 border-gray-200 backdrop-blur-md"
          }`}
        >
          {/* Left: Branding & Gallery Avatar */}
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-rose-500 via-pink-600 to-amber-400 p-0.5 flex items-center justify-center shadow-lg shadow-pink-500/20 shrink-0">
              <div className="w-full h-full rounded-[14px] bg-[#0d1017] flex items-center justify-center">
                <ImageIcon className="w-5 h-5 text-pink-400" />
              </div>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base sm:text-lg font-black tracking-tight bg-gradient-to-r from-pink-400 via-purple-300 to-indigo-400 bg-clip-text text-transparent">
                  Adi AI Gallery
                </h1>
                <span className="hidden sm:inline-block text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider bg-pink-500/15 text-pink-400 border border-pink-500/25">
                  Media Vault
                </span>
              </div>
              <p className="text-[11px] text-gray-400 hidden sm:block">
                All generated artwork, uploaded photos, videos, and music clips stored in Adi AI
              </p>
            </div>
          </div>

          {/* Right: Search & Actions */}
          <div className="flex items-center gap-2 sm:gap-3">
            <div className="relative hidden md:block w-64">
              <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search media by prompt or title..."
                className={`w-full pl-8 pr-3 py-1.5 rounded-xl border text-xs outline-none focus:ring-1 focus:ring-pink-500 ${
                  isDarkMode
                    ? "bg-white/5 border-white/10 text-white placeholder:text-gray-500"
                    : "bg-gray-100 border-gray-200 text-gray-900 placeholder:text-gray-400"
                }`}
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-white text-xs"
                >
                  ✕
                </button>
              )}
            </div>

            <span className="text-xs font-semibold px-2.5 py-1 rounded-xl bg-pink-500/10 text-pink-400 border border-pink-500/20">
              {allGalleryItems.length} items
            </span>

            <button
              onClick={onClose}
              className={`p-2 rounded-xl border transition-colors cursor-pointer ${
                isDarkMode
                  ? "border-white/10 hover:bg-white/10 text-gray-400 hover:text-white"
                  : "border-gray-200 hover:bg-gray-100 text-gray-500 hover:text-gray-900"
              }`}
              title="Close Gallery (Esc)"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </header>

        {/* Filters Toolbar */}
        <div
          className={`px-4 sm:px-6 py-2.5 border-b flex flex-wrap items-center justify-between gap-3 shrink-0 ${
            isDarkMode ? "bg-[#0b0d14] border-white/5" : "bg-gray-50 border-gray-100"
          }`}
        >
          {/* Filter Pills */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {[
              { id: "all", label: `All Media (${categoryCounts.all})`, icon: Layers },
              { id: "generated", label: `AI Artwork (${categoryCounts.generatedImages})`, icon: Sparkles },
              { id: "images", label: `Photos & Images (${categoryCounts.images})`, icon: ImageIcon },
              { id: "videos", label: `Videos (${categoryCounts.videos})`, icon: Video },
              { id: "audio", label: `Music & Audio (${categoryCounts.audio})`, icon: Music },
            ].map((tab) => {
              const Icon = tab.icon;
              const isActive = activeFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveFilter(tab.id as any)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                    isActive
                      ? "bg-gradient-to-r from-pink-600 to-rose-600 text-white shadow-md shadow-pink-600/20"
                      : isDarkMode
                      ? "bg-white/5 hover:bg-white/10 text-gray-400 hover:text-gray-200 border border-white/5"
                      : "bg-white hover:bg-gray-100 text-gray-600 hover:text-gray-900 border border-gray-200"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* Mobile search bar */}
          <div className="block md:hidden w-full pt-1">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search media..."
              className={`w-full px-3 py-1.5 rounded-xl border text-xs outline-none ${
                isDarkMode ? "bg-white/5 border-white/10 text-white" : "bg-white border-gray-200 text-gray-900"
              }`}
            />
          </div>
        </div>

        {/* Supabase Storage Meter & 4 Engineering Tips Status Bar */}
        <div
          className={`px-4 sm:px-6 py-2 border-b flex flex-wrap items-center justify-between gap-3 text-xs shrink-0 relative ${
            isDarkMode ? "bg-[#090b10] border-white/5" : "bg-white border-gray-100"
          }`}
        >
          {/* Storage Quota Progress */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-3 min-w-0 w-full sm:flex-1 sm:max-w-md">
            <div className={`flex items-center gap-1.5 shrink-0 ${isDarkMode ? "text-gray-300" : "text-gray-700"}`}>
              {stats.usingLocalFallback ? (
                <HardDrive className="w-3.5 h-3.5 text-pink-500" />
              ) : (
                <Cloud className="w-3.5 h-3.5 text-pink-500" />
              )}
              <span className={`font-semibold text-[11px] ${isDarkMode ? "text-gray-200" : "text-gray-900"}`}>
                {stats.usingLocalFallback ? "Local Media Cache:" : "Supabase Media Vault:"}
              </span>
            </div>

            <div className="flex-1 min-w-0 flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2 text-[10px]">
                <span className={`font-bold tabular-nums ${isDarkMode ? "text-gray-100" : "text-gray-900"}`}>
                  {statsLoading && stats.displayedUsedBytes === 0
                    ? "Calculating..."
                    : `${formatFileSize(stats.displayedUsedBytes)} / ${formatFileSize(stats.cloudMediaQuotaBytes)}`}
                </span>
                <span className={`font-mono font-bold shrink-0 ${
                  stats.status === "critical"
                    ? isDarkMode ? "text-rose-400" : "text-rose-600"
                    : stats.status === "warning"
                    ? isDarkMode ? "text-amber-400" : "text-amber-600"
                    : isDarkMode ? "text-emerald-400" : "text-emerald-700"
                }`}>
                  {stats.isOverQuota ? `${stats.rawPercent}% used (over quota)` : `${stats.cloudMediaPercent}% used`}
                </span>
              </div>
              <div className={`w-full h-1.5 rounded-full overflow-hidden ${isDarkMode ? "bg-white/10" : "bg-gray-200"}`}>
                <div
                  className={`h-full transition-all duration-300 rounded-full ${
                    stats.status === "critical"
                      ? "bg-rose-500"
                      : stats.status === "warning"
                      ? "bg-amber-400"
                      : "bg-gradient-to-r from-pink-500 to-rose-500"
                  }`}
                  style={{ width: `${stats.displayedUsedBytes > 0 ? Math.max(2, Math.min(100, stats.cloudMediaPercent)) : 0}%` }}
                />
              </div>
              {!stats.usingLocalFallback && stats.cloudMediaCount > allGalleryItems.length && (
                <button
                  type="button"
                  onClick={() => setShowStorageBreakdown(true)}
                  className={`text-left text-[10px] leading-tight cursor-pointer hover:underline ${
                    isDarkMode ? "text-gray-400" : "text-gray-600"
                  }`}
                >
                  Includes {stats.threeDMediaCount > 0 ? `${stats.threeDMediaCount} 3D model${stats.threeDMediaCount === 1 ? "" : "s"} & ` : ""}
                  {stats.cloudMediaCount} total cloud files ({allGalleryItems.length} shown here)
                </button>
              )}
            </div>
          </div>

          {/* Tips Badges & Actions */}
          <div className="flex items-center flex-wrap gap-2">
            {cleanupMessage && (
              <span className={`text-[11px] font-medium px-2.5 py-1 rounded-lg border ${
                isDarkMode
                  ? "text-emerald-400 bg-emerald-500/10 border-emerald-500/20"
                  : "text-emerald-700 bg-emerald-50 border-emerald-200"
              }`}>
                {cleanupMessage}
              </span>
            )}

            {/* Tip 1: Live WebP Optimization Indicator */}
            <div className="hidden sm:flex items-center gap-1 px-2.5 py-1 rounded-lg bg-pink-500/10 text-pink-500 border border-pink-500/20 text-[10px] font-bold">
              <Zap className="w-3 h-3" />
              <span>
                {stats.savedBytesViaCompression > 0
                  ? `Saved ${formatFileSize(stats.savedBytesViaCompression)}`
                  : "WebP Auto-Optimize"}
              </span>
            </div>

            {/* Tip 2: DB Text Badge */}
            <div className="hidden lg:flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-500/10 text-blue-500 border border-blue-500/20 text-[10px] font-bold">
              <Database className="w-3 h-3" />
              <span>DB Text: 0 MB Bucket</span>
            </div>

            {/* Clean Cache Button (Tip #3) */}
            <button
              onClick={handleCleanCache}
              disabled={isCleaning}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all cursor-pointer ${
                isDarkMode
                  ? "bg-white/5 hover:bg-white/10 text-gray-300 border border-white/10"
                  : "bg-gray-100 hover:bg-gray-200 text-gray-700 border border-gray-200"
              }`}
              title="Prune cached temporary files and optimize local memory"
            >
              <RefreshCw className={`w-3 h-3 ${isCleaning ? "animate-spin text-pink-400" : ""}`} />
              <span>{isCleaning ? "Cleaning..." : "Clean Cache"}</span>
            </button>

            {/* Storage Tips Details Button (Tip #4) */}
            <button
              onClick={() => setShowStorageBreakdown(!showStorageBreakdown)}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-400 border border-indigo-500/30 text-[11px] font-bold transition-all cursor-pointer"
            >
              <Info className="w-3 h-3" />
              <span>Storage Tips</span>
            </button>
          </div>

          {/* Storage Breakdown Popover */}
          <AnimatePresence>
            {showStorageBreakdown && (
              <motion.div
                initial={{ opacity: 0, y: -10, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -10, scale: 0.98 }}
                className={`absolute top-full left-4 sm:left-auto sm:right-6 mt-2 w-[calc(100%-2rem)] sm:w-96 rounded-2xl p-4 shadow-2xl z-50 border backdrop-blur-xl ${
                  isDarkMode ? "bg-[#111420]/95 border-white/10 text-white" : "bg-white/95 border-gray-200 text-gray-900"
                }`}
              >
                <div className={`flex items-center justify-between pb-3 mb-3 border-b ${isDarkMode ? "border-white/10" : "border-gray-200"}`}>
                  <div className="flex items-center gap-2">
                    <HardDrive className="w-4 h-4 text-pink-500" />
                    <h4 className="text-xs font-bold tracking-tight">Supabase Storage Engineering Tips</h4>
                  </div>
                  <button
                    onClick={() => setShowStorageBreakdown(false)}
                    className={`p-1 rounded-lg ${isDarkMode ? "hover:bg-white/10 text-gray-400 hover:text-white" : "hover:bg-gray-100 text-gray-500 hover:text-gray-900"}`}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="space-y-2.5 text-[11px]">
                  <div className="p-2.5 rounded-xl bg-pink-500/10 border border-pink-500/20">
                    <div className="flex items-center gap-1.5 font-bold text-pink-500 mb-0.5">
                      <Zap className="w-3.5 h-3.5" />
                      <span>1. Client-Side WebP Compression</span>
                    </div>
                    <p className={`text-[10px] leading-relaxed ${isDarkMode ? "text-gray-300" : "text-gray-700"}`}>
                      All uploaded photos and AI-generated artwork are converted to high-efficiency WebP, cutting file sizes by 80–90% without visible quality degradation.
                    </p>
                  </div>

                  <div className="p-2.5 rounded-xl bg-blue-500/10 border border-blue-500/20">
                    <div className="flex items-center gap-1.5 font-bold text-blue-500 mb-0.5">
                      <Database className="w-3.5 h-3.5" />
                      <span>2. Text & Code Database Isolation</span>
                    </div>
                    <p className={`text-[10px] leading-relaxed ${isDarkMode ? "text-gray-300" : "text-gray-700"}`}>
                      Code scripts, Markdown, and JSON data are stored separately from binary media, leaving 100% of the 1 GB bucket for media assets.
                    </p>
                  </div>

                  <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20">
                    <div className="flex items-center gap-1.5 font-bold text-emerald-600 mb-0.5">
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>3. Local Cache & Egress Bandwidth Shield</span>
                    </div>
                    <p className={`text-[10px] leading-relaxed ${isDarkMode ? "text-gray-300" : "text-gray-700"}`}>
                      Recent images are deduplicated in IndexedDB by SHA-256 hash so repeat viewings consume zero download bandwidth.
                    </p>
                  </div>

                  <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 space-y-1">
                    <div className="flex items-center gap-1.5 font-bold text-amber-600 mb-0.5">
                      <AlertCircle className="w-3.5 h-3.5" />
                      <span>4. Live Usage Breakdown</span>
                    </div>
                    <div className={`text-[10px] flex justify-between pt-0.5 ${isDarkMode ? "text-gray-300" : "text-gray-700"}`}>
                      <span>Shown in Gallery:</span>
                      <span className={`font-bold ${isDarkMode ? "text-white" : "text-gray-900"}`}>{allGalleryItems.length} items</span>
                    </div>
                    <div className={`text-[10px] flex justify-between ${isDarkMode ? "text-gray-300" : "text-gray-700"}`}>
                      <span>Cloud Chat Media ({stats.chatMediaCount}):</span>
                      <span className={`font-bold ${isDarkMode ? "text-white" : "text-gray-900"}`}>{formatFileSize(stats.chatMediaBytes)}</span>
                    </div>
                    {stats.threeDMediaCount > 0 && (
                      <div className={`text-[10px] flex justify-between ${isDarkMode ? "text-gray-300" : "text-gray-700"}`}>
                        <span>Cloud 3D Models ({stats.threeDMediaCount}):</span>
                        <span className={`font-bold ${isDarkMode ? "text-white" : "text-gray-900"}`}>{formatFileSize(stats.threeDMediaBytes)}</span>
                      </div>
                    )}
                    <div className={`text-[10px] flex justify-between ${isDarkMode ? "text-gray-300" : "text-gray-700"}`}>
                      <span>Local Cache ({stats.localCacheCount} records):</span>
                      <span className={`font-bold ${isDarkMode ? "text-white" : "text-gray-900"}`}>{formatFileSize(stats.localCacheBytes)}</span>
                    </div>
                    {stats.imagesStoreBytes > 0 && (
                      <div className={`text-[10px] flex justify-between ${isDarkMode ? "text-gray-400" : "text-gray-600"}`}>
                        <span>Legacy Base64 Cache:</span>
                        <span className="font-semibold">{formatFileSize(stats.imagesStoreBytes)} (Clean Cache removes)</span>
                      </div>
                    )}
                    {stats.duplicateRowsSkipped > 0 && (
                      <div className={`text-[10px] flex justify-between ${isDarkMode ? "text-gray-400" : "text-gray-600"}`}>
                        <span>Duplicate rows ignored:</span>
                        <span className="font-semibold">{stats.duplicateRowsSkipped}</span>
                      </div>
                    )}
                    <div className={`text-[10px] flex justify-between border-t pt-1 ${isDarkMode ? "border-white/10 text-gray-300" : "border-amber-500/20 text-gray-700"}`}>
                      <span>Local Cache Cap:</span>
                      <span className={`font-bold ${isDarkMode ? "text-white" : "text-gray-900"}`}>50 MB / 100 items</span>
                    </div>
                    <div className={`text-[10px] flex justify-between ${isDarkMode ? "text-gray-300" : "text-gray-700"}`}>
                      <span>Cloud Free Bucket:</span>
                      <span className={`font-bold ${isDarkMode ? "text-white" : "text-gray-900"}`}>{formatFileSize(stats.cloudMediaQuotaBytes)}</span>
                    </div>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Gallery Visual Grid */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 custom-scrollbar">
          {filteredItems.length === 0 ? (
            <div className="h-full min-h-[350px] flex flex-col items-center justify-center text-center p-6">
              <div className="w-16 h-16 rounded-3xl bg-pink-500/10 border border-pink-500/20 flex items-center justify-center mb-4 text-pink-400">
                <ImageIcon className="w-8 h-8 opacity-80" />
              </div>
              <h3 className="text-base font-bold mb-1">No media found</h3>
              <p className="text-xs text-gray-400 max-w-sm mb-4">
                {searchQuery
                  ? "No creations or uploads matched your search query."
                  : "Images and artwork generated in Adi AI or photos uploaded in your chats will automatically appear here."}
              </p>
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery("")}
                  className="px-4 py-2 rounded-xl text-xs font-semibold bg-pink-600 text-white hover:bg-pink-500 transition-colors"
                >
                  Clear Search
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3 sm:gap-4 pb-12">
              {filteredItems.map((item) => (
                <div
                  key={item.id}
                  className={`group relative rounded-2xl overflow-hidden border cursor-pointer flex flex-col transition-transform duration-150 hover:scale-[1.02] hover:shadow-xl ${
                    isDarkMode
                      ? "bg-[#11131a] border-white/10 hover:border-pink-500/50"
                      : "bg-white border-gray-200 hover:border-pink-400 shadow-sm"
                  }`}
                  onClick={() => setSelectedItem(item)}
                >
                  {/* Media Preview Box */}
                  <div className="aspect-square w-full relative bg-black/40 overflow-hidden flex items-center justify-center">
                    <GalleryMediaPreview item={item} />

                    {/* Source Badge */}
                    <div className="absolute top-2 left-2 z-10 flex gap-1">
                      {item.source === "generated" ? (
                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-md bg-pink-600/90 text-white backdrop-blur-xs shadow-xs flex items-center gap-1">
                          <Sparkles className="w-2.5 h-2.5" /> AI
                        </span>
                      ) : (
                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-md bg-black/60 text-gray-300 backdrop-blur-xs shadow-xs">
                          Upload
                        </span>
                      )}
                    </div>

                    {/* Hover Quick Action Buttons */}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex flex-col justify-end p-2.5 text-white">
                      <p className="text-[11px] font-semibold line-clamp-2 leading-tight drop-shadow-md">
                        {item.prompt || item.title}
                      </p>
                      <div className="flex items-center justify-between mt-2 pt-1.5 border-t border-white/20">
                        <span className="text-[9px] text-gray-300 truncate max-w-[90px]">
                          {item.sessionTitle}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleCopyUrl(item);
                            }}
                            className="p-1 rounded-md bg-white/20 hover:bg-white/30 text-white transition-colors"
                            title="Copy Link"
                          >
                            {isCopied === item.id ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDownload(item);
                            }}
                            className="p-1 rounded-md bg-white/20 hover:bg-white/30 text-white transition-colors"
                            title="Download"
                          >
                            <Download className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Card Bottom Meta */}
                  <div className="p-2.5">
                    <h4 className="text-xs font-semibold truncate leading-tight">
                      {item.title}
                    </h4>
                    <p className="text-[10px] text-gray-400 truncate mt-0.5">
                      {item.sessionTitle}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Lightbox / High-Res Inspection Modal */}
        <AnimatePresence>
          {selectedItem && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-[140] bg-black/90 backdrop-blur-md flex flex-col items-center justify-center p-3 sm:p-6"
              onClick={() => {
                setSelectedItem(null);
                setIsZoomed(false);
              }}
            >
              <div
                className="relative max-w-5xl w-full max-h-[92vh] flex flex-col rounded-3xl overflow-hidden bg-[#0d1017] border border-white/10 shadow-2xl"
                onClick={(e) => e.stopPropagation()}
              >
                {/* Lightbox Header */}
                <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between shrink-0 bg-[#12141f]">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-pink-500/20 text-pink-400 border border-pink-500/30">
                      {selectedItem.source === "generated" ? "AI Creation" : "Uploaded Media"}
                    </span>
                    <h3 className="text-sm font-bold truncate max-w-sm sm:max-w-md">
                      {selectedItem.title}
                    </h3>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => handleCopyUrl(selectedItem)}
                      className="p-2 rounded-xl border border-white/10 hover:bg-white/10 text-gray-300 hover:text-white transition-colors"
                      title="Copy Link"
                    >
                      {isCopied === selectedItem.id ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                    </button>
                    <button
                      onClick={() => handleDownload(selectedItem)}
                      className="p-2 rounded-xl border border-white/10 hover:bg-white/10 text-gray-300 hover:text-white transition-colors"
                      title="Download"
                    >
                      <Download className="w-4 h-4" />
                    </button>
                    {onUseInChat && selectedItem.type === "image" && (
                      <button
                        onClick={() => {
                          onUseInChat(selectedItem.url);
                          setSelectedItem(null);
                          onClose();
                        }}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-pink-600 hover:bg-pink-500 text-white shadow-md transition-colors"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Use in Chat</span>
                      </button>
                    )}
                    <button
                      onClick={() => {
                        setSelectedItem(null);
                        setIsZoomed(false);
                      }}
                      className="p-2 rounded-xl border border-white/10 hover:bg-white/10 text-gray-300 hover:text-white transition-colors"
                      title="Close (Esc)"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Lightbox Media Viewport */}
                <div className="flex-1 overflow-auto flex items-center justify-center p-4 bg-black/50 min-h-[300px] max-h-[65vh]">
                  <GalleryLightboxMedia
                    item={selectedItem}
                    isZoomed={isZoomed}
                    onToggleZoom={() => setIsZoomed(!isZoomed)}
                  />
                </div>

                {/* Lightbox Footer Details */}
                <div className="px-5 py-3 border-t border-white/10 bg-[#12141f] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <p className="text-gray-300 font-medium line-clamp-2">
                      <span className="text-pink-400 font-bold mr-1">Prompt:</span>
                      {selectedItem.prompt || "No prompt metadata"}
                    </p>
                    <p className="text-gray-500 text-[11px] mt-0.5">
                      Origin: <span className="text-gray-300 font-semibold">{selectedItem.sessionTitle}</span> • {new Date(selectedItem.timestamp).toLocaleString()}
                    </p>
                  </div>

                  {onOpenSession && (
                    <button
                      onClick={() => {
                        onOpenSession(selectedItem.sessionId);
                        setSelectedItem(null);
                        onClose();
                      }}
                      className="flex items-center gap-1 text-xs font-semibold text-blue-400 hover:text-blue-300 transition-colors shrink-0"
                    >
                      <span>Jump to conversation</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </AnimatePresence>
  );
};
