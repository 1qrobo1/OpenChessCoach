import test from 'node:test';
import assert from 'node:assert/strict';
import { splitGamePhases, phaseGrades, gradePhaseForSide, deriveKeyMoments } from './review-metrics.js';
import { KEY_MOMENTS } from './review-constants.js';

// Fixture FENs by non-pawn material points (kings and pawns excluded).
const HIGH = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'; // 62
const LOW_ROOKS = '4k3/8/8/8/8/8/8/4K2R w - - 0 1';                       // 5
const LOW_13 = '4k3/8/8/8/8/8/8/RB2K2R w - - 0 1';                         // 13 (low boundary)
const HIGH_14 = '4k3/8/8/8/8/8/8/R3K2Q w - - 0 1';                         // 14 (not low)

const ply = (index, overrides = {}) => ({
  ply: index,
  color: overrides.color ?? (index % 2 === 0 ? 'w' : 'b'),
  san: overrides.san ?? 'e4',
  moveNumber: overrides.moveNumber ?? Math.floor(index / 2) + 1,
  fen: 'fen' in overrides ? overrides.fen : HIGH,
  classification: 'classification' in overrides
    ? overrides.classification
    : { type: overrides.type ?? 'best', winDrop: overrides.winDrop ?? 0 }
});

// --- Phase split: Opening -------------------------------------------------

test('opening covers the initial book run, then middlegame to the end', () => {
  const records = [ply(0, { type: 'book' }), ply(1, { type: 'book' }), ply(2), ply(3)];
  const phases = splitGamePhases(records);
  assert.deepEqual(phases.opening, { start: 0, end: 2 });
  assert.deepEqual(phases.middlegame, { start: 2, end: 4 });
  assert.deepEqual(phases.endgame, { start: 4, end: 4 });
});

test('opening is empty when the very first move is off-book', () => {
  const records = [ply(0), ply(1)];
  const phases = splitGamePhases(records);
  assert.deepEqual(phases.opening, { start: 0, end: 0 });
  assert.deepEqual(phases.middlegame, { start: 0, end: 2 });
  assert.deepEqual(phases.endgame, { start: 2, end: 2 });
});

test('opening is capped at move 12 even if book play continued', () => {
  const records = [];
  for (let index = 0; index < 26; index += 1) records.push(ply(index, { type: 'book' }));
  const phases = splitGamePhases(records);
  assert.equal(phases.opening.start, 0);
  assert.equal(phases.opening.end, 24); // plies 0..23 are moves 1..12
  assert.deepEqual(phases.middlegame, { start: 24, end: 26 });
});

test('empty records split into three empty phases', () => {
  assert.deepEqual(splitGamePhases([]), {
    opening: { start: 0, end: 0 },
    middlegame: { start: 0, end: 0 },
    endgame: { start: 0, end: 0 }
  });
});

// --- Phase split: Endgame -------------------------------------------------

test('endgame starts where material drops and stays low', () => {
  const records = [
    ply(0, { type: 'book' }), ply(1, { type: 'book' }),
    ply(2, { fen: HIGH }), ply(3, { fen: HIGH }),
    ply(4, { fen: LOW_ROOKS }), ply(5, { fen: LOW_ROOKS })
  ];
  const phases = splitGamePhases(records);
  assert.deepEqual(phases.endgame, { start: 4, end: 6 });
  assert.deepEqual(phases.middlegame, { start: 2, end: 4 });
});

test('the endgame material boundary is inclusive at the documented constant', () => {
  const atBoundary = [ply(0, { type: 'book' }), ply(1, { type: 'book' }), ply(2, { fen: LOW_13 }), ply(3, { fen: LOW_13 })];
  assert.deepEqual(splitGamePhases(atBoundary).endgame, { start: 2, end: 4 });
  const aboveBoundary = [ply(0, { type: 'book' }), ply(1, { type: 'book' }), ply(2, { fen: HIGH_14 }), ply(3, { fen: LOW_13 })];
  assert.deepEqual(splitGamePhases(aboveBoundary).endgame, { start: 3, end: 4 });
});

test('material rising above the threshold delays the endgame', () => {
  const records = [
    ply(0, { type: 'book' }), ply(1, { type: 'book' }),
    ply(2, { fen: LOW_ROOKS }), ply(3, { fen: HIGH }),
    ply(4, { fen: LOW_ROOKS }), ply(5, { fen: LOW_ROOKS })
  ];
  const phases = splitGamePhases(records);
  assert.deepEqual(phases.middlegame, { start: 2, end: 4 }); // the early low stretch
  assert.deepEqual(phases.endgame, { start: 4, end: 6 });
});

test('missing or unparseable FENs never create an endgame', () => {
  const records = [
    ply(0, { fen: undefined }),
    ply(1, { fen: 'not a fen' }),
    ply(2, { fen: '' })
  ];
  const phases = splitGamePhases(records);
  assert.deepEqual(phases.endgame, { start: 3, end: 3 });
  assert.deepEqual(phases.middlegame, { start: 0, end: 3 });
});

// --- Phase grades ---------------------------------------------------------

test('base grade level follows the mean win-percent loss thresholds', () => {
  const cases = [
    [[0.5], 'excellent'],
    [[1], 'excellent'],
    [[1.5], 'good'],
    [[2.5], 'good'],
    [[3], 'inaccuracy'],
    [[5], 'inaccuracy'],
    [[7], 'mistake'],
    [[10], 'mistake'],
    [[12], 'blunder'],
    [[0, 1], 'excellent']
  ];
  for (const [losses, expected] of cases) {
    const records = losses.map((loss, index) => ply(index, { color: 'w', winDrop: loss, type: 'best' }));
    const grade = gradePhaseForSide(records, { start: 0, end: records.length }, 'w');
    assert.equal(grade?.type, expected, `mean ${losses.join('+')} should grade ${expected}`);
  }
});

test('any blunder in the phase worsens the grade one level', () => {
  const records = [
    ply(0, { color: 'w', winDrop: 0.5, type: 'best' }),
    ply(1, { color: 'w', winDrop: 0, type: 'blunder' })
  ];
  const grade = gradePhaseForSide(records, { start: 0, end: 2 }, 'w');
  assert.equal(grade?.type, 'good');
});

test('two mistakes without a blunder worsen the grade; one does not', () => {
  const single = [
    ply(0, { color: 'w', winDrop: 0.5, type: 'best' }),
    ply(1, { color: 'w', winDrop: 0, type: 'mistake' })
  ];
  assert.equal(gradePhaseForSide(single, { start: 0, end: 2 }, 'w')?.type, 'excellent');
  const double = [
    ply(0, { color: 'w', winDrop: 0.5, type: 'best' }),
    ply(1, { color: 'w', winDrop: 0, type: 'mistake' }),
    ply(2, { color: 'w', winDrop: 0, type: 'mistake' })
  ];
  assert.equal(gradePhaseForSide(double, { start: 0, end: 3 }, 'w')?.type, 'good');
});

test('repeated brilliants or greats improve the grade', () => {
  const records = [
    ply(0, { color: 'w', winDrop: 3, type: 'great' }),
    ply(1, { color: 'w', winDrop: 3, type: 'great' })
  ];
  const grade = gradePhaseForSide(records, { start: 0, end: 2 }, 'w');
  assert.equal(grade?.type, 'good'); // inaccuracy base, improved one level
});

test('grades use only the graded side\'s moves (White/Black perspective)', () => {
  const records = [
    ply(0, { color: 'w', winDrop: 12, type: 'blunder' }),
    ply(1, { color: 'b', winDrop: 0.5, type: 'best' })
  ];
  const white = gradePhaseForSide(records, { start: 0, end: 2 }, 'w');
  const black = gradePhaseForSide(records, { start: 0, end: 2 }, 'b');
  assert.equal(white?.type, 'blunder');
  assert.equal(black?.type, 'excellent');
  assert.equal(black?.meanLoss, 0.5);
  assert.ok((white?.level ?? 0) > (black?.level ?? 0));
});

test('no moves for the side, or no finite win losses, yield no grade', () => {
  const whiteOnly = [ply(0, { color: 'w', winDrop: 1, type: 'best' })];
  assert.equal(gradePhaseForSide(whiteOnly, { start: 0, end: 1 }, 'b'), null);
  const ungraded = [ply(0, { color: 'w', classification: { type: 'best' } })];
  assert.equal(gradePhaseForSide(ungraded, { start: 0, end: 1 }, 'w'), null);
});

test('phaseGrades wires ranges and per-side grades together', () => {
  const records = [
    ply(0, { color: 'w', type: 'book', winDrop: 0 }),
    ply(1, { color: 'b', type: 'book', winDrop: 0 }),
    ply(2, { color: 'w', winDrop: 40, type: 'blunder', fen: HIGH }),
    ply(3, { color: 'b', winDrop: 0.5, type: 'best', fen: LOW_ROOKS }),
    ply(4, { color: 'w', winDrop: 0.5, type: 'best', fen: LOW_ROOKS })
  ];
  const phases = phaseGrades(records);
  assert.deepEqual([phases.opening.start, phases.opening.end], [0, 2]);
  assert.equal(phases.opening.grades.w?.type, 'excellent');
  assert.equal(phases.opening.grades.b?.type, 'excellent');
  assert.deepEqual([phases.middlegame.start, phases.middlegame.end], [2, 3]);
  assert.equal(phases.middlegame.grades.w?.type, 'blunder');
  assert.equal(phases.middlegame.grades.b, null);
  assert.deepEqual([phases.endgame.start, phases.endgame.end], [3, 5]);
  assert.equal(phases.endgame.grades.w?.type, 'excellent');
  assert.equal(phases.endgame.grades.b?.type, 'excellent');
});

// --- Key moments ----------------------------------------------------------

test('key moments rank by win swing and cap at the documented limit', () => {
  const records = [
    ply(0, { winDrop: 4.9 }),
    ply(1, { winDrop: 20 }),
    ply(2, { color: 'w', winDrop: 40, type: 'mistake' }),
    ply(3, { winDrop: 1 }),
    ply(4, { color: 'w', winDrop: 2, type: 'blunder' }),
    ply(5, { color: 'w', winDrop: 0, type: 'brilliant' }),
    ply(6, { winDrop: 6 }),
    ply(7, { winDrop: 30 }),
    ply(8, { winDrop: 7 })
  ];
  const moments = deriveKeyMoments(records);
  assert.equal(KEY_MOMENTS.limit, 6);
  assert.deepEqual(moments.map((moment) => moment.index), [2, 7, 1, 8, 6, 4]);
  assert.equal(moments[0].swing, 40);
  assert.equal(moments[0].type, 'mistake');
});

test('quiet small swings are not key moments', () => {
  const records = [ply(0, { winDrop: 4.9 }), ply(1, { winDrop: 0 })];
  assert.deepEqual(deriveKeyMoments(records), []);
});

test('notable classifications qualify even without a measurable swing', () => {
  const records = [ply(0, { winDrop: 10 }), ply(1, { color: 'w', type: 'blunder', winDrop: 0 })];
  const moments = deriveKeyMoments(records);
  assert.deepEqual(moments.map((moment) => moment.index), [0, 1]);
  assert.equal(moments[1].swing, 0);
  const missingSwing = [ply(0, { color: 'w', classification: { type: 'blunder' } })];
  const [moment] = deriveKeyMoments(missingSwing);
  assert.equal(moment?.type, 'blunder');
  assert.equal(moment?.swing, null);
});

test('equal swings keep ply order', () => {
  const records = [ply(0, { winDrop: 1 }), ply(1, { winDrop: 10 }), ply(2, { winDrop: 10 }), ply(3, { winDrop: 10 })];
  const moments = deriveKeyMoments(records);
  assert.deepEqual(moments.map((moment) => moment.index), [1, 2, 3]);
});

test('empty records yield no key moments', () => {
  assert.deepEqual(deriveKeyMoments([]), []);
});

// --- Move-icon classifications: Opening, Middlegame, Endgame, Tactics, Overall ---

import {
  gradeMoveIconFromScore,
  gradeTacticsForSide,
  gradeOverallGameForSide,
  buildGameClassificationSummary
} from './review-metrics.js';

test('gradeMoveIconFromScore maps scores and error penalties to authentic move icons', () => {
  assert.equal(gradeMoveIconFromScore(95, { brilliants: 1 })?.type, 'brilliant');
  assert.equal(gradeMoveIconFromScore(91, { greats: 1 })?.type, 'great');
  assert.equal(gradeMoveIconFromScore(85)?.type, 'best');
  assert.equal(gradeMoveIconFromScore(78)?.type, 'excellent');
  assert.equal(gradeMoveIconFromScore(70)?.type, 'good');
  assert.equal(gradeMoveIconFromScore(60)?.type, 'inaccuracy');
  assert.equal(gradeMoveIconFromScore(48)?.type, 'mistake');
  assert.equal(gradeMoveIconFromScore(44, { misses: 1 })?.type, 'miss');
  assert.equal(gradeMoveIconFromScore(32)?.type, 'blunder');
  // Heavy blunders cap optimistic scores
  assert.equal(gradeMoveIconFromScore(88, { blunders: 3 })?.type, 'mistake');
  assert.equal(gradeMoveIconFromScore(88, { onlyBook: true })?.type, 'book');
});

test('buildGameClassificationSummary produces move icons for overall, opening, middlegame, endgame, and tactics', () => {
  const records = [
    ply(0, { color: 'w', san: 'e4', type: 'book', winDrop: 0, classification: { type: 'book', winDrop: 0, accuracy: 96 } }),
    ply(1, { color: 'b', san: 'e5', type: 'book', winDrop: 0, classification: { type: 'book', winDrop: 0, accuracy: 95 } }),
    ply(2, { color: 'w', san: 'Nxf7+', fen: HIGH, classification: { type: 'brilliant', winDrop: 0, accuracy: 99, beforeCp: 40, afterCp: 320 } }),
    ply(3, { color: 'b', san: 'Kxf7', fen: HIGH, classification: { type: 'blunder', winDrop: 24, accuracy: 25, beforeCp: 40, afterCp: 320 } }),
    ply(4, { color: 'w', san: 'Rh7', fen: LOW_ROOKS, classification: { type: 'best', winDrop: 0.4, accuracy: 93 } }),
    ply(5, { color: 'b', san: 'Kg8', fen: LOW_ROOKS, classification: { type: 'inaccuracy', winDrop: 4.5, accuracy: 62 } })
  ];
  const review = {
    summaries: { w: { accuracy: 94.5 }, b: { accuracy: 54.0 } },
    records
  };
  const summary = buildGameClassificationSummary(review, records);
  assert.equal(summary.overall.grades.w?.type, 'brilliant');
  assert.equal(summary.overall.grades.b?.type, 'mistake');
  assert.equal(summary.opening.grades.w?.type, 'book');
  assert.equal(summary.middlegame.grades.w?.type, 'brilliant');
  assert.equal(summary.middlegame.grades.b?.type, 'blunder');
  assert.equal(summary.endgame.grades.w?.type, 'great');
  assert.equal(summary.endgame.grades.b?.type, 'inaccuracy');
  assert.equal(summary.tactics.grades.w?.type, 'brilliant');
  assert.equal(summary.tactics.grades.b?.type, 'blunder');
});

test('gradeTacticsForSide and gradeOverallGameForSide return null when empty', () => {
  assert.equal(gradeTacticsForSide([], 'w'), null);
  assert.equal(gradeOverallGameForSide({ records: [] }, [], 'w'), null);
});
