const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Writable } = require('node:stream');
const { execFileSync } = require('node:child_process');
const {
  shouldExcludePath,
  collectExportFiles,
  streamZipArchive,
  buildArchiveFilename
} = require('./codebase-export');

test('shouldExcludePath blocks secrets, dependencies, protected data, and huge dumps while keeping source and skills', () => {
  assert.equal(shouldExcludePath('.env'), true);
  assert.equal(shouldExcludePath('.env.local'), true);
  assert.equal(shouldExcludePath('apps/api/.env.production'), true);
  assert.equal(shouldExcludePath('private.pem'), true);
  assert.equal(shouldExcludePath('service-account-key.json'), true);
  assert.equal(shouldExcludePath('node_modules/express/index.js'), true);
  assert.equal(shouldExcludePath('.git/HEAD'), true);
  assert.equal(shouldExcludePath('packages/chess-core/data', { isDirectory: true }), true);
  assert.equal(shouldExcludePath('packages/chess-core/data/games.pgn'), true);
  assert.equal(shouldExcludePath('OpenChessCoach/1qschool1-collection/file.json'), true);
  assert.equal(shouldExcludePath('public/assets/aistudio/blob.json'), true);
  assert.equal(shouldExcludePath('apps/web/dist/index.html'), true);
  assert.equal(shouldExcludePath('../escape.txt'), true);

  assert.equal(shouldExcludePath('.env.example'), false);
  assert.equal(shouldExcludePath('package.json'), false);
  assert.equal(shouldExcludePath('apps/web/src/main.jsx'), false);
  assert.equal(shouldExcludePath('apps/api/src/server.js'), false);
  assert.equal(shouldExcludePath('.agents/skills/emil-design-eng/SKILL.md'), false);
  assert.equal(shouldExcludePath('.claude/skills/impeccable/SKILL.md'), false);
  assert.equal(shouldExcludePath('DESIGN.md'), false);
});

test('collectExportFiles skips symlinks and excluded files, and streamZipArchive writes a valid ZIP archive', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'occ-zip-test-'));
  const outsideFile = path.join(os.tmpdir(), `occ-outside-${Date.now()}.txt`);
  fs.writeFileSync(outsideFile, 'secret outside content');

  try {
    fs.mkdirSync(path.join(tempRoot, 'apps', 'web'), { recursive: true });
    fs.mkdirSync(path.join(tempRoot, 'node_modules', 'pkg'), { recursive: true });
    fs.mkdirSync(path.join(tempRoot, 'packages', 'chess-core', 'data'), { recursive: true });

    fs.writeFileSync(path.join(tempRoot, 'package.json'), '{"name":"demo"}\n');
    fs.writeFileSync(path.join(tempRoot, '.env'), 'SECRET=topsecret\n');
    fs.writeFileSync(path.join(tempRoot, '.env.example'), 'SECRET=\n');
    fs.writeFileSync(path.join(tempRoot, 'apps', 'web', 'café.txt'), 'Hello OpenChessCoach! '.repeat(40));
    fs.writeFileSync(path.join(tempRoot, 'node_modules', 'pkg', 'index.js'), 'module.exports = 1;');
    fs.writeFileSync(path.join(tempRoot, 'packages', 'chess-core', 'data', 'blocked.txt'), 'blocked');
    fs.symlinkSync(outsideFile, path.join(tempRoot, 'escape-link.txt'));

    const manifest = await collectExportFiles(tempRoot);
    const relPaths = manifest.files.map((f) => f.relPath).sort();
    assert.deepEqual(relPaths, ['.env.example', 'apps/web/café.txt', 'package.json']);
    assert.equal(manifest.fileCount, 3);

    const chunks = [];
    const sink = new Writable({
      write(chunk, _enc, cb) {
        chunks.push(Buffer.from(chunk));
        cb();
      }
    });

    const result = await streamZipArchive(manifest.files, sink);
    assert.equal(result.aborted, false);
    assert.equal(result.writtenFiles, 3);

    const zipPath = path.join(tempRoot, 'out.zip');
    fs.writeFileSync(zipPath, Buffer.concat(chunks));

    // Verify full ZIP CRC32, headers, and UTF-8 extraction via Python zipfile.
    const verifyOut = execFileSync('python3', [
      '-c',
      `import json, zipfile, sys
with zipfile.ZipFile(sys.argv[1], 'r') as zf:
  bad = zf.testzip()
  assert bad is None, f"corrupt member: {bad}"
  names = sorted(zf.namelist())
  content = zf.read('openchesscoach/apps/web/café.txt').decode('utf-8')
  print(json.dumps({"names": names, "len": len(content)}))`,
      zipPath
    ], { encoding: 'utf8' });

    const parsed = JSON.parse(verifyOut);
    assert.deepEqual(parsed.names, [
      'openchesscoach/.env.example',
      'openchesscoach/apps/web/café.txt',
      'openchesscoach/package.json'
    ]);
    assert.equal(parsed.len, 'Hello OpenChessCoach! '.repeat(40).length);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
    fs.rmSync(outsideFile, { force: true });
  }
});

test('buildArchiveFilename formats deterministic dated filename', () => {
  const name = buildArchiveFilename(new Date('2026-12-02T18:00:00Z'));
  assert.equal(name, 'openchesscoach-codebase-2026-12-02.zip');
});
