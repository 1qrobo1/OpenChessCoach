import core from '@openchesscoach/core';

const { replayPgn } = core;

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

// ---------------------------------------------------------------------------
// Review library keys and merging
// ---------------------------------------------------------------------------

export const LIBRARY_STORAGE_KEY = 'openchesscoach.library';
const LIBRARY_LIMIT = 50;

export function pgnKey(pgn) {
  const normalized = String(pgn || '').replace(/\r\n?/g, '\n').trim().replace(/[ \t]+/g, ' ').replace(/\n+/g, '\n');
  if (!normalized) return '';
  try {
    const { headers, records } = replayPgn(normalized);
    if (!records.length) return 'empty:' + normalized;
    return `${headers.FEN || START_FEN}\n${records.map((record) => record.san).join(' ')}`;
  } catch (_error) {
    return 'unparsed:' + normalized;
  }
}

export function findSavedReview(library, sourceKey) {
  return library.find((item) => item.sourceKey === sourceKey || pgnKey(item.review?.pgn) === sourceKey);
}

export function mergeReviewLibraries(...libraries) {
  const unique = new Map();
  libraries.flat().forEach((item) => {
    const key = pgnKey(item.review?.pgn) || item.sourceKey || String(item.id);
    if (key && !unique.has(key)) unique.set(key, item);
  });
  return [...unique.values()].sort((a, b) => Number(b.id || 0) - Number(a.id || 0)).slice(0, LIBRARY_LIMIT);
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
    const transaction = database.transaction('state', 'readonly');
    const request = transaction.objectStore('state').get('reviews');
    request.onsuccess = () => resolve(Array.isArray(request.result) ? request.result : []);
    request.onerror = () => reject(request.error || new Error('Could not read local reviews'));
    transaction.oncomplete = () => database.close();
    transaction.onerror = () => reject(transaction.error || new Error('Could not read local reviews'));
  });
}

export async function writeReviewDatabase(library) {
  const database = await openReviewDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction('state', 'readwrite');
    transaction.objectStore('state').put(library, 'reviews');
    transaction.oncomplete = () => { database.close(); resolve(); };
    transaction.onerror = () => { database.close(); reject(transaction.error || new Error('Could not save local reviews')); };
    transaction.onabort = () => { database.close(); reject(transaction.error || new Error('Local review storage was aborted')); };
  });
}

// Writes the library to IndexedDB with a localStorage fallback, returning a
// user-facing storage warning ('' when everything persisted cleanly).
export async function persistLibrary(library) {
  const serialized = JSON.stringify(library);
  try {
    await writeReviewDatabase(library);
    try { localStorage.setItem(LIBRARY_STORAGE_KEY, serialized); } catch (_error) { try { localStorage.removeItem(LIBRARY_STORAGE_KEY); } catch (_removeError) { /* IndexedDB remains the primary copy. */ } }
    return '';
  } catch (_error) {
    try {
      localStorage.setItem(LIBRARY_STORAGE_KEY, serialized);
      return 'IndexedDB is unavailable; reviews are using smaller browser storage and may reach its quota sooner.';
    } catch (_storageError) {
      return 'Browser storage is full or unavailable. Delete older reviews or free browser space to keep saving new games.';
    }
  }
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
