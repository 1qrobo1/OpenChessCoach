import { useEffect, useRef, useState } from 'react';
import {
  Folder, PanelLeftClose, PanelLeftOpen, Search, Settings, SlidersHorizontal, Trophy
} from 'lucide-react';
import { pageById, shortcutLabel } from '../state/navigation.js';
import {
  UI_STYLE_EVENT, applySidebarCollapsed, readNavShell, readSidebarCollapsed
} from '../state/ui-styles.js';
import {
  LANDSCAPE_DESKTOP_EVENT,
  LANDSCAPE_DESKTOP_KEY,
  MOBILE_IMMERSIVE_QUERY,
  MOBILE_LANDSCAPE_QUERY,
  ORIENTATION_LANDSCAPE_QUERY,
  readCurrentViewportState,
  resolveSingleAxisChrome
} from '../state/immersive-layout.js';
import { PageIcon, TopBar } from './topbar.jsx';
import { BarEditStrip } from './bar-editor.jsx';
import { BrandLogo, BrandMark } from './BrandLogo.jsx';
import { MobileBottomNav } from './MobileBottomNav.jsx';

function useOutsideDismiss(ref, active, onClose) {
  useEffect(() => {
    if (!active) return undefined;
    const onPointerDown = (e) => { if (!ref.current?.contains(e.target)) onClose(); };
    const onKeyDown = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [ref, active, onClose]);
}

function useFallbackMobileViewport(controlled) {
  const [matches, setMatches] = useState(
    () => readCurrentViewportState().isMobileViewport
  );
  useEffect(() => {
    if (typeof controlled === 'boolean' || typeof window === 'undefined') return undefined;
    const queries = [
      window.matchMedia(MOBILE_IMMERSIVE_QUERY),
      window.matchMedia(MOBILE_LANDSCAPE_QUERY),
      window.matchMedia(ORIENTATION_LANDSCAPE_QUERY)
    ];
    const sync = () => setMatches(readCurrentViewportState().isMobileViewport);
    const onStorage = (event) => { if (event.key === LANDSCAPE_DESKTOP_KEY) sync(); };
    sync();
    queries.forEach((mql) => mql.addEventListener('change', sync));
    window.addEventListener(LANDSCAPE_DESKTOP_EVENT, sync);
    window.addEventListener('storage', onStorage);
    return () => {
      queries.forEach((mql) => mql.removeEventListener('change', sync));
      window.removeEventListener(LANDSCAPE_DESKTOP_EVENT, sync);
      window.removeEventListener('storage', onStorage);
    };
  }, [controlled]);
  return typeof controlled === 'boolean' ? controlled : matches;
}

export function AppShellNav(props) {
  const {
    layout, section, rating, ratingView, onNavigate, onOpenSearch, onOpenSettings,
    editing, onCustomise, onDone, onReset, onGridLock, onGridSize, onReplaceLayout,
    onRestore, announcement, isMobileViewport: controlledMobileViewport
  } = props;

  const isMobileViewport = useFallbackMobileViewport(controlledMobileViewport);
  const [shell, setShell] = useState(readNavShell);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readSidebarCollapsed);
  const [flyoutFolderId, setFlyoutFolderId] = useState(null);
  const flyoutRef = useRef(null);

  useOutsideDismiss(flyoutRef, Boolean(flyoutFolderId), () => setFlyoutFolderId(null));

  useEffect(() => {
    const sync = (event) => {
      const next = event?.detail?.shell || readNavShell();
      setShell(next);
      setSidebarCollapsed(
        typeof event?.detail?.sidebarCollapsed === 'boolean'
          ? event.detail.sidebarCollapsed
          : readSidebarCollapsed()
      );
    };
    window.addEventListener(UI_STYLE_EVENT, sync);
    return () => window.removeEventListener(UI_STYLE_EVENT, sync);
  }, []);

  const toggleSidebarCollapsed = () => {
    const next = !sidebarCollapsed;
    setFlyoutFolderId(null);
    setSidebarCollapsed(next);
    applySidebarCollapsed(next, { persist: true });
  };

  const chrome = resolveSingleAxisChrome({
    isMobileViewport,
    isImmersiveMode: false,
    desktopShell: shell
  });

  // =========================================================================
  // MOBILE (<= 768px): THE iOS NATIVE STANDARD
  // Physically unmount ALL top headers and desktop shells from the React tree.
  // Return ONLY the translucent glass bottom tab bar.
  // =========================================================================
  if (chrome.mountMobileTabBar && !chrome.mountDesktopChrome) {
    return (
      <MobileBottomNav
        section={section}
        searchOpen={Boolean(props.searchOpen)}
        onNavigate={onNavigate}
        onOpenSearch={onOpenSearch}
      />
    );
  }

  // =========================================================================
  // DESKTOP (> 768px): ONE VIEWPORT, ONE NAVIGATION AXIS
  // MobileBottomNav is physically omitted from the desktop React tree.
  // =========================================================================
  if (shell === 'topbar') {
    return <TopBar {...props} />;
  }

  const pinnedPages = layout.items
    .filter((item) => item.key.startsWith('pin:'))
    .map((item) => pageById(item.key.slice(4)))
    .filter(Boolean);

  const folders = layout.items
    .filter((item) => item.key.startsWith('folder:'))
    .map((item) => layout.folders.find((f) => f.id === item.key.split(':')[1]))
    .filter(Boolean);

  const hint = shortcutLabel(layout.search.shortcut, typeof navigator !== 'undefined' ? navigator.platform : '');
  const view = ratingView || { state: 'estimated', label: `Estimated ${rating}`, title: 'Estimated training rating.' };
  const openAccountOrSettings = () => onNavigate(
    view.state === 'not-connected' ? 'settings' : 'account',
    view.state === 'not-connected' ? 'accounts' : undefined
  );

  const editStripNode = editing ? (
    <div className="occ-shell-edit-wrap">
      <BarEditStrip
        layout={layout}
        announcement={announcement}
        onDone={onDone}
        onReset={onReset}
        onGridLock={onGridLock}
        onGridSize={onGridSize}
        onReplaceLayout={onReplaceLayout}
        onRestore={onRestore}
      />
    </div>
  ) : null;

  // =========================================================================
  // 1. FLOATING GLASS DOCK SHELL (Single-axis bottom dock, zero top header)
  // =========================================================================
  if (shell === 'dock') {
    const activeFlyout = folders.find((f) => f.id === flyoutFolderId) || null;
    return (
      <>
        {editStripNode}

        <nav className="occ-dock-wrap" aria-label="Floating workspace dock" data-testid="shell-dock" ref={flyoutRef}>
          {activeFlyout && (
            <div className="occ-dock-flyout" role="menu" aria-label={`${activeFlyout.name} pages`}>
              <span className="occ-menu-eyebrow">{activeFlyout.name}</span>
              {activeFlyout.pages.map((pageId) => {
                const page = pageById(pageId);
                if (!page) return null;
                return (
                  <button
                    key={page.id}
                    type="button"
                    role="menuitem"
                    className={`occ-menu-link${section === page.id ? ' is-active' : ''}`}
                    onClick={() => { setFlyoutFolderId(null); onNavigate(page.id); }}
                  >
                    <PageIcon name={page.icon} size={15} />
                    <span>{page.label}</span>
                  </button>
                );
              })}
            </div>
          )}
          <div className="occ-dock-bar">
            <button
              type="button"
              className="occ-dock-brand"
              onClick={() => onNavigate('dashboard')}
              title="OpenChessCoach — Today"
              aria-label="OpenChessCoach home"
            >
              <BrandMark size={24} />
            </button>
            <button
              type="button"
              className={`occ-dock-item${section === 'dashboard' ? ' is-active' : ''}`}
              aria-current={section === 'dashboard' ? 'page' : undefined}
              onClick={() => onNavigate('dashboard')}
            >
              <PageIcon name="home" size={17} />
              <span>Today</span>
            </button>
            {pinnedPages.filter((p) => p.id !== 'dashboard').map((page) => (
              <button
                key={page.id}
                type="button"
                className={`occ-dock-item${section === page.id ? ' is-active' : ''}`}
                aria-current={section === page.id ? 'page' : undefined}
                onClick={() => onNavigate(page.id)}
              >
                <PageIcon name={page.icon} size={17} />
                <span>{page.label}</span>
              </button>
            ))}
            <span className="occ-dock-divider" aria-hidden="true" />
            {folders.map((folder) => (
              <button
                key={folder.id}
                type="button"
                className={`occ-dock-item${flyoutFolderId === folder.id ? ' is-active' : ''}`}
                aria-expanded={flyoutFolderId === folder.id}
                onClick={() => setFlyoutFolderId((cur) => (cur === folder.id ? null : folder.id))}
              >
                <Folder size={17} aria-hidden="true" />
                <span>{folder.name}</span>
              </button>
            ))}
            <button
              type="button"
              className="occ-dock-item"
              onClick={onOpenSearch}
              title={`Search (${hint})`}
              aria-label={`Search (${hint})`}
            >
              <Search size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="occ-dock-item"
              onClick={openAccountOrSettings}
              title={view.title}
              aria-label={view.label}
            >
              <Trophy size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={`occ-dock-item${section === 'settings' ? ' is-active' : ''}`}
              onClick={onOpenSettings}
              title="Settings"
              aria-label="Settings"
            >
              <Settings size={17} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="occ-dock-item"
              onClick={onCustomise}
              title="Customise layout"
              aria-label="Customise layout"
            >
              <SlidersHorizontal size={16} aria-hidden="true" />
            </button>
          </div>
        </nav>
      </>
    );
  }

  // =========================================================================
  // 2. COLLAPSIBLE LEFT SIDEBAR SHELL (Expands to 236px or collapses to 72px)
  // =========================================================================
  const activeFlyout = folders.find((f) => f.id === flyoutFolderId) || null;
  const coreSidebarLinks = [
    { id: 'dashboard', label: 'Dashboard', icon: 'home', onClick: () => onNavigate('dashboard') },
    { id: 'review', label: 'Review', icon: 'chart', onClick: () => onNavigate('review') },
    { id: 'settings', label: 'Settings', icon: 'settings', onClick: onOpenSettings }
  ];

  if (sidebarCollapsed) {
    return (
      <>
        <aside
          className="occ-sidebar is-collapsed"
          aria-label="Workspace navigation"
          data-testid="shell-sidebar"
          data-collapsed="true"
          ref={flyoutRef}
        >
          <div className="occ-sidebar-head is-collapsed">
            <button
              type="button"
              className="occ-rail-brand"
              onClick={() => onNavigate('dashboard')}
              title="OpenChessCoach — Today"
              aria-label="OpenChessCoach home"
            >
              <BrandMark size={26} />
            </button>
            <button
              type="button"
              className="occ-sidebar-collapse-btn"
              data-testid="sidebar-collapse-toggle"
              onClick={toggleSidebarCollapsed}
              title="Expand sidebar"
              aria-label="Expand sidebar"
              aria-expanded="false"
            >
              <PanelLeftOpen size={17} aria-hidden="true" />
            </button>
          </div>

          <button
            type="button"
            className="occ-rail-btn"
            data-testid="sidebar-command-trigger"
            onClick={onOpenSearch}
            title={`Search (${hint})`}
            aria-label={`Open Command Palette (${hint})`}
          >
            <Search size={18} aria-hidden="true" />
          </button>

          <nav className="occ-rail-nav" aria-label="Primary navigation">
            <button
              type="button"
              className={`occ-rail-btn${section === 'dashboard' ? ' is-active' : ''}`}
              title="Dashboard"
              aria-label="Dashboard"
              aria-current={section === 'dashboard' ? 'page' : undefined}
              onClick={() => onNavigate('dashboard')}
            >
              <PageIcon name="home" size={18} />
            </button>
            {pinnedPages.filter((p) => p.id !== 'dashboard').map((page) => (
              <button
                key={page.id}
                type="button"
                className={`occ-rail-btn${section === page.id ? ' is-active' : ''}`}
                title={page.label}
                aria-label={page.label}
                aria-current={section === page.id ? 'page' : undefined}
                onClick={() => onNavigate(page.id)}
              >
                <PageIcon name={page.icon} size={18} />
              </button>
            ))}

            {folders.length > 0 && <div className="occ-rail-sep" aria-hidden="true" />}

            {folders.map((folder) => (
              <button
                key={folder.id}
                type="button"
                className={`occ-rail-btn${flyoutFolderId === folder.id ? ' is-active' : ''}`}
                title={`${folder.name} folder`}
                aria-label={`${folder.name} folder`}
                aria-expanded={flyoutFolderId === folder.id}
                onClick={() => setFlyoutFolderId((cur) => (cur === folder.id ? null : folder.id))}
              >
                <Folder size={18} aria-hidden="true" />
              </button>
            ))}
          </nav>

          <div className="occ-rail-foot">
            <button
              type="button"
              className="occ-rail-btn"
              onClick={openAccountOrSettings}
              title={view.label}
              aria-label={view.label}
            >
              <Trophy size={17} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={`occ-rail-btn${section === 'settings' ? ' is-active' : ''}`}
              onClick={onOpenSettings}
              title="Settings"
              aria-label="Settings"
            >
              <Settings size={18} aria-hidden="true" />
            </button>
          </div>

          {activeFlyout && (
            <div className="occ-rail-flyout" role="menu" aria-label={`${activeFlyout.name} pages`}>
              <span className="occ-menu-eyebrow">{activeFlyout.name}</span>
              {activeFlyout.pages.map((pageId) => {
                const page = pageById(pageId);
                if (!page) return null;
                return (
                  <button
                    key={page.id}
                    type="button"
                    role="menuitem"
                    className={`occ-menu-link${section === page.id ? ' is-active' : ''}`}
                    onClick={() => { setFlyoutFolderId(null); onNavigate(page.id); }}
                  >
                    <PageIcon name={page.icon} size={15} />
                    <span>{page.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </aside>
        {editStripNode}
      </>
    );
  }

  return (
    <>
      <aside
        className="occ-sidebar"
        aria-label="Workspace navigation"
        data-testid="shell-sidebar"
        data-collapsed="false"
      >
        <div className="occ-sidebar-head">
          <button
            type="button"
            className="occ-sidebar-brand"
            onClick={() => onNavigate('dashboard')}
            aria-label="OpenChessCoach home"
          >
            <BrandLogo size={20} />
          </button>
          <button
            type="button"
            className="occ-sidebar-collapse-btn"
            data-testid="sidebar-collapse-toggle"
            onClick={toggleSidebarCollapsed}
            title="Collapse sidebar"
            aria-label="Collapse sidebar"
            aria-expanded="true"
          >
            <PanelLeftClose size={17} aria-hidden="true" />
          </button>
        </div>

        <button
          type="button"
          className="occ-sidebar-search"
          data-testid="sidebar-command-trigger"
          onClick={onOpenSearch}
          aria-label={`Open Command Palette (${hint})`}
        >
          <Search size={15} aria-hidden="true" />
          <span>Jump to…</span>
          <kbd className="occ-kbd">{hint}</kbd>
        </button>

        <nav className="occ-sidebar-nav" aria-label="Primary navigation">
          <div className="occ-sidebar-group">
            <span className="occ-sidebar-group-title">Core</span>
            {coreSidebarLinks.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`occ-sidebar-link${section === item.id ? ' is-active' : ''}`}
                aria-current={section === item.id ? 'page' : undefined}
                onClick={item.onClick}
              >
                <PageIcon name={item.icon} size={16} />
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        </nav>

        <div className="occ-sidebar-foot">
          <button type="button" className="occ-sidebar-rating" onClick={openAccountOrSettings} title={view.title}>
            <Trophy size={15} aria-hidden="true" />
            <span>{view.label}</span>
          </button>
        </div>
      </aside>
      {editStripNode}
    </>
  );
}
