const test = require('node:test');
const assert = require('node:assert/strict');

const {
  ACCURACY_MODEL,
  MATE_CENTIPAWNS,
  ROUND_WIN_LOSS_THRESHOLDS,
  WIN_LOSS_THRESHOLDS,
  accuracyFromMeanWinLoss,
  gradeFromWinLoss,
  summarizeSide,
  winPercent,
  winPercentLoss
} = require('../src/winloss');

test('winPercent is 50 at equality and monotonic in centipawns', () => {
  assert.equal(winPercent(0), 50);
  let previous = -Infinity;
  for (const cp of [-2000, -800, -300, -50, 0, 50, 300, 800, 2000]) {
    const value = winPercent(cp);
    assert.ok(Number.isFinite(value));
    assert.ok(value > 0 && value < 100);
    assert.ok(value > previous, `winPercent must increase at ${cp}`);
    previous = value;
  }
  assert.ok(winPercent(2000) > 90);
  assert.ok(winPercent(-2000) < 10);
});

test('winPercent handles mate scores and rejects unusable input', () => {
  assert.ok(winPercent({ mate: 3 }) > 99);
  assert.ok(winPercent({ mate: -3 }) < 1);
  assert.equal(winPercent({ mate: 3 }), winPercent(MATE_CENTIPAWNS));
  assert.ok(Number.isNaN(winPercent(null)));
  assert.ok(Number.isNaN(winPercent(undefined)));
  assert.ok(Number.isNaN(winPercent({ mate: 'x' })));
});

test('winPercentLoss is zero or positive and reads from the mover perspective', () => {
  const whiteLoss = winPercentLoss(100, -100, 'w');
  assert.ok(whiteLoss > 0);
  // The same eval swing is a gain for Black, so no loss is recorded.
  assert.equal(winPercentLoss(100, -100, 'b'), 0);
  const blackDrop = winPercentLoss(-100, 100, 'b');
  assert.ok(Math.abs(blackDrop - whiteLoss) < 1e-9);
});

test('winPercentLoss ignores improvements and clamps at zero', () => {
  assert.equal(winPercentLoss(0, 300, 'w'), 0);
  assert.equal(winPercentLoss(-500, 0, 'w'), 0);
  assert.ok(Number.isNaN(winPercentLoss(Number.NaN, 0, 'w')));
  assert.ok(Number.isNaN(winPercentLoss(0, 0, 'x')));
});

test('grade ladder uses the out-of-sample validated boundaries', () => {
  assert.deepEqual(WIN_LOSS_THRESHOLDS, { excellent: 2.25, good: 5.75, inaccuracy: 11.75, mistake: 23 });
  assert.equal(gradeFromWinLoss(0), 'excellent');
  assert.equal(gradeFromWinLoss(2.249), 'excellent');
  assert.equal(gradeFromWinLoss(2.25), 'good');
  assert.equal(gradeFromWinLoss(5.749), 'good');
  assert.equal(gradeFromWinLoss(5.75), 'inaccuracy');
  assert.equal(gradeFromWinLoss(11.749), 'inaccuracy');
  assert.equal(gradeFromWinLoss(11.75), 'mistake');
  assert.equal(gradeFromWinLoss(22.999), 'mistake');
  assert.equal(gradeFromWinLoss(23), 'blunder');
  assert.equal(gradeFromWinLoss(100), 'blunder');
  assert.equal(gradeFromWinLoss(Number.NaN), null);
});

test('the round 2/5/10/20 ladder stays available as an explicit alternative', () => {
  assert.deepEqual(ROUND_WIN_LOSS_THRESHOLDS, { excellent: 2, good: 5, inaccuracy: 10, mistake: 20 });
  // A loss in the gap between the two ladders is graded differently by each, which is the
  // whole point of keeping both: the fitted ladder matched 94.9% of held-out labels, the
  // round one 86.0%.
  const inGap = 10.5;
  assert.equal(gradeFromWinLoss(inGap), 'inaccuracy');
  assert.equal(gradeFromWinLoss(inGap, ROUND_WIN_LOSS_THRESHOLDS), 'mistake');
});

test('observed corpus grades are reproduced by the ladder', () => {
  // Real rows sampled from chessigma-analysis/EXPERIMENT-DATA.jsonl, converted to
  // White-POV centipawns (the file stores mover-perspective values), with the observed
  // win%-loss and the grade Chessigma stored for each row.
  const fixtures = [
    { before: -438, after: -452, color: 'w', loss: 0.702, expected: 'excellent' },
    { before: 512, after: 547, color: 'b', loss: 1.406, expected: 'excellent' },
    { before: 75, after: 108, color: 'b', loss: 2.952, expected: 'good' },
    { before: 483, after: 586, color: 'b', loss: 4.088, expected: 'good' },
    { before: 445, after: 331, color: 'w', loss: 6.549, expected: 'inaccuracy' },
    { before: -187, after: -293, color: 'w', loss: 8.063, expected: 'inaccuracy' },
    { before: 371, after: 680, color: 'b', loss: 12.767, expected: 'mistake' },
    { before: 215, after: 466, color: 'b', loss: 15.941, expected: 'mistake' },
    { before: 64, after: -246, color: 'w', loss: 27.078, expected: 'blunder' },
    { before: -24, after: -569, color: 'w', loss: 36.835, expected: 'blunder' }
  ];
  for (const fixture of fixtures) {
    const loss = winPercentLoss(fixture.before, fixture.after, fixture.color);
    const label = `before=${fixture.before} after=${fixture.after}`;
    assert.ok(Math.abs(loss - fixture.loss) < 0.01, `${label}: got ${loss}, expected ~${fixture.loss}`);
    assert.equal(gradeFromWinLoss(loss), fixture.expected, label);
  }
});

test('accuracy model matches the validated linear fit and clamps to 0..100', () => {
  assert.deepEqual(ACCURACY_MODEL, { intercept: 90.9177, slope: -4.9588 });
  assert.ok(Math.abs(accuracyFromMeanWinLoss(0) - 90.9177) < 1e-3);
  assert.ok(Math.abs(accuracyFromMeanWinLoss(5) - (90.9177 - 24.794)) < 1e-3);
  assert.equal(accuracyFromMeanWinLoss(1000), 0);
  assert.equal(accuracyFromMeanWinLoss(-1000), 100);
  assert.equal(accuracyFromMeanWinLoss(Number.NaN), null);
  assert.equal(accuracyFromMeanWinLoss(null), null);
});

test('summarizeSide aggregates losses, grades and accuracy for one player', () => {
  const moves = [
    { beforeWhite: 0, afterWhite: 0, color: 'w' },
    { beforeWhite: 0, afterWhite: -300, color: 'w' },
    { beforeWhite: -300, afterWhite: -300, color: 'w' }
  ];
  const summary = summarizeSide(moves);
  assert.equal(summary.moves, 3);
  assert.equal(summary.skipped, 0);
  assert.equal(summary.counts.excellent, 2);
  assert.equal(summary.counts.blunder, 1);
  const expectedMean = winPercentLoss(0, -300, 'w') / 3;
  assert.ok(Math.abs(summary.meanWinLoss - expectedMean) < 1e-9);
  assert.ok(Math.abs(summary.accuracy - accuracyFromMeanWinLoss(expectedMean)) < 1e-9);
  assert.ok(summary.accuracy < 91);
});

test('summarizeSide skips moves with missing or invalid evaluations', () => {
  const moves = [
    { beforeWhite: 0, afterWhite: -100, color: 'w' },
    { beforeWhite: null, afterWhite: -100, color: 'w' },
    { beforeWhite: 0, color: 'w' },
    { beforeWhite: 0, afterWhite: -100, color: 'x' },
    { beforeWhite: Number.NaN, afterWhite: Number.NaN, color: 'b' }
  ];
  const summary = summarizeSide(moves);
  assert.equal(summary.moves, 1);
  assert.equal(summary.skipped, 4);
  assert.ok(Number.isFinite(summary.meanWinLoss));
});

test('summarizeSide is safe on empty or non-array input', () => {
  const empty = summarizeSide([]);
  assert.deepEqual(empty, { moves: 0, skipped: 0, meanWinLoss: null, accuracy: null, counts: { excellent: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 } });
  assert.equal(summarizeSide(null).accuracy, null);
  assert.equal(summarizeSide(undefined).moves, 0);
  assert.equal(summarizeSide('nope').moves, 0);
});

test('mate-transition plies are gradable but flagged by magnitude, not silently dropped', () => {
  // A move that walks into a forced mate has a huge win%-loss; the ladder must still
  // return a grade rather than throwing or returning "excellent".
  const loss = winPercentLoss(0, -MATE_CENTIPAWNS, 'w');
  assert.ok(loss > 45);
  assert.equal(gradeFromWinLoss(loss), 'blunder');
  // Mate scores are persisted as +-10000cp; the sign convention must not invert the grade.
  assert.equal(gradeFromWinLoss(winPercentLoss(0, MATE_CENTIPAWNS, 'w')), 'excellent');
});
