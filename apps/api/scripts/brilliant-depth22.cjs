#!/usr/bin/env node
'use strict';

// Depth-22 hypothesis test (Track A, prompt A11, step 4). Measure only.
//
// The depth hypothesis: labeled brilliants our pipeline misses as "not our
// top move" at depth 14 may become the engine's top choice (or top-3) when
// the same position is searched deeper. This script:
//   1. builds the list of labeled plies that are not our top move at depth 14
//      (the A10 audit set, expected 34) plus 100 unlabeled plies drawn with a
//      fixed seed from plies that satisfy the same cheap candidate features
//      (a capture, or the moved piece lands on a square the opponent attacks);
//   2. estimates the depth-22/MultiPV-5/one-thread cost first. The cache does
//      not record per-search durations, so the estimate comes from a measured
//      probe of the first few positions (disclosed in the report); if the
//      projected total exceeds 90 minutes the unlabeled list is subsampled
//      until it fits;
//   3. searches every before-position at depth 22, MultiPV 5, one thread, and
//      caches each result in BRILLIANT_CACHE under fen|22|5 (the pipeline's
//      entry shape), so reruns resume with no engine time.
//
// The dataset is untrusted third-party text. Only SAN tokens and the labeled
// ply index are parsed; SAN tokens and counts are printed; no FENs, PGN text,
// headers, usernames, or comments are ever printed.
//
// Env:
//   BRILLIANT_DATASET (required) dataset JSON file.
//   BRILLIANT_CACHE   (optional) cache file; default brilliant-cache.json
//                     beside the dataset.
//   STOCKFISH_PATH    (required for uncached positions) engine binary.
//
// Usage: node scripts/brilliant-depth22.cjs [--probe-only]

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const core = require('@openchesscoach/core');
const audit = require('./brilliant-audit.cjs');

const DEPTH22 = 22;
const MULTIPV = 5;
const THREADS = 1;
const SEED = 20261024;
const BUDGET_MS = 90 * 60 * 1000;
const PROBE_COUNT = 3;

// Deterministic PRNG (mulberry32) so the unlabeled draw is reproducible.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function enginePath() {
  return process.env.STOCKFISH_PATH || path.join(__dirname, '..', '..', '..', 'stockfish.exe');
}

// Minimal sequential UCI driver: one process, one thread, MultiPV 5.
// A single waiter list dispatches engine lines; search waiters stay in the
// list (returning false) until "bestmove" arrives.
function startEngine(binary) {
  const child = spawn(binary, [], { stdio: ['pipe', 'pipe', 'pipe'] });
  const waiters = [];
  let buffer = '';
  let name = 'stockfish';
  function dispatch(line) {
    if (line.startsWith('id name ')) name = line.slice('id name '.length);
    for (let i = waiters.length - 1; i >= 0; i -= 1) {
      const waiter = waiters[i];
      if (waiter.predicate(line)) { waiters.splice(i, 1); waiter.resolve(line); }
    }
  }
  child.stdout.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    let index = buffer.indexOf('\n');
    while (index >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (line) dispatch(line);
      index = buffer.indexOf('\n');
    }
  });
  child.stderr.on('data', () => { /* drained and ignored */ });
  const send = (text) => new Promise((resolve, reject) => {
    child.stdin.write(text + '\n', (error) => { if (error) reject(error); else resolve(); });
  });
  const waitFor = (predicate) => new Promise((resolve) => waiters.push({ predicate, resolve }));
  return {
    name: () => name,
    async initialize() {
      const uciok = waitFor((line) => line === 'uciok');
      await send('uci');
      await uciok;
      await send('setoption name Threads value ' + THREADS);
      await send('setoption name MultiPV value ' + MULTIPV);
      const ready = waitFor((line) => line === 'readyok');
      await send('isready');
      await ready;
    },
    // Resolves with the deepest reported info line per MultiPV index.
    search(fen) {
      return new Promise((resolve, reject) => {
        const lines = new Map();
        waiters.push({
          predicate: (line) => {
            if (line.startsWith('bestmove ')) return true;
            if (line.startsWith('info ') && line.includes(' multipv ') && line.includes(' pv ')) {
              const multipv = Number(line.match(/\bmultipv (\d+)/)[1]);
              const depth = Number(line.match(/\bdepth (\d+)/)?.[1] || 0);
              const cp = line.match(/\bscore cp (-?\d+)/);
              const mate = line.match(/\bscore mate (-?\d+)/);
              const tokens = line.split(/\s+/);
              const firstMove = tokens[tokens.indexOf('pv') + 1] || null;
              const previous = lines.get(multipv);
              if (!previous || depth >= previous.depth) {
                lines.set(multipv, { depth, sideCp: cp ? Number(cp[1]) : null, sideMate: mate ? Number(mate[1]) : null, firstMove });
              }
            }
            return false;
          },
          resolve: (line) => resolve({ lines, bestMove: line.split(/\s+/)[1] || '' })
        });
        send('position fen ' + fen).catch(reject);
        send('go depth ' + DEPTH22).catch(reject);
      });
    },
    async quit() {
      try { await send('quit'); } catch (_error) { /* already gone */ }
    }
  };
}

// Converts a search result into the pipeline's cache entry shape
// (white-perspective rawCp; mate encoded as sign*(10000 - distance*100)).
function toCacheEntry(result, turn, engineName, searchDepth) {
  const white = turn === 'w';
  const byRank = [...result.lines.entries()].sort((left, right) => left[0] - right[0]);
  const top = byRank[0][1];
  const encode = (line) => {
    if (line.sideCp !== null) return white ? line.sideCp : -line.sideCp;
    const whiteMate = white ? line.sideMate : -line.sideMate;
    const distance = Math.abs(whiteMate);
    return whiteMate >= 0 ? 10000 - distance * 100 : -(10000 - distance * 100);
  };
  const topWhiteCp = encode(top);
  const score = top.sideCp !== null
    ? (topWhiteCp >= 0 ? '+' : '') + (topWhiteCp / 100).toFixed(1)
    : '#M' + (white ? top.sideMate : -top.sideMate);
  return {
    rawCp: topWhiteCp,
    score,
    bestMove: top.firstMove,
    bestMoveUci: top.firstMove,
    alternatives: byRank.map(([rank, line]) => ({
      rank,
      rawCp: encode(line),
      bestMoveUci: line.firstMove,
      depth: searchDepth
    })),
    depth: searchDepth,
    engineName,
    settings: { Threads: THREADS, MultiPV: MULTIPV }
  };
}

async function main() {
  const probeOnly = process.argv.includes('--probe-only');
  const datasetPath = process.env.BRILLIANT_DATASET;
  if (!datasetPath) { console.error('stop: BRILLIANT_DATASET is not set.'); process.exit(1); }
  if (!fs.existsSync(datasetPath)) { console.error('stop: BRILLIANT_DATASET file not found.'); process.exit(1); }
  const cachePath = process.env.BRILLIANT_CACHE || path.join(path.dirname(path.resolve(datasetPath)), 'brilliant-cache.json');
  // Depth-14 fills are written every 200 positions so a long rebuild of an
  // empty cache resumes instead of restarting.
  audit.setCachePath(cachePath);
  for (const [key, value] of audit.loadCache(cachePath)) audit.cacheEntries.set(key, value);
  const raw = JSON.parse(fs.readFileSync(datasetPath, 'utf8'));
  const allGames = Array.isArray(raw) ? raw : [];

  const parsed = [];
  for (let index = 0; index < allGames.length; index += 1) {
    const entry = allGames[index];
    const replay = audit.replayTokens(audit.extractSanTokens(entry && entry.pgn));
    if (replay.error) continue;
    const rawPly = Number(entry && entry.ply);
    parsed.push({ index, sans: replay.sans, plies: replay.sans.length, labeledRaw: rawPly === 0 ? 1 : rawPly });
  }
  console.log('=== Depth-22 hypothesis test (labeled not-top plies + unlabeled candidates) ===');
  console.log('dataset: ' + allGames.length + ' games; cache entries: ' + audit.cacheEntries.size);

  // Selection is position-only (chess rules, no engine). engine time is then
  // spent only on the plies the experiment reports -- the labeled ply of each
  // game plus the fixed-seed draw -- instead of every ply of every game. The
  // earlier shape searched depth 14 twice per ply purely to derive d14 facts for
  // plies that are never reported, which only made sense with the A9 disk cache
  // that lived outside this repository.
  const games = [];
  for (const info of parsed) {
    const records = audit.buildRecords(info.sans);
    if (!records) continue;
    games.push({ index: info.index, records, plies: records.length, labeledRaw: info.labeledRaw });
  }
  console.log('replayed games: ' + games.length);

  const makeItem = (game, ply) => {
    const record = game.records[ply - 1];
    return {
      game: game.index,
      ply,
      san: record.san,
      fen: record.fen,
      prevFen: record.prevFen,
      uci: record.uci,
      color: record.color,
      d14: null
    };
  };

  const labeledCandidates = [];
  const candidatePool = [];
  for (const game of games) {
    for (let ply = 1; ply <= game.plies; ply += 1) {
      if (ply === game.labeledRaw) { labeledCandidates.push(makeItem(game, ply)); continue; }
      const features = audit.labelFeatures(game.records, ply);
      if (features && (features.capture || features.attacked === true)) candidatePool.push(makeItem(game, ply));
    }
  }
  console.log('labeled plies: ' + labeledCandidates.length + ' (range-valid labels; expected 34 not-top)');
  console.log('unlabeled candidate pool (capture or attacked landing square): ' + candidatePool.length);

  // Fixed-seed draw of 100 unlabeled candidates (Fisher-Yates over the pool).
  const random = mulberry32(SEED);
  const pool = [...candidatePool];
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  let unlabeled = pool.slice(0, 100);

  // Depth-14 facts for the plies that matter, filled concurrently. The after
  // entry is written too so the brilliant-parity test can pair both sides of
  // these moves.
  async function fillD14(item) {
    const before = await audit.ensureBefore(item.prevFen, audit.DEPTH);
    await audit.ensureAfter(item.fen, audit.DEPTH);
    const alternatives = Array.isArray(before.alternatives) ? before.alternatives : [];
    const alternative = alternatives.find((option) => option.bestMoveUci === item.uci) || null;
    const beforeCpWhite = core.normalizeScoreToWhite(before, item.prevFen);
    const beforePlayerCp = item.color === 'w' ? beforeCpWhite : -beforeCpWhite;
    item.d14 = {
      top: item.uci === before.bestMoveUci,
      rank: alternative ? Number(alternative.rank) : null,
      gap: alternative ? beforePlayerCp - (item.color === 'w' ? alternative.rawCp : -alternative.rawCp) : null
    };
  }
  await Promise.all([...labeledCandidates, ...unlabeled].map(fillD14));
  console.log('depth-14 facts filled for ' + (labeledCandidates.length + unlabeled.length) + ' plies (' + audit.fillCount() + ' fills this run)');

  const labeledNotTop = labeledCandidates.filter((item) => item.d14 && !item.d14.top);
  console.log('labeled not-top plies (depth 14): ' + labeledNotTop.length + ' (expected 34)');

  const cacheKey = (item) => item.prevFen + '|' + DEPTH22 + '|' + MULTIPV;
  const selected = [...labeledNotTop, ...unlabeled];
  let alreadyCached = 0;
  for (const item of selected) if (audit.cacheEntries.has(cacheKey(item))) alreadyCached += 1;
  const todo = selected.filter((item) => !audit.cacheEntries.has(cacheKey(item)));
  console.log('positions: ' + selected.length + ' (already cached at depth 22: ' + alreadyCached + ', to search: ' + todo.length + ')');

  const binary = enginePath();
  if (!todo.length) {
    console.log('all positions already cached; no engine time needed');
  } else if (!fs.existsSync(binary)) {
    console.error('stop: engine binary not found (STOCKFISH_PATH unset and fallback missing).');
    process.exit(1);
  }

  // Cost estimate. The cache records no per-search durations, so a measured
  // probe of the first uncached positions sets the per-search cost.
  let engine = null;
  if (todo.length) {
    engine = startEngine(binary);
    await engine.initialize();
    const probeItems = todo.slice(0, Math.min(PROBE_COUNT, todo.length));
    const probeTimes = [];
    for (let i = 0; i < probeItems.length; i += 1) {
      const item = probeItems[i];
      const started = Date.now();
      const result = await engine.search(item.prevFen);
      audit.cacheEntries.set(cacheKey(item), toCacheEntry(result, item.prevFen.split(' ')[1], engine.name(), DEPTH22));
      audit.saveCache(cachePath, audit.cacheEntries);
      probeTimes.push(Date.now() - started);
      console.log('probe ' + (i + 1) + '/' + probeItems.length + ': ' + probeTimes[probeTimes.length - 1] + 'ms');
    }
    const perSearchMs = Math.max(...probeTimes);
    const remaining = todo.length - probeItems.length;
    const estimateMs = remaining * perSearchMs;
    console.log('estimate: ' + remaining + ' searches remaining, projected ' + (estimateMs / 60000).toFixed(1)
      + ' min at depth ' + DEPTH22 + ', MultiPV ' + MULTIPV + ', Threads ' + THREADS
      + ' (the cache has no recorded durations; this is a measured probe estimate, worst probe per search)');
    if (estimateMs > BUDGET_MS) {
      const labeledRemaining = labeledNotTop.filter((item) => !audit.cacheEntries.has(cacheKey(item))).length;
      const affordable = Math.max(0, Math.floor((BUDGET_MS - labeledRemaining * perSearchMs) / perSearchMs));
      console.log('over the 90-minute budget: subsampling the unlabeled list from ' + unlabeled.length
        + ' to ' + affordable + ' and saying so (labeled list is never subsampled)');
      unlabeled = unlabeled.filter((item) => audit.cacheEntries.has(cacheKey(item))).concat(unlabeled.filter((item) => !audit.cacheEntries.has(cacheKey(item))).slice(0, affordable));
    }
  }

  if (probeOnly) {
    console.log('--probe-only: stopping after the estimate');
    if (engine) await engine.quit();
    return;
  }

  // Main search pass (resumable; cached positions are skipped).
  let searched = 0;
  const startedAll = Date.now();
  const runList = [...labeledNotTop, ...unlabeled];
  for (const item of runList) {
    if (audit.cacheEntries.has(cacheKey(item))) continue;
    const started = Date.now();
    const result = await engine.search(item.prevFen);
    audit.cacheEntries.set(cacheKey(item), toCacheEntry(result, item.prevFen.split(' ')[1], engine.name(), DEPTH22));
    audit.saveCache(cachePath, audit.cacheEntries);
    searched += 1;
    console.log('search ' + searched + ' done in ' + (Date.now() - started) + 'ms (elapsed ' + ((Date.now() - startedAll) / 1000).toFixed(0) + 's)');
  }
  if (engine) await engine.quit();
  console.log('searched this run: ' + searched + '; cache entries now: ' + audit.cacheEntries.size);

  // Report: depth-14 versus depth-22 for both lists.
  function d22Facts(item) {
    const entry = audit.cacheEntries.get(cacheKey(item));
    if (!entry) return null;
    const alternatives = Array.isArray(entry.alternatives) ? entry.alternatives : [];
    const alternative = alternatives.find((option) => option.bestMoveUci === item.uci) || null;
    const topCpWhite = core.normalizeScoreToWhite(entry, item.prevFen);
    const topPlayerCp = item.color === 'w' ? topCpWhite : -topCpWhite;
    return {
      rank: alternative ? Number(alternative.rank) : null,
      gap: alternative ? topPlayerCp - (item.color === 'w' ? alternative.rawCp : -alternative.rawCp) : null
    };
  }

  console.log('=== labeled not-top plies: depth 14 versus depth 22 ===');
  let top1 = 0, top3 = 0, within50 = 0;
  for (const item of labeledNotTop) {
    const d22 = d22Facts(item);
    const d22Text = d22
      ? (d22.rank ? 'rank ' + d22.rank : 'outside top ' + MULTIPV) + ', gap ' + (d22.gap === null ? 'n/a' : d22.gap.toFixed(1)) + 'cp'
      : 'missing';
    if (d22 && d22.rank === 1) top1 += 1;
    if (d22 && d22.rank !== null && d22.rank <= 3) top3 += 1;
    if (d22 && d22.gap !== null && Math.abs(d22.gap) <= 50) within50 += 1;
    console.log('game ' + item.game + ' ply ' + item.ply + ' ' + item.san
      + ': d14 ' + (item.d14.rank ? 'rank ' + item.d14.rank : 'outside top 3') + ', gap ' + (item.d14.gap === null ? 'n/a' : item.d14.gap.toFixed(1)) + 'cp'
      + ' -> d22 ' + d22Text);
  }
  console.log('labeled summary: top-1 at depth 22: ' + top1 + '; top-3: ' + top3 + '; within 50cp: ' + within50
    + ' of ' + labeledNotTop.length);

  console.log('=== unlabeled candidates at depth 22 ===');
  let notTop14 = 0, notTop14Top1 = 0, notTop14Top3 = 0;
  let allTop1 = 0, allTop3 = 0, allWithin50 = 0;
  for (const item of unlabeled) {
    const d22 = d22Facts(item);
    if (!d22) continue;
    if (d22.rank === 1) allTop1 += 1;
    if (d22.rank !== null && d22.rank <= 3) allTop3 += 1;
    if (d22.gap !== null && Math.abs(d22.gap) <= 50) allWithin50 += 1;
    if (!item.d14.top) {
      notTop14 += 1;
      if (d22.rank === 1) notTop14Top1 += 1;
      if (d22.rank !== null && d22.rank <= 3) notTop14Top3 += 1;
    }
  }
  console.log('drawn: ' + unlabeled.length + ' (seed ' + SEED + ')'
    + '; not our top at depth 14: ' + notTop14
    + ', of those top-1 at depth 22: ' + notTop14Top1 + ', top-3: ' + notTop14Top3);
  console.log('all drawn candidates: top-1 at depth 22: ' + allTop1 + ', top-3: ' + allTop3
    + ', within 50cp: ' + allWithin50);
  console.log('the labeled not-top list becomes top-3 at depth 22 at ' + top3 + '/' + labeledNotTop.length
    + '; the not-our-top share of the unlabeled draw becomes top-3 at ' + notTop14Top3 + '/' + notTop14);
  console.log('=== done ===');
}

if (require.main === module) {
  main().then(() => { process.exit(0); }, (error) => {
    console.error('depth22 failed: ' + String(error && error.message ? error.message : error).split('\n')[0].slice(0, 100));
    process.exit(1);
  });
} else {
  module.exports = { mulberry32 };
}
