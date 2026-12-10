#!/usr/bin/env node
// check:network - fail when outbound URL hosts in the source are not listed in
// docs/network-hosts.json.
//
// The app is local-first and makes network calls only for its documented,
// opt-in features. This script keeps that promise checkable: it scans source
// files under apps/ and packages/ (node_modules, dist and the other build
// outputs are skipped), extracts every http(s) host, and compares the set
// with the reviewed allowlist. A host that appears in code but not in the
// allowlist fails the check; an allowlisted host that is marked `docs: true`
// but is not mentioned in README.md or docs/architecture.md is reported as a
// mismatch (the docs and the allowlist must agree).
//
// Dynamic authorities (`https://${host}`) cannot be checked statically; they
// are printed as notes and skipped, never silently accepted.
//
// Usage:
//   node scripts/check-network-hosts.mjs            # check the repository
//   node scripts/check-network-hosts.mjs --list     # print detected hosts
//   node scripts/check-network-hosts.mjs --json     # machine-readable result

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(here, '..');

export const SOURCE_EXTENSIONS = new Set(['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx']);
export const SKIP_DIRECTORIES = new Set(['node_modules', 'dist', 'build', 'coverage', '.git', 'screenshots']);
export const SOURCE_ROOTS = ['apps', 'packages'];
export const ALLOWLIST_PATH = path.join('docs', 'network-hosts.json');
export const DOC_FILES = ['README.md', path.join('docs', 'architecture.md')];

// Braces stay inside the match so `https://${host}` is recognised as a
// dynamic authority instead of being truncated to a fake host.
const URL_PATTERN = /https?:\/\/([^\s"'`<>()[\]\\]+)/gi;

// Returns { hosts: Set<host>, dynamic: Set<raw> } for one text blob. Trailing
// punctuation from prose and markdown is trimmed, ports are dropped, and a
// template placeholder makes the authority dynamic instead of a host.
export function extractHosts(text) {
  const hosts = new Set();
  const dynamic = new Set();
  for (const match of String(text || '').matchAll(URL_PATTERN)) {
    let authority = match[1].split(/[/?#]/)[0];
    if (authority.includes('${')) { dynamic.add(authority); continue; }
    // Trim prose punctuation before dropping the port, or "127.0.0.1:5000."
    // keeps a trailing dot and stops looking like a host.
    authority = authority.replace(/[.,;:]+$/, '').replace(/:\d+$/, '').toLowerCase();
    if (!authority || !/^[a-z0-9.-]+$/.test(authority)) continue;
    if (!authority.includes('.')) continue;
    hosts.add(authority);
  }
  return { hosts, dynamic };
}

function walk(directory, files) {
  let entries;
  try { entries = fs.readdirSync(directory, { withFileTypes: true }); } catch { return files; }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.isDirectory()) {
      if (SKIP_DIRECTORIES.has(entry.name)) continue;
      walk(path.join(directory, entry.name), files);
    } else if (entry.isFile() && SOURCE_EXTENSIONS.has(path.extname(entry.name))) {
      files.push(path.join(directory, entry.name));
    }
  }
  return files;
}

// Every source file under apps/ and packages/, sorted, with the extensions
// that can carry a URL.
export function collectSourceFiles(root) {
  const files = [];
  for (const sourceRoot of SOURCE_ROOTS) walk(path.join(root, sourceRoot), files);
  return files;
}

export function collectSourceHosts(root) {
  const hosts = new Set();
  const dynamic = new Set();
  const files = collectSourceFiles(root);
  for (const file of files) {
    const { hosts: found, dynamic: foundDynamic } = extractHosts(fs.readFileSync(file, 'utf8'));
    for (const host of found) hosts.add(host);
    for (const raw of foundDynamic) dynamic.add(raw);
  }
  return { hosts, dynamic, files: files.length };
}

export function readAllowlist(file) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch (error) {
    throw new Error(`cannot read the host allowlist at ${file}: ${error.message}`);
  }
  let parsed;
  try { parsed = JSON.parse(raw); } catch (error) {
    throw new Error(`the host allowlist at ${file} is not valid JSON: ${error.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('the host allowlist must be a JSON object');
  }
  if (!Number.isInteger(parsed.version) || parsed.version < 1) {
    throw new Error('the host allowlist needs an integer "version" >= 1');
  }
  if (!Array.isArray(parsed.hosts)) throw new Error('the host allowlist needs a "hosts" array');
  const hosts = new Map();
  for (const entry of parsed.hosts) {
    if (!entry || typeof entry !== 'object') throw new Error('every allowlist entry must be an object');
    const host = String(entry.host || '').trim().toLowerCase();
    if (!host) throw new Error('every allowlist entry needs a non-empty "host"');
    if (hosts.has(host)) throw new Error(`duplicate allowlist host "${host}"`);
    const purpose = String(entry.purpose || '').trim();
    if (!purpose) throw new Error(`allowlist host "${host}" needs a "purpose"`);
    if (entry.docs !== undefined && typeof entry.docs !== 'boolean') {
      throw new Error(`allowlist host "${host}": "docs" must be a boolean when present`);
    }
    hosts.set(host, { host, purpose, docs: entry.docs !== false });
  }
  return { version: parsed.version, hosts };
}

// Hosts a reader is told about: URLs in the docs plus backticked hostnames,
// which is how the prose names endpoints. Plain prose mentions are covered by
// the `docs` flag in evaluate(): an allowlisted host must appear literally in
// README.md or docs/architecture.md.
// File extensions and storage-key suffixes that look like host labels but are
// not. Without this, backticked names such as `rating-phase.js` or
// `openchesscoach.library` would be reported as undocumented hosts.
export const NON_HOST_SUFFIXES = new Set([
  'js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'json', 'md', 'css', 'html', 'txt',
  'log', 'ini', 'yml', 'yaml', 'onnx', 'pth', 'exe', 'png', 'svg', 'zip'
]);

export function collectDocHosts(files, root) {
  const hosts = new Set();
  const addCandidate = (candidate) => {
    const host = String(candidate || '').toLowerCase();
    // Loopback has no alphabetic TLD; it is a real egress target (the local API
    // and the local coach endpoint) and must be documented like any other.
    if (host === 'localhost' || /^127\.0\.0\.1$/.test(host)) { hosts.add(host); return; }
    if (!/^(?:[a-z0-9-]+\.)+[a-z]{2,24}$/.test(host)) return;
    const suffix = host.split('.').pop();
    if (NON_HOST_SUFFIXES.has(suffix)) return;
    hosts.add(host);
  };
  for (const relative of files) {
    let text;
    try { text = fs.readFileSync(path.join(root, relative), 'utf8'); } catch { continue; }
    for (const host of extractHosts(text).hosts) addCandidate(host);
    for (const match of text.matchAll(/`([a-z0-9-]+(?:\.[a-z0-9-]+)*)`/gi)) addCandidate(match[1]);
  }
  return hosts;
}

export function evaluate({ sourceHosts, allowlist, docHosts, docText }) {
  const listed = new Set(allowlist.hosts.keys());
  const unlisted = [...sourceHosts].filter((host) => !listed.has(host)).sort();
  const docOnly = [...docHosts].filter((host) => !listed.has(host)).sort();
  const documented = new Set([...docHosts, ...[...listed].filter((host) => docText.toLowerCase().includes(host))]);
  const undocumented = [...allowlist.hosts.values()]
    .filter((entry) => entry.docs && !documented.has(entry.host))
    .map((entry) => entry.host)
    .sort();
  const unreferenced = [...allowlist.hosts.values()]
    .filter((entry) => entry.docs && !docText.toLowerCase().includes(entry.host))
    .map((entry) => entry.host)
    .sort();
  // docOnly hosts are usually link targets the docs point readers at (for
  // example a download page), so they are reported as mismatches rather than
  // failures; the failure directions are a source host missing from the
  // allowlist and an allowlisted documented host the docs never mention.
  return { unlisted, docOnly, undocumented, unreferenced, ok: unlisted.length === 0 && undocumented.length === 0 };
}

export function checkRepository(root = repoRoot) {
  const source = collectSourceHosts(root);
  const allowlist = readAllowlist(path.join(root, ALLOWLIST_PATH));
  const docHosts = collectDocHosts(DOC_FILES, root);
  const docText = DOC_FILES
    .map((relative) => { try { return fs.readFileSync(path.join(root, relative), 'utf8'); } catch { return ''; } })
    .join('\n');
  return {
    ...evaluate({ sourceHosts: source.hosts, allowlist, docHosts, docText }),
    sourceHosts: [...source.hosts].sort(),
    docHosts: [...docHosts].sort(),
    dynamic: [...source.dynamic].sort(),
    filesScanned: source.files
  };
}

function printReport(result) {
  console.log(`check:network - ${result.filesScanned} source files scanned; ${result.sourceHosts.length} host(s) in code, ${result.sourceHosts.length - result.unlisted.length} allowlisted`);
  if (result.dynamic.length) {
    console.log(`note: ${result.dynamic.length} dynamic authorit${result.dynamic.length === 1 ? 'y is' : 'ies are'} not statically checkable: ${result.dynamic.join(', ')}`);
  }
  for (const host of result.unlisted) console.log(`FAIL unlisted host in source: ${host} (add it to ${ALLOWLIST_PATH} with a purpose)`);
  for (const host of result.docOnly) console.log(`note: the docs mention ${host}, which is not a host the code contacts`);
  for (const host of result.undocumented) console.log(`FAIL allowlisted host is marked documented but no README/architecture mention was found: ${host}`);
  if (result.ok) console.log('ok: every source host is allowlisted and the allowlist agrees with README.md and docs/architecture.md');
  return result.ok ? 0 : 1;
}

function main(argv) {
  const asJson = argv.includes('--json');
  const listOnly = argv.includes('--list');
  if (listOnly) {
    // Listing the detected hosts must work before an allowlist exists, which
    // is exactly when you need the list to write one.
    const source = collectSourceHosts(repoRoot);
    for (const host of [...source.hosts].sort()) console.log(host);
    if (source.dynamic.size) {
      console.error(`note: ${source.dynamic.size} dynamic authorit${source.dynamic.size === 1 ? 'y is' : 'ies are'} not statically checkable: ${[...source.dynamic].sort().join(', ')}`);
    }
    return 0;
  }
  let result;
  try {
    result = checkRepository();
  } catch (error) {
    console.error(error.message);
    return 1;
  }
  if (asJson) console.log(JSON.stringify(result, null, 2));
  else return printReport(result);
  return result.ok ? 0 : 1;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  process.exit(main(process.argv.slice(2)));
}
