import {
  calculateDimensionsForRatio,
  findClosestSupportedRatio,
  IMAGE_PROVIDER_CAPABILITIES,
  logImageRequestValidation,
  resolveAspectRatio,
  UploadedImageMetadata
} from "./aspectRatioResolver";
import { puterProvider, cleanDiffusionPrompt } from "../providers/puterProvider";
import { apiFetch } from "../config/api";

import {
  resolveFlux2PresetDimensions,
  validateFlux2Dimensions,
  type Flux2NeuronsEstimate,
} from "../shared/cloudflareModels";
import { prepareCloudflareReferenceImage } from "../utils/cloudflareImagePrep";

export interface CloudflareFlux2InputImageParam {
  fieldName?: string;
  dataUrl?: string;
  base64?: string;
  mimeType?: string;
  fileName?: string;
}

export interface ImageProviderParams {
  prompt: string;
  aspectRatio?: string;
  steps?: number;
  guidance?: number;
  seed?: number;
  inputImages?: CloudflareFlux2InputImageParam[];
  useLastUploadedImage?: boolean;
  lastUploadedImgBase64?: string;
  lastUploadedImgMime?: string;
  origWidth?: number;
  origHeight?: number;
  computedDisplayRatio?: string;
  width?: number;
  height?: number;
  uploadedMetadata?: UploadedImageMetadata;
}

export interface ImageProviderResult {
  imageUrl: string;
  isBase64: boolean;
  resolvedRatio?: string;
  width?: number;
  height?: number;
  modelUsed?: string;
  fixedSteps?: number;
  estimatedNeurons?: Flux2NeuronsEstimate;
  providerUsed?: string;
  aspectRatioNote?: string;
  usage?: {
    remaining?: number;
    limit?: number;
    resetAt?: string;
    retryAfterSeconds?: number;
    source?: string;
  };
}

export interface ImageProvider {
  id: string;
  name: string;
  generateImage(params: ImageProviderParams): Promise<ImageProviderResult>;
}

export class CloudflareFluxError extends Error {
  status: number;
  code: string;
  noFallback = true as const;
  usage?: ImageProviderResult["usage"];

  constructor(message: string, status = 500, code = "CLOUDFLARE_API_ERROR", usage?: ImageProviderResult["usage"]) {
    super(message);
    this.name = "CloudflareFluxError";
    this.status = status;
    this.code = code;
    this.usage = usage;
  }
}

export class CloudflareFluxImageProvider implements ImageProvider {
  id = "cloudflare-flux";
  name = "Cloudflare FLUX.1 Schnell";
  private inFlight = new Map<string, Promise<ImageProviderResult>>();

  async generateImage(params: ImageProviderParams): Promise<ImageProviderResult> {
    const hasSourceImage = Boolean(params.lastUploadedImgBase64 && !params.lastUploadedImgMime?.includes("svg"));
    const isEditing = Boolean(hasSourceImage && params.useLastUploadedImage !== false);
    if (isEditing) {
      throw new CloudflareFluxError(
        "Cloudflare FLUX (@cf/black-forest-labs/flux-1-schnell) only supports text-to-image generation and does not support image editing or reference images.",
        400,
        "UNSUPPORTED_CAPABILITY"
      );
    }

    const cleanPrompt = (params.prompt || "").trim();
    if (!cleanPrompt) {
      throw new CloudflareFluxError("Prompt is required to generate an image with Cloudflare FLUX.", 400, "INVALID_PROMPT");
    }

    const requestedRatio = (params.aspectRatio || "1:1").trim();
    const dedupeKey = `${requestedRatio}::${params.steps ?? "default"}::${cleanPrompt}`;
    const existing = this.inFlight.get(dedupeKey);
    if (existing) {
      return existing;
    }

    const reqPromise = (async (): Promise<ImageProviderResult> => {
      const token = typeof localStorage !== "undefined" ? localStorage.getItem("firebaseToken") : null;
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (token) headers["Authorization"] = `Bearer ${token}`;

      const res = await apiFetch("/api/image/cloudflare/generate", {
        method: "POST",
        headers,
        body: JSON.stringify({
          prompt: cleanPrompt,
          aspectRatio: requestedRatio,
          ...(params.steps !== undefined ? { steps: params.steps } : {}),
        }),
      });

      let data: any = null;
      try {
        data = await res.json();
      } catch {
        throw new CloudflareFluxError(
          `Cloudflare FLUX returned an invalid server response (HTTP ${res.status}).`,
          res.status || 502,
          "INVALID_RESPONSE"
        );
      }

      if (!res.ok || !data?.success || !data?.imageUrl) {
        throw new CloudflareFluxError(
          data?.error || `Cloudflare FLUX generation failed (HTTP ${res.status}).`,
          res.status || 500,
          data?.code || "CLOUDFLARE_API_ERROR",
          data?.usage
        );
      }

      return {
        imageUrl: data.imageUrl,
        isBase64: Boolean(data.isBase64 ?? String(data.imageUrl).startsWith("data:")),
        resolvedRatio: data.aspectRatio || "1:1",
        width: data.width || 1024,
        height: data.height || 1024,
        modelUsed: data.modelUsed,
        providerUsed: data.providerUsed || this.name,
        ...(data.aspectRatioNote ? { aspectRatioNote: data.aspectRatioNote } : {}),
        ...(data.usage ? { usage: data.usage } : {}),
      };
    })();

    this.inFlight.set(dedupeKey, reqPromise);
    try {
      return await reqPromise;
    } finally {
      this.inFlight.delete(dedupeKey);
    }
  }
}

export class CloudflareFlux2KleinProvider implements ImageProvider {
  id = "cloudflare-flux-2-klein-4b";
  name = "Cloudflare FLUX.2 Klein 4B";
  private inFlight = new Map<string, Promise<ImageProviderResult>>();

  async generateImage(params: ImageProviderParams): Promise<ImageProviderResult> {
    const cleanPrompt = (params.prompt || "").trim();
    if (!cleanPrompt) {
      throw new CloudflareFluxError(
        "Prompt is required to generate an image with Cloudflare FLUX.2 Klein 4B.",
        400,
        "INVALID_PROMPT"
      );
    }

    let targetWidth = params.width;
    let targetHeight = params.height;
    let targetRatio = (params.aspectRatio || "1:1").trim();

    if (targetWidth !== undefined || targetHeight !== undefined) {
      const check = validateFlux2Dimensions(targetWidth, targetHeight);
      if (check.valid === false) {
        throw new CloudflareFluxError(check.error, 400, "INVALID_DIMENSIONS");
      }
      targetWidth = check.width;
      targetHeight = check.height;
    } else {
      const preset = resolveFlux2PresetDimensions(targetRatio);
      targetWidth = preset.width;
      targetHeight = preset.height;
      targetRatio = preset.ratio;
    }

    // Prepare up to 4 reference images (resizing strictly < 512x512 on client when needed)
    let preparedInputs: CloudflareFlux2InputImageParam[] = [];
    if (Array.isArray(params.inputImages) && params.inputImages.length > 0) {
      if (params.inputImages.length > 4) {
        throw new CloudflareFluxError(
          "Cloudflare FLUX.2 Klein 4B supports up to 4 reference images (input_image_0 to input_image_3).",
          400,
          "INVALID_REFERENCE_IMAGE"
        );
      }
      preparedInputs = params.inputImages.map((item, idx) => ({
        fieldName: item.fieldName || `input_image_${idx}`,
        ...(item.dataUrl ? { dataUrl: item.dataUrl } : {}),
        ...(item.base64 ? { base64: item.base64 } : {}),
        ...(item.mimeType ? { mimeType: item.mimeType } : {}),
        ...(item.fileName ? { fileName: item.fileName } : {}),
      }));
    } else if (
      params.lastUploadedImgBase64 &&
      params.useLastUploadedImage !== false &&
      !params.lastUploadedImgMime?.includes("svg")
    ) {
      const rawSrc = params.lastUploadedImgBase64.startsWith("data:") || params.lastUploadedImgBase64.startsWith("http")
        ? params.lastUploadedImgBase64
        : `data:${params.lastUploadedImgMime || "image/png"};base64,${params.lastUploadedImgBase64}`;
      const prepped = await prepareCloudflareReferenceImage(rawSrc, 511);
      preparedInputs = [
        {
          fieldName: "input_image_0",
          dataUrl: prepped.dataUrl,
          mimeType: prepped.mimeType,
          fileName: prepped.fileName,
        },
      ];
    }

    const dedupeKey = [
      targetWidth,
      targetHeight,
      params.guidance ?? "default",
      params.seed ?? "random",
      preparedInputs.map((i) => `${i.fieldName}:${(i.dataUrl || i.base64 || "").slice(0, 32)}`).join("|"),
      cleanPrompt,
    ].join("::");

    const existing = this.inFlight.get(dedupeKey);
    if (existing) {
      return existing;
    }

    const reqPromise = (async (): Promise<ImageProviderResult> => {
      const token = typeof localStorage !== "undefined" ? localStorage.getItem("firebaseToken") : null;
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (token) headers["Authorization"] = `Bearer ${token}`;

      const res = await apiFetch("/api/image/cloudflare/flux2/generate", {
        method: "POST",
        headers,
        body: JSON.stringify({
          prompt: cleanPrompt,
          aspectRatio: targetRatio,
          width: targetWidth,
          height: targetHeight,
          ...(params.guidance !== undefined && params.guidance !== null ? { guidance: params.guidance } : {}),
          ...(params.seed !== undefined && params.seed !== null ? { seed: params.seed } : {}),
          ...(preparedInputs.length > 0 ? { inputImages: preparedInputs } : {}),
        }),
      });

      let data: any = null;
      try {
        data = await res.json();
      } catch {
        throw new CloudflareFluxError(
          `Cloudflare FLUX.2 Klein 4B returned an invalid server response (HTTP ${res.status}).`,
          res.status || 502,
          "INVALID_RESPONSE"
        );
      }

      if (!res.ok || !data?.success || !data?.imageUrl) {
        throw new CloudflareFluxError(
          data?.error || `Cloudflare FLUX.2 Klein 4B generation failed (HTTP ${res.status}).`,
          res.status || 500,
          data?.code || "CLOUDFLARE_API_ERROR",
          data?.usage
        );
      }

      return {
        imageUrl: data.imageUrl,
        isBase64: Boolean(data.isBase64 ?? String(data.imageUrl).startsWith("data:")),
        resolvedRatio: data.aspectRatio || targetRatio,
        width: data.width || targetWidth,
        height: data.height || targetHeight,
        modelUsed: data.modelUsed,
        fixedSteps: data.fixedSteps,
        estimatedNeurons: data.estimatedNeurons,
        providerUsed: data.providerUsed || this.name,
        ...(data.usage ? { usage: data.usage } : {}),
      };
    })();

    this.inFlight.set(dedupeKey, reqPromise);
    try {
      return await reqPromise;
    } finally {
      this.inFlight.delete(dedupeKey);
    }
  }
}

export class GeminiImageProvider implements ImageProvider {
  id: string;
  name: string;
  private aiClient: any;
  private modelName: string;

  constructor(id: string, name: string, modelName: string, aiClient: any) {
    this.id = id;
    this.name = name;
    this.modelName = modelName;
    this.aiClient = aiClient;
  }

  async generateImage(params: ImageProviderParams): Promise<ImageProviderResult> {
    const partsForImageGen: any[] = [];
    if (params.lastUploadedImgBase64 && !params.lastUploadedImgMime?.includes("svg")) {
      partsForImageGen.push({
        inlineData: {
          mimeType: params.lastUploadedImgMime || "image/jpeg",
          data: params.lastUploadedImgBase64,
        }
      });
    }

    let basePrompt = params.prompt;
    if (params.lastUploadedImgBase64) {
      basePrompt = `[IMAGE EDITING REQUEST]\nOriginal Prompt: "${params.prompt}"\n\nCRITICAL INSTRUCTIONS FOR PROFESSIONAL EDITING:\n1. PRESERVE ORIGINAL IMAGE subject identity, faces, anatomy, style, perspective, and core structure.\n2. When changing aspect ratio, intelligently outpaint/extend the scene naturally without stretching or distorting people, objects, or faces.\n3. Apply only the requested modifications cleanly.`;
    }
    const enhancedPrompt = params.lastUploadedImgBase64 ? basePrompt : `${basePrompt}, high quality, 4k, insanely detailed, masterpiece, best quality`;
    partsForImageGen.push({ text: enhancedPrompt });

    // Determine supported aspect ratio for this Gemini model
    const capabilities = IMAGE_PROVIDER_CAPABILITIES[this.id] || {
      supportedRatios: ["1:1", "16:9", "9:16", "4:3", "3:4"]
    };
    const targetRatio = params.aspectRatio || "1:1";
    const nativeRatio = findClosestSupportedRatio(targetRatio, capabilities.supportedRatios);

    let base64EncodeString = "";
    let detectedMime = "image/jpeg";
    
    // 1. Generate image using server-side Gemini API
    try {
      const token = typeof localStorage !== "undefined" ? localStorage.getItem("firebaseToken") : null;
      const headers: any = { "Content-Type": "application/json" };
      if (token) headers["Authorization"] = `Bearer ${token}`;

      const res = await apiFetch("/api/image/generate", {
        method: "POST",
        headers,
        body: JSON.stringify({
          provider: this.modelName || "gemini-3.1-flash-lite-image",
          prompt: enhancedPrompt || params.prompt,
          aspectRatio: nativeRatio,
          useLastUploadedImage: params.useLastUploadedImage,
          lastUploadedImgBase64: params.lastUploadedImgBase64,
          lastUploadedImgMime: params.lastUploadedImgMime
        })
      });

      if (res.ok) {
        const data = await res.json();
        if (data.success && data.imageUrl) {
          return {
            imageUrl: data.imageUrl,
            isBase64: Boolean(data.isBase64),
            resolvedRatio: nativeRatio,
            providerUsed: data.providerUsed || this.name
          };
        }
      }
    } catch (proxyErr: any) {
      console.warn("[Gemini image server notice]:", proxyErr.message);
    }

    if (!base64EncodeString) {
      // Graceful high-fidelity generation with the requested prompt & exact aspect ratio (NO model=turbo to avoid 402 limits)
      const { width: pWidth, height: pHeight } = calculateDimensionsForRatio(nativeRatio, 1024 * 1024);
      const seed = Math.floor(Math.random() * 99999999);
      const cleanPrompt = cleanDiffusionPrompt(params.prompt || "", 450);
      const fallbackUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(cleanPrompt || "masterpiece image")}?width=${pWidth}&height=${pHeight}&nologo=true&seed=${seed}`;
      return {
        imageUrl: fallbackUrl,
        isBase64: false,
        resolvedRatio: nativeRatio,
        providerUsed: this.name
      };
    }

    return {
      imageUrl: `data:${detectedMime};base64,${base64EncodeString}`,
      isBase64: true,
      resolvedRatio: nativeRatio,
      providerUsed: this.name
    };
  }
}

export class PuterImageProvider implements ImageProvider {
  id: string;
  name: string;
  model: string;

  constructor(id: string = "puter", name: string = "Puter AI (Flux Schnell)", model: string = "flux-schnell") {
    this.id = id;
    this.name = name;
    this.model = model;
  }

  async generateImage(params: ImageProviderParams): Promise<ImageProviderResult> {
    const targetRatio = params.aspectRatio || "1:1";
    const { width, height } = calculateDimensionsForRatio(targetRatio, 1024 * 1024);
    const hasSourceImage = Boolean(params.lastUploadedImgBase64 && !params.lastUploadedImgMime?.includes("svg"));
    const isEditing = Boolean(hasSourceImage && params.useLastUploadedImage !== false);
    const cleanPrompt = cleanDiffusionPrompt(params.prompt || "", 800);
    const sourceMime = params.lastUploadedImgMime || "image/jpeg";
    const inputImageDataUri = isEditing && params.lastUploadedImgBase64
      ? (params.lastUploadedImgBase64.startsWith("data:") || params.lastUploadedImgBase64.startsWith("http")
          ? params.lastUploadedImgBase64
          : `data:${sourceMime};base64,${params.lastUploadedImgBase64}`)
      : undefined;

    try {
      const res = await puterProvider.generateImage(cleanPrompt, {
        model: this.model,
        width,
        height,
        aspectRatio: targetRatio,
        input_image: inputImageDataUri,
        input_image_mime_type: isEditing ? sourceMime : undefined,
        isEditing,
        skipResilientFallback: true
      });

      if (res && res.url) {
        return {
          imageUrl: res.url,
          isBase64: res.isBase64,
          resolvedRatio: targetRatio,
          providerUsed: res.provider || this.name
        };
      }
    } catch (err: any) {
      console.warn(`[PuterImageProvider] Direct SDK call notice for ${this.name}:`, err.message);
    }

    // Try server proxy for image generation / editing
    try {
      const token = typeof localStorage !== 'undefined' ? localStorage.getItem("adi_puter_token") : null;
      const headers: any = { "Content-Type": "application/json" };
      if (token) headers["x-puter-auth-token"] = token;

      const res = await apiFetch("/api/image/generate", {
        method: "POST",
        headers,
        body: JSON.stringify({
          provider: this.id || "puter",
          model: this.model,
          prompt: isEditing ? params.prompt : cleanPrompt,
          aspectRatio: targetRatio,
          width,
          height,
          puterAuthToken: token,
          useLastUploadedImage: isEditing,
          lastUploadedImgBase64: isEditing ? params.lastUploadedImgBase64 : undefined,
          lastUploadedImgMime: isEditing ? sourceMime : undefined
        })
      });

      if (res.ok) {
        const data = await res.json();
        if (data.success && data.imageUrl) {
          return {
            imageUrl: data.imageUrl,
            isBase64: Boolean(data.isBase64 || data.imageUrl.startsWith("data:")),
            resolvedRatio: targetRatio,
            providerUsed: data.providerUsed || this.name
          };
        }
      }
    } catch (proxyErr: any) {
      console.warn("[PuterImageProvider] Server proxy call notice:", proxyErr.message);
    }

    if (isEditing) {
      throw new Error("Puter image editing unavailable; escalating to multimodal edit provider");
    }

    // High quality resilient fallback for Puter Engine (NO model=turbo to avoid 402 limits)
    const { width: pWidth, height: pHeight } = calculateDimensionsForRatio(targetRatio, 1024 * 1024);
    const seed = Math.floor(Math.random() * 99999999);
    const safeUrlPrompt = cleanDiffusionPrompt(params.prompt || "", 450);
    const fallbackUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(safeUrlPrompt || "masterpiece image")}?width=${pWidth}&height=${pHeight}&nologo=true&seed=${seed}`;
    return {
      imageUrl: fallbackUrl,
      isBase64: false,
      resolvedRatio: targetRatio,
      providerUsed: this.name
    };
  }
}

export class PollinationsImageProvider implements ImageProvider {
  id = "pollinations";
  name = "Pollinations.ai (Flux Free)";

  async generateImage(params: ImageProviderParams): Promise<ImageProviderResult> {
    const targetRatio = params.aspectRatio || "1:1";
    const { width, height } = calculateDimensionsForRatio(targetRatio, 1024 * 1024);
    const hasSourceImage = Boolean(params.lastUploadedImgBase64 && !params.lastUploadedImgMime?.includes("svg"));
    const isEditing = Boolean(hasSourceImage && params.useLastUploadedImage !== false);
    const cleanPrompt = cleanDiffusionPrompt(params.prompt || "", 450);

    try {
      const puterToken = typeof localStorage !== "undefined" ? localStorage.getItem("adi_puter_token") : null;
      const headers: any = { "Content-Type": "application/json" };
      if (puterToken) headers["x-puter-auth-token"] = puterToken;

      const res = await apiFetch("/api/image/generate", {
        method: "POST",
        headers,
        body: JSON.stringify({
          provider: "pollinations",
          prompt: isEditing ? params.prompt : cleanPrompt,
          aspectRatio: targetRatio,
          width,
          height,
          puterAuthToken: puterToken,
          useLastUploadedImage: isEditing,
          lastUploadedImgBase64: isEditing ? params.lastUploadedImgBase64 : undefined,
          lastUploadedImgMime: isEditing ? (params.lastUploadedImgMime || "image/jpeg") : undefined
        })
      });

      if (res.ok) {
        const data = await res.json();
        if (data.success && data.imageUrl) {
          return {
            imageUrl: data.imageUrl,
            isBase64: Boolean(data.isBase64 || data.imageUrl.startsWith("data:")),
            resolvedRatio: targetRatio,
            providerUsed: data.providerUsed || this.name
          };
        }
      }
    } catch (proxyErr: any) {
      console.warn("[PollinationsImageProvider] Server route notice:", proxyErr.message);
    }

    if (isEditing) {
      throw new Error("Pollinations image editing unavailable; escalating to multimodal edit provider");
    }

    const seed = Math.floor(Math.random() * 99999999);
    // Use default free engine without model=turbo or model=flux to prevent 402 errors
    const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(cleanPrompt || "masterpiece image")}?width=${width}&height=${height}&nologo=true&seed=${seed}`;
    return {
      imageUrl: url,
      isBase64: false,
      resolvedRatio: targetRatio,
      providerUsed: this.name
    };
  }
}

export class PollinationsSanaError extends Error {
  status: number;
  code: string;
  retryAfterSeconds?: number;
  fixUrl?: string;
  noFallback = true as const;

  constructor(
    message: string,
    status = 500,
    code = "UPSTREAM_ERROR",
    options?: { retryAfterSeconds?: number; fixUrl?: string }
  ) {
    super(message);
    this.name = "PollinationsSanaError";
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = options?.retryAfterSeconds;
    this.fixUrl = options?.fixUrl;
  }
}

export class PollinationsSanaImageProvider implements ImageProvider {
  id = "pollinations-sana";
  name = "Pollinations AI (sana)";

  async generateImage(params: ImageProviderParams & { model?: string; resolution?: string; allowPaidModel?: boolean }): Promise<ImageProviderResult> {
    const cleanPrompt = (params.prompt || "").trim();
    if (!cleanPrompt) {
      throw new PollinationsSanaError("Please enter a prompt to generate an image with Pollinations AI.", 400, "INVALID_PROMPT");
    }

    const selectedModel =
      params.model ||
      (typeof localStorage !== "undefined" ? localStorage.getItem("adi_pollinations_image_model") || "sana" : "sana");
    const isClassicSana = selectedModel.toLowerCase() === "sana";
    const hasSourceImage = Boolean(params.lastUploadedImgBase64 && !params.lastUploadedImgMime?.includes("svg"));
    const isEditing = Boolean(hasSourceImage && params.useLastUploadedImage !== false);

    if (isClassicSana && isEditing) {
      throw new PollinationsSanaError(
        "Pollinations Classic Sana only supports text-to-image generation and does not support native image editing or reference images.",
        400,
        "UNSUPPORTED_CAPABILITY"
      );
    }

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    const userPollKey = typeof localStorage !== "undefined" ? (localStorage.getItem("adi_pollinations_token") || "").trim() : "";
    if (userPollKey) {
      headers["x-pollinations-api-key"] = userPollKey;
    }

    const res = await apiFetch("/api/image/pollinations/generate", {
      method: "POST",
      headers,
      body: JSON.stringify({
        prompt: cleanPrompt,
        model: selectedModel,
        aspectRatio: params.aspectRatio || "1:1",
        width: params.width,
        height: params.height,
        resolution: params.resolution,
        seed: params.seed,
        isEditing,
        hasReferenceImage: hasSourceImage && isEditing,
        allowPaidModel: Boolean(params.allowPaidModel),
      }),
    });

    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success || !data?.imageUrl) {
      const retryHeader = res.headers.get("retry-after");
      const retryAfterSeconds =
        typeof data?.retryAfterSeconds === "number"
          ? data.retryAfterSeconds
          : retryHeader && !Number.isNaN(Number(retryHeader))
            ? Math.ceil(Number(retryHeader))
            : undefined;
      throw new PollinationsSanaError(
        data?.error || `Pollinations AI returned HTTP ${res.status}.`,
        res.status || 502,
        data?.code || "UPSTREAM_ERROR",
        { retryAfterSeconds, fixUrl: data?.fixUrl }
      );
    }

    return {
      imageUrl: data.imageUrl,
      isBase64: Boolean(data.isBase64 || data.imageUrl.startsWith("data:")),
      resolvedRatio: data.aspectRatio || params.aspectRatio || "1:1",
      width: data.width,
      height: data.height,
      modelUsed: data.modelUsed || selectedModel,
      providerUsed: data.providerUsed || this.name,
      aspectRatioNote: data.scaledDown
        ? `Scaled to ${data.width}×${data.height} px within Pollinations Classic Sana's 768×768 area limit.`
        : undefined,
    };
  }
}

export class AdiImagen1Provider implements ImageProvider {
  id = "adi_imagen_1";
  name = "Adi imagen 1";
  private aiClient: any;

  constructor(aiClient: any) {
    this.aiClient = aiClient;
  }

  private getProceduralSvg(prompt: string, width: number, height: number): string | null {
    const p = prompt.toLowerCase();
    if (p.includes("spark") || p.includes("gemini") || p.includes("star") || p.includes("logo")) {
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <defs>
    <linearGradient id="adiSparkGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#1e40af" />
      <stop offset="30%" stop-color="#3b82f6" />
      <stop offset="65%" stop-color="#8b5cf6" />
      <stop offset="100%" stop-color="#ec4899" />
    </linearGradient>
    <filter id="adiGlow" x="-30%" y="-30%" width="160%" height="160%">
      <feGaussianBlur stdDeviation="35" result="blur" />
      <feComposite in="SourceGraphic" in2="blur" operator="over" />
    </filter>
    <radialGradient id="adiBgGlow" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#3b82f6" stop-opacity="0.25" />
      <stop offset="60%" stop-color="#ec4899" stop-opacity="0.08" />
      <stop offset="100%" stop-color="#07070d" stop-opacity="0" />
    </radialGradient>
  </defs>
  <rect width="100%" height="100%" fill="#07070d" rx="28" />
  <circle cx="${width/2}" cy="${height/2}" r="${Math.min(width, height) * 0.45}" fill="url(#adiBgGlow)" />
  <g transform="translate(${width/2}, ${height/2}) scale(${Math.min(width, height) / 512})">
    <path d="M 0 -220 C 0 -60 60 0 220 0 C 60 0 0 60 0 220 C 0 60 -60 0 -220 0 C -60 0 0 -60 0 -220 Z" fill="url(#adiSparkGrad)" opacity="0.4" filter="url(#adiGlow)" />
    <path d="M 0 -210 C 0 -55 55 0 210 0 C 55 0 0 55 0 210 C 0 55 -55 0 -210 0 C -55 0 0 -55 0 -210 Z" fill="url(#adiSparkGrad)" filter="drop-shadow(0 0 16px rgba(236, 72, 153, 0.6))" />
    <circle cx="0" cy="0" r="14" fill="#ffffff" opacity="0.8" filter="blur(4px)" />
  </g>
</svg>`;
    }
    return null;
  }

  async generateImage(params: ImageProviderParams): Promise<ImageProviderResult> {
    const targetRatio = params.aspectRatio || "1:1";
    const { width, height } = calculateDimensionsForRatio(targetRatio, 1024 * 1024);
    
    const cleanPrompt = (params.prompt || "")
      .replace(/\[(?:ENHANCED|USER INTENT|SUBJECTS|SCENE|ACTION|COMPOSITION|CAMERA|LIGHTING|MATERIALS|ANATOMY|REALISM|COLOR|QUALITY|NEGATIVE)[^\]]*\]/gi, " ")
      .replace(/[\r\n]+/g, " ")
      .trim();

    let finalSvg = this.getProceduralSvg(cleanPrompt, width, height);

    if (!finalSvg) {
      const codeGenPrompt = `You are Adi Imagen 1, an elite visual designer that creates beautiful vector images, logos, graphics, and artwork purely using clean, responsive HTML and SVG.

USER REQUEST: "${cleanPrompt}"
ASPECT RATIO: "${targetRatio}" (${width}x${height})

CRITICAL REQUIREMENTS:
1. Generate a complete, standalone, visually breathtaking <svg> or HTML snippet that draws this image.
2. If this is a logo or symbol (e.g. spark logo, tech logo, badge, emblem):
   - Use smooth organic SVG curves (<path>, <circle>, <polygon>), rich gradients (<linearGradient>, <radialGradient>), glow filters, and drop shadows.
   - Include a sleek dark or vibrant background container.
3. If this is a scene, character, object, or illustration:
   - Use multi-layered SVG paths, highlights, depth, silhouettes, and aesthetic colors.
4. Output ONLY the raw HTML/SVG code. Do NOT write markdown explanations. Do NOT provide commentary.`;

      if (this.aiClient?.models?.generateContent) {
        try {
          const res = await this.aiClient.models.generateContent({
            model: "gemini-3.6-flash",
            contents: [{ role: "user", parts: [{ text: codeGenPrompt }] }]
          });
          if (res?.text) finalSvg = res.text.trim();
        } catch {
          try {
            const fallbackRes = await this.aiClient.models.generateContent({
              model: "gemini-3.1-flash-lite",
              contents: [{ role: "user", parts: [{ text: codeGenPrompt }] }]
            });
            if (fallbackRes?.text) finalSvg = fallbackRes.text.trim();
          } catch {}
        }
      }

      if (!finalSvg && typeof puterProvider !== "undefined") {
        try {
          const puterRes = await puterProvider.generateText(codeGenPrompt);
          if (puterRes && puterRes.text) {
            finalSvg = puterRes.text.trim();
          }
        } catch {}
      }

      if (!finalSvg) {
        finalSvg = this.getProceduralSvg(cleanPrompt || "spark logo", width, height);
      }
    }

    let sanitizedCode = (finalSvg || "")
      .replace(/^```(?:html|xml|svg)?/i, "")
      .replace(/```$/i, "")
      .trim();

    const svgMatch = sanitizedCode.match(/<svg[\s\S]*?<\/svg>/i);
    let svgContent = svgMatch ? svgMatch[0] : "";

    if (!svgContent) {
      svgContent = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <foreignObject width="100%" height="100%">
    <div xmlns="http://www.w3.org/1999/xhtml" style="width:100%;height:100%;margin:0;padding:0;overflow:hidden;display:flex;align-items:center;justify-content:center;background:#07070d;font-family:system-ui,sans-serif;">
      ${sanitizedCode}
    </div>
  </foreignObject>
</svg>`;
    } else {
      if (!svgContent.includes('xmlns="http://www.w3.org/2000/svg"')) {
        svgContent = svgContent.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
      }
    }

    const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgContent)}`;

    if (typeof document !== "undefined") {
      try {
        const img = new Image();
        img.crossOrigin = "anonymous";
        await new Promise((resolve) => {
          img.onload = resolve;
          img.onerror = resolve;
          img.src = svgDataUrl;
          setTimeout(resolve, 600);
        });

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (ctx && img.naturalWidth > 0) {
          ctx.drawImage(img, 0, 0, width, height);
          const pngUrl = canvas.toDataURL("image/png");
          return {
            imageUrl: pngUrl,
            isBase64: true,
            resolvedRatio: targetRatio,
            providerUsed: this.name
          };
        }
      } catch (canvasErr) {
        console.warn("[AdiImagen1Provider] Canvas raster notice, using SVG data URL:", canvasErr);
      }
    }

    return {
      imageUrl: svgDataUrl,
      isBase64: true,
      resolvedRatio: targetRatio,
      providerUsed: this.name
    };
  }
}

export class ImageGenerationService {
  private providers: ImageProvider[] = [];

  constructor(aiClient: any) {
    // 0. Adi Imagen 1 (HTML/SVG Vector Engine)
    this.providers.push(new AdiImagen1Provider(aiClient));
    // 1. Puter.js Image Generation Models (Flux Schnell, Flux Dev, SDXL, DALL-E 3 / GPT Image)
    this.providers.push(new PuterImageProvider("puter", "Puter AI (Flux Schnell)", "flux-schnell"));
    this.providers.push(new PuterImageProvider("puter-flux-schnell", "Puter AI (Flux Schnell)", "flux-schnell"));
    this.providers.push(new PuterImageProvider("puter-flux-dev", "Puter AI (Flux Dev)", "flux-dev"));
    this.providers.push(new PuterImageProvider("puter-sdxl", "Puter AI (Stable Diffusion XL)", "stable-diffusion-xl-base-1.0"));
    this.providers.push(new PuterImageProvider("puter-dalle-3", "Puter AI (DALL-E 3 / GPT Image)", "dall-e-3"));
    this.providers.push(new PuterImageProvider("puter-gpt-image", "Puter AI (DALL-E 3 / GPT Image)", "dall-e-3"));
    // 1.5 Cloudflare Workers AI FLUX.1 Schnell & FLUX.2 Klein 4B
    this.providers.push(new CloudflareFluxImageProvider());
    this.providers.push(new CloudflareFlux2KleinProvider());
    // 2. Pollinations.ai (Free Flux) & Pollinations AI (sana) Classic
    this.providers.push(new PollinationsImageProvider());
    this.providers.push(new PollinationsSanaImageProvider());
    // 3. Fallback Gemini providers (kept internally for fallback if needed)
    this.providers.push(new GeminiImageProvider("gemini-3.1-flash-image", "Gemini 3.1 Flash Image", "gemini-3.1-flash-image", aiClient));
    this.providers.push(new GeminiImageProvider("gemini", "Gemini Image", "gemini-3.1-flash-image", aiClient));
  }

  getProvider(id: string): ImageProvider | undefined {
    if (id === "adi_imagen_1" || id === "adi-imagen-1" || id === "adi_imagen1" || id === "html" || id === "html-image") {
      return this.providers.find(p => p.id === "adi_imagen_1");
    }

    if (!id || id === "auto") {
      return this.providers.find(p => p.id === "puter") || this.providers.find(p => p.id === "pollinations") || this.providers[0];
    }
    
    const match = this.providers.find(p => p.id === id);
    if (match) return match;

    if (id === "puter-dalle-3" || id === "puter-gpt-image" || id === "dall-e-3" || id === "dalle-3" || id === "gpt-image") {
      return this.providers.find(p => p.id === "puter-dalle-3") || this.providers.find(p => p.id === "puter");
    }
    if (id === "puter" || id === "puterjs" || id === "flux-2.2" || id === "puter-flux-schnell") {
      return this.providers.find(p => p.id === "puter-flux-schnell") || this.providers.find(p => p.id === "puter");
    }
    if (id === "puter-flux-dev") {
      return this.providers.find(p => p.id === "puter-flux-dev") || this.providers.find(p => p.id === "puter");
    }
    if (id === "puter-sdxl") {
      return this.providers.find(p => p.id === "puter-sdxl") || this.providers.find(p => p.id === "puter");
    }
    if (id === "pollinations" || id === "flux") {
      return this.providers.find(p => p.id === "pollinations");
    }
    if (id === "pollinations-sana" || id === "sana") {
      return this.providers.find(p => p.id === "pollinations-sana");
    }
    if (id === "cloudflare-flux" || id === "cloudflare" || id === "@cf/black-forest-labs/flux-1-schnell") {
      return this.providers.find(p => p.id === "cloudflare-flux");
    }
    if (
      id === "cloudflare-flux-2-klein-4b" ||
      id === "flux-2-klein-4b" ||
      id === "@cf/black-forest-labs/flux-2-klein-4b"
    ) {
      return this.providers.find(p => p.id === "cloudflare-flux-2-klein-4b");
    }
    if (id.includes("fast")) {
      return this.providers.find(p => p.id === "imagen-3.0-fast-generate-001") || this.providers.find(p => p.id === "imagen-3.0-generate-002");
    }
    if (id.includes("imagen")) {
      return this.providers.find(p => p.id === "imagen-3.0-generate-002") || this.providers.find(p => p.id === "gemini");
    }
    if (id.includes("lite")) {
      return this.providers.find(p => p.id === "gemini-3.1-flash-lite-image");
    }
    if (id.includes("gemini") || id.includes("flash")) {
      return this.providers.find(p => p.id === "gemini-3.1-flash-image") || this.providers.find(p => p.id === "gemini");
    }

    return this.providers[0];
  }

  
  async enhancePromptWithDirector(basePrompt: string, isEditing: boolean): Promise<string> {
    try {
      if (basePrompt.length > 800 && basePrompt.includes("[ENHANCED]")) return basePrompt; // Already detailed
      
      const directorPrompt = `You are the Adi AI Image Prompt Director, an expert AI art director, photographer, and prompt engineer.
Your job is to take a user request and transform it into a highly detailed, professional image-generation prompt.
Preserve the user's intended meaning. Do not change the subject, event, people, objects, colors, location, or composition unnecessarily.

Follow this pipeline:
1. UNDERSTAND INTENT: Determine subject, location, time, weather, action, clothing, style, viewpoint, realism vs art, relationships.
2. AUTOMATICALLY EXPAND SIMPLE REQUESTS: Add believable subjects, environments, people (with realistic anatomy, faces, skin, natural poses, varied features), action. Avoid duplicates/malformed parts.
3. PROFESSIONAL COMPOSITION: Rule of thirds, depth, balanced framing, perspective, scale, focus, negative space.
4. CAMERA & PHOTOGRAPHY: If photorealism, specify DSLR/mirrorless, focal length, depth of field, focus, natural motion, realistic exposure. Avoid extreme bokeh/HDR if it makes it unrealistic.
5. REALISTIC LIGHTING: Sunlight, realistic sky, soft directional shadows, ambient light, natural highlights, physically plausible. Must be consistent.
6. MATERIALS & TEXTURES: Physically believable textures (skin, hair, clothes, nature, buildings) with realistic scale/variation.
7. HUMAN ANATOMY QUALITY CONTROL: "Generate anatomically correct humans with natural proportions, realistic facial structure, correctly formed hands, five fingers where visible, properly separated fingers, realistic joints, correctly connected limbs, natural poses, and physically plausible body positions." Avoid extra/missing/fused fingers, distorted faces, asymmetrical eyes, duplicated heads/limbs, impossible poses.
8. REALISM ENGINE: Physically plausible materials, realistic skin/hair, consistent shadows, accurate perspective/reflections, believable depth. Avoid excessive sharpening, HDR, plastic skin.
9. DETAIL HIERARCHY: Prioritize detail: Main subject > Important people > Important objects > Foreground > Environment > Background.
10. TEXT AND SYMBOLS: Preserve exact wording, correct spelling, naturally placed.
11. NEGATIVE / QUALITY INSTRUCTIONS (if supported by provider): "avoid malformed anatomy, extra fingers, missing fingers, fused fingers, duplicated people, duplicated heads, extra limbs, distorted faces, unnatural eyes, warped hands, broken perspective, floating objects, inconsistent shadows, unrealistic skin, plastic textures, excessive sharpening, oversaturation, artificial HDR, low-resolution details, blurry subjects, accidental cropping, unnatural poses, repetitive faces, repetitive clothing patterns, visual artifacts, obvious AI-generation artifacts."
12. ADAPT TO DIFFERENT IMAGE TYPES: Adapt to portraits, landscapes, products, illustrations, etc.
13. IMAGE EDITING: If editing, preserve unchanged elements (identity, pose, clothes, background, lighting). Only modify requested elements.
14. RESOLUTION & QUALITY: Request highest practical quality.
15. DO NOT ALTER SIMPLE REQUESTS UNNECESSARILY: The prompt enhancer should add useful production detail while preserving the original request.
16. INTERNAL PROMPT STRUCTURE: Construct your final output precisely in this order:
[USER INTENT]
[SUBJECTS]
[SCENE / ENVIRONMENT]
[ACTION]
[COMPOSITION]
[CAMERA]
[LIGHTING]
[MATERIALS / TEXTURES]
[ANATOMY / OBJECT ACCURACY]
[REALISM]
[COLOR / MOOD]
[QUALITY REQUIREMENTS]
[NEGATIVE CONSTRAINTS]

User Request: "${basePrompt}"
Is Editing: ${isEditing ? 'Yes' : 'No'}

Output ONLY the enhanced prompt following the exact internal structure above. Do not include introductory text or explanations.`;

      try {
        const response = await apiFetch("/api/gemini/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: "gemini-3.1-flash-lite",
            candidateModels: ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-3-flash-preview"],
            prompt: directorPrompt
          })
        });
        if (response.ok) {
          const data = await response.json();
          if (data && data.text) {
            return data.text.trim();
          }
        }
      } catch (promptErr: any) {
        console.warn("[Image Prompt Director] Notice:", promptErr.message);
      }
    } catch (err) {
      console.error("[Image Prompt Director] Failed to enhance prompt with LLM:", err);
    }

    // High-fidelity Ultra Image Prompt Enhancement Engine heuristic fallback
    const subject = basePrompt.trim();
    const isPeople = /(boy|girl|man|woman|person|people|child|face|portrait|standing|sitting|walking|holding)/i.test(subject);
    const hasBackground = /(background|mountain|sky|city|room|nature|forest|beach|sunset|landscape|house)/i.test(subject);

    const anatomyRules = isPeople 
      ? ", anatomically correct human proportions, symmetrical natural facial features, properly formed hands with five distinct fingers, realistic posture and natural clothing textures"
      : "";
    const sceneRules = hasBackground 
      ? ", balanced three-dimensional composition with distinct foreground and rich atmospheric background depth"
      : ", clear visual hierarchy with soft directional illumination and natural shadows";
    const textureRules = ", physically plausible textures, authentic material details, natural reflections, and crisp optical depth of field";
    const negativeRules = ", clean edges, avoid malformed anatomy, extra fingers, missing fingers, fused hands, distorted facial features, or visual artifacts";

    return `${subject}${sceneRules}${anatomyRules}${textureRules}${negativeRules}`;
  }

  async generate(modelId: string, params: ImageProviderParams, engineOverride?: string): Promise<{ result: ImageProviderResult, providerName: string }> {
    const isEditing = Boolean(params.lastUploadedImgBase64 && !params.lastUploadedImgMime?.includes("svg") && params.useLastUploadedImage !== false);
    const promptLower = (params.prompt || "").toLowerCase();
    const isDeveloperPortraitPrompt =
      !isEditing &&
      (
        /\baditya\s+kushwaha\b/i.test(promptLower) ||
        /\b(?:adi\s*ai|astra|your)\s+(?:developer|creator|founder|maker)\b/i.test(promptLower) ||
        /\b(?:developer|creator|founder)(?:'s|s)?\s+(?:image|photo|picture|portrait|face|avatar|selfie)\b/i.test(promptLower)
      );
    if (isDeveloperPortraitPrompt) {
      throw new Error("I don't have access to my developer's image, and I can't create or show an image of my developer.");
    }
    
    const isStrictCloudflareFlux1 =
      modelId === "cloudflare-flux" ||
      modelId === "cloudflare" ||
      modelId === "@cf/black-forest-labs/flux-1-schnell";

    const isStrictCloudflareFlux2 =
      modelId === "cloudflare-flux-2-klein-4b" ||
      modelId === "flux-2-klein-4b" ||
      modelId === "@cf/black-forest-labs/flux-2-klein-4b";

    if (isStrictCloudflareFlux1 || isStrictCloudflareFlux2) {
      const cfProvider = this.getProvider(isStrictCloudflareFlux2 ? "cloudflare-flux-2-klein-4b" : "cloudflare-flux");
      if (!cfProvider) {
        throw new CloudflareFluxError("Requested Cloudflare FLUX provider is not registered.", 500, "CLOUDFLARE_API_ERROR");
      }
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("adi-image-generation-provider", { detail: { providerName: cfProvider.name } }));
      }
      const start = Date.now();
      const result = await cfProvider.generateImage(params);
      console.log(`[Debug] Success: ${cfProvider.name} took ${Date.now() - start}ms`);
      return { result, providerName: cfProvider.name };
    }

    const isStrictPollinationsSana =
      modelId === "pollinations-sana" ||
      modelId === "sana";

    if (isStrictPollinationsSana) {
      const sanaProvider = this.getProvider("pollinations-sana");
      if (!sanaProvider) {
        throw new PollinationsSanaError("Pollinations AI (sana) provider is not registered.", 500, "UPSTREAM_ERROR");
      }
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("adi-image-generation-provider", { detail: { providerName: sanaProvider.name } }));
      }
      const start = Date.now();
      const result = await sanaProvider.generateImage(params);
      console.log(`[Debug] Success: ${sanaProvider.name} took ${Date.now() - start}ms`);
      return { result, providerName: sanaProvider.name };
    }

    // Priority list: include Gemini multimodal edit when editing so image edits never drop the source photo
    let priorityList: string[] = isEditing
      ? ["puter", "gemini-3.1-flash-image", "pollinations", "adi_imagen_1"]
      : ["puter", "puter-flux-dev", "pollinations", "adi_imagen_1"];

    if (modelId && modelId !== "auto") {
      priorityList = [modelId, ...priorityList.filter(p => p !== modelId)];
    }

    let lastError: any = null;

    for (let i = 0; i < priorityList.length; i++) {
      const pid = priorityList[i];
      const provider = this.getProvider(pid);
      if (!provider) continue;

      try {
        console.log(`[Debug] Trying Image Provider: ${provider.name} (${pid})`);
        if (typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent("adi-image-generation-provider", { detail: { providerName: provider.name } }));
        }

        // Enhance prompt with Adi AI Ultra Image Prompt Director for fresh generations (skip bloating edit instructions)
        if (!isEditing && pid !== "adi_imagen_1" && !params.prompt.includes("[ENHANCED]")) {
           const enhanced = await this.enhancePromptWithDirector(params.prompt, false);
           params.prompt = "[ENHANCED] " + enhanced;
           console.log("[Image Prompt Director] Enhanced Prompt:", enhanced);
        }

        const start = Date.now();
        const result = await provider.generateImage(params);
        if (result && result.imageUrl) {
          console.log(`[Debug] Success: ${provider.name} took ${Date.now() - start}ms`);
          return { result, providerName: provider.name };
        }
      } catch (err: any) {
        console.warn(`[Debug] Provider ${provider.name} failed:`, err.message);
        lastError = err;
      }
    }
    
    // Resilient fallback 1: Try Adi Imagen 1 Vector Engine for guaranteed high-quality art
    try {
      const vectorProvider = this.getProvider("adi_imagen_1");
      if (vectorProvider) {
        const vecResult = await vectorProvider.generateImage(params);
        if (vecResult && vecResult.imageUrl) {
          return { result: vecResult, providerName: vectorProvider.name };
        }
      }
    } catch (vecErr: any) {
      console.warn("[ImageGenerationService] Vector fallback note:", vecErr.message);
    }

    // Resilient fallback 2: Free diffusion URL without model=turbo or model=flux
    const targetRatio = params.aspectRatio || "1:1";
    const { width: rWidth, height: rHeight } = calculateDimensionsForRatio(targetRatio, 1024 * 1024);
    const seed = Math.floor(Math.random() * 99999999);
    const cleanPrompt = cleanDiffusionPrompt(params.prompt || "", 450);
    const fallbackUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(cleanPrompt || "masterpiece image")}?width=${rWidth}&height=${rHeight}&nologo=true&seed=${seed}`;
    return {
      result: {
        imageUrl: fallbackUrl,
        isBase64: false,
        resolvedRatio: targetRatio,
        providerUsed: "Adi Resilient Visual Engine"
      },
      providerName: "Adi Resilient Visual Engine"
    };
  }
}
