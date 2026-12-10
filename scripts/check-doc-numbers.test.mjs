import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  classifyLine,
  listDocFiles,
  scanDocs
} from './check-doc-numbers.mjs';

function makeDocs(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-docs-'));
  for (const [relative, contents] of Object.entries(files)) {
    const target = path.join(root, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, contents);
  }
  return root;
}

test('classifyLine ignores lines without a quoted measurement', () => {
  assert.deepEqual(classifyLine('Phase grades are placeholders.'), {
    hasNumber: false, kinds: [], measured: false, unverified: false, ok: true
  });
});

test('classifyLine flags MAE, correlation, within-tolerance, accuracy and test counts', () => {
  assert.ok(classifyLine('The held-out MAE was 7.71.').kinds.includes('MAE'));
  assert.ok(classifyLine('It correlates at r = -0.477.').kinds.includes('correlation'));
  assert.ok(classifyLine('Every game was within ±5.').kinds.includes('within-tolerance'));
  assert.ok(classifyLine('Accuracy was 82.4 here.').kinds.includes('accuracy'));
  assert.ok(classifyLine('The suite ran 96 tests.').kinds.includes('test-count'));
  assert.equal(classifyLine('The held-out MAE was 7.71.').ok, false);
});

test('classifyLine accepts a measured marker with a commit and an ISO date', () => {
  const line = 'The held-out MAE was 7.71. <!-- measured: 21a808e 2026-10-29 -->';
  const result = classifyLine(line);
  assert.equal(result.measured, true);
  assert.equal(result.ok, true);
});

test('classifyLine rejects a malformed measured marker', () => {
  assert.equal(classifyLine('MAE 7.71 <!-- measured: recent -->').ok, false);
  assert.equal(classifyLine('MAE 7.71 <!-- measured: 21a808e 29/10/2026 -->').ok, false);
});

test('classifyLine accepts an unverified marker with and without a reason', () => {
  assert.equal(classifyLine('MAE 7.71 <!-- unverified -->').ok, true);
  assert.equal(classifyLine('MAE 7.71 <!-- unverified: commit not recorded -->').ok, true);
});

test('scanDocs reports the file and line of every unmarked number', () => {
  const root = makeDocs({
    'docs/a.md': '# A\n\nMAE 7.71 with no marker.\nwithin ±5 also unmarked.\n',
    'docs/sub/b.md': 'The suite ran 96 tests. <!-- measured: 21a808e 2026-10-29 -->\nNotes only.\n'
  });
  const result = scanDocs(root);
  assert.deepEqual(result.violations.map((item) => `${item.file}:${item.line}`), ['docs/a.md:3', 'docs/a.md:4']);
  assert.equal(result.ok, false);
  assert.equal(result.files.length, 2);
  assert.equal(result.marked.measured, 1);
});

test('scanDocs is clean when every quoted number is marked', () => {
  const root = makeDocs({
    'docs/a.md': 'MAE 7.71 <!-- measured: 21a808e 2026-10-29 -->\nr = -0.477 <!-- unverified: old run -->\n'
  });
  const result = scanDocs(root);
  assert.equal(result.ok, true);
  assert.equal(result.marked.measured, 1);
  assert.equal(result.marked.unverified, 1);
});

test('listDocFiles only returns markdown under docs/', () => {
  const root = makeDocs({
    'docs/a.md': 'text',
    'docs/nested/b.md': 'text',
    'docs/notes.txt': 'ignored',
    'README.md': 'outside docs'
  });
  assert.deepEqual(
    listDocFiles(root).map((file) => path.relative(root, file).split(path.sep).join('/')).sort(),
    ['docs/a.md', 'docs/nested/b.md']
  );
});
