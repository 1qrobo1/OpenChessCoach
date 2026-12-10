// Pure layout & routing helpers for Mobile State B (Immersive Coach).
// Keeps root navigation unmounting and /immersive-review route detection
// deterministic and unit-testable outside the browser DOM.

export const MOBILE_IMMERSIVE_QUERY = '(max-width: 768px)';
export const MOBILE_LANDSCAPE_QUERY = '(orientation: landscape) and (max-height: 540px) and (max-width: 960px) and (pointer: coarse)';
export const ORIENTATION_LANDSCAPE_QUERY = '(orientation: landscape)';
export const LANDSCAPE_DESKTOP_KEY = 'openchesscoach.landscapeDesktopMode';
export const LANDSCAPE_DESKTOP_EVENT = 'openchesscoach:landscape-desktop';
export const DEFAULT_LANDSCAPE_DESKTOP_MODE = true;
export const IMMERSIVE_REVIEW_PATH = '/immersive-review';

export function readLandscapeDesktopMode() {
  try {
    const raw = localStorage.getItem(LANDSCAPE_DESKTOP_KEY);
    if (raw === null) return DEFAULT_LANDSCAPE_DESKTOP_MODE;
    return raw !== 'false' && raw !== '0';
  } catch (_error) {
    return DEFAULT_LANDSCAPE_DESKTOP_MODE;
  }
}

export function saveLandscapeDesktopMode(enabled) {
  const next = Boolean(enabled);
  try {
    localStorage.setItem(LANDSCAPE_DESKTOP_KEY, next ? 'true' : 'false');
  } catch (_error) {
    // Keep preference in session memory if storage is unavailable.
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(LANDSCAPE_DESKTOP_EVENT, { detail: next }));
  }
  return next;
}

export function isLandscapeDesktopActive({
  matchesNarrowWidth = false,
  matchesMobileLandscape = false,
  isLandscape = false,
  landscapeDesktopMode = DEFAULT_LANDSCAPE_DESKTOP_MODE
} = {}) {
  if (!landscapeDesktopMode) return false;
  return Boolean(isLandscape && (matchesNarrowWidth || matchesMobileLandscape));
}

export function resolveIsMobileViewport({
  matchesNarrowWidth = false,
  matchesMobileLandscape = false,
  isLandscape = false,
  landscapeDesktopMode = DEFAULT_LANDSCAPE_DESKTOP_MODE
} = {}) {
  if (landscapeDesktopMode && isLandscape) {
    return false;
  }
  if (!landscapeDesktopMode && isLandscape && matchesMobileLandscape) {
    return true;
  }
  return Boolean(matchesNarrowWidth);
}

export function readCurrentViewportState(landscapeDesktopMode = readLandscapeDesktopMode()) {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return { isMobileViewport: false, landscapeDesktopActive: false };
  }
  const matchesNarrowWidth = window.matchMedia(MOBILE_IMMERSIVE_QUERY).matches;
  const matchesMobileLandscape = window.matchMedia(MOBILE_LANDSCAPE_QUERY).matches;
  const isLandscape = window.matchMedia(ORIENTATION_LANDSCAPE_QUERY).matches;
  const isMobileViewport = resolveIsMobileViewport({
    matchesNarrowWidth,
    matchesMobileLandscape,
    isLandscape,
    landscapeDesktopMode
  });
  const landscapeDesktopActive = isLandscapeDesktopActive({
    matchesNarrowWidth,
    matchesMobileLandscape,
    isLandscape,
    landscapeDesktopMode
  });
  return { isMobileViewport, landscapeDesktopActive };
}

export function syncViewportModeDocumentAttributes(state = readCurrentViewportState()) {
  if (typeof document === 'undefined') return state;
  const root = document.documentElement;
  root.dataset.viewportMode = state.isMobileViewport ? 'mobile' : 'desktop';
  root.classList.toggle('occ-landscape-desktop', Boolean(state.landscapeDesktopActive));
  return state;
}

export function normalizePathname(pathname) {
  return String(pathname || '').replace(/^\/+|\/+$/g, '').toLowerCase();
}

export function isImmersiveRoute(pathname) {
  return normalizePathname(pathname) === 'immersive-review';
}

export function isImmersiveCoachActive({ section, hasReview, reviewImmersive, pathname = '' }) {
  if (!hasReview) return false;
  if (isImmersiveRoute(pathname)) return true;
  return section === 'review' && Boolean(reviewImmersive);
}

// Returns false whenever the mobile Immersive Coach is active so the root
// App layout physically omits <AppShellNav /> (global header & bottom tab bar)
// from the React tree instead of hiding them with CSS.
export function shouldMountGlobalNav({ isImmersiveMode, isMobileViewport }) {
  return !(Boolean(isImmersiveMode) && Boolean(isMobileViewport));
}

// Enforces the Apple-grade "One Viewport, One Navigation Axis" rule:
// - Mobile immersive coach: zero global navigation chrome
// - Mobile (<= 768px portrait, or landscape when Desktop mode in landscape is off):
//   ONLY the bottom tab bar (zero top bars, zero desktop chrome)
// - Desktop (> 768px, or mobile landscape when Desktop mode in landscape is on):
//   ONLY the active desktop shell (zero mobile tab bar)
export function resolveSingleAxisChrome({ isMobileViewport, isImmersiveMode = false, desktopShell = 'sidebar' }) {
  if (Boolean(isMobileViewport) && Boolean(isImmersiveMode)) {
    return { axis: 'none', mountDesktopChrome: false, mountMobileTabBar: false };
  }
  if (Boolean(isMobileViewport)) {
    return { axis: 'mobile-bottom', mountDesktopChrome: false, mountMobileTabBar: true };
  }
  return { axis: desktopShell || 'sidebar', mountDesktopChrome: true, mountMobileTabBar: false };
}
