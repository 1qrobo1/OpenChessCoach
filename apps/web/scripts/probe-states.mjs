#!/usr/bin/env node
// probe:states — DOM probe for the review screen's request and performance
// states (Track B3). TEXT ONLY: verifies state handling, not visuals.
//
// Scenarios, each on a fresh page with a cleared library:
//   1 success        — real API review (depth 10, short fixture) behind a
//                      briefly delayed route: the progress row appears, the
//                      elapsed counter ticks, the import tabs lock, and the
//                      review lands on the summary. The response is captured
//                      and becomes the template for every later scenario.
//   2 malformed PGN  — real API 400: error notice (role=alert), no stuck
//                      progress, Start re-enabled; a review started right
//                      after the error proves recovery.
//   3 engine failure — 500 with an error body: the API message is surfaced,
//                      no stuck progress, controls recover.
//   4 timeout        — the request dies with a network-level timeout: a
//                      clear error state, no stuck spinner. (The client's
//                      own 300s deadline is covered by unit tests; it cannot
//                      be waited out inside a probe.)
//   5 cancel         — held request: progress shows, elapsed ticks, Cancel
//                      removes the progress row and posts an info notice
//                      (role=status) without leaving a stuck button.
//   6 partial        — a 200 response whose records cover only the first 3
//                      plies: summary and move view render, 3 move entries,
//                      no NaN anywhere, no console errors.
//   7 stale switch   — review A held, a different game (B) started right
//                      after: A is abandoned, B renders, and A's late result
//                      never replaces B.
//   8 double click   — five rapid clicks on Start review: exactly one
//                      /api/review request leaves the page.
//   9 long game      — synthetic 142-ply review (captured record shape, long
//                      game fixture moves): move-view render time measured
//                      and reported (virtualization only needed if slow),
//                      graph renders one point per ply, no NaN, and autoplay
//                      pauses cleanly, restarts from the end by design, and
//                      leaves nothing advancing after the workspace unmounts.
//
// Run with: npm run probe:states   (from apps/web)
// WEB_PORT/API_PORT move this probe's OWN dev servers onto assigned track
// ports; LAYOUT_WEB_URL/LAYOUT_API_URL connect to already-running servers.
// Exits non-zero when any hard check fails.

import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { Chess } from 'chess.js';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const webPort = Number(process.env.WEB_PORT || 5173);
const apiPort = Number(process.env.API_PORT || 5000);
const webUrl = process.env.LAYOUT_WEB_URL || 'http://127.0.0.1:' + webPort;
const apiUrl = process.env.LAYOUT_API_URL || 'http://127.0.0.1:' + apiPort;
const shortFixturePath = path.join(here, '..', 'fixtures', 'review-fixture.pgn');
const longFixturePath = path.join(here, '..', 'fixtures', 'long-game.pgn');
const reviewTimeoutMs = 320000;
const failures = [];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function check(name, ok, detail) {
  const suffix = detail === undefined ? '' : ' — ' + detail;
  console.log('  ' + (ok ? 'OK  ' : 'FAIL') + ' ' + name + suffix);
  if (!ok) failures.push(name + suffix);
  return ok;
}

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

async function ensureServers() {
  const started = [];
  const root = path.join(here, '..', '..', '..');
  if (!(await probe(apiUrl + '/api/health'))) {
    console.log('Starting API server on ' + apiUrl + ' ...');
    started.push(startProcess(process.execPath, ['src/server.js'], path.join(root, 'apps', 'api'), 'api', {
      PORT: String(apiPort),
      ALLOWED_ORIGINS: 'http://localhost:' + webPort + ',http://127.0.0.1:' + webPort
    }));
  } else {
    console.log('Connecting to running API server at ' + apiUrl);
  }
  if (!(await probe(webUrl))) {
    console.log('Starting Vite dev server on ' + webUrl + ' ...');
    const viteBin = path.join(path.dirname(require.resolve('vite/package.json')), 'bin', 'vite.js');
    started.push(startProcess(process.execPath, [viteBin, '--host', '127.0.0.1'], path.join(here, '..'), 'web'));
  } else {
    console.log('Connecting to running dev server at ' + webUrl);
  }
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    if ((await probe(apiUrl + '/api/health')) && (await probe(webUrl))) return started;
    await sleep(500);
  }
  throw new Error('Dev servers did not become ready within 90 seconds.');
}

// --- page scaffolding -------------------------------------------------------

// The known benign console noise: React logs its format specifiers literally
// for the intentional chessground-style <piece> element.
const benignConsole = (text) => text.includes('is unrecognized in this browser');

// seedLibraryJson (optional): a JSON string for the localStorage review
// library, so a scenario can start with a saved game present.
async function openDraft(browser, label, seedLibraryJson, tolerateResourceErrors) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript((seed) => {
    localStorage.clear();
    localStorage.setItem('openchesscoach.depth', '10');
    if (seed) localStorage.setItem('openchesscoach.library', seed);
  }, seedLibraryJson);
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('console', (message) => {
    if (message.type() !== 'error' || benignConsole(message.text())) return;
    if (tolerateResourceErrors && message.text().startsWith('Failed to load resource')) return;
    consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => consoleErrors.push('pageerror: ' + error.message));
  await page.goto(webUrl + '/review', { waitUntil: 'networkidle', timeout: 60000 });
  await page.getByRole('button', { name: 'Import PGN' }).waitFor({ timeout: 20000 });
  console.log('\n=== ' + label + ' ===');
  return { context, page, consoleErrors, label };
}

async function finishScenario(scenario) {
  check(scenario.label + ': no console errors', scenario.consoleErrors.length === 0,
    scenario.consoleErrors.join(' | ') || 'none');
  await scenario.context.close();
}

async function startImportedReview(page, pgn) {
  await page.getByRole('button', { name: 'Import PGN' }).click();
  await page.locator('.import-modal textarea').fill(pgn);
  await page.getByRole('button', { name: 'Start review' }).click();
}

// The draft screen shows the message both in the status row and inside the
// import modal; the first match is enough for presence/role checks.
const readNotice = (page) => page.evaluate(() => {
  const node = document.querySelector('[data-testid="review-message"]');
  return node ? { text: node.textContent.trim(), role: node.getAttribute('role') } : null;
});

const progressState = (page) => page.evaluate(() => ({
  visible: Boolean(document.querySelector('[data-testid="review-progress"]')),
  elapsed: (document.querySelector('[data-testid="review-progress-elapsed"]') || {}).textContent || null,
  cancelVisible: Boolean(document.querySelector('[data-testid="review-cancel"]'))
}));

const startButtonState = (page) => page.evaluate(() => {
  const buttons = Array.from(document.querySelectorAll('.import-modal button'));
  const button = buttons.find((b) => /Start review|Analyzing/.test(b.textContent));
  return button ? { text: button.textContent.trim(), disabled: button.disabled } : null;
});

const tabsLocked = (page) => page.evaluate(() => {
  const tabs = Array.from(document.querySelectorAll('.import-tabs button'));
  return tabs.length >= 2 && tabs.every((tab) => tab.disabled);
});

// Route helper: exact-URL match, so /api/health and other endpoints pass
// through untouched.
function reviewRoute(page, handler) {
  return page.route(webUrl + '/api/review', handler);
}

function fulfillJson(route, status, body) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

// Captures the first successful /api/review response seen by the page.
function captureReviewResponse(page) {
  const state = { captured: null };
  page.on('response', async (response) => {
    if (state.captured) return;
    let url;
    try { url = new URL(response.url()); } catch (_error) { return; }
    if (url.pathname !== '/api/review' || response.status() !== 200) return;
    try { state.captured = await response.json(); } catch (_error) { /* not JSON */ }
  });
  return state;
}

const waitForSummary = (page, timeout = reviewTimeoutMs) =>
  page.waitForSelector('[data-testid="review-summary"]', { timeout });

const activePly = (page) => page.evaluate(() => {
  const active = document.querySelector('.review-move-list .move-entry.active');
  return active ? Number(active.getAttribute('data-ply')) : null;
});

// --- synthetic long-game payload -------------------------------------------
// Every synthetic record is a deep clone of a captured real record (the
// exact engine/classification shape is preserved) with the long-game move
// data and a deterministic evaluation wave replacing the fields the review
// screen reads: san/color/moveNumber/fen/prevFen, engine rawCp, and the
// classification type/winDrop/afterCp.

function replayMoves(pgn) {
  const parsed = new Chess();
  parsed.loadPgn(pgn);
  const replay = new Chess();
  const moves = [];
  for (const san of parsed.history()) {
    const prevFen = replay.fen();
    const move = replay.move(san);
    moves.push({
      san: move.san,
      color: move.color,
      moveNumber: Math.floor(moves.length / 2) + 1,
      prevFen,
      fen: replay.fen()
    });
  }
  return moves;
}

function buildLongPayload(captured, moves) {
  if (!captured || !Array.isArray(captured.records) || !captured.records.length) {
    throw new Error('captured review payload has no records to template from');
  }
  const wave = (i) => Math.round(150 * Math.sin(i / 11) + 30 * Math.sin(i / 3.2) + 20);
  const types = ['best', 'excellent', 'good', 'inaccuracy', 'mistake', 'blunder', 'great'];
  const records = moves.map((move, index) => {
    const template = captured.records[index % captured.records.length];
    const record = JSON.parse(JSON.stringify(template));
    const beforeCp = wave(index - 1);
    const afterCp = wave(index);
    // The first eight plies stay book moves so the Opening phase has the
    // same shape a real game would; later plies cycle through grades.
    const type = index < 8 ? 'book' : types[index % types.length];
    Object.assign(record, {
      san: move.san,
      color: move.color,
      moveNumber: move.moveNumber,
      fen: move.fen,
      prevFen: move.prevFen
    });
    if (record.engineBefore) Object.assign(record.engineBefore, { rawCp: beforeCp, mate: null });
    if (record.engineAfter) Object.assign(record.engineAfter, { rawCp: afterCp, mate: null });
    if (record.classification) {
      Object.assign(record.classification, {
        type,
        label: type.charAt(0).toUpperCase() + type.slice(1),
        winDrop: Number((Math.abs(afterCp - beforeCp) / 10).toFixed(1)),
        afterCp
      });
    }
    return record;
  });
  const payload = JSON.parse(JSON.stringify(captured));
  payload.records = records;
  if (payload.headers) {
    Object.assign(payload.headers, {
      White: 'LongGameLucy',
      Black: 'LongGameBob',
      WhiteElo: '1500',
      BlackElo: '1500',
      Result: '*'
    });
  }
  return payload;
}

// --- scenarios ---------------------------------------------------------------

// 1. The real-API success path (also captures the payload template).
async function scenarioSuccess(browser, shortPgn) {
  const scenario = await openDraft(browser, '1. success (real API, delayed route)');
  const { page } = scenario;
  const captured = captureReviewResponse(page);
  let delayedOnce = false;
  await reviewRoute(page, async (route) => {
    if (!delayedOnce) {
      delayedOnce = true;
      await sleep(3500);
    }
    await route.continue();
  });
  await startImportedReview(page, shortPgn);
  const progress = await page.waitForSelector('[data-testid="review-progress"]', { timeout: 15000 });
  check('progress row appears while analyzing', Boolean(progress));
  let elapsedTicked = false;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const state = await progressState(page);
    if (state.elapsed && state.elapsed !== '0s') { elapsedTicked = true; break; }
    await sleep(500);
  }
  check('elapsed counter ticks', elapsedTicked);
  check('import tabs locked while analyzing', await tabsLocked(page));
  check('cancel control offered while analyzing', (await progressState(page)).cancelVisible);
  await waitForSummary(page);
  check('review lands on the summary', true);
  const notice = await readNotice(page);
  check('no error notice after success', notice === null, JSON.stringify(notice));
  const noNaN = await page.evaluate(() => !document.body.innerText.includes('NaN'));
  check('summary renders without NaN', noNaN);
  const payload = captured.captured;
  check('captured the real /api/review payload for later scenarios',
    Boolean(payload && Array.isArray(payload.records) && payload.records.length > 0),
    payload ? payload.records.length + ' records' : 'nothing captured');
  await finishScenario(scenario);
  return payload;
}

// 2. Malformed and empty PGNs against the real API, then a clean recovery.
async function scenarioMalformed(browser, shortPgn, captured) {
  const scenario = await openDraft(browser, '2. malformed PGN (real 400)', null, true);
  const { page } = scenario;
  await reviewRoute(page, async (route) => {
    let body = null;
    try { body = route.request().postDataJSON(); } catch (_error) { /* no body */ }
    if (body && String(body.pgn || '').includes('Qxf7')) await fulfillJson(route, 200, captured);
    else await route.continue();
  });
  // Garbage movetext: the parser message varies by input, so assert the
  // error-state contract, not the copy.
  await startImportedReview(page, 'this is not a pgn at all');
  await page.waitForSelector('[data-testid="review-message"]', { timeout: 30000 });
  let notice = await readNotice(page);
  check('garbage PGN surfaces a parser error as an alert',
    Boolean(notice && notice.text.length > 0 && notice.role === 'alert'), JSON.stringify(notice));
  check('no stuck progress after the parser error', !(await progressState(page)).visible);
  // A well-formed PGN with no moves: the API message is deterministic.
  await page.locator('.import-modal textarea').fill('*');
  await page.getByRole('button', { name: 'Start review' }).click();
  await page.waitForFunction(() => {
    const node = document.querySelector('[data-testid="review-message"]');
    return Boolean(node && /playable moves/.test(node.textContent));
  }, null, { timeout: 30000 });
  notice = await readNotice(page);
  check('empty PGN surfaces the no-playable-moves API error',
    Boolean(notice && /playable moves/.test(notice.text)), JSON.stringify(notice));
  check('empty PGN notice is an alert', notice && notice.role === 'alert', notice ? notice.role : 'none');
  check('no stuck progress after the empty-PGN error', !(await progressState(page)).visible);
  const startButton = await startButtonState(page);
  check('Start review re-enabled after the error',
    Boolean(startButton && !startButton.disabled && startButton.text === 'Start review'),
    JSON.stringify(startButton));
  // Recovery: a real review started right after the errors must succeed.
  await page.locator('.import-modal textarea').fill(shortPgn);
  await page.getByRole('button', { name: 'Start review' }).click();
  await waitForSummary(page, 60000);
  check('a review started after the error succeeds (recovery)', true);
  await finishScenario(scenario);
}

// 3. Engine failure: a 500 with an error body from the API layer.
async function scenarioEngineFailure(browser, shortPgn) {
  const scenario = await openDraft(browser, '3. engine failure (500)', null, true);
  const { page } = scenario;
  await reviewRoute(page, (route) => fulfillJson(route, 500, { error: 'Stockfish is not responding.' }));
  await startImportedReview(page, shortPgn);
  await page.waitForSelector('[data-testid="review-message"]', { timeout: 30000 });
  const notice = await readNotice(page);
  check('engine failure message is surfaced', Boolean(notice && notice.text.includes('Stockfish is not responding.')),
    JSON.stringify(notice));
  check('engine failure notice is an alert', notice && notice.role === 'alert', notice ? notice.role : 'none');
  check('no stuck progress after engine failure', !(await progressState(page)).visible);
  const startButton = await startButtonState(page);
  check('Start review re-enabled after engine failure',
    Boolean(startButton && !startButton.disabled && startButton.text === 'Start review'),
    JSON.stringify(startButton));
  await finishScenario(scenario);
}

// 4. Timeout: the request dies at the network level mid-flight.
async function scenarioTimeout(browser, shortPgn) {
  const scenario = await openDraft(browser, '4. timeout (request dies mid-flight)', null, true);
  const { page } = scenario;
  await reviewRoute(page, (route) => route.abort('timedout'));
  await startImportedReview(page, shortPgn);
  await page.waitForSelector('[data-testid="review-message"]', { timeout: 30000 });
  const notice = await readNotice(page);
  check('timeout leaves a visible error notice', Boolean(notice && notice.text.length > 0),
    JSON.stringify(notice));
  check('timeout notice is an alert', notice && notice.role === 'alert', notice ? notice.role : 'none');
  check('no stuck progress after timeout', !(await progressState(page)).visible);
  const startButton = await startButtonState(page);
  check('Start review re-enabled after timeout',
    Boolean(startButton && !startButton.disabled && startButton.text === 'Start review'),
    JSON.stringify(startButton));
  await finishScenario(scenario);
}

// 5. Cancel while the engine is analyzing: a held request stands in for a
//    long engine run so the probe stays deterministic; the client-side
//    behavior (abort, notice, unlock) is identical.
async function scenarioCancel(browser, shortPgn) {
  const scenario = await openDraft(browser, '5. cancel while analyzing', null, true);
  const { page } = scenario;
  const held = [];
  await reviewRoute(page, (route) => { held.push(route); });
  await startImportedReview(page, shortPgn);
  await page.waitForSelector('[data-testid="review-progress"]', { timeout: 15000 });
  let elapsedTicked = false;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const state = await progressState(page);
    if (state.elapsed && state.elapsed !== '0s') { elapsedTicked = true; break; }
    await sleep(500);
  }
  check('elapsed counter ticks before cancel', elapsedTicked);
  check('import tabs locked while analyzing', await tabsLocked(page));
  await page.locator('.import-modal [data-testid="review-cancel"]').click();
  let gone = false;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    if (!(await progressState(page)).visible) { gone = true; break; }
    await sleep(250);
  }
  check('progress row disappears after cancel', gone);
  const notice = await readNotice(page);
  check('cancel posts an info notice', Boolean(notice && notice.text === 'Review cancelled.'),
    JSON.stringify(notice));
  check('cancel notice is a polite status', notice && notice.role === 'status', notice ? notice.role : 'none');
  const startButton = await startButtonState(page);
  check('Start review re-enabled after cancel',
    Boolean(startButton && !startButton.disabled && startButton.text === 'Start review'),
    JSON.stringify(startButton));
  for (const route of held) { try { await route.abort(); } catch (_error) { /* already gone */ } }
  await finishScenario(scenario);
}

// 6. Partial results: records stop after ply 3 of a 7-ply game.
async function scenarioPartial(browser, shortPgn, captured) {
  const scenario = await openDraft(browser, '6. partial results (records stop at ply 3)');
  const { page } = scenario;
  const partial = JSON.parse(JSON.stringify(captured));
  partial.records = partial.records.slice(0, 3);
  await reviewRoute(page, (route) => fulfillJson(route, 200, partial));
  await startImportedReview(page, shortPgn);
  await waitForSummary(page, 60000);
  const summaryNaN = await page.evaluate(() => !document.body.innerText.includes('NaN'));
  check('partial summary renders without NaN', summaryNaN);
  await page.locator('[data-testid="start-review"]').click();
  await page.waitForSelector('.review-workspace [data-testid="move-list-panel"]', { timeout: 20000 });
  const moveCount = await page.evaluate(() =>
    document.querySelectorAll('.review-move-list .move-entry[data-ply]').length);
  check('partial move view lists exactly the delivered records', moveCount === 4,
    moveCount + ' entries (start + ' + (moveCount - 1) + ' plies)');
  const bodyNaN = await page.evaluate(() => !document.body.innerText.includes('NaN'));
  check('partial move view renders without NaN', bodyNaN);
  const stageFooter = await page.evaluate(() =>
    Array.from(document.querySelectorAll('.stage-footer span'))
      .map((node) => node.textContent).find((text) => /plies reviewed/.test(text)) || null);
  check('ply counter reflects the partial record count', /3 plies reviewed/.test(stageFooter || ''),
    JSON.stringify(stageFooter));
  await finishScenario(scenario);
}

// 7. Stale switch: a review is analyzing when the user opens a saved library
//    game. The running analysis must be abandoned and its result must never
//    replace the opened game.
async function scenarioStaleSwitch(browser, shortPgn, longPayload) {
  const seed = JSON.stringify([{
    id: 1,
    sourceKey: 'seed-long',
    title: 'LongGameLucy vs LongGameBob',
    review: longPayload
  }]);
  const scenario = await openDraft(browser, '7. stale switch (library open mid-analysis)', seed, true);
  const { page } = scenario;
  const held = [];
  await reviewRoute(page, (route) => { held.push(route); });
  await startImportedReview(page, shortPgn);
  await page.waitForSelector('[data-testid="review-progress"]', { timeout: 15000 });
  await page.getByRole('button', { name: 'Game library' }).click();
  await page.locator('.library-row').first().waitFor({ timeout: 20000 });
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await waitForSummary(page, 20000);
  const headerTitle = () => page.evaluate(() =>
    (document.querySelector('.review-game-title strong') || {}).textContent || '');
  const opened = await headerTitle();
  check('opening a library game mid-analysis shows that game',
    opened.includes('LongGameLucy'), JSON.stringify(opened));
  // The abandoned request would answer eventually; nothing may overwrite the
  // opened game in the meantime.
  await sleep(2500);
  const still = await headerTitle();
  check('the abandoned analysis never replaces the opened game',
    still.includes('LongGameLucy'), JSON.stringify(still));
  for (const route of held) { try { await route.abort(); } catch (_error) { /* already gone */ } }
  await finishScenario(scenario);
}

// 8. Double click: five SYNCHRONOUS clicks fire before React can re-render,
// so the in-flight guard in runReview is the only line under test.
async function scenarioDoubleClick(browser, shortPgn, captured) {
  const scenario = await openDraft(browser, '8. double click dedup');
  const { page } = scenario;
  let requests = 0;
  await reviewRoute(page, (route) => {
    requests += 1;
    return fulfillJson(route, 200, captured);
  });
  await page.getByRole('button', { name: 'Import PGN' }).click();
  await page.locator('.import-modal textarea').fill(shortPgn);
  await page.evaluate(() => {
    const button = Array.from(document.querySelectorAll('.import-modal button'))
      .find((b) => /Start review|Analyzing/.test(b.textContent));
    for (let i = 0; i < 5; i += 1) button.click();
  });
  await waitForSummary(page, 60000);
  check('rapid re-clicks fire exactly one /api/review request', requests === 1,
    requests + ' requests');
  check('the single request completes into a review', true);
  await finishScenario(scenario);
}

// 9. Long game: 142-ply rendering measurement + autoplay timer hygiene.
async function scenarioLongGame(browser, longPgn, longPayload) {
  const scenario = await openDraft(browser, '9. long game (142 plies): render + autoplay');
  const { page } = scenario;
  await reviewRoute(page, (route) => fulfillJson(route, 200, longPayload));
  await startImportedReview(page, longPgn);
  await waitForSummary(page, 60000);
  const opened = await page.evaluate(() =>
    (document.querySelector('.review-game-title strong') || {}).textContent || '');
  check('synthetic long review lands on the summary', opened.includes('LongGameLucy'),
    JSON.stringify(opened));
  const summaryNaN = await page.evaluate(() => !document.body.innerText.includes('NaN'));
  check('long summary renders without NaN', summaryNaN);

  // Move-view render timing: double rAF resolves once the new view has painted.
  const renderMs = await page.evaluate(() => new Promise((resolve) => {
    const started = performance.now();
    document.querySelector('[data-testid="start-review"]').click();
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now() - started)));
  }));
  await page.waitForSelector('.review-workspace [data-testid="move-list-panel"]', { timeout: 20000 });
  const entryCount = await page.evaluate(() =>
    document.querySelectorAll('.review-move-list .move-entry[data-ply]').length);
  check('all 142 plies render in the move list', entryCount === 143,
    entryCount + ' entries (start + ' + (entryCount - 1) + ' plies)');
  check('move view renders within the 2500ms budget', renderMs < 2500,
    Math.round(renderMs) + 'ms');
  // Key-moment plies render as eval-graph-dot, the rest as eval-graph-point;
  // together they must cover every evaluated ply.
  const graphMarks = await page.evaluate(() => ({
    points: document.querySelectorAll('[data-testid="eval-graph-point"]').length,
    dots: document.querySelectorAll('[data-testid="eval-graph-dot"]').length
  }));
  check('graph renders one mark per evaluated ply', graphMarks.points + graphMarks.dots === 142,
    graphMarks.points + ' points + ' + graphMarks.dots + ' key dots');
  const clipDelta = await page.evaluate(() => {
    const list = document.querySelector('.review-move-list');
    return list ? list.scrollWidth - list.clientWidth : null;
  });
  check('long move list does not clip sideways', clipDelta === 0, 'delta ' + clipDelta + 'px');
  console.log('  REPORT: 142-ply move-view render ' + Math.round(renderMs)
    + 'ms (budget 2500ms; no virtualization or capping needed at this size,'
    + ' graph needs no downsampling at 142 points)');

  // Autoplay hygiene.
  await page.locator('[data-testid="autoplay-toggle"]').click();
  let advanced = false;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const ply = await activePly(page);
    if (ply !== null && ply >= 0) { advanced = true; break; }
    await sleep(400);
  }
  check('autoplay advances the move list', advanced);
  await page.locator('[data-testid="autoplay-toggle"]').click();
  const pausedPly = await activePly(page);
  await sleep(2600);
  const afterPausePly = await activePly(page);
  check('paused autoplay stays put (no leaked timer)', pausedPly === afterPausePly,
    pausedPly + ' -> ' + afterPausePly);
  await page.locator('[data-testid="move-list-last"]').click();
  const lastPly = await activePly(page);
  check('End control lands on the last ply', lastPly === 141, 'ply ' + lastPly);
  await page.locator('[data-testid="autoplay-toggle"]').click();
  const restarted = await activePly(page);
  const pressed = await page.evaluate(() =>
    (document.querySelector('[data-testid="autoplay-toggle"]') || {}).getAttribute('aria-pressed'));
  check('play on the final move restarts from the start (by design)',
    restarted === -1 && pressed === 'true', 'ply ' + restarted + ', pressed ' + pressed);
  await page.getByRole('button', { name: 'New review' }).click();
  await page.getByRole('button', { name: 'Import PGN' }).waitFor({ timeout: 20000 });
  await sleep(2600);
  const stillDraft = await page.evaluate(() =>
    !document.querySelector('[data-testid="review-summary"]')
    && !document.querySelector('.review-workspace [data-testid="move-list-panel"]')
    && !document.querySelector('[data-testid="review-progress"]'));
  check('unmounting mid-autoplay leaves a stable draft (no zombie timers)', stillDraft);
  await finishScenario(scenario);
}

// --- main -------------------------------------------------------------------

async function main() {
  const servers = await ensureServers();
  const browser = await chromium.launch();
  let captured = null;
  try {
    const shortPgn = fs.readFileSync(shortFixturePath, 'utf8');
    const longPgn = fs.readFileSync(longFixturePath, 'utf8');
    captured = await scenarioSuccess(browser, shortPgn);
    const longMoves = replayMoves(longPgn);
    check('long fixture is a legal 142-ply game', longMoves.length === 142,
      longMoves.length + ' plies');
    const longPayload = buildLongPayload(captured, longMoves);
    longPayload.pgn = longPgn;
    await scenarioMalformed(browser, shortPgn, captured);
    await scenarioEngineFailure(browser, shortPgn);
    await scenarioTimeout(browser, shortPgn);
    await scenarioCancel(browser, shortPgn);
    await scenarioPartial(browser, shortPgn, captured);
    await scenarioStaleSwitch(browser, shortPgn, longPayload);
    await scenarioDoubleClick(browser, shortPgn, captured);
    await scenarioLongGame(browser, longPgn, longPayload);
    await browser.close();
  } catch (error) {
    console.error('probe aborted: ' + (error && error.message ? error.message : error));
    failures.push('probe aborted: ' + (error && error.message ? error.message : error));
    try { await browser.close(); } catch (_closeError) { /* already closed */ }
  } finally {
    for (const server of servers) if (!server.killed) server.kill();
  }
  if (failures.length) {
    console.log('\nPROBE FAILED (' + failures.length + '):');
    for (const failure of failures) console.log('  - ' + failure);
    process.exit(1);
  }
  console.log('\nPROBE PASSED');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
