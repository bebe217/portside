// Colours and exact-width text for the terminal.

const color = (code) => (text) => (process.env.NO_COLOR ? text : `\x1b[${code}m${text}\x1b[0m`);
export const bold = color('1');
export const dim = color('2');
export const blue = color('34');
export const green = color('32');
export const yellow = color('33');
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

/** Width on screen, ignoring colour codes. */
export const visibleWidth = (text) => textWidth(text.replace(/\x1b\[[0-9;]*m/g, ''));
