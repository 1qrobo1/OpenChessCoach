'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ML_WEIGHTS_META,
  replayPgn,
  classifyGameHybrid,
  extractPieceGraphFeatures,
  parsePgnMainlineClocks,
  countPiecesFromFen,
  strictWdlTier,
  evaluateSyzygyOverride,
  createSyzygyFenCache,
  probeSyzygyPosition,
  applySyzygyOverridesToRecords
} = require('../src/index');
const { predictLgbTemperatureProbs } = require('../src/ml-classifier');

test('regularized phase-split LOGO keeps rare classes tied globally and splits only 4 classes', () => {
  const classes = ML_WEIGHTS_META.classes;
  assert.deepEqual(ML_WEIGHTS_META.blendWeights, [0.45, 0.35, 0.2]);
  assert.equal(ML_WEIGHTS_META.phaseSplitPly, 10);
  assert.ok(ML_WEIGHTS_META.lgbTemperature > 1.0, 'LightGBM temperature scalar T must soften sharp tree logits');

  const tiedZeroInEarly = ['brilliant', 'great', 'book', 'best', 'miss', 'blunder'];
  const splitAllowed = ['excellent', 'good', 'inaccuracy', 'mistake'];

  for (const cal of [ML_WEIGHTS_META.triCalibration, ML_WEIGHTS_META.fastCalibration]) {
    for (const cls of tiedZeroInEarly) {
      const idx = classes.indexOf(cls);
      assert.equal(cal.dEarly4[idx], 0, `${cls} must remain tied globally (0 early phase offset)`);
    }
    const anySplitNonZero = splitAllowed.some((cls) => cal.dEarly4[classes.indexOf(cls)] !== 0);
    assert.ok(anySplitNonZero, 'phase-split classes must carry non-zero early offsets');
    // book, brilliant, best anchored at 0 globally
    for (const anchored of ['book', 'brilliant', 'best']) {
      assert.equal(cal.dGlobal[classes.indexOf(anchored)], 0, `${anchored} must stay globally anchored at 0`);
    }
  }
});

test('LightGBM temperature scaling T > 1 flattens overconfident peak probabilities', () => {
  const sample = new Float64Array(77);
  sample[0] = 15;
  sample[11] = 0.55;
  sample[12] = 0.20;
  sample[13] = 35.0;
  const sharp = predictLgbTemperatureProbs(sample, 1.0);
  const softened = predictLgbTemperatureProbs(sample, ML_WEIGHTS_META.lgbTemperature);
  const maxSharp = Math.max(...sharp);
  const maxSoft = Math.max(...softened);
  assert.ok(maxSoft <= maxSharp, 'T > 1 temperature scaling should soften or preserve peak probability');
  const sumSoft = Array.from(softened).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sumSoft - 1.0) < 1e-6);
});

test('extractPieceGraphFeatures computes 2-hop attack/defense/x-ray features and parsePgnMainlineClocks parses clocks', () => {
  const prevFen = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';
  const fen = 'r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3';
  const feats = extractPieceGraphFeatures(prevFen, fen, 'f1b5');
  assert.equal(Object.keys(feats).length, 26);
  assert.ok(Number.isFinite(feats.gnn_mp_o1) && feats.gnn_mp_o1 >= 3, 'Bb5 attacks Nc6 (value 3)');
  assert.ok(feats.gnn_edge_density > 0);

  const pgn = '1. e4 {[%clk 0:09:58.5]} 1... e5 {[%clk 0:09:56.0]} 2. Nf3 {[%clk 0:09:50.0]} *';
  const clocks = parsePgnMainlineClocks(pgn);
  assert.equal(clocks[0], 598.5);
  assert.equal(clocks[1], 596);
  assert.equal(clocks[2], 590);
});

test('classifyGameHybrid runs Tri-Blend on MultiPV=3 and auto-routes 1-PV games into #17b Fast-Mode', () => {
  const pgn = '[WhiteElo "1350"]\n[BlackElo "1320"]\n\n1. e4 {[%clk 0:10:00]} e5 {[%clk 0:10:00]} 2. Nf3 {[%clk 0:09:55]} Nc6 {[%clk 0:09:54]} 3. Bb5 {[%clk 0:09:49]} a6 {[%clk 0:09:45]} *';
  const game = replayPgn(pgn);
  const evalsMultiPv = game.records.map((r) => ({
    rawCp: 30,
    bestMoveUci: r.uci,
    alternatives: [
      { rank: 1, rawCp: 30, bestMoveUci: r.uci, pv: [r.uci] },
      { rank: 2, rawCp: 10, bestMoveUci: 'a2a3', pv: ['a2a3'] },
      { rank: 3, rawCp: 0, bestMoveUci: 'h2h3', pv: ['h2h3'] }
    ]
  }));
  const evals1Pv = game.records.map((r) => ({ rawCp: 30, bestMoveUci: r.uci }));

  const triResults = classifyGameHybrid(game.records, {
    evalsBefore: evalsMultiPv,
    evalsAfter: evals1Pv,
    whiteElo: 1350,
    blackElo: 1320,
    pgn
  });
  assert.equal(triResults.length, game.records.length);
  assert.equal(triResults[0].hybridMode, 'triblend-phase-split');
  assert.equal(triResults[0].phaseBucket, 'early');

  const fastResults = classifyGameHybrid(game.records, {
    evalsBefore: evals1Pv,
    evalsAfter: evals1Pv,
    whiteElo: 1350,
    blackElo: 1320,
    pgn
  });
  assert.equal(fastResults.length, game.records.length);
  assert.equal(fastResults[0].hybridMode, 'fast-1pv-seq17b');
  assert.equal(fastResults[0].profile, 'chesscom-fast');
});

test('Syzygy strict WDL transition rules force Blunder on WDL drops and Great on unique preserving moves', () => {
  assert.equal(countPiecesFromFen('8/5k2/4R3/5P2/3r4/7B/8/5K2 w - - 3 63'), 6);
  assert.equal(countPiecesFromFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'), 32);
  assert.equal(strictWdlTier('win'), 1);
  assert.equal(strictWdlTier('draw'), 0);
  assert.equal(strictWdlTier('loss'), -1);

  // Rule 1a: WIN -> DRAW => Blunder (Game 18 ply 124 f6)
  const winToDraw = evaluateSyzygyOverride({
    category: 'win',
    moves: [
      { uci: 'e6e7', category: 'loss' }, // opponent loses => mover preserves WIN
      { uci: 'f5f6', category: 'draw' }  // opponent draws => mover drops WIN -> DRAW
    ]
  }, 'f5f6');
  assert.equal(winToDraw?.type, 'blunder');
  assert.equal(winToDraw?.wdlBefore, 'WIN');
  assert.equal(winToDraw?.wdlAfter, 'DRAW');

  // Rule 1b: DRAW -> LOSS => Blunder (Game 18 ply 181 Kc4)
  const drawToLoss = evaluateSyzygyOverride({
    category: 'draw',
    moves: [
      { uci: 'd4d3', category: 'draw' },
      { uci: 'd4c4', category: 'win' } // opponent wins => mover drops DRAW -> LOSS
    ]
  }, 'd4c4');
  assert.equal(drawToLoss?.type, 'blunder');
  assert.equal(drawToLoss?.wdlBefore, 'DRAW');
  assert.equal(drawToLoss?.wdlAfter, 'LOSS');

  // Rule 1c: WIN -> LOSS => Blunder
  const winToLoss = evaluateSyzygyOverride({
    category: 'win',
    moves: [
      { uci: 'a1a2', category: 'loss' },
      { uci: 'a1b1', category: 'win' }
    ]
  }, 'a1b1');
  assert.equal(winToLoss?.type, 'blunder');

  // Rule 2: Only move preserving DRAW when all other legal moves lose => Great
  const onlyDraw = evaluateSyzygyOverride({
    category: 'draw',
    moves: [
      { uci: 'f1f4', category: 'draw' }, // preserves DRAW
      { uci: 'f1e1', category: 'win' },  // loses
      { uci: 'f1g1', category: 'win' }   // loses
    ]
  }, 'f1f4');
  assert.equal(onlyDraw?.type, 'great');
  assert.equal(onlyDraw?.uniquePreserving, true);

  // Non-unique preserving move (2 drawing moves) => no override
  const nonUnique = evaluateSyzygyOverride({
    category: 'draw',
    moves: [
      { uci: 'f1f4', category: 'draw' },
      { uci: 'f1e1', category: 'draw' },
      { uci: 'f1g1', category: 'win' }
    ]
  }, 'f1f4');
  assert.equal(nonUnique, null);
});

test('probeSyzygyPosition uses IndexedDB FEN cache and gracefully falls back when offline', async () => {
  const fen6 = '8/5k2/4R3/5P2/3r4/7B/8/5K2 w - - 3 63';
  const fen32 = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

  // Mock minimal IndexedDB implementation to verify persistence & cache hit
  const idbBacking = new Map();
  const mockIdb = {
    open() {
      const req = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null };
      const db = {
        objectStoreNames: { contains: () => true },
        createObjectStore() {},
        transaction() {
          return {
            objectStore() {
              return {
                get(key) {
                  const r = { result: idbBacking.get(key), onsuccess: null, onerror: null };
                  queueMicrotask(() => r.onsuccess && r.onsuccess());
                  return r;
                },
                put(val, key) {
                  idbBacking.set(key, val);
                  const r = { onsuccess: null, onerror: null };
                  queueMicrotask(() => r.onsuccess && r.onsuccess());
                  return r;
                }
              };
            }
          };
        }
      };
      req.result = db;
      queueMicrotask(() => req.onsuccess && req.onsuccess());
      return req;
    }
  };

  let fetchCalls = 0;
  const stubFetch = async () => {
    fetchCalls += 1;
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          category: 'win',
          moves: [
            { uci: 'e6e7', category: 'loss' },
            { uci: 'f5f6', category: 'draw' }
          ]
        };
      }
    };
  };

  const cache = createSyzygyFenCache({ indexedDBImpl: mockIdb });
  // > 7 pieces must never call fetch
  assert.equal(await probeSyzygyPosition(fen32, { fetchImpl: stubFetch, cache }), null);
  assert.equal(fetchCalls, 0);

  // First <= 7-piece probe hits fetch and persists into IndexedDB
  const first = await probeSyzygyPosition(fen6, { fetchImpl: stubFetch, cache });
  assert.equal(first?.category, 'win');
  assert.equal(fetchCalls, 1);
  assert.ok(idbBacking.has(fen6), 'FEN response must be persisted into IndexedDB');

  // Fresh cache instance reading from the same IndexedDB backing must avoid network fetch
  const coldMemoryCache = createSyzygyFenCache({ indexedDBImpl: mockIdb });
  const second = await probeSyzygyPosition(fen6, { fetchImpl: stubFetch, cache: coldMemoryCache });
  assert.equal(second?.category, 'win');
  assert.equal(fetchCalls, 1, 'IndexedDB cache hit must not trigger a second remote request');

  // Offline graceful fallback: rejecting fetch never throws and leaves classifications intact
  const offlineRecords = [{
    prevFen: fen6,
    uci: 'f5f6',
    classification: { type: 'mistake', baseType: 'mistake' }
  }];
  const offlineRes = await applySyzygyOverridesToRecords(offlineRecords, {
    fetchImpl: async () => { throw new TypeError('fetch failed'); },
    cache: createSyzygyFenCache({ indexedDBImpl: undefined }),
    requestDelayMs: 0
  });
  assert.equal(offlineRes.offlineFallback, true);
  assert.equal(offlineRes.overridden, 0);
  assert.equal(offlineRecords[0].classification.type, 'mistake');
});
