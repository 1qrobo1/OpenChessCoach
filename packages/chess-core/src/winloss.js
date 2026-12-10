// EXPERIMENTAL — win-percentage-loss grading, reconstructed from Chessigma's public
// review payloads and then validated out of sample. NOT wired into the production review
// pipeline: `classifyMove` in index.js still uses centipawn thresholds, and this module is
// opt-in only. See docs/chessigma-research.md for the findings and their provenance, and
// docs/known-limitations.md §6 for why no ladder is promoted.
//
// Provenance:
//   Fit on 52 public reviewed games (1,575 loss-bearing moves at depth 14).
//   Validated on 63 disjoint public games (same extraction, same engine settings).
//
//   Ladder agreement with the stored `quality` label:
//     round cuts 2/5/10/20 + Lichess coefficient .... 86.0% held-out
//     fitted cuts 2.25/5.75/11.75/23 ................. 94.9% held-out (and 94.7% in-sample)
//
// `best`, `very_good`, `brilliant` and `theoretical` are NOT decided here: all four are
// observed at zero loss and are separated by sacrifice/difficulty/book context instead.
//
// Confidence: the ladder is ESTIMATED, not recovered. Their exact win% curve differs
// slightly from the Lichess coefficient used here, so boundary moves can differ.

const WIN_PERCENT_COEFFICIENT = 0.00368208;
const MATE_CENTIPAWNS = 10000;

// Validated cut points between adjacent loss-bearing grades (win% points).
const WIN_LOSS_THRESHOLDS = Object.freeze({
  excellent: 2.25,
  good: 5.75,
  inaccuracy: 11.75,
  mistake: 23
});

// The round numbers the data sits on, kept for comparison and A/B testing.
const ROUND_WIN_LOSS_THRESHOLDS = Object.freeze({
  excellent: 2,
  good: 5,
  inaccuracy: 10,
  mistake: 20
});

// Accuracy model fitted on 52 games and confirmed on 63 held-out games:
//   precision ≈ 90.918 − 4.959 · meanWinPercentLoss      (RMSE 4.44 held-out, MAE 3.45)
const ACCURACY_MODEL = Object.freeze({
  intercept: 90.9177,
  slope: -4.9588
});

// Centipawn score -> win probability in percent, in the same perspective as the input.
// Accepts a number or { mate: <signed distance> }.
function winPercent(score) {
  if (score === null || score === undefined) return Number.NaN;
  const centipawns = typeof score === 'object'
    ? (Number.isFinite(Number(score.mate)) ? (Number(score.mate) > 0 ? MATE_CENTIPAWNS : -MATE_CENTIPAWNS) : Number.NaN)
    : Number(score);
  if (!Number.isFinite(centipawns)) return Number.NaN;
  return 50 + 50 * (2 / (1 + Math.exp(-WIN_PERCENT_COEFFICIENT * centipawns)) - 1);
}

// Win%-loss (percentage points, >= 0) for one move, from the mover's perspective.
// Inputs are White-POV centipawns before and after the move; `color` flips them.
function winPercentLoss(beforeCp, afterCp, color) {
  // `Number(null)` and `Number('')` are both 0, which would silently grade a missing
  // evaluation as a zero-loss move. Reject absent values before coercing.
  if (beforeCp === null || beforeCp === undefined || beforeCp === '' || afterCp === null || afterCp === undefined || afterCp === '') return Number.NaN;
  const before = Number(beforeCp);
  const after = Number(afterCp);
  if (!Number.isFinite(before) || !Number.isFinite(after)) return Number.NaN;
  if (color !== 'w' && color !== 'b') return Number.NaN;
  const sign = color === 'w' ? 1 : -1;
  return Math.max(0, winPercent(sign * before) - winPercent(sign * after));
}

// Grade a loss-bearing move. Returns null for a non-finite loss so callers can fall
// back to their own path instead of silently grading an unknown position.
function gradeFromWinLoss(winLoss, thresholds = WIN_LOSS_THRESHOLDS) {
  const loss = Number(winLoss);
  if (!Number.isFinite(loss)) return null;
  if (loss < thresholds.excellent) return 'excellent';
  if (loss < thresholds.good) return 'good';
  if (loss < thresholds.inaccuracy) return 'inaccuracy';
  if (loss < thresholds.mistake) return 'mistake';
  return 'blunder';
}

// Game-level accuracy from the player's mean win%-loss. Clamped to 0..100 because the
// linear form can predict outside the range for very high loss values.
function accuracyFromMeanWinLoss(meanWinLoss) {
  if (meanWinLoss === null || meanWinLoss === undefined || meanWinLoss === '') return null;
  const mean = Number(meanWinLoss);
  if (!Number.isFinite(mean)) return null;
  const raw = ACCURACY_MODEL.intercept + ACCURACY_MODEL.slope * mean;
  return Math.max(0, Math.min(100, raw));
}

// Aggregate one player's moves. `moves` entries need White-POV centipawns for the
// position before and after the move plus the mover's color.
// Rows with unusable scores are skipped (counted in `skipped`) rather than treated as 0.
function summarizeSide(moves) {
  const list = Array.isArray(moves) ? moves : [];
  let totalLoss = 0;
  let graded = 0;
  let skipped = 0;
  const counts = { excellent: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 };
  for (const move of list) {
    const loss = winPercentLoss(move?.beforeWhite, move?.afterWhite, move?.color);
    if (!Number.isFinite(loss)) { skipped += 1; continue; }
    totalLoss += loss;
    graded += 1;
    const grade = gradeFromWinLoss(loss);
    if (grade) counts[grade] += 1;
  }
  if (!graded) return { moves: 0, skipped, meanWinLoss: null, accuracy: null, counts };
  const meanWinLoss = totalLoss / graded;
  return { moves: graded, skipped, meanWinLoss, accuracy: accuracyFromMeanWinLoss(meanWinLoss), counts };
}

module.exports = {
  ACCURACY_MODEL,
  MATE_CENTIPAWNS,
  ROUND_WIN_LOSS_THRESHOLDS,
  WIN_LOSS_THRESHOLDS,
  WIN_PERCENT_COEFFICIENT,
  accuracyFromMeanWinLoss,
  gradeFromWinLoss,
  summarizeSide,
  winPercent,
  winPercentLoss
};
