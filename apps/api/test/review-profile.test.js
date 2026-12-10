'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { replayPgn } = require('@openchesscoach/core');
const { reviewGame } = require('../src/review');
const { app } = require('../src/server');

// One non-book position loses ~6.2 win% points on move 1: above the chesscom
// inaccuracy edge (5.9) and below the chessigma one (7), so the two profiles must disagree.
const PGN = '[Event "Profile test"]\n\n1. Na3 h5 2. Rb1 *';

function profileAwareAnalyze() {
  const game = replayPgn(PGN);
  const valueByFen = new Map();
  game.records.forEach((record, index) => {
    if (!valueByFen.has(record.prevFen)) valueByFen.set(record.prevFen, 0);
    valueByFen.set(record.fen, index % 2 === 0 ? -68 : 0);
  });
  const bestByFen = new Map(game.records.map((record) => [record.prevFen, record.uci]));
  return async (fen, depth) => {
    const rawCp = valueByFen.has(fen) ? valueByFen.get(fen) : 0;
    return {
      rawCp,
      score: String(rawCp / 100),
      bestMoveUci: bestByFen.get(fen) || 'a2a3',
      bestMove: 'x',
      alternatives: [],
      depth,
      engineName: 'MockFish'
    };
  };
}

test('default review records classifierProfile "none" and keeps the default labels', async () => {
  const review = await reviewGame(PGN, 14, profileAwareAnalyze());
  assert.equal(review.analysisSettings.classifierProfile, 'none');
  // Default classifier: the played move is the mock's top move, so the
  // top-move branch returns best before its centipawn ladder is consulted.
  assert.equal(review.records[0].classification.type, 'best');
  assert.equal(review.records[0].classification.profile, undefined);
  const explicit = await reviewGame(PGN, 14, profileAwareAnalyze(), { classifierProfile: 'none' });
  assert.deepEqual(
    explicit.records.map((record) => record.classification.type),
    review.records.map((record) => record.classification.type)
  );
});

test('chesscom profile labels the 5-point drop as an inaccuracy and records the profile', async () => {
  const review = await reviewGame(PGN, 14, profileAwareAnalyze(), { classifierProfile: 'chesscom' });
  assert.equal(review.analysisSettings.classifierProfile, 'chesscom');
  assert.equal(review.records[0].classification.type, 'inaccuracy');
  assert.equal(review.records[0].classification.profile, 'chesscom');
});

test('chessigma profile leaves the same 5-point drop outside its error band', async () => {
  const review = await reviewGame(PGN, 14, profileAwareAnalyze(), { classifierProfile: 'chessigma' });
  assert.equal(review.analysisSettings.classifierProfile, 'chessigma');
  assert.notEqual(review.records[0].classification.type, 'inaccuracy');
  assert.equal(review.records[0].classification.profile, 'chessigma');
});

test('api rejects an unknown classifierProfile before any engine work', async () => {
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  try {
    const address = server.address();
    const response = await fetch(`http://127.0.0.1:${address.port}/api/review`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pgn: PGN, classifierProfile: 'stockfish' })
    });
    assert.equal(response.status, 400);
    const body = await response.json();
    assert.match(body.error, /classifierProfile must be one of/);
  } finally {
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('reviewGame short-circuits terminal checkmate positions without invoking the engine', async () => {
  const FOOLS_MATE = '[Event "Mate test"]\n\n1. f3 e5 2. g4 Qh4# 0-1';
  const analyzedFens = [];
  const review = await reviewGame(FOOLS_MATE, 12, async (fen, depth) => {
    analyzedFens.push(fen);
    return {
      rawCp: 0,
      score: '0.00',
      bestMoveUci: 'd8h4',
      bestMove: 'Qh4#',
      alternatives: [{ bestMoveUci: 'd8h4', rawCp: -9900 }, { bestMoveUci: 'd7d5', rawCp: 0 }],
      depth,
      engineName: 'MockFish'
    };
  }, { classifierProfile: 'chesscom' });

  const lastRecord = review.records[review.records.length - 1];
  assert.equal(analyzedFens.includes(lastRecord.fen), false, 'terminal checkmate FEN should not be sent to engine');
  assert.equal(lastRecord.engineAfter.engineName, 'Terminal');
  assert.equal(lastRecord.engineAfter.rawCp, -10000);
  assert.equal(lastRecord.classification.type, 'best');
});

test('chesscom profile summary uses chesscomGameAccuracy and 50-point chesscomEstimateGameRating', async () => {
  const RATED_PGN = '[Event "Rated"]\n[WhiteElo "1200"]\n[BlackElo "1200"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1-0';
  const { chesscomGameAccuracy, chesscomEstimateGameRating } = require('@openchesscoach/core');
  const game = replayPgn(RATED_PGN);
  const bestByFen = new Map(game.records.map((record) => [record.prevFen, record.uci]));
  const review = await reviewGame(RATED_PGN, 12, async (fen, depth) => ({
    rawCp: 20,
    score: '0.20',
    bestMoveUci: bestByFen.get(fen) || 'a2a3',
    bestMove: 'x',
    alternatives: [],
    depth,
    engineName: 'MockFish'
  }), { classifierProfile: 'chesscom' });

  const expectedWhiteAcc = chesscomGameAccuracy(review.records, 'w');
  const expectedBlackAcc = chesscomGameAccuracy(review.records, 'b');
  assert.equal(review.summaries.w.accuracy, expectedWhiteAcc);
  assert.equal(review.summaries.b.accuracy, expectedBlackAcc);
  assert.equal(
    review.summaries.w.gameRating,
    chesscomEstimateGameRating(expectedWhiteAcc, expectedBlackAcc, '1200', '1200', '1-0', 'w')
  );
  assert.equal(review.summaries.w.gameRating % 50, 0);
  assert.equal(review.summaries.b.gameRating % 50, 0);
  assert.equal(review.analysisSettings.ratingAdaptive, true);
  assert.equal(review.records[0].playerElo, 1200);
  assert.equal(review.records[1].playerElo, 1200);
  assert.equal(review.records[0].classification.ratingPolicy?.tier, 'club');
});



