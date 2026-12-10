const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

// Point the default estimator at a nonexistent model before the server module
// (and its default estimator) are loaded.
process.env.RATING_MODEL_PATH = path.join(os.tmpdir(), 'openchesscoach-test-missing-ratingnet.onnx');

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

test(
  'review route degrades gracefully when RATING_MODEL_PATH points at a missing model file',
  { skip: !engineStatus().binaryExists, timeout: 30000 },
  async () => {
    await withServer(async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pgn: '[Event "Rating model absent"]\n\n1. e4 e5 *', depth: 4 })
      });
      assert.equal(response.ok, true);
      const review = await response.json();

      assert.ok(Array.isArray(review.records) && review.records.length === 2, 'the PGN still reviews fully');
      assert.equal(typeof review.summaries.w.accuracy, 'number');
      assert.equal(typeof review.summaries.b.accuracy, 'number');

      assert.equal(review.estimatedGameLevel.available, false);
      assert.equal(typeof review.estimatedGameLevel.reason, 'string');
      assert.ok(review.estimatedGameLevel.reason.length > 0, 'a reason is provided for the missing estimate');
      assert.equal(review.estimatedGameLevel.rating, undefined, 'no numeric estimate is reported');
    });
  }
);
