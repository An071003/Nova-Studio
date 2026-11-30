import { DEFAULT_SCENE3D_ENV, type Scene3DNode } from '@nova/shared';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  bakePhysicsSimulation,
  bakePhysicsSimulationDetailed,
  RapierPhysicsRunner,
} from './physics-world.js';
import { buildText3DGeometries } from './text3d-geometry.js';
import { createCinematicGradingPass } from './cinematic-post.js';
import { createCinematicSkyDome } from './cinematic-sky.js';
import { computeObjectTopologyStats } from './three-renderer.js';

describe('@nova/editor-three Rapier3D physics', () => {
  const floor: Scene3DNode = {
    id: 'floor',
    type: 'primitive',
    primitive: 'plane',
    parentId: null,
    name: 'Floor',
    visible: true,
    locked: false,
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [20, 1, 20],
    primitiveArgs: { width: 1, depth: 1 },
    physics: { type: 'static', mass: 0, restitution: 0.2, friction: 0.6, collider: 'box' },
    createdBy: 'u1',
    updatedAt: 1,
  };

  const ball: Scene3DNode = {
    id: 'ball',
    type: 'primitive',
    primitive: 'sphere',
    parentId: null,
    name: 'Ball',
    visible: true,
    locked: false,
    position: [0, 5, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    primitiveArgs: { radius: 0.5 },
    physics: { type: 'dynamic', mass: 1, restitution: 0.4, friction: 0.5, collider: 'sphere' },
    createdBy: 'u1',
    updatedAt: 1,
  };

  it('drops a dynamic rigid body under gravity and collides with static floor', async () => {
    const runner = new RapierPhysicsRunner();
    await runner.initFromScene([floor, ball], [0, -9.81, 0]);

    let lastY = 5;
    for (let i = 0; i < 120; i += 1) {
      const updates = runner.step(1 / 60);
      const pose = updates.get('ball');
      if (pose) {
        lastY = pose.position[1];
      }
    }
    runner.dispose();

    expect(lastY).toBeLessThan(2);
    expect(lastY).toBeGreaterThan(0.2);
  });

  it('bakes deterministic keyframe tracks across timeline duration', async () => {
    const tracks = await bakePhysicsSimulation(
      [floor, ball],
      { ...DEFAULT_SCENE3D_ENV, fps: 30, durationFrames: 30 },
      5,
    );
    expect(tracks).toHaveLength(1);
    expect(tracks[0]?.nodeId).toBe('ball');
    expect(tracks[0]?.keyframes[0]?.position?.[1]).toBe(5);
    expect(tracks[0]?.keyframes.at(-1)?.frame).toBe(30);
    expect(tracks[0]?.keyframes.at(-1)?.position?.[1]).toBeLessThan(5);
  });

  it('detects collisionFrames, applies explosion forces/joints, and extrudes 3D text', async () => {
    const detailed = await bakePhysicsSimulationDetailed(
      [floor, { ...ball, position: [0, 1.4, 0] }],
      {
        ...DEFAULT_SCENE3D_ENV,
        fps: 30,
        durationFrames: 45,
        forces: [
          {
            id: 'f1',
            kind: 'explosion',
            position: [-1, 0, 0],
            strength: 8,
            radius: 5,
            triggerFrame: 2,
          },
        ],
      },
      2,
    );
    expect(detailed.tracks[0]?.keyframes.at(-1)?.position?.[0]).toBeGreaterThan(0.2);
    expect(detailed.collisionFrames.length).toBeGreaterThan(0);

    const anchor: Scene3DNode = {
      ...ball,
      id: 'anchor',
      physics: { type: 'static', mass: 0, restitution: 0.2, friction: 0.5, collider: 'sphere' },
      position: [0, 4, 0],
    };
    const pendulum: Scene3DNode = { ...ball, id: 'pendulum', position: [1.5, 4, 0] };
    const runner = new RapierPhysicsRunner();
    await runner.initFromScene([anchor, pendulum], [0, -9.81, 0], [
      {
        id: 'j1',
        kind: 'revolute',
        bodyA: 'anchor',
        bodyB: 'pendulum',
        anchorA: [0, 0, 0],
        anchorB: [-1.5, 0, 0],
        axis: [0, 0, 1],
      },
    ]);
    for (let i = 0; i < 30; i += 1) runner.step(1 / 60);
    const pos = runner.step(1 / 60).get('pendulum')?.position;
    runner.dispose();
    expect(pos).toBeDefined();
    expect(Math.hypot(pos![0], pos![1] - 4)).toBeLessThan(1.7);

    const geoms = buildText3DGeometries({
      text: 'NOVA 3D!',
      fontSize: 1,
      depth: 0.25,
      bevelEnabled: true,
      bevelSize: 0.03,
    });
    expect(geoms.length).toBeGreaterThan(10);
    geoms.forEach((g) => g.dispose());

    const group = new THREE.Group();
    const box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
    group.add(box);
    const stats = computeObjectTopologyStats(group);
    expect(stats.meshes).toBe(1);
    expect(stats.triangles).toBe(12);
    expect(stats.vertices).toBeGreaterThan(0);
    box.geometry.dispose();
    (box.material as THREE.Material).dispose();

    const sky = createCinematicSkyDome('sunset');
    expect(sky.name).toBe('nova-cinematic-sky');
    sky.geometry.dispose();
    (sky.material as THREE.Material).dispose();

    const pass = createCinematicGradingPass();
    expect(pass.uniforms.uLetterbox?.value).toBe(1.0);
    pass.dispose();
  });
});
