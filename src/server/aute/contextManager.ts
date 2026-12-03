import crypto from "crypto";
import type { AuteAgentCheckpoint } from "../../types/aute.ts";

export class AuteContextManager {
  public readonly runId: string;
  public readonly startedAt: number;
  public readonly maxIterations: number;
  public readonly maxWallClockMs: number;
  public readonly maxRepeatedCallSignature: number;

  private iteration = 0;
  private variables: Record<string, any> = {};
  private completedStepIds: string[] = [];
  private checkpoints: AuteAgentCheckpoint[] = [];
  private callSignatures = new Map<string, number>();

  constructor(options?: {
    runId?: string;
    maxIterations?: number;
    maxWallClockMs?: number;
    maxRepeatedCallSignature?: number;
    initialVariables?: Record<string, any>;
  }) {
    this.runId = options?.runId || `run_${crypto.randomBytes(8).toString("hex")}`;
    this.startedAt = Date.now();
    this.maxIterations = options?.maxIterations ?? 8;
    this.maxWallClockMs = options?.maxWallClockMs ?? 120_000;
    this.maxRepeatedCallSignature = options?.maxRepeatedCallSignature ?? 2;
    this.variables = { ...(options?.initialVariables || {}) };
  }

  incrementIteration(): number {
    this.iteration += 1;
    return this.iteration;
  }

  getIteration(): number {
    return this.iteration;
  }

  checkBudget(signal?: AbortSignal): { ok: boolean; reason?: string } {
    if (signal?.aborted) {
      return { ok: false, reason: "Execution aborted by user." };
    }
    if (this.iteration > this.maxIterations) {
      return { ok: false, reason: `Reached maximum agent iterations (${this.maxIterations}).` };
    }
    if (Date.now() - this.startedAt > this.maxWallClockMs) {
      return {
        ok: false,
        reason: `Exceeded maximum execution wall-clock budget (${Math.round(this.maxWallClockMs / 1000)}s).`,
      };
    }
    return { ok: true };
  }

  recordAndCheckDuplicateCall(toolName: string, args: Record<string, any>): boolean {
    const signature = crypto
      .createHash("sha256")
      .update(`${toolName}:${JSON.stringify(args || {})}`)
      .digest("hex");
    const count = (this.callSignatures.get(signature) || 0) + 1;
    this.callSignatures.set(signature, count);
    return count > this.maxRepeatedCallSignature;
  }

  setVariable(key: string, value: any): void {
    this.variables[key] = value;
  }

  getVariable(key: string): any {
    return this.variables[key];
  }

  getVariables(): Record<string, any> {
    return { ...this.variables };
  }

  /**
   * Resolves template expressions like "$step1.spreadsheetId" inside arguments from stored context variables.
   */
  resolveReferences(input: any): any {
    if (typeof input === "string") {
      if (input.startsWith("$") && input.length > 1) {
        const pathParts = input.slice(1).split(".");
        let cursor: any = this.variables;
        for (const part of pathParts) {
          if (cursor && typeof cursor === "object" && part in cursor) {
            cursor = cursor[part];
          } else {
            return input;
          }
        }
        return cursor;
      }
      return input.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (match, expr) => {
        const pathParts = String(expr).split(".");
        let cursor: any = this.variables;
        for (const part of pathParts) {
          if (cursor && typeof cursor === "object" && part in cursor) {
            cursor = cursor[part];
          } else {
            return match;
          }
        }
        return typeof cursor === "string" ? cursor : JSON.stringify(cursor);
      });
    }
    if (Array.isArray(input)) {
      return input.map((item) => this.resolveReferences(item));
    }
    if (input && typeof input === "object") {
      const out: Record<string, any> = {};
      for (const [k, v] of Object.entries(input)) {
        out[k] = this.resolveReferences(v);
      }
      return out;
    }
    return input;
  }

  markStepCompleted(stepId: string, resultData?: any): void {
    if (!this.completedStepIds.includes(stepId)) {
      this.completedStepIds.push(stepId);
    }
    if (resultData !== undefined) {
      this.variables[stepId] = resultData;
    }
  }

  saveCheckpoint(): AuteAgentCheckpoint {
    const cp: AuteAgentCheckpoint = {
      runId: this.runId,
      iteration: this.iteration,
      timestamp: Date.now(),
      completedStepIds: [...this.completedStepIds],
      variables: { ...this.variables },
    };
    this.checkpoints.push(cp);
    return cp;
  }

  getCheckpoints(): AuteAgentCheckpoint[] {
    return [...this.checkpoints];
  }
}
