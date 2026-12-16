/**
 * AUTE Custom Tools Engine (`meta.kind: "aute"`).
 *
 * Intentionally kept separate from `src/server/developer/customToolsEngine.ts` (`meta.kind: "developer"`):
 * - Tool & auth schema: defines `StoredCustomTool` (`endpointUrl`, `GET|POST|PUT|PATCH`, single `encryptedAuthValue` with
 *   AAD `${userId}:${id}`, `sourceType: "builtin"`), whereas `developer/customToolsEngine.ts` supports `DELETE`,
 *   `authMethod` (`none | bearer | api_key_header | basic`), AAD `custom_tool:${userId}:${name}`, and `sourceType: "plugin"`.
 * - Storage: uses `adi_custom_tools` rows with `meta.kind: "aute"`, KV namespace `"aute_custom_tools"`, and `{ tools: [...] }` in `.adi_aute_custom_tools.json`.
 */
import crypto from "crypto";
import fs from "fs";
import path from "path";
import type {
  AuteJsonSchema,
  AutePermissionScope,
  AuteToolDefinition,
  AuteToolHandlerResult,
} from "../../types/aute.js";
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

const LEGACY_SHARED_CUSTOM_TOOLS_FILE = path.join(process.cwd(), ".adi_custom_tools.json");

function getLocalAuteCustomToolsFile(): string {
  return path.join(getPersistentDataDir(), ".adi_aute_custom_tools.json");
}

export interface StoredCustomTool {
  id: string;
  userId: string;
  name: string;
  displayName: string;
  description: string;
  endpointUrl: string;
  method: "GET" | "POST" | "PUT" | "PATCH";
  inputSchema: AuteJsonSchema;
  outputSchema?: AuteJsonSchema;
  requiredPermissions: AutePermissionScope[];
  encryptedAuthValue?: string;
  authHeaderName?: string;
  requiresConfirmation: boolean;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export type PublicCustomTool = Omit<StoredCustomTool, "encryptedAuthValue"> & {
  hasAuthConfigured: boolean;
};

interface StoredCustomToolsFile {
  tools: StoredCustomTool[];
}

const toolsCacheByUser = new Map<string, StoredCustomTool[]>();
let localCacheLoaded = false;

function readLocalStore(): StoredCustomToolsFile {
  for (const candidate of [getLocalAuteCustomToolsFile(), LEGACY_SHARED_CUSTOM_TOOLS_FILE]) {
    try {
      if (fs.existsSync(candidate)) {
        const parsed = JSON.parse(fs.readFileSync(candidate, "utf8"));
        // Only treat object `{ tools: [...] }` as AUTE custom tool schema (developer engine uses array)
        if (parsed && !Array.isArray(parsed) && Array.isArray(parsed.tools)) {
          return parsed as StoredCustomToolsFile;
        }
      }
    } catch {}
  }
  return { tools: [] };
}

function writeLocalStore(store: StoredCustomToolsFile): void {
  atomicWriteFileSync(getLocalAuteCustomToolsFile(), JSON.stringify(store, null, 2), 0o600);
}

function ensureLocalLoaded(): StoredCustomTool[] {
  if (!localCacheLoaded) {
    localCacheLoaded = true;
    const local = readLocalStore().tools;
    for (const t of local) {
      const list = toolsCacheByUser.get(t.userId) || [];
      if (!list.some((x) => x.id === t.id)) {
        list.push(t);
        toolsCacheByUser.set(t.userId, list);
      }
    }
    return local;
  }
  const all: StoredCustomTool[] = [];
  for (const list of toolsCacheByUser.values()) all.push(...list);
  return all;
}

async function persistToolToStore(tool: StoredCustomTool): Promise<void> {
  const mode = await detectPersistentBackendMode();
  if (mode === "unconfigured") {
    throw new Error("Persistent storage is required in production for custom tools.");
  }
  const sb = getSupabaseAdminClient();
  if (sb && mode === "supabase_tables") {
    const { error } = await sb.from("adi_custom_tools").upsert(
      {
        id: tool.id,
        user_id: tool.userId,
        name: tool.name,
        description: tool.description,
        method: tool.method,
        endpoint_url: tool.endpointUrl,
        encrypted_headers: tool.encryptedAuthValue || null,
        input_schema: {
          schema: tool.inputSchema,
          meta: {
            kind: "aute",
            displayName: tool.displayName,
            outputSchema: tool.outputSchema,
            requiredPermissions: tool.requiredPermissions,
            authHeaderName: tool.authHeaderName,
            requiresConfirmation: tool.requiresConfirmation,
          },
        },
        enabled: tool.enabled,
        created_at: tool.createdAt,
        updated_at: tool.updatedAt,
      },
      { onConflict: "id" }
    );
    if (!error) return;
  }
  if (sb && mode === "supabase_kv") {
    await withStoreMutex(`aute_ctools_kv:${tool.userId}`, async () => {
      const existing = (await kvGet<StoredCustomTool[]>("aute_custom_tools", tool.userId)) || [];
      const next = existing.filter((x) => x.id !== tool.id);
      next.unshift(tool);
      await kvSet("aute_custom_tools", tool.userId, next);
    });
    return;
  }
  await withStoreMutex("aute_ctools_local", async () => {
    const store = readLocalStore();
    store.tools = store.tools.filter((x) => !(x.id === tool.id && x.userId === tool.userId));
    store.tools.unshift(tool);
    writeLocalStore(store);
  });
}

async function removeToolFromStore(userId: string, toolId: string): Promise<void> {
  const mode = await detectPersistentBackendMode();
  const sb = getSupabaseAdminClient();
  if (sb && mode === "supabase_tables") {
    await sb.from("adi_custom_tools").delete().eq("id", toolId).eq("user_id", userId);
    return;
  }
  if (sb && mode === "supabase_kv") {
    await withStoreMutex(`aute_ctools_kv:${userId}`, async () => {
      const existing = (await kvGet<StoredCustomTool[]>("aute_custom_tools", userId)) || [];
      await kvSet("aute_custom_tools", userId, existing.filter((x) => x.id !== toolId));
    });
    return;
  }
  await withStoreMutex("aute_ctools_local", async () => {
    const store = readLocalStore();
    store.tools = store.tools.filter((x) => !(x.id === toolId && x.userId === userId));
    writeLocalStore(store);
  });
}

export async function hydrateUserCustomTools(userId: string): Promise<StoredCustomTool[]> {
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
      const hydrated = data
        .filter((r: any) => (r.input_schema?.meta?.kind || "aute") === "aute")
        .map((r: any): StoredCustomTool => ({
          id: r.id,
          userId: r.user_id,
          name: r.name,
          displayName: r.input_schema?.meta?.displayName || r.name,
          description: r.description || "",
          endpointUrl: r.endpoint_url,
          method: r.method || "POST",
          inputSchema: r.input_schema?.schema || { type: "object", properties: {} },
          outputSchema: r.input_schema?.meta?.outputSchema,
          requiredPermissions: r.input_schema?.meta?.requiredPermissions || ["plugin:write"],
          encryptedAuthValue: r.encrypted_headers || undefined,
          authHeaderName: r.input_schema?.meta?.authHeaderName || "Authorization",
          requiresConfirmation: Boolean(r.input_schema?.meta?.requiresConfirmation ?? true),
          enabled: Boolean(r.enabled),
          createdAt: Number(r.created_at),
          updatedAt: Number(r.updated_at),
        }));
      toolsCacheByUser.set(userId, hydrated);
      return hydrated;
    }
  } else if (sb && mode === "supabase_kv") {
    const existing = await kvGet<StoredCustomTool[]>("aute_custom_tools", userId);
    if (Array.isArray(existing)) {
      toolsCacheByUser.set(userId, existing);
      return existing;
    }
  }
  ensureLocalLoaded();
  return toolsCacheByUser.get(userId) || [];
}

function toPublicTool(t: StoredCustomTool): PublicCustomTool {
  const { encryptedAuthValue, ...rest } = t;
  return {
    ...rest,
    hasAuthConfigured: Boolean(encryptedAuthValue),
  };
}

export function listUserCustomTools(userId: string): PublicCustomTool[] {
  ensureLocalLoaded();
  return (toolsCacheByUser.get(userId) || []).map(toPublicTool);
}

export async function listUserCustomToolsAsync(userId: string): Promise<PublicCustomTool[]> {
  const items = await hydrateUserCustomTools(userId);
  return items.map(toPublicTool);
}

export async function createOrUpdateCustomTool(params: {
  id?: string;
  userId: string;
  name: string;
  displayName?: string;
  description: string;
  endpointUrl: string;
  method?: "GET" | "POST" | "PUT" | "PATCH";
  inputSchema?: AuteJsonSchema;
  outputSchema?: AuteJsonSchema;
  requiredPermissions?: AutePermissionScope[];
  authValue?: string;
  authHeaderName?: string;
  requiresConfirmation?: boolean;
  enabled?: boolean;
}): Promise<PublicCustomTool> {
  const cleanName = String(params.name || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "_");
  if (!cleanName || cleanName.length < 3) {
    throw new Error("Custom tool name must be at least 3 alphanumeric/underscore characters.");
  }
  await assertSafePublicUrl(params.endpointUrl);

  const userTools = await hydrateUserCustomTools(params.userId);
  const now = Date.now();
  const id = params.id || `custom_${crypto.randomBytes(7).toString("hex")}`;
  const aad = `${params.userId}:${id}`;
  const existingIdx = userTools.findIndex((t) => t.id === id && t.userId === params.userId);
  const prev = existingIdx >= 0 ? userTools[existingIdx] : undefined;

  const encryptedAuthValue = params.authValue
    ? encryptSecret(params.authValue, aad)
    : prev?.encryptedAuthValue;

  const tool: StoredCustomTool = {
    id,
    userId: params.userId,
    name: `custom_${cleanName.replace(/^custom_/, "")}`,
    displayName: String(params.displayName || params.name).trim(),
    description: String(params.description || "User custom tool").trim(),
    endpointUrl: params.endpointUrl.trim(),
    method: params.method || "POST",
    inputSchema: params.inputSchema?.type === "object"
      ? params.inputSchema
      : { type: "object", properties: { payload: { type: "object", description: "Request payload" } } },
    outputSchema: params.outputSchema,
    requiredPermissions: Array.isArray(params.requiredPermissions) && params.requiredPermissions.length > 0
      ? params.requiredPermissions
      : ["plugin:write"],
    encryptedAuthValue,
    authHeaderName: params.authHeaderName || "Authorization",
    requiresConfirmation: params.requiresConfirmation !== undefined ? Boolean(params.requiresConfirmation) : true,
    enabled: params.enabled !== undefined ? Boolean(params.enabled) : true,
    createdAt: prev?.createdAt || now,
    updatedAt: now,
  };

  const next = userTools.filter((t) => t.id !== id);
  next.unshift(tool);
  toolsCacheByUser.set(params.userId, next);
  await persistToolToStore(tool);

  return toPublicTool(tool);
}

export async function deleteUserCustomToolAsync(userId: string, toolId: string): Promise<boolean> {
  const existing = await hydrateUserCustomTools(userId);
  const next = existing.filter((t) => t.id !== toolId);
  if (next.length === existing.length) return false;
  toolsCacheByUser.set(userId, next);
  await removeToolFromStore(userId, toolId);
  return true;
}

export function deleteUserCustomTool(userId: string, toolId: string): boolean {
  ensureLocalLoaded();
  const existing = toolsCacheByUser.get(userId) || [];
  const next = existing.filter((t) => t.id !== toolId);
  if (next.length === existing.length) return false;
  toolsCacheByUser.set(userId, next);
  removeToolFromStore(userId, toolId).catch(() => {});
  return true;
}

export function toAuteDefinition(t: StoredCustomTool): AuteToolDefinition {
  return {
    id: t.id,
    name: t.name,
    displayName: t.displayName,
    description: t.description,
    category: "custom",
    inputSchema: t.inputSchema,
    outputSchema: t.outputSchema,
    requiredPermissions: t.requiredPermissions,
    authRequirement: "firebase_user",
    timeoutMs: 20_000,
    retryPolicy: { maxRetries: 1, initialDelayMs: 300, backoffMultiplier: 2 },
    errorHandling: { strategy: t.requiresConfirmation ? "ask_confirmation" : "fail_loudly" },
    isDestructive: false,
    requiresConfirmation: t.requiresConfirmation,
    isReadOnly: t.method === "GET",
    sourceType: "builtin",
    sourceId: t.userId,
    keywords: [t.name, t.displayName.toLowerCase(), "custom tool"],
    getAvailability: (ctx) => {
      if (!ctx.isAuthenticated || ctx.userId !== t.userId) {
        return { status: "requires_auth", reason: "Custom tool belongs to another signed-in user." };
      }
      if (!t.enabled) return { status: "disabled", reason: "Custom tool is disabled." };
      return { status: "available" };
    },
    handler: async (args, ctx): Promise<AuteToolHandlerResult> => {
      if (ctx.userId !== t.userId) {
        return { success: false, error: "Access denied for this custom tool." };
      }
      await assertSafePublicUrl(t.endpointUrl);
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (t.encryptedAuthValue) {
        const secret = decryptSecret(t.encryptedAuthValue, `${t.userId}:${t.id}`);
        headers[t.authHeaderName || "Authorization"] = secret.includes(" ") ? secret : `Bearer ${secret}`;
      }

      let targetUrl = t.endpointUrl;
      const init: RequestInit & { timeoutMs?: number } = {
        method: t.method,
        headers,
        timeoutMs: 18_000,
      };
      if (t.method === "GET") {
        const u = new URL(targetUrl);
        for (const [k, v] of Object.entries(args || {})) {
          u.searchParams.set(k, typeof v === "string" ? v : JSON.stringify(v));
        }
        targetUrl = u.toString();
      } else {
        init.body = JSON.stringify(args || {});
      }

      const res = await safeFetch(targetUrl, init);
      const rawText = await res.text();
      if (!res.ok) {
        return { success: false, error: `Custom tool HTTP ${res.status}: ${rawText.slice(0, 500)}` };
      }
      try {
        return { success: true, untrustedExternal: true, data: JSON.parse(rawText) };
      } catch {
        return { success: true, untrustedExternal: true, data: { text: rawText.slice(0, 8000) } };
      }
    },
  };
}

export function resolveUserCustomTool(userId: string, idOrName: string): AuteToolDefinition | undefined {
  ensureLocalLoaded();
  const found = (toolsCacheByUser.get(userId) || []).find(
    (t) => t.enabled && (t.id === idOrName || t.name === idOrName)
  );
  return found ? toAuteDefinition(found) : undefined;
}

export function listUserCustomAuteTools(userId: string): AuteToolDefinition[] {
  if (!userId || userId === "anonymous") return [];
  ensureLocalLoaded();
  return (toolsCacheByUser.get(userId) || [])
    .filter((t) => t.enabled)
    .map(toAuteDefinition);
}
