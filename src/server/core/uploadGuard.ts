import type { NextFunction, Request, Response } from "express";

export const MAX_UPLOAD_LIMIT_MB = 20;
export const MAX_UPLOAD_FILE_BYTES = MAX_UPLOAD_LIMIT_MB * 1024 * 1024;

/**
 * Estimate decoded byte size of a base64 string or data URL without allocating a Buffer.
 */
export function estimateDecodedBase64Bytes(raw: string): number {
  const commaIdx = raw.indexOf(",");
  const payload = raw.startsWith("data:") && commaIdx >= 0 ? raw.slice(commaIdx + 1) : raw;
  const trimmed = payload.trim();
  if (!trimmed) return 0;
  let padding = 0;
  if (trimmed.endsWith("==")) padding = 2;
  else if (trimmed.endsWith("=")) padding = 1;
  return Math.max(0, Math.ceil((trimmed.length * 3) / 4) - padding);
}

const BASE64_FIELD_NAMES = new Set([
  "fileData",
  "data",
  "base64",
  "glbBase64",
  "contentBase64",
  "sourceImageBase64",
  "imageBase64",
  "audioBase64",
  "videoBase64",
  "audio",
]);

function exceedsUploadLimit(value: unknown, keyName?: string): boolean {
  if (typeof value === "string") {
    const looksLikeDataUrl = value.startsWith("data:");
    const looksLikeBase64Field = Boolean(keyName && BASE64_FIELD_NAMES.has(keyName));
    if (looksLikeDataUrl || (looksLikeBase64Field && value.length > 1024)) {
      return estimateDecodedBase64Bytes(value) > MAX_UPLOAD_FILE_BYTES;
    }
    if (looksLikeBase64Field && value.startsWith("__base64__:")) {
      return estimateDecodedBase64Bytes(value.slice("__base64__:".length)) > MAX_UPLOAD_FILE_BYTES;
    }
    return false;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      if (exceedsUploadLimit(value[i], keyName)) return true;
    }
    return false;
  }
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (exceedsUploadLimit(obj[k], k)) return true;
    }
  }
  return false;
}

/**
 * Shared middleware rejecting any single base64/data-URL attachment exceeding 20 MB
 * using zero-allocation length estimation.
 */
export function rejectOversizedAttachmentsMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const body = (req as any).body;
  if (!body || typeof body !== "object") {
    return next();
  }
  if (exceedsUploadLimit(body)) {
    res.status(413).json({
      error: "File exceeds the 20 MB limit",
      limitMb: MAX_UPLOAD_LIMIT_MB,
    });
    return;
  }
  next();
}
