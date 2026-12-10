import test from 'node:test';
import assert from 'node:assert/strict';
import {
  rubberBandOffset,
  shouldDismissSheet,
  computeBackdropOpacity,
} from '../src/utils/sheet-gesture.js';

test('rubberBandOffset tracks 1:1 downward and applies hyperbolic resistance upward', () => {
  assert.equal(rubberBandOffset(0), 0);
  assert.equal(rubberBandOffset(48), 48);
  assert.equal(rubberBandOffset(160), 160);

  const slightPull = rubberBandOffset(-10, 34);
  const hardPull = rubberBandOffset(-200, 34);
  assert.ok(slightPull < 0 && slightPull > -10, 'slight upward pull is damped');
  assert.ok(hardPull < slightPull && hardPull > -34, 'hard upward pull asymptotically approaches -maxPull');
});

test('shouldDismissSheet dismisses on distance threshold or downward flick velocity', () => {
  assert.equal(shouldDismissSheet({ offsetY: 0, velocityY: 0, sheetHeight: 400 }), false);
  assert.equal(shouldDismissSheet({ offsetY: -12, velocityY: -0.9, sheetHeight: 400 }), false);
  assert.equal(shouldDismissSheet({ offsetY: 50, velocityY: 0.1, sheetHeight: 400 }), false);
  assert.equal(shouldDismissSheet({ offsetY: 120, velocityY: 0.05, sheetHeight: 400 }), true);
  assert.equal(shouldDismissSheet({ offsetY: 32, velocityY: 0.72, sheetHeight: 400 }), true);
  assert.equal(shouldDismissSheet({ offsetY: 14, velocityY: 0.9, sheetHeight: 400 }), false);
});

test('computeBackdropOpacity smoothly dims downward drags and stays opaque on upward pull', () => {
  assert.equal(computeBackdropOpacity(0, 400), 1);
  assert.equal(computeBackdropOpacity(-20, 400), 1);
  const mid = computeBackdropOpacity(200, 400);
  assert.ok(mid > 0.4 && mid < 0.7, `expected mid opacity around 0.56, got ${mid}`);
  assert.equal(computeBackdropOpacity(600, 400), 0.12);
});
