const test = require('node:test');
const assert = require('node:assert/strict');
const { reviewGame } = require('../src/review');
const { hasRatingModel } = require('../src/rating-estimator');
const { lichessGameAccuracy } = require('@openchesscoach/core');

const pgn = '[Event "Verification test"]\n\n1. e4 *';

test('review output includes result-based FIDE performance ratings', async () => {
  const ratedPgn = '[White "Player A"]\n[Black "Player B"]\n[WhiteElo "1200"]\n[BlackElo "1300"]\n[Result "1-0"]\n\n1. e4 e5 1-0';
  const analyze = async () => ({ rawCp: 0, bestMoveUci: 'a2a3', alternatives: [] });
  const review = await reviewGame(ratedPgn, 14, analyze);
  assert.deepEqual(review.summaries.w.performanceRating, {
    rating: 2100, opponentRating: 1300, score: 1, adjustment: 800
  });
  assert.deepEqual(review.summaries.b.performanceRating, {
    rating: 400, opponentRating: 1200, score: 0, adjustment: -800
  });
});

test('rejects PGNs that contain no playable moves', async () => {
  await assert.rejects(() => reviewGame('[Event "Empty"]\n\n*', 14, async () => ({})), /does not contain any playable moves/);
});

test('rechecks a preliminary mistake and flags a changed category as uncertain', async () => {
  const calls = [];
  const analyze = async (fen, depth) => {
    calls.push({ fen, depth });
    const isAfter = fen.includes(' b ');
    const rawCp = isAfter ? (depth === 14 ? -200 : -50) : 0;
    return { rawCp, bestMoveUci: 'd2d4', depth, engineName: 'Test Stockfish' };
  };

  const review = await reviewGame(pgn, 14, analyze);
  const record = review.records[0];

  assert.equal(record.classification.type, 'inaccuracy');
  assert.equal(record.verification.status, 'uncertain');
  assert.equal(record.verification.initialType, 'mistake');
  assert.equal(record.verification.confirmedType, 'inaccuracy');
  assert.equal(record.verification.initialLoss > record.verification.confirmedLoss, true);
  assert.equal(record.verification.depth, 18);
  assert.equal(review.analysisSettings.depth, 14);
  assert.equal(review.analysisSettings.verificationDepth, 18);
  assert.equal(review.analysisSettings.threads, 1);
  assert.equal(review.analysisSettings.hashMb, 256);
  assert.equal(review.analysisSettings.recheckedMoves, 1);
  assert.equal(review.analysisSettings.uncertainMoves, 1);
  assert.equal(calls.filter((call) => call.depth === 18).length, 2);
});

test('adds one calibrated game-level estimate and range when the model is installed', { skip: !hasRatingModel() }, async () => {
  const clockedPgn = '[Event "Clocked review"]\n[Site "https://www.chess.com/game/live/123"]\n[TimeControl "600+0"]\n\n1. e4 {[%clk 0:09:58]} e5 {[%clk 0:09:57]} *';
  const analyze = async (_fen, depth) => ({ rawCp: 0, bestMoveUci: 'a2a3', depth, engineName: 'Test engine' });
  const review = await reviewGame(clockedPgn, 14, analyze);
  assert.equal(review.estimatedGameLevel.available, true);
  assert.ok(review.estimatedGameLevel.range.min < review.estimatedGameLevel.rating);
  assert.ok(review.estimatedGameLevel.range.max > review.estimatedGameLevel.rating);
});

test('review summary exposes one Lichess-style accuracy value per side', async () => {
  const analyze = async (fen, depth) => ({
    rawCp: fen.includes(' b ') ? -250 : 0,
    bestMoveUci: 'e2e4', depth, engineName: 'Test engine'
  });
  const review = await reviewGame(pgn, 14, analyze);
  assert.equal(review.summaries.w.accuracy, lichessGameAccuracy(review.records, 'w'));
  assert.equal(review.summaries.b.accuracy, lichessGameAccuracy(review.records, 'b'));
  assert.equal(Object.hasOwn(review.summaries.w, 'cplAccuracy'), false);
  assert.equal(Object.hasOwn(review.summaries.b, 'cplAccuracy'), false);
});

test('rechecks candidate mistakes even when their category remains stable', async () => {
  const analyze = async (fen, depth) => ({
    rawCp: fen.includes(' b ') ? -220 : 0,
    bestMoveUci: 'd2d4',
    depth,
    engineName: 'Test Stockfish'
  });

  const review = await reviewGame(pgn, 14, analyze);
  assert.equal(review.records[0].verification.status, 'confirmed');
  assert.equal(review.records[0].verification.initialType, review.records[0].verification.confirmedType);
  assert.equal(review.analysisSettings.recheckedMoves, 1);
  assert.equal(review.analysisSettings.uncertainMoves, 0);
});
