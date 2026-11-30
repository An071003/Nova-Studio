export interface MeshPartInput {
  name: string;
  positions: number[];
  indices: number[];
  color: [number, number, number, number];
  metallic?: number;
  roughness?: number;
  emissive?: [number, number, number];
}

function computeSmoothNormals(positions: readonly number[], indices: readonly number[]): number[] {
  const normals = new Array<number>(positions.length).fill(0);
  for (let i = 0; i < indices.length; i += 3) {
    const i0 = (indices[i] ?? 0) * 3;
    const i1 = (indices[i + 1] ?? 0) * 3;
    const i2 = (indices[i + 2] ?? 0) * 3;

    const ax = positions[i0] ?? 0;
    const ay = positions[i0 + 1] ?? 0;
    const az = positions[i0 + 2] ?? 0;
    const bx = positions[i1] ?? 0;
    const by = positions[i1 + 1] ?? 0;
    const bz = positions[i1 + 2] ?? 0;
    const cx = positions[i2] ?? 0;
    const cy = positions[i2 + 1] ?? 0;
    const cz = positions[i2 + 2] ?? 0;

    const abx = bx - ax;
    const aby = by - ay;
    const abz = bz - az;
    const acx = cx - ax;
    const acy = cy - ay;
    const acz = cz - az;

    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;

    normals[i0] = (normals[i0] ?? 0) + nx;
    normals[i0 + 1] = (normals[i0 + 1] ?? 0) + ny;
    normals[i0 + 2] = (normals[i0 + 2] ?? 0) + nz;

    normals[i1] = (normals[i1] ?? 0) + nx;
    normals[i1 + 1] = (normals[i1 + 1] ?? 0) + ny;
    normals[i1 + 2] = (normals[i1 + 2] ?? 0) + nz;

    normals[i2] = (normals[i2] ?? 0) + nx;
    normals[i2 + 1] = (normals[i2 + 1] ?? 0) + ny;
    normals[i2 + 2] = (normals[i2 + 2] ?? 0) + nz;
  }

  for (let i = 0; i < normals.length; i += 3) {
    const nx = normals[i] ?? 0;
    const ny = normals[i + 1] ?? 0;
    const nz = normals[i + 2] ?? 0;
    const len = Math.hypot(nx, ny, nz) || 1;
    normals[i] = nx / len;
    normals[i + 1] = ny / len;
    normals[i + 2] = nz / len;
  }
  return normals;
}

/** Packs multiple indexed 3D mesh parts into a valid glTF 2.0 binary `.glb` buffer. */
export function buildMultiPartGlbBuffer(parts: readonly MeshPartInput[]): Buffer {
  const binChunks: Buffer[] = [];
  let byteOffset = 0;

  const bufferViews: Array<Record<string, unknown>> = [];
  const accessors: Array<Record<string, unknown>> = [];
  const materials: Array<Record<string, unknown>> = [];
  const meshes: Array<Record<string, unknown>> = [];
  const nodes: Array<Record<string, unknown>> = [];

  const appendBuffer = (buf: Buffer, target: number): number => {
    const pad = (4 - (buf.byteLength % 4)) % 4;
    const viewIndex = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset,
      byteLength: buf.byteLength,
      target,
    });
    binChunks.push(buf);
    if (pad > 0) binChunks.push(Buffer.alloc(pad, 0));
    byteOffset += buf.byteLength + pad;
    return viewIndex;
  };

  for (const part of parts) {
    const vertCount = Math.floor(part.positions.length / 3);
    if (vertCount < 3 || part.indices.length < 3) continue;

    const normals = computeSmoothNormals(part.positions, part.indices);
    const posBuf = Buffer.alloc(vertCount * 12);
    const normBuf = Buffer.alloc(vertCount * 12);
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;

    for (let i = 0; i < vertCount; i += 1) {
      const x = part.positions[i * 3] ?? 0;
      const y = part.positions[i * 3 + 1] ?? 0;
      const z = part.positions[i * 3 + 2] ?? 0;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      minZ = Math.min(minZ, z);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
      maxZ = Math.max(maxZ, z);

      posBuf.writeFloatLE(x, i * 12);
      posBuf.writeFloatLE(y, i * 12 + 4);
      posBuf.writeFloatLE(z, i * 12 + 8);
      normBuf.writeFloatLE(normals[i * 3] ?? 0, i * 12);
      normBuf.writeFloatLE(normals[i * 3 + 1] ?? 1, i * 12 + 4);
      normBuf.writeFloatLE(normals[i * 3 + 2] ?? 0, i * 12 + 8);
    }

    const idxBuf = Buffer.alloc(part.indices.length * 4);
    for (let i = 0; i < part.indices.length; i += 1) {
      idxBuf.writeUInt32LE(part.indices[i] ?? 0, i * 4);
    }

    const posView = appendBuffer(posBuf, 34962);
    const normView = appendBuffer(normBuf, 34962);
    const idxView = appendBuffer(idxBuf, 34963);

    const posAccessor = accessors.length;
    accessors.push({
      bufferView: posView,
      componentType: 5126,
      count: vertCount,
      type: 'VEC3',
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
    });

    const normAccessor = accessors.length;
    accessors.push({
      bufferView: normView,
      componentType: 5126,
      count: vertCount,
      type: 'VEC3',
    });

    const idxAccessor = accessors.length;
    accessors.push({
      bufferView: idxView,
      componentType: 5125,
      count: part.indices.length,
      type: 'SCALAR',
    });

    const matIndex = materials.length;
    materials.push({
      name: `${part.name}Mat`,
      pbrMetallicRoughness: {
        baseColorFactor: part.color,
        metallicFactor: part.metallic ?? 0.35,
        roughnessFactor: part.roughness ?? 0.38,
      },
      ...(part.emissive ? { emissiveFactor: part.emissive } : {}),
    });

    const meshIndex = meshes.length;
    meshes.push({
      name: part.name,
      primitives: [
        {
          attributes: { POSITION: posAccessor, NORMAL: normAccessor },
          indices: idxAccessor,
          material: matIndex,
        },
      ],
    });
    nodes.push({ mesh: meshIndex, name: part.name });
  }

  const binChunk = Buffer.concat(binChunks);
  const jsonObj = {
    asset: { version: '2.0', generator: 'NOVA STUDIO Sculptor v2' },
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes,
    materials,
    buffers: [{ byteLength: binChunk.byteLength }],
    bufferViews,
    accessors,
  };

  const jsonRaw = Buffer.from(JSON.stringify(jsonObj), 'utf8');
  const jsonPad = (4 - (jsonRaw.byteLength % 4)) % 4;
  const jsonChunk = Buffer.concat([jsonRaw, Buffer.alloc(jsonPad, 0x20)]);

  const totalLength = 12 + 8 + jsonChunk.byteLength + 8 + binChunk.byteLength;
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 4, 'ascii');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLength, 8);

  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonChunk.byteLength, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);

  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binChunk.byteLength, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);

  return Buffer.concat([header, jsonHeader, jsonChunk, binHeader, binChunk]);
}

function buildLathe(
  profile: Array<{ y: number; rx: number; rz?: number; modulate?: (angle: number) => number }>,
  radialSegs: number,
  offset: [number, number, number] = [0, 0, 0],
): { positions: number[]; indices: number[] } {
  const positions: number[] = [];
  const indices: number[] = [];
  const rings = profile.length;
  const cols = radialSegs + 1;

  for (let r = 0; r < rings; r += 1) {
    const p = profile[r]!;
    const rz = p.rz ?? p.rx;
    for (let c = 0; c <= radialSegs; c += 1) {
      const a = (c / radialSegs) * Math.PI * 2;
      const mul = p.modulate ? p.modulate(a) : 1;
      positions.push(
        offset[0] + Math.cos(a) * p.rx * mul,
        offset[1] + p.y,
        offset[2] + Math.sin(a) * rz * mul,
      );
    }
  }

  for (let r = 0; r < rings - 1; r += 1) {
    for (let c = 0; c < radialSegs; c += 1) {
      const a = r * cols + c;
      const b = a + cols;
      const d = b + 1;
      const e = a + 1;
      indices.push(a, b, e, e, b, d);
    }
  }

  // Cap bottom and top
  const botCenter = positions.length / 3;
  positions.push(offset[0], offset[1] + (profile[0]?.y ?? 0), offset[2]);
  for (let c = 0; c < radialSegs; c += 1) {
    indices.push(botCenter, c + 1, c);
  }
  const topStart = (rings - 1) * cols;
  const topCenter = positions.length / 3;
  positions.push(offset[0], offset[1] + (profile[rings - 1]?.y ?? 0), offset[2]);
  for (let c = 0; c < radialSegs; c += 1) {
    indices.push(topCenter, topStart + c, topStart + c + 1);
  }

  return { positions, indices };
}

/**
 * Generates a detailed, smooth-normal, multi-part sculpted `.glb` asset matched to prompt keywords.
 * Used as instant built-in sculpt mode and offline fallback.
 */
export function buildSculptedProceduralGlb(prompt: string, colorHex = '#C8A24A'): Buffer {
  const lower = prompt.toLowerCase();

  if (
    /tượng|tướng|trần|quốc tuấn|hưng đạo|chiến|statue|warrior|general|bust|knight|hero/.test(lower)
  ) {
    const plinth = buildLathe(
      [
        { y: 0.0, rx: 0.85 },
        { y: 0.14, rx: 0.85 },
        { y: 0.22, rx: 0.72 },
        { y: 0.56, rx: 0.66 },
        { y: 0.66, rx: 0.74 },
        { y: 0.76, rx: 0.62 },
      ],
      16,
    );
    const torso = buildLathe(
      [
        { y: 0.76, rx: 0.34, rz: 0.26 },
        { y: 1.02, rx: 0.31, rz: 0.23 },
        { y: 1.28, rx: 0.42, rz: 0.29, modulate: (a) => 1 + 0.06 * Math.cos(4 * a) },
        { y: 1.56, rx: 0.48, rz: 0.31, modulate: (a) => 1 + 0.08 * Math.cos(2 * a) },
        { y: 1.72, rx: 0.24, rz: 0.21 },
        { y: 1.82, rx: 0.14, rz: 0.14 },
      ],
      32,
    );
    const pauldrons = buildLathe(
      [
        { y: 1.48, rx: 0.62, rz: 0.34, modulate: (a) => 1 + 0.18 * Math.pow(Math.cos(a), 2) },
        { y: 1.62, rx: 0.56, rz: 0.30, modulate: (a) => 1 + 0.14 * Math.pow(Math.cos(a), 2) },
        { y: 1.70, rx: 0.34, rz: 0.22 },
      ],
      28,
    );
    const helmHead = buildLathe(
      [
        { y: 1.82, rx: 0.16, rz: 0.17 },
        { y: 1.94, rx: 0.21, rz: 0.23 },
        { y: 2.08, rx: 0.22, rz: 0.24 },
        { y: 2.20, rx: 0.18, rz: 0.19 },
        { y: 2.34, rx: 0.06, rz: 0.06 },
        { y: 2.46, rx: 0.02, rz: 0.02 },
      ],
      28,
    );
    const cape = buildLathe(
      [
        { y: 0.78, rx: 0.45, rz: 0.36, modulate: (a) => (Math.sin(a) < 0 ? 1.25 : 0.72) },
        { y: 1.22, rx: 0.41, rz: 0.33, modulate: (a) => (Math.sin(a) < 0 ? 1.2 : 0.76) },
        { y: 1.66, rx: 0.36, rz: 0.28 },
      ],
      28,
    );

    return buildMultiPartGlbBuffer([
      { name: 'Pedestal', ...plinth, color: [0.16, 0.17, 0.2, 1], metallic: 0.25, roughness: 0.42 },
      { name: 'RoyalArmorTorso', ...torso, color: [0.76, 0.59, 0.26, 1], metallic: 0.85, roughness: 0.28 },
      { name: 'ShoulderPauldrons', ...pauldrons, color: [0.85, 0.68, 0.30, 1], metallic: 0.9, roughness: 0.22 },
      { name: 'HelmCrown', ...helmHead, color: [0.88, 0.72, 0.34, 1], metallic: 0.88, roughness: 0.24 },
      { name: 'CrimsonCape', ...cape, color: [0.58, 0.11, 0.14, 1], metallic: 0.12, roughness: 0.65 },
    ]);
  }

  if (/crystal|gem|sci-fi|artifact|kim cương|pha lê/.test(lower)) {
    const base = buildLathe(
      [
        { y: 0, rx: 0.72 },
        { y: 0.18, rx: 0.62 },
        { y: 0.3, rx: 0.5 },
      ],
      8,
    );
    const spireMain = buildLathe(
      [
        { y: 0.28, rx: 0.38 },
        { y: 1.4, rx: 0.44, modulate: (a) => 1 + 0.12 * Math.cos(6 * a) },
        { y: 2.1, rx: 0.04 },
      ],
      6,
    );
    const spireSide = buildLathe(
      [
        { y: 0.28, rx: 0.22 },
        { y: 1.05, rx: 0.25 },
        { y: 1.55, rx: 0.03 },
      ],
      6,
      [0.34, 0, 0.18],
    );
    return buildMultiPartGlbBuffer([
      { name: 'BasaltBase', ...base, color: [0.15, 0.16, 0.21, 1], metallic: 0.3, roughness: 0.5 },
      {
        name: 'PrimaryCrystal',
        ...spireMain,
        color: [0.18, 0.82, 0.94, 0.95],
        metallic: 0.1,
        roughness: 0.12,
        emissive: [0.05, 0.22, 0.28],
      },
      {
        name: 'ClusterCrystal',
        ...spireSide,
        color: [0.49, 0.36, 0.98, 0.95],
        metallic: 0.1,
        roughness: 0.14,
        emissive: [0.12, 0.08, 0.25],
      },
    ]);
  }

  const isCyan = colorHex.toUpperCase() === '#22D3EE';
  const vessel = buildLathe(
    [
      { y: 0.0, rx: 0.56 },
      { y: 0.14, rx: 0.52 },
      { y: 0.32, rx: 0.32 },
      { y: 0.82, rx: 0.62, modulate: (a) => 1 + 0.05 * Math.cos(8 * a) },
      { y: 1.45, rx: 0.54, modulate: (a) => 1 + 0.05 * Math.cos(8 * a) },
      { y: 1.75, rx: 0.28 },
      { y: 2.02, rx: 0.38 },
      { y: 2.15, rx: 0.35 },
    ],
    36,
  );
  return buildMultiPartGlbBuffer([
    {
      name: 'SculptedVessel',
      ...vessel,
      color: isCyan ? [0.14, 0.78, 0.92, 1] : [0.78, 0.64, 0.32, 1],
      metallic: 0.78,
      roughness: 0.26,
    },
  ]);
}
