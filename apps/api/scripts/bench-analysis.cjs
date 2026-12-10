#!/usr/bin/env node
'use strict';

// Stockfish analysis benchmark: reviews the Opera Game fixture and a longer
// 60+ ply fixture at the current default review settings, three times each,
// and prints wall time, plies per second, engine searches, derived cache hits,
// peak engine process count, and subprocess cleanup after completion and
// after cancellation.
//
// Deterministic settings: depth 14 (the review default; --depth=N or
// BENCH_DEPTH overrides), the engine pool's own fixed settings (1 thread,
// 256 MB hash), MultiPV 3, verification depth = depth + 4 — all identical to
// a production review, so repeated runs are reproducible.
//
// Cache hits are derived: the review pipeline issues 3N + 1 + 2R memoized
// lookups (N warm MultiPV-3 befores, 1 final single-PV, 2N classification
// before/after, 2R recheck before/after for R rechecked moves); the wrapper
// around analyzeBatch observes the actual engine searches (misses), so
// cache hits = expected lookups - actual searches.
//
// Engine searches are counted by wrapping analyzeBatch; nothing else in the
// review path is instrumented, and production code is untouched.
//
// Usage: node scripts/bench-analysis.cjs [--depth=N]

const fs = require('node:fs');
const path = require('node:path');
const { reviewGame } = require('../src/review');
const { analyzeBatch, engineSettings, engineStatus, shutdown } = require('../src/engine');
const { buildRunHeader } = require('../src/run-header');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const DEFAULT_DEPTH = 14;
const RUNS_PER_CASE = 3;

const FIXTURES = [
  { label: 'Opera Game 1858 (33 plies)', file: path.join(REPO_ROOT, 'apps', 'web', 'fixtures', 'opera-1858.pgn') },
  { label: 'Long fixture (98 plies)', file: path.join(REPO_ROOT, 'packages', 'chess-core', 'test-fixtures', 'classification', 'chesscom-184313699910.pgn') }
];

function parseDepth(argv) {
  const flag = argv.find((arg) => arg.startsWith('--depth='));
  const fromFlag = flag ? Number(flag.slice('--depth='.length)) : Number.NaN;
  const fromEnv = Number(process.env.BENCH_DEPTH);
  const depth = Number.isFinite(fromFlag) ? fromFlag : Number.isFinite(fromEnv) ? fromEnv : DEFAULT_DEPTH;
  if (!Number.isInteger(depth) || depth < 1 || depth > 30) throw new Error('depth must be an integer from 1 to 30');
  return depth;
}

const fmt = (value, digits = 2) => (value == null ? 'n/a' : value.toFixed(digits));

async function benchmarkCase(label, pgn, depth) {
  const game = require('@openchesscoach/core').replayPgn(pgn);
  const plies = game.records.length;
  const rows = [];
  for (let run = 1; run <= RUNS_PER_CASE; run += 1) {
    let searches = 0;
    const searchLog = [];
    const countingAnalyze = (fen, searchDepth, onUpdate, signal, multiPv) => {
      searches += 1;
      searchLog.push({ fen, depth: searchDepth, multiPv });
      return analyzeBatch(fen, searchDepth, onUpdate, signal, multiPv);
    };
    let peakWorkers = 0;
    const sampler = setInterval(() => {
      peakWorkers = Math.max(peakWorkers, engineStatus().workers);
    }, 100);
    const startedAt = Date.now();
    let review;
    let error = null;
    try {
      review = await reviewGame(pgn, depth, countingAnalyze);
    } catch (reviewError) {
      error = reviewError;
    }
    clearInterval(sampler);
    if (error) {
      console.log(`  run ${run}: FAILED ${error.message}`);
      rows.push({ run, failed: true });
      continue;
    }
    const wallMs = Date.now() - startedAt;
    const rechecked = review.analysisSettings.recheckedMoves;
    const expectedLookups = 3 * plies + 1 + 2 * rechecked;
    const cacheHits = expectedLookups - searches;
    const wallSeconds = wallMs / 1000;
    console.log(`  run ${run}: ${fmt(wallSeconds)}s wall | ${plies} plies | ${fmt(plies / wallSeconds, 1)} plies/s | ${searches} engine searches | ${cacheHits} cache hits (expected lookups ${expectedLookups}) | ${rechecked} rechecks | peak ${peakWorkers} engine procs`);
    rows.push({ run, wallMs, plies, searches, cacheHits, expectedLookups, rechecked, peakWorkers, failed: false });
  }
  const good = rows.filter((row) => !row.failed);
  if (good.length) {
    const median = (values) => {
      const sorted = [...values].sort((a, b) => a - b);
      const middle = Math.floor(sorted.length / 2);
      return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
    };
    console.log(`  ${label} median over ${good.length} ok run(s): wall ${fmt(median(good.map((r) => r.wallMs)) / 1000)}s, ${fmt(median(good.map((r) => r.plies / (r.wallMs / 1000))), 1)} plies/s, ${median(good.map((r) => r.searches))} searches, peak procs ${Math.max(...good.map((r) => r.peakWorkers))}`);
  }
  return rows;
}

async function checkCancellationCleanup(depth) {
  console.log('');
  console.log('Cancellation cleanup check (abort a review mid-run):');
  const longPgn = fs.readFileSync(FIXTURES[1].file, 'utf8');
  const controller = new AbortController();
  const counting = { searches: 0 };
  const analyze = (fen, searchDepth, onUpdate, signal, multiPv) => {
    counting.searches += 1;
    return analyzeBatch(fen, searchDepth, onUpdate, signal, multiPv);
  };
  const abortTimer = setTimeout(() => controller.abort(), 1000);
  let rejected = false;
  try {
    await reviewGame(longPgn, depth, analyze, { signal: controller.signal });
  } catch (_error) {
    rejected = true;
  }
  clearTimeout(abortTimer);
  const afterAbort = engineStatus();
  console.log(`  review aborted after ${counting.searches} searches; rejection surfaced: ${rejected}`);
  console.log(`  queue state after abort: workers ${afterAbort.workers}, busy ${afterAbort.busyWorkers}, queued interactive ${afterAbort.queuedInteractive}, queued batch ${afterAbort.queuedBatch}`);
  return { rejected, afterAbort };
}

async function main() {
  const depth = parseDepth(process.argv.slice(2));
  console.log('bench:analysis - Stockfish review benchmark');
  // Commit hash, every threshold constant and the fixed settings travel with
  // the timings, so a printed result can be traced back to this exact tree.
  for (const line of buildRunHeader({ depth, settings: engineSettings })) console.log(line);
  console.log(`${RUNS_PER_CASE} runs per fixture; engine searches counted via an analyzeBatch wrapper; cache hits derived (see header comment).`);
  console.log('');
  const status = engineStatus();
  if (!status.available) {
    console.log('Stockfish is not available at the configured location. This script looks for the STOCKFISH_PATH environment variable and falls back to stockfish.exe in the repository root; set STOCKFISH_PATH to a local engine binary to run this benchmark.');
    return { ran: false };
  }

  const allRows = {};
  for (const fixture of FIXTURES) {
    console.log(`=== ${fixture.label} - ${path.relative(REPO_ROOT, fixture.file)}`);
    if (!fs.existsSync(fixture.file)) {
      console.log('  SKIPPED: fixture file not found');
      continue;
    }
    const pgn = fs.readFileSync(fixture.file, 'utf8');
    allRows[fixture.label] = await benchmarkCase(fixture.label, pgn, depth);
    console.log('');
  }

  const cancellation = await checkCancellationCleanup(depth);

  const afterRuns = engineStatus();
  console.log('');
  console.log('Completion cleanup check:');
  console.log(`  pool after all runs: workers ${afterRuns.workers}, busy ${afterRuns.busyWorkers}, queued interactive ${afterRuns.queuedInteractive}, queued batch ${afterRuns.queuedBatch} (idle workers retire after the cooldown)`);
  await shutdown();
  const afterShutdown = engineStatus();
  console.log(`  pool after shutdown: workers ${afterShutdown.workers} ${afterShutdown.workers === 0 ? '(cleaned up)' : '(NOT cleaned up)'}`);
  return { ran: true, allRows, cancellation, afterShutdown };
}

if (require.main === module) {
  (async () => {
    let result;
    try {
      result = await main();
    } catch (error) {
      console.error(error.stack || error.message);
      process.exitCode = 1;
    } finally {
      await shutdown();
    }
    if (result && result.ran === false) process.exitCode = 1;
  })();
}

module.exports = { benchmarkCase, parseDepth, FIXTURES, RUNS_PER_CASE };
