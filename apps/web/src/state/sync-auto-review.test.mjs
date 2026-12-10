import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SYNC_PREFERENCES,
  FULL_ACCOUNT_SYNC_LIMIT,
  SYNC_AUTO_REVIEW_LIMIT,
  SYNC_IMPORT_LIMIT,
  assessSyncComputeUsage,
  normalizeSyncPreferences,
  resolveImportRequestConfig,
  selectAutoReviewTargets
} from './sync-auto-review.js';

const makeGame = (n) => ({
  key: `game-${n}`,
  sourceKey: `pgn-${n}`,
  pgn: `[Event "Test ${n}"]\n1. e4 e5 *`
});

test('sync import and auto-review defaults both target 100 games', () => {
  assert.equal(SYNC_IMPORT_LIMIT, 100);
  assert.equal(SYNC_AUTO_REVIEW_LIMIT, 100);
  assert.equal(DEFAULT_SYNC_PREFERENCES.syncMode, 'recent');
  assert.equal(DEFAULT_SYNC_PREFERENCES.syncAmount, 100);
  assert.equal(DEFAULT_SYNC_PREFERENCES.reviewNextCount, 100);
});

test('normalizeSyncPreferences clamps values and supports full user account mode', () => {
  assert.deepEqual(normalizeSyncPreferences({ syncMode: 'full', syncAmount: 99999, reviewNextCount: 99999 }), {
    syncMode: 'full',
    syncAmount: 1000,
    reviewNextCount: 500
  });
  assert.deepEqual(normalizeSyncPreferences({ syncMode: 'invalid', syncAmount: 2, reviewNextCount: 0 }), {
    syncMode: 'recent',
    syncAmount: 10,
    reviewNextCount: 1
  });
});

test('resolveImportRequestConfig switches cleanly between recent, extended, and full account', () => {
  assert.deepEqual(resolveImportRequestConfig({ syncMode: 'recent', syncAmount: 100 }), {
    fullAccount: false,
    limit: 100,
    scope: 'recent'
  });
  assert.deepEqual(resolveImportRequestConfig({ syncMode: 'recent', syncAmount: 400 }), {
    fullAccount: false,
    limit: 400,
    scope: 'extended'
  });
  assert.deepEqual(resolveImportRequestConfig({ syncMode: 'full', syncAmount: 50 }), {
    fullAccount: true,
    limit: FULL_ACCOUNT_SYNC_LIMIT,
    scope: 'full'
  });
});

test('assessSyncComputeUsage escalates warnings accurately for full account and large batches', () => {
  const light = assessSyncComputeUsage({ syncMode: 'recent', syncAmount: 50, reviewNextCount: 15, depth: 10 });
  assert.equal(light.level, 'low');
  assert.equal(light.needsWarning, false);

  const moderate = assessSyncComputeUsage({ syncMode: 'recent', syncAmount: 250, reviewNextCount: 25, depth: 12 });
  assert.equal(moderate.level, 'moderate');
  assert.equal(moderate.needsWarning, true);

  const fullOnly = assessSyncComputeUsage({ syncMode: 'full', syncAmount: 100, reviewNextCount: 20, depth: 12 });
  assert.equal(fullOnly.level, 'high');
  assert.equal(fullOnly.needsWarning, true);
  assert.match(fullOnly.warnings[0], /Full account sync/i);

  const extreme = assessSyncComputeUsage({ syncMode: 'full', syncAmount: 100, reviewNextCount: 250, depth: 16 });
  assert.equal(extreme.level, 'extreme');
  assert.equal(extreme.isDanger, true);
  assert.ok(extreme.warnings.length >= 2);
});

test('selectAutoReviewTargets caps unreviewed synced games at 100 in order', () => {
  const synced = Array.from({ length: 125 }, (_, i) => makeGame(i + 1));
  const targets = selectAutoReviewTargets({ syncedGames: synced });
  assert.equal(targets.length, 100);
  assert.equal(targets[0].key, 'game-1');
  assert.equal(targets[99].key, 'game-100');
});

test('selectAutoReviewTargets skips already-reviewed, duplicate, and PGN-less games', () => {
  const synced = [
    makeGame(1),
    makeGame(2),
    makeGame(2),
    { key: 'empty', sourceKey: 'empty', pgn: '   ' },
    makeGame(3)
  ];
  const reviewedKeys = new Set(['pgn-1']);
  const targets = selectAutoReviewTargets({ syncedGames: synced, reviewedKeys });
  assert.deepEqual(targets.map((g) => g.key), ['game-2', 'game-3']);
});

test('selectAutoReviewTargets fills up to limit from existing games when includeExisting is true', () => {
  const synced = [makeGame(101), makeGame(102)];
  const existing = [makeGame(102), makeGame(1), makeGame(2), makeGame(3)];
  const reviewedKeys = new Set(['pgn-2']);
  const targets = selectAutoReviewTargets({
    syncedGames: synced,
    allGames: existing,
    reviewedKeys,
    limit: 4,
    includeExisting: true
  });
  assert.deepEqual(targets.map((g) => g.key), ['game-101', 'game-102', 'game-1', 'game-3']);
});

test('selectAutoReviewTargets ignores existing games when includeExisting is false', () => {
  const existing = [makeGame(1), makeGame(2)];
  const targets = selectAutoReviewTargets({
    syncedGames: [],
    allGames: existing,
    includeExisting: false
  });
  assert.deepEqual(targets, []);
});
