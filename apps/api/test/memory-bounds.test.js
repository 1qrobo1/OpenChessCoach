'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { UciWorker, EnginePool, ENGINE_ERROR_CODES } = require('../src/engine');
const { createRatingEstimator } = require('../src/rating-estimator');

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function createFakeChild() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdin = new EventEmitter();
  child.stdin.write = () => true;
  child.killed = false;
  child.exitCode = null;
  child.signalCode = null;
  child.kill = () => {
    child.killed = true;
    child.exitCode = 0;
  };
  return child;
}

test('UciWorker caps stdout buffer size and cleans up listeners on fail()', async () => {
  const child = createFakeChild();
  const worker = new UciWorker('/fake/stockfish', {
    spawnProcess: () => child,
    maxBufferBytes: 128
  });

  const pending = worker.analyze(START_FEN, 10);
  // Feed a huge unterminated chunk with no newline
  child.stdout.emit('data', Buffer.from('x'.repeat(2048)));
  assert.ok(worker.buffer.length <= 128, `Expected buffer <= 128 bytes, got ${worker.buffer.length}`);

  worker.fail(new Error('synthetic crash'));
  await assert.rejects(() => pending, /synthetic crash/);

  assert.equal(worker.buffer, '');
  assert.equal(child.stdout.listenerCount('data'), 0);
  assert.equal(child.stderr.listenerCount('data'), 0);
  assert.equal(child.listenerCount('exit'), 0);
  // Error no-op handler stays attached to prevent uncaught EPIPE crashes
  assert.equal(child.stdin.listenerCount('error'), 1);
  assert.equal(child.stderr.listenerCount('error'), 1);
  assert.equal(child.listenerCount('error'), 1);
});

test('EnginePool rejects queued requests beyond maxQueueLength with ENGINE_UNAVAILABLE', async () => {
  const rejectors = [];
  const blockingWorkerFactory = () => ({
    isReady: () => true,
    analyze: () => new Promise((_resolve, reject) => {
      rejectors.push(reject);
    }),
    fail: (err) => {
      while (rejectors.length) rejectors.shift()(err);
    }
  });

  const pool = new EnginePool('/fake/stockfish', 1, blockingWorkerFactory, {
    maxQueueLength: 2,
    scaleDownDelayMs: 60_000
  });

  // 1 active + 2 queued = fills capacity cleanly
  const p1 = pool.analyze(START_FEN, 8);
  const p2 = pool.analyze(START_FEN, 8);
  const p3 = pool.analyze(START_FEN, 8);

  // 4th request exceeds maxQueueLength=2
  await assert.rejects(
    () => pool.analyze(START_FEN, 8),
    (err) => err && err.code === ENGINE_ERROR_CODES.ENGINE_UNAVAILABLE && /queue is full/i.test(err.message)
  );

  // Shut down cleanly so no dangling promises/timers remain
  pool.shutdown();
  await Promise.allSettled([p1, p2, p3]);
});

test('createRatingEstimator disposes all ONNX input and output tensors on success and failure', async () => {
  const clockedPgn = [
    '[Event "Clocked test"]',
    '[Site "https://www.chess.com/game/live/999"]',
    '[TimeControl "600+0"]',
    '',
    '1. e4 {[%clk 0:09:58]} e5 {[%clk 0:09:57]} *'
  ].join('\n');

  const createdTensors = [];
  let shouldFailRun = false;

  class MockTensor {
    constructor(type, data, dims) {
      this.type = type;
      this.data = data;
      this.dims = dims;
      this.disposed = false;
      createdTensors.push(this);
    }
    dispose() {
      this.disposed = true;
    }
  }

  let outputTensors = [];
  const mockRuntime = {
    Tensor: MockTensor,
    InferenceSession: {
      async create() {
        return {
          async run() {
            if (shouldFailRun) throw new Error('inference boom');
            const ratingsTensor = {
              data: new Float32Array([1500, 1520]),
              disposed: false,
              dispose() { this.disposed = true; }
            };
            const auxTensor = {
              data: new Float32Array([0.5]),
              disposed: false,
              dispose() { this.disposed = true; }
            };
            outputTensors = [ratingsTensor, auxTensor];
            return { ratings: ratingsTensor, aux: auxTensor };
          }
        };
      }
    }
  };

  const estimator = createRatingEstimator({
    modelPath: '/fake/ratingnet.onnx',
    runtime: mockRuntime,
    fileSystem: { existsSync: () => true }
  });

  // Success path: 3 input tensors + 2 output tensors all disposed
  const ok = await estimator.estimate(clockedPgn);
  assert.equal(ok.available, true);
  assert.equal(createdTensors.length, 3);
  assert.ok(createdTensors.every((t) => t.disposed), 'Expected all input tensors to be disposed on success');
  assert.equal(outputTensors.length, 2);
  assert.ok(outputTensors.every((t) => t.disposed), 'Expected all output tensors to be disposed on success');

  // Error path: 3 newly created input tensors still disposed
  shouldFailRun = true;
  const errResult = await estimator.estimate(clockedPgn);
  assert.equal(errResult.available, false);
  assert.equal(createdTensors.length, 6);
  assert.ok(createdTensors.every((t) => t.disposed), 'Expected all input tensors to be disposed on failure');
});

test('UciWorker throttles burst onUpdate callbacks and caps bundled Node stockfish hash to 32 MB', async () => {
  const child = createFakeChild();
  const worker = new UciWorker('/fake/stockfish-19-lite-single.js', {
    spawnProcess: () => child,
    onUpdateThrottleMs: 500
  });

  assert.equal(worker.effectiveHashMb(), 32);

  let updates = 0;
  const promise = worker.analyze(START_FEN, 10, () => { updates += 1; });
  child.stdout.emit('data', Buffer.from('uciok\nreadyok\nreadyok\n'));
  const burstLines = Array.from({ length: 10 }, (_, idx) => `info depth ${idx + 1} multipv 1 score cp ${(idx + 1) * 4} pv e2e4 e7e5`).join('\n');
  child.stdout.emit('data', Buffer.from(`${burstLines}\nbestmove e2e4\n`));

  const result = await promise;
  assert.equal(result.bestMoveUci, 'e2e4');
  assert.ok(updates <= 2, `Expected <= 2 throttled onUpdate calls during burst, got ${updates}`);

  worker.fail(new Error('done'));
});

test('EnginePool defaults to a 30s idle scale-down delay', () => {
  const pool = new EnginePool('/fake/stockfish', 2);
  assert.equal(pool.scaleDownDelayMs, 30_000);
  pool.shutdown();
});

