import { GoogleGenAI } from "@google/genai";
// @ts-ignore
import { init as initPuter } from "@heyputer/puter.js/src/init.cjs";

let aiClient: GoogleGenAI | null = null;
export function getAI(): GoogleGenAI {
  if (!aiClient) {
    const key =
      process.env.ADI_GEMINI_API_KEY ||
      process.env.GEMINI_API_KEY ||
      process.env.GOOGLE_API_KEY;
    aiClient = new GoogleGenAI({
      ...(key ? { apiKey: key } : {}),
      apiVersion: "v1beta",
      httpOptions: {
        apiVersion: "v1beta",
        headers: { "User-Agent": "aistudio-build" },
      },
    });
  }
  return aiClient;
}

const liveAiClients: Record<string, GoogleGenAI> = {};
export function getLiveAI(apiVersion: "v1beta" | "v1alpha" = "v1beta"): GoogleGenAI {
  if (!liveAiClients[apiVersion]) {
    const key =
      process.env.ADI_GEMINI_API_KEY ||
      process.env.GEMINI_API_KEY ||
      process.env.GOOGLE_API_KEY;
    liveAiClients[apiVersion] = new GoogleGenAI({
      ...(key ? { apiKey: key } : {}),
      apiVersion,
      httpOptions: {
        apiVersion,
        headers: { "User-Agent": "aistudio-build" },
      },
    });
  }
  return liveAiClients[apiVersion];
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
    puter = initPuter(String(token).trim());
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

export { initPuter };
