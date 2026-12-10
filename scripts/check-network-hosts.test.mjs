import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  ALLOWLIST_PATH,
  collectDocHosts,
  collectSourceHosts,
  collectSourceFiles,
  evaluate,
  extractHosts,
  readAllowlist
} from './check-network-hosts.mjs';

function makeTree(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-network-'));
  for (const [relative, contents] of Object.entries(files)) {
    const target = path.join(root, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, contents);
  }
  return root;
}

function allowlist(hosts) {
  return { version: 1, hosts: new Map(hosts.map(([host, docs = true]) => [host, { host, purpose: 'test', docs }])) };
}

test('extractHosts normalises case, drops ports and dedupes', () => {
  const { hosts } = extractHosts("fetch('https://API.Example.com:8443/x'); fetch('http://api.example.com/y')");
  assert.deepEqual([...hosts], ['api.example.com']);
});

test('extractHosts keeps loopback and trims prose punctuation', () => {
  const { hosts } = extractHosts('The API is at http://127.0.0.1:5000. Also (https://lichess.org).');
  assert.deepEqual([...hosts].sort(), ['127.0.0.1', 'lichess.org']);
});

test('extractHosts reports template authorities as dynamic instead of guessing', () => {
  const { hosts, dynamic } = extractHosts('const url = `https://${host}/api`;');
  assert.equal(hosts.size, 0);
  assert.equal(dynamic.size, 1);
});

test('collectSourceHosts scans apps and packages source and skips node_modules and dist', () => {
  const root = makeTree({
    'apps/web/src/a.js': 'const u = "https://lichess.org/api";',
    'apps/api/src/b.cjs': 'const u = "http://127.0.0.1:5000";',
    'packages/core/src/c.mjs': 'const u = "https://api.chess.com/pub";',
    'apps/web/node_modules/dep/index.js': 'const u = "https://evil.example";',
    'apps/web/dist/bundle.js': 'const u = "https://evil.invalid";',
    'apps/web/README.md': 'https://not-scanned.example'
  });
  const result = collectSourceHosts(root);
  assert.deepEqual([...result.hosts].sort(), ['127.0.0.1', 'api.chess.com', 'lichess.org']);
  assert.equal(result.files, 3);
  assert.equal(collectSourceFiles(root).length, 3);
});

test('readAllowlist validates the document and rejects duplicates and missing purposes', () => {
  const root = makeTree({
    [ALLOWLIST_PATH]: JSON.stringify({ version: 1, hosts: [{ host: 'Example.com', purpose: 'test' }] })
  });
  const parsed = readAllowlist(path.join(root, ALLOWLIST_PATH));
  assert.deepEqual([...parsed.hosts.keys()], ['example.com']);
  assert.equal(parsed.hosts.get('example.com').docs, true);

  const duplicate = makeTree({
    [ALLOWLIST_PATH]: JSON.stringify({ version: 1, hosts: [{ host: 'a.example', purpose: 'x' }, { host: 'A.example', purpose: 'y' }] })
  });
  assert.throws(() => readAllowlist(path.join(duplicate, ALLOWLIST_PATH)), /duplicate allowlist host/);

  const noPurpose = makeTree({ [ALLOWLIST_PATH]: JSON.stringify({ version: 1, hosts: [{ host: 'a.example' }] }) });
  assert.throws(() => readAllowlist(path.join(noPurpose, ALLOWLIST_PATH)), /needs a "purpose"/);

  const noVersion = makeTree({ [ALLOWLIST_PATH]: JSON.stringify({ hosts: [] }) });
  assert.throws(() => readAllowlist(path.join(noVersion, ALLOWLIST_PATH)), /"version"/);
});

test('evaluate fails on a source host that is not allowlisted', () => {
  const result = evaluate({
    sourceHosts: new Set(['lichess.org', 'new.example']),
    allowlist: allowlist([['lichess.org']]),
    docHosts: new Set(['lichess.org']),
    docText: 'lichess.org'
  });
  assert.deepEqual(result.unlisted, ['new.example']);
  assert.equal(result.ok, false);
});

test('evaluate reports a docs-only host as a mismatch without failing', () => {
  const result = evaluate({
    sourceHosts: new Set(['lichess.org']),
    allowlist: allowlist([['lichess.org']]),
    docHosts: new Set(['lichess.org', 'stockfishchess.org']),
    docText: 'lichess.org stockfishchess.org'
  });
  assert.deepEqual(result.docOnly, ['stockfishchess.org']);
  assert.equal(result.ok, true);
});

test('evaluate fails when an allowlisted documented host is absent from the docs', () => {
  const result = evaluate({
    sourceHosts: new Set(['lichess.org', 'api.chess.com']),
    allowlist: allowlist([['lichess.org'], ['api.chess.com']]),
    docHosts: new Set(['lichess.org']),
    docText: 'lichess.org'
  });
  assert.deepEqual(result.undocumented, ['api.chess.com']);
  assert.equal(result.ok, false);
});

test('evaluate ignores fixture hosts marked docs:false', () => {
  const result = evaluate({
    sourceHosts: new Set(['lichess.org', 'evil.example']),
    allowlist: allowlist([['lichess.org'], ['evil.example', false]]),
    docHosts: new Set(['lichess.org']),
    docText: 'lichess.org'
  });
  assert.equal(result.ok, true);
});

test('collectDocHosts reads URLs and backticked hostnames from the named files', () => {
  const root = makeTree({
    'README.md': 'See https://lichess.org and `api.chess.com`.',
    'docs/architecture.md': 'Loopback `127.0.0.1` only.'
  });
  const hosts = collectDocHosts(['README.md', path.join('docs', 'architecture.md')], root);
  assert.deepEqual([...hosts].sort(), ['127.0.0.1', 'api.chess.com', 'lichess.org']);
});
