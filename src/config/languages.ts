export interface Language {
  id: string;
  name: string;
  native: string;
  bcp47: string;
  iso639_1: string;
  script: string;
  direction: "ltr" | "rtl";
  supportedTextModels: string[];
  supportedSttModels: string[];
  supportedTtsModels: string[];
  transliterationSupport: boolean;
  voiceAvailability: boolean;
  translationAvailability: boolean;
  category: "auto" | "indian" | "main" | "other";
  emoji?: string;
  aliases?: string[];
  romanizedKeywords?: string[];
}

const DEFAULT_TEXT_MODELS = ["gemini-3.8-flash", "gemini-4-hydrogen", "gemini-3.1-flash-lite", "gpt-4o", "gpt-4o-mini", "claude-3-5-sonnet"];
const DEFAULT_STT_MODELS = ["browser-speech-recognition", "gemini-live", "whisper"];
const DEFAULT_TTS_MODELS = ["gemini-3.8-flash-lite-tts", "gemini-live", "web-speech-synthesis"];

export const AUTO_LANGUAGE: Language = {
  id: "Auto Detect",
  name: "Auto",
  native: "Detect language automatically",
  bcp47: "en-US",
  iso639_1: "auto",
  script: "Universal / Multilingual",
  direction: "ltr",
  supportedTextModels: DEFAULT_TEXT_MODELS,
  supportedSttModels: DEFAULT_STT_MODELS,
  supportedTtsModels: DEFAULT_TTS_MODELS,
  transliterationSupport: true,
  voiceAvailability: true,
  translationAvailability: true,
  category: "auto",
  emoji: "🌐",
  aliases: ["auto", "detect", "automatic", "default", "auto detect", "auto detect option"]
};

export const ENGLISH_LANGUAGE: Language = {
  id: "English",
  name: "English",
  native: "English",
  bcp47: "en-US",
  iso639_1: "en",
  script: "Latin",
  direction: "ltr",
  supportedTextModels: DEFAULT_TEXT_MODELS,
  supportedSttModels: DEFAULT_STT_MODELS,
  supportedTtsModels: DEFAULT_TTS_MODELS,
  transliterationSupport: false,
  voiceAvailability: true,
  translationAvailability: true,
  category: "main",
  emoji: "🇬🇧",
  aliases: ["eng", "en"]
};

export const INDIAN_LANGUAGES: Language[] = [
  {
    id: "Assamese",
    name: "Assamese",
    native: "অসমীয়া",
    bcp47: "as-IN",
    iso639_1: "as",
    script: "Bengali",
    direction: "ltr",
    supportedTextModels: DEFAULT_TEXT_MODELS,
    supportedSttModels: DEFAULT_STT_MODELS,
    supportedTtsModels: DEFAULT_TTS_MODELS,
    transliterationSupport: true,
    voiceAvailability: true,
    translationAvailability: true,
    category: "indian",
    emoji: "🇮🇳",
    aliases: ["asm", "oxomiya", "asamiya"],
    romanizedKeywords: ["kene", "asa", "ase", "mor", "apuni", "bhal", "dhanyabad", "korok"]
  },
  {
    id: "Bengali",
    name: "Bengali",
    native: "বাংলা",
    bcp47: "bn-IN",
    iso639_1: "bn",
    script: "Bengali",
    direction: "ltr",
    supportedTextModels: DEFAULT_TEXT_MODELS,
    supportedSttModels: DEFAULT_STT_MODELS,
    supportedTtsModels: DEFAULT_TTS_MODELS,
    transliterationSupport: true,
    voiceAvailability: true,
    translationAvailability: true,
    category: "indian",
    emoji: "🇮🇳",
    aliases: ["bangla", "ben", "bn", "banglish"],
    romanizedKeywords: ["kemon", "acho", "achen", "bhalo", "amake", "bolo", "bolun", "korun", "korte", "hobe", "ki", "kintu", "ami", "tumi", "apni", "dhonnobad", "shob"]
  },
  {
    id: "Bodo",
    name: "Bodo",
    native: "बड़ो",
    bcp47: "brx-IN",
    iso639_1: "brx",
    script: "Devanagari",
    direction: "ltr",
    supportedTextModels: DEFAULT_TEXT_MODELS,
    supportedSttModels: DEFAULT_STT_MODELS,
    supportedTtsModels: DEFAULT_TTS_MODELS,
    transliterationSupport: true,
    voiceAvailability: true,
    translationAvailability: true,
    category: "indian",
    emoji: "🇮🇳",
    aliases: ["boro", "brx"]
  },
  {
    id: "Dogri",
    name: "Dogri",
    native: "डोगरी",
    bcp47: "doi-IN",
    iso639_1: "doi",
    script: "Devanagari",
    direction: "ltr",
    supportedTextModels: DEFAULT_TEXT_MODELS,
    supportedSttModels: DEFAULT_STT_MODELS,
    supportedTtsModels: DEFAULT_TTS_MODELS,
    transliterationSupport: true,
    voiceAvailability: true,
    translationAvailability: true,
    category: "indian",
    emoji: "🇮🇳",
    aliases: ["dgr", "doi"]
  },
  {
    id: "Gujarati",
    name: "Gujarati",
    native: "ગુજરાતી",
    bcp47: "gu-IN",
    iso639_1: "gu",
    script: "Gujarati",
    direction: "ltr",
    supportedTextModels: DEFAULT_TEXT_MODELS,
    supportedSttModels: DEFAULT_STT_MODELS,
    supportedTtsModels: DEFAULT_TTS_MODELS,
    transliterationSupport: true,
    voiceAvailability: true,
    translationAvailability: true,
    category: "indian",
    emoji: "🇮🇳",
    aliases: ["guj", "gu", "gujrati"],
    romanizedKeywords: ["kem", "cho", "mane", "kaho", "aapo", "shu", "tamne", "hu", "nathi", "saras", "aabhar", "chhe"]
  },
  {
    id: "Hindi",
    name: "Hindi",
    native: "हिन्दी",
    bcp47: "hi-IN",
    iso639_1: "hi",
    script: "Devanagari",
    direction: "ltr",
    supportedTextModels: DEFAULT_TEXT_MODELS,
    supportedSttModels: DEFAULT_STT_MODELS,
    supportedTtsModels: DEFAULT_TTS_MODELS,
    transliterationSupport: true,
    voiceAvailability: true,
    translationAvailability: true,
    category: "indian",
    emoji: "🇮🇳",
    aliases: ["hin", "hi", "hinglish"],
    romanizedKeywords: [
      "kaise", "kese", "kaisa", "kaisi", "kya", "haal", "karo", "kare", "karna", "batao",
      "bataiye", "mujhe", "mera", "meri", "mere", "aap", "tum", "hum", "nahi", "nhi",
      "haan", "theek", "thik", "accha", "acha", "bana", "ke", "do", "samjhao", "chahiye",
      "lagta", "raha", "rahi", "hai", "hain", "kuch", "shukriya", "dhanyawad", "namaste",
      "namaskar", "kripya", "lekin", "kyun", "kyu", "kab", "kaha", "kahan", "kitna", "yaar", "bhai"
    ]
  },
  {
    id: "Kannada",
    name: "Kannada",
    native: "ಕನ್ನಡ",
    bcp47: "kn-IN",
    iso639_1: "kn",
    script: "Kannada",
    direction: "ltr",
    supportedTextModels: DEFAULT_TEXT_MODELS,
    supportedSttModels: DEFAULT_STT_MODELS,
    supportedTtsModels: DEFAULT_TTS_MODELS,
    transliterationSupport: true,
    voiceAvailability: true,
    translationAvailability: true,
    category: "indian",
    emoji: "🇮🇳",
    aliases: ["kan", "kn", "kanglish"],
    romanizedKeywords: ["hegiddira", "hegidhdhira", "nanage", "heli", "maadi", "namaskara", "dhanyavada", "yenu", "yaavaga", "elli", "howdu", "illa", "beku"]
  },
  {
    id: "Kashmiri",
    name: "Kashmiri",
    native: "کٲشُر / कश्मीरी",
    bcp47: "ks-IN",
    iso639_1: "ks",
    script: "Perso-Arabic / Devanagari",
    direction: "rtl",
    supportedTextModels: DEFAULT_TEXT_MODELS,
    supportedSttModels: DEFAULT_STT_MODELS,
    supportedTtsModels: DEFAULT_TTS_MODELS,
    transliterationSupport: true,
    voiceAvailability: true,
    translationAvailability: true,
    category: "indian",
    emoji: "🇮🇳",
    aliases: ["kas", "ks", "koshur", "کٲشُر"]
  },
  {
    id: "Konkani",
    name: "Konkani",
    native: "कोंकणी",
    bcp47: "kok-IN",
    iso639_1: "kok",
    script: "Devanagari",
    direction: "ltr",
    supportedTextModels: DEFAULT_TEXT_MODELS,
    supportedSttModels: DEFAULT_STT_MODELS,
    supportedTtsModels: DEFAULT_TTS_MODELS,
    transliterationSupport: true,
    voiceAvailability: true,
    translationAvailability: true,
    category: "indian",
    emoji: "🇮🇳",
    aliases: ["kok", "konkan"]
  },
  {
    id: "Maithili",
    name: "Maithili",
    native: "मैथिली",
    bcp47: "mai-IN",
    iso639_1: "mai",
    script: "Devanagari",
    direction: "ltr",
    supportedTextModels: DEFAULT_TEXT_MODELS,
    supportedSttModels: DEFAULT_STT_MODELS,
    supportedTtsModels: DEFAULT_TTS_MODELS,
    transliterationSupport: true,
    voiceAvailability: true,
    translationAvailability: true,
    category: "indian",
    emoji: "🇮🇳",
    aliases: ["mai", "tirhuta"]
  },
  {
    id: "Malayalam",
    name: "Malayalam",
    native: "മലയാളം",
    bcp47: "ml-IN",
    iso639_1: "ml",
    script: "Malayalam",
    direction: "ltr",
    supportedTextModels: DEFAULT_TEXT_MODELS,
    supportedSttModels: DEFAULT_STT_MODELS,
    supportedTtsModels: DEFAULT_TTS_MODELS,
    transliterationSupport: true,
    voiceAvailability: true,
    translationAvailability: true,
    category: "indian",
    emoji: "🇮🇳",
    aliases: ["mal", "ml", "manglish"],
    romanizedKeywords: ["enganeyund", "sugham", "enikku", "parayoo", "cheyyuka", "nanni", "aano", "alla", "athe", "enthannu"]
  },
  {
    id: "Manipuri",
    name: "Manipuri",
    native: "মৈতৈলোন্",
    bcp47: "mni-IN",
    iso639_1: "mni",
    script: "Bengali / Meitei Mayek",
    direction: "ltr",
    supportedTextModels: DEFAULT_TEXT_MODELS,
    supportedSttModels: DEFAULT_STT_MODELS,
    supportedTtsModels: DEFAULT_TTS_MODELS,
    transliterationSupport: true,
    voiceAvailability: true,
    translationAvailability: true,
    category: "indian",
    emoji: "🇮🇳",
    aliases: ["mni", "meitei", "meiteilon", "manipuri (meitei)"]
  },
  {
    id: "Marathi",
    name: "Marathi",
    native: "मराठी",
    bcp47: "mr-IN",
    iso639_1: "mr",
    script: "Devanagari",
    direction: "ltr",
    supportedTextModels: DEFAULT_TEXT_MODELS,
    supportedSttModels: DEFAULT_STT_MODELS,
    supportedTtsModels: DEFAULT_TTS_MODELS,
    transliterationSupport: true,
    voiceAvailability: true,
    translationAvailability: true,
    category: "indian",
    emoji: "🇮🇳",
    aliases: ["mar", "mr"],
    romanizedKeywords: ["kasa", "ahes", "ahe", "aahat", "mala", "sanga", "kara", "dya", "kay", "kashi", "namaskar", "dhanyavad", "kuthe", "kadhi", "ho", "nahi"]
  },
  {
    id: "Nepali",
    name: "Nepali",
    native: "नेपाली",
    bcp47: "ne-IN",
    iso639_1: "ne",
    script: "Devanagari",
    direction: "ltr",
    supportedTextModels: DEFAULT_TEXT_MODELS,
    supportedSttModels: DEFAULT_STT_MODELS,
    supportedTtsModels: DEFAULT_TTS_MODELS,
    transliterationSupport: true,
    voiceAvailability: true,
    translationAvailability: true,
    category: "indian",
    emoji: "🇳🇵",
    aliases: ["nep", "ne"],
    romanizedKeywords: ["kasto", "chha", "tapai", "hunchha", "namaste", "dhanyabad", "ramro"]
  },
  {
    id: "Odia",
    name: "Odia",
    native: "ଓଡ଼ିଆ",
    bcp47: "or-IN",
    iso639_1: "or",
    script: "Odia",
    direction: "ltr",
    supportedTextModels: DEFAULT_TEXT_MODELS,
    supportedSttModels: DEFAULT_STT_MODELS,
    supportedTtsModels: DEFAULT_TTS_MODELS,
    transliterationSupport: true,
    voiceAvailability: true,
    translationAvailability: true,
    category: "indian",
    emoji: "🇮🇳",
    aliases: ["oriya", "or", "odi"],
    romanizedKeywords: ["kemiti", "achhanti", "mote", "kara", "kuha", "apana", "dhanyabad"]
  },
  {
    id: "Punjabi",
    name: "Punjabi",
    native: "ਪੰਜਾਬੀ",
    bcp47: "pa-IN",
    iso639_1: "pa",
    script: "Gurmukhi",
    direction: "ltr",
    supportedTextModels: DEFAULT_TEXT_MODELS,
    supportedSttModels: DEFAULT_STT_MODELS,
    supportedTtsModels: DEFAULT_TTS_MODELS,
    transliterationSupport: true,
    voiceAvailability: true,
    translationAvailability: true,
    category: "indian",
    emoji: "🇮🇳",
    aliases: ["pan", "pa", "pun"],
    romanizedKeywords: ["kidda", "kiddan", "haal", "chal", "mainu", "dasso", "karo", "sat", "sri", "akal", "hanji", "nahin", "tusi", "changa"]
  },
  {
    id: "Sanskrit",
    name: "Sanskrit",
    native: "संस्कृतम्",
    bcp47: "sa-IN",
    iso639_1: "sa",
    script: "Devanagari",
    direction: "ltr",
    supportedTextModels: DEFAULT_TEXT_MODELS,
    supportedSttModels: DEFAULT_STT_MODELS,
    supportedTtsModels: DEFAULT_TTS_MODELS,
    transliterationSupport: true,
    voiceAvailability: true,
    translationAvailability: true,
    category: "indian",
    emoji: "🇮🇳",
    aliases: ["san", "sa"],
    romanizedKeywords: ["namaste", "namaskar", "bhavati", "asti", "kathamasthi", "dhanyavada", "krupaya"]
  },
  {
    id: "Santali",
    name: "Santali",
    native: "ᱥᱟᱱᱛᱟᱲᱤ",
    bcp47: "sat-IN",
    iso639_1: "sat",
    script: "Ol Chiki",
    direction: "ltr",
    supportedTextModels: DEFAULT_TEXT_MODELS,
    supportedSttModels: DEFAULT_STT_MODELS,
    supportedTtsModels: DEFAULT_TTS_MODELS,
    transliterationSupport: true,
    voiceAvailability: true,
    translationAvailability: true,
    category: "indian",
    emoji: "🇮🇳",
    aliases: ["sat", "ol chiki", "santhali"]
  },
  {
    id: "Sindhi",
    name: "Sindhi",
    native: "سنڌي / सिन्धी",
    bcp47: "sd-IN",
    iso639_1: "sd",
    script: "Arabic / Devanagari",
    direction: "rtl",
    supportedTextModels: DEFAULT_TEXT_MODELS,
    supportedSttModels: DEFAULT_STT_MODELS,
    supportedTtsModels: DEFAULT_TTS_MODELS,
    transliterationSupport: true,
    voiceAvailability: true,
    translationAvailability: true,
    category: "indian",
    emoji: "🇮🇳",
    aliases: ["snd", "sd", "सिन्धी"]
  },
  {
    id: "Tamil",
    name: "Tamil",
    native: "தமிழ்",
    bcp47: "ta-IN",
    iso639_1: "ta",
    script: "Tamil",
    direction: "ltr",
    supportedTextModels: DEFAULT_TEXT_MODELS,
    supportedSttModels: DEFAULT_STT_MODELS,
    supportedTtsModels: DEFAULT_TTS_MODELS,
    transliterationSupport: true,
    voiceAvailability: true,
    translationAvailability: true,
    category: "indian",
    emoji: "🇮🇳",
    aliases: ["tam", "ta", "tanglish"],
    romanizedKeywords: ["epdi", "eppadi", "irukeenga", "irukinga", "irukken", "naan", "enakku", "sollunga", "sollu", "panna", "pannunga", "vanakkam", "nandri", "romba", "nalla", "enna", "ethu", "enga", "eppo", "aama", "illa"]
  },
  {
    id: "Telugu",
    name: "Telugu",
    native: "తెలుగు",
    bcp47: "te-IN",
    iso639_1: "te",
    script: "Telugu",
    direction: "ltr",
    supportedTextModels: DEFAULT_TEXT_MODELS,
    supportedSttModels: DEFAULT_STT_MODELS,
    supportedTtsModels: DEFAULT_TTS_MODELS,
    transliterationSupport: true,
    voiceAvailability: true,
    translationAvailability: true,
    category: "indian",
    emoji: "🇮🇳",
    aliases: ["tel", "te", "telugish"],
    romanizedKeywords: ["ela", "unnaru", "unnavu", "naaku", "cheppandi", "cheppu", "cheyandi", "namaskaram", "dhanyavadalu", "enti", "eppudu", "ekkada", "avunu", "kaadu", "chala", "bagundi"]
  },
  {
    id: "Urdu",
    name: "Urdu",
    native: "اردو",
    bcp47: "ur-IN",
    iso639_1: "ur",
    script: "Perso-Arabic",
    direction: "rtl",
    supportedTextModels: DEFAULT_TEXT_MODELS,
    supportedSttModels: DEFAULT_STT_MODELS,
    supportedTtsModels: DEFAULT_TTS_MODELS,
    transliterationSupport: true,
    voiceAvailability: true,
    translationAvailability: true,
    category: "indian",
    emoji: "🇮🇳",
    aliases: ["urd", "ur", "उर्दू"],
    romanizedKeywords: ["kaise", "hain", "aap", "mujhe", "bataiye", "kijiye", "shukriya", "janab", "kya", "haal", "chal", "bohot", "khoob"]
  }
];

export const OTHER_LANGUAGES: Language[] = [
  { id: "Arabic", name: "Arabic", native: "العربية", bcp47: "ar-SA", iso639_1: "ar", script: "Arabic", direction: "rtl", supportedTextModels: DEFAULT_TEXT_MODELS, supportedSttModels: DEFAULT_STT_MODELS, supportedTtsModels: DEFAULT_TTS_MODELS, transliterationSupport: true, voiceAvailability: true, translationAvailability: true, category: "other", emoji: "🇸🇦", aliases: ["ara"] },
  { id: "Chinese (Simplified)", name: "Chinese (Simplified)", native: "简体中文", bcp47: "zh-CN", iso639_1: "zh", script: "Han", direction: "ltr", supportedTextModels: DEFAULT_TEXT_MODELS, supportedSttModels: DEFAULT_STT_MODELS, supportedTtsModels: DEFAULT_TTS_MODELS, transliterationSupport: true, voiceAvailability: true, translationAvailability: true, category: "other", emoji: "🇨🇳", aliases: ["mandarin", "chinese", "pinyin"] },
  { id: "Chinese (Traditional)", name: "Chinese (Traditional)", native: "繁體中文", bcp47: "zh-TW", iso639_1: "zh", script: "Han", direction: "ltr", supportedTextModels: DEFAULT_TEXT_MODELS, supportedSttModels: DEFAULT_STT_MODELS, supportedTtsModels: DEFAULT_TTS_MODELS, transliterationSupport: true, voiceAvailability: true, translationAvailability: true, category: "other", emoji: "🇹🇼", aliases: ["cantonese", "taiwan"] },
  { id: "Dutch", name: "Dutch", native: "Nederlands", bcp47: "nl-NL", iso639_1: "nl", script: "Latin", direction: "ltr", supportedTextModels: DEFAULT_TEXT_MODELS, supportedSttModels: DEFAULT_STT_MODELS, supportedTtsModels: DEFAULT_TTS_MODELS, transliterationSupport: false, voiceAvailability: true, translationAvailability: true, category: "other", emoji: "🇳🇱", aliases: ["nld"] },
  { id: "English (United Kingdom)", name: "English (United Kingdom)", native: "English (UK)", bcp47: "en-GB", iso639_1: "en", script: "Latin", direction: "ltr", supportedTextModels: DEFAULT_TEXT_MODELS, supportedSttModels: DEFAULT_STT_MODELS, supportedTtsModels: DEFAULT_TTS_MODELS, transliterationSupport: false, voiceAvailability: true, translationAvailability: true, category: "other", emoji: "🇬🇧", aliases: ["uk", "british"] },
  { id: "English (United States)", name: "English (United States)", native: "English (US)", bcp47: "en-US", iso639_1: "en", script: "Latin", direction: "ltr", supportedTextModels: DEFAULT_TEXT_MODELS, supportedSttModels: DEFAULT_STT_MODELS, supportedTtsModels: DEFAULT_TTS_MODELS, transliterationSupport: false, voiceAvailability: true, translationAvailability: true, category: "other", emoji: "🇺🇸", aliases: ["us", "american"] },
  { id: "French", name: "French", native: "Français", bcp47: "fr-FR", iso639_1: "fr", script: "Latin", direction: "ltr", supportedTextModels: DEFAULT_TEXT_MODELS, supportedSttModels: DEFAULT_STT_MODELS, supportedTtsModels: DEFAULT_TTS_MODELS, transliterationSupport: false, voiceAvailability: true, translationAvailability: true, category: "other", emoji: "🇫🇷", aliases: ["fra"] },
  { id: "German", name: "German", native: "Deutsch", bcp47: "de-DE", iso639_1: "de", script: "Latin", direction: "ltr", supportedTextModels: DEFAULT_TEXT_MODELS, supportedSttModels: DEFAULT_STT_MODELS, supportedTtsModels: DEFAULT_TTS_MODELS, transliterationSupport: false, voiceAvailability: true, translationAvailability: true, category: "other", emoji: "🇩🇪", aliases: ["deu"] },
  { id: "Indonesian", name: "Indonesian", native: "Bahasa Indonesia", bcp47: "id-ID", iso639_1: "id", script: "Latin", direction: "ltr", supportedTextModels: DEFAULT_TEXT_MODELS, supportedSttModels: DEFAULT_STT_MODELS, supportedTtsModels: DEFAULT_TTS_MODELS, transliterationSupport: false, voiceAvailability: true, translationAvailability: true, category: "other", emoji: "🇮🇩", aliases: ["ind"] },
  { id: "Italian", name: "Italian", native: "Italiano", bcp47: "it-IT", iso639_1: "it", script: "Latin", direction: "ltr", supportedTextModels: DEFAULT_TEXT_MODELS, supportedSttModels: DEFAULT_STT_MODELS, supportedTtsModels: DEFAULT_TTS_MODELS, transliterationSupport: false, voiceAvailability: true, translationAvailability: true, category: "other", emoji: "🇮🇹", aliases: ["ita"] },
  { id: "Japanese", name: "Japanese", native: "日本語", bcp47: "ja-JP", iso639_1: "ja", script: "Kanji / Kana", direction: "ltr", supportedTextModels: DEFAULT_TEXT_MODELS, supportedSttModels: DEFAULT_STT_MODELS, supportedTtsModels: DEFAULT_TTS_MODELS, transliterationSupport: true, voiceAvailability: true, translationAvailability: true, category: "other", emoji: "🇯🇵", aliases: ["jpn", "nihongo", "romaji"] },
  { id: "Korean", name: "Korean", native: "한국어", bcp47: "ko-KR", iso639_1: "ko", script: "Hangul", direction: "ltr", supportedTextModels: DEFAULT_TEXT_MODELS, supportedSttModels: DEFAULT_STT_MODELS, supportedTtsModels: DEFAULT_TTS_MODELS, transliterationSupport: true, voiceAvailability: true, translationAvailability: true, category: "other", emoji: "🇰🇷", aliases: ["kor", "hangul"] },
  { id: "Portuguese", name: "Portuguese", native: "Português", bcp47: "pt-PT", iso639_1: "pt", script: "Latin", direction: "ltr", supportedTextModels: DEFAULT_TEXT_MODELS, supportedSttModels: DEFAULT_STT_MODELS, supportedTtsModels: DEFAULT_TTS_MODELS, transliterationSupport: false, voiceAvailability: true, translationAvailability: true, category: "other", emoji: "🇵🇹", aliases: ["por"] },
  { id: "Russian", name: "Russian", native: "Русский", bcp47: "ru-RU", iso639_1: "ru", script: "Cyrillic", direction: "ltr", supportedTextModels: DEFAULT_TEXT_MODELS, supportedSttModels: DEFAULT_STT_MODELS, supportedTtsModels: DEFAULT_TTS_MODELS, transliterationSupport: true, voiceAvailability: true, translationAvailability: true, category: "other", emoji: "🇷🇺", aliases: ["rus"] },
  { id: "Sinhala", name: "Sinhala", native: "සිංහල", bcp47: "si-LK", iso639_1: "si", script: "Sinhala", direction: "ltr", supportedTextModels: DEFAULT_TEXT_MODELS, supportedSttModels: DEFAULT_STT_MODELS, supportedTtsModels: DEFAULT_TTS_MODELS, transliterationSupport: true, voiceAvailability: true, translationAvailability: true, category: "other", emoji: "🇱🇰", aliases: ["sin"] },
  { id: "Spanish", name: "Spanish", native: "Español", bcp47: "es-ES", iso639_1: "es", script: "Latin", direction: "ltr", supportedTextModels: DEFAULT_TEXT_MODELS, supportedSttModels: DEFAULT_STT_MODELS, supportedTtsModels: DEFAULT_TTS_MODELS, transliterationSupport: false, voiceAvailability: true, translationAvailability: true, category: "other", emoji: "🇪🇸", aliases: ["spa"] },
  { id: "Thai", name: "Thai", native: "ไทย", bcp47: "th-TH", iso639_1: "th", script: "Thai", direction: "ltr", supportedTextModels: DEFAULT_TEXT_MODELS, supportedSttModels: DEFAULT_STT_MODELS, supportedTtsModels: DEFAULT_TTS_MODELS, transliterationSupport: true, voiceAvailability: true, translationAvailability: true, category: "other", emoji: "🇹🇭", aliases: ["tha"] },
  { id: "Turkish", name: "Turkish", native: "Türkçe", bcp47: "tr-TR", iso639_1: "tr", script: "Latin", direction: "ltr", supportedTextModels: DEFAULT_TEXT_MODELS, supportedSttModels: DEFAULT_STT_MODELS, supportedTtsModels: DEFAULT_TTS_MODELS, transliterationSupport: false, voiceAvailability: true, translationAvailability: true, category: "other", emoji: "🇹🇷", aliases: ["tur"] },
  { id: "Vietnamese", name: "Vietnamese", native: "Tiếng Việt", bcp47: "vi-VN", iso639_1: "vi", script: "Latin", direction: "ltr", supportedTextModels: DEFAULT_TEXT_MODELS, supportedSttModels: DEFAULT_STT_MODELS, supportedTtsModels: DEFAULT_TTS_MODELS, transliterationSupport: false, voiceAvailability: true, translationAvailability: true, category: "other", emoji: "🇻🇳", aliases: ["vie"] }
];

export const ALL_LANGUAGES: Language[] = [
  AUTO_LANGUAGE,
  ENGLISH_LANGUAGE,
  ...INDIAN_LANGUAGES,
  ...OTHER_LANGUAGES
];

/**
 * Returns a language object by matching its ID, name, code, or alias.
 */
export function getLanguageById(idOrCode: string): Language {
  if (!idOrCode) return AUTO_LANGUAGE;
  const clean = idOrCode.trim().toLowerCase();
  
  if (
    clean === "auto detect" ||
    clean === "auto detect option" ||
    clean === "auto" ||
    clean === "default"
  ) {
    return AUTO_LANGUAGE;
  }
  
  const found = ALL_LANGUAGES.find(l => 
    l.id.toLowerCase() === clean || 
    l.name.toLowerCase() === clean ||
    l.native.toLowerCase() === clean ||
    l.iso639_1.toLowerCase() === clean ||
    (l.aliases && l.aliases.some(a => a.toLowerCase() === clean))
  );
  
  return found || {
    id: idOrCode,
    name: idOrCode,
    native: idOrCode,
    bcp47: "en-US",
    iso639_1: "en",
    script: "Latin",
    direction: "ltr",
    supportedTextModels: DEFAULT_TEXT_MODELS,
    supportedSttModels: DEFAULT_STT_MODELS,
    supportedTtsModels: DEFAULT_TTS_MODELS,
    transliterationSupport: false,
    voiceAvailability: true,
    translationAvailability: true,
    category: "other"
  };
}

export function isIndianLanguage(idOrCode: string): boolean {
  const lang = getLanguageById(idOrCode);
  return lang.category === "indian";
}

export function getLanguageBcp47(idOrCode: string): string {
  const lang = getLanguageById(idOrCode);
  return lang.bcp47 || "en-US";
}

export function formatLanguageDisplay(idOrCode: string): string {
  const lang = getLanguageById(idOrCode);
  if (lang.id === "Auto Detect") return "Auto";
  if (lang.name === lang.native) return lang.name;
  return `${lang.name} (${lang.native})`;
}

/**
 * Flexible search matcher for languages by English name, native script, aliases, or code prefixes.
 */
export function matchesLanguageSearch(lang: Language, query: string): boolean {
  if (!query || !query.trim()) return true;
  const q = query.trim().toLowerCase();
  
  if (lang.name.toLowerCase().includes(q)) return true;
  if (lang.native.toLowerCase().includes(q)) return true;
  if (lang.id.toLowerCase().includes(q)) return true;
  if (lang.iso639_1.toLowerCase() === q || lang.bcp47.toLowerCase().includes(q)) return true;
  if (lang.script && lang.script.toLowerCase().includes(q)) return true;
  if (lang.aliases && lang.aliases.some(a => a.toLowerCase().includes(q))) return true;
  
  return false;
}

/**
 * Generates the centralized prompt instruction for language handling.
 * Used across Chat (Gemini + OpenAI), Voice, Live Mode, Codex, Agents, and Document Analysis.
 */
export function buildLanguagePromptInstruction(
  selectedLanguageId: string,
  options?: {
    detectedLanguage?: string;
    isCodeMixed?: boolean;
    isTransliterated?: boolean;
    isTranslationRequest?: boolean;
    targetTranslationLanguage?: string;
    conversationLanguage?: string;
    browserLang?: string;
  }
): string {
  const lang = getLanguageById(selectedLanguageId);
  const browserLang = options?.browserLang || (typeof navigator !== 'undefined' ? (navigator.language || (navigator.languages && navigator.languages[0]) || 'English') : 'English');

  const detectedInfo = options?.detectedLanguage ? `[Real-Time Language Detector identified input as: ${options.detectedLanguage}${options.isTransliterated ? ' (Romanized/Transliterated script)' : ''}${options.isCodeMixed ? ' (Code-mixed with technical/English terms)' : ''}]` : '';

  const translationSection = options?.isTranslationRequest && options?.targetTranslationLanguage ? `
CRITICAL DEDICATED TRANSLATION MODE ACTIVE:
- The user has requested translation into: ${options.targetTranslationLanguage}.
- Perform a high-fidelity, culturally natural translation into ${options.targetTranslationLanguage}.
- STRICT STRUCTURE PRESERVATION:
  * Preserve all original markdown formatting, headers (#, ##, ###), bold/italic styling, bulleted and numbered lists.
  * Preserve tables, column alignments, links, and image references.
  * Preserve code blocks and programming code intact.
  * Preserve proper nouns, brand names, numbers, equations, URLs, and file paths.
- Avoid robotic literal word-by-word translation. Craft natural, flowing phrasing in ${options.targetTranslationLanguage}.` : '';

  if (lang.id === "Auto Detect") {
    return `
CRITICAL MULTILINGUAL INTELLIGENCE DIRECTIVE (AUTO DETECT ACTIVE):
${detectedInfo}
${translationSection}
- AUTO-LANGUAGE RESOLUTION POLICY:
  1. If the user explicitly asks for a language (e.g. "Explain in Hindi", "தமிழில் பதில் சொல்லுங்கள்", "अब इसे English में explain करो", "বাংলায় বলুন"): Fulfill the request primarily in that requested language.
  2. If the user input is in an Indian language (native script or Romanized e.g., Hinglish, Tanglish, Banglish) or code-mixed: Respond naturally in that language or Hinglish/native script matching user's conversational register.
  3. Conversation Language Memory: Maintain the active conversational language (${options?.conversationLanguage || options?.detectedLanguage || 'current context'}) across subsequent short follow-up prompts (e.g. "अब इसका short summary दो", "explain more", "theek hai aage batao") until the user changes it.
- COMPLETE INDIAN & REGIONAL FLUENCY:
  * You possess native fluency across all 22 official scheduled Indian languages: Assamese, Bengali, Bodo, Dogri, Gujarati, Hindi, Kannada, Kashmiri, Konkani, Maithili, Malayalam, Manipuri (Meitei), Marathi, Nepali, Odia, Punjabi, Sanskrit, Santali, Sindhi, Tamil, Telugu, Urdu.
  * Natively comprehend:
    - Authentic native scripts (Devanagari, Bengali, Gurmukhi, Gujarati, Odia, Tamil, Telugu, Kannada, Malayalam, Ol Chiki, Perso-Arabic).
    - Romanized input and transliterations (Hinglish, Tanglish, Banglish, Telugish, Manglish, etc.).
    - Code-mixed sentences (e.g. "Adi AI mujhe ek Python code bana ke do", "आज मुझे एक presentation बनानी है, can you help?", "இந்த photo explain करो", "મને આ question solve કરીને આપો").
- PRESERVATION OF TECHNICAL TERMS & CODE:
  * In code-mixed or regional responses, preserve technical keywords (Python, React, API, CPU, HTTP, algorithm, function, database, prompt), commands, variable names, URLs, formulas, and math symbols in standard notation.
  * Write natural, culturally appropriate sentences without mechanical word-by-word translation.
- Fallback locale: ${browserLang}.`;
  }

  // A specific language was selected by user
  return `
CRITICAL MULTILINGUAL DIRECTIVE (USER SELECTED LANGUAGE: ${lang.name} — ${lang.native}):
${detectedInfo}
${translationSection}
- PRIMARY LANGUAGE REQUIREMENT:
  * The user has explicitly selected: ${lang.name} (${lang.native}).
  * Formulate your entire response primarily in ${lang.name} (${lang.native}) using its standard authentic script (${lang.script}).
- MULTILINGUAL INPUT UNDERSTANDING:
  * The user may write in English, in Romanized transliteration (e.g. Hinglish, Tanglish), or code-mixed language.
  * Completely understand their intent regardless of input script, but reply in ${lang.name} (${lang.native}).
  * If the user specifically instructs a temporary switch (e.g. "translate this paragraph to English" or "give code in English"), honor that explicit user request.
- NATURAL FLUENCY & TECHNICAL INTEGRITY:
  * Use natural grammar, authentic sentence structure, and appropriate regional idiom. Avoid awkward literal machine translations.
  * Keep programming code blocks, syntax, variable names, URLs, and mathematical equations intact in standard code blocks. Explanations and conversational text must be in ${lang.name} (${lang.native}).`;
}
