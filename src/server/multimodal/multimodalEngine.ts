import fs from "fs";
import path from "path";
import os from "os";
import crypto from "crypto";
import { execFile, spawnSync } from "child_process";
import { promisify } from "util";
import { GoogleGenAI } from "@google/genai";
import { getPreferredGeminiApiKey } from "../core/aiClients.js";
import { getPersistentDataDir } from "../storage/persistentStore.js";

const execFileAsync = promisify(execFile);

const MEDIA_VAULT_DIR = (process.env.ADI_MEDIA_DIR || "").trim()
  ? path.resolve(process.env.ADI_MEDIA_DIR!.trim())
  : path.resolve(getPersistentDataDir(), ".adi_user_media");

function getMediaSigningSecret(): string {
  const envSecret = String(
    process.env.ADI_MEDIA_SIGNING_SECRET ||
      process.env.ADI_PLUGIN_ENCRYPTION_SECRET ||
      process.env.ADI_LOCAL_SESSION_SECRET ||
      ""
  ).trim();
  if (envSecret) return envSecret;
  return crypto
    .createHash("sha256")
    .update(`${process.cwd()}::${os.hostname()}::adi-media-vault-key`)
    .digest("hex");
}

function safeUid(uid: string): string {
  const cleaned = String(uid || "")
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .slice(0, 96);
  return cleaned || "anonymous";
}

function safeMediaId(id: string): string {
  const cleaned = String(id || "")
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .slice(0, 96);
  if (!cleaned || cleaned.includes("..")) {
    throw new Error("Invalid mediaId");
  }
  return cleaned;
}

export function getGeminiKey(): string {
  return getPreferredGeminiApiKey(undefined, { includeCodexEnv: true });
}

function createGeminiClient(): GoogleGenAI {
  const key = getGeminiKey();
  if (!key) {
    throw new Error("Gemini API key is not configured on the server.");
  }
  return new GoogleGenAI({
    apiKey: key,
    apiVersion: "v1beta",
    httpOptions: { apiVersion: "v1beta", headers: { "User-Agent": "aistudio-build" } },
  });
}

function commandExists(bin: string): boolean {
  try {
    return spawnSync("which", [bin], { encoding: "utf8" }).status === 0;
  } catch {
    return false;
  }
}

export interface MultimodalCapabilityMatrix {
  checkedAt: number;
  providers: {
    geminiConfigured: boolean;
    ffmpegAvailable: boolean;
    ffprobeAvailable: boolean;
    pollinationsConfigured: boolean;
    puterConfigured: boolean;
    liveVoiceSocketAvailable: boolean;
  };
  image: {
    textToImage: boolean;
    imageEditing: boolean;
    imageUnderstanding: boolean;
    imageVariations: boolean;
    imageToImage: boolean;
    imageAnalysis: boolean;
  };
  video: {
    textToVideo: boolean;
    imageToVideo: boolean;
    videoUnderstanding: boolean;
    videoSummarization: boolean;
    videoFrameExtraction: boolean;
  };
  audio: {
    textToSpeech: boolean;
    speechToText: boolean;
    audioUnderstanding: boolean;
    audioSummarization: boolean;
    voiceGeneration: boolean;
    liveVoiceInteraction: boolean;
  };
  vision: {
    screenshotUnderstanding: boolean;
    visualQuestionAnswering: boolean;
    documentImageExtraction: boolean;
    objectAndSceneUnderstanding: boolean;
  };
  notes: string[];
}

export function getMultimodalCapabilities(): MultimodalCapabilityMatrix {
  const geminiConfigured = Boolean(getGeminiKey());
  const ffmpegAvailable = commandExists("ffmpeg");
  const ffprobeAvailable = commandExists("ffprobe");
  const pollinationsConfigured = Boolean(String(process.env.POLLINATIONS_API_KEY || "").trim());
  const puterConfigured = Boolean(
    String(process.env.PUTER_API_KEY || process.env.PUTER_AUTH_TOKEN || "").trim()
  );
  const liveVoiceSocketAvailable = geminiConfigured;

  const canUnderstandImage = geminiConfigured;
  const canGenerateImage = geminiConfigured || pollinationsConfigured;
  const canVideoGen = geminiConfigured; // Veo / server proxy route via Gemini API key

  const notes: string[] = [];
  if (!geminiConfigured) {
    notes.push("Server GEMINI_API_KEY not set — Gemini Vision, Audio STT/TTS, Veo Video, and Live Voice require a configured server Gemini API key.");
  }
  if (!ffmpegAvailable) {
    notes.push("ffmpeg binary missing on host — server-side video frame extraction unavailable.");
  }

  return {
    checkedAt: Date.now(),
    providers: {
      geminiConfigured,
      ffmpegAvailable,
      ffprobeAvailable,
      pollinationsConfigured,
      puterConfigured,
      liveVoiceSocketAvailable,
    },
    image: {
      textToImage: canGenerateImage,
      imageEditing: geminiConfigured,
      imageUnderstanding: canUnderstandImage,
      imageVariations: canGenerateImage,
      imageToImage: geminiConfigured,
      imageAnalysis: canUnderstandImage,
    },
    video: {
      textToVideo: canVideoGen,
      imageToVideo: canVideoGen,
      videoUnderstanding: geminiConfigured && ffmpegAvailable,
      videoSummarization: geminiConfigured && ffmpegAvailable,
      videoFrameExtraction: ffmpegAvailable,
    },
    audio: {
      textToSpeech: geminiConfigured,
      speechToText: geminiConfigured,
      audioUnderstanding: geminiConfigured,
      audioSummarization: geminiConfigured,
      voiceGeneration: geminiConfigured,
      liveVoiceInteraction: liveVoiceSocketAvailable,
    },
    vision: {
      screenshotUnderstanding: canUnderstandImage,
      visualQuestionAnswering: canUnderstandImage,
      documentImageExtraction: canUnderstandImage,
      objectAndSceneUnderstanding: canUnderstandImage,
    },
    notes,
  };
}

// ============================================================================
// PERSISTENT SERVER MEDIA VAULT
// ============================================================================
export interface PersistentMediaMeta {
  mediaId: string;
  userId: string;
  kind: "image" | "video" | "audio" | "frame";
  mimeType: string;
  fileName: string;
  sizeBytes: number;
  prompt?: string;
  model?: string;
  url: string;
  createdAt: number;
}

function getUserMediaDir(userId: string): string {
  const dir = path.join(MEDIA_VAULT_DIR, safeUid(userId));
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function getMediaManifestPath(userId: string): string {
  return path.join(getUserMediaDir(userId), "manifest.json");
}

function readMediaManifest(userId: string): PersistentMediaMeta[] {
  const p = getMediaManifestPath(userId);
  try {
    if (!fs.existsSync(p)) return [];
    const arr = JSON.parse(fs.readFileSync(p, "utf8"));
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function writeMediaManifest(userId: string, items: PersistentMediaMeta[]): void {
  fs.writeFileSync(getMediaManifestPath(userId), JSON.stringify(items, null, 2), { mode: 0o600 });
}

export function signMediaAccessToken(userId: string, mediaId: string): string {
  return crypto
    .createHmac("sha256", getMediaSigningSecret())
    .update(`${safeUid(userId)}:${safeMediaId(mediaId)}`)
    .digest("hex")
    .slice(0, 32);
}

export function verifyMediaAccessToken(userId: string, mediaId: string, sig: string): boolean {
  if (!sig) return false;
  const expected = signMediaAccessToken(userId, mediaId);
  if (sig.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
}

function normalizeImageMimeType(rawMime: string): string {
  const lower = String(rawMime || "").trim().toLowerCase();
  if (lower === "image/jpg" || lower === "image/pjpeg") return "image/jpeg";
  if (lower === "image/x-png") return "image/png";
  return lower || "image/png";
}

function detectImageMimeFromMagicBytes(buf: Buffer): string | null {
  if (!buf || buf.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return "image/png";
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  // GIF87a / GIF89a
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) {
    return "image/gif";
  }
  // WEBP: RIFF....WEBP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

function parseDataUrlOrBase64(input: string, fallbackMime = "image/png"): { buffer: Buffer; mimeType: string } {
  const trimmed = String(input || "").trim();
  const dataUriMatch = trimmed.match(/^data:([^;]+);base64,(.+)$/s);
  if (dataUriMatch) {
    const cleanB64 = dataUriMatch[2].replace(/\s+/g, "");
    return {
      mimeType: normalizeImageMimeType(dataUriMatch[1] || fallbackMime),
      buffer: Buffer.from(cleanB64, "base64"),
    };
  }
  const stripped = trimmed.replace(/^data:[^,]+,/, "").replace(/\s+/g, "");
  return {
    mimeType: normalizeImageMimeType(fallbackMime),
    buffer: Buffer.from(stripped, "base64"),
  };
}

export function validateDecodedImageInput(input: string, explicitMime?: string): {
  base64: string;
  mimeType: string;
  sizeBytes: number;
} {
  const trimmed = String(input || "").trim();
  if (!trimmed) {
    throw new Error("INVALID_IMAGE_INPUT: No image data provided.");
  }
  if (/^https?:\/\//i.test(trimmed) || /^blob:/i.test(trimmed)) {
    throw new Error("INVALID_IMAGE_INPUT: Expected base64 or data URL for imageDataUrl, received a URL.");
  }
  const hasDataUrlPrefix = /^data:[^;]+;base64,/i.test(trimmed);
  if (!hasDataUrlPrefix && (trimmed.length < 40 || !/^[A-Za-z0-9+/=\s]+$/.test(trimmed))) {
    throw new Error(
      "INVALID_IMAGE_INPUT: imageDataUrl must be a valid base64 image or data URL, not a filename or placeholder string."
    );
  }
  const parsed = parseDataUrlOrBase64(trimmed, explicitMime || "image/png");
  if (!parsed.buffer || parsed.buffer.length < 32) {
    throw new Error("INVALID_IMAGE_INPUT: Decoded image payload is empty or corrupted.");
  }
  if (parsed.mimeType.includes("svg")) {
    throw new Error("INVALID_IMAGE_INPUT: SVG vector text is not supported directly; convert to PNG/JPEG first.");
  }
  const detectedMime = detectImageMimeFromMagicBytes(parsed.buffer);
  if (!detectedMime) {
    throw new Error("INVALID_IMAGE_INPUT: Unrecognized or corrupted binary image format (expected PNG, JPEG, WEBP, or GIF).");
  }
  return {
    base64: parsed.buffer.toString("base64"),
    mimeType: detectedMime,
    sizeBytes: parsed.buffer.length,
  };
}

function extFromMime(mimeType: string): string {
  const m = mimeType.toLowerCase();
  if (m.includes("png")) return ".png";
  if (m.includes("jpeg") || m.includes("jpg")) return ".jpg";
  if (m.includes("webp")) return ".webp";
  if (m.includes("gif")) return ".gif";
  if (m.includes("mp4")) return ".mp4";
  if (m.includes("webm")) return ".webm";
  if (m.includes("wav")) return ".wav";
  if (m.includes("mp3") || m.includes("mpeg")) return ".mp3";
  if (m.includes("ogg")) return ".ogg";
  return ".bin";
}

export function savePersistentMedia(
  userId: string,
  input: {
    dataUrl?: string;
    base64?: string;
    buffer?: Buffer;
    mimeType?: string;
    kind?: PersistentMediaMeta["kind"];
    fileName?: string;
    prompt?: string;
    model?: string;
  }
): PersistentMediaMeta {
  if (!userId || userId === "anonymous") {
    throw new Error("Authenticated user required to persist media.");
  }
  let buf: Buffer;
  let mimeType = input.mimeType || "application/octet-stream";

  if (input.buffer) {
    buf = input.buffer;
  } else if (input.dataUrl || input.base64) {
    const parsed = parseDataUrlOrBase64(input.dataUrl || input.base64 || "", mimeType);
    buf = parsed.buffer;
    mimeType = input.mimeType || parsed.mimeType;
  } else {
    throw new Error("No media data provided.");
  }

  if (buf.length === 0) throw new Error("Empty media payload.");
  if (buf.length > 60 * 1024 * 1024) throw new Error("Media asset exceeds 60 MB limit.");

  const ext = extFromMime(mimeType);
  const mediaId = `med_${Date.now()}_${crypto.randomBytes(4).toString("hex")}${ext}`;
  const dir = getUserMediaDir(userId);
  fs.writeFileSync(path.join(dir, mediaId), buf, { mode: 0o600 });

  const kind: PersistentMediaMeta["kind"] =
    input.kind ||
    (mimeType.startsWith("video/")
      ? "video"
      : mimeType.startsWith("audio/")
      ? "audio"
      : "image");

  const sig = signMediaAccessToken(userId, mediaId);
  const url = `/api/media/${encodeURIComponent(safeUid(userId))}/${encodeURIComponent(mediaId)}?sig=${encodeURIComponent(sig)}`;

  const meta: PersistentMediaMeta = {
    mediaId,
    userId: safeUid(userId),
    kind,
    mimeType,
    fileName: input.fileName || mediaId,
    sizeBytes: buf.length,
    prompt: input.prompt ? String(input.prompt).slice(0, 500) : undefined,
    model: input.model ? String(input.model).slice(0, 120) : undefined,
    url,
    createdAt: Date.now(),
  };

  const manifest = readMediaManifest(userId);
  manifest.unshift(meta);
  if (manifest.length > 250) manifest.length = 250;
  writeMediaManifest(userId, manifest);

  return meta;
}

export function listPersistentMedia(userId: string): PersistentMediaMeta[] {
  if (!userId || userId === "anonymous") return [];
  return readMediaManifest(userId);
}

export function resolvePersistentMediaFile(
  userId: string,
  mediaId: string
): { filePath: string; meta?: PersistentMediaMeta } | null {
  const cleanUid = safeUid(userId);
  const cleanId = safeMediaId(mediaId);
  const filePath = path.join(MEDIA_VAULT_DIR, cleanUid, cleanId);
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return null;
  const meta = readMediaManifest(cleanUid).find((m) => m.mediaId === cleanId);
  return { filePath, meta };
}

// ============================================================================
// FFMPEG VIDEO FRAME EXTRACTION + MULTIMODAL GEMINI ANALYSIS
// ============================================================================
export interface ExtractedFrame {
  index: number;
  timestampSec: number;
  mimeType: string;
  base64: string;
  sizeBytes: number;
}

export async function extractVideoFramesFfmpeg(
  videoBase64OrDataUrl: string,
  options: { maxFrames?: number; intervalSec?: number; inputExt?: string } = {}
): Promise<{
  frames: ExtractedFrame[];
  durationSec?: number;
  width?: number;
  height?: number;
}> {
  if (!commandExists("ffmpeg")) {
    throw new Error("ffmpeg binary is not installed on the server.");
  }

  const parsed = parseDataUrlOrBase64(videoBase64OrDataUrl, "video/mp4");
  const maxFrames = Math.max(1, Math.min(12, Number(options.maxFrames || 6)));
  const ext = options.inputExt || (parsed.mimeType.includes("webm") ? ".webm" : ".mp4");
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "adi-video-"));
  const inputPath = path.join(tmpDir, `input${ext}`);

  try {
    fs.writeFileSync(inputPath, parsed.buffer);

    let durationSec: number | undefined;
    let width: number | undefined;
    let height: number | undefined;

    if (commandExists("ffprobe")) {
      try {
        const { stdout } = await execFileAsync(
          "ffprobe",
          ["-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", inputPath],
          { timeout: 15000 }
        );
        const info = JSON.parse(stdout || "{}");
        durationSec = info?.format?.duration ? Number(info.format.duration) : undefined;
        const vStream = Array.isArray(info?.streams)
          ? info.streams.find((s: any) => s.codec_type === "video")
          : null;
        if (vStream) {
          width = vStream.width ? Number(vStream.width) : undefined;
          height = vStream.height ? Number(vStream.height) : undefined;
        }
      } catch {}
    }

    const intervalSec =
      options.intervalSec && options.intervalSec > 0
        ? options.intervalSec
        : durationSec && durationSec > 1
        ? Math.max(0.5, durationSec / maxFrames)
        : 1;
    const fpsFilter = `fps=1/${intervalSec.toFixed(2)},scale='min(768,iw)':-2`;
    const outPattern = path.join(tmpDir, "frame_%03d.jpg");

    await execFileAsync(
      "ffmpeg",
      ["-y", "-i", inputPath, "-vf", fpsFilter, "-frames:v", String(maxFrames), "-q:v", "4", outPattern],
      { timeout: 45000 }
    );

    const frameFiles = fs
      .readdirSync(tmpDir)
      .filter((f) => /^frame_\d+\.jpg$/.test(f))
      .sort();

    // Fallback: if fps filter produced 0 frames on a very short video, extract frame 0 directly
    if (frameFiles.length === 0) {
      const singleOut = path.join(tmpDir, "frame_001.jpg");
      await execFileAsync(
        "ffmpeg",
        ["-y", "-i", inputPath, "-vframes", "1", "-q:v", "4", singleOut],
        { timeout: 20000 }
      ).catch(() => {});
      if (fs.existsSync(singleOut)) frameFiles.push("frame_001.jpg");
    }

    const frames: ExtractedFrame[] = frameFiles.map((fname, idx) => {
      const buf = fs.readFileSync(path.join(tmpDir, fname));
      return {
        index: idx + 1,
        timestampSec: Number((idx * intervalSec).toFixed(2)),
        mimeType: "image/jpeg",
        base64: buf.toString("base64"),
        sizeBytes: buf.length,
      };
    });

    return { frames, durationSec, width, height };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

export async function analyzeImageWithGemini(params: {
  imageBase64OrDataUrl: string;
  mimeType?: string;
  prompt?: string;
  task?: "understand" | "screenshot" | "ocr" | "vqa" | "objects";
}): Promise<{ text: string; modelUsed: string }> {
  const validated = validateDecodedImageInput(params.imageBase64OrDataUrl, params.mimeType);
  const ai = createGeminiClient();
  const defaultPrompts: Record<string, string> = {
    understand: "Analyze this image thoroughly: describe key subjects, composition, text, UI elements, and context.",
    screenshot: "Analyze this screenshot carefully: identify UI components, layout hierarchy, visible text, status messages, and any bugs or usability details.",
    ocr: "Extract all visible text, tables, and structured fields from this document image faithfully. Preserve reading order and formatting.",
    vqa: "Answer the visual question accurately based strictly on what is observable in the image.",
    objects: "Identify objects, entities, spatial relationships, colors, and scene characteristics observable in this image.",
  };
  const instruction = (params.prompt || "").trim() || defaultPrompts[params.task || "understand"] || defaultPrompts.understand;

  let lastErr: any;
  for (const model of ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3-flash-preview"]) {
    try {
      const resp = await ai.models.generateContent({
        model,
        contents: [
          {
            role: "user",
            parts: [
              { inlineData: { data: validated.base64, mimeType: validated.mimeType } },
              { text: instruction },
            ],
          },
        ],
      });
      if (resp?.text) {
        return { text: resp.text.trim(), modelUsed: model };
      }
    } catch (err: any) {
      lastErr = err;
      const errMsg = String(err?.message || err || "");
      if (err?.status === 400 || errMsg.includes("400") || errMsg.includes("INVALID_ARGUMENT")) {
        break;
      }
    }
  }
  throw new Error(lastErr?.message || "Image understanding failed.");
}

export async function analyzeVideoWithGemini(params: {
  videoBase64OrDataUrl: string;
  mimeType?: string;
  prompt?: string;
  maxFrames?: number;
}): Promise<{
  summary: string;
  modelUsed: string;
  framesExtracted: number;
  durationSec?: number;
  width?: number;
  height?: number;
  sampleFrameDataUrls: string[];
}> {
  const extraction = await extractVideoFramesFfmpeg(params.videoBase64OrDataUrl, {
    maxFrames: params.maxFrames || 6,
  });
  if (extraction.frames.length === 0) {
    throw new Error("Could not extract any frames from the provided video.");
  }

  const ai = createGeminiClient();
  const parts: any[] = extraction.frames.map((f) => ({
    inlineData: { data: f.base64, mimeType: f.mimeType },
  }));
  parts.push({
    text:
      (params.prompt || "").trim() ||
      `These ${extraction.frames.length} chronological frames were extracted from a video (duration ~${extraction.durationSec ?? "unknown"}s). Summarize what happens across the frames, key scenes, visual changes, and any readable text.`,
  });

  let lastErr: any;
  for (const model of ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3-flash-preview"]) {
    try {
      const resp = await ai.models.generateContent({
        model,
        contents: [{ role: "user", parts }],
      });
      if (resp?.text) {
        return {
          summary: resp.text.trim(),
          modelUsed: model,
          framesExtracted: extraction.frames.length,
          durationSec: extraction.durationSec,
          width: extraction.width,
          height: extraction.height,
          sampleFrameDataUrls: extraction.frames
            .slice(0, 4)
            .map((f) => `data:${f.mimeType};base64,${f.base64}`),
        };
      }
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(lastErr?.message || "Video analysis failed.");
}

export async function analyzeAudioWithGemini(params: {
  audioBase64OrDataUrl: string;
  mimeType?: string;
  task?: "transcribe" | "summarize" | "understand";
  language?: string;
  prompt?: string;
}): Promise<{ text: string; modelUsed: string }> {
  const ai = createGeminiClient();
  const parsed = parseDataUrlOrBase64(params.audioBase64OrDataUrl, params.mimeType || "audio/wav");
  const task = params.task || "understand";
  const langNote = params.language && params.language !== "auto" ? ` (spoken language hint: ${params.language})` : "";

  const instruction =
    (params.prompt || "").trim() ||
    (task === "transcribe"
      ? `Provide an accurate verbatim transcript of this audio${langNote}.`
      : task === "summarize"
      ? `Transcribe key points and produce a concise structured summary of this audio${langNote}.`
      : `Analyze this audio${langNote}: provide speaker tone/context, key topics discussed, and accurate transcript.`);

  let lastErr: any;
  for (const model of ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3-flash-preview"]) {
    try {
      const resp = await ai.models.generateContent({
        model,
        contents: [
          {
            role: "user",
            parts: [
              { inlineData: { data: parsed.buffer.toString("base64"), mimeType: params.mimeType || parsed.mimeType } },
              { text: instruction },
            ],
          },
        ],
      });
      if (resp?.text) {
        return { text: resp.text.trim(), modelUsed: model };
      }
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(lastErr?.message || "Audio analysis failed.");
}
