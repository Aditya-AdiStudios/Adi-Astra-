import { ChatSession, Message } from "../types";

const DB_NAME = "adi_ai_chat_cache_v2";
const DB_VERSION = 3;
const SESSIONS_STORE = "sessions";
const IMAGES_STORE = "images_cache";
const MEDIA_STORE = "media_cache";

let dbInstance: IDBDatabase | null = null;
let isInitializing = false;
let initPromise: Promise<IDBDatabase> | null = null;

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

      // Sessions object store
      if (!db.objectStoreNames.contains(SESSIONS_STORE)) {
        const sessionStore = db.createObjectStore(SESSIONS_STORE, { keyPath: "id" });
        sessionStore.createIndex("userId", "userId", { unique: false });
        sessionStore.createIndex("updatedAt", "updatedAt", { unique: false });
        sessionStore.createIndex("createdAt", "createdAt", { unique: false });
      }

      // Generated Images object store (to preserve high-res base64 / blob across reloads)
      if (!db.objectStoreNames.contains(IMAGES_STORE)) {
        const imageStore = db.createObjectStore(IMAGES_STORE, { keyPath: "id" });
        imageStore.createIndex("createdAt", "createdAt", { unique: false });
      }

      // Media Cache object store (for binary blobs: images, videos, audio)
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
      };
      resolve(dbInstance);
    };

    request.onerror = (event: Event) => {
      const err = (event.target as IDBOpenDBRequest).error;
      console.warn("[IndexedDB] Failed to open database:", err);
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

function serializeSession(session: ChatSession, userId?: string): StoredSession {
  const cTime = session.createdAt instanceof Date ? session.createdAt.getTime() : (typeof session.createdAt === 'number' ? session.createdAt : Date.now());
  const uTime = session.updatedAt instanceof Date ? session.updatedAt.getTime() : (typeof session.updatedAt === 'number' ? session.updatedAt : cTime);

  return {
    id: session.id,
    title: session.title || "New Conversation",
    userId: userId || "local_user",
    createdAt: cTime,
    updatedAt: uTime,
    isPinned: session.isPinned || false,
    messages: (session.messages || []).map((m) => ({
      ...m,
      timestamp: m.timestamp instanceof Date ? m.timestamp.getTime() : (typeof m.timestamp === 'number' ? m.timestamp : Date.now()),
      // Preserve all media and attachments
      generatedImages: m.generatedImages ? [...m.generatedImages] : undefined,
      generatedVideos: m.generatedVideos ? [...m.generatedVideos] : undefined,
      generatedAudios: m.generatedAudios ? [...m.generatedAudios] : undefined,
      originalImageForEdit: m.originalImageForEdit,
      attachments: m.attachments ? [...m.attachments] : undefined,
      mediaItems: m.mediaItems ? [...m.mediaItems] : undefined,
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
  return session.messages.some((m) => m.role === "user" && m.content && m.content.trim().length > 0 || (m.attachments && m.attachments.length > 0));
}

/**
 * Persists a single chat session to IndexedDB.
 * Only persists if the session has at least one user message (started conversation).
 */
export async function saveSessionToIndexedDB(session: ChatSession, userId?: string): Promise<void> {
  // If the session has no user messages or is a temporary chat, do NOT persist it to chat history
  if (!isSessionStarted(session) || session.isTemporary) {
    return;
  }

  try {
    const db = await getDB();

    return new Promise((resolve, reject) => {
      const tx = db.transaction(SESSIONS_STORE, "readwrite");
      const store = tx.objectStore(SESSIONS_STORE);
      const getReq = store.get(session.id);

      getReq.onsuccess = () => {
        const existing = getReq.result as StoredSession | undefined;
        const serialized = serializeSession(session, userId);

        if (existing?.messages) {
          const oldMap = new Map(existing.messages.map((m) => [m.id, m]));
          serialized.messages = serialized.messages.map((m) => {
            const oldMsg = oldMap.get(m.id);
            if (oldMsg) {
              const hasNewImgs = m.generatedImages && m.generatedImages.length > 0 && !m.generatedImages[0].startsWith("idb-");
              const hasOldImgs = oldMsg.generatedImages && oldMsg.generatedImages.length > 0 && !oldMsg.generatedImages[0].startsWith("idb-");
              if (!hasNewImgs && hasOldImgs) {
                m.generatedImages = oldMsg.generatedImages;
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
            }
            return m;
          });
        }

        const putReq = store.put(serialized);
        putReq.onsuccess = () => resolve();
        putReq.onerror = () => reject(putReq.error);
      };

      getReq.onerror = () => {
        const serialized = serializeSession(session, userId);
        const putReq = store.put(serialized);
        putReq.onsuccess = () => resolve();
        putReq.onerror = () => reject(putReq.error);
      };
    });
  } catch (err) {
    // Fallback to localStorage safely
    console.warn("[IndexedDB] Falling back to localStorage for single session:", err);
    try {
      const key = `adi_session_${userId || "local"}_${session.id}`;
      localStorage.setItem(key, JSON.stringify(serializeSession(session, userId)));
    } catch {}
  }
}

/**
 * Persists an array of sessions to IndexedDB, filtering out any empty/unstarted chats.
 */
export async function saveSessionsToIndexedDB(sessions: ChatSession[], userId?: string): Promise<void> {
  const startedSessions = sessions.filter((s) => isSessionStarted(s) && !s.isTemporary);

  try {
    const db = await getDB();

    return new Promise((resolve, reject) => {
      const tx = db.transaction(SESSIONS_STORE, "readwrite");
      const store = tx.objectStore(SESSIONS_STORE);

      for (const session of startedSessions) {
        const getReq = store.get(session.id);
        getReq.onsuccess = () => {
          const existing = getReq.result as StoredSession | undefined;
          const serialized = serializeSession(session, userId);

          if (existing?.messages) {
            const oldMap = new Map(existing.messages.map((m) => [m.id, m]));
            serialized.messages = serialized.messages.map((m) => {
              const oldMsg = oldMap.get(m.id);
              if (oldMsg) {
                const hasNewImgs = m.generatedImages && m.generatedImages.length > 0 && !m.generatedImages[0].startsWith("idb-");
                const hasOldImgs = oldMsg.generatedImages && oldMsg.generatedImages.length > 0 && !oldMsg.generatedImages[0].startsWith("idb-");
                if (!hasNewImgs && hasOldImgs) {
                  m.generatedImages = oldMsg.generatedImages;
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
              }
              return m;
            });
          }

          store.put(serialized);
        };
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn("[IndexedDB] Fallback for saveSessions:", err);
    try {
      const storageKey = `adi_chat_sessions_${userId || "local"}`;
      localStorage.setItem(storageKey, JSON.stringify(startedSessions.map((s) => serializeSession(s, userId))));
    } catch {}
  }
}

/**
 * Loads all saved sessions from IndexedDB for a given userId.
 * Only returns sessions that have been started (contain at least 1 user message).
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

        // Filter by userId and verify the session was started
        const userList = rawList
          .filter((s) => !userId || !s.userId || s.userId === currentUid || s.userId === "local_user")
          .map(deserializeSession)
          .filter((s) => isSessionStarted(s) && !s.isTemporary)
          // Filter out generic unedited "New Chat" title if user already started
          .map((s) => {
            if (s.title === "New Chat" || s.title === "New Conversation") {
              const firstUserMsg = s.messages.find((m) => m.role === "user")?.content || "";
              const derivedTitle = firstUserMsg.trim() ? firstUserMsg.slice(0, 30) + (firstUserMsg.length > 30 ? "..." : "") : "Conversation";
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
 * Cache high-resolution image data URL in IndexedDB.
 */
export async function cacheGeneratedImage(id: string, dataUrl: string, prompt?: string): Promise<void> {
  try {
    const db = await getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(IMAGES_STORE, "readwrite");
      const store = tx.objectStore(IMAGES_STORE);
      const req = store.put({
        id,
        dataUrl,
        prompt,
        createdAt: Date.now(),
      });
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn("[IndexedDB] Image cache error:", err);
  }
}

/**
 * Retrieve cached image data URL from IndexedDB.
 */
export async function getCachedImage(id: string): Promise<string | null> {
  try {
    const db = await getDB();
    return new Promise((resolve) => {
      const tx = db.transaction(IMAGES_STORE, "readonly");
      const store = tx.objectStore(IMAGES_STORE);
      const req = store.get(id);

      req.onsuccess = () => {
        resolve(req.result?.dataUrl || null);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

/**
 * Cache binary media blob (image, video, audio) in IndexedDB media_cache store.
 */
export async function cacheMediaBlob(
  mediaId: string,
  blob: Blob,
  mimeType: string,
  downloadURL?: string
): Promise<void> {
  try {
    const db = await getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(MEDIA_STORE, "readwrite");
      const store = tx.objectStore(MEDIA_STORE);
      const req = store.put({
        mediaId,
        blob,
        mimeType,
        downloadURL: downloadURL || "",
        cachedAt: Date.now(),
      });
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn("[IndexedDB] Media blob cache error:", err);
  }
}

/**
 * Retrieve cached media blob from IndexedDB by mediaId or downloadURL.
 */
export async function getCachedMediaBlob(
  idOrUrl: string
): Promise<{ blob: Blob; mimeType: string; objectUrl: string } | null> {
  if (!idOrUrl) return null;
  try {
    const db = await getDB();
    return new Promise((resolve) => {
      const tx = db.transaction(MEDIA_STORE, "readonly");
      const store = tx.objectStore(MEDIA_STORE);
      
      // Try direct mediaId lookup first
      const req = store.get(idOrUrl);
      req.onsuccess = () => {
        if (req.result && req.result.blob) {
          const objectUrl = URL.createObjectURL(req.result.blob);
          resolve({ blob: req.result.blob, mimeType: req.result.mimeType, objectUrl });
          return;
        }

        // Try downloadURL index lookup
        try {
          const urlIndex = store.index("downloadURL");
          const urlReq = urlIndex.get(idOrUrl);
          urlReq.onsuccess = () => {
            if (urlReq.result && urlReq.result.blob) {
              const objectUrl = URL.createObjectURL(urlReq.result.blob);
              resolve({ blob: urlReq.result.blob, mimeType: urlReq.result.mimeType, objectUrl });
            } else {
              resolve(null);
            }
          };
          urlReq.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}
