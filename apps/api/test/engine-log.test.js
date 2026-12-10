const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { writeEngineEvent, MAX_BYTES, MAX_FILES } = require('../src/engine-log');

test('engine diagnostics rotate within five files of one megabyte', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'occ-engine-log-cap-'));
  const previous = process.env.OCC_DATA_DIR;
  process.env.OCC_DATA_DIR = directory;
  try {
    for (let index = 0; index < 12; index += 1) {
      writeEngineEvent({ event: 'test', index, stderr: 'x'.repeat(200 * 1024) });
    }
    const logs = path.join(directory, 'logs');
    const files = fs.readdirSync(logs);
    assert.ok(files.length <= MAX_FILES, `expected at most ${MAX_FILES} files, found ${files.length}`);
    for (const file of files) {
      assert.ok(fs.statSync(path.join(logs, file)).size <= MAX_BYTES, `${file} exceeds the size cap`);
    }
  } finally {
    if (previous === undefined) delete process.env.OCC_DATA_DIR;
    else process.env.OCC_DATA_DIR = previous;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
