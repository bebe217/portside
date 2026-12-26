import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { collect } from './collect.mjs';
import { stop, StopError } from './stop.mjs';

const PORT = Number(process.env.PORT ?? 7777);
const ALLOWED_HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
const HEADERS = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'content-security-policy': "frame-ancestors 'none'",
};
const FILES = {
  '/': ['../public/index.html', 'text/html'],
  '/style.css': ['../public/style.css', 'text/css'],
  '/app.js': ['../public/app.js', 'text/javascript'],
  '/labels.mjs': ['./labels.mjs', 'text/javascript'],
};

// Several open tabs share one collection run.
let pending = null;
function status() {
  pending ??= collect().finally(() => { pending = null; });
  return pending;
}

async function readJson(req) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 4096) throw new StopError('요청이 너무 커요.');
  }
  try { return JSON.parse(body); } catch { throw new StopError('요청을 읽지 못했어요.'); }
}

async function handle(req, send) {
  // Rejecting other host names stops outside websites from reading this through DNS rebinding.
  if (!ALLOWED_HOSTS.has(req.headers.host)) return send(403, 'text/plain', 'Forbidden');
  const { pathname } = new URL(req.url, 'http://localhost');

  if (req.method === 'POST' && pathname === '/api/stop') {
    // Only this page may stop things; other sites cannot send this Origin.
    if (req.headers.origin !== `http://${req.headers.host}`) return send(403, 'text/plain', 'Forbidden');
    await stop(await readJson(req));
    return send(200, 'application/json', '{}');
  }
  if (req.method !== 'GET') return send(405, 'text/plain', 'Method not allowed');
  if (pathname === '/api/status') return send(200, 'application/json', JSON.stringify(await status()));
  if (Object.hasOwn(FILES, pathname)) {
    const [file, type] = FILES[pathname];
    return send(200, type, await readFile(new URL(file, import.meta.url)));
  }
  return send(404, 'text/plain', 'Not found');
}

const server = createServer(async (req, res) => {
  const send = (code, type, body) => {
    res.writeHead(code, { ...HEADERS, 'content-type': `${type}; charset=utf-8` });
    res.end(body);
  };
  try {
    await handle(req, send);
  } catch (error) {
    const expected = error instanceof StopError;
    if (!expected) console.error(error);
    send(expected ? 409 : 500, 'application/json', JSON.stringify({ error: error.message }));
  }
});

server.on('error', (error) => {
  if (error.code !== 'EADDRINUSE') throw error;
  console.error(`${PORT}번 포트를 이미 쓰고 있어요. 다른 번호로 실행하세요: PORT=7788 ports web`);
  process.exit(1);
});
server.listen(PORT, '127.0.0.1', () => console.log(`http://localhost:${PORT} 에서 볼 수 있어요.`));
