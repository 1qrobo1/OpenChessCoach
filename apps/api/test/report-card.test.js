// Report card tests.
//
// The synthetic fixtures below are built in a temp directory so no test reads
// the real collected dataset, starts Stockfish, or writes anything outside
// /tmp. The real dataset is exercised separately by scripts/report-card-bench.mjs.
//
// Every fixture is deliberately small and explicit: a test that asserts a rate
// can be checked by hand against the rows it seeded.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const express = require('express');
const { SCHEMA_SQL } = require('../src/dataset/store');
const { openReadOnlyDatabase, loadPlayerDataset, nonKingPieceCount, matchOpening } = require('../src/report/metrics');
const { buildReport } = require('../src/report/dimensions');
const { createReportCardRouter } = require('../src/report/routes');

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const ENDGAME_FEN = '8/5pk1/8/8/8/6K1/5P2/8 w - - 0 40';

function tempDb(prefix = 'report-card') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `occ-${prefix}-`));
  return path.join(dir, 'collected.sqlite');
}

// Create the real schema, then seed rows directly. This mirrors what the importer
// writes without depending on it.
function createDb(dbPath) {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(dbPath);
  db.exec(SCHEMA_SQL);
  return db;
}

function seedGame(db, {
  gameKey,
  white = 'Player',
  black = 'Rival',
  result = '1-0',
  date = '2026.01.01',
  timeControl = '600+0',
  eco = 'C20',
  plies = 40,
  complete = 1,
  observationNumber = 1,
  observationId = null,
  observationComplete = 1,
  missingClassifications = 0,
  classificationFor = () => 'best',
  sanFor = (ply) => (ply === 1 ? 'e4' : 'Nf3'),
  finalFen = ENDGAME_FEN,
  clockFor = () => 300,
  legalMoveCount = 30,
  winBeforeFor = () => 55,
  winAfterFor = () => 54,
  gameExists = false
} = {}) {
  const id = observationId || `${gameKey}-obs-${observationNumber}`;
  if (!gameExists) db.prepare(`INSERT INTO games (
    dataset_id, game_key, game_id, pgn_sha256, pgn_file, chessigma_game_id, white, black, result,
    date, event, eco, time_control, termination, white_elo, black_elo, total_plies, complete,
    observation_count, complete_observation_count, target_observations, partial_reason, snapshot_version
  ) VALUES ('ds','${gameKey}','g-${gameKey}',NULL,NULL,NULL,?,?,?,?,?,?,?,?,1200,1200,?,?,1,1,3,NULL,'v1')`)
    .run(white, black, result, date, 'Live Chess', eco, timeControl, 'normal', plies, complete);
  db.prepare(`INSERT INTO observations (
    observation_id, dataset_id, game_key, observation_number, method, status, complete, validated,
    created_at, imported_at, captured_at, review_id, review_label, capture_sha256, checks_passed,
    checks_total, coverage_json, limitations_json, review_summaries_json, game_analysis_json,
    pgn_sha256, missing_classifications, snapshot_version
  ) VALUES (?, 'ds', ?, ?, 'MODULE-OBSERVATION-v1', 'complete', ?, 1, NULL, NULL, NULL, NULL, NULL, NULL, 12, 12,
    NULL, '[]', '{"white":{"accuracy":88},"black":{"accuracy":80}}', NULL, NULL, ?, 'v1')`)
    .run(id, gameKey, observationNumber, observationComplete, missingClassifications);
  const insertMove = db.prepare(`INSERT INTO moves (
    observation_id, ply, color, san, uci, fen_before, classification, accuracy, eval_before, eval_after,
    cpl, best_move, mate_before, mate_after, win_pct_before, win_pct_after, win_pct_loss,
    top_moves_json, clock, move_time, is_capture, is_check, legal_move_count
  ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,NULL,NULL,?,?,?,NULL,?,NULL,0,0,?)`);
  for (let ply = 1; ply <= plies; ply += 1) {
    const color = ply % 2 === 1 ? 'w' : 'b';
    const fen = ply === plies ? finalFen : START_FEN;
    const classification = classificationFor(ply, color);
    const winBefore = winBeforeFor(ply, color);
    const winAfter = winAfterFor(ply, color);
    insertMove.run(
      id, ply, color, sanFor(ply), 'e2e4', fen, classification, 90, 20, 20, 18, 'e2e4',
      winBefore, winAfter, Math.max(0, winBefore - winAfter), clockFor(ply), legalMoveCount
    );
  }
  return id;
}

function seedReportableGames(db, count, options = {}) {
  db.exec('BEGIN IMMEDIATE');
  try {
    for (let index = 0; index < count; index += 1) {
    const day = String((index % 27) + 1).padStart(2, '0');
    const month = String((index % 12) + 1).padStart(2, '0');
      seedGame(db, {
        gameKey: `g-${index}`,
        date: `2026.${month}.${day}`,
        ...options
      });
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

async function withServer(dbPath, run) {
  const app = express();
  const router = createReportCardRouter({ dbPath });
  app.use(router);
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    return await run(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    router.close();
  }
}

test('endgame detection reads only the FEN piece placement', () => {
  assert.equal(nonKingPieceCount(START_FEN), 30);
  assert.equal(nonKingPieceCount(ENDGAME_FEN), 2);
  assert.equal(nonKingPieceCount('8/8/8/8/8/8/8/8 w - - 0 1'), 0, 'an empty board has no pieces');
});

test('opening matching uses the longest local book line and never guesses', () => {
  assert.equal(matchOpening(['e4', 'c5', 'Nf3']).name, 'Sicilian Defence');
  assert.equal(matchOpening(['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4']).variation, 'Open Sicilian');
  assert.equal(matchOpening(['a3', 'a6']), null);
});

test('a missing dataset file fails with a hint instead of a stack trace', async () => {
  const absent = path.join(os.tmpdir(), `occ-absent-${Date.now()}`, 'collected.sqlite');
  await withServer(absent, async (base) => {
    const response = await fetch(`${base}/api/report-card?player=Nobody`);
    assert.equal(response.status, 503);
    const payload = await response.json();
    assert.match(payload.error, /has not been imported/);
    assert.match(payload.hint, /dataset:snapshot/);
  });
});

test('an empty dataset reports no games rather than an empty report', async () => {
  const dbPath = tempDb('empty');
  const db = createDb(dbPath);
  db.close();
  await withServer(dbPath, async (base) => {
    const response = await fetch(`${base}/api/report-card`);
    assert.equal(response.status, 409);
    const payload = await response.json();
    assert.match(payload.error, /no games yet/i);
  });
});

test('a small sample marks every dimension insufficient instead of scoring it', () => {
  const dbPath = tempDb('small');
  const db = createDb(dbPath);
  seedGame(db, { gameKey: 'one', plies: 20 });
  db.close();
  const dbRead = openReadOnlyDatabase(dbPath);
  const data = loadPlayerDataset(dbRead, 'Player');
  const report = buildReport({ ...data, player: 'Player' });
  dbRead.close();

  assert.equal(report.dimensions.length, 6);
  for (const dimension of report.dimensions) {
    assert.equal(dimension.status, 'insufficient', `${dimension.id} should be insufficient`);
    assert.equal(dimension.verdict, 'insufficient');
    assert.ok(dimension.explanation[0].length > 0, `${dimension.id} explains why`);
    assert.equal(dimension.metrics.length, 0);
  }
  assert.match(report.summary.headline, /Not enough stored evidence/);
});

test('a full sample produces six dimensions with sample sizes and bounded evidence', () => {
  const dbPath = tempDb('full');
  const db = createDb(dbPath);
  seedReportableGames(db, 40, {
    classificationFor: (ply, color) => (color === 'w' && ply % 10 === 1 ? 'blunder' : 'best'),
    sanFor: (ply) => (ply === 5 ? 'O-O' : 'Nf3'),
    winBeforeFor: (ply, color) => (color === 'w' && ply <= 6 ? 95 : 50),
    winAfterFor: (ply, color) => (color === 'w' && ply <= 6 ? 95 : 50)
  });
  db.close();
  const dbRead = openReadOnlyDatabase(dbPath);
  const data = loadPlayerDataset(dbRead, 'Player');
  const report = buildReport({ ...data, player: 'Player' });
  dbRead.close();

  assert.equal(report.engineStarted, false);
  assert.equal(report.dimensions.filter((dimension) => dimension.status === 'ok').length, 6);
  for (const dimension of report.dimensions) {
    assert.ok(dimension.sample.games > 0, `${dimension.id} reports games`);
    assert.ok(dimension.sample.moves > 0, `${dimension.id} reports moves`);
    assert.ok(['high', 'medium', 'low'].includes(dimension.confidence));
    assert.ok(dimension.evidence.length <= 3, `${dimension.id} caps evidence`);
    for (const item of dimension.evidence) {
      assert.ok(item.fen, 'every evidence row carries a FEN');
      assert.ok(item.gameKey);
      assert.ok(item.ply > 0);
    }
    assert.equal(typeof dimension.practice.available, 'boolean');
    if (!dimension.practice.available) assert.ok(dimension.practice.reason.length > 20);
  }
  // 40 games with one blunder every ten white plies: 40 blunders over ~800 moves.
  const tactics = report.dimensions.find((dimension) => dimension.id === 'tactics');
  // 40 games x 4 blunders (plies 1, 11, 21, 31) = 160 classified blunder moves.
  assert.equal(tactics.metrics[0].sample, '160 moves');
  assert.ok(tactics.severity > 0.2);
});

test('conflicting observations never blend: the deterministic choice decides', () => {
  const dbPath = tempDb('conflict');
  const db = createDb(dbPath);
  // Observation 1 (chosen): one blunder. Observation 2: five blunders.
  seedGame(db, {
    gameKey: 'conflict',
    observationNumber: 1,
    classificationFor: (ply, color) => (color === 'w' && ply === 3 ? 'blunder' : 'best')
  });
  seedGame(db, {
    gameKey: 'conflict',
    observationNumber: 2,
    gameExists: true,
    classificationFor: (ply, color) => (color === 'w' && ply <= 9 ? 'blunder' : 'best')
  });
  db.close();
  const dbRead = openReadOnlyDatabase(dbPath);
  const data = loadPlayerDataset(dbRead, 'Player');
  dbRead.close();

  assert.equal(data.games.length, 1);
  assert.equal(data.games[0].blunders, 1, 'only the first observation supplies moves');
  assert.match(data.coverage.rule, /never merged|never merged or averaged/i);
});

test('an incomplete observation is excluded and counted, not silently averaged', () => {
  const dbPath = tempDb('incomplete');
  const db = createDb(dbPath);
  seedGame(db, { gameKey: 'good' });
  seedGame(db, { gameKey: 'partial-game', complete: 0, plies: 20 });
  seedGame(db, { gameKey: 'missing-labels', missingClassifications: 4, plies: 20 });
  db.close();
  const dbRead = openReadOnlyDatabase(dbPath);
  const data = loadPlayerDataset(dbRead, 'Player');
  dbRead.close();

  assert.equal(data.games.length, 1);
  assert.equal(data.coverage.excludedGames, 2);
});

test('time controls are separated and filterable over HTTP', async () => {
  const dbPath = tempDb('tc');
  const db = createDb(dbPath);
  seedReportableGames(db, 8, { timeControl: '600+0' });
  for (let index = 0; index < 8; index += 1) {
    seedGame(db, { gameKey: `b-${index}`, timeControl: '300+0', plies: 40 });
  }
  db.close();

  await withServer(dbPath, async (base) => {
    const all = await (await fetch(`${base}/api/report-card?player=Player`)).json();
    assert.equal(all.coverage.games, 16);
    const categories = all.byTimeControl.map((row) => row.category).sort();
    assert.deepEqual(categories, ['blitz', 'rapid']);
    assert.equal(all.byTimeControl.find((row) => row.category === 'rapid').games, 8);

    const blitzOnly = await (await fetch(`${base}/api/report-card?player=Player&timeControl=blitz`)).json();
    assert.equal(blitzOnly.coverage.games, 8);
    assert.match(blitzOnly.limitations.join(' '), /Only blitz games/);

    const rejected = await fetch(`${base}/api/report-card?player=Player&timeControl=hyperbullet`);
    assert.equal(rejected.status, 400);
    const unknownPlayer = await fetch(`${base}/api/report-card?player=Ghost`);
    assert.equal(unknownPlayer.status, 404);
  });
});

test('recent versus historical compares windows only when both sides have enough games', () => {
  const dbPath = tempDb('windows');
  const db = createDb(dbPath);
  for (let index = 0; index < 10; index += 1) {
    seedGame(db, { gameKey: `w-${index}`, date: `2026.0${(index % 9) + 1}.1${index % 9}`, plies: 40 });
  }
  db.close();
  const dbRead = openReadOnlyDatabase(dbPath);
  const data = loadPlayerDataset(dbRead, 'Player');
  const report = buildReport({ ...data, player: 'Player', filters: { recentWindow: 10 } });
  dbRead.close();

  assert.equal(report.recentVsHistorical.comparable, false, '10 recent games leave no historical window');
  assert.equal(report.recentVsHistorical.rows.length, 0);
  assert.match(report.recentVsHistorical.note, /at least 3/);
});

test('a report is generated without loading the engine module', () => {
  const enginePath = require.resolve('../src/engine');
  const before = Boolean(require.cache[enginePath]);
  const dbPath = tempDb('noengine');
  const db = createDb(dbPath);
  seedReportableGames(db, 10);
  db.close();
  const dbRead = openReadOnlyDatabase(dbPath);
  const data = loadPlayerDataset(dbRead, 'Player');
  const report = buildReport({ ...data, player: 'Player' });
  dbRead.close();
  assert.equal(report.engineStarted, false);
  assert.equal(Boolean(require.cache[enginePath]), before, 'the engine module must not be required');
});

test('the report never writes to the dataset it reads', () => {
  const dbPath = tempDb('readonly');
  const db = createDb(dbPath);
  seedReportableGames(db, 6);
  db.close();
  const before = fs.statSync(dbPath);
  const dbRead = openReadOnlyDatabase(dbPath);
  const data = loadPlayerDataset(dbRead, 'Player');
  buildReport({ ...data, player: 'Player' });
  assert.throws(() => dbRead.exec("INSERT INTO games (dataset_id, game_key) VALUES ('x','y')"), /readonly|read-only/i);
  dbRead.close();
  const after = fs.statSync(dbPath);
  assert.equal(after.size, before.size, 'the database file is untouched');
});

test('invalid query parameters are rejected with 400 and a reason', async () => {
  const dbPath = tempDb('params');
  const db = createDb(dbPath);
  seedReportableGames(db, 6);
  db.close();
  await withServer(dbPath, async (base) => {
    const recent = await fetch(`${base}/api/report-card?player=Player&recent=1`);
    assert.equal(recent.status, 400);
    assert.match((await recent.json()).error, /recent must be an integer/);
    const period = await fetch(`${base}/api/report-card?player=Player&period=forever`);
    assert.equal(period.status, 400);
    const long = await fetch(`${base}/api/report-card?player=${'a'.repeat(80)}`);
    assert.equal(long.status, 400);
  });
});

test('a database that cannot be opened surfaces as 503, not a crash', async () => {
  const app = express();
  const router = createReportCardRouter({
    dbPath: 'ignored.sqlite',
    open: () => { throw new Error('disk says no'); }
  });
  app.use(router);
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const response = await fetch(`${base}/api/report-card?player=Player`);
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /disk says no/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    router.close();
  }
});
