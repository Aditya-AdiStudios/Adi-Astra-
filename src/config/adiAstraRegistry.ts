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
  bestFor: string;
  capabilities: string[];
  /** Backward-compatible legacy public IDs accepted by API & saved conversations */
  aliases?: string[];
  /** Verified input context window in tokens, or null if not officially specified in config/docs */
  contextWindowTokens?: number | null;
  /** Human-readable input context limit (e.g. "Not specified" when unverified) */
  contextWindowLabel?: string;
  /** Verified max output tokens configured in the app backend, or null for non-text models */
  maxOutputTokens?: number | null;
  /** Human-readable max output limit */
  maxOutputLabel?: string;
  /** For audio/TTS/STT/image/3D/live models: real operational processing limit instead of fake token counts */
  processingLimit?: string;
  supportedInputs: string[];
  supportedOutputs: string[];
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
  bestFor: string;
  capabilities: string[];
  aliases: string[];
  contextWindowTokens: number | null;
  contextWindowLabel: string;
  maxOutputTokens: number | null;
  maxOutputLabel: string;
  processingLimit: string | null;
  supportedInputs: string[];
  supportedOutputs: string[];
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
 * Formats verified token counts into clean readable labels (e.g., 32768 -> "32K tokens", 65536 -> "65.5K tokens").
 * Returns "Not specified" for null/undefined/invalid counts — never fabricates capacities.
 */
export function formatTokenCount(tokens?: number | null): string {
  if (typeof tokens !== "number" || !Number.isFinite(tokens) || tokens <= 0) {
    return "Not specified";
  }
  if (tokens >= 1_000_000) {
    const val = tokens / 1_000_000;
    return `${Number.isInteger(val) ? val : val.toFixed(1)}M tokens`;
  }
  if (tokens >= 1000) {
    const val = tokens / 1000;
    if (tokens === 65536) return "65.5K tokens";
    return `${Number.isInteger(val) ? val : val.toFixed(1)}K tokens`;
  }
  return `${Math.round(tokens)} tokens`;
}

/**
 * Single configuration flag controlling Adi Astra Ultra 4.0 release readiness.
 * Keep false while Ultra 4.0 is in development so it remains Coming Soon,
 * non-selectable in chat, and excluded from callable API models.
 */
export const ENABLE_ADI_ASTRA_ULTRA_4 = false;

/**
 * Canonical brand positioning statement for the Adi Astra family.
 */
export const ADI_ASTRA_BRAND_POSITIONING =
  "Adi Astra is an advanced artificial intelligence model family developed by Adi Studios through combined large language model technologies, custom engineering, intelligent orchestration, optimization, and proprietary AI development. Each model is designed with specialized capabilities to deliver intelligent, efficient, and context-aware experiences.";

/**
 * Legacy/discontinued ID redirect map for backward compatibility with
 * saved chat history and older API integrations.
 */
export const LEGACY_MODEL_ALIASES: Record<string, string> = {
  "adi-astra-2.5-live-extended": "adi-astra-3.5-live-deep",
  "adi-astra-live-deep": "adi-astra-3.5-live-deep",
  "adi-astra-live": "adi-astra-2.2-live",
  "adi-astra-1.0-tts": "adi-astra-3.1-tts",
  "adi-astra-1.0-stt": "adi-astra-3.1-stt",
  "adi-astra-1.0-voice": "adi-astra-3.1-tts",
  // Discontinued Vision 1.0 falls back cleanly to the balanced multimodal Flux tier
  "adi-astra-1.0-vision": "adi-astra-2.8-flux",
};

/**
 * Server-configured max output token ceiling verified in:
 * - src/server/routes/geminiRoutes.ts (maxOutputTokens <= 65536)
 * - src/server/apiGatewayRoutes.ts (maxOutputTokens <= 65536)
 * - src/server/codexAgentEngine.ts (maxOutputTokens = 65536)
 * Input context window varies by underlying endpoint and is not hardcoded in repo config,
 * so it is honestly surfaced as "Not specified".
 */
const VERIFIED_MAX_OUTPUT_TOKENS = 65536;

export const ADI_ASTRA_MODELS: AdiAstraModelSpec[] = [
  // A. Adi Astra Lite — Very fast and efficient
  {
    publicId: "adi-astra-1.5-lite",
    displayName: "Adi Astra 1.5 Lite",
    family: "lite",
    category: "chat",
    shortDescription: "Instant-response lightweight assistant with resilient Lite failover",
    description:
      "Developed by Adi Studios for instant turnaround and low-overhead efficiency, Adi Astra 1.5 Lite handles quick answers, message drafting, concise summaries, and lightweight multimodal questions while providing automatic Lite-family continuity.",
    bestFor: "Quick Q&A, concise summaries, rapid drafting, and reliable Lite failover",
    capabilities: [
      "Instant low-latency responses",
      "Everyday Q&A and brainstorming",
      "Concise summaries & text cleanup",
      "Image & document reading",
    ],
    contextWindowTokens: null,
    contextWindowLabel: "Not specified",
    maxOutputTokens: VERIFIED_MAX_OUTPUT_TOKENS,
    maxOutputLabel: "Up to 65.5K tokens",
    supportedInputs: ["Text", "Images", "Documents"],
    supportedOutputs: ["Text", "Structured JSON"],
    availability: "available",
    isSelectableInChat: true,
    isAvailableInApi: true,
    statusBadge: "Available",
    priorityOrder: 2,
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
    shortDescription: "Primary high-speed Lite model for everyday intelligence",
    description:
      "Built by Adi Studios as the primary fast-response model in the Adi Astra Lite tier, 1.8 Lite pairs crisp speed and tuned orchestration for everyday conversation, quick code edits, translations, and responsive multimodal comprehension.",
    bestFor: "Fast everyday chat, quick coding help, formatting, and high-throughput API calls",
    capabilities: [
      "High-throughput fast inference",
      "Natural everyday chat & drafting",
      "Lightweight code & formatting help",
      "Multimodal image & document analysis",
    ],
    contextWindowTokens: null,
    contextWindowLabel: "Not specified",
    maxOutputTokens: VERIFIED_MAX_OUTPUT_TOKENS,
    maxOutputLabel: "Up to 65.5K tokens",
    supportedInputs: ["Text", "Images", "Documents", "Audio"],
    supportedOutputs: ["Text", "Structured JSON"],
    availability: "available",
    isSelectableInChat: true,
    isAvailableInApi: true,
    statusBadge: "Available",
    priorityOrder: 1,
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
    shortDescription: "Flagship balanced reasoning, coding & research model",
    description:
      "The primary model in the Adi Astra Flux family, engineered by Adi Studios with intelligent orchestration to balance speed with multi-step reasoning, web-grounded synthesis, full-stack coding, and sharp visual comprehension.",
    bestFor: "Daily workhorse tasks, coding, web research, visual inspection, and complex writing",
    capabilities: [
      "Balanced speed & multi-step reasoning",
      "Full-stack coding & debugging",
      "Cited web search synthesis",
      "Visual, chart & PDF comprehension",
    ],
    contextWindowTokens: null,
    contextWindowLabel: "Not specified",
    maxOutputTokens: VERIFIED_MAX_OUTPUT_TOKENS,
    maxOutputLabel: "Up to 65.5K tokens",
    supportedInputs: ["Text", "Images", "Documents", "Audio"],
    supportedOutputs: ["Text", "Code", "Structured JSON"],
    availability: "available",
    isSelectableInChat: true,
    isAvailableInApi: true,
    statusBadge: "Available",
    priorityOrder: 1,
    supportsDeepThinking: true,
    maxThinkingLevel: "HIGH",
    defaultThinkingLevel: "MEDIUM",
    providerModelId: "gemini-3.8-flash",
  },
  {
    publicId: "adi-astra-2.5-flux",
    displayName: "Adi Astra 2.5 Flux",
    family: "flux",
    category: "chat",
    shortDescription: "Versatile balanced Flux model for analysis & coding",
    description:
      "Optimized by Adi Studios for consistent everyday reasoning and technical clarity, Adi Astra 2.5 Flux delivers dependable code generation, document breakdowns, structured explanations, and seamless Flux-family continuity.",
    bestFor: "Structured explanations, document analysis, coding workflows, and steady API reliability",
    capabilities: [
      "Consistent reasoning & clear structure",
      "Code generation & technical review",
      "PDF & multimodal comprehension",
      "Seamless Flux-family continuity",
    ],
    contextWindowTokens: null,
    contextWindowLabel: "Not specified",
    maxOutputTokens: VERIFIED_MAX_OUTPUT_TOKENS,
    maxOutputLabel: "Up to 65.5K tokens",
    supportedInputs: ["Text", "Images", "Documents"],
    supportedOutputs: ["Text", "Code", "Structured JSON"],
    availability: "available",
    isSelectableInChat: true,
    isAvailableInApi: true,
    statusBadge: "Available",
    priorityOrder: 2,
    supportsDeepThinking: true,
    maxThinkingLevel: "HIGH",
    defaultThinkingLevel: "MEDIUM",
    providerModelId: "gemini-3.7-flash",
  },
  {
    publicId: "adi-astra-2.2-flux",
    displayName: "Adi Astra 2.2 Flux",
    family: "flux",
    category: "chat",
    shortDescription: "Responsive Flux model for tool calling & continuity",
    description:
      "Tuned by Adi Studios for brisk turn-taking and dependable execution, Adi Astra 2.2 Flux supports interactive tool calls, visual analysis, artifact drafting, and resilient failover across the Flux tier.",
    bestFor: "Responsive balanced chat, tool-assisted workflows, and Flux failover coverage",
    capabilities: [
      "Responsive balanced chat & analysis",
      "Tool & artifact generation support",
      "Visual & document inspection",
      "Resilient Flux-family continuity",
    ],
    contextWindowTokens: null,
    contextWindowLabel: "Not specified",
    maxOutputTokens: VERIFIED_MAX_OUTPUT_TOKENS,
    maxOutputLabel: "Up to 65.5K tokens",
    supportedInputs: ["Text", "Images", "Documents"],
    supportedOutputs: ["Text", "Code", "Structured JSON"],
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
    shortDescription: "Primary Pro flagship for deep analytical reasoning & STEM",
    description:
      "Adi Studios' primary deep-reasoning model in the Adi Astra family, built for intricate STEM derivations, mathematical proofs, rigorous software architecture, multi-file root-cause debugging, and careful verification.",
    bestFor: "Advanced STEM, math proofs, system design, complex debugging, and deep research",
    capabilities: [
      "Deep multi-step analytical reasoning",
      "Complex STEM, math & proofs",
      "Production software architecture",
      "Deep Thinking & verification",
    ],
    contextWindowTokens: null,
    contextWindowLabel: "Not specified",
    maxOutputTokens: VERIFIED_MAX_OUTPUT_TOKENS,
    maxOutputLabel: "Up to 65.5K tokens",
    supportedInputs: ["Text", "Images", "Documents", "Code"],
    supportedOutputs: ["Text", "Code", "Structured JSON"],
    availability: "available",
    isSelectableInChat: true,
    isAvailableInApi: true,
    statusBadge: "Available",
    priorityOrder: 1,
    supportsDeepThinking: true,
    maxThinkingLevel: "HIGH",
    defaultThinkingLevel: "HIGH",
    providerModelId: "gemini-3.1-pro-preview",
  },
  {
    publicId: "adi-astra-3.1-pro",
    displayName: "Adi Astra 3.1 Pro",
    family: "pro",
    category: "chat",
    shortDescription: "Extra-high thinking Pro model for intricate synthesis",
    description:
      "Designed by Adi Studios for extended analytical depth, Adi Astra 3.1 Pro unlocks extra-high thinking effort to dissect difficult problems, synthesize dense technical material, and keep the Pro tier resilient.",
    bestFor: "Extended technical reasoning, strategic problem decomposition, and deep synthesis",
    capabilities: [
      "Extra-high reasoning effort support",
      "Deep technical & strategic analysis",
      "Dense document decomposition",
      "Seamless Pro-family failover",
    ],
    contextWindowTokens: null,
    contextWindowLabel: "Not specified",
    maxOutputTokens: VERIFIED_MAX_OUTPUT_TOKENS,
    maxOutputLabel: "Up to 65.5K tokens",
    supportedInputs: ["Text", "Images", "Documents", "Code"],
    supportedOutputs: ["Text", "Code", "Structured JSON"],
    availability: "available",
    isSelectableInChat: true,
    isAvailableInApi: true,
    statusBadge: "Available",
    priorityOrder: 2,
    supportsDeepThinking: true,
    maxThinkingLevel: "XHIGH",
    defaultThinkingLevel: "HIGH",
    providerModelId: "gemini-4-hydrogen",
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
    bestFor: "Roadmap preview — upcoming frontier reasoning and multimodal tasks",
    capabilities: [
      "Next-generation frontier reasoning",
      "Flagship multimodal understanding",
      "Complex engineering planning",
      "Extended high-precision synthesis",
    ],
    contextWindowTokens: null,
    contextWindowLabel: "Not specified",
    maxOutputTokens: null,
    maxOutputLabel: "Not specified",
    supportedInputs: ["Text", "Images", "Documents", "Audio"],
    supportedOutputs: ["Text", "Code"],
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
    shortDescription: "Full-stack software engineering orchestrator for Adi Codex Studio",
    description:
      "Dedicated software engineering model engineered by Adi Studios using combined coding model orchestration and custom build verification pipelines. Built to navigate multi-file repositories, isolate root causes, refactor safely, and ship verified apps in Codex Studio.",
    bestFor: "Multi-file app engineering, automated debugging, refactoring, and build verification",
    capabilities: [
      "Multi-file workspace engineering",
      "XHigh deep architectural reasoning",
      "Root-cause debugging & verification",
      "Live sandbox preview integration",
    ],
    contextWindowTokens: null,
    contextWindowLabel: "Not specified",
    maxOutputTokens: VERIFIED_MAX_OUTPUT_TOKENS,
    maxOutputLabel: "Up to 65.5K tokens",
    processingLimit: "78K–110K chars compacted workspace context",
    supportedInputs: ["Text", "Code", "Project Files", "Images"],
    supportedOutputs: ["Code", "File Patches", "Text"],
    availability: "available",
    isSelectableInChat: false,
    isAvailableInApi: false,
    statusBadge: "Available",
    supportsDeepThinking: true,
    maxThinkingLevel: "XHIGH",
    defaultThinkingLevel: "HIGH",
  },
  {
    publicId: "adi-astra-2.2-live",
    displayName: "Adi Astra 3.2 Live",
    family: "live",
    category: "specialized",
    shortDescription: "Low-latency real-time duplex voice & camera conversation model",
    description:
      "Engineered by Adi Studios for fast, natural two-way voice and live camera dialogue. Adi Astra 3.2 Live combines real-time audio streaming, instant interruption handling, live web lookup, and adaptive personality orchestration for fluid conversations.",
    bestFor: "Real-time voice chats, hands-free camera Q&A, language practice, and instant tutoring",
    capabilities: [
      "Fast duplex voice conversations",
      "Live camera visual understanding",
      "Natural interruption & turn-taking",
      "Real-time web search & memory tools",
    ],
    aliases: ["adi-astra-live"],
    contextWindowTokens: null,
    contextWindowLabel: "Not specified",
    maxOutputTokens: null,
    maxOutputLabel: "Real-time audio stream",
    processingLimit: "Real-time 16 kHz input / 24 kHz output audio + 1 FPS camera",
    supportedInputs: ["Live Audio (PCM 16kHz)", "Live Camera (JPEG)", "Text"],
    supportedOutputs: ["Live Audio (PCM 24kHz)", "Live Transcript"],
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
    publicId: "adi-astra-3.5-live-deep",
    displayName: "Adi Astra 3.5 Live Deep",
    family: "live",
    category: "specialized",
    shortDescription: "Deep-reasoning extended thinking model for Live Calls",
    description:
      "Adi Studios' extended-thinking real-time Live Call model, pairing natural spoken dialogue and live camera inspection with deliberate multi-step analytical reasoning for complex questions asked out loud.",
    bestFor: "Hard STEM walkthroughs, complex live problem solving, and detailed camera analysis",
    capabilities: [
      "Deep real-time voice reasoning",
      "Multi-step STEM & camera analysis",
      "Non-blocking live web & memory tools",
      "Adaptive spoken clarity without jargon",
    ],
    aliases: ["adi-astra-2.5-live-extended", "adi-astra-live-deep"],
    contextWindowTokens: null,
    contextWindowLabel: "Not specified",
    maxOutputTokens: null,
    maxOutputLabel: "Real-time audio stream",
    processingLimit: "Real-time 16 kHz input / 24 kHz output audio + 1 FPS camera",
    supportedInputs: ["Live Audio (PCM 16kHz)", "Live Camera (JPEG)", "Text"],
    supportedOutputs: ["Live Audio (PCM 24kHz)", "Live Transcript"],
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
    publicId: "adi-astra-3.1-tts",
    displayName: "Adi Astra 3.1 TTS",
    family: "tts",
    category: "specialized",
    shortDescription: "Expressive multilingual text-to-speech across 6 Adi voices",
    description:
      "Proprietary neural speech synthesis pipeline orchestrated by Adi Studios to deliver natural phrasing, regional Indian and global accents, and streaming playback across all six Adi AI voices (Nova, Luna, Sol, Zypher, Kairo, and Iris).",
    bestFor: "Read-aloud responses, multilingual voiceovers, accessibility audio, and TTS API apps",
    capabilities: [
      "6 expressive Adi voice personalities",
      "Streaming low-latency audio playback",
      "22+ regional & global languages",
      "Automatic tone & cadence styling",
    ],
    aliases: ["adi-astra-1.0-tts", "adi-astra-1.0-voice"],
    contextWindowTokens: null,
    contextWindowLabel: "Not specified",
    maxOutputTokens: null,
    maxOutputLabel: "Audio waveform",
    processingLimit: "Up to 3,500 characters per synthesis request",
    supportedInputs: ["Text", "Voice Preset", "Language Code"],
    supportedOutputs: ["Audio (WAV / PCM 24kHz stream)"],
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
    publicId: "adi-astra-3.1-stt",
    displayName: "Adi Astra 3.1 STT/Transcribe",
    family: "stt",
    category: "specialized",
    shortDescription: "Accurate multilingual speech-to-text & transcription model",
    description:
      "Real-time voice dictation and audio transcription pipeline developed by Adi Studios, converting spoken audio across global and regional languages into clean, punctuated, editable text inside chat and developer API workflows.",
    bestFor: "Voice dictation, meeting note capture, multilingual transcription, and STT API apps",
    capabilities: [
      "Real-time browser voice dictation",
      "Uploaded audio clip transcription",
      "Multilingual BCP-47 language routing",
      "Clean punctuation & interim cleanup",
    ],
    aliases: ["adi-astra-1.0-stt"],
    contextWindowTokens: null,
    contextWindowLabel: "Not specified",
    maxOutputTokens: null,
    maxOutputLabel: "Transcribed text",
    processingLimit: "Standard short-to-medium audio clips & live dictation",
    supportedInputs: ["Audio (WAV / MP3 / WebM / PCM)"],
    supportedOutputs: ["Text Transcript"],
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
      "Visual synthesis pipeline orchestrated by Adi Studios with intelligent prompt enhancement, composition planning, aspect-ratio controls, and reference-guided editing for crisp artwork, product concepts, and creative scenes.",
    bestFor: "Image creation, concept visuals, aspect-ratio graphics, and reference-guided edits",
    capabilities: [
      "Custom aspect ratio rendering",
      "Smart scene & prompt enhancement",
      "Reference image editing workflows",
      "High-resolution raster output",
    ],
    contextWindowTokens: null,
    contextWindowLabel: "Not specified",
    maxOutputTokens: null,
    maxOutputLabel: "Image asset",
    processingLimit: "Prompt-driven generation & single/multi-reference edits",
    supportedInputs: ["Text Prompt", "Reference Images"],
    supportedOutputs: ["Image (PNG / JPEG / WebP)"],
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
    shortDescription: "Multi-tool AI 3D creation engine for meshes, textures & export",
    description:
      "Dedicated multi-tool 3D creation engine developed by Adi Studios that combines planning, procedural geometry building, sandboxed script generation, PBR texture synthesis, automated mesh inspection/repair, and optional cloud 3D conversion.",
    bestFor: "Text-to-3D, Image-to-3D, PBR asset authoring, and GLB/OBJ/STL mesh export",
    capabilities: [
      "Multi-tool planning & mesh auto-repair",
      "Procedural, CAD & script 3D synthesis",
      "Procedural PBR textures & UV mapping",
      "GLB, GLTF, OBJ & STL export",
    ],
    contextWindowTokens: null,
    contextWindowLabel: "Not specified",
    maxOutputTokens: null,
    maxOutputLabel: "3D mesh asset",
    processingLimit: "Up to 200K target faces on cloud enhancement",
    supportedInputs: ["Text Prompt", "Reference Images", "Multi-view Images"],
    supportedOutputs: ["3D Mesh (GLB / GLTF / OBJ / STL)"],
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
      "Very fast and efficient — powered by Adi Astra 1.8 Lite with automatic Lite-family failover to 1.5 Lite.",
    priorityPublicIds: ["adi-astra-1.8-lite", "adi-astra-1.5-lite"],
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
        toolCallingNote: "Supports native function calling, visual inspection, web search, and multi-step orchestration.",
      };
    case "live":
      return {
        supportsNativeToolCalling: true,
        supportsParallelToolCalls: false,
        supportsAgentToolLoop: false,
        supportsWebSearch: true,
        supportsVision: true,
        toolCallingNote: "Supports real-time Live Call tool execution (web search, memory, and device actions).",
      };
    case "3d":
      return {
        supportsNativeToolCalling: true,
        supportsParallelToolCalls: true,
        supportsAgentToolLoop: true,
        supportsWebSearch: false,
        supportsVision: true,
        toolCallingNote: "Dedicated multi-tool 3D pipeline (Planner, Procedural, CAD Geometry, Script Builder, Textures, Mesh Repair & Export).",
      };
    case "vision":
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
        toolCallingNote: "Specialized media/audio pipeline without general function-calling loops.",
      };
  }
}

export function toPublicAdiAstraModel(spec: AdiAstraModelSpec): PublicAdiAstraModel {
  const defaultEndpoints: ApiEndpointPath[] =
    spec.apiEndpoints ||
    (spec.isAvailableInApi && spec.category === "chat" ? ["/api/v1/chat/completions"] : []);
  const contextWindowTokens =
    typeof spec.contextWindowTokens === "number" ? spec.contextWindowTokens : null;
  const maxOutputTokens =
    typeof spec.maxOutputTokens === "number" ? spec.maxOutputTokens : null;

  return {
    publicId: spec.publicId,
    displayName: spec.displayName,
    family: spec.family,
    category: spec.category,
    shortDescription: spec.shortDescription,
    description: spec.description,
    bestFor: spec.bestFor,
    capabilities: spec.capabilities,
    aliases: spec.aliases || [],
    contextWindowTokens,
    contextWindowLabel: spec.contextWindowLabel || formatTokenCount(contextWindowTokens),
    maxOutputTokens,
    maxOutputLabel: spec.maxOutputLabel || formatTokenCount(maxOutputTokens),
    processingLimit: spec.processingLimit || null,
    supportedInputs: spec.supportedInputs,
    supportedOutputs: spec.supportedOutputs,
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

export function resolveCanonicalAdiAstraId(publicId: string): string {
  const norm = (publicId || "").toLowerCase().trim();
  if (LEGACY_MODEL_ALIASES[norm]) return LEGACY_MODEL_ALIASES[norm];
  const aliasMatch = ADI_ASTRA_MODELS.find((m) =>
    (m.aliases || []).some((a) => a.toLowerCase() === norm)
  );
  return aliasMatch ? aliasMatch.publicId : norm;
}

export function getAdiAstraModelByPublicId(publicId: string): AdiAstraModelSpec | undefined {
  const norm = resolveCanonicalAdiAstraId(publicId);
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
 * with strict intra-family failover, legacy alias support, and Coming Soon protection.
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

  // Exact adi-astra-* public model IDs (including backward-compatible aliases)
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
  const norm = (thinkingLevel || "").toLowerCase().trim();
  const isExtended =
    norm === "extended" ||
    norm === "deep" ||
    norm === "live_deep" ||
    norm === "adi-astra-3.5-live-deep" ||
    norm === "adi-astra-2.5-live-extended" ||
    norm === "adi-astra-live-deep";
  const targetId = isExtended ? "adi-astra-3.5-live-deep" : "adi-astra-2.2-live";
  return ADI_ASTRA_MODELS.find((m) => m.publicId === targetId) || ADI_ASTRA_MODELS[0];
}
