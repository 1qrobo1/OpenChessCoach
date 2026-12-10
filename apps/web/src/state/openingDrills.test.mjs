import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import {
  DRILL_BOX_INTERVALS_MS, DRILL_MAX_BOX, OPENING_PHASE_MAX_PLY,
  drillDueAt, drillQueue, firstOpeningError, isDrillMoveCorrect, nextDrillBox,
  openingDrillsFromLibrary, readOpeningDrillProgress, recordDrillResult, saveOpeningDrillProgress
} from './openingDrills.js';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const GAME_MOVES = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'a3', 'Nxe4', 'd4', 'exd4', 'Nxd4', 'Nc5'];

// A review record shaped like /api/review output. prevFen is the real
// position after the given number of plies, so grouping by position and SAN
// rendering behave exactly as they will for saved reviews.
function record(ply, overrides = {}) {
  const chess = new Chess();
  for (let index = 0; index < ply; index += 1) chess.move(GAME_MOVES[index]);
  const prevFen = ply === 0 ? START_FEN : chess.fen();
  const base = {
    ply,
    moveNumber: Math.floor(ply / 2) + 1,
    color: ply % 2 === 0 ? 'w' : 'b',
    san: GAME_MOVES[Math.max(0, ply - 1)],
    uci: 'e2e4',
    prevFen,
    classification: { type: 'excellent', winDrop: 0, bestMove: 'd2d4', bestMoveUci: 'd2d4' },
    engineBefore: { bestMove: 'd2d4', bestMoveUci: 'd2d4' },
    ...overrides
  };
  if (overrides.classification) base.classification = { ...record(ply).classification, ...overrides.classification };
  return base;
}

function libraryItem(records, { id = 1, title = 'Game' } = {}) {
  return { id, title, review: { records } };
}

test('firstOpeningError returns the first opening-phase error with a stored best move', () => {
  const records = [
    record(0, { classification: { type: 'book' } }),
    record(2, { classification: { type: 'inaccuracy' } }),
    record(4, { classification: { type: 'blunder' } })
  ];
  assert.equal(firstOpeningError(records).ply, 2);
});

test('firstOpeningError ignores clean openings and later-phase mistakes', () => {
  assert.equal(firstOpeningError([record(2, { classification: { type: 'excellent' } }), record(12, { classification: { type: 'mistake' } })]), null);
  assert.equal(firstOpeningError([record(OPENING_PHASE_MAX_PLY, { classification: { type: 'blunder' } })]), null);
  assert.equal(firstOpeningError('not-an-array'), null);
});

test('firstOpeningError skips errors that stored no engine best move', () => {
  const records = [
    record(4, { classification: { type: 'mistake', bestMoveUci: undefined }, bestMoveUci: undefined, engineBefore: {} }),
    record(6, { classification: { type: 'inaccuracy' } })
  ];
  assert.equal(firstOpeningError(records).ply, 6);
});

test('openingDrillsFromLibrary keeps one drill per review, grouped by position', () => {
  const library = [
    libraryItem([record(2, { classification: { type: 'excellent' } }), record(4, { classification: { type: 'blunder', winDrop: 61 } })], { id: 2, title: 'Second game' }),
    libraryItem([record(4, { classification: { type: 'mistake', winDrop: 30 } })], { id: 1, title: 'First game' }),
    libraryItem([record(6, { classification: { type: 'inaccuracy', winDrop: 12 } })], { id: 3, title: 'Third game' }),
    libraryItem([record(3, { classification: { type: 'excellent' } })], { id: 4, title: 'Clean game' })
  ];
  const drills = openingDrillsFromLibrary(library);
  assert.equal(drills.length, 2); // positions 4 and 6; the clean game contributes nothing
  const repeated = drills[0];
  assert.equal(repeated.prevFen, record(4).prevFen);
  assert.equal(repeated.occurrences, 2);
  assert.deepEqual(repeated.sources.sort(), ['First game', 'Second game']);
  assert.equal(repeated.classificationType, 'blunder');
  assert.equal(repeated.winDrop, 61);
  assert.equal(repeated.drillKey, repeated.prevFen);
});

test('openingDrillsFromLibrary sorts repeated mistakes first, then severity', () => {
  const library = [
    libraryItem([record(2, { classification: { type: 'blunder', winDrop: 80 } })], { id: 1, title: 'A' }),
    libraryItem([record(6, { classification: { type: 'inaccuracy', winDrop: 12 } })], { id: 2, title: 'B' }),
    libraryItem([record(6, { classification: { type: 'inaccuracy', winDrop: 12 } })], { id: 3, title: 'C' }),
    libraryItem([record(4, { classification: { type: 'mistake', winDrop: 55 } })], { id: 4, title: 'D' })
  ];
  const drills = openingDrillsFromLibrary(library);
  assert.deepEqual(drills.map((drill) => drill.occurrences), [2, 1, 1]);
  assert.deepEqual(drills.map((drill) => drill.classificationType), ['inaccuracy', 'blunder', 'mistake']);
});

test('openingDrillsFromLibrary tolerates malformed library entries', () => {
  assert.deepEqual(openingDrillsFromLibrary(null), []);
  assert.deepEqual(openingDrillsFromLibrary([null, { review: null }, {}]), []);
});

test('drills fall back through the stored-best-move chain and render SAN', () => {
  const classificationOnly = openingDrillsFromLibrary([libraryItem([record(2, { classification: { type: 'mistake', bestMoveUci: 'g1f3' } })])])[0];
  assert.equal(classificationOnly.bestUci, 'g1f3');
  assert.equal(classificationOnly.bestSan, 'Nf3');
  const fromRecord = openingDrillsFromLibrary([libraryItem([record(2, { classification: { type: 'mistake', bestMoveUci: undefined }, bestMoveUci: 'g1f3' })])])[0];
  assert.equal(fromRecord.bestUci, 'g1f3');
  const fromEngine = openingDrillsFromLibrary([libraryItem([record(2, { classification: { type: 'mistake', bestMoveUci: undefined }, bestMoveUci: undefined, engineBefore: { bestMoveUci: 'a1a1' } })])])[0];
  assert.equal(fromEngine.bestUci, 'a1a1');
  assert.equal(fromEngine.bestSan, 'a1a1'); // illegal UCI has no SAN; the raw UCI is shown
});

test('isDrillMoveCorrect accepts the stored UCI or its SAN rendering', () => {
  const drill = openingDrillsFromLibrary([libraryItem([record(2, { classification: { type: 'mistake', bestMoveUci: 'g1f3' } })])])[0];
  assert.equal(isDrillMoveCorrect(drill, { lan: 'g1f3', san: 'Nf3' }), true);
  assert.equal(isDrillMoveCorrect(drill, { lan: 'd2d4', san: 'd4' }), false);
  assert.equal(isDrillMoveCorrect(drill, null), false);
  assert.equal(isDrillMoveCorrect(null, { lan: 'g1f3' }), false);
});

test('nextDrillBox promotes on correct answers and resets on misses', () => {
  assert.equal(nextDrillBox(undefined, true), 1);
  assert.equal(nextDrillBox(2, true), 3);
  assert.equal(nextDrillBox(DRILL_MAX_BOX, true), DRILL_MAX_BOX);
  assert.equal(nextDrillBox(4, false), 0);
  assert.equal(nextDrillBox(-3, true), 1);
  assert.equal(nextDrillBox('not-a-box', false), 0);
});

test('drillDueAt schedules per the Leitner box intervals', () => {
  const now = Date.now();
  assert.equal(drillDueAt(0, now), now + DRILL_BOX_INTERVALS_MS[0]);
  assert.equal(drillDueAt(DRILL_MAX_BOX, now), now + DRILL_BOX_INTERVALS_MS[DRILL_MAX_BOX]);
  assert.equal(drillDueAt(99, now), now + DRILL_BOX_INTERVALS_MS[DRILL_MAX_BOX]);
});

test('recordDrillResult accumulates attempts and schedules the next review', () => {
  const now = Date.parse('2026-10-21T10:00:00Z');
  let progress = recordDrillResult({}, 'drill-a', true, now);
  assert.equal(progress['drill-a'].box, 1);
  assert.equal(progress['drill-a'].dueAt, now + DRILL_BOX_INTERVALS_MS[1]);
  assert.equal(progress['drill-a'].attempts, 1);
  assert.equal(progress['drill-a'].correct, 1);
  progress = recordDrillResult(progress, 'drill-a', false, now + 1000);
  assert.equal(progress['drill-a'].box, 0);
  assert.equal(progress['drill-a'].dueAt, now + 1000 + DRILL_BOX_INTERVALS_MS[0]);
  assert.equal(progress['drill-a'].attempts, 2);
  assert.equal(progress['drill-a'].correct, 1);
  assert.equal(progress['drill-a'].lastOutcome, 'incorrect');
});

test('drillQueue orders due drills first, then unseen drills by repetition', () => {
  const now = Date.parse('2026-10-21T10:00:00Z');
  const drills = [
    { drillKey: 'a', occurrences: 1 },
    { drillKey: 'b', occurrences: 3 },
    { drillKey: 'c', occurrences: 2 },
    { drillKey: 'd', occurrences: 5 },
    { drillKey: 'e', occurrences: 1 }
  ];
  const progress = {
    a: { box: 2, dueAt: now - 5000 },
    e: { box: 1, dueAt: now - 60_000 },
    d: { box: 4, dueAt: now + DRILL_BOX_INTERVALS_MS[4] }
  };
  const queue = drillQueue(drills, progress, now);
  assert.deepEqual(queue.queue.map((drill) => drill.drillKey), ['e', 'a', 'b', 'c']);
  assert.equal(queue.dueCount, 2);
  assert.equal(queue.freshCount, 2);
  assert.equal(queue.scheduledCount, 1);
  assert.equal(queue.nextDueAt, progress.d.dueAt);
});

test('drillQueue with everything scheduled reports no session work', () => {
  const now = Date.parse('2026-10-21T10:00:00Z');
  const drills = [{ drillKey: 'a', occurrences: 1 }];
  const progress = { a: { box: 1, dueAt: now + DRILL_BOX_INTERVALS_MS[1] } };
  const queue = drillQueue(drills, progress, now);
  assert.deepEqual(queue.queue, []);
  assert.equal(queue.dueCount, 0);
  assert.equal(queue.nextDueAt, progress.a.dueAt);
});

test('drill progress round-trips through local storage and rejects corruption', () => {
  const storage = new Map();
  globalThis.localStorage = {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key)
  };
  try {
    saveOpeningDrillProgress({ a: { box: 1, dueAt: 5 } });
    assert.deepEqual(readOpeningDrillProgress(), { a: { box: 1, dueAt: 5 } });
    storage.set('openchesscoach.openingDrillProgress', '["not", "an", "object"]');
    assert.deepEqual(readOpeningDrillProgress(), {});
  } finally {
    delete globalThis.localStorage;
  }
});
