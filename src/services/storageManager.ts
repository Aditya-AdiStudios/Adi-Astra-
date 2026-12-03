import { compressAndOptimizeImage, formatFileSize } from "../utils/fileValidation";
import { cacheMediaBlob, cacheGeneratedImage, getDB } from "./indexedDBCache";
import { uploadMediaToSupabaseStorage, isSupabaseConfigured, deleteMediaFromSupabase } from "./supabase";
import { useState, useEffect, useCallback } from "react";
import { apiFetch } from "../config/api";

export interface StorageStats {
  cloudMediaBytes: number;
  cloudMediaQuotaBytes: number;
  cloudMediaPercent: number;
  cloudMediaCount: number;
  databaseMessageCount: number;
  estimatedDbBytes: number;
  localCacheBytes: number;
  savedBytesViaCompression: number;
  status: "healthy" | "warning" | "critical";
  isSupabaseConnected: boolean;
}

// Default per-user quota allocation for Supabase free tier (15 MB per user out of 1000 MB bucket)
export const DEFAULT_USER_QUOTA_BYTES = 15 * 1024 * 1024; // 15 MB
export const GLOBAL_SUPABASE_BUCKET_LIMIT_BYTES = 1000 * 1024 * 1024; // 1 GB (1,000 MB)

// Track session-level saved bytes from client-side WebP compression
let sessionSavedBytes = 0;

/**
 * 1. CLIENT-SIDE IMAGE COMPRESSION (Engineering Tip #1)
 * Converts user uploads or generated base64 PNGs into high-efficiency WebP/compressed images
 * before sending to Supabase or IndexedDB, reducing payload sizes by 80-90%.
 */
export async function optimizeImageForStorage(
  input: File | Blob | string,
  options: {
    maxWidth?: number;
    maxHeight?: number;
    quality?: number;
    preferredFormat?: "image/webp" | "image/jpeg" | "image/png";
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
      const parts = input.split(",");
      const mime = parts[0].match(/:(.*?);/)?.[1] || "image/png";
      const bstr = atob(parts[1]);
      let n = bstr.length;
      const u8arr = new Uint8Array(n);
      while (n--) {
        u8arr[n] = bstr.charCodeAt(n);
      }
      blobInput = new Blob([u8arr], { type: mime });
      originalSize = blobInput.size;
    } else {
      // URL or raw string
      blobInput = new Blob([input], { type: "image/png" });
      originalSize = blobInput.size;
    }
  } else {
    blobInput = input;
    originalSize = input.size;
  }

  // Optimize using WebP with fallback to high-quality JPEG
  const opt = await compressAndOptimizeImage(blobInput, {
    maxWidth: options.maxWidth || 1600,
    maxHeight: options.maxHeight || 1600,
    quality: options.quality || 0.82,
    preferredFormat: options.preferredFormat || "image/webp",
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
 * 2. DATABASE VS STORAGE BUCKET ROUTING (Engineering Tip #2)
 * Determines whether an asset should be stored directly in PostgreSQL database columns
 * (using the 500 MB database free quota) or in the Supabase Storage Bucket.
 * Code, Markdown, JSON, and scripts use 0 MB of bucket quota!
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
 * 3. LOCAL CACHE ESTIMATION & AUTO-CLEANUP (Engineering Tip #3)
 * Uses high-performance native browser storage estimation without blocking main thread.
 */
export async function getLocalCacheSize(): Promise<number> {
  if (typeof navigator !== "undefined" && navigator.storage && navigator.storage.estimate) {
    try {
      const est = await navigator.storage.estimate();
      return est.usage || 0;
    } catch {}
  }
  return 0;
}

/**
 * Prunes temporary cached media older than maxAgeDays (default 14 days)
 * or clears orphaned base64 strings to reclaim browser memory.
 */
export async function cleanTemporaryMediaCache(maxAgeDays: number = 14): Promise<{ deletedCount: number; freedBytes: number }> {
  try {
    const db = await getDB();
    const cutoff = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;
    let deletedCount = 0;
    let freedBytes = 0;

    const pruneStore = (storeName: string, timeProp: string, sizeProp?: string): Promise<void> => {
      return new Promise((resolve) => {
        try {
          if (!db.objectStoreNames.contains(storeName)) return resolve();
          const tx = db.transaction(storeName, "readwrite");
          const store = tx.objectStore(storeName);
          const req = store.openCursor();
          req.onsuccess = (e) => {
            const cursor = (e.target as IDBRequest<IDBCursorWithValue>).result;
            if (cursor) {
              const val = cursor.value;
              const timestamp = val[timeProp] || 0;
              if (timestamp < cutoff) {
                if (val.blob instanceof Blob) freedBytes += val.blob.size;
                else if (val.dataUrl) freedBytes += val.dataUrl.length;
                cursor.delete();
                deletedCount++;
              }
              cursor.continue();
            } else {
              resolve();
            }
          };
          req.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
    };

    await pruneStore("images_cache", "createdAt");
    await pruneStore("media_cache", "cachedAt");

    return { deletedCount, freedBytes };
  } catch (err) {
    console.warn("[StorageManager] Cache cleanup error:", err);
    return { deletedCount: 0, freedBytes: 0 };
  }
}

/**
 * 4. SUPABASE INGESTION FOR GENERATED IMAGES
 * Compresses generated image, uploads to Supabase Storage bucket, and caches in IndexedDB.
 */
export async function persistGeneratedImageToSupabase(
  dataUrlOrBlob: string | Blob,
  messageId: string,
  imageIndex: number,
  userId: string,
  prompt?: string
): Promise<{ downloadURL: string; storagePath?: string; savedBytes: number }> {
  let downloadURL = typeof dataUrlOrBlob === "string" ? dataUrlOrBlob : "";
  let storagePath = "";
  let savedBytes = 0;

  try {
    // 1. Optimize using client-side WebP compression (Tip #1)
    const opt = await optimizeImageForStorage(dataUrlOrBlob, {
      preferredFormat: "image/webp",
      quality: 0.82,
      maxWidth: 1600,
    });
    savedBytes = opt.savingsBytes;

    // 2. Cache in IndexedDB for instant offline access and 0 egress bandwidth cost (Tip #3)
    const cacheKey = `${messageId}_${imageIndex}`;
    await cacheGeneratedImage(cacheKey, opt.dataUrl, prompt);
    await cacheMediaBlob(cacheKey, opt.blob, "image/webp", opt.dataUrl);

    // 3. Upload to Supabase Storage bucket if configured
    if (isSupabaseConfigured() && userId) {
      const fileName = `generated_${messageId}_${imageIndex}.webp`;
      const supaResult = await uploadMediaToSupabaseStorage(
        opt.blob,
        fileName,
        "image/webp",
        userId,
        {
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
      }
    } else {
      downloadURL = opt.dataUrl;
    }
  } catch (err) {
    console.warn("[StorageManager] Generated image persistence notice:", err);
  }

  return { downloadURL, storagePath, savedBytes };
}

/**
 * Unified storage statistics aggregator for UI meters (Tip #4)
 */
export async function fetchStorageStats(userId?: string): Promise<StorageStats> {
  let cloudMediaBytes = 0;
  let cloudMediaCount = 0;
  let databaseMessageCount = 0;
  let estimatedDbBytes = 0;
  const isSupabase = isSupabaseConfigured();

  // 1. Attempt to fetch verified stats from server bridge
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
          cloudMediaBytes = data.cloudMediaBytes || 0;
          cloudMediaCount = data.cloudMediaCount || 0;
          databaseMessageCount = data.databaseMessageCount || 0;
          estimatedDbBytes = data.estimatedDbBytes || 0;
        }
      }
    } catch {}
  }

  // 2. Measure local IndexedDB cache
  const localCacheBytes = await getLocalCacheSize();

  // Lightweight local estimation without heavy synchronous JSON parsing
  if (databaseMessageCount === 0) {
    try {
      const raw = localStorage.getItem("adi_chat_sessions_v1");
      if (raw) {
        estimatedDbBytes = raw.length;
        databaseMessageCount = Math.max(1, Math.round(raw.length / 500));
      }
    } catch {}
  }

  const quota = DEFAULT_USER_QUOTA_BYTES;
  const percent = Math.min(100, Math.round((cloudMediaBytes / quota) * 100));
  const status: "healthy" | "warning" | "critical" = percent >= 90 ? "critical" : percent >= 70 ? "warning" : "healthy";

  return {
    cloudMediaBytes,
    cloudMediaQuotaBytes: quota,
    cloudMediaPercent: percent,
    cloudMediaCount,
    databaseMessageCount,
    estimatedDbBytes,
    localCacheBytes,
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
    cloudMediaQuotaBytes: DEFAULT_USER_QUOTA_BYTES,
    cloudMediaPercent: 0,
    cloudMediaCount: 0,
    databaseMessageCount: 0,
    estimatedDbBytes: 0,
    localCacheBytes: 0,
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
