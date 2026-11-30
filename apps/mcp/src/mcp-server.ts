import {
  AI_TOOL_NAMES,
  AiToolNameSchema,
  type AiToolName,
  type ExecuteAiToolResult,
} from '@nova/shared';

export interface McpToolDefinition {
  name: AiToolName;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export const MCP_TOOLS: McpToolDefinition[] = [
  {
    name: 'list_scene_objects',
    description: 'List all 3D nodes, lights, cameras, materials, physics, and environment settings in a NOVA STUDIO project.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Optional project UUID; defaults to NOVA_PROJECT_ID.' },
      },
    },
  },
  {
    name: 'create_3d_primitive',
    description: 'Create a 3D mesh/primitive (box, sphere, cylinder, cone, torus, plane, group) in the NOVA STUDIO scene.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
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
    description: 'Create beveled 3D extruded typography for titles and 3D logos.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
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
    description: 'Update PBR material properties (color, metalness, roughness, transmission/glass, emissive) on a 3D node.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        nodeId: { type: 'string' },
        material: { type: 'object' },
      },
      required: ['nodeId', 'material'],
    },
  },
  {
    name: 'configure_physics',
    description: 'Attach or update Rapier3D physics rigidbody (dynamic, fixed, kinematic, mass, restitution, friction, collider).',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        nodeId: { type: 'string' },
        physics: { type: 'object' },
      },
      required: ['nodeId', 'physics'],
    },
  },
  {
    name: 'add_physics_joint',
    description: 'Join two Rapier3D bodies with a fixed, revolute, spherical, or prismatic joint.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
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
    description: 'Schedule a cinematic camera cut on the film timeline.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        startFrame: { type: 'number' },
        endFrame: { type: 'number' },
        cameraNodeId: { type: 'string' },
      },
      required: ['startFrame', 'endFrame', 'cameraNodeId'],
    },
  },
  {
    name: 'add_keyframe',
    description: 'Insert an animation keyframe at a given frame on a 3D node timeline.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        nodeId: { type: 'string' },
        keyframe: { type: 'object' },
      },
      required: ['nodeId', 'keyframe'],
    },
  },
  {
    name: 'update_environment',
    description: 'Update scene background, HDRI preset, physics gravity vector, Bloom FX, FPS, and total duration frames.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        backgroundColor: { type: 'string' },
        hdriPreset: { type: 'string', enum: ['studio', 'sunset', 'night', 'warehouse', 'none'] },
        gravity: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
        fps: { type: 'number', enum: [24, 30, 60] },
        durationFrames: { type: 'number' },
        postProcessing: { type: 'object' },
      },
    },
  },
  {
    name: 'delete_3d_object',
    description: 'Remove a 3D node from the scene.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        nodeId: { type: 'string' },
      },
      required: ['nodeId'],
    },
  },
  {
    name: 'generate_3d_model',
    description: 'Generate a .glb 3D mesh asset from a text prompt (Tripo3D, local Gen3D HTTP endpoint, or procedural GLB).',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        prompt: { type: 'string' },
        name: { type: 'string' },
        provider: { type: 'string', enum: ['tripo3d', 'local-http', 'procedural'] },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'render_3d_video',
    description: 'Compile the current scene + baked physics keyframes into an MP4 render job or headless Blender Cycles script.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        mode: { type: 'string', enum: ['fast-mp4', 'blender-cinema'] },
        width: { type: 'number' },
        height: { type: 'number' },
        fps: { type: 'number', enum: [24, 30, 60] },
      },
    },
  },
];

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export interface NovaMcpConfig {
  apiUrl: string;
  token: string;
  defaultProjectId?: string;
  fetchFn?: typeof fetch;
}

export function createNovaMcpHandler(config: NovaMcpConfig) {
  const baseUrl = config.apiUrl.replace(/\/$/, '');
  const fetchImpl = config.fetchFn ?? fetch;

  return async function handleMessage(raw: JsonRpcRequest): Promise<JsonRpcResponse | null> {
    const id = raw.id ?? null;

    if (raw.method === 'notifications/initialized') {
      return null;
    }
    if (raw.method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }
    if (raw.method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: {
            name: 'nova-studio-mcp',
            version: '0.2.0',
          },
        },
      };
    }
    if (raw.method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: { tools: MCP_TOOLS },
      };
    }
    if (raw.method === 'tools/call') {
      const params = raw.params ?? {};
      const toolNameRaw = params.name;
      const toolArgsRaw =
        params.arguments && typeof params.arguments === 'object'
          ? { ...(params.arguments as Record<string, unknown>) }
          : {};

      const parsedTool = AiToolNameSchema.safeParse(toolNameRaw);
      if (!parsedTool.success) {
        return {
          jsonrpc: '2.0',
          id,
          error: {
            code: -32602,
            message: `Unknown tool "${String(toolNameRaw)}". Available tools: ${AI_TOOL_NAMES.join(', ')}`,
          },
        };
      }

      const explicitProjectId =
        typeof toolArgsRaw.projectId === 'string' && toolArgsRaw.projectId.length > 0
          ? toolArgsRaw.projectId
          : config.defaultProjectId;
      delete toolArgsRaw.projectId;

      if (!explicitProjectId) {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [
              {
                type: 'text',
                text: 'Missing projectId argument and NOVA_PROJECT_ID environment variable is not set.',
              },
            ],
          },
        };
      }

      if (!config.token) {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [
              {
                type: 'text',
                text: 'Missing NOVA_API_TOKEN for authenticated REST forwarding.',
              },
            ],
          },
        };
      }

      try {
        const response = await fetchImpl(
          `${baseUrl}/api/v1/projects/${encodeURIComponent(explicitProjectId)}/ai/tool`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${config.token}`,
            },
            body: JSON.stringify({
              name: parsedTool.data,
              arguments: toolArgsRaw,
            }),
          },
        );

        const bodyText = await response.text();
        if (!response.ok) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              isError: true,
              content: [{ type: 'text', text: `NOVA API error (${response.status}): ${bodyText}` }],
            },
          };
        }

        const result = JSON.parse(bodyText) as ExecuteAiToolResult;
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
          },
        };
      } catch (err) {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [
              {
                type: 'text',
                text: err instanceof Error ? err.message : 'Failed to call NOVA API',
              },
            ],
          },
        };
      }
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${raw.method}` },
    };
  };
}
