const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { app } = require('../src/server');
const { engineStatus, shutdown } = require('../src/engine');

let server;
let baseUrl;

test.before(async () => {
  server = app.listen(0);
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  shutdown();
  if (!server) return;
  server.closeAllConnections();
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

test('solution explanation rejects an illegal move before invoking Stockfish', async () => {
  const response = await fetch(`${baseUrl}/api/coach/explain-move`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', moveUci: 'e2e5' })
  });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /legal solution move/);
});

test('regular analysis rejects malformed and multiline FEN before Stockfish', async () => {
  for (const fen of ['not-a-fen', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1\ngo depth 1']) {
    const response = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fen })
    });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /Invalid FEN/);
  }
});

test('shield validates every FEN before analyzing positions', async () => {
  const response = await fetch(`${baseUrl}/api/training/shield`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ positions: [
      { fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1' },
      { fen: 'not-a-fen' }
    ] })
  });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /valid FEN/);
});

test('streaming analysis rejects malformed FEN before opening an event stream', async () => {
  const response = await fetch(`${baseUrl}/api/analyze/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fen: 'not-a-fen', depth: 20 })
  });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /Invalid FEN/);
});

test('live Stockfish stream sends changing evaluations and best moves', { skip: !engineStatus().binaryExists, timeout: 30000 }, async () => {
  const response = await fetch(`${baseUrl}/api/analyze/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', depth: 5 })
  });
  assert.equal(response.ok, true);
  const blocks = (await response.text()).trim().split(/\r?\n\r?\n/);
  const events = blocks.map((block) => {
    const event = block.match(/^event:\s*(.+)$/m)?.[1];
    const data = block.match(/^data:\s*(.+)$/m)?.[1];
    return { event, data: data ? JSON.parse(data) : null };
  });
  const updates = events.filter((item) => item.event === 'update').map((item) => item.data);
  const complete = events.find((item) => item.event === 'complete')?.data;
  assert.equal(updates.length > 1, true, 'Stockfish should report more than one iterative update');
  assert.equal(updates.every((item) => item.bestMoveUci && Number.isInteger(item.depth)), true);
  assert.equal(Boolean(complete?.bestMoveUci), true);
});

test('solution explanation rejects malformed FEN', async () => {
  const response = await fetch(`${baseUrl}/api/coach/explain-move`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fen: 'not-a-fen', moveUci: 'e2e4' })
  });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /valid puzzle position/);
});
