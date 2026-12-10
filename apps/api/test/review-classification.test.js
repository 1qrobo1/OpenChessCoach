const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Chess } = require('chess.js');
const { reviewGame } = require('../src/review');

// Review-level regression tests: the mocked analyze() returns exactly what the
// fixed engine contract produces (terminal positions carry a real score,
// never a fabricated 0.00).

const reviewFixturePgn = fs.readFileSync(
  path.join(__dirname, '..', '..', 'web', 'fixtures', 'review-fixture.pgn'), 'utf8');

// Simulates the post-fix engine: checkmated positions report mate 0 (a loss
// for the side to move), and positions with a mating move report mate-in-1.
function mockAnalyzeMateAware(fen, depth) {
  const board = new Chess(fen);
  if (board.isCheckmate()) {
    // Mate 0: the side to move is checkmated; engine flips to White perspective.
    const rawCp = fen.includes(' b ') ? 10000 : -10000;
    return Promise.resolve({ rawCp, score: '#M0', bestMoveUci: '(none)', bestMove: '(none)', alternatives: [], depth, engineName: 'MockFish' });
  }
  const mating = board.moves({ verbose: true }).find((move) => {
    board.move(move);
    const mate = board.isCheckmate();
    board.undo();
    return mate;
  });
  if (mating) {
    const rawCp = fen.includes(' b ') ? -9900 : 9900; // mate-in-1, White-oriented
    return Promise.resolve({ rawCp, score: fen.includes(' b ') ? '#M-1' : '#M1', bestMoveUci: mating.lan, bestMove: mating.san, alternatives: [], depth, engineName: 'MockFish' });
  }
  return Promise.resolve({ rawCp: 20, score: '+0.2', bestMoveUci: 'a2a3', bestMove: 'a3', alternatives: [], depth, engineName: 'MockFish' });
}

test('a checkmating move is not punished by the terminal evaluation', async () => {
  // The fixture ends with 4. Qxf7# — a real checkmate on the board.
  const review = await reviewGame(reviewFixturePgn, 14, mockAnalyzeMateAware);
  const last = review.records[review.records.length - 1];
  assert.equal(last.san, 'Qxf7#');
  assert.equal(last.classification.type, 'best', 'the mating move is the engine top move with zero loss');
  assert.equal(last.classification.centipawnLoss, 0);
  assert.equal(last.classification.loss, 0);
  assert.equal(last.classification.afterCp, 10000, 'the mated position evaluates as +10000 for White');
  // 3...Nf6?? genuinely loses (it allows the mate), so it is a real error here —
  // but the mating move itself must never be one, and afterCp must be the mated
  // evaluation (+10000), not a fabricated 0.
  const lastClassification = last.classification;
  assert.notEqual(lastClassification.type, 'blunder');
  assert.equal(lastClassification.centipawnLoss, 0);
});

test('stalemating a won position is a miss; the stalemate itself evaluates as a draw', async () => {
  const stalematePgn = '[FEN "k7/8/1KQ5/8/8/8/8/8 w - - 0 1"]\n[White "W"]\n[Black "B"]\n[Result "1/2-1/2"]\n\n1. Qc7 1/2-1/2';
  const mock = async (fen, depth) => {
    const board = new Chess(fen);
    if (board.isStalemate()) return { rawCp: 0, score: '0.0', bestMoveUci: '(none)', bestMove: '(none)', alternatives: [], depth, engineName: 'MockFish' };
    return { rawCp: 900, score: '+9.0', bestMoveUci: 'a1a2', bestMove: 'Ka2', alternatives: [], depth, engineName: 'MockFish' };
  };
  const review = await reviewGame(stalematePgn, 14, mock);
  assert.equal(review.records.length, 1);
  const record = review.records[0];
  assert.equal(record.san, 'Qc7');
  // before 900 is win% 0.965 (>= 0.95) and after 0 is win% 0.5 (< 0.60) on a
  // non-top move: the new Miss class replaces the generic blunder label.
  assert.equal(record.classification.type, 'miss');
  assert.equal(record.classification.afterCp, 0, 'the stalemate position is a real draw');
  assert.ok(record.classification.loss > 0.3);
  // The recheck flow confirms the miss (deterministic mock: same result at depth+4).
  assert.equal(record.verification.status, 'confirmed');
});

test('per-position scores are never reused across positions', async () => {
  // A FEN-keyed mock with distinct values per position: any cross-position
  // reuse in the memoization cache would surface as a wrong beforeCp/afterCp.
  const scoresByFen = new Map();
  let sequence = 0;
  const mock = async (fen, depth) => {
    if (!scoresByFen.has(fen)) scoresByFen.set(fen, (sequence += 10));
    const rawCp = scoresByFen.get(fen);
    return { rawCp, score: `${rawCp / 100}`, bestMoveUci: 'a2a3', bestMove: 'a3', alternatives: [], depth, engineName: 'MockFish' };
  };
  const review = await reviewGame('[Event "Test"]\n\n1. e4 e5 2. Nf3 *', 14, mock);
  assert.ok(review.records.length >= 3);
  for (const record of review.records) {
    const expectedBefore = scoresByFen.get(record.prevFen);
    const expectedAfter = scoresByFen.get(record.fen);
    assert.ok(Number.isFinite(expectedBefore), `prevFen must have been searched: ${record.prevFen}`);
    assert.ok(Number.isFinite(expectedAfter), `fen must have been searched: ${record.fen}`);
    assert.equal(record.classification.beforeCp, expectedBefore, `${record.san} beforeCp matches its own position`);
    assert.equal(record.classification.afterCp, expectedAfter, `${record.san} afterCp matches its own position`);
  }
  // Same position reused across plies must keep one value (adjacent records share a position).
  assert.equal(review.records[0].fen, review.records[1].prevFen);
  assert.equal(review.records[0].classification.afterCp, review.records[1].classification.beforeCp);
});
