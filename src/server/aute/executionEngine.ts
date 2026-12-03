import crypto from "crypto";
import type {
  AuteTimelineStateLabel,
  AuteToolContext,
  AuteToolDefinition,
  AuteToolHandlerResult,
  AuteToolResult,
} from "../../types/aute.ts";
import { AuteActivityTracker } from "./activityTracker.ts";
import { recordAuteAuditEvent } from "./auditLogger.ts";
import { toolErrorRecovery } from "./errorRecovery.ts";
import { toolPermissionManager } from "./permissionManager.ts";
import { toolResultProcessor } from "./resultProcessor.ts";
import { redactSensitiveData, validateJsonSchema } from "./schemaValidator.ts";
import { globalToolRegistry, AuteToolRegistry } from "./toolRegistry.ts";

function inferRunningLabel(tool: AuteToolDefinition): AuteTimelineStateLabel {
  if (tool.id === "web_search") return "Searching the web";
  if (tool.id === "open_webpage" || tool.id === "extract_page_info") return "Opening website";
  if (tool.id === "deep_research") return "Searching sources";
  if (tool.category === "workspace") {
    return tool.name.includes("read") || tool.name.includes("list") ? "Reading files" : "Running command";
  }
  if (tool.sourceType === "plugin" || tool.sourceType === "mcp" || tool.sourceType === "browser") {
    return "Executing plugin";
  }
  return "Processing results";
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
    callId?: string;
    tracker?: AuteActivityTracker;
  }): Promise<AuteToolResult> {
    const startedAt = Date.now();
    const callId = params.callId || `call_${crypto.randomBytes(6).toString("hex")}`;
    const tool = this.registry.get(params.toolNameOrId, params.ctx.isAuthenticated ? params.ctx.userId : undefined);

    if (!tool) {
      const completedAt = Date.now();
      return {
        callId,
        toolId: params.toolNameOrId,
        toolName: params.toolNameOrId,
        success: false,
        error: `Unknown tool "${params.toolNameOrId}".`,
        errorCode: "TOOL_NOT_FOUND",
        durationMs: Math.max(1, completedAt - startedAt),
        attempts: 0,
        startedAt,
        completedAt,
      };
    }

    const traceId = `exec_${callId}`;
    const runningLabel = inferRunningLabel(tool);
    params.tracker?.start({
      id: traceId,
      stateLabel: runningLabel,
      title: tool.displayName,
      description: tool.description,
      toolId: tool.id,
      toolName: tool.name,
      attempt: 1,
      details: { args: redactSensitiveData(params.args || {}) },
    });

    // 1. Validate input schema
    const validation = validateJsonSchema(params.args || {}, tool.inputSchema, "args");
    if (!validation.valid) {
      const errMsg = `Invalid input arguments for "${tool.displayName}": ${validation.errors.join("; ")}`;
      params.tracker?.fail(traceId, errMsg);
      recordAuteAuditEvent({
        userId: params.ctx.userId,
        toolId: tool.id,
        toolName: tool.name,
        sourceType: tool.sourceType,
        status: "failed",
        argsSummary: params.args,
        error: errMsg,
      });
      const completedAt = Date.now();
      return {
        callId,
        toolId: tool.id,
        toolName: tool.name,
        success: false,
        error: errMsg,
        errorCode: "INPUT_VALIDATION_FAILED",
        durationMs: Math.max(1, completedAt - startedAt),
        attempts: 0,
        startedAt,
        completedAt,
      };
    }

    const sanitizedArgs = validation.sanitized;

    // 2. Check availability (runtime / credentials)
    const availability = await this.registry.resolveAvailability(tool, params.ctx);
    if (availability.status === "unavailable" || availability.status === "requires_auth") {
      const errMsg = availability.reason || `${tool.displayName} is ${availability.status}.`;
      params.tracker?.fail(traceId, errMsg);
      recordAuteAuditEvent({
        userId: params.ctx.userId,
        toolId: tool.id,
        toolName: tool.name,
        sourceType: tool.sourceType,
        status: "denied",
        argsSummary: sanitizedArgs,
        error: errMsg,
      });
      const completedAt = Date.now();
      return {
        callId,
        toolId: tool.id,
        toolName: tool.name,
        success: false,
        error: errMsg,
        errorCode: availability.status === "requires_auth" ? "AUTH_REQUIRED" : "TOOL_UNAVAILABLE",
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
      params.tracker?.fail(traceId, perm.reason || "Permission denied.");
      recordAuteAuditEvent({
        userId: params.ctx.userId,
        toolId: tool.id,
        toolName: tool.name,
        sourceType: tool.sourceType,
        status: perm.requiresConfirmation ? "confirmation_required" : "denied",
        argsSummary: sanitizedArgs,
        error: perm.reason,
      });
      const completedAt = Date.now();
      return {
        callId,
        toolId: tool.id,
        toolName: tool.name,
        success: false,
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

    // 4. Execute with real handler, timeout enforcement, and bounded retry policy
    const maxAttempts = 1 + Math.max(0, tool.retryPolicy?.maxRetries ?? 0);
    let lastHandlerResult: AuteToolHandlerResult = {
      success: false,
      error: "Tool execution did not produce a result.",
    };
    let attemptsMade = 0;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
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
          attempt < maxAttempts &&
          toolErrorRecovery.isTransientError(errStr, tool.retryPolicy, res.retryable);

        if (!canRetry) {
          break;
        }

        const delayMs = toolErrorRecovery.getRetryDelayMs(attempt, tool.retryPolicy);
        await toolErrorRecovery.waitWithAbort(delayMs, params.ctx.signal);
      } catch (err: any) {
        const errStr = err?.message || String(err);
        lastHandlerResult = {
          success: false,
          error: errStr,
          errorCode: errStr.includes("timed out") ? "TIMEOUT" : "RUNTIME_ERROR",
        };
        const canRetry =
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
            errorCode: "ABORTED",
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
    });

    if (processed.success) {
      params.tracker?.complete(traceId, {
        details: {
          attempts: attemptsMade,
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
        argsSummary: sanitizedArgs,
      });
    } else {
      params.tracker?.fail(traceId, processed.error || "Execution failed.");
      recordAuteAuditEvent({
        userId: params.ctx.userId,
        toolId: tool.id,
        toolName: tool.name,
        sourceType: tool.sourceType,
        status: "failed",
        durationMs: processed.durationMs,
        argsSummary: sanitizedArgs,
        error: processed.error,
      });
    }

    return processed;
  }
}

export const toolExecutionEngine = new ToolExecutionEngine();
