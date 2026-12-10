'use strict';

// EXPERIMENTAL win%-drop classifier for the calibration harness ONLY.
// Nothing in the review pipeline or the web app imports this module; it
// exists so `npm run calibrate` can print an alternative, purely
// win%-drop-based view of a reviewed game next to the production ladder
// and the chess.com reference counts.
//
// The thresholds and mate handling follow Lichess's published behaviour;
// reimplemented independently from the written description - no third-party
// source code was used or copied. Every constant below is an EXPERIMENTAL
// candidate and must not be tuned without a calibration study.

const { winPercent } = require('@openchesscoach/core/src/accuracy');

// EXPERIMENTAL CANDIDATE thresholds (win% points on the 0-100 scale, mover's
// perspective). A move is judged at the highest threshold its drop reaches
// (>=): inaccuracy >= 5, mistake >= 10, blunder >= 15.
const WIN_DROP_THRESHOLDS = Object.freeze({
  inaccuracyDropPercent: 5,
  mistakeDropPercent: 10,
  blunderDropPercent: 15
});

// EXPERIMENTAL CANDIDATE mate-rule bands (mover-perspective centipawns).
const MATE_RULE_BANDS = Object.freeze({
  deepLossCp: -999,     // cp before below this while now being mated -> inaccuracy
  losingCp: -700,       // cp before below this while now being mated -> mistake
  overwhelmingCp: 999,  // cp after above this after losing a forced mate -> inaccuracy
  winningCp: 700        // cp after above this after losing a forced mate -> mistake
});

// Pure classifier. `winBefore`/`winAfter` are mover's-perspective win% values
// on the 0-100 scale (from the accuracy module's winPercent). `context` is
// optional and carries the mover-perspective data the mate rules need:
//   beforeCp / afterCp     - mover-perspective centipawn scores
//   beforeMate / afterMate - mover-perspective signed mate distances
//                            (positive = the mover mates in N; negative = the
//                            mover is mated in N; null/undefined = no mate)
// The mate rules apply only when the win%-drop rule gives 'none'. Output is
// only one of: 'inaccuracy', 'mistake', 'blunder', 'none'. Missing or
// non-finite scores classify as 'none' (cannot judge).
function classifyByWinDrop(winBefore, winAfter, thresholds = WIN_DROP_THRESHOLDS, context = {}) {
  const drop = Number(winBefore) - Number(winAfter);
  if (drop >= thresholds.blunderDropPercent) return 'blunder';
  if (drop >= thresholds.mistakeDropPercent) return 'mistake';
  if (drop >= thresholds.inaccuracyDropPercent) return 'inaccuracy';

  const beforeMate = context.beforeMate ?? null;
  const afterMate = context.afterMate ?? null;
  const beforeCp = Number(context.beforeCp);
  const afterCp = Number(context.afterCp);

  // (a) before = plain centipawns, after = the mover is being mated: judged
  // by the centipawn score before the move (a collapse in an already-lost
  // position counts less).
  if (beforeMate == null && afterMate != null && afterMate < 0) {
    if (!Number.isFinite(beforeCp)) return 'none';
    if (beforeCp < MATE_RULE_BANDS.deepLossCp) return 'inaccuracy';
    if (beforeCp < MATE_RULE_BANDS.losingCp) return 'mistake';
    return 'blunder';
  }

  // (b) before = the mover had a forced mate, after = plain centipawns or the
  // mover is being mated: judged by the centipawn score after the move
  // (0 when the mover is being mated).
  if (beforeMate != null && beforeMate > 0 && (afterMate == null || afterMate < 0)) {
    const judgeCp = afterMate != null && afterMate < 0 ? 0 : afterCp;
    if (!Number.isFinite(judgeCp)) return 'none';
    if (judgeCp > MATE_RULE_BANDS.overwhelmingCp) return 'inaccuracy';
    if (judgeCp > MATE_RULE_BANDS.winningCp) return 'mistake';
    return 'blunder';
  }

  // (c) a mate the mover still holds (even if slower) or has delivered is
  // never a win%-drop error.
  return 'none';
}

// Mover-perspective signed mate distance parsed from a White-oriented engine
// score string ("#M<n>" / "#M-<n>"; "#M0" means the side to move is
// checkmated, i.e. the mover has just delivered mate when the score belongs
// to the after position). Returns null for absent or non-mate scores.
function moverMateDistance(score, color) {
  const match = /^#M(-?\d+)$/.exec(String(score ?? ''));
  if (!match) return null;
  // The trailing +0 normalises -0 (a Black-mover mate 0) to plain 0.
  return ((color === 'w' ? 1 : -1) * Number(match[1])) + 0;
}

// Win%-drop label for one review record (the calibration integration). Uses
// the same beforeCp/afterCp the production classifier stored (White-oriented;
// flipped here to the mover's perspective) plus the mate scores carried on
// the stored engine results. Missing scores classify as 'none'.
function winDropLabelForRecord(record, color) {
  const sign = color === 'w' ? 1 : -1;
  const beforeCp = Number(record?.classification?.beforeCp);
  const afterCp = Number(record?.classification?.afterCp);
  const winBefore = Number.isFinite(beforeCp) ? winPercent(sign * beforeCp) : Number.NaN;
  const winAfter = Number.isFinite(afterCp) ? winPercent(sign * afterCp) : Number.NaN;
  return classifyByWinDrop(winBefore, winAfter, WIN_DROP_THRESHOLDS, {
    beforeCp: sign * beforeCp,
    afterCp: sign * afterCp,
    beforeMate: moverMateDistance(record?.engineBefore?.score, color),
    afterMate: moverMateDistance(record?.engineAfter?.score, color)
  });
}

module.exports = {
  MATE_RULE_BANDS,
  WIN_DROP_THRESHOLDS,
  classifyByWinDrop,
  moverMateDistance,
  winDropLabelForRecord
};
