/**
 * Developer Custom Tools Engine (`meta.kind: "developer"`).
 *
 * Intentionally kept separate from `src/server/aute/customTools.ts` (`meta.kind: "aute"`):
 * - Tool & auth schema: defines `DeveloperCustomToolSpec` (`endpoint`, `GET|POST|PUT|PATCH|DELETE` with `isDestructive` on DELETE,
 *   explicit `authMethod: "none" | "bearer" | "api_key_header" | "basic"`, `encryptedAuthSecret` with AAD `custom_tool:${userId}:${name}`,
 *   and `sourceType: "plugin"`), whereas `aute/customTools.ts` uses `StoredCustomTool` (`endpointUrl`, AAD `${userId}:${id}`, `sourceType: "builtin"`).
 * - Storage: uses `adi_custom_tools` rows with `meta.kind: "developer"`, KV namespace `"dev_custom_tools"`, and array `.adi_dev_custom_tools.json`.
 */
import fs from "fs";
import path from "path";
import crypto from "crypto";
import type { AuteJsonSchema, AutePermissionScope, AuteToolDefinition } from "../../types/aute.js";
import { createBoundedCache } from "../core/boundedCache.js";
import { decryptSecret, encryptSecret } from "../plugins/pluginBackend.js";
import { assertSafePublicUrl, safeFetch } from "../security/ssrfGuard.js";
import {
  atomicWriteFileSync,
  detectPersistentBackendMode,
  getPersistentDataDir,
  getSupabaseAdminClient,
  kvGet,
  kvSet,
  withStoreMutex,
} from "../storage/persistentStore.js";

export type CustomToolAuthMethod = "none" | "bearer" | "api_key_header" | "basic";

export interface DeveloperCustomToolSpec {
  id: string;
  userId: string;
  name: string;
  displayName: string;
  description: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  endpoint: string;
  authMethod: CustomToolAuthMethod;
  authHeaderName?: string;
  encryptedAuthSecret?: string;
  hasAuthSecret: boolean;
  inputSchema: AuteJsonSchema;
  outputSchema?: AuteJsonSchema;
  requiredPermissions: AutePermissionScope[];
  requiresConfirmation: boolean;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

const LEGACY_SHARED_FILE = path.resolve(process.cwd(), ".adi_custom_tools.json");

function getDevCustomToolsFile(): string {
  return path.join(getPersistentDataDir(), ".adi_dev_custom_tools.json");
}

const devToolsByUser = createBoundedCache<string, DeveloperCustomToolSpec[]>({
  maxEntries: 100,
  ttlMs: 30 * 60 * 1000,
});
let localDevLoaded = false;

function loadLocalArray(): DeveloperCustomToolSpec[] {
  for (const p of [getDevCustomToolsFile(), LEGACY_SHARED_FILE]) {
    try {
      if (!fs.existsSync(p)) continue;
      const parsed = JSON.parse(fs.readFileSync(p, "utf8"));
      if (Array.isArray(parsed)) return parsed;
    } catch {}
  }
  return [];
}

function ensureDevLoaded(): void {
  if (localDevLoaded) return;
  localDevLoaded = true;
  for (const item of loadLocalArray()) {
    if (!item?.userId) continue;
    const list = devToolsByUser.get(item.userId) || [];
    if (!list.some((x) => x.id === item.id)) {
      list.push(item);
      devToolsByUser.set(item.userId, list);
    }
  }
}

async function persistDevTool(record: DeveloperCustomToolSpec): Promise<void> {
  const mode = await detectPersistentBackendMode();
  if (mode === "unconfigured") {
    throw new Error("Persistent storage is required in production for developer custom tools.");
  }
  const sb = getSupabaseAdminClient();
  if (sb && mode === "supabase_tables") {
    const { error } = await sb.from("adi_custom_tools").upsert(
      {
        id: record.id,
        user_id: record.userId,
        name: record.name,
        description: record.description,
        method: record.method,
        endpoint_url: record.endpoint,
        encrypted_headers: record.encryptedAuthSecret || null,
        input_schema: {
          schema: record.inputSchema,
          meta: {
            kind: "developer",
            displayName: record.displayName,
            authMethod: record.authMethod,
            authHeaderName: record.authHeaderName,
            outputSchema: record.outputSchema,
            requiredPermissions: record.requiredPermissions,
            requiresConfirmation: record.requiresConfirmation,
          },
        },
        enabled: record.enabled,
        created_at: record.createdAt,
        updated_at: record.updatedAt,
      },
      { onConflict: "id" }
    );
    if (!error) return;
  }
  if (sb && mode === "supabase_kv") {
    await withStoreMutex(`dev_ctools_kv:${record.userId}`, async () => {
      const existing = (await kvGet<DeveloperCustomToolSpec[]>("dev_custom_tools", record.userId)) || [];
      const next = existing.filter((x) => x.id !== record.id);
      next.unshift(record);
      await kvSet("dev_custom_tools", record.userId, next);
    });
    return;
  }
  await withStoreMutex("dev_ctools_local", async () => {
    const all = loadLocalArray().filter((x) => !(x.id === record.id && x.userId === record.userId));
    all.unshift(record);
    atomicWriteFileSync(getDevCustomToolsFile(), JSON.stringify(all, null, 2), 0o600);
  });
}

async function removeDevToolFromStore(userId: string, toolId: string): Promise<void> {
  const mode = await detectPersistentBackendMode();
  const sb = getSupabaseAdminClient();
  if (sb && mode === "supabase_tables") {
    await sb.from("adi_custom_tools").delete().eq("id", toolId).eq("user_id", userId);
    return;
  }
  if (sb && mode === "supabase_kv") {
    await withStoreMutex(`dev_ctools_kv:${userId}`, async () => {
      const existing = (await kvGet<DeveloperCustomToolSpec[]>("dev_custom_tools", userId)) || [];
      await kvSet(
        "dev_custom_tools",
        userId,
        existing.filter((x) => x.id !== toolId && x.name !== toolId)
      );
    });
    return;
  }
  await withStoreMutex("dev_ctools_local", async () => {
    const all = loadLocalArray().filter(
      (t) => !(t.userId === userId && (t.id === toolId || t.name === toolId))
    );
    atomicWriteFileSync(getDevCustomToolsFile(), JSON.stringify(all, null, 2), 0o600);
  });
}

export async function hydrateDeveloperTools(userId: string): Promise<DeveloperCustomToolSpec[]> {
  if (!userId || userId === "anonymous") return [];
  const mode = await detectPersistentBackendMode();
  const sb = getSupabaseAdminClient();
  if (sb && mode === "supabase_tables") {
    const { data, error } = await sb
      .from("adi_custom_tools")
      .select("*")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false });
    if (!error && Array.isArray(data)) {
      const specs = data
        .filter((r: any) => r.input_schema?.meta?.kind === "developer")
        .map((r: any): DeveloperCustomToolSpec => ({
          id: r.id,
          userId: r.user_id,
          name: r.name,
          displayName: r.input_schema?.meta?.displayName || r.name,
          description: r.description || "",
          method: (r.method || "POST") as any,
          endpoint: r.endpoint_url,
          authMethod: r.input_schema?.meta?.authMethod || "none",
          authHeaderName: r.input_schema?.meta?.authHeaderName,
          encryptedAuthSecret: r.encrypted_headers || undefined,
          hasAuthSecret: Boolean(r.encrypted_headers),
          inputSchema: r.input_schema?.schema || { type: "object", properties: {} },
          outputSchema: r.input_schema?.meta?.outputSchema,
          requiredPermissions: r.input_schema?.meta?.requiredPermissions || ["web:fetch"],
          requiresConfirmation: Boolean(r.input_schema?.meta?.requiresConfirmation ?? true),
          enabled: Boolean(r.enabled),
          createdAt: Number(r.created_at),
          updatedAt: Number(r.updated_at),
        }));
      devToolsByUser.set(userId, specs);
      return specs;
    }
  } else if (sb && mode === "supabase_kv") {
    const items = await kvGet<DeveloperCustomToolSpec[]>("dev_custom_tools", userId);
    if (Array.isArray(items)) {
      devToolsByUser.set(userId, items);
      return items;
    }
  }
  ensureDevLoaded();
  return devToolsByUser.get(userId) || [];
}

function sanitizeToolName(raw: string): string {
  const cleaned = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!cleaned || cleaned.length < 2) {
    throw new Error("Tool name must contain at least 2 alphanumeric characters.");
  }
  return cleaned.startsWith("custom_") ? cleaned : `custom_${cleaned}`;
}

export function listDeveloperTools(userId: string): DeveloperCustomToolSpec[] {
  if (!userId || userId === "anonymous") return [];
  ensureDevLoaded();
  return (devToolsByUser.get(userId) || []).map((t) => ({ ...t, encryptedAuthSecret: undefined }));
}

export async function listDeveloperToolsAsync(userId: string): Promise<DeveloperCustomToolSpec[]> {
  const list = await hydrateDeveloperTools(userId);
  return list.map((t) => ({ ...t, encryptedAuthSecret: undefined }));
}

export function getDeveloperTool(userId: string, idOrName: string): DeveloperCustomToolSpec | null {
  if (!userId || userId === "anonymous") return null;
  ensureDevLoaded();
  return (devToolsByUser.get(userId) || []).find((t) => t.id === idOrName || t.name === idOrName) || null;
}

export async function getDeveloperToolAsync(
  userId: string,
  idOrName: string
): Promise<DeveloperCustomToolSpec | null> {
  const list = await hydrateDeveloperTools(userId);
  return list.find((t) => t.id === idOrName || t.name === idOrName) || null;
}

export async function createOrUpdateDeveloperTool(
  userId: string,
  input: {
    id?: string;
    name: string;
    displayName?: string;
    description: string;
    method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    endpoint: string;
    authMethod?: CustomToolAuthMethod;
    authHeaderName?: string;
    authSecret?: string;
    inputSchema?: AuteJsonSchema;
    outputSchema?: AuteJsonSchema;
    requiredPermissions?: AutePermissionScope[];
    requiresConfirmation?: boolean;
    enabled?: boolean;
  }
): Promise<DeveloperCustomToolSpec> {
  if (!userId || userId === "anonymous") {
    throw new Error("Authenticated user required to register custom developer tools.");
  }

  await assertSafePublicUrl(input.endpoint);

  const name = sanitizeToolName(input.name);
  const description = String(input.description || "").trim();
  if (!description) throw new Error("Tool description is required.");

  const method = String(input.method || "POST").toUpperCase() as any;
  if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method)) {
    throw new Error("Unsupported HTTP method for custom tool.");
  }

  const authMethod: CustomToolAuthMethod = input.authMethod || "none";
  const userTools = await hydrateDeveloperTools(userId);
  const existingIdx = userTools.findIndex(
    (t) => t.userId === userId && ((input.id && t.id === input.id) || t.name === name)
  );
  const existing = existingIdx >= 0 ? userTools[existingIdx] : null;

  let encryptedAuthSecret = existing?.encryptedAuthSecret;
  if (input.authSecret && input.authSecret.trim()) {
    encryptedAuthSecret = encryptSecret(input.authSecret.trim(), `custom_tool:${userId}:${name}`);
  } else if (authMethod === "none") {
    encryptedAuthSecret = undefined;
  }

  const allowedPerms: AutePermissionScope[] = [
    "public:read",
    "web:fetch",
    "plugin:read",
    "plugin:write",
    "plugin:send",
  ];
  const reqPerms = Array.isArray(input.requiredPermissions)
    ? input.requiredPermissions.filter((p) => allowedPerms.includes(p))
    : ["web:fetch" as AutePermissionScope];

  const defaultSchema: AuteJsonSchema = {
    type: "object",
    properties: {
      payload: { type: "object", description: "Arguments passed to endpoint" },
    },
  };

  const now = Date.now();
  const record: DeveloperCustomToolSpec = {
    id: existing?.id || `ctool_${crypto.randomBytes(6).toString("hex")}`,
    userId,
    name,
    displayName: String(input.displayName || input.name).trim(),
    description,
    method,
    endpoint: String(input.endpoint).trim(),
    authMethod,
    authHeaderName: input.authHeaderName ? String(input.authHeaderName).trim() : undefined,
    encryptedAuthSecret,
    hasAuthSecret: Boolean(encryptedAuthSecret),
    inputSchema: input.inputSchema && input.inputSchema.type === "object" ? input.inputSchema : defaultSchema,
    outputSchema: input.outputSchema,
    requiredPermissions: reqPerms.length > 0 ? reqPerms : ["web:fetch"],
    requiresConfirmation: Boolean(input.requiresConfirmation ?? method !== "GET"),
    enabled: input.enabled !== false,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };

  const next = userTools.filter((t) => t.id !== record.id);
  next.unshift(record);
  devToolsByUser.set(userId, next);
  await persistDevTool(record);
  return { ...record, encryptedAuthSecret: undefined };
}

export async function deleteDeveloperToolAsync(userId: string, toolId: string): Promise<boolean> {
  const existing = await hydrateDeveloperTools(userId);
  const target = existing.find((t) => t.id === toolId || t.name === toolId);
  if (!target) return false;
  devToolsByUser.set(
    userId,
    existing.filter((t) => t.id !== target.id)
  );
  await removeDevToolFromStore(userId, target.id);
  return true;
}

export function deleteDeveloperTool(userId: string, toolId: string): boolean {
  ensureDevLoaded();
  const existing = devToolsByUser.get(userId) || [];
  const target = existing.find((t) => t.id === toolId || t.name === toolId);
  if (!target) return false;
  devToolsByUser.set(
    userId,
    existing.filter((t) => t.id !== target.id)
  );
  removeDevToolFromStore(userId, target.id).catch(() => {});
  return true;
}

export async function invokeDeveloperCustomTool(
  spec: DeveloperCustomToolSpec,
  args: Record<string, any>
): Promise<{ success: boolean; status?: number; data?: any; error?: string; untrustedExternal?: boolean }> {
  await assertSafePublicUrl(spec.endpoint);

  const headers: Record<string, string> = {
    Accept: "application/json, text/plain;q=0.9",
    "User-Agent": "AdiAI-CustomTool/2.0",
  };

  if (spec.authMethod !== "none" && spec.encryptedAuthSecret) {
    const secret = decryptSecret(spec.encryptedAuthSecret, `custom_tool:${spec.userId}:${spec.name}`);
    if (spec.authMethod === "bearer") {
      headers["Authorization"] = `Bearer ${secret}`;
    } else if (spec.authMethod === "api_key_header") {
      const hName = spec.authHeaderName || "X-API-Key";
      if (!/^[A-Za-z0-9-]+$/.test(hName)) {
        throw new Error("Invalid custom auth header name.");
      }
      headers[hName] = secret;
    } else if (spec.authMethod === "basic") {
      headers["Authorization"] = `Basic ${Buffer.from(secret).toString("base64")}`;
    }
  }

  let targetUrl = spec.endpoint;
  let body: string | undefined;

  if (spec.method === "GET" || spec.method === "DELETE") {
    const urlObj = new URL(spec.endpoint);
    for (const [k, v] of Object.entries(args || {})) {
      if (v !== undefined && v !== null) {
        urlObj.searchParams.set(k, typeof v === "object" ? JSON.stringify(v) : String(v));
      }
    }
    targetUrl = urlObj.toString();
  } else {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(args || {});
  }

  const resp = await safeFetch(targetUrl, {
    method: spec.method,
    headers,
    body,
    timeoutMs: 20000,
  });

  const ct = resp.headers.get("content-type") || "";
  const rawText = await resp.text();
  let parsed: any = rawText.slice(0, 20000);
  if (ct.includes("application/json")) {
    try {
      parsed = JSON.parse(rawText);
    } catch {}
  }

  if (!resp.ok) {
    return {
      success: false,
      status: resp.status,
      error: `Custom tool HTTP ${resp.status}: ${typeof parsed === "string" ? parsed.slice(0, 400) : JSON.stringify(parsed).slice(0, 400)}`,
      untrustedExternal: true,
    };
  }

  return {
    success: true,
    status: resp.status,
    data: parsed,
    untrustedExternal: true,
  };
}

export function buildAuteToolsForDeveloperUser(userId: string): AuteToolDefinition[] {
  if (!userId || userId === "anonymous") return [];
  ensureDevLoaded();
  const specs = (devToolsByUser.get(userId) || []).filter((t) => t.enabled);
  return specs.map((spec) => ({
    id: spec.id,
    name: spec.name,
    displayName: spec.displayName,
    description: spec.description,
    category: "custom",
    inputSchema: spec.inputSchema,
    outputSchema: spec.outputSchema,
    requiredPermissions: spec.requiredPermissions,
    authRequirement: "firebase_user",
    timeoutMs: 22000,
    retryPolicy: { maxRetries: 1, initialDelayMs: 400, backoffMultiplier: 2 },
    errorHandling: { strategy: spec.requiresConfirmation ? "ask_confirmation" : "fail_loudly" },
    isDestructive: spec.method === "DELETE",
    requiresConfirmation: spec.requiresConfirmation,
    isReadOnly: spec.method === "GET",
    sourceType: "plugin",
    sourceId: spec.id,
    keywords: [spec.name, spec.displayName, "custom tool", "developer"],
    handler: async (args, ctx) => {
      if (ctx.userId !== spec.userId) {
        return { success: false, error: "Forbidden: custom tool belongs to another user." };
      }
      const res = await invokeDeveloperCustomTool(spec, args);
      return {
        success: res.success,
        data: res.data,
        error: res.error,
        untrustedExternal: true,
      };
    },
  }));
}
