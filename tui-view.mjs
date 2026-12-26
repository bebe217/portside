// Pure rendering helpers for the terminal view: data in, lines of text out.

const color = (code) => (text) => (process.env.NO_COLOR ? text : `\x1b[${code}m${text}\x1b[0m`);
export const bold = color('1');
export const dim = color('2');
const blue = color('34');
const green = color('32');
const yellow = color('33');
export const inverse = (text) => `\x1b[7m${text}\x1b[0m`;

/** Removes control characters, so a process name cannot send escape codes to the terminal. */
export const clean = (value) => String(value ?? '').normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '');

function charWidth(char) {
  const code = char.codePointAt(0);
  if ((code >= 0x300 && code <= 0x36f) || (code >= 0x1160 && code <= 0x11ff) || (code >= 0xfe00 && code <= 0xfe0f)) return 0;
  return (code >= 0x1100 && code <= 0x115f) || (code >= 0x2e80 && code <= 0xa4cf) || (code >= 0xac00 && code <= 0xd7a3)
    || (code >= 0xf900 && code <= 0xfaff) || (code >= 0xfe30 && code <= 0xfe6f) || (code >= 0xff00 && code <= 0xff60)
    || (code >= 0xffe0 && code <= 0xffe6) || (code >= 0x1f300 && code <= 0x1faff) || (code >= 0x20000 && code <= 0x3fffd) ? 2 : 1;
}
export const textWidth = (text) => [...text].reduce((total, char) => total + charWidth(char), 0);

/** Cuts or pads plain text to an exact number of terminal columns; Korean letters take two. */
export function fit(text, width, align = 'left') {
  let result = clean(text);
  if (width <= 0) return '';
  if (textWidth(result) > width) {
    let used = 0;
    let cut = '';
    for (const char of result) {
      if (used + charWidth(char) > width - 1) break;
      cut += char;
      used += charWidth(char);
    }
    result = `${cut}…`;
  }
  const padding = ' '.repeat(width - textWidth(result));
  return align === 'right' ? padding + result : result + padding;
}

/** Breaks plain text into lines of at most `width` columns, at spaces or slashes where possible. */
export function wrap(text, width) {
  const lines = [];
  let line = '';
  for (const word of clean(text).match(/[^ /]*[ /]?/g).filter(Boolean)) {
    if (textWidth(line + word.trimEnd()) <= width) { line += word; continue; }
    if (line) lines.push(line.trimEnd());
    line = '';
    for (const char of word) {
      if (textWidth(line + char) > width) { lines.push(line); line = ''; }
      line += char;
    }
  }
  if (line.trimEnd() || !lines.length) lines.push(line.trimEnd());
  return lines;
}

export function since(seconds) {
  if (seconds == null) return '';
  if (seconds < 60) return '방금 켜짐';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}분째`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}시간째`;
  return `${Math.floor(seconds / 86400)}일째`;
}
const megabytes = (bytes) => (bytes == null ? '' : `${Math.round(bytes / 1048576)}MB`);
const isStopped = (c) => c.state === 'exited' || c.state === 'created';
const trouble = (c) => (c.state === 'restarting' ? '재시작 반복 중' : c.state === 'dead' ? '비정상 종료' : /unhealthy/.test(c.status) ? '상태 점검 실패' : '');
const programName = (p) => p.command.split(' ')[0].split('/').pop();

function placeName(p) {
  const kind = p.dir.includes('/.claude/worktrees/') ? 'Claude 워크트리'
    : p.dir.includes('/.codex/worktrees/') ? 'Codex 워크트리'
    : p.worktree ? '워크트리' : p.branch ? '원본 폴더' : programName(p);
  return p.sub ? `${kind}, ${p.sub}` : kind;
}

/** Turns collected data into sections of selectable items, filtered by the search text. */
export function buildSections(data, search = '') {
  const query = search.trim().toLowerCase();
  const matches = (...values) => values.join(' ').toLowerCase().includes(query);
  const servers = data.projects.flatMap((g) => g.ports);
  const rank = (p) => (p.orphan ? 2 : p.worktree ? 1 : 0);
  const sections = data.projects.map((group) => ({
    title: group.name,
    note: group.root,
    items: group.ports
      .filter((p) => matches(group.name, p.port, p.dir, p.branch, p.command, p.pid))
      .sort((a, b) => rank(a) - rank(b) || a.port - b.port)
      .map((p) => {
        const shared = [...servers, ...data.apps].filter((o) => o.pid === p.pid && o.port !== p.port).map((o) => o.port);
        return {
          key: `s${p.pid}-${p.port}`,
          level: p.orphan ? 'warn' : 'ok',
          port: String(p.port),
          name: p.orphan ? '소스가 없는 폴더' : p.branch ?? (p.sub || programName(p)),
          place: placeName(p),
          facts: [since(p.uptime), megabytes(p.memory)],
          url: `http://localhost:${p.port}`,
          stop: { kind: 'server', pid: p.pid, port: p.port, dir: p.dir },
          question: `${p.port}번 서버를 끌까요?${shared.length ? ` ${shared.join(', ')}번 포트도 함께 꺼져요.` : ''}`,
          done: `${p.port}번 서버를 껐어요.`,
          details: [
            ['폴더', p.dir], ['명령', p.command], ['PID', String(p.pid)],
            ...(p.orphan ? [['주의', '소스는 지워졌는데 서버만 남아 있는 것 같아요']] : []),
            ...(p.exposed ? [['주의', '같은 네트워크의 다른 기기에서도 접속할 수 있어요']] : []),
          ],
        };
      }),
  }));

  const containers = data.docker.containers
    .filter((c) => matches(c.name, c.image, c.compose, c.service, c.state, ...c.ports.map((p) => p.port)))
    .sort((a, b) => isStopped(a) - isStopped(b) || String(a.compose ?? '').localeCompare(b.compose ?? '') || a.name.localeCompare(b.name));
  sections.push({
    title: '도커 컨테이너',
    note: data.docker.error ?? '',
    empty: data.docker.error || query ? '' : '컨테이너가 없어요.',
    items: containers.map((c) => {
      const open = c.ports.find((p) => p.protocol === 'tcp');
      return {
        key: `c${c.id}`,
        level: trouble(c) ? 'warn' : c.state === 'running' ? 'ok' : 'off',
        port: c.ports.length ? `${c.ports[0].port}${c.ports.length > 1 ? '+' : ''}` : '-',
        name: c.name,
        place: c.image,
        facts: [trouble(c) || (({ running: '실행 중', paused: '일시 정지', created: '시작 전', exited: '꺼짐' })[c.state] ?? c.state), ''],
        url: open ? `http://localhost:${open.port}` : null,
        stop: isStopped(c) ? null : { kind: 'container', id: c.id },
        question: `${c.name} 컨테이너를 끌까요? --rm으로 만든 컨테이너는 꺼지면서 지워져요.`,
        done: `${c.name} 컨테이너를 껐어요.`,
        details: [
          ['이미지', c.image], ['상태', c.status],
          ...(c.compose ? [['프로젝트', c.compose]] : []),
          ...(c.ports.length ? [['포트', c.ports.map((p) => `${p.port} (내부 ${p.target}/${p.protocol})`).join(', ')]] : []),
        ],
      };
    }),
  });

  const apps = new Map();
  for (const a of data.apps.filter((a) => matches(a.appName, a.port, a.pid))) {
    const entry = apps.get(a.appName) ?? { ports: [], pids: new Set(), exposed: false };
    entry.ports.push(a.port);
    entry.pids.add(a.pid);
    entry.exposed ||= a.exposed;
    apps.set(a.appName, entry);
  }
  sections.push({
    title: '앱과 시스템',
    note: '',
    items: [...apps].map(([name, a]) => ({
      key: `a${name}`,
      level: 'off',
      port: `${a.ports[0]}${a.ports.length > 1 ? '+' : ''}`,
      name,
      place: a.ports.length > 1 ? a.ports.join(', ') : '',
      facts: ['', ''],
      url: null,
      stop: null,
      details: [['포트', a.ports.join(', ')], ['PID', [...a.pids].join(', ')], ...(a.exposed ? [['주의', '같은 네트워크에 열려 있어요']] : [])],
    })),
  });
  return sections.filter((section) => section.items.length || section.empty || (section.note && !query));
}

export function summary(data) {
  const servers = data.projects.flatMap((g) => g.ports);
  const total = [...new Map(servers.map((p) => [p.pid, p.memory ?? 0])).values()].reduce((sum, n) => sum + n, 0);
  const attention = servers.filter((p) => p.orphan).length + data.docker.containers.filter(trouble).length;
  const running = data.docker.error ? '연결 안 됨' : `${data.docker.containers.filter((c) => c.state === 'running').length}개`;
  return `서버 ${servers.length}개   컨테이너 ${running}   메모리 ${megabytes(total)}   확인 필요 ${attention}개`;
}

export function itemLine(item, width, selected) {
  const showPlace = width >= 76;
  const placeWidth = showPlace ? Math.min(32, Math.floor(width * 0.28)) : 0;
  const memoryWidth = width >= 50 ? 8 : 0;
  const nameWidth = Math.max(1, width - 2 - 2 - 7 - (showPlace ? placeWidth + 1 : 0) - 15 - memoryWidth - 1);
  const port = fit(item.port, 7);
  const name = fit(item.name, nameWidth);
  const place = showPlace ? ` ${fit(item.place, placeWidth)}` : '';
  const facts = fit(item.facts[0], 15, 'right') + fit(item.facts[1], memoryWidth, 'right');
  const dot = item.level === 'off' ? '○' : item.level === 'warn' ? '!' : '●';
  // One plain string while selected, because inner colours would end the highlight early.
  if (selected) return inverse(fit(`  ${dot} ${port}${name}${place}${facts} `, width));
  const paintDot = { ok: green, warn: yellow, off: dim }[item.level];
  return `  ${paintDot(dot)} ${item.url ? blue(port) : port}${item.level === 'warn' ? yellow(name) : name}${dim(place + facts)} `;
}

/** Everything about one item, for the pane beside the list. */
export function detailPane(item, width) {
  if (!item) return [];
  const known = item.details.map(([, value]) => value);
  const meta = [item.place, ...item.facts].filter((value) => value && !known.includes(value)).join(', ');
  const lines = wrap(item.name, width).map(bold);
  if (meta) lines.push(...wrap(meta, width).map(dim));
  for (const [label, value] of [...(item.url ? [['주소', item.url]] : []), ...item.details]) {
    lines.push('', dim(label), ...wrap(value, width).map((line) => (label === '주의' ? yellow(line) : line)));
  }
  return lines;
}

/** Puts the pane to the right of the list, padding coloured lines by their visible width. */
export function beside(left, right, leftWidth) {
  return left.map((line, i) => {
    const visible = textWidth(line.replace(/\x1b\[[0-9;]*m/g, ''));
    return `${line}${' '.repeat(Math.max(0, leftWidth - visible))} ${dim('│')} ${right[i] ?? ''}`;
  });
}

/** Lays the sections out as lines and reports where the selected item landed. */
export function layout(sections, { width, selected = null, expanded = false }) {
  const lines = [];
  let from = 0;
  let to = 0;
  for (const section of sections) {
    if (lines.length) lines.push('');
    const title = fit(section.title, Math.min(textWidth(clean(section.title)), width));
    lines.push(`${bold(title)}${dim(fit(section.note ? `  ${section.note}` : '', width - textWidth(title)))}`);
    if (!section.items.length && section.empty) lines.push(dim(fit(`  ${section.empty}`, width)));
    for (const item of section.items) {
      const isSelected = item.key === selected;
      if (isSelected) from = section.items[0] === item ? lines.length - 1 : lines.length;
      lines.push(itemLine(item, width, isSelected));
      if (isSelected && expanded) for (const [label, value] of item.details) lines.push(`    ${dim(fit(label, 9))}${fit(value, width - 13)}`);
      if (isSelected) to = lines.length - 1;
    }
  }
  return { lines, from, to };
}
