const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Chess } = require('chess.js');
const { decodeSheet, ScoresheetError } = require('../src/index');
const { prng, randomGame, corruptedSheet } = require('../scripts/synthetic-sheet');

const SEED = 4242;
const CASES = 2000;

// Replays a complete decoded line from the start and reports whether every ply is legal.
function replaysLegally(plies) {
  const game = new Chess();
  return plies.every((ply) => {
    try {
      return game.move(ply.san) !== null;
    } catch {
      return false;
    }
  });
}

test(`decoder never throws and never returns an illegal game (${CASES} seeded cases)`, () => {
  const random = prng(SEED);
  for (let c = 0; c < CASES; c += 1) {
    const plies = 4 + Math.floor(random() * 60);
    const line = randomGame(plies, random);
    const rate = [0, 0.05, 0.15, 0.3, 0.6][c % 5];
    const { sheet } = corruptedSheet(line, rate, random);
    let decoded;
    try {
      decoded = decodeSheet(sheet);
    } catch (error) {
      assert.fail(`case ${c} (seed ${SEED}) threw: ${error.message}`);
    }
    if (decoded.status === 'complete') {
      assert.ok(replaysLegally(decoded.plies), `case ${c} (seed ${SEED}) returned an illegal game`);
    }
  }
});

test('garbage readings either decode or raise the typed ScoresheetError', () => {
  const random = prng(SEED + 1);
  const junk = ['', 'O-O-O-O', 'e9', '??', 'Qxx', '0-0', 'Kh9', '1.e4', '  '];
  for (let c = 0; c < 500; c += 1) {
    const line = randomGame(10 + Math.floor(random() * 20), random);
    const cells = line.map((san, index) => ({
      index,
      readings: [{ san: junk[Math.floor(random() * junk.length)] }, { san }],
    }));
    try {
      decodeSheet({ startFen: null, cells });
    } catch (error) {
      assert.ok(error instanceof ScoresheetError, `junk case ${c} threw an untyped error: ${error.message}`);
    }
  }
});
