import { ThinkingLevel, Type } from "@google/genai";
import * as THREE from "three";
import { getAI, hasGeminiApiKey, isModelExhausted, markModelCooldownFromError } from "../../core/aiClients.js";
import type {
  Gemini3DSpec,
  ObjectCategoryId,
  ProceduralAssemblyBlueprint,
  SemanticCheckItem,
  SemanticPreviewAngle,
  SemanticValidationReport,
  ThreeDQualityLevel,
} from "../types.js";
import { classifyObjectCategory, getCategoryTemplateDefinition } from "./astraObjectTemplates.js";
import { encodeRgbaPng } from "./astraTextureStudio.js";

/**
 * Tool 10: Astra Semantic 3D Inspector
 * Combines:
 * 1. Pure-Node depth-buffered multi-angle 3D renderer (front, back, left, right, top, perspective)
 * 2. Object-category configurable structural & aspect-ratio validation
 * 3. Gemini Vision inspection of rendered views against the user prompt
 */

const VISION_INSPECTOR_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3-flash-preview",
  "gemini-3.1-flash-lite",
  "gemini-4-hydrogen",
];

const SPECIALIZED_CURVED_GEOMETRY_TYPES = new Set([
  "loft",
  "lathe",
  "tube",
  "extrude",
  "hollow_cylinder",
  "airfoil_blade",
  "gimbal_yoke",
  "aerodynamic_arm",
  "gear",
  "thread",
  "subdivided_hull",
  "treaded_tire",
  "wheel_rim",
  "hydraulic_cylinder",
  "tracked_tread",
  "cab_frame",
  "beveled_panel",
  "swept_wing",
  "canopy_bubble",
  "jet_intake",
  "afterburner_nozzle",
]);

const SEMANTIC_VISION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    matchesRequestedObject: {
      type: Type.BOOLEAN,
      description: "True only if the rendered 3D model clearly depicts the requested object and NOT a generic block or wrong object.",
    },
    detectedObjectLabel: {
      type: Type.STRING,
      description: "What the rendered 3D views actually look like to a human observer (e.g., 'Quadcopter drone with 4 rotors and camera gimbal', or 'Tall rectangular block').",
    },
    semanticScore: {
      type: Type.NUMBER,
      description: "0 to 100 visual fidelity and structural accuracy score matching the user request.",
    },
    silhouetteMatches: {
      type: Type.BOOLEAN,
      description: "True if overall silhouette, orientation, and proportions match the requested subject.",
    },
    silhouetteNotes: { type: Type.STRING },
    missingComponents: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    dimensionOrPlacementIssues: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    recommendedFixes: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
  },
  required: [
    "matchesRequestedObject",
    "detectedObjectLabel",
    "semanticScore",
    "silhouetteMatches",
    "silhouetteNotes",
    "missingComponents",
    "dimensionOrPlacementIssues",
    "recommendedFixes",
  ],
};

interface RasterTriangle {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  cx: number;
  cy: number;
  cz: number;
  r: number;
  g: number;
  b: number;
}

function edgeFn(ax: number, ay: number, bx: number, by: number, px: number, py: number): number {
  return (px - ax) * (by - ay) - (py - ay) * (bx - ax);
}

function renderSceneViewPng(
  root: THREE.Group,
  box: THREE.Box3,
  angle: SemanticPreviewAngle,
  size = 256
): Buffer {
  const center = new THREE.Vector3();
  const dim = new THREE.Vector3();
  box.getCenter(center);
  box.getSize(dim);

  const radius = Math.max(0.2, Math.hypot(dim.x, dim.y, dim.z) * 0.55);
  const fovDeg = 36;
  const dist = (radius / Math.tan(THREE.MathUtils.degToRad(fovDeg * 0.5))) * 1.18;

  const cam = new THREE.PerspectiveCamera(fovDeg, 1, Math.max(0.02, dist * 0.05), dist * 6);
  switch (angle) {
    case "front":
      cam.position.set(center.x, center.y, center.z + dist);
      cam.up.set(0, 1, 0);
      break;
    case "back":
      cam.position.set(center.x, center.y, center.z - dist);
      cam.up.set(0, 1, 0);
      break;
    case "left":
      cam.position.set(center.x - dist, center.y, center.z);
      cam.up.set(0, 1, 0);
      break;
    case "right":
      cam.position.set(center.x + dist, center.y, center.z);
      cam.up.set(0, 1, 0);
      break;
    case "top":
      cam.position.set(center.x, center.y + dist, center.z + 0.001);
      cam.up.set(0, 0, -1);
      break;
    case "perspective":
    default:
      cam.position.set(center.x + dist * 0.72, center.y + dist * 0.48, center.z + dist * 0.76);
      cam.up.set(0, 1, 0);
      break;
  }
  cam.lookAt(center);
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();

  const viewProj = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
  const keyLightDir = new THREE.Vector3(0.55, 0.78, 0.48).normalize();
  const fillLightDir = new THREE.Vector3(-0.6, 0.25, -0.5).normalize();

  const tris: RasterTriangle[] = [];
  const va = new THREE.Vector3();
  const vb = new THREE.Vector3();
  const vc = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const fn = new THREE.Vector3();
  const normalMat = new THREE.Matrix3();

  root.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    const pos = mesh.geometry?.attributes?.position;
    if (!pos) return;

    const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial | undefined;
    const baseCol = mat?.color ? mat.color : new THREE.Color(0x8899aa);
    const isGlass = (mat?.opacity !== undefined && mat.opacity < 0.85) || mat?.userData?.astraPattern === "glass_optic";
    const rBase = isGlass ? 115 : Math.round(baseCol.r * 255);
    const gBase = isGlass ? 185 : Math.round(baseCol.g * 255);
    const bBase = isGlass ? 235 : Math.round(baseCol.b * 255);

    normalMat.getNormalMatrix(mesh.matrixWorld);
    const idx = mesh.geometry.index;
    const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
    const step = triCount > 12000 ? 2 : 1; // Cap extreme density triangles cleanly while keeping silhouette crisp

    for (let t = 0; t < triCount; t += step) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;

      va.fromBufferAttribute(pos, i0).applyMatrix4(mesh.matrixWorld);
      vb.fromBufferAttribute(pos, i1).applyMatrix4(mesh.matrixWorld);
      vc.fromBufferAttribute(pos, i2).applyMatrix4(mesh.matrixWorld);

      ab.subVectors(vb, va);
      ac.subVectors(vc, va);
      fn.crossVectors(ab, ac);
      if (fn.lengthSq() < 1e-12) continue;
      fn.normalize();

      const keyDiff = Math.max(0, fn.dot(keyLightDir));
      const fillDiff = Math.max(0, fn.dot(fillLightDir)) * 0.35;
      const hemi = 0.28 + 0.14 * (fn.y * 0.5 + 0.5);
      const shade = Math.min(1.18, hemi + keyDiff * 0.72 + fillDiff);

      va.applyMatrix4(viewProj);
      vb.applyMatrix4(viewProj);
      vc.applyMatrix4(viewProj);

      if (
        (va.z < -1 || va.z > 1) &&
        (vb.z < -1 || vb.z > 1) &&
        (vc.z < -1 || vc.z > 1)
      ) {
        continue;
      }

      tris.push({
        ax: (va.x * 0.5 + 0.5) * size,
        ay: (1 - (va.y * 0.5 + 0.5)) * size,
        az: va.z,
        bx: (vb.x * 0.5 + 0.5) * size,
        by: (1 - (vb.y * 0.5 + 0.5)) * size,
        bz: vb.z,
        cx: (vc.x * 0.5 + 0.5) * size,
        cy: (1 - (vc.y * 0.5 + 0.5)) * size,
        cz: vc.z,
        r: Math.max(12, Math.min(255, Math.round(rBase * shade))),
        g: Math.max(12, Math.min(255, Math.round(gBase * shade))),
        b: Math.max(12, Math.min(255, Math.round(bBase * shade))),
      });
    }
  });

  // Clean light-neutral studio gradient background so dark & light objects have strong contrast for Vision
  const pixels = new Uint8Array(size * size * 4);
  const zBuffer = new Float32Array(size * size);
  zBuffer.fill(Infinity);

  for (let y = 0; y < size; y++) {
    const grad = 236 - Math.round((y / size) * 28);
    for (let x = 0; x < size; x++) {
      const p4 = (y * size + x) * 4;
      pixels[p4] = grad - 6;
      pixels[p4 + 1] = grad - 2;
      pixels[p4 + 2] = grad + 6;
      pixels[p4 + 3] = 255;
    }
  }

  for (const tri of tris) {
    let minX = Math.max(0, Math.floor(Math.min(tri.ax, tri.bx, tri.cx)));
    let maxX = Math.min(size - 1, Math.ceil(Math.max(tri.ax, tri.bx, tri.cx)));
    let minY = Math.max(0, Math.floor(Math.min(tri.ay, tri.by, tri.cy)));
    let maxY = Math.min(size - 1, Math.ceil(Math.max(tri.ay, tri.by, tri.cy)));
    if (minX > maxX || minY > maxY) continue;

    let area = edgeFn(tri.ax, tri.ay, tri.bx, tri.by, tri.cx, tri.cy);
    if (Math.abs(area) < 1e-4) continue;
    const sign = area > 0 ? 1 : -1;
    area = Math.abs(area);

    for (let y = minY; y <= maxY; y++) {
      const py = y + 0.5;
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5;
        const w0 = sign * edgeFn(tri.bx, tri.by, tri.cx, tri.cy, px, py);
        const w1 = sign * edgeFn(tri.cx, tri.cy, tri.ax, tri.ay, px, py);
        const w2 = sign * edgeFn(tri.ax, tri.ay, tri.bx, tri.by, px, py);
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;

        const z = (w0 * tri.az + w1 * tri.bz + w2 * tri.cz) / area;
        const pIdx = y * size + x;
        if (z < zBuffer[pIdx]) {
          zBuffer[pIdx] = z;
          const p4 = pIdx * 4;
          pixels[p4] = tri.r;
          pixels[p4 + 1] = tri.g;
          pixels[p4 + 2] = tri.b;
        }
      }
    }
  }

  return encodeRgbaPng(size, size, pixels);
}

export function renderMultiAnglePreviews(
  root: THREE.Group,
  size = 256
): { views: Record<SemanticPreviewAngle, Buffer>; renderedAngles: SemanticPreviewAngle[] } {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  if (box.isEmpty()) {
    box.set(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5));
  }

  const angles: SemanticPreviewAngle[] = ["front", "back", "left", "right", "top", "perspective"];
  const views = {} as Record<SemanticPreviewAngle, Buffer>;
  for (const ang of angles) {
    views[ang] = renderSceneViewPng(root, box, ang, size);
  }
  return { views, renderedAngles: angles };
}

function collectMeshDescriptorTokens(root: THREE.Group, blueprint?: ProceduralAssemblyBlueprint | null): string[] {
  const tokens: string[] = [];
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const role = obj.userData?.semanticRole ? ` ${obj.userData.semanticRole}` : "";
      tokens.push(`${obj.name || "mesh"}${role}`);
    }
  });
  if (tokens.length === 0 && blueprint) {
    for (const c of blueprint.components) {
      tokens.push(`${c.name} ${c.semanticRole || ""}`);
    }
  }
  return tokens;
}

export async function inspectSemantics3D(options: {
  root: THREE.Group;
  prompt: string;
  blueprint?: ProceduralAssemblyBlueprint | null;
  spec?: Gemini3DSpec | null;
  quality: ThreeDQualityLevel;
  attempt: number;
  enableVision?: boolean;
  isCloudMesh?: boolean;
  abortSignal?: AbortSignal;
}): Promise<SemanticValidationReport> {
  const category: ObjectCategoryId = classifyObjectCategory(
    options.prompt,
    options.blueprint?.objectCategory || options.spec?.objectCategory || options.blueprint?.category || options.spec?.category
  );
  const templateDef = getCategoryTemplateDefinition(category);

  options.root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(options.root);
  const bounds = new THREE.Vector3();
  if (!box.isEmpty()) box.getSize(bounds);
  const sceneMinY = box.isEmpty() ? 0 : box.min.y;

  const tokens = collectMeshDescriptorTokens(options.root, options.blueprint);

  interface MeshEntry {
    name: string;
    role: string;
    geometryType: string;
    groundContact: boolean;
    tris: number;
    hasUv: boolean;
    hasNormal: boolean;
    box: THREE.Box3;
    center: THREE.Vector3;
    size: THREE.Vector3;
    materialKey: string;
  }

  const meshEntries: MeshEntry[] = [];
  let totalTriangles = 0;
  let specializedCount = 0;
  let uvReadyCount = 0;
  let normalReadyCount = 0;
  const distinctMaterials = new Set<string>();

  options.root.traverse((o) => {
    if (!(o as THREE.Mesh).isMesh) return;
    const mesh = o as THREE.Mesh;
    const geo = mesh.geometry;
    const pos = geo?.attributes?.position;
    const vCount = pos ? pos.count : 0;
    const triCount = geo?.index
      ? Math.floor(geo.index.count / 3)
      : Math.floor(vCount / 3);
    totalTriangles += triCount;

    const hasUv = Boolean(geo?.attributes?.uv && geo.attributes.uv.count === vCount && vCount > 0);
    const hasNormal = Boolean(geo?.attributes?.normal && geo.attributes.normal.count === vCount && vCount > 0);
    if (hasUv) uvReadyCount++;
    if (hasNormal) normalReadyCount++;

    const geoType = String(mesh.userData?.geometryType || "");
    if (SPECIALIZED_CURVED_GEOMETRY_TYPES.has(geoType) || triCount >= 48) {
      specializedCount++;
    }

    const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    const matKey = mat ? `${mat.name || "mat"}_${(mat as THREE.MeshStandardMaterial).color?.getHexString?.() || "std"}` : "none";
    distinctMaterials.add(matKey);

    const mBox = new THREE.Box3().setFromObject(mesh);
    const mCenter = new THREE.Vector3();
    const mSize = new THREE.Vector3();
    if (!mBox.isEmpty()) {
      mBox.getCenter(mCenter);
      mBox.getSize(mSize);
    }

    meshEntries.push({
      name: mesh.name || "mesh",
      role: String(mesh.userData?.semanticRole || ""),
      geometryType: geoType,
      groundContact: Boolean(mesh.userData?.groundContact),
      tris: triCount,
      hasUv,
      hasNormal,
      box: mBox,
      center: mCenter,
      size: mSize,
      materialKey: matKey,
    });
  });

  const meshCount = meshEntries.length;

  // 1. Evaluate configurable category structural rules
  const checks: SemanticCheckItem[] = [];
  const missingComponents: string[] = [];
  const dimensionOrPlacementIssues: string[] = [];
  const recommendedFixes: string[] = [];
  const attachmentIssues: string[] = [];
  let criticalFailures = 0;
  let spatialFailures = 0;

  if (!options.isCloudMesh) {
    for (const rule of templateDef.requiredRules) {
      const matched = tokens.filter((t) => rule.keywords.test(t));
      const passed = matched.length >= rule.minCount;
      if (!passed) {
        missingComponents.push(`${rule.label} (expected >= ${rule.minCount}, found ${matched.length})`);
        if (rule.critical) criticalFailures++;
      }
      checks.push({
        id: rule.id,
        label: rule.label,
        requiredCount: rule.minCount,
        actualCount: matched.length,
        passed,
        detail: passed
          ? `Found ${matched.length} matching component(s).`
          : `Missing ${rule.minCount - matched.length} required part(s).`,
      });
    }
  } else {
    // Cloud GLBs (Tripo/fal) frequently export merged watertight meshes rather than named CAD nodes
    const meshNonTrivial = meshCount >= 1 && totalTriangles > 48;
    checks.push({
      id: "cloud_mesh_density",
      label: "Cloud PBR Mesh Richness",
      requiredCount: 1,
      actualCount: meshNonTrivial ? 1 : 0,
      passed: meshNonTrivial,
      detail: `${meshCount} mesh node(s), ${totalTriangles.toLocaleString()} triangles.`,
    });
    if (!meshNonTrivial) {
      criticalFailures++;
      dimensionOrPlacementIssues.push(`Cloud GLB contains insufficient geometry (${totalTriangles} triangles).`);
    }
  }

  // Reject single-box or trivially sparse assemblies even if named with keywords
  const isTrivialSingleBox =
    (!options.isCloudMesh && category !== "generic_prop" && (meshCount < 4 || totalTriangles <= 72)) ||
    (options.isCloudMesh && (meshCount === 0 || totalTriangles <= 48));

  if (isTrivialSingleBox) {
    criticalFailures++;
    dimensionOrPlacementIssues.push(
      `Assembly is too sparse/primitive (${meshCount} mesh(es), ${totalTriangles} triangles) for ${templateDef.displayName}.`
    );
    recommendedFixes.push("Construct multi-component silhouette with curved/mechanical geometry.");
  }

  // 2. Evaluate category orientation & bounding aspect ratio
  const aspectCheck = templateDef.aspectRule.check(bounds.x, bounds.y, bounds.z);
  const aspectPassed = options.isCloudMesh ? bounds.x > 0.05 && bounds.y > 0.05 && bounds.z > 0.05 : aspectCheck.ok;
  checks.push({
    id: "aspect_orientation",
    label: "Orientation & aspect ratio",
    requiredCount: 1,
    actualCount: aspectPassed ? 1 : 0,
    passed: aspectPassed,
    detail: aspectPassed
      ? `Bounds ${bounds.x.toFixed(2)} x ${bounds.y.toFixed(2)} x ${bounds.z.toFixed(2)}m match ${templateDef.displayName} orientation.`
      : aspectCheck.issue || "Object aspect ratio mismatch.",
  });
  if (!aspectPassed && aspectCheck.issue) {
    dimensionOrPlacementIssues.push(aspectCheck.issue);
    recommendedFixes.push(templateDef.orientationRule);
  }

  // 3. Real 3D Spatial & Geometric Proportion Verification on world Box3 meshes
  if (!options.isCloudMesh && meshCount > 0) {
    // 3a. Ground-contact parts must sit near sceneMinY
    const groundedParts = meshEntries.filter((m) => {
      const text = `${m.name} ${m.role}`;
      if (/steering_wheel|flywheel|wheelhouse|hubcap/i.test(text)) return false;
      return m.groundContact || /(?:tire|wheel|track|foot|tripod_leg)/i.test(text);
    });
    for (const gp of groundedParts) {
      if (gp.box.min.y - sceneMinY > 0.06) {
        const msg = `${gp.name} floats ${(gp.box.min.y - sceneMinY).toFixed(2)}m above ground plane.`;
        attachmentIssues.push(msg);
        dimensionOrPlacementIssues.push(msg);
      }
    }

    // 3b. Tractor spatial checks: rear tires >= 1.25x front tires, hood forward of cab/seat
    if (category === "tractor_vehicle") {
      const rearTires = meshEntries.filter((m) => /rear.*(tire|wheel)/i.test(m.name));
      const frontTires = meshEntries.filter((m) => /front.*(tire|wheel)/i.test(m.name));
      const avgRearDia =
        rearTires.length > 0
          ? rearTires.reduce((s, m) => s + Math.max(m.size.y, m.size.z), 0) / rearTires.length
          : 0;
      const avgFrontDia =
        frontTires.length > 0
          ? frontTires.reduce((s, m) => s + Math.max(m.size.y, m.size.z), 0) / frontTires.length
          : 0;
      const tireRatioOk = rearTires.length >= 2 && frontTires.length >= 2 && avgRearDia >= avgFrontDia * 1.25;
      checks.push({
        id: "tractor_wheel_asymmetry",
        label: "Tractor Rear/Front Wheel Proportion (>= 1.25x)",
        requiredCount: 1,
        actualCount: tireRatioOk ? 1 : 0,
        passed: tireRatioOk,
        detail: tireRatioOk
          ? `Rear tire avg ${avgRearDia.toFixed(2)}m vs front tire avg ${avgFrontDia.toFixed(2)}m (${(avgRearDia / Math.max(0.01, avgFrontDia)).toFixed(2)}x).`
          : `Rear wheels (${avgRearDia.toFixed(2)}m) must be >= 1.25x larger than front wheels (${avgFrontDia.toFixed(2)}m).`,
      });
      if (!tireRatioOk) {
        spatialFailures++;
        dimensionOrPlacementIssues.push("Tractor rear/front wheel size ratio check failed.");
      }

      const hoodMesh = meshEntries.find((m) => /hood|bonnet|nose/i.test(`${m.name} ${m.role}`));
      const cabMesh = meshEntries.find((m) => /cab|seat|rops|rollbar/i.test(`${m.name} ${m.role}`));
      if (hoodMesh && cabMesh && hoodMesh.center.z <= cabMesh.center.z) {
        const msg = "Tractor hood should sit forward (+Z) of the operator cab/seat.";
        attachmentIssues.push(msg);
        dimensionOrPlacementIssues.push(msg);
        spatialFailures++;
      }
    }

    // 3c. Quadcopter spatial check: >= 4 rotor/propeller parts spread across quadrants
    if (category === "quadcopter_drone") {
      const rotors = meshEntries.filter((m) => /prop|rotor|blade/i.test(`${m.name} ${m.role}`));
      const quadrants = new Set(rotors.map((r) => `${r.center.x >= 0 ? "R" : "L"}_${r.center.z >= 0 ? "F" : "B"}`));
      const spreadOk = rotors.length >= 4 && quadrants.size >= 3;
      checks.push({
        id: "quadcopter_rotor_spread",
        label: "Quadcopter 4-Quadrant Rotor Symmetry",
        requiredCount: 4,
        actualCount: rotors.length,
        passed: spreadOk,
        detail: `Detected ${rotors.length} rotor assemblies across ${quadrants.size} quadrants.`,
      });
      if (!spreadOk) {
        spatialFailures++;
        dimensionOrPlacementIssues.push("Quadcopter rotors are missing or collapsed onto a single quadrant.");
      }
    }

    // 3d. Excavator check: crawler tracks grounded + boom extending upward
    if (category === "construction_vehicle" && /excavator|digger|backhoe/i.test(options.prompt)) {
      const tracks = meshEntries.filter((m) => /track|crawler/i.test(`${m.name} ${m.role}`));
      const boomParts = meshEntries.filter((m) => /boom|stick|arm|bucket/i.test(`${m.name} ${m.role}`));
      const tracksMaxY = tracks.length > 0 ? Math.max(...tracks.map((t) => t.box.max.y)) : 0.4;
      const boomMaxY = boomParts.length > 0 ? Math.max(...boomParts.map((b) => b.box.max.y)) : 0;
      const excavatorOk = tracks.length >= 2 && boomParts.length >= 2 && boomMaxY > tracksMaxY * 1.4;
      checks.push({
        id: "excavator_articulation",
        label: "Excavator Tracks & Articulated Boom",
        requiredCount: 1,
        actualCount: excavatorOk ? 1 : 0,
        passed: excavatorOk,
        detail: `Crawler tracks (${tracks.length}) maxY=${tracksMaxY.toFixed(2)}m, boom maxY=${boomMaxY.toFixed(2)}m.`,
      });
      if (!excavatorOk) {
        spatialFailures++;
        dimensionOrPlacementIssues.push("Excavator requires twin crawler tracks and elevated articulated boom/bucket.");
      }
    }

    // 3e. Astronomical telescope check: optical tube elevated above tripod legs
    if (category === "astronomical_telescope") {
      const legs = meshEntries.filter((m) => /leg/i.test(`${m.name} ${m.role}`));
      const ota = meshEntries.find((m) => /tube|optical|ota|dew/i.test(`${m.name} ${m.role}`));
      const legAvgCenterY =
        legs.length > 0 ? legs.reduce((s, l) => s + l.center.y, 0) / legs.length : 0;
      const teleOk = legs.length >= 3 && Boolean(ota && ota.center.y > legAvgCenterY);
      checks.push({
        id: "telescope_elevation",
        label: "Telescope Tripod & Elevated Optical Tube",
        requiredCount: 1,
        actualCount: teleOk ? 1 : 0,
        passed: teleOk,
        detail: teleOk
          ? `${legs.length} tripod legs supporting elevated optical tube (centerY=${ota!.center.y.toFixed(2)}m).`
          : "Optical tube must be mounted above >= 3 tripod legs.",
      });
      if (!teleOk) {
        spatialFailures++;
        dimensionOrPlacementIssues.push("Telescope optical tube is not properly elevated on tripod mount.");
      }
    }

    // 3f. Fighter jet / fixed-wing aircraft check: symmetric wings, canopy, intakes/nozzles, wheeled landing gear
    if (category === "fixed_wing_aircraft") {
      const wings = meshEntries.filter((m) => /wing/i.test(`${m.name} ${m.role}`));
      const hasRightWing = wings.some((w) => w.center.x > 0.25);
      const hasLeftWing = wings.some((w) => w.center.x < -0.25);
      const hasCanopy = meshEntries.some((m) => /canopy|cockpit/i.test(`${m.name} ${m.role}`));
      const hasNozzle = meshEntries.some((m) => /nozzle|exhaust|afterburner/i.test(`${m.name} ${m.role}`));
      const hasIntake = meshEntries.some((m) => /intake/i.test(`${m.name} ${m.role}`));
      const gearWheels = meshEntries.filter((m) => /tire|wheel/i.test(`${m.name} ${m.role}`));
      const aircraftOk = hasRightWing && hasLeftWing && hasCanopy && hasNozzle && hasIntake && gearWheels.length >= 2;
      checks.push({
        id: "aircraft_aerospace_assembly",
        label: "Fighter Jet Wings, Canopy, Intakes, Nozzles & Wheels",
        requiredCount: 1,
        actualCount: aircraftOk ? 1 : 0,
        passed: aircraftOk,
        detail: `Wings L/R=${hasLeftWing}/${hasRightWing}, canopy=${hasCanopy}, intake=${hasIntake}, nozzle=${hasNozzle}, wheels=${gearWheels.length}.`,
      });
      if (!aircraftOk) {
        spatialFailures++;
        dimensionOrPlacementIssues.push("Fixed-wing aircraft requires symmetrical left/right wings, cockpit canopy, air intakes, exhaust nozzle, and landing gear wheels.");
      }
    }
  }

  const passedRulesCount = checks.filter((c) => c.passed).length;
  const ruleScore = Math.round((passedRulesCount / Math.max(1, checks.length)) * 100);

  // Granular quality sub-scores
  const structuralAccuracy = isTrivialSingleBox ? 25 : ruleScore;
  const specializedRatio = meshCount > 0 ? specializedCount / meshCount : 0;
  const triRichnessBonus = Math.min(20, Math.round(totalTriangles / 250));
  const geometricAccuracy = isTrivialSingleBox
    ? 20
    : Math.min(100, Math.round(62 + specializedRatio * 20 + triRichnessBonus - spatialFailures * 18));
  const surfaceQuality =
    meshCount > 0
      ? Math.round(((uvReadyCount + normalReadyCount) / (meshCount * 2)) * 100)
      : 0;
  const componentAlignment = Math.max(0, 100 - attachmentIssues.length * 15 - spatialFailures * 20);
  const materialQuality = Math.min(100, 55 + distinctMaterials.size * 10);

  // 4. Render multi-angle 3D preview PNGs
  const { views, renderedAngles } = renderMultiAnglePreviews(options.root, 240);

  // 5. Gemini Vision verification across perspective, top, front, and left renders
  let visionVerified = false;
  let visionModel: string | undefined;
  let detectedObjectLabel = templateDef.displayName;
  let silhouetteMatches = aspectPassed && criticalFailures === 0 && spatialFailures === 0 && !isTrivialSingleBox;
  let silhouetteNotes = aspectPassed
    ? `Structural & bounds check for ${templateDef.displayName} (${meshCount} meshes, ${totalTriangles.toLocaleString()} tris).`
    : aspectCheck.issue || "Bounds orientation warning.";
  let visionScore = Math.round(
    structuralAccuracy * 0.4 + geometricAccuracy * 0.35 + componentAlignment * 0.25
  );
  let matchesRequestedObject = silhouetteMatches;

  const shouldCallVision = options.enableVision !== false && hasGeminiApiKey();
  if (shouldCallVision) {
    let ai: ReturnType<typeof getAI> | null = null;
    try {
      ai = getAI();
    } catch {
      ai = null;
    }

    if (ai) {
      const inspectionPrompt = `Inspect these 4 rendered angles (PERSPECTIVE, TOP, FRONT, LEFT) of a generated 3D model.
User requested: "${options.prompt || options.blueprint?.title || templateDef.displayName}"
Expected category: ${templateDef.displayName}
Actual bounding box (meters WxHxD): ${bounds.x.toFixed(2)}m x ${bounds.y.toFixed(2)}m x ${bounds.z.toFixed(2)}m across ${meshCount} meshes (${totalTriangles} triangles).
Parts present: ${tokens.slice(0, 28).join(", ")}

Critically check:
1. Does this 3D object visually resemble what the user requested (NOT a crude rectangular block, stick slab, or unrecognizable blob)?
2. Is the orientation right (e.g., tractors horizontal with large rear treaded tires, smaller front wheels, sculpted hood, cab/ROPS, exhaust; drones wide horizontal X-Z with 4 arms & propellers; excavators on crawler tracks with articulated boom/bucket; telescopes on tripod)?
3. List any missing structural components or misaligned floating parts.`;

      const visionParts: any[] = [
        { text: "[View 1: PERSPECTIVE]" },
        { inlineData: { mimeType: "image/png", data: views.perspective.toString("base64") } },
        { text: "[View 2: TOP]" },
        { inlineData: { mimeType: "image/png", data: views.top.toString("base64") } },
        { text: "[View 3: FRONT]" },
        { inlineData: { mimeType: "image/png", data: views.front.toString("base64") } },
        { text: "[View 4: LEFT]" },
        { inlineData: { mimeType: "image/png", data: views.left.toString("base64") } },
        { text: inspectionPrompt },
      ];

      const tVisionStart = Date.now();
      for (const modelName of VISION_INSPECTOR_MODELS) {
        if (options.abortSignal?.aborted) break;
        if (isModelExhausted(modelName)) continue;
        if (Date.now() - tVisionStart > 16000) break;

        let timer: ReturnType<typeof setTimeout> | null = null;
        try {
          const response: any = await Promise.race([
            ai.models.generateContent({
              model: modelName,
              contents: [{ role: "user", parts: visionParts }],
              config: {
                systemInstruction:
                  "You are a strict 3D Quality Assurance Vision Inspector. Judge rendered 3D model geometry honestly. Never approve a generic block or wrong object.",
                ...(modelName.startsWith("gemini-4-")
                  ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
                  : modelName === "gemini-3.1-flash-lite"
                  ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW }, temperature: 0.15 }
                  : { temperature: 0.15 }),
                responseMimeType: "application/json",
                responseSchema: SEMANTIC_VISION_SCHEMA,
              },
            }),
            new Promise((_, reject) => {
              timer = setTimeout(
                () => reject(new Error(`Vision inspector timeout (${modelName})`)),
                12000
              );
              if (options.abortSignal) {
                options.abortSignal.addEventListener(
                  "abort",
                  () => reject(new Error("3D job cancelled")),
                  { once: true }
                );
              }
            }),
          ]);
          if (timer) clearTimeout(timer);

          const rawText = typeof response?.text === "string" ? response.text.trim() : "";
          if (!rawText) continue;

          const parsed = JSON.parse(rawText);
          visionVerified = true;
          visionModel = modelName;
          matchesRequestedObject = Boolean(parsed.matchesRequestedObject);
          detectedObjectLabel = String(parsed.detectedObjectLabel || detectedObjectLabel).trim();
          silhouetteMatches = Boolean(parsed.silhouetteMatches);
          silhouetteNotes = String(parsed.silhouetteNotes || silhouetteNotes).trim();
          const rawScore = Number(parsed.semanticScore);
          visionScore = Number.isFinite(rawScore) ? Math.max(0, Math.min(100, Math.round(rawScore))) : ruleScore;

          if (Array.isArray(parsed.missingComponents)) {
            for (const m of parsed.missingComponents) {
              const s = String(m || "").trim();
              if (s && !missingComponents.includes(s)) missingComponents.push(s);
            }
          }
          if (Array.isArray(parsed.dimensionOrPlacementIssues)) {
            for (const d of parsed.dimensionOrPlacementIssues) {
              const s = String(d || "").trim();
              if (s && !dimensionOrPlacementIssues.includes(s)) dimensionOrPlacementIssues.push(s);
            }
          }
          if (Array.isArray(parsed.recommendedFixes)) {
            for (const f of parsed.recommendedFixes) {
              const s = String(f || "").trim();
              if (s && !recommendedFixes.includes(s)) recommendedFixes.push(s);
            }
          }
          break;
        } catch (err: any) {
          if (timer) clearTimeout(timer);
          if (options.abortSignal?.aborted) break;
          markModelCooldownFromError(modelName, err);
        }
      }
    }
  }

  const localBaseline = Math.round(
    structuralAccuracy * 0.4 +
      geometricAccuracy * 0.25 +
      surfaceQuality * 0.15 +
      componentAlignment * 0.1 +
      materialQuality * 0.1
  );

  const combinedScore = isTrivialSingleBox
    ? Math.min(30, localBaseline)
    : visionVerified
    ? Math.round(localBaseline * 0.45 + visionScore * 0.55)
    : localBaseline;

  const passed =
    !isTrivialSingleBox &&
    criticalFailures === 0 &&
    spatialFailures === 0 &&
    aspectPassed &&
    combinedScore >= 68 &&
    (!visionVerified || (matchesRequestedObject && silhouetteMatches));

  return {
    passed,
    score: combinedScore,
    attempt: options.attempt,
    detectedCategory: category,
    detectedObjectLabel,
    silhouetteMatches,
    silhouetteNotes,
    missingComponents,
    dimensionOrPlacementIssues,
    recommendedFixes,
    checks,
    previewViewsRendered: renderedAngles,
    visionModel,
    visionVerified,
    structuralAccuracy,
    geometricAccuracy,
    surfaceQuality,
    componentAlignment,
    materialQuality,
    overallSimilarity: combinedScore,
    attachmentIssues,
  };
}
