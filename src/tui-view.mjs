// Pure rendering for the terminal view: collected data in, lines of text out.

import {
  APP_EXPOSED, containerStatus, filterContainers, filterServers, groupApps, isStopped, localUrl, megabytes,
  serverName, serverPlace, serverWarnings, sharedPorts, since, totals,
} from './labels.mjs';
import { blue, bold, clean, dim, fit, green, inverse, textWidth, visibleWidth, wrap, yellow } from './tui-text.mjs';

const WARNING = '주의';

function serverItem(data, server) {
  const { pid, port, dir } = server;
  const shared = sharedPorts(data, server);
  return {
    key: `s${pid}-${port}`,
    level: server.orphan ? 'warn' : 'ok',
    port: String(port),
    name: serverName(server),
    place: serverPlace(server),
    facts: [since(server.uptime), megabytes(server.memory)],
    url: localUrl(port),
    stop: { kind: 'server', pid, port, dir },
    question: `${port}번 서버를 끌까요?${shared.length ? ` ${shared.join(', ')}번 포트도 함께 꺼져요.` : ''}`,
    done: `${port}번 서버를 껐어요.`,
    details: [
      ['폴더', dir], ['명령', server.command], ['PID', String(pid)],
      ...serverWarnings(server).map((warning) => [WARNING, warning]),
    ],
  };
}

function containerItem(container) {
  const { id, name, image, ports, compose } = container;
  const { text, level } = containerStatus(container);
  const web = ports.find((p) => p.protocol === 'tcp');
  return {
    key: `c${id}`,
    level,
    port: ports.length ? firstPort(ports.map((p) => p.port)) : '-',
    name,
    place: image,
    facts: [text, ''],
    url: web ? localUrl(web.port) : null,
    stop: isStopped(container) ? null : { kind: 'container', id },
    question: `${name} 컨테이너를 끌까요? --rm으로 만든 컨테이너는 꺼지면서 지워져요.`,
    done: `${name} 컨테이너를 껐어요.`,
    details: [
      ['이미지', image], ['상태', container.status],
      ...(compose ? [['프로젝트', compose]] : []),
      ...(ports.length ? [['포트', ports.map((p) => `${p.port} (내부 ${p.target}/${p.protocol})`).join(', ')]] : []),
    ],
  };
}

function appItem({ name, ports, pids, exposed }) {
  return {
    key: `a${name}`,
    level: 'off',
    port: firstPort(ports),
    name,
    place: ports.length > 1 ? ports.join(', ') : '',
    facts: ['', ''],
    url: null,
    stop: null,
    details: [['포트', ports.join(', ')], ['PID', pids.join(', ')], ...(exposed ? [[WARNING, APP_EXPOSED]] : [])],
  };
}

const firstPort = (ports) => `${ports[0]}${ports.length > 1 ? '+' : ''}`;

/** Turns collected data into sections of selectable items, filtered by the search text. */
export function buildSections(data, search = '') {
  const query = search.trim();
  const { error } = data.docker;
  const containers = filterContainers(data, query)
    .sort((a, b) => isStopped(a) - isStopped(b) || (a.compose ?? '').localeCompare(b.compose ?? ''));
  return [
    ...data.projects.map((project) => ({
      title: project.name,
      note: project.root,
      items: filterServers(project, query).map((server) => serverItem(data, server)),
    })),
    {
      title: '도커 컨테이너',
      note: error ?? '',
      empty: error || query ? '' : '컨테이너가 없어요.',
      items: containers.map(containerItem),
    },
    { title: '앱과 시스템', note: '', items: groupApps(data, query).map(appItem) },
  ].filter((section) => section.items.length || section.empty || (section.note && !query));
}

export function summary(data) {
  const { servers, running, memory, attention } = totals(data);
  return `서버 ${servers}개   컨테이너 ${data.docker.error ? '연결 안 됨' : `${running}개`}   메모리 ${memory}   확인 필요 ${attention}개`;
}

function itemLine(item, width, selected) {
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
    lines.push('', dim(label), ...wrap(value, width).map((line) => (label === WARNING ? yellow(line) : line)));
  }
  return lines;
}

/** Puts the pane to the right of the list, padding coloured lines by their visible width. */
export function beside(left, right, leftWidth) {
  return left.map((line, i) => {
    const padding = ' '.repeat(Math.max(0, leftWidth - visibleWidth(line)));
    return `${line}${padding} ${dim('│')} ${right[i] ?? ''}`;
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
