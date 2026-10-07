const test = require('node:test');
const assert = require('node:assert/strict');
const { runWorkQueue } = require('../src/work-queue');

test('starts the next queued item as soon as a worker becomes free', async () => {
  const started = [];
  const finish = new Map();
  const execution = runWorkQueue([0, 1, 2], 2, (item) => new Promise((resolve) => {
    started.push(item);
    finish.set(item, resolve);
  }));

  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(started, [0, 1]);

  finish.get(0)();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(started, [0, 1, 2]);

  finish.get(1)();
  finish.get(2)();
  await execution;
});
