import type { AuteRetryPolicy } from "../../types/aute.js";

const DEFAULT_TRANSIENT_PATTERNS = [
  /ECONNRESET/i,
  /ETIMEDOUT/i,
  /EAI_AGAIN/i,
  /ENOTFOUND/i,
  /timeout/i,
  /timed out/i,
  /network/i,
  /fetch failed/i,
  /\b429\b/,
  /\b502\b/,
  /\b503\b/,
  /\b504\b/,
  /rate limit/i,
  /temporarily unavailable/i,
];

const PERMANENT_ERROR_PATTERNS = [
  /unauthorized/i,
  /forbidden/i,
  /permission/i,
  /not connected/i,
  /authentication/i,
  /invalid argument/i,
  /required/i,
  /validation/i,
  /blocked private/i,
  /blocked internal/i,
  /ssrf/i,
  /not found \(404\)/i,
  /\b400\b/,
  /\b401\b/,
  /\b403\b/,
];

export class ToolErrorRecovery {
  isTransientError(errorMessage: string, policy?: AuteRetryPolicy, explicitRetryable?: boolean): boolean {
    if (explicitRetryable === false) return false;
    if (PERMANENT_ERROR_PATTERNS.some((rx) => rx.test(errorMessage))) {
      return false;
    }
    if (explicitRetryable === true) return true;

    if (policy?.retryableErrors && policy.retryableErrors.length > 0) {
      if (policy.retryableErrors.some((needle) => errorMessage.toLowerCase().includes(needle.toLowerCase()))) {
        return true;
      }
    }
    return DEFAULT_TRANSIENT_PATTERNS.some((rx) => rx.test(errorMessage));
  }

  getRetryDelayMs(attempt: number, policy: AuteRetryPolicy): number {
    const base = Math.max(100, policy.initialDelayMs || 350);
    const mult = Math.max(1, policy.backoffMultiplier || 2);
    const jitter = Math.floor(Math.random() * 120);
    return Math.min(8000, Math.round(base * Math.pow(mult, Math.max(0, attempt - 1))) + jitter);
  }

  async waitWithAbort(delayMs: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      throw new Error("Execution aborted by user.");
    }
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }, delayMs);
      const onAbort = () => {
        clearTimeout(timer);
        reject(new Error("Execution aborted by user."));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }
}

export const toolErrorRecovery = new ToolErrorRecovery();
