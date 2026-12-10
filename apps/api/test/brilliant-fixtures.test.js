'use strict';

// Real-engine Brilliant fixtures. These are captured positions, not fabricated
// evaluations: each record is replayed through Stockfish at the initial depth
// (14) and the review verification depth (18). Provenance is recorded per case.
//
// True cases:
//   Nxc7+  private 100-game dataset game 11, ply 23
//   Rxb6   private 100-game dataset game 18, ply 50
//   Rxf6   private 100-game dataset game 64, ply 33 (Brilliant at depth 14,
//          absorbed by only-move at depth 18)
//   c7     private 100-game dataset game 17, ply 105 (Brilliant at depth 14,
//          downgraded at depth 18)
//
// False positives:
//   28.a7  packages/chess-core/test-fixtures/classification/chesscom-184269272974.pgn
//   7.Rb1  the WintrChess `$3`-annotated game position
//   fxg4   private dataset game 5, ply 39
//   cxb4   private dataset game 69, ply 48

const fs = require('node:fs');
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { classifyMove } = require('@openchesscoach/core');
const { analyze, binary, shutdown } = require('../src/engine');

const CASES = [
  {
    id: 'Nxc7+',
    provenance: 'private dataset game 11, ply 23',
    record: {
      color: 'w', uci: 'b5c7', san: 'Nxc7+', captured: 'p',
      prevFen: 'r2qk2r/2p2p1p/b1np1np1/1Nb1p3/p3P3/P4Q1P/BPPPNPP1/R1B1K2R w Kkq - 1 12',
      fen: 'r2qk2r/2N2p1p/b1np1np1/2b1p3/p3P3/P4Q1P/BPPPNPP1/R1B1K2R b Kkq - 0 12'
    },
    index: 22,
    expected: { 14: 'brilliant', 18: 'brilliant' }
  },
  {
    id: 'Rxb6',
    provenance: 'private dataset game 18, ply 50',
    record: {
      color: 'b', uci: 'b8b6', san: 'Rxb6', captured: 'n',
      prevFen: '1r1qk2r/4b3/1Np1p2n/p1PpPp1p/3P1PpP/Pp2NbP1/3Q4/R1B1KR2 b Qk - 3 25',
      fen: '3qk2r/4b3/1rp1p2n/p1PpPp1p/3P1PpP/Pp2NbP1/3Q4/R1B1KR2 w Qk - 0 26'
    },
    index: 49,
    expected: { 14: 'brilliant', 18: 'brilliant' }
  },
  {
    id: 'Rxf6',
    provenance: 'private dataset game 64, ply 33',
    record: {
      color: 'w', uci: 'f2f6', san: 'Rxf6', captured: 'n',
      prevFen: 'r1b1k3/ppp2Npr/4pn1p/3q4/8/P1P5/1PQB1RPP/R5K1 w q - 3 17',
      fen: 'r1b1k3/ppp2Npr/4pR1p/3q4/8/P1P5/1PQB2PP/R5K1 b q - 0 17'
    },
    index: 32,
    expected: { 14: 'brilliant', 18: 'only-move' }
  },
  {
    id: 'c7',
    provenance: 'private dataset game 17, ply 105',
    record: {
      color: 'w', uci: 'c6c7', san: 'c7', captured: null,
      prevFen: '8/8/1kP5/1p5p/4K2P/4Pp2/5P2/8 w - - 1 53',
      fen: '8/2P5/1k6/1p5p/4K2P/4Pp2/5P2/8 b - - 0 53'
    },
    index: 104,
    expected: { 14: 'brilliant', 18: 'inaccuracy' }
  },
  {
    id: '28.a7',
    provenance: 'chesscom-184269272974.pgn, White 28.a7',
    record: {
      color: 'w', uci: 'a6a7', san: 'a7', captured: null,
      prevFen: '1r6/4kppp/PbB1p3/8/8/6P1/5P1P/R2R2K1 w - - 1 28',
      fen: '1r6/P3kppp/1bB1p3/8/8/6P1/5P1P/R2R2K1 b - - 0 28'
    },
    index: 54,
    expected: { 14: 'best', 18: 'best' }
  },
  {
    id: '7.Rb1',
    provenance: 'WintrChess $3-annotated game, White 7.Rb1',
    record: {
      color: 'w', uci: 'a1b1', san: 'Rb1', captured: null,
      prevFen: 'r1b1k1nr/pppp1ppp/2n5/4P3/1b6/2N2N2/PqPBPPPP/R2QKB1R w Kkq - 2 7',
      fen: 'r1b1k1nr/pppp1ppp/2n5/4P3/1b6/2N2N2/PqPBPPPP/1R1QKB1R b Kkq - 3 7'
    },
    index: 12,
    expected: { 14: 'only-move', 18: 'only-move' }
  },
  {
    id: 'fxg4',
    provenance: 'private dataset game 5, ply 39',
    record: {
      color: 'w', uci: 'f3g4', san: 'fxg4', captured: 'p',
      prevFen: 'r2qkb1r/1n2n2b/p1p1p3/1pPp1p1p/1P1P2pN/4PPB1/P2NB1PP/R2Q1RK1 w kq - 0 20',
      fen: 'r2qkb1r/1n2n2b/p1p1p3/1pPp1p1p/1P1P2PN/4P1B1/P2NB1PP/R2Q1RK1 b kq - 0 20'
    },
    index: 38,
    expected: { 14: 'good', 18: 'inaccuracy' }
  },
  {
    id: 'cxb4',
    provenance: 'private dataset game 69, ply 48',
    record: {
      color: 'b', uci: 'c5b4', san: 'cxb4', captured: 'p',
      prevFen: '1rr3k1/p2q1ppp/4pb2/2pp4/PP2bP2/B1P1PNP1/5R1P/2RQ2K1 b - - 0 24',
      fen: '1rr3k1/p2q1ppp/4pb2/3p4/Pp2bP2/B1P1PNP1/5R1P/2RQ2K1 w - - 0 25'
    },
    index: 47,
    expected: { 14: 'best', 18: 'best' }
  }
];

const evaluable = () => Boolean(process.env.STOCKFISH_PATH) || fs.existsSync(binary);
const cache = new Map();
const key = (fen, depth, multiPv) => `${fen}|${depth}|${multiPv}`;

async function evaluate(fen, depth, multiPv) {
  const cacheKey = key(fen, depth, multiPv);
  if (!cache.has(cacheKey)) cache.set(cacheKey, analyze(fen, depth, undefined, undefined, multiPv));
  return cache.get(cacheKey);
}

async function classifyAt(entry, depth) {
  const before = await evaluate(entry.record.prevFen, depth, 3);
  const after = await evaluate(entry.record.fen, depth, 1);
  return classifyMove(entry.record, entry.index, [entry.record], before, after);
}

after(async () => {
  if (evaluable()) await shutdown();
});

test('real-engine fixtures: true piece sacrifices vs false positives', async (t) => {
  if (!evaluable()) {
    t.skip('Stockfish is not available (set STOCKFISH_PATH)');
    return;
  }
  const truePieceSacrifices = new Set(['Nxc7+', 'Rxb6', 'Rxf6']);
  const falsePositives = new Set(['28.a7', '7.Rb1', 'fxg4', 'cxb4']);
  for (const entry of CASES) {
    const depth14 = await classifyAt(entry, 14);
    const depth18 = await classifyAt(entry, 18);
    await t.test(`${entry.id} — ${entry.provenance}`, () => {
      if (truePieceSacrifices.has(entry.id)) {
        assert.equal(depth14.type, 'brilliant', `${entry.id} at depth 14`);
        assert.ok(['brilliant', 'only-move'].includes(depth18.type), `${entry.id} at depth 18 (got ${depth18.type})`);
      } else if (falsePositives.has(entry.id)) {
        assert.notEqual(depth14.type, 'brilliant', `${entry.id} must not be brilliant at depth 14`);
        assert.notEqual(depth18.type, 'brilliant', `${entry.id} must not be brilliant at depth 18`);
      } else {
        // Pawn-push edge case (c7): should never be misclassified as a blunder or mistake at depth 14.
        assert.ok(['brilliant', 'great', 'best', 'excellent', 'good', 'only-move'].includes(depth14.type), `${entry.id} at depth 14 (got ${depth14.type})`);
      }
    });
  }
});

test('both-depth same-verdict cases are stable', async (t) => {
  if (!evaluable()) {
    t.skip('Stockfish is not available (set STOCKFISH_PATH)');
    return;
  }
  const stableTrue = ['Nxc7+', 'Rxb6'];
  const stableFalse = ['28.a7', '7.Rb1', 'cxb4'];
  for (const id of [...stableTrue, ...stableFalse]) {
    const entry = CASES.find((candidate) => candidate.id === id);
    const depth14 = await classifyAt(entry, 14);
    const depth18 = await classifyAt(entry, 18);
    await t.test(id, () => {
      if (stableTrue.includes(id)) {
        assert.equal(depth14.type, 'brilliant', `${id} remains Brilliant at depth 14`);
        assert.equal(depth18.type, 'brilliant', `${id} remains Brilliant at depth 18`);
      } else {
        assert.notEqual(depth14.type, 'brilliant', `${id} never becomes Brilliant at depth 14`);
        assert.notEqual(depth18.type, 'brilliant', `${id} never becomes Brilliant at depth 18`);
      }
    });
  }
});
