import type {
  AstraPipelineMethod,
  ProceduralAssemblyBlueprint,
  ProceduralComponentSpec,
  ProceduralMaterialSpec,
} from "../types.js";

function inferColor(prompt: string, fallbackHex: string): string {
  const lower = prompt.toLowerCase();
  const colorMap: Array<[RegExp, string]> = [
    [/\bmatte\s*black|carbon\s*black|stealth\s*black|jet\s*black\b/, "#1b1f26"],
    [/\bdark\s*gr[ae]y|charcoal|gunmetal|graphite|slate\s*gr[ae]y|space\s*gr[ae]y\b/, "#3a404a"],
    [/\blight\s*gr[ae]y|silver|titanium|aluminum|aluminium|chrome\b/, "#b8c2cc"],
    [/\bwhite|pearl|ivory|arctic\b/, "#e8edf2"],
    [/\bred|crimson|scarlet|ferrari|case\s*ih|massey\b/, "#c81e2b"],
    [/\bblue|cobalt|sapphire|navy|new\s*holland|ford\b/, "#2358b8"],
    [/\bcyan|teal|turquoise\b/, "#1498b8"],
    [/\borange|kubota|tangerine|amber\b/, "#d96b1b"],
    [/\byellow|caterpillar|cat|jcb|komatsu|gold|brass\b/, "#eab308"],
    [/\bgreen|john\s*deere|fendt|claas|emerald|olive|military\b/, "#247a3b"],
    [/\bwood|oak|walnut|mahogany\b/, "#7c4f2b"],
    [/\bblack\b/, "#20252d"],
  ];
  for (const [re, hex] of colorMap) {
    if (re.test(lower)) return hex;
  }
  return fallbackHex;
}

function makeMat(
  id: string,
  name: string,
  colorHex: string,
  roughness: number,
  metalness: number,
  pattern: ProceduralMaterialSpec["pattern"],
  extra?: Partial<ProceduralMaterialSpec>
): ProceduralMaterialSpec {
  return {
    id,
    name,
    colorHex,
    roughness,
    metalness,
    pattern,
    ...extra,
  };
}

function comp(
  id: string,
  name: string,
  geometryType: ProceduralComponentSpec["geometryType"],
  materialId: string,
  position: [number, number, number],
  rotationDeg: [number, number, number],
  dimensions: ProceduralComponentSpec["dimensions"],
  opts?: {
    parentId?: string;
    role?: ProceduralComponentSpec["role"];
    semanticRole?: string;
    symmetry?: ProceduralComponentSpec["symmetry"];
    scale?: [number, number, number];
    attachmentPoint?: [number, number, number];
    connectsTo?: string;
    groundContact?: boolean;
  }
): ProceduralComponentSpec {
  return {
    id,
    name,
    parentId: opts?.parentId,
    semanticRole: opts?.semanticRole,
    role: opts?.role || "secondary",
    geometryType,
    materialId,
    position,
    rotationDeg,
    scale: opts?.scale || [1, 1, 1],
    symmetry: opts?.symmetry || "none",
    attachmentPoint: opts?.attachmentPoint,
    connectsTo: opts?.connectsTo,
    groundContact: opts?.groundContact,
    dimensions,
  };
}

// =========================================================================
// 1. Dedicated Tractor Generation System (6 Variants)
// =========================================================================

export function buildTractorTemplate(
  prompt: string,
  pipeline: AstraPipelineMethod
): ProceduralAssemblyBlueprint {
  const lower = prompt.toLowerCase();
  const variant = /\b(compact|lawn|mini|garden|subcompact)\b/.test(lower)
    ? "compact"
    : /\b(orchard|vineyard|narrow)\b/.test(lower)
    ? "orchard"
    : /\b(heavy|articulated|4wd|8r|9r|row\s*crop|mega|big)\b/.test(lower)
    ? "heavy_duty"
    : /\b(utility|open\s*cab|rops|vintage|classic)\b/.test(lower)
    ? "utility"
    : "agricultural";

  const hasEnclosedCab =
    /\b(cabin|enclosed|cab|glass|modern)\b/.test(lower) ||
    (variant !== "compact" && variant !== "orchard" && !/\b(open|no\s*cab|without\s*cab)\b/.test(lower));

  const bodyPaintHex = inferColor(prompt, "#247a3b"); // Classic tractor green unless prompt specifies red/blue/orange/yellow
  const rimPaintHex = /\b(john\s*deere|green)\b/.test(lower) || bodyPaintHex === "#247a3b" ? "#eab308" : "#d8dee6";

  const s =
    variant === "compact" ? 0.68 : variant === "orchard" ? 0.84 : variant === "heavy_duty" ? 1.15 : 1.0;

  const rearR = 0.76 * s;
  const rearW = 0.4 * s;
  const frontR = 0.46 * s;
  const frontW = 0.26 * s;
  const rearZ = -0.88 * s;
  const frontZ = 1.16 * s;
  const rearTrackX = 0.86 * s;
  const frontTrackX = 0.76 * s;
  const chassisY = rearR * 0.94;

  const materials: ProceduralMaterialSpec[] = [
    makeMat("tractor_enamel", "Painted Tractor Enamel", bodyPaintHex, 0.24, 0.45, "painted_metal", { clearcoat: 0.75 }),
    makeMat("chassis_iron", "Cast Iron Undercarriage", "#1e242c", 0.62, 0.78, "rustic_iron"),
    makeMat("rim_paint", "Heavy Wheel Rim Paint", rimPaintHex, 0.3, 0.52, "painted_metal"),
    makeMat("tire_rubber", "Deep Lug Agricultural Rubber", "#14161a", 0.9, 0.03, "rubber_tread"),
    makeMat("hydraulic_chrome", "Hydraulic Chrome Steel", "#d4dce4", 0.14, 0.96, "brushed_metal"),
    makeMat("black_polymer", "Matte Trim & Grille Polymer", "#1b2028", 0.58, 0.08, "matte_ceramic"),
    makeMat("cab_glass", "Tinted Safety Cab Glass", "#1f3f5f", 0.06, 0.12, "glass_optic", { opacity: 0.36, clearcoat: 1.0 }),
    makeMat("seat_leather", "Suspended Seat Fabric", "#282321", 0.72, 0.04, "leather"),
    makeMat("headlight_led", "Work & Headlight Lamp", "#fefce8", 0.08, 0.1, "glass_optic", {
      emissiveHex: "#fef08a",
      emissiveIntensity: 1.45,
    }),
    makeMat("beacon_amber", "Safety Beacon & Tail Lamps", "#f97316", 0.16, 0.1, "glass_optic", {
      emissiveHex: "#fb923c",
      emissiveIntensity: 1.35,
    }),
  ];

  const components: ProceduralComponentSpec[] = [
    // 1. Central heavy cast-iron frame spine
    comp(
      "chassis_frame",
      "Tractor_Main_Chassis_Frame",
      "beveled_panel",
      "chassis_iron",
      [0, chassisY, 0.12 * s],
      [0, 0, 0],
      { width: 0.48 * s, height: 0.26 * s, depth: 2.28 * s, bevel: 0.025 * s },
      { role: "primary", semanticRole: "chassis" }
    ),

    // 2. Transmission / differential housing & PTO rear assembly
    comp(
      "transmission_housing",
      "Transmission_Differential_Housing",
      "beveled_panel",
      "chassis_iron",
      [0, -0.02 * s, -0.58 * s],
      [0, 0, 0],
      { width: 0.56 * s, height: 0.38 * s, depth: 0.95 * s, bevel: 0.03 * s },
      { parentId: "chassis_frame", role: "secondary", semanticRole: "transmission", connectsTo: "chassis_frame" }
    ),
    comp(
      "rear_axle_housing",
      "Rear_Drive_Axle_Housing",
      "cylinder",
      "chassis_iron",
      [0, rearR - chassisY, rearZ],
      [0, 0, 90],
      { radius: 0.13 * s, height: 1.56 * s, segments: 20 },
      { parentId: "chassis_frame", role: "secondary", semanticRole: "axle", connectsTo: "transmission_housing" }
    ),
    comp(
      "front_bolster_drop",
      "Front_Axle_Pivot_Bolster",
      "beveled_panel",
      "chassis_iron",
      [0, (frontR - chassisY) * 0.52, frontZ],
      [0, 0, 0],
      { width: 0.36 * s, height: Math.max(0.16 * s, Math.abs(chassisY - frontR) * 0.95), depth: 0.34 * s, bevel: 0.02 * s },
      { parentId: "chassis_frame", role: "secondary", semanticRole: "chassis" }
    ),
    comp(
      "front_axle_housing",
      "Front_Steerable_Axle",
      "cylinder",
      "chassis_iron",
      [0, frontR - chassisY, frontZ],
      [0, 0, 90],
      { radius: 0.085 * s, height: 1.38 * s, segments: 18 },
      { parentId: "chassis_frame", role: "secondary", semanticRole: "axle", connectsTo: "front_bolster_drop" }
    ),
    comp(
      "front_steering_ram",
      "Front_Steering_Hydraulic_Cylinder",
      "hydraulic_cylinder",
      "hydraulic_chrome",
      [0, frontR - chassisY - 0.02 * s, frontZ + 0.14 * s],
      [0, 0, 90],
      { radius: 0.032 * s, height: 0.84 * s, segments: 16 },
      { parentId: "chassis_frame", role: "accent", semanticRole: "hydraulic" }
    ),

    // 3. Sculpted tapered engine hood (Loft curve extending forward from cabin to front nose)
    comp(
      "engine_hood",
      "Sculpted_Engine_Hood",
      "loft",
      "tractor_enamel",
      [0, 0.38 * s, 0.68 * s],
      [0, 0, 0],
      {
        segments: 24,
        loftSections: [
          { z: -0.68 * s, y: 0.04 * s, width: 0.82 * s, height: 0.62 * s, bevelRatio: 0.32 },
          { z: -0.15 * s, y: 0.02 * s, width: 0.74 * s, height: 0.58 * s, bevelRatio: 0.36 },
          { z: 0.42 * s, y: -0.02 * s, width: 0.64 * s, height: 0.5 * s, bevelRatio: 0.4 },
          { z: 0.72 * s, y: -0.08 * s, width: 0.52 * s, height: 0.38 * s, bevelRatio: 0.45 },
        ],
      },
      { parentId: "chassis_frame", role: "primary", semanticRole: "hood", connectsTo: "chassis_frame" }
    ),
    comp(
      "engine_block_core",
      "Diesel_Engine_Block",
      "beveled_panel",
      "chassis_iron",
      [0, 0.16 * s, 0.66 * s],
      [0, 0, 0],
      { width: 0.52 * s, height: 0.42 * s, depth: 0.96 * s, bevel: 0.03 * s },
      { parentId: "chassis_frame", role: "secondary", semanticRole: "engine" }
    ),
    comp(
      "hood_grille",
      "Front_Radiator_Grille",
      "beveled_panel",
      "black_polymer",
      [0, 0.28 * s, 1.42 * s],
      [-10, 0, 0],
      { width: 0.48 * s, height: 0.34 * s, depth: 0.06 * s, bevel: 0.015 * s },
      { parentId: "chassis_frame", role: "accent", semanticRole: "grille", connectsTo: "engine_hood" }
    ),
    comp(
      "front_bumper_weights",
      "Front_Bumper_Counterweight_Pack",
      "beveled_panel",
      "chassis_iron",
      [0, -0.02 * s, 1.44 * s],
      [0, 0, 0],
      { width: 0.62 * s, height: 0.22 * s, depth: 0.22 * s, bevel: 0.02 * s },
      { parentId: "chassis_frame", role: "secondary", semanticRole: "bumper" }
    ),

    // 4. Vertical Exhaust Stack & Air Intake Pre-Cleaner
    comp(
      "exhaust_stack",
      "Vertical_Exhaust_Muffler_Stack",
      "tube",
      "chassis_iron",
      [0.39 * s, 0.74 * s, 0.34 * s],
      [0, 0, 0],
      {
        tubeRadius: 0.042 * s,
        segments: 24,
        curvePoints: [
          [-0.08 * s, -0.45 * s, 0],
          [0.02 * s, -0.32 * s, 0],
          [0.02 * s, 0.25 * s, 0],
          [0.02 * s, 0.48 * s, -0.06 * s],
        ],
      },
      { parentId: "chassis_frame", role: "secondary", semanticRole: "exhaust" }
    ),
    comp(
      "exhaust_shield",
      "Exhaust_Heat_Shield_Sleeve",
      "hollow_cylinder",
      "black_polymer",
      [0.41 * s, 0.72 * s, 0.34 * s],
      [0, 0, 0],
      { radius: 0.062 * s, innerRadius: 0.046 * s, height: 0.46 * s, segments: 18 },
      { parentId: "chassis_frame", role: "accent", semanticRole: "exhaust" }
    ),
    comp(
      "air_intake",
      "Air_Intake_Precleaner_Snorkel",
      "cylinder",
      "black_polymer",
      [-0.38 * s, 0.78 * s, 0.32 * s],
      [0, 0, 0],
      { radiusTop: 0.055 * s, radiusBottom: 0.036 * s, height: 0.56 * s, segments: 16 },
      { parentId: "chassis_frame", role: "accent", semanticRole: "intake" }
    ),

    // 5. Rear 3-Point Hitch, PTO Shaft & Hydraulic Lift Rams
    comp(
      "rear_pto_shaft",
      "Rear_PTO_Spline_Shaft",
      "cylinder",
      "hydraulic_chrome",
      [0, -0.08 * s, -1.16 * s],
      [90, 0, 0],
      { radius: 0.045 * s, height: 0.26 * s, segments: 16 },
      { parentId: "chassis_frame", role: "accent", semanticRole: "hitch" }
    ),
    comp(
      "rear_hitch_arm_R",
      "Rear_Hitch_Lower_Link_R",
      "beveled_panel",
      "chassis_iron",
      [0.28 * s, -0.16 * s, -1.26 * s],
      [-10, 0, 0],
      { width: 0.06 * s, height: 0.08 * s, depth: 0.52 * s, bevel: 0.01 * s },
      { parentId: "chassis_frame", role: "secondary", semanticRole: "hitch", symmetry: "mirror_x" }
    ),
    comp(
      "rear_hitch_top_link",
      "Rear_Hitch_Top_Link",
      "hydraulic_cylinder",
      "hydraulic_chrome",
      [0, 0.16 * s, -1.24 * s],
      [78, 0, 0],
      { radius: 0.03 * s, height: 0.52 * s, segments: 14 },
      { parentId: "chassis_frame", role: "accent", semanticRole: "hitch" }
    ),
    comp(
      "rear_lift_ram_R",
      "Rear_Hitch_Lift_Cylinder_R",
      "hydraulic_cylinder",
      "hydraulic_chrome",
      [0.24 * s, 0.04 * s, -1.04 * s],
      [18, 0, 0],
      { radius: 0.036 * s, height: 0.42 * s, segments: 14 },
      { parentId: "chassis_frame", role: "accent", semanticRole: "hydraulic", symmetry: "mirror_x" }
    ),

    // 6. Operator Platform, Seat, Controls & Boarding Steps
    comp(
      "operator_deck",
      "Operator_Platform_Floor",
      "beveled_panel",
      "chassis_iron",
      [0, 0.22 * s, -0.52 * s],
      [0, 0, 0],
      { width: 1.08 * s, height: 0.09 * s, depth: 1.02 * s, bevel: 0.02 * s },
      { parentId: "chassis_frame", role: "secondary", semanticRole: "interior" }
    ),
    comp(
      "boarding_step_R",
      "Boarding_Step_Ladder_R",
      "beveled_panel",
      "chassis_iron",
      [0.58 * s, -0.05 * s, -0.14 * s],
      [0, 0, 0],
      { width: 0.16 * s, height: 0.36 * s, depth: 0.32 * s, bevel: 0.015 * s },
      { parentId: "chassis_frame", role: "accent", semanticRole: "step", symmetry: "mirror_x" }
    ),
    comp(
      "operator_seat",
      "Operator_Suspension_Seat",
      "beveled_panel",
      "seat_leather",
      [0, 0.5 * s, -0.74 * s],
      [0, 0, 0],
      { width: 0.46 * s, height: 0.16 * s, depth: 0.44 * s, bevel: 0.03 * s },
      { parentId: "chassis_frame", role: "secondary", semanticRole: "seat" }
    ),
    comp(
      "operator_seat_back",
      "Operator_Seat_Backrest",
      "beveled_panel",
      "seat_leather",
      [0, 0.78 * s, -0.92 * s],
      [-10, 0, 0],
      { width: 0.42 * s, height: 0.48 * s, depth: 0.12 * s, bevel: 0.03 * s },
      { parentId: "chassis_frame", role: "secondary", semanticRole: "seat" }
    ),
    comp(
      "steering_column",
      "Steering_Column_Console",
      "cylinder",
      "black_polymer",
      [0, 0.58 * s, -0.16 * s],
      [-24, 0, 0],
      { radiusTop: 0.065 * s, radiusBottom: 0.095 * s, height: 0.62 * s, segments: 16 },
      { parentId: "chassis_frame", role: "secondary", semanticRole: "steering" }
    ),
    comp(
      "steering_wheel",
      "Tractor_Steering_Wheel",
      "torus",
      "black_polymer",
      [0, 0.32 * s, 0],
      [90, 0, 0],
      { radius: 0.19 * s, tubeRadius: 0.022 * s, segments: 24 },
      { parentId: "steering_column", role: "accent", semanticRole: "steering" }
    ),
    comp(
      "dashboard_pod",
      "Instrument_Dashboard_Cluster",
      "beveled_panel",
      "black_polymer",
      [0, 0.62 * s, -0.06 * s],
      [-22, 0, 0],
      { width: 0.48 * s, height: 0.16 * s, depth: 0.22 * s, bevel: 0.02 * s },
      { parentId: "chassis_frame", role: "accent", semanticRole: "interior" }
    ),
    comp(
      "gear_control_lever",
      "Gear_Hydraulic_Control_Console",
      "beveled_panel",
      "black_polymer",
      [0.34 * s, 0.52 * s, -0.62 * s],
      [0, 0, 0],
      { width: 0.18 * s, height: 0.24 * s, depth: 0.44 * s, bevel: 0.02 * s },
      { parentId: "chassis_frame", role: "accent", semanticRole: "interior" }
    ),

    // 7. Curved Rear Wheel Fenders (Mudguards hugging rear tires)
    comp(
      "rear_fender_R",
      "Curved_Rear_Fender_R",
      "loft",
      "tractor_enamel",
      [0.74 * s, 0.42 * s, -0.78 * s],
      [0, 0, 0],
      {
        segments: 18,
        loftSections: [
          { z: -0.72 * s, y: -0.22 * s, width: 0.44 * s, height: 0.05 * s, bevelRatio: 0.4 },
          { z: -0.35 * s, y: 0.16 * s, width: 0.44 * s, height: 0.05 * s, bevelRatio: 0.4 },
          { z: 0.18 * s, y: 0.22 * s, width: 0.44 * s, height: 0.05 * s, bevelRatio: 0.4 },
          { z: 0.56 * s, y: -0.04 * s, width: 0.42 * s, height: 0.05 * s, bevelRatio: 0.4 },
        ],
      },
      { parentId: "chassis_frame", role: "secondary", semanticRole: "fender", symmetry: "mirror_x" }
    ),

    // 8. Front Headlights & Rear Tail Lights
    comp(
      "headlight_R",
      "Front_Headlight_Lamp_R",
      "beveled_panel",
      "headlight_led",
      [0.16 * s, 0.28 * s, 1.44 * s],
      [0, 10, 0],
      { width: 0.13 * s, height: 0.08 * s, depth: 0.06 * s, bevel: 0.015 * s },
      { parentId: "chassis_frame", role: "accent", semanticRole: "light", symmetry: "mirror_x" }
    ),
    comp(
      "taillight_R",
      "Rear_Tail_Lamp_R",
      "beveled_panel",
      "beacon_amber",
      [0.64 * s, 0.56 * s, -1.32 * s],
      [0, 0, 0],
      { width: 0.12 * s, height: 0.08 * s, depth: 0.06 * s, bevel: 0.01 * s },
      { parentId: "chassis_frame", role: "accent", semanticRole: "light", symmetry: "mirror_x" }
    ),

    // 9. LARGE REAR TREADED WHEELS & DISHED RIMS (Touching y = 0)
    comp(
      "rear_tire_R",
      "Rear_Treaded_Tire_Right",
      "treaded_tire",
      "tire_rubber",
      [rearTrackX, rearR - chassisY, rearZ],
      [0, 0, -90],
      { radius: rearR, innerRadius: rearR * 0.54, width: rearW, lugCount: 18, lugHeight: rearR * 0.075, segments: 32 },
      { parentId: "chassis_frame", role: "primary", semanticRole: "wheel", groundContact: true }
    ),
    comp(
      "rear_rim_R",
      "Rear_Wheel_Rim_Right",
      "wheel_rim",
      "rim_paint",
      [0, 0, 0],
      [0, 0, 0],
      { radius: rearR * 0.56, width: rearW * 0.85, spokeCount: 6, dishDepth: rearW * 0.3, segments: 24 },
      { parentId: "rear_tire_R", role: "secondary", semanticRole: "wheel" }
    ),
    comp(
      "rear_tire_L",
      "Rear_Treaded_Tire_Left",
      "treaded_tire",
      "tire_rubber",
      [-rearTrackX, rearR - chassisY, rearZ],
      [0, 0, 90],
      { radius: rearR, innerRadius: rearR * 0.54, width: rearW, lugCount: 18, lugHeight: rearR * 0.075, segments: 32 },
      { parentId: "chassis_frame", role: "primary", semanticRole: "wheel", groundContact: true }
    ),
    comp(
      "rear_rim_L",
      "Rear_Wheel_Rim_Left",
      "wheel_rim",
      "rim_paint",
      [0, 0, 0],
      [0, 0, 0],
      { radius: rearR * 0.56, width: rearW * 0.85, spokeCount: 6, dishDepth: rearW * 0.3, segments: 24 },
      { parentId: "rear_tire_L", role: "secondary", semanticRole: "wheel" }
    ),

    // 10. SMALLER FRONT TREADED STEERING WHEELS & RIMS (Touching y = 0)
    comp(
      "front_tire_R",
      "Front_Treaded_Tire_Right",
      "treaded_tire",
      "tire_rubber",
      [frontTrackX, frontR - chassisY, frontZ],
      [0, 0, -90],
      { radius: frontR, innerRadius: frontR * 0.55, width: frontW, lugCount: 14, lugHeight: frontR * 0.075, segments: 28 },
      { parentId: "chassis_frame", role: "primary", semanticRole: "wheel", groundContact: true }
    ),
    comp(
      "front_rim_R",
      "Front_Wheel_Rim_Right",
      "wheel_rim",
      "rim_paint",
      [0, 0, 0],
      [0, 0, 0],
      { radius: frontR * 0.57, width: frontW * 0.84, spokeCount: 6, dishDepth: frontW * 0.25, segments: 22 },
      { parentId: "front_tire_R", role: "secondary", semanticRole: "wheel" }
    ),
    comp(
      "front_tire_L",
      "Front_Treaded_Tire_Left",
      "treaded_tire",
      "tire_rubber",
      [-frontTrackX, frontR - chassisY, frontZ],
      [0, 0, 90],
      { radius: frontR, innerRadius: frontR * 0.55, width: frontW, lugCount: 14, lugHeight: frontR * 0.075, segments: 28 },
      { parentId: "chassis_frame", role: "primary", semanticRole: "wheel", groundContact: true }
    ),
    comp(
      "front_rim_L",
      "Front_Wheel_Rim_Left",
      "wheel_rim",
      "rim_paint",
      [0, 0, 0],
      [0, 0, 0],
      { radius: frontR * 0.57, width: frontW * 0.84, spokeCount: 6, dishDepth: frontW * 0.25, segments: 22 },
      { parentId: "front_tire_L", role: "secondary", semanticRole: "wheel" }
    ),
  ];

  // 11. Enclosed Cab OR Open ROPS Rollbar
  if (hasEnclosedCab) {
    components.push(
      comp(
        "cabin_frame",
        "ROPS_Safety_Cab_Frame",
        "cab_frame",
        "black_polymer",
        [0, 0.86 * s, -0.56 * s],
        [0, 0, 0],
        { width: 1.08 * s, height: 1.18 * s, depth: 1.14 * s, bevel: 0.055 * s },
        { parentId: "chassis_frame", role: "secondary", semanticRole: "cabin" }
      ),
      comp(
        "cabin_windshield",
        "Cab_Front_Windshield_Glass",
        "beveled_panel",
        "cab_glass",
        [0, 0.86 * s, -0.02 * s],
        [-8, 0, 0],
        { width: 0.96 * s, height: 1.04 * s, depth: 0.03 * s, bevel: 0.008 * s },
        { parentId: "chassis_frame", role: "secondary", semanticRole: "glass" }
      ),
      comp(
        "cabin_side_window_R",
        "Cab_Side_Window_Glass_R",
        "beveled_panel",
        "cab_glass",
        [0.51 * s, 0.86 * s, -0.56 * s],
        [0, 0, 0],
        { width: 0.028 * s, height: 1.02 * s, depth: 0.98 * s, bevel: 0.008 * s },
        { parentId: "chassis_frame", role: "secondary", semanticRole: "glass", symmetry: "mirror_x" }
      ),
      comp(
        "cabin_rear_window",
        "Cab_Rear_Window_Glass",
        "beveled_panel",
        "cab_glass",
        [0, 0.88 * s, -1.11 * s],
        [8, 0, 0],
        { width: 0.94 * s, height: 0.98 * s, depth: 0.03 * s, bevel: 0.008 * s },
        { parentId: "chassis_frame", role: "secondary", semanticRole: "glass" }
      ),
      comp(
        "cabin_roof",
        "Sculpted_Cab_Roof_Canopy",
        "loft",
        "tractor_enamel",
        [0, 1.5 * s, -0.54 * s],
        [0, 0, 0],
        {
          segments: 20,
          loftSections: [
            { z: -0.66 * s, y: -0.01 * s, width: 1.18 * s, height: 0.11 * s, bevelRatio: 0.35 },
            { z: 0.0, y: 0.02 * s, width: 1.24 * s, height: 0.14 * s, bevelRatio: 0.35 },
            { z: 0.68 * s, y: 0.0, width: 1.16 * s, height: 0.11 * s, bevelRatio: 0.38 },
          ],
        },
        { parentId: "chassis_frame", role: "secondary", semanticRole: "cabin" }
      ),
      comp(
        "cab_mirror_R",
        "Cab_Side_Mirror_R",
        "beveled_panel",
        "black_polymer",
        [0.72 * s, 1.06 * s, -0.04 * s],
        [0, -14, 0],
        { width: 0.11 * s, height: 0.2 * s, depth: 0.04 * s, bevel: 0.01 * s },
        { parentId: "chassis_frame", role: "accent", semanticRole: "mirror", symmetry: "mirror_x" }
      ),
      comp(
        "cab_worklight_R",
        "Cab_Roof_Work_Light_R",
        "beveled_panel",
        "headlight_led",
        [0.4 * s, 1.48 * s, 0.12 * s],
        [15, 0, 0],
        { width: 0.14 * s, height: 0.07 * s, depth: 0.06 * s, bevel: 0.01 * s },
        { parentId: "chassis_frame", role: "accent", semanticRole: "light", symmetry: "mirror_x" }
      ),
      comp(
        "warning_beacon",
        "Roof_Warning_Beacon",
        "cylinder",
        "beacon_amber",
        [0, 1.62 * s, -0.35 * s],
        [0, 0, 0],
        { radiusTop: 0.045 * s, radiusBottom: 0.055 * s, height: 0.12 * s, segments: 14 },
        { parentId: "chassis_frame", role: "accent", semanticRole: "light" }
      )
    );
  } else {
    components.push(
      comp(
        "rops_rollbar",
        "ROPS_Safety_Roll_Arch",
        "tube",
        "black_polymer",
        [0, 0.92 * s, -0.92 * s],
        [0, 0, 0],
        {
          tubeRadius: 0.045 * s,
          segments: 22,
          curvePoints: [
            [-0.48 * s, -0.58 * s, 0],
            [-0.46 * s, 0.42 * s, 0],
            [0, 0.48 * s, 0],
            [0.46 * s, 0.42 * s, 0],
            [0.48 * s, -0.58 * s, 0],
          ],
        },
        { parentId: "chassis_frame", role: "secondary", semanticRole: "cabin" }
      )
    );
  }

  return {
    title: `${variant === "compact" ? "Compact" : variant === "heavy_duty" ? "Heavy 4WD" : variant === "orchard" ? "Orchard" : "Modern Agricultural"} Tractor`,
    category: "tractor",
    objectCategory: "tractor_vehicle",
    summary:
      "Agricultural tractor assembly with cast-iron chassis, sculpted forward lofted engine hood, diesel block, vertical exhaust stack, air intake, transmission & rear 3-point hitch with hydraulics, oversized rear chevron-lugged tires & smaller front steering tires with bolted rims, fenders, steps, seat, steering wheel, and glazed ROPS cabin.",
    overallDimensions: {
      width: 2.12 * s,
      height: (hasEnclosedCab ? 2.42 : 1.95) * s,
      depth: 3.35 * s,
    },
    materials,
    components,
    preferredPipeline: pipeline,
    routingRationale:
      "Constructed with dedicated tractor geometry engine using treaded_tire chevron lugs, deep-dish wheel_rim hubs, lofted tapered hood, hydraulic_cylinder actuators, and cab_frame glazing.",
  };
}

// =========================================================================
// 2. Construction Vehicles (Excavator, Bulldozer, Crane, Forklift)
// =========================================================================

export function buildConstructionVehicleTemplate(
  prompt: string,
  pipeline: AstraPipelineMethod
): ProceduralAssemblyBlueprint {
  const lower = prompt.toLowerCase();
  const isBulldozer = /\b(bulldozer|dozer)\b/.test(lower);
  const isCrane = /\b(crane|mobile\s*crane|tower\s*crane)\b/.test(lower);
  const isForklift = /\b(forklift|lift\s*truck)\b/.test(lower);
  const paintHex = inferColor(prompt, "#eab308");

  const materials: ProceduralMaterialSpec[] = [
    makeMat("cat_yellow", "Heavy Equipment Enamel", paintHex, 0.28, 0.42, "painted_metal", { clearcoat: 0.65 }),
    makeMat("dark_steel", "Crawler Track & Counterweight Steel", "#1f242c", 0.6, 0.82, "rustic_iron"),
    makeMat("chrome_ram", "Hydraulic Chrome Rod", "#dce2ea", 0.12, 0.96, "brushed_metal"),
    makeMat("cab_glass", "Operator Cab Glass", "#1f3f5f", 0.06, 0.12, "glass_optic", { opacity: 0.36 }),
    makeMat("rubber_tire", "Industrial Tire Rubber", "#14161a", 0.88, 0.04, "rubber_tread"),
    makeMat("beacon_lamp", "Safety Beacon", "#f97316", 0.15, 0.1, "glass_optic", {
      emissiveHex: "#fb923c",
      emissiveIntensity: 1.4,
    }),
  ];

  if (isForklift) {
    const components: ProceduralComponentSpec[] = [
      comp("forklift_body", "Counterweight_Chassis_Body", "loft", "cat_yellow", [0, 0.56, -0.1], [0, 0, 0], {
        segments: 20,
        loftSections: [
          { z: -0.92, y: 0.08, width: 0.96, height: 0.66, bevelRatio: 0.36 },
          { z: 0.0, y: 0.04, width: 1.04, height: 0.62, bevelRatio: 0.34 },
          { z: 0.78, y: -0.05, width: 0.96, height: 0.44, bevelRatio: 0.35 },
        ],
      }, { role: "primary", semanticRole: "chassis" }),
      comp("cab_overhead", "Overhead_ROPS_Guard", "cab_frame", "dark_steel", [0, 0.72, -0.04], [0, 0, 0], { width: 0.92, height: 1.08, depth: 0.98, bevel: 0.05 }, { parentId: "forklift_body", role: "secondary", semanticRole: "cabin" }),
      comp("operator_seat", "Operator_Seat", "beveled_panel", "dark_steel", [0, 0.44, -0.14], [0, 0, 0], { width: 0.44, height: 0.38, depth: 0.42, bevel: 0.03 }, { parentId: "forklift_body", role: "secondary", semanticRole: "seat" }),
      comp("steering_wheel", "Steering_Wheel", "torus", "dark_steel", [0, 0.58, 0.28], [62, 0, 0], { radius: 0.16, tubeRadius: 0.02, segments: 20 }, { parentId: "forklift_body", role: "accent", semanticRole: "steering" }),
      comp("mast_rail_R", "Vertical_Lift_Mast_R", "beveled_panel", "dark_steel", [0.28, 0.68, 0.96], [0, 0, 0], { width: 0.09, height: 2.05, depth: 0.14, bevel: 0.01 }, { parentId: "forklift_body", role: "secondary", semanticRole: "mast", symmetry: "mirror_x" }),
      comp("mast_hydraulic", "Mast_Lift_Cylinder", "hydraulic_cylinder", "chrome_ram", [0, 0.62, 0.92], [0, 0, 0], { radius: 0.045, height: 1.45 }, { parentId: "forklift_body", role: "accent", semanticRole: "hydraulic" }),
      comp("fork_carriage", "Fork_Carriage_Plate", "beveled_panel", "dark_steel", [0, -0.16, 1.08], [0, 0, 0], { width: 0.86, height: 0.34, depth: 0.07, bevel: 0.01 }, { parentId: "forklift_body", role: "secondary", semanticRole: "mast" }),
      comp("fork_blade_R", "Steel_Fork_Tine_R", "beveled_panel", "dark_steel", [0.22, -0.32, 1.56], [0, 0, 0], { width: 0.11, height: 0.045, depth: 0.98, bevel: 0.008 }, { parentId: "forklift_body", role: "secondary", semanticRole: "fork", symmetry: "mirror_x" }),
      comp("wheel_front_R", "Front_Load_Wheel_R", "treaded_tire", "rubber_tire", [0.52, 0.28, 0.64], [0, 0, -90], { radius: 0.28, innerRadius: 0.15, width: 0.2, lugCount: 14 }, { role: "secondary", semanticRole: "wheel", groundContact: true }),
      comp("wheel_front_L", "Front_Load_Wheel_L", "treaded_tire", "rubber_tire", [-0.52, 0.28, 0.64], [0, 0, 90], { radius: 0.28, innerRadius: 0.15, width: 0.2, lugCount: 14 }, { role: "secondary", semanticRole: "wheel", groundContact: true }),
      comp("wheel_rear_R", "Rear_Steer_Wheel_R", "treaded_tire", "rubber_tire", [0.46, 0.22, -0.72], [0, 0, -90], { radius: 0.22, innerRadius: 0.12, width: 0.16, lugCount: 12 }, { role: "secondary", semanticRole: "wheel", groundContact: true }),
      comp("wheel_rear_L", "Rear_Steer_Wheel_L", "treaded_tire", "rubber_tire", [-0.46, 0.22, -0.72], [0, 0, 90], { radius: 0.22, innerRadius: 0.12, width: 0.16, lugCount: 12 }, { role: "secondary", semanticRole: "wheel", groundContact: true }),
    ];
    return {
      title: "Industrial Counterbalance Forklift",
      category: "forklift",
      objectCategory: "construction_vehicle",
      summary: "Industrial forklift with counterweight chassis, ROPS guard, vertical mast, hydraulic lift ram, steel fork tines, and 4 treaded wheels.",
      overallDimensions: { width: 1.24, height: 2.18, depth: 2.95 },
      materials,
      components,
      preferredPipeline: pipeline,
      routingRationale: "Forklift template with mast, hydraulic ram, tines, and ground-aligned tires.",
    };
  }

  if (isBulldozer) {
    const components: ProceduralComponentSpec[] = [
      comp("undercarriage_frame", "Crawler_Undercarriage_Frame", "beveled_panel", "dark_steel", [0, 0.42, 0], [0, 0, 0], { width: 1.38, height: 0.34, depth: 2.25, bevel: 0.03 }, { role: "primary", semanticRole: "chassis" }),
      comp("track_R", "Crawler_Track_Belt_R", "tracked_tread", "dark_steel", [0.92, -0.06, 0], [0, 0, 0], { trackLength: 2.55, trackHeight: 0.72, width: 0.44, lugCount: 24 }, { parentId: "undercarriage_frame", role: "primary", semanticRole: "track", symmetry: "mirror_x", groundContact: true }),
      comp("engine_hood", "Sloped_Dozer_Engine_Hood", "loft", "cat_yellow", [0, 0.56, 0.56], [0, 0, 0], {
        segments: 20,
        loftSections: [
          { z: -0.58, y: 0.04, width: 1.06, height: 0.72, bevelRatio: 0.32 },
          { z: 0.0, y: 0.0, width: 0.98, height: 0.64, bevelRatio: 0.34 },
          { z: 0.62, y: -0.08, width: 0.88, height: 0.5, bevelRatio: 0.36 },
        ],
      }, { parentId: "undercarriage_frame", role: "secondary", semanticRole: "hood" }),
      comp("exhaust_pipe", "Vertical_Exhaust_Stack", "cylinder", "dark_steel", [0.34, 1.06, 0.48], [0, 0, 0], { radius: 0.05, height: 0.58 }, { parentId: "undercarriage_frame", role: "accent", semanticRole: "exhaust" }),
      comp("cab_frame", "ROPS_Operator_Cab", "cab_frame", "dark_steel", [0, 1.08, -0.44], [0, 0, 0], { width: 1.18, height: 1.08, depth: 1.08, bevel: 0.06 }, { parentId: "undercarriage_frame", role: "secondary", semanticRole: "cabin" }),
      comp("cab_glass", "Cab_Glazing_Enclosure", "beveled_panel", "cab_glass", [0, 1.08, -0.44], [0, 0, 0], { width: 1.1, height: 0.96, depth: 0.98, bevel: 0.02 }, { parentId: "undercarriage_frame", role: "secondary", semanticRole: "glass" }),
      comp("cab_roof", "Cab_Roof_Cap", "beveled_panel", "cat_yellow", [0, 1.66, -0.44], [0, 0, 0], { width: 1.26, height: 0.12, depth: 1.18, bevel: 0.03 }, { parentId: "undercarriage_frame", role: "secondary", semanticRole: "cabin" }),
      comp("push_arm_R", "Blade_Push_Arm_R", "beveled_panel", "dark_steel", [1.08, -0.06, 0.96], [0, 0, 0], { width: 0.12, height: 0.16, depth: 1.75, bevel: 0.015 }, { parentId: "undercarriage_frame", role: "secondary", semanticRole: "arm", symmetry: "mirror_x" }),
      comp("dozer_blade", "Curved_Steel_Dozer_Blade", "loft", "cat_yellow", [0, 0.08, 1.88], [0, 0, 0], {
        segments: 18,
        loftSections: [
          { z: -0.14, y: 0.36, width: 2.55, height: 0.16, bevelRatio: 0.25 },
          { z: 0.02, y: 0.0, width: 2.58, height: 0.44, bevelRatio: 0.25 },
          { z: 0.12, y: -0.34, width: 2.58, height: 0.18, bevelRatio: 0.2 },
        ],
      }, { parentId: "undercarriage_frame", role: "primary", semanticRole: "blade" }),
      comp("blade_lift_ram_R", "Blade_Lift_Hydraulic_Cylinder_R", "hydraulic_cylinder", "chrome_ram", [0.46, 0.48, 1.38], [56, 0, 0], { radius: 0.048, height: 0.88 }, { parentId: "undercarriage_frame", role: "accent", semanticRole: "hydraulic", symmetry: "mirror_x" }),
    ];
    return {
      title: "Crawler Bulldozer",
      category: "bulldozer",
      objectCategory: "construction_vehicle",
      summary: "Heavy crawler bulldozer with twin grouser tracks, sloped engine hood, glazed ROPS cab, push arms, hydraulic blade rams, and curved steel blade.",
      overallDimensions: { width: 2.6, height: 2.25, depth: 3.9 },
      materials,
      components,
      preferredPipeline: pipeline,
      routingRationale: "Bulldozer template built with tracked_tread crawlers, hydraulic_cylinder actuators, and lofted blade.",
    };
  }

  if (isCrane) {
    const components: ProceduralComponentSpec[] = [
      comp("crane_carrier", "Multi_Axle_Crane_Carrier", "beveled_panel", "cat_yellow", [0, 0.62, 0], [0, 0, 0], { width: 1.65, height: 0.42, depth: 3.6, bevel: 0.03 }, { role: "primary", semanticRole: "chassis" }),
      comp("carrier_cab", "Front_Driver_Cab", "beveled_panel", "cat_yellow", [0, 0.52, 1.48], [0, 0, 0], { width: 1.56, height: 0.72, depth: 0.78, bevel: 0.03 }, { parentId: "crane_carrier", role: "secondary", semanticRole: "cabin" }),
      comp("turntable", "Slewing_Turntable_Deck", "cylinder", "dark_steel", [0, 0.34, -0.32], [0, 0, 0], { radius: 0.68, height: 0.26, segments: 24 }, { parentId: "crane_carrier", role: "secondary", semanticRole: "turret" }),
      comp("operator_cab", "Upper_Crane_Operator_Cab", "beveled_panel", "cab_glass", [-0.52, 0.48, 0.14], [0, 0, 0], { width: 0.66, height: 0.82, depth: 0.88, bevel: 0.02 }, { parentId: "turntable", role: "secondary", semanticRole: "cabin" }),
      comp("counterweight", "Rear_Ballast_Counterweight", "beveled_panel", "dark_steel", [0, 0.42, -0.82], [0, 0, 0], { width: 1.48, height: 0.64, depth: 0.68, bevel: 0.03 }, { parentId: "turntable", role: "secondary", semanticRole: "counterweight" }),
      comp("boom_base", "Telescopic_Boom_Section_1", "beveled_panel", "cat_yellow", [0.16, 1.32, 0.56], [-42, 0, 0], { width: 0.38, height: 0.44, depth: 2.65, bevel: 0.025 }, { parentId: "turntable", role: "primary", semanticRole: "boom" }),
      comp("boom_tip", "Telescopic_Boom_Section_2", "beveled_panel", "dark_steel", [0, 0, 1.72], [0, 0, 0], { width: 0.28, height: 0.34, depth: 1.55, bevel: 0.02 }, { parentId: "boom_base", role: "secondary", semanticRole: "boom" }),
      comp("boom_lift_ram", "Boom_Elevation_Hydraulic_Cylinder", "hydraulic_cylinder", "chrome_ram", [0.16, 0.78, 0.26], [36, 0, 0], { radius: 0.075, height: 1.35 }, { parentId: "turntable", role: "accent", semanticRole: "hydraulic" }),
      comp("hook_cable", "Hoist_Wire_Cable", "cylinder", "dark_steel", [0, -0.78, 0.65], [42, 0, 0], { radius: 0.015, height: 1.4 }, { parentId: "boom_tip", role: "accent", semanticRole: "hook" }),
      comp("hook_block", "Heavy_Crane_Hook_Block", "beveled_panel", "beacon_lamp", [0, -0.72, 0], [0, 0, 0], { width: 0.22, height: 0.28, depth: 0.18, bevel: 0.02 }, { parentId: "hook_cable", role: "accent", semanticRole: "hook" }),
    ];
    for (const [idx, zPos] of [-1.25, 0.0, 1.25].entries()) {
      components.push(
        comp(`crane_tire_R_${idx}`, `Crane_Wheel_R_${idx + 1}`, "treaded_tire", "rubber_tire", [0.86, 0.4, zPos], [0, 0, -90], { radius: 0.4, innerRadius: 0.22, width: 0.28, lugCount: 16 }, { role: "secondary", semanticRole: "wheel", groundContact: true }),
        comp(`crane_tire_L_${idx}`, `Crane_Wheel_L_${idx + 1}`, "treaded_tire", "rubber_tire", [-0.86, 0.4, zPos], [0, 0, 90], { radius: 0.4, innerRadius: 0.22, width: 0.28, lugCount: 16 }, { role: "secondary", semanticRole: "wheel", groundContact: true })
      );
    }
    return {
      title: "Mobile Telescopic Crane",
      category: "crane",
      objectCategory: "construction_vehicle",
      summary: "All-terrain 6-wheel mobile crane with slewing turret, counterweight, hydraulic elevation ram, two-stage telescopic boom, hoist cable, and hook block.",
      overallDimensions: { width: 2.0, height: 3.45, depth: 4.35 },
      materials,
      components,
      preferredPipeline: pipeline,
      routingRationale: "Mobile crane template with multi-axle wheels, slewing deck, hydraulic cylinder, and telescoping boom.",
    };
  }

  // Default: Tracked Hydraulic Excavator (Test C!)
  const components: ProceduralComponentSpec[] = [
    // Undercarriage & Twin Tracked Crawler Belts
    comp("undercarriage_h_frame", "Undercarriage_H_Frame", "beveled_panel", "dark_steel", [0, 0.36, 0], [0, 0, 0], { width: 1.32, height: 0.26, depth: 1.56, bevel: 0.025 }, { role: "primary", semanticRole: "chassis" }),
    comp("crawler_track_R", "Crawler_Track_Belt_Right", "tracked_tread", "dark_steel", [0.88, -0.05, 0], [0, 0, 0], { trackLength: 2.65, trackHeight: 0.62, width: 0.44, lugCount: 24, segments: 20 }, { parentId: "undercarriage_h_frame", role: "primary", semanticRole: "track", groundContact: true }),
    comp("crawler_track_L", "Crawler_Track_Belt_Left", "tracked_tread", "dark_steel", [-0.88, -0.05, 0], [0, 0, 0], { trackLength: 2.65, trackHeight: 0.62, width: 0.44, lugCount: 24, segments: 20 }, { parentId: "undercarriage_h_frame", role: "primary", semanticRole: "track", groundContact: true }),
    comp("slew_ring_turret", "Slewing_Turntable_Ring", "cylinder", "dark_steel", [0, 0.24, 0], [0, 0, 0], { radius: 0.62, height: 0.24, segments: 24 }, { parentId: "undercarriage_h_frame", role: "secondary", semanticRole: "turret" }),

    // Upper Revolving House + Counterweight + Engine Deck
    comp("upper_deck", "Upper_Revolving_House_Deck", "beveled_panel", "cat_yellow", [0, 0.28, -0.18], [0, 0, 0], { width: 1.68, height: 0.32, depth: 2.15, bevel: 0.03 }, { parentId: "slew_ring_turret", role: "primary", semanticRole: "body" }),
    comp("rear_counterweight", "Curved_Rear_Counterweight", "loft", "cat_yellow", [0, 0.34, -0.95], [0, 0, 0], {
      segments: 20,
      loftSections: [
        { z: -0.34, y: 0.0, width: 1.46, height: 0.64, bevelRatio: 0.44 },
        { z: 0.0, y: 0.0, width: 1.68, height: 0.72, bevelRatio: 0.4 },
        { z: 0.32, y: 0.0, width: 1.66, height: 0.68, bevelRatio: 0.36 },
      ],
    }, { parentId: "upper_deck", role: "secondary", semanticRole: "counterweight" }),
    comp("engine_bonnet", "Upper_Engine_Hood_Cowling", "beveled_panel", "cat_yellow", [0.24, 0.42, -0.32], [0, 0, 0], { width: 1.06, height: 0.56, depth: 1.05, bevel: 0.035 }, { parentId: "upper_deck", role: "secondary", semanticRole: "hood" }),
    comp("exhaust_pipe", "Engine_Exhaust_Stack", "cylinder", "dark_steel", [0.42, 0.84, -0.58], [0, 0, 0], { radius: 0.048, height: 0.46 }, { parentId: "upper_deck", role: "accent", semanticRole: "exhaust" }),

    // Glazed Operator Cab on Left Side (-X)
    comp("operator_cab_frame", "Operator_Cab_ROPS_Frame", "cab_frame", "dark_steel", [-0.46, 0.66, 0.42], [0, 0, 0], { width: 0.78, height: 1.08, depth: 1.04, bevel: 0.05 }, { parentId: "upper_deck", role: "secondary", semanticRole: "cabin" }),
    comp("operator_cab_glass", "Operator_Cab_Glass_Windows", "beveled_panel", "cab_glass", [-0.46, 0.66, 0.42], [0, 0, 0], { width: 0.72, height: 0.96, depth: 0.94, bevel: 0.02 }, { parentId: "upper_deck", role: "secondary", semanticRole: "glass" }),
    comp("operator_cab_roof", "Operator_Cab_Roof", "beveled_panel", "cat_yellow", [-0.46, 1.24, 0.42], [0, 0, 0], { width: 0.84, height: 0.1, depth: 1.1, bevel: 0.025 }, { parentId: "upper_deck", role: "secondary", semanticRole: "cabin" }),
    comp("cab_seat", "Excavator_Operator_Seat", "beveled_panel", "dark_steel", [-0.46, 0.44, 0.34], [0, 0, 0], { width: 0.38, height: 0.44, depth: 0.38, bevel: 0.03 }, { parentId: "upper_deck", role: "accent", semanticRole: "seat" }),
    comp("cab_beacon", "Cab_Safety_Beacon", "cylinder", "beacon_lamp", [-0.46, 1.35, 0.1], [0, 0, 0], { radius: 0.045, height: 0.11 }, { parentId: "upper_deck", role: "accent", semanticRole: "light" }),

    // Articulated Curved Boom -> Stick Arm -> Toothed Bucket + 3 Hydraulic Rams
    comp("boom_arm", "Articulated_Main_Boom", "loft", "cat_yellow", [0.24, 1.08, 1.08], [0, 0, 0], {
      segments: 18,
      loftSections: [
        { z: -0.78, y: -0.76, width: 0.26, height: 0.34, bevelRatio: 0.25 },
        { z: -0.15, y: 0.34, width: 0.28, height: 0.42, bevelRatio: 0.25 },
        { z: 0.42, y: 0.66, width: 0.24, height: 0.34, bevelRatio: 0.25 },
        { z: 0.92, y: 0.62, width: 0.22, height: 0.26, bevelRatio: 0.28 },
      ],
    }, { parentId: "upper_deck", role: "primary", semanticRole: "boom" }),
    comp("boom_lift_ram_R", "Boom_Lift_Hydraulic_Cylinder_R", "hydraulic_cylinder", "chrome_ram", [0.42, 0.68, 0.72], [44, 0, 0], { radius: 0.052, height: 0.98 }, { parentId: "upper_deck", role: "accent", semanticRole: "hydraulic" }),
    comp("boom_lift_ram_L", "Boom_Lift_Hydraulic_Cylinder_L", "hydraulic_cylinder", "chrome_ram", [0.06, 0.68, 0.72], [44, 0, 0], { radius: 0.052, height: 0.98 }, { parentId: "upper_deck", role: "accent", semanticRole: "hydraulic" }),
    comp("stick_arm", "Excavator_Stick_Dipper_Arm", "loft", "cat_yellow", [0.24, 1.06, 2.18], [0, 0, 0], {
      segments: 16,
      loftSections: [
        { z: -0.25, y: 0.84, width: 0.2, height: 0.24, bevelRatio: 0.25 },
        { z: -0.12, y: 0.56, width: 0.22, height: 0.28, bevelRatio: 0.25 },
        { z: 0.04, y: 0.0, width: 0.2, height: 0.24, bevelRatio: 0.25 },
        { z: 0.18, y: -0.56, width: 0.16, height: 0.18, bevelRatio: 0.28 },
      ],
    }, { parentId: "upper_deck", role: "primary", semanticRole: "arm" }),
    comp("stick_ram", "Stick_Actuator_Hydraulic_Cylinder", "hydraulic_cylinder", "chrome_ram", [0.24, 1.78, 1.38], [68, 0, 0], { radius: 0.05, height: 1.05 }, { parentId: "upper_deck", role: "accent", semanticRole: "hydraulic" }),
    comp("bucket_ram", "Bucket_Curl_Hydraulic_Cylinder", "hydraulic_cylinder", "chrome_ram", [0.24, 1.18, 2.02], [-18, 0, 0], { radius: 0.042, height: 0.84 }, { parentId: "upper_deck", role: "accent", semanticRole: "hydraulic" }),
    comp("digging_bucket", "Heavy_Toothed_Excavator_Bucket", "loft", "dark_steel", [0.24, 0.36, 2.42], [22, 0, 0], {
      segments: 18,
      loftSections: [
        { z: -0.24, y: 0.2, width: 0.54, height: 0.22, bevelRatio: 0.25 },
        { z: 0.0, y: -0.1, width: 0.58, height: 0.32, bevelRatio: 0.3 },
        { z: 0.28, y: 0.04, width: 0.54, height: 0.24, bevelRatio: 0.28 },
      ],
    }, { parentId: "upper_deck", role: "primary", semanticRole: "bucket" }),
  ];

  // Bucket digging teeth
  for (let i = 0; i < 4; i++) {
    const tx = -0.18 + i * 0.12;
    components.push(
      comp(`bucket_tooth_${i}`, `Bucket_Digging_Tooth_${i + 1}`, "cone", "chrome_ram", [0.24 + tx, 0.26, 2.74], [62, 0, 0], { radius: 0.032, height: 0.14, segments: 8 }, { parentId: "upper_deck", role: "accent", semanticRole: "bucket" })
    );
  }

  return {
    title: "Tracked Hydraulic Excavator",
    category: "excavator",
    objectCategory: "construction_vehicle",
    summary: "Crawler excavator with twin grouser tracks, slewing turret, rear counterweight, glazed operator cab, articulated boom and stick arms, 3 hydraulic cylinders, and toothed digging bucket.",
    overallDimensions: { width: 2.28, height: 2.65, depth: 3.98 },
    materials,
    components,
    preferredPipeline: pipeline,
    routingRationale: "Excavator template built with tracked_tread crawlers, cab_frame glazing, lofted boom/stick/bucket, and hydraulic_cylinder actuators.",
  };
}

// =========================================================================
// 3. Agricultural Machinery (Combine Harvester, Plough, Seed Drill, Sprayer, Trailer)
// =========================================================================

export function buildAgriculturalMachineryTemplate(
  prompt: string,
  pipeline: AstraPipelineMethod
): ProceduralAssemblyBlueprint {
  const lower = prompt.toLowerCase();
  const isPlough = /\b(plough|plow|disc\s*harrow|cultivator|tiller)\b/.test(lower);
  const isTrailer = /\b(trailer|wagon|cart)\b/.test(lower);
  const isSeedDrill = /\b(seed\s*drill|seeder|planter)\b/.test(lower);
  const isSprayer = /\b(sprayer|boom\s*sprayer)\b/.test(lower);
  const paintHex = inferColor(prompt, "#247a3b");

  const materials: ProceduralMaterialSpec[] = [
    makeMat("agri_paint", "Agricultural Machinery Enamel", paintHex, 0.26, 0.45, "painted_metal", { clearcoat: 0.7 }),
    makeMat("steel_frame", "Structural Steel", "#1f252e", 0.56, 0.82, "rustic_iron"),
    makeMat("chrome_steel", "Polished Share & Hydraulic Steel", "#cfd8e3", 0.16, 0.94, "brushed_metal"),
    makeMat("tire_rubber", "Heavy Field Tire Rubber", "#14161a", 0.88, 0.03, "rubber_tread"),
    makeMat("rim_paint", "Painted Steel Rim", "#eab308", 0.3, 0.5, "painted_metal"),
    makeMat("cab_glass", "Harvester Cab Glass", "#1f3f5f", 0.06, 0.12, "glass_optic", { opacity: 0.36 }),
  ];

  if (isPlough) {
    const components: ProceduralComponentSpec[] = [
      comp("plough_headstock", "Three_Point_Hitch_Headstock", "beveled_panel", "steel_frame", [0, 0.62, 1.18], [0, 0, 0], { width: 0.78, height: 0.62, depth: 0.16, bevel: 0.02 }, { role: "primary", semanticRole: "hitch" }),
      comp("plough_beam", "Main_Diagonal_Toolbar_Beam", "beveled_panel", "agri_paint", [0, 0.54, 0], [0, -22, 0], { width: 0.16, height: 0.18, depth: 2.55, bevel: 0.02 }, { role: "primary", semanticRole: "chassis" }),
      comp("depth_wheel", "Gauge_Depth_Wheel", "treaded_tire", "tire_rubber", [-0.46, 0.24, -1.08], [0, 0, 90], { radius: 0.24, innerRadius: 0.12, width: 0.16, lugCount: 12 }, { role: "secondary", semanticRole: "wheel", groundContact: true }),
    ];
    for (let i = 0; i < 4; i++) {
      const zOff = 0.72 - i * 0.54;
      const xOff = 0.28 - i * 0.2;
      components.push(
        comp(`leg_${i}`, `Plough_Standard_Shank_${i + 1}`, "beveled_panel", "steel_frame", [xOff, 0.28, zOff], [0, 0, 0], { width: 0.06, height: 0.48, depth: 0.14, bevel: 0.01 }, { role: "secondary", semanticRole: "mechanism" }),
        comp(`share_${i}`, `Curved_Mouldboard_Share_${i + 1}`, "loft", "chrome_steel", [xOff + 0.12, 0.14, zOff - 0.14], [0, 28, 0], {
          segments: 14,
          loftSections: [
            { z: -0.22, y: 0.08, width: 0.05, height: 0.24, bevelRatio: 0.2 },
            { z: 0.0, y: 0.0, width: 0.08, height: 0.26, bevelRatio: 0.25 },
            { z: 0.22, y: -0.06, width: 0.04, height: 0.16, bevelRatio: 0.2 },
          ],
        }, { role: "secondary", semanticRole: "blade", groundContact: true })
      );
    }
    return {
      title: "Four-Furrow Agricultural Plough",
      category: "plough",
      objectCategory: "agricultural_machinery",
      summary: "Mounted 4-furrow reversible mouldboard plough with 3-point headstock, diagonal steel beam, depth gauge wheel, and 4 curved mouldboard shares.",
      overallDimensions: { width: 1.15, height: 0.94, depth: 2.65 },
      materials,
      components,
      preferredPipeline: pipeline,
      routingRationale: "Agricultural plough template with diagonal main beam and lofted mouldboard shares.",
    };
  }

  if (isTrailer) {
    const components: ProceduralComponentSpec[] = [
      comp("trailer_chassis", "Steel_Trailer_Frame", "beveled_panel", "steel_frame", [0, 0.58, 0], [0, 0, 0], { width: 1.35, height: 0.16, depth: 3.1, bevel: 0.02 }, { role: "primary", semanticRole: "chassis" }),
      comp("drawbar", "A_Frame_Tow_Drawbar", "beveled_panel", "steel_frame", [0, 0.56, 1.92], [0, 0, 0], { width: 0.42, height: 0.12, depth: 0.92, bevel: 0.015 }, { role: "secondary", semanticRole: "hitch" }),
      comp("cargo_bed", "Dump_Trailer_Cargo_Box", "beveled_panel", "agri_paint", [0, 1.14, -0.15], [0, 0, 0], { width: 1.88, height: 0.96, depth: 2.95, bevel: 0.03 }, { role: "primary", semanticRole: "body" }),
      comp("dump_ram", "Hydraulic_Tipping_Ram", "hydraulic_cylinder", "chrome_ram", [0, 0.72, 0.65], [-25, 0, 0], { radius: 0.055, height: 0.76 }, { role: "accent", semanticRole: "hydraulic" }),
    ];
    for (const [idx, zPos] of [-0.62, 0.34].entries()) {
      components.push(
        comp(`tr_wheel_R_${idx}`, `Trailer_Tire_R_${idx + 1}`, "treaded_tire", "tire_rubber", [0.88, 0.4, zPos], [0, 0, -90], { radius: 0.4, innerRadius: 0.22, width: 0.3, lugCount: 16 }, { role: "secondary", semanticRole: "wheel", groundContact: true }),
        comp(`tr_rim_R_${idx}`, `Trailer_Rim_R_${idx + 1}`, "wheel_rim", "rim_paint", [0, 0, 0], [0, 0, 0], { radius: 0.23, width: 0.25, spokeCount: 6 }, { parentId: `tr_wheel_R_${idx}`, role: "accent", semanticRole: "wheel" }),
        comp(`tr_wheel_L_${idx}`, `Trailer_Tire_L_${idx + 1}`, "treaded_tire", "tire_rubber", [-0.88, 0.4, zPos], [0, 0, 90], { radius: 0.4, innerRadius: 0.22, width: 0.3, lugCount: 16 }, { role: "secondary", semanticRole: "wheel", groundContact: true }),
        comp(`tr_rim_L_${idx}`, `Trailer_Rim_L_${idx + 1}`, "wheel_rim", "rim_paint", [0, 0, 0], [0, 0, 0], { radius: 0.23, width: 0.25, spokeCount: 6 }, { parentId: `tr_wheel_L_${idx}`, role: "accent", semanticRole: "wheel" })
      );
    }
    return {
      title: "Tandem-Axle Farm Tipping Trailer",
      category: "trailer",
      objectCategory: "agricultural_machinery",
      summary: "Heavy tandem-axle agricultural dump trailer with steel tow drawbar, hydraulic tipping cylinder, cargo box, and 4 treaded wheels.",
      overallDimensions: { width: 2.06, height: 1.65, depth: 3.9 },
      materials,
      components,
      preferredPipeline: pipeline,
      routingRationale: "Agricultural trailer template with tandem treaded tires and hydraulic tipping ram.",
    };
  }

  if (isSeedDrill || isSprayer) {
    const isSpr = isSprayer;
    const components: ProceduralComponentSpec[] = [
      comp("implement_frame", isSpr ? "Sprayer_Chassis" : "Seed_Drill_Frame", "beveled_panel", "steel_frame", [0, 0.65, 0], [0, 0, 0], { width: 1.65, height: 0.2, depth: 2.2, bevel: 0.02 }, { role: "primary", semanticRole: "chassis" }),
      comp("main_hopper", isSpr ? "Poly_Chemical_Tank" : "Grain_Seed_Hopper", "loft", "agri_paint", [0, 1.24, -0.15], [0, 0, 0], {
        segments: 20,
        loftSections: [
          { z: -0.78, y: 0.0, width: 1.25, height: 0.72, bevelRatio: 0.42 },
          { z: 0.0, y: 0.05, width: 1.48, height: 0.88, bevelRatio: 0.42 },
          { z: 0.78, y: 0.0, width: 1.25, height: 0.72, bevelRatio: 0.42 },
        ],
      }, { role: "primary", semanticRole: "hopper" }),
      comp("wheel_R", "Implement_Tire_R", "treaded_tire", "tire_rubber", [0.96, 0.46, 0], [0, 0, -90], { radius: 0.46, innerRadius: 0.25, width: 0.28, lugCount: 16 }, { role: "secondary", semanticRole: "wheel", groundContact: true }),
      comp("wheel_L", "Implement_Tire_L", "treaded_tire", "tire_rubber", [-0.96, 0.46, 0], [0, 0, 90], { radius: 0.46, innerRadius: 0.25, width: 0.28, lugCount: 16 }, { role: "secondary", semanticRole: "wheel", groundContact: true }),
      comp("wing_boom_R", isSpr ? "Spray_Boom_Wing_R" : "Seed_Coulter_Toolbar_R", "beveled_panel", "steel_frame", [1.35, 0.82, -0.82], [0, 0, 0], { width: 1.65, height: 0.14, depth: 0.16, bevel: 0.01 }, { role: "secondary", semanticRole: "boom", symmetry: "mirror_x" }),
    ];
    return {
      title: isSpr ? "Field Boom Sprayer" : "Precision Seed Drill",
      category: isSpr ? "sprayer" : "seed_drill",
      objectCategory: "agricultural_machinery",
      summary: isSpr ? "Trailed field sprayer with main tank, twin spray boom wings, and treaded tires." : "Mounted/trailed seed drill with hopper tank, coulter toolbar, and treaded depth wheels.",
      overallDimensions: { width: 4.3, height: 1.72, depth: 2.35 },
      materials,
      components,
      preferredPipeline: pipeline,
      routingRationale: "Agricultural implement template with lofted hopper tank and treaded wheels.",
    };
  }

  // Default: Combine Harvester
  const components: ProceduralComponentSpec[] = [
    comp("harvester_body", "Harvester_Separator_Hull", "loft", "agri_paint", [0, 1.38, -0.32], [0, 0, 0], {
      segments: 24,
      loftSections: [
        { z: -1.78, y: 0.12, width: 1.48, height: 1.24, bevelRatio: 0.34 },
        { z: -0.65, y: 0.18, width: 1.72, height: 1.46, bevelRatio: 0.34 },
        { z: 0.78, y: 0.05, width: 1.68, height: 1.28, bevelRatio: 0.34 },
        { z: 1.38, y: -0.18, width: 1.42, height: 0.92, bevelRatio: 0.38 },
      ],
    }, { role: "primary", semanticRole: "body" }),
    comp("harvester_cab_frame", "Panoramic_Harvester_Cab", "cab_frame", "steel_frame", [0, 1.98, 0.88], [0, 0, 0], { width: 1.26, height: 1.08, depth: 1.06, bevel: 0.05 }, { role: "secondary", semanticRole: "cabin" }),
    comp("harvester_cab_glass", "Harvester_Cab_Glass", "beveled_panel", "cab_glass", [0, 1.98, 0.88], [0, 0, 0], { width: 1.18, height: 0.96, depth: 0.96, bevel: 0.02 }, { role: "secondary", semanticRole: "glass" }),
    comp("harvester_cab_roof", "Harvester_Cab_Roof", "beveled_panel", "agri_paint", [0, 2.56, 0.88], [0, 0, 0], { width: 1.34, height: 0.12, depth: 1.14, bevel: 0.03 }, { role: "secondary", semanticRole: "cabin" }),
    comp("grain_header_deck", "Wide_Grain_Cutting_Header", "beveled_panel", "agri_paint", [0, 0.42, 1.95], [0, 0, 0], { width: 3.45, height: 0.42, depth: 0.68, bevel: 0.025 }, { role: "primary", semanticRole: "header" }),
    comp("header_reel", "Rotating_Pickup_Reel", "hollow_cylinder", "chrome_steel", [0, 0.68, 2.15], [0, 0, 90], { radius: 0.32, innerRadius: 0.28, height: 3.28, segments: 18 }, { role: "secondary", semanticRole: "reel" }),
    comp("feeder_house", "Feeder_House_Conveyor", "beveled_panel", "steel_frame", [0, 0.88, 1.32], [28, 0, 0], { width: 0.92, height: 0.44, depth: 1.15, bevel: 0.02 }, { role: "secondary", semanticRole: "mechanism" }),
    comp("unloading_auger", "Grain_Unloading_Auger_Tube", "tube", "agri_paint", [-1.18, 2.18, -0.45], [0, 0, 0], {
      tubeRadius: 0.14,
      segments: 20,
      curvePoints: [[0.55, -0.15, 0.15], [0.0, 0.08, -0.15], [-1.15, 0.24, -0.82]],
    }, { role: "secondary", semanticRole: "auger" }),
    // Combine harvesters have LARGE front drive wheels and SMALLER rear steering wheels
    comp("front_drive_tire_R", "Front_Drive_Tire_R", "treaded_tire", "tire_rubber", [1.02, 0.74, 0.65], [0, 0, -90], { radius: 0.74, innerRadius: 0.4, width: 0.42, lugCount: 18 }, { role: "primary", semanticRole: "wheel", groundContact: true }),
    comp("front_drive_rim_R", "Front_Drive_Rim_R", "wheel_rim", "rim_paint", [0, 0, 0], [0, 0, 0], { radius: 0.41, width: 0.36, spokeCount: 6 }, { parentId: "front_drive_tire_R", role: "accent", semanticRole: "wheel" }),
    comp("front_drive_tire_L", "Front_Drive_Tire_L", "treaded_tire", "tire_rubber", [-1.02, 0.74, 0.65], [0, 0, 90], { radius: 0.74, innerRadius: 0.4, width: 0.42, lugCount: 18 }, { role: "primary", semanticRole: "wheel", groundContact: true }),
    comp("front_drive_rim_L", "Front_Drive_Rim_L", "wheel_rim", "rim_paint", [0, 0, 0], [0, 0, 0], { radius: 0.41, width: 0.36, spokeCount: 6 }, { parentId: "front_drive_tire_L", role: "accent", semanticRole: "wheel" }),
    comp("rear_steer_tire_R", "Rear_Steer_Tire_R", "treaded_tire", "tire_rubber", [0.88, 0.44, -1.42], [0, 0, -90], { radius: 0.44, innerRadius: 0.24, width: 0.26, lugCount: 14 }, { role: "secondary", semanticRole: "wheel", groundContact: true }),
    comp("rear_steer_tire_L", "Rear_Steer_Tire_L", "treaded_tire", "tire_rubber", [-0.88, 0.44, -1.42], [0, 0, 90], { radius: 0.44, innerRadius: 0.24, width: 0.26, lugCount: 14 }, { role: "secondary", semanticRole: "wheel", groundContact: true }),
  ];

  return {
    title: "Modern Combine Harvester",
    category: "combine_harvester",
    objectCategory: "agricultural_machinery",
    summary: "Combine harvester with lofted separator hull, panoramic glazed cab, wide front grain header & pickup reel, unloading auger, large front drive wheels, and rear steering wheels.",
    overallDimensions: { width: 3.45, height: 2.68, depth: 4.55 },
    materials,
    components,
    preferredPipeline: pipeline,
    routingRationale: "Combine harvester template with header, reel, auger, glazed cab, and asymmetric front/rear wheels.",
  };
}

// =========================================================================
// 4. Heavy Trucks & Buses + Tracked Tank + Helicopter + Scientific + Watercraft
// =========================================================================

export function buildHeavyTruckBusTemplate(
  prompt: string,
  pipeline: AstraPipelineMethod
): ProceduralAssemblyBlueprint {
  const lower = prompt.toLowerCase();
  const isBus = /\b(bus|coach|transit|shuttle\s*bus|school\s*bus)\b/.test(lower);
  const paintHex = inferColor(prompt, isBus ? "#f59e0b" : "#2358b8");

  const materials: ProceduralMaterialSpec[] = [
    makeMat("body_paint", "Commercial Enamel Paint", paintHex, 0.2, 0.52, "car_paint_clearcoat", { clearcoat: 0.85 }),
    makeMat("chassis_steel", "Frame Rail Steel", "#1e242c", 0.55, 0.84, "rustic_iron"),
    makeMat("alloy_rim", "Polished Alloy Wheel", "#cbd5e1", 0.18, 0.94, "brushed_metal"),
    makeMat("tire_rubber", "Commercial Radial Tire", "#14161a", 0.88, 0.04, "rubber_tread"),
    makeMat("glass_pane", "Tinted Window Glass", "#1e3a5f", 0.06, 0.15, "glass_optic", { opacity: 0.38 }),
    makeMat("headlight_led", "Headlight Lamp", "#fefce8", 0.1, 0.1, "glass_optic", { emissiveHex: "#e0f2fe", emissiveIntensity: 1.4 }),
  ];

  if (isBus) {
    const wheelR = 0.42;
    const components: ProceduralComponentSpec[] = [
      comp("bus_body", "Passenger_Coach_Body", "loft", "body_paint", [0, 1.38, 0], [0, 0, 0], {
        segments: 24,
        loftSections: [
          { z: -2.4, y: 0.0, width: 1.64, height: 1.78, bevelRatio: 0.24 },
          { z: 0.0, y: 0.0, width: 1.66, height: 1.8, bevelRatio: 0.24 },
          { z: 2.15, y: 0.0, width: 1.64, height: 1.76, bevelRatio: 0.26 },
          { z: 2.48, y: -0.08, width: 1.54, height: 1.56, bevelRatio: 0.34 },
        ],
      }, { role: "primary", semanticRole: "body" }),
      comp("bus_windshield", "Panoramic_Front_Windshield", "beveled_panel", "glass_pane", [0, 1.62, 2.42], [-10, 0, 0], { width: 1.44, height: 0.88, depth: 0.06, bevel: 0.015 }, { role: "secondary", semanticRole: "glass" }),
      comp("bus_side_windows_R", "Side_Passenger_Windows_R", "beveled_panel", "glass_pane", [0.83, 1.68, -0.05], [0, 0, 0], { width: 0.04, height: 0.72, depth: 4.15, bevel: 0.01 }, { role: "secondary", semanticRole: "glass", symmetry: "mirror_x" }),
      comp("headlight_R", "Front_Headlight_R", "beveled_panel", "headlight_led", [0.56, 0.72, 2.48], [0, 0, 0], { width: 0.22, height: 0.1, depth: 0.06, bevel: 0.01 }, { role: "accent", semanticRole: "light", symmetry: "mirror_x" }),
    ];
    for (const [key, z] of [["f", 1.55], ["r", -1.55]] as const) {
      components.push(
        comp(`bus_tire_${key}_R`, `Coach_Tire_${key}_R`, "treaded_tire", "tire_rubber", [0.82, wheelR, z], [0, 0, -90], { radius: wheelR, innerRadius: 0.23, width: 0.28, lugCount: 16 }, { role: "secondary", semanticRole: "wheel", groundContact: true }),
        comp(`bus_rim_${key}_R`, `Coach_Rim_${key}_R`, "wheel_rim", "alloy_rim", [0, 0, 0], [0, 0, 0], { radius: 0.24, width: 0.24, spokeCount: 6 }, { parentId: `bus_tire_${key}_R`, role: "accent", semanticRole: "wheel" }),
        comp(`bus_tire_${key}_L`, `Coach_Tire_${key}_L`, "treaded_tire", "tire_rubber", [-0.82, wheelR, z], [0, 0, 90], { radius: wheelR, innerRadius: 0.23, width: 0.28, lugCount: 16 }, { role: "secondary", semanticRole: "wheel", groundContact: true }),
        comp(`bus_rim_${key}_L`, `Coach_Rim_${key}_L`, "wheel_rim", "alloy_rim", [0, 0, 0], [0, 0, 0], { radius: 0.24, width: 0.24, spokeCount: 6 }, { parentId: `bus_tire_${key}_L`, role: "accent", semanticRole: "wheel" })
      );
    }
    return {
      title: "City Transit & Coach Bus",
      category: "bus",
      objectCategory: "heavy_truck_bus",
      summary: "Streamlined passenger transit bus with lofted body, panoramic windshield, side windows, headlights, and 4 commercial wheels.",
      overallDimensions: { width: 1.92, height: 2.3, depth: 5.05 },
      materials,
      components,
      preferredPipeline: pipeline,
      routingRationale: "Heavy passenger bus template with lofted shell, glazing, and commercial tires.",
    };
  }

  // Heavy Truck / Pickup / Dump / Semi
  const wheelR = 0.44;
  const components: ProceduralComponentSpec[] = [
    comp("truck_chassis", "Heavy_Ladder_Chassis_Rails", "beveled_panel", "chassis_steel", [0, 0.56, 0], [0, 0, 0], { width: 1.15, height: 0.22, depth: 4.15, bevel: 0.02 }, { role: "primary", semanticRole: "chassis" }),
    comp("truck_cab", "Heavy_Truck_Cab", "loft", "body_paint", [0, 1.38, 1.02], [0, 0, 0], {
      segments: 20,
      loftSections: [
        { z: -0.58, y: 0.0, width: 1.62, height: 1.32, bevelRatio: 0.28 },
        { z: 0.15, y: 0.0, width: 1.64, height: 1.32, bevelRatio: 0.28 },
        { z: 0.56, y: -0.22, width: 1.52, height: 0.86, bevelRatio: 0.34 },
        { z: 0.98, y: -0.32, width: 1.42, height: 0.62, bevelRatio: 0.38 },
      ],
    }, { role: "primary", semanticRole: "cabin" }),
    comp("truck_windshield", "Truck_Cab_Windshield", "beveled_panel", "glass_pane", [0, 1.62, 1.44], [-24, 0, 0], { width: 1.42, height: 0.58, depth: 0.05, bevel: 0.01 }, { role: "secondary", semanticRole: "glass" }),
    comp("cargo_bed", "Heavy_Cargo_Dump_Bed", "beveled_panel", "chassis_steel", [0, 1.18, -0.95], [0, 0, 0], { width: 1.72, height: 0.88, depth: 2.25, bevel: 0.03 }, { role: "primary", semanticRole: "body" }),
    comp("front_grille", "Chrome_Radiator_Grille", "beveled_panel", "alloy_rim", [0, 1.04, 2.02], [0, 0, 0], { width: 0.96, height: 0.5, depth: 0.08, bevel: 0.015 }, { role: "accent", semanticRole: "grille" }),
    comp("headlight_R", "Front_Headlight_R", "beveled_panel", "headlight_led", [0.58, 1.0, 2.01], [0, 0, 0], { width: 0.2, height: 0.12, depth: 0.06, bevel: 0.01 }, { role: "accent", semanticRole: "light", symmetry: "mirror_x" }),
    comp("exhaust_R", "Vertical_Chrome_Exhaust_R", "cylinder", "alloy_rim", [0.84, 1.64, 0.38], [0, 0, 0], { radius: 0.05, height: 1.32 }, { role: "accent", semanticRole: "exhaust", symmetry: "mirror_x" }),
  ];
  for (const [key, z] of [["f", 1.48], ["r1", -0.68], ["r2", -1.62]] as const) {
    components.push(
      comp(`tr_tire_${key}_R`, `Truck_Tire_${key}_R`, "treaded_tire", "tire_rubber", [0.86, wheelR, z], [0, 0, -90], { radius: wheelR, innerRadius: 0.24, width: 0.28, lugCount: 16 }, { role: "secondary", semanticRole: "wheel", groundContact: true }),
      comp(`tr_rim_${key}_R`, `Truck_Rim_${key}_R`, "wheel_rim", "alloy_rim", [0, 0, 0], [0, 0, 0], { radius: 0.25, width: 0.24, spokeCount: 6 }, { parentId: `tr_tire_${key}_R`, role: "accent", semanticRole: "wheel" }),
      comp(`tr_tire_${key}_L`, `Truck_Tire_${key}_L`, "treaded_tire", "tire_rubber", [-0.86, wheelR, z], [0, 0, 90], { radius: wheelR, innerRadius: 0.24, width: 0.28, lugCount: 16 }, { role: "secondary", semanticRole: "wheel", groundContact: true }),
      comp(`tr_rim_${key}_L`, `Truck_Rim_${key}_L`, "wheel_rim", "alloy_rim", [0, 0, 0], [0, 0, 0], { radius: 0.25, width: 0.24, spokeCount: 6 }, { parentId: `tr_tire_${key}_L`, role: "accent", semanticRole: "wheel" })
    );
  }
  return {
    title: "Heavy-Duty Tandem Truck",
    category: "truck",
    objectCategory: "heavy_truck_bus",
    summary: "6-wheel heavy commercial truck with ladder chassis, lofted cab, chrome grille, dual exhaust stacks, cargo bed, and 6 treaded wheels.",
    overallDimensions: { width: 2.02, height: 2.32, depth: 4.25 },
    materials,
    components,
    preferredPipeline: pipeline,
    routingRationale: "Heavy truck template with 3 axles, lofted cab, exhausts, and cargo bed.",
  };
}

export function buildTrackedVehicleTemplate(
  prompt: string,
  pipeline: AstraPipelineMethod
): ProceduralAssemblyBlueprint {
  const paintHex = inferColor(prompt, "#4d5d42");
  const materials: ProceduralMaterialSpec[] = [
    makeMat("armor_paint", "Matte Armor Olive Paint", paintHex, 0.56, 0.42, "painted_metal"),
    makeMat("track_steel", "Forged Track Steel", "#1f242c", 0.62, 0.85, "rustic_iron"),
    makeMat("gun_steel", "Machined Barrel Alloy", "#333b44", 0.34, 0.9, "brushed_metal"),
  ];
  const components: ProceduralComponentSpec[] = [
    comp("tank_hull", "Armored_Tank_Hull", "loft", "armor_paint", [0, 0.72, 0], [0, 0, 0], {
      segments: 20,
      loftSections: [
        { z: -1.78, y: 0.08, width: 1.56, height: 0.54, bevelRatio: 0.22 },
        { z: 0.0, y: 0.06, width: 1.66, height: 0.6, bevelRatio: 0.22 },
        { z: 1.48, y: -0.02, width: 1.62, height: 0.48, bevelRatio: 0.25 },
        { z: 1.88, y: -0.14, width: 1.48, height: 0.24, bevelRatio: 0.28 },
      ],
    }, { role: "primary", semanticRole: "hull" }),
    comp("track_R", "Armored_Track_Belt_R", "tracked_tread", "track_steel", [0.98, 0.38, 0], [0, 0, 0], { trackLength: 3.45, trackHeight: 0.76, width: 0.46, lugCount: 26 }, { role: "primary", semanticRole: "track", symmetry: "mirror_x", groundContact: true }),
    comp("turret_body", "Rotating_Armored_Turret", "loft", "armor_paint", [0, 1.24, 0.08], [0, 0, 0], {
      segments: 22,
      loftSections: [
        { z: -0.82, y: 0.0, width: 1.18, height: 0.48, bevelRatio: 0.28 },
        { z: -0.15, y: 0.02, width: 1.38, height: 0.54, bevelRatio: 0.28 },
        { z: 0.56, y: -0.02, width: 1.06, height: 0.46, bevelRatio: 0.3 },
        { z: 0.84, y: -0.06, width: 0.62, height: 0.34, bevelRatio: 0.34 },
      ],
    }, { role: "primary", semanticRole: "turret" }),
    comp("main_cannon", "Smoothbore_Main_Cannon", "hollow_cylinder", "gun_steel", [0, 0.0, 1.86], [90, 0, 0], { radius: 0.075, innerRadius: 0.052, height: 2.35, segments: 20 }, { parentId: "turret_body", role: "primary", semanticRole: "cannon" }),
    comp("bore_evacuator", "Cannon_Fume_Extractor", "cylinder", "armor_paint", [0, 0.0, 1.42], [90, 0, 0], { radius: 0.11, height: 0.44, segments: 18 }, { parentId: "turret_body", role: "secondary", semanticRole: "cannon" }),
    comp("commander_cupola", "Commander_Cupola_Hatch", "cylinder", "armor_paint", [0.32, 0.32, -0.18], [0, 0, 0], { radius: 0.24, height: 0.16, segments: 18 }, { parentId: "turret_body", role: "accent", semanticRole: "hatch" }),
  ];
  return {
    title: "Main Battle Tank",
    category: "tank",
    objectCategory: "tracked_vehicle",
    summary: "Tracked armored tank with sloped hull, twin crawler tread belts, rotating angular turret, hollow smoothbore main cannon, fume extractor, and cupola hatch.",
    overallDimensions: { width: 2.42, height: 1.62, depth: 4.98 },
    materials,
    components,
    preferredPipeline: pipeline,
    routingRationale: "Tracked armored vehicle template built with tracked_tread crawlers and lofted armor turret.",
  };
}

export function buildHelicopterTemplate(
  prompt: string,
  pipeline: AstraPipelineMethod
): ProceduralAssemblyBlueprint {
  const paintHex = inferColor(prompt, "#2563eb");
  const materials: ProceduralMaterialSpec[] = [
    makeMat("heli_paint", "Aerospace Fuselage Paint", paintHex, 0.18, 0.58, "car_paint_clearcoat", { clearcoat: 0.9 }),
    makeMat("carbon_rotor", "Composite Rotor Blade", "#1a1e24", 0.32, 0.25, "carbon_weave"),
    makeMat("metal_strut", "Titanium Skids & Mast", "#94a3b8", 0.24, 0.9, "brushed_metal"),
    makeMat("cockpit_glass", "Bubble Cockpit Canopy", "#1e3a5f", 0.06, 0.12, "glass_optic", { opacity: 0.38 }),
  ];
  const components: ProceduralComponentSpec[] = [
    comp("heli_fuselage", "Streamlined_Helicopter_Fuselage", "loft", "heli_paint", [0, 0.78, 0.22], [0, 0, 0], {
      segments: 26,
      loftSections: [
        { z: -0.95, y: 0.14, width: 0.38, height: 0.42, bevelRatio: 0.46 },
        { z: -0.25, y: 0.08, width: 0.96, height: 0.88, bevelRatio: 0.45 },
        { z: 0.48, y: 0.02, width: 1.04, height: 0.92, bevelRatio: 0.46 },
        { z: 1.15, y: -0.1, width: 0.64, height: 0.52, bevelRatio: 0.48 },
      ],
    }, { role: "primary", semanticRole: "fuselage" }),
    comp("cockpit_canopy", "Bubble_Glass_Cockpit", "sphere", "cockpit_glass", [0, 0.12, 0.72], [12, 0, 0], { radius: 0.44, segments: 24 }, { parentId: "heli_fuselage", role: "secondary", semanticRole: "cockpit", scale: [1.02, 0.82, 1.15] }),
    comp("tail_boom", "Tapered_Tail_Boom", "cylinder", "heli_paint", [0, 0.18, -1.52], [90, 0, 0], { radiusTop: 0.16, radiusBottom: 0.075, height: 1.68, segments: 18 }, { parentId: "heli_fuselage", role: "secondary", semanticRole: "tail" }),
    comp("tail_fin", "Vertical_Tail_Fin", "beveled_panel", "heli_paint", [0, 0.44, -2.28], [-16, 0, 0], { width: 0.06, height: 0.56, depth: 0.34, bevel: 0.015 }, { parentId: "heli_fuselage", role: "secondary", semanticRole: "tail" }),
    comp("rotor_mast", "Main_Rotor_Drive_Mast", "cylinder", "metal_strut", [0, 0.56, 0.05], [0, 0, 0], { radius: 0.065, height: 0.36, segments: 16 }, { parentId: "heli_fuselage", role: "secondary", semanticRole: "mast" }),
    comp("main_rotor", "Four_Blade_Main_Rotor", "airfoil_blade", "carbon_rotor", [0, 0.2, 0], [0, 0, 0], { radius: 1.85, width: 0.14, height: 0.024, bladeCount: 4, pitchSign: 1, segments: 24 }, { parentId: "rotor_mast", role: "primary", semanticRole: "rotor" }),
    comp("tail_rotor", "Anti_Torque_Tail_Rotor", "airfoil_blade", "carbon_rotor", [0.14, 0.48, -2.32], [0, 0, 90], { radius: 0.36, width: 0.055, height: 0.014, bladeCount: 2, pitchSign: 1, segments: 16 }, { parentId: "heli_fuselage", role: "secondary", semanticRole: "rotor" }),
    comp("skid_tube_R", "Landing_Skid_Runner_R", "tube", "metal_strut", [0.54, 0.04, 0.22], [0, 0, 0], { tubeRadius: 0.032, curvePoints: [[0, 0.05, -0.95], [0, 0, -0.82], [0, 0, 0.92], [0, 0.08, 1.15]] }, { role: "secondary", semanticRole: "landing", symmetry: "mirror_x", groundContact: true }),
    comp("skid_strut_F_R", "Skid_Strut_Front_R", "cylinder", "metal_strut", [0.46, 0.28, 0.64], [0, 0, 22], { radius: 0.024, height: 0.56 }, { role: "accent", semanticRole: "landing", symmetry: "mirror_x" }),
    comp("skid_strut_B_R", "Skid_Strut_Rear_R", "cylinder", "metal_strut", [0.46, 0.28, -0.22], [0, 0, 22], { radius: 0.024, height: 0.56 }, { role: "accent", semanticRole: "landing", symmetry: "mirror_x" }),
  ];
  return {
    title: "Twin-Turbine Rotorcraft Helicopter",
    category: "helicopter",
    objectCategory: "helicopter_rotorcraft",
    summary: "Helicopter with lofted fuselage, bubble glass cockpit, tapered tail boom, 4-blade airfoil main rotor, anti-torque tail rotor, and twin landing skids at y=0.",
    overallDimensions: { width: 3.7, height: 1.62, depth: 3.95 },
    materials,
    components,
    preferredPipeline: pipeline,
    routingRationale: "Helicopter rotorcraft template with 4-blade airfoil_blade rotor and ground skids.",
  };
}

export function buildScientificInstrumentTemplate(
  prompt: string,
  pipeline: AstraPipelineMethod
): ProceduralAssemblyBlueprint {
  const lower = prompt.toLowerCase();
  const isSatellite = /\b(satellite|probe|weather\s*satellite|orbital\s*relay)\b/.test(lower);
  const materials: ProceduralMaterialSpec[] = [
    makeMat("lab_enamel", "Lab Instrument White Enamel", "#e2e8f0", 0.3, 0.18, "matte_ceramic"),
    makeMat("anodized_black", "Anodized Optical Alloy", "#1e242d", 0.34, 0.8, "anodized"),
    makeMat("brass_optic", "Machined Brass & Gold", "#d4af37", 0.22, 0.92, "brushed_metal"),
    makeMat("solar_blue", "Photovoltaic Solar Array", "#1d4ed8", 0.16, 0.45, "carbon_weave"),
    makeMat("lens_glass", "Optical Objective Glass", "#7dd3fc", 0.05, 0.1, "glass_optic", { opacity: 0.48 }),
  ];

  if (isSatellite) {
    const components: ProceduralComponentSpec[] = [
      comp("sat_bus", "Octagonal_Satellite_Bus", "cylinder", "brass_optic", [0, 0.85, 0], [0, 0, 0], { radius: 0.42, height: 0.92, segments: 8 }, { role: "primary", semanticRole: "bus" }),
      comp("high_gain_dish", "Parabolic_High_Gain_Dish", "lathe", "lab_enamel", [0, 0.62, 0], [0, 0, 0], {
        segments: 28,
        profilePoints: [[0.002, -0.05], [0.22, -0.03], [0.42, 0.06], [0.54, 0.18], [0.52, 0.2], [0.39, 0.08], [0.2, 0.0], [0.002, -0.02]],
      }, { parentId: "sat_bus", role: "secondary", semanticRole: "dish" }),
      comp("dish_feed", "Antenna_Feed_Horn", "cylinder", "anodized_black", [0, 0.86, 0], [0, 0, 0], { radius: 0.035, height: 0.42 }, { parentId: "sat_bus", role: "accent", semanticRole: "sensor" }),
      comp("solar_wing_R", "Solar_Array_Wing_R", "beveled_panel", "solar_blue", [1.32, 0, 0], [18, 0, 0], { width: 1.68, height: 0.035, depth: 0.62, bevel: 0.01 }, { parentId: "sat_bus", role: "primary", semanticRole: "solar", symmetry: "mirror_x" }),
      comp("solar_boom_R", "Solar_Deployment_Boom_R", "cylinder", "anodized_black", [0.46, 0, 0], [0, 0, 90], { radius: 0.03, height: 0.28 }, { parentId: "sat_bus", role: "accent", semanticRole: "support", symmetry: "mirror_x" }),
    ];
    return {
      title: "Orbital Communications Satellite",
      category: "satellite",
      objectCategory: "scientific_instrument",
      summary: "Scientific orbital satellite with gold-foil bus, parabolic dish antenna, feed horn, and symmetrical solar array wings.",
      overallDimensions: { width: 4.35, height: 1.5, depth: 0.95 },
      materials,
      components,
      preferredPipeline: pipeline,
      routingRationale: "Scientific satellite template with parabolic lathe dish and solar array wings.",
    };
  }

  // Default: Laboratory Compound Microscope
  const components: ProceduralComponentSpec[] = [
    comp("micro_base", "Weighted_Cast_Base", "beveled_panel", "lab_enamel", [0, 0.05, 0], [0, 0, 0], { width: 0.34, height: 0.08, depth: 0.46, bevel: 0.02 }, { role: "primary", semanticRole: "base", groundContact: true }),
    comp("illuminator_lamp", "LED_Substage_Illuminator", "cylinder", "lens_glass", [0, 0.06, 0.08], [0, 0, 0], { radius: 0.05, height: 0.04, segments: 18 }, { parentId: "micro_base", role: "accent", semanticRole: "lens" }),
    comp("curved_arm", "Curved_C_Frame_Arm", "tube", "lab_enamel", [0, 0.26, -0.14], [0, 0, 0], { tubeRadius: 0.036, curvePoints: [[0, -0.22, 0], [0, 0.02, -0.05], [0, 0.24, 0.04], [0, 0.28, 0.2]] }, { parentId: "micro_base", role: "primary", semanticRole: "arm" }),
    comp("specimen_stage", "Mechanical_Specimen_Stage", "beveled_panel", "anodized_black", [0, 0.24, 0.06], [0, 0, 0], { width: 0.24, height: 0.03, depth: 0.24, bevel: 0.008 }, { parentId: "micro_base", role: "secondary", semanticRole: "stage" }),
    comp("revolving_nosepiece", "Revolving_Objective_Turret", "cylinder", "anodized_black", [0, 0.42, 0.08], [0, 0, 0], { radius: 0.07, height: 0.04, segments: 20 }, { parentId: "micro_base", role: "secondary", semanticRole: "turret" }),
    comp("objective_1", "Objective_Lens_40x", "cylinder", "brass_optic", [0, -0.055, 0.028], [0, 0, 0], { radiusTop: 0.018, radiusBottom: 0.013, height: 0.08 }, { parentId: "revolving_nosepiece", role: "accent", semanticRole: "lens" }),
    comp("objective_2", "Objective_Lens_10x", "cylinder", "anodized_black", [-0.03, -0.048, -0.02], [-15, 0, -15], { radiusTop: 0.018, radiusBottom: 0.013, height: 0.065 }, { parentId: "revolving_nosepiece", role: "accent", semanticRole: "lens" }),
    comp("objective_3", "Objective_Lens_100x", "cylinder", "brass_optic", [0.03, -0.06, -0.02], [-15, 0, 15], { radiusTop: 0.018, radiusBottom: 0.013, height: 0.088 }, { parentId: "revolving_nosepiece", role: "accent", semanticRole: "lens" }),
    comp("eyepiece_head", "Binocular_Observation_Head", "beveled_panel", "lab_enamel", [0, 0.54, 0.04], [0, 0, 0], { width: 0.14, height: 0.12, depth: 0.16, bevel: 0.02 }, { parentId: "micro_base", role: "secondary", semanticRole: "head" }),
    comp("ocular_tube_R", "Eyepiece_Ocular_Tube_R", "hollow_cylinder", "anodized_black", [0.036, 0.08, 0.08], [40, 0, 0], { radius: 0.022, innerRadius: 0.016, height: 0.14, segments: 16 }, { parentId: "eyepiece_head", role: "secondary", semanticRole: "eyepiece", symmetry: "mirror_x" }),
    comp("focus_knob_R", "Coaxial_Focus_Knob_R", "cylinder", "anodized_black", [0.065, 0.16, -0.14], [0, 0, 90], { radius: 0.038, height: 0.036, segments: 18 }, { parentId: "micro_base", role: "accent", semanticRole: "knob", symmetry: "mirror_x" }),
  ];

  return {
    title: "Precision Laboratory Compound Microscope",
    category: "microscope",
    objectCategory: "scientific_instrument",
    summary: "Binocular laboratory microscope with weighted base, curved C-frame, mechanical stage, revolving 3-objective turret, coaxial focus knobs, and dual eyepieces.",
    overallDimensions: { width: 0.34, height: 0.7, depth: 0.46 },
    materials,
    components,
    preferredPipeline: pipeline,
    routingRationale: "Scientific microscope template with coaxial focus knobs, stage, and multiple objective lenses.",
  };
}

export function buildWatercraftTemplate(
  prompt: string,
  pipeline: AstraPipelineMethod
): ProceduralAssemblyBlueprint {
  const hullHex = inferColor(prompt, "#e8edf2");
  const materials: ProceduralMaterialSpec[] = [
    makeMat("hull_paint", "Marine Gelcoat Hull", hullHex, 0.14, 0.25, "car_paint_clearcoat", { clearcoat: 1.0 }),
    makeMat("teak_deck", "Teak Timber Deck", "#8a5a36", 0.55, 0.04, "wood_grain"),
    makeMat("marine_glass", "Tinted Marine Windshield", "#1e3a5f", 0.06, 0.15, "glass_optic", { opacity: 0.38 }),
    makeMat("chrome_trim", "Stainless Marine Alloy", "#cbd5e1", 0.2, 0.92, "brushed_metal"),
  ];
  const components: ProceduralComponentSpec[] = [
    comp("boat_hull", "Sculpted_V_Boat_Hull", "loft", "hull_paint", [0, 0.42, 0], [0, 0, 0], {
      segments: 24,
      loftSections: [
        { z: -2.15, y: 0.02, width: 1.48, height: 0.58, bevelRatio: 0.28 },
        { z: -0.65, y: -0.02, width: 1.72, height: 0.68, bevelRatio: 0.34 },
        { z: 0.95, y: 0.02, width: 1.42, height: 0.62, bevelRatio: 0.38 },
        { z: 2.25, y: 0.12, width: 0.22, height: 0.32, bevelRatio: 0.48 },
      ],
    }, { role: "primary", semanticRole: "hull", groundContact: true }),
    comp("teak_floor", "Teak_Deck_Inlay", "loft", "teak_deck", [0, 0.36, 0.08], [0, 0, 0], {
      segments: 18,
      loftSections: [
        { z: -1.85, y: 0, width: 1.28, height: 0.06, bevelRatio: 0.3 },
        { z: 0.45, y: 0, width: 1.38, height: 0.06, bevelRatio: 0.3 },
        { z: 1.75, y: 0.04, width: 0.42, height: 0.06, bevelRatio: 0.4 },
      ],
    }, { parentId: "boat_hull", role: "secondary", semanticRole: "deck" }),
    comp("cabin_windshield", "Wraparound_Windshield", "beveled_panel", "marine_glass", [0, 0.62, 0.68], [-42, 0, 0], { width: 1.24, height: 0.48, depth: 0.04, bevel: 0.01 }, { parentId: "boat_hull", role: "secondary", semanticRole: "glass" }),
    comp("radar_arch", "Stainless_Radar_Arch", "tube", "chrome_trim", [0, 0.92, -0.58], [0, 0, 0], { tubeRadius: 0.04, curvePoints: [[-0.72, -0.52, 0], [-0.56, 0.28, -0.14], [0, 0.36, -0.18], [0.56, 0.28, -0.14], [0.72, -0.52, 0]] }, { parentId: "boat_hull", role: "secondary", semanticRole: "arch" }),
    comp("outboard_engine", "Twin_Outboard_Propulsion", "beveled_panel", "chrome_trim", [0, 0.18, -2.28], [0, 0, 0], { width: 0.42, height: 0.68, depth: 0.38, bevel: 0.03 }, { parentId: "boat_hull", role: "secondary", semanticRole: "engine" }),
    comp("propeller", "Marine_Propeller", "airfoil_blade", "chrome_trim", [0, -0.34, -0.14], [90, 0, 0], { radius: 0.18, width: 0.05, height: 0.014, bladeCount: 3, pitchSign: 1 }, { parentId: "outboard_engine", role: "accent", semanticRole: "propeller" }),
  ];
  return {
    title: "Sport Cabin Cruiser Boat",
    category: "boat",
    objectCategory: "watercraft",
    summary: "Lofted V-hull watercraft with teak deck inlay, wraparound windshield, stainless radar arch, outboard propulsion unit, and 3-blade marine propeller.",
    overallDimensions: { width: 1.72, height: 1.38, depth: 4.55 },
    materials,
    components,
    preferredPipeline: pipeline,
    routingRationale: "Watercraft template with lofted V-hull, deck, windshield, and outboard propeller.",
  };
}

export function buildEnhancedMechanicalTemplate(
  prompt: string,
  pipeline: AstraPipelineMethod
): ProceduralAssemblyBlueprint {
  const lower = prompt.toLowerCase();
  const isEngine = /\b(engine|v8|v6|motor|piston|cylinder\s*block|crankshaft)\b/.test(lower);
  const isTurbine = /\b(turbine|jet\s*engine|turbofan|impeller|pump)\b/.test(lower);
  const metalHex = inferColor(prompt, "#8e99a6");

  const materials: ProceduralMaterialSpec[] = [
    makeMat("cast_alloy", "Machined Aluminum Block", metalHex, 0.34, 0.86, "brushed_metal"),
    makeMat("steel_chrome", "Forged Crank & Piston Steel", "#cfd8e3", 0.16, 0.94, "brushed_metal"),
    makeMat("brass_fitting", "Brass Valve & Gear", "#c49434", 0.24, 0.92, "brushed_metal"),
    makeMat("anodized_dark", "Anodized Cover & Fasteners", "#242a32", 0.42, 0.65, "knurled"),
  ];

  if (isEngine) {
    const components: ProceduralComponentSpec[] = [
      comp("engine_block", "V6_Engine_Cylinder_Block", "beveled_panel", "cast_alloy", [0, 0.34, 0], [0, 0, 0], { width: 0.56, height: 0.44, depth: 0.84, bevel: 0.03 }, { role: "primary", semanticRole: "housing" }),
      comp("oil_pan", "Lower_Oil_Sump_Pan", "beveled_panel", "anodized_dark", [0, 0.08, 0], [0, 0, 0], { width: 0.48, height: 0.14, depth: 0.78, bevel: 0.02 }, { role: "secondary", semanticRole: "housing", groundContact: true }),
      comp("valve_cover_R", "Valve_Head_Cover_R", "beveled_panel", "anodized_dark", [0.28, 0.64, 0], [0, 0, -28], { width: 0.26, height: 0.14, depth: 0.76, bevel: 0.02 }, { role: "secondary", semanticRole: "housing", symmetry: "mirror_x" }),
      comp("crank_pulley", "Main_Crankshaft_Pulley", "gear", "steel_chrome", [0, 0.26, 0.48], [90, 0, 0], { radius: 0.14, innerRadius: 0.04, teeth: 18, height: 0.06 }, { role: "secondary", semanticRole: "mechanism" }),
      comp("alternator_pulley", "Accessory_Drive_Pulley", "gear", "brass_fitting", [0.22, 0.48, 0.48], [90, 0, 0], { radius: 0.08, innerRadius: 0.025, teeth: 12, height: 0.05 }, { role: "accent", semanticRole: "mechanism" }),
      comp("intake_plenum", "Top_Intake_Manifold_Plenum", "loft", "cast_alloy", [0, 0.78, 0], [0, 0, 0], {
        segments: 18,
        loftSections: [
          { z: -0.34, y: 0, width: 0.28, height: 0.16, bevelRatio: 0.4 },
          { z: 0.0, y: 0.02, width: 0.34, height: 0.2, bevelRatio: 0.4 },
          { z: 0.34, y: 0, width: 0.22, height: 0.14, bevelRatio: 0.42 },
        ],
      }, { role: "secondary", semanticRole: "mechanism" }),
      comp("flywheel", "Rear_Toothed_Flywheel", "gear", "steel_chrome", [0, 0.28, -0.46], [90, 0, 0], { radius: 0.24, innerRadius: 0.06, teeth: 28, height: 0.05 }, { role: "secondary", semanticRole: "mechanism" }),
    ];
    for (let i = 0; i < 3; i++) {
      const z = -0.24 + i * 0.24;
      components.push(
        comp(`header_R_${i}`, `Exhaust_Manifold_Runner_R_${i + 1}`, "tube", "brass_fitting", [0.38, 0.44, z], [0, 0, 0], { tubeRadius: 0.032, curvePoints: [[-0.08, 0.1, 0], [0.06, 0.04, 0], [0.1, -0.14, -0.05]] }, { role: "accent", semanticRole: "fastener", symmetry: "mirror_x" })
      );
    }
    return {
      title: "V6 Combustion Engine Assembly",
      category: "engine",
      objectCategory: "mechanical_assembly",
      summary: "Detailed V6 internal combustion engine with machined cylinder block, valve covers, intake plenum, exhaust runners, toothed flywheel, and belt pulleys.",
      overallDimensions: { width: 0.92, height: 0.88, depth: 1.02 },
      materials,
      components,
      preferredPipeline: pipeline,
      routingRationale: "Engine mechanical assembly template with block, headers, intake manifold, flywheel, and pulleys.",
    };
  }

  if (isTurbine) {
    const components: ProceduralComponentSpec[] = [
      comp("turbine_nacelle", "Turbofan_Outer_Casing", "hollow_cylinder", "cast_alloy", [0, 0.48, 0], [90, 0, 0], { radius: 0.42, innerRadius: 0.36, height: 1.08, segments: 28 }, { role: "primary", semanticRole: "housing" }),
      comp("turbine_mount", "Test_Stand_Pedestal", "beveled_panel", "anodized_dark", [0, 0.08, 0], [0, 0, 0], { width: 0.64, height: 0.14, depth: 0.92, bevel: 0.02 }, { role: "secondary", semanticRole: "housing", groundContact: true }),
      comp("fan_rotor", "Multi_Blade_Intake_Fan", "airfoil_blade", "steel_chrome", [0, 0.48, 0.36], [90, 0, 0], { radius: 0.34, width: 0.08, height: 0.018, bladeCount: 10, pitchSign: 1, segments: 24 }, { role: "primary", semanticRole: "mechanism" }),
      comp("spinner_cone", "Aerodynamic_Nose_Spinner", "cone", "anodized_dark", [0, 0.48, 0.48], [90, 0, 0], { radius: 0.12, height: 0.22, segments: 20 }, { role: "accent", semanticRole: "mechanism" }),
      comp("exhaust_nozzle", "Convergent_Exhaust_Cone", "lathe", "brass_fitting", [0, 0.48, -0.62], [90, 0, 0], {
        segments: 24,
        profilePoints: [[0.22, -0.18], [0.34, -0.18], [0.28, 0.18], [0.2, 0.18]],
      }, { role: "secondary", semanticRole: "mechanism" }),
      comp("flange_ring", "Bolted_Intake_Ring", "hollow_cylinder", "steel_chrome", [0, 0.48, 0.54], [90, 0, 0], { radius: 0.44, innerRadius: 0.35, height: 0.06, segments: 28 }, { role: "accent", semanticRole: "fastener" }),
    ];
    return {
      title: "Axial Turbofan Jet Turbine",
      category: "turbine",
      objectCategory: "mechanical_assembly",
      summary: "Turbofan engine assembly with hollow alloy nacelle, multi-blade intake fan, nose spinner, exhaust cone, bolted intake ring, and test pedestal.",
      overallDimensions: { width: 0.88, height: 0.92, depth: 1.45 },
      materials,
      components,
      preferredPipeline: pipeline,
      routingRationale: "Turbine mechanical assembly template with hollow_cylinder nacelle and airfoil_blade fan.",
    };
  }

  // Default: Precision Planetary Gearbox
  const components: ProceduralComponentSpec[] = [
    comp("base_plate", "Machined_Base_Housing", "beveled_panel", "cast_alloy", [0, 0.06, 0], [0, 0, 0], { width: 0.78, height: 0.12, depth: 0.58, bevel: 0.02 }, { role: "primary", semanticRole: "housing", groundContact: true }),
    comp("main_gear", "Primary_Involute_Gear", "gear", "brass_fitting", [-0.14, 0.14, 0], [0, 0, 0], { radius: 0.2, innerRadius: 0.045, teeth: 18, height: 0.06 }, { parentId: "base_plate", role: "secondary", semanticRole: "mechanism" }),
    comp("pinion_gear", "Pinion_Drive_Gear", "gear", "brass_fitting", [0.16, 0.14, 0], [0, 15, 0], { radius: 0.12, innerRadius: 0.03, teeth: 12, height: 0.06 }, { parentId: "base_plate", role: "secondary", semanticRole: "mechanism" }),
    comp("shaft_main", "Drive_Shaft_Axle", "cylinder", "steel_chrome", [0, 0.08, 0], [0, 0, 0], { radius: 0.04, height: 0.24 }, { parentId: "main_gear", role: "accent", semanticRole: "mechanism" }),
    comp("bolt_1", "Hex_Bolt_Fastener_1", "thread", "anodized_dark", [0.3, 0.08, 0.2], [0, 0, 0], { radius: 0.028, height: 0.08 }, { parentId: "base_plate", role: "fastener", semanticRole: "fastener" }),
    comp("bolt_2", "Hex_Bolt_Fastener_2", "thread", "anodized_dark", [-0.3, 0.08, 0.2], [0, 0, 0], { radius: 0.028, height: 0.08 }, { parentId: "base_plate", role: "fastener", semanticRole: "fastener" }),
  ];
  return {
    title: "Precision Mechanical Gearbox",
    category: "mechanical",
    objectCategory: "mechanical_assembly",
    summary: "Machined base housing with interlocking involute gears, drive shaft, and threaded fasteners.",
    overallDimensions: { width: 0.78, height: 0.34, depth: 0.58 },
    materials,
    components,
    preferredPipeline: pipeline,
    routingRationale: "Mechanical assembly template with true involute gears and threaded fasteners.",
  };
}
