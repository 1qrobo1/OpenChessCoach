import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  IOS_INSTALL_TIP_TEXT,
  isIOSSafari,
  isStandaloneDisplay,
  shouldShowIOSInstallTip
} from './pwa-install.js';

const IPHONE_SAFARI_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
const IPHONE_CHROME_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/123.0.0.0 Mobile/15E148 Safari/604.1';
const DESKTOP_CHROME_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36';

test('detects iOS Safari and iPadOS desktop-mode Safari while excluding non-Safari browsers', () => {
  assert.equal(isIOSSafari({ userAgent: IPHONE_SAFARI_UA }), true);
  assert.equal(isIOSSafari({ userAgent: DESKTOP_CHROME_UA.replace('Chrome/123.0.0.0 ', ''), platform: 'MacIntel', maxTouchPoints: 5 }), true);
  assert.equal(isIOSSafari({ userAgent: IPHONE_CHROME_UA }), false);
  assert.equal(isIOSSafari({ userAgent: DESKTOP_CHROME_UA, platform: 'MacIntel', maxTouchPoints: 0 }), false);
});

test('suppresses iOS install tip when running in standalone mode or after dismissal', () => {
  assert.equal(IOS_INSTALL_TIP_TEXT, 'Tap Share > Add to Home Screen for the native app experience.');
  assert.equal(isStandaloneDisplay({ navigatorStandalone: true }), true);
  assert.equal(isStandaloneDisplay({ matchesStandalone: true }), true);
  assert.equal(isStandaloneDisplay({}), false);

  assert.equal(shouldShowIOSInstallTip({ userAgent: IPHONE_SAFARI_UA }), true);
  assert.equal(shouldShowIOSInstallTip({ userAgent: IPHONE_SAFARI_UA, navigatorStandalone: true }), false);
  assert.equal(shouldShowIOSInstallTip({ userAgent: IPHONE_SAFARI_UA, matchesStandalone: true }), false);
  assert.equal(shouldShowIOSInstallTip({ userAgent: IPHONE_SAFARI_UA, dismissed: true }), false);
  assert.equal(shouldShowIOSInstallTip({ userAgent: DESKTOP_CHROME_UA }), false);
});
