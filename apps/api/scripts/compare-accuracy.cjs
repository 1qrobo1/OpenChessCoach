#!/usr/bin/env node
'use strict';

// Read-only diagnostic: prints, per side, the accuracy the app reports today
// next to the documented-accuracy module, for the repository's fixture games
// only (never personal saved games).
//
// "Current" is the review summary the UI displays: summaries.w/.b.accuracy,
// produced by lichessGameAccuracy in chess-core's index.js (inlined
// Lichess-style implementation with an uncertainty bonus and a volatility cap).
// "Documented" is packages/chess-core/src/accuracy.js, a from-scratch
// implementation of the published Lichess description (no uncertainty bonus,
// no volatility cap, windows over each side's own Win% sequence).
//
// The script runs the local Stockfish binary through the same reviewGame
// pipeline POST /api/review uses. It reads fixture PGNs, prints a table, and
// writes nothing. Deterministic engine settings (single thread, fixed hash)
// make repeated runs at the same depth reproducible.
//
// Usage: node scripts/compare-accuracy.cjs [--depth=N]
// Depth defaults to 14, the POST /api/review default; COMPARE_ACCURACY_DEPTH
// overrides the default when no flag is given.

const fs = require('fs');
const path = require('path');
const { reviewGame } = require('../src/review');
const { analyzeBatch, engineStatus, shutdown } = require('../src/engine');
const { gameAccuracy, winPercent } = require('@openchesscoach/core/src/accuracy');

const DEFAULT_DEPTH = 14;

const FIXTURES = [
  {
    label: 'Opera Game 1858 (Morphy) — apps/web/fixtures/opera-1858.pgn',
    file: path.join(__dirname, '..', '..', 'web', 'fixtures', 'opera-1858.pgn')
  },
  {
    label: 'Layout sample (synthetic) — apps/web/fixtures/layout-sample.pgn',
    file: path.join(__dirname, '..', '..', 'web', 'fixtures', 'layout-sample.pgn')
  }
];

function parseDepth(argv) {
  const flag = argv.find((arg) => arg.startsWith('--depth='));
  const fromFlag = flag ? Number(flag.slice('--depth='.length)) : Number.NaN;
  const fromEnv = Number(process.env.COMPARE_ACCURACY_DEPTH);
  const depth = Number.isFinite(fromFlag) ? fromFlag : Number.isFinite(fromEnv) ? fromEnv : DEFAULT_DEPTH;
  if (!Number.isInteger(depth) || depth < 1 || depth > 30) throw new Error('depth must be an integer from 1 to 30');
  return depth;
}

// Documented per-side accuracy from review records: flip the White-oriented
// centipawn scores to the mover's perspective (the documented convention),
// convert to Win%, and score the side's whole move list. Book moves are
// included, matching the default the app uses for its summaries.
// Mate scores arrive already normalized by the app (e.g. mate-in-1 -> 9900);
// the win-percent sigmoid is saturated there, so they behave as +/-10000.
function documentedSideAccuracy(records, color) {
  const sign = color === 'w' ? 1 : -1;
  const moves = records
    .filter((record) => record.color === color
      && Number.isFinite(Number(record.classification?.beforeCp))
      && Number.isFinite(Number(record.classification?.afterCp)))
    .map((record) => ({
      winBefore: winPercent(sign * Number(record.classification.beforeCp)),
      winAfter: winPercent(sign * Number(record.classification.afterCp))
    }));
  return gameAccuracy(moves);
}

function printSide(review, color, label) {
  const current = review.summaries[color].accuracy;
  const documented = documentedSideAccuracy(review.records, color);
  const moves = review.records.filter((record) => record.color === color).length;
  const delta = documented - current;
  console.log(`  ${label}: ${moves} moves | current ${(current).toFixed(1)}% | documented ${documented.toFixed(2)}% | delta ${delta >= 0 ? '+' : ''}${delta.toFixed(2)}`);
}

async function main() {
  const depth = parseDepth(process.argv.slice(2));
  const status = engineStatus();
  if (!status.available) {
    console.error(`Stockfish not found at ${status.path}; set STOCKFISH_PATH to run this comparison.`);
    process.exitCode = 1;
    return;
  }
  console.log(`compare:accuracy — fixture reviews at depth ${depth} (local engine: ${status.path})`);
  console.log('current    = review.summaries accuracy (lichessGameAccuracy in chess-core index.js; what the UI shows)');
  console.log('documented = packages/chess-core/src/accuracy.js (documented formulas; not used by the UI)');
  console.log('');
  for (const fixture of FIXTURES) {
    console.log(`=== ${fixture.label}`);
    if (!fs.existsSync(fixture.file)) {
      console.log('  SKIPPED: fixture file not found');
      console.log('');
      continue;
    }
    const pgn = fs.readFileSync(fixture.file, 'utf8');
    const startedAt = Date.now();
    try {
      const review = await reviewGame(pgn, depth, analyzeBatch);
      console.log(`  ${review.records.length} plies reviewed in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
      printSide(review, 'w', 'White');
      printSide(review, 'b', 'Black');
    } catch (error) {
      console.log(`  FAILED: ${error.message}`);
      process.exitCode = 1;
    }
    console.log('');
  }
}

(async () => {
  try {
    await main();
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    await shutdown();
  }
})();
