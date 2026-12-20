import { getLanguageById, isIndianLanguage, Language, INDIAN_LANGUAGES } from '../config/languages';
import { detectLanguage } from './languageDetector';
import { apiFetch } from '../config/api';

export interface VoiceOption {
  id: string;
  name: string;
  gender: "Male" | "Female";
  personality: string;
  desc: string;
}

export const VOICE_OPTIONS: VoiceOption[] = [
  {
    id: "Nova",
    name: "Nova",
    gender: "Male",
    personality: "Warm Companion",
    desc: "Warm, grounded & approachable — conversational everyday co-pilot with natural rhythm",
  },
  {
    id: "Luna",
    name: "Luna",
    gender: "Female",
    personality: "Expressive Storyteller",
    desc: "Melodic, soothing & emotionally resonant — brings gentle warmth and vivid storytelling flow",
  },
  {
    id: "Sol",
    name: "Sol",
    gender: "Male",
    personality: "Energetic Spark",
    desc: "Bright, upbeat & inquisitive — lively creative partner built for rapid brainstorming",
  },
  {
    id: "Zypher",
    name: "Zypher",
    gender: "Male",
    personality: "Calm Strategist",
    desc: "Deep, poised & reflective — measured analytical presence for deep thinking and calm clarity",
  },
  {
    id: "Kairo",
    name: "Kairo",
    gender: "Female",
    personality: "Precision Specialist",
    desc: "Crisp, focused & articulate — sharp executive clarity with structured, zero-fluff delivery",
  },
  {
    id: "Iris",
    name: "Iris",
    gender: "Male",
    personality: "Bold Mentor",
    desc: "Rich, resonant & decisive — commanding mentor energy with purposeful, confident guidance",
  },
];

const ADI_VOICE_TO_MODEL: Record<string, "Zephyr" | "Aoede" | "Puck" | "Charon" | "Kore" | "Fenrir"> = {
  Nova: "Zephyr",
  Luna: "Aoede",
  Sol: "Puck",
  Zypher: "Charon",
  Kairo: "Kore",
  Iris: "Fenrir",
};

export function normalizeVoiceId(voiceSetting?: string): string {
  const raw = (voiceSetting || "").trim();
  const v = raw.toLowerCase();
  if (v === "luna" || v.includes("aoede")) return "Luna";
  if (v === "kairo" || v.includes("kore") || v === "aura") return "Kairo";
  if (v === "sol" || v.includes("puck")) return "Sol";
  if (v === "zypher" || v.includes("charon")) return "Zypher";
  if (v === "iris" || v.includes("fenrir")) return "Iris";
  if (v === "nova" || v.includes("zephyr") || v === "neo") return "Nova";
  return "Nova";
}

export function resolveBackendVoiceModelName(voiceSetting?: string): "Zephyr" | "Aoede" | "Puck" | "Charon" | "Kore" | "Fenrir" {
  const canonical = normalizeVoiceId(voiceSetting);
  return ADI_VOICE_TO_MODEL[canonical] || "Zephyr";
}

export interface RemoteVoiceConfig {
  ttsModel: string;
  ttsFallbackModel?: string;
  liveModel: string;
  liveExtendedModel?: string;
  prebuiltTtsVoices: string[];
  prebuiltLiveVoices: string[];
  voices?: VoiceOption[];
  presetMapping?: Record<string, { tts: string; live: string; personality?: string; style?: string }>;
  indianLanguages?: Array<{
    id: string;
    name: string;
    native: string;
    bcp47: string;
    iso639_1: string;
    script: string;
  }>;
}

export interface ResolvedVoiceProfile {
  languageObj: Language;
  languageName: string;
  languageCode: string;
  iso639_1: string;
  script: string;
  isIndian: boolean;
  ttsModel: string;
  ttsVoiceName: string;
  liveVoiceName: string;
  presetName: string;
}

let cachedVoiceConfig: RemoteVoiceConfig | null = null;
let inflightConfigPromise: Promise<RemoteVoiceConfig | null> | null = null;

/**
 * Reads the user's persisted voice and language preferences from settings storage.
 */
export function getUserVoiceLanguageSettings(): { voice: string; language: string } {
  let voice = "Nova";
  let language = "Auto Detect";
  if (typeof window === "undefined") return { voice, language };

  try {
    const raw = localStorage.getItem("adi_settings");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (typeof parsed.voice === "string" && parsed.voice.trim()) {
        voice = normalizeVoiceId(parsed.voice);
      }
      if (typeof parsed.language === "string" && parsed.language.trim()) {
        language = parsed.language === "Auto detect option" ? "Auto Detect" : parsed.language.trim();
      }
    }
  } catch {}

  return { voice, language };
}

/**
 * Dynamically fetches voice models and 22 Indian language voice configurations from the backend.
 */
export async function fetchRemoteVoiceConfig(forceRefresh = false): Promise<RemoteVoiceConfig | null> {
  if (cachedVoiceConfig && !forceRefresh) return cachedVoiceConfig;
  if (inflightConfigPromise && !forceRefresh) return inflightConfigPromise;

  inflightConfigPromise = apiFetch("/api/voice/config")
    .then(async (res) => {
      if (!res.ok) return null;
      const data = (await res.json()) as RemoteVoiceConfig;
      cachedVoiceConfig = data;
      return data;
    })
    .catch(() => null)
    .finally(() => {
      inflightConfigPromise = null;
    });

  return inflightConfigPromise;
}

/**
 * Resolves user voice setting (same 6 voices across Live Call & Chat)
 * to the underlying Gemini Live API prebuilt voice model.
 */
export function resolveLiveVoiceName(voiceSetting?: string): string {
  return resolveBackendVoiceModelName(voiceSetting || getUserVoiceLanguageSettings().voice || "Nova");
}

/**
 * Resolves user voice setting to the matching underlying Gemini TTS voice model.
 */
export function resolveTtsVoiceName(voiceSetting?: string, remoteConfig?: RemoteVoiceConfig | null): string {
  const raw = (voiceSetting || getUserVoiceLanguageSettings().voice || "Nova").trim();
  const normalized = normalizeVoiceId(raw);
  const presetMatch = remoteConfig?.presetMapping?.[normalized] || remoteConfig?.presetMapping?.[raw];
  if (presetMatch?.tts) return presetMatch.tts;
  return resolveBackendVoiceModelName(normalized);
}

/**
 * Dynamically resolves the language code, script, TTS model, and voice name
 * using user settings (props or localStorage) and auto-detection when set to Auto Detect.
 */
export function resolveDynamicVoiceConfig(options?: {
  text?: string;
  voiceSetting?: string;
  languageSetting?: string;
  remoteConfig?: RemoteVoiceConfig | null;
}): ResolvedVoiceProfile {
  const stored = getUserVoiceLanguageSettings();
  const chosenVoice = normalizeVoiceId(options?.voiceSetting || stored.voice || "Nova");
  const rawLanguage = (options?.languageSetting || stored.language || "Auto Detect").trim();

  const isAuto =
    !rawLanguage ||
    rawLanguage === "Auto Detect" ||
    rawLanguage === "Auto detect option" ||
    rawLanguage === "Auto";

  let languageObj: Language = getLanguageById(rawLanguage);

  if (isAuto && options?.text) {
    const detected = detectLanguage(options.text);
    if (detected && detected.languageId && detected.languageId !== "Auto Detect") {
      languageObj = getLanguageById(detected.languageId);
    }
  }

  // Ensure Indian language metadata matches backend catalog if present
  const remoteIndian = options?.remoteConfig?.indianLanguages?.find(
    (l) =>
      l.id.toLowerCase() === languageObj.id.toLowerCase() ||
      l.bcp47.toLowerCase() === languageObj.bcp47.toLowerCase()
  );

  const bcp47 = remoteIndian?.bcp47 || languageObj.bcp47 || "en-US";
  const script = remoteIndian?.script || languageObj.script || "Latin";
  const isIndian =
    languageObj.category === "indian" ||
    INDIAN_LANGUAGES.some((il) => il.id.toLowerCase() === languageObj.id.toLowerCase());

  const ttsModel =
    options?.remoteConfig?.ttsModel ||
    languageObj.supportedTtsModels?.find((m) => m.includes("tts")) ||
    "gemini-3.8-flash-lite-tts";

  return {
    languageObj,
    languageName: languageObj.name,
    languageCode: bcp47,
    iso639_1: languageObj.iso639_1,
    script,
    isIndian,
    ttsModel,
    ttsVoiceName: resolveTtsVoiceName(chosenVoice, options?.remoteConfig),
    liveVoiceName: resolveLiveVoiceName(chosenVoice),
    presetName: chosenVoice,
  };
}

/**
 * Synthesizes speech audio (WAV) via the backend Gemini TTS service for all 22 official Indian languages.
 */
export async function synthesizeSpeech(options: {
  text: string;
  voiceSetting?: string;
  languageSetting?: string;
  signal?: AbortSignal;
  profile?: ResolvedVoiceProfile;
}): Promise<{ audioUrl: string; profile: ResolvedVoiceProfile; model?: string; voiceName?: string }> {
  let profile = options.profile;
  if (!profile) {
    const remoteConfig = await fetchRemoteVoiceConfig();
    profile = resolveDynamicVoiceConfig({
      text: options.text,
      voiceSetting: options.voiceSetting,
      languageSetting: options.languageSetting,
      remoteConfig,
    });
  }

  const response = await apiFetch("/api/tts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: options.signal,
    body: JSON.stringify({
      text: options.text,
      language: profile.languageName,
      languageCode: profile.languageCode,
      script: profile.script,
      voice: profile.presetName,
      ttsModel: profile.ttsModel,
    }),
  });

  if (!response.ok) {
    const errBody = await response.json().catch(() => ({}));
    throw new Error(errBody?.error || `TTS request failed (${response.status})`);
  }

  const data = await response.json();
  if (!data?.audioBase64) {
    throw new Error("TTS response missing audio payload");
  }

  const binary = atob(data.audioBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  // If the server returned headerless PCM (e.g. audio/L16) instead of a RIFF WAV container, wrap it in a 44-byte WAV header
  const hasRiffHeader =
    bytes.length >= 12 &&
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46;   // F
  const returnedMime = String(data.mimeType || "audio/wav").toLowerCase();
  const needsWavHeader = !hasRiffHeader && (returnedMime.includes("l16") || returnedMime.includes("pcm"));

  let blob: Blob;
  if (needsWavHeader) {
    const rateMatch = returnedMime.match(/rate=(\d+)/);
    const sampleRate = rateMatch ? parseInt(rateMatch[1], 10) : 24000;
    const wavHeader = new ArrayBuffer(44);
    const view = new DataView(wavHeader);
    const writeStr = (offset: number, str: string) => {
      for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
    };
    writeStr(0, "RIFF");
    view.setUint32(4, 36 + bytes.byteLength, true);
    writeStr(8, "WAVE");
    writeStr(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, "data");
    view.setUint32(40, bytes.byteLength, true);
    blob = new Blob([wavHeader, bytes], { type: "audio/wav" });
  } else {
    blob = new Blob([bytes], { type: data.mimeType || "audio/wav" });
  }

  const audioUrl = URL.createObjectURL(blob);

  return {
    audioUrl,
    profile,
    model: typeof data.model === "string" ? data.model : undefined,
    voiceName: typeof data.voiceName === "string" ? data.voiceName : undefined,
  };
}

/**
 * Fallback voice selector for browser SpeechSynthesis adhering to multilingual requirements.
 */
export const applyVoiceSettings = (
  utterance: SpeechSynthesisUtterance,
  voices: SpeechSynthesisVoice[],
  voiceSetting: string,
  localVoiceType?: string,
  languageId?: string,
  lockedProfile?: ResolvedVoiceProfile,
  lockedVoice?: SpeechSynthesisVoice
): SpeechSynthesisVoice | undefined => {
  const stored = getUserVoiceLanguageSettings();
  const setting = normalizeVoiceId(voiceSetting || stored.voice || "Nova");
  const effectiveLangId = languageId || stored.language;

  let pitch = 1.0;
  let rate = 1.0;

  if (setting === "Luna") {
    // Expressive Storyteller (Aoede)
    pitch = 1.04;
    rate = 0.98;
  } else if (setting === "Kairo") {
    // Precision Specialist (Kore)
    pitch = 1.08;
    rate = 1.04;
  } else if (setting === "Sol") {
    // Energetic Spark (Puck)
    pitch = 1.06;
    rate = 1.07;
  } else if (setting === "Zypher") {
    // Calm Strategist (Charon)
    pitch = 0.86;
    rate = 0.95;
  } else if (setting === "Iris") {
    // Bold Mentor (Fenrir)
    pitch = 0.84;
    rate = 0.98;
  } else {
    // Nova: Warm Companion (Zephyr)
    pitch = 0.96;
    rate = 1.0;
  }

  utterance.pitch = pitch;
  utterance.rate = rate;

  const profile =
    lockedProfile ||
    resolveDynamicVoiceConfig({
      text: utterance.text,
      voiceSetting: setting,
      languageSetting: effectiveLangId,
    });

  const targetLangCode = profile.iso639_1;
  const targetBcp47 = profile.languageCode;

  if (targetBcp47) {
    utterance.lang = targetBcp47;
  }

  if (lockedVoice) {
    utterance.voice = lockedVoice;
    utterance.lang = lockedVoice.lang || targetBcp47 || "en-US";
    return lockedVoice;
  }

  if (!voices || voices.length === 0) return undefined;

  const isFemalePreferred = setting === "Luna" || setting === "Kairo" || localVoiceType === "Female";
  const isMalePreferred = setting === "Nova" || setting === "Sol" || setting === "Zypher" || setting === "Iris" || localVoiceType === "Male";

  let selectedVoice: SpeechSynthesisVoice | undefined;

  // 1. Try to find voice matching exact target BCP-47 or ISO-639 code
  if (targetLangCode && targetLangCode !== "en" && targetLangCode !== "auto") {
    const matchingVoices = voices.filter((v) => {
      const vLang = v.lang.toLowerCase();
      return (
        vLang === targetBcp47.toLowerCase() ||
        vLang.startsWith(targetLangCode.toLowerCase() + "-") ||
        vLang === targetLangCode.toLowerCase()
      );
    });

    if (matchingVoices.length > 0) {
      if (isFemalePreferred) {
        selectedVoice =
          matchingVoices.find((v) => /female|woman|girl|kalpana|geeta|shruti|aditi|vani|zira|samantha|lekha/i.test(v.name)) ||
          matchingVoices.find((v) => !/male|man|david|rishi|hemanth|madhav/i.test(v.name)) ||
          matchingVoices[0];
      } else if (isMalePreferred) {
        selectedVoice =
          matchingVoices.find((v) => /male|man|boy|rishi|hemanth|madhav|david|mark|alex/i.test(v.name)) ||
          matchingVoices[0];
      } else {
        selectedVoice = matchingVoices[0];
      }
    }
  }

  // 2. Fallback for Indian languages: Hindi or Indian English voice
  if (!selectedVoice && (isIndianLanguage(effectiveLangId || "") || isIndianLanguage(targetLangCode))) {
    const hiVoices = voices.filter((v) => v.lang.toLowerCase().startsWith("hi") || /hindi/i.test(v.name));
    if (hiVoices.length > 0) {
      selectedVoice = hiVoices[0];
    } else {
      const enInVoices = voices.filter((v) => v.lang.toLowerCase().startsWith("en-in") || /india/i.test(v.name));
      if (enInVoices.length > 0) {
        if (isFemalePreferred) {
          selectedVoice = enInVoices.find((v) => /female|aditi|kalpana|geeta|shruti|vani/i.test(v.name)) || enInVoices[0];
        } else if (isMalePreferred) {
          selectedVoice = enInVoices.find((v) => /male|rishi|hemanth|madhav/i.test(v.name)) || enInVoices[0];
        } else {
          selectedVoice = enInVoices[0];
        }
      }
    }
  }

  // 3. Fallback to English voices or general voices
  if (!selectedVoice) {
    const enVoices = voices.filter((v) => v.lang.toLowerCase().startsWith("en"));
    const availableVoices = enVoices.length > 0 ? enVoices : voices;

    if (setting === "Luna") {
      selectedVoice = availableVoices.find((v) => /Female|Samantha|Victoria|Zira|Karen|Google US English/i.test(v.name)) || availableVoices[0];
    } else if (setting === "Kairo") {
      selectedVoice =
        availableVoices.find((v) => /UK|Great Britain|Fiona|Tessa|Hazel|Moira|Google UK English|Female/i.test(v.name)) ||
        availableVoices[1] ||
        availableVoices[0];
    } else if (isMalePreferred) {
      selectedVoice =
        availableVoices.find((v) => /Male|David|Mark|Alex|Arthur|Aaron|Daniel|Rishi|rjs/i.test(v.name)) ||
        availableVoices[availableVoices.length - 1];
    } else {
      selectedVoice = availableVoices.find((v) => /Female|Zira|Samantha/i.test(v.name)) || availableVoices[0];
    }
  }

  if (selectedVoice) {
    utterance.voice = selectedVoice;
    utterance.lang = selectedVoice.lang || targetBcp47 || "en-US";
  } else if (targetBcp47) {
    utterance.lang = targetBcp47;
  }
  return selectedVoice;
};
