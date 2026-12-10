const test = require('node:test');
const assert = require('node:assert/strict');

process.env.SSE_HEARTBEAT_MS = '25';

const { app } = require('../src/server');
const { engineStatus } = require('../src/engine');

async function withServer(handler) {
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  try {
    const address = server.address();
    return await handler(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('review rejects oversized PGNs with 413', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pgn: 'x'.repeat(600 * 1024), depth: 4 })
    });
    assert.equal(response.status, 413);
    const data = await response.json();
    assert.match(data.error, /512 KB/);
  });
});

test('import/pgn rejects oversized payloads and too many games', async () => {
  await withServer(async (baseUrl) => {
    const tooLarge = await fetch(`${baseUrl}/api/import/pgn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pgn: 'x'.repeat(600 * 1024) })
    });
    assert.equal(tooLarge.status, 413);

    const manyGames = Array.from({ length: 51 }, (_, i) => `[Event "Game ${i}"]\n\n1. e4 e5 *`).join('\n\n');
    const tooMany = await fetch(`${baseUrl}/api/import/pgn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pgn: manyGames })
    });
    assert.equal(tooMany.status, 413);
    const data = await tooMany.json();
    assert.match(data.error, /more than 50 games/);
  });
});

test('puzzles/generate rejects oversized PGN payloads', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/puzzles/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pgn: 'x'.repeat(600 * 1024) })
    });
    assert.equal(response.status, 413);
  });
});

test('chess.com archive URLs are only fetched from the api.chess.com origin', async () => {
  const requestedUrls = [];
  const originalFetch = global.fetch;
  global.fetch = async (url, init) => {
    if (String(url).startsWith('http://127.0.0.1:')) return originalFetch(url, init);
    requestedUrls.push(String(url));
    if (String(url).endsWith('/games/archives')) {
      return new Response(JSON.stringify({
        archives: [
          'https://api.chess.com/pub/player/testuser/games/2020/01',
          'https://evil.invalid/pub/player/testuser/games/2020/02',
          'not a url at all'
        ]
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({ games: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/import/chesscom/testuser?max=5`);
      assert.equal(response.status, 200);
    });
  } finally {
    global.fetch = originalFetch;
  }
  assert.ok(requestedUrls.every((url) => new URL(url).origin === 'https://api.chess.com'),
    `unexpected origins fetched: ${requestedUrls.join(', ')}`);
});

test('lichess import aborts when the upstream stream exceeds the size cap', async () => {
  const originalFetch = global.fetch;
  const oversized = new ReadableStream({
    start(streamController) {
      // 6 MB > 5 MB cap, split into chunks like a real network stream
      for (let i = 0; i < 12; i += 1) streamController.enqueue(new Uint8Array(512 * 1024));
      streamController.close();
    }
  });
  global.fetch = async (url, init) => {
    if (String(url).startsWith('http://127.0.0.1:')) return originalFetch(url, init);
    return new Response(oversized, { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } });
  };
  try {
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/import/lichess/testuser?max=5`);
      assert.equal(response.status, 502);
      const data = await response.json();
      assert.match(data.error, /too much data/);
    });
  } finally {
    global.fetch = originalFetch;
  }
});

test(
  'SSE stream emits heartbeat comments before the final event',
  { skip: !engineStatus().binaryExists, timeout: 60000 },
  async () => {
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/analyze/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fen: '4k3/8/8/8/8/8/8/4K2R w - - 0 1', depth: 20 })
      });
      assert.equal(response.status, 200);
      const text = await response.text();
      assert.match(text, /: ping\n\n/, 'heartbeat comment frame present');
      assert.match(text, /event: complete\ndata: /, 'stream still completes with a final event');
    });
  }
);
