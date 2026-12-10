import test from 'node:test';
import assert from 'node:assert/strict';
import core from '@openchesscoach/core';
import {
  ClientEnginePool,
  computeSafeReviewConcurrency
} from '../src/engine/stockfish-worker-pool.js';
import { compactRatingCacheForStorage, syncChesscom } from '../src/state/account-sync.js';
import { makeAccount } from '../src/state/rating.js';
import { pgnKey, pgnKeyFromParsed } from '../src/state/library.js';

const { replayPgn } = core;

test('computeSafeReviewConcurrency caps WASM worker concurrency safely by hardware profile', () => {
  assert.equal(computeSafeReviewConcurrency({ hardwareConcurrency: 8, deviceMemory: 16, isMobile: true }), 1);
  assert.equal(computeSafeReviewConcurrency({ hardwareConcurrency: 4, deviceMemory: 8, isMobile: false }), 1);
  assert.equal(computeSafeReviewConcurrency({ hardwareConcurrency: 8, deviceMemory: 4, isMobile: false }), 1);
  assert.equal(computeSafeReviewConcurrency({ hardwareConcurrency: 6, deviceMemory: 8, isMobile: false }), 2);
  assert.equal(computeSafeReviewConcurrency({ hardwareConcurrency: 16, deviceMemory: 32, isMobile: false }), 2);
});

test('ClientEnginePool.health() is lazy and terminates idle WASM workers automatically', async () => {
  let spawned = 0;
  let terminated = 0;
  const fakeFactory = () => {
    spawned += 1;
    const listeners = new Map();
    const instance = {
      onmessage: null,
      onerror: null,
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      postMessage(msg) {
        const emit = (line) => {
          instance.onmessage?.({ data: line });
          for (const fn of listeners.get('message') || []) fn({ data: line });
        };
        if (msg === 'uci') queueMicrotask(() => emit('uciok'));
        else if (msg === 'isready') queueMicrotask(() => emit('readyok'));
        else if (String(msg).startsWith('go ')) {
          queueMicrotask(() => {
            emit('info depth 10 seldepth 12 multipv 1 score cp 25 pv e2e4 e7e5');
            emit('bestmove e2e4');
          });
        }
      },
      terminate() {
        terminated += 1;
      }
    };
    return instance;
  };

  const pool = new ClientEnginePool({
    createWorker: fakeFactory,
    isSupported: () => true,
    idleInteractiveMs: 35,
    idleReviewMs: 25
  });

  const healthBefore = await pool.health();
  assert.equal(healthBefore.engine.available, true);
  assert.equal(healthBefore.engine.lazyStart, true);
  assert.equal(healthBefore.engine.workers, 0);
  assert.equal(spawned, 0);

  const result = await pool.analyze('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 10, undefined, undefined, 1);
  assert.equal(result.bestMoveUci, 'e2e4');
  assert.equal(spawned, 1);
  assert.equal(pool.activeWorkers().length, 1);

  await new Promise((resolve) => setTimeout(resolve, 75));
  assert.equal(terminated, 1);
  assert.equal(pool.activeWorkers().length, 0);
});

test('compactRatingCacheForStorage bounds history size per control and strips bulky metadata', () => {
  const makePoints = (count) => Array.from({ length: count }, (_, i) => ({
    gameId: `g-${i}`,
    date: 1700000000000 + i * 1000,
    rating: 1500 + (i % 200),
    result: 'win',
    opponentRating: 1500,
    opponent: `opp${i}`,
    extraHugeField: 'x'.repeat(200)
  }));
  const cache = {
    'acc-1': {
      provider: 'chesscom',
      username: 'hikaru',
      lastSynced: 1700000000000,
      history: {
        blitz: makePoints(3000),
        rapid: makePoints(100),
        bullet: [],
        classical: [],
        daily: []
      }
    }
  };
  const compacted = compactRatingCacheForStorage(cache, 1200);
  assert.equal(compacted['acc-1'].history.blitz.length, 1200);
  assert.equal(compacted['acc-1'].history.rapid.length, 100);
  // Keeps the most recent 1200 points in order
  assert.equal(compacted['acc-1'].history.blitz[0].gameId, 'g-1800');
  assert.equal(compacted['acc-1'].history.blitz[1199].gameId, 'g-2999');
  assert.equal(compacted['acc-1'].history.blitz[0].extraHugeField, undefined);
});

test('pgnKeyFromParsed matches pgnKey output and populates cache consistently', () => {
  const pgn = '[Event "Test"]\n[White "A"]\n[Black "B"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1-0';
  const parsed = replayPgn(pgn);
  const fromParsed = pgnKeyFromParsed(parsed.headers, parsed.records, pgn);
  const direct = pgnKey(pgn);
  assert.equal(fromParsed, direct);
  assert.match(fromParsed, /e4 e5 Nf3 Nc6 Bb5 a6$/);
});

test('syncChesscom uses same-origin credentials on proxy and falls back to direct api.chess.com on proxy auth failure', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url: String(url), credentials: init?.credentials });
    if (String(url).startsWith('/api/rating/')) {
      return { ok: false, status: 401, json: async () => ({}) };
    }
    if (String(url).endsWith('/stats')) {
      return { ok: true, status: 200, json: async () => ({ chess_rapid: { last: { rating: 1221 }, record: { win: 10, loss: 5, draw: 1 } } }) };
    }
    if (String(url).endsWith('/games/archives')) {
      return { ok: true, status: 200, json: async () => ({ archives: ['https://api.chess.com/pub/player/1qschool1/games/2026/12'] }) };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        games: [{
          uuid: 'g-1221',
          rated: true,
          rules: 'chess',
          time_class: 'rapid',
          end_time: 1796254027,
          white: { username: '1qschool1', rating: 1221, result: 'win' },
          black: { username: 'opp', rating: 1200, result: 'resigned' }
        }]
      })
    };
  };
  const entry = await syncChesscom(makeAccount({ provider: 'chesscom', username: '1qschool1' }), null, undefined, {
    fetchImpl,
    wait: async () => {},
    useProxy: true
  });
  assert.equal(entry.ratings.rapid, 1221);
  assert.equal(entry.history.rapid.length, 1);
  // First call hit the same-origin proxy with same-origin credentials, then switched to direct omit.
  assert.equal(seen[0].url, '/api/rating/chesscom/1qschool1/stats');
  assert.equal(seen[0].credentials, 'same-origin');
  assert.equal(seen[1].url, 'https://api.chess.com/pub/player/1qschool1/stats');
  assert.equal(seen[1].credentials, 'omit');
  assert.ok(seen.slice(1).every((item) => item.url.startsWith('https://api.chess.com/') && item.credentials === 'omit'));
});

