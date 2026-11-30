import {
  DEFAULT_SCENE3D_ENV,
  SCENE3D_SCHEMA_VERSION,
  Scene3DEnvironmentSchema,
  Scene3DNodeSchema,
  type CameraConfig,
  type Keyframe,
  type LightConfig,
  type PbrMaterial,
  type PhysicsBody,
  type PrimitiveArgs,
  type PrimitiveKind,
  type Scene3DEnvironment,
  type Scene3DNode,
  type Scene3DObjectType,
  type Text3DConfig,
  type Vec3,
} from '@nova/shared';
import { nanoid } from 'nanoid';
import * as Y from 'yjs';

export const LOCAL_ORIGIN_3D = 'nova3d:local';

export interface Scene3DRoots {
  meta: Y.Map<unknown>;
  env: Y.Map<unknown>;
  nodes: Y.Map<Y.Map<unknown>>;
}

export interface CreateScene3DInput {
  id?: string;
  type: Scene3DObjectType;
  parentId?: string | null;
  name?: string;
  visible?: boolean;
  locked?: boolean;
  position?: Vec3;
  rotation?: Vec3;
  scale?: Vec3;
  primitive?: PrimitiveKind;
  primitiveArgs?: PrimitiveArgs;
  assetId?: string;
  text3d?: Partial<Text3DConfig>;
  material?: Partial<PbrMaterial>;
  light?: Partial<LightConfig>;
  camera?: Partial<CameraConfig>;
  physics?: Partial<PhysicsBody>;
  keyframes?: Keyframe[];
  createdBy: string;
  updatedAt?: number;
}

export function getScene3DRoots(doc: Y.Doc): Scene3DRoots {
  return {
    meta: doc.getMap<unknown>('meta'),
    env: doc.getMap<unknown>('scene3dEnv'),
    nodes: doc.getMap<Y.Map<unknown>>('scene3dNodes'),
  };
}

export function createDefaultScene3DNode(input: CreateScene3DInput): Scene3DNode {
  const type = input.type;
  const now = input.updatedAt ?? Date.now();
  const base: Record<string, unknown> = {
    id: input.id ?? nanoid(12),
    type,
    parentId: input.parentId ?? null,
    name:
      input.name ??
      (type === 'primitive'
        ? input.primitive ?? 'Box'
        : type === 'text3d'
          ? input.text3d?.text ?? 'NOVA 3D'
          : type === 'glb_asset'
            ? '3D Model'
            : type === 'light'
              ? 'Studio Light'
              : type === 'camera'
                ? 'Main Camera'
                : 'Group'),
    visible: input.visible ?? true,
    locked: input.locked ?? false,
    position: input.position ?? [0, type === 'primitive' && input.primitive !== 'plane' ? 1 : 0, 0],
    rotation: input.rotation ?? [0, 0, 0],
    scale: input.scale ?? [1, 1, 1],
    createdBy: input.createdBy,
    updatedAt: now,
  };

  if (type === 'primitive') {
    base.primitive = input.primitive ?? 'box';
    if (input.primitiveArgs) base.primitiveArgs = input.primitiveArgs;
    base.material = {
      color: '#7C5CFF',
      metalness: 0.15,
      roughness: 0.45,
      opacity: 1,
      transmission: 0,
      ior: 1.5,
      emissive: '#000000',
      emissiveIntensity: 0,
      ...input.material,
    };
  }
  if (type === 'text3d') {
    base.text3d = {
      text: 'NOVA',
      fontSize: 1,
      depth: 0.28,
      bevelEnabled: true,
      bevelSize: 0.04,
      ...input.text3d,
    };
  }
  if (input.assetId) base.assetId = input.assetId;
  if (input.material && type !== 'primitive') {
    base.material = {
      color: '#7C5CFF',
      metalness: 0.15,
      roughness: 0.45,
      opacity: 1,
      transmission: 0,
      ior: 1.5,
      emissive: '#000000',
      emissiveIntensity: 0,
      ...input.material,
    };
  }
  if (type === 'light') {
    base.light = {
      kind: 'directional',
      color: '#FFFFFF',
      intensity: 2.5,
      castShadow: true,
      ...input.light,
    };
  }
  if (type === 'camera') {
    base.camera = {
      fov: 50,
      near: 0.1,
      far: 1000,
      isActive: true,
      ...input.camera,
    };
  }
  if (input.physics) {
    base.physics = {
      type: 'none',
      mass: 1,
      restitution: 0.35,
      friction: 0.5,
      collider: input.primitive === 'sphere' ? 'sphere' : 'box',
      ...input.physics,
    };
  }
  if (input.keyframes) {
    base.keyframes = input.keyframes;
  }

  return Scene3DNodeSchema.parse(base);
}

export function writeScene3DNodeToMap(nodeMap: Y.Map<unknown>, node: Scene3DNode): void {
  nodeMap.set('id', node.id);
  nodeMap.set('type', node.type);
  nodeMap.set('parentId', node.parentId);
  nodeMap.set('name', node.name);
  nodeMap.set('visible', node.visible);
  nodeMap.set('locked', node.locked);
  nodeMap.set('position', [...node.position]);
  nodeMap.set('rotation', [...node.rotation]);
  nodeMap.set('scale', [...node.scale]);
  nodeMap.set('createdBy', node.createdBy);
  nodeMap.set('updatedAt', node.updatedAt);

  if (node.primitive !== undefined) nodeMap.set('primitive', node.primitive);
  if (node.primitiveArgs !== undefined) nodeMap.set('primitiveArgs', { ...node.primitiveArgs });
  if (node.assetId !== undefined) nodeMap.set('assetId', node.assetId);
  if (node.text3d !== undefined) nodeMap.set('text3d', { ...node.text3d });
  if (node.material !== undefined) nodeMap.set('material', { ...node.material });
  if (node.light !== undefined) nodeMap.set('light', { ...node.light });
  if (node.camera !== undefined) nodeMap.set('camera', { ...node.camera });
  if (node.physics !== undefined) nodeMap.set('physics', { ...node.physics });
  if (node.keyframes !== undefined) {
    nodeMap.set(
      'keyframes',
      node.keyframes.map((k) => ({ ...k })),
    );
  }
}

export function readScene3DNodeFromMap(nodeMap: Y.Map<unknown>): Scene3DNode | null {
  const raw: Record<string, unknown> = {};
  nodeMap.forEach((value, key) => {
    raw[key] = value;
  });
  if (raw.id !== undefined && raw.updatedAt === undefined) {
    raw.updatedAt = 0;
  }
  const parsed = Scene3DNodeSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function readAllScene3DNodes(doc: Y.Doc): Scene3DNode[] {
  const { nodes } = getScene3DRoots(doc);
  const out: Scene3DNode[] = [];
  nodes.forEach((nodeMap) => {
    const parsed = readScene3DNodeFromMap(nodeMap);
    if (parsed) out.push(parsed);
  });
  out.sort((a, b) => a.id.localeCompare(b.id));
  return out;
}

export function readScene3DEnvironment(doc: Y.Doc): Scene3DEnvironment {
  const { env } = getScene3DRoots(doc);
  const raw: Record<string, unknown> = {};
  env.forEach((val, key) => {
    raw[key] = val;
  });
  const parsed = Scene3DEnvironmentSchema.safeParse(raw);
  return parsed.success ? parsed.data : { ...DEFAULT_SCENE3D_ENV };
}

export function writeScene3DEnvironment(doc: Y.Doc, nextEnv: Scene3DEnvironment): void {
  const { env } = getScene3DRoots(doc);
  env.set('backgroundColor', nextEnv.backgroundColor);
  env.set('hdriPreset', nextEnv.hdriPreset);
  env.set('gravity', [...nextEnv.gravity]);
  env.set('fps', nextEnv.fps);
  env.set('durationFrames', nextEnv.durationFrames);
  if (nextEnv.joints !== undefined) env.set('joints', nextEnv.joints);
  if (nextEnv.forces !== undefined) env.set('forces', nextEnv.forces);
  if (nextEnv.cameraCuts !== undefined) env.set('cameraCuts', nextEnv.cameraCuts);
  if (nextEnv.audioTracks !== undefined) env.set('audioTracks', nextEnv.audioTracks);
  if (nextEnv.postProcessing !== undefined) env.set('postProcessing', nextEnv.postProcessing);
}

/** Initializes a brand-new 3D Studio Y.Doc with a floor, key light, camera, and hero cube. */
export function initializeScene3DDocIfEmpty(
  doc: Y.Doc,
  opts?: { title?: string; createdBy?: string },
): void {
  const { meta, env, nodes } = getScene3DRoots(doc);
  if (meta.has('scene3dSchemaVersion') && env.has('fps') && nodes.size > 0) {
    return;
  }

  const creator = opts?.createdBy ?? 'system';
  doc.transact(() => {
    if (!meta.has('schemaVersion')) meta.set('schemaVersion', 1);
    if (!meta.has('scene3dSchemaVersion')) meta.set('scene3dSchemaVersion', SCENE3D_SCHEMA_VERSION);
    if (!meta.has('createdAt')) meta.set('createdAt', Date.now());
    if (opts?.title && !meta.has('title')) meta.set('title', opts.title);

    if (!env.has('fps')) {
      writeScene3DEnvironment(doc, DEFAULT_SCENE3D_ENV);
    }

    if (nodes.size === 0) {
      const defaults: Scene3DNode[] = [
        createDefaultScene3DNode({
          id: 'studio-floor',
          type: 'primitive',
          primitive: 'plane',
          name: 'Studio Floor',
          position: [0, 0, 0],
          scale: [12, 1, 12],
          primitiveArgs: { width: 1, depth: 1 },
          material: { color: '#1E222D', roughness: 0.85, metalness: 0.05 },
          physics: { type: 'static', collider: 'box', restitution: 0.4, friction: 0.6 },
          createdBy: creator,
        }),
        createDefaultScene3DNode({
          id: 'hero-cube',
          type: 'primitive',
          primitive: 'box',
          name: 'Hero Cube',
          position: [0, 2.5, 0],
          rotation: [0.2, 0.5, 0],
          material: { color: '#7C5CFF', metalness: 0.35, roughness: 0.25 },
          physics: { type: 'dynamic', mass: 1, restitution: 0.45, collider: 'box' },
          createdBy: creator,
        }),
        createDefaultScene3DNode({
          id: 'key-light',
          type: 'light',
          name: 'Key Light',
          position: [5, 8, 5],
          light: { kind: 'directional', color: '#FFFFFF', intensity: 2.8, castShadow: true },
          createdBy: creator,
        }),
        createDefaultScene3DNode({
          id: 'main-camera',
          type: 'camera',
          name: 'Main Camera',
          position: [5, 4, 7],
          rotation: [-0.35, 0.58, 0],
          camera: { fov: 50, near: 0.1, far: 500, isActive: true },
          keyframes: [
            { frame: 0, position: [5, 4, 7] },
            { frame: 120, position: [-5, 4.5, 7], easing: 'easeInOut' },
          ],
          createdBy: creator,
        }),
      ];

      for (const n of defaults) {
        const m = new Y.Map<unknown>();
        nodes.set(n.id, m);
        writeScene3DNodeToMap(m, n);
      }
    }
  }, LOCAL_ORIGIN_3D);
}
