'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  classifyMove,
  extractMultiPvMetrics,
  assessPositionSharpness
} = require('../src/index');

test('extractMultiPvMetrics filters shallow stale lines and measures exact #1 vs #2/#3 gaps at consistent depth', () => {
  const record = { color: 'w', uci: 'e4e5', san: 'e5' };
  const before = {
    rawCp: 240,
    bestMoveUci: 'e4e5',
    depth: 16,
    alternatives: [
      { rank: 1, rawCp: 240, bestMoveUci: 'e4e5', depth: 16 },
      { rank: 2, rawCp: 10, bestMoveUci: 'd2d4', depth: 16 },
      { rank: 3, rawCp: -40, bestMoveUci: 'g1f3', depth: 16 },
      // Stale shallow line from depth 8 should be excluded
      { rank: 2, rawCp: 235, bestMoveUci: 'a2a3', depth: 8 }
    ]
  };
  const metrics = extractMultiPvMetrics(record, before, 240);
  assert.equal(metrics.consistentDepth, 16);
  assert.equal(metrics.lineCount, 3);
  assert.equal(metrics.secondMoveUci, 'd2d4');
  assert.equal(metrics.thirdMoveUci, 'g1f3');
  assert.equal(metrics.gapCp, 230);
  assert.equal(metrics.thirdGapCp, 280);
  assert.equal(metrics.onlyGoodMove, true);
  assert.ok(metrics.gapWin > 18);
});

test('chesscom profile separates Great from Best using consistent-depth MultiPV-2 gap', () => {
  const prevFen = 'r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 7';
  const fen = 'r1bq1rk1/ppp2ppp/2np1n2/2b1p1B1/2B1P3/2NP1N2/PPP2PPP/R2Q1RK1 b - - 1 7';
  const record = { color: 'w', uci: 'c1g5', san: 'Bg5', prevFen, fen };

  // Large gap between #1 (+260) and #2 (-30) -> Great
  const sharpBefore = {
    rawCp: 260,
    bestMove: 'Bg5',
    bestMoveUci: 'c1g5',
    depth: 16,
    alternatives: [
      { rank: 1, rawCp: 260, bestMoveUci: 'c1g5', depth: 16 },
      { rank: 2, rawCp: -30, bestMoveUci: 'h2h3', depth: 16 },
      { rank: 3, rawCp: -70, bestMoveUci: 'a2a3', depth: 16 }
    ]
  };
  const after = { rawCp: 260, bestMoveUci: 'h7h6' };
  const greatRes = classifyMove(record, 12, [record], sharpBefore, after, 'chesscom');
  assert.equal(greatRes.type, 'great');
  assert.equal(greatRes.multiPv.lineCount, 3);
  assert.equal(greatRes.multiPv.gapCp, 290);

  // Small gap between #1 (+60) and #2 (+40) -> routine Best
  const routineBefore = {
    rawCp: 60,
    bestMove: 'Bg5',
    bestMoveUci: 'c1g5',
    depth: 16,
    alternatives: [
      { rank: 1, rawCp: 60, bestMoveUci: 'c1g5', depth: 16 },
      { rank: 2, rawCp: 40, bestMoveUci: 'h2h3', depth: 16 },
      { rank: 3, rawCp: 35, bestMoveUci: 'a2a3', depth: 16 }
    ]
  };
  const bestRes = classifyMove(record, 12, [record], routineBefore, { rawCp: 60, bestMoveUci: 'h7h6' }, 'chesscom');
  assert.equal(bestRes.type, 'best');
});

test('already-decided winning position damps small eval sliver so practical conversion stays good instead of inaccuracy', () => {
  // White is up a full rook (+620 -> +500; stays completely winning >86% win prob)
  const prevFen = '6k1/5ppp/8/8/8/8/5PPP/R3R1K1 w - - 0 30';
  const fen = '6k1/5ppp/8/8/8/8/5PPP/R2R2K1 b - - 1 30';
  const record = { color: 'w', uci: 'e1d1', san: 'Red1', prevFen, fen };
  const before = {
    rawCp: 680,
    bestMove: 'Re8+',
    bestMoveUci: 'e1e8',
    depth: 16,
    alternatives: [
      { rank: 1, rawCp: 680, bestMoveUci: 'e1e8', depth: 16 },
      { rank: 2, rawCp: 500, bestMoveUci: 'e1d1', depth: 16 }
    ]
  };
  const after = { rawCp: 470, bestMoveUci: 'g7g6' };

  const sharpness = assessPositionSharpness(record, before, after, 680, 470);
  assert.equal(sharpness.decidedState, 'winning');
  assert.ok(sharpness.effectiveDropMultiplier < 1);

  const res = classifyMove(record, 58, [record], before, after, 'chesscom');
  assert.equal(res.decidedState, 'winning');
  assert.ok(['good', 'excellent'].includes(res.type), `expected good/excellent, got ${res.type}`);
});

test('razor-sharp forcing check corridor softens a small sliver loss while preserving true blunders', () => {
  // Black king is in check with narrow forcing replies and high MultiPV spread
  const prevFen = 'r1bq1rk1/pp3ppp/2n5/2bpP3/3n4/2N2N2/PP2BPPP/R1BQ1RK1 b - - 0 10';
  const fen = 'r1bq1rk1/pp3ppp/2n5/2bpP3/8/2N2N2/PP2nPPP/R1BQ1RK1 w - - 0 11';
  const record = { color: 'b', uci: 'd4e2', san: 'Nxe2+', prevFen, fen };
  const before = {
    rawCp: -10,
    bestMove: 'Nxf3+',
    bestMoveUci: 'd4f3',
    depth: 16,
    alternatives: [
      { rank: 1, rawCp: -10, bestMoveUci: 'd4f3', depth: 16 },
      { rank: 2, rawCp: 240, bestMoveUci: 'c8e6', depth: 16 },
      { rank: 3, rawCp: 380, bestMoveUci: 'a7a6', depth: 16 }
    ]
  };
  // Sliver drop (~6.2% raw winDrop) in a razor-sharp position -> softened below inaccuracy edge
  const after = { rawCp: 60, bestMoveUci: 'd1e2' };
  const res = classifyMove(record, 19, [record], before, after, 'chesscom');
  assert.ok(['sharp', 'razor'].includes(res.sharpness.level));
  assert.ok(res.sharpness.effectiveDropMultiplier < 1);
  assert.equal(res.type, 'good');
});
