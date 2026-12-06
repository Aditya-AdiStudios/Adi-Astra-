import { createRequire } from "module";
import { GoogleGenAI } from "@google/genai";

export class GeminiConfigurationError extends Error {
  status = 503;
  code = "GEMINI_API_KEY_MISSING";
  constructor(
    message = "Gemini API key is not configured on the server. Set GEMINI_API_KEY or ADI_GEMINI_API_KEY in your environment variables."
  ) {
    super(message);
    this.name = "GeminiConfigurationError";
  }
}

export function getGeminiApiKey(): string {
  return String(
    process.env.ADI_GEMINI_API_KEY ||
      process.env.GEMINI_API_KEY ||
      process.env.GOOGLE_API_KEY ||
      ""
  ).trim();
}

export function hasGeminiApiKey(): boolean {
  return getGeminiApiKey().length > 0;
}

let aiClient: GoogleGenAI | null = null;
let cachedAiKey = "";

export function getAI(): GoogleGenAI {
  const key = getGeminiApiKey();
  if (!key) {
    throw new GeminiConfigurationError();
  }
  if (!aiClient || cachedAiKey !== key) {
    aiClient = new GoogleGenAI({
      apiKey: key,
      apiVersion: "v1beta",
      httpOptions: {
        apiVersion: "v1beta",
        headers: { "User-Agent": "aistudio-build" },
      },
    });
    cachedAiKey = key;
  }
  return aiClient;
}

const liveAiClients: Record<string, { key: string; client: GoogleGenAI }> = {};
export function getLiveAI(apiVersion: "v1beta" | "v1alpha" = "v1beta"): GoogleGenAI {
  const key = getGeminiApiKey();
  if (!key) {
    throw new GeminiConfigurationError();
  }
  const existing = liveAiClients[apiVersion];
  if (!existing || existing.key !== key) {
    liveAiClients[apiVersion] = {
      key,
      client: new GoogleGenAI({
        apiKey: key,
        apiVersion,
        httpOptions: {
          apiVersion,
          headers: { "User-Agent": "aistudio-build" },
        },
      }),
    };
  }
  return liveAiClients[apiVersion].client;
}

export interface ClassifiedGeminiError {
  category: "missing_key" | "auth_invalid" | "bad_request" | "quota" | "unavailable" | "timeout" | "other";
  statusCode: number;
  retryable: boolean;
  code: string;
  message: string;
}

export function classifyGeminiError(err: unknown): ClassifiedGeminiError {
  if (err instanceof GeminiConfigurationError || (err as any)?.code === "GEMINI_API_KEY_MISSING") {
    return {
      category: "missing_key",
      statusCode: 503,
      retryable: false,
      code: "GEMINI_API_KEY_MISSING",
      message: (err as any)?.message || "Gemini API key is not configured on the server.",
    };
  }

  const rawMsg =
    typeof (err as any)?.message === "string"
      ? (err as any).message
      : typeof err === "string"
      ? err
      : JSON.stringify(err || "Unknown error");
  const status = Number((err as any)?.status || (err as any)?.code || 0);
  const lower = rawMsg.toLowerCase();

  if (
    status === 401 ||
    lower.includes("api_key_invalid") ||
    lower.includes("api key not valid") ||
    lower.includes("api key expired") ||
    lower.includes("invalid api key") ||
    lower.includes("unauthenticated") ||
    lower.includes("api key should be set")
  ) {
    return {
      category: "auth_invalid",
      statusCode: 401,
      retryable: false,
      code: "GEMINI_AUTH_ERROR",
      message: rawMsg,
    };
  }

  if (
    status === 429 ||
    rawMsg.includes("429") ||
    rawMsg.includes("RESOURCE_EXHAUSTED") ||
    lower.includes("quota") ||
    lower.includes("rate limit")
  ) {
    return {
      category: "quota",
      statusCode: 429,
      retryable: true,
      code: "GEMINI_QUOTA_EXCEEDED",
      message: rawMsg,
    };
  }

  if (lower.includes("timeout") || lower.includes("timed out") || lower.includes("abort")) {
    return {
      category: "timeout",
      statusCode: 504,
      retryable: true,
      code: "GEMINI_TIMEOUT",
      message: rawMsg,
    };
  }

  if (
    status === 503 ||
    status === 404 ||
    rawMsg.includes("503") ||
    rawMsg.includes("UNAVAILABLE") ||
    rawMsg.includes("404") ||
    rawMsg.includes("NOT_FOUND") ||
    /high demand|overloaded|spike/i.test(rawMsg)
  ) {
    return {
      category: "unavailable",
      statusCode: status === 404 || rawMsg.includes("404") ? 404 : 503,
      retryable: true,
      code: "GEMINI_MODEL_UNAVAILABLE",
      message: rawMsg,
    };
  }

  const isToolOrConfig400 =
    /maxOutputTokens|max_output_tokens|tool|function|Search Grounding|thinking/i.test(rawMsg);
  if ((status === 400 || rawMsg.includes("INVALID_ARGUMENT")) && !isToolOrConfig400) {
    return {
      category: "bad_request",
      statusCode: 400,
      retryable: false,
      code: "GEMINI_BAD_REQUEST",
      message: rawMsg,
    };
  }

  return {
    category: "other",
    statusCode: status >= 400 && status < 600 ? status : 502,
    retryable: true,
    code: "GEMINI_UPSTREAM_ERROR",
    message: rawMsg,
  };
}

export const adiAstraRuntimeAvailability = new Map<
  string,
  { available: boolean; latencyMs: number; statusCode?: number; message?: string; checkedAt: number }
>();

const exhaustedModelsCache = new Map<string, number>();

export function isModelExhausted(modelName: string): boolean {
  const expiry = exhaustedModelsCache.get(modelName);
  if (!expiry) return false;
  if (Date.now() > expiry) {
    exhaustedModelsCache.delete(modelName);
    return false;
  }
  return true;
}

export function markModelExhausted(modelName: string, durationMs = 300000) {
  exhaustedModelsCache.set(modelName, Date.now() + durationMs);
}

export function markModelCooldownFromError(modelName: string, err: unknown): void {
  const msg = String((err as any)?.message || err || "");
  if (
    msg.includes("PerDay") ||
    msg.includes("GenerateRequestsPerDay") ||
    msg.includes("GenerateContentRequestsPerDay")
  ) {
    markModelExhausted(modelName, 60 * 60 * 1000);
  } else if (msg.includes("429") || msg.includes("quota") || msg.includes("RESOURCE_EXHAUSTED")) {
    markModelExhausted(modelName, 5 * 60 * 1000);
  } else if (
    msg.includes("503") ||
    msg.includes("UNAVAILABLE") ||
    msg.includes("high demand") ||
    msg.includes("timeout")
  ) {
    markModelExhausted(modelName, 60 * 1000);
  }
}

export const ALL_ROBUST_FALLBACK_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3-flash-preview",
  "gemini-4-hydrogen",
];

export const CONTINUITY_RESCUE_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3-flash-preview",
  "gemini-4-hydrogen",
];

let serverPuterCreditsExhaustedUntil = 0;

export function getServerPuterCreditsExhaustedUntil(): number {
  return serverPuterCreditsExhaustedUntil;
}

export function markServerPuterCreditsExhausted(durationMs = 3 * 60 * 1000): void {
  serverPuterCreditsExhaustedUntil = Date.now() + durationMs;
}

let puterInitLoaderPromise: Promise<((token?: string) => any) | null> | null = null;
let puterLoadLoggedWarning = false;

export async function loadInitPuter(): Promise<((token?: string) => any) | null> {
  if (!puterInitLoaderPromise) {
    puterInitLoaderPromise = (async () => {
      try {
        // @ts-ignore - dynamic optional import prevents Vercel cold-start CJS/ESM crash
        const mod: any = await import("@heyputer/puter.js/src/init.cjs");
        const fn = mod?.init || mod?.default?.init || (typeof mod?.default === "function" ? mod.default : null);
        if (typeof fn === "function") return fn;
      } catch (importErr: any) {
        try {
          const require = createRequire(import.meta.url);
          const mod = require("@heyputer/puter.js/src/init.cjs");
          const fn = mod?.init || mod?.default?.init || (typeof mod === "function" ? mod : null);
          if (typeof fn === "function") return fn;
        } catch (reqErr: any) {
          if (!puterLoadLoggedWarning) {
            puterLoadLoggedWarning = true;
            console.warn(
              "[Puter SDK] Optional server Puter SDK unavailable in this runtime:",
              reqErr?.message || importErr?.message || "load failed"
            );
          }
        }
      }
      return null;
    })();
  }
  return puterInitLoaderPromise;
}

export async function createPuterClient(token?: string): Promise<any | null> {
  const initFn = await loadInitPuter();
  if (!initFn) return null;
  try {
    return initFn(typeof token === "string" ? token.trim() : "");
  } catch (err: any) {
    console.warn("[Puter SDK] Failed to instantiate Puter client:", err?.message || err);
    return null;
  }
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
  const puter = await createPuterClient(String(token).trim());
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
