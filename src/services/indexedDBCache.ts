import { ChatSession, Message } from "../types";
import {
  computeContentHashKey,
  createThumbnailBlob,
  dataUrlToBlobFast,
  downscaleImageToBlob,
  extractMediaId,
  isIdbMediaRef,
  isInlineMediaDataUrl,
  toIdbMediaRef,
  DEFAULT_IMAGE_MAX_EDGE,
  DEFAULT_IMAGE_QUALITY,
  DEFAULT_TARGET_MAX_BYTES,
} from "./mediaHash";

const DB_NAME = "adi_ai_chat_cache_v2";
const DB_VERSION = 3;
const SESSIONS_STORE = "sessions";
const IMAGES_STORE = "images_cache";
const MEDIA_STORE = "media_cache";

export const MAX_MEDIA_CACHE_ENTRIES = 100;
export const MAX_MEDIA_CACHE_BYTES = 50 * 1024 * 1024; // 50 MB
export const DEFAULT_CACHE_MAX_AGE_DAYS = 14;
export const STORAGE_MIGRATION_FLAG = "adi_storage_dedup_migrated_v2";

export interface MediaCacheRecord {
  mediaId: string; // canonical `sha256:<hex>` key
  blob: Blob;
  thumbnailBlob?: Blob | null;
  mimeType: string;
  size: number;
  width?: number;
  height?: number;
  downloadURL: string; // ONLY http(s):// remote URLs, never base64 data URLs
  aliases?: string[]; // legacy IDs / prompt cache keys / old UUIDs pointing to this blob
  prompt?: string;
  cachedAt: number;
  lastAccessedAt: number;
}

export interface StoreAuditEntry {
  store: string;
  count: number;
  bytes: number;
  mb: number;
}

export interface StorageAuditReport {
  dbName: string;
  stores: StoreAuditEntry[];
  indexedDbTotalBytes: number;
  caches: { name: string; count: number; bytes: number; mb: number }[];
  cacheStorageTotalBytes: number;
  browserEstimateUsageBytes: number;
  browserEstimateQuotaBytes: number;
}

export interface CacheCleanupResult {
  deletedCount: number;
  freedBytes: number;
  duplicatesRemoved: number;
  unreferencedRemoved: number;
  expiredRemoved: number;
  legacyImagesRemoved: number;
  cacheStorageEntriesRemoved: number;
  cacheStorageFreedBytes: number;
  beforeBytes: number;
  afterBytes: number;
}

let dbInstance: IDBDatabase | null = null;
let initPromise: Promise<IDBDatabase> | null = null;

// Bounded in-memory objectURL cache so repeated lookups never leak or flicker
const MAX_OBJ_URL_CACHE = 160;
const objectUrlCache = new Map<string, string>();
const thumbObjectUrlCache = new Map<string, string>();

function rememberObjectUrl(map: Map<string, string>, key: string, blob: Blob): string {
  const existing = map.get(key);
  if (existing) return existing;
  const url = URL.createObjectURL(blob);
  map.set(key, url);
  if (map.size > MAX_OBJ_URL_CACHE) {
    const oldestKey = map.keys().next().value;
    if (oldestKey) {
      const oldestUrl = map.get(oldestKey);
      map.delete(oldestKey);
      if (oldestUrl) {
        try {
          URL.revokeObjectURL(oldestUrl);
        } catch {}
      }
    }
  }
  return url;
}

function revokeCachedObjectUrls(mediaId: string): void {
  const full = objectUrlCache.get(mediaId);
  if (full) {
    objectUrlCache.delete(mediaId);
    try {
      URL.revokeObjectURL(full);
    } catch {}
  }
  const thumb = thumbObjectUrlCache.get(mediaId);
  if (thumb) {
    thumbObjectUrlCache.delete(mediaId);
    try {
      URL.revokeObjectURL(thumb);
    } catch {}
  }
}

export async function getDB(): Promise<IDBDatabase> {
  if (dbInstance) return dbInstance;
  if (initPromise) return initPromise;

  initPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof window === "undefined" || !window.indexedDB) {
      return reject(new Error("IndexedDB is not available in this environment"));
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event: IDBVersionChangeEvent) => {
      const db = (event.target as IDBOpenDBRequest).result;

      if (!db.objectStoreNames.contains(SESSIONS_STORE)) {
        const sessionStore = db.createObjectStore(SESSIONS_STORE, { keyPath: "id" });
        sessionStore.createIndex("userId", "userId", { unique: false });
        sessionStore.createIndex("updatedAt", "updatedAt", { unique: false });
        sessionStore.createIndex("createdAt", "createdAt", { unique: false });
      }

      if (!db.objectStoreNames.contains(IMAGES_STORE)) {
        const imageStore = db.createObjectStore(IMAGES_STORE, { keyPath: "id" });
        imageStore.createIndex("createdAt", "createdAt", { unique: false });
      }

      if (!db.objectStoreNames.contains(MEDIA_STORE)) {
        const mediaStore = db.createObjectStore(MEDIA_STORE, { keyPath: "mediaId" });
        mediaStore.createIndex("downloadURL", "downloadURL", { unique: false });
        mediaStore.createIndex("cachedAt", "cachedAt", { unique: false });
      }
    };

    request.onsuccess = (event: Event) => {
      dbInstance = (event.target as IDBOpenDBRequest).result;
      dbInstance.onversionchange = () => {
        dbInstance?.close();
        dbInstance = null;
        initPromise = null;
      };
      resolve(dbInstance);
    };

    request.onerror = (event: Event) => {
      const err = (event.target as IDBOpenDBRequest).error;
      console.warn("[IndexedDB] Failed to open database:", err);
      initPromise = null;
      reject(err);
    };
  });

  return initPromise;
}

export interface StoredSession {
  id: string;
  title: string;
  userId?: string;
  messages: any[];
  createdAt: number;
  updatedAt: number;
  isPinned?: boolean;
}

function isRemoteHttpUrl(url: unknown): boolean {
  return typeof url === "string" && (url.startsWith("http://") || url.startsWith("https://"));
}

function sanitizeDownloadUrlForStore(url?: string): string {
  if (!url) return "";
  if (isRemoteHttpUrl(url)) return url;
  return "";
}

function estimateRecordBytes(value: any): number {
  if (value == null) return 0;
  let bytes = 0;
  const seen = new Set<any>();

  const walk = (v: any) => {
    if (v == null) return;
    if (typeof v === "string") {
      bytes += v.length; // UTF-8 byte estimate for typical JSON/ASCII text
      return;
    }
    if (typeof v === "number" || typeof v === "boolean") {
      bytes += 8;
      return;
    }
    if (v instanceof Blob) {
      bytes += v.size;
      return;
    }
    if (v instanceof ArrayBuffer) {
      bytes += v.byteLength;
      return;
    }
    if (ArrayBuffer.isView(v)) {
      bytes += v.byteLength;
      return;
    }
    if (typeof v === "object") {
      if (seen.has(v)) return;
      seen.add(v);
      if (Array.isArray(v)) {
        for (let i = 0; i < v.length; i++) walk(v[i]);
      } else {
        for (const k of Object.keys(v)) {
          bytes += k.length * 2;
          walk(v[k]);
        }
      }
    }
  };

  walk(value);
  return bytes;
}

function getMediaRecordSize(rec: Partial<MediaCacheRecord> | any): number {
  let total = 0;
  if (rec?.blob instanceof Blob) total += rec.blob.size;
  if (rec?.thumbnailBlob instanceof Blob) total += rec.thumbnailBlob.size;
  if (typeof rec?.dataUrl === "string") total += rec.dataUrl.length;
  if (typeof rec?.downloadURL === "string" && rec.downloadURL.startsWith("data:")) {
    total += rec.downloadURL.length;
  }
  return total;
}

/**
 * Computes accurate UTF-8/Blob byte totals across a single object store.
 */
async function measureObjectStore(db: IDBDatabase, storeName: string): Promise<StoreAuditEntry> {
  if (!db.objectStoreNames.contains(storeName)) {
    return { store: storeName, count: 0, bytes: 0, mb: 0 };
  }
  return new Promise((resolve) => {
    let count = 0;
    let bytes = 0;
    try {
      const tx = db.transaction(storeName, "readonly");
      const store = tx.objectStore(storeName);
      const req = store.openCursor();
      req.onsuccess = (e) => {
        const cursor = (e.target as IDBRequest<IDBCursorWithValue | null>).result;
        if (cursor) {
          count++;
          if (storeName === MEDIA_STORE) {
            bytes += getMediaRecordSize(cursor.value);
          } else if (storeName === IMAGES_STORE) {
            const val = cursor.value;
            if (val?.blob instanceof Blob) bytes += val.blob.size;
            if (typeof val?.dataUrl === "string") bytes += val.dataUrl.length;
          } else {
            bytes += estimateRecordBytes(cursor.value);
          }
          cursor.continue();
        } else {
          resolve({
            store: storeName,
            count,
            bytes,
            mb: Number((bytes / (1024 * 1024)).toFixed(2)),
          });
        }
      };
      req.onerror = () => resolve({ store: storeName, count, bytes, mb: Number((bytes / (1024 * 1024)).toFixed(2)) });
    } catch {
      resolve({ store: storeName, count: 0, bytes: 0, mb: 0 });
    }
  });
}

/**
 * Returns total bytes currently stored in the local IndexedDB `media_cache` + `images_cache` stores.
 */
export async function getIndexedDbMediaUsage(): Promise<{ bytes: number; count: number; mediaStoreBytes: number; imagesStoreBytes: number; sessionsStoreBytes: number }> {
  try {
    const db = await getDB();
    const [media, images, sessions] = await Promise.all([
      measureObjectStore(db, MEDIA_STORE),
      measureObjectStore(db, IMAGES_STORE),
      measureObjectStore(db, SESSIONS_STORE),
    ]);
    return {
      bytes: media.bytes + images.bytes,
      count: media.count + images.count,
      mediaStoreBytes: media.bytes,
      imagesStoreBytes: images.bytes,
      sessionsStoreBytes: sessions.bytes,
    };
  } catch {
    return { bytes: 0, count: 0, mediaStoreBytes: 0, imagesStoreBytes: 0, sessionsStoreBytes: 0 };
  }
}

/**
 * TASK 1 — Dev-only console audit listing every IndexedDB store in `adi_ai_chat_cache_v2`
 * (record counts + byte sizes) and every Cache Storage bucket size.
 */
export async function auditBrowserStorage(label = "Storage Audit"): Promise<StorageAuditReport | null> {
  if (!import.meta.env.DEV || typeof window === "undefined") {
    return null;
  }

  const db = await getDB();
  const storeNames = Array.from(db.objectStoreNames);
  const stores: StoreAuditEntry[] = [];
  for (const name of storeNames) {
    stores.push(await measureObjectStore(db, name));
  }
  const indexedDbTotalBytes = stores.reduce((sum, s) => sum + s.bytes, 0);

  const cacheEntries: { name: string; count: number; bytes: number; mb: number }[] = [];
  let cacheStorageTotalBytes = 0;

  if (typeof caches !== "undefined") {
    try {
      const names = await caches.keys();
      for (const name of names) {
        const cache = await caches.open(name);
        const requests = await cache.keys();
        let bytes = 0;
        for (const req of requests) {
          try {
            const resp = await cache.match(req);
            if (!resp) continue;
            const lenHeader = resp.headers.get("content-length");
            if (lenHeader && Number(lenHeader) > 0) {
              bytes += Number(lenHeader);
            } else {
              const b = await resp.clone().blob();
              bytes += b.size;
            }
          } catch {}
        }
        cacheStorageTotalBytes += bytes;
        cacheEntries.push({
          name,
          count: requests.length,
          bytes,
          mb: Number((bytes / (1024 * 1024)).toFixed(2)),
        });
      }
    } catch {}
  }

  let browserEstimateUsageBytes = 0;
  let browserEstimateQuotaBytes = 0;
  if (typeof navigator !== "undefined" && navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate();
      browserEstimateUsageBytes = est.usage || 0;
      browserEstimateQuotaBytes = est.quota || 0;
    } catch {}
  }

  const report: StorageAuditReport = {
    dbName: DB_NAME,
    stores,
    indexedDbTotalBytes,
    caches: cacheEntries,
    cacheStorageTotalBytes,
    browserEstimateUsageBytes,
    browserEstimateQuotaBytes,
  };

  console.groupCollapsed(
    `[AdiStorageAudit] ${label} — IDB: ${(indexedDbTotalBytes / (1024 * 1024)).toFixed(2)} MB | CacheStorage: ${(cacheStorageTotalBytes / (1024 * 1024)).toFixed(2)} MB | Estimate: ${(browserEstimateUsageBytes / (1024 * 1024)).toFixed(2)} MB`
  );
  console.table(stores);
  if (cacheEntries.length > 0) {
    console.table(cacheEntries);
  } else {
    console.log("Cache Storage: (empty)");
  }
  console.groupEnd();

  return report;
}

/**
 * Normalizes a data URL image/media into a content-hashed Blob stored ONCE in `media_cache`,
 * returning its lightweight `idb-media:sha256:<hex>` reference.
 */
export async function storeDataUrlInMediaCache(
  dataUrl: string,
  options: { alias?: string; prompt?: string; skipDownscale?: boolean } = {}
): Promise<{ mediaId: string; ref: string; reused: boolean; size: number; mimeType: string; width?: number; height?: number }> {
  const rawBlob = dataUrlToBlobFast(dataUrl);
  const isImage = rawBlob.type.startsWith("image/") && !rawBlob.type.includes("svg");
  let activeBlob = rawBlob;
  let width: number | undefined;
  let height: number | undefined;

  if (isImage && !options.skipDownscale) {
    try {
      const opt = await downscaleImageToBlob(rawBlob, {
        maxEdge: DEFAULT_IMAGE_MAX_EDGE,
        quality: DEFAULT_IMAGE_QUALITY,
        targetMaxBytes: DEFAULT_TARGET_MAX_BYTES,
      });
      activeBlob = opt.blob;
      width = opt.width || undefined;
      height = opt.height || undefined;
    } catch {}
  }

  return cacheMediaBlobDeduped(activeBlob, {
    mimeType: activeBlob.type || rawBlob.type || "application/octet-stream",
    alias: options.alias,
    prompt: options.prompt,
    width,
    height,
    skipEviction: false,
  });
}

function addAliasToRecord(existing: string[] | undefined, newAlias?: string): string[] {
  const set = new Set<string>(existing || []);
  if (newAlias && newAlias.trim() && !newAlias.startsWith("data:")) {
    set.add(newAlias.trim());
  }
  return Array.from(set);
}

/**
 * TASK 2 — Content-hash deduplicated Blob writer into `media_cache`.
 * Computes SHA-256 of the raw bytes and uses `sha256:<hex>` as the record key.
 * If the exact bytes already exist, skips writing the Blob again and only merges metadata/aliases.
 */
export async function cacheMediaBlobDeduped(
  blob: Blob,
  options: {
    mimeType?: string;
    downloadURL?: string;
    alias?: string;
    prompt?: string;
    width?: number;
    height?: number;
    thumbnailBlob?: Blob | null;
    skipEviction?: boolean;
  } = {}
): Promise<{
  mediaId: string;
  ref: string;
  reused: boolean;
  size: number;
  mimeType: string;
  width?: number;
  height?: number;
}> {
  const safeMime = options.mimeType || blob.type || "application/octet-stream";
  const mediaId = await computeContentHashKey(blob);
  const cleanDownloadUrl = sanitizeDownloadUrlForStore(options.downloadURL);
  const now = Date.now();

  try {
    const db = await getDB();
    const existing = await new Promise<MediaCacheRecord | undefined>((resolve) => {
      try {
        const tx = db.transaction(MEDIA_STORE, "readonly");
        const req = tx.objectStore(MEDIA_STORE).get(mediaId);
        req.onsuccess = () => resolve(req.result as MediaCacheRecord | undefined);
        req.onerror = () => resolve(undefined);
      } catch {
        resolve(undefined);
      }
    });

    if (existing && existing.blob instanceof Blob) {
      const mergedAliases = addAliasToRecord(existing.aliases, options.alias);
      const nextUrl = cleanDownloadUrl || sanitizeDownloadUrlForStore(existing.downloadURL);
      const nextPrompt = existing.prompt || options.prompt;
      const needsMetaUpdate =
        mergedAliases.length !== (existing.aliases?.length || 0) ||
        nextUrl !== (existing.downloadURL || "") ||
        nextPrompt !== existing.prompt ||
        (!existing.thumbnailBlob && options.thumbnailBlob instanceof Blob) ||
        now - (existing.lastAccessedAt || 0) > 60_000;

      if (needsMetaUpdate) {
        await new Promise<void>((resolve) => {
          try {
            const tx = db.transaction(MEDIA_STORE, "readwrite");
            const store = tx.objectStore(MEDIA_STORE);
            const updated: MediaCacheRecord = {
              ...existing,
              aliases: mergedAliases,
              downloadURL: nextUrl,
              prompt: nextPrompt,
              thumbnailBlob: existing.thumbnailBlob || options.thumbnailBlob || null,
              lastAccessedAt: now,
              size: existing.blob.size,
              width: existing.width || options.width,
              height: existing.height || options.height,
            };
            const req = store.put(updated);
            req.onsuccess = () => resolve();
            req.onerror = () => resolve();
          } catch {
            resolve();
          }
        });
      }

      return {
        mediaId,
        ref: toIdbMediaRef(mediaId),
        reused: true,
        size: existing.blob.size,
        mimeType: existing.mimeType || safeMime,
        width: existing.width || options.width,
        height: existing.height || options.height,
      };
    }

    // Generate compact 256px WebP/JPEG thumbnail for images (~15 KB)
    let thumbBlob: Blob | null = options.thumbnailBlob ?? null;
    if (!thumbBlob && safeMime.startsWith("image/") && !safeMime.includes("svg")) {
      thumbBlob = await createThumbnailBlob(blob);
    }

    const record: MediaCacheRecord = {
      mediaId,
      blob,
      thumbnailBlob: thumbBlob,
      mimeType: safeMime,
      size: blob.size,
      width: options.width,
      height: options.height,
      downloadURL: cleanDownloadUrl,
      aliases: addAliasToRecord([], options.alias),
      prompt: options.prompt,
      cachedAt: now,
      lastAccessedAt: now,
    };

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(MEDIA_STORE, "readwrite");
      const req = tx.objectStore(MEDIA_STORE).put(record);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });

    if (!options.skipEviction) {
      enforceMediaCacheLimit().catch(() => {});
    }
  } catch (err) {
    console.warn("[IndexedDB] Media blob dedup cache error:", err);
  }

  return {
    mediaId,
    ref: toIdbMediaRef(mediaId),
    reused: false,
    size: blob.size,
    mimeType: safeMime,
    width: options.width,
    height: options.height,
  };
}

/**
 * Replaces any inline base64 data URLs inside a session's messages with compact
 * `idb-media:sha256:<hex>` references, storing each unique binary Blob ONCE in `media_cache`.
 * Never throws or drops a reference if conversion fails.
 */
async function externalizeSessionInlineMedia(session: ChatSession): Promise<ChatSession> {
  if (!session.messages || session.messages.length === 0) return session;
  let changed = false;

  const replaceInline = async (val: string | undefined, aliasPrefix: string): Promise<string | undefined> => {
    if (!val || !isInlineMediaDataUrl(val)) return val;
    try {
      const stored = await storeDataUrlInMediaCache(val, { alias: aliasPrefix });
      if (stored.ref) {
        changed = true;
        return stored.ref;
      }
    } catch {}
    return val;
  };

  const nextMessages: Message[] = [];
  for (const m of session.messages) {
    let msgChanged = false;

    const nextGenImages = m.generatedImages
      ? await Promise.all(
          m.generatedImages.map(async (img, idx) => {
            const out = await replaceInline(img, `${m.id}_${idx}`);
            if (out !== img) msgChanged = true;
            return out || img;
          })
        )
      : undefined;

    const nextGenVideos = m.generatedVideos
      ? await Promise.all(
          m.generatedVideos.map(async (vid, idx) => {
            const out = await replaceInline(vid, `${m.id}_vid_${idx}`);
            if (out !== vid) msgChanged = true;
            return out || vid;
          })
        )
      : undefined;

    const nextGenAudios = m.generatedAudios
      ? await Promise.all(
          m.generatedAudios.map(async (aud, idx) => {
            const out = await replaceInline(aud, `${m.id}_aud_${idx}`);
            if (out !== aud) msgChanged = true;
            return out || aud;
          })
        )
      : undefined;

    const nextAttachments = m.attachments
      ? await Promise.all(
          m.attachments.map(async (att, idx) => {
            const out = await replaceInline(att, `${m.id}_att_${idx}`);
            if (out !== att) msgChanged = true;
            return out || att;
          })
        )
      : undefined;

    const nextOriginal = m.originalImageForEdit
      ? await replaceInline(m.originalImageForEdit, `${m.id}_orig`)
      : undefined;
    if (nextOriginal !== m.originalImageForEdit) msgChanged = true;

    const nextMediaItems = m.mediaItems
      ? await Promise.all(
          m.mediaItems.map(async (item) => {
            if (!item) return item;
            if (isInlineMediaDataUrl(item.downloadURL)) {
              const out = await replaceInline(item.downloadURL, item.mediaId);
              if (out && out !== item.downloadURL) {
                msgChanged = true;
                return {
                  ...item,
                  mediaId: extractMediaId(out),
                  downloadURL: out,
                };
              }
            }
            return item;
          })
        )
      : undefined;

    if (msgChanged) {
      nextMessages.push({
        ...m,
        generatedImages: nextGenImages,
        generatedVideos: nextGenVideos,
        generatedAudios: nextGenAudios,
        attachments: nextAttachments,
        originalImageForEdit: nextOriginal,
        mediaItems: nextMediaItems,
      });
    } else {
      nextMessages.push(m);
    }
  }

  return changed ? { ...session, messages: nextMessages } : session;
}

function serializeSession(session: ChatSession, userId?: string): StoredSession {
  const cTime =
    session.createdAt instanceof Date
      ? session.createdAt.getTime()
      : typeof session.createdAt === "number"
      ? session.createdAt
      : Date.now();
  const uTime =
    session.updatedAt instanceof Date
      ? session.updatedAt.getTime()
      : typeof session.updatedAt === "number"
      ? session.updatedAt
      : cTime;

  return {
    id: session.id,
    title: session.title || "New Conversation",
    userId: userId || "local_user",
    createdAt: cTime,
    updatedAt: uTime,
    isPinned: session.isPinned || false,
    messages: (session.messages || []).map((m) => ({
      ...m,
      timestamp:
        m.timestamp instanceof Date
          ? m.timestamp.getTime()
          : typeof m.timestamp === "number"
          ? m.timestamp
          : Date.now(),
      generatedImages: m.generatedImages ? [...m.generatedImages] : undefined,
      generatedVideos: m.generatedVideos ? [...m.generatedVideos] : undefined,
      generatedAudios: m.generatedAudios ? [...m.generatedAudios] : undefined,
      originalImageForEdit: m.originalImageForEdit,
      attachments: m.attachments ? [...m.attachments] : undefined,
      mediaItems: m.mediaItems
        ? m.mediaItems.map((mi) =>
            mi && isInlineMediaDataUrl(mi.downloadURL)
              ? { ...mi, downloadURL: mi.mediaId ? toIdbMediaRef(mi.mediaId) : mi.downloadURL }
              : mi
          )
        : undefined,
      webSources: m.webSources ? [...m.webSources] : undefined,
      pluginSources: m.pluginSources ? [...m.pluginSources] : undefined,
      artifacts: m.artifacts ? [...m.artifacts] : undefined,
    })),
  };
}

function deserializeSession(stored: StoredSession): ChatSession {
  return {
    id: stored.id,
    title: stored.title,
    isPinned: stored.isPinned,
    createdAt: new Date(stored.createdAt),
    updatedAt: stored.updatedAt ? new Date(stored.updatedAt) : new Date(stored.createdAt),
    messages: (stored.messages || []).map((m: any) => ({
      ...m,
      mediaItems: m.mediaItems ? [...m.mediaItems] : undefined,
      timestamp: new Date(m.timestamp),
    })),
  };
}

/**
 * Checks if a session has at least one real user message (is started by user)
 */
export function isSessionStarted(session: ChatSession): boolean {
  if (!session || !session.messages || session.messages.length === 0) return false;
  if (session.isTemporary) return false;
  return session.messages.some(
    (m) =>
      (m.role === "user" && m.content && m.content.trim().length > 0) ||
      (m.attachments && m.attachments.length > 0)
  );
}

function isUsableMediaRef(val: unknown): val is string {
  return typeof val === "string" && val.length > 0 && !val.startsWith("idb-");
}

function mergeOldMessageRefs(m: any, oldMsg: any) {
  if (!oldMsg) return m;
  const hasNewImgs = m.generatedImages && m.generatedImages.length > 0;
  const hasOldImgs = oldMsg.generatedImages && oldMsg.generatedImages.length > 0;
  if (!hasNewImgs && hasOldImgs) {
    m.generatedImages = oldMsg.generatedImages;
  } else if (hasNewImgs && hasOldImgs) {
    // Keep already-deduped `idb-media:` or remote URLs over redundant stale inline base64
    const firstNew = m.generatedImages[0];
    const firstOld = oldMsg.generatedImages[0];
    if (isInlineMediaDataUrl(firstNew) && (isIdbMediaRef(firstOld) || isRemoteHttpUrl(firstOld))) {
      m.generatedImages = oldMsg.generatedImages;
    } else if (!isUsableMediaRef(firstNew) && isUsableMediaRef(firstOld)) {
      // Only override if new is NOT an idb-media: ref
      if (!isIdbMediaRef(firstNew)) {
        m.generatedImages = oldMsg.generatedImages;
      }
    }
  }

  if ((!m.generatedVideos || m.generatedVideos.length === 0) && oldMsg.generatedVideos?.length > 0) {
    m.generatedVideos = oldMsg.generatedVideos;
  }
  if ((!m.generatedAudios || m.generatedAudios.length === 0) && oldMsg.generatedAudios?.length > 0) {
    m.generatedAudios = oldMsg.generatedAudios;
  }
  if ((!m.attachments || m.attachments.length === 0) && oldMsg.attachments?.length > 0) {
    m.attachments = oldMsg.attachments;
  }
  if ((!m.mediaItems || m.mediaItems.length === 0) && oldMsg.mediaItems?.length > 0) {
    m.mediaItems = oldMsg.mediaItems;
  }
  if (!m.originalImageForEdit && oldMsg.originalImageForEdit) {
    m.originalImageForEdit = oldMsg.originalImageForEdit;
  }
  return m;
}

/**
 * Persists a single chat session to IndexedDB.
 * Offloads any inline base64 media into `media_cache` (content-hashed Blob) so
 * the `sessions` store holds only lightweight references.
 */
export async function saveSessionToIndexedDB(session: ChatSession, userId?: string): Promise<void> {
  if (!isSessionStarted(session) || session.isTemporary) {
    return;
  }

  try {
    const cleanedSession = await externalizeSessionInlineMedia(session);
    const db = await getDB();

    return new Promise((resolve, reject) => {
      const tx = db.transaction(SESSIONS_STORE, "readwrite");
      const store = tx.objectStore(SESSIONS_STORE);
      const getReq = store.get(cleanedSession.id);

      getReq.onsuccess = () => {
        const existing = getReq.result as StoredSession | undefined;
        const serialized = serializeSession(cleanedSession, userId);

        if (existing?.messages) {
          const oldMap = new Map(existing.messages.map((m) => [m.id, m]));
          serialized.messages = serialized.messages.map((m) => mergeOldMessageRefs(m, oldMap.get(m.id)));
        }

        const putReq = store.put(serialized);
        putReq.onsuccess = () => resolve();
        putReq.onerror = () => reject(putReq.error);
      };

      getReq.onerror = () => {
        const serialized = serializeSession(cleanedSession, userId);
        const putReq = store.put(serialized);
        putReq.onsuccess = () => resolve();
        putReq.onerror = () => reject(putReq.error);
      };
    });
  } catch (err) {
    console.warn("[IndexedDB] Falling back to localStorage for single session:", err);
    try {
      const key = `adi_session_${userId || "local"}_${session.id}`;
      const lite = serializeSession(session, userId);
      lite.messages = lite.messages.map((m) => ({
        ...m,
        attachments: m.attachments?.filter((a: string) => !isInlineMediaDataUrl(a)),
        generatedImages: m.generatedImages?.filter((a: string) => !isInlineMediaDataUrl(a)),
        generatedVideos: m.generatedVideos?.filter((a: string) => !isInlineMediaDataUrl(a)),
        generatedAudios: m.generatedAudios?.filter((a: string) => !isInlineMediaDataUrl(a)),
        originalImageForEdit: isInlineMediaDataUrl(m.originalImageForEdit) ? undefined : m.originalImageForEdit,
      }));
      localStorage.setItem(key, JSON.stringify(lite));
    } catch {}
  }
}

/**
 * Persists an array of sessions to IndexedDB, storing only lightweight media references
 * in `sessions` and deduplicated binary Blobs in `media_cache`.
 */
export async function saveSessionsToIndexedDB(sessions: ChatSession[], userId?: string): Promise<void> {
  const startedSessions = sessions.filter((s) => isSessionStarted(s) && !s.isTemporary);

  try {
    const cleanedSessions: ChatSession[] = [];
    for (const s of startedSessions) {
      cleanedSessions.push(await externalizeSessionInlineMedia(s));
    }

    const db = await getDB();

    return new Promise((resolve, reject) => {
      const tx = db.transaction(SESSIONS_STORE, "readwrite");
      const store = tx.objectStore(SESSIONS_STORE);

      for (const session of cleanedSessions) {
        const getReq = store.get(session.id);
        getReq.onsuccess = () => {
          const existing = getReq.result as StoredSession | undefined;
          const serialized = serializeSession(session, userId);

          if (existing?.messages) {
            const oldMap = new Map(existing.messages.map((m) => [m.id, m]));
            serialized.messages = serialized.messages.map((m) => mergeOldMessageRefs(m, oldMap.get(m.id)));
          }

          store.put(serialized);
        };
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn("[IndexedDB] Fallback for saveSessions:", err);
  }
}

/**
 * Loads all saved sessions from IndexedDB for a given userId.
 */
export async function loadSessionsFromIndexedDB(userId?: string): Promise<ChatSession[]> {
  try {
    const db = await getDB();

    return new Promise((resolve) => {
      const tx = db.transaction(SESSIONS_STORE, "readonly");
      const store = tx.objectStore(SESSIONS_STORE);
      const req = store.getAll();

      req.onsuccess = () => {
        const rawList: StoredSession[] = req.result || [];
        const currentUid = userId || "local_user";

        const userList = rawList
          .filter((s) => !userId || !s.userId || s.userId === currentUid || s.userId === "local_user")
          .map(deserializeSession)
          .filter((s) => isSessionStarted(s) && !s.isTemporary)
          .map((s) => {
            if (s.title === "New Chat" || s.title === "New Conversation") {
              const firstUserMsg = s.messages.find((m) => m.role === "user")?.content || "";
              const derivedTitle = firstUserMsg.trim()
                ? firstUserMsg.slice(0, 30) + (firstUserMsg.length > 30 ? "..." : "")
                : "Conversation";
              return { ...s, title: derivedTitle };
            }
            return s;
          })
          .sort((a, b) => {
            const timeA = a.updatedAt ? a.updatedAt.getTime() : a.createdAt.getTime();
            const timeB = b.updatedAt ? b.updatedAt.getTime() : b.createdAt.getTime();
            return timeB - timeA;
          });

        resolve(userList);
      };

      req.onerror = () => {
        console.warn("[IndexedDB] Error loading sessions, trying localStorage fallback:", req.error);
        resolve(loadSessionsFromLocalStorageFallback(userId));
      };
    });
  } catch (err) {
    console.warn("[IndexedDB] Failed to load from IndexedDB, falling back to localStorage:", err);
    return loadSessionsFromLocalStorageFallback(userId);
  }
}

function loadSessionsFromLocalStorageFallback(userId?: string): ChatSession[] {
  try {
    const storageKey = `adi_chat_sessions_${userId || "local"}`;
    const raw = localStorage.getItem(storageKey);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed
          .map((s: any) => ({
            ...s,
            createdAt: new Date(s.createdAt),
            updatedAt: s.updatedAt ? new Date(s.updatedAt) : new Date(s.createdAt),
            messages: (s.messages || []).map((m: any) => ({
              ...m,
              timestamp: new Date(m.timestamp),
            })),
          }))
          .filter(isSessionStarted);
      }
    }
  } catch {}
  return [];
}

/**
 * Deletes a session from IndexedDB.
 */
export async function deleteSessionFromIndexedDB(sessionId: string, userId?: string): Promise<void> {
  try {
    const db = await getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(SESSIONS_STORE, "readwrite");
      const store = tx.objectStore(SESSIONS_STORE);
      const req = store.delete(sessionId);

      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn("[IndexedDB] Delete error fallback:", err);
    try {
      const existing = loadSessionsFromLocalStorageFallback(userId);
      const filtered = existing.filter((s) => s.id !== sessionId);
      localStorage.setItem(`adi_chat_sessions_${userId || "local"}`, JSON.stringify(filtered));
    } catch {}
  }
}

/**
 * Full-text search across all stored conversations in IndexedDB (offline-capable).
 */
export async function searchChatHistory(
  queryText: string,
  userId?: string
): Promise<{ session: ChatSession; matchedMessages: Message[] }[]> {
  const trimmed = queryText.trim().toLowerCase();
  if (!trimmed) return [];

  const allSessions = await loadSessionsFromIndexedDB(userId);
  const results: { session: ChatSession; matchedMessages: Message[] }[] = [];

  for (const session of allSessions) {
    const matchedMessages: Message[] = [];
    const titleMatches = session.title.toLowerCase().includes(trimmed);

    for (const msg of session.messages) {
      if (
        msg.content.toLowerCase().includes(trimmed) ||
        (msg.generatedImages && msg.generatedImages.length > 0 && "image photo picture".includes(trimmed))
      ) {
        matchedMessages.push(msg);
      }
    }

    if (titleMatches || matchedMessages.length > 0) {
      results.push({
        session,
        matchedMessages: matchedMessages.length > 0 ? matchedMessages : session.messages.slice(0, 2),
      });
    }
  }

  return results;
}

/**
 * TASK 3 — Single-copy replacement for `cacheGeneratedImage`:
 * NO LONGER writes duplicate base64 into `images_cache`.
 * Instead downscales to WebP (<=1600px, quality 0.82, <=500 KB), deduplicates by SHA-256,
 * and stores ONCE as a Blob in `media_cache` (registering `id` as an alias).
 * Returns the lightweight `idb-media:sha256:<hex>` reference.
 */
export async function cacheGeneratedImage(
  id: string,
  dataUrl: string,
  prompt?: string
): Promise<string> {
  if (!dataUrl) return "";
  try {
    if (isIdbMediaRef(dataUrl)) return dataUrl;
    if (isRemoteHttpUrl(dataUrl)) return dataUrl;
    if (dataUrl.startsWith("data:")) {
      const stored = await storeDataUrlInMediaCache(dataUrl, { alias: id, prompt });
      return stored.ref;
    }
  } catch (err) {
    console.warn("[IndexedDB] Image cache dedup error:", err);
  }
  return dataUrl;
}

/**
 * Retrieve cached image URL from `media_cache` (as objectURL) or legacy `images_cache`.
 */
export async function getCachedImage(id: string): Promise<string | null> {
  if (!id) return null;
  try {
    const cleanId = extractMediaId(id);
    const mediaHit = await getCachedMediaBlob(cleanId);
    if (mediaHit?.objectUrl) return mediaHit.objectUrl;

    // Legacy fallback in case migration hasn't run yet for this entry
    const db = await getDB();
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(IMAGES_STORE, "readonly");
        const store = tx.objectStore(IMAGES_STORE);
        const req = store.get(cleanId);
        req.onsuccess = () => resolve(req.result?.dataUrl || null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  } catch {
    return null;
  }
}

/**
 * Backward-compatible wrapper around `cacheMediaBlobDeduped`.
 * Always keys by SHA-256 hash inside `media_cache` and stores any legacy `mediaId` as an alias.
 * Strips base64 `data:` strings from `downloadURL` so bytes are NEVER stored twice.
 */
export async function cacheMediaBlob(
  mediaId: string,
  blob: Blob,
  mimeType: string,
  downloadURL?: string
): Promise<void> {
  try {
    await cacheMediaBlobDeduped(blob, {
      mimeType,
      downloadURL: sanitizeDownloadUrlForStore(downloadURL),
      alias: mediaId,
    });
  } catch (err) {
    console.warn("[IndexedDB] Media blob cache error:", err);
  }
}

/**
 * Retrieve cached media blob from `media_cache` by canonical hash key, downloadURL, or legacy alias.
 * Pass `{ thumbnail: true }` to receive the ~15 KB 256px gallery thumbnail when available.
 */
export async function getCachedMediaBlob(
  idOrUrl: string,
  options?: { thumbnail?: boolean }
): Promise<{ blob: Blob; mimeType: string; objectUrl: string; mediaId: string } | null> {
  if (!idOrUrl) return null;
  const cleanKey = extractMediaId(idOrUrl);
  const wantThumb = Boolean(options?.thumbnail);

  try {
    const db = await getDB();
    const record = await new Promise<MediaCacheRecord | null>((resolve) => {
      try {
        const tx = db.transaction(MEDIA_STORE, "readonly");
        const store = tx.objectStore(MEDIA_STORE);

        // 1. Direct key lookup (sha256:<hex> or legacy unmigrated key)
        const req = store.get(cleanKey);
        req.onsuccess = () => {
          if (req.result && req.result.blob) {
            resolve(req.result as MediaCacheRecord);
            return;
          }

          // 2. downloadURL index lookup
          try {
            const urlIndex = store.index("downloadURL");
            const urlReq = urlIndex.get(idOrUrl);
            urlReq.onsuccess = () => {
              if (urlReq.result && urlReq.result.blob) {
                resolve(urlReq.result as MediaCacheRecord);
                return;
              }

              // 3. Alias fallback scan (for legacy message IDs / UUIDs migrated to sha256 keys)
              const cursorReq = store.openCursor();
              cursorReq.onsuccess = (e) => {
                const cursor = (e.target as IDBRequest<IDBCursorWithValue | null>).result;
                if (cursor) {
                  const val = cursor.value as MediaCacheRecord;
                  if (
                    (Array.isArray(val.aliases) && (val.aliases.includes(cleanKey) || val.aliases.includes(idOrUrl))) ||
                    (val.downloadURL && (val.downloadURL === idOrUrl || val.downloadURL === cleanKey))
                  ) {
                    resolve(val);
                    return;
                  }
                  cursor.continue();
                } else {
                  resolve(null);
                }
              };
              cursorReq.onerror = () => resolve(null);
            };
            urlReq.onerror = () => resolve(null);
          } catch {
            resolve(null);
          }
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });

    if (!record || !record.blob) return null;

    const chosenBlob = wantThumb && record.thumbnailBlob instanceof Blob ? record.thumbnailBlob : record.blob;
    const objUrl = wantThumb && record.thumbnailBlob instanceof Blob
      ? rememberObjectUrl(thumbObjectUrlCache, record.mediaId, chosenBlob)
      : rememberObjectUrl(objectUrlCache, record.mediaId, chosenBlob);

    // Touch lastAccessedAt lightly in the background for LRU eviction fairness
    const now = Date.now();
    if (now - (record.lastAccessedAt || 0) > 60_000) {
      try {
        const tx = db.transaction(MEDIA_STORE, "readwrite");
        tx.objectStore(MEDIA_STORE).put({ ...record, lastAccessedAt: now });
      } catch {}
    }

    return {
      blob: chosenBlob,
      mimeType: chosenBlob.type || record.mimeType || "application/octet-stream",
      objectUrl: objUrl,
      mediaId: record.mediaId,
    };
  } catch {
    return null;
  }
}

/**
 * Collects every media identifier/URL/alias currently referenced by any saved session.
 * Items matching any key in this set are NEVER evicted or deleted by cleanup/migration.
 */
export async function collectReferencedMediaKeys(dbOverride?: IDBDatabase): Promise<Set<string>> {
  const refs = new Set<string>();
  const addRef = (val: unknown) => {
    if (typeof val !== "string" || !val.trim()) return;
    const s = val.trim();
    if (s.startsWith("data:")) return; // inline data URLs are migrated separately before pruning
    refs.add(s);
    const extracted = extractMediaId(s);
    if (extracted) refs.add(extracted);
    // Also register final URL path segment (matches older cacheMediaBlob IDs)
    if (isRemoteHttpUrl(s)) {
      const seg = s.split("/").pop()?.split("?")[0];
      if (seg) refs.add(seg);
    }
  };

  try {
    const db = dbOverride || (await getDB());
    const sessions = await new Promise<StoredSession[]>((resolve) => {
      try {
        const tx = db.transaction(SESSIONS_STORE, "readonly");
        const req = tx.objectStore(SESSIONS_STORE).getAll();
        req.onsuccess = () => resolve((req.result as StoredSession[]) || []);
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });

    for (const s of sessions) {
      for (const m of s.messages || []) {
        (m.generatedImages || []).forEach(addRef);
        (m.generatedVideos || []).forEach(addRef);
        (m.generatedAudios || []).forEach(addRef);
        (m.attachments || []).forEach(addRef);
        if (m.originalImageForEdit) addRef(m.originalImageForEdit);
        // Legacy idb-img alias pattern `${m.id}_${idx}`
        if (m.id && Array.isArray(m.generatedImages)) {
          m.generatedImages.forEach((_: any, idx: number) => refs.add(`${m.id}_${idx}`));
        }
        for (const mi of m.mediaItems || []) {
          if (mi?.mediaId) addRef(mi.mediaId);
          if (mi?.downloadURL) addRef(mi.downloadURL);
          if (mi?.storagePath) {
            const seg = mi.storagePath.split("/").pop();
            if (seg) refs.add(seg);
          }
        }
      }
    }
  } catch {}

  return refs;
}

function isMediaRecordReferenced(rec: MediaCacheRecord, refs: Set<string>): boolean {
  if (refs.has(rec.mediaId)) return true;
  if (refs.has(toIdbMediaRef(rec.mediaId))) return true;
  if (rec.downloadURL && refs.has(rec.downloadURL)) return true;
  if (Array.isArray(rec.aliases)) {
    for (const a of rec.aliases) {
      if (refs.has(a) || refs.has(toIdbMediaRef(a)) || refs.has(`idb-img:${a}`)) return true;
    }
  }
  return false;
}

async function getAllMediaRecords(db: IDBDatabase): Promise<MediaCacheRecord[]> {
  if (!db.objectStoreNames.contains(MEDIA_STORE)) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(MEDIA_STORE, "readonly");
      const req = tx.objectStore(MEDIA_STORE).getAll();
      req.onsuccess = () => resolve((req.result as MediaCacheRecord[]) || []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

/**
 * TASK 5 — Caps `media_cache` at 100 entries OR 50 MB (whichever comes first),
 * evicting oldest-first and NEVER evicting an item referenced by a saved session.
 */
export async function enforceMediaCacheLimit(
  maxEntries: number = MAX_MEDIA_CACHE_ENTRIES,
  maxBytes: number = MAX_MEDIA_CACHE_BYTES
): Promise<{ deletedCount: number; freedBytes: number }> {
  let deletedCount = 0;
  let freedBytes = 0;

  try {
    const db = await getDB();
    const [records, refs] = await Promise.all([
      getAllMediaRecords(db),
      collectReferencedMediaKeys(db),
    ]);

    let totalBytes = records.reduce((sum, r) => sum + getMediaRecordSize(r), 0);
    let totalCount = records.length;

    if (totalCount <= maxEntries && totalBytes <= maxBytes) {
      return { deletedCount: 0, freedBytes: 0 };
    }

    // Oldest accessed first
    const evictCandidates = records
      .filter((r) => !isMediaRecordReferenced(r, refs))
      .sort((a, b) => (a.lastAccessedAt || a.cachedAt || 0) - (b.lastAccessedAt || b.cachedAt || 0));

    const toDelete: MediaCacheRecord[] = [];
    for (const rec of evictCandidates) {
      if (totalCount <= maxEntries && totalBytes <= maxBytes) break;
      toDelete.push(rec);
      totalCount--;
      totalBytes -= getMediaRecordSize(rec);
    }

    if (toDelete.length > 0) {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(MEDIA_STORE, "readwrite");
        const store = tx.objectStore(MEDIA_STORE);
        for (const rec of toDelete) {
          store.delete(rec.mediaId);
          revokeCachedObjectUrls(rec.mediaId);
          deletedCount++;
          freedBytes += getMediaRecordSize(rec);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    }
  } catch (err) {
    console.warn("[IndexedDB] Eviction limit notice:", err);
  }

  return { deletedCount, freedBytes };
}

/**
 * Deduplicates `media_cache` by actual Blob SHA-256 content hash, merging aliases and
 * stripping any base64 strings from `downloadURL`. Never drops a referenced asset.
 */
async function deduplicateMediaStoreInternal(
  db: IDBDatabase
): Promise<{ duplicatesRemoved: number; freedBytes: number }> {
  const records = await getAllMediaRecords(db);
  const byHash = new Map<string, MediaCacheRecord>();
  const toDeleteKeys: string[] = [];
  const toPut: MediaCacheRecord[] = [];
  let duplicatesRemoved = 0;
  let freedBytes = 0;

  for (const rec of records) {
    if (!rec || !(rec.blob instanceof Blob)) {
      if (rec?.mediaId) {
        toDeleteKeys.push(rec.mediaId);
        duplicatesRemoved++;
        freedBytes += getMediaRecordSize(rec);
      }
      continue;
    }

    const hashKey = rec.mediaId.startsWith("sha256:")
      ? rec.mediaId
      : await computeContentHashKey(rec.blob);

    const cleanUrl = sanitizeDownloadUrlForStore(rec.downloadURL);
    const hadDataUrl = Boolean(rec.downloadURL && rec.downloadURL.startsWith("data:"));
    const selfAlias = rec.mediaId !== hashKey ? rec.mediaId : undefined;

    const existing = byHash.get(hashKey);
    if (!existing) {
      const merged: MediaCacheRecord = {
        ...rec,
        mediaId: hashKey,
        downloadURL: cleanUrl,
        size: rec.blob.size,
        aliases: addAliasToRecord(rec.aliases, selfAlias),
        lastAccessedAt: rec.lastAccessedAt || rec.cachedAt || Date.now(),
      };
      byHash.set(hashKey, merged);

      if (rec.mediaId !== hashKey) {
        toDeleteKeys.push(rec.mediaId);
        toPut.push(merged);
      } else if (hadDataUrl) {
        freedBytes += rec.downloadURL.length;
        toPut.push(merged);
      }
    } else {
      // Duplicate! Merge aliases + metadata into the single surviving canonical record
      const aliasSet = new Set<string>(existing.aliases || []);
      if (selfAlias) aliasSet.add(selfAlias);
      (rec.aliases || []).forEach((a) => aliasSet.add(a));
      existing.aliases = Array.from(aliasSet);
      if (!existing.downloadURL && cleanUrl) existing.downloadURL = cleanUrl;
      if (!existing.thumbnailBlob && rec.thumbnailBlob instanceof Blob) existing.thumbnailBlob = rec.thumbnailBlob;
      if (!existing.prompt && rec.prompt) existing.prompt = rec.prompt;
      existing.cachedAt = Math.min(existing.cachedAt || Date.now(), rec.cachedAt || Date.now());
      existing.lastAccessedAt = Math.max(existing.lastAccessedAt || 0, rec.lastAccessedAt || 0);

      toPut.push(existing);
      toDeleteKeys.push(rec.mediaId);
      duplicatesRemoved++;
      freedBytes += getMediaRecordSize(rec);
      revokeCachedObjectUrls(rec.mediaId);
    }
  }

  if (toPut.length > 0 || toDeleteKeys.length > 0) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(MEDIA_STORE, "readwrite");
        const store = tx.objectStore(MEDIA_STORE);
        for (const rec of toPut) store.put(rec);
        for (const key of toDeleteKeys) store.delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  return { duplicatesRemoved, freedBytes };
}

/**
 * Migrates legacy `images_cache` base64 records into `media_cache` as deduplicated WebP Blobs.
 * Deletes an `images_cache` record ONLY after its Blob copy is verified in `media_cache`
 * OR when it is provably unreferenced by every saved session.
 */
async function migrateLegacyImagesStore(
  db: IDBDatabase,
  refs: Set<string>,
  options: { dropUnreferenced?: boolean } = {}
): Promise<{ migrated: number; deleted: number; freedBytes: number }> {
  if (!db.objectStoreNames.contains(IMAGES_STORE)) {
    return { migrated: 0, deleted: 0, freedBytes: 0 };
  }

  const legacyRows = await new Promise<any[]>((resolve) => {
    try {
      const tx = db.transaction(IMAGES_STORE, "readonly");
      const req = tx.objectStore(IMAGES_STORE).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });

  let migrated = 0;
  let deleted = 0;
  let freedBytes = 0;
  const deleteIds: string[] = [];

  for (const row of legacyRows) {
    if (!row?.id) continue;
    const isRef = refs.has(row.id) || refs.has(`idb-img:${row.id}`) || refs.has(`idb-media:${row.id}`);
    const dataUrl = typeof row.dataUrl === "string" ? row.dataUrl : "";
    const rowBytes = dataUrl.length + (row.blob instanceof Blob ? row.blob.size : 0);

    if (!isRef && options.dropUnreferenced) {
      deleteIds.push(row.id);
      deleted++;
      freedBytes += rowBytes;
      continue;
    }

    if (dataUrl && dataUrl.startsWith("data:")) {
      try {
        const stored = await storeDataUrlInMediaCache(dataUrl, {
          alias: row.id,
          prompt: row.prompt,
        });
        if (stored.mediaId) {
          // Verify record is safely present in media_cache before deleting legacy copy
          const verified = await new Promise<boolean>((resolve) => {
            try {
              const tx = db.transaction(MEDIA_STORE, "readonly");
              const req = tx.objectStore(MEDIA_STORE).get(stored.mediaId);
              req.onsuccess = () => resolve(Boolean(req.result?.blob));
              req.onerror = () => resolve(false);
            } catch {
              resolve(false);
            }
          });
          if (verified) {
            migrated++;
            deleteIds.push(row.id);
            deleted++;
            freedBytes += Math.max(0, rowBytes - (stored.reused ? 0 : stored.size));
          }
        }
      } catch {}
    } else if (row.blob instanceof Blob) {
      try {
        const stored = await cacheMediaBlobDeduped(row.blob, {
          alias: row.id,
          prompt: row.prompt,
          mimeType: row.blob.type || "image/webp",
          skipEviction: true,
        });
        if (stored.mediaId) {
          migrated++;
          deleteIds.push(row.id);
          deleted++;
          freedBytes += Math.max(0, rowBytes - (stored.reused ? 0 : stored.size));
        }
      } catch {}
    } else if (options.dropUnreferenced || !dataUrl) {
      deleteIds.push(row.id);
      deleted++;
      freedBytes += rowBytes;
    }
  }

  if (deleteIds.length > 0) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(IMAGES_STORE, "readwrite");
        const store = tx.objectStore(IMAGES_STORE);
        for (const id of deleteIds) store.delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  return { migrated, deleted, freedBytes };
}

/**
 * Deletes redundant runtime Cache Storage entries (like `adi-images-cache`) while
 * preserving `workbox-precache-*` app shell & font caches so offline boot keeps working.
 */
async function clearRedundantCacheStorage(): Promise<{ entriesRemoved: number; freedBytes: number }> {
  let entriesRemoved = 0;
  let freedBytes = 0;
  if (typeof caches === "undefined") return { entriesRemoved, freedBytes };

  try {
    const names = await caches.keys();
    for (const name of names) {
      if (name.startsWith("workbox-precache")) continue;
      if (name.includes("images-cache") || name.startsWith("adi-runtime-") || name === "adi-media-cache") {
        const cache = await caches.open(name);
        const keys = await cache.keys();
        for (const req of keys) {
          try {
            const resp = await cache.match(req);
            if (resp) {
              const len = Number(resp.headers.get("content-length") || 0);
              if (len > 0) freedBytes += len;
              else freedBytes += (await resp.clone().blob()).size;
            }
          } catch {}
          entriesRemoved++;
        }
        await caches.delete(name);
      }
    }
  } catch {}

  return { entriesRemoved, freedBytes };
}

/**
 * TASK 5 — Full "Clean Cache" implementation:
 * Removes duplicate records, unreferenced media, expired cache entries, legacy
 * `images_cache` duplicates, and redundant Cache Storage entries while NEVER
 * deleting any image referenced by a saved session.
 */
export async function runFullCacheCleanup(
  maxAgeDays: number = DEFAULT_CACHE_MAX_AGE_DAYS
): Promise<CacheCleanupResult> {
  const before = await getIndexedDbMediaUsage();
  const db = await getDB();
  const refs = await collectReferencedMediaKeys(db);

  // 1. Migrate & purge duplicate/unreferenced legacy `images_cache`
  const legacyRes = await migrateLegacyImagesStore(db, refs, { dropUnreferenced: true });

  // 2. Deduplicate `media_cache` by content hash
  const dedupRes = await deduplicateMediaStoreInternal(db);

  // 2b. Downscale any oversized image Blobs (>500 KB) still sitting in `media_cache`
  const downscaleRes = await downscaleOversizedMediaBlobs(db);

  // 3. Remove unreferenced media & expired entries (> maxAgeDays, never referenced)
  const cutoff = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;
  const records = await getAllMediaRecords(db);
  let unreferencedRemoved = 0;
  let expiredRemoved = 0;
  let prunedBytes = 0;
  const toDelete: string[] = [];

  for (const rec of records) {
    if (isMediaRecordReferenced(rec, refs)) continue;
    const ts = rec.lastAccessedAt || rec.cachedAt || 0;
    if (ts < cutoff) {
      expiredRemoved++;
    } else {
      unreferencedRemoved++;
    }
    prunedBytes += getMediaRecordSize(rec);
    toDelete.push(rec.mediaId);
    revokeCachedObjectUrls(rec.mediaId);
  }

  if (toDelete.length > 0) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(MEDIA_STORE, "readwrite");
        const store = tx.objectStore(MEDIA_STORE);
        for (const id of toDelete) store.delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  // 4. Enforce 100 entries / 50 MB cap
  const evictRes = await enforceMediaCacheLimit();

  // 5. Clear redundant Cache Storage entries (leaving workbox-precache intact)
  const swRes = await clearRedundantCacheStorage();

  const after = await getIndexedDbMediaUsage();
  const idbFreed = Math.max(
    before.bytes - after.bytes,
    legacyRes.freedBytes + dedupRes.freedBytes + downscaleRes.freedBytes + prunedBytes + evictRes.freedBytes
  );
  const totalFreed = idbFreed + swRes.freedBytes;

  return {
    deletedCount: legacyRes.deleted + dedupRes.duplicatesRemoved + unreferencedRemoved + expiredRemoved + evictRes.deletedCount + swRes.entriesRemoved,
    freedBytes: totalFreed,
    duplicatesRemoved: dedupRes.duplicatesRemoved,
    unreferencedRemoved,
    expiredRemoved,
    legacyImagesRemoved: legacyRes.deleted,
    cacheStorageEntriesRemoved: swRes.entriesRemoved,
    cacheStorageFreedBytes: swRes.freedBytes,
    beforeBytes: before.bytes,
    afterBytes: after.bytes,
  };
}

/**
 * Looks up the real MIME type of a stored `media_cache` record by key, URL, or alias.
 */
export async function getMediaRecordMimeType(idOrUrl: string): Promise<string | null> {
  if (!idOrUrl) return null;
  const cleanKey = extractMediaId(idOrUrl);
  try {
    const db = await getDB();
    return await new Promise<string | null>((resolve) => {
      try {
        const tx = db.transaction(MEDIA_STORE, "readonly");
        const store = tx.objectStore(MEDIA_STORE);
        const directReq = store.get(cleanKey);
        directReq.onsuccess = () => {
          const hit = directReq.result as MediaCacheRecord | undefined;
          if (hit?.mimeType || hit?.blob?.type) {
            resolve(hit.mimeType || hit.blob.type);
            return;
          }
          const cursorReq = store.openCursor();
          cursorReq.onsuccess = (e) => {
            const cursor = (e.target as IDBRequest<IDBCursorWithValue | null>).result;
            if (cursor) {
              const val = cursor.value as MediaCacheRecord;
              if (
                (Array.isArray(val.aliases) && (val.aliases.includes(cleanKey) || val.aliases.includes(idOrUrl))) ||
                val.downloadURL === idOrUrl
              ) {
                resolve(val.mimeType || val.blob?.type || null);
                return;
              }
              cursor.continue();
            } else {
              resolve(null);
            }
          };
          cursorReq.onerror = () => resolve(null);
        };
        directReq.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  } catch {
    return null;
  }
}

/**
 * Re-encodes any oversized existing image Blobs (> 500 KB) already inside `media_cache`
 * down to <= 1600px WebP quality 0.82 (<= 500 KB), regenerates their 256px thumbnail,
 * and keeps every old ID/alias intact so ZERO existing chat or gallery references break.
 */
async function downscaleOversizedMediaBlobs(
  db: IDBDatabase
): Promise<{ downscaledCount: number; freedBytes: number }> {
  let downscaledCount = 0;
  let freedBytes = 0;
  if (typeof document === "undefined") return { downscaledCount, freedBytes };

  const records = await getAllMediaRecords(db);
  for (const rec of records) {
    if (!rec?.blob || !(rec.blob instanceof Blob)) continue;
    const mime = (rec.mimeType || rec.blob.type || "").toLowerCase();
    if (!mime.startsWith("image/") || mime.includes("svg")) continue;
    if (rec.blob.size <= DEFAULT_TARGET_MAX_BYTES) continue;

    try {
      const oldSize = getMediaRecordSize(rec);
      const opt = await downscaleImageToBlob(rec.blob, {
        maxEdge: DEFAULT_IMAGE_MAX_EDGE,
        quality: DEFAULT_IMAGE_QUALITY,
        targetMaxBytes: DEFAULT_TARGET_MAX_BYTES,
      });
      if (opt.blob.size >= rec.blob.size) continue;

      const newHashKey = await computeContentHashKey(opt.blob);
      const newThumb = await createThumbnailBlob(opt.blob);
      const mergedAliases = new Set<string>(rec.aliases || []);
      if (rec.mediaId !== newHashKey) mergedAliases.add(rec.mediaId);

      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(MEDIA_STORE, "readwrite");
          const store = tx.objectStore(MEDIA_STORE);
          const getExisting = store.get(newHashKey);
          getExisting.onsuccess = () => {
            const existing = getExisting.result as MediaCacheRecord | undefined;
            if (existing) {
              const allAliases = new Set<string>(existing.aliases || []);
              mergedAliases.forEach((a) => allAliases.add(a));
              store.put({
                ...existing,
                aliases: Array.from(allAliases),
                downloadURL: existing.downloadURL || sanitizeDownloadUrlForStore(rec.downloadURL),
                thumbnailBlob: existing.thumbnailBlob || newThumb || null,
                lastAccessedAt: Math.max(existing.lastAccessedAt || 0, rec.lastAccessedAt || 0),
              });
            } else {
              store.put({
                ...rec,
                mediaId: newHashKey,
                blob: opt.blob,
                thumbnailBlob: newThumb || rec.thumbnailBlob || null,
                mimeType: opt.blob.type || "image/webp",
                size: opt.blob.size,
                width: opt.width || rec.width,
                height: opt.height || rec.height,
                downloadURL: sanitizeDownloadUrlForStore(rec.downloadURL),
                aliases: Array.from(mergedAliases),
              });
            }
            if (rec.mediaId !== newHashKey) {
              store.delete(rec.mediaId);
              revokeCachedObjectUrls(rec.mediaId);
            }
          };
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      });

      const newSize = opt.blob.size + (newThumb?.size || 0);
      freedBytes += Math.max(0, oldSize - newSize);
      downscaledCount++;
    } catch {}
  }

  return { downscaledCount, freedBytes };
}

/**
 * TASK 7 — One-time migration guarded by `localStorage` flag `adi_storage_dedup_migrated_v1`.
 * Safely moves inline base64 out of `sessions`, migrates `images_cache` into `media_cache`
 * as deduplicated WebP Blobs, merges duplicates by SHA-256 hash, removes provably
 * unreferenced base64 duplicates, clears redundant `adi-images-cache`, and logs reclaimed MB.
 */
export async function runStorageDedupMigration(): Promise<{
  ran: boolean;
  beforeBytes: number;
  afterBytes: number;
  reclaimedBytes: number;
  duplicatesRemoved: number;
  sessionsCleaned: number;
  legacyMigrated: number;
  swFreedBytes: number;
} | null> {
  if (typeof window === "undefined") return null;
  try {
    if (localStorage.getItem(STORAGE_MIGRATION_FLAG) === "1") {
      return {
        ran: false,
        beforeBytes: 0,
        afterBytes: 0,
        reclaimedBytes: 0,
        duplicatesRemoved: 0,
        sessionsCleaned: 0,
        legacyMigrated: 0,
        swFreedBytes: 0,
      };
    }
  } catch {
    return null;
  }

  try {
    const db = await getDB();
    const beforeUsage = await getIndexedDbMediaUsage();
    const beforeTotal = beforeUsage.bytes + beforeUsage.sessionsStoreBytes;

    // Step A: Offload inline base64 from `sessions` into content-hashed Blobs in `media_cache`
    const allStoredSessions = await new Promise<StoredSession[]>((resolve) => {
      try {
        const tx = db.transaction(SESSIONS_STORE, "readonly");
        const req = tx.objectStore(SESSIONS_STORE).getAll();
        req.onsuccess = () => resolve((req.result as StoredSession[]) || []);
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });

    let sessionsCleaned = 0;
    for (const raw of allStoredSessions) {
      const asChat = deserializeSession(raw);
      const externalized = await externalizeSessionInlineMedia(asChat);
      if (externalized !== asChat) {
        const serialized = serializeSession(externalized, raw.userId);
        await new Promise<void>((resolve) => {
          try {
            const tx = db.transaction(SESSIONS_STORE, "readwrite");
            const req = tx.objectStore(SESSIONS_STORE).put(serialized);
            req.onsuccess = () => resolve();
            req.onerror = () => resolve();
          } catch {
            resolve();
          }
        });
        sessionsCleaned++;
      }
    }

    // Recompute referenced keys AFTER offloading inline data URLs
    const refs = await collectReferencedMediaKeys(db);

    // Step B: Migrate `images_cache` base64 records into `media_cache`, then drop verified/unreferenced copies
    const legacyRes = await migrateLegacyImagesStore(db, refs, { dropUnreferenced: true });

    // Step C: Deduplicate `media_cache` by SHA-256 content hash & strip base64 from `downloadURL`
    const dedupRes = await deduplicateMediaStoreInternal(db);

    // Step C2: Downscale any pre-existing oversized image Blobs (> 500 KB) inside `media_cache`
    const downscaleRes = await downscaleOversizedMediaBlobs(db);

    // Step D: Drop redundant Cache Storage entries (adi-images-cache) while preserving workbox-precache-*
    const swRes = await clearRedundantCacheStorage();

    // Step E: Apply soft eviction cap (100 entries / 50 MB), never touching referenced items
    await enforceMediaCacheLimit();

    const afterUsage = await getIndexedDbMediaUsage();
    const afterTotal = afterUsage.bytes + afterUsage.sessionsStoreBytes;
    const reclaimedBytes = Math.max(0, beforeTotal - afterTotal) + swRes.freedBytes;

    localStorage.setItem(STORAGE_MIGRATION_FLAG, "1");

    console.info(
      `[AdiStorageMigration] Complete — Before: ${(beforeTotal / (1024 * 1024)).toFixed(2)} MB | After: ${(afterTotal / (1024 * 1024)).toFixed(2)} MB | Reclaimed: ${(reclaimedBytes / (1024 * 1024)).toFixed(2)} MB (sessions externalized: ${sessionsCleaned}, legacy migrated/pruned: ${legacyRes.migrated}/${legacyRes.deleted}, duplicates merged: ${dedupRes.duplicatesRemoved}, images downscaled: ${downscaleRes.downscaledCount}, SW cache cleared: ${(swRes.freedBytes / (1024 * 1024)).toFixed(2)} MB)`
    );

    if (import.meta.env.DEV) {
      await auditBrowserStorage("Post-Migration");
    }

    return {
      ran: true,
      beforeBytes: beforeTotal,
      afterBytes: afterTotal,
      reclaimedBytes,
      duplicatesRemoved: dedupRes.duplicatesRemoved,
      sessionsCleaned,
      legacyMigrated: legacyRes.migrated,
      swFreedBytes: swRes.freedBytes,
    };
  } catch (err) {
    console.warn("[AdiStorageMigration] Migration error (will retry next load):", err);
    return null;
  }
}
