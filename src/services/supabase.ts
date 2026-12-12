import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { ChatSession, Message } from '../types';
import { apiFetch } from '../config/api';

// Environment variables for Supabase (client-side & server-side)
// Automatically strips trailing /rest/v1 or /rest/v1/ and slashes if user pasted the REST endpoint
export const getCleanSupabaseUrl = (): string => {
  const raw = (
    (typeof import.meta !== 'undefined' && import.meta.env?.VITE_SUPABASE_URL) ||
    (typeof process !== 'undefined' && (process.env?.VITE_SUPABASE_URL || process.env?.SUPABASE_URL)) ||
    ''
  ).trim();
  return raw.replace(/\/rest\/v1\/?$/, '').replace(/\/+$/, '');
};

export const getSupabaseAnonKey = (): string => {
  return (
    (typeof import.meta !== 'undefined' && import.meta.env?.VITE_SUPABASE_ANON_KEY) ||
    (typeof process !== 'undefined' && (process.env?.VITE_SUPABASE_ANON_KEY || process.env?.SUPABASE_ANON_KEY)) ||
    ''
  ).trim();
};

export const isSupabaseConfigured = (): boolean => {
  const url = getCleanSupabaseUrl();
  const key = getSupabaseAnonKey();
  return Boolean(
    url &&
    key &&
    url.startsWith('http') &&
    !url.includes('placeholder') &&
    !url.includes('your-project')
  );
};

let supabaseInstance: SupabaseClient | null = null;

export const getSupabase = (): SupabaseClient | null => {
  if (!isSupabaseConfigured()) return null;
  if (!supabaseInstance) {
    try {
      const url = getCleanSupabaseUrl();
      const key = getSupabaseAnonKey();
      supabaseInstance = createClient(url, key, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
      });
    } catch (err) {
      console.warn('[Supabase] Initialization error:', err);
      return null;
    }
  }
  return supabaseInstance;
};

// ============================================================================
// CHAT SESSIONS & MESSAGES PERSISTENCE
// ============================================================================

export interface SupabaseSessionRow {
  id: string;
  user_id: string;
  title: string;
  model?: string;
  is_pinned?: boolean;
  metadata?: any;
  created_at: string;
  updated_at: string;
  last_message_at?: string;
}

export interface SupabaseMessageRow {
  id: string;
  session_id: string;
  user_id: string;
  role: string;
  content: string;
  metadata?: any;
  created_at: string;
  updated_at?: string;
}

// Helper to get authorization headers with cryptographic Firebase ID Token
async function getAuthHeaders(userId: string): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  try {
    const { auth, ensureFirebaseAuth } = await import('./firebase');
    let user = auth.currentUser;
    if (!user) {
      user = await ensureFirebaseAuth();
    }
    if (user && typeof user.getIdToken === 'function') {
      const token = await user.getIdToken();
      if (token) headers['Authorization'] = `Bearer ${token}`;
    }
  } catch (err) {
    console.warn('[Supabase AuthHeaders] Token retrieval warning:', err);
  }
  return headers;
}

let bridgeUnavailableUntil = 0;

function isBridgeTemporarilyUnavailable(): boolean {
  return Date.now() < bridgeUnavailableUntil;
}

function markBridgeResponse(res: Response): void {
  if (res.status === 503) {
    bridgeUnavailableUntil = Date.now() + 60_000;
  } else if (res.ok) {
    bridgeUnavailableUntil = 0;
  }
}

/**
 * Persist a complete session and its messages to Supabase.
 * Uses verified server-side bridge for strict user isolation and security.
 */
export async function saveSessionToSupabase(session: ChatSession, userId: string): Promise<boolean> {
  if (!userId || !session.id) return false;

  // 1. Try secure server-side bridge first
  if (!isBridgeTemporarilyUnavailable()) {
    try {
      const headers = await getAuthHeaders(userId);
      const res = await apiFetch('/api/supabase/bridge/session', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          session: {
            id: session.id,
            user_id: userId,
            title: session.title || 'New Chat',
            model: (session as any).model || 'auto',
            isPinned: Boolean(session.isPinned),
            metadata: {
              messageCount: session.messages?.length || 0,
              isArchived: Boolean(session.isArchived),
            },
            createdAt: session.createdAt instanceof Date ? session.createdAt.toISOString() : new Date(session.createdAt || Date.now()).toISOString(),
            updatedAt: session.updatedAt instanceof Date ? session.updatedAt.toISOString() : new Date().toISOString(),
          },
          messages: (session.messages || []).map((m) => ({
            id: m.id,
            session_id: session.id,
            user_id: userId,
            role: m.role,
            content: m.content || '',
            metadata: {
              attachments: m.attachments || [],
              mediaItems: m.mediaItems || [],
              generatedImages: m.generatedImages || [],
              generatedVideos: m.generatedVideos || [],
              generatedAudios: m.generatedAudios || [],
              webSources: m.webSources || [],
              pluginSources: m.pluginSources || [],
              artifacts: m.artifacts || [],
              isStudyMode: m.isStudyMode || false,
              modelUsed: (m as any).modelUsed || m.actualModelUsed,
              actualModelUsed: m.actualModelUsed,
              responseModelPublicId: m.responseModelPublicId,
              responseDurationMs: m.responseDurationMs,
              creationMode: m.creationMode,
            },
            created_at: m.timestamp instanceof Date ? m.timestamp.toISOString() : new Date(m.timestamp || Date.now()).toISOString(),
          })),
        }),
      });
      markBridgeResponse(res);

      if (res.ok) {
        return true;
      }
    } catch (bridgeErr) {
      console.warn('[Supabase Bridge] saveSession fallback notice:', bridgeErr);
    }
  }

  // 2. Direct client fallback if Supabase Auth is active
  const client = getSupabase();
  if (!client) return false;

  try {
    const sessionCreatedAt = session.createdAt instanceof Date ? session.createdAt.toISOString() : new Date(session.createdAt || Date.now()).toISOString();
    const sessionUpdatedAt = session.updatedAt instanceof Date ? session.updatedAt.toISOString() : new Date().toISOString();

    const { error: sessionError } = await client
      .from('chat_sessions')
      .upsert({
        id: session.id,
        user_id: userId,
        title: session.title || 'New Chat',
        model: (session as any).model || 'auto',
        is_pinned: Boolean(session.isPinned),
        metadata: {
          messageCount: session.messages?.length || 0,
          isArchived: Boolean(session.isArchived),
        },
        created_at: sessionCreatedAt,
        updated_at: sessionUpdatedAt,
        last_message_at: sessionUpdatedAt,
      }, { onConflict: 'id' });

    if (sessionError) {
      return false;
    }

    if (session.messages && session.messages.length > 0) {
      const messageRows = session.messages.map((m) => {
        const msgCreatedAt = m.timestamp instanceof Date ? m.timestamp.toISOString() : new Date(m.timestamp || Date.now()).toISOString();
        return {
          id: m.id,
          session_id: session.id,
          user_id: userId,
          role: m.role,
          content: m.content || '',
          metadata: {
            attachments: m.attachments || [],
            generatedImages: m.generatedImages || [],
            generatedVideos: m.generatedVideos || [],
            generatedAudios: m.generatedAudios || [],
            webSources: m.webSources || [],
            pluginSources: m.pluginSources || [],
            artifacts: m.artifacts || [],
            isStudyMode: m.isStudyMode || false,
            modelUsed: (m as any).modelUsed,
          },
          created_at: msgCreatedAt,
          updated_at: sessionUpdatedAt,
        };
      });

      for (let i = 0; i < messageRows.length; i += 50) {
        const batch = messageRows.slice(i, i + 50);
        await client.from('messages').upsert(batch, { onConflict: 'id' });
      }
    }

    return true;
  } catch (err: any) {
    return false;
  }
}

/**
 * Load all sessions and their messages for a specific user from Supabase.
 * Tries the verified server-side bridge first to uphold strict user isolation.
 */
export async function loadSessionsFromSupabase(userId: string): Promise<ChatSession[] | null> {
  if (!userId) return null;

  // 1. Try secure server-side bridge first
  if (!isBridgeTemporarilyUnavailable()) {
    try {
      const headers = await getAuthHeaders(userId);
      const res = await apiFetch('/api/supabase/bridge/sessions', {
        method: 'GET',
        headers,
      });
      markBridgeResponse(res);

      if (res.ok) {
        const json = await res.json();
        if (json.success && Array.isArray(json.sessions)) {
          const messageMap = new Map<string, Message[]>();
          for (const row of json.messages || []) {
            const meta = row.metadata || {};
            const msg: Message = {
              id: row.id,
              role: row.role as any,
              content: row.content || '',
              timestamp: new Date(row.created_at),
              attachments: meta.attachments || [],
              mediaItems: meta.mediaItems || [],
              generatedImages: meta.generatedImages || [],
              generatedVideos: meta.generatedVideos || [],
              generatedAudios: meta.generatedAudios || [],
              webSources: meta.webSources || [],
              pluginSources: meta.pluginSources || [],
              artifacts: meta.artifacts || [],
              isStudyMode: meta.isStudyMode || false,
              actualModelUsed: meta.actualModelUsed || meta.modelUsed,
              responseModelPublicId: meta.responseModelPublicId,
              responseDurationMs: meta.responseDurationMs,
              creationMode: meta.creationMode,
            };
            if (!messageMap.has(row.session_id)) messageMap.set(row.session_id, []);
            messageMap.get(row.session_id)!.push(msg);
          }

          return json.sessions.map((row: any) => ({
            id: row.id,
            title: row.title || 'New Chat',
            messages: messageMap.get(row.id) || [],
            createdAt: new Date(row.created_at),
            updatedAt: new Date(row.updated_at || row.created_at),
            isPinned: Boolean(row.is_pinned),
            isArchived: Boolean(row.metadata?.isArchived),
          }));
        }
      }
    } catch (bridgeErr) {
      console.warn('[Supabase Bridge] loadSessions fallback notice:', bridgeErr);
    }
  }

  // 2. Direct client fallback
  const client = getSupabase();
  if (!client) return null;

  try {
    const { data: sessionRows, error: sErr } = await client
      .from('chat_sessions')
      .select('*')
      .eq('user_id', userId)
      .order('updated_at', { ascending: false });

    if (sErr || !sessionRows) {
      return null;
    }

    if (sessionRows.length === 0) return [];

    const sessionIds = sessionRows.map((s) => s.id);
    const { data: messageRows } = await client
      .from('messages')
      .select('*')
      .in('session_id', sessionIds)
      .order('created_at', { ascending: true });

    const messageMap = new Map<string, Message[]>();
    for (const row of messageRows || []) {
      const meta = row.metadata || {};
      const msg: Message = {
        id: row.id,
        role: row.role as any,
        content: row.content || '',
        timestamp: new Date(row.created_at),
        attachments: meta.attachments || [],
        mediaItems: meta.mediaItems || [],
        generatedImages: meta.generatedImages || [],
        generatedVideos: meta.generatedVideos || [],
        generatedAudios: meta.generatedAudios || [],
        webSources: meta.webSources || [],
        pluginSources: meta.pluginSources || [],
        artifacts: meta.artifacts || [],
        isStudyMode: meta.isStudyMode || false,
        actualModelUsed: meta.actualModelUsed || meta.modelUsed,
        responseModelPublicId: meta.responseModelPublicId,
        responseDurationMs: meta.responseDurationMs,
        creationMode: meta.creationMode,
      };

      if (!messageMap.has(row.session_id)) {
        messageMap.set(row.session_id, []);
      }
      messageMap.get(row.session_id)!.push(msg);
    }

    return sessionRows.map((row) => ({
      id: row.id,
      title: row.title || 'New Chat',
      messages: messageMap.get(row.id) || [],
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at || row.created_at),
      isPinned: Boolean(row.is_pinned),
      isArchived: Boolean(row.metadata?.isArchived),
    }));
  } catch {
    return null;
  }
}

/**
 * Delete a session and cascading messages from Supabase.
 */
export async function deleteSessionFromSupabase(sessionId: string, userId: string): Promise<boolean> {
  if (!userId || !sessionId) return false;

  // 1. Try secure bridge
  if (!isBridgeTemporarilyUnavailable()) {
    try {
      const headers = await getAuthHeaders(userId);
      const res = await apiFetch(`/api/supabase/bridge/session/${encodeURIComponent(sessionId)}`, {
        method: 'DELETE',
        headers,
      });
      markBridgeResponse(res);
      if (res.ok) return true;
    } catch {}
  }

  // 2. Direct client fallback
  const client = getSupabase();
  if (!client) return false;

  try {
    const { error } = await client
      .from('chat_sessions')
      .delete()
      .eq('id', sessionId)
      .eq('user_id', userId);

    return !error;
  } catch {
    return false;
  }
}

// ============================================================================
// USER SETTINGS & MEMORIES PERSISTENCE
// ============================================================================

export async function saveUserSettingsToSupabase(userId: string, settings: any): Promise<boolean> {
  if (!userId) return false;

  // 1. Try verified server bridge first
  if (!isBridgeTemporarilyUnavailable()) {
    try {
      const headers = await getAuthHeaders(userId);
      const res = await apiFetch('/api/supabase/bridge/settings', {
        method: 'POST',
        headers,
        body: JSON.stringify({ settings }),
      });
      markBridgeResponse(res);
      if (res.ok) return true;
    } catch {}
  }

  // 2. Direct client fallback (when using native Supabase Auth)
  const client = getSupabase();
  if (!client) return false;

  try {
    const { error } = await client
      .from('user_settings')
      .upsert({
        user_id: userId,
        settings,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id' });

    return !error;
  } catch (err: any) {
    console.warn('[Supabase] saveUserSettings exception:', err?.message || err);
    return false;
  }
}

export async function loadUserSettingsFromSupabase(userId: string): Promise<any | null> {
  if (!userId) return null;

  // 1. Try verified server bridge first
  if (!isBridgeTemporarilyUnavailable()) {
    try {
      const headers = await getAuthHeaders(userId);
      const res = await apiFetch('/api/supabase/bridge/settings', { headers });
      markBridgeResponse(res);
      if (res.ok) {
        const body = await res.json();
        if (body && body.settings !== undefined) return body.settings;
      }
    } catch {}
  }

  // 2. Direct client fallback
  const client = getSupabase();
  if (!client) return null;

  try {
    const { data, error } = await client
      .from('user_settings')
      .select('settings')
      .eq('user_id', userId)
      .maybeSingle();

    if (error || !data) return null;
    return data.settings;
  } catch {
    return null;
  }
}

export async function saveUserMemoryToSupabase(userId: string, memoryData: { summary?: string; memories?: string[] }): Promise<boolean> {
  if (!userId) return false;

  // 1. Try verified server bridge first
  if (!isBridgeTemporarilyUnavailable()) {
    try {
      const headers = await getAuthHeaders(userId);
      const res = await apiFetch('/api/supabase/bridge/memories', {
        method: 'POST',
        headers,
        body: JSON.stringify(memoryData),
      });
      markBridgeResponse(res);
      if (res.ok) return true;
    } catch {}
  }

  // 2. Direct client fallback
  const client = getSupabase();
  if (!client) return false;

  try {
    const { error } = await client
      .from('user_memories')
      .upsert({
        user_id: userId,
        summary: memoryData.summary || '',
        memories: memoryData.memories || [],
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id' });

    return !error;
  } catch (err: any) {
    console.warn('[Supabase] saveUserMemory exception:', err?.message || err);
    return false;
  }
}

export async function loadUserMemoryFromSupabase(userId: string): Promise<{ summary: string; memories: string[] } | null> {
  if (!userId) return null;

  // 1. Try verified server bridge first
  if (!isBridgeTemporarilyUnavailable()) {
    try {
      const headers = await getAuthHeaders(userId);
      const res = await apiFetch('/api/supabase/bridge/memories', { headers });
      markBridgeResponse(res);
      if (res.ok) {
        const body = await res.json();
        if (body) {
          return {
            summary: body.summary || '',
            memories: Array.isArray(body.memories) ? body.memories : [],
          };
        }
      }
    } catch {}
  }

  // 2. Direct client fallback
  const client = getSupabase();
  if (!client) return null;

  try {
    const { data, error } = await client
      .from('user_memories')
      .select('summary, memories')
      .eq('user_id', userId)
      .maybeSingle();

    if (error || !data) return null;
    return {
      summary: data.summary || '',
      memories: Array.isArray(data.memories) ? data.memories : [],
    };
  } catch {
    return null;
  }
}

export async function deleteMediaFromSupabase(storagePath: string, userId: string): Promise<boolean> {
  if (!storagePath || !userId) return false;

  // 1. Try verified server bridge
  try {
    const headers = await getAuthHeaders(userId);
    const res = await apiFetch('/api/supabase/bridge/media', {
      method: 'DELETE',
      headers,
      body: JSON.stringify({ storagePath }),
    });
    if (res.ok) return true;
  } catch {}

  // 2. Direct client fallback
  const client = getSupabase();
  if (!client) return false;

  try {
    if (!storagePath.startsWith(`${userId}/`)) return false;
    const { error } = await client.storage.from(MEDIA_BUCKET).remove([storagePath]);
    return !error;
  } catch {
    return false;
  }
}

// ============================================================================
// SUPABASE STORAGE FOR MEDIA FILES
// ============================================================================

const MEDIA_BUCKET = 'adi-media';

/**
 * Uploads media file/blob/base64 to Supabase Storage bucket.
 * Uses secure server-side bridge with private storage and signed URLs.
 */
export async function uploadMediaToSupabaseStorage(
  payload: Blob | File | string,
  fileName: string,
  mimeType: string,
  userId: string,
  metadata?: any
): Promise<{ publicUrl: string; storagePath: string } | null> {
  if (!userId) return null;

  try {
    let base64Data: string;

    if (typeof payload === 'string') {
      base64Data = payload;
    } else {
      // Convert Blob/File to base64
      base64Data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result as string);
        reader.onerror = reject;
        reader.readAsDataURL(payload);
      });
    }

    // 1. Try secure server-side bridge (handles private bucket & generates secure signed URL)
    try {
      const headers = await getAuthHeaders(userId);
      const res = await apiFetch('/api/supabase/bridge/media/upload', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          fileData: base64Data,
          fileName,
          mimeType,
          sessionId: metadata?.conversationId || metadata?.sessionId,
          metadata,
        }),
      });

      if (res.ok) {
        const json = await res.json();
        if (json.success && json.downloadURL) {
          return {
            publicUrl: json.downloadURL, // Authenticated signed URL
            storagePath: json.storagePath,
          };
        }
      }
    } catch (bridgeErr) {
      console.warn('[Supabase Media Bridge] Upload fallback notice:', bridgeErr);
    }

    // 2. Direct client fallback (when user is signed in to Supabase directly)
    const client = getSupabase();
    if (!client) return null;

    let blob: Blob;
    if (typeof payload === 'string') {
      if (payload.startsWith('data:')) {
        const parts = payload.split(',');
        const mimeMatch = parts[0].match(/:(.*?);/);
        const resolvedMime = mimeMatch ? mimeMatch[1] : mimeType;
        const bstr = atob(parts[1]);
        const n = bstr.length;
        const u8arr = new Uint8Array(n);
        for (let i = 0; i < n; i++) {
          u8arr[i] = bstr.charCodeAt(i);
        }
        blob = new Blob([u8arr], { type: resolvedMime });
      } else {
        blob = new Blob([payload], { type: mimeType });
      }
    } else {
      blob = payload;
    }

    const safeFileName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storagePath = `${userId}/${Date.now()}_${safeFileName}`;

    const { error } = await client.storage
      .from(MEDIA_BUCKET)
      .upload(storagePath, blob, {
        contentType: mimeType,
        upsert: true,
      });

    if (error) {
      return null;
    }

    // Get signed URL for private bucket
    const { data: signData } = await client.storage
      .from(MEDIA_BUCKET)
      .createSignedUrl(storagePath, 7 * 24 * 60 * 60);

    const downloadURL = signData?.signedUrl || '';

    return {
      publicUrl: downloadURL,
      storagePath,
    };
  } catch (err: any) {
    return null;
  }
}

// ============================================================================
// DATA MIGRATION UTILITY
// ============================================================================

export interface MigrationReport {
  totalSessions: number;
  migratedSessions: number;
  failedSessions: number;
  errors: string[];
}

export async function migrateLocalDataToSupabase(
  sessions: ChatSession[],
  userId: string,
  userSettings?: any,
  userMemory?: any
): Promise<MigrationReport> {
  const report: MigrationReport = {
    totalSessions: sessions.length,
    migratedSessions: 0,
    failedSessions: 0,
    errors: [],
  };

  if (!isSupabaseConfigured()) {
    report.errors.push('Supabase is not configured. Please add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to your environment.');
    return report;
  }

  // 1. Migrate settings
  if (userSettings) {
    await saveUserSettingsToSupabase(userId, userSettings);
  }

  // 2. Migrate memory
  if (userMemory) {
    await saveUserMemoryToSupabase(userId, userMemory);
  }

  // 3. Migrate sessions
  for (const s of sessions) {
    try {
      const ok = await saveSessionToSupabase(s, userId);
      if (ok) {
        report.migratedSessions++;
      } else {
        report.failedSessions++;
        report.errors.push(`Failed to migrate session "${s.title}" (${s.id})`);
      }
    } catch (err: any) {
      report.failedSessions++;
      report.errors.push(`Error on session ${s.id}: ${err?.message || err}`);
    }
  }

  return report;
}

// ============================================================================
// COMPREHENSIVE SUPABASE HEALTH & CONNECTION DIAGNOSTIC
// ============================================================================

export interface SupabaseHealthReport {
  isConfigured: boolean;
  projectUrl: string;
  hasAnonKey: boolean;
  authConnected: boolean;
  tables: Record<string, boolean>;
  missingTables: string[];
  allTablesReady: boolean;
  storageReady: boolean;
  storageBuckets: string[];
  status: 'ready' | 'missing_tables' | 'auth_failed' | 'not_configured';
  summary: string;
}

export async function checkSupabaseHealth(): Promise<SupabaseHealthReport> {
  const url = getCleanSupabaseUrl();
  const key = getSupabaseAnonKey();
  const configured = isSupabaseConfigured();

  if (!configured) {
    return {
      isConfigured: false,
      projectUrl: url,
      hasAnonKey: Boolean(key),
      authConnected: false,
      tables: {},
      missingTables: [],
      allTablesReady: false,
      storageReady: false,
      storageBuckets: [],
      status: 'not_configured',
      summary: 'Supabase credentials are not configured in environment variables.',
    };
  }

  const client = getSupabase();
  if (!client) {
    return {
      isConfigured: true,
      projectUrl: url,
      hasAnonKey: Boolean(key),
      authConnected: false,
      tables: {},
      missingTables: [],
      allTablesReady: false,
      storageReady: false,
      storageBuckets: [],
      status: 'auth_failed',
      summary: 'Failed to initialize Supabase client with provided credentials.',
    };
  }

  // 1. Check Auth connection
  let authConnected = false;
  try {
    const { error } = await client.auth.getSession();
    authConnected = !error;
  } catch {
    authConnected = false;
  }

  // 2. Check Database Tables
  const requiredTables = ['chat_sessions', 'messages', 'media_assets', 'profiles', 'user_settings', 'user_memories'];
  const tablesStatus: Record<string, boolean> = {};
  const missingTables: string[] = [];

  for (const table of requiredTables) {
    try {
      const { error } = await client.from(table).select('*').limit(1);
      if (error && (error.code === 'PGRST205' || error.message?.includes('schema cache'))) {
        tablesStatus[table] = false;
        missingTables.push(table);
      } else {
        tablesStatus[table] = true;
      }
    } catch {
      tablesStatus[table] = false;
      missingTables.push(table);
    }
  }

  // 3. Check Storage Buckets
  let storageReady = false;
  let bucketsList: string[] = [];
  try {
    const { data: buckets, error } = await client.storage.listBuckets();
    if (!error && buckets && buckets.length > 0) {
      bucketsList = buckets.map((b) => b.name);
      storageReady = bucketsList.includes(MEDIA_BUCKET);
    } else {
      // 'adi-media' is a private bucket secured by RLS (anonymous clients cannot list private buckets)
      // Query the verified server-side diagnostic status:
      try {
        const res = await apiFetch('/api/supabase/status');
        if (res.ok) {
          const sJson = await res.json();
          if (sJson.storageReady) {
            storageReady = true;
            bucketsList = sJson.bucketsList || [MEDIA_BUCKET];
          }
        }
      } catch {}
    }
  } catch {
    storageReady = false;
  }

  const allTablesReady = missingTables.length === 0;
  const status: SupabaseHealthReport['status'] = !authConnected
    ? 'auth_failed'
    : !allTablesReady
    ? 'missing_tables'
    : 'ready';

  let summary = '';
  if (status === 'ready') {
    summary = '✅ Supabase connection verified! PostgreSQL tables and Storage are ready.';
  } else if (status === 'missing_tables') {
    summary = `Connected to Supabase successfully, but ${missingTables.length} tables are missing. Run supabase_schema.sql in your Supabase SQL Editor.`;
  } else {
    summary = 'Could not authenticate with Supabase. Please verify your anon key.';
  }

  return {
    isConfigured: true,
    projectUrl: url,
    hasAnonKey: Boolean(key),
    authConnected,
    tables: tablesStatus,
    missingTables,
    allTablesReady,
    storageReady,
    storageBuckets: bucketsList,
    status,
    summary,
  };
}
