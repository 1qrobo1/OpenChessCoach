'use strict';

function originOf(value) {
  try { return new URL(String(value)).origin.toLowerCase(); }
  catch (_error) { return ''; }
}

function isLoopbackOrigin(value) {
  try {
    const parsed = new URL(String(value));
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    return host === 'localhost' || host === '::1' || /^127\./.test(host);
  } catch (_error) { return false; }
}

function configuredOriginsFromEnv(env = process.env) {
  const raw = [
    ...String(env?.ALLOWED_ORIGINS || '').split(','),
    env?.APP_URL || '',
    env?.SHARED_APP_URL || ''
  ].map((value) => String(value || '').trim()).filter(Boolean);

  const origins = new Set();
  for (const candidate of raw) {
    const normalized = originOf(candidate);
    if (!normalized) continue;
    origins.add(normalized);
    try {
      const parsed = new URL(normalized);
      const match = parsed.hostname.match(/^ais-(dev|pre)-(.+\.run\.app)$/i);
      if (match) {
        const siblingPrefix = match[1].toLowerCase() === 'dev' ? 'pre' : 'dev';
        const portPart = parsed.port ? `:${parsed.port}` : '';
        origins.add(`${parsed.protocol}//ais-${siblingPrefix}-${match[2].toLowerCase()}${portPart}`);
      }
    } catch (_error) { /* ignore malformed URL */ }
  }
  return [...origins];
}

function isAllowedOrigin(value, configured = []) {
  const origin = originOf(value);
  if (!origin) return false;
  if (isLoopbackOrigin(origin)) return true;
  return configured.some((candidate) => originOf(candidate) === origin);
}

module.exports = { configuredOriginsFromEnv, isAllowedOrigin, isLoopbackOrigin, originOf };
