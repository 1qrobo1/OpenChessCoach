import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveReviewOutcome } from './review-outcome.js';

test('resolveReviewOutcome identifies Victory and Defeat from user perspective', () => {
  const summaries = { w: { accuracy: 82.44 }, b: { accuracy: 67.19 } };
  const win = resolveReviewOutcome({
    headers: { White: '1qschool1', Black: 'rival', Result: '1-0', Termination: 'Checkmate' },
    meColor: 'w',
    summaries
  });
  assert.equal(win.outcome, 'win');
  assert.equal(win.headline, 'Victory');
  assert.equal(win.subtitle, '1-0 · Checkmate');
  assert.equal(win.playerAccuracy, 82.4);
  assert.equal(win.opponentAccuracy, 67.2);

  const loss = resolveReviewOutcome({
    headers: { White: '1qschool1', Black: 'rival', Result: '1-0' },
    game: { termination: 'Resignation' },
    meColor: 'b',
    summaries
  });
  assert.equal(loss.outcome, 'loss');
  assert.equal(loss.headline, 'Defeat');
  assert.equal(loss.subtitle, '1-0 · Resignation');
  assert.equal(loss.playerAccuracy, 67.2);
  assert.equal(loss.opponentAccuracy, 82.4);
});

test('resolveReviewOutcome handles draws and neutral perspective games', () => {
  const draw = resolveReviewOutcome({
    headers: { White: 'Alice', Black: 'Bob', Result: '1/2-1/2', Termination: 'Stalemate' },
    meColor: 'w'
  });
  assert.equal(draw.outcome, 'draw');
  assert.equal(draw.headline, 'Draw');
  assert.equal(draw.subtitle, '1/2-1/2 · Stalemate');
  assert.equal(draw.playerAccuracy, null);

  const neutral = resolveReviewOutcome({
    headers: { White: 'Carlsen', Black: 'Nakamura', Result: '0-1' },
    meColor: null,
    summaries: { w: { accuracy: 89.1 }, b: { accuracy: 93.7 } }
  });
  assert.equal(neutral.outcome, 'win');
  assert.equal(neutral.headline, 'Nakamura wins');
  assert.equal(neutral.playerAccuracy, 93.7);
  assert.equal(neutral.opponentAccuracy, 89.1);
});

test('resolveReviewOutcome returns null for unfinished games', () => {
  assert.equal(resolveReviewOutcome({ headers: { Result: '*' } }), null);
  assert.equal(resolveReviewOutcome({}), null);
});
