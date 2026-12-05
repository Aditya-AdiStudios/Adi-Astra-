export const INDIAN_LANGUAGE_TTS_CATALOG = [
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

export function resolveIndianLanguageMeta(input?: string) {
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

export const ADI_VOICE_PROFILES: Record<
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

export function resolveCanonicalAdiVoice(voiceInput?: string): keyof typeof ADI_VOICE_PROFILES {
  const v = (voiceInput || "").trim().toLowerCase();
  if (v === "luna" || v.includes("aoede")) return "Luna";
  if (v === "kairo" || v.includes("kore") || v === "aura") return "Kairo";
  if (v === "sol" || v.includes("puck")) return "Sol";
  if (v === "zypher" || v.includes("charon")) return "Zypher";
  if (v === "iris" || v.includes("fenrir")) return "Iris";
  if (v === "nova" || v.includes("zephyr") || v === "neo") return "Nova";
  return "Nova";
}

export function resolveServerVoiceName(voiceInput?: string, _mode: "tts" | "live" = "tts"): string {
  const canonical = resolveCanonicalAdiVoice(voiceInput);
  return ADI_VOICE_PROFILES[canonical].modelName;
}
