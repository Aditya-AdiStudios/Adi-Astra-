import fs from "fs";
import type { AuteToolDefinition } from "../../../types/aute.js";
import {
  analyzeAudioWithGemini,
  analyzeImageWithGemini,
  analyzeVideoWithGemini,
  getMultimodalCapabilities,
} from "../../multimodal/multimodalEngine.js";
import { getUserFileRecord, resolveUserFilePath } from "../../files/fileIntelligenceEngine.js";

function resolveMediaFromVault(
  userId: string,
  fileId: string,
  expectedPrefix: "image/" | "video/" | "audio/"
): { base64: string; mimeType: string } {
  const rec = getUserFileRecord(userId, fileId);
  if (!rec) {
    throw new Error(`File ${fileId} not found in user vault.`);
  }
  if (!rec.mimeType.startsWith(expectedPrefix)) {
    throw new Error(`File ${rec.filename} has MIME type "${rec.mimeType}", expected ${expectedPrefix}*.`);
  }
  const abs = resolveUserFilePath(userId, rec.relativePath);
  return {
    base64: fs.readFileSync(abs).toString("base64"),
    mimeType: rec.mimeType,
  };
}

export function createMultimodalTools(): AuteToolDefinition[] {
  return [
    {
      id: "vision_analyze_image",
      name: "vision_analyze_image",
      displayName: "Vision Image & Document Analyzer",
      description:
        "Analyze a vault fileId or base64 imageDataUrl. Do NOT call this tool if the user's image is already attached directly in the conversation; inspect attached images directly instead.",
      category: "media",
      inputSchema: {
        type: "object",
        properties: {
          imageDataUrl: { type: "string", description: "Valid base64 or data: URL of the image (never pass filenames)" },
          fileId: { type: "string", description: "Optional image fileId from user file vault" },
          task: { type: "string", enum: ["understand", "screenshot", "ocr", "vqa", "objects"] },
          prompt: { type: "string" },
        },
      },
      requiredPermissions: ["workspace:read"],
      authRequirement: "firebase_user",
      timeoutMs: 45000,
      retryPolicy: { maxRetries: 0, initialDelayMs: 0, backoffMultiplier: 1 },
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
          const resolved = resolveMediaFromVault(ctx.userId, String(args.fileId), "image/");
          img = resolved.base64;
          mime = resolved.mimeType;
        }
        if (!img) {
          return {
            success: false,
            error: "Provide valid base64 imageDataUrl or a vault fileId.",
            errorCode: "INVALID_IMAGE_INPUT",
            retryable: false,
          };
        }
        try {
          const out = await analyzeImageWithGemini({
            imageBase64OrDataUrl: img,
            mimeType: mime,
            prompt: args.prompt ? String(args.prompt) : undefined,
            task: args.task || "understand",
          });
          return { success: true, data: out };
        } catch (err: any) {
          const msg = String(err?.message || "Image analysis failed.");
          return {
            success: false,
            error: msg,
            errorCode: msg.includes("INVALID_IMAGE_INPUT") || msg.includes("400") ? "INVALID_IMAGE_INPUT" : "VISION_ERROR",
            retryable: false,
          };
        }
      },
    },
    {
      id: "video_extract_frames_and_analyze",
      name: "video_extract_frames_and_analyze",
      displayName: "Video Frame Extractor & Summarizer",
      description: "Extract chronological video frames via ffmpeg and analyze/summarize the video content from videoDataUrl or vault fileId.",
      category: "media",
      inputSchema: {
        type: "object",
        properties: {
          videoDataUrl: { type: "string", description: "Base64 or data: URL of video" },
          fileId: { type: "string", description: "Optional video fileId from user file vault" },
          prompt: { type: "string" },
          maxFrames: { type: "integer", minimum: 1, maximum: 12 },
        },
      },
      requiredPermissions: ["workspace:read"],
      authRequirement: "firebase_user",
      timeoutMs: 60000,
      retryPolicy: { maxRetries: 0, initialDelayMs: 0, backoffMultiplier: 1 },
      errorHandling: { strategy: "fail_loudly" },
      isReadOnly: true,
      sourceType: "builtin",
      keywords: ["video", "frames", "ffmpeg", "summarize video"],
      handler: async (args, ctx) => {
        const caps = getMultimodalCapabilities();
        if (!caps.video.videoFrameExtraction) {
          return { success: false, error: "ffmpeg is unavailable on the server for video frame extraction." };
        }
        let vid = String(args.videoDataUrl || "").trim();
        let mime: string | undefined;
        if (!vid && args.fileId && ctx.userId) {
          const resolved = resolveMediaFromVault(ctx.userId, String(args.fileId), "video/");
          vid = resolved.base64;
          mime = resolved.mimeType;
        }
        if (!vid) {
          return { success: false, error: "Provide videoDataUrl or a valid video fileId." };
        }
        const out = await analyzeVideoWithGemini({
          videoBase64OrDataUrl: vid,
          mimeType: mime,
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
      description: "Transcribe speech or summarize/analyze audio recordings from audioDataUrl or vault fileId using Gemini audio understanding.",
      category: "media",
      inputSchema: {
        type: "object",
        properties: {
          audioDataUrl: { type: "string", description: "Base64 or data: URL of audio" },
          fileId: { type: "string", description: "Optional audio fileId from user file vault" },
          task: { type: "string", enum: ["transcribe", "summarize", "understand"] },
          language: { type: "string" },
          prompt: { type: "string" },
        },
      },
      requiredPermissions: ["workspace:read"],
      authRequirement: "firebase_user",
      timeoutMs: 45000,
      retryPolicy: { maxRetries: 0, initialDelayMs: 0, backoffMultiplier: 1 },
      errorHandling: { strategy: "fail_loudly" },
      isReadOnly: true,
      sourceType: "builtin",
      keywords: ["audio", "speech", "stt", "transcribe", "voice"],
      handler: async (args, ctx) => {
        const caps = getMultimodalCapabilities();
        if (!caps.audio.audioUnderstanding) {
          return { success: false, error: "Gemini API key is not configured on the server for audio understanding." };
        }
        let audio = String(args.audioDataUrl || "").trim();
        let mime: string | undefined;
        if (!audio && args.fileId && ctx.userId) {
          const resolved = resolveMediaFromVault(ctx.userId, String(args.fileId), "audio/");
          audio = resolved.base64;
          mime = resolved.mimeType;
        }
        if (!audio) {
          return { success: false, error: "Provide audioDataUrl or a valid audio fileId." };
        }
        const out = await analyzeAudioWithGemini({
          audioBase64OrDataUrl: audio,
          mimeType: mime,
          task: args.task || "understand",
          language: args.language ? String(args.language) : undefined,
          prompt: args.prompt ? String(args.prompt) : undefined,
        });
        return { success: true, data: out };
      },
    },
  ];
}
