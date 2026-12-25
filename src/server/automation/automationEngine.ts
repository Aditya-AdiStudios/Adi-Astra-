/**
 * Workflows & Cron Automation Engine (`engine: "workflows"`).
 *
 * Intentionally kept separate from `src/server/aute/automationEngine.ts` (`engine: "aute"`):
 * - Triggers & scheduling: supports `one_time | scheduled | recurring` (via `cron-parser`), `event`, and `conditional`,
 *   whereas `aute/automationEngine.ts` uses `one_time | interval | daily | webhook` (`webhookSecret`).
 * - Step model & execution: executes `AutomationStep[]` (`aute_tool | http_check | condition | delay`) directly
 *   through `ToolExecutionEngine` with `{{steps.*}}` / `{{event.*}}` interpolation and `detectSensitiveWorkflowActions()`,
 *   whereas `aute/automationEngine.ts` delegates `AutePlanStep[]` to a registered `PlanExecutorFn`.
 * - Storage: uses `.adi_automation_store.json` and `workflows` envelopes with `AutomationExecutionLog` step logs.
 */
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { CronExpressionParser } from "cron-parser";
import { createBoundedCache } from "../core/boundedCache.js";
import { setWorkflowSchedulerRunning } from "../core/schedulerStatus.js";
import type { AuteToolContext } from "../../types/aute.js";
import { ToolExecutionEngine } from "../aute/executionEngine.js";
import { createUserScopedRegistry } from "../aute/index.js";
import { hydrateUserPermissionPolicy } from "../aute/permissionManager.js";
import { hydrateUserCustomTools } from "../aute/customTools.js";
import { hydrateDeveloperTools } from "../developer/customToolsEngine.js";
import { hydrateUserPluginsFromStore } from "../plugins/pluginBackend.js";
import { assertSafePublicUrl, safeFetch } from "../security/ssrfGuard.js";
import { emitBackendNotificationSafe } from "../notifications/notificationService.js";
import {
  acquireWorkflowLease,
  atomicWriteFileSync,
  detectPersistentBackendMode,
  deleteWorkflowEnvelope,
  getPersistentDataDir,
  insertWorkflowRunEnvelope,
  listWorkflowEnvelopes,
  listWorkflowRunEnvelopes,
  releaseWorkflowLease,
  upsertWorkflowEnvelope,
  withStoreMutex,
  type StoredWorkflowEnvelope,
} from "../storage/persistentStore.js";

export type AutomationTriggerType = "one_time" | "scheduled" | "recurring" | "event" | "conditional";
export type AutomationStatus = "active" | "paused" | "cancelled" | "completed" | "failed";

export interface AutomationStep {
  id: string;
  name: string;
  type: "aute_tool" | "http_check" | "condition" | "delay";
  toolName?: string;
  args?: Record<string, any>;
  url?: string;
  expectedStatus?: number;
  condition?: {
    leftPath: string;
    op: "equals" | "contains" | "gt" | "lt" | "truthy";
    value?: any;
    onFalse?: "stop" | "skip";
  };
  delayMs?: number;
}

export interface AutomationWorkflow {
  id: string;
  userId: string;
  name: string;
  description?: string;
  triggerType: AutomationTriggerType;
  cronExpression?: string;
  runAt?: number;
  eventName?: string;
  steps: AutomationStep[];
  status: AutomationStatus;
  externalActionsAuthorized: boolean;
  sensitiveActionsDetected: string[];
  nextRunAt: number | null;
  lastRunAt: number | null;
  runCount: number;
  lastError?: string;
  createdAt: number;
  updatedAt: number;
}

export interface AutomationStepLog {
  stepId: string;
  stepName: string;
  type: AutomationStep["type"];
  status: "succeeded" | "failed" | "skipped";
  durationMs: number;
  summary?: string;
  error?: string;
  output?: any;
}

export interface AutomationExecutionLog {
  id: string;
  workflowId: string;
  userId: string;
  triggerSource: "manual" | "scheduler" | "event" | "agent";
  status: "succeeded" | "failed" | "blocked_auth" | "skipped";
  startedAt: number;
  completedAt: number;
  durationMs: number;
  stepLogs: AutomationStepLog[];
  error?: string;
}

interface AutomationStoreData {
  workflows: AutomationWorkflow[];
  logs: AutomationExecutionLog[];
}

const LEGACY_STORE_FILE = path.resolve(process.cwd(), ".adi_automation_store.json");
const runningWorkflowIds = new Set<string>();
const workflowCache = createBoundedCache<string, AutomationWorkflow>({
  maxEntries: 100,
  ttlMs: 10 * 60 * 1000,
});
let logsCache: AutomationExecutionLog[] = [];
let localCacheLoaded = false;
let schedulerTimer: NodeJS.Timeout | null = null;
let schedulerTickBusy = false;
let legacyMigrated = false;

function getLocalStoreFile(): string {
  return path.join(getPersistentDataDir(), ".adi_automation_store.json");
}

function loadLocalStore(): AutomationStoreData {
  for (const p of [getLocalStoreFile(), LEGACY_STORE_FILE]) {
    try {
      if (!fs.existsSync(p)) continue;
      const parsed = JSON.parse(fs.readFileSync(p, "utf8"));
      return {
        workflows: Array.isArray(parsed?.workflows) ? parsed.workflows : [],
        logs: Array.isArray(parsed?.logs) ? parsed.logs : [],
      };
    } catch {}
  }
  return { workflows: [], logs: [] };
}

function saveLocalStore(data: AutomationStoreData): void {
  const trimmedLogs = data.logs.slice(0, 400);
  atomicWriteFileSync(
    getLocalStoreFile(),
    JSON.stringify({ workflows: data.workflows, logs: trimmedLogs }, null, 2),
    0o600
  );
}

function ensureLocalLoaded(): void {
  if (localCacheLoaded) return;
  localCacheLoaded = true;
  const loaded = loadLocalStore();
  for (const wf of loaded.workflows) workflowCache.set(wf.id, wf);
  logsCache = loaded.logs.slice(0, 400);
}

function toEnvelope(wf: AutomationWorkflow): StoredWorkflowEnvelope {
  return {
    id: wf.id,
    userId: wf.userId,
    engine: "workflows",
    name: wf.name,
    description: wf.description,
    triggerType: wf.triggerType,
    triggerConfig: {
      cronExpression: wf.cronExpression,
      runAt: wf.runAt,
      eventName: wf.eventName,
    },
    steps: wf.steps,
    status: wf.status,
    requiresExternalAuthorization: wf.sensitiveActionsDetected.length > 0,
    externalActionsAuthorized: wf.externalActionsAuthorized,
    runCount: wf.runCount,
    nextRunAt: wf.nextRunAt,
    lastRunAt: wf.lastRunAt,
    payload: wf,
    createdAt: wf.createdAt,
    updatedAt: wf.updatedAt,
  };
}

function fromEnvelope(env: StoredWorkflowEnvelope): AutomationWorkflow {
  if (env.payload && env.payload.id) {
    return env.payload as AutomationWorkflow;
  }
  return {
    id: env.id,
    userId: env.userId,
    name: env.name,
    description: env.description,
    triggerType: (env.triggerType as AutomationTriggerType) || "one_time",
    cronExpression: env.triggerConfig?.cronExpression,
    runAt: env.triggerConfig?.runAt,
    eventName: env.triggerConfig?.eventName,
    steps: Array.isArray(env.steps) ? env.steps : [],
    status: (env.status as AutomationStatus) || "active",
    externalActionsAuthorized: Boolean(env.externalActionsAuthorized),
    sensitiveActionsDetected: [],
    nextRunAt: env.nextRunAt,
    lastRunAt: env.lastRunAt,
    runCount: env.runCount || 0,
    createdAt: env.createdAt,
    updatedAt: env.updatedAt,
  };
}

async function persistWorkflow(wf: AutomationWorkflow): Promise<void> {
  workflowCache.set(wf.id, wf);
  const mode = await detectPersistentBackendMode();
  if (mode === "supabase_tables" || mode === "supabase_kv") {
    await upsertWorkflowEnvelope(toEnvelope(wf));
    return;
  }
  await withStoreMutex("workflows_local", async () => {
    const data = loadLocalStore();
    data.workflows = data.workflows.filter((w) => w.id !== wf.id);
    data.workflows.unshift(wf);
    saveLocalStore(data);
  });
}

async function persistExecutionLog(log: AutomationExecutionLog): Promise<void> {
  logsCache.unshift(log);
  if (logsCache.length > 400) logsCache.length = 400;
  const mode = await detectPersistentBackendMode();
  if (mode === "supabase_tables" || mode === "supabase_kv") {
    await insertWorkflowRunEnvelope({
      id: log.id,
      workflowId: log.workflowId,
      userId: log.userId,
      triggerSource: log.triggerSource,
      status: log.status,
      startedAt: log.startedAt,
      completedAt: log.completedAt,
      stepsExecuted: log.stepLogs.filter((s) => s.status === "succeeded").length,
      error: log.error,
      stepResults: log.stepLogs,
    });
    return;
  }
  await withStoreMutex("workflows_local", async () => {
    const data = loadLocalStore();
    data.logs.unshift(log);
    saveLocalStore(data);
  });
}

export async function migrateLegacyWorkflowStore(): Promise<void> {
  if (legacyMigrated) return;
  legacyMigrated = true;
  const legacy = loadLocalStore();
  if (!legacy.workflows.length && !legacy.logs.length) return;
  const mode = await detectPersistentBackendMode();
  if (mode !== "supabase_tables" && mode !== "supabase_kv") return;
  const existing = await listWorkflowEnvelopes("workflows");
  const ids = new Set(existing.map((e) => e.id));
  for (const wf of legacy.workflows) {
    workflowCache.set(wf.id, wf);
    if (!ids.has(wf.id)) {
      await upsertWorkflowEnvelope(toEnvelope(wf)).catch(() => {});
    }
  }
}

export async function hydrateWorkflowsStore(userId?: string): Promise<AutomationWorkflow[]> {
  const mode = await detectPersistentBackendMode();
  if (mode === "supabase_tables" || mode === "supabase_kv") {
    const envs = await listWorkflowEnvelopes("workflows", userId);
    const list = envs.map(fromEnvelope);
    for (const wf of list) workflowCache.set(wf.id, wf);
    return list;
  }
  ensureLocalLoaded();
  return Array.from(workflowCache.values())
    .filter((w) => !userId || w.userId === userId)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

const EXTERNAL_ACTION_PATTERN =
  /(send|delete|create|post|upload|purge|update|publish|email|issue|card|event|write|append|execute)/i;

export function detectSensitiveWorkflowActions(
  userId: string,
  steps: AutomationStep[]
): string[] {
  const registry = createUserScopedRegistry(userId);
  const flagged = new Set<string>();
  for (const step of steps) {
    if (step.type !== "aute_tool" || !step.toolName) continue;
    const tool = registry.get(step.toolName);
    if (
      tool?.requiresConfirmation ||
      tool?.isDestructive ||
      (tool?.sourceType === "plugin" && EXTERNAL_ACTION_PATTERN.test(step.toolName)) ||
      EXTERNAL_ACTION_PATTERN.test(step.toolName)
    ) {
      flagged.add(step.toolName);
    }
  }
  return Array.from(flagged);
}

export function computeNextRunAt(
  triggerType: AutomationTriggerType,
  cronExpression?: string,
  runAt?: number,
  fromMs = Date.now()
): number | null {
  if (triggerType === "recurring") {
    if (!cronExpression || !cronExpression.trim()) {
      throw new Error("cronExpression is required for recurring workflows.");
    }
    const interval = CronExpressionParser.parse(cronExpression.trim(), {
      currentDate: new Date(fromMs),
    });
    return interval.next().getTime();
  }
  if (triggerType === "scheduled" || triggerType === "one_time") {
    if (runAt && Number.isFinite(runAt)) {
      return runAt;
    }
    return triggerType === "one_time" ? fromMs : fromMs + 60_000;
  }
  return null;
}

function getByPath(obj: any, pathExpr: string): any {
  const parts = String(pathExpr || "").split(".").filter(Boolean);
  let cur = obj;
  for (const part of parts) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = cur[part];
  }
  return cur;
}

function resolveTemplateValue(val: any, contextBag: Record<string, any>): any {
  if (typeof val === "string") {
    const exactMatch = val.match(/^\{\{([^{}]+)\}\}$/);
    if (exactMatch) {
      const resolved = getByPath(contextBag, exactMatch[1].trim());
      return resolved !== undefined ? resolved : val;
    }
    return val.replace(/\{\{([^{}]+)\}\}/g, (_m, expr) => {
      const resolved = getByPath(contextBag, String(expr).trim());
      if (resolved === undefined) return "";
      return typeof resolved === "object" ? JSON.stringify(resolved) : String(resolved);
    });
  }
  if (Array.isArray(val)) {
    return val.map((item) => resolveTemplateValue(item, contextBag));
  }
  if (val && typeof val === "object") {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = resolveTemplateValue(v, contextBag);
    }
    return out;
  }
  return val;
}

function evaluateCondition(
  cond: NonNullable<AutomationStep["condition"]>,
  contextBag: Record<string, any>
): boolean {
  const left = getByPath(contextBag, cond.leftPath);
  switch (cond.op) {
    case "truthy":
      return Boolean(left);
    case "equals":
      return String(left ?? "") === String(cond.value ?? "");
    case "contains":
      return String(left ?? "").toLowerCase().includes(String(cond.value ?? "").toLowerCase());
    case "gt":
      return Number(left) > Number(cond.value);
    case "lt":
      return Number(left) < Number(cond.value);
    default:
      return false;
  }
}

export function listWorkflows(userId: string): AutomationWorkflow[] {
  ensureLocalLoaded();
  return Array.from(workflowCache.values())
    .filter((w) => w.userId === userId)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function listWorkflowsAsync(userId: string): Promise<AutomationWorkflow[]> {
  return await hydrateWorkflowsStore(userId);
}

export function getWorkflow(userId: string, workflowId: string): AutomationWorkflow | null {
  ensureLocalLoaded();
  const wf = workflowCache.get(workflowId);
  return wf && wf.userId === userId ? wf : null;
}

export async function getWorkflowAsync(
  userId: string,
  workflowId: string
): Promise<AutomationWorkflow | null> {
  const list = await hydrateWorkflowsStore(userId);
  return list.find((w) => w.id === workflowId) || null;
}

export function getExecutionLogs(userId: string, workflowId?: string, limit = 50): AutomationExecutionLog[] {
  ensureLocalLoaded();
  return logsCache
    .filter((l) => l.userId === userId && (!workflowId || l.workflowId === workflowId))
    .slice(0, limit);
}

export async function getExecutionLogsAsync(
  userId: string,
  workflowId?: string,
  limit = 50
): Promise<AutomationExecutionLog[]> {
  const mode = await detectPersistentBackendMode();
  if (mode === "supabase_tables" || mode === "supabase_kv") {
    const envs = await listWorkflowRunEnvelopes(userId, workflowId, limit);
    return envs.map((e) => ({
      id: e.id,
      workflowId: e.workflowId,
      userId: e.userId,
      triggerSource: (e.triggerSource as any) || "scheduler",
      status: (e.status as any) || "failed",
      startedAt: e.startedAt,
      completedAt: e.completedAt || e.startedAt,
      durationMs: Math.max(1, (e.completedAt || e.startedAt) - e.startedAt),
      stepLogs: Array.isArray(e.stepResults) ? e.stepResults : [],
      error: e.error,
    }));
  }
  return getExecutionLogs(userId, workflowId, limit);
}

export async function createWorkflow(
  userId: string,
  input: {
    name: string;
    description?: string;
    triggerType: AutomationTriggerType;
    cronExpression?: string;
    runAt?: number;
    eventName?: string;
    steps: AutomationStep[];
    externalActionsAuthorized?: boolean;
  }
): Promise<AutomationWorkflow> {
  if (!userId || userId === "anonymous") {
    throw new Error("Authenticated user required to create automation workflows.");
  }
  const name = String(input.name || "").trim();
  if (!name) throw new Error("Workflow name is required.");
  const steps = Array.isArray(input.steps) ? input.steps : [];
  if (steps.length === 0) throw new Error("At least one workflow step is required.");

  for (const step of steps) {
    if (step.type === "http_check" && step.url) {
      await assertSafePublicUrl(step.url);
    }
  }

  const sensitiveActionsDetected = detectSensitiveWorkflowActions(userId, steps);
  const nextRunAt = computeNextRunAt(input.triggerType, input.cronExpression, input.runAt);
  const now = Date.now();

  const workflow: AutomationWorkflow = {
    id: `wf_${crypto.randomBytes(6).toString("hex")}`,
    userId,
    name: name.slice(0, 120),
    description: input.description ? String(input.description).slice(0, 500) : undefined,
    triggerType: input.triggerType,
    cronExpression: input.cronExpression?.trim() || undefined,
    runAt: input.runAt,
    eventName: input.eventName?.trim() || undefined,
    steps: steps.map((s, idx) => ({
      id: s.id || `step_${idx + 1}`,
      name: s.name || `Step ${idx + 1}`,
      type: s.type,
      toolName: s.toolName,
      args: s.args,
      url: s.url,
      expectedStatus: s.expectedStatus,
      condition: s.condition,
      delayMs: s.delayMs,
    })),
    status: "active",
    externalActionsAuthorized: Boolean(input.externalActionsAuthorized),
    sensitiveActionsDetected,
    nextRunAt,
    lastRunAt: null,
    runCount: 0,
    createdAt: now,
    updatedAt: now,
  };

  await persistWorkflow(workflow);
  return workflow;
}

export async function setWorkflowStatusAsync(
  userId: string,
  workflowId: string,
  action: "pause" | "resume" | "cancel"
): Promise<AutomationWorkflow> {
  const wf = await getWorkflowAsync(userId, workflowId);
  if (!wf) throw new Error("Automation workflow not found.");
  const now = Date.now();

  if (action === "pause") {
    wf.status = "paused";
    wf.nextRunAt = null;
  } else if (action === "cancel") {
    wf.status = "cancelled";
    wf.nextRunAt = null;
  } else if (action === "resume") {
    if (wf.status === "cancelled") {
      throw new Error("Cancelled workflows cannot be resumed; create a new workflow or clone it.");
    }
    wf.status = "active";
    wf.nextRunAt = computeNextRunAt(wf.triggerType, wf.cronExpression, wf.runAt, now);
  }
  wf.updatedAt = now;
  await persistWorkflow(wf);
  return wf;
}

export function setWorkflowStatus(
  userId: string,
  workflowId: string,
  action: "pause" | "resume" | "cancel"
): AutomationWorkflow {
  const wf = getWorkflow(userId, workflowId);
  if (!wf) throw new Error("Automation workflow not found.");
  const now = Date.now();

  if (action === "pause") {
    wf.status = "paused";
    wf.nextRunAt = null;
  } else if (action === "cancel") {
    wf.status = "cancelled";
    wf.nextRunAt = null;
  } else if (action === "resume") {
    if (wf.status === "cancelled") {
      throw new Error("Cancelled workflows cannot be resumed; create a new workflow or clone it.");
    }
    wf.status = "active";
    wf.nextRunAt = computeNextRunAt(wf.triggerType, wf.cronExpression, wf.runAt, now);
  }
  wf.updatedAt = now;
  persistWorkflow(wf).catch(() => {});
  return wf;
}

export async function authorizeWorkflowExternalActionsAsync(
  userId: string,
  workflowId: string,
  authorized: boolean
): Promise<AutomationWorkflow> {
  const wf = await getWorkflowAsync(userId, workflowId);
  if (!wf) throw new Error("Automation workflow not found.");
  wf.externalActionsAuthorized = authorized;
  wf.updatedAt = Date.now();
  await persistWorkflow(wf);
  return wf;
}

export function authorizeWorkflowExternalActions(
  userId: string,
  workflowId: string,
  authorized: boolean
): AutomationWorkflow {
  const wf = getWorkflow(userId, workflowId);
  if (!wf) throw new Error("Automation workflow not found.");
  wf.externalActionsAuthorized = authorized;
  wf.updatedAt = Date.now();
  persistWorkflow(wf).catch(() => {});
  return wf;
}

export async function deleteWorkflowAsync(userId: string, workflowId: string): Promise<boolean> {
  workflowCache.delete(workflowId);
  const mode = await detectPersistentBackendMode();
  if (mode === "supabase_tables" || mode === "supabase_kv") {
    return await deleteWorkflowEnvelope("workflows", userId, workflowId);
  }
  return await withStoreMutex("workflows_local", async () => {
    const data = loadLocalStore();
    const before = data.workflows.length;
    data.workflows = data.workflows.filter((w) => !(w.id === workflowId && w.userId === userId));
    if (data.workflows.length === before) return false;
    saveLocalStore(data);
    return true;
  });
}

export function deleteWorkflow(userId: string, workflowId: string): boolean {
  ensureLocalLoaded();
  const existing = workflowCache.get(workflowId);
  if (!existing || existing.userId !== userId) return false;
  workflowCache.delete(workflowId);
  deleteWorkflowAsync(userId, workflowId).catch(() => {});
  return true;
}

export async function executeWorkflow(
  userId: string,
  workflowId: string,
  triggerSource: AutomationExecutionLog["triggerSource"] = "manual",
  eventPayload?: Record<string, any>
): Promise<AutomationExecutionLog> {
  if (runningWorkflowIds.has(workflowId)) {
    throw new Error("Workflow is already running.");
  }

  const leaseAcquired = await acquireWorkflowLease(workflowId, 120_000);
  if (!leaseAcquired) {
    throw new Error("Workflow execution is currently locked by another server instance.");
  }

  runningWorkflowIds.add(workflowId);
  const startedAt = Date.now();
  const stepLogs: AutomationStepLog[] = [];

  try {
    const wf = await getWorkflowAsync(userId, workflowId);
    if (!wf) throw new Error("Automation workflow not found.");
    if (wf.status === "cancelled") throw new Error("Workflow is cancelled.");
    if (triggerSource === "scheduler") {
      if (wf.status !== "active") {
        throw new Error(`Workflow status is ${wf.status}.`);
      }
      if (wf.nextRunAt !== null && wf.nextRunAt > startedAt + 1000) {
        throw new Error("Workflow schedule was already advanced by another instance.");
      }
    }

    await Promise.all([
      hydrateUserPermissionPolicy(userId, true).catch(() => null),
      hydrateUserPluginsFromStore(userId).catch(() => null),
      hydrateUserCustomTools(userId).catch(() => null),
      hydrateDeveloperTools(userId).catch(() => null),
    ]);

    const sensitive = detectSensitiveWorkflowActions(userId, wf.steps);
    if (sensitive.length > 0 && !wf.externalActionsAuthorized) {
      const completedAt = Date.now();
      const blockedLog: AutomationExecutionLog = {
        id: `alog_${crypto.randomBytes(6).toString("hex")}`,
        workflowId,
        userId,
        triggerSource,
        status: "blocked_auth",
        startedAt,
        completedAt,
        durationMs: Math.max(1, completedAt - startedAt),
        stepLogs: [],
        error: `Explicit authorization required for external action(s): ${sensitive.join(", ")}.`,
      };
      wf.lastError = blockedLog.error;
      wf.updatedAt = completedAt;
      wf.nextRunAt =
        wf.triggerType === "recurring"
          ? computeNextRunAt("recurring", wf.cronExpression, undefined, completedAt)
          : null;
      await persistWorkflow(wf);
      await persistExecutionLog(blockedLog);
      return blockedLog;
    }

    const registry = createUserScopedRegistry(userId);
    const engine = new ToolExecutionEngine(registry);
    const confirmedTokens = new Set<string>();
    const confirmedActions = new Set<string>(wf.externalActionsAuthorized ? sensitive : []);
    const contextBag: Record<string, any> = {
      event: eventPayload || {},
      steps: {},
    };

    let overallFailed = false;
    let overallError: string | undefined;

    for (const step of wf.steps) {
      const stepStart = Date.now();
      if (step.type === "delay") {
        const ms = Math.max(50, Math.min(30_000, Number(step.delayMs || 500)));
        await new Promise((r) => setTimeout(r, ms));
        stepLogs.push({
          stepId: step.id,
          stepName: step.name,
          type: step.type,
          status: "succeeded",
          durationMs: Date.now() - stepStart,
          summary: `Waited ${ms}ms`,
        });
        continue;
      }

      if (step.type === "condition" && step.condition) {
        const passed = evaluateCondition(step.condition, contextBag);
        contextBag.steps[step.id] = { passed };
        stepLogs.push({
          stepId: step.id,
          stepName: step.name,
          type: step.type,
          status: passed ? "succeeded" : "skipped",
          durationMs: Date.now() - stepStart,
          summary: passed ? "Condition matched" : "Condition evaluated false",
          output: { passed },
        });
        if (!passed && (step.condition.onFalse || "stop") === "stop") {
          break;
        }
        continue;
      }

      if (step.type === "http_check") {
        try {
          const targetUrl = String(resolveTemplateValue(step.url || "", contextBag));
          await assertSafePublicUrl(targetUrl);
          const resp = await safeFetch(targetUrl, { method: "GET", timeoutMs: 12_000 });
          const expected = step.expectedStatus || 200;
          const ok = expected ? resp.status === expected : resp.ok;
          const output = { url: targetUrl, status: resp.status, ok };
          contextBag.steps[step.id] = output;
          stepLogs.push({
            stepId: step.id,
            stepName: step.name,
            type: step.type,
            status: ok ? "succeeded" : "failed",
            durationMs: Date.now() - stepStart,
            summary: `HTTP ${resp.status} (${ok ? "healthy" : `expected ${expected}`})`,
            output,
            ...(ok ? {} : { error: `Expected HTTP ${expected}, got ${resp.status}` }),
          });
          if (!ok) {
            overallFailed = true;
            overallError = `HTTP check failed for ${targetUrl}: status ${resp.status}`;
            break;
          }
        } catch (err: any) {
          stepLogs.push({
            stepId: step.id,
            stepName: step.name,
            type: step.type,
            status: "failed",
            durationMs: Date.now() - stepStart,
            error: err?.message || "HTTP check failed",
          });
          overallFailed = true;
          overallError = err?.message || "HTTP check failed";
          break;
        }
        continue;
      }

      if (step.type === "aute_tool" && step.toolName) {
        const resolvedArgs = resolveTemplateValue(step.args || {}, contextBag);
        const toolCtx: AuteToolContext = {
          userId,
          isAuthenticated: true,
          grantedPermissions: [
            "public:read",
            "web:search",
            "web:fetch",
            "workspace:read",
            "workspace:write",
            "plugin:read",
            "memory:read",
            "memory:write",
            ...(wf.externalActionsAuthorized ? ["plugin:write", "plugin:send"] : []),
          ],
          confirmedActions,
          confirmationTokens: confirmedTokens,
          variables: { automatedWorkflowId: wf.id },
        };

        let result = await engine.execute({
          toolNameOrId: step.toolName,
          args: resolvedArgs,
          ctx: toolCtx,
        });

        if (!result.success && result.requiresConfirmation && result.confirmationToken && wf.externalActionsAuthorized) {
          confirmedTokens.add(result.confirmationToken);
          result = await engine.execute({
            toolNameOrId: step.toolName,
            args: resolvedArgs,
            ctx: toolCtx,
            confirmationToken: result.confirmationToken,
          });
        }

        contextBag.steps[step.id] = result.data || { success: result.success, error: result.error };
        stepLogs.push({
          stepId: step.id,
          stepName: step.name,
          type: step.type,
          status: result.success ? "succeeded" : "failed",
          durationMs: result.durationMs,
          summary: result.success ? `${step.toolName} completed` : undefined,
          error: result.error,
          output: result.data,
        });

        if (!result.success) {
          overallFailed = true;
          overallError = result.error || `${step.toolName} failed`;
          break;
        }
      }
    }

    const completedAt = Date.now();
    const log: AutomationExecutionLog = {
      id: `alog_${crypto.randomBytes(6).toString("hex")}`,
      workflowId,
      userId,
      triggerSource,
      status: overallFailed ? "failed" : "succeeded",
      startedAt,
      completedAt,
      durationMs: Math.max(1, completedAt - startedAt),
      stepLogs,
      error: overallError,
    };

    wf.lastRunAt = completedAt;
    wf.runCount = (wf.runCount || 0) + 1;
    wf.lastError = overallError;
    wf.updatedAt = completedAt;
    if (wf.triggerType === "recurring" && wf.status === "active") {
      wf.nextRunAt = computeNextRunAt("recurring", wf.cronExpression, undefined, completedAt);
    } else if (wf.triggerType === "one_time" || wf.triggerType === "scheduled") {
      wf.nextRunAt = null;
      if (wf.status === "active") {
        wf.status = overallFailed ? "failed" : "completed";
      }
    }
    await persistWorkflow(wf);
    await persistExecutionLog(log);
    if (userId && userId !== "anonymous") {
      emitBackendNotificationSafe({
        userId,
        eventId: `wf_${log.id}`,
        category: "tasks",
        eventType: overallFailed ? "task_failed" : "scheduled_task_completed",
        title: overallFailed ? "Task failed" : "Scheduled task completed",
        body: overallFailed
          ? `${wf.name || "Workflow"} failed: ${(overallError || "Unknown error").slice(0, 120)}`
          : `${wf.name || "Workflow"} completed successfully.`,
        deepLink: "/",
        metadata: { workflowId, logId: log.id, triggerSource },
      });
    }
    return log;
  } finally {
    runningWorkflowIds.delete(workflowId);
    await releaseWorkflowLease(workflowId).catch(() => {});
  }
}

export async function triggerAutomationEvent(
  userId: string,
  eventName: string,
  payload: Record<string, any> = {}
): Promise<AutomationExecutionLog[]> {
  const matching = (await listWorkflowsAsync(userId)).filter(
    (w) =>
      w.status === "active" &&
      (w.triggerType === "event" || w.triggerType === "conditional") &&
      w.eventName === eventName
  );
  const logs: AutomationExecutionLog[] = [];
  for (const wf of matching) {
    try {
      const res = await executeWorkflow(userId, wf.id, "event", payload);
      logs.push(res);
    } catch {}
  }
  return logs;
}

export async function runDueWorkflowsTick(): Promise<number> {
  if (schedulerTickBusy) return 0;
  schedulerTickBusy = true;
  let ran = 0;
  try {
    const now = Date.now();
    const all = await hydrateWorkflowsStore();
    const due = all.filter(
      (w) =>
        w.status === "active" &&
        w.nextRunAt !== null &&
        w.nextRunAt <= now &&
        !runningWorkflowIds.has(w.id)
    );
    for (const wf of due) {
      try {
        await executeWorkflow(wf.userId, wf.id, "scheduler");
        ran++;
      } catch (err: any) {
        if (!String(err?.message || "").includes("locked by another")) {
          console.warn(`[Workflows] Scheduled run failed for ${wf.id}:`, err?.message || err);
        }
      }
    }
    return ran;
  } finally {
    schedulerTickBusy = false;
  }
}

export function isWorkflowSchedulerRunning(): boolean {
  return Boolean(schedulerTimer);
}

export function startAutomationScheduler(): void {
  if (schedulerTimer) return;
  schedulerTimer = setInterval(() => {
    runDueWorkflowsTick().catch((err) => {
      console.warn("[Workflows] Scheduler tick notice:", err?.message || err);
    });
  }, 15_000);
  if (typeof schedulerTimer.unref === "function") {
    schedulerTimer.unref();
  }
  setWorkflowSchedulerRunning(true);
}
