import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { expectedScore, replayPgn } from '@openchesscoach/core';
import {
  Activity, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Download, Info, Loader2,
  Minus, Pause, Play, RefreshCw, Repeat, RotateCcw, ShieldCheck, SkipBack, SkipForward, Target
} from 'lucide-react';
import { analyzePosition } from '../api/client.js';
import { START_FEN, readAISettings } from '../state/library.js';
import {
  BOARD_ORIENTATION_EVENT, BOARD_ORIENTATION_KEY,
  normalizeBoardOrientation, readBoardOrientation, readInteractionPreferences,
  saveBoardOrientation, saveInteractionPreferences
} from '../state/appearance.js';
import { pgnRatingSource } from '../state/player-account.js';
import { playReviewStepSound } from '../utils/audio.js';
import { downloadAnnotatedPgn } from '../utils/export-pgn.js';
import { buildGameClassificationSummary, deriveKeyMoments } from '../utils/review-metrics.js';
import { generateCoachFeedback } from '../utils/coach-feedback.js';
import { useGlobalBoardShortcuts } from '../utils/board-shortcuts.js';
import { useHorizontalSwipe } from '../utils/apple-gestures.js';
import { AnalysisWorkspace } from './analysis.jsx';
import { MoveQualityIcon, moveQualityIcon } from './MoveQualityIcon.jsx';
import { Board, BoardAppearanceControl, BoardSoundControl } from './Board.jsx';
import { GameReviewHome } from './GameReviewHome.jsx';
import { ReviewInsightsPanel } from './ReviewInsightsPanel.jsx';
import { AiExplainButton } from './AiExplainButton.jsx';
import { buildKeyMomentAiPrompt, isAiExplainAvailable } from './ai-explain-utils.js';
import { describeEvaluation, KEY_MOMENT_TYPES, MOVE_QUALITY_PRESENTATION, RETRYABLE_TYPES } from './review-presentation.js';
import { EngineStatus, useEngineHealth } from './shared.jsx';
import './review.css';

// Classification presentation: the accessible label plus the standard chess
// icons (sparkles for brilliant, flame for great, star for best, and so on).
// Each renders as an SVG inside a circular badge colored by the existing
// --clr-* move-quality tokens; one map feeds the summary, move list and board.
export function ReviewPage({ pgn, setPgn, review, immersive = undefined, immersivePly = -1, onEnterImmersive = null, onExitImmersive = null, busy, reviewProgress = null, message, onReview, onReReviewStandard = null, onReviewBatch, batchBusy, batchStatus, onCancelBatch, onNewGame, ratingAccounts = [], onOpenAccountSettings, library = [], games = [], onAddGames, gameImport = null, accountSync = null, reviewingGame = null, onOpenReview, initialGameKey = '', onPracticeBlunders, onAttempt, aiSettings = null }) {
  if (busy && reviewingGame?.pgn) return <ReviewLaunching game={reviewingGame} progress={reviewProgress} />;
  if (review) return <ReviewWorkspace review={review} immersive={immersive} immersivePly={immersivePly} onEnterImmersive={onEnterImmersive} onExitImmersive={onExitImmersive} onNewGame={onNewGame} onReReviewStandard={onReReviewStandard} busy={busy} library={library} games={games} ratingAccounts={ratingAccounts} reviewingGame={reviewingGame} onPracticeBlunders={onPracticeBlunders} onAttempt={onAttempt} aiSettings={aiSettings} />;
  return <GameReviewHome
    pgn={pgn}
    library={library}
    games={games}
    accounts={ratingAccounts}
    accountSync={accountSync}
    gameImport={gameImport}
    busy={busy}
    batchBusy={batchBusy}
    batchStatus={batchStatus}
    onReviewBatch={onReviewBatch}
    onCancelBatch={onCancelBatch}
    message={message}
    onReview={onReview}
    onOpenReview={onOpenReview}
    initialGameKey={initialGameKey}
    onAddGames={onAddGames}
    onOpenAccountSettings={onOpenAccountSettings}
  />;
}

function ReviewLaunching({ game, progress = null }) {
  const engine = useEngineHealth();
  const launchId = useId();
  const parsed = useMemo(() => {
    try { return replayPgn(game.pgn); }
    catch (_error) { return { headers: {}, records: [], finalFen: START_FEN }; }
  }, [game.pgn]);
  const headers = parsed.headers || {};
  const launchOrientation = useMemo(() => {
    if (game?.userColor === 'b' || game?.userColor === 'w') return game.userColor;
    const handle = String(game?.username || '').trim().toLowerCase();
    if (handle && String(headers.Black || '').trim().toLowerCase() === handle && String(headers.White || '').trim().toLowerCase() !== handle) {
      return 'b';
    }
    return 'w';
  }, [game?.userColor, game?.username, headers.Black, headers.White]);
  // Time-lapse: play the game back on the board while Stockfish analyses it.
  // The pace is chosen so an average game lasts about 20 seconds, then the
  // board holds the final position until the review replaces this screen.
  const [ply, setPly] = useState(-1);
  useEffect(() => {
    const records = parsed.records || [];
    setPly(-1);
    if (!records.length) return undefined;
    let reduceMotion = false;
    try { reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true; }
    catch (_error) { reduceMotion = false; }
    if (reduceMotion) { setPly(records.length - 1); return undefined; }
    const stepMs = Math.min(400, Math.max(200, Math.round(20_000 / records.length)));
    let next = -1;
    const timer = window.setInterval(() => {
      next += 1;
      if (next >= records.length) { window.clearInterval(timer); return; }
      setPly(next);
    }, stepMs);
    return () => window.clearInterval(timer);
  }, [parsed]);
  const launchRecords = parsed.records || [];
  const activeLaunchRecord = ply >= 0 ? launchRecords[Math.min(ply, launchRecords.length - 1)] : null;
  const launchFen = activeLaunchRecord?.fen || launchRecords[0]?.prevFen || parsed.finalFen || START_FEN;
  const launchTimelineMove = activeLaunchRecord?.uci
    ? { from: activeLaunchRecord.uci.slice(0, 2), to: activeLaunchRecord.uci.slice(2, 4), id: `${launchId}-${ply}` }
    : null;
  const isVerify = progress?.phase === 'verify';
  const donePlies = Number.isFinite(Number(progress?.done)) ? Number(progress.done) : null;
  const totalPlies = Number.isFinite(Number(progress?.total)) && Number(progress.total) > 0
    ? Number(progress.total)
    : (launchRecords.length || null);
  const progressPct = donePlies !== null && totalPlies
    ? Math.max(2, Math.min(100, Math.round((donePlies / totalPlies) * 100)))
    : null;
  return <div className="review-screen gr-review-launching" data-testid="review-launching">
    <header className="review-screen-header">
      <div className="review-game-title">
        <span className="eyebrow">Game review</span>
        <strong>{headers.White || 'White'} vs {headers.Black || 'Black'}</strong>
        <span>{parsed.records.length} plies · {headers.Result || '*'}</span>
      </div>
      <EngineStatus />
    </header>
    <div className="gr-launching-body">
      <div className="gr-launching-board"><Board fen={launchFen} orientation={launchOrientation} timelineMove={launchTimelineMove} showAppearance={false} showFooter={false} /></div>
      <section className="gr-launching-copy" aria-live="polite" role="status">
        <Loader2 className="gr-spin" size={24} aria-hidden="true" />
        <span className="eyebrow">{game?.fastMode === true ? 'Fast 1-PV review' : game?.fastMode === false ? 'Standard MultiPV=3 review' : 'Analysis in progress'}</span>
        <h1>{isVerify ? 'Checking the key moves.' : 'Stockfish is reviewing this game.'}</h1>
        <p>{isVerify ? 'The first pass is done. This check makes the move scores more reliable.' : 'You will move straight into the review as soon as the analysis finishes.'}</p>
        {progressPct !== null && (
          <div className="gr-launching-progress" data-testid="review-launching-progress">
            <div className="gr-launching-progress-head">
              <span>{isVerify ? `Checking ${donePlies} / ${totalPlies} key moves` : `Analyzed ${donePlies} / ${totalPlies} positions`}</span>
              <strong>{progressPct}%</strong>
            </div>
            <div className="gr-launching-progress-track" role="progressbar" aria-valuenow={progressPct} aria-valuemin={0} aria-valuemax={100}>
              <span className="gr-launching-progress-fill" style={{ width: `${progressPct}%` }} />
            </div>
          </div>
        )}
        {engine.available === false && <p className="gr-summary-error">{engine.error || 'The engine stopped.'} {engine.hint}</p>}
        {engine.available === true && (engine.busyWorkers > 0 || engine.queueLength > 0) && <p className="gr-engine-note">{engine.busyWorkers} worker{engine.busyWorkers === 1 ? '' : 's'} busy{engine.queueLength ? ` · ${engine.queueLength} queued` : ''}.</p>}
      </section>
    </div>
  </div>;
}

// Original geometric avatar placeholder shared by the coach bar and the
// Phase 6 summary screen (no real-person likeness, no chess.com artwork).
function CoachAvatar() {
  return <svg className="coach-avatar" data-testid="coach-avatar" viewBox="0 0 48 48" role="img" aria-label="Coach avatar placeholder">
    <rect className="coach-avatar-bg" x="1.5" y="1.5" width="45" height="45" rx="14" />
    <circle className="coach-avatar-mark" cx="24" cy="15.5" r="6.2" />
    <path className="coach-avatar-mark" d="M19.2 22.5h9.6l3 10.5h-15.6z" />
    <rect className="coach-avatar-mark" x="14.5" y="34.5" width="19" height="4" rx="2" />
  </svg>;
}

// Every classification the review UI knows, in summary-table order. The
// classifier currently produces book/only-move/great/best/excellent/good/
// inaccuracy/mistake/blunder; brilliant and miss remain supported types (with
// zero counts) until the classifier produces them.
const SUMMARY_CLASSIFICATIONS = ['brilliant', 'great', 'only-move', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder'];
// SUMMARY ACCURACY SOURCE — THE single place to switch the summary screen to
// a different accuracy formula later (for example chess-core's documented
// accuracy module). It must only READ the review's current per-side accuracy
// (the same numbers the stats tab shows); do not compute or change accuracy
// logic here.
function summaryAccuracy(review, color) {
  return Number(review?.summaries?.[color]?.accuracy);
}

// Shared decorative badge used by the summary table, phase grades and key
// moments. The SVG lives inside the same colored circle the text glyphs used.
function QualityGlyph({ type, className = '', size = 11 }) {
  return <span className={`quality-notation ${type || ''}${className ? ` ${className}` : ''}`} aria-hidden="true">
    {type ? <MoveQualityIcon type={type} size={size} strokeWidth={2.9} /> : <Minus size={size} strokeWidth={2.9} />}
  </span>;
}

// Phase 6 summary screen: shown before the move-by-move view once analysis
// completes. Coach bubble, evaluation graph, both players with their CURRENT
// accuracy, the full move-classification table, the existing per-side game
// rating estimate (labeled experimental), and phase-grade placeholders — the
// review carries no phase data, so those show dashes with an "unavailable"
// tooltip and no new formula is invented. Nothing here computes or changes
// classification, accuracy, or rating logic.
const SUMMARY_PHASE_ROWS = [
  { key: 'overall', label: 'Overall Game', graded: true },
  { key: 'opening', label: 'Opening', graded: true },
  { key: 'middlegame', label: 'Middlegame', graded: true },
  { key: 'endgame', label: 'Endgame', graded: true },
  { key: 'tactics', label: 'Tactics', graded: true }
];

// One report card shared by the pre-review summary and the Game report tab:
// evaluation graph, both players with their accuracy + overall move icon, the
// full classification table, experimental game rating, and algorithmic phase &
// tactics move-icon classifications.
function ReviewReportRail({ review, records, selectedIndex = -1, onSelect, showPhases = true }) {
  const headers = review.headers || {};
  const pgnSource = pgnRatingSource(headers);
  const classifications = useMemo(() => buildGameClassificationSummary(review, records), [review, records]);
  const [showAllCategories, setShowAllCategories] = useState(false);
  const sideCounts = records.reduce((out, record) => {
    const type = record.classification?.type || 'unclassified';
    out[record.color][type] = (out[record.color][type] || 0) + 1;
    return out;
  }, { w: {}, b: {} });
  const zeroRowCount = SUMMARY_CLASSIFICATIONS.filter((type) => !(sideCounts.w[type] || 0) && !(sideCounts.b[type] || 0)).length;
  const players = [
    { color: 'w', name: headers.White || 'White', rating: headers.WhiteElo, accuracy: summaryAccuracy(review, 'w'), gameRating: Number(review?.summaries?.w?.gameRating), overallGrade: classifications.overall.grades.w },
    { color: 'b', name: headers.Black || 'Black', rating: headers.BlackElo, accuracy: summaryAccuracy(review, 'b'), gameRating: Number(review?.summaries?.b?.gameRating), overallGrade: classifications.overall.grades.b }
  ];
  const formatAccuracy = (value) => Number.isFinite(value) ? `${value.toFixed(1)}%` : '—';
  const formatRating = (value) => Number.isFinite(value) ? String(Math.round(value)) : '—';
  const syzygy = review?.analysisSettings?.syzygy || null;
  const syzygyStatus = syzygy?.status || (syzygy?.probing ? 'probing' : (syzygy?.eligible > 0 && !syzygy?.offlineFallback ? 'verified' : 'idle'));
  const showSyzygyStatus = syzygyStatus === 'probing' || (syzygyStatus === 'verified' && Number(syzygy?.eligible) > 0);
  const syzygyOverrides = Number(syzygy?.overridden || 0);
  return <>
    <EvaluationGraph records={records} selectedIndex={selectedIndex} onSelect={onSelect} compact />
    <div className="review-summary-players" data-testid="review-summary-players" role="table" aria-label="Players">
      <span className="summary-grid-spacer" aria-hidden="true" />
      {players.map((player, index) => <div className={`review-summary-player is-${player.color}`} role="row" key={player.color} data-testid="summary-player" style={{ gridColumn: index === 0 ? 2 : 4 }}>
        <div className="summary-player-heading">
          <span className={`summary-player-dot ${player.color}`} aria-hidden="true" />
          <strong role="cell" title={player.name}>{player.name}</strong>
        </div>
        <small role="cell">
          {player.rating ? `${player.rating} Elo` : 'Unrated'}
          <RatingSourceTip source={pgnSource} />
        </small>
      </div>)}
    </div>
    <div className="review-summary-accuracy" data-testid="review-summary-accuracy" role="table" aria-label="Accuracy and overall score per side">
      <span className="summary-accuracy-label" role="rowheader">Accuracy</span>
      {players.map((player, index) => <div className={`review-summary-accuracy-box is-${player.color}`} role="row" key={player.color} data-testid="summary-accuracy-box" style={{ gridColumn: index === 0 ? 2 : 4 }}>
        {player.overallGrade && (
          <span
            className="summary-overall-badge"
            data-testid={`summary-overall-icon-${player.color}`}
            data-grade={player.overallGrade.type}
            title={`Overall game score for ${player.name}: ${player.overallGrade.label} (${player.overallGrade.score}%)`}
            aria-label={`Overall game classification: ${player.overallGrade.label}`}
          >
            <QualityGlyph type={player.overallGrade.type} size={11} />
          </span>
        )}
        <span className="summary-accuracy-value" role="cell" data-testid={`summary-accuracy-${player.color}`}>{formatAccuracy(player.accuracy)}</span>
      </div>)}
    </div>
    <div className={`review-summary-counts${!showAllCategories && zeroRowCount > 0 ? ' is-zero-collapsed' : ''}`} data-testid="review-summary-counts" role="table" aria-label="Move classifications per side">
      {SUMMARY_CLASSIFICATIONS.map((type) => {
        const presentation = MOVE_QUALITY_PRESENTATION[type];
        const whiteCount = sideCounts.w[type] || 0;
        const blackCount = sideCounts.b[type] || 0;
        const isZeroRow = whiteCount === 0 && blackCount === 0;
        const countClass = (side, count) => `summary-count summary-count-${side}${count === 0 ? ' is-zero' : ''}`;
        return <div className={`summary-count-row${isZeroRow ? ' is-zero-row' : ''}`} role="row" key={type} data-testid="summary-count-row" data-type={type} data-zero={isZeroRow ? 'true' : undefined}>
          <span className="summary-count-label" role="rowheader">{presentation?.label || type}</span>
          <span className={countClass('white', whiteCount)} role="cell" data-testid="summary-count-w">{whiteCount}</span>
          <QualityGlyph type={type} className="summary-count-icon" size={11} />
          <span className={countClass('black', blackCount)} role="cell" data-testid="summary-count-b">{blackCount}</span>
        </div>;
      })}
      {zeroRowCount > 0 && (
        <button
          type="button"
          className="summary-zero-toggle"
          data-testid="toggle-zero-categories"
          aria-expanded={showAllCategories}
          onClick={() => setShowAllCategories((v) => !v)}
        >
          <span>{showAllCategories ? 'Collapse Data' : `Expand Data (${zeroRowCount} hidden)`}</span>
          {showAllCategories ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
        </button>
      )}
    </div>
    <div className="review-summary-level" role="table" aria-label="Ratings and phase classifications">
      <div className="summary-level-row summary-game-rating" role="row" data-testid="summary-game-rating">
        <span className="summary-game-rating-label" role="rowheader" aria-label="Estimated game rating, experimental" title="Estimated from this game's accuracy. Experimental, not an account rating.">Estimated rating <small className="experimental-note">experimental</small></span>
        <span className="summary-count summary-game-rating-value" role="cell" data-testid="summary-game-rating-w">{formatRating(players[0].gameRating)}</span>
        <span className="summary-grid-spacer" aria-hidden="true" />
        <span className="summary-count summary-game-rating-value" role="cell" data-testid="summary-game-rating-b">{formatRating(players[1].gameRating)}</span>
      </div>
      {showPhases && SUMMARY_PHASE_ROWS.map((row) => {
        const entry = classifications[row.key];
        const hasRange = typeof entry?.start === 'number' && typeof entry?.end === 'number' && entry.end > entry.start;
        return <div className={`summary-level-row summary-phase-row${row.key === 'overall' ? ' is-overall' : ''}`} role="row" key={row.key} data-testid={`summary-phase-${row.key}`} data-ply-start={hasRange ? String(entry.start + 1) : undefined} data-ply-end={hasRange ? String(entry.end) : undefined}>
          <span className="summary-phase-label" role="rowheader">{row.label}</span>
          {['w', 'b'].map((color, idx) => {
            const grade = entry?.grades?.[color] || null;
            const sideName = color === 'w' ? 'White' : 'Black';
            const note = !grade
              ? `No ${row.label.toLowerCase()} moves for ${sideName} in this game`
              : `${row.label} classification for ${sideName}: ${grade.label} (${grade.score}% across ${grade.moveCount} ${grade.moveCount === 1 ? 'move' : 'moves'})`;
            return <span
              role="cell"
              className={`summary-phase-grade${grade ? ' graded' : ''}`}
              key={color}
              style={{ gridColumn: idx === 0 ? 2 : 4 }}
              title={note}
              aria-label={note}
              data-testid={`summary-phase-grade-${row.key}-${color}`}
              data-grade={grade?.type}
              data-score={grade?.score}
              data-moves={grade?.moveCount}
            >
              {grade ? <QualityGlyph type={grade.type} size={11} /> : <span className="summary-phase-dash">—</span>}
            </span>;
          })}
        </div>;
      })}
    </div>
    {showSyzygyStatus && (
      <div className={`review-syzygy-status is-${syzygyStatus}`} data-testid="review-syzygy-status" role="status" aria-live="polite">
        {syzygyStatus === 'probing'
          ? <><Loader2 size={12} className="gr-spin" aria-hidden="true" /><span>Checking endgame tablebases…</span></>
          : <><ShieldCheck size={12} aria-hidden="true" /><span>{syzygyOverrides > 0 ? `Tablebase verified · ${syzygyOverrides} endgame ${syzygyOverrides === 1 ? 'override' : 'overrides'}` : 'Tablebase verified'}</span></>}
      </div>
    )}
  </>;
}

export function ReviewSummary({ review, records, defaultOrientation = null, onStart, onNewGame, onReReviewStandard = null, busy = false, onOpenPly, onPracticeBlunders, engineAvailable, engineWarming = false, engineError = '', engineHint = '', engineBusy = 0, engineQueue = 0, aiSettings = null }) {
  const resolvedAi = aiSettings ?? readAISettings();
  const aiEnabled = isAiExplainAvailable(resolvedAi);
  const headers = review.headers || {};
  const keyMoments = useMemo(() => deriveKeyMoments(records), [records]);
  const mistakeCount = useMemo(() => records.filter((record) => RETRYABLE_TYPES.has(record.classification?.type)).length, [records]);
  const [summaryTab, setSummaryTab] = useState('overview');
  const [pgnExportStatus, setPgnExportStatus] = useState('');
  const summarySideRef = useRef(null);
  const SUMMARY_TAB_ORDER = ['overview', 'insights', 'moments'];
  useHorizontalSwipe({
    enabled: true,
    containerRef: summarySideRef,
    onSwipeLeft: () => {
      setSummaryTab((cur) => {
        const idx = SUMMARY_TAB_ORDER.indexOf(cur);
        return SUMMARY_TAB_ORDER[Math.min(SUMMARY_TAB_ORDER.length - 1, idx + 1)];
      });
    },
    onSwipeRight: () => {
      setSummaryTab((cur) => {
        const idx = SUMMARY_TAB_ORDER.indexOf(cur);
        return SUMMARY_TAB_ORDER[Math.max(0, idx - 1)];
      });
    }
  });
  const exportTimerRef = useRef(null);
  const focusRafRef = useRef(null);
  useEffect(() => () => {
    if (exportTimerRef.current) {
      window.clearTimeout(exportTimerRef.current);
      exportTimerRef.current = null;
    }
    if (focusRafRef.current) {
      window.cancelAnimationFrame(focusRafRef.current);
      focusRafRef.current = null;
    }
  }, []);
  const exportAnnotatedPgn = () => {
    try {
      downloadAnnotatedPgn(review);
      setPgnExportStatus('Exported');
    } catch (_error) {
      setPgnExportStatus('Export failed');
    }
    if (exportTimerRef.current) window.clearTimeout(exportTimerRef.current);
    exportTimerRef.current = window.setTimeout(() => {
      exportTimerRef.current = null;
      setPgnExportStatus('');
    }, 2200);
  };
  const finalIndex = records.length - 1;
  const [positionIndex, setPositionIndex] = useState(finalIndex);
  const [autoPlaying, setAutoPlaying] = useState(false);
  const [orientation, setOrientation] = useState(() => defaultOrientation || readBoardOrientation() || 'w');
  const [brilliantNonce, setBrilliantNonce] = useState(0);
  const previousSummaryIndex = useRef(finalIndex);
  const boardFocusRef = useRef(null);
  const boardToolbarRef = useRef(null);
  useEffect(() => {
    if (defaultOrientation === 'w' || defaultOrientation === 'b') {
      setOrientation(defaultOrientation);
    }
  }, [defaultOrientation, review?.pgn]);
  useEffect(() => {
    if (positionIndex > finalIndex) setPositionIndex(finalIndex);
  }, [finalIndex, positionIndex]);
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
  useEffect(() => {
    if (previousSummaryIndex.current !== positionIndex && positionIndex >= 0) {
      const landed = records[positionIndex];
      if (landed) {
        playReviewStepSound(landed);
        if (landed.classification?.type === 'brilliant') {
          setBrilliantNonce((value) => value + 1);
        }
      }
    }
    previousSummaryIndex.current = positionIndex;
  }, [positionIndex, records]);
  const flipBoard = () => setOrientation((value) => saveBoardOrientation(value === 'w' ? 'b' : 'w'));
  const toggleSound = () => saveInteractionPreferences({ sounds: !readInteractionPreferences().sounds });
  useGlobalBoardShortcuts({
    containerRef: boardFocusRef,
    controlsRef: boardToolbarRef,
    enabled: records.length > 0,
    allowBodyFocus: true,
    onPrev: () => { setAutoPlaying(false); setPositionIndex((value) => Math.max(-1, value - 1)); },
    onNext: () => { setAutoPlaying(false); setPositionIndex((value) => Math.min(records.length - 1, value + 1)); },
    onFirst: () => { setAutoPlaying(false); setPositionIndex(-1); },
    onLast: () => { setAutoPlaying(false); setPositionIndex(records.length - 1); },
    onTogglePlay: () => {
      setPositionIndex((value) => value >= records.length - 1 ? -1 : value);
      setAutoPlaying((playing) => !playing);
    },
    onFlip: flipBoard,
    onToggleSound: toggleSound
  });
  useEffect(() => {
    if (!autoPlaying || !records.length) return undefined;
    if (positionIndex >= records.length - 1) { setAutoPlaying(false); return undefined; }
    const timer = window.setTimeout(() => setPositionIndex((value) => Math.min(records.length - 1, value + 1)), 900);
    return () => window.clearTimeout(timer);
  }, [autoPlaying, positionIndex, records.length]);
  const activeIndex = Math.min(positionIndex, finalIndex);
  const activeRecord = activeIndex >= 0 ? records[activeIndex] : null;
  const boardFen = activeRecord?.fen || START_FEN;
  const summaryBrilliantFeedback = activeRecord?.classification?.type === 'brilliant' && activeRecord?.uci && /^[a-h][1-8][a-h][1-8]/.test(activeRecord.uci)
    ? { from: activeRecord.uci.slice(0, 2), to: activeRecord.uci.slice(2, 4), type: 'brilliant', icon: moveQualityIcon('brilliant'), ...MOVE_QUALITY_PRESENTATION.brilliant }
    : null;
  const resultSuffix = headers.Result && headers.Result !== '*' ? ` · ${headers.Result}` : '';
  const caption = records.length === 0
    ? 'Final position'
    : activeIndex >= finalIndex
      ? `Final position · ${records.length} plies${resultSuffix}`
      : activeRecord
        ? `${activeRecord.moveNumber}${activeRecord.color === 'w' ? '.' : '...'} ${activeRecord.san} · ${records.length} plies${resultSuffix}`
        : `Starting position · ${records.length} plies${resultSuffix}`;
  const goTo = (index) => {
    setAutoPlaying(false);
    setPositionIndex(Math.max(-1, Math.min(finalIndex, index)));
    // A jump can disable the clicked button (First at the start, Last at the
    // end). Move focus to the board so scoped arrow keys keep working.
    if (focusRafRef.current) window.cancelAnimationFrame(focusRafRef.current);
    focusRafRef.current = window.requestAnimationFrame(() => {
      focusRafRef.current = null;
      boardFocusRef.current?.focus();
    });
  };
  const startBlocked = engineAvailable !== true || records.length === 0;
  return <div className="review-summary" data-testid="review-summary">
    <section className="review-summary-hero" aria-label="Coach introduction">
      <CoachAvatar />
      <div className="coach-bubble" data-testid="review-summary-bubble">
        <p className="coach-bubble-line" role="status"><span data-testid="review-summary-bubble-text">Let's review some key moments from your game.</span></p>
      </div>
    </section>
    <div className="review-summary-grid">
      <section className="review-summary-main" aria-label="Final position">
        <div className="review-summary-board" ref={boardFocusRef} data-testid="review-board-focus" tabIndex={0} aria-label="Chess board. Use arrow keys to step through moves, Home or End to jump, Space to play, F to flip, and M for sound." onClick={(event) => event.currentTarget.focus()}><Board fen={boardFen} orientation={orientation} reviewFeedback={summaryBrilliantFeedback} brilliantBurstKey={brilliantNonce} arrowNavigation keyboardTabIndex={-1} showAppearance={false} /></div>
        <div className="review-board-toolbar" ref={boardToolbarRef} data-testid="review-board-toolbar">
          <p className="review-board-caption" data-testid="review-board-caption">{caption}</p>
          {records.length > 0 && <div className="review-board-nav" role="group" aria-label="Board move navigation">
            <button type="button" className="review-board-nav-button" data-testid="summary-first" title="Starting position (Home)" aria-label="Go to the starting position" disabled={positionIndex <= -1} onClick={() => goTo(-1)}><SkipBack size={15} /></button>
            <button type="button" className="review-board-nav-button" data-testid="summary-prev" title="Previous move (←)" aria-label="Previous move" disabled={positionIndex <= -1} onClick={() => goTo(positionIndex - 1)}><ChevronLeft size={15} /></button>
            <button type="button" className={`review-board-nav-button play ${autoPlaying ? 'active' : ''}`} data-testid="summary-play" title="Play / pause (Space)" aria-label={autoPlaying ? 'Pause move playback' : 'Play moves'} aria-pressed={autoPlaying} onClick={() => { setPositionIndex((value) => value >= finalIndex ? -1 : value); setAutoPlaying((playing) => !playing); }}>{autoPlaying ? <Pause size={15} /> : <Play size={15} />}</button>
            <button type="button" className="review-board-nav-button" data-testid="summary-next" title="Next move (→)" aria-label="Next move" disabled={positionIndex >= finalIndex} onClick={() => goTo(positionIndex + 1)}><ChevronRight size={15} /></button>
            <button type="button" className="review-board-nav-button" data-testid="summary-last" title="Final position (End)" aria-label="Go to the final position" disabled={positionIndex >= finalIndex} onClick={() => goTo(finalIndex)}><SkipForward size={15} /></button>
            <button type="button" className="review-board-nav-button" data-testid="summary-flip" title="Flip & save board side (F)" aria-label="Flip board" aria-pressed={orientation === 'b'} onClick={flipBoard}><Repeat size={15} /></button>
            <BoardSoundControl className="review-board-nav-button" />
            <BoardAppearanceControl />
          </div>}
        </div>
      </section>
      <aside ref={summarySideRef} className="review-summary-side" aria-label="Game summary details">
        <div className="review-side-tabs">
          <div className="review-side-tablist" role="tablist" aria-label="Summary sections">
            <button
              type="button"
              role="tab"
              data-testid="summary-tab-overview"
              aria-selected={summaryTab === 'overview'}
              className={summaryTab === 'overview' ? 'is-active' : ''}
              onClick={() => setSummaryTab('overview')}
            >Summary</button>
            <button
              type="button"
              role="tab"
              data-testid="summary-tab-insights"
              aria-selected={summaryTab === 'insights'}
              className={`review-tab-insights${summaryTab === 'insights' ? ' is-active' : ''}`}
              onClick={() => setSummaryTab('insights')}
            >Insights</button>
            <button
              type="button"
              role="tab"
              data-testid="summary-tab-moments"
              aria-selected={summaryTab === 'moments'}
              className={summaryTab === 'moments' ? 'is-active' : ''}
              onClick={() => setSummaryTab('moments')}
            >Key moments <span className="analysis-tab-count">· {keyMoments.length}</span></button>
          </div>
          {(engineAvailable !== true || engineBusy > 0 || engineQueue > 0) && (
            <div className="review-side-tabs-meta"><EngineStatus compact /></div>
          )}
        </div>
        {summaryTab === 'overview' ? (
          <div className="review-summary-tab-body" role="tabpanel" aria-label="Summary">
            <ReviewReportRail
              review={review}
              records={records}
              selectedIndex={activeIndex}
              onSelect={(ply) => onOpenPly?.(ply)}
              showPhases
            />
          </div>
        ) : summaryTab === 'insights' ? (
          <div className="review-summary-tab-body" role="tabpanel" aria-label="Game insights">
            <ReviewInsightsPanel review={review} onOpenPly={onOpenPly} defaultFocus={orientation === 'b' ? 'b' : 'w'} aiSettings={resolvedAi} />
          </div>
        ) : (
          <section className="review-summary-key-moments is-tabbed" data-testid="review-summary-key-moments" role="tabpanel" aria-label="Key moments">
            <div className="summary-key-moments-title">
              <Activity size={15} /> Key moments <small>{aiEnabled ? 'deterministic + AI deep-dive' : 'deterministic coaching'}</small>
            </div>
            {keyMoments.length
              ? keyMoments.map((moment) => {
                const record = records[moment.index];
                const presentation = moment.type ? MOVE_QUALITY_PRESENTATION[moment.type] : null;
                const moveLabel = `${moment.moveNumber}${moment.color === 'w' ? '.' : '...'} ${moment.san}`;
                const swing = moment.swing !== null ? `ΔW ${moment.swing.toFixed(1)}%` : null;
                const deterministic = record
                  ? generateCoachFeedback(record, records, moment.index)
                  : null;
                const commentText = deterministic?.headline || `${presentation?.label || 'Key moment'} shifted the evaluation.`;
                return (
                  <div className={`summary-key-moment-card ${moment.type || ''}`} key={moment.index} data-testid="summary-key-moment-card">
                    <button
                      type="button"
                      className={`summary-key-moment ${moment.type || ''}`}
                      data-testid="summary-key-moment"
                      data-ply={moment.index}
                      onClick={() => onOpenPly?.(moment.index)}
                      aria-label={`Jump to move ${moveLabel}${presentation ? `, ${presentation.label}` : ''}`}
                    >
                      <QualityGlyph type={moment.type} size={11} />
                      <strong>{moveLabel}</strong>
                      <span>{presentation?.label || 'Key moment'}</span>
                      {swing ? <small title="Win-chance swing in percentage points">{swing}</small> : null}
                    </button>
                    <p className="summary-key-moment-comment" data-testid="summary-key-moment-comment">
                      {commentText}
                      {deterministic?.followup ? ` ${deterministic.followup}` : ''}
                    </p>
                    <AiExplainButton
                      aiSettings={resolvedAi}
                      prompt={buildKeyMomentAiPrompt(record, review, commentText)}
                      review={review}
                      label="Explain more with AI"
                      testId={`ai-explain-more-summary-moment-${moment.index}`}
                      compact
                    />
                  </div>
                );
              })
              : <p className="empty-state">No key moments found in this game.</p>}
          </section>
        )}
        <div className="review-summary-actions">
          <div className="review-summary-primary-row">
            <button type="button" className={`primary review-start${startBlocked ? ' is-muted' : ''}`} data-testid="start-review" onClick={onStart} aria-label="Start the move-by-move review" aria-disabled={startBlocked ? 'true' : undefined} disabled={startBlocked} title={startBlocked ? [engineError, engineHint].filter(Boolean).join(' ') || 'The local Stockfish engine is not available' : undefined}><Play size={15} aria-hidden="true" /> Start Review</button>
            {mistakeCount > 0 && onPracticeBlunders && <button type="button" className="secondary review-practice-btn" data-testid="summary-practice-blunders" onClick={onPracticeBlunders}><Target size={14} aria-hidden="true" /> Practice ({mistakeCount})</button>}
          </div>
          {Boolean(review?.analysisSettings?.fastMode || Number(review?.analysisSettings?.multiPv) === 1) && typeof onReReviewStandard === 'function' && review?.pgn && (
            <button
              type="button"
              className="secondary review-rereview-standard"
              data-testid="re-review-standard"
              disabled={startBlocked || busy}
              onClick={() => onReReviewStandard(review)}
              title="Upgrade from Fast 1-PV to Standard MultiPV=3 Stockfish analysis"
            >
              <RefreshCw size={14} aria-hidden="true" />
              <span>Re-review with Standard</span>
              <small className="review-rereview-tag">Fast 1-PV</small>
            </button>
          )}
          <div className="review-summary-secondary-row">
            <button type="button" className="secondary" data-testid="export-pgn" onClick={exportAnnotatedPgn} title="Download PGN with coach comments and move classifications"><Download size={14} aria-hidden="true" /> {pgnExportStatus || 'Export PGN'}</button>
            <button type="button" className="secondary" onClick={onNewGame}><RotateCcw size={14} /> New review</button>
          </div>
          {engineAvailable === false && engineWarming && <p className="review-engine-note" data-testid="engine-warming-note" role="status">Stockfish is warming up. {engineHint}</p>}
          {engineAvailable === false && !engineWarming && <p className="review-engine-note" data-testid="engine-offline-note" role="status">Stockfish is offline. {engineError || 'No ready engine worker.'} {engineHint}</p>}
          {engineAvailable === true && records.length === 0 && (engineBusy > 0 || engineQueue > 0) && <p className="review-engine-note" data-testid="engine-busy-note" role="status">Stockfish is busy{engineQueue > 0 ? ` · ${engineQueue} request${engineQueue === 1 ? '' : 's'} queued` : ''}. Your review will start when a worker is free.</p>}
          {engineAvailable === null && <p className="review-engine-note" data-testid="engine-checking-note" role="status">Checking the local Stockfish engine…</p>}
        </div>
      </aside>
    </div>
  </div>;
}

export function ReviewWorkspace({ review, immersive = undefined, immersivePly = -1, onEnterImmersive = null, onExitImmersive = null, onNewGame, onReReviewStandard = null, busy = false, library = [], games = [], ratingAccounts = [], reviewingGame = null, onPracticeBlunders, onAttempt, aiSettings = null }) {
  const records = review.records || [];
  const engine = useEngineHealth();
  const [localStarted, setLocalStarted] = useState(false);
  const [localStartPly, setLocalStartPly] = useState(-1);
  const controlled = typeof immersive === 'boolean';
  const started = controlled ? immersive : localStarted;
  const startPly = controlled ? immersivePly : localStartPly;
  const openImmersive = (ply = -1) => {
    if (onEnterImmersive) {
      onEnterImmersive(ply);
      return;
    }
    setLocalStartPly(ply);
    setLocalStarted(true);
  };
  const closeImmersive = () => {
    if (onExitImmersive) {
      onExitImmersive();
      return;
    }
    setLocalStarted(false);
  };
  const defaultOrientation = useMemo(() => {
    const headers = review?.headers || {};
    const white = String(headers.White || '').trim().toLowerCase();
    const black = String(headers.Black || '').trim().toLowerCase();
    const handles = new Set();
    if (reviewingGame?.username) handles.add(String(reviewingGame.username).trim().toLowerCase());
    for (const acc of Array.isArray(ratingAccounts) ? ratingAccounts : []) {
      if (acc?.username) handles.add(String(acc.username).trim().toLowerCase());
    }
    const matchingGame = (Array.isArray(games) ? games : []).find((g) => g?.pgn && g.pgn === review?.pgn);
    if (matchingGame?.username) handles.add(String(matchingGame.username).trim().toLowerCase());
    if (black && handles.has(black) && !handles.has(white)) return 'b';
    if (white && handles.has(white) && !handles.has(black)) return 'w';
    if (matchingGame?.userColor === 'b' || matchingGame?.userColor === 'w') return matchingGame.userColor;
    if (reviewingGame?.userColor === 'b' || reviewingGame?.userColor === 'w') return reviewingGame.userColor;
    return null;
  }, [games, ratingAccounts, review, reviewingGame]);
  if (!started) {
    return <div className="review-screen review-summary-screen">
      <ReviewSummary review={review} records={records} defaultOrientation={defaultOrientation} onStart={() => openImmersive(-1)} onNewGame={onNewGame} onReReviewStandard={onReReviewStandard} busy={busy} onOpenPly={(index) => openImmersive(index)} onPracticeBlunders={onPracticeBlunders} engineAvailable={engine.available} engineWarming={engine.warmingUp} engineError={engine.error} engineHint={engine.hint} engineBusy={engine.busyWorkers} engineQueue={engine.queueLength} aiSettings={aiSettings} />
    </div>;
  }
  return <AnalysisWorkspace
    review={review}
    library={library}
    games={games}
    reviewingGame={reviewingGame}
    initialPly={startPly}
    onBackToSummary={closeImmersive}
    onAttempt={onAttempt}
    aiSettings={aiSettings}
  />;
}

export function Metric({ label, value }) { return <div className="metric"><span>{label}</span><strong>{value}</strong></div>; }
// Phase 5 evaluation graph: filled area chart of White's win chance per ply,
// computed with chess-core's expectedScore (the same function classification
// uses) so mate evaluations saturate at 100/0 instead of breaking the scale.
// Light fill above the equal midline shows White's advantage, dark fill below
// shows Black's. Key moments (brilliant/great/mistake/miss/blunder) get dots in
// the badge colors, a marker tracks the current move, and clicking or dragging
// the SVG scrubs to that ply (mouse and touch, clamped to valid plies). Hover
// shows a tooltip with ply, move, and evaluation. Plain SVG, no new dependency.
// Monotone cubic Hermite interpolation (Fritsch–Carlson): the line passes
// through every evaluation, so the dots stay honest, but the segments meet
// with a continuous tangent instead of hard elbows. Extrema get a zero
// tangent, which keeps a winning spike from overshooting the other half.
function smoothCurvePath(points) {
  if (points.length === 0) return '';
  if (points.length === 1) return `M${points[0].x},${points[0].y}`;
  const count = points.length;
  const widths = [];
  const slopes = [];
  for (let index = 0; index < count - 1; index += 1) {
    widths[index] = points[index + 1].x - points[index].x;
    slopes[index] = (points[index + 1].y - points[index].y) / widths[index];
  }
  const tangents = new Array(count);
  tangents[0] = slopes[0];
  tangents[count - 1] = slopes[count - 2];
  for (let index = 1; index < count - 1; index += 1) {
    const previous = slopes[index - 1];
    const next = slopes[index];
    if (previous * next <= 0) {
      tangents[index] = 0;
      continue;
    }
    const firstWeight = 2 * widths[index] + widths[index - 1];
    const secondWeight = widths[index] + 2 * widths[index - 1];
    tangents[index] = (firstWeight + secondWeight) / (firstWeight / previous + secondWeight / next);
  }
  let path = `M${points[0].x},${points[0].y}`;
  for (let index = 0; index < count - 1; index += 1) {
    const third = widths[index] / 3;
    path += ` C${points[index].x + third},${points[index].y + tangents[index] * third} ${points[index + 1].x - third},${points[index + 1].y - tangents[index + 1] * third} ${points[index + 1].x},${points[index + 1].y}`;
  }
  return path;
}

export function EvaluationGraph({ records, selectedIndex, onSelect, compact = false }) {
  const clipId = `graph${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const svgRef = useRef(null);
  const panelRef = useRef(null);
  const scrubbingRef = useRef(false);
  const [hover, setHover] = useState(null);
  const [graphSize, setGraphSize] = useState({ width: 800, height: 150 });
  const { width, height } = graphSize;
  const padY = 10;
  // The SVG viewBox must use the rendered size, not a fixed 800-unit canvas:
  // otherwise a 12px axis label in a narrow rail is scaled down to 4–5px.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return undefined;
    const measure = () => {
      const rect = svg.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const nextWidth = Math.round(rect.width);
        const nextHeight = Math.round(rect.height);
        setGraphSize((prev) => (prev.width === nextWidth && prev.height === nextHeight ? prev : { width: nextWidth, height: nextHeight }));
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(svg);
    return () => observer.disconnect();
  }, []);
  const midY = height / 2;
  const yFor = (winPct) => padY + (1 - Math.max(0, Math.min(100, winPct)) / 100) * (height - padY * 2);
  // Span the curve edge-to-edge across the full SVG width (0..width).
  const xFor = (index) => (records.length > 1 ? (index / (records.length - 1)) * width : width / 2);
  const dotXFor = (index) => Math.max(7, Math.min(width - 7, xFor(index)));
  // White win chance per ply; plies without engine data are bridged (skipped in
  // the curve), never fabricated as equal.
  const plies = records.map((record, index) => {
    const rawCp = Number(record.engineAfter?.rawCp ?? record.classification?.afterCp);
    return { record, index, winPct: Number.isFinite(rawCp) ? expectedScore(rawCp, 'w') * 100 : null };
  });
  const evaluated = plies.filter((ply) => ply.winPct !== null);
  const swingIndexes = evaluated
    .map((ply, index) => ({ index: ply.index, delta: index ? Math.abs(ply.winPct - evaluated[index - 1].winPct) : 0 }))
    .filter((item) => item.delta > 0)
    .sort((a, b) => b.delta - a.delta)
    .slice(0, 4);
  const swingSet = new Set(swingIndexes.map((item) => item.index));
  const lastMoveNumber = records.reduce((last, record) => Math.max(last, record.moveNumber || 0), 1);
  // Move numbers are thinned by whole moves, never by fractional plies.
  const maxTicks = Math.max(2, Math.floor(width / 36));
  const baseStep = lastMoveNumber > 30 ? 10 : 5;
  const tickStep = [baseStep, 20].find((step) => Math.floor((lastMoveNumber - 1) / step) + 2 <= maxTicks) || 20;
  const moveTicks = [];
  const tickMoves = new Set();
  records.forEach((record, index) => {
    if (record.color !== 'w' || tickMoves.has(record.moveNumber)) return;
    tickMoves.add(record.moveNumber);
    if (record.moveNumber === 1 || record.moveNumber % tickStep === 0) moveTicks.push({ index, label: record.moveNumber });
  });
  const finalPly = evaluated[evaluated.length - 1];
  const biggestSwing = swingIndexes[0] ? plies[swingIndexes[0].index] : null;
  const biggestRecord = biggestSwing?.record;
  const biggestType = biggestRecord?.classification?.type;
  const biggestLabel = biggestType ? MOVE_QUALITY_PRESENTATION[biggestType]?.label : 'evaluation swing';
  const graphAria = evaluated.length
    ? `Evaluation graph: White win chance across ${records.length} plies, ${Math.round(evaluated[0].winPct)}% at the start and ${Math.round(finalPly.winPct)}% at the final position.${biggestRecord ? ` Biggest swing on move ${biggestRecord.moveNumber}${biggestRecord.color === 'w' ? '.' : '...'} ${biggestRecord.san}, rated ${biggestLabel}.` : ''}`
    : `Evaluation graph: no engine evaluations for these ${records.length} plies.`;
  const header = compact ? null : <div className="panel-title"><Activity size={15} /> Evaluation graph <span className="graph-note">White win chance</span></div>;
  if (!evaluated.length) return <div className="eval-panel" data-testid="eval-graph-panel">{header}<p className="empty-state">No engine evaluations in this review.</p></div>;
  const curvePoints = evaluated.map((ply) => ({ x: xFor(ply.index), y: yFor(ply.winPct) }));
  const curve = smoothCurvePath(curvePoints);
  const areaPath = `${curve} L${curvePoints[curvePoints.length - 1].x},${midY} L${curvePoints[0].x},${midY} Z`;
  // Map a client X to the nearest ply across the edge-to-edge width.
  const clientToPly = (clientX) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return null;
    const scale = Math.min(rect.width / width, rect.height / height);
    const graphX = (clientX - rect.left - (rect.width - width * scale) / 2) / scale;
    const fraction = width > 0 ? graphX / width : 0;
    return Math.max(0, Math.min(records.length - 1, Math.round(fraction * (records.length - 1))));
  };
  const onPointerDown = (event) => {
    const ply = clientToPly(event.clientX);
    if (ply === null) return;
    scrubbingRef.current = true;
    try { event.currentTarget.setPointerCapture?.(event.pointerId); } catch (_error) { /* Synthetic pointer events may not support capture. */ }
    if (onSelect) onSelect(ply);
  };
  const onPointerMove = (event) => {
    const ply = clientToPly(event.clientX);
    if (ply === null) return;
    if (scrubbingRef.current && onSelect) onSelect(ply);
    const panelBox = panelRef.current?.getBoundingClientRect();
    setHover({ ply, x: panelBox ? event.clientX - panelBox.left : 0, y: panelBox ? event.clientY - panelBox.top : 0 });
  };
  const endScrub = () => { scrubbingRef.current = false; };
  const showPointTooltip = (event, plyIndex) => {
    if (event.type === 'mouseenter' && !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    const panelBox = panelRef.current?.getBoundingClientRect();
    const pointBox = event.currentTarget.getBoundingClientRect();
    setHover({
      ply: plyIndex,
      x: panelBox ? pointBox.left + pointBox.width / 2 - panelBox.left : 0,
      y: panelBox ? pointBox.top - panelBox.top : 0
    });
  };
  const hoveredPly = hover ? plies[hover.ply] : null;
  const hoveredEval = hoveredPly ? describeEvaluation(hoveredPly.record.engineAfter) : null;
  const hoveredQuality = hoveredPly?.record.classification?.type
    ? MOVE_QUALITY_PRESENTATION[hoveredPly.record.classification.type]?.label
    : null;
  return <div className="eval-panel" data-testid="eval-graph-panel" ref={panelRef}>
    {header}
    <svg className="eval-graph" data-testid="eval-graph" viewBox={`0 0 ${width} ${height}`} role="group" aria-label={graphAria} ref={svgRef} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={endScrub} onPointerCancel={endScrub} onPointerLeave={() => { endScrub(); setHover(null); }}>
      <defs>
        <clipPath id={`${clipId}-above`}><rect x={0} y={0} width={width} height={midY} /></clipPath>
        <clipPath id={`${clipId}-below`}><rect x={0} y={midY} width={width} height={height - midY} /></clipPath>
      </defs>
      <rect x={0} y={0} width={width} height={midY} className="eval-graph-half-white" data-testid="eval-graph-half-white" />
      <rect x={0} y={midY} width={width} height={height - midY} className="eval-graph-half-black" data-testid="eval-graph-half-black" />
      <path d={areaPath} className="eval-graph-area-white" data-testid="eval-graph-area-white" clipPath={`url(#${clipId}-above)`} />
      <path d={areaPath} className="eval-graph-area-black" data-testid="eval-graph-area-black" clipPath={`url(#${clipId}-below)`} />
      <line x1={0} x2={width} y1={midY} y2={midY} className="graph-zero" data-testid="eval-graph-midline" />
      <path d={curve} className="graph-line" fill="none" />
      <g className="eval-graph-y-axis" aria-hidden="true">
        <text x={8} y={padY + 6} className="eval-graph-axis-label">White</text>
        <text x={8} y={midY + 3} className="eval-graph-axis-label equal">Equal</text>
        <text x={8} y={height - padY - 2} className="eval-graph-axis-label">Black</text>
      </g>
      <g className="eval-graph-x-axis" aria-hidden="true">
        {moveTicks.map((tick) => {
          const rawX = xFor(tick.index);
          const nearLeft = rawX < 14;
          const nearRight = rawX > width - 14;
          const tx = nearLeft ? 8 : nearRight ? width - 8 : rawX;
          const anchor = nearLeft ? 'start' : nearRight ? 'end' : 'middle';
          return <g key={tick.index}>
            <line x1={rawX} x2={rawX} y1={height - 14} y2={height - 11} className="eval-graph-tick" />
            <text x={tx} y={height - 3} textAnchor={anchor} className="eval-graph-tick-label" data-testid="eval-graph-tick-label" data-move={tick.label}>{tick.label}</text>
          </g>;
        })}
      </g>
      {plies.map((ply) => {
        if (ply.winPct === null) return null;
        const type = ply.record.classification?.type;
        const isSwing = swingSet.has(ply.index);
        const cx = dotXFor(ply.index);
        if (KEY_MOMENT_TYPES.has(type) || isSwing) {
          const qualityLabel = type ? MOVE_QUALITY_PRESENTATION[type]?.label : 'Swing';
          return <circle
            key={`key-${ply.index}`}
            className={`eval-graph-dot ${type || 'unclassified'}${isSwing ? ' is-swing' : ''}`}
            cx={cx}
            cy={yFor(ply.winPct)}
            r={isSwing ? 6 : 4.5}
            data-testid="eval-graph-dot"
            data-ply={ply.index}
            tabIndex={0}
            role="button"
            style={onSelect ? { cursor: 'pointer' } : undefined}
            aria-label={`Move ${ply.record.moveNumber}${ply.record.color === 'w' ? '.' : '...'} ${ply.record.san}, ${qualityLabel}`}
            onPointerDown={(event) => { event.stopPropagation(); if (onSelect) onSelect(ply.index); }}
            onMouseEnter={(event) => showPointTooltip(event, ply.index)}
            onFocus={(event) => showPointTooltip(event, ply.index)}
            onBlur={() => setHover(null)}
            onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); if (onSelect) onSelect(ply.index); } }}
          />;
        }
        if (compact) return null;
        return <circle
          key={`point-${ply.index}`}
          className="graph-point"
          cx={cx}
          cy={yFor(ply.winPct)}
          r={2.6}
          data-testid="eval-graph-point"
          data-ply={ply.index}
          style={onSelect ? { cursor: 'pointer' } : undefined}
          onPointerDown={(event) => { event.stopPropagation(); if (onSelect) onSelect(ply.index); }}
        />;
      })}
      {selectedIndex >= 0 && selectedIndex < plies.length && <g className="eval-graph-current" data-testid="eval-graph-current-marker" data-ply={selectedIndex}>
        <line x1={dotXFor(selectedIndex)} x2={dotXFor(selectedIndex)} y1={2} y2={height - 2} className="eval-graph-marker-line" />
        <circle cx={dotXFor(selectedIndex)} cy={yFor(plies[selectedIndex].winPct ?? 50)} r={6} className="eval-graph-marker" />
      </g>}
    </svg>
    {hoveredPly && hover && <div className="eval-graph-tooltip" data-testid="eval-graph-tooltip" style={{ left: `clamp(70px, ${Math.round(hover.x)}px, calc(100% - 70px))`, top: `${Math.max(52, Math.round(hover.y))}px` }}>
      <strong>Ply {hover.ply + 1} · {hoveredPly.record.moveNumber}{hoveredPly.record.color === 'w' ? '.' : '...'} {hoveredPly.record.san}</strong>
      <span>{hoveredEval ? `${hoveredEval.label} · ${Math.round(hoveredPly.winPct)}% White win chance` : 'No engine evaluation for this move'}{hoveredQuality ? ` · ${hoveredQuality}` : ''}</span>
    </div>}
  </div>;
}

// The rating source is useful provenance but low-value at a glance, so it sits
// behind a hover/focus tooltip instead of competing with the player's rating.
function RatingSourceTip({ source }) {
  if (!source) return null;
  return <span
    className="review-source-tip"
    tabIndex={0}
    role="note"
    aria-label={`Rating source: ${source}`}
    title={`Rating source: ${source}`}
  >
    <Info size={12} aria-hidden="true" />
    <span className="review-source-tooltip" role="tooltip">Rating source · {source}</span>
  </span>;
}

