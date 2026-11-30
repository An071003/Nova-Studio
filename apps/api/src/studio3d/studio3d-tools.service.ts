import { createHash, randomUUID } from 'node:crypto';
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import {
  AddCameraCutArgsSchema,
  AddKeyframeArgsSchema,
  AddPhysicsJointArgsSchema,
  CanvasNodeSchema,
  ConfigurePhysicsArgsSchema,
  Create3DPrimitiveArgsSchema,
  Create3DTextArgsSchema,
  DEFAULT_PAGE_ID,
  DEFAULT_SCENE3D_ENV,
  Delete3DObjectArgsSchema,
  ERROR_CODES,
  GEN3D_PROCESS_QUEUE,
  Generate3DModelArgsSchema,
  NovaError,
  RENDER3D_PROCESS_QUEUE,
  Render3DVideoToolArgsSchema,
  SCENE3D_SCHEMA_VERSION,
  Scene3DEnvironmentSchema,
  Scene3DNodeSchema,
  SetMaterialPbrArgsSchema,
  UpdateEnvironmentArgsSchema,
  compileScene3DToBlenderPy,
  renderCanvasNodesToSvg,
  type AiToolName,
  type Bridge2DFramesResponse,
  type BridgeSnapshotTo2DDto,
  type BridgeSnapshotTo2DResponse,
  type CanvasNode,
  type CreateGen3DJobDto,
  type CreateRender3DJobDto,
  type ExecuteAiToolResult,
  type Gen3DJobResponse,
  type Gen3DProcessJob,
  type Gen3DProvider,
  type Gen3DProvidersStatus,
  type Render3DJobResponse,
  type Render3DProcessJob,
  type Scene3DEnvironment,
  type Scene3DNode,
} from '@nova/shared';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import sharp from 'sharp';
import * as Y from 'yjs';
import { getApiEnv } from '../common/env';
import { PermissionService } from '../permissions/permission.service';
import { PrismaService } from '../prisma/prisma.service';
import { assertSafeAiBaseUrl } from './ssrf-guard';

const RESTORE_CHANNEL_PREFIX = 'nova:restore:';
const GEN3D_PROGRESS_PREFIX = 'nova:gen3d:progress:';

interface StoredJobMeta {
  jobId: string;
  projectId: string;
  kind: 'GEN3D' | 'RENDER3D';
  mode: string;
  status: 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED';
  outputKey?: string;
  scriptKey?: string;
  assetId?: string;
  nodeId?: string;
  error?: string;
}

export function buildMinimalProceduralGlb(colorHex = '#7C5CFF'): Buffer {
  const jsonObj = {
    asset: { version: '2.0', generator: 'NOVA STUDIO Procedural Gen3D' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: 'NovaGeneratedMesh' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
    materials: [
      {
        name: 'NovaPbrMat',
        pbrMetallicRoughness: {
          baseColorFactor: colorHex === '#22D3EE' ? [0.13, 0.83, 0.93, 1] : [0.49, 0.36, 1, 1],
          metallicFactor: 0.25,
          roughnessFactor: 0.45,
        },
      },
    ],
    buffers: [{ byteLength: 36 }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36, target: 34962 }],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: 'VEC3',
        min: [-0.5, 0, 0],
        max: [0.5, 1, 0],
      },
    ],
  };

  const jsonRaw = Buffer.from(JSON.stringify(jsonObj), 'utf8');
  const jsonPad = (4 - (jsonRaw.byteLength % 4)) % 4;
  const jsonChunk = Buffer.concat([jsonRaw, Buffer.alloc(jsonPad, 0x20)]);

  const binChunk = Buffer.alloc(36);
  const floats = [-0.5, 0, 0, 0.5, 0, 0, 0, 1, 0];
  floats.forEach((v, idx) => binChunk.writeFloatLE(v, idx * 4));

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

@Injectable()
export class Studio3DToolsService implements OnModuleDestroy {
  private readonly env = getApiEnv();
  private readonly redis: Redis;
  private readonly s3Internal: S3Client;
  private readonly s3Public: S3Client;
  private gen3dQueue: Queue<Gen3DProcessJob> | null = null;
  private render3dQueue: Queue<Render3DProcessJob> | null = null;
  private readonly jobStore = new Map<string, StoredJobMeta>();

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PermissionService) private readonly permissions: PermissionService,
  ) {
    this.redis = new Redis(this.env.redisUrl, {
      maxRetriesPerRequest: null,
      lazyConnect: true,
      enableOfflineQueue: false,
      connectTimeout: 500,
      retryStrategy: (times) => (process.env.VITEST ? null : Math.min(times * 200, 3000)),
    });
    this.redis.on('error', () => {});
    const credentials = {
      accessKeyId: this.env.s3AccessKey,
      secretAccessKey: this.env.s3SecretKey,
    };
    this.s3Internal = new S3Client({
      endpoint: this.env.s3Endpoint,
      region: this.env.s3Region,
      forcePathStyle: this.env.s3ForcePathStyle,
      credentials,
    });
    this.s3Public = new S3Client({
      endpoint: this.env.s3PublicEndpoint,
      region: this.env.s3Region,
      forcePathStyle: this.env.s3ForcePathStyle,
      credentials,
    });
  }

  private getGen3dQueue(): Queue<Gen3DProcessJob> {
    if (!this.gen3dQueue) {
      this.gen3dQueue = new Queue<Gen3DProcessJob>(GEN3D_PROCESS_QUEUE, {
        connection: this.redis,
      });
    }
    return this.gen3dQueue;
  }

  private getRender3dQueue(): Queue<Render3DProcessJob> {
    if (!this.render3dQueue) {
      this.render3dQueue = new Queue<Render3DProcessJob>(RENDER3D_PROCESS_QUEUE, {
        connection: this.redis,
      });
    }
    return this.render3dQueue;
  }

  async onModuleDestroy(): Promise<void> {
    if (this.gen3dQueue) await this.gen3dQueue.close().catch(() => {});
    if (this.render3dQueue) await this.render3dQueue.close().catch(() => {});
    if (this.redis.status === 'ready' || this.redis.status === 'connect') {
      await this.redis.quit().catch(() => {});
    } else {
      this.redis.disconnect();
    }
  }

  private async loadYDoc(projectId: string): Promise<Y.Doc> {
    const row = await this.prisma.projectDocument.findUnique({
      where: { projectId },
      select: { state: true },
    });
    const doc = new Y.Doc();
    if (row?.state) {
      Y.applyUpdate(doc, Uint8Array.from(row.state));
    }
    return doc;
  }

  private readScene(doc: Y.Doc): { nodes: Scene3DNode[]; environment: Scene3DEnvironment } {
    const nodesMap = doc.getMap<Y.Map<unknown>>('scene3dNodes');
    const envMap = doc.getMap<unknown>('scene3dEnv');

    const nodes: Scene3DNode[] = [];
    nodesMap.forEach((m) => {
      const raw: Record<string, unknown> = {};
      m.forEach((v, k) => {
        raw[k] = v;
      });
      if (raw.id !== undefined && raw.updatedAt === undefined) raw.updatedAt = 0;
      const parsed = Scene3DNodeSchema.safeParse(raw);
      if (parsed.success) nodes.push(parsed.data);
    });
    nodes.sort((a, b) => a.id.localeCompare(b.id));

    const rawEnv: Record<string, unknown> = {};
    envMap.forEach((v, k) => {
      rawEnv[k] = v;
    });
    const parsedEnv = Scene3DEnvironmentSchema.safeParse(rawEnv);
    return {
      nodes,
      environment: parsedEnv.success ? parsedEnv.data : { ...DEFAULT_SCENE3D_ENV },
    };
  }

  private async persistAndBroadcastDoc(projectId: string, doc: Y.Doc): Promise<void> {
    const bytes = Uint8Array.from(Y.encodeStateAsUpdate(doc));
    await this.prisma.projectDocument.upsert({
      where: { projectId },
      create: { projectId, state: bytes, schemaVersion: 1 },
      update: { state: bytes },
    });

    if (!process.env.VITEST) {
      try {
        if (this.redis.status === 'wait') {
          await this.redis.connect();
        }
        await this.redis.publish(
          `${RESTORE_CHANNEL_PREFIX}${projectId}`,
          JSON.stringify({ stateBase64: Buffer.from(bytes).toString('base64') }),
        );
      } catch {
        // Best-effort live fanout
      }
    }
  }

  private async saveJobRecord(meta: StoredJobMeta): Promise<void> {
    this.jobStore.set(meta.jobId, meta);
    const repo = (this.prisma as unknown as {
      studio3DJob?: { create: (args: { data: Record<string, unknown> }) => Promise<unknown> };
    }).studio3DJob;
    if (repo) {
      await repo
        .create({
          data: {
            id: meta.jobId,
            projectId: meta.projectId,
            userId: 'system',
            kind: meta.kind,
            mode: meta.mode,
            status: meta.status,
            outputKey: meta.outputKey ?? null,
            scriptKey: meta.scriptKey ?? null,
            assetId: meta.assetId ?? null,
            nodeId: meta.nodeId ?? null,
          },
        })
        .catch(() => {});
    }
  }

  async executeTool(
    userId: string,
    projectId: string,
    name: AiToolName,
    rawArgs: Record<string, unknown>,
  ): Promise<ExecuteAiToolResult> {
    if (name === 'list_scene_objects') {
      await this.permissions.assertProject(userId, projectId, 'project.view');
      const doc = await this.loadYDoc(projectId);
      const scene = this.readScene(doc);
      doc.destroy();
      return {
        ok: true,
        name,
        summary: `Found ${scene.nodes.length} objects in 3D scene`,
        data: scene,
      };
    }

    if (name === 'render_3d_video') {
      const args = Render3DVideoToolArgsSchema.parse(rawArgs);
      const job = await this.createRenderJob(userId, projectId, {
        mode: args.mode,
        engine: args.mode === 'blender-cinema' ? 'CYCLES' : 'BLENDER_EEVEE_NEXT',
        width: args.width,
        height: args.height,
        fps: args.fps,
        samples: 32,
        frameFormat: 'png',
      });
      return {
        ok: true,
        name,
        summary: `Prepared ${args.mode} render job (${args.width}x${args.height} @ ${args.fps}fps)`,
        data: { jobId: job.jobId, status: job.status },
      };
    }

    await this.permissions.assertProject(userId, projectId, 'canvas.edit');
    const doc = await this.loadYDoc(projectId);

    try {
      const meta = doc.getMap('meta');
      const nodesMap = doc.getMap<Y.Map<unknown>>('scene3dNodes');
      const envMap = doc.getMap<unknown>('scene3dEnv');
      const now = Date.now();

      if (name === 'create_3d_primitive') {
        const args = Create3DPrimitiveArgsSchema.parse(rawArgs);
        const nodeId = `obj-${randomUUID().slice(0, 8)}`;
        const node = Scene3DNodeSchema.parse({
          id: nodeId,
          type: 'primitive',
          parentId: null,
          name: args.name,
          visible: true,
          locked: false,
          position: args.position,
          rotation: args.rotation,
          scale: args.scale,
          primitive: args.primitive,
          primitiveArgs: args.primitiveArgs,
          material: {
            color: '#7C5CFF',
            metalness: 0.15,
            roughness: 0.45,
            opacity: 1,
            transmission: 0,
            ior: 1.5,
            emissive: '#000000',
            emissiveIntensity: 0,
            ...args.material,
          },
          physics: args.physics
            ? {
                type: 'dynamic',
                mass: 1,
                restitution: 0.4,
                friction: 0.5,
                collider: args.primitive === 'sphere' ? 'sphere' : 'box',
                ...args.physics,
              }
            : undefined,
          createdBy: userId,
          updatedAt: now,
        });

        doc.transact(() => {
          meta.set('scene3dSchemaVersion', SCENE3D_SCHEMA_VERSION);
          const m = new Y.Map<unknown>();
          nodesMap.set(nodeId, m);
          for (const [k, v] of Object.entries(node)) {
            if (v !== undefined) m.set(k, v);
          }
        }, 'ai-tool');

        await this.persistAndBroadcastDoc(projectId, doc);
        return {
          ok: true,
          name,
          summary: `Created ${args.primitive} "${args.name}" (${nodeId})`,
          data: { node },
        };
      }

      if (name === 'create_3d_text') {
        const args = Create3DTextArgsSchema.parse(rawArgs);
        const nodeId = `txt-${randomUUID().slice(0, 8)}`;
        const node = Scene3DNodeSchema.parse({
          id: nodeId,
          type: 'text3d',
          parentId: null,
          name: args.name || args.text,
          visible: true,
          locked: false,
          position: args.position,
          rotation: args.rotation,
          scale: args.scale,
          text3d: {
            text: args.text,
            fontSize: 1,
            depth: 0.28,
            bevelEnabled: true,
            bevelSize: 0.04,
            ...args.text3d,
          },
          material: {
            color: '#22D3EE',
            metalness: 0.35,
            roughness: 0.25,
            opacity: 1,
            transmission: 0,
            ior: 1.5,
            emissive: '#000000',
            emissiveIntensity: 0,
            ...args.material,
          },
          physics: args.physics
            ? {
                type: 'dynamic',
                mass: 1,
                restitution: 0.35,
                friction: 0.5,
                collider: 'box',
                ...args.physics,
              }
            : undefined,
          createdBy: userId,
          updatedAt: now,
        });

        doc.transact(() => {
          meta.set('scene3dSchemaVersion', SCENE3D_SCHEMA_VERSION);
          const m = new Y.Map<unknown>();
          nodesMap.set(nodeId, m);
          for (const [k, v] of Object.entries(node)) {
            if (v !== undefined) m.set(k, v);
          }
        }, 'ai-tool');

        await this.persistAndBroadcastDoc(projectId, doc);
        return {
          ok: true,
          name,
          summary: `Created 3D text "${args.text}" (${nodeId})`,
          data: { node },
        };
      }

      if (name === 'set_material_pbr') {
        const args = SetMaterialPbrArgsSchema.parse(rawArgs);
        const nodeMap = nodesMap.get(args.nodeId);
        if (!nodeMap) {
          throw new NovaError(ERROR_CODES.NOT_FOUND, `3D object ${args.nodeId} not found`);
        }
        const prevMat = (nodeMap.get('material') as Record<string, unknown> | undefined) ?? {};
        const nextMat = {
          color: '#7C5CFF',
          metalness: 0.15,
          roughness: 0.45,
          opacity: 1,
          transmission: 0,
          ior: 1.5,
          emissive: '#000000',
          emissiveIntensity: 0,
          ...prevMat,
          ...args.material,
        };
        doc.transact(() => {
          nodeMap.set('material', nextMat);
          nodeMap.set('updatedAt', now);
        }, 'ai-tool');
        await this.persistAndBroadcastDoc(projectId, doc);
        return { ok: true, name, summary: `Updated PBR material on ${args.nodeId}`, data: nextMat };
      }

      if (name === 'configure_physics') {
        const args = ConfigurePhysicsArgsSchema.parse(rawArgs);
        const nodeMap = nodesMap.get(args.nodeId);
        if (!nodeMap) {
          throw new NovaError(ERROR_CODES.NOT_FOUND, `3D object ${args.nodeId} not found`);
        }
        const prevPhys = (nodeMap.get('physics') as Record<string, unknown> | undefined) ?? {};
        const nextPhys = {
          type: 'dynamic',
          mass: 1,
          restitution: 0.4,
          friction: 0.5,
          collider: 'box',
          ...prevPhys,
          ...args.physics,
        };
        doc.transact(() => {
          nodeMap.set('physics', nextPhys);
          nodeMap.set('updatedAt', now);
        }, 'ai-tool');
        await this.persistAndBroadcastDoc(projectId, doc);
        return { ok: true, name, summary: `Configured physics on ${args.nodeId}`, data: nextPhys };
      }

      if (name === 'add_physics_joint') {
        const args = AddPhysicsJointArgsSchema.parse(rawArgs);
        const jointId = `joint-${randomUUID().slice(0, 8)}`;
        const prevJoints = Array.isArray(envMap.get('joints'))
          ? [...(envMap.get('joints') as unknown[])]
          : [];
        const joint = { id: jointId, ...args };
        prevJoints.push(joint);
        doc.transact(() => {
          envMap.set('joints', prevJoints);
        }, 'ai-tool');
        await this.persistAndBroadcastDoc(projectId, doc);
        return {
          ok: true,
          name,
          summary: `Added ${args.kind} joint between ${args.bodyA} and ${args.bodyB}`,
          data: joint,
        };
      }

      if (name === 'add_camera_cut') {
        const args = AddCameraCutArgsSchema.parse(rawArgs);
        const cutId = `cut-${randomUUID().slice(0, 8)}`;
        const prevCuts = Array.isArray(envMap.get('cameraCuts'))
          ? [...(envMap.get('cameraCuts') as unknown[])]
          : [];
        const cut = { id: cutId, ...args };
        prevCuts.push(cut);
        doc.transact(() => {
          envMap.set('cameraCuts', prevCuts);
        }, 'ai-tool');
        await this.persistAndBroadcastDoc(projectId, doc);
        return {
          ok: true,
          name,
          summary: `Added camera cut ${args.cameraNodeId} (${args.startFrame}–${args.endFrame})`,
          data: cut,
        };
      }

      if (name === 'add_keyframe') {
        const args = AddKeyframeArgsSchema.parse(rawArgs);
        const nodeMap = nodesMap.get(args.nodeId);
        if (!nodeMap) {
          throw new NovaError(ERROR_CODES.NOT_FOUND, `3D object ${args.nodeId} not found`);
        }
        const existing = (nodeMap.get('keyframes') as Array<{ frame: number }> | undefined) ?? [];
        const next = existing.filter((k) => k.frame !== args.keyframe.frame);
        next.push(args.keyframe);
        next.sort((a, b) => a.frame - b.frame);
        doc.transact(() => {
          nodeMap.set('keyframes', next);
          nodeMap.set('updatedAt', now);
        }, 'ai-tool');
        await this.persistAndBroadcastDoc(projectId, doc);
        return {
          ok: true,
          name,
          summary: `Added keyframe @${args.keyframe.frame} on ${args.nodeId}`,
          data: args.keyframe,
        };
      }

      if (name === 'update_environment') {
        const args = UpdateEnvironmentArgsSchema.parse(rawArgs);
        doc.transact(() => {
          for (const [k, v] of Object.entries(args)) {
            if (v !== undefined) envMap.set(k, v);
          }
        }, 'ai-tool');
        await this.persistAndBroadcastDoc(projectId, doc);
        return { ok: true, name, summary: 'Updated 3D environment settings', data: args };
      }

      if (name === 'delete_3d_object') {
        const args = Delete3DObjectArgsSchema.parse(rawArgs);
        if (!nodesMap.has(args.nodeId)) {
          throw new NovaError(ERROR_CODES.NOT_FOUND, `3D object ${args.nodeId} not found`);
        }
        doc.transact(() => {
          nodesMap.delete(args.nodeId);
        }, 'ai-tool');
        await this.persistAndBroadcastDoc(projectId, doc);
        return { ok: true, name, summary: `Deleted ${args.nodeId}` };
      }

      if (name === 'generate_3d_model') {
        const args = Generate3DModelArgsSchema.parse(rawArgs);
        const generated = await this.generate3DModel(userId, projectId, {
          prompt: args.prompt,
          mode: args.mode,
          style: args.style,
          quality: args.quality,
          pbr: args.pbr,
          name: args.name,
          position: args.position,
          scale: args.scale,
          provider: args.provider,
        });
        return {
          ok: true,
          name,
          summary: `Generated 3D model for "${args.prompt}" (asset ${generated.assetId})`,
          data: generated,
        };
      }

      throw new NovaError(ERROR_CODES.VALIDATION_FAILED, `Unknown AI tool: ${String(name)}`);
    } finally {
      doc.destroy();
    }
  }

  async createRenderJob(
    userId: string,
    projectId: string,
    dto: CreateRender3DJobDto,
  ): Promise<Render3DJobResponse> {
    await this.permissions.assertProject(userId, projectId, 'project.export');
    const doc = await this.loadYDoc(projectId);
    const scene = this.readScene(doc);
    doc.destroy();

    const jobId = randomUUID();
    const assetIds = scene.nodes
      .map((n) => n.assetId)
      .filter((id): id is string => Boolean(id));
    const audioAssetIds = (dto.audioTracks ?? [])
      .map((t) => t.assetId)
      .filter((id): id is string => Boolean(id));
    const lookupIds = Array.from(new Set([...assetIds, ...audioAssetIds]));

    const assetKeys: Record<string, string> = {};
    if (lookupIds.length > 0 && this.prisma.asset?.findMany) {
      const foundAssets = await this.prisma.asset
        .findMany({
          where: { id: { in: lookupIds }, projectId },
          select: { id: true, key: true },
        })
        .catch(() => []);
      for (const a of foundAssets) {
        assetKeys[a.id] = a.key;
      }
    }

    const script = compileScene3DToBlenderPy(scene.nodes, scene.environment, {
      engine: dto.engine ?? (dto.mode === 'blender-cinema' ? 'CYCLES' : 'BLENDER_EEVEE_NEXT'),
      width: dto.width,
      height: dto.height,
      samples: dto.samples ?? 32,
      outputPath: `/tmp/${jobId}.mp4`,
    });
    const scriptKey = `projects/${projectId}/renders/${jobId}.py`;
    const outputKey = `projects/${projectId}/renders/${jobId}.mp4`;

    await this.s3Internal
      .send(
        new PutObjectCommand({
          Bucket: this.env.s3Bucket,
          Key: scriptKey,
          Body: Buffer.from(script, 'utf8'),
          ContentType: 'text/x-python',
        }),
      )
      .catch(() => {});

    const resolvedAudio = (dto.audioTracks ?? []).map((track) => ({
      ...track,
      assetKey: track.assetId ? assetKeys[track.assetId] ?? track.assetKey : track.assetKey,
    }));

    const hasFrames = Boolean(dto.framesBase64 && dto.framesBase64.length > 0);
    const meta: StoredJobMeta = {
      jobId,
      projectId,
      kind: 'RENDER3D',
      mode: dto.mode,
      status: hasFrames || dto.mode === 'blender-cinema' ? 'PENDING' : 'READY',
      outputKey,
      scriptKey,
    };
    await this.saveJobRecord(meta);

    await this.getRender3dQueue()
      .add('render3d', {
        jobId,
        projectId,
        mode: dto.mode,
        engine: dto.engine ?? 'CYCLES',
        width: dto.width,
        height: dto.height,
        fps: dto.fps,
        samples: dto.samples ?? 32,
        outputKey,
        scriptKey,
        blenderScript: script,
        framesBase64: dto.framesBase64,
        frameFormat: dto.frameFormat,
        audioTracks: resolvedAudio,
        assetKeys,
      })
      .catch(() => {});

    const scriptUrl = await getSignedUrl(
      this.s3Public,
      new GetObjectCommand({ Bucket: this.env.s3Bucket, Key: scriptKey }),
      { expiresIn: 900 },
    ).catch(() => undefined);

    return {
      jobId,
      mode: dto.mode,
      status: meta.status,
      scriptUrl,
    };
  }

  async generate3DModel(
    userId: string,
    projectId: string,
    dto: CreateGen3DJobDto,
  ): Promise<Gen3DJobResponse> {
    await this.permissions.assertProject(userId, projectId, 'canvas.edit');

    const safeBaseUrl = dto.baseUrl ? assertSafeAiBaseUrl(dto.baseUrl, 'ollama') : undefined;

    if (dto.imageBase64) {
      const clean = dto.imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
      const imgBuf = Buffer.from(clean, 'base64');
      const imgMeta = await sharp(imgBuf).metadata().catch(() => null);
      if (!imgMeta || !imgMeta.format || !['png', 'jpeg', 'webp'].includes(imgMeta.format)) {
        throw new NovaError(
          ERROR_CODES.VALIDATION_FAILED,
          'Reference image must be a valid PNG, JPEG, or WebP image',
        );
      }
    }

    if (dto.provider === 'tripo3d' && !dto.apiKey?.trim() && !process.env.TRIPO3D_API_KEY?.trim()) {
      throw new NovaError(
        ERROR_CODES.VALIDATION_FAILED,
        'Tripo3D API key required (enter in AI 3D panel or set TRIPO3D_API_KEY in .env)',
      );
    }
    if (dto.provider === 'fal-hunyuan' && !dto.apiKey?.trim() && !process.env.FAL_API_KEY?.trim()) {
      throw new NovaError(
        ERROR_CODES.VALIDATION_FAILED,
        'Fal.ai API key required (enter in AI 3D panel or set FAL_API_KEY in .env)',
      );
    }
    if (dto.provider === 'meshy' && !dto.apiKey?.trim() && !process.env.MESHY_API_KEY?.trim()) {
      throw new NovaError(
        ERROR_CODES.VALIDATION_FAILED,
        'Meshy API key required (enter in AI 3D panel or set MESHY_API_KEY in .env)',
      );
    }

    const jobId = randomUUID();
    const assetId = randomUUID();
    const key = `projects/${projectId}/assets/${assetId}.glb`;
    const initialBuffer = buildMinimalProceduralGlb('#22D3EE');

    await this.s3Internal
      .send(
        new PutObjectCommand({
          Bucket: this.env.s3Bucket,
          Key: key,
          Body: initialBuffer,
          ContentType: 'model/gltf-binary',
        }),
      )
      .catch(() => {});

    await this.prisma.asset.create({
      data: {
        id: assetId,
        projectId,
        key,
        mimeType: 'model/gltf-binary',
        sizeBytes: initialBuffer.byteLength,
        status: 'READY',
        uploadedById: userId,
      },
    });

    const nodeId = `gen3d-${createHash('sha1').update(jobId).digest('hex').slice(0, 8)}`;
    const nodeName = (dto.name ?? (dto.prompt || 'AI 3D Model')).slice(0, 48);
    const doc = await this.loadYDoc(projectId);
    try {
      const nodesMap = doc.getMap<Y.Map<unknown>>('scene3dNodes');
      const node = Scene3DNodeSchema.parse({
        id: nodeId,
        type: 'glb_asset',
        parentId: null,
        name: nodeName,
        visible: true,
        locked: false,
        position: dto.position ?? [0, 0, 0],
        rotation: [0, 0, 0],
        scale: dto.scale ?? [1, 1, 1],
        assetId,
        assetVersion: 0,
        physics: { type: 'dynamic', mass: 1, restitution: 0.35, friction: 0.5, collider: 'box' },
        createdBy: userId,
        updatedAt: Date.now(),
      });
      doc.transact(() => {
        const m = new Y.Map<unknown>();
        nodesMap.set(nodeId, m);
        for (const [k, v] of Object.entries(node)) {
          if (v !== undefined) m.set(k, v);
        }
      }, 'gen3d');
      await this.persistAndBroadcastDoc(projectId, doc);
    } finally {
      doc.destroy();
    }

    await this.saveJobRecord({
      jobId,
      projectId,
      kind: 'GEN3D',
      mode: dto.provider,
      status: 'PENDING',
      outputKey: key,
      assetId,
      nodeId,
    });

    await this.getGen3dQueue()
      .add('gen3d', {
        jobId,
        projectId,
        userId,
        assetId,
        assetKey: key,
        nodeId,
        mode: dto.mode ?? (dto.imageBase64 || dto.imageAssetId ? 'image-to-3d' : 'text-to-3d'),
        prompt: dto.prompt,
        imageAssetId: dto.imageAssetId,
        imageBase64: dto.imageBase64,
        provider: dto.provider,
        style: dto.style ?? 'realistic',
        quality: dto.quality ?? 'standard',
        pbr: dto.pbr ?? true,
        apiKey: dto.apiKey?.trim() || undefined,
        baseUrl: safeBaseUrl,
        nodeName,
        position: dto.position ?? [0, 0, 0],
        scale: dto.scale ?? [1, 1, 1],
      })
      .catch(() => {});

    return {
      jobId,
      status: 'PENDING',
      progress: 5,
      stage: 'queued',
      provider: dto.provider,
      assetId,
      nodeId,
      assetVersion: 0,
    };
  }

  async getGen3DProvidersStatus(): Promise<Gen3DProvidersStatus> {
    const localUrl = process.env.LOCAL_GEN3D_URL?.trim() || 'http://127.0.0.1:8090';
    let localOnline = false;
    let localGpu: string | null = null;
    let localEngine: string | null = null;

    if (!process.env.VITEST) {
      try {
        const res = await fetch(`${localUrl.replace(/\/+$/, '')}/health`, {
          signal: AbortSignal.timeout(1200),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            ok?: boolean;
            gpu?: string;
            engine?: string;
          };
          localOnline = Boolean(data.ok ?? true);
          localGpu = data.gpu ?? null;
          localEngine = data.engine ?? null;
        }
      } catch {
        localOnline = false;
      }
    }

    return {
      tripo3dConfigured: Boolean(process.env.TRIPO3D_API_KEY?.trim()),
      falConfigured: Boolean(process.env.FAL_API_KEY?.trim()),
      meshyConfigured: Boolean(process.env.MESHY_API_KEY?.trim()),
      localGen3dUrl: localUrl,
      localGen3dOnline: localOnline,
      localGen3dGpu: localGpu,
      localGen3dEngine: localEngine,
    };
  }

  async getJobStatus(
    userId: string,
    jobId: string,
  ): Promise<Gen3DJobResponse | Render3DJobResponse> {
    let record: StoredJobMeta | undefined = this.jobStore.get(jobId);

    const repo = (this.prisma as unknown as {
      studio3DJob?: {
        findUnique: (args: { where: { id: string } }) => Promise<{
          id: string;
          projectId: string;
          kind: 'GEN3D' | 'RENDER3D';
          mode: string | null;
          status: 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED';
          outputKey: string | null;
          scriptKey: string | null;
          assetId: string | null;
          nodeId: string | null;
          error: string | null;
        } | null>;
      };
    }).studio3DJob;

    if (repo) {
      const dbRow = await repo.findUnique({ where: { id: jobId } }).catch(() => null);
      if (dbRow) {
        record = {
          jobId: dbRow.id,
          projectId: dbRow.projectId,
          kind: dbRow.kind,
          mode: dbRow.mode ?? (dbRow.kind === 'RENDER3D' ? 'fast-mp4' : 'procedural'),
          status: dbRow.status,
          outputKey: dbRow.outputKey ?? undefined,
          scriptKey: dbRow.scriptKey ?? undefined,
          assetId: dbRow.assetId ?? undefined,
          nodeId: dbRow.nodeId ?? undefined,
          error: dbRow.error ?? undefined,
        };
      }
    }

    if (!record) {
      throw new NovaError(ERROR_CODES.NOT_FOUND, '3D job not found');
    }

    await this.permissions.assertProject(userId, record.projectId, 'project.view');

    if (record.kind === 'GEN3D') {
      let progress = record.status === 'READY' ? 100 : 10;
      let stage = record.status === 'READY' ? 'ready' : record.status === 'FAILED' ? 'failed' : 'queued';
      let effectiveStatus = record.status;
      let provider = (['tripo3d', 'fal-hunyuan', 'meshy', 'local-http', 'procedural'].includes(
        record.mode,
      )
        ? record.mode
        : undefined) as Gen3DProvider | undefined;
      let synced = false;

      if (!process.env.VITEST) {
        try {
          if (this.redis.status === 'wait') await this.redis.connect();
          const rawProg = await this.redis.get(`${GEN3D_PROGRESS_PREFIX}${jobId}`);
          if (rawProg) {
            const parsedProg = JSON.parse(rawProg) as {
              progress?: number;
              stage?: string;
              provider?: Gen3DProvider;
              synced?: boolean;
            };
            if (typeof parsedProg.progress === 'number') progress = parsedProg.progress;
            if (parsedProg.stage) stage = parsedProg.stage;
            if (parsedProg.provider) provider = parsedProg.provider;
            synced = Boolean(parsedProg.synced);
            if (effectiveStatus === 'PENDING' && progress > 5 && progress < 100) {
              effectiveStatus = 'PROCESSING';
            }
          }
        } catch {
          // Non-fatal
        }
      }

      let assetVersion: number | undefined;
      if (effectiveStatus === 'READY' && record.nodeId && !synced && !process.env.VITEST) {
        try {
          const doc = await this.loadYDoc(record.projectId);
          try {
            const nodeMap = doc.getMap<Y.Map<unknown>>('scene3dNodes').get(record.nodeId);
            if (nodeMap) {
              const nextVer = Number(nodeMap.get('assetVersion') ?? 0) + 1;
              assetVersion = nextVer;
              doc.transact(() => {
                nodeMap.set('assetVersion', nextVer);
                nodeMap.set('updatedAt', Date.now());
              }, 'gen3d-sync');
              await this.persistAndBroadcastDoc(record.projectId, doc);
              await this.redis
                .set(
                  `${GEN3D_PROGRESS_PREFIX}${jobId}`,
                  JSON.stringify({ progress: 100, stage: 'ready', provider, synced: true }),
                  'EX',
                  3600,
                )
                .catch(() => {});
            }
          } finally {
            doc.destroy();
          }
        } catch {
          // Best-effort live reload trigger
        }
      }

      const glbKey =
        record.outputKey ??
        (record.assetId ? `projects/${record.projectId}/assets/${record.assetId}.glb` : undefined);
      const glbUrl =
        effectiveStatus === 'READY' && glbKey
          ? await getSignedUrl(
              this.s3Public,
              new GetObjectCommand({ Bucket: this.env.s3Bucket, Key: glbKey }),
              { expiresIn: 900 },
            ).catch(() => undefined)
          : undefined;

      return {
        jobId: record.jobId,
        status: effectiveStatus,
        progress,
        stage,
        provider,
        assetId: record.assetId,
        nodeId: record.nodeId,
        glbUrl,
        assetVersion,
        error: record.error,
      };
    }

    const renderMode = record.mode === 'blender-cinema' ? 'blender-cinema' : 'fast-mp4';
    let videoUrl: string | undefined;
    let effectiveStatus = record.status;
    if (record.outputKey) {
      const exists = await this.s3Internal
        .send(new HeadObjectCommand({ Bucket: this.env.s3Bucket, Key: record.outputKey }))
        .then(() => true)
        .catch(() => false);
      if (exists) {
        effectiveStatus = 'READY';
        videoUrl = await getSignedUrl(
          this.s3Public,
          new GetObjectCommand({ Bucket: this.env.s3Bucket, Key: record.outputKey }),
          { expiresIn: 900 },
        ).catch(() => undefined);
      }
    }

    const scriptUrl = record.scriptKey
      ? await getSignedUrl(
          this.s3Public,
          new GetObjectCommand({ Bucket: this.env.s3Bucket, Key: record.scriptKey }),
          { expiresIn: 900 },
        ).catch(() => undefined)
      : undefined;

    return {
      jobId: record.jobId,
      mode: renderMode,
      status: effectiveStatus,
      url: videoUrl,
      scriptUrl,
      error: record.error,
    };
  }

  async compileBlenderScript(userId: string, projectId: string): Promise<{ script: string }> {
    await this.permissions.assertProject(userId, projectId, 'project.export');
    const doc = await this.loadYDoc(projectId);
    const scene = this.readScene(doc);
    doc.destroy();
    const script = compileScene3DToBlenderPy(scene.nodes, scene.environment, {
      engine: 'CYCLES',
      width: 1280,
      height: 720,
      samples: 64,
      outputPath: '//nova_cinema_render.mp4',
    });
    return { script };
  }

  /** Lists all accessible 2D projects and their Frame nodes in the workspace for 2D->3D texturing. */
  async listWorkspace2DFrames(
    userId: string,
    projectId: string,
  ): Promise<Bridge2DFramesResponse> {
    const { project } = await this.permissions.assertProject(userId, projectId, 'project.view');
    const rows = await this.prisma.project.findMany({
      where: { workspaceId: project.workspaceId, kind: 'CANVAS_2D', deletedAt: null },
      select: {
        id: true,
        name: true,
        document: { select: { state: true } },
      },
      orderBy: { updatedAt: 'desc' },
      take: 20,
    });

    const projects: Bridge2DFramesResponse['projects'] = [];
    for (const row of rows) {
      const frames: Array<{ id: string; name: string; width: number; height: number }> = [];
      if (row.document?.state) {
        const doc = new Y.Doc();
        Y.applyUpdate(doc, Uint8Array.from(row.document.state));
        const nodesMap = doc.getMap<Y.Map<unknown>>('nodes');
        nodesMap.forEach((m) => {
          const type = m.get('type');
          if (type === 'frame') {
            frames.push({
              id: String(m.get('id') ?? ''),
              name: String(m.get('name') ?? 'Frame'),
              width: Number(m.get('width') ?? 1080),
              height: Number(m.get('height') ?? 1080),
            });
          }
        });
        doc.destroy();
      }
      projects.push({
        projectId: row.id,
        projectName: row.name,
        frames: frames.filter((f) => f.id.length > 0),
      });
    }

    return { projects };
  }

  /** Renders a specific 2D Frame from a 2D project into a PNG texture buffer after checking RBAC. */
  async render2DFrameTexturePng(
    userId: string,
    sourceProjectId: string,
    frameId: string,
  ): Promise<Buffer> {
    await this.permissions.assertProject(userId, sourceProjectId, 'project.view');
    const doc = await this.loadYDoc(sourceProjectId);
    try {
      const nodesMap = doc.getMap<Y.Map<unknown>>('nodes');
      const nodes: CanvasNode[] = [];
      nodesMap.forEach((m) => {
        const raw: Record<string, unknown> = {};
        m.forEach((v, k) => {
          raw[k] = v instanceof Y.Text ? v.toString() : v;
        });
        const parsed = CanvasNodeSchema.safeParse(raw);
        if (parsed.success) nodes.push(parsed.data);
      });

      const rendered = renderCanvasNodesToSvg(nodes, {
        nodeIds: [frameId],
        scale: 1,
      });
      return await sharp(Buffer.from(rendered.svg, 'utf8'))
        .resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true })
        .png()
        .toBuffer();
    } finally {
      doc.destroy();
    }
  }

  /** Saves a transparent 3D viewport PNG snapshot directly as a layer into a target 2D Canvas project. */
  async saveSnapshotTo2DProject(
    userId: string,
    source3DProjectId: string,
    dto: BridgeSnapshotTo2DDto,
  ): Promise<BridgeSnapshotTo2DResponse> {
    await this.permissions.assertProject(userId, source3DProjectId, 'project.view');
    await this.permissions.assertProject(userId, dto.targetProjectId, 'canvas.edit');

    const cleanB64 = dto.imageBase64.replace(/^data:image\/[a-z+]+;base64,/i, '');
    const pngBuffer = Buffer.from(cleanB64, 'base64');
    const meta = await sharp(pngBuffer).metadata().catch(() => null);
    if (!meta || meta.format !== 'png' || !meta.width || !meta.height) {
      throw new NovaError(ERROR_CODES.VALIDATION_FAILED, 'Snapshot must be a valid PNG image');
    }

    const assetId = randomUUID();
    const key = `projects/${dto.targetProjectId}/assets/${assetId}`;
    await this.s3Internal
      .send(
        new PutObjectCommand({
          Bucket: this.env.s3Bucket,
          Key: key,
          Body: pngBuffer,
          ContentType: 'image/png',
        }),
      )
      .catch(() => {});

    await this.prisma.asset.create({
      data: {
        id: assetId,
        projectId: dto.targetProjectId,
        key,
        mimeType: 'image/png',
        sizeBytes: pngBuffer.byteLength,
        width: meta.width,
        height: meta.height,
        status: 'READY',
        uploadedById: userId,
      },
    });

    const nodeId = `snap3d-${randomUUID().slice(0, 8)}`;
    const maxDim = Math.max(meta.width, meta.height);
    const scaleFactor = maxDim > 640 ? 640 / maxDim : 1;
    const node = CanvasNodeSchema.parse({
      id: nodeId,
      type: 'image',
      pageId: DEFAULT_PAGE_ID,
      parentId: null,
      index: `z${Date.now().toString(36)}`,
      name: dto.name,
      x: 120,
      y: 120,
      width: Math.max(40, Math.round(meta.width * scaleFactor)),
      height: Math.max(40, Math.round(meta.height * scaleFactor)),
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
      fill: null,
      stroke: null,
      strokeWidth: 0,
      assetId,
      createdBy: userId,
      updatedAt: Date.now(),
    });

    const targetDoc = await this.loadYDoc(dto.targetProjectId);
    try {
      const nodesMap = targetDoc.getMap<Y.Map<unknown>>('nodes');
      targetDoc.transact(() => {
        const m = new Y.Map<unknown>();
        nodesMap.set(nodeId, m);
        for (const [k, v] of Object.entries(node)) {
          if (v !== undefined) m.set(k, v);
        }
      }, 'bridge-3d');
      await this.persistAndBroadcastDoc(dto.targetProjectId, targetDoc);
    } finally {
      targetDoc.destroy();
    }

    return {
      assetId,
      nodeId,
      targetProjectId: dto.targetProjectId,
    };
  }
}
