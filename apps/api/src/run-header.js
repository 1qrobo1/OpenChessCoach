'use strict';

// Shared run header for the engine-backed research scripts
// (apps/api/scripts/calibrate.cjs and apps/api/scripts/bench-analysis.cjs).
//
// Q2(a): every run must print the commit hash it was built from and every
// threshold constant the comparison uses, so a printed number can be traced
// back to the exact code and tolerances that produced it. This module owns
// that header and nothing else; it never touches the engine, the network, or
// any file other than asking git for HEAD.

const { execFileSync } = require('node:child_process');
const path = require('node:path');
const core = require('@openchesscoach/core');
const {
  ACCURACY_TOLERANCE,
  CLASS_DIFFERENCE_TOLERANCE,
  RATING_TOLERANCE
} = require('./calibration-report');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');

// The commit the working tree was built from. A tree without git (an exported
// zip, a CI checkout without history) reports "unknown" and never fails: the
// header must not make a run impossible.
function readCommitHash(cwd = REPO_ROOT, exec = execFileSync) {
  try {
    const output = exec('git', ['rev-parse', 'HEAD'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    });
    const hash = String(output || '').trim();
    return /^[0-9a-f]{40}$/.test(hash) ? hash : 'unknown';
  } catch (_error) {
    return 'unknown';
  }
}

// Tolerance constants owned by the calibration report, then every
// classification threshold from chess-core (book, ladder, miss, brilliant).
// Order is stable: tolerances first, then the core table in its own order.
function thresholdConstants() {
  const constants = [
    ['ACCURACY_TOLERANCE', ACCURACY_TOLERANCE],
    ['RATING_TOLERANCE', RATING_TOLERANCE],
    ['CLASS_DIFFERENCE_TOLERANCE', CLASS_DIFFERENCE_TOLERANCE]
  ];
  for (const [name, value] of Object.entries(core.CLASSIFICATION_THRESHOLDS || {})) {
    constants.push([`CLASSIFICATION_THRESHOLDS.${name}`, value]);
  }
  return constants;
}

function formatThresholdConstants(constants = thresholdConstants()) {
  return constants.map(([name, value]) => `${name}=${value}`).join(', ');
}

// Lines printed at the top of a run, after the script's own title line.
function buildRunHeader({ commit = readCommitHash(), constants = thresholdConstants(), depth, settings } = {}) {
  const lines = [
    `commit: ${commit}`,
    `thresholds: ${formatThresholdConstants(constants)}`
  ];
  if (Number.isInteger(depth)) {
    lines.push(`fixed settings: depth ${depth}, verification depth ${depth + 4}, MultiPV 3, engine ${JSON.stringify(settings || {})}`);
  }
  return lines;
}

module.exports = {
  REPO_ROOT,
  buildRunHeader,
  formatThresholdConstants,
  readCommitHash,
  thresholdConstants
};
