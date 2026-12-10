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

function coach(baseUrl, body) {
  return fetch(`${baseUrl}/api/coach`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
}

test('coach rejects a record without a classification type instead of printing undefined', async () => {
  await withServer(async (baseUrl) => {
    const response = await coach(baseUrl, {
      question: 'What was my biggest mistake?',
      review: { records: [{ san: 'e4', moveNumber: 1 }] }
    });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /classification\.type/);
  });
});

test('coach rejects a record with a non-string san', async () => {
  await withServer(async (baseUrl) => {
    const response = await coach(baseUrl, {
      question: 'What was my biggest mistake?',
      review: { records: [{ san: 42, moveNumber: 1, classification: { type: 'blunder' } }] }
    });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /\.san must be a move in SAN/);
  });
});

test('coach rejects a record with a missing move number', async () => {
  await withServer(async (baseUrl) => {
    const response = await coach(baseUrl, {
      question: 'What was my biggest mistake?',
      review: { records: [{ san: 'e4', classification: { type: 'blunder' } }] }
    });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /moveNumber must be a positive integer/);
  });
});

test('coach rejects a non-array records field', async () => {
  await withServer(async (baseUrl) => {
    const response = await coach(baseUrl, { question: 'How do I improve?', review: { records: 'nope' } });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /review\.records must be an array/);
  });
});

test('coach still answers a well-formed review without rendering undefined', async () => {
  await withServer(async (baseUrl) => {
    const response = await coach(baseUrl, {
      question: 'What was my biggest mistake?',
      review: {
        summaries: { w: { accuracy: 88 }, b: { accuracy: 71 } },
        records: [
          { san: 'e4', moveNumber: 1, color: 'w', classification: { type: 'book', winDrop: 0 } },
          { san: 'Qh4', moveNumber: 2, color: 'b', classification: { type: 'blunder', winDrop: 32.5, bestMove: 'Nf6' } }
        ]
      }
    });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.provider, 'local');
    assert.match(data.reply, /2\.\.\. Qh4/);
    assert.doesNotMatch(data.reply, /undefined/);
  });
});

test('coach accepts a question without any review payload', async () => {
  await withServer(async (baseUrl) => {
    const response = await coach(baseUrl, { question: 'How do I improve?' });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).provider, 'local');
  });
});
