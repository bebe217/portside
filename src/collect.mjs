import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';
import { findProject } from './project.mjs';

const HOME = homedir();
const ENV = {
  ...process.env,
  LC_ALL: 'en_US.UTF-8',
  PATH: `${process.env.PATH ?? ''}:/usr/sbin:/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin`,
};

export function run(cmd, args, timeout = 5000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { env: ENV, timeout, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({ error, stdout, stderr });
    });
  });
}

/** Parses `lsof -Fpcn` output: p = pid, c = command, n = address. */
export function parseListeners(text) {
  const byKey = new Map();
  let pid = 0;
  let name = '';
  for (const line of text.split('\n')) {
    const value = line.slice(1);
    if (line[0] === 'p') { pid = Number(value); name = ''; }
    else if (line[0] === 'c') name = value.replace(/\\x([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
    else if (line[0] === 'n') {
      const match = value.match(/^(.*):(\d+)$/);
      if (!match) continue;
      const key = `${pid}:${match[2]}`;
      const entry = byKey.get(key) ?? { pid, name, port: Number(match[2]), exposed: false };
      if (!/^(127\.|\[::1\]|localhost$)/.test(match[1])) entry.exposed = true;
      byKey.set(key, entry);
    }
  }
  return [...byKey.values()];
}

/** Converts ps etime ([[dd-]hh:]mm:ss) to seconds. */
export function parseElapsed(text) {
  const [clock, days = '0'] = text.split('-').reverse();
  return Number(days) * 86400 + clock.split(':').reduce((total, part) => total * 60 + Number(part), 0);
}

/** Maps each pid in `lsof -d cwd -Fpn` output to its working folder. */
function parseFolders(text) {
  const folders = new Map();
  let pid = 0;
  for (const line of text.split('\n')) {
    if (line[0] === 'p') pid = Number(line.slice(1));
    else if (line[0] === 'n') folders.set(pid, line.slice(1));
  }
  return folders;
}

/** Maps each pid in `ps -o pid=,etime=,rss=,command=` output to its details. */
function parseProcesses(text) {
  const processes = new Map();
  for (const line of text.split('\n')) {
    const match = line.match(/^\s*(\d+)\s+(\S+)\s+(\d+)\s+(.*?)\s*$/);
    if (match) processes.set(Number(match[1]), { uptime: parseElapsed(match[2]), memory: Number(match[3]) * 1024, command: match[4] });
  }
  return processes;
}

/** Parses the Ports column of `docker ps`, merging IPv4 and IPv6 and expanding ranges. */
export function parseContainerPorts(text) {
  const ports = new Map();
  for (const part of text.split(', ')) {
    const match = part.match(/^(.*):(\d+)(?:-(\d+))?->(\d+)(?:-\d+)?\/(\w+)$/);
    if (!match) continue;
    const [, address, first, last = first, target, protocol] = match;
    for (let i = 0; i <= Number(last) - Number(first); i++) {
      const port = Number(first) + i;
      const key = `${port}/${protocol}`;
      const entry = ports.get(key) ?? { port, target: Number(target) + i, protocol, exposed: false };
      if (!/^(127\.|\[?::1\]?$)/.test(address)) entry.exposed = true;
      ports.set(key, entry);
    }
  }
  return [...ports.values()].sort((a, b) => a.port - b.port);
}

/** Desktop apps and macOS daemons, as opposed to something started from a project. */
export function isDesktopApp(command) {
  if (/\/Python\.app\/Contents\/MacOS\/Python/.test(command)) return false;
  return /\.app\/Contents\//.test(command) || /^\/(System|usr\/libexec|usr\/sbin)\//.test(command);
}

const shorten = (dir) => (dir === HOME || dir.startsWith(`${HOME}/`) ? `~${dir.slice(HOME.length)}` : dir);

async function collectListeners() {
  const listed = await run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpcn']);
  // lsof exits with 1 when it finds nothing or can only read part of the list.
  if (listed.error && (listed.error.code !== 1 || (!listed.stdout && listed.stderr))) {
    throw new Error('포트 목록을 읽지 못했어요. 터미널에서 lsof 명령이 실행되는지 확인해 주세요.');
  }
  const listeners = parseListeners(listed.stdout);
  if (!listeners.length) return [];
  const pids = [...new Set(listeners.map((l) => l.pid))].join(',');
  const [folders, processes] = await Promise.all([
    run('lsof', ['-nP', '-a', '-p', pids, '-d', 'cwd', '-Fpn']),
    run('ps', ['-ww', '-o', 'pid=,etime=,rss=,command=', '-p', pids]),
  ]);

  const cwds = parseFolders(folders.stdout);
  const details = parseProcesses(processes.stdout);
  return Promise.all(listeners.map(async (listener) => {
    const detail = details.get(listener.pid) ?? { uptime: null, memory: null, command: listener.name };
    const app = isDesktopApp(detail.command);
    return {
      ...listener,
      ...detail,
      command: detail.command.replaceAll(HOME, '~').slice(0, 300),
      appName: detail.command.match(/\/([^/]+)\.app\/Contents\//)?.[1] ?? listener.name,
      project: app ? null : await findProject(cwds.get(listener.pid)),
      self: listener.pid === process.pid,
    };
  }));
}

async function collectDocker() {
  const format = ['.ID', '.Names', '.Image', '.State', '.Status', '.Ports', '.Label "com.docker.compose.project"', '.Label "com.docker.compose.service"']
    .map((field) => `{{${field}}}`).join('\t');
  const { error, stdout } = await run('docker', ['ps', '-a', '--no-trunc', '--format', format]);
  if (error) {
    const message = error.code === 'ENOENT'
      ? 'docker 명령을 찾을 수 없어요. Docker Desktop을 설치하면 여기에 컨테이너가 나와요.'
      : 'Docker에 연결하지 못했어요. Docker Desktop이 켜져 있는지 확인해 주세요.';
    return { error: message, containers: [] };
  }
  const containers = stdout.split('\n').filter(Boolean).map((line) => {
    const [id, name, image, state, status, ports, compose, service] = line.split('\t');
    return { id: id.slice(0, 12), name, image, state, status, ports: parseContainerPorts(ports), compose: compose || null, service: service || null };
  });
  return { error: null, containers };
}

/** Files a leftover server under the one known project that has the same folder name. */
function adoptOrphans(listeners) {
  const found = listeners.map((listener) => listener.project).filter(Boolean);
  const roots = [...new Set(found.filter((project) => !project.orphan).map((project) => project.root))];
  for (const project of found.filter((project) => project.orphan)) {
    const sameName = roots.filter((root) => path.basename(root) === path.basename(project.root));
    if (sameName.length === 1) project.root = sameName[0];
  }
}

export async function collect() {
  const [listeners, docker] = await Promise.all([collectListeners(), collectDocker()]);
  const published = new Set(docker.containers.flatMap((c) => c.ports.map((p) => p.port)));
  adoptOrphans(listeners);
  const projects = new Map();
  const apps = [];
  for (const { project, ...listener } of listeners.sort((a, b) => a.port - b.port)) {
    // Docker's own proxy holds published ports; the container list already shows them.
    if (/docker/i.test(listener.name) && published.has(listener.port)) continue;
    if (!project) { apps.push(listener); continue; }
    const { root, dir, ...place } = project;
    const group = projects.get(root) ?? { name: path.basename(root), root: shorten(root), ports: [] };
    group.ports.push({ ...listener, ...place, dir: shorten(dir) });
    projects.set(root, group);
  }
  return {
    projects: [...projects.values()].sort((a, b) => a.name.localeCompare(b.name)),
    apps,
    docker,
  };
}
