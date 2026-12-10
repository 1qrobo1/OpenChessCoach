#!/usr/bin/env node
// Live-engine check: imports a game that is not in the fixture set, runs the
// real local Stockfish review, and verifies the 30-second health poll enables
// and disables Start Review without a reload.
//
//   BASE=http://127.0.0.1:5190 node scripts/check-live-review.mjs
//
// The script owns the API process it starts, so port 5000 must be free.

import { mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE || 'http://127.0.0.1:5190';
const API_PORT = Number(process.env.API_PORT || 5000);
const API = `http://127.0.0.1:${API_PORT}`;
const API_DIR = path.resolve(here, '..', '..', 'api');
const OUT = path.join(here, '..', 'screenshots', 'review-live');
mkdirSync(OUT, { recursive: true });

const PGN = `[Event "Live engine audit"]
[Site "Paris"]
[Date "1910.??.??"]
[White "Reti"]
[Black "Tartakower"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. Bc4 Bg4 4. Nc3 g6 5. Nxe5 Bxd1 6. Bxf7+ Ke7 7. Nd5# 1-0`;

const failures = [];
const check = (condition, label, detail = '') => {
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!condition) failures.push(label);
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function health(ok) {
  try {
    const response = await fetch(`${API}/api/health`, { signal: AbortSignal.timeout(1500) });
    const body = await response.json();
    return ok ? Boolean(body.ok) : !body.ok;
  } catch (_error) { return !ok; }
}
async function waitHealth(ok, timeout = 20_000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (await health(ok)) return Date.now() - started;
    await sleep(250);
  }
  return null;
}
function startApi() {
  const child = spawn(process.execPath, ['src/server.js'], {
    cwd: API_DIR,
    env: { ...process.env, API_PORT: String(API_PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', (data) => console.log('API', String(data).trim()));
  return child;
}
async function stopApi(child) {
  if (!child || child.exitCode !== null) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  child.kill('SIGTERM');
  await Promise.race([exited, sleep(5000)]);
  if (child.exitCode === null) {
    await new Promise((resolve) => spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }).once('exit', resolve));
  }
  await waitHealth(false, 10_000);
}

if (await health(true)) {
  console.error(`Port ${API_PORT} already has a healthy API. Stop it before running this check.`);
  process.exit(1);
}

let api = startApi();
if (await waitHealth(true, 30_000) === null) {
  console.error('The API did not become healthy.');
  await stopApi(api);
  process.exit(1);
}

const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const consoleErrors = [];
  const httpFailures = [];
  page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  page.on('pageerror', (error) => consoleErrors.push(String(error)));
  page.on('response', (response) => {
    if (response.status() >= 400) {
      httpFailures.push({ status: response.status(), url: response.url() });
      console.log(`HTTP ${response.status()} ${response.url()}`);
    }
  });

  await page.addInitScript(() => localStorage.clear());
  await page.goto(`${BASE}/review`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Add games', exact: true }).click();
  const addDialog = page.getByRole('dialog', { name: 'Add games' });
  await addDialog.locator('textarea').fill(PGN);
  await addDialog.getByRole('button', { name: /Add 1 and review the first/ }).click();
  await page.getByTestId('review-launching').waitFor({ timeout: 10_000 });
  await page.screenshot({ path: path.join(OUT, 'analysing-1440.png') });
  check(true, 'real-engine review enters the analysing state');

  await page.waitForSelector('[data-testid="review-summary"]', { timeout: 300_000 });
  check((await page.locator('.review-game-title strong').innerText()).includes('Reti'), 'the analysed game is the new Reti game');
  check((await page.locator('.review-game-title strong').innerText()).includes('Tartakower'), 'the new game has both player names');
  check(!(await page.getByTestId('start-review').isDisabled()), 'Start Review is enabled after the real analysis');
  await page.screenshot({ path: path.join(OUT, 'completed-1440.png'), fullPage: true });
  check((await page.locator('.game-stats, .review-summary').count()) >= 1, 'completed review renders its summary');

  const offlineStarted = Date.now();
  await stopApi(api);
  await page.waitForSelector('[data-testid="engine-offline-note"]', { timeout: 40_000 });
  const offlineElapsed = ((Date.now() - offlineStarted) / 1000).toFixed(1);
  check(await page.getByTestId('start-review').isDisabled(), 'engine going offline disables Start Review');
  check(offlineElapsed >= 20, 'offline state follows the 30-second poll rather than an aggressive retry', `${offlineElapsed}s`);
  await page.screenshot({ path: path.join(OUT, 'offline-1440.png'), fullPage: true });

  api = startApi();
  if (await waitHealth(true, 30_000) === null) throw new Error('The API did not restart.');
  const onlineStarted = Date.now();
  await page.getByTestId('start-review').waitFor({ state: 'visible' });
  await page.waitForFunction(() => !document.querySelector('[data-testid="start-review"]')?.disabled, null, { timeout: 40_000 });
  const onlineElapsed = ((Date.now() - onlineStarted) / 1000).toFixed(1);
  check(!(await page.getByTestId('start-review').isDisabled()), 'engine coming online enables Start Review without a reload');
  await page.screenshot({ path: path.join(OUT, 'online-again-1440.png') });
  console.log(`Poll transition: offline in ${offlineElapsed}s, online again in ${onlineElapsed}s (hook interval 30000ms).`);

  const unexpectedHttp = httpFailures.filter(({ status, url }) => !(status >= 500 && url.endsWith('/api/health')));
  check(unexpectedHttp.length === 0, 'no unexpected failed requests', JSON.stringify(unexpectedHttp));
  const filteredErrors = consoleErrors.filter((text) => !/unrecognized in this browser/.test(text) && !/Failed to load resource: the server responded with a status of 500/.test(text));
  check(filteredErrors.length === 0, 'no unexpected console or page errors', filteredErrors.join(' | ').slice(0, 300));
} finally {
  await browser.close();
  await stopApi(api);
}

console.log(`\nScreenshots: ${path.relative(process.cwd(), OUT)}`);
if (failures.length) {
  console.log(`\nLIVE REVIEW CHECK FAILED (${failures.length})`);
  process.exit(1);
}
console.log('\nLIVE REVIEW CHECK PASSED');
