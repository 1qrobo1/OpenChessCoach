const test = require('node:test');
const assert = require('node:assert/strict');
const {
  MAIA_ELO_BANDS,
  clampElo,
  estimateMaiaMoves,
  selectMaiaBotMove
} = require('../src');

const OPENING_FEN = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
const TACTICAL_FEN = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';
const MATE_IN_ONE_FEN = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1';

test('clampElo maps arbitrary ratings onto valid Maia Elo bands', () => {
  assert.deepEqual([...MAIA_ELO_BANDS], [1100, 1300, 1500, 1700, 1900]);
  assert.equal(clampElo(750), 1100);
  assert.equal(clampElo(1220), 1300);
  assert.equal(clampElo(1510), 1500);
  assert.equal(clampElo(2400), 1900);
});

test('estimateMaiaMoves returns calibrated probabilities and agrees with engine when lines align', () => {
  const result = estimateMaiaMoves({
    fen: TACTICAL_FEN,
    targetElo: 1500,
    engineLines: [
      { bestMoveUci: 'e1g1', rawCp: 35, pv: ['e1g1', 'd7d6'] },
      { bestMoveUci: 'c2c3', rawCp: 28, pv: ['c2c3', 'd7d6'] },
      { bestMoveUci: 'd2d3', rawCp: 18, pv: ['d2d3', 'd7d6'] }
    ],
    playedUci: 'e1g1'
  });

  assert.equal(result.elo, 1500);
  assert.equal(result.source, 'maia-model');
  assert.ok(result.moves.length >= 3);
  const totalProb = result.moves.reduce((sum, m) => sum + m.probability, 0);
  assert.ok(totalProb >= 30 && totalProb <= 105, `Unexpected top-4 probability sum: ${totalProb}`);
  assert.equal(result.engineBest.uci, 'e1g1');
  assert.equal(result.topHuman.uci, 'e1g1');
  assert.ok(result.verdict.tag.length > 0);
  assert.ok(result.verdict.summary.length > 0);
});

test('estimateMaiaMoves adapts to Elo band and fuses Lichess explorer human frequencies', () => {
  const explorerMoves = [
    { uci: 'e7e5', san: 'e5', white: 1400, draws: 120, black: 1380 },
    { uci: 'c7c5', san: 'c5', white: 900, draws: 110, black: 950 },
    { uci: 'e7e6', san: 'e6', white: 400, draws: 50, black: 410 }
  ];
  // White-oriented rawCp: lower is better for Black (c7c5 at +12 is best for Black).
  const engineLines = [
    { bestMoveUci: 'c7c5', rawCp: 12, pv: ['c7c5', 'g1f3'] },
    { bestMoveUci: 'e7e5', rawCp: 26, pv: ['e7e5', 'g1f3'] },
    { bestMoveUci: 'e7e6', rawCp: 34, pv: ['e7e6', 'd2d4'] }
  ];

  const at1100 = estimateMaiaMoves({ fen: OPENING_FEN, targetElo: 1100, engineLines, explorerMoves, playedUci: 'e7e5' });
  const at1900 = estimateMaiaMoves({ fen: OPENING_FEN, targetElo: 1900, engineLines, explorerMoves, playedUci: 'c7c5' });

  assert.equal(at1100.source, 'lichess-human');
  assert.equal(at1100.topHuman.uci, 'e7e5');
  assert.equal(at1100.engineBest.uci, 'c7c5');
  assert.ok(at1100.topHuman.probability > 35);
  assert.ok(at1900.playedMove && at1900.playedMove.uci === 'c7c5');
  assert.ok(at1900.verdict.summary.length > 0);
});

test('selectMaiaBotMove is deterministic across calls and spans Elo 400 to 2200', () => {
  const engineLines = [
    { bestMoveUci: 'e1g1', rawCp: 35, pv: ['e1g1', 'd7d6'] },
    { bestMoveUci: 'c2c3', rawCp: 28, pv: ['c2c3', 'd7d6'] },
    { bestMoveUci: 'd2d3', rawCp: 18, pv: ['d2d3', 'd7d6'] }
  ];

  const first = selectMaiaBotMove({ fen: TACTICAL_FEN, targetElo: 1500, engineLines, tilt: 0 });
  const second = selectMaiaBotMove({ fen: TACTICAL_FEN, targetElo: 1500, engineLines, tilt: 0 });
  assert.equal(first.uci, second.uci);
  assert.equal(first.elo, 1500);
  assert.ok(first.move && first.move.from && first.move.to);

  for (const elo of [400, 1100, 1500, 1900, 2200]) {
    const pick = selectMaiaBotMove({ fen: TACTICAL_FEN, targetElo: elo, engineLines, tilt: 0 });
    assert.equal(pick.elo, elo);
    assert.ok(pick.uci.length >= 4);
  }
});

test('selectMaiaBotMove spots back-rank mate in 1 at >= 1000 Elo', () => {
  const pick = selectMaiaBotMove({
    fen: MATE_IN_ONE_FEN,
    targetElo: 1100,
    engineLines: [{ bestMoveUci: 'd1d8', rawCp: 9900, pv: ['d1d8'] }]
  });
  assert.equal(pick.uci, 'd1d8');
  assert.equal(pick.san, 'Rd8#');
});
