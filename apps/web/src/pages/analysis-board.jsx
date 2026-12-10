import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Chess } from 'chess.js';
import {
  Check, ChevronLeft, ChevronRight, Copy, Cpu, Eye, FileInput, Loader2, Play,
  Power, Repeat, RotateCcw, SkipBack, SkipForward, SlidersHorizontal, Target, X
} from 'lucide-react';
import { analyzeTopLines } from '../api/client.js';
import {
  BOARD_ORIENTATION_EVENT, BOARD_ORIENTATION_KEY,
  normalizeBoardOrientation, readBoardOrientation, saveBoardOrientation
} from '../state/appearance.js';
import {
  ANALYSIS_PRESETS,
  RATING_PRESETS,
  START_FEN,
  applyMoveToHistory,
  classifyAnalysisHistory,
  groupMovesIntoRows,
  normalizeEngineLines,
  parseAnalysisInput,
  pickNextBackfillFen,
  putBoundedEval,
  summarizeClassifications
} from '../state/analysis-board.js';
import { Board, BoardAppearanceControl, BoardSoundControl } from '../components/Board.jsx';
import { MoveQualityIcon, moveQualityIcon } from '../components/MoveQualityIcon.jsx';
import {
  MOVE_QUALITY_PRESENTATION,
  describeEvaluation
} from '../components/review-presentation.js';
import { playMoveFeedback } from '../utils/audio.js';
import { useSheetSwipeDismiss } from '../utils/sheet-gesture.js';
import './analysis-board.css';

const DEPTH_OPTIONS = [14, 18, 22];

function EvalBarVertical({ evaluation, orientation }) {
  const described = describeEvaluation(evaluation);
  const rawCp = Number(evaluation?.rawCp);
  const hasEval = Number.isFinite(rawCp);
  const flipped = orientation === 'b';
  const cap = 1000;
  const whiteShare = !hasEval
    ? 0.5
    : Math.abs(rawCp) >= 9900
      ? (rawCp > 0 ? 1 : 0)
      : 1 / (1 + Math.exp(-Math.max(-cap, Math.min(cap, rawCp)) / 400));

  return (
    <div className="ab-eval-col" aria-label={described ? `Engine evaluation ${described.aria}` : 'Engine evaluation pending'}>
      <span className="ab-eval-readout" data-testid="analysis-board-eval">
        {described?.label || '0.0'}
      </span>
      <div
        className={`eval-bar ab-eval-bar${flipped ? ' flipped' : ''}${hasEval ? '' : ' empty'}`}
        role="img"
        aria-label={described ? `Evaluation ${described.aria}` : 'Evaluation unavailable'}
      >
        <div className="eval-bar-white" style={{ height: `${whiteShare * 100}%` }} />
      </div>
    </div>
  );
}

function EvalBarHorizontal({ evaluation, orientation }) {
  const described = describeEvaluation(evaluation);
  const rawCp = Number(evaluation?.rawCp);
  const hasEval = Number.isFinite(rawCp);
  const flipped = orientation === 'b';
  const cap = 1000;
  const whiteShare = !hasEval
    ? 0.5
    : Math.abs(rawCp) >= 9900
      ? (rawCp > 0 ? 1 : 0)
      : 1 / (1 + Math.exp(-Math.max(-cap, Math.min(cap, rawCp)) / 400));
  const fillPercent = (flipped ? 1 - whiteShare : whiteShare) * 100;

  return (
    <div
      className={`ab-eval-horizontal${flipped ? ' is-flipped' : ''}`}
      data-testid="analysis-board-eval-mobile"
      role="img"
      aria-label={described ? `Evaluation ${described.aria}` : 'Evaluation pending'}
    >
      <div className="ab-eval-h-track">
        <div className="ab-eval-h-fill" style={{ width: `${fillPercent}%` }} />
      </div>
    </div>
  );
}

function qualitySummaryLabel(classification) {
  if (!classification) return '';
  const parts = [];
  if (Number.isFinite(classification.winDrop) && classification.winDrop > 0.2) {
    parts.push(`−${classification.winDrop.toFixed(1)}% win`);
  }
  if (Number.isFinite(classification.centipawnLoss) && classification.centipawnLoss > 0) {
    parts.push(`${Math.round(classification.centipawnLoss)} cp`);
  }
  if (classification.ratingPolicy?.active) {
    parts.push(`${classification.ratingPolicy.playerElo} Elo · ${classification.ratingPolicy.tier}`);
  }
  return parts.join(' · ');
}

export function AnalysisBoardPage({ handoff = null, onNavigate = null } = {}) {
  const [startFen, setStartFen] = useState(START_FEN);
  const [moves, setMoves] = useState([]);
  const [currentPly, setCurrentPly] = useState(-1);
  const [orientation, setOrientation] = useState(() => readBoardOrientation() || 'w');
  const [puzzleContext, setPuzzleContext] = useState(null);
  const [engineEnabled, setEngineEnabled] = useState(true);
  const [targetDepth, setTargetDepth] = useState(18);
  const [showBestArrow, setShowBestArrow] = useState(true);
  const [playerElo, setPlayerElo] = useState('');

  // Engine evaluations cached by FEN so stepping back & forth is instant and
  // both beforeEval & afterEval are available to our move classifier.
  const [evalByFen, setEvalByFen] = useState({});
  const evalByFenRef = useRef(evalByFen);
  evalByFenRef.current = evalByFen;

  const [searching, setSearching] = useState(false);
  const [searchDepth, setSearchDepth] = useState(0);
  const [engineError, setEngineError] = useState('');

  // Interactive preview of Top 3 engine lines:
  // `lockedPreview` stays active when clicked or toggled via "Preview";
  // `hoverPreview` updates ephemerally when hovering over any SAN chip in a line.
  const [lockedPreview, setLockedPreview] = useState(null); // { lineRank, stepIndex }
  const [hoverPreview, setHoverPreview] = useState(null);   // { lineRank, stepIndex }

  // Load FEN / PGN drawer + mobile workspace tab & settings sheet
  const [loaderOpen, setLoaderOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState('lines'); // 'lines' | 'classifier'
  const [mobileSettingsOpen, setMobileSettingsOpen] = useState(false);
  const mobileSheetRef = useRef(null);
  const mobileBackdropRef = useRef(null);
  const mobileSheetGestures = useSheetSwipeDismiss({
    onClose: () => setMobileSettingsOpen(false),
    sheetRef: mobileSheetRef,
    backdropRef: mobileBackdropRef,
  });
  const [inputText, setInputText] = useState('');
  const [inputError, setInputError] = useState('');
  const [copiedFen, setCopiedFen] = useState(false);
  const [boardResetKey, setBoardResetKey] = useState(0);

  const searchAbortRef = useRef(null);
  const bgAbortRef = useRef(null);
  const backfilledFensRef = useRef(new Set());
  const classifiedCacheRef = useRef([]);
  const copyTimerRef = useRef(null);
  const moveListRef = useRef(null);

  useEffect(() => () => {
    if (copyTimerRef.current) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, []);

  const activeMove = currentPly >= 0 ? moves[currentPly] : null;
  const activeFen = activeMove ? activeMove.fenAfter : startFen;
  const currentEval = evalByFen[activeFen] || null;

  const topLines = useMemo(
    () => normalizeEngineLines(activeFen, currentEval, 3),
    [activeFen, currentEval]
  );

  // Sync board orientation across tabs/components.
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

  // Clear line previews whenever the base position changes.
  useEffect(() => {
    setLockedPreview(null);
    setHoverPreview(null);
  }, [activeFen]);

  // Run live Top-3 MultiPV analysis on `activeFen`.
  useEffect(() => {
    searchAbortRef.current?.abort();
    searchAbortRef.current = null;

    if (!engineEnabled || !activeFen) {
      setSearching(false);
      return undefined;
    }

    const cached = evalByFenRef.current[activeFen];
    if (cached && Number(cached.depth) >= targetDepth && (cached.alternatives?.length || 0) >= 1) {
      setSearching(false);
      setSearchDepth(Number(cached.depth));
      setEngineError('');
      return undefined;
    }

    const controller = new AbortController();
    searchAbortRef.current = controller;
    setSearching(true);
    setSearchDepth(cached ? Number(cached.depth || 0) : 0);
    setEngineError('');

    let lastPublish = 0;
    analyzeTopLines(activeFen, {
      depth: targetDepth,
      multiPv: 3,
      signal: controller.signal,
      onUpdate: (update) => {
        if (controller.signal.aborted) return;
        const now = Date.now();
        if (now - lastPublish < 150 && (update.depth || 0) < targetDepth) return;
        lastPublish = now;
        const nextDepth = Number(update.depth || 0);
        setSearchDepth((prevDepth) => (prevDepth === nextDepth ? prevDepth : nextDepth));
        setEvalByFen((prev) => {
          const existing = prev[activeFen];
          if (existing) {
            const existingDepth = Number(existing.depth || 0);
            if (existingDepth > nextDepth) return prev;
            if (
              existingDepth === nextDepth
              && existing.rawCp === update.rawCp
              && existing.bestMoveUci === update.bestMoveUci
              && (existing.alternatives?.length || 0) === (update.alternatives?.length || 0)
            ) {
              return prev;
            }
          }
          return putBoundedEval(prev, activeFen, update);
        });
      }
    })
      .then((result) => {
        if (controller.signal.aborted) return;
        setSearchDepth(Number(result.depth || targetDepth));
        setEvalByFen((prev) => putBoundedEval(prev, activeFen, result));
        setSearching(false);
      })
      .catch((error) => {
        if (controller.signal.aborted || error?.name === 'AbortError') return;
        setEngineError(error?.message || 'Engine analysis failed for this position.');
        setSearching(false);
      });

    return () => {
      controller.abort();
    };
  }, [activeFen, engineEnabled, targetDepth]);

  // Whenever the primary position search settles, backfill missing move FENs
  // within the bounded cache budget around `currentPly` so moves get live
  // classifications without ever triggering an eviction loop on >60-move games.
  useEffect(() => {
    bgAbortRef.current?.abort();
    bgAbortRef.current = null;
    if (!engineEnabled || searching || moves.length === 0) return undefined;

    const targetFen = pickNextBackfillFen({
      moves,
      evalByFen,
      currentPly,
      attemptedFens: backfilledFensRef.current
    });
    if (!targetFen) return undefined;

    const controller = new AbortController();
    bgAbortRef.current = controller;
    analyzeTopLines(targetFen, { depth: Math.min(14, targetDepth), multiPv: 3, signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return;
        backfilledFensRef.current.add(targetFen);
        setEvalByFen((prev) => (prev[targetFen] ? prev : putBoundedEval(prev, targetFen, result)));
      })
      .catch(() => { /* Background move classification is best-effort. */ });

    return () => controller.abort();
  }, [currentPly, engineEnabled, evalByFen, moves, searching, targetDepth]);

  // Incrementally classify moves: only plies whose before/after evals changed
  // are recomputed, avoiding O(N^2) object churn during live engine updates.
  const classifiedMoves = useMemo(() => {
    const { classifiedMoves: nextMoves, cache } = classifyAnalysisHistory({
      moves,
      evalByFen,
      playerElo: playerElo || null,
      previous: classifiedCacheRef.current
    });
    classifiedCacheRef.current = cache;
    return nextMoves;
  }, [moves, evalByFen, playerElo]);

  const activeClassifiedMove = currentPly >= 0 ? classifiedMoves[currentPly] : null;
  const moveRows = useMemo(() => groupMovesIntoRows(classifiedMoves), [classifiedMoves]);
  const summary = useMemo(() => summarizeClassifications(classifiedMoves), [classifiedMoves]);

  // Resolve active preview state (hover takes transient priority over locked).
  const effectivePreview = hoverPreview || lockedPreview;
  const previewLine = effectivePreview
    ? topLines.find((line) => line.rank === effectivePreview.lineRank) || null
    : null;
  const previewStep = previewLine
    ? previewLine.steps[Math.max(0, Math.min(previewLine.steps.length - 1, effectivePreview.stepIndex))] || null
    : null;
  const isPreviewing = Boolean(previewLine && previewStep);

  // Board display state: preview position when previewing a line, otherwise live position.
  const displayedFen = isPreviewing ? previewStep.fenAfter : activeFen;
  const previewRank = previewLine?.rank ?? null;
  const previewStepIndex = previewStep?.index ?? null;
  const previewStepUci = previewStep?.uci ?? '';
  const previewStepFrom = previewStep?.from ?? '';
  const previewStepTo = previewStep?.to ?? '';
  const activeMoveId = activeClassifiedMove?.id ?? '';
  const activeMoveFrom = activeClassifiedMove?.from ?? '';
  const activeMoveTo = activeClassifiedMove?.to ?? '';

  const boardTimelineMove = useMemo(() => {
    if (isPreviewing) {
      return { id: `preview-${previewRank}-${previewStepIndex}-${previewStepUci}`, from: previewStepFrom, to: previewStepTo };
    }
    if (activeMoveId) {
      return { id: `move-${activeMoveId}`, from: activeMoveFrom, to: activeMoveTo };
    }
    return null;
  }, [isPreviewing, previewRank, previewStepIndex, previewStepUci, previewStepFrom, previewStepTo, activeMoveId, activeMoveFrom, activeMoveTo]);

  const activeType = !isPreviewing ? activeClassifiedMove?.classification?.type : null;
  const reviewFeedback = useMemo(() => {
    if (isPreviewing || !activeMoveFrom || !activeMoveTo || !activeType) return null;
    const qualityPresentation = MOVE_QUALITY_PRESENTATION[activeType];
    if (!qualityPresentation) return null;
    return {
      from: activeMoveFrom,
      to: activeMoveTo,
      type: activeType,
      icon: moveQualityIcon(activeType),
      ...qualityPresentation
    };
  }, [isPreviewing, activeMoveFrom, activeMoveTo, activeType]);

  const bestArrowUci = !isPreviewing && showBestArrow && topLines[0]?.bestMoveUci
    ? topLines[0].bestMoveUci
    : null;

  const secondaryArrowUci = !isPreviewing && showBestArrow && topLines[1]?.bestMoveUci
    ? topLines[1].bestMoveUci
    : null;

  // Play a move directly from the interactive board.
  const handleBoardMove = useCallback((move, nextFen) => {
    setLockedPreview(null);
    setHoverPreview(null);
    setMoves((prev) => {
      const applied = applyMoveToHistory({
        moves: prev,
        currentPly,
        move,
        fenBefore: activeFen,
        fenAfter: nextFen
      });
      setCurrentPly(applied.currentPly);
      return applied.moves;
    });
  }, [activeFen, currentPly]);

  // Play one or more UCI moves from an engine line directly onto the analysis board.
  const playLineSteps = useCallback((line, upToStepIndex = 0) => {
    if (!line?.steps?.length) return;
    const count = Math.max(1, Math.min(line.steps.length, upToStepIndex + 1));
    const chess = new Chess(activeFen);
    let nextMoves = currentPly >= 0 ? moves.slice(0, currentPly + 1) : [];
    let lastMoveObj = null;

    for (let i = 0; i < count; i += 1) {
      const step = line.steps[i];
      const fenBefore = chess.fen();
      const played = chess.move({
        from: step.from,
        to: step.to,
        ...(step.promotion ? { promotion: step.promotion } : {})
      });
      if (!played) break;
      const fenAfter = chess.fen();
      const applied = applyMoveToHistory({
        moves: nextMoves,
        currentPly: nextMoves.length - 1,
        move: played,
        fenBefore,
        fenAfter
      });
      nextMoves = applied.moves;
      lastMoveObj = played;
    }

    if (lastMoveObj) {
      playMoveFeedback(lastMoveObj, chess.isCheck());
      setLockedPreview(null);
      setHoverPreview(null);
      setMoves(nextMoves);
      setCurrentPly(nextMoves.length - 1);
    }
  }, [activeFen, currentPly, moves]);

  const jumpToPly = useCallback((nextPly) => {
    setLockedPreview(null);
    setHoverPreview(null);
    setCurrentPly(Math.max(-1, Math.min(moves.length - 1, nextPly)));
  }, [moves.length]);

  const loadPosition = useCallback((nextStartFen, nextMoves = [], nextPly = -1) => {
    backfilledFensRef.current.clear();
    classifiedCacheRef.current = [];
    setLockedPreview(null);
    setHoverPreview(null);
    setEvalByFen({});
    setStartFen(nextStartFen);
    setMoves(nextMoves);
    setCurrentPly(nextPly);
    setBoardResetKey((k) => k + 1);
  }, []);

  const consumedHandoffRef = useRef(null);
  useEffect(() => {
    if (!handoff?.id || consumedHandoffRef.current === handoff.id) return;
    consumedHandoffRef.current = handoff.id;

    // Rich puzzle handoff: load starting puzzle FEN + replay solution moves so
    // the user starts at the exact puzzle position and can step forward through
    // the entire solution with live Stockfish MultiPV & move classifications.
    if (handoff.puzzle && handoff.fen) {
      let board;
      try {
        board = new Chess(handoff.fen);
      } catch (_error) {
        board = null;
      }
      if (board) {
        const uciList = Array.isArray(handoff.solutionLine) && handoff.solutionLine.length
          ? handoff.solutionLine.map((step) => step.uci).filter(Boolean)
          : Array.isArray(handoff.solution)
            ? handoff.solution
            : [];
        let builtMoves = [];
        for (const uci of uciList) {
          const clean = String(uci || '').trim().toLowerCase();
          if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(clean)) break;
          const fenBefore = board.fen();
          let played;
          try {
            played = board.move({
              from: clean.slice(0, 2),
              to: clean.slice(2, 4),
              ...(clean[4] ? { promotion: clean[4] } : {})
            });
          } catch (_error) {
            played = null;
          }
          if (!played) break;
          const applied = applyMoveToHistory({
            moves: builtMoves,
            currentPly: builtMoves.length - 1,
            move: played,
            fenBefore,
            fenAfter: board.fen()
          });
          builtMoves = applied.moves;
        }
        if (handoff.orientation === 'w' || handoff.orientation === 'b') {
          setOrientation(saveBoardOrientation(handoff.orientation));
        }
        setPuzzleContext(handoff.puzzle);
        loadPosition(handoff.fen, builtMoves, -1);
        return;
      }
    }

    const raw = handoff.pgn || handoff.fen;
    if (!raw) return;
    const parsed = parseAnalysisInput(raw);
    if (!parsed.ok) return;
    if (handoff.orientation === 'w' || handoff.orientation === 'b') {
      setOrientation(saveBoardOrientation(handoff.orientation));
    }
    setPuzzleContext(null);
    loadPosition(parsed.startFen, parsed.moves, parsed.currentPly);
  }, [handoff, loadPosition]);

  const handleLoadInput = (event) => {
    event.preventDefault();
    const parsed = parseAnalysisInput(inputText);
    if (!parsed.ok) {
      setInputError(parsed.error);
      return;
    }
    setInputError('');
    setLoaderOpen(false);
    loadPosition(parsed.startFen, parsed.moves, parsed.currentPly);
  };

  const handleCopyFen = () => {
    try {
      navigator.clipboard?.writeText(displayedFen);
      setCopiedFen(true);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedFen(false);
      }, 1600);
    } catch (_error) {
      /* Clipboard unavailable. */
    }
  };

  const flipBoard = () => setOrientation((prev) => saveBoardOrientation(prev === 'w' ? 'b' : 'w'));

  // Keyboard shortcuts: Left/Right/Home/End step through moves (or preview steps),
  // F flips board, Esc exits line preview.
  useEffect(() => {
    const onKeyDown = (event) => {
      const target = event.target;
      const typing = target instanceof HTMLElement && (
        target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable
      );
      if (typing || event.metaKey || event.ctrlKey || event.altKey) return;

      if (event.key === 'Escape' && (lockedPreview || hoverPreview)) {
        event.preventDefault();
        setLockedPreview(null);
        setHoverPreview(null);
        return;
      }

      if (lockedPreview && previewLine) {
        if (event.key === 'ArrowRight') {
          event.preventDefault();
          setLockedPreview((cur) => cur ? { ...cur, stepIndex: Math.min(previewLine.steps.length - 1, cur.stepIndex + 1) } : null);
          return;
        }
        if (event.key === 'ArrowLeft') {
          event.preventDefault();
          setLockedPreview((cur) => {
            if (!cur) return null;
            return cur.stepIndex <= 0 ? null : { ...cur, stepIndex: cur.stepIndex - 1 };
          });
          return;
        }
      }

      if (event.key === 'ArrowLeft') { event.preventDefault(); jumpToPly(currentPly - 1); }
      else if (event.key === 'ArrowRight') { event.preventDefault(); jumpToPly(currentPly + 1); }
      else if (event.key === 'Home') { event.preventDefault(); jumpToPly(-1); }
      else if (event.key === 'End') { event.preventDefault(); jumpToPly(moves.length - 1); }
      else if (event.key.toLowerCase() === 'f') { event.preventDefault(); flipBoard(); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentPly, moves.length, lockedPreview, hoverPreview, previewLine, jumpToPly]);

  // Keep active move visible in move list.
  useEffect(() => {
    if (currentPly < 0) return;
    moveListRef.current?.querySelector(`[data-ply="${currentPly}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [currentPly]);

  const turnColor = useMemo(() => {
    try { return new Chess(displayedFen).turn(); } catch (_error) { return 'w'; }
  }, [displayedFen]);

  const gameOverStatus = useMemo(() => {
    try {
      const board = new Chess(displayedFen);
      if (board.isCheckmate()) return board.turn() === 'w' ? 'Checkmate · Black wins' : 'Checkmate · White wins';
      if (board.isStalemate()) return 'Draw by stalemate';
      if (board.isThreefoldRepetition()) return 'Draw by repetition';
      if (board.isInsufficientMaterial()) return 'Draw by insufficient material';
      if (board.isDraw()) return 'Draw';
      return '';
    } catch (_error) {
      return '';
    }
  }, [displayedFen]);

  const activeBeforeDesc = activeClassifiedMove?.classification
    ? describeEvaluation({ rawCp: activeClassifiedMove.classification.beforeCp })
    : null;
  const activeAfterDesc = activeClassifiedMove?.classification
    ? describeEvaluation({ rawCp: activeClassifiedMove.classification.afterCp })
    : null;

  return (
    <div className="ab-screen" data-testid="analysis-board-page">
      {puzzleContext && (
        <section className="ab-puzzle-banner" data-testid="analysis-puzzle-banner" aria-label="Puzzle analysis context">
          <div className="ab-puzzle-banner-copy">
            <div className="ab-puzzle-banner-head">
              <span className={`label ${puzzleContext.solved ? 'best' : 'mistake'}`}>
                {puzzleContext.solved ? 'Puzzle solved' : 'Puzzle review'}
              </span>
              <strong>{puzzleContext.title || 'Puzzle position'}</strong>
              {Array.isArray(puzzleContext.solutionSan) && puzzleContext.solutionSan.length > 0 && (
                <span className="ab-puzzle-banner-solution">
                  Solution: <code>{puzzleContext.solutionSan.join(' · ')}</code>
                </span>
              )}
            </div>
            {puzzleContext.coachSummary?.headline && (
              <p className="ab-puzzle-banner-coach">
                <strong>{puzzleContext.coachSummary.headline}</strong>
                {puzzleContext.coachSummary.detail ? ` ${puzzleContext.coachSummary.detail}` : ''}
              </p>
            )}
          </div>
          <div className="ab-puzzle-banner-actions">
            {onNavigate && (
              <button
                type="button"
                className="primary compact"
                data-testid="analysis-next-puzzle-btn"
                onClick={() => onNavigate(puzzleContext.returnTo || 'puzzles')}
              >
                Next puzzle →
              </button>
            )}
            <button
              type="button"
              className="ghost compact"
              aria-label="Dismiss puzzle banner"
              onClick={() => setPuzzleContext(null)}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        </section>
      )}
      <div className="ab-layout">
        {/* LEFT COLUMN: Interactive Board + Live Eval Bar + Transport & Preview Strip */}
        <section className="ab-board-column" aria-label="Interactive analysis board">
          <div className="ab-board-topstrip">
            <div className="ab-turn-meta">
              <span className={`ab-turn-swatch ${turnColor}`} aria-hidden="true" />
              <strong>{gameOverStatus || `${turnColor === 'w' ? 'White' : 'Black'} to move`}</strong>
              <span className="ab-mobile-eval-badge" aria-hidden="true">
                {describeEvaluation(currentEval)?.label || '0.0'}
              </span>
              <span className="ab-meta-sep ab-desktop-only" aria-hidden="true">·</span>
              <span className="ab-meta-quiet ab-desktop-only">
                {isPreviewing
                  ? `Previewing Line #${previewLine.rank}`
                  : currentPly < 0
                    ? 'Starting position'
                    : `Move ${activeClassifiedMove.moveNumber}${activeClassifiedMove.color === 'w' ? '.' : '…'} ${activeClassifiedMove.san}`}
              </span>
            </div>
            <div className="ab-board-top-actions">
              <button
                type="button"
                className="ab-ghost-btn ab-desktop-only"
                onClick={handleCopyFen}
                title="Copy current FEN to clipboard"
              >
                {copiedFen ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                <span>{copiedFen ? 'Copied' : 'Copy FEN'}</span>
              </button>
              <button
                type="button"
                className={`ab-ghost-btn${loaderOpen ? ' is-active' : ''}`}
                data-testid="ab-load-toggle"
                aria-expanded={loaderOpen}
                onClick={() => { setLoaderOpen((v) => !v); setInputError(''); }}
              >
                <FileInput size={14} aria-hidden="true" />
                <span className="ab-desktop-only">Load FEN / PGN</span>
                <span className="ab-mobile-only">Load</span>
              </button>
              <button
                type="button"
                className={`ab-ghost-btn ab-mobile-only${mobileSettingsOpen ? ' is-active' : ''}`}
                data-testid="ab-mobile-settings-toggle"
                aria-label="Engine and classifier settings"
                aria-expanded={mobileSettingsOpen}
                onClick={() => setMobileSettingsOpen(true)}
              >
                <SlidersHorizontal size={15} aria-hidden="true" />
              </button>
            </div>
          </div>

          <EvalBarHorizontal evaluation={currentEval} orientation={orientation} />

          {loaderOpen && (
            <form className="ab-loader-panel" data-testid="ab-loader-panel" onSubmit={handleLoadInput}>
              <div className="ab-loader-presets" role="group" aria-label="Sample positions">
                {ANALYSIS_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="ab-preset-btn"
                    title={preset.description}
                    onClick={() => {
                      setLoaderOpen(false);
                      setInputError('');
                      loadPosition(preset.fen, [], -1);
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <label className="sr-only" htmlFor="ab-fen-pgn-input">FEN or PGN</label>
              <textarea
                id="ab-fen-pgn-input"
                rows={3}
                value={inputText}
                onChange={(e) => { setInputText(e.target.value); if (inputError) setInputError(''); }}
                placeholder="Paste a FEN string or PGN movetext (e.g. 1. e4 e5 2. Nf3 Nc6 3. Bb5)"
              />
              {inputError && <p className="ab-inline-error" role="alert">{inputError}</p>}
              <div className="ab-loader-actions">
                <button type="submit" className="primary compact">Load position</button>
                <button type="button" className="ghost compact" onClick={() => setLoaderOpen(false)}>Cancel</button>
              </div>
            </form>
          )}

          <div className="ab-board-stage-row">
            <EvalBarVertical evaluation={currentEval} orientation={orientation} />
            <div className={`ab-board-host${isPreviewing ? ' is-previewing' : ''}`} data-testid="ab-board-host">
              <Board
                fen={displayedFen}
                orientation={orientation}
                interactive={!isPreviewing}
                onMove={isPreviewing ? undefined : handleBoardMove}
                timelineMove={boardTimelineMove}
                bestMove={bestArrowUci}
                secondaryArrow={secondaryArrowUci}
                reviewFeedback={reviewFeedback}
                resetKey={boardResetKey}
                showFooter={false}
                arrowNavigation
              />
            </div>
          </div>

          {isPreviewing && (
            <div className="ab-preview-bar" data-testid="analysis-line-preview-bar" role="status">
              <div className="ab-preview-info">
                <Eye size={14} aria-hidden="true" />
                <span>
                  Previewing <strong>Line #{previewLine.rank}</strong> ({previewLine.score}) ·{' '}
                  <code>{previewStep.prefix}{previewStep.prefix ? ' ' : ''}{previewStep.san}</code>
                  {' '}· step {previewStep.index + 1}/{previewLine.steps.length}
                </span>
              </div>
              <div className="ab-preview-actions">
                {lockedPreview && (
                  <>
                    <button
                      type="button"
                      className="ab-preview-step-btn"
                      aria-label="Previous preview move"
                      disabled={previewStep.index <= 0}
                      onClick={() => setLockedPreview((cur) => cur ? { ...cur, stepIndex: Math.max(0, cur.stepIndex - 1) } : null)}
                    >
                      <ChevronLeft size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="ab-preview-step-btn"
                      aria-label="Next preview move"
                      disabled={previewStep.index >= previewLine.steps.length - 1}
                      onClick={() => setLockedPreview((cur) => cur ? { ...cur, stepIndex: Math.min(previewLine.steps.length - 1, cur.stepIndex + 1) } : null)}
                    >
                      <ChevronRight size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="primary compact"
                      data-testid="ab-play-previewed-line"
                      onClick={() => playLineSteps(previewLine, previewStep.index)}
                    >
                      Play to here
                    </button>
                    <button
                      type="button"
                      className="secondary compact"
                      data-testid="ab-exit-preview"
                      onClick={() => { setLockedPreview(null); setHoverPreview(null); }}
                    >
                      <X size={13} aria-hidden="true" /> Exit
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          <div className="ab-toolbar" role="toolbar" aria-label="Analysis board controls">
            <div className="ab-toolbar-group">
              <button type="button" className="analysis-tool" data-testid="ab-first" title="Start position (Home)" aria-label="Start position" disabled={currentPly <= -1} onClick={() => jumpToPly(-1)}>
                <SkipBack size={16} aria-hidden="true" />
              </button>
              <button type="button" className="analysis-tool" data-testid="ab-prev" title="Previous move (Left)" aria-label="Previous move" disabled={currentPly <= -1} onClick={() => jumpToPly(currentPly - 1)}>
                <ChevronLeft size={16} aria-hidden="true" />
              </button>
              <button type="button" className="analysis-tool" data-testid="ab-next" title="Next move (Right)" aria-label="Next move" disabled={currentPly >= moves.length - 1} onClick={() => jumpToPly(currentPly + 1)}>
                <ChevronRight size={16} aria-hidden="true" />
              </button>
              <button type="button" className="analysis-tool" data-testid="ab-last" title="Last move (End)" aria-label="Last move" disabled={currentPly >= moves.length - 1} onClick={() => jumpToPly(moves.length - 1)}>
                <SkipForward size={16} aria-hidden="true" />
              </button>
            </div>
            <div className="ab-toolbar-group ab-toolbar-secondary">
              <button
                type="button"
                className={`analysis-tool analysis-tool-wide${showBestArrow ? ' is-active' : ''}`}
                data-testid="ab-arrow-toggle"
                aria-pressed={showBestArrow}
                title="Show top engine move arrows"
                onClick={() => setShowBestArrow((v) => !v)}
              >
                <Target size={15} aria-hidden="true" />
                <span className="ab-desktop-only">Arrows</span>
              </button>
              <button type="button" className="analysis-tool" data-testid="ab-flip" title="Flip board (F)" aria-label="Flip board" aria-pressed={orientation === 'b'} onClick={flipBoard}>
                <Repeat size={16} aria-hidden="true" />
              </button>
              <button type="button" className="analysis-tool ab-desktop-only" data-testid="ab-reset" title="Reset to starting position" aria-label="Reset board" onClick={() => loadPosition(START_FEN, [], -1)}>
                <RotateCcw size={15} aria-hidden="true" />
              </button>
              <span className="ab-desktop-only">
                <BoardSoundControl className="analysis-tool" />
              </span>
              <span className="ab-desktop-only">
                <BoardAppearanceControl />
              </span>
            </div>
          </div>
        </section>

        {/* RIGHT COLUMN: Engine Top 3 Lines + Line Previews + Move Classifier */}
        <aside className={`ab-panel ab-mobile-tab-${mobileTab}`} aria-label="Engine analysis and move classifier">
          {/* Mobile segmented tab switcher + live compact verdict strip */}
          <div className="ab-mobile-tabs" role="tablist" aria-label="Analysis views" data-testid="ab-mobile-tabs">
            <button
              type="button"
              role="tab"
              aria-selected={mobileTab === 'lines'}
              className={`ab-mobile-tab-btn${mobileTab === 'lines' ? ' is-active' : ''}`}
              data-testid="ab-mobile-tab-lines"
              onClick={() => setMobileTab('lines')}
            >
              <span>Top 3 lines</span>
              <span className="ab-mobile-tab-meta">
                {!engineEnabled ? 'Off' : searching ? `D${searchDepth}` : `D${searchDepth || currentEval?.depth || targetDepth}`}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mobileTab === 'classifier'}
              className={`ab-mobile-tab-btn${mobileTab === 'classifier' ? ' is-active' : ''}`}
              data-testid="ab-mobile-tab-classifier"
              onClick={() => setMobileTab('classifier')}
            >
              <span>Classifier</span>
              {activeClassifiedMove?.classification ? (
                <span className={`ab-mobile-tab-verdict is-${activeClassifiedMove.classification.type}`}>
                  {activeClassifiedMove.classification.label}
                </span>
              ) : (
                <span className="ab-mobile-tab-meta">{classifiedMoves.length}</span>
              )}
            </button>
          </div>
          {/* Header & Controls */}
          <header className="ab-panel-head">
            <div className="ab-panel-title-row">
              <div className="ab-panel-heading">
                <Cpu size={16} aria-hidden="true" />
                <h1>Analysis</h1>
              </div>
              <div className="ab-engine-meta">
                <span
                  className={`ab-live-status${!engineEnabled ? ' is-paused' : searching ? ' is-analyzing' : ' is-ready'}`}
                  aria-live="polite"
                >
                  <span className="ab-live-dot" aria-hidden="true" />
                  <span>{!engineEnabled ? 'Paused' : searching ? 'Analyzing…' : 'Ready'}</span>
                </span>
                <button
                  type="button"
                  className={`ab-engine-toggle${engineEnabled ? ' is-on' : ''}`}
                  data-testid="ab-engine-toggle"
                  aria-pressed={engineEnabled}
                  onClick={() => setEngineEnabled((v) => !v)}
                >
                  <Power size={13} aria-hidden="true" />
                  <span>{engineEnabled ? 'Engine on' : 'Engine off'}</span>
                </button>
              </div>
            </div>

            <div className="ab-controls-row">
              <label className="ab-select-field">
                <span>Depth</span>
                <select
                  aria-label="Engine search depth"
                  value={targetDepth}
                  onChange={(e) => setTargetDepth(Number(e.target.value))}
                >
                  {DEPTH_OPTIONS.map((d) => <option key={d} value={d}>Depth {d}</option>)}
                </select>
              </label>

              <label className="ab-select-field">
                <span>Rating</span>
                <select
                  data-testid="ab-rating-select"
                  aria-label="Player rating for adaptive classification"
                  value={playerElo}
                  onChange={(e) => setPlayerElo(e.target.value)}
                >
                  {RATING_PRESETS.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
              </label>
            </div>
          </header>

          <div className="ab-panel-scroll">
            {/* TOP 3 ENGINE LINES */}
            <section className="ab-section ab-section-lines" data-testid="analysis-top-lines" aria-label="Top 3 engine lines">
              <div className="ab-section-head">
                <h2>Top 3 engine lines</h2>
                <span className="ab-section-meta" data-testid="ab-depth-meta">
                  {!engineEnabled
                    ? 'Paused'
                    : searching
                      ? <>
                          <Loader2 size={12} className="gr-spin" aria-hidden="true" />
                          <span>Depth {searchDepth}/{targetDepth} · 3 lines</span>
                        </>
                      : `Stockfish · Depth ${searchDepth || currentEval?.depth || targetDepth} · ${topLines.length} lines`}
                </span>
              </div>

              {engineError && <p className="ab-inline-error" role="alert">{engineError}</p>}

              {!engineEnabled && topLines.length === 0 && (
                <p className="ab-empty-note">Turn the engine on to calculate the top 3 lines for this position.</p>
              )}

              {engineEnabled && topLines.length === 0 && searching && (
                <div className="ab-lines-loading" role="status">
                  <Loader2 size={15} className="gr-spin" aria-hidden="true" />
                  <span>Calculating top 3 Stockfish lines…</span>
                </div>
              )}

              {gameOverStatus && (
                <p className="ab-empty-note">{gameOverStatus} — no further legal continuations.</p>
              )}

              {topLines.length > 0 && (
                <div className="ab-lines-list" role="list">
                  {topLines.map((line) => {
                    const isLineLocked = lockedPreview?.lineRank === line.rank;
                    const scoreClass = line.rawCp > 60 ? 'is-white' : line.rawCp < -60 ? 'is-black' : 'is-even';
                    return (
                      <div
                        key={`${line.rank}-${line.bestMoveUci}`}
                        className={`ab-line-row${isLineLocked ? ' is-preview-active' : ''}`}
                        role="listitem"
                        data-testid={`ab-engine-line-${line.rank}`}
                      >
                        <div className="ab-line-top">
                          <span className="ab-line-rank">#{line.rank}</span>
                          <span className={`ab-line-score ${scoreClass}`}>{line.score}</span>
                          <div className="ab-line-actions">
                            <button
                              type="button"
                              className={`ab-line-btn${isLineLocked ? ' is-active' : ''}`}
                              data-testid={`ab-preview-line-${line.rank}`}
                              aria-pressed={isLineLocked}
                              onClick={() => {
                                setHoverPreview(null);
                                setLockedPreview((cur) => (cur?.lineRank === line.rank ? null : { lineRank: line.rank, stepIndex: 0 }));
                              }}
                              title={`Preview Line #${line.rank} on the board`}
                            >
                              <Eye size={12} aria-hidden="true" />
                              <span>{isLineLocked ? 'Previewing' : 'Preview'}</span>
                            </button>
                            <button
                              type="button"
                              className="ab-line-btn is-play"
                              data-testid={`ab-play-line-${line.rank}`}
                              onClick={() => playLineSteps(line, 0)}
                              title={`Play ${line.bestMoveSan} on the board`}
                            >
                              <Play size={11} aria-hidden="true" />
                              <span>Play {line.bestMoveSan}</span>
                            </button>
                          </div>
                        </div>

                        <div
                          className="ab-line-moves"
                          aria-label={`Line ${line.rank} continuation`}
                          onMouseLeave={() => setHoverPreview(null)}
                        >
                          {line.steps.map((step) => {
                            const isHovered = hoverPreview?.lineRank === line.rank && hoverPreview?.stepIndex === step.index;
                            const isLockedStep = lockedPreview?.lineRank === line.rank && lockedPreview?.stepIndex === step.index;
                            return (
                              <button
                                key={`${line.rank}-${step.index}-${step.uci}`}
                                type="button"
                                className={`ab-pv-step${isLockedStep ? ' is-locked' : isHovered ? ' is-hovered' : ''}`}
                                data-testid={`ab-pv-step-${line.rank}-${step.index}`}
                                onMouseEnter={() => setHoverPreview({ lineRank: line.rank, stepIndex: step.index })}
                                onFocus={() => setHoverPreview({ lineRank: line.rank, stepIndex: step.index })}
                                onBlur={() => setHoverPreview(null)}
                                onClick={() => {
                                  setHoverPreview(null);
                                  setLockedPreview({ lineRank: line.rank, stepIndex: step.index });
                                }}
                                title="Hover to preview on board · Click to lock preview"
                              >
                                {step.prefix && <span className="ab-pv-num">{step.prefix}</span>}
                                <span>{step.san}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* LIVE MOVE CLASSIFIER VERDICT */}
            <section className="ab-section ab-section-classifier" data-testid="analysis-move-classifier" aria-label="Move classifier">
              <div className="ab-section-head">
                <h2>Move classifier</h2>
                <span className="ab-section-meta">
                  {playerElo ? `Rating-adaptive · ${playerElo} Elo` : 'Rating-adaptive'}
                </span>
              </div>

              {!activeClassifiedMove ? (
                <div className="ab-verdict-empty" data-testid="ab-verdict-empty">
                  <p>Play any move on the board or click <strong>Play</strong> on a top line above to classify it live.</p>
                </div>
              ) : !activeClassifiedMove.classification ? (
                <div className="ab-verdict-card is-pending" data-testid="ab-verdict-pending" role="status">
                  <Loader2 size={16} className="gr-spin" aria-hidden="true" />
                  <div>
                    <strong>{activeClassifiedMove.moveNumber}{activeClassifiedMove.color === 'w' ? '.' : '…'} {activeClassifiedMove.san}</strong>
                    <p>Classifying move with Stockfish…</p>
                  </div>
                </div>
              ) : (
                <div
                  className={`ab-verdict-card is-${activeClassifiedMove.classification.type}`}
                  data-testid="ab-verdict-card"
                  data-classification={activeClassifiedMove.classification.type}
                >
                  <span className={`quality-badge is-large ${activeClassifiedMove.classification.type}`} aria-hidden="true">
                    <MoveQualityIcon type={activeClassifiedMove.classification.type} size={15} strokeWidth={2.8} />
                  </span>
                  <div className="ab-verdict-body">
                    <div className="ab-verdict-title-row">
                      <strong>
                        {activeClassifiedMove.moveNumber}{activeClassifiedMove.color === 'w' ? '.' : '…'} {activeClassifiedMove.san}
                      </strong>
                      <span className={`ab-verdict-label is-${activeClassifiedMove.classification.type}`}>
                        {activeClassifiedMove.classification.label}
                      </span>
                      {activeBeforeDesc && activeAfterDesc && (
                        <span className="ab-verdict-swing">
                          {activeBeforeDesc.label} → {activeAfterDesc.label}
                        </span>
                      )}
                    </div>
                    <p className="ab-verdict-sub">
                      {activeClassifiedMove.classification.bestMoveSan && activeClassifiedMove.classification.bestMoveSan !== activeClassifiedMove.san
                        ? `Best move was ${activeClassifiedMove.classification.bestMoveSan}`
                        : 'Matches the top engine choice'}
                      {qualitySummaryLabel(activeClassifiedMove.classification)
                        ? ` · ${qualitySummaryLabel(activeClassifiedMove.classification)}`
                        : ''}
                    </p>
                  </div>
                </div>
              )}

              {/* CLASSIFIED MOVE LIST */}
              <div className="ab-moves-wrap">
                <div className="ab-moves-head">
                  <span>Move history</span>
                  <span className="ab-section-meta">
                    {classifiedMoves.length === 0
                      ? '0 plies'
                      : `${classifiedMoves.length} pl${classifiedMoves.length === 1 ? 'y' : 'ies'} · ${summary.classified} classified`}
                  </span>
                </div>

                <div className="ab-move-list" ref={moveListRef} data-testid="ab-move-list" role="list">
                  {moveRows.length === 0 ? (
                    <p className="ab-empty-note">No moves played yet. Drag a piece, click a legal move, or try a preset position.</p>
                  ) : (
                    moveRows.map((row) => (
                      <div className="ab-move-row" key={`ab-row-${row.number}-${row.white?.index ?? row.black?.index}`} role="listitem">
                        <span className="ab-move-num" aria-hidden="true">{row.number}.</span>
                        {[row.white, row.black].map((entry, slot) => {
                          if (!entry) return <span key={`empty-${slot}`} className="ab-move-empty" aria-hidden="true" />;
                          const type = entry.move.classification?.type;
                          const presentation = type ? MOVE_QUALITY_PRESENTATION[type] : null;
                          const isActive = entry.index === currentPly;
                          return (
                            <button
                              key={entry.move.id}
                              type="button"
                              data-ply={entry.index}
                              data-testid="ab-move-item"
                              data-classification={type || 'pending'}
                              className={`ab-move-cell${isActive ? ' is-active' : ''}`}
                              aria-current={isActive ? 'true' : undefined}
                              onClick={() => jumpToPly(entry.index)}
                            >
                              <span className="ab-move-san">{entry.move.san}</span>
                              {type ? (
                                <span
                                  className={`ab-move-badge ${type}`}
                                  title={presentation?.label || type}
                                  aria-label={presentation?.label || type}
                                >
                                  <MoveQualityIcon type={type} size={11} strokeWidth={2.8} />
                                </span>
                              ) : (
                                <span className="ab-move-pending" aria-hidden="true">…</span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    ))
                  )}
                </div>

                {summary.classified > 0 && (
                  <div className="ab-summary-strip" data-testid="ab-classification-summary" aria-label="Classification counts">
                    {Object.entries(summary.counts).map(([type, count], idx) => (
                      <span key={type} className="ab-summary-item">
                        {idx > 0 && <span className="ab-meta-sep" aria-hidden="true">·</span>}
                        <span className={`ab-summary-type is-${type}`}>
                          {MOVE_QUALITY_PRESENTATION[type]?.label || type}
                        </span>
                        <strong className="ab-summary-count">{count}</strong>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </section>
          </div>
        </aside>
      </div>

      {/* Mobile slide-up Engine & Classifier Settings Sheet (portaled to escape page stacking contexts) */}
      {mobileSettingsOpen && typeof document !== 'undefined' && createPortal(
        <div
          ref={mobileBackdropRef}
          className="occ-mobile-sheet-backdrop ab-settings-sheet-backdrop"
          data-testid="ab-mobile-settings-sheet"
          onClick={() => setMobileSettingsOpen(false)}
        >
          <div
            ref={mobileSheetRef}
            className="occ-mobile-sheet ab-settings-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Analysis settings"
            onClick={(event) => event.stopPropagation()}
            {...mobileSheetGestures}
          >
            <div className="occ-mobile-sheet-handle" aria-hidden="true" />
            <div className="occ-mobile-sheet-head">
              <div>
                <h2>Analysis settings</h2>
                <span className="occ-mobile-sheet-meta">
                  {!engineEnabled ? 'Engine paused' : searching ? `Analyzing depth ${searchDepth}/${targetDepth}` : `Stockfish · Depth ${searchDepth || targetDepth}`}
                </span>
              </div>
              <button
                type="button"
                className="occ-mobile-sheet-close"
                aria-label="Close settings"
                onClick={() => setMobileSettingsOpen(false)}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            <div className="ab-sheet-body">
              <div className="ab-sheet-row">
                <span>Stockfish engine</span>
                <button
                  type="button"
                  className={`ab-engine-toggle${engineEnabled ? ' is-on' : ''}`}
                  aria-pressed={engineEnabled}
                  onClick={() => setEngineEnabled((v) => !v)}
                >
                  <Power size={14} aria-hidden="true" />
                  <span>{engineEnabled ? 'Engine on' : 'Engine off'}</span>
                </button>
              </div>

              <div className="ab-sheet-controls">
                <label className="ab-select-field">
                  <span>Search depth</span>
                  <select
                    aria-label="Mobile engine search depth"
                    value={targetDepth}
                    onChange={(e) => setTargetDepth(Number(e.target.value))}
                  >
                    {DEPTH_OPTIONS.map((d) => <option key={d} value={d}>Depth {d}</option>)}
                  </select>
                </label>

                <label className="ab-select-field">
                  <span>Rating-adaptive Elo</span>
                  <select
                    aria-label="Mobile player rating"
                    value={playerElo}
                    onChange={(e) => setPlayerElo(e.target.value)}
                  >
                    {RATING_PRESETS.map((opt) => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="ab-sheet-actions">
                <button
                  type="button"
                  className="occ-mobile-quick-btn"
                  onClick={() => { handleCopyFen(); setMobileSettingsOpen(false); }}
                >
                  {copiedFen ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
                  <span>{copiedFen ? 'FEN copied' : 'Copy FEN'}</span>
                </button>
                <button
                  type="button"
                  className="occ-mobile-quick-btn"
                  onClick={() => { loadPosition(START_FEN, [], -1); setMobileSettingsOpen(false); }}
                >
                  <RotateCcw size={15} aria-hidden="true" />
                  <span>Reset board</span>
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.querySelector('.app-shell.occ') || document.body
      )}
    </div>
  );
}
