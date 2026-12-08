import crypto from "crypto";
import fs from "fs";
import path from "path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  ADI_ASTRA_MODELS,
  getAdiAstraModelByPublicId,
  getGatewayCallableModels,
} from "../config/adiAstraRegistry.js";
import { getPersistentDataDir } from "./storage/persistentStore.js";

export type ApiKeyStatus = "active" | "revoked" | "expired";
export type UsageGranularity = "daily" | "weekly" | "monthly";
export type ApiMediaType = "text" | "image" | "audio" | "tts" | "stt";

export interface ApiKeyPermissions {
  allowAllModels: boolean;
  allowedModels: string[];
  allowedEndpoints: string[];
}

export interface ApiKeyRateLimit {
  requestsPerMinute: number;
  requestsPerDay: number;
  monthlyRequestLimit: number | null;
}

export interface StoredApiKey {
  id: string;
  user_id: string;
  name: string;
  project_id: string | null;
  project_name: string | null;
  key_prefix: string;
  key_hash: string;
  permissions: ApiKeyPermissions;
  rate_limit: ApiKeyRateLimit;
  created_at: number;
  last_used_at: number | null;
  expires_at: number | null;
  revoked_at: number | null;
  status: ApiKeyStatus;
}

export interface PublicApiKeyRecord {
  id: string;
  userId: string;
  name: string;
  projectId: string | null;
  projectName: string | null;
  keyPrefix: string;
  maskedKey: string;
  permissions: ApiKeyPermissions;
  rateLimit: ApiKeyRateLimit;
  createdAt: number;
  lastUsedAt: number | null;
  expiresAt: number | null;
  revokedAt: number | null;
  status: ApiKeyStatus;
  totalRequests: number;
  requestsThisMonth: number;
  totalTokens: number;
  avgLatencyMs: number;
}

export interface StoredApiUsage {
  id: string;
  api_key_id: string;
  user_id: string;
  model_id: string;
  endpoint: string;
  media_type: ApiMediaType;
  request_count: number;
  input_tokens: number;
  output_tokens: number;
  status_code: number;
  success: boolean;
  latency_ms: number;
  error_code?: string;
  created_at: number;
}

export interface CreateApiKeyInput {
  name: string;
  projectId?: string | null;
  projectName?: string | null;
  allowAllModels?: boolean;
  allowedModels?: string[];
  allowedEndpoints?: string[];
  requestsPerMinute?: number;
  requestsPerDay?: number;
  monthlyRequestLimit?: number | null;
  expiresAt?: number | null;
  expirationPreset?: "never" | "30d" | "90d" | "custom";
}

export interface UpdateApiKeyInput {
  name?: string;
  projectId?: string | null;
  projectName?: string | null;
  allowAllModels?: boolean;
  allowedModels?: string[];
  allowedEndpoints?: string[];
  requestsPerMinute?: number;
  requestsPerDay?: number;
  monthlyRequestLimit?: number | null;
  expiresAt?: number | null;
}

// Legacy local store path (checked ONLY for one-time non-destructive migration to cloud DB)
const LEGACY_STORE_FILE = path.join("/tmp", "adi-api-keys-store", "store.json");

// Key prefixes for existing Supabase PostgreSQL `user_settings` table when dedicated DDL hasn't been executed yet
const KV_KEY_USER_PREFIX = "adi-sys:ak:u:";
const KV_KEY_HASH_PREFIX = "adi-sys:ak:h:";
const KV_KEY_ID_PREFIX = "adi-sys:ak:id:";
const KV_USAGE_PREFIX = "adi-sys:au:";

let supabaseAdminSingleton: SupabaseClient | null = null;
let sessionSecretRuntimeFallback: string | null = null;

type StorageBackendMode = "dedicated" | "user_settings_kv" | "local_file";
let detectedBackendMode: StorageBackendMode | null = null;
let lastSchemaProbeAt = 0;
let legacyMigrationPromise: Promise<void> | null = null;
let kvToDedicatedMigrationDone = false;

const LOCAL_API_KEY_STORE_DIR = path.resolve(getPersistentDataDir(), ".adi_api_keys");
const LOCAL_API_KEY_STORE_FILE = path.join(LOCAL_API_KEY_STORE_DIR, "store.json");

interface LocalApiKeyStoreData {
  keys: StoredApiKey[];
  usage: StoredApiUsage[];
}

function readLocalKeyStore(): LocalApiKeyStoreData {
  try {
    if (!fs.existsSync(LOCAL_API_KEY_STORE_FILE)) {
      return { keys: [], usage: [] };
    }
    const raw = fs.readFileSync(LOCAL_API_KEY_STORE_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return {
      keys: Array.isArray(parsed?.keys) ? parsed.keys : [],
      usage: Array.isArray(parsed?.usage) ? parsed.usage : [],
    };
  } catch {
    return { keys: [], usage: [] };
  }
}

function writeLocalKeyStore(data: LocalApiKeyStoreData): void {
  fs.mkdirSync(LOCAL_API_KEY_STORE_DIR, { recursive: true });
  const tmpFile = `${LOCAL_API_KEY_STORE_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmpFile, LOCAL_API_KEY_STORE_FILE);
}

function getSupabaseAdminClientOrNull(): SupabaseClient | null {
  const rawUrl = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || "").trim();
  const cleanUrl = rawUrl.replace(/\/rest\/v1\/?$/, "").replace(/\/+$/, "");
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!cleanUrl || !serviceKey) {
    return null;
  }
  if (!supabaseAdminSingleton) {
    supabaseAdminSingleton = createClient(cleanUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }
  return supabaseAdminSingleton;
}

function isMissingTableError(error: any): boolean {
  if (!error) return false;
  const code = String(error.code || "");
  const msg = String(error.message || "");
  return (
    code === "PGRST205" ||
    code === "42P01" ||
    msg.includes("schema cache") ||
    msg.includes("does not exist")
  );
}

async function resolveStorageBackend(admin: SupabaseClient): Promise<StorageBackendMode> {
  const now = Date.now();
  if (detectedBackendMode === "dedicated") return "dedicated";
  if (detectedBackendMode === "user_settings_kv" && now - lastSchemaProbeAt < 60_000) {
    return "user_settings_kv";
  }

  lastSchemaProbeAt = now;
  const { error: keysErr } = await admin.from("adi_api_keys").select("id").limit(1);
  if (!keysErr) {
    const { error: usageErr } = await admin.from("adi_api_usage").select("id").limit(1);
    if (!usageErr) {
      detectedBackendMode = "dedicated";
      if (!kvToDedicatedMigrationDone) {
        kvToDedicatedMigrationDone = true;
        await migrateKvRowsToDedicatedTables(admin).catch((e) =>
          console.warn("[apiKeyService] KV->dedicated migration warning:", e?.message)
        );
      }
      return "dedicated";
    }
  }

  if (keysErr && !isMissingTableError(keysErr)) {
    throw new Error(`Supabase database error checking adi_api_keys: ${keysErr.message}`);
  }

  detectedBackendMode = "user_settings_kv";
  return "user_settings_kv";
}

function toHex(val: string): string {
  return Buffer.from(val, "utf8").toString("hex");
}

function padTs(ts: number): string {
  return String(Math.max(0, Math.floor(ts))).padStart(15, "0");
}

function kvUserKeyId(userId: string, keyId: string): string {
  return `${KV_KEY_USER_PREFIX}${toHex(userId)}:${keyId}`;
}

function kvUserKeyRangeStart(userId: string): string {
  return `${KV_KEY_USER_PREFIX}${toHex(userId)}:`;
}

function kvUserKeyRangeEnd(userId: string): string {
  return `${KV_KEY_USER_PREFIX}${toHex(userId)}:z`;
}

function kvHashKeyId(keyHash: string): string {
  return `${KV_KEY_HASH_PREFIX}${keyHash}`;
}

function kvIdLookupKeyId(keyId: string): string {
  return `${KV_KEY_ID_PREFIX}${keyId}`;
}

function kvUsageRowId(userId: string, apiKeyId: string, createdAt: number, usageId: string): string {
  return `${KV_USAGE_PREFIX}${toHex(userId)}:${toHex(apiKeyId)}:${padTs(createdAt)}:${usageId}`;
}

function kvUsageKeyRangeStart(userId: string, apiKeyId: string, startMs: number): string {
  return `${KV_USAGE_PREFIX}${toHex(userId)}:${toHex(apiKeyId)}:${padTs(startMs)}`;
}

function kvUsageKeyRangeEnd(userId: string, apiKeyId: string, endMs: number): string {
  return `${KV_USAGE_PREFIX}${toHex(userId)}:${toHex(apiKeyId)}:${padTs(endMs)}:z`;
}

function kvUsageUserRangeStart(userId: string): string {
  return `${KV_USAGE_PREFIX}${toHex(userId)}:`;
}

function kvUsageUserRangeEnd(userId: string): string {
  return `${KV_USAGE_PREFIX}${toHex(userId)}:z`;
}

function getSessionSecret(): string {
  const envSecret = (
    process.env.API_KEY_SESSION_SECRET ||
    process.env.SESSION_SECRET ||
    ""
  ).trim();
  if (envSecret.length >= 32) return envSecret;

  const serviceRole = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (serviceRole) {
    return crypto
      .createHmac("sha256", serviceRole)
      .update("adi-api-keys-session-secret-v1")
      .digest("hex");
  }

  if (!sessionSecretRuntimeFallback) {
    sessionSecretRuntimeFallback = crypto.randomBytes(32).toString("hex");
  }
  return sessionSecretRuntimeFallback;
}

export function hashApiKey(rawKey: string): string {
  return crypto.createHash("sha256").update(rawKey).digest("hex");
}

export function generateAstraRawKey(): { rawKey: string; keyPrefix: string; keyHash: string } {
  const token = crypto.randomBytes(24).toString("hex");
  const rawKey = `astra_live_${token}`;
  const keyPrefix = `${rawKey.slice(0, 15)}••••••••${rawKey.slice(-4)}`;
  const keyHash = hashApiKey(rawKey);
  return { rawKey, keyPrefix, keyHash };
}

function computeEffectiveStatus(record: StoredApiKey, now = Date.now()): ApiKeyStatus {
  if (record.status === "revoked" || record.revoked_at !== null) {
    return "revoked";
  }
  if (record.expires_at !== null && now >= record.expires_at) {
    return "expired";
  }
  return "active";
}

function getMonthStartMs(now = Date.now()): number {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), 1, 0, 0, 0, 0).getTime();
}

function normalizeRateLimits(input?: Partial<ApiKeyRateLimit>): ApiKeyRateLimit {
  const rpm = Number(input?.requestsPerMinute);
  const rpd = Number(input?.requestsPerDay);
  const mrl =
    input?.monthlyRequestLimit === null ||
    input?.monthlyRequestLimit === undefined ||
    input?.monthlyRequestLimit === ("" as any)
      ? null
      : Number(input.monthlyRequestLimit);

  return {
    requestsPerMinute: Number.isFinite(rpm) && rpm > 0 ? Math.min(Math.floor(rpm), 10000) : 60,
    requestsPerDay: Number.isFinite(rpd) && rpd > 0 ? Math.min(Math.floor(rpd), 1000000) : 5000,
    monthlyRequestLimit:
      mrl !== null && Number.isFinite(mrl) && mrl > 0 ? Math.min(Math.floor(mrl), 50000000) : null,
  };
}

function normalizePermissions(input?: {
  allowAllModels?: boolean;
  allowedModels?: string[];
  allowedEndpoints?: string[];
}): ApiKeyPermissions {
  const callableIds = new Set(getGatewayCallableModels().map((m) => m.publicId));
  const allowAllModels = input?.allowAllModels !== false;
  const cleanedModels = Array.isArray(input?.allowedModels)
    ? Array.from(
        new Set(
          input.allowedModels
            .map((id) => String(id || "").trim().toLowerCase())
            .filter((id) => callableIds.has(id))
        )
      )
    : [];

  const validEndpoints = new Set([
    "/api/v1/chat/completions",
    "/api/v1/images/generations",
    "/api/v1/audio/generations",
    "/api/v1/audio/transcriptions",
    "/api/v1/models",
    "/api/v1/usage",
    "/api/v1/tools",
    "/api/v1/tools/invoke",
  ]);
  const cleanedEndpoints = Array.isArray(input?.allowedEndpoints)
    ? Array.from(
        new Set(
          input.allowedEndpoints.map((e) => String(e).trim()).filter((e) => validEndpoints.has(e))
        )
      )
    : [];

  return {
    allowAllModels: allowAllModels || cleanedModels.length === 0,
    allowedModels: allowAllModels ? [] : cleanedModels,
    allowedEndpoints: cleanedEndpoints,
  };
}

function resolveExpirationTimestamp(
  expiresAt?: number | null,
  preset?: "never" | "30d" | "90d" | "custom",
  now = Date.now()
): number | null {
  if (preset === "never") return null;
  if (preset === "30d") return now + 30 * 24 * 60 * 60 * 1000;
  if (preset === "90d") return now + 90 * 24 * 60 * 60 * 1000;
  if (typeof expiresAt === "number" && Number.isFinite(expiresAt) && expiresAt > 0) {
    return expiresAt;
  }
  return null;
}

function toStoredKeyFromDbRow(row: any): StoredApiKey {
  return {
    id: String(row.id),
    user_id: String(row.user_id),
    name: String(row.name),
    project_id: row.project_id ?? null,
    project_name: row.project_name ?? null,
    key_prefix: String(row.key_prefix),
    key_hash: String(row.key_hash),
    permissions: normalizePermissions(row.permissions),
    rate_limit: normalizeRateLimits(row.rate_limit),
    created_at: Number(row.created_at),
    last_used_at: row.last_used_at !== null && row.last_used_at !== undefined ? Number(row.last_used_at) : null,
    expires_at: row.expires_at !== null && row.expires_at !== undefined ? Number(row.expires_at) : null,
    revoked_at: row.revoked_at !== null && row.revoked_at !== undefined ? Number(row.revoked_at) : null,
    status: row.status as ApiKeyStatus,
  };
}

function toStoredUsageFromDbRow(row: any): StoredApiUsage {
  return {
    id: String(row.id),
    api_key_id: String(row.api_key_id),
    user_id: String(row.user_id),
    model_id: String(row.model_id),
    endpoint: String(row.endpoint),
    media_type: row.media_type as ApiMediaType,
    request_count: Number(row.request_count || 1),
    input_tokens: Number(row.input_tokens || 0),
    output_tokens: Number(row.output_tokens || 0),
    status_code: Number(row.status_code),
    success: Boolean(row.success),
    latency_ms: Number(row.latency_ms || 0),
    ...(row.error_code ? { error_code: String(row.error_code) } : {}),
    created_at: Number(row.created_at),
  };
}

function toPublicKeyRecord(record: StoredApiKey, usageRecords: StoredApiUsage[]): PublicApiKeyRecord {
  const now = Date.now();
  const monthStart = getMonthStartMs(now);
  const keyUsage = usageRecords.filter((u) => u.api_key_id === record.id);
  const totalRequests = keyUsage.reduce((sum, u) => sum + (u.request_count || 1), 0);
  const requestsThisMonth = keyUsage
    .filter((u) => u.created_at >= monthStart)
    .reduce((sum, u) => sum + (u.request_count || 1), 0);
  const totalTokens = keyUsage.reduce(
    (sum, u) => sum + (u.input_tokens || 0) + (u.output_tokens || 0),
    0
  );
  const avgLatencyMs =
    keyUsage.length > 0
      ? Math.round(keyUsage.reduce((sum, u) => sum + (u.latency_ms || 0), 0) / keyUsage.length)
      : 0;

  return {
    id: record.id,
    userId: record.user_id,
    name: record.name,
    projectId: record.project_id,
    projectName: record.project_name,
    keyPrefix: record.key_prefix,
    maskedKey: "astra_••••••••••••",
    permissions: record.permissions,
    rateLimit: record.rate_limit,
    createdAt: record.created_at,
    lastUsedAt: record.last_used_at,
    expiresAt: record.expires_at,
    revokedAt: record.revoked_at,
    status: computeEffectiveStatus(record, now),
    totalRequests,
    requestsThisMonth,
    totalTokens,
    avgLatencyMs,
  };
}

// =========================================================================
// DATABASE PERSISTENCE PRIMITIVES (SUPABASE POSTGRESQL)
// =========================================================================

async function dbUpsertKey(
  admin: SupabaseClient | null,
  mode: StorageBackendMode,
  record: StoredApiKey,
  previousHash?: string
): Promise<void> {
  if (mode === "local_file" || !admin) {
    const store = readLocalKeyStore();
    const idx = store.keys.findIndex((k) => k.id === record.id);
    if (idx >= 0) store.keys[idx] = record;
    else store.keys.push(record);
    writeLocalKeyStore(store);
    return;
  }
  if (mode === "dedicated") {
    const { error } = await admin.from("adi_api_keys").upsert(
      {
        id: record.id,
        user_id: record.user_id,
        name: record.name,
        project_id: record.project_id,
        project_name: record.project_name,
        key_prefix: record.key_prefix,
        key_hash: record.key_hash,
        permissions: record.permissions,
        rate_limit: record.rate_limit,
        created_at: record.created_at,
        last_used_at: record.last_used_at,
        expires_at: record.expires_at,
        revoked_at: record.revoked_at,
        status: record.status,
      },
      { onConflict: "id" }
    );
    if (error) throw new Error(`Failed to persist API key: ${error.message}`);
    return;
  }

  const nowIso = new Date().toISOString();
  const storageKey = kvUserKeyId(record.user_id, record.id);
  const rows = [
    {
      user_id: storageKey,
      settings: record,
      updated_at: nowIso,
    },
    {
      user_id: kvHashKeyId(record.key_hash),
      settings: {
        id: record.id,
        user_id: record.user_id,
        storage_key: storageKey,
      },
      updated_at: nowIso,
    },
    {
      user_id: kvIdLookupKeyId(record.id),
      settings: {
        id: record.id,
        user_id: record.user_id,
        storage_key: storageKey,
      },
      updated_at: nowIso,
    },
  ];
  const { error } = await admin.from("user_settings").upsert(rows, { onConflict: "user_id" });
  if (error) throw new Error(`Failed to persist API key: ${error.message}`);

  if (previousHash && previousHash !== record.key_hash) {
    await admin.from("user_settings").delete().eq("user_id", kvHashKeyId(previousHash));
  }
}

async function dbGetKeyByHash(
  admin: SupabaseClient | null,
  mode: StorageBackendMode,
  keyHash: string
): Promise<StoredApiKey | null> {
  if (mode === "local_file" || !admin) {
    const store = readLocalKeyStore();
    const found = store.keys.find((k) => k.key_hash === keyHash);
    return found ? toStoredKeyFromDbRow(found) : null;
  }
  if (mode === "dedicated") {
    const { data, error } = await admin
      .from("adi_api_keys")
      .select("*")
      .eq("key_hash", keyHash)
      .maybeSingle();
    if (error) throw new Error(`Failed to query API key: ${error.message}`);
    return data ? toStoredKeyFromDbRow(data) : null;
  }

  const { data: ptr, error: ptrErr } = await admin
    .from("user_settings")
    .select("settings")
    .eq("user_id", kvHashKeyId(keyHash))
    .maybeSingle();
  if (ptrErr) throw new Error(`Failed to query API key pointer: ${ptrErr.message}`);
  const storageKey = ptr?.settings?.storage_key;
  if (!storageKey) return null;

  const { data: row, error: rowErr } = await admin
    .from("user_settings")
    .select("settings")
    .eq("user_id", storageKey)
    .maybeSingle();
  if (rowErr) throw new Error(`Failed to load API key record: ${rowErr.message}`);
  return row?.settings ? toStoredKeyFromDbRow(row.settings) : null;
}

async function dbGetKeyById(
  admin: SupabaseClient | null,
  mode: StorageBackendMode,
  keyId: string
): Promise<StoredApiKey | null> {
  if (mode === "local_file" || !admin) {
    const store = readLocalKeyStore();
    const found = store.keys.find((k) => k.id === keyId);
    return found ? toStoredKeyFromDbRow(found) : null;
  }
  if (mode === "dedicated") {
    const { data, error } = await admin
      .from("adi_api_keys")
      .select("*")
      .eq("id", keyId)
      .maybeSingle();
    if (error) throw new Error(`Failed to load API key: ${error.message}`);
    return data ? toStoredKeyFromDbRow(data) : null;
  }

  const { data: ptr, error: ptrErr } = await admin
    .from("user_settings")
    .select("settings")
    .eq("user_id", kvIdLookupKeyId(keyId))
    .maybeSingle();
  if (ptrErr) throw new Error(`Failed to look up API key: ${ptrErr.message}`);
  const storageKey = ptr?.settings?.storage_key;
  if (!storageKey) return null;

  const { data: row, error: rowErr } = await admin
    .from("user_settings")
    .select("settings")
    .eq("user_id", storageKey)
    .maybeSingle();
  if (rowErr) throw new Error(`Failed to load API key: ${rowErr.message}`);
  return row?.settings ? toStoredKeyFromDbRow(row.settings) : null;
}

async function dbListKeysForUser(
  admin: SupabaseClient | null,
  mode: StorageBackendMode,
  userId: string
): Promise<StoredApiKey[]> {
  if (mode === "local_file" || !admin) {
    const store = readLocalKeyStore();
    return store.keys
      .filter((k) => k.user_id === userId)
      .map(toStoredKeyFromDbRow)
      .sort((a, b) => b.created_at - a.created_at);
  }
  if (mode === "dedicated") {
    const { data, error } = await admin
      .from("adi_api_keys")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false });
    if (error) throw new Error(`Failed to list API keys: ${error.message}`);
    return (data || []).map(toStoredKeyFromDbRow);
  }

  const results: StoredApiKey[] = [];
  const pageSize = 500;
  let offset = 0;
  while (true) {
    const { data, error } = await admin
      .from("user_settings")
      .select("settings")
      .gte("user_id", kvUserKeyRangeStart(userId))
      .lte("user_id", kvUserKeyRangeEnd(userId))
      .range(offset, offset + pageSize - 1);
    if (error) throw new Error(`Failed to list API keys: ${error.message}`);
    const rows = data || [];
    for (const r of rows) {
      if (r?.settings?.id && r?.settings?.user_id === userId) {
        results.push(toStoredKeyFromDbRow(r.settings));
      }
    }
    if (rows.length < pageSize) break;
    offset += pageSize;
  }
  return results.sort((a, b) => b.created_at - a.created_at);
}

async function dbDeleteKeyAndUsage(
  admin: SupabaseClient | null,
  mode: StorageBackendMode,
  record: StoredApiKey
): Promise<void> {
  if (mode === "local_file" || !admin) {
    const store = readLocalKeyStore();
    store.keys = store.keys.filter((k) => !(k.id === record.id && k.user_id === record.user_id));
    store.usage = store.usage.filter((u) => !(u.api_key_id === record.id && u.user_id === record.user_id));
    writeLocalKeyStore(store);
    return;
  }
  if (mode === "dedicated") {
    // ON DELETE CASCADE on adi_api_usage removes child usage logs cleanly
    const { error } = await admin
      .from("adi_api_keys")
      .delete()
      .eq("id", record.id)
      .eq("user_id", record.user_id);
    if (error) throw new Error(`Failed to delete API key: ${error.message}`);
    return;
  }

  const { error: delKeyErr } = await admin
    .from("user_settings")
    .delete()
    .in("user_id", [
      kvUserKeyId(record.user_id, record.id),
      kvHashKeyId(record.key_hash),
      kvIdLookupKeyId(record.id),
    ]);
  if (delKeyErr) throw new Error(`Failed to delete API key: ${delKeyErr.message}`);

  // Clean up associated usage records for this key
  const usageStart = kvUsageKeyRangeStart(record.user_id, record.id, 0);
  const usageEnd = kvUsageKeyRangeEnd(record.user_id, record.id, 999999999999999);
  await admin.from("user_settings").delete().gte("user_id", usageStart).lte("user_id", usageEnd);
}

async function dbInsertUsage(
  admin: SupabaseClient | null,
  mode: StorageBackendMode,
  entry: StoredApiUsage
): Promise<void> {
  if (mode === "local_file" || !admin) {
    const store = readLocalKeyStore();
    store.usage.push(entry);
    if (store.usage.length > 50_000) {
      store.usage = store.usage.slice(-50_000);
    }
    writeLocalKeyStore(store);
    return;
  }
  if (mode === "dedicated") {
    const { error } = await admin.from("adi_api_usage").insert({
      id: entry.id,
      api_key_id: entry.api_key_id,
      user_id: entry.user_id,
      model_id: entry.model_id,
      endpoint: entry.endpoint,
      media_type: entry.media_type,
      request_count: entry.request_count,
      input_tokens: entry.input_tokens,
      output_tokens: entry.output_tokens,
      status_code: entry.status_code,
      success: entry.success,
      latency_ms: entry.latency_ms,
      error_code: entry.error_code ?? null,
      created_at: entry.created_at,
    });
    if (error) throw new Error(`Failed to persist API usage: ${error.message}`);
    return;
  }

  const { error } = await admin.from("user_settings").upsert(
    {
      user_id: kvUsageRowId(entry.user_id, entry.api_key_id, entry.created_at, entry.id),
      settings: entry,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id" }
  );
  if (error) throw new Error(`Failed to persist API usage: ${error.message}`);
}

async function dbListUsageForUser(
  admin: SupabaseClient | null,
  mode: StorageBackendMode,
  userId: string,
  options: { keyId?: string; minCreatedAt?: number; maxCreatedAt?: number } = {}
): Promise<StoredApiUsage[]> {
  if (mode === "local_file" || !admin) {
    const store = readLocalKeyStore();
    return store.usage
      .filter((u) => {
        if (u.user_id !== userId) return false;
        if (options.keyId && u.api_key_id !== options.keyId) return false;
        if (typeof options.minCreatedAt === "number" && u.created_at < options.minCreatedAt) return false;
        if (typeof options.maxCreatedAt === "number" && u.created_at > options.maxCreatedAt) return false;
        return true;
      })
      .map(toStoredUsageFromDbRow)
      .sort((a, b) => b.created_at - a.created_at);
  }
  if (mode === "dedicated") {
    const results: StoredApiUsage[] = [];
    const pageSize = 1000;
    let offset = 0;
    while (true) {
      let query = admin.from("adi_api_usage").select("*").eq("user_id", userId);
      if (options.keyId) query = query.eq("api_key_id", options.keyId);
      if (typeof options.minCreatedAt === "number") {
        query = query.gte("created_at", options.minCreatedAt);
      }
      if (typeof options.maxCreatedAt === "number") {
        query = query.lte("created_at", options.maxCreatedAt);
      }
      const { data, error } = await query
        .order("created_at", { ascending: false })
        .range(offset, offset + pageSize - 1);
      if (error) throw new Error(`Failed to query API usage: ${error.message}`);
      const rows = data || [];
      for (const r of rows) {
        results.push(toStoredUsageFromDbRow(r));
      }
      if (rows.length < pageSize) break;
      offset += pageSize;
    }
    return results;
  }

  const results: StoredApiUsage[] = [];
  const pageSize = 1000;
  let offset = 0;
  const rangeStart = options.keyId
    ? kvUsageKeyRangeStart(userId, options.keyId, options.minCreatedAt || 0)
    : kvUsageUserRangeStart(userId);
  const rangeEnd = options.keyId
    ? kvUsageKeyRangeEnd(userId, options.keyId, options.maxCreatedAt || 999999999999999)
    : kvUsageUserRangeEnd(userId);

  while (true) {
    const { data, error } = await admin
      .from("user_settings")
      .select("settings")
      .gte("user_id", rangeStart)
      .lte("user_id", rangeEnd)
      .range(offset, offset + pageSize - 1);
    if (error) throw new Error(`Failed to query API usage: ${error.message}`);
    const rows = data || [];
    for (const r of rows) {
      if (r?.settings?.id && r?.settings?.user_id === userId) {
        const u = toStoredUsageFromDbRow(r.settings);
        if (options.keyId && u.api_key_id !== options.keyId) continue;
        if (typeof options.minCreatedAt === "number" && u.created_at < options.minCreatedAt) continue;
        if (typeof options.maxCreatedAt === "number" && u.created_at > options.maxCreatedAt) continue;
        results.push(u);
      }
    }
    if (rows.length < pageSize) break;
    offset += pageSize;
  }
  return results;
}

async function dbCountRateWindowRequests(
  admin: SupabaseClient | null,
  mode: StorageBackendMode,
  keyRecord: StoredApiKey,
  sinceMs: number
): Promise<number> {
  if (mode === "local_file" || !admin) {
    const store = readLocalKeyStore();
    return store.usage.filter(
      (u) =>
        u.api_key_id === keyRecord.id &&
        u.created_at >= sinceMs &&
        ![401, 403, 429].includes(Number(u.status_code))
    ).length;
  }
  if (mode === "dedicated") {
    const { count, error } = await admin
      .from("adi_api_usage")
      .select("id", { count: "exact", head: true })
      .eq("api_key_id", keyRecord.id)
      .gte("created_at", sinceMs)
      .not("status_code", "in", "(401,403,429)");
    if (error) throw new Error(`Failed to check rate limit: ${error.message}`);
    return count || 0;
  }

  const startKey = kvUsageKeyRangeStart(keyRecord.user_id, keyRecord.id, sinceMs);
  const endKey = kvUsageKeyRangeEnd(keyRecord.user_id, keyRecord.id, 999999999999999);
  const { count, error } = await admin
    .from("user_settings")
    .select("user_id", { count: "exact", head: true })
    .gte("user_id", startKey)
    .lte("user_id", endKey)
    .not("settings->>status_code", "in", "(401,403,429)");
  if (error) throw new Error(`Failed to check rate limit: ${error.message}`);
  return count || 0;
}

// =========================================================================
// SAFE ONE-TIME MIGRATIONS (KV -> DEDICATED TABLES & LEGACY /tmp -> CLOUD DB)
// =========================================================================

async function migrateKvRowsToDedicatedTables(admin: SupabaseClient): Promise<void> {
  const { data: keyRows } = await admin
    .from("user_settings")
    .select("user_id, settings")
    .gte("user_id", KV_KEY_USER_PREFIX)
    .lte("user_id", `${KV_KEY_USER_PREFIX}z`)
    .limit(1000);

  if (keyRows && keyRows.length > 0) {
    const keysToUpsert = keyRows
      .filter((r: any) => r?.settings?.id && r?.settings?.key_hash)
      .map((r: any) => toStoredKeyFromDbRow(r.settings));
    if (keysToUpsert.length > 0) {
      await admin.from("adi_api_keys").upsert(keysToUpsert, { onConflict: "id", ignoreDuplicates: true });
    }
  }

  const { data: usageRows } = await admin
    .from("user_settings")
    .select("user_id, settings")
    .gte("user_id", KV_USAGE_PREFIX)
    .lte("user_id", `${KV_USAGE_PREFIX}z`)
    .limit(5000);

  if (usageRows && usageRows.length > 0) {
    const usageToInsert = usageRows
      .filter((r: any) => r?.settings?.id && r?.settings?.api_key_id)
      .map((r: any) => toStoredUsageFromDbRow(r.settings));
    if (usageToInsert.length > 0) {
      await admin.from("adi_api_usage").upsert(usageToInsert, { onConflict: "id", ignoreDuplicates: true });
    }
  }
}

async function ensureLegacyStoreMigrated(admin: SupabaseClient, mode: StorageBackendMode): Promise<void> {
  if (!legacyMigrationPromise) {
    legacyMigrationPromise = (async () => {
      try {
        if (!fs.existsSync(LEGACY_STORE_FILE)) return;
        const raw = fs.readFileSync(LEGACY_STORE_FILE, "utf8");
        const parsed = JSON.parse(raw);
        const legacyKeys: StoredApiKey[] = Array.isArray(parsed?.keys) ? parsed.keys : [];
        const legacyUsage: StoredApiUsage[] = Array.isArray(parsed?.usage) ? parsed.usage : [];

        for (const k of legacyKeys) {
          if (!k?.id || !k?.user_id || !k?.key_hash) continue;
          const existing = await dbGetKeyById(admin, mode, k.id);
          if (!existing) {
            await dbUpsertKey(admin, mode, toStoredKeyFromDbRow(k));
          }
        }

        for (const u of legacyUsage) {
          if (!u?.id || !u?.user_id || !u?.api_key_id) continue;
          try {
            await dbInsertUsage(admin, mode, toStoredUsageFromDbRow(u));
          } catch {
            // Ignore duplicate primary key on idempotent replay
          }
        }

        const archivedPath = `${LEGACY_STORE_FILE}.migrated.${Date.now()}`;
        fs.renameSync(LEGACY_STORE_FILE, archivedPath);
      } catch (err: any) {
        console.warn("[apiKeyService] Legacy local store migration note:", err?.message || err);
      }
    })();
  }
  await legacyMigrationPromise;
}

async function getDbContext(): Promise<{ admin: SupabaseClient | null; mode: StorageBackendMode }> {
  const admin = getSupabaseAdminClientOrNull();
  if (!admin) {
    return { admin: null, mode: "local_file" };
  }
  const mode = await resolveStorageBackend(admin);
  await ensureLegacyStoreMigrated(admin, mode);
  return { admin, mode };
}

// =========================================================================
// SESSION TOKENS (STATELESS HMAC-SHA256)
// =========================================================================

export function issueLocalSessionToken(): { token: string; uid: string } {
  const uid = `local_${crypto.randomBytes(12).toString("hex")}`;
  const exp = Date.now() + 30 * 24 * 60 * 60 * 1000;
  const payload = Buffer.from(JSON.stringify({ uid, exp }), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", getSessionSecret()).update(payload).digest("base64url");
  return { token: `adi_sess_${payload}.${sig}`, uid };
}

export function verifyLocalSessionToken(token: string): { uid: string } | null {
  if (!token || !token.startsWith("adi_sess_")) return null;
  const body = token.slice("adi_sess_".length);
  const parts = body.split(".");
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac("sha256", getSessionSecret())
    .update(payload)
    .digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!parsed?.uid || typeof parsed.uid !== "string") return null;
    if (typeof parsed.exp !== "number" || Date.now() > parsed.exp) return null;
    return { uid: parsed.uid };
  } catch {
    return null;
  }
}

// =========================================================================
// API KEY MANAGEMENT CRUD (PERMANENT CLOUD DB)
// =========================================================================

export async function createApiKey(
  userId: string,
  input: CreateApiKeyInput,
  _dbAdmin?: any
): Promise<{ keyRecord: PublicApiKeyRecord; rawKey: string }> {
  const { admin, mode } = await getDbContext();
  const now = Date.now();
  const cleanName = String(input.name || "").trim().slice(0, 100);
  if (!cleanName) {
    throw new Error("API Key Name is required.");
  }

  const { rawKey, keyPrefix, keyHash } = generateAstraRawKey();
  const expiresAt = resolveExpirationTimestamp(input.expiresAt, input.expirationPreset, now);
  const permissions = normalizePermissions({
    allowAllModels: input.allowAllModels,
    allowedModels: input.allowedModels,
    allowedEndpoints: input.allowedEndpoints,
  });
  const rateLimit = normalizeRateLimits({
    requestsPerMinute: input.requestsPerMinute,
    requestsPerDay: input.requestsPerDay,
    monthlyRequestLimit: input.monthlyRequestLimit,
  });

  const record: StoredApiKey = {
    id: `ak_${crypto.randomBytes(10).toString("hex")}`,
    user_id: userId,
    name: cleanName,
    project_id: input.projectId ? String(input.projectId).trim().slice(0, 128) : null,
    project_name: input.projectName ? String(input.projectName).trim().slice(0, 120) : null,
    key_prefix: keyPrefix,
    key_hash: keyHash,
    permissions,
    rate_limit: rateLimit,
    created_at: now,
    last_used_at: null,
    expires_at: expiresAt,
    revoked_at: null,
    status: computeEffectiveStatus(
      {
        id: "",
        user_id: userId,
        name: cleanName,
        project_id: null,
        project_name: null,
        key_prefix: keyPrefix,
        key_hash: keyHash,
        permissions,
        rate_limit: rateLimit,
        created_at: now,
        last_used_at: null,
        expires_at: expiresAt,
        revoked_at: null,
        status: "active",
      },
      now
    ),
  };

  await dbUpsertKey(admin, mode, record);

  return {
    keyRecord: toPublicKeyRecord(record, []),
    rawKey,
  };
}

export async function listApiKeysForUser(userId: string): Promise<{
  keys: PublicApiKeyRecord[];
  overview: {
    totalKeys: number;
    activeKeys: number;
    totalRequests: number;
    requestsThisMonth: number;
  };
}> {
  const { admin, mode } = await getDbContext();
  const now = Date.now();
  const monthStart = getMonthStartMs(now);

  const [rawKeys, userUsage] = await Promise.all([
    dbListKeysForUser(admin, mode, userId),
    dbListUsageForUser(admin, mode, userId),
  ]);

  const userKeys: StoredApiKey[] = [];
  for (const k of rawKeys) {
    const effective = computeEffectiveStatus(k, now);
    if (k.status !== effective) {
      k.status = effective;
      await dbUpsertKey(admin, mode, k);
    }
    userKeys.push(k);
  }

  const publicKeys = userKeys.map((k) => toPublicKeyRecord(k, userUsage));
  const totalRequests = userUsage.reduce((sum, u) => sum + (u.request_count || 1), 0);
  const requestsThisMonth = userUsage
    .filter((u) => u.created_at >= monthStart)
    .reduce((sum, u) => sum + (u.request_count || 1), 0);

  return {
    keys: publicKeys,
    overview: {
      totalKeys: publicKeys.length,
      activeKeys: publicKeys.filter((k) => k.status === "active").length,
      totalRequests,
      requestsThisMonth,
    },
  };
}

export async function updateApiKey(
  userId: string,
  keyId: string,
  patch: UpdateApiKeyInput,
  _dbAdmin?: any
): Promise<PublicApiKeyRecord> {
  const { admin, mode } = await getDbContext();
  const record = await dbGetKeyById(admin, mode, keyId);
  if (!record) {
    const err: any = new Error("API key not found.");
    err.statusCode = 404;
    throw err;
  }
  if (record.user_id !== userId) {
    const err: any = new Error("Forbidden: You do not own this API key.");
    err.statusCode = 403;
    throw err;
  }

  if (typeof patch.name === "string") {
    const cleanName = patch.name.trim().slice(0, 100);
    if (!cleanName) {
      const err: any = new Error("API key name cannot be empty.");
      err.statusCode = 400;
      throw err;
    }
    record.name = cleanName;
  }

  if (patch.projectId !== undefined) {
    record.project_id = patch.projectId ? String(patch.projectId).trim().slice(0, 128) : null;
  }
  if (patch.projectName !== undefined) {
    record.project_name = patch.projectName ? String(patch.projectName).trim().slice(0, 120) : null;
  }

  if (
    patch.allowAllModels !== undefined ||
    patch.allowedModels !== undefined ||
    patch.allowedEndpoints !== undefined
  ) {
    record.permissions = normalizePermissions({
      allowAllModels:
        patch.allowAllModels !== undefined
          ? patch.allowAllModels
          : record.permissions.allowAllModels,
      allowedModels:
        patch.allowedModels !== undefined
          ? patch.allowedModels
          : record.permissions.allowedModels,
      allowedEndpoints:
        patch.allowedEndpoints !== undefined
          ? patch.allowedEndpoints
          : record.permissions.allowedEndpoints,
    });
  }

  if (
    patch.requestsPerMinute !== undefined ||
    patch.requestsPerDay !== undefined ||
    patch.monthlyRequestLimit !== undefined
  ) {
    record.rate_limit = normalizeRateLimits({
      requestsPerMinute: patch.requestsPerMinute ?? record.rate_limit.requestsPerMinute,
      requestsPerDay: patch.requestsPerDay ?? record.rate_limit.requestsPerDay,
      monthlyRequestLimit:
        patch.monthlyRequestLimit !== undefined
          ? patch.monthlyRequestLimit
          : record.rate_limit.monthlyRequestLimit,
    });
  }

  if (patch.expiresAt !== undefined) {
    record.expires_at =
      typeof patch.expiresAt === "number" && Number.isFinite(patch.expiresAt) && patch.expiresAt > 0
        ? patch.expiresAt
        : null;
  }

  record.status = computeEffectiveStatus(record);
  await dbUpsertKey(admin, mode, record);
  const keyUsage = await dbListUsageForUser(admin, mode, userId, { keyId: record.id });
  return toPublicKeyRecord(record, keyUsage);
}

export async function regenerateApiKey(
  userId: string,
  keyId: string,
  _dbAdmin?: any
): Promise<{ keyRecord: PublicApiKeyRecord; rawKey: string }> {
  const { admin, mode } = await getDbContext();
  const record = await dbGetKeyById(admin, mode, keyId);
  if (!record) {
    const err: any = new Error("API key not found.");
    err.statusCode = 404;
    throw err;
  }
  if (record.user_id !== userId) {
    const err: any = new Error("Forbidden: You do not own this API key.");
    err.statusCode = 403;
    throw err;
  }

  const previousHash = record.key_hash;
  const { rawKey, keyPrefix, keyHash } = generateAstraRawKey();
  record.key_prefix = keyPrefix;
  record.key_hash = keyHash;
  record.revoked_at = null;
  if (record.expires_at !== null && Date.now() >= record.expires_at) {
    record.expires_at = null;
  }
  record.status = "active";

  await dbUpsertKey(admin, mode, record, previousHash);
  const keyUsage = await dbListUsageForUser(admin, mode, userId, { keyId: record.id });

  return {
    keyRecord: toPublicKeyRecord(record, keyUsage),
    rawKey,
  };
}

export async function revokeApiKey(
  userId: string,
  keyId: string,
  _dbAdmin?: any
): Promise<PublicApiKeyRecord> {
  const { admin, mode } = await getDbContext();
  const record = await dbGetKeyById(admin, mode, keyId);
  if (!record) {
    const err: any = new Error("API key not found.");
    err.statusCode = 404;
    throw err;
  }
  if (record.user_id !== userId) {
    const err: any = new Error("Forbidden: You do not own this API key.");
    err.statusCode = 403;
    throw err;
  }

  record.status = "revoked";
  record.revoked_at = Date.now();
  await dbUpsertKey(admin, mode, record);
  const keyUsage = await dbListUsageForUser(admin, mode, userId, { keyId: record.id });
  return toPublicKeyRecord(record, keyUsage);
}

export async function deleteApiKey(
  userId: string,
  keyId: string,
  _dbAdmin?: any
): Promise<{ deleted: true; id: string }> {
  const { admin, mode } = await getDbContext();
  const record = await dbGetKeyById(admin, mode, keyId);
  if (!record) {
    const err: any = new Error("API key not found.");
    err.statusCode = 404;
    throw err;
  }
  if (record.user_id !== userId) {
    const err: any = new Error("Forbidden: You do not own this API key.");
    err.statusCode = 403;
    throw err;
  }

  await dbDeleteKeyAndUsage(admin, mode, record);
  return { deleted: true, id: keyId };
}

// =========================================================================
// GATEWAY AUTHENTICATION & SERVERLESS RATE LIMITING
// =========================================================================

export interface ApiKeyAuthResult {
  authorized: true;
  keyRecord: StoredApiKey;
}

export interface ApiKeyAuthError {
  authorized: false;
  statusCode: 401 | 403 | 429 | 503;
  errorCode: string;
  message: string;
  retryAfterSec?: number;
  keyRecord?: StoredApiKey;
}

export function isApiKeyAuthError(
  result: ApiKeyAuthResult | ApiKeyAuthError
): result is ApiKeyAuthError {
  return result.authorized === false;
}

function isModelPermitted(key: StoredApiKey, requestedModel?: string | null): boolean {
  if (!requestedModel) return true;
  if (key.permissions.allowAllModels) return true;
  const norm = requestedModel.trim().toLowerCase();
  if (key.permissions.allowedModels.includes(norm)) return true;

  const spec = getAdiAstraModelByPublicId(norm);
  if (spec && key.permissions.allowedModels.includes(spec.publicId.toLowerCase())) {
    return true;
  }
  return false;
}

export async function verifyAndAuthorizeApiKey(params: {
  rawKey: string;
  requestedModel?: string | null;
  endpoint: string;
  skipRateLimit?: boolean;
}): Promise<ApiKeyAuthResult | ApiKeyAuthError> {
  const rawKey = (params.rawKey || "").trim();
  if (!rawKey || (!rawKey.startsWith("astra_") && !rawKey.startsWith("adi_live_"))) {
    return {
      authorized: false,
      statusCode: 401,
      errorCode: "invalid_api_key_format",
      message: "Missing or invalid Adi API key format. Expected Authorization: Bearer astra_live_...",
    };
  }

  let admin: SupabaseClient | null;
  let mode: StorageBackendMode;
  try {
    const ctx = await getDbContext();
    admin = ctx.admin;
    mode = ctx.mode;
  } catch (err: any) {
    return {
      authorized: false,
      statusCode: 503,
      errorCode: "database_unavailable",
      message: err?.message || "API key storage service is temporarily unavailable.",
    };
  }

  const keyHash = hashApiKey(rawKey);
  const keyRecord = await dbGetKeyByHash(admin, mode, keyHash);
  if (!keyRecord) {
    return {
      authorized: false,
      statusCode: 401,
      errorCode: "invalid_api_key",
      message: "Invalid Adi API key. The key does not exist or has been deleted.",
    };
  }

  const now = Date.now();
  const effectiveStatus = computeEffectiveStatus(keyRecord, now);
  if (effectiveStatus === "revoked") {
    return {
      authorized: false,
      statusCode: 401,
      errorCode: "api_key_revoked",
      message: "This Adi API key has been revoked and can no longer be used.",
      keyRecord,
    };
  }

  if (effectiveStatus === "expired") {
    if (keyRecord.status !== "expired") {
      keyRecord.status = "expired";
      await dbUpsertKey(admin, mode, keyRecord);
    }
    return {
      authorized: false,
      statusCode: 401,
      errorCode: "api_key_expired",
      message: "This Adi API key has expired. Regenerate or create a new API key in Adi API Keys.",
      keyRecord,
    };
  }

  if (
    keyRecord.permissions.allowedEndpoints.length > 0 &&
    !keyRecord.permissions.allowedEndpoints.includes(params.endpoint)
  ) {
    return {
      authorized: false,
      statusCode: 403,
      errorCode: "endpoint_not_permitted",
      message: `This API key is not permitted to access ${params.endpoint}.`,
      keyRecord,
    };
  }

  if (params.requestedModel && !isModelPermitted(keyRecord, params.requestedModel)) {
    return {
      authorized: false,
      statusCode: 403,
      errorCode: "model_not_permitted",
      message: `API key "${keyRecord.name}" does not have permission to access model "${params.requestedModel}".`,
      keyRecord,
    };
  }

  if (!params.skipRateLimit) {
    const rLimit = keyRecord.rate_limit || {
      requestsPerMinute: 60,
      requestsPerDay: 5000,
      monthlyRequestLimit: null,
    };

    const minuteSince = now - 60_000;
    const daySince = now - 86_400_000;
    const monthStart = getMonthStartMs(now);

    const [minuteCount, dayCount, monthCount] = await Promise.all([
      dbCountRateWindowRequests(admin, mode, keyRecord, minuteSince),
      dbCountRateWindowRequests(admin, mode, keyRecord, daySince),
      rLimit.monthlyRequestLimit !== null && rLimit.monthlyRequestLimit > 0
        ? dbCountRateWindowRequests(admin, mode, keyRecord, monthStart)
        : Promise.resolve(0),
    ]);

    if (minuteCount >= rLimit.requestsPerMinute) {
      return {
        authorized: false,
        statusCode: 429,
        errorCode: "rate_limit_rpm_exceeded",
        message: `Rate limit exceeded: maximum ${rLimit.requestsPerMinute} requests per minute for this API key.`,
        retryAfterSec: 60,
        keyRecord,
      };
    }

    if (dayCount >= rLimit.requestsPerDay) {
      return {
        authorized: false,
        statusCode: 429,
        errorCode: "rate_limit_rpd_exceeded",
        message: `Daily quota exceeded: maximum ${rLimit.requestsPerDay} requests per day for this API key.`,
        retryAfterSec: 3600,
        keyRecord,
      };
    }

    if (
      rLimit.monthlyRequestLimit !== null &&
      rLimit.monthlyRequestLimit > 0 &&
      monthCount >= rLimit.monthlyRequestLimit
    ) {
      return {
        authorized: false,
        statusCode: 429,
        errorCode: "monthly_limit_exceeded",
        message: `Monthly usage cap reached (${rLimit.monthlyRequestLimit} requests/month) for this API key.`,
        retryAfterSec: 3600,
        keyRecord,
      };
    }
  }

  keyRecord.last_used_at = now;
  await dbUpsertKey(admin, mode, keyRecord);

  return { authorized: true, keyRecord };
}

// =========================================================================
// PERSISTENT USAGE LOGGING & ANALYTICS
// =========================================================================

export async function recordApiUsage(
  params: {
    apiKeyId: string;
    userId: string;
    modelId: string;
    endpoint: string;
    mediaType: ApiMediaType;
    inputTokens?: number;
    outputTokens?: number;
    statusCode: number;
    success: boolean;
    latencyMs: number;
    errorCode?: string;
  },
  _dbAdmin?: any
): Promise<StoredApiUsage> {
  const { admin, mode } = await getDbContext();
  const entry: StoredApiUsage = {
    id: `au_${crypto.randomBytes(10).toString("hex")}`,
    api_key_id: params.apiKeyId,
    user_id: params.userId,
    model_id: params.modelId,
    endpoint: params.endpoint,
    media_type: params.mediaType,
    request_count: 1,
    input_tokens: Math.max(0, Math.round(params.inputTokens || 0)),
    output_tokens: Math.max(0, Math.round(params.outputTokens || 0)),
    status_code: params.statusCode,
    success: params.success,
    latency_ms: Math.max(0, Math.round(params.latencyMs || 0)),
    ...(params.errorCode ? { error_code: params.errorCode } : {}),
    created_at: Date.now(),
  };

  await dbInsertUsage(admin, mode, entry);
  return entry;
}

function getBucketInfo(ts: number, granularity: UsageGranularity): { key: string; label: string; start: number } {
  const d = new Date(ts);
  if (granularity === "monthly") {
    const start = new Date(d.getFullYear(), d.getMonth(), 1, 0, 0, 0, 0).getTime();
    const label = d.toLocaleDateString("en-US", { month: "short", year: "numeric" });
    return { key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`, label, start };
  }
  if (granularity === "weekly") {
    const day = d.getDay();
    const diff = d.getDate() - day + (day === 0 ? -6 : 1);
    const monday = new Date(d.getFullYear(), d.getMonth(), diff, 0, 0, 0, 0);
    const label = monday.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    return { key: monday.toISOString().slice(0, 10), label: `Wk ${label}`, start: monday.getTime() };
  }
  const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
  const label = dayStart.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return { key: dayStart.toISOString().slice(0, 10), label, start: dayStart.getTime() };
}

export async function getUsageAnalytics(
  userId: string,
  filters: {
    keyId?: string;
    startDate?: number;
    endDate?: number;
    granularity?: UsageGranularity;
  } = {}
) {
  const { admin, mode } = await getDbContext();
  const now = Date.now();
  const monthStart = getMonthStartMs(now);
  const granularity: UsageGranularity =
    filters.granularity === "weekly" || filters.granularity === "monthly" ? filters.granularity : "daily";

  const endDate =
    typeof filters.endDate === "number" && Number.isFinite(filters.endDate) ? filters.endDate : now;
  const defaultRangeMs =
    granularity === "monthly"
      ? 180 * 24 * 60 * 60 * 1000
      : granularity === "weekly"
      ? 84 * 24 * 60 * 60 * 1000
      : 30 * 24 * 60 * 60 * 1000;
  const startDate =
    typeof filters.startDate === "number" && Number.isFinite(filters.startDate)
      ? filters.startDate
      : endDate - defaultRangeMs;

  const minQueryDate = Math.min(startDate, monthStart);
  const maxQueryDate = Math.max(endDate, now);

  const [keysList, allUserUsage] = await Promise.all([
    dbListKeysForUser(admin, mode, userId),
    dbListUsageForUser(admin, mode, userId, {
      keyId: filters.keyId,
      minCreatedAt: minQueryDate,
      maxCreatedAt: maxQueryDate,
    }),
  ]);

  const userKeys = new Map(keysList.map((k) => [k.id, k]));

  const filtered = allUserUsage.filter((u) => {
    if (filters.keyId && u.api_key_id !== filters.keyId) return false;
    if (u.created_at < startDate || u.created_at > endDate) return false;
    return true;
  });

  const totalRequests = filtered.reduce((sum, u) => sum + (u.request_count || 1), 0);
  const successfulRequests = filtered.filter((u) => u.success).length;
  const failedRequests = filtered.filter((u) => !u.success).length;
  const inputTokens = filtered.reduce((sum, u) => sum + (u.input_tokens || 0), 0);
  const outputTokens = filtered.reduce((sum, u) => sum + (u.output_tokens || 0), 0);
  const totalTokens = inputTokens + outputTokens;
  const imageGenerations = filtered.filter((u) => u.media_type === "image").length;
  const audioRequests = filtered.filter(
    (u) => u.media_type === "audio" || u.media_type === "tts" || u.media_type === "stt"
  ).length;
  const avgLatencyMs =
    filtered.length > 0
      ? Math.round(filtered.reduce((sum, u) => sum + (u.latency_ms || 0), 0) / filtered.length)
      : 0;
  const requestsThisMonth = allUserUsage
    .filter((u) => (!filters.keyId || u.api_key_id === filters.keyId) && u.created_at >= monthStart)
    .reduce((sum, u) => sum + (u.request_count || 1), 0);

  const modelMap = new Map<
    string,
    {
      modelId: string;
      displayName: string;
      requests: number;
      successfulRequests: number;
      failedRequests: number;
      inputTokens: number;
      outputTokens: number;
      totalTokens: number;
      latencySum: number;
    }
  >();

  for (const u of filtered) {
    const spec =
      getAdiAstraModelByPublicId(u.model_id) ||
      ADI_ASTRA_MODELS.find((m) => m.publicId === u.model_id);
    const cur = modelMap.get(u.model_id) || {
      modelId: u.model_id,
      displayName: spec?.displayName || u.model_id,
      requests: 0,
      successfulRequests: 0,
      failedRequests: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      latencySum: 0,
    };
    cur.requests += u.request_count || 1;
    if (u.success) cur.successfulRequests += 1;
    else cur.failedRequests += 1;
    cur.inputTokens += u.input_tokens || 0;
    cur.outputTokens += u.output_tokens || 0;
    cur.totalTokens += (u.input_tokens || 0) + (u.output_tokens || 0);
    cur.latencySum += u.latency_ms || 0;
    modelMap.set(u.model_id, cur);
  }

  const modelBreakdown = Array.from(modelMap.values())
    .map((m) => ({
      modelId: m.modelId,
      displayName: m.displayName,
      requests: m.requests,
      successfulRequests: m.successfulRequests,
      failedRequests: m.failedRequests,
      successRate: m.requests > 0 ? Math.round((m.successfulRequests / m.requests) * 100) : 0,
      inputTokens: m.inputTokens,
      outputTokens: m.outputTokens,
      totalTokens: m.totalTokens,
      avgLatencyMs: m.requests > 0 ? Math.round(m.latencySum / m.requests) : 0,
    }))
    .sort((a, b) => b.requests - a.requests);

  const endpointMap = new Map<string, { endpoint: string; requests: number; failedRequests: number }>();
  for (const u of filtered) {
    const cur = endpointMap.get(u.endpoint) || {
      endpoint: u.endpoint,
      requests: 0,
      failedRequests: 0,
    };
    cur.requests += 1;
    if (!u.success) cur.failedRequests += 1;
    endpointMap.set(u.endpoint, cur);
  }

  const bucketMap = new Map<
    string,
    {
      bucketKey: string;
      bucketLabel: string;
      bucketStart: number;
      requests: number;
      successfulRequests: number;
      failedRequests: number;
      tokens: number;
      images: number;
      audio: number;
      latencySum: number;
    }
  >();

  const stepMs =
    granularity === "monthly"
      ? 28 * 24 * 60 * 60 * 1000
      : granularity === "weekly"
      ? 7 * 24 * 60 * 60 * 1000
      : 24 * 60 * 60 * 1000;
  for (let cursor = startDate; cursor <= endDate; cursor += stepMs) {
    const info = getBucketInfo(cursor, granularity);
    if (!bucketMap.has(info.key)) {
      bucketMap.set(info.key, {
        bucketKey: info.key,
        bucketLabel: info.label,
        bucketStart: info.start,
        requests: 0,
        successfulRequests: 0,
        failedRequests: 0,
        tokens: 0,
        images: 0,
        audio: 0,
        latencySum: 0,
      });
    }
  }
  const endInfo = getBucketInfo(endDate, granularity);
  if (!bucketMap.has(endInfo.key)) {
    bucketMap.set(endInfo.key, {
      bucketKey: endInfo.key,
      bucketLabel: endInfo.label,
      bucketStart: endInfo.start,
      requests: 0,
      successfulRequests: 0,
      failedRequests: 0,
      tokens: 0,
      images: 0,
      audio: 0,
      latencySum: 0,
    });
  }

  for (const u of filtered) {
    const info = getBucketInfo(u.created_at, granularity);
    const cur = bucketMap.get(info.key) || {
      bucketKey: info.key,
      bucketLabel: info.label,
      bucketStart: info.start,
      requests: 0,
      successfulRequests: 0,
      failedRequests: 0,
      tokens: 0,
      images: 0,
      audio: 0,
      latencySum: 0,
    };
    cur.requests += u.request_count || 1;
    if (u.success) cur.successfulRequests += 1;
    else cur.failedRequests += 1;
    cur.tokens += (u.input_tokens || 0) + (u.output_tokens || 0);
    if (u.media_type === "image") cur.images += 1;
    if (u.media_type === "audio" || u.media_type === "tts" || u.media_type === "stt") cur.audio += 1;
    cur.latencySum += u.latency_ms || 0;
    bucketMap.set(info.key, cur);
  }

  const timeSeries = Array.from(bucketMap.values())
    .sort((a, b) => a.bucketStart - b.bucketStart)
    .map((b) => ({
      bucketKey: b.bucketKey,
      bucketLabel: b.bucketLabel,
      bucketStart: b.bucketStart,
      requests: b.requests,
      successfulRequests: b.successfulRequests,
      failedRequests: b.failedRequests,
      tokens: b.tokens,
      images: b.images,
      audio: b.audio,
      avgLatencyMs: b.requests > 0 ? Math.round(b.latencySum / b.requests) : 0,
    }));

  const recentLogs = [...filtered]
    .sort((a, b) => b.created_at - a.created_at)
    .slice(0, 50)
    .map((u) => ({
      id: u.id,
      apiKeyId: u.api_key_id,
      apiKeyName: userKeys.get(u.api_key_id)?.name || "Deleted Key",
      modelId: u.model_id,
      endpoint: u.endpoint,
      mediaType: u.media_type,
      inputTokens: u.input_tokens,
      outputTokens: u.output_tokens,
      totalTokens: u.input_tokens + u.output_tokens,
      statusCode: u.status_code,
      success: u.success,
      latencyMs: u.latency_ms,
      errorCode: u.error_code || null,
      createdAt: u.created_at,
    }));

  return {
    filters: {
      keyId: filters.keyId || null,
      startDate,
      endDate,
      granularity,
    },
    summary: {
      totalRequests,
      successfulRequests,
      failedRequests,
      inputTokens,
      outputTokens,
      totalTokens,
      imageGenerations,
      audioRequests,
      avgLatencyMs,
      requestsThisMonth,
    },
    modelBreakdown,
    endpointBreakdown: Array.from(endpointMap.values()).sort((a, b) => b.requests - a.requests),
    timeSeries,
    recentLogs,
  };
}
