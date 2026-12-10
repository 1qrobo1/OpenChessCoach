#!/usr/bin/env node
'use strict';

// Q2(b): Opera Game reproducibility matrix.
//
// Question: are our engine numbers stable across the two settings that plausibly
// change search shape — Hash (128 vs 256 MB) and Threads (1 vs 2)?
//
// Method: for each hash/thread combination, search every Opera Game position
// before each move twice from a *fresh* engine process, at a fixed depth. Within
// a configuration we report how many plies produced an identical evaluation and
// an identical best move across the two runs, plus the largest score gap. Across
// configurations we compare each configuration with the 128 MB / 1 thread base.
//
// This talks UCI directly rather than through src/engine.js, because the pool
// pins 1 thread / >=256 MB by design and cannot vary those options per request.
// Measurement only; nothing in the pipeline changes.
//
// Env: Q2_DEPTH (18), Q2_RUNS (2), STOCKFISH_PATH, Q2_OUT (optional JSON path).

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { Chess } = require('chess.js');
const { CLASSIFICATION_THRESHOLDS: T } = require('@openchesscoach/core');

const ROOT = path.join(__dirname, '..', '..', '..');
const BINARY = process.env.STOCKFISH_PATH || path.join(ROOT, 'stockfish.exe');
const PGN_FILE = path.join(ROOT, 'apps', 'web', 'fixtures', 'opera-1858.pgn');
const DEPTH = Number(process.env.Q2_DEPTH || 18);
const RUNS = Number(process.env.Q2_RUNS || 2);
const CONFIGS = [
  { hash: 128, threads: 1 },
  { hash: 128, threads: 2 },
  { hash: 256, threads: 1 },
  { hash: 256, threads: 2 }
];

// Returns the FEN before each move of the fixture, in play order.
function positionsFromPgn(pgn) {
  const parsed = new Chess();
  parsed.loadPgn(pgn);
  const sans = parsed.history();
  if (!sans.length) throw new Error('fixture contains no moves');
  const replay = new Chess();
  const positions = [];
  for (const san of sans) {
    positions.push(replay.fen());
    replay.move(san);
  }
  return { sans, positions };
}

// A tiny UCI client: one fresh engine per run, fixed options, sequential
// searches. Score is reported from the side to move, exactly as UCI gives it.
class UciEngine {
  constructor(binary, { hash, threads }) {
    this.binary = binary;
    this.hash = hash;
    this.threads = threads;
    this.process = null;
    this.buffer = '';
    this.pending = null;
    this.ready = null;
  }

  start() {
    return new Promise((resolve, reject) => {
      const child = spawn(this.binary, [], { stdio: ['pipe', 'pipe', 'pipe'] });
      this.process = child;
      let sawUciOk = false;
      let sawReady = false;
      const timer = setTimeout(() => reject(new Error('engine did not start within 20 s')), 20000);

      const onLine = (line) => {
        if (line === 'uciok' && !sawUciOk) {
          sawUciOk = true;
          this.process.stdin.write(`setoption name Hash value ${this.hash}\n`);
          this.process.stdin.write(`setoption name Threads value ${this.threads}\n`);
          this.process.stdin.write('isready\n');
          return;
        }
        if (line === 'readyok' && sawUciOk && !sawReady) {
          sawReady = true;
          clearTimeout(timer);
          resolve();
          return;
        }
        if (this.pending) this.onEngineLine(line);
      };

      child.stdout.on('data', (chunk) => {
        this.buffer += chunk.toString();
        let newline = this.buffer.indexOf('\n');
        while (newline !== -1) {
          const line = this.buffer.slice(0, newline).trim();
          this.buffer = this.buffer.slice(newline + 1);
          if (line) onLine(line);
          newline = this.buffer.indexOf('\n');
        }
      });
      child.stderr.on('data', () => {});
      child.on('error', (error) => { clearTimeout(timer); reject(error); });
      child.stdin.write('uci\n');
    });
  }

  onEngineLine(line) {
    const pending = this.pending;
    if (!pending) return;
    if (line.startsWith('info ') && line.includes(' score ')) {
      const cp = / score cp (-?\d+)/.exec(line);
      const mate = / score mate (-?\d+)/.exec(line);
      const depth = / depth (\d+)/.exec(line);
      if (cp) pending.score = { cp: Number(cp[1]), mate: null };
      else if (mate) pending.score = { cp: null, mate: Number(mate[1]) };
      if (depth) pending.depth = Number(depth[1]);
      return;
    }
    if (line.startsWith('bestmove ')) {
      pending.bestmove = line.split(/\s+/)[1];
      this.pending = null;
      pending.resolve({ score: pending.score, depth: pending.depth, bestmove: pending.bestmove });
    }
  }

  analyze(fen, depth) {
    return new Promise((resolve, reject) => {
      if (this.pending) { reject(new Error('engine already searching')); return; }
      this.pending = { resolve, reject, score: null, depth: 0, bestmove: null };
      this.process.stdin.write(`position fen ${fen}\n`);
      this.process.stdin.write(`go depth ${depth}\n`);
    });
  }

  stop() {
    if (this.process && !this.process.killed) this.process.kill();
  }
}

// Compare two eval scores for equality. A mate score and a cp score never match.
function sameScore(a, b) {
  if (!a || !b) return false;
  if (a.mate !== null || b.mate !== null) return a.mate === b.mate;
  return a.cp === b.cp;
}

function cpGap(a, b) {
  if (!a || !b || a.mate !== null || b.mate !== null) return a?.cp !== undefined && a.cp !== null && b?.cp !== null ? Math.abs(a.cp - b.cp) : null;
  return Math.abs(a.cp - b.cp);
}

// White-oriented centipawns from a UCI score (UCI reports the side to move's
// view). Mate scores saturate to +/-10000 with the distance kept, the same
// convention the review pipeline uses.
function whiteCp(score, fen) {
  if (!score) return null;
  const whiteToMove = fen.split(' ')[1] === 'w';
  let forMover;
  if (score.mate !== null && score.mate !== undefined) {
    const distance = Math.min(Math.abs(score.mate), 60);
    forMover = score.mate === 0 ? -10000 : (score.mate > 0 ? 10000 - distance * 100 : -10000 + distance * 100);
  } else if (score.cp !== null && score.cp !== undefined) {
    forMover = score.cp;
  } else {
    return null;
  }
  return whiteToMove ? forMover : -forMover;
}

// Reduced production ladder (the rank-1 'best' test is not available here), so
// these are ladder bands, not full classifications.
function bandForCpl(cpl) {
  if (cpl <= T.excellentCentipawnLoss) return 'excellent';
  if (cpl <= T.goodCentipawnLoss) return 'good';
  if (cpl <= T.inaccuracyCentipawnLoss) return 'inaccuracy';
  if (cpl <= T.mistakeCentipawnLoss) return 'mistake';
  return 'blunder';
}

// The played move's ladder band, using the next position's evaluation as the
// "after" score (the projection the review pipeline itself uses).
function bandsForRun(results, positions) {
  const bands = [];
  for (let i = 0; i + 1 < results.length; i += 1) {
    const before = whiteCp(results[i].score, positions[i]);
    const after = whiteCp(results[i + 1].score, positions[i + 1]);
    if (before === null || after === null) { bands.push(null); continue; }
    const whiteToMove = positions[i].split(' ')[1] === 'w';
    const cpl = Math.max(0, Math.round(whiteToMove ? before - after : after - before));
    bands.push(bandForCpl(cpl));
  }
  return bands;
}

function bandChanges(a, b) {
  let changes = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) if (a[i] !== b[i]) changes += 1;
  return changes;
}

function meanGap(resultsA, resultsB) {
  let sum = 0;
  let count = 0;
  for (let i = 0; i < Math.min(resultsA.length, resultsB.length); i += 1) {
    const gap = cpGap(resultsA[i].score, resultsB[i].score);
    if (gap === null) continue;
    sum += gap;
    count += 1;
  }
  return count ? sum / count : null;
}

async function runConfig(config, positions, depth) {
  const runs = [];
  for (let run = 0; run < RUNS; run += 1) {
    const engine = new UciEngine(BINARY, config);
    await engine.start();
    const results = [];
    const started = Date.now();
    try {
      for (const fen of positions) results.push(await engine.analyze(fen, depth));
    } finally {
      engine.stop();
    }
    runs.push({ results, durationMs: Date.now() - started });
  }
  return runs;
}

function compareRuns(config, runs, positions) {
  let evalSame = 0;
  let moveSame = 0;
  let maxGap = 0;
  const differences = [];
  for (let i = 0; i < positions.length; i += 1) {
    const a = runs[0].results[i];
    const b = runs[1].results[i];
    if (sameScore(a.score, b.score)) evalSame += 1;
    else differences.push({ ply: i + 1, run1: a.score, run2: b.score });
    if (a.bestmove === b.bestmove) moveSame += 1;
    const gap = cpGap(a.score, b.score);
    if (gap !== null && gap > maxGap) maxGap = gap;
  }
  const bands = bandsForRun(runs[0].results, positions);
  const bandsSecond = bandsForRun(runs[1].results, positions);
  return {
    config,
    evalSame,
    moveSame,
    maxGap,
    meanGap: meanGap(runs[0].results, runs[1].results),
    bandChanges: bandChanges(bands, bandsSecond),
    differences
  };
}

function compareToBase(base, other, positions) {
  let evalSame = 0;
  let moveSame = 0;
  let maxGap = 0;
  const differences = [];
  for (let i = 0; i < positions.length; i += 1) {
    if (sameScore(base.results[i].score, other.results[i].score)) evalSame += 1;
    else differences.push({ ply: i + 1, base: base.results[i].score, other: other.results[i].score });
    if (base.results[i].bestmove === other.results[i].bestmove) moveSame += 1;
    const gap = cpGap(base.results[i].score, other.results[i].score);
    if (gap !== null && gap > maxGap) maxGap = gap;
  }
  const baseBands = bandsForRun(base.results, positions);
  const otherBands = bandsForRun(other.results, positions);
  return {
    evalSame,
    moveSame,
    maxGap,
    meanGap: meanGap(base.results, other.results),
    bandChanges: bandChanges(baseBands, otherBands),
    differences
  };
}

async function main() {
  if (!fs.existsSync(BINARY)) throw new Error(`Stockfish not found at ${BINARY}`);
  if (!fs.existsSync(PGN_FILE)) throw new Error(`fixture not found at ${PGN_FILE}`);
  const pgn = fs.readFileSync(PGN_FILE, 'utf8');
  const { sans, positions } = positionsFromPgn(pgn);

  console.log('Q2(b) Opera Game reproducibility matrix');
  console.log(`engine: ${BINARY}`);
  console.log(`fixture: ${path.relative(ROOT, PGN_FILE)} (${sans.length} plies, ${positions.length} positions)`);
  console.log(`depth: ${DEPTH}; fresh process per run; ${RUNS} runs per configuration`);
  console.log('');

  const matrix = [];
  const baseResults = {};

  for (const config of CONFIGS) {
    process.stdout.write(`searching hash=${config.hash} threads=${config.threads} ... `);
    const runs = await runConfig(config, positions, DEPTH);
    const within = compareRuns(config, runs, positions);
    matrix.push({ ...within, durations: runs.map((run) => run.durationMs) });
    baseResults[`${config.hash}/${config.threads}`] = runs[0];
    console.log(`done in ${runs.map((run) => `${(run.durationMs / 1000).toFixed(1)}s`).join(' + ')}`);
    if (within.differences.length) {
      console.log(`  run-to-run differences:`);
      for (const diff of within.differences.slice(0, 10)) {
        console.log(`    ply ${diff.ply}: ${JSON.stringify(diff.run1)} vs ${JSON.stringify(diff.run2)}`);
      }
      if (within.differences.length > 10) console.log(`    ... ${within.differences.length - 10} more`);
    }
  }

  console.log('');
  console.log('within-configuration reproducibility (run 1 vs run 2)');
  console.log('hash  threads  identical evals  identical bestmoves  max cp gap  mean |dcp|  band changes');
  for (const row of matrix) {
    const mean = row.meanGap === null ? 'n/a' : row.meanGap.toFixed(2);
    console.log(
      `${String(row.config.hash).padStart(4)}  ${String(row.config.threads).padStart(7)}  `
      + `${`${row.evalSame}/${positions.length}`.padStart(15)}  ${`${row.moveSame}/${positions.length}`.padStart(18)}  `
      + `${String(row.maxGap).padStart(10)}  ${mean.padStart(10)}  ${String(row.bandChanges).padStart(12)}`
    );
  }

  console.log('');
  console.log('agreement with base configuration 128 MB / 1 thread (run 1)');
  const base = baseResults['128/1'];
  for (const config of CONFIGS) {
    const key = `${config.hash}/${config.threads}`;
    const agreement = compareToBase(base, baseResults[key], positions);
    const mean = agreement.meanGap === null ? 'n/a' : agreement.meanGap.toFixed(2);
    console.log(
      `hash=${String(config.hash).padStart(3)} threads=${config.threads}: `
      + `${agreement.evalSame}/${positions.length} identical evals, `
      + `${agreement.moveSame}/${positions.length} identical bestmoves, `
      + `max |dcp| ${agreement.maxGap}, mean |dcp| ${mean}, `
      + `${agreement.bandChanges} ladder-band changes`
    );
    if (agreement.differences.length) {
      console.log(`  per-ply differences from base (${agreement.differences.length}):`);
      for (const diff of agreement.differences.slice(0, 10)) {
        console.log(`    ply ${diff.ply}: base ${JSON.stringify(diff.base)} vs ${JSON.stringify(diff.other)}`);
      }
      if (agreement.differences.length > 10) console.log(`    ... ${agreement.differences.length - 10} more`);
    }
  }

  const stable = matrix.every((row) => row.evalSame === positions.length && row.moveSame === positions.length);
  const fullyAgreeing = CONFIGS.every((config) => {
    const agreement = compareToBase(base, baseResults[`${config.hash}/${config.threads}`], positions);
    return agreement.evalSame === positions.length && agreement.moveSame === positions.length;
  });

  console.log('');
  console.log(`within-configuration determinism: ${stable ? 'PASS (every configuration reproduced every ply)' : 'NOT FULLY DETERMINISTIC'}`);
  console.log(`cross-configuration agreement: ${fullyAgreeing ? 'PASS (all four configurations agree on every ply)' : 'DIFFERENCES BETWEEN CONFIGURATIONS (expected for threaded search)'}`);

  if (process.env.Q2_OUT) {
    fs.writeFileSync(process.env.Q2_OUT, `${JSON.stringify({
      depth: DEPTH,
      plies: positions.length,
      configurations: matrix.map((row) => ({
        hash: row.config.hash,
        threads: row.config.threads,
        identicalEvals: row.evalSame,
        identicalBestmoves: row.moveSame,
        maxCpGap: row.maxGap,
        meanAbsCpGap: row.meanGap,
        bandChanges: row.bandChanges,
        durationsMs: row.durations,
        differences: row.differences
      }))
    }, null, 2)}\n`);
    console.log(`matrix written to ${process.env.Q2_OUT}`);
  }
}

main().catch((error) => {
  console.error(`Q2(b) failed: ${error.message}`);
  process.exit(1);
});
