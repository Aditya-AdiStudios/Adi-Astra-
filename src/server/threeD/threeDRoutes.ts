import { Router } from "express";
import { authAdmin } from "../core/firebaseAdmin.js";
import { checkUserRateLimit, resolveCallerIdentity } from "../security/firebaseAuth.js";
import { analyzeThreeDRequestWithGemini } from "./gemini3DOrchestrator.js";
import {
  getMimeTypeFor3DFormat,
  inferFormatFromUrlOrContentType,
  validateReferenceImageInput,
  validateThreeDBinary,
} from "./meshValidation.js";
import {
  cancelThreeDJob,
  getThreeDCapabilities,
  listThreeDJobsForUser,
  pollThreeDJobProgress,
  retryThreeDJob,
  startCloudJobMonitorIfNeeded,
  startThreeDGenerationJob,
} from "./threeDJobService.js";
import { getPreviewGlb, subscribeJobEvents } from "./threeDJobEvents.js";
import { verifyJobResumeToken } from "./threeDJobStore.js";
import {
  createShareTokenFor3DModel,
  createUser3DProject,
  deleteUser3DModel,
  deleteUser3DProject,
  duplicateUser3DModel,
  duplicateUser3DProject,
  getSignedMeshUrlForSavedModel,
  getStored3DModelBinary,
  getStored3DModelBlenderScript,
  getStored3DModelById,
  listUser3DModels,
  listUser3DProjects,
  updateStored3DModelBinary,
  updateUser3DModelMeta,
  updateUser3DProject,
  uploadReferenceImageToStorage,
  uploadSourceMeshForEnhancement,
  verify3DFileAccessToken,
  verifyShareTokenFor3DModel,
} from "./threeDStorage.js";
import { enhancePromptWithGemini, runAstraCopilotWithGemini } from "./tools/astraCopilot.js";
import { convertGlbBufferToFormat } from "./tools/astraExportStudio.js";
import { applyAiModelEdit } from "./tools/astraModelEditor.js";
import { generateTexturePreviewDataUris } from "./tools/astraTextureStudio.js";
import type { ProceduralTexturePattern, ThreeDFileFormat, ThreeDProgressivePreviewStage } from "./types.js";

async function getEffective3DUserId(req: any): Promise<string> {
  const caller = await resolveCallerIdentity(req, authAdmin);
  if (caller.isAuthenticated && caller.userId) {
    return caller.userId;
  }
  return "guest";
}

export function createThreeDRoutes(): Router {
  const router = Router();

  router.get("/api/3d/capabilities", async (_req, res) => {
    try {
      res.json(await getThreeDCapabilities());
    } catch (err: any) {
      res.status(500).json({ error: err?.message || "Failed to inspect 3D capabilities." });
    }
  });

  router.post("/api/3d/analyze", async (req, res) => {
    try {
      const userId = await getEffective3DUserId(req);
      const rl = checkUserRateLimit(`3d-analyze:${userId}`, 20, 60_000);
      if (!rl.allowed) {
        return res.status(429).json({
          error: "Too many 3D analysis requests. Please wait a moment and try again.",
          retryAfterMs: rl.retryAfterMs,
        });
      }

      const { prompt, quality = "high", mode, referenceImageData } = req.body || {};
      let refImg: { mimeType: string; base64Data: string } | null = null;
      if (referenceImageData) {
        const validated = validateReferenceImageInput({ base64OrDataUri: String(referenceImageData) });
        refImg = {
          mimeType: validated.mimeType,
          base64Data: validated.buffer.toString("base64"),
        };
      }

      const spec = await analyzeThreeDRequestWithGemini({
        prompt: typeof prompt === "string" ? prompt : "",
        quality: quality === "standard" || quality === "ultra" ? quality : "high",
        mode: typeof mode === "string" ? (mode as any) : undefined,
        referenceImage: refImg,
      });

      if (!spec) {
        return res.status(503).json({
          error: "Gemini 3D architectural analyzer is temporarily unavailable.",
        });
      }

      return res.json({ success: true, spec });
    } catch (err: any) {
      return res.status(err?.statusCode || 400).json({
        error: err?.message || "Failed to analyze 3D prompt.",
      });
    }
  });

  router.post("/api/3d/upload-reference", async (req, res) => {
    try {
      const userId = await getEffective3DUserId(req);
      const rl = checkUserRateLimit(`3d-upload:${userId}`, 20, 60_000);
      if (!rl.allowed) {
        return res.status(429).json({
          error: "Too many reference uploads. Please wait a few seconds.",
          retryAfterMs: rl.retryAfterMs,
        });
      }

      const { fileData, mimeType } = req.body || {};
      const validated = validateReferenceImageInput({
        base64OrDataUri: String(fileData || ""),
        declaredMimeType: typeof mimeType === "string" ? mimeType : undefined,
      });

      const uploaded = await uploadReferenceImageToStorage({
        userId,
        buffer: validated.buffer,
        mimeType: validated.mimeType,
        extension: validated.extension,
      });

      return res.json({
        success: true,
        mimeType: validated.mimeType,
        extension: validated.extension,
        size: validated.size,
        storagePath: uploaded.storagePath,
        previewUrl: uploaded.publicSignedUrl || validated.dataUri,
      });
    } catch (err: any) {
      return res.status(400).json({
        error: err?.message || "Invalid reference image.",
      });
    }
  });

  router.post("/api/3d/upload-mesh", async (req, res) => {
    try {
      const userId = await getEffective3DUserId(req);
      const rl = checkUserRateLimit(`3d-upload-mesh:${userId}`, 10, 60_000);
      if (!rl.allowed) {
        return res.status(429).json({
          error: "Too many mesh uploads. Please wait a few seconds.",
          retryAfterMs: rl.retryAfterMs,
        });
      }

      const { fileData, fileName, mimeType } = req.body || {};
      const raw = String(fileData || "").trim();
      if (!raw) {
        return res.status(400).json({ error: "Missing 3D mesh file payload." });
      }

      const base64Clean = raw.includes(",") ? raw.split(",")[1] || "" : raw;
      let buffer: Buffer | null = Buffer.from(base64Clean, "base64");
      let validation: ReturnType<typeof validateThreeDBinary>;
      let uploaded: Awaited<ReturnType<typeof uploadSourceMeshForEnhancement>>;
      try {
        const inferredFormat = inferFormatFromUrlOrContentType(
          typeof fileName === "string" ? fileName : "",
          typeof mimeType === "string" ? mimeType : "",
          "glb"
        );
        validation = validateThreeDBinary(buffer, inferredFormat);
        if (!validation.valid) {
          return res.status(400).json({
            error: validation.reason || "Invalid or unsupported 3D mesh file.",
          });
        }

        uploaded = await uploadSourceMeshForEnhancement({
          userId,
          buffer,
          format: validation.format,
        });
      } finally {
        buffer = null;
      }

      return res.json({
        success: true,
        format: validation.format,
        size: uploaded.size,
        vertexCount: validation.vertexCount,
        storagePath: uploaded.storagePath,
        signedUrl: uploaded.signedUrl,
      });
    } catch (err: any) {
      return res.status(400).json({
        error: err?.message || "Failed to upload source 3D mesh.",
      });
    }
  });

  router.post("/api/3d/generate", async (req, res) => {
    try {
      const userId = await getEffective3DUserId(req);
      const rl = checkUserRateLimit(`3d-gen:${userId}`, 10, 60_000);
      if (!rl.allowed) {
        return res.status(429).json({
          error: "3D generation rate limit exceeded. Please wait before submitting another job.",
          retryAfterMs: rl.retryAfterMs,
        });
      }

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
        provider = "auto",
        quality = "high",
        allowPaid3D,
      } = req.body || {};

      const billingAuthorized =
        typeof allowPaid3D === "boolean"
          ? allowPaid3D
          : req.headers["x-adi-allow-paid-3d"] === "false"
          ? false
          : true;

      const { job, jobToken, deduplicated } = await startThreeDGenerationJob({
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
        provider: typeof provider === "string" ? provider : "auto",
        quality: typeof quality === "string" ? quality : "high",
        billingAuthorized,
      });

      const httpStatus = job.status === "completed" ? 200 : 202;
      return res.status(httpStatus).json({
        success: true,
        deduplicated,
        engineId: job.engineId,
        jobId: job.jobId,
        jobToken,
        status: job.status,
        progress: job.progress,
        indeterminateProgress: Boolean(job.indeterminateProgress),
        statusMessage: job.statusMessage,
        currentTool: job.currentTool,
        currentProvider: job.currentProvider,
        stages: job.stages || [],
        executionLogs: job.executionLogs || [],
        previews: job.previews || [],
        providerUsed: job.providerUsed,
        modelId: job.modelId,
        mode: job.mode,
        quality: job.quality,
        enhancedPrompt: job.enhancedPrompt,
        geminiSpec: job.geminiSpec || null,
        pipelineTelemetry: job.pipelineTelemetry || null,
        inspectionReport: job.inspectionReport || null,
        semanticValidation: job.semanticValidation || null,
        suggestedProviders: job.suggestedProviders || undefined,
        blenderScript: job.blenderScript,
        format: job.format,
        modelUrl: job.modelUrl,
        downloadUrl: job.downloadUrl,
        thumbnailUrl: job.thumbnailUrl,
        fileSize: job.fileSize,
        modelRecord: job.modelRecord,
      });
    } catch (err: any) {
      const status = typeof err?.statusCode === "number" ? err.statusCode : 500;
      if (err?.validationFailed) {
        return res.status(status).json({
          success: false,
          status: "failed",
          validationFailed: true,
          error: err?.message || "3D semantic validation failed after repair attempts.",
          semanticValidation: err.semanticValidation || null,
          inspectionReport: err.inspectionReport || null,
          pipelineTelemetry: err.pipelineTelemetry || null,
          suggestedProviders: err.suggestedProviders || ["gemini-fal", "gemini-tripo"],
        });
      }
      return res.status(status).json({
        error: err?.message || "Failed to start 3D model generation.",
      });
    }
  });

  router.get("/api/3d/jobs", async (req, res) => {
    try {
      const userId = await getEffective3DUserId(req);
      const jobs = await listThreeDJobsForUser(userId, 30);
      return res.json({ success: true, jobs });
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || "Failed to list 3D generation jobs.",
      });
    }
  });

  router.get("/api/3d/jobs/:jobId", async (req, res) => {
    try {
      const userId = await getEffective3DUserId(req);
      const jobId = String(req.params.jobId || "").trim();
      if (!jobId) {
        return res.status(400).json({ error: "Missing jobId" });
      }
      const jobToken = String(req.headers["x-adi-job-token"] || req.query.jobToken || "").trim() || undefined;
      const result = await pollThreeDJobProgress({ jobId, userId, jobToken });
      return res.json({
        success: true,
        ...result.job,
        jobToken: result.jobToken,
      });
    } catch (err: any) {
      const status = typeof err?.statusCode === "number" ? err.statusCode : 500;
      return res.status(status).json({
        error: err?.message || "Failed to check 3D job status.",
      });
    }
  });

  router.get("/api/3d/jobs/:jobId/stream", async (req, res) => {
    const userId = await getEffective3DUserId(req);
    const jobId = String(req.params.jobId || "").trim();
    if (!jobId) {
      return res.status(400).json({ error: "Missing jobId" });
    }
    const jobToken = String(req.headers["x-adi-job-token"] || req.query.jobToken || "").trim() || undefined;

    let initial;
    try {
      initial = await pollThreeDJobProgress({ jobId, userId, jobToken });
    } catch (err: any) {
      const status = typeof err?.statusCode === "number" ? err.statusCode : 404;
      return res.status(status).json({ error: err?.message || "Job not found." });
    }

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    if (typeof (res as any).flushHeaders === "function") {
      (res as any).flushHeaders();
    }

    const sendEvent = (eventType: string, payload: unknown) => {
      if (res.writableEnded) return;
      res.write(`event: ${eventType}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    const isTerminal = (status?: string) =>
      status === "completed" || status === "failed" || status === "cancelled" || status === "timed_out";

    sendEvent("snapshot", { ...initial.job, jobToken: initial.jobToken });

    if (isTerminal(initial.job.status)) {
      sendEvent(initial.job.status === "completed" ? "done" : "error", {
        ...initial.job,
        jobToken: initial.jobToken,
      });
      res.end();
      return;
    }

    if (initial.job.providerUsed === "fal" || initial.job.providerUsed === "tripo") {
      startCloudJobMonitorIfNeeded(jobId, userId);
    }

    let closed = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(pingInterval);
      unsubscribe();
    };

    const unsubscribe = subscribeJobEvents(jobId, (evt) => {
      if (closed) return;
      if (evt.type === "log") {
        sendEvent("log", { jobId: evt.jobId, entry: evt.entry });
        return;
      }
      if (evt.type === "preview") {
        sendEvent("preview", {
          jobId: evt.jobId,
          preview: evt.preview,
          job: evt.job,
        });
        return;
      }
      sendEvent(evt.type, evt.job);
      if (evt.type === "done" || evt.type === "error" || isTerminal(evt.job.status)) {
        cleanup();
        if (!res.writableEnded) {
          res.end();
        }
      }
    });

    const pingInterval = setInterval(() => {
      if (!res.writableEnded) {
        res.write(": ping\n\n");
      }
    }, 15000);

    req.on("close", cleanup);
  });

  router.get("/api/3d/jobs/:jobId/preview/:stage", async (req, res) => {
    try {
      const jobId = String(req.params.jobId || "").trim();
      const stage = String(req.params.stage || "").trim() as ThreeDProgressivePreviewStage;
      const validStages: ThreeDProgressivePreviewStage[] = [
        "clay_base",
        "clay_assembly",
        "clay_refined",
        "pbr_materials",
        "final_export",
      ];
      if (!jobId || !validStages.includes(stage)) {
        return res.status(400).json({ error: "Invalid preview jobId or stage." });
      }

      const jobToken = String(req.headers["x-adi-job-token"] || req.query.jobToken || "").trim() || undefined;
      let authorized = false;
      if (jobToken) {
        const verified = verifyJobResumeToken(jobToken);
        if (verified && verified.jobId === jobId) {
          authorized = true;
        }
      }
      if (!authorized) {
        const userId = await getEffective3DUserId(req);
        try {
          const check = await pollThreeDJobProgress({ jobId, userId });
          if (check.job.userId === userId) {
            authorized = true;
          }
        } catch {
          authorized = false;
        }
      }

      if (!authorized) {
        return res.status(403).json({ error: "Unauthorized preview access." });
      }

      const glbBuffer = getPreviewGlb(jobId, stage);
      if (!glbBuffer) {
        return res.status(404).json({ error: "Progressive 3D preview stage not available or expired." });
      }

      res.setHeader("Content-Type", "model/gltf-binary");
      res.setHeader("Cache-Control", "private, max-age=600");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Disposition", `inline; filename="astra-${jobId.slice(0, 8)}-${stage}.glb"`);
      return res.send(glbBuffer);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to serve progressive 3D preview." });
    }
  });

  router.post("/api/3d/jobs/:jobId/cancel", async (req, res) => {
    try {
      const userId = await getEffective3DUserId(req);
      const jobId = String(req.params.jobId || "").trim();
      if (!jobId) {
        return res.status(400).json({ error: "Missing jobId" });
      }
      const jobToken = String(req.headers["x-adi-job-token"] || req.body?.jobToken || req.query.jobToken || "").trim() || undefined;
      const result = await cancelThreeDJob({ jobId, userId, jobToken });
      return res.json({
        success: true,
        ...result.job,
        jobToken: result.jobToken,
      });
    } catch (err: any) {
      const status = typeof err?.statusCode === "number" ? err.statusCode : 500;
      return res.status(status).json({ error: err?.message || "Failed to cancel 3D generation job." });
    }
  });

  router.post("/api/3d/jobs/:jobId/retry", async (req, res) => {
    try {
      const userId = await getEffective3DUserId(req);
      const jobId = String(req.params.jobId || "").trim();
      if (!jobId) {
        return res.status(400).json({ error: "Missing jobId" });
      }
      const jobToken = String(req.headers["x-adi-job-token"] || req.body?.jobToken || req.query.jobToken || "").trim() || undefined;
      const allowPaid3D = req.body?.allowPaid3D;
      const billingAuthorized =
        typeof allowPaid3D === "boolean"
          ? allowPaid3D
          : req.headers["x-adi-allow-paid-3d"] === "false"
          ? false
          : true;
      const result = await retryThreeDJob({ jobId, userId, jobToken, billingAuthorized });
      return res.status(202).json({
        success: true,
        ...result.job,
        jobToken: result.jobToken,
      });
    } catch (err: any) {
      const status = typeof err?.statusCode === "number" ? err.statusCode : 500;
      return res.status(status).json({ error: err?.message || "Failed to retry 3D generation job." });
    }
  });

  router.get("/api/3d/models", async (req, res) => {
    try {
      const userId = await getEffective3DUserId(req);
      const models = await listUser3DModels(userId);
      return res.json({ success: true, models });
    } catch (err: any) {
      return res.status(500).json({
        error: err?.message || "Failed to list saved 3D models.",
      });
    }
  });

  router.get("/api/3d/models/:id/file", async (req, res) => {
    try {
      const modelId = String(req.params.id || "").trim();
      if (!modelId) {
        return res.status(400).json({ error: "Missing model id." });
      }

      let targetUserId = "";
      const accessToken = String(req.query.access || "").trim();
      if (accessToken) {
        const verified = verify3DFileAccessToken(accessToken);
        if (!verified || verified.modelId !== modelId) {
          return res.status(403).json({ error: "Invalid or expired 3D model file access token." });
        }
        targetUserId = verified.userId;
      } else {
        targetUserId = await getEffective3DUserId(req);
      }

      const requestedFormat = String(req.query.format || "").toLowerCase().trim();
      if (requestedFormat === "bpy" || requestedFormat === "py") {
        const bpy = await getStored3DModelBlenderScript({ modelId, userId: targetUserId });
        if (!bpy) {
          return res.status(404).json({ error: "No Blender assembly script is stored for this 3D model." });
        }
        res.setHeader("Content-Type", "text/x-python; charset=utf-8");
        res.setHeader("Cache-Control", "private, max-age=3600");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader(
          "Content-Disposition",
          `${req.query.download === "1" || req.query.download === "true" ? "attachment" : "inline"}; filename="${bpy.fileName}"`
        );
        return res.send(bpy.script);
      }

      const file = await getStored3DModelBinary({ modelId, userId: targetUserId });
      if (!file) {
        return res.status(404).json({ error: "3D model file not found." });
      }

      let outBuffer = file.buffer;
      let outFormat: ThreeDFileFormat = file.format;
      let outFileName = file.fileName;

      if (
        (requestedFormat === "gltf" || requestedFormat === "obj" || requestedFormat === "stl" || requestedFormat === "glb") &&
        requestedFormat !== file.format
      ) {
        if (file.format !== "glb") {
          return res.status(400).json({
            error: `Format conversion to .${requestedFormat} is only available from binary .glb models (this model is .${file.format}).`,
          });
        }
        const converted = convertGlbBufferToFormat(file.buffer, requestedFormat as ThreeDFileFormat);
        outBuffer = converted.buffer;
        outFormat = converted.format;
        outFileName = `adi-3d-${modelId.slice(0, 8)}.${outFormat}`;
      }

      if (outBuffer.length > 3.8 * 1024 * 1024 && (!requestedFormat || requestedFormat === file.format)) {
        const signed = await getSignedMeshUrlForSavedModel({ modelId, userId: targetUserId });
        if (signed?.signedUrl) {
          return res.redirect(302, signed.signedUrl);
        }
      }

      res.setHeader("Content-Type", getMimeTypeFor3DFormat(outFormat));
      res.setHeader("Cache-Control", "private, max-age=3600");
      res.setHeader("X-Content-Type-Options", "nosniff");
      if (req.query.download === "1" || req.query.download === "true") {
        res.setHeader("Content-Disposition", `attachment; filename="${outFileName}"`);
      } else {
        res.setHeader("Content-Disposition", `inline; filename="${outFileName}"`);
      }
      return res.send(outBuffer);
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to retrieve 3D model file." });
    }
  });

  router.delete("/api/3d/models/:id", async (req, res) => {
    try {
      const userId = await getEffective3DUserId(req);
      const modelId = String(req.params.id || "").trim();
      if (!modelId) {
        return res.status(400).json({ error: "Missing model id." });
      }
      const deleted = await deleteUser3DModel({ modelId, userId });
      if (!deleted) {
        return res.status(404).json({ error: "3D model not found." });
      }
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to delete 3D model." });
    }
  });

  // Rename / update model metadata
  router.patch("/api/3d/models/:id", async (req, res) => {
    try {
      const userId = await getEffective3DUserId(req);
      const modelId = String(req.params.id || "").trim();
      if (!modelId) return res.status(400).json({ error: "Missing model id." });
      const { title, prompt } = req.body || {};
      const updated = await updateUser3DModelMeta({
        modelId,
        userId,
        title: typeof title === "string" ? title : undefined,
        prompt: typeof prompt === "string" ? prompt : undefined,
      });
      if (!updated) return res.status(404).json({ error: "3D model not found." });
      return res.json({ success: true, model: updated });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to update 3D model." });
    }
  });

  // Persist scene edits (transforms / materials / hierarchy deletions) back to GLB storage
  router.put("/api/3d/models/:id/binary", async (req, res) => {
    try {
      const userId = await getEffective3DUserId(req);
      const modelId = String(req.params.id || "").trim();
      if (!modelId) return res.status(400).json({ error: "Missing model id." });
      const { fileData, glbBase64, format = "glb", vertexCount, faceCount, title } = req.body || {};
      const raw = String(fileData || glbBase64 || "").trim();
      if (!raw) return res.status(400).json({ error: "Missing binary mesh data." });
      const base64Clean = raw.includes(",") ? raw.split(",")[1] || "" : raw;
      let meshBuffer: Buffer | null = Buffer.from(base64Clean, "base64");
      let updated: Awaited<ReturnType<typeof updateStored3DModelBinary>>;
      try {
        const fmt: ThreeDFileFormat = format === "gltf" ? "gltf" : "glb";
        const validation = validateThreeDBinary(meshBuffer, fmt);
        if (!validation.valid) {
          return res.status(400).json({ error: validation.reason || "Saved 3D mesh failed integrity validation." });
        }
        updated = await updateStored3DModelBinary({
          modelId,
          userId,
          meshBuffer,
          format: validation.format,
          vertexCount: typeof vertexCount === "number" ? vertexCount : validation.vertexCount,
          faceCount: typeof faceCount === "number" ? faceCount : undefined,
          title: typeof title === "string" ? title : undefined,
        });
      } finally {
        meshBuffer = null;
      }
      if (!updated) return res.status(404).json({ error: "3D model not found." });
      return res.json({ success: true, model: updated });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to save edited 3D model." });
    }
  });

  // Duplicate model
  router.post("/api/3d/models/:id/duplicate", async (req, res) => {
    try {
      const userId = await getEffective3DUserId(req);
      const modelId = String(req.params.id || "").trim();
      if (!modelId) return res.status(400).json({ error: "Missing model id." });
      const copy = await duplicateUser3DModel({ modelId, userId });
      if (!copy) return res.status(404).json({ error: "3D model not found." });
      return res.json({ success: true, model: copy });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to duplicate 3D model." });
    }
  });

  // Create signed read-only share link for a model
  router.post("/api/3d/models/:id/share", async (req, res) => {
    try {
      const userId = await getEffective3DUserId(req);
      const modelId = String(req.params.id || "").trim();
      if (!modelId) return res.status(400).json({ error: "Missing model id." });
      const existing = await getStored3DModelById({ modelId, userId });
      if (!existing) return res.status(404).json({ error: "3D model not found." });
      const shareToken = createShareTokenFor3DModel(modelId, userId);
      const sharePath = `/?astraShare=${encodeURIComponent(shareToken)}`;
      return res.json({
        success: true,
        token: shareToken,
        shareToken,
        shareUrl: sharePath,
        sharePath,
        apiUrl: `/api/3d/share/${encodeURIComponent(shareToken)}`,
      });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to create share link." });
    }
  });

  // Resolve shared read-only model
  router.get("/api/3d/share/:token", async (req, res) => {
    try {
      const token = String(req.params.token || "").trim();
      const verified = verifyShareTokenFor3DModel(token);
      if (!verified) {
        return res.status(403).json({ error: "Share link is invalid or has expired." });
      }
      const model = await getStored3DModelById({ modelId: verified.modelId, userId: verified.userId });
      if (!model) return res.status(404).json({ error: "Shared 3D model is no longer available." });
      return res.json({ success: true, model });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to resolve shared 3D model." });
    }
  });

  // 3D Projects CRUD
  router.get("/api/3d/projects", async (req, res) => {
    try {
      const userId = await getEffective3DUserId(req);
      const projects = await listUser3DProjects(userId);
      return res.json({ success: true, projects });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to load 3D projects." });
    }
  });

  router.post("/api/3d/projects", async (req, res) => {
    try {
      const userId = await getEffective3DUserId(req);
      const { name, description, folder, activeModelId, modelIds, thumbnailUrl, sceneSettings } = req.body || {};
      const project = await createUser3DProject({
        userId,
        name: typeof name === "string" ? name : "Untitled 3D Project",
        description: typeof description === "string" ? description : undefined,
        folder: typeof folder === "string" ? folder : undefined,
        activeModelId: activeModelId || null,
        modelIds: Array.isArray(modelIds) ? modelIds : [],
        thumbnailUrl: typeof thumbnailUrl === "string" ? thumbnailUrl : undefined,
        sceneSettings: sceneSettings && typeof sceneSettings === "object" ? sceneSettings : undefined,
      });
      return res.status(201).json({ success: true, project });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to create 3D project." });
    }
  });

  router.patch("/api/3d/projects/:id", async (req, res) => {
    try {
      const userId = await getEffective3DUserId(req);
      const projectId = String(req.params.id || "").trim();
      if (!projectId) return res.status(400).json({ error: "Missing project id." });
      const project = await updateUser3DProject({
        projectId,
        userId,
        patch: req.body || {},
      });
      if (!project) return res.status(404).json({ error: "Project not found." });
      return res.json({ success: true, project });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to update 3D project." });
    }
  });

  router.post("/api/3d/projects/:id/duplicate", async (req, res) => {
    try {
      const userId = await getEffective3DUserId(req);
      const projectId = String(req.params.id || "").trim();
      if (!projectId) return res.status(400).json({ error: "Missing project id." });
      const project = await duplicateUser3DProject({ projectId, userId });
      if (!project) return res.status(404).json({ error: "Project not found." });
      return res.json({ success: true, project });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to duplicate 3D project." });
    }
  });

  router.delete("/api/3d/projects/:id", async (req, res) => {
    try {
      const userId = await getEffective3DUserId(req);
      const projectId = String(req.params.id || "").trim();
      if (!projectId) return res.status(400).json({ error: "Missing project id." });
      const deleted = await deleteUser3DProject({ projectId, userId });
      if (!deleted) return res.status(404).json({ error: "Project not found." });
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to delete 3D project." });
    }
  });

  // Gemini Prompt Enhancement
  router.post("/api/3d/enhance-prompt", async (req, res) => {
    try {
      const userId = await getEffective3DUserId(req);
      const rl = checkUserRateLimit(`3d-enhance-prompt:${userId}`, 30, 60_000);
      if (!rl.allowed) return res.status(429).json({ error: "Rate limit exceeded." });
      const { prompt, mode } = req.body || {};
      const out = await enhancePromptWithGemini(typeof prompt === "string" ? prompt : "", typeof mode === "string" ? mode : undefined);
      return res.json({ success: true, ...out });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to enhance 3D prompt." });
    }
  });

  // Astra AI Copilot
  router.post("/api/3d/copilot", async (req, res) => {
    try {
      const userId = await getEffective3DUserId(req);
      const rl = checkUserRateLimit(`3d-copilot:${userId}`, 30, 60_000);
      if (!rl.allowed) return res.status(429).json({ error: "Too many Copilot requests." });
      const caps = await getThreeDCapabilities();
      const response = await runAstraCopilotWithGemini(req.body || {}, caps);
      return res.json({ success: true, ...response });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Astra AI Copilot failed to respond." });
    }
  });

  // Natural Language AI Model Editing
  router.post("/api/3d/edit", async (req, res) => {
    try {
      const userId = await getEffective3DUserId(req);
      const rl = checkUserRateLimit(`3d-ai-edit:${userId}`, 12, 60_000);
      if (!rl.allowed) return res.status(429).json({ error: "AI edit rate limit exceeded." });
      const result = await applyAiModelEdit({
        ...(req.body || {}),
        userId,
      });
      return res.json({ success: true, ...result });
    } catch (err: any) {
      return res.status(err?.statusCode || 500).json({ error: err?.message || "AI model edit failed." });
    }
  });

  // Material & Texture Studio Generator (real PNG PBR texture maps)
  router.post("/api/3d/textures/generate", async (req, res) => {
    try {
      const {
        colorHex = "#94a3b8",
        roughness = 0.45,
        metalness = 0.25,
        opacity = 1,
        pattern = "painted_metal",
        resolution = 256,
      } = req.body || {};

      const validPatterns: ProceduralTexturePattern[] = [
        "brushed_metal",
        "anodized",
        "wood_grain",
        "carbon_weave",
        "rubber_tread",
        "car_paint_clearcoat",
        "knurled",
        "stone_masonry",
        "leather",
        "fabric",
        "painted_metal",
        "glass_optic",
        "matte_ceramic",
        "rustic_iron",
      ];
      const safePattern: ProceduralTexturePattern = validPatterns.includes(pattern) ? pattern : "painted_metal";
      const safeRes: 128 | 256 = resolution === 128 ? 128 : 256;

      const out = generateTexturePreviewDataUris(
        {
          id: "studio-preview",
          name: "StudioMaterial",
          colorHex: /^#[0-9a-f]{6}$/i.test(String(colorHex)) ? String(colorHex) : "#94a3b8",
          roughness: Math.max(0.04, Math.min(1, Number(roughness) || 0.45)),
          metalness: Math.max(0, Math.min(1, Number(metalness) || 0.25)),
          opacity: Math.max(0.05, Math.min(1, Number(opacity) || 1)),
          pattern: safePattern,
        },
        safeRes
      );
      return res.json({ success: true, ...out });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed to generate procedural PBR textures." });
    }
  });

  return router;
}
