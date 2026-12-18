import { resolveApiUrl } from "../config/api";
import { FLUX2_MAX_REFERENCE_EDGE_EXCLUSIVE } from "../shared/cloudflareModels";

export interface PreparedCloudflareReference {
  dataUrl: string;
  mimeType: string;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  wasResized: boolean;
  fileName: string;
}

const MAX_REF_EDGE = FLUX2_MAX_REFERENCE_EDGE_EXCLUSIVE - 1; // 511px strictly (< 512x512)

async function resolveInputSourceToUrl(source: File | Blob | string): Promise<{ url: string; fileName: string; revoke?: () => void }> {
  if (typeof source !== "string") {
    const url = URL.createObjectURL(source);
    const fileName = source instanceof File && source.name ? source.name : "reference.png";
    return { url, fileName, revoke: () => URL.revokeObjectURL(url) };
  }

  const trimmed = source.trim();
  if (!trimmed) {
    throw new Error("Reference image source is empty.");
  }

  if (trimmed.startsWith("data:") || trimmed.startsWith("blob:")) {
    return { url: trimmed, fileName: "reference.png" };
  }

  if (trimmed.startsWith("idb-media:") || trimmed.startsWith("idb-img:")) {
    const { resolveMediaUrl } = await import("../services/mediaStorage");
    const resolved = await resolveMediaUrl(trimmed);
    if (!resolved) {
      throw new Error("Could not load reference image from local Adi AI media storage.");
    }
    return { url: resolved, fileName: "history-reference.png" };
  }

  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    return { url: trimmed, fileName: trimmed.split("/").pop()?.split("?")[0] || "reference.png" };
  }

  if (trimmed.startsWith("/")) {
    return { url: trimmed, fileName: trimmed.split("/").pop() || "reference.png" };
  }

  // Raw base64 fallback
  return { url: `data:image/png;base64,${trimmed}`, fileName: "reference.png" };
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if ((img.naturalWidth || img.width) > 0 && (img.naturalHeight || img.height) > 0) {
        resolve(img);
      } else {
        reject(new Error("Loaded image has zero dimensions."));
      }
    };
    img.onerror = () => reject(new Error("Failed to decode image."));
    img.src = src;
  });
}

export async function measureImageDimensions(src: string): Promise<{ width: number; height: number } | null> {
  if (typeof document === "undefined" || !src) return null;
  try {
    const img = await loadHtmlImage(src);
    return {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
    };
  } catch {
    return null;
  }
}

export async function prepareCloudflareReferenceImage(
  source: File | Blob | string,
  maxEdge = MAX_REF_EDGE
): Promise<PreparedCloudflareReference> {
  if (typeof document === "undefined") {
    throw new Error("Image preparation requires a browser canvas environment.");
  }

  const clampedMax = Math.max(64, Math.min(MAX_REF_EDGE, Math.floor(maxEdge)));
  const resolved = await resolveInputSourceToUrl(source);

  try {
    let img: HTMLImageElement;
    try {
      img = await loadHtmlImage(resolved.url);
    } catch (directErr) {
      if (resolved.url.startsWith("http://") || resolved.url.startsWith("https://")) {
        const proxiedUrl = resolveApiUrl(`/api/image/proxy?url=${encodeURIComponent(resolved.url)}`);
        img = await loadHtmlImage(proxiedUrl);
      } else {
        throw directErr;
      }
    }

    const originalWidth = img.naturalWidth || img.width;
    const originalHeight = img.naturalHeight || img.height;

    if (!originalWidth || !originalHeight) {
      throw new Error("Reference image has invalid dimensions.");
    }

    const needsResize = originalWidth > clampedMax || originalHeight > clampedMax;
    let targetWidth = originalWidth;
    let targetHeight = originalHeight;

    if (needsResize) {
      const scale = Math.min(clampedMax / originalWidth, clampedMax / originalHeight);
      targetWidth = Math.max(1, Math.floor(originalWidth * scale));
      targetHeight = Math.max(1, Math.floor(originalHeight * scale));
      if (targetWidth > clampedMax) targetWidth = clampedMax;
      if (targetHeight > clampedMax) targetHeight = clampedMax;
    }

    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Unable to initialize 2D canvas for image preparation.");
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

    // Export as PNG (or JPEG if source is opaque photo and larger than needed)
    const mimeType = "image/png";
    const dataUrl = canvas.toDataURL(mimeType);

    return {
      dataUrl,
      mimeType,
      width: targetWidth,
      height: targetHeight,
      originalWidth,
      originalHeight,
      wasResized: needsResize,
      fileName: resolved.fileName.replace(/\.[^.]+$/, "") + ".png",
    };
  } finally {
    resolved.revoke?.();
  }
}
