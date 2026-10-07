const test = require('node:test');
const assert = require('node:assert/strict');
const { Chess } = require('chess.js');
const { app } = require('../src/server');

test('opening trainer returns a legal, replayable move sequence', async (t) => {
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));

  const address = server.address();
  const response = await fetch(`http://127.0.0.1:${address.port}/api/training/opening/London%20System?variation=London%20Pyramid`);
  assert.equal(response.status, 200);
  const opening = await response.json();
  assert.equal(opening.name, 'London System');
  assert.equal(opening.variation, 'London Pyramid');
  assert.ok(opening.moves.length > 0);

  const position = new Chess(opening.startFen);
  for (const move of opening.moves) {
    assert.equal(position.fen(), move.fenBefore);
    const played = position.move({
      from: move.uci.slice(0, 2),
      to: move.uci.slice(2, 4),
      ...(move.uci[4] ? { promotion: move.uci[4] } : {})
    });
    assert.equal(played.color, move.color);
    assert.equal(played.san, move.move);
    assert.equal(position.fen(), move.fenAfter);
    assert.ok(move.explanation);
  }
});

test('opening trainer returns 404 for an unknown line', async (t) => {
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));

  const address = server.address();
  const response = await fetch(`http://127.0.0.1:${address.port}/api/training/opening/Nope`);
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: 'Opening not found' });
});
