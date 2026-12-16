import * as THREE from "three";
import zlib from "zlib";
import type { ProceduralMaterialSpec, ProceduralTexturePattern, ThreeDQualityLevel } from "../types.js";
import { ensureBoxProjectedUVs } from "./astraGeometryBuilder.js";

/**
 * Tool 5: Astra Texture Studio
 * Synthesizes real PNG Base Color, Tangent-Space Normal, and Metallic-Roughness
 * PBR texture maps directly in Node.js (zero external cost), and guarantees UV mapping
 * across all mesh geometries.
 */

export interface MaterialPBRTextureBuffers {
  materialName: string;
  baseColorPng: Buffer;
  normalPng: Buffer;
  metallicRoughnessPng: Buffer;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  const crcVal = crc32(Buffer.concat([typeBuf, data]));
  crcBuf.writeUInt32BE(crcVal, 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

export function encodeRgbaPng(width: number, height: number, rgba: Uint8Array): Buffer {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter type None
    const srcStart = y * width * 4;
    raw.set(rgba.subarray(srcStart, srcStart + width * 4), rowStart + 1);
  }

  const compressed = zlib.deflateSync(raw, { level: 4 });
  return Buffer.concat([
    signature,
    makePngChunk("IHDR", ihdr),
    makePngChunk("IDAT", compressed),
    makePngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function hash2D(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function sampleHeightPattern(pattern: ProceduralTexturePattern, u: number, v: number, size: number): number {
  const x = u * size;
  const y = v * size;

  switch (pattern) {
    case "brushed_metal": {
      const streak = hash2D(Math.floor(x * 0.16), Math.floor(y)) * 0.45 + Math.sin(y * 1.1) * 0.25;
      const seam = u < 0.018 || u > 0.982 || Math.abs(v - 0.5) < 0.01 ? -0.14 : 0;
      return Math.max(0.15, Math.min(0.95, 0.52 + streak * 0.25 + seam));
    }
    case "anodized": {
      const micro = hash2D(Math.floor(x * 1.5), Math.floor(y * 1.5));
      return 0.48 + micro * 0.14;
    }
    case "wood_grain": {
      const rings = Math.sin((u * 14 + Math.sin(v * 6) * 0.8) * Math.PI) * 0.5 + 0.5;
      const pore = hash2D(Math.floor(x * 0.4), Math.floor(y * 2.0)) * 0.2;
      return rings * 0.75 + pore;
    }
    case "carbon_weave": {
      const cellX = Math.floor(u * 16) % 2;
      const cellY = Math.floor(v * 16) % 2;
      const diag = (cellX + cellY) % 2 === 0;
      const sub = diag ? Math.sin(u * 16 * Math.PI) : Math.sin(v * 16 * Math.PI);
      return 0.4 + sub * 0.35;
    }
    case "knurled": {
      const d1 = Math.abs(((u * 18 + v * 18) % 1) - 0.5);
      const d2 = Math.abs(((u * 18 - v * 18 + 20) % 1) - 0.5);
      return 0.35 + (d1 + d2) * 0.55;
    }
    case "stone_masonry": {
      const row = Math.floor(v * 6);
      const offset = (row % 2) * 0.5;
      const bx = (u * 4 + offset) % 1;
      const by = (v * 6) % 1;
      const isMortar = bx < 0.06 || by < 0.08;
      const speckle = hash2D(Math.floor(x), Math.floor(y)) * 0.35;
      return isMortar ? 0.15 : 0.65 + speckle;
    }
    case "leather":
    case "fabric": {
      const weave =
        pattern === "fabric"
          ? Math.sin(u * 48 * Math.PI) * 0.2 + Math.sin(v * 48 * Math.PI) * 0.2
          : hash2D(Math.floor(x * 0.6), Math.floor(y * 0.6)) * 0.45;
      return 0.45 + weave;
    }
    case "rubber_tread": {
      const halfMod = Math.abs(u - 0.5);
      const chevronPhase = (v * 10 + halfMod * 3.8) % 1;
      const lug = chevronPhase > 0.3 && chevronPhase < 0.72 && halfMod > 0.055;
      const micro = hash2D(Math.floor(x * 1.4), Math.floor(y * 1.4)) * 0.14;
      return lug ? 0.84 + micro : 0.16 + micro * 0.5;
    }
    case "car_paint_clearcoat": {
      const flake = hash2D(Math.floor(x * 2.0), Math.floor(y * 2.0)) * 0.09;
      return 0.58 + flake;
    }
    case "painted_metal": {
      const panelEdge = u < 0.02 || u > 0.98 || v < 0.02 || v > 0.98;
      const crossSeam = Math.abs(u - 0.5) < 0.012 || Math.abs(v - 0.5) < 0.012;
      const rivetCellU = Math.abs(((u * 12) % 1) - 0.5);
      const rivetCellV = Math.abs(((v * 12) % 1) - 0.5);
      const nearSeamEdge =
        (u > 0.035 && u < 0.065) ||
        (u > 0.935 && u < 0.965) ||
        (v > 0.035 && v < 0.065) ||
        (v > 0.935 && v < 0.965);
      const isRivet = nearSeamEdge && rivetCellU * rivetCellU + rivetCellV * rivetCellV < 0.04;
      const grain = Math.sin(u * 40) * Math.cos(v * 40) * 0.025 + hash2D(Math.floor(x), Math.floor(y)) * 0.06;
      if (panelEdge || crossSeam) return 0.22;
      if (isRivet) return 0.36;
      return 0.7 + grain;
    }
    case "glass_optic":
      return 0.5;
    case "matte_ceramic":
      return 0.52 + hash2D(Math.floor(x), Math.floor(y)) * 0.06;
    case "rustic_iron": {
      const pit = hash2D(Math.floor(x * 0.7), Math.floor(y * 0.7));
      return 0.35 + pit * 0.55;
    }
    default:
      return 0.5;
  }
}

function generateTextureSetForSpec(spec: ProceduralMaterialSpec, size = 128): {
  baseColorPng: Buffer;
  normalPng: Buffer;
  metallicRoughnessPng: Buffer;
} {
  const c = new THREE.Color(spec.colorHex || "#94a3b8");
  const baseR = Math.round(c.r * 255);
  const baseG = Math.round(c.g * 255);
  const baseB = Math.round(c.b * 255);
  const alphaByte = Math.round((spec.opacity ?? 1) * 255);

  const heightField = new Float32Array(size * size);
  const colorPixels = new Uint8Array(size * size * 4);
  const mrPixels = new Uint8Array(size * size * 4);
  const normalPixels = new Uint8Array(size * size * 4);

  const strength =
    spec.pattern === "glass_optic"
      ? 0.02
      : spec.pattern === "car_paint_clearcoat"
      ? 0.05
      : spec.pattern === "painted_metal" || spec.pattern === "matte_ceramic"
      ? 0.08
      : spec.pattern === "knurled" || spec.pattern === "stone_masonry" || spec.pattern === "rubber_tread"
      ? 0.28
      : 0.16;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const h = sampleHeightPattern(spec.pattern, u, v, size);
      const idx = y * size + x;
      heightField[idx] = h;

      const mod = 1 + (h - 0.5) * strength * 2.2;
      const p4 = idx * 4;
      colorPixels[p4] = Math.max(0, Math.min(255, Math.round(baseR * mod)));
      colorPixels[p4 + 1] = Math.max(0, Math.min(255, Math.round(baseG * mod)));
      colorPixels[p4 + 2] = Math.max(0, Math.min(255, Math.round(baseB * mod)));
      colorPixels[p4 + 3] = alphaByte;

      const roughLocal = Math.max(0.04, Math.min(1.0, spec.roughness + (0.5 - h) * 0.18));
      const metalLocal = Math.max(0.0, Math.min(1.0, spec.metalness));
      const aoByte = Math.max(185, Math.min(255, Math.round(215 + h * 40)));
      mrPixels[p4] = aoByte; // R (AO modulation)
      mrPixels[p4 + 1] = Math.round(roughLocal * 255); // G = roughness
      mrPixels[p4 + 2] = Math.round(metalLocal * 255); // B = metalness
      mrPixels[p4 + 3] = 255;
    }
  }

  const bumpScale =
    spec.pattern === "glass_optic" || spec.pattern === "car_paint_clearcoat"
      ? 0.2
      : spec.pattern === "knurled" || spec.pattern === "stone_masonry" || spec.pattern === "rubber_tread"
      ? 3.2
      : 1.6;
  for (let y = 0; y < size; y++) {
    const yPrev = (y - 1 + size) % size;
    const yNext = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xPrev = (x - 1 + size) % size;
      const xNext = (x + 1) % size;
      const dx = (heightField[y * size + xNext] - heightField[y * size + xPrev]) * bumpScale;
      const dy = (heightField[yNext * size + x] - heightField[yPrev * size + x]) * bumpScale;
      const nx = -dx;
      const ny = -dy;
      const nz = 1.0;
      const invLen = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      const p4 = (y * size + x) * 4;
      normalPixels[p4] = Math.round(((nx * invLen) * 0.5 + 0.5) * 255);
      normalPixels[p4 + 1] = Math.round(((ny * invLen) * 0.5 + 0.5) * 255);
      normalPixels[p4 + 2] = Math.round(((nz * invLen) * 0.5 + 0.5) * 255);
      normalPixels[p4 + 3] = 255;
    }
  }

  return {
    baseColorPng: encodeRgbaPng(size, size, colorPixels),
    normalPng: encodeRgbaPng(size, size, normalPixels),
    metallicRoughnessPng: encodeRgbaPng(size, size, mrPixels),
  };
}

export function generateTexturePreviewDataUris(
  spec: ProceduralMaterialSpec,
  size: 128 | 256 = 256
): {
  pattern: ProceduralTexturePattern;
  resolution: number;
  baseColorDataUri: string;
  normalDataUri: string;
  metallicRoughnessDataUri: string;
} {
  const pngs = generateTextureSetForSpec(spec, size);
  return {
    pattern: spec.pattern,
    resolution: size,
    baseColorDataUri: `data:image/png;base64,${pngs.baseColorPng.toString("base64")}`,
    normalDataUri: `data:image/png;base64,${pngs.normalPng.toString("base64")}`,
    metallicRoughnessDataUri: `data:image/png;base64,${pngs.metallicRoughnessPng.toString("base64")}`,
  };
}

/**
 * Tool 5: Applies UV guarantee + synthesizes procedural PBR texture maps (128px standard, 256px high/ultra)
 * directly in Node.js so GLB/GLTF exports carry real baseColor, normal, and metallicRoughness textures.
 */
export function runAstraTextureStudio(
  root: THREE.Group,
  quality: ThreeDQualityLevel = "standard"
): Map<string, MaterialPBRTextureBuffers> {
  const texturesByMaterialUuid = new Map<string, MaterialPBRTextureBuffers>();
  const mapResolution = quality === "high" || quality === "ultra" ? 256 : 128;

  root.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) {
      ensureBoxProjectedUVs(mesh.geometry);
    }
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (!mat || texturesByMaterialUuid.has(mat.uuid)) continue;
      const stdMat = mat as THREE.MeshStandardMaterial;
      const spec: ProceduralMaterialSpec = stdMat.userData?.astraMaterialSpec || {
        id: mat.name || mat.uuid,
        name: mat.name || "PBRMaterial",
        colorHex: stdMat.color ? `#${stdMat.color.getHexString()}` : "#94a3b8",
        roughness: typeof stdMat.roughness === "number" ? stdMat.roughness : 0.45,
        metalness: typeof stdMat.metalness === "number" ? stdMat.metalness : 0.2,
        opacity: typeof stdMat.opacity === "number" ? stdMat.opacity : 1.0,
        pattern: (stdMat.userData?.astraPattern as ProceduralTexturePattern) || "painted_metal",
      };

      const pngs = generateTextureSetForSpec(spec, mapResolution);
      texturesByMaterialUuid.set(mat.uuid, {
        materialName: spec.name,
        ...pngs,
      });
    }
  });

  return texturesByMaterialUuid;
}
