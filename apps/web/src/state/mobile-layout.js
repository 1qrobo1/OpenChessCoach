// Pure mobile-UX layout helpers shared by redesigned mobile pages.

export const PUZZLE_MOBILE_TITLES = Object.freeze({
  puzzles: 'Tactics',
  woodpecker: 'Woodpecker',
  shield: 'Blunder Shield',
  training: 'Blunder Fix',
  conversion: 'Conversion'
});

export function compactPuzzleModeLabel(mode) {
  return PUZZLE_MOBILE_TITLES[mode] || 'Puzzles';
}

/**
 * Mobile GameReviewHome no longer has an intermediate Board preview page:
 * tapping a game immediately opens the saved review or starts a Fast review.
 * Keep the helper returning 'games' so phone layout stays on the Games list.
 */
export function resolveReviewMobileView() {
  return 'games';
}

/**
 * Determines whether GameReviewHome's Games column should be inert/aria-hidden.
 * On phones, the Games list is the sole GameReviewHome view and stays interactive.
 */
export function isReviewGamesPanelHidden({ compact = false, isPhone = false, mobileGamesOpen = false } = {}) {
  if (isPhone) return false;
  return Boolean(compact && !mobileGamesOpen);
}

export function formatMobileDeckSummary({ due = 0, mastered = 0, total = 0 } = {}) {
  const safeDue = Math.max(0, Number(due) || 0);
  const safeMastered = Math.max(0, Number(mastered) || 0);
  const safeTotal = Math.max(0, Number(total) || 0);
  if (safeTotal === 0) return 'No cards yet';
  if (safeDue === 0) return `All caught up · ${safeMastered}/${safeTotal} mastered`;
  return `${safeDue} due · ${safeMastered}/${safeTotal} mastered`;
}
