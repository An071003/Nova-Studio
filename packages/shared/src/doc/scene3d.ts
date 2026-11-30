import { z } from 'zod';

export const SCENE3D_SCHEMA_VERSION = 2;

export const Vec3Schema = z.tuple([
  z.number().finite(),
  z.number().finite(),
  z.number().finite(),
]);
export type Vec3 = z.infer<typeof Vec3Schema>;

export const PRIMITIVE_KINDS = ['box', 'sphere', 'cylinder', 'cone', 'torus', 'plane'] as const;
export const PrimitiveKindSchema = z.enum(PRIMITIVE_KINDS);
export type PrimitiveKind = z.infer<typeof PrimitiveKindSchema>;

export const SCENE3D_OBJECT_TYPES = [
  'primitive',
  'glb_asset',
  'light',
  'camera',
  'group',
  'text3d',
] as const;
export const Scene3DObjectTypeSchema = z.enum(SCENE3D_OBJECT_TYPES);
export type Scene3DObjectType = z.infer<typeof Scene3DObjectTypeSchema>;

export const LIGHT_KINDS = ['directional', 'point', 'spot', 'ambient'] as const;
export const LightKindSchema = z.enum(LIGHT_KINDS);
export type LightKind = z.infer<typeof LightKindSchema>;

export const TextureBindingSchema = z.object({
  sourceProjectId: z.string().min(1),
  frameNodeId: z.string().min(1).optional(),
  dataUrl: z.string().max(4_000_000).optional(),
  repeat: z.tuple([z.number().finite().positive(), z.number().finite().positive()]).optional(),
  updatedAt: z.number().finite().optional(),
});
export type TextureBinding = z.infer<typeof TextureBindingSchema>;

export const PbrMaterialSchema = z.object({
  color: z.string().min(1).default('#7C5CFF'),
  metalness: z.number().finite().min(0).max(1).default(0.15),
  roughness: z.number().finite().min(0).max(1).default(0.45),
  opacity: z.number().finite().min(0).max(1).default(1),
  transmission: z.number().finite().min(0).max(1).default(0),
  ior: z.number().finite().min(1).max(2.5).default(1.5),
  emissive: z.string().min(1).default('#000000'),
  emissiveIntensity: z.number().finite().min(0).max(10).default(0),
  wireframe: z.boolean().optional(),
  textureBinding: TextureBindingSchema.optional(),
});
export type PbrMaterial = z.infer<typeof PbrMaterialSchema>;

export const Text3DConfigSchema = z.object({
  text: z.string().min(1).max(80).default('NOVA'),
  fontSize: z.number().finite().min(0.2).max(20).default(1),
  depth: z.number().finite().min(0.02).max(5).default(0.28),
  bevelEnabled: z.boolean().default(true),
  bevelSize: z.number().finite().min(0).max(0.3).default(0.04),
});
export type Text3DConfig = z.infer<typeof Text3DConfigSchema>;

export const PHYSICS_BODY_TYPES = ['none', 'static', 'dynamic', 'kinematic'] as const;
export const PhysicsBodyTypeSchema = z.enum(PHYSICS_BODY_TYPES);
export type PhysicsBodyType = z.infer<typeof PhysicsBodyTypeSchema>;

export const PHYSICS_COLLIDERS = ['box', 'sphere', 'hull', 'trimesh'] as const;
export const PhysicsColliderSchema = z.enum(PHYSICS_COLLIDERS);
export type PhysicsCollider = z.infer<typeof PhysicsColliderSchema>;

export const PhysicsBodySchema = z.object({
  type: PhysicsBodyTypeSchema.default('none'),
  mass: z.number().finite().min(0).max(10_000).default(1),
  restitution: z.number().finite().min(0).max(1).default(0.35),
  friction: z.number().finite().min(0).max(2).default(0.5),
  collider: PhysicsColliderSchema.default('box'),
  linearDamping: z.number().finite().min(0).max(10).optional(),
  angularDamping: z.number().finite().min(0).max(10).optional(),
});
export type PhysicsBody = z.infer<typeof PhysicsBodySchema>;

export const JOINT_KINDS = ['fixed', 'revolute', 'spherical', 'prismatic'] as const;
export const JointKindSchema = z.enum(JOINT_KINDS);
export type JointKind = z.infer<typeof JointKindSchema>;

export const PhysicsJointSchema = z.object({
  id: z.string().min(1),
  kind: JointKindSchema,
  bodyA: z.string().min(1),
  bodyB: z.string().min(1),
  anchorA: Vec3Schema.default([0, 0, 0]),
  anchorB: Vec3Schema.default([0, 0, 0]),
  axis: Vec3Schema.optional(),
});
export type PhysicsJoint = z.infer<typeof PhysicsJointSchema>;

export const FORCE_KINDS = ['explosion', 'wind', 'impulse'] as const;
export const ForceKindSchema = z.enum(FORCE_KINDS);
export type ForceKind = z.infer<typeof ForceKindSchema>;

export const PhysicsForceSchema = z.object({
  id: z.string().min(1),
  kind: ForceKindSchema,
  position: Vec3Schema.default([0, 0, 0]),
  direction: Vec3Schema.optional(),
  strength: z.number().finite().min(-1000).max(1000).default(12),
  radius: z.number().finite().positive().max(100).default(8),
  triggerFrame: z.number().int().min(0).default(0),
});
export type PhysicsForce = z.infer<typeof PhysicsForceSchema>;

export const KEYFRAME_EASINGS = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'bezier'] as const;
export const KeyframeEasingSchema = z.enum(KEYFRAME_EASINGS);
export type KeyframeEasing = z.infer<typeof KeyframeEasingSchema>;

export const KeyframeSchema = z.object({
  frame: z.number().int().min(0),
  position: Vec3Schema.optional(),
  rotation: Vec3Schema.optional(),
  scale: Vec3Schema.optional(),
  lookAt: Vec3Schema.optional(),
  fov: z.number().finite().min(10).max(150).optional(),
  opacity: z.number().finite().min(0).max(1).optional(),
  easing: KeyframeEasingSchema.optional(),
  bezierHandles: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
});
export type Keyframe = z.infer<typeof KeyframeSchema>;

export const PrimitiveArgsSchema = z.object({
  width: z.number().finite().positive().optional(),
  height: z.number().finite().positive().optional(),
  depth: z.number().finite().positive().optional(),
  radius: z.number().finite().positive().optional(),
  segments: z.number().int().min(3).max(128).optional(),
});
export type PrimitiveArgs = z.infer<typeof PrimitiveArgsSchema>;

export const LightConfigSchema = z.object({
  kind: LightKindSchema.default('directional'),
  color: z.string().min(1).default('#FFFFFF'),
  intensity: z.number().finite().min(0).max(50).default(2.5),
  castShadow: z.boolean().default(true),
});
export type LightConfig = z.infer<typeof LightConfigSchema>;

export const CameraConfigSchema = z.object({
  fov: z.number().finite().min(10).max(150).default(50),
  near: z.number().finite().positive().default(0.1),
  far: z.number().finite().positive().default(1000),
  isActive: z.boolean().default(true),
});
export type CameraConfig = z.infer<typeof CameraConfigSchema>;

export const CameraCutSchema = z.object({
  id: z.string().min(1),
  startFrame: z.number().int().min(0),
  endFrame: z.number().int().min(0),
  cameraNodeId: z.string().min(1),
});
export type CameraCut = z.infer<typeof CameraCutSchema>;

export const AudioTrackSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(120),
  assetId: z.string().min(1).optional(),
  kind: z.enum(['music', 'voice', 'sfx']).default('sfx'),
  startFrame: z.number().int().min(0).default(0),
  volume: z.number().finite().min(0).max(2).default(0.9),
  muted: z.boolean().default(false),
  proceduralImpactFrames: z.array(z.number().int().min(0)).max(500).optional(),
});
export type AudioTrack = z.infer<typeof AudioTrackSchema>;

export const PostProcessingSchema = z.object({
  bloomEnabled: z.boolean().default(false),
  bloomStrength: z.number().finite().min(0).max(3).default(0.28),
  bloomThreshold: z.number().finite().min(0).max(1.5).default(0.9),
  dofEnabled: z.boolean().default(false),
  focusDistance: z.number().finite().min(0.5).max(200).default(8),
  vignette: z.boolean().default(false),
});
export type PostProcessingConfig = z.infer<typeof PostProcessingSchema>;

export const Scene3DNodeSchema = z.object({
  id: z.string().min(1),
  type: Scene3DObjectTypeSchema,
  parentId: z.string().min(1).nullable().default(null),
  name: z.string().max(200),
  visible: z.boolean().default(true),
  locked: z.boolean().default(false),
  position: Vec3Schema.default([0, 0, 0]),
  rotation: Vec3Schema.default([0, 0, 0]),
  scale: Vec3Schema.default([1, 1, 1]),
  primitive: PrimitiveKindSchema.optional(),
  primitiveArgs: PrimitiveArgsSchema.optional(),
  assetId: z.string().min(1).optional(),
  assetVersion: z.number().int().min(0).optional(),
  preserveScale: z.boolean().optional(),
  text3d: Text3DConfigSchema.optional(),
  material: PbrMaterialSchema.optional(),
  light: LightConfigSchema.optional(),
  camera: CameraConfigSchema.optional(),
  physics: PhysicsBodySchema.optional(),
  keyframes: z.array(KeyframeSchema).optional(),
  createdBy: z.string().min(1),
  updatedAt: z.number().finite(),
});
export type Scene3DNode = z.infer<typeof Scene3DNodeSchema>;

export const HDRI_PRESETS = ['studio', 'sunset', 'night', 'warehouse', 'none'] as const;
export const HdriPresetSchema = z.enum(HDRI_PRESETS);
export type HdriPreset = z.infer<typeof HdriPresetSchema>;

export const Scene3DEnvironmentSchema = z.object({
  backgroundColor: z.string().min(1).default('#0F1117'),
  hdriPreset: HdriPresetSchema.default('studio'),
  hdriRotation: z.number().finite().min(0).max(360).optional(),
  exposure: z.number().finite().min(0.3).max(2.5).optional(),
  studioBackdrop: z.boolean().optional(),
  gravity: Vec3Schema.default([0, -9.81, 0]),
  fps: z.union([z.literal(24), z.literal(30), z.literal(60)]).default(30),
  durationFrames: z.number().int().min(15).max(3600).default(150),
  joints: z.array(PhysicsJointSchema).optional(),
  forces: z.array(PhysicsForceSchema).optional(),
  cameraCuts: z.array(CameraCutSchema).optional(),
  audioTracks: z.array(AudioTrackSchema).optional(),
  postProcessing: PostProcessingSchema.optional(),
});
export type Scene3DEnvironment = z.infer<typeof Scene3DEnvironmentSchema>;

export const DEFAULT_SCENE3D_ENV: Scene3DEnvironment = {
  backgroundColor: '#0F1117',
  hdriPreset: 'studio',
  gravity: [0, -9.81, 0],
  fps: 30,
  durationFrames: 150,
};
