const test = require('node:test');
const assert = require('node:assert/strict');
const { detectLowTensionRanges, summarizePhaseCpl } = require('./rating-phase');

function sequence(start, end, whiteCpl = 8, blackCpl = 8) {
  return Array.from({ length: end - start + 1 }, (_, index) => {
    const moveNumber = start + index;
    return [
      { moveNumber, color: 'w', centipawnLoss: whiteCpl, isBook: false },
      { moveNumber, color: 'b', centipawnLoss: blackCpl, isBook: false }
    ];
  }).flat();
}

test('detects and merges overlapping low-tension windows beginning at move 20', () => {
  const moves = sequence(20, 28);
  const detected = detectLowTensionRanges(moves);
  assert.deepEqual(detected.ranges, [{ start: 20, end: 28, windows: 2 }]);
  assert.equal(detected.qualifyingWindowCount, 2);
});

test('does not flag quiet opening moves or windows where either side exceeds the CPL limit', () => {
  assert.deepEqual(detectLowTensionRanges(sequence(1, 19)).ranges, []);
  assert.deepEqual(detectLowTensionRanges(sequence(20, 27, 8, 15.1)).ranges, []);
});

test('requires at least six observations for both sides in each window', () => {
  const moves = sequence(20, 27);
  const filtered = moves.filter((move) => !(move.color === 'w' && move.moveNumber <= 22));
  assert.deepEqual(detectLowTensionRanges(filtered).ranges, []);
});

test('excludes merged quiet moves from phase-adjusted CPL while ignoring book moves', () => {
  const moves = [
    ...sequence(20, 27),
    ...sequence(28, 30, 200, 200),
    { moveNumber: 19, color: 'w', centipawnLoss: 900, isBook: true }
  ];
  const summary = summarizePhaseCpl(moves);
  assert.deepEqual(summary.ranges, [{ start: 20, end: 27, windows: 1 }]);
  assert.equal(summary.players.w.averageCpl, 200);
  assert.equal(summary.players.b.averageCpl, 200);
  assert.equal(summary.players.w.excludedMoves, 8);
  assert.equal(summary.players.w.totalMoves, 11);
});
