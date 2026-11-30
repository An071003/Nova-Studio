import RAPIER from '@dimforge/rapier3d-compat';
import type {
  Keyframe,
  PhysicsForce,
  PhysicsJoint,
  Scene3DEnvironment,
  Scene3DNode,
  Vec3,
} from '@nova/shared';

let rapierInitialized = false;

export async function ensureRapierInit(): Promise<typeof RAPIER> {
  if (!rapierInitialized) {
    await RAPIER.init();
    rapierInitialized = true;
  }
  return RAPIER;
}

export interface PhysicsPoseUpdate {
  position: Vec3;
  rotation: Vec3;
}

export interface PhysicsBakeResult {
  tracks: Array<{ nodeId: string; keyframes: Keyframe[] }>;
  collisionFrames: number[];
}

function eulerToQuaternion(euler: Vec3): { x: number; y: number; z: number; w: number } {
  const [rx, ry, rz] = euler;
  const c1 = Math.cos(rx / 2);
  const c2 = Math.cos(ry / 2);
  const c3 = Math.cos(rz / 2);
  const s1 = Math.sin(rx / 2);
  const s2 = Math.sin(ry / 2);
  const s3 = Math.sin(rz / 2);
  return {
    x: s1 * c2 * c3 + c1 * s2 * s3,
    y: c1 * s2 * c3 - s1 * c2 * s3,
    z: c1 * c2 * s3 + s1 * s2 * c3,
    w: c1 * c2 * c3 - s1 * s2 * s3,
  };
}

function quaternionToEuler(q: { x: number; y: number; z: number; w: number }): Vec3 {
  const sinrCosp = 2 * (q.w * q.x + q.y * q.z);
  const cosrCosp = 1 - 2 * (q.x * q.x + q.y * q.y);
  const rx = Math.atan2(sinrCosp, cosrCosp);

  const sinp = 2 * (q.w * q.y - q.z * q.x);
  const ry = Math.abs(sinp) >= 1 ? Math.sign(sinp) * (Math.PI / 2) : Math.asin(sinp);

  const sinyCosp = 2 * (q.w * q.z + q.x * q.y);
  const cosyCosp = 1 - 2 * (q.y * q.y + q.z * q.z);
  const rz = Math.atan2(sinyCosp, cosyCosp);

  return [rx, ry, rz];
}

/**
 * Rust/WASM (`@dimforge/rapier3d-compat`) rigid-body physics runner for NOVA 3D Studio.
 * Supports joints, explosion/wind forces, collision event capture, and deterministic keyframe baking.
 */
export class RapierPhysicsRunner {
  private world: RAPIER.World | null = null;
  private eventQueue: RAPIER.EventQueue | null = null;
  private readonly bodies = new Map<string, RAPIER.RigidBody>();

  async initFromScene(
    nodes: readonly Scene3DNode[],
    gravity: Vec3 = [0, -9.81, 0],
    joints: readonly PhysicsJoint[] = [],
  ): Promise<void> {
    const rapier = await ensureRapierInit();
    this.dispose();

    const world = new rapier.World({ x: gravity[0], y: gravity[1], z: gravity[2] });
    this.world = world;
    this.eventQueue = new rapier.EventQueue(true);

    for (const node of nodes) {
      if (!node.visible || !node.physics || node.physics.type === 'none') continue;
      if (node.type !== 'primitive' && node.type !== 'glb_asset' && node.type !== 'text3d') {
        continue;
      }

      const bodyDesc =
        node.physics.type === 'dynamic'
          ? rapier.RigidBodyDesc.dynamic()
          : node.physics.type === 'kinematic'
            ? rapier.RigidBodyDesc.kinematicPositionBased()
            : rapier.RigidBodyDesc.fixed();

      bodyDesc.setTranslation(node.position[0], node.position[1], node.position[2]);
      bodyDesc.setRotation(eulerToQuaternion(node.rotation));
      if (node.physics.linearDamping !== undefined) {
        bodyDesc.setLinearDamping(node.physics.linearDamping);
      }
      if (node.physics.angularDamping !== undefined) {
        bodyDesc.setAngularDamping(node.physics.angularDamping);
      }

      const body = world.createRigidBody(bodyDesc);
      const sx = Math.max(0.05, Math.abs(node.scale[0]));
      const sy = Math.max(0.05, Math.abs(node.scale[1]));
      const sz = Math.max(0.05, Math.abs(node.scale[2]));

      let colliderDesc: RAPIER.ColliderDesc;
      if (node.primitive === 'plane') {
        const w = (node.primitiveArgs?.width ?? 1) * sx;
        const d = (node.primitiveArgs?.depth ?? 1) * sz;
        colliderDesc = rapier.ColliderDesc.cuboid(w / 2, 0.05, d / 2);
      } else if (node.physics.collider === 'sphere' || node.primitive === 'sphere') {
        const r = (node.primitiveArgs?.radius ?? 0.5) * Math.max(sx, sy, sz);
        colliderDesc = rapier.ColliderDesc.ball(r);
      } else {
        const w = (node.primitiveArgs?.width ?? 1) * sx;
        const h = (node.primitiveArgs?.height ?? 1) * sy;
        const d = (node.primitiveArgs?.depth ?? 1) * sz;
        colliderDesc = rapier.ColliderDesc.cuboid(w / 2, h / 2, d / 2);
      }

      colliderDesc
        .setRestitution(node.physics.restitution)
        .setFriction(node.physics.friction)
        .setActiveEvents(rapier.ActiveEvents.COLLISION_EVENTS);

      if (node.physics.type === 'dynamic' && node.physics.mass > 0) {
        colliderDesc.setMass(node.physics.mass);
      }
      world.createCollider(colliderDesc, body);
      this.bodies.set(node.id, body);
    }

    for (const joint of joints) {
      const b1 = this.bodies.get(joint.bodyA);
      const b2 = this.bodies.get(joint.bodyB);
      if (!b1 || !b2) continue;

      const a1 = { x: joint.anchorA[0], y: joint.anchorA[1], z: joint.anchorA[2] };
      const a2 = { x: joint.anchorB[0], y: joint.anchorB[1], z: joint.anchorB[2] };
      const ax = joint.axis ?? [0, 1, 0];
      const axisVec = { x: ax[0], y: ax[1], z: ax[2] };

      const jointData =
        joint.kind === 'fixed'
          ? rapier.JointData.fixed(a1, { x: 0, y: 0, z: 0, w: 1 }, a2, { x: 0, y: 0, z: 0, w: 1 })
          : joint.kind === 'spherical'
            ? rapier.JointData.spherical(a1, a2)
            : joint.kind === 'prismatic'
              ? rapier.JointData.prismatic(a1, a2, axisVec)
              : rapier.JointData.revolute(a1, a2, axisVec);

      world.createImpulseJoint(jointData, b1, b2, true);
    }
  }

  private applyFrameForces(forces: readonly PhysicsForce[], currentFrame: number): void {
    for (const force of forces) {
      const shouldFire =
        force.kind === 'wind' ? currentFrame >= force.triggerFrame : currentFrame === force.triggerFrame;
      if (!shouldFire) continue;

      for (const body of this.bodies.values()) {
        if (!body.isDynamic()) continue;
        const pos = body.translation();

        if (force.kind === 'explosion') {
          const dx = pos.x - force.position[0];
          const dy = pos.y - force.position[1];
          const dz = pos.z - force.position[2];
          const dist = Math.hypot(dx, dy, dz);
          const radius = force.radius ?? 8;
          if (dist <= radius) {
            const falloff = Math.max(0.15, 1 - dist / radius);
            const norm = dist > 1e-4 ? dist : 1;
            const nx = dist > 1e-4 ? dx / norm : 0;
            const ny = dist > 1e-4 ? (dy + 0.35) / norm : 1;
            const nz = dist > 1e-4 ? dz / norm : 0;
            const mag = force.strength * falloff;
            body.applyImpulse({ x: nx * mag, y: ny * mag, z: nz * mag }, true);
          }
        } else {
          const dir = force.direction ?? [1, 0, 0];
          const scale = force.kind === 'wind' ? force.strength * 0.04 : force.strength;
          body.applyImpulse(
            { x: dir[0] * scale, y: dir[1] * scale, z: dir[2] * scale },
            true,
          );
        }
      }
    }
  }

  stepDetailed(
    dtSeconds = 1 / 60,
    forces: readonly PhysicsForce[] = [],
    currentFrame = 0,
  ): { updates: Map<string, PhysicsPoseUpdate>; hadCollision: boolean } {
    const updates = new Map<string, PhysicsPoseUpdate>();
    if (!this.world) return { updates, hadCollision: false };

    if (forces.length > 0) {
      this.applyFrameForces(forces, currentFrame);
    }

    this.world.timestep = Math.min(0.05, Math.max(1 / 240, dtSeconds));
    if (this.eventQueue) {
      this.world.step(this.eventQueue);
    } else {
      this.world.step();
    }

    let hadCollision = false;
    this.eventQueue?.drainCollisionEvents((_h1, _h2, started) => {
      if (started) hadCollision = true;
    });

    for (const [id, body] of this.bodies) {
      if (!body.isDynamic()) continue;
      const t = body.translation();
      const r = body.rotation();
      updates.set(id, {
        position: [
          Math.round(t.x * 10000) / 10000,
          Math.round(t.y * 10000) / 10000,
          Math.round(t.z * 10000) / 10000,
        ],
        rotation: quaternionToEuler(r),
      });
    }
    return { updates, hadCollision };
  }

  step(dtSeconds = 1 / 60): Map<string, PhysicsPoseUpdate> {
    return this.stepDetailed(dtSeconds).updates;
  }

  applyImpulse(nodeId: string, impulse: Vec3): void {
    const body = this.bodies.get(nodeId);
    if (body && body.isDynamic()) {
      body.applyImpulse({ x: impulse[0], y: impulse[1], z: impulse[2] }, true);
    }
  }

  dispose(): void {
    this.eventQueue?.free();
    this.eventQueue = null;
    if (this.world) {
      this.world.free();
      this.world = null;
    }
    this.bodies.clear();
  }
}

/**
 * Runs deterministic Rapier3D simulation and returns both baked keyframe tracks
 * and frame numbers where new collisions began (for Impact SFX synthesis).
 */
export async function bakePhysicsSimulationDetailed(
  nodes: readonly Scene3DNode[],
  env: Scene3DEnvironment,
  sampleEveryNFrames = 2,
): Promise<PhysicsBakeResult> {
  const runner = new RapierPhysicsRunner();
  try {
    await runner.initFromScene(nodes, env.gravity, env.joints ?? []);
    const dynamicNodes = nodes.filter(
      (n) => n.visible && n.physics?.type === 'dynamic',
    );
    const tracks = new Map<string, Keyframe[]>();
    for (const n of dynamicNodes) {
      tracks.set(n.id, [
        {
          frame: 0,
          position: [...n.position],
          rotation: [...n.rotation],
          easing: 'linear',
        },
      ]);
    }

    const collisionFrames: number[] = [];
    const dt = 1 / Math.max(1, env.fps);
    const total = Math.max(1, env.durationFrames);
    for (let f = 1; f <= total; f += 1) {
      const { updates, hadCollision } = runner.stepDetailed(dt, env.forces ?? [], f);
      if (hadCollision && (collisionFrames.length === 0 || f - collisionFrames.at(-1)! >= 4)) {
        collisionFrames.push(f);
      }
      if (f % sampleEveryNFrames === 0 || f === total) {
        for (const [nodeId, pose] of updates) {
          const list = tracks.get(nodeId);
          if (list) {
            list.push({
              frame: f,
              position: pose.position,
              rotation: pose.rotation,
              easing: 'linear',
            });
          }
        }
      }
    }

    return {
      tracks: Array.from(tracks.entries()).map(([nodeId, keyframes]) => ({
        nodeId,
        keyframes,
      })),
      collisionFrames,
    };
  } finally {
    runner.dispose();
  }
}

export async function bakePhysicsSimulation(
  nodes: readonly Scene3DNode[],
  env: Scene3DEnvironment,
  sampleEveryNFrames = 2,
): Promise<Array<{ nodeId: string; keyframes: Keyframe[] }>> {
  const res = await bakePhysicsSimulationDetailed(nodes, env, sampleEveryNFrames);
  return res.tracks;
}
