import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BOARD_ORIENTATION_KEY,
  INTERACTION_PREFERENCES_KEY,
  normalizeBoardOrientation,
  readBoardOrientation,
  readInteractionPreferences,
  saveBoardOrientation,
  saveInteractionPreferences
} from './appearance.js';

function withMockStorage(fn) {
  const store = new Map();
  const prev = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)); },
    removeItem: (key) => { store.delete(key); }
  };
  try {
    return fn(store);
  } finally {
    if (prev === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prev;
  }
}

test('normalizeBoardOrientation only accepts w or b', () => {
  assert.equal(normalizeBoardOrientation('w'), 'w');
  assert.equal(normalizeBoardOrientation('b'), 'b');
  assert.equal(normalizeBoardOrientation(''), null);
  assert.equal(normalizeBoardOrientation('black'), null);
  assert.equal(normalizeBoardOrientation(null), null);
});

test('readBoardOrientation and saveBoardOrientation persist orientation cleanly', () => {
  withMockStorage((store) => {
    assert.equal(readBoardOrientation(), null);
    assert.equal(saveBoardOrientation('b'), 'b');
    assert.equal(store.get(BOARD_ORIENTATION_KEY), 'b');
    assert.equal(readBoardOrientation(), 'b');
    assert.equal(saveBoardOrientation('w'), 'w');
    assert.equal(readBoardOrientation(), 'w');
    assert.equal(saveBoardOrientation('invalid'), 'w');
  });
});

test('saveInteractionPreferences merges partial updates without losing sibling keys', () => {
  withMockStorage((store) => {
    assert.deepEqual(readInteractionPreferences(), { sounds: false, haptics: false, externalLinks: true });
    const afterSound = saveInteractionPreferences({ sounds: true });
    assert.deepEqual(afterSound, { sounds: true, haptics: false, externalLinks: true });
    assert.equal(JSON.parse(store.get(INTERACTION_PREFERENCES_KEY)).sounds, true);
    const afterHaptics = saveInteractionPreferences({ haptics: true });
    assert.deepEqual(afterHaptics, { sounds: true, haptics: true, externalLinks: true });
  });
});
