import { ThinkingLevel, Type, type FunctionDeclaration } from "@google/genai";
import { getAI, isModelExhausted, markModelCooldownFromError } from "../../core/aiClients.js";
import {
  classifyObjectCategory,
  getCategoryTemplateDefinition,
  synthesizeTemplateBlueprint,
} from "./astraObjectTemplates.js";
import type {
  AstraCostTier,
  AstraPipelineMethod,
  AstraToolName,
  Gemini3DSpec,
  MeshInspectionReport,
  ObjectCategoryId,
  ProceduralAssemblyBlueprint,
  ProceduralComponentSpec,
  ProceduralGeometryType,
  ProceduralMaterialSpec,
  ProceduralSymmetryMode,
  ProceduralTexturePattern,
  SemanticValidationReport,
  ThreeDGenerationMode,
  ThreeDQualityLevel,
} from "../types.js";
import type { Gemini3DReferenceImageInput } from "../gemini3DOrchestrator.js";

const PLANNER_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3-flash-preview",
  "gemini-3.1-flash-lite",
  "gemini-4-hydrogen",
];

function isGemini4Model(modelName: string): boolean {
  return modelName.startsWith("gemini-4-");
}

function buildPlannerThinkingOrTemp(modelName: string, temperature: number) {
  if (isGemini4Model(modelName)) {
    return { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } };
  }
  if (modelName === "gemini-3.1-flash-lite") {
    return { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW }, temperature };
  }
  return { temperature };
}

const ASTRA_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: "select_generation_pipeline",
    description:
      "Select the optimal cost-effective Adi Astra 3D Ultra generation pipeline and ordered tool chain based on prompt geometry complexity, reference images, and provider availability.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        selectedMethod: {
          type: Type.STRING,
          description:
            "One of: gemini-procedural (simple/geometric/mechanical/architectural/furniture props, $0 cost), gemini-blender (complex mechanical assemblies, boolean/modifier structures like astronomical telescopes, engines, bridges, $0 local/script), gemini-fal (organic realistic characters/animals/multi-view photo reconstruction requiring cloud AI mesh synthesis), gemini-tripo (cloud Tripo V3.1 PBR reconstruction).",
        },
        costTier: {
          type: Type.STRING,
          description: "Either free-local or external-paid.",
        },
        toolsToInvoke: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description:
            "Ordered sequence of Astra tools to invoke from: astra_3d_planner, astra_procedural_generator, astra_blender_generator, astra_geometry_builder, astra_texture_studio, astra_mesh_inspector, astra_mesh_repair, astra_image_to_3d, astra_export_studio.",
        },
        rationale: {
          type: Type.STRING,
          description: "Clear technical explanation for why this pipeline and tool sequence was chosen.",
        },
        isOrganicOrComplexSculpt: {
          type: Type.BOOLEAN,
          description:
            "True only for organic living creatures, detailed human characters, animals, or photo-faithful multi-angle scans that procedural/CAD geometry cannot faithfully build.",
        },
      },
      required: [
        "selectedMethod",
        "costTier",
        "toolsToInvoke",
        "rationale",
        "isOrganicOrComplexSculpt",
      ],
    },
  },
];

const BLUEPRINT_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    category: { type: Type.STRING },
    objectCategory: { type: Type.STRING },
    summary: { type: Type.STRING },
    routingRationale: { type: Type.STRING },
    overallWidth: { type: Type.NUMBER },
    overallHeight: { type: Type.NUMBER },
    overallDepth: { type: Type.NUMBER },
    materials: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          name: { type: Type.STRING },
          colorHex: { type: Type.STRING, description: "Hex color like #b8860b" },
          roughness: { type: Type.NUMBER, description: "0.05 to 1.0" },
          metalness: { type: Type.NUMBER, description: "0.0 to 1.0" },
          clearcoat: { type: Type.NUMBER },
          opacity: { type: Type.NUMBER },
          emissiveHex: { type: Type.STRING },
          emissiveIntensity: { type: Type.NUMBER },
          pattern: {
            type: Type.STRING,
            description:
              "One of: brushed_metal, anodized, wood_grain, carbon_weave, rubber_tread, car_paint_clearcoat, knurled, stone_masonry, leather, fabric, painted_metal, glass_optic, matte_ceramic, rustic_iron",
          },
        },
        required: ["id", "name", "colorHex", "roughness", "metalness", "pattern"],
      },
    },
    components: {
      type: Type.ARRAY,
      description:
        "8 to 48 interconnected structural components forming a complete coherent object in meters (Y-up, base resting at y >= 0). Child/attached parts must set parentId and physically touch/connect to their parent.",
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          name: { type: Type.STRING },
          parentId: { type: Type.STRING },
          semanticRole: { type: Type.STRING },
          connectsTo: { type: Type.STRING },
          groundContact: { type: Type.BOOLEAN },
          role: { type: Type.STRING, description: "primary, secondary, accent, or fastener" },
          geometryType: {
            type: Type.STRING,
            description:
              "One of: box, beveled_panel, cylinder, hollow_cylinder, cone, sphere, capsule, torus, ring, lathe, extrude, tube, loft, airfoil_blade, gimbal_yoke, aerodynamic_arm, gear, thread, subdivided_hull, boolean_cut, treaded_tire, wheel_rim, hydraulic_cylinder, tracked_tread, cab_frame, swept_wing, canopy_bubble, jet_intake, afterburner_nozzle",
          },
          materialId: { type: Type.STRING },
          posX: { type: Type.NUMBER },
          posY: { type: Type.NUMBER },
          posZ: { type: Type.NUMBER },
          rotXDeg: { type: Type.NUMBER },
          rotYDeg: { type: Type.NUMBER },
          rotZDeg: { type: Type.NUMBER },
          scaleX: { type: Type.NUMBER },
          scaleY: { type: Type.NUMBER },
          scaleZ: { type: Type.NUMBER },
          symmetry: {
            type: Type.STRING,
            description: "none, mirror_x, mirror_z, radial_3, radial_4, radial_6, radial_8",
          },
          width: { type: Type.NUMBER },
          height: { type: Type.NUMBER },
          depth: { type: Type.NUMBER },
          radius: { type: Type.NUMBER },
          radiusTop: { type: Type.NUMBER },
          radiusBottom: { type: Type.NUMBER },
          innerRadius: { type: Type.NUMBER },
          tubeRadius: { type: Type.NUMBER },
          bevel: { type: Type.NUMBER },
          teeth: { type: Type.NUMBER },
          segments: { type: Type.NUMBER },
          subdivisions: { type: Type.NUMBER },
          bladeCount: { type: Type.NUMBER },
          pitchSign: { type: Type.NUMBER },
          lugCount: { type: Type.NUMBER },
          lugHeight: { type: Type.NUMBER },
          spokeCount: { type: Type.NUMBER },
          dishDepth: { type: Type.NUMBER },
          trackLength: { type: Type.NUMBER },
          trackHeight: { type: Type.NUMBER },
          profilePoints: {
            type: Type.ARRAY,
            description: "For lathe ([radius, y] pairs) or extrude ([x, y] polygon outline pairs).",
            items: {
              type: Type.ARRAY,
              items: { type: Type.NUMBER },
            },
          },
          curvePoints: {
            type: Type.ARRAY,
            description: "For tube or aerodynamic_arm ([x, y, z] control points in local space).",
            items: {
              type: Type.ARRAY,
              items: { type: Type.NUMBER },
            },
          },
          loftSections: {
            type: Type.ARRAY,
            description: "For loft hulls along Z spine.",
            items: {
              type: Type.OBJECT,
              properties: {
                z: { type: Type.NUMBER },
                y: { type: Type.NUMBER },
                width: { type: Type.NUMBER },
                height: { type: Type.NUMBER },
                bevelRatio: { type: Type.NUMBER },
              },
              required: ["z", "width", "height"],
            },
          },
          booleanOperation: { type: Type.STRING, description: "subtract or union" },
          cutTargetId: { type: Type.STRING, description: "Target component id to cut when geometryType is boolean_cut" },
        },
        required: [
          "id",
          "name",
          "role",
          "geometryType",
          "materialId",
          "posX",
          "posY",
          "posZ",
          "rotXDeg",
          "rotYDeg",
          "rotZDeg",
        ],
      },
    },
  },
  required: [
    "title",
    "category",
    "summary",
    "overallWidth",
    "overallHeight",
    "overallDepth",
    "materials",
    "components",
  ],
};

const CORRECTION_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    diagnosis: { type: Type.STRING },
    adjustments: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          componentId: { type: Type.STRING },
          deltaPosX: { type: Type.NUMBER },
          deltaPosY: { type: Type.NUMBER },
          deltaPosZ: { type: Type.NUMBER },
          scaleMultiplier: { type: Type.NUMBER },
          materialId: { type: Type.STRING },
        },
        required: ["componentId"],
      },
    },
    additionalComponents: {
      type: Type.ARRAY,
      items: BLUEPRINT_RESPONSE_SCHEMA.properties.components.items,
    },
  },
  required: ["diagnosis", "adjustments", "additionalComponents"],
};

export interface PipelineRoutingDecision {
  selectedMethod: AstraPipelineMethod;
  costTier: AstraCostTier;
  toolsToInvoke: AstraToolName[];
  rationale: string;
  isOrganicOrComplexSculpt: boolean;
  plannerModel: string;
}

const VALID_GEOM_TYPES = new Set<ProceduralGeometryType>([
  "box",
  "beveled_panel",
  "cylinder",
  "hollow_cylinder",
  "cone",
  "sphere",
  "capsule",
  "torus",
  "ring",
  "lathe",
  "extrude",
  "tube",
  "loft",
  "airfoil_blade",
  "gimbal_yoke",
  "aerodynamic_arm",
  "gear",
  "thread",
  "subdivided_hull",
  "boolean_cut",
  "treaded_tire",
  "wheel_rim",
  "hydraulic_cylinder",
  "tracked_tread",
  "cab_frame",
  "swept_wing",
  "canopy_bubble",
  "jet_intake",
  "afterburner_nozzle",
]);

const VALID_PATTERNS = new Set<ProceduralTexturePattern>([
  "brushed_metal",
  "anodized",
  "wood_grain",
  "carbon_weave",
  "rubber_tread",
  "car_paint_clearcoat",
  "knurled",
  "stone_masonry",
  "leather",
  "fabric",
  "painted_metal",
  "glass_optic",
  "matte_ceramic",
  "rustic_iron",
]);

const VALID_SYMMETRY = new Set<ProceduralSymmetryMode>([
  "none",
  "mirror_x",
  "mirror_z",
  "radial_3",
  "radial_4",
  "radial_6",
  "radial_8",
]);

const VALID_TOOLS = new Set<AstraToolName>([
  "astra_3d_planner",
  "astra_procedural_generator",
  "astra_blender_generator",
  "astra_geometry_builder",
  "astra_texture_studio",
  "astra_mesh_inspector",
  "astra_semantic_3d_inspector",
  "astra_mesh_repair",
  "astra_image_to_3d",
  "astra_export_studio",
]);

function clampNum(v: unknown, fallback: number, min: number, max: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function sanitizeHexColor(raw: unknown, fallback = "#94a3b8"): string {
  const s = String(raw || "").trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s;
  if (/^[0-9a-fA-F]{6}$/.test(s)) return `#${s}`;
  return fallback;
}

/**
 * Tool 1 (Phase A): Uses Gemini Function Calling to decide the optimal cost-effective
 * 3D creation pipeline and ordered sequence of Astra tools.
 */
export async function selectPipelineAndToolsWithGemini(options: {
  prompt: string;
  mode: ThreeDGenerationMode;
  quality?: ThreeDQualityLevel;
  requestedProvider: string;
  hasReferenceImage: boolean;
  hasMultiView: boolean;
  blenderAvailable: boolean;
  falConfigured: boolean;
  tripoConfigured: boolean;
  paidProviderAuthorized?: boolean;
  images?: Gemini3DReferenceImageInput[];
}): Promise<PipelineRoutingDecision> {
  const req = String(options.requestedProvider || "auto").toLowerCase().trim();
  const quality = options.quality || "high";
  const paidAllowed = options.paidProviderAuthorized !== false;
  const falUsable = options.falConfigured && paidAllowed;
  const tripoUsable = options.tripoConfigured && paidAllowed;
  const objectCategory = classifyObjectCategory(options.prompt);
  const isOrganicCreatureOrHuman =
    objectCategory === "human_character" || objectCategory === "animal_creature";

  // Explicit user method overrides
  if (req === "gemini-procedural") {
    return {
      selectedMethod: "gemini-procedural",
      costTier: "free-local",
      toolsToInvoke: [
        "astra_3d_planner",
        "astra_geometry_builder",
        "astra_procedural_generator",
        "astra_texture_studio",
        "astra_mesh_inspector",
        "astra_semantic_3d_inspector",
        "astra_mesh_repair",
        "astra_export_studio",
      ],
      rationale: "User selected Gemini Procedural 3D ($0 local Three.js & Geometry Builder pipeline).",
      isOrganicOrComplexSculpt: false,
      plannerModel: "direct-override",
    };
  }

  if (req === "gemini-blender") {
    return {
      selectedMethod: "gemini-blender",
      costTier: "free-local",
      toolsToInvoke: [
        "astra_3d_planner",
        "astra_blender_generator",
        "astra_geometry_builder",
        "astra_texture_studio",
        "astra_mesh_inspector",
        "astra_semantic_3d_inspector",
        "astra_mesh_repair",
        "astra_export_studio",
      ],
      rationale: options.blenderAvailable
        ? "User selected Gemini + Blender 3D (sandboxed bpy script + native Blender CLI)."
        : "User selected Gemini + Blender 3D (AST-validated bpy assembly script + Geometry Builder mesh compiler).",
      isOrganicOrComplexSculpt: false,
      plannerModel: "direct-override",
    };
  }

  if (req === "gemini-fal" || req === "fal") {
    return {
      selectedMethod: "gemini-fal",
      costTier: "external-paid",
      toolsToInvoke: [
        "astra_3d_planner",
        ...(options.hasReferenceImage || options.hasMultiView ? (["astra_image_to_3d"] as const) : []),
        "astra_mesh_inspector",
        "astra_semantic_3d_inspector",
        "astra_export_studio",
      ],
      rationale: "User selected Gemini + fal.ai 3D cloud mesh synthesis.",
      isOrganicOrComplexSculpt: true,
      plannerModel: "direct-override",
    };
  }

  if (req === "gemini-tripo" || req === "tripo") {
    return {
      selectedMethod: "gemini-tripo",
      costTier: "external-paid",
      toolsToInvoke: [
        "astra_3d_planner",
        ...(options.hasReferenceImage ? (["astra_image_to_3d"] as const) : []),
        "astra_mesh_inspector",
        "astra_semantic_3d_inspector",
        "astra_export_studio",
      ],
      rationale: "User selected Gemini + Tripo V3.1 3D cloud PBR engine.",
      isOrganicOrComplexSculpt: true,
      plannerModel: "direct-override",
    };
  }

  // Enforce Image-to-3D / Multi-view / Organic routing when paid cloud is configured & authorized
  if ((options.hasReferenceImage || options.hasMultiView) && (falUsable || tripoUsable)) {
    const cloudMethod: AstraPipelineMethod =
      options.hasMultiView || !tripoUsable ? (falUsable ? "gemini-fal" : "gemini-tripo") : "gemini-tripo";
    return {
      selectedMethod: cloudMethod,
      costTier: "external-paid",
      toolsToInvoke: [
        "astra_3d_planner",
        "astra_image_to_3d",
        "astra_mesh_inspector",
        "astra_semantic_3d_inspector",
        "astra_export_studio",
      ],
      rationale: `Reference image reconstruction routed through Gemini Vision -> ${cloudMethod} for faithful 3D synthesis.`,
      isOrganicOrComplexSculpt: true,
      plannerModel: "policy-routing",
    };
  }

  if (isOrganicCreatureOrHuman && (falUsable || tripoUsable)) {
    const cloudMethod: AstraPipelineMethod = falUsable ? "gemini-fal" : "gemini-tripo";
    return {
      selectedMethod: cloudMethod,
      costTier: "external-paid",
      toolsToInvoke: [
        "astra_3d_planner",
        "astra_mesh_inspector",
        "astra_semantic_3d_inspector",
        "astra_export_studio",
      ],
      rationale: `Highly organic subject (${objectCategory}) routed to ${cloudMethod} instead of forcing mechanical primitives.`,
      isOrganicOrComplexSculpt: true,
      plannerModel: "policy-routing",
    };
  }

  // Fast deterministic routing for known specialized engineering categories
  if (objectCategory !== "generic_prop" && !options.hasReferenceImage && !options.hasMultiView) {
    const wantsBlender =
      quality !== "standard" &&
      (objectCategory === "quadcopter_drone" ||
        objectCategory === "astronomical_telescope" ||
        objectCategory === "car_vehicle" ||
        objectCategory === "tractor_vehicle" ||
        objectCategory === "construction_vehicle" ||
        objectCategory === "agricultural_machinery" ||
        objectCategory === "heavy_truck_bus" ||
        objectCategory === "tracked_vehicle" ||
        objectCategory === "helicopter_rotorcraft" ||
        objectCategory === "scientific_instrument" ||
        objectCategory === "watercraft" ||
        objectCategory === "robot" ||
        objectCategory === "fixed_wing_aircraft" ||
        objectCategory === "spacecraft" ||
        objectCategory === "mechanical_assembly" ||
        objectCategory === "building_architecture");
    const selectedMethod: AstraPipelineMethod = wantsBlender ? "gemini-blender" : "gemini-procedural";
    return {
      selectedMethod,
      costTier: "free-local",
      toolsToInvoke: [
        "astra_3d_planner",
        selectedMethod === "gemini-blender" ? "astra_blender_generator" : "astra_procedural_generator",
        "astra_geometry_builder",
        "astra_texture_studio",
        "astra_mesh_inspector",
        "astra_semantic_3d_inspector",
        "astra_mesh_repair",
        "astra_export_studio",
      ],
      rationale: `Classified subject as ${objectCategory} (quality=${quality}); routed to ${selectedMethod} + Geometry Builder + PBR Texture Studio + Semantic Inspector.`,
      isOrganicOrComplexSculpt: isOrganicCreatureOrHuman,
      plannerModel: "policy-routing",
    };
  }

  // Automatic 3D Mode for uncategorized props: Call Gemini with Function Calling to pick the optimal tool chain
  const ai = getAI();
  const promptText = options.prompt.trim();

  const routingInstruction = `You are the Astra 3D Planner tool-routing brain for Adi Astra 3D Ultra.
Call the function \`select_generation_pipeline\` once with the optimal pipeline and ordered tool chain.

Routing & Quality Policy:
1. Simple geometric objects (furniture, props, basic architecture):
   -> \`gemini-procedural\` (Gemini -> Geometry Builder -> Semantic Inspector -> Export).
2. Complex mechanical, aerospace, vehicle, optical, robotic, or CAD parametric assemblies (quadcopter drone, astronomical telescope, sports car, motorcycle, humanoid robot, aircraft, spacecraft, engine, castle):
   -> \`gemini-blender\` (Gemini -> Blender Generator script/CLI -> Geometry Builder -> Semantic Inspector -> Export).
3. Highly organic sculpted creatures, detailed human anatomy, or photo-faithful reference image scans:
   -> Choose \`gemini-fal\` or \`gemini-tripo\` when configured & authorized. Do NOT force free procedural mode if external paid AI is configured and required for organic realism.
4. Server capabilities right now:
   - detected_category: ${objectCategory}
   - astra_procedural_generator + astra_geometry_builder + astra_texture_studio + astra_semantic_3d_inspector + astra_export_studio: ALWAYS AVAILABLE ($0 free-local)
   - blender_cli_native: ${options.blenderAvailable ? "AVAILABLE" : "UNAVAILABLE (Blender bpy script still generated + Geometry Builder compiles GLB)"}
   - fal_ai_cloud: ${falUsable ? "CONFIGURED & AUTHORIZED (external-paid)" : options.falConfigured ? "CONFIGURED (requires paid billing authorization)" : "NOT CONFIGURED"}
   - tripo_cloud: ${tripoUsable ? "CONFIGURED & AUTHORIZED (external-paid)" : options.tripoConfigured ? "CONFIGURED (requires paid billing authorization)" : "NOT CONFIGURED"}
5. If external paid cloud APIs are NOT configured/authorized, pick \`gemini-blender\` or \`gemini-procedural\`.`;

  const userParts: any[] = [];
  if (Array.isArray(options.images)) {
    for (const img of options.images.slice(0, 2)) {
      userParts.push({
        inlineData: { mimeType: img.mimeType, data: img.base64Data },
      });
    }
  }
  userParts.push({
    text: `Task mode: ${options.mode}. Category: ${objectCategory}. Has single image: ${options.hasReferenceImage}. Has multi-view: ${options.hasMultiView}. Prompt: "${promptText || "Reconstruct uploaded reference image"}"`,
  });

  let lastRoutingError = "";
  const tRouteStart = Date.now();
  for (const modelName of PLANNER_MODELS) {
    if (isModelExhausted(modelName)) continue;
    if (Date.now() - tRouteStart > 16000) break;
    try {
      const response: any = await Promise.race([
        ai.models.generateContent({
          model: modelName,
          contents: [{ role: "user", parts: userParts }],
          config: {
            systemInstruction: routingInstruction,
            ...buildPlannerThinkingOrTemp(modelName, 0.2),
            tools: [{ functionDeclarations: ASTRA_TOOL_DECLARATIONS }],
          },
        }),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error(`Planner routing timeout (${modelName})`)), 12000)
        ),
      ]);

      const fnCall = response?.functionCalls?.[0];
      if (fnCall?.name === "select_generation_pipeline" && fnCall.args) {
        const args: any = fnCall.args;
        let selected: AstraPipelineMethod = "gemini-procedural";
        const rawSel = String(args.selectedMethod || "").toLowerCase().trim();
        if (rawSel === "gemini-blender") selected = "gemini-blender";
        else if (rawSel === "gemini-fal" && falUsable) selected = "gemini-fal";
        else if (rawSel === "gemini-tripo" && tripoUsable) selected = "gemini-tripo";
        else if (rawSel === "gemini-fal" && tripoUsable) selected = "gemini-tripo";

        if (options.mode === "enhance-3d" || options.mode === "multi-view-to-3d") {
          if (falUsable) selected = "gemini-fal";
        }

        const rawTools = Array.isArray(args.toolsToInvoke) ? args.toolsToInvoke : [];
        const tools = rawTools
          .map((t: unknown) => String(t).trim() as AstraToolName)
          .filter((t: AstraToolName) => VALID_TOOLS.has(t));

        const defaultTools: AstraToolName[] =
          selected === "gemini-blender"
            ? [
                "astra_3d_planner",
                "astra_blender_generator",
                "astra_geometry_builder",
                "astra_texture_studio",
                "astra_mesh_inspector",
                "astra_semantic_3d_inspector",
                "astra_mesh_repair",
                "astra_export_studio",
              ]
            : selected === "gemini-procedural"
            ? [
                "astra_3d_planner",
                "astra_geometry_builder",
                "astra_procedural_generator",
                "astra_texture_studio",
                "astra_mesh_inspector",
                "astra_semantic_3d_inspector",
                "astra_mesh_repair",
                "astra_export_studio",
              ]
            : [
                "astra_3d_planner",
                "astra_image_to_3d",
                "astra_mesh_inspector",
                "astra_semantic_3d_inspector",
                "astra_export_studio",
              ];

        const costTier: AstraCostTier =
          selected === "gemini-fal" || selected === "gemini-tripo" ? "external-paid" : "free-local";

        return {
          selectedMethod: selected,
          costTier,
          toolsToInvoke: tools.length >= 3 ? tools : defaultTools,
          rationale: String(args.rationale || "Gemini selected optimal 3D tool chain."),
          isOrganicOrComplexSculpt: Boolean(args.isOrganicOrComplexSculpt),
          plannerModel: modelName,
        };
      }
    } catch (err: any) {
      markModelCooldownFromError(modelName, err);
      lastRoutingError = String(err?.message || "").slice(0, 180);
    }
  }
  if (lastRoutingError) {
    console.warn("[Astra 3D Planner] Fallback routing engaged after Gemini timeout/quota:", lastRoutingError);
  }

  const wantsMechanical =
    quality !== "standard" &&
    (objectCategory === "quadcopter_drone" ||
      objectCategory === "astronomical_telescope" ||
      objectCategory === "car_vehicle" ||
      objectCategory === "tractor_vehicle" ||
      objectCategory === "construction_vehicle" ||
      objectCategory === "agricultural_machinery" ||
      objectCategory === "heavy_truck_bus" ||
      objectCategory === "tracked_vehicle" ||
      objectCategory === "helicopter_rotorcraft" ||
      objectCategory === "scientific_instrument" ||
      objectCategory === "watercraft" ||
      objectCategory === "robot" ||
      objectCategory === "fixed_wing_aircraft" ||
      objectCategory === "spacecraft" ||
      objectCategory === "mechanical_assembly" ||
      objectCategory === "building_architecture");
  const selectedMethod: AstraPipelineMethod = wantsMechanical ? "gemini-blender" : "gemini-procedural";
  return {
    selectedMethod,
    costTier: "free-local",
    toolsToInvoke: [
      "astra_3d_planner",
      selectedMethod === "gemini-blender" ? "astra_blender_generator" : "astra_procedural_generator",
      "astra_geometry_builder",
      "astra_texture_studio",
      "astra_mesh_inspector",
      "astra_semantic_3d_inspector",
      "astra_mesh_repair",
      "astra_export_studio",
    ],
    rationale: `Routed ${objectCategory} to ${selectedMethod} + Geometry Builder + Semantic Inspector.`,
    isOrganicOrComplexSculpt: isOrganicCreatureOrHuman,
    plannerModel: "policy-default",
  };
}

function normalizeBlueprintPayload(
  parsed: any,
  preferredPipeline: AstraPipelineMethod,
  fallbackTitle: string
): ProceduralAssemblyBlueprint {
  const materialsRaw = Array.isArray(parsed?.materials) ? parsed.materials : [];
  const materials: ProceduralMaterialSpec[] = materialsRaw.slice(0, 12).map((m: any, idx: number) => {
    const rawPat = String(m?.pattern || "painted_metal").toLowerCase().trim() as ProceduralTexturePattern;
    return {
      id: String(m?.id || `mat_${idx}`).trim() || `mat_${idx}`,
      name: String(m?.name || `Material ${idx + 1}`).trim(),
      colorHex: sanitizeHexColor(m?.colorHex, "#94a3b8"),
      roughness: clampNum(m?.roughness, 0.45, 0.04, 1.0),
      metalness: clampNum(m?.metalness, 0.25, 0.0, 1.0),
      clearcoat: m?.clearcoat !== undefined ? clampNum(m.clearcoat, 0, 0, 1) : undefined,
      opacity: m?.opacity !== undefined ? clampNum(m.opacity, 1, 0.12, 1) : undefined,
      emissiveHex: m?.emissiveHex ? sanitizeHexColor(m.emissiveHex, "#000000") : undefined,
      emissiveIntensity: m?.emissiveIntensity !== undefined ? clampNum(m.emissiveIntensity, 0, 0, 3) : undefined,
      pattern: VALID_PATTERNS.has(rawPat) ? rawPat : "painted_metal",
    };
  });

  if (materials.length === 0) {
    materials.push(
      {
        id: "primary_mat",
        name: "Primary Alloy",
        colorHex: "#b0bac5",
        roughness: 0.35,
        metalness: 0.72,
        pattern: "brushed_metal",
      },
      {
        id: "accent_mat",
        name: "Anodized Trim",
        colorHex: "#273447",
        roughness: 0.55,
        metalness: 0.35,
        pattern: "anodized",
      }
    );
  }

  const validMatIds = new Set(materials.map((m) => m.id));
  const fallbackMatId = materials[0].id;

  const componentsRaw = Array.isArray(parsed?.components) ? parsed.components : [];
  const components: ProceduralComponentSpec[] = componentsRaw.slice(0, 56).map((c: any, idx: number) => {
    const rawGeom = String(c?.geometryType || "beveled_panel").toLowerCase().trim() as ProceduralGeometryType;
    const rawSym = String(c?.symmetry || "none").toLowerCase().trim() as ProceduralSymmetryMode;
    const roleRaw = String(c?.role || "secondary").toLowerCase().trim();
    const role =
      roleRaw === "primary" || roleRaw === "accent" || roleRaw === "fastener" ? roleRaw : "secondary";

    const profilePoints: Array<[number, number]> | undefined = Array.isArray(c?.profilePoints)
      ? c.profilePoints
          .filter((pt: unknown) => Array.isArray(pt) && pt.length >= 2)
          .slice(0, 32)
          .map((pt: any) => [clampNum(pt[0], 0.1, -5, 5), clampNum(pt[1], 0, -5, 5)] as [number, number])
      : undefined;

    const curvePoints: Array<[number, number, number]> | undefined = Array.isArray(c?.curvePoints)
      ? c.curvePoints
          .filter((pt: unknown) => Array.isArray(pt) && pt.length >= 3)
          .slice(0, 20)
          .map(
            (pt: any) =>
              [
                clampNum(pt[0], 0, -5, 5),
                clampNum(pt[1], 0, -5, 5),
                clampNum(pt[2], 0, -5, 5),
              ] as [number, number, number]
          )
      : undefined;

    const matId = String(c?.materialId || "").trim();
    const loftSections = Array.isArray(c?.loftSections)
      ? c.loftSections
          .filter((s: any) => s && typeof s.z === "number" && typeof s.width === "number" && typeof s.height === "number")
          .slice(0, 16)
          .map((s: any) => ({
            z: clampNum(s.z, 0, -5, 5),
            y: s.y !== undefined ? clampNum(s.y, 0, -5, 5) : 0,
            width: clampNum(s.width, 0.2, 0.01, 6),
            height: clampNum(s.height, 0.15, 0.01, 6),
            bevelRatio: s.bevelRatio !== undefined ? clampNum(s.bevelRatio, 0.35, 0.05, 0.95) : 0.35,
          }))
      : undefined;

    return {
      id: String(c?.id || `part_${idx}`).trim() || `part_${idx}`,
      name: String(c?.name || `Component ${idx + 1}`).trim(),
      parentId: c?.parentId ? String(c.parentId).trim() : undefined,
      semanticRole: c?.semanticRole ? String(c.semanticRole).trim() : undefined,
      connectsTo: c?.connectsTo ? String(c.connectsTo).trim() : undefined,
      groundContact: typeof c?.groundContact === "boolean" ? c.groundContact : undefined,
      role,
      geometryType: VALID_GEOM_TYPES.has(rawGeom) ? rawGeom : "beveled_panel",
      materialId: validMatIds.has(matId) ? matId : fallbackMatId,
      position: [
        clampNum(c?.posX, 0, -10, 10),
        clampNum(c?.posY, 0.5, -5, 10),
        clampNum(c?.posZ, 0, -10, 10),
      ],
      rotationDeg: [
        clampNum(c?.rotXDeg, 0, -360, 360),
        clampNum(c?.rotYDeg, 0, -360, 360),
        clampNum(c?.rotZDeg, 0, -360, 360),
      ],
      scale: [
        clampNum(c?.scaleX, 1, 0.05, 8),
        clampNum(c?.scaleY, 1, 0.05, 8),
        clampNum(c?.scaleZ, 1, 0.05, 8),
      ],
      symmetry: VALID_SYMMETRY.has(rawSym) ? rawSym : "none",
      dimensions: {
        width: c?.width !== undefined ? clampNum(c.width, 0.4, 0.01, 8) : undefined,
        height: c?.height !== undefined ? clampNum(c.height, 0.4, 0.005, 8) : undefined,
        depth: c?.depth !== undefined ? clampNum(c.depth, 0.4, 0.01, 8) : undefined,
        radius: c?.radius !== undefined ? clampNum(c.radius, 0.25, 0.005, 4) : undefined,
        radiusTop: c?.radiusTop !== undefined ? clampNum(c.radiusTop, 0.2, 0.004, 4) : undefined,
        radiusBottom: c?.radiusBottom !== undefined ? clampNum(c.radiusBottom, 0.22, 0.004, 4) : undefined,
        innerRadius: c?.innerRadius !== undefined ? clampNum(c.innerRadius, 0.12, 0.003, 3.5) : undefined,
        tubeRadius: c?.tubeRadius !== undefined ? clampNum(c.tubeRadius, 0.04, 0.004, 1.5) : undefined,
        bevel: c?.bevel !== undefined ? clampNum(c.bevel, 0.02, 0.002, 0.25) : undefined,
        teeth: c?.teeth !== undefined ? Math.round(clampNum(c.teeth, 14, 6, 48)) : undefined,
        segments: c?.segments !== undefined ? Math.round(clampNum(c.segments, 24, 6, 64)) : undefined,
        subdivisions: c?.subdivisions !== undefined ? Math.round(clampNum(c.subdivisions, 1, 1, 2)) : undefined,
        bladeCount: c?.bladeCount !== undefined ? Math.round(clampNum(c.bladeCount, 2, 2, 10)) : undefined,
        pitchSign: c?.pitchSign !== undefined ? (Number(c.pitchSign) < 0 ? -1 : 1) : undefined,
        lugCount: c?.lugCount !== undefined ? Math.round(clampNum(c.lugCount, 16, 8, 32)) : undefined,
        lugHeight: c?.lugHeight !== undefined ? clampNum(c.lugHeight, 0.03, 0.005, 0.2) : undefined,
        spokeCount: c?.spokeCount !== undefined ? Math.round(clampNum(c.spokeCount, 6, 4, 12)) : undefined,
        dishDepth: c?.dishDepth !== undefined ? clampNum(c.dishDepth, 0.06, 0.005, 0.4) : undefined,
        trackLength: c?.trackLength !== undefined ? clampNum(c.trackLength, 2.4, 0.4, 8) : undefined,
        trackHeight: c?.trackHeight !== undefined ? clampNum(c.trackHeight, 0.62, 0.15, 2.5) : undefined,
        profilePoints: profilePoints && profilePoints.length >= 3 ? profilePoints : undefined,
        curvePoints: curvePoints && curvePoints.length >= 2 ? curvePoints : undefined,
        loftSections: loftSections && loftSections.length >= 2 ? loftSections : undefined,
        booleanOperation: c?.booleanOperation === "union" ? "union" : c?.booleanOperation === "subtract" ? "subtract" : undefined,
        cutTargetId: c?.cutTargetId ? String(c.cutTargetId).trim() : undefined,
      },
    };
  });

  const resolvedObjectCategory: ObjectCategoryId = classifyObjectCategory(
    `${fallbackTitle} ${parsed?.category || ""}`,
    parsed?.objectCategory
  );

  return {
    title: String(parsed?.title || fallbackTitle || "Adi 3D Assembly").trim(),
    category: String(parsed?.category || resolvedObjectCategory).trim(),
    objectCategory: resolvedObjectCategory,
    summary: String(parsed?.summary || "Multi-component parametric 3D assembly.").trim(),
    overallDimensions: {
      width: clampNum(parsed?.overallWidth, 1.4, 0.2, 12),
      height: clampNum(parsed?.overallHeight, 1.4, 0.2, 12),
      depth: clampNum(parsed?.overallDepth, 1.4, 0.2, 12),
    },
    materials,
    components,
    preferredPipeline,
    routingRationale: String(parsed?.routingRationale || "Decomposed into structured multi-part geometry.").trim(),
  };
}

/**
 * Tool 1 (Phase B): Uses Gemini structured JSON output to convert a user prompt
 * (and optional reference image) into a complete component-based 3D assembly blueprint.
 */
export async function generateComponentBlueprintWithGemini(options: {
  prompt: string;
  quality: ThreeDQualityLevel;
  preferredPipeline: AstraPipelineMethod;
  spec?: Gemini3DSpec | null;
  images?: Gemini3DReferenceImageInput[];
  abortSignal?: AbortSignal;
  onLog?: (
    stage: string,
    tool: string,
    status: "started" | "completed" | "info" | "repaired" | "failed",
    message: string,
    provider?: string,
    error?: string
  ) => void;
}): Promise<{ blueprint: ProceduralAssemblyBlueprint; plannerModel: string }> {
  const ai = getAI();
  const minComponents = options.quality === "ultra" ? 12 : options.quality === "high" ? 10 : 8;
  const objectCategory = classifyObjectCategory(
    options.prompt,
    options.spec?.objectCategory || options.spec?.category
  );
  const templateDef = getCategoryTemplateDefinition(objectCategory);

  const systemInstruction = `You are Tool 1 (Astra 3D Planner) in Adi Astra 3D Ultra.
Your task is to design a physically coherent, semantically accurate, multi-component 3D asset blueprint in meters (Y-up, resting on ground plane y = 0).

Detected Subject Domain: ${templateDef.displayName} (${objectCategory})
CRITICAL DOMAIN ORIENTATION & STRUCTURE:
- ${templateDef.orientationRule}
- ${templateDef.plannerGuidance}

Engineering Rules (CRITICAL):
1. NEVER return a tall box, slab, or abstract block standing in for a complex vehicle, tractor, drone, excavator, robot, or instrument. Break the subject into ${minComponents} to 48 recognizable structural components across primary, secondary, and accent/fastener roles.
2. PARENT-CHILD HIERARCHY & CONTACT:
   - Set \`parentId\` on child parts (e.g., wheel rims attached to tires, tires attached to axles, axles attached to chassis; propellers/stators attached to motors, motors attached to arms, arms attached to fuselage).
   - Child coordinates (\`posX, posY, posZ\`) are RELATIVE to their \`parentId\`! When \`parentId\` is omitted, coordinates are world space relative to origin.
   - Ground plane is Y = 0. Lowest supports (tires, tracks, landing skids, tripod feet, robot feet) must touch y = 0.
3. SPECIALIZED GEOMETRY TYPES:
   - \`treaded_tire\` (\`radius\`, \`innerRadius\`, \`width\`, \`lugCount\`) + \`wheel_rim\` (\`radius\`, \`width\`, \`spokeCount\`) for tractors, trucks, vehicles.
   - \`tracked_tread\` (\`trackLength\`, \`trackHeight\`, \`width\`) for excavators, bulldozers, tanks.
   - \`hydraulic_cylinder\` (\`radius\`, \`height\`) for excavators, tractors, cranes, bulldozers.
   - \`cab_frame\` (\`width\`, \`height\`, \`depth\`) for tractor & heavy machinery cabins.
   - \`loft\` with \`loftSections\` ({z, y, width, height, bevelRatio}) for sculpted fuselages, tractor engine hoods, car bodies, aircraft hulls, spacecraft hulls.
   - \`aerodynamic_arm\` with \`curvePoints\` + \`radiusBottom\`/\`radiusTop\` for tapered drone/robot arms & struts.
   - \`hollow_cylinder\` (\`radius\`, \`innerRadius\`, \`height\`) for brushless motor bells, optical telescope barrels, engine cylinders.
   - \`airfoil_blade\` (\`radius\`, \`width\`, \`height\`, \`bladeCount\`, \`pitchSign\`) for pitched CW/CCW propellers.
   - \`gimbal_yoke\` for camera gimbals and telescope equatorial yokes.
   - \`lathe\`, \`extrude\`, \`tube\`, \`beveled_panel\`, \`gear\`, \`thread\`, \`capsule\`, \`torus\`, \`sphere\`.
4. PBR MATERIAL VARIETY:
   - Define 3 to 7 materials using \`brushed_metal\`, \`anodized\`, \`carbon_weave\`, \`rubber_tread\`, \`car_paint_clearcoat\`, \`glass_optic\`, \`knurled\`, \`painted_metal\`, \`wood_grain\`, etc.
5. Output ONLY valid JSON conforming to the schema.`;

  const userParts: any[] = [];
  if (Array.isArray(options.images)) {
    for (const img of options.images.slice(0, 2)) {
      userParts.push({
        inlineData: { mimeType: img.mimeType, data: img.base64Data },
      });
    }
  }
  const specHint = options.spec
    ? `Reference architecture summary: "${options.spec.summary}". Orientation: "${options.spec.orientationNotes || templateDef.orientationRule}". Suggested parts: ${options.spec.parts
        .map((p) => `${p.name} (${p.shape}, ${p.material})`)
        .join("; ")}.`
    : "";

  userParts.push({
    text: `Design a complete, detailed, accurately proportioned 3D assembly for: "${options.prompt || options.spec?.canonicalPrompt || "Detailed mechanical 3D asset"}".
Category: ${templateDef.displayName}.
Target quality tier: ${options.quality} (include at least ${minComponents} properly connected components).
${specHint}`,
  });

  const hasVerifiedTemplate = objectCategory !== "generic_prop";
  const maxPlannerWaitMs = hasVerifiedTemplate ? 18000 : 30000;
  const perModelTimeoutMs = 15000;
  const tStart = Date.now();
  let lastError: any = null;

  for (const modelName of PLANNER_MODELS) {
    if (options.abortSignal?.aborted) {
      throw new Error("3D job cancelled");
    }
    if (isModelExhausted(modelName)) continue;
    if (Date.now() - tStart >= maxPlannerWaitMs) break;

    options.onLog?.(
      "blueprint",
      "astra_3d_planner",
      "info",
      `Requesting structural 3D blueprint from ${modelName}...`,
      modelName
    );

    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const response: any = await Promise.race([
        ai.models.generateContent({
          model: modelName,
          contents: [{ role: "user", parts: userParts }],
          config: {
            systemInstruction,
            ...buildPlannerThinkingOrTemp(modelName, 0.25),
            responseMimeType: "application/json",
            responseSchema: BLUEPRINT_RESPONSE_SCHEMA,
          },
        }),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`Blueprint generation timeout (${modelName})`)),
            perModelTimeoutMs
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
      const blueprint = normalizeBlueprintPayload(
        parsed,
        options.preferredPipeline,
        options.prompt.slice(0, 48) || "Adi 3D Asset"
      );

      if (blueprint.components.length >= 3) {
        return { blueprint, plannerModel: modelName };
      }
    } catch (err: any) {
      if (timer) clearTimeout(timer);
      if (options.abortSignal?.aborted || /cancelled/i.test(String(err?.message || ""))) {
        throw err;
      }
      lastError = err;
      markModelCooldownFromError(modelName, err);
      options.onLog?.(
        "blueprint",
        "astra_3d_planner",
        "info",
        `${modelName} unavailable/slow (${String(err?.message || "timeout").slice(0, 80)}); switching fallback...`,
        modelName
      );
    }
  }

  // If all Gemini models are temporarily rate-limited/unavailable, use verified domain template when applicable
  const templateFallback = synthesizeTemplateBlueprint({
    category: objectCategory,
    prompt: options.prompt,
    preferredPipeline: options.preferredPipeline,
  });
  if (templateFallback) {
    console.warn(`[Astra 3D Planner] Using verified ${objectCategory} template due to Gemini latency/unavailability.`);
    options.onLog?.(
      "blueprint",
      "astra_3d_planner",
      "info",
      `Engaged verified ${templateDef.displayName} aerospace/CAD blueprint template.`,
      "verified-domain-template"
    );
    return { blueprint: templateFallback, plannerModel: "verified-domain-template" };
  }

  const errMsg = String(lastError?.message || "");
  console.warn("[Astra 3D Planner] Blueprint generation unavailable across all models:", errMsg.slice(0, 220));
  throw new Error(
    "Gemini 3D Planner could not construct a component blueprint right now due to upstream quota or timeout. Retry shortly or switch to Gemini + fal.ai."
  );
}

/**
 * Iterative Quality Loop helper: Sends MeshInspectionReport + current blueprint
 * to Gemini so it emits targeted corrections (snapping floating components, adding missing accents, scaling).
 */
export async function planMeshCorrectionsWithGemini(options: {
  prompt: string;
  blueprint: ProceduralAssemblyBlueprint;
  report: MeshInspectionReport;
  semanticReport?: SemanticValidationReport | null;
}): Promise<{
  diagnosis: string;
  adjustments: Array<{
    componentId: string;
    deltaPosX?: number;
    deltaPosY?: number;
    deltaPosZ?: number;
    scaleMultiplier?: number;
    materialId?: string;
  }>;
  additionalComponents: ProceduralComponentSpec[];
} | null> {
  let ai;
  try {
    ai = getAI();
  } catch {
    return null;
  }

  const issueSummary = options.report.issues
    .map((i) => `[${i.severity}] ${i.code} on "${i.componentName}": ${i.message} (Fix: ${i.suggestedFix})`)
    .join("\n");

  const semanticSummary = options.semanticReport
    ? `Semantic Validation (Score ${options.semanticReport.score}/100, Detected: "${options.semanticReport.detectedObjectLabel}"):
- Silhouette matches: ${options.semanticReport.silhouetteMatches} (${options.semanticReport.silhouetteNotes})
- Missing components: ${options.semanticReport.missingComponents.join("; ") || "none"}
- Placement/Dimension issues: ${options.semanticReport.dimensionOrPlacementIssues.join("; ") || "none"}
- Recommended fixes: ${options.semanticReport.recommendedFixes.join("; ") || "none"}`
    : "Semantic Validation: pending.";

  const componentList = options.blueprint.components
    .map((c) => `${c.id} ("${c.name}", ${c.geometryType}, parent=${c.parentId || "root"}) at [${c.position.join(",")}]`)
    .join("\n");

  const materialList = options.blueprint.materials.map((m) => `${m.id} (${m.name})`).join(", ");

  const promptText = `Asset goal: "${options.prompt}"
Mesh Inspection Report (Attempt ${options.report.attempt}):
- Total Meshes: ${options.report.totalMeshes}, Vertices: ${options.report.totalVertices}, Triangles: ${options.report.totalTriangles}
- Disconnected floating components: ${options.report.disconnectedComponents.join(", ") || "none"}
- Ground minY: ${options.report.groundMinY.toFixed(3)}
- Issues detected:
${issueSummary || "none"}

${semanticSummary}

Existing components:
${componentList}

Available materialIds: ${materialList}

Provide targeted corrections (deltaPosX/Y/Z, scaleMultiplier) to close gaps, fix wrong proportions/orientation, and add any missing structural or accent components.`;

  const tCorrStart = Date.now();
  for (const modelName of PLANNER_MODELS) {
    if (isModelExhausted(modelName)) continue;
    if (Date.now() - tCorrStart > 18000) break;
    try {
      const response: any = await Promise.race([
        ai.models.generateContent({
          model: modelName,
          contents: [{ role: "user", parts: [{ text: promptText }] }],
          config: {
            systemInstruction:
              "You are a 3D QA Engineer fixing geometry defects and disconnected components in a multi-part assembly. Output strict JSON matching the schema.",
            ...buildPlannerThinkingOrTemp(modelName, 0.2),
            responseMimeType: "application/json",
            responseSchema: CORRECTION_RESPONSE_SCHEMA,
          },
        }),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error(`Correction planner timeout (${modelName})`)), 14000)
        ),
      ]);

      const raw = typeof response?.text === "string" ? response.text.trim() : "";
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      const normExtra = normalizeBlueprintPayload(
        {
          title: options.blueprint.title,
          category: options.blueprint.category,
          summary: options.blueprint.summary,
          overallWidth: options.blueprint.overallDimensions.width,
          overallHeight: options.blueprint.overallDimensions.height,
          overallDepth: options.blueprint.overallDimensions.depth,
          materials: options.blueprint.materials,
          components: Array.isArray(parsed.additionalComponents) ? parsed.additionalComponents : [],
        },
        options.blueprint.preferredPipeline,
        options.blueprint.title
      );

      return {
        diagnosis: String(parsed.diagnosis || "Applied geometry alignment corrections."),
        adjustments: Array.isArray(parsed.adjustments) ? parsed.adjustments : [],
        additionalComponents: normExtra.components,
      };
    } catch (err: any) {
      markModelCooldownFromError(modelName, err);
    }
  }

  return null;
}
