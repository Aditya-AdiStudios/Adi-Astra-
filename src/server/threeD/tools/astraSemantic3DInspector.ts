import { ThinkingLevel, Type } from "@google/genai";
import * as THREE from "three";
import { getAI, isModelExhausted, markModelCooldownFromError } from "../../core/aiClients.ts";
import type {
  Gemini3DSpec,
  ObjectCategoryId,
  ProceduralAssemblyBlueprint,
  SemanticCheckItem,
  SemanticPreviewAngle,
  SemanticValidationReport,
  ThreeDQualityLevel,
} from "../types.ts";
import { classifyObjectCategory, getCategoryTemplateDefinition } from "./astraObjectTemplates.ts";
import { encodeRgbaPng } from "./astraTextureStudio.ts";

/**
 * Tool 10: Astra Semantic 3D Inspector
 * Combines:
 * 1. Pure-Node depth-buffered multi-angle 3D renderer (front, back, left, right, top, perspective)
 * 2. Object-category configurable structural & aspect-ratio validation
 * 3. Gemini Vision inspection of rendered views against the user prompt
 */

const VISION_INSPECTOR_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3-flash-preview",
  "gemini-4-hydrogen",
];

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

  const tokens = collectMeshDescriptorTokens(options.root, options.blueprint);
  let meshCount = 0;
  options.root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) meshCount++;
  });

  // 1. Evaluate configurable category structural rules
  const checks: SemanticCheckItem[] = [];
  const missingComponents: string[] = [];
  const dimensionOrPlacementIssues: string[] = [];
  const recommendedFixes: string[] = [];
  let criticalFailures = 0;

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
      detail: passed ? `Found ${matched.length} matching component(s).` : `Missing ${rule.minCount - matched.length} required part(s).`,
    });
  }

  // 2. Evaluate category orientation & bounding aspect ratio
  const aspectCheck = templateDef.aspectRule.check(bounds.x, bounds.y, bounds.z);
  checks.push({
    id: "aspect_orientation",
    label: "Orientation & aspect ratio",
    requiredCount: 1,
    actualCount: aspectCheck.ok ? 1 : 0,
    passed: aspectCheck.ok,
    detail: aspectCheck.ok
      ? `Bounds ${bounds.x.toFixed(2)} x ${bounds.y.toFixed(2)} x ${bounds.z.toFixed(2)}m match ${templateDef.displayName} orientation.`
      : aspectCheck.issue || "Object aspect ratio mismatch.",
  });
  if (!aspectCheck.ok && aspectCheck.issue) {
    dimensionOrPlacementIssues.push(aspectCheck.issue);
    recommendedFixes.push(templateDef.orientationRule);
  }

  const passedRulesCount = checks.filter((c) => c.passed).length;
  const ruleScore = Math.round((passedRulesCount / Math.max(1, checks.length)) * 100);

  // 3. Render multi-angle 3D preview PNGs
  const { views, renderedAngles } = renderMultiAnglePreviews(options.root, 240);

  // 4. Gemini Vision verification across perspective, front, top, and left renders
  let visionVerified = false;
  let visionModel: string | undefined;
  let detectedObjectLabel = templateDef.displayName;
  let silhouetteMatches = aspectCheck.ok && criticalFailures === 0;
  let silhouetteNotes = aspectCheck.ok
    ? `Structural & bounds check for ${templateDef.displayName} (${meshCount} meshes).`
    : aspectCheck.issue || "Bounds orientation warning.";
  let visionScore = ruleScore;
  let matchesRequestedObject = silhouetteMatches;

  const shouldCallVision = options.enableVision !== false && Boolean(process.env.GEMINI_API_KEY);
  if (shouldCallVision) {
    let ai: ReturnType<typeof getAI> | null = null;
    try {
      ai = getAI();
    } catch {
      ai = null;
    }

    if (ai) {
      const inspectionPrompt = `Inspect these 4 rendered angles (PERSPECTIVE, FRONT, TOP, LEFT) of a generated 3D model.
User requested: "${options.prompt || options.blueprint?.title || templateDef.displayName}"
Expected category: ${templateDef.displayName}
Actual bounding box (meters WxHxD): ${bounds.x.toFixed(2)}m x ${bounds.y.toFixed(2)}m x ${bounds.z.toFixed(2)}m across ${meshCount} meshes.
Parts present: ${tokens.slice(0, 28).join(", ")}

Critically check:
1. Does this 3D object visually resemble what the user requested (NOT a crude vertical box, stick block, or unrecognizable blob)?
2. Is the orientation right (e.g., drones wide horizontal X-Z with 4 arms & propellers; cars low with 4 ground wheels; telescopes on tripod; robots bipedal upright)?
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

      for (const modelName of VISION_INSPECTOR_MODELS) {
        if (isModelExhausted(modelName)) continue;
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
                  : { temperature: 0.15 }),
                responseMimeType: "application/json",
                responseSchema: SEMANTIC_VISION_SCHEMA,
              },
            }),
            new Promise((_, reject) =>
              setTimeout(() => reject(new Error(`Vision inspector timeout (${modelName})`)), 20000)
            ),
          ]);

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
          markModelCooldownFromError(modelName, err);
        }
      }
    }
  }

  const combinedScore = visionVerified
    ? Math.round(ruleScore * 0.45 + visionScore * 0.55)
    : ruleScore;

  const passed =
    criticalFailures === 0 &&
    aspectCheck.ok &&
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
  };
}
