import { readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

const HOME = homedir();
const exists = (file) => stat(file).then(() => true, () => false);
const read = (file) => readFile(file, 'utf8').then((text) => text.trim(), () => null);

const PROJECT_FILES = ['package.json', 'pyproject.toml', 'go.mod', 'Cargo.toml', 'docker-compose.yml', 'compose.yaml'];

async function readBranch(gitDir) {
  const head = await read(path.join(gitDir, 'HEAD'));
  if (!head) return null;
  return head.startsWith('ref: refs/heads/') ? head.slice(16) : `커밋 ${head.slice(0, 7)}`;
}

/** Finds the project a folder belongs to. Worktrees resolve to their main repository. */
export async function findProject(cwd) {
  if (!cwd || cwd === '/' || cwd === HOME) return null;
  const describe = (top, extra) => ({ root: top, dir: cwd, sub: path.relative(top, cwd), branch: null, worktree: false, orphan: false, ...extra });
  let nearestPackage = null;
  for (let dir = cwd; dir !== HOME && dir !== path.dirname(dir); dir = path.dirname(dir)) {
    const dotGit = path.join(dir, '.git');
    const info = await stat(dotGit).catch(() => null);
    if (info?.isDirectory()) return describe(dir, { branch: await readBranch(dotGit) });
    if (info?.isFile()) {
      const pointer = (await read(dotGit))?.match(/^gitdir: (.+)$/m)?.[1];
      if (pointer) {
        const gitDir = path.resolve(dir, pointer);
        const main = gitDir.match(/^(.*)\/\.git\/worktrees\/[^/]+$/)?.[1];
        return describe(dir, { root: main ?? dir, branch: await readBranch(gitDir), worktree: Boolean(main) });
      }
    }
    if (!nearestPackage) {
      for (const marker of PROJECT_FILES) {
        if (await exists(path.join(dir, marker))) { nearestPackage = dir; break; }
      }
    }
  }
  if (nearestPackage) return describe(nearestPackage);
  if (!cwd.startsWith(`${HOME}/`) || cwd.startsWith(`${HOME}/Library/`)) return null;
  // A deleted worktree can leave only build output such as .next while its server keeps running.
  const entries = await readdir(cwd).catch((error) => (error.code === 'ENOENT' ? [] : null));
  const orphan = entries !== null && entries.every((name) => name.startsWith('.'));
  return describe(cwd, { orphan });
}
