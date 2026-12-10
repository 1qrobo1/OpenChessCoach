// Documented win-percent / move-accuracy / game-accuracy model.
//
// The formulas in this file follow Lichess's public accuracy documentation
// (https://lichess.org/page/accuracy) and were reimplemented independently
// from the written description; no Lichess source code was used or copied.
//
// Chess.com's accuracy formula is proprietary and unpublished. Any numerical
// agreement between this module and chess.com's reported accuracy is
// empirical coincidence, not evidence of equivalence.
//
// The module is deliberately pure and self-contained: it knows nothing about
// PGNs, review records, or move classifications. All centipawn inputs are read
// from the same perspective the output is wanted in — for a Black mover,
// flip the sign of the White-oriented centipawn score before converting
// (the caller owns that flip, per the documented "mover's perspective" rule).

const WIN_PERCENT_COEFFICIENT = 0.00368208;
const MOVE_ACCURACY_INTERCEPT = 103.1668;
const MOVE_ACCURACY_DECAY = 0.04354;
const MOVE_ACCURACY_BASELINE = 3.1669;
// Mate evaluations collapse to a flat +/-10000 cp instead of scaling with the
// remaining distance; a "mate 0" (side to move is already checkmated) is a loss.
const MATE_CENTIPAWNS = 10000;
// Volatility windows: clamp(floor(moves / 10)) into [2, 8] — small windows for
// short games, larger for long ones, as described in the documentation.
const ACCURACY_WINDOW_MIN = 2;
const ACCURACY_WINDOW_MAX = 8;
const MIN_VOLATILITY_WEIGHT = 0.5;

function mateCentipawns(mateDistance) {
  const distance = Number(mateDistance);
  if (!Number.isFinite(distance)) return Number.NaN;
  return distance > 0 ? MATE_CENTIPAWNS : -MATE_CENTIPAWNS;
}

// Win% for a centipawn score, in the same perspective the score was given in
// (0 = dead equal, 100 = completely winning). `score` is either a finite
// centipawn number or `{ mate: <signed distance> }`, which is treated as
// +/-MATE_CENTIPAWNS.
function winPercent(score) {
  if (score === null || score === undefined) return Number.NaN;
  const centipawns = typeof score === 'object' ? mateCentipawns(score.mate) : Number(score);
  if (!Number.isFinite(centipawns)) return Number.NaN;
  return 50 + 50 * (2 / (1 + Math.exp(-WIN_PERCENT_COEFFICIENT * centipawns)) - 1);
}

// Accuracy of a single move from its Win% immediately before and after the
// move, both from the mover's perspective. The published curve is stated for
// a Win% drop; an improvement makes the exponent positive and pushes the raw
// value past 100, and the clamp treats that exactly like any other result,
// so gains are handled consistently rather than special-cased.
// Non-finite inputs yield NaN.
function moveAccuracy(winBefore, winAfter) {
  const before = Number(winBefore);
  const after = Number(winAfter);
  if (!Number.isFinite(before) || !Number.isFinite(after)) return Number.NaN;
  const accuracy = MOVE_ACCURACY_INTERCEPT * Math.exp(-MOVE_ACCURACY_DECAY * (before - after)) - MOVE_ACCURACY_BASELINE;
  return Math.max(0, Math.min(100, accuracy));
}

// Window size for the volatility estimate: clamp(floor(moveCount / 10)) into
// [ACCURACY_WINDOW_MIN, ACCURACY_WINDOW_MAX].
function accuracyWindowSize(moveCount) {
  const moves = Number(moveCount);
  if (!Number.isFinite(moves) || moves < 1) return ACCURACY_WINDOW_MIN;
  return Math.max(ACCURACY_WINDOW_MIN, Math.min(ACCURACY_WINDOW_MAX, Math.floor(moves / 10)));
}

// Game accuracy for ONE side. `moves` is an array of `{ winBefore, winAfter }`
// Win% pairs (mover's perspective), one entry per move that side played.
// A side with no analyzed moves returns 100 (nothing to penalize).
//
// Interpretation of the documented description, made explicit:
//  - That side's Win% sequence is its own trajectory — the Win% before and
//    after each of its moves, interleaved: [b0, a0, b1, a1, ...].
//  - Sliding windows of `accuracyWindowSize(moves)` run over that sequence
//    (the sequence is always at least as long as the minimum window).
//  - Each window's volatility is the population standard deviation of the
//    Win% values inside it, with a floor of MIN_VOLATILITY_WEIGHT.
//  - Each move is weighted by the volatility of the window that ends at that
//    move's resulting position; the earliest moves reuse the first window.
//  - The result is the average of the volatility-weighted mean and the
//    harmonic mean of the move accuracies, clamped to 0..100.
function gameAccuracy(moves) {
  const list = (Array.isArray(moves) ? moves : []).filter((move) =>
    Number.isFinite(Number(move?.winBefore)) && Number.isFinite(Number(move?.winAfter)));
  if (!list.length) return 100;

  const windowSize = accuracyWindowSize(list.length);
  const winPercents = list.flatMap((move) => [Number(move.winBefore), Number(move.winAfter)]);
  const volatilities = [];
  for (let start = 0; start + windowSize <= winPercents.length; start += 1) {
    const window = winPercents.slice(start, start + windowSize);
    const mean = window.reduce((sum, value) => sum + value, 0) / window.length;
    const variance = window.reduce((sum, value) => sum + (value - mean) ** 2, 0) / window.length;
    volatilities.push(Math.max(MIN_VOLATILITY_WEIGHT, Math.sqrt(variance)));
  }

  const qualities = list.map((move, index) => ({
    score: moveAccuracy(move.winBefore, move.winAfter),
    weight: volatilities[Math.max(0, 2 * index + 2 - windowSize)]
  }));
  const weightTotal = qualities.reduce((sum, item) => sum + item.weight, 0);
  const weightedMean = qualities.reduce((sum, item) => sum + item.score * item.weight, 0) / weightTotal;
  const harmonicMean = qualities.some((item) => item.score === 0)
    ? 0
    : list.length / qualities.reduce((sum, item) => sum + 1 / item.score, 0);
  return Math.max(0, Math.min(100, (weightedMean + harmonicMean) / 2));
}

module.exports = {
  ACCURACY_WINDOW_MAX,
  ACCURACY_WINDOW_MIN,
  MATE_CENTIPAWNS,
  MIN_VOLATILITY_WEIGHT,
  MOVE_ACCURACY_BASELINE,
  MOVE_ACCURACY_DECAY,
  MOVE_ACCURACY_INTERCEPT,
  WIN_PERCENT_COEFFICIENT,
  accuracyWindowSize,
  gameAccuracy,
  mateCentipawns,
  moveAccuracy,
  winPercent
};
