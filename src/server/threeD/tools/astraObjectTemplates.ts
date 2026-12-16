import type {
  AstraPipelineMethod,
  Gemini3DSpec,
  ObjectCategoryId,
  ProceduralAssemblyBlueprint,
  ProceduralComponentSpec,
  ProceduralMaterialSpec,
  SemanticValidationReport,
} from "../types.js";

import {
  buildAgriculturalMachineryTemplate,
  buildConstructionVehicleTemplate,
  buildEnhancedMechanicalTemplate,
  buildHeavyTruckBusTemplate,
  buildHelicopterTemplate,
  buildScientificInstrumentTemplate,
  buildTrackedVehicleTemplate,
  buildTractorTemplate,
  buildWatercraftTemplate,
} from "./astraMachineryTemplates.js";

/**
 * Domain-specific 3D Object Templates, Classification & Configurable Semantic Rules
 * Covers 19 specialized engineering categories + generic_prop fallback.
 */

export interface SemanticRuleSpec {
  id: string;
  label: string;
  minCount: number;
  keywords: RegExp;
  critical?: boolean;
}

export interface CategoryTemplateDefinition {
  category: ObjectCategoryId;
  displayName: string;
  orientationRule: string;
  aspectRule: {
    check: (w: number, h: number, d: number) => { ok: boolean; issue?: string };
  };
  requiredRules: SemanticRuleSpec[];
  plannerGuidance: string;
}

export function classifyObjectCategory(prompt: string, hintCategory?: string): ObjectCategoryId {
  const text = `${prompt} ${hintCategory || ""}`.toLowerCase();

  if (/\b(quadcopter|drone|uav|mavic|dji|multirotor|hexacopter)\b/.test(text)) {
    return "quadcopter_drone";
  }
  if (/\b(tractor|john\s*deere|fendt|massey\s*ferguson|case\s*ih|new\s*holland|kubota\s*tractor|farm\s*tractor|agricultural\s*tractor)\b/.test(text)) {
    return "tractor_vehicle";
  }
  if (/\b(combine\s*harvester|harvester|plough|plow|disc\s*harrow|seed\s*drill|seeder|boom\s*sprayer|hay\s*baler|farm\s*trailer|agricultural\s*machinery)\b/.test(text)) {
    return "agricultural_machinery";
  }
  if (/\b(excavator|bulldozer|dozer|backhoe|digger|crane|forklift|wheel\s*loader|skid\s*steer|road\s*grader|construction\s*vehicle)\b/.test(text)) {
    return "construction_vehicle";
  }
  if (/\b(battle\s*tank|armored\s*tank|tank|panzer|tracked\s*vehicle|armored\s*vehicle|apc)\b/.test(text)) {
    return "tracked_vehicle";
  }
  if (/\b(helicopter|rotorcraft|apache|blackhawk|chinook|bell\s*407|eurocopter|heli)\b/.test(text)) {
    return "helicopter_rotorcraft";
  }
  if (/\b(telescope|refractor|reflector|equatorial|observatory|spyglass)\b/.test(text)) {
    return "astronomical_telescope";
  }
  if (/\b(microscope|satellite|spectrometer|centrifuge|scientific\s*instrument|lab\s*instrument)\b/.test(text)) {
    return "scientific_instrument";
  }
  if (/\b(spacecraft|spaceship|rocket|shuttle|lander|starship|orbital|lunar module|mars rover)\b/.test(text)) {
    return "spacecraft";
  }
  if (/\b(aircraft|airplane|aeroplane|jet|fighter|biplane|glider|cessna|boeing|airbus|plane)\b/.test(text)) {
    return "fixed_wing_aircraft";
  }
  if (/\b(truck|semi|lorry|dump\s*truck|fire\s*truck|pickup\s*truck|bus|coach|school\s*bus|transit\s*bus|heavy\s*truck)\b/.test(text)) {
    return "heavy_truck_bus";
  }
  if (/\b(boat|yacht|ship|speedboat|cruiser|sailboat|submarine|catamaran|ferry|watercraft|kayak)\b/.test(text)) {
    return "watercraft";
  }
  if (/\b(sports?\s*car|supercar|coupe|sedan|suv|race\s*car|car|vehicle|automobile|motorcycle|motorbike|scooter|bike)\b/.test(text)) {
    return "car_vehicle";
  }
  if (/\b(robot|humanoid|android|cyborg|mech|mecha|automaton|droid)\b/.test(text)) {
    return "robot";
  }
  if (/\b(human|person|character|astronaut|knight|warrior|soldier|man|woman|girl|boy|figure|statue|hero)\b/.test(text)) {
    return "human_character";
  }
  if (/\b(dog|cat|horse|lion|tiger|wolf|dragon|bird|eagle|owl|bear|elephant|deer|fox|animal|creature|dinosaur)\b/.test(text)) {
    return "animal_creature";
  }
  if (/\b(building|house|castle|tower|skyscraper|temple|church|cathedral|villa|cottage|palace|pavilion|bridge|architecture)\b/.test(text)) {
    return "building_architecture";
  }
  if (/\b(chair|armchair|sofa|couch|table|desk|bookshelf|cabinet|bed|stool|bench|lamp|furniture)\b/.test(text)) {
    return "furniture";
  }
  if (/\b(engine|gearbox|turbine|clockwork|watch|camera|lathe|piston|compressor|pump|mechanical|valve|crankshaft)\b/.test(text)) {
    return "mechanical_assembly";
  }
  return "generic_prop";
}

export const CATEGORY_TEMPLATE_DEFS: Record<ObjectCategoryId, CategoryTemplateDefinition> = {
  quadcopter_drone: {
    category: "quadcopter_drone",
    displayName: "Quadcopter Drone",
    orientationRule: "Horizontal flight orientation in X-Z plane (+Z forward nose, Y up). Total width & depth MUST exceed height by >= 2.2x.",
    aspectRule: {
      check: (w, h, d) =>
        Math.max(w, d) >= h * 1.8 && w >= h * 1.4
          ? { ok: true }
          : { ok: false, issue: `Quadcopter dimensions (${w.toFixed(2)}x${h.toFixed(2)}x${d.toFixed(2)}m) are too tall/blocky; drone must be wide and low-profile in X-Z.` },
    },
    requiredRules: [
      { id: "fuselage", label: "Central aerodynamic fuselage/body", minCount: 1, keywords: /fuselage|body|chassis|hull|frame/i, critical: true },
      { id: "arms", label: "Four X-frame rotor arms/booms", minCount: 4, keywords: /arm|boom|strut/i, critical: true },
      { id: "motors", label: "Four brushless motor housings", minCount: 4, keywords: /motor|stator|bell|pod/i, critical: true },
      { id: "propellers", label: "Four pitched rotor/propeller assemblies", minCount: 4, keywords: /prop|rotor|blade/i, critical: true },
      { id: "camera_gimbal", label: "Front camera & gimbal assembly", minCount: 1, keywords: /camera|gimbal|lens|sensor/i, critical: true },
      { id: "landing_gear", label: "Landing supports / skids", minCount: 2, keywords: /landing|skid|leg|foot|feet|support/i, critical: true },
      { id: "battery", label: "Battery compartment / pack", minCount: 1, keywords: /battery|power|pack|compartment/i, critical: false },
    ],
    plannerGuidance:
      "Must contain: 1 sculpted horizontal aerodynamic fuselage (loft), 4 diagonal X-arms rooted inside fuselage sockets, 4 brushless hollow_cylinder motors at exact arm tips, 4 pitched airfoil_blade propellers (2 CW + 2 CCW opposing rotation pitch), 1 underslung front gimbal_yoke + camera lens, top/rear battery bay, and landing skids resting at y=0.",
  },
  fixed_wing_aircraft: {
    category: "fixed_wing_aircraft",
    displayName: "Fixed-Wing Aircraft",
    orientationRule: "Horizontal along Z axis (+Z nose), swept main wings along X axis.",
    aspectRule: {
      check: (w, h, d) =>
        w >= h * 1.8 && d >= h * 1.5
          ? { ok: true }
          : { ok: false, issue: "Aircraft wingspan and fuselage length must be significantly larger than height." },
    },
    requiredRules: [
      { id: "fuselage", label: "Aerodynamic fuselage", minCount: 1, keywords: /fuselage|hull|body/i, critical: true },
      { id: "wings", label: "Left and right main wings", minCount: 2, keywords: /wing|airfoil/i, critical: true },
      { id: "tail", label: "Tail fin & horizontal stabilizers", minCount: 2, keywords: /tail|stabilizer|fin|rudder|elevator/i, critical: true },
      { id: "cockpit", label: "Cockpit canopy", minCount: 1, keywords: /cockpit|canopy|windshield/i, critical: true },
      { id: "propulsion", label: "Engines / propeller", minCount: 1, keywords: /engine|turbine|nacelle|propeller|nozzle|jet/i, critical: true },
      { id: "gear", label: "Landing gear / wheels", minCount: 2, keywords: /gear|wheel|strut/i, critical: false },
    ],
    plannerGuidance:
      "Must contain: streamlined lofted fuselage (+Z nose), symmetrical swept main wings, vertical stabilizer + horizontal tailplanes, transparent glass canopy, jet nacelles or nose airfoil propeller, and landing gear resting at y=0.",
  },
  astronomical_telescope: {
    category: "astronomical_telescope",
    displayName: "Astronomical Telescope",
    orientationRule: "Tall tripod resting on 3 legs at y=0 supporting equatorial head and angled optical tube.",
    aspectRule: {
      check: (_w, h, _d) =>
        h >= 0.7 ? { ok: true } : { ok: false, issue: "Telescope on tripod should stand upright vertically." },
    },
    requiredRules: [
      { id: "optical_tube", label: "Optical main tube", minCount: 1, keywords: /optical.*tube|main.*tube|ota|barrel/i, critical: true },
      { id: "lens", label: "Objective glass lens & dew shield", minCount: 1, keywords: /lens|objective|optic|glass|dew/i, critical: true },
      { id: "eyepiece", label: "Focuser & eyepiece", minCount: 1, keywords: /eyepiece|focuser|diagonal/i, critical: true },
      { id: "focus_knobs", label: "Dual focus knobs", minCount: 2, keywords: /knob|focus/i, critical: true },
      { id: "rings", label: "Mounting rings / dovetail cradle", minCount: 2, keywords: /ring|cradle|clamp|dovetail/i, critical: true },
      { id: "mount", label: "Equatorial mount & counterweight", minCount: 1, keywords: /equatorial|mount|yoke|counterweight/i, critical: true },
      { id: "tripod", label: "3 adjustable tripod legs", minCount: 3, keywords: /tripod|leg/i, critical: true },
    ],
    plannerGuidance:
      "Must contain: 3 spread tripod legs resting at y=0, central tripod hub & spreader tray, equatorial mount head with counterweight rod & counterweight, paired tube mounting rings, hollow_cylinder optical tube inclined ~35 deg, dew shield, glass objective lens, focuser + diagonal + eyepiece, dual knurled focus knobs, and finderscope.",
  },
  car_vehicle: {
    category: "car_vehicle",
    displayName: "Car / Vehicle",
    orientationRule: "Horizontal along Z axis (+Z front), 4 wheels (or 2 for motorcycle) resting strictly at y=0.",
    aspectRule: {
      check: (w, h, d) =>
        d >= h * 1.4 && w >= 0.4
          ? { ok: true }
          : { ok: false, issue: "Vehicle wheelbase length should exceed height." },
    },
    requiredRules: [
      { id: "body", label: "Aerodynamic bodywork / chassis", minCount: 1, keywords: /body|chassis|shell|hood|frame|tank/i, critical: true },
      { id: "wheels", label: "Wheels & tires", minCount: 2, keywords: /wheel|tire|rim/i, critical: true },
      { id: "lights", label: "Headlights / tail lights", minCount: 2, keywords: /headlight|lamp|light/i, critical: true },
      { id: "glass", label: "Windshield / windows", minCount: 1, keywords: /windshield|window|glass|canopy/i, critical: false },
      { id: "doors_interior", label: "Doors & cabin interior / seat", minCount: 2, keywords: /door|seat|interior|dash|steering|handlebar/i, critical: false },
    ],
    plannerGuidance:
      "For a car: multi-station aerodynamic loft body + lower splitter/diffuser, 4 hollow_cylinder rubber tires + alloy rims touching y=0, recessed windshield + side windows (glass_optic), distinct door panels + mirrors, front headlights + tail lights, and cabin interior (2 bucket seats + dashboard + steering wheel). For motorcycle: frame, fuel tank, seat, fork, handlebars, engine, 2 spoked wheels.",
  },
  robot: {
    category: "robot",
    displayName: "Articulated Robot",
    orientationRule: "Vertical standing bipedal/humanoid pose (+Y up, +Z facing forward), feet flush at y=0.",
    aspectRule: {
      check: (w, h, _d) =>
        h >= w * 0.9 ? { ok: true } : { ok: false, issue: "Humanoid robot should stand taller or balanced vertically." },
    },
    requiredRules: [
      { id: "head", label: "Head & sensor visor", minCount: 1, keywords: /head|visor|skull|optic/i, critical: true },
      { id: "torso", label: "Torso / chest core", minCount: 1, keywords: /torso|chest|core|pelvis/i, critical: true },
      { id: "arms", label: "Left and right articulated arms", minCount: 2, keywords: /arm|shoulder|forearm|elbow/i, critical: true },
      { id: "hands", label: "Mechanical hands / grippers", minCount: 2, keywords: /hand|gripper|claw|palm|finger/i, critical: true },
      { id: "legs", label: "Left and right articulated legs", minCount: 2, keywords: /leg|thigh|shin|knee|hip/i, critical: true },
      { id: "feet", label: "Feet resting at ground", minCount: 2, keywords: /foot|feet|boot|ankle/i, critical: false },
    ],
    plannerGuidance:
      "Must contain: articulated head + glowing visor, neck joint, armored chest torso + power core + pelvis, shoulder joints + upper arms + elbow joints + forearms + mechanical hands with fingers, hip joints + thighs + knee joints + shins + articulated feet resting at y=0.",
  },
  human_character: {
    category: "human_character",
    displayName: "Humanoid Character",
    orientationRule: "Upright bipedal figure (+Y up, +Z forward), boots/feet touching y=0.",
    aspectRule: {
      check: (w, h, _d) => (h >= w * 1.1 ? { ok: true } : { ok: false, issue: "Character height should exceed width." }),
    },
    requiredRules: [
      { id: "head", label: "Head", minCount: 1, keywords: /head|helmet|face/i, critical: true },
      { id: "torso", label: "Torso & waist", minCount: 1, keywords: /torso|chest|pelvis|jacket|suit/i, critical: true },
      { id: "arms", label: "Left and right arms", minCount: 2, keywords: /arm|shoulder|forearm/i, critical: true },
      { id: "hands", label: "Left and right hands", minCount: 2, keywords: /hand|glove/i, critical: true },
      { id: "legs", label: "Left and right legs", minCount: 2, keywords: /leg|thigh|shin|calf/i, critical: true },
    ],
    plannerGuidance:
      "Must contain proportioned head, neck, sculpted torso + pelvis, paired upper arms/forearms/hands, paired thighs/calves/boots resting at y=0.",
  },
  animal_creature: {
    category: "animal_creature",
    displayName: "Animal / Creature",
    orientationRule: "Anatomical stance (+Y up, +Z facing head forward), limbs resting at y=0.",
    aspectRule: {
      check: (w, h, d) =>
        Math.max(h, d) >= 0.4 && w > 0.1 ? { ok: true } : { ok: false, issue: "Animal dimensions appear degenerate." },
    },
    requiredRules: [
      { id: "body", label: "Sculpted torso/body", minCount: 1, keywords: /body|torso|ribcage|trunk/i, critical: true },
      { id: "head", label: "Head, snout & ears", minCount: 1, keywords: /head|snout|jaw|beak|skull/i, critical: true },
      { id: "limbs", label: "Legs or wings", minCount: 2, keywords: /leg|paw|hoof|wing|claw/i, critical: true },
      { id: "tail", label: "Tail or rear appendage", minCount: 1, keywords: /tail|plumage/i, critical: false },
    ],
    plannerGuidance:
      "Must contain sculpted organic torso/chest, neck + head + snout/ears/eyes, 4 articulated quadruped legs (or 2 legs + 2 wings for birds/dragons) resting at y=0, and tapered curved tail.",
  },
  building_architecture: {
    category: "building_architecture",
    displayName: "Architecture / Building",
    orientationRule: "Vertical building grounded on plinth/foundation at y=0.",
    aspectRule: {
      check: (w, h, d) => (h >= 0.4 && w >= 0.4 && d >= 0.4 ? { ok: true } : { ok: false, issue: "Building footprint too narrow." }),
    },
    requiredRules: [
      { id: "foundation", label: "Base foundation / plinth", minCount: 1, keywords: /foundation|plinth|base|platform/i, critical: true },
      { id: "walls", label: "Main walls / structure", minCount: 1, keywords: /wall|tower|facade|structure|hall|keep/i, critical: true },
      { id: "roof", label: "Roof / dome / battlements", minCount: 1, keywords: /roof|dome|spire|battlement|turret|gable/i, critical: true },
      { id: "openings", label: "Entrance / windows", minCount: 2, keywords: /door|gate|arch|window|column|pillar/i, critical: false },
    ],
    plannerGuidance:
      "Must contain foundation plinth at y=0, articulated facade walls, corner pillars or towers, framed doorway/entrance, recessed windows, and detailed roof/battlements.",
  },
  furniture: {
    category: "furniture",
    displayName: "Furniture",
    orientationRule: "Upright functional piece resting squarely on legs/base at y=0.",
    aspectRule: {
      check: (w, h, d) => (w >= 0.25 && h >= 0.25 && d >= 0.25 ? { ok: true } : { ok: false, issue: "Furniture bounds degenerate." }),
    },
    requiredRules: [
      { id: "primary_surface", label: "Main seat / tabletop / frame", minCount: 1, keywords: /seat|top|table|cushion|shelf|frame|bed|shade/i, critical: true },
      { id: "supports", label: "Legs / pedestal supports", minCount: 2, keywords: /leg|pedestal|base|post|support/i, critical: true },
    ],
    plannerGuidance:
      "Must contain primary horizontal seat/tabletop/shelf, contoured legs or base touching y=0, joinery stretchers/aprons connecting legs, and backrest/armrests/hardware as appropriate.",
  },
  spacecraft: {
    category: "spacecraft",
    displayName: "Spacecraft",
    orientationRule: "Streamlined aerospace/orbital hull (+Z forward or +Y launch axis).",
    aspectRule: {
      check: (w, h, d) => (Math.max(w, h, d) >= 0.6 ? { ok: true } : { ok: false, issue: "Spacecraft silhouette too small." }),
    },
    requiredRules: [
      { id: "hull", label: "Main spacecraft hull", minCount: 1, keywords: /hull|fuselage|body|command|module/i, critical: true },
      { id: "thrusters", label: "Rocket engines / thrusters", minCount: 1, keywords: /thruster|nozzle|engine|booster/i, critical: true },
      { id: "wings_panels", label: "Wings, fins, or solar arrays", minCount: 2, keywords: /wing|fin|solar|array|stabilizer|panel/i, critical: true },
    ],
    plannerGuidance:
      "Must contain lofted hull/command module, nose cone or docking collar, symmetrical solar panels or delta wings, lathe rocket engine nozzles, RCS pods, and dish antenna.",
  },
  mechanical_assembly: {
    category: "mechanical_assembly",
    displayName: "Mechanical Assembly",
    orientationRule: "Coherent interlocking assembly grounded at y=0.",
    aspectRule: {
      check: (w, h, d) => (Math.max(w, h, d) >= 0.3 ? { ok: true } : { ok: false, issue: "Mechanical assembly collapsed." }),
    },
    requiredRules: [
      { id: "housing", label: "Main housing / chassis", minCount: 1, keywords: /housing|block|chassis|frame|base|casing/i, critical: true },
      { id: "mechanisms", label: "Gears / shafts / cylinders / rotors", minCount: 2, keywords: /gear|shaft|piston|rotor|cylinder|lens|valve|dial|wheel/i, critical: true },
      { id: "fasteners", label: "Bolts / rings / fittings", minCount: 1, keywords: /bolt|screw|ring|collar|knob|flange|bracket/i, critical: false },
    ],
    plannerGuidance:
      "Must contain machined housing/block, interlocking involute gears or pistons/cylinders, shafts, collars, and threaded fasteners.",
  },
  tractor_vehicle: {
    category: "tractor_vehicle",
    displayName: "Agricultural Tractor",
    orientationRule: "Horizontal along Z axis (+Z forward hood, -Z rear 3-point hitch), 2 LARGE rear treaded tires & 2 SMALLER front treaded tires touching y=0.",
    aspectRule: {
      check: (w, h, d) =>
        d >= w * 1.15 && h >= 1.0 && w >= 0.8
          ? { ok: true }
          : { ok: false, issue: `Tractor proportions (${w.toFixed(2)}x${h.toFixed(2)}x${d.toFixed(2)}m) must be longer than wide with upright cab.` },
    },
    requiredRules: [
      { id: "chassis", label: "Main tractor chassis & axles", minCount: 2, keywords: /chassis|axle|transmission|bolster|frame/i, critical: true },
      { id: "hood", label: "Sculpted forward engine hood & grille", minCount: 1, keywords: /hood|bonnet|engine|grille/i, critical: true },
      { id: "rear_wheels", label: "Large rear chevron-lugged wheels", minCount: 2, keywords: /rear.*(tire|wheel)/i, critical: true },
      { id: "front_wheels", label: "Smaller front steering wheels", minCount: 2, keywords: /front.*(tire|wheel)/i, critical: true },
      { id: "cabin_controls", label: "Operator cabin / ROPS, seat & steering wheel", minCount: 2, keywords: /cab|rops|seat|steering|windshield|roof/i, critical: true },
      { id: "exhaust_hitch", label: "Exhaust stack, fenders & rear hitch", minCount: 2, keywords: /exhaust|fender|hitch|pto|hydraulic/i, critical: false },
    ],
    plannerGuidance:
      "Must contain: cast-iron chassis frame, tapered forward loft engine_hood (+Z) + grille + bumper, vertical exhaust stack, transmission & rear axle + 3-point hitch + hydraulic_cylinder rams, 2 LARGE rear treaded_tire + wheel_rim touching y=0, 2 SMALLER front treaded_tire + wheel_rim touching y=0, curved rear fenders, steps, seat, steering wheel, and glazed cab_frame or ROPS arch.",
  },
  construction_vehicle: {
    category: "construction_vehicle",
    displayName: "Construction Machinery",
    orientationRule: "Grounded on crawler tracks or heavy wheels at y=0, hydraulic boom/blade/mast oriented forward (+Z).",
    aspectRule: {
      check: (w, h, d) =>
        Math.max(w, h, d) >= 1.2 && w >= 0.6
          ? { ok: true }
          : { ok: false, issue: "Construction machine dimensions collapsed." },
    },
    requiredRules: [
      { id: "undercarriage", label: "Undercarriage tracks or heavy wheels", minCount: 2, keywords: /track|crawler|wheel|tire|chassis|carrier/i, critical: true },
      { id: "cabin", label: "Operator cab & counterweight/frame", minCount: 1, keywords: /cab|turret|counterweight|rops/i, critical: true },
      { id: "implement", label: "Articulated boom, stick, blade, fork or bucket", minCount: 2, keywords: /boom|stick|bucket|blade|fork|mast|hook|hydraulic/i, critical: true },
    ],
    plannerGuidance:
      "Use tracked_tread crawler belts (or treaded_tire), slew turret & counterweight, cab_frame with tinted glazing, lofted boom/stick/bucket or curved blade, and hydraulic_cylinder actuators.",
  },
  agricultural_machinery: {
    category: "agricultural_machinery",
    displayName: "Agricultural Machinery",
    orientationRule: "Grounded on treaded wheels or skids at y=0 with hitch/header facing operational axis.",
    aspectRule: {
      check: (w, h, d) =>
        Math.max(w, h, d) >= 1.0 ? { ok: true } : { ok: false, issue: "Agricultural implement dimensions too small." },
    },
    requiredRules: [
      { id: "frame", label: "Main structural hull or implement beam", minCount: 1, keywords: /hull|body|frame|beam|chassis|hopper/i, critical: true },
      { id: "working_parts", label: "Header, shares, auger, boom or cargo bed", minCount: 2, keywords: /header|reel|auger|share|cargo|boom|hitch|drawbar/i, critical: true },
    ],
    plannerGuidance:
      "Build authentic combine harvester (header, reel, auger, cab, large front & small rear treaded_tires), plough (shares, beam, hitch), trailer, or sprayer.",
  },
  heavy_truck_bus: {
    category: "heavy_truck_bus",
    displayName: "Heavy Truck / Bus",
    orientationRule: "Horizontal along Z axis (+Z front), all commercial tires resting flush at y=0.",
    aspectRule: {
      check: (w, h, d) =>
        d >= w * 1.4 ? { ok: true } : { ok: false, issue: "Truck/bus length must significantly exceed width." },
    },
    requiredRules: [
      { id: "body_cab", label: "Cab & commercial cargo/passenger body", minCount: 1, keywords: /cab|body|chassis|cargo/i, critical: true },
      { id: "wheels", label: "Heavy commercial wheels & rims", minCount: 4, keywords: /wheel|tire|rim/i, critical: true },
      { id: "lights_glass", label: "Windshield & headlights", minCount: 2, keywords: /windshield|window|headlight|grille/i, critical: false },
    ],
    plannerGuidance: "Include ladder chassis, lofted cab/coach shell, glass windows, grille/lights, and 4-6 treaded_tire + wheel_rim assemblies touching y=0.",
  },
  tracked_vehicle: {
    category: "tracked_vehicle",
    displayName: "Tracked Armored Vehicle",
    orientationRule: "Horizontal along Z axis on twin crawler tracks at y=0, rotating turret + barrel on top.",
    aspectRule: {
      check: (w, _h, d) => (d >= w * 1.2 ? { ok: true } : { ok: false, issue: "Tracked vehicle hull length should exceed width." }),
    },
    requiredRules: [
      { id: "tracks", label: "Left and right crawler track assemblies", minCount: 2, keywords: /track|tread/i, critical: true },
      { id: "hull_turret", label: "Armored hull & rotating turret", minCount: 2, keywords: /hull|turret|cupola/i, critical: true },
      { id: "cannon", label: "Main cannon barrel", minCount: 1, keywords: /cannon|barrel|gun/i, critical: true },
    ],
    plannerGuidance: "Use twin tracked_tread belts grounded at y=0, lofted sloped hull, rotating turret, hollow_cylinder main barrel, and commander hatch.",
  },
  helicopter_rotorcraft: {
    category: "helicopter_rotorcraft",
    displayName: "Helicopter Rotorcraft",
    orientationRule: "Horizontal along Z axis (+Z nose) resting on landing skids at y=0 with overhead main rotor.",
    aspectRule: {
      check: (w, h, d) => (Math.max(w, d) >= h * 1.3 ? { ok: true } : { ok: false, issue: "Helicopter span/length must exceed height." }),
    },
    requiredRules: [
      { id: "fuselage", label: "Lofted fuselage & cockpit", minCount: 2, keywords: /fuselage|cockpit|canopy/i, critical: true },
      { id: "rotors", label: "Main airfoil rotor & tail rotor", minCount: 2, keywords: /rotor|blade|mast/i, critical: true },
      { id: "tail_skids", label: "Tail boom & landing skids", minCount: 3, keywords: /tail|skid|strut/i, critical: true },
    ],
    plannerGuidance: "Include lofted fuselage, bubble glass cockpit, tapered tail boom + fin, 4-blade airfoil_blade main rotor, tail rotor, and twin landing skids at y=0.",
  },
  scientific_instrument: {
    category: "scientific_instrument",
    displayName: "Scientific Instrument",
    orientationRule: "Precision laboratory or orbital assembly cleanly connected via parent-child joints.",
    aspectRule: {
      check: (w, h, d) => (Math.max(w, h, d) >= 0.25 ? { ok: true } : { ok: false, issue: "Scientific instrument dimensions too small." }),
    },
    requiredRules: [
      { id: "primary_frame", label: "Main instrument frame / bus", minCount: 1, keywords: /base|bus|frame|arm|head|stage/i, critical: true },
      { id: "optics_arrays", label: "Objective lenses, eyepieces, dish or solar wings", minCount: 2, keywords: /lens|objective|eyepiece|ocular|dish|solar|knob/i, critical: true },
    ],
    plannerGuidance: "Include weighted base or bus, fine adjustment knobs/feeds, and optical lenses or parabolic dish + solar arrays.",
  },
  watercraft: {
    category: "watercraft",
    displayName: "Marine Watercraft",
    orientationRule: "Horizontal V-hull along Z axis (+Z bow, -Z stern propulsion).",
    aspectRule: {
      check: (w, _h, d) => (d >= w * 1.5 ? { ok: true } : { ok: false, issue: "Boat hull length should exceed beam width." }),
    },
    requiredRules: [
      { id: "hull", label: "V-shaped marine hull & deck", minCount: 1, keywords: /hull|deck/i, critical: true },
      { id: "propulsion", label: "Outboard / propeller & windshield", minCount: 2, keywords: /outboard|propeller|engine|windshield|arch/i, critical: true },
    ],
    plannerGuidance: "Use tapered lofted V-hull, deck inlay, wraparound windshield, arch, and outboard unit with airfoil_blade propeller.",
  },
  generic_prop: {
    category: "generic_prop",
    displayName: "3D Prop Assembly",
    orientationRule: "Grounded at y=0 with primary, secondary, and accent parts physically joined.",
    aspectRule: {
      check: (w, h, d) => (Math.max(w, h, d) >= 0.2 ? { ok: true } : { ok: false, issue: "Asset bounding volume is empty." }),
    },
    requiredRules: [
      { id: "primary", label: "Primary form", minCount: 1, keywords: /.+/i, critical: true },
    ],
    plannerGuidance: "Include at least 5 distinct physically connected components across primary, secondary, and accent scales.",
  },
};

export function getCategoryTemplateDefinition(category: ObjectCategoryId): CategoryTemplateDefinition {
  return CATEGORY_TEMPLATE_DEFS[category] || CATEGORY_TEMPLATE_DEFS.generic_prop;
}

// =========================================================================
// Prompt Color & Style Extraction Helpers
// =========================================================================

function inferColorFromPrompt(prompt: string, fallbackHex: string): string {
  const lower = prompt.toLowerCase();
  const colorMap: Array<[RegExp, string]> = [
    [/\bmatte\s*black|carbon\s*black|stealth\s*black|jet\s*black\b/, "#1b1f26"],
    [/\bdark\s*gr[ae]y|charcoal|gunmetal|graphite|slate\s*gr[ae]y|space\s*gr[ae]y\b/, "#3a404a"],
    [/\blight\s*gr[ae]y|silver|titanium|aluminum|aluminium|chrome\b/, "#b8c2cc"],
    [/\bwhite|pearl|ivory|arctic\b/, "#e8edf2"],
    [/\bred|crimson|scarlet|ferrari|racing\s*red\b/, "#c81e2b"],
    [/\bblue|cobalt|sapphire|navy\b/, "#2358b8"],
    [/\bcyan|teal|turquoise\b/, "#1498b8"],
    [/\borange|tangerine|amber\b/, "#d96b1b"],
    [/\byellow|gold|brass|bronze\b/, "#c49434"],
    [/\bgreen|emerald|olive|military\b/, "#2e6b45"],
    [/\bwood|oak|walnut|mahogany|teak\b/, "#7c4f2b"],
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
    groundContact: opts?.groundContact,
    dimensions,
  };
}

// =========================================================================
// 11 Specialized Procedural Object Builders
// =========================================================================

function buildQuadcopterDroneTemplate(
  prompt: string,
  pipeline: AstraPipelineMethod
): ProceduralAssemblyBlueprint {
  const bodyHex = inferColorFromPrompt(prompt, "#3c424c");
  const isCarbon = /carbon/i.test(prompt);

  const materials: ProceduralMaterialSpec[] = [
    makeMat("body_shell", "Aerodynamic Polymer Shell", bodyHex, 0.42, 0.28, isCarbon ? "carbon_weave" : "anodized"),
    makeMat("carbon_arm", "Carbon Fiber Composite", "#242830", 0.36, 0.25, "carbon_weave"),
    makeMat("motor_alloy", "CNC Brushless Alloy", "#8c96a4", 0.24, 0.88, "brushed_metal"),
    makeMat("rotor_blade", "Composite Rotor Blade", "#1a1e24", 0.34, 0.18, "anodized"),
    makeMat("rubber_grip", "Rubber Landing Pad", "#15171c", 0.85, 0.05, "rubber_tread"),
    makeMat("optic_glass", "Sapphire Camera Lens", "#18304d", 0.06, 0.1, "glass_optic", { opacity: 0.45, clearcoat: 1.0 }),
    makeMat("status_led", "Navigation LED", "#38bdf8", 0.2, 0.1, "glass_optic", {
      emissiveHex: "#22d3ee",
      emissiveIntensity: 1.4,
    }),
  ];

  // Center fuselage floats cleanly above y=0 supported by front & rear landing skids touching y=0
  const bodyY = 0.16;
  const components: ProceduralComponentSpec[] = [
    // Central Aerodynamic Fuselage (sleek DJI Mavic-style tapered body along Z axis)
    comp(
      "fuselage_main",
      "Central_Aerodynamic_Fuselage",
      "loft",
      "body_shell",
      [0, bodyY, 0],
      [0, 0, 0],
      {
        segments: 24,
        loftSections: [
          { z: -0.21, y: 0.005, width: 0.068, height: 0.042, bevelRatio: 0.42 },
          { z: -0.14, y: 0.012, width: 0.118, height: 0.066, bevelRatio: 0.38 },
          { z: -0.02, y: 0.016, width: 0.142, height: 0.078, bevelRatio: 0.36 },
          { z: 0.11, y: 0.008, width: 0.132, height: 0.074, bevelRatio: 0.38 },
          { z: 0.20, y: -0.006, width: 0.092, height: 0.054, bevelRatio: 0.45 },
          { z: 0.24, y: -0.012, width: 0.052, height: 0.032, bevelRatio: 0.48 },
        ],
      },
      { role: "primary", semanticRole: "fuselage" }
    ),

    // Top Snap-In Intelligent Flight Battery Compartment
    comp(
      "battery_pack",
      "Battery_Compartment_Pack",
      "beveled_panel",
      "carbon_arm",
      [0, 0.042, -0.045],
      [-3, 0, 0],
      { width: 0.094, height: 0.034, depth: 0.165, bevel: 0.01 },
      { parentId: "fuselage_main", role: "secondary", semanticRole: "battery" }
    ),

    // Battery Latch & LED Charge Strip
    comp(
      "battery_led",
      "Battery_Status_Bar",
      "beveled_panel",
      "status_led",
      [0, 0.018, -0.02],
      [0, 0, 0],
      { width: 0.046, height: 0.008, depth: 0.018, bevel: 0.002 },
      { parentId: "battery_pack", role: "accent", semanticRole: "sensor" }
    ),

    // Nose Heat Sink & Stereo Obstacle Sensors
    comp(
      "front_sensor_L",
      "Obstacle_Sensor_Left",
      "hollow_cylinder",
      "optic_glass",
      [-0.032, 0.004, 0.225],
      [90, 0, 0],
      { radius: 0.013, innerRadius: 0.008, height: 0.018, segments: 18 },
      { parentId: "fuselage_main", role: "accent", semanticRole: "sensor" }
    ),
    comp(
      "front_sensor_R",
      "Obstacle_Sensor_Right",
      "hollow_cylinder",
      "optic_glass",
      [0.032, 0.004, 0.225],
      [90, 0, 0],
      { radius: 0.013, innerRadius: 0.008, height: 0.018, segments: 18 },
      { parentId: "fuselage_main", role: "accent", semanticRole: "sensor" }
    ),

    // Underslung 3-Axis Camera Gimbal Yoke & 4K Optical Barrel
    comp(
      "gimbal_yoke",
      "Camera_Gimbal_Yoke",
      "gimbal_yoke",
      "motor_alloy",
      [0, -0.044, 0.185],
      [0, 0, 0],
      { width: 0.056, height: 0.052, depth: 0.034, tubeRadius: 0.008 },
      { parentId: "fuselage_main", role: "secondary", semanticRole: "camera_gimbal" }
    ),
    comp(
      "camera_housing",
      "Camera_Optical_Housing",
      "beveled_panel",
      "carbon_arm",
      [0, -0.01, 0.006],
      [0, 0, 0],
      { width: 0.038, height: 0.034, depth: 0.042, bevel: 0.008 },
      { parentId: "gimbal_yoke", role: "secondary", semanticRole: "camera_gimbal" }
    ),
    comp(
      "camera_lens_barrel",
      "Camera_Lens_Barrel",
      "hollow_cylinder",
      "motor_alloy",
      [0, 0, 0.022],
      [90, 0, 0],
      { radius: 0.015, innerRadius: 0.01, height: 0.018, segments: 24 },
      { parentId: "camera_housing", role: "accent", semanticRole: "camera_gimbal" }
    ),
    comp(
      "camera_lens_glass",
      "Camera_Optical_Glass",
      "sphere",
      "optic_glass",
      [0, 0, 0.006],
      [0, 0, 0],
      { radius: 0.011, segments: 20 },
      { parentId: "camera_lens_barrel", role: "accent", semanticRole: "camera_gimbal", scale: [1, 0.45, 1] }
    ),

    // Rear Landing Skids (anchored directly under fuselage belly touching y=0)
    comp(
      "rear_landing_skid_R",
      "Rear_Landing_Support_Right",
      "tube",
      "rubber_grip",
      [0.052, -0.025, -0.115],
      [0, 0, 0],
      {
        tubeRadius: 0.009,
        segments: 16,
        curvePoints: [
          [0, 0, 0],
          [0.012, -0.065, -0.015],
          [0.014, -0.125, -0.01],
        ],
      },
      { parentId: "fuselage_main", role: "secondary", semanticRole: "landing_gear" }
    ),
    comp(
      "rear_landing_skid_L",
      "Rear_Landing_Support_Left",
      "tube",
      "rubber_grip",
      [-0.052, -0.025, -0.115],
      [0, 0, 0],
      {
        tubeRadius: 0.009,
        segments: 16,
        curvePoints: [
          [0, 0, 0],
          [-0.012, -0.065, -0.015],
          [-0.014, -0.125, -0.01],
        ],
      },
      { parentId: "fuselage_main", role: "secondary", semanticRole: "landing_gear" }
    ),
  ];

  // Four X-Configuration Arms + Motors + Opposing-Pitch Rotors + Front Landing Struts
  const armConfigs: Array<{
    key: string;
    label: string;
    rootPos: [number, number, number];
    tipLocal: [number, number, number];
    pitchSign: 1 | -1;
    hasFrontLandingStrut: boolean;
  }> = [
    {
      key: "fr",
      label: "Front_Right",
      rootPos: [0.056, 0.014, 0.092],
      tipLocal: [0.22, 0.024, 0.165],
      pitchSign: 1,
      hasFrontLandingStrut: true,
    },
    {
      key: "fl",
      label: "Front_Left",
      rootPos: [-0.056, 0.014, 0.092],
      tipLocal: [-0.22, 0.024, 0.165],
      pitchSign: -1,
      hasFrontLandingStrut: true,
    },
    {
      key: "rr",
      label: "Rear_Right",
      rootPos: [0.05, -0.008, -0.088],
      tipLocal: [0.205, 0.012, -0.165],
      pitchSign: -1,
      hasFrontLandingStrut: false,
    },
    {
      key: "rl",
      label: "Rear_Left",
      rootPos: [-0.05, -0.008, -0.088],
      tipLocal: [-0.205, 0.012, -0.165],
      pitchSign: 1,
      hasFrontLandingStrut: false,
    },
  ];

  for (const arm of armConfigs) {
    const midX = arm.tipLocal[0] * 0.55;
    const midY = arm.tipLocal[1] * 0.45;
    const midZ = arm.tipLocal[2] * 0.55;

    components.push(
      // Swept aerodynamic carbon boom rooted inside fuselage shoulder
      comp(
        `arm_${arm.key}`,
        `Arm_${arm.label}`,
        "aerodynamic_arm",
        "carbon_arm",
        arm.rootPos,
        [0, 0, 0],
        {
          radiusTop: 0.011,
          radiusBottom: 0.018,
          segments: 20,
          curvePoints: [
            [0, 0, 0],
            [midX, midY, midZ],
            arm.tipLocal,
          ],
        },
        { parentId: "fuselage_main", role: "secondary", semanticRole: "arm" }
      ),
      // Motor Mount & Brushless Bell Housing seated flush at exact arm tip
      comp(
        `motor_${arm.key}`,
        `Motor_Housing_${arm.label}`,
        "hollow_cylinder",
        "motor_alloy",
        [arm.tipLocal[0], arm.tipLocal[1] + 0.018, arm.tipLocal[2]],
        [0, 0, 0],
        { radius: 0.024, innerRadius: 0.013, height: 0.032, segments: 24 },
        { parentId: `arm_${arm.key}`, role: "secondary", semanticRole: "motor" }
      ),
      // Motor Inner Stator Core
      comp(
        `stator_${arm.key}`,
        `Motor_Core_${arm.label}`,
        "cylinder",
        "carbon_arm",
        [0, 0.002, 0],
        [0, 0, 0],
        { radiusTop: 0.014, radiusBottom: 0.014, height: 0.026, segments: 18 },
        { parentId: `motor_${arm.key}`, role: "fastener", semanticRole: "motor" }
      ),
      // Opposing-Pitch Twin-Blade Propeller Assembly mounted on motor shaft
      comp(
        `prop_${arm.key}`,
        `Propeller_${arm.label}_${arm.pitchSign > 0 ? "CW" : "CCW"}`,
        "airfoil_blade",
        "rotor_blade",
        [0, 0.024, 0],
        [0, arm.pitchSign > 0 ? 28 : -32, 0],
        {
          radius: 0.145,
          width: 0.028,
          height: 0.007,
          bladeCount: 2,
          pitchSign: arm.pitchSign,
          segments: 20,
        },
        { parentId: `motor_${arm.key}`, role: "secondary", semanticRole: "propeller" }
      )
    );

    if (arm.hasFrontLandingStrut) {
      // Front landing leg extending downward from front motor pod to match rear skid ground contact y = 0
      const legHeight = bodyY + arm.rootPos[1] + arm.tipLocal[1] - 0.008;
      components.push(
        comp(
          `landing_strut_${arm.key}`,
          `Landing_Leg_${arm.label}`,
          "tube",
          "rubber_grip",
          [0, -0.016, 0],
          [0, 0, 0],
          {
            tubeRadius: 0.009,
            segments: 14,
            curvePoints: [
              [0, 0, 0],
              [0, -legHeight * 0.55, 0.005],
              [0, -legHeight, 0],
            ],
          },
          { parentId: `motor_${arm.key}`, role: "secondary", semanticRole: "landing_gear" }
        )
      );
    }
  }

  return {
    title: "DJI-Style Quadcopter Drone",
    category: "drone",
    objectCategory: "quadcopter_drone",
    summary: "Horizontally streamlined quadcopter drone with central fuselage, 4 X-arms, 4 brushless motors, 2 CW + 2 CCW opposing propellers, camera gimbal, battery bay, and landing supports.",
    overallDimensions: { width: 0.62, height: 0.24, depth: 0.58 },
    materials,
    components,
    preferredPipeline: pipeline,
    routingRationale: "Synthesized using DJI-style quadcopter anatomical template with X-arms, opposing pitched airfoil propellers, hollow motor bells, and underslung gimbal.",
  };
}

function buildAstronomicalTelescopeTemplate(
  prompt: string,
  pipeline: AstraPipelineMethod
): ProceduralAssemblyBlueprint {
  const tubeHex = inferColorFromPrompt(prompt, "#e2e8f0");
  const brassWanted = /brass|gold/i.test(prompt);
  const mountHex = brassWanted ? "#b88a34" : "#2e3642";

  const materials: ProceduralMaterialSpec[] = [
    makeMat("ota_paint", "Optical Tube Enamel", tubeHex, 0.22, 0.45, "painted_metal", { clearcoat: 0.7 }),
    makeMat("eq_alloy", "Equatorial Mount Alloy", mountHex, 0.3, 0.85, "brushed_metal"),
    makeMat("dark_anodized", "Anodized Trim & Knobs", "#1e242c", 0.38, 0.6, "knurled"),
    makeMat("tripod_steel", "Tubular Steel Tripod", "#8e99a6", 0.26, 0.88, "brushed_metal"),
    makeMat("optic_glass", "Multi-Coated Objective Lens", "#1d4ed8", 0.05, 0.12, "glass_optic", { opacity: 0.42 }),
  ];

  const hubY = 0.88;
  const components: ProceduralComponentSpec[] = [
    // Tripod Collar Hub at apex
    comp(
      "tripod_hub",
      "Tripod_Apex_Hub",
      "cylinder",
      "eq_alloy",
      [0, hubY, 0],
      [0, 0, 0],
      { radiusTop: 0.085, radiusBottom: 0.095, height: 0.075, segments: 24 },
      { role: "secondary", semanticRole: "mount" }
    ),
    // Accessory Spreader Plate halfway down legs
    comp(
      "spreader_tray",
      "Tripod_Accessory_Tray",
      "hollow_cylinder",
      "dark_anodized",
      [0, 0.44, 0],
      [0, 0, 0],
      { radius: 0.145, innerRadius: 0.03, height: 0.024, segments: 18 },
      { role: "accent", semanticRole: "tripod" }
    ),
  ];

  // 3 Spread Adjustable Tripod Legs reaching cleanly from hubY down to y=0
  for (let i = 0; i < 3; i++) {
    const ang = (i * Math.PI * 2) / 3;
    const topR = 0.075;
    const footR = 0.46;
    const tx = Math.cos(ang) * topR;
    const tz = Math.sin(ang) * topR;
    const fx = Math.cos(ang) * footR;
    const fz = Math.sin(ang) * footR;
    components.push(
      comp(
        `tripod_leg_${i + 1}`,
        `Tripod_Leg_${i + 1}`,
        "tube",
        "tripod_steel",
        [0, 0, 0],
        [0, 0, 0],
        {
          tubeRadius: 0.022,
          segments: 16,
          curvePoints: [
            [tx, hubY - 0.01, tz],
            [(tx + fx) * 0.5, hubY * 0.48, (tz + fz) * 0.5],
            [fx, 0.015, fz],
          ],
        },
        { role: "secondary", semanticRole: "tripod" }
      ),
      comp(
        `tripod_foot_${i + 1}`,
        `Tripod_Foot_Pad_${i + 1}`,
        "cone",
        "dark_anodized",
        [fx, 0.02, fz],
        [180, 0, 0],
        { radius: 0.032, height: 0.04, segments: 16 },
        { role: "accent", semanticRole: "tripod" }
      )
    );
  }

  // Equatorial Mount Head (mounted on tripod hub)
  components.push(
    comp(
      "eq_mount_head",
      "Equatorial_Mount_Head",
      "gimbal_yoke",
      "eq_alloy",
      [0, 0.11, 0],
      [25, 0, 0],
      { width: 0.14, height: 0.17, depth: 0.11, tubeRadius: 0.024 },
      { parentId: "tripod_hub", role: "secondary", semanticRole: "mount" }
    ),
    // Counterweight Shaft & Counterweight
    comp(
      "counterweight_rod",
      "Equatorial_Counterweight_Shaft",
      "cylinder",
      "tripod_steel",
      [0, -0.14, -0.05],
      [35, 0, 0],
      { radiusTop: 0.012, radiusBottom: 0.012, height: 0.34, segments: 16 },
      { parentId: "eq_mount_head", role: "accent", semanticRole: "mount" }
    ),
    comp(
      "counterweight_disc",
      "Equatorial_Counterweight_Mass",
      "cylinder",
      "dark_anodized",
      [0, -0.11, 0],
      [0, 0, 0],
      { radiusTop: 0.075, radiusBottom: 0.075, height: 0.06, segments: 24 },
      { parentId: "counterweight_rod", role: "secondary", semanticRole: "mount" }
    ),
    // Dovetail Cradle Bar
    comp(
      "dovetail_bar",
      "Dovetail_Mounting_Bar",
      "beveled_panel",
      "dark_anodized",
      [0, 0.105, 0],
      [-32, 0, 0],
      { width: 0.065, height: 0.028, depth: 0.36, bevel: 0.006 },
      { parentId: "eq_mount_head", role: "secondary", semanticRole: "rings" }
    ),
    // Optical Tube Assembly (Main Hollow Cylinder along Z, inclined inside dovetail!)
    comp(
      "optical_tube",
      "Optical_Main_Tube",
      "hollow_cylinder",
      "ota_paint",
      [0, 0.105, 0.04],
      [90, 0, 0],
      { radius: 0.088, innerRadius: 0.078, height: 0.92, segments: 32 },
      { parentId: "dovetail_bar", role: "primary", semanticRole: "optical_tube" }
    ),
    // Twin Mounting Rings clasping optical tube
    comp(
      "mount_ring_front",
      "Mounting_Ring_Front",
      "torus",
      "eq_alloy",
      [0, 0.14, 0],
      [90, 0, 0],
      { radius: 0.094, tubeRadius: 0.014, segments: 28 },
      { parentId: "optical_tube", role: "secondary", semanticRole: "rings" }
    ),
    comp(
      "mount_ring_rear",
      "Mounting_Ring_Rear",
      "torus",
      "eq_alloy",
      [0, -0.14, 0],
      [90, 0, 0],
      { radius: 0.094, tubeRadius: 0.014, segments: 28 },
      { parentId: "optical_tube", role: "secondary", semanticRole: "rings" }
    ),
    // Front Dew Shield Hood & Multi-coated Objective Glass Lens (+Y in optical_tube local space since X-rotated 90deg -> +Z world!)
    comp(
      "dew_shield",
      "Optical_Dew_Shield",
      "hollow_cylinder",
      "ota_paint",
      [0, 0.52, 0],
      [0, 0, 0],
      { radius: 0.102, innerRadius: 0.091, height: 0.22, segments: 32 },
      { parentId: "optical_tube", role: "secondary", semanticRole: "lens" }
    ),
    comp(
      "objective_lens",
      "Objective_Glass_Lens",
      "cylinder",
      "optic_glass",
      [0, 0.45, 0],
      [0, 0, 0],
      { radiusTop: 0.084, radiusBottom: 0.084, height: 0.018, segments: 32 },
      { parentId: "optical_tube", role: "accent", semanticRole: "lens" }
    ),
    // Rear Focuser Housing + Diagonal + Eyepiece + Dual Focus Knobs
    comp(
      "focuser_housing",
      "Rack_Pinion_Focuser",
      "hollow_cylinder",
      "dark_anodized",
      [0, -0.5, 0],
      [0, 0, 0],
      { radius: 0.056, innerRadius: 0.036, height: 0.14, segments: 24 },
      { parentId: "optical_tube", role: "secondary", semanticRole: "eyepiece" }
    ),
    comp(
      "eyepiece_barrel",
      "Eyepiece_Diagonal_Assembly",
      "lathe",
      "eq_alloy",
      [0, -0.09, -0.04],
      [60, 0, 0],
      {
        segments: 24,
        profilePoints: [
          [0.002, -0.08],
          [0.022, -0.08],
          [0.022, -0.02],
          [0.03, 0.02],
          [0.026, 0.06],
          [0.016, 0.09],
          [0.002, 0.09],
        ],
      },
      { parentId: "focuser_housing", role: "secondary", semanticRole: "eyepiece" }
    ),
    comp(
      "focus_knob_L",
      "Focus_Knob_Left",
      "cylinder",
      "dark_anodized",
      [-0.072, -0.01, 0],
      [0, 0, 90],
      { radiusTop: 0.026, radiusBottom: 0.026, height: 0.028, segments: 20 },
      { parentId: "focuser_housing", role: "accent", semanticRole: "focus_knobs" }
    ),
    comp(
      "focus_knob_R",
      "Focus_Knob_Right",
      "cylinder",
      "dark_anodized",
      [0.072, -0.01, 0],
      [0, 0, 90],
      { radiusTop: 0.026, radiusBottom: 0.026, height: 0.028, segments: 20 },
      { parentId: "focuser_housing", role: "accent", semanticRole: "focus_knobs" }
    ),
    // Optical Finderscope mounted on side ring
    comp(
      "finderscope",
      "Optical_Finderscope",
      "hollow_cylinder",
      "dark_anodized",
      [0.105, -0.24, -0.08],
      [0, 0, 0],
      { radius: 0.022, innerRadius: 0.017, height: 0.24, segments: 20 },
      { parentId: "optical_tube", role: "accent", semanticRole: "lens" }
    )
  );

  return {
    title: "Equatorial Astronomical Telescope",
    category: "telescope",
    objectCategory: "astronomical_telescope",
    summary: "Precision refractor telescope with hollow optical barrel, dew shield, objective glass lens, focuser, eyepiece, dual focus knobs, mounting rings, equatorial head, counterweight, finderscope, and 3-leg steel tripod.",
    overallDimensions: { width: 0.92, height: 1.48, depth: 1.05 },
    materials,
    components,
    preferredPipeline: pipeline,
    routingRationale: "Built from precision optical telescope template with parent-child articulated equatorial mount and hollow refractor tube.",
  };
}

function buildCarVehicleTemplate(
  prompt: string,
  pipeline: AstraPipelineMethod
): ProceduralAssemblyBlueprint {
  const isMotorcycle = /\b(motorcycle|motorbike|chopper|scooter)\b/.test(prompt.toLowerCase());
  const paintHex = inferColorFromPrompt(prompt, "#c81e2b");

  if (isMotorcycle) {
    const materials: ProceduralMaterialSpec[] = [
      makeMat("tank_paint", "Metallic Paint", paintHex, 0.14, 0.72, "car_paint_clearcoat", { clearcoat: 1.0 }),
      makeMat("frame_steel", "Chrome & Steel Frame", "#9aa4b2", 0.22, 0.92, "brushed_metal"),
      makeMat("tire_rubber", "Sport Tire Rubber", "#16181d", 0.84, 0.05, "rubber_tread"),
      makeMat("seat_leather", "Saddle Leather", "#241d19", 0.68, 0.05, "leather"),
      makeMat("headlight_glass", "Headlight Optic", "#e0f2fe", 0.06, 0.1, "glass_optic", {
        emissiveHex: "#fef08a",
        emissiveIntensity: 1.3,
      }),
    ];
    const components: ProceduralComponentSpec[] = [
      comp("chassis_frame", "Tubular_Chassis_Frame", "beveled_panel", "frame_steel", [0, 0.5, 0], [0, 0, 0], { width: 0.26, height: 0.28, depth: 1.05, bevel: 0.03 }, { role: "primary", semanticRole: "body" }),
      comp("fuel_tank", "Sculpted_Fuel_Tank", "loft", "tank_paint", [0, 0.22, 0.18], [0, 0, 0], {
        segments: 20,
        loftSections: [
          { z: -0.22, width: 0.18, height: 0.14, bevelRatio: 0.45 },
          { z: 0.0, width: 0.34, height: 0.22, bevelRatio: 0.48 },
          { z: 0.22, width: 0.24, height: 0.16, bevelRatio: 0.46 },
        ],
      }, { parentId: "chassis_frame", role: "secondary", semanticRole: "body" }),
      comp("rider_seat", "Saddle_Seat", "beveled_panel", "seat_leather", [0, 0.18, -0.24], [8, 0, 0], { width: 0.28, height: 0.09, depth: 0.45, bevel: 0.025 }, { parentId: "chassis_frame", role: "secondary", semanticRole: "interior" }),
      comp("wheel_front", "Front_Wheel_Tire", "torus", "tire_rubber", [0, 0.32, 0.72], [0, 90, 0], { radius: 0.25, tubeRadius: 0.075, segments: 28 }, { role: "secondary", semanticRole: "wheel" }),
      comp("wheel_rear", "Rear_Wheel_Tire", "torus", "tire_rubber", [0, 0.32, -0.7], [0, 90, 0], { radius: 0.25, tubeRadius: 0.09, segments: 28 }, { role: "secondary", semanticRole: "wheel" }),
      comp("front_fork", "Front_Suspension_Fork", "tube", "frame_steel", [0, 0.56, 0.52], [0, 0, 0], { tubeRadius: 0.026, curvePoints: [[0, 0.26, -0.14], [0, 0, 0], [0, -0.24, 0.2]] }, { role: "secondary", semanticRole: "body" }),
      comp("handlebars", "Handlebars_Grip", "tube", "frame_steel", [0, 0.3, -0.1], [0, 0, 0], { tubeRadius: 0.018, curvePoints: [[-0.36, 0, -0.08], [0, 0.03, 0], [0.36, 0, -0.08]] }, { parentId: "front_fork", role: "accent", semanticRole: "interior" }),
      comp("headlight", "Front_Headlight_Lamp", "sphere", "headlight_glass", [0, 0.18, 0.12], [0, 0, 0], { radius: 0.085, segments: 20 }, { parentId: "front_fork", role: "accent", semanticRole: "light" }),
    ];
    return {
      title: "Sport Motorcycle",
      category: "motorcycle",
      objectCategory: "car_vehicle",
      summary: "Streamlined sport motorcycle with tubular frame, sculpted tank, saddle, front fork, handlebars, headlight, and front/rear tires.",
      overallDimensions: { width: 0.75, height: 1.05, depth: 2.05 },
      materials,
      components,
      preferredPipeline: pipeline,
      routingRationale: "Motorcycle template selected with ground-aligned tires and articulated steering fork.",
    };
  }

  // Realistic Sports Car Template (aerodynamic loft body, 4 wheels, headlights, windows, doors, interior)
  const materials: ProceduralMaterialSpec[] = [
    makeMat("car_paint", "Automotive Metallic Clearcoat", paintHex, 0.12, 0.78, "car_paint_clearcoat", { clearcoat: 1.0 }),
    makeMat("carbon_trim", "Carbon Splitter & Trim", "#1f232b", 0.34, 0.28, "carbon_weave"),
    makeMat("tire_rubber", "Performance Tire Rubber", "#14161a", 0.88, 0.04, "rubber_tread"),
    makeMat("alloy_rim", "Forged Alloy Rim", "#c5cdd6", 0.18, 0.94, "brushed_metal"),
    makeMat("cabin_glass", "Tinted Windshield Glass", "#1e3a5f", 0.06, 0.15, "glass_optic", { opacity: 0.38, clearcoat: 1.0 }),
    makeMat("interior_leather", "Interior Bucket Seat Leather", "#2b2523", 0.65, 0.06, "leather"),
    makeMat("headlight_led", "LED Headlight Matrix", "#f8fafc", 0.1, 0.1, "glass_optic", {
      emissiveHex: "#e0f2fe",
      emissiveIntensity: 1.5,
    }),
    makeMat("taillight_led", "LED Tail Light Bar", "#ef4444", 0.15, 0.1, "glass_optic", {
      emissiveHex: "#ef4444",
      emissiveIntensity: 1.35,
    }),
  ];

  const wheelR = 0.29;
  const bodyBaseY = 0.34;
  const components: ProceduralComponentSpec[] = [
    // Lower Aerodynamic Body Chassis (Lofted from rear diffuser to low front nose)
    comp(
      "car_body_shell",
      "Aerodynamic_Body_Shell",
      "loft",
      "car_paint",
      [0, bodyBaseY, 0],
      [0, 0, 0],
      {
        segments: 28,
        loftSections: [
          { z: -1.68, y: 0.08, width: 1.38, height: 0.36, bevelRatio: 0.35 },
          { z: -1.12, y: 0.08, width: 1.54, height: 0.42, bevelRatio: 0.38 },
          { z: -0.15, y: 0.04, width: 1.48, height: 0.36, bevelRatio: 0.36 },
          { z: 0.95, y: 0.05, width: 1.52, height: 0.38, bevelRatio: 0.4 },
          { z: 1.62, y: -0.02, width: 1.34, height: 0.24, bevelRatio: 0.45 },
          { z: 1.82, y: -0.06, width: 1.06, height: 0.14, bevelRatio: 0.48 },
        ],
      },
      { role: "primary", semanticRole: "body" }
    ),

    // Carbon Front Splitter & Rear Diffuser Skirts
    comp(
      "front_splitter",
      "Carbon_Front_Splitter",
      "beveled_panel",
      "carbon_trim",
      [0, -0.15, 1.72],
      [0, 0, 0],
      { width: 1.38, height: 0.05, depth: 0.28, bevel: 0.015 },
      { parentId: "car_body_shell", role: "accent", semanticRole: "body" }
    ),
    comp(
      "rear_wing_spoiler",
      "Rear_Aero_Spoiler",
      "beveled_panel",
      "carbon_trim",
      [0, 0.34, -1.56],
      [10, 0, 0],
      { width: 1.34, height: 0.045, depth: 0.22, bevel: 0.012 },
      { parentId: "car_body_shell", role: "accent", semanticRole: "body" }
    ),

    // Cabin Roof & Pillars + Tinted Glass Greenhouse (windshield + side windows + rear glass)
    comp(
      "cabin_roof_arch",
      "Cabin_Roof_Canopy",
      "loft",
      "car_paint",
      [0, 0.44, -0.18],
      [0, 0, 0],
      {
        segments: 20,
        loftSections: [
          { z: -0.78, y: -0.12, width: 1.12, height: 0.09, bevelRatio: 0.45 },
          { z: -0.32, y: 0.02, width: 1.16, height: 0.08, bevelRatio: 0.45 },
          { z: 0.18, y: 0.01, width: 1.12, height: 0.08, bevelRatio: 0.45 },
          { z: 0.55, y: -0.14, width: 1.06, height: 0.07, bevelRatio: 0.45 },
        ],
      },
      { parentId: "car_body_shell", role: "secondary", semanticRole: "body" }
    ),
    comp(
      "windshield_glass",
      "Front_Windshield_Window",
      "beveled_panel",
      "cabin_glass",
      [0, 0.31, 0.46],
      [-58, 0, 0],
      { width: 1.08, height: 0.035, depth: 0.54, bevel: 0.01 },
      { parentId: "car_body_shell", role: "secondary", semanticRole: "glass" }
    ),
    comp(
      "side_windows_glass",
      "Side_Cabin_Windows",
      "beveled_panel",
      "cabin_glass",
      [0, 0.3, -0.12],
      [0, 0, 0],
      { width: 1.14, height: 0.24, depth: 0.88, bevel: 0.02 },
      { parentId: "car_body_shell", role: "secondary", semanticRole: "glass" }
    ),

    // Left & Right Sculpted Door Panels + Wing Mirrors
    comp(
      "door_right",
      "Door_Panel_Right",
      "beveled_panel",
      "car_paint",
      [0.75, 0.06, -0.05],
      [0, 0, -5],
      { width: 0.07, height: 0.34, depth: 0.92, bevel: 0.02 },
      { parentId: "car_body_shell", role: "secondary", semanticRole: "door" }
    ),
    comp(
      "door_left",
      "Door_Panel_Left",
      "beveled_panel",
      "car_paint",
      [-0.75, 0.06, -0.05],
      [0, 0, 5],
      { width: 0.07, height: 0.34, depth: 0.92, bevel: 0.02 },
      { parentId: "car_body_shell", role: "secondary", semanticRole: "door" }
    ),

    // Detailed Cabin Interior (Visible through glass: 2 Bucket Seats, Dashboard, Steering Wheel)
    comp(
      "interior_seat_R",
      "Interior_Bucket_Seat_Right",
      "beveled_panel",
      "interior_leather",
      [0.27, 0.16, -0.12],
      [-14, 0, 0],
      { width: 0.34, height: 0.42, depth: 0.34, bevel: 0.03 },
      { parentId: "car_body_shell", role: "secondary", semanticRole: "interior" }
    ),
    comp(
      "interior_seat_L",
      "Interior_Bucket_Seat_Left",
      "beveled_panel",
      "interior_leather",
      [-0.27, 0.16, -0.12],
      [-14, 0, 0],
      { width: 0.34, height: 0.42, depth: 0.34, bevel: 0.03 },
      { parentId: "car_body_shell", role: "secondary", semanticRole: "interior" }
    ),
    comp(
      "interior_dashboard",
      "Interior_Dashboard",
      "beveled_panel",
      "carbon_trim",
      [0, 0.18, 0.36],
      [0, 0, 0],
      { width: 1.02, height: 0.16, depth: 0.24, bevel: 0.02 },
      { parentId: "car_body_shell", role: "accent", semanticRole: "interior" }
    ),
    comp(
      "interior_steering_wheel",
      "Interior_Steering_Wheel",
      "torus",
      "carbon_trim",
      [-0.27, 0.25, 0.21],
      [-22, 0, 0],
      { radius: 0.13, tubeRadius: 0.018, segments: 20 },
      { parentId: "car_body_shell", role: "accent", semanticRole: "interior" }
    ),

    // Headlights & Tail Lights
    comp(
      "headlight_R",
      "Headlight_Right",
      "beveled_panel",
      "headlight_led",
      [0.48, 0.03, 1.72],
      [12, 14, 0],
      { width: 0.24, height: 0.07, depth: 0.12, bevel: 0.015 },
      { parentId: "car_body_shell", role: "accent", semanticRole: "light" }
    ),
    comp(
      "headlight_L",
      "Headlight_Left",
      "beveled_panel",
      "headlight_led",
      [-0.48, 0.03, 1.72],
      [12, -14, 0],
      { width: 0.24, height: 0.07, depth: 0.12, bevel: 0.015 },
      { parentId: "car_body_shell", role: "accent", semanticRole: "light" }
    ),
    comp(
      "taillight_bar",
      "Tail_Light_Bar",
      "beveled_panel",
      "taillight_led",
      [0, 0.12, -1.68],
      [0, 0, 0],
      { width: 1.24, height: 0.055, depth: 0.06, bevel: 0.012 },
      { parentId: "car_body_shell", role: "accent", semanticRole: "light" }
    ),
  ];

  // Four Wheels + Forged Alloy Rims resting flush on y = 0
  const wheelPositions: Array<{ key: string; label: string; x: number; z: number }> = [
    { key: "fr", label: "Front_Right", x: 0.78, z: 1.08 },
    { key: "fl", label: "Front_Left", x: -0.78, z: 1.08 },
    { key: "rr", label: "Rear_Right", x: 0.8, z: -1.08 },
    { key: "rl", label: "Rear_Left", x: -0.8, z: -1.08 },
  ];
  for (const w of wheelPositions) {
    components.push(
      comp(
        `wheel_${w.key}`,
        `Wheel_Tire_${w.label}`,
        "hollow_cylinder",
        "tire_rubber",
        [w.x, wheelR, w.z],
        [0, 0, 90],
        { radius: wheelR, innerRadius: wheelR * 0.62, height: 0.24, segments: 28 },
        { role: "secondary", semanticRole: "wheel" }
      ),
      comp(
        `rim_${w.key}`,
        `Alloy_Rim_${w.label}`,
        "gear",
        "alloy_rim",
        [0, 0, 0],
        [0, 0, 0],
        { radius: wheelR * 0.64, innerRadius: 0.04, teeth: 10, height: 0.14 },
        { parentId: `wheel_${w.key}`, role: "accent", semanticRole: "wheel" }
      )
    );
  }

  return {
    title: "Aerodynamic Sports Car",
    category: "car",
    objectCategory: "car_vehicle",
    summary: "Sports coupe with lofted aerodynamic bodywork, 4 wheels & alloy rims at y=0, windshield & cabin glass, doors, LED headlights/taillights, rear spoiler, and detailed interior.",
    overallDimensions: { width: 1.84, height: 1.18, depth: 3.65 },
    materials,
    components,
    preferredPipeline: pipeline,
    routingRationale: "Sports car template constructed with multi-station aerodynamic loft body, hollow tires + alloy rims, tinted cabin glass, and interior bucket seats.",
  };
}

function buildRobotTemplate(
  prompt: string,
  pipeline: AstraPipelineMethod
): ProceduralAssemblyBlueprint {
  const armorHex = inferColorFromPrompt(prompt, "#9aa5b4");
  const materials: ProceduralMaterialSpec[] = [
    makeMat("armor_plate", "Titanium Armor Alloy", armorHex, 0.25, 0.88, "brushed_metal"),
    makeMat("joint_dark", "Articulated Carbon Joint", "#252b34", 0.45, 0.65, "anodized"),
    makeMat("visor_glow", "Optic Sensor Visor", "#0ea5e9", 0.1, 0.2, "glass_optic", {
      emissiveHex: "#38bdf8",
      emissiveIntensity: 1.4,
    }),
  ];

  const components: ProceduralComponentSpec[] = [
    comp("pelvis", "Pelvis_Hip_Core", "beveled_panel", "joint_dark", [0, 0.88, 0], [0, 0, 0], { width: 0.34, height: 0.14, depth: 0.24, bevel: 0.025 }, { role: "secondary", semanticRole: "torso" }),
    comp("torso", "Armored_Torso_Chest", "loft", "armor_plate", [0, 0.24, 0], [0, 0, 0], {
      segments: 20,
      loftSections: [
        { z: -0.12, y: -0.16, width: 0.34, height: 0.16, bevelRatio: 0.38 },
        { z: 0.0, y: 0.02, width: 0.48, height: 0.26, bevelRatio: 0.35 },
        { z: 0.04, y: 0.16, width: 0.46, height: 0.22, bevelRatio: 0.38 },
      ],
    }, { parentId: "pelvis", role: "primary", semanticRole: "torso" }),
    comp("chest_core", "Reactor_Chest_Core", "cylinder", "visor_glow", [0, 0.04, 0.135], [90, 0, 0], { radius: 0.055, height: 0.025, segments: 24 }, { parentId: "torso", role: "accent", semanticRole: "torso" }),
    comp("neck_joint", "Neck_Actuator", "cylinder", "joint_dark", [0, 0.21, 0], [0, 0, 0], { radius: 0.058, height: 0.09, segments: 18 }, { parentId: "torso", role: "accent", semanticRole: "head" }),
    comp("head_unit", "Robot_Head_Chassis", "subdivided_hull", "armor_plate", [0, 0.11, 0.01], [0, 0, 0], { width: 0.2, height: 0.22, depth: 0.23, bevel: 0.04 }, { parentId: "neck_joint", role: "secondary", semanticRole: "head" }),
    comp("visor_strip", "Head_Sensor_Visor", "beveled_panel", "visor_glow", [0, 0.015, 0.11], [0, 0, 0], { width: 0.15, height: 0.045, depth: 0.03, bevel: 0.008 }, { parentId: "head_unit", role: "accent", semanticRole: "head" }),
  ];

  for (const side of [
    { key: "R", label: "Right", sign: 1 },
    { key: "L", label: "Left", sign: -1 },
  ]) {
    components.push(
      // Articulated Arm: Shoulder -> Upper Arm -> Elbow Joint -> Forearm -> Mechanical Hand + Grippers
      comp(`shoulder_${side.key}`, `Shoulder_Joint_${side.label}`, "sphere", "joint_dark", [side.sign * 0.28, 0.12, 0], [0, 0, 0], { radius: 0.075 }, { parentId: "torso", role: "secondary", semanticRole: "arm" }),
      comp(`upper_arm_${side.key}`, `Upper_Arm_${side.label}`, "capsule", "armor_plate", [side.sign * 0.02, -0.15, 0], [0, 0, side.sign * -6], { radius: 0.055, height: 0.19 }, { parentId: `shoulder_${side.key}`, role: "secondary", semanticRole: "arm" }),
      comp(`elbow_${side.key}`, `Elbow_Joint_${side.label}`, "cylinder", "joint_dark", [0, -0.15, 0], [0, 0, 90], { radius: 0.05, height: 0.08 }, { parentId: `upper_arm_${side.key}`, role: "accent", semanticRole: "arm" }),
      comp(`forearm_${side.key}`, `Forearm_${side.label}`, "beveled_panel", "armor_plate", [0, -0.15, 0.02], [-10, 0, 0], { width: 0.095, height: 0.22, depth: 0.1, bevel: 0.02 }, { parentId: `elbow_${side.key}`, role: "secondary", semanticRole: "arm" }),
      comp(`hand_${side.key}`, `Mechanical_Hand_${side.label}`, "beveled_panel", "joint_dark", [0, -0.14, 0.01], [0, 0, 0], { width: 0.075, height: 0.09, depth: 0.09, bevel: 0.015 }, { parentId: `forearm_${side.key}`, role: "secondary", semanticRole: "hand" }),
      comp(`fingers_${side.key}`, `Mechanical_Fingers_${side.label}`, "gear", "armor_plate", [0, -0.055, 0.015], [90, 0, 0], { radius: 0.042, innerRadius: 0.01, teeth: 8, height: 0.045 }, { parentId: `hand_${side.key}`, role: "accent", semanticRole: "hand" }),

      // Articulated Leg: Hip -> Thigh -> Knee Joint -> Shin -> Foot touching y = 0
      comp(`hip_${side.key}`, `Hip_Joint_${side.label}`, "sphere", "joint_dark", [side.sign * 0.13, -0.06, 0], [0, 0, 0], { radius: 0.07 }, { parentId: "pelvis", role: "secondary", semanticRole: "leg" }),
      comp(`thigh_${side.key}`, `Thigh_Leg_${side.label}`, "capsule", "armor_plate", [0, -0.19, 0], [0, 0, 0], { radius: 0.072, height: 0.24 }, { parentId: `hip_${side.key}`, role: "secondary", semanticRole: "leg" }),
      comp(`knee_${side.key}`, `Knee_Joint_${side.label}`, "cylinder", "joint_dark", [0, -0.2, 0.01], [0, 0, 90], { radius: 0.062, height: 0.1 }, { parentId: `thigh_${side.key}`, role: "accent", semanticRole: "leg" }),
      comp(`shin_${side.key}`, `Shin_Leg_${side.label}`, "beveled_panel", "armor_plate", [0, -0.2, -0.01], [0, 0, 0], { width: 0.125, height: 0.34, depth: 0.14, bevel: 0.025 }, { parentId: `knee_${side.key}`, role: "secondary", semanticRole: "leg" }),
      comp(`foot_${side.key}`, `Articulated_Foot_${side.label}`, "beveled_panel", "joint_dark", [0, -0.19, 0.045], [0, 0, 0], { width: 0.14, height: 0.07, depth: 0.24, bevel: 0.018 }, { parentId: `shin_${side.key}`, role: "secondary", semanticRole: "foot" })
    );
  }

  return {
    title: "Articulated Humanoid Robot",
    category: "robot",
    objectCategory: "robot",
    summary: "Articulated humanoid robot with sensor visor head, armored chest reactor torso, shoulder/elbow/wrist joints, mechanical hands, hip/knee joints, and articulated feet.",
    overallDimensions: { width: 0.78, height: 1.56, depth: 0.42 },
    materials,
    components,
    preferredPipeline: pipeline,
    routingRationale: "Constructed via articulated humanoid robot template with hierarchical joints and ground-aligned feet.",
  };
}

function buildHumanCharacterTemplate(prompt: string, pipeline: AstraPipelineMethod): ProceduralAssemblyBlueprint {
  const suitHex = inferColorFromPrompt(prompt, "#475569");
  const isAstronaut = /astronaut|space/i.test(prompt);
  const materials: ProceduralMaterialSpec[] = [
    makeMat("garment_mat", isAstronaut ? "EVA Space Suit" : "Tailored Garment", isAstronaut ? "#e2e8f0" : suitHex, 0.65, 0.08, "fabric"),
    makeMat("skin_mat", "Character Skin / Visor", isAstronaut ? "#d97706" : "#d8a98a", isAstronaut ? 0.12 : 0.58, isAstronaut ? 0.85 : 0.02, isAstronaut ? "glass_optic" : "matte_ceramic"),
    makeMat("boot_mat", "Leather / Boot Trim", "#292524", 0.55, 0.12, "leather"),
  ];
  const components: ProceduralComponentSpec[] = [
    comp("pelvis", "Pelvis_Hips", "beveled_panel", "garment_mat", [0, 0.88, 0], [0, 0, 0], { width: 0.3, height: 0.14, depth: 0.22, bevel: 0.04 }, { role: "secondary", semanticRole: "torso" }),
    comp("torso", "Sculpted_Torso", "loft", "garment_mat", [0, 0.25, 0], [0, 0, 0], {
      segments: 20,
      loftSections: [
        { z: 0, y: -0.17, width: 0.29, height: 0.19, bevelRatio: 0.46 },
        { z: 0, y: 0.04, width: 0.39, height: 0.23, bevelRatio: 0.46 },
        { z: 0, y: 0.18, width: 0.36, height: 0.2, bevelRatio: 0.46 },
      ],
    }, { parentId: "pelvis", role: "primary", semanticRole: "torso" }),
    comp("head", isAstronaut ? "Helmet_Head" : "Character_Head", "sphere", isAstronaut ? "garment_mat" : "skin_mat", [0, 0.3, 0], [0, 0, 0], { radius: isAstronaut ? 0.14 : 0.11 }, { parentId: "torso", role: "secondary", semanticRole: "head" }),
    ...(isAstronaut
      ? [comp("helmet_visor", "Gold_Visor", "sphere", "skin_mat", [0, 0, 0.035], [0, 0, 0], { radius: 0.12 }, { parentId: "head", role: "accent", semanticRole: "head" })]
      : []),
  ];
  for (const s of [{ k: "R", x: 1 }, { k: "L", x: -1 }]) {
    components.push(
      comp(`upper_arm_${s.k}`, `Upper_Arm_${s.k}`, "capsule", "garment_mat", [s.x * 0.25, 0.02, 0], [0, 0, s.x * -8], { radius: 0.055, height: 0.22 }, { parentId: "torso", role: "secondary", semanticRole: "arm" }),
      comp(`forearm_${s.k}`, `Forearm_${s.k}`, "capsule", "garment_mat", [0, -0.22, 0.02], [-10, 0, 0], { radius: 0.048, height: 0.2 }, { parentId: `upper_arm_${s.k}`, role: "secondary", semanticRole: "arm" }),
      comp(`hand_${s.k}`, `Hand_${s.k}`, "sphere", isAstronaut ? "boot_mat" : "skin_mat", [0, -0.14, 0], [0, 0, 0], { radius: 0.045 }, { parentId: `forearm_${s.k}`, role: "accent", semanticRole: "hand" }),
      comp(`thigh_${s.k}`, `Thigh_${s.k}`, "capsule", "garment_mat", [s.x * 0.1, -0.2, 0], [0, 0, 0], { radius: 0.07, height: 0.28 }, { parentId: "pelvis", role: "secondary", semanticRole: "leg" }),
      comp(`shin_${s.k}`, `Shin_${s.k}`, "capsule", "garment_mat", [0, -0.34, 0], [0, 0, 0], { radius: 0.058, height: 0.28 }, { parentId: `thigh_${s.k}`, role: "secondary", semanticRole: "leg" }),
      comp(`boot_${s.k}`, `Boot_Foot_${s.k}`, "beveled_panel", "boot_mat", [0, -0.2, 0.045], [0, 0, 0], { width: 0.11, height: 0.075, depth: 0.22, bevel: 0.022 }, { parentId: `shin_${s.k}`, role: "secondary", semanticRole: "foot" })
    );
  }
  return {
    title: isAstronaut ? "Astronaut Character" : "Humanoid Character",
    category: "character",
    objectCategory: "human_character",
    summary: "Proportioned humanoid figure with sculpted torso, head, articulated arms/hands, legs, and boots resting on ground.",
    overallDimensions: { width: 0.65, height: 1.62, depth: 0.36 },
    materials,
    components,
    preferredPipeline: pipeline,
    routingRationale: "Humanoid character template with anatomical parent-child limbs.",
  };
}

function buildFixedWingAircraftTemplate(prompt: string, pipeline: AstraPipelineMethod): ProceduralAssemblyBlueprint {
  const isStealth = /stealth|f-22|f-35|f22|f35|su-57|b-2|j-20/i.test(prompt);
  const hullHex = inferColorFromPrompt(prompt, isStealth ? "#5b6472" : "#94a3b8");
  const fuselageY = 0.56;
  const mainTireR = 0.11;
  const noseTireR = 0.085;

  const materials: ProceduralMaterialSpec[] = [
    makeMat("airframe_paint", "Tactical Aerospace Composite", hullHex, 0.34, 0.42, "painted_metal", { clearcoat: 0.35 }),
    makeMat("titanium_panel", "Titanium Structural Alloy", "#47515e", 0.26, 0.85, "brushed_metal"),
    makeMat("canopy_glass", "Tinted Fighter Canopy", isStealth ? "#d97706" : "#2563eb", 0.05, 0.15, "glass_optic", { opacity: 0.46, clearcoat: 1.0 }),
    makeMat("cockpit_interior", "Cockpit Matte Carbon", "#1c2128", 0.65, 0.2, "carbon_weave"),
    makeMat("exhaust_heat", "Inconel Afterburner Nozzle", "#333944", 0.28, 0.92, "brushed_metal", { emissiveHex: "#ea580c", emissiveIntensity: 0.14 }),
    makeMat("strut_alloy", "Oleo Chrome Steel", "#cbd5e1", 0.2, 0.94, "brushed_metal"),
    makeMat("tire_rubber", "Aircraft Tire Rubber", "#181b20", 0.86, 0.04, "rubber_tread"),
  ];

  const components: ProceduralComponentSpec[] = [
    // 1. Blended Twin-Engine Supersonic Fuselage
    comp(
      "fuselage",
      "Blended_Fighter_Fuselage",
      "loft",
      "airframe_paint",
      [0, fuselageY, 0],
      [0, 0, 0],
      {
        segments: 32,
        loftSections: [
          { z: -1.65, y: 0.0, width: 0.52, height: 0.22, bevelRatio: 0.42 },
          { z: -0.95, y: 0.01, width: 0.6, height: 0.28, bevelRatio: 0.42 },
          { z: -0.15, y: 0.02, width: 0.68, height: 0.32, bevelRatio: 0.4 },
          { z: 0.72, y: 0.01, width: 0.46, height: 0.28, bevelRatio: 0.45 },
          { z: 1.38, y: -0.02, width: 0.28, height: 0.22, bevelRatio: 0.48 },
          { z: 1.88, y: -0.04, width: 0.09, height: 0.09, bevelRatio: 0.48 },
        ],
      },
      { role: "primary", semanticRole: "fuselage" }
    ),
    // 2. Pointed Radar Nose Cone & Pitot Probe
    comp(
      "nose_radome",
      "Radar_Nose_Radome",
      "cone",
      "titanium_panel",
      [0, -0.04, 2.04],
      [90, 0, 0],
      { radius: 0.055, height: 0.36, segments: 24 },
      { parentId: "fuselage", role: "secondary", semanticRole: "nose" }
    ),
    comp(
      "pitot_probe",
      "Nose_Pitot_Probe",
      "cylinder",
      "strut_alloy",
      [0, -0.04, 2.25],
      [90, 0, 0],
      { radiusTop: 0.004, radiusBottom: 0.008, height: 0.14, segments: 12 },
      { parentId: "fuselage", role: "fastener", semanticRole: "nose" }
    ),
    // 3. Dorsal Avionics Spine fairing
    comp(
      "dorsal_spine",
      "Dorsal_Avionics_Spine",
      "loft",
      "titanium_panel",
      [0, 0.125, -0.45],
      [0, 0, 0],
      {
        segments: 20,
        loftSections: [
          { z: -1.05, y: -0.02, width: 0.16, height: 0.08, bevelRatio: 0.45 },
          { z: -0.25, y: 0.01, width: 0.22, height: 0.11, bevelRatio: 0.45 },
          { z: 0.72, y: 0.02, width: 0.24, height: 0.11, bevelRatio: 0.45 },
        ],
      },
      { parentId: "fuselage", role: "secondary", semanticRole: "fuselage" }
    ),
    // 4. Cockpit Ejection Seat, HUD & Sculpted Teardrop Canopy Bubble + Frame
    comp(
      "cockpit_seat",
      "Cockpit_Ejection_Seat",
      "beveled_panel",
      "cockpit_interior",
      [0, 0.15, 0.88],
      [-14, 0, 0],
      { width: 0.13, height: 0.16, depth: 0.18, bevel: 0.015 },
      { parentId: "fuselage", role: "secondary", semanticRole: "cockpit" }
    ),
    comp(
      "cockpit_hud",
      "Cockpit_HUD_Combiner",
      "beveled_panel",
      "canopy_glass",
      [0, 0.19, 1.07],
      [-28, 0, 0],
      { width: 0.08, height: 0.06, depth: 0.02, bevel: 0.004 },
      { parentId: "fuselage", role: "accent", semanticRole: "cockpit" }
    ),
    comp(
      "cockpit_canopy",
      "Teardrop_Cockpit_Canopy",
      "canopy_bubble",
      "canopy_glass",
      [0, 0.125, 0.9],
      [0, 0, 0],
      { width: 0.27, height: 0.19, depth: 0.78, segments: 24 },
      { parentId: "fuselage", role: "secondary", semanticRole: "cockpit" }
    ),
    comp(
      "canopy_frame_bow",
      "Canopy_Frame_Arch",
      "torus",
      "titanium_panel",
      [0, 0.13, 1.02],
      [0, 0, 0],
      { radius: 0.122, tubeRadius: 0.012, segments: 20 },
      { parentId: "fuselage", role: "fastener", semanticRole: "cockpit", scale: [1.0, 1.15, 1.0] }
    ),
    // 5. Leading-Edge Root Extensions (LERX Strakes)
    comp(
      "lerx_strake_R",
      "LERX_Wing_Root_Right",
      "extrude",
      "airframe_paint",
      [0.24, 0.01, 0.56],
      [90, 0, 0],
      { depth: 0.035, bevel: 0.008, profilePoints: [[-0.08, -0.42], [0.14, -0.42], [0.06, 0.12], [-0.08, 0.44]] },
      { parentId: "fuselage", role: "secondary", semanticRole: "wing" }
    ),
    comp(
      "lerx_strake_L",
      "LERX_Wing_Root_Left",
      "extrude",
      "airframe_paint",
      [-0.24, 0.01, 0.56],
      [90, 180, 0],
      { depth: 0.035, bevel: 0.008, profilePoints: [[-0.08, -0.42], [0.14, -0.42], [0.06, 0.12], [-0.08, 0.44]] },
      { parentId: "fuselage", role: "secondary", semanticRole: "wing" }
    ),
    // 6. Cambered Swept Main Wings (Left & Right) + Flaps + Wingtip Pylons
    comp(
      "wing_R",
      "Swept_Main_Wing_Right",
      "swept_wing",
      "airframe_paint",
      [0.28, 0.01, -0.1],
      [0, 0, 0],
      { width: 1.24, depth: 1.16, innerRadius: 0.3, height: 0.072, trackLength: 0.74, dishDepth: -0.02, pitchSign: 1, segments: 18 },
      { parentId: "fuselage", role: "secondary", semanticRole: "wing" }
    ),
    comp(
      "wing_L",
      "Swept_Main_Wing_Left",
      "swept_wing",
      "airframe_paint",
      [-0.28, 0.01, -0.1],
      [0, 0, 0],
      { width: 1.24, depth: 1.16, innerRadius: 0.3, height: 0.072, trackLength: 0.74, dishDepth: -0.02, pitchSign: -1, segments: 18 },
      { parentId: "fuselage", role: "secondary", semanticRole: "wing" }
    ),
    comp(
      "wing_flap_R",
      "Trailing_Edge_Flap_Right",
      "beveled_panel",
      "titanium_panel",
      [0.72, -0.01, -0.78],
      [-5, -16, 0],
      { width: 0.58, height: 0.024, depth: 0.14, bevel: 0.006 },
      { parentId: "fuselage", role: "accent", semanticRole: "wing" }
    ),
    comp(
      "wing_flap_L",
      "Trailing_Edge_Flap_Left",
      "beveled_panel",
      "titanium_panel",
      [-0.72, -0.01, -0.78],
      [-5, 16, 0],
      { width: 0.58, height: 0.024, depth: 0.14, bevel: 0.006 },
      { parentId: "fuselage", role: "accent", semanticRole: "wing" }
    ),
    comp(
      "wingtip_rail_R",
      "Wingtip_Missile_Rail_Right",
      "beveled_panel",
      "titanium_panel",
      [1.51, -0.01, -0.84],
      [0, 0, 0],
      { width: 0.042, height: 0.048, depth: 0.5, bevel: 0.01 },
      { parentId: "fuselage", role: "accent", semanticRole: "wing" }
    ),
    comp(
      "wingtip_rail_L",
      "Wingtip_Missile_Rail_Left",
      "beveled_panel",
      "titanium_panel",
      [-1.51, -0.01, -0.84],
      [0, 0, 0],
      { width: 0.042, height: 0.048, depth: 0.5, bevel: 0.01 },
      { parentId: "fuselage", role: "accent", semanticRole: "wing" }
    ),
    // 7. Twin Side Supersonic Jet Intakes
    comp(
      "intake_R",
      "Side_Jet_Intake_Right",
      "jet_intake",
      "airframe_paint",
      [0.27, -0.05, 0.42],
      [0, 0, 0],
      { width: 0.22, height: 0.22, depth: 0.86, segments: 20 },
      { parentId: "fuselage", role: "secondary", semanticRole: "intake" }
    ),
    comp(
      "intake_L",
      "Side_Jet_Intake_Left",
      "jet_intake",
      "airframe_paint",
      [-0.27, -0.05, 0.42],
      [0, 0, 0],
      { width: 0.22, height: 0.22, depth: 0.86, segments: 20 },
      { parentId: "fuselage", role: "secondary", semanticRole: "intake" }
    ),
    // 8. Twin Canted Vertical Stabilizers & Swept Horizontal Stabilators
    comp(
      "tail_fin_R",
      "Canted_Vertical_Stabilizer_Right",
      "swept_wing",
      "airframe_paint",
      [0.24, 0.06, -1.28],
      [0, 0, 74],
      { width: 0.56, depth: 0.52, innerRadius: 0.18, height: 0.038, trackLength: 0.34, dishDepth: 0.0, pitchSign: 1, segments: 14 },
      { parentId: "fuselage", role: "secondary", semanticRole: "tail" }
    ),
    comp(
      "tail_fin_L",
      "Canted_Vertical_Stabilizer_Left",
      "swept_wing",
      "airframe_paint",
      [-0.24, 0.06, -1.28],
      [0, 0, -74],
      { width: 0.56, depth: 0.52, innerRadius: 0.18, height: 0.038, trackLength: 0.34, dishDepth: 0.0, pitchSign: -1, segments: 14 },
      { parentId: "fuselage", role: "secondary", semanticRole: "tail" }
    ),
    comp(
      "stabilator_R",
      "Horizontal_Stabilator_Right",
      "swept_wing",
      "airframe_paint",
      [0.24, 0.0, -1.42],
      [0, 0, 0],
      { width: 0.56, depth: 0.44, innerRadius: 0.14, height: 0.032, trackLength: 0.34, dishDepth: -0.02, pitchSign: 1, segments: 14 },
      { parentId: "fuselage", role: "secondary", semanticRole: "tail" }
    ),
    comp(
      "stabilator_L",
      "Horizontal_Stabilator_Left",
      "swept_wing",
      "airframe_paint",
      [-0.24, 0.0, -1.42],
      [0, 0, 0],
      { width: 0.56, depth: 0.44, innerRadius: 0.14, height: 0.032, trackLength: 0.34, dishDepth: -0.02, pitchSign: -1, segments: 14 },
      { parentId: "fuselage", role: "secondary", semanticRole: "tail" }
    ),
    // 9. Twin Variable-Geometry Afterburner Exhaust Nozzles
    comp(
      "nozzle_R",
      "Afterburner_Nozzle_Right",
      "afterburner_nozzle",
      "exhaust_heat",
      [0.16, 0.0, -1.72],
      [0, 0, 0],
      { radiusTop: 0.135, radiusBottom: 0.105, height: 0.28, teeth: 16, segments: 32 },
      { parentId: "fuselage", role: "secondary", semanticRole: "propulsion" }
    ),
    comp(
      "nozzle_L",
      "Afterburner_Nozzle_Left",
      "afterburner_nozzle",
      "exhaust_heat",
      [-0.16, 0.0, -1.72],
      [0, 0, 0],
      { radiusTop: 0.135, radiusBottom: 0.105, height: 0.28, teeth: 16, segments: 32 },
      { parentId: "fuselage", role: "secondary", semanticRole: "propulsion" }
    ),
    // 10. Tricycle Oleo Landing Gear + Treaded Rubber Wheels & Alloy Rims (flush at y = 0)
    comp(
      "nose_strut",
      "Nose_Oleo_Landing_Strut",
      "hydraulic_cylinder",
      "strut_alloy",
      [0, -0.26, 1.12],
      [0, 0, 0],
      { radius: 0.022, height: 0.44, segments: 16 },
      { parentId: "fuselage", role: "accent", semanticRole: "gear" }
    ),
    comp(
      "nose_tire",
      "Nose_Landing_Wheel_Tire",
      "treaded_tire",
      "tire_rubber",
      [0, -(fuselageY - noseTireR), 1.12],
      [0, 0, 90],
      { radius: noseTireR, innerRadius: noseTireR * 0.56, width: 0.055, lugCount: 12, lugHeight: 0.004, segments: 24 },
      { parentId: "fuselage", role: "secondary", semanticRole: "wheel", groundContact: true }
    ),
    comp(
      "nose_rim",
      "Nose_Wheel_Alloy_Rim",
      "wheel_rim",
      "strut_alloy",
      [0, 0, 0],
      [0, 0, 0],
      { radius: noseTireR * 0.58, width: 0.048, spokeCount: 6, dishDepth: 0.012, segments: 18 },
      { parentId: "nose_tire", role: "fastener", semanticRole: "wheel" }
    ),
    comp(
      "main_strut_R",
      "Main_Oleo_Strut_Right",
      "hydraulic_cylinder",
      "strut_alloy",
      [0.32, -0.24, -0.22],
      [0, 0, -6],
      { radius: 0.025, height: 0.42, segments: 16 },
      { parentId: "fuselage", role: "accent", semanticRole: "gear" }
    ),
    comp(
      "main_tire_R",
      "Main_Landing_Tire_Right",
      "treaded_tire",
      "tire_rubber",
      [0.35, -(fuselageY - mainTireR), -0.22],
      [0, 0, -90],
      { radius: mainTireR, innerRadius: mainTireR * 0.55, width: 0.078, lugCount: 14, lugHeight: 0.005, segments: 24 },
      { parentId: "fuselage", role: "secondary", semanticRole: "wheel", groundContact: true }
    ),
    comp(
      "main_rim_R",
      "Main_Wheel_Rim_Right",
      "wheel_rim",
      "strut_alloy",
      [0, 0, 0],
      [0, 0, 0],
      { radius: mainTireR * 0.57, width: 0.066, spokeCount: 6, dishDepth: 0.016, segments: 18 },
      { parentId: "main_tire_R", role: "fastener", semanticRole: "wheel" }
    ),
    comp(
      "main_strut_L",
      "Main_Oleo_Strut_Left",
      "hydraulic_cylinder",
      "strut_alloy",
      [-0.32, -0.24, -0.22],
      [0, 0, 6],
      { radius: 0.025, height: 0.42, segments: 16 },
      { parentId: "fuselage", role: "accent", semanticRole: "gear" }
    ),
    comp(
      "main_tire_L",
      "Main_Landing_Tire_Left",
      "treaded_tire",
      "tire_rubber",
      [-0.35, -(fuselageY - mainTireR), -0.22],
      [0, 0, 90],
      { radius: mainTireR, innerRadius: mainTireR * 0.55, width: 0.078, lugCount: 14, lugHeight: 0.005, segments: 24 },
      { parentId: "fuselage", role: "secondary", semanticRole: "wheel", groundContact: true }
    ),
    comp(
      "main_rim_L",
      "Main_Wheel_Rim_Left",
      "wheel_rim",
      "strut_alloy",
      [0, 0, 0],
      [0, 0, 0],
      { radius: mainTireR * 0.57, width: 0.066, spokeCount: 6, dishDepth: 0.016, segments: 18 },
      { parentId: "main_tire_L", role: "fastener", semanticRole: "wheel" }
    ),
  ];

  return {
    title: isStealth ? "Twin-Engine Stealth Fighter Jet" : "Supersonic Twin-Engine Fighter Jet",
    category: "aircraft",
    objectCategory: "fixed_wing_aircraft",
    summary:
      "Multi-part supersonic twin-engine fighter jet with blended fuselage, nose radome, sculpted teardrop cockpit canopy, LERX strakes, cambered swept airfoil wings, side intakes, canted twin tail fins, horizontal stabilators, variable afterburner nozzles, and tricycle oleo landing gear with rubber tires.",
    overallDimensions: { width: 3.12, height: 1.24, depth: 3.98 },
    materials,
    components,
    preferredPipeline: pipeline,
    routingRationale: "Constructed via high-detail twin-engine fighter jet aerospace template.",
  };
}

function buildSpacecraftTemplate(prompt: string, pipeline: AstraPipelineMethod): ProceduralAssemblyBlueprint {
  const hullHex = inferColorFromPrompt(prompt, "#dce3eb");
  const materials: ProceduralMaterialSpec[] = [
    makeMat("hull_ceramic", "Orbital Heat-Shield Hull", hullHex, 0.35, 0.45, "anodized"),
    makeMat("solar_blue", "Photovoltaic Solar Array", "#1e3a8a", 0.12, 0.7, "painted_metal"),
    makeMat("nozzle_ti", "Titanium Engine Bell", "#475569", 0.25, 0.92, "brushed_metal"),
  ];
  const components: ProceduralComponentSpec[] = [
    comp("hull", "Spacecraft_Orbital_Hull", "lathe", "hull_ceramic", [0, 0.72, 0], [0, 0, 0], {
      segments: 32,
      profilePoints: [[0.003, -0.58], [0.34, -0.58], [0.38, -0.15], [0.32, 0.22], [0.16, 0.56], [0.003, 0.68]],
    }, { role: "primary", semanticRole: "hull" }),
    comp("solar_wing_R", "Solar_Wing_Right", "beveled_panel", "solar_blue", [0.88, 0.02, 0], [18, 0, 0], { width: 0.98, height: 0.025, depth: 0.42, bevel: 0.008 }, { parentId: "hull", role: "secondary", semanticRole: "panel" }),
    comp("solar_wing_L", "Solar_Wing_Left", "beveled_panel", "solar_blue", [-0.88, 0.02, 0], [18, 0, 0], { width: 0.98, height: 0.025, depth: 0.42, bevel: 0.008 }, { parentId: "hull", role: "secondary", semanticRole: "panel" }),
    comp("main_thruster", "Main_Thruster_Bell", "hollow_cylinder", "nozzle_ti", [0, -0.68, 0], [0, 0, 0], { radius: 0.19, innerRadius: 0.14, height: 0.24, segments: 28 }, { parentId: "hull", role: "secondary", semanticRole: "thruster" }),
    comp("aux_thruster_R", "Aux_Thruster_Right", "hollow_cylinder", "nozzle_ti", [0.22, -0.64, 0], [0, 0, 0], { radius: 0.08, innerRadius: 0.05, height: 0.18, segments: 20 }, { parentId: "hull", role: "accent", semanticRole: "thruster" }),
    comp("aux_thruster_L", "Aux_Thruster_Left", "hollow_cylinder", "nozzle_ti", [-0.22, -0.64, 0], [0, 0, 0], { radius: 0.08, innerRadius: 0.05, height: 0.18, segments: 20 }, { parentId: "hull", role: "accent", semanticRole: "thruster" }),
    comp("comms_dish", "High_Gain_Comms_Dish", "cone", "nozzle_ti", [0, 0.34, 0.26], [55, 0, 0], { radius: 0.15, height: 0.08, segments: 24 }, { parentId: "hull", role: "accent", semanticRole: "antenna" }),
  ];
  return {
    title: "Orbital Spacecraft",
    category: "spacecraft",
    objectCategory: "spacecraft",
    summary: "Orbital spacecraft with lathed command hull, paired solar wing arrays, main & auxiliary rocket thruster bells, and comms dish.",
    overallDimensions: { width: 2.75, height: 1.48, depth: 0.85 },
    materials,
    components,
    preferredPipeline: pipeline,
    routingRationale: "Constructed via spacecraft template.",
  };
}

function buildAnimalCreatureTemplate(prompt: string, pipeline: AstraPipelineMethod): ProceduralAssemblyBlueprint {
  const coatHex = inferColorFromPrompt(prompt, "#8b5a2b");
  const materials: ProceduralMaterialSpec[] = [
    makeMat("coat", "Organic Coat", coatHex, 0.72, 0.02, "fabric"),
    makeMat("eye", "Dark Eye", "#111827", 0.12, 0.1, "glass_optic"),
  ];
  const components: ProceduralComponentSpec[] = [
    comp("body", "Animal_Torso_Body", "loft", "coat", [0, 0.46, 0], [0, 0, 0], {
      segments: 20,
      loftSections: [
        { z: -0.4, y: -0.01, width: 0.24, height: 0.25, bevelRatio: 0.48 },
        { z: 0.0, y: 0.0, width: 0.3, height: 0.3, bevelRatio: 0.48 },
        { z: 0.38, y: 0.02, width: 0.26, height: 0.28, bevelRatio: 0.48 },
      ],
    }, { role: "primary", semanticRole: "body" }),
    comp("neck", "Neck", "capsule", "coat", [0, 0.18, 0.34], [28, 0, 0], { radius: 0.085, height: 0.14 }, { parentId: "body", role: "secondary", semanticRole: "head" }),
    comp("head", "Head_Skull", "sphere", "coat", [0, 0.14, 0.06], [0, 0, 0], { radius: 0.13 }, { parentId: "neck", role: "secondary", semanticRole: "head" }),
    comp("snout", "Snout_Muzzle", "capsule", "coat", [0, -0.03, 0.12], [90, 0, 0], { radius: 0.055, height: 0.08 }, { parentId: "head", role: "accent", semanticRole: "head" }),
    comp("ear_R", "Ear_Right", "cone", "coat", [0.075, 0.12, -0.02], [0, 0, -15], { radius: 0.04, height: 0.09 }, { parentId: "head", role: "accent", semanticRole: "head" }),
    comp("ear_L", "Ear_Left", "cone", "coat", [-0.075, 0.12, -0.02], [0, 0, 15], { radius: 0.04, height: 0.09 }, { parentId: "head", role: "accent", semanticRole: "head" }),
    comp("tail", "Curved_Tail", "tube", "coat", [0, 0.04, -0.38], [0, 0, 0], { tubeRadius: 0.03, curvePoints: [[0, 0, 0], [0, 0.09, -0.18], [0, 0.22, -0.26]] }, { parentId: "body", role: "accent", semanticRole: "tail" }),
  ];
  for (const leg of [
    { id: "fr", x: 0.11, z: 0.28 },
    { id: "fl", x: -0.11, z: 0.28 },
    { id: "rr", x: 0.11, z: -0.28 },
    { id: "rl", x: -0.11, z: -0.28 },
  ]) {
    components.push(
      comp(`leg_${leg.id}`, `Leg_${leg.id.toUpperCase()}`, "capsule", "coat", [leg.x, -0.22, leg.z], [0, 0, 0], { radius: 0.048, height: 0.28 }, { parentId: "body", role: "secondary", semanticRole: "limb" })
    );
  }
  return {
    title: "Quadruped Animal Creature",
    category: "animal",
    objectCategory: "animal_creature",
    summary: "Organic quadruped figure with sculpted torso, neck, head, snout, ears, 4 ground-resting legs, and curved tail.",
    overallDimensions: { width: 0.42, height: 0.88, depth: 1.15 },
    materials,
    components,
    preferredPipeline: pipeline,
    routingRationale: "Quadruped organic assembly template.",
  };
}

function buildBuildingTemplate(prompt: string, pipeline: AstraPipelineMethod): ProceduralAssemblyBlueprint {
  const stoneHex = inferColorFromPrompt(prompt, "#9ca3af");
  const roofHex = /castle|medieval/i.test(prompt) ? "#475569" : "#7c2d12";
  const materials: ProceduralMaterialSpec[] = [
    makeMat("stone_wall", "Masonry Stonework", stoneHex, 0.82, 0.05, "stone_masonry"),
    makeMat("roof_slate", "Roof Slate & Timber", roofHex, 0.68, 0.12, "wood_grain"),
    makeMat("window_glass", "Architectural Glass", "#1e3a5f", 0.08, 0.15, "glass_optic", { opacity: 0.45 }),
  ];
  const components: ProceduralComponentSpec[] = [
    comp("plinth", "Foundation_Plinth", "beveled_panel", "stone_wall", [0, 0.08, 0], [0, 0, 0], { width: 1.75, height: 0.16, depth: 1.55, bevel: 0.02 }, { role: "secondary", semanticRole: "foundation" }),
    comp("main_hall", "Main_Structure_Walls", "beveled_panel", "stone_wall", [0, 0.56, 0], [0, 0, 0], { width: 1.32, height: 0.88, depth: 1.12, bevel: 0.025 }, { role: "primary", semanticRole: "walls" }),
    comp("roof_main", "Gabled_Roof_Crown", "cone", "roof_slate", [0, 0.68, 0], [0, 45, 0], { radius: 1.02, height: 0.52, segments: 4 }, { parentId: "main_hall", role: "secondary", semanticRole: "roof" }),
    comp("doorway", "Entrance_Portal_Door", "beveled_panel", "roof_slate", [0, -0.22, 0.56], [0, 0, 0], { width: 0.28, height: 0.44, depth: 0.06, bevel: 0.015 }, { parentId: "main_hall", role: "accent", semanticRole: "opening" }),
    comp("window_L", "Facade_Window_Left", "beveled_panel", "window_glass", [-0.36, 0.12, 0.56], [0, 0, 0], { width: 0.2, height: 0.26, depth: 0.04, bevel: 0.01 }, { parentId: "main_hall", role: "accent", semanticRole: "opening" }),
    comp("window_R", "Facade_Window_Right", "beveled_panel", "window_glass", [0.36, 0.12, 0.56], [0, 0, 0], { width: 0.2, height: 0.26, depth: 0.04, bevel: 0.01 }, { parentId: "main_hall", role: "accent", semanticRole: "opening" }),
  ];
  for (const t of [
    { id: "fr", x: 0.68, z: 0.58 },
    { id: "fl", x: -0.68, z: 0.58 },
    { id: "rr", x: 0.68, z: -0.58 },
    { id: "rl", x: -0.68, z: -0.58 },
  ]) {
    components.push(
      comp(`tower_${t.id}`, `Corner_Tower_${t.id.toUpperCase()}`, "cylinder", "stone_wall", [t.x, 0.62, t.z], [0, 0, 0], { radius: 0.19, height: 1.12, segments: 20 }, { role: "secondary", semanticRole: "walls" }),
      comp(`spire_${t.id}`, `Tower_Roof_${t.id.toUpperCase()}`, "cone", "roof_slate", [0, 0.74, 0], [0, 0, 0], { radius: 0.22, height: 0.38, segments: 20 }, { parentId: `tower_${t.id}`, role: "accent", semanticRole: "roof" })
    );
  }
  return {
    title: "Architectural Building",
    category: "architecture",
    objectCategory: "building_architecture",
    summary: "Architectural building with stepped plinth, walls, 4 corner towers with conical roofs, main roof, portal door, and framed windows.",
    overallDimensions: { width: 1.75, height: 1.56, depth: 1.55 },
    materials,
    components,
    preferredPipeline: pipeline,
    routingRationale: "Constructed via architectural building template.",
  };
}

function buildFurnitureTemplate(prompt: string, pipeline: AstraPipelineMethod): ProceduralAssemblyBlueprint {
  const woodHex = inferColorFromPrompt(prompt, "#7c4f2b");
  const isTable = /\b(table|desk|bench)\b/.test(prompt.toLowerCase());
  const materials: ProceduralMaterialSpec[] = [
    makeMat("timber", "Hardwood Timber", woodHex, 0.42, 0.04, "wood_grain"),
    makeMat("cushion", "Upholstered Fabric", "#334155", 0.78, 0.02, "fabric"),
  ];
  const components: ProceduralComponentSpec[] = [
    comp("top_panel", isTable ? "Tabletop_Surface" : "Chair_Seat_Frame", "beveled_panel", isTable ? "timber" : "cushion", [0, isTable ? 0.74 : 0.45, 0], [0, 0, 0], { width: isTable ? 1.35 : 0.52, height: 0.06, depth: isTable ? 0.82 : 0.5, bevel: 0.018 }, { role: "primary", semanticRole: "primary_surface" }),
  ];
  const lx = isTable ? 0.58 : 0.2;
  const lz = isTable ? 0.32 : 0.19;
  const lh = isTable ? 0.72 : 0.44;
  for (const leg of [
    { id: "fr", x: lx, z: lz },
    { id: "fl", x: -lx, z: lz },
    { id: "rr", x: lx, z: -lz },
    { id: "rl", x: -lx, z: -lz },
  ]) {
    components.push(
      comp(`leg_${leg.id}`, `Leg_${leg.id.toUpperCase()}`, "cylinder", "timber", [leg.x, -(lh * 0.5), leg.z], [0, 0, 0], { radiusTop: 0.028, radiusBottom: 0.02, height: lh, segments: 18 }, { parentId: "top_panel", role: "secondary", semanticRole: "support" })
    );
  }
  if (!isTable) {
    components.push(
      comp("backrest_post_L", "Backrest_Post_Left", "cylinder", "timber", [-0.2, 0.26, -0.21], [-6, 0, 0], { radius: 0.022, height: 0.5 }, { parentId: "top_panel", role: "secondary", semanticRole: "support" }),
      comp("backrest_post_R", "Backrest_Post_Right", "cylinder", "timber", [0.2, 0.26, -0.21], [-6, 0, 0], { radius: 0.022, height: 0.5 }, { parentId: "top_panel", role: "secondary", semanticRole: "support" }),
      comp("curved_backrest", "Curved_Backrest_Rail", "tube", "timber", [0, 0.46, -0.22], [0, 0, 0], { tubeRadius: 0.042, curvePoints: [[-0.22, 0, 0.04], [0, 0.02, -0.03], [0.22, 0, 0.04]] }, { parentId: "top_panel", role: "secondary", semanticRole: "primary_surface" })
    );
  }
  return {
    title: isTable ? "Hardwood Dining Table" : "Wooden Dining Chair",
    category: "furniture",
    objectCategory: "furniture",
    summary: isTable ? "Table with beveled hardwood top and 4 tapered legs." : "Chair with upholstered seat, 4 tapered legs, backrest posts, and curved top rail.",
    overallDimensions: { width: isTable ? 1.35 : 0.54, height: isTable ? 0.77 : 0.94, depth: isTable ? 0.82 : 0.54 },
    materials,
    components,
    preferredPipeline: pipeline,
    routingRationale: "Furniture template with grounded tapered legs.",
  };
}

export function synthesizeTemplateBlueprint(options: {
  category: ObjectCategoryId;
  prompt: string;
  preferredPipeline: AstraPipelineMethod;
}): ProceduralAssemblyBlueprint | null {
  switch (options.category) {
    case "quadcopter_drone":
      return buildQuadcopterDroneTemplate(options.prompt, options.preferredPipeline);
    case "astronomical_telescope":
      return buildAstronomicalTelescopeTemplate(options.prompt, options.preferredPipeline);
    case "car_vehicle":
      return buildCarVehicleTemplate(options.prompt, options.preferredPipeline);
    case "tractor_vehicle":
      return buildTractorTemplate(options.prompt, options.preferredPipeline);
    case "construction_vehicle":
      return buildConstructionVehicleTemplate(options.prompt, options.preferredPipeline);
    case "agricultural_machinery":
      return buildAgriculturalMachineryTemplate(options.prompt, options.preferredPipeline);
    case "heavy_truck_bus":
      return buildHeavyTruckBusTemplate(options.prompt, options.preferredPipeline);
    case "tracked_vehicle":
      return buildTrackedVehicleTemplate(options.prompt, options.preferredPipeline);
    case "helicopter_rotorcraft":
      return buildHelicopterTemplate(options.prompt, options.preferredPipeline);
    case "scientific_instrument":
      return buildScientificInstrumentTemplate(options.prompt, options.preferredPipeline);
    case "watercraft":
      return buildWatercraftTemplate(options.prompt, options.preferredPipeline);
    case "robot":
      return buildRobotTemplate(options.prompt, options.preferredPipeline);
    case "human_character":
      return buildHumanCharacterTemplate(options.prompt, options.preferredPipeline);
    case "fixed_wing_aircraft":
      return buildFixedWingAircraftTemplate(options.prompt, options.preferredPipeline);
    case "spacecraft":
      return buildSpacecraftTemplate(options.prompt, options.preferredPipeline);
    case "animal_creature":
      return buildAnimalCreatureTemplate(options.prompt, options.preferredPipeline);
    case "building_architecture":
      return buildBuildingTemplate(options.prompt, options.preferredPipeline);
    case "furniture":
      return buildFurnitureTemplate(options.prompt, options.preferredPipeline);
    case "mechanical_assembly":
      return buildEnhancedMechanicalTemplate(options.prompt, options.preferredPipeline);
    default:
      return null;
  }
}

/**
 * Evaluates whether a Gemini-generated blueprint satisfies all structural/anatomical requirements
 * for its detected object category. If Gemini drifted (e.g. a drone turned into a vertical slab
 * or missing arms/motors/propellers/gimbal), merges Gemini's prompt colors & title onto the verified
 * template blueprint so the final 3D mesh ALWAYS resembles the requested object!
 */
export function enforceObjectTemplateCompliance(options: {
  prompt: string;
  blueprint: ProceduralAssemblyBlueprint;
  spec?: Gemini3DSpec | null;
  semanticReport?: SemanticValidationReport | null;
}): { blueprint: ProceduralAssemblyBlueprint; templateApplied: boolean; reason: string } {
  const category = classifyObjectCategory(
    options.prompt,
    options.blueprint.objectCategory || options.blueprint.category || options.spec?.objectCategory || options.spec?.category
  );

  const def = getCategoryTemplateDefinition(category);
  if (category === "generic_prop") {
    return {
      blueprint: { ...options.blueprint, objectCategory: "generic_prop" },
      templateApplied: false,
      reason: "Generic prop category retained Gemini blueprint directly.",
    };
  }

  // Check if Gemini's raw blueprint already satisfies every critical structural rule & orientation rule
  const ruleFailures: string[] = [];
  for (const rule of def.requiredRules) {
    let matchedCount = 0;
    for (const compItem of options.blueprint.components) {
      const text = `${compItem.id} ${compItem.name} ${compItem.semanticRole || ""}`;
      if (rule.keywords.test(text)) {
        const sym = compItem.symmetry || "none";
        const mult =
          sym === "mirror_x" || sym === "mirror_z"
            ? 2
            : sym === "radial_3"
            ? 3
            : sym === "radial_4"
            ? 4
            : sym === "radial_6"
            ? 6
            : sym === "radial_8"
            ? 8
            : 1;
        matchedCount += mult;
      }
    }
    if (matchedCount < rule.minCount) {
      ruleFailures.push(`${rule.label} (${matchedCount}/${rule.minCount})`);
    }
  }

  const aspectCheck = def.aspectRule.check(
    options.blueprint.overallDimensions.width,
    options.blueprint.overallDimensions.height,
    options.blueprint.overallDimensions.depth
  );
  if (!aspectCheck.ok && aspectCheck.issue) {
    ruleFailures.push(aspectCheck.issue);
  }

  // Tractor-specific wheel asymmetry verification: rear tires must be noticeably larger than front tires
  if (category === "tractor_vehicle") {
    const rearRadii = options.blueprint.components
      .filter((c) => /rear.*(tire|wheel)/i.test(`${c.id} ${c.name}`))
      .map((c) => Number(c.dimensions?.radius || c.dimensions?.radiusBottom || 0));
    const frontRadii = options.blueprint.components
      .filter((c) => /front.*(tire|wheel)/i.test(`${c.id} ${c.name}`))
      .map((c) => Number(c.dimensions?.radius || c.dimensions?.radiusBottom || 0));
    if (
      rearRadii.length < 2 ||
      frontRadii.length < 2 ||
      Math.max(...rearRadii) < Math.max(...frontRadii) * 1.25
    ) {
      ruleFailures.push("Tractor rear wheels must be significantly larger (>= 1.25x) than front steering wheels");
    }
  }

  // Also check if Gemini used excessive raw boxes/cylinders without any specialized template geometry
  const hasRichGeometry = options.blueprint.components.some((c) =>
    [
      "loft",
      "airfoil_blade",
      "hollow_cylinder",
      "gimbal_yoke",
      "aerodynamic_arm",
      "lathe",
      "tube",
      "gear",
      "treaded_tire",
      "wheel_rim",
      "hydraulic_cylinder",
      "tracked_tread",
      "cab_frame",
    ].includes(c.geometryType)
  );

  const failedSemanticCheck = options.semanticReport && !options.semanticReport.passed;

  if (ruleFailures.length === 0 && hasRichGeometry && !failedSemanticCheck) {
    return {
      blueprint: { ...options.blueprint, objectCategory: category },
      templateApplied: false,
      reason: `Gemini blueprint passed all ${def.displayName} structural checks.`,
    };
  }

  // Upgrade using domain-specific template while preserving prompt palette/title/spec intent
  const templateBp = synthesizeTemplateBlueprint({
    category,
    prompt: options.prompt,
    preferredPipeline: options.blueprint.preferredPipeline,
  });
  if (!templateBp) {
    return {
      blueprint: { ...options.blueprint, objectCategory: category },
      templateApplied: false,
      reason: "No specialized template available for category.",
    };
  }

  // Carry over dominant user-specified title if coherent
  if (options.spec?.title || options.blueprint.title) {
    templateBp.title = options.spec?.title || options.blueprint.title;
  }

  return {
    blueprint: templateBp,
    templateApplied: true,
    reason: `Enforced ${def.displayName} structural template (${
      ruleFailures.length > 0 ? `fixed: ${ruleFailures.slice(0, 3).join("; ")}` : "upgraded geometry fidelity"
    }).`,
  };
}
