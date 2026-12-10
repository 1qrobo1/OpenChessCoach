const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { UciWorker, EnginePool, EngineError, ENGINE_ERROR_CODES } = require('../src/engine');

function fakeChild() {
  const child = new EventEmitter();
  child.stdin = new EventEmitter();
  child.stdin.write = () => true;
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.killed = false;
  child.exitCode = null;
  child.kill = () => { child.killed = true; };
  return child;
}

function activeWorker(turn = 'w') {
  let resolve;
  let reject;
  const result = new Promise((res, rej) => { resolve = res; reject = rej; });
  const worker = new UciWorker('stockfish');
  worker.runNext = () => {};
  worker.active = {
    id: 1,
    phase: 'searching',
    turn,
    sideCp: 0,
    reachedDepth: 0,
    depth: 14,
    linesByPv: new Map(),
    resolve,
    reject,
    timeout: setTimeout(() => {}, 10000)
  };
  return { worker, result };
}

const isCode = (code) => (error) => error instanceof EngineError && error.code === code;

test('an engine that never answers uciok fails with ENGINE_TIMEOUT', async () => {
  const realSetTimeout = global.setTimeout;
  const timers = [];
  global.setTimeout = (callback, delay) => {
    const timer = { callback, delay, unref() {} };
    timers.push(timer);
    return timer;
  };
  try {
    const child = fakeChild();
    const worker = new UciWorker('unused', { spawnProcess: () => child });
    const pending = worker.analyze('8/8/8/8/8/8/4k3/4K2R w - - 0 1', 5);
    const initialization = timers.find((timer) => timer.delay === 10000);
    assert.ok(initialization, 'a 10 s initialization timer is armed');
    initialization.callback();
    await assert.rejects(pending, isCode(ENGINE_ERROR_CODES.ENGINE_TIMEOUT));
    assert.equal(child.killed, true);
  } finally {
    global.setTimeout = realSetTimeout;
  }
});

test('an engine process exiting fails pending work with ENGINE_UNAVAILABLE and keeps the message', async () => {
  const child = fakeChild();
  const worker = new UciWorker('unused', { spawnProcess: () => child });
  const pending = worker.analyze('8/8/8/8/8/8/4k3/4K2R w - - 0 1', 5);
  child.emit('exit');
  await assert.rejects(pending, (error) => isCode(ENGINE_ERROR_CODES.ENGINE_UNAVAILABLE)(error) && /Engine exited/.test(error.message));
});

test('a bestmove without any evaluation fails with ENGINE_NO_EVAL', async () => {
  const { worker, result } = activeWorker('w');
  worker.consume('bestmove d7d5\n');
  await assert.rejects(result, (error) => isCode(ENGINE_ERROR_CODES.ENGINE_NO_EVAL)(error) && /Engine returned no evaluation/.test(error.message));
});

test('a FEN containing a newline fails with INVALID_FEN before engine work', async () => {
  const worker = new UciWorker('unused');
  await assert.rejects(
    worker.analyze('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0\n1', 5),
    (error) => isCode(ENGINE_ERROR_CODES.INVALID_FEN)(error) && error.message === 'Invalid FEN'
  );
});

test('an already aborted signal fails with ABORTED', async () => {
  const pool = new EnginePool('unused', 1, () => ({ analyze: () => new Promise(() => {}), fail: () => {} }));
  const controller = new AbortController();
  controller.abort();
  try {
    await assert.rejects(
      pool.analyze('8/8/8/8/8/8/4k3/4K2R w - - 0 1', 5, undefined, controller.signal),
      (error) => isCode(ENGINE_ERROR_CODES.ABORTED)(error) && error.message === 'Analysis cancelled'
    );
  } finally {
    pool.shutdown();
  }
});

test('a shut-down pool fails new work with ENGINE_UNAVAILABLE', async () => {
  const pool = new EnginePool('unused', 1, () => ({ analyze: () => new Promise(() => {}), fail: () => {} }));
  pool.shutdown();
  await assert.rejects(
    pool.analyze('8/8/8/8/8/8/4k3/4K2R w - - 0 1', 5),
    (error) => isCode(ENGINE_ERROR_CODES.ENGINE_UNAVAILABLE)(error) && /Engine shut down/.test(error.message)
  );
});
