import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_LANDSCAPE_DESKTOP_MODE,
  IMMERSIVE_REVIEW_PATH,
  LANDSCAPE_DESKTOP_KEY,
  MOBILE_IMMERSIVE_QUERY,
  isImmersiveCoachActive,
  isImmersiveRoute,
  isLandscapeDesktopActive,
  readLandscapeDesktopMode,
  resolveIsMobileViewport,
  resolveSingleAxisChrome,
  saveLandscapeDesktopMode,
  shouldMountGlobalNav
} from './immersive-layout.js';

test('isImmersiveRoute matches /immersive-review with or without trailing slash', () => {
  assert.equal(isImmersiveRoute('/immersive-review'), true);
  assert.equal(isImmersiveRoute('/immersive-review/'), true);
  assert.equal(isImmersiveRoute('immersive-review'), true);
  assert.equal(isImmersiveRoute('/review'), false);
  assert.equal(isImmersiveRoute('/dashboard'), false);
});

test('isImmersiveCoachActive requires an active review and immersive state or route', () => {
  assert.equal(isImmersiveCoachActive({ section: 'review', hasReview: true, reviewImmersive: true }), true);
  assert.equal(isImmersiveCoachActive({ section: 'review', hasReview: true, reviewImmersive: false, pathname: IMMERSIVE_REVIEW_PATH }), true);
  assert.equal(isImmersiveCoachActive({ section: 'review', hasReview: true, reviewImmersive: false, pathname: '/review' }), false);
  assert.equal(isImmersiveCoachActive({ section: 'review', hasReview: false, reviewImmersive: true, pathname: IMMERSIVE_REVIEW_PATH }), false);
  assert.equal(isImmersiveCoachActive({ section: 'dashboard', hasReview: true, reviewImmersive: true, pathname: '/dashboard' }), false);
});

test('shouldMountGlobalNav physically unmounts global nav on mobile immersive mode only', () => {
  assert.equal(shouldMountGlobalNav({ isImmersiveMode: true, isMobileViewport: true }), false);
  assert.equal(shouldMountGlobalNav({ isImmersiveMode: false, isMobileViewport: true }), true);
  assert.equal(shouldMountGlobalNav({ isImmersiveMode: true, isMobileViewport: false }), true);
  assert.equal(shouldMountGlobalNav({ isImmersiveMode: false, isMobileViewport: false }), true);
});

test('resolveSingleAxisChrome enforces one viewport, one navigation axis', () => {
  assert.deepEqual(
    resolveSingleAxisChrome({ isMobileViewport: true, isImmersiveMode: false, desktopShell: 'sidebar' }),
    { axis: 'mobile-bottom', mountDesktopChrome: false, mountMobileTabBar: true }
  );
  assert.deepEqual(
    resolveSingleAxisChrome({ isMobileViewport: true, isImmersiveMode: false, desktopShell: 'topbar' }),
    { axis: 'mobile-bottom', mountDesktopChrome: false, mountMobileTabBar: true }
  );
  assert.deepEqual(
    resolveSingleAxisChrome({ isMobileViewport: true, isImmersiveMode: true, desktopShell: 'sidebar' }),
    { axis: 'none', mountDesktopChrome: false, mountMobileTabBar: false }
  );
  assert.deepEqual(
    resolveSingleAxisChrome({ isMobileViewport: false, isImmersiveMode: false, desktopShell: 'sidebar' }),
    { axis: 'sidebar', mountDesktopChrome: true, mountMobileTabBar: false }
  );
  assert.deepEqual(
    resolveSingleAxisChrome({ isMobileViewport: false, isImmersiveMode: false, desktopShell: 'dock' }),
    { axis: 'dock', mountDesktopChrome: true, mountMobileTabBar: false }
  );
});

test('MOBILE_IMMERSIVE_QUERY stays aligned with mobile.css breakpoint', () => {
  assert.equal(MOBILE_IMMERSIVE_QUERY, '(max-width: 768px)');
});

test('resolveIsMobileViewport enables desktop mode on mobile landscape when setting is on', () => {
  // Mobile portrait always stays in mobile mode.
  assert.equal(resolveIsMobileViewport({ matchesNarrowWidth: true, isLandscape: false, landscapeDesktopMode: true }), true);
  assert.equal(resolveIsMobileViewport({ matchesNarrowWidth: true, isLandscape: false, landscapeDesktopMode: false }), true);

  // Desktop viewport always stays in desktop mode.
  assert.equal(resolveIsMobileViewport({ matchesNarrowWidth: false, matchesMobileLandscape: false, isLandscape: true, landscapeDesktopMode: true }), false);
  assert.equal(resolveIsMobileViewport({ matchesNarrowWidth: false, matchesMobileLandscape: false, isLandscape: true, landscapeDesktopMode: false }), false);

  // Compact phone in landscape (e.g., 667x375): desktop when enabled, mobile when disabled.
  assert.equal(resolveIsMobileViewport({ matchesNarrowWidth: true, matchesMobileLandscape: true, isLandscape: true, landscapeDesktopMode: true }), false);
  assert.equal(resolveIsMobileViewport({ matchesNarrowWidth: true, matchesMobileLandscape: true, isLandscape: true, landscapeDesktopMode: false }), true);

  // Wide phone in landscape (e.g., 844x390): desktop when enabled, mobile when disabled.
  assert.equal(resolveIsMobileViewport({ matchesNarrowWidth: false, matchesMobileLandscape: true, isLandscape: true, landscapeDesktopMode: true }), false);
  assert.equal(resolveIsMobileViewport({ matchesNarrowWidth: false, matchesMobileLandscape: true, isLandscape: true, landscapeDesktopMode: false }), true);
});

test('isLandscapeDesktopActive flags only mobile-sized landscape viewports when enabled', () => {
  assert.equal(isLandscapeDesktopActive({ matchesNarrowWidth: true, matchesMobileLandscape: true, isLandscape: true, landscapeDesktopMode: true }), true);
  assert.equal(isLandscapeDesktopActive({ matchesNarrowWidth: false, matchesMobileLandscape: true, isLandscape: true, landscapeDesktopMode: true }), true);
  assert.equal(isLandscapeDesktopActive({ matchesNarrowWidth: false, matchesMobileLandscape: false, isLandscape: true, landscapeDesktopMode: true }), false);
  assert.equal(isLandscapeDesktopActive({ matchesNarrowWidth: true, matchesMobileLandscape: true, isLandscape: true, landscapeDesktopMode: false }), false);
  assert.equal(isLandscapeDesktopActive({ matchesNarrowWidth: true, matchesMobileLandscape: false, isLandscape: false, landscapeDesktopMode: true }), false);
});

test('landscape desktop mode defaults to true and persists cleanly', () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, val) => store.set(key, String(val))
  };
  assert.equal(DEFAULT_LANDSCAPE_DESKTOP_MODE, true);
  assert.equal(readLandscapeDesktopMode(), true);
  assert.equal(saveLandscapeDesktopMode(false), false);
  assert.equal(store.get(LANDSCAPE_DESKTOP_KEY), 'false');
  assert.equal(readLandscapeDesktopMode(), false);
  assert.equal(saveLandscapeDesktopMode(true), true);
  assert.equal(readLandscapeDesktopMode(), true);
});
