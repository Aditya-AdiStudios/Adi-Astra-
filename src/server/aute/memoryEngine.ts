/**
 * AUTE Memory Engine (V1 / AUTE tool-facing memory store).
 *
 * Intentionally kept separate from `src/server/memory/memoryEngine.ts` (V2 tiered context memory):
 * - Schema: stores `category` (`preference | context | long_term | project`), optional `key`, and `explicitlyApproved`,
 *   alongside per-user `memoryEnabled` toggle (`aute_memory_settings`).
 * - Storage: reads/writes unprefixed rows in `adi_user_memories`, KV namespace `"aute_memories"`, and `.adi_memories_store.json`.
 * - Exports `createMemoryAuteTools()` (`memory_retrieve`, `memory_save`) consumed by AUTE routes and tool registries.
 */
import crypto from "crypto";
import fs from "fs";
import path from "path";
import type {
  AuteToolDefinition,
  AuteToolHandlerResult,
} from "../../types/aute.js";
import {
  atomicWriteFileSync,
  detectPersistentBackendMode,
  getPersistentDataDir,
  getSupabaseAdminClient,
  kvGet,
  kvSet,
  withStoreMutex,
} from "../storage/persistentStore.js";

const LEGACY_MEMORY_STORE_PATH = path.join(process.cwd(), ".adi_memories_store.json");

function getLocalMemoryStorePath(): string {
  return path.join(getPersistentDataDir(), ".adi_memories_store.json");
}

export type MemoryCategory = "preference" | "context" | "long_term" | "project";

export interface MemoryRecord {
  id: string;
  userId: string;
  category: MemoryCategory;
  projectId?: string;
  key?: string;
  content: string;
  tags: string[];
  explicitlyApproved: boolean;
  createdAt: number;
  updatedAt: number;
}

interface StoredMemoriesFile {
  memories: MemoryRecord[];
  userSettings: Record<string, { memoryEnabled: boolean; updatedAt: number }>;
}

const SENSITIVE_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "OpenAI/Provider Secret Key", regex: /\b(sk-[a-zA-Z0-9_-]{20,}|AIza[0-9A-Za-z_-]{30,}|ghp_[0-9A-Za-z]{30,}|gho_[0-9A-Za-z]{30,}|astra_live_[0-9A-Za-z_]{16,}|xoxb-[0-9A-Za-z-]{20,})\b/ },
  { label: "Private Key Block", regex: /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { label: "Explicit Password Assignment", regex: /\b(password|passwd|pin|cvv|secret_key)\s*[:=]\s*["']?[^\s"']{4,}/i },
  { label: "SSN Format", regex: /\b\d{3}-\d{2}-\d{4}\b/ },
  { label: "Payment Card Number", regex: /\b(?:\d[ -]*?){15,16}\b/ },
];

export function detectSensitiveMemoryContent(content: string): string | null {
  const src = String(content || "");
  for (const pat of SENSITIVE_PATTERNS) {
    if (pat.regex.test(src)) return pat.label;
  }
  return null;
}

const memoryCacheByUser = new Map<string, MemoryRecord[]>();
const settingsCacheByUser = new Map<string, { memoryEnabled: boolean; updatedAt: number }>();
let localCacheLoaded = false;

function readLocalStore(): StoredMemoriesFile {
  for (const p of [getLocalMemoryStorePath(), LEGACY_MEMORY_STORE_PATH]) {
    try {
      if (fs.existsSync(p)) {
        const parsed = JSON.parse(fs.readFileSync(p, "utf8"));
        if (parsed && Array.isArray(parsed.memories)) {
          return {
            memories: parsed.memories,
            userSettings: parsed.userSettings && typeof parsed.userSettings === "object" ? parsed.userSettings : {},
          };
        }
      }
    } catch {}
  }
  return { memories: [], userSettings: {} };
}

function writeLocalStore(store: StoredMemoriesFile): void {
  atomicWriteFileSync(getLocalMemoryStorePath(), JSON.stringify(store, null, 2), 0o600);
}

function ensureLocalLoaded(): void {
  if (localCacheLoaded) return;
  localCacheLoaded = true;
  const loaded = readLocalStore();
  for (const [uid, s] of Object.entries(loaded.userSettings || {})) {
    settingsCacheByUser.set(uid, s);
  }
  for (const m of loaded.memories || []) {
    const list = memoryCacheByUser.get(m.userId) || [];
    if (!list.some((x) => x.id === m.id)) {
      list.push(m);
      memoryCacheByUser.set(m.userId, list);
    }
  }
}

async function persistMemoryRecord(record: MemoryRecord): Promise<void> {
  const mode = await detectPersistentBackendMode();
  if (mode === "unconfigured") return;
  const sb = getSupabaseAdminClient();
  if (sb && mode === "supabase_tables") {
    const { error } = await sb.from("adi_user_memories").upsert(
      {
        id: record.id,
        user_id: record.userId,
        category: record.category,
        project_id: record.projectId || null,
        key: record.key || null,
        content: record.content,
        tags: record.tags || [],
        explicitly_approved: Boolean(record.explicitlyApproved),
        created_at: record.createdAt,
        updated_at: record.updatedAt,
      },
      { onConflict: "id" }
    );
    if (!error) return;
  }
  if (sb && mode === "supabase_kv") {
    await kvSet("aute_memories", record.userId, memoryCacheByUser.get(record.userId) || []);
    return;
  }
  await withStoreMutex("aute_memories_local", async () => {
    const store = readLocalStore();
    store.memories = store.memories.filter((m) => m.id !== record.id);
    store.memories.unshift(record);
    if (store.memories.length > 2000) store.memories = store.memories.slice(0, 2000);
    writeLocalStore(store);
  });
}

async function removeMemoryRecordFromDb(userId: string, memoryId: string): Promise<void> {
  const mode = await detectPersistentBackendMode();
  const sb = getSupabaseAdminClient();
  if (sb && mode === "supabase_tables") {
    await sb.from("adi_user_memories").delete().eq("id", memoryId).eq("user_id", userId);
    return;
  }
  if (sb && mode === "supabase_kv") {
    await kvSet("aute_memories", userId, memoryCacheByUser.get(userId) || []);
    return;
  }
  await withStoreMutex("aute_memories_local", async () => {
    const store = readLocalStore();
    store.memories = store.memories.filter((m) => !(m.id === memoryId && m.userId === userId));
    writeLocalStore(store);
  });
}

async function persistSetting(userId: string, setting: { memoryEnabled: boolean; updatedAt: number }): Promise<void> {
  const mode = await detectPersistentBackendMode();
  const sb = getSupabaseAdminClient();
  if (sb && (mode === "supabase_tables" || mode === "supabase_kv")) {
    await kvSet("aute_memory_settings", userId, setting);
    return;
  }
  await withStoreMutex("aute_memories_local", async () => {
    const store = readLocalStore();
    store.userSettings[userId] = setting;
    writeLocalStore(store);
  });
}

export async function hydrateAuteUserMemories(userId: string): Promise<MemoryRecord[]> {
  if (!userId || userId === "anonymous") return [];
  const mode = await detectPersistentBackendMode();
  const sb = getSupabaseAdminClient();
  if (sb && mode === "supabase_tables") {
    const [memRes, setRes] = await Promise.all([
      sb
        .from("adi_user_memories")
        .select("*")
        .eq("user_id", userId)
        .order("updated_at", { ascending: false })
        .limit(500),
      kvGet<{ memoryEnabled: boolean; updatedAt: number }>("aute_memory_settings", userId).catch(() => null),
    ]);
    if (setRes) settingsCacheByUser.set(userId, setRes);
    if (!memRes.error && Array.isArray(memRes.data)) {
      const items = memRes.data
        .filter((r: any) => !String(r.key || "").startsWith("__v2:"))
        .map((r: any): MemoryRecord => ({
          id: r.id,
          userId: r.user_id,
          category: (r.category || "long_term") as MemoryCategory,
          projectId: r.project_id || undefined,
          key: r.key || undefined,
          content: r.content,
          tags: Array.isArray(r.tags) ? r.tags : [],
          explicitlyApproved: Boolean(r.explicitly_approved),
          createdAt: Number(r.created_at),
          updatedAt: Number(r.updated_at),
        }));
      memoryCacheByUser.set(userId, items);
      return items;
    }
  } else if (sb && mode === "supabase_kv") {
    const [mems, setRes] = await Promise.all([
      kvGet<MemoryRecord[]>("aute_memories", userId),
      kvGet<{ memoryEnabled: boolean; updatedAt: number }>("aute_memory_settings", userId),
    ]);
    if (setRes) settingsCacheByUser.set(userId, setRes);
    if (Array.isArray(mems)) {
      memoryCacheByUser.set(userId, mems);
      return mems;
    }
  }
  ensureLocalLoaded();
  return memoryCacheByUser.get(userId) || [];
}

export function isUserMemoryEnabled(userId: string): boolean {
  if (!userId || userId === "anonymous") return false;
  ensureLocalLoaded();
  const setting = settingsCacheByUser.get(userId);
  return setting ? setting.memoryEnabled !== false : true;
}

export function setUserMemoryEnabled(userId: string, enabled: boolean): { memoryEnabled: boolean; updatedAt: number } {
  ensureLocalLoaded();
  const rec = { memoryEnabled: Boolean(enabled), updatedAt: Date.now() };
  settingsCacheByUser.set(userId, rec);
  persistSetting(userId, rec).catch(() => {});
  return rec;
}

export function listUserMemories(
  userId: string,
  options?: { category?: MemoryCategory; projectId?: string; query?: string; limit?: number }
): MemoryRecord[] {
  if (!userId || userId === "anonymous") return [];
  ensureLocalLoaded();
  let items = [...(memoryCacheByUser.get(userId) || [])];
  if (options?.category) items = items.filter((m) => m.category === options.category);
  if (options?.projectId) items = items.filter((m) => m.projectId === options.projectId);
  if (options?.query) {
    const tokens = options.query.toLowerCase().split(/\s+/).filter(Boolean);
    items = items
      .map((m) => {
        const hay = `${m.content} ${m.key || ""} ${m.tags.join(" ")}`.toLowerCase();
        const hits = tokens.reduce((acc, t) => acc + (hay.includes(t) ? 1 : 0), 0);
        return { m, hits };
      })
      .filter((x) => x.hits > 0)
      .sort((a, b) => b.hits - a.hits || b.m.updatedAt - a.m.updatedAt)
      .map((x) => x.m);
  } else {
    items.sort((a, b) => b.updatedAt - a.updatedAt);
  }
  return items.slice(0, Math.min(Math.max(Number(options?.limit) || 50, 1), 200));
}

export function saveUserMemory(params: {
  userId: string;
  category?: MemoryCategory;
  projectId?: string;
  key?: string;
  content: string;
  tags?: string[];
  explicitlyApproved?: boolean;
  temporaryChat?: boolean;
}): { ok: boolean; memory?: MemoryRecord; error?: string; blockedReason?: string } {
  if (!params.userId || params.userId === "anonymous") {
    return { ok: false, error: "Sign in required to store persistent user memories." };
  }
  if (params.temporaryChat) {
    return { ok: false, blockedReason: "temporary_chat", error: "Temporary chat mode disables memory persistence." };
  }
  if (!isUserMemoryEnabled(params.userId)) {
    return { ok: false, blockedReason: "memory_disabled", error: "User memory is disabled in settings." };
  }

  const cleanContent = String(params.content || "").trim();
  if (!cleanContent) {
    return { ok: false, error: "Memory content cannot be empty." };
  }
  if (cleanContent.length > 4000) {
    return { ok: false, error: "Memory entry exceeds 4000 character limit." };
  }

  const sensitiveHit = detectSensitiveMemoryContent(cleanContent);
  if (sensitiveHit && !params.explicitlyApproved) {
    return {
      ok: false,
      blockedReason: "sensitive_pii_blocked",
      error: `Blocked saving potential secret/PII (${sensitiveHit}) to memory without explicit approval.`,
    };
  }

  ensureLocalLoaded();
  const list = [...(memoryCacheByUser.get(params.userId) || [])];
  const now = Date.now();
  const category: MemoryCategory = params.category || "long_term";

  if (params.key) {
    const existingIdx = list.findIndex(
      (m) => m.key === params.key && m.category === category
    );
    if (existingIdx >= 0) {
      list[existingIdx] = {
        ...list[existingIdx],
        content: cleanContent,
        projectId: params.projectId ?? list[existingIdx].projectId,
        tags: Array.isArray(params.tags) ? params.tags.slice(0, 12) : list[existingIdx].tags,
        explicitlyApproved: Boolean(params.explicitlyApproved),
        updatedAt: now,
      };
      memoryCacheByUser.set(params.userId, list);
      persistMemoryRecord(list[existingIdx]).catch(() => {});
      return { ok: true, memory: list[existingIdx] };
    }
  }

  const record: MemoryRecord = {
    id: `mem_${crypto.randomBytes(8).toString("hex")}`,
    userId: params.userId,
    category,
    projectId: params.projectId,
    key: params.key ? String(params.key).slice(0, 120) : undefined,
    content: cleanContent,
    tags: Array.isArray(params.tags) ? params.tags.map(String).slice(0, 12) : [],
    explicitlyApproved: Boolean(params.explicitlyApproved),
    createdAt: now,
    updatedAt: now,
  };
  list.unshift(record);
  if (list.length > 500) list.length = 500;
  memoryCacheByUser.set(params.userId, list);
  persistMemoryRecord(record).catch(() => {});
  return { ok: true, memory: record };
}

export function updateUserMemoryRecord(
  userId: string,
  memoryId: string,
  patch: Partial<Pick<MemoryRecord, "content" | "category" | "tags" | "projectId">>
): MemoryRecord | null {
  ensureLocalLoaded();
  const list = [...(memoryCacheByUser.get(userId) || [])];
  const idx = list.findIndex((m) => m.id === memoryId && m.userId === userId);
  if (idx < 0) return null;
  if (patch.content !== undefined) {
    const sensitive = detectSensitiveMemoryContent(patch.content);
    if (sensitive && !list[idx].explicitlyApproved) {
      throw new Error(`Blocked sensitive data (${sensitive}) in memory update.`);
    }
  }
  const updated: MemoryRecord = {
    ...list[idx],
    ...(patch.content !== undefined ? { content: String(patch.content).trim() } : {}),
    ...(patch.category ? { category: patch.category } : {}),
    ...(Array.isArray(patch.tags) ? { tags: patch.tags.map(String).slice(0, 12) } : {}),
    ...(patch.projectId !== undefined ? { projectId: patch.projectId } : {}),
    updatedAt: Date.now(),
  };
  list[idx] = updated;
  memoryCacheByUser.set(userId, list);
  persistMemoryRecord(updated).catch(() => {});
  return updated;
}

export function deleteUserMemoryRecord(userId: string, memoryId: string): boolean {
  ensureLocalLoaded();
  const list = memoryCacheByUser.get(userId) || [];
  const next = list.filter((m) => !(m.id === memoryId && m.userId === userId));
  if (next.length === list.length) return false;
  memoryCacheByUser.set(userId, next);
  removeMemoryRecordFromDb(userId, memoryId).catch(() => {});
  return true;
}

export function summarizeUserMemoryContext(userId: string, options?: { query?: string; projectId?: string; maxItems?: number }): string {
  if (!isUserMemoryEnabled(userId)) return "";
  const items = listUserMemories(userId, {
    query: options?.query,
    projectId: options?.projectId,
    limit: options?.maxItems || 10,
  });
  if (items.length === 0) return "";
  return items
    .map((m) => `- [${m.category}${m.projectId ? `:${m.projectId}` : ""}] ${m.content}`)
    .join("\n");
}

export function createMemoryAuteTools(): AuteToolDefinition[] {
  const retrieveMemory: AuteToolDefinition = {
    id: "memory_retrieve",
    name: "memory_retrieve",
    displayName: "Retrieve User Memories",
    description:
      "Search and retrieve stored user preferences, project notes, and long-term context memories when memory is enabled.",
    category: "memory",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search keywords" },
        category: { type: "string", enum: ["preference", "context", "long_term", "project"] },
        projectId: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 50, default: 10 },
      },
    },
    requiredPermissions: ["memory:read"],
    authRequirement: "firebase_user",
    timeoutMs: 6_000,
    retryPolicy: { maxRetries: 0, initialDelayMs: 100, backoffMultiplier: 1 },
    errorHandling: { strategy: "fail_loudly" },
    isReadOnly: true,
    sourceType: "builtin",
    keywords: ["memory", "remember", "preference", "past project", "my preferences"],
    getAvailability: (ctx) => {
      if (!ctx.isAuthenticated) return { status: "requires_auth", reason: "Sign in required for user memories." };
      if (!isUserMemoryEnabled(ctx.userId)) return { status: "disabled", reason: "Memory is disabled in user settings." };
      return { status: "available" };
    },
    handler: async (args, ctx): Promise<AuteToolHandlerResult> => {
      await hydrateAuteUserMemories(ctx.userId);
      if (!isUserMemoryEnabled(ctx.userId)) {
        return { success: false, error: "Memory is disabled by user settings." };
      }
      const memories = listUserMemories(ctx.userId, {
        query: typeof args.query === "string" ? args.query : undefined,
        category: args.category,
        projectId: args.projectId,
        limit: args.limit,
      });
      return {
        success: true,
        data: { count: memories.length, memories },
      };
    },
  };

  const saveMemory: AuteToolDefinition = {
    id: "memory_save",
    name: "memory_save",
    displayName: "Save User Memory",
    description:
      "Save a user-approved preference or project memory. Blocks sensitive secrets/PII and respects disabled memory or temporary chats.",
    category: "memory",
    inputSchema: {
      type: "object",
      properties: {
        content: { type: "string", minLength: 2, maxLength: 4000 },
        category: { type: "string", enum: ["preference", "context", "long_term", "project"], default: "preference" },
        key: { type: "string" },
        projectId: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
      },
      required: ["content"],
    },
    requiredPermissions: ["memory:write"],
    authRequirement: "firebase_user",
    timeoutMs: 6_000,
    retryPolicy: { maxRetries: 0, initialDelayMs: 100, backoffMultiplier: 1 },
    errorHandling: { strategy: "fail_loudly" },
    isReadOnly: false,
    sourceType: "builtin",
    keywords: ["remember that", "save preference", "store memory"],
    getAvailability: (ctx) => {
      if (!ctx.isAuthenticated) return { status: "requires_auth", reason: "Sign in required for user memories." };
      if (!isUserMemoryEnabled(ctx.userId)) return { status: "disabled", reason: "Memory is disabled in user settings." };
      return { status: "available" };
    },
    handler: async (args, ctx): Promise<AuteToolHandlerResult> => {
      await hydrateAuteUserMemories(ctx.userId);
      const saved = saveUserMemory({
        userId: ctx.userId,
        content: String(args.content || ""),
        category: args.category || "preference",
        key: typeof args.key === "string" ? args.key : undefined,
        projectId: typeof args.projectId === "string" ? args.projectId : undefined,
        tags: Array.isArray(args.tags) ? args.tags : undefined,
      });
      if (!saved.ok) {
        return { success: false, error: saved.error || "Failed to store memory.", errorCode: saved.blockedReason };
      }
      return { success: true, data: { memory: saved.memory } };
    },
  };

  return [retrieveMemory, saveMemory];
}
