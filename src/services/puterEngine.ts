import { puterProvider } from "../providers/puterProvider";
import { apiFetch } from "../config/api";

export interface PuterModel {
  id: string;
  name: string;
  puterId?: string;
  provider?: string;
  context?: number;
  max_tokens?: number;
  modalities?: {
    input?: string[];
    output?: string[];
  };
  category: 'auto' | 'gpt' | 'reasoning' | 'vision' | 'image' | 'video' | 'audio' | 'coding' | 'other';
  isReasoning?: boolean;
  isVision?: boolean;
  isCoding?: boolean;
  isImage?: boolean;
  isVideo?: boolean;
  isAudio?: boolean;
}

export interface PuterCategorizedModels {
  auto: PuterModel[];
  gpt: PuterModel[];
  reasoning: PuterModel[];
  vision: PuterModel[];
  image: PuterModel[];
  video: PuterModel[];
  audio: PuterModel[];
  coding: PuterModel[];
  other: PuterModel[];
}

export type PuterTaskType = 
  | 'chat'
  | 'reasoning'
  | 'coding'
  | 'vision'
  | 'image_generation'
  | 'image_editing'
  | 'video_generation'
  | 'audio_generation'
  | 'three_d_generation';

let cachedModels: PuterModel[] | null = null;
let lastFetchTime = 0;
const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes

/**
 * Classifies raw Puter model metadata into our structured categories
 */
function classifyModel(raw: any): PuterModel {
  const id: string = raw.id || raw.name || raw.puterId || "unknown";
  const name: string = raw.name || id;
  const idLower = id.toLowerCase();
  const nameLower = name.toLowerCase();
  const provider = raw.provider || (id.includes(":") ? id.split(":")[0] : undefined);
  const inputModalities = raw.modalities?.input || [];
  const outputModalities = raw.modalities?.output || [];

  const isVision = inputModalities.includes("image") || idLower.includes("vision") || idLower.includes("-vl") || idLower.includes("omni") || idLower.includes("4o");
  const isImage = outputModalities.includes("image") || idLower.includes("image") || idLower.includes("flux") || idLower.includes("txt2img") || idLower.includes("sdxl");
  const isVideo = outputModalities.includes("video") || idLower.includes("video") || idLower.includes("vid") || idLower.includes("txt2vid");
  const isAudio = outputModalities.includes("audio") || inputModalities.includes("audio") || idLower.includes("speech") || idLower.includes("audio") || idLower.includes("whisper") || idLower.includes("voice");
  const isReasoning = idLower.includes("reason") || idLower.includes("r1") || idLower.includes("o1") || idLower.includes("o3") || idLower.includes("deepseek-r") || idLower.includes("thinking");
  const isCoding = idLower.includes("coder") || idLower.includes("codex") || idLower.includes("code") || idLower.includes("dev");

  let category: PuterModel['category'] = 'other';
  if (idLower.startsWith("gpt") || provider === "openai" || idLower.includes("openai")) {
    category = 'gpt';
  } else if (isReasoning) {
    category = 'reasoning';
  } else if (isCoding) {
    category = 'coding';
  } else if (isVideo) {
    category = 'video';
  } else if (isImage) {
    category = 'image';
  } else if (isAudio) {
    category = 'audio';
  } else if (isVision) {
    category = 'vision';
  }

  return {
    id,
    name,
    puterId: raw.puterId,
    provider,
    context: raw.context,
    max_tokens: raw.max_tokens,
    modalities: raw.modalities,
    category,
    isReasoning,
    isVision,
    isCoding,
    isImage,
    isVideo,
    isAudio
  };
}

/**
 * Dynamically retrieves Puter models from client SDK or server endpoint
 */
export async function getPuterModels(forceRefresh = false): Promise<PuterModel[]> {
  if (!forceRefresh && cachedModels && Date.now() - lastFetchTime < CACHE_TTL_MS) {
    return cachedModels;
  }

  // 1. Try local storage cache first if valid
  if (!forceRefresh && typeof localStorage !== 'undefined') {
    try {
      const stored = localStorage.getItem("adi_puter_models_cache");
      const storedTime = localStorage.getItem("adi_puter_models_time");
      if (stored && storedTime && Date.now() - Number(storedTime) < CACHE_TTL_MS) {
        cachedModels = JSON.parse(stored);
        lastFetchTime = Number(storedTime);
        return cachedModels!;
      }
    } catch {}
  }

  let rawList: any[] = [];

  // 2. Try fetching from server proxy endpoint (ultra fast, includes server auth)
  try {
    const token = typeof localStorage !== 'undefined' ? localStorage.getItem("adi_puter_token") : null;
    const headers: any = {};
    if (token) headers["x-puter-auth-token"] = token;

    const res = await apiFetch(`/api/puter/models${forceRefresh ? '?refresh=true' : ''}`, { headers });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.models) && data.models.length > 0) {
        rawList = data.models;
      }
    }
  } catch (err) {
    console.warn("[PuterEngine] Server proxy models fetch notice:", err);
  }

  // 3. Fallback to client Puter SDK if server proxy had no models
  if (rawList.length === 0 && typeof window !== 'undefined') {
    try {
      const puter = await puterProvider.ensureSdkLoaded();
      if (puter?.ai?.listModels) {
        const sdkList = await puter.ai.listModels();
        if (Array.isArray(sdkList) && sdkList.length > 0) {
          rawList = sdkList;
        }
      }
    } catch (sdkErr: any) {
      console.warn("[PuterEngine] Client SDK listModels notice:", sdkErr.message);
    }
  }

  if (rawList.length > 0) {
    const processed = rawList.map(classifyModel);
    cachedModels = processed;
    lastFetchTime = Date.now();
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem("adi_puter_models_cache", JSON.stringify(processed));
        localStorage.setItem("adi_puter_models_time", String(lastFetchTime));
      } catch {}
    }
    return processed;
  }

  return cachedModels || [];
}

/**
 * Organizes models into user-facing tabs/categories
 */
export function groupPuterModels(models: PuterModel[]): PuterCategorizedModels {
  const result: PuterCategorizedModels = {
    auto: [{ id: 'auto', name: 'Auto — Best Model', category: 'auto' }],
    gpt: [],
    reasoning: [],
    vision: [],
    image: [],
    video: [],
    audio: [],
    coding: [],
    other: []
  };

  for (const m of models) {
    if (m.category === 'gpt') result.gpt.push(m);
    else if (m.category === 'reasoning') result.reasoning.push(m);
    else if (m.category === 'coding') result.coding.push(m);
    else if (m.category === 'vision') result.vision.push(m);
    else if (m.category === 'image') result.image.push(m);
    else if (m.category === 'video') result.video.push(m);
    else if (m.category === 'audio') result.audio.push(m);
    else result.other.push(m);
  }

  return result;
}

/**
 * Central task detector for Puter AI requests
 */
export function detectPuterTask(
  prompt: string, 
  hasImages = false, 
  hasAudio = false
): PuterTaskType {
  const p = prompt.toLowerCase();

  // 1. 3D Model requests
  if (p.includes("generate 3d") || p.includes("create 3d") || p.includes("make a 3d") || p.includes("3d model") || p.includes("3d mesh") || p.includes("glb model")) {
    return 'three_d_generation';
  }

  // 2. Video requests
  if (p.includes("generate video") || p.includes("create video") || p.includes("make a video") || p.includes("video of") || p.includes("animate this") || p.includes("txt2vid")) {
    return 'video_generation';
  }

  // 3. Audio / Speech requests
  if (p.includes("generate audio") || p.includes("create music") || p.includes("text to speech") || p.includes("generate speech") || p.includes("voiceover") || p.includes("voice of")) {
    return 'audio_generation';
  }

  // 4. Image Editing
  if (hasImages && (p.includes("edit") || p.includes("change") || p.includes("modify") || p.includes("add to image") || p.includes("remove from image") || p.includes("replace"))) {
    return 'image_editing';
  }

  // 5. Image Generation
  if (p.includes("generate image") || p.includes("create image") || p.includes("draw") || p.includes("paint") || p.includes("picture of") || p.includes("photo of") || p.includes("illustration of") || p.includes("artwork of")) {
    return 'image_generation';
  }

  // 6. Vision / Multimodal analysis
  if (hasImages || p.includes("look at this image") || p.includes("analyze image") || p.includes("what is in this photo") || p.includes("describe this image")) {
    return 'vision';
  }

  // 7. Coding requests
  if (p.includes("code") || p.includes("write a function") || p.includes("bug") || p.includes("refactor") || p.includes("typescript") || p.includes("python") || p.includes("react") || p.includes("component") || p.includes("api endpoint") || p.includes("html") || p.includes("css") || p.includes("javascript")) {
    return 'coding';
  }

  // 8. Complex Reasoning & Mathematics
  if (p.includes("prove") || p.includes("theorem") || p.includes("derive") || p.includes("step by step") || p.includes("calculate") || p.includes("integral") || p.includes("algebra") || p.includes("solve equation") || p.includes("why does") || p.includes("deep analysis")) {
    return 'reasoning';
  }

  return 'chat';
}

/**
 * Intelligently chooses the best available Puter model for Auto mode
 */
export function selectBestPuterModel(task: PuterTaskType, models: PuterModel[]): PuterModel | null {
  if (!models || models.length === 0) return null;

  const findById = (idFragment: string) => models.find(m => m.id.toLowerCase().includes(idFragment));

  switch (task) {
    case 'coding': {
      const codeModel = findById("codex") || findById("coder") || findById("code") || findById("claude-sonnet") || findById("gpt-4o") || findById("deepseek");
      return codeModel || models[0];
    }
    case 'reasoning': {
      const reasoningModel = findById("reason") || findById("o3") || findById("o1") || findById("r1") || findById("pro") || findById("claude-opus") || findById("gpt-4o");
      return reasoningModel || models[0];
    }
    case 'vision': {
      const visionModel = models.find(m => m.isVision) || findById("4o") || findById("vision") || findById("vl") || findById("gemini-3");
      return visionModel || models[0];
    }
    case 'image_generation':
    case 'image_editing': {
      const imageModel = models.find(m => m.isImage) || findById("image") || findById("flux") || findById("sd");
      return imageModel || null;
    }
    case 'video_generation': {
      const videoModel = models.find(m => m.isVideo) || findById("video") || findById("vid");
      return videoModel || null;
    }
    case 'audio_generation': {
      const audioModel = models.find(m => m.isAudio) || findById("audio") || findById("speech") || findById("tts");
      return audioModel || null;
    }
    case 'chat':
    default: {
      const chatModel = findById("gpt-4o") || findById("gpt-5-mini") || findById("deepseek-v4-flash") || findById("claude-sonnet") || findById("qwen3.5-plus");
      return chatModel || models[0];
    }
  }
}

/**
 * Checks whether a specific model supports the requested task
 */
export function checkModelSupportsTask(model: PuterModel, task: PuterTaskType): boolean {
  if (model.id === 'auto') return true;

  switch (task) {
    case 'image_generation':
    case 'image_editing':
      return !!(model.isImage || model.modalities?.output?.includes("image") || model.id.toLowerCase().includes("image"));
    case 'video_generation':
      return !!(model.isVideo || model.modalities?.output?.includes("video") || model.id.toLowerCase().includes("video"));
    case 'audio_generation':
      return !!(model.isAudio || model.modalities?.output?.includes("audio") || model.id.toLowerCase().includes("speech"));
    case 'vision':
      return !!(model.isVision || model.modalities?.input?.includes("image") || model.id.toLowerCase().includes("vision") || model.id.toLowerCase().includes("4o"));
    default:
      return true; // standard LLMs support chat, coding, reasoning
  }
}

/**
 * Executes a streaming chat completion with Puter AI
 * Prioritizes available free AI models (gpt-4o-mini, deepseek-chat, llama-3.3-70b)
 * and uses timeouts to ensure it never hangs or becomes unresponsive.
 */
export async function streamPuterChat(
  messages: Array<{ role: string; content: string | Array<any> }>,
  modelId: string,
  onChunk: (text: string) => void,
  signal?: AbortSignal,
  options?: { tools?: any[]; tool_choice?: any }
): Promise<{
  text: string;
  toolCalls?: any[];
  actualModelUsed: string;
  actualEngine: 'puter' | 'gemini';
  fallbackTriggered: boolean;
  switchNotice?: string;
}> {
  const hasVisionContent = messages.some(
    (m) =>
      Array.isArray(m.content) &&
      m.content.some((part: any) => part?.type === "image_url" || part?.type === "file")
  );

  // Map models to free available Puter models (vision-capable models only when images are attached)
  const baseCandidates = hasVisionContent
    ? [
        modelId && modelId !== "auto" && !modelId.includes("deepseek") && !modelId.includes("llama")
          ? modelId
          : "gpt-4o-mini",
        "gpt-4o-mini",
        "gpt-4o",
      ]
    : [
        modelId && modelId !== "auto" ? modelId : "gpt-4o-mini",
        "gpt-4o-mini",
        "deepseek-chat",
        "meta-llama/llama-3.3-70b-instruct",
      ];

  const freeModels = baseCandidates.filter((m, i, arr) => m && arr.indexOf(m) === i);
  const primaryRequestedModel = freeModels[0] || "gpt-4o-mini";
  const hasToolsOption = Array.isArray(options?.tools) && options!.tools.length > 0;

  const mergeStreamToolCallDeltas = (acc: Map<number, any>, incoming: any[]) => {
    for (let i = 0; i < incoming.length; i++) {
      const tc = incoming[i];
      const idx = typeof tc?.index === "number" ? tc.index : i;
      const existing = acc.get(idx) || {
        id: tc?.id || `puter_tc_${Date.now()}_${idx}`,
        type: tc?.type || "function",
        function: { name: "", arguments: "" },
      };
      if (tc?.id) existing.id = tc.id;
      const fnName = tc?.function?.name || tc?.name;
      if (fnName) existing.function.name += fnName;
      const fnArgs = tc?.function?.arguments ?? tc?.arguments;
      if (typeof fnArgs === "string") existing.function.arguments += fnArgs;
      else if (fnArgs && typeof fnArgs === "object") existing.function.arguments = JSON.stringify(fnArgs);
      acc.set(idx, existing);
    }
  };

  // 1. Try client-side Puter.js SDK if loaded in browser
  if (typeof window !== "undefined") {
    try {
      const puter = await Promise.race([
        puterProvider.ensureSdkLoaded(),
        new Promise<null>((_, reject) => setTimeout(() => reject(new Error("Puter SDK load timeout")), 3500))
      ]);

      if (puter?.ai?.chat) {
        for (const candidateModel of freeModels) {
          if (signal?.aborted) throw new DOMException("Request was stopped.", "AbortError");
          try {
            let fullAccumulated = "";
            let chunkReceived = false;
            const collectedToolCallsMap = new Map<number, any>();

            const sdkOpts: any = {
              model: candidateModel,
              stream: true,
              ...(hasToolsOption ? { tools: options!.tools } : {}),
              ...(options?.tool_choice ? { tool_choice: options.tool_choice } : {}),
            };
            const chatPromise = puter.ai.chat(messages, sdkOpts);
            const timeoutPromise = new Promise((_, reject) =>
              setTimeout(() => reject(new Error("Client Puter stream timeout")), hasVisionContent ? 28000 : 12000)
            );

            const response: any = await Promise.race([chatPromise, timeoutPromise]);

            if (response && typeof response[Symbol.asyncIterator] === "function") {
              for await (const chunk of response) {
                if (signal?.aborted) break;
                const rawTc =
                  chunk?.message?.tool_calls ||
                  chunk?.choices?.[0]?.delta?.tool_calls ||
                  chunk?.choices?.[0]?.message?.tool_calls ||
                  chunk?.tool_calls;
                if (Array.isArray(rawTc) && rawTc.length > 0) {
                  mergeStreamToolCallDeltas(collectedToolCallsMap, rawTc);
                  chunkReceived = true;
                }
                const rawChunkText =
                  chunk?.text ??
                  (typeof chunk?.message?.content === "string"
                    ? chunk.message.content
                    : Array.isArray(chunk?.message?.content)
                    ? chunk.message.content.map((p: any) => p?.text || "").join("")
                    : typeof chunk === "string"
                    ? chunk
                    : "");
                if (rawChunkText) {
                  fullAccumulated += rawChunkText;
                  chunkReceived = true;
                  onChunk(fullAccumulated);
                }
              }
            } else if (response) {
              const staticTc =
                response?.message?.tool_calls ||
                response?.choices?.[0]?.message?.tool_calls ||
                response?.tool_calls;
              if (Array.isArray(staticTc) && staticTc.length > 0) {
                mergeStreamToolCallDeltas(collectedToolCallsMap, staticTc);
                chunkReceived = true;
              }
              const staticText =
                typeof response === "string"
                  ? response
                  : typeof response?.message?.content === "string"
                  ? response.message.content
                  : Array.isArray(response?.message?.content)
                  ? response.message.content.map((p: any) => p?.text || "").join("")
                  : response?.text || (response.toString && response.toString() !== "[object Object]" ? response.toString() : "");
              if (staticText) {
                fullAccumulated = staticText;
                chunkReceived = true;
                onChunk(fullAccumulated);
              }
            }

            const sdkToolCalls = Array.from(collectedToolCallsMap.values()).filter((tc) => tc?.function?.name);
            if (chunkReceived && (fullAccumulated.trim().length > 0 || sdkToolCalls.length > 0)) {
              const switched = candidateModel !== primaryRequestedModel;
              return {
                text: fullAccumulated,
                ...(sdkToolCalls.length > 0 ? { toolCalls: sdkToolCalls } : {}),
                actualModelUsed: candidateModel,
                actualEngine: "puter",
                fallbackTriggered: switched,
                switchNotice: switched
                  ? `Primary Puter model ${primaryRequestedModel} was unavailable; switched to ${candidateModel}.`
                  : undefined,
              };
            }
          } catch (modelErr: any) {
            console.warn(`[Client Puter SDK] Model ${candidateModel} failed, trying next:`, modelErr.message);
          }
        }
      }
    } catch (sdkErr: any) {
      console.warn("[Client Puter SDK] Notice, falling back to backend stream:", sdkErr.message);
    }
  }

  // 2. Fallback to server proxy /api/puter/chat
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem("adi_puter_token") : null;
  const headers: any = { "Content-Type": "application/json" };
  if (token) headers["x-puter-auth-token"] = token;

  const targetModel = primaryRequestedModel;
  const controller = new AbortController();
  const fetchTimeout = setTimeout(() => controller.abort(), hasVisionContent ? 30000 : 15000);

  if (signal) {
    signal.addEventListener("abort", () => controller.abort());
  }

  try {
    const res = await apiFetch("/api/puter/chat", {
      method: "POST",
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        messages,
        model: targetModel,
        stream: true,
        ...(hasToolsOption ? { tools: options!.tools } : {}),
        ...(options?.tool_choice ? { tool_choice: options.tool_choice } : {}),
      })
    });

    clearTimeout(fetchTimeout);

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Puter chat request failed: ${res.status} ${errText}`);
    }

    // Handle Server-Sent Events stream
    const reader = res.body?.getReader();
    if (!reader) {
      throw new Error("Unable to read streaming response from Puter engine.");
    }

    const decoder = new TextDecoder();
    let fullAccumulated = "";
    let buffer = "";
    let streamError = "";
    let resolvedModelUsed = targetModel;
    let resolvedEngine: 'puter' | 'gemini' = 'puter';
    let resolvedFallbackTriggered = false;
    let resolvedSwitchNotice: string | undefined = undefined;
    const serverToolCalls: any[] = [];

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith("data:")) continue;
        const dataStr = trimmed.slice(5).trim();
        if (dataStr === "[DONE]") break;

        try {
          const parsed = JSON.parse(dataStr);
          if (parsed.meta) {
            if (parsed.meta.actualModelUsed) resolvedModelUsed = parsed.meta.actualModelUsed;
            if (parsed.meta.actualEngine === "gemini" || parsed.meta.actualEngine === "puter") {
              resolvedEngine = parsed.meta.actualEngine;
            }
            if (typeof parsed.meta.fallbackTriggered === "boolean") {
              resolvedFallbackTriggered = parsed.meta.fallbackTriggered;
            }
            if (parsed.meta.switchNotice) {
              resolvedSwitchNotice = parsed.meta.switchNotice;
            }
          } else if (parsed.error) {
            streamError = parsed.error;
          } else {
            if (Array.isArray(parsed.tool_calls) && parsed.tool_calls.length > 0) {
              serverToolCalls.push(...parsed.tool_calls);
            }
            if (parsed.text) {
              fullAccumulated += parsed.text;
              onChunk(fullAccumulated);
            }
          }
        } catch {}
      }
    }

    if (streamError && !fullAccumulated && serverToolCalls.length === 0) {
      throw new Error(streamError);
    }

    if (!fullAccumulated.trim() && serverToolCalls.length === 0) {
      throw new Error("Empty response received from Puter engine.");
    }

    return {
      text: fullAccumulated,
      ...(serverToolCalls.length > 0 ? { toolCalls: serverToolCalls } : {}),
      actualModelUsed: resolvedModelUsed,
      actualEngine: resolvedEngine,
      fallbackTriggered: resolvedFallbackTriggered,
      switchNotice: resolvedSwitchNotice,
    };
  } finally {
    clearTimeout(fetchTimeout);
  }
}

export function getPuterModelToolCapabilities(modelId: string): {
  supportsNativeToolCalling: boolean;
  supportsAgentToolLoop: boolean;
  note: string;
} {
  const norm = (modelId || "auto").toLowerCase().trim();
  const isMediaOnly =
    norm.includes("flux") ||
    norm.includes("txt2img") ||
    norm.includes("sdxl") ||
    norm.includes("imagen") ||
    norm.includes("whisper") ||
    norm.includes("tts") ||
    norm.includes("txt2vid");

  if (isMediaOnly) {
    return {
      supportsNativeToolCalling: false,
      supportsAgentToolLoop: false,
      note: "Dedicated media generation model without general tool-calling loop support.",
    };
  }

  const hasNative =
    norm === "auto" ||
    norm.includes("gpt-") ||
    norm.includes("claude") ||
    norm.includes("gemini") ||
    norm.includes("deepseek") ||
    norm.includes("qwen");

  return {
    supportsNativeToolCalling: hasNative,
    supportsAgentToolLoop: true,
    note: hasNative
      ? "Supports provider tool schema + controlled AUTE multi-step agent loop."
      : "Runs AUTE tools through a controlled application-level agent loop.",
  };
}

export interface PuterToolLoopParams {
  messages: Array<{ role: string; content: string | Array<any> }>;
  modelId: string;
  availableTools: Array<{
    name: string;
    description: string;
    inputSchema: Record<string, any>;
    requiresConfirmation?: boolean;
  }>;
  onChunk: (text: string) => void;
  onExecuteTool: (
    toolName: string,
    args: Record<string, any>
  ) => Promise<{
    success: boolean;
    data?: any;
    wrappedOutput?: string;
    error?: string;
    sources?: any[];
    artifacts?: any[];
  }>;
  signal?: AbortSignal;
  maxRounds?: number;
}

/**
 * Controlled multi-step AUTE tool loop for Puter models.
 * Parses <adi_tool_call>...</adi_tool_call> invocations across rounds, executes real AUTE handlers,
 * feeds <adi_tool_result> back to Puter, and guarantees bounded termination without loops.
 */
export async function streamPuterChatWithTools(params: PuterToolLoopParams): Promise<{
  text: string;
  actualModelUsed: string;
  actualEngine: "puter" | "gemini";
  fallbackTriggered: boolean;
  switchNotice?: string;
  sources: any[];
  artifacts: any[];
}> {
  const maxRounds = Math.min(Math.max(1, params.maxRounds ?? 4), 6);
  const workingMessages = [...params.messages];
  const caps = getPuterModelToolCapabilities(params.modelId);

  if (caps.supportsAgentToolLoop && params.availableTools.length > 0) {
    const toolGuide = [
      `## Authorized AUTE Tools Available For This Task`,
      `When external data, webpage opening, spreadsheet creation, or plugins are needed, emit:`,
      `<adi_tool_call>{"id":"call_1","name":"tool_name","arguments":{"key":"value"}}</adi_tool_call>`,
      `Wait for <adi_tool_result> feedback before claiming completion. Never invent results.`,
      `Tools:`,
      JSON.stringify(params.availableTools, null, 2),
    ].join("\n");

    const sysIdx = workingMessages.findIndex((m) => m.role === "system");
    if (sysIdx >= 0 && typeof workingMessages[sysIdx].content === "string") {
      workingMessages[sysIdx] = {
        ...workingMessages[sysIdx],
        content: `${workingMessages[sysIdx].content}\n\n${toolGuide}`,
      };
    } else {
      workingMessages.unshift({ role: "system", content: toolGuide });
    }
  }

  const openAiTools =
    caps.supportsNativeToolCalling && params.availableTools.length > 0
      ? params.availableTools.map((t) => ({
          type: "function",
          function: {
            name: t.name,
            description: t.description,
            parameters: {
              type: "object",
              properties: t.inputSchema?.properties || {},
              ...(Array.isArray(t.inputSchema?.required) && t.inputSchema.required.length > 0
                ? { required: t.inputSchema.required }
                : {}),
            },
          },
        }))
      : undefined;

  let latestResult: {
    text: string;
    toolCalls?: any[];
    actualModelUsed: string;
    actualEngine: "puter" | "gemini";
    fallbackTriggered: boolean;
    switchNotice?: string;
  } = {
    text: "",
    actualModelUsed: params.modelId,
    actualEngine: "puter",
    fallbackTriggered: false,
    switchNotice: undefined,
  };
  const collectedSources: any[] = [];
  const collectedArtifacts: any[] = [];
  const seenSignatures = new Set<string>();

  for (let round = 0; round < maxRounds; round++) {
    if (params.signal?.aborted) {
      throw new DOMException("Request was stopped.", "AbortError");
    }

    let bufferedRoundText = "";
    latestResult = await streamPuterChat(
      workingMessages,
      params.modelId,
      (partial) => {
        bufferedRoundText = partial;
        // Stream only non-tool-call visible prose cleanly
        const visible = partial
          .replace(/<adi_tool_call>[\s\S]*?<\/adi_tool_call>/gi, "")
          .replace(/<adi_tool_call>[\s\S]*$/i, "")
          .trimStart();
        if (visible) params.onChunk(visible);
      },
      params.signal,
      openAiTools ? { tools: openAiTools } : undefined
    );

    const calls: Array<{ id: string; name: string; arguments: Record<string, any> }> = [];
    const seenRoundCalls = new Set<string>();
    const pushCall = (id: string, name: string, args: Record<string, any>) => {
      const k = `${name}:${JSON.stringify(args || {})}`;
      if (seenRoundCalls.has(k)) return;
      seenRoundCalls.add(k);
      calls.push({ id, name, arguments: args });
    };

    if (Array.isArray(latestResult.toolCalls)) {
      for (let i = 0; i < latestResult.toolCalls.length; i++) {
        const tc = latestResult.toolCalls[i];
        const fnName = tc?.function?.name || tc?.name;
        if (!fnName) continue;
        let parsedArgs: Record<string, any> = {};
        const rawArgs = tc?.function?.arguments ?? tc?.arguments ?? tc?.args;
        if (typeof rawArgs === "string") {
          try {
            parsedArgs = JSON.parse(rawArgs);
          } catch {}
        } else if (rawArgs && typeof rawArgs === "object") {
          parsedArgs = rawArgs;
        }
        pushCall(tc.id || `puter_native_${round}_${i}`, String(fnName), parsedArgs);
      }
    }

    const toolCallRegex = /<adi_tool_call>\s*([\s\S]*?)\s*<\/adi_tool_call>/gi;
    let match: RegExpExecArray | null;
    let idx = 0;
    while ((match = toolCallRegex.exec(latestResult.text || bufferedRoundText)) !== null) {
      try {
        const parsed = JSON.parse(match[1]);
        const name = parsed?.name || parsed?.toolName;
        if (!name) continue;
        pushCall(
          parsed.id || `puter_tc_${round}_${idx++}`,
          String(name),
          parsed.arguments && typeof parsed.arguments === "object"
            ? parsed.arguments
            : parsed.args && typeof parsed.args === "object"
            ? parsed.args
            : {}
        );
      } catch {}
    }

    if (calls.length === 0) {
      const cleanedFinal = (latestResult.text || bufferedRoundText)
        .replace(/<adi_tool_call>[\s\S]*?<\/adi_tool_call>/gi, "")
        .trim();
      return {
        ...latestResult,
        text: cleanedFinal || latestResult.text,
        sources: collectedSources,
        artifacts: collectedArtifacts,
      };
    }

    workingMessages.push({
      role: "assistant",
      content: latestResult.text || JSON.stringify(calls.map((c) => ({ name: c.name, arguments: c.arguments }))),
    });

    const feedbackBlocks: string[] = [];
    for (const c of calls) {
      const sig = `${c.name}:${JSON.stringify(c.arguments)}`;
      if (seenSignatures.has(sig)) {
        feedbackBlocks.push(
          `<adi_tool_result id="${c.id}" name="${c.name}" status="failed">\nDuplicate tool call prevented. Provide your answer using already retrieved information.\n</adi_tool_result>`
        );
        continue;
      }
      seenSignatures.add(sig);

      const execOut = await params.onExecuteTool(c.name, c.arguments);
      if (execOut.sources) collectedSources.push(...execOut.sources);
      if (execOut.artifacts) collectedArtifacts.push(...execOut.artifacts);

      if (execOut.success) {
        feedbackBlocks.push(
          `<adi_tool_result id="${c.id}" name="${c.name}" status="success">\n${
            execOut.wrappedOutput || JSON.stringify(execOut.data)
          }\n</adi_tool_result>`
        );
      } else {
        feedbackBlocks.push(
          `<adi_tool_result id="${c.id}" name="${c.name}" status="failed">\nError: ${
            execOut.error || "Tool execution failed."
          }\n</adi_tool_result>`
        );
      }
    }

    workingMessages.push({
      role: "user",
      content: feedbackBlocks.join("\n\n"),
    });
  }

  return {
    ...latestResult,
    text: (latestResult.text || "").replace(/<adi_tool_call>[\s\S]*?<\/adi_tool_call>/gi, "").trim(),
    sources: collectedSources,
    artifacts: collectedArtifacts,
  };
}

