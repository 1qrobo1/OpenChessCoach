/**
 * Pure physics thresholds for mobile-native Framer Motion gestures:
 * 1. Horizontal timeline swipe scrubbing (AnalysisWorkspace)
 * 2. Pull-to-dismiss bottom sheets (CommandPalette & secondary modals)
 */

export const MOBILE_SHEET_QUERY = '(max-width: 768px)';

export const TIMELINE_SWIPE_DISTANCE_PX = 42;
export const TIMELINE_SWIPE_VELOCITY_PX_S = 320;

export const SHEET_DISMISS_DISTANCE_PX = 96;
export const SHEET_DISMISS_VELOCITY_PX_S = 520;

export const SHEET_SPRING_TRANSITION = Object.freeze({
  type: 'spring',
  stiffness: 420,
  damping: 36,
  mass: 0.85
});

export const SWIPE_SPRING_TRANSITION = Object.freeze({
  type: 'spring',
  stiffness: 520,
  damping: 38,
  mass: 0.7
});

/**
 * Resolves a horizontal drag gesture into a ply delta for timeline scrubbing.
 * Swiping left (negative X) advances to the next move (+1); swiping right
 * (positive X) steps back to the previous move (-1).
 *
 * @param {{ offsetX?: number, offsetY?: number, velocityX?: number }} gesture
 * @returns {-1 | 0 | 1}
 */
export function resolveTimelineSwipe({ offsetX = 0, offsetY = 0, velocityX = 0 } = {}) {
  const dx = Number(offsetX) || 0;
  const dy = Number(offsetY) || 0;
  const vx = Number(velocityX) || 0;

  // Reject gestures that are predominantly vertical (e.g., pulling drawer handle)
  if (Math.abs(dy) > Math.abs(dx) * 1.15 && Math.abs(dy) > 24) {
    return 0;
  }

  const triggeredByDistance = Math.abs(dx) >= TIMELINE_SWIPE_DISTANCE_PX;
  const triggeredByVelocity = Math.abs(vx) >= TIMELINE_SWIPE_VELOCITY_PX_S && Math.abs(dx) >= 16;

  if (!triggeredByDistance && !triggeredByVelocity) {
    return 0;
  }

  const signal = triggeredByDistance ? dx : vx;
  return signal < 0 ? 1 : -1;
}

/**
 * Determines whether a downward drag/flick on a mobile bottom sheet should
 * dismiss the sheet or snap back to its resting anchor.
 *
 * @param {{ offsetY?: number, velocityY?: number }} gesture
 * @returns {boolean}
 */
export function shouldDismissBottomSheet({ offsetY = 0, velocityY = 0 } = {}) {
  const dy = Number(offsetY) || 0;
  const vy = Number(velocityY) || 0;
  if (dy <= 0) return false;
  if (dy >= SHEET_DISMISS_DISTANCE_PX) return true;
  if (vy >= SHEET_DISMISS_VELOCITY_PX_S && dy >= 36) return true;
  return false;
}
