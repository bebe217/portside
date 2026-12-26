import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { collect } from './collect.mjs';
import { stop, StopError } from './stop.mjs';

const PORT = Number(process.env.PORT ?? 7777);
const page = new URL('./public/index.html', import.meta.url);
const allowedHosts = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
let pending = null;

async function readJson(req) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 4096) throw new StopError('요청이 너무 커요.');
  }
  try { return JSON.parse(body); } catch { throw new StopError('요청을 읽지 못했어요.'); }
}

const server = createServer(async (req, res) => {
  const send = (status, type, body) => {
    res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "frame-ancestors 'none'" });
    res.end(body);
  };
  // Rejecting other host names stops outside websites from reading this through DNS rebinding.
  if (!allowedHosts.has(req.headers.host)) return send(403, 'text/plain', 'Forbidden');
  if (req.method === 'POST' && req.url === '/api/stop') {
    // Only this page may stop things; other sites cannot send this Origin.
    if (req.headers.origin !== `http://${req.headers.host}`) return send(403, 'text/plain', 'Forbidden');
    try {
      await stop(await readJson(req));
      return send(200, 'application/json', '{}');
    } catch (error) {
      if (!(error instanceof StopError)) console.error(error);
      return send(error instanceof StopError ? 409 : 500, 'application/json', JSON.stringify({ error: error.message }));
    }
  }
  if (req.method !== 'GET') return send(405, 'text/plain', 'Method not allowed');
  try {
    const { pathname } = new URL(req.url, 'http://localhost');
    if (pathname === '/') return send(200, 'text/html', await readFile(page));
    if (pathname === '/api/status') {
      pending ??= collect().finally(() => { pending = null; });
      return send(200, 'application/json', JSON.stringify(await pending));
    }
    send(404, 'text/plain', 'Not found');
  } catch (error) {
    console.error(error);
    send(500, 'application/json', JSON.stringify({ error: error.message }));
  }
});

server.on('error', (error) => {
  if (error.code !== 'EADDRINUSE') throw error;
  console.error(`${PORT}번 포트를 이미 쓰고 있어요. 다른 번호로 실행하세요: PORT=7788 npm start`);
  process.exit(1);
});
server.listen(PORT, '127.0.0.1', () => console.log(`http://localhost:${PORT} 에서 볼 수 있어요.`));
