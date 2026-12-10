import type {
  AuteToolDefinition,
  AuteToolHandlerResult,
  AuteToolResult,
} from "../../types/aute.js";
import {
  redactSensitiveData,
  validateJsonSchema,
  wrapUntrustedExternalOutput,
} from "./schemaValidator.js";

export class ToolResultProcessor {
  process(params: {
    callId: string;
    tool: AuteToolDefinition;
    handlerResult: AuteToolHandlerResult;
    startedAt: number;
    completedAt: number;
    attempts: number;
    confirmationToken?: string;
    handlerExecuted?: boolean;
    argsSummary?: Record<string, any>;
  }): AuteToolResult {
    const {
      callId,
      tool,
      handlerResult,
      startedAt,
      completedAt,
      attempts,
      confirmationToken,
      handlerExecuted = true,
      argsSummary,
    } = params;
    const durationMs = Math.max(1, completedAt - startedAt);

    if (!handlerResult.success) {
      return {
        callId,
        toolId: tool.id,
        toolName: tool.name,
        success: false,
        error: handlerResult.error || `Tool ${tool.displayName} failed.`,
        errorCode: handlerResult.errorCode || "EXECUTION_FAILED",
        requiresConfirmation: handlerResult.requiresConfirmation,
        confirmationToken,
        handlerExecuted,
        argsSummary,
        durationMs,
        attempts,
        startedAt,
        completedAt,
      };
    }

    let safeData = redactSensitiveData(handlerResult.data ?? {});
    if (tool.outputSchema && safeData && typeof safeData === "object") {
      const check = validateJsonSchema(safeData, tool.outputSchema, "output");
      if (!check.valid) {
        return {
          callId,
          toolId: tool.id,
          toolName: tool.name,
          success: false,
          error: `Tool "${tool.displayName}" returned invalid output shape: ${check.errors.join("; ")}`,
          errorCode: "OUTPUT_SCHEMA_INVALID",
          handlerExecuted,
          argsSummary,
          durationMs,
          attempts,
          startedAt,
          completedAt,
        };
      }
      safeData = check.sanitized;
    }

    const isExternal =
      handlerResult.untrustedExternal === true ||
      tool.sourceType === "plugin" ||
      tool.sourceType === "mcp" ||
      tool.sourceType === "browser" ||
      tool.category === "web" ||
      tool.category === "research";

    const wrappedOutput = isExternal
      ? wrapUntrustedExternalOutput(`${tool.sourceType}:${tool.name}`, safeData)
      : typeof safeData === "string"
      ? safeData
      : JSON.stringify(safeData, null, 2);

    return {
      callId,
      toolId: tool.id,
      toolName: tool.name,
      success: true,
      data: safeData,
      wrappedOutput,
      handlerExecuted,
      argsSummary,
      durationMs,
      attempts,
      startedAt,
      completedAt,
      sources: handlerResult.sources,
      artifacts: handlerResult.artifacts,
    };
  }
}

export const toolResultProcessor = new ToolResultProcessor();
