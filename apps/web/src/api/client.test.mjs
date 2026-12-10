import test from 'node:test';
import assert from 'node:assert/strict';
import { parseJsonResponse } from './client.js';

test('parseJsonResponse returns the parsed body for a JSON success', async () => {
  const response = new Response('{"puzzles": [1, 2]}', { status: 200, headers: { 'Content-Type': 'application/json' } });
  assert.deepEqual(await parseJsonResponse(response, 'fallback'), { puzzles: [1, 2] });
});

test('parseJsonResponse prefers the server error message', async () => {
  const response = new Response('{"error": "The public puzzle service returned no usable positions"}', { status: 502 });
  await assert.rejects(parseJsonResponse(response, 'fallback'), /no usable positions/);
});

test('parseJsonResponse falls back when the error body is not JSON', async () => {
  const response = new Response('<html>proxy error</html>', { status: 502 });
  await assert.rejects(parseJsonResponse(response, 'Could not fetch public puzzles'), /Could not fetch public puzzles/);
});

test('parseJsonResponse falls back when the error body is empty', async () => {
  const response = new Response(null, { status: 500 });
  await assert.rejects(parseJsonResponse(response, 'Could not fetch public puzzles'), /Could not fetch public puzzles/);
});

test('parseJsonResponse rejects a success with an unparseable body', async () => {
  const response = new Response('', { status: 200 });
  await assert.rejects(parseJsonResponse(response, 'fallback'), /fallback/);
});


// client.js reads localStorage (analysis depth) and window.setTimeout (the
// 503 retry backoff) inside its functions; minimal stubs let the review
// request-state tests run under node --test without a browser.
globalThis.localStorage = {
  getItem: () => '2',
  setItem: () => {},
  removeItem: () => {}
};
globalThis.window = { setTimeout: (handler, ms) => setTimeout(handler, ms) };
const { fetchWithTimeout, requestReview } = await import('./client.js');

const jsonResponse = (status, body) => ({
  ok: status < 400,
  status,
  json: async () => body,
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  clone() { return jsonResponse(status, body); }
});

// A fetch stand-in that hangs until its AbortSignal fires (the real fetch
// rejects on abort; without that, the timeout/cancel tests would hang).
const neverResolves = ({ signal } = {}) => new Promise((resolve, reject) => {
  signal?.addEventListener('abort', () => {
    reject(signal.reason instanceof Error ? signal.reason : new Error('The operation was aborted.'));
  }, { once: true });
});

test('fetchWithTimeout passes a fast response through', async () => {
  const response = { ok: true, status: 200, marker: true };
  globalThis.fetch = async () => response;
  const result = await fetchWithTimeout('/api/health', { timeoutMs: 1000 });
  assert.equal(result, response);
});

test('fetchWithTimeout reports its own timeout on a hanging request', async () => {
  globalThis.fetch = async (_url, options) => neverResolves(options);
  await assert.rejects(
    () => fetchWithTimeout('/api/review', { timeoutMs: 40 }),
    /Request timed out/
  );
});

test('fetchWithTimeout aborts promptly when the caller cancels', async () => {
  globalThis.fetch = async (_url, options) => neverResolves(options);
  const controller = new AbortController();
  const startedAt = Date.now();
  setTimeout(() => controller.abort(), 20);
  await assert.rejects(() => fetchWithTimeout('/api/review', { timeoutMs: 5000, signal: controller.signal }));
  assert.ok(Date.now() - startedAt < 1000, 'abort must not wait for the 5s timeout');
});

test('requestReview surfaces a malformed-PGN error (400)', async () => {
  globalThis.fetch = async () => jsonResponse(400, { error: 'The PGN does not contain any playable moves.' });
  await assert.rejects(
    () => requestReview('not a pgn'),
    /The PGN does not contain any playable moves\./
  );
});

test('requestReview rejects a 200 response with invalid JSON', async () => {
  globalThis.fetch = async () => jsonResponse(200, '{"records": [{"ply": 1');
  await assert.rejects(
    () => requestReview('1. e4 e5 2. Nf3'),
    /Review service returned an invalid response \(200\)\./
  );
});

test('requestReview rejects a review with no move records', async () => {
  globalThis.fetch = async () => jsonResponse(200, { records: [] });
  await assert.rejects(
    () => requestReview('1. e4 *'),
    /Review service returned no move records\./
  );
});

test('requestReview retries a 503 once and then surfaces the engine failure', async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return calls <= 2 ? jsonResponse(503, { error: 'Stockfish is not responding.' }) : jsonResponse(200, { records: [] });
  };
  await assert.rejects(
    () => requestReview('1. e4 e5 *'),
    /Stockfish is not responding\./
  );
  assert.equal(calls, 2, 'exactly one retry after the first 503');
});

test('requestReview does not auto-retry a 503 marked non-retryable', async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return jsonResponse(503, { error: 'Engine exited (code 1).', retryable: false });
  };
  await assert.rejects(
    () => requestReview('1. e4 e5 *'),
    /Engine exited/
  );
  assert.equal(calls, 1, 'the crashed-engine response goes straight to the explicit Retry');
});

test('requestReview resolves the engine data after one 503 retry', async () => {
  let calls = 0;
  const review = { records: [{ ply: 1 }], headers: {} };
  globalThis.fetch = async () => {
    calls += 1;
    return calls === 1 ? jsonResponse(503, { error: 'busy' }) : jsonResponse(200, review);
  };
  const data = await requestReview('1. e4 *');
  assert.equal(data.records.length, 1);
  assert.equal(calls, 2);
});

test('requestReview forwards the caller signal so Cancel aborts the fetch', async () => {
  globalThis.fetch = async (_url, options) => neverResolves(options);
  const controller = new AbortController();
  const pending = requestReview('1. e4 e5 2. Nf3', 'interactive', { signal: controller.signal });
  controller.abort();
  await assert.rejects(() => pending);
});

test('fetchWithTimeout hands an already-aborted signal to fetch and rethrows its reason', async () => {
  const reason = new Error("cancelled before start");
  let sawAbortedSignal = false;
  globalThis.fetch = async (_url, options) => {
    sawAbortedSignal = Boolean(options?.signal?.aborted);
    if (sawAbortedSignal) throw options.signal.reason;
    return { ok: true, status: 200 };
  };
  const controller = new AbortController();
  controller.abort(reason);
  await assert.rejects(() => fetchWithTimeout('/api/review', { timeoutMs: 5000, signal: controller.signal }), (error) => error === reason);
  assert.equal(sawAbortedSignal, true, 'the aborted signal must reach fetch');
});

test('requestReview surfaces a fallback message on a 500 without an error field', async () => {
  globalThis.fetch = async () => jsonResponse(500, {});
  await assert.rejects(
    () => requestReview('1. e4 e5 *'),
    /Review failed/
  );
});

test('requestReview always sends the single calibrated classifier regardless of legacy stored values', async () => {
  let sent = null;
  globalThis.fetch = async (_url, options) => { sent = JSON.parse(options.body); return jsonResponse(200, { records: [{ ply: 0 }] }); };

  for (const legacy of ['lichess', 'wintrchess', 'chessigma', 'none', 'bogus']) {
    globalThis.localStorage.getItem = (key) => (key === 'openchesscoach.classifierProfile' ? legacy : '12');
    await requestReview('1. e4 e5');
    assert.equal(sent.classifierProfile, 'chesscom', `legacy value "${legacy}" must resolve to the single active classifier`);
    assert.equal(sent.depth, 12);
  }
});

test('isWorkerUnavailableError only matches worker boot failures, not runtime search errors', async () => {
  const { isWorkerUnavailableError, WORKER_UNAVAILABLE_CODE } = await import('../engine/stockfish-worker-pool.js');
  const bootErr = new Error('Stockfish WebWorker could not start.');
  bootErr.code = WORKER_UNAVAILABLE_CODE;
  assert.equal(isWorkerUnavailableError(bootErr), true);
  assert.equal(isWorkerUnavailableError(new Error('Invalid FEN')), false);
  assert.equal(isWorkerUnavailableError(new Error('Analysis timed out')), false);
  assert.equal(isWorkerUnavailableError(null), false);
});

test('importPublicGames falls back directly to api.chess.com if /api/import proxy fails with 401', async () => {
  const { importPublicGames } = await import('./client.js');
  const requested = [];
  globalThis.fetch = async (url, init) => {
    requested.push({ url: String(url), credentials: init?.credentials });
    if (String(url).startsWith('/api/import/')) {
      return jsonResponse(401, '<html>Sign in</html>');
    }
    if (String(url).endsWith('/games/archives')) {
      return jsonResponse(200, { archives: ['https://api.chess.com/pub/player/1qschool1/games/2026/12'] });
    }
    return jsonResponse(200, {
      games: [
        { url: 'https://www.chess.com/game/live/99', rules: 'chess', end_time: 1796254027, pgn: '1. e4 e5 1-0', white: { username: '1qschool1', result: 'win' }, black: { username: 'opp', result: 'resigned' } }
      ]
    });
  };
  const result = await importPublicGames('chesscom', '1qschool1', 10);
  assert.equal(result.games.length, 1);
  assert.equal(result.games[0].url, 'https://www.chess.com/game/live/99');
  assert.equal(requested[0].url, '/api/import/chesscom/1qschool1?max=10');
  assert.equal(requested[0].credentials, 'same-origin');
  assert.equal(requested[1].credentials, 'omit');
});

test('importPublicGames encodes scope=extended for >200 games and scope=full for full account sync', async () => {
  const { importPublicGames } = await import('./client.js');
  const requested = [];
  globalThis.fetch = async (url) => {
    requested.push(String(url));
    return jsonResponse(200, { games: [] });
  };
  await importPublicGames('chesscom', 'hikaru', 500);
  await importPublicGames('lichess', 'drnykterstein', 4000, { fullAccount: true });
  assert.equal(requested[0], '/api/import/chesscom/hikaru?scope=extended&max=500');
  assert.equal(requested[1], '/api/import/lichess/drnykterstein?scope=full&max=4000');
});


