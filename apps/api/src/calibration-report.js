'use strict';

// Pure comparison logic for the accuracy-calibration harness
// (`npm run calibrate`, apps/api/scripts/calibrate.cjs). This module owns the
// reference-file schema (documented next to the data in
// packages/chess-core/test/fixtures/accuracy-reference.schema.md), the
// tolerance rules, and the report objects; it never touches the engine, the
// network, or any file other than the reference JSON the caller names. That
// keeps every comparison decision unit-testable without Stockfish.
//
// Perspective conventions: reference values are per side as reported by the
// source site; "documented" accuracy is computed from the mover's perspective
// (White-oriented centipawn scores are sign-flipped for Black) exactly as the
// accuracy module in packages/chess-core/src/accuracy.js requires.

const fs = require('node:fs');
const path = require('node:path');
const { gameAccuracy, winPercent } = require('@openchesscoach/core/src/accuracy');
const { winDropLabelForRecord } = require('./win-drop-classifier');

const REFERENCE_CLASSES = Object.freeze([
  'brilliant', 'great', 'book', 'best', 'excellent', 'good',
  'inaccuracy', 'mistake', 'miss', 'blunder'
]);
const MISSING_PGN_MARKER = 'MISSING';
const ACCURACY_TOLERANCE = 5;
const RATING_TOLERANCE = 250;
const CLASS_DIFFERENCE_TOLERANCE = 1;
// Protected datasets (AGENTS.md): the harness must never resolve a fixture
// PGN inside chess-core's data directory, and absolute paths are rejected
// outright, which also rules out anything outside the repository.
const PROTECTED_PGN_PREFIXES = Object.freeze(['packages/chess-core/data']);

class CalibrationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CalibrationError';
  }
}

function finiteNumber(value) {
  // Number(null) and Number('') are 0, which would silently turn a missing
  // reference value into a fake one; only real numbers count.
  if (value === null || value === undefined || typeof value === 'boolean' || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function validateSide(side, sideName, entryId) {
  const where = `entry "${entryId}" side "${sideName}"`;
  if (!side || typeof side !== 'object' || Array.isArray(side)) {
    throw new CalibrationError(`${where}: sides.${sideName} must be an object`);
  }
  const accuracy = side.accuracy ?? null;
  if (accuracy != null && (typeof accuracy !== 'number' || accuracy < 0 || accuracy > 100)) {
    throw new CalibrationError(`${where}: accuracy must be a number from 0 to 100 or null`);
  }
  const estimatedGameRating = side.estimatedGameRating ?? null;
  if (estimatedGameRating != null
    && (typeof estimatedGameRating !== 'number' || !Number.isFinite(estimatedGameRating) || estimatedGameRating <= 0)) {
    throw new CalibrationError(`${where}: estimatedGameRating must be a positive number or null`);
  }
  const player = side.player ?? null;
  if (player != null && typeof player !== 'string') {
    throw new CalibrationError(`${where}: player must be a string or null`);
  }
  const playerRating = side.playerRating ?? null;
  if (playerRating != null && (typeof playerRating !== 'number' || !Number.isFinite(playerRating) || playerRating <= 0)) {
    throw new CalibrationError(`${where}: playerRating must be a positive number or null`);
  }
  const rawCounts = side.counts ?? {};
  if (typeof rawCounts !== 'object' || Array.isArray(rawCounts)) {
    throw new CalibrationError(`${where}: counts must be an object`);
  }
  for (const [key, value] of Object.entries(rawCounts)) {
    if (!REFERENCE_CLASSES.includes(key)) {
      throw new CalibrationError(`${where}: unknown classification "${key}" in counts (known: ${REFERENCE_CLASSES.join(', ')})`);
    }
    if (!Number.isInteger(value) || value < 0) {
      throw new CalibrationError(`${where}: count for "${key}" must be a non-negative integer`);
    }
  }
  const counts = {};
  for (const className of REFERENCE_CLASSES) counts[className] = Number(rawCounts[className] ?? 0);
  // Optional Lichess reference block (all fields nullable; an absent block is null).
  const rawLichess = side.lichess ?? null;
  let lichess = null;
  if (rawLichess != null) {
    if (typeof rawLichess !== 'object' || Array.isArray(rawLichess)) {
      throw new CalibrationError(`${where}: lichess must be an object or null`);
    }
    lichess = { inaccuracies: null, mistakes: null, blunders: null, acpl: null, accuracy: null, openingAccuracy: null, middlegameAccuracy: null, endgameAccuracy: null };
    for (const field of ['inaccuracies', 'mistakes', 'blunders']) {
      const value = rawLichess[field] ?? null;
      if (value != null && (!Number.isInteger(value) || value < 0)) {
        throw new CalibrationError(`${where}: lichess.${field} must be a non-negative integer or null`);
      }
      lichess[field] = value;
    }
    const acpl = rawLichess.acpl ?? null;
    if (acpl != null && (typeof acpl !== 'number' || !Number.isFinite(acpl) || acpl < 0)) {
      throw new CalibrationError(`${where}: lichess.acpl must be a non-negative number or null`);
    }
    lichess.acpl = acpl;
    for (const field of ['accuracy', 'openingAccuracy', 'middlegameAccuracy', 'endgameAccuracy']) {
      const value = rawLichess[field] ?? null;
      if (value != null && (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100)) {
        throw new CalibrationError(`${where}: lichess.${field} must be a number from 0 to 100 or null`);
      }
      lichess[field] = value;
    }
  }
  return {
    player,
    playerRating,
    accuracy,
    estimatedGameRating,
    counts,
    lichess,
    referenceMoves: REFERENCE_CLASSES.reduce((sum, className) => sum + counts[className], 0)
  };
}

function validateEntry(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    throw new CalibrationError('every reference entry must be an object');
  }
  const id = String(entry.id ?? '').trim();
  if (!id) throw new CalibrationError('every reference entry needs a non-empty id');
  const pgnPath = entry.pgnPath ?? null;
  if (pgnPath != null && typeof pgnPath !== 'string') {
    throw new CalibrationError(`entry "${id}": pgnPath must be a string or null`);
  }
  const source = String(entry.source ?? '').trim();
  if (!source) throw new CalibrationError(`entry "${id}": source is required (where the reference numbers come from)`);
  if (!entry.sides || typeof entry.sides !== 'object' || Array.isArray(entry.sides)) {
    throw new CalibrationError(`entry "${id}": sides must be an object with "w" and "b"`);
  }
  return {
    id,
    pgnPath: typeof pgnPath === 'string' ? pgnPath.trim() : null,
    source,
    sides: {
      w: validateSide(entry.sides.w, 'w', id),
      b: validateSide(entry.sides.b, 'b', id)
    }
  };
}

// Validate an already-parsed reference document. Exposed separately from
// loadReferenceFile so tests can feed in-memory documents.
function validateReferenceDocument(document) {
  if (!document || typeof document !== 'object' || Array.isArray(document)) {
    throw new CalibrationError('the accuracy reference file must contain a JSON object');
  }
  const version = Number(document.version);
  if (!Number.isInteger(version) || version < 1) {
    throw new CalibrationError('the accuracy reference file needs an integer "version" >= 1');
  }
  if (!Array.isArray(document.entries)) {
    throw new CalibrationError('the accuracy reference file needs an "entries" array');
  }
  const entries = document.entries.map(validateEntry);
  const seen = new Set();
  for (const entry of entries) {
    if (seen.has(entry.id)) throw new CalibrationError(`duplicate reference entry id "${entry.id}"`);
    seen.add(entry.id);
  }
  return Object.freeze({ version, entries: Object.freeze(entries) });
}

function loadReferenceFile(filePath) {
  let raw;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    throw new CalibrationError(`cannot read the accuracy reference file at ${filePath}: ${error.message}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new CalibrationError(`the accuracy reference file at ${filePath} is not valid JSON: ${error.message}`);
  }
  return validateReferenceDocument(parsed);
}

// Availability of an entry's PGN. `MISSING` (or null/empty) means the PGN has
// not been exported yet; a relative path whose file is absent is reported the
// same way so the harness can say so and move on. Absolute paths, paths that
// escape the repository, and protected dataset paths are hard errors: the
// harness must stay local-first and must never read protected data.
function resolvePgnPath(entry, repoRoot) {
  const raw = entry.pgnPath;
  if (raw == null || raw === '') {
    return { status: 'missing', reason: 'pgnPath is empty - export the PGN, then set pgnPath to its repository-relative path' };
  }
  if (raw === MISSING_PGN_MARKER) {
    return { status: 'missing', reason: `pgnPath is ${MISSING_PGN_MARKER} - the PGN has not been exported yet` };
  }
  if (path.isAbsolute(raw)) {
    throw new CalibrationError(`entry "${entry.id}": pgnPath must be repository-relative, not absolute`);
  }
  const absolutePath = path.resolve(repoRoot, raw);
  const relativePath = path.relative(repoRoot, absolutePath);
  if (relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
    throw new CalibrationError(`entry "${entry.id}": pgnPath must stay inside the repository`);
  }
  const normalized = relativePath.split(path.sep).join('/');
  if (PROTECTED_PGN_PREFIXES.some((prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`))) {
    throw new CalibrationError(`entry "${entry.id}": pgnPath points into a protected dataset (${normalized}) which the harness must never read`);
  }
  if (!fs.existsSync(absolutePath)) {
    return { status: 'missing', reason: `PGN file not found at ${normalized}`, relativePath: normalized };
  }
  return { status: 'ready', relativePath: normalized, absolutePath };
}

// Lichess-style ("documented") side accuracy from review records: flip the
// White-oriented centipawn scores into the mover's perspective, convert to
// Win%, and score the side's whole move list with the documented module
// (packages/chess-core/src/accuracy.js). Book moves are included, matching
// the default the app's own summaries use, so both printed accuracies cover
// the same moves.
function documentedSideAccuracy(records, color) {
  const sign = color === 'w' ? 1 : -1;
  const moves = (Array.isArray(records) ? records : [])
    .filter((record) => record && record.color === color
      && Number.isFinite(Number(record.classification?.beforeCp))
      && Number.isFinite(Number(record.classification?.afterCp)))
    .map((record) => ({
      winBefore: winPercent(sign * Number(record.classification.beforeCp)),
      winAfter: winPercent(sign * Number(record.classification.afterCp))
    }));
  return gameAccuracy(moves);
}

// Classification counts for one side, straight from review records, book moves
// included. Types outside the reference class list (today: "only-move") are
// collected separately so the report can show them without inventing a
// chess.com equivalent for them.
function countClassifications(records, color) {
  const counts = {};
  for (const className of REFERENCE_CLASSES) counts[className] = 0;
  const extra = {};
  let moves = 0;
  for (const record of Array.isArray(records) ? records : []) {
    if (!record || record.color !== color) continue;
    moves += 1;
    const type = record.classification?.type;
    if (typeof type !== 'string') continue;
    if (REFERENCE_CLASSES.includes(type)) counts[type] += 1;
    else extra[type] = (extra[type] || 0) + 1;
  }
  return { counts, extra, moves };
}

function absoluteError(ours, reference) {
  return ours != null && reference != null ? Math.abs(ours - reference) : null;
}

function withinTolerance(error, tolerance) {
  return error != null ? error <= tolerance : null;
}

// Compare one reviewed game against its reference entry. `review` is the
// reviewGame() result (summaries + records); every metric that lacks a
// reference value stays null and prints as "n/a" rather than being faked.
function compareEntry(review, entry) {
  const sides = {};
  for (const color of ['w', 'b']) {
    const summary = review?.summaries?.[color] || {};
    const reference = entry.sides[color];
    const currentAccuracy = finiteNumber(summary.accuracy);
    const documentedAccuracy = finiteNumber(documentedSideAccuracy(review?.records, color));
    const referenceAccuracy = finiteNumber(reference.accuracy);
    const currentError = absoluteError(currentAccuracy, referenceAccuracy);
    const documentedError = absoluteError(documentedAccuracy, referenceAccuracy);

    const ourRating = finiteNumber(summary.gameRating);
    const referenceRating = finiteNumber(reference.estimatedGameRating);
    const ratingError = absoluteError(ourRating, referenceRating);

    const counted = countClassifications(review?.records, color);
    const winDrop = { inaccuracy: 0, mistake: 0, blunder: 0, none: 0 };
    for (const record of Array.isArray(review?.records) ? review.records : []) {
      if (record && record.color === color) winDrop[winDropLabelForRecord(record, color)] += 1;
    }
    const rows = REFERENCE_CLASSES.map((className) => {
      const ours = counted.counts[className];
      const referenceCount = reference.counts[className];
      const diff = ours - referenceCount;
      return {
        name: className,
        ours,
        reference: referenceCount,
        diff,
        offByMoreThanOne: Math.abs(diff) > CLASS_DIFFERENCE_TOLERANCE
      };
    });

    sides[color] = {
      color,
      player: reference.player,
      accuracy: {
        current: currentAccuracy,
        documented: documentedAccuracy,
        reference: referenceAccuracy,
        currentError,
        documentedError,
        currentWithinTolerance: withinTolerance(currentError, ACCURACY_TOLERANCE),
        documentedWithinTolerance: withinTolerance(documentedError, ACCURACY_TOLERANCE)
      },
      rating: {
        ours: ourRating,
        reference: referenceRating,
        error: ratingError,
        withinTolerance: withinTolerance(ratingError, RATING_TOLERANCE)
      },
      classifications: {
        rows,
        classesOffByMoreThanOne: rows.filter((row) => row.offByMoreThanOne).length,
        extraOurs: counted.extra,
        ourMoves: counted.moves,
        referenceMoves: reference.referenceMoves,
        moveCountMatches: counted.moves === reference.referenceMoves
      },
      winDrop
    };
  }
  return { id: entry.id, source: entry.source, sides };
}

function mean(values) {
  const list = values.filter((value) => Number.isFinite(value));
  return list.length ? list.reduce((sum, value) => sum + value, 0) / list.length : null;
}

// Aggregate compared entries into the summary table numbers. Sides without a
// reference value are excluded from that metric's aggregates (and counted
// separately) so the averages stay honest.
function summarizeReports(reports) {
  const sideReports = reports.flatMap((report) => ['w', 'b'].map((color) => report.sides[color]));
  const withReferenceAccuracy = sideReports.filter((side) => side.accuracy.reference != null);
  const withReferenceRating = sideReports.filter((side) => side.rating.reference != null);
  const countTrue = (sides, flag) => sides.filter((side) => flag(side) === true).length;
  return {
    entriesCompared: reports.length,
    sidesCompared: sideReports.length,
    accuracy: {
      compared: withReferenceAccuracy.length,
      meanCurrentError: mean(withReferenceAccuracy.map((side) => side.accuracy.currentError)),
      meanDocumentedError: mean(withReferenceAccuracy.map((side) => side.accuracy.documentedError)),
      currentWithinTolerance: countTrue(withReferenceAccuracy, (side) => side.accuracy.currentWithinTolerance),
      documentedWithinTolerance: countTrue(withReferenceAccuracy, (side) => side.accuracy.documentedWithinTolerance)
    },
    rating: {
      compared: withReferenceRating.length,
      meanError: mean(withReferenceRating.map((side) => side.rating.error)),
      withinTolerance: countTrue(withReferenceRating, (side) => side.rating.withinTolerance)
    },
    classifications: {
      classesOffByMoreThanOne: sideReports.reduce((sum, side) => sum + side.classifications.classesOffByMoreThanOne, 0),
      moveCountMismatches: sideReports.filter((side) => !side.classifications.moveCountMatches).length
    }
  };
}

module.exports = {
  ACCURACY_TOLERANCE,
  CLASS_DIFFERENCE_TOLERANCE,
  MISSING_PGN_MARKER,
  RATING_TOLERANCE,
  REFERENCE_CLASSES,
  CalibrationError,
  compareEntry,
  countClassifications,
  documentedSideAccuracy,
  loadReferenceFile,
  resolvePgnPath,
  summarizeReports,
  validateReferenceDocument
};
