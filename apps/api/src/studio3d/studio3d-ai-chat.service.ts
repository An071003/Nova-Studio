import { Inject, Injectable } from '@nestjs/common';
import {
  AiToolNameSchema,
  type AiChatRequestDto,
  type AiChatResponse,
  type ExecuteAiToolResult,
} from '@nova/shared';
import { assertSafeAiBaseUrl } from './ssrf-guard';
import { Studio3DToolsService } from './studio3d-tools.service';

const MAX_AGENT_STEPS = 5;

export const AI_TOOL_DECLARATIONS = [
  {
    name: 'list_scene_objects',
    description: 'Inspect current 3D scene objects, IDs, lights, cameras, and environment.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'create_3d_primitive',
    description: 'Create a 3D primitive mesh (box, sphere, cylinder, cone, torus, plane) with optional PBR material & physics.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        primitive: { type: 'string', enum: ['box', 'sphere', 'cylinder', 'cone', 'torus', 'plane'] },
        position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
        rotation: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
        scale: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
        material: { type: 'object' },
        physics: { type: 'object' },
      },
      required: ['name', 'primitive'],
    },
  },
  {
    name: 'create_3d_text',
    description: 'Create extruded beveled 3D vector typography (for logos, titles, intros).',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        text: { type: 'string' },
        position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
        material: { type: 'object' },
      },
      required: ['text'],
    },
  },
  {
    name: 'set_material_pbr',
    description: 'Set PBR material properties (color hex, metalness, roughness, transmission for glass, emissive) on a 3D node.',
    parameters: {
      type: 'object',
      properties: {
        nodeId: { type: 'string' },
        material: { type: 'object' },
      },
      required: ['nodeId', 'material'],
    },
  },
  {
    name: 'configure_physics',
    description: 'Configure Rapier3D rigid-body physics (dynamic, static, kinematic, mass, restitution) on a 3D node.',
    parameters: {
      type: 'object',
      properties: {
        nodeId: { type: 'string' },
        physics: { type: 'object' },
      },
      required: ['nodeId', 'physics'],
    },
  },
  {
    name: 'add_physics_joint',
    description: 'Connect two physics bodies with a Rapier3D joint (fixed, revolute, spherical, prismatic).',
    parameters: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['fixed', 'revolute', 'spherical', 'prismatic'] },
        bodyA: { type: 'string' },
        bodyB: { type: 'string' },
        anchorA: { type: 'array', items: { type: 'number' } },
        anchorB: { type: 'array', items: { type: 'number' } },
      },
      required: ['bodyA', 'bodyB'],
    },
  },
  {
    name: 'add_camera_cut',
    description: 'Schedule a cinematic camera cut segment between startFrame and endFrame.',
    parameters: {
      type: 'object',
      properties: {
        startFrame: { type: 'number' },
        endFrame: { type: 'number' },
        cameraNodeId: { type: 'string' },
      },
      required: ['startFrame', 'endFrame', 'cameraNodeId'],
    },
  },
  {
    name: 'add_keyframe',
    description: 'Record a transform/camera keyframe at a given timeline frame.',
    parameters: {
      type: 'object',
      properties: {
        nodeId: { type: 'string' },
        keyframe: { type: 'object' },
      },
      required: ['nodeId', 'keyframe'],
    },
  },
  {
    name: 'update_environment',
    description: 'Configure HDRI lighting preset, sky color, gravity, bloom post-processing, FPS, and durationFrames.',
    parameters: {
      type: 'object',
      properties: {
        backgroundColor: { type: 'string' },
        hdriPreset: { type: 'string', enum: ['studio', 'sunset', 'night', 'warehouse', 'none'] },
        gravity: { type: 'array', items: { type: 'number' } },
        fps: { type: 'number', enum: [24, 30, 60] },
        durationFrames: { type: 'number' },
        postProcessing: { type: 'object' },
      },
    },
  },
  {
    name: 'delete_3d_object',
    description: 'Delete a 3D node from the scene.',
    parameters: {
      type: 'object',
      properties: { nodeId: { type: 'string' } },
      required: ['nodeId'],
    },
  },
  {
    name: 'generate_3d_model',
    description: 'Generate a 3D .glb model from a text prompt and place it into the scene.',
    parameters: {
      type: 'object',
      properties: {
        prompt: { type: 'string' },
        position: { type: 'array', items: { type: 'number' } },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'render_3d_video',
    description: 'Queue a video render or compile a Blender Cycles Cinema Python script.',
    parameters: {
      type: 'object',
      properties: {
        mode: { type: 'string', enum: ['fast-mp4', 'blender-cinema'] },
        width: { type: 'number' },
        height: { type: 'number' },
        fps: { type: 'number', enum: [24, 30, 60] },
      },
    },
  },
] as const;

const OPENAI_TOOL_DEFS = AI_TOOL_DECLARATIONS.map((fn) => ({
  type: 'function' as const,
  function: fn,
}));

@Injectable()
export class Studio3DAiChatService {
  constructor(@Inject(Studio3DToolsService) private readonly tools: Studio3DToolsService) {}

  async chat(
    userId: string,
    projectId: string,
    dto: AiChatRequestDto,
  ): Promise<AiChatResponse> {
    if (dto.provider === 'ollama' || dto.provider === 'openai') {
      return this.runOpenAiCompatible(userId, projectId, dto);
    }
    if (dto.provider === 'gemini' && dto.apiKey) {
      return this.runGemini(userId, projectId, dto);
    }
    return this.runBuiltinDirector(userId, projectId, dto);
  }

  private async runOpenAiCompatible(
    userId: string,
    projectId: string,
    dto: AiChatRequestDto,
  ): Promise<AiChatResponse> {
    const rawBase =
      dto.baseUrl ??
      (dto.provider === 'ollama'
        ? process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434/v1'
        : 'https://api.openai.com/v1');
    const base = assertSafeAiBaseUrl(rawBase, dto.provider === 'ollama' ? 'ollama' : 'openai');
    const model =
      dto.model || (dto.provider === 'ollama' ? 'qwen2.5:7b' : 'gpt-4o-mini');

    const sceneSnapshot = await this.tools.executeTool(userId, projectId, 'list_scene_objects', {});
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (dto.apiKey) headers.Authorization = `Bearer ${dto.apiKey}`;

    const messages: Array<Record<string, unknown>> = [
      {
        role: 'system',
        content: `You are NOVA 3D Film Director. You can call tools sequentially up to 5 steps (create objects/text -> set PBR material -> configure physics/joints -> add keyframes/camera cuts). Current scene: ${JSON.stringify(sceneSnapshot.data)}`,
      },
      { role: 'user', content: dto.prompt },
    ];

    const allResults: ExecuteAiToolResult[] = [];
    let finalReply = '';

    for (let step = 0; step < MAX_AGENT_STEPS; step += 1) {
      const res = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          messages,
          tools: OPENAI_TOOL_DEFS,
        }),
      });

      if (!res.ok) {
        throw new Error(`${dto.provider} endpoint returned HTTP ${res.status}`);
      }

      const payload = (await res.json()) as {
        choices?: Array<{
          message?: {
            content?: string | null;
            tool_calls?: Array<{
              id?: string;
              function?: { name?: string; arguments?: string };
            }>;
          };
        }>;
      };

      const msg = payload.choices?.[0]?.message;
      const toolCalls = msg?.tool_calls ?? [];
      if (msg?.content?.trim()) {
        finalReply = msg.content.trim();
      }
      if (toolCalls.length === 0) break;

      messages.push({
        role: 'assistant',
        content: msg?.content ?? '',
        tool_calls: toolCalls,
      });

      for (const tc of toolCalls) {
        const parsedName = AiToolNameSchema.safeParse(tc.function?.name);
        if (!parsedName.success) continue;
        let args: Record<string, unknown> = {};
        try {
          args = JSON.parse(tc.function?.arguments ?? '{}') as Record<string, unknown>;
        } catch {
          args = {};
        }
        const execResult = await this.tools.executeTool(userId, projectId, parsedName.data, args);
        allResults.push(execResult);
        messages.push({
          role: 'tool',
          tool_call_id: tc.id ?? `call_${allResults.length}`,
          content: JSON.stringify(execResult),
        });
      }
    }

    return {
      provider: dto.provider,
      reply:
        finalReply ||
        (allResults.length > 0
          ? allResults.map((r) => `• ${r.summary}`).join('\n')
          : 'Done.'),
      toolResults: allResults,
    };
  }

  private async runGemini(
    userId: string,
    projectId: string,
    dto: AiChatRequestDto,
  ): Promise<AiChatResponse> {
    const model = dto.model || 'gemini-2.5-flash';
    const sceneSnapshot = await this.tools.executeTool(userId, projectId, 'list_scene_objects', {});
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(dto.apiKey ?? '')}`;

    const contents: Array<Record<string, unknown>> = [
      {
        role: 'user',
        parts: [
          {
            text: `You are NOVA 3D Film Director. Execute tools sequentially as needed. Scene: ${JSON.stringify(sceneSnapshot.data)}\nRequest: ${dto.prompt}`,
          },
        ],
      },
    ];

    const allResults: ExecuteAiToolResult[] = [];
    const textParts: string[] = [];

    for (let step = 0; step < MAX_AGENT_STEPS; step += 1) {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents,
          tools: [{ functionDeclarations: AI_TOOL_DECLARATIONS }],
        }),
      });

      if (!res.ok) {
        throw new Error(`Gemini API returned HTTP ${res.status}`);
      }

      const payload = (await res.json()) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{
              text?: string;
              functionCall?: { name?: string; args?: Record<string, unknown> };
            }>;
          };
        }>;
      };

      const parts = payload.candidates?.[0]?.content?.parts ?? [];
      const calls = parts.filter((p) => p.functionCall);
      for (const p of parts) {
        if (p.text) textParts.push(p.text);
      }
      if (calls.length === 0) break;

      contents.push({ role: 'model', parts });
      const responseParts: Array<Record<string, unknown>> = [];

      for (const part of calls) {
        const fc = part.functionCall!;
        const parsedName = AiToolNameSchema.safeParse(fc.name);
        if (!parsedName.success) continue;
        const execResult = await this.tools.executeTool(
          userId,
          projectId,
          parsedName.data,
          fc.args ?? {},
        );
        allResults.push(execResult);
        responseParts.push({
          functionResponse: {
            name: parsedName.data,
            response: execResult,
          },
        });
      }
      if (responseParts.length > 0) {
        contents.push({ role: 'user', parts: responseParts });
      }
    }

    return {
      provider: 'gemini',
      reply:
        textParts.join('\n').trim() ||
        (allResults.length > 0 ? allResults.map((r) => `• ${r.summary}`).join('\n') : 'Done.'),
      toolResults: allResults,
    };
  }

  private async runBuiltinDirector(
    userId: string,
    projectId: string,
    dto: AiChatRequestDto,
  ): Promise<AiChatResponse> {
    const lower = dto.prompt.toLowerCase();
    const results: ExecuteAiToolResult[] = [];

    const wantsText = lower.includes('text') || lower.includes('chữ') || lower.includes('logo');
    const wantsDomino = lower.includes('domino');
    const wantsNeon = lower.includes('neon') || lower.includes('bloom') || lower.includes('glow');
    const wantsGlass = lower.includes('glass') || lower.includes('kính') || lower.includes('thủy tinh');
    const wantsGold = lower.includes('gold') || lower.includes('vàng') || lower.includes('kim loại') || lower.includes('metal');
    const wantsSphere = lower.includes('sphere') || lower.includes('ball') || lower.includes('bi') || lower.includes('cầu');
    const wantsTorus = lower.includes('torus') || lower.includes('ring') || lower.includes('nhẫn');
    const wantsCylinder = lower.includes('bottle') || lower.includes('chai') || lower.includes('cylinder') || lower.includes('trụ');
    const wantsPhysics = lower.includes('physics') || lower.includes('vật lý') || lower.includes('rơi') || lower.includes('fall') || lower.includes('va chạm');

    if (wantsNeon) {
      results.push(
        await this.tools.executeTool(userId, projectId, 'update_environment', {
          backgroundColor: '#05060C',
          hdriPreset: 'night',
          postProcessing: {
            bloomEnabled: true,
            bloomStrength: 0.75,
            bloomThreshold: 0.55,
            dofEnabled: false,
            focusDistance: 8,
            vignette: true,
          },
        }),
      );
    }

    if (wantsText) {
      const quoted = /["']([^"']+)["']/.exec(dto.prompt)?.[1];
      results.push(
        await this.tools.executeTool(userId, projectId, 'create_3d_text', {
          name: 'AI 3D Title',
          text: (quoted ?? 'NOVA STUDIO').slice(0, 24),
          position: [0, 2.2, 0],
          material: wantsGold
            ? { color: '#FACC15', metalness: 0.95, roughness: 0.18 }
            : wantsNeon
              ? { color: '#22D3EE', emissive: '#22D3EE', emissiveIntensity: 1.8 }
              : { color: '#7C5CFF', metalness: 0.4, roughness: 0.25 },
        }),
      );
    }

    if (wantsDomino) {
      for (let i = 0; i < 4; i += 1) {
        results.push(
          await this.tools.executeTool(userId, projectId, 'create_3d_primitive', {
            name: `Domino ${i + 1}`,
            primitive: 'box',
            position: [-1.8 + i * 1.1, 0.9, 0],
            scale: [0.22, 1.6, 0.9],
            material: { color: i % 2 === 0 ? '#7C5CFF' : '#22D3EE', metalness: 0.25, roughness: 0.3 },
            physics: { type: 'dynamic', mass: 1.2, restitution: 0.4, collider: 'box' },
          }),
        );
      }
    } else if (!wantsText || wantsSphere || wantsTorus || wantsCylinder || wantsPhysics) {
      const primitive = wantsSphere
        ? 'sphere'
        : wantsTorus
          ? 'torus'
          : wantsCylinder
            ? 'cylinder'
            : 'box';

      const material = wantsGlass
        ? { color: '#A5F3FC', metalness: 0.05, roughness: 0.05, transmission: 0.9, ior: 1.5 }
        : wantsGold
          ? { color: '#FACC15', metalness: 0.95, roughness: 0.18, transmission: 0, ior: 1.5 }
          : wantsNeon
            ? {
                color: '#22D3EE',
                emissive: '#22D3EE',
                emissiveIntensity: 1.8,
                metalness: 0.2,
                roughness: 0.2,
              }
            : { color: '#7C5CFF', metalness: 0.25, roughness: 0.35 };

      const countMatch = /\b([2-5])\b/.exec(lower);
      const count = countMatch ? Number(countMatch[1]) : 1;

      for (let i = 0; i < count; i += 1) {
        results.push(
          await this.tools.executeTool(userId, projectId, 'create_3d_primitive', {
            name: `AI ${primitive} ${i + 1}`,
            primitive,
            position: [(i - (count - 1) / 2) * 1.4, 3 + i * 0.6, 0],
            material,
            physics: {
              type: 'dynamic',
              mass: 1,
              restitution: wantsGlass ? 0.65 : 0.45,
              collider: primitive === 'sphere' ? 'sphere' : 'box',
            },
          }),
        );
      }
    }

    return {
      provider: 'builtin',
      reply: `Executed ${results.length} scene action(s):\n${results.map((r) => `• ${r.summary}`).join('\n')}`,
      toolResults: results,
    };
  }
}
