import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseUciInfoLine,
  finalizeUciSearch,
  formatPvAsSan,
  reviewGameInClient,
  deepAnalyzeInClient,
  compareMaiaInClient,
  selectClientBotMove
} from './client-engine-logic.js';

test('parseUciInfoLine extracts depth, multipv, cp/mate, and pv moves', () => {
  const cpLine = parseUciInfoLine('info depth 18 seldepth 24 multipv 2 score cp -42 nodes 120000 pv e7e5 g1f3 b8c6');
  assert.equal(cpLine.depth, 18);
  assert.equal(cpLine.multipv, 2);
  assert.equal(cpLine.sideCp, -42);
  assert.equal(cpLine.bestMoveUci, 'e7e5');
  assert.deepEqual(cpLine.pv, ['e7e5', 'g1f3', 'b8c6']);

  const mateLine = parseUciInfoLine('info depth 14 multipv 1 score mate 3 pv d1h5 g7g6 h5e5');
  assert.equal(mateLine.mate, 3);
  assert.equal(mateLine.sideCp, 9700);

  const negMate5 = parseUciInfoLine('info depth 14 multipv 1 score mate -5 pv g1f1');
  const negMate1 = parseUciInfoLine('info depth 14 multipv 2 score mate -1 pv g1h1');
  assert.equal(negMate5.sideCp, -9500);
  assert.equal(negMate1.sideCp, -9900);
  assert.ok(negMate5.sideCp > negMate1.sideCp, 'slower mate against mover must rank above faster mate');
  assert.equal(parseUciInfoLine('info depth 12 score cp 10 lowerbound pv e2e4'), null);
});

test('finalizeUciSearch normalizes scores to White POV for Black to move', () => {
  const blackTurnFen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
  const linesByPv = new Map([
    [1, { sideCp: -25, mate: undefined, depth: 16, bestMoveUci: 'e7e5', pv: ['e7e5', 'g1f3'] }],
    [2, { sideCp: -40, mate: undefined, depth: 16, bestMoveUci: 'c7c5', pv: ['c7c5', 'g1f3'] }]
  ]);
  const res = finalizeUciSearch({
    fen: blackTurnFen,
    bestMoveUci: 'e7e5',
    linesByPv,
    reachedDepth: 16,
    requestedDepth: 16
  });
  // Black's -25 sideCp means White is +25 cp ahead
  assert.equal(res.rawCp, 25);
  assert.equal(res.score, '+0.3');
  assert.equal(res.alternatives.length, 2);
  assert.equal(res.alternatives[0].rawCp, 25);
  assert.equal(res.alternatives[1].rawCp, 40);
  assert.equal(res.runtime, 'browser-worker');
});

test('formatPvAsSan translates UCI sequence to SAN', () => {
  const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  assert.deepEqual(formatPvAsSan(startFen, ['e2e4', 'e7e5', 'g1f3']), ['e4', 'e5', 'Nf3']);
});

test('reviewGameInClient reviews a full PGN with memoized MultiPV searches', async () => {
  const calls = [];
  const stubAnalyze = async (fen, depth, _onUpdate, _signal, multiPv) => {
    calls.push({ fen, depth, multiPv });
    return {
      rawCp: 20,
      score: '+0.2',
      bestMove: 'e2e4',
      bestMoveUci: 'e2e4',
      pv: ['e2e4'],
      alternatives: [
        { rank: 1, rawCp: 20, bestMoveUci: 'e2e4', depth, pv: ['e2e4'] },
        { rank: 2, rawCp: 10, bestMoveUci: 'd2d4', depth, pv: ['d2d4'] }
      ],
      depth,
      engineName: 'Stub Stockfish Worker',
      runtime: 'browser-worker'
    };
  };
  const review = await reviewGameInClient('[WhiteElo "850"]\n[BlackElo "2150"]\n\n1. e4 e5 2. Nf3 Nc6 *', 12, stubAnalyze, {
    concurrency: 2,
    classifierProfile: 'chesscom'
  });
  assert.equal(review.records.length, 4);
  assert.equal(review.analysisSettings.runtime, 'browser-worker');
  assert.equal(review.analysisSettings.classifierProfile, 'chesscom');
  assert.equal(review.analysisSettings.ratingAdaptive, true);
  assert.equal(review.records[0].playerElo, 850);
  assert.equal(review.records[1].playerElo, 2150);
  assert.equal(review.records[0].classification.ratingPolicy?.tier, 'beginner');
  assert.equal(review.records[1].classification.ratingPolicy?.tier, 'advanced');
  assert.ok(typeof review.summaries.w.accuracy === 'number');
  assert.ok(calls.length >= 5);
});

test('deepAnalyzeInClient returns MultiPV SAN lines, numeric cpl, and rating-adaptive reclassification', async () => {
  const prevFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const afterFen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
  const stubAnalyze = async (fen, depth) => ({
    rawCp: 30,
    score: '+0.3',
    bestMove: fen === prevFen ? 'e2e4' : 'e7e5',
    bestMoveUci: fen === prevFen ? 'e2e4' : 'e7e5',
    pv: fen === prevFen ? ['e2e4', 'e7e5'] : ['e7e5', 'g1f3'],
    alternatives: [
      { rank: 1, rawCp: 30, bestMoveUci: fen === prevFen ? 'e2e4' : 'e7e5', depth, pv: fen === prevFen ? ['e2e4', 'e7e5'] : ['e7e5', 'g1f3'] },
      { rank: 2, rawCp: 22, bestMoveUci: fen === prevFen ? 'd2d4' : 'c7c5', depth, pv: fen === prevFen ? ['d2d4', 'd7d5'] : ['c7c5', 'g1f3'] }
    ],
    depth,
    engineName: 'Stockfish 19 WASM (WebWorker)'
  });

  const deep = await deepAnalyzeInClient(
    { fen: afterFen, prevFen, playedUci: 'e2e4', san: 'e4', ply: 1, depth: 20, multiPv: 2, playerElo: 800 },
    stubAnalyze
  );
  assert.equal(deep.depth, 20);
  assert.equal(deep.runtime, 'browser-worker');
  assert.equal(deep.lines.length, 2);
  assert.deepEqual(deep.lines[0].pvSan, ['e5', 'Nf3']);
  assert.ok(deep.reclassification);
  assert.equal(deep.reclassification.bestMoveSan, 'e4');
  assert.equal(typeof deep.reclassification.cpl, 'number');
  assert.equal(deep.reclassification.ratingPolicy?.playerElo, 800);
  assert.equal(deep.reclassification.ratingPolicy?.tier, 'beginner');
});

test('compareMaiaInClient and selectClientBotMove run cleanly client-side', async () => {
  const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const stubAnalyze = async (_fen, depth) => ({
    rawCp: 25,
    score: '+0.3',
    bestMove: 'e2e4',
    bestMoveUci: 'e2e4',
    pv: ['e2e4'],
    alternatives: [
      { rank: 1, rawCp: 25, bestMoveUci: 'e2e4', depth, pv: ['e2e4'] },
      { rank: 2, rawCp: 20, bestMoveUci: 'd2d4', depth, pv: ['d2d4'] }
    ],
    depth
  });
  const maia = await compareMaiaInClient(
    { fen: startFen, targetElo: 1500, playedUci: 'e2e4' },
    stubAnalyze,
    async () => [{ uci: 'e2e4', san: 'e4', white: 400, draws: 100, black: 350 }]
  );
  assert.equal(maia.elo, 1500);
  assert.equal(maia.runtime, 'browser-worker');
  assert.ok(maia.moves.length >= 1);

  const botReply = await selectClientBotMove(
    { fen: startFen, personaId: 'fan', tilt: 0 },
    stubAnalyze,
    { random: () => 0.1 }
  );
  assert.equal(botReply.persona.id, 'fan');
  assert.equal(botReply.runtime, 'browser-worker');
  assert.ok(botReply.move.san);
  assert.ok(botReply.fen.includes(' b '));
});

test('reviewGameInClient supports fastMode 1-PV (#17b fallback) and chesscom-hybrid with Syzygy WDL override', async () => {
  const fastCalls = [];
  const stub1Pv = async (fen, depth, _onUpdate, _signal, multiPv) => {
    fastCalls.push({ fen, depth, multiPv });
    return {
      rawCp: 20,
      score: '+0.2',
      bestMove: 'e2e4',
      bestMoveUci: 'e2e4',
      pv: ['e2e4'],
      depth,
      engineName: 'Stub Stockfish 1PV',
      runtime: 'browser-worker'
    };
  };
  const fastReview = await reviewGameInClient(
    '[WhiteElo "1300"]\n[BlackElo "1300"]\n\n1. e4 {[%clk 0:10:00]} e5 {[%clk 0:10:00]} 2. Nf3 {[%clk 0:09:50]} Nc6 {[%clk 0:09:48]} *',
    12,
    stub1Pv,
    { classifierProfile: 'chesscom', fastMode: true, enableSyzygy: false }
  );
  assert.equal(fastReview.analysisSettings.fastMode, true);
  assert.equal(fastReview.analysisSettings.classificationMultiPv, 1);
  assert.equal(fastReview.analysisSettings.hybridMode, 'fast-1pv-seq17b');
  assert.ok(fastCalls.every((c) => c.multiPv === 1), 'fastMode must only request 1-PV engine searches');

  // Verify chesscom-hybrid + Syzygy WDL override on a 6-piece endgame position
  const endgamePgn = '[SetUp "1"]\n[FEN "8/5k2/4R3/5P2/3r4/7B/8/5K2 w - - 3 63"]\n[WhiteElo "1400"]\n[BlackElo "1400"]\n\n63. f6 *';
  const stubEndgame = async (fen, depth) => ({
    rawCp: fen.includes('5P2') ? 550 : 0,
    score: fen.includes('5P2') ? '+5.5' : '0.0',
    bestMove: 'e6e7',
    bestMoveUci: 'e6e7',
    pv: ['e6e7'],
    alternatives: [
      { rank: 1, rawCp: 550, bestMoveUci: 'e6e7', depth, pv: ['e6e7'] },
      { rank: 2, rawCp: 0, bestMoveUci: 'f5f6', depth, pv: ['f5f6'] }
    ],
    depth,
    engineName: 'Stub Stockfish Worker',
    runtime: 'browser-worker'
  });
  const hybridReview = await reviewGameInClient(endgamePgn, 12, stubEndgame, {
    classifierProfile: 'chesscom-hybrid',
    syzygyOptions: {
      requestDelayMs: 0,
      fetchImpl: async () => ({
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
      })
    }
  });
  assert.equal(hybridReview.analysisSettings.hybridMode, 'triblend-phase-split');
  assert.equal(hybridReview.analysisSettings.syzygy.overridden, 1);
  assert.equal(hybridReview.records[0].classification.type, 'blunder');
  assert.equal(hybridReview.records[0].classification.syzygy?.wdlBefore, 'WIN');
  assert.equal(hybridReview.records[0].classification.syzygy?.wdlAfter, 'DRAW');
});

test('reviewGameInClient supports non-blocking deferSyzygy with reactive onSyzygyUpdate reconciliation and offline fallback', async () => {
  const endgamePgn = '[SetUp "1"]\n[FEN "8/5k2/4R3/5P2/3r4/7B/8/5K2 w - - 3 63"]\n[WhiteElo "1400"]\n[BlackElo "1400"]\n[TimeControl "600"]\n[Result "1/2-1/2"]\n\n63. f6 *';
  const stubEndgame = async (fen, depth) => ({
    rawCp: fen.includes('5P2') ? 120 : 85,
    score: fen.includes('5P2') ? '+1.2' : '+0.9',
    bestMove: 'e6e7',
    bestMoveUci: 'e6e7',
    pv: ['e6e7'],
    alternatives: [
      { rank: 1, rawCp: 120, bestMoveUci: 'e6e7', depth, pv: ['e6e7'] },
      { rank: 2, rawCp: 85, bestMoveUci: 'f5f6', depth, pv: ['f5f6'] }
    ],
    depth,
    engineName: 'Stub Stockfish Worker',
    runtime: 'browser-worker'
  });

  let resolveFetch;
  const fetchPromise = new Promise((resolve) => { resolveFetch = resolve; });
  let patchedReview = null;
  let resolvePatch;
  const patchPromise = new Promise((resolve) => { resolvePatch = resolve; });

  const initialReview = await reviewGameInClient(endgamePgn, 12, stubEndgame, {
    classifierProfile: 'chesscom-hybrid',
    deferSyzygy: true,
    onSyzygyUpdate: (updated) => {
      patchedReview = updated;
      resolvePatch(updated);
    },
    syzygyOptions: {
      requestDelayMs: 0,
      cache: new Map(),
      fetchImpl: async () => fetchPromise
    }
  });

  // Immediate non-blocking return before Syzygy resolves
  assert.equal(initialReview.analysisSettings.syzygy.status, 'probing');
  assert.equal(initialReview.analysisSettings.syzygy.probing, true);
  assert.equal(initialReview.analysisSettings.syzygy.eligible, 1);
  assert.notEqual(initialReview.records[0].classification.type, 'blunder');
  assert.equal(patchedReview, null);

  // Now resolve the remote Syzygy probe with WIN -> DRAW override
  resolveFetch({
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
  });

  const reconciled = await patchPromise;
  assert.equal(reconciled.analysisSettings.syzygy.status, 'verified');
  assert.equal(reconciled.analysisSettings.syzygy.probing, false);
  assert.equal(reconciled.analysisSettings.syzygy.overridden, 1);
  assert.equal(reconciled.records[0].classification.type, 'blunder');
  assert.equal(reconciled.records[0].classification.syzygy?.overridden, true);
  assert.equal(reconciled.summaries.w.counts.blunder, 1);
  assert.equal(typeof reconciled.summaries.w.accuracy, 'number');
  assert.equal(typeof reconciled.summaries.w.gameRating, 'number');

  // Offline fallback degrades quietly without throwing
  let offlinePatched = null;
  const offlineDone = new Promise((resolve) => {
    void reviewGameInClient(endgamePgn, 12, stubEndgame, {
      classifierProfile: 'chesscom-hybrid',
      deferSyzygy: true,
      onSyzygyUpdate: (updated) => {
        offlinePatched = updated;
        resolve(updated);
      },
      syzygyOptions: {
        requestDelayMs: 0,
        cache: new Map(),
        fetchImpl: async () => { throw new Error('Network offline'); }
      }
    });
  });
  await offlineDone;
  assert.equal(offlinePatched.analysisSettings.syzygy.status, 'offline');
  assert.equal(offlinePatched.analysisSettings.syzygy.offlineFallback, true);
});


