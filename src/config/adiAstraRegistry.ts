export type AdiAstraChatFamily = "lite" | "flux" | "pro";

export type AdiAstraAvailability = "available" | "coming_soon" | "unavailable";

export type AdiAstraCategory = "chat" | "upcoming" | "specialized";

export type ApiEndpointPath =
  | "/api/v1/chat/completions"
  | "/api/v1/images/generations"
  | "/api/v1/audio/generations"
  | "/api/v1/audio/transcriptions"
  | "/api/3d/generate";

export interface AdiAstraToolCapabilities {
  supportsNativeToolCalling: boolean;
  supportsParallelToolCalls: boolean;
  supportsAgentToolLoop: boolean;
  supportsWebSearch: boolean;
  supportsVision: boolean;
  toolCallingNote: string;
}

export interface AdiAstraModelSpec {
  publicId: string;
  displayName: string;
  family:
    | AdiAstraChatFamily
    | "ultra"
    | "codex"
    | "vision"
    | "voice"
    | "live"
    | "tts"
    | "stt"
    | "imagen"
    | "3d";
  category: AdiAstraCategory;
  shortDescription: string;
  description: string;
  capabilities: string[];
  availability: AdiAstraAvailability;
  isSelectableInChat: boolean;
  isAvailableInApi: boolean;
  isMediaApiAvailable?: boolean;
  apiEndpoints?: ApiEndpointPath[];
  statusBadge: "Available" | "Coming Soon" | "Unavailable";
  priorityOrder?: number;
  supportsDeepThinking: boolean;
  maxThinkingLevel: "MINIMAL" | "LOW" | "MEDIUM" | "HIGH" | "XHIGH";
  defaultThinkingLevel: "MINIMAL" | "LOW" | "MEDIUM" | "HIGH";
  toolCapabilities?: AdiAstraToolCapabilities;
  /**
   * Internal provider model mapping — NEVER expose this field in chat UI,
   * About/Models UI, or public API metadata endpoints.
   */
  providerModelId?: string;
}

export interface PublicAdiAstraModel {
  publicId: string;
  displayName: string;
  family: AdiAstraModelSpec["family"];
  category: AdiAstraCategory;
  shortDescription: string;
  description: string;
  capabilities: string[];
  availability: AdiAstraAvailability;
  isSelectableInChat: boolean;
  isAvailableInApi: boolean;
  isMediaApiAvailable: boolean;
  apiEndpoints: ApiEndpointPath[];
  statusBadge: "Available" | "Coming Soon" | "Unavailable";
  supportsDeepThinking: boolean;
  toolCapabilities: AdiAstraToolCapabilities;
}

/**
 * Single configuration flag controlling Adi Astra Ultra 4.0 release readiness.
 * Keep false while Ultra 4.0 is in development so it remains Coming Soon,
 * non-selectable in chat, and excluded from callable API models.
 */
export const ENABLE_ADI_ASTRA_ULTRA_4 = false;

export const ADI_ASTRA_MODELS: AdiAstraModelSpec[] = [
  // A. Adi Astra Lite — Very fast and efficient
  {
    publicId: "adi-astra-1.5-lite",
    displayName: "Adi Astra 1.5 Lite",
    family: "lite",
    category: "chat",
    shortDescription: "Very fast and efficient primary Lite model",
    description:
      "Primary ultra-low-latency Adi Astra Lite model engineered for instant answers, everyday chat, quick summaries, and rapid drafts.",
    capabilities: [
      "Ultra-low latency responses",
      "Everyday Q&A and brainstorming",
      "Structured summaries & text formatting",
      "Multimodal image & document reading",
    ],
    availability: "available",
    isSelectableInChat: true,
    isAvailableInApi: true,
    statusBadge: "Available",
    priorityOrder: 1,
    supportsDeepThinking: true,
    maxThinkingLevel: "HIGH",
    defaultThinkingLevel: "LOW",
    providerModelId: "gemini-3.5-flash-lite",
  },
  {
    publicId: "adi-astra-1.8-lite",
    displayName: "Adi Astra 1.8 Lite",
    family: "lite",
    category: "chat",
    shortDescription: "High-efficiency resilient Lite fallback model",
    description:
      "Resilient high-throughput Adi Astra Lite model built for fast everyday efficiency and seamless Lite-family failover.",
    capabilities: [
      "High-throughput fast inference",
      "Consistent everyday chat & drafting",
      "Lightweight code & formatting help",
      "Seamless Lite-family failover",
    ],
    availability: "available",
    isSelectableInChat: true,
    isAvailableInApi: true,
    statusBadge: "Available",
    priorityOrder: 2,
    supportsDeepThinking: true,
    maxThinkingLevel: "HIGH",
    defaultThinkingLevel: "LOW",
    providerModelId: "gemini-3.1-flash-lite",
  },

  // B. Adi Astra Flux — Smart and balanced reasoning
  {
    publicId: "adi-astra-2.8-flux",
    displayName: "Adi Astra 2.8 Flux",
    family: "flux",
    category: "chat",
    shortDescription: "Flagship smart and balanced Flux reasoning model",
    description:
      "Highest-priority Adi Astra Flux model combining fast responsiveness with strong multi-step reasoning, web synthesis, and full-stack coding.",
    capabilities: [
      "Balanced speed & deep problem solving",
      "Full-stack coding & debugging",
      "Web search synthesis & citations",
      "Deep Thinking support",
    ],
    availability: "available",
    isSelectableInChat: true,
    isAvailableInApi: true,
    statusBadge: "Available",
    priorityOrder: 1,
    supportsDeepThinking: true,
    maxThinkingLevel: "HIGH",
    defaultThinkingLevel: "MEDIUM",
    providerModelId: "gemini-3.5-flash-lite",
  },
  {
    publicId: "adi-astra-2.5-flux",
    displayName: "Adi Astra 2.5 Flux",
    family: "flux",
    category: "chat",
    shortDescription: "Balanced all-round Flux reasoning & coding model",
    description:
      "Versatile Adi Astra Flux tier engineered for reliable daily reasoning, coding workflows, document analysis, and structured explanations.",
    capabilities: [
      "Balanced reasoning & clear structure",
      "Code generation & technical analysis",
      "Document, PDF & multimodal comprehension",
      "Seamless Flux-family failover",
    ],
    availability: "available",
    isSelectableInChat: true,
    isAvailableInApi: true,
    statusBadge: "Available",
    priorityOrder: 2,
    supportsDeepThinking: true,
    maxThinkingLevel: "HIGH",
    defaultThinkingLevel: "MEDIUM",
    providerModelId: "gemini-3.1-flash-lite",
  },
  {
    publicId: "adi-astra-2.2-flux",
    displayName: "Adi Astra 2.2 Flux",
    family: "flux",
    category: "chat",
    shortDescription: "Fast, dependable Flux continuity model",
    description:
      "Dependable Adi Astra Flux model delivering responsive reasoning, tool calling, and continuity across the Flux family.",
    capabilities: [
      "Fast balanced chat & analysis",
      "Tool & artifact generation support",
      "Multimodal comprehension",
      "Resilient Flux-family continuity",
    ],
    availability: "available",
    isSelectableInChat: true,
    isAvailableInApi: true,
    statusBadge: "Available",
    priorityOrder: 3,
    supportsDeepThinking: true,
    maxThinkingLevel: "HIGH",
    defaultThinkingLevel: "LOW",
    providerModelId: "gemini-3-flash-preview",
  },

  // C. Adi Astra Pro — Deep reasoning
  {
    publicId: "adi-astra-3.5-pro",
    displayName: "Adi Astra 3.5 Pro",
    family: "pro",
    category: "chat",
    shortDescription: "Primary Adi Astra Pro deep reasoning flagship",
    description:
      "Primary Adi Astra Pro model built for complex STEM derivations, rigorous software architecture, multi-file debugging, and expert verification.",
    capabilities: [
      "Deep multi-step analytical reasoning",
      "Complex STEM, math & proofs",
      "Enterprise software architecture",
      "Deep Thinking & verification",
    ],
    availability: "available",
    isSelectableInChat: true,
    isAvailableInApi: true,
    statusBadge: "Available",
    priorityOrder: 1,
    supportsDeepThinking: true,
    maxThinkingLevel: "HIGH",
    defaultThinkingLevel: "HIGH",
    providerModelId: "gemini-4-hydrogen",
  },
  {
    publicId: "adi-astra-3.1-pro",
    displayName: "Adi Astra 3.1 Pro",
    family: "pro",
    category: "chat",
    shortDescription: "High-capacity Adi Astra Pro extended-reasoning model",
    description:
      "High-capacity Adi Astra Pro model supporting extra-high thinking depth for intricate reasoning, long-context synthesis, and Pro-family continuity.",
    capabilities: [
      "Extra-high reasoning effort support",
      "Deep technical & strategic analysis",
      "Long-context problem decomposition",
      "Seamless Pro-family failover",
    ],
    availability: "available",
    isSelectableInChat: true,
    isAvailableInApi: true,
    statusBadge: "Available",
    priorityOrder: 2,
    supportsDeepThinking: true,
    maxThinkingLevel: "XHIGH",
    defaultThinkingLevel: "HIGH",
    providerModelId: "gemini-3.5-flash-lite",
  },

  // D. Adi Astra Ultra — Coming Soon
  {
    publicId: "adi-astra-4.0-ultra",
    displayName: "Adi Astra Ultra 4.0",
    family: "ultra",
    category: "upcoming",
    shortDescription: "Next-generation flagship frontier model — Coming Soon",
    description:
      "Adi Studios' upcoming flagship tier designed for frontier reasoning, multimodal synthesis, and next-generation engineering workflows. Currently under development and not yet active for chat or API inference.",
    capabilities: [
      "Next-generation frontier reasoning",
      "Flagship multimodal & spatial understanding",
      "Autonomous complex engineering planning",
      "Extended high-precision synthesis",
    ],
    availability: ENABLE_ADI_ASTRA_ULTRA_4 ? "available" : "coming_soon",
    isSelectableInChat: ENABLE_ADI_ASTRA_ULTRA_4,
    isAvailableInApi: ENABLE_ADI_ASTRA_ULTRA_4,
    statusBadge: ENABLE_ADI_ASTRA_ULTRA_4 ? "Available" : "Coming Soon",
    supportsDeepThinking: true,
    maxThinkingLevel: "XHIGH",
    defaultThinkingLevel: "HIGH",
  },

  // E. Specialized Adi Astra Models
  {
    publicId: "adi-astra-2.0-codex",
    displayName: "Adi Codex 2.0",
    family: "codex",
    category: "specialized",
    shortDescription: "Full-stack software engineering model powered by many combined Codex LLMs",
    description:
      "Specialized flagship coding architecture model powering Adi Codex Studio — powered by many combined Codex LLMs with XHigh deep architectural reasoning for multi-file project synthesis, root-cause debugging, refactoring, and verified builds.",
    capabilities: [
      "Powered by many combined Codex LLMs",
      "XHigh deep architectural reasoning",
      "Multi-file workspace engineering",
      "Root-cause debugging & verification",
    ],
    availability: "available",
    isSelectableInChat: false,
    isAvailableInApi: false,
    statusBadge: "Available",
    supportsDeepThinking: true,
    maxThinkingLevel: "XHIGH",
    defaultThinkingLevel: "HIGH",
  },
  {
    publicId: "adi-astra-1.0-vision",
    displayName: "Adi Vision 1.0",
    family: "vision",
    category: "specialized",
    shortDescription: "Multimodal visual, OCR, chart & document intelligence",
    description:
      "Multimodal visual understanding capability for screenshots, photos, handwritten math, UI inspections, charts, and PDF/DOCX attachments.",
    capabilities: [
      "OCR & diagram reading",
      "Screenshot & UI inspection",
      "PDF, DOCX & multi-image comprehension",
      "Live camera visual understanding",
    ],
    availability: "available",
    isSelectableInChat: false,
    isAvailableInApi: false,
    statusBadge: "Available",
    supportsDeepThinking: false,
    maxThinkingLevel: "MEDIUM",
    defaultThinkingLevel: "LOW",
  },
  {
    publicId: "adi-astra-1.0-voice",
    displayName: "Adi Astra 1.0 Voice",
    family: "voice",
    category: "specialized",
    shortDescription: "Core voice foundation powering all Live Call, TTS & STT models",
    description:
      "Core real-time audio & vocal foundation powering and supporting all Adi Astra Live Call models (Adi Astra 2.2 Live and Adi Astra 2.5 Live Extended Thinking), expressive neural TTS (Adi TTS 1.0), and live multilingual STT (Adi STT 1.0).",
    capabilities: [
      "Powers all Live Call, TTS & STT pipelines",
      "6 unique Adi voice personalities",
      "Natural conversational turn-taking & interruption",
      "22+ regional & global languages",
    ],
    availability: "available",
    isSelectableInChat: false,
    isAvailableInApi: false,
    isMediaApiAvailable: true,
    apiEndpoints: ["/api/v1/audio/generations"],
    statusBadge: "Available",
    supportsDeepThinking: true,
    maxThinkingLevel: "HIGH",
    defaultThinkingLevel: "LOW",
  },
  {
    publicId: "adi-astra-2.2-live",
    displayName: "Adi Astra 2.2 Live",
    family: "live",
    category: "specialized",
    shortDescription: "Real-time Live Call model powered by combined LLMs & Adi Astra 1.0 Voice",
    description:
      "Fast, natural real-time duplex voice and camera Live Call model built on Gemini 4.2 Live capabilities, powered by many combined LLMs, and supported by the Adi Astra 1.0 Voice model.",
    capabilities: [
      "Ultra-low latency duplex Live Calls",
      "Live camera & real-time web search",
      "Powered by combined LLMs & Gemini 4.2 Live",
      "Supported by Adi Astra 1.0 Voice",
    ],
    availability: "available",
    isSelectableInChat: false,
    isAvailableInApi: false,
    statusBadge: "Available",
    supportsDeepThinking: false,
    maxThinkingLevel: "LOW",
    defaultThinkingLevel: "LOW",
    providerModelId: "gemini-3.8-live",
  },
  {
    publicId: "adi-astra-2.5-live-extended",
    displayName: "Adi Astra 2.5 Live Extended Thinking",
    family: "live",
    category: "specialized",
    shortDescription: "Deep-reasoning Live Call model powered by combined LLMs & Adi Astra 1.0 Voice",
    description:
      "Extended-thinking real-time Live Call model built on Gemini 4.2 Live Extended capabilities for deeper reasoning, complex problem solving, and multi-step live analysis — powered by many combined LLMs and supported by Adi Astra 1.0 Voice.",
    capabilities: [
      "Deep real-time voice reasoning & analysis",
      "Complex STEM & multi-turn camera logic",
      "Powered by combined LLMs & Gemini 4.2 Live Extended",
      "Supported by Adi Astra 1.0 Voice",
    ],
    availability: "available",
    isSelectableInChat: false,
    isAvailableInApi: false,
    statusBadge: "Available",
    supportsDeepThinking: true,
    maxThinkingLevel: "HIGH",
    defaultThinkingLevel: "HIGH",
    providerModelId: "gemini-3.8-live-extended-thinking",
  },
  {
    publicId: "adi-astra-1.0-tts",
    displayName: "Adi TTS 1.0",
    family: "tts",
    category: "specialized",
    shortDescription: "Expressive 6-personality TTS powered by Adi Astra 1.0 Voice",
    description:
      "Expressive neural voice synthesis supported and powered by Adi Astra 1.0 Voice across the 6 official Adi AI voices (Nova, Luna, Sol, Zypher, Kairo, Iris).",
    capabilities: [
      "Powered by Adi Astra 1.0 Voice",
      "6 unique Adi voice personalities",
      "Streaming long-form audio playback",
      "Multilingual pronunciation clarity",
    ],
    availability: "available",
    isSelectableInChat: false,
    isAvailableInApi: false,
    isMediaApiAvailable: true,
    apiEndpoints: ["/api/v1/audio/generations"],
    statusBadge: "Available",
    supportsDeepThinking: false,
    maxThinkingLevel: "LOW",
    defaultThinkingLevel: "LOW",
  },
  {
    publicId: "adi-astra-1.0-stt",
    displayName: "Adi STT 1.0",
    family: "stt",
    category: "specialized",
    shortDescription: "Multilingual voice dictation & STT powered by Adi Astra 1.0 Voice",
    description:
      "In-app real-time speech recognition and dictation pipeline supported and powered by Adi Astra 1.0 Voice, converting spoken queries across languages into clean editable text.",
    capabilities: [
      "Powered by Adi Astra 1.0 Voice",
      "Continuous browser voice dictation",
      "Multilingual BCP-47 language routing",
      "Real-time interim transcript cleanup",
    ],
    availability: "available",
    isSelectableInChat: false,
    isAvailableInApi: false,
    isMediaApiAvailable: true,
    apiEndpoints: ["/api/v1/audio/transcriptions"],
    statusBadge: "Available",
    supportsDeepThinking: false,
    maxThinkingLevel: "LOW",
    defaultThinkingLevel: "LOW",
  },
  {
    publicId: "adi-astra-1.0-imagen",
    displayName: "Adi Imagen 1.0",
    family: "imagen",
    category: "specialized",
    shortDescription: "Creative image generation & visual editing pipeline",
    description:
      "Creative visual synthesis pipeline supporting aspect-ratio controlled image generation, reference editing, and HTML/SVG graphic rendering.",
    capabilities: [
      "Custom aspect ratio rendering",
      "Prompt enhancement & scene planning",
      "Reference image editing workflows",
      "Puter & configured provider routing",
    ],
    availability: "available",
    isSelectableInChat: false,
    isAvailableInApi: false,
    isMediaApiAvailable: true,
    apiEndpoints: ["/api/v1/images/generations"],
    statusBadge: "Available",
    supportsDeepThinking: false,
    maxThinkingLevel: "LOW",
    defaultThinkingLevel: "LOW",
  },
  {
    publicId: "adi-astra-3d-ultra",
    displayName: "Adi Astra 3D Ultra",
    family: "3d",
    category: "specialized",
    shortDescription: "Gemini Multi-Tool AI 3D Creation Engine — Local Procedural, Blender bpy & Cloud 3D",
    description:
      "Dedicated Gemini-powered multi-tool AI 3D creation engine developed by Adi Studios orchestrating Astra 3D Planner, Procedural Generator, Geometry Builder, AST-sandboxed Blender Generator, Texture Studio, Mesh Inspector & Repair, Export Studio, plus optional fal.ai and Tripo cloud synthesis.",
    capabilities: [
      "Gemini multi-tool planning, inspection & 3-pass auto-repair",
      "Local $0 Procedural, CAD Geometry & Blender bpy synthesis",
      "Procedural PBR textures, UV mapping & GLB/GLTF/OBJ/STL export",
      "Optional fal.ai & Tripo cloud Image-to-3D, Multi-view & Enhancement",
    ],
    availability: "available",
    isSelectableInChat: false,
    isAvailableInApi: false,
    isMediaApiAvailable: true,
    apiEndpoints: ["/api/3d/generate"],
    statusBadge: "Available",
    supportsDeepThinking: true,
    maxThinkingLevel: "HIGH",
    defaultThinkingLevel: "MEDIUM",
  },
];

export interface AdiAstraChatFamilyOption {
  id: AdiAstraChatFamily;
  label: string;
  shortLabel: string;
  tagline: string;
  settingsDescription: string;
  priorityPublicIds: string[];
}

export const ADI_ASTRA_CHAT_FAMILIES: Record<AdiAstraChatFamily, AdiAstraChatFamilyOption> = {
  lite: {
    id: "lite",
    label: "Adi Lite",
    shortLabel: "Lite",
    tagline: "Very fast and efficient",
    settingsDescription:
      "Very fast and efficient — powered by Adi Astra 1.5 Lite with automatic Lite-family failover to 1.8 Lite.",
    priorityPublicIds: ["adi-astra-1.5-lite", "adi-astra-1.8-lite"],
  },
  flux: {
    id: "flux",
    label: "Adi Flux",
    shortLabel: "Flux",
    tagline: "Smart and balanced reasoning",
    settingsDescription:
      "Smart and balanced reasoning — powered by Adi Astra 2.8 Flux with automatic Flux-family failover across 2.5 and 2.2 Flux.",
    priorityPublicIds: ["adi-astra-2.8-flux", "adi-astra-2.5-flux", "adi-astra-2.2-flux"],
  },
  pro: {
    id: "pro",
    label: "Adi Pro",
    shortLabel: "Pro",
    tagline: "Deep reasoning",
    settingsDescription:
      "Deep reasoning — powered by Adi Astra 3.5 Pro with automatic Pro-family failover to 3.1 Pro.",
    priorityPublicIds: ["adi-astra-3.5-pro", "adi-astra-3.1-pro"],
  },
};

export function getAdiAstraToolCapabilities(spec: AdiAstraModelSpec): AdiAstraToolCapabilities {
  if (spec.toolCapabilities) return spec.toolCapabilities;

  if (spec.availability !== "available") {
    return {
      supportsNativeToolCalling: false,
      supportsParallelToolCalls: false,
      supportsAgentToolLoop: false,
      supportsWebSearch: false,
      supportsVision: false,
      toolCallingNote: `${spec.displayName} is ${spec.statusBadge} and does not execute tools yet.`,
    };
  }

  switch (spec.family) {
    case "lite":
    case "flux":
    case "pro":
    case "codex":
      return {
        supportsNativeToolCalling: true,
        supportsParallelToolCalls: true,
        supportsAgentToolLoop: true,
        supportsWebSearch: true,
        supportsVision: true,
        toolCallingNote: "Supports native provider function calling and full AUTE multi-step agent orchestration.",
      };
    case "live":
      return {
        supportsNativeToolCalling: true,
        supportsParallelToolCalls: false,
        supportsAgentToolLoop: false,
        supportsWebSearch: true,
        supportsVision: true,
        toolCallingNote: "Supports real-time live session tool declarations (search, calculation, canvas).",
      };
    case "vision":
      return {
        supportsNativeToolCalling: false,
        supportsParallelToolCalls: false,
        supportsAgentToolLoop: false,
        supportsWebSearch: false,
        supportsVision: true,
        toolCallingNote: "Specialized visual inspection capability; tool orchestration is handled by paired chat models.",
      };
    case "3d":
      return {
        supportsNativeToolCalling: true,
        supportsParallelToolCalls: true,
        supportsAgentToolLoop: true,
        supportsWebSearch: false,
        supportsVision: true,
        toolCallingNote: "Dedicated Gemini-orchestrated Multi-Tool 3D Engine (Planner, Procedural, Geometry Builder, Blender bpy, Texture Studio, Mesh Inspector & Repair, Export Studio, plus fal.ai / Tripo cloud).",
      };
    case "voice":
    case "tts":
    case "stt":
    case "imagen":
    default:
      return {
        supportsNativeToolCalling: false,
        supportsParallelToolCalls: false,
        supportsAgentToolLoop: false,
        supportsWebSearch: false,
        supportsVision: false,
        toolCallingNote: "Specialized media/audio capability without general function-calling loops.",
      };
  }
}

export function toPublicAdiAstraModel(spec: AdiAstraModelSpec): PublicAdiAstraModel {
  const defaultEndpoints: ApiEndpointPath[] =
    spec.apiEndpoints ||
    (spec.isAvailableInApi && spec.category === "chat" ? ["/api/v1/chat/completions"] : []);
  return {
    publicId: spec.publicId,
    displayName: spec.displayName,
    family: spec.family,
    category: spec.category,
    shortDescription: spec.shortDescription,
    description: spec.description,
    capabilities: spec.capabilities,
    availability: spec.availability,
    isSelectableInChat: spec.isSelectableInChat,
    isAvailableInApi: spec.isAvailableInApi,
    isMediaApiAvailable: Boolean(spec.isMediaApiAvailable),
    apiEndpoints: defaultEndpoints,
    statusBadge: spec.statusBadge,
    supportsDeepThinking: spec.supportsDeepThinking,
    toolCapabilities: getAdiAstraToolCapabilities(spec),
  };
}

export function getPublicAdiAstraModels(): PublicAdiAstraModel[] {
  return ADI_ASTRA_MODELS.map(toPublicAdiAstraModel);
}

export function getPublicApiAvailableModels(): PublicAdiAstraModel[] {
  return ADI_ASTRA_MODELS.filter(
    (m) => m.isAvailableInApi && m.availability === "available"
  ).map(toPublicAdiAstraModel);
}

export function getGatewayCallableModels(): PublicAdiAstraModel[] {
  return ADI_ASTRA_MODELS.filter(
    (m) =>
      m.availability === "available" &&
      (m.isAvailableInApi || Boolean(m.isMediaApiAvailable))
  ).map(toPublicAdiAstraModel);
}

export function getUpcomingAdiAstraModels(): PublicAdiAstraModel[] {
  return ADI_ASTRA_MODELS.filter((m) => m.availability === "coming_soon").map(
    toPublicAdiAstraModel
  );
}

export function normalizeAdiAstraFamily(value?: string | null): AdiAstraChatFamily {
  const v = (value || "").toLowerCase().trim();
  if (v === "lite" || v === "adi-lite" || v === "adi lite") return "lite";
  if (v === "pro" || v === "adi-pro" || v === "adi pro" || v === "pro-deep") return "pro";
  // Legacy "flash", "standard", "plus", "auto", "flux" all normalize cleanly to "flux"
  // when Adi AI engine is active unless Lite/Pro was explicitly selected.
  return "flux";
}

export function getAdiAstraFamilyChain(family: AdiAstraChatFamily): AdiAstraModelSpec[] {
  const orderedIds = ADI_ASTRA_CHAT_FAMILIES[family].priorityPublicIds;
  return orderedIds
    .map((id) => ADI_ASTRA_MODELS.find((m) => m.publicId === id))
    .filter((m): m is AdiAstraModelSpec => Boolean(m && m.availability === "available" && m.providerModelId));
}

export function getProviderModelsForFamily(family: AdiAstraChatFamily): string[] {
  return getAdiAstraFamilyChain(family)
    .map((m) => m.providerModelId!)
    .filter(Boolean);
}

export function getAdiAstraModelByPublicId(publicId: string): AdiAstraModelSpec | undefined {
  const norm = (publicId || "").toLowerCase().trim();
  return ADI_ASTRA_MODELS.find((m) => m.publicId.toLowerCase() === norm);
}

export function resolveAdiAstraPublicByProviderModel(
  providerModelId: string,
  preferredFamily?: AdiAstraChatFamily
): AdiAstraModelSpec | undefined {
  const norm = (providerModelId || "").toLowerCase().trim();
  if (!norm) return undefined;
  const matches = ADI_ASTRA_MODELS.filter(
    (m) => m.providerModelId && m.providerModelId.toLowerCase() === norm
  );
  if (matches.length === 0) return undefined;
  if (preferredFamily) {
    const exactFamily = matches.find((m) => m.family === preferredFamily);
    if (exactFamily) return exactFamily;
  }
  return matches[0];
}

export interface AdiAstraApiResolution {
  status: "ok" | "coming_soon" | "specialized_not_chat" | "unknown_astra";
  family?: AdiAstraChatFamily;
  primary?: AdiAstraModelSpec;
  fallbackChain: AdiAstraModelSpec[];
  errorMessage?: string;
}

/**
 * Resolves a public model identifier sent to /v1/chat/completions cleanly
 * with strict intra-family failover and Coming Soon protection.
 */
export function resolveAdiAstraApiModel(requestedModel: string): AdiAstraApiResolution {
  const norm = (requestedModel || "").toLowerCase().trim();

  if (
    norm === "adi-astra-4.0-ultra" ||
    norm === "adi-astra-ultra-4.0" ||
    norm === "adi astra ultra 4.0"
  ) {
    if (!ENABLE_ADI_ASTRA_ULTRA_4) {
      return {
        status: "coming_soon",
        fallbackChain: [],
        errorMessage:
          "Adi Astra Ultra 4.0 (adi-astra-4.0-ultra) is Coming Soon and is not yet available for API inference.",
      };
    }
  }

  // Exact adi-astra-* public model IDs
  const exact = getAdiAstraModelByPublicId(norm);
  if (exact) {
    if (exact.availability === "coming_soon" || !exact.isAvailableInApi) {
      if (exact.category === "specialized") {
        return {
          status: "specialized_not_chat",
          fallbackChain: [],
          errorMessage: `${exact.displayName} (${exact.publicId}) is a specialized multimodal/tool capability model and cannot be invoked directly on /v1/chat/completions. Use an available Adi Astra chat model ID from /v1/models.`,
        };
      }
      return {
        status: "coming_soon",
        fallbackChain: [],
        errorMessage: `${exact.displayName} (${exact.publicId}) is not currently available for chat completions.`,
      };
    }

    const family = exact.family as AdiAstraChatFamily;
    const chain = getAdiAstraFamilyChain(family);
    const sameFamilyFallbacks = chain.filter((m) => m.publicId !== exact.publicId);
    return {
      status: "ok",
      family,
      primary: exact,
      fallbackChain: [exact, ...sameFamilyFallbacks],
    };
  }

  // Family aliases for Adi AI Engine API callers
  if (norm === "adi-lite" || norm === "adi lite") {
    const chain = getAdiAstraFamilyChain("lite");
    return { status: "ok", family: "lite", primary: chain[0], fallbackChain: chain };
  }
  if (norm === "adi-flux" || norm === "adi flux") {
    const chain = getAdiAstraFamilyChain("flux");
    return { status: "ok", family: "flux", primary: chain[0], fallbackChain: chain };
  }
  if (norm === "adi-pro" || norm === "adi pro") {
    const chain = getAdiAstraFamilyChain("pro");
    return { status: "ok", family: "pro", primary: chain[0], fallbackChain: chain };
  }

  if (norm.startsWith("adi-astra-")) {
    return {
      status: "unknown_astra",
      fallbackChain: [],
      errorMessage: `Unknown Adi Astra model "${requestedModel}". Query GET /v1/models for currently supported Adi Astra model IDs.`,
    };
  }

  return { status: "unknown_astra", fallbackChain: [] };
}

export function resolveAdiAstraLiveModel(thinkingLevel?: string | null): AdiAstraModelSpec {
  const isExtended = (thinkingLevel || "").toLowerCase().trim() === "extended" ||
    (thinkingLevel || "").toLowerCase().trim() === "adi-astra-2.5-live-extended";
  const targetId = isExtended ? "adi-astra-2.5-live-extended" : "adi-astra-2.2-live";
  return ADI_ASTRA_MODELS.find((m) => m.publicId === targetId) || ADI_ASTRA_MODELS[0];
}

