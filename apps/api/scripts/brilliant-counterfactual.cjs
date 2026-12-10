#!/usr/bin/env node
'use strict';

// Brilliant miss analysis (Track A, prompt A11, steps 1, 3 and 5). Measure only.
//
// 1. Reconciles the A9 final-view reasons table ("not our top move" 33)
//    against the A10 depth-14 cache table (34) directly from the cache.
// 3. Counterfactual final-view classifications under relaxed brilliant gates,
//    from cached evaluations only (no engine time; no threshold is tuned or
//    changed in production). The variant classifier mirrors classifyMove with
//    a parameterized brilliant gate; every other rule is verbatim production.
// 5. Cheap candidate features (a capture, or the moved piece lands on a
//    square the opponent attacks) on labeled plies and on all plies.
//
// The dataset is untrusted third-party text. Only the SAN move sequence and
// the labeled ply index are parsed; SAN tokens and counts are printed; no
// FENs, PGN text, headers, usernames, or comments are ever printed.
//
// Env:
//   BRILLIANT_DATASET (required) dataset JSON file.
//   BRILLIANT_CACHE   (optional) cache file; default brilliant-cache.json
//                     beside the dataset. Fills (if any) are written back;
//                     the expected fill count for this script is zero.

const fs = require('node:fs');
const path = require('node:path');
const core = require('@openchesscoach/core');
const audit = require('./brilliant-audit.cjs');
const bench = require('./bench-brilliant.cjs');

const T = core.CLASSIFICATION_THRESHOLDS;
const MAX_CLASSIFICATION_CPL = 1000;
const DEPTH = audit.DEPTH;
const VERIFICATION = audit.VERIFICATION;

// Counterfactual variants. topMode: 'strict' is the production top-move
// requirement (played move == engine best); 'rank3' relaxes it to MultiPV
// rank <= 3; 'within50' relaxes it to a mover-perspective centipawn loss
// <= 50 against the final-view evaluations. winBar overrides the brilliant
// win% floor (production 0.70). Nothing else changes.
const VARIANTS = [
  { id: 'a', label: 'current rules', topMode: 'strict' },
  { id: 'b', label: 'top: MultiPV rank<=3', topMode: 'rank3' },
  { id: 'c', label: 'top: within 50cp', topMode: 'within50' },
  { id: 'd60', label: 'win% bar 0.60', topMode: 'strict', winBar: 0.60 },
  { id: 'd50', label: 'win% bar 0.50', topMode: 'strict', winBar: 0.50 },
  { id: 'b+d60', label: 'rank<=3 + win% 0.60', topMode: 'rank3', winBar: 0.60 },
  { id: 'b+d50', label: 'rank<=3 + win% 0.50', topMode: 'rank3', winBar: 0.50 },
  { id: 'c+d60', label: 'within 50cp + win% 0.60', topMode: 'within50', winBar: 0.60 },
  { id: 'c+d50', label: 'within 50cp + win% 0.50', topMode: 'within50', winBar: 0.50 }
];

// Self-check: the strict variant must reproduce the A10 audit exactly.
const EXPECTED = { recallFinal: 10, emittedFinal: 44, evenHits: 6, evenEmitted: 23, oddHits: 4, oddEmitted: 21 };

// Intermediate classification values, verbatim from chess-core's classifyMove
// (exported helpers only; production classes stay authoritative).
function viewFactsMirror(record, records, index, before, after) {
  const beforeCp = core.normalizeScoreToWhite(before, record.prevFen);
  const afterCp = core.normalizeScoreToWhite(after, record.fen);
  const winBefore = core.expectedScore(beforeCp, record.color);
  const winAfter = core.expectedScore(afterCp, record.color);
  const beforePlayerCp = record.color === 'w' ? beforeCp : -beforeCp;
  const afterPlayerCp = record.color === 'w' ? afterCp : -afterCp;
  const centipawnLoss = Math.min(MAX_CLASSIFICATION_CPL, Math.max(0, beforePlayerCp - afterPlayerCp));
  const top = record.uci === before.bestMoveUci;
  const book = core.isBookMove(records, index, centipawnLoss);
  const critical = Math.abs(beforeCp) >= T.criticalPositionCp || Math.abs(afterCp) >= T.criticalPositionCp
    || Boolean(record.captured) || /[x+#]/.test(record.san || '');
  const alternatives = Array.isArray(before.alternatives) ? before.alternatives : [];
  const alternativeGaps = alternatives
    .filter((alternative) => alternative.bestMoveUci && alternative.bestMoveUci !== before.bestMoveUci && Number.isFinite(alternative.rawCp))
    .map((alternative) => Math.max(0, beforePlayerCp - (record.color === 'w' ? alternative.rawCp : -alternative.rawCp)));
  let legalMoveCount = null;
  try { legalMoveCount = new (require('chess.js').Chess)(record.prevFen).moves().length; } catch (_error) { /* invalid fen */ }
  const neededPvCount = legalMoveCount === null ? 3 : Math.min(3, legalMoveCount);
  const completeAlternativeSet = alternatives.length >= neededPvCount && alternativeGaps.length >= Math.max(0, neededPvCount - 1);
  const onlyMove = top && centipawnLoss === 0
    && (legalMoveCount === 1 || completeAlternativeSet && alternativeGaps.every((gap) => gap >= T.onlyMoveAlternativeGapCp));
  const miss = !top && winBefore >= T.missWinPercentBefore && winAfter < T.missWinPercentAfter;
  const rankAtMost3 = top
    || alternatives.some((alternative) => alternative.bestMoveUci === record.uci
      && Number(alternative.rank) >= 1 && Number(alternative.rank) <= 3);
  const within50 = top || centipawnLoss <= 50;
  const sacrificed = bench.materialSacrificedMirror(record, after, T.brilliant.minimumSacrificeCp);
  const difficultBest = top && critical && centipawnLoss <= T.goodCentipawnLoss && completeAlternativeSet
    && Math.min(...alternativeGaps) >= T.greatAlternativeGapCp && !onlyMove;
  const winningSwing = beforePlayerCp >= T.blunderWinningPositionCp && afterPlayerCp <= T.blunderAfterMoveCp;
  return { winBefore, winAfter, centipawnLoss, top, book, onlyMove, miss, rankAtMost3, within50, sacrificed, difficultBest, winningSwing };
}

// The production chain with a parameterized brilliant gate. Miss, book,
// only-move, great, best, and the loss ladder are verbatim production rules.
function variantType(facts, variant) {
  if (facts.book) return 'book';
  if (facts.onlyMove) return 'only-move';
  if (facts.miss) return 'miss';
  const winBar = variant.winBar === undefined ? T.brilliant.minWinPercentAfter : variant.winBar;
  const variantTop = variant.topMode === 'rank3' ? facts.rankAtMost3
    : variant.topMode === 'within50' ? facts.within50 : facts.top;
  if (variantTop && facts.winAfter >= winBar && facts.sacrificed) return 'brilliant';
  if (facts.difficultBest) return 'great';
  if (facts.top) return 'best';
  if (facts.winningSwing || facts.centipawnLoss > T.mistakeCentipawnLoss) return 'blunder';
  if (facts.centipawnLoss > T.inaccuracyCentipawnLoss) return 'mistake';
  if (facts.centipawnLoss > T.goodCentipawnLoss) return 'inaccuracy';
  if (facts.centipawnLoss > T.excellentCentipawnLoss) return 'good';
  return 'excellent';
}

function partMetrics(games, variantId) {
  const result = { labeled: 0, hits: 0, emitted: 0, otherPlies: 0 };
  for (const game of games) {
    const types = game.variantTypes[variantId];
    for (let i = 0; i < game.plies; i += 1) {
      if (types[i] === 'brilliant') result.emitted += 1;
      if (i + 1 === game.labeledRaw) {
        result.labeled += 1;
        if (types[i] === 'brilliant') result.hits += 1;
      } else {
        result.otherPlies += 1;
      }
    }
  }
  return result;
}

function rate(part, field) {
  const unreliable = field === 'false' ? part.emitted - part.hits < 5 : part.hits < 5;
  const mark = unreliable ? '*' : '';
  if (field === 'recall') return part.labeled ? part.hits + '/' + part.labeled + ' (' + (100 * part.hits / part.labeled).toFixed(1) + '%)' + mark : 'n/a';
  if (field === 'precision') return part.emitted ? part.hits + '/' + part.emitted + ' (' + (100 * part.hits / part.emitted).toFixed(1) + '%)' + mark : 'n/a';
  return part.otherPlies ? ((1000 * (part.emitted - part.hits) / part.otherPlies).toFixed(2)) + mark : 'n/a';
}

async function main() {
  const datasetPath = process.env.BRILLIANT_DATASET;
  if (!datasetPath) { console.error('stop: BRILLIANT_DATASET is not set.'); process.exit(1); }
  if (!fs.existsSync(datasetPath)) { console.error('stop: BRILLIANT_DATASET file not found.'); process.exit(1); }
  const cachePath = process.env.BRILLIANT_CACHE || path.join(path.dirname(path.resolve(datasetPath)), 'brilliant-cache.json');
  for (const [key, value] of audit.loadCache(cachePath)) audit.cacheEntries.set(key, value);

  const raw = JSON.parse(fs.readFileSync(datasetPath, 'utf8'));
  const allGames = Array.isArray(raw) ? raw : [];
  console.log('=== Brilliant miss analysis (cache-driven, no tuning) ===');
  console.log('dataset: ' + allGames.length + ' games; cache entries: ' + audit.cacheEntries.size);

  const parsed = [];
  let unparseable = 0;
  for (let index = 0; index < allGames.length; index += 1) {
    const entry = allGames[index];
    const replay = audit.replayTokens(audit.extractSanTokens(entry && entry.pgn));
    if (replay.error) { unparseable += 1; parsed.push(null); continue; }
    parsed.push({ sans: replay.sans, plies: replay.sans.length, rawPly: Number(entry && entry.ply) });
  }
  const zeroBased = parsed.some((info) => info && Number.isInteger(info.rawPly) && info.rawPly === 0);
  for (const info of parsed) {
    if (!info) continue;
    info.labeledRaw = zeroBased ? info.rawPly + 1 : info.rawPly;
  }
  console.log('unparseable games: ' + unparseable + '; ply convention: ' + (zeroBased ? '0-based (+1 applied)' : '1-based'));

  const games = [];
  for (let index = 0; index < parsed.length; index += 1) {
    const info = parsed[index];
    if (!info) continue;
    const game = await audit.analyzeGame(index, info.sans);
    game.labeledRaw = info.labeledRaw;
    game.d14Facts = [];
    game.finalFacts = [];
    for (let i = 0; i < game.plies; i += 1) {
      const record = game.records[i];
      const after14 = await audit.ensureAfter(record.fen, DEPTH);
      game.d14Facts[i] = viewFactsMirror(record, game.records, i, game.before14[i], after14);
      let beforeFinal;
      let afterFinal;
      if (game.isRechecked(i + 1)) {
        beforeFinal = await audit.ensureBefore(record.prevFen, VERIFICATION);
        afterFinal = await audit.ensureAfter(record.fen, VERIFICATION);
      } else {
        beforeFinal = game.before14[i];
        afterFinal = after14;
      }
      game.finalFacts[i] = viewFactsMirror(record, game.records, i, beforeFinal, afterFinal);
    }
    game.variantTypes = {};
    for (const variant of VARIANTS) {
      game.variantTypes[variant.id] = game.finalFacts.map((facts) => variantType(facts, variant));
    }
    games.push(game);
    console.log('game ' + index + ' derived (plies=' + game.plies + ')');
  }
  console.log('cache fills needed: ' + audit.fillCount() + ' (expected 0)');
  if (audit.fillCount() > 0) audit.saveCache(cachePath, audit.cacheEntries);

  // --- 1. Reconcile the A9 "33" (final view) against the A10 "34" (depth 14) ---
  console.log('=== 33-vs-34 reconciliation ===');
  const d14NotTop = [];
  const finalNotTopMisses = [];
  const d14NotTopFinalHits = [];
  const d14NotTopFinalTop = [];
  let d14ViewNotTopReasons = 0;
  for (const game of games) {
    const lp = game.labeledRaw;
    const record = game.records[lp - 1];
    const d14F = game.d14Facts[lp - 1];
    const fF = game.finalFacts[lp - 1];
    const c14 = game.c14[lp - 1].type;
    const cFinal = game.cFinal[lp - 1].type;
    if (!d14F.top) {
      d14NotTop.push(game.index);
      if (cFinal === 'brilliant') d14NotTopFinalHits.push(game.index);
      if (fF.top) d14NotTopFinalTop.push(game.index);
    }
    if (c14 !== 'brilliant' && !d14F.book && !d14F.onlyMove && !d14F.top) d14ViewNotTopReasons += 1;
    if (cFinal !== 'brilliant' && !fF.book && !fF.onlyMove && !fF.top) finalNotTopMisses.push(game.index);
  }
  console.log('depth-14 not-top labeled plies (A10 table): ' + d14NotTop.length
    + ' (A9 depth-14 view reason count: ' + d14ViewNotTopReasons + ')');
  console.log('final-view "not our top move" misses (A9 table): ' + finalNotTopMisses.length);
  const flipPlies = [];
  for (const game of games) {
    const lp = game.labeledRaw;
    if (game.c14[lp - 1].type === 'brilliant' && game.cFinal[lp - 1].type !== 'brilliant') {
      flipPlies.push({ game: game.index, ply: lp, san: game.records[lp - 1].san, finalTop: game.finalFacts[lp - 1].top });
    }
  }
  console.log('recheck flips (depth-14 brilliant -> final miss): ' + flipPlies.length
    + '; of those, not-top in the final view: ' + flipPlies.filter((p) => !p.finalTop).length
    + ' (the A9 priority rule files these under recheck flip, not not-top)');
  console.log('d14-not-top plies that are final hits: ' + JSON.stringify(d14NotTopFinalHits)
    + '; that became top in the final view: ' + JSON.stringify(d14NotTopFinalTop));
  for (const game of games) {
    if (!d14NotTop.includes(game.index) || !d14NotTopFinalTop.includes(game.index)) continue;
    const lp = game.labeledRaw;
    console.log('divergence: game ' + game.index + ', labeled ply ' + lp + ' (' + game.records[lp - 1].san + ')'
      + ', class14 ' + game.c14[lp - 1].type + ' -> class_final ' + game.cFinal[lp - 1].type
      + ' (the labeled move became the engine top in the final view, so the miss re-attributes past "not our top move")');

  }

  // --- 3. Counterfactual metrics ---
  console.log('=== counterfactual final-view metrics (recall / precision / false badges per 1000 other plies) ===');
  console.log('cells marked * have fewer than 5 hits and are unreliable');
  for (const variant of VARIANTS) {
    const pooled = partMetrics(games, variant.id);
    const even = partMetrics(games.filter((game) => game.index % 2 === 0), variant.id);
    const odd = partMetrics(games.filter((game) => game.index % 2 === 1), variant.id);
    console.log('--- variant ' + variant.id + ': ' + variant.label + ' ---');
    console.log('pooled: recall ' + rate(pooled, 'recall')
      + ', precision ' + rate(pooled, 'precision')
      + ', false/1000 ' + rate(pooled, 'false')
      + ' (emitted ' + pooled.emitted + ', other plies ' + pooled.otherPlies + ')');
    console.log('even:   recall ' + rate(even, 'recall')
      + ', precision ' + rate(even, 'precision')
      + ', false/1000 ' + rate(even, 'false')
      + ' (emitted ' + even.emitted + ', other plies ' + even.otherPlies + ')');
    console.log('odd:    recall ' + rate(odd, 'recall')
      + ', precision ' + rate(odd, 'precision')
      + ', false/1000 ' + rate(odd, 'false')
      + ' (emitted ' + odd.emitted + ', other plies ' + odd.otherPlies + ')');
  }

  // Self-check: strict variant must equal the A10 audit production numbers.
  const strict = partMetrics(games, 'a');
  const strictEven = partMetrics(games.filter((game) => game.index % 2 === 0), 'a');
  const strictOdd = partMetrics(games.filter((game) => game.index % 2 === 1), 'a');
  const match = strict.hits === EXPECTED.recallFinal && strict.emitted === EXPECTED.emittedFinal
    && strictEven.hits === EXPECTED.evenHits && strictEven.emitted === EXPECTED.evenEmitted
    && strictOdd.hits === EXPECTED.oddHits && strictOdd.emitted === EXPECTED.oddEmitted;
  console.log('self-check (strict variant vs A10 audit): ' + (match
    ? 'MATCH (recall ' + strict.hits + '/100, emitted ' + strict.emitted
      + ', even ' + strictEven.hits + '/' + strictEven.emitted + ', odd ' + strictOdd.hits + '/' + strictOdd.emitted + ')'
    : 'MISMATCH (got recall ' + strict.hits + '/100, emitted ' + strict.emitted
      + ', even ' + strictEven.hits + '/' + strictEven.emitted + ', odd ' + strictOdd.hits + '/' + strictOdd.emitted + ')'));

  // --- 5. Cheap candidate features ---
  console.log('=== cheap candidate features (capture or lands on an opponent-attacked square) ===');
  let labeledCapture = 0, labeledCheck = 0, labeledAttacked = 0, labeledUnion = 0, labeledKnown = 0;
  let allPlies = 0, allUnion = 0, allCapture = 0, allAttacked = 0, allKnown = 0;
  for (const game of games) {
    for (let ply = 1; ply <= game.plies; ply += 1) {
      const features = audit.labelFeatures(game.records, ply);
      if (!features) continue;
      const union = features.capture || (features.attacked === true);
      allPlies += 1;
      if (features.capture) allCapture += 1;
      if (features.attacked !== null) { allKnown += 1; if (features.attacked) allAttacked += 1; }
      if (union) allUnion += 1;
      if (ply === game.labeledRaw) {
        if (features.capture) labeledCapture += 1;
        if (features.check) labeledCheck += 1;
        if (features.attacked !== null) { labeledKnown += 1; if (features.attacked) labeledAttacked += 1; }
        if (union) labeledUnion += 1;
      }
    }
  }
  console.log('labeled plies: capture ' + labeledCapture + '/100, check ' + labeledCheck + '/100'
    + ', attacked-square ' + labeledAttacked + '/' + labeledKnown + ' known, union ' + labeledUnion + '/100');
  console.log('all plies: ' + allPlies + '; capture ' + allCapture + ' (' + (100 * allCapture / allPlies).toFixed(1) + '%)'
    + ', attacked-square ' + allAttacked + '/' + allKnown + ' known'
    + ', union ' + allUnion + ' (' + (100 * allUnion / allPlies).toFixed(1) + '% of all plies'
    + ' = the load a deepening step starting from these features would add)');

  console.log('=== done (cache fills: ' + audit.fillCount() + ') ===');
}

if (require.main === module) {
  main().then(() => { process.exit(0); }, (error) => {
    console.error('analysis failed: ' + String(error && error.message ? error.message : error).split('\n')[0].slice(0, 100));
    process.exit(1);
  });
} else {
  module.exports = { VARIANTS, viewFactsMirror, variantType };
}
