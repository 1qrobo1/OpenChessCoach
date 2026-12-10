import core from '@openchesscoach/core';

const { replayPgn } = core;

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

// ---------------------------------------------------------------------------
// Review library keys and merging
// ---------------------------------------------------------------------------

export const LIBRARY_STORAGE_KEY = 'openchesscoach.library';
export const LIBRARY_LIMIT_KEY = 'openchesscoach.libraryLimit';
export const LIBRARY_DEFAULT_LIMIT = 100;
export const LIBRARY_MAX_LIMIT = 500;

export function normalizeLibraryLimit(value) {
  if (value === null || value === undefined || value === '') return LIBRARY_DEFAULT_LIMIT;
  if (value === 0 || value === '0') return 0;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return LIBRARY_DEFAULT_LIMIT;
  return Math.min(LIBRARY_MAX_LIMIT, Math.max(1, Math.floor(parsed)));
}

export function readLibraryLimit() {
  try { return normalizeLibraryLimit(localStorage.getItem(LIBRARY_LIMIT_KEY)); }
  catch (_error) { return LIBRARY_DEFAULT_LIMIT; }
}

export function saveLibraryLimit(limit) {
  try { localStorage.setItem(LIBRARY_LIMIT_KEY, String(normalizeLibraryLimit(limit))); }
  catch (_error) { /* The in-session limit still applies. */ }
}

const PGN_KEY_CACHE_MAX = 500;
const pgnKeyCache = new Map();

function normalizePgnForKey(pgn) {
  return String(pgn || '').replace(/\r\n?/g, '\n').trim().replace(/[ \t]+/g, ' ').replace(/\n+/g, '\n');
}

function cachePgnKey(normalized, key) {
  if (!normalized || !key) return key;
  if (pgnKeyCache.has(normalized)) pgnKeyCache.delete(normalized);
  pgnKeyCache.set(normalized, key);
  if (pgnKeyCache.size > PGN_KEY_CACHE_MAX) {
    const oldest = pgnKeyCache.keys().next().value;
    if (oldest !== undefined) pgnKeyCache.delete(oldest);
  }
  return key;
}

export function pgnKeyFromParsed(headers = {}, records = [], fallbackPgn = '') {
  const normalized = fallbackPgn ? normalizePgnForKey(fallbackPgn) : '';
  const list = Array.isArray(records) ? records : [];
  if (!list.length) {
    const emptyKey = normalized ? 'empty:' + normalized : '';
    return normalized ? cachePgnKey(normalized, emptyKey) : emptyKey;
  }
  const key = `${headers?.FEN || START_FEN}\n${list.map((record) => record.san).join(' ')}`;
  return normalized ? cachePgnKey(normalized, key) : key;
}

export function pgnKey(pgn) {
  const normalized = normalizePgnForKey(pgn);
  if (!normalized) return '';
  if (pgnKeyCache.has(normalized)) {
    const cached = pgnKeyCache.get(normalized);
    pgnKeyCache.delete(normalized);
    pgnKeyCache.set(normalized, cached);
    return cached;
  }
  try {
    const { headers, records } = replayPgn(normalized);
    return pgnKeyFromParsed(headers, records, normalized);
  } catch (_error) {
    return cachePgnKey(normalized, 'unparsed:' + normalized);
  }
}

export function findSavedReview(library, sourceKey) {
  if (!sourceKey || !Array.isArray(library)) return undefined;
  return library.find((item) => item?.sourceKey === sourceKey || (item?.review?.pgn && pgnKey(item.review.pgn) === sourceKey));
}

// Concurrent imports can finish in the same millisecond. Keep ids strictly
// increasing so React keys and the newest-first library order never collide.
export function nextReviewId(library = []) {
  const highest = (Array.isArray(library) ? library : []).reduce((max, item) => Math.max(max, Number(item.id) || 0), 0);
  return Math.max(Date.now(), highest + 1);
}

export function mergeReviewLibraries(...libraries) {
  const unique = new Map();
  libraries.flat().forEach((item) => {
    if (!item) return;
    const key = item.sourceKey || pgnKey(item.review?.pgn) || String(item.id);
    if (key && !unique.has(key)) unique.set(key, item);
  });
  // Never evict here. Loading a library with more reviews than the current
  // target must preserve every review; trimming is an explicit user action.
  return [...unique.values()].sort((a, b) => Number(b.id || 0) - Number(a.id || 0));
}

export function trimLibrary(library, limit) {
  const target = normalizeLibraryLimit(limit);
  if (!target || !Array.isArray(library) || library.length <= target) return Array.isArray(library) ? library : [];
  return library.slice(0, target);
}

export function readStoredLibrary() {
  try { return JSON.parse(localStorage.getItem(LIBRARY_STORAGE_KEY) || '[]'); } catch (_error) { console.warn('[library] ignoring corrupted local review storage:', _error); return []; }
}

// ---------------------------------------------------------------------------
// IndexedDB persistence (primary store; localStorage mirrors as fallback)
// ---------------------------------------------------------------------------

function openReviewDatabase() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) { reject(new Error('IndexedDB is unavailable')); return; }
    const request = window.indexedDB.open('openchesscoach', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('state');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open local review storage'));
  });
}

export async function readReviewDatabase() {
  const database = await openReviewDatabase();
  return new Promise((resolve, reject) => {
    let closed = false;
    const closeDb = () => {
      if (closed) return;
      closed = true;
      try { database.close(); } catch (_err) { /* ignore */ }
    };
    const transaction = database.transaction('state', 'readonly');
    const request = transaction.objectStore('state').get('reviews');
    let result = [];
    request.onsuccess = () => { result = Array.isArray(request.result) ? request.result : []; };
    request.onerror = () => { closeDb(); reject(request.error || new Error('Could not read local reviews')); };
    transaction.oncomplete = () => { closeDb(); resolve(result); };
    transaction.onerror = () => { closeDb(); reject(transaction.error || new Error('Could not read local reviews')); };
    transaction.onabort = () => { closeDb(); reject(transaction.error || new Error('Local review read was aborted')); };
  });
}

export async function writeReviewDatabase(library) {
  const database = await openReviewDatabase();
  return new Promise((resolve, reject) => {
    let closed = false;
    const closeDb = () => {
      if (closed) return;
      closed = true;
      try { database.close(); } catch (_err) { /* ignore */ }
    };
    const transaction = database.transaction('state', 'readwrite');
    transaction.objectStore('state').put(library, 'reviews');
    transaction.oncomplete = () => { closeDb(); resolve(); };
    transaction.onerror = () => { closeDb(); reject(transaction.error || new Error('Could not save local reviews')); };
    transaction.onabort = () => { closeDb(); reject(transaction.error || new Error('Local review storage was aborted')); };
  });
}

// Serialized, coalesced library persistence.
//
// Every save is chained onto the previous one, so an IndexedDB write starts
// only after the save before it finished and snapshots can no longer commit
// out of order. While a save is queued but has not started writing yet, a
// newer save replaces its snapshot (latest wins), so a burst of saves costs
// a single IndexedDB write of the newest data.
let libraryWriteChain = Promise.resolve();
let queuedLibraryWrite = null;

const LIBRARY_LOCALSTORAGE_MIRROR_MAX_CHARS = 1_500_000;

function estimateLibrarySerializedChars(library) {
  if (!Array.isArray(library)) return 0;
  let total = 2;
  for (let i = 0; i < library.length; i += 1) {
    const item = library[i];
    if (!item || typeof item !== 'object') { total += 8; continue; }
    const pgnLen = typeof item.review?.pgn === 'string' ? item.review.pgn.length : 0;
    const recordCount = Array.isArray(item.review?.records) ? item.review.records.length : 0;
    // Each reviewed move record serializes to ~800-1400 chars of JSON.
    total += 256 + pgnLen + recordCount * 800;
    if (total > LIBRARY_LOCALSTORAGE_MIRROR_MAX_CHARS * 1.5) return total;
  }
  return total;
}

async function performLibraryWrite(library) {
  try {
    await writeReviewDatabase(library);
    try {
      if (estimateLibrarySerializedChars(library) > LIBRARY_LOCALSTORAGE_MIRROR_MAX_CHARS * 1.5) {
        localStorage.removeItem(LIBRARY_STORAGE_KEY);
      } else {
        const serialized = JSON.stringify(library);
        if (serialized.length <= LIBRARY_LOCALSTORAGE_MIRROR_MAX_CHARS) {
          localStorage.setItem(LIBRARY_STORAGE_KEY, serialized);
        } else {
          localStorage.removeItem(LIBRARY_STORAGE_KEY);
        }
      }
    } catch (_error) {
      try { localStorage.removeItem(LIBRARY_STORAGE_KEY); } catch (_removeError) { /* IndexedDB remains the primary copy. */ }
    }
    return '';
  } catch (_error) {
    try {
      const serialized = JSON.stringify(library);
      localStorage.setItem(LIBRARY_STORAGE_KEY, serialized);
      return 'IndexedDB is unavailable; reviews are using smaller browser storage and may reach its quota sooner.';
    } catch (_storageError) {
      return 'Browser storage is full or unavailable. Delete older reviews or free browser space to keep saving new games.';
    }
  }
}

// Writes the library to IndexedDB with a localStorage fallback, returning a
// user-facing storage warning ('' when everything persisted cleanly). Saves
// are serialized through one promise chain, and same-burst saves coalesce:
// only the latest snapshot is written, and every coalesced save settles with
// that single write's result.
export async function persistLibrary(library) {
  let write = queuedLibraryWrite;
  if (write && !write.started) {
    write.library = library;
  } else {
    write = { library, started: false };
    write.promise = libraryWriteChain.then(async () => {
      write.started = true;
      const snapshot = write.library;
      write.library = null;
      try {
        return await performLibraryWrite(snapshot);
      } finally {
        if (queuedLibraryWrite === write) queuedLibraryWrite = null;
      }
    });
    libraryWriteChain = write.promise.then(() => {}, () => {});
    queuedLibraryWrite = write;
  }
  return write.promise;
}

// ---------------------------------------------------------------------------
// Training progress, AI settings, and coach/engine preferences
// ---------------------------------------------------------------------------

export const TRAINING_PROGRESS_KEY = 'openchesscoach.trainingProgress';
export const TRAINING_DEFAULTS = { rating: 1500, attempts: 0, correct: 0, solved: {}, solveTimes: [], daily: {}, woodpeckerCycle: 1, woodpeckerCyclesCompleted: 0, woodpeckerComplete: false };

export function readTrainingProgress() {
  try { return { ...TRAINING_DEFAULTS, ...JSON.parse(localStorage.getItem(TRAINING_PROGRESS_KEY) || '{}') }; }
  catch (_error) { return TRAINING_DEFAULTS; }
}

export function saveTrainingProgress(progress) {
  localStorage.setItem(TRAINING_PROGRESS_KEY, JSON.stringify(progress));
}

export const AI_SETTINGS_KEY = 'openchesscoach.aiSettings';
export const AI_FEATURE_DEFAULTS = { coachChat: true, puzzleHints: true, puzzleExplanations: true };

export function readAISettings() {
  const defaults = { setupComplete: false, enabled: false, features: AI_FEATURE_DEFAULTS };
  try {
    const stored = JSON.parse(localStorage.getItem(AI_SETTINGS_KEY) || '{}');
    return {
      ...defaults,
      ...stored,
      enabled: stored.enabled === true,
      setupComplete: stored.setupComplete === true,
      features: { ...AI_FEATURE_DEFAULTS, ...(stored.features || {}) }
    };
  } catch (_error) { return defaults; }
}

export function saveAISettings(settings) {
  try { localStorage.setItem(AI_SETTINGS_KEY, JSON.stringify(settings)); } catch (_error) { /* AI remains disabled for this session if preferences cannot be saved. */ }
}

export const DEPTH_KEY = 'openchesscoach.depth';
export const COACH_CONFIG_KEY = 'openchesscoach.coach';
const COACH_CONFIG_DEFAULTS = { provider: 'local', model: 'llama3.2', baseUrl: 'http://127.0.0.1:11434', apiKey: '' };

export function readAnalysisDepth() {
  return localStorage.getItem(DEPTH_KEY) || '14';
}

export function saveAnalysisDepth(depth) {
  localStorage.setItem(DEPTH_KEY, depth);
}

export const CLASSIFIER_PROFILE_KEY = 'openchesscoach.classifierProfile';
// Single calibrated rating-adaptive move classifier used site-wide.
export const CLASSIFIER_PROFILES = ['chesscom'];

export function readClassifierProfile() {
  return 'chesscom';
}

export function saveClassifierProfile() {
  try { localStorage.setItem(CLASSIFIER_PROFILE_KEY, 'chesscom'); }
  catch (_error) { /* The calibrated classifier still applies to this session. */ }
}

export const REVIEW_SPEED_KEY = 'openchesscoach.reviewSpeed';
export const REVIEW_SPEED_EVENT = 'openchesscoach:review-speed';
export const REVIEW_SPEEDS = ['standard', 'fast'];

export function normalizeReviewSpeed(value) {
  return value === 'fast' ? 'fast' : 'standard';
}

export function readReviewSpeed() {
  try { return normalizeReviewSpeed(localStorage.getItem(REVIEW_SPEED_KEY)); }
  catch (_error) { return 'standard'; }
}

export function saveReviewSpeed(speed) {
  const normalized = normalizeReviewSpeed(speed);
  try { localStorage.setItem(REVIEW_SPEED_KEY, normalized); }
  catch (_error) { /* The choice still applies to this session. */ }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(REVIEW_SPEED_EVENT, { detail: normalized }));
  }
  return normalized;
}

export function readCoachConfig() {
  try { return { ...COACH_CONFIG_DEFAULTS, ...JSON.parse(localStorage.getItem(COACH_CONFIG_KEY) || '{}') }; }
  catch (_error) { return COACH_CONFIG_DEFAULTS; }
}

export function saveCoachConfig(coach) {
  localStorage.setItem(COACH_CONFIG_KEY, JSON.stringify(coach));
}

// ---------------------------------------------------------------------------
// Woodpecker / public puzzle pool persistence
// ---------------------------------------------------------------------------

export const PUBLIC_PUZZLE_POOL_KEY = 'openchesscoach.publicPuzzlePositions';
export const WOODPECKER_SERVED_KEY = 'openchesscoach.woodpeckerServedPuzzles';

export function readServedWoodpeckerKeys(progress = {}) {
  try {
    const saved = JSON.parse(localStorage.getItem(WOODPECKER_SERVED_KEY) || '[]');
    const keys = Array.isArray(saved) ? saved.filter((key) => typeof key === 'string') : [];
    const solved = Object.keys(progress.solved || {}).filter((key) => key.startsWith('woodpecker-public-'));
    const historical = (progress.solveTimes || []).filter((item) => item.mode === 'woodpecker' && item.key?.startsWith('woodpecker-public-')).map((item) => item.key);
    return new Set([...keys, ...solved, ...historical]);
  } catch (_error) { return new Set(); }
}

export function saveServedWoodpeckerKeys(keys) {
  try { localStorage.setItem(WOODPECKER_SERVED_KEY, JSON.stringify([...keys])); } catch (_error) { /* Keep the current session's no-repeat guard even if storage is unavailable. */ }
}

export function readWoodpeckerPool() {
  try {
    const saved = JSON.parse(localStorage.getItem(PUBLIC_PUZZLE_POOL_KEY) || '[]');
    return Array.isArray(saved) ? saved.filter((item) => item?.prevFen && item?.answerUci && item?.puzzleKey) : [];
  } catch (_error) { return []; }
}

export function saveWoodpeckerPool(positions) {
  try { localStorage.setItem(PUBLIC_PUZZLE_POOL_KEY, JSON.stringify(positions)); } catch (_error) { /* Keep the session pool usable even if browser storage is full. */ }
}
