/**
 * Tiered Context Memory Engine V2.
 *
 * Intentionally kept separate from `src/server/aute/memoryEngine.ts` (AUTE V1 memory store):
 * - Schema & scoring: stores `tier` (`preference | long_term | project | conversation_summary`), `title`, `importance` (1..10),
 *   `source`, `userApproved`, and `MemoryControls`, with weighted search and `<user_memory_context>` prompt assembly.
 * - Storage: stores `__v2:`-prefixed rows in `adi_user_memories`, KV namespace `"memories_v2"`, and per-user `.adi_memory/<uid>.json` files.
 */
import fs from "fs";
import path from "path";
import crypto from "crypto";
import {
  atomicWriteFileSync,
  detectPersistentBackendMode,
  getPersistentDataDir,
  getSupabaseAdminClient,
  kvGet,
  kvSet,
  withStoreMutex,
} from "../storage/persistentStore.js";

export type MemoryTier = "preference" | "long_term" | "project" | "conversation_summary";

export interface MemoryRecord {
  id: string;
  userId: string;
  tier: MemoryTier;
  projectId?: string;
  title: string;
  content: string;
  tags: string[];
  importance: number; // 1..10
  userApproved: boolean;
  source?: string;
  createdAt: number;
  updatedAt: number;
}

export interface MemoryControls {
  memoriesEnabled?: boolean;
  isTemporaryChat?: boolean;
  isUnpersonalized?: boolean;
  projectId?: string;
}

const LEGACY_MEMORY_DIR = path.resolve(process.cwd(), ".adi_memory");

function getMemoryDir(): string {
  const dir = path.resolve(getPersistentDataDir(), ".adi_memory");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function safeUid(uid: string): string {
  const cleaned = String(uid || "")
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .slice(0, 96);
  return cleaned || "anonymous";
}

function getUserMemoryPath(userId: string): string {
  return path.join(getMemoryDir(), `${safeUid(userId)}.json`);
}

const memoryCache = new Map<string, MemoryRecord[]>();

function loadLocalMemories(userId: string): MemoryRecord[] {
  if (!userId || userId === "anonymous") return [];
  const primary = getUserMemoryPath(userId);
  const legacy = path.join(LEGACY_MEMORY_DIR, `${safeUid(userId)}.json`);
  for (const p of [primary, legacy]) {
    try {
      if (!fs.existsSync(p)) continue;
      const parsed = JSON.parse(fs.readFileSync(p, "utf8"));
      if (Array.isArray(parsed)) return parsed;
    } catch {}
  }
  return [];
}

function loadUserMemories(userId: string): MemoryRecord[] {
  if (!userId || userId === "anonymous") return [];
  if (memoryCache.has(userId)) return memoryCache.get(userId)!;
  const loaded = loadLocalMemories(userId);
  memoryCache.set(userId, loaded);
  return loaded;
}

async function persistMemoryRecordV2(record: MemoryRecord): Promise<void> {
  const mode = await detectPersistentBackendMode();
  if (mode === "unconfigured") return;
  const sb = getSupabaseAdminClient();
  if (sb && mode === "supabase_tables") {
    const { error } = await sb.from("adi_user_memories").upsert(
      {
        id: record.id,
        user_id: record.userId,
        category: record.tier,
        project_id: record.projectId || null,
        key: `__v2:${record.title.slice(0, 100)}`,
        content: JSON.stringify({
          title: record.title,
          content: record.content,
          importance: record.importance,
          source: record.source,
        }),
        tags: record.tags || [],
        explicitly_approved: Boolean(record.userApproved),
        created_at: record.createdAt,
        updated_at: record.updatedAt,
      },
      { onConflict: "id" }
    );
    if (!error) return;
  }
  if (sb && mode === "supabase_kv") {
    await kvSet("memories_v2", record.userId, memoryCache.get(record.userId) || []);
    return;
  }
  await withStoreMutex(`mem_v2_local:${record.userId}`, async () => {
    atomicWriteFileSync(
      getUserMemoryPath(record.userId),
      JSON.stringify(memoryCache.get(record.userId) || [], null, 2),
      0o600
    );
  });
}

async function deleteMemoryRecordV2(userId: string, memoryId: string): Promise<void> {
  const mode = await detectPersistentBackendMode();
  const sb = getSupabaseAdminClient();
  if (sb && mode === "supabase_tables") {
    await sb.from("adi_user_memories").delete().eq("id", memoryId).eq("user_id", userId);
    return;
  }
  if (sb && mode === "supabase_kv") {
    await kvSet("memories_v2", userId, memoryCache.get(userId) || []);
    return;
  }
  await withStoreMutex(`mem_v2_local:${userId}`, async () => {
    atomicWriteFileSync(
      getUserMemoryPath(userId),
      JSON.stringify(memoryCache.get(userId) || [], null, 2),
      0o600
    );
  });
}

export async function hydrateUserMemoriesV2(userId: string): Promise<MemoryRecord[]> {
  if (!userId || userId === "anonymous") return [];
  const mode = await detectPersistentBackendMode();
  const sb = getSupabaseAdminClient();
  if (sb && mode === "supabase_tables") {
    const { data, error } = await sb
      .from("adi_user_memories")
      .select("*")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false })
      .limit(500);
    if (!error && Array.isArray(data)) {
      const records: MemoryRecord[] = data
        .filter((r: any) => String(r.key || "").startsWith("__v2:"))
        .map((r: any) => {
          let payload: any = {};
          try {
            payload = JSON.parse(r.content);
          } catch {
            payload = { title: String(r.key || "").replace(/^__v2:/, ""), content: r.content };
          }
          return {
            id: r.id,
            userId: r.user_id,
            tier: (r.category || "long_term") as MemoryTier,
            projectId: r.project_id || undefined,
            title: payload.title || "Saved memory",
            content: payload.content || r.content,
            tags: Array.isArray(r.tags) ? r.tags : [],
            importance: Number(payload.importance || 6),
            userApproved: Boolean(r.explicitly_approved),
            source: payload.source || undefined,
            createdAt: Number(r.created_at),
            updatedAt: Number(r.updated_at),
          };
        });
      memoryCache.set(userId, records);
      return records;
    }
  } else if (sb && mode === "supabase_kv") {
    const items = await kvGet<MemoryRecord[]>("memories_v2", userId);
    if (Array.isArray(items)) {
      memoryCache.set(userId, items);
      return items;
    }
  }
  return loadUserMemories(userId);
}

function saveUserMemories(userId: string, records: MemoryRecord[]): void {
  if (!userId || userId === "anonymous") {
    throw new Error("Authenticated user required to persist memories.");
  }
  memoryCache.set(userId, records);
}

const SENSITIVE_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "OpenAI/Stripe-style API key", regex: /\bsk-[A-Za-z0-9_-]{16,}\b/ },
  { label: "GitHub token", regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/ },
  { label: "Adi Astra API key", regex: /\bastra_(?:live|test)_[A-Za-z0-9_-]{12,}\b/i },
  { label: "Google/Gemini API key", regex: /\bAIza[0-9A-Za-z_-]{20,}\b/ },
  { label: "AWS Access Key", regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { label: "PEM private key", regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/i },
  { label: "Bearer secret token", regex: /\bBearer\s+[A-Za-z0-9._~+/=-]{24,}\b/i },
  {
    label: "Explicit password or secret assignment",
    regex: /(?:password|passwd|pwd|secret_key|api_secret|client_secret)\s*[:=]\s*["']?[^\s"']{6,}/i,
  },
];

export function detectSensitiveMemoryContent(text: string): { isSensitive: boolean; reason?: string } {
  const raw = String(text || "");
  for (const pat of SENSITIVE_PATTERNS) {
    if (pat.regex.test(raw)) {
      return {
        isSensitive: true,
        reason: `Blocked saving sensitive credential material (${pat.label}). Secrets must be stored in environment variables or encrypted connector vaults, not memory.`,
      };
    }
  }
  return { isSensitive: false };
}

export function listMemories(
  userId: string,
  filters?: { tier?: MemoryTier; projectId?: string; limit?: number }
): MemoryRecord[] {
  let list = [...loadUserMemories(userId)];
  if (filters?.tier) {
    list = list.filter((m) => m.tier === filters.tier);
  }
  if (filters?.projectId) {
    list = list.filter((m) => m.projectId === filters.projectId);
  }
  list.sort((a, b) => b.updatedAt - a.updatedAt);
  if (filters?.limit && filters.limit > 0) {
    return list.slice(0, filters.limit);
  }
  return list;
}

export function saveMemory(
  userId: string,
  input: {
    tier?: MemoryTier;
    projectId?: string;
    title?: string;
    content: string;
    tags?: string[];
    importance?: number;
    userApproved?: boolean;
    allowSensitiveExplicit?: boolean;
    source?: string;
  },
  controls?: MemoryControls
): { saved: boolean; memory?: MemoryRecord; error?: string; blockedReason?: string } {
  if (!userId || userId === "anonymous") {
    return { saved: false, error: "Authentication required to save personal memory." };
  }
  if (controls?.memoriesEnabled === false) {
    return { saved: false, blockedReason: "Memory is disabled in user settings." };
  }
  if (controls?.isTemporaryChat || controls?.isUnpersonalized) {
    return { saved: false, blockedReason: "Temporary or unpersonalized chats cannot save memories." };
  }

  const content = String(input.content || "").trim();
  if (!content) {
    return { saved: false, error: "Memory content cannot be empty." };
  }

  const sensitive = detectSensitiveMemoryContent(content);
  if (sensitive.isSensitive && !input.allowSensitiveExplicit) {
    return { saved: false, blockedReason: sensitive.reason };
  }

  const list = [...loadUserMemories(userId)];
  const tier: MemoryTier = input.tier || "long_term";
  const projectId = input.projectId ? String(input.projectId).trim() : undefined;
  const title =
    String(input.title || "").trim() ||
    content.split(/\r?\n/)[0].slice(0, 72) ||
    "Saved memory";

  const existingIdx = list.findIndex(
    (m) =>
      m.tier === tier &&
      (m.projectId || "") === (projectId || "") &&
      (m.content.toLowerCase() === content.toLowerCase() || m.title.toLowerCase() === title.toLowerCase())
  );

  const now = Date.now();
  const normalizedTags = Array.isArray(input.tags)
    ? Array.from(new Set(input.tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean))).slice(0, 12)
    : [];
  const importance = Math.max(1, Math.min(10, Number(input.importance || 6)));

  if (existingIdx >= 0) {
    const updated: MemoryRecord = {
      ...list[existingIdx],
      title,
      content: content.slice(0, 4000),
      tags: normalizedTags.length > 0 ? normalizedTags : list[existingIdx].tags,
      importance,
      userApproved: input.userApproved !== false,
      source: input.source || list[existingIdx].source,
      updatedAt: now,
    };
    list[existingIdx] = updated;
    saveUserMemories(userId, list);
    persistMemoryRecordV2(updated).catch(() => {});
    return { saved: true, memory: updated };
  }

  const record: MemoryRecord = {
    id: `mem_${crypto.randomBytes(6).toString("hex")}`,
    userId,
    tier,
    ...(projectId ? { projectId } : {}),
    title,
    content: content.slice(0, 4000),
    tags: normalizedTags,
    importance,
    userApproved: input.userApproved !== false,
    source: input.source,
    createdAt: now,
    updatedAt: now,
  };

  list.unshift(record);
  if (list.length > 500) {
    list.length = 500;
  }
  saveUserMemories(userId, list);
  persistMemoryRecordV2(record).catch(() => {});
  return { saved: true, memory: record };
}

export function updateMemory(
  userId: string,
  memoryId: string,
  patch: {
    title?: string;
    content?: string;
    tier?: MemoryTier;
    projectId?: string;
    tags?: string[];
    importance?: number;
  }
): { ok: boolean; memory?: MemoryRecord; error?: string } {
  const list = [...loadUserMemories(userId)];
  const idx = list.findIndex((m) => m.id === memoryId && m.userId === userId);
  if (idx < 0) {
    return { ok: false, error: "Memory record not found." };
  }
  if (typeof patch.content === "string") {
    const sensitive = detectSensitiveMemoryContent(patch.content);
    if (sensitive.isSensitive) {
      return { ok: false, error: sensitive.reason };
    }
  }
  const prev = list[idx];
  const updated: MemoryRecord = {
    ...prev,
    ...(typeof patch.title === "string" && patch.title.trim() ? { title: patch.title.trim().slice(0, 120) } : {}),
    ...(typeof patch.content === "string" && patch.content.trim() ? { content: patch.content.trim().slice(0, 4000) } : {}),
    ...(patch.tier ? { tier: patch.tier } : {}),
    ...(patch.projectId !== undefined ? { projectId: patch.projectId || undefined } : {}),
    ...(Array.isArray(patch.tags)
      ? { tags: Array.from(new Set(patch.tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean))).slice(0, 12) }
      : {}),
    ...(typeof patch.importance === "number" ? { importance: Math.max(1, Math.min(10, patch.importance)) } : {}),
    updatedAt: Date.now(),
  };
  list[idx] = updated;
  saveUserMemories(userId, list);
  persistMemoryRecordV2(updated).catch(() => {});
  return { ok: true, memory: updated };
}

export function deleteMemory(userId: string, memoryId: string): { ok: boolean; deleted: boolean } {
  const list = loadUserMemories(userId);
  const next = list.filter((m) => !(m.id === memoryId && m.userId === userId));
  if (next.length === list.length) {
    return { ok: true, deleted: false };
  }
  saveUserMemories(userId, next);
  deleteMemoryRecordV2(userId, memoryId).catch(() => {});
  return { ok: true, deleted: true };
}

export function searchMemories(
  userId: string,
  query: string,
  options?: { tier?: MemoryTier; projectId?: string; limit?: number }
): MemoryRecord[] {
  const list = listMemories(userId, { tier: options?.tier, projectId: options?.projectId });
  const terms = String(query || "")
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length >= 2);
  if (terms.length === 0) {
    return list.slice(0, options?.limit || 12);
  }

  const scored = list.map((m) => {
    const hay = `${m.title} ${m.content} ${m.tags.join(" ")} ${m.projectId || ""}`.toLowerCase();
    let score = 0;
    for (const term of terms) {
      if (m.title.toLowerCase().includes(term)) score += 4;
      if (m.tags.some((t) => t.includes(term))) score += 3;
      if (hay.includes(term)) score += 2;
    }
    if (options?.projectId && m.projectId === options.projectId) score += 3;
    score += m.importance * 0.2;
    return { record: m, score };
  });

  return scored
    .filter((s) => s.score > 1.5)
    .sort((a, b) => b.score - a.score || b.record.updatedAt - a.record.updatedAt)
    .slice(0, options?.limit || 10)
    .map((s) => s.record);
}

export function summarizeUserMemories(
  userId: string,
  options?: { projectId?: string; tier?: MemoryTier }
): {
  totalCount: number;
  byTier: Record<MemoryTier, number>;
  summaryMarkdown: string;
  highlights: MemoryRecord[];
} {
  const all = listMemories(userId, { projectId: options?.projectId, tier: options?.tier });
  const byTier: Record<MemoryTier, number> = {
    preference: 0,
    long_term: 0,
    project: 0,
    conversation_summary: 0,
  };
  for (const m of all) {
    byTier[m.tier] = (byTier[m.tier] || 0) + 1;
  }
  const top = [...all]
    .sort((a, b) => b.importance - a.importance || b.updatedAt - a.updatedAt)
    .slice(0, 12);
  const lines = [
    `### Memory Summary (${all.length} record(s))`,
    `- Preferences: ${byTier.preference} | Long-term: ${byTier.long_term} | Project: ${byTier.project} | Conversation summaries: ${byTier.conversation_summary}`,
    "",
    ...top.map((m) => `- **[${m.tier}${m.projectId ? `:${m.projectId}` : ""}] ${m.title}**: ${m.content.slice(0, 220)}`),
  ];
  return {
    totalCount: all.length,
    byTier,
    summaryMarkdown: lines.join("\n"),
    highlights: top,
  };
}

export function buildRelevantMemoryContext(
  userId: string,
  prompt: string,
  controls?: MemoryControls & { limit?: number }
): { enabled: boolean; reason?: string; memories: MemoryRecord[]; contextBlock: string } {
  if (!userId || userId === "anonymous") {
    return { enabled: false, reason: "Unauthenticated caller", memories: [], contextBlock: "" };
  }
  if (controls?.memoriesEnabled === false) {
    return { enabled: false, reason: "User disabled memory", memories: [], contextBlock: "" };
  }
  if (controls?.isTemporaryChat || controls?.isUnpersonalized) {
    return { enabled: false, reason: "Temporary/unpersonalized chat", memories: [], contextBlock: "" };
  }

  const prefs = listMemories(userId, { tier: "preference", limit: 4 });
  const projMems = controls?.projectId
    ? listMemories(userId, { tier: "project", projectId: controls.projectId, limit: 4 })
    : [];
  const matched = searchMemories(userId, prompt, {
    projectId: controls?.projectId,
    limit: controls?.limit || 6,
  });

  const combinedMap = new Map<string, MemoryRecord>();
  for (const m of [...prefs, ...projMems, ...matched]) {
    combinedMap.set(m.id, m);
  }
  const finalMemories = Array.from(combinedMap.values()).slice(0, controls?.limit || 8);
  if (finalMemories.length === 0) {
    return { enabled: true, memories: [], contextBlock: "" };
  }

  const lines = finalMemories.map(
    (m) => `- [${m.tier}${m.projectId ? `:${m.projectId}` : ""}] ${m.title}: ${m.content}`
  );
  return {
    enabled: true,
    memories: finalMemories,
    contextBlock: `<user_memory_context>\n${lines.join("\n")}\n</user_memory_context>`,
  };
}
