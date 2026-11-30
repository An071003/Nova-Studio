import type { Text3DConfig } from '@nova/shared';
import * as THREE from 'three';

type GlyphBars = ReadonlyArray<readonly [number, number, number, number]>;

// Built-in geometric vector stroke bars [x, y, w, h] in normalized [0..1, 0..1.4] box
const GLYPH_MAP: Record<string, GlyphBars> = {
  A: [
    [0.05, 0, 0.22, 1.4],
    [0.73, 0, 0.22, 1.4],
    [0.05, 1.18, 0.9, 0.22],
    [0.05, 0.56, 0.9, 0.2],
  ],
  B: [
    [0.05, 0, 0.22, 1.4],
    [0.05, 1.18, 0.8, 0.22],
    [0.05, 0.6, 0.8, 0.2],
    [0.05, 0, 0.8, 0.22],
    [0.72, 0.6, 0.22, 0.8],
    [0.72, 0, 0.22, 0.8],
  ],
  C: [
    [0.05, 0, 0.22, 1.4],
    [0.05, 1.18, 0.9, 0.22],
    [0.05, 0, 0.9, 0.22],
  ],
  D: [
    [0.05, 0, 0.22, 1.4],
    [0.05, 1.18, 0.78, 0.22],
    [0.05, 0, 0.78, 0.22],
    [0.73, 0.14, 0.22, 1.12],
  ],
  E: [
    [0.05, 0, 0.22, 1.4],
    [0.05, 1.18, 0.9, 0.22],
    [0.05, 0.6, 0.72, 0.2],
    [0.05, 0, 0.9, 0.22],
  ],
  F: [
    [0.05, 0, 0.22, 1.4],
    [0.05, 1.18, 0.9, 0.22],
    [0.05, 0.6, 0.7, 0.2],
  ],
  G: [
    [0.05, 0, 0.22, 1.4],
    [0.05, 1.18, 0.9, 0.22],
    [0.05, 0, 0.9, 0.22],
    [0.73, 0, 0.22, 0.68],
    [0.48, 0.48, 0.47, 0.2],
  ],
  H: [
    [0.05, 0, 0.22, 1.4],
    [0.73, 0, 0.22, 1.4],
    [0.05, 0.6, 0.9, 0.2],
  ],
  I: [
    [0.12, 1.18, 0.76, 0.22],
    [0.39, 0, 0.22, 1.4],
    [0.12, 0, 0.76, 0.22],
  ],
  J: [
    [0.72, 0, 0.22, 1.4],
    [0.06, 0, 0.88, 0.22],
    [0.06, 0, 0.22, 0.46],
  ],
  K: [
    [0.05, 0, 0.22, 1.4],
    [0.24, 0.58, 0.45, 0.22],
    [0.64, 0.78, 0.24, 0.62],
    [0.64, 0, 0.24, 0.6],
  ],
  L: [
    [0.05, 0, 0.22, 1.4],
    [0.05, 0, 0.9, 0.22],
  ],
  M: [
    [0.04, 0, 0.2, 1.4],
    [0.76, 0, 0.2, 1.4],
    [0.22, 0.82, 0.2, 0.58],
    [0.58, 0.82, 0.2, 0.58],
    [0.4, 0.64, 0.2, 0.42],
  ],
  N: [
    [0.05, 0, 0.22, 1.4],
    [0.73, 0, 0.22, 1.4],
    [0.24, 0.68, 0.26, 0.56],
    [0.48, 0.2, 0.28, 0.56],
  ],
  O: [
    [0.05, 0, 0.22, 1.4],
    [0.73, 0, 0.22, 1.4],
    [0.05, 1.18, 0.9, 0.22],
    [0.05, 0, 0.9, 0.22],
  ],
  P: [
    [0.05, 0, 0.22, 1.4],
    [0.05, 1.18, 0.88, 0.22],
    [0.05, 0.62, 0.88, 0.2],
    [0.73, 0.62, 0.22, 0.78],
  ],
  Q: [
    [0.05, 0.14, 0.22, 1.26],
    [0.73, 0.14, 0.22, 1.26],
    [0.05, 1.18, 0.9, 0.22],
    [0.05, 0.14, 0.9, 0.22],
    [0.64, -0.06, 0.34, 0.22],
  ],
  R: [
    [0.05, 0, 0.22, 1.4],
    [0.05, 1.18, 0.86, 0.22],
    [0.05, 0.62, 0.86, 0.2],
    [0.71, 0.62, 0.22, 0.78],
    [0.54, 0, 0.22, 0.64],
  ],
  S: [
    [0.05, 1.18, 0.9, 0.22],
    [0.05, 0.6, 0.22, 0.8],
    [0.05, 0.6, 0.9, 0.2],
    [0.73, 0, 0.22, 0.8],
    [0.05, 0, 0.9, 0.22],
  ],
  T: [
    [0.05, 1.18, 0.9, 0.22],
    [0.39, 0, 0.22, 1.4],
  ],
  U: [
    [0.05, 0, 0.22, 1.4],
    [0.73, 0, 0.22, 1.4],
    [0.05, 0, 0.9, 0.22],
  ],
  V: [
    [0.06, 0.45, 0.22, 0.95],
    [0.72, 0.45, 0.22, 0.95],
    [0.24, 0.14, 0.22, 0.46],
    [0.54, 0.14, 0.22, 0.46],
    [0.38, 0, 0.24, 0.22],
  ],
  W: [
    [0.04, 0, 0.2, 1.4],
    [0.76, 0, 0.2, 1.4],
    [0.4, 0.24, 0.2, 0.6],
    [0.18, 0, 0.24, 0.26],
    [0.58, 0, 0.24, 0.26],
  ],
  X: [
    [0.06, 0.84, 0.24, 0.56],
    [0.7, 0.84, 0.24, 0.56],
    [0.28, 0.48, 0.44, 0.44],
    [0.06, 0, 0.24, 0.56],
    [0.7, 0, 0.24, 0.56],
  ],
  Y: [
    [0.08, 0.72, 0.22, 0.68],
    [0.7, 0.72, 0.22, 0.68],
    [0.16, 0.56, 0.68, 0.24],
    [0.39, 0, 0.22, 0.62],
  ],
  Z: [
    [0.05, 1.18, 0.9, 0.22],
    [0.52, 0.72, 0.34, 0.48],
    [0.2, 0.22, 0.38, 0.52],
    [0.05, 0, 0.9, 0.22],
  ],
  '0': [
    [0.05, 0, 0.22, 1.4],
    [0.73, 0, 0.22, 1.4],
    [0.05, 1.18, 0.9, 0.22],
    [0.05, 0, 0.9, 0.22],
  ],
  '1': [[0.39, 0, 0.22, 1.4]],
  '2': [
    [0.05, 1.18, 0.9, 0.22],
    [0.73, 0.62, 0.22, 0.78],
    [0.05, 0.6, 0.9, 0.2],
    [0.05, 0, 0.22, 0.8],
    [0.05, 0, 0.9, 0.22],
  ],
  '3': [
    [0.05, 1.18, 0.9, 0.22],
    [0.18, 0.6, 0.77, 0.2],
    [0.05, 0, 0.9, 0.22],
    [0.73, 0, 0.22, 1.4],
  ],
  '4': [
    [0.05, 0.58, 0.22, 0.82],
    [0.05, 0.58, 0.9, 0.22],
    [0.73, 0, 0.22, 1.4],
  ],
  '5': [
    [0.05, 1.18, 0.9, 0.22],
    [0.05, 0.6, 0.22, 0.8],
    [0.05, 0.6, 0.9, 0.2],
    [0.73, 0, 0.22, 0.8],
    [0.05, 0, 0.9, 0.22],
  ],
  '6': [
    [0.05, 0, 0.22, 1.4],
    [0.05, 1.18, 0.9, 0.22],
    [0.05, 0.6, 0.9, 0.2],
    [0.73, 0, 0.22, 0.8],
    [0.05, 0, 0.9, 0.22],
  ],
  '7': [
    [0.05, 1.18, 0.9, 0.22],
    [0.73, 0, 0.22, 1.4],
  ],
  '8': [
    [0.05, 0, 0.22, 1.4],
    [0.73, 0, 0.22, 1.4],
    [0.05, 1.18, 0.9, 0.22],
    [0.05, 0.6, 0.9, 0.2],
    [0.05, 0, 0.9, 0.22],
  ],
  '9': [
    [0.05, 0.6, 0.22, 0.8],
    [0.73, 0, 0.22, 1.4],
    [0.05, 1.18, 0.9, 0.22],
    [0.05, 0.6, 0.9, 0.2],
    [0.05, 0, 0.9, 0.22],
  ],
  '-': [[0.14, 0.6, 0.72, 0.2]],
  _: [[0.06, 0, 0.88, 0.2]],
  '.': [[0.38, 0, 0.24, 0.24]],
  '!': [
    [0.39, 0.42, 0.22, 0.98],
    [0.38, 0, 0.24, 0.24],
  ],
};

/**
 * Builds an offline-safe extruded & beveled 3D vector typography group using `THREE.ExtrudeGeometry`.
 */
export function buildText3DGeometries(config: Text3DConfig): THREE.BufferGeometry[] {
  const clean = config.text.trim() || 'NOVA';
  const fontSize = Math.max(0.2, config.fontSize);
  const depth = Math.max(0.02, config.depth);
  const bevelEnabled = config.bevelEnabled;
  const bevelSize = bevelEnabled ? Math.max(0.005, config.bevelSize * fontSize) : 0;

  const chars = clean.toUpperCase().split('');
  const advance = 1.12 * fontSize;
  const totalWidth = Math.max(0.1, chars.length * advance - 0.12 * fontSize);
  const offsetX = -totalWidth / 2;
  const offsetY = -0.7 * fontSize;

  const geometries: THREE.BufferGeometry[] = [];
  chars.forEach((ch, idx) => {
    if (ch === ' ') return;
    const bars = GLYPH_MAP[ch] ?? GLYPH_MAP['-']!;
    const cx = offsetX + idx * advance;
    for (const [bx, by, bw, bh] of bars) {
      const shape = new THREE.Shape();
      const x = cx + bx * fontSize;
      const y = offsetY + by * fontSize;
      const w = bw * fontSize;
      const h = bh * fontSize;
      shape.moveTo(x, y);
      shape.lineTo(x + w, y);
      shape.lineTo(x + w, y + h);
      shape.lineTo(x, y + h);
      shape.closePath();

      const geom = new THREE.ExtrudeGeometry(shape, {
        depth,
        bevelEnabled,
        bevelThickness: bevelSize,
        bevelSize,
        bevelSegments: 2,
      });
      geom.translate(0, 0, -depth / 2);
      geometries.push(geom);
    }
  });
  return geometries;
}

export function createText3DMeshGroup(
  config: Text3DConfig,
  material: THREE.Material,
  nodeId: string,
): THREE.Group {
  const group = new THREE.Group();
  group.userData.novaTextSignature = JSON.stringify(config);
  const geoms = buildText3DGeometries(config);
  for (const g of geoms) {
    const mesh = new THREE.Mesh(g, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.novaNodeId = nodeId;
    group.add(mesh);
  }
  return group;
}
