import { apiFetch } from "../config/api";
import { parseSSEStream } from "../utils/sseParser";
import type {
  AmaiAgentRunTask,
  AmaiAgentSpec,
  AuteAuditEntry,
  AuteExecutionTraceEvent,
  AuteModelCapabilityProfile,
  BrowserRuntimeStatus,
  ComputerUseRuntimeStatus,
  McpServerConfig,
  PublicAuteToolDescriptor,
  UserPermissionPolicy,
} from "../types/aute";

import { auth } from "./firebase";

const LOCAL_SESSION_STORAGE_KEY = "adi_api_keys_local_session";
let pendingSessionTokenPromise: Promise<string> | null = null;

async function ensureSessionToken(): Promise<string> {
  try {
    if (auth.currentUser) {
      const fbTok = await auth.currentUser.getIdToken();
      if (fbTok) return fbTok;
    }
  } catch {}
  try {
    const fbStored = localStorage.getItem("firebaseToken") || localStorage.getItem("firebase_token");
    if (fbStored) return fbStored;
    const cachedSess = localStorage.getItem(LOCAL_SESSION_STORAGE_KEY);
    if (cachedSess) return cachedSess;
  } catch {}

  if (!pendingSessionTokenPromise) {
    pendingSessionTokenPromise = (async () => {
      try {
        const sRes = await apiFetch("/api/v1/keys/session", { method: "POST" });
        if (sRes.ok) {
          const sData = await sRes.json();
          const tok = sData?.token || sData?.sessionToken || "";
          if (tok) {
            try {
              localStorage.setItem(LOCAL_SESSION_STORAGE_KEY, tok);
            } catch {}
            return tok;
          }
        }
      } catch {}
      return "";
    })().finally(() => {
      pendingSessionTokenPromise = null;
    });
  }
  return pendingSessionTokenPromise;
}

export async function resolveAuteAuthHeaders(extra?: Record<string, string>): Promise<Record<string, string>> {
  const headers: Record<string, string> = { ...(extra || {}) };
  const token = await ensureSessionToken();
  if (token) headers["Authorization"] = `Bearer ${token}`;
  return headers;
}

const AUTE_TOOLS_CACHE_TTL_MS = 60_000;
type AuteToolsResponse = {
  tools: PublicAuteToolDescriptor[];
  browserRuntime: BrowserRuntimeStatus;
  computerUseRuntime: ComputerUseRuntimeStatus;
  isAuthenticated: boolean;
};

let cachedAuteTools: { userKey: string; fetchedAt: number; data: AuteToolsResponse } | null = null;
let inFlightAuteTools: { userKey: string; promise: Promise<AuteToolsResponse> } | null = null;

export function invalidateAuteToolsCache(): void {
  cachedAuteTools = null;
  inFlightAuteTools = null;
}

export async function fetchAuteTools(forceRefresh = false): Promise<AuteToolsResponse> {
  const userKey = auth.currentUser?.uid || "guest";
  if (
    !forceRefresh &&
    cachedAuteTools &&
    cachedAuteTools.userKey === userKey &&
    Date.now() - cachedAuteTools.fetchedAt < AUTE_TOOLS_CACHE_TTL_MS
  ) {
    return cachedAuteTools.data;
  }

  if (!forceRefresh && inFlightAuteTools && inFlightAuteTools.userKey === userKey) {
    return inFlightAuteTools.promise;
  }

  const promise = (async (): Promise<AuteToolsResponse> => {
    const res = await apiFetch("/api/aute/tools", { headers: await resolveAuteAuthHeaders() });
    if (!res.ok) throw new Error(`Failed to fetch AUTE tools (${res.status})`);
    const data = (await res.json()) as AuteToolsResponse;
    cachedAuteTools = { userKey, fetchedAt: Date.now(), data };
    return data;
  })().finally(() => {
    if (inFlightAuteTools?.promise === promise) {
      inFlightAuteTools = null;
    }
  });

  inFlightAuteTools = { userKey, promise };
  return promise;
}

export async function fetchAuteCapabilities(): Promise<{
  models: AuteModelCapabilityProfile[];
  browserRuntime: BrowserRuntimeStatus;
  computerUseRuntime: ComputerUseRuntimeStatus;
}> {
  const res = await apiFetch("/api/aute/capabilities", { headers: await resolveAuteAuthHeaders() });
  if (!res.ok) throw new Error(`Failed to fetch model capabilities (${res.status})`);
  return await res.json();
}

export async function executeAuteTool(params: {
  toolName: string;
  args: Record<string, any>;
  confirmed?: boolean;
  confirmationToken?: string;
  signal?: AbortSignal;
}): Promise<any> {
  const res = await apiFetch("/api/aute/execute", {
    method: "POST",
    headers: await resolveAuteAuthHeaders({ "Content-Type": "application/json" }),
    signal: params.signal,
    body: JSON.stringify({
      toolName: params.toolName,
      args: params.args,
      confirmed: params.confirmed,
      confirmationToken: params.confirmationToken,
    }),
  });
  const json = await res.json();
  return { httpStatus: res.status, ...json };
}

export async function streamDeepResearch(params: {
  topic: string;
  depth?: "standard" | "deep";
  maxSourcesToRead?: number;
  signal?: AbortSignal;
  onTimelineEvent?: (event: AuteExecutionTraceEvent) => void;
}): Promise<{
  topic: string;
  subtopics: string[];
  sources: Array<{
    citationIndex: number;
    title: string;
    url: string;
    domain: string;
    publisherName: string;
    faviconUrl: string;
    snippet: string;
    publishedDate?: string;
    extractedInfo?: string;
    verified: boolean;
  }>;
  openedPagesCount: number;
  reportMarkdown: string;
  timeline: AuteExecutionTraceEvent[];
}> {
  const res = await apiFetch("/api/aute/research/stream", {
    method: "POST",
    headers: await resolveAuteAuthHeaders({ "Content-Type": "application/json" }),
    signal: params.signal,
    body: JSON.stringify({
      topic: params.topic,
      depth: params.depth || "deep",
      maxSourcesToRead: params.maxSourcesToRead,
    }),
  });

  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`Deep Research failed (${res.status}): ${errText}`);
  }

  let donePayload: any = null;
  let streamErr = "";

  for await (const frame of parseSSEStream(res.body, {
    signal: params.signal,
    inactivityTimeoutMs: 45_000,
  })) {
    if (frame.isDone) break;
    try {
      const parsed = JSON.parse(frame.data);
      if (parsed.type === "timeline" && parsed.data) {
        params.onTimelineEvent?.(parsed.data);
      } else if (parsed.type === "done" && parsed.data) {
        donePayload = parsed.data;
      } else if (parsed.type === "error" && parsed.data?.error) {
        streamErr = parsed.data.error;
      }
    } catch {}
  }

  if (streamErr && !donePayload) {
    throw new Error(streamErr);
  }
  if (!donePayload) {
    throw new Error("Deep Research completed without a final report payload.");
  }
  return donePayload;
}

// MCP Management API
export async function listMcpServers(): Promise<McpServerConfig[]> {
  const res = await apiFetch("/api/aute/mcp/servers", { headers: await resolveAuteAuthHeaders() });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || "Failed to list MCP servers");
  return json.servers || [];
}

export async function addMcpServer(data: {
  name: string;
  description?: string;
  transport: McpServerConfig["transport"];
  endpointUrl?: string;
  command?: string;
  args?: string[];
  authHeaders?: Record<string, string>;
}): Promise<McpServerConfig> {
  const res = await apiFetch("/api/aute/mcp/servers", {
    method: "POST",
    headers: await resolveAuteAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(data),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || "Failed to add MCP server");
  invalidateAuteToolsCache();
  return json.server;
}

export async function approveMcpServer(
  serverId: string,
  updates: { approved?: boolean; enabled?: boolean; allowedTools?: string[] }
): Promise<McpServerConfig> {
  const res = await apiFetch(`/api/aute/mcp/servers/${encodeURIComponent(serverId)}/approve`, {
    method: "POST",
    headers: await resolveAuteAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(updates),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || "Failed to update MCP approval");
  invalidateAuteToolsCache();
  return json.server;
}

export async function discoverMcpTools(serverId: string): Promise<McpServerConfig> {
  const res = await apiFetch(`/api/aute/mcp/servers/${encodeURIComponent(serverId)}/discover`, {
    method: "POST",
    headers: await resolveAuteAuthHeaders(),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || "Failed to discover MCP tools");
  invalidateAuteToolsCache();
  return json.server;
}

export async function deleteMcpServer(serverId: string): Promise<void> {
  const res = await apiFetch(`/api/aute/mcp/servers/${encodeURIComponent(serverId)}`, {
    method: "DELETE",
    headers: await resolveAuteAuthHeaders(),
  });
  if (!res.ok) {
    const json = await res.json().catch(() => ({}));
    throw new Error(json.error || "Failed to remove MCP server");
  }
  invalidateAuteToolsCache();
}

export async function fetchPermissionPolicy(): Promise<UserPermissionPolicy> {
  const res = await apiFetch("/api/aute/permissions", { headers: await resolveAuteAuthHeaders() });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || "Failed to load permission policy");
  return json.policy;
}

export async function savePermissionPolicy(
  patch: Partial<UserPermissionPolicy>
): Promise<UserPermissionPolicy> {
  const res = await apiFetch("/api/aute/permissions", {
    method: "POST",
    headers: await resolveAuteAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(patch),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || "Failed to save permission policy");
  invalidateAuteToolsCache();
  return json.policy;
}

export async function fetchAuteAuditLog(limit = 40): Promise<AuteAuditEntry[]> {
  const res = await apiFetch(`/api/aute/audit?limit=${limit}`, {
    headers: await resolveAuteAuthHeaders(),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || "Failed to load audit log");
  return json.entries || [];
}

// ============================================================================
// PART 2: AMAI MULTI-AGENT INTELLIGENCE
// ============================================================================

export interface AmaiPendingConfirmation {
  toolName: string;
  taskId: string;
  agentId: string;
  agentName: string;
  description: string;
  args: Record<string, any>;
}

export interface AmaiRunOutcome {
  runId: string;
  objective: string;
  selectedAgents: string[];
  tasks: AmaiAgentRunTask[];
  responseMarkdown: string;
  sources: Array<{
    title: string;
    url: string;
    snippet?: string;
    domain?: string;
    publisherName?: string;
    faviconUrl?: string;
    verified?: boolean;
  }>;
  artifacts: Array<{
    id?: string;
    filename: string;
    mimeType: string;
    content: string;
  }>;
  conflictsDetected: string[];
  verificationSummary?: string;
  pendingConfirmation?: AmaiPendingConfirmation;
  timeline: AuteExecutionTraceEvent[];
}

export async function fetchAmaiAgents(): Promise<AmaiAgentSpec[]> {
  const res = await apiFetch("/api/amai/agents", { headers: await resolveAuteAuthHeaders() });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || "Failed to load specialist agents");
  return json.agents || [];
}

export async function streamAmaiRun(params: {
  objective: string;
  attachments?: Array<{ fileId?: string; filename: string; mimeType: string; dataUrl?: string }>;
  temporaryChat?: boolean;
  confirmedTools?: string[];
  model?: string;
  signal?: AbortSignal;
  onTimelineEvent?: (event: AuteExecutionTraceEvent) => void;
  onPlan?: (tasks: AmaiAgentRunTask[]) => void;
  onDelta?: (textChunk: string) => void;
}): Promise<AmaiRunOutcome> {
  const res = await apiFetch("/api/amai/run/stream", {
    method: "POST",
    headers: await resolveAuteAuthHeaders({ "Content-Type": "application/json" }),
    signal: params.signal,
    body: JSON.stringify({
      prompt: params.objective,
      objective: params.objective,
      attachments: params.attachments,
      temporaryChat: params.temporaryChat,
      confirmedTools: params.confirmedTools,
      model: params.model,
    }),
  });

  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`Multi-agent run failed (${res.status}): ${errText}`);
  }

  let donePayload: AmaiRunOutcome | null = null;
  let streamErr = "";

  for await (const frame of parseSSEStream(res.body, {
    signal: params.signal,
    inactivityTimeoutMs: 45_000,
  })) {
    if (frame.isDone) break;
    const evType = frame.event || "";
    try {
      const parsed = JSON.parse(frame.data);
      if (evType === "timeline_card") {
        params.onTimelineEvent?.(parsed);
      } else if (evType === "done") {
        donePayload = parsed;
      } else if (evType === "error") {
        streamErr = parsed?.error || "Multi-agent execution failed.";
      } else if (parsed.type === "timeline" && parsed.data) {
        params.onTimelineEvent?.(parsed.data);
      } else if (parsed.type === "plan" && parsed.data?.tasks) {
        params.onPlan?.(parsed.data.tasks);
      } else if (parsed.type === "delta" && typeof parsed.data?.text === "string") {
        params.onDelta?.(parsed.data.text);
      } else if (parsed.type === "done" && parsed.data) {
        donePayload = parsed.data;
      } else if (parsed.type === "error" && parsed.data?.error) {
        streamErr = parsed.data.error;
      }
    } catch {}
  }

  if (streamErr && !donePayload) {
    throw new Error(streamErr);
  }
  if (!donePayload) {
    throw new Error("Multi-agent run ended without a final response payload.");
  }
  return donePayload;
}

// ============================================================================
// PART 2: FILE INTELLIGENCE & DATA ANALYST
// ============================================================================

export interface StoredUserFileRecord {
  id: string;
  userId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  createdAt: number;
  downloadUrl?: string;
}

export async function listUserFiles(): Promise<StoredUserFileRecord[]> {
  const res = await apiFetch("/api/files", { headers: await resolveAuteAuthHeaders() });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || "Failed to list files");
  return json.files || [];
}

export async function uploadUserFile(params: {
  filename: string;
  base64?: string;
  content?: string;
  mimeType?: string;
}): Promise<StoredUserFileRecord> {
  const res = await apiFetch("/api/files/upload", {
    method: "POST",
    headers: await resolveAuteAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(params),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || "Failed to upload file");
  return json.file;
}

export async function extractUserFile(fileId: string, offset?: number, limit?: number): Promise<any> {
  const res = await apiFetch(`/api/files/${encodeURIComponent(fileId)}/extract`, {
    method: "POST",
    headers: await resolveAuteAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ offset, limit }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || "Failed to extract file");
  return json;
}

export async function deleteUserFile(fileId: string): Promise<void> {
  const res = await apiFetch(`/api/files/${encodeURIComponent(fileId)}`, {
    method: "DELETE",
    headers: await resolveAuteAuthHeaders(),
  });
  if (!res.ok) {
    const json = await res.json().catch(() => ({}));
    throw new Error(json.error || "Failed to delete file");
  }
}

export async function fetchDataCapabilities(): Promise<{
  pythonRuntime: {
    binary: string;
    stdlibAvailable: boolean;
    stdlibModules: string[];
    thirdPartyPackages: Record<string, boolean>;
    sandboxMode: string;
  };
  tsStatsAvailable: boolean;
  chartFormats: string[];
}> {
  const res = await apiFetch("/api/data/capabilities", { headers: await resolveAuteAuthHeaders() });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || "Failed to fetch data capabilities");
  return json;
}

// ============================================================================
// PART 2: MEMORY INTELLIGENCE
// ============================================================================

export type MemoryCategory = "preference" | "context" | "long_term" | "project";

export interface MemoryRecord {
  id: string;
  userId: string;
  category: MemoryCategory;
  projectId?: string;
  key?: string;
  content: string;
  tags?: string[];
  createdAt: number;
  updatedAt: number;
  explicitlyApproved?: boolean;
}

export async function fetchMemorySettings(): Promise<{ memoryEnabled: boolean }> {
  const res = await apiFetch("/api/memories/settings", { headers: await resolveAuteAuthHeaders() });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || "Failed to fetch memory settings");
  return json;
}

export async function updateMemorySettings(memoryEnabled: boolean): Promise<{ memoryEnabled: boolean }> {
  const res = await apiFetch("/api/memories/settings", {
    method: "POST",
    headers: await resolveAuteAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ memoryEnabled }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || "Failed to update memory settings");
  return json;
}

export async function listMemories(params?: {
  category?: MemoryCategory;
  projectId?: string;
  query?: string;
  limit?: number;
}): Promise<{ memoryEnabled: boolean; memories: MemoryRecord[] }> {
  const qs = new URLSearchParams();
  if (params?.category) qs.set("category", params.category);
  if (params?.projectId) qs.set("projectId", params.projectId);
  if (params?.query) qs.set("query", params.query);
  if (params?.limit) qs.set("limit", String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  const res = await apiFetch(`/api/memories${suffix}`, { headers: await resolveAuteAuthHeaders() });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || "Failed to list memories");
  return json;
}

export async function saveMemoryRecord(data: {
  content: string;
  category?: MemoryCategory;
  projectId?: string;
  key?: string;
  tags?: string[];
  explicitlyApproved?: boolean;
  temporaryChat?: boolean;
}): Promise<{ ok: boolean; memory?: MemoryRecord; blockedReason?: string }> {
  const res = await apiFetch("/api/memories", {
    method: "POST",
    headers: await resolveAuteAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(data),
  });
  const json = await res.json();
  if (!res.ok && !json.blockedReason) throw new Error(json.error || "Failed to save memory");
  return json;
}

export async function deleteMemoryRecord(memoryId: string): Promise<void> {
  const res = await apiFetch(`/api/memories/${encodeURIComponent(memoryId)}`, {
    method: "DELETE",
    headers: await resolveAuteAuthHeaders(),
  });
  if (!res.ok) {
    const json = await res.json().catch(() => ({}));
    throw new Error(json.error || "Failed to delete memory");
  }
}

// ============================================================================
// PART 2: ADI AUTOMATION ENGINE
// ============================================================================

export interface AutomationWorkflowStep {
  id: string;
  toolName: string;
  args: Record<string, any>;
  isMutation?: boolean;
}

export interface AutomationRunLog {
  id: string;
  startedAt: number;
  completedAt?: number;
  trigger: "schedule" | "manual" | "webhook";
  status: "succeeded" | "failed" | "skipped_condition" | "awaiting_confirmation";
  stepResults: Array<{
    stepId: string;
    toolName: string;
    success: boolean;
    summary?: string;
    error?: string;
  }>;
  error?: string;
}

export interface AutomationWorkflow {
  id: string;
  userId: string;
  name: string;
  description?: string;
  triggerType: "one_time" | "interval" | "daily" | "webhook";
  intervalMs?: number;
  runAt?: number;
  dailyUtcHour?: number;
  webhookSecret?: string;
  condition?: {
    field: string;
    operator: "equals" | "contains" | "gt" | "lt" | "truthy";
    value?: any;
  };
  steps: AutomationWorkflowStep[];
  preAuthorizedMutations: boolean;
  status: "active" | "paused" | "completed";
  runCount: number;
  maxRuns?: number;
  nextRunAt?: number;
  lastRunAt?: number;
  runLogs: AutomationRunLog[];
  createdAt: number;
  updatedAt: number;
}

export async function listAutomations(): Promise<AutomationWorkflow[]> {
  const res = await apiFetch("/api/automations", { headers: await resolveAuteAuthHeaders() });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || "Failed to list automations");
  return json.workflows || [];
}

export async function createAutomation(data: {
  name: string;
  description?: string;
  triggerType: "one_time" | "interval" | "daily" | "webhook";
  intervalMs?: number;
  runAt?: number;
  dailyUtcHour?: number;
  condition?: AutomationWorkflow["condition"];
  steps: Array<{ toolName: string; args?: Record<string, any>; isMutation?: boolean }>;
  preAuthorizedMutations?: boolean;
  maxRuns?: number;
}): Promise<AutomationWorkflow> {
  const res = await apiFetch("/api/automations", {
    method: "POST",
    headers: await resolveAuteAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(data),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || "Failed to create automation");
  return json.workflow;
}

export async function pauseAutomation(workflowId: string): Promise<AutomationWorkflow> {
  const res = await apiFetch(`/api/automations/${encodeURIComponent(workflowId)}/pause`, {
    method: "POST",
    headers: await resolveAuteAuthHeaders(),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || "Failed to pause automation");
  return json.workflow;
}

export async function resumeAutomation(
  workflowId: string,
  preAuthorizedMutations?: boolean
): Promise<AutomationWorkflow> {
  const res = await apiFetch(`/api/automations/${encodeURIComponent(workflowId)}/resume`, {
    method: "POST",
    headers: await resolveAuteAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ preAuthorizedMutations }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || "Failed to resume automation");
  return json.workflow;
}

export async function runAutomationNow(workflowId: string, payload?: Record<string, any>): Promise<{
  success: boolean;
  requiresConfirmation?: boolean;
  runLog: AutomationRunLog;
}> {
  const res = await apiFetch(`/api/automations/${encodeURIComponent(workflowId)}/run`, {
    method: "POST",
    headers: await resolveAuteAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload || {}),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || "Failed to execute automation");
  return json;
}

export async function deleteAutomation(workflowId: string): Promise<void> {
  const res = await apiFetch(`/api/automations/${encodeURIComponent(workflowId)}`, {
    method: "DELETE",
    headers: await resolveAuteAuthHeaders(),
  });
  if (!res.ok) {
    const json = await res.json().catch(() => ({}));
    throw new Error(json.error || "Failed to delete automation");
  }
}

// ============================================================================
// PART 2: CUSTOM DEVELOPER TOOLS & MULTIMODAL CAPABILITIES
// ============================================================================

export interface CustomToolRecord {
  id: string;
  userId: string;
  name: string;
  displayName: string;
  description: string;
  method: "GET" | "POST" | "PUT" | "PATCH";
  endpointUrl: string;
  inputSchema: Record<string, any>;
  hasAuthToken?: boolean;
  timeoutMs: number;
  requiresConfirmation: boolean;
  createdAt: number;
  updatedAt: number;
}

export async function listCustomTools(): Promise<CustomToolRecord[]> {
  const res = await apiFetch("/api/custom-tools", { headers: await resolveAuteAuthHeaders() });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || "Failed to load custom tools");
  return json.tools || [];
}

export async function createCustomTool(data: {
  name: string;
  displayName?: string;
  description: string;
  method: "GET" | "POST" | "PUT" | "PATCH";
  endpointUrl: string;
  inputSchema?: Record<string, any>;
  authToken?: string;
  timeoutMs?: number;
  requiresConfirmation?: boolean;
}): Promise<CustomToolRecord> {
  const res = await apiFetch("/api/custom-tools", {
    method: "POST",
    headers: await resolveAuteAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(data),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || "Failed to register custom tool");
  return json.tool;
}

export async function deleteCustomTool(toolId: string): Promise<void> {
  const res = await apiFetch(`/api/custom-tools/${encodeURIComponent(toolId)}`, {
    method: "DELETE",
    headers: await resolveAuteAuthHeaders(),
  });
  if (!res.ok) {
    const json = await res.json().catch(() => ({}));
    throw new Error(json.error || "Failed to delete custom tool");
  }
}

export async function fetchCreativeCapabilities(): Promise<Record<string, any>> {
  const res = await apiFetch("/api/creative/capabilities", { headers: await resolveAuteAuthHeaders() });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || "Failed to load creative capabilities");
  return json;
}

