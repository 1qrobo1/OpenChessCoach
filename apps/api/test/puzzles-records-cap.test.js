const test = require('node:test');
const assert = require('node:assert/strict');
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

function generate(baseUrl, body) {
  return fetch(`${baseUrl}/api/puzzles/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
}

test('puzzles/generate rejects an oversized records payload with 413', async () => {
  await withServer(async (baseUrl) => {
    const records = Array.from({ length: 200 }, (_, index) => ({
      san: 'e4',
      moveNumber: index + 1,
      classification: { type: 'blunder' },
      padding: 'x'.repeat(4000)
    }));
    const response = await generate(baseUrl, { records });
    assert.equal(response.status, 413);
    assert.match((await response.json()).error, /512 KB/);
  });
});

test('puzzles/generate still returns puzzles from a small reviewed record set', async () => {
  await withServer(async (baseUrl) => {
    const response = await generate(baseUrl, {
      records: [
        { san: 'Qh4', moveNumber: 2, classification: { type: 'blunder' } },
        { san: 'e4', moveNumber: 1, classification: { type: 'book' } }
      ]
    });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.puzzles.length, 1);
    assert.equal(data.puzzles[0].san, 'Qh4');
  });
});
