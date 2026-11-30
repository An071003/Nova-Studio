import type {
  KeyframeEasing,
  Scene3DEnvironment,
  Scene3DNode,
  Vec3,
} from '@nova/shared';

export interface EvaluatedNodePose {
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  lookAt?: Vec3;
  fov?: number;
  opacity?: number;
}

/** Evaluates a 1D cubic Bezier easing curve defined by handles `[x1, y1, x2, y2]` at normalized progress `t`. */
export function evaluateCubicBezier(
  t: number,
  handles: readonly [number, number, number, number],
): number {
  const [x1, y1, x2, y2] = handles;
  const clamped = Math.max(0, Math.min(1, t));
  if (clamped <= 0) return 0;
  if (clamped >= 1) return 1;

  // Newton-Raphson solve for parameter u where BezierX(u) = t
  let u = clamped;
  for (let i = 0; i < 6; i += 1) {
    const inv = 1 - u;
    const x = 3 * inv * inv * u * x1 + 3 * inv * u * u * x2 + u * u * u;
    const dx =
      3 * inv * inv * x1 +
      6 * inv * u * (x2 - x1) +
      3 * u * u * (1 - x2);
    if (Math.abs(dx) < 1e-5) break;
    u = Math.max(0, Math.min(1, u - (x - clamped) / dx));
  }

  const inv = 1 - u;
  return 3 * inv * inv * u * y1 + 3 * inv * u * u * y2 + u * u * u;
}

function applyEasing(
  t: number,
  easing: KeyframeEasing | undefined,
  bezierHandles?: readonly [number, number, number, number],
): number {
  const clamped = Math.max(0, Math.min(1, t));
  if (easing === 'bezier' && bezierHandles) {
    return evaluateCubicBezier(clamped, bezierHandles);
  }
  switch (easing) {
    case 'easeIn':
      return clamped * clamped;
    case 'easeOut':
      return 1 - (1 - clamped) * (1 - clamped);
    case 'easeInOut':
      return clamped < 0.5
        ? 2 * clamped * clamped
        : 1 - Math.pow(-2 * clamped + 2, 2) / 2;
    case 'linear':
    default:
      return clamped;
  }
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpVec3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

/** Evaluates a 3D node's interpolated transform/camera/opacity at a given timeline frame. */
export function evaluateNodeAtFrame(node: Scene3DNode, frame: number): EvaluatedNodePose {
  const kfs = node.keyframes;
  if (!kfs || kfs.length === 0) {
    return {
      position: node.position,
      rotation: node.rotation,
      scale: node.scale,
      fov: node.camera?.fov,
      opacity: node.material?.opacity,
    };
  }

  const sorted = [...kfs].sort((a, b) => a.frame - b.frame);
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;

  if (frame <= first.frame) {
    return {
      position: first.position ?? node.position,
      rotation: first.rotation ?? node.rotation,
      scale: first.scale ?? node.scale,
      lookAt: first.lookAt,
      fov: first.fov ?? node.camera?.fov,
      opacity: first.opacity ?? node.material?.opacity,
    };
  }
  if (frame >= last.frame) {
    return {
      position: last.position ?? node.position,
      rotation: last.rotation ?? node.rotation,
      scale: last.scale ?? node.scale,
      lookAt: last.lookAt,
      fov: last.fov ?? node.camera?.fov,
      opacity: last.opacity ?? node.material?.opacity,
    };
  }

  let prev = first;
  let next = last;
  for (let i = 0; i < sorted.length - 1; i += 1) {
    const a = sorted[i]!;
    const b = sorted[i + 1]!;
    if (frame >= a.frame && frame <= b.frame) {
      prev = a;
      next = b;
      break;
    }
  }

  const span = Math.max(1, next.frame - prev.frame);
  const t = applyEasing((frame - prev.frame) / span, next.easing, next.bezierHandles);

  const p0 = prev.position ?? node.position;
  const p1 = next.position ?? prev.position ?? node.position;
  const r0 = prev.rotation ?? node.rotation;
  const r1 = next.rotation ?? prev.rotation ?? node.rotation;
  const s0 = prev.scale ?? node.scale;
  const s1 = next.scale ?? prev.scale ?? node.scale;

  const fov0 = prev.fov ?? node.camera?.fov;
  const fov1 = next.fov ?? fov0;
  const op0 = prev.opacity ?? node.material?.opacity;
  const op1 = next.opacity ?? op0;
  const look0 = prev.lookAt;
  const look1 = next.lookAt ?? look0;

  return {
    position: lerpVec3(p0, p1, t),
    rotation: lerpVec3(r0, r1, t),
    scale: lerpVec3(s0, s1, t),
    lookAt: look0 && look1 ? lerpVec3(look0, look1, t) : next.lookAt ?? prev.lookAt,
    fov: fov0 !== undefined && fov1 !== undefined ? lerp(fov0, fov1, t) : undefined,
    opacity: op0 !== undefined && op1 !== undefined ? lerp(op0, op1, t) : undefined,
  };
}

/** Resolves the active camera node at a given timeline frame using `cameraCuts` or `isActive`. */
export function resolveActiveCameraAtFrame(
  nodes: readonly Scene3DNode[],
  env: Scene3DEnvironment,
  frame: number,
): Scene3DNode | null {
  const cameras = nodes.filter((n) => n.type === 'camera' && n.visible);
  if (cameras.length === 0) return null;

  const cut = (env.cameraCuts ?? []).find(
    (c) => frame >= c.startFrame && frame <= c.endFrame,
  );
  if (cut) {
    const matched = cameras.find((c) => c.id === cut.cameraNodeId);
    if (matched) return matched;
  }

  return cameras.find((c) => c.camera?.isActive) ?? cameras[0] ?? null;
}
