'use strict';

// Named classifier profiles: the same win%-drop error ladder with different
// edges. This module is pure configuration plus the ladder decision; it does
// not import index.js and does not change any default behaviour.
//
// The ladder is the candidate-G rule measured against Chess.com Game Review
// and the Chessigma snapshot:
//   book  -> ply <= maxPly and centipawn loss <= maxCentipawnLoss
//   blunder / mistake / inaccuracy -> win%-drop (mover perspective) at or above
//   best  -> played move is the engine top-1
//   good  -> otherwise
// Units: win% drop in percentage points (0-100), centipawns for the book gate.
// ply is 1-indexed: the first move of the game is ply 1.

// Reference-derived class rules (profile-only).
//
// Adapted from WintrChess, commit d145b20968955ca955cafe3fc3b51305f3bf41f9,
// shared/src/lib/reporter/classification/critical.ts (Critical, second engine
// line expected-point loss >= 0.10) and classification/pointLoss.ts (expected
// points with a 0.0035 centipawn gradient; excellent below 0.045 lost).
// Upstream licence: GPL-3.0.
//
// Adapted from Chesskit, commit 9622d502ab9fc84fc1486e22310a7df229a37e93,
// src/lib/engine/helpers/moveClassification.ts (perfect move = game-outcome
// change or only-good-move win% gap > 10) and winPercentage.ts (Lichess win%
// logistic). Upstream licence: AGPL-3.0 (its package.json says GPL-3.0-only).
//
// What changed: these are clean-room reimplementations over cached cp/PV data,
// not copied source. WintrChess's piece-safety/trapped-piece checks and
// Chesskit's PV material replay are not included; the Great gate uses the
// available second line and the Excellent/Good split uses expected-point loss.
// Great is enabled only for chesscom. The Excellent/Good split is configured
// for both profiles but disabled by default (`excellent.enabled: false`); the
// 0.045 band is retained behind that flag for explicit opt-in. The default
// classifyMove path is unchanged.
// WintrChess grades in expected points rather than win percentage: it maps
// centipawns through 1 / (1 + exp(-0.0035 * cp)) and measures the loss in that
// unit. The 0.08 / 0.12 / 0.22 bands below are WintrChess's own cut points.
const WINTRCHESS_CENTIPAWNS_GRADIENT = 0.0035;

function wintrchessExpectedPoints(playerCp) {
  return 1 / (1 + Math.exp(-WINTRCHESS_CENTIPAWNS_GRADIENT * Number(playerCp || 0)));
}

function wintrchessPointLoss(beforePlayerCp, afterPlayerCp) {
  return Math.max(0, wintrchessExpectedPoints(beforePlayerCp) - wintrchessExpectedPoints(afterPlayerCp));
}

const EDGE_ORDER = Object.freeze(['blunder', 'mistake', 'inaccuracy']);
const REFERENCE_BANDS = Object.freeze({
  excellentExpectedPointsLoss: 0.045,
  greatSecondLineExpectedPointsLoss: 0.10,
  greatOnlyGoodWinGap: 10
});

const PROFILES = Object.freeze({
  chesscom: Object.freeze({
    name: 'chesscom',
    description: 'Chess.com Game Review 10-class model (Classification V2): rating-adaptive Expected Points, Brilliant, and Great thresholds anchored to official Game Reviews and regularized against 3-pass consensus games (5.9 / 12 / 25 win%-drop edges, 0.028 EP Excellent split, turning-point Great, Miss, Brilliant, mate guards, and transposition-aware ECO book).',
    ratingAdaptive: true,
    edges: Object.freeze({ inaccuracy: 5.9, mistake: 12, blunder: 25 }),
    book: Object.freeze({
      maxPly: 10,
      maxCentipawnLoss: 20,
      theoryMaxPly: 16,
      theoryMaxCentipawnLoss: 220,
      requireTheory: true,
      useExtendedBook: true
    }),
    best: Object.freeze({
      zeroCplMinWinPercentBefore: 0.20,
      zeroCplMaxWinPercentBefore: 0.80,
      includeDeliveredMate: true
    }),
    excellent: Object.freeze({ enabled: true, expectedPointsLoss: 0.028 }),
    great: Object.freeze({
      secondLineExpectedPointsLoss: 0.18,
      onlyGoodWinGap: 18,
      maxWinPercentBefore: 0.92,
      minWinPercentAfter: 0.35,
      allowMateFind: true,
      excludeRecapture: true,
      excludeForcedSingleMove: true
    }),
    miss: Object.freeze({
      minWinPercentBefore: 0.78,
      afterErrorMinWinPercentBefore: 0.48,
      afterErrorMinWinDrop: 13.5,
      afterErrorIncludeInaccuracy: true,
      minWinDrop: 15,
      minWinPercentAfter: 0.48
    }),
    brilliant: Object.freeze({
      minWinPercentAfter: 0.43,
      maxWinPercentBefore: 0.965,
      maxWinProbabilityGap: 0.055,
      detectEnPrise: true,
      detectDeclinedSacrifice: true,
      detectAnyEnPriseSacrifice: true,
      excludeKingMoves: true,
      allowWinDropSoundness: true,
      directMinorSacrificeCp: 100,
      deadDrawMinAltGap: 0.001,
      minMovedPieceCp: 300,
      allowMateSacrifice: true,
      maxMaterialAdvantageCp: 300,
      maxMaterialAdvantageWinBefore: 0.85,
      maxHeavyMaterialAdvantageCp: 500,
      maxHeavyMaterialAdvantageWinBefore: 0.80,
      excludeDoomedIndirect: true,
      filterCounterCapture: true,
      filterThinDeclinedSacrifice: true,
      immediateCounterCaptureMinElo: 1000,
      discoveredCheckCaptureMinElo: 1400
    }),
    errorGuards: Object.freeze({
      blunderMinWinPercentBefore: 0.30,
      mateBlunderMinWinPercentBefore: 0.25
    })
  }),
  // Lichess's public bands: the three error rungs sit at 10, 20 and 30
  // win-probability points lost. The book gate and the rest of the ladder are
  // shared with the other profiles.
  lichess: Object.freeze({
    name: 'lichess',
    description: 'Lichess bands: 10 / 20 / 30 win-probability points lost.',
    metric: 'winDrop',
    errorsOnly: true,
    edges: Object.freeze({ inaccuracy: 10, mistake: 20, blunder: 30 }),
    // Inert: an errorsOnly profile keeps the default ladder's book decision.
    book: Object.freeze({ maxPly: 0, maxCentipawnLoss: 0 })
  }),
  // WintrChess's bands in expected points, on its own 0.0035 cp gradient.
  wintrchess: Object.freeze({
    name: 'wintrchess',
    description: 'WintrChess bands: 0.08 / 0.12 / 0.22 expected points lost.',
    metric: 'expectedPoints',
    errorsOnly: true,
    edges: Object.freeze({ inaccuracy: 0.08, mistake: 0.12, blunder: 0.22 }),
    // Inert: an errorsOnly profile keeps the default ladder's book decision.
    book: Object.freeze({ maxPly: 0, maxCentipawnLoss: 0 })
  }),
  chessigma: Object.freeze({
    name: 'chessigma',
    description: 'Frozen round-3 configuration; preserves agreement with the Chessigma snapshot.',
    edges: Object.freeze({ inaccuracy: 7, mistake: 15, blunder: 31 }),
    book: Object.freeze({ maxPly: 10, maxCentipawnLoss: 20 }),
    excellent: Object.freeze({ enabled: false, expectedPointsLoss: REFERENCE_BANDS.excellentExpectedPointsLoss })
  })
});

const DEFAULT_PROFILE = 'chessigma';

function validateProfile(candidate, label) {
  if (!candidate || typeof candidate !== 'object') throw new Error('Invalid classifier profile: ' + label);
  const edges = candidate.edges;
  const book = candidate.book;
  if (!edges || !book) throw new Error('Classifier profile ' + label + ' needs edges and book');
  for (const key of ['inaccuracy', 'mistake', 'blunder']) {
    const value = Number(edges[key]);
    if (!Number.isFinite(value) || value < 0) throw new Error('Classifier profile ' + label + ' has an invalid ' + key + ' edge');
  }
  if (!(edges.inaccuracy < edges.mistake && edges.mistake < edges.blunder)) {
    throw new Error('Classifier profile ' + label + ' edges must satisfy inaccuracy < mistake < blunder');
  }
  const maxPly = Number(book.maxPly);
  const maxCentipawnLoss = Number(book.maxCentipawnLoss);
  if (!Number.isFinite(maxPly) || maxPly < 0 || !Number.isFinite(maxCentipawnLoss) || maxCentipawnLoss < 0) {
    throw new Error('Classifier profile ' + label + ' has an invalid book gate');
  }
  const resolvedBook = {
    maxPly,
    maxCentipawnLoss,
    ...(book.theoryMaxPly !== undefined ? { theoryMaxPly: Number(book.theoryMaxPly) } : {}),
    ...(book.theoryMaxCentipawnLoss !== undefined ? { theoryMaxCentipawnLoss: Number(book.theoryMaxCentipawnLoss) } : {}),
    ...(book.requireTheory === true ? { requireTheory: true } : {}),
    ...(book.useExtendedBook === true ? { useExtendedBook: true } : {})
  };
  let best;
  if (candidate.best !== undefined) {
    const zeroCplMinWinPercentBefore = candidate.best.zeroCplMinWinPercentBefore === undefined
      ? undefined
      : Number(candidate.best.zeroCplMinWinPercentBefore);
    const zeroCplMaxWinPercentBefore = candidate.best.zeroCplMaxWinPercentBefore === undefined
      ? undefined
      : Number(candidate.best.zeroCplMaxWinPercentBefore);
    if ((zeroCplMinWinPercentBefore !== undefined && (!Number.isFinite(zeroCplMinWinPercentBefore) || zeroCplMinWinPercentBefore < 0 || zeroCplMinWinPercentBefore > 1))
      || (zeroCplMaxWinPercentBefore !== undefined && (!Number.isFinite(zeroCplMaxWinPercentBefore) || zeroCplMaxWinPercentBefore < 0 || zeroCplMaxWinPercentBefore > 1))) {
      throw new Error('Classifier profile ' + label + ' has an invalid best config');
    }
    best = {
      ...(zeroCplMinWinPercentBefore !== undefined ? { zeroCplMinWinPercentBefore } : {}),
      ...(zeroCplMaxWinPercentBefore !== undefined ? { zeroCplMaxWinPercentBefore } : {}),
      ...(candidate.best.includeDeliveredMate === true ? { includeDeliveredMate: true } : {})
    };
  }
  let excellent;
  if (candidate.excellent !== undefined) {
    const value = Number(candidate.excellent.expectedPointsLoss);
    if (!Number.isFinite(value) || value < 0) throw new Error('Classifier profile ' + label + ' has an invalid excellent band');
    excellent = { enabled: candidate.excellent.enabled === true, expectedPointsLoss: value };
  }
  let great;
  if (candidate.great !== undefined) {
    const secondLineExpectedPointsLoss = Number(candidate.great.secondLineExpectedPointsLoss);
    const onlyGoodWinGap = Number(candidate.great.onlyGoodWinGap);
    if (!Number.isFinite(secondLineExpectedPointsLoss) || secondLineExpectedPointsLoss < 0
      || !Number.isFinite(onlyGoodWinGap) || onlyGoodWinGap < 0) {
      throw new Error('Classifier profile ' + label + ' has an invalid great gate');
    }
    const maxWinPercentBefore = candidate.great.maxWinPercentBefore === undefined
      ? undefined
      : Number(candidate.great.maxWinPercentBefore);
    if (maxWinPercentBefore !== undefined && (!Number.isFinite(maxWinPercentBefore) || maxWinPercentBefore < 0 || maxWinPercentBefore > 1)) {
      throw new Error('Classifier profile ' + label + ' has an invalid great maxWinPercentBefore');
    }
    const minWinPercentAfter = candidate.great.minWinPercentAfter === undefined
      ? undefined
      : Number(candidate.great.minWinPercentAfter);
    if (minWinPercentAfter !== undefined && (!Number.isFinite(minWinPercentAfter) || minWinPercentAfter < 0 || minWinPercentAfter > 1)) {
      throw new Error('Classifier profile ' + label + ' has an invalid great minWinPercentAfter');
    }
    great = {
      secondLineExpectedPointsLoss,
      onlyGoodWinGap,
      ...(maxWinPercentBefore !== undefined ? { maxWinPercentBefore } : {}),
      ...(minWinPercentAfter !== undefined ? { minWinPercentAfter } : {}),
      ...(candidate.great.allowMateFind === true ? { allowMateFind: true } : {}),
      ...(candidate.great.excludeRecapture === true ? { excludeRecapture: true } : {}),
      ...(candidate.great.excludeForcedSingleMove === true ? { excludeForcedSingleMove: true } : {})
    };
  }
  let miss;
  if (candidate.miss !== undefined) {
    const minWinPercentBefore = Number(candidate.miss.minWinPercentBefore);
    const afterErrorMinWinPercentBefore = Number(candidate.miss.afterErrorMinWinPercentBefore ?? minWinPercentBefore);
    const minWinDrop = Number(candidate.miss.minWinDrop);
    const afterErrorMinWinDrop = Number(candidate.miss.afterErrorMinWinDrop ?? minWinDrop);
    const minWinPercentAfter = Number(candidate.miss.minWinPercentAfter ?? 0);
    if (!Number.isFinite(minWinPercentBefore) || !Number.isFinite(afterErrorMinWinPercentBefore)
      || !Number.isFinite(minWinDrop) || !Number.isFinite(afterErrorMinWinDrop) || !Number.isFinite(minWinPercentAfter)) {
      throw new Error('Classifier profile ' + label + ' has an invalid miss gate');
    }
    miss = {
      minWinPercentBefore,
      afterErrorMinWinPercentBefore,
      afterErrorMinWinDrop,
      minWinDrop,
      minWinPercentAfter,
      ...(candidate.miss.afterErrorIncludeInaccuracy === true ? { afterErrorIncludeInaccuracy: true } : {})
    };
  }
  let brilliant;
  if (candidate.brilliant !== undefined) {
    const minWinPercentAfter = Number(candidate.brilliant.minWinPercentAfter);
    const maxWinPercentBefore = Number(candidate.brilliant.maxWinPercentBefore);
    const maxWinProbabilityGap = Number(candidate.brilliant.maxWinProbabilityGap);
    if (!Number.isFinite(minWinPercentAfter) || !Number.isFinite(maxWinPercentBefore) || !Number.isFinite(maxWinProbabilityGap)) {
      throw new Error('Classifier profile ' + label + ' has an invalid brilliant gate');
    }
    const minMovedPieceCp = candidate.brilliant.minMovedPieceCp === undefined
      ? undefined
      : Number(candidate.brilliant.minMovedPieceCp);
    const directMinorSacrificeCp = candidate.brilliant.directMinorSacrificeCp === undefined
      ? undefined
      : Number(candidate.brilliant.directMinorSacrificeCp);
    const directMinorMinAltGap = candidate.brilliant.directMinorMinAltGap === undefined
      ? undefined
      : Number(candidate.brilliant.directMinorMinAltGap);
    const enPriseDeclinedMinAltGap = candidate.brilliant.enPriseDeclinedMinAltGap === undefined
      ? undefined
      : Number(candidate.brilliant.enPriseDeclinedMinAltGap);
    const deadDrawMinAltGap = candidate.brilliant.deadDrawMinAltGap === undefined
      ? undefined
      : Number(candidate.brilliant.deadDrawMinAltGap);
    const maxMaterialAdvantageCp = candidate.brilliant.maxMaterialAdvantageCp === undefined
      ? undefined
      : Number(candidate.brilliant.maxMaterialAdvantageCp);
    const maxMaterialAdvantageWinBefore = candidate.brilliant.maxMaterialAdvantageWinBefore === undefined
      ? undefined
      : Number(candidate.brilliant.maxMaterialAdvantageWinBefore);
    const maxHeavyMaterialAdvantageCp = candidate.brilliant.maxHeavyMaterialAdvantageCp === undefined
      ? undefined
      : Number(candidate.brilliant.maxHeavyMaterialAdvantageCp);
    const maxHeavyMaterialAdvantageWinBefore = candidate.brilliant.maxHeavyMaterialAdvantageWinBefore === undefined
      ? undefined
      : Number(candidate.brilliant.maxHeavyMaterialAdvantageWinBefore);
    const immediateCounterCaptureMinElo = candidate.brilliant.immediateCounterCaptureMinElo === undefined
      ? undefined
      : Number(candidate.brilliant.immediateCounterCaptureMinElo);
    const discoveredCheckCaptureMinElo = candidate.brilliant.discoveredCheckCaptureMinElo === undefined
      ? undefined
      : Number(candidate.brilliant.discoveredCheckCaptureMinElo);
    brilliant = {
      minWinPercentAfter,
      maxWinPercentBefore,
      maxWinProbabilityGap,
      ...(minMovedPieceCp !== undefined && Number.isFinite(minMovedPieceCp) ? { minMovedPieceCp } : {}),
      ...(directMinorSacrificeCp !== undefined && Number.isFinite(directMinorSacrificeCp) ? { directMinorSacrificeCp } : {}),
      ...(directMinorMinAltGap !== undefined && Number.isFinite(directMinorMinAltGap) ? { directMinorMinAltGap } : {}),
      ...(enPriseDeclinedMinAltGap !== undefined && Number.isFinite(enPriseDeclinedMinAltGap) ? { enPriseDeclinedMinAltGap } : {}),
      ...(deadDrawMinAltGap !== undefined && Number.isFinite(deadDrawMinAltGap) ? { deadDrawMinAltGap } : {}),
      ...(maxMaterialAdvantageCp !== undefined && Number.isFinite(maxMaterialAdvantageCp) ? { maxMaterialAdvantageCp } : {}),
      ...(maxMaterialAdvantageWinBefore !== undefined && Number.isFinite(maxMaterialAdvantageWinBefore) ? { maxMaterialAdvantageWinBefore } : {}),
      ...(maxHeavyMaterialAdvantageCp !== undefined && Number.isFinite(maxHeavyMaterialAdvantageCp) ? { maxHeavyMaterialAdvantageCp } : {}),
      ...(maxHeavyMaterialAdvantageWinBefore !== undefined && Number.isFinite(maxHeavyMaterialAdvantageWinBefore) ? { maxHeavyMaterialAdvantageWinBefore } : {}),
      ...(immediateCounterCaptureMinElo !== undefined && Number.isFinite(immediateCounterCaptureMinElo) ? { immediateCounterCaptureMinElo } : {}),
      ...(discoveredCheckCaptureMinElo !== undefined && Number.isFinite(discoveredCheckCaptureMinElo) ? { discoveredCheckCaptureMinElo } : {}),
      ...(candidate.brilliant.detectEnPrise === true ? { detectEnPrise: true } : {}),
      ...(candidate.brilliant.detectDeclinedSacrifice === true ? { detectDeclinedSacrifice: true } : {}),
      ...(candidate.brilliant.detectAnyEnPriseSacrifice === true ? { detectAnyEnPriseSacrifice: true } : {}),
      ...(candidate.brilliant.excludeKingMoves === true ? { excludeKingMoves: true } : {}),
      ...(candidate.brilliant.allowWinDropSoundness === true ? { allowWinDropSoundness: true } : {}),
      ...(candidate.brilliant.allowMateSacrifice === true ? { allowMateSacrifice: true } : {}),
      ...(candidate.brilliant.excludeDoomedIndirect === true ? { excludeDoomedIndirect: true } : {}),
      ...(candidate.brilliant.filterCounterCapture === true ? { filterCounterCapture: true } : {}),
      ...(candidate.brilliant.filterThinDeclinedSacrifice === true ? { filterThinDeclinedSacrifice: true } : {})
    };
  }
  let errorGuards;
  if (candidate.errorGuards !== undefined) {
    const blunderMinWinPercentBefore = Number(candidate.errorGuards.blunderMinWinPercentBefore ?? 0);
    const mateBlunderMinWinPercentBefore = Number(candidate.errorGuards.mateBlunderMinWinPercentBefore ?? 0);
    errorGuards = { blunderMinWinPercentBefore, mateBlunderMinWinPercentBefore };
  }
  const metric = candidate.metric === undefined ? 'winDrop' : String(candidate.metric);
  if (!['winDrop', 'expectedPoints'].includes(metric)) {
    throw new Error('Classifier profile ' + label + ' has an unknown metric: ' + metric);
  }
  return {
    name: String(candidate.name || label),
    description: candidate.description ? String(candidate.description) : undefined,
    metric,
    ...(candidate.ratingAdaptive === true ? { ratingAdaptive: true } : {}),
    ...(candidate.errorsOnly === true ? { errorsOnly: true } : {}),
    edges: { inaccuracy: Number(edges.inaccuracy), mistake: Number(edges.mistake), blunder: Number(edges.blunder) },
    book: resolvedBook,
    ...(best ? { best } : {}),
    ...(excellent ? { excellent } : {}),
    ...(great ? { great } : {}),
    ...(miss ? { miss } : {}),
    ...(brilliant ? { brilliant } : {}),
    ...(errorGuards ? { errorGuards } : {})
  };
}

// Accepts a profile name ("chesscom", "chessigma") or a plain config object with
// { edges: {inaccuracy, mistake, blunder}, book: {maxPly, maxCentipawnLoss} }.
function resolveProfile(profile) {
  if (typeof profile === 'string') {
    const found = PROFILES[profile];
    if (!found) throw new Error('Unknown classifier profile: ' + profile + ' (known: ' + Object.keys(PROFILES).join(', ') + ')');
    return found;
  }
  return validateProfile(profile, 'custom');
}

function bookEligible(ply, centipawnLoss, profile) {
  return ply <= profile.book.maxPly && centipawnLoss <= profile.book.maxCentipawnLoss;
}

// Returns the ladder label before any Brilliant override.
//   ply: 1-indexed mover ply; centipawnLoss: clamped, mover perspective;
//   winDrop: mover win% before minus after, in percentage points;
//   expectedPointLoss: the same loss in WintrChess expected points; top: played
//   move equals the engine's top-1. The profile's metric picks which loss the
//   edges are compared against.
function profileLabel({ ply, centipawnLoss, winDrop, expectedPointLoss, top }, profile) {
  if (bookEligible(ply, centipawnLoss, profile)) return 'book';
  const loss = profile.metric === 'expectedPoints' ? Number(expectedPointLoss) || 0 : winDrop;
  for (const edge of EDGE_ORDER) if (loss >= profile.edges[edge]) return edge;
  return top ? 'best' : 'good';
}

module.exports = {
  DEFAULT_PROFILE,
  EDGE_ORDER,
  PROFILES,
  REFERENCE_BANDS,
  WINTRCHESS_CENTIPAWNS_GRADIENT,
  bookEligible,
  profileLabel,
  resolveProfile,
  validateProfile,
  wintrchessExpectedPoints,
  wintrchessPointLoss
};
