const test = require('node:test');
const assert = require('node:assert/strict');
const { runWorkQueue } = require('../src/work-queue');

// Concurrency bounds, validation, and cancellation-pathway tests for runWorkQueue.

test('never runs more tasks than the concurrency cap', async () => {
  const items = Array.from({ length: 12 }, (_, index) => index);
  let inFlight = 0;
  let peak = 0;
  const processed = [];
  await runWorkQueue(items, 3, async (item) => {
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 10));
    processed.push(item);
    inFlight -= 1;
  });
  assert.ok(peak <= 3, `peak in-flight ${peak} must not exceed the cap of 3`);
  assert.equal(processed.length, 12, 'every item is processed exactly once');
  assert.deepEqual([...processed].sort((a, b) => a - b), items);
});

test('concurrency 1 processes items strictly one at a time', async () => {
  let inFlight = 0;
  let peak = 0;
  const order = [];
  await runWorkQueue([0, 1, 2, 3], 1, async (item) => {
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    order.push(`start ${item}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
    order.push(`end ${item}`);
    inFlight -= 1;
  });
  assert.equal(peak, 1);
  assert.deepEqual(order, ['start 0', 'end 0', 'start 1', 'end 1', 'start 2', 'end 2', 'start 3', 'end 3']);
});

test('an empty item list completes without work', async () => {
  let calls = 0;
  await runWorkQueue([], 3, async () => { calls += 1; });
  assert.equal(calls, 0);
});

test('rejects invalid arguments without running anything', async () => {
  let calls = 0;
  const processor = async () => { calls += 1; };
  await assert.rejects(() => runWorkQueue(null, 2, processor), TypeError);
  await assert.rejects(() => runWorkQueue([1], 0, processor), RangeError);
  await assert.rejects(() => runWorkQueue([1], 1.5, processor), RangeError);
  await assert.rejects(() => runWorkQueue([1], -1, processor), RangeError);
  await assert.rejects(() => runWorkQueue([1], 2, 'not a function'), TypeError);
  assert.equal(calls, 0);
});

test('a failing task rejects the queue with the original error and stops its worker', async () => {
  const started = [];
  const boom = new Error('engine died');
  await assert.rejects(
    () => runWorkQueue([0, 1, 2, 3], 1, async (item) => {
      started.push(item);
      if (item === 1) throw boom;
    }),
    (error) => error === boom
  );
  assert.deepEqual(started, [0, 1], 'items after the failure are not claimed by the stopped worker');
});

test('an aborted analysis rejects through the queue like a cancellation', async () => {
  // This mirrors how reviewGame cancels: the underlying analyze() rejects on
  // the abort signal, the rejection propagates through processItem, and the
  // queue surfaces it as a review failure.
  const controller = new AbortController();
  const started = [];
  const execution = runWorkQueue([0, 1, 2], 1, async (item) => {
    started.push(item);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, 50);
      controller.signal.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('Analysis cancelled')); }, { once: true });
    });
  });
  setTimeout(() => controller.abort(), 10);
  await assert.rejects(() => execution, /Analysis cancelled/);
  assert.deepEqual(started, [0], 'the first item was in flight when the abort rejected it');
});
