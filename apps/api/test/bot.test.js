const test = require('node:test');
const assert = require('node:assert/strict');
const { PERSONAS, chooseCandidate } = require('../src/bot');

test('Looter move selection excludes catastrophic alternatives', () => {
  const values = [0, 0.999];
  const candidates = [
    { uci: 'e2e4', scoreCp: 0 },
    { uci: 'd2d4', scoreCp: -100 },
    { uci: 'g2g4', scoreCp: -1300 }
  ];
  const selection = chooseCandidate(candidates, 'looter', () => values.shift() ?? 0.999);

  assert.equal(selection.controlledMistake, true);
  assert.ok(selection.candidate.lossCp <= PERSONAS.looter.maxMistakeLossCp);
  assert.notEqual(selection.candidate.uci, 'g2g4');
});
