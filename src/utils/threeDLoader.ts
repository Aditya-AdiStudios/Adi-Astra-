import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { PLYLoader } from "three/examples/jsm/loaders/PLYLoader.js";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { OBJExporter } from "three/examples/jsm/exporters/OBJExporter.js";
import { STLExporter } from "three/examples/jsm/exporters/STLExporter.js";
import type { ThreeDFileFormat } from "../services/threeDGeneration";

export type ThreeDRenderMode = "material" | "solid" | "wireframe" | "rendered" | "xray";

export interface ThreeDMeshStats {
  meshCount: number;
  vertexCount: number;
  triangleCount: number;
  materialCount: number;
  hasTextures: boolean;
  boundsSize: [number, number, number];
  cameraDistance: number;
  centerY: number;
}

export interface SceneHierarchyNode {
  uuid: string;
  name: string;
  type: "Mesh" | "Group" | "Object3D";
  visible: boolean;
  locked: boolean;
  vertexCount: number;
  triangleCount: number;
  materialName: string;
  colorHex: string;
  children: SceneHierarchyNode[];
}

export interface LoadedThreeDAsset {
  root: THREE.Group;
  stats: ThreeDMeshStats;
  format: ThreeDFileFormat;
}

const SUPPORTED_EXTENSIONS: ThreeDFileFormat[] = ["glb", "gltf", "obj", "stl", "fbx", "ply"];

export function detectThreeDFormat(urlOrFileName: string, explicitFormat?: ThreeDFileFormat): ThreeDFileFormat {
  if (explicitFormat && SUPPORTED_EXTENSIONS.includes(explicitFormat)) {
    return explicitFormat;
  }
  const clean = String(urlOrFileName || "").split("?")[0].split("#")[0].toLowerCase();
  for (const ext of SUPPORTED_EXTENSIONS) {
    if (clean.endsWith(`.${ext}`)) return ext;
  }
  try {
    const u = new URL(urlOrFileName, window.location.origin);
    const extParam = (u.searchParams.get("ext") || "").replace(/^\./, "").toLowerCase();
    if (SUPPORTED_EXTENSIONS.includes(extParam as ThreeDFileFormat)) {
      return extParam as ThreeDFileFormat;
    }
  } catch {}
  return "glb";
}

export function isSoftwareGl(): boolean {
  try {
    const c = document.createElement("canvas");
    const gl = c.getContext("webgl2") || c.getContext("webgl");
    if (!gl) return true;
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    if (!ext) return false;
    const r = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || "");
    return /SwiftShader|llvmpipe|Software|Microsoft Basic/i.test(r);
  } catch {
    return false;
  }
}

function disposeMaterial(mat: THREE.Material) {
  const anyMat = mat as any;
  const mapKeys = [
    "map",
    "normalMap",
    "roughnessMap",
    "metalnessMap",
    "aoMap",
    "emissiveMap",
    "bumpMap",
    "displacementMap",
    "alphaMap",
    "envMap",
    "lightMap",
  ];
  for (const key of mapKeys) {
    if (anyMat[key] && typeof anyMat[key].dispose === "function") {
      anyMat[key].dispose();
    }
  }
  mat.dispose();
}

export function disposeObject3D(root: THREE.Object3D | null | undefined) {
  if (!root) return;
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry && typeof mesh.geometry.dispose === "function") {
      mesh.geometry.dispose();
    }
    if (mesh.userData?.__clayMaterial && typeof mesh.userData.__clayMaterial.dispose === "function") {
      mesh.userData.__clayMaterial.dispose();
    }
    if (mesh.userData?.__wireMaterial && typeof mesh.userData.__wireMaterial.dispose === "function") {
      mesh.userData.__wireMaterial.dispose();
    }
    if (mesh.userData?.__xrayMaterial && typeof mesh.userData.__xrayMaterial.dispose === "function") {
      mesh.userData.__xrayMaterial.dispose();
    }
    const mat = mesh.userData?.__originalMaterial || mesh.material;
    if (Array.isArray(mat)) {
      mat.forEach((m) => m && disposeMaterial(m));
    } else if (mat) {
      disposeMaterial(mat);
    }
  });
}

function normalizeLoadedRoot(sourceRoot: THREE.Object3D, format: ThreeDFileFormat): LoadedThreeDAsset {
  const wrapper = new THREE.Group();
  wrapper.name = "Adi3DNormalizedRoot";
  wrapper.add(sourceRoot);

  // Compute raw bounding box & normalize scale to ~2.4 units max dimension
  sourceRoot.updateMatrixWorld(true);
  const rawBox = new THREE.Box3().setFromObject(sourceRoot);
  if (rawBox.isEmpty()) {
    throw new Error("Loaded 3D asset contains an empty bounding box (no renderable geometry).");
  }

  const rawSize = new THREE.Vector3();
  rawBox.getSize(rawSize);
  const maxDim = Math.max(rawSize.x, rawSize.y, rawSize.z, 0.0001);
  const targetMaxDim = 2.6;
  const scaleFactor = targetMaxDim / maxDim;

  sourceRoot.scale.multiplyScalar(scaleFactor);
  sourceRoot.updateMatrixWorld(true);

  // Center X/Z at 0 and ground min.y at y = 0
  const scaledBox = new THREE.Box3().setFromObject(sourceRoot);
  const scaledCenter = new THREE.Vector3();
  scaledBox.getCenter(scaledCenter);
  sourceRoot.position.x -= scaledCenter.x;
  sourceRoot.position.z -= scaledCenter.z;
  sourceRoot.position.y -= scaledBox.min.y;
  sourceRoot.updateMatrixWorld(true);

  const finalBox = new THREE.Box3().setFromObject(wrapper);
  const finalSize = new THREE.Vector3();
  finalBox.getSize(finalSize);
  const sphere = new THREE.Sphere();
  finalBox.getBoundingSphere(sphere);

  let meshCount = 0;
  let vertexCount = 0;
  let triangleCount = 0;
  let hasTextures = false;
  const seenMaterials = new Set<THREE.Material>();

  wrapper.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      const mesh = child as THREE.Mesh;
      meshCount += 1;
      mesh.castShadow = true;
      mesh.receiveShadow = true;

      if (mesh.geometry) {
        if (!mesh.geometry.attributes.normal) {
          mesh.geometry.computeVertexNormals();
        }
        const pos = mesh.geometry.attributes.position;
        if (pos) vertexCount += pos.count;
        if (mesh.geometry.index) {
          triangleCount += Math.floor(mesh.geometry.index.count / 3);
        } else if (pos) {
          triangleCount += Math.floor(pos.count / 3);
        }
      }

      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      mats.forEach((m) => {
        if (!m) return;
        seenMaterials.add(m);
        const anyM = m as any;
        if (anyM.map || anyM.normalMap || anyM.roughnessMap || anyM.metalnessMap) {
          hasTextures = true;
        }
        if ("side" in m && m.side === THREE.FrontSide) {
          // Preserve double-sided safety for raw STL/OBJ exports while keeping front-face culling on closed PBR GLBs
          if (format === "obj" || format === "stl" || format === "ply") {
            m.side = THREE.DoubleSide;
          }
        }
      });

      // Cache original material so Material / Solid / Wireframe switching never mutates shared textures
      mesh.userData.__originalMaterial = mesh.material;
    }
  });

  if (meshCount === 0 || vertexCount === 0) {
    throw new Error("Loaded 3D file contains zero meshes or zero vertices.");
  }

  const cameraDistance = Math.max(2.8, sphere.radius * 2.45);
  return {
    root: wrapper,
    format,
    stats: {
      meshCount,
      vertexCount,
      triangleCount,
      materialCount: seenMaterials.size,
      hasTextures,
      boundsSize: [
        Number(finalSize.x.toFixed(2)),
        Number(finalSize.y.toFixed(2)),
        Number(finalSize.z.toFixed(2)),
      ],
      cameraDistance,
      centerY: Number((finalSize.y * 0.48).toFixed(2)),
    },
  };
}

export function applyRenderModeToObject(root: THREE.Object3D, mode: ThreeDRenderMode) {
  root.traverse((child) => {
    if (!(child as THREE.Mesh).isMesh) return;
    const mesh = child as THREE.Mesh;
    const original = mesh.userData?.__originalMaterial || mesh.material;
    if (!mesh.userData.__originalMaterial) {
      mesh.userData.__originalMaterial = original;
    }

    if (mode === "material" || mode === "rendered") {
      mesh.material = original;
      const mats = Array.isArray(original) ? original : [original];
      mats.forEach((m) => {
        if (!m) return;
        const std = m as THREE.MeshStandardMaterial;
        if (typeof std.envMapIntensity === "number") {
          if (std.userData.__origEnvMapIntensity === undefined) {
            std.userData.__origEnvMapIntensity = std.envMapIntensity;
          }
          std.envMapIntensity = mode === "rendered" ? Math.max(1.35, std.userData.__origEnvMapIntensity * 1.35) : std.userData.__origEnvMapIntensity;
        }
      });
      return;
    }

    if (mode === "solid") {
      if (!mesh.userData.__clayMaterial) {
        mesh.userData.__clayMaterial = new THREE.MeshStandardMaterial({
          color: 0xd9e2ec,
          roughness: 0.48,
          metalness: 0.08,
          side: THREE.DoubleSide,
        });
      }
      mesh.material = mesh.userData.__clayMaterial;
      return;
    }

    if (mode === "wireframe") {
      if (!mesh.userData.__wireMaterial) {
        mesh.userData.__wireMaterial = new THREE.MeshBasicMaterial({
          color: 0x38bdf8,
          wireframe: true,
          transparent: true,
          opacity: 0.85,
        });
      }
      mesh.material = mesh.userData.__wireMaterial;
      return;
    }

    if (mode === "xray") {
      if (!mesh.userData.__xrayMaterial) {
        mesh.userData.__xrayMaterial = new THREE.MeshStandardMaterial({
          color: 0x38bdf8,
          emissive: 0x0284c7,
          emissiveIntensity: 0.35,
          roughness: 0.22,
          metalness: 0.1,
          transparent: true,
          opacity: 0.28,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
      }
      mesh.material = mesh.userData.__xrayMaterial;
    }
  });
}

export function findObjectByUuid(root: THREE.Object3D | null | undefined, uuid: string | null | undefined): THREE.Object3D | null {
  if (!root || !uuid) return null;
  let found: THREE.Object3D | null = null;
  root.traverse((obj) => {
    if (!found && obj.uuid === uuid) {
      found = obj;
    }
  });
  return found;
}

export function recomputeMeshStats(root: THREE.Object3D): ThreeDMeshStats {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = new THREE.Vector3();
  const sphere = new THREE.Sphere();
  if (!box.isEmpty()) {
    box.getSize(size);
    box.getBoundingSphere(sphere);
  }

  let meshCount = 0;
  let vertexCount = 0;
  let triangleCount = 0;
  let hasTextures = false;
  const seenMaterials = new Set<THREE.Material>();

  root.traverse((child) => {
    if (!(child as THREE.Mesh).isMesh) return;
    const mesh = child as THREE.Mesh;
    meshCount += 1;
    const pos = mesh.geometry?.attributes?.position;
    if (pos) vertexCount += pos.count;
    if (mesh.geometry?.index) {
      triangleCount += Math.floor(mesh.geometry.index.count / 3);
    } else if (pos) {
      triangleCount += Math.floor(pos.count / 3);
    }
    const orig = mesh.userData?.__originalMaterial || mesh.material;
    const mats = Array.isArray(orig) ? orig : [orig];
    mats.forEach((m) => {
      if (!m) return;
      seenMaterials.add(m);
      const anyM = m as any;
      if (anyM.map || anyM.normalMap || anyM.roughnessMap || anyM.metalnessMap) {
        hasTextures = true;
      }
    });
  });

  return {
    meshCount,
    vertexCount,
    triangleCount,
    materialCount: seenMaterials.size,
    hasTextures,
    boundsSize: [
      Number(size.x.toFixed(2)),
      Number(size.y.toFixed(2)),
      Number(size.z.toFixed(2)),
    ],
    cameraDistance: Math.max(2.4, (sphere.radius || 1.2) * 2.45),
    centerY: Number((size.y * 0.48).toFixed(2)),
  };
}

export function buildSceneHierarchyTree(root: THREE.Object3D): SceneHierarchyNode[] {
  let autoIndex = 1;
  const convertNode = (obj: THREE.Object3D): SceneHierarchyNode | null => {
    if (obj.userData?.__isHelper) return null;
    const isMesh = Boolean((obj as THREE.Mesh).isMesh);
    const isGroup = Boolean((obj as THREE.Group).isGroup);

    let vertexCount = 0;
    let triangleCount = 0;
    let materialName = "";
    let colorHex = "#94a3b8";

    if (isMesh) {
      const mesh = obj as THREE.Mesh;
      const pos = mesh.geometry?.attributes?.position;
      if (pos) vertexCount = pos.count;
      if (mesh.geometry?.index) {
        triangleCount = Math.floor(mesh.geometry.index.count / 3);
      } else if (pos) {
        triangleCount = Math.floor(pos.count / 3);
      }
      const orig = mesh.userData?.__originalMaterial || mesh.material;
      const mat = Array.isArray(orig) ? orig[0] : orig;
      if (mat) {
        materialName = mat.name || "PBRMaterial";
        const std = mat as THREE.MeshStandardMaterial;
        if (std.color && typeof std.color.getHexString === "function") {
          colorHex = `#${std.color.getHexString()}`;
        }
      }
    }

    const children: SceneHierarchyNode[] = [];
    for (const child of obj.children) {
      const converted = convertNode(child);
      if (converted) children.push(converted);
    }

    const fallbackName = isMesh
      ? `Mesh_${autoIndex++}`
      : isGroup
      ? `Group_${autoIndex++}`
      : `Node_${autoIndex++}`;

    return {
      uuid: obj.uuid,
      name: (obj.name || fallbackName).trim(),
      type: isMesh ? "Mesh" : isGroup ? "Group" : "Object3D",
      visible: obj.visible,
      locked: Boolean(obj.userData?.__locked),
      vertexCount,
      triangleCount,
      materialName,
      colorHex,
      children,
    };
  };

  // Start inside the normalization wrapper if there is a single child root, otherwise list wrapper children
  const topNodes: SceneHierarchyNode[] = [];
  for (const child of root.children) {
    const converted = convertNode(child);
    if (converted) topNodes.push(converted);
  }
  return topNodes;
}

export interface ExportSceneOptions {
  selectedUuid?: string | null;
  scope: "scene" | "selected";
  includeMaterials: boolean;
  includeTextures: boolean;
  applyTransforms: boolean;
  metadata?: Record<string, unknown>;
}

export async function exportSceneSubset(
  root: THREE.Object3D,
  options: ExportSceneOptions,
  format: "glb" | "gltf" | "obj" | "stl"
): Promise<{ blob: Blob; buffer?: ArrayBuffer; fileExtension: "glb" | "gltf" | "obj" | "stl" }> {
  // Temporarily ensure original PBR materials are restored before cloning
  const prevMaterials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      prevMaterials.set(mesh, mesh.material);
      if (mesh.userData?.__originalMaterial) {
        mesh.material = mesh.userData.__originalMaterial;
      }
    }
  });

  let sourceObj: THREE.Object3D = root;
  if (options.scope === "selected" && options.selectedUuid) {
    const found = findObjectByUuid(root, options.selectedUuid);
    if (found) sourceObj = found;
  }

  sourceObj.updateMatrixWorld(true);
  const cloned = sourceObj.clone(true);

  if (!options.includeMaterials || !options.includeTextures || options.applyTransforms) {
    const tempNeutralMat = !options.includeMaterials
      ? new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.5, metalness: 0.1 })
      : null;

    cloned.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;

      if (options.applyTransforms && mesh.geometry) {
        mesh.updateMatrixWorld(true);
        const bakedGeom = mesh.geometry.clone();
        bakedGeom.applyMatrix4(mesh.matrixWorld);
        mesh.geometry = bakedGeom;
      }

      if (!options.includeMaterials && tempNeutralMat) {
        mesh.material = tempNeutralMat.clone();
      } else if (!options.includeTextures) {
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const stripped = mats.map((m) => {
          if (!m) return m;
          const mc = m.clone() as any;
          mc.map = null;
          mc.normalMap = null;
          mc.roughnessMap = null;
          mc.metalnessMap = null;
          mc.aoMap = null;
          mc.emissiveMap = null;
          mc.needsUpdate = true;
          return mc;
        });
        mesh.material = Array.isArray(mesh.material) ? stripped : stripped[0];
      }
    });
    tempNeutralMat?.dispose();

    if (options.applyTransforms) {
      cloned.traverse((obj) => {
        obj.position.set(0, 0, 0);
        obj.rotation.set(0, 0, 0);
        obj.scale.set(1, 1, 1);
        obj.updateMatrix();
      });
      cloned.updateMatrixWorld(true);
    }
  }

  if (options.metadata) {
    cloned.userData = { ...(cloned.userData || {}), astraMetadata: options.metadata };
  }

  // Restore original display mode materials on live viewport immediately
  prevMaterials.forEach((mat, mesh) => {
    mesh.material = mat;
  });

  try {
    if (format === "glb" || format === "gltf") {
      const exporter = new GLTFExporter();
      const isBinary = format === "glb";
      const exported = await exporter.parseAsync(cloned, { binary: isBinary });
      if (isBinary && exported instanceof ArrayBuffer) {
        return {
          blob: new Blob([exported], { type: "model/gltf-binary" }),
          buffer: exported,
          fileExtension: "glb",
        };
      }
      const jsonObj = exported as Record<string, any>;
      if (options.metadata) {
        jsonObj.asset = {
          ...(jsonObj.asset || {}),
          extras: options.metadata,
        };
      }
      return {
        blob: new Blob([JSON.stringify(jsonObj, null, 2)], { type: "model/gltf+json" }),
        fileExtension: "gltf",
      };
    }

    if (format === "obj") {
      const exporter = new OBJExporter();
      const objText = exporter.parse(cloned);
      return {
        blob: new Blob([objText], { type: "text/plain" }),
        fileExtension: "obj",
      };
    }

    const exporter = new STLExporter();
    const stlBin = exporter.parse(cloned, { binary: true });
    return {
      blob: new Blob([stlBin as any], { type: "model/stl" }),
      fileExtension: "stl",
    };
  } finally {
    disposeObject3D(cloned);
  }
}

export async function loadThreeDAssetFromUrl(
  url: string,
  explicitFormat?: ThreeDFileFormat
): Promise<LoadedThreeDAsset> {
  const format = detectThreeDFormat(url, explicitFormat);

  if (format === "glb" || format === "gltf") {
    const loader = new GLTFLoader();
    const draco = new DRACOLoader();
    draco.setDecoderPath("https://www.gstatic.com/draco/versioned/decoders/1.5.7/");
    loader.setDRACOLoader(draco);
    try {
      const gltf = await loader.loadAsync(url);
      return normalizeLoadedRoot(gltf.scene, format);
    } finally {
      draco.dispose();
    }
  }

  if (format === "obj") {
    const loader = new OBJLoader();
    const objGroup = await loader.loadAsync(url);
    objGroup.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        if (!mesh.material || (Array.isArray(mesh.material) && mesh.material.length === 0)) {
          mesh.material = new THREE.MeshStandardMaterial({
            color: 0xcbd5e1,
            roughness: 0.45,
            metalness: 0.15,
            side: THREE.DoubleSide,
          });
        }
      }
    });
    return normalizeLoadedRoot(objGroup, format);
  }

  if (format === "stl") {
    const loader = new STLLoader();
    const geometry = await loader.loadAsync(url);
    geometry.computeVertexNormals();
    const hasColors = Boolean(geometry.attributes.color);
    const mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({
        color: hasColors ? 0xffffff : 0xcbd5e1,
        vertexColors: hasColors,
        roughness: 0.42,
        metalness: 0.18,
        side: THREE.DoubleSide,
      })
    );
    const group = new THREE.Group();
    group.add(mesh);
    return normalizeLoadedRoot(group, format);
  }

  if (format === "ply") {
    const loader = new PLYLoader();
    const geometry = await loader.loadAsync(url);
    geometry.computeVertexNormals();
    const hasColors = Boolean(geometry.attributes.color);
    const mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({
        color: hasColors ? 0xffffff : 0xd1d5db,
        vertexColors: hasColors,
        roughness: 0.48,
        metalness: 0.12,
        side: THREE.DoubleSide,
      })
    );
    const group = new THREE.Group();
    group.add(mesh);
    return normalizeLoadedRoot(group, format);
  }

  if (format === "fbx") {
    const loader = new FBXLoader();
    const fbxGroup = await loader.loadAsync(url);
    return normalizeLoadedRoot(fbxGroup, format);
  }

  throw new Error(`Unsupported 3D file format: .${format}`);
}
