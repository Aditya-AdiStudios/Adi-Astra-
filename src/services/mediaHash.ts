/**
 * Content-hash identity (SHA-256) and browser-side canvas downscaling helpers
 * for Adi AI / Astra's single-copy media storage architecture.
 */

export const SHA256_PREFIX = "sha256:";
export const IDB_MEDIA_PREFIX = "idb-media:";
export const IDB_IMG_PREFIX = "idb-img:";
export const DEFAULT_IMAGE_MAX_EDGE = 1600;
export const DEFAULT_THUMB_MAX_EDGE = 256;
export const DEFAULT_GALLERY_THUMB_MAX_EDGE = 512;
export const DEFAULT_IMAGE_QUALITY = 0.82;
export const DEFAULT_THUMB_QUALITY = 0.72;
export const DEFAULT_TARGET_MAX_BYTES = 500 * 1024; // 500 KB

let _webpSupportCache: boolean | null = null;

/**
 * Checks once whether this browser supports encoding WebP via canvas.
 */
export function supportsWebpEncoding(): boolean {
  if (_webpSupportCache !== null) return _webpSupportCache;
  if (typeof document === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const url = canvas.toDataURL("image/webp", 0.5);
    _webpSupportCache = url.startsWith("data:image/webp");
  } catch {
    _webpSupportCache = false;
  }
  return _webpSupportCache;
}

/**
 * Fast, safe conversion from a data URL string to a binary Blob.
 */
export function dataUrlToBlobFast(dataUrl: string): Blob {
  if (!dataUrl || !dataUrl.includes(",")) {
    return new Blob([], { type: "application/octet-stream" });
  }
  const commaIdx = dataUrl.indexOf(",");
  const header = dataUrl.slice(0, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  const mimeMatch = header.match(/data:([^;,]+)/i);
  const mimeType = mimeMatch ? mimeMatch[1].trim() : "application/octet-stream";

  if (!/;base64/i.test(header)) {
    return new Blob([decodeURIComponent(body)], { type: mimeType });
  }

  const binaryStr = atob(body);
  const len = binaryStr.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryStr.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

/**
 * Returns true if the value is an inline base64/data URL for image, video, or audio.
 */
export function isInlineMediaDataUrl(value: unknown): boolean {
  if (typeof value !== "string") return false;
  return (
    value.startsWith("data:image/") ||
    value.startsWith("data:video/") ||
    value.startsWith("data:audio/")
  );
}

/**
 * Returns true if a string is a local IndexedDB media reference.
 */
export function isIdbMediaRef(value: unknown): boolean {
  if (typeof value !== "string") return false;
  return value.startsWith(IDB_MEDIA_PREFIX) || value.startsWith(IDB_IMG_PREFIX);
}

/**
 * Extracts a canonical media lookup ID (e.g. `sha256:<hex>` or legacy ID) from a reference.
 */
export function extractMediaId(ref: string): string {
  if (!ref) return "";
  if (ref.startsWith(IDB_MEDIA_PREFIX)) return ref.slice(IDB_MEDIA_PREFIX.length);
  if (ref.startsWith(IDB_IMG_PREFIX)) return ref.slice(IDB_IMG_PREFIX.length);
  return ref;
}

/**
 * Converts a raw ID (e.g. `sha256:<hex>`) into an `idb-media:` reference string.
 */
export function toIdbMediaRef(mediaId: string): string {
  if (!mediaId) return "";
  if (mediaId.startsWith(IDB_MEDIA_PREFIX)) return mediaId;
  return `${IDB_MEDIA_PREFIX}${mediaId}`;
}

/**
 * Computes SHA-256 hex digest of raw bytes using Web Crypto API.
 * Falls back to a deterministic FNV-1a/length digest only if crypto.subtle is unavailable
 * (e.g. insecure HTTP context outside localhost).
 */
export async function computeSha256Hex(input: ArrayBuffer | Uint8Array | Blob): Promise<string> {
  let buffer: ArrayBuffer;
  if (input instanceof Blob) {
    buffer = await input.arrayBuffer();
  } else if (input instanceof Uint8Array) {
    buffer = input.byteOffset === 0 && input.byteLength === input.buffer.byteLength
      ? (input.buffer as ArrayBuffer)
      : input.slice().buffer;
  } else {
    buffer = input;
  }

  if (typeof crypto !== "undefined" && crypto.subtle && typeof crypto.subtle.digest === "function") {
    const hashBuffer = await crypto.subtle.digest("SHA-256", buffer);
    const hashArray = new Uint8Array(hashBuffer);
    let hex = "";
    for (let i = 0; i < hashArray.length; i++) {
      hex += hashArray[i].toString(16).padStart(2, "0");
    }
    return hex;
  }

  // Rare insecure-context fallback: two independent 32-bit FNV-1a passes + byte length
  const view = new Uint8Array(buffer);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < view.length; i++) {
    h1 ^= view[i];
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= view[i] + i;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}${view.length.toString(16).padStart(8, "0")}`;
}

/**
 * Computes canonical content-hash key `sha256:<hex>` for any Blob or byte array.
 */
export async function computeContentHashKey(input: ArrayBuffer | Uint8Array | Blob): Promise<string> {
  const hex = await computeSha256Hex(input);
  return `${SHA256_PREFIX}${hex}`;
}

export interface DownscaleImageOptions {
  maxEdge?: number;
  quality?: number;
  targetMaxBytes?: number;
  preferredFormat?: "image/webp" | "image/jpeg";
}

export interface DownscaleImageResult {
  blob: Blob;
  width: number;
  height: number;
  mimeType: string;
  originalSize: number;
  compressedSize: number;
}

function canvasToBlobAsync(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), mimeType, quality);
    } catch {
      resolve(null);
    }
  });
}

function loadImageFromBlob(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objUrl = URL.createObjectURL(blob);
    const img = new Image();
    const timer = window.setTimeout(() => {
      URL.revokeObjectURL(objUrl);
      reject(new Error("Image decode timed out"));
    }, 15000);

    img.onload = () => {
      window.clearTimeout(timer);
      URL.revokeObjectURL(objUrl);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      URL.revokeObjectURL(objUrl);
      reject(new Error("Image decode failed"));
    };
    img.src = objUrl;
  });
}

/**
 * Downscales an image Blob in the browser using Canvas:
 * - Caps longest edge (default 1600px).
 * - Encodes to WebP at quality 0.82 (auto-falls back to JPEG if WebP is unsupported).
 * - Steps quality down (and dimensions once if still oversized) to target under 500 KB.
 * - Preserves SVGs untouched (vector, tiny).
 */
export async function downscaleImageToBlob(
  input: File | Blob,
  options: DownscaleImageOptions = {}
): Promise<DownscaleImageResult> {
  const maxEdge = options.maxEdge ?? DEFAULT_IMAGE_MAX_EDGE;
  const baseQuality = options.quality ?? DEFAULT_IMAGE_QUALITY;
  const targetMaxBytes = options.targetMaxBytes ?? DEFAULT_TARGET_MAX_BYTES;
  const mime = (input.type || "").toLowerCase();

  if (mime.includes("svg") || typeof document === "undefined") {
    return {
      blob: input,
      width: 0,
      height: 0,
      mimeType: input.type || "image/svg+xml",
      originalSize: input.size,
      compressedSize: input.size,
    };
  }

  // Animated GIFs cannot be encoded via canvas without losing animation; skip if small
  if (mime === "image/gif" && input.size <= targetMaxBytes) {
    return {
      blob: input,
      width: 0,
      height: 0,
      mimeType: mime,
      originalSize: input.size,
      compressedSize: input.size,
    };
  }

  const img = await loadImageFromBlob(input);
  const srcW = img.naturalWidth || img.width || 1;
  const srcH = img.naturalHeight || img.height || 1;
  const longest = Math.max(srcW, srcH);

  // Already compact WebP/JPEG within bounds — skip re-encoding to prevent generation loss
  if (
    longest <= maxEdge &&
    input.size <= targetMaxBytes &&
    (mime === "image/webp" || mime === "image/jpeg")
  ) {
    return {
      blob: input,
      width: srcW,
      height: srcH,
      mimeType: mime,
      originalSize: input.size,
      compressedSize: input.size,
    };
  }

  const preferredMime =
    options.preferredFormat === "image/jpeg"
      ? "image/jpeg"
      : supportsWebpEncoding()
      ? "image/webp"
      : "image/jpeg";

  const drawAtEdge = async (edgeLimit: number, quality: number): Promise<{ blob: Blob; width: number; height: number; mimeType: string }> => {
    const scale = Math.min(1, edgeLimit / Math.max(srcW, srcH));
    const width = Math.max(1, Math.round(srcW * scale));
    const height = Math.max(1, Math.round(srcH * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { alpha: preferredMime === "image/webp" });
    if (!ctx) throw new Error("Canvas 2D context unavailable");

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    if (preferredMime === "image/jpeg") {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
    }
    ctx.drawImage(img, 0, 0, width, height);

    let outBlob = await canvasToBlobAsync(canvas, preferredMime, quality);
    // Double-check browser didn't silently ignore image/webp and emit image/png
    if (!outBlob || (preferredMime === "image/webp" && outBlob.type !== "image/webp")) {
      outBlob = await canvasToBlobAsync(canvas, "image/jpeg", quality);
    }
    if (!outBlob) throw new Error("Canvas encoding failed");

    return { blob: outBlob, width, height, mimeType: outBlob.type || preferredMime };
  };

  let current = await drawAtEdge(maxEdge, baseQuality);

  // If still above targetMaxBytes (e.g. noisy 6 MB photo), step quality gently down
  if (targetMaxBytes > 0 && current.blob.size > targetMaxBytes) {
    const qualitySteps = [0.72, 0.62, 0.52];
    for (const q of qualitySteps) {
      if (q >= baseQuality) continue;
      const attempt = await drawAtEdge(maxEdge, q);
      if (attempt.blob.size < current.blob.size) current = attempt;
      if (current.blob.size <= targetMaxBytes) break;
    }
  }

  // Final safety step: if still above targetMaxBytes, gently reduce edge limit once
  if (targetMaxBytes > 0 && current.blob.size > targetMaxBytes && maxEdge > 960) {
    const smallerEdge = Math.max(960, Math.round(maxEdge * 0.78));
    const attempt = await drawAtEdge(smallerEdge, 0.68);
    if (attempt.blob.size < current.blob.size) current = attempt;
  }

  // Never bloat an already-smaller file that already fits within maxEdge
  if (longest <= maxEdge && current.blob.size > input.size && input.size <= targetMaxBytes) {
    return {
      blob: input,
      width: srcW,
      height: srcH,
      mimeType: mime || current.mimeType,
      originalSize: input.size,
      compressedSize: input.size,
    };
  }

  return {
    blob: current.blob,
    width: current.width,
    height: current.height,
    mimeType: current.mimeType,
    originalSize: input.size,
    compressedSize: current.blob.size,
  };
}

/**
 * Generates a tiny 256px WebP/JPEG thumbnail Blob (~10-20 KB) for fast gallery grids.
 */
export async function createThumbnailBlob(
  input: File | Blob,
  maxEdge: number = DEFAULT_THUMB_MAX_EDGE,
  quality: number = DEFAULT_THUMB_QUALITY
): Promise<Blob | null> {
  const mime = (input.type || "").toLowerCase();
  if (!mime.startsWith("image/") || mime.includes("svg")) return null;
  try {
    const res = await downscaleImageToBlob(input, {
      maxEdge,
      quality,
      targetMaxBytes: 40 * 1024,
    });
    return res.blob;
  } catch {
    return null;
  }
}
