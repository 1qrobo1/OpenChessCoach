import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyAnalysisHistory,
  parseAnalysisInput,
  pickNextBackfillFen,
  putBoundedEval
} from '../src/state/analysis-board.js';
import {
  MAX_WOODPECKER_CACHE,
  clearWoodpeckerNormalizeCache,
  normalizePublicWoodpeckerPuzzlesAsync,
  woodpeckerNormalizeCacheSize
} from '../src/state/training.js';
import {
  ClientEnginePool,
  StockfishWebWorker
} from '../src/engine/stockfish-worker-pool.js';
import { buildMarkerOverlayKey } from '../src/components/board-sync.js';
import { sleep } from '../src/state/account-sync.js';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function createFakeWorkerFactory(records = []) {
  return () => {
    const instance = {
      onmessage: null,
      onerror: null,
      terminated: false,
      postMessage(msg) {
        const emit = (line) => instance.onmessage?.({ data: line });
        if (msg === 'uci') queueMicrotask(() => emit('uciok'));
        else if (msg === 'isready') queueMicrotask(() => emit('readyok'));
        else if (String(msg).startsWith('go ')) {
          queueMicrotask(() => {
            emit('info depth 12 multipv 1 score cp 30 pv e2e4 e7e5');
            emit('info depth 12 multipv 2 score cp 20 pv d2d4 d7d5');
            emit('bestmove e2e4');
          });
        }
      },
      terminate() {
        instance.terminated = true;
      }
    };
    records.push(instance);
    return instance;
  };
}

test('putBoundedEval enforces maxEntries with true LRU eviction and preserves reference on no-op', () => {
  let cache = {};
  const entryA = { rawCp: 10 };
  const entryB = { rawCp: 20 };
  const entryC = { rawCp: 30 };
  const entryD = { rawCp: 40 };

  cache = putBoundedEval(cache, 'fen-a', entryA, 3);
  cache = putBoundedEval(cache, 'fen-b', entryB, 3);
  cache = putBoundedEval(cache, 'fen-c', entryC, 3);
  assert.deepEqual(Object.keys(cache), ['fen-a', 'fen-b', 'fen-c']);

  // No-op update with identical reference returns same object
  assert.equal(putBoundedEval(cache, 'fen-a', entryA, 3), cache);

  // Touch fen-a with updated entry so fen-b becomes least-recently-used
  const entryA2 = { rawCp: 15 };
  cache = putBoundedEval(cache, 'fen-a', entryA2, 3);
  cache = putBoundedEval(cache, 'fen-d', entryD, 3);

  assert.deepEqual(Object.keys(cache), ['fen-c', 'fen-a', 'fen-d']);
  assert.equal(cache['fen-b'], undefined);
  assert.equal(cache['fen-a'], entryA2);
});

test('woodpeckerNormalizeCache stays bounded at MAX_WOODPECKER_CACHE under large unique pools', async () => {
  clearWoodpeckerNormalizeCache();
  try {
    const total = MAX_WOODPECKER_CACHE + 150;
    const pool = Array.from({ length: total }, (_, index) => ({
      puzzle: { id: `mem-bound-${index}`, initialPly: 0, solution: [] },
      game: { pgn: '' }
    }));

    await normalizePublicWoodpeckerPuzzlesAsync(pool, {
      chunkSize: 100,
      schedule: () => Promise.resolve()
    });

    assert.equal(woodpeckerNormalizeCacheSize(), MAX_WOODPECKER_CACHE);
  } finally {
    clearWoodpeckerNormalizeCache();
  }
});

test('StockfishWebWorker preserves MultiPV alternatives before clearing linesByPv and detaches handlers on reclaim', async () => {
  const created = [];
  const pool = new ClientEnginePool({
    createWorker: createFakeWorkerFactory(created),
    isSupported: () => true,
    idleInteractiveMs: 60_000,
    idleReviewMs: 60_000
  });

  const result = await pool.analyze(START_FEN, 12, undefined, undefined, 2, 'interactive');
  assert.equal(result.bestMoveUci, 'e2e4');
  assert.equal(result.alternatives.length, 2);
  assert.equal(result.alternatives[0].bestMoveUci, 'e2e4');
  assert.equal(result.alternatives[1].bestMoveUci, 'd2d4');

  const reclaimed = pool.reclaimIdle();
  assert.equal(reclaimed, 1);
  assert.equal(created[0].terminated, true);
  assert.equal(created[0].onmessage, null);
  assert.equal(created[0].onerror, null);
});

test('ClientEnginePool.getInteractiveWorker reclaims idle review workers', async () => {
  const created = [];
  const pool = new ClientEnginePool({
    createWorker: createFakeWorkerFactory(created),
    isSupported: () => true,
    idleInteractiveMs: 60_000,
    idleReviewMs: 60_000
  });
  // Force 2 review workers to simulate a high-RAM desktop
  pool.reviewConcurrency = () => 2;

  await pool.analyze(START_FEN, 10, undefined, undefined, 1, 'review');
  assert.equal(created.length, 1);
  assert.equal(created[0].terminated, false);

  // Switching back to interactive immediately reclaims idle review worker
  pool.getInteractiveWorker();
  assert.equal(created[0].terminated, true);
  assert.equal(created[0].onmessage, null);
  pool.terminateAll();
});

test('StockfishWebWorker rejects queue overflow past MAX_WORKER_QUEUE', async () => {
  // Worker that becomes ready, then stalls on `go` so queue fills up
  const stallingFactory = () => {
    const instance = {
      onmessage: null,
      onerror: null,
      postMessage(msg) {
        const emit = (line) => instance.onmessage?.({ data: line });
        if (msg === 'uci') queueMicrotask(() => emit('uciok'));
        else if (msg === 'isready') queueMicrotask(() => emit('readyok'));
      },
      terminate() {}
    };
    return instance;
  };

  const worker = new StockfishWebWorker('overflow-test', {
    createWorker: stallingFactory,
    idleTimeoutMs: 60_000
  });
  await worker.ensureReady();

  // 1 active + 128 queued = 129 in-flight
  const inFlight = [];
  for (let i = 0; i < 129; i += 1) {
    inFlight.push(worker.analyze(START_FEN, 8));
  }
  // Allow microtasks from ensureReady().then() to enqueue all 129 tasks
  await Promise.resolve();
  await Promise.resolve();

  await assert.rejects(() => worker.analyze(START_FEN, 8), /queue is full/i);

  worker.terminate();
  await Promise.allSettled(inFlight);
});

test('account-sync sleep removes abort listener on normal completion and rejects on abort', async () => {
  let activeListeners = 0;
  const fakeSignal = {
    aborted: false,
    addEventListener(_type, fn) {
      activeListeners += 1;
      this._fn = fn;
    },
    removeEventListener(_type, fn) {
      if (this._fn === fn) {
        activeListeners -= 1;
        this._fn = null;
      }
    }
  };

  await sleep(5, fakeSignal);
  assert.equal(activeListeners, 0, 'Expected abort listener to be removed after normal sleep completion');

  const controller = new AbortController();
  const pending = sleep(5_000, controller.signal);
  controller.abort();
  await assert.rejects(() => pending, (err) => err && err.name === 'AbortError');
});

test('pickNextBackfillFen terminates cleanly on >60-move games without an eviction loop', () => {
  // 150 unique plies (> cache cap of 12)
  const moves = Array.from({ length: 150 }, (_, idx) => ({
    id: `m-${idx}`,
    fenBefore: `fen-${idx}`,
    fenAfter: `fen-${idx + 1}`
  }));
  let evalByFen = {};
  const attempted = new Set();
  const cap = 12;
  let iterations = 0;

  while (iterations < 500) {
    const nextFen = pickNextBackfillFen({
      moves,
      evalByFen,
      currentPly: 75,
      attemptedFens: attempted,
      maxCacheEntries: cap
    });
    if (!nextFen) break;
    assert.equal(attempted.has(nextFen), false, `Re-selected already attempted FEN ${nextFen}`);
    attempted.add(nextFen);
    evalByFen = putBoundedEval(evalByFen, nextFen, { rawCp: 0, depth: 14 }, cap);
    iterations += 1;
  }

  assert.ok(iterations > 0 && iterations <= cap, `Expected bounded backfill iterations (<= ${cap}), got ${iterations}`);
  assert.ok(Object.keys(evalByFen).length <= cap);
});

test('classifyAnalysisHistory incrementally reuses unchanged move entries', () => {
  const parsed = parseAnalysisInput('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6');
  assert.equal(parsed.ok, true);
  const { moves } = parsed;
  const evalByFen = {};
  for (const move of moves) {
    evalByFen[move.fenBefore] = { rawCp: 20, bestMoveUci: move.uci, alternatives: [{ rank: 1, rawCp: 20, bestMoveUci: move.uci }] };
    evalByFen[move.fenAfter] = { rawCp: 20, bestMoveUci: move.uci, alternatives: [{ rank: 1, rawCp: 20, bestMoveUci: move.uci }] };
  }

  const first = classifyAnalysisHistory({ moves, evalByFen, profile: 'chesscom' });
  assert.equal(first.classifiedMoves.length, moves.length);

  // Update only the last ply's after-eval: earlier plies must be reused by reference
  const lastFen = moves[moves.length - 1].fenAfter;
  const nextEvalByFen = {
    ...evalByFen,
    [lastFen]: { rawCp: 45, bestMoveUci: 'b5a4', alternatives: [{ rank: 1, rawCp: 45, bestMoveUci: 'b5a4' }] }
  };
  const second = classifyAnalysisHistory({
    moves,
    evalByFen: nextEvalByFen,
    profile: 'chesscom',
    previous: first.cache
  });

  for (let i = 0; i < moves.length - 1; i += 1) {
    assert.equal(second.classifiedMoves[i], first.classifiedMoves[i], `Expected ply ${i} to be reused without reclassification`);
  }
  assert.notEqual(second.classifiedMoves[moves.length - 1], first.classifiedMoves[moves.length - 1]);
});

test('StockfishWebWorker throttles burst onUpdate calls and recycles after maxSearchesBeforeRecycle', async () => {
  const created = [];
  const burstFactory = () => {
    const instance = {
      onmessage: null,
      onerror: null,
      terminated: false,
      postMessage(msg) {
        const emit = (line) => instance.onmessage?.({ data: line });
        if (msg === 'uci') queueMicrotask(() => emit('uciok'));
        else if (msg === 'isready') queueMicrotask(() => emit('readyok'));
        else if (String(msg).startsWith('go ')) {
          queueMicrotask(() => {
            for (let d = 1; d <= 10; d += 1) {
              emit(`info depth ${d} multipv 1 score cp ${d * 5} pv e2e4 e7e5`);
            }
            emit('bestmove e2e4');
          });
        }
      },
      terminate() {
        instance.terminated = true;
      }
    };
    created.push(instance);
    return instance;
  };

  const worker = new StockfishWebWorker('throttle-recycle', {
    createWorker: burstFactory,
    idleTimeoutMs: 60_000,
    onUpdateThrottleMs: 500,
    maxSearchesBeforeRecycle: 2
  });

  let updateCount = 0;
  await worker.analyze(START_FEN, 10, () => { updateCount += 1; }, undefined, 1);
  // Burst of 10 info lines in the same tick should emit first + final target depth (2), not 10
  assert.ok(updateCount <= 2, `Expected <= 2 throttled updates, got ${updateCount}`);
  assert.equal(created.length, 1);
  assert.equal(created[0].terminated, false);

  // Second search hits maxSearchesBeforeRecycle=2 and recycles when idle
  await worker.analyze(START_FEN, 10, undefined, undefined, 1);
  assert.equal(created[0].terminated, true, 'Expected worker to recycle after reaching maxSearchesBeforeRecycle');
  assert.equal(worker.worker, null);

  // Subsequent search transparently spawns a fresh worker
  await worker.analyze(START_FEN, 10, undefined, undefined, 1);
  assert.equal(created.length, 2);
  worker.terminate();
});

test('buildMarkerOverlayKey produces stable fingerprints for equivalent overlay states', () => {
  const chess = { get: (sq) => (sq === 'd5' ? { type: 'p', color: 'b' } : null) };
  const keyA = buildMarkerOverlayKey({
    chess,
    selectedSquare: 'e4',
    legalDestinations: new Set(['e5', 'd5']),
    lastMoveSquares: ['e2', 'e4'],
    checkedKingSquare: null,
    reviewFeedback: { type: 'best', from: 'e2', to: 'e4' }
  });
  const keyB = buildMarkerOverlayKey({
    chess,
    selectedSquare: 'e4',
    legalDestinations: new Set(['d5', 'e5']),
    lastMoveSquares: ['e2', 'e4'],
    checkedKingSquare: null,
    reviewFeedback: { type: 'best', from: 'e2', to: 'e4' }
  });
  const keyChanged = buildMarkerOverlayKey({
    chess,
    selectedSquare: 'e4',
    legalDestinations: new Set(['e5', 'd5']),
    lastMoveSquares: ['e2', 'e4'],
    checkedKingSquare: null,
    reviewFeedback: { type: 'blunder', from: 'e2', to: 'e4' }
  });
  assert.equal(keyA, keyB);
  assert.notEqual(keyA, keyChanged);
});

