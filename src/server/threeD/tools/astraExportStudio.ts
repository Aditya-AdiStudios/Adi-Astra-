import * as THREE from "three";
import { validateThreeDBinary } from "../meshValidation.js";
import type { ThreeDFileFormat } from "../types.js";
import type { MaterialPBRTextureBuffers } from "./astraTextureStudio.js";

/**
 * Tool 9: Astra Export Studio
 * Pure Node.js binary GLB 2.0, GLTF 2.0 JSON, Wavefront OBJ, and Binary STL serializer,
 * plus on-demand GLB -> OBJ / STL / GLTF converter so every stored model can be downloaded
 * in all requested CAD/3D interchange formats.
 */

function pad4(buf: Buffer, padByte = 0x00): Buffer {
  const rem = buf.length % 4;
  if (rem === 0) return buf;
  return Buffer.concat([buf, Buffer.alloc(4 - rem, padByte)]);
}

function getWorldTransformedAttributes(mesh: THREE.Mesh): {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
  minPos: [number, number, number];
  maxPos: [number, number, number];
} | null {
  const geo = mesh.geometry;
  if (!geo || !geo.attributes?.position) return null;

  const posAttr = geo.attributes.position;
  if (!geo.attributes.normal) geo.computeVertexNormals();
  const normAttr = geo.attributes.normal;
  const uvAttr = geo.attributes.uv;

  const count = posAttr.count;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  for (let i = 0; i < count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;

    const nx = normAttr ? normAttr.getX(i) : 0;
    const ny = normAttr ? normAttr.getY(i) : 1;
    const nz = normAttr ? normAttr.getZ(i) : 0;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    normals[i * 3] = nx / nLen;
    normals[i * 3 + 1] = ny / nLen;
    normals[i * 3 + 2] = nz / nLen;

    uvs[i * 2] = uvAttr ? uvAttr.getX(i) : 0;
    uvs[i * 2 + 1] = uvAttr ? uvAttr.getY(i) : 0;
  }

  let indices: Uint32Array;
  if (geo.index) {
    const src = geo.index.array;
    indices = new Uint32Array(src.length);
    for (let i = 0; i < src.length; i++) indices[i] = src[i];
  } else {
    indices = new Uint32Array(count);
    for (let i = 0; i < count; i++) indices[i] = i;
  }

  return {
    positions,
    normals,
    uvs,
    indices,
    minPos: [minX, minY, minZ],
    maxPos: [maxX, maxY, maxZ],
  };
}

interface BuiltGltfDocument {
  json: Record<string, any>;
  binBuffer: Buffer;
}

function buildGltf2Document(
  root: THREE.Group,
  textureSets?: Map<string, MaterialPBRTextureBuffers>,
  embedBinAsDataUri = false
): BuiltGltfDocument {
  root.updateMatrixWorld(true);

  const binChunks: Buffer[] = [];
  let binOffset = 0;

  const appendBin = (raw: Buffer): { byteOffset: number; byteLength: number } => {
    const aligned = pad4(raw, 0x00);
    const offset = binOffset;
    binChunks.push(aligned);
    binOffset += aligned.length;
    return { byteOffset: offset, byteLength: raw.length };
  };

  const bufferViews: any[] = [];
  const accessors: any[] = [];
  const images: any[] = [];
  const textures: any[] = [];
  const samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }];
  const materials: any[] = [];
  const matIndexByUuid = new Map<string, number>();

  const registerMaterial = (mat?: THREE.Material | null): number => {
    const key = mat?.uuid || "__default";
    if (matIndexByUuid.has(key)) return matIndexByUuid.get(key)!;

    const std = (mat as THREE.MeshStandardMaterial | undefined) || null;
    const color = std?.color ? [std.color.r, std.color.g, std.color.b, std.opacity ?? 1] : [0.7, 0.75, 0.8, 1];
    const pbr: Record<string, any> = {
      baseColorFactor: color.map((v) => Number(v.toFixed(4))),
      roughnessFactor: Number((std?.roughness ?? 0.45).toFixed(3)),
      metallicFactor: Number((std?.metalness ?? 0.25).toFixed(3)),
    };

    const gltfMat: Record<string, any> = {
      name: std?.name || "AdiPBRMaterial",
      pbrMetallicRoughness: pbr,
      doubleSided: std?.side === THREE.DoubleSide,
    };

    if (std?.transparent || (std?.opacity !== undefined && std.opacity < 0.98)) {
      gltfMat.alphaMode = "BLEND";
    }

    if (std?.emissive && (std.emissiveIntensity ?? 0) > 0) {
      const ei = std.emissiveIntensity;
      gltfMat.emissiveFactor = [
        Number(Math.min(1, std.emissive.r * ei).toFixed(4)),
        Number(Math.min(1, std.emissive.g * ei).toFixed(4)),
        Number(Math.min(1, std.emissive.b * ei).toFixed(4)),
      ];
    }

    const texBuf = mat ? textureSets?.get(mat.uuid) : undefined;
    if (texBuf) {
      const addPngTexture = (pngBuf: Buffer, label: string): number => {
        const bv = appendBin(pngBuf);
        const bvIdx = bufferViews.length;
        bufferViews.push({ buffer: 0, byteOffset: bv.byteOffset, byteLength: bv.byteLength });
        const imgIdx = images.length;
        images.push({ name: label, bufferView: bvIdx, mimeType: "image/png" });
        const texIdx = textures.length;
        textures.push({ sampler: 0, source: imgIdx });
        return texIdx;
      };

      if (texBuf.baseColorPng && texBuf.baseColorPng.length > 0) {
        const baseTexIdx = addPngTexture(texBuf.baseColorPng, `${gltfMat.name}_baseColor`);
        pbr.baseColorTexture = { index: baseTexIdx };
        pbr.baseColorFactor = [1, 1, 1, Number((std?.opacity ?? 1).toFixed(3))];
      }
      if (texBuf.metallicRoughnessPng && texBuf.metallicRoughnessPng.length > 0) {
        const mrTexIdx = addPngTexture(texBuf.metallicRoughnessPng, `${gltfMat.name}_metallicRoughness`);
        pbr.metallicRoughnessTexture = { index: mrTexIdx };
        gltfMat.occlusionTexture = { index: mrTexIdx, strength: 0.65 };
        pbr.roughnessFactor = 1.0;
        pbr.metallicFactor = 1.0;
      }
      if (texBuf.normalPng && texBuf.normalPng.length > 0) {
        const normTexIdx = addPngTexture(texBuf.normalPng, `${gltfMat.name}_normal`);
        gltfMat.normalTexture = { index: normTexIdx, scale: 0.85 };
      }
    }

    const matIdx = materials.length;
    materials.push(gltfMat);
    matIndexByUuid.set(key, matIdx);
    return matIdx;
  };

  const meshesJson: any[] = [];
  const nodes: any[] = [];
  const nodeIndexByUuid = new Map<string, number>();

  const registerGeometryMesh = (mesh: THREE.Mesh): number | undefined => {
    const attrs = getWorldTransformedAttributes(mesh);
    if (!attrs) return undefined;

    const posBuf = Buffer.from(attrs.positions.buffer, attrs.positions.byteOffset, attrs.positions.byteLength);
    const normBuf = Buffer.from(attrs.normals.buffer, attrs.normals.byteOffset, attrs.normals.byteLength);
    const uvBuf = Buffer.from(attrs.uvs.buffer, attrs.uvs.byteOffset, attrs.uvs.byteLength);
    const idxBuf = Buffer.from(attrs.indices.buffer, attrs.indices.byteOffset, attrs.indices.byteLength);

    const posSlice = appendBin(posBuf);
    const posBv = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset: posSlice.byteOffset, byteLength: posSlice.byteLength, target: 34962 });

    const normSlice = appendBin(normBuf);
    const normBv = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset: normSlice.byteOffset, byteLength: normSlice.byteLength, target: 34962 });

    const uvSlice = appendBin(uvBuf);
    const uvBv = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset: uvSlice.byteOffset, byteLength: uvSlice.byteLength, target: 34962 });

    const idxSlice = appendBin(idxBuf);
    const idxBv = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset: idxSlice.byteOffset, byteLength: idxSlice.byteLength, target: 34963 });

    const vCount = attrs.positions.length / 3;

    const posAcc = accessors.length;
    accessors.push({
      bufferView: posBv,
      componentType: 5126,
      count: vCount,
      type: "VEC3",
      min: attrs.minPos.map((n) => Number(n.toFixed(6))),
      max: attrs.maxPos.map((n) => Number(n.toFixed(6))),
    });

    const normAcc = accessors.length;
    accessors.push({ bufferView: normBv, componentType: 5126, count: vCount, type: "VEC3" });

    const uvAcc = accessors.length;
    accessors.push({ bufferView: uvBv, componentType: 5126, count: vCount, type: "VEC2" });

    const idxAcc = accessors.length;
    accessors.push({ bufferView: idxBv, componentType: 5125, count: attrs.indices.length, type: "SCALAR" });

    const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    const matIdx = registerMaterial(mat);

    const meshIdx = meshesJson.length;
    meshesJson.push({
      name: mesh.name || `Component_${meshIdx + 1}`,
      primitives: [
        {
          attributes: { POSITION: posAcc, NORMAL: normAcc, TEXCOORD_0: uvAcc },
          indices: idxAcc,
          material: matIdx,
          mode: 4,
        },
      ],
    });
    return meshIdx;
  };

  const emitObjectNode = (obj: THREE.Object3D, isRoot: boolean): number => {
    const nodeIdx = nodes.length;
    nodeIndexByUuid.set(obj.uuid, nodeIdx);
    const nodeObj: Record<string, any> = {
      name: obj.name || (isRoot ? "AdiAstra3DUltraAsset" : `Node_${nodeIdx}`),
    };

    if (!isRoot) {
      const q = obj.quaternion;
      nodeObj.translation = [
        Number(obj.position.x.toFixed(5)),
        Number(obj.position.y.toFixed(5)),
        Number(obj.position.z.toFixed(5)),
      ];
      nodeObj.rotation = [
        Number(q.x.toFixed(6)),
        Number(q.y.toFixed(6)),
        Number(q.z.toFixed(6)),
        Number(q.w.toFixed(6)),
      ];
      nodeObj.scale = [
        Number(obj.scale.x.toFixed(5)),
        Number(obj.scale.y.toFixed(5)),
        Number(obj.scale.z.toFixed(5)),
      ];
    }

    if ((obj as THREE.Mesh).isMesh) {
      const meshIdx = registerGeometryMesh(obj as THREE.Mesh);
      if (typeof meshIdx === "number") {
        nodeObj.mesh = meshIdx;
      }
    }

    nodes.push(nodeObj);

    const childrenIndices: number[] = [];
    for (const child of obj.children) {
      childrenIndices.push(emitObjectNode(child, false));
    }
    if (childrenIndices.length > 0 || isRoot) {
      nodeObj.children = childrenIndices;
    }

    return nodeIdx;
  };

  emitObjectNode(root, true);

  const binBuffer = Buffer.concat(binChunks);
  const bufferObj: Record<string, any> = { byteLength: binBuffer.length };
  if (embedBinAsDataUri) {
    bufferObj.uri = `data:application/octet-stream;base64,${binBuffer.toString("base64")}`;
  }

  const json: Record<string, any> = {
    asset: {
      version: "2.0",
      generator: "Adi Astra 3D Ultra Export Studio",
    },
    scene: 0,
    scenes: [{ name: "Scene", nodes: [0] }],
    nodes,
    meshes: meshesJson,
    materials,
    buffers: [bufferObj],
    bufferViews,
    accessors,
  };

  if (images.length > 0) json.images = images;
  if (textures.length > 0) {
    json.textures = textures;
    json.samplers = samplers;
  }

  return { json, binBuffer };
}

export function exportGroupToGLB(
  root: THREE.Group,
  textureSets?: Map<string, MaterialPBRTextureBuffers>
): Buffer {
  const { json, binBuffer } = buildGltf2Document(root, textureSets, false);
  const jsonBuf = pad4(Buffer.from(JSON.stringify(json), "utf8"), 0x20);
  const binPadded = pad4(binBuffer, 0x00);

  const totalLength = 12 + 8 + jsonBuf.length + 8 + binPadded.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // glTF
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLength, 8);

  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonBuf.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4); // JSON

  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binPadded.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4); // BIN

  const out = Buffer.concat([header, jsonHeader, jsonBuf, binHeader, binPadded]);
  const check = validateThreeDBinary(out, "glb");
  if (!check.valid) {
    throw new Error(check.reason || "Exported GLB failed binary validation.");
  }
  return out;
}

export function exportGroupToGLTF(
  root: THREE.Group,
  textureSets?: Map<string, MaterialPBRTextureBuffers>
): Buffer {
  const { json } = buildGltf2Document(root, textureSets, true);
  return Buffer.from(JSON.stringify(json, null, 2), "utf8");
}

export function exportGroupToOBJ(root: THREE.Group): Buffer {
  root.updateMatrixWorld(true);
  const lines: string[] = [
    "# Adi Astra 3D Ultra Export Studio",
    `# Object: ${root.name || "AdiAsset"}`,
  ];
  let vertexOffset = 1;
  let uvOffset = 1;
  let normOffset = 1;

  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const normalMatrix = new THREE.Matrix3();

  root.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    const geo = mesh.geometry;
    if (!geo?.attributes?.position) return;

    if (!geo.attributes.normal) geo.computeVertexNormals();
    const pos = geo.attributes.position;
    const norm = geo.attributes.normal;
    const uv = geo.attributes.uv;

    lines.push(`o ${(mesh.name || "Component").replace(/\s+/g, "_")}`);
    normalMatrix.getNormalMatrix(mesh.matrixWorld);

    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      lines.push(`v ${v.x.toFixed(5)} ${v.y.toFixed(5)} ${v.z.toFixed(5)}`);
    }
    if (uv) {
      for (let i = 0; i < uv.count; i++) {
        lines.push(`vt ${uv.getX(i).toFixed(5)} ${uv.getY(i).toFixed(5)}`);
      }
    }
    for (let i = 0; i < norm.count; i++) {
      n.fromBufferAttribute(norm, i).applyMatrix3(normalMatrix).normalize();
      lines.push(`vn ${n.x.toFixed(5)} ${n.y.toFixed(5)} ${n.z.toFixed(5)}`);
    }

    const idx = geo.index;
    const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
    for (let t = 0; t < triCount; t++) {
      const i0 = (idx ? idx.getX(t * 3) : t * 3);
      const i1 = (idx ? idx.getX(t * 3 + 1) : t * 3 + 1);
      const i2 = (idx ? idx.getX(t * 3 + 2) : t * 3 + 2);
      const aV = i0 + vertexOffset;
      const bV = i1 + vertexOffset;
      const cV = i2 + vertexOffset;
      const aN = i0 + normOffset;
      const bN = i1 + normOffset;
      const cN = i2 + normOffset;
      if (uv) {
        const aT = i0 + uvOffset;
        const bT = i1 + uvOffset;
        const cT = i2 + uvOffset;
        lines.push(`f ${aV}/${aT}/${aN} ${bV}/${bT}/${bN} ${cV}/${cT}/${cN}`);
      } else {
        lines.push(`f ${aV}//${aN} ${bV}//${bN} ${cV}//${cN}`);
      }
    }

    vertexOffset += pos.count;
    normOffset += norm.count;
    if (uv) uvOffset += uv.count;
  });

  return Buffer.from(lines.join("\n"), "utf8");
}

export function exportGroupToSTL(root: THREE.Group): Buffer {
  root.updateMatrixWorld(true);
  const triangles: Array<[THREE.Vector3, THREE.Vector3, THREE.Vector3]> = [];

  root.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    const pos = mesh.geometry?.attributes?.position;
    if (!pos) return;
    const idx = mesh.geometry.index;
    const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
    for (let t = 0; t < triCount; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      triangles.push([
        new THREE.Vector3().fromBufferAttribute(pos, i0).applyMatrix4(mesh.matrixWorld),
        new THREE.Vector3().fromBufferAttribute(pos, i1).applyMatrix4(mesh.matrixWorld),
        new THREE.Vector3().fromBufferAttribute(pos, i2).applyMatrix4(mesh.matrixWorld),
      ]);
    }
  });

  const out = Buffer.alloc(84 + triangles.length * 50);
  out.write("Adi Astra 3D Ultra Binary STL", 0, "ascii");
  out.writeUInt32LE(triangles.length, 80);

  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const faceNorm = new THREE.Vector3();

  let offset = 84;
  for (const [va, vb, vc] of triangles) {
    ab.subVectors(vb, va);
    ac.subVectors(vc, va);
    faceNorm.crossVectors(ab, ac).normalize();
    out.writeFloatLE(faceNorm.x, offset);
    out.writeFloatLE(faceNorm.y, offset + 4);
    out.writeFloatLE(faceNorm.z, offset + 8);
    out.writeFloatLE(va.x, offset + 12);
    out.writeFloatLE(va.y, offset + 16);
    out.writeFloatLE(va.z, offset + 20);
    out.writeFloatLE(vb.x, offset + 24);
    out.writeFloatLE(vb.y, offset + 28);
    out.writeFloatLE(vb.z, offset + 32);
    out.writeFloatLE(vc.x, offset + 36);
    out.writeFloatLE(vc.y, offset + 40);
    out.writeFloatLE(vc.z, offset + 44);
    out.writeUInt16LE(0, offset + 48);
    offset += 50;
  }

  return out;
}

/**
 * Pure-Node GLB 2.0 parser -> reconstructs a THREE.Group preserving node hierarchy & material colors.
 */
export function parseGlbBufferToGroup(glbBuffer: Buffer): {
  group: THREE.Group;
  gltf: any;
  binChunk: Buffer;
  extractedTextures: Map<string, MaterialPBRTextureBuffers>;
} {
  if (glbBuffer.length < 28 || glbBuffer.readUInt32LE(0) !== 0x46546c67) {
    throw new Error("Source asset is not a binary GLB container; download in original format instead.");
  }

  const chunk0Len = glbBuffer.readUInt32LE(12);
  const chunk0Type = glbBuffer.readUInt32LE(16);
  if (chunk0Type !== 0x4e4f534a) {
    throw new Error("Invalid GLB JSON chunk.");
  }

  const gltf = JSON.parse(glbBuffer.subarray(20, 20 + chunk0Len).toString("utf8"));
  const binOffset = 20 + chunk0Len;
  let binChunk: Buffer = Buffer.alloc(0);
  if (binOffset + 8 <= glbBuffer.length) {
    const chunk1Len = glbBuffer.readUInt32LE(binOffset);
    const chunk1Type = glbBuffer.readUInt32LE(binOffset + 4);
    if (chunk1Type === 0x004e4942) {
      binChunk = glbBuffer.subarray(binOffset + 8, binOffset + 8 + chunk1Len);
    }
  }

  const group = new THREE.Group();
  group.name = "AdiAstraGLBScene";
  const extractedTextures = new Map<string, MaterialPBRTextureBuffers>();

  const readAccessor = (accIdx: number): { arr: Float32Array | Uint16Array | Uint32Array | Uint8Array; itemSize: number } => {
    const acc = gltf.accessors[accIdx];
    const bv = gltf.bufferViews[acc.bufferView];
    const byteOffset = (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const itemSize =
      acc.type === "VEC3" ? 3 : acc.type === "VEC2" ? 2 : acc.type === "VEC4" ? 4 : 1;
    const total = acc.count * itemSize;

    const compType = acc.componentType;
    if (compType === 5126) {
      const out = new Float32Array(total);
      const stride = bv.byteStride || itemSize * 4;
      for (let i = 0; i < acc.count; i++) {
        for (let k = 0; k < itemSize; k++) {
          out[i * itemSize + k] = binChunk.readFloatLE(byteOffset + i * stride + k * 4);
        }
      }
      return { arr: out, itemSize };
    }
    if (compType === 5123) {
      const out = new Uint16Array(total);
      const stride = bv.byteStride || itemSize * 2;
      for (let i = 0; i < acc.count; i++) {
        for (let k = 0; k < itemSize; k++) {
          out[i * itemSize + k] = binChunk.readUInt16LE(byteOffset + i * stride + k * 2);
        }
      }
      return { arr: out, itemSize };
    }
    if (compType === 5125) {
      const out = new Uint32Array(total);
      const stride = bv.byteStride || itemSize * 4;
      for (let i = 0; i < acc.count; i++) {
        for (let k = 0; k < itemSize; k++) {
          out[i * itemSize + k] = binChunk.readUInt32LE(byteOffset + i * stride + k * 4);
        }
      }
      return { arr: out, itemSize };
    }
    const out = new Uint8Array(total);
    for (let i = 0; i < total; i++) out[i] = binChunk[byteOffset + i];
    return { arr: out, itemSize };
  };

  const readGltfTextureImageBuffer = (textureIdx?: number): Buffer | null => {
    if (typeof textureIdx !== "number") return null;
    const tex = gltf.textures?.[textureIdx];
    const sourceIdx = tex?.source;
    if (typeof sourceIdx !== "number") return null;
    const img = gltf.images?.[sourceIdx];
    if (!img) return null;
    if (typeof img.bufferView === "number") {
      const bv = gltf.bufferViews?.[img.bufferView];
      if (!bv) return null;
      const start = bv.byteOffset || 0;
      const end = start + (bv.byteLength || 0);
      if (end > start && end <= binChunk.length) {
        return Buffer.from(binChunk.subarray(start, end));
      }
    }
    if (typeof img.uri === "string" && img.uri.startsWith("data:")) {
      const comma = img.uri.indexOf(",");
      if (comma !== -1) {
        return Buffer.from(img.uri.slice(comma + 1), "base64");
      }
    }
    return null;
  };

  const nodes = Array.isArray(gltf.nodes) ? gltf.nodes : [];
  const meshes = Array.isArray(gltf.meshes) ? gltf.meshes : [];
  const gltfMats = Array.isArray(gltf.materials) ? gltf.materials : [];
  const matCache = new Map<number, THREE.MeshStandardMaterial>();
  let defaultMat: THREE.MeshStandardMaterial | null = null;

  const getMat = (matIdx?: number) => {
    if (typeof matIdx === "number" && matCache.has(matIdx)) {
      return matCache.get(matIdx)!;
    }
    if (typeof matIdx !== "number" && defaultMat) {
      return defaultMat;
    }
    const gm = typeof matIdx === "number" ? gltfMats[matIdx] : undefined;
    const bc = gm?.pbrMetallicRoughness?.baseColorFactor;
    const col = Array.isArray(bc) && bc.length >= 3 ? new THREE.Color(bc[0], bc[1], bc[2]) : new THREE.Color(0x94a3b8);
    const mat = new THREE.MeshStandardMaterial({
      name: gm?.name || "GLBMaterial",
      color: col,
      roughness: gm?.pbrMetallicRoughness?.roughnessFactor ?? 0.5,
      metalness: gm?.pbrMetallicRoughness?.metallicFactor ?? 0.2,
      opacity: Array.isArray(bc) && bc.length >= 4 ? bc[3] : 1,
      transparent: gm?.alphaMode === "BLEND",
      side: gm?.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    });

    if (gm) {
      const baseColorPng = readGltfTextureImageBuffer(gm?.pbrMetallicRoughness?.baseColorTexture?.index);
      const mrPng = readGltfTextureImageBuffer(gm?.pbrMetallicRoughness?.metallicRoughnessTexture?.index);
      const normalPng = readGltfTextureImageBuffer(gm?.normalTexture?.index);
      if (baseColorPng || mrPng || normalPng) {
        mat.userData.hasCloudTextures = true;
        extractedTextures.set(mat.uuid, {
          materialName: mat.name,
          baseColorPng: baseColorPng || Buffer.alloc(0),
          normalPng: normalPng || Buffer.alloc(0),
          metallicRoughnessPng: mrPng || Buffer.alloc(0),
        });
      }
    }

    if (typeof matIdx === "number") matCache.set(matIdx, mat);
    else defaultMat = mat;
    return mat;
  };

  const buildMeshFromPrimitive = (prim: any, name: string): THREE.Mesh | null => {
    if (!prim || typeof prim.attributes?.POSITION !== "number") return null;
    const geo = new THREE.BufferGeometry();
    const pos = readAccessor(prim.attributes.POSITION);
    geo.setAttribute("position", new THREE.BufferAttribute(pos.arr as Float32Array, 3));
    if (typeof prim.attributes.NORMAL === "number") {
      const norm = readAccessor(prim.attributes.NORMAL);
      geo.setAttribute("normal", new THREE.BufferAttribute(norm.arr as Float32Array, 3));
    }
    if (typeof prim.attributes.TEXCOORD_0 === "number") {
      const uv = readAccessor(prim.attributes.TEXCOORD_0);
      geo.setAttribute("uv", new THREE.BufferAttribute(uv.arr as Float32Array, 2));
    }
    if (typeof prim.indices === "number") {
      const idx = readAccessor(prim.indices);
      geo.setIndex(new THREE.BufferAttribute(idx.arr, 1));
    }
    const mesh = new THREE.Mesh(geo, getMat(prim.material));
    mesh.name = name;
    return mesh;
  };

  const attachNode = (nodeIdx: number, parentObj: THREE.Object3D) => {
    const node = nodes[nodeIdx];
    if (!node) return;
    let obj: THREE.Object3D;
    const baseName = node.name || `Node_${nodeIdx}`;
    if (typeof node.mesh === "number" && meshes[node.mesh]) {
      const gltfMesh = meshes[node.mesh];
      const prims = Array.isArray(gltfMesh.primitives) ? gltfMesh.primitives : [];
      if (prims.length === 1) {
        obj = buildMeshFromPrimitive(prims[0], baseName) || new THREE.Group();
      } else if (prims.length > 1) {
        const container = new THREE.Group();
        container.name = baseName;
        prims.forEach((p: any, pIdx: number) => {
          const pm = buildMeshFromPrimitive(p, `${baseName}_prim${pIdx + 1}`);
          if (pm) container.add(pm);
        });
        obj = container;
      } else {
        obj = new THREE.Group();
      }
    } else {
      obj = new THREE.Group();
    }

    obj.name = baseName;
    if (Array.isArray(node.matrix) && node.matrix.length === 16) {
      const m = new THREE.Matrix4().fromArray(node.matrix);
      m.decompose(obj.position, obj.quaternion, obj.scale);
    } else {
      if (Array.isArray(node.translation)) obj.position.fromArray(node.translation);
      if (Array.isArray(node.rotation)) obj.quaternion.fromArray(node.rotation);
      if (Array.isArray(node.scale)) obj.scale.fromArray(node.scale);
    }
    parentObj.add(obj);
    if (Array.isArray(node.children)) {
      for (const cIdx of node.children) attachNode(cIdx, obj);
    }
  };

  const sceneRoots = gltf.scenes?.[gltf.scene ?? 0]?.nodes || [];
  if (sceneRoots.length > 0) {
    for (const rootIdx of sceneRoots) attachNode(rootIdx, group);
  } else {
    for (let i = 0; i < meshes.length; i++) {
      const prims = Array.isArray(meshes[i]?.primitives) ? meshes[i].primitives : [];
      prims.forEach((prim: any, pIdx: number) => {
        const mesh = buildMeshFromPrimitive(
          prim,
          meshes[i].name ? (prims.length > 1 ? `${meshes[i].name}_prim${pIdx + 1}` : meshes[i].name) : `Mesh_${i + 1}_${pIdx + 1}`
        );
        if (mesh) group.add(mesh);
      });
    }
  }

  group.updateMatrixWorld(true);
  return { group, gltf, binChunk, extractedTextures };
}

/**
 * Pure-Node GLB 2.0 parser -> converts any stored GLB binary to GLTF, OBJ, or STL on demand.
 */
export function convertGlbBufferToFormat(
  glbBuffer: Buffer,
  targetFormat: ThreeDFileFormat
): { buffer: Buffer; format: ThreeDFileFormat } {
  if (targetFormat === "glb") {
    return { buffer: glbBuffer, format: "glb" };
  }

  const { group, gltf, binChunk } = parseGlbBufferToGroup(glbBuffer);

  const disposeGroup = () => {
    group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        if (Array.isArray(m.material)) m.material.forEach((mm) => mm.dispose());
        else m.material?.dispose();
      }
    });
  };

  try {
    if (targetFormat === "gltf") {
      const copy = JSON.parse(JSON.stringify(gltf));
      if (Array.isArray(copy.buffers) && copy.buffers[0]) {
        copy.buffers[0].uri = `data:application/octet-stream;base64,${binChunk.toString("base64")}`;
      }
      return { buffer: Buffer.from(JSON.stringify(copy, null, 2), "utf8"), format: "gltf" };
    }
    if (targetFormat === "obj") {
      return { buffer: exportGroupToOBJ(group), format: "obj" };
    }
    if (targetFormat === "stl") {
      return { buffer: exportGroupToSTL(group), format: "stl" };
    }

    throw new Error(`On-demand conversion to .${targetFormat} is not supported; download .glb, .gltf, .obj, or .stl.`);
  } finally {
    disposeGroup();
  }
}
