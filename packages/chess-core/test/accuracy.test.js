const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ACCURACY_WINDOW_MAX,
  ACCURACY_WINDOW_MIN,
  MATE_CENTIPAWNS,
  accuracyWindowSize,
  gameAccuracy,
  mateCentipawns,
  moveAccuracy,
  winPercent
} = require('../src/accuracy');

test('winPercent maps centipawns into (0, 100) monotonically', () => {
  assert.equal(winPercent(0), 50);
  let previous = -Infinity;
  for (let cp = -1500; cp <= 1500; cp += 50) {
    const value = winPercent(cp);
    assert.ok(value > previous, `expected increasing win% at cp ${cp}`);
    assert.ok(value > 0 && value < 100, `expected bounded win% at cp ${cp}`);
    previous = value;
  }
  assert.ok(Math.abs(winPercent(100) - 59.10258971916129) < 1e-9);
  assert.ok(Math.abs(winPercent(300) - 75.11255009383484) < 1e-9);
  assert.ok(Math.abs(winPercent(1000) - 97.54474363414323) < 1e-9);
  assert.ok(Math.abs(winPercent(-100) - (100 - 59.10258971916129)) < 1e-9, 'expected symmetry around 50');
});

test('mate scores collapse to +/-10000 centipawns', () => {
  assert.equal(mateCentipawns(1), MATE_CENTIPAWNS);
  assert.equal(mateCentipawns(99), MATE_CENTIPAWNS, 'mate distance must not scale the magnitude');
  assert.equal(mateCentipawns(-3), -MATE_CENTIPAWNS);
  assert.equal(mateCentipawns(0), -MATE_CENTIPAWNS, '"mate 0" means the side to move is checkmated');
  assert.equal(winPercent({ mate: 1 }), winPercent(MATE_CENTIPAWNS));
  assert.equal(winPercent({ mate: -2 }), winPercent(-MATE_CENTIPAWNS));
  assert.equal(winPercent({ mate: 0 }), winPercent(-MATE_CENTIPAWNS));
  assert.ok(Math.abs(winPercent(MATE_CENTIPAWNS) - 100) < 1e-9);
  const lost = winPercent(-MATE_CENTIPAWNS);
  assert.ok(lost >= 0 && lost < 1e-9);
  // The app's engine normalization maps mate-in-1 to 9900 cp; the sigmoid is
  // saturated there, so both conventions yield the same win percent.
  assert.ok(Math.abs(winPercent(9900) - winPercent(MATE_CENTIPAWNS)) < 1e-9);
});

test('moveAccuracy follows the documented decay curve', () => {
  const still = moveAccuracy(50, 50);
  assert.ok(still > 99.99 && still <= 100, 'no-loss moves sit just under 100 (103.1668 - 3.1669 = 99.9999)');
  assert.ok(Math.abs(still - 99.9999) < 1e-6);
  assert.ok(Math.abs(moveAccuracy(60, 50) - 63.582619307109724) < 1e-9);
  const thirty = moveAccuracy(50, 20);
  assert.ok(Math.abs(thirty - 24.775551619983403) < 1e-9);
  assert.ok(thirty < 25, 'a 30-point Win% drop must score low');
  assert.equal(moveAccuracy(40, 60), 100, 'improvements are clamped consistently, not special-cased');
  assert.equal(moveAccuracy(70, 70), still, 'accuracy depends only on the Win% drop');
});

test('the same blunder scores identically for White and Black', () => {
  // White-oriented engine scores around one White blunder: +300 -> +100.
  // The identical blunder by Black reads White-oriented as -300 -> -100; the
  // documented convention flips the sign for the Black mover.
  const toMoverCp = (whiteCp, color) => (color === 'b' ? -whiteCp : whiteCp);
  const whiteMove = { winBefore: winPercent(toMoverCp(300, 'w')), winAfter: winPercent(toMoverCp(100, 'w')) };
  const blackMove = { winBefore: winPercent(toMoverCp(-300, 'b')), winAfter: winPercent(toMoverCp(-100, 'b')) };
  assert.equal(blackMove.winBefore, whiteMove.winBefore, 'the sign flip restores the mover perspective');
  assert.equal(blackMove.winAfter, whiteMove.winAfter);
  assert.equal(moveAccuracy(blackMove.winBefore, blackMove.winAfter), moveAccuracy(whiteMove.winBefore, whiteMove.winAfter));
  assert.equal(gameAccuracy([blackMove]), gameAccuracy([whiteMove]));
});

test('window size clamps floor(moves / 10) into [2, 8]', () => {
  assert.equal(ACCURACY_WINDOW_MIN, 2);
  assert.equal(ACCURACY_WINDOW_MAX, 8);
  for (const moves of [0, 1, 5, 10, 19, 20, 29]) assert.equal(accuracyWindowSize(moves), 2, `expected 2 for ${moves} moves`);
  assert.equal(accuracyWindowSize(30), 3);
  assert.equal(accuracyWindowSize(50), 5);
  assert.equal(accuracyWindowSize(79), 7);
  for (const moves of [80, 100, 500]) assert.equal(accuracyWindowSize(moves), 8, `expected 8 for ${moves} moves`);
});

test('games shorter than four moves still produce sane accuracies', () => {
  assert.equal(gameAccuracy([]), 100, 'a side with no analyzed moves is not penalized');
  const single = [{ winBefore: 60, winAfter: 50 }];
  assert.equal(gameAccuracy(single), moveAccuracy(60, 50), 'one move: weighted mean and harmonic mean both reduce to it');
  const two = [{ winBefore: 60, winAfter: 50 }, { winBefore: 50, winAfter: 50 }];
  const twoAccuracies = [moveAccuracy(60, 50), moveAccuracy(50, 50)];
  const twoResult = gameAccuracy(two);
  assert.ok(Number.isFinite(twoResult) && twoResult >= 0 && twoResult <= 100);
  assert.ok(twoResult >= Math.min(...twoAccuracies) && twoResult <= Math.max(...twoAccuracies));
  const three = [...two, { winBefore: 70, winAfter: 60 }];
  const threeAccuracies = [...twoAccuracies, moveAccuracy(70, 60)];
  const threeResult = gameAccuracy(three);
  assert.ok(Number.isFinite(threeResult) && threeResult >= 0 && threeResult <= 100);
  assert.ok(threeResult >= Math.min(...threeAccuracies) && threeResult <= Math.max(...threeAccuracies));
});

test('uniform games reduce to the single-move accuracy', () => {
  const dropping = Array.from({ length: 5 }, () => ({ winBefore: 60, winAfter: 50 }));
  assert.ok(Math.abs(gameAccuracy(dropping) - moveAccuracy(60, 50)) < 1e-9);
  const flat = Array.from({ length: 4 }, () => ({ winBefore: 50, winAfter: 50 }));
  assert.ok(Math.abs(gameAccuracy(flat) - moveAccuracy(50, 50)) < 1e-9, 'flat windows floor at the minimum volatility weight');
});

test('a catastrophic swing is weighted by window volatility and zeroed by the harmonic mean', () => {
  assert.equal(moveAccuracy(100, 0), 0, 'a full Win% collapse scores zero');
  const moves = [{ winBefore: 100, winAfter: 0 }, { winBefore: 50, winAfter: 50 }, { winBefore: 50, winAfter: 50 }];
  // Window (W=2) ending at the collapse has volatility 50, the quiet windows
  // floor at 0.5: weighted mean ~ 99.9999 / 51 ~= 1.96, harmonic mean 0.
  const result = gameAccuracy(moves);
  assert.ok(result > 0 && result < 2, `expected a volatility-suppressed result, got ${result}`);
  assert.equal(gameAccuracy(Array.from({ length: 3 }, () => ({ winBefore: 100, winAfter: 0 }))), 0);
});

test('gameAccuracy stays within 0..100 and does not mutate its input', () => {
  const moves = [{ winBefore: 60, winAfter: 50 }, { winBefore: 100, winAfter: 0 }, { winBefore: 20, winAfter: 90 }];
  const snapshot = JSON.stringify(moves);
  const result = gameAccuracy(moves);
  assert.ok(Number.isFinite(result) && result >= 0 && result <= 100);
  assert.equal(JSON.stringify(moves), snapshot);
});

test('non-finite inputs are rejected or skipped', () => {
  assert.ok(Number.isNaN(winPercent(Number.NaN)));
  assert.ok(Number.isNaN(winPercent(undefined)));
  assert.ok(Number.isNaN(winPercent({ mate: 'soon' })));
  assert.ok(Number.isNaN(moveAccuracy(50, Number.NaN)));
  assert.equal(gameAccuracy([{ winBefore: Number.NaN, winAfter: 50 }, { winBefore: 60, winAfter: 50 }]), moveAccuracy(60, 50));
});
