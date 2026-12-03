import {
  ALL_LANGUAGES,
  INDIAN_LANGUAGES,
  getLanguageById,
  Language,
} from "../config/languages";
import { Message } from "../types";

export interface DetectedLanguageResult {
  languageId: string;
  languageName: string;
  nativeName: string;
  iso639_1: string;
  script: string;
  confidence: number; // 0..1
  isCodeMixed: boolean;
  isTransliterated: boolean;
  isExplicitRequest: boolean;
  isTranslationRequest: boolean;
  targetTranslationLanguage?: string;
  displayBadge: string;
}

// Regex patterns for major scripts
const SCRIPT_PATTERNS = {
  Devanagari: /[\u0900-\u097F]/,
  Bengali: /[\u0980-\u09FF]/,
  Gurmukhi: /[\u0A00-\u0A7F]/,
  Gujarati: /[\u0A80-\u0AFF]/,
  Odia: /[\u0B00-\u0B7F]/,
  Tamil: /[\u0B80-\u0BFF]/,
  Telugu: /[\u0C00-\u0C7F]/,
  Kannada: /[\u0C80-\u0CFF]/,
  Malayalam: /[\u0D00-\u0D7F]/,
  OlChiki: /[\u1C50-\u1C7F]/,
  PersoArabic: /[\u0600-\u06FF]/,
  CJK: /[\u4E00-\u9FFF]/,
  JapaneseKana: /[\u3040-\u30FF]/,
  KoreanHangul: /[\uAC00-\uD7AF]/,
  Cyrillic: /[\u0400-\u04FF]/,
  Thai: /[\u0E00-\u0E7F]/,
  Latin: /[a-zA-Z]/,
};

// Explicit language command patterns
const EXPLICIT_LANGUAGE_PATTERNS: Array<{
  regex: RegExp;
  langId: string;
  isTranslation?: boolean;
}> = [
  // Translations
  { regex: /\btranslate\b.*?\b(?:to|into|in)\b\s+([a-zA-Z\u0900-\u0D7F]+)/i, langId: "$TARGET", isTranslation: true },
  { regex: /(?:का|के|को)\s*(?:हिंदी|हिन्दी)\s*(?:में|मे)?\s*(?:अनुवाद|translate)\s*(?:करो|करें|कीजिए|do)/i, langId: "Hindi", isTranslation: true },
  { regex: /(?:का|के|को)\s*(?:अंग्रेज़ी|english)\s*(?:में|मे)?\s*(?:अनुवाद|translate)\s*(?:करो|करें|कीजिए|do)/i, langId: "English", isTranslation: true },

  // Hindi / Hinglish switch
  { regex: /(?:explain|reply|speak|answer|talk|respond)\s+(?:this\s+)?in\s+hindi\b/i, langId: "Hindi" },
  { regex: /(?:मुझे|हमे|हमको)?\s*(?:हिंदी|हिन्दी)\s*(?:में|मे)\s*(?:समझाओ|बताओ|जवाब\s*दो|बात\s*करो|लिखो)/i, langId: "Hindi" },
  { regex: /\bhindi\s*(?:me|mein)\s*(?:batao|samjhao|jawab\s*do|bolo|baat\s*karo|likho)\b/i, langId: "Hindi" },
  { regex: /\bअब\s*(?:हिंदी|हिन्दी)\s*(?:में|मे)\b/i, langId: "Hindi" },

  // English switch
  { regex: /(?:explain|reply|speak|answer|talk|respond)\s+(?:this\s+)?in\s+english\b/i, langId: "English" },
  { regex: /(?:अंग्रेज़ी|अंग्रेजी|english)\s*(?:में|मे)\s*(?:समझाओ|बताओ|जवाब\s*दो|explain|bolo)/i, langId: "English" },
  { regex: /\bअब\s*(?:इसे\s*)?english\s*(?:में|मे)\b/i, langId: "English" },
  { regex: /\benglish\s*(?:me|mein)\s*(?:batao|bolo|samjhao|explain)\b/i, langId: "English" },

  // Tamil switch
  { regex: /(?:தமிழில்|tamil\s*il|tamil\s*la)\s*(?:பதில்|pesu|pesunga|sollu|sollunga|solvathu)/i, langId: "Tamil" },
  { regex: /(?:explain|reply|speak|answer)\s+in\s+tamil\b/i, langId: "Tamil" },
  { regex: /\bnaan\s*tamil\s*la\s*pesuren\b/i, langId: "Tamil" },

  // Telugu switch
  { regex: /(?:తెలుగులో|telugu\s*lo)\s*(?:చెప్పండి|cheppandi|cheppu|matladu)/i, langId: "Telugu" },
  { regex: /(?:explain|reply|speak|answer)\s+in\s+telugu\b/i, langId: "Telugu" },

  // Bengali switch
  { regex: /(?:বাংলায়|bangla\s*te|banglay)\s*(?:বলুন|bolo|uttor\s*dao|kotha\s*bolo)/i, langId: "Bengali" },
  { regex: /(?:explain|reply|speak|answer)\s+in\s+bengali\b/i, langId: "Bengali" },

  // Marathi switch
  { regex: /(?:मराठीत|marathit)\s*(?:सांगा|उत्तर\s*द्या|bola|bol)/i, langId: "Marathi" },
  { regex: /(?:explain|reply|speak|answer)\s+in\s+marathi\b/i, langId: "Marathi" },

  // Gujarati switch
  { regex: /(?:ગુજરાતીમાં|gujarati\s*ma)\s*(?:કહો|જવાબ\s*આપો|bolo)/i, langId: "Gujarati" },
  { regex: /(?:explain|reply|speak|answer)\s+in\s+gujarati\b/i, langId: "Gujarati" },

  // Punjabi switch
  { regex: /(?:ਪੰਜਾਬੀ\s*ਵਿੱਚ|punjabi\s*vich|punjabi\s*ch)\s*(?:ਦੱਸੋ|bolo|gall\s*karo)/i, langId: "Punjabi" },
  { regex: /(?:explain|reply|speak|answer)\s+in\s+punjabi\b/i, langId: "Punjabi" },

  // Kannada switch
  { regex: /(?:ಕನ್ನಡದಲ್ಲಿ|kannadadalli)\s*(?:ಹೇಳಿ|heli|mathadi)/i, langId: "Kannada" },
  { regex: /(?:explain|reply|speak|answer)\s+in\s+kannada\b/i, langId: "Kannada" },

  // Malayalam switch
  { regex: /(?:മലയാളത്തിൽ|malayalam\s*il)\s*(?:പറയൂ|parayoo|parayu)/i, langId: "Malayalam" },
  { regex: /(?:explain|reply|speak|answer)\s+in\s+malayalam\b/i, langId: "Malayalam" },

  // Urdu switch
  { regex: /(?:اردو\s*میں|urdu\s*mein|urdu\s*me)\s*(?:بتائیں|bataiye|jawab\s*dein|baat\s*karein)/i, langId: "Urdu" },
  { regex: /(?:explain|reply|speak|answer)\s+in\s+urdu\b/i, langId: "Urdu" },

  // Sanskrit switch
  { regex: /(?:संस्कृतेन|संस्कृतम्|sanskrit)\s*(?:वदतु|vadatu|explain|uttaram)/i, langId: "Sanskrit" },
  { regex: /(?:explain|reply|speak|answer)\s+in\s+sanskrit\b/i, langId: "Sanskrit" },
];

/**
 * Extracts target language name from a phrase like "translate this to Hindi"
 */
function extractTargetLanguageFromPhrase(text: string): string | null {
  const match = text.match(/\b(?:translate|translation)\b.*?\b(?:to|into|in)\b\s+([a-zA-Z\u0900-\u0D7F]+)/i);
  if (match && match[1]) {
    const rawTarget = match[1].trim();
    const resolved = getLanguageById(rawTarget);
    if (resolved && resolved.id !== "Auto Detect") {
      return resolved.name;
    }
  }
  return null;
}

/**
 * Disambiguates text written in Devanagari script among:
 * Hindi, Marathi, Nepali, Sanskrit, Maithili, Konkani, Bodo, Dogri
 */
function disambiguateDevanagari(text: string): string {
  // Marathi markers
  if (/\b(?:आहे|नाही|काय|कसा|कशी|कसे|करा|होते|म्हणून|झाले|झाला|तुम्ही|मला|आम्ही|त्यांना|सांगा|द्या|आहोत)\b/.test(text)) {
    return "Marathi";
  }

  // Nepali markers
  if (/\b(?:छ|छैन|भयो|गर्छ|हुनुहुन्छ|तपाईं|राम्रो|गर्ने|गर्न|भने|थियो|छन्|हुन्छ)\b/.test(text)) {
    return "Nepali";
  }

  // Sanskrit markers
  if (/\b(?:अस्ति|भवति|इति|कथम्|त्वम्|अहम्|नमः|आसीत्|च|अपि|सर्व|वदतु|कुत्र|यत्र|तत्र|एव|संस्कृतम्)\b/.test(text)) {
    return "Sanskrit";
  }

  // Maithili markers
  if (/\b(?:अछि|छल|हम|अहाँ|कहलनि|भेल|भ\s*गेल|की|कहाँ|जायब|कयल)\b/.test(text)) {
    return "Maithili";
  }

  // Konkani markers
  if (/\b(?:आसा|ना|कितें|कसो|कशी|जाल्लें|तुमी|म्हाका|सांग|दिशिल्लें)\b/.test(text)) {
    return "Konkani";
  }

  // Default to Hindi for Devanagari
  return "Hindi";
}

/**
 * Disambiguates Bengali script between Bengali and Assamese.
 * Assamese uniquely contains 'ৰ' (U+09F0) and 'ৱ' (U+09F1).
 */
function disambiguateBengaliScript(text: string): string {
  if (/[\u09F0\u09F1]/.test(text) || /\b(?:আছে|নহয়|কেনে|মোৰ|আপুনি|কৰক|কৰি|হ’ব|হব)\b/.test(text)) {
    return "Assamese";
  }
  return "Bengali";
}

/**
 * Disambiguates Perso-Arabic script among Urdu, Kashmiri, Sindhi, and Arabic.
 */
function disambiguatePersoArabic(text: string): string {
  // Arabic markers
  if (/\b(?:كيف|حالك|شكرا|ماذا|من\s*فضلك|أنا|أنت|هو|هذا|هذه|في|على|إلى)\b/.test(text)) {
    return "Arabic";
  }
  // Urdu markers
  if (/\b(?:کیا|کیسے|ہیں|مجھے|بتائیں|کیجیے|شکریہ|آپ|ہم|تھا|تھی|نہیں|کیوں|کہاں)\b/.test(text)) {
    return "Urdu";
  }
  // Kashmiri markers
  if (/\b(?:کٲشُر|چھُ|چھی|چھِ|کیتھکن|پزَن)\b/.test(text)) {
    return "Kashmiri";
  }
  // Sindhi markers
  if (/\b(?:ڪيئن|آهيو|منهنجو|سندھی|آهي)\b/.test(text)) {
    return "Sindhi";
  }
  return "Urdu";
}

/**
 * Matches Romanized/Transliterated vocabulary against Indian language profiles.
 */
function matchRomanizedLanguage(text: string): { langId: string; score: number } | null {
  const cleanTokens = text.toLowerCase().replace(/[^a-z\s]/g, " ").split(/\s+/).filter(Boolean);
  if (cleanTokens.length === 0) return null;

  const scores: Record<string, number> = {};

  for (const lang of INDIAN_LANGUAGES) {
    if (!lang.romanizedKeywords || lang.romanizedKeywords.length === 0) continue;
    let matchCount = 0;
    for (const token of cleanTokens) {
      if (lang.romanizedKeywords.includes(token)) {
        matchCount++;
      }
    }
    if (matchCount > 0) {
      scores[lang.id] = (matchCount / cleanTokens.length) * (lang.id === "Hindi" ? 1.05 : 1.0);
    }
  }

  // Find max score
  let bestLang: string | null = null;
  let maxScore = 0;
  for (const [langId, score] of Object.entries(scores)) {
    if (score > maxScore) {
      maxScore = score;
      bestLang = langId;
    }
  }

  if (bestLang && maxScore >= 0.12) {
    return { langId: bestLang, score: maxScore };
  }

  return null;
}

/**
 * Main Centralized Multilingual Detection Engine
 * Evaluates scripts, transliteration, code-mixing, short tokens, and conversational continuity.
 */
export function detectLanguage(
  text: string,
  options?: {
    conversationHistory?: Message[];
    currentConversationLanguage?: string;
  }
): DetectedLanguageResult {
  const input = (text || "").trim();

  // Default fallback is English
  const defaultResult: DetectedLanguageResult = {
    languageId: "English",
    languageName: "English",
    nativeName: "English",
    iso639_1: "en",
    script: "Latin",
    confidence: 0.5,
    isCodeMixed: false,
    isTransliterated: false,
    isExplicitRequest: false,
    isTranslationRequest: false,
    displayBadge: "English",
  };

  if (!input) {
    if (options?.currentConversationLanguage && options.currentConversationLanguage !== "Auto Detect") {
      const convLang = getLanguageById(options.currentConversationLanguage);
      return {
        languageId: convLang.id,
        languageName: convLang.name,
        nativeName: convLang.native,
        iso639_1: convLang.iso639_1,
        script: convLang.script,
        confidence: 0.8,
        isCodeMixed: false,
        isTransliterated: false,
        isExplicitRequest: false,
        isTranslationRequest: false,
        displayBadge: `${convLang.name} context`,
      };
    }
    return defaultResult;
  }

  // 1. Check for explicit translation commands first
  const targetTranslation = extractTargetLanguageFromPhrase(input);
  if (targetTranslation) {
    const tLang = getLanguageById(targetTranslation);
    return {
      languageId: tLang.id,
      languageName: tLang.name,
      nativeName: tLang.native,
      iso639_1: tLang.iso639_1,
      script: tLang.script,
      confidence: 0.99,
      isCodeMixed: false,
      isTransliterated: false,
      isExplicitRequest: true,
      isTranslationRequest: true,
      targetTranslationLanguage: tLang.name,
      displayBadge: `Translate to ${tLang.name}`,
    };
  }

  // 2. Check for explicit language switch requests (e.g. "Explain this in Hindi", "தமிழில் பதில் சொல்லுங்கள்")
  for (const rule of EXPLICIT_LANGUAGE_PATTERNS) {
    if (rule.regex.test(input)) {
      const explicitLang = getLanguageById(rule.langId);
      return {
        languageId: explicitLang.id,
        languageName: explicitLang.name,
        nativeName: explicitLang.native,
        iso639_1: explicitLang.iso639_1,
        script: explicitLang.script,
        confidence: 0.98,
        isCodeMixed: false,
        isTransliterated: false,
        isExplicitRequest: true,
        isTranslationRequest: !!rule.isTranslation,
        targetTranslationLanguage: rule.isTranslation ? explicitLang.name : undefined,
        displayBadge: `${explicitLang.name} requested`,
      };
    }
  }

  // 3. Native Script Analysis
  if (SCRIPT_PATTERNS.Devanagari.test(input)) {
    const langId = disambiguateDevanagari(input);
    const lang = getLanguageById(langId);
    const hasEnglishWords = /[a-zA-Z]{3,}/.test(input);
    return {
      languageId: lang.id,
      languageName: lang.name,
      nativeName: lang.native,
      iso639_1: lang.iso639_1,
      script: lang.script,
      confidence: 0.95,
      isCodeMixed: hasEnglishWords,
      isTransliterated: false,
      isExplicitRequest: false,
      isTranslationRequest: false,
      displayBadge: hasEnglishWords ? `${lang.name} (Code-mixed)` : `${lang.name} detected`,
    };
  }

  if (SCRIPT_PATTERNS.Bengali.test(input)) {
    const langId = disambiguateBengaliScript(input);
    const lang = getLanguageById(langId);
    const hasEnglishWords = /[a-zA-Z]{3,}/.test(input);
    return {
      languageId: lang.id,
      languageName: lang.name,
      nativeName: lang.native,
      iso639_1: lang.iso639_1,
      script: lang.script,
      confidence: 0.95,
      isCodeMixed: hasEnglishWords,
      isTransliterated: false,
      isExplicitRequest: false,
      isTranslationRequest: false,
      displayBadge: `${lang.name} detected`,
    };
  }

  if (SCRIPT_PATTERNS.Tamil.test(input)) {
    const lang = getLanguageById("Tamil");
    const hasEnglishWords = /[a-zA-Z]{3,}/.test(input);
    return {
      languageId: lang.id,
      languageName: lang.name,
      nativeName: lang.native,
      iso639_1: lang.iso639_1,
      script: lang.script,
      confidence: 0.95,
      isCodeMixed: hasEnglishWords,
      isTransliterated: false,
      isExplicitRequest: false,
      isTranslationRequest: false,
      displayBadge: `${lang.name} detected`,
    };
  }

  if (SCRIPT_PATTERNS.Telugu.test(input)) {
    const lang = getLanguageById("Telugu");
    return {
      languageId: lang.id,
      languageName: lang.name,
      nativeName: lang.native,
      iso639_1: lang.iso639_1,
      script: lang.script,
      confidence: 0.95,
      isCodeMixed: /[a-zA-Z]{3,}/.test(input),
      isTransliterated: false,
      isExplicitRequest: false,
      isTranslationRequest: false,
      displayBadge: `${lang.name} detected`,
    };
  }

  if (SCRIPT_PATTERNS.Gujarati.test(input)) {
    const lang = getLanguageById("Gujarati");
    return {
      languageId: lang.id,
      languageName: lang.name,
      nativeName: lang.native,
      iso639_1: lang.iso639_1,
      script: lang.script,
      confidence: 0.95,
      isCodeMixed: /[a-zA-Z]{3,}/.test(input),
      isTransliterated: false,
      isExplicitRequest: false,
      isTranslationRequest: false,
      displayBadge: `${lang.name} detected`,
    };
  }

  if (SCRIPT_PATTERNS.Kannada.test(input)) {
    const lang = getLanguageById("Kannada");
    return {
      languageId: lang.id,
      languageName: lang.name,
      nativeName: lang.native,
      iso639_1: lang.iso639_1,
      script: lang.script,
      confidence: 0.95,
      isCodeMixed: /[a-zA-Z]{3,}/.test(input),
      isTransliterated: false,
      isExplicitRequest: false,
      isTranslationRequest: false,
      displayBadge: `${lang.name} detected`,
    };
  }

  if (SCRIPT_PATTERNS.Malayalam.test(input)) {
    const lang = getLanguageById("Malayalam");
    return {
      languageId: lang.id,
      languageName: lang.name,
      nativeName: lang.native,
      iso639_1: lang.iso639_1,
      script: lang.script,
      confidence: 0.95,
      isCodeMixed: /[a-zA-Z]{3,}/.test(input),
      isTransliterated: false,
      isExplicitRequest: false,
      isTranslationRequest: false,
      displayBadge: `${lang.name} detected`,
    };
  }

  if (SCRIPT_PATTERNS.Gurmukhi.test(input)) {
    const lang = getLanguageById("Punjabi");
    return {
      languageId: lang.id,
      languageName: lang.name,
      nativeName: lang.native,
      iso639_1: lang.iso639_1,
      script: lang.script,
      confidence: 0.95,
      isCodeMixed: /[a-zA-Z]{3,}/.test(input),
      isTransliterated: false,
      isExplicitRequest: false,
      isTranslationRequest: false,
      displayBadge: `${lang.name} detected`,
    };
  }

  if (SCRIPT_PATTERNS.Odia.test(input)) {
    const lang = getLanguageById("Odia");
    return {
      languageId: lang.id,
      languageName: lang.name,
      nativeName: lang.native,
      iso639_1: lang.iso639_1,
      script: lang.script,
      confidence: 0.95,
      isCodeMixed: /[a-zA-Z]{3,}/.test(input),
      isTransliterated: false,
      isExplicitRequest: false,
      isTranslationRequest: false,
      displayBadge: `${lang.name} detected`,
    };
  }

  if (SCRIPT_PATTERNS.PersoArabic.test(input)) {
    const langId = disambiguatePersoArabic(input);
    const lang = getLanguageById(langId);
    return {
      languageId: lang.id,
      languageName: lang.name,
      nativeName: lang.native,
      iso639_1: lang.iso639_1,
      script: lang.script,
      confidence: 0.95,
      isCodeMixed: false,
      isTransliterated: false,
      isExplicitRequest: false,
      isTranslationRequest: false,
      displayBadge: `${lang.name} detected`,
    };
  }

  if (SCRIPT_PATTERNS.CJK.test(input)) {
    const lang = getLanguageById("Chinese (Simplified)");
    return {
      languageId: lang.id,
      languageName: lang.name,
      nativeName: lang.native,
      iso639_1: lang.iso639_1,
      script: lang.script,
      confidence: 0.95,
      isCodeMixed: false,
      isTransliterated: false,
      isExplicitRequest: false,
      isTranslationRequest: false,
      displayBadge: `${lang.name} detected`,
    };
  }

  if (SCRIPT_PATTERNS.JapaneseKana.test(input)) {
    const lang = getLanguageById("Japanese");
    return {
      languageId: lang.id,
      languageName: lang.name,
      nativeName: lang.native,
      iso639_1: lang.iso639_1,
      script: lang.script,
      confidence: 0.98,
      isCodeMixed: false,
      isTransliterated: false,
      isExplicitRequest: false,
      isTranslationRequest: false,
      displayBadge: `${lang.name} detected`,
    };
  }

  if (SCRIPT_PATTERNS.KoreanHangul.test(input)) {
    const lang = getLanguageById("Korean");
    return {
      languageId: lang.id,
      languageName: lang.name,
      nativeName: lang.native,
      iso639_1: lang.iso639_1,
      script: lang.script,
      confidence: 0.98,
      isCodeMixed: false,
      isTransliterated: false,
      isExplicitRequest: false,
      isTranslationRequest: false,
      displayBadge: `${lang.name} detected`,
    };
  }

  if (SCRIPT_PATTERNS.Cyrillic.test(input)) {
    const lang = getLanguageById("Russian");
    return {
      languageId: lang.id,
      languageName: lang.name,
      nativeName: lang.native,
      iso639_1: lang.iso639_1,
      script: lang.script,
      confidence: 0.95,
      isCodeMixed: false,
      isTransliterated: false,
      isExplicitRequest: false,
      isTranslationRequest: false,
      displayBadge: `${lang.name} detected`,
    };
  }

  // 4. Romanized Indian Language / Transliteration Analysis
  // Checks Hinglish, Tanglish, Banglish, Marathish, etc.
  const romanizedMatch = matchRomanizedLanguage(input);
  if (romanizedMatch) {
    const lang = getLanguageById(romanizedMatch.langId);
    const isHinglish = lang.id === "Hindi";
    return {
      languageId: lang.id,
      languageName: lang.name,
      nativeName: lang.native,
      iso639_1: lang.iso639_1,
      script: "Latin (Transliterated)",
      confidence: 0.88,
      isCodeMixed: true,
      isTransliterated: true,
      isExplicitRequest: false,
      isTranslationRequest: false,
      displayBadge: isHinglish ? "Hinglish detected" : `${lang.name} (Romanized)`,
    };
  }

  // 5. Short follow-ups & Conversational Language Memory
  // E.g. "अब इसका short summary दो", "theek hai aage batao", "haan", "sari", "illa"
  if (options?.currentConversationLanguage && options.currentConversationLanguage !== "Auto Detect") {
    const prevLang = getLanguageById(options.currentConversationLanguage);
    const tokenCount = input.split(/\s+/).length;
    // If the input is short (< 8 words) and lacks strong pure-English indicators, keep continuity
    if (tokenCount <= 8 && !/^(why|how|what|when|where|who|explain|write|create|solve|calculate)\s+(?:is|are|the|a|an)/i.test(input)) {
      return {
        languageId: prevLang.id,
        languageName: prevLang.name,
        nativeName: prevLang.native,
        iso639_1: prevLang.iso639_1,
        script: prevLang.script,
        confidence: 0.85,
        isCodeMixed: false,
        isTransliterated: false,
        isExplicitRequest: false,
        isTranslationRequest: false,
        displayBadge: `${prevLang.name} context`,
      };
    }
  }

  // 6. Default to English
  return defaultResult;
}
