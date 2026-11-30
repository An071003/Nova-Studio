import { ERROR_CODES } from '@nova/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import type { PermissionService } from '../permissions/permission.service';
import type { PrismaService } from '../prisma/prisma.service';
import { assertSafeAiBaseUrl } from './ssrf-guard';
import { Studio3DAiChatService } from './studio3d-ai-chat.service';
import { buildMinimalProceduralGlb, Studio3DToolsService } from './studio3d-tools.service';

describe('Studio3DToolsService, AI Director & 2D-3D Bridge (unit)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function makeService(role: 'OWNER' | 'EDITOR' | 'VIEWER') {
    const docs = new Map<string, Uint8Array<ArrayBuffer>>();
    const emptyDoc = new Y.Doc();
    docs.set('p1', new Uint8Array(Y.encodeStateAsUpdate(emptyDoc)));
    emptyDoc.destroy();

    const doc2D = new Y.Doc();
    const nodes2D = doc2D.getMap<Y.Map<unknown>>('nodes');
    const frameMap = new Y.Map<unknown>();
    frameMap.set('id', 'frame-hero');
    frameMap.set('type', 'frame');
    frameMap.set('pageId', 'page:main');
    frameMap.set('parentId', null);
    frameMap.set('index', 'a0');
    frameMap.set('name', 'Product Label');
    frameMap.set('x', 0);
    frameMap.set('y', 0);
    frameMap.set('width', 400);
    frameMap.set('height', 400);
    frameMap.set('rotation', 0);
    frameMap.set('opacity', 1);
    frameMap.set('visible', true);
    frameMap.set('locked', false);
    frameMap.set('fill', '#7C5CFF');
    frameMap.set('stroke', null);
    frameMap.set('strokeWidth', 0);
    frameMap.set('createdBy', 'u-e');
    frameMap.set('updatedAt', 1);
    nodes2D.set('frame-hero', frameMap);
    docs.set('p2d', new Uint8Array(Y.encodeStateAsUpdate(doc2D)));
    doc2D.destroy();

    const prisma = {
      projectDocument: {
        findUnique: vi.fn(async (args: { where: { projectId: string } }) => ({
          state: docs.get(args.where.projectId) ?? docs.get('p1')!,
        })),
        upsert: vi.fn(
          async (args: { where: { projectId: string }; update: { state: Uint8Array } }) => {
            docs.set(args.where.projectId, new Uint8Array(args.update.state));
            return {};
          },
        ),
      },
      project: {
        findMany: vi.fn(async () => [
          { id: 'p2d', name: 'Poster 2D', document: { state: docs.get('p2d')! } },
        ]),
      },
      asset: {
        create: vi.fn(async () => ({})),
        findMany: vi.fn(async () => []),
      },
    } as unknown as PrismaService;

    const permissions = {
      assertProject: vi.fn(async (_u: string, _p: string, action: string) => {
        if (role === 'VIEWER' && action !== 'project.view' && action !== 'project.export') {
          const { NovaError } = await import('@nova/shared');
          throw new NovaError(ERROR_CODES.FORBIDDEN, 'Forbidden');
        }
        return { role, project: { workspaceId: 'ws1' } };
      }),
    } as unknown as PermissionService;

    const service = new Studio3DToolsService(prisma, permissions);
    const chat = new Studio3DAiChatService(service);
    return { service, chat, docs };
  }

  it('rejects VIEWER mutations and lets EDITOR create 3D text/primitives/joints & bridge 2D frames', async () => {
    const viewer = makeService('VIEWER');
    await expect(
      viewer.service.executeTool('u-v', 'p1', 'create_3d_text', { text: 'BLOCKED' }),
    ).rejects.toMatchObject({ code: ERROR_CODES.FORBIDDEN });
    await viewer.service.onModuleDestroy();

    const editor = makeService('EDITOR');
    const res = await editor.chat.chat('u-e', 'p1', {
      prompt: 'Tạo chữ 3D "NOVA" và 2 viên bi thủy tinh rơi vật lý',
      provider: 'builtin',
    });
    expect(res.toolResults.length).toBeGreaterThanOrEqual(3);

    const jointRes = await editor.service.executeTool('u-e', 'p1', 'add_physics_joint', {
      kind: 'revolute',
      bodyA: 'a',
      bodyB: 'b',
    });
    expect(jointRes.ok).toBe(true);

    const list = await editor.service.executeTool('u-e', 'p1', 'list_scene_objects', {});
    const scene = list.data as { nodes: Array<{ type: string }>; environment: { joints?: unknown[] } };
    expect(scene.nodes.some((n) => n.type === 'text3d')).toBe(true);
    expect(scene.environment.joints).toHaveLength(1);

    const bridgeFrames = await editor.service.listWorkspace2DFrames('u-e', 'p1');
    expect(bridgeFrames.projects[0]?.frames[0]?.id).toBe('frame-hero');

    const texturePng = await editor.service.render2DFrameTexturePng('u-e', 'p2d', 'frame-hero');
    expect(texturePng.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');

    await editor.service.onModuleDestroy();
  });

  it('enforces SSRF protection and executes multi-step LLM agent loops', async () => {
    expect(() => assertSafeAiBaseUrl('http://169.254.169.254/latest', 'ollama')).toThrow();
    expect(() => assertSafeAiBaseUrl('http://10.0.0.5/v1', 'openai')).toThrow();
    expect(assertSafeAiBaseUrl('http://127.0.0.1:11434/v1/', 'ollama')).toBe(
      'http://127.0.0.1:11434/v1',
    );

    let step = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        step += 1;
        if (step === 1) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: null,
                    tool_calls: [
                      {
                        id: 'c1',
                        function: {
                          name: 'create_3d_primitive',
                          arguments: JSON.stringify({ name: 'Step1Cube', primitive: 'box' }),
                        },
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: 'Created Step1Cube and set neon glow.',
                  tool_calls: [],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }),
    );

    const editor = makeService('EDITOR');
    const aiRes = await editor.chat.chat('u-e', 'p1', {
      prompt: 'Create a glowing cube',
      provider: 'ollama',
      baseUrl: 'http://127.0.0.1:11434/v1',
    });
    expect(aiRes.toolResults).toHaveLength(1);
    expect(aiRes.reply).toContain('Step1Cube');
    await editor.service.onModuleDestroy();
  });

  it('generates valid glTF binary (.glb) header', () => {
    const glb = buildMinimalProceduralGlb('#22D3EE');
    expect(glb.subarray(0, 4).toString('ascii')).toBe('glTF');
    expect(glb.readUInt32LE(4)).toBe(2);
    expect(glb.readUInt32LE(8)).toBe(glb.byteLength);
  });

  it('validates Gen3D provider keys, image signatures, SSRF baseUrl, and queues multi-provider jobs', async () => {
    const prevTripo = process.env.TRIPO3D_API_KEY;
    delete process.env.TRIPO3D_API_KEY;
    const editor = makeService('EDITOR');

    try {
      await expect(
        editor.service.generate3DModel('u-e', 'p1', {
          prompt: 'Hero statue',
          mode: 'text-to-3d',
          provider: 'tripo3d',
          style: 'sculpture',
          quality: 'high',
          pbr: true,
          position: [0, 0, 0],
          scale: [1, 1, 1],
        }),
      ).rejects.toMatchObject({ code: ERROR_CODES.VALIDATION_FAILED });

      await expect(
        editor.service.generate3DModel('u-e', 'p1', {
          prompt: 'Armor',
          mode: 'text-to-3d',
          provider: 'local-http',
          baseUrl: 'http://169.254.169.254/latest',
          style: 'realistic',
          quality: 'standard',
          pbr: true,
          position: [0, 0, 0],
          scale: [1, 1, 1],
        }),
      ).rejects.toMatchObject({ code: ERROR_CODES.VALIDATION_FAILED });

      await expect(
        editor.service.generate3DModel('u-e', 'p1', {
          prompt: 'Armor',
          mode: 'image-to-3d',
          imageBase64: 'data:image/png;base64,not-a-valid-png',
          provider: 'procedural',
          style: 'realistic',
          quality: 'standard',
          pbr: true,
          position: [0, 0, 0],
          scale: [1, 1, 1],
        }),
      ).rejects.toMatchObject({ code: ERROR_CODES.VALIDATION_FAILED });

      const job = await editor.service.generate3DModel('u-e', 'p1', {
        prompt: 'Tượng Trần Quốc Tuấn',
        mode: 'image-to-3d',
        imageBase64:
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        provider: 'local-http',
        baseUrl: 'http://127.0.0.1:8090',
        style: 'sculpture',
        quality: 'high',
        pbr: true,
        position: [0, 0, 0],
        scale: [1, 1, 1],
      });
      expect(job.status).toBe('PENDING');
      expect(job.provider).toBe('local-http');
      expect(job.nodeId).toMatch(/^gen3d-/);

      const status = await editor.service.getJobStatus('u-e', job.jobId);
      expect(status.status).toBe('PENDING');

      const providers = await editor.service.getGen3DProvidersStatus();
      expect(providers.tripo3dConfigured).toBe(false);
    } finally {
      if (prevTripo !== undefined) process.env.TRIPO3D_API_KEY = prevTripo;
      await editor.service.onModuleDestroy();
    }
  });
});
