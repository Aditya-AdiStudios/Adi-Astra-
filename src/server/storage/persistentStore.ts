import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export type PersistentBackendMode = "supabase_tables" | "supabase_kv" | "local_disk" | "unconfigured";

export interface PersistenceHealthStatus {
  mode: PersistentBackendMode;
  persistentAcrossInstances: boolean;
  supabaseConfigured: boolean;
  dedicatedTablesReady: boolean;
  kvFallbackReady: boolean;
  localDataDir: string;
  vaultKeyConfigured: boolean;
  oauthStateSecretConfigured: boolean;
  migrationCompleted: boolean;
  warning?: string;
}

const KV_SYSTEM_UID = "__adi_system__";

let supabaseAdminClient: SupabaseClient | null = null;
let detectedModeCache: PersistentBackendMode | null = null;
let lastProbeMs = 0;
let dedicatedReady = false;
let kvReady = false;
let migrationExecuted = false;
let ephemeralDevVaultKey: Buffer | null = null;

// Atomic per-file/key write serialization in Node process
const mutexChains = new Map<string, Promise<any>>();

export function withStoreMutex<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = mutexChains.get(key) || Promise.resolve();
  const next = prev.then(fn, fn);
  mutexChains.set(
    key,
    next.catch(() => undefined)
  );
  return next;
}

export function getPersistentDataDir(): string {
  const custom = (process.env.ADI_PERSISTENT_DATA_DIR || "").trim();
  if (custom) {
    return path.resolve(custom);
  }
  if (process.env.VERCEL === "1" || process.env.VERCEL_ENV) {
    return path.join(os.tmpdir(), "adi-store");
  }
  return process.cwd();
}

export function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === "production";
}

export function getSupabaseAdminClient(): SupabaseClient | null {
  if (supabaseAdminClient) return supabaseAdminClient;
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!url || !serviceKey) return null;
  supabaseAdminClient = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return supabaseAdminClient;
}

export function hasVaultSecretConfigured(): boolean {
  return Boolean((process.env.ADI_VAULT_SECRET || process.env.OAUTH_STATE_SECRET || "").trim());
}

export function hasOAuthStateSecretConfigured(): boolean {
  return Boolean((process.env.OAUTH_STATE_SECRET || process.env.ADI_VAULT_SECRET || "").trim());
}

function getVaultCipherKey(): Buffer {
  const envSecret = (process.env.ADI_VAULT_SECRET || process.env.OAUTH_STATE_SECRET || "").trim();
  if (envSecret) {
    return crypto.createHash("sha256").update(envSecret).digest();
  }
  if (isProductionRuntime()) {
    throw new Error(
      "ADI_VAULT_SECRET (or OAUTH_STATE_SECRET) is required in production to encrypt credentials at rest."
    );
  }
  const keyFile = path.join(getPersistentDataDir(), ".adi_dev_vault.key");
  try {
    if (fs.existsSync(keyFile)) {
      const hex = fs.readFileSync(keyFile, "utf8").trim();
      if (hex.length >= 64) return Buffer.from(hex.slice(0, 64), "hex");
    }
    if (!ephemeralDevVaultKey) {
      ephemeralDevVaultKey = crypto.randomBytes(32);
    }
    fs.mkdirSync(path.dirname(keyFile), { recursive: true });
    fs.writeFileSync(keyFile, ephemeralDevVaultKey.toString("hex"), { mode: 0o600 });
    return ephemeralDevVaultKey;
  } catch {
    if (!ephemeralDevVaultKey) ephemeralDevVaultKey = crypto.randomBytes(32);
    return ephemeralDevVaultKey;
  }
}

export function encryptAtRest(plaintext: string): string {
  const key = getVaultCipherKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v2:${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptAtRest(ciphertext: string): string {
  if (!ciphertext) return "";
  if (!ciphertext.startsWith("v2:")) {
    // Support legacy dev unencrypted JSON/base64 payloads cleanly during migration
    return ciphertext;
  }
  const parts = ciphertext.split(":");
  if (parts.length !== 4) {
    throw new Error("Malformed encrypted vault payload.");
  }
  const key = getVaultCipherKey();
  const iv = Buffer.from(parts[1], "base64");
  const tag = Buffer.from(parts[2], "base64");
  const data = Buffer.from(parts[3], "base64");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

export function atomicWriteFileSync(filePath: string, content: string, mode = 0o600): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmpPath, content, { encoding: "utf8", mode });
  fs.renameSync(tmpPath, filePath);
}

export async function detectPersistentBackendMode(force = false): Promise<PersistentBackendMode> {
  if (!force && detectedModeCache && Date.now() - lastProbeMs < 60_000) {
    return detectedModeCache;
  }
  lastProbeMs = Date.now();
  const sb = getSupabaseAdminClient();
  if (sb) {
    try {
      const { error: tblErr } = await sb.from("adi_oauth_states").select("nonce").limit(1);
      if (!tblErr) {
        dedicatedReady = true;
        kvReady = true;
        detectedModeCache = "supabase_tables";
        return "supabase_tables";
      }
      const { error: kvErr } = await sb.from("user_settings").select("key").limit(1);
      if (!kvErr) {
        dedicatedReady = false;
        kvReady = true;
        detectedModeCache = "supabase_kv";
        return "supabase_kv";
      }
    } catch {}
  }

  const customDir = (process.env.ADI_PERSISTENT_DATA_DIR || "").trim();
  if (!isProductionRuntime() || customDir) {
    detectedModeCache = "local_disk";
    return "local_disk";
  }

  detectedModeCache = "unconfigured";
  return "unconfigured";
}

function assertWritableBackendInProd(mode: PersistentBackendMode): void {
  if (mode === "unconfigured" && isProductionRuntime()) {
    throw new Error(
      "Persistent storage is not configured for production. Configure SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (recommended) or ADI_PERSISTENT_DATA_DIR."
    );
  }
}

function kvLocalFilePath(namespace: string): string {
  const safeNs = namespace.replace(/[^a-zA-Z0-9._-]/g, "_");
  return path.join(getPersistentDataDir(), `.adi_store_${safeNs}.json`);
}

function readLocalCollection(namespace: string): Record<string, any> {
  const filePath = kvLocalFilePath(namespace);
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
      return parsed && typeof parsed === "object" ? parsed : {};
    }
  } catch {}
  return {};
}

function writeLocalCollection(namespace: string, mapObj: Record<string, any>): void {
  atomicWriteFileSync(kvLocalFilePath(namespace), JSON.stringify(mapObj, null, 2), 0o600);
}

export async function kvGet<T = any>(namespace: string, recordKey: string): Promise<T | null> {
  const mode = await detectPersistentBackendMode();
  if (mode === "unconfigured") {
    assertWritableBackendInProd(mode);
  }

  const sb = getSupabaseAdminClient();
  if (sb && (mode === "supabase_tables" || mode === "supabase_kv")) {
    const compositeKey = `adi-ps:${namespace}:${recordKey}`;
    const { data, error } = await sb
      .from("user_settings")
      .select("value")
      .eq("user_id", KV_SYSTEM_UID)
      .eq("key", compositeKey)
      .maybeSingle();
    if (!error && data?.value !== undefined) {
      try {
        return typeof data.value === "string" ? (JSON.parse(data.value) as T) : (data.value as T);
      } catch {
        return data.value as T;
      }
    }
    return null;
  }

  const col = readLocalCollection(namespace);
  return col[recordKey] ?? null;
}

export async function kvSet<T = any>(namespace: string, recordKey: string, value: T): Promise<void> {
  const mode = await detectPersistentBackendMode();
  assertWritableBackendInProd(mode);

  const sb = getSupabaseAdminClient();
  if (sb && (mode === "supabase_tables" || mode === "supabase_kv")) {
    const compositeKey = `adi-ps:${namespace}:${recordKey}`;
    const serialized = JSON.stringify(value);
    const { error } = await sb
      .from("user_settings")
      .upsert(
        {
          user_id: KV_SYSTEM_UID,
          key: compositeKey,
          value: serialized,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,key" }
      );
    if (error) {
      throw new Error(`Supabase KV write failed (${namespace}/${recordKey}): ${error.message}`);
    }
    return;
  }

  await withStoreMutex(`local:${namespace}`, async () => {
    const col = readLocalCollection(namespace);
    col[recordKey] = value;
    writeLocalCollection(namespace, col);
  });
}

export async function kvDelete(namespace: string, recordKey: string): Promise<void> {
  const mode = await detectPersistentBackendMode();
  assertWritableBackendInProd(mode);

  const sb = getSupabaseAdminClient();
  if (sb && (mode === "supabase_tables" || mode === "supabase_kv")) {
    const compositeKey = `adi-ps:${namespace}:${recordKey}`;
    await sb
      .from("user_settings")
      .delete()
      .eq("user_id", KV_SYSTEM_UID)
      .eq("key", compositeKey);
    return;
  }

  await withStoreMutex(`local:${namespace}`, async () => {
    const col = readLocalCollection(namespace);
    delete col[recordKey];
    writeLocalCollection(namespace, col);
  });
}

export async function kvListByPrefix<T = any>(
  namespace: string,
  keyPrefix = ""
): Promise<Array<{ key: string; value: T }>> {
  const mode = await detectPersistentBackendMode();
  assertWritableBackendInProd(mode);

  const sb = getSupabaseAdminClient();
  if (sb && (mode === "supabase_tables" || mode === "supabase_kv")) {
    const fullPrefix = `adi-ps:${namespace}:${keyPrefix}`;
    const nsPrefix = `adi-ps:${namespace}:`;
    const { data, error } = await sb
      .from("user_settings")
      .select("key, value")
      .eq("user_id", KV_SYSTEM_UID)
      .like("key", `${fullPrefix}%`);
    if (error || !Array.isArray(data)) return [];
    return data.map((row: any) => {
      let parsed = row.value;
      try {
        if (typeof row.value === "string") parsed = JSON.parse(row.value);
      } catch {}
      return {
        key: String(row.key).slice(nsPrefix.length),
        value: parsed as T,
      };
    });
  }

  const col = readLocalCollection(namespace);
  return Object.entries(col)
    .filter(([k]) => k.startsWith(keyPrefix))
    .map(([k, v]) => ({ key: k, value: v as T }));
}

export async function getPersistenceStatus(): Promise<PersistenceHealthStatus> {
  const mode = await detectPersistentBackendMode();
  const supabaseConfigured = Boolean(
    (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL) &&
      process.env.SUPABASE_SERVICE_ROLE_KEY
  );
  let warning: string | undefined;
  if (mode === "unconfigured") {
    warning =
      "Production persistent DB not configured. Set SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (or ADI_PERSISTENT_DATA_DIR for single-instance stateful storage).";
  } else if (mode === "supabase_kv") {
    warning =
      "Using Supabase user_settings KV fallback; run supabase_schema.sql to enable dedicated tables & row-level indexes.";
  } else if (mode === "local_disk" && isProductionRuntime()) {
    warning =
      "Using single-node ADI_PERSISTENT_DATA_DIR disk storage. Configure Supabase for multi-instance deployment.";
  }
  return {
    mode,
    persistentAcrossInstances: mode === "supabase_tables" || mode === "supabase_kv",
    supabaseConfigured,
    dedicatedTablesReady: dedicatedReady,
    kvFallbackReady: kvReady,
    localDataDir: getPersistentDataDir(),
    vaultKeyConfigured: hasVaultSecretConfigured(),
    oauthStateSecretConfigured: hasOAuthStateSecretConfigured(),
    migrationCompleted: migrationExecuted,
    warning,
  };
}

export function markLegacyMigrationCompleted(): void {
  migrationExecuted = true;
}

const PROCESS_INSTANCE_ID = `adi_${process.pid}_${crypto.randomBytes(4).toString("hex")}`;
export function getProcessInstanceId(): string {
  return PROCESS_INSTANCE_ID;
}

export interface StoredWorkflowEnvelope {
  id: string;
  userId: string;
  engine: "aute" | "workflows";
  name: string;
  description?: string;
  triggerType: string;
  triggerConfig: Record<string, any>;
  steps: any[];
  status: string;
  requiresExternalAuthorization: boolean;
  externalActionsAuthorized: boolean;
  webhookSecret?: string;
  maxRuns?: number;
  runCount: number;
  nextRunAt: number | null;
  lastRunAt: number | null;
  payload: any;
  createdAt: number;
  updatedAt: number;
}

export interface StoredWorkflowRunEnvelope {
  id: string;
  workflowId: string;
  userId: string;
  triggerSource: string;
  status: string;
  startedAt: number;
  completedAt?: number;
  stepsExecuted: number;
  error?: string;
  stepResults: any[];
  payload?: any;
}

const localLeases = new Map<string, { owner: string; expiresAt: number }>();

/**
 * Atomic distributed workflow lease lock. Prevents duplicate execution across concurrent ticks
 * and multi-instance backend nodes.
 */
export async function acquireWorkflowLease(
  workflowId: string,
  ttlMs = 120_000,
  ownerId = PROCESS_INSTANCE_ID
): Promise<boolean> {
  const mode = await detectPersistentBackendMode();
  const now = Date.now();
  const lockedUntil = now + Math.max(5_000, ttlMs);

  const existingLocal = localLeases.get(workflowId);
  if (existingLocal && existingLocal.expiresAt > now && existingLocal.owner !== ownerId) {
    return false;
  }

  const sb = getSupabaseAdminClient();
  if (sb && mode === "supabase_tables") {
    const { data, error } = await sb
      .from("adi_automation_workflows")
      .update({ lock_owner: ownerId, locked_until: lockedUntil })
      .eq("id", workflowId)
      .or(`locked_until.is.null,locked_until.lt.${now},lock_owner.eq.${ownerId}`)
      .select("id");
    if (!error && Array.isArray(data)) {
      if (data.length === 1) {
        localLeases.set(workflowId, { owner: ownerId, expiresAt: lockedUntil });
        return true;
      }
      return false;
    }
  }

  if (sb && mode === "supabase_kv") {
    return await withStoreMutex(`wf_lease:${workflowId}`, async () => {
      const existing = await kvGet<{ owner: string; expiresAt: number }>("workflow_leases", workflowId);
      if (existing && existing.expiresAt > now && existing.owner !== ownerId) {
        return false;
      }
      await kvSet("workflow_leases", workflowId, { owner: ownerId, expiresAt: lockedUntil });
      const verify = await kvGet<{ owner: string; expiresAt: number }>("workflow_leases", workflowId);
      if (verify?.owner === ownerId) {
        localLeases.set(workflowId, { owner: ownerId, expiresAt: lockedUntil });
        return true;
      }
      return false;
    });
  }

  return await withStoreMutex(`wf_lease:${workflowId}`, async () => {
    const cur = localLeases.get(workflowId);
    if (cur && cur.expiresAt > Date.now() && cur.owner !== ownerId) {
      return false;
    }
    localLeases.set(workflowId, { owner: ownerId, expiresAt: lockedUntil });
    return true;
  });
}

export async function releaseWorkflowLease(
  workflowId: string,
  ownerId = PROCESS_INSTANCE_ID
): Promise<void> {
  const cur = localLeases.get(workflowId);
  if (cur?.owner === ownerId) {
    localLeases.delete(workflowId);
  }
  const mode = await detectPersistentBackendMode();
  const sb = getSupabaseAdminClient();
  if (sb && mode === "supabase_tables") {
    await sb
      .from("adi_automation_workflows")
      .update({ lock_owner: null, locked_until: null })
      .eq("id", workflowId)
      .eq("lock_owner", ownerId);
    return;
  }
  if (sb && mode === "supabase_kv") {
    const existing = await kvGet<{ owner: string }>("workflow_leases", workflowId);
    if (existing?.owner === ownerId) {
      await kvDelete("workflow_leases", workflowId);
    }
  }
}

export async function upsertWorkflowEnvelope(wf: StoredWorkflowEnvelope): Promise<void> {
  const mode = await detectPersistentBackendMode();
  assertWritableBackendInProd(mode);
  const sb = getSupabaseAdminClient();
  if (sb && mode === "supabase_tables") {
    const { error } = await sb.from("adi_automation_workflows").upsert(
      {
        id: wf.id,
        user_id: wf.userId,
        name: wf.name,
        description: wf.description || null,
        trigger_type: wf.triggerType,
        trigger_config: wf.triggerConfig || {},
        steps: wf.steps || [],
        status: wf.status,
        requires_external_authorization: Boolean(wf.requiresExternalAuthorization),
        external_actions_authorized: Boolean(wf.externalActionsAuthorized),
        webhook_secret: wf.webhookSecret || null,
        max_runs: wf.maxRuns ?? null,
        run_count: wf.runCount || 0,
        next_run_at: wf.nextRunAt,
        last_run_at: wf.lastRunAt,
        payload: { ...wf.payload, __engine: wf.engine },
        created_at: wf.createdAt,
        updated_at: wf.updatedAt,
      },
      { onConflict: "id" }
    );
    if (error) throw new Error(`Supabase workflow upsert failed: ${error.message}`);
    return;
  }
  await kvSet(`workflows_${wf.engine}`, wf.id, wf);
}

export async function listWorkflowEnvelopes(
  engine: "aute" | "workflows",
  userId?: string
): Promise<StoredWorkflowEnvelope[]> {
  const mode = await detectPersistentBackendMode();
  if (mode === "unconfigured") return [];
  const sb = getSupabaseAdminClient();
  if (sb && mode === "supabase_tables") {
    let q = sb.from("adi_automation_workflows").select("*").order("updated_at", { ascending: false });
    if (userId) q = q.eq("user_id", userId);
    const { data, error } = await q.limit(500);
    if (!error && Array.isArray(data)) {
      return data
        .filter((r: any) => (r.payload?.__engine || "aute") === engine)
        .map((r: any) => ({
          id: r.id,
          userId: r.user_id,
          engine,
          name: r.name,
          description: r.description || undefined,
          triggerType: r.trigger_type,
          triggerConfig: r.trigger_config || {},
          steps: r.steps || [],
          status: r.status,
          requiresExternalAuthorization: Boolean(r.requires_external_authorization),
          externalActionsAuthorized: Boolean(r.external_actions_authorized),
          webhookSecret: r.webhook_secret || undefined,
          maxRuns: r.max_runs ?? undefined,
          runCount: Number(r.run_count || 0),
          nextRunAt: r.next_run_at !== null && r.next_run_at !== undefined ? Number(r.next_run_at) : null,
          lastRunAt: r.last_run_at !== null && r.last_run_at !== undefined ? Number(r.last_run_at) : null,
          payload: r.payload || {},
          createdAt: Number(r.created_at),
          updatedAt: Number(r.updated_at),
        }));
    }
  }
  const items = await kvListByPrefix<StoredWorkflowEnvelope>(`workflows_${engine}`, "");
  return items
    .map((i) => i.value)
    .filter((w) => !userId || w.userId === userId)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteWorkflowEnvelope(
  engine: "aute" | "workflows",
  userId: string,
  workflowId: string
): Promise<boolean> {
  const mode = await detectPersistentBackendMode();
  assertWritableBackendInProd(mode);
  const sb = getSupabaseAdminClient();
  if (sb && mode === "supabase_tables") {
    const { data } = await sb
      .from("adi_automation_workflows")
      .delete()
      .eq("id", workflowId)
      .eq("user_id", userId)
      .select("id");
    return Array.isArray(data) && data.length > 0;
  }
  const existing = await kvGet<StoredWorkflowEnvelope>(`workflows_${engine}`, workflowId);
  if (!existing || existing.userId !== userId) return false;
  await kvDelete(`workflows_${engine}`, workflowId);
  return true;
}

export async function insertWorkflowRunEnvelope(run: StoredWorkflowRunEnvelope): Promise<void> {
  const mode = await detectPersistentBackendMode();
  assertWritableBackendInProd(mode);
  const sb = getSupabaseAdminClient();
  if (sb && mode === "supabase_tables") {
    const { error } = await sb.from("adi_automation_runs").upsert(
      {
        id: run.id,
        workflow_id: run.workflowId,
        user_id: run.userId,
        trigger_source: run.triggerSource,
        status: run.status,
        started_at: run.startedAt,
        completed_at: run.completedAt ?? null,
        steps_executed: run.stepsExecuted,
        error: run.error || null,
        step_results: run.stepResults || [],
      },
      { onConflict: "id" }
    );
    if (error) throw new Error(`Supabase workflow run insert failed: ${error.message}`);
    return;
  }
  await kvSet("automation_runs", `${run.userId}:${run.id}`, run);
}

export async function listWorkflowRunEnvelopes(
  userId: string,
  workflowId?: string,
  limit = 50
): Promise<StoredWorkflowRunEnvelope[]> {
  const mode = await detectPersistentBackendMode();
  if (mode === "unconfigured") return [];
  const sb = getSupabaseAdminClient();
  if (sb && mode === "supabase_tables") {
    let q = sb
      .from("adi_automation_runs")
      .select("*")
      .eq("user_id", userId)
      .order("started_at", { ascending: false })
      .limit(limit);
    if (workflowId) q = q.eq("workflow_id", workflowId);
    const { data, error } = await q;
    if (!error && Array.isArray(data)) {
      return data.map((r: any) => ({
        id: r.id,
        workflowId: r.workflow_id,
        userId: r.user_id,
        triggerSource: r.trigger_source,
        status: r.status,
        startedAt: Number(r.started_at),
        completedAt: r.completed_at ? Number(r.completed_at) : undefined,
        stepsExecuted: Number(r.steps_executed || 0),
        error: r.error || undefined,
        stepResults: Array.isArray(r.step_results) ? r.step_results : [],
      }));
    }
  }
  const items = await kvListByPrefix<StoredWorkflowRunEnvelope>("automation_runs", `${userId}:`);
  return items
    .map((i) => i.value)
    .filter((r) => !workflowId || r.workflowId === workflowId)
    .sort((a, b) => b.startedAt - a.startedAt)
    .slice(0, limit);
}

