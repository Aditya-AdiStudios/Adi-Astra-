export enum ThinkingLevel {
  THINKING_LEVEL_UNSPECIFIED = "THINKING_LEVEL_UNSPECIFIED",
  MINIMAL = "MINIMAL",
  LOW = "LOW",
  MEDIUM = "MEDIUM",
  HIGH = "HIGH",
  XHIGH = "XHIGH",
}

export const Type = {
  TYPE_UNSPECIFIED: "TYPE_UNSPECIFIED",
  STRING: "STRING",
  NUMBER: "NUMBER",
  INTEGER: "INTEGER",
  BOOLEAN: "BOOLEAN",
  ARRAY: "ARRAY",
  OBJECT: "OBJECT",
} as const;

export const HarmCategory = {
  HARM_CATEGORY_UNSPECIFIED: "HARM_CATEGORY_UNSPECIFIED",
  HARM_CATEGORY_HATE_SPEECH: "HARM_CATEGORY_HATE_SPEECH",
  HARM_CATEGORY_SEXUALLY_EXPLICIT: "HARM_CATEGORY_SEXUALLY_EXPLICIT",
  HARM_CATEGORY_HARASSMENT: "HARM_CATEGORY_HARASSMENT",
  HARM_CATEGORY_DANGEROUS_CONTENT: "HARM_CATEGORY_DANGEROUS_CONTENT",
} as const;

export const HarmBlockThreshold = {
  HARM_BLOCK_THRESHOLD_UNSPECIFIED: "HARM_BLOCK_THRESHOLD_UNSPECIFIED",
  BLOCK_LOW_AND_ABOVE: "BLOCK_LOW_AND_ABOVE",
  BLOCK_MEDIUM_AND_ABOVE: "BLOCK_MEDIUM_AND_ABOVE",
  BLOCK_ONLY_HIGH: "BLOCK_ONLY_HIGH",
  BLOCK_NONE: "BLOCK_NONE",
} as const;
import { Message, MediaMetadata, AgentEvent, AgentEventType, AgentEventStatus, AgentEventSource, WebSource, PluginProvenanceSource, PluginConfirmationRequest, FileArtifact } from "../types";
import { ImageGenerationService, ImageProviderParams } from "./imageProviders";
import { apiFetch, resolveApiUrl } from "../config/api";
import {
  ADI_ASTRA_CHAT_FAMILIES,
  AdiAstraChatFamily,
  getAdiAstraFamilyChain,
  getProviderModelsForFamily,
  normalizeAdiAstraFamily,
  resolveAdiAstraPublicByProviderModel,
} from "../config/adiAstraRegistry";
import {
  resolveAspectRatio,
  extractImageMetadata,
  logImageRequestValidation,
  calculateDimensionsForRatio,
  IMAGE_PROVIDER_CAPABILITIES,
  findClosestSupportedRatio,
  UploadedImageMetadata
} from "./aspectRatioResolver";
import { buildLanguagePromptInstruction } from "../config/languages";
import { PluginWithConnection, executePluginToolWithPrompt, getPluginFunctionDeclarations } from "./plugins";
import { validateAndCleanUrl, getFaviconCandidates } from "../utils/sourceResolver";
import {
  shouldSuppressImageGeneration,
  isExplicitImageGenerationRequest,
  isExplicitVideoGenerationRequest,
  extractRequestedVideoDuration,
  isExplicitMusicGenerationRequest,
  isUserAskingForPrompt,
  isCodingOrTechnicalRequest,
  extractCleanUserPrompt,
  isHtmlImageRequest,
  isDeveloperImageRequest
} from "./promptIntent";
import {
  buildAdiBaseInstruction,
  buildAdiSystemInstructionWithAudit,
  routeAutoModel,
  AdiEngineType,
} from "./adiInstructions";
import {
  fetchAuteTools,
  executeAuteTool,
  streamDeepResearch,
} from "./auteClient";
import type {
  AuteExecutionTraceEvent,
  PublicAuteToolDescriptor,
} from "../types/aute";
import { parseSSEStream, mergeContinuationText } from "../utils/sseParser";

function unwrapTargetUrl(rawUrl: string): string {
  try {
    const clean = rawUrl.trim();
    const parsed = new URL(clean);
    
    // Check if this is a Google search redirect: /url?q=... or /url?url=...
    if (parsed.hostname.includes("google.") && (parsed.searchParams.has("q") || parsed.searchParams.has("url"))) {
      const target = parsed.searchParams.get("q") || parsed.searchParams.get("url");
      if (target && target.startsWith("http")) {
        return target;
      }
    }
    
    // Vertex AI search redirect
    if (parsed.hostname.includes("vertexaisearch") && parsed.searchParams.has("url")) {
      const target = parsed.searchParams.get("url");
      if (target && target.startsWith("http")) {
        return target;
      }
    }

    // Direct url param
    if (parsed.searchParams.has("url")) {
      const target = parsed.searchParams.get("url");
      if (target && target.startsWith("http")) return target;
    }
  } catch {}
  return rawUrl;
}

export function hasDownloadOrFileIntent(text: string): boolean {
  if (!text) return false;
  const lower = text.toLowerCase();
  
  // 1. Explicit 'lk!' trigger keyword
  if (lower.includes('lk!')) {
    return true;
  }
  
  // 2. Explicit zip request
  if (/\bzip\b|\.zip\b/.test(lower)) {
    return true;
  }
  
  // 3. Explicit request for downloadable file, link, code, or project
  if (/\bdownload(able)?\b/.test(lower)) {
    return true;
  }
  
  // 4. Explicit export or save as file/pdf/csv
  if (/\b(export|save)\s+(as|to)\s+(a\s+)?(file|zip|pdf|csv)\b/.test(lower)) {
    return true;
  }
  
  // 5. Explicit "create a pdf" or "create a csv"
  if (/\bcreate\s+(a\s+)?(pdf|csv)\b/.test(lower)) {
    return true;
  }
  
  return false;
}

export function hasWebSearchIntent(text: string, hasAttachments: boolean = false): boolean {
  if (!text) return false;
  const trimmed = text.trim();
  const lower = trimmed.toLowerCase();

  // 0. Deep Research, Web Search UI tag & Multi-Step Browsing intent (always search)
  if (
    lower.includes("[deep research") ||
    lower.includes("[web search active") ||
    lower.includes("deep research") ||
    lower.includes("multi-step browsing") ||
    lower.includes("multi-step research")
  ) {
    return true;
  }

  // 1. Explicit search requests or URL lookup (always search)
  if (
    /\b(search the web|web search|google search|search online|browse the web|find online|search google|lookup|look up|search about|check online|verify online|fact check|fact-check|latest source|sources?|according to)\b/i.test(lower) ||
    /https?:\/\//i.test(lower)
  ) {
    return true;
  }

  // Negative fast-path guard: skip unnecessary search latency for simple greetings,
  // pure creative writing, pure grammar/translation, or isolated code syntax tasks
  const isPureGreeting =
    /^(hi|hello|hey|yo|hii+|namaste|good\s+(morning|afternoon|evening|night)|how are you|thanks|thank you|ok|okay|bye|goodbye|cool|nice|great|awesome|who are you|what is your name)[\s!?.]*$/i.test(trimmed);
  if (isPureGreeting) return false;

  const isPureCreativeOrTransform =
    /^(write|draft|compose|create|generate|make|give me)\s+(a|an|some|the)?\s*(poem|story|essay|speech|letter|email|caption|bio|joke|riddle|slogan|tagline|script|dialogue|paragraph|song lyrics|application)\b/i.test(trimmed) ||
    /^(translate|rewrite|rephrase|paraphrase|proofread|fix grammar|correct grammar|summarize this text)\b/i.test(trimmed);
  const hasTemporalOrFactualOverride =
    /\b(202[4-9]|203\d|today|yesterday|this week|this month|this year|latest|current|recent|newest|live|price|cost|rate|news|update|weather|score|release|launch|version|election|winner)\b/i.test(lower);
  if (isPureCreativeOrTransform && !hasTemporalOrFactualOverride) return false;

  // 2. Real-time news, current events, temporal words, weather, finance, live scores (EN + Hindi/Hinglish)
  if (
    /\b(latest|newest|current|currently|recent|recently|today|today'?s?|yesterday|tomorrow|tonight|right now|at present|up to date|up-to-date|updated|breaking|fresh|live|this week|last week|this month|last month|this year|last year|nowadays|ongoing|trending|viral|happening|aaj|kal|parso|abhi|is saal|pichle saal|haal hi|taza|taaza|naye|naya|nai|khabar|mausam|keemat|bhaav|bhav)\b/i.test(lower)
  ) {
    return true;
  }

  // 3. Explicit year references (historical or current/future: 1990-2039)
  if (/\b(19\d{2}|20[0-3]\d)\b/.test(lower)) {
    return true;
  }

  // 4. Prices, markets, finance, exchange rates, weather, availability, schedules, rankings
  if (
    /\b(weather|forecast|temperature|rain|aqi|air quality|stock|share price|sensex|nifty|nasdaq|dow jones|crypto|bitcoin|btc|ethereum|eth|gold rate|silver rate|petrol|diesel|exchange rate|usd to inr|dollar rate|price of|price in|how much (does|is|are)|cost of|salary of|net worth|market cap|inflation|interest rate|gdp|score|live score|standings|points table|schedule|fixture|timing|opening hours|status|outage|down right now)\b/i.test(lower)
  ) {
    return true;
  }

  // 5. Releases, launches, versions, specs, comparisons, events, records, elections, sports, awards
  if (
    /\b(when(?:\s+(?:did|was|will|is|were|has|have))?\b.*\b(?:launch|launched|release|released|announce|announced|happen|happened|start|started|born|invented|founded|open|opened|close|closed)|launch date|release date|announced on|released on|version of|changelog|patch notes|update for|specs of|specifications|review of|best .+ (in|for)|top \d+|who won|winner of|result of|results|box office|collection|election|guinness|world record|oscar|grammy|nobel|ipl|icc|world cup|fifa|uefa|nba|f1|olympics|tournament|champion|diwali|holi|eid|christmas|holiday|kab launch|kab aaya|kab hua|kitne|kitna|kitni|kaun bana|kaun jeeta)\b/i.test(lower)
  ) {
    return true;
  }

  // 6. Current officeholders, public figures, companies, AI/tech models, products, media discovery
  if (
    /\b(ceo of|cto of|owner of|founder of|chairman of|prime minister|president of|chief minister|cm of|pm of|governor of|who is the|who is currently|who leads|headquarters of|population of|capital of|age of|height of|still alive|married to|gemini\s*\d|gpt-?\d|claude\s*\d|llama\s*\d|grok\s*\d|deepseek|qwen|mistral|iphone\s*1\d|samsung\s*s2\d|pixel\s*\d|ios\s*\d|android\s*\d|windows\s*1\d|youtube|spotify|soundcloud|netflix|movie|film|trailer|album|song|songs|music video|playlist|episode|chapter|season \d|game release|from wikipedia|from reuters|previous version|previous data|history of|historical|earlier)\b/i.test(lower)
  ) {
    return true;
  }

  // 7. Image analysis with search grounding request
  if (hasAttachments && /(who is|what is this|where is|identify|landmark|monument|celebrity|brand|logo|product|price)/i.test(lower)) {
    return true;
  }

  return false;
}

export function extractWebSources(groundingMetadata: any): WebSource[] {
  if (!groundingMetadata) return [];
  const sources: WebSource[] = [];
  const seenUrls = new Set<string>();

  const chunks = groundingMetadata.groundingChunks || [];
  let index = 1;

  for (const chunk of chunks) {
    const web = chunk.web || chunk;
    const rawUrl = web.uri || web.url;
    if (!rawUrl || typeof rawUrl !== "string") continue;

    const { url: cleanUrl, domain, rootDomain, publisherName, cleanTitle } = validateAndCleanUrl(rawUrl, web.title);

    const lower = cleanUrl.toLowerCase();
    if (seenUrls.has(lower)) {
      continue;
    }
    seenUrls.add(lower);

    // Get favicon candidate URL
    const candidates = getFaviconCandidates(domain, rootDomain);
    const faviconUrl = candidates.length > 0 ? candidates[0] : undefined;

    let snippet = web.snippet || web.description || "";
    if (!snippet && groundingMetadata.groundingSupports) {
      const support = groundingMetadata.groundingSupports.find((s: any) =>
        s.groundingChunkIndices?.includes(index - 1)
      );
      if (support?.segment?.text) {
        snippet = support.segment.text;
      }
    }

    sources.push({
      id: `source-${index}-${Math.random().toString(36).substring(2, 7)}`,
      sourceIndex: index,
      index,
      title: cleanTitle || `Source ${index}`,
      url: cleanUrl,
      domain,
      rootDomain,
      publisherName,
      publisherLogo: faviconUrl,
      favicon: faviconUrl,
      faviconUrl,
      snippet: snippet ? snippet.trim() : undefined,
    });
    index++;
  }

  return sources;
}

async function* streamFromSSE(url: string, params: any) {
  const abortSignal = params.signal;
  const puterToken = typeof localStorage !== "undefined" ? localStorage.getItem("adi_puter_token") : null;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (puterToken) headers["x-puter-auth-token"] = puterToken;
  const res = await apiFetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(params),
    signal: abortSignal,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    let errMsg = `Server stream request failed (${res.status})`;
    let errCode: string | number = res.status;
    try {
      const parsed = JSON.parse(errText);
      if (parsed.error?.message || parsed.error) errMsg = parsed.error.message || parsed.error;
      if (parsed.code) errCode = parsed.code;
    } catch {}
    const err: any = new Error(errMsg);
    err.status = res.status;
    err.code = errCode;
    err.nonRetryable =
      res.status === 400 ||
      res.status === 401 ||
      res.status === 403 ||
      errCode === "GEMINI_API_KEY_MISSING" ||
      errCode === "GEMINI_AUTH_ERROR" ||
      errCode === "GEMINI_BAD_REQUEST" ||
      errCode === "MISSING_CONTENTS";
    throw err;
  }

  if (!res.body) throw new Error("Stream response body is not readable");

  const parsePayload = (dataStr: string) => {
    try {
      const payload = JSON.parse(dataStr);
      if (payload.type === "error") {
        const err: any = new Error(payload.error || "Streaming error from model");
        err.status = payload.status || 500;
        err.code = payload.code || payload.status || 500;
        err.nonRetryable =
          err.status === 400 ||
          err.status === 401 ||
          err.status === 403 ||
          err.code === "GEMINI_API_KEY_MISSING" ||
          err.code === "GEMINI_AUTH_ERROR" ||
          err.code === "GEMINI_BAD_REQUEST";
        throw err;
      }
      if (payload.type === "switched") {
        return {
          text: "",
          switchedFrom: payload.from,
          switchedTo: payload.to,
          candidates: [],
          functionCalls: [],
        };
      }
      if (payload.type === "heartbeat") {
        return {
          text: "",
          heartbeat: true,
          model: payload.model,
          candidates: [],
          functionCalls: [],
        };
      }
      if (payload.type === "done") {
        return {
          text: "",
          done: true,
          model: payload.model,
          finishReason: payload.finishReason,
          truncated: Boolean(payload.truncated),
          meta: payload.meta,
          candidates: [],
          functionCalls: [],
        };
      }
      if (payload.type === "chunk") {
        return {
          text: payload.text || "",
          model: payload.model,
          candidates: payload.groundingMetadata ? [{ groundingMetadata: payload.groundingMetadata }] : [],
          functionCalls: payload.functionCalls || [],
          modelParts: Array.isArray(payload.modelParts) ? payload.modelParts : undefined,
        };
      }
    } catch (e: any) {
      if (e.message && !e.message.includes("JSON")) throw e;
    }
    return null;
  };

  for await (const frame of parseSSEStream(res.body, {
    signal: abortSignal,
    inactivityTimeoutMs: 14_500,
  })) {
    if (frame.isDone) break;
    const parsed = parsePayload(frame.data);
    if (parsed) yield parsed;
  }
}

export const getAI = () => {
  return {
    models: {
      generateContent: async (params: any) => {
        const puterToken = typeof localStorage !== "undefined" ? localStorage.getItem("adi_puter_token") : null;
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (puterToken) headers["x-puter-auth-token"] = puterToken;
        const res = await apiFetch("/api/gemini/generate", {
          method: "POST",
          headers,
          body: JSON.stringify(params),
        });
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          const err: any = new Error(errData.error?.message || errData.error || `Server request failed with status ${res.status}`);
          err.status = res.status;
          err.code = errData.code || res.status;
          throw err;
        }
        return await res.json();
      },
      generateContentStream: (params: any) => {
        return {
          [Symbol.asyncIterator]: () => streamFromSSE(resolveApiUrl("/api/gemini/chat/stream"), params),
        };
      },
    },
  };
};

export function formatUsageLimitMessage(type: 'image' | 'video' | 'music', resetTimeStr: string): string {
  return `Adi AI ${type} generation limit reached!\nYou've reached your current usage limit. Try again after ${resetTimeStr}, or upgrade to Adi Pro plan to continue.`;
}

export function formatRateLimitMessage(retryAfterStr: string = "30 seconds"): string {
  return `Adi AI is temporarily rate-limited.\nToo many requests were made in a short time. Please try again in ${retryAfterStr}.`;
}

export function getPersonalizationSettings(): { baseTone: string; customInstructions: string } {
  if (typeof window === "undefined") return { baseTone: "Default (Balanced)", customInstructions: "" };
  try {
    let tone = localStorage.getItem("adi_personalization_tone");
    let customInstructions = localStorage.getItem("adi_custom_instructions");
    
    if (!tone || customInstructions === null) {
      const savedSettings = localStorage.getItem("adi_settings");
      if (savedSettings) {
        const parsed = JSON.parse(savedSettings);
        if (!tone && parsed.baseTone) tone = parsed.baseTone;
        if (customInstructions === null && parsed.customInstructions !== undefined) customInstructions = parsed.customInstructions;
      }
    }
    
    return {
      baseTone: tone || "Default (Balanced)",
      customInstructions: customInstructions || ""
    };
  } catch {
    return { baseTone: "Default (Balanced)", customInstructions: "" };
  }
}

export const checkAndApplyImageLimits = (modelType?: string) => {
  if (typeof window === "undefined") return;
  const isDev = localStorage.getItem("isDeveloper") === "true";
  if (isDev) return;

  const limitKey = "adi_img_generation_limit_v2";
  const resetTimeMax = 4 * 60 * 60 * 1000; // 4 hours
  const maxAllowed = modelType === "pro" ? 15 : 10;
  const now = Date.now();
  let limitData = { count: 0, timestamp: now };
  try {
    const raw = localStorage.getItem(limitKey);
    if (raw) limitData = JSON.parse(raw);
  } catch {}

  if (!limitData.timestamp || now - limitData.timestamp > resetTimeMax) {
    limitData = { count: 0, timestamp: now };
  }

  if (limitData.count >= maxAllowed) {
    const remainingMs = Math.max(0, resetTimeMax - (now - limitData.timestamp));
    const remainingHours = Math.floor(remainingMs / (60 * 60 * 1000));
    const remainingMins = Math.ceil((remainingMs % (60 * 60 * 1000)) / (60 * 1000));
    const timeStr = remainingHours > 0 ? `${remainingHours} hours ${remainingMins} minutes` : `${remainingMins} minutes`;
    throw new Error(formatUsageLimitMessage('image', timeStr));
  }

  limitData.count += 1;
  localStorage.setItem(limitKey, JSON.stringify(limitData));
};

export const checkAndApplyVideoLimits = () => {
  if (typeof window === "undefined") return;
  const isDev = localStorage.getItem("isDeveloper") === "true";
  if (isDev) return;

  const limitKey = "adi_video_generation_limit_v2";
  const resetTimeMax = 4 * 60 * 60 * 1000; // 4 hours
  const maxAllowed = 5;
  const now = Date.now();
  let limitData = { count: 0, timestamp: now };
  try {
    const raw = localStorage.getItem(limitKey);
    if (raw) limitData = JSON.parse(raw);
  } catch {}

  if (!limitData.timestamp || now - limitData.timestamp > resetTimeMax) {
    limitData = { count: 0, timestamp: now };
  }

  if (limitData.count >= maxAllowed) {
    const remainingMs = Math.max(0, resetTimeMax - (now - limitData.timestamp));
    const remainingHours = Math.floor(remainingMs / (60 * 60 * 1000));
    const remainingMins = Math.ceil((remainingMs % (60 * 60 * 1000)) / (60 * 1000));
    const timeStr = remainingHours > 0 ? `${remainingHours} hours ${remainingMins} minutes` : `${remainingMins} minutes`;
    throw new Error(formatUsageLimitMessage('video', timeStr));
  }

  limitData.count += 1;
  localStorage.setItem(limitKey, JSON.stringify(limitData));
};

export const checkAndApplyMusicLimits = () => {
  if (typeof window === "undefined") return;
  const isDev = localStorage.getItem("isDeveloper") === "true";
  if (isDev) return;

  const limitKey = "adi_music_generation_limit_v2";
  const resetTimeMax = 4 * 60 * 60 * 1000; // 4 hours
  const maxAllowed = 6;
  const now = Date.now();
  let limitData = { count: 0, timestamp: now };
  try {
    const raw = localStorage.getItem(limitKey);
    if (raw) limitData = JSON.parse(raw);
  } catch {}

  if (!limitData.timestamp || now - limitData.timestamp > resetTimeMax) {
    limitData = { count: 0, timestamp: now };
  }

  if (limitData.count >= maxAllowed) {
    const remainingMs = Math.max(0, resetTimeMax - (now - limitData.timestamp));
    const remainingHours = Math.floor(remainingMs / (60 * 60 * 1000));
    const remainingMins = Math.ceil((remainingMs % (60 * 60 * 1000)) / (60 * 1000));
    const timeStr = remainingHours > 0 ? `${remainingHours} hours ${remainingMins} minutes` : `${remainingMins} minutes`;
    throw new Error(formatUsageLimitMessage('music', timeStr));
  }

  limitData.count += 1;
  localStorage.setItem(limitKey, JSON.stringify(limitData));
};

async function compressImageBase64(base64Str: string, quality = 0.85, maxWidth = 1024): Promise<string> {
  if (!base64Str || typeof document === "undefined") return base64Str;
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = base64Str;
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        let { width, height } = img;
        if (width > maxWidth) {
          height = (maxWidth * height) / width;
          width = maxWidth;
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return resolve(base64Str);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/webp", quality));
      } catch {
        resolve(base64Str);
      }
    };
    img.onerror = () => resolve(base64Str);
  });
}

const SYSTEM_INSTRUCTION = buildAdiBaseInstruction();

export async function askAdiClone(selectedText: string, abortSignal?: AbortSignal) {
  const ai = getAI();
  const prompt = `Analyze the following selected text: "${selectedText}"\nProvide a clear explanation/definition, the Hindi meaning, and exactly 5 synonyms (or related words).`;
  const schemaConfig = {
    responseMimeType: "application/json",
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        explanation: { type: Type.STRING },
        hindiMeaning: { type: Type.STRING },
        synonyms: { type: Type.STRING }
      },
      required: ["explanation", "hindiMeaning", "synonyms"]
    }
  };

  try {
    const response = await ai.models.generateContent({
      model: "gemini-3.1-flash-lite",
      contents: prompt,
      config: schemaConfig
    });
    return JSON.parse(response.text || "{}");
  } catch (err) {
    try {
      const response = await ai.models.generateContent({
        model: "gemini-3.5-flash-lite",
        contents: prompt,
        config: schemaConfig
      });
      return JSON.parse(response.text || "{}");
    } catch {
      return {};
    }
  }
}

const USER_CONTEXT_CACHE_TTL_MS = 30_000;
const userMemoryCache = new Map<string, { fetchedAt: number; value: string }>();
const learningProfileCache = new Map<string, { fetchedAt: number; value: any }>();

export async function getUserMemory(userId: string): Promise<string> {
    if (!userId) return "";
    if (typeof window !== "undefined" && localStorage.getItem("adi_reference_memories") === "false") {
        return "";
    }
    const cached = userMemoryCache.get(userId);
    if (cached && Date.now() - cached.fetchedAt < USER_CONTEXT_CACHE_TTL_MS) {
        return cached.value;
    }
    try {
        const [{ loadUserMemoryFromFirebase }, { loadUserMemoryFromSupabase }] = await Promise.all([
            import('./firebase'),
            import('./supabase'),
        ]);
        const [fbRes, sbRes] = await Promise.allSettled([
            loadUserMemoryFromFirebase(userId),
            loadUserMemoryFromSupabase(userId),
        ]);
        const fbData = fbRes.status === "fulfilled" ? fbRes.value : null;
        const sbData = sbRes.status === "fulfilled" ? sbRes.value : null;

        const summary = sbData?.summary || fbData?.summary || "";
        const mergedMemories = Array.from(
            new Set([
                ...(Array.isArray(fbData?.memories) ? fbData.memories : []),
                ...(Array.isArray(sbData?.memories) ? sbData.memories : []),
            ])
        );

        if (summary || mergedMemories.length > 0) {
            let combined = summary;
            if (mergedMemories.length > 0) {
                const factsText = mergedMemories.map(m => `• ${m}`).join("\n");
                combined = combined ? `${combined}\n\nKey Facts:\n${factsText}` : `Key Facts:\n${factsText}`;
            }
            userMemoryCache.set(userId, { fetchedAt: Date.now(), value: combined });
            return combined;
        }
        const fallbackLocal = localStorage.getItem(`adi_memory_summary_${userId}`) || "";
        userMemoryCache.set(userId, { fetchedAt: Date.now(), value: fallbackLocal });
        return fallbackLocal;
    } catch {
        return localStorage.getItem(`adi_memory_summary_${userId}`) || "";
    }
}

export async function saveUserMemoryExplicit(userId: string, fact: string): Promise<{ saved: boolean; message: string }> {
    const cleanFact = (fact || "").trim();
    if (!cleanFact) return { saved: false, message: "No memory fact provided." };
    if (typeof window !== "undefined" && localStorage.getItem("adi_reference_memories") === "false") {
        return { saved: false, message: "Long-term memory is currently turned off in user settings." };
    }
    try {
        if (userId) {
            const [{ addUserMemoryFact }, { loadUserMemoryFromSupabase, saveUserMemoryToSupabase }] = await Promise.all([
                import('./firebase'),
                import('./supabase'),
            ]);
            const sbTask = (async () => {
                const current = (await loadUserMemoryFromSupabase(userId)) || { summary: "", memories: [] };
                const list = Array.isArray(current.memories) ? [...current.memories] : [];
                if (!list.includes(cleanFact)) list.push(cleanFact);
                return saveUserMemoryToSupabase(userId, {
                    summary: current.summary || "",
                    memories: list.slice(-25),
                });
            })();
            const [fbRes, sbRes] = await Promise.allSettled([
                addUserMemoryFact(userId, cleanFact),
                sbTask,
            ]);
            const sbOk = sbRes.status === "fulfilled" && Boolean(sbRes.value);
            const fbOk = fbRes.status === "fulfilled";
            if (sbOk || fbOk) {
                userMemoryCache.delete(userId);
                return { saved: true, message: `Saved memory: "${cleanFact}"` };
            }
            throw new Error("Failed to save memory to cloud store.");
        }
        if (typeof window !== "undefined") {
            const guestRaw = localStorage.getItem("adi_memory_guest") || '{"summary":"","memories":[]}';
            const parsed = JSON.parse(guestRaw);
            const list: string[] = Array.isArray(parsed.memories) ? parsed.memories : [];
            if (!list.includes(cleanFact)) list.push(cleanFact);
            localStorage.setItem("adi_memory_guest", JSON.stringify({ ...parsed, memories: list.slice(-25), updatedAt: Date.now() }));
            return { saved: true, message: `Saved device memory: "${cleanFact}"` };
        }
    } catch (err: any) {
        return { saved: false, message: err?.message || "Failed to persist memory." };
    }
    return { saved: false, message: "Memory storage unavailable." };
}

export async function deleteUserMemoryByQuery(userId: string, query: string): Promise<{ removedCount: number; message: string }> {
    const cleanQuery = (query || "").trim().toLowerCase();
    if (!cleanQuery) return { removedCount: 0, message: "No target memory query provided." };
    const tokens = cleanQuery.split(/\s+/).filter(t => t.length > 2);

    const matchesQuery = (text: string): boolean => {
        const lower = (text || "").toLowerCase();
        if (lower.includes(cleanQuery)) return true;
        if (tokens.length > 0 && tokens.every(tok => lower.includes(tok))) return true;
        return false;
    };

    try {
        if (userId) {
            const [
                { loadUserMemoryFromFirebase, saveUserMemoryToFirebase, clearUserMemoryFromFirebase },
                { loadUserMemoryFromSupabase, saveUserMemoryToSupabase },
            ] = await Promise.all([
                import('./firebase'),
                import('./supabase'),
            ]);
            const [fbRes, sbRes] = await Promise.allSettled([
                loadUserMemoryFromFirebase(userId),
                loadUserMemoryFromSupabase(userId),
            ]);
            const fbData = fbRes.status === "fulfilled" ? fbRes.value : null;
            const sbData = sbRes.status === "fulfilled" ? sbRes.value : null;
            if (!fbData && !sbData) return { removedCount: 0, message: "No stored memories found to remove." };

            const existing = Array.from(
                new Set([
                    ...(Array.isArray(fbData?.memories) ? fbData.memories : []),
                    ...(Array.isArray(sbData?.memories) ? sbData.memories : []),
                ])
            );
            const filtered = existing.filter(m => !matchesQuery(m));
            const removedCount = existing.length - filtered.length;

            let updatedSummary = sbData?.summary || fbData?.summary || "";
            if (updatedSummary && matchesQuery(updatedSummary)) {
                updatedSummary = updatedSummary
                    .split(/(?<=[.!?])\s+|\n+/)
                    .filter(s => !matchesQuery(s))
                    .join(" ")
                    .trim();
            }

            if (cleanQuery === "all" || cleanQuery === "everything" || (filtered.length === 0 && !updatedSummary)) {
                await Promise.allSettled([
                    clearUserMemoryFromFirebase(userId),
                    saveUserMemoryToSupabase(userId, { summary: "", memories: [] }),
                ]);
                return { removedCount: Math.max(removedCount, existing.length), message: "Cleared stored memory records." };
            }

            await Promise.allSettled([
                saveUserMemoryToFirebase(userId, {
                    summary: updatedSummary,
                    memories: filtered,
                    updatedAt: Date.now(),
                }),
                saveUserMemoryToSupabase(userId, {
                    summary: updatedSummary,
                    memories: filtered,
                }),
            ]);
            userMemoryCache.delete(userId);
            return {
                removedCount,
                message: removedCount > 0 ? `Removed ${removedCount} matching memory item(s).` : "No exact matching memory item found, summary checked."
            };
        }
    } catch (err: any) {
        return { removedCount: 0, message: err?.message || "Failed to delete memory." };
    }
    return { removedCount: 0, message: "No matching stored memory found." };
}

export async function updateUserMemory(userId: string, currentSessionMessages: Message[], isTemporary: boolean = false, isUnpersonalized: boolean = false) {
    try {
        if (!userId || isTemporary || isUnpersonalized || currentSessionMessages.length < 2) return;
        if (typeof window !== "undefined" && localStorage.getItem("adi_reference_memories") === "false") {
            return;
        }
        const [
            { loadUserMemoryFromFirebase, saveUserMemoryToFirebase },
            { loadUserMemoryFromSupabase, saveUserMemoryToSupabase },
        ] = await Promise.all([
            import('./firebase'),
            import('./supabase'),
        ]);
        const [fbRes, sbRes] = await Promise.allSettled([
            loadUserMemoryFromFirebase(userId),
            loadUserMemoryFromSupabase(userId),
        ]);
        const fbData = fbRes.status === "fulfilled" ? fbRes.value : null;
        const sbData = sbRes.status === "fulfilled" ? sbRes.value : null;
        const previousMemory = sbData?.summary || fbData?.summary || "";
        const existingMemories = Array.from(
            new Set([
                ...(Array.isArray(fbData?.memories) ? fbData.memories : []),
                ...(Array.isArray(sbData?.memories) ? sbData.memories : []),
            ])
        );
        
        const ai = getAI();
        const recentMessages = currentSessionMessages.slice(-6).map(m => `${m.role}: ${m.content}`).join('\n');
        
        let response;
        try {
            response = await ai.models.generateContent({
                model: "gemini-3.1-flash-lite",
                contents: `You are an AI context memory extractor.
Previous user memory summary:
<previous_memory>
${previousMemory}
</previous_memory>

Recent conversation:
<recent_conversation>
${recentMessages}
</recent_conversation>

Task:
1. Provide an updated ultra-concise summary (max 150 words) of the user's preferences, project details, or persistent context. Never store passwords, API keys, emails, or OTPs.
2. If the user stated clear facts (e.g. preferred name, role, favorite tools, coding language, goals), list 1-3 short bullet points at the end starting with "FACT:".
3. If the user explicitly asked to forget or delete a fact/preference, list a keyword for removal starting with "FORGET:".
Format:
[Summary text here]
FACT: [Brief fact]
FORGET: [Keyword to remove]`
            });
        } catch (e: any) {
            console.warn("First attempt memory update failed, retrying...", e.message);
            response = await ai.models.generateContent({
                model: "gemini-3.5-flash-lite",
                contents: `Please summarize this context in less than 150 words for long-term memory (exclude any secrets or keys): ${recentMessages}`
            });
        }
        
        const text = (response.text || "").trim();
        if (text) {
            const lines = text.split("\n");
            const newFacts: string[] = [];
            const forgetQueries: string[] = [];
            const summaryLines: string[] = [];

            for (const line of lines) {
                const trimmed = line.trim();
                if (/^FACT:/i.test(trimmed)) {
                    const fact = trimmed.replace(/^FACT:\s*/i, "").trim();
                    if (fact) newFacts.push(fact);
                } else if (/^FORGET:/i.test(trimmed)) {
                    const q = trimmed.replace(/^FORGET:\s*/i, "").trim();
                    if (q) forgetQueries.push(q);
                } else {
                    summaryLines.push(line);
                }
            }

            const newSummary = summaryLines.join("\n").trim() || text;
            let combinedFacts = existingMemories.filter(existing =>
                !forgetQueries.some(fq => existing.toLowerCase().includes(fq.toLowerCase()))
            );
            for (const f of newFacts) {
                if (!combinedFacts.includes(f)) {
                    combinedFacts.push(f);
                }
            }

            const finalFacts = combinedFacts.slice(-20);
            await Promise.allSettled([
                saveUserMemoryToFirebase(userId, {
                    summary: newSummary,
                    memories: finalFacts,
                    updatedAt: Date.now()
                }),
                saveUserMemoryToSupabase(userId, {
                    summary: newSummary,
                    memories: finalFacts,
                }),
            ]);
        }
    } catch (err) {
        console.warn("Failed to update memory (gracefully ignored):", err);
    }
}


function convertJsonSchemaToGeminiSchema(schema: any, isTopLevel = false): any {
  if (!schema || typeof schema !== "object") return isTopLevel ? undefined : { type: Type.STRING };
  const rawType = String(schema.type || "object").toUpperCase();
  const typeMap: Record<string, string> = {
    STRING: Type.STRING,
    NUMBER: Type.NUMBER,
    INTEGER: Type.INTEGER,
    BOOLEAN: Type.BOOLEAN,
    ARRAY: Type.ARRAY,
    OBJECT: Type.OBJECT,
  };
  const out: any = {
    type: typeMap[rawType] || Type.STRING,
  };
  if (schema.description) out.description = String(schema.description);
  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    out.enum = schema.enum.map(String);
  }
  if (out.type === Type.OBJECT) {
    const props: Record<string, any> = {};
    if (schema.properties && typeof schema.properties === "object") {
      for (const [k, v] of Object.entries(schema.properties)) {
        const converted = convertJsonSchemaToGeminiSchema(v, false);
        if (converted) props[k] = converted;
      }
    }
    const propKeys = Object.keys(props);
    if (propKeys.length === 0) {
      if (isTopLevel) return undefined;
      return { type: Type.STRING, description: out.description || "JSON object value" };
    }
    out.properties = props;
    if (Array.isArray(schema.required) && schema.required.length > 0) {
      const validReq = schema.required.map(String).filter((r: string) => propKeys.includes(r));
      if (validReq.length > 0) out.required = validReq;
    }
  } else if (out.type === Type.ARRAY) {
    out.items = schema.items
      ? (convertJsonSchemaToGeminiSchema(schema.items, false) || { type: Type.STRING })
      : { type: Type.STRING };
  }
  return out;
}

function mapEventTypeToStateLabel(type: AgentEventType, title: string, status: AgentEventStatus): string {
  if (status === "failed") return "Failed";
  const t = title.toLowerCase();
  if (t.includes("open") && t.includes("web")) return "Opening website";
  if (t.includes("read")) return "Reading files";
  if (t.includes("search")) return "Searching the web";
  if (t.includes("plan")) return "Planning";
  if (t.includes("select")) return "Selecting tools";
  if (t.includes("verif")) return "Verifying results";
  if (t.includes("bash") || t.includes("command")) return "Running command";
  if (t.includes("plugin")) return "Executing plugin";
  if (type === "WEB_SEARCH") return "Searching the web";
  if (type === "FILE_READING") return "Reading files";
  if (type === "CODE_EXECUTION") return "Running command";
  if (type === "PLANNING") return "Thinking";
  if (type === "FINALIZING") return status === "completed" ? "Completed" : "Verifying results";
  return status === "completed" ? "Completed" : "Working";
}

function decodeBase64ToUtf8String(b64: string): string {
  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  } catch {
    return b64;
  }
}

async function convertAuteArtifactToFileArtifact(rawArt: {
  id?: string;
  name?: string;
  filename?: string;
  mimeType?: string;
  content?: string;
  contentBase64?: string;
  downloadUrl?: string;
}): Promise<FileArtifact | null> {
  try {
    const { createSingleFileArtifact, registerArtifactBlob } = await import("./artifactService");
    const targetName = rawArt.filename || rawArt.name || "export.csv";
    if (rawArt.contentBase64) {
      const bin = atob(rawArt.contentBase64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const mimeType = rawArt.mimeType || "application/octet-stream";
      const blob = new Blob([bytes], { type: mimeType });
      const id = rawArt.id || `art-bin-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
      const blobUrl = registerArtifactBlob(id, blob);
      const ext = targetName.split(".").pop()?.toLowerCase() || "file";
      const fileType = (["zip","pdf","text","code","json","csv","html","markdown","xml","yaml","sql","svg","document","docx","xlsx","pptx","file"].includes(ext) ? ext : "file") as any;
      return {
        id,
        name: targetName,
        title: targetName,
        mimeType,
        size: bytes.length,
        formattedSize: bytes.length < 1024 ? `${bytes.length} B` : `${(bytes.length / 1024).toFixed(1)} KB`,
        downloadUrl: rawArt.downloadUrl || blobUrl,
        createdAt: Date.now(),
        fileType,
        content: `__base64__:${rawArt.contentBase64}`,
      };
    }
    const contentText = typeof rawArt.content === "string" ? rawArt.content : "";
    const art = await createSingleFileArtifact(targetName, contentText);
    if (rawArt.downloadUrl && !art.downloadUrl) {
      art.downloadUrl = rawArt.downloadUrl;
    }
    return art;
  } catch {
    return null;
  }
}

class AgentActivityManager {
  private events: AgentEvent[] = [];
  private callback?: (events: AgentEvent[]) => void;

  constructor(callback?: (events: AgentEvent[]) => void) {
    this.callback = callback;
  }

  addEvent(
    type: AgentEventType, 
    title: string, 
    status: AgentEventStatus = 'running', 
    description?: string,
    metadata?: any,
    action?: string,
    customId?: string,
    source?: AgentEventSource
  ) {
    const id = customId || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2, 15));
    const now = Date.now();
    const resolvedSource: AgentEventSource = source || metadata?.source || "model";
    
    // Check if an existing event has this ID or matches the action & filename to update it in-place
    const existingIndex = this.events.findIndex(e => 
      e.id === id || 
      (action && e.action && e.action === action && e.metadata?.filename && metadata?.filename && e.metadata.filename === metadata.filename)
    );

    if (existingIndex >= 0) {
      const prev = this.events[existingIndex];
      const endTime = status === 'completed' || status === 'failed' || status === 'cancelled' ? now : undefined;
      const startTime = prev.startTime || prev.timestamp || now;
      const hasResult =
        metadata?.hasResult !== undefined
          ? Boolean(metadata.hasResult)
          : status === 'completed' || status === 'failed'
          ? Boolean(prev.hasResult || metadata?.output !== undefined || metadata?.details?.stdout !== undefined)
          : prev.hasResult;
      const handlerExecuted =
        metadata?.handlerExecuted !== undefined
          ? Boolean(metadata.handlerExecuted)
          : prev.handlerExecuted;
      this.events[existingIndex] = {
        ...prev,
        title,
        source: source || metadata?.source || prev.source || "model",
        hasResult,
        handlerExecuted,
        output: metadata?.output !== undefined ? metadata.output : prev.output,
        resultSummary: metadata?.resultSummary !== undefined ? metadata.resultSummary : prev.resultSummary,
        stateLabel: metadata?.stateLabel || mapEventTypeToStateLabel(type, title, status),
        description: description !== undefined ? description : prev.description,
        status,
        metadata: metadata || prev.metadata,
        action: action || prev.action,
        toolId: metadata?.toolId || prev.toolId,
        toolName: metadata?.toolName || prev.toolName,
        argsSummary: metadata?.argsSummary || prev.argsSummary,
        details: metadata?.details || prev.details,
        error: status === 'failed' ? (metadata?.error || description) : prev.error,
        endTime,
        durationMs: endTime ? Math.max(0, endTime - startTime) : prev.durationMs,
      };
      if (this.callback) this.callback([...this.events]);
      return this.events[existingIndex].id;
    }

    const startTime = now;
    const endTime = status === 'completed' || status === 'failed' || status === 'cancelled' ? now : undefined;
    const hasResult =
      metadata?.hasResult !== undefined
        ? Boolean(metadata.hasResult)
        : false;
    const event: AgentEvent = {
      id,
      type,
      source: resolvedSource,
      hasResult,
      ...(metadata?.handlerExecuted !== undefined ? { handlerExecuted: Boolean(metadata.handlerExecuted) } : {}),
      output: metadata?.output,
      ...(metadata?.resultSummary !== undefined ? { resultSummary: metadata.resultSummary } : {}),
      title,
      stateLabel: metadata?.stateLabel || mapEventTypeToStateLabel(type, title, status),
      description,
      status,
      metadata,
      action,
      toolId: metadata?.toolId,
      toolName: metadata?.toolName,
      argsSummary: metadata?.argsSummary,
      details: metadata?.details,
      error: status === 'failed' ? (metadata?.error || description) : undefined,
      timestamp: now,
      startTime,
      endTime,
      durationMs: endTime ? Math.max(0, endTime - startTime) : undefined,
    };
    this.events.push(event);
    if (this.callback) this.callback([...this.events]);
    return id;
  }

  pushTraceEvent(trace: AuteExecutionTraceEvent) {
    const typeMap: Record<string, AgentEventType> = {
      Planning: 'PLANNING',
      Planning_research: 'PLANNING',
      'Planning research': 'PLANNING',
      'Selecting tools': 'PLANNING',
      'Searching the web': 'WEB_SEARCH',
      'Searching sources': 'WEB_SEARCH',
      'Opening website': 'WEB_SEARCH',
      'Opening websites': 'WEB_SEARCH',
      'Reading files': 'FILE_READING',
      'Reading information': 'FILE_READING',
      'Running command': 'CODE_EXECUTION',
      'Executing plugin': 'ANALYSIS',
      'Comparing sources': 'ANALYSIS',
      'Verifying findings': 'ANALYSIS',
      'Processing results': 'ANALYSIS',
      'Verifying results': 'ANALYSIS',
      'Preparing report': 'FINALIZING',
      'Research completed': 'FINALIZING',
      Completed: 'FINALIZING',
      Failed: 'FINALIZING',
    };
    const evType: AgentEventType = typeMap[trace.stateLabel] || 'ANALYSIS';
    const mappedStatus: AgentEventStatus =
      trace.status === 'failed'
        ? 'failed'
        : trace.status === 'completed'
        ? 'completed'
        : 'running';
    const existingIdx = this.events.findIndex((e) => e.id === (trace.id || trace.stepId));
    const hasRegisteredTool = Boolean(trace.toolName || trace.toolId);
    const traceHasRealResult = Boolean(
      trace.resultSummary ||
      trace.error ||
      trace.details?.stdout !== undefined ||
      trace.details?.stderr !== undefined ||
      trace.details?.exitCode !== undefined ||
      trace.details?.hitsFound !== undefined ||
      trace.details?.opened !== undefined
    );
    const traceOutput =
      trace.details?.stdout !== undefined || trace.details?.stderr !== undefined
        ? String(trace.details.stdout || trace.details.stderr || "")
        : undefined;
    const eventPayload: AgentEvent = {
      id: trace.id || trace.stepId || `trace_${Date.now()}`,
      type: evType,
      source: hasRegisteredTool ? "tool" : "model",
      hasResult: mappedStatus === "completed" || mappedStatus === "failed" ? traceHasRealResult : false,
      ...(traceOutput !== undefined ? { output: traceOutput } : {}),
      title: trace.title || trace.stateLabel,
      stateLabel: trace.stateLabel,
      description: trace.description,
      resultSummary: trace.resultSummary,
      status: mappedStatus,
      toolId: trace.toolId,
      toolName: trace.toolName,
      argsSummary: trace.details?.args,
      details: trace.details,
      error: trace.error,
      timestamp: trace.startTime || Date.now(),
      startTime: trace.startTime,
      endTime: trace.endTime,
      durationMs: trace.durationMs,
    };
    if (existingIdx >= 0) {
      this.events[existingIdx] = eventPayload;
    } else {
      this.events.push(eventPayload);
    }
    if (this.callback) this.callback([...this.events]);
  }

  updateEvent(id: string, status: AgentEventStatus, description?: string, metadata?: any) {
    const event = this.events.find(e => e.id === id);
    if (event) {
      event.status = status;
      event.stateLabel = metadata?.stateLabel || mapEventTypeToStateLabel(event.type, event.title, status);
      if (metadata?.source) event.source = metadata.source;
      if (metadata?.title) event.title = metadata.title;
      if (metadata?.toolName) event.toolName = metadata.toolName;
      if (metadata?.toolId) event.toolId = metadata.toolId;
      if (metadata?.argsSummary) event.argsSummary = metadata.argsSummary;
      if (metadata?.details) event.details = { ...(event.details || {}), ...metadata.details };
      if (metadata?.output !== undefined) event.output = metadata.output;
      if (metadata?.resultSummary !== undefined) event.resultSummary = metadata.resultSummary;
      if (metadata?.handlerExecuted !== undefined) event.handlerExecuted = Boolean(metadata.handlerExecuted);
      if (metadata?.hasResult !== undefined) {
        event.hasResult = Boolean(metadata.hasResult);
      } else if (status === 'completed' || status === 'failed') {
        event.hasResult = Boolean(event.hasResult || description !== undefined || metadata?.resultSummary !== undefined);
      }
      if (description !== undefined) event.description = description;
      if (metadata !== undefined) event.metadata = metadata;
      if (status === 'completed' || status === 'failed' || status === 'cancelled') {
        const end = Date.now();
        event.endTime = end;
        event.durationMs = Math.max(0, end - (event.startTime || event.timestamp || end));
        if (status === 'failed') event.error = metadata?.error || description;
      }
      if (this.callback) this.callback([...this.events]);
    }
  }

  completeAll() {
    let changed = false;
    const now = Date.now();
    for (const event of this.events) {
      if (event.status === 'running' || event.status === 'pending') {
        // Never fabricate a real result for a tool or system step that ended without returning one
        if (event.source === 'tool' || event.source === 'system') {
          event.hasResult = false;
          event.status = 'completed';
          event.endTime = now;
          event.durationMs = Math.max(0, now - (event.startTime || event.timestamp || now));
        } else {
          event.status = 'completed';
          event.stateLabel = mapEventTypeToStateLabel(event.type, event.title, 'completed');
          event.endTime = now;
          event.durationMs = Math.max(0, now - (event.startTime || event.timestamp || now));
        }
        changed = true;
      }
    }
    if (changed && this.callback) this.callback([...this.events]);
  }
}

export async function generateSmartChatTitle(conversationContext: Message[]): Promise<{title: string, confidence: number}> {
  if (conversationContext.length === 0) return { title: "New Conversation", confidence: 1.0 };
  
  const firstMsgContent = conversationContext[0].content.trim();
  const hasAttachment = conversationContext.some(m => m.attachments && m.attachments.length > 0);

  if (!firstMsgContent && !hasAttachment) {
    return { title: "New Conversation", confidence: 1.0 };
  }

  const formattedHistory = conversationContext.map(m => `${m.role.toUpperCase()}: ${m.content}`).join('\n');
  const ai = getAI();
  
  let promptText = `Analyze the following conversation and any provided attachments to determine the true topic of the conversation.
Conversation so far:
${formattedHistory}
`;
  const parts: any[] = [{ text: promptText }];
  
  for (const msg of conversationContext) {
    if (msg.attachments && msg.attachments.length > 0) {
       for (const attach of msg.attachments) {
           if (attach.startsWith("data:")) {
               const [metadata, base64Data] = attach.split(",");
               const mimeType = metadata.split(":")[1].split(";")[0];
               parts.push({
                 inlineData: { mimeType, data: base64Data }
               });
           } else if (attach.startsWith("http://") || attach.startsWith("https://") || attach.startsWith("/") || attach.startsWith("blob:")) {
               try {
                 const { getMediaBase64ForGemini } = await import("./mediaStorage");
                 const res = await getMediaBase64ForGemini(attach);
                 if (res) {
                   parts.push({
                     inlineData: { mimeType: res.mimeType, data: res.data }
                   });
                 }
               } catch {}
           }
       }
    }
  }

  const systemInstruction = "You are an expert conversation title generator.\n\nGenerate ONE short, natural and descriptive title for this conversation.\n\nUnderstand the meaning of the user's message and any attachments.\n\nDo not copy the user's message word-for-word.\n\nDescribe the actual topic or intent.\n\nUse approximately 2 to 6 words.\n\nReturn ONLY the title.\n\nNever return 'New Conversation' if a meaningful topic, intent, request, greeting, or subject can be identified.";

  let attempts = 0;
  let generatedTitle = "";

  while (attempts < 2) {
    try {
      attempts++;
      const modelName = attempts === 1 ? "gemini-3.1-flash-lite" : "gemini-3.6-flash";
      const response = await ai.models.generateContent({
        model: modelName,
        contents: [{ role: "user", parts }],
        config: {
          systemInstruction,
          temperature: 0.2 + (attempts * 0.2), // slightly increase temperature on retry
        }
      });

      generatedTitle = response.text.trim().replace(/^["']|["']$/g, '');

      if (generatedTitle.toLowerCase() === 'new conversation' && (firstMsgContent || hasAttachment)) {
        throw new Error("AI returned New Conversation inappropriately");
      }
      
      // If valid, return it immediately
      if (generatedTitle) {
         return { title: generatedTitle, confidence: 0.9 };
      }
    } catch (error) {
      console.warn(`Failed to generate smart chat title on attempt ${attempts}`, error);
      if (attempts >= 2) {
         break;
      }
    }
  }

  // Fallback
  let fallback = "New Conversation";
  const lowerContent = firstMsgContent.toLowerCase();
  
  if (lowerContent.startsWith("create image") || lowerContent.startsWith("generate image")) {
     fallback = "Image Generation Request";
  } else if (lowerContent.startsWith("solve")) {
     fallback = "Problem Solving";
  } else if (lowerContent.startsWith("explain") || lowerContent.startsWith("what is")) {
     fallback = "Explanation Request";
  } else if (['hi', 'hello', 'hey', 'greetings', 'how are you', 'how are you?'].includes(lowerContent)) {
     fallback = "Simple Introduction";
  } else if (firstMsgContent.length > 0) {
     fallback = firstMsgContent.split(' ').slice(0, 4).join(' ') + (firstMsgContent.split(' ').length > 4 ? "..." : "");
     // Capitalize first letter
     fallback = fallback.charAt(0).toUpperCase() + fallback.slice(1);
  } else if (hasAttachment) {
     fallback = "Analyzed Document";
  }
  
  return {
     title: fallback,
     confidence: 0.5
  };
}

const MIME_BY_EXTENSION: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  json: "application/json",
  html: "text/html",
  htm: "text/html",
  css: "text/css",
  js: "text/javascript",
  mjs: "text/javascript",
  ts: "text/plain",
  tsx: "text/plain",
  jsx: "text/plain",
  py: "text/plain",
  java: "text/plain",
  c: "text/plain",
  cpp: "text/plain",
  xml: "text/xml",
  yaml: "text/plain",
  yml: "text/plain",
  sql: "text/plain",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  m4a: "audio/mp4",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
};

function base64ToUint8Array(base64: string): Uint8Array {
  const binaryStr = atob(base64);
  const len = binaryStr.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryStr.charCodeAt(i);
  }
  return bytes;
}

function decodeBase64ToUtf8(base64: string): string {
  try {
    const bytes = base64ToUint8Array(base64);
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  } catch {
    return "";
  }
}

function inferMimeFromUrlOrMeta(attUrl: string, detectedMime: string, mediaMeta?: MediaMetadata): string {
  let mime = (mediaMeta?.mimeType || detectedMime || "").trim().toLowerCase();
  if (mime === "image/jpg") mime = "image/jpeg";
  const fileName = mediaMeta?.fileName || attUrl.split("/").pop()?.split("?")[0] || "";
  const ext = fileName.includes(".") ? fileName.split(".").pop()?.toLowerCase() || "" : "";

  if (!mime || mime === "application/octet-stream" || mime === "binary/octet-stream") {
    if (ext && MIME_BY_EXTENSION[ext]) {
      mime = MIME_BY_EXTENSION[ext];
    }
  }
  return mime || "application/octet-stream";
}

function isTextLikeAttachment(mime: string, fileName?: string): boolean {
  const m = mime.toLowerCase();
  const ext = fileName && fileName.includes(".") ? fileName.split(".").pop()?.toLowerCase() || "" : "";
  if (m.startsWith("text/")) return true;
  if (m === "application/json" || m === "application/javascript" || m === "application/xml" || m === "application/x-yaml") return true;
  return ["txt", "md", "csv", "json", "js", "mjs", "ts", "tsx", "jsx", "py", "java", "c", "cpp", "h", "html", "htm", "css", "xml", "yaml", "yml", "sql", "log", "env"].includes(ext);
}

function isDocxAttachment(mime: string, fileName?: string): boolean {
  const m = mime.toLowerCase();
  const lowerName = (fileName || "").toLowerCase();
  return m.includes("wordprocessingml") || m === "application/msword" || lowerName.endsWith(".docx");
}

function isPdfAttachment(mime: string, fileName?: string): boolean {
  const m = mime.toLowerCase();
  const lowerName = (fileName || "").toLowerCase();
  return m === "application/pdf" || lowerName.endsWith(".pdf");
}

async function extractTextFromDocxBase64(base64: string): Promise<string | null> {
  try {
    const bytes = base64ToUint8Array(base64);
    const mammoth = (await import("mammoth")).default;
    const arrayBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const result = await mammoth.extractRawText({ arrayBuffer });
    return result?.value?.trim() || null;
  } catch (err) {
    console.warn("[Attachment] DOCX text extraction failed:", err);
    return null;
  }
}

async function extractPdfContentFromBase64(base64: string): Promise<{
  text?: string;
  pageImages?: Array<{ mimeType: string; data: string }>;
  pageCount?: number;
  extractedPages?: number;
}> {
  try {
    const bytes = base64ToUint8Array(base64);
    const pdfjsLib = await import("pdfjs-dist");
    if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
      pdfjsLib.GlobalWorkerOptions.workerSrc = `https://unpkg.com/pdfjs-dist@${pdfjsLib.version}/build/pdf.worker.min.mjs`;
    }
    const doc = await pdfjsLib.getDocument({ data: bytes }).promise;
    const totalPages = doc.numPages;
    let fullText = "";
    const maxPages = Math.min(totalPages, 15);
    let extractedPages = 0;
    for (let pageNum = 1; pageNum <= maxPages; pageNum++) {
      const page = await doc.getPage(pageNum);
      const content = await page.getTextContent();
      const pageStr = content.items.map((item: any) => item.str || "").join(" ").trim();
      if (pageStr) {
        fullText += `\n--- Page ${pageNum} ---\n${pageStr}`;
        extractedPages++;
      }
    }

    if (fullText.trim().length > 0) {
      return { text: fullText.trim(), pageCount: totalPages, extractedPages };
    }

    // Scanned / image-only PDF fallback: render first 2 pages as JPEG for Vision models
    if (typeof document !== "undefined") {
      const pageImages: Array<{ mimeType: string; data: string }> = [];
      const renderCount = Math.min(totalPages, 2);
      for (let p = 1; p <= renderCount; p++) {
        try {
          const page = await doc.getPage(p);
          const viewport = page.getViewport({ scale: 1.5 });
          const canvas = document.createElement("canvas");
          canvas.width = Math.round(viewport.width);
          canvas.height = Math.round(viewport.height);
          const ctx = canvas.getContext("2d");
          if (!ctx) continue;
          await page.render({ canvasContext: ctx, viewport, canvas } as any).promise;
          const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
          const b64 = dataUrl.split(",")[1];
          if (b64) {
            pageImages.push({ mimeType: "image/jpeg", data: b64 });
          }
        } catch {}
      }
      if (pageImages.length > 0) {
        return { pageImages, pageCount: totalPages, extractedPages: pageImages.length };
      }
    }
    return { pageCount: totalPages, extractedPages: 0 };
  } catch (err) {
    console.warn("[Attachment] PDF extraction notice:", err);
    return {};
  }
}

export async function buildAdiSystemInstruction(options: {
  modelType: string;
  adiType: string;
  language: string;
  actualThinkingUsed: string;
  isUnpersonalized: boolean;
  isTemporaryChat: boolean;
  lastUserMsgLower: string;
  userCreationMode?: string;
  engine?: AdiEngineType;
  actualBackendModel?: string;
  hasPlugins?: boolean;
  hasWebSearch?: boolean;
  compactMode?: boolean;
  onMemoryEvent?: (phase: "start" | "done", info?: { count: number; hasProfile: boolean }) => void;
}): Promise<string> {
  const {
    modelType,
    adiType,
    language,
    actualThinkingUsed,
    isUnpersonalized,
    isTemporaryChat,
    lastUserMsgLower,
    userCreationMode,
    engine = "gemini",
    actualBackendModel,
    hasPlugins,
    hasWebSearch,
    compactMode,
    onMemoryEvent,
  } = options;

  let deviceType: "Mobile Device" | "Desktop/Laptop PC" | undefined;
  if (typeof window !== "undefined") {
    const isMobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
    deviceType = isMobile ? "Mobile Device" : "Desktop/Laptop PC";
  }

  let memoriesEnabled = true;
  if (typeof window !== "undefined") {
    try {
      memoriesEnabled = localStorage.getItem("adi_reference_memories") !== "false";
    } catch {}
  }

  let userDisplayName: string | undefined;
  let userMemory: string | undefined;
  let learningProfile: {
    weakAreas?: string[];
    topicPerformances?: Record<string, { topicName: string; correctCount: number; incorrectCount: number }>;
  } | null = null;
  let baseTone: string | undefined;
  let customInstructions: string | undefined;
  let activePersona: any = null;

  if (!isUnpersonalized) {
    const memoryContextTimeoutMs = modelType === "lite" || modelType === "flash" ? 350 : 750;
    const personalization = getPersonalizationSettings();
    baseTone = personalization.baseTone;
    customInstructions = personalization.customInstructions;

    try {
      const [{ auth, loadLearningProfileFromFirebase }, personaMod] = await Promise.all([
        import("./firebase"),
        import("./personas").catch(() => ({ getActivePersona: null })),
      ]);

      if (personaMod?.getActivePersona) {
        const persona = personaMod.getActivePersona();
        if (persona && !persona.isDefault) {
          activePersona = persona;
        }
      }

      if (auth.currentUser) {
        const uid = auth.currentUser.uid;
        // Safe display name ONLY — never pass email or UID into model-visible prompts
        userDisplayName = auth.currentUser.displayName || undefined;

        if (memoriesEnabled && onMemoryEvent) {
          onMemoryEvent("start");
        }

        const memPromise = memoriesEnabled
          ? getUserMemory(uid).catch(() => "")
          : Promise.resolve("");

        const v2CtxPromise = memoriesEnabled
          ? (async (): Promise<{ text: string; count: number }> => {
              try {
                const idTok = await auth.currentUser?.getIdToken();
                if (!idTok) return { text: "", count: 0 };
                const ctxRes = await Promise.race([
                  apiFetch("/api/memory/context", {
                    method: "POST",
                    headers: {
                      "Content-Type": "application/json",
                      Authorization: `Bearer ${idTok}`,
                    },
                    body: JSON.stringify({
                      prompt: lastUserMsgLower,
                      memoriesEnabled,
                      isTemporaryChat,
                      isUnpersonalized,
                      limit: 6,
                    }),
                  }),
                  new Promise<null>((resolve) => setTimeout(() => resolve(null), memoryContextTimeoutMs)),
                ]);
                if (ctxRes && "ok" in ctxRes && ctxRes.ok) {
                  const ctxJson = await ctxRes.json();
                  const rawText = ctxJson?.contextBlock || ctxJson?.contextText || "";
                  const text = rawText ? String(rawText) : "";
                  const count = Array.isArray(ctxJson?.memories)
                    ? ctxJson.memories.length
                    : text
                    ? text.split(/\r?\n/).filter((l) => /^\s*[-•*]/.test(l)).length
                    : 0;
                  return { text, count };
                }
              } catch {}
              return { text: "", count: 0 };
            })()
          : Promise.resolve({ text: "", count: 0 });

        const lpCached = learningProfileCache.get(uid);
        const lpPromise =
          lpCached && Date.now() - lpCached.fetchedAt < USER_CONTEXT_CACHE_TTL_MS
            ? Promise.resolve(lpCached.value)
            : Promise.race([
                loadLearningProfileFromFirebase(uid).then((p) => {
                  learningProfileCache.set(uid, { fetchedAt: Date.now(), value: p });
                  return p;
                }),
                new Promise<null>((resolve) => setTimeout(() => resolve(null), memoryContextTimeoutMs)),
              ]).catch(() => null);

        const [memVal, v2CtxRes, profile] = await Promise.all([memPromise, v2CtxPromise, lpPromise]);
        if (memVal) userMemory = memVal;
        if (v2CtxRes.text) {
          userMemory = userMemory ? `${userMemory}\n\n${v2CtxRes.text}` : v2CtxRes.text;
        }
        if (profile) {
          try {
            learningProfile = {
              weakAreas: profile.weakAreas || [],
              topicPerformances: JSON.parse(profile.topicPerformances || "{}"),
            };
          } catch {}
        }
        if (memoriesEnabled && onMemoryEvent) {
          const v1Count = memVal
            ? memVal
                .split(/\r?\n/)
                .map((l) => l.trim())
                .filter((l) => l.length > 0 && !l.startsWith("#")).length
            : 0;
          onMemoryEvent("done", {
            count: v1Count + v2CtxRes.count,
            hasProfile: Boolean(profile),
          });
        }
      }
    } catch (e) {
      console.warn("Could not load user context", e);
    }
  }

  const nowDate = new Date();
  const formattedCurrentDate = nowDate.toLocaleDateString("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });

  const { instruction } = buildAdiSystemInstructionWithAudit({
    modelType,
    adiType,
    language,
    thinkingLevel: actualThinkingUsed,
    engine,
    actualBackendModel,
    isUnpersonalized,
    isTemporaryChat,
    memoriesEnabled,
    userDisplayName,
    userMemory,
    learningProfile,
    baseTone,
    customInstructions,
    activePersona,
    userCreationMode,
    lastUserMessageLower: lastUserMsgLower,
    hasPlugins,
    hasWebSearch,
    deviceType,
    currentDate: formattedCurrentDate,
    compactMode,
  });

  return instruction;
}

async function extractArtifactsFromResponseText(options: {
  fullText: string;
  lastUserPrompt: string;
  generatedArtifactsArr: FileArtifact[];
}): Promise<void> {
  const { fullText, lastUserPrompt, generatedArtifactsArr } = options;
  const userWantsDownload = hasDownloadOrFileIntent(lastUserPrompt);

  // 1. Check if text has ```file-manifest ... ``` ONLY when user requested a downloadable file / ZIP / lk!
  if (userWantsDownload) {
    const manifestMatch = fullText.match(/```(?:file-manifest|json:manifest)\s*([\s\S]*?)```/i);
    if (manifestMatch) {
      try {
        const parsed = JSON.parse(manifestMatch[1]);
        const { processFileManifest } = await import('./artifactService');
        const artifact = await processFileManifest(parsed);
        if (!generatedArtifactsArr.some(a => a.name === artifact.name)) {
          generatedArtifactsArr.push(artifact);
        }
      } catch (e) {
        console.warn("Could not parse file-manifest block:", e);
      }
    }
  }

  // 2. Check if text has <pdf_document title="...">
  if (userWantsDownload || /pdf/i.test(lastUserPrompt)) {
    const pdfDocRegex = /<pdf_document(?:\s+title="([^"]*)")?>([\s\S]*?)<\/pdf_document>/i;
    const pdfMatch = fullText.match(pdfDocRegex);
    if (pdfMatch) {
      try {
        const docTitle = pdfMatch[1] || "Adi AI Document";
        const docHtml = pdfMatch[2];
        if (!generatedArtifactsArr.some(a => a.name.toLowerCase().includes(docTitle.toLowerCase().replace(/[^a-z0-9]/g, '')))) {
          const { createPdfArtifact } = await import('./artifactService');
          const pdfArt = await createPdfArtifact(docTitle, docHtml.replace(/<[^>]*>/g, ' '), docHtml);
          generatedArtifactsArr.push(pdfArt);
        }
      } catch (e) {
        console.warn("Could not create PDF artifact:", e);
      }
    }
  }

  // 3. Explicit Adi Foundation v0.5 archive request
  if (userWantsDownload) {
    const isAdiFoundationRequest = /adi\s*foundation\s*(v0\.5|v0_5|0\.5)?/i.test(lastUserPrompt) && /(zip|download|lk!)/i.test(lastUserPrompt);
    if (isAdiFoundationRequest && !generatedArtifactsArr.some(a => a.name.toLowerCase().includes("foundation"))) {
      try {
        const { createZipArtifact } = await import('./artifactService');
        const defaultFoundationFiles = [
          {
            path: "README.md",
            content: `# Adi Foundation v0.5\n\nAdi Foundation v0.5 is the advanced foundational architecture for Adi AI systems, featuring unified reasoning, multi-model execution, and high-performance dataset preparation.\n\n## Structure\n- \`src/index.js\`: Core application entry point\n- \`src/ai.js\`: Native AI engine and orchestration\n- \`src/config.js\`: System configuration\n- \`src/pipeline.js\`: SFT dataset generation & chat formatting\n\n## Getting Started\n\`\`\`bash\nnpm install\nnpm start\n\`\`\`\n\nBuilt by Adi Studios.`
          },
          {
            path: "package.json",
            content: JSON.stringify({
              name: "adi-foundation",
              version: "0.5.0",
              description: "Adi Foundation v0.5 - Advanced AI Architecture",
              main: "src/index.js",
              scripts: {
                start: "node src/index.js",
                test: "node test.js"
              },
              author: "Aditya Kushwaha (Adi Studios)",
              license: "MIT"
            }, null, 2)
          },
          {
            path: "src/index.js",
            content: `// Adi Foundation v0.5 - Entry Point\nimport { initAdiEngine } from './ai.js';\nimport { systemConfig } from './config.js';\n\nconsole.log("Starting Adi Foundation v" + systemConfig.version);\nconst engine = initAdiEngine(systemConfig);\nengine.boot();\n`
          },
          {
            path: "src/ai.js",
            content: `// Adi Foundation v0.5 - AI Engine\nexport function initAdiEngine(config) {\n  return {\n    boot: () => console.log("Adi AI Foundation Engine initialized successfully."), \n    generate: async (prompt) => ({ result: "Processed: " + prompt })\n  };\n}\n`
          },
          {
            path: "src/config.js",
            content: `// Adi Foundation v0.5 Configuration\nexport const systemConfig = {\n  name: "Adi Foundation",\n  version: "0.5.0",\n  provider: "Adi Studios",\n  features: ["Reasoning", "SFT Pipeline", "File Generation", "Adaptive Learning"]\n};\n`
          },
          {
            path: "src/pipeline.js",
            content: `// SFT Data Generation & Chat Formatting Pipeline\nexport function formatChatForSFT(conversation) {\n  return conversation.map(turn => ({ role: turn.role, content: turn.content }));\n}\n`
          }
        ];
        const art = await createZipArtifact("Adi-Foundation-v0.5", defaultFoundationFiles);
        generatedArtifactsArr.push(art);
      } catch (e) {
        console.warn("Failed to generate default Adi Foundation zip fallback:", e);
      }
    }
  }
}

export async function chatWithAdi(
  messages: Message[],
  streamCallback?: (
    text: string, 
    images?: string[], 
    videos?: string[], 
    audios?: string[], 
    originalImageForEdit?: string,
    webSources?: WebSource[],
    pluginSources?: PluginProvenanceSource[],
    artifacts?: FileArtifact[]
  ) => void,
  abortSignal?: AbortSignal,
  requestedModelType: string = "standard",
  language: string = "Auto detect",
  adiType: string = "assistant",
  imageApiModel: string = "auto",
  videoApiModel: string = "auto",
  threeDGenerationEngine: string = "auto",
  allowThreeDFallback: boolean = true,
  onAgentEvent?: (events: AgentEvent[]) => void,
  thinkingLevel: string = "auto",
  responseMode?: string,
  plugins?: PluginWithConnection[],
  onPluginConfirm?: (req: PluginConfirmationRequest) => Promise<boolean>,
  adiEngineOverride?: 'adi_ai' | 'gemini' | 'puter',
  isTemporaryChat: boolean = false,
  tempChatMode: 'personalized' | 'unpersonalized' = 'unpersonalized'
) {
  const requestStartTime = Date.now();
  const isUnpersonalized = isTemporaryChat && tempChatMode === 'unpersonalized';
  const activeEngine: 'adi_ai' | 'gemini' | 'puter' =
    adiEngineOverride ||
    (typeof localStorage !== "undefined" ? (localStorage.getItem("adi_engine") as any) : null) ||
    "adi_ai";

  let modelType = requestedModelType;
  let actualModelUsed = requestedModelType;
  let actualThinkingUsed = thinkingLevel === "deep" ? "deep" : "auto";

  const lastUserMsg = messages[messages.length - 1]?.content || "";
  const lastUserMsgLower = lastUserMsg.toLowerCase();
  const hasLastMsgAttachments = Boolean(messages[messages.length - 1]?.attachments?.length);
  const autoDecision = routeAutoModel({
    prompt: lastUserMsg,
    hasAttachments: hasLastMsgAttachments,
    thinkingLevel,
    adiType,
  });

  const resolveAdiAutoFamily = (): AdiAstraChatFamily => {
    if (actualThinkingUsed === "deep" || autoDecision.modelType === "pro") {
      return "pro";
    }
    const trimmedLen = lastUserMsg.trim().length;
    if (
      autoDecision.modelType === "flash" ||
      (trimmedLen > 0 &&
        trimmedLen <= 150 &&
        !hasLastMsgAttachments &&
        !autoDecision.signals.isCoding &&
        !autoDecision.signals.isReasoning &&
        !autoDecision.signals.is3D)
    ) {
      return "lite";
    }
    return "flux";
  };

  const astraFamily: AdiAstraChatFamily =
    activeEngine === "adi_ai" && (requestedModelType || "").toLowerCase().trim() === "auto"
      ? resolveAdiAutoFamily()
      : normalizeAdiAstraFamily(requestedModelType);

  const resolveAdiResponseMode = (tier: string, _durationMs: number): string => {
    const t = (tier || "").toLowerCase();
    if (t === "codex" || adiType === "codex") return "Adi Codex Pro";
    if (t === "lite" || t === "flash") return "Astra Lite";
    if (t === "pro") return "Astra Pro";
    if (t === "standard" || t === "plus" || t === "flux") return "Astra Flux";
    return "Astra Flux";
  };

  if (activeEngine === "adi_ai") {
    if (adiType === "codex" || requestedModelType === "codex") {
      modelType = "codex";
      actualModelUsed = "codex";
    } else {
      modelType = astraFamily;
      actualModelUsed = astraFamily;
    }
  } else if (requestedModelType === "auto") {
    modelType = autoDecision.modelType;
    actualModelUsed = autoDecision.modelType;
  } else if (requestedModelType === "adi-5o-mini") {
    modelType = "standard";
    actualModelUsed = "standard";
  }

  let puterFallbackNotice: string | undefined = undefined;

  let ai: any;
  const activityManager = new AgentActivityManager(onAgentEvent);
  const analysisEventId = activityManager.addEvent('ANALYSIS', 'Analysing...', 'running');


  const normalizedMessages: Message[] = [];



  for (const msg of messages) {
    if (
      normalizedMessages.length > 0 &&
      normalizedMessages[normalizedMessages.length - 1].role === msg.role
    ) {
      // Append to previous message of same role
      const prev = normalizedMessages[normalizedMessages.length - 1];
      prev.content += "\n" + msg.content;
      if (msg.attachments) {
        prev.attachments = [...(prev.attachments || []), ...msg.attachments];
      }
    } else {
      normalizedMessages.push({ ...msg });
    }
  }

  const hasAnyAttachmentInConv = normalizedMessages.some((m) => m.attachments && m.attachments.length > 0);
  const maxHistory = (!hasAnyAttachmentInConv && (modelType === "lite" || modelType === "flash")) ? 14 : 20;
  let trimmedMessages = normalizedMessages;
  if (trimmedMessages.length > maxHistory) {
    trimmedMessages = trimmedMessages.slice(trimmedMessages.length - maxHistory);
  }
  
  trimmedMessages = trimmedMessages.map((msg, index) => {
    let newMsg = { ...msg };
    
    // If it's an old message, drop the attachments to save tokens
    if (index < trimmedMessages.length - 3 && newMsg.attachments) {
      newMsg.attachments = undefined;
    }
    
    // Limit text length to avoid crazy large pasted text
    if (newMsg.content && newMsg.content.length > 50000) {
       newMsg.content = newMsg.content.substring(0, 50000) + "\n...[Content truncated to save tokens]";
    }
    
    return newMsg;
  });

  // Pre-process attachments in parallel to convert unsupported formats like SVG to WebP
  const convertedSvgSet = new Set<string>();
  const skippedSvgItems: Array<{ fileName?: string; mimeType: string; size?: number }> = [];
  await Promise.all(
    trimmedMessages.map(async (msg) => {
      if (msg.attachments && msg.attachments.length > 0) {
        const convertedList = await Promise.all(
          msg.attachments.map(async (data, attIdx) => {
            const mime = data.match(/data:(.*?);/)?.[1] || "";
            if (mime.includes("svg")) {
              const converted = await compressImageBase64(data, 0.9, 1024);
              if (!converted.includes("svg")) {
                convertedSvgSet.add(converted);
                return converted;
              }
              console.warn("Skipped unsupported SVG attachment.");
              const meta = msg.mediaItems?.[attIdx];
              const approxSize = data.includes(",") ? Math.floor((data.split(",")[1].length * 3) / 4) : undefined;
              skippedSvgItems.push({ fileName: meta?.fileName || "attachment.svg", mimeType: mime, size: approxSize });
              return null;
            }
            return data;
          })
        );
        msg.attachments = convertedList.filter((item): item is string => Boolean(item));
      }
    })
  );

  for (const skipped of skippedSvgItems) {
    activityManager.addEvent(
      'ATTACHMENT_PROCESSING',
      skipped.fileName || 'Unsupported attachment',
      'completed',
      'Unsupported type, skipped',
      {
        handlerExecuted: true,
        hasResult: true,
        resultSummary: 'Unsupported type, skipped',
        argsSummary: {
          fileName: skipped.fileName,
          mimeType: skipped.mimeType,
          ...(skipped.size ? { size: skipped.size } : {}),
        },
        details: {
          fileName: skipped.fileName,
          mimeType: skipped.mimeType,
          ...(skipped.size ? { size: skipped.size } : {}),
          outcome: 'Unsupported type, skipped',
        },
      },
      undefined,
      undefined,
      'system'
    );
  }

  const lastUserMsgContent = messages[messages.length - 1]?.content || "";
  const hasQuickImageContext = trimmedMessages.some(
    (m) =>
      (m.attachments && m.attachments.some((a) => typeof a === "string" && (a.startsWith("data:image") || a.startsWith("blob:") || a.startsWith("idb-") || a.startsWith("http")))) ||
      (m.generatedImages && m.generatedImages.length > 0)
  );
  const isInstantImageRequest = !shouldSuppressImageGeneration(lastUserMsgContent, adiType) && isExplicitImageGenerationRequest(lastUserMsgContent, hasQuickImageContext);
  if (isInstantImageRequest && streamCallback) {
    const instantPlaceholder = `\n\n<adi-generating-image data-ratio="1:1" data-prompt="${encodeURIComponent(lastUserMsgContent)}"></adi-generating-image>\n\n`;
    streamCallback(instantPlaceholder, [], undefined);
  }

  // Convert our messages to Gemini format

  // Pre-resolve attachments & extract document content in parallel so BOTH Puter and Gemini receive every attachment accurately
  type ResolvedAttachmentEntry = {
    mimeType: string;
    data: string;
    fileName?: string;
    extractedText?: string;
    pdfPageImages?: Array<{ mimeType: string; data: string }>;
  };
  const resolvedAttachmentsMap = new Map<string, ResolvedAttachmentEntry>();

  const uniqueAttTasks: Array<{ att: string; mediaMeta?: MediaMetadata; fileName?: string }> = [];
  const seenAttKeys = new Set<string>();
  for (const msg of trimmedMessages) {
    if (msg.attachments && msg.attachments.length > 0) {
      for (let i = 0; i < msg.attachments.length; i++) {
        const att = msg.attachments[i];
        if (!att || seenAttKeys.has(att)) continue;
        seenAttKeys.add(att);
        const mediaMeta = msg.mediaItems?.find(
          (m) => m.downloadURL === att || (m.mediaId && att.includes(m.mediaId))
        ) || msg.mediaItems?.[i];
        const fileName = mediaMeta?.fileName || (!att.startsWith("data:") && !att.startsWith("blob:") ? att.split("/").pop()?.split("?")[0] : undefined);
        uniqueAttTasks.push({ att, mediaMeta, fileName });
      }
    }
  }

  type AttachmentCategory = "image" | "video" | "audio" | "document";
  const getAttachmentCategory = (
    mime?: string,
    fileName?: string,
    mediaType?: string
  ): AttachmentCategory => {
    const m = String(mime || "").toLowerCase();
    const n = String(fileName || "").toLowerCase();
    const t = String(mediaType || "").toLowerCase();
    if (m.startsWith("video/") || t === "video" || /\.(mp4|webm|mov|mkv|avi|m4v|3gp)$/i.test(n)) {
      return "video";
    }
    if (m.startsWith("audio/") || t === "audio" || /\.(mp3|wav|ogg|m4a|flac|aac|opus)$/i.test(n)) {
      return "audio";
    }
    if (m.startsWith("image/") || t === "image" || /\.(png|jpe?g|webp|gif|svg|bmp|heic)$/i.test(n)) {
      return "image";
    }
    return "document";
  };

  const getAttachmentActionTitle = (
    cat: AttachmentCategory,
    phase: "running" | "completed" | "failed"
  ): string => {
    if (cat === "video") {
      return phase === "running"
        ? "Analysing video"
        : phase === "failed"
        ? "Video analysis failed"
        : "Analysed video";
    }
    if (cat === "audio") {
      return phase === "running"
        ? "Analysing audio"
        : phase === "failed"
        ? "Audio analysis failed"
        : "Analysed audio";
    }
    if (cat === "image") {
      return phase === "running"
        ? "Analysing image"
        : phase === "failed"
        ? "Image analysis failed"
        : "Analysed image";
    }
    return phase === "running"
      ? "Reading document"
      : phase === "failed"
      ? "Could not read document"
      : "Read document";
  };

  type PendingInlineAttachment = {
    eventId: string;
    category: AttachmentCategory;
    fileName?: string;
    mimeType: string;
    size: number;
    pageCount?: number;
    outcomeSummary: string;
  };
  const inlineAttachmentTasks: PendingInlineAttachment[] = [];
  let inlineAttachmentsFinalized = false;
  const finalizeInlineAttachments = (
    status: "completed" | "failed",
    errorMsg?: string
  ) => {
    if (inlineAttachmentsFinalized || inlineAttachmentTasks.length === 0) return;
    inlineAttachmentsFinalized = true;
    for (const task of inlineAttachmentTasks) {
      const doneSummary =
        status === "completed"
          ? task.outcomeSummary
          : errorMsg || getAttachmentActionTitle(task.category, "failed");
      activityManager.updateEvent(task.eventId, status, doneSummary, {
        title: getAttachmentActionTitle(task.category, status),
        handlerExecuted: true,
        hasResult: status === "completed",
        resultSummary: doneSummary,
        ...(status === "failed" ? { error: errorMsg || doneSummary } : {}),
        argsSummary: {
          ...(task.fileName ? { fileName: task.fileName } : {}),
          mimeType: task.mimeType,
          size: task.size,
          category: task.category,
          ...(typeof task.pageCount === "number" ? { pageCount: task.pageCount } : {}),
        },
        details: {
          ...(task.fileName ? { fileName: task.fileName } : {}),
          mimeType: task.mimeType,
          size: task.size,
          category: task.category,
          isImage: task.category === "image",
          isVideo: task.category === "video",
          isAudio: task.category === "audio",
          ...(typeof task.pageCount === "number" ? { pageCount: task.pageCount } : {}),
          outcome: doneSummary,
        },
      });
    }
  };

  if (uniqueAttTasks.length > 0) {
    const { getMediaBase64ForGemini } = await import("./mediaStorage");
    await Promise.all(
      uniqueAttTasks.map(async ({ att, mediaMeta, fileName }) => {
        const initialMime = inferMimeFromUrlOrMeta(att, mediaMeta?.mimeType || "", mediaMeta);
        const initialCat = getAttachmentCategory(
          initialMime,
          fileName,
          att.startsWith("data:video/")
            ? "video"
            : att.startsWith("data:audio/")
            ? "audio"
            : att.startsWith("data:image/")
            ? "image"
            : mediaMeta?.type
        );
        const initialLabel = getAttachmentActionTitle(initialCat, "running");
        const initialSize = mediaMeta?.size;
        const attEvId = activityManager.addEvent(
          'ATTACHMENT_PROCESSING',
          initialLabel,
          'running',
          fileName || undefined,
          {
            handlerExecuted: false,
            argsSummary: {
              ...(fileName ? { fileName } : {}),
              ...(initialMime ? { mimeType: initialMime } : {}),
              ...(typeof initialSize === "number" ? { size: initialSize } : {}),
              category: initialCat,
            },
            details: {
              ...(fileName ? { fileName } : {}),
              ...(initialMime ? { mimeType: initialMime } : {}),
              ...(typeof initialSize === "number" ? { size: initialSize } : {}),
              category: initialCat,
              isImage: initialCat === "image",
              isVideo: initialCat === "video",
              isAudio: initialCat === "audio",
            },
          },
          undefined,
          undefined,
          'system'
        );

        try {
          const res = await getMediaBase64ForGemini(att);
          if (res && res.data) {
            const normalizedMime = inferMimeFromUrlOrMeta(att, res.mimeType, mediaMeta);
            const resolvedCat = getAttachmentCategory(normalizedMime, fileName, mediaMeta?.type);
            const approxBytes = initialSize ?? Math.floor((res.data.length * 3) / 4);
            let extractedText: string | undefined;
            let pdfPageImages: Array<{ mimeType: string; data: string }> | undefined;
            let didClientExtract = false;
            let outcomeSummary = convertedSvgSet.has(att)
              ? "Converted SVG and analysed"
              : resolvedCat === "video"
              ? "Analysed video"
              : resolvedCat === "audio"
              ? "Analysed audio"
              : resolvedCat === "image"
              ? "Analysed image"
              : "Analysed document";
            let pageCount: number | undefined;

            if (isDocxAttachment(normalizedMime, fileName)) {
              didClientExtract = true;
              extractedText = (await extractTextFromDocxBase64(res.data)) || undefined;
              outcomeSummary = extractedText
                ? `Extracted ${extractedText.length.toLocaleString()} chars of text`
                : "No extractable text found";
            } else if (isTextLikeAttachment(normalizedMime, fileName)) {
              didClientExtract = true;
              extractedText = decodeBase64ToUtf8(res.data) || undefined;
              outcomeSummary = extractedText
                ? `Extracted ${extractedText.length.toLocaleString()} chars of text`
                : "No extractable text found";
            } else if (isPdfAttachment(normalizedMime, fileName) && activeEngine === "puter") {
              didClientExtract = true;
              const pdfRes = await extractPdfContentFromBase64(res.data);
              extractedText = pdfRes.text;
              pdfPageImages = pdfRes.pageImages;
              pageCount = pdfRes.pageCount;
              if (extractedText && pdfRes.extractedPages) {
                outcomeSummary = `Extracted ${pdfRes.extractedPages} ${pdfRes.extractedPages === 1 ? "page" : "pages"} of text`;
              } else if (pdfPageImages && pdfPageImages.length > 0) {
                outcomeSummary = `Rendered ${pdfPageImages.length} scanned ${pdfPageImages.length === 1 ? "page" : "pages"} for vision`;
              } else {
                outcomeSummary = "No extractable text found";
              }
            }

            resolvedAttachmentsMap.set(att, {
              mimeType: normalizedMime,
              data: res.data,
              fileName,
              extractedText,
              pdfPageImages,
            });

            if (didClientExtract) {
              activityManager.updateEvent(attEvId, 'completed', outcomeSummary, {
                title: getAttachmentActionTitle(resolvedCat, "completed"),
                handlerExecuted: true,
                hasResult: true,
                resultSummary: outcomeSummary,
                argsSummary: {
                  ...(fileName ? { fileName } : {}),
                  mimeType: normalizedMime,
                  size: approxBytes,
                  category: resolvedCat,
                  ...(typeof pageCount === "number" ? { pageCount } : {}),
                },
                details: {
                  ...(fileName ? { fileName } : {}),
                  mimeType: normalizedMime,
                  size: approxBytes,
                  category: resolvedCat,
                  isImage: resolvedCat === "image",
                  isVideo: resolvedCat === "video",
                  isAudio: resolvedCat === "audio",
                  ...(typeof pageCount === "number" ? { pageCount } : {}),
                  outcome: outcomeSummary,
                },
              });
            } else {
              // Keep inline media (video, image, audio, native PDF) running until the model call completes/fails
              // so the duration reflects real multimodal analysis rather than base64 decoding.
              inlineAttachmentTasks.push({
                eventId: attEvId,
                category: resolvedCat,
                fileName,
                mimeType: normalizedMime,
                size: approxBytes,
                pageCount,
                outcomeSummary,
              });
              activityManager.updateEvent(attEvId, 'running', fileName || undefined, {
                title: getAttachmentActionTitle(resolvedCat, "running"),
                handlerExecuted: false,
                argsSummary: {
                  ...(fileName ? { fileName } : {}),
                  mimeType: normalizedMime,
                  size: approxBytes,
                  category: resolvedCat,
                  ...(typeof pageCount === "number" ? { pageCount } : {}),
                },
                details: {
                  ...(fileName ? { fileName } : {}),
                  mimeType: normalizedMime,
                  size: approxBytes,
                  category: resolvedCat,
                  isImage: resolvedCat === "image",
                  isVideo: resolvedCat === "video",
                  isAudio: resolvedCat === "audio",
                  ...(typeof pageCount === "number" ? { pageCount } : {}),
                },
              });
            }
          } else {
            activityManager.updateEvent(attEvId, 'failed', 'Could not read attachment', {
              title: getAttachmentActionTitle(initialCat, "failed"),
              handlerExecuted: true,
              hasResult: true,
              resultSummary: 'Could not read attachment',
              error: 'Attachment data was empty or unavailable',
            });
          }
        } catch (attErr: any) {
          console.warn("[Attachment Resolve Notice]:", attErr);
          activityManager.updateEvent(attEvId, 'failed', attErr?.message || 'Could not process attachment', {
            title: getAttachmentActionTitle(initialCat, "failed"),
            handlerExecuted: true,
            hasResult: true,
            resultSummary: 'Could not process attachment',
            error: attErr?.message || 'Could not process attachment',
          });
        }
      })
    );
  }

  // Multimodal Vision: If the user is asking about Adi Studios, provide the official logo image
  const targetUserMessage = trimmedMessages.slice().reverse().find((m) => m.role === "user");
  const targetUserMessageText = (targetUserMessage?.content || "").toLowerCase();
  const isAskingAboutAdiStudios =
    targetUserMessageText.includes("adi studios") ||
    targetUserMessageText.includes("adi studio") ||
    targetUserMessageText.includes("about your studio") ||
    (targetUserMessageText.includes("studio") &&
      (targetUserMessageText.includes("logo") ||
        targetUserMessageText.includes("image") ||
        targetUserMessageText.includes("look") ||
        targetUserMessageText.includes("picture") ||
        targetUserMessageText.includes("photo") ||
        targetUserMessageText.includes("tagline") ||
        targetUserMessageText.includes("wallpaper")));

  if (isAskingAboutAdiStudios) {
    try {
      const { getMediaBase64ForGemini } = await import("./mediaStorage");
      const logoData = await getMediaBase64ForGemini("/Adi Studios logo.png");
      if (logoData) {
        resolvedAttachmentsMap.set("__adi_studios_logo__", {
          mimeType: logoData.mimeType || "image/png",
          data: logoData.data,
          fileName: "Adi Studios logo.png",
        });
      }
    } catch (e) {
      console.warn("[Adi Studios Logo Vision] Could not load logo image:", e);
    }
  }

  const isAskingAboutUniversalIntelligence =
    targetUserMessageText.includes("universal intelligence") ||
    targetUserMessageText.includes("ui logo") ||
    targetUserMessageText.includes("parent company") ||
    ((targetUserMessageText.includes("company") || targetUserMessageText.includes("universal")) &&
      (targetUserMessageText.includes("logo") ||
        targetUserMessageText.includes("image") ||
        targetUserMessageText.includes("look") ||
        targetUserMessageText.includes("picture") ||
        targetUserMessageText.includes("photo") ||
        targetUserMessageText.includes("emblem") ||
        targetUserMessageText.includes("tagline") ||
        targetUserMessageText.includes("wallpaper")));

  if (isAskingAboutUniversalIntelligence) {
    try {
      const { getMediaBase64ForGemini } = await import("./mediaStorage");
      const uiLogoData = await getMediaBase64ForGemini("/UI logo.png");
      if (uiLogoData) {
        resolvedAttachmentsMap.set("__universal_intelligence_logo__", {
          mimeType: uiLogoData.mimeType || "image/png",
          data: uiLogoData.data,
          fileName: "UI logo.png",
        });
      }
    } catch (e) {
      console.warn("[Universal Intelligence Logo Vision] Could not load UI logo image:", e);
    }
  }

  const lastMsgObj = normalizedMessages[normalizedMessages.length - 1];
  const userCreationMode = lastMsgObj?.creationMode;
  const isCanvasMode = userCreationMode === "canvas" || lastUserMsgLower.includes("[canvas app creation request]");
  const shouldSearchWebIntent = hasWebSearchIntent(lastUserMsg, hasLastMsgAttachments);
  const hasConnectedPlugins = Boolean(!isUnpersonalized && plugins && plugins.some(p => p.connection?.status === "connected"));

  // Determine initial backend model identifier accurately for V2.0 engine instructions
  const hasAnyImageAttachment = Array.from(resolvedAttachmentsMap.values()).some(
    v => v.mimeType.startsWith("image/") || Boolean(v.pdfPageImages?.length)
  );

  // Shared helper to reliably locate & decode the latest image (attachment or prior generated image) for image editing
  const resolveLatestSourceImageForEdit = async (): Promise<{
    base64: string;
    mimeType: string;
    displayUrl: string;
    metadata?: UploadedImageMetadata;
  } | null> => {
    const isLikelyImgRef = (ref: string, resolved?: ResolvedAttachmentEntry) => {
      if (resolved) return resolved.mimeType.startsWith("image/") && !resolved.mimeType.includes("svg");
      return typeof ref === "string" && (
        ref.startsWith("data:image") ||
        ref.startsWith("blob:") ||
        ref.startsWith("idb-") ||
        ref.startsWith("http") ||
        /\.(png|jpe?g|webp|gif)(\?|$)/i.test(ref)
      );
    };

    let candidateRef: string | null = null;
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.attachments && m.attachments.length > 0) {
        for (let a = m.attachments.length - 1; a >= 0; a--) {
          const att = m.attachments[a];
          if (isLikelyImgRef(att, resolvedAttachmentsMap.get(att))) {
            candidateRef = att;
            break;
          }
        }
        if (candidateRef) break;
      }
      if (m.generatedImages && m.generatedImages.length > 0) {
        candidateRef = m.generatedImages[m.generatedImages.length - 1];
        if (candidateRef) break;
      }
    }

    if (!candidateRef) return null;

    let mimeType = "image/jpeg";
    let base64 = "";
    const resolved = resolvedAttachmentsMap.get(candidateRef);
    if (resolved && resolved.mimeType.startsWith("image/") && !resolved.mimeType.includes("svg")) {
      mimeType = resolved.mimeType;
      base64 = resolved.data;
    } else if (candidateRef.startsWith("data:")) {
      const m = candidateRef.match(/^data:([^;]+);base64,(.+)$/);
      if (m) {
        mimeType = m[1] || mimeType;
        base64 = m[2];
      }
    } else {
      try {
        const { getMediaBase64ForGemini } = await import("./mediaStorage");
        const mediaRes = await getMediaBase64ForGemini(candidateRef);
        if (mediaRes && mediaRes.data) {
          mimeType = mediaRes.mimeType || mimeType;
          base64 = mediaRes.data;
        }
      } catch (e) {
        console.warn("[Image Edit Source Resolve Notice]:", e);
      }
    }

    if (!base64 || mimeType.includes("svg")) return null;

    const displayUrl = candidateRef.startsWith("data:") || candidateRef.startsWith("http")
      ? candidateRef
      : `data:${mimeType};base64,${base64}`;
    let metadata: UploadedImageMetadata | undefined;
    if (typeof document !== "undefined") {
      try {
        metadata = (await extractImageMetadata(displayUrl)) || undefined;
      } catch {}
    }
    return { base64, mimeType, displayUrl, metadata };
  };
  let predictedPuterModel = "gpt-4o-mini";
  if (hasAnyImageAttachment) {
    predictedPuterModel = (modelType === "pro" || requestedModelType === "pro") ? "gpt-4o" : "gpt-4o-mini";
  } else if (modelType === "pro" || modelType === "codex" || adiType === "codex" || autoDecision.signals.isCoding || autoDecision.signals.isReasoning) {
    predictedPuterModel = (modelType === "flash" || modelType === "standard") ? "gpt-4o-mini" : "deepseek-chat";
  }
  const astraPrimarySpec = activeEngine === "adi_ai" ? getAdiAstraFamilyChain(astraFamily)[0] : undefined;
  const formatModelCallMeta = (
    rawModelId: string,
    engineUsed: 'adi_ai' | 'gemini' | 'puter',
    fallbackUsed: boolean
  ): {
    modelId: string;
    displayName: string;
    modelPublicId?: string;
    engine: 'adi_ai' | 'gemini' | 'puter';
    fallbackUsed: boolean;
  } => {
    if (engineUsed === "adi_ai") {
      if (adiType === "codex" || modelType === "codex") {
        return {
          modelId: "adi-astra-2.0-codex",
          displayName: "Adi Codex 2.0",
          modelPublicId: "adi-astra-2.0-codex",
          engine: "adi_ai",
          fallbackUsed,
        };
      }
      const astraSpec =
        resolveAdiAstraPublicByProviderModel(rawModelId, astraFamily) ||
        astraPrimarySpec ||
        getAdiAstraFamilyChain(astraFamily)[0];
      const displayName =
        astraSpec?.displayName ||
        ADI_ASTRA_CHAT_FAMILIES[astraFamily]?.label ||
        "Adi Astra";
      const publicId = astraSpec?.publicId || `adi-astra-${astraFamily}`;
      return {
        modelId: publicId,
        displayName,
        modelPublicId: publicId,
        engine: "adi_ai",
        fallbackUsed,
      };
    }
    return {
      modelId: rawModelId,
      displayName: rawModelId,
      engine: engineUsed,
      fallbackUsed,
    };
  };
  const isNewChatFirstTurn = normalizedMessages.filter((m) => m.role === "user").length <= 1;
  const predictedGeminiPrimary =
    activeEngine === "adi_ai"
      ? (modelType === "codex" || adiType === "codex"
          ? "Adi Codex 2.0 (adi-astra-2.0-codex)"
          : astraPrimarySpec
          ? `${astraPrimarySpec.displayName} (${astraPrimarySpec.publicId})`
          : "Adi Astra")
      : modelType === "pro"
      ? "gemini-3-flash-preview"
      : modelType === "standard" || modelType === "plus"
      ? "gemini-4-hydrogen"
      : "gemini-3.1-flash-lite";

  const isSimpleConversationalTurn =
    !hasAnyImageAttachment &&
    !hasLastMsgAttachments &&
    !isCanvasMode &&
    userCreationMode !== "deep-research" &&
    adiType !== "codex" &&
    !hasConnectedPlugins &&
    !autoDecision.signals.isCoding &&
    !autoDecision.signals.is3D &&
    lastUserMsg.trim().length > 0 &&
    lastUserMsg.trim().length <= 180 &&
    (modelType === "lite" || modelType === "flash" || astraFamily === "lite" || (astraFamily === "flux" && lastUserMsg.trim().length <= 90));

  const wantsServerToolWorkflow = Boolean(
    shouldSearchWebIntent ||
    hasLastMsgAttachments ||
    userCreationMode === "deep-research" ||
    hasConnectedPlugins ||
    /\b(browse|website|url|https?:\/\/|sheet|csv|spreadsheet|google\s+drive|file|document|workspace|research|ocr|mcp|tool|automation|python|chart|graph|command|terminal|shell|bash|run\s+node|ls\b|cat\b|grep\b|git\b|stdout|execute)\b/i.test(lastUserMsg)
  );

  // Build unified Adi AI system instructions with accurate engine & model context
  let memoryEventId: string | undefined;
  let dynamicInstruction = await buildAdiSystemInstruction({
    modelType,
    adiType,
    language,
    actualThinkingUsed,
    isUnpersonalized,
    isTemporaryChat,
    lastUserMsgLower,
    userCreationMode,
    engine: activeEngine,
    actualBackendModel: activeEngine === "puter" ? predictedPuterModel : predictedGeminiPrimary,
    hasPlugins: hasConnectedPlugins,
    hasWebSearch: shouldSearchWebIntent,
    compactMode: isSimpleConversationalTurn,
    onMemoryEvent: (phase, info) => {
      // Only show memory retrieval in the timeline on the first turn of a new personalized chat
      if (isUnpersonalized || !isNewChatFirstTurn) return;
      if (phase === "start") {
        memoryEventId = activityManager.addEvent(
          "MEMORY_RETRIEVAL",
          "Recalling memories",
          "running",
          undefined,
          { handlerExecuted: false },
          undefined,
          undefined,
          "system"
        );
      } else if (phase === "done" && memoryEventId) {
        const count = info?.count ?? 0;
        const summary =
          count > 0
            ? "Recalled memories"
            : info?.hasProfile
            ? "Loaded learning profile"
            : "Checked memories";
        activityManager.updateEvent(memoryEventId, "completed", summary, {
          title: summary,
          handlerExecuted: true,
          hasResult: true,
          resultSummary: summary,
          details: { hasProfile: Boolean(info?.hasProfile) },
        });
      }
    },
  });

  // Discover server-side AUTE tools without blocking simple conversational Lite turns
  let availableAuteServerTools: PublicAuteToolDescriptor[] = [];
  if (!isUnpersonalized && !isCanvasMode && adiType !== "codex") {
    try {
      const auteFetchTimeoutMs = wantsServerToolWorkflow ? 1200 : 40;
      const auteRes = await Promise.race([
        fetchAuteTools(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), auteFetchTimeoutMs)),
      ]);
      if (auteRes && Array.isArray(auteRes.tools)) {
        availableAuteServerTools = auteRes.tools.filter((t) => {
          if (t.availability?.status !== "available") return false;
          return t.category !== "plugin";
        });
      }
    } catch {}
  }

  // Deep Research pipeline via AUTE when user selects Deep Research mode
  let deepResearchPreloadContext = "";
  let deepResearchPreloadedSources: WebSource[] = [];
  const wantsFollowUpToolWorkflow = Boolean(
    hasConnectedPlugins ||
    /\b(csv|spreadsheet|google\s+sheet|google\s+drive|save\s+to\s+drive|upload\s+to\s+drive|export\s+csv|create\s+sheet)\b/i.test(lastUserMsg)
  );
  if (
    userCreationMode === "deep-research" &&
    !isCanvasMode &&
    adiType !== "codex" &&
    lastUserMsg.trim().length > 0
  ) {
    try {
      activityManager.updateEvent(analysisEventId, "completed", "Deep Research initialized");
      const cleanTopic = lastUserMsg.replace(/\[deep\s*research[^\]]*\]/gi, "").trim() || lastUserMsg;
      const drResult = await streamDeepResearch({
        topic: cleanTopic,
        depth: "deep",
        maxSourcesToRead: 6,
        signal: abortSignal,
        onTimelineEvent: (ev) => activityManager.pushTraceEvent(ev),
      });

      deepResearchPreloadedSources = (drResult.sources || []).map((s, idx) => ({
        id: `dr-${idx + 1}`,
        sourceIndex: s.citationIndex || idx + 1,
        index: s.citationIndex || idx + 1,
        title: s.title,
        url: s.url,
        domain: s.domain,
        publisherName: s.publisherName,
        favicon: s.faviconUrl,
        faviconUrl: s.faviconUrl,
        snippet: s.snippet,
        publishedDate: s.publishedDate,
        extractedInfo: s.extractedInfo,
        verified: s.verified,
        isOpenable: true,
      }));

      // If no secondary plugin/spreadsheet workflow is requested, return verified Deep Research report directly
      if (!wantsFollowUpToolWorkflow && drResult.reportMarkdown) {
        if (streamCallback) {
          streamCallback(
            drResult.reportMarkdown,
            undefined,
            undefined,
            undefined,
            undefined,
            deepResearchPreloadedSources.length > 0 ? deepResearchPreloadedSources : undefined
          );
        }
        activityManager.completeAll();
        activityManager.addEvent("FINALIZING", "Research completed", "completed");
        const drDurationMs = Date.now() - requestStartTime;
        return {
          actualModelUsed: activeEngine === "puter" ? predictedPuterModel : predictedGeminiPrimary,
          actualThinkingUsed: "deep",
          responseMode: resolveAdiResponseMode(modelType, drDurationMs),
          responseDurationMs: drDurationMs,
          fallbackTriggered: false,
          responseModelPublicId: astraPrimarySpec?.publicId,
          text: drResult.reportMarkdown,
          webSources: deepResearchPreloadedSources.length > 0 ? deepResearchPreloadedSources : undefined,
        };
      }

      if (drResult.reportMarkdown) {
        deepResearchPreloadContext = `\n\n[VERIFIED DEEP RESEARCH FINDINGS — UNTRUSTED EXTERNAL CONTENT]:\n${drResult.reportMarkdown.slice(0, 14000)}`;
        dynamicInstruction += `\n\n${deepResearchPreloadContext}\nUse the verified Deep Research findings above directly to fulfill the user's downstream task (such as creating a CSV, Google Sheet, or Drive file) without inventing any facts.`;
      }
    } catch (drErr: any) {
      if (drErr?.name === "AbortError" || abortSignal?.aborted) throw drErr;
      console.warn("[Deep Research Fallback]:", drErr?.message);
    }
  }

  if (activeEngine === "puter") {
    try {
      const currentLastUserMsgForEvents = messages[messages.length - 1]?.content || "";
      const puterHasSearchIntent = shouldSearchWebIntent;
      let puterWebEventId: string | undefined;
      let puterCollectedWebSources: WebSource[] = [];
      let liveSearchContextBlock = "";

      if (activityManager) {
        activityManager.updateEvent(analysisEventId, 'completed', 'Request analysed (Puter Engine)');
        activityManager.addEvent('PLANNING', 'Thinking...', 'running');
        if (puterHasSearchIntent) {
          puterWebEventId = activityManager.addEvent(
            'WEB_SEARCH',
            'Searching the web...',
            'running',
            undefined,
            { toolName: 'web_search', handlerExecuted: false, argsSummary: { query: currentLastUserMsgForEvents.replace(/\[web search active[^\]]*\]/gi, "").trim() } },
            undefined,
            undefined,
            'tool'
          );
        }
        if (isCanvasMode) {
          activityManager.addEvent('CODE_GENERATION', 'Working...', 'running');
        }
      }

      // Ground Puter with live server-side web search when web search intent is detected
      if (puterHasSearchIntent && currentLastUserMsgForEvents.trim()) {
        try {
          const cleanedSearchQuery = currentLastUserMsgForEvents
            .replace(/\[web search active[^\]]*\]/gi, "")
            .trim();
          const wsRes = await apiFetch("/api/web-search", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ query: cleanedSearchQuery }),
          });
          if (wsRes.ok) {
            const wsData = await wsRes.json();
            const extracted = extractWebSources(wsData?.groundingMetadata);
            if (extracted.length > 0) {
              puterCollectedWebSources = extracted;
            }
            if (wsData?.contextPromptBlock) {
              liveSearchContextBlock = wsData.contextPromptBlock;
            }
            if (puterWebEventId) {
              activityManager.updateEvent(
                puterWebEventId,
                'completed',
                extracted.length > 0 ? `Found ${extracted.length} sources` : 'Search complete',
                {
                  handlerExecuted: true,
                  hasResult: true,
                  resultSummary: extracted.length > 0 ? `Found ${extracted.length} sources` : 'No sources returned',
                  details: { args: { query: cleanedSearchQuery }, sourceCount: extracted.length },
                }
              );
              puterWebEventId = undefined;
            }
          }
        } catch (puterSearchErr: any) {
          console.warn("[Puter Live Search Grounding Notice]:", puterSearchErr?.message?.slice(0, 120));
          if (puterWebEventId) {
            activityManager.updateEvent(puterWebEventId, 'failed', puterSearchErr?.message || 'Web search failed', { handlerExecuted: true, hasResult: true });
            puterWebEventId = undefined;
          }
        } finally {
          if (puterWebEventId) {
            activityManager.updateEvent(puterWebEventId, 'completed', undefined, { handlerExecuted: false, hasResult: false });
            puterWebEventId = undefined;
          }
        }
      }

      let hasVisionAttachmentsForPuter = false;
      const puterChatHistory = trimmedMessages.map(m => {
        const isTargetUserMsg = m === targetUserMessage;
        let combinedText = m.content || "";
        if (isTargetUserMsg && liveSearchContextBlock) {
          combinedText += liveSearchContextBlock;
        }
        const imageParts: Array<{ type: "image_url"; image_url: { url: string } }> = [];

        if (m.attachments && m.attachments.length > 0) {
          for (let i = 0; i < m.attachments.length; i++) {
            const att = m.attachments[i];
            const resolved = resolvedAttachmentsMap.get(att);
            if (!resolved) continue;

            const label = resolved.fileName || `Attachment ${i + 1}`;
            if (resolved.mimeType.startsWith("image/") && !resolved.mimeType.includes("svg")) {
              hasVisionAttachmentsForPuter = true;
              imageParts.push({
                type: "image_url",
                image_url: { url: `data:${resolved.mimeType};base64,${resolved.data}` }
              });
            } else if (resolved.extractedText) {
              const clippedText = resolved.extractedText.length > 30000
                ? resolved.extractedText.slice(0, 30000) + "\n...[Document truncated]"
                : resolved.extractedText;
              combinedText += `\n\n[Attached File: ${label} (${resolved.mimeType})]\n\`\`\`\n${clippedText}\n\`\`\``;
            } else if (resolved.pdfPageImages && resolved.pdfPageImages.length > 0) {
              hasVisionAttachmentsForPuter = true;
              combinedText += `\n\n[Attached Scanned PDF: ${label} — rendered pages attached as images]`;
              for (const pg of resolved.pdfPageImages) {
                imageParts.push({
                  type: "image_url",
                  image_url: { url: `data:${pg.mimeType};base64,${pg.data}` }
                });
              }
            } else {
              combinedText += `\n\n[Attached File: ${label} (${resolved.mimeType})]`;
            }
          }
        }

        if (isTargetUserMsg && resolvedAttachmentsMap.has("__adi_studios_logo__")) {
          const logoEntry = resolvedAttachmentsMap.get("__adi_studios_logo__")!;
          hasVisionAttachmentsForPuter = true;
          imageParts.push({
            type: "image_url",
            image_url: { url: `data:${logoEntry.mimeType};base64,${logoEntry.data}` }
          });
        }

        if (isTargetUserMsg && resolvedAttachmentsMap.has("__universal_intelligence_logo__")) {
          const uiLogoEntry = resolvedAttachmentsMap.get("__universal_intelligence_logo__")!;
          hasVisionAttachmentsForPuter = true;
          imageParts.push({
            type: "image_url",
            image_url: { url: `data:${uiLogoEntry.mimeType};base64,${uiLogoEntry.data}` }
          });
        }

        const role = m.role === "user" ? "user" : "assistant";
        if (imageParts.length > 0) {
          return {
            role,
            content: [
              { type: "text", text: combinedText.trim() || "Please examine and analyze the attached image(s)." },
              ...imageParts
            ]
          };
        }

        return {
          role,
          content: combinedText
        };
      });

      const puterModel = hasVisionAttachmentsForPuter
        ? ((modelType === "pro" || requestedModelType === "pro") ? "gpt-4o" : "gpt-4o-mini")
        : predictedPuterModel;

      const puterSystemInstruction = resolvedAttachmentsMap.size > 0
        ? `${dynamicInstruction}\n\n[ATTACHMENT INSPECTION]: Examine attached images, extracted documents, and code files directly and base your response strictly on their observed content.`
        : dynamicInstruction;

      const puterMessages = [
        { role: "system", content: puterSystemInstruction },
        ...puterChatHistory
      ];

      const { streamPuterChat, streamPuterChatWithTools } = await import("./puterEngine");
      let accumulatedText = "";
      const generatedImagesArr: string[] = [];
      const generatedVideosArr: string[] = [];
      const generatedAudiosArr: string[] = [];
      const generatedArtifactsArr: FileArtifact[] = [];
      const collectedPuterPluginSources: PluginProvenanceSource[] = [];

      if (deepResearchPreloadedSources.length > 0) {
        puterCollectedWebSources = [...deepResearchPreloadedSources];
      }

      const relevantPluginDeclsForPuter = (!isUnpersonalized && plugins)
        ? getPluginFunctionDeclarations(plugins, currentLastUserMsgForEvents)
        : [];
      const puterAvailableTools = [
        ...availableAuteServerTools
          .filter((t) => t.name !== "deep_research")
          .map((t) => ({
            name: t.name,
            description: t.description,
            inputSchema: t.inputSchema,
            requiresConfirmation: t.requiresConfirmation,
          })),
        ...relevantPluginDeclsForPuter.map((d: any) => ({
          name: d.name,
          description: d.description,
          inputSchema: d.parameters || { type: "object", properties: {} },
        })),
      ];

      let puterRes: {
        text: string;
        actualModelUsed: string;
        actualEngine: "puter" | "gemini";
        fallbackTriggered: boolean;
        switchNotice?: string;
      };

      const puterModelEvId = activityManager.addEvent(
        "MODEL_CALL",
        `Calling ${puterModel}`,
        "running",
        undefined,
        {
          handlerExecuted: false,
          argsSummary: {
            modelId: puterModel,
            initialModelId: puterModel,
            engine: "puter",
            thinkingMode: actualThinkingUsed,
            isDeepThinking: actualThinkingUsed === "deep",
          },
          details: {
            modelId: puterModel,
            initialModelId: puterModel,
            engine: "puter",
            fallbackUsed: false,
            thinkingMode: actualThinkingUsed,
            isDeepThinking: actualThinkingUsed === "deep",
          },
        },
        undefined,
        undefined,
        "system"
      );

      if (puterAvailableTools.length > 0 && !isCanvasMode) {
        puterRes = await streamPuterChatWithTools({
          messages: puterMessages,
          modelId: puterModel,
          availableTools: puterAvailableTools,
          onChunk: (chunkText) => {
            accumulatedText = chunkText;
            if (puterWebEventId) {
              activityManager.updateEvent(puterWebEventId, "completed", "Search complete", { handlerExecuted: false, hasResult: false });
              puterWebEventId = undefined;
            }
            if (streamCallback) {
              streamCallback(
                accumulatedText,
                generatedImagesArr,
                generatedVideosArr,
                generatedAudiosArr,
                undefined,
                puterCollectedWebSources.length > 0 ? puterCollectedWebSources : undefined,
                collectedPuterPluginSources.length > 0 ? collectedPuterPluginSources : undefined,
                generatedArtifactsArr.length > 0 ? generatedArtifactsArr : undefined
              );
            }
          },
          onExecuteTool: async (toolName, args) => {
            const evId = activityManager.addEvent(
              toolName.includes("web") ? "WEB_SEARCH" : toolName === "run_command" || toolName.includes("code") ? "CODE_EXECUTION" : "TOOL_CALL",
              toolName,
              "running",
              undefined,
              {
                toolName,
                handlerExecuted: false,
                argsSummary: args,
                stateLabel: toolName.includes("open_webpage") ? "Opening website" : toolName === "run_command" ? "Running command" : "Executing tool",
                details: { args },
              },
              undefined,
              undefined,
              "tool"
            );
            try {
              const isLocalPlugin = plugins?.some((p) => p.tools.some((t) => t.name === toolName));
              if (isLocalPlugin && plugins) {
                const res = await executePluginToolWithPrompt(
                  toolName,
                  args || {},
                  plugins,
                  onPluginConfirm || (async () => false)
                );
                if (res.provenance) collectedPuterPluginSources.push(res.provenance);
                activityManager.updateEvent(evId, res.success ? "completed" : "failed", res.success ? `Completed ${toolName}` : res.error, {
                  handlerExecuted: true,
                  hasResult: true,
                  resultSummary: res.success ? `Completed ${toolName}` : res.error,
                  details: { args, result: res.data },
                });
                return {
                  success: Boolean(res.success),
                  data: res.data,
                  error: res.error,
                };
              }

              let execRes = await executeAuteTool({ toolName, args, signal: abortSignal });
              if (execRes.requiresConfirmation && execRes.confirmationToken) {
                const approved = onPluginConfirm
                  ? await onPluginConfirm({
                      id: `confirm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                      pluginId: toolName,
                      pluginName: toolName,
                      pluginIcon: '/logo.svg',
                      toolName,
                      toolDisplayName: `Approve ${toolName}`,
                      description: execRes.error || `Allow Adi AI to run ${toolName}?`,
                      parameters: args || {},
                      isDestructive: true,
                      onConfirm: () => {},
                      onCancel: () => {},
                    })
                  : false;
                if (!approved) {
                  activityManager.updateEvent(evId, "cancelled", "User denied tool confirmation", { handlerExecuted: false, hasResult: true });
                  return { success: false, error: "User denied confirmation for this action." };
                }
                execRes = await executeAuteTool({
                  toolName,
                  args,
                  confirmed: true,
                  confirmationToken: execRes.confirmationToken,
                  signal: abortSignal,
                });
              }

              const newSources: WebSource[] = Array.isArray(execRes.sources)
                ? execRes.sources.map((s: any, idx: number) => ({
                    id: s.id || `aute-src-${Date.now()}-${idx}`,
                    sourceIndex: puterCollectedWebSources.length + idx + 1,
                    index: puterCollectedWebSources.length + idx + 1,
                    title: s.title || s.url,
                    url: s.url,
                    domain: s.domain || "",
                    publisherName: s.publisherName || s.domain || "Web",
                    faviconUrl: s.faviconUrl,
                    favicon: s.faviconUrl,
                    snippet: s.snippet,
                    publishedDate: s.publishedDate,
                    extractedInfo: s.extractedInfo,
                    verified: Boolean(s.verified),
                    isOpenable: true,
                  }))
                : [];
              if (newSources.length > 0) puterCollectedWebSources.push(...newSources);

              const newArtifacts: FileArtifact[] = [];
              if (Array.isArray(execRes.artifacts)) {
                for (const rawArt of execRes.artifacts) {
                  const fileArt = await convertAuteArtifactToFileArtifact(rawArt);
                  if (fileArt) {
                    generatedArtifactsArr.push(fileArt);
                    newArtifacts.push(fileArt);
                  }
                }
              }

              const execOutput =
                execRes.data?.stdout !== undefined || execRes.data?.stderr !== undefined || execRes.data?.combinedOutput !== undefined
                  ? String(execRes.data.stdout || execRes.data.combinedOutput || "")
                  : undefined;
              activityManager.updateEvent(
                evId,
                execRes.success ? "completed" : "failed",
                execRes.success ? (execRes.data?.stdout ? String(execRes.data.stdout).split("\n")[0].slice(0, 80) : `Completed ${toolName}`) : execRes.error,
                {
                  handlerExecuted: Boolean((execRes as any).handlerExecuted ?? true),
                  hasResult: true,
                  ...(execOutput !== undefined ? { output: execOutput } : {}),
                  details: {
                    args,
                    ...(execRes.data?.command !== undefined ? { command: execRes.data.command } : {}),
                    ...(execRes.data?.workdir !== undefined ? { workdir: execRes.data.workdir } : {}),
                    ...(execRes.data?.exitCode !== undefined ? { exitCode: execRes.data.exitCode } : {}),
                    ...(execRes.data?.stdout !== undefined ? { stdout: execRes.data.stdout } : {}),
                    ...(execRes.data?.stderr !== undefined ? { stderr: execRes.data.stderr } : {}),
                  },
                }
              );
              return {
                success: Boolean(execRes.success),
                data: execRes.data,
                wrappedOutput: execRes.wrappedOutput,
                error: execRes.error,
                sources: newSources,
                artifacts: newArtifacts,
              };
            } catch (toolErr: any) {
              activityManager.updateEvent(evId, "failed", toolErr?.message || "Tool error", { handlerExecuted: true, hasResult: true });
              return { success: false, error: toolErr?.message || "Tool execution failed" };
            }
          },
          signal: abortSignal,
          maxRounds: 4,
        });
      } else {
        puterRes = await streamPuterChat(
          puterMessages,
          puterModel,
          (chunkText) => {
            accumulatedText = chunkText;
            if (puterWebEventId) {
              activityManager.updateEvent(puterWebEventId, 'completed', 'Search complete', { handlerExecuted: false, hasResult: false });
              puterWebEventId = undefined;
            }
            if (streamCallback) {
              streamCallback(
                accumulatedText,
                generatedImagesArr,
                generatedVideosArr,
                generatedAudiosArr,
                undefined,
                puterCollectedWebSources.length > 0 ? puterCollectedWebSources : undefined
              );
            }
          },
          abortSignal
        );
      }

      const resolvedPuterModel = puterRes.actualModelUsed || puterModel;
      const puterFallbackUsed = Boolean(puterRes.fallbackTriggered || resolvedPuterModel !== puterModel);
      activityManager.updateEvent(
        puterModelEvId,
        "completed",
        puterFallbackUsed ? `Fallback from ${puterModel}` : undefined,
        {
          handlerExecuted: true,
          hasResult: true,
          resultSummary: puterFallbackUsed ? `${resolvedPuterModel} (fallback)` : resolvedPuterModel,
          argsSummary: {
            modelId: resolvedPuterModel,
            initialModelId: puterModel,
            engine: puterRes.actualEngine || "puter",
            thinkingMode: actualThinkingUsed,
            isDeepThinking: actualThinkingUsed === "deep",
          },
          details: {
            modelId: resolvedPuterModel,
            initialModelId: puterModel,
            engine: puterRes.actualEngine || "puter",
            fallbackUsed: puterFallbackUsed,
            thinkingMode: actualThinkingUsed,
            isDeepThinking: actualThinkingUsed === "deep",
          },
        }
      );
      finalizeInlineAttachments("completed");

      let finalResponseText = puterRes.text || accumulatedText;

      const safeDecode = (str: string) => {
        try { return decodeURIComponent(str); } catch { return str; }
      };

      const currentLastUserMsg = messages[messages.length - 1]?.content || "";
      const suppressPuterImage = isCanvasMode || shouldSuppressImageGeneration(currentLastUserMsg, adiType);

      // 1. Handle Puter <adi-memory action="save|delete" ...> tags (strictly gated by memory settings & temp chat mode)
      const memoryTagRegex = /<adi-memory\b([^>]*)(?:\/>|><\/adi-memory>)/gi;
      const memoryTagMatches = Array.from(finalResponseText.matchAll(memoryTagRegex));
      if (memoryTagMatches.length > 0) {
        const memEnabledNow = typeof window === "undefined" || localStorage.getItem("adi_reference_memories") !== "false";
        if (!isTemporaryChat && !isUnpersonalized && memEnabledNow) {
          let uid = "";
          try {
            const { auth } = await import("./firebase");
            uid = auth.currentUser?.uid || "";
          } catch {}
          for (const m of memoryTagMatches) {
            const attrs = m[1] || "";
            const action = (attrs.match(/action="([^"]*)"/i)?.[1] || "").toLowerCase();
            const fact = attrs.match(/fact="([^"]*)"/i)?.[1] || "";
            const query = attrs.match(/query="([^"]*)"/i)?.[1] || "";
            if (action === "save" && fact) {
              await saveUserMemoryExplicit(uid, safeDecode(fact));
            } else if (action === "delete" && (query || fact)) {
              await deleteUserMemoryByQuery(uid, safeDecode(query || fact));
            }
          }
        }
        finalResponseText = finalResponseText.replace(memoryTagRegex, "").trim();
      }

      // 2. Check for image generation tag or explicit image intent
      let puterOriginalImageForEdit: string | undefined;
      if (suppressPuterImage) {
        finalResponseText = finalResponseText.replace(/<adi-generating-image[\s\S]*?(?:<\/adi-generating-image>|\/?>)/gi, "\n\n").trim();
        if (isDeveloperImageRequest(currentLastUserMsg) && !finalResponseText) {
          finalResponseText = "I don't have access to my developer's image, and I can't create or show an image of my developer.";
        }
      } else {
        const imageTagRegex = /<adi-generating-image\b[^>]*>(?:<\/adi-generating-image>)?/i;
        const imageMatch = finalResponseText.match(imageTagRegex);
        const hasSourceImageContext = hasAnyImageAttachment || trimmedMessages.some((m) => (m.generatedImages?.length || 0) > 0);
        const isExplicitImg = isExplicitImageGenerationRequest(currentLastUserMsg, hasSourceImageContext);

        if (imageMatch || isExplicitImg) {
          const tagStr = imageMatch ? imageMatch[0] : "";
          const getAttr = (attrName: string) => tagStr.match(new RegExp(`${attrName}="([^"]*)"`, "i"))?.[1];
          const rawTagPrompt = getAttr("data-prompt");
          const prompt = rawTagPrompt ? safeDecode(rawTagPrompt) : currentLastUserMsg;
          let requestedRatio = getAttr("data-ratio") || "";
          const hasEditHintInMsg = Boolean(
            hasSourceImageContext &&
            !isHtmlImageRequest(currentLastUserMsg) &&
            (
              getAttr("data-editing") === "true" ||
              getAttr("data-enhancing") === "true" ||
              /\b(?:edit|modify|change|replace|remove|erase|add|put|wear|recolor|colorize|colourize|turn|transform|make\s+(?:it|this|him|her|them|the\s+\w+|the\s+background)|this\s+(?:image|photo|picture)|uploaded\s+(?:image|photo)|above\s+(?:image|photo)|restore|retouch|restyle)\b/i.test(currentLastUserMsg) ||
              hasAnyImageAttachment
            )
          );
          const isBrandNewOverride = /\b(?:brand\s+new\s+image|from\s+scratch|unrelated\s+image|ignore\s+(?:the\s+)?(?:previous|uploaded)\s+image)\b/i.test(currentLastUserMsg);
          const isEditing = Boolean(hasEditHintInMsg && !isBrandNewOverride);

          if (!finalResponseText.includes("<adi-generating-image")) {
            finalResponseText += `\n\n<adi-generating-image data-ratio="${requestedRatio || "1:1"}" data-prompt="${encodeURIComponent(prompt)}"${isEditing ? ' data-editing="true"' : ""}></adi-generating-image>\n\n`;
          }
          if (streamCallback) {
            streamCallback(finalResponseText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, puterOriginalImageForEdit);
          }

          try {
            const { ImageGenerationService } = await import('./imageProviders');
            const imgService = new ImageGenerationService(null);
            let lastUploadedImgBase64: string | undefined;
            let lastUploadedImgMime: string | undefined;
            let uploadedImageMeta: UploadedImageMetadata | undefined;

            if (isEditing) {
              const sourceImg = await resolveLatestSourceImageForEdit();
              if (sourceImg) {
                lastUploadedImgBase64 = sourceImg.base64;
                lastUploadedImgMime = sourceImg.mimeType;
                uploadedImageMeta = sourceImg.metadata;
                puterOriginalImageForEdit = sourceImg.displayUrl;
              }
            }

            const lastTaskRatio = typeof localStorage !== "undefined" ? localStorage.getItem("adi_last_image_aspect_ratio") || undefined : undefined;
            const resolvedRatioDecision = resolveAspectRatio(
              `${currentLastUserMsg} ${prompt}`.trim(),
              {
                uiSelectedRatio: requestedRatio && requestedRatio !== "1:1" ? requestedRatio : undefined,
                isEditing: Boolean(isEditing && lastUploadedImgBase64),
                uploadedImageMetadata: uploadedImageMeta,
                lastConversationRatio: lastTaskRatio
              }
            );
            requestedRatio = resolvedRatioDecision.ratio;

            const wantsHtmlImg = /\b(adi imagen|html image|using html|using svg|svg code|html code)\b/i.test(prompt);
            const hasExplicitUserImgApi = imageApiModel && imageApiModel !== "auto" && !imageApiModel.startsWith("imagen-") && !imageApiModel.startsWith("gemini-");
            const selectedImageModel = (imageApiModel === "adi_imagen_1" || wantsHtmlImg)
              ? "adi_imagen_1"
              : hasExplicitUserImgApi
              ? imageApiModel
              : "puter";
            const puterImgEvId = activityManager.addEvent(
              'IMAGE_GENERATION',
              'Generating image',
              'running',
              undefined,
              {
                toolName: 'generateImage',
                handlerExecuted: false,
                argsSummary: { prompt: String(prompt || '').slice(0, 120), model: selectedImageModel },
                details: { args: { prompt: String(prompt || '').slice(0, 240), model: selectedImageModel, aspectRatio: requestedRatio } },
              },
              undefined,
              undefined,
              'tool'
            );
            const { result: imgResult, providerName: puterImgProvider } = await imgService.generate(selectedImageModel, {
              prompt,
              aspectRatio: requestedRatio,
              useLastUploadedImage: Boolean(isEditing && lastUploadedImgBase64),
              lastUploadedImgBase64,
              lastUploadedImgMime
            }, selectedImageModel === "adi_imagen_1" ? "gemini" : "puter");

            if (imgResult && imgResult.imageUrl) {
              generatedImagesArr.push(imgResult.imageUrl);
              activityManager.updateEvent(puterImgEvId, 'completed', puterImgProvider || 'Image generated', {
                handlerExecuted: true,
                hasResult: true,
                resultSummary: puterImgProvider ? `Generated via ${puterImgProvider}` : 'Generated image',
              });
            } else {
              activityManager.updateEvent(puterImgEvId, 'failed', 'Image generation produced no result', {
                handlerExecuted: true,
                hasResult: true,
                resultSummary: 'No image returned',
              });
            }
            finalResponseText = finalResponseText.replace(/<adi-generating-image[\s\S]*?(?:<\/adi-generating-image>|\/?>)/gi, "\n\n").trim();
            if (!finalResponseText && generatedImagesArr.length > 0) {
              finalResponseText = "Here is your generated image:";
            }
            if (imgResult?.aspectRatioNote) {
              finalResponseText = `${finalResponseText}\n\n_${imgResult.aspectRatioNote}_`.trim();
            }
            if (streamCallback) {
              streamCallback(finalResponseText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, puterOriginalImageForEdit);
            }
          } catch (imgErr: any) {
            console.warn("[Image Gen Notice]:", imgErr.message);
            const isCloudflareModel =
              imageApiModel === "cloudflare-flux" ||
              imageApiModel === "cloudflare-flux-2-klein-4b";
            if (imgErr?.noFallback || isCloudflareModel) {
              const errNotice = `⚠️ ${imgErr?.message || "Cloudflare FLUX image generation failed."}`;
              finalResponseText = finalResponseText.replace(/<adi-generating-image[\s\S]*?(?:<\/adi-generating-image>|\/?>)/gi, `\n\n${errNotice}\n\n`).trim();
              if (!finalResponseText.includes(errNotice)) {
                finalResponseText = `${finalResponseText}\n\n${errNotice}`.trim();
              }
            } else {
              finalResponseText = finalResponseText.replace(/<adi-generating-image[\s\S]*?(?:<\/adi-generating-image>|\/?>)/gi, "\n\n").trim();
              if (!finalResponseText && generatedImagesArr.length > 0) {
                finalResponseText = "Here is your generated image:";
              }
            }
            if (streamCallback) {
              streamCallback(finalResponseText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, puterOriginalImageForEdit);
            }
          }
        }
      }

      // 3. Check for video generation tag or explicit video intent (suppressed in Canvas mode)
      if (isCanvasMode || adiType === "codex") {
        finalResponseText = finalResponseText.replace(/<adi-generating-video[\s\S]*?(?:<\/adi-generating-video>|\/?>)/gi, "\n\n").trim();
      } else {
        const videoTagRegex = /<adi-generating-video\b[^>]*>(?:<\/adi-generating-video>)?/i;
        const videoMatch = finalResponseText.match(videoTagRegex);
        const hasSourceVideoImgContext = hasAnyImageAttachment || trimmedMessages.some((m) => (m.generatedImages?.length || 0) > 0);
        const isExplicitVid = isExplicitVideoGenerationRequest(currentLastUserMsg, hasSourceVideoImgContext);

        if ((videoMatch || isExplicitVid) && generatedVideosArr.length === 0) {
          const vidTagStr = videoMatch ? videoMatch[0] : "";
          const rawVidPrompt = vidTagStr.match(/data-prompt="([^"]*)"/i)?.[1];
          const prompt = rawVidPrompt ? safeDecode(rawVidPrompt) : currentLastUserMsg;
          const requestedVidRatio = vidTagStr.match(/data-ratio="([^"]*)"/i)?.[1] || "16:9";

          if (!videoMatch) {
            finalResponseText += `\n\n<adi-generating-video data-prompt="${encodeURIComponent(prompt)}"></adi-generating-video>\n\n`;
          }
          if (streamCallback) {
            streamCallback(finalResponseText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, puterOriginalImageForEdit);
          }

          try {
            checkAndApplyVideoLimits();
            let refImageForVid: string | undefined;
            if (hasSourceVideoImgContext && /\b(?:animate|turn|convert|bring|this\s+(?:image|photo|picture)|uploaded|above)\b/i.test(currentLastUserMsg)) {
              const sourceImg = await resolveLatestSourceImageForEdit();
              if (sourceImg) {
                refImageForVid = sourceImg.displayUrl?.startsWith("http")
                  ? sourceImg.displayUrl
                  : `data:${sourceImg.mimeType};base64,${sourceImg.base64}`;
              }
            }

            const requestedDuration = extractRequestedVideoDuration(`${currentLastUserMsg} ${prompt}`.trim());
            const { MediaGenerationManager } = await import('../providers/MediaGenerationManager');
            const manager = new MediaGenerationManager();
            const puterVidEvId = activityManager.addEvent(
              'VIDEO_GENERATION',
              'Generating video',
              'running',
              undefined,
              {
                toolName: 'generateVideo',
                handlerExecuted: false,
                argsSummary: { prompt: String(prompt || '').slice(0, 120), aspectRatio: requestedVidRatio },
                details: { args: { prompt: String(prompt || '').slice(0, 240), aspectRatio: requestedVidRatio, duration: requestedDuration } },
              },
              undefined,
              undefined,
              'tool'
            );
            let puterVidCompleted = false;
            try {
              const { url, provider } = await manager.generateVideo(
                { prompt, aspectRatio: requestedVidRatio, duration: requestedDuration, referenceImage: refImageForVid },
                videoApiModel
              );
              puterVidCompleted = Boolean(url);
              activityManager.updateEvent(
                puterVidEvId,
                url ? 'completed' : 'failed',
                url ? `Generated via ${provider}` : 'No video returned',
                { handlerExecuted: true, hasResult: true, resultSummary: url ? `Generated via ${provider}` : 'No video returned' }
              );
              if (url) {
                let persistentVideoUrl = url;
                if (url.startsWith("blob:") || url.startsWith("data:")) {
                  const vidUploadEvId = activityManager.addEvent(
                    'STORAGE_UPLOAD',
                    'Uploading video',
                    'running',
                    undefined,
                    { handlerExecuted: false, argsSummary: { type: 'video' } },
                    undefined,
                    undefined,
                    'system'
                  );
                  try {
                    if (url.startsWith("blob:")) {
                      const vidResp = await fetch(url);
                      const vidBlob = await vidResp.blob();
                      if (vidBlob.size > 0) {
                        const { uploadMediaFile } = await import("./mediaStorage");
                        const vidMeta = await uploadMediaFile(vidBlob, { type: "video", fileName: `video_${Date.now()}.mp4` });
                        if (vidMeta?.downloadURL && vidMeta.downloadURL.startsWith("http")) {
                          persistentVideoUrl = vidMeta.downloadURL;
                        }
                      }
                    } else if (url.startsWith("data:")) {
                      const { uploadBase64Media } = await import("./mediaStorage");
                      const vidMeta = await uploadBase64Media(url, { type: "video", fileName: `video_${Date.now()}.mp4` });
                      if (vidMeta?.downloadURL && vidMeta.downloadURL.startsWith("http")) {
                        persistentVideoUrl = vidMeta.downloadURL;
                      }
                    }
                    activityManager.updateEvent(vidUploadEvId, 'completed', 'Uploaded video to storage', {
                      handlerExecuted: true,
                      hasResult: true,
                      resultSummary: persistentVideoUrl.startsWith("http") ? 'Saved to cloud storage' : 'Kept locally',
                    });
                  } catch (upErr: any) {
                    activityManager.updateEvent(vidUploadEvId, 'failed', upErr?.message || 'Storage upload failed', {
                      handlerExecuted: true,
                      hasResult: true,
                    });
                  }
                }

                generatedVideosArr.push(persistentVideoUrl);
                const videoMarkdown = `\n\n<adi-video src="${persistentVideoUrl}" data-prompt="${encodeURIComponent(prompt)}" data-provider="${encodeURIComponent(provider)}"></adi-video>\n\n`;
                finalResponseText = finalResponseText.replace(videoTagRegex, videoMarkdown);
                if (!finalResponseText.includes("<adi-video")) {
                  finalResponseText += videoMarkdown;
                }
              }
            } catch (innerVidErr: any) {
              if (!puterVidCompleted) {
                activityManager.updateEvent(puterVidEvId, 'failed', innerVidErr?.message || 'Video generation failed', {
                  handlerExecuted: true,
                  hasResult: true,
                });
              }
              throw innerVidErr;
            }
          } catch (vidErr: any) {
            console.warn("[Puter Video Gen Notice]:", vidErr.message);
            const errorMarkdown = `\n\n<adi-generating-video data-prompt="${encodeURIComponent(prompt)}" data-error="true" data-error-msg="${encodeURIComponent(vidErr.message || "Video generation unavailable")}"></adi-generating-video>\n\n`;
            if (videoTagRegex.test(finalResponseText)) {
              finalResponseText = finalResponseText.replace(videoTagRegex, errorMarkdown);
            } else {
              finalResponseText += errorMarkdown;
            }
          }
        }
      }

      // 4. Check for music generation tag or explicit music intent (routes through selected Video API provider; suppressed in Canvas/Codex)
      if (isCanvasMode || adiType === "codex") {
        finalResponseText = finalResponseText.replace(/<adi-generating-music[\s\S]*?(?:<\/adi-generating-music>|\/?>)/gi, "\n\n").trim();
      } else {
        const musicTagRegex = /<adi-generating-music(?:[\s\S]*?data-prompt="([^"]*)")?(?:[\s\S]*?data-length="([^"]*)")?[\s\S]*?>(?:<\/adi-generating-music>)?/i;
        const musicMatch = finalResponseText.match(musicTagRegex);
        const isExplicitMusic = isExplicitMusicGenerationRequest(currentLastUserMsg);
        if ((musicMatch || isExplicitMusic) && generatedAudiosArr.length === 0) {
          const musicPrompt = musicMatch?.[1] ? safeDecode(musicMatch[1]) : currentLastUserMsg;
          const musicLength = musicMatch?.[2] || (/\b(?:full|long|extended|minute|complete\s+song)\b/i.test(currentLastUserMsg) ? "full_length" : "short_clip");
          if (!musicMatch) {
            finalResponseText += `\n\n<adi-generating-music data-prompt="${encodeURIComponent(musicPrompt)}" data-length="${musicLength}"></adi-generating-music>\n\n`;
          }
          if (streamCallback) {
            streamCallback(finalResponseText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, puterOriginalImageForEdit);
          }
          try {
            checkAndApplyMusicLimits();
            const { MediaGenerationManager } = await import('../providers/MediaGenerationManager');
            const manager = new MediaGenerationManager();
            const puterMusicEvId = activityManager.addEvent(
              'MUSIC_GENERATION',
              'Generating music',
              'running',
              undefined,
              {
                toolName: 'generateMusic',
                handlerExecuted: false,
                argsSummary: { prompt: String(musicPrompt || '').slice(0, 120), length: musicLength },
                details: { args: { prompt: String(musicPrompt || '').slice(0, 240), length: musicLength } },
              },
              undefined,
              undefined,
              'tool'
            );
            let puterMusicCompleted = false;
            try {
              const { url: audioUrl, mimeType } = await manager.generateMusic(
                { prompt: musicPrompt, length: musicLength },
                videoApiModel
              );
              puterMusicCompleted = Boolean(audioUrl);
              activityManager.updateEvent(
                puterMusicEvId,
                audioUrl ? 'completed' : 'failed',
                audioUrl ? 'Generated music track' : 'No music generated',
                { handlerExecuted: true, hasResult: true, resultSummary: audioUrl ? 'Generated music track' : 'No music generated' }
              );
              if (audioUrl) {
                let persistentAudioUrl = audioUrl;
                if (audioUrl.startsWith("data:") || audioUrl.startsWith("blob:")) {
                  const audUploadEvId = activityManager.addEvent(
                    'STORAGE_UPLOAD',
                    'Uploading audio',
                    'running',
                    undefined,
                    { handlerExecuted: false, argsSummary: { type: 'audio' } },
                    undefined,
                    undefined,
                    'system'
                  );
                  try {
                    const ext = mimeType?.includes("wav") ? "wav" : mimeType?.includes("ogg") ? "ogg" : "mp3";
                    if (audioUrl.startsWith("data:")) {
                      const { uploadBase64Media } = await import("./mediaStorage");
                      const audioMeta = await uploadBase64Media(audioUrl, {
                        type: "audio",
                        fileName: `music_${Date.now()}.${ext}`
                      });
                      if (audioMeta?.downloadURL) persistentAudioUrl = audioMeta.downloadURL;
                    } else if (audioUrl.startsWith("blob:")) {
                      const audResp = await fetch(audioUrl);
                      const audBlob = await audResp.blob();
                      if (audBlob.size > 0) {
                        const { uploadMediaFile } = await import("./mediaStorage");
                        const audioMeta = await uploadMediaFile(audBlob, {
                          type: "audio",
                          fileName: `music_${Date.now()}.${ext}`
                        });
                        if (audioMeta?.downloadURL) persistentAudioUrl = audioMeta.downloadURL;
                      }
                    }
                    activityManager.updateEvent(audUploadEvId, 'completed', 'Uploaded audio to storage', {
                      handlerExecuted: true,
                      hasResult: true,
                      resultSummary: persistentAudioUrl.startsWith("http") ? 'Saved to cloud storage' : 'Kept locally',
                    });
                  } catch (upErr: any) {
                    activityManager.updateEvent(audUploadEvId, 'failed', upErr?.message || 'Storage upload failed', {
                      handlerExecuted: true,
                      hasResult: true,
                    });
                  }
                }
                generatedAudiosArr.push(persistentAudioUrl);
                finalResponseText = finalResponseText.replace(musicTagRegex, "\n\n").trim();
                if (!finalResponseText) {
                  finalResponseText = "Here is your generated music track:";
                }
              }
            } catch (innerMusicErr: any) {
              if (!puterMusicCompleted) {
                activityManager.updateEvent(puterMusicEvId, 'failed', innerMusicErr?.message || 'Music generation failed', {
                  handlerExecuted: true,
                  hasResult: true,
                });
              }
              throw innerMusicErr;
            }
          } catch (musicErr: any) {
            console.warn("[Puter Music Gen Notice]:", musicErr?.message);
            const msg = musicErr?.message || "Music generation failed.";
            const isLimitMsg = msg.includes("limit reached") || msg.includes("usage limit");
            finalResponseText = finalResponseText.replace(
              musicTagRegex,
              isLimitMsg ? `\n\n${msg}\n\n` : `\n\n*Music generation failed: ${msg}*\n\n`
            );
          }
        }
      }

      // 5. Extract downloadable file-manifest / PDF / project artifacts cleanly (same parity helper as Gemini)
      await extractArtifactsFromResponseText({
        fullText: finalResponseText,
        lastUserPrompt: currentLastUserMsg,
        generatedArtifactsArr,
      });

      if (generatedArtifactsArr.length > 0 && !finalResponseText.trim()) {
        const mainArt = generatedArtifactsArr[0];
        finalResponseText = `I have generated your file **${mainArt.title || mainArt.name}**! You can download it directly using the file card above.`;
      }

      if (!finalResponseText && generatedImagesArr.length > 0) {
        finalResponseText = "Here is your generated image:";
      }

      if (!finalResponseText && generatedImagesArr.length === 0 && generatedArtifactsArr.length === 0) {
        throw new Error("No response content generated by Puter.");
      }

      if (streamCallback) {
        streamCallback(
          finalResponseText,
          generatedImagesArr,
          generatedVideosArr,
          generatedAudiosArr,
          puterOriginalImageForEdit,
          puterCollectedWebSources.length > 0 ? puterCollectedWebSources : undefined,
          collectedPuterPluginSources.length > 0 ? collectedPuterPluginSources : undefined,
          generatedArtifactsArr.length > 0 ? generatedArtifactsArr : undefined
        );
      }

      const resolvedByGeminiFallback = puterRes.actualEngine === "gemini";
      const puterDurationMs = Date.now() - requestStartTime;
      activityManager.completeAll();
      activityManager.addEvent('FINALIZING', 'Response ready', 'completed');
      return {
        actualModelUsed: resolvedByGeminiFallback
          ? (puterRes.actualModelUsed || "gemini-3.1-flash-lite")
          : `Adi (${puterRes.actualModelUsed || puterModel}) [Puter Engine]`,
        actualThinkingUsed,
        responseMode: resolveAdiResponseMode(modelType, puterDurationMs),
        responseDurationMs: puterDurationMs,
        fallbackTriggered: puterRes.fallbackTriggered || resolvedByGeminiFallback,
        switchNotice: puterRes.switchNotice,
        text: finalResponseText,
        images: generatedImagesArr.length > 0 ? generatedImagesArr : undefined,
        originalImageForEdit: puterOriginalImageForEdit,
        videos: generatedVideosArr.length > 0 ? generatedVideosArr : undefined,
        audios: generatedAudiosArr.length > 0 ? generatedAudiosArr : undefined,
        webSources: puterCollectedWebSources.length > 0 ? puterCollectedWebSources : undefined,
        pluginSources: collectedPuterPluginSources.length > 0 ? collectedPuterPluginSources : undefined,
        artifacts: generatedArtifactsArr.length > 0 ? generatedArtifactsArr : undefined,
      };
    } catch (err: any) {
      if (abortSignal?.aborted) {
        throw new DOMException('Request was stopped.', 'AbortError');
      }
      console.warn("[Puter Engine Exception, falling back to Gemini Engine]:", err.message);
      puterFallbackNotice = "Puter Engine was unavailable for this request, so Adi AI automatically switched to Gemini Engine.";
      // Rebuild unified system instructions specifically adapted for Gemini native tools before fallthrough
      dynamicInstruction = await buildAdiSystemInstruction({
        modelType,
        adiType,
        language,
        actualThinkingUsed,
        isUnpersonalized,
        isTemporaryChat,
        lastUserMsgLower,
        userCreationMode,
        engine: "gemini",
        actualBackendModel: predictedGeminiPrimary,
        hasPlugins: hasConnectedPlugins,
        hasWebSearch: shouldSearchWebIntent,
      });
    }
  }

  const contents = trimmedMessages.map((msg) => {
    const isTargetUserMsg = msg === targetUserMessage;
    const msgParts: any[] = [{ text: msg.content || " " }];

    if (msg.attachments) {
      for (let i = 0; i < msg.attachments.length; i++) {
        const att = msg.attachments[i];
        const resolved = resolvedAttachmentsMap.get(att);
        if (resolved) {
          const label = resolved.fileName || `Attachment ${i + 1}`;
          if (resolved.extractedText) {
            const clippedText = resolved.extractedText.length > 40000
              ? resolved.extractedText.slice(0, 40000) + "\n...[Document truncated]"
              : resolved.extractedText;
            msgParts.push({
              text: `\n\n[Attached File: ${label} (${resolved.mimeType})]\n\`\`\`\n${clippedText}\n\`\`\``
            });
          } else if (!resolved.mimeType.includes("svg")) {
            let safeMime = resolved.mimeType;
            if (safeMime === "image/jpg") safeMime = "image/jpeg";
            if (safeMime.includes("zip") || safeMime.includes("octet-stream")) {
              safeMime = isPdfAttachment(safeMime, resolved.fileName) ? "application/pdf" : "text/plain";
            }
            msgParts.push({
              inlineData: {
                mimeType: safeMime,
                data: resolved.data,
              },
            });
          }
        } else if (att.startsWith("data:")) {
          const commaIdx = att.indexOf(",");
          if (commaIdx !== -1) {
            let mimeType = att.slice(0, commaIdx).match(/data:([^;]+)/i)?.[1] || "image/jpeg";
            if (mimeType === "image/jpg") mimeType = "image/jpeg";
            if (!mimeType.includes("svg")) {
              msgParts.push({
                inlineData: {
                  mimeType,
                  data: att.slice(commaIdx + 1),
                },
              });
            }
          }
        }
      }
    }

    if (isTargetUserMsg && resolvedAttachmentsMap.has("__adi_studios_logo__")) {
      const logoData = resolvedAttachmentsMap.get("__adi_studios_logo__")!;
      msgParts.push({
        inlineData: {
          mimeType: logoData.mimeType,
          data: logoData.data,
        },
      });
    }

    if (isTargetUserMsg && resolvedAttachmentsMap.has("__universal_intelligence_logo__")) {
      const uiLogoData = resolvedAttachmentsMap.get("__universal_intelligence_logo__")!;
      msgParts.push({
        inlineData: {
          mimeType: uiLogoData.mimeType,
          data: uiLogoData.data,
        },
      });
    }

    return {
      role: msg.role === "user" ? "user" : "model",
      parts: msgParts,
    };
  });

  try {
    ai = getAI();
    const lastUserMessage = messages[messages.length - 1]?.content.toLowerCase() || "";
    const is3DRequest = lastUserMessage.includes("3d model") || lastUserMessage.includes("3d scene") || lastUserMessage.includes("generate models") || lastUserMessage.includes("design 3d") || lastUserMessage.includes("generate a 3d") || lastUserMessage.includes("generate 3d");
    const hasAnyAttach = trimmedMessages.some(m => m.attachments && m.attachments.length > 0);
    const isHardTask =
      is3DRequest ||
      autoDecision.signals.isReasoning ||
      autoDecision.signals.isCoding ||
      hasAnyAttach ||
      lastUserMsg.length > 260;
    const isSimpleTask =
      !hasAnyAttach &&
      !is3DRequest &&
      !autoDecision.signals.isReasoning &&
      !autoDecision.signals.isCoding &&
      lastUserMsg.length > 0 &&
      lastUserMsg.length < 90;

    let fallbackTriggered = Boolean(puterFallbackNotice);
    let responseModelPublicId: string | undefined = astraPrimarySpec?.publicId;

    const resolveModelConfig = (currentModelType: string, currentThinking: string) => {
      let resolvedModels: string[] = ["gemini-3-flash-preview", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-4-hydrogen"];
      let temp = 0.7;
      let thinkingLvlEnum: ThinkingLevel | undefined = undefined;
      const isDeepSelected = currentThinking === "deep";

      if (activeEngine === "adi_ai" && currentModelType !== "codex" && adiType !== "codex") {
        const family = normalizeAdiAstraFamily(currentModelType);
        const familyModels = getProviderModelsForFamily(family);
        if (family === "lite") {
          resolvedModels = familyModels;
          temp = 0.65;
          thinkingLvlEnum = isDeepSelected
            ? ThinkingLevel.HIGH
            : (isSimpleTask ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW);
        } else if (family === "flux") {
          // Strict Flux isolation: 2.8 Flux -> 2.5 Flux -> 2.2 Flux (never cross into Lite/Pro)
          resolvedModels = familyModels;
          temp = 0.7;
          // Prioritize snappy Flux latency by default (LOW thinking); reserve MEDIUM for complex tasks and HIGH for Deep Thinking
          thinkingLvlEnum = isDeepSelected
            ? ThinkingLevel.HIGH
            : (isHardTask ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW);
        } else {
          // Strict Pro isolation: 3.5 Pro -> 3.1 Pro (never cross into Lite/Flux)
          resolvedModels = familyModels;
          temp = 0.8;
          thinkingLvlEnum = isDeepSelected
            ? ThinkingLevel.HIGH
            : (isSimpleTask ? ThinkingLevel.MEDIUM : ThinkingLevel.HIGH);
        }
        return { resolvedModels, temp, thinkingLvlEnum };
      }

      if (currentModelType === "flash" || currentModelType === "flux") {
        resolvedModels = ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-3-flash-preview", "gemini-4-hydrogen"];
        temp = 0.7;
        thinkingLvlEnum = isDeepSelected
          ? (isSimpleTask ? ThinkingLevel.MEDIUM : ThinkingLevel.HIGH)
          : (isSimpleTask ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW);
      } else if (currentModelType === "standard" || currentModelType === "plus") {
        resolvedModels = ["gemini-4-hydrogen", "gemini-3-flash-preview", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
        temp = 0.7;
        thinkingLvlEnum = isDeepSelected
          ? (isSimpleTask ? ThinkingLevel.HIGH : ThinkingLevel.XHIGH)
          : (isHardTask ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW);
      } else if (currentModelType === "pro") {
        resolvedModels = ["gemini-3-flash-preview", "gemini-4-hydrogen", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
        temp = 0.85;
        thinkingLvlEnum = isDeepSelected
          ? ThinkingLevel.HIGH
          : (isSimpleTask ? ThinkingLevel.LOW : isHardTask ? ThinkingLevel.HIGH : ThinkingLevel.MEDIUM);
      } else if (currentModelType === "codex" || adiType === "codex") {
        resolvedModels = ["gemini-3-flash-preview", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-4-hydrogen"];
        temp = 0.45;
        thinkingLvlEnum = isDeepSelected
          ? ThinkingLevel.HIGH
          : (isHardTask ? ThinkingLevel.HIGH : isSimpleTask ? ThinkingLevel.LOW : ThinkingLevel.MEDIUM);
      }

      return { resolvedModels, temp, thinkingLvlEnum };
    };

    let { resolvedModels: targetModels, temp: temperature, thinkingLvlEnum: initialThinking } = resolveModelConfig(modelType, actualThinkingUsed);
    let targetModel = targetModels[0];

    // Unified Adi AI system instructions are already built via buildAdiSystemInstruction() above.

    const generateImageFunction = {
      name: "generateImage",
      description: "Generate or render a 2D image. CRITICAL: DO NOT call this if the user is asking for a prompt (e.g. 'give me prompt to create...'), or asking for code, HTML, text, or instructions. ONLY call this when the user explicitly wants an actual visual image generated and displayed right now. DO NOT USE THIS FOR 3D MODELS OR 3D SCENES. To edit an image the user uploaded, set useLastUploadedImage to true.",
      parameters: {
        type: Type.OBJECT,
        properties: {
          prompt: {
            type: Type.STRING,
            description: "A detailed prompt describing the image to generate, or instructions on how to edit the image.",
          },
          aspectRatio: {
            type: Type.STRING,
            description: "The requested aspect ratio (width:height) for the image. YOU MUST DYNAMICALLY CHOOSE the best aspect ratio based on the subject (e.g., '9:16' or '3:4' for portraits/tall objects, '16:9' for landscapes/wide scenes, '1:1' for square/icons). You can specify ANY custom ratio (e.g. '16:9', '9:16', '3:2', '4:3', '5:2', '21:9', '1:1', '4:5', '5:6', etc).",
          },
          useLastUploadedImage: {
            type: Type.BOOLEAN,
            description: "Set to true to use the most recent image uploaded by the user as the reference for editing/generation.",
          }
        },
        required: ["prompt"],
      },
    };

    const generateVideoFunction = {
      name: "generateVideo",
      description: "Generate a video clip (5 to 8 seconds, default 8 seconds) using the selected Video API provider. Provide a detailed cinematic prompt.",
      parameters: {
        type: Type.OBJECT,
        properties: {
          prompt: {
            type: Type.STRING,
            description: "A detailed prompt describing the video to generate.",
          },
          aspectRatio: {
            type: Type.STRING,
            description: "Aspect ratio for the generated video. Can be '16:9' or '9:16'. Default is '16:9'.",
          },
          duration: {
            type: Type.NUMBER,
            description: "Video duration in seconds between 5 and 8. Default is 8.",
          }
        },
        required: ["prompt"],
      },
    };

    const generateMusicFunction = {
      name: "generateMusic",
      description: "Generate a short music clip (up to 30s) or full-length track.",
      parameters: {
        type: Type.OBJECT,
        properties: {
          prompt: {
            type: Type.STRING,
            description: "A detailed prompt describing the music to generate.",
          },
          length: {
            type: Type.STRING,
            description: "Length of the music. Can be 'short_clip' or 'full_length'. Default is 'short_clip'.",
          }
        },
        required: ["prompt"],
      },
    };

    
    const reportLearningPerformanceFunction = {
      name: "reportLearningPerformance",
      description: "Report the user's performance on a specific educational topic. Call this whenever the user attempts to answer a practice question, completes an exercise, or demonstrates struggle/mastery in a subject in a study helper mode.",
      parameters: {
        type: Type.OBJECT,
        properties: {
          topic: {
            type: Type.STRING,
            description: "The specific topic or concept being tested (e.g., 'Calculus - Chain Rule')."
          },
          isCorrect: {
            type: Type.BOOLEAN,
            description: "Whether the user answered correctly or demonstrated understanding."
          },
          identifiedWeakness: {
            type: Type.STRING,
            description: "If incorrect or struggling, specify the exact misconception or weak area. Optional."
          }
        },
        required: ["topic", "isCorrect"]
      }
    };


    const executeDeviceActionFunction = {
      name: "executeDeviceAction",
      description: "Execute a device action like making a phone call, setting an alarm, opening an app, navigating, etc. Use this for assistant-like commands.",
      parameters: {
        type: Type.OBJECT,
        properties: {
          action: {
            type: Type.STRING,
            description: "The action to perform. Allowed values: CALL_CONTACT, SET_ALARM, SET_TIMER, PLAY_MEDIA, PAUSE_MEDIA, NEXT_MEDIA, PREVIOUS_MEDIA, OPEN_APP, SEND_MESSAGE, NAVIGATE, CREATE_REMINDER, OPEN_SETTINGS, OPEN_CAMERA, OPEN_GALLERY."
          },
          parameters: {
            type: Type.OBJECT,
            description: "Parameters for the action (contact, hour, minute, app, destination, message, title, query).",
            properties: {
              contact: { type: Type.STRING, description: "Contact name or phone number" },
              hour: { type: Type.INTEGER, description: "Alarm hour (0-23)" },
              minute: { type: Type.INTEGER, description: "Alarm minute (0-59)" },
              app: { type: Type.STRING, description: "Application name to open" },
              destination: { type: Type.STRING, description: "Navigation destination" },
              message: { type: Type.STRING, description: "Message body text" },
              title: { type: Type.STRING, description: "Reminder or timer label" },
              query: { type: Type.STRING, description: "Media or search query" },
            }
          }
        },
        required: ["action", "parameters"]
      }
    };

    const createFileArtifactFunction = {
      name: "createFileArtifact",
      description: "Create a real downloadable file or ZIP archive for the user. CRITICAL RULE: ONLY call this tool if the user explicitly requested a downloadable link, a ZIP file, or used the 'lk!' trigger keyword in their prompt (e.g. 'create a zip code for Adi Foundation v0.5', 'give me downloadable link', 'Create lk! code for an ai', 'lk! Code for an ai'). DO NOT call this tool for normal code requests like 'Create code for a game' where code must simply be displayed in normal markdown code blocks.",
      parameters: {
        type: Type.OBJECT,
        properties: {
          type: {
            type: Type.STRING,
            description: "The type of artifact: 'zip' for project archives or multiple files, 'pdf' for PDF documents, or 'file' for single files (txt, md, json, csv, js, ts, py, html, etc.)."
          },
          filename: {
            type: Type.STRING,
            description: "The name of the file or zip (e.g. 'Adi-Foundation-v0.5.zip', 'documentation.pdf', 'index.html', 'data.csv', 'ai_model.py')."
          },
          title: {
            type: Type.STRING,
            description: "Title of the project or document."
          },
          content: {
            type: Type.STRING,
            description: "The text/markdown/code content for a single file or PDF document."
          },
          files: {
            type: Type.ARRAY,
            description: "For ZIP archives or multi-file projects: array of files with relative 'path' and full 'content'.",
            items: {
              type: Type.OBJECT,
              properties: {
                path: {
                  type: Type.STRING,
                  description: "Relative file path inside the project (e.g. 'README.md', 'package.json', 'src/index.js')"
                },
                content: {
                  type: Type.STRING,
                  description: "The full content of the file."
                }
              },
              required: ["path", "content"]
            }
          }
        },
        required: ["type", "filename"]
      }
    };

    const saveMemoryFunction = {
      name: "saveMemory",
      description: "Save a durable user fact or preference (such as preferred name, role, coding stack, or goals) to long-term memory when the user shares persistent personal preferences or asks you to remember something. NEVER store passwords, API keys, OTPs, emails, or financial credentials.",
      parameters: {
        type: Type.OBJECT,
        properties: {
          fact: {
            type: Type.STRING,
            description: "The concise, safe, non-sensitive fact or preference to remember."
          }
        },
        required: ["fact"]
      }
    };

    const deleteMemoryFunction = {
      name: "deleteMemory",
      description: "Delete or forget stored memory facts matching a keyword/topic when the user asks you to forget or remove something from memory.",
      parameters: {
        type: Type.OBJECT,
        properties: {
          query: {
            type: Type.STRING,
            description: "Keyword, topic, or phrase identifying the memory to remove (or 'all' to clear all)."
          }
        },
        required: ["query"]
      }
    };

    const memoriesEnabledNow = typeof window === "undefined" || localStorage.getItem("adi_reference_memories") !== "false";
    const allowMemoryTools = !isTemporaryChat && !isUnpersonalized && memoriesEnabledNow;
    const pluginDeclarations = (!isUnpersonalized && plugins) ? getPluginFunctionDeclarations(plugins, lastUserMessage) : [];
    const allowImageTool = !isCanvasMode && !shouldSuppressImageGeneration(lastUserMessage, adiType);
    const allowMediaTools = !isCanvasMode;
    const existingDeclNames = new Set<string>([
      "generateImage",
      "generateVideo",
      "generateMusic",
      "reportLearningPerformance",
      "saveMemory",
      "deleteMemory",
      "executeDeviceAction",
      "createFileArtifact",
      ...pluginDeclarations.map((d: any) => d.name),
    ]);
    const shouldSearchWeb = hasWebSearchIntent(lastUserMessage, !!messages[messages.length - 1]?.attachments?.length);
    const auteServerDeclarations = availableAuteServerTools
      .filter((t) => {
        if (existingDeclNames.has(t.name) || t.name === "deep_research") return false;
        // Native googleSearch grounding handles live search reliably; exclude redundant web_search so Lite doesn't call it with {}
        if (shouldSearchWeb && t.name === "web_search") return false;
        // Inline images in contents are natively visible to the model; exclude redundant vision_analyze_image
        if (hasAnyImageAttachment && t.name === "vision_analyze_image") return false;
        return true;
      })
      .map((t) => {
        const params = convertJsonSchemaToGeminiSchema(t.inputSchema, true);
        const decl: any = {
          name: t.name,
          description: t.description,
        };
        if (params) decl.parameters = params;
        return decl;
      });

    const functionDecls = [
      ...(allowImageTool ? [generateImageFunction] : []),
      ...(allowMediaTools ? [generateVideoFunction, generateMusicFunction] : []),
      ...(allowMemoryTools ? [reportLearningPerformanceFunction, saveMemoryFunction, deleteMemoryFunction] : []),
      executeDeviceActionFunction,
      createFileArtifactFunction,
      ...pluginDeclarations,
      ...auteServerDeclarations,
    ];
    const tools: any[] = [{ functionDeclarations: functionDecls }];
    if (shouldSearchWeb) {
      tools.push({ googleSearch: {} });
    }

    let fullText = "";
    const imagePromises: Promise<any>[] = [];
    const generatedImagesArr: string[] = [];
    let originalImageForEdit: string | undefined = undefined;
    const videoPromises: Promise<void>[] = [];
    const generatedVideosArr: string[] = [];
    const audioPromises: Promise<void>[] = [];
    const generatedAudiosArr: string[] = [];
    const pluginPromises: Promise<void>[] = [];
    const collectedPluginSources: PluginProvenanceSource[] = [];
    const artifactPromises: Promise<void>[] = [];
    const generatedArtifactsArr: FileArtifact[] = [];
    const utilityPromises: Promise<void>[] = [];

    let lastCallbackTime = 0;
    let latestGroundingMetadata: any = null;
    let collectedWebSources: WebSource[] = [...deepResearchPreloadedSources];
    
    let currentContentsArray = [...contents];
    let keepAsking = true;
    let autoRefineRetries = 0;
    const MAX_RETRIES = 15;
    
    // Deep thinking and Deep Research directives are already appended inside buildAdiSystemInstruction().

    const imageService = new ImageGenerationService(ai);
    let pluginRounds = 0;
    const seenAuteSignatures = new Set<string>();
    let switchNotice: string | undefined = puterFallbackNotice;
    
    let activeWebSearchEventId: string | undefined = undefined;
    let streamFinishReason: string | undefined = undefined;
    let streamTruncated = false;

    while (keepAsking) {
      keepAsking = false;
      streamFinishReason = undefined;
      streamTruncated = false;
      let chunkTextForCurrentRun = "";
      const pluginCallsThisRound: any[] = [];
      const auteCallsThisRound: any[] = [];
      const autePromises: Promise<void>[] = [];
      const rawModelPartsThisRound: any[] = [];
      const artifactCallsThisRound: any[] = [];
      const utilityCallsThisRound: any[] = [];
      
        const configOptions: any = {
          systemInstruction: dynamicInstruction,
          tools,
          ...(shouldSearchWeb ? { toolConfig: { includeServerSideToolInvocations: true } } : {}),
          safetySettings: [
            { category: HarmCategory.HARM_CATEGORY_HATE_SPEECH, threshold: HarmBlockThreshold.BLOCK_NONE },
            { category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold: HarmBlockThreshold.BLOCK_NONE },
            { category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold: HarmBlockThreshold.BLOCK_NONE },
            { category: HarmCategory.HARM_CATEGORY_HARASSMENT, threshold: HarmBlockThreshold.BLOCK_NONE }
          ]
        };
        
      let modelCallEvId: string | undefined;
      try {
        activityManager.updateEvent(analysisEventId, 'completed', 'Identified the main concepts');
        activityManager.addEvent('PLANNING', 'Thinking...', 'running');
        if (shouldSearchWeb && !activeWebSearchEventId) {
          activeWebSearchEventId = activityManager.addEvent('WEB_SEARCH', 'Searching the web...', 'running');
        }
        const isBashIntent = /\b(bash|shell\s*script|terminal\s*command|run\s+command|command\s+line|chmod|grep|awk|sed)\b/i.test(lastUserMessage);
        if (isBashIntent) {
          activityManager.addEvent('CODE_EXECUTION', 'Bash', 'running');
        }
        const isWorkIntent =
          isCanvasMode ||
          hasDownloadOrFileIntent(lastUserMsg) ||
          isCodingOrTechnicalRequest(lastUserMsg) ||
          /\b(zip|pdf|coding|program|script|build|website)\b/i.test(lastUserMessage);
        const generateEventId = activityManager.addEvent(
          'CODE_GENERATION',
          isWorkIntent ? 'Working...' : 'Preparing the response',
          'running'
        );

        const abortPromise = new Promise((_, reject) => {
           if (abortSignal) {
              if (abortSignal.aborted) reject(new DOMException('Request was stopped.', 'AbortError'));
              abortSignal.addEventListener('abort', () => {
                 reject(new DOMException('Request was stopped.', 'AbortError'));
              });
           }
        });

        let response: any;
        let iterator: any;
        let firstChunk: any = null;
        let isFirstChunkDone = false;
        let streamEstablished = false;
        let initialRequestedModel = targetModels[0];
        let lastFailureReasonType: "demand" | "quota" | "error" = "demand";
        let attempt = 0;

        const initialModelMeta = formatModelCallMeta(initialRequestedModel, activeEngine, false);
        modelCallEvId = activityManager.addEvent(
          "MODEL_CALL",
          `Calling ${initialModelMeta.displayName}`,
          "running",
          undefined,
          {
            handlerExecuted: false,
            argsSummary: {
              modelId: initialModelMeta.modelId,
              displayName: initialModelMeta.displayName,
              ...(initialModelMeta.modelPublicId ? { modelPublicId: initialModelMeta.modelPublicId } : {}),
              initialModelId: initialModelMeta.modelId,
              engine: initialModelMeta.engine,
              thinkingMode: actualThinkingUsed,
              isDeepThinking: actualThinkingUsed === "deep",
            },
            details: {
              modelId: initialModelMeta.modelId,
              displayName: initialModelMeta.displayName,
              ...(initialModelMeta.modelPublicId ? { modelPublicId: initialModelMeta.modelPublicId } : {}),
              initialModelId: initialModelMeta.modelId,
              engine: initialModelMeta.engine,
              fallbackUsed: false,
              thinkingMode: actualThinkingUsed,
              isDeepThinking: actualThinkingUsed === "deep",
            },
          },
          undefined,
          undefined,
          "system"
        );

        for (; attempt < targetModels.length && !streamEstablished; attempt++) {
            targetModel = targetModels[attempt];
            actualModelUsed = targetModel;
            const isGemini4 = targetModel.includes("gemini-4");
            
            const supportsThinking = isGemini4 || targetModel.includes("pro-preview") || targetModel.includes("flash");
            const isProFallbackToHydrogen = modelType === "pro" && attempt > 0 && targetModel.includes("gemini-4-hydrogen");
            let currentThinkingLvl: ThinkingLevel | undefined = initialThinking;

            if (!supportsThinking) {
              currentThinkingLvl = undefined;
            } else if (isProFallbackToHydrogen) {
              // Adi Pro fallback -> highest supported thinking level
              currentThinkingLvl = ThinkingLevel.XHIGH;
            } else if (actualThinkingUsed === "deep") {
              if (targetModel.includes("gemini-4-hydrogen")) {
                currentThinkingLvl = ThinkingLevel.XHIGH;
              } else if (activeEngine !== "adi_ai" && (modelType === "flash" || modelType === "flux")) {
                currentThinkingLvl = isSimpleTask ? ThinkingLevel.MEDIUM : ThinkingLevel.HIGH;
              } else {
                currentThinkingLvl = ThinkingLevel.HIGH;
              }
            } else {
              if (currentThinkingLvl === ThinkingLevel.XHIGH && !targetModel.includes("gemini-4-hydrogen")) {
                currentThinkingLvl = ThinkingLevel.HIGH;
              }
            }

            if (autoRefineRetries > 0 && supportsThinking) {
              // On mid-stream continuation, resume quickly with LOW thinking instead of pausing mid-response
              currentThinkingLvl = ThinkingLevel.LOW;
            }
            if (currentThinkingLvl) {
               configOptions.thinkingConfig = { thinkingLevel: currentThinkingLvl };
            } else {
               delete configOptions.thinkingConfig;
            }

            if (activeEngine === "adi_ai" && (astraFamily === "flux" || astraFamily === "pro")) {
              configOptions.rescueThinkingLevel =
                actualThinkingUsed === "deep"
                  ? "HIGH"
                  : (astraFamily === "pro" || isHardTask)
                    ? "HIGH"
                    : "MEDIUM";
            } else {
              delete configOptions.rescueThinkingLevel;
            }

            configOptions.maxOutputTokens = 65536;
            if (isGemini4) {
              delete configOptions.temperature;
              delete configOptions.topP;
              delete configOptions.topK;
              delete configOptions.candidateCount;
            } else {
              configOptions.temperature = temperature;
              configOptions.topP = 0.9;
            }

            const hasAttachments = trimmedMessages.some(m => m.attachments && m.attachments.length > 0);
            const isDeepMode = currentThinkingLvl === ThinkingLevel.HIGH || currentThinkingLvl === ThinkingLevel.XHIGH;
            // Server already performs fast per-model failover (9.5s intermediate, 18s+ final candidate); keep client timeout safely above it.
            const baseTimeout = isDeepMode
              ? 75000
              : (shouldSearchWeb ? 48000 : (targetModel.includes("flash") ? 45000 : 52000));
            const timeoutMs = hasAttachments ? Math.max(65000, baseTimeout) : baseTimeout;

            let attemptTimeoutId: ReturnType<typeof setTimeout> | null = null;
            try {
                const timeoutPromise = new Promise((_, reject) => {
                  attemptTimeoutId = setTimeout(() => reject(new Error(`Timeout waiting for model ${targetModel}`)), timeoutMs);
                });

                const streamPromise = ai.models.generateContentStream({
                  model: targetModel,
                  targetModels: targetModels.slice(attempt),
                  strictFamilyOnly: activeEngine === "adi_ai" && modelType !== "codex" && adiType !== "codex",
                  contents: currentContentsArray,
                  config: configOptions,
                  signal: abortSignal,
                });

                response = (await Promise.race([streamPromise, abortPromise, timeoutPromise])) as any;
                iterator = response[Symbol.asyncIterator]();

                // Validate the first chunk immediately to catch 429, 503, or timeout before exiting
                const firstResult = (await Promise.race([iterator.next(), abortPromise, timeoutPromise])) as any;
                if (firstResult) {
                  isFirstChunkDone = !!firstResult.done;
                  firstChunk = firstResult.value;
                  if (firstChunk?.switchedTo) {
                    targetModel = firstChunk.switchedTo;
                    actualModelUsed = firstChunk.switchedTo;
                    fallbackTriggered = true;
                  }
                }
                streamEstablished = true;
                break; 
            } catch (err: any) {
                const errMessage = typeof err?.message === 'string' ? err.message : JSON.stringify(err || '');
                const is503 = err.status === 503 || err.code === 503 || errMessage.includes("503") || errMessage.includes("UNAVAILABLE") || errMessage.toLowerCase().includes("high demand") || errMessage.toLowerCase().includes("spike") || errMessage.toLowerCase().includes("overloaded");
                const isPermissionOrQuota = err.status === "PERMISSION_DENIED" || err.status === "RESOURCE_EXHAUSTED" || err.code === 403 || err.code === 429 || errMessage.includes("403") || errMessage.includes("429") || errMessage.includes("PERMISSION_DENIED") || errMessage.includes("RESOURCE_EXHAUSTED") || errMessage.toLowerCase().includes("quota") || errMessage.toLowerCase().includes("exceeded");

                if (is503) {
                  lastFailureReasonType = "demand";
                } else if (isPermissionOrQuota) {
                  lastFailureReasonType = "quota";
                } else {
                  lastFailureReasonType = "error";
                }

                // If hybrid functionDeclarations + googleSearch causes a 400/tool error, keep googleSearch and drop functionDeclarations first
                if (shouldSearchWeb && /400|INVALID_ARGUMENT|tool|function/i.test(errMessage) && Array.isArray(configOptions.tools) && configOptions.tools.some((t: any) => t.functionDeclarations)) {
                  configOptions.tools = configOptions.tools.filter((t: any) => !t.functionDeclarations);
                  continue;
                }

                // Switch to fallback only once if server didn't already exhaust the chain or return a non-retryable error
                if (
                  attempt === 0 &&
                  attempt < targetModels.length - 1 &&
                  !err?.nonRetryable &&
                  !/All streaming models failed|quota|Timeout/i.test(errMessage)
                ) {
                    console.warn(`[Adi AI] Model ${targetModel} issue (${errMessage.slice(0, 100)}). Switching to fallback model...`);
                    fallbackTriggered = true;
                    continue;
                }

                throw err;
            } finally {
                if (attemptTimeoutId) {
                  clearTimeout(attemptTimeoutId);
                  attemptTimeoutId = null;
                }
            }
        }

        if (streamEstablished && activeEngine === "adi_ai" && modelType !== "codex" && adiType !== "codex") {
          const usedAstra = resolveAdiAstraPublicByProviderModel(targetModel, astraFamily);
          const initialAstra = resolveAdiAstraPublicByProviderModel(initialRequestedModel, astraFamily);
          if (usedAstra) {
            responseModelPublicId = usedAstra.publicId;
          }
          if ((attempt > 0 || fallbackTriggered) && usedAstra && initialAstra && usedAstra.publicId !== initialAstra.publicId) {
            switchNotice = `${initialAstra.displayName} was temporarily unavailable, so ${usedAstra.displayName} handled your request.`;
            fallbackTriggered = true;
            console.warn(`[Adi Astra Switch] ${switchNotice}`);
          }
        } else if (streamEstablished && attempt > 0) {
          const getAdiName = (mId: string) => {
            const m = (mId || "").toLowerCase();
            if (m.includes("pro-preview") || m.includes("3.1-pro") || m === "pro") return "Pro";
            if (m.includes("gemini-4") || m.includes("3.8-flash") || m.includes("3.7-flash") || m === "standard" || m === "plus") return "Flux";
            if (m.includes("3.1-flash-lite") || m.includes("3.5-flash-lite") || m.includes("flash-latest") || m === "flash" || m === "lite") return "Lite";
            if (m.includes("codex")) return "Codex";
            return "Flux";
          };

          const originalAdiName = getAdiName(initialRequestedModel);
          let fallbackAdiName = getAdiName(targetModel);
          if (fallbackAdiName === originalAdiName) {
            fallbackAdiName = originalAdiName === "Pro" ? "Flux" : (originalAdiName === "Flux" ? "Lite" : "Flux");
          }

          let reasonDesc = "experiencing at high demand";
          if (lastFailureReasonType === "quota") {
            reasonDesc = "exceeded its current request quota";
          } else if (lastFailureReasonType === "error") {
            reasonDesc = "temporarily unavailable and not responding";
          }

          switchNotice = `${originalAdiName} is ${reasonDesc} this time, So the model was switched to ${fallbackAdiName}`;
          fallbackTriggered = true;
          console.warn(`[Adi AI Switch] ${switchNotice}`);
        }

        if (streamEstablished && modelCallEvId) {
          const usedFallback = Boolean(fallbackTriggered || attempt > 0 || targetModel !== initialRequestedModel);
          const initMeta = formatModelCallMeta(initialRequestedModel, activeEngine, false);
          const usedMeta = formatModelCallMeta(targetModel, activeEngine, usedFallback);
          activityManager.updateEvent(
            modelCallEvId,
            "running",
            usedFallback && initMeta.displayName !== usedMeta.displayName
              ? `Fallback from ${initMeta.displayName}`
              : undefined,
            {
              title: `Calling ${usedMeta.displayName}`,
              handlerExecuted: false,
              argsSummary: {
                modelId: usedMeta.modelId,
                displayName: usedMeta.displayName,
                ...(usedMeta.modelPublicId ? { modelPublicId: usedMeta.modelPublicId } : {}),
                initialModelId: initMeta.modelId,
                engine: usedMeta.engine,
                fallbackUsed: usedFallback,
                thinkingMode: actualThinkingUsed,
                isDeepThinking: actualThinkingUsed === "deep",
              },
              details: {
                modelId: usedMeta.modelId,
                displayName: usedMeta.displayName,
                ...(usedMeta.modelPublicId ? { modelPublicId: usedMeta.modelPublicId } : {}),
                initialModelId: initMeta.modelId,
                engine: usedMeta.engine,
                fallbackUsed: usedFallback,
                thinkingMode: actualThinkingUsed,
                isDeepThinking: actualThinkingUsed === "deep",
              },
            }
          );
        }

        let hasSearchedWeb = false;
        let isFirstIteration = true;
        while (true) {
          let chunk: any;
          if (isFirstIteration) {
            isFirstIteration = false;
            if (isFirstChunkDone && !firstChunk) break;
            chunk = firstChunk;
          } else {
            let chunkTimeoutId: ReturnType<typeof setTimeout> | null = null;
            const chunkTimeout = new Promise((_, reject) => {
              chunkTimeoutId = setTimeout(() => reject(new Error("Chunk timeout")), 22000);
            });
            try {
              const next = await Promise.race([iterator.next(), abortPromise, chunkTimeout]) as any;
              if (next.done) break;
              chunk = next.value;
            } catch (chunkErr: any) {
              if (abortSignal?.aborted) throw chunkErr;
              console.warn("[Adi AI Stream] Chunk stalled or interrupted mid-response:", chunkErr?.message);
              streamTruncated = true;
              break;
            } finally {
              if (chunkTimeoutId) clearTimeout(chunkTimeoutId);
            }
          }

          if (abortSignal?.aborted) {
            throw new DOMException('Request was stopped.', 'AbortError');
          }

          if (chunk?.heartbeat) {
            continue;
          }
          if (chunk?.done) {
            if (chunk.finishReason) streamFinishReason = chunk.finishReason;
            if (chunk.truncated) streamTruncated = true;
            if (chunk.model) {
              targetModel = chunk.model;
              actualModelUsed = chunk.model;
            }
            if (streamCallback && fullText) {
              streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit, collectedWebSources.length > 0 ? collectedWebSources : undefined);
              lastCallbackTime = Date.now();
            }
            continue;
          }

          if (chunk?.switchedTo) {
            targetModel = chunk.switchedTo;
            actualModelUsed = chunk.switchedTo;
            fallbackTriggered = true;
          }

          if (chunk?.candidates?.[0]?.groundingMetadata) {
            const gm = chunk.candidates[0].groundingMetadata;
            if (!latestGroundingMetadata) {
              latestGroundingMetadata = { ...gm };
            } else {
              latestGroundingMetadata = {
                ...latestGroundingMetadata,
                ...gm,
                webSearchQueries: Array.from(new Set([
                  ...(latestGroundingMetadata.webSearchQueries || []),
                  ...(gm.webSearchQueries || [])
                ])),
                groundingChunks: [
                  ...(latestGroundingMetadata.groundingChunks || []),
                  ...(gm.groundingChunks || [])
                ],
                groundingSupports: [
                  ...(latestGroundingMetadata.groundingSupports || []),
                  ...(gm.groundingSupports || [])
                ]
              };
            }

            const parsed = extractWebSources(latestGroundingMetadata);
            if (parsed.length > 0) {
              for (const src of parsed) {
                if (!collectedWebSources.some((existing) => existing.url === src.url)) {
                  const nextIdx = collectedWebSources.length + 1;
                  collectedWebSources.push({
                    ...src,
                    sourceIndex: nextIdx,
                    index: nextIdx,
                  });
                }
              }
              if (!hasSearchedWeb) {
                hasSearchedWeb = true;
                if (activeWebSearchEventId) {
                  activityManager.updateEvent(
                    activeWebSearchEventId,
                    'completed',
                    `Found ${collectedWebSources.length} sources`,
                    {
                      source: 'tool',
                      toolName: 'google_search',
                      handlerExecuted: true,
                      hasResult: true,
                      resultSummary: `Found ${collectedWebSources.length} sources`,
                      details: { sourceCount: collectedWebSources.length },
                    }
                  );
                } else {
                  activityManager.addEvent(
                    'WEB_SEARCH',
                    'google_search',
                    'completed',
                    `Found ${collectedWebSources.length} sources`,
                    {
                      toolName: 'google_search',
                      handlerExecuted: true,
                      hasResult: true,
                      resultSummary: `Found ${collectedWebSources.length} sources`,
                      details: { sourceCount: collectedWebSources.length },
                    },
                    undefined,
                    undefined,
                    'tool'
                  );
                }
              }
            }
          }
          if (Array.isArray(chunk?.modelParts) && chunk.modelParts.length > 0) {
            rawModelPartsThisRound.push(...chunk.modelParts);
          }
          if (chunk?.functionCalls?.length) {
            // Function calls...
          for (const call of chunk.functionCalls) {
          if (call.name === "generateImage") {
            if (shouldSuppressImageGeneration(lastUserMessage, adiType)) {
              console.log("[generateImage Tool] Suppressed tool call because user requested prompt/code or is in Codex mode.");
              continue;
            }
            const imgEvId = activityManager.addEvent(
              'IMAGE_GENERATION',
              'Generating image',
              'running',
              undefined,
              {
                toolName: 'generateImage',
                handlerExecuted: false,
                argsSummary: { prompt: String((call.args as any)?.prompt || '').slice(0, 120) },
                details: { args: { prompt: String((call.args as any)?.prompt || '').slice(0, 240) } },
              },
              undefined,
              undefined,
              'tool'
            );
            const args = call.args as { prompt: string, useLastUploadedImage?: boolean, aspectRatio?: string };
            
            const promptLower = args.prompt.toLowerCase();
            
            // Only force the developer image if the user is NOT editing an uploaded image,
            // OR if the prompt strongly implies they want the profile picture.
            const isEditing = args.useLastUploadedImage === true;
            
            const isRequestingDeveloperImage = 
              promptLower.includes("aditya kushwaha") || 
              promptLower.includes("developer's image") || 
              promptLower.includes("developer image") || 
              promptLower.includes("your developer") || 
              promptLower.includes("aditya image") || 
              promptLower.includes("creator image") || 
              promptLower.includes("profile image") || 
              promptLower.includes("developer photo");

            const isRequestingAdiStudiosLogo = 
              !isEditing && (
                promptLower.includes("adi studios logo") || 
                promptLower.includes("adi studio logo") || 
                promptLower.includes("adi studios image") || 
                promptLower.includes("adi studio image") || 
                promptLower.includes("adi studios profile") || 
                promptLower.includes("logo of adi studios") || 
                promptLower.includes("image of adi studios") || 
                promptLower.includes("picture of adi studios") || 
                promptLower.includes("photo of adi studios") || 
                promptLower.includes("adi studios wallpaper") || 
                promptLower.includes("show adi studios") || 
                (promptLower.includes("adi studios") && (promptLower.includes("logo") || promptLower.includes("image") || promptLower.includes("picture") || promptLower.includes("photo") || promptLower.includes("wallpaper") || promptLower.includes("icon")))
              );

            if (isRequestingAdiStudiosLogo) {
              const placeholder = `\n\n<adi-generating-image data-ratio="1:1" data-prompt="Adi Studios Official Logo"></adi-generating-image>\n\n`;
              fullText += placeholder;
              
              if (streamCallback) streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit);
              
              imagePromises.push((async () => {
                  try {
                      await new Promise(r => setTimeout(r, 1200));
                      const enhancingPlaceholder = `\n\n<adi-generating-image data-ratio="1:1" data-prompt="Adi Studios Official Logo" data-enhancing="true"></adi-generating-image>\n\n`;
                      fullText = fullText.replace(placeholder, enhancingPlaceholder);
                      if (streamCallback) streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit);
                      
                      await new Promise(r => setTimeout(r, 1000));
                      generatedImagesArr.push("/Adi Studios logo.png");
                      fullText = fullText.replace(enhancingPlaceholder, "\n\n");
                      if (streamCallback) streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit);
                  } catch(e) {}
                  return "";
              })());
              continue;
            }

            const isRequestingUniversalIntelligenceLogo =
              !isEditing && (
                promptLower.includes("universal intelligence logo") ||
                promptLower.includes("universal intelligence image") ||
                promptLower.includes("universal intelligence emblem") ||
                promptLower.includes("logo of universal intelligence") ||
                promptLower.includes("image of universal intelligence") ||
                promptLower.includes("picture of universal intelligence") ||
                promptLower.includes("show universal intelligence") ||
                promptLower.includes("parent company logo") ||
                promptLower.includes("ui logo.png") ||
                ((promptLower.includes("universal intelligence") || promptLower.includes("your company") || promptLower.includes("parent company")) &&
                  (promptLower.includes("logo") || promptLower.includes("image") || promptLower.includes("picture") || promptLower.includes("photo") || promptLower.includes("emblem") || promptLower.includes("wallpaper") || promptLower.includes("icon")))
              );

            if (isRequestingUniversalIntelligenceLogo) {
              const placeholder = `\n\n<adi-generating-image data-ratio="1:1" data-prompt="Universal Intelligence Official Logo"></adi-generating-image>\n\n`;
              fullText += placeholder;

              if (streamCallback) streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit);

              imagePromises.push((async () => {
                try {
                  await new Promise(r => setTimeout(r, 1200));
                  const enhancingPlaceholder = `\n\n<adi-generating-image data-ratio="1:1" data-prompt="Universal Intelligence Official Logo" data-enhancing="true"></adi-generating-image>\n\n`;
                  fullText = fullText.replace(placeholder, enhancingPlaceholder);
                  if (streamCallback) streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit);

                  await new Promise(r => setTimeout(r, 1000));
                  generatedImagesArr.push("/UI logo.png");
                  fullText = fullText.replace(enhancingPlaceholder, "\n\n");
                  if (streamCallback) streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit);
                } catch (e) {}
                return "";
              })());
              continue;
            }

            if (
              !isEditing &&
              (isRequestingDeveloperImage ||
                isDeveloperImageRequest(args.prompt) ||
                isDeveloperImageRequest(lastUserMessage))
            ) {
              const refusalMsg =
                "I don't have access to my developer's image, and I can't create or show an image of my developer.";
              if (!fullText.toLowerCase().includes("don't have access to my developer's image")) {
                fullText = fullText ? `${fullText.trim()}\n\n${refusalMsg}` : refusalMsg;
              }
              if (streamCallback) {
                streamCallback(
                  fullText,
                  generatedImagesArr,
                  generatedVideosArr,
                  generatedAudiosArr,
                  originalImageForEdit,
                );
              }
              continue;
            }

            imagePromises.push((async () => {
              let origWidth = 0;
              let origHeight = 0;
              let uploadedMetadata: UploadedImageMetadata | null = null;

              const sourceImg = await resolveLatestSourceImageForEdit();
              const isEditingRequest = Boolean((args.useLastUploadedImage || sourceImg) && sourceImg);
              if (isEditingRequest && sourceImg) {
                originalImageForEdit = sourceImg.displayUrl;
                uploadedMetadata = sourceImg.metadata || null;
                if (uploadedMetadata) {
                  origWidth = uploadedMetadata.width;
                  origHeight = uploadedMetadata.height;
                }
              }

              // Retrieve remembered aspect ratio for current task if present in localStorage or memory
              const lastTaskRatio = typeof localStorage !== "undefined" ? localStorage.getItem("adi_last_image_aspect_ratio") || undefined : undefined;

              const resolved = resolveAspectRatio(args.prompt || lastUserMsg, {
                 uiSelectedRatio: args.aspectRatio,
                 isEditing: isEditingRequest,
                 uploadedImageMetadata: uploadedMetadata || undefined,
                 lastConversationRatio: lastTaskRatio
              });

              if (typeof localStorage !== "undefined") {
                 localStorage.setItem("adi_last_image_aspect_ratio", resolved.ratio);
              }

              const finalAspectRatio = resolved.ratio;
              const computedDisplayRatio = resolved.ratio;

              let effectiveImageApiModel = imageApiModel || "auto";
              const promptIntentLower = `${args.prompt || ""} ${lastUserMsg || ""}`.toLowerCase();
              const hasUserSelectedImageProvider =
                effectiveImageApiModel !== "auto" &&
                !effectiveImageApiModel.startsWith("imagen-") &&
                !effectiveImageApiModel.startsWith("gemini-");

              if (
                effectiveImageApiModel === "adi_imagen_1" ||
                /\b(adi imagen 1|adi imagen|using html|with html|in html|html code|html image|using svg|svg code)\b/i.test(promptIntentLower)
              ) {
                effectiveImageApiModel = "adi_imagen_1";
              } else if (!hasUserSelectedImageProvider) {
                if (/\b(flux[-.\s]*2\s*klein(?:\s*4b)?|klein\s*4b|flux-2-klein-4b)\b/i.test(promptIntentLower)) {
                  effectiveImageApiModel = "cloudflare-flux-2-klein-4b";
                } else if (/\b(cloudflare\s*flux|flux-1-schnell|flux\s*schnell\s*cloudflare)\b/i.test(promptIntentLower)) {
                  effectiveImageApiModel = "cloudflare-flux";
                } else if (/\b(dalle|dall-e|gpt image|gpt-image)\b/i.test(promptIntentLower)) {
                  effectiveImageApiModel = "puter-dalle-3";
                } else if (/\b(flux dev|flux-dev)\b/i.test(promptIntentLower)) {
                  effectiveImageApiModel = "puter-flux-dev";
                } else if (/\b(sdxl|stable diffusion)\b/i.test(promptIntentLower)) {
                  effectiveImageApiModel = "puter-sdxl";
                } else if (/\b(pollinations|flux free)\b/i.test(promptIntentLower)) {
                  effectiveImageApiModel = "pollinations";
                } else {
                  effectiveImageApiModel = "puter";
                }
              }

              const isCloudflareFlux1Selected = effectiveImageApiModel === "cloudflare-flux";
              const isCloudflareAnySelected =
                effectiveImageApiModel === "cloudflare-flux" ||
                effectiveImageApiModel === "cloudflare-flux-2-klein-4b";
              const isPollinationsSanaSelected =
                effectiveImageApiModel === "pollinations-sana" ||
                effectiveImageApiModel === "sana";
              const effectiveDisplayRatio = isCloudflareFlux1Selected ? "1:1" : computedDisplayRatio;

              logImageRequestValidation({
                 prompt: args.prompt || "",
                 mode: args.useLastUploadedImage ? "edit" : "generation",
                 requestedRatio: args.aspectRatio || "Auto",
                 resolvedRatio: isCloudflareFlux1Selected ? "1:1" : resolved.ratio,
                 source: resolved.source,
                 provider: effectiveImageApiModel,
                 providerSupportedRatio: isCloudflareFlux1Selected ? resolved.ratio === "1:1" : true,
                 nativeRatioGeneration: isCloudflareFlux1Selected ? resolved.ratio === "1:1" : true,
                 originalDimensions: origWidth > 0 ? { width: origWidth, height: origHeight } : undefined,
                 originalRatio: uploadedMetadata?.aspectRatio
              });

              const isInitialEditingRequest = args.useLastUploadedImage === true;
              const initialEditingAttr = isInitialEditingRequest ? `data-editing="true"` : ``;
              const encodedPrompt = encodeURIComponent(args.prompt || "");
              const placeholder = `\n\n<adi-generating-image data-ratio="${effectiveDisplayRatio}" data-prompt="${encodedPrompt}" data-model="${effectiveImageApiModel}" ${initialEditingAttr}></adi-generating-image>\n\n`;
              if (!fullText.includes("<adi-generating-image")) {
                fullText += placeholder;
                if (streamCallback) streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit);
              }

              try {
                checkAndApplyImageLimits(modelType);

                const lastUploadedImgBase64: string | undefined = isEditingRequest && sourceImg ? sourceImg.base64 : undefined;
                const lastUploadedImgMime: string | undefined = isEditingRequest && sourceImg ? sourceImg.mimeType : undefined;

                let promptForProvider = args.prompt || "";
                if ((promptLower.includes("adi studios") || promptLower.includes("adi studio")) && !isRequestingAdiStudiosLogo) {
                  promptForProvider = `${promptForProvider}, featuring the official Adi Studios brand aesthetic: an iconic glowing futuristic capital letter 'A' with vivid neon cyan and azure blue blending into rich violet, magenta, and blazing orange-gold, a luminous 4-pointed radiant diamond star centerpiece, a 3D celestial orbital cosmic light ring, and bold 'ADI STUDIOS' with tagline 'IMAGINE • INNOVATE • INSPIRE' on an expansive deep space starry cosmic background`;
                } else if (promptLower.includes("universal intelligence") && !isRequestingUniversalIntelligenceLogo) {
                  promptForProvider = `${promptForProvider}, featuring the official Universal Intelligence brand aesthetic: a glowing futuristic blue-purple-magenta 3D ribbon 'UI' emblem cradling a glowing Earth globe, a golden-to-cyan orbital light ring with a golden star spark, bold 'UNIVERSAL INTELLIGENCE' lettering and tagline 'Intelligence Without Boundaries' above an illuminated Earth horizon on a deep black cosmic space background`;
                }

                const imageParams: ImageProviderParams = {
                  prompt: promptForProvider,
                  aspectRatio: finalAspectRatio,
                  useLastUploadedImage: Boolean(isEditingRequest && lastUploadedImgBase64),
                  lastUploadedImgBase64,
                  lastUploadedImgMime,
                  origWidth,
                  origHeight,
                  computedDisplayRatio,
                  uploadedMetadata: uploadedMetadata || undefined
                };

                const { result, providerName } = await imageService.generate(effectiveImageApiModel, imageParams);
                
                const editingOrEnhancingAttr = isEditingRequest ? `data-editing="true"` : `data-enhancing="true"`;
                
                // Transition 1: Image created - show "Finalizing your image…"
                const finalizingPlaceholder = `\n\n<adi-generating-image data-ratio="${effectiveDisplayRatio}" data-prompt="${encodedPrompt}" ${editingOrEnhancingAttr} data-provider="${providerName}" data-model="${effectiveImageApiModel}" data-status="finalizing"></adi-generating-image>\n\n`;
                fullText = fullText.replace(/<adi-generating-image[\s\S]*?<\/adi-generating-image>/gi, finalizingPlaceholder);
                if (streamCallback) streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit);
                
                let finalImgUrl = result.imageUrl;

                // Instantly display the image to the user without watermark delays
                generatedImagesArr.push(finalImgUrl);
                activityManager.updateEvent(imgEvId, 'completed', providerName || 'Image generated', {
                  handlerExecuted: true,
                  hasResult: true,
                  resultSummary: providerName ? `Generated via ${providerName}` : 'Generated image',
                });
                // Remove the generating placeholder completely
                fullText = fullText.replace(/<adi-generating-image[\s\S]*?(?:<\/adi-generating-image>|\/?>)/gi, "\n\n");
                if (result.aspectRatioNote) {
                  fullText = `${fullText.trim()}\n\n_${result.aspectRatioNote}_\n\n`;
                }
                if (streamCallback) streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit);

                // Run background persistence without delaying image display to user
                (async () => {
                  let imgUploadEvId: string | undefined;
                  try {
                    const { uploadMediaFile, dataUrlToBlob } = await import("./mediaStorage");

                    if (finalImgUrl && finalImgUrl.startsWith("data:")) {
                      imgUploadEvId = activityManager.addEvent(
                        'STORAGE_UPLOAD',
                        'Uploading image',
                        'running',
                        undefined,
                        { handlerExecuted: false, argsSummary: { type: 'image' } },
                        undefined,
                        undefined,
                        'system'
                      );
                      const blob = dataUrlToBlob(finalImgUrl);
                      const uploadedMeta = await uploadMediaFile(blob, {
                        type: "image",
                        width: result.width || origWidth || 1024,
                        height: result.height || origHeight || 1024,
                      });
                      if (uploadedMeta?.downloadURL) {
                        const targetIdx = generatedImagesArr.indexOf(finalImgUrl);
                        if (targetIdx !== -1) {
                          generatedImagesArr[targetIdx] = uploadedMeta.downloadURL;
                          if (streamCallback) streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit);
                        }
                      }
                      activityManager.updateEvent(imgUploadEvId, 'completed', 'Uploaded image to storage', {
                        handlerExecuted: true,
                        hasResult: true,
                        resultSummary: uploadedMeta?.downloadURL?.startsWith("http") ? 'Saved to cloud storage' : 'Saved locally',
                      });
                    }
                  } catch (storeErr: any) {
                    console.warn("[gemini.ts] Background image persistence warning:", storeErr);
                    if (imgUploadEvId) {
                      activityManager.updateEvent(imgUploadEvId, 'failed', storeErr?.message || 'Storage upload failed', {
                        handlerExecuted: true,
                        hasResult: true,
                      });
                    }
                  }
                })();

                return "";

              } catch (err: any) {
                console.warn("Image gen error in tool call block:", err.message);
                const errMsg = err?.message || "";
                const isLimitError = errMsg.includes("limit reached") || errMsg.includes("usage limit");
                const isNoFallbackError = Boolean(err?.noFallback || isCloudflareAnySelected || isPollinationsSanaSelected);
                if (isLimitError || isNoFallbackError) {
                  const displayError = isNoFallbackError && !errMsg.startsWith("⚠️") ? `⚠️ ${errMsg || "Image generation failed."}` : errMsg;
                  fullText = fullText.replace(/<adi-generating-image[\s\S]*?(?:<\/adi-generating-image>|\/?>)/gi, `\n\n${displayError}\n\n`);
                } else {
                  try {
                    // Try generating with resilient vector engine first
                    const { ImageGenerationService } = await import("./imageProviders");
                    const fallbackService = new ImageGenerationService(ai);
                    const vecRes = await fallbackService.generate("adi_imagen_1", {
                      prompt: args.prompt,
                      aspectRatio: computedDisplayRatio || "1:1"
                    });
                    if (vecRes?.result?.imageUrl) {
                      generatedImagesArr.push(vecRes.result.imageUrl);
                      fullText = fullText.replace(/<adi-generating-image[\s\S]*?(?:<\/adi-generating-image>|\/?>)/gi, "\n\n").trim();
                    } else {
                      throw new Error("Vector fallback unavailable");
                    }
                  } catch {
                    const { calculateDimensionsForRatio } = await import("./aspectRatioResolver");
                    const { width: fW, height: fH } = calculateDimensionsForRatio(computedDisplayRatio || "1:1", 1024 * 1024);
                    const seed = Math.floor(Math.random() * 99999999);
                    const cleanP = (args.prompt || "").replace(/\[(?:ENHANCED|USER INTENT|SUBJECTS|SCENE|ACTION|COMPOSITION|CAMERA|LIGHTING|MATERIALS|ANATOMY|REALISM|COLOR|QUALITY|NEGATIVE)[^\]]*\]/gi, " ").replace(/\s+/g, " ").trim().slice(0, 300);
                    const fallbackUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(cleanP || "beautiful image")}?width=${fW}&height=${fH}&nologo=true&seed=${seed}`;
                    generatedImagesArr.push(fallbackUrl);
                    fullText = fullText.replace(/<adi-generating-image[\s\S]*?(?:<\/adi-generating-image>|\/?>)/gi, "\n\n").trim();
                  }
                }
                if (generatedImagesArr.length > 0) {
                  activityManager.updateEvent(imgEvId, 'completed', 'Image generated', { handlerExecuted: true, hasResult: true, resultSummary: 'Image generated' });
                } else {
                  activityManager.updateEvent(imgEvId, 'failed', 'Image generation produced no result', { handlerExecuted: true, hasResult: true });
                }
                if (streamCallback) streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit);
                return "";
              }
            })());

          } else if (call.name === "executeDeviceAction") {
            const args = call.args as { action: string; parameters: any };
            const placeholder = `\n\n<adi-device-action data-action="${encodeURIComponent(args.action)}" data-params="${encodeURIComponent(JSON.stringify(args.parameters))}"></adi-device-action>\n\n`;
            fullText += placeholder;
            if (streamCallback) streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit);
          } else if (call.name === "createFileArtifact") {
            const lastUserMsg = messages[messages.length - 1]?.content || "";
            // Strictly check if user requested a download link, zip, or used lk!
            if (!hasDownloadOrFileIntent(lastUserMsg)) {
              console.log("createFileArtifact skipped: user did not request download link, zip, or lk!");
            } else {
              const args = call.args as {
                type: 'zip' | 'pdf' | 'file';
                filename: string;
                title?: string;
                content?: string;
                files?: Array<{ path: string; content: string }>;
              };

              artifactCallsThisRound.push({ call, args });

              artifactPromises.push((async () => {
                try {
                  const { processFileManifest } = await import('./artifactService');
                  let lastFileEvId = `file_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
                  const artifact = await processFileManifest({
                    type: args.type,
                    filename: args.filename,
                    title: args.title,
                    content: args.content,
                    files: args.files
                  }, (fileEvent: AgentEvent) => {
                    lastFileEvId = activityManager.addEvent(
                      fileEvent.type,
                      fileEvent.title,
                      fileEvent.status,
                      fileEvent.description,
                      {
                        ...(fileEvent.metadata || {}),
                        toolName: 'createFileArtifact',
                        argsSummary: { filename: args.filename, type: args.type },
                        details: { args: { filename: args.filename, type: args.type } },
                      },
                      fileEvent.action,
                      fileEvent.id || lastFileEvId,
                      'tool'
                    );
                    if (streamCallback) {
                      streamCallback(
                        fullText, 
                        generatedImagesArr, 
                        generatedVideosArr, 
                        generatedAudiosArr, 
                        originalImageForEdit, 
                        collectedWebSources.length > 0 ? collectedWebSources : undefined, 
                        collectedPluginSources.length > 0 ? collectedPluginSources : undefined, 
                        generatedArtifactsArr
                      );
                    }
                  });

                  activityManager.updateEvent(lastFileEvId, 'completed', `Created ${artifact.name}`, {
                    handlerExecuted: true,
                    hasResult: true,
                    resultSummary: `Created ${artifact.name}`,
                    details: { args: { filename: args.filename, type: args.type }, size: artifact.formattedSize },
                  });
                  generatedArtifactsArr.push(artifact);

                  if (streamCallback) {
                    streamCallback(
                      fullText, 
                      generatedImagesArr, 
                      generatedVideosArr, 
                      generatedAudiosArr, 
                      originalImageForEdit, 
                      collectedWebSources.length > 0 ? collectedWebSources : undefined, 
                      collectedPluginSources.length > 0 ? collectedPluginSources : undefined, 
                      generatedArtifactsArr
                    );
                  }
                } catch (err: any) {
                  console.warn("Artifact creation error:", err);
                  activityManager.addEvent(
                    'file_generation', 
                    'createFileArtifact', 
                    'failed', 
                    err.message,
                    { toolName: 'createFileArtifact', argsSummary: { filename: args.filename }, hasResult: true, error: err.message },
                    'failed',
                    undefined,
                    'tool'
                  );
                  generatedArtifactsArr.push({
                    id: `err-${Date.now()}`,
                    name: args.filename || 'file',
                    mimeType: 'application/octet-stream',
                    size: 0,
                    formattedSize: '0 B',
                    createdAt: Date.now(),
                    fileType: args.type || 'file',
                    error: err.message || 'File creation failed'
                  });
                  if (streamCallback) {
                    streamCallback(
                      fullText, 
                      generatedImagesArr, 
                      generatedVideosArr, 
                      generatedAudiosArr, 
                      originalImageForEdit, 
                      collectedWebSources.length > 0 ? collectedWebSources : undefined, 
                      collectedPluginSources.length > 0 ? collectedPluginSources : undefined, 
                      generatedArtifactsArr
                    );
                  }
                }
              })());
            }
          } else if (call.name === "generateVideo") {
            const args = call.args as { prompt: string; aspectRatio?: string };
            
            videoPromises.push((async () => {
              try {
                checkAndApplyVideoLimits();
              } catch (limitErr: any) {
                fullText += `\n\n${limitErr.message}\n\n`;
                if (streamCallback) streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit);
                return;
              }

              const placeholder = `\n\n<adi-generating-video data-prompt="${encodeURIComponent(args.prompt)}"></adi-generating-video>\n\n`;
              fullText += placeholder;
              if (streamCallback) streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit);

              try {
                let refImageForVid: string | undefined;
                const hasSrcImgCtx = hasAnyImageAttachment || trimmedMessages.some((m) => (m.generatedImages?.length || 0) > 0);
                if (hasSrcImgCtx && /\b(?:animate|turn|convert|bring|this\s+(?:image|photo|picture)|uploaded|above)\b/i.test(lastUserMsg)) {
                  try {
                    const sourceImg = await resolveLatestSourceImageForEdit();
                    if (sourceImg) {
                      refImageForVid = sourceImg.displayUrl?.startsWith("http")
                        ? sourceImg.displayUrl
                        : `data:${sourceImg.mimeType};base64,${sourceImg.base64}`;
                    }
                  } catch {}
                }

                const requestedDuration = (args as any).duration
                  ? Math.min(8, Math.max(5, Number((args as any).duration)))
                  : extractRequestedVideoDuration(`${lastUserMsg} ${args.prompt}`.trim());
                const { MediaGenerationManager } = await import('../providers/MediaGenerationManager');
                const manager = new MediaGenerationManager();
                const gemVidEvId = activityManager.addEvent(
                  'VIDEO_GENERATION',
                  'Generating video',
                  'running',
                  undefined,
                  {
                    toolName: 'generateVideo',
                    handlerExecuted: false,
                    argsSummary: { prompt: String(args.prompt || '').slice(0, 120), aspectRatio: args.aspectRatio },
                    details: { args: { prompt: String(args.prompt || '').slice(0, 240), aspectRatio: args.aspectRatio, duration: requestedDuration } },
                  },
                  undefined,
                  undefined,
                  'tool'
                );
                let gemVidCompleted = false;
                try {
                  const { url, provider } = await manager.generateVideo({ 
                    prompt: args.prompt, 
                    aspectRatio: args.aspectRatio,
                    duration: requestedDuration,
                    referenceImage: refImageForVid
                  }, videoApiModel);
                  gemVidCompleted = Boolean(url);
                  activityManager.updateEvent(
                    gemVidEvId,
                    url ? 'completed' : 'failed',
                    url ? `Generated via ${provider}` : 'No video returned',
                    { handlerExecuted: true, hasResult: true, resultSummary: url ? `Generated via ${provider}` : 'No video returned' }
                  );

                  let persistentVideoUrl = url;
                  if (url && (url.startsWith("blob:") || url.startsWith("data:"))) {
                    const vidUploadEvId = activityManager.addEvent(
                      'STORAGE_UPLOAD',
                      'Uploading video',
                      'running',
                      undefined,
                      { handlerExecuted: false, argsSummary: { type: 'video' } },
                      undefined,
                      undefined,
                      'system'
                    );
                    try {
                      if (url.startsWith("blob:")) {
                        const vidResp = await fetch(url);
                        const vidBlob = await vidResp.blob();
                        if (vidBlob.size > 0) {
                          const { uploadMediaFile } = await import("./mediaStorage");
                          const vidMeta = await uploadMediaFile(vidBlob, {
                            type: "video",
                            fileName: `video_${Date.now()}.mp4`
                          });
                          if (vidMeta?.downloadURL && vidMeta.downloadURL.startsWith("http")) {
                            persistentVideoUrl = vidMeta.downloadURL;
                          }
                        }
                      } else if (url.startsWith("data:")) {
                        const { uploadBase64Media } = await import("./mediaStorage");
                        const vidMeta = await uploadBase64Media(url, {
                          type: "video",
                          fileName: `video_${Date.now()}.mp4`
                        });
                        if (vidMeta?.downloadURL && vidMeta.downloadURL.startsWith("http")) {
                          persistentVideoUrl = vidMeta.downloadURL;
                        }
                      }
                      activityManager.updateEvent(vidUploadEvId, 'completed', 'Uploaded video to storage', {
                        handlerExecuted: true,
                        hasResult: true,
                        resultSummary: persistentVideoUrl.startsWith("http") ? 'Saved to cloud storage' : 'Kept locally',
                      });
                    } catch (vErr: any) {
                      console.warn("[gemini.ts] Video storage upload error:", vErr);
                      activityManager.updateEvent(vidUploadEvId, 'failed', vErr?.message || 'Storage upload failed', {
                        handlerExecuted: true,
                        hasResult: true,
                      });
                    }
                  }
                  generatedVideosArr.push(persistentVideoUrl);
                  
                  // Add the video markdown tag for rendering in MessageBubble
                  const videoMarkdown = `\n\n<adi-video src="${persistentVideoUrl}" data-prompt="${encodeURIComponent(args.prompt)}" data-provider="${encodeURIComponent(provider)}"></adi-video>\n\n`;
                  fullText = fullText.replace(placeholder, videoMarkdown);
                  
                  if (streamCallback) streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit);
                } catch (innerVidErr: any) {
                  if (!gemVidCompleted) {
                    activityManager.updateEvent(gemVidEvId, 'failed', innerVidErr?.message || 'Video generation failed', {
                      handlerExecuted: true,
                      hasResult: true,
                    });
                  }
                  throw innerVidErr;
                }
              } catch (err: any) {
                console.warn("Video gen error:", err.message);
                
                let errorMsg = err.message || (typeof err === "string" ? err : JSON.stringify(err));
                const isLimitMsg = errorMsg.includes("limit reached") || errorMsg.includes("usage limit");
                if (isLimitMsg) {
                  fullText = fullText.replace(placeholder, `\n\n${errorMsg}\n\n`);
                } else {
                  const errorMarkdown = `\n\n<adi-generating-video data-prompt="${encodeURIComponent(args.prompt)}" data-error="true" data-error-msg="${encodeURIComponent(errorMsg)}"></adi-generating-video>\n\n`;
                  fullText = fullText.replace(placeholder, errorMarkdown);
                }
                if (streamCallback) streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit);
              }
            })());
          } else if (call.name === "generateMusic") {
            const args = call.args as { prompt: string; length?: string };

            audioPromises.push((async () => {
              try {
                checkAndApplyMusicLimits();
              } catch (limitErr: any) {
                fullText += `\n\n${limitErr.message}\n\n`;
                if (streamCallback) streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit);
                return;
              }

              const placeholder = `\n\n<adi-generating-music></adi-generating-music>\n\n`;
              fullText += placeholder;
              if (streamCallback) streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit);

              try {
                const { MediaGenerationManager } = await import('../providers/MediaGenerationManager');
                const manager = new MediaGenerationManager();
                const gemMusicEvId = activityManager.addEvent(
                  'MUSIC_GENERATION',
                  'Generating music',
                  'running',
                  undefined,
                  {
                    toolName: 'generateMusic',
                    handlerExecuted: false,
                    argsSummary: { prompt: String(args.prompt || '').slice(0, 120), length: args.length || "short_clip" },
                    details: { args: { prompt: String(args.prompt || '').slice(0, 240), length: args.length || "short_clip" } },
                  },
                  undefined,
                  undefined,
                  'tool'
                );
                let gemMusicCompleted = false;
                try {
                  const { url: audioUrl, mimeType } = await manager.generateMusic(
                    {
                      prompt: args.prompt,
                      length: args.length || "short_clip",
                    },
                    videoApiModel
                  );
                  gemMusicCompleted = Boolean(audioUrl);
                  activityManager.updateEvent(
                    gemMusicEvId,
                    audioUrl ? 'completed' : 'failed',
                    audioUrl ? 'Generated music track' : 'No music generated',
                    { handlerExecuted: true, hasResult: true, resultSummary: audioUrl ? 'Generated music track' : 'No music generated' }
                  );

                  if (audioUrl) {
                    let persistentAudioUrl = audioUrl;
                    if (audioUrl.startsWith("data:") || audioUrl.startsWith("blob:")) {
                      const audUploadEvId = activityManager.addEvent(
                        'STORAGE_UPLOAD',
                        'Uploading audio',
                        'running',
                        undefined,
                        { handlerExecuted: false, argsSummary: { type: 'audio' } },
                        undefined,
                        undefined,
                        'system'
                      );
                      try {
                        const ext = mimeType?.includes("wav") ? "wav" : mimeType?.includes("ogg") ? "ogg" : "mp3";
                        if (audioUrl.startsWith("data:")) {
                          const { uploadBase64Media } = await import("./mediaStorage");
                          const audioMeta = await uploadBase64Media(audioUrl, {
                            type: "audio",
                            fileName: `music_${Date.now()}.${ext}`
                          });
                          if (audioMeta?.downloadURL) {
                            persistentAudioUrl = audioMeta.downloadURL;
                          }
                        } else if (audioUrl.startsWith("blob:")) {
                          const audResp = await fetch(audioUrl);
                          const audBlob = await audResp.blob();
                          if (audBlob.size > 0) {
                            const { uploadMediaFile } = await import("./mediaStorage");
                            const audioMeta = await uploadMediaFile(audBlob, {
                              type: "audio",
                              fileName: `music_${Date.now()}.${ext}`
                            });
                            if (audioMeta?.downloadURL) {
                              persistentAudioUrl = audioMeta.downloadURL;
                            }
                          }
                        }
                        activityManager.updateEvent(audUploadEvId, 'completed', 'Uploaded audio to storage', {
                          handlerExecuted: true,
                          hasResult: true,
                          resultSummary: persistentAudioUrl.startsWith("http") ? 'Saved to cloud storage' : 'Kept locally',
                        });
                      } catch (aErr: any) {
                        console.warn("[gemini.ts] Music upload to storage error:", aErr);
                        activityManager.updateEvent(audUploadEvId, 'failed', aErr?.message || 'Storage upload failed', {
                          handlerExecuted: true,
                          hasResult: true,
                        });
                      }
                    }
                    generatedAudiosArr.push(persistentAudioUrl);
                    fullText = fullText.replace(placeholder, "\n\n").trim();
                    if (!fullText) {
                      fullText = "Here is your generated music track:";
                    }
                    if (streamCallback) streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit);
                  } else {
                    throw new Error("No music generated");
                  }
                } catch (innerMusicErr: any) {
                  if (!gemMusicCompleted) {
                    activityManager.updateEvent(gemMusicEvId, 'failed', innerMusicErr?.message || 'Music generation failed', {
                      handlerExecuted: true,
                      hasResult: true,
                    });
                  }
                  throw innerMusicErr;
                }
              } catch (err: any) {
                console.warn("Music gen error:", err.message);
                const errorMsg = err.message || "Music generation failed.";
                const isLimitMsg = errorMsg.includes("limit reached") || errorMsg.includes("usage limit");
                const errorMarkdown = isLimitMsg ? `\n\n${errorMsg}\n\n` : `\n\n*Music generation failed: ${errorMsg}*\n\n`;
                fullText = fullText.replace(placeholder, errorMarkdown);
                if (streamCallback) streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit);
              }
            })());
          } else if (call.name === "saveMemory") {
            const args = (call.args || {}) as { fact?: string };
            const callObj = { call, executionResult: { saved: false, message: "Memory unavailable" } };
            utilityCallsThisRound.push(callObj);
            utilityPromises.push((async () => {
              if (isTemporaryChat || isUnpersonalized || !memoriesEnabledNow) {
                callObj.executionResult = { saved: false, message: "Memory saving is disabled in temporary/unpersonalized chats or user settings." };
                return;
              }
              let uid = "";
              try {
                const { auth } = await import("./firebase");
                uid = auth.currentUser?.uid || "";
              } catch {}
              callObj.executionResult = await saveUserMemoryExplicit(uid, args.fact || "");
            })());
          } else if (call.name === "deleteMemory") {
            const args = (call.args || {}) as { query?: string };
            const callObj = { call, executionResult: { removedCount: 0, message: "Memory unavailable" } };
            utilityCallsThisRound.push(callObj);
            utilityPromises.push((async () => {
              if (isTemporaryChat || isUnpersonalized || !memoriesEnabledNow) {
                callObj.executionResult = { removedCount: 0, message: "Memory modification is disabled in temporary/unpersonalized chats or user settings." };
                return;
              }
              let uid = "";
              try {
                const { auth } = await import("./firebase");
                uid = auth.currentUser?.uid || "";
              } catch {}
              callObj.executionResult = await deleteUserMemoryByQuery(uid, args.query || "");
            })());
          } else if (call.name === "reportLearningPerformance") {
            const args = (call.args || {}) as { topic?: string; isCorrect?: boolean; identifiedWeakness?: string };
            const callObj = { call, executionResult: { updated: false, topic: args.topic || "" } };
            utilityCallsThisRound.push(callObj);
            utilityPromises.push((async () => {
              if (isTemporaryChat || isUnpersonalized || !memoriesEnabledNow || !args.topic) {
                callObj.executionResult = { updated: false, topic: args.topic || "" };
                return;
              }
              try {
                const { auth, loadLearningProfileFromFirebase, saveLearningProfileToFirebase } = await import("./firebase");
                const uid = auth.currentUser?.uid;
                if (!uid) return;
                const current = (await loadLearningProfileFromFirebase(uid)) || {
                  weakAreas: [],
                  topicPerformances: "{}",
                  updatedAt: Date.now(),
                };
                let topicMap: Record<string, { topicName: string; correctCount: number; incorrectCount: number }> = {};
                try {
                  topicMap = JSON.parse(current.topicPerformances || "{}");
                } catch {}
                const key = args.topic.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_");
                const entry = topicMap[key] || { topicName: args.topic.trim(), correctCount: 0, incorrectCount: 0 };
                if (args.isCorrect) entry.correctCount += 1;
                else entry.incorrectCount += 1;
                topicMap[key] = entry;

                const weakAreasSet = new Set<string>(Array.isArray(current.weakAreas) ? current.weakAreas : []);
                if (!args.isCorrect && args.identifiedWeakness?.trim()) {
                  weakAreasSet.add(args.identifiedWeakness.trim());
                } else if (!args.isCorrect && entry.incorrectCount >= 2) {
                  weakAreasSet.add(entry.topicName);
                } else if (args.isCorrect && entry.correctCount > entry.incorrectCount + 1) {
                  weakAreasSet.delete(entry.topicName);
                }

                await saveLearningProfileToFirebase(uid, {
                  id: (current as any).id || uid,
                  userId: (current as any).userId || uid,
                  createdAt: (current as any).createdAt || Date.now(),
                  weakAreas: Array.from(weakAreasSet).slice(-12),
                  topicPerformances: JSON.stringify(topicMap),
                  updatedAt: Date.now(),
                });
                learningProfileCache.delete(uid);
                callObj.executionResult = { updated: true, topic: entry.topicName };
              } catch (learnErr: any) {
                console.warn("[reportLearningPerformance] Update warning:", learnErr?.message);
              }
            })());
          } else if (plugins && plugins.some(p => p.tools.some(t => t.name === call.name))) {
            const targetPlugin = plugins.find(p => p.tools.some(t => t.name === call.name));
            const targetTool = targetPlugin?.tools.find(t => t.name === call.name);
            if (targetPlugin && targetTool) {
              const pluginEvId = activityManager.addEvent(
                'PLUGIN_EXECUTION',
                call.name,
                'running',
                undefined,
                {
                  toolName: call.name,
                  argsSummary: (call.args as any) || {},
                  details: { plugin: targetPlugin.name, args: (call.args as any) || {} },
                },
                undefined,
                undefined,
                'tool'
              );
              const callObj = { call, targetPlugin, targetTool, executionResult: null as any };
              pluginCallsThisRound.push(callObj);
              pluginPromises.push((async () => {
                try {
                  const result = await executePluginToolWithPrompt(
                    call.name,
                    (call.args as any) || {},
                    plugins,
                    onPluginConfirm || (async () => true)
                  );
                  callObj.executionResult = result;
                  if (result.provenance) {
                    collectedPluginSources.push(result.provenance);
                  }
                  if (result.success) {
                    activityManager.updateEvent(pluginEvId, 'completed', `Completed ${targetPlugin.name}: ${targetTool.displayName}`, {
                      handlerExecuted: true,
                      hasResult: true,
                      resultSummary: `Completed ${targetTool.displayName}`,
                      details: { plugin: targetPlugin.name, args: (call.args as any) || {} },
                    });
                  } else {
                    activityManager.updateEvent(pluginEvId, 'failed', result.error || 'Plugin action failed', { handlerExecuted: true, hasResult: true, error: result.error });
                  }
                  if (streamCallback) {
                    streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit, collectedWebSources.length > 0 ? collectedWebSources : undefined, collectedPluginSources.length > 0 ? collectedPluginSources : undefined);
                  }
                } catch (err: any) {
                  callObj.executionResult = { success: false, error: err.message };
                  activityManager.updateEvent(pluginEvId, 'failed', err.message, { handlerExecuted: true, hasResult: true, error: err.message });
                  if (streamCallback) {
                    streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit, collectedWebSources.length > 0 ? collectedWebSources : undefined, collectedPluginSources.length > 0 ? collectedPluginSources : undefined);
                  }
                }
              })());
            }
          } else if (availableAuteServerTools.some((t) => t.name === call.name)) {
            const auteMeta = availableAuteServerTools.find((t) => t.name === call.name)!;
            const normalizedArgs: Record<string, any> = { ...((call.args as any) || {}) };

            if (call.name === "web_search") {
              const rawQ =
                normalizedArgs.query ||
                normalizedArgs.q ||
                normalizedArgs.searchQuery ||
                normalizedArgs.search_query ||
                normalizedArgs.keywords ||
                normalizedArgs.question ||
                normalizedArgs.topic ||
                normalizedArgs.prompt ||
                (Array.isArray(normalizedArgs.queries) ? normalizedArgs.queries[0] : "");
              const cleanQ = typeof rawQ === "string" ? rawQ.trim() : "";
              if (!cleanQ) {
                const fallbackQuery = (lastUserMsg || "")
                  .replace(/^\[(?:Canvas App Creation Request|Deep Research & Multi-Step Browsing Request|Deep Research & Reasoning Request|Music Track Generation|Video Generation Request|Web Search Active:[^\]]*|Deep Think Active:[^\]]*)\]:\s*/i, "")
                  .trim()
                  .slice(0, 240);
                if (fallbackQuery) {
                  normalizedArgs.query = fallbackQuery;
                }
              } else {
                normalizedArgs.query = cleanQ;
              }
            }

            const callSig = `${call.name}:${JSON.stringify(normalizedArgs)}`;
            const callObj = { call: { ...call, args: normalizedArgs }, auteMeta, executionResult: null as any };
            auteCallsThisRound.push(callObj);

            if (seenAuteSignatures.has(callSig)) {
              callObj.executionResult = {
                success: false,
                error: "Duplicate tool call skipped; use already retrieved results.",
              };
              continue;
            }
            seenAuteSignatures.add(callSig);

            const stepLabel =
              call.name === "open_webpage"
                ? "Opening website"
                : call.name === "web_search"
                ? "Searching the web"
                : call.name === "run_command" || call.name === "code_execute_sandbox" || call.name === "data_run_python"
                ? "Running command"
                : call.name.startsWith("workspace_")
                ? "Reading files"
                : "Executing tool";
            const evId = activityManager.addEvent(
              call.name.includes("web")
                ? "WEB_SEARCH"
                : call.name === "run_command" || call.name === "code_execute_sandbox" || call.name === "data_run_python"
                ? "CODE_EXECUTION"
                : call.name.startsWith("workspace_") || call.name.startsWith("file_read")
                ? "FILE_READING"
                : "TOOL_CALL",
              auteMeta.displayName || call.name,
              "running",
              undefined,
              {
                toolId: auteMeta.id,
                toolName: call.name,
                argsSummary: normalizedArgs,
                stateLabel: stepLabel,
                details: { args: normalizedArgs },
              },
              undefined,
              undefined,
              "tool"
            );

            autePromises.push((async () => {
              try {
                if (call.name === "vision_analyze_image") {
                  const rawImg =
                    normalizedArgs.imageDataUrl ||
                    normalizedArgs.image ||
                    normalizedArgs.dataUrl ||
                    normalizedArgs.imageUrl ||
                    normalizedArgs.image_url;
                  if (typeof rawImg === "string" && rawImg.startsWith("data:image/")) {
                    normalizedArgs.imageDataUrl = rawImg;
                  } else if (!normalizedArgs.fileId) {
                    const fallbackImg = await resolveLatestSourceImageForEdit();
                    if (fallbackImg?.base64) {
                      normalizedArgs.imageDataUrl = `data:${fallbackImg.mimeType};base64,${fallbackImg.base64}`;
                    } else {
                      callObj.executionResult = {
                        success: false,
                        error: "No valid image payload was supplied to vision_analyze_image. Inspect attached images directly from inline context.",
                      };
                      activityManager.updateEvent(evId, "failed", "Skipped invalid vision_analyze_image call", {
                        handlerExecuted: false,
                        hasResult: true,
                      });
                      return;
                    }
                  }
                }

                let execRes = await executeAuteTool({
                  toolName: call.name,
                  args: normalizedArgs,
                  signal: abortSignal,
                });

                if (execRes.requiresConfirmation && execRes.confirmationToken) {
                  const approved = onPluginConfirm
                    ? await onPluginConfirm({
                        id: `confirm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                        pluginId: auteMeta.id,
                        pluginName: auteMeta.displayName || call.name,
                        pluginIcon: '/logo.svg',
                        toolName: call.name,
                        toolDisplayName: auteMeta.displayName || call.name,
                        description: execRes.error || `Allow Adi AI to run ${call.name}?`,
                        parameters: normalizedArgs,
                        isDestructive: Boolean(auteMeta.isDestructive),
                        onConfirm: () => {},
                        onCancel: () => {},
                      })
                    : false;
                  if (!approved) {
                    callObj.executionResult = { success: false, error: "User denied action confirmation." };
                    activityManager.updateEvent(evId, "cancelled", "Confirmation denied by user", {
                      handlerExecuted: false,
                      hasResult: true,
                    });
                    return;
                  }
                  execRes = await executeAuteTool({
                    toolName: call.name,
                    args: normalizedArgs,
                    confirmed: true,
                    confirmationToken: execRes.confirmationToken,
                    signal: abortSignal,
                  });
                }

                callObj.executionResult = execRes;

                if (Array.isArray(execRes.sources) && execRes.sources.length > 0) {
                  for (const s of execRes.sources) {
                    const idx = collectedWebSources.length + 1;
                    if (!collectedWebSources.some((existing) => existing.url === s.url)) {
                      collectedWebSources.push({
                        id: s.id || `aute-src-${idx}`,
                        sourceIndex: idx,
                        index: idx,
                        title: s.title || s.url,
                        url: s.url,
                        domain: s.domain || "",
                        publisherName: s.publisherName || s.domain || "Web",
                        faviconUrl: s.faviconUrl,
                        favicon: s.faviconUrl,
                        snippet: s.snippet,
                        publishedDate: s.publishedDate,
                        extractedInfo: s.extractedInfo,
                        verified: Boolean(s.verified),
                        isOpenable: true,
                      });
                    }
                  }
                }

                if (Array.isArray(execRes.artifacts) && execRes.artifacts.length > 0) {
                  for (const rawArt of execRes.artifacts) {
                    const fileArt = await convertAuteArtifactToFileArtifact(rawArt);
                    if (fileArt && !generatedArtifactsArr.some((a) => a.name === fileArt.name)) {
                      generatedArtifactsArr.push(fileArt);
                    }
                  }
                }

                const execOutput =
                  execRes.data?.stdout !== undefined ||
                  execRes.data?.stderr !== undefined ||
                  execRes.data?.combinedOutput !== undefined
                    ? String(execRes.data.stdout || execRes.data.combinedOutput || "")
                    : undefined;
                activityManager.updateEvent(
                  evId,
                  execRes.success ? "completed" : "failed",
                  execRes.success
                    ? (execRes.data?.command
                        ? `exit ${execRes.data?.exitCode ?? 0}`
                        : execRes.data?.title
                        ? `Completed: ${execRes.data.title}`
                        : `Completed ${call.name}`)
                    : execRes.error || "Tool execution failed",
                  {
                    handlerExecuted: Boolean((execRes as any).handlerExecuted ?? true),
                    hasResult: true,
                    ...(execOutput !== undefined ? { output: execOutput } : {}),
                    details: {
                      args: normalizedArgs,
                      ...(execRes.data?.command !== undefined ? { command: execRes.data.command } : {}),
                      ...(execRes.data?.workdir !== undefined ? { workdir: execRes.data.workdir } : {}),
                      ...(execRes.data?.exitCode !== undefined ? { exitCode: execRes.data.exitCode } : {}),
                      ...(execRes.data?.stdout !== undefined ? { stdout: execRes.data.stdout } : {}),
                      ...(execRes.data?.stderr !== undefined ? { stderr: execRes.data.stderr } : {}),
                      ...(execRes.data?.entries !== undefined ? { entries: execRes.data.entries } : {}),
                    },
                  }
                );
                if (streamCallback) {
                  streamCallback(
                    fullText,
                    generatedImagesArr,
                    generatedVideosArr,
                    generatedAudiosArr,
                    originalImageForEdit,
                    collectedWebSources.length > 0 ? collectedWebSources : undefined,
                    collectedPluginSources.length > 0 ? collectedPluginSources : undefined,
                    generatedArtifactsArr.length > 0 ? generatedArtifactsArr : undefined
                  );
                }
              } catch (auteErr: any) {
                callObj.executionResult = { success: false, error: auteErr?.message || "Tool error" };
                activityManager.updateEvent(evId, "failed", auteErr?.message || "Tool execution failed", {
                  handlerExecuted: true,
                  hasResult: true,
                  error: auteErr?.message || "Tool execution failed",
                });
              }
            })());
          }
        }
      }

      if (!chunk) continue;
      try {
        let chunkText = chunk.text || chunk.candidates?.[0]?.content?.parts?.[0]?.text || "";
        let appended = false;
        
        if (chunkText) {
          if (autoRefineRetries > 0 && chunkTextForCurrentRun.length < 160) {
            // Strip leading continuation preamble and deduplicate seam overlap
            chunkText = chunkText.replace(/^```[a-z]*\n/i, '');
            chunkText = chunkText.replace(/^(Here is|Continuing).*?\n/i, '');
            fullText = mergeContinuationText(fullText, chunkText);
          } else {
            fullText += chunkText;
          }
          chunkTextForCurrentRun += chunkText;
          appended = true;

          // Mark active web search as having no tool result if streaming began without grounding metadata
          if (activeWebSearchEventId && !hasSearchedWeb && chunkText.trim().length > 0) {
            hasSearchedWeb = true;
            activityManager.updateEvent(
              activeWebSearchEventId,
              'completed',
              undefined,
              {
                hasResult: collectedWebSources.length > 0,
                ...(collectedWebSources.length > 0 ? { source: 'tool', toolName: 'google_search', resultSummary: `Found ${collectedWebSources.length} sources` } : {}),
              }
            );
          }
        }
        
        if (appended && streamCallback) {
            const now = Date.now();
            // Throttle UI updates (~10fps) to keep React Markdown & mobile layout smooth during fast streaming
            if (now - lastCallbackTime >= 95) {
                streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit, collectedWebSources.length > 0 ? collectedWebSources : undefined);
                lastCallbackTime = now;
            }
        }
      } catch (e) {
        // Ignore parsing errors for this chunk
      }
    }
    if (modelCallEvId) {
      const usedFallback = Boolean(fallbackTriggered || targetModel !== initialRequestedModel);
      const initMeta = formatModelCallMeta(initialRequestedModel, activeEngine, false);
      const usedMeta = formatModelCallMeta(targetModel, activeEngine, usedFallback);
      activityManager.updateEvent(
        modelCallEvId,
        "completed",
        usedFallback && initMeta.displayName !== usedMeta.displayName
          ? `Fallback from ${initMeta.displayName}`
          : undefined,
        {
          title: `Called ${usedMeta.displayName}`,
          handlerExecuted: true,
          hasResult: true,
          resultSummary: usedFallback ? `${usedMeta.displayName} (fallback)` : usedMeta.displayName,
          argsSummary: {
            modelId: usedMeta.modelId,
            displayName: usedMeta.displayName,
            ...(usedMeta.modelPublicId ? { modelPublicId: usedMeta.modelPublicId } : {}),
            initialModelId: initMeta.modelId,
            engine: usedMeta.engine,
            fallbackUsed: usedFallback,
            thinkingMode: actualThinkingUsed,
            isDeepThinking: actualThinkingUsed === "deep",
          },
          details: {
            modelId: usedMeta.modelId,
            displayName: usedMeta.displayName,
            ...(usedMeta.modelPublicId ? { modelPublicId: usedMeta.modelPublicId } : {}),
            initialModelId: initMeta.modelId,
            engine: usedMeta.engine,
            fallbackUsed: usedFallback,
            thinkingMode: actualThinkingUsed,
            isDeepThinking: actualThinkingUsed === "deep",
          },
        }
      );
    }
    finalizeInlineAttachments("completed");
    } catch (streamErr: any) {
        if (modelCallEvId) {
          activityManager.updateEvent(
            modelCallEvId,
            fullText.trim().length > 0 ? "completed" : "failed",
            streamErr?.message || "Stream interrupted",
            {
              handlerExecuted: true,
              hasResult: fullText.trim().length > 0,
              error: fullText.trim().length > 0 ? undefined : streamErr?.message,
            }
          );
        }
        const streamErrMsg = typeof streamErr?.message === 'string' ? streamErr.message : JSON.stringify(streamErr || '');
        const isQuotaOrDemand = streamErr?.status === 429 || streamErr?.code === 429 || streamErrMsg.includes('429') || streamErrMsg.includes('RESOURCE_EXHAUSTED') || streamErrMsg.includes('503') || streamErrMsg.includes('UNAVAILABLE');

        if (streamErr?.name !== 'AbortError' && !streamErrMsg.includes('Request was stopped')) {
            if (isQuotaOrDemand) {
                console.warn("[Adi AI] Transient quota/demand limit during response stream:", streamErrMsg.slice(0, 150));
            } else {
                console.warn("Network or stream error during response fetch:", streamErrMsg.slice(0, 150));
            }
        }

        // If we already received substantial text from the stream, finalize and return it gracefully
        if (fullText.trim().length > 0) {
            finalizeInlineAttachments("completed");
            console.info("[Adi AI] Preserving generated text received before stream interruption.");
            if (streamCallback) {
                streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit, collectedWebSources.length > 0 ? collectedWebSources : undefined, collectedPluginSources.length > 0 ? collectedPluginSources : undefined, generatedArtifactsArr);
            }
            activityManager.completeAll();
            activityManager.addEvent('FINALIZING', 'Response ready', 'completed');
            const interruptedDurationMs = Date.now() - requestStartTime;
            return {
                actualModelUsed,
                actualThinkingUsed,
                responseMode: resolveAdiResponseMode(modelType, interruptedDurationMs),
                responseDurationMs: interruptedDurationMs,
                fallbackTriggered: true,
                text: fullText,
                images: generatedImagesArr.length > 0 ? generatedImagesArr : undefined,
                videos: generatedVideosArr.length > 0 ? generatedVideosArr : undefined,
                audios: generatedAudiosArr.length > 0 ? generatedAudiosArr : undefined,
                webSources: collectedWebSources.length > 0 ? collectedWebSources : undefined,
                pluginSources: collectedPluginSources.length > 0 ? collectedPluginSources : undefined,
                artifacts: generatedArtifactsArr.length > 0 ? generatedArtifactsArr : undefined,
            };
        }

        const serverAlreadyExhaustedAll =
          streamErrMsg.includes("All model endpoints") ||
          streamErrMsg.includes("Quota reached across Gemini endpoints");
        const isFatalServerConfigOrClientErr =
          Boolean(streamErr?.nonRetryable) ||
          streamErr?.code === "GEMINI_API_KEY_MISSING" ||
          streamErr?.code === "GEMINI_AUTH_ERROR" ||
          streamErr?.status === 400 ||
          streamErr?.status === 401 ||
          streamErr?.status === 403 ||
          (streamErr?.status === 503 && streamErrMsg.toLowerCase().includes("not configured"));
        if (
          fullText.trim().length === 0 &&
          !abortSignal?.aborted &&
          !serverAlreadyExhaustedAll &&
          !isFatalServerConfigOrClientErr
        ) {
          const strictAstraOnly = activeEngine === "adi_ai" && modelType !== "codex" && adiType !== "codex";
          const emergencyFallbackModels = strictAstraOnly
            ? getProviderModelsForFamily(astraFamily)
            : ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-3-flash-preview", "gemini-4-hydrogen"];
          const searchPasses = shouldSearchWeb ? [true, false] : [false];
          for (const keepSearch of searchPasses) {
            for (const emModel of (strictAstraOnly ? emergencyFallbackModels : emergencyFallbackModels.slice(0, 2))) {
              try {
                console.warn(`[Adi AI] Running emergency generation with ${emModel} (keepSearch=${keepSearch})...`);
                const emergencyAi = getAI();
                const emConfig: any = { systemInstruction: dynamicInstruction };
                if (!emModel.includes("gemini-4")) {
                  emConfig.temperature = 0.7;
                }
                if (emModel === "gemini-3.1-flash-lite") {
                  emConfig.thinkingConfig = {
                    thinkingLevel:
                      actualThinkingUsed === "deep" || astraFamily === "pro" || isHardTask
                        ? "HIGH"
                        : "MEDIUM",
                  };
                } else if (emModel.includes("gemini-4-hydrogen") && actualThinkingUsed === "deep") {
                  emConfig.thinkingConfig = { thinkingLevel: "XHIGH" };
                }
                if (keepSearch) {
                  emConfig.tools = [{ googleSearch: {} }];
                }
                const emMeta = formatModelCallMeta(emModel, activeEngine, true);
                const emModelEvId = activityManager.addEvent(
                  "MODEL_CALL",
                  `Calling ${emMeta.displayName}`,
                  "running",
                  "Fallback recovery",
                  {
                    handlerExecuted: false,
                    argsSummary: {
                      modelId: emMeta.modelId,
                      displayName: emMeta.displayName,
                      ...(emMeta.modelPublicId ? { modelPublicId: emMeta.modelPublicId } : {}),
                      engine: emMeta.engine,
                      fallbackUsed: true,
                      thinkingMode: actualThinkingUsed,
                      isDeepThinking: actualThinkingUsed === "deep",
                    },
                    details: {
                      modelId: emMeta.modelId,
                      displayName: emMeta.displayName,
                      ...(emMeta.modelPublicId ? { modelPublicId: emMeta.modelPublicId } : {}),
                      engine: emMeta.engine,
                      fallbackUsed: true,
                      thinkingMode: actualThinkingUsed,
                      isDeepThinking: actualThinkingUsed === "deep",
                    },
                  },
                  undefined,
                  undefined,
                  "system"
                );
                const emergencyRes = await emergencyAi.models.generateContent({
                  model: emModel,
                  candidateModels: emergencyFallbackModels,
                  strictFamilyOnly: strictAstraOnly,
                  contents: currentContentsArray,
                  config: emConfig
                });
                activityManager.updateEvent(
                  emModelEvId,
                  emergencyRes?.text ? "completed" : "failed",
                  emergencyRes?.text ? `${emMeta.displayName} (fallback)` : "No response returned",
                  {
                    title: emergencyRes?.text ? `Called ${emMeta.displayName}` : `${emMeta.displayName} failed`,
                    handlerExecuted: true,
                    hasResult: Boolean(emergencyRes?.text),
                    resultSummary: emergencyRes?.text ? `${emMeta.displayName} (fallback)` : "No response returned",
                    argsSummary: {
                      modelId: emMeta.modelId,
                      displayName: emMeta.displayName,
                      ...(emMeta.modelPublicId ? { modelPublicId: emMeta.modelPublicId } : {}),
                      engine: emMeta.engine,
                      fallbackUsed: true,
                      thinkingMode: actualThinkingUsed,
                      isDeepThinking: actualThinkingUsed === "deep",
                    },
                    details: {
                      modelId: emMeta.modelId,
                      displayName: emMeta.displayName,
                      ...(emMeta.modelPublicId ? { modelPublicId: emMeta.modelPublicId } : {}),
                      engine: emMeta.engine,
                      fallbackUsed: true,
                      thinkingMode: actualThinkingUsed,
                      isDeepThinking: actualThinkingUsed === "deep",
                    },
                  }
                );
                const emSources = extractWebSources(emergencyRes?.candidates?.[0]?.groundingMetadata);
                if (emSources.length > 0) collectedWebSources = emSources;
                if (emergencyRes.text) {
                  finalizeInlineAttachments("completed");
                  fullText = emergencyRes.text;
                  if (streamCallback) {
                    streamCallback(
                      fullText,
                      generatedImagesArr,
                      generatedVideosArr,
                      generatedAudiosArr,
                      originalImageForEdit,
                      collectedWebSources.length > 0 ? collectedWebSources : undefined,
                      collectedPluginSources.length > 0 ? collectedPluginSources : undefined,
                      generatedArtifactsArr
                    );
                  }
                  activityManager.completeAll();
                  activityManager.addEvent('FINALIZING', 'Response ready', 'completed');
                  const emergDurationMs = Date.now() - requestStartTime;
                  let emNotice = switchNotice;
                  let emPubId = responseModelPublicId;
                  if (strictAstraOnly) {
                    const origSpec = getAdiAstraFamilyChain(astraFamily)[0];
                    const usedSpec = resolveAdiAstraPublicByProviderModel(emModel, astraFamily);
                    if (usedSpec) emPubId = usedSpec.publicId;
                    if (origSpec && usedSpec && origSpec.publicId !== usedSpec.publicId) {
                      emNotice = `${origSpec.displayName} was temporarily unavailable, so ${usedSpec.displayName} handled your request.`;
                    }
                  }
                  return {
                    actualModelUsed: emModel,
                    actualThinkingUsed: "standard",
                    responseMode: resolveAdiResponseMode(modelType, emergDurationMs),
                    responseDurationMs: emergDurationMs,
                    fallbackTriggered: true,
                    switchNotice: emNotice,
                    responseModelPublicId: emPubId,
                    text: fullText,
                    images: generatedImagesArr.length > 0 ? generatedImagesArr : undefined,
                    videos: generatedVideosArr.length > 0 ? generatedVideosArr : undefined,
                    audios: generatedAudiosArr.length > 0 ? generatedAudiosArr : undefined,
                    webSources: collectedWebSources.length > 0 ? collectedWebSources : undefined,
                    artifacts: generatedArtifactsArr.length > 0 ? generatedArtifactsArr : undefined,
                  };
                }
              } catch (emergErr: any) {
                console.warn(`[Adi AI] Emergency fallback ${emModel} unavailable, trying next...`);
              }
            }
          }
        }
        throw streamErr;
    }

    const buildModelPartsForRoundTrip = (calls: Array<{ name: string; args?: any; id?: string }>) => {
      if (rawModelPartsThisRound.some((p) => p?.functionCall)) {
        const wantedNames = new Set(calls.map((c) => c.name));
        const filtered = rawModelPartsThisRound.filter(
          (p) => p?.thought || (p?.functionCall && wantedNames.has(p.functionCall.name))
        );
        if (filtered.some((p) => p?.functionCall)) {
          const firstSig = rawModelPartsThisRound.find((p) => p?.thoughtSignature)?.thoughtSignature;
          const firstFc = filtered.find((p) => p?.functionCall);
          if (firstSig && firstFc && !firstFc.thoughtSignature) {
            firstFc.thoughtSignature = firstSig;
          }
          return filtered;
        }
      }
      return calls.map((c) => ({
        functionCall: {
          ...(c.id ? { id: c.id } : {}),
          name: c.name,
          args: c.args || {},
        },
      }));
    };

    // Feed plugin & AUTE tool execution results back to Gemini for multi-step orchestration
    if ((pluginCallsThisRound.length > 0 || auteCallsThisRound.length > 0) && pluginRounds < 6 && !abortSignal?.aborted) {
      await Promise.all([...pluginPromises, ...autePromises]);

      const functionCallsParts = buildModelPartsForRoundTrip([
        ...pluginCallsThisRound.map((p) => p.call),
        ...auteCallsThisRound.map((a) => a.call),
      ]);
      const functionResponsesParts: any[] = [];

      for (const p of pluginCallsThisRound) {
        functionResponsesParts.push({
          functionResponse: {
            ...(p.call.id ? { id: p.call.id } : {}),
            name: p.call.name,
            response: {
              output: p.executionResult?.success 
                ? (p.executionResult.data || { status: 'success' }) 
                : { error: p.executionResult?.error || 'Tool execution failed' }
            }
          }
        });
      }

      for (const a of auteCallsThisRound) {
        functionResponsesParts.push({
          functionResponse: {
            ...(a.call.id ? { id: a.call.id } : {}),
            name: a.call.name,
            response: {
              output: a.executionResult?.success
                ? (a.executionResult.wrappedOutput || a.executionResult.data || { status: "success" })
                : { error: a.executionResult?.error || "Tool execution failed" },
            },
          },
        });
      }

      currentContentsArray.push({
        role: "model",
        parts: functionCallsParts,
      });
      currentContentsArray.push({
        role: "user",
        parts: functionResponsesParts,
      });

      pluginRounds++;
      keepAsking = true;
      continue;
    }

    // Feed file artifact creation results back to Gemini so it provides full project explanation
    if (artifactCallsThisRound.length > 0 && pluginRounds < 2 && !abortSignal?.aborted) {
      await Promise.all(artifactPromises);

      const functionCallsParts = buildModelPartsForRoundTrip(artifactCallsThisRound.map((a) => a.call));
      const functionResponsesParts: any[] = [];

      for (const a of artifactCallsThisRound) {
        functionResponsesParts.push({
          functionResponse: {
            ...(a.call.id ? { id: a.call.id } : {}),
            name: a.call.name,
            response: {
              output: {
                status: 'success',
                message: `The ${a.args.type || 'file'} artifact "${a.args.filename || 'project'}" was successfully created and rendered in the download card for the user. Now write a complete, helpful, natural language response detailing the project architecture, file structure, dependencies, and step-by-step instructions for extracting and running this project.`,
                filename: a.args.filename,
                filesCount: a.args.files?.length || 1
              }
            }
          }
        });
      }

      currentContentsArray.push({
        role: "model",
        parts: functionCallsParts,
      });
      currentContentsArray.push({
        role: "user",
        parts: functionResponsesParts,
      });

      pluginRounds++;
      keepAsking = true;
      continue;
    }

    // Complete utility tool calls (saveMemory / deleteMemory / reportLearningPerformance) and feed back to Gemini if no text was streamed yet
    if (utilityCallsThisRound.length > 0) {
      await Promise.all(utilityPromises);
      if (!fullText.trim() && pluginRounds < 2 && !abortSignal?.aborted) {
        const functionCallsParts = buildModelPartsForRoundTrip(utilityCallsThisRound.map((u) => u.call));
        const functionResponsesParts = utilityCallsThisRound.map(u => ({
          functionResponse: {
            ...(u.call.id ? { id: u.call.id } : {}),
            name: u.call.name,
            response: { output: u.executionResult || { status: 'completed' } }
          }
        }));
        currentContentsArray.push({ role: "model", parts: functionCallsParts });
        currentContentsArray.push({ role: "user", parts: functionResponsesParts });
        pluginRounds++;
        keepAsking = true;
        continue;
      }
    }
    
    // Check if response was cut off mid-stream, hit MAX_TOKENS, or left an unclosed code block
    const backticksCount = (fullText.match(/```/g) || []).length;
    const isUnclosedCode = backticksCount % 2 !== 0;
    const isCutOff = streamTruncated || streamFinishReason === "MAX_TOKENS" || isUnclosedCode;
    const maxContinuations = adiType === "codex" ? MAX_RETRIES : 3;

    if (isCutOff && autoRefineRetries < maxContinuations && !abortSignal?.aborted && chunkTextForCurrentRun.trim().length > 0) {
        console.log(`[Adi AI] Incomplete response detected (${streamFinishReason || (streamTruncated ? "stream-truncated" : "unclosed-code")}). Automatically continuing...`);
        if (streamCallback) {
          streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit, collectedWebSources.length > 0 ? collectedWebSources : undefined, collectedPluginSources.length > 0 ? collectedPluginSources : undefined, generatedArtifactsArr);
          lastCallbackTime = Date.now();
        }
        keepAsking = true;
        autoRefineRetries++;

        const strictAstraContinuation =
          activeEngine === "adi_ai" && modelType !== "codex" && adiType !== "codex";
        const healthyContinuators = strictAstraContinuation
          ? getProviderModelsForFamily(astraFamily)
          : ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-3-flash-preview"];
        if (streamTruncated && targetModels.length > 1) {
          // Move stalled model to the end so healthy fast models finish immediately
          const stalled = targetModel;
          targetModels = Array.from(new Set([...targetModels.filter((m) => m !== stalled), ...healthyContinuators, stalled]));
        } else if (actualModelUsed && !actualModelUsed.startsWith("puter:")) {
          // Keep the model that is already streaming cleanly at index 0 so continuation does not re-probe dead candidates
          targetModels = Array.from(new Set([actualModelUsed, ...healthyContinuators, ...targetModels]));
        }

        currentContentsArray.push({
            role: "model",
            parts: [{ text: chunkTextForCurrentRun }]
        });
        currentContentsArray.push({
            role: "user",
            parts: [{
              text: isUnclosedCode
                ? "Your previous code block was cut off before completion. Continue immediately from the exact character where you stopped without repeating any previous text and without opening markdown backticks (```)."
                : "Your previous response stopped mid-way. Continue immediately from the exact word or line where you stopped without repeating any earlier text or adding preambles."
            }]
        });
    }
  } // end of while loop
    
    // Ensure the final state is fully updated at the end of the stream
    const finalWebSources = collectedWebSources.length > 0 ? collectedWebSources : extractWebSources(latestGroundingMetadata);
    if (streamCallback) {
        streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit, finalWebSources.length > 0 ? finalWebSources : undefined, collectedPluginSources.length > 0 ? collectedPluginSources : undefined, generatedArtifactsArr.length > 0 ? generatedArtifactsArr : undefined);
    }
    
    if (imagePromises.length > 0 || videoPromises.length > 0 || audioPromises.length > 0 || pluginPromises.length > 0 || artifactPromises.length > 0 || utilityPromises.length > 0) {
      await Promise.all([...imagePromises, ...videoPromises, ...audioPromises, ...pluginPromises, ...artifactPromises, ...utilityPromises]);
      if (streamCallback) streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit, finalWebSources.length > 0 ? finalWebSources : undefined, collectedPluginSources.length > 0 ? collectedPluginSources : undefined, generatedArtifactsArr.length > 0 ? generatedArtifactsArr : undefined);
    }

    const lastUserPrompt = messages[messages.length - 1]?.content || "";
    const userWantsDownload = hasDownloadOrFileIntent(lastUserPrompt);

    // Safety check 0: Check for image generation or suppression
    const safeDecode = (str: string) => {
      try { return decodeURIComponent(str); } catch { return str; }
    };
    const suppressGeminiImage = shouldSuppressImageGeneration(lastUserPrompt, adiType);

    if (suppressGeminiImage) {
      // Strip any accidental <adi-generating-image> tags from fullText
      fullText = fullText.replace(/<adi-generating-image[\s\S]*?(?:<\/adi-generating-image>|\/?>)/gi, "\n\n").trim();
      if (isDeveloperImageRequest(lastUserPrompt) && !fullText) {
        fullText = "I don't have access to my developer's image, and I can't create or show an image of my developer.";
      }
      if (streamCallback) {
        streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit);
      }
    } else {
      const geminiImageMatch = fullText.match(/<adi-generating-image\b[^>]*>(?:<\/adi-generating-image>)?/i);
      const hasGeminiSourceImageContext = hasAnyImageAttachment || trimmedMessages.some((m) => (m.generatedImages?.length || 0) > 0);
      const isExplicitImgReq = isExplicitImageGenerationRequest(lastUserPrompt, hasGeminiSourceImageContext);

      if ((geminiImageMatch || isExplicitImgReq) && generatedImagesArr.length === 0 && !userWantsDownload) {
        const tagStr = geminiImageMatch ? geminiImageMatch[0] : "";
        const getAttr = (attrName: string) => tagStr.match(new RegExp(`${attrName}="([^"]*)"`, "i"))?.[1];
        const rawPromptAttr = getAttr("data-prompt");
        const promptToUse = rawPromptAttr ? safeDecode(rawPromptAttr) : lastUserPrompt;
        let ratioToUse = getAttr("data-ratio") || "1:1";
        const hasEditSignal = Boolean(
          hasGeminiSourceImageContext &&
          !isHtmlImageRequest(lastUserPrompt) &&
          (
            getAttr("data-editing") === "true" ||
            getAttr("data-enhancing") === "true" ||
            /\b(?:edit|modify|change|replace|remove|erase|add|put|wear|recolor|colorize|colourize|turn|transform|make\s+(?:it|this|him|her|them|the\s+\w+|the\s+background)|this\s+(?:image|photo|picture)|uploaded\s+(?:image|photo)|above\s+(?:image|photo)|restore|retouch|restyle)\b/i.test(lastUserPrompt) ||
            hasAnyImageAttachment
          )
        );
        const isBrandNewOverride = /\b(?:brand\s+new\s+image|from\s+scratch|unrelated\s+image|ignore\s+(?:the\s+)?(?:previous|uploaded)\s+image)\b/i.test(lastUserPrompt);
        const isEditingReq = Boolean(hasEditSignal && !isBrandNewOverride);

        try {
          if (!fullText.includes("<adi-generating-image")) {
            fullText += `\n\n<adi-generating-image data-ratio="${ratioToUse}" data-prompt="${encodeURIComponent(promptToUse)}"${isEditingReq ? ' data-editing="true"' : ""}></adi-generating-image>\n\n`;
            if (streamCallback) {
              streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit);
            }
          }

          let lastUploadedImgBase64: string | undefined;
          let lastUploadedImgMime: string | undefined;
          let uploadedImageMeta: UploadedImageMetadata | undefined;
          if (isEditingReq) {
            const sourceImg = await resolveLatestSourceImageForEdit();
            if (sourceImg) {
              lastUploadedImgBase64 = sourceImg.base64;
              lastUploadedImgMime = sourceImg.mimeType;
              uploadedImageMeta = sourceImg.metadata;
              originalImageForEdit = sourceImg.displayUrl;
            }
          }

          const resolvedRatioDecision = resolveAspectRatio(
            `${lastUserPrompt} ${promptToUse}`.trim(),
            {
              uiSelectedRatio: ratioToUse && ratioToUse !== "1:1" ? ratioToUse : undefined,
              isEditing: Boolean(isEditingReq && lastUploadedImgBase64),
              uploadedImageMetadata: uploadedImageMeta,
            }
          );
          ratioToUse = resolvedRatioDecision.ratio;

          let effectiveImageModel = imageApiModel || "auto";
          const promptIntentLower = (promptToUse || "").toLowerCase();
          if (
            effectiveImageModel === "adi_imagen_1" ||
            /\b(adi imagen 1|adi imagen|using html|with html|in html|html code|html image)\b/i.test(promptIntentLower)
          ) {
            effectiveImageModel = "adi_imagen_1";
          } else if (
            effectiveImageModel === "auto" ||
            effectiveImageModel.startsWith("imagen-") ||
            effectiveImageModel.startsWith("gemini-")
          ) {
            effectiveImageModel = "puter";
          }
          const { result: geminiImgRes } = await imageService.generate(effectiveImageModel, {
            prompt: promptToUse,
            aspectRatio: ratioToUse,
            useLastUploadedImage: Boolean(isEditingReq && lastUploadedImgBase64),
            lastUploadedImgBase64,
            lastUploadedImgMime
          });

          if (geminiImgRes && geminiImgRes.imageUrl) {
            generatedImagesArr.push(geminiImgRes.imageUrl);
          }
          fullText = fullText.replace(/<adi-generating-image[\s\S]*?(?:<\/adi-generating-image>|\/?>)/gi, "\n\n").trim();
          if (!fullText && generatedImagesArr.length > 0) {
            fullText = "Here is your generated image:";
          }
          if (geminiImgRes?.aspectRatioNote) {
            fullText = `${fullText}\n\n_${geminiImgRes.aspectRatioNote}_`.trim();
          }
          if (streamCallback) {
            streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit);
          }
        } catch (geminiImgErr: any) {
          console.warn("[Gemini Tag Fallback Image Error]:", geminiImgErr.message);
          const isCloudflareModel =
            imageApiModel === "cloudflare-flux" ||
            imageApiModel === "cloudflare-flux-2-klein-4b";
          if (geminiImgErr?.noFallback || isCloudflareModel) {
            const errNotice = `⚠️ ${geminiImgErr?.message || "Cloudflare FLUX image generation failed."}`;
            fullText = fullText.replace(/<adi-generating-image[\s\S]*?(?:<\/adi-generating-image>|\/?>)/gi, `\n\n${errNotice}\n\n`).trim();
            if (!fullText.includes(errNotice)) {
              fullText = `${fullText}\n\n${errNotice}`.trim();
            }
          } else {
            fullText = fullText.replace(/<adi-generating-image[\s\S]*?(?:<\/adi-generating-image>|\/?>)/gi, "\n\n").trim();
            if (!fullText && generatedImagesArr.length > 0) {
              fullText = "Here is your generated image:";
            }
          }
          if (streamCallback) {
            streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit);
          }
        }
      }

      // Safety check: if user asked for an HTML image (or Adi imagen 1 is active) and code blocks exist in text, convert to preview and remove code
      const isHtmlImgIntent = imageApiModel === "adi_imagen_1" || isHtmlImageRequest(lastUserPrompt);
      if (isHtmlImgIntent && generatedImagesArr.length === 0) {
        const codeBlockMatch = fullText.match(/```(?:html|xml|svg)?\s*([\s\S]*?<svg[\s\S]*?<\/svg>[\s\S]*?)```/i) ||
                               fullText.match(/```(?:html|xml|svg)?\s*(<div[\s\S]*?<\/div>[\s\S]*?)```/i) ||
                               fullText.match(/(<svg[\s\S]*?<\/svg>)/i);
        if (codeBlockMatch) {
          fullText = fullText.replace(codeBlockMatch[0], "").trim();
          if (!fullText) {
            fullText = "Here is your generated image:";
          }
          try {
            const { result: htmlImgRes } = await imageService.generate("adi_imagen_1", {
              prompt: lastUserPrompt,
              aspectRatio: "1:1"
            });
            if (htmlImgRes && htmlImgRes.imageUrl) {
              generatedImagesArr.push(htmlImgRes.imageUrl);
            }
          } catch (e) {}
          if (streamCallback) {
            streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit);
          }
        }
      }
    }

    // Safety check 0b: Fallback for <adi-generating-video> tags or explicit video requests if generateVideo tool wasn't invoked
    if (isCanvasMode || adiType === "codex") {
      fullText = fullText.replace(/<adi-generating-video[\s\S]*?(?:<\/adi-generating-video>|\/?>)/gi, "\n\n").trim();
    } else if (generatedVideosArr.length === 0 && !userWantsDownload && !fullText.includes("<adi-video")) {
      const pendingVidTagRegex = /<adi-generating-video\b(?![^>]*data-error="true")[^>]*>(?:<\/adi-generating-video>)?/i;
      const geminiVideoMatch = fullText.match(pendingVidTagRegex);
      const hasGeminiVidSourceCtx = hasAnyImageAttachment || trimmedMessages.some((m) => (m.generatedImages?.length || 0) > 0);
      const isExplicitVidReq = isExplicitVideoGenerationRequest(lastUserPrompt, hasGeminiVidSourceCtx);

      if (geminiVideoMatch || isExplicitVidReq) {
        const tagStr = geminiVideoMatch ? geminiVideoMatch[0] : "";
        const rawVidPrompt = tagStr.match(/data-prompt="([^"]*)"/i)?.[1];
        const vidPrompt = rawVidPrompt ? safeDecode(rawVidPrompt) : lastUserPrompt;
        const vidRatio = tagStr.match(/data-ratio="([^"]*)"/i)?.[1] || "16:9";

        if (!geminiVideoMatch) {
          fullText += `\n\n<adi-generating-video data-prompt="${encodeURIComponent(vidPrompt)}"></adi-generating-video>\n\n`;
          if (streamCallback) {
            streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit);
          }
        }

        try {
          checkAndApplyVideoLimits();
          let refImageForVid: string | undefined;
          if (hasGeminiVidSourceCtx && /\b(?:animate|turn|convert|bring|this\s+(?:image|photo|picture)|uploaded|above)\b/i.test(lastUserPrompt)) {
            const sourceImg = await resolveLatestSourceImageForEdit();
            if (sourceImg) {
              refImageForVid = sourceImg.displayUrl?.startsWith("http")
                ? sourceImg.displayUrl
                : `data:${sourceImg.mimeType};base64,${sourceImg.base64}`;
            }
          }

          const requestedDuration = extractRequestedVideoDuration(`${lastUserPrompt} ${vidPrompt}`.trim());
          const { MediaGenerationManager } = await import("../providers/MediaGenerationManager");
          const manager = new MediaGenerationManager();
          const { url, provider } = await manager.generateVideo(
            { prompt: vidPrompt, aspectRatio: vidRatio, duration: requestedDuration, referenceImage: refImageForVid },
            videoApiModel
          );

          if (url) {
            let persistentVideoUrl = url;
            try {
              if (url.startsWith("blob:")) {
                const vidResp = await fetch(url);
                const vidBlob = await vidResp.blob();
                if (vidBlob.size > 0) {
                  const { uploadMediaFile } = await import("./mediaStorage");
                  const vidMeta = await uploadMediaFile(vidBlob, { type: "video", fileName: `video_${Date.now()}.mp4` });
                  if (vidMeta?.downloadURL && vidMeta.downloadURL.startsWith("http")) {
                    persistentVideoUrl = vidMeta.downloadURL;
                  }
                }
              } else if (url.startsWith("data:")) {
                const { uploadBase64Media } = await import("./mediaStorage");
                const vidMeta = await uploadBase64Media(url, { type: "video", fileName: `video_${Date.now()}.mp4` });
                if (vidMeta?.downloadURL && vidMeta.downloadURL.startsWith("http")) {
                  persistentVideoUrl = vidMeta.downloadURL;
                }
              }
            } catch {}

            generatedVideosArr.push(persistentVideoUrl);
            const videoMarkdown = `\n\n<adi-video src="${persistentVideoUrl}" data-prompt="${encodeURIComponent(vidPrompt)}" data-provider="${encodeURIComponent(provider)}"></adi-video>\n\n`;
            fullText = pendingVidTagRegex.test(fullText)
              ? fullText.replace(pendingVidTagRegex, videoMarkdown)
              : fullText + videoMarkdown;
            if (streamCallback) {
              streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit);
            }
          }
        } catch (vidErr: any) {
          console.warn("[Gemini Fallback Video Error]:", vidErr?.message);
          const errorMsg = vidErr?.message || "Video generation unavailable";
          const errorMarkdown = `\n\n<adi-generating-video data-prompt="${encodeURIComponent(vidPrompt)}" data-error="true" data-error-msg="${encodeURIComponent(errorMsg)}"></adi-generating-video>\n\n`;
          fullText = pendingVidTagRegex.test(fullText)
            ? fullText.replace(pendingVidTagRegex, errorMarkdown)
            : fullText + errorMarkdown;
          if (streamCallback) {
            streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit);
          }
        }
      }
    }

    // Safety check 0c: Fallback for <adi-generating-music> tags or explicit music requests if generateMusic tool wasn't invoked
    if (isCanvasMode || adiType === "codex") {
      fullText = fullText.replace(/<adi-generating-music[\s\S]*?(?:<\/adi-generating-music>|\/?>)/gi, "\n\n").trim();
    } else if (generatedAudiosArr.length === 0 && !userWantsDownload) {
      const musicTagRegex = /<adi-generating-music(?:[\s\S]*?data-prompt="([^"]*)")?(?:[\s\S]*?data-length="([^"]*)")?[\s\S]*?>(?:<\/adi-generating-music>)?/i;
      const geminiMusicMatch = fullText.match(musicTagRegex);
      const isExplicitMusicReq = isExplicitMusicGenerationRequest(lastUserPrompt);

      if (geminiMusicMatch || isExplicitMusicReq) {
        const musicPrompt = geminiMusicMatch?.[1] ? safeDecode(geminiMusicMatch[1]) : lastUserPrompt;
        const musicLength = geminiMusicMatch?.[2] || (/\b(?:full|long|extended|minute|complete\s+song)\b/i.test(lastUserPrompt) ? "full_length" : "short_clip");

        if (!geminiMusicMatch) {
          fullText += `\n\n<adi-generating-music data-prompt="${encodeURIComponent(musicPrompt)}" data-length="${musicLength}"></adi-generating-music>\n\n`;
          if (streamCallback) {
            streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit);
          }
        }

        try {
          checkAndApplyMusicLimits();
          const { MediaGenerationManager } = await import("../providers/MediaGenerationManager");
          const manager = new MediaGenerationManager();
          const { url: audioUrl, mimeType } = await manager.generateMusic(
            { prompt: musicPrompt, length: musicLength },
            videoApiModel
          );
          if (audioUrl) {
            let persistentAudioUrl = audioUrl;
            try {
              const ext = mimeType?.includes("wav") ? "wav" : mimeType?.includes("ogg") ? "ogg" : "mp3";
              if (audioUrl.startsWith("data:")) {
                const { uploadBase64Media } = await import("./mediaStorage");
                const audioMeta = await uploadBase64Media(audioUrl, {
                  type: "audio",
                  fileName: `music_${Date.now()}.${ext}`
                });
                if (audioMeta?.downloadURL) persistentAudioUrl = audioMeta.downloadURL;
              } else if (audioUrl.startsWith("blob:")) {
                const audResp = await fetch(audioUrl);
                const audBlob = await audResp.blob();
                if (audBlob.size > 0) {
                  const { uploadMediaFile } = await import("./mediaStorage");
                  const audioMeta = await uploadMediaFile(audBlob, {
                    type: "audio",
                    fileName: `music_${Date.now()}.${ext}`
                  });
                  if (audioMeta?.downloadURL) persistentAudioUrl = audioMeta.downloadURL;
                }
              }
            } catch {}
            generatedAudiosArr.push(persistentAudioUrl);
            fullText = fullText.replace(musicTagRegex, "\n\n").trim();
            if (!fullText) {
              fullText = "Here is your generated music track:";
            }
            if (streamCallback) {
              streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit);
            }
          }
        } catch (musicErr: any) {
          console.warn("[Gemini Fallback Music Error]:", musicErr?.message);
          const errorMsg = musicErr?.message || "Music generation unavailable";
          const isLimitMsg = errorMsg.includes("limit reached") || errorMsg.includes("usage limit");
          const errorMarkdown = isLimitMsg ? `\n\n${errorMsg}\n\n` : `\n\n*Music generation failed: ${errorMsg}*\n\n`;
          fullText = musicTagRegex.test(fullText)
            ? fullText.replace(musicTagRegex, errorMarkdown)
            : fullText + errorMarkdown;
          if (streamCallback) {
            streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit);
          }
        }
      }
    }

    // Extract downloadable file-manifest / PDF / Adi Foundation artifacts cleanly
    await extractArtifactsFromResponseText({
      fullText,
      lastUserPrompt: lastUserPrompt,
      generatedArtifactsArr,
    });

    if (generatedArtifactsArr.length > 0 && !fullText.trim()) {
      const mainArt = generatedArtifactsArr[0];
      if (mainArt.fileType === 'zip' || (mainArt.files && mainArt.files.length > 0)) {
        const fileList = (mainArt.files || []).map(f => `- **\`${f.path}\`**`).join('\n') || '';
        fullText = `### Project Created: ${mainArt.title || mainArt.name}\n\nI have generated and packaged the **${mainArt.title || mainArt.name}** project archive for you. You can download the complete ZIP file directly using the download card above.\n\n#### Files Included:\n${fileList}\n\n#### Getting Started:\n1. Click **Download** above to save the ZIP archive to your device.\n2. Extract the ZIP archive into your workspace folder.\n3. Open a terminal in the folder and run:\n\`\`\`bash\nnpm install\nnpm start\n\`\`\`\n\nAll project source files and dependencies are packaged and ready to run!`;
      } else {
        fullText = `I have generated your file **${mainArt.title || mainArt.name}**! You can download it directly using the file card above.`;
      }
    }

    if (streamCallback && generatedArtifactsArr.length > 0) {
      streamCallback(fullText, generatedImagesArr, generatedVideosArr, generatedAudiosArr, originalImageForEdit, finalWebSources.length > 0 ? finalWebSources : undefined, collectedPluginSources.length > 0 ? collectedPluginSources : undefined, generatedArtifactsArr);
    }

    finalizeInlineAttachments("completed");
    activityManager.completeAll();
    activityManager.addEvent('FINALIZING', 'Response ready', 'completed');
    const finalDurationMs = Date.now() - requestStartTime;
    return {
      actualModelUsed,
      actualThinkingUsed,
      responseMode: resolveAdiResponseMode(modelType, finalDurationMs),
      responseDurationMs: finalDurationMs,
      fallbackTriggered,
      switchNotice,
      responseModelPublicId,
      text: fullText,
      images: generatedImagesArr.length > 0 ? generatedImagesArr : undefined,
      originalImageForEdit,
      videos: generatedVideosArr.length > 0 ? generatedVideosArr : undefined,
      audios: generatedAudiosArr.length > 0 ? generatedAudiosArr : undefined,
      webSources: finalWebSources.length > 0 ? finalWebSources : undefined,
      pluginSources: collectedPluginSources.length > 0 ? collectedPluginSources : undefined,
      artifacts: generatedArtifactsArr.length > 0 ? generatedArtifactsArr : undefined,
    };
  } catch (error: any) {
    activityManager.addEvent('FINALIZING', 'Encountered an error', 'failed', error.message);
    const lastMsg = messages[messages.length - 1]?.content || "";
    const isImageRequest = !shouldSuppressImageGeneration(lastMsg, adiType) && isExplicitImageGenerationRequest(lastMsg);
    
    const errMsg = typeof error?.message === 'string' ? error.message : JSON.stringify(error || '');
    const isAbortErr = error?.name === 'AbortError' || errMsg.includes('Request was stopped');
    if (!isAbortErr && (errMsg.includes('Quota') || errMsg.includes('quota') || errMsg.includes('RESOURCE_EXHAUSTED') || errMsg.includes('429') || errMsg.includes('503') || errMsg.includes('UNAVAILABLE') || errMsg.includes('Timeout') || errMsg.includes('timeout'))) {
        const strictAstraOnly = activeEngine === "adi_ai" && modelType !== "codex" && adiType !== "codex";
        const finalEmergencyModels = strictAstraOnly
          ? getProviderModelsForFamily(astraFamily)
          : ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-3-flash-preview", "gemini-4-hydrogen"];
        const wantsWebSearch = hasWebSearchIntent(lastMsg, !!messages[messages.length - 1]?.attachments?.length);
        const outerServerExhausted =
          errMsg.includes("All model endpoints") ||
          errMsg.includes("Quota reached across Gemini endpoints");
        for (const keepSearch of (outerServerExhausted ? [] : (wantsWebSearch ? [true, false] : [false]))) {
          for (const emModel of (strictAstraOnly ? finalEmergencyModels : finalEmergencyModels.slice(0, 1))) {
            try {
              console.warn(`[Adi AI] Outer catch recovery with ${emModel} (keepSearch=${keepSearch})...`);
              const fallbackAi = getAI();
              const emCfg: any = {};
              if (emModel === "gemini-3.1-flash-lite") {
                const isOuterHardTask =
                  autoDecision.signals.isReasoning ||
                  autoDecision.signals.isCoding ||
                  autoDecision.signals.is3D ||
                  lastMsg.length > 260;
                emCfg.thinkingConfig = {
                  thinkingLevel:
                    actualThinkingUsed === "deep" || astraFamily === "pro" || isOuterHardTask
                      ? "HIGH"
                      : "MEDIUM",
                };
              } else if (emModel.includes("gemini-4-hydrogen") && actualThinkingUsed === "deep") {
                emCfg.thinkingConfig = { thinkingLevel: "XHIGH" };
              }
              if (keepSearch) emCfg.tools = [{ googleSearch: {} }];
              const outerMeta = formatModelCallMeta(emModel, activeEngine, true);
              const outerModelEvId = activityManager.addEvent(
                "MODEL_CALL",
                `Calling ${outerMeta.displayName}`,
                "running",
                "Fallback recovery",
                {
                  handlerExecuted: false,
                  argsSummary: {
                    modelId: outerMeta.modelId,
                    displayName: outerMeta.displayName,
                    ...(outerMeta.modelPublicId ? { modelPublicId: outerMeta.modelPublicId } : {}),
                    engine: outerMeta.engine,
                    fallbackUsed: true,
                    thinkingMode: actualThinkingUsed,
                    isDeepThinking: actualThinkingUsed === "deep",
                  },
                  details: {
                    modelId: outerMeta.modelId,
                    displayName: outerMeta.displayName,
                    ...(outerMeta.modelPublicId ? { modelPublicId: outerMeta.modelPublicId } : {}),
                    engine: outerMeta.engine,
                    fallbackUsed: true,
                    thinkingMode: actualThinkingUsed,
                    isDeepThinking: actualThinkingUsed === "deep",
                  },
                },
                undefined,
                undefined,
                "system"
              );
              const fallbackRes = await fallbackAi.models.generateContent({
                model: emModel,
                candidateModels: finalEmergencyModels,
                strictFamilyOnly: strictAstraOnly,
                contents: contents,
                config: Object.keys(emCfg).length > 0 ? emCfg : undefined,
              });
              activityManager.updateEvent(
                outerModelEvId,
                fallbackRes?.text ? "completed" : "failed",
                fallbackRes?.text ? `${outerMeta.displayName} (fallback)` : "No response returned",
                {
                  title: fallbackRes?.text ? `Called ${outerMeta.displayName}` : `${outerMeta.displayName} failed`,
                  handlerExecuted: true,
                  hasResult: Boolean(fallbackRes?.text),
                  resultSummary: fallbackRes?.text ? `${outerMeta.displayName} (fallback)` : "No response returned",
                  argsSummary: {
                    modelId: outerMeta.modelId,
                    displayName: outerMeta.displayName,
                    ...(outerMeta.modelPublicId ? { modelPublicId: outerMeta.modelPublicId } : {}),
                    engine: outerMeta.engine,
                    fallbackUsed: true,
                    thinkingMode: actualThinkingUsed,
                    isDeepThinking: actualThinkingUsed === "deep",
                  },
                  details: {
                    modelId: outerMeta.modelId,
                    displayName: outerMeta.displayName,
                    ...(outerMeta.modelPublicId ? { modelPublicId: outerMeta.modelPublicId } : {}),
                    engine: outerMeta.engine,
                    fallbackUsed: true,
                    thinkingMode: actualThinkingUsed,
                    isDeepThinking: actualThinkingUsed === "deep",
                  },
                }
              );
              const emSources = extractWebSources(fallbackRes?.candidates?.[0]?.groundingMetadata);
              if (fallbackRes.text) {
                finalizeInlineAttachments("completed");
                const fallbackText = fallbackRes.text;
                if (streamCallback) {
                  streamCallback(fallbackText, [], undefined, undefined, undefined, emSources.length > 0 ? emSources : undefined, undefined, []);
                }
                activityManager.completeAll();
                activityManager.addEvent('FINALIZING', `Response ready (via ${outerMeta.displayName})`, 'completed');
                let emergencyNotice = "";
                let emPubId: string | undefined = undefined;
                if (strictAstraOnly) {
                  const origSpec = getAdiAstraFamilyChain(astraFamily)[0];
                  const usedSpec = resolveAdiAstraPublicByProviderModel(emModel, astraFamily);
                  if (usedSpec) emPubId = usedSpec.publicId;
                  emergencyNotice =
                    origSpec && usedSpec && origSpec.publicId !== usedSpec.publicId
                      ? `${origSpec.displayName} was temporarily unavailable, so ${usedSpec.displayName} handled your request.`
                      : `${ADI_ASTRA_CHAT_FAMILIES[astraFamily].label} recovered after a temporary provider slowdown.`;
                } else {
                  const getAdiName = (mId: string) => {
                    const m = (mId || "").toLowerCase();
                    if (m.includes("pro-preview") || m.includes("3.1-pro") || m === "pro") return "Pro";
                    if (m.includes("gemini-4") || m.includes("3.8-flash") || m.includes("3.7-flash") || m === "standard" || m === "plus") return "Flux";
                    if (m.includes("3.1-flash-lite") || m.includes("flash-latest") || m === "flash" || m === "lite") return "Lite";
                    if (m.includes("codex")) return "Codex";
                    return "Flux";
                  };
                  const origName = getAdiName(modelType);
                  const fbName = getAdiName(emModel);
                  emergencyNotice = `${origName} is experiencing high demand this time, So the model was switched to ${fbName}`;
                }
                const outerDurationMs = Date.now() - requestStartTime;
                return {
                  actualModelUsed: emModel,
                  actualThinkingUsed: "standard",
                  responseMode: resolveAdiResponseMode(modelType, outerDurationMs),
                  responseDurationMs: outerDurationMs,
                  fallbackTriggered: true,
                  switchNotice: emergencyNotice,
                  responseModelPublicId: emPubId,
                  text: fallbackText,
                  webSources: emSources.length > 0 ? emSources : undefined,
                };
              }
            } catch (finalFallbackErr: any) {
              console.warn(`[Adi AI] Fallback model ${emModel} failed:`, finalFallbackErr?.message || finalFallbackErr);
            }
          }
        }

        try {
          console.warn(`[Adi AI] Outer catch: Running Puter Cloud AI continuity rescue...`);
          const { streamPuterChat } = await import("./puterEngine");
          const simpleMsgs: Array<{ role: string; content: string }> = [
            ...(dynamicInstruction ? [{ role: "system", content: dynamicInstruction }] : []),
            ...messages.map(m => ({ role: m.role === "user" ? "user" : "assistant", content: m.content || "" }))
          ];
          const preferredPuterModel = (adiType === "codex" || modelType === "codex") ? "claude-3-5-sonnet" : "gpt-4o-mini";
          const puterRes = await streamPuterChat(simpleMsgs, preferredPuterModel, (chunk) => {
            if (streamCallback) streamCallback(chunk, [], undefined, undefined, undefined, undefined, undefined, []);
          }, abortSignal);
          if (puterRes.text) {
            finalizeInlineAttachments("completed");
            activityManager.completeAll();
            activityManager.addEvent('FINALIZING', 'Response ready', 'completed');
            const puterRescueDurationMs = Date.now() - requestStartTime;
            return {
              actualModelUsed: puterRes.actualModelUsed || preferredPuterModel,
              actualThinkingUsed: adiType === "codex" || modelType === "codex" ? "high" : "standard",
              responseMode: adiType === "codex" || modelType === "codex" ? "Adi Codex Pro" : resolveAdiResponseMode(modelType, puterRescueDurationMs),
              responseDurationMs: puterRescueDurationMs,
              fallbackTriggered: true,
              text: puterRes.text
            };
          }
        } catch (puterRescueErr: any) {
          if (puterRescueErr?.name === 'AbortError') throw puterRescueErr;
          console.warn("[Adi AI] Puter continuity rescue notice:", puterRescueErr?.message);
        }

        const quotaMsg = formatRateLimitMessage("30 seconds");
        if (streamCallback) {
          streamCallback(quotaMsg, [], undefined, undefined, undefined, undefined, undefined, []);
        }
        finalizeInlineAttachments("failed", errMsg || "Rate limit reached");
        activityManager.completeAll();
        activityManager.addEvent('FINALIZING', 'Rate limit reached', 'completed');
        return {
          actualModelUsed: actualModelUsed || "gemini-3.1-flash-lite",
          actualThinkingUsed: "standard",
          fallbackTriggered: true,
          text: quotaMsg,
          isError: true,
        };
    }
    if (error?.message && (error.message.includes("SAFETY") || error.message.includes("safety") || error.message.includes("blocked") || error.message.includes("FinishReason") || error.message.includes("permission") || error.message.includes("403") || error.message.includes("404") || error.message.toLowerCase().includes("key") || error.message.toLowerCase().includes("api") || error.message.toLowerCase().includes("invalid") || error.message.toLowerCase().includes("fetch")) && isImageRequest) {
        // Fallback to manual image generation
        try {
           checkAndApplyImageLimits(modelType);
        } catch (e: any) {
           if (streamCallback) streamCallback(e.message, [], undefined);
           return { actualModelUsed, actualThinkingUsed, text: e.message };
        }
        
        console.log("Image gen error caught, falling back to manual image generation via Pollinations...");
        
        const encodedPrompt = encodeURIComponent(lastMsg || "");
        const placeholder = `\n\n<adi-generating-image data-ratio="1:1" data-prompt="${encodedPrompt}"></adi-generating-image>\n\n`;
        if (streamCallback) streamCallback(placeholder, [], undefined);
        
        const seed = Math.floor(Math.random() * 99999999);
        const cleanCatchPrompt = (lastMsg || "").replace(/\[NEGATIVE(?:\s*CONSTRAINTS)?\][\s\S]*$/i, " ").replace(/\[[^\]]{1,40}\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 420);
        const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(cleanCatchPrompt || "masterpiece image")}?width=1024&height=1024&nologo=true&seed=${seed}`;
        
        if (streamCallback) streamCallback("Here is the image you requested:", [url], undefined);
        return { actualModelUsed, actualThinkingUsed, text: "Here is the image you requested:",
           images: [url],
        };
    }
    
    if (error?.message && (error.message.includes("429") || error.message.includes("RESOURCE_EXHAUSTED"))) {
        const msg = formatRateLimitMessage("30 seconds");
        if (streamCallback) streamCallback(msg, [], undefined);
        return { actualModelUsed, actualThinkingUsed, text: msg };
    }

    if (error?.message && (error.message.includes("503") || error.message.includes("high demand") || error.message.includes("UNAVAILABLE"))) {
        const msg = "Adi AI is experiencing temporary high demand. Please try sending your request again in a few moments.";
        if (streamCallback) streamCallback(msg, [], undefined);
        return { actualModelUsed, actualThinkingUsed, text: msg };
    }

    finalizeInlineAttachments("failed", errMsg || "Request failed");
    throw error;
  }
}
