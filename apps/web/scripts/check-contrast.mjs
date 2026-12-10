// Design-token contrast check. Parses the :root token block from
// src/styles.css, resolves var() aliases, and reports the WCAG 2.1 contrast
// ratio for every text/background pair the interface actually uses. Exits
// nonzero when a pair misses its target so the design system cannot silently
// drift below AA. No dependencies, no network.
//
// Usage: node scripts/check-contrast.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const cssPath = path.join(here, '..', 'src', 'styles.css');
const css = fs.readFileSync(cssPath, 'utf8');

const rootStart = css.indexOf(':root');
const rootEnd = css.indexOf('}', rootStart);
if (rootStart < 0 || rootEnd < 0) throw new Error('Could not find the :root token block in styles.css.');
const rootBlock = css.slice(rootStart, rootEnd);

const tokens = new Map();
for (const match of rootBlock.matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
  tokens.set(match[1].toLowerCase(), match[2].trim());
}

function resolve(name, seen = new Set()) {
  const key = name.toLowerCase();
  if (seen.has(key)) throw new Error(`Circular token reference: ${[...seen, key].join(' -> ')}`);
  const value = tokens.get(key);
  if (!value) throw new Error(`Unknown design token: --${key}`);
  const alias = /^var\(--([a-z0-9-]+)\)$/i.exec(value);
  if (alias) return resolve(alias[1], new Set([...seen, key]));
  return value;
}

function toRgb(value) {
  const hex = /^#([0-9a-f]{6})$/i.exec(value) || /^#([0-9a-f]{3})$/i.exec(value);
  if (!hex) throw new Error(`Expected a hex colour, got: ${value}`);
  const digits = hex[1].length === 3 ? hex[1].split('').map((digit) => digit + digit).join('') : hex[1];
  return [0, 2, 4].map((offset) => parseInt(digits.slice(offset, offset + 2), 16));
}

function luminance([r, g, b]) {
  const channel = (value) => {
    const srgb = value / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function ratio(foreground, background) {
  const a = luminance(toRgb(resolve(foreground)));
  const b = luminance(toRgb(resolve(background)));
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

// [foreground, background, target, note]
const PAIRS = [
  ['text-hi', 'bg-app', 4.5, 'page headings on the page'],
  ['text-hi', 'bg-panel', 4.5, 'headings on cards'],
  ['text', 'bg-panel', 4.5, 'body copy on cards'],
  ['text-soft', 'bg-panel-2', 4.5, 'labels on raised cards'],
  ['text-muted', 'bg-panel', 4.5, 'secondary copy on cards'],
  ['text-muted', 'bg-panel-2', 4.5, 'captions on raised cards'],
  ['text-muted', 'bg-raise', 4.5, 'captions on controls'],
  ['text-dim', 'bg-panel', 4.5, 'metadata on cards'],
  ['text-dim', 'bg-raise', 4.5, 'metadata on controls'],
  ['accent-hi', 'bg-panel', 4.5, 'links and indicators'],
  ['accent-hi', 'bg-panel-2', 4.5, 'links on raised cards'],
  ['accent-ink', 'accent', 4.5, 'primary button label'],
  ['accent-ink', 'accent-hi', 4.5, 'primary button hover'],
  ['color-info', 'bg-panel', 4.5, 'informational text'],
  ['color-success', 'bg-panel', 4.5, 'success text'],
  ['color-warning', 'bg-panel', 4.5, 'warning text'],
  ['color-danger', 'bg-panel', 4.5, 'danger text'],
  ['clr-danger-text', 'bg-panel', 4.5, 'error copy'],
  ['clr-mistake', 'bg-panel', 4.5, 'mistake label'],
  ['clr-inaccuracy', 'bg-panel', 4.5, 'inaccuracy label'],
  ['board-coord-light', 'board-light-square', 4.5, 'coordinate on light squares'],
  ['board-coord-dark', 'board-coord-dark-bg', 4.5, 'coordinate tag on dark squares']
];

let failures = 0;
console.log('Design-token contrast (WCAG 2.1, AA 4.5:1 normal text)\n');
for (const [foreground, background, target, note] of PAIRS) {
  const value = ratio(foreground, background);
  const pass = value >= target;
  if (!pass) failures += 1;
  console.log(
    `${pass ? 'PASS' : 'FAIL'}  ${value.toFixed(2).padStart(5)}:1  target ${target.toFixed(1)}  ` +
    `--${foreground} on --${background}  (${note})`
  );
}
console.log(`\n${PAIRS.length - failures}/${PAIRS.length} pairs meet their target.`);
if (failures) {
  console.error(`\n${failures} contrast pair(s) below target.`);
  process.exit(1);
}
