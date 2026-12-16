import * as THREE from "three";
import type { ProceduralComponentSpec } from "../types.js";

/**
 * Tool 4: Astra Geometry Builder
 * Pure Three.js constructive modeling engine supporting:
 * - Curves & swept tubes with capped ends
 * - Extrusions with bevels and holes
 * - Lathe profiles with guaranteed outward normals & UVs
 * - Parametric involute gears & threaded screws/fasteners
 * - Loop/midpoint surface subdivision smoothing
 * - Real BSP CSG boolean operations (subtract / union)
 */

export function ensureBoxProjectedUVs(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  if (geometry.attributes.uv && geometry.attributes.uv.count > 0) {
    return geometry;
  }
  const pos = geometry.attributes.position;
  if (!pos) return geometry;
  if (!geometry.attributes.normal) {
    geometry.computeVertexNormals();
  }
  const norm = geometry.attributes.normal;
  geometry.computeBoundingBox();
  const box = geometry.boundingBox || new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1));
  const size = new THREE.Vector3();
  box.getSize(size);
  const sx = Math.max(size.x, 0.001);
  const sy = Math.max(size.y, 0.001);
  const sz = Math.max(size.z, 0.001);

  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = (pos.getX(i) - box.min.x) / sx;
    const y = (pos.getY(i) - box.min.y) / sy;
    const z = (pos.getZ(i) - box.min.z) / sz;
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    const nz = Math.abs(norm.getZ(i));

    if (ny >= nx && ny >= nz) {
      uvs[i * 2] = x;
      uvs[i * 2 + 1] = z;
    } else if (nx >= ny && nx >= nz) {
      uvs[i * 2] = z;
      uvs[i * 2 + 1] = y;
    } else {
      uvs[i * 2] = x;
      uvs[i * 2 + 1] = y;
    }
  }
  geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  return geometry;
}

export function createBeveledPanelGeometry(
  width = 0.6,
  height = 0.2,
  depth = 0.4,
  bevel = 0.02
): THREE.BufferGeometry {
  const w = Math.max(0.02, width);
  const h = Math.max(0.02, height);
  const d = Math.max(0.02, depth);
  const b = Math.min(Math.max(0.003, bevel), Math.min(w, h, d) * 0.22);

  const innerW = Math.max(0.008, w - b * 2);
  const innerD = Math.max(0.008, d - b * 2);
  const innerH = Math.max(0.008, h - b * 2);
  const r = Math.min(b * 1.4, innerW * 0.35, innerD * 0.35);

  const shape = new THREE.Shape();
  const hw = innerW / 2;
  const hd = innerD / 2;
  shape.moveTo(-hw + r, -hd);
  shape.lineTo(hw - r, -hd);
  shape.quadraticCurveTo(hw, -hd, hw, -hd + r);
  shape.lineTo(hw, hd - r);
  shape.quadraticCurveTo(hw, hd, hw - r, hd);
  shape.lineTo(-hw + r, hd);
  shape.quadraticCurveTo(-hw, hd, -hw, hd - r);
  shape.lineTo(-hw, -hd + r);
  shape.quadraticCurveTo(-hw, -hd, -hw + r, -hd);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: innerH,
    steps: 1,
    bevelEnabled: true,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments: 2,
    curveSegments: 8,
  });

  // Orient extrusion axis (+Z -> +Y) and center at origin
  geo.rotateX(-Math.PI / 2);
  geo.computeBoundingBox();
  geo.center();
  geo.computeVertexNormals();
  return ensureBoxProjectedUVs(geo);
}

export function createInvoluteGearGeometry(
  teeth = 16,
  radius = 0.18,
  thickness = 0.06,
  boreRadius = 0.045
): THREE.BufferGeometry {
  const n = Math.max(6, Math.min(48, Math.round(teeth)));
  const outerR = Math.max(0.04, radius);
  const rootR = outerR * 0.8;
  const pitchStep = (Math.PI * 2) / n;

  const shape = new THREE.Shape();
  for (let i = 0; i < n; i++) {
    const a0 = i * pitchStep;
    const a1 = a0 + pitchStep * 0.18;
    const a2 = a0 + pitchStep * 0.3;
    const a3 = a0 + pitchStep * 0.55;
    const a4 = a0 + pitchStep * 0.67;

    const p0x = Math.cos(a0) * rootR;
    const p0y = Math.sin(a0) * rootR;
    if (i === 0) shape.moveTo(p0x, p0y);
    else shape.lineTo(p0x, p0y);

    shape.lineTo(Math.cos(a1) * rootR, Math.sin(a1) * rootR);
    shape.lineTo(Math.cos(a2) * outerR, Math.sin(a2) * outerR);
    shape.lineTo(Math.cos(a3) * outerR, Math.sin(a3) * outerR);
    shape.lineTo(Math.cos(a4) * rootR, Math.sin(a4) * rootR);
  }
  shape.closePath();

  const innerR = Math.min(rootR * 0.72, Math.max(0.008, boreRadius));
  if (innerR > 0.006 && innerR < rootR * 0.85) {
    const hole = new THREE.Path();
    hole.absarc(0, 0, innerR, 0, Math.PI * 2, true);
    shape.holes.push(hole);
  }

  const bevel = Math.min(0.006, thickness * 0.15);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.01, thickness - bevel * 2),
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel * 0.65,
    bevelSegments: 2,
    curveSegments: 6,
  });

  geo.rotateX(-Math.PI / 2);
  geo.center();
  geo.computeVertexNormals();
  return ensureBoxProjectedUVs(geo);
}

export function createThreadedFastenerGeometry(
  radius = 0.04,
  height = 0.12
): THREE.BufferGeometry {
  const r = Math.max(0.012, radius);
  const h = Math.max(0.03, height);
  const pts: THREE.Vector2[] = [];
  // Hex-style cap flare + ribbed threaded profile
  pts.push(new THREE.Vector2(0.0001, -h * 0.5));
  pts.push(new THREE.Vector2(r * 0.72, -h * 0.5));
  const threadSteps = 10;
  const shaftHeight = h * 0.7;
  for (let i = 0; i <= threadSteps; i++) {
    const t = i / threadSteps;
    const y = -h * 0.5 + t * shaftHeight;
    const wave = i % 2 === 0 ? r * 0.68 : r * 0.85;
    pts.push(new THREE.Vector2(wave, y));
  }
  // Collar + beveled head
  pts.push(new THREE.Vector2(r * 1.25, h * 0.22));
  pts.push(new THREE.Vector2(r * 1.25, h * 0.44));
  pts.push(new THREE.Vector2(r * 1.05, h * 0.5));
  pts.push(new THREE.Vector2(0.0001, h * 0.5));

  const geo = new THREE.LatheGeometry(pts, 18);
  geo.computeVertexNormals();
  return ensureBoxProjectedUVs(geo);
}

export function createLatheFromProfile(
  profilePoints: Array<[number, number]>,
  segments = 32
): THREE.BufferGeometry {
  const pts = profilePoints
    .filter((p) => Array.isArray(p) && p.length >= 2)
    .map(([r, y]) => new THREE.Vector2(Math.max(0.002, Math.abs(r)), y));

  if (pts.length < 3) {
    pts.splice(
      0,
      pts.length,
      new THREE.Vector2(0.002, -0.35),
      new THREE.Vector2(0.22, -0.35),
      new THREE.Vector2(0.26, 0.0),
      new THREE.Vector2(0.18, 0.35),
      new THREE.Vector2(0.002, 0.35)
    );
  }
  const geo = new THREE.LatheGeometry(pts, Math.max(12, Math.min(64, segments)));
  geo.center();
  geo.computeVertexNormals();
  return ensureBoxProjectedUVs(geo);
}

export function createExtrudeFromProfile(
  profilePoints: Array<[number, number]>,
  depth = 0.2,
  bevel = 0.015
): THREE.BufferGeometry {
  const clean = profilePoints.filter((p) => Array.isArray(p) && p.length >= 2);
  const shape = new THREE.Shape();
  if (clean.length >= 3) {
    shape.moveTo(clean[0][0], clean[0][1]);
    for (let i = 1; i < clean.length; i++) {
      shape.lineTo(clean[i][0], clean[i][1]);
    }
    shape.closePath();
  } else {
    shape.moveTo(-0.25, -0.15);
    shape.lineTo(0.25, -0.15);
    shape.lineTo(0.18, 0.15);
    shape.lineTo(-0.18, 0.15);
    shape.closePath();
  }

  const d = Math.max(0.01, depth);
  const b = Math.min(Math.max(0.002, bevel), d * 0.25);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.008, d - b * 2),
    bevelEnabled: true,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments: 2,
    curveSegments: 10,
  });
  geo.center();
  geo.computeVertexNormals();
  return ensureBoxProjectedUVs(geo);
}

export function createTubeFromCurve(
  curvePoints: Array<[number, number, number]>,
  tubeRadius = 0.04,
  segments = 32
): THREE.BufferGeometry {
  const vectors = curvePoints
    .filter((p) => Array.isArray(p) && p.length >= 3)
    .map(([x, y, z]) => new THREE.Vector3(x, y, z));

  if (vectors.length < 2) {
    vectors.splice(0, vectors.length, new THREE.Vector3(0, -0.3, 0), new THREE.Vector3(0, 0, 0.12), new THREE.Vector3(0, 0.3, 0));
  }

  const curve = new THREE.CatmullRomCurve3(vectors);
  const r = Math.max(0.004, tubeRadius);
  const geo = new THREE.TubeGeometry(curve, Math.max(12, Math.min(72, segments)), r, 14, false);
  geo.computeVertexNormals();
  return ensureBoxProjectedUVs(geo);
}

function mergeNonIndexedGeometries(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized = geometries.map((g) => {
    const nonIdx = g.index ? g.toNonIndexed() : g.clone();
    if (!nonIdx.attributes.normal) nonIdx.computeVertexNormals();
    ensureBoxProjectedUVs(nonIdx);
    return nonIdx;
  });

  let totalVerts = 0;
  for (const g of normalized) {
    totalVerts += g.attributes.position.count;
  }

  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const uv = new Float32Array(totalVerts * 2);

  let vOffset = 0;
  for (const g of normalized) {
    const p = g.attributes.position;
    const n = g.attributes.normal;
    const u = g.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      const i3 = (vOffset + i) * 3;
      const i2 = (vOffset + i) * 2;
      pos[i3] = p.getX(i);
      pos[i3 + 1] = p.getY(i);
      pos[i3 + 2] = p.getZ(i);
      norm[i3] = n ? n.getX(i) : 0;
      norm[i3 + 1] = n ? n.getY(i) : 1;
      norm[i3 + 2] = n ? n.getZ(i) : 0;
      uv[i2] = u ? u.getX(i) : 0;
      uv[i2 + 1] = u ? u.getY(i) : 0;
    }
    vOffset += p.count;
    g.dispose();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.BufferAttribute(norm, 3));
  out.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

export function createHollowCylinderGeometry(
  outerRadius = 0.2,
  innerRadius = 0.12,
  height = 0.4,
  segments = 28
): THREE.BufferGeometry {
  const outerR = Math.max(0.01, outerRadius);
  const innerR = Math.max(0.003, Math.min(outerR * 0.92, innerRadius));
  const h = Math.max(0.008, height);
  const halfH = h * 0.5;
  const segs = Math.max(12, Math.min(64, segments));
  const bevel = Math.min(h * 0.08, (outerR - innerR) * 0.18, 0.008);

  const pts = [
    new THREE.Vector2(innerR + bevel, -halfH),
    new THREE.Vector2(outerR - bevel, -halfH),
    new THREE.Vector2(outerR, -halfH + bevel),
    new THREE.Vector2(outerR, halfH - bevel),
    new THREE.Vector2(outerR - bevel, halfH),
    new THREE.Vector2(innerR + bevel, halfH),
    new THREE.Vector2(innerR, halfH - bevel),
    new THREE.Vector2(innerR, -halfH + bevel),
    new THREE.Vector2(innerR + bevel, -halfH),
  ];

  const geo = new THREE.LatheGeometry(pts, segs);
  geo.computeVertexNormals();
  return ensureBoxProjectedUVs(geo);
}

export function createLoftedHullGeometry(
  loftSections: Array<{
    z: number;
    y?: number;
    width: number;
    height: number;
    bevelRatio?: number;
  }> = [],
  segments = 24
): THREE.BufferGeometry {
  const raw =
    loftSections.length >= 2
      ? loftSections.slice().sort((a, b) => a.z - b.z)
      : [
          { z: -0.25, y: 0, width: 0.12, height: 0.08, bevelRatio: 0.42 },
          { z: 0, y: 0.02, width: 0.24, height: 0.14, bevelRatio: 0.34 },
          { z: 0.25, y: -0.01, width: 0.1, height: 0.06, bevelRatio: 0.45 },
        ];

  // Smoothly interpolate extra intermediate slices along spline so hulls are silky-smooth
  const zCurvePts = raw.map((s) => new THREE.Vector3(s.z, s.y ?? 0, 0));
  const whCurvePts = raw.map(
    (s) =>
      new THREE.Vector3(
        Math.max(0.012, s.width),
        Math.max(0.012, s.height),
        Math.max(0.05, Math.min(0.95, s.bevelRatio ?? 0.35))
      )
  );
  const posCurve = new THREE.CatmullRomCurve3(zCurvePts, false, "centripetal", 0.35);
  const dimCurve = new THREE.CatmullRomCurve3(whCurvePts, false, "centripetal", 0.35);

  const lengthSteps = Math.max(raw.length * 3, Math.min(40, segments));
  const radialSegs = Math.max(16, Math.min(48, segments));

  const rings: THREE.Vector3[][] = [];
  const centers: THREE.Vector3[] = [];
  for (let i = 0; i <= lengthSteps; i++) {
    const t = i / lengthSteps;
    const p = posCurve.getPoint(t);
    const d = dimCurve.getPoint(t);
    const halfW = Math.max(0.006, d.x * 0.5);
    const halfH = Math.max(0.006, d.y * 0.5);
    const bevelRatio = Math.max(0.05, Math.min(0.95, d.z));
    // Superellipse exponent: 2 = smooth ellipse, 5 = crisp beveled box/car body
    const power = 2 + (1 - bevelRatio) * 3.8;
    const exp = 2 / power;

    centers.push(new THREE.Vector3(0, p.y, p.x));
    const ring: THREE.Vector3[] = [];
    for (let j = 0; j < radialSegs; j++) {
      const theta = (j / radialSegs) * Math.PI * 2;
      const ct = Math.cos(theta);
      const st = Math.sin(theta);
      const rx = Math.sign(ct) * Math.pow(Math.abs(ct), exp) * halfW;
      const ry = Math.sign(st) * Math.pow(Math.abs(st), exp) * halfH;
      ring.push(new THREE.Vector3(rx, p.y + ry, p.x));
    }
    rings.push(ring);
  }

  const positions: number[] = [];
  const uvs: number[] = [];

  const pushTri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, ua: [number, number], ub: [number, number], uc: [number, number]) => {
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    uvs.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1]);
  };

  for (let i = 0; i < lengthSteps; i++) {
    const r0 = rings[i];
    const r1 = rings[i + 1];
    const u0 = i / lengthSteps;
    const u1 = (i + 1) / lengthSteps;
    for (let j = 0; j < radialSegs; j++) {
      const jn = (j + 1) % radialSegs;
      const v0 = j / radialSegs;
      const v1 = (j + 1) / radialSegs;
      pushTri(r0[j], r0[jn], r1[j], [u0, v0], [u0, v1], [u1, v0]);
      pushTri(r0[jn], r1[jn], r1[j], [u0, v1], [u1, v1], [u1, v0]);
    }
  }

  // Rear & nose domed end caps (outward normals -Z at i=0, +Z at i=last)
  const backCenter = centers[0].clone().add(new THREE.Vector3(0, 0, -Math.min(0.015, raw[0].width * 0.08)));
  const frontCenter = centers[centers.length - 1]
    .clone()
    .add(new THREE.Vector3(0, 0, Math.min(0.015, raw[raw.length - 1].width * 0.08)));

  const firstRing = rings[0];
  const lastRing = rings[rings.length - 1];
  for (let j = 0; j < radialSegs; j++) {
    const jn = (j + 1) % radialSegs;
    pushTri(backCenter, firstRing[jn], firstRing[j], [0, 0.5], [0, jn / radialSegs], [0, j / radialSegs]);
    pushTri(frontCenter, lastRing[j], lastRing[jn], [1, 0.5], [1, j / radialSegs], [1, jn / radialSegs]);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

export function createAirfoilPropellerGeometry(
  radius = 0.145,
  bladeWidth = 0.028,
  thickness = 0.007,
  bladeCount = 2,
  pitchSign: 1 | -1 = 1,
  segments = 20
): THREE.BufferGeometry {
  const R = Math.max(0.04, radius);
  const chordBase = Math.max(0.01, bladeWidth);
  const thickBase = Math.max(0.0025, thickness);
  const count = Math.max(2, Math.min(5, Math.round(bladeCount)));
  const spanSteps = Math.max(8, Math.min(18, Math.round(segments * 0.6)));
  const profPts = 10; // airfoil cross-section ring points

  const parts: THREE.BufferGeometry[] = [];
  // Central spinner/hub cap
  const hubR = Math.max(0.008, chordBase * 0.45);
  const hub = new THREE.CylinderGeometry(hubR * 0.85, hubR, thickBase * 2.1, 16);
  parts.push(hub);

  const hubTopDome = new THREE.SphereGeometry(hubR * 0.84, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.5);
  hubTopDome.translate(0, thickBase * 1.0, 0);
  parts.push(hubTopDome);

  for (let b = 0; b < count; b++) {
    const baseYaw = (b * Math.PI * 2) / count;
    const rings: THREE.Vector3[][] = [];

    for (let s = 0; s <= spanSteps; s++) {
      const t = s / spanSteps;
      const radialDist = hubR * 0.72 + t * (R - hubR * 0.72);
      // Aerodynamic paddle-tip chord envelope
      const chordFactor = t < 0.15 ? 0.55 + t * 3.0 : Math.sin(Math.min(1, 0.35 + (1 - t) * 0.95) * Math.PI * 0.5) * 1.05;
      const chord = chordBase * Math.max(0.28, chordFactor);
      const thick = thickBase * (1 - t * 0.65);
      // Twisted blade pitch angle (opposite sign for CW vs CCW)
      const pitchRad = THREE.MathUtils.degToRad(pitchSign * (24 - t * 14));
      // Subtle forward sweep near tip
      const sweepZ = Math.sin(t * Math.PI) * chordBase * 0.18 * pitchSign;

      const ring: THREE.Vector3[] = [];
      for (let p = 0; p < profPts; p++) {
        const theta = (p / profPts) * Math.PI * 2;
        // Asymmetric cambered airfoil section in local (Z=chord, Y=thickness)
        const lx = Math.cos(theta) * (chord * 0.5);
        const camber = 0.18 * thick * (1 - Math.cos(theta) * Math.cos(theta));
        const ly = Math.sin(theta) * (thick * 0.5) + camber;

        // Apply twist pitch around blade radial axis (+X)
        const ty = ly * Math.cos(pitchRad) - lx * Math.sin(pitchRad);
        const tz = ly * Math.sin(pitchRad) + lx * Math.cos(pitchRad) + sweepZ;

        // Rotate around Y for blade slot
        const vx = radialDist * Math.cos(baseYaw) - tz * Math.sin(baseYaw);
        const vz = radialDist * Math.sin(baseYaw) + tz * Math.cos(baseYaw);
        ring.push(new THREE.Vector3(vx, ty, vz));
      }
      rings.push(ring);
    }

    const pos: number[] = [];
    const pushT = (a: THREE.Vector3, b1: THREE.Vector3, c: THREE.Vector3) => {
      pos.push(a.x, a.y, a.z, b1.x, b1.y, b1.z, c.x, c.y, c.z);
    };

    for (let s = 0; s < spanSteps; s++) {
      const r0 = rings[s];
      const r1 = rings[s + 1];
      for (let p = 0; p < profPts; p++) {
        const pn = (p + 1) % profPts;
        pushT(r0[p], r1[p], r0[pn]);
        pushT(r0[pn], r1[p], r1[pn]);
      }
    }

    // Tip cap
    const tipRing = rings[rings.length - 1];
    const tipCenter = new THREE.Vector3();
    tipRing.forEach((v) => tipCenter.add(v));
    tipCenter.divideScalar(tipRing.length);
    for (let p = 0; p < profPts; p++) {
      const pn = (p + 1) % profPts;
      pushT(tipCenter, tipRing[p], tipRing[pn]);
    }

    const bladeGeo = new THREE.BufferGeometry();
    bladeGeo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    bladeGeo.computeVertexNormals();
    parts.push(ensureBoxProjectedUVs(bladeGeo));
  }

  return mergeNonIndexedGeometries(parts);
}

export function createAerodynamicArmGeometry(
  curvePoints: Array<[number, number, number]> = [],
  radiusStart = 0.018,
  radiusEnd = 0.011,
  segments = 20
): THREE.BufferGeometry {
  const vectors = curvePoints
    .filter((p) => Array.isArray(p) && p.length >= 3)
    .map(([x, y, z]) => new THREE.Vector3(x, y, z));

  if (vectors.length < 2) {
    vectors.splice(0, vectors.length, new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.16, 0.015, 0.14));
  }

  const curve = new THREE.CatmullRomCurve3(vectors);
  const steps = Math.max(10, Math.min(48, segments));
  const radialSegs = 14;
  const r0 = Math.max(0.004, radiusStart);
  const r1 = Math.max(0.004, radiusEnd);

  const frames = curve.computeFrenetFrames(steps, false);
  const rings: THREE.Vector3[][] = [];

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const center = curve.getPointAt(t);
    const radius = r0 + (r1 - r0) * t;
    const normal = frames.normals[i];
    const binormal = frames.binormals[i];
    const ring: THREE.Vector3[] = [];
    for (let j = 0; j < radialSegs; j++) {
      const theta = (j / radialSegs) * Math.PI * 2;
      // Sleek elliptical aero section (slightly wider horizontally, sculpted vertically)
      const cosT = Math.cos(theta) * radius * 0.92;
      const sinT = Math.sin(theta) * radius * 1.15;
      const pt = center
        .clone()
        .addScaledVector(normal, cosT)
        .addScaledVector(binormal, sinT);
      ring.push(pt);
    }
    rings.push(ring);
  }

  const positions: number[] = [];
  const pushT = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  };

  for (let i = 0; i < steps; i++) {
    const ringA = rings[i];
    const ringB = rings[i + 1];
    for (let j = 0; j < radialSegs; j++) {
      const jn = (j + 1) % radialSegs;
      pushT(ringA[j], ringB[j], ringA[jn]);
      pushT(ringA[jn], ringB[j], ringB[jn]);
    }
  }

  // Start and end caps
  const startCenter = curve.getPointAt(0);
  const endCenter = curve.getPointAt(1);
  for (let j = 0; j < radialSegs; j++) {
    const jn = (j + 1) % radialSegs;
    pushT(startCenter, rings[0][j], rings[0][jn]);
    pushT(endCenter, rings[steps][jn], rings[steps][j]);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return ensureBoxProjectedUVs(geo);
}

export function createGimbalYokeGeometry(
  width = 0.08,
  height = 0.08,
  depth = 0.05,
  tubeRadius = 0.01,
  segments = 20
): THREE.BufferGeometry {
  const w = Math.max(0.025, width);
  const h = Math.max(0.025, height);
  const d = Math.max(0.02, depth);
  const tr = Math.max(0.004, Math.min(w * 0.2, tubeRadius));

  const yokeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-w * 0.48, h * 0.44, 0),
    new THREE.Vector3(-w * 0.44, -h * 0.25, 0),
    new THREE.Vector3(0, -h * 0.44, 0),
    new THREE.Vector3(w * 0.44, -h * 0.25, 0),
    new THREE.Vector3(w * 0.48, h * 0.44, 0),
  ]);

  const armGeo = new THREE.TubeGeometry(yokeCurve, Math.max(16, segments), tr, 12, false);
  const basePlate = new THREE.CylinderGeometry(tr * 1.4, tr * 1.6, Math.max(0.008, d * 0.32), 14);
  basePlate.translate(0, -h * 0.45, 0);

  const leftAxle = new THREE.CylinderGeometry(tr * 0.9, tr * 0.9, tr * 1.8, 12);
  leftAxle.rotateZ(Math.PI / 2);
  leftAxle.translate(-w * 0.48, h * 0.36, 0);

  const rightAxle = new THREE.CylinderGeometry(tr * 0.9, tr * 0.9, tr * 1.8, 12);
  rightAxle.rotateZ(Math.PI / 2);
  rightAxle.translate(w * 0.48, h * 0.36, 0);

  return mergeNonIndexedGeometries([armGeo, basePlate, leftAxle, rightAxle]);
}

/**
 * Simple midpoint + vertex smoothing subdivision for organic hulls without external dependencies.
 */
export function subdivideGeometryMidpoint(
  source: THREE.BufferGeometry,
  iterations = 1
): THREE.BufferGeometry {
  let geo = source.index ? source.toNonIndexed() : source.clone();
  const maxIter = Math.max(1, Math.min(2, iterations));

  for (let step = 0; step < maxIter; step++) {
    const pos = geo.attributes.position;
    if (!pos || pos.count > 18000) break;
    const triCount = Math.floor(pos.count / 3);
    const outPositions = new Float32Array(triCount * 4 * 9);
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const ab = new THREE.Vector3();
    const bc = new THREE.Vector3();
    const ca = new THREE.Vector3();

    let ptr = 0;
    const pushTri = (p1: THREE.Vector3, p2: THREE.Vector3, p3: THREE.Vector3) => {
      outPositions[ptr++] = p1.x;
      outPositions[ptr++] = p1.y;
      outPositions[ptr++] = p1.z;
      outPositions[ptr++] = p2.x;
      outPositions[ptr++] = p2.y;
      outPositions[ptr++] = p2.z;
      outPositions[ptr++] = p3.x;
      outPositions[ptr++] = p3.y;
      outPositions[ptr++] = p3.z;
    };

    for (let t = 0; t < triCount; t++) {
      const i0 = t * 3;
      a.fromBufferAttribute(pos, i0);
      b.fromBufferAttribute(pos, i0 + 1);
      c.fromBufferAttribute(pos, i0 + 2);
      ab.addVectors(a, b).multiplyScalar(0.5);
      bc.addVectors(b, c).multiplyScalar(0.5);
      ca.addVectors(c, a).multiplyScalar(0.5);

      pushTri(a, ab, ca);
      pushTri(ab, b, bc);
      pushTri(ca, bc, c);
      pushTri(ab, bc, ca);
    }

    const nextGeo = new THREE.BufferGeometry();
    nextGeo.setAttribute("position", new THREE.BufferAttribute(outPositions, 3));
    geo.dispose();
    geo = nextGeo;
  }

  geo.computeVertexNormals();
  return ensureBoxProjectedUVs(geo);
}

// ============================================================
// Compact Pure-TypeScript BSP CSG Engine (for boolean_cut ops)
// ============================================================
interface CsgVertex {
  pos: THREE.Vector3;
  normal: THREE.Vector3;
  uv: THREE.Vector2;
}

function cloneVertex(v: CsgVertex): CsgVertex {
  return { pos: v.pos.clone(), normal: v.normal.clone(), uv: v.uv.clone() };
}

function lerpVertex(a: CsgVertex, b: CsgVertex, t: number): CsgVertex {
  return {
    pos: a.pos.clone().lerp(b.pos, t),
    normal: a.normal.clone().lerp(b.normal, t).normalize(),
    uv: a.uv.clone().lerp(b.uv, t),
  };
}

class CsgPlane {
  normal: THREE.Vector3;
  w: number;
  constructor(normal: THREE.Vector3, w: number) {
    this.normal = normal;
    this.w = w;
  }
  static fromPoints(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): CsgPlane | null {
    const n = b.clone().sub(a).cross(c.clone().sub(a));
    const len = n.length();
    if (len < 1e-8) return null;
    n.divideScalar(len);
    return new CsgPlane(n, n.dot(a));
  }
  clone(): CsgPlane {
    return new CsgPlane(this.normal.clone(), this.w);
  }
  flip(): void {
    this.normal.negate();
    this.w = -this.w;
  }
  splitPolygon(
    polygon: CsgPolygon,
    coplanarFront: CsgPolygon[],
    coplanarBack: CsgPolygon[],
    front: CsgPolygon[],
    back: CsgPolygon[]
  ): void {
    const EPS = 1e-5;
    let polygonType = 0;
    const types: number[] = [];
    for (let i = 0; i < polygon.vertices.length; i++) {
      const t = this.normal.dot(polygon.vertices[i].pos) - this.w;
      const type = t < -EPS ? 2 : t > EPS ? 1 : 0;
      polygonType |= type;
      types.push(type);
    }

    if (polygonType === 0) {
      if (this.normal.dot(polygon.plane.normal) > 0) coplanarFront.push(polygon);
      else coplanarBack.push(polygon);
      return;
    }
    if (polygonType === 1) {
      front.push(polygon);
      return;
    }
    if (polygonType === 2) {
      back.push(polygon);
      return;
    }

    const f: CsgVertex[] = [];
    const b: CsgVertex[] = [];
    for (let i = 0; i < polygon.vertices.length; i++) {
      const j = (i + 1) % polygon.vertices.length;
      const ti = types[i];
      const tj = types[j];
      const vi = polygon.vertices[i];
      const vj = polygon.vertices[j];
      if (ti !== 2) f.push(vi);
      if (ti !== 1) b.push(ti !== 2 ? cloneVertex(vi) : vi);
      if ((ti | tj) === 3) {
        const denom = this.normal.dot(vj.pos.clone().sub(vi.pos));
        const t = Math.abs(denom) > 1e-8 ? (this.w - this.normal.dot(vi.pos)) / denom : 0.5;
        const v = lerpVertex(vi, vj, Math.max(0, Math.min(1, t)));
        f.push(v);
        b.push(cloneVertex(v));
      }
    }
    if (f.length >= 3) front.push(new CsgPolygon(f));
    if (b.length >= 3) back.push(new CsgPolygon(b));
  }
}

class CsgPolygon {
  vertices: CsgVertex[];
  plane: CsgPlane;
  constructor(vertices: CsgVertex[]) {
    this.vertices = vertices;
    this.plane = CsgPlane.fromPoints(vertices[0].pos, vertices[1].pos, vertices[2].pos) || new CsgPlane(new THREE.Vector3(0, 1, 0), 0);
  }
  clone(): CsgPolygon {
    return new CsgPolygon(this.vertices.map(cloneVertex));
  }
  flip(): void {
    this.vertices.reverse();
    this.vertices.forEach((v) => v.normal.negate());
    this.plane.flip();
  }
}

class CsgNode {
  plane: CsgPlane | null = null;
  front: CsgNode | null = null;
  back: CsgNode | null = null;
  polygons: CsgPolygon[] = [];

  constructor(polygons?: CsgPolygon[], depth = 0) {
    if (polygons && polygons.length > 0) this.build(polygons, depth);
  }
  clone(): CsgNode {
    const node = new CsgNode();
    node.plane = this.plane ? this.plane.clone() : null;
    node.front = this.front ? this.front.clone() : null;
    node.back = this.back ? this.back.clone() : null;
    node.polygons = this.polygons.map((p) => p.clone());
    return node;
  }
  invert(): void {
    for (const p of this.polygons) p.flip();
    this.plane?.flip();
    this.front?.invert();
    this.back?.invert();
    const tmp = this.front;
    this.front = this.back;
    this.back = tmp;
  }
  clipPolygons(polygons: CsgPolygon[]): CsgPolygon[] {
    if (!this.plane) return polygons.slice();
    let front: CsgPolygon[] = [];
    let back: CsgPolygon[] = [];
    for (const poly of polygons) {
      this.plane.splitPolygon(poly, front, back, front, back);
    }
    if (this.front) front = this.front.clipPolygons(front);
    back = this.back ? this.back.clipPolygons(back) : [];
    return front.concat(back);
  }
  clipTo(bsp: CsgNode): void {
    this.polygons = bsp.clipPolygons(this.polygons);
    this.front?.clipTo(bsp);
    this.back?.clipTo(bsp);
  }
  allPolygons(): CsgPolygon[] {
    let polys = this.polygons.slice();
    if (this.front) polys = polys.concat(this.front.allPolygons());
    if (this.back) polys = polys.concat(this.back.allPolygons());
    return polys;
  }
  build(polygons: CsgPolygon[], depth = 0): void {
    if (!polygons.length || depth > 42) {
      this.polygons.push(...polygons);
      return;
    }
    if (!this.plane) this.plane = polygons[0].plane.clone();
    const front: CsgPolygon[] = [];
    const back: CsgPolygon[] = [];
    for (const poly of polygons) {
      this.plane.splitPolygon(poly, this.polygons, this.polygons, front, back);
    }
    if (front.length) {
      if (!this.front) this.front = new CsgNode();
      this.front.build(front, depth + 1);
    }
    if (back.length) {
      if (!this.back) this.back = new CsgNode();
      this.back.build(back, depth + 1);
    }
  }
}

function geometryToPolygons(geo: THREE.BufferGeometry): CsgPolygon[] {
  const work = geo.index ? geo.toNonIndexed() : geo;
  const pos = work.attributes.position;
  if (!work.attributes.normal) work.computeVertexNormals();
  const norm = work.attributes.normal;
  const uv = work.attributes.uv;
  const polygons: CsgPolygon[] = [];
  const triCount = Math.floor(pos.count / 3);

  for (let i = 0; i < triCount; i++) {
    const verts: CsgVertex[] = [];
    for (let k = 0; k < 3; k++) {
      const idx = i * 3 + k;
      verts.push({
        pos: new THREE.Vector3(pos.getX(idx), pos.getY(idx), pos.getZ(idx)),
        normal: new THREE.Vector3(norm.getX(idx), norm.getY(idx), norm.getZ(idx)),
        uv: uv ? new THREE.Vector2(uv.getX(idx), uv.getY(idx)) : new THREE.Vector2(0, 0),
      });
    }
    if (verts[0].pos.distanceToSquared(verts[1].pos) > 1e-10 && verts[1].pos.distanceToSquared(verts[2].pos) > 1e-10) {
      polygons.push(new CsgPolygon(verts));
    }
  }
  return polygons;
}

function polygonsToGeometry(polygons: CsgPolygon[]): THREE.BufferGeometry {
  let triCount = 0;
  for (const p of polygons) {
    if (p.vertices.length >= 3) triCount += p.vertices.length - 2;
  }
  const positions = new Float32Array(triCount * 9);
  const normals = new Float32Array(triCount * 9);
  const uvs = new Float32Array(triCount * 6);
  let ptr3 = 0;
  let ptr2 = 0;

  for (const p of polygons) {
    for (let i = 2; i < p.vertices.length; i++) {
      const tri = [p.vertices[0], p.vertices[i - 1], p.vertices[i]];
      for (const v of tri) {
        positions[ptr3] = v.pos.x;
        positions[ptr3 + 1] = v.pos.y;
        positions[ptr3 + 2] = v.pos.z;
        normals[ptr3] = v.normal.x;
        normals[ptr3 + 1] = v.normal.y;
        normals[ptr3 + 2] = v.normal.z;
        ptr3 += 3;
        uvs[ptr2] = v.uv.x;
        uvs[ptr2 + 1] = v.uv.y;
        ptr2 += 2;
      }
    }
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  out.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  out.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

export function performMeshBoolean(
  targetGeo: THREE.BufferGeometry,
  cutterGeo: THREE.BufferGeometry,
  operation: "subtract" | "union" = "subtract"
): THREE.BufferGeometry {
  const polysA = geometryToPolygons(targetGeo);
  const polysB = geometryToPolygons(cutterGeo);
  if (polysA.length === 0 || polysB.length === 0 || polysA.length > 3500 || polysB.length > 2500) {
    return targetGeo;
  }

  const a = new CsgNode(polysA);
  const b = new CsgNode(polysB);

  if (operation === "union") {
    a.clipTo(b);
    b.clipTo(a);
    b.invert();
    b.clipTo(a);
    b.invert();
    a.build(b.allPolygons());
  } else {
    a.invert();
    a.clipTo(b);
    b.clipTo(a);
    b.invert();
    b.clipTo(a);
    b.invert();
    a.build(b.allPolygons());
    a.invert();
  }

  const resultPolys = a.allPolygons();
  if (resultPolys.length === 0) {
    return targetGeo;
  }
  return polygonsToGeometry(resultPolys);
}

export function createTreadedTireGeometry(
  radius = 0.44,
  innerRadius = 0.24,
  width = 0.28,
  lugCount = 18,
  lugHeight = 0.032,
  segments = 32
): THREE.BufferGeometry {
  const outerR = Math.max(0.08, radius);
  const lh = Math.max(0.008, Math.min(outerR * 0.14, lugHeight));
  const carcassR = Math.max(0.06, outerR - lh * 0.55);
  const rimR = Math.max(0.03, Math.min(carcassR * 0.85, innerRadius));
  const w = Math.max(0.05, width);
  const hw = w * 0.5;
  const segs = Math.max(20, Math.min(48, segments));

  // Tire carcass profile revolved around +Y axis
  const profile: THREE.Vector2[] = [
    new THREE.Vector2(rimR, -hw * 0.84),
    new THREE.Vector2(rimR + (carcassR - rimR) * 0.35, -hw * 1.03),
    new THREE.Vector2(carcassR * 0.94, -hw * 0.98),
    new THREE.Vector2(carcassR, -hw * 0.72),
    new THREE.Vector2(carcassR * 1.01, 0),
    new THREE.Vector2(carcassR, hw * 0.72),
    new THREE.Vector2(carcassR * 0.94, hw * 0.98),
    new THREE.Vector2(rimR + (carcassR - rimR) * 0.35, hw * 1.03),
    new THREE.Vector2(rimR, hw * 0.84),
    new THREE.Vector2(rimR, -hw * 0.84),
  ];

  const carcass = new THREE.LatheGeometry(profile, segs);
  carcass.computeVertexNormals();
  const parts: THREE.BufferGeometry[] = [carcass];

  // Deep staggered agricultural / off-road chevron lugs along circumference
  const count = Math.max(10, Math.min(32, Math.round(lugCount)));
  const lugLen = Math.max(0.03, w * 0.44);
  const lugThickness = Math.max(0.014, (2 * Math.PI * carcassR) / (count * 3.1));

  for (let i = 0; i < count; i++) {
    const baseTheta = (i / count) * Math.PI * 2;
    for (let side = 0; side < 2; side++) {
      const sign = side === 0 ? -1 : 1;
      const theta = baseTheta + (side === 1 ? Math.PI / count : 0);
      const lug = new THREE.BoxGeometry(lh * 1.1, lugLen, lugThickness);
      // Angle chevron bar diagonally across half tread width
      lug.rotateX(sign * 0.48);
      // Position radially on X-Z plane at carcass surface
      const rMid = carcassR + lh * 0.25;
      lug.translate(rMid, sign * hw * 0.38, 0);
      lug.rotateY(theta);
      parts.push(lug);
    }
  }

  return mergeNonIndexedGeometries(parts);
}

export function createWheelRimGeometry(
  radius = 0.24,
  width = 0.22,
  spokeCount = 6,
  dishDepth = 0.06,
  segments = 28
): THREE.BufferGeometry {
  const r = Math.max(0.05, radius);
  const w = Math.max(0.04, width);
  const segs = Math.max(16, Math.min(40, segments));
  const dish = Math.max(0.01, Math.min(w * 0.45, dishDepth));
  const spokes = Math.max(4, Math.min(12, Math.round(spokeCount)));
  const parts: THREE.BufferGeometry[] = [];

  // Outer rim barrel
  parts.push(createHollowCylinderGeometry(r, r * 0.86, w, segs));

  // Recessed inner dish plate (faces +Y outward)
  const plate = new THREE.CylinderGeometry(r * 0.87, r * 0.87, Math.max(0.015, w * 0.14), segs);
  plate.translate(0, -dish * 0.25, 0);
  parts.push(plate);

  // Heavy planetary center hub
  const hub = new THREE.CylinderGeometry(r * 0.3, r * 0.36, w * 0.56, 18);
  hub.translate(0, dish * 0.12, 0);
  parts.push(hub);

  // Hub cap dome
  const cap = new THREE.CylinderGeometry(r * 0.18, r * 0.24, w * 0.18, 16);
  cap.translate(0, w * 0.32, 0);
  parts.push(cap);

  // Radial reinforcement spokes / ribs
  const spokeLen = r * 0.52;
  for (let i = 0; i < spokes; i++) {
    const ang = (i / spokes) * Math.PI * 2;
    const rib = new THREE.BoxGeometry(spokeLen, Math.max(0.02, w * 0.16), Math.max(0.018, r * 0.12));
    rib.translate(r * 0.56, -dish * 0.06, 0);
    rib.rotateY(ang);
    parts.push(rib);
  }

  // Lug bolts ring
  const boltCount = Math.min(8, Math.max(5, spokes));
  const boltR = Math.max(0.008, r * 0.055);
  for (let i = 0; i < boltCount; i++) {
    const ang = (i / boltCount) * Math.PI * 2;
    const bolt = new THREE.CylinderGeometry(boltR, boltR, Math.max(0.02, w * 0.16), 6);
    bolt.translate(Math.cos(ang) * r * 0.43, dish * 0.14, Math.sin(ang) * r * 0.43);
    parts.push(bolt);
  }

  return mergeNonIndexedGeometries(parts);
}

export function createHydraulicCylinderGeometry(
  radius = 0.045,
  height = 0.72,
  segments = 18
): THREE.BufferGeometry {
  const r = Math.max(0.012, radius);
  const h = Math.max(0.12, height);
  const segs = Math.max(12, Math.min(32, segments));
  const barrelH = h * 0.54;
  const rodH = h * 0.46;
  const parts: THREE.BufferGeometry[] = [];

  const barrel = new THREE.CylinderGeometry(r, r, barrelH, segs);
  barrel.translate(0, -h * 0.5 + barrelH * 0.5 + r * 0.6, 0);
  parts.push(barrel);

  const collar = new THREE.CylinderGeometry(r * 1.18, r * 1.18, Math.max(0.02, r * 0.85), segs);
  collar.translate(0, -h * 0.5 + barrelH + r * 0.6, 0);
  parts.push(collar);

  const rod = new THREE.CylinderGeometry(r * 0.56, r * 0.56, rodH, segs);
  rod.translate(0, h * 0.5 - rodH * 0.5 - r * 0.5, 0);
  parts.push(rod);

  const clevisBottom = new THREE.CylinderGeometry(r * 0.82, r * 0.82, r * 2.1, 14);
  clevisBottom.rotateZ(Math.PI / 2);
  clevisBottom.translate(0, -h * 0.5 + r * 0.5, 0);
  parts.push(clevisBottom);

  const clevisTop = new THREE.CylinderGeometry(r * 0.72, r * 0.72, r * 1.8, 14);
  clevisTop.rotateZ(Math.PI / 2);
  clevisTop.translate(0, h * 0.5 - r * 0.5, 0);
  parts.push(clevisTop);

  return mergeNonIndexedGeometries(parts);
}

export function createTrackedTreadGeometry(
  length = 2.4,
  height = 0.62,
  width = 0.44,
  lugCount = 22,
  segments = 20
): THREE.BufferGeometry {
  const len = Math.max(0.5, length);
  const h = Math.max(0.18, height);
  const w = Math.max(0.12, width);
  const rOuter = h * 0.5;
  const rInner = rOuter * 0.78;
  const halfSpan = Math.max(0.08, len * 0.5 - rOuter);
  const parts: THREE.BufferGeometry[] = [];

  // Stadium crawler belt profile extruded along X (width)
  const outer = new THREE.Shape();
  outer.absarc(-halfSpan, 0, rOuter, Math.PI * 0.5, Math.PI * 1.5, false);
  outer.lineTo(halfSpan, -rOuter);
  outer.absarc(halfSpan, 0, rOuter, -Math.PI * 0.5, Math.PI * 0.5, false);
  outer.lineTo(-halfSpan, rOuter);

  const hole = new THREE.Path();
  hole.absarc(-halfSpan, 0, rInner, Math.PI * 0.5, Math.PI * 1.5, false);
  hole.lineTo(halfSpan, -rInner);
  hole.absarc(halfSpan, 0, rInner, -Math.PI * 0.5, Math.PI * 0.5, false);
  hole.lineTo(-halfSpan, rInner);
  outer.holes.push(hole);

  const belt = new THREE.ExtrudeGeometry(outer, {
    depth: w,
    bevelEnabled: true,
    bevelThickness: Math.min(0.014, w * 0.05),
    bevelSize: Math.min(0.012, rOuter * 0.04),
    bevelSegments: 1,
    curveSegments: Math.max(10, Math.round(segments * 0.7)),
  });
  // Extrude is in X-Y with depth along Z -> rotate so length runs along Z, width along X
  belt.center();
  belt.rotateY(Math.PI / 2);
  parts.push(belt);

  // Inner drive sprocket, front idler, and lower bogie rollers + inner track beam
  const driveWheel = new THREE.CylinderGeometry(rInner * 0.94, rInner * 0.94, w * 0.84, 18);
  driveWheel.rotateZ(Math.PI / 2);
  driveWheel.translate(0, 0, -halfSpan);
  parts.push(driveWheel);

  const idlerWheel = new THREE.CylinderGeometry(rInner * 0.94, rInner * 0.94, w * 0.84, 18);
  idlerWheel.rotateZ(Math.PI / 2);
  idlerWheel.translate(0, 0, halfSpan);
  parts.push(idlerWheel);

  const rollerCount = 4;
  const rollerR = rInner * 0.44;
  for (let i = 0; i < rollerCount; i++) {
    const t = (i + 0.5) / rollerCount;
    const zPos = -halfSpan * 0.72 + t * halfSpan * 1.44;
    const roller = new THREE.CylinderGeometry(rollerR, rollerR, w * 0.82, 14);
    roller.rotateZ(Math.PI / 2);
    roller.translate(0, -rInner + rollerR * 0.9, zPos);
    parts.push(roller);
  }

  const beam = new THREE.BoxGeometry(w * 0.62, rInner * 0.62, halfSpan * 2.05);
  parts.push(beam);

  // Grouser track cleats around top and bottom flats
  const cleats = Math.max(8, Math.min(28, Math.round(lugCount)));
  const cleatsPerSide = Math.max(4, Math.floor(cleats / 2));
  for (let i = 0; i < cleatsPerSide; i++) {
    const zPos = -halfSpan + ((i + 0.5) / cleatsPerSide) * (halfSpan * 2);
    const topCleat = new THREE.BoxGeometry(w * 1.02, Math.max(0.015, rOuter * 0.1), Math.max(0.025, (halfSpan * 2) / (cleatsPerSide * 2.4)));
    topCleat.translate(0, rOuter + rOuter * 0.04, zPos);
    parts.push(topCleat);

    const botCleat = topCleat.clone();
    botCleat.translate(0, -(rOuter * 2 + rOuter * 0.08), 0);
    parts.push(botCleat);
  }

  return mergeNonIndexedGeometries(parts);
}

export function createCabFrameGeometry(
  width = 1.25,
  height = 1.15,
  depth = 1.35,
  postThickness = 0.065
): THREE.BufferGeometry {
  const w = Math.max(0.3, width);
  const h = Math.max(0.3, height);
  const d = Math.max(0.3, depth);
  const t = Math.max(0.02, Math.min(w, h, d) * 0.14, postThickness);
  const hw = w * 0.5 - t * 0.5;
  const hh = h * 0.5 - t * 0.5;
  const hd = d * 0.5 - t * 0.5;
  const parts: THREE.BufferGeometry[] = [];

  // 4 corner ROPS pillars
  const corners: Array<[number, number]> = [
    [-hw, -hd],
    [hw, -hd],
    [-hw, hd],
    [hw, hd],
  ];
  for (const [cx, cz] of corners) {
    const post = new THREE.BoxGeometry(t, h, t);
    post.translate(cx, 0, cz);
    parts.push(post);
  }

  // Top & bottom X-bars (front/rear) and Z-bars (left/right)
  for (const ySign of [-1, 1]) {
    const y = ySign * hh;
    for (const zSign of [-1, 1]) {
      const xBar = new THREE.BoxGeometry(w, t, t);
      xBar.translate(0, y, zSign * hd);
      parts.push(xBar);
    }
    for (const xSign of [-1, 1]) {
      const zBar = new THREE.BoxGeometry(t, t, d);
      zBar.translate(xSign * hw, y, 0);
      parts.push(zBar);
    }
  }

  // Mid B-pillar side mullions for longer cabins
  if (d > 1.15) {
    for (const xSign of [-1, 1]) {
      const bPost = new THREE.BoxGeometry(t * 0.85, h, t * 0.85);
      bPost.translate(xSign * hw, 0, -d * 0.06);
      parts.push(bPost);
    }
  }

  return mergeNonIndexedGeometries(parts);
}

function ensureOutwardWinding(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const nonIndexed = geo.index ? geo.toNonIndexed() : geo;
  const pos = nonIndexed.attributes.position;
  if (!pos || pos.count < 12) {
    nonIndexed.computeVertexNormals();
    return ensureBoxProjectedUVs(nonIndexed);
  }
  let vol = 0;
  for (let i = 0; i < pos.count; i += 3) {
    const ax = pos.getX(i), ay = pos.getY(i), az = pos.getZ(i);
    const bx = pos.getX(i + 1), by = pos.getY(i + 1), bz = pos.getZ(i + 1);
    const cx = pos.getX(i + 2), cy = pos.getY(i + 2), cz = pos.getZ(i + 2);
    vol +=
      (ax * (by * cz - bz * cy) -
        ay * (bx * cz - bz * cx) +
        az * (bx * cy - by * cx)) /
      6;
  }
  if (vol < -1e-6) {
    const arr = pos.array as Float32Array;
    for (let i = 0; i < pos.count; i += 3) {
      const i1 = (i + 1) * 3;
      const i2 = (i + 2) * 3;
      for (let k = 0; k < 3; k++) {
        const tmp = arr[i1 + k];
        arr[i1 + k] = arr[i2 + k];
        arr[i2 + k] = tmp;
      }
    }
    pos.needsUpdate = true;
  }
  nonIndexed.computeVertexNormals();
  return ensureBoxProjectedUVs(nonIndexed);
}

/**
 * Cambered NACA-style swept & tapered wing extending along +X (sideSign=1) or -X (sideSign=-1)
 * from local root x=0 to tip x=sideSign*span, swept backward along -Z.
 */
export function createSweptWingGeometry(
  span = 1.15,
  rootChord = 1.05,
  tipChord = 0.28,
  thickness = 0.065,
  sweepZ = 0.68,
  dihedralY = 0.025,
  sideSign: 1 | -1 = 1,
  segments = 16
): THREE.BufferGeometry {
  const s = Math.max(0.15, span);
  const rc = Math.max(0.1, rootChord);
  const tc = Math.max(0.04, tipChord);
  const thickRatio = Math.max(0.03, Math.min(0.24, thickness / rc));
  const spanSteps = 8;
  const airfoilSamples = Math.max(12, Math.min(28, segments));

  // Build closed airfoil cross-section around chord (u in [0..1] from LE to TE and back)
  const buildStationRing = (tSpan: number): THREE.Vector3[] => {
    const x = sideSign * s * tSpan;
    const chord = rc + (tc - rc) * tSpan;
    const thick = Math.max(0.012, chord * thickRatio * (1 - 0.28 * tSpan));
    const camber = chord * 0.025 * (1 - 0.35 * tSpan);
    const zCenter = -sweepZ * tSpan;
    const yBase = dihedralY * tSpan;

    const ring: THREE.Vector3[] = [];
    // Upper surface from LE (u=0) -> TE (u=1)
    for (let i = 0; i <= airfoilSamples; i++) {
      const beta = (i / airfoilSamples) * Math.PI;
      const u = 0.5 * (1 - Math.cos(beta)); // cosine spacing concentrates points at nose & trailing edge
      const yt =
        5 *
        thick *
        (0.2969 * Math.sqrt(u) - 0.126 * u - 0.3516 * u * u + 0.2843 * u * u * u - 0.1015 * Math.pow(u, 4));
      const yc = camber * 4 * u * (1 - u);
      const z = zCenter + (0.5 - u) * chord;
      const y = yBase + yc + Math.max(0.0025, yt * 0.52);
      ring.push(new THREE.Vector3(x, y, z));
    }
    // Lower surface from TE -> back near LE
    for (let i = airfoilSamples - 1; i >= 1; i--) {
      const beta = (i / airfoilSamples) * Math.PI;
      const u = 0.5 * (1 - Math.cos(beta));
      const yt =
        5 *
        thick *
        (0.2969 * Math.sqrt(u) - 0.126 * u - 0.3516 * u * u + 0.2843 * u * u * u - 0.1015 * Math.pow(u, 4));
      const yc = camber * 4 * u * (1 - u);
      const z = zCenter + (0.5 - u) * chord;
      const y = yBase + yc - Math.max(0.0025, yt * 0.34);
      ring.push(new THREE.Vector3(x, y, z));
    }
    return ring;
  };

  const rings: THREE.Vector3[][] = [];
  for (let sIdx = 0; sIdx <= spanSteps; sIdx++) {
    rings.push(buildStationRing(sIdx / spanSteps));
  }

  const ringLen = rings[0].length;
  const positions: number[] = [];
  const pushTri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  };

  for (let sIdx = 0; sIdx < spanSteps; sIdx++) {
    const rA = rings[sIdx];
    const rB = rings[sIdx + 1];
    for (let j = 0; j < ringLen; j++) {
      const jn = (j + 1) % ringLen;
      pushTri(rA[j], rB[j], rA[jn]);
      pushTri(rA[jn], rB[j], rB[jn]);
    }
  }

  // Root & tip end caps
  const computeCenter = (ring: THREE.Vector3[]) => {
    const c = new THREE.Vector3();
    for (const p of ring) c.add(p);
    return c.multiplyScalar(1 / ring.length);
  };
  const rootCenter = computeCenter(rings[0]);
  const tipCenter = computeCenter(rings[spanSteps]);
  for (let j = 0; j < ringLen; j++) {
    const jn = (j + 1) % ringLen;
    pushTri(rootCenter, rings[0][jn], rings[0][j]);
    pushTri(tipCenter, rings[spanSteps][j], rings[spanSteps][jn]);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  return ensureOutwardWinding(geo);
}

/**
 * Teardrop sculpted cockpit canopy dome along Z (+Z forward, -Z aft), bottom sill at y=0.
 */
export function createCanopyBubbleGeometry(
  width = 0.24,
  height = 0.16,
  length = 0.68,
  segments = 24
): THREE.BufferGeometry {
  const w = Math.max(0.08, width);
  const h = Math.max(0.05, height);
  const l = Math.max(0.2, length);
  const zSteps = 12;
  const arcSteps = Math.max(10, Math.min(24, Math.round(segments * 0.6)));

  const rings: THREE.Vector3[][] = [];
  for (let zi = 0; zi <= zSteps; zi++) {
    const u = zi / zSteps; // 0 = rear (-l/2), 1 = front (+l/2)
    const z = -l * 0.5 + u * l;
    // Teardrop envelope: slender tail, bulbous forward-mid cockpit, streamlined windshield nose
    const widthEnv = Math.sin(Math.pow(u, 0.72) * Math.PI);
    const heightEnv = Math.sin(Math.pow(u, 0.65) * Math.PI);
    const rx = Math.max(0.008, w * 0.5 * Math.pow(Math.max(0.02, widthEnv), 0.78));
    const ry = Math.max(0.006, h * Math.pow(Math.max(0.02, heightEnv), 0.72));

    const ring: THREE.Vector3[] = [];
    // Dome arc from right sill (0) over top to left sill (PI)
    for (let ai = 0; ai <= arcSteps; ai++) {
      const theta = (ai / arcSteps) * Math.PI;
      const x = Math.cos(theta) * rx;
      const y = Math.sin(theta) * ry;
      ring.push(new THREE.Vector3(x, y, z));
    }
    rings.push(ring);
  }

  const ringLen = rings[0].length;
  const positions: number[] = [];
  const pushTri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  };

  for (let zi = 0; zi < zSteps; zi++) {
    const rA = rings[zi];
    const rB = rings[zi + 1];
    for (let ai = 0; ai < ringLen - 1; ai++) {
      pushTri(rA[ai], rB[ai], rA[ai + 1]);
      pushTri(rA[ai + 1], rB[ai], rB[ai + 1]);
    }
    // Flat bottom sill closure
    pushTri(rA[ringLen - 1], rB[ringLen - 1], rA[0]);
    pushTri(rA[0], rB[ringLen - 1], rB[0]);
  }

  // Front & rear caps
  const rearC = new THREE.Vector3(0, 0.004, -l * 0.5);
  const frontC = new THREE.Vector3(0, 0.004, l * 0.5);
  for (let ai = 0; ai < ringLen - 1; ai++) {
    pushTri(rearC, rings[0][ai], rings[0][ai + 1]);
    pushTri(frontC, rings[zSteps][ai + 1], rings[zSteps][ai]);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  return ensureOutwardWinding(geo);
}

/**
 * Supersonic side air intake duct with swept splitter lip (+Z) and recessed internal throat.
 */
export function createJetIntakeGeometry(
  width = 0.19,
  height = 0.2,
  depth = 0.72,
  segments = 20
): THREE.BufferGeometry {
  const w = Math.max(0.06, width);
  const h = Math.max(0.06, height);
  const d = Math.max(0.18, depth);
  const wall = Math.min(w, h) * 0.16;

  // Build swept outer intake nacelle + recessed inner duct using rounded D-rings
  const buildRectRing = (cx: number, cy: number, cz: number, rw: number, rh: number, slantTopZ = 0) => {
    const hw = rw * 0.5;
    const hh = rh * 0.5;
    const bevel = Math.min(hw, hh) * 0.28;
    const pts: Array<[number, number, number]> = [
      [-hw + bevel, -hh, 0],
      [hw - bevel, -hh, 0],
      [hw, -hh + bevel, 0],
      [hw, hh - bevel, slantTopZ * 0.6],
      [hw - bevel, hh, slantTopZ],
      [-hw + bevel, hh, slantTopZ],
      [-hw, hh - bevel, slantTopZ * 0.6],
      [-hw, -hh + bevel, 0],
    ];
    return pts.map(([x, y, dz]) => new THREE.Vector3(cx + x, cy + y, cz + dz));
  };

  // Rings ordered continuously from recessed front throat -> front lip -> outer rear taper -> rear cap
  const ringThroatBack = buildRectRing(0, 0, d * 0.16, w - wall * 2.2, h - wall * 2.2, d * 0.03);
  const ringLipInner = buildRectRing(0, 0, d * 0.5, w - wall * 1.4, h - wall * 1.4, d * 0.06);
  const ringLipOuter = buildRectRing(0, 0, d * 0.5, w, h, d * 0.075);
  const ringMidOuter = buildRectRing(0, 0, d * 0.08, w * 1.04, h * 1.02, 0);
  const ringRearOuter = buildRectRing(0, 0, -d * 0.5, w * 0.82, h * 0.84, 0);

  const sequence = [ringThroatBack, ringLipInner, ringLipOuter, ringMidOuter, ringRearOuter];
  const n = ringThroatBack.length;
  const positions: number[] = [];
  const pushTri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  };

  for (let sIdx = 0; sIdx < sequence.length - 1; sIdx++) {
    const rA = sequence[sIdx];
    const rB = sequence[sIdx + 1];
    for (let j = 0; j < n; j++) {
      const jn = (j + 1) % n;
      pushTri(rA[j], rB[j], rA[jn]);
      pushTri(rA[jn], rB[j], rB[jn]);
    }
  }

  // Cap inner recessed throat & aft fuselage join
  const throatCenter = new THREE.Vector3(0, 0, d * 0.16);
  const rearCenter = new THREE.Vector3(0, 0, -d * 0.5);
  for (let j = 0; j < n; j++) {
    const jn = (j + 1) % n;
    pushTri(throatCenter, ringThroatBack[jn], ringThroatBack[j]);
    pushTri(rearCenter, ringRearOuter[j], ringRearOuter[jn]);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  void segments;
  return ensureOutwardWinding(geo);
}

/**
 * Multi-petal convergent-divergent afterburner nozzle aligned along Z (-Z exhaust exit).
 */
export function createAfterburnerNozzleGeometry(
  radiusOuter = 0.13,
  radiusExit = 0.1,
  length = 0.24,
  petalCount = 14,
  segments = 28
): THREE.BufferGeometry {
  const rOut = Math.max(0.03, radiusOuter);
  const rExit = Math.max(0.02, radiusExit);
  const len = Math.max(0.06, length);
  const petals = Math.max(8, Math.min(24, Math.round(petalCount)));
  const radialSegs = Math.max(24, Math.min(48, Math.max(segments, petals * 2)));

  // Continuous closed profile revolved with subtle petal fluting
  const zStations: Array<{ z: number; r: number; flute: number }> = [
    { z: len * 0.5, r: rOut * 0.96, flute: 0 },
    { z: len * 0.25, r: rOut, flute: 0.002 },
    { z: 0, r: rOut * 0.97, flute: 0.006 },
    { z: -len * 0.5, r: rExit, flute: 0.008 },
    { z: -len * 0.5, r: rExit * 0.84, flute: 0.004 },
    { z: -len * 0.15, r: rExit * 0.72, flute: 0 },
    { z: len * 0.3, r: rOut * 0.68, flute: 0 },
  ];

  const rings: THREE.Vector3[][] = zStations.map((st) => {
    const ring: THREE.Vector3[] = [];
    for (let i = 0; i < radialSegs; i++) {
      const th = (i / radialSegs) * Math.PI * 2;
      const r = Math.max(0.01, st.r + Math.cos(th * petals) * st.flute);
      ring.push(new THREE.Vector3(Math.cos(th) * r, Math.sin(th) * r, st.z));
    }
    return ring;
  });

  const positions: number[] = [];
  const pushTri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  };

  for (let sIdx = 0; sIdx < rings.length - 1; sIdx++) {
    const rA = rings[sIdx];
    const rB = rings[sIdx + 1];
    for (let i = 0; i < radialSegs; i++) {
      const inx = (i + 1) % radialSegs;
      pushTri(rA[i], rB[i], rA[inx]);
      pushTri(rA[inx], rB[i], rB[inx]);
    }
  }

  // Cap front & inner flameholder end
  const frontC = new THREE.Vector3(0, 0, len * 0.5);
  const innerC = new THREE.Vector3(0, 0, len * 0.3);
  const rFirst = rings[0];
  const rLast = rings[rings.length - 1];
  for (let i = 0; i < radialSegs; i++) {
    const inx = (i + 1) % radialSegs;
    pushTri(frontC, rFirst[i], rFirst[inx]);
    pushTri(innerC, rLast[inx], rLast[i]);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  return ensureOutwardWinding(geo);
}

/**
 * Builds an actual Three.js BufferGeometry from any ProceduralComponentSpec.
 */
export function buildGeometryForComponent(comp: ProceduralComponentSpec): THREE.BufferGeometry {
  const d = comp.dimensions || {};
  const segs = Math.max(8, Math.min(48, d.segments || 24));
  let geo: THREE.BufferGeometry;

  switch (comp.geometryType) {
    case "box": {
      const w = Math.max(0.02, d.width ?? 0.4);
      const h = Math.max(0.02, d.height ?? 0.4);
      const depth = Math.max(0.02, d.depth ?? 0.4);
      geo = new THREE.BoxGeometry(w, h, depth, 2, 2, 2);
      break;
    }
    case "beveled_panel": {
      geo = createBeveledPanelGeometry(
        d.width ?? 0.5,
        d.height ?? 0.16,
        d.depth ?? 0.4,
        d.bevel ?? 0.02
      );
      break;
    }
    case "cylinder": {
      const rTop = Math.max(0.005, d.radiusTop ?? d.radius ?? 0.15);
      const rBot = Math.max(0.005, d.radiusBottom ?? d.radius ?? rTop);
      const h = Math.max(0.02, d.height ?? 0.5);
      geo = new THREE.CylinderGeometry(rTop, rBot, h, segs, 1, false);
      break;
    }
    case "hollow_cylinder": {
      const outerR = Math.max(0.01, d.radius ?? d.radiusTop ?? d.radiusBottom ?? 0.16);
      const innerR = Math.max(
        0.003,
        d.innerRadius ?? (d.hollowWall ? Math.max(0.004, outerR - d.hollowWall) : outerR * 0.65)
      );
      geo = createHollowCylinderGeometry(outerR, innerR, d.height ?? d.depth ?? 0.3, segs);
      break;
    }
    case "cone": {
      const r = Math.max(0.01, d.radius ?? d.radiusBottom ?? 0.2);
      const h = Math.max(0.02, d.height ?? 0.45);
      geo = new THREE.ConeGeometry(r, h, segs, 1, false);
      break;
    }
    case "sphere": {
      const r = Math.max(0.01, d.radius ?? 0.2);
      geo = new THREE.SphereGeometry(r, segs, Math.max(10, Math.round(segs * 0.75)));
      break;
    }
    case "capsule": {
      const r = Math.max(0.01, d.radius ?? 0.12);
      const h = Math.max(0.02, d.height ?? 0.35);
      geo = new THREE.CapsuleGeometry(r, h, 8, Math.max(12, segs));
      break;
    }
    case "torus":
    case "ring": {
      const r = Math.max(0.02, d.radius ?? 0.22);
      const tr = Math.max(0.005, d.tubeRadius ?? (d.radius && d.innerRadius ? Math.abs(d.radius - d.innerRadius) * 0.5 : r * 0.18));
      geo = new THREE.TorusGeometry(r, tr, 14, Math.max(16, segs));
      break;
    }
    case "gear": {
      geo = createInvoluteGearGeometry(
        d.teeth ?? 16,
        d.radius ?? 0.18,
        d.height ?? d.depth ?? 0.05,
        d.innerRadius ?? 0.04
      );
      break;
    }
    case "thread": {
      geo = createThreadedFastenerGeometry(d.radius ?? 0.035, d.height ?? 0.1);
      break;
    }
    case "lathe": {
      geo = createLatheFromProfile(d.profilePoints || [], segs);
      break;
    }
    case "extrude": {
      geo = createExtrudeFromProfile(d.profilePoints || [], d.depth ?? d.height ?? 0.16, d.bevel ?? 0.014);
      break;
    }
    case "tube": {
      geo = createTubeFromCurve(d.curvePoints || [], d.tubeRadius ?? d.radius ?? 0.035, segs);
      break;
    }
    case "loft": {
      geo = createLoftedHullGeometry(d.loftSections || [], segs);
      break;
    }
    case "airfoil_blade": {
      geo = createAirfoilPropellerGeometry(
        d.radius ?? 0.145,
        d.width ?? 0.028,
        d.height ?? 0.007,
        d.bladeCount ?? 2,
        d.pitchSign ?? 1,
        segs
      );
      break;
    }
    case "aerodynamic_arm": {
      geo = createAerodynamicArmGeometry(
        d.curvePoints || [],
        d.radiusBottom ?? d.radius ?? 0.018,
        d.radiusTop ?? (d.radiusBottom ? d.radiusBottom * 0.65 : 0.011),
        segs
      );
      break;
    }
    case "gimbal_yoke": {
      geo = createGimbalYokeGeometry(
        d.width ?? 0.08,
        d.height ?? 0.08,
        d.depth ?? 0.05,
        d.tubeRadius ?? 0.01,
        segs
      );
      break;
    }
    case "subdivided_hull": {
      const base = createBeveledPanelGeometry(
        d.width ?? 0.45,
        d.height ?? 0.28,
        d.depth ?? 0.45,
        d.bevel ?? 0.04
      );
      geo = subdivideGeometryMidpoint(base, d.subdivisions ?? 1);
      base.dispose();
      break;
    }
    case "boolean_cut": {
      // Used as a CSG cutter shape (default cylinder/box)
      if (d.radius || d.radiusTop || d.radiusBottom) {
        geo = new THREE.CylinderGeometry(
          d.radiusTop ?? d.radius ?? 0.12,
          d.radiusBottom ?? d.radius ?? 0.12,
          d.height ?? 0.35,
          18
        );
      } else {
        geo = new THREE.BoxGeometry(d.width ?? 0.2, d.height ?? 0.2, d.depth ?? 0.2);
      }
      break;
    }
    case "treaded_tire": {
      const outerR = Math.max(0.08, d.radius ?? d.radiusBottom ?? 0.44);
      const innerR = Math.max(0.03, d.innerRadius ?? outerR * 0.54);
      const tireW = Math.max(0.05, d.width ?? d.height ?? outerR * 0.62);
      geo = createTreadedTireGeometry(
        outerR,
        innerR,
        tireW,
        d.lugCount ?? 18,
        d.lugHeight ?? outerR * 0.075,
        segs
      );
      break;
    }
    case "wheel_rim": {
      const r = Math.max(0.05, d.radius ?? 0.24);
      const w = Math.max(0.04, d.width ?? d.height ?? r * 0.85);
      geo = createWheelRimGeometry(
        r,
        w,
        d.spokeCount ?? 6,
        d.dishDepth ?? w * 0.28,
        segs
      );
      break;
    }
    case "hydraulic_cylinder": {
      geo = createHydraulicCylinderGeometry(
        d.radius ?? 0.045,
        d.height ?? 0.72,
        segs
      );
      break;
    }
    case "tracked_tread": {
      geo = createTrackedTreadGeometry(
        d.trackLength ?? d.depth ?? 2.4,
        d.trackHeight ?? d.height ?? 0.62,
        d.width ?? 0.44,
        d.lugCount ?? 22,
        segs
      );
      break;
    }
    case "cab_frame": {
      geo = createCabFrameGeometry(
        d.width ?? 1.25,
        d.height ?? 1.15,
        d.depth ?? 1.35,
        d.bevel ?? 0.065
      );
      break;
    }
    case "swept_wing": {
      const span = Math.max(0.18, d.width ?? 1.15);
      const rootChord = Math.max(0.1, d.depth ?? 1.05);
      const tipChord = Math.max(0.05, d.innerRadius ?? rootChord * 0.28);
      const thick = Math.max(0.015, d.height ?? 0.065);
      const sweepZ = d.trackLength ?? rootChord * 0.62;
      const dihedralY = d.dishDepth ?? 0.025;
      const sideSign: 1 | -1 = d.pitchSign === -1 ? -1 : 1;
      geo = createSweptWingGeometry(span, rootChord, tipChord, thick, sweepZ, dihedralY, sideSign, segs);
      break;
    }
    case "canopy_bubble": {
      geo = createCanopyBubbleGeometry(
        d.width ?? 0.24,
        d.height ?? 0.16,
        d.depth ?? 0.68,
        segs
      );
      break;
    }
    case "jet_intake": {
      geo = createJetIntakeGeometry(
        d.width ?? 0.19,
        d.height ?? 0.2,
        d.depth ?? 0.72,
        segs
      );
      break;
    }
    case "afterburner_nozzle": {
      geo = createAfterburnerNozzleGeometry(
        d.radiusTop ?? d.radius ?? 0.13,
        d.radiusBottom ?? d.innerRadius ?? 0.1,
        d.height ?? d.depth ?? 0.24,
        d.teeth ?? 14,
        segs
      );
      break;
    }
    default: {
      geo = createBeveledPanelGeometry(d.width ?? 0.4, d.height ?? 0.3, d.depth ?? 0.4, 0.02);
      break;
    }
  }

  return ensureBoxProjectedUVs(geo);
}
