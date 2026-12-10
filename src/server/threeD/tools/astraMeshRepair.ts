import * as THREE from "three";
import type { MeshInspectionReport, ProceduralComponentSpec } from "../types.ts";
import { buildGeometryForComponent, ensureBoxProjectedUVs } from "./astraGeometryBuilder.ts";
import { computeSignedVolume } from "./astraMeshInspector.ts";

/**
 * Tool 7: Astra Mesh Repair
 * Repairs geometry integrity issues detected by Astra Mesh Inspector:
 * - Removes NaN & degenerate zero-area triangles
 * - Flips inverted triangle winding
 * - Computes missing vertex normals & box-projected UVs
 * - Snaps floating disconnected components back onto their nearest structural anchor
 * - Re-grounds assembly flush at y = 0
 * - Applies Gemini correction instructions when provided
 */

function stripDegenerateAndNanTriangles(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const nonIdx = geometry.index ? geometry.toNonIndexed() : geometry;
  const pos = nonIdx.attributes.position;
  if (!pos) return geometry;

  const uv = nonIdx.attributes.uv;
  const triCount = Math.floor(pos.count / 3);
  const validPos: number[] = [];
  const validUv: number[] = [];

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();

  for (let t = 0; t < triCount; t++) {
    const i0 = t * 3;
    const i1 = t * 3 + 1;
    const i2 = t * 3 + 2;

    const coords = [
      pos.getX(i0), pos.getY(i0), pos.getZ(i0),
      pos.getX(i1), pos.getY(i1), pos.getZ(i1),
      pos.getX(i2), pos.getY(i2), pos.getZ(i2),
    ];
    if (coords.some((n) => !Number.isFinite(n))) continue;

    a.set(coords[0], coords[1], coords[2]);
    b.set(coords[3], coords[4], coords[5]);
    c.set(coords[6], coords[7], coords[8]);
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    if (ab.cross(ac).lengthSq() < 1e-13) continue;

    validPos.push(...coords);
    if (uv) {
      validUv.push(
        uv.getX(i0), uv.getY(i0),
        uv.getX(i1), uv.getY(i1),
        uv.getX(i2), uv.getY(i2)
      );
    }
  }

  if (validPos.length === 0) return geometry;
  if (validPos.length === pos.count * 3 && geometry === nonIdx) {
    return geometry;
  }

  const clean = new THREE.BufferGeometry();
  clean.setAttribute("position", new THREE.BufferAttribute(new Float32Array(validPos), 3));
  if (validUv.length === (validPos.length / 3) * 2) {
    clean.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(validUv), 2));
  }
  clean.computeVertexNormals();
  return ensureBoxProjectedUVs(clean);
}

function flipWinding(geometry: THREE.BufferGeometry): void {
  if (geometry.index) {
    const arr = geometry.index.array as Uint16Array | Uint32Array;
    for (let i = 0; i < arr.length; i += 3) {
      const tmp = arr[i + 1];
      arr[i + 1] = arr[i + 2];
      arr[i + 2] = tmp;
    }
    geometry.index.needsUpdate = true;
  } else {
    const pos = geometry.attributes.position;
    for (let i = 0; i < pos.count; i += 3) {
      const x1 = pos.getX(i + 1);
      const y1 = pos.getY(i + 1);
      const z1 = pos.getZ(i + 1);
      pos.setXYZ(i + 1, pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2));
      pos.setXYZ(i + 2, x1, y1, z1);
    }
    pos.needsUpdate = true;
  }
  geometry.computeVertexNormals();
}

export function repairProceduralScene(
  root: THREE.Group,
  report: MeshInspectionReport,
  corrections?: {
    adjustments?: Array<{
      componentId: string;
      deltaPosX?: number;
      deltaPosY?: number;
      deltaPosZ?: number;
      scaleMultiplier?: number;
      materialId?: string;
    }>;
    additionalComponents?: ProceduralComponentSpec[];
  } | null
): number {
  let fixesApplied = 0;

  // 1. Apply Gemini component adjustments & extra parts if provided
  const materialByIdOrName = new Map<string, THREE.Material>();
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const m = (obj as THREE.Mesh).material;
      const mat = Array.isArray(m) ? m[0] : m;
      if (mat) {
        if (mat.name) materialByIdOrName.set(mat.name.toLowerCase(), mat);
        if (obj.userData?.materialId) materialByIdOrName.set(String(obj.userData.materialId).toLowerCase(), mat);
      }
    }
  });

  if (corrections?.adjustments?.length) {
    const adjMap = new Map(corrections.adjustments.map((a) => [a.componentId, a]));
    root.traverse((obj) => {
      const compId = obj.userData?.componentId;
      if (!compId) return;
      const adj = adjMap.get(compId);
      if (!adj) return;
      if (Number.isFinite(adj.deltaPosX)) obj.position.x += Number(adj.deltaPosX);
      if (Number.isFinite(adj.deltaPosY)) obj.position.y += Number(adj.deltaPosY);
      if (Number.isFinite(adj.deltaPosZ)) obj.position.z += Number(adj.deltaPosZ);
      if (Number.isFinite(adj.scaleMultiplier) && Number(adj.scaleMultiplier) > 0.2) {
        obj.scale.multiplyScalar(Math.min(2.5, Number(adj.scaleMultiplier)));
      }
      if (adj.materialId && (obj as THREE.Mesh).isMesh) {
        const matchedMat = materialByIdOrName.get(adj.materialId.toLowerCase());
        if (matchedMat) {
          (obj as THREE.Mesh).material = matchedMat;
        }
      }
      fixesApplied += 1;
    });
  }

  if (corrections?.additionalComponents?.length) {
    let fallbackMat: THREE.Material | null = null;
    const componentObjMap = new Map<string, THREE.Object3D>();
    root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh && !fallbackMat) {
        const m = (obj as THREE.Mesh).material;
        fallbackMat = Array.isArray(m) ? m[0] : m;
      }
      if (obj.userData?.componentId && !componentObjMap.has(obj.userData.componentId)) {
        componentObjMap.set(obj.userData.componentId, obj);
      }
    });
    const matToUse =
      fallbackMat || new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.4, metalness: 0.4 });

    for (const extra of corrections.additionalComponents.slice(0, 8)) {
      if (extra.geometryType === "boolean_cut") continue;
      const geo = buildGeometryForComponent(extra);
      const extraMat =
        (extra.materialId && materialByIdOrName.get(extra.materialId.toLowerCase())) || matToUse;
      const mesh = new THREE.Mesh(geo, extraMat);
      mesh.name = extra.name;
      mesh.position.set(...extra.position);
      mesh.rotation.set(
        THREE.MathUtils.degToRad(extra.rotationDeg[0]),
        THREE.MathUtils.degToRad(extra.rotationDeg[1]),
        THREE.MathUtils.degToRad(extra.rotationDeg[2])
      );
      mesh.scale.set(...extra.scale);
      mesh.userData.componentId = extra.id;
      mesh.userData.parentId = extra.parentId;
      mesh.userData.semanticRole = extra.semanticRole;
      mesh.userData.geometryType = extra.geometryType;
      mesh.userData.groundContact = extra.groundContact;
      mesh.userData.connectsTo = extra.connectsTo;
      const targetParent = (extra.parentId && componentObjMap.get(extra.parentId)) || root;
      targetParent.add(mesh);
      componentObjMap.set(extra.id, mesh);
      fixesApplied += 1;
    }
  }

  // 2. Clean degenerate geometry, collapsed scale, inverted winding, normals, UVs, materials
  const fallbackMat = new THREE.MeshStandardMaterial({
    name: "RepairedPBRMaterial",
    color: 0xb0bac5,
    roughness: 0.42,
    metalness: 0.35,
  });

  const meshes: THREE.Mesh[] = [];
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      meshes.push(obj as THREE.Mesh);
    }
  });

  for (const mesh of meshes) {
    if (mesh.scale.x < 0.05 || mesh.scale.y < 0.05 || mesh.scale.z < 0.05) {
      mesh.scale.set(
        Math.max(0.05, Math.abs(mesh.scale.x)),
        Math.max(0.05, Math.abs(mesh.scale.y)),
        Math.max(0.05, Math.abs(mesh.scale.z))
      );
      fixesApplied += 1;
    }
    if (!mesh.material) {
      mesh.material = fallbackMat;
      fixesApplied += 1;
    }
    if (!mesh.geometry) continue;

    if (report.degenerateTriangles > 0 || report.nanVertices > 0) {
      const cleaned = stripDegenerateAndNanTriangles(mesh.geometry);
      if (cleaned !== mesh.geometry) {
        mesh.geometry.dispose();
        mesh.geometry = cleaned;
        fixesApplied += 1;
      }
    }

    if (report.invertedWindingMeshes > 0) {
      const pos = mesh.geometry.attributes.position;
      const triCount = mesh.geometry.index
        ? Math.floor(mesh.geometry.index.count / 3)
        : pos
        ? Math.floor(pos.count / 3)
        : 0;
      if (triCount >= 12 && computeSignedVolume(mesh.geometry) < -1e-5) {
        flipWinding(mesh.geometry);
        fixesApplied += 1;
      }
    }

    if (!mesh.geometry.attributes.normal) {
      mesh.geometry.computeVertexNormals();
      fixesApplied += 1;
    }
    if (!mesh.geometry.attributes.uv) {
      ensureBoxProjectedUVs(mesh.geometry);
      fixesApplied += 1;
    }
  }

  // 3. Snap disconnected floating components smoothly onto nearest connected neighbor in world->local space
  if (report.disconnectedComponents.length > 0 && meshes.length > 1) {
    root.updateMatrixWorld(true);
    const boxes = meshes.map((m) => new THREE.Box3().setFromObject(m));
    const disconnectedSet = new Set(report.disconnectedComponents);

    const anchorIndices: number[] = [];
    for (let i = 0; i < meshes.length; i++) {
      if (!disconnectedSet.has(meshes[i].name)) anchorIndices.push(i);
    }
    if (anchorIndices.length === 0) anchorIndices.push(0);

    const centerA = new THREE.Vector3();
    const centerB = new THREE.Vector3();
    const closestPt = new THREE.Vector3();

    for (let i = 0; i < meshes.length; i++) {
      if (!disconnectedSet.has(meshes[i].name)) continue;
      boxes[i].getCenter(centerB);

      let bestDist = Infinity;
      let bestAnchorBox = boxes[anchorIndices[0]];
      for (const aIdx of anchorIndices) {
        boxes[aIdx].getCenter(centerA);
        const dist = centerA.distanceTo(centerB);
        if (dist < bestDist) {
          bestDist = dist;
          bestAnchorBox = boxes[aIdx];
        }
      }

      bestAnchorBox.clampPoint(centerB, closestPt);
      const halfB = new THREE.Vector3();
      boxes[i].getSize(halfB).multiplyScalar(0.35);
      const worldDelta = centerB.clone().sub(closestPt);
      const len = worldDelta.length();
      if (len > 0.005) {
        const pull = Math.max(0, len - Math.min(halfB.length(), len * 0.65));
        worldDelta.normalize().multiplyScalar(-pull);

        // Convert world delta vector to parent-local space if mesh has a parent transform
        const targetWorldPos = new THREE.Vector3();
        meshes[i].getWorldPosition(targetWorldPos).add(worldDelta);
        if (meshes[i].parent) {
          meshes[i].parent.worldToLocal(targetWorldPos);
        }
        meshes[i].position.copy(targetWorldPos);
        meshes[i].updateMatrixWorld(true);
        fixesApplied += 1;
      }
    }
  }

  // 4. Seat elevated groundContact components slightly hovering above ground plane
  root.updateMatrixWorld(true);
  const preGroundBox = new THREE.Box3().setFromObject(root);
  if (!preGroundBox.isEmpty()) {
    const lowestY = preGroundBox.min.y;
    for (const mesh of meshes) {
      if (mesh.userData?.groundContact !== true) continue;
      const mBox = new THREE.Box3().setFromObject(mesh);
      const gap = mBox.min.y - lowestY;
      if (gap > 0.03 && gap < 0.25) {
        const targetWorldPos = new THREE.Vector3();
        mesh.getWorldPosition(targetWorldPos);
        targetWorldPos.y -= gap;
        if (mesh.parent) {
          mesh.parent.worldToLocal(targetWorldPos);
        }
        mesh.position.copy(targetWorldPos);
        mesh.updateMatrixWorld(true);
        fixesApplied += 1;
      }
    }
  }

  // 5. Re-ground cleanly at y = 0 by shifting ONLY top-level root.children
  root.updateMatrixWorld(true);
  const fullBox = new THREE.Box3().setFromObject(root);
  if (!fullBox.isEmpty() && Math.abs(fullBox.min.y) > 0.002) {
    const shiftY = -fullBox.min.y;
    for (const child of root.children) {
      child.position.y += shiftY;
    }
    root.updateMatrixWorld(true);
    fixesApplied += 1;
  }

  return fixesApplied;
}
