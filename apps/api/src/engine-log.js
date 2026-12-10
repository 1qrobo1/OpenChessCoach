'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MAX_BYTES = 1024 * 1024;
const MAX_FILES = 5;

function appDataDir() {
  if (process.env.OCC_DATA_DIR) return path.resolve(process.env.OCC_DATA_DIR);
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), '.local', 'share');
  return path.join(base, 'OpenChessCoach');
}

function logDirectory() {
  return path.join(appDataDir(), 'logs');
}

function logFile() {
  return path.join(logDirectory(), 'engine.log');
}

function rotate(file) {
  for (let index = MAX_FILES - 1; index >= 1; index -= 1) {
    const source = index === 1 ? file : `${file}.${index - 1}`;
    const target = `${file}.${index}`;
    try {
      if (fs.existsSync(target)) fs.rmSync(target, { force: true });
      if (fs.existsSync(source)) fs.renameSync(source, target);
    } catch (_error) { /* a concurrent rotation is harmless */ }
  }
}

function writeEngineEvent(event) {
  try {
    fs.mkdirSync(logDirectory(), { recursive: true });
    const file = logFile();
    const line = `${JSON.stringify({ at: new Date().toISOString(), ...event })}\n`;
    let size = 0;
    try { size = fs.statSync(file).size; } catch (_error) { /* first write */ }
    if (size > 0 && size + Buffer.byteLength(line) > MAX_BYTES) rotate(file);
    fs.appendFileSync(file, line, 'utf8');
  } catch (_error) {
    // Diagnostics must never take down the API or an analysis request.
  }
}

module.exports = { MAX_BYTES, MAX_FILES, appDataDir, logFile, writeEngineEvent };
