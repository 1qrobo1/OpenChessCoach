const test = require('node:test');
const assert = require('node:assert/strict');
const { PERSONAS, chooseCandidate, selectBotMove } = require('../src/bot');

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

test('Adaptive personas (400-2000) honor dynamic targetElo and clamp cleanly', async () => {
  const adaptiveIds = ['adapt-400', 'adapt-800', 'adapt-1200', 'adapt-1600', 'adapt-2000'];
  assert.deepEqual(adaptiveIds.map((id) => PERSONAS[id].elo), [400, 800, 1200, 1600, 2000]);

  const depths = [];
  const stubAnalyze = async (_fen, depth) => {
    depths.push(depth);
    return {
      bestMoveUci: 'e7e5',
      rawCp: 20,
      alternatives: [
        { bestMoveUci: 'e7e5', rawCp: 20, pv: ['e7e5'] },
        { bestMoveUci: 'c7c5', rawCp: 15, pv: ['c7c5'] }
      ]
    };
  };

  const startAfterE4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
  const reply = await selectBotMove(startAfterE4, 'adapt-1200', stubAnalyze, { targetElo: 1750 });
  assert.equal(reply.persona.adaptive, true);
  assert.equal(reply.persona.elo, 1750);
  assert.equal(reply.maiaElo, 1750);
  assert.equal(depths[0], 11);

  const clamped = await selectBotMove(startAfterE4, 'adapt-400', stubAnalyze, { targetElo: 120 });
  assert.equal(clamped.persona.elo, 400);
  assert.equal(depths[1], 6);

  // Fixed persona ignores targetElo override
  const fixed = await selectBotMove(startAfterE4, 'fan', stubAnalyze, { targetElo: 400 });
  assert.equal(fixed.persona.elo, 1500);
});
