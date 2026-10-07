'use strict';

const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');
const ort = require('onnxruntime-node');
const { DEFAULT_MODEL_PATH, MAX_PLIES, prepareRatingNetInput } = require('../src/rating-estimator');

const corpusPath = process.env.RATING_PARITY_DATA_PATH || 'C:/Base/chess-data/ratingnet-parity50.json';
const modelPath = process.env.RATING_MODEL_PATH || DEFAULT_MODEL_PATH;
const canRun = fs.existsSync(corpusPath) && fs.existsSync(modelPath);

test('JS formatting and ONNX outputs match Python-built inputs on 50 games', { skip: !canRun }, async () => {
  const corpus = JSON.parse(fs.readFileSync(corpusPath, 'utf8'));
  assert.equal(corpus.games.length, 50);
  const session = await ort.InferenceSession.create(modelPath, { executionProviders: ['cpu'] });
  let maxAbsDiff = 0;
  for (const game of corpus.games) {
    const formatted = prepareRatingNetInput(game.pgn);
    assert.equal(formatted.available, true);
    const result = await session.run({
      positions: new ort.Tensor('float32', formatted.positions, [1, MAX_PLIES, 12, 8, 8]),
      clocks: new ort.Tensor('float32', formatted.clocks, [1, MAX_PLIES]),
      lengths: new ort.Tensor('int64', BigInt64Array.of(BigInt(formatted.length)), [1])
    });
    for (let side = 0; side < 2; side += 1) {
      maxAbsDiff = Math.max(maxAbsDiff, Math.abs(Number(result.ratings.data[side]) - game.expected[side]));
    }
  }
  assert.ok(maxAbsDiff <= 0.01, `Maximum prediction difference was ${maxAbsDiff.toFixed(4)} Elo`);
});
