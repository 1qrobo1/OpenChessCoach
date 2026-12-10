const test = require('node:test');
const assert = require('node:assert/strict');
const { CLASSIFICATION_THRESHOLDS, classifyMove, cplMoveAccuracy, estimateGameRating, expectedScore, getGameLevelCalibration, interpolateGameLevel, isBookMove, isRapidTimeControl, lichessGameAccuracy, lichessMoveAccuracy, moveAccuracy, normalizeScoreToWhite, performanceRatingFromResult, replayPgn, shouldRecheckMove, summarizeAccuracy, summarizeCplAccuracy } = require('../src');

test('replays sequential FEN transitions', () => {
  const game = replayPgn('1. e4 e5 2. Nf3 Nc6');
  assert.equal(game.records.length, 4);
  assert.equal(game.records[0].fen, game.records[1].prevFen);
  assert.equal(game.records[2].prevFen.includes(' w '), true);
});

test('skips Lichess clock and evaluation brace comments', () => {
  const pgn = '[Event "Annotated game"]\n[White "Player {one}"]\n\n1. e4 {[%clk 0:09:58]} e5 {[%eval 0.3]} 2. Nf3 {comment} Nc6 *';
  const game = replayPgn(pgn);
  assert.equal(game.headers.White, 'Player {one}');
  assert.deepEqual(game.records.map((record) => record.san), ['e4', 'e5', 'Nf3', 'Nc6']);
});

test('replays PGNs from their declared custom FEN', () => {
  const pgn = '[Event "Custom start"]\n[SetUp "1"]\n[FEN "4k3/8/8/8/8/8/8/4K2R w - - 0 23"]\n\n23. Rh2 *';
  const game = replayPgn(pgn);
  assert.equal(game.records.length, 1);
  assert.equal(game.records[0].moveNumber, 23);
  assert.equal(game.records[0].prevFen, '4k3/8/8/8/8/8/8/4K2R w - - 0 23');
  assert.equal(game.records[0].fen, game.finalFen);
});

test('calculates FIDE-table single-game performance ratings from result and opponent Elo', () => {
  assert.deepEqual(performanceRatingFromResult(1161, '1-0', 'w'), {
    rating: 1961, opponentRating: 1161, score: 1, adjustment: 800
  });
  assert.deepEqual(performanceRatingFromResult(1184, '1-0', 'b'), {
    rating: 384, opponentRating: 1184, score: 0, adjustment: -800
  });
  assert.deepEqual(performanceRatingFromResult(1145, '0-1', 'b'), {
    rating: 1945, opponentRating: 1145, score: 1, adjustment: 800
  });
  assert.deepEqual(performanceRatingFromResult(1300, '1/2-1/2', 'w'), {
    rating: 1300, opponentRating: 1300, score: 0.5, adjustment: 0
  });
  assert.equal(performanceRatingFromResult(1300, '*', 'w'), null);
  assert.equal(performanceRatingFromResult('?', '1-0', 'w'), null);
});

test('identifies rapid archive time controls from PGN TimeControl values', () => {
  assert.equal(isRapidTimeControl('600+0'), true);
  assert.equal(isRapidTimeControl('300+3'), false);
  assert.equal(isRapidTimeControl('1200+10'), false);
  assert.equal(isRapidTimeControl('-'), false);
});

test('uses the moving side perspective', () => {
  assert.equal(expectedScore(400, 'w') > 0.8, true);
  assert.equal(expectedScore(-400, 'b') > 0.8, true);
});

test('does not call castling book', () => {
  const records = [{ san: 'e4' }, { san: 'e5' }, { san: 'Nf3' }, { san: 'Nc6' }, { san: 'Bc4' }, { san: 'Bc5' }, { san: 'O-O' }];
  assert.equal(isBookMove(records, 6, 0), false);
});

test('recognizes the London pawn-pyramid setup', () => {
  const game = replayPgn('1. d4 d5 2. Nf3 Nf6 3. Bf4 e6 4. e3 c5 5. c3');
  assert.equal(game.records.length, 9);
  assert.equal(isBookMove(game.records, 8, 0), true);
});

test('normalizes mate and numeric scores to white perspective', () => {
  const blackToMove = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1';
  assert.equal(normalizeScoreToWhite({ score: '+1.5' }, blackToMove), -150);
  assert.equal(normalizeScoreToWhite({ score: '#M2' }, '8/8/8/8/8/8/4k3/4K2R w K - 0 1'), 9800);
  assert.equal(normalizeScoreToWhite({ score: '-M1' }, '8/8/8/8/8/8/4k3/4K2R w K - 0 1'), -9900);
});

test('legacy win-chance accuracy remains available but classification uses Lichess move accuracy', () => {
  assert.equal(moveAccuracy(0), 100);
  assert.equal(moveAccuracy(100) < 1, true);
  const record = { color: 'w', uci: 'e2e4', san: 'e4', prevFen: 'start w', fen: 'after b' };
  const classification = classifyMove(record, 0, [record], { rawCp: 120, bestMoveUci: 'e2e4' }, { rawCp: -80 });
  assert.equal(classification.centipawnLoss, 200);
  assert.equal(classification.accuracy, lichessMoveAccuracy(classification.winDrop));
  assert.equal(Object.hasOwn(classification, 'cplAccuracy'), false);
  const mate = { ...record, san: 'Qxf7#' };
  const mateClassification = classifyMove(mate, 0, [mate], { rawCp: 9800 }, { rawCp: 10000 });
  assert.equal(mateClassification.accuracy, 100);
});

test('maps per-move CPL to a bounded Lichess-style accuracy score', () => {
  assert.equal(cplMoveAccuracy(0), 100);
  assert.equal(cplMoveAccuracy(-5), 100);
  assert.ok(cplMoveAccuracy(20) > 90);
  assert.ok(cplMoveAccuracy(200) > 35 && cplMoveAccuracy(200) < 50);
  assert.ok(cplMoveAccuracy(1000) < 15);
  assert.ok(cplMoveAccuracy(20) > cplMoveAccuracy(200));

  const record = { color: 'w', uci: 'e2e4', san: 'e4', prevFen: 'start w', fen: 'after b' };
  const classification = classifyMove(record, 0, [record], { rawCp: 120, bestMoveUci: 'e2e4' }, { rawCp: -80 });
  assert.equal(Object.hasOwn(classification, 'cplAccuracy'), false);
});

test('averages CPL move accuracy while excluding book moves', () => {
  assert.equal(summarizeCplAccuracy([]), 100);
  assert.equal(summarizeCplAccuracy([
    { type: 'best', cplAccuracy: 100 },
    { type: 'good', cplAccuracy: 80 },
    { type: 'book', cplAccuracy: 0 }
  ]), 90);
});

test('caps mate-scale centipawn loss at the same limit in either direction', () => {
  const whiteMate = { color: 'w', uci: 'g6f7', san: 'Qxf7#', prevFen: 'position w', fen: 'checkmate b' };
  const whiteMateLoss = classifyMove(whiteMate, 20, [whiteMate], { rawCp: 9900, bestMoveUci: 'g6f7' }, { rawCp: 0 }).centipawnLoss;
  assert.equal(whiteMateLoss, 1000);

  const blackMated = { color: 'b', uci: 'd8d7', san: 'Qd7', prevFen: 'position b', fen: 'mate for white' };
  const blackMateLoss = classifyMove(blackMated, 20, [blackMated], { rawCp: 0, bestMoveUci: 'd8d6' }, { rawCp: 9900 }).centipawnLoss;
  assert.equal(blackMateLoss, 1000);

  const ordinaryLoss = { ...whiteMate, san: 'Qf7', uci: 'g6f7' };
  assert.equal(classifyMove(ordinaryLoss, 20, [ordinaryLoss], { rawCp: 900, bestMoveUci: 'a2a3' }, { rawCp: 250 }).centipawnLoss, 650);
});

test('an opponent error alone does not make a move great', () => {
  const record = { color: 'w', uci: 'e2e4', san: 'Bxc4', prevFen: 'position w', fen: 'position b' };
  const before = { rawCp: 100, bestMoveUci: 'e2e4' };
  const after = { rawCp: 100 };
  assert.equal(classifyMove(record, 0, [record], before, after).type, 'best');
  const history = [{ san: 'Rc4', classification: { type: 'blunder' } }, record];
  assert.equal(classifyMove(record, 1, history, before, after).type, 'best');
  const alternative = { ...record, uci: 'd2d4' };
  assert.equal(classifyMove(alternative, 1, [...history.slice(0, 1), alternative], before, after).type, 'excellent');
});

test('classifies large missed-win and missed-defense losses as blunders', () => {
  const missedWin = { color: 'w', uci: 'e2e4', san: 'Rxg6+', prevFen: 'position w', fen: 'position b' };
  assert.equal(classifyMove(missedWin, 0, [missedWin], { rawCp: 10000, bestMoveUci: 'd2d4' }, { rawCp: 1659 }).type, 'blunder');
  const missedDefense = { color: 'b', uci: 'd7d8', san: 'Qd8', prevFen: 'position b', fen: 'position w' };
  assert.equal(classifyMove(missedDefense, 0, [missedDefense], { rawCp: 1500, bestMoveUci: 'd7g7' }, { rawCp: 9500 }).type, 'blunder');
});

test('classifies moves using the shared centipawn thresholds', () => {
  assert.deepEqual(CLASSIFICATION_THRESHOLDS, {
    bookMaxPly: 10,
    bookMaxCentipawnLoss: 20,
    excellentCentipawnLoss: 10,
    goodCentipawnLoss: 30,
    inaccuracyCentipawnLoss: 100,
    mistakeCentipawnLoss: 250,
    blunderWinningPositionCp: 200,
    blunderAfterMoveCp: 50,
    blunderMaterialLossCp: 100,
    onlyMoveAlternativeGapCp: 100,
    greatAlternativeGapCp: 50,
    criticalPositionCp: 250,
    missWinPercentBefore: 0.95,
    missWinPercentAfter: 0.60,
    brilliant: {
      minimumSacrificeCp: 100,
      maxWinProbabilityGap: 0.05,
      maxCentipawnLoss: 60,
      maxWinPercentBefore: 0.90,
      minWinPercentAfter: 0.70,
      maxPerGame: 2,
      minMultiPvLines: 2,
      maxCaptureSequencePlies: 8
    },
    stability: {
      onlyMoveCentipawnTolerance: 30,
      brilliantRequiresTwoDepthConfirmation: true
    }
  });
  const record = { color: 'w', uci: 'a2a3', san: 'a3', prevFen: 'position w', fen: 'position b' };
  const classifyLoss = (centipawnLoss) => classifyMove(record, 20, [record], {
    rawCp: -300, bestMoveUci: 'h2h3'
  }, { rawCp: -300 - centipawnLoss }).type;
  assert.equal(classifyLoss(10), 'excellent');
  assert.equal(classifyLoss(30), 'good');
  assert.equal(classifyLoss(100), 'inaccuracy');
  assert.equal(classifyLoss(250), 'mistake');
  assert.equal(classifyLoss(251), 'blunder');
});

test('only-move requires a zero-CPL top move as well as a decisive alternatives gap', () => {
  const record = { color: 'w', uci: 'd2d4', san: 'd4', prevFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', fen: 'position b' };
  const before = {
    rawCp: 300,
    bestMoveUci: 'd2d4',
    alternatives: [
      { rank: 1, rawCp: 300, bestMoveUci: 'd2d4' },
      { rank: 2, rawCp: 180, bestMoveUci: 'e2e4' },
      { rank: 3, rawCp: 150, bestMoveUci: 'c2c4' }
    ]
  };
  assert.equal(classifyMove(record, 12, [record], before, { rawCp: 300 }).type, 'only-move');
  assert.equal(classifyMove(record, 12, [record], before, { rawCp: 261 }).type, 'best');
  const adjacentAlternatives = {
    ...before,
    alternatives: [before.alternatives[0], { rank: 2, rawCp: 230, bestMoveUci: 'e2e4' }, { rank: 3, rawCp: 220, bestMoveUci: 'c2c4' }]
  };
  assert.equal(classifyMove(record, 12, [record], adjacentAlternatives, { rawCp: 300 }).type, 'great');
});

test('selects severe and near-boundary moves for deeper verification', () => {
  assert.equal(shouldRecheckMove({ type: 'blunder', loss: 0.4 }), true);
  assert.equal(shouldRecheckMove({ type: 'good', loss: 0.051 }), true);
  assert.equal(shouldRecheckMove({ type: 'good', loss: 0.04 }), true);
  assert.equal(shouldRecheckMove({ type: 'best', loss: 0.005, centipawnLoss: 0 }), false);
  assert.equal(shouldRecheckMove({ type: 'good', loss: 0.03, centipawnLoss: 180 }), true);
});

test('Lichess move accuracy uses win-chance percentage-point losses', () => {
  const cases = [[5, 80.82], [10, 64.58], [20, 41.02], [40, 15.91]];
  for (const [loss, expected] of cases) assert.ok(Math.abs(lichessMoveAccuracy(loss) - expected) < 0.02);
  assert.ok(Math.abs(lichessMoveAccuracy(20, { uncertaintyBonus: false }) - 40.02) < 0.02);
  assert.equal(lichessMoveAccuracy(0), 100);
});

test('Lichess game accuracy handles short, perfect, and single-blunder games', () => {
  assert.equal(lichessGameAccuracy([], 'w'), 100);
  const short = [
    { color: 'w', beforeCp: 0, afterCp: -250 },
    { color: 'b', beforeCp: -250, afterCp: -200 }
  ];
  assert.equal(Number.isFinite(lichessGameAccuracy(short, 'w')), true);
  assert.equal(lichessGameAccuracy(short, 'b') < 100, true);
  assert.equal(lichessGameAccuracy(short, 'x'), 100);

  const perfect = [
    { color: 'w', beforeCp: 150, afterCp: 150 },
    { color: 'b', beforeCp: 150, afterCp: 150 },
    { color: 'w', beforeCp: -300, afterCp: -300 }
  ];
  assert.equal(lichessGameAccuracy(perfect, 'w'), 100);
  assert.equal(lichessGameAccuracy(perfect, 'b'), 100);

  const cpAtTenWinPercent = Math.log(0.1 / 0.9) / 0.00368208;
  const blunder = [{ color: 'w', beforeCp: 0, afterCp: cpAtTenWinPercent }];
  assert.ok(Math.abs(lichessGameAccuracy(blunder, 'w') - lichessMoveAccuracy(40)) < 0.1);
  assert.equal(lichessGameAccuracy([{ ...blunder[0], book: true }], 'w', { excludeBookMoves: true }), 100);
});

test('legacy game accuracy uses a power mean but limits one decisive swing', () => {
  assert.equal(summarizeAccuracy([]), 100);
  assert.equal(summarizeAccuracy([{ accuracy: 100 }, { accuracy: 100 }]), 100);
  assert.equal(summarizeAccuracy([{ accuracy: 100 }, { accuracy: 20 }]) < 60, true);
  const game = Array.from({ length: 30 }, () => ({ accuracy: 90, loss: 0 }));
  game[0] = { accuracy: 0, loss: 0.98 };
  assert.equal(summarizeAccuracy(game) > 80, true);
});

test('interpolates calibrated game levels and resolves platform-specific curves', () => {
  const curve = { knots: [{ input: 1000, estimate: 800 }, { input: 2000, estimate: 1800 }] };
  assert.equal(interpolateGameLevel(1500, curve), 1300);
  assert.equal(interpolateGameLevel(500, curve), 800);
  assert.equal(interpolateGameLevel(2500, curve), 1800);
  assert.equal(interpolateGameLevel(Number.NaN, curve), null);
  assert.equal(getGameLevelCalibration('chess.com').knots.length, 12);
  assert.equal(getGameLevelCalibration('lichess').knots.length, 12);
  assert.equal(getGameLevelCalibration('unknown'), null);
});

test('estimates game Elo from both accuracies and player ratings', () => {
  assert.equal(estimateGameRating(82.1, 83.7, 1220, 1205), 1700);
  assert.equal(estimateGameRating(83.7, 82.1, 1205, 1220), 1800);
  assert.equal(estimateGameRating(80.7, 84.7, 1220, 1205), 1700);
  assert.equal(estimateGameRating(84.7, 80.7, 1205, 1220), 1800);
  assert.equal(estimateGameRating(97.2, 83.2, 1218, 1203), 2000);
  assert.equal(estimateGameRating(83.2, 97.2, 1203, 1218), 1800);
  assert.equal(estimateGameRating(96.8, 89.9, 1218, 1203), 2000);
  assert.equal(estimateGameRating(89.9, 96.8, 1203, 1218), 1800);
});
