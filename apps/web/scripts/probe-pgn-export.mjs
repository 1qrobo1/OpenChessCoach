// Browser click-through for the annotated PGN export.
//
// The unit tests prove toAnnotatedPgn round-trips; this probe proves the button
// in the review summary is wired to it in a real browser: paste a PGN, run a
// real review against the local API and Stockfish, click Export PGN, and read
// the clipboard back.
//
// Run from apps/web:  node scripts/probe-pgn-export.mjs
// Env: STOCKFISH_PATH (defaults to <repo>/stockfish.exe), PROBE_HEADED=1.

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.resolve(WEB_ROOT, '..', '..');
const BINARY = process.env.STOCKFISH_PATH || path.join(ROOT, 'stockfish.exe');
const API_PORT = Number(process.env.PROBE_API_PORT || 5100);
const WEB_PORT = Number(process.env.PROBE_WEB_PORT || 5273);
const API = `http://127.0.0.1:${API_PORT}`;
const WEB = `http://127.0.0.1:${WEB_PORT}`;
const PGN = '[Event "Export probe"]\n[White "Probe"]\n[Black "Tester"]\n[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1';

const children = [];
function start(command, args, options) {
  const child = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk.toString(); });
  child.stderr.on('data', (chunk) => { output += chunk.toString(); });
  children.push({ child, output: () => output });
  return child;
}

async function waitFor(url, label, timeoutMs = 60000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok || response.status === 503) return;
    } catch (_error) { /* not up yet */ }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  throw new Error(`${label} did not answer at ${url} within ${timeoutMs} ms`);
}

try {
  if (!fs.existsSync(BINARY)) throw new Error(`Stockfish not found at ${BINARY}`);
  console.log(`engine: ${BINARY}`);

  start(process.execPath, ['src/server.js'], {
    cwd: path.join(ROOT, 'apps', 'api'),
    env: { ...process.env, PORT: String(API_PORT), STOCKFISH_PATH: BINARY }
  });
  start('cmd.exe', ['/c', 'npm run dev --workspace @openchesscoach/web'], {
    cwd: ROOT,
    env: { ...process.env, WEB_PORT: String(WEB_PORT), API_PORT: String(API_PORT) }
  });

  await waitFor(`${API}/api/health`, 'API');
  await waitFor(WEB, 'web dev server');
  console.log(`servers ready: ${WEB} -> ${API}`);

  const browser = await chromium.launch({ headless: process.env.PROBE_HEADED !== '1' });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: WEB });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  page.on('pageerror', (error) => consoleErrors.push(error.message));

  await page.goto(`${WEB}/review`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /Import PGN/i }).click();
  const textarea = page.locator('.import-modal textarea');
  await textarea.fill(PGN);
  await page.getByRole('button', { name: /Start review/i }).click();

  const exportButton = page.getByTestId('export-pgn');
  await exportButton.waitFor({ state: 'visible', timeout: 120000 });
  console.log('review completed; Export PGN button is visible');

  await exportButton.click();
  // The button's accessible name is its aria-label ("Copy the annotated game as
  // PGN"), so the status has to be read from the visible text, not the role name.
  let statusSettled = true;
  try {
    await page.waitForFunction(() => {
      const element = document.querySelector('[data-testid="export-pgn"]');
      return Boolean(element) && /Copied|Downloaded/.test(element.textContent || '');
    }, null, { timeout: 10000 });
  } catch (_error) {
    statusSettled = false;
  }
  const label = (await exportButton.textContent())?.trim();
  console.log(`button after click: ${label} (status settled: ${statusSettled})`);

  const clipboard = await page.evaluate(async () => {
    try { return await navigator.clipboard.readText(); } catch (error) { return `ERROR: ${error.message}`; }
  });

  // Annotations are written inline ("1. f3 $2 {mistake 110cp} e5"), so the
  // movetext check has to strip NAGs and comments before looking for the move
  // sequence.
  const movetext = clipboard
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/\$\d+/g, ' ')
    .replace(/\s+/g, ' ');
  // The board renders a chessground-style <piece> element on purpose, which React
  // reports as an error in development; probe-review.mjs whitelists the same
  // message. Only unexpected errors fail this check.
  const knownConsoleWarnings = [/The tag <.+?> is unrecognized in this browser\./];
  const realConsoleErrors = consoleErrors.filter((text) => !knownConsoleWarnings.some((pattern) => pattern.test(text)));
  const checks = {
    buttonStatus: statusSettled && (label === 'Copied' || label === 'Downloaded'),
    clipboardReadable: !clipboard.startsWith('ERROR'),
    hasHeaders: clipboard.includes('[Event "Export probe"]'),
    hasMovetext: /1\. f3 e5/.test(movetext) && movetext.includes('Qh4#'),
    hasAnnotation: /\$[1-6]|\{/.test(clipboard),
    noConsoleErrors: realConsoleErrors.length === 0
  };
  console.log('checks:', JSON.stringify(checks));
  console.log(`console errors: ${consoleErrors.length - realConsoleErrors.length} known/benign, ${realConsoleErrors.length} unexpected`);
  if (realConsoleErrors.length) console.log(`unexpected console errors:\n${realConsoleErrors.slice(0, 6).join('\n')}`);
  if (clipboard.startsWith('ERROR')) console.log(`clipboard error: ${clipboard}`);
  else console.log(`clipboard PGN (first 240 chars):\n${clipboard.slice(0, 240)}`);

  await browser.close();
  const passed = Object.values(checks).every(Boolean);
  console.log(passed ? 'PROBE PASS' : 'PROBE FAIL');
  // The npm dev server is a grandchild on Windows, so child.kill() alone leaves
  // Vite listening and the process alive; kill the tree and exit explicitly.
  for (const { child } of children) {
    try { child.kill(); } catch (_error) { /* already gone */ }
    if (child.pid) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  }
  process.exit(passed ? 0 : 1);
} catch (error) {
  console.error(`PROBE FAIL: ${error.message}`);
} finally {
  for (const { child } of children) {
    try { child.kill(); } catch (_error) { /* already gone */ }
    if (child.pid) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  }
}
process.exit(process.exitCode ?? 1);
