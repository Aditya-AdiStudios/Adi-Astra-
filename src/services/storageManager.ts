import { compressAndOptimizeImage, formatFileSize } from "../utils/fileValidation";
import {
  cacheMediaBlobDeduped,
  getIndexedDbMediaUsage,
  runFullCacheCleanup,
  CacheCleanupResult,
} from "./indexedDBCache";
import { uploadMediaToSupabaseStorage, isSupabaseConfigured } from "./supabase";
import { dataUrlToBlobFast, downscaleImageToBlob, DEFAULT_IMAGE_MAX_EDGE, DEFAULT_IMAGE_QUALITY, DEFAULT_TARGET_MAX_BYTES } from "./mediaHash";
import { useState, useEffect, useCallback } from "react";
import { apiFetch } from "../config/api";

export interface StorageStats {
  cloudMediaBytes: number;
  displayedUsedBytes: number;
  cloudMediaQuotaBytes: number;
  cloudMediaPercent: number; // 0..100 clamped for progress bar
  rawPercent: number; // un-clamped real percentage (may exceed 100 if over quota)
  isOverQuota: boolean;
  usingLocalFallback: boolean;
  cloudMediaCount: number;
  chatMediaBytes: number;
  chatMediaCount: number;
  threeDMediaBytes: number;
  threeDMediaCount: number;
  duplicateRowsSkipped: number;
  databaseMessageCount: number;
  estimatedDbBytes: number;
  localCacheBytes: number;
  localCacheCount: number;
  mediaStoreBytes: number;
  imagesStoreBytes: number;
  savedBytesViaCompression: number;
  status: "healthy" | "warning" | "critical";
  isSupabaseConnected: boolean;
}

// Real Supabase free-tier storage bucket limit (1 GB = 1,000 MB).
// Server's /api/supabase/bridge/storage-stats `globalBucketQuotaBytes` overrides this when returned.
export const GLOBAL_SUPABASE_BUCKET_LIMIT_BYTES = 1000 * 1024 * 1024; // 1 GB
export const DEFAULT_USER_QUOTA_BYTES = GLOBAL_SUPABASE_BUCKET_LIMIT_BYTES;

// Track session-level saved bytes from client-side WebP compression
let sessionSavedBytes = 0;

/**
 * 1. CLIENT-SIDE IMAGE COMPRESSION
 * Converts user uploads or generated base64 PNGs into high-efficiency WebP/JPEG images
 * (longest edge <= 1600px, quality 0.82, target <= 500 KB).
 */
export async function optimizeImageForStorage(
  input: File | Blob | string,
  options: {
    maxWidth?: number;
    maxHeight?: number;
    quality?: number;
    preferredFormat?: "image/webp" | "image/jpeg" | "image/png";
    targetMaxBytes?: number;
    includeDataUrl?: boolean;
  } = {}
): Promise<{
  blob: Blob;
  dataUrl: string;
  width: number;
  height: number;
  originalSize: number;
  compressedSize: number;
  savingsBytes: number;
  savingsPercent: number;
}> {
  let blobInput: Blob;
  let originalSize = 0;

  if (typeof input === "string") {
    if (input.startsWith("data:")) {
      blobInput = dataUrlToBlobFast(input);
      originalSize = blobInput.size;
    } else {
      blobInput = new Blob([input], { type: "image/png" });
      originalSize = blobInput.size;
    }
  } else {
    blobInput = input;
    originalSize = input.size;
  }

  const maxEdge = Math.max(options.maxWidth || DEFAULT_IMAGE_MAX_EDGE, options.maxHeight || DEFAULT_IMAGE_MAX_EDGE);

  if (options.includeDataUrl === false) {
    const opt = await downscaleImageToBlob(blobInput, {
      maxEdge,
      quality: options.quality ?? DEFAULT_IMAGE_QUALITY,
      targetMaxBytes: options.targetMaxBytes ?? DEFAULT_TARGET_MAX_BYTES,
      preferredFormat: options.preferredFormat === "image/jpeg" ? "image/jpeg" : "image/webp",
    });
    const savingsBytes = Math.max(0, originalSize - opt.compressedSize);
    const savingsPercent = originalSize > 0 ? Math.round((savingsBytes / originalSize) * 100) : 0;
    sessionSavedBytes += savingsBytes;
    return {
      blob: opt.blob,
      dataUrl: "",
      width: opt.width,
      height: opt.height,
      originalSize,
      compressedSize: opt.compressedSize,
      savingsBytes,
      savingsPercent,
    };
  }

  const opt = await compressAndOptimizeImage(blobInput, {
    maxWidth: options.maxWidth || DEFAULT_IMAGE_MAX_EDGE,
    maxHeight: options.maxHeight || DEFAULT_IMAGE_MAX_EDGE,
    quality: options.quality ?? DEFAULT_IMAGE_QUALITY,
    preferredFormat: options.preferredFormat || "image/webp",
    targetMaxBytes: options.targetMaxBytes ?? DEFAULT_TARGET_MAX_BYTES,
    includeDataUrl: options.includeDataUrl ?? true,
  });

  const savingsBytes = Math.max(0, originalSize - opt.compressedSize);
  const savingsPercent = originalSize > 0 ? Math.round((savingsBytes / originalSize) * 100) : 0;
  sessionSavedBytes += savingsBytes;

  return {
    blob: opt.blob,
    dataUrl: opt.dataUrl,
    width: opt.width,
    height: opt.height,
    originalSize,
    compressedSize: opt.compressedSize,
    savingsBytes,
    savingsPercent,
  };
}

/**
 * 2. DATABASE VS STORAGE BUCKET ROUTING
 */
export function isDatabaseEligible(fileName: string, mimeType?: string): boolean {
  const ext = fileName && fileName.includes(".") ? fileName.split(".").pop()?.toLowerCase() || "" : "";
  const codeAndDocExts = [
    "ts", "tsx", "js", "jsx", "py", "html", "css", "scss", "json", "csv", "sql",
    "md", "txt", "xml", "yaml", "yml", "sh", "java", "c", "cpp", "rs", "go", "php", "env"
  ];
  if (codeAndDocExts.includes(ext)) return true;
  if (mimeType && (mimeType.startsWith("text/") || mimeType.includes("json") || mimeType.includes("javascript"))) {
    return true;
  }
  return false;
}

/**
 * 3. LOCAL CACHE ESTIMATION & FULL CLEANUP
 * Measures IndexedDB media bytes directly when available, falling back to navigator.storage.estimate().
 */
export async function getLocalCacheSize(): Promise<number> {
  try {
    const usage = await getIndexedDbMediaUsage();
    return usage.bytes;
  } catch {}
  return 0;
}

/**
 * Full "Clean Cache": removes duplicates, unreferenced media, expired entries,
 * legacy `images_cache` base64 copies, and redundant Cache Storage entries.
 * Never deletes any item referenced by a saved session.
 */
export async function cleanTemporaryMediaCache(maxAgeDays: number = 14): Promise<CacheCleanupResult> {
  try {
    return await runFullCacheCleanup(maxAgeDays);
  } catch (err) {
    console.warn("[StorageManager] Cache cleanup error:", err);
    return {
      deletedCount: 0,
      freedBytes: 0,
      duplicatesRemoved: 0,
      unreferencedRemoved: 0,
      expiredRemoved: 0,
      legacyImagesRemoved: 0,
      cacheStorageEntriesRemoved: 0,
      cacheStorageFreedBytes: 0,
      beforeBytes: 0,
      afterBytes: 0,
    };
  }
}

/**
 * 4. SINGLE-COPY GENERATED IMAGE PERSISTENCE
 * Downscales to WebP (<=1600px, quality 0.82, <=500 KB), stores ONCE as a content-hashed Blob
 * in IndexedDB `media_cache` (no duplicate `images_cache` base64 write!), and uploads to
 * Supabase Storage when configured. Returns either the remote http(s) URL or `idb-media:sha256:<hex>`.
 */
export async function persistGeneratedImageToSupabase(
  dataUrlOrBlob: string | Blob,
  messageId: string,
  imageIndex: number,
  userId: string,
  prompt?: string
): Promise<{ downloadURL: string; storagePath?: string; savedBytes: number; mediaId?: string }> {
  let downloadURL = "";
  let storagePath = "";
  let savedBytes = 0;
  let mediaId = "";

  try {
    // 1. Optimize to compact WebP/JPEG Blob (no redundant base64 copy created!)
    const opt = await optimizeImageForStorage(dataUrlOrBlob, {
      preferredFormat: "image/webp",
      quality: DEFAULT_IMAGE_QUALITY,
      maxWidth: DEFAULT_IMAGE_MAX_EDGE,
      maxHeight: DEFAULT_IMAGE_MAX_EDGE,
      targetMaxBytes: DEFAULT_TARGET_MAX_BYTES,
      includeDataUrl: false,
    });
    savedBytes = opt.savingsBytes;

    // 2. Store ONCE in `media_cache` keyed by SHA-256 content hash
    const alias = `${messageId}_${imageIndex}`;
    const stored = await cacheMediaBlobDeduped(opt.blob, {
      mimeType: opt.blob.type || "image/webp",
      alias,
      prompt,
      width: opt.width,
      height: opt.height,
    });
    mediaId = stored.mediaId;
    downloadURL = stored.ref; // Lightweight `idb-media:sha256:<hex>` reference

    // 3. Upload to Supabase Storage bucket if configured
    if (isSupabaseConfigured() && userId) {
      const ext = opt.blob.type === "image/jpeg" ? "jpg" : "webp";
      const fileName = `generated_${stored.mediaId.replace("sha256:", "").slice(0, 16)}.${ext}`;
      const supaResult = await uploadMediaToSupabaseStorage(
        opt.blob,
        fileName,
        opt.blob.type || "image/webp",
        userId,
        {
          mediaId: stored.mediaId,
          messageId,
          imageIndex,
          prompt,
          source: "ai_generated",
          optimized: true,
          originalSize: opt.originalSize,
          compressedSize: opt.compressedSize,
        }
      );

      if (supaResult?.publicUrl) {
        downloadURL = supaResult.publicUrl;
        storagePath = supaResult.storagePath;
        // Attach the remote http(s) URL to the single existing `media_cache` record
        cacheMediaBlobDeduped(opt.blob, {
          mimeType: opt.blob.type || "image/webp",
          downloadURL: supaResult.publicUrl,
          alias,
          skipEviction: true,
        }).catch(() => {});
      }
    }
  } catch (err) {
    console.warn("[StorageManager] Generated image persistence notice:", err);
  }

  return { downloadURL, storagePath, savedBytes, mediaId };
}

/**
 * Unified storage statistics aggregator for UI meters.
 * Always computes percentage from the exact same `displayedUsedBytes` and `quotaBytes`
 * values shown to the user (fixes the "151 MB / 15 MB · 0% used" mismatch bug).
 */
export async function fetchStorageStats(userId?: string): Promise<StorageStats> {
  let cloudMediaBytes = 0;
  let cloudMediaCount = 0;
  let chatMediaBytes = 0;
  let chatMediaCount = 0;
  let threeDMediaBytes = 0;
  let threeDMediaCount = 0;
  let duplicateRowsSkipped = 0;
  let databaseMessageCount = 0;
  let estimatedDbBytes = 0;
  let quotaBytes = GLOBAL_SUPABASE_BUCKET_LIMIT_BYTES;
  const isSupabase = isSupabaseConfigured();

  // 1. Fetch verified stats & real bucket limit from server bridge
  if (userId) {
    try {
      const token = localStorage.getItem("adi_firebase_token") || "";
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (token) headers["Authorization"] = `Bearer ${token}`;

      const res = await apiFetch(`/api/supabase/bridge/storage-stats?userId=${encodeURIComponent(userId)}`, {
        headers,
      });
      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          cloudMediaBytes = Math.max(0, Number(data.cloudMediaBytes) || 0);
          cloudMediaCount = Math.max(0, Number(data.cloudMediaCount) || 0);
          chatMediaBytes = Math.max(0, Number(data.chatMediaBytes ?? cloudMediaBytes) || 0);
          chatMediaCount = Math.max(0, Number(data.chatMediaCount ?? cloudMediaCount) || 0);
          threeDMediaBytes = Math.max(0, Number(data.threeDMediaBytes) || 0);
          threeDMediaCount = Math.max(0, Number(data.threeDMediaCount) || 0);
          duplicateRowsSkipped = Math.max(0, Number(data.duplicateRowsSkipped) || 0);
          databaseMessageCount = Math.max(0, Number(data.databaseMessageCount) || 0);
          estimatedDbBytes = Math.max(0, Number(data.estimatedDbBytes) || 0);
          const serverQuota = Number(data.globalBucketQuotaBytes);
          if (Number.isFinite(serverQuota) && serverQuota > 0) {
            quotaBytes = serverQuota;
          }
        }
      }
    } catch {}
  }

  // 2. Measure actual local IndexedDB cache usage
  let localCacheBytes = 0;
  let localCacheCount = 0;
  let mediaStoreBytes = 0;
  let imagesStoreBytes = 0;
  try {
    const usage = await getIndexedDbMediaUsage();
    localCacheBytes = usage.bytes;
    localCacheCount = usage.count;
    mediaStoreBytes = usage.mediaStoreBytes;
    imagesStoreBytes = usage.imagesStoreBytes;
  } catch {}

  if (databaseMessageCount === 0) {
    try {
      const raw = localStorage.getItem("adi_chat_sessions_v1");
      if (raw) {
        estimatedDbBytes = raw.length;
        databaseMessageCount = Math.max(1, Math.round(raw.length / 500));
      }
    } catch {}
  }

  const usingLocalFallback = cloudMediaBytes <= 0 && localCacheBytes > 0;
  const displayedUsedBytes = cloudMediaBytes > 0 ? cloudMediaBytes : localCacheBytes;
  const rawPercent = quotaBytes > 0 ? (displayedUsedBytes / quotaBytes) * 100 : 0;
  const clampedPercent = Math.min(100, Math.max(0, rawPercent));
  const roundedPercent = clampedPercent > 0 && clampedPercent < 1 ? Number(clampedPercent.toFixed(1)) : Math.round(clampedPercent);
  const roundedRawPercent = rawPercent > 0 && rawPercent < 1 ? Number(rawPercent.toFixed(1)) : Math.round(rawPercent);
  const isOverQuota = rawPercent > 100;
  const status: "healthy" | "warning" | "critical" =
    isOverQuota || rawPercent >= 90 ? "critical" : rawPercent >= 70 ? "warning" : "healthy";

  return {
    cloudMediaBytes,
    displayedUsedBytes,
    cloudMediaQuotaBytes: quotaBytes,
    cloudMediaPercent: roundedPercent,
    rawPercent: roundedRawPercent,
    isOverQuota,
    usingLocalFallback,
    cloudMediaCount,
    chatMediaBytes,
    chatMediaCount,
    threeDMediaBytes,
    threeDMediaCount,
    duplicateRowsSkipped,
    databaseMessageCount,
    estimatedDbBytes,
    localCacheBytes,
    localCacheCount,
    mediaStoreBytes,
    imagesStoreBytes,
    savedBytesViaCompression: sessionSavedBytes,
    status,
    isSupabaseConnected: isSupabase,
  };
}

/**
 * React hook to track storage usage on-demand without background polling
 */
export function useStorageStats(userId?: string, enabled: boolean = true) {
  const [stats, setStats] = useState<StorageStats>({
    cloudMediaBytes: 0,
    displayedUsedBytes: 0,
    cloudMediaQuotaBytes: GLOBAL_SUPABASE_BUCKET_LIMIT_BYTES,
    cloudMediaPercent: 0,
    rawPercent: 0,
    isOverQuota: false,
    usingLocalFallback: false,
    cloudMediaCount: 0,
    chatMediaBytes: 0,
    chatMediaCount: 0,
    threeDMediaBytes: 0,
    threeDMediaCount: 0,
    duplicateRowsSkipped: 0,
    databaseMessageCount: 0,
    estimatedDbBytes: 0,
    localCacheBytes: 0,
    localCacheCount: 0,
    mediaStoreBytes: 0,
    imagesStoreBytes: 0,
    savedBytesViaCompression: sessionSavedBytes,
    status: "healthy",
    isSupabaseConnected: false,
  });
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    setLoading(true);
    try {
      const s = await fetchStorageStats(userId);
      setStats(s);
    } finally {
      setLoading(false);
    }
  }, [userId, enabled]);

  useEffect(() => {
    if (enabled) {
      refresh();
    }
  }, [refresh, enabled]);

  return { stats, loading, refresh };
}
