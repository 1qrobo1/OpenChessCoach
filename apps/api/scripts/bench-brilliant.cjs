#!/usr/bin/env node
'use strict';

// Brilliant benchmark harness (Track A, prompt A9). Measurement only:
// nothing in the production classification path is changed, no threshold is
// tuned, and the dataset is never committed or copied into the repo.
//
// The dataset is UNTRUSTED third-party text. This script parses ONLY the SAN
// move sequence and the labeled brilliant ply index from each game; headers,
// comments, usernames, and every other text field are ignored. No PGN text,
// username, or comment is ever echoed: stdout carries only counts, ply
// numbers, class names, win percentages, timings, and file paths.
//
// Env:
//   BRILLIANT_DATASET (required) path to the dataset JSON file.
//   BRILLIANT_CACHE   (optional) per-position engine-result cache file;
//                     default: brilliant-cache.json beside the dataset.
//                     The cache lives outside the repo and is keyed by
//                     fen|depth|multiPv so reruns need no engine time.
//   STOCKFISH_PATH    engine binary, exactly as everywhere else in the API.
//
// Usage: node scripts/bench-brilliant.cjs [--limit=N]
//   --limit=N runs only the first N games (smoke runs).

const fs = require('node:fs');
const path = require('node:path');
const { Chess } = require('chess.js');
const core = require('@openchesscoach/core');
const { reviewGame } = require('../src/review');
const { analyzeBatch, engineStatus, shutdown } = require('../src/engine');

const T = core.CLASSIFICATION_THRESHOLDS;
const DEPTH = 14;

function parseLimit(argv) {
  const flag = argv.find((arg) => arg.startsWith('--limit='));
  if (!flag) return null;
  const value = Number(flag.slice('--limit='.length));
  if (!Number.isInteger(value) || value < 1) throw new Error('--limit must be a positive integer');
  return value;
}

// ---------------------------------------------------------------------------
// Untrusted-dataset parsing: extract only the SAN sequence and the labeled
// ply index. Header lines, brace/semicolon comments, variations, NAGs, and
// result tokens are discarded; nothing else in the text is ever inspected.
// ---------------------------------------------------------------------------

function extractSanTokens(pgnText) {
  let text = String(pgnText);
  text = text.replace(/^\s*\[[^\r\n]*\]/gm, ' ');            // header lines
  text = text.replace(/\{[^{}]*\}/g, ' ');                   // brace comments
  text = text.replace(/;[^\r\n]*/g, ' ');                    // rest-of-line comments
  for (let round = 0; round < 12; round += 1) {             // (possibly nested) variations
    const next = text.replace(/\([^()]*\)/g, ' ');
    if (next === text) break;
    text = next;
  }
  text = text.replace(/\$\d+/g, ' ');                        // NAGs
  text = text.replace(/(^|\s)(1-0|0-1|1\/2-1\/2|1\/2-1\/2|\*)(?=\s|$)/g, ' '); // results
  text = text.replace(/\d+\.{1,3}/g, ' ');                   // move numbers
  return text.split(/\s+/).filter(Boolean);
}

// chess.js 1.x move() is permissive by default; a failed application marks
// the game unparseable. The offending token is never echoed.
function replayTokens(tokens) {
  const board = new Chess();
  const sans = [];
  for (const token of tokens) {
    let move = null;
    try { move = board.move(token); } catch (_error) { move = null; }
    if (!move) return { error: true, failedAtPly: sans.length + 1 };
    sans.push(move.san);
  }
  return { sans };
}

// Internal, self-generated PGN built from the parsed SAN list only.
function buildInternalPgn(sans) {
  let movetext = '';
  for (let index = 0; index < sans.length; index += 1) {
    movetext += (index % 2 === 0 ? (index / 2 + 1) + '. ' : '') + sans[index] + ' ';
  }
  return '[Event "Benchmark"]\n\n' + movetext + '*';
}

// ---------------------------------------------------------------------------
// Disk cache: plain JSON, { version, entries: { "fen|depth|multiPv": result } }.
// Saved after every game so a stopped run keeps its progress.
// ---------------------------------------------------------------------------

function loadCache(cachePath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    if (parsed && parsed.version === 1 && parsed.entries && typeof parsed.entries === 'object') {
      return new Map(Object.entries(parsed.entries));
    }
  } catch (_error) { /* absent or unreadable: start empty */ }
  return new Map();
}

function saveCache(cachePath, entries) {
  const plain = {};
  for (const [key, value] of entries) {
    if (value && typeof value.then !== 'function') plain[key] = value;
  }
  const tmp = cachePath + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, entries: plain }));
  fs.renameSync(tmp, cachePath);
}

// ---------------------------------------------------------------------------
// Diagnostics: mirror the production rules for the miss-reason breakdown.
// Classes themselves always come from production classifyMove via reviewGame;
// these mirrors only attribute WHY a labeled brilliant was not emitted.
// ---------------------------------------------------------------------------

// Thin alias over the production sacrifice test. Keeping this as a separate
// function preserves the benchmark's historical call shape while guaranteeing
// that the diagnostic and the classifier cannot drift apart.
function materialSacrificedMirror(record, after, minimumCp) {
  return core.materialSacrificedThroughBestReply(record, after, minimumCp);
}

function viewFacts(record, before, after) {
  if (!before || !after) return null;
  const beforeCp = core.normalizeScoreToWhite(before, record.prevFen);
  const afterCp = core.normalizeScoreToWhite(after, record.fen);
  const winAfter = core.expectedScore(afterCp, record.color);
  const top = record.uci === before.bestMoveUci;
  const beforePlayerCp = record.color === 'w' ? beforeCp : -beforeCp;
  const afterPlayerCp = record.color === 'w' ? afterCp : -afterCp;
  const alternatives = Array.isArray(before.alternatives) ? before.alternatives : [];
  const alternativeGaps = alternatives
    .filter((alternative) => alternative.bestMoveUci && alternative.bestMoveUci !== before.bestMoveUci && Number.isFinite(alternative.rawCp))
    .map((alternative) => Math.max(0, beforePlayerCp - (record.color === 'w' ? alternative.rawCp : -alternative.rawCp)));
  let legalMoveCount = null;
  try { legalMoveCount = new Chess(record.prevFen).moves().length; } catch (_error) { /* invalid fen */ }
  const neededPvCount = legalMoveCount === null ? 3 : Math.min(3, legalMoveCount);
  const completeAlternativeSet = alternatives.length >= neededPvCount && alternativeGaps.length >= Math.max(0, neededPvCount - 1);
  const noLoss = Math.max(0, beforePlayerCp - afterPlayerCp) === 0;
  const onlyMove = top && noLoss && (legalMoveCount === 1 || completeAlternativeSet && alternativeGaps.every((gap) => gap >= T.onlyMoveAlternativeGapCp));
  const sacrificed = materialSacrificedMirror(record, after, T.brilliant.minimumSacrificeCp);
  return { winAfter, top, onlyMove, sacrificed, legalMoveCount };
}

// One reason per missed labeled brilliant. Priority mirrors the production
// chain order (book > only-move > miss > brilliant > ...); 'recheck flip'
// applies only to the final view.
function missReason(view, facts) {
  if (view.label === 'final' && view.d14Type === 'brilliant') return 'recheck flip';
  if (view.type === 'book') return 'book precedence';
  if (facts.onlyMove) return 'only-move precedence';
  if (!facts.top) return 'not our top move';
  if (facts.winAfter < T.brilliant.minWinPercentAfter) return 'win% threshold';
  if (!facts.sacrificed) return 'sacrifice test';
  return 'other';
}

// ---------------------------------------------------------------------------
// Metrics
// ---------------------------------------------------------------------------

function newBucket() {
  return {
    games: 0, labeled: 0, hits14: 0, hitsFinal: 0,
    emitted14: 0, emittedFinal: 0, otherPlies: 0, totalPlies: 0,
    recheckedLabeled: 0, reasonsFinal: new Map(), reasons14: new Map(), rows: []
  };
}

function bump(map, key) { map.set(key, (map.get(key) || 0) + 1); }

function topReasons(map, count) {
  return [...map.entries()].sort((left, right) => right[1] - left[1]).slice(0, count)
    .map(([reason, times]) => reason + ': ' + times);
}

function pct(numerator, denominator) {
  if (!denominator) return 'n/a';
  return (100 * numerator / denominator).toFixed(1) + '%';
}

function rate1000(numerator, denominator) {
  if (!denominator) return 'n/a';
  return (1000 * numerator / denominator).toFixed(2);
}

function reportBucket(title, bucket) {
  const labeled = bucket.labeled;
  const line = [];
  line.push('=== ' + title + ' (' + bucket.games + ' games, ' + labeled + ' labeled brilliants) ===');
  line.push('recall final: ' + bucket.hitsFinal + '/' + labeled + ' (' + pct(bucket.hitsFinal, labeled) + ')');
  line.push('recall depth-14: ' + bucket.hits14 + '/' + labeled + ' (' + pct(bucket.hits14, labeled) + ')');
  line.push('emitted brilliant: final ' + bucket.emittedFinal + ', depth-14 ' + bucket.emitted14);
  line.push('precision final: ' + bucket.hitsFinal + '/' + bucket.emittedFinal + ' (' + pct(bucket.hitsFinal, bucket.emittedFinal) + ')'
    + ' [measured against the labeled brilliant set alone: the dataset labels only');
  line.push('  brilliant plies, so an emitted brilliant on an unlabeled ply counts as a false badge even if genuinely brilliant]');
  line.push('false badges per 1000 other moves: final ' + rate1000(bucket.emittedFinal - bucket.hitsFinal, bucket.otherPlies)
    + ', depth-14 ' + rate1000(bucket.emitted14 - bucket.hits14, bucket.otherPlies)
    + ' [other plies: ' + bucket.otherPlies + ']');
  line.push('rechecked labeled plies: ' + bucket.recheckedLabeled);
  return line;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const datasetPath = process.env.BRILLIANT_DATASET;
  if (!datasetPath) {
    console.error('stop: BRILLIANT_DATASET is not set; point it at the brilliant benchmark dataset file.');
    process.exit(1);
  }
  if (!fs.existsSync(datasetPath)) {
    console.error('stop: BRILLIANT_DATASET does not point to an existing file.');
    process.exit(1);
  }
  const cachePath = process.env.BRILLIANT_CACHE || path.join(path.dirname(path.resolve(datasetPath)), 'brilliant-cache.json');
  const limit = parseLimit(process.argv.slice(2));
  const cacheEntries = loadCache(cachePath);

  const raw = JSON.parse(fs.readFileSync(datasetPath, 'utf8'));
  const allGames = Array.isArray(raw) ? raw : [];
  const games = limit ? allGames.slice(0, limit) : allGames;
  console.log('=== Brilliant benchmark (review depth ' + DEPTH + ', verification depth ' + (DEPTH + 4) + ', MultiPV 3, engine pool defaults) ===');
  console.log('dataset: ' + games.length + ' games' + (limit ? ' (limited from ' + allGames.length + ')' : ''));

  // Pass 1 (no engine): parse moves and collect raw labeled plies. Counts and
  // ply numbers only; nothing from the dataset text is echoed.
  const parsed = [];
  let unparseable = 0;
  for (let index = 0; index < games.length; index += 1) {
    const entry = games[index];
    const replay = replayTokens(extractSanTokens(entry && entry.pgn));
    if (replay.error) { unparseable += 1; parsed.push(null); continue; }
    parsed.push({ sans: replay.sans, plies: replay.sans.length, rawPly: Number(entry && entry.ply) });
  }

  // Ply-index convention: a labeled ply of 0 anywhere means the dataset is
  // 0-based; otherwise 1-based. Then validate each label against its range.
  const zeroBased = parsed.some((info) => info && Number.isInteger(info.rawPly) && info.rawPly === 0);
  let invalidLabel = 0;
  let minPly = null;
  let maxPly = null;
  for (const info of parsed) {
    if (!info) continue;
    info.labeled = zeroBased ? info.rawPly + 1 : info.rawPly;
    info.valid = Number.isInteger(info.labeled) && info.labeled >= 1 && info.labeled <= info.plies;
    if (!info.valid) invalidLabel += 1;
    if (Number.isInteger(info.rawPly)) {
      minPly = minPly === null ? info.rawPly : Math.min(minPly, info.rawPly);
      maxPly = maxPly === null ? info.rawPly : Math.max(maxPly, info.rawPly);
    }
  }
  console.log('ply label convention: ' + (zeroBased ? '0-based (+1 applied)' : '1-based')
    + ' (raw min=' + (minPly === null ? 'n/a' : minPly) + ' max=' + (maxPly === null ? 'n/a' : maxPly) + ')');
  console.log('unparseable games: ' + unparseable + '; out-of-range labels: ' + invalidLabel);
  console.log('cache: ' + cacheEntries.size + ' entries at ' + cachePath);

  let statSearches = 0;
  let statCacheHits = 0;
  let cacheDirty = false;
  const cachedAnalyze = (fen, depth, onUpdate, signal, multiPv) => {
    const key = fen + '|' + depth + '|' + multiPv;
    const existing = cacheEntries.get(key);
    if (existing !== undefined) {
      if (existing && typeof existing.then === 'function') return existing;
      statCacheHits += 1;
      return existing;
    }
    statSearches += 1;
    const search = Promise.resolve().then(() => analyzeBatch(fen, depth, onUpdate, signal, multiPv));
    cacheEntries.set(key, search);
    search.then((result) => { cacheEntries.set(key, result); cacheDirty = true; }, () => { cacheEntries.delete(key); });
    return search;
  };

  const combined = newBucket();
  const evenPart = newBucket();
  const oddPart = newBucket();
  const failed = [];
  let recheckFlips = 0;  // labeled brilliants emitted at depth 14 but lost by the recheck
  let recheckGains = 0;  // labeled brilliants missed at depth 14 but emitted after the recheck
  const startedAll = Date.now();

  for (let index = 0; index < games.length; index += 1) {
    const info = parsed[index];
    const part = index % 2 === 0 ? evenPart : oddPart;
    if (!info || !info.valid) continue;
    const startedAt = Date.now();
    let review = null;
    try {
      review = await reviewGame(buildInternalPgn(info.sans), DEPTH, cachedAnalyze);
    } catch (reviewError) {
      failed.push({ game: index, error: String(reviewError && reviewError.message ? reviewError.message : 'review failed').split('\n')[0].slice(0, 100) });
    }
    if (cacheDirty) { saveCache(cachePath, cacheEntries); cacheDirty = false; }
    if (!review) {
      console.log('game ' + (index + 1) + '/' + games.length + ' failed (index ' + index + ')');
      continue;
    }
    const records = review.records;
    const labeledRecord = records[info.labeled - 1];
    if (!labeledRecord) {
      failed.push({ game: index, error: 'review record count does not cover the labeled ply' });
      continue;
    }
    const d14Type = (labeledRecord.verification && labeledRecord.verification.initialType) || labeledRecord.classification.type;
    const finalType = labeledRecord.classification.type;
    const winBefore = 100 * core.expectedScore(labeledRecord.classification.beforeCp, labeledRecord.color);
    const winAfter = 100 * core.expectedScore(labeledRecord.classification.afterCp, labeledRecord.color);
    let legalMoves = null;
    try { legalMoves = new Chess(labeledRecord.prevFen).moves().length; } catch (_error) { /* invalid fen */ }
    const rechecked = Boolean(labeledRecord.verification && labeledRecord.verification.depth);

    let emitted14 = 0;
    let emittedFinal = 0;
    for (const record of records) {
      const initial = (record.verification && record.verification.initialType) || record.classification.type;
      if (initial === 'brilliant') emitted14 += 1;
      if (record.classification.type === 'brilliant') emittedFinal += 1;
    }
    if (d14Type === 'brilliant' && finalType !== 'brilliant') recheckFlips += 1;
    if (d14Type !== 'brilliant' && finalType === 'brilliant') recheckGains += 1;

    for (const bucket of [combined, part]) {
      bucket.games += 1;
      bucket.labeled += 1;
      bucket.totalPlies += records.length;
      bucket.otherPlies += records.length - 1;
      if (d14Type === 'brilliant') bucket.hits14 += 1;
      if (finalType === 'brilliant') bucket.hitsFinal += 1;
      bucket.emitted14 += emitted14;
      bucket.emittedFinal += emittedFinal;
      if (rechecked) bucket.recheckedLabeled += 1;
      bucket.rows.push({
        game: index,
        part: part === evenPart ? 'even' : 'odd',
        labeledPly: info.labeled,
        class14: d14Type,
        classFinal: finalType,
        winBefore: winBefore.toFixed(1),
        winAfter: winAfter.toFixed(1),
        legalMoves,
        rechecked
      });
    }

    if (finalType !== 'brilliant') {
      const finalFacts = viewFacts(labeledRecord, labeledRecord.engineBefore, labeledRecord.engineAfter);
      bump(combined.reasonsFinal, finalFacts ? missReason({ label: 'final', type: finalType, d14Type }, finalFacts) : 'other');
    }
    if (d14Type !== 'brilliant') {
      const before14 = cacheEntries.get(labeledRecord.prevFen + '|' + DEPTH + '|3');
      const after14 = cacheEntries.get(labeledRecord.fen + '|' + DEPTH + '|1') || cacheEntries.get(labeledRecord.fen + '|' + DEPTH + '|3');
      const d14Facts = viewFacts(labeledRecord, before14, after14);
      bump(combined.reasons14, d14Facts ? missReason({ label: 'depth14', type: d14Type }, d14Facts) : 'other');
    }

    console.log('game ' + (index + 1) + '/' + games.length + ' done wall_ms=' + (Date.now() - startedAt)
      + ' searches_total=' + statSearches + ' cache_hits_total=' + statCacheHits);
  }

  console.log('=== per-game table (win% is the final-view pipeline value; legal moves at the labeled position) ===');
  console.log('game part labeled_ply class14 class_final win_before_pct win_after_pct legal_moves rechecked');
  for (const row of combined.rows) {
    console.log(row.game + ' ' + row.part + ' ' + row.labeledPly + ' ' + row.class14 + ' ' + row.classFinal
      + ' ' + row.winBefore + ' ' + row.winAfter + ' ' + row.legalMoves + ' ' + (row.rechecked ? 'yes' : 'no'));
  }

  const report = [];
  report.push(...reportBucket('combined', combined));
  report.push(...reportBucket('even-index part', evenPart));
  report.push(...reportBucket('odd-index part', oddPart));
  report.push('labeled brilliants lost by the recheck (depth-14 hit, final miss): ' + recheckFlips);
  report.push('labeled brilliants gained by the recheck (depth-14 miss, final hit): ' + recheckGains);
  report.push('=== reasons labeled brilliants missed (final view) ===');
  report.push(...topReasons(combined.reasonsFinal, 5));
  report.push('=== reasons labeled brilliants missed (depth-14 view) ===');
  report.push(...topReasons(combined.reasons14, 5));
  report.push('=== failed games ===');
  if (failed.length) {
    for (const item of failed) report.push('game ' + item.game + ': ' + item.error);
  } else {
    report.push('none');
  }
  const status = engineStatus();
  report.push('=== run summary ===');
  report.push('total wall_ms=' + (Date.now() - startedAll) + ' searches=' + statSearches + ' cache_hits=' + statCacheHits
    + ' workers=' + status.workers + '/' + status.maxWorkers + ' queued_batch=' + status.queuedBatch);
  report.push('cache entries now: ' + cacheEntries.size);
  console.log(report.join('\n'));
}

if (require.main === module) {
  main().then(() => { shutdown(); }, (error) => {
    console.error('harness failed: ' + String(error && error.message ? error.message : error).split('\n')[0].slice(0, 100));
    shutdown();
    process.exit(1);
  });
} else {
  // Library use (Track A parity test): the mirrors above attribute why a
  // labeled brilliant was missed; they are never a second classifier.
  module.exports = { materialSacrificedMirror, viewFacts, missReason };
}
