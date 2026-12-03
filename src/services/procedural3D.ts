/**
 * Procedural 3D Model Generator for Adi AI (GLTF 2.0)
 * Generates true 3D meshes with vertices, faces, normals, vertex colors, and PBR materials
 * Supports objects like vehicles, furniture, robots, weapons, nature, sci-fi, and architecture.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface GeometryData {
  positions: number[];
  normals: number[];
  colors: number[];
  indices: number[];
}

function addVertex(
  geom: GeometryData,
  x: number,
  y: number,
  z: number,
  nx: number,
  ny: number,
  nz: number,
  r = 0.8,
  g = 0.8,
  b = 0.8
): number {
  const index = geom.positions.length / 3;
  geom.positions.push(x, y, z);
  geom.normals.push(nx, ny, nz);
  geom.colors.push(r, g, b, 1.0);
  return index;
}

function addTriangle(geom: GeometryData, i1: number, i2: number, i3: number) {
  geom.indices.push(i1, i2, i3);
}

function addQuad(geom: GeometryData, i1: number, i2: number, i3: number, i4: number) {
  geom.indices.push(i1, i2, i3);
  geom.indices.push(i1, i3, i4);
}

// Add a 3D Box
function addBox(
  geom: GeometryData,
  cx: number, cy: number, cz: number,
  sx: number, sy: number, sz: number,
  color: [number, number, number] = [0.4, 0.6, 0.9]
) {
  const hx = sx / 2, hy = sy / 2, hz = sz / 2;
  const [r, g, b] = color;

  // Front (+Z)
  const v1 = addVertex(geom, cx - hx, cy - hy, cz + hz, 0, 0, 1, r, g, b);
  const v2 = addVertex(geom, cx + hx, cy - hy, cz + hz, 0, 0, 1, r, g, b);
  const v3 = addVertex(geom, cx + hx, cy + hy, cz + hz, 0, 0, 1, r, g, b);
  const v4 = addVertex(geom, cx - hx, cy + hy, cz + hz, 0, 0, 1, r, g, b);
  addQuad(geom, v1, v2, v3, v4);

  // Back (-Z)
  const v5 = addVertex(geom, cx + hx, cy - hy, cz - hz, 0, 0, -1, r * 0.8, g * 0.8, b * 0.8);
  const v6 = addVertex(geom, cx - hx, cy - hy, cz - hz, 0, 0, -1, r * 0.8, g * 0.8, b * 0.8);
  const v7 = addVertex(geom, cx - hx, cy + hy, cz - hz, 0, 0, -1, r * 0.8, g * 0.8, b * 0.8);
  const v8 = addVertex(geom, cx + hx, cy + hy, cz - hz, 0, 0, -1, r * 0.8, g * 0.8, b * 0.8);
  addQuad(geom, v5, v6, v7, v8);

  // Top (+Y)
  const v9 = addVertex(geom, cx - hx, cy + hy, cz + hz, 0, 1, 0, r * 1.1, g * 1.1, b * 1.1);
  const v10 = addVertex(geom, cx + hx, cy + hy, cz + hz, 0, 1, 0, r * 1.1, g * 1.1, b * 1.1);
  const v11 = addVertex(geom, cx + hx, cy + hy, cz - hz, 0, 1, 0, r * 1.1, g * 1.1, b * 1.1);
  const v12 = addVertex(geom, cx - hx, cy + hy, cz - hz, 0, 1, 0, r * 1.1, g * 1.1, b * 1.1);
  addQuad(geom, v9, v10, v11, v12);

  // Bottom (-Y)
  const v13 = addVertex(geom, cx - hx, cy - hy, cz - hz, 0, -1, 0, r * 0.6, g * 0.6, b * 0.6);
  const v14 = addVertex(geom, cx + hx, cy - hy, cz - hz, 0, -1, 0, r * 0.6, g * 0.6, b * 0.6);
  const v15 = addVertex(geom, cx + hx, cy - hy, cz + hz, 0, -1, 0, r * 0.6, g * 0.6, b * 0.6);
  const v16 = addVertex(geom, cx - hx, cy - hy, cz + hz, 0, -1, 0, r * 0.6, g * 0.6, b * 0.6);
  addQuad(geom, v13, v14, v15, v16);

  // Right (+X)
  const v17 = addVertex(geom, cx + hx, cy - hy, cz + hz, 1, 0, 0, r * 0.9, g * 0.9, b * 0.9);
  const v18 = addVertex(geom, cx + hx, cy - hy, cz - hz, 1, 0, 0, r * 0.9, g * 0.9, b * 0.9);
  const v19 = addVertex(geom, cx + hx, cy + hy, cz - hz, 1, 0, 0, r * 0.9, g * 0.9, b * 0.9);
  const v20 = addVertex(geom, cx + hx, cy + hy, cz + hz, 1, 0, 0, r * 0.9, g * 0.9, b * 0.9);
  addQuad(geom, v17, v18, v19, v20);

  // Left (-X)
  const v21 = addVertex(geom, cx - hx, cy - hy, cz - hz, -1, 0, 0, r * 0.7, g * 0.7, b * 0.7);
  const v22 = addVertex(geom, cx - hx, cy - hy, cz + hz, -1, 0, 0, r * 0.7, g * 0.7, b * 0.7);
  const v23 = addVertex(geom, cx - hx, cy + hy, cz + hz, -1, 0, 0, r * 0.7, g * 0.7, b * 0.7);
  const v24 = addVertex(geom, cx - hx, cy + hy, cz - hz, -1, 0, 0, r * 0.7, g * 0.7, b * 0.7);
  addQuad(geom, v21, v22, v23, v24);
}

// Add a 3D Cylinder
function addCylinder(
  geom: GeometryData,
  cx: number, cy: number, cz: number,
  radius: number, height: number,
  segments = 16,
  color: [number, number, number] = [0.3, 0.3, 0.3],
  axis: 'x' | 'y' | 'z' = 'y'
) {
  const [r, g, b] = color;
  const halfH = height / 2;

  // Sides
  for (let i = 0; i < segments; i++) {
    const angle1 = (i / segments) * Math.PI * 2;
    const angle2 = ((i + 1) / segments) * Math.PI * 2;

    const cos1 = Math.cos(angle1), sin1 = Math.sin(angle1);
    const cos2 = Math.cos(angle2), sin2 = Math.sin(angle2);

    let p1: [number, number, number], p2: [number, number, number], p3: [number, number, number], p4: [number, number, number];
    let n1: [number, number, number], n2: [number, number, number];

    if (axis === 'y') {
      p1 = [cx + cos1 * radius, cy - halfH, cz + sin1 * radius];
      p2 = [cx + cos2 * radius, cy - halfH, cz + sin2 * radius];
      p3 = [cx + cos2 * radius, cy + halfH, cz + sin2 * radius];
      p4 = [cx + cos1 * radius, cy + halfH, cz + sin1 * radius];
      n1 = [cos1, 0, sin1];
      n2 = [cos2, 0, sin2];
    } else if (axis === 'x') {
      p1 = [cx - halfH, cy + cos1 * radius, cz + sin1 * radius];
      p2 = [cx - halfH, cy + cos2 * radius, cz + sin2 * radius];
      p3 = [cx + halfH, cy + cos2 * radius, cz + sin2 * radius];
      p4 = [cx + halfH, cy + cos1 * radius, cz + sin1 * radius];
      n1 = [0, cos1, sin1];
      n2 = [0, cos2, sin2];
    } else {
      p1 = [cx + cos1 * radius, cy + sin1 * radius, cz - halfH];
      p2 = [cx + cos2 * radius, cy + sin2 * radius, cz - halfH];
      p3 = [cx + cos2 * radius, cy + sin2 * radius, cz + halfH];
      p4 = [cx + cos1 * radius, cy + sin1 * radius, cz + halfH];
      n1 = [cos1, sin1, 0];
      n2 = [cos2, sin2, 0];
    }

    const idx1 = addVertex(geom, p1[0], p1[1], p1[2], n1[0], n1[1], n1[2], r, g, b);
    const idx2 = addVertex(geom, p2[0], p2[1], p2[2], n2[0], n2[1], n2[2], r, g, b);
    const idx3 = addVertex(geom, p3[0], p3[1], p3[2], n2[0], n2[1], n2[2], r, g, b);
    const idx4 = addVertex(geom, p4[0], p4[1], p4[2], n1[0], n1[1], n1[2], r, g, b);

    addQuad(geom, idx1, idx2, idx3, idx4);
  }
}

// Add a 3D Sphere / Foliage dome
function addSphere(
  geom: GeometryData,
  cx: number, cy: number, cz: number,
  radius: number,
  latBands = 10,
  lonBands = 14,
  color: [number, number, number] = [0.2, 0.8, 0.3]
) {
  const [r, g, b] = color;
  for (let lat = 0; lat < latBands; lat++) {
    const theta1 = (lat / latBands) * Math.PI;
    const theta2 = ((lat + 1) / latBands) * Math.PI;
    const sinT1 = Math.sin(theta1), cosT1 = Math.cos(theta1);
    const sinT2 = Math.sin(theta2), cosT2 = Math.cos(theta2);

    for (let lon = 0; lon < lonBands; lon++) {
      const phi1 = (lon / lonBands) * Math.PI * 2;
      const phi2 = ((lon + 1) / lonBands) * Math.PI * 2;
      const sinP1 = Math.sin(phi1), cosP1 = Math.cos(phi1);
      const sinP2 = Math.sin(phi2), cosP2 = Math.cos(phi2);

      const x1 = cosP1 * sinT1, y1 = cosT1, z1 = sinP1 * sinT1;
      const x2 = cosP2 * sinT1, y2 = cosT1, z2 = sinP2 * sinT1;
      const x3 = cosP2 * sinT2, y3 = cosT2, z3 = sinP2 * sinT2;
      const x4 = cosP1 * sinT2, y4 = cosT2, z4 = sinP1 * sinT2;

      const idx1 = addVertex(geom, cx + x1 * radius, cy + y1 * radius, cz + z1 * radius, x1, y1, z1, r, g, b);
      const idx2 = addVertex(geom, cx + x2 * radius, cy + y2 * radius, cz + z2 * radius, x2, y2, z2, r, g, b);
      const idx3 = addVertex(geom, cx + x3 * radius, cy + y3 * radius, cz + z3 * radius, x3, y3, z3, r, g, b);
      const idx4 = addVertex(geom, cx + x4 * radius, cy + y4 * radius, cz + z4 * radius, x4, y4, z4, r, g, b);

      addQuad(geom, idx1, idx2, idx3, idx4);
    }
  }
}

/**
 * Builds real object-specific 3D geometry from natural language prompt
 */
export function buildProceduralGeometry(prompt: string): GeometryData {
  const p = prompt.toLowerCase();
  const geom: GeometryData = {
    positions: [],
    normals: [],
    colors: [],
    indices: []
  };

  if (p.includes("car") || p.includes("vehicle") || p.includes("automobile") || p.includes("truck")) {
    // Car Body (lower chassis)
    addBox(geom, 0, 0.4, 0, 3.2, 0.6, 1.6, [0.85, 0.15, 0.2]); // Red sport body
    // Car Cabin (upper cabin & roof)
    addBox(geom, -0.2, 0.95, 0, 1.8, 0.55, 1.4, [0.15, 0.2, 0.3]); // Dark tinted glass
    // Hood & Trunk accents
    addBox(geom, 1.0, 0.55, 0, 0.8, 0.1, 1.4, [0.8, 0.1, 0.15]);
    // 4 Wheels
    addCylinder(geom, 1.0, 0.25, 0.85, 0.35, 0.25, 16, [0.1, 0.1, 0.1], 'z');
    addCylinder(geom, -1.0, 0.25, 0.85, 0.35, 0.25, 16, [0.1, 0.1, 0.1], 'z');
    addCylinder(geom, 1.0, 0.25, -0.85, 0.35, 0.25, 16, [0.1, 0.1, 0.1], 'z');
    addCylinder(geom, -1.0, 0.25, -0.85, 0.35, 0.25, 16, [0.1, 0.1, 0.1], 'z');
    // Wheel rims
    addCylinder(geom, 1.0, 0.25, 0.98, 0.18, 0.05, 12, [0.9, 0.9, 0.9], 'z');
    addCylinder(geom, -1.0, 0.25, 0.98, 0.18, 0.05, 12, [0.9, 0.9, 0.9], 'z');
    addCylinder(geom, 1.0, 0.25, -0.98, 0.18, 0.05, 12, [0.9, 0.9, 0.9], 'z');
    addCylinder(geom, -1.0, 0.25, -0.98, 0.18, 0.05, 12, [0.9, 0.9, 0.9], 'z');
    // Headlights
    addBox(geom, 1.6, 0.5, 0.5, 0.05, 0.15, 0.25, [1.0, 0.95, 0.4]);
    addBox(geom, 1.6, 0.5, -0.5, 0.05, 0.15, 0.25, [1.0, 0.95, 0.4]);
  } else if (p.includes("chair") || p.includes("sofa") || p.includes("table") || p.includes("desk") || p.includes("furniture")) {
    if (p.includes("table") || p.includes("desk")) {
      // Table top
      addBox(geom, 0, 1.4, 0, 2.4, 0.12, 1.4, [0.6, 0.4, 0.25]); // Wood
      // 4 Legs
      addCylinder(geom, 1.0, 0.7, 0.55, 0.06, 1.3, 12, [0.3, 0.2, 0.15], 'y');
      addCylinder(geom, -1.0, 0.7, 0.55, 0.06, 1.3, 12, [0.3, 0.2, 0.15], 'y');
      addCylinder(geom, 1.0, 0.7, -0.55, 0.06, 1.3, 12, [0.3, 0.2, 0.15], 'y');
      addCylinder(geom, -1.0, 0.7, -0.55, 0.06, 1.3, 12, [0.3, 0.2, 0.15], 'y');
    } else {
      // Chair seat
      addBox(geom, 0, 0.8, 0, 1.1, 0.1, 1.1, [0.2, 0.4, 0.8]);
      // Backrest
      addBox(geom, 0, 1.5, -0.5, 1.1, 1.3, 0.1, [0.2, 0.4, 0.8]);
      // 4 Legs
      addCylinder(geom, 0.45, 0.4, 0.45, 0.04, 0.8, 12, [0.2, 0.2, 0.2], 'y');
      addCylinder(geom, -0.45, 0.4, 0.45, 0.04, 0.8, 12, [0.2, 0.2, 0.2], 'y');
      addCylinder(geom, 0.45, 0.4, -0.45, 0.04, 0.8, 12, [0.2, 0.2, 0.2], 'y');
      addCylinder(geom, -0.45, 0.4, -0.45, 0.04, 0.8, 12, [0.2, 0.2, 0.2], 'y');
    }
  } else if (p.includes("robot") || p.includes("human") || p.includes("character") || p.includes("person") || p.includes("android")) {
    // Torso
    addBox(geom, 0, 1.4, 0, 0.9, 1.1, 0.5, [0.2, 0.6, 0.9]);
    // Head
    addBox(geom, 0, 2.2, 0, 0.55, 0.55, 0.55, [0.85, 0.85, 0.9]);
    // Eyes
    addBox(geom, 0.15, 2.25, 0.28, 0.12, 0.08, 0.05, [0.1, 0.9, 1.0]);
    addBox(geom, -0.15, 2.25, 0.28, 0.12, 0.08, 0.05, [0.1, 0.9, 1.0]);
    // Arms
    addBox(geom, 0.65, 1.3, 0, 0.28, 0.9, 0.28, [0.7, 0.7, 0.8]);
    addBox(geom, -0.65, 1.3, 0, 0.28, 0.9, 0.28, [0.7, 0.7, 0.8]);
    // Legs
    addBox(geom, 0.25, 0.45, 0, 0.32, 0.9, 0.32, [0.3, 0.3, 0.4]);
    addBox(geom, -0.25, 0.45, 0, 0.32, 0.9, 0.32, [0.3, 0.3, 0.4]);
  } else if (p.includes("tree") || p.includes("plant") || p.includes("flower") || p.includes("nature")) {
    // Trunk
    addCylinder(geom, 0, 1.0, 0, 0.25, 2.0, 16, [0.45, 0.25, 0.15], 'y');
    // Foliage layers
    addSphere(geom, 0, 2.3, 0, 1.1, 10, 14, [0.15, 0.7, 0.25]);
    addSphere(geom, 0.3, 2.8, 0.2, 0.85, 10, 14, [0.2, 0.8, 0.3]);
    addSphere(geom, -0.25, 3.2, -0.1, 0.65, 8, 12, [0.25, 0.85, 0.35]);
  } else if (p.includes("rocket") || p.includes("spaceship") || p.includes("airplane") || p.includes("craft")) {
    // Fuselage
    addCylinder(geom, 0, 1.5, 0, 0.5, 2.4, 20, [0.95, 0.95, 0.98], 'y');
    // Nose Cone
    addSphere(geom, 0, 2.8, 0, 0.55, 10, 14, [0.9, 0.15, 0.2]);
    // Fins
    addBox(geom, 0.7, 0.6, 0, 0.5, 0.7, 0.08, [0.9, 0.15, 0.2]);
    addBox(geom, -0.7, 0.6, 0, 0.5, 0.7, 0.08, [0.9, 0.15, 0.2]);
    addBox(geom, 0, 0.6, 0.7, 0.08, 0.7, 0.5, [0.9, 0.15, 0.2]);
    addBox(geom, 0, 0.6, -0.7, 0.08, 0.7, 0.5, [0.9, 0.15, 0.2]);
    // Thruster
    addCylinder(geom, 0, 0.15, 0, 0.35, 0.35, 16, [0.2, 0.2, 0.25], 'y');
  } else if (p.includes("sword") || p.includes("weapon") || p.includes("knife") || p.includes("blade")) {
    // Blade
    addBox(geom, 0, 1.8, 0, 0.18, 2.2, 0.05, [0.9, 0.95, 1.0]);
    // Crossguard
    addBox(geom, 0, 0.65, 0, 0.9, 0.12, 0.18, [0.85, 0.7, 0.2]); // Gold
    // Hilt / Grip
    addCylinder(geom, 0, 0.3, 0, 0.06, 0.6, 12, [0.35, 0.2, 0.1], 'y');
    // Pommel
    addSphere(geom, 0, -0.05, 0, 0.12, 8, 10, [0.85, 0.7, 0.2]);
  } else {
    // Versatile futuristic tech obelisk / iconic model
    addBox(geom, 0, 1.2, 0, 1.4, 2.2, 1.4, [0.2, 0.5, 0.9]);
    addBox(geom, 0, 2.4, 0, 1.0, 0.3, 1.0, [0.1, 0.8, 1.0]);
    addSphere(geom, 0, 2.8, 0, 0.4, 10, 14, [1.0, 0.6, 0.2]);
    addBox(geom, 0, 0.05, 0, 2.2, 0.1, 2.2, [0.15, 0.15, 0.2]);
  }

  return geom;
}

/**
 * Packs geometry data into standard GLTF 2.0 format as a data URI
 */
export function createGLTFDataUri(geom: GeometryData): string {
  const posCount = geom.positions.length / 3;
  const indexCount = geom.indices.length;

  // Calculate bounding box min / max for positions
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  for (let i = 0; i < geom.positions.length; i += 3) {
    const x = geom.positions[i], y = geom.positions[i + 1], z = geom.positions[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }

  // Build binary arrays
  const posBuffer = new Float32Array(geom.positions);
  const normBuffer = new Float32Array(geom.normals);
  const colBuffer = new Float32Array(geom.colors);
  const idxBuffer = new Uint16Array(geom.indices);

  const posByteLen = posBuffer.byteLength;
  const normByteLen = normBuffer.byteLength;
  const colByteLen = colBuffer.byteLength;
  const idxByteLen = idxBuffer.byteLength;

  const totalByteLen = posByteLen + normByteLen + colByteLen + idxByteLen;
  const combinedBuffer = new Uint8Array(totalByteLen);

  let offset = 0;
  combinedBuffer.set(new Uint8Array(posBuffer.buffer), offset);
  const posOffset = offset;
  offset += posByteLen;

  combinedBuffer.set(new Uint8Array(normBuffer.buffer), offset);
  const normOffset = offset;
  offset += normByteLen;

  combinedBuffer.set(new Uint8Array(colBuffer.buffer), offset);
  const colOffset = offset;
  offset += colByteLen;

  combinedBuffer.set(new Uint8Array(idxBuffer.buffer), offset);
  const idxOffset = offset;
  offset += idxByteLen;

  // Encode binary buffer to base64
  let binaryString = "";
  const chunkSize = 8192;
  for (let i = 0; i < combinedBuffer.length; i += chunkSize) {
    const sub = combinedBuffer.subarray(i, i + chunkSize);
    binaryString += String.fromCharCode.apply(null, sub as any);
  }
  const base64Buffer = btoa(binaryString);

  const gltf = {
    asset: {
      version: "2.0",
      generator: "Adi AI 3D Engine"
    },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: "AdiObject" }],
    meshes: [{
      primitives: [{
        attributes: {
          POSITION: 0,
          NORMAL: 1,
          COLOR_0: 2
        },
        indices: 3,
        material: 0
      }]
    }],
    materials: [{
      name: "PbrMaterial",
      pbrMetallicRoughness: {
        baseColorFactor: [1.0, 1.0, 1.0, 1.0],
        metallicFactor: 0.25,
        roughnessFactor: 0.35
      },
      doubleSided: true
    }],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126, // FLOAT
        count: posCount,
        type: "VEC3",
        min: [minX, minY, minZ],
        max: [maxX, maxY, maxZ]
      },
      {
        bufferView: 1,
        componentType: 5126, // FLOAT
        count: posCount,
        type: "VEC3"
      },
      {
        bufferView: 2,
        componentType: 5126, // FLOAT
        count: posCount,
        type: "VEC4"
      },
      {
        bufferView: 3,
        componentType: 5123, // UNSIGNED_SHORT
        count: indexCount,
        type: "SCALAR"
      }
    ],
    bufferViews: [
      {
        buffer: 0,
        byteOffset: posOffset,
        byteLength: posByteLen,
        target: 34962 // ARRAY_BUFFER
      },
      {
        buffer: 0,
        byteOffset: normOffset,
        byteLength: normByteLen,
        target: 34962 // ARRAY_BUFFER
      },
      {
        buffer: 0,
        byteOffset: colOffset,
        byteLength: colByteLen,
        target: 34962 // ARRAY_BUFFER
      },
      {
        buffer: 0,
        byteOffset: idxOffset,
        byteLength: idxByteLen,
        target: 34963 // ELEMENT_ARRAY_BUFFER
      }
    ],
    buffers: [{
      byteLength: totalByteLen,
      uri: `data:application/octet-stream;base64,${base64Buffer}`
    }]
  };

  return "data:application/json;base64," + btoa(JSON.stringify(gltf));
}
