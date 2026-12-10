import { Chess } from 'chess.js';
import { readAnalysisDepth, readClassifierProfile, readReviewSpeed } from '../state/library.js';
import {
  canUseClientWorkerEngine,
  clientEnginePool,
  fetchLichessExplorerDirect,
  isWorkerUnavailableError
} from '../engine/stockfish-worker-pool.js';
import {
  answerLocalCoachInClient,
  compareMaiaInClient,
  deepAnalyzeInClient,
  explainMoveInClient,
  reviewGameInClient,
  selectClientBotMove
} from '../engine/client-engine-logic.js';

// A wedged or proxied backend can answer with an empty or non-JSON body
// (for example a bare 500 from an offline dev proxy); surfacing the raw
// browser JSON exception to users is worse than the caller's fallback.
export const parseJsonResponse = async (response, fallbackMessage) => {
  let data = null;
  try {
    data = await response.json();
  } catch (_error) {
    if (!response.ok) throw new Error(fallbackMessage);
  }
  if (!response.ok) {
    const error = new Error(data?.error || fallbackMessage);
    error.status = response.status;
    throw error;
  }
  if (!data) throw new Error(fallbackMessage);
  return data;
};

// Per-endpoint deadlines. Engine-heavy routes get generous budgets; discovery
// and health calls fail fast so a wedged API never leaves the UI spinning.
const REQUEST_TIMEOUTS = Object.freeze({
  review: 300_000,
  analyze: 60_000,
  streamConnect: 15_000,
  health: 10_000,
  puzzles: 20_000,
  botMove: 60_000,
  coach: 105_000,
  ollamaModels: 12_000,
  import: 60_000,
  reportCard: 45_000
});

// fetch() with an absolute deadline. A caller-supplied signal still wins if it
// aborts first; our own timeout abort maps to a plain 'Request timed out' error.
export async function fetchWithTimeout(url, { timeoutMs = 30_000, ...options } = {}) {
  const controller = new AbortController();
  const upstream = options.signal;
  const onUpstreamAbort = () => controller.abort(upstream?.reason);
  if (upstream?.aborted) controller.abort(upstream.reason);
  else upstream?.addEventListener('abort', onUpstreamAbort, { once: true });
  const timer = setTimeout(() => controller.abort('timeout'), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted && controller.signal.reason === 'timeout') throw new Error('Request timed out');
    throw error;
  } finally {
    clearTimeout(timer);
    upstream?.removeEventListener('abort', onUpstreamAbort);
  }
}

function isAbortError(error) {
  return Boolean(error && (error.name === 'AbortError' || /cancelled|aborted/i.test(String(error.message || ''))));
}

// Only fall back to the server API when the browser WebWorker itself could not
// boot (WASM/worker unsupported or script failed to load). Mid-search failures,
// invalid inputs, aborts, and timeouts must surface directly rather than
// silently running a second slow request on the server.
function shouldFallbackToServer(error, signal, label) {
  if (isAbortError(error) || signal?.aborted) return false;
  if (!isWorkerUnavailableError(error)) return false;
  console.warn(`[engine] browser WebWorker unavailable for ${label}; falling back to server API:`, error?.message || error);
  return true;
}

export const fetchEngineHealth = async () => {
  if (canUseClientWorkerEngine()) {
    try {
      return await clientEnginePool.health();
    } catch (error) {
      if (!shouldFallbackToServer(error, null, 'health')) throw error;
    }
  }
  const response = await fetchWithTimeout('/api/health', { timeoutMs: REQUEST_TIMEOUTS.health });
  return parseJsonResponse(response, 'The engine API is unreachable.');
};

// Full PGN game review: runs off the main thread in the browser Stockfish
// WebWorker pool by default; falls back to /api/review if worker mode is off.
export const requestReview = async (
  pgn,
  queue = 'interactive',
  { signal, onProgress, fastMode, deferSyzygy = false, onSyzygyUpdate } = {}
) => {
  const depth = Number(readAnalysisDepth());
  const classifierProfile = readClassifierProfile();
  const resolvedFastMode = fastMode !== undefined ? Boolean(fastMode) : readReviewSpeed() === 'fast';

  if (canUseClientWorkerEngine()) {
    try {
      const concurrency = clientEnginePool.reviewConcurrency();
      const reviewAnalyze = (fen, searchDepth, onUpdate, sig, multiPv) =>
        clientEnginePool.analyze(fen, searchDepth, onUpdate, sig, multiPv, 'review');
      const data = await reviewGameInClient(pgn, depth, reviewAnalyze, {
        concurrency,
        signal,
        classifierProfile,
        fastMode: resolvedFastMode,
        deferSyzygy: Boolean(deferSyzygy),
        onSyzygyUpdate,
        onProgress
      });
      if (!Array.isArray(data.records) || !data.records.length) {
        throw new Error('Review returned no move records.');
      }
      return data;
    } catch (error) {
      if (!shouldFallbackToServer(error, signal, 'review')) throw error;
    }
  }

  const request = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pgn, depth, queue, classifierProfile, fastMode: resolvedFastMode }),
    timeoutMs: REQUEST_TIMEOUTS.review,
    ...(signal ? { signal } : {})
  };
  const retryDelay = (ms) => new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new DOMException('Aborted', 'AbortError')); return; }
    let timer = null;
    const onAbort = () => {
      if (timer !== null) clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    timer = window.setTimeout(() => {
      timer = null;
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
  let response = await fetchWithTimeout('/api/review', request);
  if (response.status === 503) {
    const retryable = await response.clone().json()
      .then((body) => body?.retryable !== false)
      .catch(() => true);
    if (retryable) {
      await retryDelay(700);
      response = await fetchWithTimeout('/api/review', request);
    }
  }
  let responseText = await response.text();
  if (!responseText && response.ok) {
    await retryDelay(700);
    const retry = await fetchWithTimeout('/api/review', request);
    response = retry;
    responseText = await retry.text();
  }
  let data;
  try {
    data = responseText ? JSON.parse(responseText) : {};
  } catch (_error) {
    throw new Error(['409', '501', '502', '503', '504'].includes(String(response.status))
      ? 'The review engine is not reachable from this address. Open the site at its main address and try again.'
      : `Review service returned an invalid response (${response.status}).`);
  }
  if (!response.ok) throw new Error(data.error || 'Review failed');
  if (!Array.isArray(data.records) || !data.records.length) throw new Error('Review service returned no move records.');
  return data;
};

export const analyzePosition = async (fen, { depth = 10, signal, multiPv = 1, fallback = 'Stockfish could not analyze this position.' } = {}) => {
  if (canUseClientWorkerEngine()) {
    try {
      return await clientEnginePool.analyze(fen, depth, undefined, signal, multiPv, 'interactive');
    } catch (error) {
      if (!shouldFallbackToServer(error, signal, 'analyze')) throw error;
    }
  }
  const response = await fetchWithTimeout('/api/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fen, depth }),
    timeoutMs: REQUEST_TIMEOUTS.analyze,
    ...(signal ? { signal } : {})
  });
  return parseJsonResponse(response, fallback);
};

// Live MultiPV analysis (Top 3 lines) for the standalone Analysis Board.
// Streams depth-by-depth MultiPV updates from the browser Stockfish WebWorker,
// falling back to server /api/deep-analyze if worker mode is disabled.
export const analyzeTopLines = async (
  fen,
  { depth = 18, multiPv = 3, signal, onUpdate, fallback = 'Stockfish could not analyze this position.' } = {}
) => {
  if (canUseClientWorkerEngine()) {
    try {
      return await clientEnginePool.analyze(fen, depth, onUpdate, signal, multiPv, 'interactive');
    } catch (error) {
      if (!shouldFallbackToServer(error, signal, 'top-lines')) throw error;
    }
  }
  const response = await fetchWithTimeout('/api/deep-analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fen, depth, multiPv }),
    timeoutMs: 120_000,
    ...(signal ? { signal } : {})
  });
  const data = await parseJsonResponse(response, fallback);
  const alternatives = Array.isArray(data.lines)
    ? data.lines.map((line) => ({
        rank: line.rank,
        rawCp: line.rawCp,
        ...(line.mate !== undefined ? { mate: line.mate } : {}),
        bestMoveUci: line.bestMoveUci,
        pv: line.pv,
        depth: line.depth || data.depth
      }))
    : [];
  return {
    ...data,
    alternatives,
    runtime: data.runtime || 'server'
  };
};

export const deepAnalyzePosition = async (
  { fen, prevFen, playedUci, san, ply, depth = 20, multiPv = 3, playerElo } = {},
  { signal, onUpdate } = {}
) => {
  const resolvedProfile = readClassifierProfile();
  if (canUseClientWorkerEngine()) {
    try {
      const workerAnalyze = (targetFen, targetDepth, updateCb, sig, mpv) =>
        clientEnginePool.analyze(targetFen, targetDepth, updateCb, sig, mpv, 'interactive');
      return await deepAnalyzeInClient(
        { fen, prevFen, playedUci, san, ply, depth, multiPv, classifierProfile: resolvedProfile, playerElo },
        workerAnalyze,
        { signal, onUpdate }
      );
    } catch (error) {
      if (!shouldFallbackToServer(error, signal, 'deep-analyze')) throw error;
    }
  }
  const response = await fetchWithTimeout('/api/deep-analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fen,
      prevFen,
      playedUci,
      san,
      ply,
      depth,
      multiPv,
      classifierProfile: resolvedProfile,
      ...(playerElo ? { playerElo } : {})
    }),
    timeoutMs: 120_000,
    ...(signal ? { signal } : {})
  });
  return parseJsonResponse(response, 'Deep Stockfish analysis could not complete for this position.');
};

export const compareMaiaMoves = async (
  { fen, targetElo = 1500, engineLines = [], playedUci = '' } = {},
  { signal } = {}
) => {
  if (canUseClientWorkerEngine()) {
    try {
      const workerAnalyze = (targetFen, targetDepth, updateCb, sig, mpv) =>
        clientEnginePool.analyze(targetFen, targetDepth, updateCb, sig, mpv, 'interactive');
      return await compareMaiaInClient(
        { fen, targetElo, engineLines, playedUci },
        workerAnalyze,
        fetchLichessExplorerDirect,
        { signal }
      );
    } catch (error) {
      if (!shouldFallbackToServer(error, signal, 'maia-compare')) throw error;
    }
  }
  const response = await fetchWithTimeout('/api/maia-compare', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fen, targetElo, engineLines, playedUci }),
    timeoutMs: 25_000,
    ...(signal ? { signal } : {})
  });
  return parseJsonResponse(response, 'Could not load Maia human-move comparison.');
};

// Streams depth-by-depth updates directly from the browser Stockfish WebWorker
// off the main thread, falling back to /api/analyze/stream SSE if needed.
export const streamAnalysis = async (fen, { depth = 20, signal, onEvent, onQueue } = {}) => {
  if (canUseClientWorkerEngine()) {
    try {
      const result = await clientEnginePool.analyze(
        fen,
        depth,
        (update) => onEvent?.('update', update),
        signal,
        1,
        'interactive'
      );
      onEvent?.('complete', result);
      return;
    } catch (error) {
      if (!shouldFallbackToServer(error, signal, 'stream')) throw error;
    }
  }

  const response = await fetchWithTimeout('/api/analyze/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fen, depth }),
    timeoutMs: REQUEST_TIMEOUTS.streamConnect,
    ...(signal ? { signal } : {})
  });
  if (!response.ok) {
    const data = await response.json();
    throw new Error(data.error || 'Stockfish analysis failed');
  }
  if (!response.body) throw new Error('This browser cannot stream engine analysis.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let completed = false;
  const receiveEvent = (block) => {
    const event = block.split(/\r?\n/).find((line) => line.startsWith('event:'))?.slice(6).trim();
    const dataLine = block.split(/\r?\n/).find((line) => line.startsWith('data:'));
    if (!dataLine) return false;
    const data = JSON.parse(dataLine.slice(5).trim());
    if (event === 'error') throw new Error(data.error || 'Stockfish analysis failed');
    if (event === 'queue') {
      onQueue?.(data);
      return false;
    }
    if (event === 'update' || event === 'complete') {
      onEvent?.(event, data);
      return event === 'complete';
    }
    return false;
  };
  try {
    while (!completed) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() || '';
      for (const block of blocks) if (receiveEvent(block)) { completed = true; break; }
    }
    if (buffer.trim()) completed = receiveEvent(buffer) || completed;
    if (!completed) throw new Error('Stockfish analysis ended before returning a final result.');
  } finally {
    await reader.cancel();
  }
};

export const fetchPublicPuzzles = (
  count = 24,
  { theme = 'mix', source = 'auto', minRating, maxRating, refresh = false, signal } = {}
) => {
  const params = new URLSearchParams({ count: String(count) });
  if (theme && theme !== 'mix') params.set('theme', String(theme));
  if (source && source !== 'auto') params.set('source', String(source));
  if (Number.isFinite(Number(minRating)) && Number(minRating) > 0) params.set('minRating', String(minRating));
  if (Number.isFinite(Number(maxRating)) && Number(maxRating) > 0) params.set('maxRating', String(maxRating));
  if (refresh) params.set('refresh', '1');
  return fetchWithTimeout(`/api/puzzles/public?${params}`, { timeoutMs: REQUEST_TIMEOUTS.puzzles, ...(signal ? { signal } : {}) })
    .then(async (response) => parseJsonResponse(response, 'Could not fetch public puzzles'));
};

// The static build has no API server, so the same downloaded Lichess CC0
// snapshot that backs /api/puzzles/offline ships as a public JSON asset. The
// client converts rows exactly like the API does, which keeps the puzzle bank
// 100% downloaded Lichess puzzles with no generated fallback positions.
let offlinePuzzleDbPromise = null;

function loadOfflinePuzzleDb() {
  if (!offlinePuzzleDbPromise) {
    offlinePuzzleDbPromise = fetchWithTimeout('/offline-puzzles.json', { timeoutMs: REQUEST_TIMEOUTS.puzzles })
      .then((response) => {
        if (!response.ok) throw new Error('Could not load the offline Lichess puzzle database.');
        return response.json();
      })
      .then((raw) => ({
        source: raw?.source || 'Lichess CC0 Puzzle Database',
        rows: Array.isArray(raw?.puzzles) ? raw.puzzles : []
      }))
      .catch((error) => { offlinePuzzleDbPromise = null; throw error; });
  }
  return offlinePuzzleDbPromise;
}

function offlineThemeMatches(themes, requestedTheme) {
  if (!requestedTheme || requestedTheme === 'mix') return true;
  const lower = (Array.isArray(themes) ? themes : []).map((t) => String(t).toLowerCase());
  const target = String(requestedTheme).toLowerCase();
  if (target === 'minorendgame') return lower.some((t) => t.includes('bishopendgame') || t.includes('knightendgame'));
  if (target === 'mate') return lower.some((t) => t.includes('mate'));
  if (target === 'quietmove') return lower.some((t) => t.includes('quiet') || t.includes('zugzwang') || t.includes('defensive'));
  if (target === 'fork') return lower.some((t) => t.includes('fork') || t.includes('pin') || t.includes('discovered') || t.includes('trapped') || t.includes('sacrifice'));
  return lower.some((t) => t === target || t.includes(target));
}

function convertOfflinePuzzleRow(row) {
  try {
    let id;
    let fenBefore;
    let movesStr;
    let rating;
    let themes;
    if (Array.isArray(row)) {
      [id, fenBefore, movesStr, rating, themes] = row;
    } else {
      id = row?.PuzzleId || row?.id;
      fenBefore = row?.FEN || row?.fen;
      movesStr = row?.Moves || row?.moves;
      rating = row?.Rating ?? row?.rating ?? 1500;
      themes = Array.isArray(row?.Themes)
        ? row.Themes
        : typeof row?.Themes === 'string'
          ? row.Themes.split(/\s+/).filter(Boolean)
          : Array.isArray(row?.themes) ? row.themes : [];
    }
    if (!id || !fenBefore || !movesStr) return null;
    const moves = String(movesStr).trim().split(/\s+/).filter(Boolean);
    if (moves.length < 2) return null;
    const chess = new Chess(fenBefore);
    const setupUci = moves[0].toLowerCase();
    const setupMove = chess.move({
      from: setupUci.slice(0, 2),
      to: setupUci.slice(2, 4),
      ...(setupUci[4] ? { promotion: setupUci[4] } : {})
    });
    if (!setupMove) return null;
    const prevFen = chess.fen();
    const solution = moves.slice(1).map((m) => m.toLowerCase());
    const verify = new Chess(prevFen);
    for (const uci of solution) {
      const move = verify.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        ...(uci[4] ? { promotion: uci[4] } : {})
      });
      if (!move) return null;
    }
    return {
      puzzle: {
        id: String(id),
        fen: prevFen,
        setupUci,
        setupSan: setupMove.san,
        rating: Number(rating) || 1500,
        themes: Array.isArray(themes) ? themes : [],
        solution
      },
      source: 'Offline Lichess CC0 Bank'
    };
  } catch (_error) {
    return null;
  }
}

async function loadOfflinePuzzlesFromStatic(count, { theme = 'mix', minRating, maxRating, signal } = {}) {
  const db = await loadOfflinePuzzleDb();
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const limit = Math.max(1, Math.min(60, Number(count) || 24));
  const minR = Number.isFinite(Number(minRating)) ? Number(minRating) : 0;
  const maxR = Number.isFinite(Number(maxRating)) ? Number(maxRating) : 3500;
  let matched = db.rows.filter((row) => {
    const rating = Number(row[3]) || 1500;
    if (rating < minR || rating > maxR) return false;
    return offlineThemeMatches(row[4], theme);
  });
  if (matched.length < Math.min(6, limit)) {
    matched = db.rows.filter((row) => offlineThemeMatches(row[4], theme));
  }
  if (!matched.length) matched = db.rows;
  const pool = [...matched];
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const puzzles = [];
  for (const row of pool) {
    if (puzzles.length >= limit) break;
    const converted = convertOfflinePuzzleRow(row);
    if (converted) puzzles.push(converted);
  }
  return {
    source: `Offline Lichess CC0 Database (${db.rows.length.toLocaleString()} puzzles)`,
    mode: 'offline',
    theme,
    catalogSize: db.rows.length,
    totalMatching: matched.length,
    puzzles
  };
}

export const fetchOfflinePuzzles = async (
  count = 24,
  { theme = 'mix', minRating, maxRating, signal } = {}
) => {
  const params = new URLSearchParams({ count: String(count) });
  if (theme && theme !== 'mix') params.set('theme', String(theme));
  if (Number.isFinite(Number(minRating)) && Number(minRating) > 0) params.set('minRating', String(minRating));
  if (Number.isFinite(Number(maxRating)) && Number(maxRating) > 0) params.set('maxRating', String(maxRating));
  try {
    const response = await fetchWithTimeout(`/api/puzzles/offline?${params}`, { timeoutMs: REQUEST_TIMEOUTS.puzzles, ...(signal ? { signal } : {}) });
    return await parseJsonResponse(response, 'Could not load offline puzzle database');
  } catch (error) {
    if (isAbortError(error) || signal?.aborted) throw error;
    return loadOfflinePuzzlesFromStatic(count, { theme, minRating, maxRating, signal });
  }
};

export const fetchOnlineOpeningsDatabase = ({ query = '', eco = '', limit = 40, signal } = {}) => {
  const params = new URLSearchParams({ limit: String(limit) });
  if (query) params.set('q', String(query));
  if (eco) params.set('eco', String(eco));
  return fetchWithTimeout(`/api/databases/openings?${params}`, { timeoutMs: REQUEST_TIMEOUTS.puzzles, ...(signal ? { signal } : {}) })
    .then(async (response) => parseJsonResponse(response, 'Could not load online ECO openings database'));
};

export const fetchTitledGmRoster = ({ query = '', limit = 24, signal } = {}) => {
  const params = new URLSearchParams({ limit: String(limit) });
  if (query) params.set('q', String(query));
  return fetchWithTimeout(`/api/databases/gm-roster?${params}`, { timeoutMs: REQUEST_TIMEOUTS.puzzles, ...(signal ? { signal } : {}) })
    .then(async (response) => parseJsonResponse(response, 'Could not search titled GM directory'));
};

export const fetchDatabaseStats = ({ signal } = {}) => (
  fetchWithTimeout('/api/databases/stats', { timeoutMs: REQUEST_TIMEOUTS.puzzles, ...(signal ? { signal } : {}) })
    .then(async (response) => parseJsonResponse(response, 'Could not load database stats'))
);

export const fetchLiveGmGames = (player = 'magnuscarlsen', { max = 8, signal } = {}) => {
  const params = new URLSearchParams({ player: String(player), max: String(max) });
  return fetchWithTimeout(`/api/databases/gm-games?${params}`, { timeoutMs: REQUEST_TIMEOUTS.import, ...(signal ? { signal } : {}) })
    .then(async (response) => parseJsonResponse(response, 'Could not load live grandmaster games'));
};

export const requestBotMove = async ({ fen, personaId, tilt, targetElo }, { signal } = {}) => {
  if (canUseClientWorkerEngine()) {
    try {
      const workerAnalyze = (targetFen, targetDepth, updateCb, sig, mpv) =>
        clientEnginePool.analyze(targetFen, targetDepth, updateCb, sig, mpv, 'interactive');
      return await selectClientBotMove(
        { fen, personaId, tilt, ...(targetElo !== undefined ? { targetElo } : {}) },
        workerAnalyze,
        { signal, fetchExplorerFn: fetchLichessExplorerDirect }
      );
    } catch (error) {
      if (!shouldFallbackToServer(error, signal, 'bot-move')) throw error;
    }
  }
  return postJson(
    '/api/bot/move',
    { fen, personaId, tilt, ...(targetElo !== undefined ? { targetElo } : {}) },
    'Engine reply failed',
    REQUEST_TIMEOUTS.botMove,
    { signal }
  );
};

export const requestCoachHint = ({ coach, fen, color }, { signal } = {}) =>
  postJson('/api/coach/hint', { provider: coach.provider, config: coach, fen, color }, 'OpenCoach could not create a clue.', REQUEST_TIMEOUTS.coach, { signal });

export const requestMoveExplanation = async ({ coach, fen, moveUci, depth = 12 }, { signal } = {}) => {
  const provider = String(coach?.provider || 'local').toLowerCase();
  if (provider === 'local' && canUseClientWorkerEngine()) {
    try {
      const workerAnalyze = (targetFen, targetDepth, updateCb, sig, mpv) =>
        clientEnginePool.analyze(targetFen, targetDepth, updateCb, sig, mpv, 'interactive');
      return await explainMoveInClient({ fen, moveUci, depth }, workerAnalyze, { signal });
    } catch (error) {
      if (!shouldFallbackToServer(error, signal, 'explain-move')) throw error;
    }
  }
  return postJson('/api/coach/explain-move', { provider: coach.provider, config: coach, fen, moveUci, depth }, 'OpenCoach could not explain this move.', REQUEST_TIMEOUTS.coach, { signal });
};

export const askCoach = async (payload, { signal } = {}) => {
  const provider = String(payload?.provider || 'local').toLowerCase();
  try {
    return await postJson('/api/coach', payload, 'The coach could not answer.', REQUEST_TIMEOUTS.coach, { signal });
  } catch (error) {
    if (provider === 'local' && !isAbortError(error) && !signal?.aborted && (!error?.status || Number(error.status) >= 500)) {
      return answerLocalCoachInClient(payload);
    }
    throw error;
  }
};

export const listOllamaModels = async (baseUrl, { signal } = {}) => {
  const response = await fetchWithTimeout(`/api/coach/ollama/models?baseUrl=${encodeURIComponent(baseUrl)}`, { timeoutMs: REQUEST_TIMEOUTS.ollamaModels, ...(signal ? { signal } : {}) });
  return parseJsonResponse(response, 'Could not detect Ollama models');
};

function pgnHasPlayableMoveClient(pgn) {
  const movetext = String(pgn || '')
    .replace(/^\s*\[[^\]]*\]\s*$/gm, ' ')
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(1-0|0-1|1\/2-1\/2|\*)\b/g, ' ');
  return /\b([KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?|O-O(?:-O)?)[+#]?\b/.test(movetext);
}

function shouldFallbackImportProxy(error, signal) {
  if (!error || isAbortError(error) || signal?.aborted) return false;
  const code = Number(error.status);
  if (code === 400 || code === 404 || code === 429) return false;
  return true;
}

async function importChesscomDirect(username, max, { signal, fullAccount = false } = {}) {
  const lower = String(username || '').trim().toLowerCase();
  const cap = fullAccount ? 4000 : 1000;
  const limit = Math.max(1, Math.min(cap, Number(max) || (fullAccount ? 4000 : 20)));
  // Read Chess.com directly when the browser allows it, and through the site
  // Worker when it does not (CORS, proxy or network block).
  const readChesscom = async (targetUrl, timeoutMs) => {
    const options = { headers: { Accept: 'application/json' }, credentials: 'omit', cache: 'no-store', timeoutMs, signal };
    let direct = null;
    try {
      direct = await fetchWithTimeout(targetUrl, options);
    } catch (error) {
      if (isAbortError(error) || signal?.aborted) throw error;
    }
    if (direct && (direct.ok || direct.status === 404 || direct.status === 429)) return direct;
    try {
      return await fetchWithTimeout(`/api/chesscom?url=${encodeURIComponent(targetUrl)}`, {
        ...options,
        credentials: 'same-origin'
      });
    } catch (proxyError) {
      if (direct) return direct;
      throw proxyError;
    }
  };
  const archiveRes = await readChesscom(
    `https://api.chess.com/pub/player/${encodeURIComponent(lower)}/games/archives`,
    20_000
  );
  if (!archiveRes.ok) {
    const err = new Error(archiveRes.status === 404 ? `No Chess.com account named ${username}.` : `Chess.com archive list unavailable (HTTP ${archiveRes.status})`);
    err.status = archiveRes.status;
    throw err;
  }
  const archiveData = await archiveRes.json();
  const archives = Array.isArray(archiveData?.archives) ? archiveData.archives : [];
  const now = new Date();
  const currentMonthUrl = `https://api.chess.com/pub/player/${encodeURIComponent(lower)}/games/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const candidates = [];
  const seenArchives = new Set();
  const archiveWindow = fullAccount ? [...archives].reverse() : archives.slice(limit > 200 ? -48 : -24).reverse();
  for (const url of [currentMonthUrl, ...archiveWindow]) {
    const key = String(url || '').toLowerCase();
    if (!key || seenArchives.has(key)) continue;
    seenArchives.add(key);
    candidates.push(url);
  }
  const collected = [];
  const seenGames = new Set();
  const drawSet = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient']);
  const startedAt = Date.now();
  const softBudgetMs = fullAccount ? 150_000 : limit > 200 ? 75_000 : 35_000;
  for (const archiveUrl of candidates) {
    if (collected.length >= limit) break;
    if (collected.length > 0 && Date.now() - startedAt > softBudgetMs) break;
    let origin;
    try { origin = new URL(archiveUrl).origin; } catch (_err) { continue; }
    if (origin !== 'https://api.chess.com') continue;
    const res = await readChesscom(archiveUrl, 25_000);
    if (res.status === 429) {
      if (collected.length === 0) {
        const err = new Error('Chess.com is rate-limiting requests. Wait a minute, then retry.');
        err.status = 429;
        throw err;
      }
      break;
    }
    if (!res.ok) continue;
    const monthData = await res.json();
    const usable = (Array.isArray(monthData?.games) ? monthData.games : [])
      .filter((game) => game && (!game.rules || game.rules === 'chess') && pgnHasPlayableMoveClient(game.pgn))
      .sort((a, b) => (Number(b.end_time) || 0) - (Number(a.end_time) || 0));
    for (const game of usable) {
      const urlKey = String(game.url || '');
      if (urlKey && seenGames.has(urlKey)) continue;
      if (urlKey) seenGames.add(urlKey);
      collected.push({
        url: game.url,
        pgn: game.pgn,
        endTime: Number.isFinite(Number(game.end_time)) && Number(game.end_time) > 0 ? Number(game.end_time) * 1000 : null,
        accuracies: game.accuracies && typeof game.accuracies === 'object' ? game.accuracies : null,
        white: game.white?.username,
        black: game.black?.username,
        result: game.white?.result === 'win' ? '1-0' : game.black?.result === 'win' ? '0-1' : drawSet.has(game.white?.result) ? '1/2-1/2' : '*'
      });
      if (collected.length >= limit) break;
    }
  }
  return { source: 'chess.com', username, games: collected.slice(0, limit) };
}

async function importLichessDirect(username, max, { signal, fullAccount = false } = {}) {
  const cap = fullAccount ? 4000 : 1000;
  const limit = Math.max(1, Math.min(cap, Number(max) || (fullAccount ? 4000 : 20)));
  const perfTypes = 'ultraBullet,bullet,blitz,rapid,classical,correspondence';
  const res = await fetchWithTimeout(
    `https://lichess.org/api/games/user/${encodeURIComponent(username)}?max=${limit}&perfType=${perfTypes}&clocks=true&evals=false&opening=true&pgnInJson=true`,
    {
      headers: { Accept: 'application/x-ndjson' },
      credentials: 'omit',
      cache: 'no-store',
      timeoutMs: fullAccount ? 180_000 : limit > 200 ? 90_000 : REQUEST_TIMEOUTS.import,
      signal
    }
  );
  if (!res.ok) {
    const err = new Error(res.status === 429 ? 'Lichess is rate-limiting requests. Wait a minute, then retry.' : `Lichess games unavailable (HTTP ${res.status})`);
    err.status = res.status;
    throw err;
  }
  const text = await res.text();
  const games = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let game;
    try { game = JSON.parse(trimmed); } catch (_err) { continue; }
    if (game?.variant && game.variant !== 'standard') continue;
    if (!pgnHasPlayableMoveClient(game?.pgn)) continue;
    games.push({
      id: game.id,
      pgn: game.pgn,
      endTime: Number(game.lastMoveAt || game.createdAt) || null,
      white: game.players?.white?.user?.name,
      black: game.players?.black?.user?.name,
      result: game.winner === 'white' ? '1-0' : game.winner === 'black' ? '0-1' : game.status === 'draw' ? '1/2-1/2' : '*'
    });
    if (games.length >= limit) break;
  }
  return { source: 'lichess', username, games };
}

export const importPublicGames = async (source, username, max, { signal, fullAccount = false } = {}) => {
  const numericMax = Math.max(1, Math.round(Number(max) || (fullAccount ? 4000 : 20)));
  const scopeQuery = fullAccount
    ? `scope=full&max=${Math.min(4000, numericMax)}`
    : numericMax > 200
      ? `scope=extended&max=${Math.min(1000, numericMax)}`
      : `max=${numericMax}`;
  const timeoutMs = fullAccount ? 185_000 : numericMax > 200 ? 95_000 : REQUEST_TIMEOUTS.import;
  try {
    const response = await fetchWithTimeout(`/api/import/${source}/${encodeURIComponent(username)}?${scopeQuery}`, {
      timeoutMs,
      cache: 'no-store',
      credentials: 'same-origin',
      signal
    });
    return await parseJsonResponse(response, 'Import failed');
  } catch (proxyError) {
    if (!shouldFallbackImportProxy(proxyError, signal)) throw proxyError;
    try {
      if (source === 'chesscom') return await importChesscomDirect(username, numericMax, { signal, fullAccount });
      if (source === 'lichess') return await importLichessDirect(username, numericMax, { signal, fullAccount });
    } catch (_directError) {
      throw proxyError;
    }
    throw proxyError;
  }
};

export const fetchReportCardPlayers = async () => {
  const response = await fetchWithTimeout('/api/report-card/players', { timeoutMs: REQUEST_TIMEOUTS.import });
  return parseJsonResponse(response, 'Could not list players for the report card');
};

// The report card is built server-side from stored observations; this call never
// starts engine analysis.
export const fetchReportCard = async ({ player, timeControl = 'all', period = 'all', recent = 10 } = {}, { signal } = {}) => {
  const params = new URLSearchParams({ player: String(player || ''), timeControl, period, recent: String(recent) });
  const response = await fetchWithTimeout(`/api/report-card?${params}`, {
    timeoutMs: REQUEST_TIMEOUTS.reportCard,
    ...(signal ? { signal } : {})
  });
  return parseJsonResponse(response, 'Could not build the report card');
};

async function postJson(path, body, fallbackMessage, timeoutMs = REQUEST_TIMEOUTS.analyze, { signal } = {}) {
  const response = await fetchWithTimeout(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    timeoutMs,
    ...(signal ? { signal } : {})
  });
  return parseJsonResponse(response, fallbackMessage);
}
