'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');

// Set the dataset path before loading the server so the router is constructed
// against a guaranteed-missing database. This asserts route wiring, not the
// presence of collected data.
process.env.OCC_DATASET_DB = path.join(os.tmpdir(), `occ-missing-report-${process.pid}.sqlite`);
const { app } = require('../src/server');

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

test('GET /api/report-card/players is mounted and reports a missing dataset as 503', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/report-card/players`);
    assert.notEqual(response.status, 404);
    assert.equal(response.status, 503);
    const body = await response.json();
    assert.equal(typeof body.error, 'string');
    assert.ok(body.error.length > 0);
  });
});
