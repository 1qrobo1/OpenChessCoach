import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { ChevronLeft, Search } from 'lucide-react';
import { fetchEngineHealth, requestReview } from './api/client.js';
import { useEdgeSwipeBack, useHorizontalSwipe, usePullDownAction } from './utils/apple-gestures.js';
import { useSheetSwipeDismiss } from './utils/sheet-gesture.js';
import { canUseClientWorkerEngine } from './engine/stockfish-worker-pool.js';
import {
  findSavedReview, mergeReviewLibraries, nextReviewId, normalizeLibraryLimit, persistLibrary, pgnKey, readAISettings,
  readLibraryLimit, readReviewDatabase, readStoredLibrary, readTrainingProgress, saveAISettings,
  saveLibraryLimit, saveTrainingProgress
} from './state/library.js';
import { useAccountSync } from './state/account-sync.js';
import { useGameImport } from './state/game-import.js';
import { gameFromReview, gamesFromLibrary, mergeGames, migrateGames, persistGames, readStoredGames } from './state/game-library.js';
import { trainingLibraryFor } from './state/training-accounts.js';
import { ReviewPage } from './components/review.jsx';
import { AnalysisWorkspace } from './components/analysis.jsx';
import { LibraryPage } from './components/shared.jsx';
import { AppShellNav } from './components/AppShellNav.jsx';
import { CodebaseExportToast } from './components/CodebaseExportToast.jsx';
import { CommandPalette } from './components/command-menu.jsx';
import { PWAInstallTip } from './components/PWAInstallTip.jsx';
import { registerSW } from 'virtual:pwa-register';
import { pathToSection, sectionToPath, titleForSection } from './routes/flat-routes.js';
import {
  IMMERSIVE_REVIEW_PATH,
  LANDSCAPE_DESKTOP_EVENT,
  LANDSCAPE_DESKTOP_KEY,
  MOBILE_IMMERSIVE_QUERY,
  MOBILE_LANDSCAPE_QUERY,
  ORIENTATION_LANDSCAPE_QUERY,
  isImmersiveCoachActive,
  isImmersiveRoute,
  readCurrentViewportState,
  shouldMountGlobalNav,
  syncViewportModeDocumentAttributes
} from './state/immersive-layout.js';
import {
  NAV_PAGES, addFolder, defaultLayout, deleteFolder, matchesShortcut, moveItem, readNavLayoutResult,
  removeItem, renameFolder, resizeItem, restoreItem, saveNavLayout, setFolderPages, setGrid,
  setIconOnly, setShortcut, setSlashToggle, togglePin
} from './state/navigation.js';
import { itemLabel } from './components/bar-editor.jsx';
import { todayKey } from './utils/dates.js';
import { SparringPage } from './pages/sparring.jsx';
import { CoachPage, SettingsPage } from './pages/coach.jsx';
import { DailyPlanPage, DnaPage, LeaderboardPage } from './pages/insights.jsx';
import { OpeningsPage } from './pages/openings.jsx';
import { PuzzleTrainingPage } from './pages/puzzles.jsx';
import { PuzzleAnalysisPage } from './pages/puzzleAnalysis.jsx';
import { AnalysisBoardPage } from './pages/analysis-board.jsx';
import { addPuzzleReview, readPuzzleReviews, removePuzzleReview, writePuzzleReviews } from './state/puzzle-reviews.js';
import { PlayerAccountPage } from './pages/player-account.jsx';
import { DashboardPage } from './pages/dashboard.jsx';
import { CoursesPage } from './pages/courses.jsx';
import { StyleStudioPage } from './pages/style-studio.jsx';
import {
  EndgameHubPage,
  EvalDrillPage,
  GrandmasterTelemetryPage,
  IntuitionStormPage,
  ManeuversFlowPage,
  OpeningWeaknessPage,
  PacingAnalyticsPage,
  PositionMatrixPage,
  ProphylaxisEnginePage,
  TacticalAuditPage,
  VisualizationGridPage
} from './pages/command-modules.jsx';
import { migrateReportPracticeStorage } from './state/report-progress.js';
import { hydrateUiAppearance } from './state/ui-styles.js';
import '@fontsource/plus-jakarta-sans/400.css';
import '@fontsource/plus-jakarta-sans/500.css';
import '@fontsource/plus-jakarta-sans/600.css';
import '@fontsource/plus-jakarta-sans/700.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import '@fontsource/ibm-plex-mono/600.css';
import './styles.css';
import './navigation.css';
import './navigation-pages.css';
import './account.css';
import './review.css';
import './game-review-home.css';
import './typography.css';
import './layout-fixes.css';
import './ui-styles.css';
import './mobile.css';
import './settings-unified.css';
import './workspace-consistency.css';
import './codebase-export-toast.css';
import '@liqui-design/glass/tokens.css';
import '@liqui-design/glass/styles.css';
import './mobile-liquid-glass.css';
import { LiquiThemeProvider } from '@liqui-design/glass';

// Run before React reads training progress for the first time: older builds
// stored Report-card drills inside the puzzle-training store. The migration is
// idempotent and leaves a byte-identical training store when there is nothing
// to move.
migrateReportPracticeStorage();
hydrateUiAppearance();
syncViewportModeDocumentAttributes();
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  registerSW({ immediate: true });
}

class AppErrorBoundary extends React.Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  render() {
    if (this.state.error) {
      return <main className="main"><section className="page"><div className="error">Review failed to render: {this.state.error.message}</div></section></main>;
    }
    return this.props.children;
  }
}

function App() {
  const location = useLocation();
  const routerNavigate = useNavigate();
  const section = pathToSection(location.pathname);
  const routeParts = location.pathname.replace(/^\/+|\/+$/g, '').split('/');
  const [settingsSection, setSettingsSection] = useState(() => (routeParts[0] === 'settings' && routeParts[1] ? routeParts[1] : 'review'));
  const [reviewImmersive, setReviewImmersive] = useState(() => isImmersiveRoute(location.pathname));
  const [reviewImmersivePly, setReviewImmersivePly] = useState(-1);
  const [isMobileViewport, setIsMobileViewport] = useState(
    () => syncViewportModeDocumentAttributes(readCurrentViewportState()).isMobileViewport
  );
  const [navLayout, setNavLayout] = useState(() => readNavLayoutResult().layout);
  const [searchOpen, setSearchOpen] = useState(false);
  const [editingBar, setEditingBar] = useState(false);
  const [selectedBarKey, setSelectedBarKey] = useState(null);
  const [barAnnouncement, setBarAnnouncement] = useState('');
  const barLabel = (key) => itemLabel(navLayout, key);
  const [pgn, setPgn] = useState('');
  const [review, setReview] = useState(null);
  const [reviewingGame, setReviewingGame] = useState(null);
  const [reviewProgress, setReviewProgress] = useState(null);
  const [reviewFocusKey, setReviewFocusKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [library, setLibrary] = useState(readStoredLibrary);
  const [games, setGames] = useState(() => migrateGames(readStoredLibrary(), readStoredGames()));
  const [libraryLimit, setLibraryLimit] = useState(readLibraryLimit);
  const libraryRef = useRef(library);
  libraryRef.current = library;
  const [libraryReady, setLibraryReady] = useState(false);
  const [libraryLoadError, setLibraryLoadError] = useState('');
  const [storageWarning, setStorageWarning] = useState('');
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchStatus, setBatchStatus] = useState(null);
  const batchBusyRef = useRef(false);
  const batchAbortRef = useRef(null);
  const cancelBatchRef = useRef(false);
  const lastPublishRef = useRef(0);

  useEffect(() => () => {
    cancelBatchRef.current = true;
    batchAbortRef.current?.abort();
    batchAbortRef.current = null;
  }, []);
  const [trainingProgress, setTrainingProgress] = useState(readTrainingProgress);
  const [puzzleReviews, setPuzzleReviews] = useState(readPuzzleReviews);
  const [puzzleAnalysis, setPuzzleAnalysis] = useState(null);
  const [analysisHandoff, setAnalysisHandoff] = useState(null);
  const accountSync = useAccountSync(trainingProgress);
  const addImportedGames = React.useCallback((incoming) => {
    if (!incoming?.length) return;
    setGames((current) => mergeGames(current, incoming));
  }, []);
  const gameImport = useGameImport({
    accounts: accountSync.accounts,
    onAddGames: addImportedGames,
    games
  });
  const autoSyncedAccountsRef = useRef('');
  const connectedAccountSignature = useMemo(
    () => (accountSync.accounts || []).map((account) => `${account.id}:${account.provider}:${account.username}`).sort().join('|'),
    [accountSync.accounts]
  );
  useEffect(() => {
    if (!connectedAccountSignature || autoSyncedAccountsRef.current === connectedAccountSignature) return;
    autoSyncedAccountsRef.current = connectedAccountSignature;
    void gameImport.syncAll({ force: false });
  }, [connectedAccountSignature, gameImport.syncAll]);
  const trainingLibrary = useMemo(
    () => trainingLibraryFor(library, accountSync.settings),
    [library, accountSync.settings]
  );
  const [aiSettings, setAISettings] = useState(readAISettings);
  const [aiOnboardingOpen, setAIOnboardingOpen] = useState(false);
  useEffect(() => {
    document.title = titleForSection(section);
  }, [section]);
  useEffect(() => {
    setReviewImmersive(isImmersiveRoute(location.pathname));
    const parts = location.pathname.replace(/^\/+|\/+$/g, '').split('/');
    if (parts[0] === 'settings' && parts[1]) {
      setSettingsSection(parts[1]);
    }
  }, [location.pathname]);

  useEffect(() => {
    let active = true;
    readReviewDatabase().catch((error) => {
      if (active) setLibraryLoadError(error.message || 'Could not restore saved reviews from browser storage.');
      return [];
    }).then((saved) => {
      if (!active) return;
      const merged = mergeReviewLibraries(libraryRef.current, saved);
      libraryRef.current = merged;
      setLibrary(merged);
      setGames((current) => mergeGames(current, gamesFromLibrary(merged)));
      setLibraryReady(true);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!libraryReady) return;
    persistLibrary(library).then(setStorageWarning);
  }, [library, libraryReady]);
  useEffect(() => {
    if (!libraryReady) return;
    setGames((current) => {
      const existingKeys = new Set();
      for (const game of current) {
        if (game?.sourceKey) existingKeys.add(game.sourceKey);
      }
      const missing = [];
      for (const item of library) {
        const key = item?.sourceKey || '';
        if (key && existingKeys.has(key)) continue;
        const converted = gameFromReview(item);
        if (converted) missing.push(converted);
      }
      if (!missing.length) return current;
      const next = mergeGames(current, missing);
      if (next.length === current.length && next.every((game, index) => game.key === current[index]?.key && game.sourceKey === current[index]?.sourceKey)) return current;
      return next;
    });
  }, [library, libraryReady]);
  const gamesSaveRef = useRef(games);
  gamesSaveRef.current = games;
  useEffect(() => {
    const timer = window.setTimeout(() => { persistGames(gamesSaveRef.current); }, 350);
    return () => window.clearTimeout(timer);
  }, [games]);
  useEffect(() => {
    const flush = () => { persistGames(gamesSaveRef.current); };
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, []);
  useEffect(() => { saveLibraryLimit(libraryLimit); }, [libraryLimit]);
  useEffect(() => {
    saveTrainingProgress(trainingProgress);
  }, [trainingProgress]);
  useEffect(() => {
    saveAISettings(aiSettings);
  }, [aiSettings]);
  useEffect(() => { saveNavLayout(navLayout); }, [navLayout]);
  // One keyboard layer for the shell: the remappable search shortcut, the
  // optional slash alias, and g-then-letter page jumps (the hints the palette
  // shows). Typing in a field keeps the key.
  useEffect(() => {
    let pendingGoto = false;
    let resetTimer = 0;
    const onKeyDown = (event) => {
      const target = event.target;
      const typing = target instanceof HTMLElement && (
        target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
      const isPrimaryPaletteKey = (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k';
      if (isPrimaryPaletteKey || matchesShortcut(event, navLayout.search.shortcut)) {
        event.preventDefault();
        setSearchOpen((current) => !current);
        return;
      }
      const dialogOpen = Boolean(document.querySelector('.occ-palette, .ai-onboarding-backdrop, [role="dialog"]'));
      if (!typing && !dialogOpen && navLayout.search.slash && event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault();
        setSearchOpen(true);
        return;
      }
      if (typing || dialogOpen || event.metaKey || event.ctrlKey || event.altKey) return;
      if (!pendingGoto && event.key.toLowerCase() === 'g') {
        pendingGoto = true;
        window.clearTimeout(resetTimer);
        resetTimer = window.setTimeout(() => { pendingGoto = false; }, 1200);
        return;
      }
      if (!pendingGoto) return;
      const page = NAV_PAGES.find((entry) => entry.hint === event.key.toLowerCase());
      pendingGoto = false;
      window.clearTimeout(resetTimer);
      if (page) { event.preventDefault(); navigate(page.id); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => { window.removeEventListener('keydown', onKeyDown); window.clearTimeout(resetTimer); };
  }, [navLayout.search]);
  useEffect(() => {
    const queries = [
      window.matchMedia(MOBILE_IMMERSIVE_QUERY),
      window.matchMedia(MOBILE_LANDSCAPE_QUERY),
      window.matchMedia(ORIENTATION_LANDSCAPE_QUERY)
    ];
    const syncViewport = () => {
      const next = syncViewportModeDocumentAttributes(readCurrentViewportState());
      setIsMobileViewport(next.isMobileViewport);
    };
    const onStorage = (event) => {
      if (event.key === LANDSCAPE_DESKTOP_KEY) syncViewport();
    };
    syncViewport();
    queries.forEach((mql) => mql.addEventListener('change', syncViewport));
    window.addEventListener(LANDSCAPE_DESKTOP_EVENT, syncViewport);
    window.addEventListener('storage', onStorage);
    return () => {
      queries.forEach((mql) => mql.removeEventListener('change', syncViewport));
      window.removeEventListener(LANDSCAPE_DESKTOP_EVENT, syncViewport);
      window.removeEventListener('storage', onStorage);
    };
  }, []);
  useEffect(() => {
    if (!reviewImmersive || review || !libraryReady) return;
    if (library.length > 0 && library[0]?.review) {
      setReview(library[0].review);
    } else {
      setReviewImmersive(false);
      if (isImmersiveRoute(location.pathname)) {
        routerNavigate('/review', { replace: true });
      }
    }
  }, [reviewImmersive, review, libraryReady, library, location.pathname, routerNavigate]);
  const enterImmersiveReview = (ply = -1) => {
    setReviewImmersivePly(typeof ply === 'number' ? ply : -1);
    setReviewImmersive(true);
    if (!isImmersiveRoute(location.pathname)) {
      routerNavigate(IMMERSIVE_REVIEW_PATH);
    }
  };
  const exitImmersiveReview = () => {
    setReviewImmersive(false);
    setReviewImmersivePly(-1);
    if (isImmersiveRoute(location.pathname)) {
      routerNavigate('/review');
    }
  };
  const navigate = (nextTarget, settingsTarget) => {
    if (nextTarget === 'immersive-review' || nextTarget === IMMERSIVE_REVIEW_PATH) {
      enterImmersiveReview(-1);
      return;
    }
    const targetPath = sectionToPath(nextTarget, settingsTarget);
    const resolvedSection = pathToSection(targetPath);
    if (resolvedSection === 'settings') {
      const targetTab = nextTarget === 'settings-navigation' ? 'navigation' : (settingsTarget || targetPath.split('/')[2] || 'review');
      setSettingsSection(targetTab);
    }
    if (resolvedSection === 'review') setReviewFocusKey('');
    setReviewImmersive(false);
    routerNavigate(targetPath);
  };

  // Edit-mode actions announce through one live region; the bar itself stays
  // free of storage details so it can render the same layout the settings page
  // and the imported file use.
  const removeBarItem = (key) => {
    const label = barLabel(key);
    setNavLayout((current) => removeItem(current, key));
    setSelectedBarKey(null);
    setBarAnnouncement(label + ' removed. Add it back from the tray.');
  };
  const moveBarItem = (key, target, announceMove = false) => {
    setNavLayout((current) => moveItem(current, key, target));
    if (announceMove) setBarAnnouncement(barLabel(key) + ' moved to position ' + (target + 1) + '.');
  };
  const resizeBarItem = (key, width, quiet = false) => {
    setNavLayout((current) => resizeItem(current, key, width));
    if (!quiet) setBarAnnouncement(barLabel(key) + ' is ' + Math.round(width) + ' pixels wide.');
  };
  const toggleBarIconOnly = (key, iconOnly) => {
    setNavLayout((current) => setIconOnly(current, key, iconOnly));
    setBarAnnouncement(barLabel(key) + (iconOnly ? ' is icon only.' : ' shows its label.'));
  };
  const restoreBarItem = (key) => {
    setNavLayout((current) => restoreItem(current, key));
    setBarAnnouncement(barLabel(key) + ' added back to the bar.');
  };
  const setBarGrid = ({ lock, size } = {}) => {
    setNavLayout((current) => setGrid(current, { lock, size }));
    if (typeof lock === 'boolean') setBarAnnouncement(lock ? 'Grid lock on.' : 'Grid lock off.');
    if (size) setBarAnnouncement('Grid set to ' + size + ' pixels.');
  };
  const startBarEditing = () => {
    setEditingBar(true);
    setBarAnnouncement('Top bar edit mode. Tab to an item, arrows move it.');
  };
  const finishBarEditing = () => {
    setEditingBar(false);
    setSelectedBarKey(null);
    setBarAnnouncement('Top bar saved in this browser.');
  };
  const reorderPins = (from, to) => setNavLayout((current) => {
    const fromKey = 'pin:' + current.pinned[from];
    const toKey = 'pin:' + current.pinned[to];
    if (!current.pinned[from] || !current.pinned[to]) return current;
    const targetIndex = current.items.findIndex((item) => item.key === toKey);
    return targetIndex < 0 ? current : moveItem(current, fromKey, targetIndex);
  });
  const requestAIFeature = (feature) => {
    if (!aiSettings.setupComplete) { setAIOnboardingOpen(true); return false; }
    return Boolean(aiSettings.enabled && aiSettings.features[feature]);
  };
  const chooseAIOnboarding = (enabled) => {
    setAISettings((current) => ({ ...current, setupComplete: true, enabled }));
    setAIOnboardingOpen(false);
  };

  const reviewAndSave = async (sourcePgn, metadata = {}, queue = 'interactive', options = {}) => {
    if (!String(sourcePgn || '').trim()) throw new Error('The game has no PGN to review.');
    const sourceKey = pgnKey(sourcePgn);
    const existing = findSavedReview(libraryRef.current, sourceKey);
    if (existing && !options.force) return { review: existing.review, cached: true };

    const handleSyzygyUpdate = (patchedReview) => {
      if (!patchedReview) return;
      const updatedLibrary = libraryRef.current.map((item) => (
        item.sourceKey === sourceKey || pgnKey(item.review?.pgn) === sourceKey
          ? { ...item, review: patchedReview }
          : item
      ));
      libraryRef.current = updatedLibrary;
      setLibrary(updatedLibrary);
      setReview((current) => (current && pgnKey(current.pgn) === sourceKey ? patchedReview : current));
      options.onSyzygyUpdate?.(patchedReview);
    };

    const data = await requestReview(sourcePgn, queue, {
      ...options,
      deferSyzygy: options.deferSyzygy ?? (queue === 'interactive'),
      onSyzygyUpdate: handleSyzygyUpdate
    });

    const saved = {
      id: nextReviewId(libraryRef.current),
      sourceKey,
      title: `${data.headers?.White || 'White'} vs ${data.headers?.Black || 'Black'}`,
      ...(metadata.importSource ? {
        importSource: metadata.importSource,
        username: metadata.username,
        externalId: metadata.id || metadata.url,
        ...(metadata.accountId ? { accountId: metadata.accountId } : {}),
        ...(metadata.accountLabel ? { accountLabel: metadata.accountLabel } : {})
      } : {}),
      review: data
    };
    // Never drop older reviews when the target is reached. The library page
    // warns when the target is exceeded and offers an explicit trim action.
    const nextLibrary = [saved, ...libraryRef.current.filter((item) => !findSavedReview([item], sourceKey))];
    libraryRef.current = nextLibrary;
    setLibrary(nextLibrary);
    return { review: data, cached: false };
  };

  const recordPuzzleReview = (record) => setPuzzleReviews((current) => {
    const next = addPuzzleReview(current, record);
    writePuzzleReviews(next);
    return next;
  });
  const deletePuzzleReview = (id) => setPuzzleReviews((current) => {
    const next = removePuzzleReview(current, id);
    writePuzzleReviews(next);
    return next;
  });
  const openPuzzleAnalysis = (record, returnTo = 'puzzles') => {
    const resolvedReturnTo = record?.returnTo || returnTo || 'puzzles';
    setPuzzleAnalysis({ ...record, returnTo: resolvedReturnTo });
    setAnalysisHandoff({
      id: Date.now(),
      fen: record?.prevFen || record?.fen || '',
      orientation: record?.orientation === 'b' ? 'b' : 'w',
      solutionLine: Array.isArray(record?.solutionLine) ? record.solutionLine : [],
      solution: Array.isArray(record?.solution) ? record.solution : [],
      puzzle: {
        title: record?.title || 'Puzzle analysis',
        source: record?.source || 'Puzzle',
        solved: Boolean(record?.solved),
        reason: record?.reason || '',
        solutionSan: Array.isArray(record?.solutionSan) ? record.solutionSan : [],
        playedLine: Array.isArray(record?.playedLine) ? record.playedLine : [],
        themes: Array.isArray(record?.themes) ? record.themes : [],
        rating: record?.rating || null,
        coachSummary: record?.coachSummary || null,
        returnTo: resolvedReturnTo
      }
    });
    navigate('analysis');
  };
  const completeDailyTask = (taskId) => setTrainingProgress((current) => {
    const key = todayKey();
    const items = current.daily?.[key] || [];
    return items.includes(taskId) ? current : { ...current, daily: { ...current.daily, [key]: [...items, taskId] } };
  });
  const runReview = async (sourcePgn = pgn, metadata = {}, options = {}) => {
    if (!String(sourcePgn || '').trim()) { setMessage('Add moves to the board or import a PGN before starting a review.'); return { ok: false, error: 'The game has no moves.' }; }
    setBusy(true); setMessage(''); setReviewProgress(null);
    try {
      const result = await reviewAndSave(sourcePgn, metadata, 'interactive', {
        ...options,
        onProgress: (progress) => setReviewProgress(progress)
      });
      setReview(result.review);
      setReviewImmersive(false);
      setReviewImmersivePly(-1);
      setReviewingGame(null);
      setReviewProgress(null);
      return { ok: true, review: result.review };
    } catch (error) {
      setMessage(error.message);
      setReviewingGame(null);
      setReviewProgress(null);
      return { ok: false, error: error.message, hint: error.hint };
    } finally { setBusy(false); }
  };

  const runHomeReview = async (sourcePgn, metadata = {}, options = {}) => {
    setReviewingGame({ pgn: sourcePgn, ...metadata, fastMode: options?.fastMode });
    return runReview(sourcePgn, metadata, options);
  };

  const reReviewStandard = async (targetReview) => {
    const sourcePgn = targetReview?.pgn;
    if (!sourcePgn) return { ok: false, error: 'The game has no PGN to re-review.' };
    const sourceKey = pgnKey(sourcePgn);
    const saved = findSavedReview(libraryRef.current, sourceKey);
    const metadata = saved ? {
      importSource: saved.importSource,
      username: saved.username,
      id: saved.externalId,
      accountId: saved.accountId,
      accountLabel: saved.accountLabel
    } : {};
    return runHomeReview(sourcePgn, metadata, { fastMode: false, force: true });
  };

  const cancelReviewBatch = () => {
    cancelBatchRef.current = true;
    batchAbortRef.current?.abort();
  };

  const runReviewBatch = async (incomingGames, options = {}) => {
    if (batchBusyRef.current || !Array.isArray(incomingGames) || !incomingGames.length) return;
    const seenKeys = new Set();
    const queue = [];
    for (const game of incomingGames) {
      if (!game?.pgn || !String(game.pgn).trim()) continue;
      const key = game.sourceKey || pgnKey(game.pgn);
      if (key && (seenKeys.has(key) || findSavedReview(libraryRef.current, key))) continue;
      if (key) seenKeys.add(key);
      queue.push(game);
    }
    if (!queue.length) return;
    const source = options.source === 'sync' ? 'sync' : 'manual';
    batchBusyRef.current = true;
    cancelBatchRef.current = false;
    const controller = new AbortController();
    batchAbortRef.current = controller;
    setBatchBusy(true);
    setBatchStatus({ source, total: queue.length, done: 0, skipped: 0, failed: 0, active: 0, current: '', complete: false, cancelled: false });
    let skipped = 0;
    let failed = 0;
    let done = 0;
    let nextIndex = 0;
    const activeGames = new Map();
    let concurrency = canUseClientWorkerEngine() ? 1 : 2;
    try {
      const status = await fetchEngineHealth();
      if (status?.engine?.available === false) {
        setBatchStatus(null);
        return;
      }
      if (status?.engine?.runtime === 'browser-worker') {
        // Each browser-worker game review already uses the bounded WASM pool;
        // running multiple games simultaneously multiplies WASM RAM usage.
        concurrency = 1;
      } else {
        const reportedWorkers = Number(status?.engine?.workers);
        if (Number.isInteger(reportedWorkers) && reportedWorkers > 0) concurrency = Math.min(3, reportedWorkers);
      }
    } catch (_error) { /* Fall back to the default concurrency. */ }
    concurrency = Math.min(concurrency, queue.length);
    const publishProgress = (force = false) => {
      const now = Date.now();
      if (!force && now - lastPublishRef.current < 150) return;
      lastPublishRef.current = now;
      setBatchStatus({
        source, total: queue.length, done, skipped, failed, active: activeGames.size,
        current: [...activeGames.values()].slice(0, 3).join(', '), complete: false, cancelled: false
      });
    };
    const reviewNextGame = async () => {
      while (!cancelBatchRef.current && !controller.signal.aborted) {
        const gameIndex = nextIndex;
        if (gameIndex >= queue.length) return;
        nextIndex += 1;
        const game = queue[gameIndex];
        const gameTitle = `${game.white || 'White'} vs ${game.black || 'Black'}`;
        activeGames.set(gameIndex, gameTitle);
        publishProgress(done === 0);
        try {
          const result = await reviewAndSave(game.pgn, {
            importSource: game.importSource || game.provider,
            username: game.username,
            id: game.id || game.externalId,
            url: game.url,
            accountId: game.accountId,
            accountLabel: game.accountLabel
          }, 'batch', { signal: controller.signal });
          if (result.cached) skipped += 1;
          done += 1;
        } catch (error) {
          if (cancelBatchRef.current || controller.signal.aborted || error?.name === 'AbortError') return;
          failed += 1;
          done += 1;
        } finally {
          activeGames.delete(gameIndex);
          if (!cancelBatchRef.current && !controller.signal.aborted) publishProgress();
        }
        if (concurrency === 1 && !cancelBatchRef.current && !controller.signal.aborted) {
          await new Promise((resolve) => {
            const onAbort = () => { window.clearTimeout(timer); resolve(); };
            const timer = window.setTimeout(() => {
              controller.signal.removeEventListener('abort', onAbort);
              resolve();
            }, 50);
            controller.signal.addEventListener('abort', onAbort, { once: true });
          });
        }
      }
    };
    try {
      await Promise.all(Array.from({ length: concurrency }, () => reviewNextGame()));
      const cancelled = cancelBatchRef.current || controller.signal.aborted;
      setBatchStatus({ source, total: queue.length, done, skipped, failed, active: 0, current: '', complete: true, cancelled });
    } finally {
      batchAbortRef.current = null;
      batchBusyRef.current = false;
      setBatchBusy(false);
    }
  };

  // Open an unreviewed library game on the Game Review board, focused on that
  // game, without starting engine analysis until the user asks for it.
  const openLibraryGame = (game) => {
    setReview(null);
    setReviewImmersive(false);
    navigate('review');
    setReviewFocusKey(game.key);
  };

  const recordTrainingAttempt = (candidate, correct, seconds, mode) => {
    setTrainingProgress((current) => {
      const firstSolve = correct && !current.solved[candidate.puzzleKey];
      return {
        ...current,
        rating: Math.max(100, current.rating + (firstSolve ? 12 : 0)),
        attempts: current.attempts + 1,
        correct: current.correct + (correct ? 1 : 0),
        solved: correct ? { ...current.solved, [candidate.puzzleKey]: true } : current.solved,
        solveTimes: correct ? [...current.solveTimes, { seconds, at: Date.now(), key: candidate.puzzleKey, mode }].slice(-100) : current.solveTimes
      };
    });
  };
  const navigationSettings = {
    layout: navLayout,
    onNavigate: navigate,
    onOpenSettingsSection: (target) => navigate('settings', target),
    onTogglePin: (pageId) => setNavLayout((current) => togglePin(current, pageId)),
    onAddFolder: (name) => setNavLayout((current) => addFolder(current, name)),
    onRenameFolder: (id, name) => setNavLayout((current) => renameFolder(current, id, name)),
    onSetFolderPages: (id, pages) => setNavLayout((current) => setFolderPages(current, id, pages)),
    onDeleteFolder: (id) => setNavLayout((current) => deleteFolder(current, id)),
    onShortcut: (shortcut) => setNavLayout((current) => setShortcut(current, shortcut)),
    onSlashToggle: (slash) => setNavLayout((current) => setSlashToggle(current, slash)),
    onGridLock: (lock) => setBarGrid({ lock }),
    onGridSize: (size) => setBarGrid({ size }),
    onCustomiseBar: startBarEditing,
    onReorderPins: reorderPins,
    onReplaceLayout: (layout) => { setNavLayout(layout); setSelectedBarKey(null); setBarAnnouncement('Imported settings applied.'); }
  };
  const isImmersiveMode = isImmersiveCoachActive({
    section,
    hasReview: Boolean(review),
    reviewImmersive,
    pathname: location.pathname
  });
  const mountGlobalNav = shouldMountGlobalNav({ isImmersiveMode, isMobileViewport });

  useEffect(() => {
    document.documentElement.classList.toggle('occ-immersive-coach', !mountGlobalNav);
    return () => {
      document.documentElement.classList.remove('occ-immersive-coach');
    };
  }, [mountGlobalNav]);

  const onboardingSheetRef = useRef(null);
  const onboardingBackdropRef = useRef(null);
  const onboardingGestures = useSheetSwipeDismiss({
    onClose: () => setAIOnboardingOpen(false),
    sheetRef: onboardingSheetRef,
    backdropRef: onboardingBackdropRef
  });

  const canEdgeSwipeBack = isMobileViewport && !searchOpen && !aiOnboardingOpen && (
    Boolean(reviewImmersive && review) || Boolean(section === 'review' && review) || section !== 'dashboard'
  );
  const edgeBack = useEdgeSwipeBack({
    enabled: canEdgeSwipeBack,
    onBack: () => {
      if (reviewImmersive && review) {
        exitImmersiveReview();
        return;
      }
      if (section === 'review' && review) {
        setReview(null);
        setReviewImmersive(false);
        setReviewImmersivePly(-1);
        return;
      }
      if (window.history.length > 1) {
        routerNavigate(-1);
      } else {
        navigate('dashboard');
      }
    }
  });

  const spotlightPull = usePullDownAction({
    enabled: isMobileViewport && mountGlobalNav && !searchOpen && !aiOnboardingOpen && !reviewImmersive,
    onTrigger: () => setSearchOpen(true)
  });

  const MOBILE_SWIPE_TABS = ['dashboard', 'review', 'analysis', 'puzzles'];
  const activeMobileTabIdx = MOBILE_SWIPE_TABS.indexOf(section);
  useHorizontalSwipe({
    enabled: isMobileViewport && mountGlobalNav && !searchOpen && !aiOnboardingOpen && !reviewImmersive && !review && activeMobileTabIdx >= 0,
    onSwipeLeft: () => {
      if (activeMobileTabIdx >= 0 && activeMobileTabIdx < MOBILE_SWIPE_TABS.length - 1) {
        navigate(MOBILE_SWIPE_TABS[activeMobileTabIdx + 1]);
      }
    },
    onSwipeRight: () => {
      if (activeMobileTabIdx > 0) {
        navigate(MOBILE_SWIPE_TABS[activeMobileTabIdx - 1]);
      }
    }
  });

  // Isolated Mobile State B (Immersive Coach): physically omit AppShellNav
  // (global header & bottom tab bar) and standard scrollable <main> chrome
  // from the React tree so the 100dvh flexbox layout is completely unconstrained.
  if (!mountGlobalNav && review) {
    return (
      <div className="app-shell occ review-app is-immersive-coach" data-testid="immersive-coach-root">
        <AnalysisWorkspace
          review={review}
          library={library}
          games={games}
          reviewingGame={reviewingGame}
          initialPly={reviewImmersivePly}
          onBackToSummary={exitImmersiveReview}
          onAttempt={recordTrainingAttempt}
          aiSettings={aiSettings}
        />
        {edgeBack.active && (
          <div
            className={`occ-apple-edge-back${edgeBack.ready ? ' is-ready' : ''}`}
            data-testid="apple-edge-back-indicator"
            aria-hidden="true"
            style={{
              opacity: Math.min(1, 0.25 + edgeBack.progress * 0.75),
              transform: `translate3d(${Math.min(28, edgeBack.offsetX * 0.35 - 12)}px, -50%, 0) scale(${0.88 + edgeBack.progress * 0.14})`
            }}
          >
            <ChevronLeft size={18} strokeWidth={2.4} />
            <span>Back</span>
          </div>
        )}
      </div>
    );
  }

  return <div className={'app-shell occ ' + (section === 'review' && review ? 'review-app' : '')}>
    <a href="#main-content" className="occ-skip-link">Skip to main content</a>
    {mountGlobalNav && (
      <AppShellNav
        isMobileViewport={isMobileViewport}
        searchOpen={searchOpen}
        layout={navLayout}
        section={section}
        rating={trainingProgress.rating}
        ratingView={accountSync.view}
        onNavigate={navigate}
        onTogglePin={(pageId) => setNavLayout((current) => togglePin(current, pageId))}
        onCreateFolder={(name) => setNavLayout((current) => addFolder(current, name))}
        onOpenSearch={() => setSearchOpen(true)}
        onOpenSettings={() => navigate('settings', 'review')}
        onCustomise={startBarEditing}
        editing={editingBar}
        selectedKey={selectedBarKey}
        announcement={barAnnouncement}
        onDone={finishBarEditing}
        onSelectItem={(key) => setSelectedBarKey((current) => current === key ? null : key)}
        onRemoveItem={removeBarItem}
        onMoveItem={moveBarItem}
        onResizeItem={resizeBarItem}
        onToggleIconOnly={toggleBarIconOnly}
        onReset={() => { setNavLayout(defaultLayout()); setSelectedBarKey(null); setBarAnnouncement('Default layout restored.'); }}
        onRestore={restoreBarItem}
        onReplaceLayout={(layout) => { setNavLayout(layout); setSelectedBarKey(null); setBarAnnouncement('Imported layout applied.'); }}
        onGridLock={(lock) => setBarGrid({ lock })}
        onGridSize={(size) => setBarGrid({ size })}
      />
    )}
    <main id="main-content" className="main" tabIndex={-1}>
      {storageWarning && <div className="error storage-warning">{storageWarning}</div>}
      <div className="workspace-screen" key={`${section}-${section === 'review' ? review ? 'reviewed' : 'draft' : ''}`}>
        <Routes>
          <Route path="/" element={<Navigate to="/dashboard" replace />} />
          <Route path="/dashboard" element={<DashboardPage library={trainingLibrary} games={games} progress={trainingProgress} ratingView={accountSync.view} accountSync={accountSync} aiSettings={aiSettings} onNavigate={navigate} onOpenGame={(item) => { setReview(item.review); setReviewImmersive(false); navigate('review'); }} onAttempt={recordTrainingAttempt} isMobileViewport={isMobileViewport} onOpenSearch={() => setSearchOpen(true)} onOpenSettings={() => navigate('settings', 'review')} />} />

          {/* Flagship Flat Command-Driven Routes (non-nested top-level paths) */}
          <Route path="/telemetry" element={<GrandmasterTelemetryPage onNavigate={navigate} onOpenSearch={() => setSearchOpen(true)} />} />
          <Route path="/prophylaxis" element={<ProphylaxisEnginePage onNavigate={navigate} onOpenSearch={() => setSearchOpen(true)} />} />
          <Route path="/audit" element={<TacticalAuditPage library={trainingLibrary} onNavigate={navigate} onOpenSearch={() => setSearchOpen(true)} />} />
          <Route path="/pacing" element={<PacingAnalyticsPage library={trainingLibrary} games={games} onNavigate={navigate} onOpenSearch={() => setSearchOpen(true)} />} />
          <Route path="/visualization" element={<VisualizationGridPage onNavigate={navigate} onOpenSearch={() => setSearchOpen(true)} />} />
          <Route path="/openings" element={<OpeningsPage library={trainingLibrary} games={games} accountSync={accountSync} onDailyComplete={() => completeDailyTask('opening')} onOpenReview={() => navigate('review')} onNavigate={navigate} />} />
          <Route path="/opening" element={<Navigate to="/openings" replace />} />
          <Route path="/opening-weakness" element={<OpeningWeaknessPage library={trainingLibrary} games={games} onNavigate={navigate} />} />
          <Route path="/woodpecker" element={<PuzzleTrainingPage key="woodpecker" mode="woodpecker" initialSubMode="all" library={trainingLibrary} progress={trainingProgress} ratingView={accountSync.view} aiSettings={aiSettings} onAIFeatureRequest={requestAIFeature} onOpenSettings={() => navigate('settings', 'coach')} onAttempt={recordTrainingAttempt} onPuzzleComplete={recordPuzzleReview} onAnalysePuzzle={(record) => openPuzzleAnalysis(record, 'puzzles')} onWoodpeckerCycle={(cycle, complete = false) => setTrainingProgress((current) => ({ ...current, woodpeckerCycle: cycle, woodpeckerComplete: complete, woodpeckerCyclesCompleted: complete ? current.woodpeckerCyclesCompleted + 1 : current.woodpeckerCyclesCompleted }))} onReview={() => navigate('review')} />} />
          <Route path="/mate-drill" element={<PuzzleTrainingPage key="mate-drill" mode="woodpecker" initialSubMode="mate" library={trainingLibrary} progress={trainingProgress} ratingView={accountSync.view} aiSettings={aiSettings} onAIFeatureRequest={requestAIFeature} onOpenSettings={() => navigate('settings', 'coach')} onAttempt={recordTrainingAttempt} onPuzzleComplete={recordPuzzleReview} onAnalysePuzzle={(record) => openPuzzleAnalysis(record, 'puzzles')} onWoodpeckerCycle={(cycle, complete = false) => setTrainingProgress((current) => ({ ...current, woodpeckerCycle: cycle, woodpeckerComplete: complete, woodpeckerCyclesCompleted: complete ? current.woodpeckerCyclesCompleted + 1 : current.woodpeckerCyclesCompleted }))} onReview={() => navigate('review')} />} />
          <Route path="/quiet-moves" element={<PuzzleTrainingPage key="quiet-moves" mode="woodpecker" initialSubMode="quiet" library={trainingLibrary} progress={trainingProgress} ratingView={accountSync.view} aiSettings={aiSettings} onAIFeatureRequest={requestAIFeature} onOpenSettings={() => navigate('settings', 'coach')} onAttempt={recordTrainingAttempt} onPuzzleComplete={recordPuzzleReview} onAnalysePuzzle={(record) => openPuzzleAnalysis(record, 'puzzles')} onWoodpeckerCycle={(cycle, complete = false) => setTrainingProgress((current) => ({ ...current, woodpeckerCycle: cycle, woodpeckerComplete: complete, woodpeckerCyclesCompleted: complete ? current.woodpeckerCyclesCompleted + 1 : current.woodpeckerCyclesCompleted }))} onReview={() => navigate('review')} />} />
          <Route path="/eval-drill" element={<EvalDrillPage onNavigate={navigate} />} />
          <Route path="/intuition-storm" element={<IntuitionStormPage />} />
          <Route path="/maneuvers" element={<ManeuversFlowPage />} />
          <Route path="/endgames" element={<EndgameHubPage library={trainingLibrary} progress={trainingProgress} ratingView={accountSync.view} aiSettings={aiSettings} onAIFeatureRequest={requestAIFeature} onOpenSettings={() => navigate('settings', 'coach')} onAttempt={recordTrainingAttempt} onPuzzleComplete={recordPuzzleReview} onAnalysePuzzle={(record) => openPuzzleAnalysis(record, 'puzzles')} onWoodpeckerCycle={(cycle, complete = false) => setTrainingProgress((current) => ({ ...current, woodpeckerCycle: cycle, woodpeckerComplete: complete, woodpeckerCyclesCompleted: complete ? current.woodpeckerCyclesCompleted + 1 : current.woodpeckerCyclesCompleted }))} onReview={() => navigate('review')} />} />
          <Route path="/sandbox" element={<AnalysisBoardPage handoff={analysisHandoff} />} />
          <Route path="/matrix" element={<PositionMatrixPage games={games} onNavigate={navigate} onOpenSearch={() => setSearchOpen(true)} />} />

          {/* Core Workspace Routes */}
          <Route path="/review" element={<ReviewPage pgn={pgn} setPgn={setPgn} review={review} immersive={reviewImmersive} immersivePly={reviewImmersivePly} onEnterImmersive={enterImmersiveReview} onExitImmersive={exitImmersiveReview} busy={busy} reviewProgress={reviewProgress} message={message} onReview={runHomeReview} onReReviewStandard={reReviewStandard} onReviewBatch={runReviewBatch} batchBusy={batchBusy} batchStatus={batchStatus} onCancelBatch={cancelReviewBatch} onNewGame={() => { setReview(null); setReviewImmersive(false); setReviewImmersivePly(-1); setReviewingGame(null); setReviewProgress(null); setPgn(''); setMessage(''); setReviewFocusKey(''); }} ratingAccounts={accountSync.accounts} onOpenAccountSettings={() => navigate('settings', 'accounts')} library={library} games={games} onAddGames={addImportedGames} gameImport={gameImport} accountSync={accountSync} reviewingGame={reviewingGame} initialGameKey={reviewFocusKey} onOpenReview={(item) => { setReview(item.review); setReviewImmersive(false); navigate('review'); }} onPracticeBlunders={() => navigate('training')} onAttempt={recordTrainingAttempt} aiSettings={aiSettings} />} />
          <Route path="/immersive-review" element={<ReviewPage pgn={pgn} setPgn={setPgn} review={review} immersive={reviewImmersive} immersivePly={reviewImmersivePly} onEnterImmersive={enterImmersiveReview} onExitImmersive={exitImmersiveReview} busy={busy} reviewProgress={reviewProgress} message={message} onReview={runHomeReview} onReReviewStandard={reReviewStandard} onReviewBatch={runReviewBatch} batchBusy={batchBusy} batchStatus={batchStatus} onCancelBatch={cancelReviewBatch} onNewGame={() => { setReview(null); setReviewImmersive(false); setReviewImmersivePly(-1); setReviewingGame(null); setReviewProgress(null); setPgn(''); setMessage(''); setReviewFocusKey(''); }} ratingAccounts={accountSync.accounts} onOpenAccountSettings={() => navigate('settings', 'accounts')} library={library} games={games} onAddGames={addImportedGames} gameImport={gameImport} accountSync={accountSync} reviewingGame={reviewingGame} initialGameKey={reviewFocusKey} onOpenReview={(item) => { setReview(item.review); setReviewImmersive(false); navigate('review'); }} onPracticeBlunders={() => navigate('training')} onAttempt={recordTrainingAttempt} aiSettings={aiSettings} />} />
          <Route path="/daily" element={<DailyPlanPage library={trainingLibrary} progress={trainingProgress} accountSync={accountSync} onNavigate={navigate} onOpenGame={(item) => { setReview(item.review); setReviewImmersive(false); navigate('review'); }} />} />
          <Route path="/library" element={<LibraryPage library={library} games={games} puzzleReviews={puzzleReviews} loading={!libraryReady} loadError={libraryLoadError} limit={libraryLimit} onLimitChange={(value) => setLibraryLimit(normalizeLibraryLimit(value))} onOpen={(item) => { setReview(item.review); setReviewImmersive(false); navigate('review'); }} onOpenGame={openLibraryGame} onDelete={(id) => { const nextLibrary = libraryRef.current.filter((item) => item.id !== id); libraryRef.current = nextLibrary; setLibrary(nextLibrary); }} onOpenPuzzleReview={(item) => openPuzzleAnalysis(item, 'library')} onDeletePuzzleReview={deletePuzzleReview} onTrim={() => { const nextLibrary = libraryRef.current.slice(0, libraryLimit); libraryRef.current = nextLibrary; setLibrary(nextLibrary); }} />} />
          <Route path="/puzzles" element={<PuzzleTrainingPage key="puzzles" mode="puzzles" library={trainingLibrary} progress={trainingProgress} ratingView={accountSync.view} aiSettings={aiSettings} onAIFeatureRequest={requestAIFeature} onOpenSettings={() => navigate('settings', 'coach')} onAttempt={recordTrainingAttempt} onPuzzleComplete={recordPuzzleReview} onAnalysePuzzle={(record) => openPuzzleAnalysis(record, 'puzzles')} onWoodpeckerCycle={(cycle, complete = false) => setTrainingProgress((current) => ({ ...current, woodpeckerCycle: cycle, woodpeckerComplete: complete, woodpeckerCyclesCompleted: complete ? current.woodpeckerCyclesCompleted + 1 : current.woodpeckerCyclesCompleted }))} onReview={() => navigate('review')} />} />
          <Route path="/shield" element={<PuzzleTrainingPage key="shield" mode="shield" library={trainingLibrary} progress={trainingProgress} ratingView={accountSync.view} aiSettings={aiSettings} onAIFeatureRequest={requestAIFeature} onOpenSettings={() => navigate('settings', 'coach')} onAttempt={recordTrainingAttempt} onPuzzleComplete={recordPuzzleReview} onAnalysePuzzle={(record) => openPuzzleAnalysis(record, 'puzzles')} onWoodpeckerCycle={(cycle, complete = false) => setTrainingProgress((current) => ({ ...current, woodpeckerCycle: cycle, woodpeckerComplete: complete, woodpeckerCyclesCompleted: complete ? current.woodpeckerCyclesCompleted + 1 : current.woodpeckerCyclesCompleted }))} onReview={() => navigate('review')} />} />
          <Route path="/training" element={<PuzzleTrainingPage key="training" mode="training" library={trainingLibrary} progress={trainingProgress} ratingView={accountSync.view} aiSettings={aiSettings} onAIFeatureRequest={requestAIFeature} onOpenSettings={() => navigate('settings', 'coach')} onAttempt={recordTrainingAttempt} onPuzzleComplete={recordPuzzleReview} onAnalysePuzzle={(record) => openPuzzleAnalysis(record, 'puzzles')} onWoodpeckerCycle={(cycle, complete = false) => setTrainingProgress((current) => ({ ...current, woodpeckerCycle: cycle, woodpeckerComplete: complete, woodpeckerCyclesCompleted: complete ? current.woodpeckerCyclesCompleted + 1 : current.woodpeckerCyclesCompleted }))} onReview={() => navigate('review')} />} />
          <Route path="/conversion" element={<PuzzleTrainingPage key="conversion" mode="conversion" library={trainingLibrary} progress={trainingProgress} ratingView={accountSync.view} aiSettings={aiSettings} onAIFeatureRequest={requestAIFeature} onOpenSettings={() => navigate('settings', 'coach')} onAttempt={recordTrainingAttempt} onPuzzleComplete={recordPuzzleReview} onAnalysePuzzle={(record) => openPuzzleAnalysis(record, 'puzzles')} onWoodpeckerCycle={(cycle, complete = false) => setTrainingProgress((current) => ({ ...current, woodpeckerCycle: cycle, woodpeckerComplete: complete, woodpeckerCyclesCompleted: complete ? current.woodpeckerCyclesCompleted + 1 : current.woodpeckerCyclesCompleted }))} onReview={() => navigate('review')} />} />
          <Route path="/analysis" element={<AnalysisBoardPage handoff={analysisHandoff} onNavigate={navigate} />} />
          <Route path="/puzzle-analysis" element={<PuzzleAnalysisPage session={puzzleAnalysis} onBack={() => navigate(puzzleAnalysis?.returnTo || 'puzzles')} />} />
          <Route path="/coach" element={<CoachPage review={review} library={trainingLibrary} aiSettings={aiSettings} onAIFeatureRequest={requestAIFeature} onEnableLocalCoach={() => setAISettings((current) => ({ ...current, setupComplete: true, enabled: true, features: { ...current.features, coachChat: true } }))} onOpenSettings={() => navigate('settings', 'coach')} onBackToReview={review ? () => navigate('review') : null} />} />
          <Route path="/sparring" element={<SparringPage onReviewGame={(gamePgn, meta) => { navigate('review'); runHomeReview(gamePgn, meta); }} onAnalyzeGame={(payload) => { setAnalysisHandoff({ ...payload, id: Date.now() }); navigate('analysis'); }} />} />
          <Route path="/leaderboard" element={<LeaderboardPage library={trainingLibrary} progress={trainingProgress} accountSync={accountSync} />} />
          <Route path="/dna" element={<DnaPage library={trainingLibrary} games={games} progress={trainingProgress} accountSync={accountSync} aiSettings={aiSettings} onOpenGame={(reviewObj) => { setReview(reviewObj); setReviewImmersive(false); navigate('review'); }} onNavigate={navigate} />} />
          <Route path="/account" element={<PlayerAccountPage library={trainingLibrary} accountSync={accountSync} onOpenSettings={() => navigate('settings', 'accounts')} onReview={() => navigate('review')} />} />
          <Route path="/courses" element={<CoursesPage library={trainingLibrary} accountSync={accountSync} onNavigate={navigate} onOpenReview={(item) => { setReview(item.review); setReviewImmersive(false); navigate('review'); }} />} />
          <Route path="/styles" element={<StyleStudioPage onNavigate={navigate} isStylesPinned={navLayout.pinned.includes('styles')} onToggleStylesPin={() => setNavLayout((current) => togglePin(current, 'styles'))} />} />
          <Route path="/settings" element={<SettingsPage aiSettings={aiSettings} setAISettings={setAISettings} activeSection={settingsSection} onSelectSection={setSettingsSection} accountSync={accountSync} navigation={navigationSettings} />} />
          <Route path="/settings/:tab" element={<SettingsPage aiSettings={aiSettings} setAISettings={setAISettings} activeSection={settingsSection} onSelectSection={setSettingsSection} accountSync={accountSync} navigation={navigationSettings} />} />
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
      </div>
    </main>
    {aiOnboardingOpen && (
      <div
        ref={onboardingBackdropRef}
        className="ai-onboarding-backdrop"
        onPointerDown={(event) => { if (event.target === event.currentTarget) setAIOnboardingOpen(false); }}
      >
        <section
          ref={onboardingSheetRef}
          className="ai-onboarding panel"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ai-onboarding-title"
          {...(isMobileViewport ? onboardingGestures : {})}
        >
          {isMobileViewport && <div className="occ-palette-drag-zone" aria-hidden="true"><span className="occ-palette-drag-pill" /></div>}
          <span className="eyebrow">Optional · stays in your browser</span>
          <h2 id="ai-onboarding-title">Enable OpenCoach AI?</h2>
          <p>OpenCoach can create puzzle clues, explain solutions, and answer questions about your games. You can use the built-in coach, connect local Ollama, or add a cloud API in Settings. Cloud providers receive the game and position details needed to answer your request.</p>
          <div className="button-row">
            <button className="primary compact" onClick={() => chooseAIOnboarding(true)}>Enable AI features</button>
            <button className="secondary compact" onClick={() => chooseAIOnboarding(false)}>No thanks</button>
          </div>
          <small>You can change this any time in Settings.</small>
        </section>
      </div>
    )}
    {edgeBack.active && (
      <div
        className={`occ-apple-edge-back${edgeBack.ready ? ' is-ready' : ''}`}
        data-testid="apple-edge-back-indicator"
        aria-hidden="true"
        style={{
          opacity: Math.min(1, 0.25 + edgeBack.progress * 0.75),
          transform: `translate3d(${Math.min(28, edgeBack.offsetX * 0.35 - 12)}px, -50%, 0) scale(${0.88 + edgeBack.progress * 0.14})`
        }}
      >
        <ChevronLeft size={18} strokeWidth={2.4} />
        <span>Back</span>
      </div>
    )}
    {spotlightPull.active && (
      <div
        className={`occ-apple-spotlight-pull${spotlightPull.ready ? ' is-ready' : ''}`}
        data-testid="apple-spotlight-pull-indicator"
        aria-hidden="true"
        style={{
          opacity: Math.min(1, 0.2 + spotlightPull.progress * 0.8),
          transform: `translate3d(-50%, ${Math.min(48, spotlightPull.offsetY * 0.55 - 14)}px, 0) scale(${0.9 + spotlightPull.progress * 0.1})`
        }}
      >
        <Search size={14} strokeWidth={2.3} />
        <span>{spotlightPull.ready ? 'Release for Spotlight' : 'Pull for Spotlight'}</span>
      </div>
    )}
    <CommandPalette
      open={searchOpen}
      onClose={() => setSearchOpen(false)}
      onNavigate={navigate}
      onOpenSettings={() => navigate('settings', 'review')}
      ratingView={accountSync.view}
      currentPath={location.pathname}
    />
    <PWAInstallTip />
    {section === 'settings' && <CodebaseExportToast />}
  </div>;
}

createRoot(document.getElementById('root')).render(
  <AppErrorBoundary>
    <LiquiThemeProvider
      injectTokens={false}
      theme={{
        glass: {
          material: 'auto',
          profile: 'squircle',
          finish: 'classic',
          frost: 0.22,
          specular: 0.94,
          dispersion: 0.14,
          saturation: 1.9,
          radiusScale: 1,
          refractionScale: 1,
          bezelScale: 1,
          blurScale: 1
        }
      }}
    >
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </LiquiThemeProvider>
  </AppErrorBoundary>
);
