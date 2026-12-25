import express from "express";
import fs from "fs";
import http from "http";
import net from "net";
import path from "path";
import type { Duplex } from "stream";
import esbuild from "esbuild";
import type { CodexProject, CodexStreamChunk } from "../types/codex.js";
import { codexExternalSandbox, codexSandboxManager, getActiveSandboxProviderStatus } from "./codexSandboxManager.js";
import {
  detectProjectFramework,
  getFrameworkAdapter,
  type SandboxContext,
} from "./codexAdapters.js";
import { codexRuntimeManager } from "./codexRuntimeManager.js";
import { buildProjectIndex } from "./codexProjectIndex.js";
import { runCodexAgentEngine } from "./codexAgentEngine.js";
import { extractUserGeminiApiKeysFromRequest } from "./core/aiClients.js";
import { resolveCallerIdentity } from "./security/firebaseAuth.js";
import { kvDelete, kvGet, kvListByPrefix, kvSet } from "./storage/persistentStore.js";
import {
  CODEX_PREVIEW_CACHE_TTL_MS,
  CODEX_RUN_EVENT_BUFFER_CAP,
  CODEX_RUN_STORE_TTL_MS,
  CODEX_SSE_KEEPALIVE_INTERVAL_MS,
} from "./config/limits.js";
import { emitBackendNotificationSafe } from "./notifications/notificationService.js";

const PREVIEW_ERROR_BRIDGE_SCRIPT = `
<script data-adi-codex-bridge="true">
(function() {
  if (window.__ADI_CODEX_BRIDGE__) return;
  window.__ADI_CODEX_BRIDGE__ = true;
  function postToParent(payload) {
    try {
      window.parent && window.parent.postMessage(payload, "*");
    } catch (_) {}
  }
  function sendErr(type, msg, stack, level) {
    postToParent({
      source: "adi-codex-preview",
      type: type,
      level: level || "error",
      message: String(msg || "Unknown runtime error"),
      stack: stack ? String(stack).slice(0, 1200) : ""
    });
  }
  window.addEventListener("error", function(ev) {
    sendErr("runtime-error", ev.message || (ev.error && ev.error.message) || "Script error", ev.error && ev.error.stack, "error");
  });
  window.addEventListener("unhandledrejection", function(ev) {
    var reason = ev.reason;
    sendErr("runtime-error", (reason && reason.message) || String(reason || "Unhandled promise rejection"), reason && reason.stack, "error");
  });
  function formatArgs(args) {
    return Array.prototype.slice.call(args).map(function(a) {
      if (typeof a === "string") return a;
      if (a && a.message) return a.message;
      try { return JSON.stringify(a); } catch(_) { return String(a); }
    }).filter(Boolean).join(" ").slice(0, 500);
  }
  var origErr = console.error;
  console.error = function() {
    try {
      var msg = formatArgs(arguments);
      if (msg) sendErr("console-error", msg, "", "error");
    } catch (_) {}
    return origErr.apply(console, arguments);
  };
  var origWarn = console.warn;
  console.warn = function() {
    try {
      var msg = formatArgs(arguments);
      if (msg) sendErr("console-warn", msg, "", "warn");
    } catch (_) {}
    return origWarn.apply(console, arguments);
  };
  var origLog = console.log;
  console.log = function() {
    try {
      var msg = formatArgs(arguments);
      if (msg && !msg.startsWith("[vite]")) sendErr("console-log", msg, "", "log");
    } catch (_) {}
    return origLog.apply(console, arguments);
  };

  // Keep internal root-relative <a href="/..."> links scoped inside sandbox preview prefix
  document.addEventListener("click", function(ev) {
    try {
      var a = ev.target && ev.target.closest ? ev.target.closest("a[href]") : null;
      if (!a) return;
      var href = a.getAttribute("href") || "";
      if (!href || href.startsWith("#") || href.startsWith("http://") || href.startsWith("https://") || href.startsWith("mailto:")) return;
      if (href.startsWith("/") && !href.startsWith("/api/codex/sandbox/")) {
        var m = window.location.pathname.match(/^(\\/api\\/codex\\/sandbox\\/[^/]+\\/preview)/);
        if (m) {
          ev.preventDefault();
          var tokenParam = new URLSearchParams(window.location.search).get("token");
          var targetUrl = m[1] + href + (tokenParam && href.indexOf("token=") === -1 ? (href.indexOf("?") >= 0 ? "&" : "?") + "token=" + encodeURIComponent(tokenParam) : "");
          window.location.assign(targetUrl);
        }
      }
    } catch (_) {}
  }, true);

  // Non-intrusive XR Blocks / 3D Canvas Inspection Bridge
  var xrPaused = false;
  window.addEventListener("message", function(ev) {
    var d = ev.data;
    if (!d || d.source !== "adi-codex-xr-cmd") return;
    if (d.action === "check-webxr") {
      var hasCanvas = Boolean(document.querySelector("canvas"));
      if (navigator.xr && typeof navigator.xr.isSessionSupported === "function") {
        navigator.xr.isSessionSupported("immersive-vr").then(function(vr) {
          postToParent({ source: "adi-codex-xr", webxrSupported: Boolean(vr), hasCanvas: hasCanvas });
        }).catch(function() {
          postToParent({ source: "adi-codex-xr", webxrSupported: false, hasCanvas: hasCanvas });
        });
      } else {
        postToParent({ source: "adi-codex-xr", webxrSupported: false, hasCanvas: hasCanvas });
      }
      return;
    }
    if (d.action === "toggle-pause") {
      xrPaused = !xrPaused;
    }
    try {
      window.dispatchEvent(new CustomEvent("adi-xr-control", { detail: { action: d.action, paused: xrPaused } }));
    } catch (_) {}
  });
})();
</script>
`;

const REFERRER_META_TAG = `<meta name="referrer" content="unsafe-url" data-adi-codex-referrer="true" />`;

function rewriteStaticRootPaths(html: string): string {
  return html.replace(
    /(\b(?:src|href|poster)=["'])\/(?!\/|api\/)([^"']+["'])/gi,
    "$1./$2"
  );
}

function injectBridgeIntoHtml(html: string, options: { isStaticHtml?: boolean } = {}): string {
  let out = options.isStaticHtml ? rewriteStaticRootPaths(html) : html;
  const headExtras = `${REFERRER_META_TAG}\n${PREVIEW_ERROR_BRIDGE_SCRIPT}`;
  if (out.includes("data-adi-codex-bridge")) {
    if (!out.includes("data-adi-codex-referrer")) {
      if (/<head[^>]*>/i.test(out)) {
        out = out.replace(/<head[^>]*>/i, (m) => `${m}\n${REFERRER_META_TAG}`);
      } else {
        out = `${REFERRER_META_TAG}\n${out}`;
      }
    }
    return out;
  }
  if (/<head[^>]*>/i.test(out)) {
    return out.replace(/<head[^>]*>/i, (m) => `${m}\n${REFERRER_META_TAG}`).replace("</head>", `${PREVIEW_ERROR_BRIDGE_SCRIPT}\n</head>`);
  }
  if (out.includes("</head>")) return out.replace("</head>", `${headExtras}\n</head>`);
  if (out.includes("</body>")) return out.replace("</body>", `${headExtras}\n</body>`);
  return `${headExtras}\n${out}`;
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  }
  return out;
}

async function getVerifiedRequester(
  req: express.Request,
  authAdmin?: any
): Promise<{ uid: string; isAuthenticated: boolean }> {
  try {
    const caller = await resolveCallerIdentity(req, authAdmin);
    if (caller.isAuthenticated && caller.userId) {
      return { uid: caller.userId, isAuthenticated: true };
    }
  } catch {}
  return { uid: "anonymous", isAuthenticated: false };
}

function extractRefererToken(req: express.Request): string {
  try {
    const ref = String(req.headers.referer || req.headers.referrer || "");
    if (!ref) return "";
    const parsed = new URL(ref, "http://localhost");
    return parsed.searchParams.get("token") || "";
  } catch {
    return "";
  }
}

function applyPreviewCorsHeaders(res: express.Response) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, PATCH, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, x-adi-uid, x-user-id, x-request-id");
  res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
  res.setHeader("X-Content-Type-Options", "nosniff");
}

async function checkSandboxAccess(
  req: express.Request,
  projectId: string,
  allowPublic = true,
  authAdmin?: any
): Promise<{ allowed: boolean; token?: string; ownerId: string }> {
  const ownerRec = codexSandboxManager.getOwnerForProject(projectId);
  const qToken = String(req.query.token || "");
  const cookies = parseCookies(req.headers.cookie);
  const safeCookieKey = `adi_codex_pt_${projectId.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
  const cookieToken = cookies[safeCookieKey] || "";
  const refererToken = extractRefererToken(req);
  const candidateToken = qToken || cookieToken || refererToken;

  if (candidateToken && codexSandboxManager.verifyPreviewToken(projectId, candidateToken)) {
    return { allowed: true, token: candidateToken, ownerId: ownerRec?.ownerId || "anonymous" };
  }

  const requester = await getVerifiedRequester(req, authAdmin);
  if (codexSandboxManager.verifyOwnership(projectId, requester.uid, allowPublic)) {
    return { allowed: true, ownerId: ownerRec?.ownerId || requester.uid };
  }

  return { allowed: false, ownerId: ownerRec?.ownerId || "" };
}

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const map: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".ts": "application/typescript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
    ".woff": "font/woff",
    ".ttf": "font/ttf",
    ".wasm": "application/wasm",
    ".glb": "model/gltf-binary",
    ".gltf": "model/gltf+json",
    ".txt": "text/plain; charset=utf-8",
  };
  return map[ext] || "application/octet-stream";
}

function escapeHtml(s: string): string {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderAndroidUiPreviewHtml(projectName: string, files: Record<string, string>, toolchainMsg: string): string {
  const ktFiles = Object.entries(files).filter(([k]) => k.endsWith(".kt") || k.endsWith(".java"));
  const xmlFiles = Object.entries(files).filter(([k]) => k.endsWith(".xml") && !k.endsWith("AndroidManifest.xml"));
  const mainSource = ktFiles.map(([, v]) => v).join("\n") + "\n" + xmlFiles.map(([, v]) => v).join("\n");

  const textMatches = Array.from(mainSource.matchAll(/(?:Text\s*\(\s*(?:text\s*=\s*)?["']([^"']{1,120})["']|android:text=["']([^"']{1,120})["'])/g))
    .map((m) => m[1] || m[2])
    .filter(Boolean);

  const uniqueTexts = Array.from(new Set(textMatches)).slice(0, 12);
  const buttonMatches = Array.from(mainSource.matchAll(/(?:Button|FloatingActionButton|OutlinedButton)[\s\S]{0,140}?Text\s*\(\s*["']([^"']{1,60})["']/g))
    .map((m) => m[1])
    .filter(Boolean);
  const uniqueButtons = Array.from(new Set(buttonMatches)).slice(0, 6);
  const hasInputs = /TextField|OutlinedTextField|EditText/i.test(mainSource);
  const hasCards = /Card\s*[({]|Surface\s*[({]/i.test(mainSource);
  const hasList = /LazyColumn|RecyclerView|ListView/i.test(mainSource);

  const renderedTexts = uniqueTexts.filter((t) => !uniqueButtons.includes(t));

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(projectName)} — Android UI Design Preview</title>
  <script src="https://cdn.tailwindcss.com"></script>
</head>
<body class="min-h-screen bg-slate-950 text-slate-100 flex flex-col items-center justify-center p-4 font-sans">
  <div class="max-w-md w-full mb-4 px-3.5 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs leading-relaxed">
    <div class="font-bold flex items-center gap-1.5 text-amber-300">
      <span>Android UI Design Preview (Not a Native Emulator)</span>
    </div>
    <p class="mt-0.5 text-[11px] text-amber-200/80">
      Interactive Compose/XML screen preview generated from your project sources. ${escapeHtml(toolchainMsg)} Export the Android Studio ZIP anytime.
    </p>
  </div>

  <div class="w-[340px] max-w-full h-[640px] rounded-[40px] border-[6px] border-slate-800 bg-[#121318] shadow-2xl overflow-hidden flex flex-col relative">
    <div class="h-8 px-5 flex items-center justify-between text-[11px] font-medium text-slate-300 bg-[#181920] shrink-0">
      <span>12:00</span>
      <div class="w-3 h-3 rounded-full bg-black border border-slate-700"></div>
      <div class="flex items-center gap-1.5">
        <span>5G</span>
        <span>98%</span>
      </div>
    </div>

    <div class="px-4 py-3 bg-[#1d2030] border-b border-white/10 flex items-center justify-between shrink-0">
      <div class="font-semibold text-base text-white truncate">${escapeHtml(projectName)}</div>
      <span class="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-mono">Material 3</span>
    </div>

    <div class="flex-1 overflow-y-auto p-4 space-y-3 bg-[#121318]">
      ${renderedTexts.length === 0 ? `<div class="p-4 rounded-2xl bg-[#1e2130] border border-white/10 text-sm text-slate-200">MainActivity Compose Surface</div>` : ""}
      ${renderedTexts
        .map((txt, i) =>
          i === 0
            ? `<h2 class="text-xl font-bold text-white tracking-tight">${escapeHtml(txt)}</h2>`
            : hasCards
            ? `<div class="p-3.5 rounded-2xl bg-[#1c1f2e] border border-white/10 text-sm text-slate-200 shadow-sm">${escapeHtml(txt)}</div>`
            : `<p class="text-sm text-slate-300 leading-relaxed">${escapeHtml(txt)}</p>`
        )
        .join("\n")}

      ${hasInputs ? `<div class="pt-1"><input type="text" placeholder="Material Input Field..." class="w-full px-3.5 py-2.5 rounded-xl bg-[#1e2130] border border-indigo-400/40 text-sm text-white placeholder-slate-400 focus:outline-none focus:border-indigo-400" /></div>` : ""}

      ${hasList ? `<div class="space-y-2 pt-1">${[1, 2, 3].map((n) => `<div class="p-3 rounded-xl bg-[#1a1d2a] border border-white/5 flex items-center justify-between text-xs"><span class="text-slate-200">List Item #${n}</span><span class="text-indigo-400">View</span></div>`).join("")}</div>` : ""}

      <div class="pt-3 flex flex-col gap-2">
        ${(uniqueButtons.length > 0 ? uniqueButtons : ["Action"])
          .map(
            (btnLabel) =>
              `<button onclick="var t=document.getElementById('toast');t.innerText='Tapped: '+this.innerText;t.style.opacity='1';setTimeout(function(){t.style.opacity='0'},1800)" class="w-full py-2.5 px-4 rounded-full bg-indigo-500 hover:bg-indigo-400 active:scale-[0.98] text-white text-sm font-medium transition-all shadow">${escapeHtml(btnLabel)}</button>`
          )
          .join("\n")}
      </div>

      <div class="mt-4 pt-3 border-t border-white/10 text-[11px] font-mono text-slate-400">
        Files detected: ${Object.keys(files).length} (${escapeHtml(ktFiles.map(([k]) => path.basename(k)).join(", ") || "MainActivity.kt")})
      </div>
    </div>

    <div id="toast" style="opacity:0;transition:opacity 0.2s" class="absolute bottom-10 left-1/2 -translate-x-1/2 px-3 py-1.5 rounded-full bg-slate-800 border border-white/15 text-xs text-white pointer-events-none"></div>

    <div class="h-6 bg-[#121318] flex items-center justify-center shrink-0">
      <div class="w-24 h-1 rounded-full bg-slate-600"></div>
    </div>
  </div>
</body>
</html>`;
}

interface PersistedCodexRunSession {
  runId: string;
  projectId: string;
  ownerId: string;
  status: "running" | "completed" | "failed" | "cancelled";
  events: CodexStreamChunk[];
  result?: any;
  error?: string;
  updatedAt: number;
}

interface CodexRunSession extends PersistedCodexRunSession {
  abortController: AbortController;
}

const CODEX_RUN_KV_NAMESPACE = "codex_agent_runs";
const CODEX_PREVIEW_KV_NAMESPACE = "codex_preview_cache";
const codexAgentRunStore = new Map<string, CodexRunSession>();
const codexRunLastPersistAt = new Map<string, number>();
let lastKvRunPruneAt = 0;

function toPersistedCodexRun(session: CodexRunSession): PersistedCodexRunSession {
  return {
    runId: session.runId,
    projectId: session.projectId,
    ownerId: session.ownerId,
    status: session.status,
    events: session.events,
    result: session.result,
    error: session.error,
    updatedAt: session.updatedAt,
  };
}

function formatCodexError(err: any, fallback: string, context?: string): string {
  const raw = err?.message ? String(err.message) : err ? String(err) : "";
  const statusOrCode = err?.status || err?.statusCode || err?.code;
  const prefix = context ? `${context}: ` : "";
  const base = raw || fallback;
  if (statusOrCode && !base.includes(String(statusOrCode))) {
    return `${prefix}${base} (${statusOrCode})`;
  }
  return `${prefix}${base}`;
}

async function persistCodexRunSession(session: CodexRunSession, immediate = false): Promise<void> {
  const now = Date.now();
  const lastAt = codexRunLastPersistAt.get(session.runId) || 0;
  if (!immediate && session.status === "running" && now - lastAt < 1500) {
    return;
  }
  codexRunLastPersistAt.set(session.runId, now);
  try {
    await kvSet<PersistedCodexRunSession>(
      CODEX_RUN_KV_NAMESPACE,
      session.runId,
      toPersistedCodexRun(session)
    );
  } catch (err: any) {
    console.warn(`[CodexRoutes] Failed to persist run ${session.runId}:`, err?.message || err);
  }
}

async function getCodexRunSession(runId: string): Promise<CodexRunSession | null> {
  const l1 = codexAgentRunStore.get(runId);
  if (l1) return l1;

  try {
    const persisted = await kvGet<PersistedCodexRunSession>(CODEX_RUN_KV_NAMESPACE, runId);
    if (!persisted || !persisted.runId) return null;
    const cutoff = Date.now() - CODEX_RUN_STORE_TTL_MS;
    if (persisted.updatedAt < cutoff) {
      void kvDelete(CODEX_RUN_KV_NAMESPACE, runId).catch(() => {});
      return null;
    }
    const hydrated: CodexRunSession = {
      ...persisted,
      events: Array.isArray(persisted.events) ? persisted.events : [],
      abortController: new AbortController(),
    };
    codexAgentRunStore.set(runId, hydrated);
    return hydrated;
  } catch (err: any) {
    console.warn(`[CodexRoutes] Failed to load run ${runId} from KV:`, err?.message || err);
    return null;
  }
}

function pruneExpiredCodexRuns() {
  const now = Date.now();
  const cutoff = now - CODEX_RUN_STORE_TTL_MS;
  for (const [id, session] of codexAgentRunStore.entries()) {
    if (session.status !== "running" && session.updatedAt < cutoff) {
      codexAgentRunStore.delete(id);
      codexRunLastPersistAt.delete(id);
    }
  }
  if (now - lastKvRunPruneAt > 60_000) {
    lastKvRunPruneAt = now;
    void (async () => {
      try {
        const items = await kvListByPrefix<PersistedCodexRunSession>(CODEX_RUN_KV_NAMESPACE);
        for (const item of items) {
          const val = item.value;
          if (!val || (val.status !== "running" && val.updatedAt < cutoff) || val.updatedAt < cutoff) {
            await kvDelete(CODEX_RUN_KV_NAMESPACE, item.key).catch(() => {});
          }
        }
      } catch {}
    })();
  }
}

export function createCodexRouter(options: { authAdmin?: any } = {}): express.Router {
  const router = express.Router();
  const authAdmin = options.authAdmin;

  // 1. Real Autonomous Server-Side AI Coding Agent SSE Endpoint (with Run-Store Resumption)
  router.post("/api/codex/agent/run", async (req, res) => {
    pruneExpiredCodexRuns();
    const body = req.body || {};
    const projectId = String(body.projectId || `proj_${Date.now()}`);
    const requester = await getVerifiedRequester(req, authAdmin);
    const ownerId = requester.uid;
    const runId = String(body.runId || `run_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    const prompt = String(body.prompt || "").trim();
    if (!prompt) {
      return res.status(400).json({ error: "Missing agent prompt" });
    }

    if (codexSandboxManager.getOwnerForProject(projectId)) {
      if (!codexSandboxManager.verifyOwnership(projectId, ownerId, false)) {
        return res.status(403).json({ error: "Forbidden: project workspace belongs to another user." });
      }
    }

    req.setTimeout(0);
    res.setTimeout(0);
    req.socket?.setTimeout(0);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("X-Accel-Buffering", "no");
    res.setHeader("X-Codex-Run-Id", runId);
    if (typeof (res as any).flushHeaders === "function") {
      (res as any).flushHeaders();
    }

    const abortController = new AbortController();
    const session: CodexRunSession = {
      runId,
      projectId,
      ownerId,
      status: "running",
      events: [],
      abortController,
      updatedAt: Date.now(),
    };
    codexAgentRunStore.set(runId, session);
    void persistCodexRunSession(session, true);

    let sseClosed = false;
    res.on("close", () => {
      // Do NOT abort the autonomous agent if the HTTP socket drops temporarily
      // (e.g. mobile browser backgrounding or proxy timeout); client will resume via GET /runs/:runId.
      // Explicit user stop calls POST /api/codex/agent/runs/:runId/cancel.
      sseClosed = true;
    });

    try {
      res.write(": connected\n\n");
    } catch {
      sseClosed = true;
    }

    const keepaliveTimer = setInterval(() => {
      if (!sseClosed && !res.writableEnded && !abortController.signal.aborted) {
        try {
          res.write(": keepalive\n\n");
        } catch {
          sseClosed = true;
        }
      }
    }, CODEX_SSE_KEEPALIVE_INTERVAL_MS);

    const recordAndWriteEvent = (payload: CodexStreamChunk) => {
      session.updatedAt = Date.now();
      session.events.push(payload);
      // Cap retained events safely while preserving latest state
      if (session.events.length > CODEX_RUN_EVENT_BUFFER_CAP) {
        session.events.splice(0, session.events.length - CODEX_RUN_EVENT_BUFFER_CAP);
      }
      const isMilestone = payload.type === "done" || payload.type === "error" || payload.type === "status";
      void persistCodexRunSession(session, isMilestone);
      if (!sseClosed && !res.writableEnded) {
        try {
          res.write(`data: ${JSON.stringify(payload)}\n\n`);
        } catch {
          sseClosed = true;
        }
      }
    };

    try {
      const userGeminiKeys = extractUserGeminiApiKeysFromRequest(req);
      const result = await runCodexAgentEngine({
        projectId,
        ownerId,
        prompt,
        projectName: String(body.projectName || "Adi Codex App"),
        frameworkHint: body.framework,
        existingFiles: body.files || {},
        history: Array.isArray(body.history) ? body.history : [],
        attachments: Array.isArray(body.attachments) ? body.attachments : [],
        modelName: body.modelName,
        mode: body.mode || "default",
        approvedPlan: body.approvedPlan,
        secrets: body.secrets || {},
        userGeminiKeys,
        isPublic: Boolean(body.isPublic),
        maxRepairRetries: typeof body.maxRepairRetries === "number" ? body.maxRepairRetries : undefined,
        signal: abortController.signal,
        onEvent: (chunk: CodexStreamChunk) => recordAndWriteEvent(chunk),
      });

      session.status = "completed";
      session.result = result;
      session.updatedAt = Date.now();
      recordAndWriteEvent({ type: "done", result });
      await persistCodexRunSession(session, true);
      if (ownerId && ownerId !== "anonymous") {
        const projLabel = String(body.projectName || "Adi Codex App").slice(0, 60);
        emitBackendNotificationSafe({
          userId: ownerId,
          eventId: `codex_done_${runId}`,
          category: "codex",
          eventType: "task_completed",
          title: "Codex task completed",
          body: `${projLabel} finished running successfully.`,
          deepLink: "/?mode=codex",
          metadata: { projectId, runId },
        });
      }
    } catch (err: any) {
      const msg = formatCodexError(err, "Agent execution failed");
      if (err?.message === "Agent cancelled by user" || abortController.signal.aborted) {
        session.status = "cancelled";
        session.error = "Agent cancelled by user";
      } else {
        console.error(`[CodexRoutes] /api/codex/agent/run failed (${runId}):`, msg);
        session.status = "failed";
        session.error = msg;
        recordAndWriteEvent({ type: "error", error: msg });
        if (ownerId && ownerId !== "anonymous") {
          const projLabel = String(body.projectName || "Adi Codex App").slice(0, 60);
          emitBackendNotificationSafe({
            userId: ownerId,
            eventId: `codex_fail_${runId}`,
            category: "codex",
            eventType: "operation_failed",
            title: "Codex task failed",
            body: `${projLabel}: ${msg.slice(0, 120)}`,
            deepLink: "/?mode=codex",
            metadata: { projectId, runId },
          });
        }
      }
      session.updatedAt = Date.now();
      await persistCodexRunSession(session, true);
    } finally {
      clearInterval(keepaliveTimer);
      if (!sseClosed && !res.writableEnded) {
        try {
          res.write("data: [DONE]\n\n");
          res.end();
        } catch {}
      }
    }
  });

  // 1b. Poll/Resume Codex Agent Run Events if SSE stream dropped before completion
  router.get("/api/codex/agent/runs/:runId", async (req, res) => {
    pruneExpiredCodexRuns();
    const { runId } = req.params;
    const session = await getCodexRunSession(runId);
    if (!session) {
      return res.status(404).json({ error: "Codex run session not found or expired" });
    }
    const requester = await getVerifiedRequester(req, authAdmin);
    if (session.ownerId && session.ownerId !== "anonymous" && requester.uid !== session.ownerId) {
      return res.status(403).json({ error: "Forbidden: run belongs to another user" });
    }
    const rawAfter = Number(req.query.after ?? 0);
    const after = Number.isFinite(rawAfter) && rawAfter >= 0 ? Math.floor(rawAfter) : 0;
    const missedEvents = session.events.slice(after);
    return res.json({
      runId: session.runId,
      status: session.status,
      nextIndex: session.events.length,
      events: missedEvents,
      result: session.result,
      error: session.error,
    });
  });

  // 1c. Explicitly Cancel a Running Codex Agent Session
  router.post("/api/codex/agent/runs/:runId/cancel", async (req, res) => {
    const { runId } = req.params;
    const session = await getCodexRunSession(runId);
    if (!session) {
      return res.json({ success: true, found: false });
    }
    const requester = await getVerifiedRequester(req, authAdmin);
    if (session.ownerId && session.ownerId !== "anonymous" && requester.uid !== session.ownerId) {
      return res.status(403).json({ error: "Forbidden" });
    }
    if (session.status === "running") {
      session.status = "cancelled";
      session.error = "Agent cancelled by user";
      session.updatedAt = Date.now();
      session.abortController.abort();
      codexSandboxManager.cancelActiveCommand(session.projectId);
      await persistCodexRunSession(session, true);
    }
    return res.json({ success: true, found: true, status: session.status });
  });

  // 2. Sync workspace & start/update framework runtime via CodexRuntimeManager
  router.post("/api/codex/sandbox/:projectId/sync", async (req, res) => {
    try {
      const { projectId } = req.params;
      const requester = await getVerifiedRequester(req, authAdmin);
      const ownerId = requester.uid;
      const { files = {}, projectName = "Adi Codex App", framework, secrets = {}, isPublic = false, startServer = true, overrideFramework } = req.body || {};

      if (codexSandboxManager.getOwnerForProject(projectId)) {
        if (!codexSandboxManager.verifyOwnership(projectId, ownerId, false)) {
          return res.status(403).json({ error: "Forbidden: project workspace belongs to another user." });
        }
      }

      const ctx: SandboxContext = { projectId, ownerId, projectName, files, secrets, isPublic: Boolean(isPublic) };
      const runtime = await codexRuntimeManager.syncAndStart(ctx, {
        startServer: Boolean(startServer),
        overrideFramework: overrideFramework || framework,
      });

      return res.json({
        success: true,
        framework: runtime.framework,
        detectedFrom: runtime.detectedFrom,
        previewUrl: runtime.previewUrl,
        runtime,
      });
    } catch (err: any) {
      const msg = formatCodexError(err, "Sync failed", "Sandbox sync");
      const code = msg.includes("Access denied") ? 403 : 500;
      console.warn(`[CodexRoutes] /sandbox/${req.params.projectId}/sync failed:`, msg);
      return res.status(code).json({ error: msg });
    }
  });

  // 2b. Runtime Status, Restart, Framework Switch, Error & Console Endpoints
  router.get("/api/codex/sandbox/:projectId/runtime/status", async (req, res) => {
    const { projectId } = req.params;
    const access = await checkSandboxAccess(req, projectId, false, authAdmin);
    if (!access.allowed) {
      return res.status(403).json({ error: "Forbidden" });
    }
    return res.json({
      runtime: codexRuntimeManager.getStatus(projectId),
      provider: getActiveSandboxProviderStatus(),
    });
  });

  router.post("/api/codex/sandbox/:projectId/runtime/restart", async (req, res) => {
    try {
      const { projectId } = req.params;
      const requester = await getVerifiedRequester(req, authAdmin);
      const ownerId = requester.uid;
      if (codexSandboxManager.getOwnerForProject(projectId) && !codexSandboxManager.verifyOwnership(projectId, ownerId, false)) {
        return res.status(403).json({ error: "Forbidden" });
      }
      const { files = {}, projectName = "Adi Codex App", framework, secrets = {}, isPublic = false } = req.body || {};
      const wsFiles = Object.keys(files).length > 0 ? files : codexSandboxManager.listFiles(projectId, ownerId);
      const ctx: SandboxContext = { projectId, ownerId, projectName, files: wsFiles, secrets, isPublic: Boolean(isPublic) };
      const runtime = await codexRuntimeManager.syncAndStart(ctx, {
        startServer: true,
        forceRestart: true,
        overrideFramework: framework,
      });
      return res.json({ success: true, runtime });
    } catch (err: any) {
      return res.status(500).json({ error: formatCodexError(err, "Runtime restart failed", "Runtime restart") });
    }
  });

  router.post("/api/codex/sandbox/:projectId/runtime/framework", async (req, res) => {
    try {
      const { projectId } = req.params;
      const requester = await getVerifiedRequester(req, authAdmin);
      const ownerId = requester.uid;
      if (codexSandboxManager.getOwnerForProject(projectId) && !codexSandboxManager.verifyOwnership(projectId, ownerId, false)) {
        return res.status(403).json({ error: "Forbidden" });
      }
      const { framework, files = {}, projectName = "Adi Codex App", secrets = {}, isPublic = false, restart = true } = req.body || {};
      if (!framework) {
        return res.status(400).json({ error: "Missing framework" });
      }
      if (framework === "Auto") {
        codexRuntimeManager.clearFrameworkOverride(projectId);
      } else {
        codexRuntimeManager.setFrameworkOverride(projectId, framework);
      }
      const wsFiles = Object.keys(files).length > 0 ? files : codexSandboxManager.listFiles(projectId, ownerId);
      const ctx: SandboxContext = { projectId, ownerId, projectName, files: wsFiles, secrets, isPublic: Boolean(isPublic) };
      const runtime = restart
        ? await codexRuntimeManager.syncAndStart(ctx, { startServer: true, forceRestart: true, overrideFramework: framework })
        : codexRuntimeManager.getStatus(projectId);
      return res.json({ success: true, framework: runtime?.framework || framework, runtime });
    } catch (err: any) {
      return res.status(500).json({ error: formatCodexError(err, "Failed to switch framework", "Framework switch") });
    }
  });

  router.post("/api/codex/sandbox/:projectId/runtime/error", async (req, res) => {
    const { projectId } = req.params;
    const access = await checkSandboxAccess(req, projectId, true, authAdmin);
    if (!access.allowed) {
      return res.status(403).json({ error: "Forbidden" });
    }
    const { message, stack, level = "error", source = "browser" } = req.body || {};
    if (!message) return res.status(400).json({ error: "Missing message" });
    const entry = codexRuntimeManager.recordConsoleEvent(projectId, { level, source, message: String(message), stack });
    return res.json({ success: true, entry });
  });

  router.delete("/api/codex/sandbox/:projectId/runtime/console", async (req, res) => {
    const { projectId } = req.params;
    const requester = await getVerifiedRequester(req, authAdmin);
    const ownerId = requester.uid;
    if (codexSandboxManager.getOwnerForProject(projectId) && !codexSandboxManager.verifyOwnership(projectId, ownerId, false)) {
      return res.status(403).json({ error: "Forbidden" });
    }
    codexRuntimeManager.clearConsole(projectId);
    return res.json({ success: true });
  });

  // 3. Create / Edit / Delete individual workspace file
  router.post("/api/codex/sandbox/:projectId/file", async (req, res) => {
    try {
      const { projectId } = req.params;
      const requester = await getVerifiedRequester(req, authAdmin);
      const ownerId = requester.uid;
      const { action = "write", path: relPath, content = "" } = req.body || {};

      if (codexSandboxManager.getOwnerForProject(projectId) && !codexSandboxManager.verifyOwnership(projectId, ownerId, false)) {
        return res.status(403).json({ error: "Forbidden: cannot modify another user's workspace." });
      }
      if (!relPath) return res.status(400).json({ error: "Missing file path" });

      codexSandboxManager.touchActivity(projectId);
      if (action === "delete") {
        const deleted = codexSandboxManager.deleteFile(projectId, ownerId, String(relPath));
        return res.json({ success: true, deleted, path: relPath });
      }
      const written = codexSandboxManager.writeFile(projectId, ownerId, String(relPath), String(content));
      return res.json({ success: true, ...written });
    } catch (err: any) {
      return res.status(400).json({ error: formatCodexError(err, "File operation failed", "Sandbox file operation") });
    }
  });

  // 4. Install dependencies / Lint / Typecheck / Test / Build / Start / Stop
  router.post("/api/codex/sandbox/:projectId/:action(install|lint|typecheck|test|build|start|stop)", async (req, res) => {
    try {
      const { projectId, action } = req.params;
      const requester = await getVerifiedRequester(req, authAdmin);
      const ownerId = requester.uid;
      const { files = {}, projectName = "Adi Codex App", framework, secrets = {}, isPublic = false } = req.body || {};

      if (codexSandboxManager.getOwnerForProject(projectId) && !codexSandboxManager.verifyOwnership(projectId, ownerId, false)) {
        return res.status(403).json({ error: "Forbidden: project workspace belongs to another user." });
      }

      if (Object.keys(files).length > 0) {
        codexSandboxManager.syncFiles(projectId, ownerId, files, secrets, Boolean(isPublic));
      }
      const wsFiles = Object.keys(files).length > 0 ? files : codexSandboxManager.listFiles(projectId, ownerId);
      const ctx: SandboxContext = { projectId, ownerId, projectName, files: wsFiles, secrets, isPublic: Boolean(isPublic) };

      if (action === "start") {
        const runtime = await codexRuntimeManager.syncAndStart(ctx, { startServer: true, forceRestart: true, overrideFramework: framework });
        return res.json({ framework: runtime.framework, success: runtime.state === "running", ...runtime });
      }
      if (action === "stop") {
        const runtime = await codexRuntimeManager.stopRuntime(ctx);
        return res.json({ success: true, ...runtime });
      }

      const { framework: resolvedFw, result } = await codexRuntimeManager.runAction(
        action as "install" | "lint" | "typecheck" | "test" | "build",
        ctx
      );
      return res.json({ framework: resolvedFw, ...result, apkAvailable: Boolean(result.apkPath) });
    } catch (err: any) {
      const msg = formatCodexError(err, "Sandbox operation failed", `Sandbox ${req.params.action}`);
      console.warn(`[CodexRoutes] /sandbox/${req.params.projectId}/${req.params.action} failed:`, msg);
      return res.status(500).json({ error: msg });
    }
  });

  // 5. Real Terminal Execution Endpoint (JSON)
  router.post("/api/codex/sandbox/:projectId/exec", async (req, res) => {
    try {
      const { projectId } = req.params;
      const requester = await getVerifiedRequester(req, authAdmin);
      const ownerId = requester.uid;
      const { command, timeoutMs } = req.body || {};

      if (codexSandboxManager.getOwnerForProject(projectId) && !codexSandboxManager.verifyOwnership(projectId, ownerId, false)) {
        return res.status(403).json({ error: "Forbidden: terminal access denied for another user's project." });
      }
      if (!command || typeof command !== "string") {
        return res.status(400).json({ error: "Missing command" });
      }
      const resolvedTimeout = Math.min(300000, Math.max(5000, Number(timeoutMs) || 120000));
      const result = await codexSandboxManager.execCommand(projectId, ownerId, command, { timeoutMs: resolvedTimeout });
      return res.json(result);
    } catch (err: any) {
      return res.status(500).json({ error: formatCodexError(err, "Command execution failed", "Sandbox exec") });
    }
  });

  // 5b. Real-Time Streaming Terminal Execution Endpoint (SSE)
  router.post("/api/codex/sandbox/:projectId/exec/stream", async (req, res) => {
    const { projectId } = req.params;
    const requester = await getVerifiedRequester(req, authAdmin);
    const ownerId = requester.uid;
    const { command, files, timeoutMs } = req.body || {};

    if (codexSandboxManager.getOwnerForProject(projectId) && !codexSandboxManager.verifyOwnership(projectId, ownerId, false)) {
      return res.status(403).json({ error: "Forbidden: terminal access denied for another user's project." });
    }
    if (!command || typeof command !== "string") {
      return res.status(400).json({ error: "Missing command" });
    }

    if (files && typeof files === "object" && Object.keys(files).length > 0) {
      codexSandboxManager.syncFiles(projectId, ownerId, files);
    }

    req.setTimeout(0);
    res.setTimeout(0);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("X-Accel-Buffering", "no");
    if (typeof (res as any).flushHeaders === "function") {
      (res as any).flushHeaders();
    }

    const abortController = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) {
        abortController.abort();
        codexSandboxManager.cancelActiveCommand(projectId);
      }
    });

    const emitChunk = (payload: any) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    try {
      const resolvedTimeout = Math.min(300000, Math.max(5000, Number(timeoutMs) || 180000));
      const result = await codexSandboxManager.execCommand(projectId, ownerId, command, {
        timeoutMs: resolvedTimeout,
        signal: abortController.signal,
        onOutput: (stream, chunk) => {
          emitChunk({ type: "output", stream, chunk });
        },
      });
      emitChunk({ type: "done", result });
    } catch (err: any) {
      emitChunk({ type: "error", error: formatCodexError(err, "Command stream failed", "Sandbox command stream") });
    } finally {
      if (!res.writableEnded) {
        res.write("data: [DONE]\n\n");
        res.end();
      }
    }
  });

  // 5c. Stop/Cancel active sandbox command
  router.post("/api/codex/sandbox/:projectId/exec/stop", async (req, res) => {
    const { projectId } = req.params;
    const requester = await getVerifiedRequester(req, authAdmin);
    const ownerId = requester.uid;
    if (codexSandboxManager.getOwnerForProject(projectId) && !codexSandboxManager.verifyOwnership(projectId, ownerId, false)) {
      return res.status(403).json({ error: "Forbidden" });
    }
    const cancelled = codexSandboxManager.cancelActiveCommand(projectId);
    return res.json({ success: true, cancelled });
  });

  // 5d. Project Index & Provider Status
  router.post("/api/codex/sandbox/:projectId/index", async (req, res) => {
    try {
      const { projectId } = req.params;
      const requester = await getVerifiedRequester(req, authAdmin);
      const ownerId = requester.uid;
      const { files, framework } = req.body || {};

      if (codexSandboxManager.getOwnerForProject(projectId) && !codexSandboxManager.verifyOwnership(projectId, ownerId, false)) {
        return res.status(403).json({ error: "Forbidden" });
      }
      const wsFiles = files && Object.keys(files).length > 0 ? files : codexSandboxManager.listFiles(projectId, ownerId);
      const index = buildProjectIndex(wsFiles, framework);
      return res.json({
        success: true,
        sandboxProvider: getActiveSandboxProviderStatus(),
        index,
      });
    } catch (err: any) {
      return res.status(500).json({ error: formatCodexError(err, "Indexing failed", "Project indexing") });
    }
  });

  // 6. Real Sandbox Logs & Diagnostics Endpoints
  router.get("/api/codex/sandbox/:projectId/logs", async (req, res) => {
    const { projectId } = req.params;
    const access = await checkSandboxAccess(req, projectId, false, authAdmin);
    if (!access.allowed) {
      return res.status(403).json({ error: "Forbidden: unauthorized log access" });
    }
    const info = codexSandboxManager.getProcessInfo(projectId);
    return res.json({
      running: info?.state === "running",
      info,
      logs: info?.logs || [],
      errors: info?.errors || [],
    });
  });

  router.get("/api/codex/sandbox/:projectId/errors", async (req, res) => {
    const { projectId } = req.params;
    const access = await checkSandboxAccess(req, projectId, false, authAdmin);
    if (!access.allowed) {
      return res.status(403).json({ error: "Forbidden" });
    }
    return res.json({
      diagnostics: codexSandboxManager.getDiagnostics(projectId),
      runtimeErrors: codexSandboxManager.getProcessInfo(projectId)?.errors || [],
    });
  });

  // 7. Download Real Compiled Android APK (never fake)
  router.get("/api/codex/sandbox/:projectId/apk", async (req, res) => {
    const { projectId } = req.params;
    const access = await checkSandboxAccess(req, projectId, true, authAdmin);
    if (!access.allowed) {
      return res.status(403).json({ error: "Forbidden" });
    }
    const ws = codexSandboxManager.getWorkspacePath(projectId, access.ownerId);
    const apkPath = path.join(ws, "app", "build", "outputs", "apk", "debug", "app-debug.apk");
    if (!fs.existsSync(apkPath)) {
      return res.status(404).json({
        error: "APK not built yet or Android JDK/Gradle/SDK toolchain is missing on this execution container. Download the Android Studio project ZIP to compile locally.",
      });
    }
    res.download(apkPath, `${projectId}-debug.apk`);
  });

  // 8. Android UI Design Preview Endpoint (Honest label: NOT a native emulator unless ANDROID_EMULATOR_URL is set)
  router.get("/api/codex/sandbox/:projectId/android-preview", async (req, res) => {
    const { projectId } = req.params;
    const access = await checkSandboxAccess(req, projectId, true, authAdmin);
    if (!access.allowed) {
      return res.status(403).send("<h3>403 Forbidden: Preview access denied</h3>");
    }
    applyPreviewCorsHeaders(res);
    const emulatorUrl = String(process.env.ANDROID_EMULATOR_URL || "").trim();
    if (emulatorUrl) {
      const html = `<!doctype html><html lang="en"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>Android Emulator</title><style>html,body,iframe{margin:0;padding:0;width:100%;height:100%;border:0;background:#050714}</style></head><body><iframe src="${escapeHtml(emulatorUrl)}" allow="autoplay;fullscreen"></iframe></body></html>`;
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      return res.send(html);
    }
    const files = codexSandboxManager.listFiles(projectId, access.ownerId);
    const adapter = getFrameworkAdapter("Android");
    const html = renderAndroidUiPreviewHtml(
      String(req.query.name || "Android App"),
      files,
      adapter.collectLogs({ projectId, ownerId: access.ownerId, projectName: "Android App", files })[0] || ""
    );
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    return res.send(html);
  });

  // 8b. Flutter UI Design Preview Endpoint (Honest label: NOT a native Flutter VM)
  router.get("/api/codex/sandbox/:projectId/flutter-preview", async (req, res) => {
    const { projectId } = req.params;
    const access = await checkSandboxAccess(req, projectId, true, authAdmin);
    if (!access.allowed) {
      return res.status(403).send("<h3>403 Forbidden: Preview access denied</h3>");
    }
    applyPreviewCorsHeaders(res);
    const files = codexSandboxManager.listFiles(projectId, access.ownerId);
    const dartSource = Object.entries(files)
      .filter(([k]) => k.endsWith(".dart"))
      .map(([, v]) => v)
      .join("\n");
    const strings = Array.from(dartSource.matchAll(/Text\s*\(\s*['"]([^'"]{1,100})['"]/g))
      .map((m) => m[1])
      .filter(Boolean)
      .slice(0, 12);
    const projectName = String(req.query.name || "Flutter App");
    const html = `<!doctype html><html lang="en"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>${escapeHtml(projectName)} — Flutter UI Design Preview</title><script src="https://cdn.tailwindcss.com"></script></head><body class="min-h-screen bg-slate-950 text-slate-100 flex flex-col items-center justify-center p-4 font-sans"><div class="max-w-md w-full mb-4 px-3.5 py-2.5 rounded-xl bg-sky-500/10 border border-sky-500/30 text-sky-200 text-xs"><div class="font-bold text-sky-300">Flutter UI Design Preview (Not a Native Flutter Runtime)</div><p class="mt-0.5 text-[11px] text-sky-200/80">Structural Material widget preview parsed from Dart files. Export ZIP to run natively with Flutter SDK.</p></div><div class="w-[340px] max-w-full h-[620px] rounded-[36px] border-[6px] border-slate-800 bg-[#0f172a] shadow-2xl overflow-hidden flex flex-col"><div class="px-4 py-3 bg-sky-600 text-white font-semibold flex items-center justify-between"><span>${escapeHtml(projectName)}</span><span class="text-[10px] px-2 py-0.5 rounded-full bg-white/20">Flutter Material</span></div><div class="flex-1 overflow-y-auto p-4 space-y-3">${(strings.length ? strings : ["Scaffold Material Body", "lib/main.dart"]).map((s, i) => i === 0 ? `<h2 class="text-lg font-bold text-white">${escapeHtml(s)}</h2>` : `<div class="p-3 rounded-xl bg-slate-800/80 border border-white/10 text-sm text-slate-200">${escapeHtml(s)}</div>`).join("")}</div><div class="p-3 border-t border-white/10 text-[11px] font-mono text-slate-400">Dart files: ${Object.keys(files).filter((k) => k.endsWith(".dart")).length}</div></div></body></html>`;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    return res.send(html);
  });

  // 9. Unified Sandbox Preview Proxy
  router.all(["/api/codex/sandbox/:projectId/preview", "/api/codex/sandbox/:projectId/preview/*"], async (req, res) => {
    applyPreviewCorsHeaders(res);
    if (req.method === "OPTIONS") {
      return res.status(204).end();
    }

    const { projectId } = req.params;
    const access = await checkSandboxAccess(req, projectId, true, authAdmin);
    if (!access.allowed) {
      return res
        .status(403)
        .send("<!doctype html><html><body style='background:#090d1a;color:#f87171;font-family:sans-serif;padding:32px'><h2>403 Forbidden</h2><p>This Codex project preview is private.</p></body></html>");
    }

    codexSandboxManager.touchActivity(projectId);

    if (req.query.token) {
      const safeCookieKey = `adi_codex_pt_${projectId.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
      const isHttps = Boolean(
        req.secure || String(req.headers["x-forwarded-proto"] || "").toLowerCase().includes("https")
      );
      res.cookie(safeCookieKey, String(req.query.token), {
        path: `/api/codex/sandbox/${encodeURIComponent(projectId)}`,
        httpOnly: true,
        sameSite: isHttps ? "none" : "lax",
        secure: isHttps,
      });
    }

    const providerStatus = getActiveSandboxProviderStatus();
    if (providerStatus.mode === "external" && providerStatus.configured && codexExternalSandbox.getApiUrl()) {
      try {
        const remoteBase = codexExternalSandbox.getApiUrl()!;
        const target = `${remoteBase}${req.originalUrl}`;
        const fwdHeaders: Record<string, string> = {
          ...codexExternalSandbox.getAuthHeaders(),
        };
        if (req.headers["content-type"]) fwdHeaders["Content-Type"] = String(req.headers["content-type"]);
        const remoteRes = await fetch(target, {
          method: req.method,
          headers: fwdHeaders,
          body: req.method !== "GET" && req.method !== "HEAD" && req.body ? JSON.stringify(req.body) : undefined,
        });
        const ct = remoteRes.headers.get("content-type") || "application/octet-stream";
        res.status(remoteRes.status);
        res.setHeader("Content-Type", ct);
        applyPreviewCorsHeaders(res);
        if (ct.includes("text/html")) {
          const text = await remoteRes.text();
          return res.send(injectBridgeIntoHtml(text));
        }
        const buf = Buffer.from(await remoteRes.arrayBuffer());
        return res.send(buf);
      } catch (err: any) {
        return res.status(502).send(`External sandbox proxy error: ${escapeHtml(err?.message || String(err))}`);
      }
    }

    const proc = codexSandboxManager.getProcessInfo(projectId);

    if (proc && proc.port && (proc.state === "running" || proc.state === "starting")) {
      const targetUrl = req.originalUrl;
      const headers: Record<string, any> = { ...req.headers };
      delete headers.host;
      delete headers.connection;
      delete headers["keep-alive"];
      delete headers["transfer-encoding"];
      headers.host = `127.0.0.1:${proc.port}`;
      headers["accept-encoding"] = "identity";

      const proxyReq = http.request(
        {
          hostname: "127.0.0.1",
          port: proc.port,
          path: targetUrl,
          method: req.method,
          headers,
        },
        (proxyRes) => {
          const contentType = String(proxyRes.headers["content-type"] || "");
          const resHeaders: Record<string, any> = { ...proxyRes.headers };
          delete resHeaders["content-security-policy"];
          delete resHeaders["x-frame-options"];
          delete resHeaders["transfer-encoding"];
          delete resHeaders["connection"];
          delete resHeaders["keep-alive"];
          resHeaders["access-control-allow-origin"] = "*";
          resHeaders["cross-origin-resource-policy"] = "cross-origin";

          proxyRes.on("error", (err) => {
            if (!res.headersSent) {
              res.status(502).send(`Sandbox proxy upstream error: ${escapeHtml(err.message)}`);
            } else if (!res.writableEnded) {
              res.end();
            }
          });

          if (contentType.includes("text/html")) {
            const chunks: Buffer[] = [];
            proxyRes.on("data", (c) => chunks.push(Buffer.from(c)));
            proxyRes.on("end", () => {
              const rawHtml = Buffer.concat(chunks).toString("utf8");
              const bridged = injectBridgeIntoHtml(rawHtml);
              delete resHeaders["content-length"];
              delete resHeaders["content-encoding"];
              res.writeHead(proxyRes.statusCode || 200, resHeaders);
              res.end(bridged);
            });
          } else {
            res.writeHead(proxyRes.statusCode || 200, resHeaders);
            proxyRes.pipe(res);
          }
        }
      );

      proxyReq.setTimeout(30000, () => {
        proxyReq.destroy(new Error("Sandbox upstream timed out after 30s"));
      });

      proxyReq.on("error", (err) => {
        if (!res.headersSent) {
          res.status(502).send(
            `<!doctype html><html><body style='background:#090d1a;color:#fca5a5;font-family:monospace;padding:28px'><h3>Sandbox Dev Server Unreachable</h3><pre>${escapeHtml(err.message)}</pre></body></html>`
          );
        }
      });

      if (req.method !== "GET" && req.method !== "HEAD" && req.body && Object.keys(req.body).length > 0) {
        const bodyStr = JSON.stringify(req.body);
        proxyReq.setHeader("Content-Length", Buffer.byteLength(bodyStr));
        proxyReq.write(bodyStr);
      }
      proxyReq.end();
      return;
    }

    try {
      const workspaceDir = codexSandboxManager.getWorkspacePath(projectId, access.ownerId);
      const subPath = String((req.params as any)[0] || "index.html").replace(/^\/+/, "") || "index.html";
      const safeTarget = codexSandboxManager.resolveSafePath(workspaceDir, subPath);
      const safePublicTarget = codexSandboxManager.resolveSafePath(workspaceDir, `public/${subPath}`);

      let fileToServe = safeTarget;
      if (!fs.existsSync(fileToServe) || fs.statSync(fileToServe).isDirectory()) {
        if (fs.existsSync(safePublicTarget) && fs.statSync(safePublicTarget).isFile()) {
          fileToServe = safePublicTarget;
        } else {
          const indexCand = path.join(workspaceDir, "index.html");
          if (fs.existsSync(indexCand) && (!path.extname(subPath) || subPath === "/")) {
            fileToServe = indexCand;
          } else {
            return res.status(404).send(`Not found in sandbox: ${subPath}`);
          }
        }
      }

      if (/\.(ts|tsx|jsx)$/i.test(fileToServe) && !fileToServe.endsWith(".d.ts")) {
        const rawSource = fs.readFileSync(fileToServe, "utf8");
        const loader = fileToServe.endsWith(".tsx") ? "tsx" : fileToServe.endsWith(".jsx") ? "jsx" : "ts";
        const transformed = esbuild.transformSync(rawSource, { loader, target: "esnext" });
        res.setHeader("Content-Type", "application/javascript; charset=utf-8");
        res.setHeader("Cache-Control", "no-store");
        return res.send(transformed.code);
      }

      const mime = getMimeType(fileToServe);
      res.setHeader("Content-Type", mime);
      res.setHeader("Cache-Control", "no-store");
      if (mime.startsWith("text/html")) {
        const html = fs.readFileSync(fileToServe, "utf8");
        return res.send(injectBridgeIntoHtml(html, { isStaticHtml: true }));
      }
      return res.sendFile(fileToServe);
    } catch (err: any) {
      return res.status(400).send(`Sandbox preview error: ${err?.message || "Invalid path"}`);
    }
  });

  // Backward-compatible /api/codex/bundle wrapper
  router.post("/api/codex/bundle", async (req, res) => {
    try {
      const { project } = req.body || {};
      if (!project || !project.files) {
        return res.status(400).json({ error: "Missing project or files" });
      }
      const detected = detectProjectFramework(project.files, project.framework);
      const { bundleCodexProject } = await import("./codexServerBundler.js");
      const result = bundleCodexProject(project as CodexProject);
      return res.json({
        ...result,
        detectedFramework: detected.framework,
        detectionReason: detected.reason,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to inspect/bundle project" });
    }
  });

  const codexPreviewMemoryCache = new Map<string, { html: string; updatedAt: number }>();
  let lastKvPreviewPruneAt = 0;

  const pruneExpiredPreviews = () => {
    const now = Date.now();
    const cutoff = now - CODEX_PREVIEW_CACHE_TTL_MS;
    for (const [k, entry] of codexPreviewMemoryCache.entries()) {
      if (entry.updatedAt < cutoff) {
        codexPreviewMemoryCache.delete(k);
      }
    }
    if (now - lastKvPreviewPruneAt > 60_000) {
      lastKvPreviewPruneAt = now;
      void (async () => {
        try {
          const items = await kvListByPrefix<{ html: string; updatedAt: number }>(
            CODEX_PREVIEW_KV_NAMESPACE
          );
          for (const item of items) {
            if (!item.value || item.value.updatedAt < cutoff) {
              await kvDelete(CODEX_PREVIEW_KV_NAMESPACE, item.key).catch(() => {});
            }
          }
        } catch {}
      })();
    }
  };

  const getCodexPreviewCached = async (id: string): Promise<string | null> => {
    pruneExpiredPreviews();
    const now = Date.now();
    const l1 = codexPreviewMemoryCache.get(id);
    if (l1) {
      if (now - l1.updatedAt <= CODEX_PREVIEW_CACHE_TTL_MS) {
        return l1.html;
      }
      codexPreviewMemoryCache.delete(id);
    }
    try {
      const persisted = await kvGet<{ html: string; updatedAt: number }>(
        CODEX_PREVIEW_KV_NAMESPACE,
        id
      );
      if (
        persisted &&
        typeof persisted.html === "string" &&
        now - Number(persisted.updatedAt || 0) <= CODEX_PREVIEW_CACHE_TTL_MS
      ) {
        codexPreviewMemoryCache.set(id, persisted);
        return persisted.html;
      }
      if (persisted) {
        void kvDelete(CODEX_PREVIEW_KV_NAMESPACE, id).catch(() => {});
      }
    } catch {}
    return null;
  };

  router.get("/api/codex/preview/:id", async (req, res) => {
    try {
      const id = req.params.id;
      const cached = await getCodexPreviewCached(id);
      if (cached) {
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        return res.send(cached);
      }
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return res.send(
        "<!DOCTYPE html><html><body style='background:#090d1a;color:#94a3b8;font-family:sans-serif;padding:32px;text-align:center;'><h2>Preview not found or expired</h2><p>Please open or refresh the project in Adi Codex.</p></body></html>"
      );
    } catch (err: any) {
      const detail = formatCodexError(err, "Error rendering preview", "Error rendering preview");
      console.warn(`[CodexRoutes] /api/codex/preview/${req.params.id} failed:`, detail);
      res.status(500).send(escapeHtml(detail));
    }
  });

  return router;
}

export function handleCodexSandboxWsUpgrade(request: http.IncomingMessage, socket: net.Socket | Duplex, head: Buffer): boolean {
  try {
    const rawUrl = request.url || "";
    const m = rawUrl.match(/^\/api\/codex\/sandbox\/([^/]+)\/preview(\/.*)?$/);
    if (!m) return false;
    const projectId = decodeURIComponent(m[1]);
    const proc = codexSandboxManager.getProcessInfo(projectId);
    if (!proc || !proc.port || (proc.state !== "running" && proc.state !== "starting")) {
      return false;
    }

    const upstream = net.connect(proc.port, "127.0.0.1", () => {
      const headers = Object.entries(request.headers)
        .map(([k, v]) => {
          if (k.toLowerCase() === "host") return `host: 127.0.0.1:${proc.port}`;
          return `${k}: ${Array.isArray(v) ? v.join(", ") : v}`;
        })
        .join("\r\n");
      upstream.write(`${request.method || "GET"} ${rawUrl} HTTP/1.1\r\n${headers}\r\n\r\n`);
      if (head && head.length > 0) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });

    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
    return true;
  } catch {
    return false;
  }
}
