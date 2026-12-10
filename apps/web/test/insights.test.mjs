import { test } from 'node:test';
import assert from 'node:assert/strict';

import { activityDateKeys, activityStreak, dailyTaskEvidence } from '../src/state/insights.js';

const at = (day, hour = 12) => new Date(2026, 10, day, hour).getTime();
const today = new Date(2026, 10, 13, 18);
const day = '2026-11-13';

test('daily completion comes from actual reviews, solves and opening practice', () => {
  const evidence = dailyTaskEvidence({
    today,
    library: [{ id: at(13) }, { id: at(12) }],
    progress: {
      solveTimes: [
        { at: at(13, 9), mode: 'puzzles', key: 'tactic-today' },
        { at: at(13, 10), mode: 'shield', key: 'shield-today' },
        { at: at(12, 10), mode: 'puzzles', key: 'tactic-yesterday' }
      ]
    },
    openingProgress: {
      one: { lastReviewed: at(13, 11), stage: 1 },
      two: { lastReviewed: at(12, 11), stage: 1 }
    }
  });

  assert.equal(evidence.day, day);
  assert.deepEqual(evidence.completedIds, ['tactics', 'review', 'opening', 'shield']);
  assert.deepEqual(evidence.counts, { tactics: 1, review: 1, opening: 1, shield: 1 });
  assert.match(evidence.details.review, /1 game review saved today/);
  assert.match(evidence.details.shield, /1 correct shield puzzle today/);
});

test('manual daily checkboxes cannot mark a task complete', () => {
  const evidence = dailyTaskEvidence({
    today,
    library: [],
    progress: { daily: { [day]: ['tactics', 'review', 'opening', 'shield'] }, solveTimes: [] },
    openingProgress: {}
  });

  assert.deepEqual(evidence.completedIds, []);
  assert.deepEqual(evidence.counts, { tactics: 0, review: 0, opening: 0, shield: 0 });
  assert.equal(evidence.details.tactics, 'Solve a correct tactics or Woodpecker puzzle today.');
});

test('incorrect or off-plan puzzle attempts do not complete tactics', () => {
  const evidence = dailyTaskEvidence({
    today,
    progress: { solveTimes: [{ at: at(13), mode: 'conversion', key: 'not-tactics' }] }
  });
  assert.equal(evidence.completed.tactics, false);
  assert.equal(evidence.completed.shield, false);
});

test('activity streak follows recorded work, not manual completion entries', () => {
  const data = {
    today,
    library: [{ id: at(13) }],
    progress: { solveTimes: [{ at: at(12), mode: 'puzzles', key: 'yesterday' }] },
    openingProgress: { card: { lastReviewed: at(11) } }
  };
  assert.deepEqual([...activityDateKeys(data)].sort(), ['2026-11-11', '2026-11-12', '2026-11-13']);
  assert.equal(activityStreak(data), 3);

  assert.equal(activityStreak({
    today,
    library: [],
    progress: { daily: { [day]: ['tactics'] }, solveTimes: [] },
    openingProgress: {}
  }), 0);

  assert.equal(activityStreak({
    today,
    library: [],
    progress: { solveTimes: [{ at: at(12), mode: 'puzzles', key: 'yesterday' }] },
    openingProgress: {}
  }), 1);
});
