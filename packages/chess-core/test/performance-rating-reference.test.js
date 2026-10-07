const test = require('node:test');
const assert = require('node:assert/strict');
const { performanceRatingFromResult } = require('../src');

const REFERENCE_GAMES = [
  {
    result: '1-0',
    white: { rating: 1184, opponentRating: 1161 },
    black: { rating: 1161, opponentRating: 1184 },
    phaseLookup: { white: 1501, black: 991 }
  },
  {
    result: '0-1',
    white: { rating: 1145, opponentRating: 1139 },
    black: { rating: 1139, opponentRating: 1145 },
    phaseLookup: { white: 1333, black: 1446 }
  },
  {
    result: '1-0',
    white: { rating: 1155, opponentRating: 1152 },
    black: { rating: 1152, opponentRating: 1155 }
  },
  {
    result: '1-0',
    white: { rating: 1201, opponentRating: 1165 },
    black: { rating: 1165, opponentRating: 1201 }
  }
];

function meanAbsoluteError(predictions) {
  return predictions.reduce((sum, { actual, estimate }) => sum + Math.abs(actual - estimate), 0) / predictions.length;
}

test('FIDE single-game performance rating comparison on four references', () => {
  const performancePredictions = [];
  const comparablePerformancePredictions = [];
  const availablePhasePredictions = [];
  for (const game of REFERENCE_GAMES) {
    for (const color of ['white', 'black']) {
      const player = game[color];
      const performance = performanceRatingFromResult(player.opponentRating, game.result, color === 'white' ? 'w' : 'b');
      assert.ok(performance);
      performancePredictions.push({ actual: player.rating, estimate: performance.rating });
      if (game.phaseLookup?.[color] !== undefined) {
        comparablePerformancePredictions.push({ actual: player.rating, estimate: performance.rating });
        availablePhasePredictions.push({ actual: player.rating, estimate: game.phaseLookup[color] });
      }
    }
  }

  const performanceMae = meanAbsoluteError(performancePredictions);
  const comparablePerformanceMae = meanAbsoluteError(comparablePerformancePredictions);
  const phaseMae = meanAbsoluteError(availablePhasePredictions);
  assert.equal(performancePredictions.length, 8);
  assert.equal(availablePhasePredictions.length, 4);
  assert.equal(performanceMae, 786);
  assert.equal(comparablePerformanceMae, 791.5);
  assert.equal(phaseMae, 245.5);
  assert.ok(comparablePerformanceMae > phaseMae);
});
