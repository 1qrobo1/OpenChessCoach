#!/usr/bin/env node
// capture-b3.mjs — screenshot capture for MANUAL visual review (Track B4a).
//
// Loads the review UI against a fully route-mocked API: no real Stockfish
// run, no network beyond the local Vite dev server, no app-code changes.
// Reviews are fulfilled from synthetic payloads hand-built in this script
// (same record shape probe-states validated against the real API), and
// /api/health is mocked so the engine status chip shows its normal state.
//
// Output: apps/web/screenshots/b3/*.png at 1440x900 (desktop) and 390x844
// (mobile) for the draft screen, the import modal, the analysis progress row,
// the engine-failure notice, the summary screen, the move-by-move review,
// the flipped board, and the 142-ply long game. The PNGs are for human
// review only and are never committed.
//
// Run with: npm run capture:b3   (from apps/web; WEB_PORT selects the port,
// default track port 5202 via vite.track.config.js).

import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { Chess } from 'chess.js';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const webPort = Number(process.env.WEB_PORT || 5202);
const webUrl = 'http://127.0.0.1:' + webPort;
const outDir = path.join(here, '..', 'screenshots', 'b3');
const shortFixturePath = path.join(here, '..', 'fixtures', 'review-fixture.pgn');
const longFixturePath = path.join(here, '..', 'fixtures', 'long-game.pgn');

const VIEWPORTS = [
  { tag: 'desktop', width: 1440, height: 900 },
  { tag: 'mobile', width: 390, height: 844 }
];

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
  const child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], shell: false, env: { ...process.env, ...env } });
  const print = (chunk) => process.stderr.write('[' + logLabel + '] ' + chunk);
  child.stdout.on('data', print);
  child.stderr.on('data', print);
  return child;
}

// Vite only: everything the app asks the API for is mocked in the browser,
// so no API server (and no engine) is ever started.
async function ensureVite() {
  const started = [];
  if (!(await probe(webUrl))) {
    console.log('Starting Vite dev server on ' + webUrl + ' ...');
    const viteBin = path.join(path.dirname(require.resolve('vite/package.json')), 'bin', 'vite.js');
    started.push(startProcess(process.execPath, [viteBin, '--host', '127.0.0.1'], path.join(here, '..'), 'web'));
  } else {
    console.log('Connecting to running dev server at ' + webUrl);
  }
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    if (await probe(webUrl)) return started;
    await sleep(500);
  }
  throw new Error('Vite dev server did not become ready within 90 seconds.');
}

// --- synthetic review payloads ------------------------------------------------
// The record/engine/classification field names below are the ones the review
// UI reads (validated in B3's probe-states against a real API response):
// san/color/moveNumber/fen/prevFen, engineBefore/After.rawCp/score/mate,
// classification.type/winDrop/afterCp/bestMoveUci, plus top-level pgn (clocks
// parse from its [%clk] comments), headers, and per-side summaries.

function parsePgnHeaders(pgn) {
  const headers = {};
  for (const line of String(pgn).split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) continue;
    const keyEnd = trimmed.indexOf(' ');
    const firstQuote = trimmed.indexOf('"');
    const lastQuote = trimmed.lastIndexOf('"');
    if (keyEnd < 2 || firstQuote < 0 || lastQuote <= firstQuote) continue;
    headers[trimmed.slice(1, keyEnd)] = trimmed.slice(firstQuote + 1, lastQuote);
  }
  return headers;
}

function replayMoves(pgn) {
  const parsed = new Chess();
  parsed.loadPgn(pgn);
  const replay = new Chess();
  const moves = [];
  for (const san of parsed.history()) {
    const prevFen = replay.fen();
    const move = replay.move(san);
    moves.push({ san: move.san, color: move.color, moveNumber: Math.floor(moves.length / 2) + 1, prevFen, fen: replay.fen() });
  }
  return moves;
}

const scoreText = (cp, mate) => (mate ? '#M' + Math.abs(mate) : (cp > 0 ? '+' : '') + (cp / 100).toFixed(1));

function makeRecord(move, beforeCp, afterCp, type, winDrop, options = {}) {
  const mate = options.mate || null;
  return {
    san: move.san,
    color: move.color,
    moveNumber: move.moveNumber,
    fen: move.fen,
    prevFen: move.prevFen,
    engineBefore: { rawCp: beforeCp, score: scoreText(beforeCp), mate: null, depth: 12 },
    engineAfter: { rawCp: afterCp, score: scoreText(afterCp, mate), mate, depth: 12 },
    classification: {
      type,
      label: type.charAt(0).toUpperCase() + type.slice(1),
      winDrop,
      afterCp,
      centipawnLoss: Math.max(0, afterCp - beforeCp),
      loss: Math.max(0, afterCp - beforeCp),
      ...(options.bestMoveUci ? { bestMoveUci: options.bestMoveUci } : {})
    }
  };
}

// The 7-ply fixture story: opening book moves, a careless 3...Nf6 blunder,
// and the 4.Qxf7# mate saturating the eval bar.
function buildShortPayload(pgn) {
  const moves = replayMoves(pgn);
  const plan = [
    { type: 'book', cp: 30, drop: 0.3 },
    { type: 'book', cp: 28, drop: 0.2 },
    { type: 'good', cp: 45, drop: 0.6 },
    { type: 'best', cp: 40, drop: 0.3 },
    { type: 'excellent', cp: 55, drop: 0.5 },
    { type: 'blunder', cp: 320, drop: 28.4, bestMoveUci: 'd8e7' },
    { type: 'brilliant', cp: 10000, drop: 35.0, mate: 1 }
  ];
  if (moves.length !== plan.length) throw new Error('short fixture changed: expected ' + plan.length + ' plies, got ' + moves.length);
  const records = moves.map((move, index) => makeRecord(
    move,
    index === 0 ? 30 : plan[index - 1].cp,
    plan[index].cp,
    plan[index].type,
    plan[index].drop,
    plan[index]
  ));
  return {
    pgn,
    headers: parsePgnHeaders(pgn),
    records,
    summaries: { w: { accuracy: 91.7, gameRating: 1936 }, b: { accuracy: 68.3, gameRating: 1568 } }
  };
}

// The 142-ply long game: a smooth evaluation wave with cycling grades so the
// graph, key moments, and phase grades all have plausible data.
function buildLongPayload(pgn) {
  const moves = replayMoves(pgn);
  const wave = (i) => Math.round(150 * Math.sin(i / 11) + 30 * Math.sin(i / 3.2) + 20);
  const types = ['best', 'excellent', 'good', 'inaccuracy', 'mistake', 'blunder', 'great'];
  const defenses = ['d8e7', 'e7e5', 'g8f6', 'c7c5', 'h7h6', 'b7b6'];
  const records = moves.map((move, index) => {
    const beforeCp = wave(index - 1);
    const afterCp = wave(index);
    const type = index < 8 ? 'book' : types[index % types.length];
    const wantsArrow = ['inaccuracy', 'mistake', 'blunder'].includes(type);
    return makeRecord(move, beforeCp, afterCp, type,
      Number((Math.abs(afterCp - beforeCp) / 10).toFixed(1)),
      wantsArrow ? { bestMoveUci: defenses[index % defenses.length] } : {});
  });
  return {
    pgn,
    headers: parsePgnHeaders(pgn),
    records,
    summaries: { w: { accuracy: 78.5, gameRating: 1655 }, b: { accuracy: 74.2, gameRating: 1610 } }
  };
}

// --- page scaffolding ----------------------------------------------------------

const consoleNotes = [];

async function freshPage(browser, viewport) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1
  });
  await context.addInitScript(() => {
    localStorage.clear();
    localStorage.setItem('openchesscoach.depth', '10');
  });
  const page = await context.newPage();
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (text.includes('is unrecognized in this browser')) return;
    consoleNotes.push(viewport.tag + ': ' + text);
  });
  page.on('pageerror', (error) => consoleNotes.push(viewport.tag + ' pageerror: ' + error.message));
  // The engine status chip polls health; a static online answer keeps the
  // screenshots in the app's normal "engine ready" state without any engine.
  await page.route(webUrl + '/api/health', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, engine: 'stockfish' })
  }));
  await page.goto(webUrl + '/review', { waitUntil: 'networkidle', timeout: 60000 });
  await page.getByRole('button', { name: 'Import PGN' }).waitFor({ timeout: 20000 });
  return { context, page };
}

async function openImport(page, pgn) {
  await page.getByRole('button', { name: 'Import PGN' }).click();
  await page.locator('.import-modal textarea').fill(pgn);
}

const fulfillReview = (page, payload) =>
  page.route(webUrl + '/api/review', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify(payload)
  }));

const waitForSummary = (page) =>
  page.waitForSelector('[data-testid="review-summary"]', { timeout: 30000 });

const shotName = (subject, viewport) =>
  'b3-' + subject + '-' + viewport.tag + '-' + viewport.width + 'x' + viewport.height + '.png';

async function capture(page, subject, viewport) {
  const file = path.join(outDir, shotName(subject, viewport));
  await page.screenshot({ path: file });
  console.log('  saved ' + shotName(subject, viewport));
}

// --- per-viewport capture flow --------------------------------------------------

async function captureViewport(browser, viewport, shortPgn, longPgn, shortPayload, longPayload) {
  console.log('\n=== ' + viewport.tag + ' ' + viewport.width + 'x' + viewport.height + ' ===');

  // Draft screen, import modal, and the analysis progress row (held request,
  // modal closed so the draft status row with the progress is fully visible).
  {
    const { context, page } = await freshPage(browser, viewport);
    await capture(page, 'draft', viewport);
    await openImport(page, shortPgn);
    await capture(page, 'import', viewport);
    const held = [];
    await page.route(webUrl + '/api/review', (route) => { held.push(route); });
    await page.getByRole('button', { name: 'Start review' }).click();
    await page.waitForSelector('[data-testid="review-progress"]', { timeout: 15000 });
    await page.getByRole('button', { name: 'Close game importer' }).click();
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const elapsed = await page.evaluate(() =>
        (document.querySelector('[data-testid="review-progress-elapsed"]') || {}).textContent || '');
      if (elapsed && elapsed !== '0s' && elapsed !== '1s') break;
      await sleep(500);
    }
    await capture(page, 'progress', viewport);
    for (const route of held) { try { await route.abort(); } catch (_error) { /* gone */ } }
    await context.close();
  }

  // Engine-failure notice: a 500 from the API layer, modal closed so the
  // status-row notice is fully visible on the draft screen.
  {
    const { context, page } = await freshPage(browser, viewport);
    await page.route(webUrl + '/api/review', (route) => route.fulfill({
      status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Stockfish is not responding.' })
    }));
    await openImport(page, shortPgn);
    await page.getByRole('button', { name: 'Start review' }).click();
    await page.waitForSelector('[data-testid="review-message"]', { timeout: 30000 });
    await page.getByRole('button', { name: 'Close game importer' }).click();
    await capture(page, 'error', viewport);
    await context.close();
  }

  // Summary, move-by-move review (on the blunder ply so the badge and the
  // best-move arrow show), and the flipped board — one continuous flow.
  {
    const { context, page } = await freshPage(browser, viewport);
    await fulfillReview(page, shortPayload);
    await openImport(page, shortPgn);
    await page.getByRole('button', { name: 'Start review' }).click();
    await waitForSummary(page);
    await capture(page, 'summary', viewport);
    await page.locator('[data-testid="start-review"]').click();
    await page.waitForSelector('.review-workspace [data-testid="move-list-panel"]', { timeout: 20000 });
    await page.locator('[data-testid="move-list-move"]', { hasText: 'Nf6' }).last().click();
    await sleep(400);
    await capture(page, 'review', viewport);
    await page.getByRole('button', { name: 'Flip board' }).click();
    await sleep(400);
    await capture(page, 'flipped', viewport);
    await context.close();
  }

  // The 142-ply long game in the move view (long move list + full graph),
  // parked on a mid-game ply so the graph marker and active row are visible.
  {
    const { context, page } = await freshPage(browser, viewport);
    await fulfillReview(page, longPayload);
    await openImport(page, longPgn);
    await page.getByRole('button', { name: 'Start review' }).click();
    await waitForSummary(page);
    await page.locator('[data-testid="start-review"]').click();
    await page.waitForSelector('.review-workspace [data-testid="move-list-panel"]', { timeout: 20000 });
    await page.locator('[data-testid="move-list-last"]').click();
    await sleep(400);
    await capture(page, 'long', viewport);
    await context.close();
  }
}

// --- main ------------------------------------------------------------------------

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const shortPgn = fs.readFileSync(shortFixturePath, 'utf8');
  const longPgn = fs.readFileSync(longFixturePath, 'utf8');
  const shortPayload = buildShortPayload(shortPgn);
  const longPayload = buildLongPayload(longPgn);
  const servers = await ensureVite();
  const browser = await chromium.launch();
  try {
    for (const viewport of VIEWPORTS) {
      await captureViewport(browser, viewport, shortPgn, longPgn, shortPayload, longPayload);
    }
    await browser.close();
  } finally {
    for (const server of servers) if (!server.killed) server.kill();
  }
  console.log('\nconsole errors seen (informational): ' + (consoleNotes.length ? '' : 'none'));
  for (const note of consoleNotes) console.log('  ' + note);
  console.log('CAPTURE DONE -> ' + path.relative(process.cwd(), outDir));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
