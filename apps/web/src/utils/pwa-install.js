/**
 * Pure PWA & iOS Standalone environment detection helpers.
 *
 * Used by PWAInstallTip to show a quiet iOS Safari Add-to-Home-Screen tip
 * while guaranteeing zero prompt clutter when already running in standalone mode.
 */

export const IOS_INSTALL_TIP_TEXT = 'Tap Share > Add to Home Screen for the native app experience.';
export const PWA_DISMISS_STORAGE_KEY = 'openchesscoach.pwaInstallTipDismissed';

/**
 * Returns true when running in an installed standalone PWA context
 * (iOS Safari `navigator.standalone` or CSS `display-mode: standalone`).
 */
export function isStandaloneDisplay({
  navigatorStandalone = false,
  matchesStandalone = false
} = {}) {
  return Boolean(navigatorStandalone || matchesStandalone);
}

/**
 * Returns true for iOS Safari (iPhone, iPad, iPod, or iPadOS desktop-UA Safari)
 * while excluding iOS Chrome (CriOS), Firefox (FxiOS), Edge (EdgiOS), and Android.
 */
export function isIOSSafari({
  userAgent = '',
  platform = '',
  maxTouchPoints = 0
} = {}) {
  const ua = String(userAgent || '');
  const isIOSDevice = /iPhone|iPad|iPod/i.test(ua)
    || (platform === 'MacIntel' && Number(maxTouchPoints) > 1);
  if (!isIOSDevice) return false;

  const isWebKit = /WebKit/i.test(ua);
  const isNonSafariIOS = /CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo/i.test(ua);
  return isWebKit && !isNonSafariIOS;
}

/**
 * Determines whether the lightweight iOS Add-to-Home-Screen tip should display.
 */
export function shouldShowIOSInstallTip({
  userAgent = '',
  platform = '',
  maxTouchPoints = 0,
  navigatorStandalone = false,
  matchesStandalone = false,
  dismissed = false
} = {}) {
  if (dismissed) return false;
  if (isStandaloneDisplay({ navigatorStandalone, matchesStandalone })) return false;
  return isIOSSafari({ userAgent, platform, maxTouchPoints });
}
