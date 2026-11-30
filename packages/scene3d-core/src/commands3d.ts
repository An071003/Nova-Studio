import type {
  AudioTrack,
  CameraConfig,
  CameraCut,
  Keyframe,
  LightConfig,
  PbrMaterial,
  PhysicsBody,
  PhysicsForce,
  PhysicsJoint,
  PostProcessingConfig,
  Scene3DEnvironment,
  Scene3DNode,
} from '@nova/shared';
import * as Y from 'yjs';
import {
  createDefaultScene3DNode,
  getScene3DRoots,
  initializeScene3DDocIfEmpty,
  LOCAL_ORIGIN_3D,
  readScene3DEnvironment,
  readScene3DNodeFromMap,
  writeScene3DEnvironment,
  writeScene3DNodeToMap,
  type CreateScene3DInput,
} from './doc3d.js';

export type Scene3DNodePatch = Partial<Omit<Scene3DNode, 'id' | 'type' | 'createdBy'>>;

export type Scene3DCommand =
  | { type: 'createObject'; input: Omit<CreateScene3DInput, 'createdBy'> }
  | { type: 'updateObjects'; patches: Array<{ id: string; patch: Scene3DNodePatch }> }
  | { type: 'deleteObjects'; ids: string[] }
  | { type: 'setMaterial'; nodeId: string; material: Partial<PbrMaterial> }
  | { type: 'setPhysics'; nodeId: string; physics: Partial<PhysicsBody> }
  | { type: 'setLight'; nodeId: string; light: Partial<LightConfig> }
  | { type: 'setCamera'; nodeId: string; camera: Partial<CameraConfig> }
  | { type: 'setKeyframe'; nodeId: string; keyframe: Keyframe }
  | {
      type: 'setBakedKeyframes';
      tracks: Array<{ nodeId: string; keyframes: Keyframe[] }>;
    }
  | { type: 'setCameraCuts'; cameraCuts: CameraCut[] }
  | { type: 'setAudioTracks'; audioTracks: AudioTrack[] }
  | { type: 'setJoints'; joints: PhysicsJoint[] }
  | { type: 'setForces'; forces: PhysicsForce[] }
  | { type: 'setPostProcessing'; postProcessing: PostProcessingConfig }
  | { type: 'updateEnvironment'; patch: Partial<Scene3DEnvironment> }
  | { type: 'resetDemoScene' };

export interface Scene3DCommandResult {
  createdIds: string[];
  updatedIds: string[];
  deletedIds: string[];
}

export class Scene3DCommandBus {
  private readOnly: boolean;

  constructor(
    private readonly doc: Y.Doc,
    private readonly userId: string,
    opts?: { readOnly?: boolean },
  ) {
    this.readOnly = opts?.readOnly ?? false;
  }

  setReadOnly(readOnly: boolean): void {
    this.readOnly = readOnly;
  }

  isReadOnly(): boolean {
    return this.readOnly;
  }

  execute(cmd: Scene3DCommand): Scene3DCommandResult {
    const empty: Scene3DCommandResult = { createdIds: [], updatedIds: [], deletedIds: [] };
    if (this.readOnly) return empty;

    initializeScene3DDocIfEmpty(this.doc, { createdBy: this.userId });
    const result: Scene3DCommandResult = { createdIds: [], updatedIds: [], deletedIds: [] };

    this.doc.transact(() => {
      const { nodes } = getScene3DRoots(this.doc);
      const now = Date.now();

      switch (cmd.type) {
        case 'createObject': {
          const node = createDefaultScene3DNode({ ...cmd.input, createdBy: this.userId });
          const m = new Y.Map<unknown>();
          nodes.set(node.id, m);
          writeScene3DNodeToMap(m, node);
          result.createdIds.push(node.id);
          break;
        }
        case 'updateObjects': {
          for (const { id, patch } of cmd.patches) {
            const nodeMap = nodes.get(id);
            if (!nodeMap) continue;
            for (const [k, v] of Object.entries(patch)) {
              if (v === undefined) continue;
              nodeMap.set(k, Array.isArray(v) ? [...v] : v);
            }
            nodeMap.set('updatedAt', now);
            result.updatedIds.push(id);
          }
          break;
        }
        case 'deleteObjects': {
          for (const id of cmd.ids) {
            if (nodes.has(id)) {
              nodes.delete(id);
              result.deletedIds.push(id);
            }
          }
          break;
        }
        case 'setMaterial': {
          const nodeMap = nodes.get(cmd.nodeId);
          const existing = nodeMap ? readScene3DNodeFromMap(nodeMap) : null;
          if (!nodeMap || !existing) break;
          nodeMap.set('material', {
            color: '#7C5CFF',
            metalness: 0.15,
            roughness: 0.45,
            opacity: 1,
            transmission: 0,
            ior: 1.5,
            emissive: '#000000',
            emissiveIntensity: 0,
            ...existing.material,
            ...cmd.material,
          });
          nodeMap.set('updatedAt', now);
          result.updatedIds.push(cmd.nodeId);
          break;
        }
        case 'setPhysics': {
          const nodeMap = nodes.get(cmd.nodeId);
          const existing = nodeMap ? readScene3DNodeFromMap(nodeMap) : null;
          if (!nodeMap || !existing) break;
          nodeMap.set('physics', {
            type: 'none',
            mass: 1,
            restitution: 0.35,
            friction: 0.5,
            collider: existing.primitive === 'sphere' ? 'sphere' : 'box',
            ...existing.physics,
            ...cmd.physics,
          });
          nodeMap.set('updatedAt', now);
          result.updatedIds.push(cmd.nodeId);
          break;
        }
        case 'setLight': {
          const nodeMap = nodes.get(cmd.nodeId);
          const existing = nodeMap ? readScene3DNodeFromMap(nodeMap) : null;
          if (!nodeMap || !existing) break;
          nodeMap.set('light', {
            kind: 'directional',
            color: '#FFFFFF',
            intensity: 2.5,
            castShadow: true,
            ...existing.light,
            ...cmd.light,
          });
          nodeMap.set('updatedAt', now);
          result.updatedIds.push(cmd.nodeId);
          break;
        }
        case 'setCamera': {
          const nodeMap = nodes.get(cmd.nodeId);
          const existing = nodeMap ? readScene3DNodeFromMap(nodeMap) : null;
          if (!nodeMap || !existing) break;
          nodeMap.set('camera', {
            fov: 50,
            near: 0.1,
            far: 1000,
            isActive: true,
            ...existing.camera,
            ...cmd.camera,
          });
          nodeMap.set('updatedAt', now);
          result.updatedIds.push(cmd.nodeId);
          break;
        }
        case 'setKeyframe': {
          const nodeMap = nodes.get(cmd.nodeId);
          const existing = nodeMap ? readScene3DNodeFromMap(nodeMap) : null;
          if (!nodeMap || !existing) break;
          const prev = existing.keyframes ?? [];
          const filtered = prev.filter((k) => k.frame !== cmd.keyframe.frame);
          filtered.push({ ...cmd.keyframe });
          filtered.sort((a, b) => a.frame - b.frame);
          nodeMap.set('keyframes', filtered);
          nodeMap.set('updatedAt', now);
          result.updatedIds.push(cmd.nodeId);
          break;
        }
        case 'setBakedKeyframes': {
          for (const track of cmd.tracks) {
            const nodeMap = nodes.get(track.nodeId);
            if (!nodeMap) continue;
            const sorted = [...track.keyframes].sort((a, b) => a.frame - b.frame);
            nodeMap.set('keyframes', sorted);
            nodeMap.set('updatedAt', now);
            result.updatedIds.push(track.nodeId);
          }
          break;
        }
        case 'setCameraCuts': {
          const current = readScene3DEnvironment(this.doc);
          writeScene3DEnvironment(this.doc, { ...current, cameraCuts: cmd.cameraCuts });
          break;
        }
        case 'setAudioTracks': {
          const current = readScene3DEnvironment(this.doc);
          writeScene3DEnvironment(this.doc, { ...current, audioTracks: cmd.audioTracks });
          break;
        }
        case 'setJoints': {
          const current = readScene3DEnvironment(this.doc);
          writeScene3DEnvironment(this.doc, { ...current, joints: cmd.joints });
          break;
        }
        case 'setForces': {
          const current = readScene3DEnvironment(this.doc);
          writeScene3DEnvironment(this.doc, { ...current, forces: cmd.forces });
          break;
        }
        case 'setPostProcessing': {
          const current = readScene3DEnvironment(this.doc);
          writeScene3DEnvironment(this.doc, { ...current, postProcessing: cmd.postProcessing });
          break;
        }
        case 'updateEnvironment': {
          const current = readScene3DEnvironment(this.doc);
          writeScene3DEnvironment(this.doc, { ...current, ...cmd.patch });
          break;
        }
        case 'resetDemoScene': {
          for (const key of Array.from(nodes.keys())) {
            nodes.delete(key);
          }
          break;
        }
      }
    }, LOCAL_ORIGIN_3D);

    if (cmd.type === 'resetDemoScene') {
      initializeScene3DDocIfEmpty(this.doc, { createdBy: this.userId });
    }

    return result;
  }
}
