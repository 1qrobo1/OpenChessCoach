#!/usr/bin/env node
'use strict';

// H3: does aborting a review actually stop Stockfish?
//
// The API aborts engine work when the client disconnects (`res.on('close')` ->
// `controller.abort()` -> `stop` on the active worker). This script measures
// that claim instead of trusting it:
//
//   1. starts the real server on H3_PORT (default 8211) with a real Stockfish;
//   2. starts a review of the 98-ply fixture and aborts the HTTP request after
//      5 s, mid-search;
//   3. samples the stockfish process count and total CPU time every second for
//      30 seconds (the required window), plus the server's engine status;
//   4. reports whether CPU stopped growing, and whether the engine still
//      answers a shallow analysis afterwards.
//
// Measurement only: no production file is touched.
//
// Env: H3_PORT (8211), H3_SAMPLES (30), H3_SAMPLE_MS (1000),
//      H3_ABORT_AFTER_MS (5000), H3_DEPTH (22), STOCKFISH_PATH.

const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

const PORT = Number(process.env.H3_PORT || 8211);
const SAMPLES = Number(process.env.H3_SAMPLES || 30);
const SAMPLE_MS = Number(process.env.H3_SAMPLE_MS || 1000);
const ABORT_AFTER_MS = Number(process.env.H3_ABORT_AFTER_MS || 5000);
const DEPTH = Number(process.env.H3_DEPTH || 22);

const ROOT = path.join(__dirname, '..', '..', '..');
const BINARY = process.env.STOCKFISH_PATH || path.join(ROOT, 'stockfish.exe');
const PGN_FILE = path.join(ROOT, 'packages', 'chess-core', 'test-fixtures', 'classification', 'chesscom-184313699910.pgn');
const BASE = `http://127.0.0.1:${PORT}`;

function log(line) {
  console.log(line);
}

function runPowerShell(script, timeoutMs = 60000) {
  return new Promise((resolve) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
    let out = '';
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout.on('data', (chunk) => { out += chunk.toString(); });
    child.on('close', () => { clearTimeout(timer); resolve(out); });
    child.on('error', () => { clearTimeout(timer); resolve(''); });
  });
}

// One PowerShell process samples N times, so the sampling loop itself does not
// perturb the measurement with a process spawn every second.
function sampleScript(count, intervalMs) {
  return [
    '$start=Get-Date',
    '$next=0',
    `for($i=0;$i -lt ${count};$i++){`,
    "  $p=@(Get-Process -Name stockfish -ErrorAction SilentlyContinue)",
    '  $c=($p | Measure-Object -Property CPU -Sum).Sum',
    '  if(-not $c){$c=0}',
    '  $t=[int]((Get-Date)-$start).TotalMilliseconds',
    '  Write-Output "$i,$t,$($p.Count),$c"',
    '  $next += ' + intervalMs,
    '  $delay = $next - [int]((Get-Date)-$start).TotalMilliseconds',
    '  if($delay -gt 0){ Start-Sleep -Milliseconds $delay }',
    '}',
    'Write-Output "done"'
  ].join("\n");
}

function parseSamples(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^\d+,\d+,\d+,[\d.]+$/.test(line))
    .map((line) => {
      const [index, ms, count, cpu] = line.split(',');
      return { index: Number(index), ms: Number(ms), count: Number(count), cpu: Number(cpu) };
    });
}

async function quickSample() {
  const out = await runPowerShell(
    "$p=@(Get-Process -Name stockfish -ErrorAction SilentlyContinue); $c=($p|Measure-Object -Property CPU -Sum).Sum; if(-not $c){$c=0}; Write-Output \"$($p.Count),$c\""
  );
  const [count, cpu] = out.trim().split(',');
  return { count: Number(count || 0), cpu: Number(cpu || 0) };
}

async function health() {
  const response = await fetch(`${BASE}/api/health`);
  if (!response.ok) throw new Error(`health returned ${response.status}`);
  return response.json();
}

async function waitForServer(deadlineMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < deadlineMs) {
    try {
      const body = await health();
      if (body.ok) return body;
    } catch (_error) { /* not up yet */ }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`server did not become healthy on ${BASE} within ${deadlineMs} ms`);
}

async function main() {
  if (!fs.existsSync(BINARY)) throw new Error(`Stockfish not found at ${BINARY}`);
  if (!fs.existsSync(PGN_FILE)) throw new Error(`fixture not found at ${PGN_FILE}`);
  const pgn = fs.readFileSync(PGN_FILE, 'utf8');

  log(`H3 abort-vs-engine experiment`);
  log(`engine: ${BINARY}`);
  log(`server: ${BASE} (port ${PORT})`);
  log(`review depth: ${DEPTH}; abort after ${ABORT_AFTER_MS} ms; sampling ${SAMPLES} x ${SAMPLE_MS} ms`);

  const server = spawn(process.execPath, ['src/server.js'], {
    cwd: path.join(ROOT, 'apps', 'api'),
    env: { ...process.env, PORT: String(PORT), STOCKFISH_PATH: BINARY },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let serverLog = '';
  server.stdout.on('data', (chunk) => { serverLog += chunk.toString(); });
  server.stderr.on('data', (chunk) => { serverLog += chunk.toString(); });

  try {
    const boot = await waitForServer();
    log(`health before: workers=${boot.engine?.workers ?? boot.workers ?? 'n/a'} busy=${boot.engine?.busy ?? boot.busy ?? 'n/a'}`);

    const controller = new AbortController();
    const reviewStarted = Date.now();
    const reviewPromise = fetch(`${BASE}/api/review`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pgn, depth: DEPTH, queue: 'batch' }),
      signal: controller.signal
    })
      .then(async (response) => ({ status: response.status, durationMs: Date.now() - reviewStarted }))
      .catch((error) => ({ error: error.name, durationMs: Date.now() - reviewStarted }));

    const abortTimer = setTimeout(() => controller.abort(), ABORT_AFTER_MS);
    await new Promise((resolve) => setTimeout(resolve, ABORT_AFTER_MS - 300));
    const before = await quickSample();
    log(`engine before abort: processes=${before.count} cpu=${before.cpu.toFixed(2)}s`);

    const outcome = await reviewPromise;
    clearTimeout(abortTimer);
    const abortedAt = Date.now();
    log(`review request: ${outcome.error ? `aborted client-side (${outcome.error})` : `HTTP ${outcome.status}`} after ${outcome.durationMs} ms`);

    const after = await quickSample();
    log(`engine just after abort: processes=${after.count} cpu=${after.cpu.toFixed(2)}s`);

    log(`sampling ${SAMPLES} x ${SAMPLE_MS} ms ...`);
    const samplePromise = runPowerShell(sampleScript(SAMPLES, SAMPLE_MS), SAMPLES * SAMPLE_MS + 20000);
    await new Promise((resolve) => setTimeout(resolve, Math.floor((SAMPLES * SAMPLE_MS) / 2)));
    const mid = await health().catch(() => null);
    if (mid) log(`health mid-window: workers=${mid.engine?.workers ?? mid.workers ?? 'n/a'} busy=${mid.engine?.busy ?? mid.busy ?? 'n/a'}`);

    const samples = parseSamples(await samplePromise);
    if (samples.length === 0) throw new Error('no CPU samples were produced');

    const first = samples[0];
    const last = samples[samples.length - 1];
    const windowS = Math.max(0.001, (last.ms - first.ms) / 1000);
    const growthS = last.cpu - first.cpu;
    const growthPerSecond = growthS / windowS;
    const maxProcesses = Math.max(...samples.map((s) => s.count));

    log('');
    log('sample  t(ms)  stockfish  cpu(s)  cpu_delta(s)');
    for (const sample of samples) {
      log(`${String(sample.index).padStart(6)} ${String(sample.ms).padStart(6)} ${String(sample.count).padStart(10)} ${sample.cpu.toFixed(2).padStart(7)} ${(sample.cpu - first.cpu).toFixed(2).padStart(12)}`);
    }
    log('');
    log(`window: ${windowS.toFixed(1)} s, max stockfish processes: ${maxProcesses}`);
    log(`CPU growth over window: ${growthS.toFixed(2)} s (${growthPerSecond.toFixed(3)} s/s)`);

    // After the abort the engine must not keep searching: allow a small tail for
    // the stop handshake and the last sample's rounding, nothing more.
    const stopped = growthPerSecond <= 0.05;
    log(`verdict: ${stopped ? 'PASS — CPU stopped growing after abort' : 'FAIL — engine kept searching after abort'}`);

    const completionLines = serverLog.split(/\r?\n/).filter((line) => /review/i.test(line));
    log(`server log lines mentioning review: ${completionLines.length}`);

    const final = await health().catch((error) => ({ error: error.message }));
    log(`health after: ${final.error ? `error: ${final.error}` : `ok, workers=${final.engine?.workers ?? final.workers ?? 'n/a'} busy=${final.engine?.busy ?? final.busy ?? 'n/a'}`}`);

    // The retired search must not poison the pool: a fresh shallow analysis
    // still has to answer.
    const probe = await fetch(`${BASE}/api/analyze`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', depth: 6 })
    }).then(async (response) => ({ status: response.status, body: await response.json() }))
      .catch((error) => ({ status: 0, body: { error: error.message } }));
    const reusable = probe.status === 200 && (Number.isFinite(probe.body?.rawCp) || typeof probe.body?.score === 'string');
    log(`post-abort analyze probe: HTTP ${probe.status} (${reusable ? 'engine reusable' : 'engine NOT reusable'})`);

    log('');
    log(`RESULT ${stopped && reusable ? 'PASS' : 'FAIL'} (aborted at ${abortedAt}, server pid ${server.pid})`);
    return stopped && reusable ? 0 : 1;
  } finally {
    try { server.kill(); } catch (_error) { /* already gone */ }
    if (serverLog.trim()) {
      log('');
      log('server log:');
      log(serverLog.trim().split(/\r?\n/).slice(-15).join('\n'));
    }
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error(`H3 experiment failed: ${error.message}`);
    process.exit(2);
  });
