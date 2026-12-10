#!/usr/bin/env node
// verify - full local verification pipeline for OpenChessCoach.
//
// Runs, in order:
//   1. npm test --workspaces --if-present
//   2. npm run build
//   3. The app-level verification scripts (check:layout, probe:review,
//      probe:links), each pointed - through env configuration - at the
//      API + Vite dev-server pair that this script starts on two
//      distinct ports:
//        WEB_PORT  Vite dev-server port (default 5173)
//        API_PORT  API server port      (default 5000)
//
// The servers are always started and stopped by this script; the probe
// scripts detect them running and connect. The API is started with
// PORT=<API_PORT>, and Vite with scripts/verify.vite.config.mjs, which
// reuses the app's own vite.config.js and overrides only the port and
// the /api proxy target (the app config hardcodes 5173/5000).
//
// Engine note: all three probe scripts gate their server readiness on
// GET /api/health, which the API reports as 503 until Stockfish is
// available, and check:layout / probe:review additionally drive a real
// engine review. When Stockfish is not installed, the probe phases are
// therefore ALL SKIPPED with a loud notice - the same convention the
// API's own engine tests use - and verify stops after tests + build
// without starting any servers. --require-engine makes the engine a
// hard requirement instead (the CI probes workflow uses this).
//
// No secrets are read or printed; nothing calls an external API.
//
// Usage: node scripts/verify.mjs [--require-engine]

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const apiDir = path.join(root, 'apps', 'api');
const webDir = path.join(root, 'apps', 'web');

const webPort = Number(process.env.WEB_PORT || 5173);
const apiPort = Number(process.env.API_PORT || 5000);
const webUrl = `http://127.0.0.1:${webPort}`;
const apiUrl = `http://127.0.0.1:${apiPort}`;
const requireEngine = process.argv.includes('--require-engine');

const summaryLines = [];
const note = (status, name, reason = '') => summaryLines.push({ status, name, reason });
const engineMissingReason = 'Stockfish is not installed (see scripts/doctor.mjs for the fix)';
const healthGateReason = 'the probe scripts gate readiness on /api/health, which reports 503 until Stockfish is available';

const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const shellForNpm = process.platform === 'win32';

function runStep(label, command, args, options = {}) {
  console.log(`\n==> ${label}`);
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: 'inherit', ...options });
    child.on('error', (error) => {
      console.error(`Could not start ${command}: ${error.message}`);
      resolve(false);
    });
    child.on('close', (code) => resolve(code === 0));
  });
}

function startLabeled(command, args, options, label) {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options });
  const print = (chunk) => process.stdout.write(`[${label}] ${chunk}`);
  child.stdout.on('data', print);
  child.stderr.on('data', print);
  return child;
}

function killTree(child) {
  if (!child || child.pid === undefined || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    try { spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* already gone */ }
  } else {
    try { child.kill('SIGTERM'); } catch { /* already gone */ }
  }
}

function waitForHttp(url, timeoutMs, label, acceptAnyStatus = false) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const attempt = async () => {
      try {
        const response = await fetch(url);
        // Any answer means the server is up; /api/health legitimately
        // returns 503 while the engine is missing.
        if (acceptAnyStatus ? response.status < 600 : (response.ok || response.status < 500)) return resolve(true);
      } catch { /* not up yet */ }
      if (Date.now() > deadline) {
        return reject(new Error(`${label} did not become ready at ${url} within ${Math.round(timeoutMs / 1000)}s`));
      }
      setTimeout(attempt, 500);
    };
    attempt();
  });
}

function isPortFree(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: '127.0.0.1' });
    socket.setTimeout(400);
    const finish = (free) => { socket.destroy(); resolve(free); };
    socket.on('connect', () => finish(false));
    socket.on('timeout', () => finish(false));
    socket.on('error', () => finish(true));
  });
}

// Mirrors apps/api/src/engine.js: STOCKFISH_PATH, else stockfish.exe at
// the repository root. Values are never printed.
function stockfishAvailable() {
  if (process.env.STOCKFISH_PATH) return fs.existsSync(process.env.STOCKFISH_PATH);
  return fs.existsSync(path.join(root, 'stockfish.exe'));
}

function runProbeScript(label, scriptPath) {
  console.log(`\n==> ${label}`);
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [scriptPath], {
      cwd: webDir,
      env: { ...process.env, LAYOUT_WEB_URL: webUrl, LAYOUT_API_URL: apiUrl },
      stdio: 'inherit'
    });
    child.on('error', (error) => {
      console.error(`Could not start ${scriptPath}: ${error.message}`);
      resolve(false);
    });
    child.on('close', (code) => resolve(code === 0));
  });
}

function printSummary() {
  console.log('\nverify summary');
  for (const line of summaryLines) {
    const tag = line.status === 'PASS' ? 'ok  ' : line.status === 'SKIP' ? 'skip' : 'FAIL';
    console.log(`  ${tag}  ${line.name}${line.reason ? ` - ${line.reason}` : ''}`);
  }
  const skipped = summaryLines.filter((line) => line.status === 'SKIP').length;
  if (skipped > 0) {
    console.log(`\n${skipped} phase(s) skipped. Install Stockfish (see scripts/doctor.mjs) and rerun, or use --require-engine to make the engine mandatory.`);
  }
}

async function main() {
  if (!Number.isInteger(webPort) || webPort <= 0 || !Number.isInteger(apiPort) || apiPort <= 0 || webPort === apiPort) {
    console.error('WEB_PORT and API_PORT must be distinct positive integers.');
    process.exit(1);
  }

  const engineReady = stockfishAvailable();
  if (!engineReady && requireEngine) {
    console.error(`--require-engine: ${engineMissingReason}`);
    process.exit(1);
  }
  if (!engineReady) {
    note('SKIP', 'check:layout', engineMissingReason);
    note('SKIP', 'probe:review', engineMissingReason);
    note('SKIP', 'probe:links', healthGateReason);
  }

  // Release hygiene first: cheap, engine-free checks that every other phase
  // relies on. A host outside the allowlist or an unsourced number in the docs
  // must stop the pipeline before tests and probes run.
  for (const [label, args] of [
    ['check:network', ['run', 'check:network']],
    ['check:docs', ['run', 'check:docs']],
    ['test:scripts', ['run', 'test:scripts']]
  ]) {
    const ok = await runStep(`npm run ${label}`, npmCommand, args, { cwd: root, shell: shellForNpm });
    if (!ok) { note('FAIL', label); printSummary(); process.exit(1); }
    note('PASS', label);
  }

  const testsOk = await runStep('npm test --workspaces --if-present', npmCommand, ['test', '--workspaces', '--if-present'], { cwd: root, shell: shellForNpm });
  if (!testsOk) { note('FAIL', 'npm test'); printSummary(); process.exit(1); }
  note('PASS', 'npm test');

  const buildOk = await runStep('npm run build', npmCommand, ['run', 'build'], { cwd: root, shell: shellForNpm });
  if (!buildOk) { note('FAIL', 'npm run build'); printSummary(); process.exit(1); }
  note('PASS', 'npm run build');

  if (!engineReady) {
    console.log(`\n[SKIP] check:layout - ${engineMissingReason}`);
    console.log(`[SKIP] probe:review - ${engineMissingReason}`);
    console.log(`[SKIP] probe:links  - ${healthGateReason}`);
    console.log('\nNo servers were started; stopping after tests + build.');
    printSummary();
    process.exit(0);
  }

  const webFree = await isPortFree(webPort);
  const apiFree = await isPortFree(apiPort);
  if (!webFree || !apiFree) {
    console.error(`Cannot start the stack: port ${!webFree ? webPort : apiPort} is already in use. Stop the other server or choose different WEB_PORT/API_PORT values.`);
    process.exit(1);
  }

  console.log(`\nStarting API on 127.0.0.1:${apiPort} and Vite dev server on 127.0.0.1:${webPort}`);
  const apiChild = startLabeled(process.execPath, [path.join('src', 'server.js')], {
    cwd: apiDir,
    env: { ...process.env, PORT: String(apiPort), HOST: '127.0.0.1' }
  }, 'api');

  const viteBin = path.join(path.dirname(require.resolve('vite/package.json')), 'bin', 'vite.js');
  const viteChild = startLabeled(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', String(webPort)], {
    cwd: webDir,
    env: { ...process.env, WEB_PORT: String(webPort), API_PORT: String(apiPort) }
  }, 'vite');

  let failed = false;
  try {
    await waitForHttp(`${apiUrl}/api/health`, 60_000, 'API server', true);
    await waitForHttp(webUrl, 60_000, 'Vite dev server');

    const layoutScript = path.join(webDir, 'scripts', 'check-review-layout.mjs');
    const probeReviewScript = path.join(webDir, 'scripts', 'probe-review.mjs');
    const probeLinksScript = path.join(webDir, 'scripts', 'probe-links.mjs');

    if (await runProbeScript('check:layout (apps/web)', layoutScript)) note('PASS', 'check:layout');
    else { note('FAIL', 'check:layout'); failed = true; }

    if (await runProbeScript('probe:review (apps/web)', probeReviewScript)) note('PASS', 'probe:review');
    else { note('FAIL', 'probe:review'); failed = true; }

    if (await runProbeScript('probe:links (apps/web)', probeLinksScript)) note('PASS', 'probe:links');
    else { note('FAIL', 'probe:links'); failed = true; }
  } catch (error) {
    console.error(String(error && error.message ? error.message : error));
    failed = true;
  } finally {
    killTree(viteChild);
    killTree(apiChild);
  }

  printSummary();
  process.exit(failed ? 1 : 0);
}

main();
