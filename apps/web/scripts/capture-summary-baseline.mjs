#!/usr/bin/env node
// Captures the immutable Summary baselines used by test/summary-visual.test.mjs.
// Run before any Summary-adjacent change:  npm run baseline:summary
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { summaryFixture } from '../test/summary-fixture.mjs';

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE_DIR = path.resolve(WEB_ROOT, '..', '..', 'docs', 'baselines');
mkdirSync(BASELINE_DIR, { recursive: true });

const viewports = [
  { name: 'summary-1440x900', width: 1440, height: 900 },
  { name: 'summary-1920x1080', width: 1920, height: 1080 }
];

const server = await createServer({
  root: WEB_ROOT,
  configFile: path.join(WEB_ROOT, 'vite.config.js'),
  logLevel: 'error',
  server: { host: '127.0.0.1', port: 0, strictPort: false }
});
await server.listen();
const baseUrl = `http://127.0.0.1:${server.httpServer.address().port}/`;
const browser = await chromium.launch();

try {
  for (const viewport of viewports) {
    const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
    const page = await context.newPage();
    await page.route('**/api/health', (route) => route.fulfill({
      json: { ok: true, engine: { available: true, workers: 2, readyWorkers: 2, busyWorkers: 0, queueLength: 0 } }
    }));
    await page.route('https://api.chess.com/**', (route) => route.fulfill({ json: { games: [], archives: [] } }));
    await page.route('https://lichess.org/**', (route) => route.fulfill({ json: { username: 'stone_bishop', perfs: {}, playTime: { total: 0 } } }));
    await page.addInitScript((library) => {
      localStorage.clear();
      localStorage.setItem('openchesscoach.library', JSON.stringify(library));
    }, [summaryFixture()]);
    await page.goto(`${baseUrl}library`, { waitUntil: 'domcontentloaded' });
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
    const file = path.join(BASELINE_DIR, `${viewport.name}.png`);
    const png = await page.screenshot({ animations: 'disabled', caret: 'hide' });
    writeFileSync(file, png);
    console.log(`captured ${path.relative(WEB_ROOT, file)} (${png.length} bytes)`);
    await context.close();
  }
} finally {
  await browser.close();
  await server.close();
}
