import crypto from "crypto";
import type {
  AuteTimelineStateLabel,
  AuteToolContext,
  AuteToolDefinition,
  AuteToolHandlerResult,
  AuteToolResult,
} from "../../types/aute.js";
import {
  getCachedIdempotentToolResult,
  storeIdempotentToolResult,
} from "../amai/runStore.js";
import { AuteActivityTracker } from "./activityTracker.js";
import { recordAuteAuditEvent } from "./auditLogger.js";
import { toolErrorRecovery } from "./errorRecovery.js";
import { toolPermissionManager } from "./permissionManager.js";
import { toolResultProcessor } from "./resultProcessor.js";
import { redactSensitiveData, validateJsonSchema } from "./schemaValidator.js";
import { globalToolRegistry, AuteToolRegistry } from "./toolRegistry.js";

function inferRunningLabel(tool: AuteToolDefinition): AuteTimelineStateLabel {
  if (tool.id === "web_search") return "Searching the web";
  if (tool.id === "open_webpage" || tool.id === "extract_page_info") return "Opening website";
  if (tool.id === "deep_research") return "Searching sources";
  if (tool.category === "workspace") {
    return tool.name.includes("read") || tool.name.includes("list") || tool.name.includes("search")
      ? "Reading files"
      : "Running command";
  }
  if (tool.sourceType === "plugin" || tool.sourceType === "mcp" || tool.sourceType === "browser") {
    return "Executing plugin";
  }
  return "Processing results";
}

function summarizeArgsForTrace(args: Record<string, any>): Record<string, any> {
  const redacted = redactSensitiveData(args || {});
  if (!redacted || typeof redacted !== "object") return {};
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(redacted)) {
    if (typeof v === "string" && v.length > 260) {
      out[k] = `${v.slice(0, 260)}... [${v.length} chars]`;
    } else if (Array.isArray(v) && v.length > 15) {
      out[k] = [...v.slice(0, 15), `... (+${v.length - 15} more)`];
    } else {
      out[k] = v;
    }
  }
  return out;
}

async function runWithTimeout<T>(
  fn: () => Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<T> {
  if (signal?.aborted) {
    throw new Error("Execution aborted by user.");
  }

  return await new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(`Tool execution timed out after ${timeoutMs}ms.`));
    }, Math.max(500, timeoutMs));

    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error("Execution aborted by user."));
    };

    signal?.addEventListener("abort", onAbort, { once: true });

    fn()
      .then((res) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        resolve(res);
      })
      .catch((err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        reject(err);
      });
  });
}

export class ToolExecutionEngine {
  constructor(private registry: AuteToolRegistry = globalToolRegistry) {}

  async execute(params: {
    toolNameOrId: string;
    args: Record<string, any>;
    ctx: AuteToolContext;
    confirmationToken?: string;
    idempotencyKey?: string;
    callId?: string;
    tracker?: AuteActivityTracker;
  }): Promise<AuteToolResult> {
    const startedAt = Date.now();
    const callId = params.callId || `call_${crypto.randomBytes(6).toString("hex")}`;
    const tool = this.registry.get(params.toolNameOrId, params.ctx.isAuthenticated ? params.ctx.userId : undefined);
    const effectiveIdempotencyKey = params.idempotencyKey || params.ctx.idempotencyKey;

    if (!tool) {
      const completedAt = Date.now();
      return {
        callId,
        toolId: params.toolNameOrId,
        toolName: params.toolNameOrId,
        success: false,
        handlerExecuted: false,
        error: `Unknown tool "${params.toolNameOrId}".`,
        errorCode: "TOOL_NOT_FOUND",
        durationMs: Math.max(1, completedAt - startedAt),
        attempts: 0,
        startedAt,
        completedAt,
      };
    }

    const rawArgs: Record<string, any> =
      params.args && typeof params.args === "object" && !Array.isArray(params.args)
        ? { ...params.args }
        : {};

    // Normalize common parameter aliases emitted by fast LLM tiers before strict schema validation
    if (tool.name === "web_search") {
      if (typeof rawArgs.query !== "string" || !rawArgs.query.trim()) {
        const aliasVal =
          rawArgs.q ??
          rawArgs.searchQuery ??
          rawArgs.search_query ??
          rawArgs.keywords ??
          rawArgs.question ??
          rawArgs.topic ??
          rawArgs.prompt ??
          (Array.isArray(rawArgs.queries) && rawArgs.queries[0] ? rawArgs.queries[0] : undefined);
        if (typeof aliasVal === "string" && aliasVal.trim()) {
          rawArgs.query = aliasVal.trim();
        }
      } else {
        rawArgs.query = rawArgs.query.trim();
      }
    } else if (tool.name === "open_webpage") {
      if (typeof rawArgs.url !== "string" || !rawArgs.url.trim()) {
        const aliasUrl = rawArgs.href ?? rawArgs.link ?? rawArgs.uri ?? rawArgs.pageUrl;
        if (typeof aliasUrl === "string" && aliasUrl.trim()) {
          rawArgs.url = aliasUrl.trim();
        }
      } else {
        rawArgs.url = rawArgs.url.trim();
      }
    } else if (tool.name === "vision_analyze_image") {
      if (typeof rawArgs.imageDataUrl !== "string" || !rawArgs.imageDataUrl.trim()) {
        const aliasImg = rawArgs.image ?? rawArgs.dataUrl ?? rawArgs.imageUrl ?? rawArgs.image_url;
        if (typeof aliasImg === "string" && aliasImg.trim()) {
          rawArgs.imageDataUrl = aliasImg.trim();
        }
      }
    }

    const argsSummary = summarizeArgsForTrace(rawArgs);
    const traceId = `exec_${callId}`;
    const runningLabel = inferRunningLabel(tool);

    if (params.ctx.signal?.aborted) {
      const completedAt = Date.now();
      return {
        callId,
        toolId: tool.id,
        toolName: tool.name,
        success: false,
        handlerExecuted: false,
        argsSummary,
        error: "Execution aborted by user.",
        errorCode: "CANCELLED",
        durationMs: Math.max(1, completedAt - startedAt),
        attempts: 0,
        startedAt,
        completedAt,
      };
    }

    params.tracker?.start({
      id: traceId,
      stateLabel: runningLabel,
      title: tool.displayName,
      description: tool.description,
      toolId: tool.id,
      toolName: tool.name,
      attempt: 1,
      details: { args: argsSummary },
    });

    // 1. Validate input schema
    const validation = validateJsonSchema(rawArgs, tool.inputSchema, "args");
    if (!validation.valid) {
      const errMsg = `Invalid input arguments for "${tool.displayName}": ${validation.errors.join("; ")}`;
      params.tracker?.fail(traceId, errMsg, { details: { args: argsSummary, errorCode: "INPUT_VALIDATION_FAILED" } });
      recordAuteAuditEvent({
        userId: params.ctx.userId,
        toolId: tool.id,
        toolName: tool.name,
        sourceType: tool.sourceType,
        status: "failed",
        argsSummary,
        error: errMsg,
      });
      const completedAt = Date.now();
      return {
        callId,
        toolId: tool.id,
        toolName: tool.name,
        success: false,
        handlerExecuted: false,
        argsSummary,
        error: errMsg,
        errorCode: "INPUT_VALIDATION_FAILED",
        durationMs: Math.max(1, completedAt - startedAt),
        attempts: 0,
        startedAt,
        completedAt,
      };
    }

    const sanitizedArgs = validation.sanitized;
    const cleanArgsSummary = summarizeArgsForTrace(sanitizedArgs);

    // 2. Check availability (runtime / credentials)
    const availability = await this.registry.resolveAvailability(tool, params.ctx);
    if (availability.status === "unavailable" || availability.status === "requires_auth") {
      const errMsg = availability.reason || `${tool.displayName} is ${availability.status}.`;
      const errorCode = availability.status === "requires_auth" ? "AUTH_REQUIRED" : "TOOL_UNAVAILABLE";
      params.tracker?.fail(traceId, errMsg, { details: { args: cleanArgsSummary, errorCode } });
      recordAuteAuditEvent({
        userId: params.ctx.userId,
        toolId: tool.id,
        toolName: tool.name,
        sourceType: tool.sourceType,
        status: "denied",
        argsSummary: cleanArgsSummary,
        error: errMsg,
      });
      const completedAt = Date.now();
      return {
        callId,
        toolId: tool.id,
        toolName: tool.name,
        success: false,
        handlerExecuted: false,
        argsSummary: cleanArgsSummary,
        error: errMsg,
        errorCode,
        durationMs: Math.max(1, completedAt - startedAt),
        attempts: 0,
        startedAt,
        completedAt,
      };
    }

    // 3. Enforce permissions & persistent confirmation tokens
    const perm = await toolPermissionManager.evaluateAsync(
      tool,
      sanitizedArgs,
      params.ctx,
      params.confirmationToken
    );

    if (!perm.allowed) {
      if (perm.requiresConfirmation) {
        params.tracker?.requireApproval(traceId, perm.reason || "Explicit user approval required.", {
          details: { args: cleanArgsSummary, confirmationToken: perm.confirmationToken },
        });
      } else {
        params.tracker?.fail(traceId, perm.reason || "Permission denied.", {
          details: { args: cleanArgsSummary, errorCode: "PERMISSION_DENIED" },
        });
      }
      recordAuteAuditEvent({
        userId: params.ctx.userId,
        toolId: tool.id,
        toolName: tool.name,
        sourceType: tool.sourceType,
        status: perm.requiresConfirmation ? "confirmation_required" : "denied",
        argsSummary: cleanArgsSummary,
        error: perm.reason,
      });
      const completedAt = Date.now();
      return {
        callId,
        toolId: tool.id,
        toolName: tool.name,
        success: false,
        handlerExecuted: false,
        argsSummary: cleanArgsSummary,
        error: perm.reason || "Permission denied.",
        errorCode: perm.requiresConfirmation ? "CONFIRMATION_REQUIRED" : "PERMISSION_DENIED",
        requiresConfirmation: perm.requiresConfirmation,
        confirmationToken: perm.confirmationToken,
        durationMs: Math.max(1, completedAt - startedAt),
        attempts: 0,
        startedAt,
        completedAt,
      };
    }

    // 3.5 Deduplicate non-read-only side effects when idempotencyKey is supplied
    if (!tool.isReadOnly && effectiveIdempotencyKey) {
      const replayed = await getCachedIdempotentToolResult(
        params.ctx.userId,
        effectiveIdempotencyKey,
        tool.id,
        sanitizedArgs
      );
      if (replayed) {
        params.tracker?.complete(traceId, {
          resultSummary: "Reused verified idempotent result (skipped duplicate side-effect).",
          details: { idempotentReplay: true, args: cleanArgsSummary },
        });
        return {
          ...replayed,
          callId,
          idempotentReplay: true,
        };
      }
    }

    // 4. Execute with real handler, timeout enforcement, and bounded retry policy
    const maxAttempts = 1 + Math.max(0, tool.retryPolicy?.maxRetries ?? 0);
    let lastHandlerResult: AuteToolHandlerResult = {
      success: false,
      error: "Tool execution did not produce a result.",
    };
    let attemptsMade = 0;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (params.ctx.signal?.aborted) {
        lastHandlerResult = {
          success: false,
          error: "Execution aborted by user.",
          errorCode: "CANCELLED",
        };
        break;
      }

      attemptsMade = attempt;
      if (attempt > 1) {
        params.tracker?.start({
          id: traceId,
          stateLabel: runningLabel,
          title: tool.displayName,
          description: `Retrying (attempt ${attempt}/${maxAttempts})`,
          toolId: tool.id,
          toolName: tool.name,
          attempt,
        });
      }

      try {
        const res = await runWithTimeout(
          () => tool.handler(sanitizedArgs, params.ctx),
          tool.timeoutMs || 20_000,
          params.ctx.signal
        );
        lastHandlerResult = res;

        if (res.success) {
          break;
        }

        const errStr = res.error || "Unknown tool failure";
        const canRetry =
          !res.requiresConfirmation &&
          attempt < maxAttempts &&
          toolErrorRecovery.isTransientError(errStr, tool.retryPolicy, res.retryable);

        if (!canRetry) {
          break;
        }

        const delayMs = toolErrorRecovery.getRetryDelayMs(attempt, tool.retryPolicy);
        await toolErrorRecovery.waitWithAbort(delayMs, params.ctx.signal);
      } catch (err: any) {
        const errStr = err?.message || String(err);
        const isAborted = Boolean(params.ctx.signal?.aborted) || errStr.includes("aborted");
        lastHandlerResult = {
          success: false,
          error: errStr,
          errorCode: isAborted ? "CANCELLED" : errStr.includes("timed out") ? "TIMEOUT" : "RUNTIME_ERROR",
        };
        const canRetry =
          !isAborted &&
          attempt < maxAttempts &&
          toolErrorRecovery.isTransientError(errStr, tool.retryPolicy);

        if (!canRetry) {
          break;
        }

        const delayMs = toolErrorRecovery.getRetryDelayMs(attempt, tool.retryPolicy);
        try {
          await toolErrorRecovery.waitWithAbort(delayMs, params.ctx.signal);
        } catch (abortErr: any) {
          lastHandlerResult = {
            success: false,
            error: abortErr?.message || "Execution aborted.",
            errorCode: "CANCELLED",
          };
          break;
        }
      }
    }

    const completedAt = Date.now();
    const processed = toolResultProcessor.process({
      callId,
      tool,
      handlerResult: lastHandlerResult,
      startedAt,
      completedAt,
      attempts: attemptsMade,
      confirmationToken: lastHandlerResult.requiresConfirmation
        ? perm.confirmationToken
        : undefined,
      handlerExecuted: attemptsMade > 0,
      argsSummary: cleanArgsSummary,
    });

    if (processed.success) {
      if (!tool.isReadOnly && effectiveIdempotencyKey) {
        await storeIdempotentToolResult(
          params.ctx.userId,
          effectiveIdempotencyKey,
          tool.id,
          sanitizedArgs,
          processed
        );
      }
      params.tracker?.complete(traceId, {
        details: {
          attempts: attemptsMade,
          args: cleanArgsSummary,
          sourcesCount: processed.sources?.length || 0,
          artifactsCount: processed.artifacts?.length || 0,
        },
      });
      recordAuteAuditEvent({
        userId: params.ctx.userId,
        toolId: tool.id,
        toolName: tool.name,
        sourceType: tool.sourceType,
        status: "succeeded",
        durationMs: processed.durationMs,
        argsSummary: cleanArgsSummary,
      });
    } else if (processed.errorCode === "CANCELLED") {
      params.tracker?.cancel(traceId, processed.error || "Execution cancelled by user.", {
        details: { attempts: attemptsMade, args: cleanArgsSummary },
      });
      recordAuteAuditEvent({
        userId: params.ctx.userId,
        toolId: tool.id,
        toolName: tool.name,
        sourceType: tool.sourceType,
        status: "failed",
        durationMs: processed.durationMs,
        argsSummary: cleanArgsSummary,
        error: processed.error,
      });
    } else if (processed.requiresConfirmation) {
      params.tracker?.requireApproval(traceId, processed.error || "Approval required.", {
        details: { attempts: attemptsMade, args: cleanArgsSummary },
      });
      recordAuteAuditEvent({
        userId: params.ctx.userId,
        toolId: tool.id,
        toolName: tool.name,
        sourceType: tool.sourceType,
        status: "confirmation_required",
        durationMs: processed.durationMs,
        argsSummary: cleanArgsSummary,
        error: processed.error,
      });
    } else {
      params.tracker?.fail(traceId, processed.error || "Execution failed.", {
        details: { attempts: attemptsMade, args: cleanArgsSummary, errorCode: processed.errorCode },
      });
      recordAuteAuditEvent({
        userId: params.ctx.userId,
        toolId: tool.id,
        toolName: tool.name,
        sourceType: tool.sourceType,
        status: "failed",
        durationMs: processed.durationMs,
        argsSummary: cleanArgsSummary,
        error: processed.error,
      });
    }

    return processed;
  }
}

export const toolExecutionEngine = new ToolExecutionEngine();
