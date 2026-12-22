import crypto from "crypto";
import type { AmaiRunResponse, AmaiTimelineCard, AmaiToolExecutionRecord } from "../../types/amai.js";
import type { AuteToolResult } from "../../types/aute.js";
import { createBoundedCache } from "../core/boundedCache.js";
import { kvGet, kvSet, withStoreMutex } from "../storage/persistentStore.js";

export interface AmaiPersistedRunRecord {
  runId: string;
  userId: string;
  idempotencyKey?: string;
  conversationId?: string;
  promptPreview: string;
  status: "running" | "completed" | "failed" | "requires_approval" | "cancelled";
  startedAt: number;
  updatedAt: number;
  completedAt?: number;
  timelineCards: AmaiTimelineCard[];
  toolExecutionLedger: AmaiToolExecutionRecord[];
  streamedText?: string;
  response?: AmaiRunResponse;
  error?: string;
}

const RUNS_NS = "amai_runs";
const IDEM_RUN_NS = "amai_idempotency_runs";
const IDEM_TOOL_NS = "amai_idempotency_tools";

const memoryRuns = createBoundedCache<string, AmaiPersistedRunRecord>({
  maxEntries: 200,
  ttlMs: 15 * 60 * 1000,
});
const memoryIdemIndex = createBoundedCache<string, string>({
  maxEntries: 200,
  ttlMs: 15 * 60 * 1000,
});
const memoryToolIdemCache = createBoundedCache<string, { result: AuteToolResult; storedAt: number }>({
  maxEntries: 200,
  ttlMs: 15 * 60 * 1000,
});
const activeControllers = new Map<string, { userId: string; controller: AbortController }>();

function trimMemoryRunsIfNeeded() {
  // Entry cap and TTL expiry are enforced automatically by createBoundedCache.
}

export function registerRunController(runId: string, userId: string, externalSignal?: AbortSignal): AbortController {
  const controller = new AbortController();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener(
        "abort",
        () => {
          controller.abort(externalSignal.reason);
        },
        { once: true }
      );
    }
  }
  activeControllers.set(runId, { userId, controller });
  return controller;
}

export function unregisterRunController(runId: string): void {
  activeControllers.delete(runId);
}

export async function saveAmaiRunRecord(record: AmaiPersistedRunRecord): Promise<void> {
  const snapshot: AmaiPersistedRunRecord = {
    ...record,
    updatedAt: Date.now(),
    timelineCards: [...record.timelineCards],
    toolExecutionLedger: [...record.toolExecutionLedger],
  };
  memoryRuns.set(snapshot.runId, snapshot);
  trimMemoryRunsIfNeeded();

  if (snapshot.idempotencyKey) {
    const idxKey = `${snapshot.userId}:${snapshot.idempotencyKey}`;
    memoryIdemIndex.set(idxKey, snapshot.runId);
    kvSet(IDEM_RUN_NS, idxKey, { runId: snapshot.runId, updatedAt: snapshot.updatedAt }).catch(() => {});
  }

  await kvSet(RUNS_NS, snapshot.runId, snapshot).catch((err) => {
    console.warn("[AmaiRunStore] Failed to persist run record:", err?.message || err);
  });
}

export async function getAmaiRunRecord(userId: string, runId: string): Promise<AmaiPersistedRunRecord | null> {
  const mem = memoryRuns.get(runId);
  if (mem) {
    return mem.userId === userId ? mem : null;
  }
  const stored = await kvGet<AmaiPersistedRunRecord>(RUNS_NS, runId).catch(() => null);
  if (!stored || stored.userId !== userId) {
    return null;
  }
  memoryRuns.set(runId, stored);
  return stored;
}

export async function findAmaiRunByIdempotencyKey(
  userId: string,
  idempotencyKey?: string
): Promise<AmaiPersistedRunRecord | null> {
  if (!idempotencyKey || !idempotencyKey.trim()) return null;
  const idxKey = `${userId}:${idempotencyKey.trim()}`;

  let runId = memoryIdemIndex.get(idxKey);
  if (!runId) {
    const idx = await kvGet<{ runId: string }>(IDEM_RUN_NS, idxKey).catch(() => null);
    if (idx?.runId) {
      runId = idx.runId;
      memoryIdemIndex.set(idxKey, runId);
    }
  }
  if (!runId) return null;
  return await getAmaiRunRecord(userId, runId);
}

export async function cancelAmaiRun(
  userId: string,
  runId: string
): Promise<{ cancelled: boolean; record?: AmaiPersistedRunRecord; reason?: string }> {
  const active = activeControllers.get(runId);
  if (active) {
    if (active.userId !== userId) {
      return { cancelled: false, reason: "Access denied for this run." };
    }
    try {
      active.controller.abort("Cancelled by user.");
    } catch {}
  }

  const existing = await getAmaiRunRecord(userId, runId);
  if (!existing) {
    if (active) {
      return { cancelled: true };
    }
    return { cancelled: false, reason: "Run not found." };
  }

  if (existing.status === "completed" || existing.status === "failed" || existing.status === "cancelled") {
    return { cancelled: false, record: existing, reason: `Run already ${existing.status}.` };
  }

  const updated: AmaiPersistedRunRecord = {
    ...existing,
    status: "cancelled",
    completedAt: Date.now(),
    error: existing.error || "Run cancelled by user.",
  };
  await saveAmaiRunRecord(updated);
  return { cancelled: true, record: updated };
}

export function buildToolIdempotencyKey(
  userId: string,
  idempotencyKey: string,
  toolId: string,
  args: Record<string, any>
): string {
  const argsHash = crypto
    .createHash("sha256")
    .update(JSON.stringify(args || {}))
    .digest("hex")
    .slice(0, 20);
  return `${userId}:${idempotencyKey}:${toolId}:${argsHash}`;
}

export async function getCachedIdempotentToolResult(
  userId: string,
  idempotencyKey: string | undefined,
  toolId: string,
  args: Record<string, any>
): Promise<AuteToolResult | null> {
  if (!idempotencyKey || !idempotencyKey.trim()) return null;
  const cacheKey = buildToolIdempotencyKey(userId, idempotencyKey.trim(), toolId, args);
  const mem = memoryToolIdemCache.get(cacheKey);
  if (mem && Date.now() - mem.storedAt < 30 * 60 * 1000) {
    return { ...mem.result, idempotentReplay: true };
  }
  const stored = await kvGet<{ result: AuteToolResult; storedAt: number }>(IDEM_TOOL_NS, cacheKey).catch(() => null);
  if (stored?.result && Date.now() - stored.storedAt < 30 * 60 * 1000) {
    memoryToolIdemCache.set(cacheKey, stored);
    return { ...stored.result, idempotentReplay: true };
  }
  return null;
}

export async function storeIdempotentToolResult(
  userId: string,
  idempotencyKey: string | undefined,
  toolId: string,
  args: Record<string, any>,
  result: AuteToolResult
): Promise<void> {
  if (!idempotencyKey || !idempotencyKey.trim() || !result.success) return;
  const cacheKey = buildToolIdempotencyKey(userId, idempotencyKey.trim(), toolId, args);
  const entry = { result, storedAt: Date.now() };
  await withStoreMutex(`tool_idem:${cacheKey}`, async () => {
    memoryToolIdemCache.set(cacheKey, entry);
    await kvSet(IDEM_TOOL_NS, cacheKey, entry).catch(() => {});
  });
}
