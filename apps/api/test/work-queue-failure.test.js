const test = require('node:test');
const assert = require('node:assert/strict');
const { runWorkQueue } = require('../src/work-queue');

// After the first rejection the queue must stop claiming new items:
// remaining workers finish their in-flight item and exit without starting more.

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('a rejection stops other workers from starting new items', async () => {
  const started = [];
  const finish = new Map();
  const gate = (item) => new Promise((resolve) => finish.set(item, resolve));
  const boom = new Error('engine died');
  const processItem = async (item) => {
    started.push(item);
    if (item === 1) throw boom;
    await gate(item);
  };

  const execution = runWorkQueue([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 3, processItem);
  const settled = await execution.catch((error) => error);

  // Three workers claimed 0, 1, 2; item 1 rejected immediately (Promise.all
  // settles as soon as that rejection lands) and the queue rejected.
  assert.deepEqual(started, [0, 1, 2], 'only the first three items were claimed');
  const startedAtRejection = started.length;

  // Let the remaining in-flight items (0 and 2) complete. Workers that go on
  // to claim new items prove the leak this test guards against.
  finish.get(0)();
  finish.get(2)();
  await delay(10);

  assert.equal(started.length - startedAtRejection, 0, `no items may start after the rejection (started: ${started.join(',')})`);
  await assert.rejects(() => execution, (error) => error === boom);
  assert.ok(settled === boom, 'the queue rejects with the original error');
});
