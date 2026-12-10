import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

// The dev server is intentionally reachable from phones on the LAN (the API
// proxy rewrites the browser Origin back to loopback). Preview must stay
// loopback-only because it serves the production build.
test('Vite dev binds the LAN address while preview stays on loopback', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.match(pkg.scripts.dev, /--host\s+0\.0\.0\.0/);
  assert.doesNotMatch(pkg.scripts.preview, /--host|0\.0\.0\.0/);
  const config = fs.readFileSync(path.join(root, 'vite.config.js'), 'utf8');
  assert.doesNotMatch(config, /cors\s*:/);
  assert.doesNotMatch(config, /host\s*:/);
});
