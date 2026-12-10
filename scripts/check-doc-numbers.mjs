#!/usr/bin/env node
// check:docs - fail when a docs line quotes a measured number without saying
// where it came from.
//
// The release docs quote accuracy, MAE, correlation and test numbers. Each
// such line must carry either
//
//   <!-- measured: <commit> <date> -->      a run of that commit produced it
//   <!-- unverified: <short reason> -->     recorded elsewhere; not reproduced
//
// Anything else fails, so an unsourced number cannot quietly ship. The check
// only reads docs/**/*.md; the file list is fixed, so adding a document is the
// only way to widen it.
//
// Usage: node scripts/check-doc-numbers.mjs [--json]

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(here, '..');

export const DOCS_DIRECTORY = 'docs';
export const MEASURED_MARKER = /<!--\s*measured:\s*([0-9a-f]{7,40})\s+(\d{4}-\d{2}-\d{2})\s*-->/i;
export const UNVERIFIED_MARKER = /<!--\s*unverified(?::\s*[^>]*)?\s*-->/i;

// What counts as a measured number. Keep this list short and literal: every
// pattern is a claim a reader could check.
export const NUMBER_PATTERNS = Object.freeze([
  { name: 'MAE', pattern: /\bMAE\b/i },
  { name: 'within-tolerance', pattern: /within\s*(?:±|\+\/-|\+-)/i },
  { name: 'test-count', pattern: /\b\d+\s+(?:tests?|passing|failing|skipped)\b/i },
  { name: 'accuracy', pattern: /\baccuracy\b[^.\n]*\d/i },
  { name: 'correlation', pattern: /\br\s*=\s*[-−]?\s*0?\.\d+/i },
  { name: 'runtime', pattern: /\b\d+(?:\.\d+)?\s*(?:ms|s)\b[^.\n]*\b(?:per|for)\b/i }
]);

export function classifyLine(line) {
  const text = String(line || '');
  const kinds = NUMBER_PATTERNS.filter(({ pattern }) => pattern.test(text)).map(({ name }) => name);
  const measured = MEASURED_MARKER.test(text);
  const unverified = UNVERIFIED_MARKER.test(text);
  return { hasNumber: kinds.length > 0, kinds, measured, unverified, ok: kinds.length === 0 || measured || unverified };
}

export function listDocFiles(root) {
  const directory = path.join(root, DOCS_DIRECTORY);
  const files = [];
  const walk = (current) => {
    let entries;
    try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { return; }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isDirectory()) walk(path.join(current, entry.name));
      else if (entry.isFile() && entry.name.endsWith('.md')) files.push(path.join(current, entry.name));
    }
  };
  walk(directory);
  return files;
}

export function scanDocs(root) {
  const files = listDocFiles(root);
  const violations = [];
  const marked = { measured: 0, unverified: 0 };
  let linesChecked = 0;
  for (const file of files) {
    const relative = path.relative(root, file).split(path.sep).join('/');
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((line, index) => {
      linesChecked += 1;
      const result = classifyLine(line);
      if (!result.hasNumber) return;
      if (result.measured) marked.measured += 1;
      else if (result.unverified) marked.unverified += 1;
      else violations.push({ file: relative, line: index + 1, kinds: result.kinds, text: line.trim() });
    });
  }
  return { files: files.map((file) => path.relative(root, file).split(path.sep).join('/')), linesChecked, marked, violations, ok: violations.length === 0 };
}

function printReport(result) {
  console.log(`check:docs - ${result.files.length} document(s), ${result.linesChecked} lines; ${result.marked.measured} measured, ${result.marked.unverified} unverified`);
  for (const violation of result.violations) {
    console.log(`FAIL ${violation.file}:${violation.line} quotes ${violation.kinds.join('/')} with no marker`);
    console.log(`     ${violation.text.slice(0, 160)}`);
  }
  if (result.ok) console.log('ok: every quoted measurement carries a measured: or unverified: marker');
  return result.ok ? 0 : 1;
}

function main(argv) {
  const result = scanDocs(repoRoot);
  if (argv.includes('--json')) {
    console.log(JSON.stringify(result, null, 2));
    return result.ok ? 0 : 1;
  }
  return printReport(result);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  process.exit(main(process.argv.slice(2)));
}
