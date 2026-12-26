import { execFile } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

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

const exists = (file) => stat(file).then(() => true, () => false);
const read = (file) => readFile(file, 'utf8').then((text) => text.trim(), () => null);
const shorten = (dir) => (dir === HOME || dir.startsWith(`${HOME}/`) ? `~${dir.slice(HOME.length)}` : dir);

async function readBranch(gitDir) {
  const head = await read(path.join(gitDir, 'HEAD'));
  if (!head) return null;
  return head.startsWith('ref: refs/heads/') ? head.slice(16) : `커밋 ${head.slice(0, 7)}`;
}

/** Finds the project a folder belongs to. Worktrees resolve to their main repository. */
export async function findProject(cwd) {
  if (!cwd || cwd === '/' || cwd === HOME) return null;
  let nearestPackage = null;
  for (let dir = cwd; dir !== HOME && dir !== path.dirname(dir); dir = path.dirname(dir)) {
    const dotGit = path.join(dir, '.git');
    const info = await stat(dotGit).catch(() => null);
    if (info?.isDirectory()) return { root: dir, dir: cwd, sub: path.relative(dir, cwd), branch: await readBranch(dotGit), worktree: false };
    if (info?.isFile()) {
      const pointer = (await read(dotGit))?.match(/^gitdir: (.+)$/m)?.[1];
      if (pointer) {
        const gitDir = path.resolve(dir, pointer);
        const main = gitDir.match(/^(.*)\/\.git\/worktrees\/[^/]+$/)?.[1];
        return { root: main ?? dir, dir: cwd, sub: path.relative(dir, cwd), branch: await readBranch(gitDir), worktree: Boolean(main) };
      }
    }
    if (!nearestPackage) {
      for (const marker of ['package.json', 'pyproject.toml', 'go.mod', 'Cargo.toml', 'docker-compose.yml', 'compose.yaml']) {
        if (await exists(path.join(dir, marker))) { nearestPackage = dir; break; }
      }
    }
  }
  if (nearestPackage) return { root: nearestPackage, dir: cwd, sub: path.relative(nearestPackage, cwd), branch: null, worktree: false };
  if (!cwd.startsWith(`${HOME}/`) || cwd.startsWith(`${HOME}/Library/`)) return null;
  // A deleted worktree can leave only build output such as .next while its server keeps running.
  const entries = await readdir(cwd).catch((error) => (error.code === 'ENOENT' ? [] : null));
  const orphan = entries !== null && entries.every((name) => name.startsWith('.'));
  return { root: cwd, dir: cwd, sub: '', branch: null, worktree: false, orphan };
}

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

  const cwds = new Map();
  let pid = 0;
  for (const line of folders.stdout.split('\n')) {
    if (line[0] === 'p') pid = Number(line.slice(1));
    if (line[0] === 'n') cwds.set(pid, line.slice(1));
  }
  const details = new Map();
  for (const line of processes.stdout.split('\n')) {
    const match = line.match(/^\s*(\d+)\s+(\S+)\s+(\d+)\s+(.*?)\s*$/);
    if (match) details.set(Number(match[1]), { uptime: parseElapsed(match[2]), memory: Number(match[3]) * 1024, command: match[4] });
  }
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

export async function collect() {
  const [listeners, docker] = await Promise.all([collectListeners(), collectDocker()]);
  const published = new Set(docker.containers.flatMap((c) => c.ports.map((p) => p.port)));
  const knownRoots = [...new Set(listeners.filter((l) => l.project && !l.project.orphan).map((l) => l.project.root))];
  for (const { project } of listeners) {
    if (!project?.orphan) continue;
    const sameName = knownRoots.filter((root) => path.basename(root) === path.basename(project.root));
    if (sameName.length === 1) project.root = sameName[0];
  }
  const projects = new Map();
  const apps = [];
  for (const { project, ...listener } of listeners.sort((a, b) => a.port - b.port)) {
    // Docker's own proxy holds published ports; the container list already shows them.
    if (/docker/i.test(listener.name) && published.has(listener.port)) continue;
    if (!project) { apps.push(listener); continue; }
    const group = projects.get(project.root) ?? { name: path.basename(project.root), root: shorten(project.root), ports: [] };
    group.ports.push({ ...listener, dir: shorten(project.dir), sub: project.sub, branch: project.branch, worktree: project.worktree, orphan: Boolean(project.orphan) });
    projects.set(project.root, group);
  }
  return {
    projects: [...projects.values()].sort((a, b) => a.name.localeCompare(b.name)),
    apps,
    docker,
  };
}
