const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('@openchesscoach/core');
const {
  ACCURACY_TOLERANCE,
  CLASS_DIFFERENCE_TOLERANCE,
  RATING_TOLERANCE
} = require('../src/calibration-report');
const {
  buildRunHeader,
  formatThresholdConstants,
  readCommitHash,
  thresholdConstants
} = require('../src/run-header');

// Q2(a): the calibrate/bench header must carry the commit hash and every
// threshold constant, so a printed measurement is traceable.

test('readCommitHash returns the 40-character HEAD of the working tree', () => {
  const hash = readCommitHash();
  assert.match(hash, /^([0-9a-f]{40}|unknown)$/);
  if (hash !== 'unknown') assert.equal(hash.length, 40);
});

test('readCommitHash reports "unknown" instead of throwing when git is unavailable', () => {
  const failingExec = () => { throw new Error('git is not installed'); };
  assert.equal(readCommitHash(process.cwd(), failingExec), 'unknown');

  const garbageExec = () => 'not-a-hash\n';
  assert.equal(readCommitHash(process.cwd(), garbageExec), 'unknown');
});

test('thresholdConstants lists the calibration tolerances and every core classification threshold', () => {
  const constants = new Map(thresholdConstants());
  assert.equal(constants.get('ACCURACY_TOLERANCE'), ACCURACY_TOLERANCE);
  assert.equal(constants.get('RATING_TOLERANCE'), RATING_TOLERANCE);
  assert.equal(constants.get('CLASS_DIFFERENCE_TOLERANCE'), CLASS_DIFFERENCE_TOLERANCE);

  const coreNames = Object.keys(core.CLASSIFICATION_THRESHOLDS);
  assert.ok(coreNames.length > 0, 'core must expose CLASSIFICATION_THRESHOLDS');
  for (const name of coreNames) {
    assert.equal(
      constants.get(`CLASSIFICATION_THRESHOLDS.${name}`),
      core.CLASSIFICATION_THRESHOLDS[name],
      `${name} must appear in the header with its current value`
    );
  }
});

test('formatThresholdConstants prints every name and value', () => {
  const text = formatThresholdConstants();
  for (const [name, value] of thresholdConstants()) {
    assert.ok(text.includes(`${name}=${value}`), `${name}=${value} missing from ${text}`);
  }
});

test('buildRunHeader carries the commit, the thresholds and the fixed settings', () => {
  const commit = 'a'.repeat(40);
  const lines = buildRunHeader({ commit, depth: 14, settings: { hash: 256, threads: 1 } });
  assert.equal(lines[0], `commit: ${commit}`);
  assert.match(lines[1], /^thresholds: ACCURACY_TOLERANCE=/);
  assert.match(lines[1], new RegExp(`RATING_TOLERANCE=${RATING_TOLERANCE}`));
  assert.match(lines[1], /CLASSIFICATION_THRESHOLDS\.blunderAfterMoveCp=/);
  assert.equal(lines[2], 'fixed settings: depth 14, verification depth 18, MultiPV 3, engine {"hash":256,"threads":1}');
});

test('buildRunHeader omits the settings line when no depth is given', () => {
  const lines = buildRunHeader({ commit: 'b'.repeat(40) });
  assert.equal(lines.length, 2);
  assert.equal(lines.some((line) => line.startsWith('fixed settings:')), false);
});
