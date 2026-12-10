// The single constants file for the review summary's experimental metrics:
// phase-split boundaries, phase-grade thresholds, and key-moment selection
// (the derivations live in utils/review-metrics.js). Everything here is a
// documented heuristic derived only from data a review already carries — it
// makes no claim of validated accuracy.

// --- Phase split ---------------------------------------------------------
export const PHASE_SPLIT = Object.freeze({
  // Opening: the game's initial run of book-classified plies — the first
  // moves while they still follow known theory — never extending beyond this
  // move number. (chess-core currently classifies book moves only within the
  // first 10 plies, so this cap is a defensive bound, not the active
  // boundary.) A game whose first move is already off-book has an empty
  // Opening phase.
  openingMaxMoveNumber: 12,
  // Endgame: the game's final stretch of positions whose COMBINED non-pawn
  // material for BOTH sides stays at or below this many points (kings and
  // pawns excluded; piece values below). 13 keeps rook endings (10) and
  // rook+minor vs rook (13) inside the Endgame, while a queen each (18) or
  // rook+minor vs rook+minor (16) stays Middlegame.
  endgameMaxNonPawnMaterial: 13,
  // Standard piece values in points, used only for the endgame split.
  nonPawnPieceValues: Object.freeze({ n: 3, b: 3, r: 5, q: 9 })
});

// --- Phase grades --------------------------------------------------------
// Experimental grade levels, ordered best to worst. A side's base level for a
// phase comes from the mean win-percent loss of that side's moves inside the
// phase (classification.winDrop — the same win-chance loss the move list
// shows as ΔW, in percentage points): the first level whose maxMeanLoss is
// >= the mean wins. Level icons reuse the app's classification presentation.
export const PHASE_GRADE_LEVELS = Object.freeze([
  { type: 'excellent', label: 'Excellent', maxMeanLoss: 1 },
  { type: 'good', label: 'Good', maxMeanLoss: 2.5 },
  { type: 'inaccuracy', label: 'Inaccuracy', maxMeanLoss: 5 },
  { type: 'mistake', label: 'Mistake', maxMeanLoss: 10 },
  { type: 'blunder', label: 'Blunder', maxMeanLoss: Infinity }
]);

// Adjustments to the base level from the phase's classification mix, applied
// after the mean-loss level: worse for blunders / repeated mistakes, better
// for repeated brilliants or greats. Each shift is clamped to the level list.
export const PHASE_GRADE_ADJUSTMENTS = Object.freeze({
  // Any blunder in the phase: this many levels worse.
  blunderLevels: 1,
  // Without a blunder, this many mistakes/misses together: this many levels
  // worse.
  heavyMistakeCount: 2,
  heavyMistakeLevels: 1,
  // This many brilliants/greats together: this many levels better.
  highlightCount: 2,
  highlightLevels: 1
});

// --- Key moments ---------------------------------------------------------
// The summary's Key moments list and the coach bar's Next button share the
// same derived list.
export const KEY_MOMENTS = Object.freeze({
  // Maximum moments listed and stepped through.
  limit: 6,
  // A ply qualifies as a key moment when its win-chance swing (the mover's
  // win-percent loss) reaches this many percentage points...
  minSwingWinPercent: 5,
  // ...or when its classification is one of these types (notable moments
  // qualify even without a measurable swing).
  notableTypes: Object.freeze(['brilliant', 'mistake', 'blunder'])
});
