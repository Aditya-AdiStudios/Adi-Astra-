import net from "net";
import type { ThreeDFileFormat } from "./types.js";

export const MAX_REFERENCE_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_3D_BINARY_BYTES = 95 * 1024 * 1024; // 95 MB (within 100 MB Supabase bucket limit)

export interface ValidatedReferenceImage {
  buffer: Buffer;
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  extension: "jpg" | "png" | "webp";
  size: number;
  dataUri: string;
}

export interface ValidatedMeshResult {
  valid: boolean;
  format: ThreeDFileFormat;
  mimeType: string;
  byteLength: number;
  vertexCount?: number;
  meshCount?: number;
  hasTextures?: boolean;
  reason?: string;
}

/**
 * Validates uploaded reference images strictly via binary magic bytes (JPG, PNG, WEBP).
 */
export function validateReferenceImageInput(input: {
  base64OrDataUri: string;
  declaredMimeType?: string;
}): ValidatedReferenceImage {
  const raw = String(input.base64OrDataUri || "").trim();
  if (!raw) {
    throw new Error("Reference image payload is empty.");
  }

  let base64Part = raw;
  const dataUriMatch = raw.match(/^data:([^;]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (dataUriMatch) {
    const uriMime = dataUriMatch[1].toLowerCase().trim();
    if (uriMime.includes("svg")) {
      throw new Error("SVG files are not supported as 3D reference images. Upload a JPG, PNG, or WEBP image.");
    }
    base64Part = dataUriMatch[2].replace(/\s+/g, "");
  } else if (raw.startsWith("data:")) {
    throw new Error("Invalid image data URI format. Please upload a valid JPG, PNG, or WEBP image.");
  }

  const buffer = Buffer.from(base64Part, "base64");
  if (!buffer.length) {
    throw new Error("Uploaded image decoded to 0 bytes.");
  }
  if (buffer.length > MAX_REFERENCE_IMAGE_BYTES) {
    throw new Error(`Reference image exceeds 10 MB limit (${(buffer.length / (1024 * 1024)).toFixed(1)} MB).`);
  }

  let detectedMime: "image/jpeg" | "image/png" | "image/webp" | null = null;
  let extension: "jpg" | "png" | "webp" = "png";

  // JPEG: FF D8 FF
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    detectedMime = "image/jpeg";
    extension = "jpg";
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  else if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    detectedMime = "image/png";
    extension = "png";
  }
  // WEBP: RIFF....WEBP
  else if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    detectedMime = "image/webp";
    extension = "webp";
  }

  if (!detectedMime) {
    throw new Error("Unsupported or corrupted image file. Only genuine JPG, PNG, and WEBP images are accepted.");
  }

  return {
    buffer,
    mimeType: detectedMime,
    extension,
    size: buffer.length,
    dataUri: `data:${detectedMime};base64,${buffer.toString("base64")}`,
  };
}

export function getMimeTypeFor3DFormat(format: ThreeDFileFormat): string {
  switch (format) {
    case "glb":
      return "model/gltf-binary";
    case "gltf":
      return "model/gltf+json";
    case "obj":
      return "text/plain";
    case "stl":
      return "model/stl";
    case "fbx":
      return "application/octet-stream";
    case "ply":
      return "application/octet-stream";
    default:
      return "application/octet-stream";
  }
}

export function inferFormatFromUrlOrContentType(
  url?: string,
  contentType?: string,
  fallback: ThreeDFileFormat = "glb"
): ThreeDFileFormat {
  const cleanUrl = (url || "").split("?")[0].split("#")[0].toLowerCase();
  if (cleanUrl.endsWith(".glb")) return "glb";
  if (cleanUrl.endsWith(".gltf")) return "gltf";
  if (cleanUrl.endsWith(".obj")) return "obj";
  if (cleanUrl.endsWith(".stl")) return "stl";
  if (cleanUrl.endsWith(".fbx")) return "fbx";
  if (cleanUrl.endsWith(".ply")) return "ply";

  const ct = (contentType || "").toLowerCase();
  if (ct.includes("gltf-binary")) return "glb";
  if (ct.includes("gltf+json")) return "gltf";
  if (ct.includes("model/obj")) return "obj";
  if (ct.includes("model/stl")) return "stl";
  return fallback;
}

/**
 * Validates downloaded 3D binary content to guarantee real, non-empty mesh data
 * and rejects HTML error pages, empty payloads, or corrupted archives.
 */
export function validateThreeDBinary(
  buffer: Buffer,
  expectedFormat: ThreeDFileFormat
): ValidatedMeshResult {
  if (!buffer || buffer.length === 0) {
    return { valid: false, format: expectedFormat, mimeType: getMimeTypeFor3DFormat(expectedFormat), byteLength: 0, reason: "Downloaded 3D file is empty (0 bytes)." };
  }
  if (buffer.length > MAX_3D_BINARY_BYTES) {
    return { valid: false, format: expectedFormat, mimeType: getMimeTypeFor3DFormat(expectedFormat), byteLength: buffer.length, reason: "3D asset exceeds maximum supported storage size (95 MB)." };
  }

  // Reject disguised HTML/JSON error pages early
  const headText = buffer.subarray(0, Math.min(256, buffer.length)).toString("utf8").trimStart();
  if (headText.startsWith("<!DOCTYPE") || headText.startsWith("<html") || headText.startsWith("<HTML")) {
    return { valid: false, format: expectedFormat, mimeType: getMimeTypeFor3DFormat(expectedFormat), byteLength: buffer.length, reason: "Provider returned an HTML error page instead of a 3D model file." };
  }

  // 1. Check GLB magic header ("glTF", version 2, JSON chunk)
  if (buffer.length >= 28 && buffer.readUInt32LE(0) === 0x46546c67) {
    const version = buffer.readUInt32LE(4);
    const totalLength = buffer.readUInt32LE(8);
    if (version !== 2 || totalLength < 28 || totalLength > buffer.length + 16) {
      return { valid: false, format: "glb", mimeType: "model/gltf-binary", byteLength: buffer.length, reason: "Invalid or truncated GLB v2 container header." };
    }
    const chunk0Len = buffer.readUInt32LE(12);
    const chunk0Type = buffer.readUInt32LE(16);
    if (chunk0Type !== 0x4e4f534a || 20 + chunk0Len > buffer.length) {
      return { valid: false, format: "glb", mimeType: "model/gltf-binary", byteLength: buffer.length, reason: "Missing or truncated GLB JSON chunk." };
    }
    try {
      const jsonStr = buffer.subarray(20, 20 + chunk0Len).toString("utf8");
      const gltf = JSON.parse(jsonStr);
      const meshes = Array.isArray(gltf?.meshes) ? gltf.meshes : [];
      const accessors = Array.isArray(gltf?.accessors) ? gltf.accessors : [];
      if (meshes.length === 0 || accessors.length === 0) {
        return { valid: false, format: "glb", mimeType: "model/gltf-binary", byteLength: buffer.length, reason: "GLB file contains no meshes or geometry accessors." };
      }

      let vertexCount = 0;
      for (const m of meshes) {
        for (const p of m?.primitives || []) {
          const posAccIdx = p?.attributes?.POSITION;
          if (typeof posAccIdx === "number" && accessors[posAccIdx]?.count) {
            vertexCount += Number(accessors[posAccIdx].count) || 0;
          }
        }
      }
      if (vertexCount < 4) {
        return { valid: false, format: "glb", mimeType: "model/gltf-binary", byteLength: buffer.length, reason: "GLB geometry contains insufficient vertices." };
      }
      const hasTextures = Boolean((gltf?.textures && gltf.textures.length > 0) || (gltf?.images && gltf.images.length > 0));
      return {
        valid: true,
        format: "glb",
        mimeType: "model/gltf-binary",
        byteLength: buffer.length,
        meshCount: meshes.length,
        vertexCount,
        hasTextures,
      };
    } catch (err: any) {
      return { valid: false, format: "glb", mimeType: "model/gltf-binary", byteLength: buffer.length, reason: `Malformed GLB JSON payload: ${err?.message || "parse error"}` };
    }
  }

  // 2. Check GLTF JSON
  if (expectedFormat === "gltf" || headText.startsWith("{")) {
    try {
      const parsed = JSON.parse(buffer.toString("utf8"));
      if (parsed?.asset?.version && Array.isArray(parsed?.meshes) && parsed.meshes.length > 0) {
        return {
          valid: true,
          format: "gltf",
          mimeType: "model/gltf+json",
          byteLength: buffer.length,
          meshCount: parsed.meshes.length,
        };
      }
    } catch {
      // Not valid JSON
    }
    if (expectedFormat === "gltf") {
      return { valid: false, format: "gltf", mimeType: "model/gltf+json", byteLength: buffer.length, reason: "GLTF file is missing valid asset/meshes JSON structure." };
    }
  }

  // 3. Check FBX
  if (expectedFormat === "fbx" || buffer.subarray(0, 18).toString("ascii") === "Kaydara FBX Binary") {
    const isBinaryFbx = buffer.subarray(0, 18).toString("ascii") === "Kaydara FBX Binary";
    const isAsciiFbx = headText.includes("; FBX") || headText.includes("FBXHeaderExtension");
    if (isBinaryFbx || isAsciiFbx) {
      return { valid: true, format: "fbx", mimeType: "application/octet-stream", byteLength: buffer.length };
    }
    return { valid: false, format: "fbx", mimeType: "application/octet-stream", byteLength: buffer.length, reason: "Invalid FBX header signature." };
  }

  // 4. Check OBJ (scan line-aligned chunks so large first meshes >512KB still reach their face block)
  if (expectedFormat === "obj") {
    let hasVertices = false;
    let hasFaces = false;
    const chunkSize = 512 * 1024;
    let offset = 0;
    while (offset < buffer.length && !(hasVertices && hasFaces)) {
      let end = Math.min(buffer.length, offset + chunkSize);
      if (end < buffer.length) {
        const nextNl = buffer.indexOf(0x0a, end);
        end = nextNl !== -1 ? nextNl + 1 : buffer.length;
      }
      const chunkText = buffer.toString("utf8", offset, end);
      if (!hasVertices && /^v\s+[-+]?(?:\d|\.)/m.test(chunkText)) {
        hasVertices = true;
      }
      if (!hasFaces && /^f\s+\d/m.test(chunkText)) {
        hasFaces = true;
      }
      offset = end;
    }
    if (hasVertices && hasFaces) {
      return { valid: true, format: "obj", mimeType: "text/plain", byteLength: buffer.length };
    }
    return { valid: false, format: "obj", mimeType: "text/plain", byteLength: buffer.length, reason: "OBJ file does not contain valid vertex/face geometry." };
  }

  // 5. Check STL
  if (expectedFormat === "stl") {
    if (headText.toLowerCase().startsWith("solid") && buffer.toString("utf8", 0, Math.min(buffer.length, 4096)).includes("facet normal")) {
      return { valid: true, format: "stl", mimeType: "model/stl", byteLength: buffer.length };
    }
    if (buffer.length >= 84) {
      const triCount = buffer.readUInt32LE(80);
      if (triCount > 0 && buffer.length >= 84 + triCount * 50) {
        return { valid: true, format: "stl", mimeType: "model/stl", byteLength: buffer.length, vertexCount: triCount * 3 };
      }
    }
    return { valid: false, format: "stl", mimeType: "model/stl", byteLength: buffer.length, reason: "STL file is corrupted or contains zero triangles." };
  }

  // 6. Check PLY
  if (expectedFormat === "ply") {
    if (headText.startsWith("ply") && headText.includes("element vertex")) {
      return { valid: true, format: "ply", mimeType: "application/octet-stream", byteLength: buffer.length };
    }
    return { valid: false, format: "ply", mimeType: "application/octet-stream", byteLength: buffer.length, reason: "Invalid PLY header." };
  }

  return {
    valid: false,
    format: expectedFormat,
    mimeType: getMimeTypeFor3DFormat(expectedFormat),
    byteLength: buffer.length,
    reason: `Unrecognized or unsupported 3D mesh format (${expectedFormat}).`,
  };
}

function isPrivateOrLinkLocalIPv4(ip: string): boolean {
  const parts = ip.split(".").map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // Cloud metadata / link-local
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // Multicast / reserved
  return false;
}

function isPrivateOrLinkLocalHost(hostname: string, allowLocalTestLoopback: boolean): boolean {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase().trim();
  if (!host) return true;

  if (allowLocalTestLoopback && (host === "127.0.0.1" || host === "localhost")) {
    return false;
  }

  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "::1" ||
    host === "::" ||
    host === "0.0.0.0"
  ) {
    return true;
  }

  const ipType = net.isIP(host);
  if (ipType === 4) {
    return isPrivateOrLinkLocalIPv4(host);
  }
  if (ipType === 6) {
    const lower = host.toLowerCase();
    if (lower.startsWith("::ffff:")) {
      const mapped = lower.slice(7);
      if (net.isIP(mapped) === 4) {
        if (allowLocalTestLoopback && mapped === "127.0.0.1") return false;
        return isPrivateOrLinkLocalIPv4(mapped);
      }
    }
    // Block ULA fc00::/7, link-local fe80::/10, multicast ff00::/8
    if (/^(fc|fd|fe8|fe9|fea|feb|ff)/i.test(lower)) return true;
    return false;
  }

  return false;
}

/**
 * Validates external 3D asset / API URLs against SSRF:
 * - Enforces HTTPS (or HTTP loopback strictly when ADI_3D_ALLOW_LOCAL_TEST_URLS === "true").
 * - Rejects embedded URL credentials and private/link-local/metadata IP ranges.
 */
export function assertSafeExternalAssetUrl(rawUrl: string): URL {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) {
    throw new Error("External 3D asset URL is empty.");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Invalid external 3D asset URL.");
  }

  if (parsed.username || parsed.password) {
    throw new Error("External 3D asset URL must not contain embedded credentials.");
  }

  const allowLocalTest = process.env.ADI_3D_ALLOW_LOCAL_TEST_URLS === "true";
  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();

  if (parsed.protocol === "https:") {
    // Allowed unless private/link-local
  } else if (parsed.protocol === "http:" && allowLocalTest && (host === "127.0.0.1" || host === "localhost")) {
    // Allowed strictly for isolated local test harness
  } else {
    throw new Error(`Unsupported or insecure 3D asset URL protocol: ${parsed.protocol}`);
  }

  if (isPrivateOrLinkLocalHost(parsed.hostname, allowLocalTest)) {
    throw new Error(`Blocked unsafe private or link-local 3D asset host: ${parsed.hostname}`);
  }

  return parsed;
}

