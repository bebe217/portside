import test from 'node:test';
import assert from 'node:assert/strict';
import { fit, textWidth, visibleWidth, wrap } from '../src/tui-text.mjs';
import { beside, buildSections, detailPane, layout } from '../src/tui-view.mjs';

const server = (over) => ({ pid: 10, port: 3000, command: 'node server.js', dir: '~/shop', sub: '', branch: 'main', worktree: false, orphan: false, exposed: false, uptime: 90, memory: 1048576, ...over });
const data = {
  projects: [{ name: 'shop', root: '~/shop', ports: [server({ pid: 12, port: 3002, orphan: true }), server(), server({ port: 3001 })] }],
  apps: [{ pid: 5, port: 5000, appName: 'AirPlay', exposed: true }],
  docker: { error: null, containers: [
    { id: 'b', name: 'old', image: 'redis', state: 'exited', status: 'Exited', ports: [], compose: null, service: null },
    { id: 'a', name: 'db', image: 'postgres', state: 'running', status: 'Up', ports: [{ port: 5433, target: 5432, protocol: 'tcp' }], compose: null, service: null },
  ] },
};
const plain = (line) => line.replace(/\x1b\[[0-9;]*m/g, '');

test('fits Korean text to exact terminal columns', () => {
  assert.equal(textWidth('포트 1'), 6);
  for (const width of [1, 4, 5, 9, 20]) assert.equal(textWidth(fit('지금 떠 있는 포트', width)), width);
});

test('drops escape codes hidden in process names', () => {
  assert.equal(fit('a\x1b[2Jb\n', 6), 'a[2Jb ');
});

test('orders items and only offers stopping where it is allowed', () => {
  const [shop, docker, apps] = buildSections(data);
  assert.deepEqual(shop.items.map((i) => i.port), ['3000', '3001', '3002']);
  assert.match(shop.items[0].question, /3001번 포트도 함께/);
  assert.deepEqual(docker.items.map((i) => [i.name, Boolean(i.stop)]), [['db', true], ['old', false]]);
  assert.equal(apps.items[0].stop, null);
});

test('filters by search text', () => {
  assert.deepEqual(buildSections(data, 'postgres').map((s) => s.items.map((i) => i.name)), [['db']]);
  assert.deepEqual(buildSections(data, 'nothing-here'), []);
});

test('wraps long values without losing text', () => {
  const path = '~/shop/.claude/worktrees/add-checkout-flow-1a2b3c';
  for (const width of [2, 7, 20, 60]) {
    const lines = wrap(path, width);
    assert.equal(lines.join(''), path);
    assert.ok(lines.every((line) => textWidth(line) <= width));
  }
  assert.deepEqual(wrap('서버만 남아 있어요', 11), ['서버만 남아', '있어요']);
});

test('keeps the pane aligned beside the list', () => {
  const sections = buildSections(data);
  const { lines } = layout(sections, { width: 50, selected: 's10-3000' });
  const pane = detailPane(sections[0].items[0], 30);
  assert.ok(pane.map(plain).includes('http://localhost:3000'));
  for (const line of beside(lines, pane, 50)) {
    assert.equal(textWidth(plain(line).split('│')[0]), 51);
    assert.ok(visibleWidth(line) <= 83);
  }
});

test('no line is wider than the terminal', () => {
  for (const width of [30, 40, 49, 50, 75, 76, 120]) {
    const { lines } = layout(buildSections(data), { width, selected: 's10-3000', expanded: true });
    for (const line of lines) assert.ok(visibleWidth(line) <= width, `${width}: ${plain(line)}`);
  }
});
