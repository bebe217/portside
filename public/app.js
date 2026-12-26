import {
  APP_EXPOSED, NO_MATCH, containerStatus, filterContainers, filterServers, groupApps, isStopped, localUrl, megabytes,
  serverName, serverPlace, serverWarnings, sharedPorts, since, totals,
} from '/labels.mjs';

const REFRESH_MS = 3000;
// macOS hands out ports from here up at random, so those rarely clash with a dev server.
const FIRST_RANDOM_PORT = 49152;
const ICON_MORE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>';
const ICON_STOP = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2v5.5M4.6 4.2a5 5 0 1 0 6.8 0"/></svg>';

const $ = (id) => document.getElementById(id);
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

let data = null;
const opened = new Set(); // Keys of unfolded rows and lists.

// Building blocks

const panel = (body, title = '', note = '') => {
  const head = title && `<div class="panel-head"><h3>${esc(title)}</h3>${note && `<span class="quiet">${esc(note)}</span>`}</div>`;
  return `<div class="panel">${head}${body}</div>`;
};
const list = (items, row) => `<ul>${items.map(row).join('')}</ul>`;
const empty = (text) => `<p class="empty">${esc(text)}</p>`;
const fold = (key, label, body, forceOpen) => `<details ${forceOpen || opened.has(key) ? 'open' : ''}><summary data-key="${key}" data-fold="${key}">${label}</summary>${body}</details>`;
const portLink = (key, port) => `<a class="port" data-key="${key}" href="${localUrl(port)}" target="_blank" rel="noreferrer" aria-label="${port}번 포트 열기">${port}</a>`;
const stopButton = (key, label, target) => `<button class="icon stop" type="button" data-key="x${key}" ${target} aria-label="${esc(label)} 끄기" title="끄기">${ICON_STOP}</button>`;

// Rows

function serverDetail(server, key) {
  const { dir, command, pid, port } = server;
  return `<div class="detail"><dl><dt>폴더</dt><dd>${esc(dir)}</dd><dt>명령</dt><dd>${esc(command)}</dd><dt>PID</dt><dd>${pid}</dd></dl>
    <div class="detail-actions"><button type="button" data-key="u${key}" data-copy="${localUrl(port)}" data-what="주소">주소 복사</button><button type="button" data-key="f${key}" data-copy="${esc(dir)}" data-what="폴더 경로">폴더 경로 복사</button></div></div>`;
}

function serverRow(server) {
  const { pid, port, uptime } = server;
  const key = `${pid}-${port}`;
  const open = opened.has(key);
  const fresh = uptime != null && uptime < 60;
  return `<li class="server"><span class="dot ${server.orphan ? 'warn' : 'ok'}"></span>
    ${portLink(`s${key}`, port)}
    <div class="place"><div class="name">${esc(server.self ? '이 대시보드' : serverName(server))}</div>
      <div class="quiet">${esc(serverPlace(server))}</div>${serverWarnings(server).map((text) => `<div class="warning">${text}</div>`).join('')}</div>
    <div class="fact uptime ${fresh ? 'fresh' : ''}">${since(uptime)}</div>
    <div class="fact memory">${megabytes(server.memory)}</div>
    <div class="tools"><button class="icon" type="button" data-key="m${key}" data-more="${key}" aria-expanded="${open}" aria-label="${port}번 서버 자세히" title="${open ? '접기' : '자세히'}">${ICON_MORE}</button>${server.self ? '' : stopButton(key, `${port}번 서버`, `data-stop="server" data-pid="${pid}" data-port="${port}"`)}</div>
    ${open ? serverDetail(server, key) : ''}
  </li>`;
}

function containerRow(container) {
  const { id, name, service, image, status } = container;
  const { text, level } = containerStatus(container);
  const ports = container.ports.map(({ port, target, protocol }) => {
    const tcp = protocol === 'tcp';
    return `<span class="mapping">${tcp ? portLink(`d${id}-${port}`, port) : port} <span class="quiet">내부 ${target}${tcp ? '' : ` ${esc(protocol)}`}</span></span>`;
  }).join('');
  return `<li class="container"><span class="dot ${level}"></span>
    <div><div><span class="name">${esc(service ?? name)}</span> <span class="${level === 'warn' ? 'warning' : 'quiet'}">${esc(text)}</span></div>
      <div class="quiet">${esc(image)}</div><div class="quiet">${esc(status)}</div>${ports}</div>
    ${isStopped(container) ? '' : stopButton(id, `${name} 컨테이너`, `data-stop="container" data-id="${id}"`)}</li>`;
}

const appRow = ({ name, ports, exposed }) => `<li class="app"><div>${esc(name)}${exposed ? `<div class="quiet">${APP_EXPOSED}</div>` : ''}</div><span class="numbers">${ports.join(', ')}</span></li>`;

// Sections

function statsHtml() {
  const { servers, running, stopped, memory, attention } = totals(data);
  const { error } = data.docker;
  const cell = (label, value, note = '', className = '') => `<div class="stat ${className}"><dt>${label}</dt><dd>${value}${note && `<small>${note}</small>`}</dd></div>`;
  return cell('프로젝트 서버', servers)
    + (error ? cell('실행 중인 컨테이너', '–', '연결 안 됨') : cell('실행 중인 컨테이너', running, stopped ? `꺼짐 ${stopped}` : ''))
    + cell('서버 메모리', memory)
    + cell('확인 필요', attention, '', attention ? 'attention' : '');
}

function projectsHtml(query) {
  const isOwn = (project) => project.ports.some((server) => server.self);
  return data.projects
    .map((project) => ({ ...project, ports: filterServers(project, query) }))
    .filter((project) => project.ports.length)
    .sort((a, b) => isOwn(a) - isOwn(b)) // The dashboard's own project goes last.
    .map((project) => panel(list(project.ports, serverRow), project.name, project.root)).join('')
    || panel(empty(query ? NO_MATCH : '프로젝트에서 띄운 서버가 없어요. 개발 서버를 켜면 자동으로 나타나요.'));
}

function dockerHtml(query) {
  if (data.docker.error) return panel(empty(data.docker.error));
  const containers = filterContainers(data, query);
  if (!containers.length) return panel(empty(query ? NO_MATCH : '도커 컨테이너가 없어요.'));

  const stopped = containers.filter(isStopped);
  const groups = new Map();
  for (const container of containers.filter((c) => !isStopped(c))) {
    groups.set(container.compose, [...(groups.get(container.compose) ?? []), container]);
  }
  // Compose projects by name, then containers that belong to none.
  const active = [...groups]
    .sort(([a], [b]) => (a === null) - (b === null) || String(a).localeCompare(String(b)))
    .map(([compose, members]) => panel(list(members, containerRow), compose ?? '')).join('');
  if (!stopped.length) return active;
  const stoppedList = fold('stopped', `꺼진 컨테이너 ${stopped.length}개`, list(stopped, containerRow), query);
  return active + panel((active || query ? '' : empty('실행 중인 컨테이너가 없어요.')) + stoppedList);
}

function appsHtml(query) {
  const apps = groupApps(data, query);
  if (!apps.length) return panel(empty(query ? NO_MATCH : '포트를 쓰는 앱이 없어요.'));
  const isRandom = (app) => app.ports.every((port) => port >= FIRST_RANDOM_PORT);
  const fixed = apps.filter((app) => !isRandom(app));
  const random = apps.filter(isRandom);
  return panel((fixed.length ? list(fixed, appRow) : '')
    + (random.length ? fold('random', `임시 포트를 쓰는 앱 ${random.length}개`, list(random, appRow), query) : ''));
}

// Writing only on change keeps focus and text selection intact between refreshes.
const painted = new Map();
function paint(id, html) {
  if (painted.get(id) === html) return;
  const element = $(id);
  const focused = element.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  element.innerHTML = html;
  painted.set(id, html);
  if (focused) element.querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus();
}

function render() {
  if (!data) return;
  const query = $('search').value.trim();
  paint('stats', statsHtml());
  paint('projects', projectsHtml(query));
  paint('docker', dockerHtml(query));
  paint('apps', appsHtml(query));
}

// Refreshing

function showState(text, bad = false) {
  if ($('state').textContent !== text) $('state').textContent = text;
  $('state').className = bad ? 'bad' : '';
}

async function refresh() {
  if (document.hidden) return;
  try {
    const response = await fetch('/api/status', { signal: AbortSignal.timeout(12000) });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error);
    data = body;
    render();
    showState('3초마다 새로 고쳐요');
  } catch (error) {
    const disconnected = error instanceof TypeError || error.name === 'TimeoutError';
    showState(disconnected ? '대시보드 서버와 연결이 끊겼어요. 터미널에서 ports web으로 다시 켜 주세요.' : error.message, true);
  }
}

async function loop() {
  await refresh();
  setTimeout(loop, REFRESH_MS);
}

let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').textContent = ''; }, 3000);
}

// Stopping

let target = null; // What the open dialog is about: { request, done }.
let stopping = false;

function describeServer(pid, port) {
  const project = data.projects.find((candidate) => candidate.ports.some((s) => s.pid === pid && s.port === port));
  const server = project?.ports.find((s) => s.pid === pid && s.port === port);
  if (!server) return null;
  const shared = sharedPorts(data, server);
  return {
    request: { kind: 'server', pid, port, dir: server.dir },
    title: `${port}번 서버를 끌까요?`,
    lines: [
      [project.name, server.branch].filter(Boolean).join(', '),
      server.dir,
      ...(shared.length ? [`같은 프로세스가 쓰는 ${shared.join(', ')}번 포트도 함께 꺼져요.`] : []),
    ],
    done: `${port}번 서버를 껐어요`,
  };
}

function describeContainer(id) {
  const container = data.docker.containers.find((c) => c.id === id);
  if (!container) return null;
  return {
    request: { kind: 'container', id },
    title: `${container.name} 컨테이너를 끌까요?`,
    lines: [container.image, '컨테이너는 지워지지 않고 꺼지기만 해요. 자동 삭제(--rm)로 만든 컨테이너는 꺼지면서 지워져요.'],
    done: '컨테이너를 껐어요',
  };
}

function askToStop({ stop, pid, port, id }) {
  target = stop === 'server' ? describeServer(Number(pid), Number(port)) : describeContainer(id);
  if (!target) return;
  $('dialog-title').textContent = target.title;
  $('dialog-body').innerHTML = target.lines.map((line) => `<p>${esc(line)}</p>`).join('');
  $('stop-error').textContent = '';
  $('dialog').showModal();
}

function setStopping(value) {
  stopping = value;
  $('confirm').disabled = value;
  $('cancel').disabled = value;
  $('confirm').textContent = value ? '끄는 중' : '끄기';
}

async function confirmStop() {
  $('stop-error').textContent = '';
  setStopping(true);
  try {
    const response = await fetch('/api/stop', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(target.request),
    });
    if (!response.ok) throw new Error((await response.json()).error);
    await refresh();
    $('dialog').close();
    toast(target.done);
  } catch (error) {
    $('stop-error').textContent = error instanceof TypeError ? '대시보드 서버와 연결이 끊겨서 끄지 못했어요.' : error.message;
  } finally {
    setStopping(false);
  }
}

// Events

async function copyText({ copy, what }) {
  try {
    await navigator.clipboard.writeText(copy);
    toast(`${what}를 복사했어요`);
  } catch {
    toast(`${what}를 복사하지 못했어요`);
  }
}

document.addEventListener('click', (event) => {
  const element = event.target.closest('[data-stop], [data-more], [data-copy], [data-fold]');
  if (!element) return;
  const { stop, copy, more, fold: list } = element.dataset;
  if (stop) askToStop(element.dataset);
  else if (copy) copyText(element.dataset);
  else if (more) {
    if (!opened.delete(more)) opened.add(more);
    render();
  } else if (element.parentElement.open) opened.delete(list); // The browser toggles <details> itself; only remember it.
  else opened.add(list);
});

document.addEventListener('keydown', (event) => {
  const search = $('search');
  const plainKey = !event.metaKey && !event.ctrlKey && !event.altKey;
  if (event.key === '/' && plainKey && !$('dialog').open && document.activeElement !== search) {
    event.preventDefault();
    search.focus();
  } else if (event.key === 'Escape' && document.activeElement === search) {
    search.value = '';
    render();
  }
});

$('search').addEventListener('input', render);
$('cancel').addEventListener('click', () => $('dialog').close());
$('confirm').addEventListener('click', confirmStop);
$('dialog').addEventListener('cancel', (event) => { if (stopping) event.preventDefault(); });
document.addEventListener('visibilitychange', refresh);
loop();
