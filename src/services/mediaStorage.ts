import { ref as storageRef, uploadBytesResumable, getDownloadURL } from "firebase/storage";
import { storage, auth, ensureFirebaseAuth } from "./firebase";
import { cacheMediaBlob, cacheMediaBlobDeduped, getCachedMediaBlob } from "./indexedDBCache";
import {
  dataUrlToBlobFast,
  downscaleImageToBlob,
  createThumbnailBlob,
  DEFAULT_IMAGE_MAX_EDGE,
  DEFAULT_IMAGE_QUALITY,
  DEFAULT_TARGET_MAX_BYTES,
  isIdbMediaRef,
  toIdbMediaRef,
} from "./mediaHash";
import { MediaMetadata, Message, ChatSession } from "../types";
import { validateFile, compressAndOptimizeImage, formatFileSize } from "../utils/fileValidation";
import { resolveApiUrl } from "../config/api";

export interface UploadMediaOptions {
  userId?: string;
  conversationId?: string;
  type?: "image" | "video" | "audio" | "file";
  fileName?: string;
  width?: number;
  height?: number;
  onProgress?: (progressPercent: number) => void;
}

/**
 * Converts a data URL / base64 string to a standard binary Blob.
 */
export function dataUrlToBlob(dataUrl: string): Blob {
  return dataUrlToBlobFast(dataUrl);
}

/**
 * Converts a Blob to a data URL string if needed.
 */
export async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/**
 * Determines file extension from mime type.
 */
function getExtensionFromMime(mime: string, fallbackName?: string): string {
  if (fallbackName && fallbackName.includes(".")) {
    const ext = fallbackName.split(".").pop();
    if (ext && ext.length <= 5) return ext.toLowerCase();
  }

  const m = (mime || "").toLowerCase();
  if (m.includes("png")) return "png";
  if (m.includes("webp")) return "webp";
  if (m.includes("jpeg") || m.includes("jpg")) return "jpg";
  if (m.includes("gif")) return "gif";
  if (m.includes("svg")) return "svg";
  if (m.includes("mp4")) return "mp4";
  if (m.includes("webm")) return "webm";
  if (m.includes("quicktime")) return "mov";
  if (m.includes("mpeg") || m.includes("mp3")) return "mp3";
  if (m.includes("wav")) return "wav";
  if (m.includes("ogg")) return "ogg";
  if (m.includes("pdf")) return "pdf";
  return "bin";
}

/**
 * Determines media type from mime string.
 */
export function getMediaTypeFromMime(mime: string): "image" | "video" | "audio" | "file" {
  const m = (mime || "").toLowerCase();
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("video/")) return "video";
  if (m.startsWith("audio/")) return "audio";
  return "file";
}

/**
 * Fallback upload to backend server proxy route if direct client storage encounters issues.
 */
async function uploadViaBackendProxy(
  blob: Blob,
  fileName: string,
  userId: string,
  onProgress?: (pct: number) => void
): Promise<{ downloadURL: string; storagePath: string }> {
  const dataUrl = await blobToDataUrl(blob);
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", resolveApiUrl("/api/media/upload"));
    xhr.setRequestHeader("Content-Type", "application/json");
    xhr.timeout = 12000; // 12-second timeout to prevent stalling

    if (onProgress && xhr.upload) {
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) {
          const pct = Math.round((event.loaded / event.total) * 100);
          onProgress(pct);
        }
      };
    }

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const res = JSON.parse(xhr.responseText);
          resolve({
            downloadURL: res.downloadURL || res.url,
            storagePath: res.storagePath || `users/${userId}/media/${fileName}`
          });
        } catch {
          reject(new Error("Invalid backend media upload response"));
        }
      } else {
        reject(new Error(`Server media upload failed: ${xhr.status} ${xhr.statusText}`));
      }
    };

    xhr.ontimeout = () => {
      reject(new Error("Backend media upload timed out, using instant local memory"));
    };

    xhr.onerror = () => reject(new Error("Network error during backend media upload"));

    xhr.send(JSON.stringify({
      fileData: dataUrl,
      fileName,
      mimeType: blob.type,
      userId
    }));
  });
}

/**
 * Uploads a native File or binary Blob directly with progress tracking and persistent caching.
 */
export async function uploadMediaFile(
  fileOrBlob: File | Blob,
  options: UploadMediaOptions = {}
): Promise<MediaMetadata> {
  // Validate file integrity, mime type, and security constraints
  const validation = validateFile(fileOrBlob, {
    maxSizeMB: 80
  });
  if (!validation.valid) {
    throw new Error(validation.error || "File validation failed");
  }

  const uid = options.userId || auth.currentUser?.uid || "guest_user";
  const rawMimeType = fileOrBlob.type || validation.normalizedMime || "application/octet-stream";
  const type = options.type || getMediaTypeFromMime(rawMimeType);

  // Downscale images in browser: longest edge 1600px, WebP quality 0.82 (fallback JPEG), target <= 500 KB
  let activeBlob: Blob = fileOrBlob;
  let finalWidth = options.width;
  let finalHeight = options.height;

  if (type === "image" && !rawMimeType.includes("svg")) {
    try {
      const opt = await downscaleImageToBlob(fileOrBlob, {
        maxEdge: DEFAULT_IMAGE_MAX_EDGE,
        quality: DEFAULT_IMAGE_QUALITY,
        targetMaxBytes: DEFAULT_TARGET_MAX_BYTES,
      });
      activeBlob = opt.blob;
      finalWidth = opt.width || finalWidth;
      finalHeight = opt.height || finalHeight;
    } catch (optErr) {
      console.warn("[MediaStorage] Image auto-optimization notice, using original blob:", optErr);
    }
  }

  const mimeType = activeBlob.type || rawMimeType;
  const ext = getExtensionFromMime(mimeType, options.fileName);

  // Report upload initiation
  if (options.onProgress) options.onProgress(30);

  // 1. Compute SHA-256 content hash & store ONCE as a Blob (+ 256px thumbnail) in IndexedDB `media_cache`
  let mediaId: string = crypto.randomUUID();
  let localRef = "";
  let thumbBlob: Blob | null = null;
  if (type === "image" && !mimeType.includes("svg")) {
    thumbBlob = await createThumbnailBlob(activeBlob);
  }

  try {
    const stored = await cacheMediaBlobDeduped(activeBlob, {
      mimeType,
      width: finalWidth,
      height: finalHeight,
      thumbnailBlob: thumbBlob,
    });
    mediaId = stored.mediaId; // canonical `sha256:<hex>`
    localRef = stored.ref; // lightweight `idb-media:sha256:<hex>`
    if (options.onProgress) options.onProgress(70);
  } catch (cacheErr) {
    console.warn("[MediaStorage] Local IndexedDB blob cache warning:", cacheErr);
    localRef = URL.createObjectURL(activeBlob);
    if (options.onProgress) options.onProgress(70);
  }

  const shortHash = mediaId.replace("sha256:", "").slice(0, 16);
  const fileName = options.fileName || `${shortHash}.${ext}`;
  const conversationPrefix = options.conversationId ? `${options.conversationId}/` : "";
  const storagePath = `users/${uid}/media/${conversationPrefix}${shortHash}.${ext}`;

  // Default to lightweight IndexedDB reference (NEVER stuff base64 into chat sessions!)
  let downloadURL = localRef;

  // 2. Upload to remote storage when configured (keep ONLY remote URL or `idb-media:` ref locally)
  try {
    const { isSupabaseConfigured, uploadMediaToSupabaseStorage } = await import("./supabase");
    if (isSupabaseConfigured()) {
      const supaResult = await uploadMediaToSupabaseStorage(
        activeBlob,
        fileName,
        mimeType,
        uid,
        {
          mediaId,
          type,
          conversationId: options.conversationId,
          width: finalWidth,
          height: finalHeight,
        }
      );
      if (supaResult?.publicUrl) {
        downloadURL = supaResult.publicUrl;
        cacheMediaBlobDeduped(activeBlob, {
          mimeType,
          downloadURL: supaResult.publicUrl,
          skipEviction: true,
        }).catch(() => {});
      }
    } else if (activeBlob.size < 1500000) {
      // Backend proxy fallback when Supabase isn't configured; keep localRef immediately
      uploadViaBackendProxy(activeBlob, fileName, uid).then((res) => {
        if (res?.downloadURL) {
          cacheMediaBlobDeduped(activeBlob, {
            mimeType,
            downloadURL: res.downloadURL,
            skipEviction: true,
          }).catch(() => {});
        }
      }).catch(() => {});
    }
  } catch (supaErr) {
    console.warn("[MediaStorage] Supabase storage upload notice:", supaErr);
  }

  if (options.onProgress) options.onProgress(100);

  const mediaMetadata: MediaMetadata = {
    mediaId,
    type,
    mimeType,
    storagePath,
    downloadURL,
    fileName,
    size: activeBlob.size,
    width: finalWidth,
    height: finalHeight,
    createdAt: Date.now(),
  };

  return mediaMetadata;
}

/**
 * Uploads a base64 data URL to Firebase Storage and returns its persistent MediaMetadata.
 */
export async function uploadBase64Media(
  base64Data: string,
  options: UploadMediaOptions = {}
): Promise<MediaMetadata> {
  let blob: Blob;
  if (base64Data && base64Data.startsWith("blob:")) {
    const res = await fetch(base64Data);
    blob = await res.blob();
  } else {
    blob = dataUrlToBlob(base64Data);
  }
  return uploadMediaFile(blob, {
    ...options,
    type: options.type || getMediaTypeFromMime(blob.type)
  });
}

/**
 * Resolves a media URL or ID:
 * Checks IndexedDB blob cache first for instant offline/zero-latency display.
 * If not in local cache, returns the persistent downloadURL and caches the blob in the background.
 */
export async function resolveMediaUrl(
  urlOrMediaId: string,
  options?: { thumbnail?: boolean }
): Promise<string> {
  if (!urlOrMediaId) return "";

  // If already an in-memory blob or base64 URL, return directly
  if (urlOrMediaId.startsWith("blob:") || urlOrMediaId.startsWith("data:")) {
    return urlOrMediaId;
  }

  // Local image or media reference from IndexedDB (`idb-media:sha256:<hex>` or legacy `idb-img:`)
  if (isIdbMediaRef(urlOrMediaId)) {
    try {
      const cached = await getCachedMediaBlob(urlOrMediaId, options);
      if (cached && cached.objectUrl) return cached.objectUrl;
    } catch {}
    if (urlOrMediaId.startsWith("idb-img:")) {
      const rawId = urlOrMediaId.replace("idb-img:", "");
      try {
        const { getCachedImage } = await import("./indexedDBCache");
        const found = await getCachedImage(rawId);
        if (found) return found;
      } catch {}
    }
    return "";
  }

  try {
    // 1. Check local IndexedDB media cache first (zero egress, works offline)
    const cached = await getCachedMediaBlob(urlOrMediaId, options);
    if (cached && cached.objectUrl) {
      return cached.objectUrl;
    }
  } catch (e) {
    console.warn("[MediaStorage] Cache lookup error:", e);
  }

  // 2. If it's a remote HTTP/Supabase URL, return it and cache a single deduped Blob in background
  if (urlOrMediaId.startsWith("http://") || urlOrMediaId.startsWith("https://")) {
    fetch(urlOrMediaId)
      .then((res) => (res.ok ? res.blob() : null))
      .then(async (blob) => {
        if (!blob) return;
        let toStore = blob;
        if (blob.type.startsWith("image/") && !blob.type.includes("svg")) {
          try {
            const opt = await downscaleImageToBlob(blob, {
              maxEdge: DEFAULT_IMAGE_MAX_EDGE,
              quality: DEFAULT_IMAGE_QUALITY,
              targetMaxBytes: DEFAULT_TARGET_MAX_BYTES,
            });
            toStore = opt.blob;
          } catch {}
        }
        const alias = urlOrMediaId.split("/").pop()?.split("?")[0];
        await cacheMediaBlobDeduped(toStore, {
          mimeType: toStore.type || blob.type,
          downloadURL: urlOrMediaId,
          alias,
        });
      })
      .catch(() => {});

    return urlOrMediaId;
  }

  return urlOrMediaId;
}

/**
 * Retrieves base64 and mimeType for Gemini prompt from URL or mediaId.
 * Checks IndexedDB media cache first; fetches remote URL if not cached.
 */
export async function getMediaBase64ForGemini(
  urlOrMediaId: string
): Promise<{ mimeType: string; data: string } | null> {
  if (!urlOrMediaId) return null;
  if (urlOrMediaId.startsWith("data:")) {
    const commaIdx = urlOrMediaId.indexOf(",");
    if (commaIdx === -1) return null;
    const header = urlOrMediaId.slice(0, commaIdx);
    const data = urlOrMediaId.slice(commaIdx + 1);
    const mimeMatch = header.match(/data:([^;]+)/i);
    let mimeType = (mimeMatch ? mimeMatch[1] : "application/octet-stream").trim();
    if (mimeType === "image/jpg") mimeType = "image/jpeg";
    return { mimeType, data };
  }

  const lookupId = urlOrMediaId.startsWith("idb-media:")
    ? urlOrMediaId.replace("idb-media:", "")
    : urlOrMediaId.startsWith("idb-img:")
    ? urlOrMediaId.replace("idb-img:", "")
    : urlOrMediaId;

  if (urlOrMediaId.startsWith("idb-img:")) {
    try {
      const { getCachedImage } = await import("./indexedDBCache");
      const found = await getCachedImage(lookupId);
      if (found && found.startsWith("data:")) {
        return getMediaBase64ForGemini(found);
      }
    } catch {}
  }

  try {
    const cached = await getCachedMediaBlob(lookupId);
    if (cached?.blob) {
      const dataUrl = await blobToDataUrl(cached.blob);
      const commaIdx = dataUrl.indexOf(",");
      let mimeType = cached.mimeType || cached.blob.type || "application/octet-stream";
      if (mimeType === "image/jpg") mimeType = "image/jpeg";
      return { mimeType, data: commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : "" };
    }
  } catch (e) {
    console.warn("[MediaStorage] Cache lookup for Gemini base64 failed:", e);
  }

  const isRemoteHttp = urlOrMediaId.startsWith("http://") || urlOrMediaId.startsWith("https://");
  if (
    urlOrMediaId.startsWith("blob:") ||
    isRemoteHttp ||
    urlOrMediaId.startsWith("/")
  ) {
    const tryFetch = async (targetUrl: string) => {
      const res = await fetch(targetUrl);
      if (!res.ok) return null;
      let blob = await res.blob();
      let mimeType = blob.type || res.headers.get("content-type")?.split(";")[0]?.trim() || "application/octet-stream";
      if (mimeType === "image/jpg") mimeType = "image/jpeg";

      // Auto-optimize oversized images before encoding for AI vision
      if (mimeType.startsWith("image/") && !mimeType.includes("svg") && blob.size > 1500000) {
        try {
          const opt = await compressAndOptimizeImage(blob, { maxWidth: 1600, maxHeight: 1600, quality: 0.85 });
          blob = opt.blob;
          mimeType = opt.blob.type || mimeType;
        } catch {}
      }

      const dataUrl = await blobToDataUrl(blob);
      const commaIdx = dataUrl.indexOf(",");

      // Cache in IndexedDB (deduped by SHA-256) for subsequent visits if not already blob
      if (!urlOrMediaId.startsWith("blob:")) {
        const alias = urlOrMediaId.split("/").pop()?.split("?")[0];
        cacheMediaBlobDeduped(blob, { mimeType, downloadURL: urlOrMediaId, alias }).catch(() => {});
      }
      return { mimeType, data: commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : "" };
    };

    try {
      const direct = await tryFetch(urlOrMediaId);
      if (direct && direct.data) return direct;
    } catch (fetchErr) {
      console.warn("[MediaStorage] Direct fetch failed for media base64:", fetchErr);
    }

    if (isRemoteHttp && typeof window !== "undefined") {
      try {
        const proxied = await tryFetch(resolveApiUrl(`/api/image/proxy?url=${encodeURIComponent(urlOrMediaId)}`));
        if (proxied && proxied.data) return proxied;
      } catch (proxyErr) {
        console.warn("[MediaStorage] Proxy fetch failed for media base64:", proxyErr);
      }
    }
  }

  return null;
}

/**
 * Backward compatibility migration:
 * Scans an existing session for legacy inline base64 images, videos, audios, and attachments.
 * Uploads any inline data URLs to Firebase Storage, replaces them with permanent download URLs,
 * and attaches structured mediaItems metadata.
 */
export async function migrateSessionMedia(
  session: ChatSession,
  userId?: string
): Promise<{ updated: boolean; session: ChatSession }> {
  let wasUpdated = false;
  const uid = userId || auth.currentUser?.uid || "guest_user";

  const updatedMessages: Message[] = [];

  for (const msg of session.messages) {
    let msgUpdated = false;
    let newGenImages = msg.generatedImages ? [...msg.generatedImages] : undefined;
    let newGenVideos = msg.generatedVideos ? [...msg.generatedVideos] : undefined;
    let newGenAudios = msg.generatedAudios ? [...msg.generatedAudios] : undefined;
    let newAttachments = msg.attachments ? [...msg.attachments] : undefined;
    let newOriginal = msg.originalImageForEdit;
    const mediaItems: MediaMetadata[] = msg.mediaItems ? [...msg.mediaItems] : [];

    // Migrate generatedImages
    if (newGenImages && newGenImages.length > 0) {
      for (let i = 0; i < newGenImages.length; i++) {
        const item = newGenImages[i];
        if (item && item.startsWith("data:")) {
          try {
            const uploaded = await uploadBase64Media(item, {
              userId: uid,
              conversationId: session.id,
              type: "image"
            });
            newGenImages[i] = uploaded.downloadURL;
            mediaItems.push(uploaded);
            msgUpdated = true;
            wasUpdated = true;
          } catch (e) {
            console.warn("[MediaStorage] Legacy image migration error:", e);
          }
        }
      }
    }

    // Migrate originalImageForEdit
    if (newOriginal && newOriginal.startsWith("data:")) {
      try {
        const uploaded = await uploadBase64Media(newOriginal, {
          userId: uid,
          conversationId: session.id,
          type: "image"
        });
        newOriginal = uploaded.downloadURL;
        mediaItems.push(uploaded);
        msgUpdated = true;
        wasUpdated = true;
      } catch (e) {
        console.warn("[MediaStorage] Legacy original image migration error:", e);
      }
    }

    // Migrate generatedVideos
    if (newGenVideos && newGenVideos.length > 0) {
      for (let i = 0; i < newGenVideos.length; i++) {
        const item = newGenVideos[i];
        if (item && item.startsWith("data:")) {
          try {
            const uploaded = await uploadBase64Media(item, {
              userId: uid,
              conversationId: session.id,
              type: "video"
            });
            newGenVideos[i] = uploaded.downloadURL;
            mediaItems.push(uploaded);
            msgUpdated = true;
            wasUpdated = true;
          } catch (e) {
            console.warn("[MediaStorage] Legacy video migration error:", e);
          }
        }
      }
    }

    // Migrate generatedAudios
    if (newGenAudios && newGenAudios.length > 0) {
      for (let i = 0; i < newGenAudios.length; i++) {
        const item = newGenAudios[i];
        if (item && item.startsWith("data:")) {
          try {
            const uploaded = await uploadBase64Media(item, {
              userId: uid,
              conversationId: session.id,
              type: "audio"
            });
            newGenAudios[i] = uploaded.downloadURL;
            mediaItems.push(uploaded);
            msgUpdated = true;
            wasUpdated = true;
          } catch (e) {
            console.warn("[MediaStorage] Legacy audio migration error:", e);
          }
        }
      }
    }

    // Migrate attachments
    if (newAttachments && newAttachments.length > 0) {
      for (let i = 0; i < newAttachments.length; i++) {
        const att = newAttachments[i];
        if (att && att.startsWith("data:") && (att.startsWith("data:image/") || att.startsWith("data:video/") || att.startsWith("data:audio/"))) {
          try {
            const uploaded = await uploadBase64Media(att, {
              userId: uid,
              conversationId: session.id,
              type: getMediaTypeFromMime(att.slice(5, 25))
            });
            newAttachments[i] = uploaded.downloadURL;
            mediaItems.push(uploaded);
            msgUpdated = true;
            wasUpdated = true;
          } catch (e) {
            console.warn("[MediaStorage] Legacy attachment migration error:", e);
          }
        }
      }
    }

    if (msgUpdated) {
      updatedMessages.push({
        ...msg,
        generatedImages: newGenImages,
        originalImageForEdit: newOriginal,
        generatedVideos: newGenVideos,
        generatedAudios: newGenAudios,
        attachments: newAttachments,
        mediaItems: mediaItems.length > 0 ? mediaItems : undefined,
      });
    } else {
      updatedMessages.push(msg);
    }
  }

  return {
    updated: wasUpdated,
    session: wasUpdated ? { ...session, messages: updatedMessages } : session
  };
}
