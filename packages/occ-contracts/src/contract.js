'use strict';

// Versioned, dependency-free shapes shared by every OpenChessCoach workstream.
//
// These validators are the integration surface: the data store (workstream C)
// produces game summaries, analytics (B) consumes them, the reviewer (A) serves
// them, the coaching engine (E) reads reviewed records, and the evaluation
// harness (D) reads observation exports. A shape change is a contract change
// and requires a CONTRACT_VERSION bump.
//
// Deliberate limits: validators check *structure* and enum membership, not
// chess truth. They never decide whether a classification is correct and never
// merge or reinterpret another method's labels.

const CONTRACT_VERSION = '1.0.0';

// Keep in sync with classifyMove() in @openchesscoach/core. "miss" is an OCC
// label with no standard NAG; "book" means the move matched the local book.
const CLASSIFICATION_TYPES = Object.freeze([
  'book',
  'brilliant',
  'great',
  'only-move',
  'best',
  'excellent',
  'good',
  'inaccuracy',
  'mistake',
  'blunder',
  'miss'
]);

const GAME_RESULTS = Object.freeze(['1-0', '0-1', '1/2-1/2', '*']);

// How an observation relates to the engine analysis that produced OCC labels.
// The evaluation harness must never collapse these levels into each other.
const INDEPENDENCE_LEVELS = Object.freeze([
  'independent',
  'shared-engine',
  'derived-from-occ',
  'unknown'
]);

const TIME_CONTROL_CATEGORIES = Object.freeze([
  'bullet',
  'blitz',
  'rapid',
  'classical',
  'correspondence',
  'unknown'
]);

const GAME_ID_PATTERN = /^[a-f0-9]{16,64}$/;
const UCI_PATTERN = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

class ContractError extends TypeError {
  constructor(target, errors) {
    const list = Array.isArray(errors) ? errors : [String(errors)];
    super(`Invalid ${target}: ${list.join('; ')}`);
    this.name = 'ContractError';
    this.target = target;
    this.errors = list;
  }
}

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;
const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);

function validateGameSummary(game, { requireProvenance = false } = {}) {
  const errors = [];
  if (!isPlainObject(game)) return { ok: false, errors: ['game must be an object'] };

  if (!isNonEmptyString(game.id) || !GAME_ID_PATTERN.test(game.id)) errors.push('id must be a 16-64 char lowercase hex digest');
  if (!isPlainObject(game.headers)) errors.push('headers must be an object');
  if (!Array.isArray(game.moves) || game.moves.length < 1) errors.push('moves must be a non-empty array');
  else if (game.moves.some((move) => !isNonEmptyString(move))) errors.push('every move must be a non-empty SAN string');
  if (!GAME_RESULTS.includes(game.result)) errors.push(`result must be one of ${GAME_RESULTS.join(', ')}`);
  if (game.playerColor !== null && game.playerColor !== undefined && !['w', 'b'].includes(game.playerColor)) {
    errors.push('playerColor must be null, "w", or "b"');
  }
  if (game.playedAt !== null && game.playedAt !== undefined && !(typeof game.playedAt === 'string' && DATE_PATTERN.test(game.playedAt))) {
    errors.push('playedAt must be null or YYYY-MM-DD');
  }
  if (!isPlainObject(game.timeControl)) errors.push('timeControl must be an object');
  else if (!TIME_CONTROL_CATEGORIES.includes(game.timeControl.category)) {
    errors.push(`timeControl.category must be one of ${TIME_CONTROL_CATEGORIES.join(', ')}`);
  }
  if (game.plyCount !== undefined && !Number.isInteger(game.plyCount)) errors.push('plyCount must be an integer');

  if (requireProvenance) {
    const provenance = game.provenance;
    if (!isPlainObject(provenance)) errors.push('provenance is required');
    else {
      for (const field of ['snapshotId', 'sourceLabel', 'sourceDigest', 'ingestedAt']) {
        if (!isNonEmptyString(provenance[field])) errors.push(`provenance.${field} is required`);
      }
      if (isNonEmptyString(provenance.ingestedAt) && Number.isNaN(Date.parse(provenance.ingestedAt))) {
        errors.push('provenance.ingestedAt must be an ISO timestamp');
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

function validateReviewPayload(payload) {
  const errors = [];
  if (!isPlainObject(payload)) return { ok: false, errors: ['payload must be an object'] };
  if (!isPlainObject(payload.headers)) errors.push('headers must be an object');
  if (!isNonEmptyString(payload.finalFen)) errors.push('finalFen is required');
  if (!Array.isArray(payload.records) || payload.records.length === 0) {
    errors.push('records must be a non-empty array');
    return { ok: false, errors };
  }

  const seenPlies = new Set();
  payload.records.forEach((record, index) => {
    const at = `records[${index}]`;
    if (!isPlainObject(record)) { errors.push(`${at} must be an object`); return; }
    if (!Number.isInteger(record.ply) || record.ply < 0) errors.push(`${at}.ply must be a non-negative integer`);
    else if (seenPlies.has(record.ply)) errors.push(`${at}.ply is duplicated`);
    else seenPlies.add(record.ply);
    if (!Number.isInteger(record.moveNumber) || record.moveNumber < 1) errors.push(`${at}.moveNumber must be a positive integer`);
    if (!['w', 'b'].includes(record.color)) errors.push(`${at}.color must be "w" or "b"`);
    if (!isNonEmptyString(record.san)) errors.push(`${at}.san is required`);
    if (typeof record.uci !== 'string' || !UCI_PATTERN.test(record.uci)) errors.push(`${at}.uci must be a UCI move`);
    const classification = record.classification;
    if (!isPlainObject(classification)) { errors.push(`${at}.classification is required`); return; }
    if (!CLASSIFICATION_TYPES.includes(classification.type)) {
      errors.push(`${at}.classification.type must be one of ${CLASSIFICATION_TYPES.join(', ')}`);
    }
    if (!isFiniteNumber(classification.centipawnLoss) || classification.centipawnLoss < 0) {
      errors.push(`${at}.classification.centipawnLoss must be a non-negative number`);
    }
    // White-oriented engine scores, per the project's score-perspective rule.
    if (!isFiniteNumber(classification.beforeCp) || !isFiniteNumber(classification.afterCp)) {
      errors.push(`${at}.classification.beforeCp and afterCp must be finite White-oriented centipawns`);
    }
  });

  for (const color of ['w', 'b']) {
    const summary = payload.summaries?.[color];
    if (!isPlainObject(summary)) errors.push(`summaries.${color} is required`);
    else if (!isFiniteNumber(summary.accuracy) || summary.accuracy < 0 || summary.accuracy > 100) {
      errors.push(`summaries.${color}.accuracy must be 0..100`);
    }
  }
  if (payload.analysisSettings !== undefined) {
    if (!isPlainObject(payload.analysisSettings)) errors.push('analysisSettings must be an object');
    else if (payload.analysisSettings.depth !== undefined && !Number.isInteger(payload.analysisSettings.depth)) {
      errors.push('analysisSettings.depth must be an integer');
    }
  }

  return { ok: errors.length === 0, errors };
}

function validateSnapshotManifest(manifest) {
  const errors = [];
  if (!isPlainObject(manifest)) return { ok: false, errors: ['manifest must be an object'] };
  if (manifest.schemaVersion !== 1) errors.push('schemaVersion must be 1');
  if (manifest.immutable !== true) errors.push('immutable must be true: snapshots are never rewritten');
  if (!isNonEmptyString(manifest.snapshotId)) errors.push('snapshotId is required');
  if (isNonEmptyString(manifest.createdAt) && Number.isNaN(Date.parse(manifest.createdAt))) {
    errors.push('createdAt must be an ISO timestamp');
  } else if (!isNonEmptyString(manifest.createdAt)) errors.push('createdAt is required');
  if (!Number.isInteger(manifest.gameCount) || manifest.gameCount < 0) errors.push('gameCount must be a non-negative integer');
  if (!Array.isArray(manifest.games)) errors.push('games must be an array');
  else {
    if (manifest.games.length !== manifest.gameCount) errors.push('gameCount must match games.length');
    manifest.games.forEach((entry, index) => {
      const at = `games[${index}]`;
      if (!isPlainObject(entry)) { errors.push(`${at} must be an object`); return; }
      if (!isNonEmptyString(entry.id) || !GAME_ID_PATTERN.test(entry.id)) errors.push(`${at}.id must be a game id`);
      if (!isNonEmptyString(entry.sourceFile)) errors.push(`${at}.sourceFile is required`);
      if (!isNonEmptyString(entry.digest)) errors.push(`${at}.digest is required`);
      if (!Number.isInteger(entry.plyCount) || entry.plyCount < 1) errors.push(`${at}.plyCount must be positive`);
    });
  }
  if (!isPlainObject(manifest.source)) errors.push('source is required');
  else {
    if (!isNonEmptyString(manifest.source.label)) errors.push('source.label is required');
    if (!isNonEmptyString(manifest.source.digest)) errors.push('source.digest is required');
    if (!Number.isInteger(manifest.source.fileCount) || manifest.source.fileCount < 0) {
      errors.push('source.fileCount must be a non-negative integer');
    }
  }
  if (!Array.isArray(manifest.rejected)) errors.push('rejected must be an array of rejection summaries');
  return { ok: errors.length === 0, errors };
}

function validateObservation(observation) {
  const errors = [];
  if (!isPlainObject(observation)) return { ok: false, errors: ['observation must be an object'] };
  if (!isNonEmptyString(observation.observationId)) errors.push('observationId is required');
  if (!isNonEmptyString(observation.gameId)) errors.push('gameId is required');
  if (!Number.isInteger(observation.ply) || observation.ply < 0) errors.push('ply must be a non-negative integer');
  if (!isNonEmptyString(observation.fen)) errors.push('fen is required');
  if (!isNonEmptyString(observation.sourceMethod)) errors.push('sourceMethod is required');
  if (!isNonEmptyString(observation.methodVersion)) errors.push('methodVersion is required');
  if (!isNonEmptyString(observation.label)) errors.push('label is required');
  if (!INDEPENDENCE_LEVELS.includes(observation.independence)) {
    errors.push(`independence must be one of ${INDEPENDENCE_LEVELS.join(', ')}`);
  }
  if (!isPlainObject(observation.provenance)) errors.push('provenance is required');
  else {
    if (!isNonEmptyString(observation.provenance.generatedBy)) errors.push('provenance.generatedBy is required');
    if (!isNonEmptyString(observation.provenance.exportedAt)) errors.push('provenance.exportedAt is required');
    else if (Number.isNaN(Date.parse(observation.provenance.exportedAt))) errors.push('provenance.exportedAt must be an ISO timestamp');
  }
  if (observation.confidence !== undefined && observation.confidence !== null) {
    if (!isFiniteNumber(observation.confidence) || observation.confidence < 0 || observation.confidence > 1) {
      errors.push('confidence must be null or 0..1');
    }
  }
  return { ok: errors.length === 0, errors };
}

function validateAnalyticsReport(report) {
  const errors = [];
  if (!isPlainObject(report)) return { ok: false, errors: ['report must be an object'] };
  if (report.contractVersion !== CONTRACT_VERSION) errors.push(`contractVersion must be ${CONTRACT_VERSION}`);
  if (!isPlainObject(report.player)) errors.push('player is required');
  if (!isPlainObject(report.totals)) errors.push('totals is required');
  if (!Array.isArray(report.timeControls)) errors.push('timeControls must be an array');
  if (!isPlainObject(report.openings)) errors.push('openings is required');
  if (!isPlainObject(report.trends)) errors.push('trends is required');
  else if (!['improving', 'declining', 'stable', 'insufficient-data'].includes(report.trends.direction)) {
    errors.push('trends.direction must be improving, declining, stable, or insufficient-data');
  }
  if (!Array.isArray(report.limitations)) errors.push('limitations must be an array');
  return { ok: errors.length === 0, errors };
}

const VALIDATORS = Object.freeze({
  gameSummary: validateGameSummary,
  reviewPayload: validateReviewPayload,
  snapshotManifest: validateSnapshotManifest,
  observation: validateObservation,
  analyticsReport: validateAnalyticsReport
});

// Throws ContractError instead of returning a result, for writers that must not
// persist an invalid object.
function assertContract(target, value, options) {
  const validator = VALIDATORS[target];
  if (!validator) throw new ContractError(target, [`unknown contract target "${target}"`]);
  const result = validator(value, options);
  if (!result.ok) throw new ContractError(target, result.errors);
  return value;
}

module.exports = {
  CLASSIFICATION_TYPES,
  CONTRACT_VERSION,
  ContractError,
  GAME_ID_PATTERN,
  GAME_RESULTS,
  INDEPENDENCE_LEVELS,
  TIME_CONTROL_CATEGORIES,
  UCI_PATTERN,
  VALIDATORS,
  assertContract,
  isNonEmptyString,
  isPlainObject,
  validateAnalyticsReport,
  validateGameSummary,
  validateObservation,
  validateReviewPayload,
  validateSnapshotManifest
};
