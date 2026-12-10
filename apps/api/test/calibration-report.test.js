const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { gameAccuracy, winPercent } = require('@openchesscoach/core/src/accuracy');
const {
  ACCURACY_TOLERANCE,
  MISSING_PGN_MARKER,
  CalibrationError,
  compareEntry,
  countClassifications,
  documentedSideAccuracy,
  loadReferenceFile,
  resolvePgnPath,
  summarizeReports,
  validateReferenceDocument
} = require('../src/calibration-report');

const REFERENCE_PATH = path.resolve(__dirname, '..', '..', '..', 'packages', 'chess-core', 'test', 'fixtures', 'accuracy-reference.json');

function baseSide() {
  return { accuracy: 80, estimatedGameRating: 1500, counts: {} };
}

function baseDocument() {
  return {
    version: 1,
    entries: [{
      id: 'a',
      pgnPath: 'MISSING',
      source: 'chess.com',
      sides: { w: baseSide(), b: baseSide() }
    }]
  };
}

test('the checked-in reference file validates and carries the seeded chess.com entry', () => {
  const reference = loadReferenceFile(REFERENCE_PATH);
  assert.equal(reference.version, 1);
  assert.equal(reference.entries.length, 2);
  const entry = reference.entries[0];
  assert.equal(entry.id, 'sample-user-vs-relaxps');
  assert.equal(entry.pgnPath, MISSING_PGN_MARKER);
  assert.equal(entry.source, 'chess.com');
  assert.equal(entry.sides.w.player, 'sample-user');
  assert.equal(entry.sides.w.playerRating, 1210);
  assert.equal(entry.sides.w.accuracy, 87.7);
  assert.equal(entry.sides.w.estimatedGameRating, 1850);
  assert.deepEqual(entry.sides.w.counts, {
    brilliant: 1, great: 0, book: 4, best: 11, excellent: 4,
    good: 1, inaccuracy: 1, mistake: 0, miss: 0, blunder: 1
  });
  assert.equal(entry.sides.w.referenceMoves, 23);
  assert.equal(entry.sides.b.player, 'RelaxPs');
  assert.equal(entry.sides.b.playerRating, 1129);
  assert.equal(entry.sides.b.accuracy, 69.3);
  assert.equal(entry.sides.b.estimatedGameRating, 1100);
  assert.deepEqual(entry.sides.b.counts, {
    brilliant: 0, great: 0, book: 3, best: 5, excellent: 1,
    good: 6, inaccuracy: 2, mistake: 3, miss: 2, blunder: 0
  });
  assert.equal(entry.sides.b.referenceMoves, 22);
});

test('validateReferenceDocument accepts minimal entries and normalizes missing counts to zero', () => {
  const reference = validateReferenceDocument(baseDocument());
  assert.equal(reference.entries.length, 1);
  assert.equal(reference.entries[0].sides.w.counts.best, 0);
  assert.equal(reference.entries[0].sides.w.referenceMoves, 0);
  const withNulls = validateReferenceDocument({
    version: 1,
    entries: [{ id: 'n', pgnPath: null, source: 'lichess.org', sides: { w: { accuracy: null, estimatedGameRating: null }, b: { accuracy: 80, estimatedGameRating: 1500 } } }]
  });
  assert.equal(withNulls.entries[0].pgnPath, null);
  assert.equal(withNulls.entries[0].sides.w.accuracy, null);
});

test('validateReferenceDocument rejects malformed documents', () => {
  const cases = [
    ['not an object', null],
    ['missing version', { entries: [] }],
    ['non-integer version', { version: 1.5, entries: [] }],
    ['entries not an array', { version: 1, entries: {} }],
    ['entry without id', { version: 1, entries: [{ pgnPath: 'MISSING', source: 'chess.com', sides: { w: baseSide(), b: baseSide() } }] }],
    ['entry without source', { version: 1, entries: [{ id: 'a', pgnPath: 'MISSING', sides: { w: baseSide(), b: baseSide() } }] }],
    ['entry without sides', { version: 1, entries: [{ id: 'a', pgnPath: 'MISSING', source: 'chess.com' }] }],
    ['side accuracy out of range', { version: 1, entries: [{ id: 'a', pgnPath: 'MISSING', source: 's', sides: { w: { ...baseSide(), accuracy: 100.5 }, b: baseSide() } }] }],
    ['unknown count class', { version: 1, entries: [{ id: 'a', pgnPath: 'MISSING', source: 's', sides: { w: { ...baseSide(), counts: { briliant: 1 } }, b: baseSide() } }] }],
    ['negative count', { version: 1, entries: [{ id: 'a', pgnPath: 'MISSING', source: 's', sides: { w: { ...baseSide(), counts: { best: -1 } }, b: baseSide() } }] }],
    ['non-integer count', { version: 1, entries: [{ id: 'a', pgnPath: 'MISSING', source: 's', sides: { w: { ...baseSide(), counts: { best: 1.5 } }, b: baseSide() } }] }],
    ['non-positive rating', { version: 1, entries: [{ id: 'a', pgnPath: 'MISSING', source: 's', sides: { w: { ...baseSide(), estimatedGameRating: 0 }, b: baseSide() } }] }]
  ];
  for (const [label, document] of cases) {
    assert.throws(() => validateReferenceDocument(document), CalibrationError, `expected rejection for ${label}`);
  }
  const duplicate = baseDocument();
  duplicate.entries.push(duplicate.entries[0]);
  assert.throws(() => validateReferenceDocument(duplicate), /duplicate reference entry id/, 'expected rejection for duplicate ids');
});

test('resolvePgnPath skips missing PGNs, rejects unsafe paths, and accepts repo-relative files', (t) => {
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'occ-calibration-'));
  t.after(() => fs.rmSync(repoRoot, { recursive: true, force: true }));

  const missing = resolvePgnPath({ id: 'e1', pgnPath: 'MISSING' }, repoRoot);
  assert.equal(missing.status, 'missing');
  assert.match(missing.reason, /MISSING/);

  const empty = resolvePgnPath({ id: 'e2', pgnPath: null }, repoRoot);
  assert.equal(empty.status, 'missing');

  const absent = resolvePgnPath({ id: 'e3', pgnPath: 'games/none.pgn' }, repoRoot);
  assert.equal(absent.status, 'missing');
  assert.match(absent.reason, /not found/);

  fs.mkdirSync(path.join(repoRoot, 'games'), { recursive: true });
  fs.writeFileSync(path.join(repoRoot, 'games', 'one.pgn'), '[Event "Test"]\n');
  const ready = resolvePgnPath({ id: 'e4', pgnPath: 'games/one.pgn' }, repoRoot);
  assert.equal(ready.status, 'ready');
  assert.equal(ready.relativePath, path.join('games', 'one.pgn').split(path.sep).join('/'));
  assert.equal(fs.readFileSync(ready.absolutePath, 'utf8'), '[Event "Test"]\n');

  assert.throws(() => resolvePgnPath({ id: 'e5', pgnPath: path.join(repoRoot, 'one.pgn') }, repoRoot), CalibrationError, 'absolute paths must be rejected');
  assert.throws(() => resolvePgnPath({ id: 'e6', pgnPath: '../escape.pgn' }, repoRoot), CalibrationError, 'paths escaping the repository must be rejected');
  assert.throws(() => resolvePgnPath({ id: 'e7', pgnPath: 'packages/chess-core/data/secret.pgn' }, repoRoot), CalibrationError, 'protected dataset paths must be rejected');
  assert.throws(() => resolvePgnPath({ id: 'e8', pgnPath: 'packages/chess-core/data' }, repoRoot), CalibrationError, 'the protected directory itself must be rejected');
});

test('documentedSideAccuracy is mover-perspective and skips records without engine scores', () => {
  const whiteMove = { color: 'w', classification: { type: 'best', beforeCp: 300, afterCp: 100 } };
  const blackMove = { color: 'b', classification: { type: 'blunder', beforeCp: -300, afterCp: -100 } };
  const expected = gameAccuracy([{ winBefore: winPercent(300), winAfter: winPercent(100) }]);
  assert.equal(documentedSideAccuracy([whiteMove], 'w'), expected);
  assert.equal(documentedSideAccuracy([blackMove], 'b'), expected, 'the sign flip restores the mover perspective for Black');
  // A record without finite centipawn scores is skipped, never treated as zero.
  const partial = [{ color: 'w', classification: { type: 'best', beforeCp: 50 } }, whiteMove];
  assert.equal(documentedSideAccuracy(partial, 'w'), expected);
  assert.equal(documentedSideAccuracy([], 'w'), 100);
});

test('countClassifications counts reference classes including book and reports extras', () => {
  const records = [
    { color: 'w', classification: { type: 'book' } },
    { color: 'w', classification: { type: 'best' } },
    { color: 'w', classification: { type: 'only-move' } },
    { color: 'b', classification: { type: 'blunder' } }
  ];
  const white = countClassifications(records, 'w');
  assert.equal(white.moves, 3);
  assert.equal(white.counts.book, 1);
  assert.equal(white.counts.best, 1);
  assert.equal(white.counts.blunder, 0);
  assert.deepEqual(white.extra, { 'only-move': 1 });
  const black = countClassifications(records, 'b');
  assert.equal(black.moves, 1);
  assert.equal(black.counts.blunder, 1);
  assert.deepEqual(black.extra, {});
});

function syntheticReview() {
  return {
    summaries: {
      w: { accuracy: 87.7, gameRating: 1800 },
      b: { accuracy: 69.3, gameRating: 1100 }
    },
    records: [
      { color: 'w', classification: { type: 'best', beforeCp: 0, afterCp: 0 } },
      { color: 'w', classification: { type: 'blunder', beforeCp: 300, afterCp: 0 } },
      { color: 'b', classification: { type: 'book', beforeCp: -10, afterCp: 10 } },
      { color: 'b', classification: { type: 'only-move', beforeCp: 10, afterCp: 10 } },
      { color: 'b', classification: { type: 'excellent', beforeCp: -5, afterCp: 5 } }
    ]
  };
}

function validatedEntry(entry) {
  return validateReferenceDocument({ version: 1, entries: [entry] }).entries[0];
}

function syntheticEntry() {
  return validatedEntry({
    id: 'synthetic',
    pgnPath: 'MISSING',
    source: 'chess.com',
    sides: {
      w: { accuracy: 90, estimatedGameRating: 2000, counts: { best: 1, blunder: 1 } },
      b: { accuracy: 60, estimatedGameRating: 1000, counts: { book: 1, excellent: 1 } }
    }
  });
}

test('compareEntry computes errors, tolerance flags, and classification differences', () => {
  const report = compareEntry(syntheticReview(), syntheticEntry());
  assert.equal(report.id, 'synthetic');
  assert.equal(report.source, 'chess.com');

  const white = report.sides.w;
  assert.equal(white.player, null);
  assert.equal(white.accuracy.current, 87.7);
  assert.equal(white.accuracy.reference, 90);
  assert.ok(Math.abs(white.accuracy.currentError - 2.3) < 1e-9);
  assert.equal(white.accuracy.currentWithinTolerance, true);
  assert.equal(white.accuracy.documented, gameAccuracy([
    { winBefore: winPercent(0), winAfter: winPercent(0) },
    { winBefore: winPercent(300), winAfter: winPercent(0) }
  ]));
  assert.ok(Math.abs(white.accuracy.documentedError - Math.abs(white.accuracy.documented - 90)) < 1e-9);
  assert.equal(white.rating.ours, 1800);
  assert.equal(white.rating.reference, 2000);
  assert.equal(white.rating.error, 200);
  assert.equal(white.rating.withinTolerance, true);
  assert.equal(white.classifications.classesOffByMoreThanOne, 0);
  assert.equal(white.classifications.ourMoves, 2);
  assert.equal(white.classifications.referenceMoves, 2);
  assert.equal(white.classifications.moveCountMatches, true);
  const bestRow = white.classifications.rows.find((row) => row.name === 'best');
  assert.deepEqual({ ours: bestRow.ours, reference: bestRow.reference, diff: bestRow.diff }, { ours: 1, reference: 1, diff: 0 });

  const black = report.sides.b;
  assert.deepEqual(black.classifications.extraOurs, { 'only-move': 1 });
  assert.equal(black.classifications.ourMoves, 3);
  assert.equal(black.classifications.referenceMoves, 2);
  assert.equal(black.classifications.moveCountMatches, false);
  assert.equal(black.classifications.rows.find((row) => row.name === 'book').diff, 0);
  assert.equal(black.accuracy.currentError, 69.3 - 60);
  assert.equal(black.accuracy.currentWithinTolerance, false);
  assert.equal(black.rating.error, 100);
});

test('compareEntry leaves metrics uncomputed when the reference reports none', () => {
  const entry = validatedEntry({
    id: 'nulls',
    pgnPath: 'MISSING',
    source: 'chess.com',
    sides: {
      w: { accuracy: null, estimatedGameRating: null, counts: {} },
      b: { accuracy: 80, estimatedGameRating: 1500, counts: {} }
    }
  });
  const report = compareEntry(syntheticReview(), entry);
  assert.equal(report.sides.w.accuracy.reference, null);
  assert.equal(report.sides.w.accuracy.currentError, null);
  assert.equal(report.sides.w.accuracy.currentWithinTolerance, null);
  assert.equal(report.sides.w.rating.error, null);
  assert.equal(report.sides.w.rating.withinTolerance, null);
  assert.ok(Math.abs(report.sides.b.accuracy.currentError - 10.7) < 1e-9);
  assert.equal(report.sides.b.accuracy.currentWithinTolerance, false);
  assert.equal(report.sides.b.rating.error, 400);
  assert.equal(report.sides.b.rating.withinTolerance, false);
});

test('summarizeReports aggregates only sides that have reference values', () => {
  const entryB = validatedEntry({
    id: 'nulls',
    pgnPath: 'MISSING',
    source: 'chess.com',
    sides: {
      w: { accuracy: null, estimatedGameRating: null, counts: {} },
      b: { accuracy: 70, estimatedGameRating: 1200, counts: {} }
    }
  });
  const reports = [compareEntry(syntheticReview(), syntheticEntry()), compareEntry(syntheticReview(), entryB)];
  const summary = summarizeReports(reports);
  assert.equal(summary.entriesCompared, 2);
  assert.equal(summary.sidesCompared, 4);
  assert.equal(summary.accuracy.compared, 3);
  assert.ok(Math.abs(summary.accuracy.meanCurrentError - (2.3 + 9.3 + 0.7) / 3) < 1e-9);
  assert.equal(summary.accuracy.currentWithinTolerance, 2);
  const expectedDocumentedWithin = reports.reduce(
    (count, report) => count + ['w', 'b'].filter((color) => report.sides[color].accuracy.documentedWithinTolerance === true).length,
    0
  );
  assert.equal(summary.accuracy.documentedWithinTolerance, expectedDocumentedWithin);
  assert.equal(summary.rating.compared, 3);
  assert.ok(Math.abs(summary.rating.meanError - (200 + 100 + 100) / 3) < 1e-9);
  assert.equal(summary.rating.withinTolerance, 3);
  assert.equal(summary.classifications.classesOffByMoreThanOne, 0);
  assert.equal(summary.classifications.moveCountMismatches, 3);
});

test('the checked-in lichess reference entry validates with its per-side block', () => {
  const reference = loadReferenceFile(REFERENCE_PATH);
  const entry = reference.entries[1];
  assert.equal(entry.id, 'chesssknock-vs-jumpingknight20');
  assert.equal(entry.pgnPath, 'packages/chess-core/test/fixtures/pgn/ref-lichess-1.pgn');
  assert.equal(entry.source, 'lichess');
  assert.equal(entry.sides.w.accuracy, null, 'chess.com accuracy stays null for a lichess entry');
  assert.equal(entry.sides.w.estimatedGameRating, null);
  assert.deepEqual(entry.sides.w.lichess, {
    inaccuracies: 4, mistakes: 2, blunders: 0, acpl: 29, accuracy: 90,
    openingAccuracy: 91, middlegameAccuracy: 86, endgameAccuracy: 95
  });
  assert.deepEqual(entry.sides.b.lichess, {
    inaccuracies: 3, mistakes: 1, blunders: 0, acpl: 18, accuracy: 94,
    openingAccuracy: 91, middlegameAccuracy: 93, endgameAccuracy: 99
  });
});

test('lichess blocks are optional, nullable, and validated field by field', () => {
  const baseDocumentWithLichess = () => ({
    version: 1,
    entries: [{
      id: 'l',
      pgnPath: 'MISSING',
      source: 'lichess',
      sides: {
        w: { accuracy: null, estimatedGameRating: null, lichess: { inaccuracies: 1, mistakes: 0, blunders: 0, acpl: 12.5, accuracy: 95, openingAccuracy: 90, middlegameAccuracy: 92, endgameAccuracy: 97 } },
        b: { accuracy: null, estimatedGameRating: null }
      }
    }]
  });
  const valid = validateReferenceDocument(baseDocumentWithLichess());
  assert.deepEqual(valid.entries[0].sides.w.lichess, { inaccuracies: 1, mistakes: 0, blunders: 0, acpl: 12.5, accuracy: 95, openingAccuracy: 90, middlegameAccuracy: 92, endgameAccuracy: 97 });
  assert.equal(valid.entries[0].sides.b.lichess, null, "an absent lichess block reads as null");
  const nulled = validateReferenceDocument({ version: 1, entries: [{ id: "n", pgnPath: "MISSING", source: "lichess", sides: { w: { accuracy: null, estimatedGameRating: null, lichess: { inaccuracies: null, mistakes: null, blunders: null, acpl: null, accuracy: null, openingAccuracy: null, middlegameAccuracy: null, endgameAccuracy: null } }, b: { accuracy: null, estimatedGameRating: null } } }] });
  assert.deepEqual(nulled.entries[0].sides.w.lichess, { inaccuracies: null, mistakes: null, blunders: null, acpl: null, accuracy: null, openingAccuracy: null, middlegameAccuracy: null, endgameAccuracy: null });
  for (const [label, lichess] of [
    ['negative count', { inaccuracies: -1 }],
    ['non-integer count', { mistakes: 1.5 }],
    ['negative acpl', { acpl: -1 }],
    ['out-of-range accuracy', { accuracy: 101 }],
    ['out-of-range phase accuracy', { endgameAccuracy: 101 }]
  ]) {
    const document = baseDocumentWithLichess();
    document.entries[0].sides.w.lichess = lichess;
    assert.throws(() => validateReferenceDocument(document), CalibrationError, `expected rejection for ${label}`);
  }
  const nonObject = baseDocumentWithLichess();
  nonObject.entries[0].sides.w.lichess = 'no';
  assert.throws(() => validateReferenceDocument(nonObject), CalibrationError, "expected rejection for a non-object lichess block");
});
