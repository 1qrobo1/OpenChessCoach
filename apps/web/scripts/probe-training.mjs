#!/usr/bin/env node
// probe:training — DOM probe for the training surfaces: Puzzles, Woodpecker,
// Blunder Shield, Blunder Fix, Conversion Trainer, Sparring, Daily plan,
// Chess DNA, Leaderboard, and Game library. TEXT ONLY (no screenshots).
//
// Seeded pass: browser storage is seeded with fixture data (a reviewed
// fixture game built through the real chess-core classification pipeline, an
// imported opening line, and training progress), every /api call the pages
// make is fulfilled in-page with deterministic fixtures, and each route is
// exercised end to end — solving puzzles on the board, walking the
// Woodpecker served-key guard, playing both Blunder Shield choices, solving
// a Blunder Fix position, playing Conversion Trainer accept and reject
// paths, playing a Sparring move with the bot reply, toggling Daily plan
// tasks, reading Chess DNA / Leaderboard numbers, and opening/deleting Game
// library rows into the full review screen.
//
// Empty pass: the same routes load with no seeds and no API stubs, verifying
// empty states and the offline degradation paths (the API server is never
// started; Vite's /api proxy refuses the connections).
//
// No network: a route tripwire fails the probe if any request attempts to
// reach lichess.org. API responses are stubbed, so this probe verifies UI
// behavior, not engine integration (probe:review covers the real engine).
//
// Run with: npm run probe:training   (from apps/web)
// Ports come from WEB_PORT (default 5203) and API_PORT (default 8203,
// reserved but unused because all API traffic is fixture-fulfilled).
// Connects to a running dev server on WEB_PORT when present; otherwise
// starts and later stops its own. Exits non-zero when any check fails.

import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { Chess } from 'chess.js';
import core from '@openchesscoach/core';
import { trainingCandidates, normalizePublicWoodpeckerPuzzles } from '../src/state/training.js';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const WEB_PORT = String(process.env.WEB_PORT || '5203');
const API_PORT = String(process.env.API_PORT || '8203');
const webUrl = `http://127.0.0.1:${WEB_PORT}`;
const apiUrl = `http://127.0.0.1:${API_PORT}`;
void apiUrl;

// React logs its format specifiers literally for the intentional
// chessground-style <piece> element; that warning is benign (probe:review
// allowlists the same one).
const knownConsoleWarnings = [
  /The tag <.+?> is unrecognized in this browser\./
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const dateKey = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const TODAY = new Date();
const YESTERDAY = new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate() - 1);
const TODAY_KEY = dateKey(TODAY);
const YESTERDAY_KEY = dateKey(YESTERDAY);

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

function startProcess(command, args, cwd, logLabel) {
  const child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], shell: false });
  const print = (chunk) => process.stderr.write(`[${logLabel}] ${chunk}`);
  child.stdout.on('data', print);
  child.stderr.on('data', print);
  return child;
}

// The API server is never started: every /api request is fulfilled by the
// in-page fixtures below. Only the Vite dev server is needed.
async function ensureWebServer() {
  const started = [];
  if (await probe(webUrl)) {
    console.log(`Connecting to running dev server at ${webUrl}`);
    return started;
  }
  console.log(`Starting Vite dev server on ${webUrl} ...`);
  const viteBin = path.join(path.dirname(require.resolve('vite/package.json')), 'bin', 'vite.js');
  started.push(startProcess(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', WEB_PORT, '--strictPort'], path.join(here, '..'), 'web'));
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (await probe(webUrl)) return started;
    await sleep(500);
  }
  throw new Error('The dev server did not become ready within 90 seconds.');
}

// ---------------------------------------------------------------------------
// Fixture reviews: built with the real chess-core replay + classification
// pipeline so every field the UI reads matches a genuine /api/review result.
// The only synthetic part is the evaluation ladder (deterministic rawCp per
// position and, for two plies, an explicit engine best move).
// ---------------------------------------------------------------------------

function moveListToPgn(sans, headers) {
  const chess = new Chess();
  for (const san of sans) {
    const move = chess.move(san);
    if (!move) throw new Error(`Fixture move is illegal: ${san}`);
  }
  for (const [key, value] of Object.entries(headers || {})) chess.header(key, value);
  return chess.pgn();
}

const EVAL_LADDER = { 5: 400, 6: 400, 7: -300, 8: -300, 9: -300, 10: 600, 11: 520, 12: 520, 13: 520, 14: 520, 15: 520, 16: 520 };
const BEST_OVERRIDES = { 6: 'f3g5', 10: 'c4f7' };

function buildEval(fen, ply, ladder, bestOverrides) {
  const cp = ladder[ply] ?? 0;
  const position = new Chess(fen);
  const bestUci = bestOverrides[ply] || position.moves({ verbose: true }).map((move) => move.lan).sort()[0];
  return { rawCp: cp, score: `${cp >= 0 ? '+' : ''}${(cp / 100).toFixed(1)}`, bestMove: bestUci, bestMoveUci: bestUci, depth: 14 };
}

function buildReview(pgn, { ladder = {}, bestOverrides = {} } = {}) {
  const game = core.replayPgn(pgn);
  if (!game.records.length) throw new Error('Fixture PGN produced no records');
  const records = game.records.map((record, index) => {
    const engineBefore = buildEval(record.prevFen, index, ladder, bestOverrides);
    const engineAfter = buildEval(record.fen, index + 1, ladder, bestOverrides);
    return { ...record, engineBefore, engineAfter, classification: core.classifyMove(record, index, game.records, engineBefore, engineAfter) };
  });
  const headers = game.headers;
  const summaries = ['w', 'b'].reduce((result, color) => {
    const moves = records.filter((record) => record.color === color && record.classification.type !== 'book');
    const accuracy = core.lichessGameAccuracy(records, color);
    const oppositeAccuracy = core.lichessGameAccuracy(records, color === 'w' ? 'b' : 'w');
    const playerElo = headers[color === 'w' ? 'WhiteElo' : 'BlackElo'];
    const opponentElo = headers[color === 'w' ? 'BlackElo' : 'WhiteElo'];
    result[color] = {
      accuracy,
      gameRating: core.estimateGameRating(accuracy, oppositeAccuracy, playerElo, opponentElo),
      performanceRating: core.performanceRatingFromResult(opponentElo, headers.Result, color),
      averageCentipawnLoss: Number(moves.length ? moves.reduce((sum, record) => sum + Number(record.classification.centipawnLoss || 0), 0) / moves.length : 0).toFixed(1),
      counts: moves.reduce((counts, record) => { counts[record.classification.type] = (counts[record.classification.type] || 0) + 1; return counts; }, {})
    };
    return result;
  }, {});
  return {
    pgn,
    headers,
    finalFen: game.finalFen,
    analysisSettings: { engine: 'Stockfish', depth: 14, verificationDepth: 18, classificationMultiPv: 3, threads: 1, hashMb: 256, clearHashPerPosition: true, recheckedMoves: 0, uncertainMoves: 0 },
    estimatedGameLevel: { available: false, reason: 'No rating model is installed. Place ratingnet.onnx in your app-data folder or set RATING_MODEL_PATH.' },
    records,
    summaries
  };
}

const trainingReview = buildReview(fs.readFileSync(path.join(here, '..', 'fixtures', 'training-fixture.pgn'), 'utf8'), { ladder: EVAL_LADDER, bestOverrides: BEST_OVERRIDES });
const layoutReview = buildReview(moveListToPgn(
  ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nd4', 'Nxe5', 'Qg5', 'Nxf7', 'Qxg2', 'Rf1', 'Qxe4+', 'Be2', 'Nf3#'],
  { Event: 'OpenChessCoach layout fixture', Site: 'Local fixture game', Date: '2026.10.10', Round: '1', White: 'Fixture White', Black: 'Fixture Black', Result: '0-1' }
));

const librarySeed = [
  {
    id: 1002,
    sourceKey: 'openchesscoach-probe-training-fixture',
    title: 'FixturePlayer vs TrainingOpponent',
    username: 'fixtureplayer',
    importSource: 'lichess',
    review: trainingReview
  },
  {
    id: 1001,
    sourceKey: 'openchesscoach-probe-layout-fixture',
    title: 'Fixture White vs Fixture Black',
    review: layoutReview
  }
];

// ---------------------------------------------------------------------------
// Fixture public puzzles (Lichess /api/puzzle/batch/mix shape after the API
// server's projection). Each entry is verified through the app's own
// normalizePublicWoodpeckerPuzzles below, so the probe's solve paths always
// match positions the real normalization accepts.
// ---------------------------------------------------------------------------

const PUBLIC_PUZZLE_GAMES = [
  { sans: ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'Qxf7#'], initialPly: 6, solution: 'h5f7', themes: ['mate', 'oneMovePuzzle'] },
  { sans: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5', 'Be7', 'Nf3'], initialPly: 8, solution: 'g1f3', themes: ['development'] },
  { sans: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4'], initialPly: 6, solution: 'f3d4', themes: ['opening'] }
];

const publicPuzzleFixtures = PUBLIC_PUZZLE_GAMES.map((spec, index) => ({
  puzzle: { id: `probe-puzzle-${index + 1}`, initialPly: spec.initialPly, rating: 1500 + index * 100, themes: spec.themes, solution: [spec.solution] },
  game: {
    id: `probe-game-${index + 1}`,
    pgn: moveListToPgn(spec.sans, { Event: `Probe public game ${index + 1}`, White: `Probe White ${index + 1}`, Black: `Probe Black ${index + 1}`, Result: '*' }),
    perf: 'Blitz',
    players: [{ name: `Probe White ${index + 1}`, color: 'white' }, { name: `Probe Black ${index + 1}`, color: 'black' }]
  }
}));

const normalizedPuzzles = normalizePublicWoodpeckerPuzzles(publicPuzzleFixtures);
if (normalizedPuzzles.length !== PUBLIC_PUZZLE_GAMES.length) throw new Error(`Puzzle fixtures failed normalization: expected ${PUBLIC_PUZZLE_GAMES.length}, got ${normalizedPuzzles.length}`);
for (const [index, spec] of PUBLIC_PUZZLE_GAMES.entries()) {
  if (normalizedPuzzles[index].answerUci !== spec.solution) throw new Error(`Puzzle fixture ${index + 1} normalized to ${normalizedPuzzles[index].answerUci}, expected ${spec.solution}`);
}

// ---------------------------------------------------------------------------
// Fixture opening import (for the Daily plan opening task) and seeds.
// ---------------------------------------------------------------------------

const openingChess = new Chess();
const openingSeed = [{
  id: 'lichess-study-probestdy-1',
  name: 'Italian Opening',
  variation: 'Lichess study · Probe Study',
  startFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  moves: ['e4', 'e5', 'Nf3'].map((san) => {
    const fenBefore = openingChess.fen();
    const played = openingChess.move(san);
    return { move: played.san, uci: played.lan, color: played.color, fenBefore, fenAfter: openingChess.fen(), explanation: '' };
  }),
  lichessStudyId: 'probestdy',
  lichessStudyName: 'Probe Study',
  lichessStudyOwner: 'probe',
  lichessAnnotator: '',
  lichessStudyUrl: 'https://lichess.org/study/probestdy',
  videoUrl: ''
}];

const trainingProgressSeed = {
  rating: 1500,
  attempts: 5,
  correct: 4,
  solved: {},
  solveTimes: [{ seconds: 6, at: Date.now() - 60_000, key: 'woodpecker-public-probe-puzzle-9', mode: 'woodpecker' }],
  daily: { [TODAY_KEY]: ['tactics'], [YESTERDAY_KEY]: ['review'] },
  woodpeckerCycle: 1,
  woodpeckerCyclesCompleted: 0,
  woodpeckerComplete: false
};

const seedPayload = { library: librarySeed, progress: trainingProgressSeed, openings: openingSeed };

// Expected candidates derived with the app's own pure logic, so scenario
// assertions track the real grouping the pages perform.
const expectedCritical = trainingCandidates(librarySeed);
if (expectedCritical.length !== 2) throw new Error(`Expected 2 critical fixture candidates, found ${expectedCritical.length}`);
const expectedConversion = trainingCandidates(librarySeed, 'conversion');
if (expectedConversion.length !== 1) throw new Error(`Expected 1 conversion fixture candidate, found ${expectedConversion.length}`);

// ---------------------------------------------------------------------------
// In-page API stubs. Every stubbed request is fulfilled before it leaves the
// browser, so the probe never depends on (or starts) the API server and no
// request can reach the network. The lichess.org tripwire is always armed.
// ---------------------------------------------------------------------------

const lichessAttempts = [];
const HEALTH_FIXTURE = { ok: true, service: 'openchesscoach-api', engine: { available: true, workers: 2, threads: 1, hashMb: 256, depth: 14, engineName: 'Stockfish (probe fixture)' } };

function bestLegal(fen) {
  try {
    const chess = new Chess(fen);
    const lans = chess.moves({ verbose: true }).map((move) => move.lan).sort();
    if (!lans.length) return null;
    const lan = lans[0];
    const played = chess.move({ from: lan.slice(0, 2), to: lan.slice(2, 4), ...(lan[4] ? { promotion: lan[4] } : {}) });
    return { san: played.san, uci: lan, from: played.from, to: played.to, fen: chess.fen() };
  } catch (_error) {
    return null;
  }
}

const formatScore = (cp) => `${cp >= 0 ? '+' : ''}${(cp / 100).toFixed(1)}`;

async function installStubs(context, options = {}) {
  const settings = { health: true, puzzles: true, analyze: true, bot: true, coach: true, analyzeRawCp: 600, ...options };
  await context.route(/lichess\.org/, async (route) => {
    lichessAttempts.push(route.request().url());
    await route.abort();
  });
  if (settings.health) await context.route('**/api/health', (route) => route.fulfill({ json: HEALTH_FIXTURE }));
  if (settings.puzzles) {
    await context.route('**/api/puzzles/public*', (route) => route.fulfill({ json: { source: 'Lichess public puzzles', puzzles: publicPuzzleFixtures } }));
  }
  if (settings.analyze) {
    const analyzeJson = async (route) => {
      try {
        const body = route.request().postDataJSON() || {};
        const best = bestLegal(body.fen);
        await route.fulfill({ json: { rawCp: settings.analyzeRawCp, score: formatScore(settings.analyzeRawCp), bestMove: best?.uci || '', bestMoveUci: best?.uci || '', depth: Number(body.depth) || 14 } });
      } catch (_error) {
        await route.fulfill({ status: 400, json: { error: 'probe analyze stub failed' } });
      }
    };
    await context.route('**/api/analyze', analyzeJson);
    await context.route('**/api/analyze/stream', async (route) => {
      try {
        const body = route.request().postDataJSON() || {};
        const best = bestLegal(body.fen);
        const evaluation = { rawCp: settings.analyzeRawCp, score: formatScore(settings.analyzeRawCp), bestMove: best?.uci || '', bestMoveUci: best?.uci || '', depth: Number(body.depth) || 20 };
        await route.fulfill({ status: 200, headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' }, body: `event: complete\ndata: ${JSON.stringify(evaluation)}\n\n` });
      } catch (_error) {
        await route.fulfill({ status: 400, json: { error: 'probe stream stub failed' } });
      }
    });
  }
  if (settings.bot) {
    await context.route('**/api/bot/move', async (route) => {
      try {
        const body = route.request().postDataJSON() || {};
        const reply = bestLegal(body.fen);
        if (!reply) {
          await route.fulfill({ status: 400, json: { error: 'No legal moves in this position' } });
          return;
        }
        await route.fulfill({ json: { fen: reply.fen, score: '+0.0', rawCp: 0, bestMove: reply.san, bestMoveUci: reply.uci, move: { san: reply.san, uci: reply.uci, from: reply.from, to: reply.to }, imperfect: false } });
      } catch (_error) {
        await route.fulfill({ status: 400, json: { error: 'probe bot stub failed' } });
      }
    });
  }
  if (settings.coach) {
    await context.route('**/api/coach/hint', (route) => route.fulfill({ json: { hint: 'Probe hint: look for forcing moves first.' } }));
    await context.route('**/api/coach/explain-move', (route) => route.fulfill({ json: { explanation: 'Probe explanation: this move keeps the advantage.' } }));
  }
}

// ---------------------------------------------------------------------------
// Scenario runner: a fresh context per scenario, seeded storage or empty,
// per-scenario console-error bookkeeping, and shared assert helpers.
// ---------------------------------------------------------------------------

const failures = [];
const results = [];
let currentScenario = '';

// The pages shuffle the fetched pool, so the probe must identify the puzzle
// currently on the board (its source label names the fixture id) and play
// that puzzle's solution instead of assuming fixture order.
async function currentPuzzle(page, h) {
  const meta = (await h.texts('.training-meta span')).join(' ');
  const match = meta.match(/Puzzle probe-puzzle-(\d+)/);
  if (!match) throw new Error(`could not identify the current puzzle from "${meta}"`);
  const index = Number(match[1]) - 1;
  const spec = PUBLIC_PUZZLE_GAMES[index];
  const chess = new Chess();
  for (const san of spec.sans.slice(0, spec.initialPly)) chess.move(san);
  return { index, solution: spec.solution, pieceCount: chess.board().flat().filter(Boolean).length };
}

async function solveCurrentPuzzle(page, h) {
  const shown = await currentPuzzle(page, h);
  await h.playMove(shown.solution);
}

function check(condition, message) {
  if (!condition) failures.push(`[${currentScenario}] ${message}`);
  return Boolean(condition);
}

async function scenario(name, routePath, body, { seeded = true, stubs = {}, allowConsole = [] } = {}) {
  currentScenario = name;
  const startedAt = Date.now();
  const consoleErrors = [];
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const helpers = {
    check,
    text: async (selector) => page.locator(selector).first().innerText().catch(() => ''),
    texts: async (selector) => page.locator(selector).allInnerTexts().catch(() => []),
    count: async (selector) => page.locator(selector).count(),
    has: async (selector) => (await page.locator(selector).count()) > 0,
    clickSquare: async (square) => page.click(`[data-square="${square}"]`, { timeout: 5_000 }),
    playMove: async (uci) => {
      await page.click(`[data-square="${uci.slice(0, 2)}"]`, { timeout: 5_000 });
      await page.click(`[data-square="${uci.slice(2, 4)}"]`, { timeout: 5_000 });
    },
    storage: async (key) => page.evaluate((storedKey) => localStorage.getItem(storedKey), key),
    url: () => page.url()
  };
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (knownConsoleWarnings.some((pattern) => pattern.test(text))) return;
    const location = message.location();
    if (allowConsole.some((predicate) => predicate(text, location))) return;
    consoleErrors.push(`${text}${location?.url ? ` (${location.url})` : ''}`);
  });
  page.on('pageerror', (error) => failures.push(`[${name}] Uncaught exception: ${error.message}`));
  try {
    if (seeded) {
      // Seed once per context; reloads keep whatever the app itself has
      // persisted (deletions and toggles must survive a reload).
      await context.addInitScript((seed) => {
        if (localStorage.getItem('openchesscoach.probeSeeded')) return;
        localStorage.setItem('openchesscoach.probeSeeded', '1');
        localStorage.setItem('openchesscoach.library', JSON.stringify(seed.library));
        localStorage.setItem('openchesscoach.trainingProgress', JSON.stringify(seed.progress));
        localStorage.setItem('openchesscoach.lichessOpenings', JSON.stringify(seed.openings));
      }, seedPayload);
    }
    await installStubs(context, stubs);
    await page.goto(`${webUrl}${routePath}`, { waitUntil: 'networkidle', timeout: 60_000 });
    await body(page, helpers);
  } catch (error) {
    failures.push(`[${name}] ${error.message}`);
  } finally {
    if (consoleErrors.length) failures.push(`[${name}] console errors: ${consoleErrors.join(' | ')}`);
    results.push({ name, ms: Date.now() - startedAt, consoleErrors: consoleErrors.length });
    await context.close().catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Seeded scenarios
// ---------------------------------------------------------------------------

async function puzzlesScenario(page, h) {
  await page.waitForSelector('.training-board', { timeout: 20_000 });
  check(await h.count('[data-square]') === 64, `board should render 64 squares, found ${await h.count('[data-square]')}`);
  const shown = await currentPuzzle(page, h);
  check(await h.count('.training-board piece') === shown.pieceCount, `puzzle board should show the ${shown.pieceCount} pieces of puzzle ${shown.index + 1}, found ${await h.count('.training-board piece')}`);
  check((await h.text('.public-puzzle-status')).includes('Loaded 3 public positions'), `pool status should read 3 loaded positions, got "${await h.text('.public-puzzle-status')}"`);
  check((await h.text('.training-meta span')) === 'Position 1 of 3', `training meta should read "Position 1 of 3", got "${await h.text('.training-meta span')}"`);
  check((await h.text('.puzzle-rating strong')) === '1500', `rating should start at 1500, got "${await h.text('.puzzle-rating strong')}"`);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(overflow <= 1, `page should not scroll horizontally (overflow ${overflow}px)`);
  const boardBox = await page.evaluate(() => { const rect = document.querySelector('.training-board .board-grid').getBoundingClientRect(); return { width: rect.width, height: rect.height }; });
  check(Math.abs(boardBox.width / boardBox.height - 1) < 0.05, `board should be square (w=${boardBox.width}, h=${boardBox.height})`);

  // OpenCoach onboarding modal appears when AI is not set up, and enabling
  // it turns the clue button into a working hint flow (stubbed coach).
  await page.getByRole('button', { name: 'Set up OpenCoach' }).click();
  await page.waitForSelector('.ai-onboarding', { timeout: 5_000 });
  await page.getByRole('button', { name: 'Enable AI features' }).click();
  check(await h.count('.ai-onboarding') === 0, 'choosing Enable AI features should close the onboarding modal');
  const hintButton = page.getByRole('button', { name: 'Ask OpenCoach' });
  check(await hintButton.count() === 1, 'hint button should read "Ask OpenCoach" after enabling AI');
  await hintButton.click();
  await page.waitForSelector('.puzzle-hint', { timeout: 5_000 });
  check((await h.text('.puzzle-hint')).includes('Probe hint'), `hint text should come from the coach stub, got "${await h.text('.puzzle-hint')}"`);
  await page.getByRole('button', { name: 'Hide clue' }).click();
  check(await h.count('.puzzle-hint') === 0, 'Hide clue should hide the hint');
  await page.getByRole('button', { name: 'Ask OpenCoach' }).click();
  check(await h.count('.puzzle-hint') === 1, 're-clicking Ask OpenCoach should show the cached hint again');

  // Solve the shown puzzle (the pool is shuffled; the helper identifies it).
  await solveCurrentPuzzle(page, h);
  await page.waitForSelector('.success', { timeout: 5_000 });
  check((await h.text('.success')) === 'You nailed it! +12 rating', `first solve should award +12 rating, got "${await h.text('.success')}"`);
  await page.waitForTimeout(400);
  check((await h.text('.puzzle-analysis-head strong')) === '+6.0', `stubbed live analysis should show +6.0, got "${await h.text('.puzzle-analysis-head strong')}"`);
  check((await h.text('.puzzle-rating strong')) === '1512', `rating should read 1512 after the solve, got "${await h.text('.puzzle-rating strong')}"`);
  const progress = JSON.parse((await h.storage('openchesscoach.trainingProgress')) || '{}');
  check(progress.rating === 1512, 'the +12 rating gain should persist to local storage');
  check((progress.daily?.[TODAY_KEY] || []).includes('tactics'), 'solving a public puzzle should mark the daily tactics task');

  await page.getByRole('button', { name: 'Ask OpenCoach why this move works' }).click();
  await page.waitForSelector('.opencoach-explanation', { timeout: 5_000 });
  check((await h.text('.opencoach-explanation')).includes('Probe explanation'), 'the explanation should come from the coach stub');

  await page.getByRole('button', { name: 'Next position' }).click();
  check((await h.text('.training-meta span')) === 'Position 2 of 3', `Next position should advance to position 2, got "${await h.text('.training-meta span')}"`);
  await page.getByRole('button', { name: 'New random set' }).click();
  await page.waitForFunction(() => document.querySelector('.public-puzzle-status')?.textContent.includes('Loaded 3 public positions'), null, { timeout: 15_000 });
  check((await h.text('.training-meta span')) === 'Position 1 of 3', `New random set should restart at position 1, got "${await h.text('.training-meta span')}"`);
  check(await h.count('.puzzles-external-card [data-testid="external-link"]') === 6, `puzzles external card should render 6 links, found ${await h.count('.puzzles-external-card [data-testid="external-link"]')}`);
}

async function woodpeckerScenario(page, h) {
  await page.waitForSelector('.training-board', { timeout: 20_000 });
  check((await h.text('.training-hero .eyebrow')).toLowerCase() === 'training workspace · cycle 1 / 5', `woodpecker eyebrow should show cycle 1/5, got "${await h.text('.training-hero .eyebrow')}"`);
  const summary = await h.text('.woodpecker-summary');
  check(summary.includes('Average solve') && summary.includes('6.0s'), `woodpecker summary should show the seeded 6.0s average, got "${summary}"`);
  check((await h.text('.training-meta span')) === 'Position 1 of 3 · Cycle 1/5', `training meta should read "Position 1 of 3 · Cycle 1/5", got "${await h.text('.training-meta span')}"`);

  await solveCurrentPuzzle(page, h);
  await page.waitForSelector('.success', { timeout: 5_000 });
  await page.getByRole('button', { name: 'Next position' }).click();
  check((await h.text('.training-meta span')) === 'Position 2 of 3 · Cycle 1/5', `Next position should advance to position 2, got "${await h.text('.training-meta span')}"`);

  const served = JSON.parse((await h.storage('openchesscoach.woodpeckerServedPuzzles')) || '[]');
  check(served.filter((key) => /^woodpecker-public-probe-puzzle-[1-3]$/.test(String(key))).length === 2, `the two viewed puzzles should persist as served keys (the seeded -9 history key must not confuse the count), got ${JSON.stringify(served)}`);

  await page.getByRole('button', { name: 'Refresh public positions' }).click();
  await page.waitForFunction(() => document.querySelector('.woodpecker-status')?.textContent.includes('Loaded 1 fresh positions'), null, { timeout: 15_000 });
  check((await h.text('.training-meta span')) === 'Position 1 of 1 · Cycle 1/5', `refresh should leave only the unserved puzzle, got "${await h.text('.training-meta span')}"`);
}

async function shieldScenario(page, h) {
  await page.waitForSelector('.shield-choices .shield-choice', { timeout: 20_000 });
  check(await h.count('.shield-choices .shield-choice') === 2, `shield should offer two choices, found ${await h.count('.shield-choices .shield-choice')}`);
  check((await h.text('.puzzle-session-head h3')) === 'Two moves. One may be a trap.', `shield headline mismatch: "${await h.text('.puzzle-session-head h3')}"`);
  check((await h.text('.training-meta span')) === 'Position 1 of 2', `shield meta should read "Position 1 of 2", got "${await h.text('.training-meta span')}"`);
  const choiceTexts = await h.texts('.shield-choice');
  const pair = choiceTexts.join(' ');
  const playedSan = pair.includes('a3') ? 'a3' : 'exd4';
  const bestSan = playedSan === 'a3' ? 'Ng5' : 'a5';
  check(choiceTexts.some((value) => value.includes(playedSan)) && choiceTexts.some((value) => value.includes(bestSan)), `shield choices should show the played move and the engine move for the shown candidate, got "${pair}"`);

  // Play the trap first, recover with Try again, then choose the safe move.
  await page.locator('.shield-choice', { hasText: playedSan }).click();
  await page.waitForSelector('.success', { state: 'detached' });
  check((await h.text('.puzzle-coach p')).includes('not the engine'), `unsafe choice should explain itself, got "${await h.text('.puzzle-coach p')}"`);
  check(await h.count('.shield-choice[disabled]') === 2, 'both choices should be disabled after answering');
  await page.getByRole('button', { name: 'Try again' }).click();
  check(await h.count('.shield-choice[disabled]') === 0, 'Try again should re-enable the choices');
  await page.locator('.shield-choice', { hasText: bestSan }).click();
  await page.waitForSelector('.success', { timeout: 5_000 });
  check((await h.text('.puzzle-coach p')).includes('Exactly. The engine') && (await h.text('.puzzle-coach p')).includes(bestSan), `safe choice should confirm the engine move ${bestSan}, got "${await h.text('.puzzle-coach p')}"`);
  await page.getByRole('button', { name: 'Next position' }).click();
  check((await h.text('.training-meta span')) === 'Position 2 of 2', `Next position should advance, got "${await h.text('.training-meta span')}"`);
}

async function blunderFixScenario(page, h) {
  await page.waitForSelector('.training-board', { timeout: 20_000 });
  check((await h.text('.puzzle-session-head h3')) === '4. a3', `Blunder Fix should start at the fixture blunder "4. a3", got "${await h.text('.puzzle-session-head h3')}"`);
  const coachText = await h.text('.puzzle-coach p');
  check(coachText.includes('stronger forcing move than a3'), `coach copy should name the blunder, got "${coachText}"`);
  await h.playMove('f3g5');
  await page.waitForSelector('.success', { timeout: 5_000 });
  check((await h.text('.success')) === 'You nailed it! +12 rating', `first solve should award +12, got "${await h.text('.success')}"`);
  check((await h.text('.puzzle-coach p')).includes('The engine\u2019s recommended move is Ng5'), `coach copy should confirm Ng5, got "${await h.text('.puzzle-coach p')}"`);
  const blunderDaily = JSON.parse((await h.storage('openchesscoach.trainingProgress')) || '{}');
  check((blunderDaily.daily?.[TODAY_KEY] || []).includes('blunders'), 'solving a Blunder Fix position should mark the daily blunders task');
  await page.getByRole('button', { name: 'Next position' }).click();
  await page.waitForTimeout(300);
  check((await h.text('.puzzle-session-head h3')) === '5... exd4', `Next position should reach the second blunder, got "${await h.text('.puzzle-session-head h3')}"`);
}

async function conversionScenario(page, h) {
  await page.waitForSelector('.training-board', { timeout: 20_000 });
  check((await h.text('.puzzle-session-head h3')) === '6. Nxd4', `Conversion Trainer should start at "6. Nxd4", got "${await h.text('.puzzle-session-head h3')}"`);
  await h.playMove(conversionTryUci);
  await page.waitForSelector('.success', { timeout: 10_000 });
  const coachText = await h.text('.puzzle-coach p');
  check(coachText.includes('Good move — you kept your advantage'), `accepted move should confirm the kept advantage, got "${coachText}"`);
  check(coachText.includes('Bxf7+'), `coach copy should name the engine recommendation Bxf7+, got "${coachText}"`);
  const conversionDaily = JSON.parse((await h.storage('openchesscoach.trainingProgress')) || '{}');
  check((conversionDaily.daily?.[TODAY_KEY] || []).includes('conversion'), 'keeping a conversion should mark the daily conversion task');
  await page.getByRole('button', { name: 'Next position' }).click();
  await page.waitForTimeout(300);
  check(await h.count('.success') === 0, 'Next position should clear the success feedback (single-candidate wrap)');
}

async function conversionRejectScenario(page, h) {
  await page.waitForSelector('.training-board', { timeout: 20_000 });
  await h.playMove(conversionTryUci);
  await page.waitForFunction(() => document.querySelector('.puzzle-coach p')?.textContent.includes('gives up too much'), null, { timeout: 15_000 });
  check(await h.has('.button-row .primary'), 'rejected move should offer Try again');
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.waitForTimeout(300);
  const coachText = await h.text('.puzzle-coach p');
  check(coachText.includes('stronger forcing move than Nxd4'), `Try again should reset the coach copy, got "${coachText}"`);
  check(await h.count('.success') === 0, 'rejected move should never show success');
}

async function sparringScenario(page, h) {
  await page.waitForSelector('.sparring-board', { timeout: 20_000 });
  check(await h.count('.bot-card') === 5, `sparring roster should show 5 personas, found ${await h.count('.bot-card')}`);
  check((await h.text('.bot-card.active strong')) === 'The Looter', `default persona should be The Looter, got "${await h.text('.bot-card.active strong')}"`);
  await page.locator('.bot-card', { hasText: 'The Kid' }).click();
  check((await h.text('.bot-status strong')) === 'The Kid', `choosing a persona should switch the status name, got "${await h.text('.bot-status strong')}"`);
  await h.playMove('e2e4');
  await page.waitForSelector('.engine-detail', { timeout: 15_000 });
  check(await h.count('.sparring-recovery') === 0, 'stubbed bot replies should never surface the recovery panel');
  check(await h.count('.bot-line') >= 1, 'the bot should speak after its reply');
  const detail = await h.text('.engine-detail');
  check(detail.includes('engine top choice'), `reply panel should show the engine comparison, got "${detail}"`);
  await page.getByRole('button', { name: 'New game' }).click();
  await page.waitForTimeout(300);
  check(await h.count('[data-square="e2"] piece.pawn.white') === 1, 'New game should restore the start position');
  check(await h.count('.bot-line') === 0, 'New game should clear the chat');
}

// A legal opening for the Conversion Trainer check that differs from the
// stored engine best move, so acceptance exercises the evaluation stub
// rather than a best-move match.
const conversionTryUci = (() => {
  const chess = new Chess(expectedConversion[0].prevFen);
  return chess.moves({ verbose: true }).map((move) => move.lan).sort().find((lan) => lan !== expectedConversion[0].answerUci);
})();

async function dailyScenario(page, h) {
  await page.waitForSelector('.daily-plan-list', { timeout: 20_000 });
  check(await h.count('.daily-task') === 5, `the data-driven plan should list 5 tasks, found ${await h.count('.daily-task')}`);
  check((await h.text('.daily-count strong')) === '1/5', `seeded progress should show 1/5, got "${await h.text('.daily-count strong')}"`);
  const tactics = page.locator('.daily-task', { hasText: 'One-move tactics' });
  check((await tactics.getAttribute('class')).includes('is-complete'), 'the seeded tactics task article should be marked complete');
  check((await tactics.locator('.daily-task-time').innerText().catch(() => '')).includes('5 min'), `the tactics task should carry a 5-minute estimate, got "${await tactics.locator('.daily-task-time').innerText().catch(() => '')}"`);
  const review = page.locator('.daily-task', { hasText: 'Review a recent game' });
  check((await review.locator('small').innerText()).includes('FixturePlayer vs TrainingOpponent'), `review task should cite the latest library game, got "${await review.locator('small').innerText()}"`);
  check((await review.locator('.daily-task-time').innerText().catch(() => '')).includes('10 min'), `the review task should carry a 10-minute estimate, got "${await review.locator('.daily-task-time').innerText().catch(() => '')}"`);
  const opening = page.locator('.daily-task', { hasText: 'Opening drills' });
  const openingCopy = await opening.locator('.daily-task-copy').innerText();
  check(openingCopy.includes('1 opening drill'), `the opening task should count the fixture drill, got "${openingCopy}"`);
  check(openingCopy.includes('From your saved reviews'), `the opening task should be built from saved reviews, got "${openingCopy}"`);
  const blunders = page.locator('.daily-task', { hasText: 'Retry recent blunders' });
  const blundersCopy = await blunders.locator('.daily-task-copy').innerText();
  check(blundersCopy.includes('2 critical positions'), `the blunders task should count the two fixture blunders, got "${blundersCopy}"`);
  check(blundersCopy.includes('4 min'), `the blunders task should estimate 4 minutes, got "${blundersCopy}"`);
  const conversion = page.locator('.daily-task', { hasText: 'Convert winning positions' });
  const conversionCopy = await conversion.locator('.daily-task-copy').innerText();
  check(conversionCopy.includes('1 position'), `the conversion task should count the slipped position, got "${conversionCopy}"`);
  const stats = await h.text('.daily-stats');
  check(stats.includes('Current streak') && stats.includes('2 days'), `the daily stats should show the seeded 2-day streak, got "${stats}"`);

  await review.getByRole('button', { name: 'Mark done' }).click();
  await page.waitForTimeout(300);
  check((await h.text('.daily-count strong')) === '2/5', `marking review done should show 2/5, got "${await h.text('.daily-count strong')}"`);
  const stored = JSON.parse((await h.storage('openchesscoach.trainingProgress')) || '{}');
  check((stored.daily?.[TODAY_KEY] || []).includes('review'), 'marking done should persist to the daily map');
  await review.getByRole('button', { name: 'Undo' }).click();
  await page.waitForTimeout(300);
  check((await h.text('.daily-count strong')) === '1/5', `undo should restore 1/5, got "${await h.text('.daily-count strong')}"`);

  await tactics.getByRole('button', { name: 'Start' }).click();
  await page.waitForSelector('.training-board', { timeout: 20_000 });
  check((await h.url()).endsWith('/puzzles'), `the tactics Start button should navigate to /puzzles, got ${await h.url()}`);
}

async function dnaScenario(page, h) {
  await page.waitForSelector('.dna-grid', { timeout: 20_000 });
  const hero = await h.text('.hero p');
  check(hero.includes('2 reviewed games') && hero.includes('player identity confirmed in 1'), `DNA hero should summarize 2 games with 1 identified, got "${hero}"`);
  check(await h.count('.dna-card') === 6, `DNA should render 6 dimensions, found ${await h.count('.dna-card')}`);
  const expected = { 'Accuracy trend': '47.7', 'Mistake types': null, 'Opening mistakes': '0', 'Time pressure': '100', Conversion: '75', Tactics: '80' };
  for (const [label, value] of Object.entries(expected)) {
    const card = page.locator('.dna-card', { hasText: label });
    const head = await card.locator('.dna-card-head strong').innerText();
    check(value === null ? head.includes('\u2014') : head.includes(value), `DNA ${label} should read ${value ?? '\u2014'}, got "${head}"`);
  }
  const mistakes = page.locator('.dna-card', { hasText: 'Mistake types' });
  const mistakesCopy = await mistakes.locator('p').innerText();
  check(mistakesCopy.includes('blunders \u00d7 1') && mistakesCopy.includes('inaccuracies \u00d7 1'), `mistake counts should come from saved records, got "${mistakesCopy}"`);
  check(mistakesCopy.includes('1 game without a matching username was excluded'), `the identity note should be grammatical, got "${mistakesCopy}"`);
  const pressure = page.locator('.dna-card', { hasText: 'Time pressure' });
  const pressureCopy = await pressure.locator('p').innerText();
  check(pressureCopy.includes('0 mistakes') && pressureCopy.includes('8 timed moves'), `time pressure should be measured from the fixture clocks, got "${pressureCopy}"`);
  check(await h.count('.trend.experimental') === 2, `accuracy trend and time pressure should be labeled experimental, found ${await h.count('.trend.experimental')}`);
  const accuracy = page.locator('.dna-card', { hasText: 'Accuracy trend' });
  check((await accuracy.locator('.trend.experimental').innerText()).includes('First sample'), `a single-game accuracy trend should read First sample, got "${await accuracy.locator('.trend.experimental').innerText()}"`);
}

async function leaderboardScenario(page, h) {
  await page.waitForSelector('.metrics', { timeout: 20_000 });
  const main = await h.text('.main');
  check(main.includes('Reviews completed') && main.includes('2'), 'leaderboard should show 2 reviews');
  check(main.includes('Critical positions') && main.includes('2'), 'leaderboard should show 2 critical positions');
  check(main.includes('2 days'), `seeded streak should read 2 days, got "${main.match(/Current streak[^0-9]*([0-9]+ days?)/)?.[1] ?? main}"`);
  check(main.includes('1500'), 'leaderboard should show the seeded puzzle rating');
}

async function libraryScenario(page, h) {
  await page.waitForSelector('.library-list', { timeout: 20_000 });
  check(await h.count('.library-row') === 2, `library should list 2 fixture reviews, found ${await h.count('.library-row')}`);
  const firstRow = page.locator('.library-row').first();
  check((await firstRow.locator('strong').innerText()) === 'FixturePlayer vs TrainingOpponent', `newest review should lead the list, got "${await firstRow.locator('strong').innerText()}"`);
  const firstMeta = await firstRow.locator('span').innerText();
  check(firstMeta.includes('16 plies') && firstMeta.includes(`${Number(trainingReview.summaries.w.accuracy).toFixed(1)}% White accuracy`), `library row should summarize the review, got "${firstMeta}"`);

  await page.locator('.library-row', { hasText: 'Fixture White' }).getByRole('button', { name: 'Delete' }).click();
  await page.waitForTimeout(500);
  check(await h.count('.library-row') === 1, 'Delete should remove the row');
  const stored = JSON.parse((await h.storage('openchesscoach.library')) || '[]');
  check(stored.length === 1 && stored[0].title === 'FixturePlayer vs TrainingOpponent', 'Delete should persist the remaining review');
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.library-row', { timeout: 20_000 });
  check(await h.count('.library-row') === 1, 'the deletion should survive a reload');

  await page.locator('.library-row').first().getByRole('button', { name: 'Open' }).click();
  await page.waitForSelector('[data-testid="review-summary-counts"]', { timeout: 20_000 });
  check((await h.url()).endsWith('/review'), `Open should navigate to the review route, got ${await h.url()}`);
  await page.getByTestId('start-review').click();
  await page.waitForSelector('[data-testid="move-list-move"]', { timeout: 20_000 });
  check(await h.count('[data-testid="move-list-move"]') === 16, `the saved review should open with 16 moves, found ${await h.count('[data-testid="move-list-move"]')}`);
}

// ---------------------------------------------------------------------------
// Empty-storage scenarios: no seeds and no API stubs, so the pages see empty
// libraries and a refused /api proxy. Only the lichess tripwire is armed.
// ---------------------------------------------------------------------------

const NO_STUBS = { health: false, puzzles: false, analyze: false, bot: false, coach: false };
const allowOfflineApiErrors = [(text, location) => /Failed to load resource/.test(text) && /\/api\//.test(location?.url || '')];

async function emptyTrainingScenario(page, h) {
  await page.waitForSelector('.training-session', { timeout: 20_000 });
  check((await h.text('.training-session h3')) === 'No personal positions yet', `empty training pages should show the empty state, got "${await h.text('.training-session h3')}"`);
  await page.getByRole('button', { name: 'Open Game Review' }).click();
  await page.waitForTimeout(300);
  check((await h.url()).endsWith('/review'), `the empty-state button should navigate to review, got ${await h.url()}`);
}

async function emptyPoolScenario(page, h) {
  await page.waitForSelector('.training-session', { timeout: 20_000 });
  check((await h.text('.training-session h3')) === 'Public puzzle set unavailable', `offline pool pages should degrade gracefully, got "${await h.text('.training-session h3')}"`);
  const status = await h.text('.training-session p');
  check(status.includes('Could not fetch public puzzles'), `offline pool pages should show the friendly fetch failure, got "${status}"`);
  check(await h.count('.training-session button') >= 1, 'the empty state should offer a retry button');
}

// ---------------------------------------------------------------------------
// Opening Trainer scenarios (review-driven drills)
// ---------------------------------------------------------------------------

async function openingDrillsScenario(page, h) {
  // Arrive on Puzzles, then use the sidebar: Opening Trainer must live in the
  // enabled Training group, while Upcoming keeps only Courses with its
  // "in the meantime" links.
  await page.goto(`${webUrl}/puzzles`, { waitUntil: 'networkidle', timeout: 60_000 });
  await page.waitForSelector('.training-board', { timeout: 20_000 });
  const navItem = page.locator('.nav-item:not([disabled])', { hasText: 'Opening Trainer' });
  check(await navItem.count() === 1, `Opening Trainer must be an enabled nav item, found ${await navItem.count()}`);
  check(await page.locator('.nav-item[disabled]', { hasText: 'Courses' }).count() === 1, 'Courses must remain the only disabled Upcoming item');
  check(await h.count('[data-testid="nav-meantime"]') === 1, `only Courses should carry in-the-meantime links, found ${await h.count('[data-testid="nav-meantime"]')}`);
  check(await h.count('[data-testid="nav-meantime"] [data-testid="external-link"]') === 3, 'the Courses meantime block should keep its 3 links');
  await navItem.click();
  await page.waitForSelector('[data-testid="opening-drills-panel"]', { timeout: 20_000 });
  check((await h.url()).endsWith('/opening'), `the nav item should open the Opening Trainer route, got ${await h.url()}`);

  const summary = await h.text('[data-testid="opening-drills-summary"]');
  check(summary.includes('0') && summary.includes('1'), `the fixture review should yield exactly one new drill, got "${summary}"`);
  const start = page.getByTestId('opening-drill-start');
  check(await start.isEnabled(), 'the start button must be enabled for a fresh drill');
  await start.click();
  await page.waitForSelector('[data-testid="opening-drills-panel"] .training-board', { timeout: 20_000 });

  // The drill is the fixture blunder 4.a3 (position after 3...Nf6); the
  // stored engine move is Ng5. Solve it on the first try.
  await h.playMove('f3g5');
  await page.waitForSelector('[data-testid="opening-drill-feedback"]', { timeout: 5_000 });
  const feedback = await h.text('[data-testid="opening-drill-feedback"]');
  check(feedback.includes('Correct on the first try'), `first-try solve should be confirmed, got "${feedback}"`);
  check(feedback.includes('Next review in about 1 day'), `a first correct answer schedules box 1 (1 day), got "${feedback}"`);
  const explanation = await h.text('[data-testid="opening-drill-explanation"]');
  check(explanation.includes('a3') && explanation.includes('Ng5'), `the explanation should name the played move and the engine move, got "${explanation}"`);
  const drillProgress = JSON.parse((await h.storage('openchesscoach.openingDrillProgress')) || '{}');
  const progressValues = Object.values(drillProgress);
  check(progressValues.length === 1 && progressValues[0].box === 1, `the answered drill should persist at Leitner box 1, got ${JSON.stringify(drillProgress)}`);
  const stored = JSON.parse((await h.storage('openchesscoach.trainingProgress')) || '{}');
  check((stored.daily?.[TODAY_KEY] || []).includes('opening'), 'a first-try drill solve should mark the daily opening task');
  await page.getByTestId('opening-drill-next').click();
  await page.waitForSelector('[data-testid="opening-drill-session-complete"]', { timeout: 5_000 });
  await page.waitForSelector('[data-testid="opening-drills-summary"]', { timeout: 5_000 });
  check((await h.text('[data-testid="opening-drills-summary"]')).length > 0, 'the summary should return after the session ends');
}

async function openingDrillsLapseScenario(page, h) {
  await page.waitForSelector('[data-testid="opening-drills-panel"]', { timeout: 20_000 });
  await page.getByTestId('opening-drill-start').click();
  await page.waitForSelector('[data-testid="opening-drills-panel"] .training-board', { timeout: 20_000 });
  await h.playMove('a2a3');
  await page.waitForFunction(() => document.querySelector('[data-testid="opening-drill-feedback"]')?.textContent.includes('Try again') || document.querySelector('.button-row')?.textContent.includes('Try again'), null, { timeout: 5_000 });
  check(await page.getByRole('button', { name: 'Show the move' }).count() === 1, 'a wrong answer should offer Try again and Show the move');
  const wrongFeedback = await h.text('[data-testid="opening-drill-feedback"]');
  check(!wrongFeedback.includes('Correct'), `a wrong answer must never claim success, got "${wrongFeedback}"`);
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.waitForTimeout(200);
  await h.playMove('f3g5');
  await page.waitForFunction(() => document.querySelector('[data-testid="opening-drill-feedback"]')?.textContent.includes('another try'), null, { timeout: 5_000 });
  const feedback = await h.text('[data-testid="opening-drill-feedback"]');
  check(feedback.includes('Found it after another try'), `the retry should be acknowledged, got "${feedback}"`);
  check(feedback.includes('Next review in about 10 minutes'), `a lapsed drill comes back in minutes (box 0), got "${feedback}"`);
}

async function openingDrillsRevealScenario(page, h) {
  await page.waitForSelector('[data-testid="opening-drills-panel"]', { timeout: 20_000 });
  await page.getByTestId('opening-drill-start').click();
  await page.waitForSelector('[data-testid="opening-drills-panel"] .training-board', { timeout: 20_000 });
  await h.playMove('a2a3'); // a wrong answer is required before the reveal choice appears
  await page.getByRole('button', { name: 'Show the move' }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="opening-drill-feedback"]')?.textContent.includes('Here is the move'), null, { timeout: 5_000 });
  const explanation = await h.text('[data-testid="opening-drill-explanation"]');
  check(explanation.includes('Ng5'), `the reveal should still explain the engine move, got "${explanation}"`);
  const drillProgress = JSON.parse((await h.storage('openchesscoach.openingDrillProgress')) || '{}');
  const progressValues = Object.values(drillProgress);
  check(progressValues.length === 1 && progressValues[0].box === 0 && progressValues[0].lastOutcome === 'incorrect', `a revealed drill must persist as a lapse (box 0), got ${JSON.stringify(drillProgress)}`);
  const stored = JSON.parse((await h.storage('openchesscoach.trainingProgress')) || '{}');
  check(!(stored.daily?.[TODAY_KEY] || []).includes('opening'), 'revealing must not mark the daily opening task');
}

// ---------------------------------------------------------------------------
// Main runner
// ---------------------------------------------------------------------------

let browser;
const servers = await ensureWebServer();
try {
  browser = await chromium.launch();
  await scenario('puzzles', '/puzzles', puzzlesScenario);
  await scenario('woodpecker', '/woodpecker', woodpeckerScenario);
  await scenario('shield', '/shield', shieldScenario);
  await scenario('blunder-fix', '/training', blunderFixScenario);
  await scenario('conversion', '/conversion', conversionScenario);
  await scenario('conversion-reject', '/conversion', conversionRejectScenario, { stubs: { analyzeRawCp: -300 } });
  await scenario('sparring', '/sparring', sparringScenario);
  await scenario('daily', '/daily', dailyScenario);
  await scenario('dna', '/dna', dnaScenario);
  await scenario('leaderboard', '/leaderboard', leaderboardScenario);
  await scenario('library', '/library', libraryScenario);

  await scenario('opening-drills', '/openings', openingDrillsScenario);
  await scenario('opening-drills-lapse', '/openings', openingDrillsLapseScenario);
  await scenario('opening-drills-reveal', '/openings', openingDrillsRevealScenario);

  await scenario('empty: library', '/library', async (page, h) => {
    await page.waitForSelector('.library-list', { timeout: 20_000 });
    check((await h.text('.library-list')).includes('No saved reviews yet'), 'empty library should show the empty state');
  }, { seeded: false, stubs: NO_STUBS, allowConsole: allowOfflineApiErrors });
  await scenario('empty: daily', '/daily', async (page, h) => {
    await page.waitForSelector('.daily-plan-list', { timeout: 20_000 });
    check((await h.text('.daily-count strong')) === '0/5', `empty daily plan should show 0/4, got "${await h.text('.daily-count strong')}"`);
    check(await page.locator('.daily-task', { hasText: 'Review a recent game' }).getByRole('button', { name: 'Set up games' }).count() === 1, 'unavailable tasks should offer Set up games');
  }, { seeded: false, stubs: NO_STUBS, allowConsole: allowOfflineApiErrors });
  await scenario('empty: blunder-fix', '/training', emptyTrainingScenario, { seeded: false, stubs: NO_STUBS, allowConsole: allowOfflineApiErrors });
  await scenario('empty: shield', '/shield', emptyTrainingScenario, { seeded: false, stubs: NO_STUBS, allowConsole: allowOfflineApiErrors });
  await scenario('empty: conversion', '/conversion', emptyTrainingScenario, { seeded: false, stubs: NO_STUBS, allowConsole: allowOfflineApiErrors });
  await scenario('empty: puzzles', '/puzzles', emptyPoolScenario, { seeded: false, stubs: NO_STUBS, allowConsole: allowOfflineApiErrors });
  await scenario('empty: woodpecker', '/woodpecker', emptyPoolScenario, { seeded: false, stubs: NO_STUBS, allowConsole: allowOfflineApiErrors });
  await scenario('empty: opening-drills', '/openings', async (page, h) => {
    await page.waitForSelector('[data-testid="opening-drills-panel"]', { timeout: 20_000 });
    check((await h.text('[data-testid="opening-drills-panel"]')).includes('No opening drills yet'), 'the drills panel should show its empty state without saved reviews');
    await page.locator('[data-testid="opening-drills-panel"]').getByRole('button', { name: 'Open Game Review' }).click();
    await page.waitForTimeout(300);
    check((await h.url()).endsWith('/review'), `the empty-state button should open review, got ${await h.url()}`);
  }, { seeded: false, stubs: NO_STUBS, allowConsole: allowOfflineApiErrors });
  await scenario('empty: dna', '/dna', async (page, h) => {
    await page.waitForSelector('.dna-grid', { timeout: 20_000 });
    // With no saved reviews the page shows one intentional empty state instead
    // of six score cards reading "—". The six dimensions are named as pending
    // evidence, never scored.
    check((await h.text('.dna-grid')).includes('No reviews saved yet'), 'empty DNA should explain that no reviews are saved yet');
    check(await h.count('.dna-card') === 0, `empty DNA should not render score cards, found ${await h.count('.dna-card')}`);
    check(await h.count('.dna-pending span') === 6, `empty DNA should name the six pending dimensions, found ${await h.count('.dna-pending span')}`);
  }, { seeded: false, stubs: NO_STUBS, allowConsole: allowOfflineApiErrors });
  await scenario('empty: leaderboard', '/leaderboard', async (page, h) => {
    await page.waitForSelector('.metrics', { timeout: 20_000 });
    const main = await h.text('.main');
    check(main.includes('0 days'), `empty leaderboard should show a 0-day streak, got "${main}"`);
  }, { seeded: false, stubs: NO_STUBS, allowConsole: allowOfflineApiErrors });
  await scenario('empty: sparring', '/sparring', async (page, h) => {
    await page.waitForSelector('.sparring-board', { timeout: 20_000 });
    check(await h.count('.bot-card') === 5, 'the sparring roster should render without any library or API');
  }, { seeded: false, stubs: NO_STUBS, allowConsole: allowOfflineApiErrors });

  console.log('\nscenario results:');
  for (const result of results) console.log(`  ${result.name.padEnd(22)} ${String(result.ms).padStart(6)}ms  console errors: ${result.consoleErrors}`);
  if (lichessAttempts.length) failures.push(`lichess.org was requested ${lichessAttempts.length} times: ${lichessAttempts.join(', ')}`);
  if (failures.length) {
    console.log(`
PROBE FAILED (${failures.length}):`);
    for (const failure of failures) console.log(`  - ${failure}`);
    process.exitCode = 1;
  } else {
    console.log('\nPROBE PASSED');
  }
} finally {
  await browser?.close().catch(() => {});
  for (const server of servers) if (!server.killed) server.kill();
}

