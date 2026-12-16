import { execFile, spawn } from "child_process";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { promisify } from "util";
import { validateThreeDBinary } from "../meshValidation.js";
import type { ProceduralAssemblyBlueprint } from "../types.js";

const execFileAsync = promisify(execFile);

let cachedBlenderPath: string | null | undefined;

/**
 * Checks whether a native Blender binary is available on the server host.
 */
export async function resolveBlenderBinary(): Promise<string | null> {
  if (cachedBlenderPath !== undefined) return cachedBlenderPath;
  const envBin = String(process.env.BLENDER_BIN || "").trim();
  if (envBin) {
    try {
      await fs.access(envBin);
      cachedBlenderPath = envBin;
      return cachedBlenderPath;
    } catch {
      // Ignore invalid override
    }
  }

  try {
    const { stdout } = await execFileAsync("which", ["blender"], { timeout: 3000 });
    const p = stdout.trim().split("\n")[0]?.trim();
    if (p) {
      cachedBlenderPath = p;
      return p;
    }
  } catch {
    // Not installed
  }

  cachedBlenderPath = null;
  return null;
}

export async function isBlenderAvailable(): Promise<boolean> {
  return Boolean(await resolveBlenderBinary());
}

/**
 * Generates an auditable, deterministic Blender Python (bpy) assembly script
 * using strictly bpy, bmesh, mathutils, and math (no os/sys/subprocess/file I/O
 * beyond exporting the target output GLB path).
 */
export function generateRestrictedBlenderScript(
  blueprint: ProceduralAssemblyBlueprint,
  exportGlbFilename = "model.glb"
): string {
  const safeExportName = exportGlbFilename.replace(/[^a-zA-Z0-9._-]/g, "_");
  const jsonSpec = JSON.stringify({
    title: blueprint.title,
    materials: blueprint.materials,
    components: blueprint.components,
  });

  return `# Adi Astra 3D Ultra — Restricted Hierarchical Blender Assembly Script
# Blueprint: ${blueprint.title.replace(/[\r\n]/g, " ")}
import bpy
import bmesh
import math
import json
from mathutils import Vector, Euler

SPEC = json.loads(${JSON.stringify(jsonSpec)})

def clear_scene():
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)

def hex_to_rgba(hex_str):
    s = hex_str.lstrip('#')
    if len(s) != 6:
        return (0.6, 0.65, 0.7, 1.0)
    r = int(s[0:2], 16) / 255.0
    g = int(s[2:4], 16) / 255.0
    b = int(s[4:6], 16) / 255.0
    return (r, g, b, 1.0)

def build_materials():
    mat_map = {}
    for m in SPEC["materials"]:
        mat = bpy.data.materials.new(name=m["name"])
        mat.use_nodes = True
        bsdf = mat.node_tree.nodes.get("Principled BSDF")
        if bsdf:
            bsdf.inputs["Base Color"].default_value = hex_to_rgba(m["colorHex"])
            bsdf.inputs["Roughness"].default_value = float(m.get("roughness", 0.45))
            bsdf.inputs["Metallic"].default_value = float(m.get("metalness", 0.2))
            if "Coat Weight" in bsdf.inputs and m.get("clearcoat") is not None:
                bsdf.inputs["Coat Weight"].default_value = float(m["clearcoat"])
            if "Alpha" in bsdf.inputs and m.get("opacity") is not None:
                bsdf.inputs["Alpha"].default_value = float(m["opacity"])
            if m.get("pattern") == "glass_optic" and "Transmission Weight" in bsdf.inputs:
                bsdf.inputs["Transmission Weight"].default_value = 0.72
            if m.get("emissiveHex") and "Emission Color" in bsdf.inputs:
                bsdf.inputs["Emission Color"].default_value = hex_to_rgba(m["emissiveHex"])
                if "Emission Strength" in bsdf.inputs:
                    bsdf.inputs["Emission Strength"].default_value = float(m.get("emissiveIntensity", 1.0))
        mat_map[m["id"]] = mat
    return mat_map

def symmetry_offsets(comp):
    px, py, pz = comp["position"]
    rx, ry, rz = [math.radians(a) for a in comp["rotationDeg"]]
    sym = comp.get("symmetry", "none")
    if sym == "mirror_x" and abs(px) > 0.01:
        return [("", (px, py, pz), (rx, ry, rz)), ("_L", (-px, py, pz), (rx, -ry, -rz))]
    if sym == "mirror_z" and abs(pz) > 0.01:
        return [("", (px, py, pz), (rx, ry, rz)), ("_B", (px, py, -pz), (-rx, -ry, rz))]
    if sym.startswith("radial_"):
        count = int(sym.split("_")[1])
        out = []
        for i in range(count):
            ang = (i * math.tau) / count
            nx = px * math.cos(ang) - pz * math.sin(ang)
            nz = px * math.sin(ang) + pz * math.cos(ang)
            out.append((f"_{i+1}", (nx, py, nz), (rx, ry + ang, rz)))
        return out
    return [("", (px, py, pz), (rx, ry, rz))]

def create_bmesh_object(name, build_fn):
    mesh = bpy.data.meshes.new(name + "_Mesh")
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    bm = bmesh.new()
    build_fn(bm)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    for poly in mesh.polygons:
        poly.use_smooth = True
    return obj

def create_curve_object(name, pts, r_start, r_end=None):
    curve_data = bpy.data.curves.new(name + "_Curve", type='CURVE')
    curve_data.dimensions = '3D'
    curve_data.resolution_u = 16
    curve_data.bevel_depth = float(r_start)
    curve_data.bevel_resolution = 4
    curve_data.use_fill_caps = True
    spline = curve_data.splines.new('NURBS')
    clean_pts = pts if len(pts) >= 2 else [[0.0, 0.0, 0.0], [0.0, 0.25, 0.0]]
    spline.points.add(len(clean_pts) - 1)
    for i, pt in enumerate(clean_pts):
        spline.points[i].co = (float(pt[0]), float(pt[1]), float(pt[2]), 1.0)
    spline.use_endpoint_u = True
    obj = bpy.data.objects.new(name, curve_data)
    bpy.context.collection.objects.link(obj)
    return obj

def build_hollow_cylinder(bm, outer_r, inner_r, height, segs=28):
    half_h = height * 0.5
    inner = max(0.003, min(outer_r * 0.92, inner_r))
    profile = [
        Vector((inner, -half_h, 0.0)),
        Vector((outer_r, -half_h, 0.0)),
        Vector((outer_r, half_h, 0.0)),
        Vector((inner, half_h, 0.0)),
    ]
    verts = [bm.verts.new(p) for p in profile]
    edges = [bm.edges.new((verts[i], verts[(i + 1) % 4])) for i in range(4)]
    bmesh.ops.spin(bm, geom=verts + edges, cent=(0.0, 0.0, 0.0), axis=(0.0, 1.0, 0.0), angle=math.tau, steps=max(12, segs), use_merge=True)

def build_loft_hull(bm, sections, segs=24):
    raw = sorted(sections, key=lambda s: float(s.get("z", 0.0))) if len(sections) >= 2 else [
        {"z": -0.25, "y": 0.0, "width": 0.12, "height": 0.08, "bevelRatio": 0.42},
        {"z": 0.0, "y": 0.02, "width": 0.24, "height": 0.14, "bevelRatio": 0.34},
        {"z": 0.25, "y": -0.01, "width": 0.10, "height": 0.06, "bevelRatio": 0.45},
    ]
    rings = []
    for sec in raw:
        z = float(sec.get("z", 0.0))
        yc = float(sec.get("y", 0.0))
        hw = max(0.006, float(sec.get("width", 0.2)) * 0.5)
        hh = max(0.006, float(sec.get("height", 0.1)) * 0.5)
        br = max(0.05, min(0.95, float(sec.get("bevelRatio", 0.35))))
        exp = 2.0 / (2.0 + (1.0 - br) * 3.8)
        ring = []
        for j in range(segs):
            th = (j / segs) * math.tau
            ct, st = math.cos(th), math.sin(th)
            rx = (1.0 if ct >= 0 else -1.0) * (abs(ct) ** exp) * hw
            ry = (1.0 if st >= 0 else -1.0) * (abs(st) ** exp) * hh
            ring.append(bm.verts.new((rx, yc + ry, z)))
        rings.append(ring)
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for j in range(segs):
            jn = (j + 1) % segs
            bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])

def build_airfoil_propeller(bm, radius, blade_w, thick, blade_count, pitch_sign):
    hub_r = max(0.008, blade_w * 0.45)
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=16, radius1=hub_r, radius2=hub_r * 0.85, depth=thick * 2.1)
    bmesh.ops.rotate(bm, verts=list(bm.verts), cent=(0.0, 0.0, 0.0), matrix=Euler((math.radians(90.0), 0.0, 0.0)).to_matrix())
    span_steps = 8
    for b in range(max(2, blade_count)):
        yaw = (b * math.tau) / max(2, blade_count)
        rings = []
        for s in range(span_steps + 1):
            t = s / span_steps
            dist = hub_r * 0.7 + t * (radius - hub_r * 0.7)
            chord = blade_w * max(0.3, math.sin(min(1.0, 0.35 + (1.0 - t) * 0.95) * math.pi * 0.5))
            th_loc = thick * (1.0 - t * 0.65)
            pitch = math.radians(pitch_sign * (24.0 - t * 14.0))
            ring = []
            for p in range(8):
                ang = (p / 8.0) * math.tau
                lx = math.cos(ang) * chord * 0.5
                ly = math.sin(ang) * th_loc * 0.5
                ty = ly * math.cos(pitch) - lx * math.sin(pitch)
                tz = ly * math.sin(pitch) + lx * math.cos(pitch)
                vx = dist * math.cos(yaw) - tz * math.sin(yaw)
                vz = dist * math.sin(yaw) + tz * math.cos(yaw)
                ring.append(bm.verts.new((vx, ty, vz)))
            rings.append(ring)
        for s in range(span_steps):
            for p in range(8):
                pn = (p + 1) % 8
                bm.faces.new((rings[s][p], rings[s + 1][p], rings[s + 1][pn], rings[s][pn]))
        bm.faces.new(rings[-1])

def build_gear_bmesh(bm, teeth, outer_r, thickness, bore_r):
    n = max(6, min(48, int(teeth)))
    root_r = outer_r * 0.8
    step = math.tau / n
    bottom_ring = []
    top_ring = []
    hh = thickness * 0.5
    for i in range(n):
        a0 = i * step
        for frac, rad in ((0.0, root_r), (0.18, root_r), (0.30, outer_r), (0.55, outer_r), (0.67, root_r)):
            ang = a0 + step * frac
            bottom_ring.append(bm.verts.new((math.cos(ang) * rad, -hh, math.sin(ang) * rad)))
            top_ring.append(bm.verts.new((math.cos(ang) * rad, hh, math.sin(ang) * rad)))
    m_len = len(bottom_ring)
    for k in range(m_len):
        kn = (k + 1) % m_len
        bm.faces.new((bottom_ring[k], bottom_ring[kn], top_ring[kn], top_ring[k]))
    bm.faces.new(list(reversed(bottom_ring)))
    bm.faces.new(top_ring)

def build_lathe_bmesh(bm, profile_pts, segs=28):
    clean = [p for p in (profile_pts or []) if isinstance(p, (list, tuple)) and len(p) >= 2]
    if len(clean) < 3:
        clean = [[0.002, -0.35], [0.22, -0.35], [0.26, 0.0], [0.18, 0.35], [0.002, 0.35]]
    verts = [bm.verts.new((max(0.002, abs(float(p[0]))), float(p[1]), 0.0)) for p in clean]
    edges = [bm.edges.new((verts[i], verts[i + 1])) for i in range(len(verts) - 1)]
    bmesh.ops.spin(bm, geom=verts + edges, cent=(0.0, 0.0, 0.0), axis=(0.0, 1.0, 0.0), angle=math.tau, steps=max(12, segs), use_merge=True)

def build_extrude_bmesh(bm, profile_pts, depth=0.16):
    clean = [p for p in (profile_pts or []) if isinstance(p, (list, tuple)) and len(p) >= 2]
    if len(clean) < 3:
        clean = [[-0.25, -0.15], [0.25, -0.15], [0.18, 0.15], [-0.18, 0.15]]
    hd = max(0.01, float(depth)) * 0.5
    bot = [bm.verts.new((float(p[0]), float(p[1]), -hd)) for p in clean]
    top = [bm.verts.new((float(p[0]), float(p[1]), hd)) for p in clean]
    n = len(clean)
    for i in range(n):
        inext = (i + 1) % n
        bm.faces.new((bot[i], bot[inext], top[inext], top[i]))
    bm.faces.new(list(reversed(bot)))
    bm.faces.new(top)

def build_treaded_tire_bmesh(bm, outer_r, inner_r, width, lug_count, lug_h, segs):
    carcass_r = max(0.06, outer_r - lug_h * 0.55)
    rim_r = max(0.03, min(carcass_r * 0.85, inner_r))
    hw = max(0.05, width) * 0.5
    prof = [
        (rim_r, -hw * 0.84),
        (rim_r + (carcass_r - rim_r) * 0.35, -hw * 1.03),
        (carcass_r * 0.94, -hw * 0.98),
        (carcass_r, -hw * 0.72),
        (carcass_r, hw * 0.72),
        (carcass_r * 0.94, hw * 0.98),
        (rim_r + (carcass_r - rim_r) * 0.35, hw * 1.03),
        (rim_r, hw * 0.84),
        (rim_r, -hw * 0.84),
    ]
    verts = [bm.verts.new((p[0], p[1], 0.0)) for p in prof]
    edges = [bm.edges.new((verts[i], verts[i + 1])) for i in range(len(verts) - 1)]
    bmesh.ops.spin(bm, geom=verts + edges, cent=(0.0, 0.0, 0.0), axis=(0.0, 1.0, 0.0), angle=math.tau, steps=max(20, segs), use_merge=True)
    count = max(10, min(32, int(lug_count)))
    lug_len = max(0.03, width * 0.44)
    lug_thick = max(0.014, (math.tau * carcass_r) / (count * 3.1))
    r_mid = carcass_r + lug_h * 0.25
    for i in range(count):
        base_th = (i / count) * math.tau
        for side in (0, 1):
            sgn = -1.0 if side == 0 else 1.0
            th = base_th + (math.pi / count if side == 1 else 0.0)
            res = bmesh.ops.create_cube(bm, size=1.0)
            lverts = res["verts"]
            bmesh.ops.scale(bm, vec=(lug_h * 1.1, lug_len, lug_thick), verts=lverts)
            bmesh.ops.rotate(bm, verts=lverts, cent=(0.0, 0.0, 0.0), matrix=Euler((sgn * 0.48, 0.0, 0.0)).to_matrix())
            bmesh.ops.translate(bm, vec=(r_mid, sgn * hw * 0.38, 0.0), verts=lverts)
            bmesh.ops.rotate(bm, verts=lverts, cent=(0.0, 0.0, 0.0), matrix=Euler((0.0, th, 0.0)).to_matrix())

def build_wheel_rim_bmesh(bm, r, w, spokes, dish, segs):
    build_hollow_cylinder(bm, r, r * 0.86, w, segs)
    hub_res = bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=18, radius1=r * 0.36, radius2=r * 0.30, depth=w * 0.56)
    bmesh.ops.rotate(bm, verts=hub_res["verts"], cent=(0.0, 0.0, 0.0), matrix=Euler((math.radians(90.0), 0.0, 0.0)).to_matrix())
    bmesh.ops.translate(bm, vec=(0.0, dish * 0.12, 0.0), verts=hub_res["verts"])
    for i in range(max(4, int(spokes))):
        ang = (i / max(4, int(spokes))) * math.tau
        res = bmesh.ops.create_cube(bm, size=1.0)
        sverts = res["verts"]
        bmesh.ops.scale(bm, vec=(r * 0.52, max(0.02, w * 0.16), max(0.018, r * 0.12)), verts=sverts)
        bmesh.ops.translate(bm, vec=(r * 0.56, -dish * 0.06, 0.0), verts=sverts)
        bmesh.ops.rotate(bm, verts=sverts, cent=(0.0, 0.0, 0.0), matrix=Euler((0.0, ang, 0.0)).to_matrix())

def build_hydraulic_cylinder_bmesh(bm, r, h, segs):
    barrel_h = h * 0.54
    rod_h = h * 0.46
    b_res = bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=max(12, segs), radius1=r, radius2=r, depth=barrel_h)
    bmesh.ops.rotate(bm, verts=b_res["verts"], cent=(0.0, 0.0, 0.0), matrix=Euler((math.radians(90.0), 0.0, 0.0)).to_matrix())
    bmesh.ops.translate(bm, vec=(0.0, -h * 0.5 + barrel_h * 0.5 + r * 0.6, 0.0), verts=b_res["verts"])
    r_res = bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=max(12, segs), radius1=r * 0.56, radius2=r * 0.56, depth=rod_h)
    bmesh.ops.rotate(bm, verts=r_res["verts"], cent=(0.0, 0.0, 0.0), matrix=Euler((math.radians(90.0), 0.0, 0.0)).to_matrix())
    bmesh.ops.translate(bm, vec=(0.0, h * 0.5 - rod_h * 0.5 - r * 0.5, 0.0), verts=r_res["verts"])

def build_tracked_tread_bmesh(bm, length, height, width):
    r_out = max(0.09, height * 0.5)
    half_span = max(0.08, length * 0.5 - r_out)
    res_beam = bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(width, height, half_span * 2.0 + r_out * 0.8), verts=res_beam["verts"])
    for z_pos in (-half_span, half_span):
        cyl = bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=20, radius1=r_out, radius2=r_out, depth=width)
        bmesh.ops.rotate(bm, verts=cyl["verts"], cent=(0.0, 0.0, 0.0), matrix=Euler((0.0, math.radians(90.0), 0.0)).to_matrix())
        bmesh.ops.translate(bm, vec=(0.0, 0.0, z_pos), verts=cyl["verts"])

def build_cab_frame_bmesh(bm, w, h, d, t):
    hw = w * 0.5 - t * 0.5
    hh = h * 0.5 - t * 0.5
    hd = d * 0.5 - t * 0.5
    for cx in (-hw, hw):
        for cz in (-hd, hd):
            p = bmesh.ops.create_cube(bm, size=1.0)
            bmesh.ops.scale(bm, vec=(t, h, t), verts=p["verts"])
            bmesh.ops.translate(bm, vec=(cx, 0.0, cz), verts=p["verts"])
    for cy in (-hh, hh):
        for cz in (-hd, hd):
            xb = bmesh.ops.create_cube(bm, size=1.0)
            bmesh.ops.scale(bm, vec=(w, t, t), verts=xb["verts"])
            bmesh.ops.translate(bm, vec=(0.0, cy, cz), verts=xb["verts"])
        for cx in (-hw, hw):
            zb = bmesh.ops.create_cube(bm, size=1.0)
            bmesh.ops.scale(bm, vec=(t, t, d), verts=zb["verts"])
            bmesh.ops.translate(bm, vec=(cx, cy, 0.0), verts=zb["verts"])

def build_swept_wing_bmesh(bm, span, root_chord, tip_chord, thickness, sweep_z, dihedral_y, side_sign, segs):
    s = max(0.15, float(span))
    rc = max(0.1, float(root_chord))
    tc = max(0.04, float(tip_chord))
    thick_ratio = max(0.03, min(0.24, float(thickness) / rc))
    span_steps = 6
    samples = max(10, min(20, int(segs)))
    rings = []
    for si in range(span_steps + 1):
        ts = si / span_steps
        x = (1.0 if side_sign >= 0 else -1.0) * s * ts
        chord = rc + (tc - rc) * ts
        thick = max(0.012, chord * thick_ratio * (1.0 - 0.28 * ts))
        camber = chord * 0.025 * (1.0 - 0.35 * ts)
        zc = -float(sweep_z) * ts
        yb = float(dihedral_y) * ts
        ring = []
        for i in range(samples + 1):
            beta = (i / samples) * math.pi
            u = 0.5 * (1.0 - math.cos(beta))
            yt = 5.0 * thick * (0.2969 * math.sqrt(u) - 0.126 * u - 0.3516 * u * u + 0.2843 * u * u * u - 0.1015 * (u ** 4))
            yc = camber * 4.0 * u * (1.0 - u)
            z = zc + (0.5 - u) * chord
            y = yb + yc + max(0.0025, yt * 0.52)
            ring.append(bm.verts.new((x, y, z)))
        for i in range(samples - 1, 0, -1):
            beta = (i / samples) * math.pi
            u = 0.5 * (1.0 - math.cos(beta))
            yt = 5.0 * thick * (0.2969 * math.sqrt(u) - 0.126 * u - 0.3516 * u * u + 0.2843 * u * u * u - 0.1015 * (u ** 4))
            yc = camber * 4.0 * u * (1.0 - u)
            z = zc + (0.5 - u) * chord
            y = yb + yc - max(0.0025, yt * 0.34)
            ring.append(bm.verts.new((x, y, z)))
        rings.append(ring)
    rlen = len(rings[0])
    for si in range(span_steps):
        for j in range(rlen):
            jn = (j + 1) % rlen
            bm.faces.new((rings[si][j], rings[si + 1][j], rings[si + 1][jn], rings[si][jn]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])

def build_canopy_bubble_bmesh(bm, w, h, length, segs):
    z_steps = 10
    arc_steps = max(8, min(18, int(segs)))
    rings = []
    for zi in range(z_steps + 1):
        u = zi / z_steps
        z = -length * 0.5 + u * length
        env_w = math.sin((u ** 0.72) * math.pi)
        env_h = math.sin((u ** 0.65) * math.pi)
        rx = max(0.008, w * 0.5 * (max(0.02, env_w) ** 0.78))
        ry = max(0.006, h * (max(0.02, env_h) ** 0.72))
        ring = []
        for ai in range(arc_steps + 1):
            th = (ai / arc_steps) * math.pi
            ring.append(bm.verts.new((math.cos(th) * rx, math.sin(th) * ry, z)))
        rings.append(ring)
    rlen = len(rings[0])
    for zi in range(z_steps):
        for ai in range(rlen):
            ain = (ai + 1) % rlen
            bm.faces.new((rings[zi][ai], rings[zi + 1][ai], rings[zi + 1][ain], rings[zi][ain]))
    bm.faces.new(rings[0])
    bm.faces.new(list(reversed(rings[-1])))

def build_jet_intake_bmesh(bm, w, h, d):
    wall = min(w, h) * 0.16
    def rect_ring(cz, rw, rh, slant_z):
        hw = rw * 0.5
        hh = rh * 0.5
        b = min(hw, hh) * 0.28
        pts = [(-hw + b, -hh, 0.0), (hw - b, -hh, 0.0), (hw, -hh + b, 0.0), (hw, hh - b, slant_z * 0.6), (hw - b, hh, slant_z), (-hw + b, hh, slant_z), (-hw, hh - b, slant_z * 0.6), (-hw, -hh + b, 0.0)]
        return [bm.verts.new((x, y, cz + dz)) for (x, y, dz) in pts]
    seq = [
        rect_ring(d * 0.16, w - wall * 2.2, h - wall * 2.2, d * 0.03),
        rect_ring(d * 0.5, w - wall * 1.4, h - wall * 1.4, d * 0.06),
        rect_ring(d * 0.5, w, h, d * 0.075),
        rect_ring(d * 0.08, w * 1.04, h * 1.02, 0.0),
        rect_ring(-d * 0.5, w * 0.82, h * 0.84, 0.0),
    ]
    for si in range(len(seq) - 1):
        for j in range(8):
            jn = (j + 1) % 8
            bm.faces.new((seq[si][j], seq[si + 1][j], seq[si + 1][jn], seq[si][jn]))
    bm.faces.new(list(reversed(seq[0])))
    bm.faces.new(seq[-1])

def build_afterburner_nozzle_bmesh(bm, r_out, r_exit, length, petals, segs):
    rad_segs = max(20, min(40, int(segs)))
    stations = [(length * 0.5, r_out * 0.96, 0.0), (0.0, r_out * 0.97, 0.005), (-length * 0.5, r_exit, 0.007), (-length * 0.5, r_exit * 0.84, 0.003), (length * 0.3, r_out * 0.68, 0.0)]
    rings = []
    for z, r, fl in stations:
        ring = []
        for i in range(rad_segs):
            th = (i / rad_segs) * math.tau
            rad = max(0.01, r + math.cos(th * petals) * fl)
            ring.append(bm.verts.new((math.cos(th) * rad, math.sin(th) * rad, z)))
        rings.append(ring)
    for si in range(len(rings) - 1):
        for i in range(rad_segs):
            inx = (i + 1) % rad_segs
            bm.faces.new((rings[si][i], rings[si + 1][i], rings[si + 1][inx], rings[si][inx]))
    bm.faces.new(rings[0])
    bm.faces.new(list(reversed(rings[-1])))

def create_part_object(comp, mat_map, suffix, loc, rot_rad):
    dims = comp.get("dimensions", {})
    gtype = comp.get("geometryType", "beveled_panel")
    name = f"{comp['name']}{suffix}"
    segs = max(12, min(48, int(dims.get("segments", 24))))

    if gtype == "hollow_cylinder":
        outer_r = float(dims.get("radius") or dims.get("radiusTop") or 0.16)
        inner_r = float(dims.get("innerRadius") or outer_r * 0.65)
        h = float(dims.get("height") or dims.get("depth") or 0.3)
        obj = create_bmesh_object(name, lambda bm: build_hollow_cylinder(bm, outer_r, inner_r, h, segs))
    elif gtype == "loft":
        obj = create_bmesh_object(name, lambda bm: build_loft_hull(bm, dims.get("loftSections") or [], segs))
    elif gtype == "airfoil_blade":
        obj = create_bmesh_object(
            name,
            lambda bm: build_airfoil_propeller(
                bm,
                float(dims.get("radius", 0.145)),
                float(dims.get("width", 0.028)),
                float(dims.get("height", 0.007)),
                int(dims.get("bladeCount", 2)),
                int(dims.get("pitchSign", 1)),
            ),
        )
    elif gtype in ("tube", "aerodynamic_arm"):
        r0 = float(dims.get("tubeRadius") or dims.get("radiusBottom") or dims.get("radius") or 0.02)
        obj = create_curve_object(name, dims.get("curvePoints") or [], r0, dims.get("radiusTop"))
    elif gtype == "gimbal_yoke":
        w = float(dims.get("width", 0.08))
        h = float(dims.get("height", 0.08))
        tr = float(dims.get("tubeRadius", 0.01))
        pts = [[-w * 0.48, h * 0.44, 0.0], [-w * 0.44, -h * 0.25, 0.0], [0.0, -h * 0.44, 0.0], [w * 0.44, -h * 0.25, 0.0], [w * 0.48, h * 0.44, 0.0]]
        obj = create_curve_object(name, pts, tr)
    elif gtype == "gear":
        obj = create_bmesh_object(
            name,
            lambda bm: build_gear_bmesh(
                bm,
                int(dims.get("teeth", 16)),
                float(dims.get("radius", 0.18)),
                float(dims.get("height") or dims.get("depth") or 0.05),
                float(dims.get("innerRadius", 0.04)),
            ),
        )
    elif gtype == "lathe":
        obj = create_bmesh_object(name, lambda bm: build_lathe_bmesh(bm, dims.get("profilePoints"), segs))
    elif gtype == "extrude":
        obj = create_bmesh_object(name, lambda bm: build_extrude_bmesh(bm, dims.get("profilePoints"), float(dims.get("depth") or dims.get("height") or 0.16)))
    elif gtype == "treaded_tire":
        outer_r = float(dims.get("radius") or dims.get("radiusBottom") or 0.44)
        inner_r = float(dims.get("innerRadius") or outer_r * 0.54)
        tire_w = float(dims.get("width") or dims.get("height") or outer_r * 0.62)
        obj = create_bmesh_object(name, lambda bm: build_treaded_tire_bmesh(bm, outer_r, inner_r, tire_w, int(dims.get("lugCount", 18)), float(dims.get("lugHeight", outer_r * 0.075)), segs))
    elif gtype == "wheel_rim":
        r = float(dims.get("radius", 0.24))
        w = float(dims.get("width") or dims.get("height") or r * 0.85)
        obj = create_bmesh_object(name, lambda bm: build_wheel_rim_bmesh(bm, r, w, int(dims.get("spokeCount", 6)), float(dims.get("dishDepth", w * 0.28)), segs))
    elif gtype == "hydraulic_cylinder":
        obj = create_bmesh_object(name, lambda bm: build_hydraulic_cylinder_bmesh(bm, float(dims.get("radius", 0.045)), float(dims.get("height", 0.72)), segs))
    elif gtype == "tracked_tread":
        obj = create_bmesh_object(name, lambda bm: build_tracked_tread_bmesh(bm, float(dims.get("trackLength") or dims.get("depth") or 2.4), float(dims.get("trackHeight") or dims.get("height") or 0.62), float(dims.get("width", 0.44))))
    elif gtype == "cab_frame":
        obj = create_bmesh_object(name, lambda bm: build_cab_frame_bmesh(bm, float(dims.get("width", 1.25)), float(dims.get("height", 1.15)), float(dims.get("depth", 1.35)), float(dims.get("bevel", 0.065))))
    elif gtype == "swept_wing":
        rc = float(dims.get("depth", 1.05))
        obj = create_bmesh_object(
            name,
            lambda bm: build_swept_wing_bmesh(
                bm,
                float(dims.get("width", 1.15)),
                rc,
                float(dims.get("innerRadius", rc * 0.28)),
                float(dims.get("height", 0.065)),
                float(dims.get("trackLength", rc * 0.62)),
                float(dims.get("dishDepth", 0.025)),
                int(dims.get("pitchSign", 1)),
                segs,
            ),
        )
    elif gtype == "canopy_bubble":
        obj = create_bmesh_object(name, lambda bm: build_canopy_bubble_bmesh(bm, float(dims.get("width", 0.24)), float(dims.get("height", 0.16)), float(dims.get("depth", 0.68)), segs))
    elif gtype == "jet_intake":
        obj = create_bmesh_object(name, lambda bm: build_jet_intake_bmesh(bm, float(dims.get("width", 0.19)), float(dims.get("height", 0.2)), float(dims.get("depth", 0.72))))
    elif gtype == "afterburner_nozzle":
        obj = create_bmesh_object(name, lambda bm: build_afterburner_nozzle_bmesh(bm, float(dims.get("radiusTop") or dims.get("radius") or 0.13), float(dims.get("radiusBottom") or dims.get("innerRadius") or 0.1), float(dims.get("height") or dims.get("depth") or 0.24), int(dims.get("teeth", 14)), segs))
    elif gtype in ("cylinder", "thread"):
        r1 = float(dims.get("radiusTop") or dims.get("radius") or 0.15)
        r2 = float(dims.get("radiusBottom") or r1)
        h = float(dims.get("height") or 0.4)
        obj = create_bmesh_object(name, lambda bm: bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r2, radius2=r1, depth=h))
        obj.data.transform(Euler((math.radians(90.0), 0.0, 0.0)).to_matrix().to_4x4())
    elif gtype == "cone":
        r = float(dims.get("radius", 0.2))
        h = float(dims.get("height", 0.4))
        obj = create_bmesh_object(name, lambda bm: bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r, radius2=0.0, depth=h))
        obj.data.transform(Euler((math.radians(90.0), 0.0, 0.0)).to_matrix().to_4x4())
    elif gtype in ("sphere", "capsule"):
        r = float(dims.get("radius", 0.2))
        obj = create_bmesh_object(name, lambda bm: bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=max(10, segs // 2), radius=r))
    elif gtype in ("torus", "ring"):
        bpy.ops.mesh.primitive_torus_add(major_radius=float(dims.get("radius", 0.22)), minor_radius=float(dims.get("tubeRadius", 0.04)), location=(0.0, 0.0, 0.0))
        obj = bpy.context.active_object
        obj.name = name
        obj.data.transform(Euler((math.radians(90.0), 0.0, 0.0)).to_matrix().to_4x4())
    else:
        w = float(dims.get("width", 0.4))
        h = float(dims.get("height", 0.3))
        d = float(dims.get("depth", 0.4))
        obj = create_bmesh_object(name, lambda bm: bmesh.ops.create_cube(bm, size=1.0))
        obj.scale = (w, h, d)
        if gtype in ("beveled_panel", "subdivided_hull"):
            bev = obj.modifiers.new(name="Bevel", type='BEVEL')
            bev.width = float(dims.get("bevel", 0.018))
            bev.segments = 2
        if gtype == "subdivided_hull":
            sub = obj.modifiers.new(name="Subsurf", type='SUBSURF')
            sub.levels = 1
            sub.render_levels = 1

    obj.location = loc
    obj.rotation_euler = Euler(rot_rad, 'XYZ')
    scale_arr = comp.get("scale", [1.0, 1.0, 1.0])
    if gtype not in ("box", "beveled_panel", "subdivided_hull"):
        obj.scale = (float(scale_arr[0]), float(scale_arr[1]), float(scale_arr[2]))
    else:
        obj.scale = (obj.scale[0] * float(scale_arr[0]), obj.scale[1] * float(scale_arr[1]), obj.scale[2] * float(scale_arr[2]))

    mat = mat_map.get(comp.get("materialId"))
    if mat and obj.data:
        obj.data.materials.append(mat)
    return obj

def run():
    clear_scene()
    mat_map = build_materials()
    # Root rotated +90 deg X so Three.js Y-up coordinates map natively into Blender Z-up
    adi_root = bpy.data.objects.new(SPEC.get("title", "AdiAstraAssembly"), None)
    bpy.context.collection.objects.link(adi_root)
    adi_root.rotation_euler = Euler((math.radians(90.0), 0.0, 0.0), 'XYZ')

    created_by_id = {}
    pending = []
    cutters = []

    for comp in SPEC["components"]:
        if comp.get("geometryType") == "boolean_cut":
            cutters.append(comp)
            continue
        objs = []
        for idx, (suffix, loc, rot_rad) in enumerate(symmetry_offsets(comp)):
            obj = create_part_object(comp, mat_map, suffix, loc, rot_rad)
            objs.append(obj)
            pending.append((obj, comp.get("parentId"), idx))
        created_by_id[comp["id"]] = objs

    for obj, parent_id, idx in pending:
        parents = created_by_id.get(parent_id) if parent_id else None
        if parents:
            obj.parent = parents[idx % len(parents)]
        else:
            obj.parent = adi_root

    for cutter in cutters:
        dims = cutter.get("dimensions", {})
        target_id = dims.get("cutTargetId") or cutter.get("parentId")
        targets = created_by_id.get(target_id) if target_id else None
        if not targets:
            continue
        for suffix, loc, rot_rad in symmetry_offsets(cutter):
            c_obj = create_part_object(cutter, mat_map, suffix, loc, rot_rad)
            c_obj.parent = adi_root
            for t_obj in targets:
                if t_obj.type == 'MESH':
                    mod = t_obj.modifiers.new(name="AstraBool", type='BOOLEAN')
                    mod.operation = 'UNION' if dims.get("booleanOperation") == "union" else 'DIFFERENCE'
                    mod.object = c_obj
            c_obj.hide_render = True
            c_obj.hide_viewport = True

    bpy.ops.export_scene.gltf(filepath=${JSON.stringify(safeExportName)}, export_format='GLB')

run()
`;
}

/**
 * Validates Python source code with Python's AST module to enforce strict isolation:
 * only safe math/bpy/bmesh/mathutils/json imports, zero filesystem/network/subprocess/eval calls.
 */
export async function validateBlenderScriptAst(script: string): Promise<{ valid: boolean; reason?: string }> {
  const checker = `
import ast, sys
code = sys.stdin.read()
try:
    tree = ast.parse(code)
except SyntaxError as e:
    print(f"SyntaxError: {e}")
    sys.exit(2)

ALLOWED_IMPORTS = {"bpy", "bmesh", "mathutils", "math", "json"}
FORBIDDEN_CALLS = {"open", "exec", "eval", "compile", "__import__", "getattr", "setattr", "delattr", "globals", "locals", "vars", "breakpoint", "input"}

for node in ast.walk(tree):
    if isinstance(node, ast.Import):
        for alias in node.names:
            root = alias.name.split(".")[0]
            if root not in ALLOWED_IMPORTS:
                print(f"Forbidden import: {alias.name}")
                sys.exit(3)
    elif isinstance(node, ast.ImportFrom):
        root = (node.module or "").split(".")[0]
        if root not in ALLOWED_IMPORTS:
            print(f"Forbidden from-import: {node.module}")
            sys.exit(3)
    elif isinstance(node, ast.Attribute):
        if node.attr.startswith("_"):
            print(f"Forbidden private/dunder attribute: {node.attr}")
            sys.exit(4)
    elif isinstance(node, ast.Name):
        if node.id in FORBIDDEN_CALLS or (node.id.startswith("__") and node.id.endswith("__")):
            print(f"Forbidden identifier: {node.id}")
            sys.exit(4)

print("OK")
`;

  return await new Promise((resolve) => {
    const child = spawn("python3", ["-c", checker], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin" },
    });

    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve({ valid: false, reason: "AST validation timed out." });
    }, 5000);

    child.stdout.on("data", (d) => {
      stdout += d.toString();
    });
    child.stderr.on("data", (d) => {
      stderr += d.toString();
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ valid: false, reason: err.message });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0 && stdout.includes("OK")) {
        resolve({ valid: true });
      } else {
        resolve({ valid: false, reason: (stdout || stderr || `AST exited with code ${code}`).trim() });
      }
    });

    child.stdin.write(script);
    child.stdin.end();
  });
}

export interface BlenderExecutionResult {
  script: string;
  astValidated: boolean;
  astReason?: string;
  blenderAvailable: boolean;
  executedNatively: boolean;
  glbBuffer?: Buffer;
  executionNote: string;
}

/**
 * Tool 3: Astra Blender Generator
 * 1. Builds restricted Blender Python script
 * 2. Validates via AST sandbox
 * 3. Executes inside an isolated temp dir with zero server secrets if Blender binary exists;
 *    otherwise returns the validated script cleanly for Geometry Builder fallback.
 */
export async function runAstraBlenderGenerator(
  blueprint: ProceduralAssemblyBlueprint
): Promise<BlenderExecutionResult> {
  const script = generateRestrictedBlenderScript(blueprint, "output.glb");
  const ast = await validateBlenderScriptAst(script);
  const blenderBin = await resolveBlenderBinary();

  if (!ast.valid) {
    return {
      script,
      astValidated: false,
      astReason: ast.reason,
      blenderAvailable: Boolean(blenderBin),
      executedNatively: false,
      executionNote: `Restricted Blender script failed AST security check (${ast.reason}); handing off to Astra Geometry Builder.`,
    };
  }

  if (!blenderBin) {
    return {
      script,
      astValidated: true,
      blenderAvailable: false,
      executedNatively: false,
      executionNote:
        "AST-validated Blender bpy script generated. Blender CLI is unavailable on this host, so Astra Geometry Builder compiles the binary GLB.",
    };
  }

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "adi-blender-"));
  const scriptPath = path.join(tmpDir, "assembly.py");
  const outGlbPath = path.join(tmpDir, "output.glb");

  try {
    await fs.writeFile(scriptPath, script, "utf8");
    await execFileAsync(
      blenderBin,
      ["--background", "--factory-startup", "--python-exit-code", "1", "--python", scriptPath],
      {
        cwd: tmpDir,
        timeout: 35000,
        env: {
          PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin",
          HOME: tmpDir,
          TMPDIR: tmpDir,
        },
      }
    );

    const glbBuffer = await fs.readFile(outGlbPath);
    const check = validateThreeDBinary(glbBuffer, "glb");
    if (!check.valid) {
      throw new Error(check.reason || "Blender output failed GLB binary validation.");
    }

    return {
      script,
      astValidated: true,
      blenderAvailable: true,
      executedNatively: true,
      glbBuffer,
      executionNote: `Executed AST-validated Blender assembly inside isolated sandbox (${glbBuffer.length} bytes GLB).`,
    };
  } catch (err: any) {
    return {
      script,
      astValidated: true,
      blenderAvailable: true,
      executedNatively: false,
      executionNote: `Isolated Blender execution did not produce a valid GLB (${err?.message || "timeout"}); compiling with Astra Geometry Builder.`,
    };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
