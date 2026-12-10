// Dev tool only — captures before/after screenshots of the pages touched by
// the UI polish pass. Starts a Vite dev server (reusing a running one when
// present), opens each route in Chromium at desktop, wide-desktop and narrow
// widths, writes PNGs under screenshots/polish-<label>/, and reports any
// horizontal overflow per route/viewport.
//
// Usage:
//   CAPTURE_LABEL=before node scripts/capture-ui-polish.mjs
//   CAPTURE_LABEL=after  node scripts/capture-ui-polish.mjs
//
// No API server is required: pages that need engine data simply render their
// local/empty state. Never send these screenshots anywhere.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..', '..');
const label = process.env.CAPTURE_LABEL || 'before';
const webPort = Number(process.env.WEB_PORT || 5178);
const webUrl = process.env.CAPTURE_WEB_URL || `http://127.0.0.1:${webPort}`;
const outDir = path.join(here, '..', 'screenshots', `polish-${label}`);

const ROUTES = ['/review', '/daily', '/puzzles', '/woodpecker', '/dna', '/resources'];
const VIEWPORTS = [
  { name: 'desktop-1440x900', width: 1440, height: 900 },
  { name: 'wide-1920x1080', width: 1920, height: 1080 },
  { name: 'narrow-390x844', width: 390, height: 844 }
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function probe(url, timeoutMs = 2000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    return response.ok || response.status < 500;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function startVite() {
  const viteBin = path.join(path.dirname(require.resolve('vite/package.json')), 'bin', 'vite.js');
  const child = spawn(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', String(webPort)],
    { cwd: path.join(root, 'apps', 'web'), stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (chunk) => process.stderr.write(`[vite] ${chunk}`));
  child.stderr.on('data', (chunk) => process.stderr.write(`[vite] ${chunk}`));
  return child;
}

let server = null;
try {
  if (!(await probe(webUrl))) {
    server = startVite();
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline && !(await probe(webUrl))) await sleep(500);
    if (!(await probe(webUrl))) throw new Error('Vite did not become ready.');
  }

  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch();
  const overflows = [];

  for (const viewport of VIEWPORTS) {
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
    const page = await context.newPage();
    for (const route of ROUTES) {
      await page.goto(`${webUrl}${route}`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      await page.waitForTimeout(1100);
      const name = `${route.replace(/^\//, '') || 'review'}-${viewport.name}.png`;
      await page.screenshot({ path: path.join(outDir, name), fullPage: true });
      const overflow = await page.evaluate(() => {
        const scrolling = document.scrollingElement;
        return {
          scrollWidth: scrolling.scrollWidth,
          clientWidth: scrolling.clientWidth,
          overflow: scrolling.scrollWidth > scrolling.clientWidth
        };
      });
      if (overflow.overflow) overflows.push(`${route} @ ${viewport.name}: ${overflow.scrollWidth} > ${overflow.clientWidth}`);
      console.log(`${name}${overflow.overflow ? '  HORIZONTAL OVERFLOW' : ''}`);
    }
    await context.close();
  }

  await browser.close();
  console.log(`\nscreenshots: ${path.relative(root, outDir)}`);
  console.log(overflows.length ? `horizontal overflow:\n  ${overflows.join('\n  ')}` : 'horizontal overflow: none');
} finally {
  if (server && !server.killed) server.kill();
}
