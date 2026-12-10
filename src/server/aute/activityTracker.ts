import type { AuteExecutionTraceEvent, AuteTimelineStateLabel } from "../../types/aute.ts";
import { redactSensitiveData } from "./schemaValidator.ts";

export class AuteActivityTracker {
  private events: AuteExecutionTraceEvent[] = [];
  private listener?: (event: AuteExecutionTraceEvent) => void;

  constructor(onEvent?: (event: AuteExecutionTraceEvent) => void) {
    this.listener = onEvent;
  }

  start(params: {
    id?: string;
    stepId?: string;
    agentId?: AuteExecutionTraceEvent["agentId"];
    agentName?: string;
    stage?: string;
    progress?: number;
    resultSummary?: string;
    stateLabel: AuteTimelineStateLabel;
    title: string;
    description?: string;
    toolId?: string;
    toolName?: string;
    attempt?: number;
    details?: Record<string, any>;
  }): AuteExecutionTraceEvent {
    const now = Date.now();
    const id =
      params.id ||
      `aute_${now}_${Math.random().toString(36).slice(2, 8)}`;

    const existing = this.events.find((e) => e.id === id);
    if (existing) {
      existing.stateLabel = params.stateLabel;
      existing.title = params.title;
      if (params.agentId !== undefined) existing.agentId = params.agentId;
      if (params.agentName !== undefined) existing.agentName = params.agentName;
      if (params.stage !== undefined) existing.stage = params.stage;
      if (params.progress !== undefined) existing.progress = params.progress;
      if (params.resultSummary !== undefined) existing.resultSummary = params.resultSummary;
      if (params.description !== undefined) existing.description = params.description;
      if (params.attempt !== undefined) existing.attempt = params.attempt;
      if (params.details !== undefined) {
        existing.details = redactSensitiveData(params.details);
      }
      existing.status = "running";
      this.listener?.(existing);
      return existing;
    }

    const event: AuteExecutionTraceEvent = {
      id,
      stepId: params.stepId,
      agentId: params.agentId,
      agentName: params.agentName,
      stage: params.stage,
      progress: params.progress,
      resultSummary: params.resultSummary,
      stateLabel: params.stateLabel,
      title: params.title,
      description: params.description,
      toolId: params.toolId,
      toolName: params.toolName,
      status: "running",
      startTime: now,
      attempt: params.attempt,
      details: params.details ? redactSensitiveData(params.details) : undefined,
    };

    this.events.push(event);
    this.listener?.(event);
    return event;
  }

  complete(
    id: string,
    updates?: {
      stateLabel?: AuteTimelineStateLabel;
      title?: string;
      description?: string;
      progress?: number;
      resultSummary?: string;
      details?: Record<string, any>;
    }
  ): AuteExecutionTraceEvent | undefined {
    const ev = this.events.find((e) => e.id === id);
    if (!ev) return undefined;
    const now = Date.now();
    ev.status = "completed";
    ev.endTime = now;
    ev.durationMs = Math.max(1, now - ev.startTime);
    if (updates?.stateLabel) ev.stateLabel = updates.stateLabel;
    if (updates?.title) ev.title = updates.title;
    if (updates?.description !== undefined) ev.description = updates.description;
    if (updates?.progress !== undefined) ev.progress = updates.progress;
    if (updates?.resultSummary !== undefined) ev.resultSummary = updates.resultSummary;
    if (updates?.details) {
      ev.details = redactSensitiveData({ ...(ev.details || {}), ...updates.details });
    }
    this.listener?.(ev);
    return ev;
  }

  fail(
    id: string,
    errorMessage: string,
    updates?: {
      stateLabel?: AuteTimelineStateLabel;
      title?: string;
      details?: Record<string, any>;
    }
  ): AuteExecutionTraceEvent | undefined {
    const ev = this.events.find((e) => e.id === id);
    if (!ev) return undefined;
    const now = Date.now();
    ev.status = "failed";
    ev.endTime = now;
    ev.durationMs = Math.max(1, now - ev.startTime);
    ev.stateLabel = updates?.stateLabel || "Failed";
    if (updates?.title) ev.title = updates.title;
    ev.error = errorMessage;
    if (updates?.details) {
      ev.details = redactSensitiveData({ ...(ev.details || {}), ...updates.details });
    }
    this.listener?.(ev);
    return ev;
  }

  requireApproval(
    id: string,
    reason: string,
    updates?: { details?: Record<string, any> }
  ): AuteExecutionTraceEvent | undefined {
    const ev = this.events.find((e) => e.id === id);
    if (!ev) return undefined;
    const now = Date.now();
    ev.status = "requires_approval";
    ev.endTime = now;
    ev.durationMs = Math.max(1, now - ev.startTime);
    ev.stateLabel = "Waiting for approval";
    ev.error = reason;
    if (updates?.details) {
      ev.details = redactSensitiveData({ ...(ev.details || {}), ...updates.details });
    }
    this.listener?.(ev);
    return ev;
  }

  cancel(
    id: string,
    reason = "Cancelled by user.",
    updates?: { details?: Record<string, any> }
  ): AuteExecutionTraceEvent | undefined {
    const ev = this.events.find((e) => e.id === id);
    if (!ev) return undefined;
    const now = Date.now();
    ev.status = "cancelled";
    ev.endTime = now;
    ev.durationMs = Math.max(1, now - ev.startTime);
    ev.stateLabel = "Cancelled";
    ev.error = reason;
    if (updates?.details) {
      ev.details = redactSensitiveData({ ...(ev.details || {}), ...updates.details });
    }
    this.listener?.(ev);
    return ev;
  }

  getEvents(): AuteExecutionTraceEvent[] {
    return this.events.map((e) => ({ ...e }));
  }
}
