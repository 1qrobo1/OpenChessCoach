import { useEffect, useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import {
  IOS_INSTALL_TIP_TEXT,
  PWA_DISMISS_STORAGE_KEY,
  isStandaloneDisplay,
  shouldShowIOSInstallTip
} from '../utils/pwa-install.js';

function readDismissed() {
  try {
    return localStorage.getItem(PWA_DISMISS_STORAGE_KEY) === '1';
  } catch (_error) {
    return false;
  }
}

function writeDismissed() {
  try {
    localStorage.setItem(PWA_DISMISS_STORAGE_KEY, '1');
  } catch (_error) {
    // Ignore storage restriction errors in private browsing.
  }
}

/**
 * Lightweight PWA install tip & offline indicator.
 *
 * - On iOS Safari (outside standalone mode): displays a muted #8E929B
 *   dismissible tip instructing the user to Add to Home Screen.
 * - On Chromium browsers firing `beforeinstallprompt`: surfaces a compact
 *   Install App pill that invokes the native prompt.
 * - In standalone mode: renders nothing for install UI.
 */
export function PWAInstallTip() {
  const [dismissed, setDismissed] = useState(readDismissed);
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [standalone, setStandalone] = useState(() => (
    typeof window !== 'undefined' && isStandaloneDisplay({
      navigatorStandalone: Boolean(window.navigator?.standalone),
      matchesStandalone: window.matchMedia?.('(display-mode: standalone)')?.matches
    })
  ));
  const [offline, setOffline] = useState(() => (
    typeof navigator !== 'undefined' && navigator.onLine === false
  ));

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const mql = window.matchMedia?.('(display-mode: standalone)');
    const syncStandalone = () => {
      setStandalone(isStandaloneDisplay({
        navigatorStandalone: Boolean(window.navigator?.standalone),
        matchesStandalone: Boolean(mql?.matches)
      }));
    };
    const onBeforeInstallPrompt = (event) => {
      event.preventDefault();
      setDeferredPrompt(event);
    };
    const onInstalled = () => {
      setDeferredPrompt(null);
      setStandalone(true);
    };
    const onOnline = () => setOffline(false);
    const onOffline = () => setOffline(true);

    syncStandalone();
    mql?.addEventListener?.('change', syncStandalone);
    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    window.addEventListener('appinstalled', onInstalled);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      mql?.removeEventListener?.('change', syncStandalone);
      window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
      window.removeEventListener('appinstalled', onInstalled);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const showIOSTip = typeof window !== 'undefined' && shouldShowIOSInstallTip({
    userAgent: window.navigator?.userAgent || '',
    platform: window.navigator?.platform || '',
    maxTouchPoints: window.navigator?.maxTouchPoints || 0,
    navigatorStandalone: Boolean(window.navigator?.standalone),
    matchesStandalone: standalone,
    dismissed
  });

  const showChromiumInstall = Boolean(deferredPrompt) && !standalone && !dismissed && !showIOSTip;

  const dismiss = () => {
    writeDismissed();
    setDismissed(true);
  };

  const triggerInstall = async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    try {
      const result = await deferredPrompt.userChoice;
      if (result?.outcome === 'accepted') {
        setDeferredPrompt(null);
      }
    } catch (_error) {
      // Ignore canceled prompt errors.
    }
  };

  return (
    <>
      {offline && (
        <div className="occ-offline-pill" role="status" data-testid="pwa-offline-indicator">
          Offline — cached UI shell active
        </div>
      )}
      {showIOSTip && (
        <aside className="occ-pwa-tip" role="note" aria-label="Install app tip" data-testid="ios-install-tip">
          <span className="occ-pwa-tip-icon" aria-hidden="true">
            <Share size={15} />
          </span>
          <span className="occ-pwa-tip-text">{IOS_INSTALL_TIP_TEXT}</span>
          <button
            type="button"
            className="occ-pwa-tip-dismiss"
            data-testid="ios-install-tip-dismiss"
            aria-label="Dismiss install tip"
            onClick={dismiss}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </aside>
      )}
      {showChromiumInstall && (
        <aside className="occ-pwa-tip" role="note" aria-label="Install ChessCoach app" data-testid="pwa-install-prompt">
          <span className="occ-pwa-tip-icon" aria-hidden="true">
            <Download size={15} />
          </span>
          <span className="occ-pwa-tip-text">Install ChessCoach for instant standalone access.</span>
          <button type="button" className="occ-pwa-tip-action" onClick={triggerInstall}>
            Install
          </button>
          <button
            type="button"
            className="occ-pwa-tip-dismiss"
            aria-label="Dismiss install prompt"
            onClick={dismiss}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </aside>
      )}
    </>
  );
}
