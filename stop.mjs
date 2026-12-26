import { collect, run } from './collect.mjs';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}

export class StopError extends Error {}

async function stopServer({ pid, port, dir }, graceMs) {
  // Look again right before the signal: the PID may have exited or been reused since the page was drawn.
  const { projects } = await collect();
  const target = projects.flatMap((g) => g.ports).find((p) => p.pid === pid && p.port === port && p.dir === dir);
  if (!target) throw new StopError('이 서버는 이미 꺼졌거나 바뀌었어요. 창을 닫고 목록을 다시 확인해 주세요.');
  if (target.self) throw new StopError('이 대시보드는 여기서 끌 수 없어요. 실행한 터미널에서 Ctrl+C를 눌러 주세요.');
  try {
    process.kill(pid, 'SIGTERM');
  } catch (error) {
    if (error.code === 'ESRCH') return;
    throw new StopError('이 서버를 끌 권한이 없어요.');
  }
  for (const deadline = Date.now() + graceMs; Date.now() < deadline;) {
    if (!isAlive(pid)) return;
    await wait(100);
  }
  throw new StopError(`종료 신호를 보냈지만 아직 꺼지지 않았어요. 계속 남아 있으면 터미널에서 PID ${pid}를 확인해 주세요.`);
}

async function stopContainer({ id }) {
  const { docker } = await collect();
  if (docker.error) throw new StopError(docker.error);
  const target = docker.containers.find((c) => c.id === id);
  if (!target || target.state === 'exited' || target.state === 'created') {
    throw new StopError('이 컨테이너는 이미 꺼졌거나 없어졌어요. 창을 닫고 목록을 다시 확인해 주세요.');
  }
  // docker stop waits for the container's own grace period (10 seconds by default) before forcing it.
  const { error, stderr } = await run('docker', ['stop', target.id], 60000);
  if (error) throw new StopError(`컨테이너를 끄지 못했어요. ${stderr.trim().slice(0, 300)}`);
}

export async function stop(request, { graceMs = 6000 } = {}) {
  if (request?.kind === 'server' && Number.isInteger(request.pid) && request.pid > 1) return stopServer(request, graceMs);
  if (request?.kind === 'container' && typeof request.id === 'string') return stopContainer(request);
  throw new StopError('끌 대상을 알 수 없어요.');
}
