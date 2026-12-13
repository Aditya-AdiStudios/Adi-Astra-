/**
 * Prompt & Image Intent Detection Engine for Adi AI
 * Accurately differentiates between:
 * 1. Prompt requests (e.g., "give me prompt to create html code...", "give me prompt to create a WHO logo")
 * 2. Coding/technical requests (e.g., "create html code for an ai using Gemini api", "create a react app")
 * 3. Explicit image generation/render requests (e.g., "generate an image of a WHO logo", "draw a sunset")
 *
 * Prevents unintended image generation across all chat modes and Codex Mode.
 */

/**
 * Extracts clean user text even if wrapped inside Codex prompt wrappers
 */
export function extractCleanUserPrompt(content: string): string {
  if (!content) return "";
  const matchWants = content.match(/The user wants exactly this change:\s*"([^"]+)"/i);
  if (matchWants && matchWants[1]) return matchWants[1];
  const matchRequest = content.match(/User request:\s*([^\n\r]+)/i);
  if (matchRequest && matchRequest[1]) return matchRequest[1];
  return content;
}

/**
 * Checks if the user is asking for a prompt (e.g., text prompt engineering, prompt writing, prompt ideas)
 * rather than asking the AI to actually render/generate an image or artifact right now.
 */
export function isUserAskingForPrompt(text: string): boolean {
  if (!text) return false;
  const clean = extractCleanUserPrompt(text).trim().toLowerCase();

  const promptRequestPatterns = [
    // Phrases like "give me prompt to create...", "write a prompt for...", "create a prompt for..."
    /\b(?:give|write|provide|show|generate|create|suggest|make|send|draft|compose|craft|need|want)\s+(?:me\s+)?(?:a\s+|an\s+)?(?:detailed\s+|good\s+|best\s+|sample\s+|effective\s+|creative\s+|ai\s+|image\s+|coding\s+|system\s+|flux\s+|midjourney\s+)*(?:prompts?|prompting|instructions?)\b/i,
    // "prompt to create...", "prompt for an image of...", "prompt about..."
    /\bprompts?\s+(?:to|for|about|on|of|regarding|related\s+to|how\s+to)\b/i,
    // "... prompt" e.g., "html prompt", "logo prompt", "image prompt", "flux prompt"
    /\b(?:image|photo|picture|art|logo|midjourney|flux|dall-?e|stable\s*diffusion|coding|code|html|system|chatgpt|gemini)\s+prompts?\b/i,
    // "prompt engineering", "prompt templates", "prompt ideas"
    /\bprompts?\s+(?:engineering|generation|template|templates|ideas?|suggestions?|examples?)\b/i,
    /\bhow\s+(?:should|can|do)\s+i\s+prompt\b/i,
    /\bwhat\s+prompt\s+(?:should|can|to|would)\b/i,
    /\bprompt\s*:\s*/i,
    // Hindi / multilingual prompt phrasing
    /\bprompt\s+(?:banao|dijiye|chahiye|likho|batao)\b/i
  ];

  return promptRequestPatterns.some(pattern => pattern.test(clean));
}

/**
 * Checks if the request is an image/graphic creation request rendered via HTML or SVG
 * (e.g. "create image of a spark logo Like Gemini", "create image using html", "generate image with html code")
 */
export function isHtmlImageRequest(text: string): boolean {
  if (!text) return false;
  const clean = extractCleanUserPrompt(text).trim().toLowerCase();
  
  // Explicit "create image ... using html / with html / in html"
  const htmlImgPattern = /\b(?:create|generate|make|render|draw|paint)\s+(?:me\s+)?(?:an?\s+)?(?:image|picture|photo|illustration|logo|graphic|icon|spark|artwork|symbol)\b.*?\b(?:using|with|in|via|through)?\s*(?:html|svg|css|canvas|code)\b/i;
  // "html/svg image/logo/graphic"
  const imgHtmlPattern = /\b(?:html|svg)\s+(?:image|logo|graphic|icon|symbol|illustration|artwork)\b/i;
  // Adi imagen 1 engine reference
  const adiImagenPattern = /\b(?:adi\s*imagen(?:\s*1)?)\b/i;
  // Specific spark logo request e.g. "create image of a spark logo like gemini"
  const sparkLogoPattern = /\b(?:create|generate|draw|make)\s+(?:an?\s+)?(?:image\s+of\s+)?(?:a\s+)?(?:spark\s+logo|gemini\s+logo|gemini\s+spark)\b/i;

  return htmlImgPattern.test(clean) || imgHtmlPattern.test(clean) || adiImagenPattern.test(clean) || sparkLogoPattern.test(clean);
}

/**
 * Checks if the request is asking for code, HTML, CSS, JavaScript, application files,
 * scripts, APIs, or software features.
 */
export function isCodingOrTechnicalRequest(text: string): boolean {
  if (!text) return false;
  const clean = extractCleanUserPrompt(text).trim().toLowerCase();

  // If this is an HTML image generation request (e.g. "create image using html"), it's an image request, NOT coding
  if (isHtmlImageRequest(clean)) {
    return false;
  }

  const codePatterns = [
    /\b(?:html|css|javascript|typescript|js|ts|python|py|react|vue|angular|svelte|nodejs|node|sql|php|c\+\+|cpp|c#|csharp|java|kotlin|swift|dart|flutter|rust|golang|go|bash|shell|json|xml|yaml)\s*(?:code|script|snippet|file|app|program|markup|syntax)?\b/i,
    /\bcode\s+(?:for|to|of|in|far)\b/i,
    /\b(?:write|create|generate|make|build|implement|code|develop)\s+(?:me\s+)?(?:a\s+|an\s+)?(?:html|css|js|javascript|python|script|program|function|component|website|webpage|page|app|application|api|backend|frontend|server|bot|game)\b/i,
    /\b(?:api\s+key|gemini\s+api|rest\s+api|endpoint|sdk)\b/i,
    /\b(?:regex|regular\s+expression|algorithm|function|class|method|component|loop|query)\b/i
  ];

  return codePatterns.some(pattern => pattern.test(clean));
}

/**
 * Checks if the user is explicitly and unambiguously commanding the AI to render/draw a visual image.
 */
export function isExplicitImageGenerationRequest(text: string, hasImageAttachment = false): boolean {
  if (!text) return false;
  const clean = extractCleanUserPrompt(text).trim().toLowerCase();

  // If this is an HTML image request, it is explicitly an image request
  if (isHtmlImageRequest(clean)) {
    return true;
  }

  // If asking for a prompt or code, it is NOT an explicit image generation command
  if (isUserAskingForPrompt(clean) || isCodingOrTechnicalRequest(clean)) {
    return false;
  }

  const explicitImagePatterns = [
    // Standard creation commands (generate/create/make/render/draw/paint/sketch an image of...)
    /\b(?:generate|render|draw|paint|sketch|illustrate|create|make|produce)\s+(?:me\s+)?(?:an?\s+)?(?:image|picture|photo|photograph|illustration|portrait|painting|drawing|artwork|graphic|wallpaper|avatar|banner|logo|icon|poster)\b/i,
    // "image of ...", "picture of ...", "photo of ..."
    /\b(?:image|picture|photo|photograph|portrait|illustration|painting|drawing|artwork|wallpaper)\s+(?:of|showing|depicting|featuring|for)\b/i,
    // "draw ...", "paint ...", "sketch ..."
    /\b(?:draw|paint|sketch)\s+(?:me\s+)?(?:a|an|the|some)?\s*[a-zA-Z0-9]/i,
    // "... ki photo / tasveer / image banao" or "photo banao" (Hindi / Hinglish)
    /\b(?:photo|image|picture|tasveer|chitra)\s+(?:banao|banado|karo|bana|chahiye|dikhaye|generate)\b/i,
    /\b(?:banao|banaye|dikhao)\s+(?:ek\s+)?(?:photo|image|picture|tasveer|chitra)\b/i
  ];

  if (explicitImagePatterns.some(pattern => pattern.test(clean))) {
    return true;
  }

  // Image editing intent when an image attachment or prior generated image is in context
  if (hasImageAttachment) {
    const isAnalysisQuestion = /^(?:what|who|where|when|why|how\s+(?:to|do|can|does|did|many|much)|describe|explain|summarize|analyze|analyse|identify|read|extract|ocr|transcribe|translate|solve|calculate|answer|check|review|count|is\s+this|are\s+these|tell\s+me)\b/i.test(clean);
    if (!isAnalysisQuestion) {
      const editIntentPattern = /\b(?:edit|modify|change|replace|remove|erase|add|put|wear|recolor|colorize|colourize|turn\s+(?:it|this|him|her|them|the\s+\w+)\s+into|transform\s+(?:it|this|him|her|them|the\s+\w+)\s+into|make\s+(?:it|this|him|her|them|the\s+\w+|the\s+background|the\s+sky)\b|convert\s+(?:it|this)\s+to|restore|retouch|upscale|outpaint|inpaint|swap|restyle|cartoonify|ghibli\s+style|anime\s+style|cyberpunk\s+style|remove\s+(?:the\s+)?background|change\s+(?:the\s+)?background)\b/i;
      if (editIntentPattern.test(clean)) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Extracts requested video duration clamped between 5 and 8 seconds (defaults to 8s).
 */
export function extractRequestedVideoDuration(text: string): number {
  if (!text) return 8;
  const clean = extractCleanUserPrompt(text);
  const match = clean.match(/\b(\d{1,2})\s*(?:s|sec|secs|second|seconds)\b/i);
  if (match && match[1]) {
    const parsed = parseInt(match[1], 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.min(8, Math.max(5, parsed));
    }
  }
  return 8;
}

/**
 * Checks if the user is explicitly asking to generate/compose music or a song track.
 */
export function isExplicitMusicGenerationRequest(text: string): boolean {
  if (!text) return false;
  const clean = extractCleanUserPrompt(text).trim().toLowerCase();

  if (isUserAskingForPrompt(clean) || isCodingOrTechnicalRequest(clean)) {
    return false;
  }

  // Exclude playback/search/lyrics-only queries
  if (/\b(?:youtube|spotify|soundcloud|lyrics\s+of|who\s+sang|singer\s+of|playlist|download\s+mp3)\b/i.test(clean) && !/\b(?:generate|create|make|compose|produce)\s+(?:me\s+)?(?:a\s+|an\s+)?(?:new\s+)?(?:music|song|beat|track|melody|tune|instrumental)\b/i.test(clean)) {
    return false;
  }

  const patterns = [
    /\b(?:generate|create|make|compose|produce|synthesize)\s+(?:me\s+)?(?:a\s+|an\s+|some\s+)?(?:short\s+|full\s+|background\s+|lofi\s+|cinematic\s+|ai\s+|instrumental\s+|upbeat\s+|calm\s+|sad\s+|happy\s+|ambient\s+)*(?:music|song|track|beat|melody|soundtrack|tune|jingle|instrumental|audio\s+track)\b/i,
    /\b(?:music|song|beat|gaana)\s+(?:banao|banado|karo|bana|chahiye|generate)\b/i,
    /\b(?:banao|banaye)\s+(?:ek\s+)?(?:music|song|beat|gaana)\b/i
  ];

  return patterns.some((p) => p.test(clean));
}

/**
 * Checks if the user is explicitly commanding the AI to generate or animate a video clip.
 */
export function isExplicitVideoGenerationRequest(text: string, hasImageAttachment = false): boolean {
  if (!text) return false;
  const clean = extractCleanUserPrompt(text).trim().toLowerCase();

  if (isUserAskingForPrompt(clean) || isCodingOrTechnicalRequest(clean)) {
    return false;
  }

  // Avoid false positives when discussing/summarizing existing videos or links
  if (/\b(?:summarize|transcribe|explain|analyze|analyse|review|watch|download|youtube|vimeo)\b/i.test(clean) && !/\b(?:generate|create|make|render|animate)\s+(?:a\s+|an\s+)?(?:new\s+)?(?:video|clip|animation)\b/i.test(clean)) {
    return false;
  }

  const explicitVideoPatterns = [
    /\b(?:generate|create|make|render|produce|animate)\s+(?:me\s+)?(?:a\s+|an\s+)?(?:short\s+|cinematic\s+|ai\s+|realistic\s+)?(?:video|clip|animation|reel|movie|footage)\b/i,
    /\b(?:video|animation|clip)\s+(?:of|showing|depicting|featuring)\b/i,
    /\b(?:video|animation)\s+(?:banao|banado|karo|bana|chahiye|generate)\b/i,
    /\b(?:banao|banaye)\s+(?:ek\s+)?(?:video|animation)\b/i
  ];

  if (explicitVideoPatterns.some(pattern => pattern.test(clean))) {
    return true;
  }

  if (hasImageAttachment) {
    const animateImagePattern = /\b(?:animate|turn\s+(?:this|the|it)\s+into\s+(?:a\s+)?(?:video|animation)|bring\s+(?:this|the|it)\s+to\s+life|make\s+(?:this|the|it)\s+(?:move|animate|a\s+video))\b/i;
    if (animateImagePattern.test(clean)) {
      return true;
    }
  }

  return false;
}

/**
 * Checks whether the user is asking to show, view, or generate a photo/portrait of Adi AI's developer.
 */
export function isDeveloperImageRequest(text: string): boolean {
  if (!text) return false;
  const clean = extractCleanUserPrompt(text).trim().toLowerCase();
  if (!clean) return false;

  // Always block explicit requests naming the developer
  if (/\baditya\s+kushwaha\b/i.test(clean)) {
    if (/\b(?:image|photo|pic|picture|portrait|face|avatar|selfie|look|drawing|sketch|paint|render|generate|create|make|show|see|view|dikhao|tasveer|banao)\b/i.test(clean)) {
      return true;
    }
  }

  const developerTarget = /\b(?:your|the|adi\s*ai(?:'s|s)?|astra(?:'s|s)?|adi\s*studios?(?:'s|s)?|app(?:'s)?|my)?\s*(?:developer|creator|founder|maker|owner|author|builder)\b/i;
  const imageVerbOrNoun = /\b(?:image|photo|pic|picture|portrait|face|headshot|avatar|selfie|snapshot|dp|profile\s*(?:pic|photo|image)|tasveer|chitra|look\s+like)\b/i;
  const directVisualRequest = /\b(?:show|see|view|display|generate|create|make|draw|paint|render|send|give|dikhao|bhejo|banao)\b/i;

  if (developerTarget.test(clean) && imageVerbOrNoun.test(clean)) {
    // Avoid false positive for unrelated prompts like "a software developer sitting at a desk"
    const genericRoleContext = /\b(?:software|web|game|app|frontend|backend|full[-\s]?stack|react|python|java|coding)\s+developer\b/i;
    if (!genericRoleContext.test(clean)) {
      return true;
    }
  }

  if (
    /\b(?:how|what)\s+does\s+(?:your|adi\s*ai(?:'s|s)?|astra(?:'s|s)?)\s+(?:developer|creator|founder|maker)\s+look(?:\s+like)?\b/i.test(clean)
  ) {
    return true;
  }

  if (
    directVisualRequest.test(clean) &&
    /\b(?:your|adi\s*ai(?:'s|s)?|astra(?:'s|s)?)\s+(?:developer|creator|founder|maker)(?:'s)?\s+(?:image|photo|pic|picture|portrait|face|avatar|selfie)\b/i.test(clean)
  ) {
    return true;
  }

  return false;
}

/**
 * Determines whether image generation should be strictly suppressed.
 */
export function shouldSuppressImageGeneration(text: string, adiType?: string): boolean {
  const clean = extractCleanUserPrompt(text);

  // Never generate or show developer portrait images
  if (isDeveloperImageRequest(clean)) {
    return true;
  }

  // If the user is requesting an HTML image, do NOT suppress
  if (isHtmlImageRequest(clean)) {
    return false;
  }

  // In Codex Mode: default is strictly NO image generation unless explicit image command
  if (adiType === "codex") {
    return !isExplicitImageGenerationRequest(clean);
  }

  // If user asks for a prompt, NEVER generate an image
  if (isUserAskingForPrompt(clean)) {
    return true;
  }

  // If user asks for code / technical implementation, NEVER generate an image
  if (isCodingOrTechnicalRequest(clean)) {
    return true;
  }

  return false;
}
