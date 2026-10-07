'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const { createRatingEstimator, prepareRatingNetInput } = require('../src/rating-estimator');

const clocked = (site, timeControl = '600+0', comments = ['[%clk 0:09:58]', '[%clk 0:09:57]']) =>
  `[Event "Estimator test"]\n[Site "${site}"]\n[TimeControl "${timeControl}"]\n\n1. e4 {${comments[0]}} e5 {${comments[1]}} *`;

test('formats post-move positions as 12 python-compatible piece planes and normalized clocks', () => {
  const input = prepareRatingNetInput(clocked('https://www.chess.com/game/live/123'));
  assert.equal(input.available, true);
  assert.equal(input.platform, 'chess.com');
  assert.equal(input.length, 2);
  assert.equal(input.positions.length, 100 * 12 * 8 * 8);
  assert.equal(input.clocks.length, 100);
  assert.equal(input.positions[36], 1); // White pawn on e4 after 1.e4.
  assert.equal(input.positions[396], 1); // Black pawn on e7.
  assert.equal(input.clocks[0], Math.fround((598 - 273) / 380));
  assert.equal(input.clocks[2], 0);
});

test('gates unsupported platforms, short controls, and incomplete clock sequences', () => {
  assert.match(prepareRatingNetInput(clocked('https://example.org/game')).reason, /Chess\.com or Lichess/);
  assert.match(prepareRatingNetInput(clocked('https://lichess.org/abc', '300+0')).reason, /at least 10 minutes/);
  assert.match(prepareRatingNetInput(clocked('https://www.chess.com/game/live/123', '600+0', ['[%clk 0:09:58]', ''])).reason, /every move/);
});

test('does not expose an estimate when the external model file is absent', async () => {
  const estimator = createRatingEstimator({ modelPath: path.join(os.tmpdir(), `missing-ratingnet-${process.pid}.onnx`) });
  assert.equal(await estimator.estimate(clocked('https://www.chess.com/game/live/123')), null);
});
