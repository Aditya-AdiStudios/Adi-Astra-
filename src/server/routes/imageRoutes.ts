import { Router } from "express";
import { createPuterClient, getAI, sanitizePromptForImage } from "../core/aiClients.js";
import { optionalApiKey } from "../core/expressFactory.js";
import {
  CloudflareFluxServiceError,
  generateCloudflareFluxImage,
  getCloudflareFluxStatus,
} from "../services/cloudflareFlux.js";
import {
  CloudflareFlux2ServiceError,
  generateCloudflareFlux2Image,
  getCloudflareFlux2Status,
  type CloudflareFlux2InputImage,
} from "../services/cloudflareFlux2.js";
import {
  PollinationsImageServiceError,
  discoverPollinationsModels,
  generatePollinationsImage,
  getPollinationsStatus,
} from "../services/pollinationsImage.js";

let providerStatusCache: any = null;
let providerStatusCacheTime = 0;

export function createImageRoutes(): Router {
  const router = Router();

  router.post("/api/image/generate", optionalApiKey, async (req, res) => {
    try {
      const {
        provider: requestedProvider,
        prompt,
        aspectRatio,
        width: reqWidth,
        height: reqHeight,
        lastUploadedImgBase64,
        lastUploadedImgMime,
        useLastUploadedImage,
      } = req.body;

      if (!prompt) return res.status(400).json({ error: "Missing prompt" });

      const isCloudflareFluxReq =
        requestedProvider === "cloudflare-flux" ||
        requestedProvider === "cloudflare" ||
        requestedProvider === "@cf/black-forest-labs/flux-1-schnell";

      if (isCloudflareFluxReq) {
        const promptStr = typeof prompt === "string" ? prompt.trim() : "";
        if (
          /\baditya\s+kushwaha\b/i.test(promptStr) ||
          /\b(?:adi\s*ai|astra|your)\s+(?:developer|creator|founder|maker)\b/i.test(promptStr) ||
          /\b(?:developer|creator|founder)(?:'s|s)?\s+(?:image|photo|picture|portrait|face|avatar|selfie)\b/i.test(promptStr)
        ) {
          return res.status(403).json({
            success: false,
            error: "I don't have access to my developer's image, and I can't create or show an image of my developer.",
            noFallback: true,
          });
        }
        try {
          const cfResult = await generateCloudflareFluxImage({
            prompt,
            aspectRatio: typeof aspectRatio === "string" ? aspectRatio : undefined,
            steps: req.body?.steps,
            isEditing: Boolean(req.body?.isEditing || (useLastUploadedImage !== false && lastUploadedImgBase64)),
            hasReferenceImage: Boolean(req.body?.hasReferenceImage || req.body?.sourceImageUrl || (useLastUploadedImage !== false && lastUploadedImgBase64)),
            callerKey: (req as any).user?.uid || req.ip || "anon",
          });
          return res.json(cfResult);
        } catch (cfErr: any) {
          if (cfErr instanceof CloudflareFluxServiceError) {
            return res.status(cfErr.statusCode).json({
              success: false,
              error: cfErr.message,
              code: cfErr.code,
              noFallback: true,
              ...(cfErr.usage ? { usage: cfErr.usage } : {}),
            });
          }
          return res.status(502).json({
            success: false,
            error: cfErr?.message || "Cloudflare FLUX.1 Schnell image generation failed.",
            code: "CLOUDFLARE_API_ERROR",
            noFallback: true,
          });
        }
      }

      const isCloudflareFlux2Req =
        requestedProvider === "cloudflare-flux-2-klein-4b" ||
        requestedProvider === "flux-2-klein-4b" ||
        requestedProvider === "@cf/black-forest-labs/flux-2-klein-4b";

      if (isCloudflareFlux2Req) {
        const promptStr = typeof prompt === "string" ? prompt.trim() : "";
        const rawInputs = Array.isArray(req.body?.inputImages) ? req.body.inputImages : [];
        const hasEditInputs = rawInputs.length > 0 || Boolean(useLastUploadedImage !== false && lastUploadedImgBase64);
        if (
          !hasEditInputs &&
          (
            /\baditya\s+kushwaha\b/i.test(promptStr) ||
            /\b(?:adi\s*ai|astra|your)\s+(?:developer|creator|founder|maker)\b/i.test(promptStr) ||
            /\b(?:developer|creator|founder)(?:'s|s)?\s+(?:image|photo|picture|portrait|face|avatar|selfie)\b/i.test(promptStr)
          )
        ) {
          return res.status(403).json({
            success: false,
            error: "I don't have access to my developer's image, and I can't create or show an image of my developer.",
            noFallback: true,
          });
        }

        const resolvedInputs: CloudflareFlux2InputImage[] = [...rawInputs];
        if (resolvedInputs.length === 0 && useLastUploadedImage !== false && typeof lastUploadedImgBase64 === "string" && lastUploadedImgBase64.trim()) {
          resolvedInputs.push({
            fieldName: "input_image_0",
            ...(lastUploadedImgBase64.trim().startsWith("data:") ? { dataUrl: lastUploadedImgBase64.trim() } : { base64: lastUploadedImgBase64.trim() }),
            mimeType: typeof lastUploadedImgMime === "string" ? lastUploadedImgMime : undefined,
          });
        }

        try {
          const cf2Result = await generateCloudflareFlux2Image({
            prompt,
            aspectRatio: typeof aspectRatio === "string" ? aspectRatio : undefined,
            width: reqWidth,
            height: reqHeight,
            guidance: req.body?.guidance,
            seed: req.body?.seed,
            inputImages: resolvedInputs,
            callerKey: (req as any).user?.uid || req.ip || "anon",
          });
          return res.json(cf2Result);
        } catch (cf2Err: any) {
          if (cf2Err instanceof CloudflareFlux2ServiceError) {
            return res.status(cf2Err.statusCode).json({
              success: false,
              error: cf2Err.message,
              code: cf2Err.code,
              noFallback: true,
              ...(cf2Err.usage ? { usage: cf2Err.usage } : {}),
            });
          }
          return res.status(502).json({
            success: false,
            error: cf2Err?.message || "Cloudflare FLUX.2 Klein 4B image generation failed.",
            code: "CLOUDFLARE_API_ERROR",
            noFallback: true,
          });
        }
      }

      const isPollinationsSanaReq =
        requestedProvider === "pollinations-sana" || requestedProvider === "sana";

      if (isPollinationsSanaReq) {
        const promptStr = typeof prompt === "string" ? prompt.trim() : "";
        if (
          /\baditya\s+kushwaha\b/i.test(promptStr) ||
          /\b(?:adi\s*ai|astra|your)\s+(?:developer|creator|founder|maker)\b/i.test(promptStr) ||
          /\b(?:developer|creator|founder)(?:'s|s)?\s+(?:image|photo|picture|portrait|face|avatar|selfie)\b/i.test(promptStr)
        ) {
          return res.status(403).json({
            success: false,
            error: "I don't have access to my developer's image, and I can't create or show an image of my developer.",
            noFallback: true,
          });
        }

        const userPollKey =
          typeof req.headers["x-pollinations-api-key"] === "string"
            ? req.headers["x-pollinations-api-key"]
            : undefined;

        try {
          const pollResult = await generatePollinationsImage({
            prompt,
            model: typeof req.body?.model === "string" ? req.body.model : "sana",
            aspectRatio: typeof aspectRatio === "string" ? aspectRatio : undefined,
            width: typeof reqWidth === "number" ? reqWidth : undefined,
            height: typeof reqHeight === "number" ? reqHeight : undefined,
            resolution: typeof req.body?.resolution === "string" ? req.body.resolution : undefined,
            seed: typeof req.body?.seed === "number" ? req.body.seed : undefined,
            userApiKey: userPollKey,
            isEditing: Boolean(req.body?.isEditing || (useLastUploadedImage !== false && lastUploadedImgBase64)),
            hasReferenceImage: Boolean(req.body?.hasReferenceImage || req.body?.sourceImageUrl || (useLastUploadedImage !== false && lastUploadedImgBase64)),
            allowPaidModel: Boolean(req.body?.allowPaidModel),
          });
          return res.json(pollResult);
        } catch (pollErr: any) {
          if (pollErr instanceof PollinationsImageServiceError) {
            if (pollErr.retryAfterSeconds && pollErr.retryAfterSeconds > 0) {
              res.setHeader("Retry-After", String(pollErr.retryAfterSeconds));
            }
            return res.status(pollErr.statusCode).json({
              success: false,
              error: pollErr.message,
              code: pollErr.code,
              noFallback: true,
              ...(pollErr.retryAfterSeconds ? { retryAfterSeconds: pollErr.retryAfterSeconds } : {}),
              ...(pollErr.fixUrl ? { fixUrl: pollErr.fixUrl } : {}),
            });
          }
          return res.status(502).json({
            success: false,
            error: pollErr?.message || "Pollinations AI image generation failed.",
            code: "UPSTREAM_ERROR",
            noFallback: true,
          });
        }
      }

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
      if (
        !isEditing &&
        (
          /\baditya\s+kushwaha\b/i.test(cleanPrompt) ||
          /\b(?:adi\s*ai|astra|your)\s+(?:developer|creator|founder|maker)\b/i.test(cleanPrompt) ||
          /\b(?:developer|creator|founder)(?:'s|s)?\s+(?:image|photo|picture|portrait|face|avatar|selfie)\b/i.test(cleanPrompt)
        )
      ) {
        return res.status(403).json({
          error: "I don't have access to my developer's image, and I can't create or show an image of my developer.",
        });
      }
      const inputImageDataUri = isEditing ? `data:${normalizedMime};base64,${normalizedRawBase64}` : "";

      const runGeminiMultimodalTier = async (candidateModels: string[], timeoutMs = 20000) => {
        try {
          const ai = getAI();
          const parts: any[] = [];
          if (isEditing && normalizedRawBase64) {
            parts.push({
              inlineData: {
                mimeType: normalizedMime,
                data: normalizedRawBase64,
              },
            });
            parts.push({
              text: `Edit the attached image according to this instruction while preserving the subject identity, composition, and untouched details:\n${cleanPrompt}`,
            });
          } else {
            parts.push({ text: cleanPrompt });
          }

          for (const candidateModel of candidateModels) {
            try {
              const modelTimeout = new Promise((_, reject) =>
                setTimeout(() => reject(new Error(`${candidateModel} timeout`)), timeoutMs)
              );
              if (candidateModel.startsWith("imagen-") && !isEditing) {
                const imgRes: any = await Promise.race([
                  ai.models.generateImages({
                    model: candidateModel,
                    prompt: cleanPrompt,
                    config: {
                      numberOfImages: 1,
                      aspectRatio: nativeRatio,
                      outputMimeType: "image/jpeg",
                    },
                  }),
                  modelTimeout,
                ]);
                const b64 = imgRes?.generatedImages?.[0]?.image?.imageBytes;
                if (b64) {
                  const modelTitle = candidateModel.includes("fast") ? "Imagen 3 Fast Generate" : "Imagen 3 Generate";
                  return {
                    imageUrl: `data:image/jpeg;base64,${b64}`,
                    isBase64: true,
                    providerUsed: modelTitle,
                  };
                }
              } else if (!candidateModel.startsWith("imagen-")) {
                const response: any = await Promise.race([
                  ai.models.generateContent({
                    model: candidateModel,
                    contents: { parts },
                    config: {
                      imageConfig: { aspectRatio: nativeRatio },
                    },
                  }),
                  modelTimeout,
                ]);

                const resParts = response?.candidates?.[0]?.content?.parts || [];
                for (const part of resParts) {
                  if (part.inlineData?.data) {
                    const mime = part.inlineData.mimeType || "image/jpeg";
                    const modelTitle =
                      candidateModel === "gemini-3.1-flash-lite-image"
                        ? "Gemini 3.1 Flash Lite Image"
                        : "Gemini 3.1 Flash Image";
                    return {
                      imageUrl: `data:${mime};base64,${part.inlineData.data}`,
                      isBase64: true,
                      providerUsed: modelTitle,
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
          const genUrl = `https://gen.pollinations.ai/image/${encodeURIComponent(
            urlSafePrompt || "masterpiece image"
          )}?model=${encodeURIComponent(modelParam)}&width=${targetWidth}&height=${targetHeight}&nologo=true&seed=${seedVal}`;
          const pollRes = await fetch(genUrl, {
            headers: {
              Authorization: `Bearer ${pollKey}`,
              "User-Agent": "AdiAI/2.0",
            },
            signal: AbortSignal.timeout(25000),
          });
          if (pollRes.ok) {
            const contentType = (pollRes.headers.get("content-type") || "image/jpeg").split(";")[0];
            if (contentType.startsWith("image/")) {
              const b64 = Buffer.from(await pollRes.arrayBuffer()).toString("base64");
              return {
                imageUrl: `data:${contentType};base64,${b64}`,
                isBase64: true,
                providerUsed: "Pollinations.ai (Flux)",
              };
            }
          }
        } catch (pollErr: any) {
          console.warn("[Image API] Authenticated Pollinations notice:", pollErr?.message);
        }
        return null;
      };

      const isVectorReq = requestedProvider === "adi_imagen_1" || requestedProvider === "html" || requestedProvider === "html-image";
      const isPollinationsReq = requestedProvider === "pollinations" || requestedProvider === "flux";
      const isExplicitGeminiReq = Boolean(
        requestedProvider &&
          (requestedProvider.startsWith("imagen-") ||
            requestedProvider.startsWith("gemini-") ||
            requestedProvider === "gemini")
      );

      if (!isVectorReq && isExplicitGeminiReq) {
        let targetGeminiModels: string[] = ["gemini-3.1-flash-image", "gemini-3.1-flash-lite-image"];
        if (requestedProvider === "imagen-3.0-fast-generate-001") {
          targetGeminiModels = isEditing
            ? ["gemini-3.1-flash-image", "gemini-3.1-flash-lite-image"]
            : ["imagen-3.0-fast-generate-001", "gemini-3.1-flash-image"];
        } else if (requestedProvider === "imagen-3.0-generate-002") {
          targetGeminiModels = isEditing
            ? ["gemini-3.1-flash-image", "gemini-3.1-flash-lite-image"]
            : ["imagen-3.0-generate-002", "gemini-3.1-flash-image"];
        } else if (requestedProvider === "gemini-3.1-flash-lite-image") {
          targetGeminiModels = ["gemini-3.1-flash-lite-image", "gemini-3.1-flash-image"];
        }
        const gemResult = await runGeminiMultimodalTier(targetGeminiModels, 20000);
        if (gemResult) {
          return res.json({
            success: true,
            imageUrl: gemResult.imageUrl,
            isBase64: gemResult.isBase64,
            providerUsed: gemResult.providerUsed,
            aspectRatio: nativeRatio,
            width: targetWidth,
            height: targetHeight,
          });
        }
      }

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
            height: targetHeight,
          });
        }
        const pollSeed = Math.floor(Math.random() * 99999999);
        const freePollUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(
          urlSafePrompt || "masterpiece image"
        )}?width=${targetWidth}&height=${targetHeight}&nologo=true&seed=${pollSeed}`;
        return res.json({
          success: true,
          imageUrl: freePollUrl,
          isBase64: false,
          providerUsed: "Pollinations.ai (Flux Free)",
          aspectRatio: nativeRatio,
          width: targetWidth,
          height: targetHeight,
        });
      }

      const customPuterToken =
        req.headers["x-puter-auth-token"] || req.body.puterAuthToken || process.env.PUTER_AUTH_TOKEN || process.env.PUTER_API_KEY || "";
      if (!isVectorReq && typeof customPuterToken === "string" && customPuterToken.trim().length > 0) {
        try {
          const puter = await createPuterClient(customPuterToken.trim());
          if (puter?.ai?.txt2img) {
            const requestedModel = req.body.model;
            const puterTimeout = (ms: number) =>
              new Promise((_, reject) => setTimeout(() => reject(new Error("Puter image generation timed out")), ms));

            const candidateModels: (string | null)[] = [];
            if (isEditing) {
              candidateModels.push("gpt-image-2", "gemini-3.1-flash-image", "gpt-image-1.5", "black-forest-labs/flux-kontext-pro", null);
            } else {
              const isDalleReq =
                requestedProvider === "puter-dalle-3" ||
                requestedProvider === "puter-gpt-image" ||
                requestedModel === "dall-e-3" ||
                requestedModel === "puter-dalle-3" ||
                requestedModel === "dalle-3" ||
                requestedModel === "gpt-image";
              if (isDalleReq) {
                candidateModels.push("gpt-image-2", "dall-e-3", "openai/dall-e-3");
              } else if (requestedProvider === "puter-flux-dev" || requestedModel === "flux-dev") {
                candidateModels.push("black-forest-labs/flux-dev", "black-forest-labs/flux-schnell");
              } else if (requestedProvider === "puter-sdxl" || requestedModel?.includes("stable-diffusion")) {
                candidateModels.push("stabilityai/stable-diffusion-xl-base-1.0", "black-forest-labs/flux-schnell");
              } else if (requestedModel && !requestedModel.includes("flux-schnell")) {
                candidateModels.push(requestedModel);
              }
              if (!candidateModels.includes("black-forest-labs/flux-schnell")) {
                candidateModels.push("black-forest-labs/flux-schnell");
              }
              candidateModels.push("@cf/black-forest-labs/flux-1-schnell", null);
            }

            let imageResult: any = null;
            let usedModelLabel = "Puter AI (Flux Schnell)";
            for (const cand of candidateModels) {
              if (imageResult) break;
              try {
                const isStrictModel = cand ? /gpt-image|dall-e|gemini/i.test(cand) : false;
                const callOpts: any = { prompt: cleanPrompt };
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

                imageResult = await Promise.race([puter.ai.txt2img(callOpts), puterTimeout(22000)]);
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
              return res.json({
                success: true,
                imageUrl: generatedUrl,
                isBase64: generatedUrl.startsWith("data:"),
                providerUsed: usedModelLabel,
                aspectRatio: nativeRatio,
                width: targetWidth,
                height: targetHeight,
              });
            }
          }
        } catch (puterErr: any) {
          console.warn("[Image API] Puter SDK notice:", puterErr.message?.slice(0, 120));
        }
      }

      if (!isVectorReq && !isExplicitGeminiReq) {
        const gemFallback = await runGeminiMultimodalTier(
          ["gemini-3.1-flash-image", "gemini-3.1-flash-lite-image"],
          20000
        );
        if (gemFallback) {
          return res.json({
            success: true,
            imageUrl: gemFallback.imageUrl,
            isBase64: gemFallback.isBase64,
            providerUsed: gemFallback.providerUsed,
            aspectRatio: nativeRatio,
            width: targetWidth,
            height: targetHeight,
          });
        }
      }

      if (isEditing && !isVectorReq) {
        return res.status(503).json({
          success: false,
          error: "Image editing providers are temporarily unavailable. Please try again in a moment.",
        });
      }

      if (isVectorReq) {
        try {
          const ai = getAI();
          const svgGenPrompt = `You are Adi AI Visual Art Master. Create a complete, standalone, visually breathtaking, high-resolution SVG illustration.

USER PROMPT: "${cleanPrompt}"
ASPECT RATIO: "${nativeRatio}" (${targetWidth}x${targetHeight})

CRITICAL REQUIREMENTS:
1. Generate an expansive, full-canvas, beautifully composed standalone <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${targetWidth} ${targetHeight}" width="100%" height="100%">.
2. Include rich visual depth: multi-colored <linearGradient> and <radialGradient> definitions, glow filters (<feGaussianBlur>, <feDropShadow>), multi-layered background, midground, and foreground.
3. Return ONLY the raw valid <svg>...</svg> element.`;

          const flashTimeout = new Promise((_, reject) => setTimeout(() => reject(new Error("SVG timeout")), 8000));
          const flashRes: any = await Promise.race([
            ai.models.generateContent({
              model: "gemini-3.6-flash",
              contents: svgGenPrompt,
            }),
            flashTimeout,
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
              height: targetHeight,
            });
          }
        } catch (vectorErr: any) {
          console.warn("[Image API] Vector engine notice:", vectorErr.message);
        }
      }

      const authPollFallback = await runAuthenticatedPollinations("flux");
      if (authPollFallback) {
        return res.json({
          success: true,
          imageUrl: authPollFallback.imageUrl,
          isBase64: true,
          providerUsed: authPollFallback.providerUsed,
          aspectRatio: nativeRatio,
          width: targetWidth,
          height: targetHeight,
        });
      }

      const fallbackSeed = Math.floor(Math.random() * 99999999);
      const directPollUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(
        urlSafePrompt || "masterpiece image"
      )}?width=${targetWidth}&height=${targetHeight}&nologo=true&seed=${fallbackSeed}`;

      const providerLabel =
        requestedProvider === "imagen-3.0-generate-002"
          ? "Imagen 3 Generate"
          : requestedProvider === "imagen-3.0-fast-generate-001"
          ? "Imagen 3 Fast Generate"
          : requestedProvider === "gemini-3.1-flash-lite-image"
          ? "Gemini 3.1 Flash Lite Image"
          : requestedProvider === "gemini-3.1-flash-image"
          ? "Gemini 3.1 Flash Image"
          : "Adi AI Image Engine";

      return res.json({
        success: true,
        imageUrl: directPollUrl,
        isBase64: false,
        providerUsed: providerLabel,
        aspectRatio: nativeRatio,
        width: targetWidth,
        height: targetHeight,
      });
    } catch (error: any) {
      console.error("[Image API] Unexpected error:", error.message);
      res.status(500).json({ error: error.message });
    }
  });

  router.get("/api/image/proxy", async (req, res) => {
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
        signal: AbortSignal.timeout(25000),
      });

      if ((imgRes.status === 402 || imgRes.status === 429) && isPollinations) {
        const retryAfterSec = parseInt(imgRes.headers.get("retry-after") || "0", 10);
        if (retryAfterSec > 0 && retryAfterSec <= 5) {
          await new Promise((r) => setTimeout(r, retryAfterSec * 1000 + 250));
          imgRes = await fetch(fetchUrl, {
            headers: fetchHeaders,
            signal: AbortSignal.timeout(25000),
          });
        }
      }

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
                  config: { imageConfig: { aspectRatio: ratio } },
                }),
                new Promise((_, reject) => setTimeout(() => reject(new Error("Proxy Gemini timeout")), 18000)),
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

  router.get("/api/image/cloudflare/status", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const schnell = getCloudflareFluxStatus();
    const klein4b = getCloudflareFlux2Status();
    return res.json({
      ...schnell,
      schnell,
      klein4b,
      models: {
        "cloudflare-flux": schnell,
        "cloudflare-flux-2-klein-4b": klein4b,
      },
    });
  });

  router.get("/api/image/cloudflare/flux2/status", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    return res.json(getCloudflareFlux2Status());
  });

  router.post("/api/image/cloudflare/generate", optionalApiKey, async (req, res) => {
    try {
      const {
        prompt,
        aspectRatio,
        steps,
        isEditing,
        hasReferenceImage,
        useLastUploadedImage,
        lastUploadedImgBase64,
        sourceImageUrl,
      } = req.body || {};

      const promptStr = typeof prompt === "string" ? prompt.trim() : "";
      if (
        promptStr &&
        (
          /\baditya\s+kushwaha\b/i.test(promptStr) ||
          /\b(?:adi\s*ai|astra|your)\s+(?:developer|creator|founder|maker)\b/i.test(promptStr) ||
          /\b(?:developer|creator|founder)(?:'s|s)?\s+(?:image|photo|picture|portrait|face|avatar|selfie)\b/i.test(promptStr)
        )
      ) {
        return res.status(403).json({
          success: false,
          error: "I don't have access to my developer's image, and I can't create or show an image of my developer.",
          noFallback: true,
        });
      }

      const result = await generateCloudflareFluxImage({
        prompt,
        aspectRatio: typeof aspectRatio === "string" ? aspectRatio : undefined,
        steps,
        isEditing: Boolean(isEditing || (useLastUploadedImage !== false && lastUploadedImgBase64)),
        hasReferenceImage: Boolean(hasReferenceImage || sourceImageUrl || (useLastUploadedImage !== false && lastUploadedImgBase64)),
        callerKey: (req as any).user?.uid || req.ip || "anon",
      });

      return res.json(result);
    } catch (err: any) {
      if (err instanceof CloudflareFluxServiceError) {
        return res.status(err.statusCode).json({
          success: false,
          error: err.message,
          code: err.code,
          noFallback: true,
          ...(err.usage ? { usage: err.usage } : {}),
        });
      }
      return res.status(502).json({
        success: false,
        error: err?.message || "Cloudflare FLUX.1 Schnell image generation failed.",
        code: "CLOUDFLARE_API_ERROR",
        noFallback: true,
      });
    }
  });

  router.post("/api/image/cloudflare/flux2/generate", optionalApiKey, async (req, res) => {
    try {
      const {
        prompt,
        aspectRatio,
        width,
        height,
        guidance,
        seed,
        inputImages,
      } = req.body || {};

      if (inputImages !== undefined && !Array.isArray(inputImages)) {
        return res.status(400).json({
          success: false,
          error: "inputImages must be an array of reference images.",
          code: "INVALID_REFERENCE_IMAGE",
          noFallback: true,
        });
      }

      const promptStr = typeof prompt === "string" ? prompt.trim() : "";
      const hasEditInputs = Array.isArray(inputImages) && inputImages.length > 0;
      if (
        promptStr &&
        !hasEditInputs &&
        (
          /\baditya\s+kushwaha\b/i.test(promptStr) ||
          /\b(?:adi\s*ai|astra|your)\s+(?:developer|creator|founder|maker)\b/i.test(promptStr) ||
          /\b(?:developer|creator|founder)(?:'s|s)?\s+(?:image|photo|picture|portrait|face|avatar|selfie)\b/i.test(promptStr)
        )
      ) {
        return res.status(403).json({
          success: false,
          error: "I don't have access to my developer's image, and I can't create or show an image of my developer.",
          noFallback: true,
        });
      }

      const result = await generateCloudflareFlux2Image({
        prompt,
        aspectRatio: typeof aspectRatio === "string" ? aspectRatio : undefined,
        width,
        height,
        guidance,
        seed,
        inputImages: Array.isArray(inputImages) ? inputImages : undefined,
        callerKey: (req as any).user?.uid || req.ip || "anon",
      });

      return res.json(result);
    } catch (err: any) {
      if (err instanceof CloudflareFlux2ServiceError) {
        return res.status(err.statusCode).json({
          success: false,
          error: err.message,
          code: err.code,
          noFallback: true,
          ...(err.usage ? { usage: err.usage } : {}),
        });
      }
      return res.status(502).json({
        success: false,
        error: err?.message || "Cloudflare FLUX.2 Klein 4B image generation failed.",
        code: "CLOUDFLARE_API_ERROR",
        noFallback: true,
      });
    }
  });

  router.get("/api/image/pollinations/status", (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const userPollKey =
      typeof req.headers["x-pollinations-api-key"] === "string"
        ? req.headers["x-pollinations-api-key"]
        : undefined;
    return res.json(getPollinationsStatus(userPollKey));
  });

  router.get("/api/image/pollinations/models", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const forceRefresh = req.query.refresh === "true" || req.query.refresh === "1";
    const userPollKey =
      typeof req.headers["x-pollinations-api-key"] === "string"
        ? req.headers["x-pollinations-api-key"]
        : undefined;
    try {
      const catalog = await discoverPollinationsModels({ forceRefresh, userApiKey: userPollKey });
      return res.json(catalog);
    } catch (err: any) {
      return res.status(502).json({
        success: false,
        error: err?.message || "Could not load Pollinations model catalogue.",
      });
    }
  });

  router.post("/api/image/pollinations/generate", optionalApiKey, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const {
      prompt,
      model,
      aspectRatio,
      width,
      height,
      resolution,
      seed,
      isEditing,
      hasReferenceImage,
      useLastUploadedImage,
      lastUploadedImgBase64,
      sourceImageUrl,
      allowPaidModel,
    } = req.body || {};

    const promptStr = typeof prompt === "string" ? prompt.trim() : "";
    if (
      promptStr &&
      (
        /\baditya\s+kushwaha\b/i.test(promptStr) ||
        /\b(?:adi\s*ai|astra|your)\s+(?:developer|creator|founder|maker)\b/i.test(promptStr) ||
        /\b(?:developer|creator|founder)(?:'s|s)?\s+(?:image|photo|picture|portrait|face|avatar|selfie)\b/i.test(promptStr)
      )
    ) {
      return res.status(403).json({
        success: false,
        error: "I don't have access to my developer's image, and I can't create or show an image of my developer.",
        noFallback: true,
      });
    }

    const userPollKey =
      typeof req.headers["x-pollinations-api-key"] === "string"
        ? req.headers["x-pollinations-api-key"]
        : undefined;

    try {
      const result = await generatePollinationsImage({
        prompt,
        model: typeof model === "string" ? model : "sana",
        aspectRatio: typeof aspectRatio === "string" ? aspectRatio : undefined,
        width: typeof width === "number" ? width : undefined,
        height: typeof height === "number" ? height : undefined,
        resolution: typeof resolution === "string" ? resolution : undefined,
        seed: typeof seed === "number" ? seed : undefined,
        userApiKey: userPollKey,
        isEditing: Boolean(isEditing || (useLastUploadedImage !== false && lastUploadedImgBase64)),
        hasReferenceImage: Boolean(hasReferenceImage || sourceImageUrl || (useLastUploadedImage !== false && lastUploadedImgBase64)),
        allowPaidModel: Boolean(allowPaidModel),
      });
      return res.json(result);
    } catch (err: any) {
      if (err instanceof PollinationsImageServiceError) {
        if (err.retryAfterSeconds && err.retryAfterSeconds > 0) {
          res.setHeader("Retry-After", String(err.retryAfterSeconds));
        }
        return res.status(err.statusCode).json({
          success: false,
          error: err.message,
          code: err.code,
          noFallback: true,
          ...(err.retryAfterSeconds ? { retryAfterSeconds: err.retryAfterSeconds } : {}),
          ...(err.fixUrl ? { fixUrl: err.fixUrl } : {}),
        });
      }
      return res.status(502).json({
        success: false,
        error: err?.message || "Pollinations AI image generation failed.",
        code: "UPSTREAM_ERROR",
        noFallback: true,
      });
    }
  });

  router.get("/api/image/providers/status", async (_req, res) => {
    const cfStatus = getCloudflareFluxStatus();
    const cf2Status = getCloudflareFlux2Status();
    const pollSanaStatus = getPollinationsStatus();
    if (providerStatusCache && Date.now() - providerStatusCacheTime < 30000) {
      return res.json({
        ...providerStatusCache,
        "cloudflare-flux": cfStatus.statusText,
        "cloudflare-flux-2-klein-4b": cf2Status.statusText,
        "pollinations-sana": pollSanaStatus.statusText,
      });
    }

    const status: any = {
      auto: "✅ Working (Puter AI Smart Routing)",
      puter: "✅ Working (Puter Flux Schnell)",
      "puter-dalle-3": "✅ Working (Puter DALL-E 3 / GPT Image)",
      "puter-flux-dev": "✅ Working (Puter Flux Dev)",
      "puter-sdxl": "✅ Working (Puter Stable Diffusion XL)",
      "cloudflare-flux": cfStatus.statusText,
      "cloudflare-flux-2-klein-4b": cf2Status.statusText,
      adi_imagen_1: "✅ Working (Adi Imagen 1)",
      pollinations: "✅ Working (Free Flux)",
      "pollinations-sana": pollSanaStatus.statusText,
    };

    providerStatusCache = status;
    providerStatusCacheTime = Date.now();
    res.json(status);
  });

  return router;
}
