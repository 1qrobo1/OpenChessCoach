import { readAnalysisDepth } from '../state/library.js';

const parseJsonResponse = async (response, fallbackMessage) => {
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || fallbackMessage);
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
  coach: 75_000,
  ollamaModels: 12_000,
  import: 30_000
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

export const fetchEngineHealth = async () => {
  const response = await fetchWithTimeout('/api/health', { timeoutMs: REQUEST_TIMEOUTS.health });
  return response.json();
};

// The API returns 503 while the engine pool is saturated; one delayed retry
// smooths over interactive bursts without hiding real failures.
export const requestReview = async (pgn, queue = 'interactive') => {
  const request = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pgn, depth: Number(readAnalysisDepth()), queue }),
    timeoutMs: REQUEST_TIMEOUTS.review
  };
  let response = await fetchWithTimeout('/api/review', request);
  if (response.status === 503) {
    await new Promise((resolve) => window.setTimeout(resolve, 700));
    response = await fetchWithTimeout('/api/review', request);
  }
  const responseText = await response.text();
  let data;
  try {
    data = responseText ? JSON.parse(responseText) : {};
  } catch (_error) {
    throw new Error(`Review service returned an invalid response (${response.status}).`);
  }
  if (!response.ok) throw new Error(data.error || 'Review failed');
  if (!Array.isArray(data.records)) throw new Error('Review service returned no move records.');
  return data;
};

export const analyzePosition = async (fen, { depth = 10, signal, fallback = 'Stockfish could not analyze this position.' } = {}) => {
  const response = await fetchWithTimeout('/api/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fen, depth }),
    timeoutMs: REQUEST_TIMEOUTS.analyze,
    ...(signal ? { signal } : {})
  });
  return parseJsonResponse(response, fallback);
};

// Consumes the server-sent event stream from /api/analyze/stream, invoking
// onEvent('update'|'complete', data) for each evaluation event. Rejects if the
// stream ends before a complete event, matching the previous inline behavior.
// The timeout covers connection establishment only; the stream may run long.
export const streamAnalysis = async (fen, { depth = 20, signal, onEvent } = {}) => {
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

export const fetchPublicPuzzles = (count = 24, { signal } = {}) =>
  fetchWithTimeout(`/api/puzzles/public?count=${count}`, { timeoutMs: REQUEST_TIMEOUTS.puzzles, ...(signal ? { signal } : {}) })
    .then(async (response) => parseJsonResponse(response, 'Could not fetch public puzzles'));

export const requestBotMove = ({ fen, personaId, tilt }) =>
  postJson('/api/bot/move', { fen, personaId, tilt }, 'Engine reply failed', REQUEST_TIMEOUTS.botMove);

export const requestCoachHint = ({ coach, fen, color }) =>
  postJson('/api/coach/hint', { provider: coach.provider, config: coach, fen, color }, 'OpenCoach could not create a clue.', REQUEST_TIMEOUTS.coach);

export const requestMoveExplanation = ({ coach, fen, moveUci, depth = 12 }) =>
  postJson('/api/coach/explain-move', { provider: coach.provider, config: coach, fen, moveUci, depth }, 'OpenCoach could not explain this move.', REQUEST_TIMEOUTS.coach);

export const askCoach = (payload) =>
  postJson('/api/coach', payload, 'The coach could not answer.', REQUEST_TIMEOUTS.coach);

export const listOllamaModels = async (baseUrl, { signal } = {}) => {
  const response = await fetchWithTimeout(`/api/coach/ollama/models?baseUrl=${encodeURIComponent(baseUrl)}`, { timeoutMs: REQUEST_TIMEOUTS.ollamaModels, ...(signal ? { signal } : {}) });
  return parseJsonResponse(response, 'Could not detect Ollama models');
};

export const importPublicGames = async (source, username, max) => {
  const response = await fetchWithTimeout(`/api/import/${source}/${encodeURIComponent(username)}?max=${max}`, { timeoutMs: REQUEST_TIMEOUTS.import });
  return parseJsonResponse(response, 'Import failed');
};

async function postJson(path, body, fallbackMessage, timeoutMs = REQUEST_TIMEOUTS.analyze) {
  const response = await fetchWithTimeout(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    timeoutMs
  });
  return parseJsonResponse(response, fallbackMessage);
}
