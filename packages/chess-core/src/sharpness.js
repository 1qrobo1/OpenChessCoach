'use strict';

const { Chess } = require('chess.js');

const WIN_COEFFICIENT = 0.00368208;
const EXPECTED_POINTS_GRADIENT = 0.0035;
const PIECE_CP = Object.freeze({ p: 100, n: 300, b: 300, r: 500, q: 900, k: 0 });

function moverWinPercent(whiteCp, color) {
  const white = 1 / (1 + Math.exp(-WIN_COEFFICIENT * Number(whiteCp || 0)));
  return (color === 'w' ? white : 1 - white) * 100;
}

function moverExpectedPoints(whiteCp, color) {
  const white = 1 / (1 + Math.exp(-EXPECTED_POINTS_GRADIENT * Number(whiteCp || 0)));
  return color === 'w' ? white : 1 - white;
}

/**
 * Extracts exact MultiPV (top 2-3 engine lines) metrics at consistent search depth.
 * When lines include depth metadata, shallow stale lines from earlier iterations
 * are filtered out so #1 vs #2 / #3 comparisons reflect the same search horizon.
 */
function extractMultiPvMetrics(record, before, beforeCp) {
  const color = record?.color === 'b' ? 'b' : 'w';
  const sign = color === 'w' ? 1 : -1;
  const rawAlts = Array.isArray(before?.alternatives) ? before.alternatives : [];
  const valid = rawAlts.filter((alt) => alt && alt.bestMoveUci && Number.isFinite(alt.rawCp));

  const depths = valid.map((alt) => Number(alt.depth)).filter((d) => Number.isFinite(d) && d > 0);
  const topDepth = Number.isFinite(Number(before?.consistentDepth))
    ? Number(before.consistentDepth)
    : Number.isFinite(Number(before?.depth)) && depths.length
      ? Math.max(...depths)
      : depths.length
        ? Math.max(...depths)
        : null;

  // Keep lines at consistent depth (allow a 1-ply horizon tolerance for mate/fail-high lines)
  const consistentLines = topDepth !== null && depths.length
    ? valid.filter((alt) => !Number.isFinite(Number(alt.depth)) || Number(alt.depth) >= topDepth - 1)
    : valid;

  const usable = consistentLines.length ? consistentLines : valid;
  const sorted = [...usable].sort((a, b) => {
    const aPlayer = sign * a.rawCp;
    const bPlayer = sign * b.rawCp;
    if (bPlayer !== aPlayer) return bPlayer - aPlayer;
    return (Number(a.rank) || 99) - (Number(b.rank) || 99);
  });

  const bestUci = before?.bestMoveUci || sorted[0]?.bestMoveUci || '';
  const bestPlayerCp = Number.isFinite(beforeCp)
    ? sign * beforeCp
    : (sorted[0] ? sign * sorted[0].rawCp : 0);
  const bestWhiteCp = sign * bestPlayerCp;

  const others = sorted.filter((alt) => alt.bestMoveUci !== bestUci);
  const second = others[0] || null;
  const third = others[1] || null;

  const secondPlayerCp = second ? sign * second.rawCp : null;
  const thirdPlayerCp = third ? sign * third.rawCp : null;

  const gapCp = secondPlayerCp !== null ? Math.max(0, bestPlayerCp - secondPlayerCp) : null;
  const thirdGapCp = thirdPlayerCp !== null ? Math.max(0, bestPlayerCp - thirdPlayerCp) : null;

  const bestWin = moverWinPercent(bestWhiteCp, color);
  const secondWin = second ? moverWinPercent(second.rawCp, color) : null;
  const gapWin = secondWin !== null ? Math.max(0, bestWin - secondWin) : null;

  const bestEp = moverExpectedPoints(bestWhiteCp, color);
  const secondEp = second ? moverExpectedPoints(second.rawCp, color) : null;
  const gapExpectedPoints = secondEp !== null ? Math.max(0, bestEp - secondEp) : null;

  const last = sorted[sorted.length - 1] || null;
  const spreadCp = last && sorted.length >= 2
    ? Math.max(0, bestPlayerCp - sign * last.rawCp)
    : (gapCp ?? 0);

  return {
    lineCount: sorted.length,
    consistentDepth: topDepth,
    consistentLines: sorted,
    secondMoveUci: second?.bestMoveUci || null,
    thirdMoveUci: third?.bestMoveUci || null,
    secondWhiteCp: second ? second.rawCp : null,
    gapCp,
    thirdGapCp,
    gapWin,
    gapExpectedPoints,
    spreadCp,
    onlyGoodMove: Boolean(
      (gapWin !== null && gapWin >= 15)
      || (gapExpectedPoints !== null && gapExpectedPoints >= 0.16)
    )
  };
}

/**
 * Assesses position sharpness (tactical volatility, forced check sequences,
 * capture/attack tension, MultiPV cliff) and game state (already-decided winning
 * or lost evaluations). Returns an effectiveDropMultiplier in [0.62, 1.0] so
 * moves that stay completely winning or lose a tiny sliver in razor-sharp
 * tactical lines are not over-penalized as inaccuracies or mistakes.
 */
function assessPositionSharpness(record, before, after, beforeCp, afterCp, multiPv = null) {
  const color = record?.color === 'b' ? 'b' : 'w';
  const sign = color === 'w' ? 1 : -1;
  const beforePlayerCp = sign * Number(beforeCp || 0);
  const afterPlayerCp = sign * Number(afterCp || 0);
  const winBefore = moverWinPercent(beforeCp, color) / 100;
  const winAfter = moverWinPercent(afterCp, color) / 100;

  let decidedState = 'contested';
  if (winBefore >= 0.89 && winAfter >= 0.84 && !(beforePlayerCp >= 9000 && afterPlayerCp < 9000)) {
    decidedState = 'winning';
  } else if (winBefore <= 0.15 && winAfter <= 0.18) {
    decidedState = 'lost';
  }

  let inCheck = false;
  let givesCheck = /[+#]/.test(String(record?.san || ''));
  let legalMoves = null;
  let forcingMoves = 0;
  let captureTension = 0;
  let highValueCaptures = 0;

  if (record?.prevFen) {
    try {
      const board = new Chess(record.prevFen);
      inCheck = board.inCheck();
      const moves = board.moves({ verbose: true });
      legalMoves = moves.length;
      for (const mv of moves) {
        if (mv.captured) {
          captureTension += 1;
          const capturedVal = PIECE_CP[mv.captured] || 0;
          const pieceVal = PIECE_CP[mv.piece] || 0;
          if (capturedVal >= 300 || capturedVal > pieceVal) highValueCaptures += 1;
        }
        if (mv.san && (mv.san.includes('+') || mv.san.includes('#'))) {
          forcingMoves += 1;
        }
      }
    } catch (_error) {
      /* Synthetic or malformed FEN falls back to engine-only signals. */
    }
  }

  const pv = multiPv || extractMultiPvMetrics(record, before, beforeCp);
  const gapCp = Number(pv.gapCp || 0);
  const spreadCp = Number(pv.spreadCp || 0);

  let score = 0;
  // Forced check sequences & narrow tactical corridors
  if (inCheck) score += 0.32;
  if (givesCheck) score += 0.14;
  if (legalMoves !== null && legalMoves > 1 && legalMoves <= 8) score += 0.22;
  else if (legalMoves !== null && legalMoves <= 14) score += 0.08;

  // Capture & tactical motif tension on the board
  if (highValueCaptures >= 3) score += 0.24;
  else if (highValueCaptures >= 2) score += 0.15;
  else if (captureTension >= 4) score += 0.10;
  if (forcingMoves >= 3) score += 0.14;
  else if (forcingMoves >= 1 && highValueCaptures >= 1) score += 0.08;

  // MultiPV tactical cliff (when alternative moves fall sharply behind #1)
  if (gapCp >= 220 || spreadCp >= 320) score += 0.34;
  else if (gapCp >= 110 || spreadCp >= 180) score += 0.20;
  else if (gapCp >= 60) score += 0.10;

  score = Number(Math.max(0, Math.min(1, score)).toFixed(2));
  const level = score >= 0.72
    ? 'razor'
    : score >= 0.48
      ? 'sharp'
      : score >= 0.25
        ? 'tactical'
        : 'quiet';

  const winDrop = Math.max(0, (winBefore - winAfter) * 100);
  let effectiveDropMultiplier = 1.0;

  if (decidedState === 'winning') {
    // Already decisively won and stays decisively won (+6.0 -> +4.5 etc.):
    // damp error severity so practical conversions aren't tagged as inaccuracies.
    effectiveDropMultiplier = 0.65;
  } else if (decidedState === 'lost') {
    effectiveDropMultiplier = 0.70;
  } else if (level === 'razor' && winDrop < 10) {
    // Ultra-sharp forcing line where only a sliver of eval was ceded.
    effectiveDropMultiplier = 0.78;
  } else if (level === 'sharp' && winDrop < 7.5) {
    effectiveDropMultiplier = 0.88;
  }

  return {
    score,
    level,
    decidedState,
    inCheck,
    givesCheck,
    legalMoves,
    captureTension,
    highValueCaptures,
    forcingMoves,
    effectiveDropMultiplier
  };
}

module.exports = {
  extractMultiPvMetrics,
  assessPositionSharpness
};
