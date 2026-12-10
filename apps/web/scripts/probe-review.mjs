#!/usr/bin/env node
// probe:review — DOM probe for the game-review screen. TEXT ONLY (no
// screenshots): this is the verification tool for the eval bar, player bars,
// board flip, board geometry, and Phase 2 move feedback, for runs that cannot
// view images.
//
// Loads the clocked 7-ply mate fixture (apps/web/fixtures/review-fixture.pgn)
// through the app's real flow (Import PGN -> Start review, Stockfish depth
// 10), then prints:
//   - eval bar label + white fill at every ply, including the final mate
//   - Phase 2 move feedback for 8 position entries (the start position plus
//     all 7 plies — including the 3...Nf6 blunder and the final 4.Qxf7#
//     mate): classification, badge square + aria-label, best-move arrow
//     presence, from/to highlight squares, and the check highlight — in both
//     orientations (the badge must follow board flipping and edge badges
//     must stay inside the board's bounding box)
//   - Phase 3 coach bar at every position: bubble text (mirrored against the
//     app's central mapping), eval pill (must match the eval bar label),
//     best-line link and button enabled/disabled states; then Next landing
//     (first key moment and wrap-around), the "Best was" board preview, and
//     Explain verified with a network-request log to send nothing
//   - Phase 4 move list: two-column structure, scrollWidth === clientWidth
//     (no sideways clipping, desktop and mobile), click-to-select, End-key
//     jump with auto-scroll visibility, and autoplay that advances, pauses on
//     Space, resumes, and stops on the final move
//   - Phase 5 evaluation graph: key-moment dot count and plies, area fills +
//     midline, mate evaluations staying in scale (final mate saturates at the
//     top), a click at 50% width selecting the middle ply, the marker
//     following navigation, and drag scrubbing across the graph
//   - Phase 6 summary screen (before the move-by-move view): coach bubble,
//     eval graph, players, CURRENT per-side accuracy and game ratings read
//     from the captured /api/review response, the full classification table
//     compared against counts computed directly from the review data, phase
//     dashes with unavailable tooltips, and the Start Review button
//   - player bar clock presence (the fixture carries [%clk] on every move)
//   - orientation after clicking Flip (aria-pressed, corner squares,
//     in-square coordinate order, top/bottom player names)
//   - eval bar vs board bounding boxes; the bar height must match the
//     board's within 2px
//   - scrollWidth vs clientWidth at desktop and mobile viewports
//   - console errors
//
// Run with: npm run probe:review   (from apps/web)
// Connects to running API/Vite dev servers when present; otherwise starts
// and later stops its own (defaults 127.0.0.1:5000 / 127.0.0.1:5173 — set
// API_PORT / WEB_PORT to change both sides consistently).
// Exits non-zero when any hard check fails.

import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { Chess } from 'chess.js';
import { OPENING_BOOK } from '@openchesscoach/core';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
// WEB_PORT (default 5173) / API_PORT (default 5000) keep parallel checkouts
// from colliding; LAYOUT_WEB_URL / LAYOUT_API_URL still override the full URL.
const webPort = Number(process.env.WEB_PORT || 5173);
const apiPort = Number(process.env.API_PORT || 5000);
const webUrl = process.env.LAYOUT_WEB_URL || `http://127.0.0.1:${webPort}`;
const apiUrl = process.env.LAYOUT_API_URL || `http://127.0.0.1:${apiPort}`;
const fixturePath = path.join(here, '..', 'fixtures', 'review-fixture.pgn');
const reviewTimeoutMs = 320_000;
const knownConsoleWarnings = [
  // React logs its format specifiers literally for the intentional
  // chessground-style <piece> element; that warning is benign.
  /The tag <.+?> is unrecognized in this browser\./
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
  const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], shell: false });
  const print = (chunk) => process.stderr.write(`[${logLabel}] ${chunk}`);
  child.stdout.on('data', print);
  child.stderr.on('data', print);
  return child;
}

async function ensureServers() {
  const started = [];
  const root = path.join(here, '..', '..', '..');
  if (!(await probe(`${apiUrl}/api/health`))) {
    console.log(`Starting API server on ${apiUrl} ...`);
    started.push(startProcess(process.execPath, ['src/server.js'], path.join(root, 'apps', 'api'), 'api', { API_PORT: String(apiPort) }));
  } else {
    console.log(`Connecting to running API server at ${apiUrl}`);
  }
  if (!(await probe(webUrl))) {
    console.log(`Starting Vite dev server on ${webUrl} ...`);
    // vite's package.json "exports" map does not expose ./bin/vite.js, so
    // resolve the package root and join the bin path manually (same
    // workaround as check-review-layout.mjs).
    const viteBin = path.join(path.dirname(require.resolve('vite/package.json')), 'bin', 'vite.js');
    started.push(startProcess(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', String(webPort)], path.join(here, '..'), 'web'));
  } else {
    console.log(`Connecting to running dev server at ${webUrl}`);
  }
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if ((await probe(`${apiUrl}/api/health`)) && (await probe(webUrl))) return started;
    await sleep(500);
  }
  throw new Error('Dev servers did not become ready within 90 seconds.');
}

const failures = [];
const fixturePgn = fs.readFileSync(fixturePath, 'utf8');

// Oracle: replay the fixture independently (chess.js) to learn each ply's
// from/to squares and the checked king square, without trusting the app
// under test. [%clk] comments are stripped before parsing.
const oracle = (() => {
  const parsed = new Chess();
  parsed.loadPgn(fixturePgn.replace(/\{[^}]*\}/g, ' '));
  const replay = new Chess();
  const moves = [];
  for (const san of parsed.history()) {
    const color = replay.turn();
    const move = replay.move(san);
    let checkSquare = null;
    if (replay.isCheck()) {
      const board = replay.board();
      const color = replay.turn();
      for (let rowIndex = 0; rowIndex < 8; rowIndex += 1) {
        for (let colIndex = 0; colIndex < 8; colIndex += 1) {
          const piece = board[rowIndex][colIndex];
          if (piece?.type === 'k' && piece.color === color) checkSquare = `${String.fromCharCode(97 + colIndex)}${8 - rowIndex}`;
        }
      }
    }
    moves.push({ san: move.san, color, moveNumber: Math.floor(moves.length / 2) + 1, from: move.from, to: move.to, checkSquare, mate: replay.isCheckmate() });
  }
  return moves;
})();

// Expected accessible label per classification type (mirrors the badge map in
// components/review.jsx; a mismatch means the badge aria-label regressed).
const QUALITY_LABELS = {
  brilliant: 'Brilliant', great: 'Great', 'only-move': 'Only move', best: 'Best',
  excellent: 'Excellent', good: 'Good', book: 'Book', inaccuracy: 'Inaccuracy',
  mistake: 'Mistake', miss: 'Miss', blunder: 'Blunder'
};
// Only these classifications may show the best-move arrow on the board.
const BAD_MOVE_ARROW_TYPES = new Set(['inaccuracy', 'mistake', 'miss', 'blunder']);
// Phase 3 coach-bar mirrors of the app's central mapping (components/
// review.jsx): bubble predicates, key moments, retryable types, book-opening
// names from the repo's local OPENING_BOOK data, the welcome line, and the
// Explain prefill question.
const WELCOME_LINE = 'Welcome to your game review. Step through the moves and I will flag the moments that mattered.';
const BUBBLE_PREDICATES = {
  brilliant: 'is brilliant', great: 'is a great move', 'only-move': 'is the only move',
  best: 'is best', excellent: 'is excellent', good: 'is good', book: 'is book',
  inaccuracy: 'is an inaccuracy', mistake: 'is a mistake', miss: 'is a miss', blunder: 'is a blunder'
};
const KEY_MOMENT_TYPES = new Set(['brilliant', 'great', 'mistake', 'miss', 'blunder']);
const RETRYABLE_TYPES = new Set(['blunder', 'mistake', 'miss']);
// Mirror of bookOpeningName: the longest OPENING_BOOK line the game has fully
// played (same data isBookMove uses); null when no named line completed.
const mirrorBookOpeningName = (sans, plyIndex) => {
  const normalizeSan = (san) => String(san || '').replace(/[+#?!]+/g, '').trim();
  const played = sans.slice(0, plyIndex + 1).map(normalizeSan);
  let best = null;
  for (const entry of OPENING_BOOK) {
    const line = String(entry[1] || '').split(/\s+/).filter(Boolean);
    if (line.length && line.length <= played.length && line.every((move, moveIndex) => move === played[moveIndex])) {
      if (!best || line.length > best.line.length) best = { line, entry };
    }
  }
  return best ? (best.entry[2] || best.entry[0] || null) : null;
};
const expectedBubbleLine = (type, san, sans, plyIndex) => {
  if (!type) return `${san} was played`;
  if (type === 'book') {
    const opening = mirrorBookOpeningName(sans, plyIndex);
    return opening ? `${san} is book — ${opening}` : `${san} is book`;
  }
  return `${san} ${BUBBLE_PREDICATES[type]}`;
};
const expectedCoachQuestion = (ply, quality) => `Please explain the position after ${ply.moveNumber}${ply.color === 'w' ? '.' : '...'} ${ply.san} (${quality}). What are the key ideas, and what should ${ply.color === 'w' ? 'Black' : 'White'} play for next?`;
const stripType = (className) => String(className || '').split(/\s+/)
  .filter((token) => token && token !== 'strip-move' && token !== 'move-entry' && token !== 'active')[0] || null;
// Verify one position's move feedback against the oracle ply (null = start
// position, where no feedback may render at all).
const verifyFeedback = (feedback, ply) => {
  if (!feedback) return ['feedback read failed'];
  const problems = [];
  const type = ply ? stripType(feedback.activeStripClass) : null;
  if (ply) {
    if (!type) problems.push(`active move has no classification class ("${feedback.activeStripClass}")`);
    if (!feedback.badge) problems.push('classification badge missing');
    else {
      if (feedback.badge.square !== ply.to) problems.push(`badge on ${feedback.badge.square}, expected destination ${ply.to}`);
      if (type && feedback.badge.aria !== QUALITY_LABELS[type]) problems.push(`badge aria "${feedback.badge.aria}" does not match classification ${type}`);
      if (feedback.badge.pointerEvents !== 'none') problems.push(`badge pointer-events=${feedback.badge.pointerEvents}, expected none`);
      if (feedback.badge.insideBoard !== true) problems.push('badge is not fully inside the board bounding box');
    }
    if (type && feedback.arrow !== BAD_MOVE_ARROW_TYPES.has(type)) problems.push(`arrow=${feedback.arrow} but classification ${type} requires arrow=${BAD_MOVE_ARROW_TYPES.has(type)}`);
    const expected = [ply.from, ply.to].sort();
    if (JSON.stringify([...feedback.reviewedSquares].sort()) !== JSON.stringify(expected)) problems.push(`tinted squares [${feedback.reviewedSquares}] expected [${expected}]`);
    if (feedback.reviewedTypes.some((tint) => tint !== type)) problems.push(`tint classes [${feedback.reviewedTypes}] expected [${type}]`);
    if (JSON.stringify([...feedback.lastMoveSquares].sort()) !== JSON.stringify(expected)) problems.push(`last-move squares [${feedback.lastMoveSquares}] expected [${expected}]`);
    const expectedCheck = ply.checkSquare ? [ply.checkSquare] : [];
    if (JSON.stringify(feedback.checkSquares) !== JSON.stringify(expectedCheck)) problems.push(`check squares [${feedback.checkSquares}] expected [${expectedCheck}] (existing check highlight must still show)`);
  } else {
    if (feedback.badge) problems.push('badge present at the start position');
    if (feedback.arrow) problems.push('best-move arrow present at the start position');
    if (feedback.reviewedSquares.length) problems.push(`tinted squares at the start position [${feedback.reviewedSquares}]`);
    if (feedback.checkSquares.length) problems.push(`check squares at the start position [${feedback.checkSquares}]`);
  }
  return problems;
};
const servers = await ensureServers();
try {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  // Depth 10 review + OpenCoach chat enabled: the Explain check needs the
  // coach chat input to render (the feature ships disabled by default).
  // Enabling it here causes no requests by itself — the probe asserts that.
  await context.addInitScript(() => {
    localStorage.setItem('openchesscoach.depth', '10');
    localStorage.setItem('openchesscoach.aiSettings', JSON.stringify({ setupComplete: true, enabled: true, features: { coachChat: true, puzzleHints: true, puzzleExplanations: true } }));
  });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (knownConsoleWarnings.some((pattern) => pattern.test(text))) return;
    consoleErrors.push(text);
  });

  console.log(`Loading ${path.relative(path.join(here, '..'), fixturePath)} via Import PGN -> Start review (depth 10) ...`);
  await page.goto(`${webUrl}/review`, { waitUntil: 'networkidle', timeout: 60_000 });
  await page.getByRole('button', { name: 'Import PGN' }).click();
  await page.locator('.import-modal textarea').fill(fixturePgn);
  // Capture the review API response so the Phase 6 checks can compare the
  // summary table against counts computed directly from the review data.
  const reviewResponsePromise = page.waitForResponse(
    (response) => new URL(response.url()).pathname === '/api/review' && response.request().method() === 'POST',
    { timeout: reviewTimeoutMs }
  );
  await page.getByRole('button', { name: 'Start review' }).click();
  const reviewResponse = await reviewResponsePromise;
  const reviewData = await reviewResponse.json();
  await page.waitForSelector('[data-testid="review-summary"]', { timeout: reviewTimeoutMs });
  await page.waitForTimeout(600);

  // --- Phase 6 summary screen (shown before the move-by-move view) ---
  console.log('\n=== summary screen ===');
  const summary = await page.evaluate(() => {
    const panel = document.querySelector('[data-testid="review-summary"]');
    if (!panel) return null;
    const text = (testid) => panel.querySelector(`[data-testid="${testid}"]`)?.textContent ?? null;
    return {
      bubble: text('review-summary-bubble-text'),
      graph: Boolean(panel.querySelector('[data-testid="eval-graph"]')),
      players: [...panel.querySelectorAll('[data-testid="summary-player"]')].map((element) => ({
        name: element.querySelector('strong')?.textContent ?? null,
        rating: element.querySelector('small')?.textContent ?? null
      })),
      accuracyW: text('summary-accuracy-w'),
      accuracyB: text('summary-accuracy-b'),
      gameRatingW: text('summary-game-rating-w'),
      gameRatingB: text('summary-game-rating-b'),
      table: [...panel.querySelectorAll('[data-testid="summary-count-row"]')].map((element) => ({
        type: element.getAttribute('data-type'),
        w: Number(element.querySelector('[data-testid="summary-count-w"]')?.textContent),
        b: Number(element.querySelector('[data-testid="summary-count-b"]')?.textContent)
      })),
      phaseGrades: [...panel.querySelectorAll('.summary-phase-grade')].map((element) => ({ text: element.textContent, title: element.getAttribute('title') })),
      startButton: Boolean(panel.querySelector('[data-testid="start-review"]')),
      newReviewButton: Boolean([...panel.querySelectorAll('button')].find((button) => /new review/i.test(button.textContent || '')))
    };
  });
  if (!summary) failures.push('summary screen not found');
  else {
    console.log(`bubble: "${summary.bubble}"`);
    console.log(`players: ${JSON.stringify(summary.players)} accuracies: w=${summary.accuracyW} b=${summary.accuracyB} game ratings: w=${summary.gameRatingW} b=${summary.gameRatingB}`);
    console.log(`table: ${summary.table.map((row) => `${row.type} ${row.w}/${row.b}`).join(' · ')}`);
    if (summary.bubble !== "Let's review some key moments from your game.") failures.push(`summary bubble "${summary.bubble}" is not the required coach line`);
    if (!summary.graph) failures.push('evaluation graph missing from the summary');
    if (summary.players[0]?.name !== 'MagnusJunior' || summary.players[1]?.name !== 'CarelessCarl') failures.push(`summary players wrong: ${JSON.stringify(summary.players)}`);
    if (summary.players[0]?.rating !== '1850 Elo' || summary.players[1]?.rating !== '1720 Elo') failures.push(`summary player ratings wrong: ${JSON.stringify(summary.players)}`);
    // Accuracy boxes must show the app's CURRENT numbers from the review data.
    const expectedAccuracyW = `${Number(reviewData.summaries?.w?.accuracy).toFixed(1)}%`;
    const expectedAccuracyB = `${Number(reviewData.summaries?.b?.accuracy).toFixed(1)}%`;
    if (summary.accuracyW !== expectedAccuracyW || summary.accuracyB !== expectedAccuracyB) {
      failures.push(`summary accuracy ${summary.accuracyW}/${summary.accuracyB} does not match the review data ${expectedAccuracyW}/${expectedAccuracyB}`);
    }
    // Game rating row: the existing per-side estimate, labeled experimental.
    const expectedRatingW = String(Math.round(Number(reviewData.summaries?.w?.gameRating)));
    const expectedRatingB = String(Math.round(Number(reviewData.summaries?.b?.gameRating)));
    if (summary.gameRatingW !== expectedRatingW || summary.gameRatingB !== expectedRatingB) {
      failures.push(`summary game rating ${summary.gameRatingW}/${summary.gameRatingB} does not match the review data ${expectedRatingW}/${expectedRatingB}`);
    }
    // Table counts must equal counts computed directly from the review data.
    const expectedCounts = { w: {}, b: {} };
    for (const record of reviewData.records || []) {
      const type = record.classification?.type || 'unclassified';
      expectedCounts[record.color][type] = (expectedCounts[record.color][type] || 0) + 1;
    }
    const expectedTypes = ['brilliant', 'great', 'only-move', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder'];
    if (summary.table.map((row) => row.type).join(',') !== expectedTypes.join(',')) failures.push(`summary table rows [${summary.table.map((row) => row.type)}] do not match the expected classification list`);
    for (const row of summary.table) {
      if (row.w !== (expectedCounts.w[row.type] || 0) || row.b !== (expectedCounts.b[row.type] || 0)) {
        failures.push(`summary table ${row.type}: ${row.w}/${row.b} but review data says ${(expectedCounts.w[row.type] || 0)}/${(expectedCounts.b[row.type] || 0)}`);
      }
    }
    // Phase grades: no phase data exists, so dashes with unavailable tooltips.
    if (summary.phaseGrades.length !== 8) failures.push(`expected 8 phase-grade cells, found ${summary.phaseGrades.length}`);
    for (const grade of summary.phaseGrades) {
      if (grade.text !== '—' || !String(grade.title).includes('unavailable')) failures.push(`phase grade cell ${JSON.stringify(grade)} must be a dash with an unavailable tooltip`);
    }
    if (!summary.startButton) failures.push('Start Review button missing');
    if (!summary.newReviewButton) failures.push('New review button missing');
  }
  // Enter the move-by-move view.
  await page.getByTestId('start-review').click();
  await page.waitForSelector('.review-screen:not(.draft-review-screen) .review-aside .report', { timeout: 15_000 });
  await page.waitForTimeout(600);

  const plyCount = await page.evaluate(() => {
    const spans = document.querySelectorAll('.review-workspace .stage-footer span');
    const match = spans[spans.length - 1]?.textContent?.match(/(\d+) plies/);
    return match ? Number(match[1]) : 0;
  });
  console.log(`Review loaded: ${plyCount} plies.`);
  if (plyCount !== 7) failures.push(`expected 7 plies in the fixture review, found ${plyCount}`);

  const readEval = () => page.evaluate(() => {
    const bar = document.querySelector('.review-workspace .board-with-eval .eval-bar');
    if (!bar) return null;
    const white = bar.querySelector('.eval-bar-white');
    const labelEl = bar.querySelector('.eval-bar-label');
    const barBox = bar.getBoundingClientRect();
    return {
      testid: bar.getAttribute('data-testid'),
      labelTestid: labelEl ? labelEl.getAttribute('data-testid') : null,
      label: labelEl ? labelEl.textContent : null,
      aria: bar.getAttribute('aria-label'),
      empty: bar.classList.contains('empty'),
      flippedClass: bar.classList.contains('flipped'),
      fillPct: white ? Math.round((white.getBoundingClientRect().height / barBox.height) * 1000) / 10 : null
    };
  });

  // Phase 2 move feedback: classification badge (square, aria, clamp classes,
  // bounding box vs the board), best-move arrow presence, tinted from/to
  // squares, plain last-move squares, and the check highlight.
  const readFeedback = () => page.evaluate(() => {
    const scope = document.querySelector('.review-workspace .stage-board');
    if (!scope) return null;
    const boardBox = scope.querySelector('.board-grid')?.getBoundingClientRect();
    const badge = scope.querySelector('.classification-badge');
    const badgeBox = badge ? badge.getBoundingClientRect() : null;
    const activeStrip = document.querySelector('.review-workspace .review-move-list .move-entry.active:not(.move-start-entry)');
    const squares = (selector) => [...scope.querySelectorAll(selector)].map((element) => element.getAttribute('data-square'));
    return {
      activeStripClass: activeStrip ? activeStrip.className : null,
      badge: badge ? {
        square: badge.closest('.square')?.getAttribute('data-square') ?? null,
        aria: badge.getAttribute('aria-label'),
        testid: badge.getAttribute('data-testid'),
        className: badge.className,
        pointerEvents: getComputedStyle(badge).pointerEvents,
        box: { x: Math.round(badgeBox.x), y: Math.round(badgeBox.y), w: Math.round(badgeBox.width), h: Math.round(badgeBox.height) },
        insideBoard: Boolean(boardBox) && badgeBox.left >= boardBox.left - 0.5 && badgeBox.right <= boardBox.right + 0.5 && badgeBox.top >= boardBox.top - 0.5 && badgeBox.bottom <= boardBox.bottom + 0.5
      } : null,
      arrow: Boolean(scope.querySelector('.best-move-arrow')),
      reviewedSquares: squares('.square.reviewed-move'),
      reviewedTypes: [...scope.querySelectorAll('.square.reviewed-move')].map((element) => (element.className.match(/reviewed-move\s+(\S+)/) || [])[1] || null),
      lastMoveSquares: squares('.square.last-move-square'),
      checkSquares: squares('.square.check-square')
    };
  });
  const describeFeedback = (feedback) => !feedback
    ? 'feedback read failed'
    : `class=${stripType(feedback.activeStripClass) || '—'} badge=${feedback.badge ? `${feedback.badge.square} "${feedback.badge.aria}" [${feedback.badge.className.replace('classification-badge', '').trim()}]` : 'none'} arrow=${feedback.arrow} highlight=[${feedback.reviewedSquares}] check=[${feedback.checkSquares}]`;

  // Phase 3 coach bar: bubble line, eval pill, badge type, best-line link, and
  // the enabled/disabled state of the Explain / Retry / Next buttons.
  const readCoachBar = () => page.evaluate(() => {
    const bar = document.querySelector('.review-workspace .coach-bar');
    if (!bar) return null;
    const buttonState = (testid) => {
      const button = bar.querySelector(`[data-testid="${testid}"]`);
      return button ? { disabled: button.disabled, aria: button.getAttribute('aria-label') } : null;
    };
    return {
      text: bar.querySelector('[data-testid="coach-bubble-text"]')?.textContent ?? null,
      pill: bar.querySelector('[data-testid="coach-eval-pill"]')?.textContent ?? null,
      badgeType: (bar.querySelector('.coach-badge')?.className.match(/coach-badge (\S+)/) || [])[1] || null,
      bestLine: bar.querySelector('[data-testid="coach-best-line"]')?.textContent ?? null,
      explain: buttonState('coach-explain'),
      retry: buttonState('coach-retry'),
      next: buttonState('coach-next')
    };
  });

  // --- eval bar + Phase 2 move feedback at every ply, including the final mate ---
  console.log('\n=== eval bar + move feedback per ply (white view) ===');
  let final = null;
  const whiteViewFeedback = [];
  for (let index = -1; index <= plyCount - 1; index += 1) {
    if (index >= 0) {
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(600); // let the 0.45s fill transition settle
    }
    const data = await readEval();
    const feedback = await readFeedback();
    const coach = await readCoachBar();
    whiteViewFeedback.push({ feedback, coach, type: stripType(feedback?.activeStripClass) || null });
    const tag = index === -1 ? 'start position' : index === plyCount - 1 ? `ply ${index} (FINAL MOVE — mate)` : `ply ${index}`;
    if (!data) {
      failures.push(`${tag}: eval bar not found`);
    } else {
      if (index === plyCount - 1) final = data;
      console.log(`${tag}: eval label="${data.label}" fill=${data.fillPct}% aria="${data.aria}" testid=${data.testid}/${data.labelTestid}`);
      if (data.fillPct === null || data.fillPct < -0.05 || data.fillPct > 100.05) failures.push(`${tag}: fill ${data.fillPct}% out of range`);
      if (data.label === null) failures.push(`${tag}: eval bar label missing`);
    }
    console.log(`${tag}: feedback ${describeFeedback(feedback)}`);
    for (const problem of verifyFeedback(feedback, index >= 0 ? oracle[index] : null)) failures.push(`${tag}: ${problem}`);
    // --- Phase 3 coach-bar assertions (bubble, pill, buttons) ---
    if (!coach) failures.push(`${tag}: coach bar missing`);
    else {
      const type = whiteViewFeedback.at(-1)?.type ?? null;
      const expectedLine = index >= 0
        ? expectedBubbleLine(type, oracle[index].san, oracle.map((ply) => ply.san), index)
        : WELCOME_LINE;
      console.log(`${tag}: coach "${coach.text}" pill=${coach.pill ?? '—'} badge=${coach.badgeType ?? '—'} bestLine=${coach.bestLine ? `"${coach.bestLine}"` : 'none'} [explain ${coach.explain?.disabled ? 'off' : 'on'}, retry ${coach.retry?.disabled ? 'off' : 'on'}, next ${coach.next?.disabled ? 'off' : 'on'}]`);
      if (coach.text !== expectedLine) failures.push(`${tag}: coach bubble "${coach.text}" expected "${expectedLine}"`);
      if (coach.pill !== (data && data.label !== null ? data.label : null)) failures.push(`${tag}: coach pill ${coach.pill} does not match the eval bar label ${data?.label}`);
      if (index >= 0) {
        if (coach.badgeType !== type) failures.push(`${tag}: coach badge ${coach.badgeType} expected ${type}`);
        if (Boolean(coach.bestLine) !== BAD_MOVE_ARROW_TYPES.has(type)) failures.push(`${tag}: best-line link ${coach.bestLine ? 'shown' : 'hidden'} but classification ${type}`);
        if (coach.bestLine && !/^Best was \S+/.test(coach.bestLine)) failures.push(`${tag}: best-line text malformed: "${coach.bestLine}"`);
        // The engine's bestMove/bestMoveUci fields carry UCI (e.g. "g1f3");
        // the coach bar must display the SAN form ("Nf3"), never raw UCI.
        if (coach.bestLine && /^Best was [a-h][1-8][a-h][1-8]/.test(coach.bestLine)) failures.push(`${tag}: best-line shows raw UCI instead of SAN: "${coach.bestLine}"`);
        if (coach.retry?.disabled === RETRYABLE_TYPES.has(type)) failures.push(`${tag}: retry button ${coach.retry?.disabled ? 'disabled' : 'enabled'} but classification ${type}`);
      } else {
        if (coach.badgeType || coach.bestLine) failures.push('start position: coach badge/best-line must be hidden');
        if (coach.retry?.disabled !== true) failures.push('start position: retry button must be disabled');
      }
      if (coach.explain?.disabled !== false) failures.push(`${tag}: explain button must be enabled`);
      if (coach.next?.disabled !== false) failures.push(`${tag}: next button must be enabled (fixture has key moments)`);
    }
  }
  if (final && !/^-?M/.test(String(final.label))) {
    failures.push(`final mate position label "${final.label}" is not a mate (M<n>) label`);
  }
  const seenTypes = [...new Set(whiteViewFeedback.map((entry) => entry?.type).filter(Boolean))];
  console.log(`\nclassifications seen: ${seenTypes.join(', ')}`);
  if (!seenTypes.includes('blunder')) failures.push(`expected at least one blunder in the fixture review, saw [${seenTypes.join(', ')}]`);

  // --- clock presence (fixture has [%clk] on every move) ---
  const clockInfo = await page.evaluate(() => {
    const bars = [...document.querySelectorAll('.review-board-column .player-bar')];
    const read = (bar) => ({
      name: bar.querySelector('.player-bar-id strong')?.textContent ?? null,
      rating: bar.querySelector('.player-bar-id small')?.textContent ?? null,
      clock: bar.querySelector('.player-bar-clock')?.textContent ?? null
    });
    return { top: bars[0] ? read(bars[0]) : null, bottom: bars[1] ? read(bars[1]) : null };
  });
  console.log('\n=== clock presence at final ply (fixture carries [%clk]) ===');
  console.log(`top:    ${JSON.stringify(clockInfo.top)}`);
  console.log(`bottom: ${JSON.stringify(clockInfo.bottom)}`);
  if (!clockInfo.top || !clockInfo.bottom) failures.push('player bars missing');
  else {
    if (!clockInfo.top.clock) failures.push(`top player bar has no clock (${clockInfo.top.name})`);
    if (!clockInfo.bottom.clock) failures.push(`bottom player bar has no clock (${clockInfo.bottom.name})`);
  }
  // At the start position neither side has moved: clocks must be absent.
  await page.keyboard.press('ArrowUp'); // reset to the start position
  await page.waitForTimeout(300);
  const startClocks = await page.evaluate(() => document.querySelectorAll('.review-board-column .player-bar-clock').length);
  console.log(`clock slots at start position: ${startClocks} (expected 0 — no moves played yet)`);
  if (startClocks !== 0) failures.push(`clock slots visible at start position: ${startClocks}`);

  // --- orientation after Flip ---
  await page.getByRole('button', { name: 'Flip board' }).click();
  await page.waitForTimeout(600);
  const flipped = await page.evaluate(() => {
    const button = document.querySelector('button[aria-label="Flip board"]');
    const squares = [...document.querySelectorAll('.review-workspace .board-grid button')];
    const bars = [...document.querySelectorAll('.review-board-column .player-bar')];
    return {
      flipPressed: button?.getAttribute('aria-pressed'),
      evalBarFlippedClass: document.querySelector('.review-workspace .eval-bar')?.classList.contains('flipped'),
      topLeftSquare: squares[0]?.getAttribute('aria-label'),
      bottomRightSquare: squares[squares.length - 1]?.getAttribute('aria-label'),
      coordRanksLeftEdge: [...document.querySelectorAll('.review-workspace .coord-rank')].map((e) => e.textContent),
      coordFilesBottomEdge: [...document.querySelectorAll('.review-workspace .coord-file')].map((e) => e.textContent),
      topPlayerName: bars[0]?.querySelector('.player-bar-id strong')?.textContent ?? null,
      bottomPlayerName: bars[1]?.querySelector('.player-bar-id strong')?.textContent ?? null
    };
  });
  console.log('\n=== orientation after Flip ===');
  console.log(JSON.stringify(flipped, null, 2));
  if (flipped.flipPressed !== 'true') failures.push(`Flip button aria-pressed=${flipped.flipPressed} after flipping`);
  if (!flipped.evalBarFlippedClass) failures.push('eval bar missing flipped class after Flip');
  if (!String(flipped.topLeftSquare).startsWith('h1')) failures.push(`top-left square after flip is ${flipped.topLeftSquare}, expected h1`);
  if (!String(flipped.bottomRightSquare).startsWith('a8')) failures.push(`bottom-right square after flip is ${flipped.bottomRightSquare}, expected a8`);
  if (flipped.coordRanksLeftEdge.join('') !== '12345678') failures.push(`left-edge rank coords after flip are ${flipped.coordRanksLeftEdge.join(' ')}, expected 1..8 top to bottom`);
  if (flipped.coordFilesBottomEdge.join('') !== 'hgfedcba') failures.push(`bottom-edge file coords after flip are ${flipped.coordFilesBottomEdge.join(' ')}, expected h..a left to right`);
  if (flipped.topPlayerName !== 'MagnusJunior') failures.push(`top player after flip is ${flipped.topPlayerName}, expected MagnusJunior (White)`);
  if (flipped.bottomPlayerName !== 'CarelessCarl') failures.push(`bottom player after flip is ${flipped.bottomPlayerName}, expected CarelessCarl (Black)`);

  // --- Phase 2 move feedback in the flipped view (board still flipped) ---
  console.log('\n=== move feedback per ply (flipped view) ===');
  const flippedFeedback = [];
  for (let index = -1; index <= plyCount - 1; index += 1) {
    if (index >= 0) {
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(400);
    }
    const feedback = await readFeedback();
    flippedFeedback.push(feedback);
    const tag = index === -1 ? 'flipped start position' : index === plyCount - 1 ? `flipped ply ${index} (FINAL MOVE — mate)` : `flipped ply ${index}`;
    console.log(`${tag}: ${describeFeedback(feedback)}`);
    for (const problem of verifyFeedback(feedback, index >= 0 ? oracle[index] : null)) failures.push(`${tag}: ${problem}`);
  }
  // The badge must follow board flipping: same record, different screen position.
  const blunderEntry = whiteViewFeedback.findIndex((entry) => entry?.type === 'blunder');
  if (blunderEntry < 0) failures.push('no blunder ply found for the flip comparison');
  else {
    const whiteBadge = whiteViewFeedback[blunderEntry]?.feedback?.badge;
    const flippedBadge = flippedFeedback[blunderEntry]?.badge;
    if (!whiteBadge || !flippedBadge) failures.push('blunder badge missing in one of the orientations');
    else if (Math.abs(whiteBadge.box.x - flippedBadge.box.x) < 8 && Math.abs(whiteBadge.box.y - flippedBadge.box.y) < 8) {
      failures.push(`blunder badge did not follow the board flip (white ${whiteBadge.box.x},${whiteBadge.box.y} vs flipped ${flippedBadge.box.x},${flippedBadge.box.y})`);
    } else {
      console.log(`blunder badge followed the flip: white [${whiteBadge.box.x},${whiteBadge.box.y}] -> flipped [${flippedBadge.box.x},${flippedBadge.box.y}]`);
    }
  }
  // The h-file destination (2.Qh5) is the outer right file only in the white
  // view; the at-right-edge clamp must appear there and disappear when flipped.
  const hFileEntry = oracle.findIndex((ply) => ply.to[0] === 'h') + 1; // +1: entry 0 is the start position
  const hWhite = whiteViewFeedback[hFileEntry]?.feedback?.badge;
  const hFlipped = flippedFeedback[hFileEntry]?.badge;
  if (!hWhite || !hFlipped) failures.push('h-file badge missing in one of the orientations');
  else {
    if (!/at-right-edge/.test(hWhite.className)) failures.push(`white-view h-file badge missing the at-right-edge clamp (${hWhite.className})`);
    if (/at-right-edge/.test(hFlipped.className)) failures.push('flipped-view h-file badge should not carry the at-right-edge clamp (h is the leftmost file when flipped)');
  }
  await page.keyboard.press('ArrowUp'); // back to the start position
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: 'Flip board' }).click();
  await page.waitForTimeout(600);

  // --- Phase 3 coach bar interactions: Next / Best-was preview / Explain ---
  console.log('\n=== coach bar interactions ===');
  const readSelection = () => page.evaluate(() => ({
    active: document.querySelector('.review-workspace .review-move-list .move-entry.active:not(.move-start-entry)')?.textContent ?? null,
    coachText: document.querySelector('.review-workspace [data-testid="coach-bubble-text"]')?.textContent ?? null
  }));
  const readBoardPreview = (squares) => page.evaluate((sq) => ({
    active: document.querySelector('.review-workspace .review-move-list .move-entry.active:not(.move-start-entry)')?.textContent ?? null,
    arrow: Boolean(document.querySelector('.review-workspace .stage-board .best-move-arrow')),
    badge: Boolean(document.querySelector('.review-workspace .stage-board .classification-badge')),
    fromPiece: Boolean(document.querySelector(`.review-workspace .stage-board [data-square="${sq.from}"] piece`)),
    toPiece: Boolean(document.querySelector(`.review-workspace .stage-board [data-square="${sq.to}"] piece`))
  }), squares);
  const plyTypes = oracle.map((ply, index) => whiteViewFeedback[index + 1]?.type ?? null);
  const keyMoments = plyTypes.map((type, index) => (KEY_MOMENT_TYPES.has(type) ? index : -1)).filter((index) => index >= 0);
  console.log(`key moments: ${keyMoments.length ? keyMoments.map((index) => `${index} (${plyTypes[index]} ${oracle[index].san})`).join(', ') : 'none'}`);
  if (!keyMoments.length) failures.push('no key moments found for the Next check');
  const expectedLanding = keyMoments[0];
  await page.getByTestId('coach-next').click();
  await page.waitForTimeout(500);
  let selection = await readSelection();
  console.log(`Next from the start position -> active="${selection.active}" coach="${selection.coachText}"`);
  if (expectedLanding === undefined || !String(selection.active).endsWith(oracle[expectedLanding].san)) {
    failures.push(`Next from the start position landed on "${selection.active}", expected ${expectedLanding === undefined ? '(none)' : oracle[expectedLanding].san}`);
  } else {
    const expectedText = expectedBubbleLine(plyTypes[expectedLanding], oracle[expectedLanding].san, oracle.map((ply) => ply.san), expectedLanding);
    if (selection.coachText !== expectedText) failures.push(`coach bubble after Next "${selection.coachText}" expected "${expectedText}"`);
  }
  await page.getByTestId('coach-next').click();
  await page.waitForTimeout(500);
  selection = await readSelection();
  console.log(`Next again (wrap-around, single key moment) -> active="${selection.active}"`);
  if (expectedLanding !== undefined && !String(selection.active).endsWith(oracle[expectedLanding].san)) {
    failures.push(`Next wrap-around landed on "${selection.active}", expected ${oracle[expectedLanding].san}`);
  }

  const blunderPly = keyMoments.find((index) => plyTypes[index] === 'blunder');
  if (blunderPly === undefined) failures.push('no blunder ply for the Best-was preview check');
  else {
    const blunderSquares = { from: oracle[blunderPly].from, to: oracle[blunderPly].to };
    await page.getByTestId('coach-best-line').click();
    await page.waitForTimeout(500);
    let preview = await readBoardPreview(blunderSquares);
    console.log(`Best-was preview ON -> active="${preview.active}" board ${blunderSquares.from}=${preview.fromPiece ? 'piece' : 'empty'} ${blunderSquares.to}=${preview.toPiece ? 'piece' : 'empty'} arrow=${preview.arrow} badge=${preview.badge}`);
    if (!String(preview.active).endsWith(oracle[blunderPly].san)) failures.push(`preview must keep the reviewed move selected (active "${preview.active}")`);
    if (!preview.fromPiece || preview.toPiece) failures.push(`preview board must show the position before the move (${blunderSquares.from} occupied, ${blunderSquares.to} empty)`);
    if (!preview.arrow) failures.push('preview must show the best-move arrow');
    if (!preview.badge) failures.push('preview keeps the played-move badge on the destination square');
    await page.getByTestId('coach-best-line').click();
    await page.waitForTimeout(500);
    const restored = await readBoardPreview(blunderSquares);
    console.log(`Best-was preview OFF -> active="${restored.active}" board ${blunderSquares.from}=${restored.fromPiece ? 'piece' : 'empty'} ${blunderSquares.to}=${restored.toPiece ? 'piece' : 'empty'} arrow=${restored.arrow} badge=${restored.badge}`);
    if (!restored.toPiece) failures.push(`preview off must restore the played position (${blunderSquares.to} occupied)`);
    if (!restored.arrow) failures.push('auto best-move arrow must return after the preview toggles off');
    if (!restored.badge) failures.push('classification badge must return after the preview toggles off');
  }

  // Retry at the blunder reuses ReviewReport's practice mode at that move.
  if (blunderPly === undefined) failures.push('no blunder ply for the Retry check');
  else {
    await page.getByTestId('coach-retry').click();
    await page.waitForTimeout(500);
    const retryState = await page.evaluate(() => ({
      banner: document.querySelector('.retry-banner')?.textContent ?? null,
      practiceBoard: Boolean(document.querySelector('.review-aside .practice-layout .board-wrap'))
    }));
    console.log(`Retry at ply ${blunderPly} -> practice banner="${retryState.banner}" practiceBoard=${retryState.practiceBoard}`);
    if (!retryState.banner || !retryState.banner.includes(`You played ${oracle[blunderPly].san}.`)) {
      failures.push(`Retry should open the practice banner for ${oracle[blunderPly].san}, saw "${retryState.banner}"`);
    }
    if (!retryState.practiceBoard) failures.push('Retry did not open the practice board');
    await page.getByRole('button', { name: 'Exit practice' }).click();
    await page.waitForTimeout(400);
  }

  // Explain: routes to the coach chat with a prefilled question. Hard checks:
  // the input is prefilled, the chat log stays empty (nothing sent), and no
  // network request fires apart from the EngineStatus /api/health poller.
  const explainRequests = [];
  const explainRequestListener = (request) => explainRequests.push(request.url());
  await page.on('request', explainRequestListener);
  await page.getByTestId('coach-explain').click();
  await page.waitForSelector('.coach-panel .chat-input input', { timeout: 15_000 });
  const explainState = await page.evaluate(() => ({
    question: document.querySelector('.coach-panel .chat-input input')?.value ?? null,
    messages: document.querySelectorAll('.coach-panel .chat-message').length,
    askDisabled: document.querySelector('.coach-panel .chat-input button')?.disabled ?? null
  }));
  await page.waitForTimeout(900);
  await page.off('request', explainRequestListener);
  const explainNonBackground = explainRequests.filter((url) => !/\/api\/health\b/.test(url));
  console.log(`Explain -> question="${explainState.question}" messages=${explainState.messages} askDisabled=${explainState.askDisabled}`);
  console.log(`requests during Explain (excluding the EngineStatus /api/health poll): ${explainNonBackground.length ? explainNonBackground.join(', ') : 'none'}`);
  if (!explainState.question) failures.push('Explain left the coach input empty');
  if (blunderPly !== undefined && explainState.question !== expectedCoachQuestion(oracle[blunderPly], 'blunder')) {
    failures.push(`Explain question "${explainState.question}" expected "${expectedCoachQuestion(oracle[blunderPly], 'blunder')}"`);
  }
  if (explainState.messages !== 0) failures.push(`Explain must not send automatically: ${explainState.messages} message(s) in the chat log`);
  if (explainNonBackground.length) failures.push(`Explain triggered ${explainNonBackground.length} network request(s): ${explainNonBackground.join(', ')}`);
  await page.evaluate(() => window.history.back());
  // Returning from the coach chat remounts the review at the summary screen
  // (App sections unmount while the chat is open and the summary shows first).
  const backAtSummary = await page.waitForSelector('[data-testid="review-summary"]', { timeout: 15_000 }).then(() => true).catch(() => false);
  console.log(`back from the coach chat -> ${backAtSummary ? 'review restored at the summary screen' : 'unexpected state after returning'}`);
  if (!backAtSummary) failures.push('returning from the coach chat should restore the review (at the summary screen)');
  await page.getByTestId('start-review').click();
  await page.waitForSelector('.review-workspace', { timeout: 15_000 });
  await page.waitForTimeout(600);

  // --- Phase 4 move list: structure, click-to-select, End key, nav, autoplay ---
  console.log('\n=== move list ===');
  const readMoveListState = () => page.evaluate(() => {
    const list = document.querySelector('.review-workspace [data-testid="move-list-panel"]');
    if (!list) return null;
    const active = list.querySelector('.move-entry.active:not(.move-start-entry)');
    const activeRect = active?.getBoundingClientRect();
    const listRect = list.getBoundingClientRect();
    const navButton = (testid) => {
      const button = document.querySelector(`[data-testid="${testid}"]`);
      return button ? { disabled: button.disabled, aria: button.getAttribute('aria-label'), pressed: button.getAttribute('aria-pressed') } : null;
    };
    return {
      moveEntryCount: list.querySelectorAll('.move-entry[data-ply]:not(.move-start-entry)').length,
      moveRowCount: list.querySelectorAll('.move-row:not(.move-start-row)').length,
      startEntryActive: Boolean(list.querySelector('.move-start-entry.active')),
      activePly: active?.getAttribute('data-ply') ?? null,
      activeText: active?.textContent ?? null,
      activeVisible: activeRect ? (activeRect.top >= listRect.top - 1 && activeRect.bottom <= listRect.bottom + 1) : null,
      scrollWidth: list.scrollWidth,
      clientWidth: list.clientWidth,
      first: navButton('move-list-first'),
      previous: navButton('move-list-previous'),
      autoplay: navButton('autoplay-toggle'),
      next: navButton('move-list-next'),
      last: navButton('move-list-last')
    };
  });
  let listState = await readMoveListState();
  if (!listState) failures.push('move list panel not found');
  else {
    console.log(`structure: ${listState.moveEntryCount} move entries in ${listState.moveRowCount} rows, scrollWidth=${listState.scrollWidth} clientWidth=${listState.clientWidth}, start active=${listState.startEntryActive}`);
    if (listState.moveEntryCount !== plyCount) failures.push(`move list shows ${listState.moveEntryCount} entries, expected ${plyCount}`);
    if (listState.moveRowCount !== Math.ceil(plyCount / 2)) failures.push(`move list has ${listState.moveRowCount} rows, expected ${Math.ceil(plyCount / 2)}`);
    if (listState.scrollWidth !== listState.clientWidth) failures.push(`move list clips sideways (scrollWidth=${listState.scrollWidth} > clientWidth=${listState.clientWidth})`);
    if (!listState.startEntryActive) failures.push('start position must be the active entry initially');
  }
  // Clicking a move selects it.
  await page.locator('.review-workspace [data-testid="move-list-move"][data-ply="3"]').click();
  await page.waitForTimeout(400);
  listState = await readMoveListState();
  console.log(`click ply 3 -> activePly=${listState?.activePly} activeText="${listState?.activeText}" visible=${listState?.activeVisible}`);
  if (!listState || listState.activePly !== '3' || !String(listState.activeText).endsWith(oracle[3].san)) failures.push(`clicking a move should select it (activePly=${listState?.activePly}, text="${listState?.activeText}")`);
  if (listState?.activeVisible !== true) failures.push('clicked move not visible within the list');
  // End key jumps to the last ply; auto-scroll keeps it visible.
  await page.keyboard.press('End');
  await page.waitForTimeout(400);
  listState = await readMoveListState();
  console.log(`End -> activePly=${listState?.activePly} visible=${listState?.activeVisible} scrollWidth=${listState?.scrollWidth}/${listState?.clientWidth}`);
  if (!listState || listState.activePly !== String(plyCount - 1)) failures.push(`End should land on the last ply, got ${listState?.activePly}`);
  if (listState?.activeVisible !== true) failures.push('last ply not scrolled into view');
  if (listState?.scrollWidth !== listState?.clientWidth) failures.push('move list clips sideways after jumping to the last ply');
  // First button returns to the start position.
  await page.getByTestId('move-list-first').click();
  await page.waitForTimeout(400);
  listState = await readMoveListState();
  if (!listState || listState.activePly !== null || !listState.startEntryActive) failures.push(`first button should return to the start position (activePly=${listState?.activePly})`);
  // Autoplay: advances from the start, Space pauses, resumes, stops at the end.
  await page.getByTestId('autoplay-toggle').click();
  await page.waitForTimeout(300);
  listState = await readMoveListState();
  if (listState?.autoplay?.pressed !== 'true') failures.push(`autoplay toggle should be pressed after starting (got ${listState?.autoplay?.pressed})`);
  await page.waitForTimeout(2200);
  listState = await readMoveListState();
  console.log(`autoplay after ~2.5s -> activePly=${listState?.activePly}`);
  if (!listState || listState.activePly === null || Number(listState.activePly) < 0) failures.push('autoplay did not advance from the start position');
  await page.keyboard.press(' '); // Space pauses
  await page.waitForTimeout(300);
  const pausedState = await readMoveListState();
  if (pausedState?.autoplay?.pressed !== 'false') failures.push(`Space should pause autoplay (pressed=${pausedState?.autoplay?.pressed})`);
  const pausedPly = pausedState?.activePly;
  await page.waitForTimeout(1300);
  const stillPaused = await readMoveListState();
  if (stillPaused?.activePly !== pausedPly) failures.push('paused autoplay must not advance');
  await page.getByTestId('autoplay-toggle').click(); // resume
  await page.waitForFunction(() => document.querySelector('[data-testid="autoplay-toggle"]')?.getAttribute('aria-pressed') === 'false', { timeout: 20_000 });
  listState = await readMoveListState();
  console.log(`autoplay finished -> activePly=${listState?.activePly} visible=${listState?.activeVisible} next disabled=${listState?.next?.disabled} last disabled=${listState?.last?.disabled}`);
  if (!listState || listState.activePly !== String(plyCount - 1)) failures.push(`autoplay should stop on the last ply, got ${listState?.activePly}`);
  if (listState?.autoplay?.pressed !== 'false') failures.push('autoplay must stop itself at the end');
  if (listState?.next?.disabled !== true || listState?.last?.disabled !== true) failures.push('next/last must be disabled on the final ply');
  if (listState?.activeVisible !== true) failures.push('autoplay left the final move outside the visible list area');

  // Variation line indented under the move it branches from: play a board
  // variation from ply 0 and check the list (and the existing variation
  // analysis panel) both show it; R clears it.
  await page.locator('.review-workspace [data-testid="move-list-move"][data-ply="0"]').click();
  await page.waitForTimeout(400);
  await page.locator('.review-workspace .stage-board [data-square="e7"]').click();
  await page.locator('.review-workspace .stage-board [data-square="e6"]').click();
  await page.waitForTimeout(2500);
  const variationState = await page.evaluate(() => ({
    line: document.querySelector('.review-workspace [data-testid="move-variation-line"]')?.textContent ?? null,
    inRowOfPly0: Boolean(document.querySelector('.review-workspace [data-testid="move-variation-line"]')?.closest('.move-row')?.querySelector('[data-ply="0"]')),
    evalPanel: Boolean(document.querySelector('.review-workspace .variation-eval')),
    e6Piece: Boolean(document.querySelector('.review-workspace .stage-board [data-square="e6"] piece'))
  }));
  console.log(`variation from ply 0 -> line="${variationState.line}" inRowOfPly0=${variationState.inRowOfPly0} evalPanel=${variationState.evalPanel} boardMoved=${variationState.e6Piece}`);
  if (!variationState.line || !variationState.line.includes('e6')) failures.push(`variation line missing or wrong: "${variationState.line}"`);
  if (!variationState.inRowOfPly0) failures.push('variation line must be indented under the move it branches from');
  if (!variationState.evalPanel) failures.push('existing variation analysis panel disappeared');
  if (!variationState.e6Piece) failures.push('variation move did not land on the board');
  await page.keyboard.press('r');
  await page.waitForTimeout(400);
  const afterReset = await readMoveListState();
  const variationAfterReset = await page.evaluate(() => document.querySelectorAll('.review-workspace [data-testid="move-variation-line"]').length);
  if (variationAfterReset !== 0) failures.push('R must clear the variation line');
  if (!afterReset?.startEntryActive) failures.push('R must return to the start position');

  // --- Phase 5 evaluation graph: dots, scale, click/drag scrubbing, marker ---
  console.log('\n=== evaluation graph ===');
  const keyMomentPlys = plyTypes.map((type, index) => (KEY_MOMENT_TYPES.has(type) ? index : -1)).filter((index) => index >= 0);
  const readGraph = () => page.evaluate(() => {
    const svg = document.querySelector('[data-testid="eval-graph"]');
    if (!svg) return null;
    const box = svg.getBoundingClientRect();
    return {
      box: { x: box.x, y: box.y, width: box.width, height: box.height },
      dotPlys: [...document.querySelectorAll('[data-testid="eval-graph-dot"]')].map((element) => element.getAttribute('data-ply')),
      vertexCys: [...document.querySelectorAll('[data-testid="eval-graph-point"], [data-testid="eval-graph-dot"]')].map((element) => ({ ply: Number(element.getAttribute('data-ply')), cy: Number(element.getAttribute('cy')) })),
      areaWhite: Boolean(document.querySelector('[data-testid="eval-graph-area-white"]')),
      areaBlack: Boolean(document.querySelector('[data-testid="eval-graph-area-black"]')),
      midline: Boolean(document.querySelector('[data-testid="eval-graph-midline"]')),
      markerPly: document.querySelector('[data-testid="eval-graph-current-marker"]')?.getAttribute('data-ply') ?? null
    };
  });
  let graph = await readGraph();
  if (!graph) failures.push('evaluation graph not found');
  else {
    console.log(`graph: ${graph.vertexCys.length} vertices, key dots at [${graph.dotPlys}], areas ${graph.areaWhite}/${graph.areaBlack}, midline=${graph.midline}, marker=${graph.markerPly}`);
    if (graph.dotPlys.join(',') !== keyMomentPlys.join(',')) failures.push(`key-moment dots [${graph.dotPlys}] do not match key-moment plies [${keyMomentPlys}]`);
    if (graph.vertexCys.length !== plyCount) failures.push(`expected ${plyCount} graph vertices, found ${graph.vertexCys.length}`);
    if (!graph.areaWhite || !graph.areaBlack) failures.push('area fills missing');
    if (!graph.midline) failures.push('equal midline missing');
    if (graph.markerPly !== null) failures.push('marker must be hidden at the start position');
    // Mate evaluations must not break the scale: every vertex stays inside the
    // viewBox and the delivered mate saturates at the top (100% White win).
    const outOfScale = graph.vertexCys.filter((vertex) => !Number.isFinite(vertex.cy) || vertex.cy < 0 || vertex.cy > 150);
    if (outOfScale.length) failures.push(`graph vertices out of scale: ${outOfScale.map((vertex) => `ply${vertex.ply}:${vertex.cy}`).join(', ')}`);
    const mateCy = graph.vertexCys.find((vertex) => vertex.ply === plyCount - 1)?.cy;
    if (!(mateCy >= 12 && mateCy <= 20)) failures.push(`mate evaluation should saturate near the top of the scale, cy=${mateCy}`);
  }
  // Click at 50% of the graph width selects the middle ply; the marker follows.
  await page.evaluate(() => document.querySelector('[data-testid="eval-graph"]')?.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(300);
  graph = await readGraph();
  const graphBox = graph?.box;
  if (!graphBox) failures.push('evaluation graph box unavailable for interaction checks');
  else {
    const expectedMiddle = Math.round(((0.5 * 800) - 14) / (800 - 28) * (plyCount - 1));
    await page.mouse.click(graphBox.x + graphBox.width / 2, graphBox.y + graphBox.height / 2);
    await page.waitForTimeout(400);
    const afterClick = await readMoveListState();
    const markerAfterClick = await page.evaluate(() => document.querySelector('[data-testid="eval-graph-current-marker"]')?.getAttribute('data-ply') ?? null);
    console.log(`graph click at 50% -> activePly=${afterClick?.activePly} marker=${markerAfterClick} (expected ${expectedMiddle})`);
    if (afterClick?.activePly !== String(expectedMiddle)) failures.push(`clicking the graph at 50% width should select ply ${expectedMiddle}, got ${afterClick?.activePly}`);
    if (markerAfterClick !== String(expectedMiddle)) failures.push(`graph marker should follow the click (marker=${markerAfterClick})`);
    // The marker follows move-list navigation too.
    await page.locator('.review-workspace [data-testid="move-list-move"][data-ply="0"]').click();
    await page.waitForTimeout(400);
    const markerAfterNav = await page.evaluate(() => document.querySelector('[data-testid="eval-graph-current-marker"]')?.getAttribute('data-ply') ?? null);
    console.log(`marker after move-list navigation -> ${markerAfterNav}`);
    if (markerAfterNav !== '0') failures.push(`graph marker should follow move-list navigation (marker=${markerAfterNav})`);
    // Dragging scrubs: 25% -> 75% of the width ends on the mirrored ply. The
    // move-list click above may have scrolled the page, so bring the graph
    // back into view and re-read its box before the raw mouse operations.
    await page.evaluate(() => document.querySelector('[data-testid="eval-graph"]')?.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(300);
    const dragGraph = await readGraph();
    const dragBox = dragGraph?.box;
    if (!dragBox) failures.push('evaluation graph box unavailable for the drag check');
    else {
      const dragEndPly = Math.max(0, Math.min(plyCount - 1, Math.round(((0.75 * 800) - 14) / (800 - 28) * (plyCount - 1))));
      await page.mouse.move(dragBox.x + dragBox.width * 0.25, dragBox.y + dragBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(dragBox.x + dragBox.width * 0.75, dragBox.y + dragBox.height / 2, { steps: 10 });
      await page.mouse.up();
      await page.waitForTimeout(400);
      const afterDrag = await readMoveListState();
      console.log(`graph drag 25%->75% -> activePly=${afterDrag?.activePly} (expected ${dragEndPly})`);
      if (afterDrag?.activePly !== String(dragEndPly)) failures.push(`dragging the graph should end on ply ${dragEndPly}, got ${afterDrag?.activePly}`);
    }
  }

  // --- bounding boxes + scrollWidth vs clientWidth, desktop and mobile ---
  // Reset the scroll first: the interaction flow above (practice mode, coach
  // chat round trip) can leave the page scrolled, which would shift every
  // getBoundingClientRect y value without changing any real geometry.
  await page.evaluate(() => window.scrollTo(0, 0));
  const measureGeometry = () => page.evaluate(() => {
    const box = (element) => {
      if (!element) return null;
      const r = element.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
    };
    const bar = document.querySelector('.review-workspace .board-with-eval .eval-bar');
    const board = document.querySelector('.review-workspace .board-with-eval .stage-board');
    const grid = document.querySelector('.review-workspace .stage-board .board-grid');
    const moveList = document.querySelector('.review-workspace [data-testid="move-list-panel"]');
    const scrolling = document.scrollingElement;
    const workspace = document.querySelector('.review-workspace');
    return {
      evalBar: box(bar),
      stageBoard: box(board),
      boardGrid: box(grid),
      evalBarMargin: bar ? getComputedStyle(bar).margin : null,
      gapBarRightToBoardLeft: bar && board ? Math.round(board.getBoundingClientRect().left - bar.getBoundingClientRect().right) : null,
      moveListScrollWidth: moveList ? moveList.scrollWidth : null,
      moveListClientWidth: moveList ? moveList.clientWidth : null,
      docScrollWidth: scrolling.scrollWidth,
      docClientWidth: scrolling.clientWidth,
      workspaceScrollWidth: workspace ? workspace.scrollWidth : null,
      workspaceClientWidth: workspace ? workspace.clientWidth : null
    };
  });
  for (const viewport of [{ name: 'desktop-1440x900', width: 1440, height: 900 }, { name: 'mobile-390x844', width: 390, height: 844 }]) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.waitForTimeout(400);
    const geo = await measureGeometry();
    console.log(`\n=== bounding boxes | ${viewport.name} ===`);
    console.log(JSON.stringify(geo, null, 2));
    if (!geo.evalBar || !geo.stageBoard) {
      failures.push(`${viewport.name}: eval bar or stage board not found`);
      continue;
    }
    const heightDiff = Math.abs(geo.evalBar.h - geo.stageBoard.h);
    const topDiff = Math.abs(geo.evalBar.y - geo.stageBoard.y);
    console.log(`eval bar height ${geo.evalBar.h}px vs board ${geo.stageBoard.h}px -> heightDiff=${heightDiff}px, topDiff=${topDiff}px ${heightDiff <= 2 && topDiff <= 2 ? 'OK' : 'FAIL'}`);
    if (heightDiff > 2) failures.push(`${viewport.name}: eval bar height differs from board by ${heightDiff}px (>2px)`);
    if (topDiff > 2) failures.push(`${viewport.name}: eval bar top edge differs from board top by ${topDiff}px (>2px)`);
    if (geo.docScrollWidth > geo.docClientWidth) failures.push(`${viewport.name}: horizontal scrollbar (scrollWidth=${geo.docScrollWidth} > clientWidth=${geo.docClientWidth})`);
    if (geo.moveListScrollWidth === null) failures.push(`${viewport.name}: move list panel not found`);
    else if (geo.moveListScrollWidth !== geo.moveListClientWidth) failures.push(`${viewport.name}: move list clips sideways (scrollWidth=${geo.moveListScrollWidth} > clientWidth=${geo.moveListClientWidth})`);
    console.log(`scrollWidth vs clientWidth: document ${geo.docScrollWidth}/${geo.docClientWidth}, workspace ${geo.workspaceScrollWidth}/${geo.workspaceClientWidth}`);
  }

  // --- console errors ---
  console.log('\n=== console errors ===');
  console.log(consoleErrors.length ? consoleErrors.map((text) => `  ${text}`).join('\n') : 'none');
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
