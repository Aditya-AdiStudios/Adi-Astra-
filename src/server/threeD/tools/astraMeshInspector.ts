import * as THREE from "three";
import type {
  MeshComponentSummary,
  MeshInspectionIssue,
  MeshInspectionReport,
} from "../types.js";

/**
 * Tool 6: Astra Mesh Inspector
 * Validates mesh integrity, missing geometry, face winding orientation, normals,
 * degenerate triangles, disconnected floating components, UVs, material assignments,
 * and export readiness.
 */

export function computeSignedVolume(geometry: THREE.BufferGeometry): number {
  const pos = geometry.attributes.position;
  if (!pos) return 0;
  const idx = geometry.index;
  const pA = new THREE.Vector3();
  const pB = new THREE.Vector3();
  const pC = new THREE.Vector3();
  let sum = 0;

  const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
  for (let i = 0; i < triCount; i++) {
    const a = idx ? idx.getX(i * 3) : i * 3;
    const b = idx ? idx.getX(i * 3 + 1) : i * 3 + 1;
    const c = idx ? idx.getX(i * 3 + 2) : i * 3 + 2;
    pA.fromBufferAttribute(pos, a);
    pB.fromBufferAttribute(pos, b);
    pC.fromBufferAttribute(pos, c);
    sum += pA.dot(pB.clone().cross(pC)) / 6.0;
  }
  return sum;
}

export function inspectProceduralScene(
  root: THREE.Group,
  attempt = 1,
  minExpectedComponents = 2
): MeshInspectionReport {
  root.updateMatrixWorld(true);

  const meshes: THREE.Mesh[] = [];
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      meshes.push(obj as THREE.Mesh);
    }
  });

  let totalVertices = 0;
  let totalTriangles = 0;
  let degenerateTriangles = 0;
  let nanVertices = 0;
  let missingNormalsCount = 0;
  let invertedWindingMeshes = 0;
  let missingUvCount = 0;
  let missingMaterialCount = 0;

  const components: MeshComponentSummary[] = [];
  const issues: MeshInspectionIssue[] = [];
  const meshBoxes: Array<{ mesh: THREE.Mesh; box: THREE.Box3 }> = [];

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();

  for (const mesh of meshes) {
    const compName = mesh.name || mesh.uuid.slice(0, 8);
    const geo = mesh.geometry;
    if (!geo || !geo.attributes?.position || geo.attributes.position.count === 0) {
      issues.push({
        code: "TRIVIAL_GEOMETRY",
        severity: "error",
        componentName: compName,
        message: "Mesh contains zero vertices.",
        suggestedFix: "Rebuild component geometry.",
      });
      continue;
    }

    const pos = geo.attributes.position;
    const vCount = pos.count;
    totalVertices += vCount;

    for (let i = 0; i < vCount; i++) {
      if (!Number.isFinite(pos.getX(i)) || !Number.isFinite(pos.getY(i)) || !Number.isFinite(pos.getZ(i))) {
        nanVertices += 1;
      }
    }

    const idx = geo.index;
    const tCount = idx ? Math.floor(idx.count / 3) : Math.floor(vCount / 3);
    totalTriangles += tCount;

    let localDegen = 0;
    for (let t = 0; t < tCount; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      a.fromBufferAttribute(pos, i0);
      b.fromBufferAttribute(pos, i1);
      c.fromBufferAttribute(pos, i2);
      ab.subVectors(b, a);
      ac.subVectors(c, a);
      const areaSq = ab.cross(ac).lengthSq();
      if (areaSq < 1e-14) {
        localDegen += 1;
      }
    }
    degenerateTriangles += localDegen;
    if (localDegen > 0) {
      issues.push({
        code: "DEGENERATE_TRIANGLES",
        severity: "warning",
        componentName: compName,
        message: `${localDegen} zero-area degenerate triangles found.`,
        suggestedFix: "Strip degenerate triangles and weld overlapping vertices.",
      });
    }

    const hasNormals = Boolean(geo.attributes.normal && geo.attributes.normal.count === vCount);
    if (!hasNormals) {
      missingNormalsCount += 1;
      issues.push({
        code: "MISSING_NORMALS",
        severity: "error",
        componentName: compName,
        message: "Component is missing vertex normals.",
        suggestedFix: "Compute vertex normals.",
      });
    }

    const hasUvs = Boolean(geo.attributes.uv && geo.attributes.uv.count === vCount);
    if (!hasUvs) {
      missingUvCount += 1;
      issues.push({
        code: "MISSING_UVS",
        severity: "warning",
        componentName: compName,
        message: "Component has no UV texture coordinates.",
        suggestedFix: "Generate box-projected UV coordinates.",
      });
    }

    const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    if (!mat) {
      missingMaterialCount += 1;
      issues.push({
        code: "MISSING_MATERIAL",
        severity: "error",
        componentName: compName,
        message: "Mesh has no assigned PBR material.",
        suggestedFix: "Assign default PBR material.",
      });
    }

    // Check face orientation via signed volume on substantial meshes
    if (tCount >= 12) {
      const vol = computeSignedVolume(geo);
      if (vol < -1e-5) {
        invertedWindingMeshes += 1;
        issues.push({
          code: "INVERTED_WINDING",
          severity: "warning",
          componentName: compName,
          message: "Mesh faces appear inverted (negative signed volume).",
          suggestedFix: "Flip triangle winding order and recompute normals.",
        });
      }
    }

    const worldBox = new THREE.Box3().setFromObject(mesh);
    const boxSize = new THREE.Vector3();
    worldBox.getSize(boxSize);
    if (boxSize.x < 1e-4 || boxSize.y < 1e-4 || boxSize.z < 1e-4) {
      issues.push({
        code: "TRIVIAL_GEOMETRY",
        severity: "error",
        componentName: compName,
        message: `Mesh "${compName}" has collapsed/zero bounding dimension.`,
        suggestedFix: "Rebuild component with non-zero thickness.",
      });
    }

    meshBoxes.push({ mesh, box: worldBox });
    components.push({
      name: compName,
      vertexCount: vCount,
      triangleCount: tCount,
      materialName: mat?.name || "DefaultMaterial",
      boundsMin: [
        Number(worldBox.min.x.toFixed(3)),
        Number(worldBox.min.y.toFixed(3)),
        Number(worldBox.min.z.toFixed(3)),
      ],
      boundsMax: [
        Number(worldBox.max.x.toFixed(3)),
        Number(worldBox.max.y.toFixed(3)),
        Number(worldBox.max.z.toFixed(3)),
      ],
      hasUvs,
      hasNormals,
    });
  }

  // Connectivity graph check across bounding boxes (touching within 0.06m tolerance)
  const disconnectedComponents: string[] = [];
  if (meshBoxes.length > 1) {
    // Seed BFS from largest bounding-volume primary component
    let anchorIdx = 0;
    let bestVol = -1;
    const sizeVec = new THREE.Vector3();
    for (let i = 0; i < meshBoxes.length; i++) {
      meshBoxes[i].box.getSize(sizeVec);
      const vol = sizeVec.x * sizeVec.y * sizeVec.z;
      if (vol > bestVol) {
        bestVol = vol;
        anchorIdx = i;
      }
    }

    const visited = new Set<number>([anchorIdx]);
    const queue = [anchorIdx];
    const tolerance = 0.06;

    while (queue.length > 0) {
      const curr = queue.shift()!;
      const expanded = meshBoxes[curr].box.clone().expandByScalar(tolerance);
      for (let j = 0; j < meshBoxes.length; j++) {
        if (visited.has(j)) continue;
        if (expanded.intersectsBox(meshBoxes[j].box)) {
          visited.add(j);
          queue.push(j);
        }
      }
    }

    for (let i = 0; i < meshBoxes.length; i++) {
      if (!visited.has(i)) {
        const name = meshBoxes[i].mesh.name || `part_${i}`;
        disconnectedComponents.push(name);
        issues.push({
          code: "DISCONNECTED_COMPONENT",
          severity: "warning",
          componentName: name,
          message: `Component "${name}" is separated/floating away from the main assembly.`,
          suggestedFix: "Snap component toward nearest connected anchor.",
        });
      }
    }
  }

  const fullBox = new THREE.Box3().setFromObject(root);
  const fullSize = new THREE.Vector3();
  if (!fullBox.isEmpty()) fullBox.getSize(fullSize);
  const groundMinY = fullBox.isEmpty() ? 0 : fullBox.min.y;

  // Check ground-contact tagged parts & left/right symmetry alignment
  const leftBoxes = new Map<string, THREE.Box3>();
  const rightBoxes = new Map<string, THREE.Box3>();
  for (const item of meshBoxes) {
    const name = item.mesh.name || "";
    if (item.mesh.userData?.groundContact === true && item.box.min.y - groundMinY > 0.09) {
      issues.push({
        code: "FLOATING_ABOVE_GROUND",
        severity: "warning",
        componentName: name,
        message: `Ground-contact component "${name}" is ${(item.box.min.y - groundMinY).toFixed(3)}m above lowest ground plane.`,
        suggestedFix: "Lower ground-contact assembly onto y = 0.",
      });
    }
    if (/(?:_L$|_Left$|_FL$|_RL$|_FR$|_RR$|_R$|_Right$)/i.test(name)) {
      if (/(?:_L$|_Left$|_FL$|_RL$)/i.test(name)) {
        leftBoxes.set(name.replace(/(?:_L$|_Left$|_FL$|_RL$)/i, ""), item.box);
      } else {
        rightBoxes.set(name.replace(/(?:_R$|_Right$|_FR$|_RR$)/i, ""), item.box);
      }
    }
  }
  for (const [baseKey, lBox] of leftBoxes.entries()) {
    const rBox = rightBoxes.get(baseKey);
    if (rBox && Math.abs(lBox.min.y - rBox.min.y) > 0.09) {
      issues.push({
        code: "FLOATING_ABOVE_GROUND",
        severity: "warning",
        componentName: baseKey,
        message: `Symmetric pair "${baseKey}" has vertical Y offset mismatch (${Math.abs(lBox.min.y - rBox.min.y).toFixed(3)}m).`,
        suggestedFix: "Align left/right symmetric pair Y height.",
      });
    }
  }

  if (Math.abs(groundMinY) > 0.05) {
    issues.push({
      code: "FLOATING_ABOVE_GROUND",
      severity: "warning",
      componentName: root.name,
      message: `Model base minY is ${groundMinY.toFixed(3)}m instead of resting on ground plane y = 0.`,
      suggestedFix: "Re-ground assembly at y = 0.",
    });
  }

  if (meshes.length === 1 && totalTriangles <= 24) {
    issues.push({
      code: "TRIVIAL_GEOMETRY",
      severity: "error",
      componentName: root.name,
      message: "Generated asset is a trivial single low-poly primitive.",
      suggestedFix: "Decompose into detailed multi-component geometry.",
    });
  } else if (meshes.length < minExpectedComponents) {
    issues.push({
      code: "LOW_COMPONENT_COUNT",
      severity: "warning",
      componentName: root.name,
      message: `Assembly has ${meshes.length} components (expected at least ${minExpectedComponents} for requested detail).`,
      suggestedFix: "Add secondary and accent sub-components.",
    });
  }

  const hasHardError =
    nanVertices > 0 ||
    missingNormalsCount > 0 ||
    missingMaterialCount > 0 ||
    (meshes.length === 1 && totalTriangles <= 24) ||
    disconnectedComponents.length > 0;

  return {
    passed: !hasHardError && issues.length === 0,
    attempt,
    totalMeshes: meshes.length,
    totalVertices,
    totalTriangles,
    degenerateTriangles,
    nanVertices,
    missingNormalsCount,
    invertedWindingMeshes,
    missingUvCount,
    missingMaterialCount,
    disconnectedComponents,
    groundMinY: Number(groundMinY.toFixed(4)),
    boundsSize: [
      Number(fullSize.x.toFixed(3)),
      Number(fullSize.y.toFixed(3)),
      Number(fullSize.z.toFixed(3)),
    ],
    components,
    issues,
  };
}
