'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  CLASSIFICATION_PROFILES,
  WINTRCHESS_CENTIPAWNS_GRADIENT,
  wintrchessPointLoss
} = require('../src/index.js');
const { profileLabel, resolveProfile, validateProfile } = require('../src/profiles.js');

// Past the book gate, so every assertion below exercises the error ladder.
const LATE = { ply: 30, centipawnLoss: 0 };

test('the lichess profile sits on the 10 / 20 / 30 win-probability bands', () => {
  const profile = resolveProfile('lichess');
  assert.equal(profile.metric, 'winDrop');
  assert.deepEqual({ ...profile.edges }, { inaccuracy: 10, mistake: 20, blunder: 30 });
  assert.equal(profileLabel({ ...LATE, winDrop: 9.9, top: false }, profile), 'good');
  assert.equal(profileLabel({ ...LATE, winDrop: 10, top: false }, profile), 'inaccuracy');
  assert.equal(profileLabel({ ...LATE, winDrop: 19.9, top: false }, profile), 'inaccuracy');
  assert.equal(profileLabel({ ...LATE, winDrop: 20, top: false }, profile), 'mistake');
  assert.equal(profileLabel({ ...LATE, winDrop: 30, top: false }, profile), 'blunder');
  assert.equal(profileLabel({ ...LATE, winDrop: 1, top: true }, profile), 'best');
});

test('the wintrchess profile sits on the 0.08 / 0.12 / 0.22 expected-point bands', () => {
  const profile = resolveProfile('wintrchess');
  assert.equal(profile.metric, 'expectedPoints');
  assert.deepEqual({ ...profile.edges }, { inaccuracy: 0.08, mistake: 0.12, blunder: 0.22 });
  assert.equal(profileLabel({ ...LATE, expectedPointLoss: 0.079, top: false }, profile), 'good');
  assert.equal(profileLabel({ ...LATE, expectedPointLoss: 0.08, top: false }, profile), 'inaccuracy');
  assert.equal(profileLabel({ ...LATE, expectedPointLoss: 0.12, top: false }, profile), 'mistake');
  assert.equal(profileLabel({ ...LATE, expectedPointLoss: 0.219, top: false }, profile), 'mistake');
  assert.equal(profileLabel({ ...LATE, expectedPointLoss: 0.22, top: false }, profile), 'blunder');
});

test('the wintrchess expected-point curve uses its own 0.0035 centipawn gradient', () => {
  assert.equal(WINTRCHESS_CENTIPAWNS_GRADIENT, 0.0035);
  // Published WintrChess cut points expressed as centipawn drops from an even
  // position: 80cp stays below the inaccuracy band, 110cp crosses it, 255cp
  // crosses mistake, and 400cp is a blunder in both schemes.
  assert.equal(wintrchessPointLoss(0, -80).toFixed(3), '0.070');
  assert.equal(wintrchessPointLoss(0, -110).toFixed(3), '0.095');
  assert.equal(wintrchessPointLoss(0, -255).toFixed(3), '0.209');
  assert.equal(wintrchessPointLoss(0, -400).toFixed(3), '0.302');
  assert.equal(wintrchessPointLoss(0, 40), 0, 'a gain is never a loss');
});

test('the new profiles are error-rung only and leave the other labels alone', () => {
  assert.deepEqual(Object.keys(CLASSIFICATION_PROFILES).sort(), ['chesscom', 'chessigma', 'lichess', 'wintrchess']);
  for (const name of ['lichess', 'wintrchess']) {
    assert.equal(CLASSIFICATION_PROFILES[name].errorsOnly, true);
    // The 0-ply book gate keeps profileLabel itself free of a book decision;
    // classifyMoveWithProfile hands book/only-move/miss/best to the default
    // ladder for these profiles anyway.
    assert.equal(CLASSIFICATION_PROFILES[name].book.maxPly, 0);
  }
});

test('a profile with an unknown metric is rejected', () => {
  assert.throws(
    () => validateProfile({ metric: 'centipawns', edges: { inaccuracy: 1, mistake: 2, blunder: 3 }, book: { maxPly: 10, maxCentipawnLoss: 20 } }, 'custom'),
    /unknown metric/
  );
});
