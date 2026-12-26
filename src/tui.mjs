import { execFile } from 'node:child_process';
import { emitKeypressEvents } from 'node:readline';
import { collect } from './collect.mjs';
import { NO_MATCH } from './labels.mjs';
import { stop } from './stop.mjs';
import { bold, clean, dim, fit, inverse, textWidth } from './tui-text.mjs';
import { beside, buildSections, detailPane, layout, summary } from './tui-view.mjs';

const { stdin, stdout } = process;

// Piped output gets one plain listing, so `ports | grep 3000` works.
if (!stdin.isTTY || !stdout.isTTY) {
  process.env.NO_COLOR = '1';
  const data = await collect();
  console.log([summary(data), '', ...layout(buildSections(data), { width: 100 }).lines].map((line) => line.trimEnd()).join('\n'));
  process.exit(0);
}

// The same physical keys while the Korean input source is on.
const HANGUL_KEYS = { ㅂ: 'q', ㅓ: 'j', ㅏ: 'k', ㅐ: 'o', ㅇ: 'd', ㅌ: 'x', ㄱ: 'r', ㅛ: 'y' };
const HELP = '↑↓ 이동   Enter 열기   d 상세   x 끄기   / 찾기   q 나가기';

const state = { data: null, selected: null, pane: true, expanded: false, search: '', mode: 'list', target: null, message: '', offset: 0 };
let messageTimer;
let refreshTimer;

// Wide windows show details beside the list; narrow ones unfold them under the item.
const PANE_MIN_WIDTH = 90;
const screenWidth = () => Math.max(30, stdout.columns ?? 80);
const currentSections = () => (state.data ? buildSections(state.data, state.search) : []);
const currentItems = () => currentSections().flatMap((section) => section.items);

function draw() {
  const width = screenWidth();
  const height = Math.max(6, stdout.rows ?? 24);
  const sections = currentSections();
  const wide = width >= PANE_MIN_WIDTH;
  const paneWidth = wide && state.pane && state.data ? Math.min(56, Math.floor(width * 0.38)) : 0;
  const listWidth = paneWidth ? width - paneWidth - 3 : width;
  const { lines, from, to } = layout(sections, { width: listWidth, selected: state.selected, expanded: !wide && state.expanded });
  if (!state.data) lines.push(state.message ? '' : '불러오는 중이에요.');
  else if (!sections.length) lines.push(dim(fit(NO_MATCH, listWidth)));

  const room = height - 4;
  if (to >= state.offset + room) state.offset = to - room + 1;
  if (from < state.offset) state.offset = from;
  state.offset = Math.max(0, Math.min(state.offset, lines.length - room));
  let body = lines.slice(state.offset, state.offset + room);
  while (body.length < room) body.push('');
  if (paneWidth) {
    const item = sections.flatMap((section) => section.items).find((candidate) => candidate.key === state.selected);
    let pane = detailPane(item, paneWidth);
    if (pane.length > room) pane = pane.filter(Boolean); // Short windows drop the spacing first.
    body = beside(body, pane, listWidth);
  }

  const title = '지금 떠 있는 포트';
  const header = bold(title) + dim(fit(state.data ? `   ${summary(state.data)}` : '', width - textWidth(title)));
  let footer;
  if (state.mode === 'confirm') footer = inverse(fit(` y 끄기, 다른 키 취소   ${state.target.question}`, width));
  else if (state.mode === 'stopping') footer = fit('끄는 중이에요.', width);
  else if (state.mode === 'search') footer = fit(`찾기: ${state.search}▏  Enter 확인, Esc 지우기`, width);
  else if (state.message) footer = fit(state.message, width);
  else footer = dim(fit(state.search ? `찾기: ${state.search} (Esc 지우기)   ${HELP}` : HELP, width));
  stdout.write(`\x1b[H${[header, '', ...body, '', footer].map((line) => `${line}\x1b[K`).join('\r\n')}`);
}

function say(message) {
  state.message = clean(message);
  clearTimeout(messageTimer);
  messageTimer = setTimeout(() => { state.message = ''; draw(); }, 5000);
  draw();
}

/** Keeps the cursor on the same item, or on its neighbour when that item is gone. */
function keepSelection(previousItems) {
  const items = currentItems();
  if (items.some((item) => item.key === state.selected)) return;
  const index = Math.max(0, previousItems.findIndex((item) => item.key === state.selected));
  state.selected = items[Math.min(index, items.length - 1)]?.key ?? null;
}

async function refresh() {
  clearTimeout(refreshTimer);
  try {
    const data = await collect();
    const previous = currentItems();
    state.data = data;
    keepSelection(previous);
    draw();
  } catch (error) {
    say(error.message);
  }
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(refresh, 3000);
}

function move(step) {
  const items = currentItems();
  if (!items.length) return;
  const index = items.findIndex((item) => item.key === state.selected);
  state.selected = items[Math.max(0, Math.min(items.length - 1, index + step))].key;
}

function setSearch(text) {
  const previous = currentItems();
  state.search = text;
  keepSelection(previous);
}

async function stopTarget() {
  const { target } = state;
  state.mode = 'stopping';
  draw();
  try {
    await stop(target.stop);
    await refresh();
    state.mode = 'list';
    say(target.done);
  } catch (error) {
    state.mode = 'list';
    say(error.message);
  }
}

function openItem(item) {
  if (!item?.url) return say('브라우저로 열 수 있는 포트가 아니에요.');
  execFile('open', [item.url], (error) => say(error ? `${item.url} 을 열지 못했어요.` : `${item.url} 을 열었어요.`));
}

function onKey(text, key = {}) {
  if (key.ctrl && key.name === 'c') return quit();
  if (state.mode === 'stopping') return;
  const letter = HANGUL_KEYS[text] ?? text;

  if (state.mode === 'confirm') {
    state.mode = 'list';
    if (letter === 'y') return stopTarget();
    return draw();
  }
  if (state.mode === 'search') {
    if (key.name === 'return' || key.name === 'enter') state.mode = 'list';
    else if (key.name === 'escape') { state.mode = 'list'; setSearch(''); }
    else if (key.name === 'backspace') setSearch([...state.search].slice(0, -1).join(''));
    else if (key.name === 'up' || key.name === 'down') move(key.name === 'up' ? -1 : 1);
    else if (text && !key.ctrl && !key.meta && clean(text)) setSearch(state.search + clean(text));
    return draw();
  }

  const item = currentItems().find((candidate) => candidate.key === state.selected);
  if (letter === 'q') return quit();
  if (key.name === 'up' || letter === 'k') move(-1);
  else if (key.name === 'down' || letter === 'j') move(1);
  else if (key.name === 'pageup') move(-10);
  else if (key.name === 'pagedown') move(10);
  else if (key.name === 'home') move(-Infinity);
  else if (key.name === 'end') move(Infinity);
  else if (key.name === 'return' || key.name === 'enter' || letter === 'o') return openItem(item);
  else if (letter === 'd') {
    if (screenWidth() >= PANE_MIN_WIDTH) state.pane = !state.pane;
    else state.expanded = !state.expanded;
  }
  else if (letter === 'r') return void refresh();
  else if (letter === '/') state.mode = 'search';
  else if (key.name === 'escape') setSearch('');
  else if (letter === 'x') {
    if (!item?.stop) return say('이 항목은 여기서 끌 수 없어요.');
    state.target = item;
    state.mode = 'confirm';
  }
  draw();
}

function quit(code = 0) { process.exit(code); }

// Runs on every way out, crashes included, so the terminal is always given back intact.
process.on('exit', () => {
  if (stdin.isTTY) stdin.setRawMode(false);
  stdout.write('\x1b[?25h\x1b[?1049l');
});
for (const signal of ['SIGTERM', 'SIGHUP', 'SIGINT']) process.on(signal, () => quit(1));

stdout.write('\x1b[?1049h\x1b[?25l\x1b[2J');
emitKeypressEvents(stdin);
stdin.setRawMode(true);
stdin.on('keypress', onKey);
stdout.on('resize', () => { stdout.write('\x1b[2J'); draw(); });
draw();
refresh();
