const test = require('node:test');
const assert = require('node:assert/strict');

// Engine module is stubbed so each route failure can be produced on demand.
const realEngine = require('../src/engine');
const enginePath = require.resolve('../src/engine');
const { EngineError, ENGINE_ERROR_CODES } = realEngine;
let failure = null;
require.cache[enginePath].exports = {
  ...realEngine,
  analyze: () => (failure ? Promise.reject(failure) : Promise.resolve({ rawCp: 0, bestMoveUci: 'e2e4', alternatives: [], depth: 5, engineName: 'Stub' })),
  analyzeBatch: () => (failure ? Promise.reject(failure) : Promise.resolve({ rawCp: 0, bestMoveUci: 'e2e4', alternatives: [], depth: 5, engineName: 'Stub' })),
  engineStatus: () => ({ available: true, workers: 0, maxWorkers: 1, busyWorkers: 0, queuedInteractive: 0, queuedBatch: 0 }),
  shutdown: () => {}
};

const { app } = require('../src/server');

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

async function withServer(handler) {
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  try {
    return await handler(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

const CASES = [
  [ENGINE_ERROR_CODES.ENGINE_TIMEOUT, 504],
  [ENGINE_ERROR_CODES.ENGINE_UNAVAILABLE, 503],
  [ENGINE_ERROR_CODES.ENGINE_NO_EVAL, 502],
  [ENGINE_ERROR_CODES.ABORTED, 499],
  [ENGINE_ERROR_CODES.INVALID_FEN, 400]
];

for (const [code, status] of CASES) {
  test(`analysis route maps ${code} to HTTP ${status}`, async () => {
    failure = new EngineError(code, `failure ${code}`);
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fen: START_FEN, depth: 5 })
      });
      assert.equal(response.status, status);
      assert.equal((await response.json()).error, `failure ${code}`);
    });
    failure = null;
  });
}

test('review route maps an engine timeout to 504', async () => {
  failure = new EngineError(ENGINE_ERROR_CODES.ENGINE_TIMEOUT, 'Engine timeout');
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pgn: '[Event "Mapping"]\n\n1. e4 e5 *', depth: 5 })
    });
    assert.equal(response.status, 504);
  });
  failure = null;
});

test('review route returns 400 for a plain error that merely mentions the engine', async () => {
  // Previously the route matched /engine|timeout|stockfish/ against the message
  // and answered 503; the typed error is now the only thing that selects a status.
  failure = new Error('Engine returned nonsense');
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pgn: '[Event "Mapping"]\n\n1. e4 e5 *', depth: 5 })
    });
    assert.equal(response.status, 400);
  });
  failure = null;
});
