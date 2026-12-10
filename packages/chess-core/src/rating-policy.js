'use strict';

// Chess.com Classification V2 rating-adaptive policy.
//
// Documented by Chess.com Game Review Help Center & Classification V2 notes:
// - Expected Points (win probability vs. centipawns) depends on player Elo:
//   lower-rated games have a flatter conversion curve (small eval drifts are
//   less decisive), while master games have a steeper curve.
// - Brilliant (!!) is intentionally more generous for beginners/club players
//   (wider soundness window, higher already-winning ceiling, softer restraint)
//   and significantly stricter for advanced/master players.
// - Great (!) scales similarly with player rating and also rewards critical
//   game-outcome turning points (saving a lost position into equality or
//   converting equality into a winning advantage when alternatives fail).
//
// Anchored neutrally at 1500 Elo so unrated games, synthetic fixtures, and
// 1500-Elo games preserve our exact calibrated baseline thresholds.

const ANCHOR_ELO = 1500;
const MIN_ELO = 400;
const MAX_ELO = 2600;
const ELO_SPAN = 1100;

const DEFAULT_SAFE_ALT = Object.freeze({
  minWinBefore: 0.87,
  maxGapWin: 0.015,
  minSecondWin: 0.86
});

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function round(value, digits = 4) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function parsePlayerElo(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 4000) return null;
  return Math.round(parsed);
}

function ratingTierForElo(elo) {
  const numeric = parsePlayerElo(elo);
  if (numeric === null) return 'standard';
  if (numeric < 1000) return 'beginner';
  if (numeric < 1400) return 'club';
  if (numeric < 1800) return 'intermediate';
  if (numeric < 2200) return 'advanced';
  return 'master';
}

/**
 * Computes Elo-adjusted Expected Points slope, Brilliant thresholds, safe-alt
 * restraint thresholds, and Great thresholds for a profile with
 * `ratingAdaptive: true`. Returns exact baseline settings when Elo is unknown
 * or the profile is not rating-adaptive.
 */
function resolveRatingAdjustedPolicy(playerElo, profile) {
  const baseBrilliant = profile?.brilliant || null;
  const baseGreat = profile?.great || null;
  const parsedElo = parsePlayerElo(playerElo);

  if (!profile?.ratingAdaptive || parsedElo === null) {
    return {
      active: false,
      playerElo: null,
      tier: 'standard',
      expectedPointsSlopeMultiplier: 1,
      brilliant: baseBrilliant,
      great: baseGreat,
      safeAlt: DEFAULT_SAFE_ALT
    };
  }

  const clampedElo = clamp(parsedElo, MIN_ELO, MAX_ELO);
  // lowFactor in [0, 1] for 1500 -> 400; highFactor in [0, 1] for 1500 -> 2600.
  const lowFactor = clampedElo < ANCHOR_ELO ? (ANCHOR_ELO - clampedElo) / ELO_SPAN : 0;
  const highFactor = clampedElo > ANCHOR_ELO ? (clampedElo - ANCHOR_ELO) / ELO_SPAN : 0;
  const tier = ratingTierForElo(parsedElo);

  // Expected Points sigmoid slope: flatter for beginners (0.82 at 400 Elo),
  // exact 1.00 at 1500 Elo, steeper for Masters/GMs (1.18 at 2600 Elo).
  const expectedPointsSlopeMultiplier = round(1 - 0.18 * lowFactor + 0.18 * highFactor, 4);

  const brilliant = baseBrilliant ? {
    ...baseBrilliant,
    maxWinPercentBefore: round(clamp(
      (baseBrilliant.maxWinPercentBefore ?? 0.965) + 0.020 * lowFactor - 0.035 * highFactor,
      0.925,
      0.985
    )),
    minWinPercentAfter: round(clamp(
      (baseBrilliant.minWinPercentAfter ?? 0.43) - 0.03 * lowFactor + 0.02 * highFactor,
      0.38,
      0.47
    )),
    maxWinProbabilityGap: round(clamp(
      (baseBrilliant.maxWinProbabilityGap ?? 0.055) + 0.012 * lowFactor - 0.010 * highFactor,
      0.042,
      0.070
    )),
    ...(baseBrilliant.directMinorMinAltGap !== undefined ? {
      directMinorMinAltGap: round(clamp(
        baseBrilliant.directMinorMinAltGap - 0.008 * lowFactor + 0.015 * highFactor,
        0.005,
        0.040
      ))
    } : {}),
    ...(baseBrilliant.enPriseDeclinedMinAltGap !== undefined ? {
      enPriseDeclinedMinAltGap: round(clamp(
        baseBrilliant.enPriseDeclinedMinAltGap - 0.008 * lowFactor + 0.015 * highFactor,
        0.005,
        0.040
      ))
    } : {}),
    ...(baseBrilliant.deadDrawMinAltGap !== undefined ? {
      deadDrawMinAltGap: round(clamp(
        baseBrilliant.deadDrawMinAltGap,
        0.001,
        0.060
      ))
    } : {})
  } : null;

  const safeAlt = {
    minWinBefore: round(clamp(DEFAULT_SAFE_ALT.minWinBefore + 0.03 * lowFactor - 0.02 * highFactor, 0.84, 0.91)),
    maxGapWin: round(clamp(DEFAULT_SAFE_ALT.maxGapWin - 0.005 * lowFactor + 0.005 * highFactor, 0.010, 0.025)),
    minSecondWin: round(clamp(DEFAULT_SAFE_ALT.minSecondWin + 0.03 * lowFactor - 0.02 * highFactor, 0.83, 0.90))
  };

  const great = baseGreat ? {
    ...baseGreat,
    onlyGoodWinGap: round(clamp(
      (baseGreat.onlyGoodWinGap ?? 18) - 3.5 * lowFactor + 4.0 * highFactor,
      14,
      23
    ), 2),
    secondLineExpectedPointsLoss: round(clamp(
      (baseGreat.secondLineExpectedPointsLoss ?? 0.18) - 0.035 * lowFactor + 0.04 * highFactor,
      0.14,
      0.23
    )),
    turningPointWinGap: round(clamp(13.5 - 2.0 * lowFactor + 3.0 * highFactor, 11, 17), 2)
  } : null;

  return {
    active: true,
    playerElo: parsedElo,
    tier,
    expectedPointsSlopeMultiplier,
    brilliant,
    great,
    safeAlt
  };
}

module.exports = {
  ANCHOR_ELO,
  DEFAULT_SAFE_ALT,
  parsePlayerElo,
  ratingTierForElo,
  resolveRatingAdjustedPolicy
};
