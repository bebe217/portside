import test from 'node:test';
import assert from 'node:assert/strict';
import { isDesktopApp, parseContainerPorts, parseElapsed, parseListeners } from '../src/collect.mjs';

test('merges IPv4 and IPv6 listeners and detects exposure', () => {
  const rows = parseListeners('p10\ncnode\nf1\nn127.0.0.1:3000\nf2\nn[::1]:3000\np11\ncCode\\x20Helper\nf3\nn*:5000\n');
  assert.deepEqual(rows, [
    { pid: 10, name: 'node', port: 3000, exposed: false },
    { pid: 11, name: 'Code Helper', port: 5000, exposed: true },
  ]);
});

test('parses ps elapsed times', () => {
  assert.equal(parseElapsed('00:38'), 38);
  assert.equal(parseElapsed('01:38:26'), 5906);
  assert.equal(parseElapsed('01-09:30:08'), 120608);
});

test('parses published container ports, duplicates and ranges', () => {
  assert.deepEqual(parseContainerPorts('0.0.0.0:5433->5432/tcp, [::]:5433->5432/tcp, 6379/tcp'), [
    { port: 5433, target: 5432, protocol: 'tcp', exposed: true },
  ]);
  assert.deepEqual(parseContainerPorts('127.0.0.1:8000-8001->9000-9001/tcp').map((p) => [p.port, p.target, p.exposed]), [[8000, 9000, false], [8001, 9001, false]]);
  assert.deepEqual(parseContainerPorts(''), []);
});

test('separates desktop apps from project servers', () => {
  assert.equal(isDesktopApp('/Applications/Blender.app/Contents/MacOS/Blender'), true);
  assert.equal(isDesktopApp('/opt/homebrew/Frameworks/Python.framework/Versions/3.13/Resources/Python.app/Contents/MacOS/Python -m http.server'), false);
  assert.equal(isDesktopApp('next-server (v16.5.3)'), false);
});
