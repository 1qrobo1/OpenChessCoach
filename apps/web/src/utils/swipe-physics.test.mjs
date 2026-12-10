import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  SHEET_DISMISS_DISTANCE_PX,
  TIMELINE_SWIPE_DISTANCE_PX,
  resolveTimelineSwipe,
  shouldDismissBottomSheet
} from './swipe-physics.js';

test('resolveTimelineSwipe maps left swipe to +1 (next move) and right swipe to -1 (previous move)', () => {
  assert.equal(resolveTimelineSwipe({ offsetX: -TIMELINE_SWIPE_DISTANCE_PX, offsetY: 4, velocityX: -120 }), 1);
  assert.equal(resolveTimelineSwipe({ offsetX: TIMELINE_SWIPE_DISTANCE_PX, offsetY: -6, velocityX: 110 }), -1);
  assert.equal(resolveTimelineSwipe({ offsetX: -20, offsetY: 2, velocityX: -480 }), 1);
  assert.equal(resolveTimelineSwipe({ offsetX: 22, offsetY: 0, velocityX: 460 }), -1);
});

test('resolveTimelineSwipe ignores micro-jitters and predominantly vertical pulls', () => {
  assert.equal(resolveTimelineSwipe({ offsetX: -14, offsetY: 0, velocityX: -90 }), 0);
  assert.equal(resolveTimelineSwipe({ offsetX: 18, offsetY: 0, velocityX: 80 }), 0);
  assert.equal(resolveTimelineSwipe({ offsetX: -50, offsetY: -80, velocityX: -200 }), 0);
});

test('shouldDismissBottomSheet dismisses on sufficient downward drag or fast downward flick only', () => {
  assert.equal(shouldDismissBottomSheet({ offsetY: SHEET_DISMISS_DISTANCE_PX, velocityY: 50 }), true);
  assert.equal(shouldDismissBottomSheet({ offsetY: 48, velocityY: 640 }), true);
  assert.equal(shouldDismissBottomSheet({ offsetY: 40, velocityY: 120 }), false);
  assert.equal(shouldDismissBottomSheet({ offsetY: -120, velocityY: -800 }), false);
  assert.equal(shouldDismissBottomSheet({ offsetY: 12, velocityY: 900 }), false);
});
