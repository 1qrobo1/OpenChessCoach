#!/usr/bin/env node
'use strict';

// Brilliant alignment audit (Track A, prompt A10). Measure only.
//
// Re-derives every classification from the A9 disk cache (keyed
// fen|depth|multiPv) with the production review pipeline's exact structure:
// warm MultiPV-3 before-searches at depth 14, projected single-PV afters,
// shouldRecheckMove-driven verification at depth 18. The engine is only
// consulted when a needed position is missing from the cache (expected:
// never). No threshold is swept; no production classification or threshold
// is changed. At offset 0 this script must reproduce the A9 numbers exactly;
// that reproduction is its own correctness check.
//
// The dataset is untrusted third-party text. Only the SAN move sequence and
// the labeled ply index are parsed; headers, comments, usernames, and every
// other text are discarded and never echoed. SAN move tokens and counts are
// printed (per prompt). No FEN strings are printed.
//
// Env:
//   BRILLIANT_DATASET (required) dataset JSON file.
//   BRILLIANT_CACHE   (optional) cache file; default brilliant-cache.json
//                     beside the dataset. Fills (if any) are written back.
//   STOCKFISH_PATH     only used if a cache fill is needed.

const fs = require('node:fs');
const path = require('node:path');
const { Chess } = require('chess.js');
const core = require('@openchesscoach/core');
const { classifyMove, shouldRecheckMove, normalizeSan } = core;
const { analyzeBatch, shutdown } = require('../src/engine');

const DEPTH = 14;
const VERIFICATION = DEPTH + 4;
const OFFSETS = [-1, 0, 1];
const SAMPLE_GAMES = 12;
const DEDUP_PREFIX_PLIES = 20;
const RANK2_3_GAP_CP = 50;
const ANCHOR = ['e4', 'e5', 'Nc3', 'Nc6', 'Bc4', 'Bc5', 'Qg4', 'g6', 'Qf3', 'Nf6',
  'h3', 'a6', 'Nge2', 'b5', 'Bb3', 'a5', 'a3', 'a4', 'Ba2', 'd6', 'Nxb5', 'Ba6', 'Nxc7+', 'Qxc7'];

// --- untrusted-dataset parsing (same rules as the A9 harness) ---

function extractSanTokens(pgnText) {
  let text = String(pgnText);
  text = text.replace(/^\s*\[[^\r\n]*\]/gm, ' ');
  text = text.replace(/\{[^{}]*\}/g, ' ');
  text = text.replace(/;[^\r\n]*/g, ' ');
  for (let round = 0; round < 12; round += 1) {
    const next = text.replace(/\([^()]*\)/g, ' ');
    if (next === text) break;
    text = next;
  }
  text = text.replace(/\$\d+/g, ' ');
  text = text.replace(/(^|\s)(1-0|0-1|1\/2-1\/2|1\/2-1\/2|\*)(?=\s|$)/g, ' ');
  text = text.replace(/\d+\.{1,3}/g, ' ');
  return text.split(/\s+/).filter(Boolean);
}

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

// --- cache access: hits expected; fills only for missing positions ---

function loadCache(cachePath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    if (parsed && parsed.version === 1 && parsed.entries && typeof parsed.entries === 'object') {
      return new Map(Object.entries(parsed.entries));
    }
  } catch (_error) { /* absent or unreadable */ }
  return new Map();
}

function saveCache(cachePath, entries) {
  const plain = {};
  for (const [key, value] of entries) plain[key] = value;
  const tmp = cachePath + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ version: 1, entries: plain }));
  fs.renameSync(tmp, cachePath);
}

let statFills = 0;
const cacheEntries = new Map();

// Optional persistence for long cache-fill runs (the depth-22 experiment can
// need thousands of uncached depth-14 positions). Without a path the behaviour
// is unchanged: entries live in memory and are written by the caller.
let activeCachePath = null;
let fillsSinceSave = 0;
const FILLS_PER_SAVE = 200;

function setCachePath(cachePath) { activeCachePath = cachePath; }

function fillCount() { return statFills; }

function noteFill() {
  fillsSinceSave += 1;
  if (activeCachePath && fillsSinceSave >= FILLS_PER_SAVE) {
    saveCache(activeCachePath, cacheEntries);
    fillsSinceSave = 0;
  }
}

async function ensureBefore(fen, depth) {
  const key = fen + '|' + depth + '|3';
  if (cacheEntries.has(key)) return cacheEntries.get(key);
  statFills += 1;
  const result = await analyzeBatch(fen, depth, undefined, undefined, 3);
  cacheEntries.set(key, result);
  noteFill();
  return result;
}

async function ensureAfter(fen, depth) {
  const singleKey = fen + '|' + depth + '|1';
  if (cacheEntries.has(singleKey)) return cacheEntries.get(singleKey);
  const wideKey = fen + '|' + depth + '|3';
  if (cacheEntries.has(wideKey)) return cacheEntries.get(wideKey);
  statFills += 1;
  const result = await analyzeBatch(fen, depth, undefined, undefined, 1);
  cacheEntries.set(singleKey, result);
  noteFill();
  return result;
}

// --- position-derived label features (no engine output involved) ---

function labelFeatures(records, plyIndex) {
  const record = records[plyIndex - 1];
  if (!record) return null;
  const capture = record.san.includes('x');
  const check = /[+#]/.test(record.san);
  let attacked = null;
  try {
    const board = new Chess(record.prevFen);
    const move = board.move(record.san);
    if (move) {
      const destination = move.to;
      // Legal opponent replies only: a pinned attacker is masked here.
      attacked = board.moves({ verbose: true }).some((option) => option.to === destination);
    }
  } catch (_error) { attacked = null; }
  return { capture, check, attacked };
}

function sanForUci(fen, uci) {
  if (typeof uci !== 'string' || uci.length < 4) return '-';
  try {
    const board = new Chess(fen);
    const move = board.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      ...(uci.length >= 5 ? { promotion: uci[4] } : {})
    });
    return move ? move.san : '-';
  } catch (_error) { return '-'; }
}

// --- per-game re-derivation from the cache (mirrors review.js exactly) ---

// Replays a SAN list into the record shape the review pipeline uses. Pure chess
// rules, no engine: callers that only need positions (the Lane A selection pass)
// can build them without paying for a full-game depth-14 analysis.
function buildRecords(sans) {
  const board = new Chess();
  const records = [];
  for (const san of sans) {
    const prevFen = board.fen();
    const move = board.move(san);
    if (!move) return null;
    records.push({
      san: move.san,
      uci: move.from + move.to + (move.promotion || ''),
      color: move.color,
      prevFen,
      fen: board.fen()
    });
  }
  return records;
}

async function analyzeGame(index, sans) {
  const records = buildRecords(sans);
  if (!records) return null;
  const before14 = [];
  const after14 = [];
  for (let i = 0; i < records.length; i += 1) {
    before14[i] = await ensureBefore(records[i].prevFen, DEPTH);
    after14[i] = await ensureAfter(records[i].fen, DEPTH);
  }
  const c14 = records.map((record, i) => classifyMove(record, i, records, before14[i], after14[i]));
  const rechecked = new Set();
  for (let i = 0; i < records.length; i += 1) {
    const previousType = i > 0 ? c14[i - 1].type : undefined;
    if (shouldRecheckMove(c14[i]) || ['miss', 'mistake', 'blunder'].includes(previousType)) rechecked.add(i);
  }
  const cFinal = [];
  for (let i = 0; i < records.length; i += 1) {
    if (!rechecked.has(i)) { cFinal[i] = c14[i]; continue; }
    const before18 = await ensureBefore(records[i].prevFen, VERIFICATION);
    const after18 = await ensureAfter(records[i].fen, VERIFICATION);
    cFinal[i] = classifyMove(records[i], i, records, before18, after18);
  }
  return {
    index,
    sans,
    plies: records.length,
    records,
    before14,
    c14,
    cFinal,
    isRechecked: (plyIndex) => rechecked.has(plyIndex - 1)
  };
}

// --- metrics ---

function metrics(games, offset) {
  const result = {
    labeled: 0, skipped: 0, hits14: 0, hitsFinal: 0,
    emitted14: 0, emittedFinal: 0, otherPlies: 0,
    captures: 0, checks: 0, attacked: 0, attackedKnown: 0,
    recheckedLabeled: 0, flips: 0, gains: 0
  };
  for (const game of games) {
    result.emitted14 += game.c14.filter((classification) => classification.type === 'brilliant').length;
    result.emittedFinal += game.cFinal.filter((classification) => classification.type === 'brilliant').length;
    const labeledPly = game.labeledRaw + offset;
    if (!Number.isInteger(labeledPly) || labeledPly < 1 || labeledPly > game.plies) { result.skipped += 1; continue; }
    result.labeled += 1;
    result.otherPlies += game.plies - 1;
    const t14 = game.c14[labeledPly - 1].type;
    const tf = game.cFinal[labeledPly - 1].type;
    if (t14 === 'brilliant') result.hits14 += 1;
    if (tf === 'brilliant') result.hitsFinal += 1;
    if (t14 === 'brilliant' && tf !== 'brilliant') result.flips += 1;
    if (t14 !== 'brilliant' && tf === 'brilliant') result.gains += 1;
    if (game.isRechecked(labeledPly)) result.recheckedLabeled += 1;
    const features = labelFeatures(game.records, labeledPly);
    if (features) {
      if (features.capture) result.captures += 1;
      if (features.check) result.checks += 1;
      if (features.attacked !== null) {
        result.attackedKnown += 1;
        if (features.attacked) result.attacked += 1;
      }
    }
  }
  result.recallFinal = result.labeled ? (100 * result.hitsFinal / result.labeled).toFixed(1) + '%' : 'n/a';
  result.recall14 = result.labeled ? (100 * result.hits14 / result.labeled).toFixed(1) + '%' : 'n/a';
  result.precisionFinal = result.emittedFinal ? (100 * result.hitsFinal / result.emittedFinal).toFixed(1) + '%' : 'n/a';
  result.falsePer1000 = result.otherPlies ? (1000 * (result.emittedFinal - result.hitsFinal) / result.otherPlies).toFixed(2) : 'n/a';
  result.falsePer1000d14 = result.otherPlies ? (1000 * (result.emitted14 - result.hits14) / result.otherPlies).toFixed(2) : 'n/a';
  return result;
}

// --- main ---

async function main() {
  const datasetPath = process.env.BRILLIANT_DATASET;
  if (!datasetPath) { console.error('stop: BRILLIANT_DATASET is not set.'); process.exit(1); }
  if (!fs.existsSync(datasetPath)) { console.error('stop: BRILLIANT_DATASET file not found.'); process.exit(1); }
  const cachePath = process.env.BRILLIANT_CACHE || path.join(path.dirname(path.resolve(datasetPath)), 'brilliant-cache.json');
  for (const [key, value] of loadCache(cachePath)) cacheEntries.set(key, value);

  const raw = JSON.parse(fs.readFileSync(datasetPath, 'utf8'));
  const allGames = Array.isArray(raw) ? raw : [];
  console.log('=== Brilliant alignment audit (cache-driven, no sweeps) ===');
  console.log('dataset: ' + allGames.length + ' games; cache entries: ' + cacheEntries.size);

  // Parse pass (no engine).
  const parsed = [];
  let unparseable = 0;
  for (let index = 0; index < allGames.length; index += 1) {
    const entry = allGames[index];
    const replay = replayTokens(extractSanTokens(entry && entry.pgn));
    if (replay.error) { unparseable += 1; parsed.push(null); continue; }
    parsed.push({ sans: replay.sans, plies: replay.sans.length, rawPly: Number(entry && entry.ply) });
  }
  const zeroBased = parsed.some((info) => info && Number.isInteger(info.rawPly) && info.rawPly === 0);
  let invalidLabel = 0;
  for (const info of parsed) {
    if (!info) continue;
    info.labeledRaw = zeroBased ? info.rawPly + 1 : info.rawPly;
    if (!Number.isInteger(info.labeledRaw) || info.labeledRaw < 1 || info.labeledRaw > info.plies) invalidLabel += 1;
  }
  const rawPlies = parsed.filter(Boolean).map((info) => info.rawPly).filter(Number.isInteger);
  console.log('convention the harness assumed: ' + (zeroBased ? '0-based (+1 applied)' : '1-based')
    + ' (raw ply range ' + Math.min(...rawPlies) + '-' + Math.max(...rawPlies) + ')'
    + '; unparseable: ' + unparseable + ', out-of-range: ' + invalidLabel);

  // Re-derive every game from the cache.
  const games = [];
  for (let index = 0; index < parsed.length; index += 1) {
    const info = parsed[index];
    if (!info) continue;
    const game = await analyzeGame(index, info.sans);
    game.labeledRaw = info.labeledRaw;
    games.push(game);
  }
  console.log('cache fills needed: ' + statFills);

  // Task 1: anchor search.
  console.log('=== ground-truth anchor (published: Nxc7+ at 1-based ply 23) ===');
  const anchorNormalized = ANCHOR.map(normalizeSan);
  const anchorMatches = games.filter((game) => game.plies >= ANCHOR.length
    && anchorNormalized.every((san, i) => normalizeSan(game.sans[i]) === san));
  if (!anchorMatches.length) {
    console.log('anchor game: NOT FOUND');
  } else {
    for (const game of anchorMatches) {
      console.log('anchor game: index ' + game.index + ', dataset ply ' + game.labeledRaw
        + ', san at that ply: ' + game.records[game.labeledRaw - 1].san
        + (game.records[game.labeledRaw - 1].san === 'Nxc7+' ? ' [matches published label]' : ' [DIFFERS from published Nxc7+]'));
    }
  }

  // Task 2: offset metrics + features + sample.
  console.log('=== offset metrics (all games) ===');
  for (const offset of OFFSETS) {
    const result = metrics(games, offset);
    const even = metrics(games.filter((game) => game.index % 2 === 0), offset);
    const odd = metrics(games.filter((game) => game.index % 2 === 1), offset);
    console.log('--- offset ' + (offset > 0 ? '+' : '') + offset + ' ---');
    console.log('labeled: ' + result.labeled + ' (skipped out-of-range: ' + result.skipped + ')');
    console.log('recall final: ' + result.hitsFinal + '/' + result.labeled + ' (' + result.recallFinal + ')');
    console.log('recall depth-14: ' + result.hits14 + '/' + result.labeled + ' (' + result.recall14 + ')');
    console.log('emitted brilliant: final ' + result.emittedFinal + ', depth-14 ' + result.emitted14);
    console.log('precision final: ' + result.hitsFinal + '/' + result.emittedFinal + ' (' + result.precisionFinal + ')');
    console.log('false badges per 1000 other moves: final ' + result.falsePer1000 + ', depth-14 ' + result.falsePer1000d14 + ' (other plies: ' + result.otherPlies + ')');
    console.log('label features: capture ' + result.captures + '/' + result.labeled + ', check ' + result.checks + '/' + result.labeled
      + ', lands-on-opponent-attacked-square ' + result.attacked + '/' + result.attackedKnown + ' known');
    console.log('recheck on labeled ply: ' + result.recheckedLabeled + '; flips ' + result.flips + ', gains ' + result.gains);
    console.log('even part: recall final ' + even.hitsFinal + '/' + even.labeled + ' (' + even.recallFinal + ')'
      + ', d14 ' + even.hits14 + '/' + even.labeled + ' (' + even.recall14 + ')'
      + ', precision ' + even.hitsFinal + '/' + even.emittedFinal + ' (' + even.precisionFinal + ')'
      + ', false/1000 final ' + even.falsePer1000 + ' d14 ' + even.falsePer1000d14);
    console.log('odd part: recall final ' + odd.hitsFinal + '/' + odd.labeled + ' (' + odd.recallFinal + ')'
      + ', d14 ' + odd.hits14 + '/' + odd.labeled + ' (' + odd.recall14 + ')'
      + ', precision ' + odd.hitsFinal + '/' + odd.emittedFinal + ' (' + odd.precisionFinal + ')'
      + ', false/1000 final ' + odd.falsePer1000 + ' d14 ' + odd.falsePer1000d14);
  }

  console.log('=== 12-game sample (dataset ply, offset 0: SAN at ply-1 | ply | ply+1) ===');
  for (const game of games.slice(0, SAMPLE_GAMES)) {
    const lp = game.labeledRaw;
    const before = lp - 1 >= 1 ? game.records[lp - 2].san : '-';
    const at = game.records[lp - 1].san;
    const after = lp + 1 <= game.plies ? game.records[lp].san : '-';
    console.log('game ' + game.index + ' ply ' + lp + ': ' + before + ' | ' + at + ' | ' + after);
  }

  // Task 3: duplicates.
  console.log('=== duplicates ===');
  const fenGroups = new Map();
  const prefixGroups = new Map();
  for (const game of games) {
    const fenKey = game.records[game.labeledRaw - 1].fen.split(' ').slice(0, 4).join(' ');
    if (!fenGroups.has(fenKey)) fenGroups.set(fenKey, []);
    fenGroups.get(fenKey).push(game.index);
    const prefixKey = game.sans.slice(0, DEDUP_PREFIX_PLIES).join(' ');
    if (!prefixGroups.has(prefixKey)) prefixGroups.set(prefixKey, []);
    prefixGroups.get(prefixKey).push(game.index);
  }
  const sizeCounts = (groups) => {
    const counts = new Map();
    for (const members of groups.values()) counts.set(members.length, (counts.get(members.length) || 0) + 1);
    return [...counts.entries()].sort((left, right) => left[0] - right[0]).map(([size, count]) => size + 'x' + count).join(' ');
  };
  console.log('fen-at-labeled-ply groups: ' + fenGroups.size + ' (sizes: ' + sizeCounts(fenGroups) + ')');
  console.log('prefix-20 groups: ' + prefixGroups.size + ' (sizes: ' + sizeCounts(prefixGroups) + ')');
  console.log('multi-member fen groups (member indices + first 10 SANs of the first member):');
  for (const members of [...fenGroups.values()].filter((list) => list.length > 1)) {
    const first = games.find((game) => game.index === members[0]);
    console.log('  [' + members.join(', ') + '] ' + first.sans.slice(0, 10).join(' '));
  }
  const dedupedGames = [...fenGroups.values()].map((members) => games.find((game) => game.index === members[0]));
  console.log('metrics with each fen group counted once:');
  for (const offset of OFFSETS) {
    const dedup = metrics(dedupedGames, offset);
    const even = metrics(dedupedGames.filter((game) => game.index % 2 === 0), offset);
    const odd = metrics(dedupedGames.filter((game) => game.index % 2 === 1), offset);
    console.log('offset ' + (offset > 0 ? '+' : '') + offset + ': labeled ' + dedup.labeled
      + ', recall final ' + dedup.hitsFinal + '/' + dedup.labeled + ' (' + dedup.recallFinal + ')'
      + ', d14 ' + dedup.hits14 + '/' + dedup.labeled + ' (' + dedup.recall14 + ')'
      + ', precision ' + dedup.hitsFinal + '/' + dedup.emittedFinal + ' (' + dedup.precisionFinal + ')'
      + ', false/1000 final ' + dedup.falsePer1000 + ' d14 ' + dedup.falsePer1000d14
      + ' [even ' + even.hitsFinal + '/' + even.labeled + ' final, odd ' + odd.hitsFinal + '/' + odd.labeled + ' final]');
  }

  // Task 5: not-our-top breakdown, per offset (the best offset is chosen in the report).
  for (const offset of OFFSETS) {
    console.log('=== not-our-top labeled moves, offset ' + (offset > 0 ? '+' : '') + offset + ' (depth-14 cache) ===');
    let outside = 0, within50 = 0, beyond50 = 0, notTopCount = 0;
    for (const game of games) {
      const labeledPly = game.labeledRaw + offset;
      if (!Number.isInteger(labeledPly) || labeledPly < 1 || labeledPly > game.plies) continue;
      const record = game.records[labeledPly - 1];
      const before = game.before14[labeledPly - 1];
      if (!before) continue;
      if (record.uci === before.bestMoveUci) continue;
      notTopCount += 1;
      const alternatives = Array.isArray(before.alternatives) ? before.alternatives : [];
      const entry = alternatives.find((alternative) => alternative.bestMoveUci === record.uci);
      const beforeCpWhite = core.normalizeScoreToWhite(before, record.prevFen);
      const beforePlayerCp = record.color === 'w' ? beforeCpWhite : -beforeCpWhite;
      let rank = 'outside top 3';
      let gapCp = 'n/a';
      if (entry) {
        rank = 'rank ' + (entry.rank || '?');
        const gap = beforePlayerCp - entry.rawCp;
        gapCp = gap.toFixed(1);
        if (Math.abs(gap) <= RANK2_3_GAP_CP) within50 += 1; else beyond50 += 1;
      } else {
        outside += 1;
      }
      console.log('game ' + game.index + ': labeled ' + record.san + ', engine top ' + sanForUci(record.prevFen, before.bestMoveUci)
        + ', ' + rank + ', gap ' + gapCp + 'cp');
    }
    console.log('groups: rank 2-3 within ' + RANK2_3_GAP_CP + 'cp: ' + within50
      + '; rank 2-3 beyond ' + RANK2_3_GAP_CP + 'cp: ' + beyond50
      + '; outside top 3: ' + outside + '; total not-top: ' + notTopCount);
  }

  if (statFills > 0) saveCache(cachePath, cacheEntries);
  console.log('=== done (cache fills: ' + statFills + ') ===');
}

if (require.main === module) {
  main().then(() => { shutdown(); }, (error) => {
    console.error('audit failed: ' + String(error && error.message ? error.message : error).split('\n')[0].slice(0, 100));
    shutdown();
    process.exit(1);
  });
} else {
  // Library use (Track A follow-ups): cache access, per-game re-derivation,
  // and position-derived features, unchanged from the standalone audit run.
  module.exports = {
    extractSanTokens, replayTokens, loadCache, saveCache,
    ensureBefore, ensureAfter, buildRecords, analyzeGame, labelFeatures, sanForUci,
    cacheEntries, fillCount, setCachePath, DEPTH, VERIFICATION
  };
}
