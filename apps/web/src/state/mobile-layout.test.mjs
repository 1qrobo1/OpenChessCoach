import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compactPuzzleModeLabel,
  formatMobileDeckSummary,
  isReviewGamesPanelHidden,
  resolveReviewMobileView
} from './mobile-layout.js';

test('compactPuzzleModeLabel maps all training modes to concise mobile titles', () => {
  assert.equal(compactPuzzleModeLabel('puzzles'), 'Tactics');
  assert.equal(compactPuzzleModeLabel('woodpecker'), 'Woodpecker');
  assert.equal(compactPuzzleModeLabel('shield'), 'Blunder Shield');
  assert.equal(compactPuzzleModeLabel('training'), 'Blunder Fix');
  assert.equal(compactPuzzleModeLabel('conversion'), 'Conversion');
  assert.equal(compactPuzzleModeLabel('unknown'), 'Puzzles');
});

test('resolveReviewMobileView always stays on games list with no mobile board preview page', () => {
  assert.equal(resolveReviewMobileView({ gamesCount: 0, requestedTab: null, hasSelectedGame: false }), 'games');
  assert.equal(resolveReviewMobileView({ gamesCount: 0, requestedTab: 'board', hasSelectedGame: false }), 'games');
  assert.equal(resolveReviewMobileView({ gamesCount: 5, requestedTab: 'games', hasSelectedGame: true }), 'games');
  assert.equal(resolveReviewMobileView({ gamesCount: 5, requestedTab: 'board', hasSelectedGame: true }), 'games');
  assert.equal(resolveReviewMobileView({ gamesCount: 5, requestedTab: null, hasSelectedGame: true }), 'games');
});

test('isReviewGamesPanelHidden keeps phone Games list always interactive even when compact is true', () => {
  assert.equal(isReviewGamesPanelHidden({ compact: true, isPhone: true, mobileGamesOpen: false, activePhoneView: 'games' }), false);
  assert.equal(isReviewGamesPanelHidden({ compact: true, isPhone: true, mobileGamesOpen: false, activePhoneView: 'board' }), false);
  assert.equal(isReviewGamesPanelHidden({ compact: true, isPhone: false, mobileGamesOpen: false, activePhoneView: null }), true);
  assert.equal(isReviewGamesPanelHidden({ compact: true, isPhone: false, mobileGamesOpen: true, activePhoneView: null }), false);
  assert.equal(isReviewGamesPanelHidden({ compact: false, isPhone: false, mobileGamesOpen: false, activePhoneView: null }), false);
});

test('formatMobileDeckSummary produces compact status lines for mobile headers', () => {
  assert.equal(formatMobileDeckSummary({ due: 50, mastered: 0, total: 50 }), '50 due · 0/50 mastered');
  assert.equal(formatMobileDeckSummary({ due: 0, mastered: 12, total: 12 }), 'All caught up · 12/12 mastered');
  assert.equal(formatMobileDeckSummary({ due: 0, mastered: 0, total: 0 }), 'No cards yet');
});
