#!/usr/bin/env node
// TEMPORARY eval-bar DOM probe (not committed). Loads the Opera Game fixture
// through the real Import PGN -> Start review flow and prints, per ply/orientation/
// viewport: eval bar label, white fill %, and eval-bar vs stage-board boxes.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const webUrl = process.env.LAYOUT_WEB_URL || 'http://127.0.0.1:5173';
const apiUrl = process.env.LAYOUT_API_URL || 'http://127.0.0.1:5000';
const fixturePath = path.join(here, 'fixtures', 'opera-1858.pgn');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function probe(url, timeoutMs = 2000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try { const response = await fetch(url, { signal: controller.signal }); return response.ok || response.status < 500; }
  catch (_error) { return false; }
  finally { clearTimeout(timer); }
}
function startProcess(command, args, cwd, logLabel) {
  const child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], shell: false });
  const print = (chunk) => process.stderr.write(`[${logLabel}] ${chunk}`);
  child.stdout.on('data', print);
  child.stderr.on('data', print);
  return child;
}
async function ensureServers() {
  const started = [];
  const root = path.join(here, '..', '..');
  if (!(await probe(`${apiUrl}/api/health`))) {
    console.log(`Starting API server on ${apiUrl} ...`);
    started.push(startProcess(process.execPath, ['src/server.js'], path.join(root, 'apps', 'api'), 'api'));
  } else console.log(`Connecting to running API server at ${apiUrl}`);
  if (!(await probe(webUrl))) {
    console.log(`Starting Vite dev server on ${webUrl} ...`);
    started.push(startProcess(process.execPath, [require.resolve('vite/bin/vite.js'), '--host', '127.0.0.1'], path.join(here), 'web'));
  } else console.log(`Connecting to running dev server at ${webUrl}`);
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if ((await probe(`${apiUrl}/api/health`)) && (await probe(webUrl))) return started;
    await sleep(500);
  }
  throw new Error('Dev servers did not become ready within 90 seconds.');
}

const fixturePgn = fs.readFileSync(fixturePath, 'utf8');
const servers = await ensureServers();
const failures = [];
try {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript((depth) => { localStorage.setItem('openchesscoach.depth', String(depth)); }, 10);
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });

  await page.goto(`${webUrl}/review`, { waitUntil: 'networkidle', timeout: 60_000 });
  await page.getByRole('button', { name: 'Import PGN' }).click();
  await page.locator('.import-modal textarea').fill(fixturePgn);
  await page.getByRole('button', { name: 'Start review' }).click();
  await page.waitForSelector('.review-screen:not(.draft-review-screen) .review-aside .report', { timeout: 320_000 });
  await page.waitForTimeout(600);

  const plyCount = await page.evaluate(() => {
    const spans = document.querySelectorAll('.review-workspace .stage-footer span');
    const match = spans[spans.length - 1]?.textContent?.match(/(\d+) plies/);
    return match ? Number(match[1]) : 0;
  });
  console.log(`Review loaded: ${plyCount} plies.`);

  const measure = () => page.evaluate(() => {
    const bar = document.querySelector('.review-workspace .board-with-eval .eval-bar');
    const board = document.querySelector('.review-workspace .board-with-eval .stage-board');
    if (!bar || !board) return null;
    const white = bar.querySelector('.eval-bar-white');
    const labelEl = bar.querySelector('.eval-bar-label');
    const br = bar.getBoundingClientRect();
    const bb = board.getBoundingClientRect();
    const wr = white.getBoundingClientRect();
    const box = (r) => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) });
    return {
      testid: bar.getAttribute('data-testid'),
      labelTestid: labelEl ? labelEl.getAttribute('data-testid') : null,
      label: labelEl ? labelEl.textContent : null,
      aria: bar.getAttribute('aria-label'),
      fillPct: Math.round((wr.height / br.height) * 1000) / 10,
      barBox: box(br),
      boardBox: box(bb),
      heightDiff: Math.round(Math.abs(br.height - bb.height) * 10) / 10
    };
  });

  const goToPly = async (index) => {
    await page.keyboard.press('ArrowUp'); // reset to start position
    for (let step = 0; step <= index; step += 1) await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(600); // let the 0.45s fill transition settle
  };

  const sampleIndices = [-1, 0, 5, 10, 20, plyCount - 1];
  for (const viewport of [{ name: '1440x900', width: 1440, height: 900 }, { name: '390x844', width: 390, height: 844 }]) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.waitForTimeout(350);
    for (const orientation of ['normal', 'flipped']) {
      if (orientation === 'flipped') {
        await page.getByRole('button', { name: 'Flip board' }).click();
        await page.waitForTimeout(600);
      }
      console.log(`\n=== ${viewport.name} | ${orientation} ===`);
      for (const index of sampleIndices) {
        await goToPly(index);
        const data = await measure();
        if (!data) { console.log(`ply ${index}: EVAL BAR NOT FOUND`); failures.push(`${viewport.name}/${orientation}/ply ${index}: bar not found`); continue; }
        const tag = index === -1 ? 'start position' : index === plyCount - 1 ? 'FINAL MOVE (mate)' : `ply ${index}`;
        console.log(`${tag}: label="${data.label}" fill=${data.fillPct}% aria="${data.aria}"`);
        console.log(`  eval-bar ${JSON.stringify(data.barBox)} | board ${JSON.stringify(data.boardBox)} | heightDiff=${data.heightDiff}px`);
        if (data.heightDiff > 2) failures.push(`${viewport.name}/${orientation}/${tag}: eval-bar height differs from board by ${data.heightDiff}px (>2px)`);
        if (data.fillPct > 100.05 || data.fillPct < -0.05) failures.push(`${viewport.name}/${orientation}/${tag}: fill ${data.fillPct}% out of range`);
      }
      if (orientation === 'flipped') {
        await page.getByRole('button', { name: 'Flip board' }).click();
        await page.waitForTimeout(600);
      }
    }
  }
  // Draft (unanalyzed) view: the bar must exist as a neutral empty bar.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: 'New review' }).click();
  await page.waitForSelector('.review-screen.draft-review-screen', { timeout: 15_000 });
  await page.waitForTimeout(400);
  const draft = await page.evaluate(() => {
    const bar = document.querySelector('.draft-review-screen .eval-bar');
    if (!bar) return null;
    const br = bar.getBoundingClientRect();
    const board = document.querySelector('.draft-review-screen .stage-board')?.getBoundingClientRect();
    const white = bar.querySelector('.eval-bar-white');
    return {
      testid: bar.getAttribute('data-testid'),
      className: bar.className,
      labelEl: !!bar.querySelector('.eval-bar-label'),
      aria: bar.getAttribute('aria-label'),
      fillPct: Math.round((white.getBoundingClientRect().height / br.height) * 1000) / 10,
      barH: Math.round(br.height), boardH: board ? Math.round(board.height) : null
    };
  });
  console.log('\n=== draft (unanalyzed) view | 1440x900 ===');
  console.log(draft ? `neutral empty bar: class="${draft.className}" aria="${draft.aria}" fill=${draft.fillPct}% labelPresent=${draft.labelEl} barH=${draft.barH} boardH=${draft.boardH}` : 'EVAL BAR NOT FOUND in draft view');
  if (!draft) failures.push('draft view: eval bar not found');
  else if (draft.fillPct > 0.05) failures.push(`draft view: fill ${draft.fillPct}% (expected 0)`);

  console.log('\nconsole errors: ' + (consoleErrors.length ? consoleErrors.join(' | ') : 'none'));
  if (consoleErrors.length) failures.push('console errors present');
  await browser.close();
} finally {
  for (const server of servers) if (!server.killed) server.kill();
}
if (failures.length) {
  console.log(`\nPROBE FAILED (${failures.length}):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
}
console.log('\nPROBE PASSED');
