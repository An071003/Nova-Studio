import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';

const PUBLIC_PORT = Number(process.env.PORT || 10000);
const API_PORT = Number(process.env.API_PORT || 4000);
const REALTIME_PORT = Number(process.env.REALTIME_PORT || 4001);
const ENABLE_WORKER = (process.env.ENABLE_WORKER ?? 'true') === 'true';

function runOnce(cmd, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: 'inherit', env: process.env });
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} ${args.join(' ')} exited with code ${code}`));
    });
    child.on('error', reject);
  });
}

const children = [];
let shuttingDown = false;

function startDaemon(name, args, extraEnv = {}) {
  const child = spawn('node', args, {
    stdio: 'inherit',
    env: { ...process.env, ...extraEnv },
  });
  children.push(child);
  child.on('exit', (code, signal) => {
    if (!shuttingDown) {
      console.error(`[render-proxy] ${name} exited unexpectedly (code=${code}, signal=${signal})`);
      process.exit(code || 1);
    }
  });
  return child;
}

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[render-proxy] Shutting down on ${signal}...`);
  for (const child of children) {
    child.kill('SIGTERM');
  }
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

async function main() {
  console.log('[render-proxy] Running Prisma migrations...');
  await runOnce('pnpm', ['--filter', 'api', 'exec', 'prisma', 'migrate', 'deploy']);

  console.log('[render-proxy] Starting API, Realtime, and Worker within 512MB RAM budget...');
  startDaemon('api', ['--max-old-space-size=192', 'apps/api/dist/main.js'], {
    PORT: String(API_PORT),
  });
  startDaemon('realtime', ['--max-old-space-size=128', 'apps/realtime/dist/main.js'], {
    REALTIME_HOST: '127.0.0.1',
    REALTIME_PORT: String(REALTIME_PORT),
  });
  if (ENABLE_WORKER) {
    startDaemon('worker', ['--max-old-space-size=128', 'apps/worker/dist/main.js']);
  }

  const server = http.createServer((req, res) => {
    const url = req.url || '/';
    if (url === '/' || url === '/healthz') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, service: 'nova-render-free' }));
      return;
    }

    const targetPort = url.startsWith('/ws') ? REALTIME_PORT : API_PORT;
    const proxyReq = http.request(
      {
        hostname: '127.0.0.1',
        port: targetPort,
        path: url,
        method: req.method,
        headers: {
          ...req.headers,
          host: `127.0.0.1:${targetPort}`,
        },
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
        proxyRes.pipe(res, { end: true });
      },
    );

    proxyReq.on('error', (err) => {
      if (!res.headersSent) {
        res.writeHead(502, { 'content-type': 'application/json' });
      }
      res.end(JSON.stringify({ error: 'Upstream unavailable', detail: err.message }));
    });

    req.pipe(proxyReq, { end: true });
  });

  server.on('upgrade', (req, socket, head) => {
    const upstream = net.connect(REALTIME_PORT, '127.0.0.1', () => {
      const headers = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        headers.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
      }
      upstream.write(`${headers.join('\r\n')}\r\n\r\n`);
      if (head.length > 0) {
        upstream.write(head);
      }
      socket.pipe(upstream).pipe(socket);
    });

    upstream.on('error', () => socket.destroy());
    socket.on('error', () => upstream.destroy());
  });

  server.listen(PUBLIC_PORT, '0.0.0.0', () => {
    console.log(`[render-proxy] Listening on :${PUBLIC_PORT} -> api:${API_PORT}, realtime:${REALTIME_PORT}`);
  });
}

main().catch((err) => {
  console.error('[render-proxy] Fatal startup error:', err);
  process.exit(1);
});
