#!/usr/bin/env node
// Real-engine browser check for the failure path that used to hang for 89s:
// start a review, kill the Stockfish child, require the home to close the
// launching screen and explain the failure, wait for /api/health to recover,
// then start the review again.
//
// API_PORT (default 5000) must be free. The script owns the API it starts; the
// Vite dev server with the same API_PORT in its proxy is expected at BASE
// (default http://127.0.0.1:5199).

import { execFileSync, spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = path.dirname(fileURLToPath(import.meta.url));
const API_DIR = path.resolve(here, '..', '..', 'api');
const BASE = process.env.BASE || 'http://127.0.0.1:5199';
const API_PORT = Number(process.env.API_PORT || 5000);
const API = `http://127.0.0.1:${API_PORT}`;
const PGN = `[Event "Engine recovery check"]
[Site "Paris"]
[Date "1910.??.??"]
[White "Reti"]
[Black "Tartakower"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. Bc4 Bg4 4. Nc3 g6 5. Nxe5 Bxd1 6. Bxf7+ Ke7 7. Nd5# 1-0`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const failures = [];
const check = (condition, label, detail = '') => {
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!condition) failures.push(label);
};

async function health() {
  try {
    const response = await fetch(`${API}/api/health`, { signal: AbortSignal.timeout(2000) });
    return { status: response.status, body: await response.json() };
  } catch (error) {
    return { status: 0, body: { error: error.message } };
  }
}

async function waitForHealth(ok, timeout = 30_000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const result = await health();
    if (Boolean(result.body.ok) === ok) return result;
    await sleep(250);
  }
  return null;
}

function stockfishChildren(apiPid) {
  if (process.platform !== 'win32') return [];
  try {
    const output = execFileSync('powershell.exe', ['-NoProfile', '-Command',
      `Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq ${apiPid} -and $_.Name -eq 'stockfish.exe' } | Select-Object -ExpandProperty ProcessId`
    ], { encoding: 'utf8' });
    return output.split(/\s+/).filter(Boolean).map(Number);
  } catch (_error) { return []; }
}

function stopTree(pid) {
  if (!pid) return;
  try { execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); }
  catch (_error) { /* already gone */ }
}

if ((await health()).body.ok) {
  console.error(`Port ${API_PORT} already has a healthy API. Stop it before running this check.`);
  process.exit(1);
}

const api = spawn(process.execPath, ['src/server.js'], {
  cwd: API_DIR,
  env: { ...process.env, API_PORT: String(API_PORT), WEB_PORT: '5199' },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true
});
api.stdout.on('data', () => {});
api.stderr.on('data', (data) => console.log('API', String(data).trim()));
try {
  const ready = await waitForHealth(true, 30_000);
  if (!ready) throw new Error(`API did not become healthy: ${JSON.stringify((await health()).body)}`);
  check(Boolean(ready.body.engine?.available), 'health reports a live worker', JSON.stringify({ workers: ready.body.engine?.workers, readyWorkers: ready.body.engine?.readyWorkers }));

  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(30_000);
    await page.addInitScript(() => localStorage.clear());
    await page.goto(`${BASE}/review`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Add games', exact: true }).click();
    const addDialog = page.getByRole('dialog', { name: 'Add games' });
    await addDialog.locator('textarea').fill(PGN);
    await addDialog.getByRole('button', { name: /Add 1 and review the first/ }).click();
    await page.getByTestId('review-launching').waitFor({ timeout: 10_000 });
    check(true, 'the review started through the isolated dev origin');

    let pids = [];
    for (let attempt = 0; attempt < 30 && !pids.length; attempt += 1) {
      await sleep(100);
      pids = stockfishChildren(api.pid);
    }
    check(pids.length > 0, 'the real Stockfish child was found', pids.join(','));
    for (const pid of pids) stopTree(pid);

    await page.waitForSelector('[data-testid="game-review-home"]', { timeout: 20_000 });
    check(await page.getByTestId('review-launching').count() === 0, 'the launching screen closes on failure');
    check(await page.locator('.gr-summary-error').isVisible(), 'the failure remains visible on the selected game');
    check((await page.locator('.gr-summary-error').innerText()).trim().length > 0, 'the failure explains what happened');

    const recovered = await waitForHealth(true, 30_000);
    check(Boolean(recovered), 'health returns to available after the restart backoff');

    await page.getByRole('button', { name: 'Review game', exact: true }).click();
    await page.waitForSelector('[data-testid="review-summary"]', { timeout: 120_000 });
    const title = await page.locator('.review-game-title strong').innerText();
    check(title.includes('Reti') && title.includes('Tartakower'), 'a second Review action completes after recovery', title);
  } finally {
    await browser.close();
  }
} finally {
  stopTree(api.pid);
}

if (failures.length) {
  console.log(`\nENGINE RECOVERY CHECK FAILED (${failures.length})`);
  process.exit(1);
}
console.log('\nENGINE RECOVERY CHECK PASSED');
