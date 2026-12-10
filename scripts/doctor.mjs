#!/usr/bin/env node
// doctor - environment health check for OpenChessCoach.
//
// Checks: Node.js version, installed dependencies (including the
// Playwright Chromium browser used by the probe scripts), Stockfish
// availability, and that the dev-server ports are free. Text output
// only, with clear fixes.
//
// This script NEVER prints environment variable values. When an
// override like STOCKFISH_PATH, WEB_PORT, or API_PORT is set, only the
// fact that it is set (and whether it resolves) is printed.
//
// Exit code: 0 = all checks passed, 1 = at least one check failed.

import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');

// Mirror the app's own defaults: apps/web/vite.config.js (port 5173)
// and apps/api/src/server.js (PORT 5000).
const DEFAULT_WEB_PORT = 5173;
const DEFAULT_API_PORT = 5000;
const MIN_NODE_MAJOR = 20;

let failures = 0;

function check(ok, label, detail, fix) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (detail) console.log(`      ${detail}`);
  if (!ok) {
    if (fix) console.log(`      Fix: ${fix}`);
    failures += 1;
  }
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

function chromiumBrowsersDirectory() {
  const custom = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (custom) return custom;
  const home = os.homedir();
  if (process.platform === 'win32') return path.join(home, 'AppData', 'Local', 'ms-playwright');
  if (process.platform === 'darwin') return path.join(home, 'Library', 'Caches', 'ms-playwright');
  return path.join(home, '.cache', 'ms-playwright');
}

async function main() {
  console.log('OpenChessCoach doctor\n');

  // 1. Node.js version
  const major = Number(process.versions.node.split('.')[0]);
  check(
    major >= MIN_NODE_MAJOR,
    'Node.js version',
    `found ${process.versions.node}; ${MIN_NODE_MAJOR} or newer is required`,
    `install Node.js ${MIN_NODE_MAJOR} or newer from https://nodejs.org/`
  );

  // 2. Workspace dependencies
  const requiredPackages = [
    'vite/package.json',
    'react/package.json',
    'express/package.json',
    'chess.js/package.json',
    'playwright/package.json',
    '@openchesscoach/core/package.json'
  ];
  const missing = requiredPackages.filter((id) => {
    try { require.resolve(id); return false; } catch { return true; }
  });
  check(
    missing.length === 0,
    'Dependencies installed (npm workspaces)',
    missing.length === 0 ? 'all workspace dependencies resolve' : `${missing.length} package(s) could not be resolved: ${missing.join(', ')}`,
    'run: node scripts/setup.mjs  (or: npm ci at the repository root)'
  );

  // 2b. Playwright Chromium browser (used by check:layout / probe scripts)
  let chromiumFound = false;
  try {
    const browsersDir = chromiumBrowsersDirectory();
    chromiumFound = fs.existsSync(browsersDir) && fs.readdirSync(browsersDir).some((entry) => entry.startsWith('chromium'));
  } catch { chromiumFound = false; }
  check(
    chromiumFound,
    'Playwright Chromium browser',
    chromiumFound ? 'installed for the probe scripts' : 'not found in the browser cache',
    'run: npx playwright install chromium'
  );

  // 3. Stockfish (mirrors apps/api/src/engine.js; values never printed)
  if (process.env.STOCKFISH_PATH) {
    const exists = fs.existsSync(process.env.STOCKFISH_PATH);
    check(
      exists,
      'Stockfish engine',
      exists ? 'found via STOCKFISH_PATH (value not shown)' : 'STOCKFISH_PATH is set but does not point at an existing file (value not shown)',
      'point STOCKFISH_PATH at the Stockfish binary, or unset it and place stockfish.exe at the repository root'
    );
  } else {
    const found = fs.existsSync(path.join(root, 'stockfish.exe'));
    check(
      found,
      'Stockfish engine',
      found ? 'found at the repository root (stockfish.exe)' : 'not found (no STOCKFISH_PATH override and no stockfish.exe at the repository root)',
      'download a Stockfish release from https://stockfishchess.org/download/ and place the binary as stockfish.exe at the repository root, or set STOCKFISH_PATH to its full path (Stockfish is GPL-3.0 and is not bundled with this repository)'
    );
  }

  // 4. Ports free. The app's default ports are printed as plain numbers
  //    (they are source constants, not environment values). Configured
  //    WEB_PORT/API_PORT overrides are also checked, but their values are
  //    never printed.
  const webOverridden = process.env.WEB_PORT !== undefined;
  const apiOverridden = process.env.API_PORT !== undefined;
  const webPort = Number(process.env.WEB_PORT || DEFAULT_WEB_PORT);
  const apiPort = Number(process.env.API_PORT || DEFAULT_API_PORT);

  const defaultWebFree = await isPortFree(DEFAULT_WEB_PORT);
  check(
    defaultWebFree,
    `Default web dev-server port ${DEFAULT_WEB_PORT} is free`,
    defaultWebFree ? 'nothing is listening on it' : 'another process is listening on it',
    'stop the process using it, or set WEB_PORT before running scripts/verify.mjs'
  );
  const defaultApiFree = await isPortFree(DEFAULT_API_PORT);
  check(
    defaultApiFree,
    `Default API port ${DEFAULT_API_PORT} is free`,
    defaultApiFree ? 'nothing is listening on it' : 'another process is listening on it',
    'stop the process using it, or set API_PORT before running scripts/verify.mjs'
  );

  if (webOverridden) {
    const free = await isPortFree(webPort);
    check(free, 'Configured WEB_PORT override is free', free ? 'checked (value not shown)' : 'another process is listening on it (value not shown)', 'stop the process using it or choose a different WEB_PORT');
  }
  if (apiOverridden) {
    const free = await isPortFree(apiPort);
    check(free, 'Configured API_PORT override is free', free ? 'checked (value not shown)' : 'another process is listening on it (value not shown)', 'stop the process using it or choose a different API_PORT');
  }

  console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) failed.`);
  process.exit(failures === 0 ? 0 : 1);
}

main();
