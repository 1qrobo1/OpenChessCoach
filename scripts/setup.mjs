#!/usr/bin/env node
// setup - one-command local setup for OpenChessCoach.
//
// Steps:
//   1. check Node.js 20+ (hard requirement)
//   2. npm ci - clean install that exactly matches package-lock.json
//   3. install the Playwright Chromium browser used by the probe scripts
//   4. print the Stockfish step (manual - never downloaded for you)
//   5. print the optional .env step for the vision-review dev script
//
// --dry-run prints the steps without executing anything.
// No secrets are read or printed; nothing calls an external API.

import { spawn } from 'node:child_process';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const dryRun = process.argv.includes('--dry-run');
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const shellForNpm = process.platform === 'win32';
const MIN_NODE_MAJOR = 20;

function step(label) {
  console.log(`\n==> ${label}${dryRun ? '  [dry-run: not executed]' : ''}`);
}

function run(command, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: 'inherit', ...options });
    child.on('error', (error) => {
      console.error(`Could not start ${command}: ${error.message}`);
      resolve(false);
    });
    child.on('close', (code) => resolve(code === 0));
  });
}

async function main() {
  console.log('OpenChessCoach setup');

  // 1. Node version gate
  const major = Number(process.versions.node.split('.')[0]);
  step(`Check Node.js ${MIN_NODE_MAJOR}+ (found ${process.versions.node})`);
  if (major < MIN_NODE_MAJOR) {
    console.error(`Node.js ${MIN_NODE_MAJOR} or newer is required. Install it from https://nodejs.org/ and rerun this script.`);
    process.exit(1);
  }
  console.log('ok');

  // 2. Clean dependency install
  step('npm ci (clean install from package-lock.json)');
  if (!dryRun) {
    if (!(await run(npmCommand, ['ci'], { cwd: root, shell: shellForNpm }))) {
      console.error('npm ci failed - see the output above.');
      process.exit(1);
    }
  }

  // 3. Playwright Chromium browser for the probe scripts
  step('Install the Playwright Chromium browser (probes)');
  if (!dryRun) {
    let playwrightCli = null;
    try {
      playwrightCli = path.join(path.dirname(require.resolve('playwright/package.json')), 'cli.js');
    } catch { playwrightCli = null; }
    if (playwrightCli === null || !(await run(process.execPath, [playwrightCli, 'install', 'chromium'], { cwd: root }))) {
      console.error('Playwright browser install failed - see the output above.');
      process.exit(1);
    }
  }

  // 4. Stockfish (manual step - never downloaded for you)
  console.log(`
Manual step - Stockfish (required for analysis; GPL-3.0; not bundled):
  1. Download a release for your platform from https://stockfishchess.org/download/
  2. Place the binary as stockfish.exe at the repository root, or set
     STOCKFISH_PATH to its full path.
  The engine is picked up automatically afterwards (see scripts/doctor.mjs).`);

  console.log(`
Next steps:
  node scripts/doctor.mjs    verify your setup
  npm run dev                 start OpenChessCoach (http://localhost:3000)
  node scripts/verify.mjs    full local verification pipeline

${dryRun ? 'Dry run complete - nothing was executed or installed.' : 'Setup complete.'}`);
  process.exit(0);
}

main();
