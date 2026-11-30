import { createInterface } from 'node:readline';
import { createNovaMcpHandler, type JsonRpcRequest } from './mcp-server.js';

const handler = createNovaMcpHandler({
  apiUrl: process.env.NOVA_API_URL ?? 'http://localhost:4000',
  token: process.env.NOVA_API_TOKEN ?? '',
  defaultProjectId: process.env.NOVA_PROJECT_ID,
});

const rl = createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;

  void (async () => {
    try {
      const req = JSON.parse(trimmed) as JsonRpcRequest;
      const resp = await handler(req);
      if (resp) {
        process.stdout.write(`${JSON.stringify(resp)}\n`);
      }
    } catch (err) {
      const parseError = {
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32700,
          message: err instanceof Error ? err.message : 'Invalid JSON-RPC payload',
        },
      };
      process.stdout.write(`${JSON.stringify(parseError)}\n`);
    }
  })();
});
