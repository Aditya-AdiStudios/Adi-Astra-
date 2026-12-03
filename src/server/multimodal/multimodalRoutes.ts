import express from "express";
import { requireAuthenticatedCaller, resolveCallerIdentity } from "../security/firebaseAuth.ts";
import {
  analyzeAudioWithGemini,
  analyzeImageWithGemini,
  analyzeVideoWithGemini,
  extractVideoFramesFfmpeg,
  getMultimodalCapabilities,
  listPersistentMedia,
  resolvePersistentMediaFile,
  savePersistentMedia,
  verifyMediaAccessToken,
} from "./multimodalEngine.ts";

export function createMultimodalRoutes(deps: { authAdmin: any }): express.Router {
  const router = express.Router();

  router.get(["/api/multimodal/capabilities", "/api/creative/capabilities"], (_req, res) => {
    return res.json(getMultimodalCapabilities());
  });

  router.post("/api/multimodal/image/understand", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    try {
      const body = req.body || {};
      const data = body.image || body.dataUrl || body.base64;
      if (!data) return res.status(400).json({ error: "Missing image dataUrl or base64" });
      const out = await analyzeImageWithGemini({
        imageBase64OrDataUrl: String(data),
        mimeType: body.mimeType ? String(body.mimeType) : undefined,
        prompt: body.prompt ? String(body.prompt) : undefined,
        task: body.task || "understand",
      });
      return res.json({ ok: true, ...out });
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: err?.message || "Image understanding failed" });
    }
  });

  router.post("/api/multimodal/vision/analyze", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    try {
      const body = req.body || {};
      const data = body.image || body.dataUrl || body.base64;
      if (!data) return res.status(400).json({ error: "Missing image dataUrl or base64" });
      const out = await analyzeImageWithGemini({
        imageBase64OrDataUrl: String(data),
        mimeType: body.mimeType ? String(body.mimeType) : undefined,
        prompt: body.prompt ? String(body.prompt) : undefined,
        task: body.task || "screenshot",
      });
      return res.json({ ok: true, ...out });
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: err?.message || "Vision analysis failed" });
    }
  });

  router.post("/api/multimodal/video/frames", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    try {
      const body = req.body || {};
      const data = body.video || body.dataUrl || body.base64;
      if (!data) return res.status(400).json({ error: "Missing video dataUrl or base64" });
      const out = await extractVideoFramesFfmpeg(String(data), {
        maxFrames: Number(body.maxFrames || 6),
        intervalSec: body.intervalSec ? Number(body.intervalSec) : undefined,
      });
      return res.json({ ok: true, ...out });
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: err?.message || "Frame extraction failed" });
    }
  });

  router.post("/api/multimodal/video/analyze", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    try {
      const body = req.body || {};
      const data = body.video || body.dataUrl || body.base64;
      if (!data) return res.status(400).json({ error: "Missing video dataUrl or base64" });
      const out = await analyzeVideoWithGemini({
        videoBase64OrDataUrl: String(data),
        mimeType: body.mimeType ? String(body.mimeType) : undefined,
        prompt: body.prompt ? String(body.prompt) : undefined,
        maxFrames: body.maxFrames ? Number(body.maxFrames) : 6,
      });
      return res.json({ ok: true, ...out });
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: err?.message || "Video analysis failed" });
    }
  });

  router.post("/api/multimodal/audio/analyze", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    try {
      const body = req.body || {};
      const data = body.audio || body.dataUrl || body.base64;
      if (!data) return res.status(400).json({ error: "Missing audio dataUrl or base64" });
      const out = await analyzeAudioWithGemini({
        audioBase64OrDataUrl: String(data),
        mimeType: body.mimeType ? String(body.mimeType) : undefined,
        task: body.task || "understand",
        language: body.language ? String(body.language) : undefined,
        prompt: body.prompt ? String(body.prompt) : undefined,
      });
      return res.json({ ok: true, ...out });
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: err?.message || "Audio analysis failed" });
    }
  });

  // Persistent Media Vault endpoints
  router.get("/api/media", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    return res.json({ items: listPersistentMedia(caller.userId) });
  });

  router.post("/api/media/save", async (req, res) => {
    const caller = await requireAuthenticatedCaller(req, res, deps.authAdmin);
    if (!caller) return;
    try {
      const body = req.body || {};
      const meta = savePersistentMedia(caller.userId, {
        dataUrl: body.dataUrl,
        base64: body.base64,
        mimeType: body.mimeType,
        kind: body.kind,
        fileName: body.fileName,
        prompt: body.prompt,
        model: body.model,
      });
      return res.status(201).json({ ok: true, media: meta });
    } catch (err: any) {
      return res.status(400).json({ ok: false, error: err?.message || "Failed to save media" });
    }
  });

  router.get("/api/media/:userId/:mediaId", async (req, res) => {
    const { userId, mediaId } = req.params;
    const sig = String(req.query.sig || "");
    const sigValid = verifyMediaAccessToken(userId, mediaId, sig);
    if (!sigValid) {
      const caller = await resolveCallerIdentity(req, deps.authAdmin);
      if (!caller || caller.userId !== userId) {
        return res.status(403).json({ error: "Forbidden: invalid or missing media access signature" });
      }
    }
    const found = resolvePersistentMediaFile(userId, mediaId);
    if (!found) {
      return res.status(404).json({ error: "Media asset not found" });
    }
    if (found.meta?.mimeType) {
      res.setHeader("Content-Type", found.meta.mimeType);
    }
    res.setHeader("Cache-Control", "private, max-age=31536000, immutable");
    return res.sendFile(found.filePath);
  });

  return router;
}
