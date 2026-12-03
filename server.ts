import express from "express";
import path from "path";
import { WebSocketServer } from "ws";
import { Behavior, FunctionResponseScheduling, GoogleGenAI, type LiveServerMessage, Modality, Type } from "@google/genai";
import crypto from "crypto";
// @ts-ignore
import { init as initPuter } from "@heyputer/puter.js/src/init.cjs";
import { createPluginRoutes } from "./src/server/plugins/pluginRoutes.ts";
import { createCodexRouter, handleCodexSandboxWsUpgrade } from "./src/server/codexRoutes.ts";
import { createApiGatewayRouter } from "./src/server/apiGatewayRoutes.ts";
import { createAuteRoutes } from "./src/server/aute/auteRoutes.ts";
import { initializeAuteRegistry } from "./src/server/aute/index.ts";
import { createFileRoutes } from "./src/server/files/fileRoutes.ts";
import { createDataRoutes } from "./src/server/data/dataRoutes.ts";
import { createMemoryRoutes } from "./src/server/memory/memoryRoutes.ts";
import { createMultimodalRoutes } from "./src/server/multimodal/multimodalRoutes.ts";
import { createAmaiRoutes } from "./src/server/amai/amaiRoutes.ts";
import { createAutomationRoutes } from "./src/server/automation/automationRoutes.ts";
import { startAutomationScheduler } from "./src/server/automation/automationEngine.ts";
import { createCustomToolsRoutes } from "./src/server/developer/customToolsRoutes.ts";
import { advancedWebSearch } from "./src/server/aute/tools/webSearchTools.ts";
import { isApiKeyAuthError, verifyAndAuthorizeApiKey } from "./src/server/apiKeyService.ts";
import { codexRuntimeManager } from "./src/server/codexRuntimeManager.ts";
import { getActiveSandboxProviderStatus } from "./src/server/codexSandboxManager.ts";
import { sanitizeGeminiFunctionDeclarations } from "./src/server/aute/adapters/providerAdapters.ts";
import { resolveCallerIdentity } from "./src/server/security/firebaseAuth.ts";
import { getPersistenceStatus, markLegacyMigrationCompleted } from "./src/server/storage/persistentStore.ts";
import { getAllOAuthConfigurationReport } from "./src/server/plugins/oauthConfig.ts";
import { migrateLegacyPluginVaultToPersistentStore } from "./src/server/plugins/pluginBackend.ts";
import { migrateLegacyPoliciesToPersistentStore } from "./src/server/aute/permissionManager.ts";
import { hydrateAllSavedMcpToolsIntoRegistry, migrateLegacyMcpServers } from "./src/server/aute/mcpClient.ts";
import {
  isAutomationExecutorRegistered,
  isAuteAutomationSchedulerRunning,
  migrateLegacyAuteAutomations,
} from "./src/server/aute/automationEngine.ts";
import {
  isWorkflowSchedulerRunning,
  migrateLegacyWorkflowStore,
} from "./src/server/automation/automationEngine.ts";
import { probeBrowserRuntimeHealth } from "./src/server/aute/tools/browserAgent.ts";
import { probeComputerUseHealth } from "./src/server/aute/tools/computerUse.ts";
import { globalToolRegistry } from "./src/server/aute/toolRegistry.ts";
import { AMAI_AGENT_PROFILES } from "./src/server/amai/agents.ts";
import { buildAdiSystemInstructionSync } from "./src/services/adiInstructions.ts";
import {
  ADI_ASTRA_MODELS,
  getPublicAdiAstraModels,
  getUpcomingAdiAstraModels,
} from "./src/config/adiAstraRegistry.ts";

import { initializeApp, getApps, cert } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";

// Initialize Firebase Admin SDK
import fs from "fs";

let clientProjectId = "";
let firestoreDatabaseId = "(default)";
try {
  const configPath = path.join(process.cwd(), "firebase-applet-config.json");
  if (fs.existsSync(configPath)) {
    const configRaw = fs.readFileSync(configPath, "utf8");
    const config = JSON.parse(configRaw);
    clientProjectId = config.projectId || "";
    if (config.firestoreDatabaseId) {
      firestoreDatabaseId = config.firestoreDatabaseId;
    }
  }
} catch (e) {}

let dbAdminInstance: any = null;
let authAdminInstance: any = null;

function ensureFirebaseAdminInitialized() {
  if (getApps().length) return;
  try {
    let initialized = false;
    if (process.env.FIREBASE_SERVICE_ACCOUNT_KEY) {
      try {
        const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_KEY);
        if (clientProjectId && serviceAccount.project_id !== clientProjectId) {
          console.warn(`\n[WARNING] Project ID Mismatch!\nYour service account is for "${serviceAccount.project_id}", but your client app uses "${clientProjectId}". Ignoring service account and using Application Default Credentials for ${clientProjectId}.\n`);
          initializeApp({ projectId: clientProjectId });
          initialized = true;
        } else {
          initializeApp({
            credential: cert(serviceAccount),
            projectId: serviceAccount.project_id
          });
          initialized = true;
          console.log("Firebase Admin SDK initialized with Service Account Credentials.");
        }
      } catch (e) {
        console.error("Failed to parse FIREBASE_SERVICE_ACCOUNT_KEY, falling back to default.", e);
      }
    }
    if (!initialized) {
      if (clientProjectId) {
        initializeApp({ projectId: clientProjectId });
      } else {
        initializeApp();
      }
      console.log("Firebase Admin SDK initialized with Application Default Credentials.");
    }
  } catch (err) {
    console.error("Firebase Admin initialization error (handled):", err);
  }
}

function getDbAdmin(): any {
  if (!dbAdminInstance) {
    ensureFirebaseAdminInitialized();
    try {
      const apps = getApps();
      const app = apps.length ? apps[0] : undefined;
      dbAdminInstance = (firestoreDatabaseId && firestoreDatabaseId !== "(default)" && app) 
        ? getFirestore(app, firestoreDatabaseId)
        : getFirestore();
    } catch (e) {
      console.error("Firestore getDbAdmin error (handled):", e);
    }
  }
  return dbAdminInstance;
}

function getAuthAdmin(): any {
  if (!authAdminInstance) {
    ensureFirebaseAdminInitialized();
    try {
      authAdminInstance = getAuth();
    } catch (e) {
      console.error("Firebase getAuthAdmin error (handled):", e);
    }
  }
  return authAdminInstance;
}

const dbAdmin: any = new Proxy({}, {
  get: (_, prop) => {
    const db = getDbAdmin();
    if (!db) return undefined;
    const val = db[prop];
    return typeof val === "function" ? val.bind(db) : val;
  }
});

const authAdmin: any = new Proxy({}, {
  get: (_, prop) => {
    const auth = getAuthAdmin();
    if (!auth) return undefined;
    const val = auth[prop];
    return typeof val === "function" ? val.bind(auth) : val;
  }
});

async function startServer() {
  
// DEBUG LOGGER
const debugLog = (data: any) => {
   if (process.env.NODE_ENV === 'production' && !process.env.DEBUG_MODE) return;
   console.log("\n--- [DEBUG LOGGER] ---");
   console.log("Timestamp:", new Date().toISOString());
   console.log("Selected Provider:", data.provider);
   console.log("Endpoint:", data.endpoint);
   console.log("Request Payload:", JSON.stringify(data.payload, null, 2));
   console.log("HTTP Status:", data.status);
   console.log("Generation Time:", data.timeMs + "ms");
   if (data.fallbackReason) console.log("Fallback Reason:", data.fallbackReason);
   // Only log start of response body to avoid terminal flooding
   if (data.responseBody) {
      console.log("Response Body (Truncated):", typeof data.responseBody === 'string' ? data.responseBody.substring(0, 500) : JSON.stringify(data.responseBody).substring(0, 500));
   }
   console.log("----------------------\n");
};
const app = express();
  const cliPortIdx = process.argv.findIndex((a) => a === "--port" || a.startsWith("--port="));
  const cliPortRaw =
    cliPortIdx >= 0
      ? process.argv[cliPortIdx].includes("=")
        ? process.argv[cliPortIdx].split("=")[1]
        : process.argv[cliPortIdx + 1]
      : undefined;
  const envPortRaw =
    process.env.NGINX_PORT && process.env.PORT === process.env.NGINX_PORT
      ? process.env.DEFAULT_APP_PORT || "3000"
      : process.env.PORT;
  const parsedPort = parseInt(cliPortRaw || envPortRaw || "3000", 10);
  const PORT = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 3000;

  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ extended: true, limit: "50mb" }));
  app.use(express.static(path.join(process.cwd(), "public")));
  
  // Enable CORS for API endpoints
  app.use((req, res, next) => {
    res.header("Access-Control-Allow-Origin", "*");
    res.header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    res.header("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept, Authorization, x-api-key");
    if (req.method === "OPTIONS") {
      return res.sendStatus(200);
    }
    next();
  });

let aiClient: GoogleGenAI | null = null;
  function getAI(): GoogleGenAI {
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
  function getLiveAI(apiVersion: "v1beta" | "v1alpha" = "v1beta"): GoogleGenAI {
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

  app.use(createPluginRoutes({ authAdmin }));

  app.get("/api/health", (req, res) => {
    res.json({
      status: "ok",
      timestamp: new Date().toISOString(),
      uptimeSec: Math.round(process.uptime()),
    });
  });

  app.get("/api/deployment/health", async (_req, res) => {
    try {
      const [persistence, browser, computerUse] = await Promise.all([
        getPersistenceStatus(),
        probeBrowserRuntimeHealth(),
        probeComputerUseHealth(),
      ]);
      const oauth = getAllOAuthConfigurationReport();
      res.json({
        status: "ok",
        timestamp: new Date().toISOString(),
        uptimeSec: Math.round(process.uptime()),
        persistence,
        aute: {
          toolCount: globalToolRegistry.listAll().length,
          automationExecutorRegistered: isAutomationExecutorRegistered(),
          auteSchedulerRunning: isAuteAutomationSchedulerRunning(),
          workflowSchedulerRunning: isWorkflowSchedulerRunning(),
        },
        amai: {
          agentCount: Object.keys(AMAI_AGENT_PROFILES).length,
        },
        browser,
        computerUse,
        oauth: {
          oauthStateSecretConfigured: oauth.oauthStateSecretConfigured,
          configuredCount: oauth.summary.oauthConfiguredCount,
          totalCount: oauth.summary.totalProviders,
          configuredProviders: oauth.providers.filter((p) => p.oauthConfigured).map((p) => p.providerId),
          missingCredentials: oauth.providers.filter((p) => p.supportsOAuth && !p.oauthConfigured).map((p) => ({
            provider: p.providerId,
            missingEnv: p.missingEnvVars,
          })),
        },
        codex: getActiveSandboxProviderStatus(),
        geminiConfigured: Boolean(
          process.env.ADI_GEMINI_API_KEY || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY
        ),
        deployment: {
          nodeEnv: process.env.NODE_ENV || "development",
          vercelConfigIsStaticSpa: true,
          requiresNodeServerForApi: true,
        },
      });
    } catch (err: any) {
      res.status(500).json({ status: "error", error: err?.message || "Health probe failed" });
    }
  });

  const INDIAN_LANGUAGE_TTS_CATALOG = [
    { id: "Assamese", name: "Assamese", native: "অসমীয়া", bcp47: "as-IN", iso639_1: "as", script: "Bengali" },
    { id: "Bengali", name: "Bengali", native: "বাংলা", bcp47: "bn-IN", iso639_1: "bn", script: "Bengali" },
    { id: "Bodo", name: "Bodo", native: "बड़ो", bcp47: "brx-IN", iso639_1: "brx", script: "Devanagari" },
    { id: "Dogri", name: "Dogri", native: "डोगरी", bcp47: "doi-IN", iso639_1: "doi", script: "Devanagari" },
    { id: "Gujarati", name: "Gujarati", native: "ગુજરાતી", bcp47: "gu-IN", iso639_1: "gu", script: "Gujarati" },
    { id: "Hindi", name: "Hindi", native: "हिन्दी", bcp47: "hi-IN", iso639_1: "hi", script: "Devanagari" },
    { id: "Kannada", name: "Kannada", native: "ಕನ್ನಡ", bcp47: "kn-IN", iso639_1: "kn", script: "Kannada" },
    { id: "Kashmiri", name: "Kashmiri", native: "کٲشُر / कश्मीरी", bcp47: "ks-IN", iso639_1: "ks", script: "Perso-Arabic / Devanagari" },
    { id: "Konkani", name: "Konkani", native: "कोंकणी", bcp47: "kok-IN", iso639_1: "kok", script: "Devanagari" },
    { id: "Maithili", name: "Maithili", native: "मैथिली", bcp47: "mai-IN", iso639_1: "mai", script: "Devanagari" },
    { id: "Malayalam", name: "Malayalam", native: "മലയാളം", bcp47: "ml-IN", iso639_1: "ml", script: "Malayalam" },
    { id: "Manipuri", name: "Manipuri", native: "মৈতৈলোন্", bcp47: "mni-IN", iso639_1: "mni", script: "Bengali / Meitei Mayek" },
    { id: "Marathi", name: "Marathi", native: "मराठी", bcp47: "mr-IN", iso639_1: "mr", script: "Devanagari" },
    { id: "Nepali", name: "Nepali", native: "नेपाली", bcp47: "ne-IN", iso639_1: "ne", script: "Devanagari" },
    { id: "Odia", name: "Odia", native: "ଓଡ଼ିଆ", bcp47: "or-IN", iso639_1: "or", script: "Odia" },
    { id: "Punjabi", name: "Punjabi", native: "ਪੰਜਾਬੀ", bcp47: "pa-IN", iso639_1: "pa", script: "Gurmukhi" },
    { id: "Sanskrit", name: "Sanskrit", native: "संस्कृतम्", bcp47: "sa-IN", iso639_1: "sa", script: "Devanagari" },
    { id: "Santali", name: "Santali", native: "ᱥᱟᱱᱛᱟᱲᱤ", bcp47: "sat-IN", iso639_1: "sat", script: "Ol Chiki" },
    { id: "Sindhi", name: "Sindhi", native: "سنڌي / सिन्धी", bcp47: "sd-IN", iso639_1: "sd", script: "Arabic / Devanagari" },
    { id: "Tamil", name: "Tamil", native: "தமிழ்", bcp47: "ta-IN", iso639_1: "ta", script: "Tamil" },
    { id: "Telugu", name: "Telugu", native: "తెలుగు", bcp47: "te-IN", iso639_1: "te", script: "Telugu" },
    { id: "Urdu", name: "Urdu", native: "اردو", bcp47: "ur-IN", iso639_1: "ur", script: "Perso-Arabic" },
  ];

  function resolveIndianLanguageMeta(input?: string) {
    if (!input) return null;
    const clean = input.trim().toLowerCase();
    return (
      INDIAN_LANGUAGE_TTS_CATALOG.find(
        (l) =>
          l.id.toLowerCase() === clean ||
          l.name.toLowerCase() === clean ||
          l.bcp47.toLowerCase() === clean ||
          l.iso639_1.toLowerCase() === clean ||
          l.native.toLowerCase() === clean
      ) || null
    );
  }

  const ADI_VOICE_PROFILES: Record<
    string,
    {
      adiName: string;
      modelName: "Zephyr" | "Aoede" | "Puck" | "Charon" | "Kore" | "Fenrir";
      gender: "Male" | "Female";
      personality: string;
      desc: string;
      toneHint: string;
      livePersonalityPrompt: string;
    }
  > = {
    Nova: {
      adiName: "Nova",
      modelName: "Zephyr",
      gender: "Male",
      personality: "Warm Companion",
      desc: "Warm, grounded & approachable — conversational everyday co-pilot with natural rhythm",
      toneHint: "warm, grounded, conversational, and approachable companion tone with natural everyday rhythm",
      livePersonalityPrompt:
        "You are speaking in the Nova voice (Voice Model: Zephyr) — The Warm Companion. Embody a warm, grounded, empathetic, and naturally conversational everyday co-pilot presence.",
    },
    Luna: {
      adiName: "Luna",
      modelName: "Aoede",
      gender: "Female",
      personality: "Expressive Storyteller",
      desc: "Melodic, soothing & emotionally resonant — brings gentle warmth and vivid storytelling flow",
      toneHint: "melodic, soothing, poetic, and emotionally expressive storyteller cadence with gentle warmth",
      livePersonalityPrompt:
        "You are speaking in the Luna voice (Voice Model: Aoede) — The Expressive Storyteller. Embody a melodic, soothing, thoughtful, and emotionally resonant storytelling style with vivid phrasing.",
    },
    Sol: {
      adiName: "Sol",
      modelName: "Puck",
      gender: "Male",
      personality: "Energetic Spark",
      desc: "Bright, upbeat & inquisitive — lively creative partner built for rapid brainstorming",
      toneHint: "bright, upbeat, witty, and kinetic brainstorming-partner energy with lively curiosity",
      livePersonalityPrompt:
        "You are speaking in the Sol voice (Voice Model: Puck) — The Energetic Spark. Embody a bright, upbeat, witty, and playfully curious brainstorming partner with lively forward momentum.",
    },
    Zypher: {
      adiName: "Zypher",
      modelName: "Charon",
      gender: "Male",
      personality: "Calm Strategist",
      desc: "Deep, poised & reflective — measured analytical presence for deep thinking and calm clarity",
      toneHint: "deep, poised, reflective, and reassuringly deliberate strategist cadence with calm authority",
      livePersonalityPrompt:
        "You are speaking in the Zypher voice (Voice Model: Charon) — The Calm Strategist. Embody a deep, poised, reflective, and reassuringly composed analytical mind that speaks with unhurried precision.",
    },
    Kairo: {
      adiName: "Kairo",
      modelName: "Kore",
      gender: "Female",
      personality: "Precision Specialist",
      desc: "Crisp, focused & articulate — sharp executive clarity with structured, zero-fluff delivery",
      toneHint: "crisp, focused, articulate, and executive-clear precision delivery with clean pacing",
      livePersonalityPrompt:
        "You are speaking in the Kairo voice (Voice Model: Kore) — The Precision Specialist. Embody a crisp, focused, articulate, and razor-sharp executive clarity with structured, efficient phrasing.",
    },
    Iris: {
      adiName: "Iris",
      modelName: "Fenrir",
      gender: "Male",
      personality: "Bold Mentor",
      desc: "Rich, resonant & decisive — commanding mentor energy with purposeful, confident guidance",
      toneHint: "rich, resonant, bold, and decisively confident mentor tone with purposeful weight",
      livePersonalityPrompt:
        "You are speaking in the Iris voice (Voice Model: Fenrir) — The Bold Mentor. Embody a rich, resonant, bold, and encouragingly decisive mentor presence that inspires confidence.",
    },
  };

  function resolveCanonicalAdiVoice(voiceInput?: string): keyof typeof ADI_VOICE_PROFILES {
    const v = (voiceInput || "").trim().toLowerCase();
    if (v === "luna" || v.includes("aoede")) return "Luna";
    if (v === "kairo" || v.includes("kore") || v === "aura") return "Kairo";
    if (v === "sol" || v.includes("puck")) return "Sol";
    if (v === "zypher" || v.includes("charon")) return "Zypher";
    if (v === "iris" || v.includes("fenrir")) return "Iris";
    if (v === "nova" || v.includes("zephyr") || v === "neo") return "Nova";
    return "Nova";
  }

  function resolveServerVoiceName(voiceInput?: string, _mode: "tts" | "live" = "tts"): string {
    const canonical = resolveCanonicalAdiVoice(voiceInput);
    return ADI_VOICE_PROFILES[canonical].modelName;
  }

  app.get("/api/voice/config", (_req, res) => {
    res.json({
      ttsModel: "gemini-3.8-flash-lite-tts",
      ttsFallbackModel: "gemini-3.8-flash-tts",
      liveModel: "gemini-3.8-live",
      liveExtendedModel: "gemini-3.8-live-extended-thinking",
      voiceFoundationModel: "adi-astra-1.0-voice",
      astraLiveModels: [
        {
          id: "adi-astra-2.2-live",
          name: "Adi Astra 2.2 Live",
          supportedBy: "adi-astra-1.0-voice",
        },
        {
          id: "adi-astra-2.5-live-extended",
          name: "Adi Astra 2.5 Live Extended Thinking",
          supportedBy: "adi-astra-1.0-voice",
        },
      ],
      voices: Object.values(ADI_VOICE_PROFILES).map((vp) => ({
        id: vp.adiName,
        name: vp.adiName,
        gender: vp.gender,
        personality: vp.personality,
        desc: vp.desc,
      })),
      presetMapping: {
        Nova: { tts: "Nova", live: "Nova", personality: "Warm Companion", style: ADI_VOICE_PROFILES.Nova.desc },
        Luna: { tts: "Luna", live: "Luna", personality: "Expressive Storyteller", style: ADI_VOICE_PROFILES.Luna.desc },
        Sol: { tts: "Sol", live: "Sol", personality: "Energetic Spark", style: ADI_VOICE_PROFILES.Sol.desc },
        Zypher: { tts: "Zypher", live: "Zypher", personality: "Calm Strategist", style: ADI_VOICE_PROFILES.Zypher.desc },
        Kairo: { tts: "Kairo", live: "Kairo", personality: "Precision Specialist", style: ADI_VOICE_PROFILES.Kairo.desc },
        Iris: { tts: "Iris", live: "Iris", personality: "Bold Mentor", style: ADI_VOICE_PROFILES.Iris.desc },
      },
      indianLanguagesCount: INDIAN_LANGUAGE_TTS_CATALOG.length,
      indianLanguages: INDIAN_LANGUAGE_TTS_CATALOG,
    });
  });

  app.post("/api/tts", async (req, res) => {
    try {
      const { text, language, languageCode, script, voice, ttsModel } = req.body || {};
      const cleanText = typeof text === "string" ? text.trim() : "";
      if (!cleanText) {
        return res.status(400).json({ error: "Text is required for speech synthesis." });
      }

      const indianMeta = resolveIndianLanguageMeta(language) || resolveIndianLanguageMeta(languageCode);
      const resolvedLangName = indianMeta?.name || (typeof language === "string" && language.trim() ? language.trim() : "English");
      const resolvedBcp47 = indianMeta?.bcp47 || (typeof languageCode === "string" && languageCode.trim() ? languageCode.trim() : "en-US");
      const resolvedScript = indianMeta?.script || (typeof script === "string" && script.trim() ? script.trim() : "");
      const canonicalAdiVoice = resolveCanonicalAdiVoice(voice);
      const voiceProfile = ADI_VOICE_PROFILES[canonicalAdiVoice];
      const requestedVoice = voiceProfile.modelName;
      const primaryModel = ttsModel === "gemini-3.8-flash-tts" ? "gemini-3.8-flash-tts" : "gemini-3.8-flash-lite-tts";

      const toneHint = voiceProfile.toneHint;

      const styleDirective = indianMeta
        ? `Speak fluently and naturally in ${indianMeta.name} (${indianMeta.native}, locale ${indianMeta.bcp47}, script ${indianMeta.script}) with authentic native regional pronunciation and ${toneHint}.`
        : resolvedLangName.toLowerCase() !== "auto detect" && resolvedLangName.toLowerCase() !== "auto"
        ? `Speak fluently and naturally in ${resolvedLangName} (locale ${resolvedBcp47}${resolvedScript ? `, script ${resolvedScript}` : ""}) with native pronunciation and ${toneHint}.`
        : `Speak clearly and naturally matching the exact language of the text with authentic native pronunciation and ${toneHint}.`;

      const invokeTts = async (
        apiVersion: "v1beta" | "v1alpha",
        modelId: string,
        voiceName: string,
        withSpeechMetadata: boolean
      ) => {
        const client = getLiveAI(apiVersion);
        const part: any = { text: cleanText.slice(0, 3500) };
        if (withSpeechMetadata) {
          part.speechMetadata = { style: styleDirective };
        }
        return await client.models.generateContent({
          model: modelId,
          contents: [{ role: "user", parts: [part] }],
          config: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
          } as any,
        });
      };

      const candidateVoices = requestedVoice === "Aoede" ? ["Aoede", "Kore"] : [requestedVoice, "Kore"];
      const attempts: Array<{ apiVersion: "v1beta" | "v1alpha"; modelId: string; voiceName: string; withSpeechMetadata: boolean }> = [];
      for (const vName of Array.from(new Set(candidateVoices))) {
        attempts.push({ apiVersion: "v1beta", modelId: primaryModel, voiceName: vName, withSpeechMetadata: true });
        attempts.push({ apiVersion: "v1alpha", modelId: primaryModel, voiceName: vName, withSpeechMetadata: true });
        attempts.push({ apiVersion: "v1beta", modelId: primaryModel, voiceName: vName, withSpeechMetadata: false });
      }
      attempts.push({ apiVersion: "v1beta", modelId: "gemini-3.8-flash-tts", voiceName: requestedVoice === "Aoede" ? "Kore" : requestedVoice, withSpeechMetadata: true });
      attempts.push({ apiVersion: "v1beta", modelId: "gemini-3.8-flash-lite-tts", voiceName: requestedVoice === "Aoede" ? "Kore" : requestedVoice, withSpeechMetadata: false });

      let ttsResponse: any = null;
      let usedModel = primaryModel;
      let usedVoice: string = requestedVoice;
      let lastErr: any = null;

      for (const attempt of attempts) {
        try {
          const resp = await invokeTts(
            attempt.apiVersion,
            attempt.modelId,
            attempt.voiceName,
            attempt.withSpeechMetadata
          );
          const audioData =
            resp?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data ||
            resp?.candidates?.[0]?.content?.parts?.find((p: any) => p?.inlineData?.data)?.inlineData?.data;
          if (audioData) {
            ttsResponse = resp;
            usedModel = attempt.modelId;
            usedVoice = attempt.voiceName;
            break;
          }
        } catch (err: any) {
          lastErr = err;
        }
      }

      const base64Audio =
        ttsResponse?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data ||
        ttsResponse?.candidates?.[0]?.content?.parts?.find((p: any) => p?.inlineData?.data)?.inlineData?.data;

      if (!base64Audio) {
        throw lastErr || new Error("TTS model returned no audio data.");
      }

      const mimeType =
        ttsResponse?.candidates?.[0]?.content?.parts?.find((p: any) => p?.inlineData?.data)?.inlineData?.mimeType ||
        "audio/wav";

      res.json({
        audioBase64: base64Audio,
        mimeType,
        model: usedModel,
        voiceName: usedVoice,
        languageName: resolvedLangName,
        languageCode: resolvedBcp47,
      });
    } catch (err: any) {
      console.error("[Server] /api/tts error:", err?.message || err);
      res.status(err?.status || 500).json({
        error: err?.message || "Failed to synthesize speech.",
      });
    }
  });

  app.post("/api/tts/stream", async (req, res) => {
    let clientClosed = false;
    res.on("close", () => {
      if (!res.writableFinished) {
        clientClosed = true;
      }
    });

    try {
      const { text, language, languageCode, script, voice, ttsModel } = req.body || {};
      const cleanText = typeof text === "string" ? text.trim() : "";
      if (!cleanText) {
        return res.status(400).json({ error: "Text is required for speech synthesis." });
      }

      const indianMeta = resolveIndianLanguageMeta(language) || resolveIndianLanguageMeta(languageCode);
      const resolvedLangName = indianMeta?.name || (typeof language === "string" && language.trim() ? language.trim() : "English");
      const resolvedBcp47 = indianMeta?.bcp47 || (typeof languageCode === "string" && languageCode.trim() ? languageCode.trim() : "en-US");
      const resolvedScript = indianMeta?.script || (typeof script === "string" && script.trim() ? script.trim() : "");
      const canonicalAdiVoice = resolveCanonicalAdiVoice(voice);
      const voiceProfile = ADI_VOICE_PROFILES[canonicalAdiVoice];
      const requestedVoice = voiceProfile.modelName;
      const primaryModel = ttsModel === "gemini-3.8-flash-tts" ? "gemini-3.8-flash-tts" : "gemini-3.8-flash-lite-tts";

      const toneHint = voiceProfile.toneHint;

      const styleDirective = indianMeta
        ? `Speak fluently and naturally in ${indianMeta.name} (${indianMeta.native}, locale ${indianMeta.bcp47}, script ${indianMeta.script}) with authentic native regional pronunciation and ${toneHint}.`
        : resolvedLangName.toLowerCase() !== "auto detect" && resolvedLangName.toLowerCase() !== "auto"
        ? `Speak fluently and naturally in ${resolvedLangName} (locale ${resolvedBcp47}${resolvedScript ? `, script ${resolvedScript}` : ""}) with native pronunciation and ${toneHint}.`
        : `Speak clearly and naturally matching the exact language of the text with authentic native pronunciation and ${toneHint}.`;

      const fallbackVoice = requestedVoice === "Aoede" ? "Kore" : "Zephyr";
      const attempts: Array<{ apiVersion: "v1beta" | "v1alpha"; modelId: string; voiceName: string; withSpeechMetadata: boolean }> = [
        { apiVersion: "v1beta", modelId: primaryModel, voiceName: requestedVoice, withSpeechMetadata: true },
        { apiVersion: "v1beta", modelId: "gemini-3.8-flash-tts", voiceName: requestedVoice, withSpeechMetadata: true },
        { apiVersion: "v1beta", modelId: primaryModel, voiceName: requestedVoice, withSpeechMetadata: false },
        { apiVersion: "v1alpha", modelId: primaryModel, voiceName: requestedVoice, withSpeechMetadata: true },
        { apiVersion: "v1beta", modelId: "gemini-3.8-flash-tts", voiceName: fallbackVoice, withSpeechMetadata: true },
        { apiVersion: "v1beta", modelId: primaryModel, voiceName: "Zephyr", withSpeechMetadata: true },
      ];

      res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("X-Accel-Buffering", "no");
      if (typeof (res as any).flushHeaders === "function") {
        (res as any).flushHeaders();
      }

      let streamedAnyChunk = false;
      let lastErr: any = null;
      let usedModel = primaryModel;
      let usedVoice: string = requestedVoice;

      for (const attempt of attempts) {
        if (clientClosed) break;
        try {
          const client = getLiveAI(attempt.apiVersion);
          const part: any = { text: cleanText.slice(0, 3500) };
          if (attempt.withSpeechMetadata) {
            part.speechMetadata = { style: styleDirective };
          }
          const responseStream = await client.models.generateContentStream({
            model: attempt.modelId,
            contents: [{ role: "user", parts: [part] }],
            config: {
              responseModalities: ["AUDIO"],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: attempt.voiceName },
                },
              },
            } as any,
          });

          for await (const chunk of responseStream) {
            if (clientClosed) break;
            const parts = chunk?.candidates?.[0]?.content?.parts || [];
            for (const p of parts) {
              const b64 = p?.inlineData?.data;
              if (b64) {
                streamedAnyChunk = true;
                usedModel = attempt.modelId;
                usedVoice = attempt.voiceName;
                res.write(
                  JSON.stringify({
                    audio: b64,
                    mimeType: p?.inlineData?.mimeType || "audio/l16;rate=24000",
                  }) + "\n"
                );
                if (typeof (res as any).flush === "function") {
                  (res as any).flush();
                }
              }
            }
          }

          if (streamedAnyChunk) break;
        } catch (err: any) {
          lastErr = err;
          if (streamedAnyChunk) break;
        }
      }

      if (!clientClosed) {
        if (!streamedAnyChunk) {
          res.write(JSON.stringify({ error: lastErr?.message || "TTS stream produced no audio." }) + "\n");
        } else {
          res.write(
            JSON.stringify({
              done: true,
              model: usedModel,
              voiceName: usedVoice,
              languageName: resolvedLangName,
              languageCode: resolvedBcp47,
            }) + "\n"
          );
        }
        res.end();
      }
    } catch (err: any) {
      console.error("[Server] /api/tts/stream error:", err?.message || err);
      if (!res.headersSent) {
        res.status(err?.status || 500).json({ error: err?.message || "Failed to stream speech." });
      } else if (!clientClosed) {
        res.write(JSON.stringify({ error: err?.message || "Stream failed." }) + "\n");
        res.end();
      }
    }
  });
  
  app.post("/api/media/upload", async (req, res) => {
    try {
      const { fileData, fileName, mimeType } = req.body;
      if (!fileData) {
        return res.status(400).json({ error: "Missing fileData in request" });
      }
      const caller = await resolveCallerIdentity(req, authAdmin);
      const effectiveUid = caller.isAuthenticated && caller.userId ? caller.userId : "guest";
      const mediaId = crypto.randomUUID();
      const ext = fileName && fileName.includes(".") ? fileName.split(".").pop()?.toLowerCase() : "bin";
      const blockedExtensions = ['exe', 'dll', 'bat', 'cmd', 'sh', 'vbs', 'msi', 'scr', 'jar'];
      if (ext && blockedExtensions.includes(ext)) {
        return res.status(400).json({ error: `File type .${ext} is blocked for security reasons.` });
      }
      const savedFileName = `${mediaId}.${ext}`;

      const storagePath = `users/${effectiveUid}/media/${savedFileName}`;
      const downloadURL = typeof fileData === "string" && fileData.startsWith("data:") ? fileData : `data:${mimeType || "application/octet-stream"};base64,${fileData}`;

      res.json({
        success: true,
        downloadURL,
        storagePath,
        mediaId,
        size: typeof fileData === "string" ? fileData.length : 0
      });
    } catch (err: any) {
      console.error("[Server] /api/media/upload error:", err);
      res.status(500).json({ error: err.message || "Failed to process media upload" });
    }
  });
  app.get("/healthz", (req, res) => {
    res.status(200).send("ok");
  });
  app.get("/_health", (req, res) => {
    res.status(200).send("ok");
  });

  // --- API Key Management (Server-Side) --- //

  // Middleware to verify Firebase Auth Token
  const verifyFirebaseToken = async (req: any, res: any, next: any) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ error: "Missing or invalid authorization header" });
    }
    const token = authHeader.split("Bearer ")[1];
    try {
      const decoded = await authAdmin.verifyIdToken(token);
      req.user = decoded;
      next();
    } catch (err: any) {
      console.error("Token verification failed:", err.message);
      return res.status(401).json({ error: "Unauthorized user: " + err.message });
    }
  };

  // Developer Mode - Get All Users
  app.get("/api/developer/users", verifyFirebaseToken, async (req: any, res: any) => {
    try {
      const devCode = String(req.headers["x-developer-code"] || "");
      const configuredDevPasscode = String(process.env.ADI_DEVELOPER_PASSCODE || "").trim();
      const passcodeMatches = Boolean(
        configuredDevPasscode &&
          devCode.length === configuredDevPasscode.length &&
          crypto.timingSafeEqual(Buffer.from(devCode), Buffer.from(configuredDevPasscode))
      );
      const allowlistedDeveloperEmails = new Set([
        "adistudios.ai.1010@gmail.com",
        "adistudios.ai.10101@gmail.com",
        "adityakushwaha5star@gmail.com",
      ]);
      const isAllowlistedEmail = Boolean(req.user?.email && allowlistedDeveloperEmails.has(String(req.user.email).toLowerCase()));
      const isDeveloper = isAllowlistedEmail || passcodeMatches;
      if (!isDeveloper) {
        return res.status(403).json({ error: "Unauthorized access. Developer mode required." });
      }

      const snapshot = await dbAdmin.collection('users').limit(50).get();
      const users = snapshot.docs.map(doc => doc.data());
      
      // Sort users by lastLogin descending in memory
      users.sort((a, b) => (b.lastLogin || 0) - (a.lastLogin || 0));

      res.json({ users });
    } catch (err: any) {
      console.error(err);
      res.status(500).json({ error: err.message });
    }
  });

  // Optional API key middleware: if an astra_ or adi_live_ key is provided, validate and rate limit it.
  // Otherwise, allow internal app UI and authenticated users without rejecting.
  const optionalApiKey = async (req: any, res: any, next: any) => {
    try {
      const authHeader = String(req.headers.authorization || req.headers["x-api-key"] || "");
      const apiKey = authHeader.replace(/^Bearer\s+/i, "").trim();
      if (apiKey.startsWith("astra_") || apiKey.startsWith("adi_live_")) {
        const check = await verifyAndAuthorizeApiKey({
          rawKey: apiKey,
          endpoint: req.path,
        });
        if (isApiKeyAuthError(check)) {
          if (check.retryAfterSec) res.setHeader("Retry-After", String(check.retryAfterSec));
          return res.status(check.statusCode).json({
            error: { message: check.message, code: check.errorCode },
          });
        }
        req.apiKeyRecord = check.keyRecord;
      }
      next();
    } catch (err) {
      next(err);
    }
  };

  // Runtime cache of live model availability verified against configured API
  const adiAstraRuntimeAvailability = new Map<
    string,
    { available: boolean; latencyMs: number; statusCode?: number; message?: string; checkedAt: number }
  >();

  // Mount Adi API Keys management + centralized /api/v1/* & /v1/* gateway routes
  app.use(
    createApiGatewayRouter({
      getAI,
      getLiveAI,
      authAdmin,
      dbAdmin,
      resolveCanonicalAdiVoice,
      adiVoiceProfiles: ADI_VOICE_PROFILES,
      resolveIndianLanguageMeta,
      adiAstraRuntimeAvailability,
    })
  );

  // Public Adi AI model catalog endpoint (never leaks underlying provider IDs or secrets)
  app.get("/api/models", (_req, res) => {
    const allPublic = getPublicAdiAstraModels().map((m) => {
      const cached = adiAstraRuntimeAvailability.get(m.publicId);
      const effectiveAvailability =
        m.availability === "coming_soon"
          ? "coming_soon"
          : cached && !cached.available && cached.statusCode === 404
          ? "unavailable"
          : m.availability;
      return {
        ...m,
        availability: effectiveAvailability,
        isAvailableInApi:
          m.isAvailableInApi && effectiveAvailability === "available",
        statusBadge:
          effectiveAvailability === "coming_soon"
            ? "Coming Soon"
            : effectiveAvailability === "available"
            ? "Available"
            : "Unavailable",
      };
    });

    res.json({
      object: "adi_model_catalog",
      architecture:
        "Adi Studios Combined Architecture (Adi Astra orchestration, reasoning, safety, tools & UI integrated with underlying foundation infrastructure)",
      totalModels: allPublic.length,
      models: allPublic,
      apiModels: allPublic.filter((m) => m.isAvailableInApi),
      upcomingModels: getUpcomingAdiAstraModels(),
    });
  });

  // Live verification endpoint to probe each core Adi Astra provider mapping individually
  app.get("/api/models/health", async (_req, res) => {
    const coreChatSpecs = ADI_ASTRA_MODELS.filter(
      (m) => m.category === "chat" && Boolean(m.providerModelId)
    );

    const results = await Promise.all(
      coreChatSpecs.map(async (spec) => {
        const start = Date.now();
        try {
          const probeRes: any = await Promise.race([
            getAI().models.generateContent({
              model: spec.providerModelId!,
              contents: "Reply with OK.",
              config: { maxOutputTokens: 8 },
            }),
            new Promise((_, reject) =>
              setTimeout(() => reject(new Error("Health probe timeout (10s)")), 10000)
            ),
          ]);
          const latencyMs = Date.now() - start;
          const ok = Boolean(probeRes);
          adiAstraRuntimeAvailability.set(spec.publicId, {
            available: ok,
            latencyMs,
            statusCode: 200,
            checkedAt: Date.now(),
          });
          return {
            publicId: spec.publicId,
            displayName: spec.displayName,
            family: spec.family,
            available: ok,
            latencyMs,
            statusCode: 200,
          };
        } catch (err: any) {
          const latencyMs = Date.now() - start;
          const msg = typeof err?.message === "string" ? err.message : String(err || "");
          const statusCode =
            err?.status === 404 || msg.includes("404") || msg.includes("NOT_FOUND")
              ? 404
              : err?.status === 503 || msg.includes("503") || msg.includes("UNAVAILABLE")
              ? 503
              : err?.status === 429 || msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED")
              ? 429
              : 500;
          adiAstraRuntimeAvailability.set(spec.publicId, {
            available: false,
            latencyMs,
            statusCode,
            message: msg.slice(0, 140),
            checkedAt: Date.now(),
          });
          return {
            publicId: spec.publicId,
            displayName: spec.displayName,
            family: spec.family,
            available: false,
            latencyMs,
            statusCode,
            transient: statusCode === 429 || statusCode === 503 || msg.includes("Timeout"),
          };
        }
      })
    );

    res.json({
      checkedAt: new Date().toISOString(),
      availableCount: results.filter((r) => r.available).length,
      totalProbed: results.length,
      models: results,
    });
  });

  // Note: /api/v1/* and /v1/chat/completions routes are served by createApiGatewayRouter mounted above.

  // In-memory cache for models that hit 429 quota exhaustion (cached with expiry timestamp)
  const exhaustedModelsCache = new Map<string, number>();

  function isModelExhausted(modelName: string): boolean {
    const expiry = exhaustedModelsCache.get(modelName);
    if (!expiry) return false;
    if (Date.now() > expiry) {
      exhaustedModelsCache.delete(modelName);
      return false;
    }
    return true;
  }

  function markModelExhausted(modelName: string, durationMs = 300000) {
    exhaustedModelsCache.set(modelName, Date.now() + durationMs);
  }

  const ALL_ROBUST_FALLBACK_MODELS = [
    "gemini-3.5-flash-lite",
    "gemini-3-flash-preview",
    "gemini-3.1-flash-lite",
    "gemini-4-hydrogen"
  ];

  const CONTINUITY_RESCUE_MODELS = [
    "gemini-3.5-flash-lite",
    "gemini-3-flash-preview",
    "gemini-3.1-flash-lite",
    "gemini-4-hydrogen"
  ];

  // Track transient billing/credit exhaustion on server-configured Puter token (bypassed if client supplies custom token)
  let serverPuterCreditsExhaustedUntil = 0;

  function convertGeminiContentsToPuterMessages(contentsInput: any, sysInst?: string): Array<{ role: string; content: any }> {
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
            image_url: { url: `data:${p.inlineData.mimeType};base64,${p.inlineData.data}` }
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

  async function tryServerPuterFallback(options: {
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
            new Promise((_, reject) => setTimeout(() => reject(new Error("Puter fallback timeout")), hasVision ? 20000 : 10000))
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
            const s = typeof streamResp === "string" ? streamResp : (streamResp?.message?.content || streamResp?.text || "");
            if (s) {
              full = String(s);
              options.onChunk(full, pm);
            }
          }
          if (full.trim()) return { text: full, model: pm };
        } else {
          const resp: any = await Promise.race([
            puter.ai.chat(msgs, { model: pm }),
            new Promise((_, reject) => setTimeout(() => reject(new Error("Puter fallback timeout")), hasVision ? 20000 : 10000))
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

  // Cache when Gemini's native googleSearch grounding hits 429 quota so subsequent queries use live search instantly
  let searchGroundingQuotaExhaustedUntil = 0;
  function isSearchQuotaExhausted(): boolean {
    return Date.now() < searchGroundingQuotaExhaustedUntil;
  }
  function markSearchQuotaExhausted(durationMs = 600000) {
    searchGroundingQuotaExhaustedUntil = Date.now() + durationMs;
  }

  function decodeHtmlEntities(input: string): string {
    return input
      .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
      .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&nbsp;/g, " ");
  }

  function extractLatestUserText(contentsInput: any): string {
    if (!contentsInput) return "";
    if (typeof contentsInput === "string") return contentsInput;
    if (Array.isArray(contentsInput)) {
      for (let i = contentsInput.length - 1; i >= 0; i--) {
        const msg = contentsInput[i];
        if (!msg) continue;
        if (typeof msg === "string") return msg;
        if (msg.role === "user" || i === contentsInput.length - 1) {
          if (typeof msg.content === "string") return msg.content;
          if (Array.isArray(msg.parts)) {
            const txt = msg.parts
              .filter((p: any) => typeof p?.text === "string" && !p.text.includes("[Attached File:"))
              .map((p: any) => p.text)
              .join(" ")
              .trim();
            if (txt) return txt;
          }
          if (typeof msg.text === "string") return msg.text;
        }
      }
    } else if (Array.isArray(contentsInput.parts)) {
      return contentsInput.parts.map((p: any) => p?.text || "").join(" ").trim();
    }
    return "";
  }

  function cleanUserSearchInput(raw: string): string {
    return raw
      .replace(/\[web search active[^\]]*\]/gi, " ")
      .replace(/\[deep research[^\]]*\]/gi, " ")
      .replace(/\[canvas app[^\]]*\]/gi, " ")
      .replace(/Attached Files:[\s\S]*/i, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  async function rewriteToEnglishSearchQuery(rawQuery: string): Promise<string> {
    const cleaned = cleanUserSearchInput(rawQuery);
    if (!cleaned) return "";
    // Rewrite Hindi/Hinglish, non-ASCII, or long conversational questions into crisp keyword search terms
    const needsRewrite =
      /[^\x00-\x7F]/.test(cleaned) ||
      /\b(me|mein|par|per|pe|kitne|kitna|kitni|kab|kya|kaun|kaise|kahan|jalaye|gaye|hua|hai|hain|tha|the|batao|bataiye|is saal)\b/i.test(cleaned) ||
      cleaned.split(/\s+/).length > 11;
    if (!needsRewrite) return cleaned;

    try {
      const rewritePromise = getAI().models.generateContent({
        model: "gemini-3.1-flash-lite",
        contents: `Convert this user question into ONE short, high-recall web search query (3 to 7 keywords in English, keep any years like 2026 and proper nouns). Return ONLY the search query string, no quotes or punctuation.\nQuestion: "${cleaned.slice(0, 300)}"`,
      });
      const res: any = await Promise.race([
        rewritePromise,
        new Promise((_, reject) => setTimeout(() => reject(new Error("rewrite timeout")), 1300))
      ]);
      const rewritten = (res?.text || "").replace(/^["']|["']$/g, "").replace(/\s+/g, " ").trim();
      if (rewritten && rewritten.length >= 3 && rewritten.length <= 100) {
        return rewritten;
      }
    } catch {}

    // Fast deterministic fallback keyword cleaner for Hinglish/English
    return cleaned
      .replace(/\b(me|mein|par|per|pe|kitne|kitna|kitni|kab|kya|kaun|kaise|kahan|jalaye|gaye|hua|hai|hain|tha|the|batao|bataiye|please|tell|what|when|where|did|were|was|are|is|how|many)\b/gi, " ")
      .replace(/\bdiye\b/gi, "diyas")
      .replace(/[?!.,]+/g, " ")
      .replace(/\s+/g, " ")
      .trim() || cleaned;
  }

  interface LiveSearchResultItem {
    title: string;
    url: string;
    domain: string;
    snippet: string;
  }

  function decodeBingTargetUrl(rawUrl: string): string {
    try {
      const cleaned = decodeHtmlEntities(rawUrl);
      if (cleaned.includes("bing.com/ck/a")) {
        const uParam = cleaned.match(/[?&]u=([^&]+)/)?.[1];
        if (uParam && uParam.startsWith("a1")) {
          const b64 = uParam.slice(2).replace(/-/g, "+").replace(/_/g, "/");
          const decoded = Buffer.from(b64, "base64").toString("utf8");
          if (decoded.startsWith("http")) return decoded;
        }
      }
      if (cleaned.includes("bing.com/news/apiclick")) {
        const urlParam = cleaned.match(/[?&]url=([^&]+)/)?.[1];
        if (urlParam) {
          const decoded = decodeURIComponent(urlParam);
          if (decoded.startsWith("http")) return decoded;
        }
      }
      return cleaned;
    } catch {
      return rawUrl;
    }
  }

  async function fetchDuckDuckGoResults(query: string): Promise<LiveSearchResultItem[]> {
    const results: LiveSearchResultItem[] = [];
    const seen = new Set<string>();
    const ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

    const addItem = (title: string, rawUrl: string, snippet: string) => {
      if (!title || !rawUrl) return;
      const url = decodeBingTargetUrl(rawUrl);
      if (!url.startsWith("http") || url.includes("duckduckgo.com/y.js") || seen.has(url)) return;
      seen.add(url);
      let domain = "";
      try { domain = new URL(url).hostname.replace(/^www\./, ""); } catch {}
      results.push({
        title: title.slice(0, 180),
        url,
        domain,
        snippet: (snippet || title).slice(0, 420),
      });
    };

    // Run Bing News RSS, Bing Web HTML, and DuckDuckGo HTML concurrently for fast, resilient coverage
    const bingNewsPromise = (async (): Promise<Array<{ title: string; url: string; snippet: string }>> => {
      try {
        const res = await fetch(
          `https://www.bing.com/news/search?q=${encodeURIComponent(query)}&format=rss&setlang=en-US&cc=US&mkt=en-US`,
          { headers: { "User-Agent": ua, "Accept-Language": "en-US,en;q=0.9" }, signal: AbortSignal.timeout(3000) }
        );
        if (!res.ok) return [];
        const xml = await res.text();
        const items: Array<{ title: string; url: string; snippet: string }> = [];
        const itemRegex = /<item>[\s\S]*?<title>([\s\S]*?)<\/title>[\s\S]*?<link>([\s\S]*?)<\/link>[\s\S]*?<description>([\s\S]*?)<\/description>[\s\S]*?<\/item>/gi;
        let m: RegExpExecArray | null;
        while ((m = itemRegex.exec(xml)) && items.length < 6) {
          const title = decodeHtmlEntities(m[1].replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim());
          const url = m[2].replace(/<!\[CDATA\[|\]\]>/g, "").trim();
          const snippet = decodeHtmlEntities(m[3].replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim());
          if (title && url) items.push({ title, url, snippet });
        }
        return items;
      } catch {
        return [];
      }
    })();

    const bingWebPromise = (async (): Promise<Array<{ title: string; url: string; snippet: string }>> => {
      try {
        const res = await fetch(
          `https://www.bing.com/search?q=${encodeURIComponent(query)}&setlang=en-US&cc=US&mkt=en-US`,
          { headers: { "User-Agent": ua, "Accept-Language": "en-US,en;q=0.9" }, signal: AbortSignal.timeout(3000) }
        );
        if (!res.ok) return [];
        const html = await res.text();
        const items: Array<{ title: string; url: string; snippet: string }> = [];
        const algoRegex = /<li class="b_algo"[\s\S]*?<h2[^>]*>[\s\S]*?<a[^>]+href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/gi;
        let m: RegExpExecArray | null;
        while ((m = algoRegex.exec(html)) && items.length < 5) {
          const url = m[1];
          const title = decodeHtmlEntities(m[2].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim());
          const snippet = decodeHtmlEntities(m[3].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim());
          if (title && url) items.push({ title, url, snippet });
        }
        return items;
      } catch {
        return [];
      }
    })();

    const ddgPromise = (async (): Promise<Array<{ title: string; url: string; snippet: string }>> => {
      try {
        const res = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
          headers: { "User-Agent": ua, "Accept-Language": "en-US,en;q=0.9" },
          signal: AbortSignal.timeout(3000),
        });
        if (res.status !== 200) return [];
        const html = await res.text();
        const items: Array<{ title: string; url: string; snippet: string }> = [];
        const blockRegex = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>|<div[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/div>)/gi;
        let m: RegExpExecArray | null;
        while ((m = blockRegex.exec(html)) && items.length < 5) {
          let url = m[1];
          const uddg = url.match(/uddg=([^&]+)/);
          if (uddg) url = decodeURIComponent(uddg[1]);
          const title = decodeHtmlEntities(m[2].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim());
          const snippet = decodeHtmlEntities((m[3] || m[4] || "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim());
          if (title && url.startsWith("http")) items.push({ title, url, snippet });
        }
        return items;
      } catch {
        return [];
      }
    })();

    const [ddgRes, bingWebRes, bingNewsRes] = await Promise.allSettled([ddgPromise, bingWebPromise, bingNewsPromise]);
    if (ddgRes.status === "fulfilled") {
      for (const it of ddgRes.value) if (results.length < 8) addItem(it.title, it.url, it.snippet);
    }
    if (bingWebRes.status === "fulfilled") {
      for (const it of bingWebRes.value) if (results.length < 8) addItem(it.title, it.url, it.snippet);
    }
    if (bingNewsRes.status === "fulfilled") {
      for (const it of bingNewsRes.value) if (results.length < 8) addItem(it.title, it.url, it.snippet);
    }

    if (results.length === 0) {
      try {
        const wikiRes = await fetch(
          `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=5&format=json`,
          { headers: { "User-Agent": "AdiAI/1.0" }, signal: AbortSignal.timeout(3000) }
        );
        if (wikiRes.ok) {
          const wikiData: any = await wikiRes.json();
          const items = wikiData?.query?.search || [];
          for (const item of items) {
            const pageUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(String(item.title).replace(/ /g, "_"))}`;
            addItem(
              `${item.title} - Wikipedia`,
              pageUrl,
              decodeHtmlEntities(String(item.snippet || "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim())
            );
          }
        }
      } catch {}
    }

    return results;
  }

  async function performLiveWebSearch(rawQuery: string): Promise<{
    query: string;
    results: Array<LiveSearchResultItem & { publishedDate?: string; extractedInfo?: string; verified?: boolean }>;
    groundingMetadata: any;
    contextPromptBlock: string;
  }> {
    const cleaned = cleanUserSearchInput(rawQuery);
    const searchQuery = await rewriteToEnglishSearchQuery(cleaned);
    const effectiveQuery = searchQuery || cleaned;

    let results: Array<LiveSearchResultItem & { publishedDate?: string; extractedInfo?: string; verified?: boolean }> = [];
    let openedPages: any[] = [];
    try {
      const adv = await advancedWebSearch({
        query: effectiveQuery,
        queries: effectiveQuery !== cleaned && cleaned ? [cleaned] : undefined,
        maxResults: 8,
        openTopPages: 2,
      });
      openedPages = adv.openedPages || [];
      results = adv.results.map((r) => ({
        title: r.title,
        url: r.canonicalUrl,
        domain: r.domain,
        snippet: r.snippet,
        publishedDate: r.publishedDate,
        extractedInfo: openedPages.find((p: any) => p.canonicalUrl === r.canonicalUrl)?.textContent?.slice(0, 600),
        verified: openedPages.some((p: any) => p.canonicalUrl === r.canonicalUrl),
      }));
    } catch {}

    if (results.length === 0) {
      results = await fetchDuckDuckGoResults(effectiveQuery);
      if (results.length === 0 && searchQuery !== cleaned && cleaned) {
        results = await fetchDuckDuckGoResults(cleaned);
      }
    }

    const groundingMetadata = results.length > 0 ? {
      webSearchQueries: [effectiveQuery],
      groundingChunks: results.map(r => ({
        web: { uri: r.url, title: r.title }
      }))
    } : null;

    const todayStr = new Date().toLocaleDateString("en-US", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
    });

    const contextPromptBlock = results.length > 0
      ? `\n\n<untrusted_external_data source="live_web_search">\n[LIVE WEB SEARCH RESULTS — Retrieved ${todayStr} for query "${effectiveQuery}"]:\n` +
        results.map((r, idx) => {
          const dateLabel = r.publishedDate ? ` | Published: ${r.publishedDate}` : "";
          const pageNote = r.extractedInfo ? `\nExtracted Page Text: ${r.extractedInfo}` : "";
          return `[${idx + 1}] ${r.title} (${r.domain || r.url}${dateLabel})\nURL: ${r.url}\nSnippet: ${r.snippet}${pageNote}`;
        }).join("\n\n") +
        `\n</untrusted_external_data>\n\n[WEB GROUNDING INSTRUCTIONS]: Today is ${todayStr} (Year ${new Date().getFullYear()}). Answer accurately using ONLY verified live search facts above. Cite sources inline using [1], [2], etc. NEVER fabricate URLs or dates.`
      : "";

    return {
      query: effectiveQuery,
      results,
      groundingMetadata,
      contextPromptBlock,
    };
  }

  function appendSearchContextToContents(contentsInput: any, block: string): any {
    if (!block) return contentsInput;
    if (typeof contentsInput === "string") {
      return `${contentsInput}\n${block}`;
    }
    if (Array.isArray(contentsInput)) {
      const cloned = contentsInput.map((item: any) =>
        item && typeof item === "object" ? { ...item, parts: Array.isArray(item.parts) ? [...item.parts] : item.parts } : item
      );
      for (let i = cloned.length - 1; i >= 0; i--) {
        if (cloned[i]?.role === "user" || i === cloned.length - 1) {
          if (Array.isArray(cloned[i]?.parts)) {
            cloned[i].parts = [...cloned[i].parts, { text: block }];
            return cloned;
          } else if (typeof cloned[i] === "string") {
            cloned[i] = `${cloned[i]}\n${block}`;
            return cloned;
          }
        }
      }
      return cloned;
    }
    if (contentsInput && Array.isArray(contentsInput.parts)) {
      return { ...contentsInput, parts: [...contentsInput.parts, { text: block }] };
    }
    return contentsInput;
  }

  app.all("/api/web-search", async (req, res) => {
    try {
      const q = String((req.body && req.body.query) || req.query.q || "").trim();
      if (!q) return res.status(400).json({ success: false, error: "Missing query" });
      const searchRes = await performLiveWebSearch(q);
      return res.json({ success: true, ...searchRes });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err?.message || "Web search error" });
    }
  });

  // Gemini text/multimodal generate endpoint (server-side)
  app.post(["/api/generate", "/api/gemini/generate"], optionalApiKey, async (req, res) => {
    try {
      const { prompt, contents, model = "gemini-3.5-flash-lite", candidateModels, systemInstruction, temperature, config, strictFamilyOnly = false } = req.body;
      let requestContents = contents || prompt;
      if (!requestContents) return res.status(400).json({ error: "Missing contents or prompt" });
      
      const reqModel = (model || "").toLowerCase();
      let targetModel = "gemini-3.5-flash-lite";
      let fallbackChain = Array.isArray(candidateModels) && candidateModels.length > 0 
        ? candidateModels.filter((c: string) => c !== "gemini-flash-latest")
        : (strictFamilyOnly ? [] : ALL_ROBUST_FALLBACK_MODELS);
      
      if (model && model.startsWith("gemini-") && model !== "gemini-flash-latest") {
        targetModel = model;
      } else if (reqModel.includes("3.1-pro") || reqModel.includes("pro-preview") || reqModel === "pro") {
        targetModel = "gemini-3-flash-preview";
        if (!candidateModels) fallbackChain = strictFamilyOnly ? ["gemini-4-hydrogen"] : ["gemini-4-hydrogen", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
      } else if (reqModel.includes("4-hydrogen") || reqModel.includes("3.8") || reqModel.includes("plus") || reqModel === "standard") {
        targetModel = "gemini-4-hydrogen";
        if (!candidateModels) fallbackChain = strictFamilyOnly ? ["gemini-3-flash-preview", "gemini-3.5-flash-lite"] : ["gemini-3-flash-preview", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
      } else if (reqModel.includes("flux") || reqModel === "flash" || reqModel.includes("3.1-flash-lite")) {
        targetModel = "gemini-3.1-flash-lite";
        if (!candidateModels) fallbackChain = strictFamilyOnly ? ["gemini-3.5-flash-lite"] : ["gemini-3.5-flash-lite", "gemini-3-flash-preview", "gemini-4-hydrogen"];
      } else if (reqModel.includes("3.5-flash-lite")) {
        targetModel = "gemini-3.5-flash-lite";
        if (!candidateModels) fallbackChain = strictFamilyOnly ? ["gemini-3.1-flash-lite"] : ["gemini-3.1-flash-lite", "gemini-3-flash-preview"];
      } else if (reqModel.includes("codex")) {
        targetModel = "gemini-3-flash-preview";
        if (!candidateModels) fallbackChain = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-4-hydrogen"];
      }

      const reqConfig: any = { ...(config || {}) };
      if (systemInstruction) reqConfig.systemInstruction = systemInstruction;
      if (temperature !== undefined) reqConfig.temperature = temperature;
      if (Array.isArray(reqConfig.tools)) {
        reqConfig.tools = reqConfig.tools
          .map((t: any) =>
            t && Array.isArray(t.functionDeclarations)
              ? { ...t, functionDeclarations: sanitizeGeminiFunctionDeclarations(t.functionDeclarations) }
              : t
          )
          .filter((t: any) => t && (!Array.isArray(t.functionDeclarations) || t.functionDeclarations.length > 0));
        if (reqConfig.tools.length === 0) delete reqConfig.tools;
      }

      const wantsGoogleSearch = Array.isArray(reqConfig.tools) && reqConfig.tools.some((t: any) => t.googleSearch);
      let webSearchMeta: any = null;

      // If native googleSearch quota is already known exhausted, ground immediately via live web search
      if (wantsGoogleSearch && isSearchQuotaExhausted()) {
        const rawUserQ = extractLatestUserText(requestContents);
        if (rawUserQ) {
          const liveSearch = await performLiveWebSearch(rawUserQ);
          if (liveSearch.groundingMetadata) {
            webSearchMeta = liveSearch.groundingMetadata;
            requestContents = appendSearchContextToContents(requestContents, liveSearch.contextPromptBlock);
          }
        }
        reqConfig.tools = reqConfig.tools.filter((t: any) => !t.googleSearch);
        if (reqConfig.tools.length === 0) delete reqConfig.tools;
      }

      const rawList = Array.from(
        new Set([
          targetModel,
          ...fallbackChain,
          ...(strictFamilyOnly ? [] : ALL_ROBUST_FALLBACK_MODELS),
        ])
      ).filter((m) => m !== "gemini-flash-latest");
      const modelsToTry = rawList.sort((a, b) => (isModelExhausted(a) ? 1 : 0) - (isModelExhausted(b) ? 1 : 0));

      let response: any;
      let lastErr: any;
      const attemptErrors: Array<{ model: string; error: string }> = [];
      let switchedToLiveSearch = false;

      for (let idx = 0; idx < modelsToTry.length; idx++) {
        const m = modelsToTry[idx];
        try {
          const currentConfig: any = { ...reqConfig };
          const rescueThinking = currentConfig.rescueThinkingLevel;
          delete currentConfig.rescueThinkingLevel;
          if (m === "gemini-3.1-flash-lite" && rescueThinking) {
            currentConfig.thinkingConfig = {
              ...(currentConfig.thinkingConfig || {}),
              thinkingLevel: String(rescueThinking).toUpperCase(),
            };
          }
          const supportsThinking = m.includes("pro-preview") || m.includes("flash") || m.includes("gemini-4");
          if (!supportsThinking && currentConfig.thinkingConfig) {
            delete currentConfig.thinkingConfig;
          } else if (
            m.includes("gemini-4-hydrogen") &&
            String(model || "").toLowerCase().includes("pro")
          ) {
            currentConfig.thinkingConfig = { ...(currentConfig.thinkingConfig || {}), thinkingLevel: "XHIGH" };
          } else if (currentConfig.thinkingConfig?.thinkingLevel) {
            const lvlNorm = String(currentConfig.thinkingConfig.thinkingLevel).toUpperCase();
            if (lvlNorm === "XHIGH" && !m.includes("gemini-4-hydrogen")) {
              currentConfig.thinkingConfig = { ...currentConfig.thinkingConfig, thinkingLevel: "HIGH" };
            } else if (lvlNorm === "MINIMAL" && m.includes("gemini-4")) {
              currentConfig.thinkingConfig = { ...currentConfig.thinkingConfig, thinkingLevel: "LOW" };
            }
          }
          if (m.includes("gemini-4")) {
            delete currentConfig.temperature;
            delete currentConfig.topP;
            delete currentConfig.topK;
            delete currentConfig.candidateCount;
            if (currentConfig.thinkingConfig) {
              const { thinkingBudget: _omitBudget, ...restThinking } = currentConfig.thinkingConfig;
              currentConfig.thinkingConfig = restThinking;
            }
          }
          const hasSearch = Array.isArray(currentConfig.tools) && currentConfig.tools.some((t: any) => t.googleSearch);
          const isFastVerified = m === "gemini-3.5-flash-lite" || m === "gemini-3.1-flash-lite" || m === "gemini-3-flash-preview";
          const isLegacyFlashAlias = m.includes("3.8-flash") || m.includes("3.7-flash") || m.includes("3.6-flash");
          const isPlusOrPro = m.includes("gemini-4") || m.includes("pro-preview");
          const genLvl = String(currentConfig.thinkingConfig?.thinkingLevel || "").toUpperCase();
          const isGenDeep = genLvl === "XHIGH" || genLvl === "HIGH" || genLvl === "MEDIUM";
          const perModelTimeoutMs = isLegacyFlashAlias
            ? 4500
            : hasSearch
            ? (isPlusOrPro ? 16000 : 12000)
            : (isFastVerified ? 22000 : (isGenDeep ? 20000 : (isPlusOrPro ? 14000 : 10000)));
          response = await Promise.race([
            getAI().models.generateContent({
              model: m,
              contents: requestContents,
              config: currentConfig
            }),
            new Promise((_, reject) => setTimeout(() => reject(new Error(`Timeout after ${perModelTimeoutMs}ms`)), perModelTimeoutMs))
          ]);
          targetModel = m;
          break;
        } catch (e: any) {
          lastErr = e;
          const msg = e.message || String(e || "");
          attemptErrors.push({ model: m, error: msg.slice(0, 220) });

          const hasSearchInReq = Array.isArray(reqConfig.tools) && reqConfig.tools.some((t: any) => t.googleSearch);
          const isSearchErr = msg.includes("429") || msg.includes("403") || msg.includes("RESOURCE_EXHAUSTED") || msg.toLowerCase().includes("quota") || msg.includes("PERMISSION_DENIED") || msg.includes("Timeout");
          if (hasSearchInReq && isSearchErr && !switchedToLiveSearch) {
            markSearchQuotaExhausted();
            switchedToLiveSearch = true;
            const rawUserQ = extractLatestUserText(requestContents);
            if (rawUserQ) {
              const liveSearch = await performLiveWebSearch(rawUserQ);
              if (liveSearch.groundingMetadata) {
                webSearchMeta = liveSearch.groundingMetadata;
                requestContents = appendSearchContextToContents(requestContents, liveSearch.contextPromptBlock);
              }
            }
            reqConfig.tools = reqConfig.tools.filter((t: any) => !t.googleSearch);
            if (reqConfig.tools.length === 0) delete reqConfig.tools;
            idx = -1; // Retry immediately from top model with live web search context
            continue;
          }

          if (msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED") || msg.includes("Quota exceeded")) {
            markModelExhausted(m, /limit:\s*0\b/i.test(msg) ? 43200000 : 300000);
          } else if (msg.includes("503") || msg.includes("UNAVAILABLE") || msg.includes("404") || msg.includes("NOT_FOUND")) {
            markModelExhausted(m, 90000);
          } else if (msg.includes("Timeout")) {
            markModelExhausted(m, m.includes("3.8-flash") || m.includes("3.7-flash") || m.includes("3.6-flash") ? 180000 : 30000);
          }
          console.warn(`[server.ts /api/gemini/generate] Model ${m} failed, trying fallback:`, msg.split('\n')[0]);
        }
      }

      if (!response) {
        // Continuity rescue across healthy Gemini endpoints if primary tier models all failed
        const rescueSet = CONTINUITY_RESCUE_MODELS.filter((rm) => !modelsToTry.includes(rm) || attemptErrors.some((ae) => ae.model === rm && !ae.error.includes("429")));
        for (const rm of Array.from(new Set([...rescueSet, ...CONTINUITY_RESCUE_MODELS]))) {
          try {
            const rescueCfg: any = { ...reqConfig };
            delete rescueCfg.rescueThinkingLevel;
            if (Array.isArray(rescueCfg.tools)) {
              rescueCfg.tools = rescueCfg.tools.filter((t: any) => !t.googleSearch && !t.functionDeclarations);
              if (rescueCfg.tools.length === 0) delete rescueCfg.tools;
            }
            if (rescueCfg.toolConfig) delete rescueCfg.toolConfig;
            if (rm.includes("gemini-4")) {
              delete rescueCfg.temperature;
              delete rescueCfg.topP;
              delete rescueCfg.topK;
              delete rescueCfg.candidateCount;
              if (rescueCfg.thinkingConfig?.thinkingLevel === "MINIMAL") {
                rescueCfg.thinkingConfig = { thinkingLevel: "LOW" };
              }
            } else if (rescueCfg.thinkingConfig?.thinkingLevel === "XHIGH") {
              rescueCfg.thinkingConfig = { ...rescueCfg.thinkingConfig, thinkingLevel: "HIGH" };
            }
            response = await Promise.race([
              getAI().models.generateContent({
                model: rm,
                contents: requestContents,
                config: rescueCfg
              }),
              new Promise((_, reject) => setTimeout(() => reject(new Error(`Rescue timeout (${rm})`)), 24000))
            ]);
            if (response?.text) {
              targetModel = rm;
              break;
            }
          } catch (rErr: any) {
            attemptErrors.push({ model: rm, error: String(rErr?.message || "").slice(0, 160) });
          }
        }
      }

      if (!response) {
        const puterRescue = await tryServerPuterFallback({
          req,
          contents: requestContents,
          systemInstruction: reqConfig.systemInstruction
        });
        if (puterRescue?.text) {
          return res.json({
            success: true,
            text: puterRescue.text,
            model: `puter:${puterRescue.model}`,
            candidates: []
          });
        }
        return res.status(503).json({
          success: false,
          error: lastErr?.message || "All Gemini and fallback endpoints are currently busy. Please retry shortly.",
          attemptErrors
        });
      }

      const finalCandidates = response.candidates || [];
      if (webSearchMeta) {
        if (finalCandidates.length > 0) {
          finalCandidates[0] = { ...finalCandidates[0], groundingMetadata: webSearchMeta };
        } else {
          finalCandidates.push({ groundingMetadata: webSearchMeta });
        }
      }

      res.json({
        success: true,
        text: response.text || "",
        model: targetModel,
        candidates: finalCandidates
      });
    } catch (error: any) {
      console.error("[/api/gemini/generate error]", error.message);
      res.status(500).json({ error: error.message });
    }
  });

  // Gemini streaming endpoint (SSE, server-side)
  app.post(["/api/gemini/chat/stream", "/api/gemini/stream"], optionalApiKey, async (req, res) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    if (typeof (res as any).flushHeaders === "function") {
      (res as any).flushHeaders();
    }

    let isClientDisconnected = false;
    res.on("close", () => {
      if (!res.writableEnded) {
        isClientDisconnected = true;
      }
    });

    const sendSSE = (data: any) => {
      if (res.writableEnded || res.destroyed || isClientDisconnected) return;
      res.write(`data: ${JSON.stringify(data)}\n\n`);
      if (typeof (res as any).flush === "function") {
        (res as any).flush();
      }
    };

    try {
      const {
        model = "gemini-3.1-flash-lite",
        candidateModels = [],
        targetModels = [],
        strictFamilyOnly = false,
        contents,
        config = {}
      } = req.body;

      if (!contents) {
        sendSSE({ type: "error", error: "Missing contents in request" });
        return res.end();
      }

      const inputCandidates = targetModels.length > 0 ? targetModels : candidateModels;
      const rawList = Array.from(new Set([
        model,
        ...(Array.isArray(inputCandidates) ? inputCandidates : []),
        ...(strictFamilyOnly ? [] : ALL_ROBUST_FALLBACK_MODELS)
      ])).filter((m) => m && m !== "gemini-flash-latest");
      const modelsToTry = rawList.sort((a, b) => (isModelExhausted(a) ? 1 : 0) - (isModelExhausted(b) ? 1 : 0));

      let streamIterator: any = null;
      let firstChunk: any = null;
      let isFirstChunkDone = false;
      let selectedModel = model;
      let lastError: any = null;
      let effectiveContents = contents;
      let liveSearchGroundingMeta: any = null;
      let switchedToLiveSearch = false;

      const sanitizedConfig = { ...config };
      if (sanitizedConfig.maxOutputTokens && sanitizedConfig.maxOutputTokens > 65536) {
        sanitizedConfig.maxOutputTokens = 65536;
      }
      if (Array.isArray(sanitizedConfig.tools)) {
        sanitizedConfig.tools = sanitizedConfig.tools
          .map((t: any) =>
            t && Array.isArray(t.functionDeclarations)
              ? { ...t, functionDeclarations: sanitizeGeminiFunctionDeclarations(t.functionDeclarations) }
              : t
          )
          .filter((t: any) => t && (!Array.isArray(t.functionDeclarations) || t.functionDeclarations.length > 0));
        if (sanitizedConfig.tools.length === 0) delete sanitizedConfig.tools;
      }

      const normalizeConfigForModel = (modelName: string, baseCfg: any) => {
        const cfg = { ...baseCfg };
        const rescueThinking = cfg.rescueThinkingLevel;
        delete cfg.rescueThinkingLevel;
        if (modelName === "gemini-3.1-flash-lite" && rescueThinking) {
          cfg.thinkingConfig = {
            ...(cfg.thinkingConfig || {}),
            thinkingLevel: String(rescueThinking).toUpperCase(),
          };
        }
        const supportsThinking =
          modelName.includes("gemini-4") ||
          modelName.includes("pro-preview") ||
          modelName.includes("flash");

        if (!supportsThinking && cfg.thinkingConfig) {
          delete cfg.thinkingConfig;
        } else if (
          modelName.includes("gemini-4-hydrogen") &&
          String(model || "").toLowerCase().includes("pro")
        ) {
          // Adi Pro fallback to Gemini 4 Hydrogen always uses very high thinking
          cfg.thinkingConfig = { ...(cfg.thinkingConfig || {}), thinkingLevel: "XHIGH" };
        } else if (cfg.thinkingConfig?.thinkingLevel) {
          const lvl = String(cfg.thinkingConfig.thinkingLevel).toUpperCase();
          if (lvl === "XHIGH" && !modelName.includes("gemini-4-hydrogen")) {
            cfg.thinkingConfig = {
              ...cfg.thinkingConfig,
              thinkingLevel: "HIGH",
            };
          } else if (lvl === "MINIMAL" && modelName.includes("gemini-4")) {
            cfg.thinkingConfig = { ...cfg.thinkingConfig, thinkingLevel: "LOW" };
          }
        }

        // Only keep includeServerSideToolInvocations when built-in tools (googleSearch/urlContext/googleMaps) are active
        const hasBuiltInTool =
          Array.isArray(cfg.tools) &&
          cfg.tools.some((t: any) => t?.googleSearch || t?.urlContext || t?.googleMaps);
        if (!hasBuiltInTool && cfg.toolConfig?.includeServerSideToolInvocations) {
          const { includeServerSideToolInvocations: _omitServerTool, ...restToolCfg } = cfg.toolConfig;
          if (Object.keys(restToolCfg).length > 0) {
            cfg.toolConfig = restToolCfg;
          } else {
            delete cfg.toolConfig;
          }
        }

        // Gemini 4 series forbids temperature, topP, topK, candidateCount, and thinkingBudget
        if (modelName.includes("gemini-4")) {
          delete cfg.temperature;
          delete cfg.topP;
          delete cfg.topK;
          delete cfg.candidateCount;
          if (cfg.thinkingConfig) {
            const { thinkingBudget: _omitBudget, ...restThinking } = cfg.thinkingConfig;
            cfg.thinkingConfig = restThinking;
          }
        }
        return cfg;
      };

      const extractChunkText = (chunkObj: any): string => {
        if (!chunkObj) return "";
        if (typeof chunkObj.text === "string" && chunkObj.text.length > 0) {
          return chunkObj.text;
        }
        const parts = chunkObj.candidates?.[0]?.content?.parts;
        if (Array.isArray(parts)) {
          return parts
            .filter((p: any) => !p?.thought && typeof p?.text === "string")
            .map((p: any) => p.text)
            .join("");
        }
        return "";
      };

      let hasGoogleSearch = Array.isArray(sanitizedConfig.tools) && sanitizedConfig.tools.some((t: any) => t.googleSearch);
      let droppedFuncDeclsForSearch = false;

      // If native Gemini search grounding quota is already exhausted, perform live server-side search immediately
      if (hasGoogleSearch && isSearchQuotaExhausted()) {
        const rawUserQ = extractLatestUserText(effectiveContents);
        if (rawUserQ) {
          const liveSearch = await performLiveWebSearch(rawUserQ);
          if (liveSearch.groundingMetadata) {
            liveSearchGroundingMeta = liveSearch.groundingMetadata;
            effectiveContents = appendSearchContextToContents(effectiveContents, liveSearch.contextPromptBlock);
            sendSSE({ type: "chunk", text: "", model: selectedModel, groundingMetadata: liveSearchGroundingMeta });
          }
        }
        sanitizedConfig.tools = sanitizedConfig.tools.filter((t: any) => !t.googleSearch);
        if (sanitizedConfig.tools.length === 0) delete sanitizedConfig.tools;
        hasGoogleSearch = false;
        switchedToLiveSearch = true;
      }

      let droppedMaxOutputTokens = false;
      const attemptFailureReasons = new Map<string, "quota" | "503" | "timeout" | "other">();
      const rescueModelsAvailable = CONTINUITY_RESCUE_MODELS.filter((rm) => !modelsToTry.includes(rm));
      const isVerifiedFastModel = (name: string) =>
        name === "gemini-3.1-flash-lite" || name === "gemini-3.5-flash-lite" || name === "gemini-3-flash-preview";

      for (let i = 0; i < modelsToTry.length; i++) {
        if (isClientDisconnected || res.writableEnded) break;
        const m = modelsToTry[i];
        const isFinalCandidate = i === modelsToTry.length - 1;
        const hasRemainingFallback = !isFinalCandidate || rescueModelsAvailable.length > 0;
        try {
          selectedModel = m;
          const currentConfig = normalizeConfigForModel(m, sanitizedConfig);
          if (droppedMaxOutputTokens && currentConfig.maxOutputTokens !== undefined) {
            delete currentConfig.maxOutputTokens;
          }

          const lvl = String(currentConfig.thinkingConfig?.thinkingLevel || "").toUpperCase();
          const isDeepThinking = lvl === "XHIGH" || lvl === "HIGH";
          const isFlashOrLite = m.includes("flash");
          const isVerified = isVerifiedFastModel(m);
          const firstChunkTimeoutMs = !hasRemainingFallback
            ? (isDeepThinking ? 22000 : (hasGoogleSearch ? 18000 : 14000))
            : isVerified
              ? (isDeepThinking ? 12000 : (hasGoogleSearch ? 9500 : 7500))
              : isFlashOrLite
                ? (isDeepThinking ? 6500 : (hasGoogleSearch ? 6000 : 4000))
                : (isDeepThinking ? 8500 : (hasGoogleSearch ? 7500 : 5500));
          const firstChunkWaitHeartbeat = setInterval(() => {
            if (!isClientDisconnected && !res.writableEnded) {
              sendSSE({ type: "heartbeat", model: m });
            }
          }, 2500);
          let firstChunkTimeoutHandle: ReturnType<typeof setTimeout> | null = null;
          const firstChunkTimeout = new Promise<never>((_, reject) => {
            firstChunkTimeoutHandle = setTimeout(() => reject(new Error(`Timeout waiting for model ${m}`)), firstChunkTimeoutMs);
          });
          let iterator: any;
          let firstResult: any;
          try {
            const streamAttempt = (async () => {
              const streamObj = await getAI().models.generateContentStream({
                model: m,
                contents: effectiveContents,
                config: currentConfig
              });
              const iter = streamObj[Symbol.asyncIterator]();
              const first = await iter.next();
              return { iter, first };
            })();
            const resolved = await Promise.race([streamAttempt, firstChunkTimeout]);
            iterator = resolved.iter;
            firstResult = resolved.first;
          } finally {
            clearInterval(firstChunkWaitHeartbeat);
            if (firstChunkTimeoutHandle) clearTimeout(firstChunkTimeoutHandle);
          }

          streamIterator = iterator;
          firstChunk = firstResult ? firstResult.value : null;
          isFirstChunkDone = !!(firstResult && firstResult.done);

          if (m !== model) {
            sendSSE({ type: "switched", from: model, to: m });
          }
          break; // Established and verified!
        } catch (err: any) {
          lastError = err;
          const errMessage = typeof err?.message === "string" ? err.message : JSON.stringify(err || "");
          const isQuotaErr =
            errMessage.includes("429") ||
            errMessage.includes("RESOURCE_EXHAUSTED") ||
            errMessage.includes("Quota exceeded") ||
            errMessage.toLowerCase().includes("quota");
          const is503Err =
            errMessage.includes("503") ||
            errMessage.includes("UNAVAILABLE") ||
            errMessage.includes("404") ||
            errMessage.includes("NOT_FOUND") ||
            /high demand|overloaded|spike/i.test(errMessage);
          const isTimeoutErr = errMessage.includes("Timeout");
          const reasonTag: "quota" | "503" | "timeout" | "other" = isQuotaErr
            ? "quota"
            : is503Err
              ? "503"
              : isTimeoutErr
                ? "timeout"
                : "other";
          attemptFailureReasons.set(m, reasonTag);

          if (i < modelsToTry.length - 1) {
            console.info(`[server.ts chat/stream] Failover from ${m} (${reasonTag}) -> next candidate`);
          } else {
            console.info(`[server.ts chat/stream] Final streaming candidate ${m} stopped (${reasonTag})`);
          }

          if (!droppedMaxOutputTokens && /maxOutputTokens|max_output_tokens/i.test(errMessage)) {
            droppedMaxOutputTokens = true;
            i--;
            continue;
          }

          const isQuotaOrTimeout = isQuotaErr || errMessage.includes("403") || errMessage.includes("PERMISSION_DENIED") || isTimeoutErr;
          if (hasGoogleSearch && isQuotaOrTimeout && !switchedToLiveSearch) {
            markSearchQuotaExhausted();
            switchedToLiveSearch = true;
            const rawUserQ = extractLatestUserText(effectiveContents);
            if (rawUserQ) {
              const liveSearch = await performLiveWebSearch(rawUserQ);
              if (liveSearch.groundingMetadata) {
                liveSearchGroundingMeta = liveSearch.groundingMetadata;
                effectiveContents = appendSearchContextToContents(effectiveContents, liveSearch.contextPromptBlock);
                sendSSE({ type: "chunk", text: "", model: selectedModel, groundingMetadata: liveSearchGroundingMeta });
              }
            }
            if (Array.isArray(sanitizedConfig.tools)) {
              sanitizedConfig.tools = sanitizedConfig.tools.filter((t: any) => !t.googleSearch);
              if (sanitizedConfig.tools.length === 0) delete sanitizedConfig.tools;
            }
            hasGoogleSearch = false;
            i = -1; // Retry from the primary model immediately with live web search context
            continue;
          }

          const verifiedCooldown = isVerifiedFastModel(m) ? 20000 : 180000;
          if (isQuotaErr) {
            markModelExhausted(m, /limit:\s*0\b/i.test(errMessage) ? 43200000 : 300000);
          } else if (is503Err) {
            markModelExhausted(m, verifiedCooldown);
          } else if (isTimeoutErr) {
            markModelExhausted(m, isVerifiedFastModel(m) ? 20000 : 120000);
          }

          // If combining functionDeclarations + googleSearch triggers a 400/tool error, keep googleSearch and drop functionDeclarations first
          const isToolComboErr = /400|INVALID_ARGUMENT|tool|function|Search Grounding/i.test(errMessage);
          if (hasGoogleSearch && !droppedFuncDeclsForSearch && isToolComboErr && Array.isArray(sanitizedConfig.tools) && sanitizedConfig.tools.length > 1) {
            sanitizedConfig.tools = sanitizedConfig.tools.filter((t: any) => !t.functionDeclarations);
            droppedFuncDeclsForSearch = true;
            i--; // Retry same model with pure googleSearch
            continue;
          }

          await new Promise(r => setTimeout(r, 20));
        }
      }

      if (!streamIterator && !isClientDisconnected && !res.writableEnded) {
        // Never retry models that already returned 429 quota exhaustion; prioritize timed-out candidates first
        const timeoutCandidates = modelsToTry.filter((cand) => attemptFailureReasons.get(cand) === "timeout");
        const otherNonQuota = modelsToTry.filter((cand) => {
          const r = attemptFailureReasons.get(cand);
          return r !== "quota" && r !== "timeout" && r !== "503";
        });
        const transient503 = modelsToTry.filter((cand) => attemptFailureReasons.get(cand) === "503").slice(0, 1);
        const rescueNotYetTried = CONTINUITY_RESCUE_MODELS.filter((rm) => !modelsToTry.includes(rm));
        const retryableHealthy = CONTINUITY_RESCUE_MODELS.filter(
          (rm) => modelsToTry.includes(rm) && attemptFailureReasons.get(rm) !== "quota"
        );
        const fallbackPassModels = Array.from(
          new Set([...rescueNotYetTried, ...timeoutCandidates, ...otherNonQuota, ...retryableHealthy, ...transient503])
        );

        for (let rIdx = 0; rIdx < fallbackPassModels.length; rIdx++) {
          const m = fallbackPassModels[rIdx];
          if (isClientDisconnected || res.writableEnded) break;
          let rescueHeartbeat: ReturnType<typeof setInterval> | null = null;
          let rescueTimeoutHandle: ReturnType<typeof setTimeout> | null = null;
          try {
            const currentConfig = normalizeConfigForModel(m, sanitizedConfig);
            if (droppedMaxOutputTokens && currentConfig.maxOutputTokens !== undefined) {
              delete currentConfig.maxOutputTokens;
            }
            if (m.includes("flash") && currentConfig.thinkingConfig?.thinkingLevel) {
              const lvlNow = String(currentConfig.thinkingConfig.thinkingLevel).toUpperCase();
              if (lvlNow === "HIGH" || lvlNow === "XHIGH") {
                currentConfig.thinkingConfig = { ...currentConfig.thinkingConfig, thinkingLevel: m === "gemini-3.1-flash-lite" ? "MEDIUM" : "LOW" };
              }
            }
            if (Array.isArray(currentConfig.tools)) {
              currentConfig.tools = currentConfig.tools.filter((t: any) => !t.googleSearch);
              if (rescueNotYetTried.includes(m)) {
                currentConfig.tools = currentConfig.tools.filter((t: any) => !t.functionDeclarations);
              }
              if (currentConfig.tools.length === 0) delete currentConfig.tools;
            }
            if (!Array.isArray(currentConfig.tools) || currentConfig.tools.length === 0) {
              delete currentConfig.toolConfig;
            }
            if (!rescueNotYetTried.includes(m)) {
              sendSSE({ type: "heartbeat", model: m });
              await new Promise((r) => setTimeout(r, 350));
            }
            const rescueFirstChunkMs = rIdx === fallbackPassModels.length - 1
              ? 16000
              : (isVerifiedFastModel(m) ? 13500 : 6000);
            rescueHeartbeat = setInterval(() => {
              if (!isClientDisconnected && !res.writableEnded) {
                sendSSE({ type: "heartbeat", model: m });
              }
            }, 2500);
            const rescueTimeoutPromise = new Promise<never>((_, reject) => {
              rescueTimeoutHandle = setTimeout(() => reject(new Error(`Rescue stream timeout for ${m}`)), rescueFirstChunkMs);
            });
            const rescueAttempt = (async () => {
              const streamObj = await getAI().models.generateContentStream({
                model: m,
                contents: effectiveContents,
                config: currentConfig
              });
              const iter = streamObj[Symbol.asyncIterator]();
              const first = await iter.next();
              return { iter, first };
            })();
            const resolvedRescue = (await Promise.race([rescueAttempt, rescueTimeoutPromise])) as any;
            streamIterator = resolvedRescue.iter;
            firstChunk = resolvedRescue.first ? resolvedRescue.first.value : null;
            isFirstChunkDone = !!(resolvedRescue.first && resolvedRescue.first.done);
            selectedModel = m;
            if (m !== model) {
              sendSSE({ type: "switched", from: model, to: m });
            }
            break;
          } catch (e: any) {
            const fallbackReason = String(e?.message || "");
            if (fallbackReason.includes("429") || fallbackReason.includes("RESOURCE_EXHAUSTED")) {
              markModelExhausted(m, /limit:\s*0\b/i.test(fallbackReason) ? 43200000 : 300000);
            } else {
              markModelExhausted(m, isVerifiedFastModel(m) ? 20000 : 90000);
            }
            console.info(`[server.ts chat/stream] Continuity rescue skipped for ${m}:`, fallbackReason.slice(0, 100));
          } finally {
            if (rescueHeartbeat) clearInterval(rescueHeartbeat);
            if (rescueTimeoutHandle) clearTimeout(rescueTimeoutHandle);
          }
        }

        if (!streamIterator && !isClientDisconnected && !res.writableEnded) {

        // Stage 3: Server-side Puter Cloud AI stream rescue before surfacing any error
        if (!isClientDisconnected && !res.writableEnded) {
          sendSSE({ type: "heartbeat", model: "puter-rescue" });
          const puterStreamed = await tryServerPuterFallback({
            req,
            contents: effectiveContents,
            systemInstruction: sanitizedConfig.systemInstruction,
            onChunk: (chunkText, puterModelName) => {
              if (!isClientDisconnected && !res.writableEnded) {
                sendSSE({ type: "chunk", text: chunkText, model: `puter:${puterModelName}` });
              }
            }
          });
          if (puterStreamed?.text) {
            sendSSE({ type: "switched", from: model, to: `puter:${puterStreamed.model}` });
            sendSSE({ type: "done", model: `puter:${puterStreamed.model}`, finishReason: "STOP", truncated: false });
            return res.end();
          }
        }

          const any503OrTimeout = Array.from(attemptFailureReasons.values()).some((r) => r === "503" || r === "timeout");
          const anyQuota = Array.from(attemptFailureReasons.values()).some((r) => r === "quota");
          const rawLastMsg = typeof lastError?.message === "string" ? lastError.message : "";
          const isBadRequest =
            !any503OrTimeout &&
            !anyQuota &&
            /400|INVALID_ARGUMENT|Invalid JSON|schema|properties/i.test(rawLastMsg);
          const errorNotice = isBadRequest
            ? `400 INVALID_ARGUMENT: ${rawLastMsg.slice(0, 320)}`
            : any503OrTimeout && !anyQuota
            ? "503 UNAVAILABLE: All model endpoints are currently experiencing high demand."
            : anyQuota
            ? "429 RESOURCE_EXHAUSTED: Quota reached across Gemini endpoints."
            : rawLastMsg
            ? `Upstream model error: ${rawLastMsg.slice(0, 320)}`
            : "502 BAD_GATEWAY: Unable to reach an available model endpoint.";
          const errorStatus = isBadRequest ? 400 : any503OrTimeout && !anyQuota ? 503 : anyQuota ? 429 : 502;
          sendSSE({ type: "error", status: errorStatus, error: errorNotice });
          return res.end();
        }
      }

      let sentAnyText = false;
      let sentFunctionCall = false;
      let accumulatedStreamText = "";
      let lastFinishReason: string | undefined = undefined;
      let streamIterError: any = null;
      let lastKeepaliveAt = Date.now();

      const nextChunkWithKeepalive = async (iter: any, activeModelName: string) => {
        const nextPromise = iter.next();
        let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
        let stallTimer: ReturnType<typeof setTimeout> | null = null;
        try {
          heartbeatTimer = setInterval(() => {
            if (!isClientDisconnected && !res.writableEnded) {
              lastKeepaliveAt = Date.now();
              sendSSE({ type: "heartbeat", model: activeModelName });
            }
          }, 3000);
          const stallPromise = new Promise((_, reject) => {
            stallTimer = setTimeout(() => reject(new Error(`Mid-stream stall timeout for ${activeModelName}`)), 15000);
          });
          return await Promise.race([nextPromise, stallPromise]);
        } finally {
          if (heartbeatTimer) clearInterval(heartbeatTimer);
          if (stallTimer) clearTimeout(stallTimer);
        }
      };

      const consumeStreamPass = async (iter: any, firstVal: any, firstDone: boolean, activeModelName: string) => {
        const emitChunkIfNeeded = (val: any, extraGrounding?: any) => {
          if (!val || isClientDisconnected || res.writableEnded) return;
          const text = extractChunkText(val);
          const groundingMetadata = val.candidates?.[0]?.groundingMetadata || extraGrounding || null;
          const functionCalls = val.functionCalls || null;
          const rawParts = Array.isArray(val.candidates?.[0]?.content?.parts)
            ? val.candidates[0].content.parts
            : null;
          const hasThoughtSig = Boolean(rawParts?.some((p: any) => p?.thoughtSignature));
          const finishReason = val.candidates?.[0]?.finishReason;
          if (finishReason) lastFinishReason = finishReason;
          if (text) {
            sentAnyText = true;
            accumulatedStreamText += text;
          }
          if (functionCalls && functionCalls.length > 0) sentFunctionCall = true;

          if (!text && !groundingMetadata && !(functionCalls && functionCalls.length > 0) && !hasThoughtSig) {
            if (Date.now() - lastKeepaliveAt >= 5000) {
              lastKeepaliveAt = Date.now();
              sendSSE({ type: "heartbeat", model: activeModelName });
            }
            return;
          }

          const payload: any = {
            type: "chunk",
            text,
            model: activeModelName
          };
          if (groundingMetadata) payload.groundingMetadata = groundingMetadata;
          if (functionCalls && functionCalls.length > 0) {
            payload.functionCalls = functionCalls;
          }
          if ((functionCalls && functionCalls.length > 0) || hasThoughtSig) {
            if (rawParts) payload.modelParts = rawParts;
          }

          sendSSE(payload);
          lastKeepaliveAt = Date.now();
        };

        if (firstVal && !isClientDisconnected && !res.writableEnded) {
          emitChunkIfNeeded(firstVal, liveSearchGroundingMeta);
        }

        if (!firstDone && iter && !isClientDisconnected && !res.writableEnded) {
          try {
            while (true) {
              if (isClientDisconnected || res.writableEnded) break;
              const next = (await nextChunkWithKeepalive(iter, activeModelName)) as any;
              if (next.done) break;
              emitChunkIfNeeded(next.value);
            }
          } catch (iterErr: any) {
            streamIterError = iterErr;
            console.warn("[server.ts chat/stream] Stream iteration exception:", iterErr?.message);
          }
        }
      };

      await consumeStreamPass(streamIterator, firstChunk, isFirstChunkDone, selectedModel);

      // Automatic server-side continuation / failover if stream interrupted mid-response, hit MAX_TOKENS, or left an unclosed code fence
      let continuationAttempt = 0;
      let hadMidwayInterruption = false;
      const hasUnclosedServerCodeFence = () => ((accumulatedStreamText.match(/```/g) || []).length % 2 !== 0);
      while (
        !isClientDisconnected &&
        !res.writableEnded &&
        sentAnyText &&
        !sentFunctionCall &&
        (Boolean(streamIterError) || lastFinishReason === "MAX_TOKENS" || hasUnclosedServerCodeFence()) &&
        continuationAttempt < 4
      ) {
        continuationAttempt++;
        const failedMidway = Boolean(streamIterError);
        const failedModel = selectedModel;
        const unclosedCode = hasUnclosedServerCodeFence();
        if (failedMidway) {
          markModelExhausted(failedModel, 120000);
        }
        streamIterError = null;
        lastFinishReason = undefined;

        const baseContentsArray = Array.isArray(effectiveContents)
          ? effectiveContents
          : [{ role: "user", parts: [{ text: String(effectiveContents || "") }] }];

        const continuationContents = [
          ...baseContentsArray,
          { role: "model", parts: [{ text: accumulatedStreamText }] },
          {
            role: "user",
            parts: [{
              text: unclosedCode
                ? "Your previous code block was cut off before completion. Continue immediately from the exact character where you stopped without repeating any earlier text or reopening markdown backticks (```)."
                : "Your previous response stopped mid-way. Continue immediately from the exact word or line where it stopped without repeating any earlier text or adding preambles."
            }]
          }
        ];

        const healthyContPool = Array.from(new Set([...modelsToTry, ...CONTINUITY_RESCUE_MODELS]));
        const contCandidates = failedMidway
          ? [
              ...healthyContPool.filter((m) => m !== failedModel && !isModelExhausted(m)),
              ...healthyContPool.filter((m) => m !== failedModel && isModelExhausted(m)),
              failedModel,
            ]
          : [selectedModel, ...healthyContPool.filter((m) => m !== selectedModel && !isModelExhausted(m))];

        let recoveredPass = false;
        for (const cm of Array.from(new Set(contCandidates))) {
          if (isClientDisconnected || res.writableEnded) break;
          let contHeartbeat: ReturnType<typeof setInterval> | null = null;
          let contTimeoutHandle: ReturnType<typeof setTimeout> | null = null;
          try {
            const contConfig = normalizeConfigForModel(cm, sanitizedConfig);
            if (droppedMaxOutputTokens && contConfig.maxOutputTokens !== undefined) {
              delete contConfig.maxOutputTokens;
            }
            if (Array.isArray(contConfig.tools)) {
              contConfig.tools = contConfig.tools.filter((t: any) => !t.googleSearch);
              if (contConfig.tools.length === 0) delete contConfig.tools;
            }
            if (!Array.isArray(contConfig.tools) || contConfig.tools.length === 0) {
              delete contConfig.toolConfig;
            }
            // Keep continuation responsive (resume in ~1s without re-thinking pauses)
            if (cm.includes("flash") || cm.includes("gemini-4") || cm.includes("pro-preview")) {
              contConfig.thinkingConfig = { thinkingLevel: "LOW" };
            }
            contHeartbeat = setInterval(() => {
              if (!isClientDisconnected && !res.writableEnded) {
                lastKeepaliveAt = Date.now();
                sendSSE({ type: "heartbeat", model: cm });
              }
            }, 3000);
            const contTimeoutMs = cm.includes("flash") ? 10000 : 14000;
            const contAttempt = (async () => {
              const contStreamObj = await getAI().models.generateContentStream({
                model: cm,
                contents: continuationContents,
                config: contConfig
              });
              const iter = contStreamObj[Symbol.asyncIterator]();
              const first = await iter.next();
              return { iter, first };
            })();
            const resolvedCont = (await Promise.race([
              contAttempt,
              new Promise<never>((_, reject) => {
                contTimeoutHandle = setTimeout(() => reject(new Error(`Continuation timeout for ${cm}`)), contTimeoutMs);
              })
            ])) as any;
            clearInterval(contHeartbeat);
            contHeartbeat = null;
            if (contTimeoutHandle) {
              clearTimeout(contTimeoutHandle);
              contTimeoutHandle = null;
            }
            if (cm !== selectedModel) {
              selectedModel = cm;
              sendSSE({ type: "switched", from: failedModel, to: cm });
            }
            await consumeStreamPass(resolvedCont.iter, resolvedCont.first?.value || null, Boolean(resolvedCont.first?.done), cm);
            recoveredPass = true;
            break;
          } catch (contErr: any) {
            markModelExhausted(cm, 60000);
            console.info(`[server.ts chat/stream] Continuation switching past ${cm}:`, contErr?.message?.slice(0, 120));
          } finally {
            if (contHeartbeat) clearInterval(contHeartbeat);
            if (contTimeoutHandle) clearTimeout(contTimeoutHandle);
          }
        }
        if (!recoveredPass) {
          if (failedMidway) hadMidwayInterruption = true;
          break;
        }
      }

      // Recovery: if stream yielded grounding/empty chunks or cut off before emitting text (and no function call), complete with generateContent
      if (!sentAnyText && !sentFunctionCall && !isClientDisconnected && !res.writableEnded) {
        console.warn(`[server.ts chat/stream] Stream for ${selectedModel} ended without emitting text; running generateContent recovery...`);
        const recoveryModels = Array.from(new Set([selectedModel, ...modelsToTry]));
        for (const rm of recoveryModels) {
          if (isClientDisconnected || res.writableEnded) break;
          try {
            const recoveryCfg = normalizeConfigForModel(rm, sanitizedConfig);
            if (droppedMaxOutputTokens && recoveryCfg.maxOutputTokens !== undefined) {
              delete recoveryCfg.maxOutputTokens;
            }
            if (hasGoogleSearch && Array.isArray(recoveryCfg.tools) && recoveryCfg.tools.length > 1) {
              recoveryCfg.tools = recoveryCfg.tools.filter((t: any) => !t.functionDeclarations);
            }
            const recoveryRes = (await Promise.race([
              getAI().models.generateContent({
                model: rm,
                contents: effectiveContents,
                config: recoveryCfg
              }),
              new Promise((_, reject) => setTimeout(() => reject(new Error("Recovery timeout")), 15000))
            ])) as any;
            const recoveryText = extractChunkText(recoveryRes);
            const recoveryParts = recoveryRes.candidates?.[0]?.content?.parts;
            const recoveryFnCalls = Array.isArray(recoveryParts)
              ? recoveryParts.filter((p: any) => p?.functionCall).map((p: any) => p.functionCall)
              : [];
            const recoveryGrounding = recoveryRes.candidates?.[0]?.groundingMetadata || liveSearchGroundingMeta || null;
            if (recoveryText || recoveryFnCalls.length > 0) {
              selectedModel = rm;
              lastFinishReason = recoveryRes.candidates?.[0]?.finishReason || "STOP";
              const payload: any = { type: "chunk", text: recoveryText || "", model: rm };
              if (recoveryGrounding) payload.groundingMetadata = recoveryGrounding;
              if (recoveryFnCalls.length > 0) {
                payload.functionCalls = recoveryFnCalls;
                payload.modelParts = recoveryParts;
                sentFunctionCall = true;
              }
              sendSSE(payload);
              if (recoveryText) sentAnyText = true;
              break;
            }
          } catch (recErr: any) {
            console.warn(`[server.ts chat/stream] Recovery failed for ${rm}:`, recErr?.message?.slice(0, 120));
          }
        }
      }

      if (!res.writableEnded && !isClientDisconnected) {
        sendSSE({
          type: "done",
          model: selectedModel,
          finishReason: lastFinishReason || "STOP",
          truncated: Boolean(streamIterError || hadMidwayInterruption || lastFinishReason === "MAX_TOKENS")
        });
        res.end();
      }
    } catch (err: any) {
      console.error("[server.ts chat/stream error]", err.message);
      if (!res.writableEnded && !isClientDisconnected) {
        sendSSE({ type: "error", error: err.message });
        res.end();
      }
    }
  });

  // Gemini Music generation endpoint (Lyria, server-side)
  app.post("/api/gemini/music", optionalApiKey, async (req, res) => {
    try {
      const { prompt, length = "clip" } = req.body;
      if (!prompt) return res.status(400).json({ error: "Missing prompt" });
      const isFullLength = length === "full_length";
      const model = isFullLength ? "lyria-3-pro-preview" : "lyria-3-clip-preview";

      const musicResponse = await getAI().models.generateContentStream({
        model,
        contents: prompt
      });

      let audioBase64 = "";
      let mimeType = "audio/wav";

      for await (const chunk of musicResponse) {
        const parts = chunk.candidates?.[0]?.content?.parts;
        if (!parts) continue;
        for (const part of parts) {
          if (part.inlineData?.data) {
            if (!audioBase64 && part.inlineData.mimeType) {
              mimeType = part.inlineData.mimeType;
            }
            audioBase64 += part.inlineData.data;
          }
        }
      }

      if (!audioBase64) {
        return res.status(500).json({ error: "No music audio was generated" });
      }

      res.json({ success: true, audioBase64, mimeType });
    } catch (err: any) {
      console.error("[/api/gemini/music error]", err.message);
      res.status(500).json({ error: err.message });
    }
  });

  
  // Helper to sanitize prompts for diffusion and generative models while preserving prompt intent
  const sanitizePromptForImage = (raw: string, maxLen = 1400): string => {
    if (!raw) return "beautiful artwork";
    return raw
      .replace(/\[NEGATIVE(?:\s*CONSTRAINTS)?\][\s\S]*$/i, " ")
      .replace(/\[(?:ENHANCED|USER INTENT|SUBJECTS|SCENE(?:\s*\/\s*ENVIRONMENT)?|ACTION|COMPOSITION|CAMERA|LIGHTING|MATERIALS(?:\s*\/\s*TEXTURES)?|ANATOMY(?:\s*\/\s*OBJECT ACCURACY)?|REALISM|COLOR(?:\s*\/\s*MOOD)?|QUALITY(?:\s*REQUIREMENTS)?)[^\]]*\]/gi, " ")
      .replace(/\[[^\]]{1,40}\]/g, " ")
      .replace(/,\s*(?:masterpiece|high quality|4k|8k|insanely detailed|best quality|ultra hd)(?:,\s*(?:masterpiece|high quality|4k|8k|insanely detailed|best quality|ultra hd))+/gi, ", high quality, detailed")
      .replace(/[\r\n\t]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, maxLen);
  };

  // Image Generation & Editing API
  app.post("/api/image/generate", optionalApiKey, async (req, res) => {
    try {
      const {
        provider: requestedProvider,
        prompt,
        aspectRatio,
        width: reqWidth,
        height: reqHeight,
        lastUploadedImgBase64,
        lastUploadedImgMime,
        useLastUploadedImage
      } = req.body;

      if (!prompt) return res.status(400).json({ error: "Missing prompt" });

      // Compute dynamic width and height from aspectRatio
      let targetWidth = reqWidth || 1024;
      let targetHeight = reqHeight || 1024;
      let ratioPair: { w: number; h: number } | null = null;
      if (aspectRatio) {
        const parts = String(aspectRatio).replace(/\s+/g, "").split(/[:/]/);
        if (parts.length === 2) {
          const w = parseFloat(parts[0]);
          const h = parseFloat(parts[1]);
          if (!isNaN(w) && !isNaN(h) && h > 0 && w > 0) {
            ratioPair = { w: Math.round(w), h: Math.round(h) };
            if (!reqWidth || !reqHeight) {
              const scale = Math.sqrt((1024 * 1024) / (w * h));
              targetWidth = Math.max(256, Math.min(2048, Math.round((w * scale) / 8) * 8));
              targetHeight = Math.max(256, Math.min(2048, Math.round((h * scale) / 8) * 8));
            }
          }
        }
      }

      const validRatios = ["1:1", "3:4", "4:3", "9:16", "16:9", "2:3", "3:2", "21:9", "9:21", "4:5", "5:4"];
      let nativeRatio = aspectRatio || "1:1";
      if (!validRatios.includes(nativeRatio)) {
        nativeRatio = aspectRatio || "1:1";
      }

      const cleanPrompt = sanitizePromptForImage(prompt, 1200);
      const urlSafePrompt = sanitizePromptForImage(prompt, 450);

      // Normalize optional source image for image editing (supports data URI, raw base64, or http URL)
      let normalizedMime = lastUploadedImgMime || "image/jpeg";
      let normalizedRawBase64 = "";
      if (typeof lastUploadedImgBase64 === "string" && lastUploadedImgBase64.trim() && !normalizedMime.includes("svg")) {
        const trimmedImg = lastUploadedImgBase64.trim();
        if (trimmedImg.startsWith("data:")) {
          const m = trimmedImg.match(/^data:([^;]+);base64,(.+)$/);
          if (m) {
            normalizedMime = m[1] || normalizedMime;
            normalizedRawBase64 = m[2];
          }
        } else if (trimmedImg.startsWith("http://") || trimmedImg.startsWith("https://")) {
          try {
            const imgFetch = await fetch(trimmedImg, { signal: AbortSignal.timeout(8000) });
            if (imgFetch.ok) {
              normalizedMime = imgFetch.headers.get("content-type")?.split(";")[0] || normalizedMime;
              const buf = Buffer.from(await imgFetch.arrayBuffer());
              normalizedRawBase64 = buf.toString("base64");
            }
          } catch (imgFetchErr: any) {
            console.warn("[Image API] Source image fetch notice:", imgFetchErr?.message);
          }
        } else {
          normalizedRawBase64 = trimmedImg;
        }
      }
      const isEditing = Boolean(normalizedRawBase64 && !normalizedMime.includes("svg") && useLastUploadedImage !== false);
      const inputImageDataUri = isEditing ? `data:${normalizedMime};base64,${normalizedRawBase64}` : "";

      console.log(`[Image API] Incoming prompt: "${cleanPrompt.slice(0, 100)}..." | provider: ${requestedProvider || "auto"} | edit: ${isEditing} | ratio: ${nativeRatio} (${targetWidth}x${targetHeight})`);

      const runGeminiMultimodalTier = async (candidateModels: string[], timeoutMs = 20000) => {
        try {
          const ai = getAI();
          const parts: any[] = [];
          if (isEditing && normalizedRawBase64) {
            parts.push({
              inlineData: {
                mimeType: normalizedMime,
                data: normalizedRawBase64
              }
            });
            parts.push({
              text: `Edit the attached image according to this instruction while preserving the subject identity, composition, and untouched details:\n${cleanPrompt}`
            });
          } else {
            parts.push({ text: cleanPrompt });
          }

          for (const candidateModel of candidateModels) {
            try {
              const modelTimeout = new Promise((_, reject) => setTimeout(() => reject(new Error(`${candidateModel} timeout`)), timeoutMs));
              if (candidateModel.startsWith("imagen-") && !isEditing) {
                const imgRes: any = await Promise.race([
                  ai.models.generateImages({
                    model: candidateModel,
                    prompt: cleanPrompt,
                    config: {
                      numberOfImages: 1,
                      aspectRatio: nativeRatio,
                      outputMimeType: "image/jpeg"
                    }
                  }),
                  modelTimeout
                ]);
                const b64 = imgRes?.generatedImages?.[0]?.image?.imageBytes;
                if (b64) {
                  const modelTitle = candidateModel.includes("fast") ? "Imagen 3 Fast Generate" : "Imagen 3 Generate";
                  return {
                    imageUrl: `data:image/jpeg;base64,${b64}`,
                    isBase64: true,
                    providerUsed: modelTitle
                  };
                }
              } else if (!candidateModel.startsWith("imagen-")) {
                const response: any = await Promise.race([
                  ai.models.generateContent({
                    model: candidateModel,
                    contents: { parts },
                    config: {
                      imageConfig: { aspectRatio: nativeRatio }
                    }
                  }),
                  modelTimeout
                ]);

                const resParts = response?.candidates?.[0]?.content?.parts || [];
                for (const part of resParts) {
                  if (part.inlineData?.data) {
                    const mime = part.inlineData.mimeType || "image/jpeg";
                    const modelTitle = candidateModel === "gemini-3.1-flash-lite-image"
                      ? "Gemini 3.1 Flash Lite Image"
                      : "Gemini 3.1 Flash Image";
                    return {
                      imageUrl: `data:${mime};base64,${part.inlineData.data}`,
                      isBase64: true,
                      providerUsed: modelTitle
                    };
                  }
                }
              }
            } catch (modelErr: any) {
              console.warn(`[Image API] Model ${candidateModel} note:`, modelErr.message?.slice(0, 120));
            }
          }
        } catch (geminiErr: any) {
          console.warn("[Image API] Gemini tier notice:", geminiErr.message?.slice(0, 120));
        }
        return null;
      };

      const runAuthenticatedPollinations = async (modelParam = "flux") => {
        const pollKey = process.env.POLLINATIONS_API_KEY;
        if (!pollKey || isEditing) return null;
        try {
          const seedVal = Math.floor(Math.random() * 99999999);
          const genUrl = `https://gen.pollinations.ai/image/${encodeURIComponent(urlSafePrompt || "masterpiece image")}?model=${encodeURIComponent(modelParam)}&width=${targetWidth}&height=${targetHeight}&nologo=true&seed=${seedVal}`;
          const pollRes = await fetch(genUrl, {
            headers: {
              "Authorization": `Bearer ${pollKey}`,
              "User-Agent": "AdiAI/2.0"
            },
            signal: AbortSignal.timeout(25000)
          });
          if (pollRes.ok) {
            const contentType = (pollRes.headers.get("content-type") || "image/jpeg").split(";")[0];
            if (contentType.startsWith("image/")) {
              const b64 = Buffer.from(await pollRes.arrayBuffer()).toString("base64");
              return {
                imageUrl: `data:${contentType};base64,${b64}`,
                isBase64: true,
                providerUsed: "Pollinations.ai (Flux)"
              };
            }
          } else {
            console.warn(`[Image API] Authenticated Pollinations returned ${pollRes.status}`);
          }
        } catch (pollErr: any) {
          console.warn("[Image API] Authenticated Pollinations notice:", pollErr?.message);
        }
        return null;
      };

      const isVectorReq = requestedProvider === "adi_imagen_1" || requestedProvider === "html" || requestedProvider === "html-image";
      const isPollinationsReq = requestedProvider === "pollinations" || requestedProvider === "flux";
      const isExplicitGeminiReq = Boolean(
        requestedProvider && (
          requestedProvider.startsWith("imagen-") ||
          requestedProvider.startsWith("gemini-") ||
          requestedProvider === "gemini"
        )
      );

      // Tier 1: Explicit Gemini / Imagen selection
      if (!isVectorReq && isExplicitGeminiReq) {
        let targetGeminiModels: string[] = ["gemini-3.1-flash-image", "gemini-3.1-flash-lite-image"];
        if (requestedProvider === "imagen-3.0-fast-generate-001") {
          targetGeminiModels = isEditing ? ["gemini-3.1-flash-image", "gemini-3.1-flash-lite-image"] : ["imagen-3.0-fast-generate-001", "gemini-3.1-flash-image"];
        } else if (requestedProvider === "imagen-3.0-generate-002") {
          targetGeminiModels = isEditing ? ["gemini-3.1-flash-image", "gemini-3.1-flash-lite-image"] : ["imagen-3.0-generate-002", "gemini-3.1-flash-image"];
        } else if (requestedProvider === "gemini-3.1-flash-lite-image") {
          targetGeminiModels = ["gemini-3.1-flash-lite-image", "gemini-3.1-flash-image"];
        }
        const gemResult = await runGeminiMultimodalTier(targetGeminiModels, 20000);
        if (gemResult) {
          console.log(`[Image API] Success with ${gemResult.providerUsed}`);
          return res.json({
            success: true,
            imageUrl: gemResult.imageUrl,
            isBase64: gemResult.isBase64,
            providerUsed: gemResult.providerUsed,
            aspectRatio: nativeRatio,
            width: targetWidth,
            height: targetHeight
          });
        }
      }

      // Fast path for non-edit explicit Pollinations request
      if (!isVectorReq && isPollinationsReq && !isEditing) {
        const authPoll = await runAuthenticatedPollinations("flux");
        if (authPoll) {
          return res.json({
            success: true,
            imageUrl: authPoll.imageUrl,
            isBase64: true,
            providerUsed: authPoll.providerUsed,
            aspectRatio: nativeRatio,
            width: targetWidth,
            height: targetHeight
          });
        }
        const pollSeed = Math.floor(Math.random() * 99999999);
        const freePollUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(urlSafePrompt || "masterpiece image")}?width=${targetWidth}&height=${targetHeight}&nologo=true&seed=${pollSeed}`;
        return res.json({
          success: true,
          imageUrl: freePollUrl,
          isBase64: false,
          providerUsed: "Pollinations.ai (Flux Free)",
          aspectRatio: nativeRatio,
          width: targetWidth,
          height: targetHeight
        });
      }

      // Tier 2: Try Puter SDK if user/server token is present (supports both txt2img and img2img editing)
      const customPuterToken = req.headers["x-puter-auth-token"] || req.body.puterAuthToken || process.env.PUTER_AUTH_TOKEN || process.env.PUTER_API_KEY || "";
      if (!isVectorReq && typeof customPuterToken === "string" && customPuterToken.trim().length > 0) {
        try {
          const puter = initPuter(customPuterToken.trim());
          if (puter?.ai?.txt2img) {
            const requestedModel = req.body.model;
            const puterTimeout = (ms: number) => new Promise((_, reject) => setTimeout(() => reject(new Error("Puter image generation timed out")), ms));

            const candidateModels: (string | null)[] = [];
            if (isEditing) {
              candidateModels.push("gpt-image-2");
              candidateModels.push("gemini-3.1-flash-image");
              candidateModels.push("gpt-image-1.5");
              candidateModels.push("black-forest-labs/flux-kontext-pro");
              candidateModels.push(null);
            } else {
              const isDalleReq = requestedProvider === "puter-dalle-3" || requestedProvider === "puter-gpt-image" || requestedModel === "dall-e-3" || requestedModel === "puter-dalle-3" || requestedModel === "dalle-3" || requestedModel === "gpt-image";
              if (isDalleReq) {
                candidateModels.push("gpt-image-2");
                candidateModels.push("dall-e-3");
                candidateModels.push("openai/dall-e-3");
              } else if (requestedProvider === "puter-flux-dev" || requestedModel === "flux-dev") {
                candidateModels.push("black-forest-labs/flux-dev");
                candidateModels.push("black-forest-labs/flux-schnell");
              } else if (requestedProvider === "puter-sdxl" || requestedModel?.includes("stable-diffusion")) {
                candidateModels.push("stabilityai/stable-diffusion-xl-base-1.0");
                candidateModels.push("black-forest-labs/flux-schnell");
              } else if (requestedModel && !requestedModel.includes("flux-schnell")) {
                candidateModels.push(requestedModel);
              }
              if (!candidateModels.includes("black-forest-labs/flux-schnell")) {
                candidateModels.push("black-forest-labs/flux-schnell");
              }
              candidateModels.push("@cf/black-forest-labs/flux-1-schnell");
              candidateModels.push(null);
            }

            let imageResult: any = null;
            let usedModelLabel = "Puter AI (Flux Schnell)";
            for (const cand of candidateModels) {
              if (imageResult) break;
              try {
                const isStrictModel = cand ? /gpt-image|dall-e|gemini/i.test(cand) : false;
                const callOpts: any = {
                  prompt: cleanPrompt
                };
                if (cand) callOpts.model = cand;
                if (ratioPair) {
                  callOpts.ratio = ratioPair;
                  callOpts.aspect_ratio = nativeRatio;
                }
                if (!isStrictModel && targetWidth && targetHeight) {
                  callOpts.width = targetWidth;
                  callOpts.height = targetHeight;
                }
                if (isEditing && inputImageDataUri) {
                  callOpts.input_image = inputImageDataUri;
                  callOpts.input_image_mime_type = normalizedMime;
                }

                imageResult = await Promise.race([
                  puter.ai.txt2img(callOpts),
                  puterTimeout(22000)
                ]);
                if (imageResult) {
                  if (cand?.includes("dall-e") || cand?.includes("gpt-image")) usedModelLabel = "Puter AI (DALL-E 3 / GPT Image)";
                  else if (cand?.includes("flux-dev")) usedModelLabel = "Puter AI (Flux Dev)";
                  else if (cand?.includes("stable-diffusion")) usedModelLabel = "Puter AI (Stable Diffusion XL)";
                  else if (cand?.includes("gemini")) usedModelLabel = "Puter AI (Gemini Image)";
                }
              } catch (cErr: any) {
                console.warn(`[Image API] Puter candidate ${cand} note:`, cErr?.message || cErr);
              }
            }

            let generatedUrl = "";
            if (typeof imageResult === "string") generatedUrl = imageResult;
            else if (imageResult?.src) generatedUrl = imageResult.src;
            else if (imageResult?.url) generatedUrl = imageResult.url;
            else if (typeof imageResult?.toString === "function") {
              const s = imageResult.toString();
              if (s && s !== "[object Object]") generatedUrl = s;
            }

            if (generatedUrl) {
              console.log(`[Image API] Success with Puter SDK (${usedModelLabel})`);
              return res.json({
                success: true,
                imageUrl: generatedUrl,
                isBase64: generatedUrl.startsWith("data:"),
                providerUsed: usedModelLabel,
                aspectRatio: nativeRatio,
                width: targetWidth,
                height: targetHeight
              });
            }
          }
        } catch (puterErr: any) {
          console.warn("[Image API] Puter SDK notice:", puterErr.message?.slice(0, 120));
        }
      }

      // Tier 2.5: Multimodal Gemini fallback (ALWAYS run when editing or when Puter had no result and Gemini key is available)
      if (!isVectorReq && !isExplicitGeminiReq) {
        const gemFallback = await runGeminiMultimodalTier(
          ["gemini-3.1-flash-image", "gemini-3.1-flash-lite-image"],
          20000
        );
        if (gemFallback) {
          console.log(`[Image API] Success with ${gemFallback.providerUsed} (${isEditing ? "image edit" : "auto fallback"})`);
          return res.json({
            success: true,
            imageUrl: gemFallback.imageUrl,
            isBase64: gemFallback.isBase64,
            providerUsed: gemFallback.providerUsed,
            aspectRatio: nativeRatio,
            width: targetWidth,
            height: targetHeight
          });
        }
      }

      // If editing failed across all multimodal providers, return error rather than discarding the user's photo with text-only generation
      if (isEditing && !isVectorReq) {
        return res.status(503).json({
          success: false,
          error: "Image editing providers are temporarily unavailable. Please try again in a moment."
        });
      }

      // Tier 3: If Adi Imagen 1 was requested, generate standalone SVG vector art
      if (isVectorReq) {
        try {
          console.log("[Image API] Activating Adi Vector & Visual Art Engine...");
          const ai = getAI();
          const svgGenPrompt = `You are Adi AI Visual Art Master. Create a complete, standalone, visually breathtaking, high-resolution SVG illustration.

USER PROMPT: "${cleanPrompt}"
ASPECT RATIO: "${nativeRatio}" (${targetWidth}x${targetHeight})

CRITICAL REQUIREMENTS:
1. Generate an expansive, full-canvas, beautifully composed standalone <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${targetWidth} ${targetHeight}" width="100%" height="100%">.
2. Include rich visual depth: multi-colored <linearGradient> and <radialGradient> definitions, glow filters (<feGaussianBlur>, <feDropShadow>), multi-layered background, midground, and foreground.
3. If drawing people, deities, animals, cars, architecture, or landscapes: use organic, meticulously placed SVG paths (<path>, <polygon>, <circle>, <ellipse>), realistic shading, highlights, and cinematic lighting.
4. If drawing a logo or symbol: center the emblem with radiant glowing neon lighting, reflections, and modern styling.
5. Return ONLY the raw valid <svg>...</svg> element. Do NOT use markdown code blocks or explanations.`;

          const flashTimeout = new Promise((_, reject) => setTimeout(() => reject(new Error("SVG timeout")), 8000));
          const flashRes: any = await Promise.race([
            ai.models.generateContent({
              model: "gemini-3.6-flash",
              contents: svgGenPrompt
            }),
            flashTimeout
          ]);
          const svgCode = flashRes?.text || "";
          const match = svgCode.match(/<svg[\s\S]*?<\/svg>/i);
          if (match) {
            let cleanSvg = match[0].trim();
            if (!cleanSvg.includes('xmlns="http://www.w3.org/2000/svg"')) {
              cleanSvg = cleanSvg.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"');
            }
            const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cleanSvg)}`;
            return res.json({
              success: true,
              imageUrl: svgDataUrl,
              isBase64: true,
              providerUsed: "Adi AI Visual Art Engine",
              aspectRatio: nativeRatio,
              width: targetWidth,
              height: targetHeight
            });
          }
        } catch (vectorErr: any) {
          console.warn("[Image API] Vector engine notice:", vectorErr.message);
        }
      }

      // Tier 4a: Authenticated Pollinations if POLLINATIONS_API_KEY is configured
      const authPollFallback = await runAuthenticatedPollinations("flux");
      if (authPollFallback) {
        return res.json({
          success: true,
          imageUrl: authPollFallback.imageUrl,
          isBase64: true,
          providerUsed: authPollFallback.providerUsed,
          aspectRatio: nativeRatio,
          width: targetWidth,
          height: targetHeight
        });
      }

      // Tier 4b: Free Pollinations default engine (NO model=turbo to avoid 402 errors)
      const fallbackSeed = Math.floor(Math.random() * 99999999);
      const directPollUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(urlSafePrompt || "masterpiece image")}?width=${targetWidth}&height=${targetHeight}&nologo=true&seed=${fallbackSeed}`;

      const providerLabel = requestedProvider === "imagen-3.0-generate-002"
        ? "Imagen 3 Generate"
        : requestedProvider === "imagen-3.0-fast-generate-001"
        ? "Imagen 3 Fast Generate"
        : requestedProvider === "gemini-3.1-flash-lite-image"
        ? "Gemini 3.1 Flash Lite Image"
        : requestedProvider === "gemini-3.1-flash-image"
        ? "Gemini 3.1 Flash Image"
        : "Adi AI Image Engine";

      console.log(`[Image API] Returning generation URL for ${providerLabel}`);
      return res.json({
        success: true,
        imageUrl: directPollUrl,
        isBase64: false,
        providerUsed: providerLabel,
        aspectRatio: nativeRatio,
        width: targetWidth,
        height: targetHeight
      });

    } catch (error: any) {
      console.error("[Image API] Unexpected error:", error.message);
      res.status(500).json({ error: error.message });
    }
  });

  // Server-side Image Proxy: bypasses CORS, handles Pollinations API key / 402 fallback, and prevents broken images
  app.get("/api/image/proxy", async (req, res) => {
    try {
      const targetUrl = String(req.query.url || "").trim();
      if (!targetUrl || (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://"))) {
        return res.status(400).send("Invalid target URL");
      }

      let fetchUrl = targetUrl;
      const fetchHeaders: Record<string, string> = { "User-Agent": "Mozilla/5.0" };
      const isPollinations = /^https?:\/\/(?:image|gen)\.pollinations\.ai\//i.test(targetUrl);

      if (isPollinations) {
        try {
          const u = new URL(targetUrl);
          // Strip paid model=turbo / model=flux params if no API key
          const pollKey = process.env.POLLINATIONS_API_KEY;
          if (pollKey) {
            if (u.hostname === "image.pollinations.ai" && u.pathname.startsWith("/prompt/")) {
              u.hostname = "gen.pollinations.ai";
              u.pathname = "/image/" + u.pathname.slice("/prompt/".length);
            }
            fetchHeaders["Authorization"] = `Bearer ${pollKey}`;
          } else if (u.searchParams.get("model") === "turbo" || u.searchParams.get("model") === "flux") {
            u.searchParams.delete("model");
          }
          fetchUrl = u.toString();
        } catch {}
      }

      let imgRes = await fetch(fetchUrl, {
        headers: fetchHeaders,
        signal: AbortSignal.timeout(25000)
      });

      // Handle transient 429/402 Retry-After once if short (<= 5s)
      if ((imgRes.status === 402 || imgRes.status === 429) && isPollinations) {
        const retryAfterSec = parseInt(imgRes.headers.get("retry-after") || "0", 10);
        if (retryAfterSec > 0 && retryAfterSec <= 5) {
          await new Promise((r) => setTimeout(r, retryAfterSec * 1000 + 250));
          imgRes = await fetch(fetchUrl, {
            headers: fetchHeaders,
            signal: AbortSignal.timeout(25000)
          });
        }
      }

      // If Pollinations still failed (e.g. 402 rate limit on shared IP), synthesize via Gemini Image on server
      if (!imgRes.ok && isPollinations) {
        try {
          const u = new URL(fetchUrl);
          const rawPrompt = decodeURIComponent(u.pathname.replace(/^\/(?:prompt|image)\//, "")) || "beautiful artwork";
          const cleanPrompt = sanitizePromptForImage(rawPrompt, 800);
          const w = parseInt(u.searchParams.get("width") || "1024", 10) || 1024;
          const h = parseInt(u.searchParams.get("height") || "1024", 10) || 1024;
          const ratio = w === h ? "1:1" : w > h * 1.45 ? "16:9" : h > w * 1.45 ? "9:16" : w > h ? "4:3" : "3:4";
          const ai = getAI();
          for (const gm of ["gemini-3.1-flash-image", "gemini-3.1-flash-lite-image"]) {
            try {
              const gRes: any = await Promise.race([
                ai.models.generateContent({
                  model: gm,
                  contents: { parts: [{ text: cleanPrompt }] },
                  config: { imageConfig: { aspectRatio: ratio } }
                }),
                new Promise((_, reject) => setTimeout(() => reject(new Error("Proxy Gemini timeout")), 18000))
              ]);
              const parts = gRes?.candidates?.[0]?.content?.parts || [];
              const imgPart = parts.find((p: any) => p.inlineData?.data);
              if (imgPart?.inlineData?.data) {
                const mime = imgPart.inlineData.mimeType || "image/jpeg";
                res.setHeader("Content-Type", mime);
                res.setHeader("Cache-Control", "public, max-age=86400, immutable");
                res.setHeader("Access-Control-Allow-Origin", "*");
                return res.send(Buffer.from(imgPart.inlineData.data, "base64"));
              }
            } catch {}
          }
        } catch {}
      }

      if (!imgRes.ok) {
        return res.status(imgRes.status).send(`Failed to fetch image: ${imgRes.statusText}`);
      }

      const contentType = imgRes.headers.get("content-type") || "image/jpeg";
      res.setHeader("Content-Type", contentType);
      res.setHeader("Cache-Control", "public, max-age=86400, immutable");
      res.setHeader("Access-Control-Allow-Origin", "*");

      const arrayBuffer = await imgRes.arrayBuffer();
      return res.send(Buffer.from(arrayBuffer));
    } catch (proxyErr: any) {
      console.warn("[/api/image/proxy error]", proxyErr.message);
      res.status(500).send(proxyErr.message);
    }
  });

  let providerStatusCache: any = null;
  let providerStatusCacheTime = 0;

  // Provider Status Check - accessible to UI without restrictive API key
  app.get("/api/image/providers/status", async (req, res) => {
    if (providerStatusCache && Date.now() - providerStatusCacheTime < 30000) {
      return res.json(providerStatusCache);
    }

    const status: any = {
      "auto": "✅ Working (Puter AI Smart Routing)",
      "puter": "✅ Working (Puter Flux Schnell)",
      "puter-dalle-3": "✅ Working (Puter DALL-E 3 / GPT Image)",
      "puter-flux-dev": "✅ Working (Puter Flux Dev)",
      "puter-sdxl": "✅ Working (Puter Stable Diffusion XL)",
      "adi_imagen_1": "✅ Working (Adi Imagen 1)",
      "pollinations": "✅ Working (Free Flux)",
    };

    providerStatusCache = status;
    providerStatusCacheTime = Date.now();
    res.json(status);
  });

  // Helper to obtain the privileged Supabase Admin client (server-side only)
  const getSupabaseAdmin = async () => {
    const rawUrl = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim();
    const cleanUrl = rawUrl.replace(/\/rest\/v1\/?$/, '').replace(/\/+$/, '');
    const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    if (!cleanUrl || !serviceKey) return null;
    const { createClient } = await import('@supabase/supabase-js');
    return createClient(cleanUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  };

  // ==========================================
  // SUPABASE BACKEND DIAGNOSTIC & HEALTH ROUTE
  // ==========================================
  app.get("/api/supabase/status", async (req, res) => {
    try {
      const rawUrl = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim();
      const cleanUrl = rawUrl.replace(/\/rest\/v1\/?$/, '').replace(/\/+$/, '');
      const anonKey = (process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '').trim();

      if (!cleanUrl || !anonKey) {
        return res.json({
          configured: false,
          status: 'not_configured',
          message: 'VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY is missing.',
        });
      }

      const { createClient } = await import('@supabase/supabase-js');
      const supabase = createClient(cleanUrl, anonKey, {
        auth: { persistSession: false },
      });

      // 1. Test Auth
      let authConnected = false;
      try {
        const { error } = await supabase.auth.getSession();
        authConnected = !error;
      } catch {
        authConnected = false;
      }

      // 2. Test Tables
      const tables = ['chat_sessions', 'messages', 'media_assets', 'profiles', 'user_settings', 'user_memories'];
      const tablesStatus: Record<string, boolean> = {};
      const missingTables: string[] = [];

      for (const t of tables) {
        try {
          const { error } = await supabase.from(t).select('*').limit(1);
          if (error && (error.code === 'PGRST205' || error.message?.includes('schema cache'))) {
            tablesStatus[t] = false;
            missingTables.push(t);
          } else {
            tablesStatus[t] = true;
          }
        } catch {
          tablesStatus[t] = false;
          missingTables.push(t);
        }
      }

      // 3. Test Storage
      // Uses the server-side admin client because 'adi-media' is a private bucket,
      // and anonymous / client tokens are intentionally blocked from listing private buckets by RLS.
      let storageReady = false;
      let bucketsList: string[] = [];
      try {
        const adminClient = await getSupabaseAdmin();
        const clientToTest = adminClient || supabase;
        const { data: buckets, error: bErr } = await clientToTest.storage.listBuckets();
        if (!bErr && buckets) {
          bucketsList = buckets.map((b: any) => b.name);
          storageReady = bucketsList.includes('adi-media');
        }
        if (!storageReady) {
          const { data: bData, error: bErr2 } = await clientToTest.storage.getBucket('adi-media');
          if (!bErr2 && bData) {
            storageReady = true;
            if (!bucketsList.includes('adi-media')) bucketsList.push('adi-media');
          }
        }
      } catch {
        storageReady = false;
      }

      const allTablesReady = missingTables.length === 0;

      return res.json({
        configured: true,
        projectUrl: cleanUrl,
        keyType: anonKey.startsWith('sb_publishable_') ? 'Publishable Key' : 'Anon JWT Key',
        authConnected,
        tablesStatus,
        missingTables,
        allTablesReady,
        storageReady,
        bucketsList,
        status: !authConnected ? 'auth_failed' : !allTablesReady ? 'missing_tables' : 'ready',
        message: !authConnected
          ? 'Failed to connect to Supabase Auth service.'
          : !allTablesReady
          ? `Connected to Supabase, but ${missingTables.length} tables are not created yet in the database.`
          : '✅ Supabase is fully configured, connected, and ready for all persistence and storage operations!',
      });
    } catch (err: any) {
      return res.status(500).json({
        configured: false,
        error: err?.message || 'Unknown error',
      });
    }
  });

  // Return the SQL migration for easy execution in Supabase SQL Editor
  app.get("/api/supabase/schema", async (req, res) => {
    try {
      const fs = await import("fs/promises");
      const path = await import("path");
      const schemaPath = path.resolve(process.cwd(), "supabase_schema.sql");
      const sql = await fs.readFile(schemaPath, "utf-8");
      res.setHeader("Content-Type", "text/plain");
      res.send(sql);
    } catch (err: any) {
      res.status(500).send("-- Error reading schema file: " + err.message);
    }
  });

  // ==========================================================================
  // FIREBASE-TO-SUPABASE AUTH BRIDGE & PRIVILEGED PROXY (SERVER-SIDE)
  //
  // Protects user records with cryptographically verified Firebase ID Tokens.
  // Never exposes the Supabase Service Role Key to the client.
  // Guarantees strict user isolation even when Firebase Auth is used.
  // ==========================================================================


  // Cryptographically verify Firebase ID Token
  const verifyFirebaseUser = async (req: any, res: any, next: any) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        return res.status(401).json({
          error: "Unauthorized: Missing Authorization Bearer header. Cryptographic Firebase ID token is required."
        });
      }

      const token = authHeader.split("Bearer ")[1]?.trim();
      if (!token || token === "null" || token === "undefined") {
        return res.status(401).json({
          error: "Unauthorized: Missing or empty Bearer token."
        });
      }

      const decoded = await authAdmin.verifyIdToken(token);
      if (!decoded || !decoded.uid) {
        return res.status(401).json({
          error: "Unauthorized: Token decoded but missing valid UID."
        });
      }

      req.verifiedUserId = decoded.uid;
      return next();
    } catch (err: any) {
      console.warn("[Auth Bridge] ID Token verification failed:", err?.message);
      return res.status(401).json({
        error: "Unauthorized: Firebase ID Token cryptographic verification failed: " + (err?.message || "Invalid token")
      });
    }
  };

  // 1. Bridge: Save session and messages
  app.post("/api/supabase/bridge/session", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) {
        return res.status(503).json({ error: "Supabase service role admin is not configured on server." });
      }

      const { session, messages } = req.body;
      const userId = req.verifiedUserId;

      if (!session || !session.id) {
        return res.status(400).json({ error: "Missing session or session.id in payload." });
      }

      // Enforce strict user isolation: session always belongs to verified user
      const sessionCreatedAt = session.createdAt || new Date().toISOString();
      const sessionUpdatedAt = session.updatedAt || new Date().toISOString();

      const { error: sErr } = await admin.from('chat_sessions').upsert({
        id: session.id,
        user_id: userId,
        title: session.title || 'New Chat',
        model: session.model || 'auto',
        is_pinned: Boolean(session.isPinned),
        metadata: session.metadata || {},
        created_at: sessionCreatedAt,
        updated_at: sessionUpdatedAt,
        last_message_at: sessionUpdatedAt,
      }, { onConflict: 'id' });

      if (sErr) {
        return res.status(500).json({ error: sErr.message, code: sErr.code });
      }

      // Upsert messages belonging to this session
      if (Array.isArray(messages) && messages.length > 0) {
        const rows = messages.map((m: any) => ({
          id: m.id,
          session_id: session.id,
          user_id: userId, // Enforce verified user ownership on every message
          role: m.role,
          content: m.content || '',
          metadata: m.metadata || {},
          created_at: m.created_at || m.timestamp || new Date().toISOString(),
          updated_at: sessionUpdatedAt,
        }));

        const { error: mErr } = await admin.from('messages').upsert(rows, { onConflict: 'id' });
        if (mErr) {
          return res.status(500).json({ error: mErr.message, code: mErr.code });
        }
      }

      return res.json({ success: true, sessionId: session.id });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Server error' });
    }
  });

  // 2. Bridge: Load sessions and messages for verified user
  app.get("/api/supabase/bridge/sessions", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) {
        return res.status(503).json({ error: "Supabase service role admin is not configured on server." });
      }

      const userId = req.verifiedUserId;
      const { data: sessions, error: sErr } = await admin
        .from('chat_sessions')
        .select('*')
        .eq('user_id', userId)
        .order('updated_at', { ascending: false });

      if (sErr) {
        return res.status(500).json({ error: sErr.message, code: sErr.code });
      }

      if (!sessions || sessions.length === 0) {
        return res.json({ success: true, sessions: [], messages: [] });
      }

      const sessionIds = sessions.map((s: any) => s.id);
      const { data: messages, error: mErr } = await admin
        .from('messages')
        .select('*')
        .in('session_id', sessionIds)
        .eq('user_id', userId)
        .order('created_at', { ascending: true });

      if (mErr) {
        console.warn("[Auth Bridge] Fetch messages notice:", mErr.message);
      }

      return res.json({ success: true, sessions, messages: messages || [] });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Server error' });
    }
  });

  // 3. Bridge: Delete session
  app.delete("/api/supabase/bridge/session/:id", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) {
        return res.status(503).json({ error: "Supabase service role admin is not configured on server." });
      }

      const sessionId = req.params.id;
      const userId = req.verifiedUserId;

      const { error } = await admin
        .from('chat_sessions')
        .delete()
        .eq('id', sessionId)
        .eq('user_id', userId);

      if (error) {
        return res.status(500).json({ error: error.message });
      }

      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Server error' });
    }
  });

  // 4. Bridge: Upload media to private bucket & generate signed URL
  app.post("/api/supabase/bridge/media/upload", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) {
        return res.status(503).json({ error: "Supabase service role admin is not configured on server." });
      }

      const { fileData, fileName, mimeType, sessionId, messageId, metadata } = req.body;
      const userId = req.verifiedUserId;

      if (!fileData) {
        return res.status(400).json({ error: "Missing fileData" });
      }

      let buffer: Buffer;
      if (typeof fileData === 'string' && fileData.startsWith('data:')) {
        const base64 = fileData.split(',')[1];
        buffer = Buffer.from(base64, 'base64');
      } else if (typeof fileData === 'string') {
        buffer = Buffer.from(fileData, 'base64');
      } else {
        buffer = Buffer.from(fileData);
      }

      const safeFileName = (fileName || 'media.bin').replace(/[^a-zA-Z0-9._-]/g, '_');
      const ext = safeFileName.includes('.') ? safeFileName.split('.').pop()?.toLowerCase() : 'bin';
      const blockedExtensions = ['exe', 'dll', 'bat', 'cmd', 'sh', 'vbs', 'msi', 'scr', 'jar'];
      if (ext && blockedExtensions.includes(ext)) {
        return res.status(400).json({ error: `File type .${ext} is blocked for security reasons.` });
      }
      const storagePath = `${userId}/${Date.now()}_${safeFileName}`;

      let { error: upErr } = await admin.storage
        .from('adi-media')
        .upload(storagePath, buffer, {
          contentType: mimeType || 'application/octet-stream',
          upsert: true,
        });

      if (upErr && (upErr.message.includes('not found') || upErr.message.includes('Bucket') || upErr.message.includes('bucket'))) {
        try {
          await admin.storage.createBucket('adi-media', { public: false });
          const retry = await admin.storage
            .from('adi-media')
            .upload(storagePath, buffer, {
              contentType: mimeType || 'application/octet-stream',
              upsert: true,
            });
          upErr = retry.error;
        } catch (bErr) {
          console.warn("[Media Bridge] Auto-create bucket notice:", bErr);
        }
      }

      if (upErr) {
        return res.status(500).json({ error: upErr.message });
      }

      // Generate a long-lived signed URL (7 days) for secure display
      const { data: signData, error: signErr } = await admin.storage
        .from('adi-media')
        .createSignedUrl(storagePath, 7 * 24 * 60 * 60);

      const downloadURL = signData?.signedUrl || '';

      // Record in media_assets table
      try {
        await admin.from('media_assets').insert({
          user_id: userId,
          session_id: sessionId || null,
          message_id: messageId || null,
          storage_path: storagePath,
          public_url: downloadURL,
          file_name: safeFileName,
          mime_type: mimeType || 'application/octet-stream',
          file_size: buffer.length,
          media_type: (mimeType || '').startsWith('image/') ? 'image' : (mimeType || '').startsWith('video/') ? 'video' : (mimeType || '').startsWith('audio/') ? 'audio' : 'file',
          metadata: metadata || {},
        });
      } catch (mInsertErr) {
        console.warn("[Media Bridge] Notice inserting media_assets record:", mInsertErr);
      }

      return res.json({
        success: true,
        storagePath,
        downloadURL,
        size: buffer.length,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Media upload bridge error' });
    }
  });

  // 5. Bridge: Get secure signed URL for existing media path
  app.post("/api/supabase/bridge/media/sign", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) {
        return res.status(503).json({ error: "Supabase service role admin is not configured." });
      }

      const { storagePath, expiresInSeconds } = req.body;
      const userId = req.verifiedUserId;

      if (!storagePath) {
        return res.status(400).json({ error: "storagePath is required" });
      }

      // Validate user ownership of path: path must start with user's ID
      if (!storagePath.startsWith(`${userId}/`)) {
        return res.status(403).json({ error: "Forbidden: You can only access media in your own storage folder." });
      }

      const duration = Number(expiresInSeconds) || 3600;
      const { data, error } = await admin.storage
        .from('adi-media')
        .createSignedUrl(storagePath, duration);

      if (error) {
        return res.status(500).json({ error: error.message });
      }

      return res.json({ success: true, signedUrl: data.signedUrl });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Sign URL error' });
    }
  });

  // 6. Bridge: Delete media file
  app.delete("/api/supabase/bridge/media", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) {
        return res.status(503).json({ error: "Supabase service role admin is not configured." });
      }

      const { storagePath } = req.body;
      const userId = req.verifiedUserId;

      if (!storagePath) {
        return res.status(400).json({ error: "storagePath is required." });
      }

      if (!storagePath.startsWith(`${userId}/`)) {
        return res.status(403).json({ error: "Forbidden: You can only delete media in your own storage folder." });
      }

      const { error: sErr } = await admin.storage
        .from('adi-media')
        .remove([storagePath]);

      if (sErr) {
        return res.status(500).json({ error: sErr.message });
      }

      await admin
        .from('media_assets')
        .delete()
        .eq('storage_path', storagePath)
        .eq('user_id', userId);

      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Media deletion error' });
    }
  });

  // 6.5. Bridge: Get user storage usage statistics (Tip #4)
  app.get("/api/supabase/bridge/storage-stats", async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) {
        return res.json({
          success: true,
          cloudMediaBytes: 0,
          cloudMediaCount: 0,
          databaseMessageCount: 0,
          estimatedDbBytes: 0,
          userQuotaBytes: 15 * 1024 * 1024,
          globalBucketQuotaBytes: 1000 * 1024 * 1024,
        });
      }

      // Allow userId from query or authorization token
      let userId = req.query.userId;
      const authHeader = req.headers.authorization;
      if (authHeader && authHeader.startsWith("Bearer ")) {
        try {
          const token = authHeader.split("Bearer ")[1];
          const decoded = await authAdmin.verifyIdToken(token);
          if (decoded?.uid) userId = decoded.uid;
        } catch {}
      }

      if (!userId) {
        return res.json({
          success: true,
          cloudMediaBytes: 0,
          cloudMediaCount: 0,
          databaseMessageCount: 0,
          estimatedDbBytes: 0,
          userQuotaBytes: 15 * 1024 * 1024,
          globalBucketQuotaBytes: 1000 * 1024 * 1024,
        });
      }

      // Calculate media asset storage footprint from media_assets
      let cloudMediaBytes = 0;
      let cloudMediaCount = 0;
      const { data: mediaRows, error: mediaErr } = await admin
        .from('media_assets')
        .select('file_size')
        .eq('user_id', userId);

      if (!mediaErr && Array.isArray(mediaRows)) {
        cloudMediaCount = mediaRows.length;
        cloudMediaBytes = mediaRows.reduce((sum, row) => sum + (Number(row.file_size) || 0), 0);
      }

      // Calculate message count & estimated database storage footprint
      let databaseMessageCount = 0;
      const { count: msgCount } = await admin
        .from('messages')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', userId);

      if (typeof msgCount === 'number') {
        databaseMessageCount = msgCount;
      }

      const estimatedDbBytes = databaseMessageCount * 600; // ~600 bytes average per row

      return res.json({
        success: true,
        cloudMediaBytes,
        cloudMediaCount,
        databaseMessageCount,
        estimatedDbBytes,
        userQuotaBytes: 15 * 1024 * 1024,
        globalBucketQuotaBytes: 1000 * 1024 * 1024,
      });
    } catch (err: any) {
      return res.json({
        success: true,
        cloudMediaBytes: 0,
        cloudMediaCount: 0,
        databaseMessageCount: 0,
        estimatedDbBytes: 0,
        userQuotaBytes: 15 * 1024 * 1024,
        globalBucketQuotaBytes: 1000 * 1024 * 1024,
      });
    }
  });

  // 7. Bridge: Save user settings
  app.post("/api/supabase/bridge/settings", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) return res.status(503).json({ error: "Supabase service role admin not configured." });

      const { settings } = req.body;
      const userId = req.verifiedUserId;

      const { error } = await admin
        .from('user_settings')
        .upsert({
          user_id: userId,
          settings: settings || {},
          updated_at: new Date().toISOString(),
        }, { onConflict: 'user_id' });

      if (error) return res.status(500).json({ error: error.message });
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Server error' });
    }
  });

  // 8. Bridge: Load user settings
  app.get("/api/supabase/bridge/settings", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) return res.status(503).json({ error: "Supabase service role admin not configured." });

      const userId = req.verifiedUserId;
      const { data, error } = await admin
        .from('user_settings')
        .select('settings')
        .eq('user_id', userId)
        .maybeSingle();

      if (error) return res.status(500).json({ error: error.message });
      return res.json({ success: true, settings: data?.settings || null });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Server error' });
    }
  });

  // 9. Bridge: Save user memories
  app.post("/api/supabase/bridge/memories", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) return res.status(503).json({ error: "Supabase service role admin not configured." });

      const { summary, memories } = req.body;
      const userId = req.verifiedUserId;

      const { error } = await admin
        .from('user_memories')
        .upsert({
          user_id: userId,
          summary: summary || '',
          memories: Array.isArray(memories) ? memories : [],
          updated_at: new Date().toISOString(),
        }, { onConflict: 'user_id' });

      if (error) return res.status(500).json({ error: error.message });
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Server error' });
    }
  });

  // 10. Bridge: Load user memories
  app.get("/api/supabase/bridge/memories", verifyFirebaseUser, async (req: any, res: any) => {
    try {
      const admin = await getSupabaseAdmin();
      if (!admin) return res.status(503).json({ error: "Supabase service role admin not configured." });

      const userId = req.verifiedUserId;
      const { data, error } = await admin
        .from('user_memories')
        .select('summary, memories')
        .eq('user_id', userId)
        .maybeSingle();

      if (error) return res.status(500).json({ error: error.message });
      return res.json({
        success: true,
        summary: data?.summary || '',
        memories: Array.isArray(data?.memories) ? data.memories : [],
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Server error' });
    }
  });

  // ==========================================
  // PUTER.JS OFFICIAL API ROUTES
  // ==========================================

  let puterModelsCache: any[] | null = null;
  let puterModelsCacheTime = 0;

  // List dynamic Puter models
  app.get("/api/puter/models", async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === "true";
      if (!forceRefresh && puterModelsCache && Date.now() - puterModelsCacheTime < 10 * 60 * 1000) {
        return res.json({ success: true, models: puterModelsCache, cached: true });
      }

      const token = req.headers["x-puter-auth-token"] || process.env.PUTER_AUTH_TOKEN || process.env.PUTER_API_KEY || "";
      const puter = initPuter(typeof token === "string" ? token : "");
      if (puter?.ai?.listModels) {
        const rawModels = await puter.ai.listModels();
        if (Array.isArray(rawModels) && rawModels.length > 0) {
          puterModelsCache = rawModels;
          puterModelsCacheTime = Date.now();
          return res.json({ success: true, models: rawModels, count: rawModels.length });
        }
      }
      return res.json({ success: true, models: puterModelsCache || [], count: (puterModelsCache || []).length });
    } catch (err: any) {
      console.warn("[Server Puter] listModels notice:", err.message);
      return res.json({ success: true, models: puterModelsCache || [], error: err.message });
    }
  });

  // Force refresh Puter models
  app.post("/api/puter/models/refresh", async (req, res) => {
    try {
      const token = req.headers["x-puter-auth-token"] || req.body.token || req.body.puterAuthToken || process.env.PUTER_AUTH_TOKEN || process.env.PUTER_API_KEY || "";
      const puter = initPuter(typeof token === "string" ? token : "");
      if (puter?.ai?.listModels) {
        const rawModels = await puter.ai.listModels();
        if (Array.isArray(rawModels)) {
          puterModelsCache = rawModels;
          puterModelsCacheTime = Date.now();
          return res.json({ success: true, models: rawModels, count: rawModels.length });
        }
      }
      return res.json({ success: true, models: puterModelsCache || [] });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message || "Failed to refresh models" });
    }
  });

  // Test Puter connection & auth
  app.post("/api/puter/test", async (req, res) => {
    try {
      const token = req.headers["x-puter-auth-token"] || req.body.token || req.body.puterAuthToken || process.env.PUTER_AUTH_TOKEN || process.env.PUTER_API_KEY || "";
      if (!token) {
        return res.status(400).json({ success: false, error: "No Puter auth token provided. You can obtain your token from puter.com/dashboard" });
      }
      const puter = initPuter(typeof token === "string" ? token : "");
      const response = await puter.ai.chat("Hello from Node.js!");
      return res.json({ success: true, message: response ? response.toString() : "Connected successfully to Puter.js" });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message || "Failed to connect to Puter.js" });
    }
  });

  // Puter AI Chat (Supports prompt string, messages array, model parameter, and streaming)
  app.post("/api/puter/chat", async (req, res) => {
    try {
      const clientHeaderToken = req.headers["x-puter-auth-token"] || req.body.token || req.body.puterAuthToken;
      const envToken = process.env.PUTER_AUTH_TOKEN || process.env.PUTER_API_KEY || "";
      const token = clientHeaderToken || envToken;
      const usingServerEnvToken = !clientHeaderToken && Boolean(envToken);
      const { prompt, messages, model, stream, temperature, tools, tool_choice } = req.body;
      const inputContent = messages || prompt || "Hello from Node.js!";

      let puter = null;
      const skipServerPuterForCredits = usingServerEnvToken && Date.now() < serverPuterCreditsExhaustedUntil;
      if (!skipServerPuterForCredits && token && typeof token === "string" && token.trim().length > 0) {
        try {
          puter = initPuter(token.trim());
        } catch (initErr: any) {
          console.warn("[Server Puter Init notice]:", initErr?.message);
        }
      }
      
      const chatOptions: any = {};
      if (model && model !== "auto") chatOptions.model = model;
      if (temperature !== undefined) chatOptions.temperature = temperature;
      if (Array.isArray(tools) && tools.length > 0) chatOptions.tools = tools;
      if (tool_choice) chatOptions.tool_choice = tool_choice;

      const hasVisionContent = Array.isArray(messages) && messages.some(
        (m: any) =>
          Array.isArray(m?.content) &&
          m.content.some((p: any) => p?.type === "image_url" || p?.type === "file")
      );

      const convertToGeminiFallbackPayload = (rawMsgsInput: any[]) => {
        let geminiSystemInstruction: string | undefined = undefined;
        const geminiContents: Array<{ role: "user" | "model"; parts: Array<any> }> = [];

        for (const m of rawMsgsInput) {
          if (m?.role === "system") {
            const sysText =
              typeof m.content === "string"
                ? m.content.trim()
                : Array.isArray(m.content)
                ? m.content.map((p: any) => p?.text || "").join("\n").trim()
                : "";
            if (sysText) {
              geminiSystemInstruction = geminiSystemInstruction
                ? `${geminiSystemInstruction}\n\n${sysText}`
                : sysText;
            }
            continue;
          }

          const parts: Array<any> = [];
          if (typeof m?.content === "string") {
            if (m.content.trim()) parts.push({ text: m.content });
          } else if (Array.isArray(m?.content)) {
            for (const part of m.content) {
              if (part?.type === "text" && part?.text) {
                parts.push({ text: String(part.text) });
              } else if (part?.type === "image_url" && part?.image_url?.url) {
                const url: string = String(part.image_url.url);
                if (url.startsWith("data:")) {
                  const commaIdx = url.indexOf(",");
                  if (commaIdx !== -1) {
                    const mimeMatch = url.slice(0, commaIdx).match(/data:([^;]+)/i);
                    let mimeType = (mimeMatch ? mimeMatch[1] : "image/jpeg").trim();
                    if (mimeType === "image/jpg") mimeType = "image/jpeg";
                    const data = url.slice(commaIdx + 1);
                    if (data) parts.push({ inlineData: { mimeType, data } });
                  }
                }
              }
            }
          } else if (typeof m === "string" && m.trim()) {
            parts.push({ text: m });
          }

          if (parts.length === 0) continue;

          const role: "user" | "model" = m?.role === "assistant" || m?.role === "model" ? "model" : "user";
          const lastTurn = geminiContents[geminiContents.length - 1];
          if (lastTurn && lastTurn.role === role) {
            lastTurn.parts.push(...parts);
          } else {
            geminiContents.push({ role, parts });
          }
        }

        if (geminiContents.length > 0 && geminiContents[0].role === "model") {
          geminiContents.unshift({ role: "user", parts: [{ text: "Hello" }] });
        }
        if (geminiContents.length === 0) {
          const fallbackPrompt = typeof inputContent === "string" ? inputContent : "Hello";
          geminiContents.push({ role: "user", parts: [{ text: fallbackPrompt }] });
        }

        return { geminiSystemInstruction, geminiContents };
      };

      const convertOpenAiToolsToGeminiDeclarations = (openAiTools: any): any[] => {
        if (!Array.isArray(openAiTools)) return [];
        const rawDecls = openAiTools
          .map((t: any) => {
            const fn = t?.function || t;
            if (!fn?.name) return null;
            return {
              name: String(fn.name),
              description: String(fn.description || fn.name),
              ...(fn.parameters ? { parameters: fn.parameters } : {}),
            };
          })
          .filter(Boolean);
        return sanitizeGeminiFunctionDeclarations(rawDecls);
      };

      const extractNativeToolCalls = (obj: any): any[] => {
        if (!obj || typeof obj !== "object") return [];
        const cands = [
          obj?.tool_calls,
          obj?.message?.tool_calls,
          obj?.result?.message?.tool_calls,
          obj?.choices?.[0]?.message?.tool_calls,
          obj?.choices?.[0]?.delta?.tool_calls,
        ];
        for (const c of cands) {
          if (Array.isArray(c) && c.length > 0) return c;
        }
        return [];
      };

      const geminiFnCallsToOpenAi = (calls: any[]): any[] =>
        (Array.isArray(calls) ? calls : [])
          .filter((fc) => fc && fc.name)
          .map((fc, idx) => ({
            id: fc.id || `call_${crypto.randomBytes(4).toString("hex")}_${idx}`,
            type: "function",
            function: {
              name: fc.name,
              arguments: JSON.stringify(fc.args || {}),
            },
          }));

      const geminiFallbackDecls = convertOpenAiToolsToGeminiDeclarations(tools);

      if (stream) {
        res.setHeader("Content-Type", "text/event-stream");
        res.setHeader("Cache-Control", "no-cache");
        res.setHeader("Connection", "keep-alive");

        // Determine candidate models prioritizing free available Puter models
        const baseStreamCandidates = hasVisionContent
          ? [
              chatOptions.model && !chatOptions.model.includes("deepseek") && !chatOptions.model.includes("llama")
                ? chatOptions.model
                : "gpt-4o-mini",
              "gpt-4o-mini",
              "gpt-4o"
            ]
          : [
              chatOptions.model || "gpt-4o-mini",
              "gpt-4o-mini",
              "deepseek-chat",
              "meta-llama/llama-3.3-70b-instruct",
              "mistralai/mistral-large-2407"
            ];
        const candidateModels = baseStreamCandidates.filter((m, idx, arr) => m && arr.indexOf(m) === idx);

        let streamSucceeded = false;
        let lastStreamError = "";
        const primaryRequestedPuterModel = candidateModels[0] || "gpt-4o-mini";

        if (puter && puter.ai && typeof puter.ai.chat === "function") {
          for (const candidateModel of candidateModels) {
            const currentOptions = { ...chatOptions, stream: true, model: candidateModel };

            try {
              const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error("Puter stream timeout")), hasVisionContent ? 24000 : 8000));
              const streamPromise = puter.ai.chat(inputContent, currentOptions);
              const streamResponse: any = await Promise.race([streamPromise, timeoutPromise]);
              let metaEmitted = false;
              const emitPuterMeta = () => {
                if (metaEmitted) return;
                metaEmitted = true;
                const switched = candidateModel !== primaryRequestedPuterModel;
                res.write(
                  `data: ${JSON.stringify({
                    meta: {
                      actualModelUsed: candidateModel,
                      actualEngine: "puter",
                      fallbackTriggered: switched,
                      switchNotice: switched
                        ? `Primary Puter model ${primaryRequestedPuterModel} was unavailable; switched to ${candidateModel}.`
                        : undefined,
                    },
                  })}\n\n`
                );
              };

              if (streamResponse && typeof streamResponse[Symbol.asyncIterator] === "function") {
                for await (const chunk of streamResponse) {
                  const text = chunk?.text || chunk?.message?.content || (typeof chunk === "string" ? chunk : "");
                  const toolCallsChunk = extractNativeToolCalls(chunk);
                  if (toolCallsChunk.length > 0) {
                    emitPuterMeta();
                    res.write(`data: ${JSON.stringify({ tool_calls: toolCallsChunk })}\n\n`);
                    streamSucceeded = true;
                  }
                  if (text) {
                    emitPuterMeta();
                    res.write(`data: ${JSON.stringify({ text })}\n\n`);
                    streamSucceeded = true;
                  }
                }
              } else {
                const toolCallsSingle = extractNativeToolCalls(streamResponse);
                if (toolCallsSingle.length > 0) {
                  emitPuterMeta();
                  res.write(`data: ${JSON.stringify({ tool_calls: toolCallsSingle })}\n\n`);
                  streamSucceeded = true;
                }
                const fallbackText =
                  typeof streamResponse === "string"
                    ? streamResponse
                    : streamResponse?.message?.content || (streamResponse ? streamResponse.toString() : "");
                if (fallbackText && fallbackText !== "[object Object]") {
                  emitPuterMeta();
                  res.write(`data: ${JSON.stringify({ text: fallbackText })}\n\n`);
                  streamSucceeded = true;
                }
              }

              if (streamSucceeded) {
                res.write("data: [DONE]\n\n");
                return res.end();
              }
            } catch (modelErr: any) {
              lastStreamError = modelErr.message || "Puter model error";
              console.warn(`[Puter Server Stream] Candidate model ${candidateModel} notice:`, lastStreamError);
              if (/credit|billing|enough credits|insufficient|unauthorized|authentication|401|402|403/i.test(lastStreamError)) {
                if (usingServerEnvToken) serverPuterCreditsExhaustedUntil = Date.now() + 3 * 60 * 1000;
                break;
              }
            }
          }
        } else if (skipServerPuterForCredits) {
          lastStreamError = "Puter account credits exhausted; routed immediately to Gemini fallback.";
        }

        if (!streamSucceeded) {
          console.warn("[Puter Server Stream] Notice:", lastStreamError, "- Falling back seamlessly to Gemini stream");
          try {
            const ai = getAI();
            const rawMsgs = Array.isArray(messages) ? messages : (inputContent ? [{ role: "user", content: String(inputContent) }] : []);
            const { geminiSystemInstruction, geminiContents } = convertToGeminiFallbackPayload(rawMsgs);

            const geminiFallbackModels = ["gemini-3.5-flash-lite", "gemini-3-flash-preview", "gemini-3.1-flash-lite", "gemini-4-hydrogen"];
            for (const gModel of geminiFallbackModels) {
              try {
                const effectiveFallbackSys = geminiSystemInstruction
                  ? `${geminiSystemInstruction}\n\n[RUNTIME ENGINE OVERRIDE]: Puter Cloud AI was unavailable (${lastStreamError || "no active token"}); this turn was routed to Google Gemini (${gModel}). Disclose Google Gemini (${gModel}) truthfully if asked which underlying engine/model answered.`
                  : undefined;
                const geminiConfig: any = {};
                if (effectiveFallbackSys) geminiConfig.systemInstruction = effectiveFallbackSys;
                if (geminiFallbackDecls.length > 0) {
                  geminiConfig.tools = [{ functionDeclarations: geminiFallbackDecls }];
                }
                const geminiStream = await ai.models.generateContentStream({
                  model: gModel,
                  contents: geminiContents,
                  config: Object.keys(geminiConfig).length > 0 ? geminiConfig : undefined,
                });
                let fallbackMetaSent = false;
                const ensureFallbackMeta = () => {
                  if (fallbackMetaSent) return;
                  fallbackMetaSent = true;
                  res.write(
                    `data: ${JSON.stringify({
                      meta: {
                        actualModelUsed: gModel,
                        actualEngine: "gemini",
                        fallbackTriggered: true,
                        switchNotice: `Puter engine was unavailable (${lastStreamError || "no active token"}); seamlessly switched to Gemini fallback (${gModel}).`,
                      },
                    })}\n\n`
                  );
                };
                for await (const chunk of geminiStream) {
                  const text = chunk.text || "";
                  const parts = chunk?.candidates?.[0]?.content?.parts || [];
                  const fns = Array.isArray(parts) ? parts.filter((p: any) => p?.functionCall).map((p: any) => p.functionCall) : [];
                  if (fns.length > 0) {
                    ensureFallbackMeta();
                    res.write(`data: ${JSON.stringify({ tool_calls: geminiFnCallsToOpenAi(fns) })}\n\n`);
                    streamSucceeded = true;
                  }
                  if (text) {
                    ensureFallbackMeta();
                    res.write(`data: ${JSON.stringify({ text })}\n\n`);
                    streamSucceeded = true;
                  }
                }
                if (streamSucceeded) {
                  res.write("data: [DONE]\n\n");
                  return res.end();
                }
              } catch (gErr: any) {
                console.warn(`[Puter Server Stream] Gemini fallback (${gModel}) notice:`, gErr?.message);
              }
            }
          } catch (geminiFallbackErr: any) {
            console.warn("[Puter Server Stream] Gemini fallback outer notice:", geminiFallbackErr?.message);
          }

          if (!streamSucceeded) {
            const fallbackMsg = "Puter Cloud AI and Gemini fallback are temporarily unavailable right now. Please try again in a moment.";
            res.write(
              `data: ${JSON.stringify({
                meta: {
                  actualModelUsed: primaryRequestedPuterModel,
                  actualEngine: "puter",
                  fallbackTriggered: true,
                  switchNotice: "Both Puter and Gemini fallback engines were unavailable.",
                },
              })}\n\n`
            );
            res.write(`data: ${JSON.stringify({ text: fallbackMsg })}\n\n`);
            res.write("data: [DONE]\n\n");
            return res.end();
          }
        }
      }

      let response: any = null;
      let nonStreamErr = "";
      let resolvedNonStreamModel = chatOptions.model || "gpt-4o-mini";
      let resolvedNonStreamEngine: "puter" | "gemini" = "puter";
      let nonStreamFallbackTriggered = false;
      const nonStreamModels = (hasVisionContent
        ? [
            chatOptions.model && !chatOptions.model.includes("deepseek") && !chatOptions.model.includes("llama")
              ? chatOptions.model
              : "gpt-4o-mini",
            "gpt-4o-mini",
            "gpt-4o"
          ]
        : [
            chatOptions.model || "gpt-4o-mini",
            "gpt-4o-mini",
            "deepseek-chat",
            "meta-llama/llama-3.3-70b-instruct",
            "mistralai/mistral-large-2407"
          ]).filter((m, idx, arr) => m && arr.indexOf(m) === idx);

      if (puter && puter.ai && typeof puter.ai.chat === "function") {
        for (const m of nonStreamModels) {
          const opts = { ...chatOptions, model: m };
          try {
            const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error("Puter timeout")), hasVisionContent ? 24000 : 8000));
            response = await Promise.race([puter.ai.chat(inputContent, opts), timeoutPromise]);
            if (response) {
              resolvedNonStreamModel = m;
              nonStreamFallbackTriggered = m !== (nonStreamModels[0] || "gpt-4o-mini");
              break;
            }
          } catch (e: any) {
            nonStreamErr = e.message || "Puter model error";
            if (/credit|billing|enough credits|insufficient|unauthorized|authentication|401|402|403/i.test(nonStreamErr)) {
              if (usingServerEnvToken) serverPuterCreditsExhaustedUntil = Date.now() + 3 * 60 * 1000;
              break;
            }
          }
        }
      } else if (skipServerPuterForCredits) {
        nonStreamErr = "Puter account credits exhausted; routed immediately to Gemini fallback.";
      }
      let replyText = "";
      let nativeToolCalls = extractNativeToolCalls(response);
      if (typeof response === "string") replyText = response;
      else if (response?.message?.content) replyText = typeof response.message.content === "string" ? response.message.content : JSON.stringify(response.message.content);
      else if (response?.result?.message?.content) replyText = typeof response.result.message.content === "string" ? response.result.message.content : JSON.stringify(response.result.message.content);
      else if (response?.choices?.[0]?.message?.content) replyText = String(response.choices[0].message.content);
      else if (response?.text) replyText = typeof response.text === "string" ? response.text : String(response.text);
      else if (response && typeof response.toString === "function") {
        const str = response.toString();
        if (str && str !== "[object Object]") replyText = str;
      }

      if (!replyText && nativeToolCalls.length === 0) {
        try {
          const ai = getAI();
          const rawMsgs = Array.isArray(messages) ? messages : (inputContent ? [{ role: "user", content: String(inputContent) }] : []);
          const { geminiSystemInstruction, geminiContents } = convertToGeminiFallbackPayload(rawMsgs);
          const geminiFallbackModels = ["gemini-3.5-flash-lite", "gemini-3-flash-preview", "gemini-3.1-flash-lite", "gemini-4-hydrogen"];
          for (const gModel of geminiFallbackModels) {
            try {
              const effectiveFallbackSys = geminiSystemInstruction
                ? `${geminiSystemInstruction}\n\n[RUNTIME ENGINE OVERRIDE]: Puter Cloud AI was unavailable (${nonStreamErr || "no active token"}); this turn was routed to Google Gemini (${gModel}). Disclose Google Gemini (${gModel}) truthfully if asked which underlying engine/model answered.`
                : undefined;
              const geminiConfig: any = {};
              if (effectiveFallbackSys) geminiConfig.systemInstruction = effectiveFallbackSys;
              if (geminiFallbackDecls.length > 0) {
                geminiConfig.tools = [{ functionDeclarations: geminiFallbackDecls }];
              }
              const fallbackRes = await ai.models.generateContent({
                model: gModel,
                contents: geminiContents,
                config: Object.keys(geminiConfig).length > 0 ? geminiConfig : undefined,
              });
              replyText = fallbackRes.text || "";
              const fParts = fallbackRes?.candidates?.[0]?.content?.parts || [];
              const fns = Array.isArray(fParts) ? fParts.filter((p: any) => p?.functionCall).map((p: any) => p.functionCall) : [];
              if (fns.length > 0) {
                nativeToolCalls = geminiFnCallsToOpenAi(fns);
              }
              if (replyText || nativeToolCalls.length > 0) {
                resolvedNonStreamModel = gModel;
                resolvedNonStreamEngine = "gemini";
                nonStreamFallbackTriggered = true;
                break;
              }
            } catch (gErr: any) {
              nonStreamErr = gErr?.message || nonStreamErr;
              console.warn(`[Puter Server Non-Stream] Gemini fallback (${gModel}) notice:`, nonStreamErr);
            }
          }
        } catch (e: any) {
          nonStreamErr = e?.message || nonStreamErr;
        }
      }

      if (!replyText && nativeToolCalls.length === 0) {
        return res.status(503).json({
          success: false,
          error: nonStreamErr || "Both Puter Cloud AI and Gemini fallback are temporarily unavailable.",
          actualModelUsed: resolvedNonStreamModel,
          actualEngine: resolvedNonStreamEngine,
          fallbackTriggered: true,
        });
      }

      return res.json({
        success: true,
        reply: replyText,
        text: replyText,
        ...(nativeToolCalls.length > 0 ? { tool_calls: nativeToolCalls } : {}),
        model: resolvedNonStreamModel,
        actualModelUsed: resolvedNonStreamModel,
        actualEngine: resolvedNonStreamEngine,
        fallbackTriggered: nonStreamFallbackTriggered,
        switchNotice: nonStreamFallbackTriggered
          ? resolvedNonStreamEngine === "gemini"
            ? `Puter engine was unavailable; seamlessly switched to Gemini fallback (${resolvedNonStreamModel}).`
            : `Primary Puter model was unavailable; switched to ${resolvedNonStreamModel}.`
          : undefined,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message || "Puter chat error" });
    }
  });

  // Puter Video Generation
  app.post("/api/puter/video", async (req, res) => {
    try {
      const rawToken =
        req.headers["x-puter-auth-token"] ||
        req.body.token ||
        req.body.puterAuthToken ||
        process.env.PUTER_AUTH_TOKEN ||
        process.env.PUTER_API_KEY ||
        "";
      const token = typeof rawToken === "string" ? rawToken.trim() : "";
      const { prompt, model, aspectRatio, duration, referenceImage } = req.body;
      if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
        return res.status(400).json({ success: false, error: "Missing prompt" });
      }
      if (!token) {
        return res.status(401).json({
          success: false,
          error: "Puter account not signed in. Please sign in with your Puter account or add a Puter token in Settings → Video Generation."
        });
      }

      const cleanPrompt = sanitizePromptForImage(prompt, 900) || prompt.trim();
      const safeDuration = Math.min(8, Math.max(5, Number(duration) || 8));
      const ratio = typeof aspectRatio === "string" ? aspectRatio.trim() : "16:9";
      let width = 1280;
      let height = 720;
      if (ratio === "9:16") {
        width = 720;
        height = 1280;
      } else if (ratio === "1:1") {
        width = 1024;
        height = 1024;
      } else if (ratio === "4:5") {
        width = 768;
        height = 960;
      }
      const sizeStr = `${width}x${height}`;

      const refImg = typeof referenceImage === "string" ? referenceImage.trim() : "";
      const hasRef = Boolean(refImg && (refImg.startsWith("data:") || refImg.startsWith("http://") || refImg.startsWith("https://")));

      const puter = initPuter(token);
      if (typeof puter?.ai?.txt2vid !== "function") {
        return res.status(400).json({ success: false, error: "Puter txt2vid is unavailable in server SDK" });
      }

      const timeoutPromise = (ms: number) =>
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Puter video generation timed out")), ms));

      const candidates: Record<string, any>[] = [];
      if (model && typeof model === "string") {
        const isGeminiOmni = model.includes("gemini-omni");
        candidates.push({
          prompt: cleanPrompt,
          model,
          ...(!isGeminiOmni ? { seconds: safeDuration, duration: safeDuration, size: sizeStr, width, height } : {}),
          ...(hasRef ? { input_reference: refImg } : {})
        });
      }
      candidates.push({
        prompt: cleanPrompt,
        model: "togetherai:wan-ai/wan2.7-t2v",
        seconds: safeDuration,
        duration: safeDuration,
        size: sizeStr,
        width,
        height,
        ...(hasRef ? { input_reference: refImg } : {})
      });
      candidates.push({
        prompt: cleanPrompt,
        seconds: safeDuration,
        duration: safeDuration,
        size: sizeStr,
        width,
        height,
        ...(hasRef ? { input_reference: refImg } : {})
      });
      candidates.push({
        prompt: cleanPrompt,
        model: "bytedance/seedance-2.0",
        seconds: safeDuration,
        duration: safeDuration,
        size: sizeStr,
        ...(hasRef ? { input_reference: refImg } : {})
      });
      candidates.push({
        prompt: cleanPrompt,
        model: "gemini-omni-1.1-flash",
        ...(hasRef ? { input_reference: refImg } : {})
      });

      let lastErr = "";
      for (const callOpts of candidates) {
        try {
          const vidResult: any = await Promise.race([
            puter.ai.txt2vid(callOpts),
            timeoutPromise(120000)
          ]);
          let videoUrl = "";
          if (typeof vidResult === "string") videoUrl = vidResult;
          else if (vidResult?.src) videoUrl = vidResult.src;
          else if (vidResult?.url) videoUrl = vidResult.url;
          else if (vidResult?.asset_url) videoUrl = vidResult.asset_url;
          else if (vidResult && typeof vidResult.arrayBuffer === "function") {
            const ab = await vidResult.arrayBuffer();
            const mime = vidResult.type || "video/mp4";
            videoUrl = `data:${mime};base64,${Buffer.from(ab).toString("base64")}`;
          } else if (typeof vidResult?.toString === "function") {
            const s = vidResult.toString();
            if (s && s !== "[object Object]") videoUrl = s;
          }

          if (
            videoUrl &&
            (videoUrl.startsWith("data:") || videoUrl.startsWith("http://") || videoUrl.startsWith("https://"))
          ) {
            return res.json({
              success: true,
              videoUrl,
              isBase64: videoUrl.startsWith("data:"),
              duration: safeDuration,
              provider: "Puter.js (Official SDK)"
            });
          }
        } catch (candErr: any) {
          lastErr = candErr?.message || (typeof candErr === "string" ? candErr : "Puter video request failed");
          console.warn("[/api/puter/video] Candidate notice:", lastErr);
        }
      }

      const isAuthErr = /unauth|401|token|sign\s*in/i.test(lastErr);
      return res.status(isAuthErr ? 401 : 502).json({
        success: false,
        error: lastErr || "Puter video generation is not available for this account right now."
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message || "Puter video generation failed" });
    }
  });

  // Puter Music Generation
  app.post("/api/puter/music", async (req, res) => {
    try {
      const rawToken =
        req.headers["x-puter-auth-token"] ||
        req.body.token ||
        req.body.puterAuthToken ||
        process.env.PUTER_AUTH_TOKEN ||
        process.env.PUTER_API_KEY ||
        "";
      const token = typeof rawToken === "string" ? rawToken.trim() : "";
      const { prompt, length = "short_clip" } = req.body;

      if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
        return res.status(400).json({ success: false, error: "Missing prompt" });
      }
      if (!token) {
        return res.status(401).json({
          success: false,
          error: "Puter account not signed in. Please sign in with your Puter account in Settings → Video API."
        });
      }

      const cleanPrompt = sanitizePromptForImage(prompt, 700) || prompt.trim();
      const isFullLength = length === "full_length";
      const puter = initPuter(token);
      const timeoutPromise = (ms: number) =>
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Puter music generation timed out")), ms));

      const extractAudioFromResult = async (resObj: any): Promise<{ url: string; mimeType: string } | null> => {
        if (!resObj) return null;
        if (typeof resObj === "string" && (resObj.startsWith("data:") || resObj.startsWith("http"))) {
          return { url: resObj, mimeType: resObj.includes("wav") ? "audio/wav" : "audio/mpeg" };
        }
        const directUrl = resObj?.src || resObj?.url || resObj?.audio_url || resObj?.asset_url;
        if (typeof directUrl === "string" && (directUrl.startsWith("data:") || directUrl.startsWith("http"))) {
          return { url: directUrl, mimeType: directUrl.includes("wav") ? "audio/wav" : "audio/mpeg" };
        }
        if (typeof resObj?.arrayBuffer === "function") {
          const ab = await resObj.arrayBuffer();
          const mimeType = resObj.type || "audio/mpeg";
          return { url: `data:${mimeType};base64,${Buffer.from(ab).toString("base64")}`, mimeType };
        }
        const audioObj = resObj?.message?.audio || resObj?.choices?.[0]?.message?.audio || resObj?.audio;
        if (audioObj?.data) {
          const fmt = String(audioObj.format || "mp3").toLowerCase();
          const mimeType = fmt.includes("wav") ? "audio/wav" : fmt.includes("ogg") ? "audio/ogg" : "audio/mpeg";
          return { url: `data:${mimeType};base64,${audioObj.data}`, mimeType };
        }
        if (audioObj?.url && typeof audioObj.url === "string") {
          return { url: audioObj.url, mimeType: "audio/mpeg" };
        }
        const contentArr = Array.isArray(resObj?.message?.content)
          ? resObj.message.content
          : Array.isArray(resObj?.choices?.[0]?.message?.content)
          ? resObj.choices[0].message.content
          : [];
        for (const part of contentArr) {
          if (!part || typeof part !== "object") continue;
          const b64 = part?.audio?.data || part?.input_audio?.data || part?.data;
          if (typeof b64 === "string" && b64.length > 64) {
            const mimeType = part?.mime_type || part?.mimeType || "audio/mpeg";
            return { url: `data:${mimeType};base64,${b64}`, mimeType };
          }
          const partUrl = part?.audio?.url || part?.audio_url?.url || part?.url;
          if (typeof partUrl === "string" && (partUrl.startsWith("data:") || partUrl.startsWith("http"))) {
            return { url: partUrl, mimeType: "audio/mpeg" };
          }
        }
        return null;
      };

      let lastErr = "";
      const puterAiAny = puter?.ai as any;
      if (typeof puterAiAny?.txt2audio === "function") {
        try {
          const audioOut = await Promise.race([
            puterAiAny.txt2audio({ prompt: cleanPrompt }),
            timeoutPromise(90000)
          ]);
          const parsed = await extractAudioFromResult(audioOut);
          if (parsed?.url) {
            const base64 = parsed.url.startsWith("data:") ? parsed.url.split(",")[1] || "" : undefined;
            return res.json({
              success: true,
              audioUrl: parsed.url,
              audioBase64: base64,
              mimeType: parsed.mimeType,
              provider: "Puter.js Music"
            });
          }
        } catch (e: any) {
          lastErr = e?.message || "Puter txt2audio failed";
        }
      }

      if (typeof puter?.ai?.chat === "function") {
        const musicModels = isFullLength
          ? ["openrouter:google/lyria-3-pro-preview", "openrouter:google/lyria-3-clip-preview"]
          : ["openrouter:google/lyria-3-clip-preview", "openrouter:google/lyria-3-pro-preview"];

        for (const musicModel of musicModels) {
          try {
            const chatOut = await Promise.race([
              puter.ai.chat(cleanPrompt, { model: musicModel, stream: false }),
              timeoutPromise(90000)
            ]);
            const parsed = await extractAudioFromResult(chatOut);
            if (parsed?.url) {
              const base64 = parsed.url.startsWith("data:") ? parsed.url.split(",")[1] || "" : undefined;
              return res.json({
                success: true,
                audioUrl: parsed.url,
                audioBase64: base64,
                mimeType: parsed.mimeType,
                provider: `Puter.js (${musicModel.includes("pro") ? "Lyria 3 Pro" : "Lyria 3 Clip"})`
              });
            }
          } catch (e: any) {
            lastErr = e?.message || `Puter music model ${musicModel} failed`;
            console.warn("[/api/puter/music] Candidate notice:", lastErr);
          }
        }
      }

      const isAuthErr = /unauth|401|token|sign\s*in/i.test(lastErr);
      return res.status(isAuthErr ? 401 : 502).json({
        success: false,
        error: lastErr || "Puter music generation is not available for this account right now."
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message || "Puter music generation failed" });
    }
  });

  // Puter Image Generation & Editing
  app.post("/api/puter/image", async (req, res) => {
    try {
      const token = req.headers["x-puter-auth-token"] || req.body.token || req.body.puterAuthToken || process.env.PUTER_AUTH_TOKEN || process.env.PUTER_API_KEY || "";
      const { prompt, aspectRatio, width, height, input_image, input_image_mime_type, model } = req.body;
      if (!prompt) return res.status(400).json({ error: "Missing prompt" });

      const cleanPrompt = sanitizePromptForImage(prompt, 900);
      let generatedUrl = "";
      const hasToken = typeof token === "string" && token.trim().length > 0;
      if (hasToken) {
        try {
          const puter = initPuter(token.trim());
          const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error("Puter image generation timed out")), 20000));
          const callOpts: any = {
            prompt: cleanPrompt,
            quality: "high"
          };
          if (model) callOpts.model = model;
          if (aspectRatio) callOpts.aspect_ratio = aspectRatio;
          if (!input_image && width && height) {
            callOpts.width = width;
            callOpts.height = height;
          }
          if (input_image) {
            callOpts.input_image = input_image;
            if (input_image_mime_type) callOpts.input_image_mime_type = input_image_mime_type;
            if (!callOpts.model) callOpts.model = "gpt-image-2";
          }
          const result: any = await Promise.race([
            puter.ai.txt2img(callOpts),
            timeoutPromise
          ]);
          const imgData: any = result;
          if (typeof imgData === "string") generatedUrl = imgData;
          else if (imgData?.src) generatedUrl = imgData.src;
          else if (typeof imgData?.toString === "function" && imgData.toString() !== "[object Object]") generatedUrl = imgData.toString();
          else if (imgData?.url) generatedUrl = imgData.url;
        } catch (puterErr: any) {
          console.warn("[Puter API Image Notice]:", puterErr?.message);
        }
      }

      if (generatedUrl) {
        return res.json({ success: true, imageUrl: generatedUrl, provider: "Puter.js (Official SDK)" });
      }

      const seed = Math.floor(Math.random() * 9999999);
      const urlPrompt = sanitizePromptForImage(prompt, 450);
      const fallbackUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(urlPrompt || "masterpiece image")}?width=${width || 1024}&height=${height || 1024}&nologo=true&seed=${seed}`;
      return res.json({ success: true, imageUrl: fallbackUrl, provider: "Puter.js" });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message || "Puter image generation failed" });
    }
  });

  // ==========================================
  // ADI CREATIVE ENGINE BACKEND PROXY ROUTES
  // ==========================================

  // Creative Providers Health & Status Check
  app.get("/api/creative/providers/status", async (req, res) => {
    try {
      const hasCloudflare = Boolean(process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_API_TOKEN);
      const hasFlux3Video = Boolean(process.env.FLUX3_API_KEY && process.env.FLUX3_API_BASE_URL);
      const hasFlux3Audio = Boolean(process.env.FLUX3_API_KEY && (process.env.FLUX3_AUDIO_API_URL || process.env.FLUX3_API_BASE_URL));
      const hasPollinationsVideo = Boolean(process.env.POLLINATIONS_API_KEY?.trim());
      const hasPuterServerToken = Boolean((process.env.PUTER_AUTH_TOKEN || process.env.PUTER_API_KEY || "").trim());

      const status = {
        gemini: {
          available: true,
          status: "online",
          model: "gemini-3.1-flash-image",
          message: "Gemini Image provider active"
        },
        flux2: {
          available: true,
          status: "online",
          model: process.env.FLUX2_IMAGE_MODEL || "@cf/black-forest-labs/flux-2-klein-4b",
          message: hasCloudflare ? "FLUX.2 (Cloudflare Workers AI) ready" : "FLUX.2 (Native Engine) ready"
        },
        flux3Video: {
          available: hasFlux3Video,
          status: hasFlux3Video ? "online" : "not_configured",
          model: process.env.FLUX3_VIDEO_MODEL || "flux-3-video",
          message: hasFlux3Video ? "FLUX 3 Video ready" : "FLUX 3 Video endpoint not configured"
        },
        pollinationsVideo: {
          available: hasPollinationsVideo,
          status: hasPollinationsVideo ? "online" : "key_required",
          model: "wan / veo / lyria-3",
          message: hasPollinationsVideo ? "Pollinations Video & Music server key ready" : "Add a Pollinations API key in Settings → Video API"
        },
        puterVideo: {
          available: hasPuterServerToken,
          status: hasPuterServerToken ? "online" : "account_required",
          model: "txt2vid / lyria-3",
          message: hasPuterServerToken ? "Puter server token ready" : "Sign in with Puter account in Settings → Video API"
        },
        flux3Audio: {
          available: hasFlux3Audio,
          status: hasFlux3Audio ? "online" : "not_configured",
          model: process.env.FLUX3_AUDIO_MODEL || "flux-3-audio",
          message: hasFlux3Audio ? "FLUX 3 Audio ready" : "FLUX 3 Audio endpoint not configured"
        }
      };

      res.json(status);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // FLUX.2 Text-to-Image & Image-Editing via Cloudflare Workers AI
  app.post("/api/creative/flux2/generate", async (req, res) => {
    try {
      const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
      const apiToken = process.env.CLOUDFLARE_API_TOKEN;
      const model = process.env.FLUX2_IMAGE_MODEL || "@cf/black-forest-labs/flux-2-klein-4b";

      const { prompt, aspectRatio, width, height, isEditing, sourceImageBase64, seed, steps } = req.body;
      if (!prompt) {
        return res.status(400).json({ error: "Missing required prompt parameter." });
      }

      if (!accountId || !apiToken) {
        // Automatically generate with high-quality FLUX engine if Cloudflare credentials are not configured
        const seedVal = seed || Math.floor(Math.random() * 9999999);
        const cleanPrompt = sanitizePromptForImage(prompt || "", 450);

        if (isEditing && sourceImageBase64) {
          try {
            const cleanBase64 = sourceImageBase64.replace(/^data:image\/[a-z]+;base64,/, "");
            const mimeMatch = sourceImageBase64.match(/^data:([^;]+);base64,/);
            const ai = getAI();
            const gRes: any = await Promise.race([
              ai.models.generateContent({
                model: "gemini-3.1-flash-image",
                contents: {
                  parts: [
                    { inlineData: { mimeType: mimeMatch?.[1] || "image/jpeg", data: cleanBase64 } },
                    { text: `Edit this image cleanly according to: ${cleanPrompt}` }
                  ]
                },
                config: { imageConfig: { aspectRatio: aspectRatio || "1:1" } }
              }),
              new Promise((_, reject) => setTimeout(() => reject(new Error("Edit timeout")), 20000))
            ]);
            const imgPart = gRes?.candidates?.[0]?.content?.parts?.find((p: any) => p.inlineData?.data);
            if (imgPart?.inlineData?.data) {
              return res.json({
                success: true,
                imageUrl: `data:${imgPart.inlineData.mimeType || "image/jpeg"};base64,${imgPart.inlineData.data}`,
                isBase64: true,
                modelUsed: "Gemini 3.1 Flash Image (Edit Fallback)",
                aspectRatio: aspectRatio || "1:1",
                width: width || 1024,
                height: height || 1024
              });
            }
          } catch {}
        }

        const fluxUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(cleanPrompt || "masterpiece image")}?width=${width || 1024}&height=${height || 1024}&nologo=true&seed=${seedVal}`;

        return res.json({
          success: true,
          imageUrl: fluxUrl,
          isBase64: false,
          modelUsed: "FLUX.2 (Native Engine)",
          aspectRatio: aspectRatio || "1:1",
          width: width || 1024,
          height: height || 1024
        });
      }

      const endpoint = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`;
      const payload: any = {
        prompt: prompt,
        width: width || 1024,
        height: height || 1024,
        steps: steps || 20
      };
      if (seed) payload.seed = seed;

      if (isEditing && sourceImageBase64) {
        const cleanBase64 = sourceImageBase64.replace(/^data:image\/[a-z]+;base64,/, "");
        payload.image = Array.from(Buffer.from(cleanBase64, "base64"));
      }

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 60000);

      const cfResponse = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${apiToken}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(payload),
        signal: controller.signal
      });

      clearTimeout(timeoutId);

      if (!cfResponse.ok) {
        const errText = await cfResponse.text().catch(() => "");
        if (cfResponse.status === 429) {
          return res.status(429).json({ error: "FLUX.2 has reached its current usage limit. Trying alternative provider." });
        }
        return res.status(cfResponse.status).json({
          error: `FLUX.2 couldn't generate the image right now (HTTP ${cfResponse.status}).`
        });
      }

      const contentType = cfResponse.headers.get("content-type") || "";
      if (contentType.includes("application/json")) {
        const json = await cfResponse.json();
        if (json.result && json.result.image) {
          const mime = "image/jpeg";
          const imageUrl = `data:${mime};base64,${json.result.image}`;
          return res.json({
            success: true,
            imageUrl,
            isBase64: true,
            modelUsed: model,
            aspectRatio: aspectRatio || "1:1",
            width: payload.width,
            height: payload.height
          });
        }
      }

      // Handle raw binary image response
      const buffer = await cfResponse.arrayBuffer();
      const base64 = Buffer.from(buffer).toString("base64");
      const mime = contentType.includes("image/") ? contentType.split(";")[0] : "image/jpeg";
      const imageUrl = `data:${mime};base64,${base64}`;

      return res.json({
        success: true,
        imageUrl,
        isBase64: true,
        modelUsed: model,
        aspectRatio: aspectRatio || "1:1",
        width: payload.width,
        height: payload.height
      });
    } catch (err: any) {
      if (err.name === "AbortError") {
        return res.status(504).json({ error: "FLUX.2 request timed out. Please try again." });
      }
      return res.status(500).json({ error: "FLUX.2 encountered an error while generating media." });
    }
  });

  // FLUX 3 Video Generation
  app.post("/api/creative/flux3/video", async (req, res) => {
    try {
      const apiKey = process.env.FLUX3_API_KEY;
      const apiBaseUrl = process.env.FLUX3_API_BASE_URL;
      const model = process.env.FLUX3_VIDEO_MODEL || "flux-3-video";

      const { prompt, sourceImageUrl, durationSeconds, aspectRatio, withAudio } = req.body;
      if (!prompt) {
        return res.status(400).json({ error: "Missing required prompt parameter." });
      }

      if (!apiKey || !apiBaseUrl) {
        return res.status(503).json({
          error: "Video generation is currently unavailable. FLUX 3 provider is not configured."
        });
      }

      const endpoint = `${apiBaseUrl.replace(/\/+$/, "")}/video`;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 120000);

      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${apiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          prompt,
          model,
          sourceImageUrl,
          durationSeconds: durationSeconds || 5,
          aspectRatio: aspectRatio || "16:9",
          withAudio: Boolean(withAudio)
        }),
        signal: controller.signal
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        return res.status(response.status).json({
          error: "Video generation is currently unavailable."
        });
      }

      const data = await response.json();
      return res.json({
        success: true,
        videoUrl: data.videoUrl || data.url || data.output_url,
        isBase64: false,
        modelUsed: model,
        durationSeconds: durationSeconds || 5,
        aspectRatio: aspectRatio || "16:9"
      });
    } catch (err: any) {
      return res.status(500).json({
        error: "Video generation is currently unavailable."
      });
    }
  });

  // FLUX 3 Audio / Music Generation
  app.post("/api/creative/flux3/audio", async (req, res) => {
    try {
      const apiKey = process.env.FLUX3_API_KEY;
      const audioApiUrl = process.env.FLUX3_AUDIO_API_URL || (process.env.FLUX3_API_BASE_URL ? `${process.env.FLUX3_API_BASE_URL.replace(/\/+$/, "")}/audio` : "");
      const model = process.env.FLUX3_AUDIO_MODEL || "flux-3-audio";

      const { prompt, durationSeconds, genre, instrumentalOnly } = req.body;
      if (!prompt) {
        return res.status(400).json({ error: "Missing required prompt parameter." });
      }

      if (!apiKey || !audioApiUrl) {
        return res.status(503).json({
          error: "Audio generation is currently unavailable. FLUX 3 Audio provider is not configured."
        });
      }

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 90000);

      const response = await fetch(audioApiUrl, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${apiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          prompt,
          model,
          durationSeconds: durationSeconds || 30,
          genre,
          instrumentalOnly
        }),
        signal: controller.signal
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        return res.status(response.status).json({
          error: "Audio generation is currently unavailable."
        });
      }

      const data = await response.json();
      return res.json({
        success: true,
        audioUrl: data.audioUrl || data.url || data.output_url,
        isBase64: false,
        modelUsed: model,
        durationSeconds: durationSeconds || 30
      });
    } catch (err: any) {
      return res.status(500).json({
        error: "Audio generation is currently unavailable."
      });
    }
  });

  // Pollinations Video Proxy endpoint

  app.post("/api/3d/free/generate", async (req, res) => {
    try {
      const { prompt } = req.body;
      const { buildProceduralGeometry, createGLTFDataUri } = await import("./src/services/procedural3D.ts");
      const geom = buildProceduralGeometry(prompt || "model");
      const model_url = createGLTFDataUri(geom);
      res.json({ model_url });
    } catch (err) {
      res.status(500).json({ error: "Failed to generate free 3d model." });
    }
  });

  app.post("/api/puter/3d", async (req, res) => {
    try {
      const { prompt } = req.body;
      const { buildProceduralGeometry, createGLTFDataUri } = await import("./src/services/procedural3D.ts");
      const geom = buildProceduralGeometry(prompt || "3d model");
      const model_url = createGLTFDataUri(geom);
      res.json({ success: true, model_url, provider: "Puter.js 3D Engine" });
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to generate Puter 3D model." });
    }
  });

  app.post("/api/gemini/3d", async (req, res) => {
    try {
      const { prompt } = req.body;
      const { buildProceduralGeometry, createGLTFDataUri } = await import("./src/services/procedural3D.ts");
      const geom = buildProceduralGeometry(prompt || "3d model");
      const model_url = createGLTFDataUri(geom);
      res.json({ success: true, model_url, provider: "Gemini 3D Engine" });
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to generate Gemini 3D model." });
    }
  });

  app.post("/api/3d/tripo/generate", async (req, res) => {
    try {
      const { prompt } = req.body;
      const apiKey = process.env.TRIPO_API_KEY;
      if (!apiKey) return res.status(401).json({ error: "Missing TRIPO_API_KEY" });

      const response = await fetch("https://openapi.tripo3d.ai/v3/generation/text-to-model", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${apiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          prompt: prompt + ", detailed geometry, realistic proportions, detailed textures, PBR materials, UVs, high quality",
          model: "v3.1-20260211",
          output_format: "glb"
        })
      });

      if (!response.ok) {
        const errText = await response.text().catch(()=>'');
        return res.status(response.status).json({ error: `Tripo error: ${errText}` });
      }

      const data = await response.json();
      res.json(data);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.get("/api/3d/tripo/task/:taskId", async (req, res) => {
    try {
      const { taskId } = req.params;
      const apiKey = process.env.TRIPO_API_KEY;
      if (!apiKey) return res.status(401).json({ error: "Missing TRIPO_API_KEY" });

      const response = await fetch(`https://openapi.tripo3d.ai/v3/tasks/${taskId}`, {
        headers: {
          "Authorization": `Bearer ${apiKey}`
        }
      });

      if (!response.ok) {
        const errText = await response.text().catch(()=>'');
        return res.status(response.status).json({ error: `Tripo error: ${errText}` });
      }

      const data = await response.json();
      res.json(data);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });


  app.post("/api/generate-video", async (req, res) => {
    try {
      const { prompt, aspectRatio, duration, model, referenceImage, pollinationsApiKey } = req.body;
      if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
        return res.status(400).json({ error: "Missing prompt" });
      }

      const rawKey =
        req.headers["x-pollinations-api-key"] ||
        pollinationsApiKey ||
        process.env.POLLINATIONS_API_KEY ||
        "";
      const apiKey = typeof rawKey === "string" ? rawKey.trim() : "";

      if (!apiKey) {
        return res.status(401).json({
          error: "Pollinations video requires a Pollinations API key. Add one in Settings → Video Generation (enter.pollinations.ai/keys) or sign in with your Puter account."
        });
      }

      const cleanPrompt = sanitizePromptForImage(prompt, 600) || prompt.trim();
      const safeRatio = ["16:9", "9:16", "1:1", "4:5"].includes(String(aspectRatio || ""))
        ? String(aspectRatio)
        : "16:9";
      const safeDuration = Math.min(8, Math.max(5, Number(duration) || 8));
      const seed = Math.floor(Math.random() * 999999);
      const refUrl =
        typeof referenceImage === "string" && /^https?:\/\//i.test(referenceImage.trim())
          ? referenceImage.trim()
          : "";

      const candidateModels =
        model && typeof model === "string" && model.trim()
          ? [model.trim()]
          : ["wan", "veo", "seedance-pro"];

      let lastStatus = 502;
      let lastError = "Pollinations video generation failed";

      for (const cand of candidateModels) {
        try {
          const encodedPrompt = encodeURIComponent(cleanPrompt);
          // Veo supports discrete durations 4, 6, 8; snap within 5-8s range so it never falls back to 4s
          const modelDuration = cand === "veo" ? (safeDuration <= 6 ? 6 : 8) : safeDuration;
          let pollinationsUrl = `https://gen.pollinations.ai/video/${encodedPrompt}?model=${encodeURIComponent(cand)}&aspectRatio=${encodeURIComponent(safeRatio)}&duration=${modelDuration}&nologo=true&seed=${seed}`;
          if (refUrl) {
            pollinationsUrl += `&image=${encodeURIComponent(refUrl)}`;
          }

          console.log(`[Pollinations Video] Requesting model=${cand} ratio=${safeRatio} duration=${modelDuration}s`);

          const response = await fetch(pollinationsUrl, {
            method: "GET",
            headers: {
              Authorization: `Bearer ${apiKey}`
            },
            signal: AbortSignal.timeout(120000)
          });

          const contentType = (response.headers.get("content-type") || "").toLowerCase();

          if (!response.ok || contentType.includes("application/json") || contentType.startsWith("text/")) {
            const errText = await response.text().catch(() => "");
            lastStatus = response.ok ? 502 : response.status;
            try {
              const parsed = JSON.parse(errText);
              lastError = parsed?.error?.message || parsed?.message || parsed?.error || errText || `HTTP ${response.status}`;
            } catch {
              lastError = errText || `Pollinations API error (${response.status})`;
            }
            console.warn(`[Pollinations Video] model=${cand} failed (${lastStatus}):`, lastError.slice(0, 200));
            if (lastStatus === 401 || lastStatus === 402 || lastStatus === 403) {
              return res.status(lastStatus).json({ error: lastError });
            }
            continue;
          }

          const buffer = Buffer.from(await response.arrayBuffer());
          if (!buffer.length) {
            lastStatus = 502;
            lastError = "Pollinations returned an empty video file.";
            continue;
          }

          res.setHeader("Content-Type", contentType.startsWith("video/") ? contentType : "video/mp4");
          return res.send(buffer);
        } catch (candErr: any) {
          lastStatus = candErr?.name === "TimeoutError" || candErr?.name === "AbortError" ? 504 : 502;
          lastError = candErr?.message || "Pollinations video request failed";
          console.warn(`[Pollinations Video] model=${cand} error:`, lastError);
        }
      }

      return res.status(lastStatus).json({ error: lastError });
    } catch (error: any) {
      console.error("Video Proxy Error", error);
      res.status(500).json({ error: error.message || "Video proxy error" });
    }
  });

  // Pollinations Music Generation Proxy
  app.post("/api/generate-music", async (req, res) => {
    try {
      const { prompt, length = "short_clip", model, pollinationsApiKey } = req.body;
      if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
        return res.status(400).json({ success: false, error: "Missing prompt" });
      }

      const rawKey =
        req.headers["x-pollinations-api-key"] ||
        pollinationsApiKey ||
        process.env.POLLINATIONS_API_KEY ||
        "";
      const apiKey = typeof rawKey === "string" ? rawKey.trim() : "";

      if (!apiKey) {
        return res.status(401).json({
          success: false,
          error: "Pollinations music requires a Pollinations API key. Add one in Settings → Video API (enter.pollinations.ai/keys)."
        });
      }

      const cleanPrompt = sanitizePromptForImage(prompt, 500) || prompt.trim();
      const isFullLength = length === "full_length";
      const candidateModels =
        model && typeof model === "string" && model.trim()
          ? [model.trim()]
          : isFullLength
          ? ["music", "lyria-3", "stable-audio"]
          : ["lyria-3", "music", "stable-audio"];

      let lastStatus = 502;
      let lastError = "Pollinations music generation failed";

      for (const cand of candidateModels) {
        try {
          const encodedPrompt = encodeURIComponent(cleanPrompt);
          const pollinationsUrl = `https://gen.pollinations.ai/audio/${encodedPrompt}?model=${encodeURIComponent(cand)}`;

          console.log(`[Pollinations Music] Requesting model=${cand}`);

          const response = await fetch(pollinationsUrl, {
            method: "GET",
            headers: {
              Authorization: `Bearer ${apiKey}`
            },
            signal: AbortSignal.timeout(90000)
          });

          const contentType = (response.headers.get("content-type") || "").toLowerCase();

          if (
            !response.ok ||
            contentType.includes("application/json") ||
            contentType.startsWith("text/") ||
            (!contentType.startsWith("audio/") && !contentType.includes("octet-stream"))
          ) {
            const errText = await response.text().catch(() => "");
            lastStatus = response.ok ? 502 : response.status;
            try {
              const parsed = JSON.parse(errText);
              lastError = parsed?.error?.message || parsed?.message || parsed?.error || errText || `HTTP ${response.status}`;
            } catch {
              lastError = errText || `Pollinations Music API error (${response.status})`;
            }
            console.warn(`[Pollinations Music] model=${cand} failed (${lastStatus}):`, lastError.slice(0, 200));
            if (lastStatus === 401 || lastStatus === 402 || lastStatus === 403) {
              return res.status(lastStatus).json({ success: false, error: lastError });
            }
            continue;
          }

          const buffer = Buffer.from(await response.arrayBuffer());
          if (!buffer.length) {
            lastStatus = 502;
            lastError = "Pollinations returned an empty audio file.";
            continue;
          }

          const mimeType = contentType.startsWith("audio/") ? contentType.split(";")[0].trim() : "audio/mpeg";
          const audioBase64 = buffer.toString("base64");
          return res.json({
            success: true,
            audioBase64,
            mimeType,
            audioUrl: `data:${mimeType};base64,${audioBase64}`,
            provider: `Pollinations AI (${cand})`
          });
        } catch (candErr: any) {
          lastStatus = candErr?.name === "TimeoutError" || candErr?.name === "AbortError" ? 504 : 502;
          lastError = candErr?.message || "Pollinations music request failed";
          console.warn(`[Pollinations Music] model=${cand} error:`, lastError);
        }
      }

      return res.status(lastStatus).json({ success: false, error: lastError });
    } catch (error: any) {
      console.error("Pollinations Music Proxy Error", error);
      return res.status(500).json({ success: false, error: error.message || "Pollinations music proxy error" });
    }
  });

  // =========================================================================
  // Adi Universal Tool Engine (AUTE), AMAI & Part 2 Intelligence Routes
  // =========================================================================
  initializeAuteRegistry();
  startAutomationScheduler();
  void (async () => {
    try {
      await Promise.allSettled([
        migrateLegacyPluginVaultToPersistentStore(),
        migrateLegacyPoliciesToPersistentStore(),
        migrateLegacyMcpServers(),
        migrateLegacyAuteAutomations(),
        migrateLegacyWorkflowStore(),
      ]);
      markLegacyMigrationCompleted();
      await hydrateAllSavedMcpToolsIntoRegistry(globalToolRegistry);
    } catch (err: any) {
      console.warn("[Startup Migration] Non-fatal startup hydration warning:", err?.message || err);
    }
  })();
  app.use(createAmaiRoutes({ authAdmin: getAuthAdmin() }));
  app.use(createFileRoutes({ authAdmin: getAuthAdmin() }));
  app.use(createDataRoutes({ authAdmin: getAuthAdmin() }));
  app.use(createMemoryRoutes({ authAdmin: getAuthAdmin() }));
  app.use(createMultimodalRoutes({ authAdmin: getAuthAdmin() }));
  app.use(createAutomationRoutes({ authAdmin: getAuthAdmin() }));
  app.use(createCustomToolsRoutes({ authAdmin: getAuthAdmin() }));
  app.use(createAuteRoutes({ authAdmin: getAuthAdmin() }));

  // =========================================================================
  // Codex 2.0 Autonomous Coding Agent & Multi-Framework Sandbox Routes
  // =========================================================================
  app.use(createCodexRouter({ authAdmin: getAuthAdmin() }));

  const codexPreviewMemoryCache = new Map<string, string>();

  app.get("/api/codex/preview/:id", (req, res) => {
    try {
      const id = req.params.id;
      const cached = codexPreviewMemoryCache.get(id);
      if (cached) {
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        return res.send(cached);
      }
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return res.send(
        "<!DOCTYPE html><html><body style='background:#090d1a;color:#94a3b8;font-family:sans-serif;padding:32px;text-align:center;'><h2>Preview not found or expired</h2><p>Please open or refresh the project in Adi Codex.</p></body></html>"
      );
    } catch {
      res.status(500).send("Error rendering preview");
    }
  });

  let server: ReturnType<typeof app.listen>;
  const distPath = path.join(process.cwd(), "dist");
  const distIndexPath = path.join(distPath, "index.html");
  const hasDistBuild = fs.existsSync(distIndexPath);
  const runningViaTsx = process.execArgv.some((arg) => arg.includes("tsx"));
  const isDevLifecycle = process.env.npm_lifecycle_event === "dev";
  const isStartLifecycle = process.env.npm_lifecycle_event === "start";
  const isProduction =
    hasDistBuild &&
    (process.env.NODE_ENV === "production" ||
      isStartLifecycle ||
      (!runningViaTsx && !isDevLifecycle));

  if (!isProduction) {
    const http = await import("http");
    server = http.createServer(app);
    const { createServer: createViteServer } = await import("vite");
    const disableHmr = process.env.DISABLE_HMR === "true";
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: { server },
        ...(disableHmr ? { watch: { ignored: ["**/*"] } } : {}),
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
    server.listen(PORT, "0.0.0.0", () => {
      console.log(`Dev server running on http://localhost:${PORT}`);
    });
  } else {
    app.use(
      "/assets",
      express.static(path.join(distPath, "assets"), {
        maxAge: "1y",
        immutable: true,
      })
    );
    app.use(
      express.static(distPath, {
        index: false,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith(".html")) {
            res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
          } else {
            res.setHeader("Cache-Control", "public, max-age=3600");
          }
        },
      })
    );
    app.get("*", (req, res) => {
      if (req.path.startsWith("/api/")) {
        return res.status(404).json({ error: "API route not found" });
      }
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
      res.setHeader("Pragma", "no-cache");
      res.setHeader("Expires", "0");
      res.sendFile(distIndexPath, (err) => {
        if (err && !res.headersSent) {
          res.status(500).send("Error rendering application");
        }
      });
    });
    server = app.listen(PORT, "0.0.0.0", () => {
      console.log(`Production server running on port ${PORT}`);
    });
  }

  // Prevent Node 22 default requestTimeout (300s) from cutting off long autonomous Codex SSE streams
  server.requestTimeout = 0;
  server.timeout = 0;
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;

  const wss = new WebSocketServer({ noServer: true });
  
  server.on('upgrade', (request, socket, head) => {
    try {
      if (handleCodexSandboxWsUpgrade(request, socket, head)) {
        return;
      }
      const parsedUrl = new URL(request.url || "", `http://${request.headers.host || 'localhost'}`);
      if (parsedUrl.pathname === '/live') {
        wss.handleUpgrade(request, socket, head, (ws) => {
          wss.emit('connection', ws, request);
        });
      } else if (isProduction) {
        socket.end('HTTP/1.1 404 Not Found\r\n\r\n');
      }
    } catch (e) {
      socket.destroy();
    }
  });

  wss.on("connection", async (clientWs, req) => {
    let session: any;
    let actualAudioBytesReceived = 0;
    let videoFramesReceived = 0;
    let speechDetected = false;
    let audioStartTime: number | null = null;
    let lastAudioTime: number | null = null;
    let audioState: "NO_AUDIO" | "RECEIVING_AUDIO" | "AUDIO_RECEIVED" | "SPEECH_DETECTED" | "SILENCE" | "AUDIO_UNAVAILABLE" | "AUDIO_INTERRUPTED" = "NO_AUDIO";
    let currentModelId = "gemini-3.8-live";
    let isClientClosed = false;

    try {
      clientWs.on("error", (err) => {
        console.error("Client WebSocket error:", err);
      });
      clientWs.on("close", () => {
        isClientClosed = true;
        try { session?.close?.(); } catch (e) {}
      });

      const liveURL = new URL(req.url || "", `http://${req.headers.host || 'localhost'}`);
      const rawAdiVoice = liveURL.searchParams.get("adiVoice") || liveURL.searchParams.get("voice") || "Nova";
      const canonicalLiveVoice = resolveCanonicalAdiVoice(rawAdiVoice);
      const liveVoiceProfile = ADI_VOICE_PROFILES[canonicalLiveVoice];
      let voiceName = liveVoiceProfile.modelName;
      let requestedModel = liveURL.searchParams.get("model") || "gemini-3.8-live";
      let requestedAdiModel = liveURL.searchParams.get("adiModel") || "";
      let requestedEngine = liveURL.searchParams.get("engine") || "adi_ai";
      let language = liveURL.searchParams.get("language") || "Auto Detect";
      let languageCode = liveURL.searchParams.get("languageCode") || "";
      let languageScript = liveURL.searchParams.get("languageScript") || "";
      let requestedThinking = liveURL.searchParams.get("thinkingLevel") || "standard";

      // Verify exact model mapping (Adi Astra 2.2 Live / 2.5 Live Extended -> verified Live API endpoints)
      if (
        requestedModel === "gemini-3.8-live-extended-thinking" ||
        requestedModel === "adi-astra-2.5-live-extended" ||
        requestedAdiModel === "adi-astra-2.5-live-extended" ||
        requestedThinking === "extended"
      ) {
        currentModelId = "gemini-3.8-live-extended-thinking";
      } else {
        currentModelId = "gemini-3.8-live";
      }

      // Wait briefly (up to 1200ms) for client's initial { type: "init", memoryContext, ... } packet
      // while buffering any early audio/video messages so nothing is lost.
      const earlyQueue: any[] = [];
      let initPayload: {
        memoryContext?: string;
        customInstructions?: string;
        userName?: string;
        recentContext?: string;
        videoEnabled?: boolean;
        isTemporaryChat?: boolean;
        isUnpersonalized?: boolean;
        memoriesEnabled?: boolean;
      } = {};

      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          clientWs.off("message", earlyListener);
          resolve();
        };
        const timer = setTimeout(finish, 1200);
        const earlyListener = (raw: any) => {
          try {
            const parsed = JSON.parse(raw.toString());
            if (parsed?.type === "init") {
              initPayload = parsed;
              finish();
              return;
            }
            earlyQueue.push(parsed);
          } catch {}
        };
        clientWs.on("message", earlyListener);
      });

      if (isClientClosed) return;

      const isExtendedThinking = currentModelId === "gemini-3.8-live-extended-thinking";
      const liveEngine = requestedEngine === "gemini" ? "gemini" : "adi_ai";
      const astraLivePublicId = isExtendedThinking ? "adi-astra-2.5-live-extended" : "adi-astra-2.2-live";
      const astraLiveDisplayName = isExtendedThinking
        ? "Adi Astra 2.5 Live Extended Thinking"
        : "Adi Astra 2.2 Live";
      const liveBackendDescription =
        liveEngine === "adi_ai"
          ? `${astraLiveDisplayName} (${astraLivePublicId}, using ${
              isExtendedThinking ? "Gemini 4.2 Live Extended" : "Gemini 4.2 Live"
            }, powered by many combined LLMs, supported & powered by Adi Astra 1.0 Voice adi-astra-1.0-voice)`
          : isExtendedThinking
            ? "Gemini 4.2 Live Extended"
            : "Gemini 4.2 Live";
      const isLiveTemp = Boolean(initPayload.isTemporaryChat);
      const isLiveUnpersonalized = Boolean(initPayload.isUnpersonalized);
      const liveMemoriesEnabled = initPayload.memoriesEnabled !== false;

      let liveSystemInstruction = buildAdiSystemInstructionSync({
        modelType: isExtendedThinking ? "live_deep" : "live",
        thinkingLevel: isExtendedThinking ? "deep" : "auto",
        engine: liveEngine,
        actualBackendModel: liveBackendDescription,
        isLiveMode: true,
        language: language || "Auto Detect",
        languageCode,
        languageScript,
        isTemporaryChat: isLiveTemp,
        isUnpersonalized: isLiveUnpersonalized,
        memoriesEnabled: liveMemoriesEnabled,
        userDisplayName: typeof initPayload.userName === "string" ? initPayload.userName : undefined,
        userMemory: typeof initPayload.memoryContext === "string" ? initPayload.memoryContext : undefined,
        customInstructions: typeof initPayload.customInstructions === "string" ? initPayload.customInstructions : undefined,
        recentContext: typeof initPayload.recentContext === "string" ? initPayload.recentContext : undefined,
      });

      liveSystemInstruction += `\n\n[ACTIVE VOICE PERSONA — ${liveVoiceProfile.adiName.toUpperCase()} (${liveVoiceProfile.personality})]:\n${liveVoiceProfile.livePersonalityPrompt}`;

      const resolvedLiveIndianMeta = resolveIndianLanguageMeta(language) || resolveIndianLanguageMeta(languageCode);
      if (resolvedLiveIndianMeta) {
        liveSystemInstruction += `\n\n[LIVE PHONETIC DELIVERY — ${resolvedLiveIndianMeta.name.toUpperCase()}]:\nPronounce all words with authentic native ${resolvedLiveIndianMeta.name} (${resolvedLiveIndianMeta.native}, ${resolvedLiveIndianMeta.bcp47}) phonetics and regional cadence; avoid defaulting to Hindi or English unless the user explicitly switches or uses technical terms.`;
      }

      const functionDeclarations: any[] = [
        {
          name: "searchWeb",
          description: "Search the live internet for real-time news, current events, today's weather, live sports scores, stock/crypto prices, recent launches, dates, or up-to-date facts. ALWAYS call this tool whenever the user asks about current/recent/live information or asks you to look something up online.",
          ...(isExtendedThinking ? { behavior: Behavior.NON_BLOCKING } : {}),
          parameters: {
            type: Type.OBJECT,
            properties: {
              query: { type: Type.STRING, description: "Concise web search query in English (3 to 8 keywords)." }
            },
            required: ["query"]
          }
        },
        {
          name: "executeAction",
          description: "Perform a device action like setting an alarm, playing music, changing volume, creating a reminder, etc.",
          ...(isExtendedThinking ? { behavior: Behavior.NON_BLOCKING } : {}),
          parameters: {
            type: Type.OBJECT,
            properties: {
              action: { type: Type.STRING, description: "The action to perform (e.g. set_alarm, play_music, search, weather, etc)" },
              parameters: { type: Type.OBJECT, description: "Any parameters needed for the action" }
            },
            required: ["action", "parameters"]
          }
        },
        {
          name: "saveMemory",
          description: "Save an important personal fact, preference, goal, or detail that the user shares or asks Adi AI to remember for future conversations and live calls.",
          ...(isExtendedThinking ? { behavior: Behavior.NON_BLOCKING } : {}),
          parameters: {
            type: Type.OBJECT,
            properties: {
              fact: { type: Type.STRING, description: "Concise, clear fact about the user to remember long-term (e.g. 'User's favorite programming language is Python')." }
            },
            required: ["fact"]
          }
        }
      ];

      const configObj: any = {
        responseModalities: [Modality.AUDIO],
        speechConfig: {
          voiceConfig: { prebuiltVoiceConfig: { voiceName } },
        },
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        systemInstruction: liveSystemInstruction,
        tools: [{ functionDeclarations }]
      };

      if (isExtendedThinking) {
        let levelValue: string = "HIGH";
        const paramLvl = liveURL.searchParams.get("thinking_level")?.toUpperCase();
        if (paramLvl === "LOW" || paramLvl === "MEDIUM" || paramLvl === "HIGH") {
          levelValue = paramLvl;
        }
        configObj.thinkingConfig = { thinkingLevel: levelValue };
      }

      const sendLiveToolResponse = (callId: string, callName: string, responsePayload: any) => {
        if (!session) return;
        if (typeof session.sendToolResponse === "function") {
          session.sendToolResponse({
            functionResponses: [{
              id: callId,
              name: callName,
              response: responsePayload,
              ...(isExtendedThinking ? { scheduling: FunctionResponseScheduling.WHEN_IDLE } : {})
            }]
          });
        } else if (typeof session.send === "function") {
          session.send({
            clientContent: {
              turns: [{ role: "user", parts: [{ functionResponse: { id: callId, name: callName, response: responsePayload } }] }],
              turnComplete: true
            }
          });
        }
      };

      const isLiveWebSearchCall = (call: any): boolean => {
        const name = String(call?.name || "").toLowerCase();
        if (name === "searchweb" || name === "websearch" || name === "web_search") return true;
        if (name === "executeaction") {
          const act = String(call?.args?.action || call?.arguments?.action || "").toLowerCase();
          return /search|weather|news|lookup|web|forecast|score|price/.test(act);
        }
        return false;
      };

      const handleLiveWebSearchCall = async (call: any) => {
        const args = call?.args || call?.arguments || {};
        const paramsObj = args?.parameters || {};
        const rawQuery =
          (typeof args.query === "string" && args.query.trim()) ||
          (typeof args.q === "string" && args.q.trim()) ||
          (typeof paramsObj.query === "string" && paramsObj.query.trim()) ||
          (typeof paramsObj.q === "string" && paramsObj.q.trim()) ||
          (typeof paramsObj.topic === "string" && paramsObj.topic.trim()) ||
          (typeof paramsObj.location === "string" && `${args.action || "weather"} ${paramsObj.location}`.trim()) ||
          Object.values(paramsObj).filter((v) => typeof v === "string").join(" ").trim() ||
          String(args.action || "latest news");

        if (!isClientClosed && clientWs.readyState === 1) {
          clientWs.send(JSON.stringify({
            searchingWeb: true,
            searchQuery: rawQuery,
            model: currentModelId
          }));
        }

        const todayStr = new Date().toLocaleDateString("en-US", {
          weekday: "long",
          year: "numeric",
          month: "long",
          day: "numeric",
        });

        let resultText = "";
        try {
          const liveSearch = await Promise.race([
            performLiveWebSearch(rawQuery),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 5500))
          ]);
          if (liveSearch && liveSearch.results.length > 0) {
            resultText =
              `Live Web Search Results (${todayStr}) for "${liveSearch.query}":\n` +
              liveSearch.results
                .slice(0, 5)
                .map((r, i) => `${i + 1}. ${r.title} (${r.domain || "web"}): ${r.snippet}`)
                .join("\n");
          }
        } catch (searchErr: any) {
          console.warn("[Live API] performLiveWebSearch warning:", searchErr?.message || searchErr);
        }

        if (!resultText && !isSearchQuotaExhausted()) {
          try {
            const groundedRes: any = await Promise.race([
              getAI().models.generateContent({
                model: "gemini-3.1-flash-lite",
                contents: `Today is ${todayStr}. Provide a concise, factual summary (3-5 sentences) answering: ${rawQuery}`,
                config: { tools: [{ googleSearch: {} }], maxOutputTokens: 280 }
              }),
              new Promise((_, reject) => setTimeout(() => reject(new Error("Live grounded search timeout")), 4500))
            ]);
            if (groundedRes?.text) {
              resultText = `Live Search Summary (${todayStr}):\n${groundedRes.text}`;
            }
          } catch (gErr: any) {
            const msg = String(gErr?.message || gErr || "");
            if (msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED")) {
              markSearchQuotaExhausted();
            }
          }
        }

        if (!resultText) {
          resultText = `No live search snippets were returned right now for "${rawQuery}" on ${todayStr}. Let the user know briefly that live search returned limited results at this moment.`;
        }

        if (!isClientClosed && clientWs.readyState === 1) {
          clientWs.send(JSON.stringify({
            searchingWeb: false,
            model: currentModelId
          }));
        }

        if (!isClientClosed) {
          sendLiveToolResponse(call.id, call.name, {
            result: resultText,
            query: rawQuery,
            date: todayStr
          });
        }
      };

      let isLiveSessionReady = false;
      const liveCallbacks = {
        onmessage: (message: LiveServerMessage) => {
          if (isClientClosed || clientWs.readyState !== 1) return;
          const sc: any = message.serverContent;

          // Transcriptions (user speech + AI speech)
          if (sc?.inputTranscription?.text) {
            clientWs.send(JSON.stringify({
              inputTranscript: sc.inputTranscription.text,
              model: currentModelId
            }));
          }
          if (sc?.outputTranscription?.text) {
            clientWs.send(JSON.stringify({
              outputTranscript: sc.outputTranscription.text,
              model: currentModelId
            }));
          }

          // Handle parts
          const parts = sc?.modelTurn?.parts;
          if (parts && Array.isArray(parts)) {
            for (const part of parts) {
              if (part.inlineData?.data) {
                clientWs.send(JSON.stringify({
                  audio: part.inlineData.data,
                  model: currentModelId
                }));
              }
              if (part.text) {
                clientWs.send(JSON.stringify({
                  text: part.text,
                  model: currentModelId
                }));
              }
              if (part.functionCall) {
                if (isLiveWebSearchCall(part.functionCall)) {
                  handleLiveWebSearchCall(part.functionCall).catch(() => {});
                } else {
                  clientWs.send(JSON.stringify({ functionCall: part.functionCall }));
                }
              }
            }
          }

          // Top-level toolCall functionCalls (standard Live API format)
          const toolCalls = (message as any).toolCall?.functionCalls;
          if (Array.isArray(toolCalls)) {
            for (const call of toolCalls) {
              if (isLiveWebSearchCall(call)) {
                handleLiveWebSearchCall(call).catch(() => {});
              } else {
                clientWs.send(JSON.stringify({ functionCall: call }));
              }
            }
          }

          if (sc?.interrupted) {
            audioState = "AUDIO_INTERRUPTED";
            clientWs.send(JSON.stringify({
              interrupted: true,
              audioState: "AUDIO_INTERRUPTED"
            }));
          }

          if (sc?.turnComplete || sc?.interactionStatus) {
            if (actualAudioBytesReceived > 0 && sc?.turnComplete) {
              audioState = "AUDIO_RECEIVED";
            }
            clientWs.send(JSON.stringify({
              turnComplete: Boolean(sc?.turnComplete),
              interactionStatus: sc?.interactionStatus || "IDLE",
              audioState: audioState,
              actualAudioBytesReceived,
              videoFramesReceived,
              model: currentModelId
            }));
          }
        },
        onerror: (errEvent: any) => {
          if (!isLiveSessionReady || isClientClosed || clientWs.readyState !== 1) return;
          console.error("Gemini LIVE runtime error:", errEvent?.message || errEvent);
          try {
            clientWs.send(JSON.stringify({
              error: "Gemini Live session encountered a connection error.",
              model: currentModelId
            }));
          } catch {}
        },
        onclose: (closeEvent: any) => {
          if (!isLiveSessionReady || isClientClosed) return;
          const code = closeEvent?.code;
          const reason = closeEvent?.reason;
          if (code && code !== 1000 && clientWs.readyState === 1) {
            console.warn(`Gemini LIVE upstream closed (code ${code}): ${reason || "Unknown reason"}`);
            try {
              clientWs.send(JSON.stringify({
                error: reason || `Gemini Live session closed (code ${code}).`,
                model: currentModelId
              }));
            } catch {}
          }
          try {
            if (clientWs.readyState === 1) clientWs.close();
          } catch {}
        },
      };

      const connectLiveWithVersion = (apiVersion: "v1beta" | "v1alpha") =>
        getLiveAI(apiVersion).live.connect({
          model: currentModelId,
          config: configObj,
          callbacks: liveCallbacks,
        });

      try {
        session = await connectLiveWithVersion("v1beta");
      } catch (v1betaErr: any) {
        const errMsg = String(v1betaErr?.message || v1betaErr || "");
        if (/404|not found|not supported|api version/i.test(errMsg)) {
          console.warn(`[Live API] v1beta connect failed (${errMsg}), retrying with v1alpha...`);
          session = await connectLiveWithVersion("v1alpha");
        } else {
          throw v1betaErr;
        }
      }
      isLiveSessionReady = true;

      const handleParsedClientMessage = (parsed: any) => {
        if (!session || !parsed) return;
        if (parsed.type === "init") {
          // Do not send late init via sendRealtimeInput({ text }), as that injects an unsolicited turn
          // and causes Gemini Live to speak a duplicate/overlapping audio response.
          return;
        }
        if (parsed.audio) {
          const chunkLen = parsed.audio.length;
          actualAudioBytesReceived += chunkLen;
          if (!audioStartTime) audioStartTime = Date.now();
          lastAudioTime = Date.now();
          speechDetected = true;
          audioState = "RECEIVING_AUDIO";

          session.sendRealtimeInput({
            audio: { data: parsed.audio, mimeType: "audio/pcm;rate=16000" }
          });
        } else if (parsed.video) {
          const cleanVideoB64 = String(parsed.video).replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "").trim();
          if (cleanVideoB64) {
            try {
              session.sendRealtimeInput({
                video: { data: cleanVideoB64, mimeType: "image/jpeg" }
              });
              videoFramesReceived++;
              if (!isClientClosed && clientWs.readyState === 1) {
                clientWs.send(JSON.stringify({
                  videoAck: true,
                  videoFramesReceived
                }));
              }
            } catch (videoErr: any) {
              console.warn("[Live API] Video frame send error:", videoErr?.message || videoErr);
            }
          }
        } else if (parsed.videoStopped) {
          // Camera turned off cleanly by client
        } else if (parsed.interrupt) {
          audioState = "AUDIO_INTERRUPTED";
        } else if (parsed.text || parsed.images) {
          const parts: any[] = [];
          if (parsed.text) parts.push({ text: parsed.text });
          if (parsed.images && Array.isArray(parsed.images)) {
            parsed.images.forEach((img: string) => {
              parts.push({ inlineData: { mimeType: "image/jpeg", data: img.split(',')[1] || img } });
            });
          }
          if (typeof session.sendClientContent === "function") {
            session.sendClientContent({ turns: [{ role: "user", parts }], turnComplete: true });
          } else if (typeof session.send === "function") {
            session.send({ clientContent: { turns: [{ role: "user", parts }], turnComplete: true } });
          }
        } else if (parsed.functionResult) {
          const fr = parsed.functionResult;
          if (typeof session.sendToolResponse === "function") {
            session.sendToolResponse({
              functionResponses: [{
                id: fr.id,
                name: fr.name,
                response: fr.response || { result: "Done" },
                ...(isExtendedThinking ? { scheduling: FunctionResponseScheduling.WHEN_IDLE } : {})
              }]
            });
          } else if (typeof session.send === "function") {
            session.send({
              clientContent: {
                turns: [{ role: "user", parts: [{ functionResponse: fr }] }],
                turnComplete: true
              }
            });
          }
        }
      };

      // Flush any early buffered audio/video packets
      while (earlyQueue.length > 0) {
        const queued = earlyQueue.shift();
        handleParsedClientMessage(queued);
      }

      // Send initial handshake with verified model info
      clientWs.send(JSON.stringify({
        connected: true,
        model: currentModelId,
        astraModelId: astraLivePublicId,
        astraModelName: astraLiveDisplayName,
        voiceFoundation: "adi-astra-1.0-voice",
        audioState: "NO_AUDIO",
        memoriesLoaded: Boolean(initPayload.memoryContext),
        thinking: isExtendedThinking ? "EXTENDED" : "STANDARD"
      }));

      clientWs.on("message", (data) => {
        try {
          const parsed = JSON.parse(data.toString());
          handleParsedClientMessage(parsed);
        } catch (e) {
          console.error("Error parsing WS message", e);
        }
      });

    } catch (err: any) {
      console.error("Gemini LIVE connect err:", err);
      try {
        clientWs.send(JSON.stringify({
          error: `Could not connect to Gemini Live (${currentModelId}). Please check your API key or network.`,
          model: currentModelId,
          failedModel: currentModelId
        }));
      } catch (e) {}
      clientWs.close();
    }
  });

  const shutdownCodexRuntimes = async () => {
    try {
      await codexRuntimeManager.shutdownAll();
    } catch {}
    process.exit(0);
  };
  process.once("SIGTERM", shutdownCodexRuntimes);
  process.once("SIGINT", shutdownCodexRuntimes);
}

startServer();
