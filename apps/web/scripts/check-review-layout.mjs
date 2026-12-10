#!/usr/bin/env node
// Layout verification for the reviewed-game screen. Text output only.
//
// Loads the fixture game (apps/web/fixtures/opera-1858.pgn — Morphy's
// public-domain Opera Game, 1858) through the app's one-step Add games flow,
// then measures
// DOM geometry, text contrast, viewport overflow, and console/network health
// at a desktop and a mobile viewport. PNG screenshots are written to
// apps/web/screenshots/ for manual human review; this script never opens or
// analyzes the images.
//
// Run with: npm run check:layout   (from apps/web)
// Exits non-zero when any configured check fails.

import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));

// WEB_PORT (default 5173) / API_PORT (default 5000) keep parallel checkouts
// from colliding; LAYOUT_WEB_URL / LAYOUT_API_URL still override the full URL.
const webPort = Number(process.env.WEB_PORT || 5173);
const apiPort = Number(process.env.API_PORT || 5000);

// ---------------------------------------------------------------------------
// CONFIG — add or remove elements here; the rest of the script is generic.
// ---------------------------------------------------------------------------
const CONFIG = {
  webUrl: process.env.LAYOUT_WEB_URL || `http://127.0.0.1:${webPort}`,
  apiUrl: process.env.LAYOUT_API_URL || `http://127.0.0.1:${apiPort}`,
  // Lower depth keeps the fixture review fast; layout does not depend on it.
  analysisDepth: 10,
  fixturePath: path.join(here, '..', 'fixtures', 'opera-1858.pgn'),
  screenshotsDir: path.join(here, '..', 'screenshots'),
  reviewTimeoutMs: 320_000,

  viewports: [
    { name: 'desktop-1440x900', width: 1440, height: 900 },
    { name: 'mobile-390x844', width: 390, height: 844 }
  ],

  // Bounding-box targets per view. `testId` is optional and takes precedence
  // over `selector` when present, so future components can be targeted by
  // data-testid without touching the measurement logic.
  elements: {
    summary: [
      { name: 'board', selector: '.review-workspace .stage-board' },
      { name: 'evalBar', selector: '.review-workspace .board-with-eval .eval-bar' },
      { name: 'reviewSidebar', selector: '.review-workspace .review-aside' },
      { name: 'evalGraph', selector: '.review-aside .eval-graph' },
      { name: 'pageHeader', selector: '.review-screen-header' }
    ],
    moves: [
      { name: 'board', selector: '.review-workspace .stage-board' },
      { name: 'evalBar', selector: '.review-workspace .board-with-eval .eval-bar' },
      { name: 'reviewSidebar', selector: '.review-workspace .review-aside' },
      { name: 'moveListPanel', selector: '.review-workspace [data-testid="move-list-panel"]' },
      { name: 'moveList', selector: '.review-aside .review-move-list' },
      { name: 'movesPanel', selector: '.review-aside .review-moves-panel' },
      { name: 'pageHeader', selector: '.review-screen-header' }
    ]
  },

  // Text elements audited for computed font-size / color / background-color
  // and WCAG contrast ratio (flagged below 4.5:1).
  textElements: {
    summary: [
      { name: 'headerEyebrow', selector: '.review-screen-header .eyebrow' },
      { name: 'headerTitle', selector: '.review-screen-header .review-game-title > strong' },
      { name: 'headerSubtitle', selector: '.review-screen-header .review-game-title > span:last-child' },
      // The chess.com-style restyle hides the report heading
      // (.review-aside .report-head > div:first-child { display: none }),
      // so this element is intentionally absent; keep it audited as optional.
      { name: 'reportTitle', selector: '.review-aside .report-head h2', optional: true },
      { name: 'statsLabel', selector: '.review-aside .report-rail .summary-count-label' },
      { name: 'statsValue', selector: '.review-aside .report-rail .summary-count' },
      { name: 'graphAxisLabel', selector: '.review-aside .graph-axis span', optional: true }
    ],
    moves: [
      { name: 'headerTitle', selector: '.review-screen-header .review-game-title > strong' },
      { name: 'moveRowSan', selector: '.review-aside .review-move-list .move-entry-san' },
      { name: 'moveQuality', selector: '.review-aside .review-move-list .quality-notation', optional: true }
    ]
  },

  // The review aside renders in a minmax(360px, 460px) grid track on desktop.
  // Only the listed viewports enforce the range; mobile stacks full-width.
  sidebarWidth: { min: 360, max: 460, viewports: ['desktop-1440x900'] },

  // Pairs of measured elements that are allowed to overlap. Container/child
  // containment is skipped automatically; this is for genuine siblings only.
  allowedOverlaps: [],

  // Console messages matching these patterns are reported as known warnings
  // but do not fail the check. The <piece> element is intentional chessground-
  // style markup styled by cburnett.css; React logs a benign unknown-tag
  // warning for it that predates the restyle.
  knownConsoleWarnings: [
    // React prints its own format specifiers literally in the console text.
    /The tag <.+?> is unrecognized in this browser\./
  ]
};

// ---------------------------------------------------------------------------
// Server management — connect when a dev server is already up, else start one.
// ---------------------------------------------------------------------------
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function probe(url, timeoutMs = 2000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    return response.ok || response.status < 500;
  } catch (_error) {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function startProcess(command, args, cwd, logLabel, env = {}) {
  const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], shell: false });
  const print = (chunk) => process.stderr.write(`[${logLabel}] ${chunk}`);
  child.stdout.on('data', print);
  child.stderr.on('data', print);
  return child;
}

async function ensureServers() {
  const started = [];
  const root = path.join(here, '..', '..', '..');

  if (!(await probe(`${CONFIG.apiUrl}/api/health`))) {
    console.log(`Starting API server on ${CONFIG.apiUrl} ...`);
    const api = startProcess(process.execPath, ['src/server.js'], path.join(root, 'apps', 'api'), 'api', { API_PORT: String(apiPort) });
    started.push(api);
  } else {
    console.log(`Connecting to running API server at ${CONFIG.apiUrl}`);
  }

  if (!(await probe(CONFIG.webUrl))) {
    console.log(`Starting Vite dev server on ${CONFIG.webUrl} ...`);
    // vite's package.json "exports" map does not expose ./bin/vite.js, so
    // resolve the package root instead and join the bin path manually.
    const viteBin = path.join(path.dirname(require.resolve('vite/package.json')), 'bin', 'vite.js');
    const web = startProcess(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', String(webPort)], path.join(root, 'apps', 'web'), 'web');
    started.push(web);
  } else {
    console.log(`Connecting to running dev server at ${CONFIG.webUrl}`);
  }

  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const apiUp = await probe(`${CONFIG.apiUrl}/api/health`);
    const webUp = await probe(CONFIG.webUrl);
    if (apiUp && webUp) return started;
    await sleep(500);
  }
  throw new Error('Dev servers did not become ready within 90 seconds.');
}

// ---------------------------------------------------------------------------
// In-page measurement helpers (serialized into the browser).
// ---------------------------------------------------------------------------
const measureScript = `
(() => {
  const parseColor = (value) => {
    const match = /^rgba?\\(([^)]+)\\)$/.exec(String(value).trim());
    if (!match) return null;
    const parts = match[1].split(',').map((part) => parseFloat(part.trim()));
    if (parts.length < 3 || parts.some((part) => !Number.isFinite(part))) return null;
    return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
  };
  const blend = (top, bottom) => ({
    r: top.r * top.a + bottom.r * (1 - top.a),
    g: top.g * top.a + bottom.g * (1 - top.a),
    b: top.b * top.a + bottom.b * (1 - top.a),
    a: top.a + bottom.a * (1 - top.a)
  });
  // Composite the element's transparent-background chain down to an opaque base.
  const effectiveBackground = (element) => {
    const layers = [];
    for (let node = element; node; node = node.parentElement) {
      const color = parseColor(getComputedStyle(node).backgroundColor);
      if (color && color.a > 0) layers.push(color);
      if (color && color.a >= 1) break;
    }
    const base = layers.length && layers[layers.length - 1].a >= 1
      ? layers.pop()
      : { r: 255, g: 255, b: 255, a: 1 };
    return layers.reduceRight((acc, layer) => blend(layer, acc), base);
  };
  const luminance = ({ r, g, b }) => {
    const channel = (raw) => {
      const scaled = raw / 255;
      return scaled <= 0.04045 ? scaled / 12.92 : Math.pow((scaled + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  };
  const contrastRatio = (a, b) => {
    const first = luminance(a);
    const second = luminance(b);
    const lighter = Math.max(first, second);
    const darker = Math.min(first, second);
    return (lighter + 0.05) / (darker + 0.05);
  };
  const firstVisible = (target) => {
    const candidates = typeof target === 'string'
      ? document.querySelectorAll(target)
      : [document.querySelector(\`[data-testid="\${target}"]\`)];
    for (const node of candidates) {
      if (!node) continue;
      const rect = node.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) return node;
    }
    return null;
  };
  window.__occMeasure = ({ elements, textElements }) => {
    const boxes = {};
    for (const item of elements) {
      const node = firstVisible(item.testId || item.selector);
      if (!node) { boxes[item.name] = null; continue; }
      const rect = node.getBoundingClientRect();
      boxes[item.name] = {
        x: Math.round(rect.x), y: Math.round(rect.y),
        width: Math.round(rect.width), height: Math.round(rect.height)
      };
    }
    const texts = {};
    for (const item of textElements) {
      const node = firstVisible(item.testId || item.selector);
      if (!node) { texts[item.name] = item.optional ? 'optional-missing' : null; continue; }
      const style = getComputedStyle(node);
      const color = parseColor(style.color);
      const background = effectiveBackground(node);
      const ratio = color ? contrastRatio(color, background) : null;
      texts[item.name] = {
        fontSize: style.fontSize,
        color: style.color,
        backgroundColor: style.backgroundColor,
        effectiveBackground: \`rgb(\${Math.round(background.r)}, \${Math.round(background.g)}, \${Math.round(background.b)})\`,
        contrastRatio: ratio === null ? null : Number(ratio.toFixed(2))
      };
    }
    const scrolling = document.scrollingElement;
    return {
      boxes,
      texts,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      scrollWidth: scrolling.scrollWidth,
      clientWidth: scrolling.clientWidth,
      horizontalScrollbar: scrolling.scrollWidth > scrolling.clientWidth
    };
  };
})();
`;

async function measure(page, view) {
  return page.evaluate(
    ({ elements, textElements }) => window.__occMeasure({
      elements: elements.map(({ name, selector, testId, optional }) => ({ name, selector, testId, optional })),
      textElements: textElements.map(({ name, selector, testId, optional }) => ({ name, selector, testId, optional }))
    }),
    { elements: CONFIG.elements[view], textElements: CONFIG.textElements[view] }
  );
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------
const isBox = (box) => box && typeof box === 'object';
// Container/child pairs (one rect fully containing the other) are expected
// and are not treated as layout overlaps.
const contains = (outer, inner) =>
  isBox(outer) && isBox(inner) &&
  outer.x <= inner.x && outer.y <= inner.y &&
  outer.x + outer.width >= inner.x + inner.width &&
  outer.y + outer.height >= inner.y + inner.height;
const intersects = (a, b, tolerance = 1) =>
  !isBox(a) || !isBox(b) || contains(a, b) || contains(b, a) ? false :
  a.x + tolerance < b.x + b.width && b.x + tolerance < a.x + a.width &&
  a.y + tolerance < b.y + b.height && b.y + tolerance < a.y + a.height;

function checkResults(viewport, view, data, failures) {
  const label = `${viewport.name} | ${view}`;
  const lines = [];
  lines.push(`\n=== ${label} ===`);
  lines.push('bounding boxes (px, x/y/width/height):');
  for (const [name, box] of Object.entries(data.boxes)) {
    if (box === 'optional-missing') {
      lines.push(`  ${name}: not present (optional)`);
      continue;
    }
    lines.push(box
      ? `  ${name}: x=${box.x} y=${box.y} w=${box.width} h=${box.height}`
      : `  ${name}: NOT FOUND`);
    if (!box) failures.push(`${label}: element "${name}" not found`);
  }

  const overlaps = [];
  const names = Object.keys(data.boxes);
  for (let i = 0; i < names.length; i += 1) {
    for (let j = i + 1; j < names.length; j += 1) {
      const pair = [names[i], names[j]];
      const key = [...pair].sort().join('|');
      if (CONFIG.allowedOverlaps.some((allowed) => [...allowed].sort().join('|') === key)) continue;
      if (intersects(data.boxes[pair[0]], data.boxes[pair[1]])) overlaps.push(pair.join(' + '));
    }
  }
  lines.push(`element overlaps: ${overlaps.length ? overlaps.join('; ') : 'none'}`);
  if (overlaps.length) failures.push(`${label}: overlapping elements -> ${overlaps.join('; ')}`);

  const overflowed = Object.entries(data.boxes)
    .filter(([, box]) => isBox(box) && (box.x + box.width > data.innerWidth + 1 || box.x < -1))
    .map(([name]) => name);
  lines.push(`horizontal viewport overflow: ${overflowed.length ? overflowed.join('; ') : 'none'}`);
  if (overflowed.length) failures.push(`${label}: elements overflow the viewport horizontally -> ${overflowed.join('; ')}`);

  lines.push(`horizontal scrollbar: ${data.horizontalScrollbar ? 'PRESENT' : 'absent'} (scrollWidth=${data.scrollWidth}, clientWidth=${data.clientWidth})`);
  if (data.horizontalScrollbar) failures.push(`${label}: horizontal scrollbar present (scrollWidth=${data.scrollWidth} > clientWidth=${data.clientWidth})`);

  const sidebar = data.boxes.reviewSidebar;
  if (sidebar && CONFIG.sidebarWidth.viewports.includes(viewport.name)) {
    const { min, max } = CONFIG.sidebarWidth;
    const inRange = sidebar.width >= min && sidebar.width <= max;
    lines.push(`review sidebar width: ${sidebar.width}px (expected ${min}-${max}px) ${inRange ? 'OK' : 'OUT OF RANGE'}`);
    if (!inRange) failures.push(`${label}: review sidebar width ${sidebar.width}px outside expected ${min}-${max}px`);
  } else if (sidebar) {
    lines.push(`review sidebar width: ${sidebar.width}px (range check applies to ${CONFIG.sidebarWidth.viewports.join(', ')} only)`);
  }

  lines.push('text contrast (WCAG ratio, flag < 4.5):');
  for (const [name, info] of Object.entries(data.texts)) {
    if (info === 'optional-missing') {
      lines.push(`  ${name}: not present (optional)`);
      continue;
    }
    if (!info) {
      lines.push(`  ${name}: NOT FOUND`);
      failures.push(`${label}: text element "${name}" not found`);
      continue;
    }
    const pass = info.contrastRatio !== null && info.contrastRatio >= 4.5;
    lines.push(`  ${name}: ${info.fontSize} | color ${info.color} on effective bg ${info.effectiveBackground} (declared ${info.backgroundColor}) | ratio ${info.contrastRatio} ${pass ? 'OK' : 'LOW'}`);
    if (!pass) failures.push(`${label}: low contrast for "${name}" (ratio ${info.contrastRatio}, color ${info.color} on ${info.effectiveBackground})`);
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
const fixturePgn = fs.readFileSync(CONFIG.fixturePath, 'utf8');
fs.mkdirSync(CONFIG.screenshotsDir, { recursive: true });

const failures = [];
const output = [];
let servers = [];

try {
  servers = await ensureServers();

  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: CONFIG.viewports[0].width, height: CONFIG.viewports[0].height }
  });
  await context.addInitScript(measureScript);
  // Keep the fixture review fast; the UI reads this before every request.
  await context.addInitScript((depth) => {
    localStorage.setItem('openchesscoach.depth', String(depth));
  }, CONFIG.analysisDepth);

  const page = await context.newPage();
  const consoleErrors = [];
  const knownWarnings = [];
  const pageErrors = [];
  const failedRequests = [];
  const badResponses = [];
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (CONFIG.knownConsoleWarnings.some((pattern) => pattern.test(text))) {
      knownWarnings.push(text.split('\n')[0]);
      return;
    }
    consoleErrors.push(text);
  });
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('requestfailed', (request) => failedRequests.push(`${request.method()} ${request.url()} (${request.failure()?.errorText})`));
  page.on('response', (response) => { if (response.status() >= 400) badResponses.push(`${response.status()} ${response.url()}`); });

  output.push(`Loading fixture game via the normal import/review flow (depth ${CONFIG.analysisDepth}) ...`);
  await page.goto(`${CONFIG.webUrl}/review`, { waitUntil: 'networkidle', timeout: 60_000 });
  // A dev server on the port is not proof it serves this app. Fail clearly
  // instead of timing out on controls that belong to a different project.
  if (!(await page.locator('[data-testid="game-review-home"]').count())) {
    throw new Error(`${CONFIG.webUrl}/review is not the OpenChessCoach game-review home`);
  }
  await page.locator('.gr-dropbar').click();
  const addDialog = page.getByRole('dialog', { name: 'Add games' });
  await addDialog.locator('textarea').fill(fixturePgn);
  await addDialog.getByRole('button', { name: /Add 1 and review the first/ }).click();

  // The home launches the real review immediately; the summary screen shows first.
  await page.waitForSelector('[data-testid="review-summary"]', { timeout: CONFIG.reviewTimeoutMs });
  await page.getByTestId('start-review').click();
  await page.getByRole('tab', { name: 'Game report' }).click();
  await page.waitForSelector('.review-screen:not(.draft-review-screen) .review-aside .report', { timeout: CONFIG.reviewTimeoutMs });
  // Give the board pieces and the eval graph a moment to paint.
  await page.waitForTimeout(600);
  output.push('Review loaded.');

  for (const viewport of CONFIG.viewports) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.waitForTimeout(350);

    // Summary view (Game stats tab is the default after a review).
    const summaryData = await measure(page, 'summary');
    output.push(checkResults(viewport, 'summary', summaryData, failures));
    await page.screenshot({ path: path.join(CONFIG.screenshotsDir, `summary-${viewport.name}.png`) });

    // Move-by-move view: Moves tab with a mid-game move selected.
    await page.getByRole('tab', { name: 'Moves' }).click();
    await page.waitForSelector('.review-aside .review-move-list .move-row', { timeout: 15_000 });
    const rows = page.locator('.review-aside .review-move-list .move-row');
    const rowCount = await rows.count();
    if (rowCount > 1) await rows.nth(Math.floor(rowCount / 2)).click();
    await page.waitForTimeout(350);
    const movesData = await measure(page, 'moves');
    output.push(checkResults(viewport, 'moves', movesData, failures));
    await page.screenshot({ path: path.join(CONFIG.screenshotsDir, `moves-${viewport.name}.png`) });

    if (viewport !== CONFIG.viewports[CONFIG.viewports.length - 1]) {
      await page.getByRole('tab', { name: 'Game report' }).click();
      await page.waitForTimeout(250);
    }
  }

  output.push('\nknown console warnings (not counted as failures): ' + (knownWarnings.length ? knownWarnings.map((text) => `\n  ${text}`).join('') : 'none'));
  output.push('console errors: ' + (consoleErrors.length ? consoleErrors.map((text) => `\n  ${text}`).join('') : 'none'));
  output.push('page errors: ' + (pageErrors.length ? pageErrors.map((text) => `\n  ${text}`).join('') : 'none'));
  output.push('failed network requests: ' + (failedRequests.length ? failedRequests.map((text) => `\n  ${text}`).join('') : 'none'));
  output.push('HTTP >= 400 responses: ' + (badResponses.length ? badResponses.map((text) => `\n  ${text}`).join('') : 'none'));
  if (consoleErrors.length) failures.push(`console errors: ${consoleErrors.join(' | ')}`);
  if (pageErrors.length) failures.push(`page errors: ${pageErrors.join(' | ')}`);
  if (failedRequests.length) failures.push(`failed network requests: ${failedRequests.join(' | ')}`);
  if (badResponses.length) failures.push(`HTTP >= 400 responses: ${badResponses.join(' | ')}`);

  await browser.close();
} finally {
  for (const server of servers) {
    if (!server.killed) server.kill();
  }
}

output.push(`\nscreenshots written to ${path.relative(process.cwd(), CONFIG.screenshotsDir)}${path.sep}`);
console.log(output.join('\n'));

if (failures.length) {
  console.log(`\nLAYOUT CHECK FAILED (${failures.length}):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
}
console.log('\nLAYOUT CHECK PASSED');
