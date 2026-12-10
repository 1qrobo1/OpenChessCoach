const test = require('node:test');
const assert = require('node:assert/strict');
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

test('foreign origins receive no CORS allow header', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://evil.example' }
    });
    assert.equal(response.headers.has('access-control-allow-origin'), false);

    const preflight = await fetch(`${baseUrl}/api/health`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://evil.example',
        'Access-Control-Request-Method': 'GET'
      }
    });
    assert.equal(preflight.headers.has('access-control-allow-origin'), false);
  });
});

test('allowed origins receive the CORS allow header', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'http://127.0.0.1:5173' }
    });
    assert.equal(response.headers.get('access-control-allow-origin'), 'http://127.0.0.1:5173');
  });
});

test('the Vite 5199 origin is allowed on loopback', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'http://127.0.0.1:5199' }
    });
    assert.equal(response.headers.get('access-control-allow-origin'), 'http://127.0.0.1:5199');
  });
});

test('a foreign origin receives the explicit origin error and a fix', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://public.example' }
    });
    assert.equal(response.status, 403);
    const body = await response.json();
    assert.match(body.error, /origin is not allowed/i);
    assert.match(body.hint, /127\.0\.0\.1/);
  });
});

test('a disallowed origin is rejected before analysis with the explicit reason', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://public.example' },
      body: JSON.stringify({ fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', depth: 1 })
    });
    assert.equal(response.status, 403);
    const body = await response.json();
    assert.equal(body.error, 'This origin is not allowed.');
    assert.equal(body.origin, 'https://public.example');
    assert.match(body.hint, /127\.0\.0\.1/);
  });
});

test('same-origin proxy requests without an Origin header are unaffected', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/health`);
    assert.ok([200, 503].includes(response.status));
    assert.equal(response.headers.has('access-control-allow-origin'), false);
  });
});

test('configuredOriginsFromEnv expands APP_URL and its ais-dev/ais-pre sibling', () => {
  const { configuredOriginsFromEnv } = require('../src/origin');
  const origins = configuredOriginsFromEnv({
    APP_URL: 'https://ais-dev-abc123.us-east1.run.app/dashboard',
    ALLOWED_ORIGINS: 'https://custom.example.com'
  });
  assert.ok(origins.includes('https://ais-dev-abc123.us-east1.run.app'));
  assert.ok(origins.includes('https://ais-pre-abc123.us-east1.run.app'));
  assert.ok(origins.includes('https://custom.example.com'));
});

test('same-origin fetch metadata and static frontend asset GETs succeed behind reverse proxies', async () => {
  await withServer(async (baseUrl) => {
    const sameOriginApi = await fetch(`${baseUrl}/api/health`, {
      headers: {
        Origin: 'https://preview.hosted.example',
        'Sec-Fetch-Site': 'same-origin'
      }
    });
    assert.ok([200, 503].includes(sameOriginApi.status));
    assert.equal(sameOriginApi.headers.get('access-control-allow-origin'), 'https://preview.hosted.example');

    const crossSiteApi = await fetch(`${baseUrl}/api/health`, {
      headers: {
        Origin: 'https://evil.example',
        'Sec-Fetch-Site': 'cross-site'
      }
    });
    assert.equal(crossSiteApi.status, 403);

    const staticAsset = await fetch(`${baseUrl}/favicon.svg`, {
      headers: { Origin: 'https://preview.hosted.example' }
    });
    assert.notEqual(staticAsset.status, 403);
  });
});
