import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceCursorAfterAnalysis,
  clearPuzzleCursor,
  puzzleCursorKey,
  readPuzzleCursor,
  resolveInitialPuzzleIndex,
  savePuzzleCursor
} from './puzzle-cursor.js';

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

test('advanceCursorAfterAnalysis moves to the next puzzle and wraps cleanly', () => {
  const list = [{ puzzleKey: 'p1' }, { puzzleKey: 'p2' }, { puzzleKey: 'p3' }];
  assert.deepEqual(advanceCursorAfterAnalysis(list, 0, 'p1'), { index: 1, skipPuzzleKey: 'p1' });
  assert.deepEqual(advanceCursorAfterAnalysis(list, 2, 'p3'), { index: 0, skipPuzzleKey: 'p3' });
});

test('resolveInitialPuzzleIndex avoids re-showing skipPuzzleKey even if pool reordered', () => {
  const reordered = [{ puzzleKey: 'p1' }, { puzzleKey: 'p2' }, { puzzleKey: 'p3' }];
  // Suppose saved index=0 happens to match skipPuzzleKey='p1' after refresh
  const idx = resolveInitialPuzzleIndex(reordered, { index: 0, skipPuzzleKey: 'p1' });
  assert.equal(idx, 1);
  assert.notEqual(reordered[idx].puzzleKey, 'p1');
});

test('savePuzzleCursor, readPuzzleCursor, and clearPuzzleCursor round-trip cleanly', () => {
  const storage = memoryStorage();
  const key = puzzleCursorKey('puzzles');
  savePuzzleCursor(key, { index: 4, skipPuzzleKey: 'abc123' }, storage);
  assert.deepEqual(readPuzzleCursor(key, storage), { index: 4, skipPuzzleKey: 'abc123' });
  clearPuzzleCursor(key, storage);
  assert.equal(readPuzzleCursor(key, storage), null);
});
