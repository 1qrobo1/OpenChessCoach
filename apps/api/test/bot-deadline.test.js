const test = require('node:test');
const assert = require('node:assert/strict');

// The route must end a stalled bot request at its own deadline. The engine is
// stubbed before server.js loads so the analysis promise never settles.
process.env.BOT_REQUEST_DEADLINE_MS = '60';

const realEngine = require('../src/engine');
const enginePath = require.resolve('../src/engine');
require.cache[enginePath].exports = {
  ...realEngine,
  analyze: () => new Promise(() => {}),
  analyzeBatch: () => new Promise(() => {}),
  engineStatus: () => ({ ...realEngine.engineStatus(), available: true, workers: 0 }),
  shutdown: () => {}
};

const { app } = require('../src/server');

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

test('bot route returns 504 when the engine stalls past the request deadline', async () => {
  await withServer(async (baseUrl) => {
    const started = Date.now();
    const response = await fetch(`${baseUrl}/api/bot/move`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', personaId: 'beginner' })
    });
    const elapsed = Date.now() - started;
    assert.equal(response.status, 504);
    const data = await response.json();
    assert.match(data.error, /request deadline/);
    assert.ok(elapsed >= 50, `deadline fired too early (${elapsed} ms)`);
    assert.ok(elapsed < 5000, `deadline fired too late (${elapsed} ms)`);
  });
});
