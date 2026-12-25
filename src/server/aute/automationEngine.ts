/**
 * AUTE Plan Automation Engine (`engine: "aute"`).
 *
 * Intentionally kept separate from `src/server/automation/automationEngine.ts` (`engine: "workflows"`):
 * - Triggers & scheduling: supports `one_time | interval | daily | webhook` (with `webhookSecret` verification),
 *   whereas `automation/automationEngine.ts` uses `one_time | scheduled | recurring (cron) | event | conditional`.
 * - Step model & execution: runs `AutePlanStep[]` through a registered `PlanExecutorFn`, whereas
 *   `automation/automationEngine.ts` executes typed `AutomationStep[]` (`aute_tool | http_check | condition | delay`)
 *   with `{{...}}` context interpolation via `ToolExecutionEngine`.
 * - Storage & APIs: uses `.adi_automations.json` and `aute_*` persistence envelopes, plus `createAutomationAuteTools()`.
 */
import crypto from "crypto";
import fs from "fs";
import path from "path";
import {
  setAuteAutomationExecutorRegistered,
  setAuteAutomationSchedulerRunning,
} from "../core/schedulerStatus.js";
import type {
  AutePlanStep,
  AuteToolDefinition,
  AuteToolHandlerResult,
} from "../../types/aute.js";
import { getUserPermissionPolicy, hydrateUserPermissionPolicy } from "./permissionManager.js";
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

const LEGACY_AUTOMATIONS_FILE = path.join(process.cwd(), ".adi_automations.json");

function getLocalAutomationsFile(): string {
  return path.join(getPersistentDataDir(), ".adi_automations.json");
}

export type AutomationTriggerType = "one_time" | "interval" | "daily" | "webhook";
export type AutomationStatus = "active" | "paused" | "completed" | "cancelled" | "failed";

export interface AutomationRunLog {
  runId: string;
  triggeredBy: "schedule" | "manual" | "webhook";
  startedAt: number;
  completedAt?: number;
  status: "succeeded" | "failed" | "awaiting_confirmation";
  stepCount: number;
  summary: string;
  error?: string;
  stepResults?: any[];
}

export interface AutomationWorkflow {
  id: string;
  userId: string;
  name: string;
  description?: string;
  triggerType: AutomationTriggerType;
  intervalMs?: number;
  runAt?: number;
  dailyUtcHour?: number;
  webhookSecret?: string;
  condition?: {
    variable: string;
    operator: "equals" | "contains" | "truthy";
    value?: string;
  };
  steps: AutePlanStep[];
  preAuthorizedMutations: boolean;
  status: AutomationStatus;
  nextRunAt?: number;
  lastRunAt?: number;
  runCount: number;
  maxRuns?: number;
  logs: AutomationRunLog[];
  createdAt: number;
  updatedAt: number;
}

interface StoredAutomationsFile {
  workflows: AutomationWorkflow[];
}

export type PlanExecutorFn = (params: {
  steps: AutePlanStep[];
  userId: string;
  preAuthorizedMutations: boolean;
}) => Promise<{
  success: boolean;
  requiresConfirmation?: boolean;
  summary: string;
  error?: string;
  stepsExecuted?: number;
  stepResults?: any[];
}>;

let registeredExecutor: PlanExecutorFn | null = null;
let schedulerHandle: ReturnType<typeof setInterval> | null = null;
let schedulerTickBusy = false;
let legacyMigrated = false;

const workflowCache = new Map<string, AutomationWorkflow>();
let localCacheLoaded = false;

export function registerAutomationPlanExecutor(executor: PlanExecutorFn): void {
  registeredExecutor = executor;
  setAuteAutomationExecutorRegistered(true);
}

export function isAutomationExecutorRegistered(): boolean {
  return Boolean(registeredExecutor);
}

export function isAuteAutomationSchedulerRunning(): boolean {
  return Boolean(schedulerHandle);
}

function readLocalStore(): StoredAutomationsFile {
  for (const p of [getLocalAutomationsFile(), LEGACY_AUTOMATIONS_FILE]) {
    try {
      if (fs.existsSync(p)) {
        const parsed = JSON.parse(fs.readFileSync(p, "utf8"));
        if (parsed && Array.isArray(parsed.workflows)) return parsed as StoredAutomationsFile;
      }
    } catch {}
  }
  return { workflows: [] };
}

function writeLocalStore(store: StoredAutomationsFile): void {
  atomicWriteFileSync(getLocalAutomationsFile(), JSON.stringify(store, null, 2), 0o600);
}

function ensureLocalLoaded(): void {
  if (localCacheLoaded) return;
  localCacheLoaded = true;
  const loaded = readLocalStore();
  for (const wf of loaded.workflows || []) {
    workflowCache.set(wf.id, wf);
  }
}

function toEnvelope(wf: AutomationWorkflow): StoredWorkflowEnvelope {
  return {
    id: wf.id,
    userId: wf.userId,
    engine: "aute",
    name: wf.name,
    description: wf.description,
    triggerType: wf.triggerType,
    triggerConfig: {
      intervalMs: wf.intervalMs,
      runAt: wf.runAt,
      dailyUtcHour: wf.dailyUtcHour,
      condition: wf.condition,
    },
    steps: wf.steps,
    status: wf.status,
    requiresExternalAuthorization: false,
    externalActionsAuthorized: wf.preAuthorizedMutations,
    webhookSecret: wf.webhookSecret,
    maxRuns: wf.maxRuns,
    runCount: wf.runCount,
    nextRunAt: wf.nextRunAt ?? null,
    lastRunAt: wf.lastRunAt ?? null,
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
    intervalMs: env.triggerConfig?.intervalMs,
    runAt: env.triggerConfig?.runAt,
    dailyUtcHour: env.triggerConfig?.dailyUtcHour,
    condition: env.triggerConfig?.condition,
    webhookSecret: env.webhookSecret,
    steps: Array.isArray(env.steps) ? env.steps : [],
    preAuthorizedMutations: Boolean(env.externalActionsAuthorized),
    status: (env.status as AutomationStatus) || "active",
    nextRunAt: env.nextRunAt ?? undefined,
    lastRunAt: env.lastRunAt ?? undefined,
    runCount: env.runCount || 0,
    maxRuns: env.maxRuns,
    logs: [],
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
  await withStoreMutex("aute_automations_local", async () => {
    const store = readLocalStore();
    const next = store.workflows.filter((w) => w.id !== wf.id);
    next.unshift(wf);
    writeLocalStore({ workflows: next.slice(0, 300) });
  });
}

export async function migrateLegacyAuteAutomations(): Promise<void> {
  if (legacyMigrated) return;
  legacyMigrated = true;
  const legacy = readLocalStore();
  if (!legacy.workflows.length) return;
  const mode = await detectPersistentBackendMode();
  if (mode !== "supabase_tables" && mode !== "supabase_kv") return;
  const existing = await listWorkflowEnvelopes("aute");
  const existingIds = new Set(existing.map((e) => e.id));
  for (const wf of legacy.workflows) {
    workflowCache.set(wf.id, wf);
    if (!existingIds.has(wf.id)) {
      await upsertWorkflowEnvelope(toEnvelope(wf)).catch(() => {});
    }
  }
}

export async function hydrateAuteAutomations(userId?: string): Promise<AutomationWorkflow[]> {
  const mode = await detectPersistentBackendMode();
  if (mode === "supabase_tables" || mode === "supabase_kv") {
    const envs = await listWorkflowEnvelopes("aute", userId);
    const list = envs.map(fromEnvelope);
    for (const wf of list) {
      workflowCache.set(wf.id, wf);
    }
    return list;
  }
  ensureLocalLoaded();
  return Array.from(workflowCache.values())
    .filter((w) => !userId || w.userId === userId)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

function computeNextRunAt(
  wf: Pick<AutomationWorkflow, "triggerType" | "intervalMs" | "runAt" | "dailyUtcHour">,
  fromMs: number
): number | undefined {
  if (wf.triggerType === "one_time") {
    return wf.runAt && wf.runAt > fromMs ? wf.runAt : fromMs;
  }
  if (wf.triggerType === "interval") {
    const interval = Math.max(15_000, Number(wf.intervalMs) || 300_000);
    return fromMs + interval;
  }
  if (wf.triggerType === "daily") {
    const d = new Date(fromMs);
    const hour = Math.min(23, Math.max(0, Number(wf.dailyUtcHour) || 9));
    const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour, 0, 0, 0);
    return next > fromMs ? next : next + 86_400_000;
  }
  return undefined;
}

export function listUserAutomations(userId: string): AutomationWorkflow[] {
  ensureLocalLoaded();
  return Array.from(workflowCache.values())
    .filter((w) => w.userId === userId)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((w) => ({ ...w, webhookSecret: w.webhookSecret ? "***" : undefined }));
}

export async function listUserAutomationsAsync(userId: string): Promise<AutomationWorkflow[]> {
  const list = await hydrateAuteAutomations(userId);
  return list.map((w) => ({ ...w, webhookSecret: w.webhookSecret ? "***" : undefined }));
}

export function getUserAutomation(userId: string, workflowId: string): AutomationWorkflow | null {
  ensureLocalLoaded();
  const wf = workflowCache.get(workflowId);
  if (!wf || wf.userId !== userId) return null;
  return { ...wf, webhookSecret: wf.webhookSecret ? "***" : undefined };
}

export async function getUserAutomationAsync(
  userId: string,
  workflowId: string
): Promise<AutomationWorkflow | null> {
  const list = await hydrateAuteAutomations(userId);
  const wf = list.find((w) => w.id === workflowId);
  return wf ? { ...wf, webhookSecret: wf.webhookSecret ? "***" : undefined } : null;
}

export async function getUserAutomationRunHistoryAsync(
  userId: string,
  workflowId?: string,
  limit = 50
) {
  const dbRuns = await listWorkflowRunEnvelopes(userId, workflowId, limit);
  if (dbRuns.length > 0) return dbRuns;
  const wfs = await hydrateAuteAutomations(userId);
  const flat: AutomationRunLog[] = [];
  for (const wf of wfs) {
    if (workflowId && wf.id !== workflowId) continue;
    flat.push(...(wf.logs || []));
  }
  return flat.sort((a, b) => b.startedAt - a.startedAt).slice(0, limit);
}

function buildWorkflowObject(params: {
  userId: string;
  name: string;
  description?: string;
  triggerType: AutomationTriggerType;
  intervalMs?: number;
  runAt?: number;
  dailyUtcHour?: number;
  condition?: AutomationWorkflow["condition"];
  steps: Array<{
    id?: string;
    title: string;
    description?: string;
    toolName: string;
    args?: Record<string, any>;
    dependsOn?: string[];
    optional?: boolean;
  }>;
  preAuthorizedMutations?: boolean;
  maxRuns?: number;
}): AutomationWorkflow {
  if (!params.name || !params.name.trim()) throw new Error("Workflow name is required.");
  if (!Array.isArray(params.steps) || params.steps.length === 0) {
    throw new Error("At least one AUTE workflow step is required.");
  }

  const now = Date.now();
  const normalizedSteps: AutePlanStep[] = params.steps.map((s, idx) => ({
    id: s.id || `step_${idx + 1}`,
    order: idx + 1,
    title: String(s.title || `Step ${idx + 1}`),
    description: String(s.description || s.title || ""),
    toolName: String(s.toolName),
    args: s.args && typeof s.args === "object" ? s.args : {},
    dependsOn: Array.isArray(s.dependsOn) ? s.dependsOn : undefined,
    optional: Boolean(s.optional),
    status: "pending",
  }));

  return {
    id: `auto_${crypto.randomBytes(8).toString("hex")}`,
    userId: params.userId,
    name: params.name.trim().slice(0, 120),
    description: params.description ? String(params.description).slice(0, 500) : undefined,
    triggerType: params.triggerType || "one_time",
    intervalMs: params.intervalMs ? Math.max(15_000, Number(params.intervalMs)) : undefined,
    runAt: params.runAt ? Number(params.runAt) : now + 5_000,
    dailyUtcHour: params.dailyUtcHour !== undefined ? Number(params.dailyUtcHour) : undefined,
    webhookSecret: params.triggerType === "webhook" ? crypto.randomBytes(16).toString("hex") : undefined,
    condition: params.condition,
    steps: normalizedSteps,
    preAuthorizedMutations: Boolean(params.preAuthorizedMutations),
    status: "active",
    nextRunAt:
      params.triggerType === "webhook"
        ? undefined
        : params.triggerType === "one_time"
        ? params.runAt || now
        : computeNextRunAt(
            {
              triggerType: params.triggerType,
              intervalMs: params.intervalMs,
              runAt: params.runAt,
              dailyUtcHour: params.dailyUtcHour,
            },
            now
          ),
    runCount: 0,
    maxRuns: params.maxRuns ? Math.max(1, Number(params.maxRuns)) : undefined,
    logs: [],
    createdAt: now,
    updatedAt: now,
  };
}

export async function createAutomationWorkflowAsync(
  params: Parameters<typeof buildWorkflowObject>[0]
): Promise<AutomationWorkflow> {
  const wf = buildWorkflowObject(params);
  await persistWorkflow(wf);
  return { ...wf, webhookSecret: wf.webhookSecret };
}

export function createAutomationWorkflow(
  params: Parameters<typeof buildWorkflowObject>[0]
): AutomationWorkflow {
  const wf = buildWorkflowObject(params);
  workflowCache.set(wf.id, wf);
  persistWorkflow(wf).catch((err) => {
    console.warn("[AUTE Automation] Persist notice:", err?.message || err);
  });
  return { ...wf, webhookSecret: wf.webhookSecret };
}

export async function updateAutomationStatusAsync(
  userId: string,
  workflowId: string,
  status: AutomationStatus,
  preAuthorizedMutations?: boolean
): Promise<AutomationWorkflow | null> {
  const list = await hydrateAuteAutomations(userId);
  const wf = list.find((w) => w.id === workflowId && w.userId === userId);
  if (!wf) return null;
  wf.status = status;
  if (typeof preAuthorizedMutations === "boolean") {
    wf.preAuthorizedMutations = preAuthorizedMutations;
  }
  if (status === "active" && wf.triggerType !== "webhook") {
    wf.nextRunAt = computeNextRunAt(wf, Date.now());
  } else if (status === "paused" || status === "cancelled") {
    wf.nextRunAt = undefined;
  }
  wf.updatedAt = Date.now();
  await persistWorkflow(wf);
  return { ...wf, webhookSecret: wf.webhookSecret ? "***" : undefined };
}

export function updateAutomationStatus(
  userId: string,
  workflowId: string,
  status: AutomationStatus,
  preAuthorizedMutations?: boolean
): AutomationWorkflow | null {
  ensureLocalLoaded();
  const wf = workflowCache.get(workflowId);
  if (!wf || wf.userId !== userId) return null;
  wf.status = status;
  if (typeof preAuthorizedMutations === "boolean") {
    wf.preAuthorizedMutations = preAuthorizedMutations;
  }
  if (status === "active" && wf.triggerType !== "webhook") {
    wf.nextRunAt = computeNextRunAt(wf, Date.now());
  } else if (status === "paused" || status === "cancelled") {
    wf.nextRunAt = undefined;
  }
  wf.updatedAt = Date.now();
  persistWorkflow(wf).catch(() => {});
  return { ...wf, webhookSecret: wf.webhookSecret ? "***" : undefined };
}

export async function deleteAutomationWorkflowAsync(userId: string, workflowId: string): Promise<boolean> {
  workflowCache.delete(workflowId);
  const mode = await detectPersistentBackendMode();
  if (mode === "supabase_tables" || mode === "supabase_kv") {
    return await deleteWorkflowEnvelope("aute", userId, workflowId);
  }
  return await withStoreMutex("aute_automations_local", async () => {
    const store = readLocalStore();
    const before = store.workflows.length;
    store.workflows = store.workflows.filter((w) => !(w.id === workflowId && w.userId === userId));
    if (store.workflows.length === before) return false;
    writeLocalStore(store);
    return true;
  });
}

export function deleteAutomationWorkflow(userId: string, workflowId: string): boolean {
  ensureLocalLoaded();
  const existing = workflowCache.get(workflowId);
  if (!existing || existing.userId !== userId) return false;
  workflowCache.delete(workflowId);
  deleteAutomationWorkflowAsync(userId, workflowId).catch(() => {});
  return true;
}

function evaluateCondition(cond: AutomationWorkflow["condition"], payload: Record<string, any>): boolean {
  if (!cond || !cond.variable) return true;
  const val = payload[cond.variable];
  if (cond.operator === "truthy") return Boolean(val);
  if (cond.operator === "equals") return String(val ?? "") === String(cond.value ?? "");
  if (cond.operator === "contains") return String(val ?? "").toLowerCase().includes(String(cond.value ?? "").toLowerCase());
  return true;
}

export async function executeAutomationWorkflow(
  workflowId: string,
  triggeredBy: "schedule" | "manual" | "webhook",
  triggerPayload: Record<string, any> = {}
): Promise<AutomationRunLog> {
  const gotLease = await acquireWorkflowLease(workflowId, 120_000);
  if (!gotLease) {
    throw new Error("Workflow execution already locked by an active worker instance.");
  }

  try {
    const all = await hydrateAuteAutomations();
    const wf = all.find((w) => w.id === workflowId) || workflowCache.get(workflowId);
    if (!wf) throw new Error("Workflow not found.");

    // Double-check due status when triggered by scheduler to avoid multi-instance duplicate runs
    const now = Date.now();
    if (triggeredBy === "schedule") {
      if (wf.status !== "active" || wf.triggerType === "webhook") {
        throw new Error(`Workflow is no longer active (${wf.status}).`);
      }
      if (typeof wf.nextRunAt === "number" && wf.nextRunAt > now + 1000) {
        throw new Error("Workflow nextRunAt was already advanced by another worker.");
      }
    }

    const startedAt = Date.now();
    const runId = `run_${crypto.randomBytes(6).toString("hex")}`;

    if (!evaluateCondition(wf.condition, triggerPayload)) {
      const skippedLog: AutomationRunLog = {
        runId,
        triggeredBy,
        startedAt,
        completedAt: Date.now(),
        status: "succeeded",
        stepCount: 0,
        summary: `Condition "${wf.condition?.variable}" not met; skipped execution cleanly.`,
      };
      wf.logs.unshift(skippedLog);
      if (wf.logs.length > 30) wf.logs = wf.logs.slice(0, 30);
      wf.lastRunAt = startedAt;
      wf.updatedAt = Date.now();
      if (wf.triggerType === "one_time") {
        wf.status = "completed";
        wf.nextRunAt = undefined;
      } else if (wf.status === "active") {
        wf.nextRunAt = computeNextRunAt(wf, Date.now());
      }
      await persistWorkflow(wf);
      await insertWorkflowRunEnvelope({
        id: runId,
        workflowId: wf.id,
        userId: wf.userId,
        triggerSource: triggeredBy,
        status: skippedLog.status,
        startedAt,
        completedAt: skippedLog.completedAt,
        stepsExecuted: 0,
        stepResults: [],
      }).catch(() => {});
      return skippedLog;
    }

    if (!registeredExecutor) {
      const failLog: AutomationRunLog = {
        runId,
        triggeredBy,
        startedAt,
        completedAt: Date.now(),
        status: "failed",
        stepCount: 0,
        summary: "Automation executor not initialized.",
        error: "Executor unavailable.",
      };
      wf.logs.unshift(failLog);
      wf.lastRunAt = startedAt;
      wf.updatedAt = Date.now();
      if (wf.triggerType === "one_time") {
        wf.status = "failed";
        wf.nextRunAt = undefined;
      }
      await persistWorkflow(wf);
      await insertWorkflowRunEnvelope({
        id: runId,
        workflowId: wf.id,
        userId: wf.userId,
        triggerSource: triggeredBy,
        status: "failed",
        startedAt,
        completedAt: failLog.completedAt,
        stepsExecuted: 0,
        error: failLog.error,
        stepResults: [],
      }).catch(() => {});
      return failLog;
    }

    await hydrateUserPermissionPolicy(wf.userId, true).catch(() => {});

    let outcome: Awaited<ReturnType<PlanExecutorFn>>;
    try {
      outcome = await registeredExecutor({
        steps: wf.steps,
        userId: wf.userId,
        preAuthorizedMutations: wf.preAuthorizedMutations,
      });
    } catch (execErr: any) {
      outcome = {
        success: false,
        summary: "Workflow execution threw an unexpected error.",
        error: execErr?.message || String(execErr),
        stepsExecuted: 0,
      };
    }

    // Never mark a workflow succeeded if steps were not actually executed or executor failed
    const stepsExecuted = outcome.stepsExecuted ?? (outcome.success ? wf.steps.length : 0);
    const verifiedSuccess = Boolean(outcome.success) && (wf.steps.length === 0 || stepsExecuted > 0);

    const runLog: AutomationRunLog = {
      runId,
      triggeredBy,
      startedAt,
      completedAt: Date.now(),
      status: outcome.requiresConfirmation
        ? "awaiting_confirmation"
        : verifiedSuccess
        ? "succeeded"
        : "failed",
      stepCount: stepsExecuted,
      summary: verifiedSuccess
        ? outcome.summary
        : outcome.summary || "Workflow execution did not complete.",
      error: outcome.error || (!verifiedSuccess && !outcome.requiresConfirmation ? "Steps did not execute cleanly." : undefined),
      stepResults: outcome.stepResults,
    };

    wf.logs.unshift(runLog);
    if (wf.logs.length > 30) wf.logs = wf.logs.slice(0, 30);
    wf.lastRunAt = startedAt;
    wf.runCount += 1;
    wf.updatedAt = Date.now();

    if (outcome.requiresConfirmation) {
      wf.status = "paused";
      wf.nextRunAt = undefined;
    } else if (wf.triggerType === "one_time" || (wf.maxRuns && wf.runCount >= wf.maxRuns)) {
      wf.status = verifiedSuccess ? "completed" : "failed";
      wf.nextRunAt = undefined;
    } else if (wf.status === "active") {
      wf.nextRunAt = computeNextRunAt(wf, Date.now());
    }

    await persistWorkflow(wf);
    await insertWorkflowRunEnvelope({
      id: runId,
      workflowId: wf.id,
      userId: wf.userId,
      triggerSource: triggeredBy,
      status: runLog.status,
      startedAt,
      completedAt: runLog.completedAt,
      stepsExecuted,
      error: runLog.error,
      stepResults: outcome.stepResults || [],
    }).catch(() => {});
    if (wf.userId && wf.userId !== "anonymous" && !outcome.requiresConfirmation) {
      emitBackendNotificationSafe({
        userId: wf.userId,
        eventId: `aute_wf_${runId}`,
        category: "tasks",
        eventType: verifiedSuccess ? "scheduled_task_completed" : "task_failed",
        title: verifiedSuccess ? "Scheduled task completed" : "Task failed",
        body: verifiedSuccess
          ? `${wf.name || "Automation"}: ${(runLog.summary || "Completed successfully.").slice(0, 120)}`
          : `${wf.name || "Automation"}: ${(runLog.error || runLog.summary || "Execution failed.").slice(0, 120)}`,
        deepLink: "/",
        metadata: { workflowId: wf.id, runId, triggeredBy },
      });
    }
    return runLog;
  } finally {
    await releaseWorkflowLease(workflowId).catch(() => {});
  }
}

export async function handleAutomationWebhook(
  workflowId: string,
  providedSecret: string,
  payload: Record<string, any>
): Promise<{ status: number; body: Record<string, any> }> {
  const all = await hydrateAuteAutomations();
  const wf = all.find((w) => w.id === workflowId);
  if (!wf) return { status: 404, body: { error: "Automation workflow not found." } };
  if (wf.status !== "active") {
    return { status: 409, body: { error: `Workflow is ${wf.status}. Resume it before triggering.` } };
  }
  if (wf.webhookSecret) {
    const a = Buffer.from(wf.webhookSecret, "utf8");
    const b = Buffer.from(String(providedSecret || ""), "utf8");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { status: 401, body: { error: "Invalid webhook secret." } };
    }
  }
  const log = await executeAutomationWorkflow(wf.id, "webhook", payload || {});
  return { status: 200, body: { success: log.status === "succeeded", runLog: log } };
}

export async function runDueAuteAutomationsTick(): Promise<number> {
  if (schedulerTickBusy) return 0;
  schedulerTickBusy = true;
  let executedCount = 0;
  try {
    const now = Date.now();
    const all = await hydrateAuteAutomations();
    const due = all.filter(
      (w) =>
        w.status === "active" &&
        w.triggerType !== "webhook" &&
        typeof w.nextRunAt === "number" &&
        w.nextRunAt <= now
    );
    for (const wf of due) {
      try {
        await executeAutomationWorkflow(wf.id, "schedule");
        executedCount++;
      } catch (err: any) {
        if (!String(err?.message || "").includes("locked by an active worker")) {
          console.warn(`[AUTE Automation] Run notice for ${wf.id}:`, err?.message || err);
        }
      }
    }
    return executedCount;
  } finally {
    schedulerTickBusy = false;
  }
}

export function startAutomationScheduler(): void {
  if (schedulerHandle) return;
  schedulerHandle = setInterval(() => {
    runDueAuteAutomationsTick().catch((err) => {
      console.warn("[AUTE Automation] Scheduler tick error:", err?.message || err);
    });
  }, 15_000);
  if (typeof schedulerHandle.unref === "function") {
    schedulerHandle.unref();
  }
  setAuteAutomationSchedulerRunning(true);
}

export function createAutomationAuteTools(): AuteToolDefinition[] {
  const createWorkflowTool: AuteToolDefinition = {
    id: "automation_create_workflow",
    name: "automation_create_workflow",
    displayName: "Create Scheduled or Webhook Automation Workflow",
    description:
      "Create a persistent server-side automation workflow running AUTE tool steps on a one-time, interval, daily, or webhook trigger. External write steps require explicit pre-authorization.",
    category: "automation",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        triggerType: { type: "string", enum: ["one_time", "interval", "daily", "webhook"] },
        intervalMs: { type: "number" },
        runAt: { type: "number" },
        steps: { type: "array", items: { type: "object" } },
      },
      required: ["name", "triggerType", "steps"],
    },
    requiredPermissions: ["automation:write"],
    authRequirement: "firebase_user",
    timeoutMs: 12_000,
    retryPolicy: { maxRetries: 0, initialDelayMs: 100, backoffMultiplier: 1 },
    errorHandling: { strategy: "ask_confirmation" },
    requiresConfirmation: true,
    sourceType: "builtin",
    keywords: ["schedule", "automation", "workflow", "recurring", "cron", "webhook"],
    getAvailability: (ctx) => {
      if (!ctx.isAuthenticated) return { status: "requires_auth", reason: "Sign in required to create automations." };
      const policy = getUserPermissionPolicy(ctx.userId, true);
      if (policy.deniedTools.includes("automation_create_workflow")) {
        return { status: "disabled", reason: "Automation creation disabled in user policy." };
      }
      return { status: "available" };
    },
    handler: async (args, ctx): Promise<AuteToolHandlerResult> => {
      const wf = await createAutomationWorkflowAsync({
        userId: ctx.userId,
        name: String(args.name || "Untitled Workflow"),
        triggerType: args.triggerType || "one_time",
        intervalMs: args.intervalMs,
        runAt: args.runAt,
        steps: Array.isArray(args.steps) ? args.steps : [],
        preAuthorizedMutations: false,
      });
      return { success: true, data: { workflow: wf } };
    },
  };

  const manageWorkflowTool: AuteToolDefinition = {
    id: "automation_manage_workflow",
    name: "automation_manage_workflow",
    displayName: "List, Pause, Resume or Cancel Automations",
    description: "Inspect user automation workflows and execution logs, or pause/resume/cancel a workflow.",
    category: "automation",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "pause", "resume", "cancel"], default: "list" },
        workflowId: { type: "string" },
      },
      required: ["action"],
    },
    requiredPermissions: ["automation:write"],
    authRequirement: "firebase_user",
    timeoutMs: 8_000,
    retryPolicy: { maxRetries: 0, initialDelayMs: 100, backoffMultiplier: 1 },
    errorHandling: { strategy: "fail_loudly" },
    isReadOnly: true,
    sourceType: "builtin",
    keywords: ["list automations", "pause workflow", "resume workflow", "automation status"],
    handler: async (args, ctx): Promise<AuteToolHandlerResult> => {
      const act = String(args.action || "list");
      if (act === "list") {
        return { success: true, data: { workflows: await listUserAutomationsAsync(ctx.userId) } };
      }
      if (!args.workflowId) {
        return { success: false, error: "workflowId is required." };
      }
      const nextStatus: AutomationStatus =
        act === "pause" ? "paused" : act === "resume" ? "active" : "cancelled";
      const updated = await updateAutomationStatusAsync(ctx.userId, String(args.workflowId), nextStatus);
      if (!updated) return { success: false, error: "Workflow not found." };
      return { success: true, data: { workflow: updated } };
    },
  };

  return [createWorkflowTool, manageWorkflowTool];
}
