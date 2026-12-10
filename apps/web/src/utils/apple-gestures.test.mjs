import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isGestureBlockedTarget,
  computeEdgeBackProgress,
  shouldCommitEdgeBack,
  computePullDownProgress,
  shouldTriggerPullDown,
  computeTabScrubIndex,
  resolveHorizontalSwipeAction
} from './apple-gestures.js';

test('isGestureBlockedTarget protects chessboards, inputs, and horizontal scrollers', () => {
  const boardTarget = { closest: (sel) => (sel.includes('.cm-board-stage') ? {} : null) };
  assert.equal(isGestureBlockedTarget(boardTarget), true);

  const safeTarget = { closest: () => null, parentElement: null, scrollWidth: 300, clientWidth: 300 };
  assert.equal(isGestureBlockedTarget(safeTarget, { horizontal: true }), false);

  const horizRail = {
    closest: () => null,
    scrollWidth: 640,
    clientWidth: 320,
    style: { overflowX: 'auto' },
    parentElement: null
  };
  const railChild = { closest: () => null, scrollWidth: 100, clientWidth: 100, parentElement: horizRail };
  assert.equal(isGestureBlockedTarget(railChild, { horizontal: true }), true);
  assert.equal(isGestureBlockedTarget(railChild, { horizontal: false }), false);
});

test('edge-swipe back progress and commit threshold behave like iOS interactive pop', () => {
  const early = computeEdgeBackProgress(22);
  assert.equal(early.ready, false);
  assert.ok(early.progress > 0 && early.progress < 0.5);

  const committed = computeEdgeBackProgress(92);
  assert.equal(committed.ready, true);
  assert.equal(committed.progress, 1);

  assert.equal(shouldCommitEdgeBack({ offsetX: 80, velocityX: 0.1 }), true);
  assert.equal(shouldCommitEdgeBack({ offsetX: 40, velocityX: 0.65 }), true);
  assert.equal(shouldCommitEdgeBack({ offsetX: 25, velocityX: 0.1 }), false);
});

test('pull-down Spotlight gesture uses rubber-band damping and velocity/distance trigger', () => {
  const small = computePullDownProgress(24);
  assert.equal(small.ready, false);
  assert.ok(small.offsetY > 0 && small.offsetY < 24);

  const deep = computePullDownProgress(180);
  assert.equal(deep.ready, true);
  assert.equal(deep.progress, 1);

  assert.equal(shouldTriggerPullDown({ offsetY: 80, velocityY: 0.1 }), true);
  assert.equal(shouldTriggerPullDown({ offsetY: 50, velocityY: 0.7 }), true);
  assert.equal(shouldTriggerPullDown({ offsetY: 30, velocityY: 0.1 }), false);
});

test('computeTabScrubIndex maps pointer position across iOS Liquid Glass tab bar cleanly', () => {
  assert.equal(computeTabScrubIndex({ clientX: 20, rectLeft: 10, rectWidth: 300, tabCount: 5 }), 0);
  assert.equal(computeTabScrubIndex({ clientX: 160, rectLeft: 10, rectWidth: 300, tabCount: 5 }), 2);
  assert.equal(computeTabScrubIndex({ clientX: 305, rectLeft: 10, rectWidth: 300, tabCount: 5 }), 4);
  // Clamps gracefully outside bounds while scrubbing
  assert.equal(computeTabScrubIndex({ clientX: -50, rectLeft: 10, rectWidth: 300, tabCount: 5 }), 0);
  assert.equal(computeTabScrubIndex({ clientX: 500, rectLeft: 10, rectWidth: 300, tabCount: 5 }), 4);
});

test('resolveHorizontalSwipeAction distinguishes deliberate swipes from vertical scrolling', () => {
  assert.equal(resolveHorizontalSwipeAction({ dx: -84, dy: 12 }), 'left');
  assert.equal(resolveHorizontalSwipeAction({ dx: 90, dy: -15 }), 'right');
  assert.equal(resolveHorizontalSwipeAction({ dx: -44, dy: 4, vx: -0.65 }), 'left');
  // Diagonal vertical scroll should not trigger horizontal tab swipe
  assert.equal(resolveHorizontalSwipeAction({ dx: -70, dy: 65 }), null);
  assert.equal(resolveHorizontalSwipeAction({ dx: 20, dy: 2 }), null);
});
