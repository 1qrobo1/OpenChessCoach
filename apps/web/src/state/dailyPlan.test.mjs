import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDailyPlan, currentStreak, dueStudyCards, recentRetryTargets, RECENT_RETRY_GAME_WINDOW } from './dailyPlan.js';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function record(ply, overrides = {}) {
  return {
    ply,
    moveNumber: Math.floor(ply / 2) + 1,
    color: 'w',
    san: 'e4',
    uci: 'e2e4',
    prevFen: `${START_FEN} #${overrides.ply ?? ply}`,
    classification: { type: 'excellent', winDrop: 0, bestMoveUci: 'd2d4' },
    ...overrides
  };
}

function libraryItem(records, { id = 1, title = 'Game' } = {}) {
  return { id, title, review: { records } };
}

test('recentRetryTargets dedupes positions and skips retryable-less records', () => {
  const library = [
    libraryItem([record(4, { classification: { type: 'blunder', bestMoveUci: 'g1f3' } }), record(6, { classification: { type: 'mistake', bestMoveUci: 'g1f3' } })], { id: 2, title: 'Newest' }),
    libraryItem([record(4, { classification: { type: 'blunder', bestMoveUci: 'g1f3' } }), record(8, { classification: { type: 'blunder', bestMoveUci: undefined }, bestMoveUci: undefined, engineBefore: {} })], { id: 1, title: 'Older' }),
    libraryItem([record(2, { classification: { type: 'excellent' } })], { id: 3, title: 'Clean' })
  ];
  const targets = recentRetryTargets(library);
  assert.equal(targets.length, 2);
  assert.equal(targets[0].source, 'Newest');
  assert.ok(targets.every((target) => target.position.includes('#4') || target.position.includes('#6')));
});

test('recentRetryTargets only looks at the most recent games', () => {
  const library = [];
  for (let index = 0; index < RECENT_RETRY_GAME_WINDOW + 2; index += 1) {
    library.push(libraryItem([record(index * 2, { classification: { type: 'blunder', bestMoveUci: 'd2d4' } })], { id: 100 - index, title: `Game ${index}` }));
  }
  const targets = recentRetryTargets(library);
  assert.equal(targets.length, RECENT_RETRY_GAME_WINDOW);
  assert.ok(targets.every((target) => target.source !== 'Game 5' && target.source !== 'Game 6'));
});

test('recentRetryTargets caps the retry list', () => {
  const records = Array.from({ length: 8 }, (_unused, index) => record(index, { classification: { type: 'blunder', bestMoveUci: 'd2d4' } }));
  const targets = recentRetryTargets([libraryItem(records)], { limit: 3 });
  assert.equal(targets.length, 3);
});

test('buildDailyPlan with no data suggests only always-available tactics', () => {
  const plan = buildDailyPlan({ library: [] });
  assert.equal(plan.length, 5);
  const byId = Object.fromEntries(plan.map((task) => [task.id, task]));
  assert.equal(byId.tactics.available, true);
  assert.equal(byId.tactics.minutes, 5);
  for (const id of ['review', 'opening', 'blunders', 'conversion']) {
    assert.equal(byId[id].available, false, `${id} should be unavailable without data`);
    assert.equal(byId[id].minutes, null, `${id} should carry no estimate when unavailable`);
  }
  assert.equal(byId.review.section, 'review');
  assert.equal(byId.blunders.section, 'training');
  assert.equal(byId.conversion.section, 'conversion');
});

test('buildDailyPlan counts retries, conversions, and opening drills from saved reviews', () => {
  const library = [
    libraryItem([
      record(4, { classification: { type: 'blunder', beforeCp: 0, afterCp: -500, bestMoveUci: 'g1f3' } }),
      record(6, { classification: { type: 'inaccuracy', beforeCp: 600, afterCp: 480, bestMoveUci: 'c4f7' } })
    ], { id: 2, title: 'Latest game' }),
    libraryItem([record(8, { classification: { type: 'miss', beforeCp: 400, afterCp: -200, bestMoveUci: 'a7a5' } })], { id: 1, title: 'Older game' })
  ];
  const plan = buildDailyPlan({ library, drills: { dueCount: 1, freshCount: 2 } });
  const byId = Object.fromEntries(plan.map((task) => [task.id, task]));
  assert.equal(byId.review.available, true);
  assert.equal(byId.review.source, 'Latest game');
  assert.equal(byId.blunders.available, true);
  assert.equal(byId.blunders.minutes, 4); // two positions, 2 minutes each
  assert.ok(byId.blunders.description.includes('2 critical positions'));
  assert.equal(byId.conversion.available, true);
  assert.equal(byId.conversion.minutes, 4); // the inaccuracy and the miss both slipped
  assert.ok(byId.conversion.description.includes('2 positions'));
  assert.equal(byId.opening.available, true);
  assert.equal(byId.opening.minutes, 6); // (1 due + 2 new) * 2 minutes
  assert.ok(byId.opening.description.includes('1 due opening drill'));
  assert.ok(byId.opening.description.includes('2 new ones'));
});

test('buildDailyPlan falls back to study work when no drills exist', () => {
  const withDue = buildDailyPlan({ library: [], study: { dueCount: 4, lineCount: 2, firstName: 'Italian' } });
  assert.equal(withDue.find((task) => task.id === 'opening').title, 'Opening review');
  assert.equal(withDue.find((task) => task.id === 'opening').minutes, 4);
  const withLinesOnly = buildDailyPlan({ library: [], study: { dueCount: 0, lineCount: 2, firstName: 'Italian' } });
  const openingTask = withLinesOnly.find((task) => task.id === 'opening');
  assert.equal(openingTask.title, 'Opening lesson');
  assert.equal(openingTask.minutes, 5);
  assert.equal(openingTask.available, true);
});

test('dueStudyCards counts only due lichess study cards', () => {
  const now = Date.parse('2026-10-21T10:00:00Z');
  const progress = {
    a: { lichessStudyId: 'x', dueAt: now - 1000, moves: [{ move: 'e4' }], ply: 0 },
    b: { lichessStudyId: 'x', dueAt: now + 5000, moves: [{ move: 'e4' }], ply: 2 },
    c: { moves: [{ move: 'e4' }], ply: 0, dueAt: now - 1000 },
    d: { lichessStudyId: 'x', dueAt: now - 1000 }
  };
  const due = dueStudyCards(progress, now);
  assert.equal(due.length, 1);
  assert.equal(due[0].lichessStudyId, 'x');
  assert.deepEqual(dueStudyCards(null, now), []);
});

test('currentStreak walks consecutive active days from the daily timestamps', () => {
  const now = new Date(2026, 9, 21);
  const day = (offset) => {
    const date = new Date(2026, 9, 21 - offset);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  };
  assert.equal(currentStreak({}, now), 0);
  assert.equal(currentStreak({ [day(0)]: ['tactics'] }, now), 1);
  // Today empty, yesterday active: the streak is measured from yesterday.
  assert.equal(currentStreak({ [day(1)]: ['review'] }, now), 1);
  assert.equal(currentStreak({ [day(0)]: ['tactics'], [day(1)]: ['review'], [day(2)]: ['opening'] }, now), 3);
  const withGap = { [day(0)]: ['tactics'], [day(1)]: [], [day(2)]: ['review'] };
  assert.equal(currentStreak(withGap, now), 1);
  // Empty arrays do not count as active days.
  const emptyDay = { [day(0)]: [], [day(1)]: ['review'] };
  assert.equal(currentStreak(emptyDay, now), 1);
  let long = {};
  for (let offset = 1; offset <= 400; offset += 1) long[day(offset)] = ['tactics'];
  assert.equal(currentStreak(long, now), 365);
  assert.equal(currentStreak('not-an-object', now), 0);
});
