const test = require('node:test');
const assert = require('node:assert/strict');
const {
  RATING_PARAMS,
  eloExpectedPoints,
  baselineAccuracy,
  computeGameAccuracy,
  computeGameRating,
  chesscomGameAccuracy,
  chesscomEstimateGameRating
} = require('../src');

test('RATING_PARAMS exposes calibrated CAPS2 accuracy, baseline, and sigmoidal gameRating parameters', () => {
  assert.equal(RATING_PARAMS.model, 'caps2-geovol-tanh');
  assert.ok(RATING_PARAMS.accuracy.kBase > 0);
  assert.ok(RATING_PARAMS.baseline.fitSides >= 5000);
  assert.ok(RATING_PARAMS.gameRating.amp > 500);
  assert.equal(RATING_PARAMS.gameRating.roundStep, 50);
});

test('eloExpectedPoints is monotonic in centipawns and bounded in (0, 1)', () => {
  const neg = eloExpectedPoints(-300, 1200);
  const zero = eloExpectedPoints(0, 1200);
  const pos = eloExpectedPoints(300, 1200);
  assert.ok(neg > 0 && neg < 0.5);
  assert.ok(Math.abs(zero - 0.5) < 1e-12);
  assert.ok(pos > 0.5 && pos < 1);
  assert.ok(Math.abs((neg + pos) - 1) < 1e-12);
});

test('baselineAccuracy increases smoothly with Elo and differentiates time controls', () => {
  const rapid600 = baselineAccuracy(600, 'rapid');
  const rapid1200 = baselineAccuracy(1200, 'rapid');
  const rapid2000 = baselineAccuracy(2000, 'rapid');
  const rapid2500 = baselineAccuracy(2500, 'rapid');
  assert.ok(rapid600 < rapid1200 && rapid1200 < rapid2000 && rapid2000 < rapid2500);

  const bullet1600 = baselineAccuracy(1600, 'bullet');
  const rapid1600 = baselineAccuracy(1600, 'rapid');
  const daily1600 = baselineAccuracy(1600, 'daily');
  assert.ok(bullet1600 < rapid1600 && rapid1600 < daily1600);
});

test('computeGameAccuracy rewards clean play, penalizes blunders, handles empty games, and supports fastMode', () => {
  assert.equal(computeGameAccuracy([], 'w'), 100);

  const cleanRecords = [
    { color: 'w', uci: 'e2e4', classification: { beforeCp: 20, afterCp: 20, bestMoveUci: 'e2e4', type: 'book' } },
    { color: 'b', uci: 'e7e5', classification: { beforeCp: 20, afterCp: 20, bestMoveUci: 'e7e5', type: 'book' } },
    { color: 'w', uci: 'g1f3', classification: { beforeCp: 25, afterCp: 20, bestMoveUci: 'g1f3', type: 'best' } },
    { color: 'b', uci: 'b8c6', classification: { beforeCp: 20, afterCp: 22, bestMoveUci: 'b8c6', type: 'best' } }
  ];
  const roughRecords = [
    { color: 'w', uci: 'e2e4', classification: { beforeCp: 20, afterCp: -280, bestMoveUci: 'd2d4', type: 'blunder' } },
    { color: 'b', uci: 'e7e5', classification: { beforeCp: -280, afterCp: -280, bestMoveUci: 'e7e5', type: 'best' } },
    { color: 'w', uci: 'g1f3', classification: { beforeCp: -100, afterCp: -550, bestMoveUci: 'f1c4', type: 'blunder' } },
    { color: 'b', uci: 'b8c6', classification: { beforeCp: -550, afterCp: -550, bestMoveUci: 'b8c6', type: 'best' } }
  ];

  const cleanAcc = computeGameAccuracy(cleanRecords, 'w', { playerElo: 1200 });
  const roughAcc = computeGameAccuracy(roughRecords, 'w', { playerElo: 1200 });
  const fastAcc = computeGameAccuracy(roughRecords, 'w', { playerElo: 1200, fastMode: true });

  assert.equal(cleanAcc, 100);
  assert.ok(roughAcc < 55, `Expected roughAcc < 55, got ${roughAcc}`);
  assert.ok(fastAcc >= 0 && fastAcc <= 100);
  assert.equal(chesscomGameAccuracy(roughRecords, 'w'), roughAcc);
});

test('computeGameRating is monotonic in accuracy, respects outcome and clamps, and rounds to 50', () => {
  const high = computeGameRating({ accuracy: 92, playerElo: 1200, opponentElo: 1200, result: '1-0', color: 'w', timeClass: 'rapid' });
  const mid = computeGameRating({ accuracy: 75, playerElo: 1200, opponentElo: 1200, result: '1/2-1/2', color: 'w', timeClass: 'rapid' });
  const low = computeGameRating({ accuracy: 45, playerElo: 1200, opponentElo: 1200, result: '0-1', color: 'w', timeClass: 'rapid' });
  assert.ok(high > mid && mid > low);
  assert.equal(high % 50, 0);
  assert.equal(mid % 50, 0);
  assert.equal(low % 50, 0);
  assert.ok(low < 1000);
  assert.ok(high <= 1200 + 850);
  assert.ok(low >= 1200 - 850);

  // Higher-rated GM playing at GM baseline accuracy (~85%) stays near GM level instead of inflating to 3100+
  const gmBaseline = computeGameRating({ accuracy: 84.7, playerElo: 2500, opponentElo: 2500, result: '1/2-1/2', color: 'w', timeClass: 'rapid' });
  assert.ok(gmBaseline >= 2400 && gmBaseline <= 2750, `Expected GM baseline game rating near 2500, got ${gmBaseline}`);

  // Backward-compatible 6-arg wrapper matches computeGameRating
  assert.equal(
    chesscomEstimateGameRating(85, 72, '1200', '1200', '1-0', 'w'),
    computeGameRating({ accuracy: 85, playerElo: 1200, opponentElo: 1200, result: '1-0', color: 'w', timeClass: 'rapid' })
  );
});
