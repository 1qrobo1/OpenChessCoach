const test = require('node:test');
const assert = require('node:assert/strict');
const { EnginePool, UciWorker, engineStatus } = require('../src/engine');

function createManualTimers() {
  const timers = [];
  return {
    timers,
    setTimeoutFn(callback, delay) {
      const timer = { callback, delay, cancelled: false, fired: false };
      timers.push(timer);
      return timer;
    },
    clearTimeoutFn(timer) { timer.cancelled = true; },
    runNext() {
      const timer = timers.find((candidate) => !candidate.cancelled && !candidate.fired);
      assert.ok(timer, 'expected a pending timer');
      timer.fired = true;
      timer.callback();
      return timer;
    }
  };
}

function controlledWorkerFactory(started, retired) {
  return () => ({
    analyze: (fen) => new Promise((resolve, reject) => started.push({ fen, resolve, reject })),
    fail: () => retired.push(true)
  });
}

test('streams iterative score and best-move updates in White perspective', async () => {
  const worker = new UciWorker('stockfish');
  const updates = [];
  let complete;
  const result = new Promise((resolve) => { complete = resolve; });
  worker.runNext = () => {};
  worker.active = {
    phase: 'searching',
    turn: 'b',
    sideCp: 0,
    reachedDepth: 0,
    resolve: complete,
    onUpdate: (update) => updates.push(update),
    timeout: setTimeout(() => {}, 10000)
  };

  worker.consume('info depth 1 score cp 43 pv e7e5\ninfo depth 2 score cp -18 pv d7d5\nbestmove d7d5\n');
  const final = await result;

  assert.deepEqual(updates.map(({ depth, score, bestMoveUci }) => ({ depth, score, bestMoveUci })), [
    { depth: 1, score: '-0.4', bestMoveUci: 'e7e5' },
    { depth: 2, score: '+0.2', bestMoveUci: 'd7d5' }
  ]);
  assert.equal(final.score, '+0.2');
  assert.equal(final.bestMoveUci, 'd7d5');
});

test('reports a checkmated position as a mate-0 evaluation instead of 0.0', async () => {
  const worker = new UciWorker('stockfish');
  let complete;
  const result = new Promise((resolve) => { complete = resolve; });
  worker.runNext = () => {};
  worker.active = {
    phase: 'searching',
    turn: 'b',
    sideCp: 0,
    reachedDepth: 0,
    resolve: complete,
    onUpdate: () => {},
    timeout: setTimeout(() => {}, 10000)
  };

  worker.consume('info depth 0 score mate 0\nbestmove (none)\n');
  const final = await result;

  // Black is to move and mated, so White has the forced win.
  assert.equal(final.rawCp, 10000);
  assert.equal(final.score, '#M0');
});

test('returns MultiPV alternatives in White perspective without streaming secondary lines as top moves', async () => {
  const worker = new UciWorker('stockfish');
  const updates = [];
  let complete;
  const result = new Promise((resolve) => { complete = resolve; });
  worker.runNext = () => {};
  worker.active = {
    phase: 'searching',
    turn: 'b',
    sideCp: 0,
    reachedDepth: 0,
    linesByPv: new Map(),
    resolve: complete,
    onUpdate: (update) => updates.push(update),
    timeout: setTimeout(() => {}, 10000)
  };

  worker.consume('info depth 5 multipv 1 score cp 120 pv e7e5\ninfo depth 5 multipv 2 score cp 20 pv d7d5\ninfo depth 5 multipv 3 score cp -30 pv g8f6\nbestmove e7e5\n');
  const final = await result;

  assert.deepEqual(updates.map(({ bestMoveUci }) => bestMoveUci), ['e7e5']);
  assert.deepEqual(final.alternatives.map(({ rank, rawCp, bestMoveUci }) => ({ rank, rawCp, bestMoveUci })), [
    { rank: 1, rawCp: -120, bestMoveUci: 'e7e5' },
    { rank: 2, rawCp: -20, bestMoveUci: 'd7d5' },
    { rank: 3, rawCp: 30, bestMoveUci: 'g8f6' }
  ]);
});

test('engine pool gives interactive work priority over queued batch work', async () => {
  const started = [];
  const pool = new EnginePool('unused', 2, () => ({
    analyze: (fen) => new Promise((resolve, reject) => started.push({ fen, resolve, reject })),
    fail: () => {}
  }));
  const batchOne = pool.analyze('batch-one', 10, undefined, undefined, 'batch');
  const batchTwo = pool.analyze('batch-two', 10, undefined, undefined, 'batch');
  const batchThree = pool.analyze('batch-three', 10, undefined, undefined, 'batch');
  const interactive = pool.analyze('interactive', 10);

  assert.deepEqual(started.map((job) => job.fen), ['batch-one', 'batch-two']);
  started[0].resolve('done');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(started.map((job) => job.fen), ['batch-one', 'batch-two', 'interactive']);
  started[2].resolve('done');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(started.map((job) => job.fen), ['batch-one', 'batch-two', 'interactive', 'batch-three']);
  started[1].resolve('done');
  started[3].resolve('done');
  assert.deepEqual(await Promise.all([batchOne, batchTwo, batchThree, interactive]), ['done', 'done', 'done', 'done']);
  pool.shutdown();
});

test('engine pool lets batch work advance during sustained interactive traffic', async () => {
  const started = [];
  const pool = new EnginePool('unused', 1, () => ({
    analyze: (fen) => new Promise((resolve, reject) => started.push({ fen, resolve, reject })),
    fail: () => {}
  }));
  const interactive = ['interactive-one', 'interactive-two', 'interactive-three', 'interactive-four']
    .map((fen) => pool.analyze(fen));
  const batch = pool.analyze('batch', 10, undefined, undefined, 'batch');

  const expectedSequence = ['interactive-one', 'interactive-two', 'interactive-three', 'batch', 'interactive-four'];
  assert.equal(started[0].fen, expectedSequence[0]);
  for (let index = 0; index < expectedSequence.length - 1; index += 1) {
    started.at(-1).resolve('done');
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(started.at(-1).fen, expectedSequence[index + 1]);
  }
  started.at(-1).resolve('done');
  started.at(-1).resolve('done');
  assert.deepEqual(await Promise.all([...interactive, batch]), ['done', 'done', 'done', 'done', 'done']);
  pool.shutdown();
});

test('engine pool caps worker count at ten and lets queued work be cancelled', async () => {
  const started = [];
  const pool = new EnginePool('unused', 12, () => ({
    analyze: (fen) => new Promise((resolve, reject) => started.push({ fen, resolve, reject })),
    fail: () => {}
  }));
  const active = Array.from({ length: 10 }, (_, index) => pool.analyze(`active-${index}`));
  assert.equal(pool.workers.length, 10);
  const controller = new AbortController();
  const cancelled = pool.analyze('cancelled', 10, undefined, controller.signal, 'batch');
  controller.abort();
  await assert.rejects(cancelled, /Analysis cancelled/);
  assert.equal(started.length, 10);
  started.forEach((job) => job.resolve('done'));
  assert.deepEqual(await Promise.all(active), Array(10).fill('done'));
  pool.shutdown();
});

test('one analysis creates only one worker', async () => {
  const started = [];
  const retired = [];
  const timers = createManualTimers();
  const pool = new EnginePool('unused', 6, controlledWorkerFactory(started, retired), {
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn
  });
  assert.equal(pool.workers.length, 0);

  const result = pool.analyze('single');
  assert.equal(pool.workers.length, 1);
  assert.deepEqual(started.map((job) => job.fen), ['single']);
  started[0].resolve('done');
  assert.equal(await result, 'done');
  assert.equal(pool.workers.length, 1);
  pool.shutdown();
});

test('queue pressure scales workers up to the configured ceiling', async () => {
  const started = [];
  const retired = [];
  const pool = new EnginePool('unused', 4, controlledWorkerFactory(started, retired));
  const jobs = Array.from({ length: 6 }, (_, index) => pool.analyze(`job-${index}`));

  assert.equal(pool.workers.length, 4);
  assert.equal(pool.busyWorkers.size, 4);
  assert.equal(started.length, 4);
  started.slice(0, 4).forEach((job) => job.resolve('done'));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(started.map((job) => job.fen), ['job-0', 'job-1', 'job-2', 'job-3', 'job-4', 'job-5']);
  started.slice(4).forEach((job) => job.resolve('done'));
  assert.deepEqual(await Promise.all(jobs), Array(6).fill('done'));
  pool.shutdown();
});

test('idle workers retire after the cooldown', async () => {
  const started = [];
  const retired = [];
  const timers = createManualTimers();
  const pool = new EnginePool('unused', 3, controlledWorkerFactory(started, retired), {
    scaleDownDelayMs: 60000,
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn
  });
  const result = pool.analyze('idle-after');
  started[0].resolve('done');
  await result;
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(timers.timers[0].delay, 60000);
  assert.equal(pool.workers.length, 1);
  timers.runNext();
  assert.equal(pool.workers.length, 0);
  assert.equal(pool.available.length, 0);
  assert.equal(retired.length, 1);
  pool.shutdown();
});

test('new demand cancels a pending idle-retirement timer', async () => {
  const started = [];
  const retired = [];
  const timers = createManualTimers();
  const pool = new EnginePool('unused', 3, controlledWorkerFactory(started, retired), {
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn
  });
  const first = pool.analyze('first');
  started[0].resolve('done');
  await first;
  await new Promise((resolve) => setImmediate(resolve));
  const staleTimer = timers.timers[0];

  const second = pool.analyze('second');
  assert.equal(staleTimer.cancelled, true);
  assert.equal(pool.workers.length, 1);
  staleTimer.callback();
  assert.equal(pool.workers.length, 1);
  assert.equal(retired.length, 0);
  started[1].resolve('done');
  await second;
  pool.shutdown();
});

test('queued analysis fails after the start deadline instead of waiting for a stuck worker', async () => {
  const pool = new EnginePool('unused', 1, () => ({
    analyze: () => new Promise(() => {}),
    fail: () => {},
    isReady: () => false
  }), { startTimeoutMs: 40 });
  const first = pool.analyze('first');
  const second = pool.analyze('second');
  await assert.rejects(second, /did not start analysis/i);
  assert.equal(pool.interactiveQueue.length, 0);
  pool.shutdown();
  void first;
});

test('a second analysis queues behind one busy worker and reports its position', async () => {
  const started = [];
  const queueEvents = [];
  const pool = new EnginePool('unused', 1, controlledWorkerFactory(started, []));
  const first = pool.analyze('first');
  const second = pool.analyze('second', 10, undefined, undefined, 'interactive', 1, (event) => queueEvents.push(event));

  assert.equal(pool.busyWorkers.size, 1);
  assert.equal(pool.interactiveQueue.length, 1);
  assert.equal(queueEvents.at(-1).message, "You're next in line.");
  assert.equal(queueEvents.at(-1).ahead, 0);

  started[0].resolve('done');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(started[1].fen, 'second');
  assert.equal(queueEvents.at(-1).message, 'Starting analysis now.');
  started[1].resolve('done');
  assert.deepEqual(await Promise.all([first, second]), ['done', 'done']);
  pool.shutdown();
});

test('one real Stockfish worker queues a second analysis and completes both', { skip: !engineStatus().binaryExists, timeout: 60000 }, async () => {
  const pool = new EnginePool(engineStatus().path, 1);
  const queueEvents = [];
  try {
    const first = pool.analyze('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 18);
    const second = pool.analyze('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', 2, undefined, undefined, 'interactive', 1, (event) => queueEvents.push(event));
    assert.equal(pool.busyWorkers.size, 1);
    assert.equal(pool.interactiveQueue.length, 1);
    assert.equal(queueEvents[0].message, "You're next in line.");
    const [firstResult, secondResult] = await Promise.all([first, second]);
    assert.match(firstResult.bestMoveUci, /^[a-h][1-8][a-h][1-8][qrbn]?$/);
    assert.match(secondResult.bestMoveUci, /^[a-h][1-8][a-h][1-8][qrbn]?$/);
    assert.equal(pool.interactiveQueue.length, 0);
  } finally { pool.shutdown(); }
});

test('a timed probe skips busy work and never respawns an idle-retired worker', { skip: !engineStatus().binaryExists, timeout: 30000 }, async () => {
  const started = [];
  const timers = createManualTimers();
  const pool = new EnginePool(engineStatus().path, 2, controlledWorkerFactory(started, []), {
    scaleDownDelayMs: 1000,
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn
  });
  const busy = pool.analyze('busy');
  await pool.probe();
  assert.equal(started.length, 1, 'a probe must not start another search while a worker is busy');

  started[0].resolve('done');
  await busy;
  await new Promise((resolve) => setImmediate(resolve));
  timers.runNext();
  assert.equal(pool.workers.length, 0);
  assert.equal(pool.status().lazyStart, true);

  await pool.probe();
  assert.equal(pool.workers.length, 0, 'the timed probe must not resurrect an idle-retired worker');
  const lazy = pool.analyze('lazy-start');
  assert.equal(started.length, 2, 'demand must still spawn a worker lazily');
  started[1].resolve('done');
  await lazy;
  pool.shutdown();
});

test('a missing binary reports the exact path and the fix', () => {
  const missing = 'C:/definitely-not-here/stockfish.exe';
  const pool = new EnginePool(missing, 1);
  const status = pool.status();
  assert.equal(status.available, false);
  assert.equal(status.binaryExists, false);
  assert.equal(status.path, missing);
  assert.match(status.hint, /definitely-not-here/);
  assert.match(status.hint, /STOCKFISH_PATH/);
  pool.shutdown();
});

test('scale-down retires idle workers but lets active work finish', async () => {
  const started = [];
  const retired = [];
  const timers = createManualTimers();
  const pool = new EnginePool('unused', 4, controlledWorkerFactory(started, retired), {
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn
  });
  const jobs = Array.from({ length: 4 }, (_, index) => pool.analyze(`job-${index}`));
  started.slice(1).forEach((job) => job.resolve('done'));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(pool.busyWorkers.size, 1);
  timers.runNext();
  assert.equal(pool.workers.length, 1);
  assert.equal(pool.busyWorkers.size, 1);
  assert.equal(retired.length, 3);

  started[0].resolve('done');
  assert.deepEqual(await Promise.all(jobs), Array(4).fill('done'));
  pool.shutdown();
});

test('independent Stockfish workers analyze positions concurrently', { skip: !engineStatus().binaryExists, timeout: 30000 }, async () => {
  const pool = new EnginePool(engineStatus().path, 2);
  try {
    const first = pool.analyze('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 5, undefined, undefined, 'interactive', 3);
    const second = pool.analyze('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', 5);
    assert.equal(pool.available.length, 0);
    const results = await Promise.all([first, second]);
    assert.equal(results.every((result) => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(result.bestMoveUci)), true);
    assert.equal(results[0].alternatives.length >= 2, true);
    assert.equal(results[0].alternatives[0].bestMoveUci, results[0].bestMoveUci);
  } finally { pool.shutdown(); }
});

test('rejects FEN strings containing line breaks before any engine work is queued', async () => {
  const started = [];
  const pool = new EnginePool('unused', 1, () => ({
    analyze: (fen) => new Promise((resolve, reject) => started.push({ fen, resolve, reject })),
    fail: () => {}
  }));
  await assert.rejects(
    pool.analyze('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0\n1', 5),
    /Invalid FEN/
  );
  await assert.rejects(
    pool.analyze('8/8/8/8/8/8/4k3/4K2R w - - 0 1\r\n', 5),
    /Invalid FEN/
  );
  assert.equal(started.length, 0);
  assert.equal(pool.interactiveQueue.length, 0);
  pool.shutdown();
});

test('a write error on a dead engine stdin fails the worker without crashing the process', async () => {
  const { EventEmitter } = require('node:events');
  const child = new EventEmitter();
  child.stdin = new EventEmitter();
  child.stdin.write = () => false;
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.killed = false;
  child.exitCode = null;
  child.kill = () => { child.killed = true; };

  const worker = new UciWorker('unused', { spawnProcess: () => child });
  const pending = worker.analyze('8/8/8/8/8/8/4k3/4K2R w - - 0 1', 5);
  assert.equal(worker.queue.length, 1);

  // Unhandled EventEmitter 'error' events throw synchronously; a missing
  // listener here would crash the test runner.
  child.stdin.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }));
  await assert.rejects(pending, /write EPIPE/);
  assert.equal(worker.queue.length, 0);
  assert.equal(child.killed, true);
});

test('stderr output from the engine is drained and ignored', async () => {
  const { EventEmitter } = require('node:events');
  const child = new EventEmitter();
  child.stdin = new EventEmitter();
  child.stdin.write = () => false;
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.killed = false;
  child.exitCode = null;
  child.kill = () => { child.killed = true; };

  const worker = new UciWorker('unused', { spawnProcess: () => child });
  const pending = worker.analyze('8/8/8/8/8/8/4k3/4K2R w - - 0 1', 5);
  // Without the drain listener this data would accumulate in the OS pipe;
  // emitting more than a pipe buffer's worth must not hang or reject.
  child.stderr.emit('data', Buffer.alloc(128 * 1024, 'x'));
  assert.equal(worker.queue.length, 1);
  child.emit('exit');
  await assert.rejects(pending, /Engine exited/);
});

test('stops Stockfish when a streaming analysis client disconnects', async () => {
  const worker = new UciWorker('stockfish');
  const commands = [];
  const controller = new AbortController();
  worker.process = { killed: false, stdin: { write: (command) => commands.push(command) } };
  worker.runNext = function runNext() {
    if (this.active || !this.queue.length) return;
    const item = this.queue.shift();
    this.active = { ...item, turn: 'w', phase: 'searching', sideCp: 0, reachedDepth: 1, timeout: setTimeout(() => {}, 10000) };
  };
  const analysis = worker.analyze('8/8/8/8/8/8/4k3/4K2R w - - 0 1', 18, undefined, controller.signal);

  controller.abort();
  assert.equal(commands.includes('stop\n'), true);
  worker.consume('bestmove h1h2\n');
  await assert.rejects(analysis, /Analysis cancelled/);
});

test('reports a cold pool as warming up before the first successful probe', () => {
  const pool = new EnginePool(process.execPath, 1);
  const status = pool.status();
  assert.equal(status.available, false);
  assert.equal(status.warmingUp, true);
  pool.shutdown();
});

test('reports an on-demand wake after idle retirement as warming, not offline', () => {
  const pool = new EnginePool(process.execPath, 1);
  pool.health.lastSuccessAt = new Date().toISOString();
  pool.health.waking = true;
  const status = pool.status();
  assert.equal(status.available, false);
  assert.equal(status.warmingUp, true, 'a starting worker must not read as a dead engine');
  assert.equal(status.lazyStart, false);
  pool.shutdown();
});
