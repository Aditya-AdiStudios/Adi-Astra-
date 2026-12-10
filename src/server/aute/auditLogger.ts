import crypto from "crypto";
import fs from "fs";
import path from "path";
import type { AuteAuditEntry } from "../../types/aute.js";
import { redactSensitiveData } from "./schemaValidator.js";
import {
  atomicWriteFileSync,
  detectPersistentBackendMode,
  getPersistentDataDir,
  getSupabaseAdminClient,
  kvGet,
  kvSet,
  withStoreMutex,
} from "../storage/persistentStore.js";

const LEGACY_AUDIT_PATH = path.join(process.cwd(), ".adi_aute_audit.json");
const MAX_AUDIT_ENTRIES = 600;

function getAuditFilePath(): string {
  return path.join(getPersistentDataDir(), ".adi_aute_audit.json");
}

interface StoredAuditFile {
  entries: AuteAuditEntry[];
}

const memoryEntriesCache: AuteAuditEntry[] = [];
let cacheSeeded = false;

function readAuditFile(): StoredAuditFile {
  for (const p of [getAuditFilePath(), LEGACY_AUDIT_PATH]) {
    try {
      if (fs.existsSync(p)) {
        const parsed = JSON.parse(fs.readFileSync(p, "utf8"));
        if (parsed && Array.isArray(parsed.entries)) {
          return parsed as StoredAuditFile;
        }
      }
    } catch {}
  }
  return { entries: [] };
}

function writeAuditFile(data: StoredAuditFile): void {
  try {
    atomicWriteFileSync(getAuditFilePath(), JSON.stringify(data, null, 2), 0o600);
  } catch (err) {
    console.warn("[AUTE Audit] Write notice:", err);
  }
}

function ensureSeededCache(): void {
  if (cacheSeeded) return;
  cacheSeeded = true;
  const loaded = readAuditFile();
  memoryEntriesCache.push(...loaded.entries.slice(0, MAX_AUDIT_ENTRIES));
}

async function persistAuditEntry(entry: AuteAuditEntry): Promise<void> {
  const mode = await detectPersistentBackendMode();
  if (mode === "unconfigured") return;
  const sb = getSupabaseAdminClient();
  if (sb && mode === "supabase_tables") {
    const { error } = await sb.from("adi_aute_audit_logs").insert({
      id: entry.id,
      user_id: entry.userId,
      tool_id: entry.toolId,
      tool_name: entry.toolName,
      category: entry.sourceType || "builtin",
      status: entry.status,
      duration_ms: entry.durationMs || 0,
      args_summary: entry.argsSummary ? JSON.stringify(entry.argsSummary).slice(0, 2000) : null,
      error: entry.error ? String(entry.error).slice(0, 1000) : null,
      created_at: entry.timestamp,
    });
    if (!error) return;
  }
  if (sb && mode === "supabase_kv") {
    await withStoreMutex(`audit_kv:${entry.userId}`, async () => {
      const existing = (await kvGet<AuteAuditEntry[]>("aute_audit", entry.userId)) || [];
      existing.unshift(entry);
      await kvSet("aute_audit", entry.userId, existing.slice(0, 200));
    });
    return;
  }
  await withStoreMutex("aute_audit_local", async () => {
    const store = readAuditFile();
    store.entries.unshift(entry);
    if (store.entries.length > MAX_AUDIT_ENTRIES) {
      store.entries = store.entries.slice(0, MAX_AUDIT_ENTRIES);
    }
    writeAuditFile(store);
  });
}

export function recordAuteAuditEvent(
  entry: Omit<AuteAuditEntry, "id" | "timestamp">
): AuteAuditEntry {
  ensureSeededCache();
  const sanitizedArgs = entry.argsSummary
    ? redactSensitiveData(entry.argsSummary)
    : undefined;

  const fullEntry: AuteAuditEntry = {
    id: `aud_${crypto.randomBytes(8).toString("hex")}`,
    timestamp: Date.now(),
    ...entry,
    argsSummary: sanitizedArgs,
  };

  memoryEntriesCache.unshift(fullEntry);
  if (memoryEntriesCache.length > MAX_AUDIT_ENTRIES) {
    memoryEntriesCache.length = MAX_AUDIT_ENTRIES;
  }
  persistAuditEntry(fullEntry).catch((err) => {
    console.warn("[AUTE Audit] Persist error:", err?.message || err);
  });
  return fullEntry;
}

export async function getUserAuteAuditLogAsync(userId: string, limit = 50): Promise<AuteAuditEntry[]> {
  const safeLimit = Math.min(Math.max(1, limit), 200);
  const mode = await detectPersistentBackendMode();
  const sb = getSupabaseAdminClient();
  if (sb && mode === "supabase_tables") {
    const { data, error } = await sb
      .from("adi_aute_audit_logs")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(safeLimit);
    if (!error && Array.isArray(data)) {
      return data.map((r: any) => {
        let parsedArgs: any;
        try {
          parsedArgs = r.args_summary ? JSON.parse(r.args_summary) : undefined;
        } catch {
          parsedArgs = r.args_summary;
        }
        return {
          id: r.id,
          userId: r.user_id,
          toolId: r.tool_id,
          toolName: r.tool_name,
          sourceType: r.category || "builtin",
          status: r.status,
          durationMs: r.duration_ms,
          argsSummary: parsedArgs,
          error: r.error || undefined,
          timestamp: Number(r.created_at),
        };
      });
    }
  }
  if (sb && mode === "supabase_kv") {
    const items = await kvGet<AuteAuditEntry[]>("aute_audit", userId);
    if (Array.isArray(items)) return items.slice(0, safeLimit);
  }
  return getUserAuteAuditLog(userId, safeLimit);
}

export function getUserAuteAuditLog(userId: string, limit = 50): AuteAuditEntry[] {
  ensureSeededCache();
  return memoryEntriesCache
    .filter((e) => e.userId === userId)
    .slice(0, Math.min(Math.max(1, limit), 200));
}
