// Cross-browser layout check for the pages that do not need an engine.
// Runs the same routes at five widths in Chromium and Firefox, records
// horizontal overflow, board sizing, a keyboard focus sample and console
// errors, and writes screenshots under screenshots/phase2-matrix/<engine>/.
// It only talks to a local dev server; it never downloads a browser or
// contacts an external site.
//
// Usage:
//   node scripts/check-cross-browser.mjs
//   MATRIX_URL=http://127.0.0.1:5179 node scripts/check-cross-browser.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox } from 'playwright';

const here = path.dirname(fileURLToPath(import.meta.url));
const base = process.env.MATRIX_URL || 'http://127.0.0.1:5179';
const outRoot = path.join(here, '..', 'screenshots', 'phase2-matrix');
const routes = ['/review', '/puzzles', '/woodpecker', '/daily', '/dna', '/resources'];
const widths = [[390, 844], [768, 1024], [1024, 768], [1440, 900], [1920, 1080]];
const engines = [
  { name: 'chromium', type: chromium },
  { name: 'firefox', type: firefox }
];

const failures = [];
const lines = [];
const knownWarnings = [/unrecognized in this browser/i, /The tag <piece>/i];

for (const engine of engines) {
  let browser;
  try {
    browser = await engine.type.launch();
  } catch (error) {
    lines.push(`${engine.name}: UNAVAILABLE (${error.message.split('\n')[0]})`);
    failures.push(`${engine.name}: unavailable`);
    continue;
  }
  lines.push(`${engine.name}: ${browser.version()}`);
  const engineDir = path.join(outRoot, engine.name);
  fs.mkdirSync(engineDir, { recursive: true });

  for (const [width, height] of widths) {
    const context = await browser.newContext({ viewport: { width, height } });
    const page = await context.newPage();
    const scriptErrors = [];
    const apiUnavailable = new Set();
    page.on('console', (message) => {
      if (message.type() !== 'error') return;
      const text = message.text();
      if (knownWarnings.some((pattern) => pattern.test(text))) return;
      // Resource-load errors are tracked through response events below, where
      // the URL is known; a failed /api call is reported, not counted as a
      // script error. Real JavaScript errors still fail the check.
      if (/^Failed to load resource/.test(text)) return;
      scriptErrors.push(text.split('\n')[0]);
    });
    page.on('response', (response) => {
      if (response.status() < 500) return;
      if (!response.url().includes('/api/')) return;
      apiUnavailable.add(new URL(response.url()).pathname);
    });
    page.on('pageerror', (error) => scriptErrors.push(`pageerror: ${error.message}`));

    for (const route of routes) {
      await page.goto(`${base}${route}`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      await page.waitForTimeout(700);
      const metrics = await page.evaluate(() => {
        const scrolling = document.scrollingElement;
        const board = document.querySelector('.real-board');
        const header = document.querySelector('.hero');
        return {
          scrollWidth: scrolling.scrollWidth,
          clientWidth: scrolling.clientWidth,
          board: board ? Math.round(board.getBoundingClientRect().width) : null,
          headerHeight: header ? Math.round(header.getBoundingClientRect().height) : null
        };
      });
      const overflow = metrics.scrollWidth > metrics.clientWidth + 1;
      if (overflow) failures.push(`${engine.name} ${route} @${width}: horizontal overflow ${metrics.scrollWidth}>${metrics.clientWidth}`);
      if (scriptErrors.length) failures.push(`${engine.name} ${route} @${width}: console ${scriptErrors[0]}`);
      lines.push(`${engine.name} ${route} @${width}x${height}: overflow=${overflow ? 'YES' : 'no'} board=${metrics.board ?? '-'} header=${metrics.headerHeight ?? '-'} api-unavailable=${apiUnavailable.size}`);

      if (width === 1440 || (width === 390 && ['/review', '/puzzles'].includes(route))) {
        const file = `${route.replace(/^\//, '') || 'review'}-${width}x${height}.png`;
        await page.screenshot({ path: path.join(engineDir, file), fullPage: true });
      }
    }

    if (width === 1440) {
      await page.goto(`${base}/daily`, { waitUntil: 'domcontentloaded' });
      await page.keyboard.press('Tab');
      const focus = await page.evaluate(() => {
        const active = document.activeElement;
        const style = active ? getComputedStyle(active) : null;
        return {
          tag: active?.tagName || 'none',
          label: active?.getAttribute('aria-label') || active?.textContent?.trim().slice(0, 40) || '',
          outline: style ? `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}` : 'none'
        };
      });
      lines.push(`${engine.name} focus @1440: ${focus.tag} "${focus.label}" outline=${focus.outline}`);
      if (!focus.outline.startsWith('solid') || focus.outline.includes('0px')) failures.push(`${engine.name}: focus ring missing on ${focus.tag}`);
    }

    await context.close();
  }
  await browser.close();
}

console.log(lines.join('\n'));
console.log(`\nchecks: ${lines.filter((line) => line.includes('overflow=')).length}`);
console.log(`api routes unavailable at least once (API intentionally not running): ${lines.filter((line) => line.includes('api-unavailable=') && !line.endsWith('api-unavailable=0')).length} viewport/route rows`);
if (failures.length) {
  console.log(`\nCROSS-BROWSER CHECK FAILED (${failures.length}):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
}
console.log('\nCROSS-BROWSER CHECK PASSED');
