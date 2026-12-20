import type { Response } from "express";

export type UpstreamErrorCategory =
  | "invalid_request_400"
  | "auth_401"
  | "permission_403"
  | "not_found_404"
  | "timeout_408"
  | "rate_limit_429"
  | "client_closed_499"
  | "bad_gateway_502"
  | "unavailable_503"
  | "unknown_500";

export interface ClassifiedUpstreamError {
  status: number;
  category: UpstreamErrorCategory;
  retryable: boolean;
  failFast: boolean;
  retryAfterMs?: number;
  message: string;
}

export interface RequestTelemetry {
  requestId: string;
  model: string;
  startedAt: number;
  firstChunkAt: number | null;
  lastChunkAt: number | null;
  chunkCount: number;
  outputChars: number;
  failovers: number;
}

/**
 * Configures standard non-buffered Server-Sent Events headers and immediately flushes headers.
 */
export function initSseResponse(res: Response): void {
  if (!res.headersSent) {
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
  }
  if (typeof (res as any).flushHeaders === "function") {
    (res as any).flushHeaders();
  }
}

export function flushSseResponse(res: Response): void {
  if (typeof (res as any).flush === "function") {
    try {
      (res as any).flush();
    } catch {}
  }
}

export function sendSseEvent(res: Response, payload: unknown, eventName?: string): boolean {
  if (res.writableEnded || res.destroyed) return false;
  const serialized = typeof payload === "string" ? payload : JSON.stringify(payload);
  if (eventName) {
    res.write(`event: ${eventName}\n`);
  }
  res.write(`data: ${serialized}\n\n`);
  flushSseResponse(res);
  return true;
}

export function sendSseKeepalive(res: Response, comment: string = "keepalive"): boolean {
  if (res.writableEnded || res.destroyed) return false;
  res.write(`: ${comment}\n\n`);
  flushSseResponse(res);
  return true;
}

/**
 * Extracts Retry-After delay in milliseconds from headers or upstream error message text.
 */
export function parseRetryAfterMs(err: any): number | undefined {
  if (!err) return undefined;
  const headerVal =
    err?.headers?.["retry-after"] ||
    err?.response?.headers?.["retry-after"] ||
    (typeof err?.response?.headers?.get === "function" ? err.response.headers.get("retry-after") : undefined);

  if (headerVal !== undefined && headerVal !== null) {
    const rawStr = String(headerVal).trim();
    if (/^\d+(?:\.\d+)?$/.test(rawStr)) {
      return Math.max(1000, Math.min(300000, Math.round(Number(rawStr) * 1000)));
    }
    const parsedDate = Date.parse(rawStr);
    if (!Number.isNaN(parsedDate)) {
      return Math.max(1000, Math.min(300000, parsedDate - Date.now()));
    }
  }

  const msg = typeof err?.message === "string" ? err.message : String(err || "");
  const secMatch = msg.match(/retry\s*(?:in|after)\s*(\d+(?:\.\d+)?)\s*s(?:ec(?:ond)?s?)?/i);
  if (secMatch) {
    return Math.max(1000, Math.min(300000, Math.round(Number(secMatch[1]) * 1000)));
  }
  const msMatch = msg.match(/retryDelay["':\s]+(\d+(?:\.\d+)?)s/i);
  if (msMatch) {
    return Math.max(1000, Math.min(300000, Math.round(Number(msMatch[1]) * 1000)));
  }
  return undefined;
}

export function classifyUpstreamError(err: any): ClassifiedUpstreamError {
  const msg = typeof err?.message === "string" ? err.message : JSON.stringify(err || "");
  const lower = msg.toLowerCase();
  const explicitStatus = Number(err?.status || err?.statusCode || err?.code);
  const retryAfterMs = parseRetryAfterMs(err);

  if (err?.name === "AbortError" || lower.includes("client disconnected") || lower.includes("request was stopped")) {
    return { status: 499, category: "client_closed_499", retryable: false, failFast: true, message: msg };
  }

  if (
    explicitStatus === 429 ||
    msg.includes("429") ||
    msg.includes("RESOURCE_EXHAUSTED") ||
    lower.includes("quota") ||
    lower.includes("rate limit")
  ) {
    return {
      status: 429,
      category: "rate_limit_429",
      retryable: true,
      failFast: false,
      retryAfterMs,
      message: msg,
    };
  }

  if (explicitStatus === 401 || msg.includes("401") || lower.includes("api_key_invalid") || lower.includes("unauthorized")) {
    return { status: 401, category: "auth_401", retryable: false, failFast: false, message: msg };
  }

  if (explicitStatus === 403 || msg.includes("403") || msg.includes("PERMISSION_DENIED") || lower.includes("forbidden")) {
    return { status: 403, category: "permission_403", retryable: false, failFast: false, message: msg };
  }

  if (explicitStatus === 404 || msg.includes("404") || msg.includes("NOT_FOUND")) {
    return { status: 404, category: "not_found_404", retryable: true, failFast: false, message: msg };
  }

  if (
    explicitStatus === 408 ||
    explicitStatus === 504 ||
    lower.includes("timeout") ||
    lower.includes("timed out") ||
    err?.code === "ETIMEDOUT"
  ) {
    return { status: 408, category: "timeout_408", retryable: true, failFast: false, message: msg };
  }

  if (
    explicitStatus === 503 ||
    msg.includes("503") ||
    msg.includes("UNAVAILABLE") ||
    /high demand|overloaded|spike|capacity/i.test(msg)
  ) {
    return {
      status: 503,
      category: "unavailable_503",
      retryable: true,
      failFast: false,
      retryAfterMs,
      message: msg,
    };
  }

  if (explicitStatus === 502 || msg.includes("502") || /bad gateway|econnreset|socket hang up/i.test(lower)) {
    return { status: 502, category: "bad_gateway_502", retryable: true, failFast: false, message: msg };
  }

  if (explicitStatus === 400 || msg.includes("400") || msg.includes("INVALID_ARGUMENT")) {
    return { status: 400, category: "invalid_request_400", retryable: false, failFast: true, message: msg };
  }

  return { status: 500, category: "unknown_500", retryable: true, failFast: false, message: msg };
}

export function createRequestTelemetry(requestId: string, model: string): RequestTelemetry {
  return {
    requestId,
    model,
    startedAt: Date.now(),
    firstChunkAt: null,
    lastChunkAt: null,
    chunkCount: 0,
    outputChars: 0,
    failovers: 0,
  };
}

export function recordTelemetryChunk(telemetry: RequestTelemetry, textLength: number): void {
  const now = Date.now();
  if (telemetry.firstChunkAt === null && textLength > 0) {
    telemetry.firstChunkAt = now;
  }
  telemetry.lastChunkAt = now;
  telemetry.chunkCount += 1;
  telemetry.outputChars += Math.max(0, textLength);
}

export function buildTelemetrySummary(telemetry: RequestTelemetry) {
  const now = Date.now();
  return {
    requestId: telemetry.requestId,
    model: telemetry.model,
    ttftMs: telemetry.firstChunkAt ? telemetry.firstChunkAt - telemetry.startedAt : null,
    totalMs: now - telemetry.startedAt,
    chunkCount: telemetry.chunkCount,
    outputChars: telemetry.outputChars,
    failovers: telemetry.failovers,
  };
}
