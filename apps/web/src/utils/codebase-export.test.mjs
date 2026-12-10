import test from 'node:test';
import assert from 'node:assert/strict';
import { formatByteSize, parseArchiveFilename } from './codebase-export.js';

test('formatByteSize formats bytes, KB, and MB cleanly', () => {
  assert.equal(formatByteSize(0), '0 B');
  assert.equal(formatByteSize(512), '512 B');
  assert.equal(formatByteSize(2048), '2.0 KB');
  assert.equal(formatByteSize(45 * 1024), '45 KB');
  assert.equal(formatByteSize(4.25 * 1024 * 1024), '4.3 MB');
  assert.equal(formatByteSize(-1), '0 B');
});

test('parseArchiveFilename extracts safe .zip filenames and rejects traversal or non-zip values', () => {
  assert.equal(
    parseArchiveFilename('attachment; filename="openchesscoach-codebase-2026-12-02.zip"'),
    'openchesscoach-codebase-2026-12-02.zip'
  );
  assert.equal(
    parseArchiveFilename('attachment; filename="../../evil.zip"'),
    '....evil.zip'
  );
  assert.equal(
    parseArchiveFilename('attachment; filename="script.exe"'),
    'openchesscoach-codebase.zip'
  );
  assert.equal(
    parseArchiveFilename(''),
    'openchesscoach-codebase.zip'
  );
});
