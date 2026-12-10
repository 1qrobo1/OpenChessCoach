import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { persistLibrary, readReviewDatabase, LIBRARY_STORAGE_KEY } from '../src/state/library.js';

// ---------------------------------------------------------------------------
// Hand-written mock IndexedDB (no dependencies).
//
// The production race: persistLibrary() opens its own IndexedDB connection per
// call, so two saves can be in flight at once. Real IndexedDB never guarantees
// that two independent connections commit in the order the saves were
// requested. This mock exposes the same surface the module uses (open
// requests, transactions, store get/put, completion callbacks) and lets the
// test decide exactly when each connection opens and when each transaction
// commits, so the "older snapshot lands last" ordering can be reproduced
// deterministically.
// ---------------------------------------------------------------------------

class FakeRequest {
  constructor() {
    this.result = undefined;
    this.error = null;
    this.onsuccess = null;
    this.onerror = null;
    this.onupgradeneeded = null;
  }
  settle(result) {
    this.result = result;
    if (this.onupgradeneeded) this.onupgradeneeded({ type: 'upgradeneeded' });
    if (this.onsuccess) this.onsuccess({ type: 'success' });
  }
}

class FakeTransaction {
  constructor(stores, mode, mock) {
    this.stores = stores;
    this.mode = mode;
    this.mock = mock;
    this.operations = [];
    this.oncomplete = null;
    this.onerror = null;
    this.onabort = null;
  }
  objectStore() {
    const transaction = this;
    return {
      get(key) {
        const request = new FakeRequest();
        transaction.operations.push({ kind: 'get', request, key });
        return request;
      },
      put(value, key) {
        const request = new FakeRequest();
        transaction.operations.push({ kind: 'put', request, key, value });
        return request;
      },
    };
  }
  commit() {
    const store = this.stores.get('state');
    for (const operation of this.operations) {
      if (operation.kind === 'get') {
        operation.request.settle(store.get(operation.key));
      } else {
        store.set(operation.key, operation.value);
        operation.request.settle(undefined);
      }
    }
    this.operations = [];
    if (this.mode === 'readwrite') this.mock.writeCount += 1;
    if (this.oncomplete) this.oncomplete({ type: 'complete' });
  }
}

class MockIndexedDB {
  constructor() {
    this.openRequests = [];
    this.storesByName = new Map();
    this.pendingTransactions = [];
    this.writeCount = 0;
  }
  open(name) {
    const request = new FakeRequest();
    this.openRequests.push({ request, name });
    return request;
  }
  connect(name) {
    if (!this.storesByName.has(name)) this.storesByName.set(name, new Map([['state', new Map()]]));
    const stores = this.storesByName.get(name);
    const mock = this;
    return {
      createObjectStore(storeName) {
        if (!stores.has(storeName)) stores.set(storeName, new Map());
        return stores.get(storeName);
      },
      transaction(storeName, mode) {
        const transaction = new FakeTransaction(stores, mode, mock);
        mock.pendingTransactions.push(transaction);
        return transaction;
      },
      close() { /* per-connection bookkeeping only; nothing to release */ },
    };
  }
  // Releases every pending open() call, newest call first. This models the
  // real-world case where the connection for a later save becomes ready before
  // the connection for an earlier save.
  resolveOpenRequestsNewestFirst() {
    while (this.openRequests.length) {
      const entry = this.openRequests.pop();
      entry.request.settle(this.connect(entry.name));
    }
  }
  // Commits every pending transaction. 'oldest-first' is the order a
  // well-behaved browser would use for transactions created in sequence;
  // 'newest-first' forces the reverse when a second save raced an in-flight
  // one.
  commitTransactions(direction) {
    const queue = this.pendingTransactions.splice(0);
    if (direction === 'newest-first') queue.reverse();
    for (const transaction of queue) transaction.commit();
  }
  committedReviews() {
    return this.storesByName.get('openchesscoach').get('state').get('reviews');
  }
}

// ---------------------------------------------------------------------------
// Test harness
// ---------------------------------------------------------------------------

let mock;
let storage;

function installGlobal(name, value) {
  Object.defineProperty(globalThis, name, { value, writable: true, configurable: true, enumerable: true });
}

function createLocalStorage() {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { data.set(key, String(value)); },
    removeItem: (key) => { data.delete(key); },
  };
}

beforeEach(() => {
  mock = new MockIndexedDB();
  storage = createLocalStorage();
  installGlobal('window', { indexedDB: mock });
  installGlobal('localStorage', storage);
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

// Lets every queued persist step advance: queued flushes and promise
// continuations run on microtasks (covered by the ticks), open requests are
// released newest-first, and transactions are committed in the requested
// direction. Returns once no mock work is left.
async function settle(direction) {
  for (let round = 0; round < 200; round += 1) {
    await tick();
    mock.resolveOpenRequestsNewestFirst();
    await tick();
    mock.commitTransactions(direction);
    await tick();
    if (!mock.openRequests.length && !mock.pendingTransactions.length) return;
  }
  throw new Error('mock IndexedDB did not settle within 200 rounds');
}

const olderReview = [{ id: 1, review: { pgn: '1. e4 e5 2. Nf3 Nc6' } }];
const newerReview = [
  { id: 1, review: { pgn: '1. e4 e5 2. Nf3 Nc6' } },
  { id: 2, review: { pgn: '1. d4 d5 2. c4 e6' } },
];

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test('two same-tick saves keep the newest snapshot in IndexedDB and localStorage', async () => {
  const first = persistLibrary(olderReview);
  const second = persistLibrary(newerReview);

  await settle('oldest-first');

  assert.deepEqual(mock.committedReviews(), newerReview);
  assert.deepEqual(JSON.parse(storage.getItem(LIBRARY_STORAGE_KEY)), newerReview);

  const read = readReviewDatabase();
  await settle('oldest-first');
  assert.deepEqual(await read, newerReview);

  assert.equal(await first, '');
  assert.equal(await second, '');
});

test('a save started during an in-flight write still lands last', async () => {
  const first = persistLibrary(olderReview);
  await tick();
  mock.resolveOpenRequestsNewestFirst();
  await tick();
  assert.equal(mock.pendingTransactions.length, 1);

  const second = persistLibrary(newerReview);

  await settle('newest-first');

  assert.deepEqual(mock.committedReviews(), newerReview);
  assert.deepEqual(JSON.parse(storage.getItem(LIBRARY_STORAGE_KEY)), newerReview);
  assert.equal(await first, '');
  assert.equal(await second, '');
});

test('same-tick saves coalesce into a single IndexedDB write of the latest snapshot', async () => {
  const snapshots = [1, 2, 3, 4].map((id) => [{ id, review: { pgn: `game ${id}` } }]);
  const saves = snapshots.map((snapshot) => persistLibrary(snapshot));

  await settle('oldest-first');

  assert.equal(mock.writeCount, 1);
  assert.deepEqual(mock.committedReviews(), snapshots[3]);
  for (const save of saves) assert.equal(await save, '');
});

test('three account imports fire concurrent saves without losing a review', async () => {
  const accountA = Array.from({ length: 5 }, (_, index) => ({ id: index + 1, title: `A${index}`, review: { pgn: `A game ${index}` } }));
  const accountB = Array.from({ length: 5 }, (_, index) => ({ id: 100 + index, title: `B${index}`, review: { pgn: `B game ${index}` } }));
  const accountC = Array.from({ length: 5 }, (_, index) => ({ id: 200 + index, title: `C${index}`, review: { pgn: `C game ${index}` } }));
  const cumulative = [accountA, [...accountA, ...accountB], [...accountA, ...accountB, ...accountC]];

  const saves = cumulative.map((snapshot) => persistLibrary(snapshot));
  await settle('newest-first');

  const committed = mock.committedReviews();
  assert.equal(committed.length, 15, 'all reviews from all three accounts are present');
  assert.deepEqual(new Set(committed.map((item) => item.title)), new Set([...accountA, ...accountB, ...accountC].map((item) => item.title)));
  assert.deepEqual(JSON.parse(storage.getItem(LIBRARY_STORAGE_KEY)), cumulative[2]);
  for (const save of saves) assert.equal(await save, '');
});

test('falls back to localStorage with a warning when IndexedDB is unavailable', async () => {
  installGlobal('window', {});
  const library = [{ id: 1, review: { pgn: '1. e4 e5' } }];

  const warning = await persistLibrary(library);

  assert.equal(warning, 'IndexedDB is unavailable; reviews are using smaller browser storage and may reach its quota sooner.');
  assert.deepEqual(JSON.parse(storage.getItem(LIBRARY_STORAGE_KEY)), library);
});
