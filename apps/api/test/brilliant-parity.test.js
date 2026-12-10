'use strict';

// Track A, prompt A11: parity between the benchmark harness's sacrifice-test
// mirror (apps/api/scripts/bench-brilliant.cjs) and the production brilliant
// decision in chess-core. The production function
// materialSacrificedThroughBestReply is private, so the production verdict is
// observed through the exported classifyMove: whenever the chain reaches the
// brilliant branch (top move by construction, miss impossible for a top move,
// win% bar met, and no book/only-move precedence mask), the returned type is
// 'brilliant' exactly when the production sacrifice test passes. The mirror and
// that observed verdict must agree on every cached position where the branch
// is reachable; masked or sub-bar positions are counted and skipped because
// production cannot express a sacrifice verdict there. No production code is
// edited. Skips cleanly when BRILLIANT_CACHE is unset (or the file is absent).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { Chess } = require('chess.js');
const core = require('@openchesscoach/core');
const { materialSacrificedMirror } = require('../scripts/bench-brilliant.cjs');

const T = core.CLASSIFICATION_THRESHOLDS;
const MAX_CLASSIFICATION_CPL = 1000;

function resolveCachePath() {
  const datasetPath = process.env.BRILLIANT_DATASET;
  return process.env.BRILLIANT_CACHE
    || (datasetPath ? path.join(path.dirname(path.resolve(datasetPath)), 'brilliant-cache.json') : null);
}

function playTopMove(fen, uci) {
  if (typeof uci !== 'string' || uci.length < 4 || uci === '(none)') return null;
  let board;
  try { board = new Chess(fen); } catch (_error) { return null; }
  let move;
  try {
    move = board.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), ...(uci.length >= 5 ? { promotion: uci[4] } : {}) });
  } catch (_error) { return null; }
  if (!move) return null;
  return { board, move };
}

test('sacrifice-test mirror matches the production brilliant decision over every cached position', (t) => {
  const cachePath = resolveCachePath();
  if (!process.env.BRILLIANT_CACHE) {
    t.skip('BRILLIANT_CACHE is not set');
    return;
  }
  if (!cachePath || !fs.existsSync(cachePath)) {
    t.skip('BRILLIANT_CACHE does not point at an existing file');
    return;
  }
  const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
  const entries = (parsed && parsed.version === 1 && parsed.entries) || {};
  const keys = Object.keys(entries);

  let compared = 0;
  let skippedNoPlayableMove = 0;
  let skippedNoAfter = 0;
  let skippedWinBar = 0;
  let skippedMasked = 0;
  const failures = [];

  for (let entryIndex = 0; entryIndex < keys.length; entryIndex += 1) {
    const key = keys[entryIndex];
    const parts = key.split('|');
    const fen = parts.slice(0, parts.length - 2).join('|');
    const depth = parts[parts.length - 2];
    const multiPv = parts[parts.length - 1];
    const before = entries[key];
    const played = playTopMove(fen, before && before.bestMoveUci);
    if (!played) { skippedNoPlayableMove += 1; continue; }
    const afterFen = played.board.fen();
    const after = entries[afterFen + '|' + depth + '|1'] || entries[afterFen + '|' + depth + '|' + multiPv];
    if (!after) { skippedNoAfter += 1; continue; }

    const record = {
      prevFen: fen,
      fen: afterFen,
      color: played.move.color,
      uci: before.bestMoveUci,
      san: played.move.san
    };
    const beforeCp = core.normalizeScoreToWhite(before, record.prevFen);
    const afterCp = core.normalizeScoreToWhite(after, record.fen);
    const winAfter = core.expectedScore(afterCp, record.color);
    const beforePlayerCp = record.color === 'w' ? beforeCp : -beforeCp;
    const afterPlayerCp = record.color === 'w' ? afterCp : -afterCp;
    const centipawnLoss = Math.min(MAX_CLASSIFICATION_CPL, Math.max(0, beforePlayerCp - afterPlayerCp));

    const winBefore = core.expectedScore(beforeCp, record.color);
    if (!(winAfter >= T.brilliant.minWinPercentAfter)) { skippedWinBar += 1; continue; }
    if (winBefore > T.brilliant.maxWinPercentBefore) { skippedMasked += 1; continue; }

    const book = core.isBookMove([record], 0, centipawnLoss);
    const alternatives = Array.isArray(before.alternatives) ? before.alternatives : [];
    const alternativeGaps = alternatives
      .filter((alternative) => alternative.bestMoveUci && alternative.bestMoveUci !== before.bestMoveUci && Number.isFinite(alternative.rawCp))
      .map((alternative) => Math.max(0, beforePlayerCp - (record.color === 'w' ? alternative.rawCp : -alternative.rawCp)));
    let legalMoveCount = null;
    try { legalMoveCount = new Chess(record.prevFen).moves().length; } catch (_error) { /* unparseable */ }
    const neededPvCount = legalMoveCount === null ? 3 : Math.min(3, legalMoveCount);
    const completeAlternativeSet = alternatives.length >= neededPvCount && alternativeGaps.length >= Math.max(0, neededPvCount - 1);
    const onlyMoveMask = centipawnLoss <= T.stability.onlyMoveCentipawnTolerance
      && (legalMoveCount === 1 || completeAlternativeSet && alternativeGaps.every((gap) => gap >= T.onlyMoveAlternativeGapCp));
    // The soundness gate needs at least two MultiPV lines; positions without
    // them are not reachable by the production Brilliant branch either.
    if (alternatives.filter((alternative) => alternative.bestMoveUci && Number.isFinite(alternative.rawCp)).length < T.brilliant.minMultiPvLines) {
      skippedMasked += 1; continue;
    }
    if (book || onlyMoveMask) { skippedMasked += 1; continue; }

    const productionBrilliant = core.classifyMove(record, 0, [record], before, after).type === 'brilliant';
    const mirrorSacrificed = materialSacrificedMirror(record, after, T.brilliant.minimumSacrificeCp);
    compared += 1;
    if (mirrorSacrificed !== productionBrilliant) {
      failures.push({ entryIndex, depth, multiPv, mirrorSacrificed, productionBrilliant });
    }
  }

  console.log('[brilliant-parity] cache entries: ' + keys.length
    + '; compared: ' + compared
    + '; skipped no playable move: ' + skippedNoPlayableMove
    + '; no after evaluation: ' + skippedNoAfter
    + '; win% below brilliant bar: ' + skippedWinBar
    + '; book/only-move precedence mask: ' + skippedMasked
    + '; disagreements: ' + failures.length);
  assert.strictEqual(failures.length, 0,
    'mirror and production brilliant decision disagreed on ' + failures.length
    + ' cached position(s); first at entry index ' + (failures[0] ? failures[0].entryIndex : 'n/a')
    + ' (see A11 track log; positions are identified by index, not FEN)');
});
