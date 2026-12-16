import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import { getPersistentDataDir, getSupabaseAdminClient, kvGet, kvListByPrefix, kvSet, withStoreMutex } from "../storage/persistentStore.js";
import { getThreeDSigningSecret } from "./threeDStorage.js";
import { ADI_ASTRA_3D_ENGINE_IDENTITY, type ThreeDJobState } from "./types.js";
import { THREE_D_DEDUP_WINDOW_MS as DEDUP_WINDOW_MS, THREE_D_JOB_TTL_MS as JOB_TTL_MS } from "../config/limits.js";

const LOCAL_JOBS_FILENAME = "jobs_index.json";

const inMemoryJobs = new Map<string, ThreeDJobState>();
const recentDeduplication = new Map<string, { jobId: string; jobToken: string; createdAt: number }>();

function getLocalJobsFilePath(): string {
  return path.join(getPersistentDataDir(), "adi_3d_store", LOCAL_JOBS_FILENAME);
}

function cleanupExpiredJobsInMemory(): void {
  const now = Date.now();
  if (inMemoryJobs.size > 500) {
    for (const [id, job] of inMemoryJobs.entries()) {
      if (now - job.updatedAt > JOB_TTL_MS) {
        inMemoryJobs.delete(id);
      }
    }
  }
  for (const [k, v] of recentDeduplication.entries()) {
    if (now - v.createdAt > DEDUP_WINDOW_MS) {
      recentDeduplication.delete(k);
    }
  }
}

async function readLocalJobsIndex(): Promise<ThreeDJobState[]> {
  try {
    const raw = await fs.readFile(getLocalJobsFilePath(), "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeLocalJobsIndex(items: ThreeDJobState[]): Promise<void> {
  const filePath = getLocalJobsFilePath();
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(items.slice(0, 150), null, 2), "utf8");
}

function toCompactPersistedJob(job: ThreeDJobState): ThreeDJobState {
  // Keep persisted job record self-contained without duplicating bulky blender scripts or excessive logs
  const { blenderScript: _omitScript, ...rest } = job;
  return {
    ...rest,
    executionLogs: Array.isArray(rest.executionLogs) ? rest.executionLogs.slice(-45) : undefined,
    previews: Array.isArray(rest.previews) ? rest.previews.slice(-6) : undefined,
  };
}

export async function saveThreeDJob(job: ThreeDJobState): Promise<void> {
  cleanupExpiredJobsInMemory();
  inMemoryJobs.set(job.jobId, job);

  const compact = toCompactPersistedJob(job);
  const admin = getSupabaseAdminClient();
  if (admin) {
    try {
      await kvSet("threeD_jobs", `${job.userId}:${job.jobId}`, compact);
      return;
    } catch {
      // Fall through to local index if Supabase KV is unavailable in transient dev setup
    }
  }

  await withStoreMutex("3d-jobs-index", async () => {
    const items = await readLocalJobsIndex();
    const filtered = items.filter((item) => item.jobId !== compact.jobId);
    filtered.unshift(compact);
    await writeLocalJobsIndex(filtered);
  });
}

export async function getThreeDJob(jobId: string): Promise<ThreeDJobState | null> {
  cleanupExpiredJobsInMemory();
  const cached = inMemoryJobs.get(jobId);
  if (cached) return cached;

  const admin = getSupabaseAdminClient();
  if (admin) {
    try {
      const items = await kvListByPrefix<ThreeDJobState>("threeD_jobs", "");
      const match = items.find((item) => item.value?.jobId === jobId)?.value;
      if (match) {
        inMemoryJobs.set(jobId, match);
        return match;
      }
    } catch {
      // Fallback below
    }
  }

  const localItems = await readLocalJobsIndex();
  const match = localItems.find((item) => item.jobId === jobId) || null;
  if (match) {
    inMemoryJobs.set(jobId, match);
  }
  return match;
}

export async function getThreeDJobForUser(jobId: string, userId: string): Promise<ThreeDJobState | null> {
  const cached = inMemoryJobs.get(jobId);
  if (cached) {
    return cached.userId === userId ? cached : null;
  }

  const admin = getSupabaseAdminClient();
  if (admin) {
    try {
      const direct = await kvGet<ThreeDJobState>("threeD_jobs", `${userId}:${jobId}`);
      if (direct && direct.userId === userId) {
        inMemoryJobs.set(jobId, direct);
        return direct;
      }
    } catch {
      // Fallback below
    }
  }

  const localItems = await readLocalJobsIndex();
  const match = localItems.find((item) => item.jobId === jobId && item.userId === userId) || null;
  if (match) {
    inMemoryJobs.set(jobId, match);
  }
  return match;
}

export async function listUserThreeDJobs(userId: string, limit = 30): Promise<ThreeDJobState[]> {
  cleanupExpiredJobsInMemory();
  const byId = new Map<string, ThreeDJobState>();

  const admin = getSupabaseAdminClient();
  if (admin) {
    try {
      const rows = await kvListByPrefix<ThreeDJobState>("threeD_jobs", `${userId}:`);
      for (const row of rows) {
        if (row.value?.jobId && row.value.userId === userId) {
          byId.set(row.value.jobId, row.value);
        }
      }
    } catch {
      // Fallback to local
    }
  }

  if (byId.size === 0) {
    const localItems = await readLocalJobsIndex();
    for (const item of localItems) {
      if (item.userId === userId) {
        byId.set(item.jobId, item);
      }
    }
  }

  for (const job of inMemoryJobs.values()) {
    if (job.userId === userId) {
      byId.set(job.jobId, job);
    }
  }

  return Array.from(byId.values())
    .sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt))
    .slice(0, Math.max(1, limit));
}

export async function getRecentDeduplicatedJob(
  dedupKey: string
): Promise<{ job: ThreeDJobState; jobToken: string } | null> {
  cleanupExpiredJobsInMemory();
  const entry = recentDeduplication.get(dedupKey);
  if (!entry) return null;
  const existingJob = await getThreeDJob(entry.jobId);
  if (
    existingJob &&
    existingJob.status !== "failed" &&
    existingJob.status !== "cancelled" &&
    existingJob.status !== "timed_out"
  ) {
    return { job: existingJob, jobToken: entry.jobToken };
  }
  return null;
}

export function recordDeduplicatedJob(dedupKey: string, jobId: string, jobToken: string): void {
  cleanupExpiredJobsInMemory();
  recentDeduplication.set(dedupKey, { jobId, jobToken, createdAt: Date.now() });
}

export function signJobResumeToken(job: ThreeDJobState): string {
  const compact = {
    jobId: job.jobId,
    userId: job.userId,
    engineId: job.engineId || ADI_ASTRA_3D_ENGINE_IDENTITY.id,
    providerRequested: job.providerRequested,
    providerUsed: job.providerUsed,
    modelId: job.modelId,
    quality: job.quality,
    mode: job.mode,
    prompt: job.prompt,
    enhancedPrompt: job.enhancedPrompt,
    falRequestId: job.falRequestId,
    falStatusUrl: job.falStatusUrl,
    falResponseUrl: job.falResponseUrl,
    falEndpoint: job.falEndpoint,
    tripoTaskId: job.tripoTaskId,
    geminiSpec: job.geminiSpec || null,
    pipelineTelemetry: job.pipelineTelemetry || null,
    createdAt: job.createdAt,
  };
  const payload = Buffer.from(JSON.stringify(compact), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getThreeDSigningSecret())
    .update(payload)
    .digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyJobResumeToken(token?: string | null): Partial<ThreeDJobState> | null {
  try {
    if (!token || !token.includes(".")) return null;
    const [payload, sig] = token.split(".");
    if (!payload || !sig) return null;
    const expected = crypto
      .createHmac("sha256", getThreeDSigningSecret())
      .update(payload)
      .digest("base64url");
    if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
      return null;
    }
    return JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}
