export interface ParsedSSEEvent {
  event: string;
  data: string;
  id?: string;
  retry?: number;
  isDone?: boolean;
}

export interface SSEParseOptions {
  signal?: AbortSignal;
  inactivityTimeoutMs?: number;
  onComment?: (comment: string) => void;
  onRetry?: (retryMs: number) => void;
}

export interface StreamDiagnostics {
  requestStartMs: number;
  firstByteMs: number | null;
  firstTokenMs: number | null;
  completedMs: number | null;
  chunkCount: number;
  heartbeatCount: number;
  bytesReceived: number;
  interrupted: boolean;
  stalled: boolean;
  errorCount: number;
}

export function createStreamDiagnostics(startMs: number = Date.now()): StreamDiagnostics {
  return {
    requestStartMs: startMs,
    firstByteMs: null,
    firstTokenMs: null,
    completedMs: null,
    chunkCount: 0,
    heartbeatCount: 0,
    bytesReceived: 0,
    interrupted: false,
    stalled: false,
    errorCount: 0,
  };
}

/**
 * Incremental SSE line/event framer compliant with the WHATWG EventSource / SSE spec.
 * Handles:
 * - LF, CRLF, and bare CR line endings split across arbitrary chunk boundaries
 * - Multi-line `data:` concatenation joined with `\n`
 * - Comment lines starting with `:` (heartbeats / keepalives)
 * - `event:`, `id:`, and numeric `retry:` fields
 * - Safe BOM stripping at stream start
 */
export function createSSEAccumulator(onRetry?: (ms: number) => void, onComment?: (comment: string) => void) {
  let lineBuffer = "";
  let eventName = "message";
  let dataLines: string[] = [];
  let lastEventId: string | undefined;
  let isFirstChunk = true;

  const dispatchEvent = (): ParsedSSEEvent | null => {
    if (dataLines.length === 0) {
      eventName = "message";
      return null;
    }
    const data = dataLines.join("\n");
    const payload: ParsedSSEEvent = {
      event: eventName || "message",
      data,
      ...(lastEventId !== undefined ? { id: lastEventId } : {}),
      ...(data.trim() === "[DONE]" ? { isDone: true } : {}),
    };
    eventName = "message";
    dataLines = [];
    return payload;
  };

  const processLine = (rawLine: string): ParsedSSEEvent | null => {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (line === "") {
      return dispatchEvent();
    }
    if (line.startsWith(":")) {
      if (onComment) onComment(line.slice(1).trim());
      return null;
    }

    const colonIdx = line.indexOf(":");
    let field = line;
    let value = "";
    if (colonIdx !== -1) {
      field = line.slice(0, colonIdx);
      value = line.slice(colonIdx + 1);
      if (value.startsWith(" ")) value = value.slice(1);
    }

    switch (field) {
      case "event":
        eventName = value || "message";
        break;
      case "data":
        dataLines.push(value);
        break;
      case "id":
        if (!value.includes("\0")) lastEventId = value;
        break;
      case "retry": {
        if (/^\d+$/.test(value)) {
          const parsedRetry = parseInt(value, 10);
          if (onRetry) onRetry(parsedRetry);
        }
        break;
      }
      default:
        break;
    }
    return null;
  };

  const pushText = (chunkText: string): ParsedSSEEvent[] => {
    let text = chunkText;
    if (isFirstChunk) {
      isFirstChunk = false;
      if (text.charCodeAt(0) === 0xfeff) {
        text = text.slice(1);
      }
    }
    // Normalize CRLF and bare CR safely across boundaries:
    // If previous buffer ended with '\r' and new chunk starts with '\n', collapse it.
    if (lineBuffer.endsWith("\r") && text.startsWith("\n")) {
      lineBuffer = lineBuffer.slice(0, -1);
      text = "\n" + text.slice(1);
    }
    const normalized = (lineBuffer + text).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    const parts = normalized.split("\n");
    lineBuffer = parts.pop() || "";

    const events: ParsedSSEEvent[] = [];
    for (const part of parts) {
      const evt = processLine(part);
      if (evt) events.push(evt);
    }
    return events;
  };

  const flush = (): ParsedSSEEvent[] => {
    const events: ParsedSSEEvent[] = [];
    if (lineBuffer.length > 0) {
      const evt = processLine(lineBuffer);
      lineBuffer = "";
      if (evt) events.push(evt);
    }
    const trailing = dispatchEvent();
    if (trailing) events.push(trailing);
    return events;
  };

  return { pushText, flush };
}

/**
 * Streams a ReadableStream<Uint8Array> and yields parsed SSE events with abort & inactivity protection.
 */
export async function* parseSSEStream(
  stream: ReadableStream<Uint8Array>,
  options: SSEParseOptions = {}
): AsyncGenerator<ParsedSSEEvent, void, unknown> {
  const reader = stream.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: false });
  const accumulator = createSSEAccumulator(options.onRetry, options.onComment);
  const { signal, inactivityTimeoutMs = 15000 } = options;

  let aborted = false;
  const onAbort = () => {
    aborted = true;
    reader.cancel("aborted").catch(() => {});
  };
  if (signal) {
    if (signal.aborted) {
      onAbort();
      throw new DOMException("Request was stopped.", "AbortError");
    }
    signal.addEventListener("abort", onAbort, { once: true });
  }

  try {
    while (true) {
      if (aborted || signal?.aborted) {
        throw new DOMException("Request was stopped.", "AbortError");
      }

      let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
      const readPromise = reader.read();
      const result =
        inactivityTimeoutMs > 0
          ? await Promise.race([
              readPromise,
              new Promise<never>((_, reject) => {
                timeoutHandle = setTimeout(() => {
                  const err: any = new Error(`Stream inactivity timeout after ${inactivityTimeoutMs}ms`);
                  err.code = "STREAM_INACTIVITY_TIMEOUT";
                  reject(err);
                }, inactivityTimeoutMs);
              }),
            ]).finally(() => {
              if (timeoutHandle) clearTimeout(timeoutHandle);
            })
          : await readPromise;

      const { done, value } = result;
      if (value && value.byteLength > 0) {
        const textChunk = decoder.decode(value, { stream: !done });
        const events = accumulator.pushText(textChunk);
        for (const evt of events) {
          yield evt;
        }
      }

      if (done) {
        const remainingText = decoder.decode();
        if (remainingText) {
          for (const evt of accumulator.pushText(remainingText)) {
            yield evt;
          }
        }
        for (const evt of accumulator.flush()) {
          yield evt;
        }
        break;
      }
    }
  } finally {
    if (signal) {
      signal.removeEventListener("abort", onAbort);
    }
    try {
      await reader.cancel().catch(() => {});
    } catch {}
    try {
      reader.releaseLock();
    } catch {}
  }
}

/**
 * Deduplicates seam overlaps when an interrupted or multi-round response continues from existing text.
 * Checks suffix/prefix overlap up to 240 chars so words or lines aren't repeated at continuation boundaries.
 */
export function mergeContinuationText(existingText: string, incomingChunk: string): string {
  if (!incomingChunk) return "";
  if (!existingText) return incomingChunk;

  const tailWindow = existingText.slice(-240);
  const maxOverlap = Math.min(tailWindow.length, incomingChunk.length);

  for (let len = maxOverlap; len >= 4; len--) {
    if (tailWindow.endsWith(incomingChunk.slice(0, len))) {
      return incomingChunk.slice(len);
    }
  }

  // Also guard exact repeated leading trimmed line if the chunk starts with a newline
  const incomingTrimmedStart = incomingChunk.replace(/^\s+/, "");
  if (incomingTrimmedStart.length >= 12) {
    const checkLen = Math.min(tailWindow.length, incomingTrimmedStart.length);
    for (let len = checkLen; len >= 12; len--) {
      if (tailWindow.endsWith(incomingTrimmedStart.slice(0, len))) {
        return incomingTrimmedStart.slice(len);
      }
    }
  }

  return incomingChunk;
}
