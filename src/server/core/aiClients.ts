import { AsyncLocalStorage } from "node:async_hooks";
import crypto from "node:crypto";
import { GoogleGenAI } from "@google/genai";
// Lazy-loaded & memoised server-side puter.js loader: never statically imported at module top-level
// so runtimes where puter.js's transitive dependencies (e.g. open@10) cannot load under CJS
// degrade to null/error without crashing server startup.
let memoizedInitPuter: ((token?: string) => any) | null | undefined;
let memoizedLoadPuterPromise: Promise<((token?: string) => any) | null> | null = null;

const initPuter: any = (token?: string) => {
  if (typeof memoizedInitPuter === "function") {
    return memoizedInitPuter(token);
  }
  if (memoizedInitPuter === undefined && !memoizedLoadPuterPromise) {
    void loadInitPuter();
  }
  throw new Error("puter.js is unavailable on this server runtime; puter features run in the browser.");
};

export const MAX_USER_GEMINI_KEYS = 3;

const geminiKeyContextStorage = new AsyncLocalStorage<string[]>();

export function normalizeGeminiKeysList(raw: unknown, maxKeys = MAX_USER_GEMINI_KEYS): string[] {
  let items: unknown[] = [];
  if (Array.isArray(raw)) {
    items = raw;
  } else if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) items = parsed;
      } catch {
        items = trimmed.split(/[\r\n,;]+/);
      }
    } else {
      items = trimmed.split(/[\r\n,;]+/);
    }
  } else {
    return [];
  }

  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    if (typeof item !== "string") continue;
    const cleaned = item.trim();
    if (!cleaned || cleaned === "MY_GEMINI_API_KEY" || cleaned.length < 10) continue;
    if (seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= maxKeys) break;
  }
  return out;
}

export function runWithGeminiKeyContext<T>(keys: string[], fn: () => T): T {
  const normalized = normalizeGeminiKeysList(keys);
  return geminiKeyContextStorage.run(normalized, fn);
}

export function getContextUserGeminiKeys(): string[] {
  return geminiKeyContextStorage.getStore() || [];
}

export function extractUserGeminiApiKeysFromRequest(req?: any): string[] {
  if (!req) return [];
  const headerKeys = req.headers?.["x-gemini-api-keys"];
  const singleHeaderKey = req.headers?.["x-gemini-api-key"];
  const bodyKeys = req.body?.geminiApiKeys;
  const bodySingle = req.body?.geminiApiKey;

  const combined = [
    ...normalizeGeminiKeysList(headerKeys),
    ...normalizeGeminiKeysList(singleHeaderKey),
    ...normalizeGeminiKeysList(bodyKeys),
    ...normalizeGeminiKeysList(bodySingle),
  ];
  return normalizeGeminiKeysList(combined);
}

export interface GeminiKeyEntry {
  key: string;
  label: string;
  tag: string;
  source: "user" | "env";
  priority: number;
}

export function getKeyCacheTag(apiKey: string): string {
  return crypto.createHash("sha256").update(apiKey).digest("hex").slice(0, 12);
}

export function resolveGeminiKeyPool(
  reqOrKeys?: any,
  options: { includeCodexEnv?: boolean } = {}
): GeminiKeyEntry[] {
  let userKeys: string[] = [];
  if (Array.isArray(reqOrKeys)) {
    userKeys = normalizeGeminiKeysList(reqOrKeys);
  } else if (reqOrKeys && typeof reqOrKeys === "object") {
    userKeys = extractUserGeminiApiKeysFromRequest(reqOrKeys);
  }
  if (userKeys.length === 0) {
    userKeys = getContextUserGeminiKeys();
  }

  const seen = new Set<string>();
  const pool: GeminiKeyEntry[] = [];

  userKeys.forEach((k, idx) => {
    if (seen.has(k)) return;
    seen.add(k);
    const label =
      idx === 0 ? "User Primary Key" : idx === 1 ? "User Fallback #1" : `User Fallback #${idx}`;
    pool.push({
      key: k,
      label,
      tag: `u_${getKeyCacheTag(k)}`,
      source: "user",
      priority: idx,
    });
  });

  const envCandidates: Array<{ name: string; value: string | undefined }> = options.includeCodexEnv
    ? [
        { name: "CODEX_GEMINI_API_KEY", value: process.env.CODEX_GEMINI_API_KEY },
        { name: "GEMINI_CODEX_API_KEY", value: process.env.GEMINI_CODEX_API_KEY },
        { name: "GEMINI_API_KEY_CODEX", value: process.env.GEMINI_API_KEY_CODEX },
        { name: "ADI_GEMINI_API_KEY", value: process.env.ADI_GEMINI_API_KEY },
        { name: "GEMINI_API_KEY", value: process.env.GEMINI_API_KEY },
        { name: "GOOGLE_API_KEY", value: process.env.GOOGLE_API_KEY },
      ]
    : [
        { name: "ADI_GEMINI_API_KEY", value: process.env.ADI_GEMINI_API_KEY },
        { name: "GEMINI_API_KEY", value: process.env.GEMINI_API_KEY },
        { name: "GOOGLE_API_KEY", value: process.env.GOOGLE_API_KEY },
      ];

  for (const envItem of envCandidates) {
    const trimmed = String(envItem.value || "").trim();
    if (!trimmed || trimmed === "MY_GEMINI_API_KEY" || seen.has(trimmed)) continue;
    seen.add(trimmed);
    pool.push({
      key: trimmed,
      label: `Env (${envItem.name})`,
      tag: `e_${getKeyCacheTag(trimmed)}`,
      source: "env",
      priority: pool.length,
    });
  }

  return pool;
}

export function getPreferredGeminiApiKey(
  reqOrKeys?: any,
  options: { includeCodexEnv?: boolean } = {}
): string {
  const pool = resolveGeminiKeyPool(reqOrKeys, options);
  return pool[0]?.key || "";
}

export function hasGeminiApiKey(reqOrKeys?: any): boolean {
  return resolveGeminiKeyPool(reqOrKeys).length > 0;
}

export function isInvalidApiKeyError(err: unknown): boolean {
  const msg = String((err as any)?.message || err || "");
  return (
    /API_KEY_INVALID|API key not valid|API key expired|invalid api key|unregistered callers/i.test(msg) ||
    ((/PERMISSION_DENIED|\b403\b|\b400\b|\b401\b/i.test(msg)) && /api[\s_-]?key/i.test(msg))
  );
}

export function isKeyFailoverWorthyError(err: unknown): boolean {
  const msg = String((err as any)?.message || err || "");
  return (
    isInvalidApiKeyError(err) ||
    /\b429\b|\b503\b|\b403\b|\b401\b|RESOURCE_EXHAUSTED|UNAVAILABLE|PERMISSION_DENIED|UNAUTHENTICATED|quota|rate[\s_-]?limit|high demand|overloaded|spike|timeout|timed out|ECONNRESET|ETIMEDOUT|fetch failed/i.test(
      msg
    )
  );
}

const aiClientsByKey = new Map<string, GoogleGenAI>();
export function getAIForKey(apiKey: string): GoogleGenAI {
  const cleaned = String(apiKey || "").trim();
  const tag = cleaned ? getKeyCacheTag(cleaned) : "default";
  const existing = aiClientsByKey.get(tag);
  if (existing) return existing;

  if (aiClientsByKey.size > 64) {
    const oldest = aiClientsByKey.keys().next().value;
    if (oldest) aiClientsByKey.delete(oldest);
  }

  const client = new GoogleGenAI({
    ...(cleaned ? { apiKey: cleaned } : {}),
    apiVersion: "v1beta",
    httpOptions: {
      apiVersion: "v1beta",
      headers: { "User-Agent": "aistudio-build" },
    },
  });
  aiClientsByKey.set(tag, client);
  return client;
}

export function getAI(reqOrKeys?: any): GoogleGenAI {
  const preferredKey = getPreferredGeminiApiKey(reqOrKeys);
  return getAIForKey(preferredKey);
}

const liveAiClientsByKey = new Map<string, GoogleGenAI>();
export function getLiveAIForKey(
  apiKey: string,
  apiVersion: "v1beta" | "v1alpha" = "v1beta"
): GoogleGenAI {
  const cleaned = String(apiKey || "").trim();
  const cacheKey = `${apiVersion}:${cleaned ? getKeyCacheTag(cleaned) : "default"}`;
  const existing = liveAiClientsByKey.get(cacheKey);
  if (existing) return existing;

  if (liveAiClientsByKey.size > 64) {
    const oldest = liveAiClientsByKey.keys().next().value;
    if (oldest) liveAiClientsByKey.delete(oldest);
  }

  const client = new GoogleGenAI({
    ...(cleaned ? { apiKey: cleaned } : {}),
    apiVersion,
    httpOptions: {
      apiVersion,
      headers: { "User-Agent": "aistudio-build" },
    },
  });
  liveAiClientsByKey.set(cacheKey, client);
  return client;
}

export function getLiveAI(
  apiVersion: "v1beta" | "v1alpha" = "v1beta",
  reqOrKeys?: any
): GoogleGenAI {
  const preferredKey = getPreferredGeminiApiKey(reqOrKeys);
  return getLiveAIForKey(preferredKey, apiVersion);
}

export const adiAstraRuntimeAvailability = new Map<
  string,
  { available: boolean; latencyMs: number; statusCode?: number; message?: string; checkedAt: number }
>();

export interface ProviderModelHealthRecord {
  model: string;
  healthy: boolean;
  consecutiveFailures: number;
  lastLatencyMs: number;
  lastStatusCode?: number;
  lastErrorCategory?: string;
  checkedAt: number;
}

const HEALTH_TTL_MS = 120_000;
export const providerModelRuntimeHealth = new Map<string, ProviderModelHealthRecord>();

export function recordModelRuntimeOutcome(
  modelName: string,
  outcome: { ok: boolean; latencyMs?: number; statusCode?: number; errorCategory?: string }
): void {
  if (!modelName) return;
  const prev = providerModelRuntimeHealth.get(modelName);
  if (outcome.ok) {
    providerModelRuntimeHealth.set(modelName, {
      model: modelName,
      healthy: true,
      consecutiveFailures: 0,
      lastLatencyMs: outcome.latencyMs ?? prev?.lastLatencyMs ?? 0,
      lastStatusCode: outcome.statusCode ?? 200,
      checkedAt: Date.now(),
    });
  } else {
    providerModelRuntimeHealth.set(modelName, {
      model: modelName,
      healthy: false,
      consecutiveFailures: (prev?.consecutiveFailures || 0) + 1,
      lastLatencyMs: outcome.latencyMs ?? prev?.lastLatencyMs ?? 5000,
      lastStatusCode: outcome.statusCode,
      lastErrorCategory: outcome.errorCategory,
      checkedAt: Date.now(),
    });
  }
}

export function getProviderModelHealth(modelName: string): ProviderModelHealthRecord | null {
  const rec = providerModelRuntimeHealth.get(modelName);
  if (!rec) return null;
  if (Date.now() - rec.checkedAt > HEALTH_TTL_MS) {
    providerModelRuntimeHealth.delete(modelName);
    return null;
  }
  return rec;
}

const exhaustedModelsCache = new Map<string, number>();

function getCooldownCacheKey(modelName: string, keyTag = "global"): string {
  return `${keyTag}::${modelName}`;
}

export function isModelExhausted(modelName: string, keyTag = "global"): boolean {
  const cacheKey = getCooldownCacheKey(modelName, keyTag);
  const expiry = exhaustedModelsCache.get(cacheKey);
  if (!expiry) return false;
  if (Date.now() > expiry) {
    exhaustedModelsCache.delete(cacheKey);
    return false;
  }
  return true;
}

export function markModelExhausted(modelName: string, durationMs = 300000, keyTag = "global") {
  exhaustedModelsCache.set(getCooldownCacheKey(modelName, keyTag), Date.now() + durationMs);
}

/**
 * Sorts candidate models while respecting cooldowns and recent runtime failures
 * without disturbing healthy primary order.
 */
export function sortModelsByHealthAndCooldown(
  candidates: string[],
  keyPool: GeminiKeyEntry[]
): string[] {
  const unique = Array.from(new Set(candidates.filter(Boolean)));
  const scoreModel = (m: string, originalIdx: number): number => {
    const hasHealthyKey =
      keyPool.length === 0 ? !isModelExhausted(m, "global") : keyPool.some((k) => !isModelExhausted(m, k.tag));
    const health = getProviderModelHealth(m);
    let penalty = 0;
    if (!hasHealthyKey) penalty += 10000;
    if (health && !health.healthy) {
      penalty += 1000 + Math.min(health.consecutiveFailures, 5) * 100;
    }
    return penalty + originalIdx;
  };
  return unique
    .map((m, idx) => ({ m, score: scoreModel(m, idx) }))
    .sort((a, b) => a.score - b.score)
    .map((entry) => entry.m);
}

export function markModelCooldownFromError(modelName: string, err: unknown, keyTag = "global"): void {
  const msg = String((err as any)?.message || err || "");
  const headerVal =
    (err as any)?.headers?.["retry-after"] ||
    (err as any)?.response?.headers?.["retry-after"];
  let retryAfterMs: number | undefined;
  if (headerVal !== undefined && /^\d+(?:\.\d+)?$/.test(String(headerVal).trim())) {
    retryAfterMs = Math.max(5000, Math.min(300000, Math.round(Number(headerVal) * 1000)));
  } else {
    const secMatch = msg.match(/retry\s*(?:in|after)\s*(\d+(?:\.\d+)?)\s*s/i);
    if (secMatch) retryAfterMs = Math.max(5000, Math.min(300000, Math.round(Number(secMatch[1]) * 1000)));
  }

  if (
    msg.includes("PerDay") ||
    msg.includes("GenerateRequestsPerDay") ||
    msg.includes("GenerateContentRequestsPerDay")
  ) {
    markModelExhausted(modelName, 60 * 60 * 1000, keyTag);
    recordModelRuntimeOutcome(modelName, { ok: false, statusCode: 429, errorCategory: "quota_day" });
  } else if (msg.includes("429") || msg.includes("quota") || msg.includes("RESOURCE_EXHAUSTED")) {
    markModelExhausted(modelName, retryAfterMs || 5 * 60 * 1000, keyTag);
    recordModelRuntimeOutcome(modelName, { ok: false, statusCode: 429, errorCategory: "quota_429" });
  } else if (
    msg.includes("503") ||
    msg.includes("UNAVAILABLE") ||
    msg.includes("high demand") ||
    msg.includes("timeout")
  ) {
    markModelExhausted(modelName, retryAfterMs || 60 * 1000, keyTag);
    recordModelRuntimeOutcome(modelName, { ok: false, statusCode: 503, errorCategory: "unavailable_503" });
  } else if (msg.includes("404") || msg.includes("NOT_FOUND") || msg.toLowerCase().includes("not found")) {
    markModelExhausted(modelName, 10 * 60 * 1000, keyTag);
    recordModelRuntimeOutcome(modelName, { ok: false, statusCode: 404, errorCategory: "not_found_404" });
  }
}

export const ALL_ROBUST_FALLBACK_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3-flash-preview",
  "gemini-3.1-flash-lite",
  "gemini-4-hydrogen",
];

export const CONTINUITY_RESCUE_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3-flash-preview",
  "gemini-3.1-flash-lite",
  "gemini-4-hydrogen",
];

let serverPuterCreditsExhaustedUntil = 0;

export function getServerPuterCreditsExhaustedUntil(): number {
  return serverPuterCreditsExhaustedUntil;
}

export function markServerPuterCreditsExhausted(durationMs = 3 * 60 * 1000): void {
  serverPuterCreditsExhaustedUntil = Date.now() + durationMs;
}

export function convertGeminiContentsToPuterMessages(
  contentsInput: any,
  sysInst?: string
): Array<{ role: string; content: any }> {
  const out: Array<{ role: string; content: any }> = [];
  if (sysInst && typeof sysInst === "string" && sysInst.trim()) {
    out.push({ role: "system", content: sysInst.trim() });
  }
  const items = Array.isArray(contentsInput)
    ? contentsInput
    : contentsInput
    ? [{ role: "user", parts: Array.isArray(contentsInput?.parts) ? contentsInput.parts : [{ text: String(contentsInput) }] }]
    : [];
  for (const item of items) {
    const role = item?.role === "model" || item?.role === "assistant" ? "assistant" : "user";
    if (typeof item === "string") {
      if (item.trim()) out.push({ role, content: item });
      continue;
    }
    const parts = Array.isArray(item?.parts) ? item.parts : [];
    const textChunks: string[] = [];
    const imageParts: Array<{ type: "image_url"; image_url: { url: string } }> = [];
    for (const p of parts) {
      if (typeof p?.text === "string" && p.text.trim()) {
        textChunks.push(p.text);
      } else if (p?.inlineData?.data && p?.inlineData?.mimeType?.startsWith("image/")) {
        imageParts.push({
          type: "image_url",
          image_url: { url: `data:${p.inlineData.mimeType};base64,${p.inlineData.data}` },
        });
      }
    }
    const joinedText = textChunks.join("\n").trim();
    if (imageParts.length > 0) {
      const multi: any[] = [];
      if (joinedText) multi.push({ type: "text", text: joinedText });
      multi.push(...imageParts);
      out.push({ role, content: multi });
    } else if (joinedText) {
      out.push({ role, content: joinedText });
    }
  }
  if (out.length === 0 || out.every((m) => m.role === "system")) {
    out.push({ role: "user", content: "Hello" });
  }
  return out;
}

export async function tryServerPuterFallback(options: {
  req: any;
  contents: any;
  systemInstruction?: string;
  onChunk?: (text: string, modelName: string) => void;
}): Promise<{ text: string; model: string } | null> {
  const clientHeaderToken = options.req?.headers?.["x-puter-auth-token"] || options.req?.body?.puterAuthToken;
  const envToken = process.env.PUTER_AUTH_TOKEN || process.env.PUTER_API_KEY || "";
  const token = (typeof clientHeaderToken === "string" && clientHeaderToken.trim()) || envToken;
  const usingServerEnvToken = !clientHeaderToken && Boolean(envToken);
  if (!token || (usingServerEnvToken && Date.now() < serverPuterCreditsExhaustedUntil)) {
    return null;
  }
  let puter: any = null;
  try {
    const initFn = await loadInitPuter();
    if (!initFn) return null;
    puter = initFn(String(token).trim());
  } catch {
    return null;
  }
  if (!puter?.ai?.chat) return null;

  const msgs = convertGeminiContentsToPuterMessages(options.contents, options.systemInstruction);
  const hasVision = msgs.some((m) => Array.isArray(m.content));
  const candidates = hasVision
    ? ["gpt-4o-mini", "gpt-4o"]
    : ["gpt-4o-mini", "deepseek-chat", "meta-llama/llama-3.3-70b-instruct"];

  for (const pm of candidates) {
    try {
      if (options.onChunk) {
        const streamResp: any = await Promise.race([
          puter.ai.chat(msgs, { model: pm, stream: true }),
          new Promise((_, reject) => setTimeout(() => reject(new Error("Puter fallback timeout")), hasVision ? 20000 : 10000)),
        ]);
        let full = "";
        if (streamResp && typeof streamResp[Symbol.asyncIterator] === "function") {
          for await (const ch of streamResp) {
            const t = ch?.text || ch?.message?.content || (typeof ch === "string" ? ch : "");
            if (t) {
              full += t;
              options.onChunk(t, pm);
            }
          }
        } else {
          const s = typeof streamResp === "string" ? streamResp : streamResp?.message?.content || streamResp?.text || "";
          if (s) {
            full = String(s);
            options.onChunk(full, pm);
          }
        }
        if (full.trim()) return { text: full, model: pm };
      } else {
        const resp: any = await Promise.race([
          puter.ai.chat(msgs, { model: pm }),
          new Promise((_, reject) => setTimeout(() => reject(new Error("Puter fallback timeout")), hasVision ? 20000 : 10000)),
        ]);
        const txt =
          typeof resp === "string"
            ? resp
            : resp?.message?.content || resp?.result?.message?.content || resp?.choices?.[0]?.message?.content || resp?.text || "";
        if (String(txt || "").trim()) return { text: String(txt), model: pm };
      }
    } catch (err: any) {
      const msg = String(err?.message || "");
      if (/credit|billing|enough credits|insufficient|unauthorized|401|402|403/i.test(msg)) {
        if (usingServerEnvToken) serverPuterCreditsExhaustedUntil = Date.now() + 3 * 60 * 1000;
        break;
      }
    }
  }
  return null;
}

export function sanitizePromptForImage(raw: string, maxLen = 1400): string {
  if (!raw) return "beautiful artwork";
  return raw
    .replace(/\[NEGATIVE(?:\s*CONSTRAINTS)?\][\s\S]*$/i, " ")
    .replace(
      /\[(?:ENHANCED|USER INTENT|SUBJECTS|SCENE(?:\s*\/\s*ENVIRONMENT)?|ACTION|COMPOSITION|CAMERA|LIGHTING|MATERIALS(?:\s*\/\s*TEXTURES)?|ANATOMY(?:\s*\/\s*OBJECT ACCURACY)?|REALISM|COLOR(?:\s*\/\s*MOOD)?|QUALITY(?:\s*REQUIREMENTS)?)[^\]]*\]/gi,
      " "
    )
    .replace(/\[[^\]]{1,40}\]/g, " ")
    .replace(
      /,\s*(?:masterpiece|high quality|4k|8k|insanely detailed|best quality|ultra hd)(?:,\s*(?:masterpiece|high quality|4k|8k|insanely detailed|best quality|ultra hd))+/gi,
      ", high quality, detailed"
    )
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

export async function loadInitPuter(): Promise<((token?: string) => any) | null> {
  if (memoizedInitPuter !== undefined) {
    return memoizedInitPuter;
  }
  if (!memoizedLoadPuterPromise) {
    memoizedLoadPuterPromise = (async () => {
      try {
        const mod: any = await import("@heyputer/puter.js/src/init.cjs");
        const resolved =
          typeof mod?.init === "function"
            ? mod.init
            : typeof mod?.default?.init === "function"
            ? mod.default.init
            : typeof mod?.default === "function"
            ? mod.default
            : null;
        memoizedInitPuter = resolved;
        return resolved;
      } catch {
        memoizedInitPuter = null;
        return null;
      }
    })();
  }
  return memoizedLoadPuterPromise;
}

export async function createPuterClient(token?: string) {
  const initFn = await loadInitPuter();
  if (!initFn) {
    throw new Error("puter.js is unavailable on this server runtime; puter features run in the browser.");
  }
  return initFn(typeof token === "string" ? token : "");
}

export { initPuter };
