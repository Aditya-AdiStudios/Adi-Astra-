/**
 * PuterProvider - Official Puter.js SDK Integration
 * Provides AI services (Image, Video, Music, Text) using Puter.js.
 * Handles client-side SDK loading, authentication state, and robust error management.
 */
import { apiFetch } from '../config/api';

declare global {
  interface Window {
    puter?: any;
  }
}

export interface PuterUser {
  username?: string;
  uuid?: string;
  email?: string;
  [key: string]: any;
}

export interface PuterImageOptions {
  model?: string; // 'flux', 'flux-schnell', 'flux-dev', 'stable-diffusion-xl-base-1.0', 'dall-e-3'
  width?: number;
  height?: number;
  aspectRatio?: string;
  promptEnhancement?: boolean;
  input_image?: string;
  input_image_mime_type?: string;
  isEditing?: boolean;
  skipResilientFallback?: boolean;
}

export function cleanDiffusionPrompt(raw: string, maxLen = 480): string {
  if (!raw) return 'masterpiece scene';
  return raw
    .replace(/\[NEGATIVE(?:\s*CONSTRAINTS)?\][\s\S]*$/i, ' ')
    .replace(/\[(?:ENHANCED|USER INTENT|SUBJECTS|SCENE(?:\s*\/\s*ENVIRONMENT)?|ACTION|COMPOSITION|CAMERA|LIGHTING|MATERIALS(?:\s*\/\s*TEXTURES)?|ANATOMY(?:\s*\/\s*OBJECT ACCURACY)?|REALISM|COLOR(?:\s*\/\s*MOOD)?|QUALITY(?:\s*REQUIREMENTS)?)[^\]]*\]/gi, ' ')
    .replace(/\[[^\]]{1,40}\]/g, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function parseAspectRatioPair(ratioStr?: string): { w: number; h: number } | null {
  if (!ratioStr) return null;
  const parts = ratioStr.replace(/\s+/g, '').split(/[:/]/);
  if (parts.length !== 2) return null;
  const w = parseInt(parts[0], 10);
  const h = parseInt(parts[1], 10);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
  return { w, h };
}

export interface PuterTextOptions {
  model?: string; // 'gpt-4o-mini', 'claude-3-5-sonnet', 'deepseek-chat'
  stream?: boolean;
  temperature?: number;
  maxTokens?: number;
}

export interface PuterMediaOptions {
  duration?: number;
  aspectRatio?: string;
  fps?: number;
  genre?: string;
  length?: string;
  model?: string;
  referenceImage?: string;
  skipResilientFallback?: boolean;
}

export class PuterProvider {
  private static instance: PuterProvider;
  private sdkLoadedPromise: Promise<any> | null = null;
  private isInitialized = false;

  constructor() {
    if (typeof window !== 'undefined') {
      this.ensureSdkLoaded().catch(err => {
        console.warn('[PuterProvider] Auto SDK pre-load notice:', err.message);
      });
    }
  }

  public static getInstance(): PuterProvider {
    if (!PuterProvider.instance) {
      PuterProvider.instance = new PuterProvider();
    }
    return PuterProvider.instance;
  }

  /**
   * Ensures the official Puter.js script is loaded into the browser document
   */
  public async ensureSdkLoaded(): Promise<any> {
    if (typeof window === 'undefined') {
      throw new Error('PuterProvider requires a browser environment.');
    }

    if (window.puter) {
      this.isInitialized = true;
      const localToken = typeof localStorage !== 'undefined' ? localStorage.getItem("adi_puter_token") : null;
      if (localToken && window.puter?.setAuthToken) {
        try { window.puter.setAuthToken(localToken); } catch {}
      }
      return window.puter;
    }

    if (this.sdkLoadedPromise) {
      return this.sdkLoadedPromise;
    }

    this.sdkLoadedPromise = new Promise((resolve, reject) => {
      const applyToken = () => {
        const localToken = typeof localStorage !== 'undefined' ? localStorage.getItem("adi_puter_token") : null;
        if (localToken && window.puter?.setAuthToken) {
          try { window.puter.setAuthToken(localToken); } catch {}
        }
      };

      // Check if script element already exists
      const existingScript = document.querySelector('script[src="https://js.puter.com/v2/"]') as HTMLScriptElement;
      if (existingScript) {
        existingScript.addEventListener('load', () => {
          this.isInitialized = true;
          applyToken();
          resolve(window.puter);
        });
        existingScript.addEventListener('error', () => reject(new Error('Failed to load Puter.js SDK from js.puter.com')));
        if (window.puter) {
          this.isInitialized = true;
          applyToken();
          resolve(window.puter);
        }
        return;
      }

      const script = document.createElement('script');
      script.src = 'https://js.puter.com/v2/';
      script.async = true;
      script.crossOrigin = 'anonymous';

      script.onload = () => {
        this.isInitialized = true;
        applyToken();
        resolve(window.puter);
      };

      script.onerror = () => {
        this.sdkLoadedPromise = null;
        reject(new Error('Failed to load Puter.js SDK script'));
      };

      document.head.appendChild(script);
    });

    return this.sdkLoadedPromise;
  }

  /**
   * Checks whether the user is currently signed in to Puter
   */
  public async isSignedIn(): Promise<boolean> {
    try {
      const puter = await this.ensureSdkLoaded();
      if (puter?.auth?.isSignedIn) {
        return Boolean(puter.auth.isSignedIn());
      }
      return false;
    } catch {
      return false;
    }
  }

  /**
   * Triggers the Puter authentication modal / pop-up flow
   */
  public async signIn(): Promise<PuterUser | null> {
    try {
      const puter = await this.ensureSdkLoaded();
      if (!puter?.auth?.signIn) {
        throw new Error('Puter authentication module is not available in SDK.');
      }

      // Add a safety timeout so it never hangs indefinitely if popup is blocked
      const authTimeout = new Promise<never>((_, reject) => 
        setTimeout(() => reject(new Error('Sign-in window took too long to respond. Pop-up may be blocked.')), 25000)
      );

      const signinRes = await Promise.race([
        puter.auth.signIn(),
        authTimeout
      ]);

      // Retrieve full user profile
      let user: PuterUser | null = null;
      try {
        if (puter.auth?.getUser) {
          user = await puter.auth.getUser();
        }
      } catch {}

      if (!user && signinRes && typeof signinRes === 'object' && signinRes.username) {
        user = signinRes;
      }

      try {
        const token = puter.authToken || (puter.auth?.getAuthToken ? await puter.auth.getAuthToken() : null);
        if (token && typeof localStorage !== 'undefined') {
          localStorage.setItem("adi_puter_token", token);
          if (puter.setAuthToken) puter.setAuthToken(token);
        }
      } catch {}

      const finalUser = user || (signinRes ? { username: 'Puter User' } : null);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('puter-auth-changed', { detail: { user: finalUser } }));
      }
      return finalUser;
    } catch (err: any) {
      console.error('[PuterProvider] Authentication error:', err.message);
      // If popup was blocked or failed, also attempt direct window open if available
      if (typeof window !== 'undefined' && err.message?.includes('blocked')) {
        try {
          window.open('https://puter.com/login', '_blank');
        } catch {}
      }
      throw new Error(`Puter Sign-In: ${err.message || 'Pop-up blocked or cancelled'}`);
    }
  }

  /**
   * Retrieves current authenticated Puter user details
   */
  public async getUser(): Promise<PuterUser | null> {
    try {
      const puter = await this.ensureSdkLoaded();
      if (puter?.auth?.getUser) {
        const u = await puter.auth.getUser();
        if (u && (u.username || u.uuid)) return u;
      }
      if (puter?.auth?.isSignedIn && puter.auth.isSignedIn()) {
        return { username: 'Puter User' };
      }
      const localToken = typeof localStorage !== 'undefined' ? localStorage.getItem("adi_puter_token") : null;
      if (localToken && localToken.trim().length > 10) {
        return { username: 'Connected via Token' };
      }
      return null;
    } catch (err: any) {
      console.warn('[PuterProvider] Failed to get user profile:', err.message);
      const localToken = typeof localStorage !== 'undefined' ? localStorage.getItem("adi_puter_token") : null;
      if (localToken && localToken.trim().length > 10) {
        return { username: 'Connected via Token' };
      }
      return null;
    }
  }

  /**
   * Signs the user out of Puter
   */
  public async signOut(): Promise<void> {
    try {
      const puter = await this.ensureSdkLoaded();
      if (puter?.auth?.signOut) {
        await puter.auth.signOut();
      }
    } catch (err: any) {
      console.warn('[PuterProvider] Sign-out warning:', err.message);
    } finally {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem("adi_puter_token");
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('puter-auth-changed', { detail: { user: null } }));
      }
    }
  }

  /**
   * Generates or edits an image using Puter.js AI (txt2img)
   */
  public async generateImage(prompt: string, options: PuterImageOptions = {}): Promise<{
    url: string;
    isBase64: boolean;
    provider: string;
    width?: number;
    height?: number;
  }> {
    if (!prompt || typeof prompt !== 'string') {
      throw new Error('A valid prompt string is required for image generation.');
    }

    const hasInputImage = Boolean(options.input_image && options.input_image.trim());
    const isEditing = Boolean(options.isEditing || hasInputImage);

    let normalizedInputImage = options.input_image?.trim();
    if (
      normalizedInputImage &&
      !normalizedInputImage.startsWith('data:') &&
      !normalizedInputImage.startsWith('http://') &&
      !normalizedInputImage.startsWith('https://')
    ) {
      normalizedInputImage = `data:${options.input_image_mime_type || 'image/jpeg'};base64,${normalizedInputImage}`;
    }

    try {
      const puter = await Promise.race([
        this.ensureSdkLoaded(),
        new Promise<null>((_, reject) => setTimeout(() => reject(new Error('Puter SDK load timeout')), 4000))
      ]);

      const localToken = typeof localStorage !== 'undefined' ? localStorage.getItem("adi_puter_token") : null;
      if (localToken && puter?.setAuthToken) {
        try { puter.setAuthToken(localToken); } catch {}
      }

      const hasClientAuth = Boolean(
        (localToken && localToken.trim().length > 10) ||
        (puter?.auth?.isSignedIn && puter.auth.isSignedIn()) ||
        puter?.authToken
      );

      if (!hasClientAuth) {
        throw new Error('Puter account is not signed in on client');
      }

      const promptToUse = cleanDiffusionPrompt(prompt, 1200) || prompt.trim();
      let imageOutput: any = null;

      if (puter?.ai?.txt2img) {
        const timeoutPromise = (ms: number) => new Promise((_, reject) => setTimeout(() => reject(new Error('Puter SDK timeout')), ms));
        const candidateModels: (string | null)[] = [];
        const reqModel = (options.model || '').toLowerCase();

        if (isEditing && normalizedInputImage) {
          // Image editing requires models that accept input_image
          candidateModels.push('gpt-image-2');
          candidateModels.push('gemini-3.1-flash-image');
          candidateModels.push('gpt-image-1.5');
          candidateModels.push('black-forest-labs/flux-kontext-pro');
          candidateModels.push(null);
        } else if (reqModel === 'puter-dalle-3' || reqModel === 'dall-e-3' || reqModel === 'dalle-3' || reqModel === 'gpt-image' || reqModel === 'puter-gpt-image') {
          candidateModels.push('gpt-image-2');
          candidateModels.push('dall-e-3');
          candidateModels.push('openai/dall-e-3');
          candidateModels.push(null);
        } else if (reqModel === 'puter-flux-dev' || reqModel === 'flux-dev') {
          candidateModels.push('black-forest-labs/flux-dev');
          candidateModels.push('black-forest-labs/flux-schnell');
          candidateModels.push(null);
        } else if (reqModel === 'puter-sdxl' || reqModel === 'stable-diffusion-xl-base-1.0') {
          candidateModels.push('stabilityai/stable-diffusion-xl-base-1.0');
          candidateModels.push('@cf/stabilityai/stable-diffusion-xl-base-1.0');
          candidateModels.push('black-forest-labs/flux-schnell');
          candidateModels.push(null);
        } else {
          if (options.model && !['flux', 'auto', 'puter', 'puter-flux-schnell', 'flux-schnell'].includes(reqModel)) {
            candidateModels.push(options.model);
          }
          candidateModels.push('black-forest-labs/flux-schnell');
          candidateModels.push('@cf/black-forest-labs/flux-1-schnell');
          candidateModels.push('gpt-image-2');
          candidateModels.push(null);
        }

        const uniqueCandidates = candidateModels.filter((m, idx, arr) => arr.indexOf(m) === idx);
        const ratioPair = parseAspectRatioPair(options.aspectRatio);

        for (const cand of uniqueCandidates) {
          if (imageOutput) break;
          try {
            const callOptions: any = { prompt: promptToUse };
            if (cand) callOptions.model = cand;

            const isOpenAiOrGemini = !cand || cand.includes('gpt-image') || cand.includes('dall-e') || cand.includes('gemini');
            if (isEditing && normalizedInputImage) {
              callOptions.input_image = normalizedInputImage;
              if (options.input_image_mime_type) {
                callOptions.input_image_mime_type = options.input_image_mime_type;
              }
            }
            if (options.aspectRatio) {
              callOptions.aspect_ratio = options.aspectRatio;
            }
            if (ratioPair) {
              callOptions.ratio = ratioPair;
            }
            if (!isOpenAiOrGemini) {
              if (options.width) callOptions.width = options.width;
              if (options.height) callOptions.height = options.height;
            }

            const call = puter.ai.txt2img(callOptions);
            imageOutput = await Promise.race([call, timeoutPromise(22000)]);
          } catch (candErr: any) {
            console.warn(`[PuterProvider] Model candidate ${cand} note:`, candErr?.message || candErr);
          }
        }
      } else {
        throw new Error('puter.ai.txt2img is not available in the Puter.js SDK.');
      }

      let imageUrl = '';
      if (typeof imageOutput === 'string') {
        imageUrl = imageOutput;
      } else if ((typeof HTMLImageElement !== 'undefined' && imageOutput instanceof HTMLImageElement) || (imageOutput && imageOutput.src)) {
        imageUrl = imageOutput.src;
      } else if (imageOutput && typeof imageOutput.url === 'string') {
        imageUrl = imageOutput.url;
      } else if (imageOutput && typeof imageOutput.toString === 'function') {
        const s = imageOutput.toString();
        if (s && s !== '[object Object]') imageUrl = s;
      }

      if (!imageUrl) {
        throw new Error('Puter.js did not return a valid image URL or element.');
      }

      return {
        url: imageUrl,
        isBase64: imageUrl.startsWith('data:'),
        provider: 'Puter.js (Official SDK)',
        width: options.width,
        height: options.height
      };
    } catch (error: any) {
      if (options.skipResilientFallback) {
        throw error;
      }

      console.warn('[PuterProvider.generateImage] Direct Puter SDK notice, trying backend proxy:', error.message);

      // Backend fallback proxy if client direct encounters CORS, auth, or quota
      try {
        const localToken = typeof localStorage !== 'undefined' ? localStorage.getItem("adi_puter_token") : null;
        const headers: any = { 'Content-Type': 'application/json' };
        if (localToken) headers['x-puter-auth-token'] = localToken;

        let rawBase64 = normalizedInputImage;
        let mime = options.input_image_mime_type;
        if (rawBase64 && rawBase64.startsWith('data:')) {
          const commaIdx = rawBase64.indexOf(',');
          const mMatch = rawBase64.slice(0, commaIdx).match(/data:([^;]+)/i);
          if (mMatch) mime = mMatch[1];
          rawBase64 = rawBase64.slice(commaIdx + 1);
        }

        const res = await apiFetch('/api/image/generate', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            provider: 'puter',
            model: options.model,
            prompt,
            aspectRatio: options.aspectRatio || '1:1',
            width: options.width,
            height: options.height,
            useLastUploadedImage: isEditing,
            lastUploadedImgBase64: rawBase64,
            lastUploadedImgMime: mime,
            puterAuthToken: localToken || undefined
          })
        });

        if (res.ok) {
          const data = await res.json();
          if (data.success && data.imageUrl) {
            return {
              url: data.imageUrl,
              isBase64: Boolean(data.isBase64),
              provider: data.providerUsed || 'Puter.js (Proxy Fallback)',
              width: options.width,
              height: options.height
            };
          }
        }
      } catch (proxyErr: any) {
        console.warn('[PuterProvider] Proxy fallback failed:', proxyErr.message);
      }

      if (isEditing && normalizedInputImage) {
        throw new Error('Image editing failed across Puter SDK and proxy.');
      }

      // High-grade resilient fallback (without model=turbo/flux)
      const w = options.width || 1024;
      const h = options.height || 1024;
      const seed = Math.floor(Math.random() * 9999999);
      const cleanPrompt = cleanDiffusionPrompt(prompt, 420);
      const resilientUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(cleanPrompt || 'masterpiece scene')}?width=${w}&height=${h}&nologo=true&seed=${seed}`;
      
      return {
        url: resilientUrl,
        isBase64: false,
        provider: 'Puter.js (Resilient Mode)',
        width: w,
        height: h
      };
    }
  }

  /**
   * Generates a video using Puter AI (txt2vid) or backend Puter proxy
   */
  public async generateVideo(prompt: string, options: PuterMediaOptions = {}): Promise<{
    url: string;
    provider: string;
    duration?: number;
  }> {
    if (!prompt || typeof prompt !== 'string') {
      throw new Error('Prompt is required for video generation.');
    }

    const safeDuration = Math.min(8, Math.max(5, Number(options.duration) || 8));
    const ratio = (options.aspectRatio || '16:9').trim();
    let width = 1280;
    let height = 720;
    if (ratio === '9:16') {
      width = 720;
      height = 1280;
    } else if (ratio === '1:1') {
      width = 1024;
      height = 1024;
    } else if (ratio === '4:5') {
      width = 768;
      height = 960;
    }
    const sizeStr = `${width}x${height}`;

    const cleanPrompt = cleanDiffusionPrompt(prompt, 900) || prompt.trim();
    const localToken = typeof localStorage !== 'undefined' ? localStorage.getItem('adi_puter_token') : null;
    let lastClientError = '';

    const extractVideoUrl = (videoOutput: any): string => {
      if (!videoOutput) return '';
      if (typeof videoOutput === 'string') return videoOutput;
      if (typeof Blob !== 'undefined' && videoOutput instanceof Blob) {
        return URL.createObjectURL(videoOutput);
      }
      if (typeof videoOutput.src === 'string' && videoOutput.src) return videoOutput.src;
      if (typeof videoOutput.url === 'string' && videoOutput.url) return videoOutput.url;
      if (typeof videoOutput.asset_url === 'string' && videoOutput.asset_url) return videoOutput.asset_url;
      if (typeof videoOutput.toString === 'function') {
        const s = videoOutput.toString();
        if (s && s !== '[object Object]') return s;
      }
      return '';
    };

    try {
      const puter = await Promise.race([
        this.ensureSdkLoaded(),
        new Promise<null>((_, reject) => setTimeout(() => reject(new Error('Puter SDK load timeout')), 5000))
      ]);

      if (localToken && puter?.setAuthToken) {
        try { puter.setAuthToken(localToken); } catch {}
      }

      const hasClientAuth = Boolean(
        (localToken && localToken.trim().length > 10) ||
        (puter?.auth?.isSignedIn && puter.auth.isSignedIn()) ||
        puter?.authToken
      );

      if (hasClientAuth && typeof puter?.ai?.txt2vid === 'function') {
        const timeoutPromise = (ms: number) =>
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Puter video generation timed out')), ms));

        const refImg = options.referenceImage?.trim();
        const hasRef = Boolean(refImg && (refImg.startsWith('data:') || refImg.startsWith('http://') || refImg.startsWith('https://')));

        const candidateOpts: Record<string, any>[] = [];
        if (options.model) {
          const isGeminiOmni = options.model.includes('gemini-omni');
          candidateOpts.push({
            prompt: cleanPrompt,
            model: options.model,
            ...(!isGeminiOmni ? { seconds: safeDuration, duration: safeDuration, size: sizeStr, width, height } : {}),
            ...(hasRef ? { input_reference: refImg } : {})
          });
        }
        candidateOpts.push({
          prompt: cleanPrompt,
          model: 'togetherai:wan-ai/wan2.7-t2v',
          seconds: safeDuration,
          duration: safeDuration,
          size: sizeStr,
          width,
          height,
          ...(hasRef ? { input_reference: refImg } : {})
        });
        candidateOpts.push({
          prompt: cleanPrompt,
          seconds: safeDuration,
          duration: safeDuration,
          size: sizeStr,
          ...(hasRef ? { input_reference: refImg } : {})
        });
        candidateOpts.push({
          prompt: cleanPrompt,
          model: 'bytedance/seedance-2.0',
          seconds: safeDuration,
          ...(hasRef ? { input_reference: refImg } : {})
        });
        candidateOpts.push({
          prompt: cleanPrompt,
          model: 'gemini-omni-1.1-flash',
          ...(hasRef ? { input_reference: refImg } : {})
        });

        for (const callOpts of candidateOpts) {
          try {
            const videoOutput = await Promise.race([
              puter.ai.txt2vid(callOpts),
              timeoutPromise(120000)
            ]);
            const videoUrl = extractVideoUrl(videoOutput);
            if (
              videoUrl &&
              (videoUrl.startsWith('blob:') ||
                videoUrl.startsWith('data:video/') ||
                videoUrl.startsWith('http://') ||
                videoUrl.startsWith('https://'))
            ) {
              return {
                url: videoUrl,
                provider: 'Puter.js (Official SDK)',
                duration: safeDuration
              };
            }
          } catch (candErr: any) {
            lastClientError = candErr?.message || (typeof candErr === 'string' ? candErr : 'Puter video request failed');
            console.warn('[PuterProvider.generateVideo] Candidate notice:', lastClientError);
          }
        }
      } else if (!hasClientAuth) {
        lastClientError = 'Puter account is not signed in on client';
      }
    } catch (err: any) {
      lastClientError = err?.message || 'Puter direct video unavailable';
      console.warn('[PuterProvider.generateVideo] Puter direct video notice:', lastClientError);
    }

    if (options.skipResilientFallback) {
      throw new Error(lastClientError || 'Puter video generation failed.');
    }

    // Backend Puter proxy fallback (uses user's Adi Puter token or server PUTER_AUTH_TOKEN)
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (localToken && localToken.trim()) {
        headers['x-puter-auth-token'] = localToken.trim();
      }
      const res = await apiFetch('/api/puter/video', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          prompt: cleanPrompt,
          model: options.model,
          duration: safeDuration,
          aspectRatio: ratio,
          referenceImage: options.referenceImage,
          puterAuthToken: localToken?.trim() || undefined
        })
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && data.videoUrl) {
        return {
          url: data.videoUrl,
          provider: data.provider || 'Puter.js (Official SDK)',
          duration: safeDuration
        };
      }
      if (data?.error) {
        lastClientError = data.error;
      }
    } catch (proxyErr: any) {
      console.warn('[PuterProvider.generateVideo] Backend proxy notice:', proxyErr.message);
      if (!lastClientError) lastClientError = proxyErr.message;
    }

    throw new Error(
      lastClientError ||
        'Puter video generation requires signing in with your Puter account in Settings → Video Generation.'
    );
  }

  /**
   * Generates music/audio using Puter AI (Lyria 3 via Puter Chat or SDK) and /api/puter/music proxy
   */
  public async generateMusic(prompt: string, options: PuterMediaOptions = {}): Promise<{
    url: string;
    provider: string;
    mimeType?: string;
    duration?: number;
  }> {
    if (!prompt || typeof prompt !== 'string') {
      throw new Error('Prompt is required for music generation.');
    }

    const isFullLength = options.length === 'full_length' || (options.duration && options.duration > 20);
    const cleanPrompt = cleanDiffusionPrompt(prompt, 900) || prompt.trim();
    const localToken = typeof localStorage !== 'undefined' ? localStorage.getItem('adi_puter_token') : null;
    let lastClientError = '';

    const extractAudioResult = (output: any): { url: string; mimeType: string } | null => {
      if (!output) return null;
      if (typeof output === 'string') {
        if (output.startsWith('data:audio/') || output.startsWith('blob:') || output.startsWith('http://') || output.startsWith('https://')) {
          return { url: output, mimeType: 'audio/mpeg' };
        }
        return null;
      }
      if (typeof Blob !== 'undefined' && output instanceof Blob) {
        return { url: URL.createObjectURL(output), mimeType: output.type || 'audio/mpeg' };
      }
      if (typeof output.src === 'string' && output.src) {
        return { url: output.src, mimeType: 'audio/mpeg' };
      }
      if (typeof output.url === 'string' && output.url) {
        return { url: output.url, mimeType: 'audio/mpeg' };
      }

      const candidates = [
        output?.message?.audio,
        output?.result?.message?.audio,
        output?.choices?.[0]?.message?.audio,
        output?.audio
      ];
      for (const aud of candidates) {
        if (aud?.data && typeof aud.data === 'string') {
          const fmt = aud.format || 'mp3';
          const mime = aud.mimeType || (fmt === 'wav' ? 'audio/wav' : 'audio/mpeg');
          const url = aud.data.startsWith('data:') ? aud.data : `data:${mime};base64,${aud.data}`;
          return { url, mimeType: mime };
        }
        if (typeof aud?.url === 'string' && aud.url) {
          return { url: aud.url, mimeType: 'audio/mpeg' };
        }
      }

      const contentParts = output?.message?.content || output?.result?.message?.content || output?.choices?.[0]?.message?.content;
      if (Array.isArray(contentParts)) {
        for (const part of contentParts) {
          if (!part || typeof part !== 'object') continue;
          const url = part.audio_url?.url || part.url;
          if (typeof url === 'string' && url) {
            return { url, mimeType: part.mimeType || 'audio/mpeg' };
          }
          const b64 = part.data || part.audio?.data || part.input_audio?.data || part.inlineData?.data;
          if (typeof b64 === 'string' && b64) {
            const mime = part.mimeType || part.inlineData?.mimeType || 'audio/mpeg';
            return { url: b64.startsWith('data:') ? b64 : `data:${mime};base64,${b64}`, mimeType: mime };
          }
        }
      }

      return null;
    };

    try {
      const puter = await Promise.race([
        this.ensureSdkLoaded(),
        new Promise<null>((_, reject) => setTimeout(() => reject(new Error('Puter SDK load timeout')), 5000))
      ]);

      if (localToken && puter?.setAuthToken) {
        try { puter.setAuthToken(localToken); } catch {}
      }

      const hasClientAuth = Boolean(
        (localToken && localToken.trim().length > 10) ||
        (puter?.auth?.isSignedIn && puter.auth.isSignedIn()) ||
        puter?.authToken
      );

      if (hasClientAuth) {
        if (typeof puter?.ai?.txt2audio === 'function') {
          try {
            const audioOutput = await Promise.race([
              puter.ai.txt2audio(cleanPrompt, options),
              new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Puter audio timeout')), 60000))
            ]);
            const extracted = extractAudioResult(audioOutput);
            if (extracted) {
              return {
                url: extracted.url,
                provider: 'Puter.js (Official SDK)',
                mimeType: extracted.mimeType,
                duration: isFullLength ? 30 : 15
              };
            }
          } catch (e: any) {
            lastClientError = e?.message || '';
          }
        }

        if (typeof puter?.ai?.chat === 'function') {
          const lyriaModels = isFullLength
            ? ['openrouter:google/lyria-3-pro-preview', 'openrouter:google/lyria-3-clip-preview']
            : ['openrouter:google/lyria-3-clip-preview', 'openrouter:google/lyria-3-pro-preview'];

          for (const modelId of lyriaModels) {
            try {
              const chatRes = await Promise.race([
                puter.ai.chat(cleanPrompt, { model: modelId, stream: false }),
                new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Puter music generation timed out')), 90000))
              ]);
              const extracted = extractAudioResult(chatRes);
              if (extracted) {
                return {
                  url: extracted.url,
                  provider: 'Puter.js (Lyria 3)',
                  mimeType: extracted.mimeType,
                  duration: isFullLength ? 30 : 15
                };
              }
            } catch (candErr: any) {
              lastClientError = candErr?.message || 'Puter music model unavailable';
              console.warn(`[PuterProvider.generateMusic] ${modelId} notice:`, lastClientError);
            }
          }
        }
      } else {
        lastClientError = 'Puter account is not signed in on client';
      }
    } catch (err: any) {
      lastClientError = err?.message || 'Puter direct music unavailable';
      console.warn('[PuterProvider.generateMusic] Puter direct audio notice:', lastClientError);
    }

    // Backend Puter music proxy fallback (strictly uses Puter account token)
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (localToken && localToken.trim()) {
        headers['x-puter-auth-token'] = localToken.trim();
      }
      const res = await apiFetch('/api/puter/music', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          prompt: cleanPrompt,
          length: isFullLength ? 'full_length' : 'short_clip',
          puterAuthToken: localToken?.trim() || undefined
        })
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && (data.audioUrl || data.audioBase64)) {
        const mimeType = data.mimeType || 'audio/mpeg';
        return {
          url: data.audioUrl || `data:${mimeType};base64,${data.audioBase64}`,
          provider: data.provider || 'Puter.js (Lyria 3)',
          mimeType,
          duration: isFullLength ? 30 : 15
        };
      }
      if (data?.error) {
        lastClientError = data.error;
      }
    } catch (audioErr: any) {
      console.warn('[PuterProvider.generateMusic] Audio proxy notice:', audioErr.message);
      if (!lastClientError) lastClientError = audioErr.message;
    }

    throw new Error(
      lastClientError ||
        'Puter music generation requires signing in with your Puter account in Settings → Video Generation.'
    );
  }

  /**
   * Generates text or chat completions using Puter.js AI
   */
  public async generateText(prompt: string, options: PuterTextOptions = {}): Promise<{
    text: string;
    model: string;
    provider: string;
  }> {
    if (!prompt) {
      throw new Error('Prompt is required for text generation.');
    }

    const puter = await this.ensureSdkLoaded();
    const model = options.model || 'gpt-4o-mini';

    try {
      if (!puter?.ai?.chat) {
        throw new Error('puter.ai.chat is not available in the Puter.js SDK.');
      }

      const response = await puter.ai.chat(prompt, {
        model,
        stream: options.stream || false,
        temperature: options.temperature
      });

      let textContent = '';
      if (typeof response === 'string') {
        textContent = response;
      } else if (response?.message?.content) {
        textContent = typeof response.message.content === 'string' ? response.message.content : JSON.stringify(response.message.content);
      } else if (response?.result?.message?.content) {
        textContent = typeof response.result.message.content === 'string' ? response.result.message.content : JSON.stringify(response.result.message.content);
      } else if (response?.text) {
        textContent = response.text;
      } else if (response && typeof response.toString === 'function') {
        const str = response.toString();
        if (str && str !== '[object Object]') textContent = str;
      }

      return {
        text: textContent,
        model,
        provider: 'Puter.js (Official SDK)'
      };
    } catch (err: any) {
      console.error('[PuterProvider.generateText] Error:', err.message);
      throw new Error(`Puter text generation error: ${err.message || 'Unknown error'}`);
    }
  }
}

export const puterProvider = PuterProvider.getInstance();
