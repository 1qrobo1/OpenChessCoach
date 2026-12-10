import { Fragment, useEffect, useMemo, useState } from 'react';
import { ExternalLink, FileText, Target } from 'lucide-react';
import { fetchEngineHealth } from '../api/client.js';
import { ENGINE_MODE_EVENT } from '../engine/stockfish-worker-pool.js';
import { readInteractionPreferences } from '../state/appearance.js';
import { EXTERNAL_LINK_BASE, IN_THE_MEANTIME_LINKS } from '../data/external-links.js';
import { pgnKey } from '../state/library.js';

// One presentation contract for every page header: eyebrow, title, optional
// description, and an optional right-hand summary/action block. Page-specific
// classes (daily-hero, training-hero, opening-hero) stay on the section.
// Decorative corner artwork is deliberately absent — Phase 1 removed the
// oversized hero icons, so no component should render them again.
export function PageHeader({ eyebrow, title, description, aside, className = '', children }) {
  return <section className={`hero${className ? ` ${className}` : ''}`}>
    <div>
      {eyebrow && <span className="eyebrow">{eyebrow}</span>}
      <h1>{title}</h1>
      {description && <p>{description}</p>}
      {children}
    </div>
    {aside}
  </section>;
}

// A block-level empty state with an optional title, explanation, extra content
// and an action. It renders the existing .empty-state surface so no screen
// needs its own dashed-box markup. Inline paragraph notices are left alone.
export function EmptyState({ title, description, action, children, className = '', ...rest }) {
  return <div className={`empty-state${className ? ` ${className}` : ''}`} {...rest}>
    {title && <h3>{title}</h3>}
    {description && <p>{description}</p>}
    {children}
    {action}
  </div>;
}

// External links are plain visible text — never fetched, never embedded.
export function externalLinksVisible() {
  return readInteractionPreferences().externalLinks !== false;
}

// One lichess.org anchor as plain text: opens in a new tab with
// noopener/noreferrer and always shows a visible "Opens lichess.org" hint
// next to the Lucide external-link icon. No logos or other artwork.
export function ExternalLichessLink({ path, label }) {
  return <a className="external-link" data-testid="external-link" data-path={path} href={`${EXTERNAL_LINK_BASE}${path}`} target="_blank" rel="noopener noreferrer">
    <span>{label}</span>
    <ExternalLink size={13} aria-hidden="true" />
    <small>Opens lichess.org</small>
  </a>;
}

const INITIAL_ENGINE_HEALTH = Object.freeze({
  status: 'checking',
  available: null,
  runtime: 'unknown',
  warmingUp: false,
  error: '',
  hint: '',
  path: '',
  workers: 0,
  readyWorkers: 0,
  busyWorkers: 0,
  queueLength: 0,
  lazyStart: false
});

let sharedEngineHealth = INITIAL_ENGINE_HEALTH;
const engineHealthListeners = new Set();
let engineHealthTimer = null;
let engineHealthInFlight = false;
let engineHealthActive = false;

function publishEngineHealth(next) {
  sharedEngineHealth = next;
  for (const listener of engineHealthListeners) {
    listener(next);
  }
}

function clearEngineHealthTimer() {
  if (engineHealthTimer !== null) {
    window.clearTimeout(engineHealthTimer);
    engineHealthTimer = null;
  }
}

function scheduleEngineHealthPoll(delayMs) {
  clearEngineHealthTimer();
  if (engineHealthListeners.size === 0) return;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  engineHealthTimer = window.setTimeout(() => {
    engineHealthTimer = null;
    pollEngineHealth();
  }, delayMs);
}

async function pollEngineHealth() {
  if (engineHealthInFlight || engineHealthListeners.size === 0) return;
  clearEngineHealthTimer();
  engineHealthInFlight = true;
  let warmingUp = false;
  try {
    const data = await fetchEngineHealth();
    if (engineHealthListeners.size === 0) return;
    const engine = data.engine || {};
    const lazyStart = Boolean(engine.lazyStart && engine.binaryExists);
    const available = Boolean(engine.available || lazyStart);
    const runtime = engine.runtime || 'server';
    warmingUp = Boolean(engine.warmingUp && !available);
    publishEngineHealth({
      status: available ? 'online' : warmingUp ? 'warming' : 'offline',
      available,
      runtime,
      warmingUp,
      error: lazyStart || warmingUp ? '' : engine.lastError || engine.lastProbeError || data.error || '',
      hint: runtime === 'browser-worker'
        ? 'Stockfish WASM runs locally in your browser WebWorker.'
        : lazyStart ? 'Stockfish starts on demand.' : warmingUp ? 'Stockfish is starting; this usually takes a few seconds.' : engine.hint || data.hint || '',
      path: engine.path || engine.name || '',
      workers: Number(engine.workers) || 0,
      readyWorkers: Number(engine.readyWorkers) || 0,
      busyWorkers: Number(engine.busyWorkers) || 0,
      queueLength: Number(engine.queueLength) || 0,
      lazyStart,
      hostLocked: Boolean(engine.hostLocked || engine.requiresPin || engine.adminLocked || data.hostLocked),
      requiresPin: Boolean(engine.requiresPin || engine.adminLocked),
      adminLocked: Boolean(engine.adminLocked)
    });
  } catch (error) {
    if (engineHealthListeners.size > 0) {
      publishEngineHealth({
        status: 'offline',
        available: false,
        runtime: 'server',
        warmingUp: false,
        error: error.message || 'The engine API is unreachable.',
        hint: 'Start the local API and Stockfish, then reload this page.',
        path: '',
        workers: 0,
        readyWorkers: 0,
        busyWorkers: 0,
        queueLength: 0,
        lazyStart: false,
        hostLocked: false,
        requiresPin: false,
        adminLocked: false
      });
    }
  } finally {
    engineHealthInFlight = false;
    if (engineHealthListeners.size > 0) {
      scheduleEngineHealthPoll(warmingUp ? 2000 : 30000);
    }
  }
}

function handleEngineModeChange() {
  pollEngineHealth();
}

function handleEngineVisibilityChange() {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
    clearEngineHealthTimer();
  } else {
    pollEngineHealth();
  }
}

function subscribeEngineHealth(listener) {
  engineHealthListeners.add(listener);
  if (!engineHealthActive && typeof window !== 'undefined') {
    engineHealthActive = true;
    window.addEventListener(ENGINE_MODE_EVENT, handleEngineModeChange);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleEngineVisibilityChange);
    }
    pollEngineHealth();
  }
  return () => {
    engineHealthListeners.delete(listener);
    if (engineHealthListeners.size === 0 && engineHealthActive && typeof window !== 'undefined') {
      engineHealthActive = false;
      clearEngineHealthTimer();
      window.removeEventListener(ENGINE_MODE_EVENT, handleEngineModeChange);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleEngineVisibilityChange);
      }
    }
  };
}

// Shared engine health probe. `available` is null until the first check lands;
// consumers must not present a green action until it resolves to true. The
// detail fields let the UI explain *why* analysis is unavailable instead of
// leaving a disabled button with no recovery path.
export function useEngineHealth() {
  const [health, setHealth] = useState(sharedEngineHealth);
  useEffect(() => {
    setHealth(sharedEngineHealth);
    return subscribeEngineHealth(setHealth);
  }, []);
  return health;
}

export function useEngineAvailability() {
  return useEngineHealth().available;
}

export function EngineStatus({ compact = false }) {
  const health = useEngineHealth();
  const state = health.available === null ? 'checking' : health.available ? 'online' : health.warmingUp ? 'warming' : 'offline';
  const queued = health.queueLength > 0;
  const busy = health.busyWorkers > 0;
  const isBrowser = health.runtime === 'browser-worker';
  const onlineLabel = queued
    ? `Engine busy · ${health.queueLength} queued`
    : busy ? 'Engine busy' : compact ? (isBrowser ? 'WebWorker ready' : 'Engine ready') : (isBrowser ? 'Stockfish WebWorker ready' : 'Engine API online');
  const label = state === 'online' ? onlineLabel : state === 'offline' ? 'Engine offline' : state === 'warming' ? 'Engine warming up…' : 'Checking engine…';
  const title = state === 'offline' || state === 'warming'
    ? [health.error, health.hint].filter(Boolean).join(' ')
    : state === 'online' && (busy || queued)
      ? `${health.busyWorkers} worker${health.busyWorkers === 1 ? '' : 's'} busy${queued ? `, ${health.queueLength} request${health.queueLength === 1 ? '' : 's'} queued` : ''}.`
      : isBrowser ? (health.path || 'Stockfish WASM running off the main thread in a WebWorker.') : undefined;
  return compact
    ? <span className={`engine-online ${state}`} role="status" aria-live="polite" aria-label={label} title={title || label}><i />{label}</span>
    : <span className={`status engine-status ${state}`} role="status" aria-live="polite" aria-label={label} title={title || label}><i />{label}</span>;
}

export function NavGroup({ title, items, section, onSelect, disabled = false }) {
  // Small "In the meantime" links under the upcoming Opening Trainer and
  // Courses items; hidden entirely when the external-links setting is off.
  const meantime = disabled && externalLinksVisible();
  return <div className={`nav-group${disabled ? ' upcoming-group' : ''}`}><span className="nav-label">{title}</span>{items.map(([id, label, Icon]) => <Fragment key={id}>
    <button className={section === id ? 'nav-item active' : 'nav-item'} aria-label={disabled ? `${label} (upcoming)` : label} title={disabled ? 'Coming soon' : undefined} disabled={disabled} onClick={() => onSelect(id)}><Icon size={18} /><span>{label}</span></button>
    {meantime && IN_THE_MEANTIME_LINKS[id] && <div className="nav-meantime" data-testid="nav-meantime">{IN_THE_MEANTIME_LINKS[id].map((link) => <ExternalLichessLink key={link.path} path={link.path} label={link.label} />)}</div>}
  </Fragment>)}</div>;
}

export function LibraryPage({ library, games = [], puzzleReviews = [], loading, loadError, limit = 50, onLimitChange, onOpen, onOpenGame, onDelete, onOpenPuzzleReview, onDeletePuzzleReview, onTrim }) {
  const [confirmTrim, setConfirmTrim] = useState(false);
  const excess = limit > 0 ? Math.max(0, library.length - limit) : 0;
  useEffect(() => { if (excess === 0) setConfirmTrim(false); }, [excess]);
  // Games imported from Chess.com, Lichess or a PGN live in their own store.
  // Join them to saved reviews by the normalized PGN key so every game appears
  // here at most once, whether it has been reviewed or not.
  const savedBySource = useMemo(() => {
    const map = new Map();
    for (const item of library) {
      if (item?.sourceKey) {
        map.set(item.sourceKey, item);
      } else {
        const key = item?.review?.pgn ? pgnKey(item.review.pgn) : '';
        if (key && !map.has(key)) map.set(key, item);
      }
    }
    return map;
  }, [library]);
  const unreviewedGames = useMemo(
    () => games.filter((game) => !game?.sourceKey || !savedBySource.has(game.sourceKey)),
    [games, savedBySource]
  );
  return <div className="page"><section className="hero"><div><span className="eyebrow">Local collection</span><h1>Your game library.</h1><p>Every game you add appears here, reviewed or not. Games and reviews stay in this browser only; nothing is uploaded unless you submit a PGN for engine analysis.</p></div><FileText size={40} /></section>
    <section className="panel library-controls" aria-label="Library storage limit"><label className="library-limit-control">Library target<input type="number" min="0" max="500" value={limit} onChange={(event) => onLimitChange?.(event.target.value)} /><small>{limit === 0 ? 'Unlimited reviews' : `${library.length} of ${limit} reviews saved`} · {unreviewedGames.length} game{unreviewedGames.length === 1 ? '' : 's'} not reviewed · 0 means unlimited</small></label>{excess > 0 && <div className="library-limit-warning" role="status"><strong>{excess} review{excess === 1 ? '' : 's'} over the {limit}-review target.</strong><span>{confirmTrim ? `Remove the ${excess} oldest review${excess === 1 ? '' : 's'}? This cannot be undone.` : 'Nothing has been removed. Raise or remove the target, or delete older reviews yourself.'}</span>{confirmTrim ? <div className="button-row"><button className="primary compact" type="button" onClick={() => { setConfirmTrim(false); onTrim?.(); }}>Confirm remove {excess}</button><button className="ghost compact" type="button" onClick={() => setConfirmTrim(false)}>Cancel</button></div> : <button className="secondary compact" type="button" onClick={() => setConfirmTrim(true)}>Remove oldest {excess}</button>}</div>}</section>
    <section className="panel library-list" aria-label={`${library.length} reviewed games and ${unreviewedGames.length} unreviewed games`}>{library.length === 0 && unreviewedGames.length === 0 ? loading ? <div className="empty-state" role="status">Restoring saved reviews from this browser…</div> : loadError ? <div className="empty-state"><p>Saved reviews could not be restored.</p><small>{loadError}</small></div> : <div className="empty-state">No saved reviews yet. Add or review a game from Game review to fill your library.</div> : <>{library.map((item) => {
      const headers = item?.review?.headers || {};
      const userLower = String(item?.username || '').trim().toLowerCase();
      const whiteAcc = item?.review?.summaries?.w?.accuracy;
      const blackAcc = item?.review?.summaries?.b?.accuracy;
      const accuracyLabel = userLower && String(headers.Black || '').trim().toLowerCase() === userLower && blackAcc !== undefined
        ? `${blackAcc}% accuracy (Black)`
        : userLower && String(headers.White || '').trim().toLowerCase() === userLower && whiteAcc !== undefined
          ? `${whiteAcc}% accuracy (White)`
          : (whiteAcc !== undefined && blackAcc !== undefined ? `${whiteAcc}% / ${blackAcc}% accuracy` : `${whiteAcc ?? '—'}% White accuracy`);
      return <div className="library-row" key={item.id}><div><strong>{item.title}</strong><span>{item.review.records.length} plies · {accuracyLabel}{item.importSource ? ` · ${item.importSource === 'chesscom' ? 'Chess.com' : 'Lichess'} · ${item.username}` : ''}</span></div><div className="button-row"><button className="secondary compact" onClick={() => onOpen(item)}>Open</button><button className="ghost compact" onClick={() => onDelete(item.id)}>Delete</button></div></div>;
    })}{unreviewedGames.map((game) => <div className="library-row library-game-row" key={game.key} data-testid="library-unreviewed-game"><div><strong>{game.white || 'White'} vs {game.black || 'Black'}</strong><span>{game.moveNumber} move{game.moveNumber === 1 ? '' : 's'} · {game.timeControlLabel} · {game.dateLabel} · {game.opening} · {game.provider === 'pgn' ? 'Local PGN' : `${game.providerName}${game.username ? ` · ${game.username}` : ''}`} · Not reviewed</span></div><div className="button-row"><button className="secondary compact" onClick={() => onOpenGame?.(game)}>Open</button></div></div>)}</>}</section>
    <section className="panel library-list puzzle-review-library" data-testid="puzzle-review-library">
      <div className="panel-title"><Target size={16} /> Puzzle reviews</div>
      {puzzleReviews.length === 0
        ? <div className="empty-state"><p>Completed puzzles are saved here with their full solution line, hints, time, and result. Analyse this position opens the saved review.</p></div>
        : puzzleReviews.map((item) => <div className="library-row puzzle-review-row" key={item.id} data-testid="puzzle-review-row">
          <div>
            <strong>{item.title}</strong>
            <span>{item.solved ? 'Solved' : 'Failed'} · {item.hintsUsed || 0} hint{(item.hintsUsed || 0) === 1 ? '' : 's'} · {Math.floor((item.seconds || 0) / 60)}:{String((item.seconds || 0) % 60).padStart(2, '0')} · {item.solutionSan?.length || 0} plies</span>
            <small>{item.source}</small>
            {item.solutionSan?.length ? <code className="puzzle-review-line">{item.solutionSan.join(' ')}</code> : null}
          </div>
          <div className="button-row"><button className="secondary compact" onClick={() => onOpenPuzzleReview?.(item)}>Analyse</button><button className="ghost compact" onClick={() => onDeletePuzzleReview?.(item.id)}>Delete</button></div>
        </div>)}
    </section></div>;
}

export function TrainingPage({ library, onReview }) {
  const candidates = library.flatMap((item) => (item.review.records || []).filter((record) => ['blunder', 'mistake', 'miss'].includes(record.classification?.type)).map((record) => ({ ...record, title: item.title })));
  return <div className="page"><section className="hero"><div><span className="eyebrow">Practice queue</span><h1>Turn errors into habits.</h1><p>Critical moves from saved reviews become focused positions for Retry Blunders practice.</p><button className="primary" onClick={onReview}>Open latest review</button></div><Target size={40} /></section>
    <section className="panel"><div className="panel-title"><Target size={18} /> Training candidates</div>{candidates.length === 0 ? <div className="empty-state">Save a review containing mistakes or blunders to build this queue.</div> : <div className="move-list">{candidates.map((record, index) => <div className="move-row" key={`${record.title}-${record.ply}-${index}`}><span>{record.moveNumber}{record.color === 'w' ? '.' : '...'}</span><strong>{record.san}</strong><span className={`label ${record.classification.type}`}>{record.classification.type}</span><span>{record.title}</span></div>)}</div>}</section></div>;
}

export function FeaturePage({ title, description, icon: Icon, emptyTitle, emptyDescription, actionLabel, onAction }) {
  return <div className="page"><section className="hero"><div><span className="eyebrow">OpenCoach workspace</span><h2>{title}.</h2><p>{description}</p></div><Icon size={40} /></section><section className="panel empty-state feature-empty"><span className="feature-empty-icon" aria-hidden="true"><Icon size={26} /></span><span className="eyebrow">{title} library</span><h3>{emptyTitle || `No ${title.toLowerCase()} yet`}</h3><p>{emptyDescription || description}</p>{actionLabel && onAction && <button className="primary" onClick={onAction}>{actionLabel}</button>}</section></div>;
}
