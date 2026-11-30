import { z } from 'zod';
import {
  JointKindSchema,
  KeyframeSchema,
  LightConfigSchema,
  PbrMaterialSchema,
  PhysicsBodySchema,
  PrimitiveArgsSchema,
  PrimitiveKindSchema,
  Scene3DEnvironmentSchema,
  Text3DConfigSchema,
  Vec3Schema,
} from '../doc/scene3d.js';

export const GEN3D_PROCESS_QUEUE = 'gen3d-process';
export const RENDER3D_PROCESS_QUEUE = 'render3d-process';

export const AI_TOOL_NAMES = [
  'list_scene_objects',
  'create_3d_primitive',
  'create_3d_text',
  'set_material_pbr',
  'configure_physics',
  'add_physics_joint',
  'add_camera_cut',
  'add_keyframe',
  'update_environment',
  'delete_3d_object',
  'generate_3d_model',
  'render_3d_video',
] as const;

export const AiToolNameSchema = z.enum(AI_TOOL_NAMES);
export type AiToolName = z.infer<typeof AiToolNameSchema>;

export const Create3DPrimitiveArgsSchema = z.object({
  name: z.string().min(1).max(120).default('Object'),
  primitive: PrimitiveKindSchema.default('box'),
  position: Vec3Schema.default([0, 1, 0]),
  rotation: Vec3Schema.default([0, 0, 0]),
  scale: Vec3Schema.default([1, 1, 1]),
  primitiveArgs: PrimitiveArgsSchema.optional(),
  material: PbrMaterialSchema.partial().optional(),
  physics: PhysicsBodySchema.partial().optional(),
  light: LightConfigSchema.partial().optional(),
});

export const Create3DTextArgsSchema = z.object({
  name: z.string().min(1).max(120).default('3D Text'),
  text: z.string().min(1).max(80),
  position: Vec3Schema.default([0, 1.5, 0]),
  rotation: Vec3Schema.default([0, 0, 0]),
  scale: Vec3Schema.default([1, 1, 1]),
  text3d: Text3DConfigSchema.partial().optional(),
  material: PbrMaterialSchema.partial().optional(),
  physics: PhysicsBodySchema.partial().optional(),
});

export const SetMaterialPbrArgsSchema = z.object({
  nodeId: z.string().min(1),
  material: PbrMaterialSchema.partial(),
});

export const ConfigurePhysicsArgsSchema = z.object({
  nodeId: z.string().min(1),
  physics: PhysicsBodySchema.partial(),
});

export const AddPhysicsJointArgsSchema = z.object({
  kind: JointKindSchema.default('revolute'),
  bodyA: z.string().min(1),
  bodyB: z.string().min(1),
  anchorA: Vec3Schema.default([0, 0, 0]),
  anchorB: Vec3Schema.default([0, 0, 0]),
  axis: Vec3Schema.optional(),
});

export const AddCameraCutArgsSchema = z.object({
  startFrame: z.number().int().min(0),
  endFrame: z.number().int().min(1),
  cameraNodeId: z.string().min(1),
});

export const AddKeyframeArgsSchema = z.object({
  nodeId: z.string().min(1),
  keyframe: KeyframeSchema,
});

export const UpdateEnvironmentArgsSchema = Scene3DEnvironmentSchema.partial();

export const Delete3DObjectArgsSchema = z.object({
  nodeId: z.string().min(1),
});

export const GEN3D_PROVIDERS = [
  'tripo3d',
  'fal-hunyuan',
  'meshy',
  'local-http',
  'procedural',
] as const;
export const Gen3DProviderSchema = z.enum(GEN3D_PROVIDERS);
export type Gen3DProvider = z.infer<typeof Gen3DProviderSchema>;

export const Gen3DModeSchema = z.enum(['text-to-3d', 'image-to-3d']);
export type Gen3DMode = z.infer<typeof Gen3DModeSchema>;

export const Gen3DStyleSchema = z.enum(['realistic', 'sculpture', 'stylized', 'game-asset']);
export type Gen3DStyle = z.infer<typeof Gen3DStyleSchema>;

export const Gen3DQualitySchema = z.enum(['draft', 'standard', 'high']);
export type Gen3DQuality = z.infer<typeof Gen3DQualitySchema>;

export const Generate3DModelArgsSchema = z.object({
  prompt: z.string().trim().min(1).max(1000),
  name: z.string().trim().min(1).max(120).optional(),
  position: Vec3Schema.default([0, 0, 0]),
  scale: Vec3Schema.default([1, 1, 1]),
  provider: Gen3DProviderSchema.default('procedural'),
  mode: Gen3DModeSchema.default('text-to-3d'),
  style: Gen3DStyleSchema.default('realistic'),
  quality: Gen3DQualitySchema.default('standard'),
  pbr: z.boolean().default(true),
});

export const Render3DVideoToolArgsSchema = z.object({
  mode: z.enum(['fast-mp4', 'blender-cinema']).default('blender-cinema'),
  width: z.number().int().min(320).max(3840).default(1280),
  height: z.number().int().min(240).max(2160).default(720),
  fps: z.union([z.literal(24), z.literal(30), z.literal(60)]).default(30),
});

export const ExecuteAiToolSchema = z.object({
  name: AiToolNameSchema,
  arguments: z.record(z.string(), z.unknown()).default({}),
});
export type ExecuteAiToolDto = z.infer<typeof ExecuteAiToolSchema>;

export const ExecuteAiToolResultSchema = z.object({
  ok: z.boolean(),
  name: AiToolNameSchema,
  summary: z.string(),
  data: z.unknown().optional(),
});
export type ExecuteAiToolResult = z.infer<typeof ExecuteAiToolResultSchema>;

export const AI_CHAT_PROVIDERS = ['ollama', 'openai', 'gemini', 'builtin'] as const;
export const AiChatProviderSchema = z.enum(AI_CHAT_PROVIDERS);
export type AiChatProvider = z.infer<typeof AiChatProviderSchema>;

export const AiChatRequestSchema = z.object({
  prompt: z.string().trim().min(1).max(4000),
  provider: AiChatProviderSchema.default('builtin'),
  model: z.string().trim().max(120).optional(),
  baseUrl: z.string().url().max(300).optional(),
  apiKey: z.string().max(300).optional(),
});
export type AiChatRequestDto = z.infer<typeof AiChatRequestSchema>;

export const AiChatResponseSchema = z.object({
  reply: z.string(),
  provider: AiChatProviderSchema,
  toolResults: z.array(ExecuteAiToolResultSchema),
});
export type AiChatResponse = z.infer<typeof AiChatResponseSchema>;

export const CreateGen3DJobSchema = z
  .object({
    prompt: z.string().trim().max(1000).default(''),
    mode: Gen3DModeSchema.default('text-to-3d'),
    imageAssetId: z.string().min(1).optional(),
    imageBase64: z.string().min(16).max(10_000_000).optional(),
    name: z.string().trim().min(1).max(120).optional(),
    provider: Gen3DProviderSchema.default('procedural'),
    style: Gen3DStyleSchema.default('realistic'),
    quality: Gen3DQualitySchema.default('standard'),
    pbr: z.boolean().default(true),
    apiKey: z.string().max(300).optional(),
    baseUrl: z.string().url().max(300).optional(),
    position: Vec3Schema.default([0, 0, 0]),
    scale: Vec3Schema.default([1, 1, 1]),
  })
  .refine(
    (data) =>
      data.prompt.trim().length > 0 ||
      Boolean(data.imageBase64) ||
      Boolean(data.imageAssetId),
    { message: 'Provide either a text prompt or a reference image' },
  );
export type CreateGen3DJobDto = z.infer<typeof CreateGen3DJobSchema>;

export const Gen3DProcessJobSchema = z.object({
  jobId: z.string().min(1),
  projectId: z.string().min(1),
  userId: z.string().min(1),
  assetId: z.string().min(1),
  assetKey: z.string().min(1),
  nodeId: z.string().min(1).optional(),
  mode: Gen3DModeSchema.default('text-to-3d'),
  prompt: z.string().default(''),
  imageAssetId: z.string().min(1).optional(),
  imageBase64: z.string().max(10_000_000).optional(),
  provider: Gen3DProviderSchema,
  style: Gen3DStyleSchema.default('realistic'),
  quality: Gen3DQualitySchema.default('standard'),
  pbr: z.boolean().default(true),
  apiKey: z.string().max(300).optional(),
  baseUrl: z.string().max(300).optional(),
  nodeName: z.string().min(1),
  position: Vec3Schema,
  scale: Vec3Schema,
});
export type Gen3DProcessJob = z.infer<typeof Gen3DProcessJobSchema>;

export const Gen3DJobResponseSchema = z.object({
  jobId: z.string(),
  status: z.enum(['PENDING', 'PROCESSING', 'READY', 'FAILED']),
  progress: z.number().int().min(0).max(100).optional(),
  stage: z.string().optional(),
  provider: Gen3DProviderSchema.optional(),
  assetId: z.string().optional(),
  nodeId: z.string().optional(),
  glbUrl: z.string().url().optional(),
  assetVersion: z.number().int().min(0).optional(),
  error: z.string().optional(),
});
export type Gen3DJobResponse = z.infer<typeof Gen3DJobResponseSchema>;

export const Gen3DProvidersStatusSchema = z.object({
  tripo3dConfigured: z.boolean(),
  falConfigured: z.boolean(),
  meshyConfigured: z.boolean(),
  localGen3dUrl: z.string().nullable(),
  localGen3dOnline: z.boolean(),
  localGen3dGpu: z.string().nullable(),
  localGen3dEngine: z.string().nullable(),
});
export type Gen3DProvidersStatus = z.infer<typeof Gen3DProvidersStatusSchema>;

export const Render3DModeSchema = z.enum(['fast-mp4', 'blender-cinema']);
export type Render3DMode = z.infer<typeof Render3DModeSchema>;

export const RenderAudioInputSchema = z.object({
  assetId: z.string().min(1).optional(),
  assetKey: z.string().min(1).optional(),
  startFrame: z.number().int().min(0).default(0),
  volume: z.number().finite().min(0).max(2).default(0.9),
  proceduralImpactFrames: z.array(z.number().int().min(0)).max(500).optional(),
});
export type RenderAudioInput = z.infer<typeof RenderAudioInputSchema>;

export const CreateRender3DJobSchema = z.object({
  mode: Render3DModeSchema.default('fast-mp4'),
  engine: z.enum(['CYCLES', 'BLENDER_EEVEE_NEXT']).default('CYCLES'),
  width: z.number().int().min(320).max(3840).default(1280),
  height: z.number().int().min(240).max(2160).default(720),
  fps: z.union([z.literal(24), z.literal(30), z.literal(60)]).default(30),
  samples: z.number().int().min(8).max(512).default(32),
  framesBase64: z.array(z.string().min(1)).max(600).optional(),
  frameFormat: z.enum(['png', 'jpeg']).default('png'),
  audioTracks: z.array(RenderAudioInputSchema).max(16).optional(),
});
export type CreateRender3DJobDto = z.infer<typeof CreateRender3DJobSchema>;

export const Render3DProcessJobSchema = z.object({
  jobId: z.string().min(1),
  projectId: z.string().min(1),
  mode: Render3DModeSchema,
  engine: z.enum(['CYCLES', 'BLENDER_EEVEE_NEXT']),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  fps: z.union([z.literal(24), z.literal(30), z.literal(60)]),
  samples: z.number().int().positive(),
  outputKey: z.string().min(1),
  scriptKey: z.string().min(1).optional(),
  blenderScript: z.string().optional(),
  framesBase64: z.array(z.string()).optional(),
  frameFormat: z.enum(['png', 'jpeg']).optional(),
  audioTracks: z.array(RenderAudioInputSchema).optional(),
  assetKeys: z.record(z.string(), z.string()).optional(),
});
export type Render3DProcessJob = z.infer<typeof Render3DProcessJobSchema>;

export const Render3DJobResponseSchema = z.object({
  jobId: z.string(),
  mode: Render3DModeSchema,
  status: z.enum(['PENDING', 'PROCESSING', 'READY', 'FAILED']),
  url: z.string().url().optional(),
  scriptUrl: z.string().url().optional(),
  blenderAvailable: z.boolean().optional(),
  error: z.string().optional(),
});
export type Render3DJobResponse = z.infer<typeof Render3DJobResponseSchema>;

export const Bridge2DFramesResponseSchema = z.object({
  projects: z.array(
    z.object({
      projectId: z.string(),
      projectName: z.string(),
      frames: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          width: z.number(),
          height: z.number(),
        }),
      ),
    }),
  ),
});
export type Bridge2DFramesResponse = z.infer<typeof Bridge2DFramesResponseSchema>;

export const BridgeSnapshotTo2DSchema = z.object({
  targetProjectId: z.string().min(1),
  name: z.string().trim().min(1).max(120).default('3D Snapshot'),
  imageBase64: z.string().min(16).max(12_000_000),
});
export type BridgeSnapshotTo2DDto = z.infer<typeof BridgeSnapshotTo2DSchema>;

export const BridgeSnapshotTo2DResponseSchema = z.object({
  assetId: z.string(),
  nodeId: z.string(),
  targetProjectId: z.string(),
});
export type BridgeSnapshotTo2DResponse = z.infer<typeof BridgeSnapshotTo2DResponseSchema>;
