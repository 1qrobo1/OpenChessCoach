import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import core from '@openchesscoach/core';
import {
  AlertCircle, AlertTriangle, ArrowDownToLine, ArrowUpDown, BarChart3, Check, ChevronLeft, ChevronRight,
  ExternalLink, Loader2, RefreshCw, Search, SkipBack, SkipForward, Upload, WifiOff, X
} from 'lucide-react';
import { Board, BoardAppearanceControl, BoardSoundControl } from './Board.jsx';
import { MoveQualityIcon } from './MoveQualityIcon.jsx';
import { useEngineHealth } from './shared.jsx';
import { gradeOverallGameForSide } from '../utils/review-metrics.js';
import {
  REVIEW_SPEED_EVENT, REVIEW_SPEED_KEY, START_FEN,
  pgnKey, readReviewSpeed, saveReviewSpeed
} from '../state/library.js';
import {
  BOARD_ORIENTATION_EVENT, BOARD_ORIENTATION_KEY,
  normalizeBoardOrientation, readBoardOrientation, readInteractionPreferences,
  saveBoardOrientation, saveInteractionPreferences
} from '../state/appearance.js';
import {
  accountDisplayName, accountNameForGame, endingText, formatTimeControl, gameIdentityKeys,
  outcomePresentation, parsePgnText, relativeSyncLabel
} from '../state/game-library.js';
import { useGameImport } from '../state/game-import.js';
import {
  SYNC_PREFERENCES_EVENT,
  SYNC_PREFERENCES_KEY,
  readSyncPreferences
} from '../state/sync-auto-review.js';
import { useGlobalBoardShortcuts } from '../utils/board-shortcuts.js';
import { isReviewGamesPanelHidden, resolveReviewMobileView } from '../state/mobile-layout.js';
import {
  LANDSCAPE_DESKTOP_EVENT,
  LANDSCAPE_DESKTOP_KEY,
  MOBILE_IMMERSIVE_QUERY,
  MOBILE_LANDSCAPE_QUERY,
  ORIENTATION_LANDSCAPE_QUERY,
  readCurrentViewportState
} from '../state/immersive-layout.js';

const { replayPgn } = core;
const ROW_HEIGHT = 80;
const OVERSCAN = 4;
const VIRTUAL_LIST_LABEL = 'Your games. Use Up and Down to select a game, then Enter to review or open it.';

function useMediaQuery(query) {
  const [matches, setMatches] = useState(() => (typeof window === 'undefined' ? false : window.matchMedia(query).matches));
  useEffect(() => {
    const media = window.matchMedia(query);
    const sync = () => setMatches(media.matches);
    sync();
    media.addEventListener?.('change', sync);
    return () => media.removeEventListener?.('change', sync);
  }, [query]);
  return matches;
}

function useFocusTrap(ref, active, onClose) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!active || !ref.current) return undefined;
    const node = ref.current;
    const previous = document.activeElement;
    const timer = window.setTimeout(() => {
      const first = node.querySelector('[data-autofocus]') || node.querySelector('button, [href], input, textarea, select, [tabindex]:not([tabindex="-1"])');
      first?.focus?.();
    }, 0);
    const handleKey = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeRef.current?.();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = [...node.querySelectorAll('button, [href], input, textarea, select, [tabindex]:not([tabindex="-1"])')]
        .filter((element) => !element.disabled && element.getAttribute('aria-hidden') !== 'true' && element.offsetParent !== null);
      if (!focusable.length) { event.preventDefault(); return; }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault(); first.focus();
      }
    };
    document.addEventListener('keydown', handleKey);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('keydown', handleKey);
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [active, ref]);
}

async function readPgnFiles(files) {
  const texts = [];
  const errors = [];
  for (const file of files) {
    const name = String(file?.name || 'file');
    if (!/\.(pgn|txt)$/i.test(name)) {
      errors.push({ label: name, message: 'Choose a .pgn file.' });
      continue;
    }
    if (Number(file.size) > 8 * 1024 * 1024) {
      errors.push({ label: name, message: 'This file is larger than 8 MB.' });
      continue;
    }
    try { texts.push(await file.text()); }
    catch (_error) { errors.push({ label: name, message: 'Could not read this file.' }); }
  }
  return { text: texts.filter(Boolean).join('\n\n'), errors };
}

function dragHasFiles(event) {
  return Array.from(event?.dataTransfer?.types || []).includes('Files');
}

function accuracyText(value) {
  const number = Number(value);
  return Number.isFinite(number) ? `${Math.round(number)}%` : '—';
}

function reviewAccuracy(review, color) {
  const value = Number(review?.summaries?.[color]?.accuracy);
  return Number.isFinite(value) ? value : null;
}

export function GameReviewHome({
  pgn = '', library = [], games = [], accounts = [], accountSync = null, gameImport: sharedGameImport = null, initialGameKey = '',
  message = '', busy = false, batchBusy = false, batchStatus = null, onReview, onReviewBatch, onCancelBatch,
  onOpenReview, onAddGames, onOpenAccountSettings
}) {
  const compact = useMediaQuery('(max-width: 1100px)');
  const [isPhone, setIsPhone] = useState(() => readCurrentViewportState().isMobileViewport);
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const queries = [
      window.matchMedia(MOBILE_IMMERSIVE_QUERY),
      window.matchMedia(MOBILE_LANDSCAPE_QUERY),
      window.matchMedia(ORIENTATION_LANDSCAPE_QUERY)
    ];
    const sync = () => setIsPhone(readCurrentViewportState().isMobileViewport);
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
  }, []);
  const engine = useEngineHealth();
  const [selectedKey, setSelectedKey] = useState(initialGameKey || '');
  const [accountFilter, setAccountFilter] = useState('all');
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [mobileGamesOpen, setMobileGamesOpen] = useState(false);
  const [dialog, setDialog] = useState(null);
  const [dropOverlay, setDropOverlay] = useState(false);
  const [notice, setNotice] = useState('');
  const [reviewError, setReviewError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [orientation, setOrientation] = useState(() => readBoardOrientation() || 'w');
  const [reviewSpeed, setReviewSpeed] = useState(() => readReviewSpeed());
  const [syncPrefs, setSyncPrefs] = useState(() => readSyncPreferences());
  const [positionIndex, setPositionIndex] = useState(-1);
  const dialogOpenRef = useRef(false);
  const dragDepth = useRef(0);
  const gamesPanelRef = useRef(null);
  const gamesButtonRef = useRef(null);
  const homeRootRef = useRef(null);
  dialogOpenRef.current = Boolean(dialog);

  useEffect(() => {
    const syncSpeed = (event) => setReviewSpeed(event?.detail || readReviewSpeed());
    const syncPreferences = (event) => setSyncPrefs(event?.detail || readSyncPreferences());
    const onStorage = (event) => {
      if (event.key === REVIEW_SPEED_KEY) syncSpeed();
      if (event.key === SYNC_PREFERENCES_KEY) syncPreferences();
    };
    window.addEventListener(REVIEW_SPEED_EVENT, syncSpeed);
    window.addEventListener(SYNC_PREFERENCES_EVENT, syncPreferences);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(REVIEW_SPEED_EVENT, syncSpeed);
      window.removeEventListener(SYNC_PREFERENCES_EVENT, syncPreferences);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const handleChangeReviewSpeed = useCallback((nextSpeed) => {
    setReviewSpeed(saveReviewSpeed(nextSpeed));
  }, []);

  const addGames = useCallback((incoming) => {
    if (!incoming?.length) return;
    onAddGames?.(incoming);
  }, [onAddGames]);

  const localGameImport = useGameImport({ accounts: sharedGameImport ? [] : accounts, onAddGames: addGames, games });
  const gameImport = sharedGameImport || localGameImport;
  const autoSyncedAccountsRef = useRef('');
  const accountSignature = useMemo(
    () => accounts.map((account) => `${account.id}:${account.provider}:${account.username}`).sort().join('|'),
    [accounts]
  );

  const reviewBySource = useMemo(() => {
    const map = new Map();
    for (const item of Array.isArray(library) ? library : []) {
      if (item?.sourceKey) {
        map.set(item.sourceKey, item);
      } else if (item?.review?.pgn) {
        const key = pgnKey(item.review.pgn);
        if (key) map.set(key, item);
      }
    }
    return map;
  }, [library]);
  const reviewFor = useCallback((game) => (game?.sourceKey ? reviewBySource.get(game.sourceKey) : null), [reviewBySource]);

  const syncGames = useCallback(async ({ force = false } = {}) => {
    const result = await gameImport.syncAll({ force });
    if (result?.added > 0 && result.newestGame?.key) {
      setSelectedKey(result.newestGame.key);
    }
    return result;
  }, [gameImport.syncAll]);

  useEffect(() => {
    if (!accountSignature || autoSyncedAccountsRef.current === accountSignature) return;
    autoSyncedAccountsRef.current = accountSignature;
    void syncGames({ force: false });
  }, [accountSignature, syncGames]);

  const handleManualSync = useCallback(async () => {
    await syncGames({ force: true });
  }, [syncGames]);

  const accountFilterOptions = useMemo(() => accounts.map((account) => ({
    id: account.id,
    label: accountDisplayName(account),
    provider: account.provider
  })), [accounts]);

  const filteredGames = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return games.filter((game) => {
      if (accountFilter !== 'all' && game.accountId !== accountFilter) return false;
      const reviewed = Boolean(reviewFor(game));
      if (filter === 'to-review' && reviewed) return false;
      if (filter === 'losses' && game.outcome !== 'loss') return false;
      if (!needle) return true;
      return `${game.opponent} ${game.opening} ${game.white} ${game.black} ${game.accountLabel}`.toLowerCase().includes(needle);
    });
  }, [accountFilter, filter, games, query, reviewFor]);

  const unreviewedGames = useMemo(() => filteredGames.filter((game) => !reviewFor(game)), [filteredGames, reviewFor]);
  const batchTarget = unreviewedGames.slice(0, syncPrefs.reviewNextCount);
  const isFullAccountImport = syncPrefs.syncMode === 'full'
    || Object.values(gameImport.accountStatus || {}).some((entry) => entry?.fullAccount);

  const selectedGame = useMemo(() => (
    filteredGames.find((game) => game.key === selectedKey)
    || filteredGames.find((game) => game.key === games[0]?.key)
    || filteredGames[0]
    || null
  ), [filteredGames, games, selectedKey]);

  useEffect(() => {
    if (selectedGame && selectedGame.key !== selectedKey) setSelectedKey(selectedGame.key);
  }, [selectedGame, selectedKey]);

  useEffect(() => {
    const saved = readBoardOrientation();
    if (saved) setOrientation(saved);
    else setOrientation(selectedGame?.userColor === 'b' ? 'b' : 'w');
    setReviewError('');
  }, [selectedGame?.key]);

  useEffect(() => {
    const syncOrientation = (event) => {
      const next = normalizeBoardOrientation(event?.detail ?? readBoardOrientation());
      if (next) setOrientation(next);
    };
    const syncStorage = (event) => { if (event.key === BOARD_ORIENTATION_KEY) syncOrientation(); };
    window.addEventListener(BOARD_ORIENTATION_EVENT, syncOrientation);
    window.addEventListener('storage', syncStorage);
    return () => {
      window.removeEventListener(BOARD_ORIENTATION_EVENT, syncOrientation);
      window.removeEventListener('storage', syncStorage);
    };
  }, []);

  const flipBoard = () => setOrientation((value) => saveBoardOrientation(value === 'w' ? 'b' : 'w'));
  const toggleSound = () => saveInteractionPreferences({ sounds: !readInteractionPreferences().sounds });

  const parsedSelected = useMemo(() => {
    if (!selectedGame?.pgn) return { records: [], finalFen: START_FEN };
    try { return replayPgn(selectedGame.pgn); }
    catch (_error) { return { records: [], finalFen: selectedGame.finalFen || START_FEN }; }
  }, [selectedGame]);
  const records = parsedSelected.records || [];
  const finalIndex = records.length - 1;

  useEffect(() => {
    setPositionIndex(finalIndex);
  }, [selectedGame?.key, finalIndex]);

  const safeIndex = Math.min(positionIndex, finalIndex);
  const activeRecord = safeIndex >= 0 ? records[safeIndex] : null;
  const boardFen = activeRecord?.fen || selectedGame?.finalFen || START_FEN;
  const timelineMove = activeRecord?.uci
    ? { from: activeRecord.uci.slice(0, 2), to: activeRecord.uci.slice(2, 4), id: `${selectedGame?.key}-${safeIndex}` }
    : null;
  const selectedReview = selectedGame ? reviewFor(selectedGame) : null;
  const userAccuracy = selectedReview ? reviewAccuracy(selectedReview.review, selectedGame.userColor) : null;
  const opponentAccuracy = selectedReview ? reviewAccuracy(selectedReview.review, selectedGame.userColor === 'w' ? 'b' : 'w') : null;

  useEffect(() => {
    if (!gameImport.lastSyncAt) return undefined;
    const tick = () => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
        setNow(Date.now());
      }
    };
    const timer = window.setInterval(tick, 60_000);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', tick);
    };
  }, [gameImport.lastSyncAt]);

  const activePhoneView = isPhone ? resolveReviewMobileView() : null;
  const gamesPanelHidden = isReviewGamesPanelHidden({
    compact,
    isPhone,
    mobileGamesOpen,
    activePhoneView
  });

  useEffect(() => {
    if (!compact || isPhone) setMobileGamesOpen(false);
  }, [compact, isPhone]);

  useEffect(() => {
    if (!mobileGamesOpen || isPhone) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previousOverflow; };
  }, [mobileGamesOpen, isPhone]);

  const closeMobileGames = useCallback(() => setMobileGamesOpen(false), []);
  useFocusTrap(gamesPanelRef, compact && !isPhone && mobileGamesOpen, closeMobileGames);

  useEffect(() => {
    if (!gamesPanelRef.current) return;
    gamesPanelRef.current.inert = gamesPanelHidden;
  }, [gamesPanelHidden]);

  const openAddGames = useCallback((text = '', trigger = null) => {
    const origin = (() => {
      if (!trigger || typeof window === 'undefined') return undefined;
      const rect = trigger.getBoundingClientRect();
      const x = rect.left + rect.width / 2 - window.innerWidth / 2;
      const y = rect.top + rect.height / 2 - window.innerHeight / 2;
      return `calc(50% + ${Math.round(x)}px) calc(50% + ${Math.round(y)}px)`;
    })();
    setNotice('');
    setDialog({ key: Date.now(), text, origin });
  }, []);
  const closeAddGames = useCallback(() => setDialog(null), []);

  useEffect(() => {
    const isTyping = (target) => target instanceof HTMLElement && (
      target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
    const onPaste = (event) => {
      if (dialogOpenRef.current || isTyping(event.target)) return;
      const text = event.clipboardData?.getData('text/plain') || '';
      if (!text.trim()) return;
      event.preventDefault();
      openAddGames(text);
    };
    const onDragEnter = (event) => {
      if (!dragHasFiles(event) || dialogOpenRef.current) return;
      event.preventDefault();
      dragDepth.current += 1;
      setDropOverlay(true);
    };
    const onDragOver = (event) => {
      if (!dragHasFiles(event) || dialogOpenRef.current) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    };
    const onDragLeave = (event) => {
      if (!dragHasFiles(event) || dialogOpenRef.current) return;
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setDropOverlay(false);
    };
    const onDrop = async (event) => {
      if (!dragHasFiles(event) || dialogOpenRef.current) return;
      event.preventDefault();
      dragDepth.current = 0;
      setDropOverlay(false);
      const { text, errors } = await readPgnFiles(event.dataTransfer.files || []);
      if (errors.length) setNotice(errors.map((error) => `${error.label}: ${error.message}`).join(' '));
      if (text) openAddGames(text);
    };
    window.addEventListener('paste', onPaste);
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [openAddGames]);

  const boardStackRef = useRef(null);
  const boardToolbarRef = useRef(null);
  const focusRafRef = useRef(null);
  useEffect(() => () => {
    if (focusRafRef.current) {
      window.cancelAnimationFrame(focusRafRef.current);
      focusRafRef.current = null;
    }
  }, []);
  const stepToPosition = useCallback((nextIndex) => {
    setPositionIndex(Math.max(-1, Math.min(finalIndex, nextIndex)));
    if (focusRafRef.current) window.cancelAnimationFrame(focusRafRef.current);
    focusRafRef.current = window.requestAnimationFrame(() => {
      focusRafRef.current = null;
      boardStackRef.current?.focus();
    });
  }, [finalIndex]);

  useGlobalBoardShortcuts({
    containerRef: boardStackRef,
    controlsRef: boardToolbarRef,
    enabled: !dialog,
    onPrev: () => { if (records.length) setPositionIndex((value) => Math.max(-1, value - 1)); },
    onNext: () => { if (records.length) setPositionIndex((value) => Math.min(finalIndex, value + 1)); },
    onFirst: () => { if (records.length) setPositionIndex(-1); },
    onLast: () => { if (records.length) setPositionIndex(finalIndex); },
    onFlip: flipBoard,
    onToggleSound: toggleSound
  });

  const startReview = async (game, options = {}) => {
    if (!game || !onReview) return;
    setSubmitting(true);
    setReviewError('');
    try {
      const result = await onReview(game.pgn, {
        importSource: game.provider,
        username: game.username,
        id: game.externalId,
        url: game.url,
        accountId: game.accountId,
        accountLabel: game.accountLabel
      }, options);
      if (result?.ok === false) setReviewError([result.error, result.hint].filter(Boolean).join(' '));
    } catch (error) {
      setReviewError(error?.message || 'The review could not start.');
    } finally {
      setSubmitting(false);
    }
  };

  const activate = (game, options = {}) => {
    if (!game) return;
    const saved = reviewFor(game);
    // A saved review in the other mode must not hide the mode the user picked.
    const savedFast = saved?.review?.analysisSettings?.fastMode;
    const modeChanged = Boolean(saved)
      && typeof options.fastMode === 'boolean'
      && typeof savedFast === 'boolean'
      && savedFast !== options.fastMode;
    if (saved && !options.force && !modeChanged) onOpenReview?.(saved);
    else void startReview(game, { ...options, force: Boolean(options.force || modeChanged) });
  };

  const syncText = (() => {
    if (gameImport.syncing) return 'syncing…';
    if (!gameImport.online) return 'offline';
    if (gameImport.overallState === 'rate-limited') return 'rate-limited';
    if (gameImport.overallState === 'partial') return 'partial · retry in Add games';
    if (gameImport.lastSyncAt) return relativeSyncLabel(gameImport.lastSyncAt, now);
    if (games.length) return 'saved on this device';
    return accounts.length ? 'waiting to sync' : 'add a PGN or connect an account';
  })();
  const countLabel = `${games.length} game${games.length === 1 ? '' : 's'} · ${syncText}`;

  const showNoAccounts = accounts.length === 0;
  const showImportingEmpty = !games.length && accounts.length > 0 && gameImport.syncing;
  const noMatches = games.length > 0 && filteredGames.length === 0;

  const gamesPanel = <div
    className={`gr-games-column ${mobileGamesOpen ? 'is-open' : ''}${isPhone && activePhoneView === 'games' ? ' is-phone-active' : ''}`}
    aria-label="Your games"
    aria-hidden={gamesPanelHidden ? 'true' : undefined}
    ref={gamesPanelRef}
  >
    <div className="gr-games-heading">
      <div>
        <h1>Your games</h1>
        <div className="gr-games-count" aria-live="polite">{countLabel}</div>
      </div>
      <div className="gr-games-heading-actions">
        <button
          className="gr-sync"
          type="button"
          onClick={() => { void handleManualSync(); }}
          disabled={!accounts.length || gameImport.syncing || !gameImport.online}
          title={!accounts.length ? 'Connect an account in Settings → Accounts to sync games.' : !gameImport.online ? 'You are offline.' : 'Sync recent games from connected accounts'}
        >
          {gameImport.syncing ? <Loader2 className="gr-spin" size={16} aria-hidden="true" /> : <RefreshCw size={16} aria-hidden="true" />}
          Sync
        </button>
        {isPhone && (
          <button
            type="button"
            className="gr-phone-add-btn"
            data-testid="gr-phone-add-pgn"
            onClick={(event) => openAddGames('', event.currentTarget)}
          >
            <Upload size={14} aria-hidden="true" />
            Add PGN
          </button>
        )}
        <button className="gr-games-close" type="button" onClick={closeMobileGames} aria-label="Close Your games" data-autofocus>
          <X size={18} aria-hidden="true" />
        </button>
      </div>
    </div>
    {isPhone && (reviewError || message) && (
      <p className="gr-summary-error" role="alert">{reviewError || message}</p>
    )}

    {accounts.length > 1 && <div className="gr-account-chips" role="group" aria-label="Filter by account">
      <button type="button" className={accountFilter === 'all' ? 'is-active' : ''} aria-pressed={accountFilter === 'all'} onClick={() => setAccountFilter('all')}>All accounts</button>
      {accountFilterOptions.map((account) => <button
        type="button"
        key={account.id}
        className={accountFilter === account.id ? 'is-active' : ''}
        aria-pressed={accountFilter === account.id}
        title={`${account.label} · ${account.provider === 'chesscom' ? 'Chess.com' : 'Lichess'}`}
        onClick={() => setAccountFilter(account.id)}
      >{account.label}</button>)}
    </div>}

    <div className="gr-filter-row">
      <label className="gr-search" htmlFor="gr-games-search">
        <Search size={16} aria-hidden="true" />
        <span className="sr-only">Search opponent or opening</span>
        <input
          id="gr-games-search"
          name="games-search"
          aria-label="Search opponent or opening"
          autoComplete="off"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Opponent or opening"
          type="search"
        />
      </label>
      <div className="gr-segmented" role="group" aria-label="Filter games">
        <button type="button" className={filter === 'all' ? 'is-active' : ''} aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>All</button>
        <button type="button" className={filter === 'to-review' ? 'is-active' : ''} aria-pressed={filter === 'to-review'} onClick={() => setFilter('to-review')}>To review</button>
        <button type="button" className={filter === 'losses' ? 'is-active' : ''} aria-pressed={filter === 'losses'} onClick={() => setFilter('losses')}>Losses</button>
      </div>
    </div>

    {(batchBusy || batchStatus?.complete || (batchTarget.length > 1 && onReviewBatch && engine.available === true)) && (
      <div className="gr-batch-bar" data-testid="batch-review-bar" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.6rem', padding: '0.5rem 0.75rem', borderBottom: '1px solid var(--border)', fontSize: '0.82rem' }}>
        {batchBusy ? (
          <>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
              <Loader2 className="gr-spin" size={14} aria-hidden="true" />
              {batchStatus?.source === 'sync' ? 'Auto-reviewing' : 'Reviewing'} {batchStatus?.done || 0} of {batchStatus?.total || 0}{batchStatus?.current ? ` · ${batchStatus.current}` : '…'}
            </span>
            <button type="button" className="ghost compact" data-testid="batch-review-cancel" onClick={() => onCancelBatch?.()}>Cancel</button>
          </>
        ) : batchStatus?.complete ? (
          <>
            <span>
              {batchStatus.source === 'sync' ? 'Auto-review' : 'Batch review'} {batchStatus.cancelled ? 'cancelled' : 'complete'}: {Math.max(0, batchStatus.done - (batchStatus.failed || 0))} reviewed
              {batchStatus.failed ? ` · ${batchStatus.failed} failed` : ''}.
            </span>
            {batchTarget.length > 0 && onReviewBatch && engine.available === true && (
              <button type="button" className="secondary compact" onClick={() => onReviewBatch(batchTarget)}>
                Review next {batchTarget.length}
              </button>
            )}
          </>
        ) : (
          <>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
              <span>{unreviewedGames.length} unreviewed game{unreviewedGames.length === 1 ? '' : 's'}</span>
              {batchTarget.length >= 50 && (
                <span
                  data-testid="batch-compute-hint"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', color: '#f59e0b', fontSize: '0.76rem' }}
                  title="Local Stockfish analysis uses sustained CPU for large batches. Adjust batch size in Settings."
                >
                  <AlertTriangle size={12} aria-hidden="true" /> Heavy local CPU
                </span>
              )}
            </span>
            <button type="button" className="secondary compact" data-testid="review-batch-button" disabled={busy || submitting} onClick={() => onReviewBatch(batchTarget)}>
              <BarChart3 size={14} aria-hidden="true" /> Review next {batchTarget.length}
            </button>
          </>
        )}
      </div>
    )}

    <div className="gr-games-list-region">
      {showNoAccounts && !games.length
        ? <div className="gr-empty" data-testid="games-empty-no-accounts">
          <h2>Bring in your first game</h2>
          <p>Connect a Chess.com or Lichess account, or add a PGN. Everything stays in this browser.</p>
          <div className="gr-empty-actions">
            <button className="gr-secondary" type="button" onClick={() => onOpenAccountSettings?.()}>Connect an account</button>
            <button className="gr-primary gr-compact" type="button" onClick={(event) => openAddGames('', event.currentTarget)}>Add games</button>
          </div>
        </div>
        : showImportingEmpty
          ? <div className="gr-empty" role="status" data-testid="games-empty-importing">
            <Loader2 className="gr-spin" size={22} aria-hidden="true" />
            <h2>{isFullAccountImport ? 'Importing your full account history' : 'Importing your recent games'}</h2>
            <p>{isFullAccountImport ? 'Walking your full archive can take a few minutes. Newest games appear first.' : 'New games appear newest first as each account finishes.'}</p>
          </div>
          : noMatches
            ? <div className="gr-empty" data-testid="games-empty-filtered">
              <h2>No games match</h2>
              <p>Try another opponent or opening, or clear the filters.</p>
              <button className="gr-secondary" type="button" onClick={() => { setQuery(''); setFilter('all'); setAccountFilter('all'); }}>Clear filters</button>
            </div>
            : games.length
              ? <GameList
                games={filteredGames}
                selectedKey={selectedGame?.key || ''}
                reviewFor={reviewFor}
                accounts={accounts}
                onSelect={(game) => {
                  setSelectedKey(game.key);
                  if (isPhone) activate(game, { fastMode: reviewSpeed === 'fast' });
                }}
                onActivate={(game) => activate(game, { fastMode: reviewSpeed === 'fast' })}
              />
              : <div className="gr-empty" data-testid="games-empty">
                <h2>No games here yet</h2>
                <p>Drop a PGN, paste one with Ctrl V, or add games below.</p>
              </div>}
    </div>

    {showNoAccounts && !games.length ? (
      <p className="gr-dropbar-hint">
        <Upload size={15} aria-hidden="true" />
        <span>Tip: drop a PGN anywhere on this page, or paste with Ctrl V.</span>
      </p>
    ) : (
      <button className="gr-dropbar" type="button" onClick={(event) => openAddGames('', event.currentTarget)}>
        <Upload size={18} aria-hidden="true" />
        <span>Drop a PGN anywhere, or paste with Ctrl V</span>
        <strong>Add games</strong>
      </button>
    )}
  </div>;

  return <div ref={homeRootRef} className={`gr-home${isPhone ? ` is-phone-view-${activePhoneView}` : ''}`} data-testid="game-review-home">
    {notice && <div className="gr-home-notice" role="alert"><AlertCircle size={16} aria-hidden="true" />{notice}<button type="button" onClick={() => setNotice('')} aria-label="Dismiss notice"><X size={14} aria-hidden="true" /></button></div>}
    {!isPhone && compact && <div className="gr-compact-head">
      <button ref={gamesButtonRef} type="button" className="gr-games-toggle" onClick={() => setMobileGamesOpen(true)}>
        <span>Your games</span>
        <small aria-hidden="true">{games.length}</small>
      </button>
    </div>}
    {compact && !isPhone && mobileGamesOpen && <button type="button" className="gr-slide-backdrop" aria-label="Close Your games" onClick={closeMobileGames} />}
    {gamesPanel}

    {!isPhone && <section className="gr-board-column" aria-label="Selected game board">
      <div
        ref={boardStackRef}
        className="gr-board-stack"
        data-testid="home-board-focus"
        tabIndex={0}
        role="group"
        aria-label="Selected game board. Use Left and Right arrow keys to step through moves, or Up and Down to jump to the start or end."
        onClick={(event) => event.currentTarget.focus()}
      >
        <div className={`gr-player-strip ${orientation === 'w' ? 'opponent black' : 'opponent white'}`}>
          <span className="gr-color-square" aria-hidden="true" />
          <strong>{selectedGame ? selectedGame.opponent : 'Opponent'}</strong>
          <span className="gr-player-rating">{selectedGame?.opponentRating || 'Unrated'}</span>
        </div>
        <div className="gr-board-frame">
          <Board
            fen={boardFen}
            timelineMove={timelineMove}
            orientation={orientation}
            resetKey={selectedGame?.key || 'empty-board'}
            showAppearance={false}
            arrowNavigation
            keyboardTabIndex={-1}
          />
        </div>
        <div className={`gr-player-strip ${orientation === 'w' ? 'you white' : 'you black'}`}>
          <span className="gr-color-square" aria-hidden="true" />
          <strong>You</strong>
          <span className="gr-player-rating">{selectedGame?.youRating || 'Unrated'}</span>
        </div>
      </div>
      <div className="gr-board-toolbar" ref={boardToolbarRef} role="group" aria-label="Board controls">
        <button type="button" className="gr-icon-button" aria-label="Go to the starting position" title="First move" disabled={!records.length || safeIndex <= -1} onClick={() => stepToPosition(-1)}><SkipBack size={17} aria-hidden="true" /></button>
        <button type="button" className="gr-icon-button" aria-label="Previous move" title="Previous move" disabled={!records.length || safeIndex <= -1} onClick={() => stepToPosition(safeIndex - 1)}><ChevronLeft size={18} aria-hidden="true" /></button>
        <button type="button" className="gr-icon-button" aria-label="Next move" title="Next move" disabled={!records.length || safeIndex >= finalIndex} onClick={() => stepToPosition(safeIndex + 1)}><ChevronRight size={18} aria-hidden="true" /></button>
        <button type="button" className="gr-icon-button" aria-label="Go to the final position" title="Last move" disabled={!records.length || safeIndex >= finalIndex} onClick={() => stepToPosition(finalIndex)}><SkipForward size={17} aria-hidden="true" /></button>
        <span className="gr-toolbar-divider" aria-hidden="true" />
        <button type="button" className="gr-icon-button" data-testid="home-flip" aria-label="Flip board" aria-pressed={orientation === 'b'} title="Flip & save board side (F)" onClick={flipBoard}><ArrowUpDown size={17} aria-hidden="true" /></button>
        <BoardSoundControl className="gr-icon-button" />
        <div className="gr-board-settings"><BoardAppearanceControl /></div>
      </div>
    </section>}

    {!isPhone && <aside className="gr-summary-column" aria-label="Selected game summary">
      {selectedGame
        ? <SummaryCard
          game={selectedGame}
          reviewItem={selectedReview}
          userAccuracy={userAccuracy}
          opponentAccuracy={opponentAccuracy}
          engine={engine}
          busy={busy || submitting}
          error={reviewError || message}
          reviewSpeed={reviewSpeed}
          onChangeReviewSpeed={handleChangeReviewSpeed}
          onReview={() => activate(selectedGame, { fastMode: reviewSpeed === 'fast' })}
          onOpenReview={() => selectedReview && onOpenReview?.(selectedReview)}
          onOpenAccountSettings={onOpenAccountSettings}
        />
        : <div className="gr-summary-card gr-summary-empty">
          <span className="gr-eyebrow">Selected game</span>
          <h2>Select a game</h2>
          <p>Choose a game from Your games to see the final position and start a review.</p>
        </div>}
    </aside>}

    {dialog && <AddGamesDialog
      key={dialog.key}
      initialText={dialog.text || pgn}
      origin={dialog.origin}
      games={games}
      accounts={accounts}
      statuses={gameImport.statuses}
      syncing={gameImport.syncing}
      online={gameImport.online}
      lastSyncAt={gameImport.lastSyncAt}
      syncAll={syncGames}
      cancel={gameImport.cancel}
      retry={gameImport.retry}
      onAddGames={onAddGames}
      onReviewGame={(game) => startReview(game, { fastMode: reviewSpeed === 'fast' })}
      onOpenAccountSettings={onOpenAccountSettings}
      onClose={closeAddGames}
    />}

    {dropOverlay && <div className="gr-drop-overlay" role="status" aria-live="polite">
      <ArrowDownToLine size={34} aria-hidden="true" />
      <strong>Drop PGN files to add games</strong>
      <span>Multi-game files are fine. Nothing is uploaded.</span>
    </div>}
  </div>;
}

function GameList({ games, selectedKey, reviewFor, accounts, onSelect, onActivate }) {
  const scrollerRef = useRef(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(420);
  const selectedIndex = Math.max(0, games.findIndex((game) => game.key === selectedKey));
  const selectedGame = games[selectedIndex] || null;

  useEffect(() => {
    const node = scrollerRef.current;
    if (!node) return undefined;
    const sync = () => setViewportHeight(node.clientHeight || 420);
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const node = scrollerRef.current;
    if (!node || !games.length) return;
    const top = selectedIndex * ROW_HEIGHT;
    if (top < node.scrollTop) node.scrollTop = top;
    else if (top + ROW_HEIGHT > node.scrollTop + node.clientHeight) node.scrollTop = top + ROW_HEIGHT - node.clientHeight;
    setScrollTop(node.scrollTop);
  }, [games.length, selectedIndex]);

  if (!games.length) return null;
  const start = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const end = Math.min(games.length, Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN);
  const visible = games.slice(start, end);

  const onKeyDown = (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    let next = null;
    if (event.key === 'ArrowDown') next = Math.min(games.length - 1, selectedIndex + 1);
    else if (event.key === 'ArrowUp') next = Math.max(0, selectedIndex - 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = games.length - 1;
    else if (event.key === 'PageDown') next = Math.min(games.length - 1, selectedIndex + 8);
    else if (event.key === 'PageUp') next = Math.max(0, selectedIndex - 8);
    else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onActivate(selectedGame);
      return;
    } else return;
    event.preventDefault();
    onSelect(games[next]);
  };

  return <div
    className="gr-game-list"
    ref={scrollerRef}
    role="grid"
    tabIndex={0}
    aria-label={VIRTUAL_LIST_LABEL}
    aria-rowcount={games.length}
    aria-activedescendant={selectedGame ? `game-row-${selectedGame.key}` : undefined}
    onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
    onKeyDown={onKeyDown}
    onFocus={() => { if (selectedGame) onSelect(selectedGame); }}
  >
    <div className="gr-game-list-spacer" style={{ height: games.length * ROW_HEIGHT }}>
      {visible.map((game, offset) => {
        const index = start + offset;
        const saved = reviewFor(game);
        const accuracy = saved ? reviewAccuracy(saved.review, game.userColor) : null;
        const overallGrade = saved ? gradeOverallGameForSide(saved.review, saved.review?.records, game.userColor) : null;
        const outcome = outcomePresentation(game.outcome);
        const account = accountNameForGame(game, accounts);
        return <div
          id={`game-row-${game.key}`}
          key={game.key}
          className={`gr-game-row ${game.key === selectedKey ? 'is-selected' : ''}`}
          role="row"
          aria-selected={game.key === selectedKey}
          aria-rowindex={index + 1}
          aria-label={`${outcome.label} against ${game.opponent}, ${game.timeControlLabel}, ${game.dateLabel}, ${game.opening}. ${saved ? `Reviewed, ${accuracyText(accuracy)} accuracy${overallGrade ? `, ${overallGrade.label}` : ''}.` : 'Not reviewed.'}`}
          style={{ top: index * ROW_HEIGHT }}
          onClick={() => onSelect(game)}
        >
          <span className={`gr-result-result ${outcome.className}`} role="gridcell" aria-label={outcome.label}>
            <b aria-hidden="true">{outcome.symbol}</b>
            <span>{outcome.label}</span>
          </span>
          <span className="gr-game-main" role="gridcell">
            <strong>vs {game.opponent} · {game.opponentRating || 'Unrated'}</strong>
            <small>{game.timeControlLabel} · {game.dateLabel} · {game.opening} · {account}</small>
          </span>
          <span className="gr-game-action" role="gridcell">
            {saved
              ? <span className="gr-game-score-wrap">
                {overallGrade && (
                  <span
                    className={`quality-notation ${overallGrade.type}`}
                    data-testid="gr-game-grade-icon"
                    title={`Overall game score: ${overallGrade.label}`}
                    aria-hidden="true"
                  >
                    <MoveQualityIcon type={overallGrade.type} size={11} strokeWidth={2.9} />
                  </span>
                )}
                <span className="gr-game-score-text"><strong>{accuracyText(accuracy)}</strong><small>accuracy</small></span>
              </span>
              : <button type="button" tabIndex={-1} className="gr-review-button" aria-label={`Review game against ${game.opponent}`} onClick={(event) => { event.stopPropagation(); onActivate(game); }}>Review</button>}
          </span>
        </div>;
      })}
    </div>
  </div>;
}

function SummaryCard({ game, reviewItem, userAccuracy, opponentAccuracy, engine, busy, error, reviewSpeed = 'standard', onChangeReviewSpeed, onReview, onOpenReview, onOpenAccountSettings }) {
  const outcome = outcomePresentation(game.outcome);
  const title = game.outcome === 'loss'
    ? `Lost to ${game.opponent}`
    : game.outcome === 'win' ? `Won against ${game.opponent}`
      : game.outcome === 'draw' ? `Drew with ${game.opponent}` : `Playing ${game.opponent}`;
  const engineReady = engine.available === true;
  const hostLocked = Boolean(engine.hostLocked || engine.requiresPin || engine.adminLocked);
  const actionLabel = reviewItem ? 'Open review' : hostLocked ? 'Unlock host features' : engine.available === null ? 'Checking engine…' : engine.warmingUp ? 'Engine is warming up' : engineReady ? 'Review game' : 'Engine unavailable';
  const disabled = !reviewItem && (busy || !engineReady || hostLocked);
  const engineReason = engine.error || (engine.warmingUp ? 'Stockfish is starting.' : 'No ready Stockfish worker was found.');
  const engineFix = engine.hint || 'Start the local API and Stockfish, then reload this page.';
  const isFast = reviewSpeed === 'fast';
  const note = reviewItem
    ? 'Saved on this device — opens immediately.'
    : engineReady
      ? `${isFast ? 'Fast 1-PV review (~15s).' : 'Standard MultiPV=3 review (~40s).'}${engine.busyWorkers > 0 || engine.queueLength > 0 ? ' The engine is busy; this review will wait its turn.' : ''} Reviews are saved on this device.`
      : `${engineReason} ${engineFix}`;
  return <div className="gr-summary-card">
    <span className="gr-eyebrow">Selected game</span>
    <h2>{title}</h2>
    <p className="gr-summary-ending">{endingText(game)} · {game.userColor === 'w' ? 'White' : 'Black'}</p>
    <div className="gr-summary-facts">
      <div><span>Time control</span><strong>{game.timeControlLabel || formatTimeControl(game.timeControl)}</strong></div>
      <div><span>Played</span><strong>{game.dateLabel}</strong></div>
      <div><span>Opening</span><strong>{game.opening}</strong></div>
      <div><span>Account</span><strong>{game.accountLabel || game.providerName}{game.providerName && game.accountLabel && game.accountLabel.toLowerCase() !== game.providerName.toLowerCase() ? <small>{game.providerName}</small> : null}</strong></div>
    </div>
    <div className="gr-summary-rule" />
    {reviewItem && (() => {
      const userGrade = gradeOverallGameForSide(reviewItem.review, reviewItem.review?.records, game.userColor);
      const oppColor = game.userColor === 'w' ? 'b' : 'w';
      const oppGrade = gradeOverallGameForSide(reviewItem.review, reviewItem.review?.records, oppColor);
      return <div className="gr-summary-accuracy" aria-label="Accuracy and overall score">
        <div>
          <strong className="gr-summary-acc-val">
            {userGrade && (
              <span className={`quality-notation ${userGrade.type}`} data-testid="gr-summary-grade-you" title={`Overall score: ${userGrade.label}`}>
                <MoveQualityIcon type={userGrade.type} size={11} strokeWidth={2.9} />
              </span>
            )}
            {accuracyText(userAccuracy)}
          </strong>
          <span>Your accuracy</span>
        </div>
        <div>
          <strong className="gr-summary-acc-val">
            {oppGrade && (
              <span className={`quality-notation ${oppGrade.type}`} data-testid="gr-summary-grade-opp" title={`Opponent overall score: ${oppGrade.label}`}>
                <MoveQualityIcon type={oppGrade.type} size={11} strokeWidth={2.9} />
              </span>
            )}
            {accuracyText(opponentAccuracy)}
          </strong>
          <span>Opponent</span>
        </div>
      </div>;
    })()}
    {!reviewItem && <div className="gr-speed-row">
      <span className="gr-speed-label">Review mode</span>
      <div className="gr-speed-toggle" role="group" aria-label="Review speed mode" data-testid="review-speed-toggle">
        <button
          type="button"
          className={!isFast ? 'is-active' : ''}
          aria-pressed={!isFast}
          data-testid="review-speed-standard"
          title="MultiPV=3 Stockfish analysis with 7-piece Syzygy tablebases"
          onClick={() => onChangeReviewSpeed?.('standard')}
        >Standard</button>
        <button
          type="button"
          className={isFast ? 'is-active' : ''}
          aria-pressed={isFast}
          data-testid="review-speed-fast"
          title="Fast 1-PV Stockfish analysis with 7-piece Syzygy tablebases"
          onClick={() => onChangeReviewSpeed?.('fast')}
        >Fast (1-PV)</button>
      </div>
    </div>}
    <button
      type="button"
      className="gr-primary gr-review-primary"
      disabled={disabled}
      onClick={reviewItem ? onOpenReview : onReview}
      title={disabled && !hostLocked ? `${engineReason} ${engineFix}` : undefined}
    >
      {busy && !reviewItem ? <Loader2 className="gr-spin" size={18} aria-hidden="true" /> : reviewItem ? <BarChart3 size={18} aria-hidden="true" /> : <BarChart3 size={18} aria-hidden="true" />}
      {busy && !reviewItem ? 'Starting review…' : actionLabel}
    </button>
    {hostLocked && <button type="button" className="gr-unlock-link" onClick={onOpenAccountSettings}>Open host settings</button>}
    <p className={`gr-engine-note ${!engineReady && !reviewItem ? 'is-warning' : ''}`}>{note}</p>
    {error && <p className="gr-summary-error" role="alert">{error}</p>}
    {game.url
      ? <a className="gr-provider-link" href={game.url} target="_blank" rel="noopener noreferrer">Open on {game.providerName}<ExternalLink size={14} aria-hidden="true" /></a>
      : <div className="gr-provider-link is-static">Local PGN · stored on this device</div>}
  </div>;
}

function AddGamesDialog({
  initialText = '', origin, games, accounts, statuses, syncing, online, lastSyncAt,
  syncAll, cancel, retry, onAddGames, onReviewGame, onOpenAccountSettings, onClose
}) {
  const [text, setText] = useState(initialText || '');
  const [fileErrors, setFileErrors] = useState([]);
  const [dropActive, setDropActive] = useState(false);
  const [adding, setAdding] = useState(false);
  const dialogRef = useRef(null);
  const inputRef = useRef(null);
  const startedRef = useRef(false);
  useFocusTrap(dialogRef, true, onClose);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    if (accounts.length) syncAll?.({ force: false });
  }, [accounts.length, syncAll]);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previousOverflow; };
  }, []);

  const parsed = useMemo(() => (text.trim() ? parsePgnText(text) : { games: [], errors: [] }), [text]);
  const { newGames, duplicates } = useMemo(() => {
    const known = new Set();
    for (const game of games) {
      for (const key of gameIdentityKeys(game)) known.add(key);
    }
    const unique = [];
    let duplicateCount = 0;
    for (const game of parsed.games) {
      const identities = [...gameIdentityKeys(game)];
      if (identities.some((key) => known.has(key))) duplicateCount += 1;
      else {
        unique.push(game);
        for (const key of identities) known.add(key);
      }
    }
    return { newGames: unique, duplicates: duplicateCount };
  }, [games, parsed.games]);

  const errors = [...fileErrors, ...parsed.errors];
  const foundLabel = parsed.games.length
    ? `${parsed.games.length} game${parsed.games.length === 1 ? '' : 's'} found · ${duplicates ? `${duplicates} already in your library` : 'none already in your library'}`
    : text.trim() ? 'No readable games yet' : 'Add a PGN to see games here';

  const readFiles = async (files) => {
    setFileErrors([]);
    const { text: next, errors: readErrors } = await readPgnFiles(files || []);
    setFileErrors(readErrors);
    if (next) setText((current) => current.trim() ? `${current.trim()}\n\n${next}` : next);
  };

  const add = async (reviewFirst) => {
    if (!newGames.length) return;
    setAdding(true);
    const first = newGames[0];
    onAddGames(newGames);
    onClose();
    if (reviewFirst && first) await onReviewGame(first);
  };

  const progressAccounts = accounts.map((account) => {
    const status = statuses?.[account.id] || {};
    const state = status.state || (lastSyncAt ? 'connected' : 'idle');
    return { account, status, state };
  });

  return <div
    className="gr-dialog-backdrop"
    onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
  >
    <section
      className="gr-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="gr-add-games-title"
      ref={dialogRef}
      style={origin ? { transformOrigin: origin } : undefined}
    >
      <header className="gr-dialog-head">
        <h2 id="gr-add-games-title">Add games</h2>
        <button type="button" className="gr-dialog-close" onClick={onClose} aria-label="Close Add games" data-autofocus>
          <X size={20} aria-hidden="true" />
        </button>
      </header>
      <div className="gr-dialog-scroll">
        <div
          className={`gr-dropzone ${dropActive ? 'is-active' : ''}`}
          onDragOver={(event) => { event.preventDefault(); setDropActive(true); }}
          onDragLeave={() => setDropActive(false)}
          onDrop={(event) => { event.preventDefault(); event.stopPropagation(); setDropActive(false); void readFiles(event.dataTransfer.files); }}
        >
          <Upload size={24} aria-hidden="true" />
          <strong>Drop PGN files here</strong>
          <div className="gr-dropzone-hint">
            <button type="button" className="gr-dropzone-choose" onClick={() => inputRef.current?.click()}>or choose files</button>
            <span>· multi-game PGNs are fine</span>
          </div>
          <input
            ref={inputRef}
            type="file"
            accept=".pgn,application/x-chess-pgn,text/plain"
            multiple
            hidden
            onChange={(event) => { void readFiles(event.target.files); event.target.value = ''; }}
          />
        </div>

        <label className="gr-paste">
          <span className="sr-only">Or paste a PGN here</span>
          <textarea
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder={'Or paste a PGN here…\n1. e4 c5 2. Nf3 d6 3. d4 cxd4 …'}
            spellCheck="false"
          />
        </label>

        <div className="gr-dialog-detected">
          <p aria-live="polite" data-testid="detected-games">{foundLabel}</p>
          {newGames.length > 0 && <div className="gr-dialog-add-actions">
            <button type="button" className="gr-primary" onClick={() => { void add(true); }} disabled={adding}>
              {adding ? <Loader2 className="gr-spin" size={16} aria-hidden="true" /> : null}
              Add {newGames.length} and review the first
            </button>
            <button type="button" className="gr-dialog-link" onClick={() => { void add(false); }} disabled={adding}>Add {newGames.length} only</button>
          </div>}
        </div>

        {errors.length > 0 && <div className="gr-parse-errors" role="alert">
          <div><AlertCircle size={16} aria-hidden="true" /><strong>{errors.length} game{errors.length === 1 ? '' : 's'} could not be read</strong></div>
          <ul>{errors.map((error, index) => <li key={`${error.label}-${index}`}><span>{error.label}</span>{error.message}</li>)}</ul>
        </div>}

        <section className="gr-auto-import" aria-label="Auto-import from accounts">
          <div className="gr-auto-import-title"><span>Auto-import from accounts</span>{!online && <small><WifiOff size={13} aria-hidden="true" /> offline</small>}</div>
          {accounts.length === 0
            ? <div className="gr-auto-empty">
              <p>No accounts connected. Add one in Settings → Accounts and recent games import automatically.</p>
            </div>
            : <div className="gr-account-import-list">
              {progressAccounts.map(({ account, status, state }) => {
                const importing = state === 'importing';
                const total = Math.max(1, Number(status.total) || 0);
                const done = Math.min(total, Number(status.done) || 0);
                const percent = importing ? Math.round((done / total) * 100) : 100;
                const isError = ['partial', 'offline', 'rate-limited', 'error', 'cancelled'].includes(state);
                const text = importing
                  ? `importing… ${done} of ${total}`
                  : state === 'partial' ? `partial${status.imported ? ` · ${status.imported} new` : ''}`
                    : state === 'offline' ? 'offline'
                      : state === 'rate-limited' ? 'rate-limited'
                        : state === 'cancelled' ? 'cancelled'
                          : state === 'error' ? 'needs attention'
                            : 'up to date';
                return <div className={`gr-account-import-row ${importing ? 'is-importing' : ''} ${isError ? 'is-error' : ''}`} key={account.id} data-testid={`account-import-${account.id}`}>
                  <div className="gr-account-import-head">
                    <strong>{accountDisplayName(account)} <small>· {account.provider === 'chesscom' ? 'Chess.com' : 'Lichess'}</small></strong>
                    <span>{text}</span>
                  </div>
                  {importing && <div className="gr-import-progress" role="progressbar" aria-label={`Importing ${accountDisplayName(account)}`} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}><span style={{ width: `${percent}%` }} /></div>}
                  {isError && <div className="gr-account-import-error">
                    <span>{status.error || (state === 'rate-limited' ? 'Wait a minute before retrying.' : 'Check the provider and retry.')}</span>
                    <button type="button" onClick={() => retry?.(account)} disabled={syncing}>Retry</button>
                  </div>}
                </div>;
              })}
            </div>}
          <div className="gr-auto-import-actions">
            {syncing
              ? <button type="button" className="gr-secondary" onClick={cancel}>Cancel import</button>
              : <button type="button" className="gr-secondary" onClick={() => syncAll?.({ force: true })} disabled={!accounts.length || !online}>Sync accounts</button>}
            <button type="button" className="gr-secondary" onClick={() => { onClose(); onOpenAccountSettings?.(); }}>Manage accounts</button>
          </div>
        </section>
      </div>
    </section>
  </div>;
}
