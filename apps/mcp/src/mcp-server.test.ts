import { describe, expect, it, vi } from 'vitest';
import { createNovaMcpHandler, MCP_TOOLS } from './mcp-server.js';

describe('NOVA STUDIO MCP Server', () => {
  it('handles initialize and lists all 9 3D tools', async () => {
    const handler = createNovaMcpHandler({
      apiUrl: 'http://localhost:4000',
      token: 'test-token',
      defaultProjectId: 'proj-1',
    });

    const init = await handler({ jsonrpc: '2.0', id: 1, method: 'initialize' });
    expect(init?.result).toMatchObject({
      protocolVersion: '2024-11-05',
      serverInfo: { name: 'nova-studio-mcp' },
    });

    const listed = await handler({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const tools = (listed?.result as { tools: typeof MCP_TOOLS }).tools;
    expect(tools).toHaveLength(12);
    expect(tools.map((t) => t.name)).toContain('create_3d_primitive');
    expect(tools.map((t) => t.name)).toContain('create_3d_text');
    expect(tools.map((t) => t.name)).toContain('add_physics_joint');
    expect(tools.map((t) => t.name)).toContain('add_camera_cut');
    expect(tools.map((t) => t.name)).toContain('render_3d_video');
  });

  it('forwards authenticated tools/call to NOVA API /ai/tool', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () =>
      new Response(
        JSON.stringify({
          ok: true,
          name: 'create_3d_primitive',
          summary: 'Created sphere "GlassBall"',
          data: { nodeId: 'obj-123' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const handler = createNovaMcpHandler({
      apiUrl: 'http://localhost:4000/',
      token: 'secret-jwt',
      defaultProjectId: 'proj-99',
      fetchFn: fetchMock,
    });

    const called = await handler({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'create_3d_primitive',
        arguments: { name: 'GlassBall', primitive: 'sphere', position: [0, 3, 0] },
      },
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('http://localhost:4000/api/v1/projects/proj-99/ai/tool');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer secret-jwt');
    expect(JSON.parse(String(init?.body))).toEqual({
      name: 'create_3d_primitive',
      arguments: { name: 'GlassBall', primitive: 'sphere', position: [0, 3, 0] },
    });
    const text = (called?.result as { content: Array<{ text: string }> }).content[0]!.text;
    expect(text).toContain('obj-123');
  });

  it('rejects unknown tools with JSON-RPC invalid params (-32602)', async () => {
    const handler = createNovaMcpHandler({
      apiUrl: 'http://localhost:4000',
      token: 'tok',
      defaultProjectId: 'proj-1',
    });
    const res = await handler({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'rm_rf', arguments: {} },
    });
    expect(res?.error?.code).toBe(-32602);
  });
});
