// Naming, filtering and totals shared by the web page and the terminal view.
// Browsers load this file too, so it must not import anything from Node.

export const ORPHAN_WARNING = '소스는 지워졌는데 서버만 남아 있는 것 같아요';
export const EXPOSED_WARNING = '같은 네트워크의 다른 기기에서도 접속할 수 있어요';
export const APP_EXPOSED = '같은 네트워크에 열려 있어요';
export const NO_MATCH = '찾는 이름이나 번호와 맞는 항목이 없어요.';

export function since(seconds) {
  if (seconds == null) return '';
  if (seconds < 60) return '방금 켜짐';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}분째`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}시간째`;
  return `${Math.floor(seconds / 86400)}일째`;
}

export const megabytes = (bytes) => (bytes == null ? '' : `${Math.round(bytes / 1048576)}MB`);
export const localUrl = (port) => `http://localhost:${port}`;

const matches = (query, values) => values.join(' ').toLowerCase().includes(query.trim().toLowerCase());

// Servers

const programName = (server) => server.command.split(' ')[0].split('/').pop();

export function serverName(server) {
  if (server.orphan) return '소스가 없는 폴더';
  return server.branch ?? (server.sub || programName(server));
}

export function serverPlace(server) {
  let kind = programName(server);
  if (server.dir.includes('/.claude/worktrees/')) kind = 'Claude 워크트리';
  else if (server.dir.includes('/.codex/worktrees/')) kind = 'Codex 워크트리';
  else if (server.worktree) kind = '워크트리';
  else if (server.branch) kind = '원본 폴더';
  return server.sub ? `${kind}, ${server.sub}` : kind;
}

export const serverWarnings = (server) => [server.orphan && ORPHAN_WARNING, server.exposed && EXPOSED_WARNING].filter(Boolean);

/** Matching servers of one project: the original checkout first, worktrees next, leftovers last. */
export function filterServers(project, query) {
  const rank = (server) => (server.orphan ? 2 : server.worktree ? 1 : 0);
  return project.ports
    .filter((s) => matches(query, [project.name, s.port, s.dir, s.branch, s.command, s.pid]))
    .sort((a, b) => rank(a) - rank(b) || a.port - b.port);
}

/** Other ports held by the same process, which go down together with this one. */
export function sharedPorts(data, server) {
  return [...data.projects.flatMap((project) => project.ports), ...data.apps]
    .filter((other) => other.pid === server.pid && other.port !== server.port)
    .map((other) => other.port);
}

// Containers

const CONTAINER_STATES = { running: '실행 중', paused: '일시 정지', created: '시작 전', exited: '꺼짐' };

export const isStopped = (container) => container.state === 'exited' || container.state === 'created';

function containerTrouble(container) {
  if (container.state === 'restarting') return '재시작 반복 중';
  if (container.state === 'dead') return '비정상 종료';
  return /unhealthy/.test(container.status) ? '상태 점검 실패' : null;
}

/** Status text plus a level: ok, warn or off. */
export function containerStatus(container) {
  const trouble = containerTrouble(container);
  if (trouble) return { text: trouble, level: 'warn' };
  return { text: CONTAINER_STATES[container.state] ?? container.state, level: container.state === 'running' ? 'ok' : 'off' };
}

export function filterContainers(data, query) {
  return data.docker.containers
    .filter((c) => matches(query, [c.name, c.image, c.compose, c.service, c.state, ...c.ports.map((p) => p.port)]))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// Apps

/** Joins the ports of each matching app into one entry. */
export function groupApps(data, query) {
  const apps = new Map();
  for (const { appName: name, port, pid, exposed } of data.apps) {
    if (!matches(query, [name, port, pid])) continue;
    const app = apps.get(name) ?? { name, ports: [], pids: [], exposed: false };
    app.ports.push(port);
    if (!app.pids.includes(pid)) app.pids.push(pid);
    app.exposed ||= exposed;
    apps.set(name, app);
  }
  return [...apps.values()];
}

export function totals(data) {
  const servers = data.projects.flatMap((project) => project.ports);
  const { containers } = data.docker;
  // One process can hold several ports, so its memory counts once.
  const memoryByPid = new Map(servers.map((server) => [server.pid, server.memory ?? 0]));
  return {
    servers: servers.length,
    running: containers.filter((c) => c.state === 'running').length,
    stopped: containers.filter(isStopped).length,
    memory: megabytes([...memoryByPid.values()].reduce((sum, bytes) => sum + bytes, 0)),
    attention: servers.filter((server) => server.orphan).length + containers.filter(containerTrouble).length,
  };
}
