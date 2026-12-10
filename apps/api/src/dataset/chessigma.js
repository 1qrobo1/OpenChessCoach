// Normalization for Phase 6A Chessigma module observations.
//
// The collector stores ONE immutable JSON file per independent review. Those
// files are the authoritative evidence; this module never edits them and never
// invents a value. It only:
//
//   * validates the structural contract (observation id, game identity, ply
//     count, per-ply alignment),
//   * copies the observed fields into an explicit, typed shape,
//   * keeps every observation separate, and
//   * derives a *comparison* between observations without writing a consensus
//     label anywhere.
//
// Two observation methods exist and must never be conflated:
//   MODULE-OBSERVATION-v1  — the review module response (this collection).
//   PERSISTED-METRICS-v1   — a stored game_metrics row (not produced here).
//
// Nulls mean "the source had no value". Nothing is imputed: a missing mate
// distance stays null rather than becoming 0, and a missing classification
// keeps the ply visible while marking the observation incomplete.
'use strict';

const crypto = require('node:crypto');

const SNAPSHOT_SCHEMA = 'occ-collected-snapshot/1';
const GAME_SCHEMA = 'occ-collected-game/1';
const OBSERVATION_SCHEMA = 'occ-collected-observation/1';
const OBSERVATION_METHODS = Object.freeze(['MODULE-OBSERVATION-v1', 'PERSISTED-METRICS-v1']);
const DEFAULT_TARGET_OBSERVATIONS = 3;

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

// Stable application identity: a hash of the dataset id and the PGN hash the
// collector recorded. It does not depend on arrival order, file names, or the
// Chessigma game id (which is absent for blocked games).
function stableGameId(datasetId, pgnSha256) {
  if (!datasetId || !pgnSha256) return null;
  return `occ-${sha256(`${datasetId}\u0000${pgnSha256}`).slice(0, 24)}`;
}

function finiteOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

function integerOrNull(value) {
  const number = finiteOrNull(value);
  return number === null ? null : Math.trunc(number);
}

function stringOrNull(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function objectOrNull(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

// Top engine lines, kept in the order Chessigma supplied them. `pv` is
// truncated only because the UI never needs a 13-move principal variation to
// show the alternative move; the rank order is preserved.
function normalizeTopMoves(topMoves, pvLimit = 6) {
  if (!Array.isArray(topMoves)) return null;
  return topMoves.map((line) => ({
    uci: stringOrNull(line?.move_uci ?? line?.uci ?? line?.move),
    eval: finiteOrNull(line?.eval),
    mate: finiteOrNull(line?.mate),
    pv: Array.isArray(line?.pv) ? line.pv.slice(0, pvLimit).map(String) : null
  }));
}

function normalizePly(raw, index) {
  // Phase 6A stores `ply` 0-based and `ply1` 1-based. The dataset uses 1-based
  // plies everywhere (including move numbers and comparison keys).
  const zeroBased = integerOrNull(raw?.ply);
  const ply = integerOrNull(raw?.ply1) ?? (zeroBased === null ? index + 1 : zeroBased + 1);
  return {
    ply,
    color: raw?.color === 'black' || raw?.color === 'b' ? 'b' : raw?.color === 'white' || raw?.color === 'w' ? 'w' : null,
    san: stringOrNull(raw?.san),
    uci: stringOrNull(raw?.uci),
    fenBefore: stringOrNull(raw?.fenBefore),
    classification: stringOrNull(raw?.classification),
    accuracy: finiteOrNull(raw?.accuracy),
    evalBefore: finiteOrNull(raw?.evalBefore),
    evalAfter: finiteOrNull(raw?.evalAfter),
    cpl: finiteOrNull(raw?.cpl),
    bestMove: stringOrNull(raw?.bestMove),
    mateBefore: integerOrNull(raw?.mateBefore),
    mateAfter: integerOrNull(raw?.mateAfter),
    winPctBefore: finiteOrNull(raw?.winPctBefore),
    winPctAfter: finiteOrNull(raw?.winPctAfter),
    winPctLoss: finiteOrNull(raw?.winPctLoss),
    topMoves: normalizeTopMoves(raw?.topMoves),
    clock: finiteOrNull(raw?.clock),
    moveTime: finiteOrNull(raw?.moveTime),
    isCapture: typeof raw?.isCapture === 'boolean' ? raw.isCapture : null,
    isCheck: typeof raw?.isCheck === 'boolean' ? raw.isCheck : null,
    legalMoveCount: integerOrNull(raw?.legalMoveCount)
  };
}

// Per-colour accuracy/ACPL as Chessigma reported it. These numbers are copied,
// not recomputed, and stay null when the panel was absent.
function normalizeReviewSummaries(raw) {
  const byColor = objectOrNull(raw?.reviewCapture?.byColor);
  const summaries = {};
  for (const color of ['white', 'black']) {
    const report = objectOrNull(byColor?.[color]);
    summaries[color] = {
      accuracy: finiteOrNull(report?.accuracy?.precision),
      acpl: finiteOrNull(report?.acpl?.overall),
      estimatedElo: integerOrNull(report?.accuracy?.estimated_elo),
      hasBrilliant: typeof report?.classification?.has_brilliant === 'boolean' ? report.classification.has_brilliant : null,
      label: stringOrNull(report?.classification?.label)
    };
  }
  return byColor ? summaries : null;
}

function normalizeCoverage(raw) {
  const coverage = objectOrNull(raw);
  if (!coverage) return null;
  return {
    plies: integerOrNull(coverage.plies),
    classified: integerOrNull(coverage.classified),
    withSan: integerOrNull(coverage.withSan),
    withUci: integerOrNull(coverage.withUci),
    withFen: integerOrNull(coverage.withFen),
    withAccuracy: integerOrNull(coverage.withAccuracy),
    withEvalBefore: integerOrNull(coverage.withEvalBefore),
    withMateBefore: integerOrNull(coverage.withMateBefore),
    withWdlBefore: integerOrNull(coverage.withWdlBefore),
    withTopMoves: integerOrNull(coverage.withTopMoves),
    missingClassifications: integerOrNull(coverage.missingClassifications)
  };
}

/**
 * Validate and normalize one stored observation.
 *
 * Rejection is reserved for observations that cannot be trusted structurally
 * (wrong kind, synthetic, wrong method, ply-count/alignment failure). An
 * observation that is merely incomplete is returned with `complete: false` so
 * partial data stays visible instead of disappearing.
 *
 * @param {object} raw parsed observation JSON
 * @param {{datasetId?: string, gameKey?: string, targetObservations?: number}} [options]
 */
function normalizeObservation(raw, options = {}) {
  const errors = [];
  const warnings = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['observation is not an object'], warnings, observation: null };
  }
  if (raw.kind !== 'chessigma-module-observation') errors.push(`unexpected kind: ${String(raw.kind)}`);
  if (raw.synthetic === true) errors.push('synthetic observations are not accepted');
  if (!OBSERVATION_METHODS.includes(raw.method)) errors.push(`unknown observation method: ${String(raw.method)}`);

  const observationId = stringOrNull(raw.observationId);
  if (!observationId) errors.push('observationId is missing');
  const datasetId = stringOrNull(raw.datasetId) || stringOrNull(options.datasetId);
  if (!datasetId) errors.push('datasetId is missing');
  const gameKey = stringOrNull(raw.gameKey) || stringOrNull(options.gameKey);
  if (!gameKey) errors.push('gameKey is missing');

  const game = objectOrNull(raw.game) || {};
  const totalPlies = integerOrNull(game.totalPlies);
  const rawPlies = Array.isArray(raw.plies) ? raw.plies : null;
  if (!rawPlies) {
    errors.push('plies array is missing');
  } else if (totalPlies !== null && rawPlies.length !== totalPlies) {
    errors.push(`ply count ${rawPlies.length} does not match totalPlies ${totalPlies}`);
  }

  const plies = [];
  let invalidPlies = 0;
  for (let index = 0; index < (rawPlies ? rawPlies.length : 0); index += 1) {
    const ply = normalizePly(rawPlies[index], index);
    if (!ply.san || !ply.fenBefore || ply.ply !== index + 1) invalidPlies += 1;
    plies.push(ply);
  }
  if (invalidPlies) errors.push(`${invalidPlies} plies are missing SAN/FEN or are out of sequence`);

  const missingClassifications = plies.filter((ply) => !ply.classification).length;
  if (missingClassifications) warnings.push(`${missingClassifications} plies have no classification`);

  const checks = Array.isArray(raw.checks) ? raw.checks : [];
  const checksPassed = checks.filter((check) => check && check.pass === true).length;
  const checksTotal = checks.length;
  const checksOk = checksTotal === 0 ? true : checksPassed === checksTotal;

  const complete = raw.complete === true
    && raw.status === 'complete'
    && checksOk
    && missingClassifications === 0
    && errors.length === 0;

  if (errors.length) {
    return { ok: false, errors, warnings, observation: null };
  }

  const review = objectOrNull(raw.review) || {};
  const capture = objectOrNull(raw.capture) || {};
  const observation = {
    schema: OBSERVATION_SCHEMA,
    observationId,
    datasetId,
    gameKey,
    observationNumber: integerOrNull(raw.observationNumber),
    method: raw.method,
    observationType: stringOrNull(raw.observationType) || 'module',
    status: stringOrNull(raw.status),
    complete,
    validated: checksOk && invalidPlies === 0,
    createdAt: stringOrNull(raw.createdAt),
    importedAt: stringOrNull(raw.importedAt),
    capturedAt: stringOrNull(raw.capturedAt) || stringOrNull(capture.start),
    reviewId: stringOrNull(review.id),
    reviewLabel: stringOrNull(review.label),
    captureSha256: stringOrNull(capture.sha256),
    checksPassed,
    checksTotal,
    coverage: normalizeCoverage(raw.coverage),
    limitations: Array.isArray(raw.limitations) ? raw.limitations.map(String) : [],
    reviewSummaries: normalizeReviewSummaries(raw),
    gameAnalysis: objectOrNull(raw.gameAnalysis) ? { ...raw.gameAnalysis } : null,
    pgnSha256: stringOrNull(game.pgnSha256),
    totalPlies: totalPlies ?? plies.length,
    missingClassifications,
    warnings,
    moves: plies
  };
  return { ok: true, errors, warnings, observation };
}

/**
 * Assemble one game from its independent observations.
 *
 * `complete` requires the full target number of observations, every one of
 * them complete and validated. Anything below that is a partial game with a
 * human-readable reason; it is never presented as complete.
 */
function buildGameRecord({ datasetId, gameKey, observations, targetObservations = DEFAULT_TARGET_OBSERVATIONS, pgnFile = null, pgnSha256 = null }) {
  const sorted = [...observations].sort((a, b) =>
    (a.observationNumber ?? Number.MAX_SAFE_INTEGER) - (b.observationNumber ?? Number.MAX_SAFE_INTEGER)
    || String(a.observationId).localeCompare(String(b.observationId)));
  const first = sorted[0] || null;
  const analysis = first?.gameAnalysis || {};
  const pgnHashes = new Set(sorted.map((observation) => observation.pgnSha256).filter(Boolean));
  if (pgnHashes.size > 1) {
    throw new Error(`${gameKey}: observations disagree on the PGN hash (${[...pgnHashes].join(', ')})`);
  }
  const hash = pgnSha256 || [...pgnHashes][0] || null;
  const completeObservations = sorted.filter((observation) => observation.complete).length;
  const complete = sorted.length >= targetObservations && completeObservations === sorted.length;
  let partialReason = null;
  if (!complete) {
    if (!sorted.length) partialReason = 'no valid observations';
    else if (sorted.length < targetObservations) partialReason = `${sorted.length} of ${targetObservations} observations`;
    else partialReason = `${sorted.length - completeObservations} observation(s) incomplete`;
  }
  return {
    schema: GAME_SCHEMA,
    datasetId,
    gameKey,
    gameId: stableGameId(datasetId, hash),
    pgnSha256: hash,
    pgnFile,
    chessigmaGameId: stringOrNull(first?.gameAnalysis?.gameId),
    white: stringOrNull(analysis.white),
    black: stringOrNull(analysis.black),
    result: stringOrNull(analysis.result),
    date: stringOrNull(analysis.date),
    event: stringOrNull(analysis.event),
    eco: stringOrNull(analysis.eco),
    timeControl: stringOrNull(analysis.timeControl),
    termination: stringOrNull(analysis.termination),
    whiteElo: integerOrNull(analysis.whiteElo),
    blackElo: integerOrNull(analysis.blackElo),
    totalPlies: integerOrNull(analysis.moveCount) ?? first?.totalPlies ?? (sorted[0]?.moves?.length ?? 0),
    complete,
    observationCount: sorted.length,
    completeObservationCount: completeObservations,
    targetObservations,
    partialReason,
    observations: sorted
  };
}

/**
 * Per-ply comparison across observations.
 *
 * This is a *view*, not a merge: each cell is the label one observation gave
 * that ply, and `stable` only reports whether they agreed. No consensus label
 * is produced or stored.
 */
function compareObservations(observations, totalPlies) {
  const plies = Math.max(0, Number(totalPlies) || 0);
  const rows = [];
  for (let ply = 1; ply <= plies; ply += 1) {
    const cells = observations.map((observation) => {
      const move = (observation.moves || []).find((candidate) => candidate.ply === ply);
      return move
        ? {
            observationId: observation.observationId,
            method: observation.method,
            classification: move.classification,
            evalBefore: move.evalBefore,
            evalAfter: move.evalAfter,
            cpl: move.cpl,
            bestMove: move.bestMove,
            winPctLoss: move.winPctLoss
          }
        : {
            observationId: observation.observationId,
            method: observation.method,
            classification: null,
            evalBefore: null,
            evalAfter: null,
            cpl: null,
            bestMove: null,
            winPctLoss: null,
            missing: true
          };
    });
    const present = cells.filter((cell) => !cell.missing);
    const labels = [...new Set(present.map((cell) => cell.classification).filter(Boolean))];
    rows.push({
      ply,
      san: present[0] ? (observations.find((observation) => observation.observationId === present[0].observationId)?.moves || []).find((move) => move.ply === ply)?.san ?? null : null,
      byObservation: cells,
      covered: present.length,
      stable: present.length > 1 && labels.length <= 1,
      distinctClassifications: labels.sort()
    });
  }
  return rows;
}

module.exports = {
  DEFAULT_TARGET_OBSERVATIONS,
  GAME_SCHEMA,
  OBSERVATION_METHODS,
  OBSERVATION_SCHEMA,
  SNAPSHOT_SCHEMA,
  buildGameRecord,
  compareObservations,
  normalizeObservation,
  sha256,
  stableGameId
};
