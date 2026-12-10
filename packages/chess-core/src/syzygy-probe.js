'use strict';

// Remote Syzygy 7-piece Endgame Tablebase Probe & Strict WDL Override.
//
// Standard stockfish.js WASM builds strip Syzygy probing by default, and even
// 5-piece tablebases require ~1 GB of storage. Instead, whenever a position
// reaches <= 7 pieces (~8.3% of game plies), this module queries
// https://tablebase.lichess.ovh/standard asynchronously with an IndexedDB FEN
// cache (browser) / in-memory Map fallback (Node & offline) and graceful
// offline fallback.
//
// Strict WDL Transition Override Rules:
//   1. WIN -> DRAW, WIN -> LOSS, or DRAW -> LOSS => force 'blunder'
//   2. Played move preserves WIN or DRAW when ALL other legal moves drop a WDL
//      tier => force 'great'

const DEFAULT_SYZYGY_ENDPOINT = 'https://tablebase.lichess.ovh/standard';
const MAX_SYZYGY_PIECES = 7;
const DEFAULT_TIMEOUT_MS = 5000;
const DEFAULT_CONCURRENCY = 2;
const DEFAULT_REQUEST_DELAY_MS = 45;
const DEFAULT_IDB_NAME = 'occ-syzygy-tablebase-v1';
const DEFAULT_IDB_STORE = 'fens';

/**
 * Counts the total number of pieces (including kings) in a FEN string.
 * Returns Infinity for invalid/missing FENs so probing is safely skipped.
 */
function countPiecesFromFen(fen) {
  if (typeof fen !== 'string' || !fen.trim()) return Infinity;
  const placement = fen.trim().split(/\s+/)[0] || '';
  if (!placement) return Infinity;
  let count = 0;
  for (let i = 0; i < placement.length; i += 1) {
    const code = placement.charCodeAt(i);
    if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122)) {
      count += 1;
    }
  }
  return count > 0 ? count : Infinity;
}

/**
 * Maps Lichess tablebase WDL category strings into strict theoretical tiers
 * from the side-to-move's perspective:
 *   'win'  ->  1
 *   'loss' -> -1
 *   'draw' / 'cursed-win' / 'blessed-loss' / 'unknown' -> 0
 */
function strictWdlTier(category) {
  if (category === 'win') return 1;
  if (category === 'loss') return -1;
  return 0;
}

function tierLabel(tier) {
  if (tier === 1) return 'WIN';
  if (tier === -1) return 'LOSS';
  return 'DRAW';
}

/**
 * Evaluates strict WDL transition override rules against a Lichess tablebase
 * JSON response for a single played UCI move.
 *
 * Note: In Lichess's tablebase API, top-level `category` is for the side to
 * move BEFORE the move, whereas each item in `moves[]` reports `category` from
 * the OPPONENT's perspective AFTER that move. Thus the mover's post-move WDL
 * tier is `-strictWdlTier(move.category)`.
 *
 * Returns `{ type, reason, wdlBefore, wdlAfter, uniquePreserving }` or `null`.
 */
function evaluateSyzygyOverride(tbResponse, playedUci) {
  if (!tbResponse || typeof tbResponse !== 'object') return null;
  if (typeof tbResponse.category !== 'string' || !Array.isArray(tbResponse.moves)) return null;
  const normPlayed = String(playedUci || '').trim().toLowerCase();
  if (!normPlayed || normPlayed.length < 4) return null;

  const beforeTier = strictWdlTier(tbResponse.category);
  let playedAfterTier = null;
  const moveTiers = [];

  for (let i = 0; i < tbResponse.moves.length; i += 1) {
    const mv = tbResponse.moves[i];
    const uci = String(mv?.uci || '').trim().toLowerCase();
    if (!uci || typeof mv?.category !== 'string') continue;
    const afterTier = -strictWdlTier(mv.category);
    moveTiers.push({ uci, afterTier });
    if (uci === normPlayed) {
      playedAfterTier = afterTier;
    }
  }

  if (playedAfterTier === null) return null;

  const wdlBefore = tierLabel(beforeTier);
  const wdlAfter = tierLabel(playedAfterTier);

  // Rule 1: WIN -> DRAW, WIN -> LOSS, or DRAW -> LOSS => force Blunder
  if ((beforeTier === 1 && playedAfterTier <= 0) || (beforeTier === 0 && playedAfterTier === -1)) {
    return {
      type: 'blunder',
      reason: `Syzygy tablebase WDL drop (${wdlBefore} -> ${wdlAfter})`,
      wdlBefore,
      wdlAfter,
      uniquePreserving: false
    };
  }

  // Rule 2: Played move preserves WIN or DRAW when ALL other legal moves drop a WDL tier => force Great
  if ((beforeTier === 1 || beforeTier === 0) && playedAfterTier === beforeTier && moveTiers.length >= 2) {
    const anyOtherPreserves = moveTiers.some(
      (item) => item.uci !== normPlayed && item.afterTier >= beforeTier
    );
    if (!anyOtherPreserves) {
      return {
        type: 'great',
        reason: `Only Syzygy tablebase move preserving ${wdlBefore}`,
        wdlBefore,
        wdlAfter,
        uniquePreserving: true
      };
    }
  }

  return null;
}

/**
 * Creates a hybrid in-memory + IndexedDB FEN cache.
 * - Uses an in-memory Map for instant same-session hits (Node & browser).
 * - When `indexedDB` is available (browser), persists entries asynchronously
 *   in IndexedDB and silently falls back to memory-only on quota/security errors.
 */
function createSyzygyFenCache({
  dbName = DEFAULT_IDB_NAME,
  storeName = DEFAULT_IDB_STORE,
  indexedDBImpl = typeof globalThis !== 'undefined' ? globalThis.indexedDB : undefined,
  maxMemoryEntries = 1000,
  maxIdbEntries = 2000,
  idbPruneInterval = 64
} = {}) {
  const memory = new Map();
  let dbPromise = null;
  let idbWritesSincePrune = 0;

  function resetDbPromise() {
    dbPromise = null;
  }

  function openDb() {
    if (!indexedDBImpl || typeof indexedDBImpl.open !== 'function') return Promise.resolve(null);
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDBImpl.open(dbName, 1);
        req.onupgradeneeded = () => {
          try {
            const db = req.result;
            if (!db.objectStoreNames.contains(storeName)) {
              db.createObjectStore(storeName);
            }
          } catch (_err) {
            // Ignore upgrade errors and degrade to memory cache.
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          if (db && typeof db === 'object') {
            db.onclose = () => { resetDbPromise(); };
            db.onversionchange = () => {
              resetDbPromise();
              try { db.close?.(); } catch (_err) { /* ignore */ }
            };
          }
          resolve(db);
        };
        req.onerror = () => {
          resetDbPromise();
          resolve(null);
        };
      } catch (_err) {
        resetDbPromise();
        resolve(null);
      }
    });
    return dbPromise;
  }

  function rememberInMemory(fen, value) {
    if (maxMemoryEntries <= 0) return;
    if (memory.has(fen)) memory.delete(fen);
    while (memory.size >= maxMemoryEntries) {
      const oldestKey = memory.keys().next().value;
      if (oldestKey === undefined) break;
      memory.delete(oldestKey);
    }
    memory.set(fen, value);
  }

  async function pruneIdb(db) {
    if (!db || !Number.isFinite(maxIdbEntries) || maxIdbEntries <= 0) return;
    await new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        if (typeof store.count !== 'function' || typeof store.openCursor !== 'function') {
          resolve();
          return;
        }
        const countReq = store.count();
        countReq.onsuccess = () => {
          const excess = Number(countReq.result || 0) - maxIdbEntries;
          if (excess <= 0) {
            resolve();
            return;
          }
          let deleted = 0;
          const cursorReq = store.openCursor();
          cursorReq.onsuccess = () => {
            const cursor = cursorReq.result;
            if (!cursor || deleted >= excess) {
              resolve();
              return;
            }
            deleted += 1;
            try { cursor.delete(); } catch (_err) { /* ignore */ }
            cursor.continue();
          };
          cursorReq.onerror = () => resolve();
        };
        countReq.onerror = () => resolve();
      } catch (_err) {
        resolve();
      }
    });
  }

  async function get(fen) {
    if (memory.has(fen)) {
      const hit = memory.get(fen);
      memory.delete(fen);
      memory.set(fen, hit);
      return hit;
    }
    const db = await openDb();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        const req = store.get(fen);
        req.onsuccess = () => {
          const val = req.result ?? null;
          if (val) rememberInMemory(fen, val);
          resolve(val);
        };
        req.onerror = () => resolve(null);
      } catch (_err) {
        resetDbPromise();
        resolve(null);
      }
    });
  }

  async function set(fen, value) {
    rememberInMemory(fen, value);
    const db = await openDb();
    if (!db) return;
    await new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        const req = store.put(value, fen);
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
      } catch (_err) {
        resetDbPromise();
        resolve();
      }
    });
    idbWritesSincePrune += 1;
    if (idbWritesSincePrune >= idbPruneInterval) {
      idbWritesSincePrune = 0;
      await pruneIdb(db);
    }
  }

  return { get, set, memory };
}

const defaultSyzygyCache = createSyzygyFenCache();

function isValidTablebasePayload(data) {
  return Boolean(
    data
    && typeof data === 'object'
    && typeof data.category === 'string'
    && Array.isArray(data.moves)
  );
}

function sleep(ms, signal) {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    let timer = null;
    const done = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (signal && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', done);
      }
      resolve();
    };
    timer = setTimeout(done, ms);
    timer.unref?.();
    if (signal && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', done, { once: true });
    }
  });
}

async function fetchSyzygyWithOutcome(fen, {
  endpoint = DEFAULT_SYZYGY_ENDPOINT,
  fetchImpl = typeof globalThis !== 'undefined' ? globalThis.fetch : undefined,
  cache = defaultSyzygyCache,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  signal
} = {}) {
  if (countPiecesFromFen(fen) > MAX_SYZYGY_PIECES) return { payload: null, cached: false, networkError: false };
  if (signal?.aborted) return { payload: null, cached: false, networkError: false };

  if (cache && typeof cache.get === 'function') {
    const cached = await cache.get(fen);
    if (isValidTablebasePayload(cached)) return { payload: cached, cached: true, networkError: false };
  }

  if (typeof fetchImpl !== 'function') return { payload: null, cached: false, networkError: true };

  const attemptFetch = async () => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    let timer = null;
    const onParentAbort = () => {
      if (controller) controller.abort();
    };
    if (signal && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', onParentAbort, { once: true });
    }
    if (controller && Number.isFinite(timeoutMs) && timeoutMs > 0) {
      timer = setTimeout(() => controller.abort(), timeoutMs);
    }
    try {
      const url = `${endpoint}?fen=${encodeURIComponent(fen)}`;
      return await fetchImpl(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        ...(controller ? { signal: controller.signal } : {})
      });
    } finally {
      if (timer) clearTimeout(timer);
      if (signal && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', onParentAbort);
      }
    }
  };

  try {
    let response = await attemptFetch();
    if (response && response.status === 429 && !signal?.aborted) {
      await sleep(300, signal);
      if (signal?.aborted) return { payload: null, cached: false, networkError: false };
      response = await attemptFetch();
    }
    if (!response || !response.ok) return { payload: null, cached: false, networkError: false };
    const raw = await response.json();
    if (!isValidTablebasePayload(raw)) return { payload: null, cached: false, networkError: false };

    const compact = {
      category: raw.category,
      moves: raw.moves
        .filter((mv) => mv && typeof mv.uci === 'string' && typeof mv.category === 'string')
        .map((mv) => ({ uci: mv.uci, category: mv.category }))
    };
    if (cache && typeof cache.set === 'function') {
      await cache.set(fen, compact);
    }
    return { payload: compact, cached: false, networkError: false };
  } catch (_err) {
    return { payload: null, cached: false, networkError: true };
  }
}

/**
 * Probes https://tablebase.lichess.ovh/standard for a single FEN if it has <= 7 pieces.
 * Caches valid responses (IndexedDB + memory) and gracefully returns `null` when
 * offline, timed out, rate-limited, or > 7 pieces. Never throws.
 */
async function probeSyzygyPosition(fen, options = {}) {
  const { payload } = await fetchSyzygyWithOutcome(fen, options);
  return payload;
}

/**
 * Asynchronously probes Syzygy tablebases for all <= 7-piece non-book plies in
 * a reviewed game's `records` array and applies strict WDL category overrides.
 *
 * Mutates `record.classification` only when a strict WDL override fires,
 * returning summary stats `{ eligible, probed, overridden, offlineFallback }`.
 */
async function applySyzygyOverridesToRecords(records, {
  endpoint = DEFAULT_SYZYGY_ENDPOINT,
  fetchImpl = typeof globalThis !== 'undefined' ? globalThis.fetch : undefined,
  cache = defaultSyzygyCache,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  concurrency = DEFAULT_CONCURRENCY,
  requestDelayMs = DEFAULT_REQUEST_DELAY_MS,
  signal
} = {}) {
  if (!Array.isArray(records) || records.length === 0) {
    return { eligible: 0, probed: 0, overridden: 0, offlineFallback: false };
  }

  const eligibleIndexes = [];
  const uniqueFens = new Set();
  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    if (!rec || !rec.prevFen || !rec.uci) continue;
    if (rec.classification?.type === 'book') continue;
    if (countPiecesFromFen(rec.prevFen) <= MAX_SYZYGY_PIECES) {
      eligibleIndexes.push(i);
      uniqueFens.add(rec.prevFen);
    }
  }

  if (eligibleIndexes.length === 0) {
    return { eligible: 0, probed: 0, overridden: 0, offlineFallback: false };
  }

  const fenList = Array.from(uniqueFens);
  const tbByFen = new Map();
  let cursor = 0;
  let consecutiveNetworkErrors = 0;
  let abortedOffline = false;
  const limit = Math.max(1, Math.min(concurrency, fenList.length));

  const workers = Array.from({ length: limit }, async () => {
    while (cursor < fenList.length) {
      if (signal?.aborted || abortedOffline) break;
      const idx = cursor;
      cursor += 1;
      const fen = fenList[idx];
      const { payload, cached, networkError } = await fetchSyzygyWithOutcome(fen, {
        endpoint, fetchImpl, cache, timeoutMs, signal
      });
      if (payload) {
        tbByFen.set(fen, payload);
        consecutiveNetworkErrors = 0;
      } else if (networkError) {
        consecutiveNetworkErrors += 1;
        if (tbByFen.size === 0 && consecutiveNetworkErrors >= 3) {
          abortedOffline = true;
          break;
        }
      }
      if (!cached && requestDelayMs > 0 && cursor < fenList.length && !signal?.aborted) {
        await sleep(requestDelayMs, signal);
      }
    }
  });
  await Promise.all(workers);

  let overridden = 0;
  for (const idx of eligibleIndexes) {
    const rec = records[idx];
    const tb = tbByFen.get(rec.prevFen);
    if (!tb) continue;
    const override = evaluateSyzygyOverride(tb, rec.uci);
    if (!override) continue;

    const prevCls = rec.classification || {};
    const prevType = prevCls.type || 'good';
    rec.classification = {
      ...prevCls,
      type: override.type,
      baseType: prevCls.baseType || prevType,
      syzygy: {
        overridden: true,
        previousType: prevType,
        wdlBefore: override.wdlBefore,
        wdlAfter: override.wdlAfter,
        uniquePreserving: override.uniquePreserving,
        reason: override.reason
      }
    };
    if (rec.verification) {
      rec.verification = { ...rec.verification, confirmedType: override.type };
    }
    overridden += 1;
  }

  return {
    eligible: eligibleIndexes.length,
    probed: tbByFen.size,
    overridden,
    offlineFallback: tbByFen.size === 0 && eligibleIndexes.length > 0
  };
}

module.exports = {
  DEFAULT_SYZYGY_ENDPOINT,
  MAX_SYZYGY_PIECES,
  countPiecesFromFen,
  strictWdlTier,
  evaluateSyzygyOverride,
  createSyzygyFenCache,
  defaultSyzygyCache,
  probeSyzygyPosition,
  applySyzygyOverridesToRecords
};
