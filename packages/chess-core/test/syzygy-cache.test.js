'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSyzygyFenCache } = require('../src/syzygy-probe');

function createMockIndexedDB() {
  const backing = new Map();
  let openCount = 0;
  let lastDb = null;

  const indexedDBImpl = {
    open() {
      openCount += 1;
      const req = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null };
      queueMicrotask(() => {
        const db = {
          closed: false,
          onclose: null,
          onversionchange: null,
          objectStoreNames: { contains: () => true },
          close() { this.closed = true; },
          transaction(_storeName, _mode) {
            if (this.closed) throw new Error('InvalidStateError: database is closed');
            return {
              objectStore() {
                return {
                  get(key) {
                    const r = { result: backing.get(key), onsuccess: null, onerror: null };
                    queueMicrotask(() => r.onsuccess?.());
                    return r;
                  },
                  put(val, key) {
                    backing.set(key, val);
                    const r = { result: key, onsuccess: null, onerror: null };
                    queueMicrotask(() => r.onsuccess?.());
                    return r;
                  },
                  count() {
                    const r = { result: backing.size, onsuccess: null, onerror: null };
                    queueMicrotask(() => r.onsuccess?.());
                    return r;
                  },
                  openCursor() {
                    const keys = Array.from(backing.keys());
                    let idx = 0;
                    const r = { result: null, onsuccess: null, onerror: null };
                    const step = () => {
                      if (idx >= keys.length) {
                        r.result = null;
                        r.onsuccess?.();
                        return;
                      }
                      const key = keys[idx];
                      idx += 1;
                      r.result = {
                        key,
                        delete() { backing.delete(key); },
                        continue() { queueMicrotask(step); }
                      };
                      r.onsuccess?.();
                    };
                    queueMicrotask(step);
                    return r;
                  }
                };
              }
            };
          }
        };
        lastDb = db;
        req.result = db;
        req.onsuccess?.();
      });
      return req;
    }
  };

  return {
    indexedDBImpl,
    backing,
    getOpenCount: () => openCount,
    getLastDb: () => lastDb
  };
}

test('createSyzygyFenCache enforces true LRU memory bound', async () => {
  const cache = createSyzygyFenCache({
    indexedDBImpl: undefined,
    maxMemoryEntries: 3
  });

  await cache.set('fen-1', { category: 'win', moves: [] });
  await cache.set('fen-2', { category: 'draw', moves: [] });
  await cache.set('fen-3', { category: 'loss', moves: [] });

  // Touch fen-1 so fen-2 becomes the least-recently-used entry
  const hit = await cache.get('fen-1');
  assert.equal(hit.category, 'win');

  await cache.set('fen-4', { category: 'win', moves: [] });

  assert.equal(cache.memory.size, 3);
  assert.equal(cache.memory.has('fen-2'), false);
  assert.equal(cache.memory.has('fen-1'), true);
  assert.equal(cache.memory.has('fen-3'), true);
  assert.equal(cache.memory.has('fen-4'), true);
});

test('createSyzygyFenCache prunes IndexedDB entries past maxIdbEntries and recovers after db.onclose', async () => {
  const mock = createMockIndexedDB();
  const cache = createSyzygyFenCache({
    indexedDBImpl: mock.indexedDBImpl,
    maxMemoryEntries: 2,
    maxIdbEntries: 3,
    idbPruneInterval: 2
  });

  for (let i = 1; i <= 6; i += 1) {
    await cache.set(`fen-${i}`, { category: 'draw', moves: [] });
  }

  assert.equal(cache.memory.size, 2);
  assert.ok(mock.backing.size <= 3, `Expected IDB size <= 3 after prune, got ${mock.backing.size}`);
  assert.equal(mock.getOpenCount(), 1);

  // Simulate browser closing the IndexedDB connection (e.g. background eviction)
  const db = mock.getLastDb();
  db.closed = true;
  db.onclose();

  // Next read/write reopens the connection seamlessly
  await cache.set('fen-after-close', { category: 'win', moves: [] });
  assert.equal(mock.getOpenCount(), 2);
  assert.equal(mock.backing.has('fen-after-close'), true);
});
