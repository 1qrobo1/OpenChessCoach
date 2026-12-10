const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const LOG_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'occ-engine-log-'));
process.env.OCC_DATA_DIR = LOG_ROOT;

const { app } = require('../src/server');
const { enginePool, engineStatus, shutdown } = require('../src/engine');

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function listen() {
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

function stockfishChildren() {
  const fromPool = enginePool.workers
    .map((worker) => worker?.process?.pid)
    .filter((pid) => Number.isInteger(pid) && pid > 0);
  if (fromPool.length) return fromPool;
  if (process.platform !== 'win32') return [];
  const output = execFileSync('powershell.exe', ['-NoProfile', '-Command',
    `Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq ${process.pid} -and $_.Name -eq 'stockfish.exe' } | Select-Object -ExpandProperty ProcessId`
  ], { encoding: 'utf8' });
  return output.split(/\s+/).filter(Boolean).map(Number);
}

async function health(base) {
  const response = await fetch(`${base}/api/health`);
  return { status: response.status, body: await response.json() };
}

test.after(() => {
  shutdown();
  fs.rmSync(LOG_ROOT, { recursive: true, force: true });
});

test('health is available only when the real engine can complete a depth-1 analysis', { skip: !engineStatus().binaryExists, timeout: 30000 }, async () => {
  const { server, base } = await listen();
  try {
    const initial = await health(base);
    assert.equal(initial.status, 200);
    assert.equal(initial.body.engine.available, true);
    assert.ok(initial.body.engine.readyWorkers >= 1);
    assert.ok('lastError' in initial.body.engine);
    const analysis = await fetch(`${base}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fen: START_FEN, depth: 1 })
    });
    assert.equal(analysis.status, 200);
    assert.match((await analysis.json()).bestMoveUci, /^[a-h][1-8][a-h][1-8]/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('a real Stockfish kill fails the request and health reports the dead worker', { skip: !engineStatus().binaryExists, timeout: 30000 }, async () => {
  const { server, base } = await listen();
  try {
    const ready = await health(base);
    assert.equal(ready.status, 200);
    const analysis = fetch(`${base}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fen: START_FEN, depth: 30 })
    });
    let pids = [];
    for (let attempt = 0; attempt < 50 && !pids.length; attempt += 1) {
      await sleep(100);
      pids = stockfishChildren();
    }
    assert.ok(pids.length > 0, 'the real Stockfish child should be running');
    for (const pid of pids) {
      if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(pid), '/F'], { stdio: 'ignore' });
      else process.kill(pid, 'SIGKILL');
    }

    const failed = await analysis;
    assert.equal(failed.status, 503);
    assert.match((await failed.json()).error, /Engine exited|write EPIPE/);

    const logPath = path.join(LOG_ROOT, 'logs', 'engine.log');
    let exitEvent = null;
    for (let attempt = 0; attempt < 20 && !exitEvent; attempt += 1) {
      if (fs.existsSync(logPath)) {
        const lines = fs.readFileSync(logPath, 'utf8').trim().split(/\r?\n/).filter(Boolean);
        const parsed = JSON.parse(lines.at(-1));
        if (parsed.event === 'engine-exit') exitEvent = parsed;
      }
      if (!exitEvent) await sleep(100);
    }
    assert.ok(exitEvent, 'a killed engine must append a rotating diagnostics event');
    assert.ok(typeof exitEvent.code === 'number' || typeof exitEvent.signal === 'string');
    assert.equal(typeof exitEvent.uptimeMs, 'number');
    assert.equal(typeof exitEvent.lastUciCommand, 'string');
    assert.equal(typeof exitEvent.stderr, 'string');
    assert.equal(JSON.stringify(exitEvent).includes(START_FEN), false, 'diagnostics must not contain PGN or position data');

    let dead = null;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const current = await health(base);
      if (current.status === 503) { dead = current; break; }
      await sleep(100);
    }
    assert.ok(dead, 'health must not claim available while the killed worker cannot analyse');
    assert.equal(dead.body.engine.available, false);
    assert.match(dead.body.engine.lastError || dead.body.engine.lastProbeError || '', /Engine exited \(code (?:\d+|unknown)/);

    let recovered = null;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      await sleep(100);
      const current = await health(base);
      if (current.status === 200 && current.body.engine.available) { recovered = current; break; }
    }
    assert.ok(recovered, 'the engine should restart and pass its probe after backoff');
    const after = await fetch(`${base}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fen: START_FEN, depth: 1 })
    });
    assert.equal(after.status, 200);
    assert.match((await after.json()).bestMoveUci, /^[a-h][1-8][a-h][1-8]/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
