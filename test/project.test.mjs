import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { findProject } from '../src/project.mjs';

async function makeTree(t, files) {
  const base = await mkdtemp(path.join(tmpdir(), 'organizer-'));
  t.after(() => rm(base, { recursive: true }));
  for (const [name, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(base, name)), { recursive: true });
    await writeFile(path.join(base, name), text.replaceAll('BASE', base));
  }
  return base;
}

test('finds the repository, branch and subfolder', async (t) => {
  const base = await makeTree(t, { 'shop/.git/HEAD': 'ref: refs/heads/feat/cart\n', 'shop/packages/web/package.json': '{}' });
  const project = await findProject(path.join(base, 'shop/packages/web'));
  assert.equal(project.root, path.join(base, 'shop'));
  assert.deepEqual([project.branch, project.sub, project.worktree], ['feat/cart', 'packages/web', false]);
});

test('resolves a worktree to its main repository', async (t) => {
  const base = await makeTree(t, {
    'shop/.git/HEAD': 'ref: refs/heads/main\n',
    'shop/.git/worktrees/w1/HEAD': '060cc4b1234567890\n',
    'w1/.git': 'gitdir: BASE/shop/.git/worktrees/w1\n',
  });
  const project = await findProject(path.join(base, 'w1'));
  assert.equal(project.root, path.join(base, 'shop'));
  assert.deepEqual([project.branch, project.worktree], ['커밋 060cc4b', true]);
});

test('falls back to the nearest project file', async (t) => {
  const base = await makeTree(t, { 'api/pyproject.toml': '', 'api/src/main.py': '' });
  const project = await findProject(path.join(base, 'api/src'));
  assert.deepEqual([project.root, project.sub, project.branch], [path.join(base, 'api'), 'src', null]);
});
