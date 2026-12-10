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

// Only upstream calls are mocked; requests to the local test server pass through.
async function withUpstream(responseFactory, handler) {
  const originalFetch = global.fetch;
  global.fetch = async (url, init) => {
    if (String(url).startsWith('http://127.0.0.1:')) return originalFetch(url, init);
    return responseFactory(String(url));
  };
  try {
    return await handler();
  } finally {
    global.fetch = originalFetch;
  }
}

test('an HTML error page from the puzzle service reports the upstream HTTP status', async () => {
  await withUpstream(
    () => new Response('<html><body>Service unavailable</body></html>', { status: 500, headers: { 'Content-Type': 'text/html' } }),
    () => withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/puzzles/public?count=5`);
      assert.equal(response.status, 502);
      const data = await response.json();
      assert.match(data.error, /HTTP 500/);
      assert.doesNotMatch(data.error, /JSON/);
    })
  );
});

test('a successful status with an HTML body reports a non-JSON response', async () => {
  await withUpstream(
    () => new Response('<html><body>logged out</body></html>', { status: 200, headers: { 'Content-Type': 'text/html' } }),
    () => withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/puzzles/public?count=5`);
      assert.equal(response.status, 502);
      assert.match((await response.json()).error, /non-JSON response/);
    })
  );
});

test('a JSON error body keeps the upstream message', async () => {
  await withUpstream(
    () => new Response(JSON.stringify({ error: 'puzzles offline' }), { status: 503, headers: { 'Content-Type': 'application/json' } }),
    () => withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/puzzles/public?count=5`);
      assert.equal(response.status, 502);
      assert.match((await response.json()).error, /HTTP 503: puzzles offline/);
    })
  );
});

test('/api/import/chesscom sorts newest-first by end_time, filters non-standard variants, and returns endTime', async () => {
  const now = new Date();
  const ym = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const currentArchive = `https://api.chess.com/pub/player/testplayer/games/${ym}`;
  await withUpstream(
    (url) => {
      if (url.endsWith('/games/archives')) {
        return new Response(JSON.stringify({ archives: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url === currentArchive) {
        return new Response(JSON.stringify({
          games: [
            { url: 'https://www.chess.com/game/live/1', rules: 'chess', end_time: 1700000100, pgn: '1. e4 e5 *', white: { username: 'testplayer' }, black: { username: 'older' } },
            { url: 'https://www.chess.com/game/live/2', rules: 'chess960', end_time: 1700000500, pgn: '1. e4 e5 *', white: { username: 'testplayer' }, black: { username: 'variant' } },
            { url: 'https://www.chess.com/game/live/3', rules: 'chess', end_time: 1700000300, pgn: '1. d4 d5 *', white: { username: 'newest' }, black: { username: 'testplayer' } }
          ]
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    },
    () => withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/import/chesscom/testplayer?max=10`);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const data = await response.json();
      assert.equal(data.games.length, 2);
      assert.equal(data.games[0].url, 'https://www.chess.com/game/live/3');
      assert.equal(data.games[0].endTime, 1700000300 * 1000);
      assert.equal(data.games[1].url, 'https://www.chess.com/game/live/1');
      assert.equal(data.games[1].endTime, 1700000100 * 1000);
    })
  );
});

test('/api/import/chesscom accepts max=100 for 100-game syncs and rejects max above 200', async () => {
  const now = new Date();
  const ym = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const currentArchive = `https://api.chess.com/pub/player/syncplayer/games/${ym}`;
  const mockGames = Array.from({ length: 105 }, (_, i) => ({
    url: `https://www.chess.com/game/live/${1000 + i}`,
    rules: 'chess',
    end_time: 1700000000 + i * 60,
    pgn: '1. e4 e5 *',
    white: { username: 'syncplayer' },
    black: { username: `opp${i}` }
  }));
  await withUpstream(
    (url) => {
      if (url.endsWith('/games/archives')) {
        return new Response(JSON.stringify({ archives: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url === currentArchive) {
        return new Response(JSON.stringify({ games: mockGames }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    },
    () => withServer(async (baseUrl) => {
      const ok = await fetch(`${baseUrl}/api/import/chesscom/syncplayer?max=100`);
      assert.equal(ok.status, 200);
      const data = await ok.json();
      assert.equal(data.games.length, 100);
      assert.equal(data.games[0].url, 'https://www.chess.com/game/live/1104');

      const bad = await fetch(`${baseUrl}/api/import/chesscom/syncplayer?max=201`);
      assert.equal(bad.status, 400);
    })
  );
});

test('/api/import/chesscom lowercases username, filters 0-move aborted games, and preserves partial games on later 429', async () => {
  const now = new Date();
  const ym = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const currentArchive = `https://api.chess.com/pub/player/mixeduser/games/${ym}`;
  const prevArchive = 'https://api.chess.com/pub/player/mixeduser/games/2025/01';
  const requestedUrls = [];
  await withUpstream(
    (url) => {
      requestedUrls.push(url);
      if (url.endsWith('/games/archives')) {
        return new Response(JSON.stringify({ archives: [prevArchive] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url === currentArchive) {
        return new Response(JSON.stringify({
          games: [
            { url: 'https://www.chess.com/game/live/10', rules: 'chess', end_time: 1700000100, pgn: '[Event "Live"]\n[Result "1-0"]\n\n1-0', white: { username: 'MixedUser' }, black: { username: 'AbortedOpp' } },
            { url: 'https://www.chess.com/game/live/11', rules: 'chess', end_time: 1700000200, pgn: '[Event "Live"]\n\n1. e4 e5 1-0', white: { username: 'MixedUser' }, black: { username: 'RealOpp' } }
          ]
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url === prevArchive) {
        return new Response('rate limited', { status: 429, headers: { 'Retry-After': '0' } });
      }
      return new Response('{}', { status: 404 });
    },
    () => withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/import/chesscom/MixedUser?max=10`);
      assert.equal(response.status, 200);
      const data = await response.json();
      assert.equal(data.games.length, 1);
      assert.equal(data.games[0].url, 'https://www.chess.com/game/live/11');
      assert.ok(requestedUrls.every((u) => u.includes('/player/mixeduser/')));
    })
  );
});

test('/api/import/lichess filters out non-standard variants and 0-move games', async () => {
  const ndjson = [
    JSON.stringify({ id: 'g1', variant: 'standard', lastMoveAt: 1700000300000, pgn: '[Event "Rated"]\n\n1. e4 e5 1-0', players: { white: { user: { name: 'Tester' } }, black: { user: { name: 'Opp1' } } } }),
    JSON.stringify({ id: 'g2', variant: 'chess960', lastMoveAt: 1700000400000, pgn: '[Event "960"]\n\n1. e4 e5 1-0', players: { white: { user: { name: 'Tester' } }, black: { user: { name: 'Opp2' } } } }),
    JSON.stringify({ id: 'g3', variant: 'standard', lastMoveAt: 1700000500000, pgn: '[Event "Aborted"]\n\n*', players: { white: { user: { name: 'Tester' } }, black: { user: { name: 'Opp3' } } } })
  ].join('\n');
  let capturedUrl = '';
  await withUpstream(
    (url) => {
      capturedUrl = url;
      return new Response(ndjson, { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } });
    },
    () => withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/import/lichess/Tester?max=10`);
      assert.equal(response.status, 200);
      const data = await response.json();
      assert.match(capturedUrl, /perfType=ultraBullet/);
      assert.equal(data.games.length, 1);
      assert.equal(data.games[0].id, 'g1');
    })
  );
});

test('/api/import/chesscom supports scope=full across all archives and validates extended cap', async () => {
  const archives = Array.from({ length: 30 }, (_, index) => {
    const year = 2022 + Math.floor(index / 12);
    const month = String((index % 12) + 1).padStart(2, '0');
    return `https://api.chess.com/pub/player/fulluser/games/${year}/${month}`;
  });
  const requestedArchives = [];
  await withUpstream(
    (url) => {
      if (url.endsWith('/games/archives')) {
        return new Response(JSON.stringify({ archives }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      const idx = archives.indexOf(url);
      if (idx === -1) {
        return new Response('{}', { status: 404 });
      }
      requestedArchives.push(url);
      return new Response(JSON.stringify({
        games: [
          {
            url: `https://www.chess.com/game/live/${1000 + idx}`,
            rules: 'chess',
            end_time: 1700000000 + idx * 1000,
            pgn: '[Event "Live"]\n\n1. e4 e5 1-0',
            white: { username: 'fulluser' },
            black: { username: `opp_${idx}` }
          }
        ]
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
    () => withServer(async (baseUrl) => {
      const overCap = await fetch(`${baseUrl}/api/import/chesscom/fulluser?scope=extended&max=1001`);
      assert.equal(overCap.status, 400);

      const fullRes = await fetch(`${baseUrl}/api/import/chesscom/fulluser?scope=full&max=4000`);
      assert.equal(fullRes.status, 200);
      const data = await fullRes.json();
      assert.equal(data.games.length, 30);
      assert.equal(requestedArchives.length, 30);
    })
  );
});



