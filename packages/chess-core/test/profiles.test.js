'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const {
  CLASSIFICATION_PROFILES,
  CLASSIFICATION_THRESHOLDS,
  classifyMove,
  materialBalanceCp,
  classifyMoveWithProfile,
  expectedScore
} = require('../src/index.js');

const FIXTURES = path.join(__dirname, 'fixtures', 'profiles');

// Explicit opt-in used only by tests and experiments: the named profiles ship
// with excellent.enabled false.
const EXCELLENT_ON = {
  ...CLASSIFICATION_PROFILES.chesscom,
  name: 'chesscom-excellent',
  excellent: { enabled: true, expectedPointsLoss: 0.045 }
};
const load = (name) => zlib
  .gunzipSync(fs.readFileSync(path.join(FIXTURES, name + '.jsonl.gz')))
  .toString('utf8')
  .split(/\r?\n/)
  .filter(Boolean)
  .map(JSON.parse);

const gamesOf = (rows) => new Map(rows.map(([key, sans]) => [key, sans]));

// Fixture row: [key, ply, color, uci, san, prevFen, fen, captured, observations, expected]
// Observation: [beforeCp, beforeBestUci, afterCp, afterBestUci, alternatives, materialLoss]
function reconstruct(sans, row) {
  const [, ply, color, uci, san, prevFen, fen, captured] = row;
  const records = sans.map((entry, i) => ({ ply: i, uci: '', san: entry, color: 'w', prevFen: '', fen: '' }));
  const record = { ply: ply - 1, uci, san, color, prevFen, fen, captured: captured === 1 };
  records[ply - 1] = record;
  return { index: ply - 1, record, records };
}

const beforeOf = (o) => ({
  rawCp: o[0],
  bestMoveUci: o[1],
  alternatives: (o[4] || []).map(([rawCp, bestMoveUci]) => ({ rawCp, bestMoveUci }))
});
const afterOf = (o) => ({ rawCp: o[2], bestMoveUci: o[3] });

function majorityType(types) {
  const tally = {};
  for (const type of types) tally[type] = (tally[type] || 0) + 1;
  const ranked = Object.entries(tally).sort((a, b) => b[1] - a[1] || types.indexOf(a[0]) - types.indexOf(b[0]));
  return ranked[0][0];
}

// These compat rows were labelled brilliant by the old immediate-capture rule.
// The tightened rule intentionally removes the badge; the value records the
// replacement label so every non-Brilliant label remains pinned exactly.
const BRILLIANT_RECLASSIFIED = new Map([
  ['g001|15', 'best'],
  ['g009|22', 'best'],
  ['g010|47', 'best'],
  ['g012|42', 'best'],
  ['g016|16', 'best'],
  ['g017|15', 'only-move'],
  ['g025|30', 'great'],
  ['g026|13', 'great'],
  ['g038|42', 'great'],
  ['g042|9', 'great'],
  ['g043|18', 'best'],
  ['g049|23', 'best'],
  ['g057|34', 'great'],
  ['g057|64', 'great'],
  ['g060|21', 'great'],
  ['g060|75', 'great'],
  ['g064|91', 'best'],
  ['g071|19', 'great'],
  ['g074|34', 'great'],
  ['g074|48', 'best'],
  ['g075|24', 'best'],
  ['g075|32', 'best'],
  ['g075|34', 'best'],
  ['g076|28', 'best'],
  ['g078|37', 'best'],
  ['g078|77', 'best'],
  ['g086|24', 'great'],
  ['g089|12', 'great'],
  ['g090|92', 'best']
]);

// These compat rows predate the material Blunder rule. Apply the intentional
// rule to the stored expectation so the snapshot still pins the evaluation
// ladder exactly:
//   - a corpus Blunder with no measured material loss is now a Mistake;
//   - a corpus Miss with a material loss is no longer a Miss, so the ladder's
//     top rung decides (Blunder here).
// The stored materialLoss agrees with materialLostThroughBestReply on every
// Blunder row in both fixtures.
function materialAdjustedExpectation(row, record) {
  const observations = row[8] || [];
  if (!observations.length) return row[9];
  // A few legacy fixture FENs are unparseable; the product keeps the
  // evaluation-only verdict there too, so leave those rows unadjusted.
  if (materialBalanceCp(record.prevFen) === null || materialBalanceCp(record.fen) === null) return row[9];
  const adjusted = observations.map((observation) => {
    const lostMaterial = Number(observation[5]) >= CLASSIFICATION_THRESHOLDS.blunderMaterialLossCp;
    if (row[9] === 'blunder' && !lostMaterial) return 'mistake';
    if (row[9] === 'miss' && lostMaterial) return 'blunder';
    return row[9];
  });
  return majorityType(adjusted);
}

// One stored label was a three-way tie (inaccuracy / mistake / blunder). The
// non-material 426cp observation is no longer a Blunder, so Mistake becomes the
// majority for this row.
const MATERIAL_RULE_RECLASSIFIED = new Map([['g090|89', 'mistake']]);

function checkDefaultSet(name, expectedCount) {
  const games = gamesOf(load(name + '-games'));
  const rows = load(name + '-groups');
  let checked = 0;
  const mismatches = [];
  for (const row of rows) {
    const sans = games.get(row[0]);
    assert.ok(sans, 'missing game for ' + row[0]);
    const { index, record, records } = reconstruct(sans, row);
    const types = row[8].map((o) => classifyMove(record, index, records, beforeOf(o), afterOf(o)).type);
    const type = majorityType(types);
    const expected = row[9] === 'brilliant'
      ? (BRILLIANT_RECLASSIFIED.get(row[0] + '|' + row[1]) || 'brilliant')
      : MATERIAL_RULE_RECLASSIFIED.get(row[0] + '|' + row[1]) || materialAdjustedExpectation(row, record);
    if (type !== expected) mismatches.push({ key: row[0], ply: row[1], expected, got: type });
    checked += 1;
  }
  return { checked, mismatches, expectedCount };
}

test('default classifyMove reproduces the 24-game compatibility set under the material Blunder rule (780 groups)', () => {
  const { checked, mismatches } = checkDefaultSet('compat', 780);
  assert.equal(checked, 780);
  assert.deepEqual(mismatches, []);
});

test('default classifyMove reproduces 5,000 stored Chessigma groups under the material Blunder rule', () => {
  const { checked, mismatches } = checkDefaultSet('groups5000', 5000);
  assert.equal(checked, 5000);
  assert.deepEqual(mismatches, []);
});

// Profile rows are compact: [playerColor, side, index, beforeCp, afterCp, top].
// No after best reply is supplied, so the Brilliant override cannot fire; the
// error ladder and book gate are what these rate checks exercise.
function profileRow(record) {
  return {
    color: record[0] === 'player' ? record[0] : record[0],
    side: record[1],
    index: record[2],
    beforeCp: record[3],
    afterCp: record[4],
    top: record[5]
  };
}

// Corpus fixture rows store the mover colour directly ('w'/'b'); the player
// colour is kept alongside so per-side counts can be checked.
const isPlayerRow = (row) => row.side === (row.playerColor === 'white' ? 'w' : 'b');

function labelProfileRow(row, profile) {
  const color = row.side;
  const record = { color, uci: row.top ? 'best' : 'played', san: 'x', prevFen: '', fen: '' };
  return classifyMoveWithProfile(record, row.index, [record], { rawCp: row.beforeCp, bestMoveUci: 'best' }, { rawCp: row.afterCp }, profile);
}

test('chesscom reproduces the calibrated held-out error rate (12.74 overall) and Chess.com Excellent/Good split', () => {
  const rows = load('corpus-heldout').map(([playerColor, side, index, beforeCp, afterCp, top]) => ({ playerColor, side, index, beforeCp, afterCp, top }));
  let errors = 0;
  let playerErrors = 0;
  let playerPlies = 0;
  let good = 0;
  let excellent = 0;
  let playerExcellent = 0;
  let playerGood = 0;
  for (const row of rows) {
    const result = labelProfileRow(row, 'chesscom');
    const isError = ['inaccuracy', 'mistake', 'miss', 'blunder'].includes(result.type);
    if (isError) errors += 1;
    if (result.type === 'good') good += 1;
    if (result.type === 'excellent') excellent += 1;
    if (isPlayerRow(row)) {
      playerPlies += 1;
      if (isError) playerErrors += 1;
      if (result.type === 'excellent') playerExcellent += 1;
      if (result.type === 'good') playerGood += 1;
    }
  }
  assert.equal(rows.length, 581);
  assert.equal(errors, 74);
  assert.equal(playerErrors, 32);
  assert.equal(playerPlies, 292);
  assert.equal(Number(((errors / rows.length) * 100).toFixed(2)), 12.74);
  assert.equal(Number(((playerErrors / playerPlies) * 100).toFixed(2)), 10.96);
  // With the calibrated 5.9 inaccuracy edge & 0.028 EP threshold, player Excellent (~33.90%)
  // and Good (~8.22%) align closely with Chess.com Game Review while trimming false inaccuracies.
  assert.ok(excellent > 150 && good > 45, `expected balanced excellent (${excellent}) and good (${good}) split`);
  const playerExcRate = (playerExcellent / playerPlies) * 100;
  const playerGoodRate = (playerGood / playerPlies) * 100;
  assert.ok(playerExcRate >= 28 && playerExcRate <= 36, `expected player Excellent near 31-35%, got ${playerExcRate.toFixed(2)}%`);
  assert.ok(playerGoodRate >= 6.5 && playerGoodRate <= 12, `expected player Good near 7-10%, got ${playerGoodRate.toFixed(2)}%`);
});

test('explicit 0.045 excellent opt-in reproduces the calibrated held-out Excellent/Good split', () => {
  const rows = load('corpus-heldout').map(([playerColor, side, index, beforeCp, afterCp, top]) => ({ playerColor, side, index, beforeCp, afterCp, top }));
  const counts = { player: { excellent: 0, good: 0 }, opponent: { excellent: 0, good: 0 } };
  const plies = { player: 0, opponent: 0 };
  for (const row of rows) {
    const result = labelProfileRow(row, EXCELLENT_ON);
    const who = isPlayerRow(row) ? 'player' : 'opponent';
    plies[who] += 1;
    if (result.type === 'excellent' || result.type === 'good') counts[who][result.type] += 1;
  }
  assert.equal(plies.player, 292);
  assert.equal(plies.opponent, 289);
  assert.deepEqual(counts.player, { excellent: 111, good: 12 });
  assert.deepEqual(counts.opponent, { excellent: 124, good: 17 });
  assert.equal(Number(((counts.player.excellent / plies.player) * 100).toFixed(2)), 38.01);
  assert.equal(Number(((counts.player.good / plies.player) * 100).toFixed(2)), 4.11);
  assert.equal(Number(((counts.opponent.excellent / plies.opponent) * 100).toFixed(2)), 42.91);
  assert.equal(Number(((counts.opponent.good / plies.opponent) * 100).toFixed(2)), 5.88);
});

test('chessigma profile reproduces its held-out error rate (15.13 per 100)', () => {
  const rows = load('chessigma-heldout').map(([color, index, beforeCp, afterCp, top]) => ({ color, index, beforeCp, afterCp, top }));
  let errors = 0;
  for (const row of rows) {
    const record = { color: row.color, uci: row.top ? 'best' : 'played', san: 'x', prevFen: '', fen: '' };
    const result = classifyMoveWithProfile(record, row.index, [record], { rawCp: row.beforeCp, bestMoveUci: 'best' }, { rawCp: row.afterCp }, 'chessigma');
    if (['inaccuracy', 'mistake', 'blunder'].includes(result.type)) errors += 1;
  }
  assert.equal(rows.length, 20306);
  assert.equal(errors, 3072);
  assert.equal(Number(((errors / rows.length) * 100).toFixed(2)), 15.13);
});

test('profiles expose the opt-in flags and both are valid configs', () => {
  assert.deepEqual(CLASSIFICATION_PROFILES.chesscom.edges, { inaccuracy: 5.9, mistake: 12, blunder: 25 });
  assert.deepEqual(CLASSIFICATION_PROFILES.chessigma.edges, { inaccuracy: 7, mistake: 15, blunder: 31 });
  assert.equal(CLASSIFICATION_PROFILES.chesscom.book.maxPly, 10);
  assert.equal(CLASSIFICATION_PROFILES.chesscom.book.maxCentipawnLoss, 20);
  assert.equal(CLASSIFICATION_PROFILES.chesscom.book.theoryMaxPly, 16);
  assert.equal(CLASSIFICATION_PROFILES.chesscom.book.requireTheory, true);
  assert.equal(CLASSIFICATION_PROFILES.chesscom.book.useExtendedBook, true);
  assert.equal(CLASSIFICATION_PROFILES.chesscom.great.secondLineExpectedPointsLoss, 0.18);
  assert.equal(CLASSIFICATION_PROFILES.chesscom.great.onlyGoodWinGap, 18);
  assert.deepEqual({ ...CLASSIFICATION_PROFILES.chesscom.excellent }, { enabled: true, expectedPointsLoss: 0.028 });
  assert.ok(CLASSIFICATION_PROFILES.chesscom.miss);
  assert.ok(CLASSIFICATION_PROFILES.chesscom.brilliant);
  assert.ok(CLASSIFICATION_PROFILES.chesscom.errorGuards);
  assert.deepEqual({ ...CLASSIFICATION_PROFILES.chessigma.excellent }, { enabled: false, expectedPointsLoss: 0.045 });
  assert.equal(CLASSIFICATION_PROFILES.chessigma.great, undefined);
  assert.throws(() => classifyMoveWithProfile({}, 0, [], {}, {}, 'nope'), /Unknown classifier profile/);
  assert.throws(() => classifyMoveWithProfile({}, 0, [], {}, {}, { edges: { inaccuracy: 5, mistake: 4, blunder: 9 }, book: { maxPly: 10, maxCentipawnLoss: 20 } }), /inaccuracy < mistake < blunder/);
});

// Boundary rows are deliberately not asserted to a single label: within
// +/-0.5 pp of an edge the two adjacent labels are both defensible, and a
// stored corpus cannot resolve which side is right.
test('no single-ply label is asserted inside the uncertain boundary band', () => {
  const rows = load('corpus-heldout');
  const edges = CLASSIFICATION_PROFILES.chesscom.edges;
  const adjacent = {
    inaccuracy: new Set(['inaccuracy', 'good', 'excellent', 'best', 'brilliant']),
    mistake: new Set(['mistake', 'inaccuracy']),
    blunder: new Set(['blunder', 'mistake', 'miss'])
  };
  let near = 0;
  for (const [playerColor, side, index, beforeCp, afterCp, top] of rows) {
    const color = side;
    const winDrop = Math.max(0, expectedScore(beforeCp, color) - expectedScore(afterCp, color)) * 100;
    const record = { color, uci: top ? 'best' : 'played', san: 'x', prevFen: '', fen: '' };
    const result = classifyMoveWithProfile(record, index, [record], { rawCp: beforeCp, bestMoveUci: 'best' }, { rawCp: afterCp }, 'chesscom');
    if (result.type === 'book' || Math.abs(beforeCp) >= 9000 || Math.abs(afterCp) >= 9000) continue;
    for (const edge of ['inaccuracy', 'mistake', 'blunder']) {
      if (Math.abs(winDrop - edges[edge]) <= 0.5) {
        near += 1;
        assert.ok(adjacent[edge].has(result.type), 'near ' + edge + ': unexpected ' + result.type);
      }
    }
  }
  assert.ok(near > 0, 'expected at least one boundary-band row');
});

// Shared sacrifice fixture: White Ka1 Nd4 vs Black Kh8 with pawns g6+h7.
// Nxg6 captures the g6 pawn; hxg6 recaptures, net -200 for White, while the
// engine still says White is winning -> Brilliant under the existing rule.
const SAC_FEN = '7k/7p/6p1/8/3N4/8/8/K7 w - - 0 1';
const SAC_AFTER_FEN = '7k/7p/6N1/8/8/8/8/K7 b - - 0 1';
const SAC_ALTERNATIVES = [
  { bestMoveUci: 'd4g6', rawCp: 400 },
  { bestMoveUci: 'a1a2', rawCp: 380 },
  { bestMoveUci: 'a1b1', rawCp: 360 }
];

test('profile path repairs a stored rawCp 0 delivered mate; default path stays frozen', () => {
  // Fool's mate final position: Black has just delivered Qh4#. A stored eval
  // (and the round-6 corpus cache) reports this terminal position as rawCp 0.
  const MATE_FEN = 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3';
  const MATE_BEFORE_FEN = 'rnb1kbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2';
  const record = { color: 'b', uci: 'd8h4', san: 'Qh4#', prevFen: MATE_BEFORE_FEN, fen: MATE_FEN, captured: false };
  const before = { rawCp: 0, bestMoveUci: 'd8h4', alternatives: [] };
  const after = { rawCp: 0, bestMoveUci: '(none)' };

  // Default is deliberately unchanged: its top-move branch already returns best.
  // The profile ladder checks errors before top, so without the mate guard this
  // same record becomes a blunder from the zero after-score.
  assert.equal(classifyMove(record, 20, [record], before, after).type, 'best');
  for (const profile of ['chesscom', 'chessigma']) {
    assert.equal(classifyMoveWithProfile(record, 20, [record], before, after, profile).type, 'best', profile);
  }
});

test('chesscom Great requires a top move with a decisive second line', () => {
  const record = { color: 'w', uci: 'e2e4', san: 'e4', prevFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', captured: false };
  const before = { rawCp: 0, bestMoveUci: 'e2e4', alternatives: [{ rawCp: -300, bestMoveUci: 'd2d4' }] };
  const after = { rawCp: 0, bestMoveUci: 'e7e5' };
  const great = classifyMoveWithProfile(record, 11, [record], before, after, 'chesscom');
  assert.equal(great.type, 'great');
  assert.equal(classifyMoveWithProfile(record, 11, [record], before, after, 'chessigma').type, 'best');

  // A sacrificial top move that is also Great is still Brilliant.
  const sacrifice = { color: 'w', uci: 'd4g6', san: 'Nxg6', prevFen: SAC_FEN, fen: SAC_AFTER_FEN, captured: true };
  const sacrificeBefore = { rawCp: 400, bestMoveUci: 'd4g6', alternatives: SAC_ALTERNATIVES };
  const sacrificeAfter = { rawCp: 400, bestMoveUci: 'h7g6' };
  assert.equal(classifyMoveWithProfile(sacrifice, 12, [sacrifice], sacrificeBefore, sacrificeAfter, 'chesscom').type, 'brilliant');
});

test('chesscom splits Excellent (< 0.028 EP) from Good (>= 0.028 EP) below the inaccuracy edge', () => {
  const record = { color: 'w', uci: 'd2d4', san: 'd4', prevFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', fen: 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1', captured: false };
  const before = { rawCp: 0, bestMoveUci: 'e2e4', alternatives: [] };
  const smallLossAfter = { rawCp: -20, bestMoveUci: 'd7d5' };
  const mediumLossAfter = { rawCp: -42, bestMoveUci: 'd7d5' };
  // ~0.017 EP loss -> Excellent on chesscom; chessigma keeps excellent disabled -> Good.
  assert.equal(classifyMoveWithProfile(record, 11, [record], before, smallLossAfter, 'chesscom').type, 'excellent');
  assert.equal(classifyMoveWithProfile(record, 11, [record], before, smallLossAfter, 'chessigma').type, 'good');
  // ~0.037 EP loss (winDrop ~3.85 pp < 5.9 pp inaccuracy edge) -> Good on chesscom, Excellent under wider 0.045 opt-in.
  assert.equal(classifyMoveWithProfile(record, 11, [record], before, mediumLossAfter, 'chesscom').type, 'good');
  assert.equal(classifyMoveWithProfile(record, 11, [record], before, mediumLossAfter, EXCELLENT_ON).type, 'excellent');
});

test('the existing Brilliant rule is unchanged under every profile', () => {
  const record = { color: 'w', uci: 'd4g6', san: 'Nxg6', prevFen: SAC_FEN, fen: SAC_AFTER_FEN, captured: true };
  const before = { rawCp: 400, bestMoveUci: 'd4g6', alternatives: SAC_ALTERNATIVES };
  const after = { rawCp: 400, bestMoveUci: 'h7g6' };
  assert.equal(classifyMove(record, 12, [record], before, after).type, 'brilliant');
  for (const profile of ['chesscom', 'chessigma']) {
    const result = classifyMoveWithProfile(record, 12, [record], before, after, profile);
    assert.equal(result.type, 'brilliant', profile);
    assert.equal(result.profile, profile);
  }
});
