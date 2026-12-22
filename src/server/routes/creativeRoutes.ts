import crypto from "crypto";
import { Router } from "express";
import { getAI, sanitizePromptForImage } from "../core/aiClients.js";
import { authAdmin } from "../core/firebaseAdmin.js";
import { resolveCallerIdentity } from "../security/firebaseAuth.js";

let threeDRouterPromise: Promise<Router> | null = null;
function getLazyThreeDRouter(): Promise<Router> {
  if (!threeDRouterPromise) {
    threeDRouterPromise = import("../threeD/threeDRoutes.js")
      .then((m) => m.createThreeDRoutes())
      .catch((err) => {
        threeDRouterPromise = null;
        throw err;
      });
  }
  return threeDRouterPromise;
}

export function createCreativeRoutes(): Router {
  const router = Router();
  router.use((req, res, next) => {
    const p = req.path || "";
    if (!p.startsWith("/api/3d/")) return next();
    if (p === "/api/3d/free/generate" || p.startsWith("/api/3d/tripo/")) return next();
    getLazyThreeDRouter()
      .then((subRouter) => subRouter(req, res, next))
      .catch(next);
  });

  router.post("/api/media/upload", async (req, res) => {
    try {
      const { fileData, fileName, mimeType } = req.body;
      if (!fileData) {
        return res.status(400).json({ error: "Missing fileData in request" });
      }
      const caller = await resolveCallerIdentity(req, authAdmin);
      const effectiveUid = caller.isAuthenticated && caller.userId ? caller.userId : "guest";
      const mediaId = crypto.randomUUID();
      const ext = fileName && fileName.includes(".") ? fileName.split(".").pop()?.toLowerCase() : "bin";
      const blockedExtensions = ["exe", "dll", "bat", "cmd", "sh", "vbs", "msi", "scr", "jar"];
      if (ext && blockedExtensions.includes(ext)) {
        return res.status(400).json({ error: `File type .${ext} is blocked for security reasons.` });
      }
      const savedFileName = `${mediaId}.${ext}`;
      const storagePath = `users/${effectiveUid}/media/${savedFileName}`;
      const downloadURL =
        typeof fileData === "string" && fileData.startsWith("data:")
          ? fileData
          : `data:${mimeType || "application/octet-stream"};base64,${fileData}`;

      res.json({
        success: true,
        downloadURL,
        storagePath,
        mediaId,
        size: typeof fileData === "string" ? fileData.length : 0,
      });
    } catch (err: any) {
      console.error("[Server] /api/media/upload error:", err);
      res.status(500).json({ error: err.message || "Failed to process media upload" });
    }
  });

  router.get("/api/creative/providers/status", async (_req, res) => {
    try {
      const hasCloudflare = Boolean(process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_API_TOKEN);
      const hasFlux3Video = Boolean(process.env.FLUX3_API_KEY && process.env.FLUX3_API_BASE_URL);
      const hasFlux3Audio = Boolean(
        process.env.FLUX3_API_KEY && (process.env.FLUX3_AUDIO_API_URL || process.env.FLUX3_API_BASE_URL)
      );
      const hasPollinationsVideo = Boolean(process.env.POLLINATIONS_API_KEY?.trim());
      const hasPuterServerToken = Boolean((process.env.PUTER_AUTH_TOKEN || process.env.PUTER_API_KEY || "").trim());

      res.json({
        gemini: {
          available: true,
          status: "online",
          model: "gemini-3.1-flash-image",
          message: "Gemini Image provider active",
        },
        flux2: {
          available: true,
          status: "online",
          model: process.env.FLUX2_IMAGE_MODEL || "@cf/black-forest-labs/flux-2-klein-4b",
          message: hasCloudflare ? "FLUX.2 (Cloudflare Workers AI) ready" : "FLUX.2 (Native Engine) ready",
        },
        flux3Video: {
          available: hasFlux3Video,
          status: hasFlux3Video ? "online" : "not_configured",
          model: process.env.FLUX3_VIDEO_MODEL || "flux-3-video",
          message: hasFlux3Video ? "FLUX 3 Video ready" : "FLUX 3 Video endpoint not configured",
        },
        pollinationsVideo: {
          available: hasPollinationsVideo,
          status: hasPollinationsVideo ? "online" : "key_required",
          model: "wan / veo / lyria-3",
          message: hasPollinationsVideo
            ? "Pollinations Video & Music server key ready"
            : "Add a Pollinations API key in Settings → Video API",
        },
        puterVideo: {
          available: hasPuterServerToken,
          status: hasPuterServerToken ? "online" : "account_required",
          model: "txt2vid / lyria-3",
          message: hasPuterServerToken ? "Puter server token ready" : "Sign in with Puter account in Settings → Video API",
        },
        flux3Audio: {
          available: hasFlux3Audio,
          status: hasFlux3Audio ? "online" : "not_configured",
          model: process.env.FLUX3_AUDIO_MODEL || "flux-3-audio",
          message: hasFlux3Audio ? "FLUX 3 Audio ready" : "FLUX 3 Audio endpoint not configured",
        },
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post("/api/creative/flux2/generate", async (req, res) => {
    try {
      const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
      const apiToken = process.env.CLOUDFLARE_API_TOKEN;
      const model = process.env.FLUX2_IMAGE_MODEL || "@cf/black-forest-labs/flux-2-klein-4b";

      const { prompt, aspectRatio, width, height, isEditing, sourceImageBase64, seed, steps } = req.body;
      if (!prompt) {
        return res.status(400).json({ error: "Missing required prompt parameter." });
      }

      if (!accountId || !apiToken) {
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
                    { text: `Edit this image cleanly according to: ${cleanPrompt}` },
                  ],
                },
                config: { imageConfig: { aspectRatio: aspectRatio || "1:1" } },
              }),
              new Promise((_, reject) => setTimeout(() => reject(new Error("Edit timeout")), 20000)),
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
                height: height || 1024,
              });
            }
          } catch {}
        }

        const fluxUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(
          cleanPrompt || "masterpiece image"
        )}?width=${width || 1024}&height=${height || 1024}&nologo=true&seed=${seedVal}`;

        return res.json({
          success: true,
          imageUrl: fluxUrl,
          isBase64: false,
          modelUsed: "FLUX.2 (Native Engine)",
          aspectRatio: aspectRatio || "1:1",
          width: width || 1024,
          height: height || 1024,
        });
      }

      const endpoint = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`;
      const payload: any = {
        prompt,
        width: width || 1024,
        height: height || 1024,
        steps: steps || 20,
      };
      if (seed) payload.seed = seed;

      if (isEditing && sourceImageBase64) {
        const cleanBase64 = sourceImageBase64.replace(/^data:image\/[a-z]+;base64,/, "");
        let decodedImg: Buffer | null = Buffer.from(cleanBase64, "base64");
        payload.image = Array.from(decodedImg);
        decodedImg = null;
      }

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 60000);

      const cfResponse = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!cfResponse.ok) {
        if (cfResponse.status === 429) {
          return res.status(429).json({ error: "FLUX.2 has reached its current usage limit. Trying alternative provider." });
        }
        return res.status(cfResponse.status).json({
          error: `FLUX.2 couldn't generate the image right now (HTTP ${cfResponse.status}).`,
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
            height: payload.height,
          });
        }
      }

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
        height: payload.height,
      });
    } catch (err: any) {
      if (err.name === "AbortError") {
        return res.status(504).json({ error: "FLUX.2 request timed out. Please try again." });
      }
      return res.status(500).json({ error: "FLUX.2 encountered an error while generating media." });
    }
  });

  router.post("/api/creative/flux3/video", async (req, res) => {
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
          error: "Video generation is currently unavailable. FLUX 3 provider is not configured.",
        });
      }

      const endpoint = `${apiBaseUrl.replace(/\/+$/, "")}/video`;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 120000);

      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          prompt,
          model,
          sourceImageUrl,
          durationSeconds: durationSeconds || 5,
          aspectRatio: aspectRatio || "16:9",
          withAudio: Boolean(withAudio),
        }),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const errBody = await response.text().catch(() => "");
        const detail = errBody ? errBody.slice(0, 300) : `HTTP ${response.status}`;
        return res.status(response.status).json({
          error: `Video generation failed (${model}, HTTP ${response.status}): ${detail}`,
        });
      }

      const data = await response.json();
      return res.json({
        success: true,
        videoUrl: data.videoUrl || data.url || data.output_url,
        isBase64: false,
        modelUsed: model,
        durationSeconds: durationSeconds || 5,
        aspectRatio: aspectRatio || "16:9",
      });
    } catch (err: any) {
      const code = err?.code || err?.status || (err?.name === "AbortError" ? "timeout" : undefined);
      const detail = err?.message || String(err || "Video generation is currently unavailable.");
      return res.status(500).json({
        error: `Video generation failed (FLUX 3${code ? `, ${code}` : ""}): ${detail}`,
      });
    }
  });

  router.post("/api/creative/flux3/audio", async (req, res) => {
    try {
      const apiKey = process.env.FLUX3_API_KEY;
      const audioApiUrl =
        process.env.FLUX3_AUDIO_API_URL ||
        (process.env.FLUX3_API_BASE_URL ? `${process.env.FLUX3_API_BASE_URL.replace(/\/+$/, "")}/audio` : "");
      const model = process.env.FLUX3_AUDIO_MODEL || "flux-3-audio";

      const { prompt, durationSeconds, genre, instrumentalOnly } = req.body;
      if (!prompt) {
        return res.status(400).json({ error: "Missing required prompt parameter." });
      }

      if (!apiKey || !audioApiUrl) {
        return res.status(503).json({
          error: "Audio generation is currently unavailable. FLUX 3 Audio provider is not configured.",
        });
      }

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 90000);

      const response = await fetch(audioApiUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          prompt,
          model,
          durationSeconds: durationSeconds || 30,
          genre,
          instrumentalOnly,
        }),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const errBody = await response.text().catch(() => "");
        const detail = errBody ? errBody.slice(0, 300) : `HTTP ${response.status}`;
        return res.status(response.status).json({
          error: `Audio generation failed (${model}, HTTP ${response.status}): ${detail}`,
        });
      }

      const data = await response.json();
      return res.json({
        success: true,
        audioUrl: data.audioUrl || data.url || data.output_url,
        isBase64: false,
        modelUsed: model,
        durationSeconds: durationSeconds || 30,
      });
    } catch (err: any) {
      const code = err?.code || err?.status || (err?.name === "AbortError" ? "timeout" : undefined);
      const detail = err?.message || String(err || "Audio generation is currently unavailable.");
      return res.status(500).json({
        error: `Audio generation failed (FLUX 3${code ? `, ${code}` : ""}): ${detail}`,
      });
    }
  });

  router.post("/api/3d/free/generate", async (_req, res) => {
    res.status(503).json({
      error:
        "Placeholder primitive 3D fallback has been disabled. Use /api/3d/generate with FAL_KEY (fal.ai) or TRIPO_API_KEY (Tripo V3.1) to generate genuine AI 3D models.",
    });
  });

  router.post("/api/puter/3d", async (_req, res) => {
    res.status(503).json({
      error:
        "Puter 3D placeholder endpoint is deprecated. Switch to Auto or Gemini + fal.ai in 3D Studio.",
    });
  });

  router.post("/api/gemini/3d", async (req, res) => {
    try {
      const {
        mode,
        prompt,
        referenceImageData,
        multiViewImages,
        sourceModelId,
        sourceMeshUrl,
        sourceMeshData,
        sourceMeshFormat,
        enhanceOptions,
        quality = "high",
      } = req.body || {};
      const caller = await resolveCallerIdentity(req, authAdmin);
      const userId = caller.isAuthenticated && caller.userId ? caller.userId : "guest";
      const { startThreeDGenerationJob } = await import("../threeD/threeDJobService.js");
      const result = await startThreeDGenerationJob({
        userId,
        mode: typeof mode === "string" ? mode : undefined,
        prompt: typeof prompt === "string" ? prompt : "",
        referenceImageData: typeof referenceImageData === "string" ? referenceImageData : undefined,
        multiViewImages: multiViewImages && typeof multiViewImages === "object" ? multiViewImages : undefined,
        sourceModelId: typeof sourceModelId === "string" ? sourceModelId : undefined,
        sourceMeshUrl: typeof sourceMeshUrl === "string" ? sourceMeshUrl : undefined,
        sourceMeshData: typeof sourceMeshData === "string" ? sourceMeshData : undefined,
        sourceMeshFormat: typeof sourceMeshFormat === "string" ? (sourceMeshFormat as any) : undefined,
        enhanceOptions: enhanceOptions && typeof enhanceOptions === "object" ? enhanceOptions : undefined,
        provider: typeof req.body?.provider === "string" ? req.body.provider : "auto",
        quality: typeof quality === "string" ? quality : "high",
      });
      res.status(result.job.status === "completed" ? 200 : 202).json({
        success: true,
        engineId: result.job.engineId,
        mode: result.job.mode,
        jobId: result.job.jobId,
        jobToken: result.jobToken,
        status: result.job.status,
        geminiSpec: result.job.geminiSpec || null,
        pipelineTelemetry: result.job.pipelineTelemetry || null,
        inspectionReport: result.job.inspectionReport || null,
        blenderScript: result.job.blenderScript,
        modelUrl: result.job.modelUrl,
        downloadUrl: result.job.downloadUrl,
        modelRecord: result.job.modelRecord,
        enhancedPrompt: result.job.enhancedPrompt,
      });
    } catch (err: any) {
      res.status(err?.statusCode || 503).json({
        error: err?.message || "Adi Astra 3D Ultra generation unavailable.",
      });
    }
  });

  router.post("/api/3d/tripo/generate", async (req, res) => {
    try {
      const { prompt, quality } = req.body;
      const { getTripoApiKey, submitTripoTask } = await import("../threeD/tripo3DClient.js");
      if (!getTripoApiKey()) return res.status(401).json({ error: "Missing TRIPO_API_KEY" });
      const submitted = await submitTripoTask({
        mode: "text-to-3d",
        prompt: `${String(prompt || "").trim()}, detailed geometry, realistic proportions, PBR materials, UVs`,
        quality: quality || "high",
      });
      res.json({ code: 0, data: { task_id: submitted.taskId } });
    } catch (e: any) {
      res.status(e?.statusCode || 500).json({ error: e.message });
    }
  });

  router.get("/api/3d/tripo/task/:taskId", async (req, res) => {
    try {
      const { taskId } = req.params;
      const { getTripoApiKey, pollTripoTask } = await import("../threeD/tripo3DClient.js");
      if (!getTripoApiKey()) return res.status(401).json({ error: "Missing TRIPO_API_KEY" });
      const polled = await pollTripoTask(taskId);
      res.json({
        code: 0,
        data: {
          status: polled.status,
          progress: polled.progress,
          error: polled.error,
          output: {
            pbr_model: polled.primaryModelUrl,
            rendered_image: polled.renderedImageUrl,
          },
        },
      });
    } catch (e: any) {
      res.status(e?.statusCode || 500).json({ error: e.message });
    }
  });

  router.post("/api/generate-video", async (req, res) => {
    try {
      const { prompt, aspectRatio, duration, model, referenceImage, pollinationsApiKey } = req.body;
      if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
        return res.status(400).json({ error: "Missing prompt" });
      }

      const rawKey =
        req.headers["x-pollinations-api-key"] || pollinationsApiKey || process.env.POLLINATIONS_API_KEY || "";
      const apiKey = typeof rawKey === "string" ? rawKey.trim() : "";

      if (!apiKey) {
        return res.status(401).json({
          error:
            "Pollinations video requires a Pollinations API key. Add one in Settings → Video Generation (enter.pollinations.ai/keys) or sign in with your Puter account.",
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
        model && typeof model === "string" && model.trim() ? [model.trim()] : ["wan", "veo", "seedance-pro"];

      let lastStatus = 502;
      let lastError = "Pollinations video generation failed";

      for (const cand of candidateModels) {
        try {
          const encodedPrompt = encodeURIComponent(cleanPrompt);
          const modelDuration = cand === "veo" ? (safeDuration <= 6 ? 6 : 8) : safeDuration;
          let pollinationsUrl = `https://gen.pollinations.ai/video/${encodedPrompt}?model=${encodeURIComponent(
            cand
          )}&aspectRatio=${encodeURIComponent(safeRatio)}&duration=${modelDuration}&nologo=true&seed=${seed}`;
          if (refUrl) {
            pollinationsUrl += `&image=${encodeURIComponent(refUrl)}`;
          }

          const response = await fetch(pollinationsUrl, {
            method: "GET",
            headers: {
              Authorization: `Bearer ${apiKey}`,
            },
            signal: AbortSignal.timeout(120000),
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
        }
      }

      return res.status(lastStatus).json({ error: lastError });
    } catch (error: any) {
      console.error("Video Proxy Error", error);
      res.status(500).json({ error: error.message || "Video proxy error" });
    }
  });

  router.post("/api/generate-music", async (req, res) => {
    try {
      const { prompt, length = "short_clip", model, pollinationsApiKey } = req.body;
      if (!prompt || typeof prompt !== "string" || !prompt.trim()) {
        return res.status(400).json({ success: false, error: "Missing prompt" });
      }

      const rawKey =
        req.headers["x-pollinations-api-key"] || pollinationsApiKey || process.env.POLLINATIONS_API_KEY || "";
      const apiKey = typeof rawKey === "string" ? rawKey.trim() : "";

      if (!apiKey) {
        return res.status(401).json({
          success: false,
          error: "Pollinations music requires a Pollinations API key. Add one in Settings → Video API (enter.pollinations.ai/keys).",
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

          const response = await fetch(pollinationsUrl, {
            method: "GET",
            headers: {
              Authorization: `Bearer ${apiKey}`,
            },
            signal: AbortSignal.timeout(90000),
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
            provider: `Pollinations AI (${cand})`,
          });
        } catch (candErr: any) {
          lastStatus = candErr?.name === "TimeoutError" || candErr?.name === "AbortError" ? 504 : 502;
          lastError = candErr?.message || "Pollinations music request failed";
        }
      }

      return res.status(lastStatus).json({ success: false, error: lastError });
    } catch (error: any) {
      console.error("Pollinations Music Proxy Error", error);
      return res.status(500).json({ success: false, error: error.message || "Pollinations music proxy error" });
    }
  });

  return router;
}
