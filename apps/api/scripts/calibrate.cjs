#!/usr/bin/env node
'use strict';

// Accuracy calibration harness: runs the app's existing review pipeline over
// the PGN of every reference entry in
// packages/chess-core/test/fixtures/accuracy-reference.json at fixed settings
// and prints how our numbers compare with the recorded reference numbers
// (chess.com game report values).
//
// What it prints per side: the accuracy the app reports today
// (summaries.<side>.accuracy), the Lichess-style accuracy recomputed from the
// documented formulas (packages/chess-core/src/accuracy.js), the reference
// accuracy, both absolute errors and whether each is within +/-5; our
// estimated game rating vs the reference rating and whether it is within
// +/-250; per-classification count differences, how many classes are off by
// more than 1, and any classes only we produce (e.g. "only-move"). A summary
// table aggregates every compared entry.
//
// Honesty notes printed with every run: chess.com's accuracy formula is
// proprietary and unpublished, so agreement is diagnostic only; a single
// reference game proves nothing statistically.
//
// Constraints honored here: the reference file and its PGNs are read from
// repository-relative paths only (never absolute paths, never
// packages/chess-core/data, never anything outside the repo); the local
// Stockfish binary is the only tool used; no network calls are made and no
// user data leaves the machine. Entries whose pgnPath is MISSING (or whose
// file is absent) are skipped with a printed notice.
//
// Usage: node scripts/calibrate.cjs [--depth=N]
// Depth defaults to 14 (the review default); CALIBRATE_DEPTH overrides the
// default when no flag is given. Engine settings (1 thread, fixed hash) are
// the review's own deterministic settings, so repeated runs at the same depth
// are reproducible.

const fs = require('node:fs');
const path = require('node:path');
const { reviewGame } = require('../src/review');
const { analyzeBatch, engineSettings, engineStatus, shutdown } = require('../src/engine');
const { buildRunHeader } = require('../src/run-header');
const {
  ACCURACY_TOLERANCE,
  CLASS_DIFFERENCE_TOLERANCE,
  RATING_TOLERANCE,
  CalibrationError,
  compareEntry,
  loadReferenceFile,
  resolvePgnPath,
  summarizeReports
} = require('../src/calibration-report');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const REFERENCE_PATH = path.join(REPO_ROOT, 'packages', 'chess-core', 'test', 'fixtures', 'accuracy-reference.json');
const DEFAULT_DEPTH = 14;

function parseDepth(argv) {
  const flag = argv.find((arg) => arg.startsWith('--depth='));
  const fromFlag = flag ? Number(flag.slice('--depth='.length)) : Number.NaN;
  const fromEnv = Number(process.env.CALIBRATE_DEPTH);
  const depth = Number.isFinite(fromFlag) ? fromFlag : Number.isFinite(fromEnv) ? fromEnv : DEFAULT_DEPTH;
  if (!Number.isInteger(depth) || depth < 1 || depth > 30) throw new Error('depth must be an integer from 1 to 30');
  return depth;
}

const pct = (value, digits = 1) => (value == null ? 'n/a' : `${value.toFixed(digits)}%`);
const num = (value) => (value == null ? 'n/a' : `${value}`);
const yn = (flag) => (flag == null ? 'n/a' : flag ? 'yes' : 'no');
const signed = (value) => (value == null ? 'n/a' : `${value > 0 ? '+' : ''}${value}`);

function printSideReport(side) {
  const label = side.color === 'w' ? 'White' : 'Black';
  const name = side.player ? ` (${side.player})` : '';
  const accuracy = side.accuracy;
  const rating = side.rating;
  const classifications = side.classifications;
  console.log(`  ${label}${name}`);
  console.log(`    accuracy      current ${pct(accuracy.current)} | lichess-style ${pct(accuracy.documented, 2)} | reference ${pct(accuracy.reference)}`);
  console.log(`    |error|       current ${num(accuracy.currentError)} | lichess-style ${num(accuracy.documentedError)} | within +/-${ACCURACY_TOLERANCE}: current ${yn(accuracy.currentWithinTolerance)}, lichess-style ${yn(accuracy.documentedWithinTolerance)}`);
  console.log(`    est. rating   ours ${num(rating.ours)} | reference ${num(rating.reference)} | |error| ${num(rating.error)} | within +/-${RATING_TOLERANCE}: ${yn(rating.withinTolerance)}`);
  console.log('    classifications (ours vs reference, diff):');
  for (const row of classifications.rows) {
    console.log(`      ${row.name.padEnd(11)} ours ${String(row.ours).padStart(2)} vs ${String(row.reference).padStart(2)} (${signed(row.diff)})${row.offByMoreThanOne ? '   <-- off by more than 1' : ''}`);
  }
  console.log(`    classes off by more than ${CLASS_DIFFERENCE_TOLERANCE}: ${classifications.classesOffByMoreThanOne}`);
  const extra = Object.entries(classifications.extraOurs);
  if (extra.length) {
    console.log(`    classes ours only, no chess.com equivalent reported separately: ${extra.map(([type, count]) => `${type} ${count}`).join(', ')}`);
  }
  console.log(`    move-count sanity: reviewed ${classifications.ourMoves}, reference counts sum ${classifications.referenceMoves}${classifications.moveCountMatches ? '' : '   <-- MISMATCH (different game, or different move inclusions)'}`);
  const winDropRows = classifications.rows;
  const referenceMiss = (winDropRows.find((row) => row.name === 'miss') || {}).reference || 0;
  const ourMiss = (winDropRows.find((row) => row.name === 'miss') || {}).ours || 0;
  console.log('    win-drop comparison (EXPERIMENTAL classifier; miss merged into the blunder row on both sides):');
  console.log(['    class'.padEnd(14), 'chess.com'.padStart(9), 'our-ladder'.padStart(11), 'win-drop'.padStart(9)].join(' '));
  for (const row of winDropRows) {
    if (row.name === 'miss') continue;
    const mergedReference = row.reference + (row.name === 'blunder' ? referenceMiss : 0);
    const mergedOurs = row.ours + (row.name === 'blunder' ? ourMiss : 0);
    const winDropValue = ['inaccuracy', 'mistake', 'blunder'].includes(row.name) ? String(side.winDrop[row.name]) : 'n/a';
    console.log(['    ' + row.name.padEnd(9), String(mergedReference).padStart(9), String(mergedOurs).padStart(11), winDropValue.padStart(9)].join(' '));
  }
  console.log(['    ' + 'none'.padEnd(9), 'n/a'.padStart(9), 'n/a'.padStart(11), String(side.winDrop.none).padStart(9)].join(' '));
  console.log(`    note: miss is merged into blunder for this comparison (chess.com ${referenceMiss}, our ladder ${ourMiss}); the win-drop classifier produces no miss, brilliant, or great.`);
}

function printSummaryTable(reports) {
  console.log('Summary table (per side):');
  console.log(['entry'.padEnd(24), 'side'.padEnd(5), 'current'.padStart(8), 'lichess'.padStart(9), 'ref'.padStart(7), '|e|cur'.padStart(7), '|e|lic'.padStart(7), 'ok5cur'.padStart(7), 'ok5lic'.padStart(7), 'rating'.padStart(7), 'ref'.padStart(6), 'ok250'.padStart(6), 'cls>1'.padStart(6)].join(' '));
  for (const report of reports) {
    for (const color of ['w', 'b']) {
      const side = report.sides[color];
      const accuracy = side.accuracy;
      const rating = side.rating;
      console.log([
        report.id.slice(0, 23).padEnd(24),
        (color === 'w' ? 'White' : 'Black').padEnd(5),
        pct(accuracy.current).padStart(8),
        pct(accuracy.documented, 2).padStart(9),
        pct(accuracy.reference).padStart(7),
        num(accuracy.currentError).padStart(7),
        num(accuracy.documentedError).padStart(7),
        yn(accuracy.currentWithinTolerance).padStart(7),
        yn(accuracy.documentedWithinTolerance).padStart(7),
        num(rating.ours).padStart(7),
        num(rating.reference).padStart(6),
        yn(rating.withinTolerance).padStart(6),
        String(side.classifications.classesOffByMoreThanOne).padStart(6)
      ].join(' '));
    }
  }
}

function printAggregates(summary) {
  const accuracy = summary.accuracy;
  const rating = summary.rating;
  const classifications = summary.classifications;
  console.log('');
  console.log(`Aggregates over ${summary.entriesCompared} compared ${summary.entriesCompared === 1 ? 'entry' : 'entries'} (${summary.sidesCompared} sides):`);
  console.log(`  accuracy: ${accuracy.compared} ${accuracy.compared === 1 ? 'side has' : 'sides have'} a reference accuracy | mean |error| current ${num(accuracy.meanCurrentError != null ? accuracy.meanCurrentError.toFixed(2) : null)} | lichess-style ${num(accuracy.meanDocumentedError != null ? accuracy.meanDocumentedError.toFixed(2) : null)}`);
  console.log(`  accuracy: within +/-${ACCURACY_TOLERANCE} current ${accuracy.currentWithinTolerance}/${accuracy.compared} | lichess-style ${accuracy.documentedWithinTolerance}/${accuracy.compared}`);
  console.log(`  rating:   ${rating.compared} ${rating.compared === 1 ? 'side has' : 'sides have'} a reference rating | mean |error| ${num(rating.meanError != null ? rating.meanError.toFixed(1) : null)} | within +/-${RATING_TOLERANCE} ${rating.withinTolerance}/${rating.compared}`);
  console.log(`  classifications: ${classifications.classesOffByMoreThanOne} ${classifications.classesOffByMoreThanOne === 1 ? 'class is' : 'classes are'} off by more than ${CLASS_DIFFERENCE_TOLERANCE} across all sides; ${classifications.moveCountMismatches} ${classifications.moveCountMismatches === 1 ? 'side has a' : 'sides have a'} reviewed-vs-reference move-count mismatch`);
}

async function main() {
  const depth = parseDepth(process.argv.slice(2));
  const reference = loadReferenceFile(REFERENCE_PATH);
  console.log('calibrate - our review output vs recorded reference numbers');
  // Commit hash, every threshold constant and the fixed settings travel with
  // the numbers, so a printed result can be traced back to this exact tree.
  for (const line of buildRunHeader({ depth, settings: engineSettings })) console.log(line);
  console.log(`reference: ${path.relative(REPO_ROOT, REFERENCE_PATH)} (schema version ${reference.version}, ${reference.entries.length} ${reference.entries.length === 1 ? 'entry' : 'entries'})`);
  console.log(`tolerance use: accuracy +/-${ACCURACY_TOLERANCE}, estimated rating +/-${RATING_TOLERANCE}, classification counts flagged when off by more than ${CLASS_DIFFERENCE_TOLERANCE}`);
  console.log('caveat: chess.com accuracy is proprietary; a single reference game proves nothing statistically.');
  console.log('');

  const availability = reference.entries.map((entry) => ({ entry, resolution: resolvePgnPath(entry, REPO_ROOT) }));
  let skipped = 0;
  for (const { entry, resolution } of availability) {
    if (resolution.status === 'missing') {
      console.log(`SKIPPED  ${entry.id}: ${resolution.reason}`);
      skipped += 1;
    }
  }
  if (skipped) console.log('');
  if (!reference.entries.length) {
    console.log('The reference file contains no entries; nothing to calibrate.');
    return { compared: 0, skipped, failed: 0 };
  }
  const ready = availability.filter((item) => item.resolution.status === 'ready');
  if (!ready.length) {
    console.log(`Nothing was compared: ${skipped} of ${reference.entries.length} ${skipped === 1 ? 'entry is' : 'entries are'} missing ${skipped === 1 ? 'its PGN' : 'their PGNs'}. Export the PGN(s), set pgnPath, and rerun.`);
    return { compared: 0, skipped, failed: 0 };
  }
  if (!engineStatus().available) {
    throw new CalibrationError('Stockfish is not available at the configured location; set STOCKFISH_PATH to a local engine binary to calibrate.');
  }

  const reports = [];
  let failed = 0;
  for (const { entry, resolution } of ready) {
    console.log(`=== ${entry.id} (source: ${entry.source}) - ${resolution.relativePath}`);
    const pgn = fs.readFileSync(resolution.absolutePath, 'utf8');
    const startedAt = Date.now();
    try {
      const review = await reviewGame(pgn, depth, analyzeBatch);
      console.log(`  ${review.records.length} plies reviewed in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
      const report = compareEntry(review, entry);
      printSideReport(report.sides.w);
      printSideReport(report.sides.b);
      reports.push(report);
    } catch (error) {
      console.log(`  FAILED: ${error.message}`);
      failed += 1;
    }
    console.log('');
  }

  if (reports.length) {
    printSummaryTable(reports);
    printAggregates(summarizeReports(reports));
  }
  return { compared: reports.length, skipped, failed };
}

// Exported for probes and tests: the printing helpers and main() are usable
// without spawning Stockfish; the engine is only started when this file runs
// as a script.
module.exports = { main, parseDepth, printSideReport, printSummaryTable, printAggregates };

if (require.main === module) {
  (async () => {
    let result = { compared: 0, skipped: 0, failed: 0 };
    try {
      result = await main();
    } catch (error) {
      console.error(error instanceof CalibrationError ? error.message : (error.stack || error.message));
      process.exitCode = 1;
    } finally {
      await shutdown();
    }
    if (process.exitCode === undefined && result.failed > 0) process.exitCode = 1;
  })();
}
