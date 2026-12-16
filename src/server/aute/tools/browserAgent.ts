import crypto from "crypto";
import fs from "fs";
import WebSocket from "ws";
import type {
  AuteToolDefinition,
  AuteToolHandlerResult,
  BrowserRuntimeStatus,
} from "../../../types/aute.js";
import { saveUserFileBuffer } from "../../files/fileIntelligenceEngine.js";
import { assertSafePublicUrl, safeFetch } from "../../security/ssrfGuard.js";
import { BROWSER_SESSION_IDLE_TTL_MS as SESSION_IDLE_TTL_MS } from "../../config/limits.js";

interface BrowserSessionMeta {
  sessionId: string;
  userId: string;
  mode: "http_service" | "playwright_cdp";
  createdAt: number;
  lastActivityAt: number;
  lastUrl?: string;
  cdpWs?: WebSocket;
  targetId?: string;
  cdpSessionId?: string;
  cdpMsgId?: number;
}

const activeSessions = new Map<string, BrowserSessionMeta>();

function hasLocalBrowserBinary(): boolean {
  const candidates = [
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
  ];
  return candidates.some((p) => {
    try {
      return fs.existsSync(p);
    } catch {
      return false;
    }
  });
}

function validateConfiguredBrowserUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:" && parsed.protocol !== "ws:" && parsed.protocol !== "wss:") {
    throw new Error(`Unsupported browser service protocol: ${parsed.protocol}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error("Browser endpoint URLs must not contain embedded credentials.");
  }
  return parsed;
}

async function cleanupExpiredSessions(): Promise<void> {
  const now = Date.now();
  for (const [sid, meta] of activeSessions.entries()) {
    if (now - meta.lastActivityAt > SESSION_IDLE_TTL_MS) {
      activeSessions.delete(sid);
      if (meta.cdpWs) {
        try {
          meta.cdpWs.close();
        } catch {}
      }
      if (meta.mode === "http_service" && process.env.BROWSER_SERVICE_URL) {
        const endpoint = `${process.env.BROWSER_SERVICE_URL.replace(/\/+$/, "")}/v1/session/action`;
        fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(process.env.BROWSER_SERVICE_TOKEN
              ? { Authorization: `Bearer ${process.env.BROWSER_SERVICE_TOKEN}` }
              : {}),
          },
          body: JSON.stringify({ sessionId: sid, userId: meta.userId, action: "close" }),
          signal: AbortSignal.timeout(4000),
        }).catch(() => {});
      }
    }
  }
}

const cleanupInterval = setInterval(() => {
  cleanupExpiredSessions().catch(() => {});
}, 60_000);
if (typeof cleanupInterval.unref === "function") cleanupInterval.unref();

export function getBrowserRuntimeStatus(): BrowserRuntimeStatus {
  const serviceUrl = (process.env.BROWSER_SERVICE_URL || "").trim();
  const wsEndpoint = (process.env.PLAYWRIGHT_WS_ENDPOINT || "").trim();
  const binaryFound = hasLocalBrowserBinary();

  if (serviceUrl) {
    try {
      validateConfiguredBrowserUrl(serviceUrl);
      return {
        available: true,
        mode: "http_service",
        endpointConfigured: true,
        binaryFound,
      };
    } catch (err: any) {
      return {
        available: false,
        mode: "unavailable",
        endpointConfigured: false,
        binaryFound,
        reason: `Invalid BROWSER_SERVICE_URL: ${err?.message || "malformed URL"}`,
      };
    }
  }

  if (wsEndpoint) {
    try {
      validateConfiguredBrowserUrl(wsEndpoint);
      return {
        available: true,
        mode: "playwright_cdp",
        endpointConfigured: true,
        binaryFound,
      };
    } catch (err: any) {
      return {
        available: false,
        mode: "unavailable",
        endpointConfigured: false,
        binaryFound,
        reason: `Invalid PLAYWRIGHT_WS_ENDPOINT: ${err?.message || "malformed URL"}`,
      };
    }
  }

  return {
    available: false,
    mode: "unavailable",
    endpointConfigured: false,
    binaryFound,
    healthy: false,
    reason: binaryFound
      ? "Chromium binary detected, but no BROWSER_SERVICE_URL or PLAYWRIGHT_WS_ENDPOINT runtime is connected."
      : "No Playwright/Chromium service (BROWSER_SERVICE_URL or PLAYWRIGHT_WS_ENDPOINT) is configured. Real browser automation cannot be simulated.",
  };
}

export async function probeBrowserRuntimeHealth(): Promise<BrowserRuntimeStatus> {
  const base = getBrowserRuntimeStatus();
  if (!base.available) return { ...base, healthy: false };

  if (base.mode === "http_service") {
    const serviceUrl = process.env.BROWSER_SERVICE_URL!.trim().replace(/\/+$/, "");
    try {
      const res = await fetch(`${serviceUrl}/health`, {
        method: "GET",
        headers: process.env.BROWSER_SERVICE_TOKEN
          ? { Authorization: `Bearer ${process.env.BROWSER_SERVICE_TOKEN}` }
          : undefined,
        signal: AbortSignal.timeout(4000),
      });
      return {
        ...base,
        healthy: res.ok,
        available: res.ok,
        ...(res.ok ? {} : { reason: `BROWSER_SERVICE_URL health check returned HTTP ${res.status}.` }),
      };
    } catch (err: any) {
      return {
        ...base,
        available: false,
        healthy: false,
        reason: `BROWSER_SERVICE_URL unreachable: ${err?.message || "connection failed"}`,
      };
    }
  }

  const wsUrl = process.env.PLAYWRIGHT_WS_ENDPOINT!.trim();
  try {
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        try {
          ws.close();
        } catch {}
        reject(new Error("WebSocket probe timeout"));
      }, 4000);
      ws.on("open", () => {
        clearTimeout(timer);
        ws.close();
        resolve();
      });
      ws.on("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
    });
    return { ...base, available: true, healthy: true };
  } catch (err: any) {
    return {
      ...base,
      available: false,
      healthy: false,
      reason: `PLAYWRIGHT_WS_ENDPOINT unreachable: ${err?.message || "connection failed"}`,
    };
  }
}

export function listUserBrowserSessions(userId: string): Array<Omit<BrowserSessionMeta, "cdpWs">> {
  return Array.from(activeSessions.values())
    .filter((s) => s.userId === userId)
    .map(({ cdpWs, ...rest }) => rest);
}

async function sendCdpCommand(
  meta: BrowserSessionMeta,
  method: string,
  params: Record<string, any> = {},
  sessionId?: string
): Promise<any> {
  if (!meta.cdpWs || meta.cdpWs.readyState !== WebSocket.OPEN) {
    throw new Error("CDP WebSocket session is not connected.");
  }
  const id = (meta.cdpMsgId = (meta.cdpMsgId || 0) + 1);
  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      meta.cdpWs?.off("message", onMsg);
      reject(new Error(`CDP command "${method}" timed out.`));
    }, 15_000);

    const onMsg = (raw: WebSocket.RawData) => {
      try {
        const msg = JSON.parse(raw.toString("utf8"));
        if (msg.id === id) {
          clearTimeout(timer);
          meta.cdpWs?.off("message", onMsg);
          if (msg.error) {
            reject(new Error(msg.error.message || JSON.stringify(msg.error)));
          } else {
            resolve(msg.result);
          }
        }
      } catch {}
    };

    meta.cdpWs!.on("message", onMsg);
    meta.cdpWs!.send(
      JSON.stringify({
        id,
        method,
        params,
        ...(sessionId ? { sessionId } : {}),
      })
    );
  });
}

async function openCdpSession(wsUrl: string, userId: string): Promise<BrowserSessionMeta> {
  const ws = await new Promise<WebSocket>((resolve, reject) => {
    const client = new WebSocket(wsUrl);
    const timer = setTimeout(() => {
      try {
        client.close();
      } catch {}
      reject(new Error("Timed out connecting to CDP browser endpoint."));
    }, 8_000);
    client.on("open", () => {
      clearTimeout(timer);
      resolve(client);
    });
    client.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });

  const sessionId = `bs_${crypto.randomBytes(6).toString("hex")}`;
  const meta: BrowserSessionMeta = {
    sessionId,
    userId,
    mode: "playwright_cdp",
    createdAt: Date.now(),
    lastActivityAt: Date.now(),
    cdpWs: ws,
    cdpMsgId: 0,
  };

  ws.on("close", () => {
    activeSessions.delete(sessionId);
  });

  const targetRes = await sendCdpCommand(meta, "Target.createTarget", { url: "about:blank" });
  meta.targetId = targetRes.targetId;
  const attachRes = await sendCdpCommand(meta, "Target.attachToTarget", {
    targetId: meta.targetId,
    flatten: true,
  });
  meta.cdpSessionId = attachRes.sessionId;
  await sendCdpCommand(meta, "Page.enable", {}, meta.cdpSessionId);
  await sendCdpCommand(meta, "Runtime.enable", {}, meta.cdpSessionId);

  activeSessions.set(sessionId, meta);
  return meta;
}

async function executeCdpBrowserAction(
  meta: BrowserSessionMeta,
  action: string,
  args: Record<string, any>
): Promise<Record<string, any>> {
  const sid = meta.cdpSessionId;
  if (action === "open" || action === "navigate") {
    if (args.url) {
      await sendCdpCommand(meta, "Page.navigate", { url: String(args.url) }, sid);
      await new Promise((r) => setTimeout(r, 900));
    }
    const info = await sendCdpCommand(
      meta,
      "Runtime.evaluate",
      {
        expression: `({ url: location.href, title: document.title, text: (document.body?.innerText || '').slice(0, 6000) })`,
        returnByValue: true,
      },
      sid
    );
    return info?.result?.value || { url: args.url };
  }

  if (action === "click") {
    const sel = JSON.stringify(String(args.selector || ""));
    const res = await sendCdpCommand(
      meta,
      "Runtime.evaluate",
      {
        expression: `(() => { const el = document.querySelector(${sel}); if (!el) return { clicked: false, error: 'Selector not found' }; el.scrollIntoView({block:'center'}); el.click(); return { clicked: true, tag: el.tagName }; })()`,
        returnByValue: true,
      },
      sid
    );
    return res?.result?.value || { clicked: false };
  }

  if (action === "type") {
    const sel = JSON.stringify(String(args.selector || ""));
    const txt = JSON.stringify(String(args.text || ""));
    const res = await sendCdpCommand(
      meta,
      "Runtime.evaluate",
      {
        expression: `(() => { const el = document.querySelector(${sel}); if (!el) return { typed: false, error: 'Selector not found' }; el.focus(); el.value = ${txt}; el.dispatchEvent(new Event('input', {bubbles:true})); el.dispatchEvent(new Event('change', {bubbles:true})); return { typed: true }; })()`,
        returnByValue: true,
      },
      sid
    );
    return res?.result?.value || { typed: false };
  }

  if (action === "scroll") {
    const dy = Number(args.deltaY || 500);
    await sendCdpCommand(
      meta,
      "Runtime.evaluate",
      { expression: `window.scrollBy(0, ${Number.isFinite(dy) ? dy : 500});` },
      sid
    );
    return { scrolledY: dy };
  }

  if (action === "read" || action === "extract") {
    const sel = args.selector ? JSON.stringify(String(args.selector)) : "null";
    const res = await sendCdpCommand(
      meta,
      "Runtime.evaluate",
      {
        expression: `(() => { const root = ${sel} ? document.querySelector(${sel}) : document.body; return { url: location.href, title: document.title, text: (root?.innerText || '').slice(0, 10000), htmlLength: (root?.innerHTML || '').length }; })()`,
        returnByValue: true,
      },
      sid
    );
    return res?.result?.value || {};
  }

  if (action === "screenshot") {
    const cap = await sendCdpCommand(meta, "Page.captureScreenshot", { format: "png" }, sid);
    return { mimeType: "image/png", imageBase64: cap?.data };
  }

  if (action === "close") {
    if (meta.targetId) {
      await sendCdpCommand(meta, "Target.closeTarget", { targetId: meta.targetId }).catch(() => {});
    }
    meta.cdpWs?.close();
    activeSessions.delete(meta.sessionId);
    return { closed: true };
  }

  throw new Error(`Unsupported CDP browser action: ${action}`);
}

export function createBrowserAgentTool(): AuteToolDefinition {
  return {
    id: "browser_agent",
    name: "browser_agent",
    displayName: "Browser Agent",
    description:
      "Control a real isolated Playwright/CDP browser session (open, navigate, click, type, scroll, read, extract, screenshot, download, close). Requires BROWSER_SERVICE_URL or PLAYWRIGHT_WS_ENDPOINT runtime.",
    category: "browser",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["open", "navigate", "click", "type", "scroll", "read", "extract", "screenshot", "download", "close"],
          description: "Browser action to execute inside isolated session",
        },
        sessionId: { type: "string", description: "Existing browser session ID" },
        url: { type: "string", description: "Target HTTP(S) URL for open/navigate/download" },
        selector: { type: "string", description: "DOM CSS selector for click/type/extract" },
        text: { type: "string", description: "Text to type for action=type" },
        deltaY: { type: "number", description: "Vertical scroll pixels for action=scroll" },
        filename: { type: "string", description: "Filename to store authorized file downloads into user vault" },
        confirmed: { type: "boolean", description: "User confirmation for form interactions/clicks" },
      },
      required: ["action"],
    },
    requiredPermissions: ["browser:navigate", "browser:interact"],
    authRequirement: "firebase_user",
    timeoutMs: 30_000,
    retryPolicy: { maxRetries: 0, initialDelayMs: 250, backoffMultiplier: 1 },
    errorHandling: { strategy: "fail_loudly" },
    requiresConfirmation: false,
    sourceType: "browser",
    keywords: ["browser agent", "playwright", "click button", "fill form", "screenshot", "headless browser"],
    getAvailability: (ctx) => {
      if (!ctx.isAuthenticated) {
        return { status: "requires_auth", reason: "Sign in required to use Browser Agent." };
      }
      const status = getBrowserRuntimeStatus();
      if (!status.available) {
        return {
          status: "unavailable",
          reason: status.reason,
          missingRequirements: ["BROWSER_SERVICE_URL"],
        };
      }
      return { status: "available" };
    },
    handler: async (args, ctx): Promise<AuteToolHandlerResult> => {
      const status = getBrowserRuntimeStatus();
      if (!status.available) {
        return {
          success: false,
          error:
            status.reason ||
            "Browser Agent runtime is not available. Configure BROWSER_SERVICE_URL or PLAYWRIGHT_WS_ENDPOINT.",
          errorCode: "BROWSER_RUNTIME_UNAVAILABLE",
        };
      }

      const action = String(args.action);

      // SSRF protection on all target URLs
      if (args.url) {
        await assertSafePublicUrl(String(args.url));
      }

      // Authorized file download directly into user's isolated vault
      if (action === "download") {
        const targetUrl = String(args.url || "");
        if (!targetUrl) {
          return { success: false, error: "url is required for download action.", errorCode: "INVALID_ARGS" };
        }
        const dlRes = await safeFetch(targetUrl, { method: "GET", timeoutMs: 20_000 });
        if (!dlRes.ok) {
          return {
            success: false,
            error: `Download failed with HTTP ${dlRes.status}`,
            errorCode: "BROWSER_DOWNLOAD_FAILED",
          };
        }
        const buf = Buffer.from(await dlRes.arrayBuffer());
        if (buf.length > 25 * 1024 * 1024) {
          return { success: false, error: "Downloaded file exceeds 25MB limit.", errorCode: "FILE_TOO_LARGE" };
        }
        const rawName = args.filename || new URL(targetUrl).pathname.split("/").pop() || `download-${Date.now()}.bin`;
        const saved = saveUserFileBuffer(ctx.userId, String(rawName), buf, {
          mimeType: dlRes.headers.get("content-type") || undefined,
          folder: "browser_downloads",
        });
        return {
          success: true,
          untrustedExternal: true,
          data: { action: "download", file: saved },
        };
      }

      const serviceUrl = (process.env.BROWSER_SERVICE_URL || "").trim();
      const wsEndpoint = (process.env.PLAYWRIGHT_WS_ENDPOINT || "").trim();

      let sessionId = args.sessionId ? String(args.sessionId) : "";
      let meta = sessionId ? activeSessions.get(sessionId) : undefined;

      if (action === "open" || !sessionId) {
        if (serviceUrl) {
          validateConfiguredBrowserUrl(serviceUrl);
          sessionId = `bs_${crypto.randomBytes(6).toString("hex")}`;
          meta = {
            sessionId,
            userId: ctx.userId,
            mode: "http_service",
            createdAt: Date.now(),
            lastActivityAt: Date.now(),
            lastUrl: args.url ? String(args.url) : undefined,
          };
          activeSessions.set(sessionId, meta);
        } else if (wsEndpoint) {
          validateConfiguredBrowserUrl(wsEndpoint);
          meta = await openCdpSession(wsEndpoint, ctx.userId);
          sessionId = meta.sessionId;
        }
      } else {
        if (!meta || meta.userId !== ctx.userId) {
          return {
            success: false,
            error: `Browser session "${sessionId}" not found or unauthorized.`,
            errorCode: "BROWSER_SESSION_NOT_FOUND",
          };
        }
        meta.lastActivityAt = Date.now();
        if (args.url) meta.lastUrl = String(args.url);
      }

      if (!meta) {
        return {
          success: false,
          error: "Browser runtime unavailable.",
          errorCode: "BROWSER_RUNTIME_UNAVAILABLE",
        };
      }

      if (meta.mode === "playwright_cdp") {
        const result = await executeCdpBrowserAction(meta, action, args);
        return {
          success: true,
          untrustedExternal: true,
          data: {
            sessionId,
            action,
            ...result,
          },
        };
      }

      if (action === "close") {
        activeSessions.delete(sessionId);
      }

      const endpoint = `${serviceUrl.replace(/\/+$/, "")}/v1/session/action`;
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(process.env.BROWSER_SERVICE_TOKEN
            ? { Authorization: `Bearer ${process.env.BROWSER_SERVICE_TOKEN}` }
            : {}),
        },
        body: JSON.stringify({
          sessionId,
          userId: ctx.userId,
          ...args,
        }),
        signal: AbortSignal.timeout(25_000),
      });

      if (!res.ok) {
        const msg = await res.text().catch(() => res.statusText);
        return {
          success: false,
          error: `Browser service error (${res.status}): ${msg}`,
          errorCode: "BROWSER_SERVICE_ERROR",
        };
      }

      const data = (await res.json()) as Record<string, any>;
      return {
        success: true,
        untrustedExternal: true,
        data: {
          sessionId,
          action,
          ...data,
        },
      };
    },
  };
}
