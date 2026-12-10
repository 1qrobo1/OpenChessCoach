const test = require('node:test');
const assert = require('node:assert/strict');
const { reviewGame } = require('../src/review');

// Cache-key verification: every memoized evaluation must correspond to the
// right position AND the right search settings (depth, MultiPV). All tests
// use deterministic mocked engines that log every (fen, depth, multiPv) call.

test('the memoization model holds: warm MultiPV-3 befores, one final single-PV, everything else hits the cache', async () => {
  const pgn = '[Event "Test"]\n\n1. e4 e5 2. Nf3 Nc6 *';
  const calls = [];
  const analyze = async (fen, depth, onUpdate, signal, multiPv) => {
    calls.push({ fen, depth, multiPv });
    return { rawCp: 20, score: '+0.2', bestMoveUci: 'a2a3', bestMove: 'a3', alternatives: [], depth, engineName: 'MockFish' };
  };
  const review = await reviewGame(pgn, 14, analyze);
  const plies = review.records.length;
  assert.equal(plies, 4);

  const atDepth14 = calls.filter((call) => call.depth === 14);
  const multiPv3 = atDepth14.filter((call) => call.multiPv === 3);
  const multiPv1 = atDepth14.filter((call) => call.multiPv === 1);

  // Each interior position is searched exactly once at (14, MultiPV 3).
  assert.equal(multiPv3.length, plies, 'one warm MultiPV-3 search per record prevFen');
  const prevFens = new Set(review.records.map((record) => record.prevFen));
  assert.equal(new Set(multiPv3.map((call) => call.fen)).size, plies);
  for (const call of multiPv3) assert.ok(prevFens.has(call.fen));

  // The final position is searched exactly once at (14, single PV) and nothing
  // else is ever requested at single PV: every classification after-lookup hit
  // the cache via the MultiPV-3 projection.
  const finalFen = review.records[plies - 1].fen;
  assert.equal(multiPv1.length, 1);
  assert.equal(multiPv1[0].fen, finalFen);

  // No verification-depth searches: mild evals produce no rechecks.
  assert.equal(calls.filter((call) => call.depth === 18).length, 0);
  assert.equal(review.analysisSettings.recheckedMoves, 0);

  // Derived cache hits: 3N + 1 expected lookups, N + 1 actual searches.
  const expectedLookups = 3 * plies + 1;
  const cacheHits = expectedLookups - calls.length;
  assert.equal(calls.length, plies + 1);
  assert.equal(cacheHits, 2 * plies);
});

test('cached evaluations carry the right score: projected single-PV results equal the MultiPV-3 top line', async () => {
  const pgn = '[Event "Test"]\n\n1. e4 e5 2. Nf3 Nc6 *';
  const analyze = async (fen, depth) => ({
    rawCp: 20, score: '+0.2', bestMoveUci: 'a2a3', bestMove: 'a3', alternatives: [], depth, engineName: 'MockFish'
  });
  const review = await reviewGame(pgn, 14, analyze);
  for (const record of review.records) {
    assert.equal(record.engineBefore.rawCp, 20, `${record.san} before evaluation is the cached position score`);
    assert.equal(record.engineAfter.rawCp, 20, `${record.san} after evaluation is the cached position score`);
    assert.equal(record.classification.beforeCp, 20);
    assert.equal(record.classification.afterCp, 20);
  }
});

test('cache keys include depth: a rechecked position is searched again at the verification depth', async () => {
  // 1...e5?? is a mistake by construction: after 1.e4 the eval is +20 for
  // White, after 1...e5 it jumps to +500 (Black mover-perspective cpl 480).
  // Nothing is captured or hung, so the material rule keeps it out of the
  // Blunder rung while the 480cp drop still selects it for a depth recheck.
  const pgn = '[Event "Test"]\n\n1. e4 e5 *';
  const values = new Map();
  const calls = [];
  const analyze = async (fen, depth, onUpdate, signal, multiPv) => {
    calls.push({ fen, depth, multiPv });
    if (!values.has(fen)) values.set(fen, values.size === 0 ? 0 : values.size === 1 ? 20 : 500);
    return { rawCp: values.get(fen), bestMoveUci: 'a2a3', bestMove: 'a3', alternatives: [], depth, engineName: 'MockFish' };
  };
  const review = await reviewGame(pgn, 14, analyze);
  assert.equal(review.records.length, 2);

  const mistake = review.records[1];
  assert.equal(mistake.san, 'e5');
  assert.equal(mistake.classification.type, 'mistake');
  assert.equal(review.analysisSettings.recheckedMoves, 1);

  // Direct observation from the engine-call log: the blunder positions were
  // searched at both depth 14 and depth 18. A depth-14 cache hit never served
  // the verification pass, because depth is part of the cache key.
  const beforeFen = mistake.prevFen;
  assert.ok(calls.some((call) => call.fen === beforeFen && call.depth === 14), 'the before-position was searched at depth 14');
  assert.ok(calls.some((call) => call.fen === beforeFen && call.depth === 18), 'the verification pass re-searched it at depth 18');
  assert.ok(calls.filter((call) => call.depth === 18).length >= 2, 'the recheck issued before and after searches at depth 18');

  // The rechecked record's final classification used the depth-18 results and
  // confirmed the initial category (the mock returns identical values per fen).
  assert.equal(mistake.verification.status, 'confirmed');
  assert.equal(mistake.verification.depth, 18);
  assert.equal(mistake.verification.confirmedType, 'mistake');
  assert.equal(mistake.classification.beforeCp, 20);
  assert.equal(mistake.classification.afterCp, 500);
});

test('per-position, per-depth values prove no stale scores are reused across settings', async () => {
  // Value per (fen, depth): base 0/20/500 per position in first-search order,
  // plus the depth. 1...e5?? is a mistake by construction (Black's cpl 480),
  // so the recheck searches the same positions at depth 18 with different
  // values — proving depth is part of the cache key.
  const pgn = '[Event "Test"]\n\n1. e4 e5 *';
  const baseByFen = new Map();
  const seen = new Map();
  const rawCpFor = (fen, depth) => {
    if (!baseByFen.has(fen)) baseByFen.set(fen, [0, 20, 500][baseByFen.size]);
    return baseByFen.get(fen) + depth;
  };
  const analyze = async (fen, depth) => {
    const rawCp = rawCpFor(fen, depth);
    seen.set(fen + '|' + depth, rawCp);
    return { rawCp, bestMoveUci: 'a2a3', bestMove: 'a3', alternatives: [], depth, engineName: 'MockFish' };
  };
  const review = await reviewGame(pgn, 14, analyze);
  assert.equal(review.records[1].classification.type, 'mistake');
  assert.equal(review.analysisSettings.recheckedMoves, 1);
  for (const record of review.records) {
    const verificationDepth = record.verification?.depth || 14;
    const expectedBefore = seen.get(record.prevFen + '|' + verificationDepth);
    const expectedAfter = seen.get(record.fen + '|' + verificationDepth);
    assert.equal(record.classification.beforeCp, expectedBefore, record.san + ' beforeCp matches its own (position, depth) search');
    assert.equal(record.classification.afterCp, expectedAfter, record.san + ' afterCp matches its own (position, depth) search');
  }
  const beforeFen = review.records[1].prevFen;
  assert.ok(seen.has(beforeFen + '|18'), 'the rechecked before-position has a depth-18 entry');
  assert.notEqual(seen.get(beforeFen + '|14'), seen.get(beforeFen + '|18'),
    'depth is part of the cache key: the two searches recorded distinct values');
});
