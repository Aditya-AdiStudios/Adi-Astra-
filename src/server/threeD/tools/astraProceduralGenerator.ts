import * as THREE from "three";
import type {
  ProceduralAssemblyBlueprint,
  ProceduralComponentSpec,
  ProceduralMaterialSpec,
  ProceduralSymmetryMode,
} from "../types.ts";
import { buildGeometryForComponent, performMeshBoolean } from "./astraGeometryBuilder.ts";

/**
 * Tool 2: Astra Procedural Generator
 * Converts a Gemini component-based ProceduralAssemblyBlueprint into a named,
 * hierarchical Three.js Group using Astra Geometry Builder + Material bindings.
 */

function createSymmetryTransforms(
  comp: ProceduralComponentSpec
): Array<{ suffix: string; pos: THREE.Vector3; rot: THREE.Euler }> {
  const basePos = new THREE.Vector3(...comp.position);
  const baseRot = new THREE.Euler(
    THREE.MathUtils.degToRad(comp.rotationDeg[0]),
    THREE.MathUtils.degToRad(comp.rotationDeg[1]),
    THREE.MathUtils.degToRad(comp.rotationDeg[2])
  );

  const sym: ProceduralSymmetryMode = comp.symmetry || "none";
  if (sym === "none") {
    return [{ suffix: "", pos: basePos, rot: baseRot }];
  }

  if (sym === "mirror_x") {
    if (Math.abs(basePos.x) < 0.01) {
      return [{ suffix: "", pos: basePos, rot: baseRot }];
    }
    return [
      { suffix: "_R", pos: basePos, rot: baseRot },
      {
        suffix: "_L",
        pos: new THREE.Vector3(-basePos.x, basePos.y, basePos.z),
        rot: new THREE.Euler(baseRot.x, -baseRot.y, -baseRot.z),
      },
    ];
  }

  if (sym === "mirror_z") {
    if (Math.abs(basePos.z) < 0.01) {
      return [{ suffix: "", pos: basePos, rot: baseRot }];
    }
    return [
      { suffix: "_F", pos: basePos, rot: baseRot },
      {
        suffix: "_B",
        pos: new THREE.Vector3(basePos.x, basePos.y, -basePos.z),
        rot: new THREE.Euler(-baseRot.x, -baseRot.y, baseRot.z),
      },
    ];
  }

  const radialCount =
    sym === "radial_3" ? 3 : sym === "radial_4" ? 4 : sym === "radial_6" ? 6 : 8;
  const results: Array<{ suffix: string; pos: THREE.Vector3; rot: THREE.Euler }> = [];
  for (let i = 0; i < radialCount; i++) {
    const angle = (i * Math.PI * 2) / radialCount;
    const rotatedPos = basePos.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), angle);
    const euler = new THREE.Euler(baseRot.x, baseRot.y + angle, baseRot.z);
    results.push({ suffix: `_${i + 1}`, pos: rotatedPos, rot: euler });
  }
  return results;
}

export interface ProceduralBuildResult {
  root: THREE.Group;
  materialSpecsByName: Map<string, ProceduralMaterialSpec>;
}

export function buildProceduralSceneFromBlueprint(
  blueprint: ProceduralAssemblyBlueprint
): ProceduralBuildResult {
  const root = new THREE.Group();
  root.name = blueprint.title.replace(/[^\w\s-]/g, "").trim() || "AdiAstraAssembly";

  const matSpecMap = new Map<string, ProceduralMaterialSpec>();
  const threeMaterials = new Map<string, THREE.MeshStandardMaterial>();
  const materialSpecsByName = new Map<string, ProceduralMaterialSpec>();

  for (const mSpec of blueprint.materials) {
    matSpecMap.set(mSpec.id, mSpec);
    const isTransparent = mSpec.opacity !== undefined && mSpec.opacity < 0.98;
    const mat = new THREE.MeshStandardMaterial({
      name: mSpec.name || mSpec.id,
      color: new THREE.Color(mSpec.colorHex),
      roughness: mSpec.roughness,
      metalness: mSpec.metalness,
      transparent: isTransparent,
      opacity: mSpec.opacity ?? 1.0,
      emissive: mSpec.emissiveHex ? new THREE.Color(mSpec.emissiveHex) : new THREE.Color(0x000000),
      emissiveIntensity: mSpec.emissiveIntensity ?? 0,
    });
    mat.userData.astraPattern = mSpec.pattern;
    mat.userData.astraMaterialSpec = mSpec;
    threeMaterials.set(mSpec.id, mat);
    materialSpecsByName.set(mat.name, mSpec);
  }

  const defaultMat =
    threeMaterials.values().next().value ||
    new THREE.MeshStandardMaterial({
      name: "DefaultPBR",
      color: 0x94a3b8,
      roughness: 0.42,
      metalness: 0.35,
    });

  // Separate solid geometry parts from boolean cutters
  const solidSpecs = blueprint.components.filter((c) => c.geometryType !== "boolean_cut");
  const cutterSpecs = blueprint.components.filter((c) => c.geometryType === "boolean_cut");

  const meshesById = new Map<string, THREE.Mesh[]>();
  const pendingAttachments: Array<{
    mesh: THREE.Mesh;
    parentId?: string;
    instanceIndex: number;
  }> = [];

  for (const comp of solidSpecs) {
    const mat = threeMaterials.get(comp.materialId) || defaultMat;
    const transforms = createSymmetryTransforms(comp);
    const createdMeshes: THREE.Mesh[] = [];

    transforms.forEach((tf, idx) => {
      const geo = buildGeometryForComponent(comp);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = `${comp.name}${tf.suffix}`.slice(0, 64);
      mesh.position.copy(tf.pos);
      mesh.rotation.copy(tf.rot);
      mesh.scale.set(...comp.scale);
      mesh.userData.componentId = comp.id;
      mesh.userData.parentId = comp.parentId;
      mesh.userData.role = comp.role;
      mesh.userData.semanticRole = comp.semanticRole;
      mesh.userData.geometryType = comp.geometryType;
      mesh.userData.connectsTo = comp.connectsTo;
      mesh.userData.attachmentPoint = comp.attachmentPoint;
      mesh.userData.groundContact = comp.groundContact;
      mesh.updateMatrix();
      createdMeshes.push(mesh);
      pendingAttachments.push({
        mesh,
        parentId: comp.parentId,
        instanceIndex: idx,
      });
    });
    meshesById.set(comp.id, createdMeshes);
  }

  // Attach meshes to their logical parentId (falling back to root if omitted or circular)
  const wouldCreateCycle = (child: THREE.Object3D, candidateParent: THREE.Object3D): boolean => {
    let cursor: THREE.Object3D | null = candidateParent;
    while (cursor) {
      if (cursor === child) return true;
      cursor = cursor.parent;
    }
    return false;
  };

  for (const item of pendingAttachments) {
    const parentList = item.parentId ? meshesById.get(item.parentId) : undefined;
    if (parentList && parentList.length > 0) {
      const chosenParent = parentList[item.instanceIndex % parentList.length];
      if (!wouldCreateCycle(item.mesh, chosenParent)) {
        chosenParent.add(item.mesh);
        continue;
      }
    }
    root.add(item.mesh);
  }

  root.updateMatrixWorld(true);

  // Execute CSG boolean cutters against target components using world matrices
  for (const cutter of cutterSpecs) {
    const targetId = cutter.dimensions?.cutTargetId || cutter.parentId;
    const targets = targetId ? meshesById.get(targetId) : undefined;
    if (!targets || targets.length === 0) continue;

    const cutterBaseGeo = buildGeometryForComponent(cutter);
    const cutterTransforms = createSymmetryTransforms(cutter);

    for (const targetMesh of targets) {
      targetMesh.updateMatrixWorld(true);
      const targetWorldGeo = targetMesh.geometry.clone().applyMatrix4(targetMesh.matrixWorld);
      let workingGeo = targetWorldGeo;

      for (const ctf of cutterTransforms) {
        const cutterLocalMat = new THREE.Matrix4().compose(
          ctf.pos,
          new THREE.Quaternion().setFromEuler(ctf.rot),
          new THREE.Vector3(...cutter.scale)
        );
        const parentWorld =
          cutter.parentId && meshesById.get(cutter.parentId)?.[0]
            ? meshesById.get(cutter.parentId)![0].matrixWorld
            : new THREE.Matrix4();
        const cutterWorldMat = parentWorld.clone().multiply(cutterLocalMat);
        const cutterWorldGeo = cutterBaseGeo.clone().applyMatrix4(cutterWorldMat);
        const cutRes = performMeshBoolean(
          workingGeo,
          cutterWorldGeo,
          cutter.dimensions?.booleanOperation || "subtract"
        );
        if (cutRes !== workingGeo) workingGeo.dispose();
        workingGeo = cutRes;
        cutterWorldGeo.dispose();
      }

      // Convert result back to targetMesh local space
      const invMat = targetMesh.matrixWorld.clone().invert();
      workingGeo.applyMatrix4(invMat);
      targetMesh.geometry.dispose();
      targetMesh.geometry = workingGeo;
    }

    cutterBaseGeo.dispose();
  }

  // Ground assembly nicely at y = 0 and center X/Z around origin by shifting ONLY top-level children
  root.updateMatrixWorld(true);
  const fullBox = new THREE.Box3().setFromObject(root);
  if (!fullBox.isEmpty()) {
    const center = new THREE.Vector3();
    fullBox.getCenter(center);
    for (const child of root.children) {
      child.position.x -= center.x;
      child.position.z -= center.z;
      child.position.y -= fullBox.min.y;
    }
  }
  root.updateMatrixWorld(true);

  return { root, materialSpecsByName };
}
