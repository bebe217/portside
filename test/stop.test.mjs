import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { collect } from '../src/collect.mjs';
import { stop } from '../src/stop.mjs';

async function startServer(t, extra = '') {
  const child = spawn(process.execPath, ['-e', `${extra};require('http').createServer().listen(0,'127.0.0.1',function(){console.log(this.address().port)})`]);
  t.after(() => child.kill('SIGKILL'));
  const [line] = await once(child.stdout, 'data');
  const port = Number(line);
  const target = (await collect()).projects.flatMap((g) => g.ports).find((p) => p.port === port);
  return { child, request: { kind: 'server', pid: target.pid, port, dir: target.dir } };
}

test('stops the matching server', async (t) => {
  const { child, request } = await startServer(t);
  const exited = once(child, 'exit');
  await stop(request);
  assert.equal((await exited)[1], 'SIGTERM');
});

test('leaves the process alone when the port or folder does not match', async (t) => {
  const { child, request } = await startServer(t);
  await assert.rejects(stop({ ...request, port: 1 }), /이미 꺼졌거나/);
  await assert.rejects(stop({ ...request, dir: '~/other' }), /이미 꺼졌거나/);
  assert.equal(child.exitCode ?? child.signalCode, null);
});

test('reports a server that ignores the signal', async (t) => {
  const { request } = await startServer(t, "process.on('SIGTERM',()=>{})");
  await assert.rejects(stop(request, { graceMs: 300 }), /아직 꺼지지 않았어요/);
});

test('rejects malformed requests and unknown containers', async () => {
  for (const bad of [null, {}, { kind: 'server', pid: -1 }, { kind: 'server', pid: 1 }, { kind: 'container', id: 3 }]) await assert.rejects(stop(bad), /알 수 없어요/);
  await assert.rejects(stop({ kind: 'container', id: '--all' }));
});
