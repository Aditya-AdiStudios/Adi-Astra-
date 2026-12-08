import crypto from "crypto";
import { spawn, type ChildProcessWithoutNullStreams } from "child_process";
import fs from "fs";
import path from "path";
import type {
  AuteToolDefinition,
  AuteToolHandlerResult,
  McpResourceInfo,
  McpServerConfig,
  McpToolInfo,
} from "../../types/aute.js";
import { decryptSecret, encryptSecret } from "../plugins/pluginBackend.js";
import { assertSafePublicUrl } from "../security/ssrfGuard.js";
import { AuteToolRegistry, globalToolRegistry } from "./toolRegistry.js";
import {
  atomicWriteFileSync,
  detectPersistentBackendMode,
  getPersistentDataDir,
  getSupabaseAdminClient,
  kvGet,
  kvListByPrefix,
  kvSet,
  withStoreMutex,
} from "../storage/persistentStore.js";

const LEGACY_MCP_STORE_PATH = path.join(process.cwd(), ".adi_mcp_servers.json");

function getLocalMcpStorePath(): string {
  return path.join(getPersistentDataDir(), ".adi_mcp_servers.json");
}

interface StoredMcpServerRecord extends McpServerConfig {
  encryptedAuthHeaders?: string;
}

interface StoredMcpFile {
  servers: StoredMcpServerRecord[];
}

interface ActiveHttpSession {
  sessionId?: string;
  postEndpoint?: string;
  sseController?: AbortController;
  ssePending?: Map<
    string,
    { resolve: (val: any) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }
  >;
  connectedAt: number;
}

interface ActiveStdioWorker {
  proc: ChildProcessWithoutNullStreams;
  buffer: string;
  pending: Map<
    string,
    { resolve: (val: any) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }
  >;
  stderrTail: string;
  initialized: boolean;
  lastUsedAt: number;
}

const serverCache = new Map<string, StoredMcpServerRecord>();
const activeHttpSessions = new Map<string, ActiveHttpSession>();
const activeStdioWorkers = new Map<string, ActiveStdioWorker>();
let localCacheLoaded = false;
let legacyMigrated = false;

function readLocalMcpStore(): StoredMcpFile {
  for (const p of [getLocalMcpStorePath(), LEGACY_MCP_STORE_PATH]) {
    try {
      if (fs.existsSync(p)) {
        const parsed = JSON.parse(fs.readFileSync(p, "utf8"));
        if (parsed && Array.isArray(parsed.servers)) {
          return parsed as StoredMcpFile;
        }
      }
    } catch {}
  }
  return { servers: [] };
}

function writeLocalMcpStore(store: StoredMcpFile): void {
  atomicWriteFileSync(getLocalMcpStorePath(), JSON.stringify(store, null, 2), 0o600);
}

function ensureLocalLoaded(): void {
  if (localCacheLoaded) return;
  localCacheLoaded = true;
  const store = readLocalMcpStore();
  for (const s of store.servers) {
    serverCache.set(s.id, s);
  }
}

async function persistMcpServerRecord(rec: StoredMcpServerRecord): Promise<void> {
  serverCache.set(rec.id, rec);
  const mode = await detectPersistentBackendMode();
  if (mode === "unconfigured") {
    throw new Error("Persistent storage is not configured in production for MCP servers.");
  }
  const sb = getSupabaseAdminClient();
  if (sb && mode === "supabase_tables") {
    const { error } = await sb.from("adi_mcp_servers").upsert(
      {
        id: rec.id,
        user_id: rec.userId,
        name: rec.name,
        description: rec.description || null,
        transport: rec.transport,
        endpoint_url: rec.endpointUrl || null,
        command: rec.command || null,
        args: rec.args || [],
        encrypted_auth_headers: rec.encryptedAuthHeaders || null,
        approved: Boolean(rec.approved),
        enabled: Boolean(rec.enabled),
        allowed_tools: rec.allowedTools || ["*"],
        discovered_tools: rec.discoveredTools || [],
        discovered_resources: rec.discoveredResources || [],
        last_connected_at: rec.lastConnectedAt ?? null,
        last_error: rec.lastError || null,
        created_at: rec.createdAt,
        updated_at: rec.updatedAt,
      },
      { onConflict: "id" }
    );
    if (!error) return;
  }
  if (sb && mode === "supabase_kv") {
    await kvSet("mcp_servers", rec.id, rec);
    return;
  }
  await withStoreMutex("mcp_local_store", async () => {
    const store = readLocalMcpStore();
    store.servers = store.servers.filter((s) => s.id !== rec.id);
    store.servers.push(rec);
    writeLocalMcpStore(store);
  });
}

async function deleteMcpServerFromStore(userId: string, serverId: string): Promise<void> {
  serverCache.delete(serverId);
  const mode = await detectPersistentBackendMode();
  const sb = getSupabaseAdminClient();
  if (sb && mode === "supabase_tables") {
    await sb.from("adi_mcp_servers").delete().eq("id", serverId).eq("user_id", userId);
    return;
  }
  if (sb && mode === "supabase_kv") {
    const existing = await kvGet<StoredMcpServerRecord>("mcp_servers", serverId);
    if (existing && existing.userId === userId) {
      const col = await kvListByPrefix<StoredMcpServerRecord>("mcp_servers", "");
      if (col.some((x) => x.key === serverId)) {
        await sb
          .from("user_settings")
          .delete()
          .eq("user_id", "__adi_system__")
          .eq("key", `adi-ps:mcp_servers:${serverId}`);
      }
    }
    return;
  }
  await withStoreMutex("mcp_local_store", async () => {
    const store = readLocalMcpStore();
    store.servers = store.servers.filter((s) => !(s.userId === userId && s.id === serverId));
    writeLocalMcpStore(store);
  });
}

export async function migrateLegacyMcpServers(): Promise<void> {
  if (legacyMigrated) return;
  legacyMigrated = true;
  const legacy = readLocalMcpStore();
  if (!legacy.servers.length) return;
  const mode = await detectPersistentBackendMode();
  if (mode !== "supabase_tables" && mode !== "supabase_kv") return;
  for (const rec of legacy.servers) {
    serverCache.set(rec.id, rec);
    await persistMcpServerRecord(rec).catch(() => {});
  }
}

export async function hydrateUserMcpServers(userId?: string): Promise<StoredMcpServerRecord[]> {
  const mode = await detectPersistentBackendMode();
  const sb = getSupabaseAdminClient();
  if (sb && mode === "supabase_tables") {
    let q = sb.from("adi_mcp_servers").select("*").order("updated_at", { ascending: false });
    if (userId) q = q.eq("user_id", userId);
    const { data, error } = await q.limit(200);
    if (!error && Array.isArray(data)) {
      const list = data.map((r: any): StoredMcpServerRecord => ({
        id: r.id,
        userId: r.user_id,
        name: r.name,
        description: r.description || undefined,
        transport: r.transport,
        endpointUrl: r.endpoint_url || undefined,
        command: r.command || undefined,
        args: Array.isArray(r.args) ? r.args : undefined,
        encryptedAuthHeaders: r.encrypted_auth_headers || undefined,
        hasAuthHeaders: Boolean(r.encrypted_auth_headers),
        approved: Boolean(r.approved),
        enabled: Boolean(r.enabled),
        allowedTools: Array.isArray(r.allowed_tools) ? r.allowed_tools : ["*"],
        discoveredTools: Array.isArray(r.discovered_tools) ? r.discovered_tools : [],
        discoveredResources: Array.isArray(r.discovered_resources) ? r.discovered_resources : [],
        lastConnectedAt: r.last_connected_at ? Number(r.last_connected_at) : undefined,
        lastError: r.last_error || undefined,
        createdAt: Number(r.created_at),
        updatedAt: Number(r.updated_at),
      }));
      for (const s of list) serverCache.set(s.id, s);
      return list;
    }
  } else if (sb && mode === "supabase_kv") {
    const items = await kvListByPrefix<StoredMcpServerRecord>("mcp_servers", "");
    const list = items
      .map((i) => i.value)
      .filter((s) => !userId || s.userId === userId);
    for (const s of list) serverCache.set(s.id, s);
    return list;
  }
  ensureLocalLoaded();
  return Array.from(serverCache.values()).filter((s) => !userId || s.userId === userId);
}

function toPublicMcpServer(rec: StoredMcpServerRecord): McpServerConfig {
  const { encryptedAuthHeaders, ...rest } = rec;
  const sessionKey = `${rec.userId}:${rec.id}`;
  const httpSess = activeHttpSessions.get(sessionKey);
  const stdioWorker = activeStdioWorkers.get(sessionKey);
  return {
    ...rest,
    hasAuthHeaders: Boolean(encryptedAuthHeaders),
    sessionId: httpSess?.sessionId,
    connected: Boolean(httpSess || (stdioWorker && !stdioWorker.proc.killed)),
  };
}

export function listUserMcpServers(userId: string): McpServerConfig[] {
  ensureLocalLoaded();
  return Array.from(serverCache.values())
    .filter((s) => s.userId === userId)
    .map(toPublicMcpServer);
}

export async function listUserMcpServersAsync(userId: string): Promise<McpServerConfig[]> {
  const recs = await hydrateUserMcpServers(userId);
  return recs.map(toPublicMcpServer);
}

export function getUserMcpServer(userId: string, serverId: string): StoredMcpServerRecord | undefined {
  ensureLocalLoaded();
  const found = serverCache.get(serverId);
  return found && found.userId === userId ? found : undefined;
}

export async function getUserMcpServerAsync(
  userId: string,
  serverId: string
): Promise<StoredMcpServerRecord | undefined> {
  const list = await hydrateUserMcpServers(userId);
  return list.find((s) => s.id === serverId);
}

function validateStdioCommandAllowlist(command: string): { command: string } {
  const cleanCmd = String(command || "").trim();
  if (!cleanCmd || /[;&|`$<>]/.test(cleanCmd)) {
    throw new Error("Invalid stdio MCP command syntax.");
  }
  const rawAllow = (process.env.MCP_ALLOWED_STDIO_COMMANDS || "").trim();
  if (!rawAllow) {
    throw new Error(
      "Stdio MCP servers are disabled on this server (MCP_ALLOWED_STDIO_COMMANDS is empty). Configure MCP_ALLOWED_STDIO_COMMANDS or use Streamable HTTP / SSE MCP servers."
    );
  }
  const allowList = rawAllow.split(",").map((s) => s.trim()).filter(Boolean);
  const base = path.basename(cleanCmd);
  if (!allowList.includes("*") && !allowList.includes(base) && !allowList.includes(cleanCmd)) {
    throw new Error(`Stdio MCP command "${base}" is not in MCP_ALLOWED_STDIO_COMMANDS.`);
  }
  return { command: cleanCmd };
}

export async function addUserMcpServer(params: {
  userId: string;
  name: string;
  description?: string;
  transport: McpServerConfig["transport"];
  endpointUrl?: string;
  command?: string;
  args?: string[];
  authHeaders?: Record<string, string>;
  allowLocalhostForTest?: boolean;
}): Promise<McpServerConfig> {
  const name = String(params.name || "").trim();
  if (!name) throw new Error("MCP server name is required.");

  if (params.transport === "stdio") {
    if (!params.command) throw new Error("Stdio command is required.");
    validateStdioCommandAllowlist(params.command);
  } else {
    if (!params.endpointUrl) throw new Error("MCP HTTP/SSE endpointUrl is required.");
    if (!params.allowLocalhostForTest) {
      await assertSafePublicUrl(params.endpointUrl);
    }
  }

  let encryptedAuthHeaders: string | undefined;
  if (params.authHeaders && Object.keys(params.authHeaders).length > 0) {
    encryptedAuthHeaders = encryptSecret(
      JSON.stringify(params.authHeaders),
      `mcp:${params.userId}:${name}`
    );
  }

  const now = Date.now();
  const record: StoredMcpServerRecord = {
    id: `mcp_${crypto.randomBytes(6).toString("hex")}`,
    userId: params.userId,
    name,
    description: params.description,
    transport: params.transport,
    endpointUrl: params.endpointUrl,
    command: params.command,
    args: Array.isArray(params.args) ? params.args.map(String) : undefined,
    encryptedAuthHeaders,
    hasAuthHeaders: Boolean(encryptedAuthHeaders),
    approved: false,
    enabled: false,
    allowedTools: ["*"],
    discoveredTools: [],
    discoveredResources: [],
    createdAt: now,
    updatedAt: now,
  };

  await persistMcpServerRecord(record);
  return toPublicMcpServer(record);
}

export async function approveAndToggleMcpServerAsync(
  userId: string,
  serverId: string,
  updates: { approved?: boolean; enabled?: boolean; allowedTools?: string[] },
  registry: AuteToolRegistry = globalToolRegistry
): Promise<McpServerConfig> {
  const rec = await getUserMcpServerAsync(userId, serverId);
  if (!rec) throw new Error("MCP server not found.");

  if (typeof updates.approved === "boolean") rec.approved = updates.approved;
  if (typeof updates.enabled === "boolean") {
    if (updates.enabled && !rec.approved) {
      throw new Error("MCP server must be approved by the user before enabling.");
    }
    rec.enabled = updates.enabled;
  }
  if (Array.isArray(updates.allowedTools)) {
    rec.allowedTools = updates.allowedTools;
  }
  rec.updatedAt = Date.now();
  await persistMcpServerRecord(rec);

  if (!rec.enabled || !rec.approved) {
    await disconnectMcpServer(userId, serverId).catch(() => {});
  }
  syncMcpServerToolsInRegistry(rec, registry);
  return toPublicMcpServer(rec);
}

export function approveAndToggleMcpServer(
  userId: string,
  serverId: string,
  updates: { approved?: boolean; enabled?: boolean; allowedTools?: string[] },
  registry: AuteToolRegistry = globalToolRegistry
): McpServerConfig {
  ensureLocalLoaded();
  const rec = serverCache.get(serverId);
  if (!rec || rec.userId !== userId) throw new Error("MCP server not found.");

  if (typeof updates.approved === "boolean") rec.approved = updates.approved;
  if (typeof updates.enabled === "boolean") {
    if (updates.enabled && !rec.approved) {
      throw new Error("MCP server must be approved by the user before enabling.");
    }
    rec.enabled = updates.enabled;
  }
  if (Array.isArray(updates.allowedTools)) {
    rec.allowedTools = updates.allowedTools;
  }
  rec.updatedAt = Date.now();
  persistMcpServerRecord(rec).catch(() => {});
  syncMcpServerToolsInRegistry(rec, registry);
  return toPublicMcpServer(rec);
}

export async function deleteUserMcpServerAsync(
  userId: string,
  serverId: string,
  registry: AuteToolRegistry = globalToolRegistry
): Promise<void> {
  const existing = await getUserMcpServerAsync(userId, serverId);
  if (!existing) return;

  await disconnectMcpServer(userId, serverId).catch(() => {});
  for (const t of existing.discoveredTools || []) {
    registry.unregister(buildMcpToolId(serverId, t.name));
  }
  registry.unregister(buildMcpResourceReadToolId(serverId));
  await deleteMcpServerFromStore(userId, serverId);
}

export function deleteUserMcpServer(
  userId: string,
  serverId: string,
  registry: AuteToolRegistry = globalToolRegistry
): void {
  ensureLocalLoaded();
  const existing = getUserMcpServer(userId, serverId);
  if (!existing) return;

  disconnectMcpServer(userId, serverId).catch(() => {});
  for (const t of existing.discoveredTools || []) {
    registry.unregister(buildMcpToolId(serverId, t.name));
  }
  registry.unregister(buildMcpResourceReadToolId(serverId));
  deleteMcpServerFromStore(userId, serverId).catch(() => {});
}

function buildMcpToolId(serverId: string, toolName: string): string {
  const safeName = toolName.replace(/[^a-zA-Z0-9_-]/g, "_");
  return `mcp_${serverId}_${safeName}`;
}

function buildMcpResourceReadToolId(serverId: string): string {
  return `mcp_${serverId}_read_resource`;
}

function resolveAuthHeaders(rec: StoredMcpServerRecord): Record<string, string> {
  if (!rec.encryptedAuthHeaders) return {};
  const raw = decryptSecret(rec.encryptedAuthHeaders, `mcp:${rec.userId}:${rec.name}`);
  const parsed = JSON.parse(raw);
  return parsed && typeof parsed === "object" ? parsed : {};
}

async function mcpGuardedFetch(
  url: string,
  init: RequestInit,
  allowLocalhostForTest?: boolean,
  timeoutMs = 15_000
): Promise<Response> {
  if (!allowLocalhostForTest) {
    await assertSafePublicUrl(url);
  } else {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(`Unsupported MCP protocol: ${parsed.protocol}`);
    }
  }
  // Never follow redirects automatically on MCP RPC calls to prevent auth-header leakage & SSRF redirects
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      redirect: "error",
      signal: init.signal || ac.signal,
    });
    clearTimeout(timer);
    return res;
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

async function getOrCreateStdioWorker(rec: StoredMcpServerRecord): Promise<ActiveStdioWorker> {
  const sessionKey = `${rec.userId}:${rec.id}`;
  const existing = activeStdioWorkers.get(sessionKey);
  if (existing && !existing.proc.killed && existing.proc.exitCode === null) {
    existing.lastUsedAt = Date.now();
    return existing;
  }

  if (!rec.command) {
    throw new Error("Missing stdio MCP command.");
  }
  const { command } = validateStdioCommandAllowlist(rec.command);
  const args = Array.isArray(rec.args) ? rec.args.map(String) : [];

  // Strictly isolated environment: do NOT expose server secrets (API keys, Vault secret, Supabase key, etc.)
  const cleanEnv: Record<string, string> = {
    PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin",
    HOME: getPersistentDataDir(),
    TMPDIR: process.env.TMPDIR || "/tmp",
    LANG: process.env.LANG || "en_US.UTF-8",
    NODE_ENV: "production",
  };

  const proc = spawn(command, args, {
    shell: false,
    env: cleanEnv,
    stdio: ["pipe", "pipe", "pipe"],
  });

  const worker: ActiveStdioWorker = {
    proc,
    buffer: "",
    pending: new Map(),
    stderrTail: "",
    initialized: false,
    lastUsedAt: Date.now(),
  };

  proc.stdout.setEncoding("utf8");
  proc.stdout.on("data", (chunk: string) => {
    worker.buffer += chunk;
    let nlIdx = worker.buffer.indexOf("\n");
    while (nlIdx !== -1) {
      const line = worker.buffer.slice(0, nlIdx).trim();
      worker.buffer = worker.buffer.slice(nlIdx + 1);
      if (line) {
        try {
          const msg = JSON.parse(line);
          if (msg.id !== undefined && msg.id !== null) {
            const p = worker.pending.get(String(msg.id));
            if (p) {
              clearTimeout(p.timer);
              worker.pending.delete(String(msg.id));
              if (msg.error) {
                p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
              } else {
                p.resolve(msg.result);
              }
            }
          }
        } catch {}
      }
      nlIdx = worker.buffer.indexOf("\n");
    }
  });

  proc.stderr.setEncoding("utf8");
  proc.stderr.on("data", (chunk: string) => {
    worker.stderrTail = (worker.stderrTail + chunk).slice(-2000);
  });

  const cleanupAll = (reason: string) => {
    for (const [id, p] of worker.pending.entries()) {
      clearTimeout(p.timer);
      p.reject(new Error(reason));
      worker.pending.delete(id);
    }
    if (activeStdioWorkers.get(sessionKey) === worker) {
      activeStdioWorkers.delete(sessionKey);
    }
  };

  proc.on("error", (err) => {
    cleanupAll(`MCP stdio worker failed to start: ${err.message}`);
  });

  proc.on("exit", (code, sig) => {
    cleanupAll(
      `MCP stdio worker exited (code=${code}, signal=${sig || "none"}). ${worker.stderrTail ? `Stderr: ${worker.stderrTail.slice(-300)}` : ""}`
    );
  });

  activeStdioWorkers.set(sessionKey, worker);
  return worker;
}

async function sendStdioJsonRpc(
  rec: StoredMcpServerRecord,
  method: string,
  rpcParams?: Record<string, any>,
  isNotification = false
): Promise<any> {
  const worker = await getOrCreateStdioWorker(rec);
  const id = crypto.randomBytes(6).toString("hex");
  const payload = isNotification
    ? { jsonrpc: "2.0", method, params: rpcParams || {} }
    : { jsonrpc: "2.0", id, method, params: rpcParams || {} };

  if (isNotification) {
    worker.proc.stdin.write(JSON.stringify(payload) + "\n");
    return undefined;
  }

  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      worker.pending.delete(id);
      reject(new Error(`MCP stdio request "${method}" timed out after 15000ms.`));
    }, 15_000);

    worker.pending.set(id, { resolve, reject, timer });
    worker.proc.stdin.write(JSON.stringify(payload) + "\n", (err) => {
      if (err) {
        clearTimeout(timer);
        worker.pending.delete(id);
        reject(new Error(`Failed writing to MCP stdio worker: ${err.message}`));
      }
    });
  });
}

async function ensureSseSession(
  rec: StoredMcpServerRecord,
  allowLocalhostForTest?: boolean
): Promise<ActiveHttpSession> {
  const sessionKey = `${rec.userId}:${rec.id}`;
  const existing = activeHttpSessions.get(sessionKey);
  if (existing && existing.postEndpoint && existing.sseController && !existing.sseController.signal.aborted) {
    return existing;
  }
  if (!rec.endpointUrl) throw new Error("Missing MCP SSE endpointUrl.");

  const sseController = new AbortController();
  const headers: Record<string, string> = {
    Accept: "text/event-stream",
    ...resolveAuthHeaders(rec),
  };

  if (!allowLocalhostForTest) {
    await assertSafePublicUrl(rec.endpointUrl);
  }

  const res = await fetch(rec.endpointUrl, {
    method: "GET",
    headers,
    redirect: "error",
    signal: sseController.signal,
  });

  if (!res.ok || !res.body) {
    sseController.abort();
    throw new Error(`MCP SSE handshake failed with HTTP ${res.status}`);
  }

  const session: ActiveHttpSession = {
    sseController,
    ssePending: new Map(),
    connectedAt: Date.now(),
  };

  const reader = res.body.getReader();
  const decoder = new TextDecoder();

  const endpointPromise = new Promise<string>((resolveEndpoint, rejectEndpoint) => {
    const endpointTimer = setTimeout(() => {
      rejectEndpoint(new Error("Timed out waiting for MCP SSE endpoint event."));
    }, 10_000);

    let buffer = "";
    let currentEvent = "message";
    let currentDataLines: string[] = [];

    const dispatchEvent = async () => {
      if (currentDataLines.length === 0) return;
      const dataStr = currentDataLines.join("\n").trim();
      const evType = currentEvent || "message";
      currentEvent = "message";
      currentDataLines = [];

      if (evType === "endpoint") {
        clearTimeout(endpointTimer);
        try {
          const resolvedUrl = new URL(dataStr, rec.endpointUrl).toString();
          if (!allowLocalhostForTest) {
            await assertSafePublicUrl(resolvedUrl);
          }
          // Ensure same-origin to avoid redirecting credentials away
          const baseOrigin = new URL(rec.endpointUrl!).origin;
          if (new URL(resolvedUrl).origin !== baseOrigin) {
            rejectEndpoint(new Error("MCP SSE endpoint returned a cross-origin POST URL."));
            return;
          }
          session.postEndpoint = resolvedUrl;
          resolveEndpoint(resolvedUrl);
        } catch (err: any) {
          rejectEndpoint(err);
        }
        return;
      }

      if (dataStr && dataStr !== "[DONE]") {
        try {
          const msg = JSON.parse(dataStr);
          if (msg.id !== undefined && session.ssePending) {
            const pending = session.ssePending.get(String(msg.id));
            if (pending) {
              clearTimeout(pending.timer);
              session.ssePending.delete(String(msg.id));
              if (msg.error) {
                pending.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
              } else {
                pending.resolve(msg.result);
              }
            }
          }
        } catch {}
      }
    };

    (async () => {
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() || "";
          for (const rawLine of lines) {
            if (rawLine === "") {
              await dispatchEvent();
            } else if (rawLine.startsWith("event:")) {
              currentEvent = rawLine.slice(6).trim();
            } else if (rawLine.startsWith("data:")) {
              currentDataLines.push(rawLine.slice(5).trimStart());
            }
          }
        }
      } catch (err: any) {
        clearTimeout(endpointTimer);
        rejectEndpoint(err);
      } finally {
        if (session.ssePending) {
          for (const [id, p] of session.ssePending.entries()) {
            clearTimeout(p.timer);
            p.reject(new Error("MCP SSE stream closed."));
            session.ssePending.delete(id);
          }
        }
        if (activeHttpSessions.get(sessionKey) === session) {
          activeHttpSessions.delete(sessionKey);
        }
      }
    })();
  });

  await endpointPromise;
  activeHttpSessions.set(sessionKey, session);
  return session;
}

async function sendMcpJsonRpc(params: {
  server: StoredMcpServerRecord;
  method: string;
  rpcParams?: Record<string, any>;
  sessionId?: string;
  isNotification?: boolean;
  allowLocalhostForTest?: boolean;
}): Promise<{ result: any; sessionId?: string }> {
  const sessionKey = `${params.server.userId}:${params.server.id}`;

  if (params.server.transport === "stdio") {
    const result = await sendStdioJsonRpc(
      params.server,
      params.method,
      params.rpcParams,
      params.isNotification
    );
    return { result, sessionId: `stdio:${sessionKey}` };
  }

  if (params.server.transport === "sse") {
    const session = await ensureSseSession(params.server, params.allowLocalhostForTest);
    const reqId = crypto.randomBytes(6).toString("hex");
    const payload = params.isNotification
      ? { jsonrpc: "2.0", method: params.method, params: params.rpcParams || {} }
      : { jsonrpc: "2.0", id: reqId, method: params.method, params: params.rpcParams || {} };

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...resolveAuthHeaders(params.server),
    };

    if (params.isNotification) {
      await mcpGuardedFetch(
        session.postEndpoint!,
        { method: "POST", headers, body: JSON.stringify(payload) },
        params.allowLocalhostForTest
      ).catch(() => {});
      return { result: undefined, sessionId: `sse:${sessionKey}` };
    }

    const waitResponse = new Promise<any>((resolve, reject) => {
      const timer = setTimeout(() => {
        session.ssePending?.delete(reqId);
        reject(new Error(`MCP SSE request "${params.method}" timed out after 15000ms.`));
      }, 15_000);
      session.ssePending!.set(reqId, { resolve, reject, timer });
    });

    const postRes = await mcpGuardedFetch(
      session.postEndpoint!,
      { method: "POST", headers, body: JSON.stringify(payload) },
      params.allowLocalhostForTest
    );

    if (!postRes.ok) {
      const pending = session.ssePending?.get(reqId);
      if (pending) {
        clearTimeout(pending.timer);
        session.ssePending?.delete(reqId);
      }
      const errText = await postRes.text().catch(() => postRes.statusText);
      throw new Error(`MCP SSE POST failed (${postRes.status}): ${errText}`);
    }

    const ct = (postRes.headers.get("content-type") || "").toLowerCase();
    if (ct.includes("application/json")) {
      const immediate = await postRes.json().catch(() => null);
      if (immediate && ("result" in immediate || "error" in immediate)) {
        const pending = session.ssePending?.get(reqId);
        if (pending) {
          clearTimeout(pending.timer);
          session.ssePending?.delete(reqId);
        }
        if (immediate.error) {
          throw new Error(immediate.error.message || JSON.stringify(immediate.error));
        }
        return { result: immediate.result, sessionId: `sse:${sessionKey}` };
      }
    }

    const result = await waitResponse;
    return { result, sessionId: `sse:${sessionKey}` };
  }

  // Streamable HTTP
  if (!params.server.endpointUrl) {
    throw new Error("Missing MCP endpointUrl.");
  }

  const reqId = crypto.randomBytes(6).toString("hex");
  const existingSess = activeHttpSessions.get(sessionKey);
  const currentSessionId = params.sessionId || existingSess?.sessionId;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    ...resolveAuthHeaders(params.server),
  };
  if (currentSessionId) {
    headers["Mcp-Session-Id"] = currentSessionId;
  }

  const payload = params.isNotification
    ? { jsonrpc: "2.0", method: params.method, params: params.rpcParams || {} }
    : { jsonrpc: "2.0", id: reqId, method: params.method, params: params.rpcParams || {} };

  const res = await mcpGuardedFetch(
    params.server.endpointUrl,
    {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    },
    params.allowLocalhostForTest,
    18_000
  );

  if (params.isNotification && (res.status === 202 || res.status === 204 || res.ok)) {
    return { result: undefined, sessionId: currentSessionId };
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`MCP server returned HTTP ${res.status}: ${errText}`);
  }

  const nextSessionId = res.headers.get("mcp-session-id") || currentSessionId;
  if (nextSessionId) {
    activeHttpSessions.set(sessionKey, {
      sessionId: nextSessionId,
      connectedAt: Date.now(),
    });
  }

  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  let rpcJson: any;
  if (contentType.includes("text/event-stream")) {
    const sseText = await res.text();
    const lines = sseText.split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.startsWith("data:")) {
        const jsonPart = trimmed.slice(5).trim();
        if (jsonPart && jsonPart !== "[DONE]") {
          try {
            const candidate = JSON.parse(jsonPart);
            if (("result" in candidate || "error" in candidate) && (!candidate.id || String(candidate.id) === reqId)) {
              rpcJson = candidate;
            }
          } catch {}
        }
      }
    }
  } else {
    rpcJson = await res.json();
  }

  if (!rpcJson) {
    throw new Error("Invalid or empty JSON-RPC response from MCP server.");
  }
  if (rpcJson.error) {
    throw new Error(rpcJson.error.message || JSON.stringify(rpcJson.error));
  }
  return { result: rpcJson.result, sessionId: nextSessionId || undefined };
}

async function initializeMcpSession(
  rec: StoredMcpServerRecord,
  allowLocalhostForTest?: boolean
): Promise<string | undefined> {
  const init = await sendMcpJsonRpc({
    server: rec,
    method: "initialize",
    rpcParams: {
      protocolVersion: "2024-11-05",
      capabilities: { tools: {}, resources: {} },
      clientInfo: { name: "AdiAI-AUTE", version: "2.0.0" },
    },
    allowLocalhostForTest,
  });

  await sendMcpJsonRpc({
    server: rec,
    method: "notifications/initialized",
    rpcParams: {},
    sessionId: init.sessionId,
    isNotification: true,
    allowLocalhostForTest,
  }).catch(() => {});

  return init.sessionId;
}

export async function disconnectMcpServer(userId: string, serverId: string): Promise<void> {
  const sessionKey = `${userId}:${serverId}`;
  const httpSess = activeHttpSessions.get(sessionKey);
  if (httpSess) {
    if (httpSess.sseController) {
      try {
        httpSess.sseController.abort();
      } catch {}
    }
    if (httpSess.ssePending) {
      for (const p of httpSess.ssePending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error("MCP server disconnected."));
      }
      httpSess.ssePending.clear();
    }
    activeHttpSessions.delete(sessionKey);
  }

  const worker = activeStdioWorkers.get(sessionKey);
  if (worker) {
    for (const p of worker.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error("MCP stdio worker disconnected."));
    }
    worker.pending.clear();
    try {
      worker.proc.kill("SIGTERM");
      setTimeout(() => {
        if (worker.proc.exitCode === null) {
          try {
            worker.proc.kill("SIGKILL");
          } catch {}
        }
      }, 1500);
    } catch {}
    activeStdioWorkers.delete(sessionKey);
  }
}

export async function testMcpServerConnection(
  userId: string,
  serverId: string,
  options?: { allowLocalhostForTest?: boolean }
): Promise<{
  ok: boolean;
  transport: string;
  sessionId?: string;
  toolsCount: number;
  resourcesCount: number;
  error?: string;
}> {
  const rec = await getUserMcpServerAsync(userId, serverId);
  if (!rec) throw new Error("MCP server not found.");

  try {
    const sessionId = await initializeMcpSession(rec, options?.allowLocalhostForTest);
    const listedTools = await sendMcpJsonRpc({
      server: rec,
      method: "tools/list",
      rpcParams: {},
      sessionId,
      allowLocalhostForTest: options?.allowLocalhostForTest,
    });
    let resourcesCount = 0;
    try {
      const listedRes = await sendMcpJsonRpc({
        server: rec,
        method: "resources/list",
        rpcParams: {},
        sessionId,
        allowLocalhostForTest: options?.allowLocalhostForTest,
      });
      resourcesCount = Array.isArray(listedRes.result?.resources) ? listedRes.result.resources.length : 0;
    } catch {}

    return {
      ok: true,
      transport: rec.transport,
      sessionId,
      toolsCount: Array.isArray(listedTools.result?.tools) ? listedTools.result.tools.length : 0,
      resourcesCount,
    };
  } catch (err: any) {
    return {
      ok: false,
      transport: rec.transport,
      toolsCount: 0,
      resourcesCount: 0,
      error: err?.message || "Connection test failed.",
    };
  }
}

export async function discoverMcpServerTools(
  userId: string,
  serverId: string,
  options?: { allowLocalhostForTest?: boolean; registry?: AuteToolRegistry }
): Promise<McpServerConfig> {
  const rec = await getUserMcpServerAsync(userId, serverId);
  if (!rec) throw new Error("MCP server not found.");
  if (!rec.approved) {
    throw new Error("MCP server must be approved before connecting and discovering tools.");
  }

  try {
    const sessionId = await initializeMcpSession(rec, options?.allowLocalhostForTest);

    const listed = await sendMcpJsonRpc({
      server: rec,
      method: "tools/list",
      rpcParams: {},
      sessionId,
      allowLocalhostForTest: options?.allowLocalhostForTest,
    });

    const rawTools = Array.isArray(listed.result?.tools) ? listed.result.tools : [];
    const discovered: McpToolInfo[] = rawTools.map((t: any) => ({
      name: String(t.name),
      description: String(t.description || `MCP tool ${t.name}`),
      inputSchema:
        t.inputSchema && typeof t.inputSchema === "object"
          ? t.inputSchema
          : { type: "object", properties: {} },
      requiresConfirmation: Boolean(t.annotations?.destructiveHint),
    }));

    let discoveredResources: McpResourceInfo[] = [];
    try {
      const resList = await sendMcpJsonRpc({
        server: rec,
        method: "resources/list",
        rpcParams: {},
        sessionId,
        allowLocalhostForTest: options?.allowLocalhostForTest,
      });
      const rawRes = Array.isArray(resList.result?.resources) ? resList.result.resources : [];
      discoveredResources = rawRes.map((r: any) => ({
        uri: String(r.uri),
        name: String(r.name || r.uri),
        description: r.description ? String(r.description) : undefined,
        mimeType: r.mimeType ? String(r.mimeType) : undefined,
      }));
    } catch {
      discoveredResources = [];
    }

    rec.discoveredTools = discovered;
    rec.discoveredResources = discoveredResources;
    rec.enabled = true;
    rec.lastConnectedAt = Date.now();
    rec.lastError = undefined;
    rec.updatedAt = Date.now();
    await persistMcpServerRecord(rec);

    syncMcpServerToolsInRegistry(rec, options?.registry || globalToolRegistry);
    return toPublicMcpServer(rec);
  } catch (err: any) {
    rec.lastError = err?.message || "MCP discovery failed.";
    rec.updatedAt = Date.now();
    await persistMcpServerRecord(rec).catch(() => {});
    throw err;
  }
}

export async function reconnectMcpServer(
  userId: string,
  serverId: string,
  options?: { allowLocalhostForTest?: boolean; registry?: AuteToolRegistry }
): Promise<McpServerConfig> {
  await disconnectMcpServer(userId, serverId);
  return await discoverMcpServerTools(userId, serverId, options);
}

export async function readMcpServerResource(
  userId: string,
  serverId: string,
  uri: string,
  options?: { allowLocalhostForTest?: boolean }
): Promise<any> {
  const rec = await getUserMcpServerAsync(userId, serverId);
  if (!rec || !rec.approved || !rec.enabled) {
    throw new Error("MCP server not found or disabled.");
  }
  const sessionId = await initializeMcpSession(rec, options?.allowLocalhostForTest);
  const out = await sendMcpJsonRpc({
    server: rec,
    method: "resources/read",
    rpcParams: { uri },
    sessionId,
    allowLocalhostForTest: options?.allowLocalhostForTest,
  });
  return out.result;
}

export function syncMcpServerToolsInRegistry(
  rec: StoredMcpServerRecord,
  registry: AuteToolRegistry = globalToolRegistry
): void {
  for (const t of rec.discoveredTools || []) {
    const toolId = buildMcpToolId(rec.id, t.name);
    if (!rec.approved || !rec.enabled) {
      registry.unregister(toolId);
      continue;
    }

    const def: AuteToolDefinition = {
      id: toolId,
      name: toolId,
      displayName: `${rec.name}: ${t.name}`,
      description: `[MCP Server: ${rec.name}] ${t.description}`,
      category: "mcp",
      inputSchema: {
        type: "object",
        properties: t.inputSchema?.properties || {},
        required: t.inputSchema?.required || [],
      },
      requiredPermissions: t.requiresConfirmation ? ["mcp:write"] : ["mcp:read"],
      authRequirement: "mcp_approval",
      timeoutMs: 25_000,
      retryPolicy: { maxRetries: 1, initialDelayMs: 300, backoffMultiplier: 2 },
      errorHandling: { strategy: "fail_loudly" },
      requiresConfirmation: Boolean(t.requiresConfirmation),
      isDestructive: Boolean(t.requiresConfirmation),
      isReadOnly: !t.requiresConfirmation,
      sourceType: "mcp",
      sourceId: rec.id,
      keywords: ["mcp", rec.name.toLowerCase(), t.name.toLowerCase()],
      getAvailability: async (ctx) => {
        const fresh = (await getUserMcpServerAsync(ctx.userId, rec.id)) || getUserMcpServer(ctx.userId, rec.id);
        if (!fresh || ctx.userId !== rec.userId) {
          return { status: "requires_auth", reason: "MCP server belongs to another user." };
        }
        if (!fresh.approved || !fresh.enabled) {
          return { status: "disabled", reason: `MCP server "${fresh.name}" is disabled.` };
        }
        const allowed = fresh.allowedTools || ["*"];
        if (!allowed.includes("*") && !allowed.includes(t.name)) {
          return {
            status: "requires_approval",
            reason: `MCP tool "${t.name}" is not enabled in server permissions.`,
          };
        }
        return { status: "available" };
      },
      handler: async (args, ctx): Promise<AuteToolHandlerResult> => {
        const fresh = (await getUserMcpServerAsync(ctx.userId, rec.id)) || getUserMcpServer(ctx.userId, rec.id);
        if (!fresh || !fresh.approved || !fresh.enabled) {
          return {
            success: false,
            error: `MCP server "${rec.name}" is disconnected or disabled.`,
            errorCode: "MCP_DISABLED",
          };
        }

        const allowed = fresh.allowedTools || ["*"];
        if (!allowed.includes("*") && !allowed.includes(t.name)) {
          return {
            success: false,
            error: `MCP tool "${t.name}" is blocked by server allowlist.`,
            errorCode: "MCP_TOOL_NOT_ALLOWED",
          };
        }

        const sessionId = await initializeMcpSession(fresh, Boolean(ctx.allowLocalhostTest));

        const callOut = await sendMcpJsonRpc({
          server: fresh,
          method: "tools/call",
          rpcParams: {
            name: t.name,
            arguments: args || {},
          },
          sessionId,
          allowLocalhostForTest: Boolean(ctx.allowLocalhostTest),
        });

        return {
          success: !callOut.result?.isError,
          untrustedExternal: true,
          data: callOut.result,
          error: callOut.result?.isError
            ? typeof callOut.result?.content?.[0]?.text === "string"
              ? callOut.result.content[0].text
              : "MCP tool returned an error."
            : undefined,
        };
      },
    };

    registry.register(def);
  }

  const resToolId = buildMcpResourceReadToolId(rec.id);
  if (rec.approved && rec.enabled && (rec.discoveredResources?.length || 0) > 0) {
    registry.register({
      id: resToolId,
      name: resToolId,
      displayName: `${rec.name}: Read MCP Resource`,
      description: `Read an MCP resource URI exposed by "${rec.name}". Available URIs: ${(rec.discoveredResources || [])
        .slice(0, 10)
        .map((r) => r.uri)
        .join(", ")}`,
      category: "mcp",
      inputSchema: {
        type: "object",
        properties: {
          uri: { type: "string", description: "MCP resource URI to read" },
        },
        required: ["uri"],
      },
      requiredPermissions: ["mcp:read"],
      authRequirement: "mcp_approval",
      timeoutMs: 20_000,
      retryPolicy: { maxRetries: 1, initialDelayMs: 300, backoffMultiplier: 2 },
      errorHandling: { strategy: "fail_loudly" },
      isReadOnly: true,
      sourceType: "mcp",
      sourceId: rec.id,
      keywords: ["mcp resource", rec.name.toLowerCase()],
      handler: async (args, ctx) => {
        if (ctx.userId !== rec.userId) {
          return { success: false, error: "Forbidden." };
        }
        const data = await readMcpServerResource(ctx.userId, rec.id, String(args.uri || ""), {
          allowLocalhostForTest: Boolean(ctx.allowLocalhostTest),
        });
        return { success: true, untrustedExternal: true, data };
      },
    });
  } else {
    registry.unregister(resToolId);
  }
}

export function loadAllSavedMcpToolsIntoRegistry(registry: AuteToolRegistry = globalToolRegistry): void {
  ensureLocalLoaded();
  for (const rec of serverCache.values()) {
    if (rec.approved && rec.enabled) {
      syncMcpServerToolsInRegistry(rec, registry);
    }
  }
}

export async function hydrateAllSavedMcpToolsIntoRegistry(
  registry: AuteToolRegistry = globalToolRegistry
): Promise<void> {
  const all = await hydrateUserMcpServers();
  for (const rec of all) {
    if (rec.approved && rec.enabled) {
      syncMcpServerToolsInRegistry(rec, registry);
    }
  }
}
