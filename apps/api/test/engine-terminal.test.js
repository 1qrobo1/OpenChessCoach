const test = require('node:test');
const assert = require('node:assert/strict');
const { UciWorker } = require('../src/engine');

// Regression tests for terminal positions and missing engine output.
// UciWorker.consume() is driven directly with realistic Stockfish output,
// mirroring the pattern in engine.test.js.

function makeActive(turn, extras = {}) {
  let resolve;
  let reject;
  const result = new Promise((res, rej) => { resolve = res; reject = rej; });
  const active = {
    id: 1,
    phase: 'searching',
    turn,
    sideCp: 0,
    reachedDepth: 0,
    depth: 14,
    linesByPv: new Map(),
    resolve,
    reject,
    timeout: setTimeout(() => {}, 10000),
    ...extras
  };
  const worker = new UciWorker('stockfish');
  worker.runNext = () => {};
  worker.active = active;
  return { worker, active, result };
}

test('a checkmated position evaluates as a loss for the side to move (mate 0)', async () => {
  // Stockfish on a checkmated position: "info depth 0 score mate 0" then "bestmove (none)".
  const { worker, result } = makeActive('b'); // Black to move, Black is checkmated
  worker.consume('info depth 0 score mate 0\nbestmove (none)\n');
  const analysis = await result;
  // mate 0 means the side to move (Black) is checkmated: sideCp -10000, flipped for White => +10000.
  assert.equal(analysis.rawCp, 10000);
  assert.equal(analysis.bestMoveUci, '(none)');
  assert.equal(analysis.score, '#M0');
  assert.deepEqual(analysis.alternatives.map(({ rank, rawCp }) => ({ rank, rawCp })), [{ rank: 1, rawCp: 10000 }]);
});

test('a checkmated White reports -10000 for White-to-move mate 0', async () => {
  const { worker, result } = makeActive('w'); // White to move, White is checkmated
  worker.consume('info depth 0 score mate 0\nbestmove (none)\n');
  const analysis = await result;
  assert.equal(analysis.rawCp, -10000);
  assert.equal(analysis.score, '#M0');
});

test('a stalemated position evaluates as a draw through a real cp 0 line, not a fabricated fallback', async () => {
  // Stockfish on a stalemate: "info depth 0 score cp 0" (no pv) then "bestmove (none)".
  const { worker, result } = makeActive('w');
  worker.consume('info depth 0 score cp 0\nbestmove (none)\n');
  const analysis = await result;
  assert.equal(analysis.rawCp, 0);
  assert.equal(analysis.bestMoveUci, '(none)');
});

test('missing engine output rejects instead of silently reporting 0.00', async () => {
  // No info line at all before bestmove: the engine produced no parsable evaluation.
  // Previously this resolved with rawCp 0 (the active.sideCp initialization value).
  const { worker, result } = makeActive('w');
  worker.consume('bestmove d7d5\n');
  await assert.rejects(result, /Engine returned no evaluation/);
});

test('normal searches still require pv and resolve as before', async () => {
  const { worker, result } = makeActive('b');
  worker.consume('info depth 14 score cp 43 pv e7e5\nbestmove e7e5\n');
  const analysis = await result;
  assert.equal(analysis.rawCp, -43); // Black to move, cp 43 for Black => -43 for White
  assert.equal(analysis.bestMoveUci, 'e7e5');
  assert.equal(analysis.score, '-0.4');
});

test('info lines without a score are still ignored', async () => {
  const { worker, active, result } = makeActive('w');
  worker.consume('info depth 14 nodes 1000 nps 50000\ninfo depth 14 score cp 25 pv e2e4\nbestmove e2e4\n');
  const analysis = await result;
  assert.equal(analysis.rawCp, 25);
  assert.equal(active.linesByPv.size, 1);
});

test('mate distances map monotonically for both signs', async () => {
  const cases = [
    ['info depth 14 score mate 3 pv e2e4\nbestmove e2e4\n', 'w', 9700],
    ['info depth 14 score mate 1 pv e2e4\nbestmove e2e4\n', 'w', 9900],
    ['info depth 14 score mate -3 pv e2e4\nbestmove e2e4\n', 'w', -9700],
    ['info depth 14 score mate -1 pv e2e4\nbestmove e2e4\n', 'w', -9900],
    ['info depth 14 score mate 2 pv e2e4\nbestmove e2e4\n', 'b', -9800]
  ];
  for (const [lines, turn, expectedRawCp] of cases) {
    const { worker, result } = makeActive(turn);
    worker.consume(lines);
    const analysis = await result;
    assert.equal(analysis.rawCp, expectedRawCp, `${lines.trim()} turn ${turn}`);
  }
});
