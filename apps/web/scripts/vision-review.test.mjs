import test from 'node:test';
import assert from 'node:assert/strict';
import { redact } from './vision-review.mjs';

// ---------------------------------------------------------------------------
// Redaction tests: a fake key fed through redact() must never appear in the
// output, whether or not it matches the nvapi- pattern.
// ---------------------------------------------------------------------------

const FAKE_KEY = 'nvapi-fake-test-key-do-not-use-12345';

test('redact removes an nvapi-style key from error text', () => {
  const out = redact(`401 Unauthorized: invalid key ${FAKE_KEY} rejected`, FAKE_KEY);
  assert.equal(out.includes(FAKE_KEY), false);
  assert.equal(out.includes('nvapi-'), false);
  assert.ok(out.includes('[REDACTED]'));
});

test('redact removes nvapi-pattern keys even when the secret differs', () => {
  const out = redact('failed for token nvapi-somethingelse-987 with other secret');
  assert.equal(out.includes('nvapi-'), false);
  assert.equal(out.includes('somethingelse'), false);
});

test('redact removes an exact secret that does not match the nvapi pattern', () => {
  const secret = 'totally-custom-secret-token';
  const out = redact(`request failed using ${secret}`, secret);
  assert.equal(out.includes(secret), false);
  assert.ok(out.includes('[REDACTED]'));
});

test('redact redacts stack traces containing the key in a URL and header', () => {
  const stack = `Error: fetch failed
    at https://integrate.api.nvidia.com/v1/chat/completions?key=${FAKE_KEY}
    headers: Bearer ${FAKE_KEY}`;
  const out = redact(stack, FAKE_KEY);
  assert.equal(out.includes(FAKE_KEY), false);
  assert.equal(out.includes('nvapi-'), false);
});

test('redact is safe with no secret set and with non-string input', () => {
  const out = redact(undefined, '');
  assert.equal(out, 'undefined');
  const patternOut = redact('leak: nvapi-abc_123-x here');
  assert.equal(patternOut.includes('nvapi-abc'), false);
});
