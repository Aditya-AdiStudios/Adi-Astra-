import type { AuteToolDefinition } from "../../../types/aute.js";
import {
  analyzeAudioWithGemini,
  analyzeImageWithGemini,
  analyzeVideoWithGemini,
  getMultimodalCapabilities,
} from "../../multimodal/multimodalEngine.js";
import { getUserFileRecord, sanitizeUserNamespace } from "../../files/fileIntelligenceEngine.js";

export function createMultimodalTools(): AuteToolDefinition[] {
  return [
    {
      id: "vision_analyze_image",
      name: "vision_analyze_image",
      displayName: "Vision Image & Document Analyzer",
      description: "Analyze an image or screenshot (from dataUrl/base64 or user vault fileId) using Vision understanding, OCR extraction, or VQA.",
      category: "media",
      inputSchema: {
        type: "object",
        properties: {
          imageDataUrl: { type: "string", description: "Base64 or data: URL of the image" },
          fileId: { type: "string", description: "Optional image fileId from user file vault" },
          task: { type: "string", enum: ["understand", "screenshot", "ocr", "vqa", "objects"] },
          prompt: { type: "string" },
        },
      },
      requiredPermissions: ["workspace:read"],
      authRequirement: "firebase_user",
      timeoutMs: 45000,
      retryPolicy: { maxRetries: 1, initialDelayMs: 500, backoffMultiplier: 2 },
      errorHandling: { strategy: "fail_loudly" },
      isReadOnly: true,
      sourceType: "builtin",
      keywords: ["vision", "image", "screenshot", "ocr", "diagram", "photo"],
      handler: async (args, ctx) => {
        const caps = getMultimodalCapabilities();
        if (!caps.vision.visualQuestionAnswering) {
          return { success: false, error: "Gemini Vision API key is not configured on the server." };
        }
        let img = String(args.imageDataUrl || "").trim();
        let mime: string | undefined;
        if (!img && args.fileId && ctx.userId) {
          const rec = getUserFileRecord(ctx.userId, String(args.fileId));
          if (!rec) {
            return { success: false, error: `File ${args.fileId} not found in user vault.` };
          }
          if (!rec.mimeType.startsWith("image/")) {
            return { success: false, error: `File ${rec.filename} is not an image (${rec.mimeType}).` };
          }
          const fs = await import("fs");
          const path = await import("path");
          const abs = path.resolve(process.cwd(), ".adi_user_files", sanitizeUserNamespace(ctx.userId), rec.relativePath);
          img = fs.readFileSync(abs).toString("base64");
          mime = rec.mimeType;
        }
        if (!img) {
          return { success: false, error: "Provide imageDataUrl or a valid image fileId." };
        }
        const out = await analyzeImageWithGemini({
          imageBase64OrDataUrl: img,
          mimeType: mime,
          prompt: args.prompt ? String(args.prompt) : undefined,
          task: args.task || "understand",
        });
        return { success: true, data: out };
      },
    },
    {
      id: "video_extract_frames_and_analyze",
      name: "video_extract_frames_and_analyze",
      displayName: "Video Frame Extractor & Summarizer",
      description: "Extract chronological video frames via ffmpeg and analyze/summarize the video content.",
      category: "media",
      inputSchema: {
        type: "object",
        properties: {
          videoDataUrl: { type: "string", description: "Base64 or data: URL of video" },
          prompt: { type: "string" },
          maxFrames: { type: "integer", minimum: 1, maximum: 12 },
        },
        required: ["videoDataUrl"],
      },
      requiredPermissions: ["workspace:read"],
      authRequirement: "firebase_user",
      timeoutMs: 60000,
      retryPolicy: { maxRetries: 0, initialDelayMs: 0, backoffMultiplier: 1 },
      errorHandling: { strategy: "fail_loudly" },
      isReadOnly: true,
      sourceType: "builtin",
      keywords: ["video", "frames", "ffmpeg", "summarize video"],
      handler: async (args) => {
        const caps = getMultimodalCapabilities();
        if (!caps.video.videoFrameExtraction) {
          return { success: false, error: "ffmpeg is unavailable on the server for video frame extraction." };
        }
        const out = await analyzeVideoWithGemini({
          videoBase64OrDataUrl: String(args.videoDataUrl || ""),
          prompt: args.prompt ? String(args.prompt) : undefined,
          maxFrames: args.maxFrames ? Number(args.maxFrames) : 6,
        });
        return { success: true, data: out };
      },
    },
    {
      id: "audio_transcribe_and_summarize",
      name: "audio_transcribe_and_summarize",
      displayName: "Audio Transcriber & Summarizer",
      description: "Transcribe speech or summarize/analyze audio recordings using Gemini audio understanding.",
      category: "media",
      inputSchema: {
        type: "object",
        properties: {
          audioDataUrl: { type: "string" },
          task: { type: "string", enum: ["transcribe", "summarize", "understand"] },
          language: { type: "string" },
          prompt: { type: "string" },
        },
        required: ["audioDataUrl"],
      },
      requiredPermissions: ["workspace:read"],
      authRequirement: "firebase_user",
      timeoutMs: 45000,
      retryPolicy: { maxRetries: 0, initialDelayMs: 0, backoffMultiplier: 1 },
      errorHandling: { strategy: "fail_loudly" },
      isReadOnly: true,
      sourceType: "builtin",
      keywords: ["audio", "speech", "stt", "transcribe", "voice"],
      handler: async (args) => {
        const out = await analyzeAudioWithGemini({
          audioBase64OrDataUrl: String(args.audioDataUrl || ""),
          task: args.task || "understand",
          language: args.language ? String(args.language) : undefined,
          prompt: args.prompt ? String(args.prompt) : undefined,
        });
        return { success: true, data: out };
      },
    },
  ];
}
