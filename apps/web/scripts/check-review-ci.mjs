#!/usr/bin/env node
// Single entry point for the review checks in CI. Starts an isolated Vite
// server on port 5199 (strict), then runs the polish, stress/interaction, and
// live-engine checks in order. Port 5000 must be free because the live check
// owns the API process it starts and stops.
//
//   npm run check:review
//
// Override the Vite port with REVIEW_CI_PORT if 5199 is already occupied.

import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.resolve(here, '..');
const PORT = Number(process.env.REVIEW_CI_PORT || 5199);
const BASE = `http://127.0.0.1:${PORT}`;
const webRequire = createRequire(path.join(WEB_DIR, 'package.json'));
const VITE_CLI = path.join(path.dirname(webRequire.resolve('vite/package.json')), 'bin', 'vite.js');
const checks = [
  ['review polish', 'check-review-polish.mjs'],
  ['review stress and interaction', 'check-review-regressions.mjs'],
  ['live engine review', 'check-live-review.mjs']
];

let vite = null;
let viteLog = '';
let stopping = false;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function collect(chunk) {
  viteLog += String(chunk);
  if (viteLog.length > 12_000) viteLog = viteLog.slice(-12_000);
}

function tail(text, lines = 30) {
  return text.trim().split(/\r?\n/).slice(-lines).join('\n');
}

async function probe(url) {
  try {
    await fetch(url, { signal: AbortSignal.timeout(1000) });
    return true;
  } catch (_error) {
    return false;
  }
}

async function startVite() {
  if (await probe(BASE)) {
    throw new Error(`Port ${PORT} is already serving ${BASE}. Stop it or set REVIEW_CI_PORT.`);
  }

  vite = spawn(process.execPath, [VITE_CLI, '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], {
    cwd: WEB_DIR,
    env: { ...process.env, BROWSER: 'none' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    detached: process.platform !== 'win32'
  });
  vite.stdout.on('data', collect);
  vite.stderr.on('data', collect);

  const started = Date.now();
  while (Date.now() - started < 45_000) {
    if (vite.exitCode !== null) {
      throw new Error(`Vite exited before becoming ready.\n${tail(viteLog)}`);
    }
    if (await probe(BASE)) {
      console.log(`Vite ready at ${BASE}`);
      return;
    }
    await sleep(300);
  }
  throw new Error(`Vite did not become ready at ${BASE}.\n${tail(viteLog)}`);
}

async function stopVite() {
  const child = vite;
  vite = null;
  if (!child || child.exitCode !== null) return;

  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    return;
  }

  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch (_error) {
    child.kill('SIGTERM');
  }
  await Promise.race([
    new Promise((resolve) => child.once('exit', resolve)),
    sleep(3000)
  ]);
  if (child.exitCode === null) {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch (_error) {
      child.kill('SIGKILL');
    }
  }
}

function runCheck(file) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(here, file)], {
      cwd: WEB_DIR,
      env: { ...process.env, BASE },
      stdio: 'inherit',
      windowsHide: true
    });
    child.once('error', (error) => {
      console.error(error);
      resolve(1);
    });
    child.once('exit', (code, signal) => resolve(signal ? 1 : code ?? 1));
  });
}

async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  console.error(`\nStopping review CI (${signal})...`);
  await stopVite();
  process.exit(signal === 'SIGINT' ? 130 : 143);
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => { void shutdown(signal); });
}

let failed = false;
try {
  await startVite();
  for (const [label, file] of checks) {
    console.log(`\n=== Review CI: ${label} ===`);
    const code = await runCheck(file);
    if (code !== 0) {
      console.error(`\nReview CI failed in ${label} (${file}).`);
      failed = true;
      break;
    }
  }
} catch (error) {
  console.error(`\nReview CI could not start: ${error.message}`);
  failed = true;
} finally {
  await stopVite();
}

if (failed) process.exit(1);
console.log('\nREVIEW CI PASSED');
