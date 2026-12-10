import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import nodeTest, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { summaryFixture } from './summary-fixture.mjs';
import { comparePng } from './png-compare.mjs';

const HAS_CHROMIUM = (() => {
  try { return existsSync(chromium.executablePath()); } catch (_error) { return false; }
})();
const test = HAS_CHROMIUM
  ? nodeTest
  : (name) => nodeTest(name, { skip: 'Playwright Chromium is not installed' }, () => {});

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE_DIR = path.resolve(WEB_ROOT, '..', '..', 'docs', 'baselines');
const SCREENSHOT_DIR = path.join(WEB_ROOT, 'screenshots');
// Small tolerance: anti-aliasing differences on identical content stay far
// below this; any real layout, copy, colour or component change exceeds it.
const MAX_MISMATCH_RATIO = 0.0005;
const VIEWPORTS = [
  { name: 'summary-1440x900', width: 1440, height: 900 },
  { name: 'summary-1920x1080', width: 1920, height: 1080 }
];

let server;
let browser;
let baseUrl;

before(async () => {
  if (!HAS_CHROMIUM) return;
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  server = await createServer({
    root: WEB_ROOT,
    configFile: path.join(WEB_ROOT, 'vite.config.js'),
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, strictPort: false }
  });
  await server.listen();
  baseUrl = `http://127.0.0.1:${server.httpServer.address().port}/`;
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  await server?.close();
});

export async function openSummary(page) {
  const fixture = summaryFixture();
  await page.route('**/api/health', (route) => route.fulfill({
    json: { ok: true, engine: { available: true, workers: 2, readyWorkers: 2, busyWorkers: 0, queueLength: 0 } }
  }));
  await page.route('https://api.chess.com/**', (route) => route.fulfill({ json: { games: [], archives: [] } }));
  await page.route('https://lichess.org/**', (route) => route.fulfill({ json: { username: 'stone_bishop', perfs: {}, playTime: { total: 0 } } }));
  await page.addInitScript((library) => {
    localStorage.clear();
    localStorage.setItem('openchesscoach.library', JSON.stringify(library));
    localStorage.setItem('openchesscoach.appearance', JSON.stringify({ reduceMotion: false }));
  }, [fixture]);
  await page.goto(`${baseUrl}library`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page.getByRole('button', { name: 'Open', exact: true }).first().click();
  await page.waitForSelector('[data-testid="review-summary"]');
  await page.waitForFunction(() => {
    const graph = document.querySelector('.review-summary-side .eval-graph');
    return graph && graph.getBoundingClientRect().width > 100;
  });
  await page.evaluate(async () => {
    await document.fonts?.ready;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await page.waitForTimeout(700);
}

for (const viewport of VIEWPORTS) {
  test(`Summary visual baseline is unchanged at ${viewport.width}x${viewport.height}`, async () => {
    const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
    const page = await context.newPage();
    const issues = [];
    page.on('pageerror', (error) => issues.push(`pageerror: ${error.message}`));
    page.on('console', (message) => {
      if (message.type() === 'error') issues.push(`console: ${message.text()}`);
    });
    try {
      await openSummary(page);
      const actual = await page.screenshot({ animations: 'disabled', caret: 'hide' });
      const actualPath = path.join(SCREENSHOT_DIR, `${viewport.name}-actual.png`);
      const { writeFileSync } = await import('node:fs');
      writeFileSync(actualPath, actual);
      const baselinePath = path.join(BASELINE_DIR, `${viewport.name}.png`);
      assert.ok(existsSync(baselinePath), `Missing baseline ${baselinePath}. Run: npm run baseline:summary`);
      const result = comparePng(actual, readFileSync(baselinePath));
      assert.equal(result.dimensionMismatch, false,
        `Summary size changed: ${result.width}x${result.height} vs baseline ${result.expectedWidth}x${result.expectedHeight}`);
      assert.ok(result.mismatchRatio <= MAX_MISMATCH_RATIO,
        `Summary changed at ${viewport.width}x${viewport.height}: ${(result.mismatchRatio * 100).toFixed(3)}% pixels differ (limit ${(MAX_MISMATCH_RATIO * 100).toFixed(3)}%), first at ${JSON.stringify(result.firstDifference)}. Actual: ${actualPath}`);
      assert.deepEqual(issues, [], `console/page errors:\n${issues.join('\n')}`);
    } finally {
      await context.close();
    }
  });
}
