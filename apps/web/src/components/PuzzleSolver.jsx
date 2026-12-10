import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { ArrowRight, BarChart3, Eye, Lightbulb, RotateCcw } from 'lucide-react';
import { Board } from './Board.jsx';
import { analyzePosition } from '../api/client.js';
import { solutionLineForPuzzle } from '../state/training.js';
import { playPuzzleResultFeedback } from '../utils/audio.js';
import { sanForUci } from '../utils/chess.js';
import {
  describePuzzleCorrectStep,
  describePuzzleOpeningCue,
  describePuzzleSolutionSummary,
  describePuzzleWrongMove
} from '../utils/puzzle-coach.js';

const OPPONENT_REPLY_DELAY = 450;
const SOLUTION_PLAYBACK_DELAY = 420;
const PIECE_NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

function formatDuration(seconds) {
  const safe = Math.max(0, Math.round(Number(seconds) || 0));
  const minutes = Math.floor(safe / 60);
  return `${minutes}:${String(safe % 60).padStart(2, '0')}`;
}

function moveUci(move) {
  return `${move.from}${move.to}${move.promotion || ''}`.toLowerCase();
}

function safeSan(fen, uci) {
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(String(uci || ''))) return null;
  try { return sanForUci(fen, uci); } catch (_error) { return null; }
}

function sideName(color) {
  return color === 'b' ? 'Black' : 'White';
}

function PuzzleClock({ startedAtRef, result }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (result) return undefined;
    const timer = window.setInterval(() => {
      const next = Math.max(0, Math.floor((Date.now() - startedAtRef.current) / 1000));
      setElapsed((prev) => (prev === next ? prev : next));
    }, 500);
    return () => window.clearInterval(timer);
  }, [result, startedAtRef]);
  return (
    <span className="puzzle-sequence-clock" data-testid="puzzle-clock">
      {result ? formatDuration(result.seconds) : formatDuration(elapsed)}
    </span>
  );
}

export function PuzzleSolver({
  puzzle, mode, index, total, cycle, ratingBefore = 1500, autoAdvanceOnSolve = false,
  onResult, onComplete, onNext, onAnalysePuzzle
}) {
  const line = useMemo(() => solutionLineForPuzzle(puzzle), [puzzle]);
  const initialFen = puzzle?.prevFen;
  const playerColor = line[0]?.color || puzzle?.color || 'w';
  const [fen, setFen] = useState(initialFen);
  const [stepIndex, setStepIndex] = useState(0);
  const [status, setStatus] = useState('solving');
  const [timelineMove, setTimelineMove] = useState(null);
  const [playedSan, setPlayedSan] = useState([]);
  const [hintLevel, setHintLevel] = useState(0);
  const [hintsUsed, setHintsUsed] = useState(0);
  const [engineHint, setEngineHint] = useState(null);
  const [hintLoading, setHintLoading] = useState(false);
  const [wrong, setWrong] = useState(null);
  const [lastStepCoach, setLastStepCoach] = useState(null);
  const [refutation, setRefutation] = useState(null);
  const [refutationLoading, setRefutationLoading] = useState(false);
  const [refutationError, setRefutationError] = useState('');
  const [resetKey, setResetKey] = useState(0);
  const [result, setResult] = useState(null);

  const startedAtRef = useRef(Date.now());
  const finishedRef = useRef(false);
  const playedRef = useRef([]);
  const hintsUsedRef = useRef(0);
  const wrongControllerRef = useRef(null);
  const hintControllerRef = useRef(null);
  const focusRafRef = useRef(null);
  const resultRef = useRef(null);
  const finishRef = useRef(null);
  const hintActionRef = useRef(null);
  const onResultRef = useRef(onResult);
  const onCompleteRef = useRef(onComplete);
  const onNextRef = useRef(onNext);
  const onAnalysePuzzleRef = useRef(onAnalysePuzzle);
  const autoAdvanceTimerRef = useRef(null);
  const autoAdvanceRef = useRef(autoAdvanceOnSolve);
  autoAdvanceRef.current = autoAdvanceOnSolve;
  onResultRef.current = onResult;
  onCompleteRef.current = onComplete;
  onNextRef.current = onNext;
  onAnalysePuzzleRef.current = onAnalysePuzzle;

  const expected = status === 'solving' && stepIndex < line.length ? line[stepIndex] : null;
  const awaitingOpponent = Boolean(expected && expected.color !== playerColor);
  const playerTurn = Boolean(expected && expected.color === playerColor);
  const activeHint = expected || engineHint;
  const hintFrom = hintLevel >= 1 ? activeHint?.from : null;
  const hintTo = hintLevel >= 2 ? activeHint?.to : null;

  const appendPlayed = useCallback((entry) => {
    playedRef.current = [...playedRef.current, { san: entry.san, uci: entry.uci, color: entry.color }];
    setPlayedSan(playedRef.current.map((move) => move.san));
  }, []);

  const finish = (solved, reason) => {
    if (finishedRef.current || !line.length) return;
    finishedRef.current = true;
    const seconds = Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000));
    const ratingChange = Number(onResultRef.current?.(solved, seconds)) || 0;
    playPuzzleResultFeedback(solved);
    const summary = describePuzzleSolutionSummary({ puzzle, line, solved, reason });
    const record = {
      id: `${puzzle.puzzleKey}-${Date.now().toString(36)}`,
      puzzleKey: puzzle.puzzleKey,
      title: `Puzzle ${puzzle.sourceId || puzzle.puzzleKey}`,
      source: puzzle.source || 'Puzzle',
      sourceId: puzzle.sourceId || puzzle.puzzleKey,
      sourceKey: puzzle.sourceKey || puzzle.puzzleKey,
      themes: puzzle.themes || [],
      rating: puzzle.rating || null,
      mode,
      index,
      total,
      cycle,
      prevFen: initialFen,
      orientation: playerColor,
      solution: Array.isArray(puzzle.solution) && puzzle.solution.length ? puzzle.solution : line.map((move) => move.uci),
      solutionLine: line,
      solutionSan: line.map((move) => move.san),
      playedLine: playedRef.current,
      coachSummary: summary,
      solved,
      reason,
      hintsUsed: hintsUsedRef.current,
      seconds,
      ratingBefore: Number(ratingBefore) || 0,
      ratingChange,
      ratingAfter: (Number(ratingBefore) || 0) + ratingChange,
      completedAt: new Date().toISOString()
    };
    setStatus(solved ? 'solved' : 'failed');
    setResult(record);
    onCompleteRef.current?.(record);
    if (solved && autoAdvanceRef.current) {
      if (autoAdvanceTimerRef.current) window.clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = window.setTimeout(() => {
        autoAdvanceTimerRef.current = null;
        onNextRef.current?.();
      }, 420);
      return;
    }
    if (focusRafRef.current) window.cancelAnimationFrame(focusRafRef.current);
    focusRafRef.current = window.requestAnimationFrame(() => {
      focusRafRef.current = null;
      resultRef.current?.focus();
    });
  };
  finishRef.current = finish;

  useEffect(() => {
    if (status !== 'solving' || stepIndex < line.length) return undefined;
    if (!line.length) return undefined;
    const timer = window.setTimeout(() => finishRef.current(true, 'line-complete'), 220);
    return () => window.clearTimeout(timer);
  }, [status, stepIndex, line.length]);

  useEffect(() => {
    if (!awaitingOpponent) return undefined;
    const step = line[stepIndex];
    const timer = window.setTimeout(() => {
      appendPlayed(step);
      setFen(step.fenAfter);
      setTimelineMove({ id: `opponent-${stepIndex}-${step.uci}`, from: step.from, to: step.to });
      setStepIndex((value) => value + 1);
    }, OPPONENT_REPLY_DELAY);
    return () => window.clearTimeout(timer);
  }, [appendPlayed, awaitingOpponent, line, stepIndex]);

  useEffect(() => {
    if (status !== 'showing' || stepIndex >= line.length) return undefined;
    const step = line[stepIndex];
    const timer = window.setTimeout(() => {
      appendPlayed(step);
      setFen(step.fenAfter);
      setTimelineMove({ id: `solution-${stepIndex}-${step.uci}`, from: step.from, to: step.to });
      setStepIndex((value) => value + 1);
    }, SOLUTION_PLAYBACK_DELAY);
    return () => window.clearTimeout(timer);
  }, [appendPlayed, line, status, stepIndex]);

  useEffect(() => {
    if (status !== 'showing' || stepIndex < line.length || !line.length) return undefined;
    const timer = window.setTimeout(() => finishRef.current(false, 'solution-shown'), 320);
    return () => window.clearTimeout(timer);
  }, [status, stepIndex, line.length]);

  useEffect(() => () => {
    wrongControllerRef.current?.abort();
    hintControllerRef.current?.abort();
    if (autoAdvanceTimerRef.current) {
      window.clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
    if (focusRafRef.current) {
      window.cancelAnimationFrame(focusRafRef.current);
      focusRafRef.current = null;
    }
  }, []);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [puzzle.puzzleKey, resetKey]);

  const explainWrongMove = async (move, nextFen) => {
    wrongControllerRef.current?.abort();
    const controller = new AbortController();
    wrongControllerRef.current = controller;
    setRefutation(null);
    setRefutationError('');
    setRefutationLoading(true);
    try {
      const data = await analyzePosition(nextFen, { depth: 14, signal: controller.signal });
      if (controller.signal.aborted) return;
      const uci = String(data?.bestMoveUci || '');
      setRefutation({
        bestMoveUci: uci,
        san: safeSan(nextFen, uci),
        score: data?.score || null
      });
    } catch (error) {
      if (!controller.signal.aborted) setRefutationError(error.message || 'The local engine could not check this move.');
    } finally {
      if (!controller.signal.aborted) setRefutationLoading(false);
    }
  };

  const handlePlayerMove = (move, nextFen) => {
    if (status !== 'solving' || !expected || expected.color !== playerColor) return;
    const uci = moveUci(move);
    const matches = uci === String(expected.uci).toLowerCase();
    let checkmate = false;
    try { checkmate = new Chess(nextFen).isCheckmate(); } catch (_error) { /* Invalid positions are left for the board to reject. */ }

    // Lichess policy: every recorded non-mate player move is an only move, but
    // any checkmate is accepted. Multiple mate-in-one solutions therefore all
    // solve the puzzle, while a merely winning alternative remains a miss.
    if (!matches && !checkmate) {
      setStatus('wrong');
      setWrong({ san: move.san, uci, from: move.from, to: move.to, color: move.color, prevFen: fen, fenAfter: nextFen });
      setLastStepCoach(null);
      setFen(nextFen);
      setTimelineMove({ id: `wrong-${Date.now()}`, from: move.from, to: move.to });
      setHintLevel(0);
      setEngineHint(null);
      explainWrongMove(move, nextFen);
      return;
    }

    const stepCoach = describePuzzleCorrectStep({
      prevFen: fen,
      fenAfter: nextFen,
      move: { ...move, uci },
      puzzle,
      stepIndex,
      totalSteps: line.length
    });
    setLastStepCoach(stepCoach);
    appendPlayed({ san: move.san, uci, color: move.color });
    setFen(nextFen);
    setTimelineMove({ id: `played-${stepIndex}-${uci}`, from: move.from, to: move.to });
    setHintLevel(0);
    setEngineHint(null);
    if (checkmate) {
      finish(true, matches ? 'checkmate' : 'alternate-mate');
      return;
    }
    setStepIndex((value) => value + 1);
  };

  const retry = () => {
    wrongControllerRef.current?.abort();
    hintControllerRef.current?.abort();
    finishedRef.current = false;
    playedRef.current = [];
    setPlayedSan([]);
    setFen(initialFen);
    setStepIndex(0);
    setStatus('solving');
    setTimelineMove(null);
    setWrong(null);
    setLastStepCoach(null);
    setRefutation(null);
    setRefutationError('');
    setRefutationLoading(false);
    setHintLevel(0);
    setEngineHint(null);
    setResult(null);
    setResetKey((value) => value + 1);
  };

  const showSolution = () => {
    wrongControllerRef.current?.abort();
    hintControllerRef.current?.abort();
    finishedRef.current = false;
    playedRef.current = [];
    setPlayedSan([]);
    setFen(initialFen);
    setStepIndex(0);
    setStatus('showing');
    setTimelineMove(null);
    setWrong(null);
    setLastStepCoach(null);
    setRefutation(null);
    setRefutationError('');
    setRefutationLoading(false);
    setHintLevel(0);
    setEngineHint(null);
    setResetKey((value) => value + 1);
  };

  const requestHint = async () => {
    if (status !== 'solving' || !playerTurn || hintLoading || hintLevel >= 2) return;
    if (hintLevel === 0) {
      if (expected) {
        setHintLevel(1);
        hintsUsedRef.current += 1;
        setHintsUsed(hintsUsedRef.current);
        return;
      }
      hintControllerRef.current?.abort();
      const controller = new AbortController();
      hintControllerRef.current = controller;
      setHintLoading(true);
      try {
        const data = await analyzePosition(fen, { depth: 12, signal: controller.signal });
        if (controller.signal.aborted) return;
        const uci = String(data?.bestMoveUci || '');
        if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/i.test(uci)) throw new Error('The engine returned no move.');
        setEngineHint({ from: uci.slice(0, 2), to: uci.slice(2, 4), uci });
        setHintLevel(1);
        hintsUsedRef.current += 1;
        setHintsUsed(hintsUsedRef.current);
      } catch (error) {
        if (!controller.signal.aborted && error?.name !== 'AbortError') {
          setRefutationError('Hints are unavailable because this position has no stored solution and the local engine is offline.');
        }
      } finally {
        if (hintControllerRef.current === controller) hintControllerRef.current = null;
        if (!controller.signal.aborted) setHintLoading(false);
      }
      return;
    }
    if (hintLevel === 1 && activeHint) {
      setHintLevel(2);
      hintsUsedRef.current += 1;
      setHintsUsed(hintsUsedRef.current);
    }
  };
  hintActionRef.current = requestHint;

  const nextPuzzle = () => onNextRef.current?.();
  const analysePuzzle = () => { if (result) onAnalysePuzzleRef.current?.(result); };
  const keyActionsRef = useRef({ result: null, playerTurn: false, analysePuzzle, nextPuzzle, retry });
  keyActionsRef.current = { result, playerTurn, analysePuzzle, nextPuzzle, retry };

  useEffect(() => {
    const onKeyDown = (event) => {
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return;
      if (document.querySelector('.occ-palette, .ai-onboarding-backdrop, [role="dialog"]')) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const key = event.key.toLowerCase();
      const { result: activeResult, playerTurn: isPlayerTurn, analysePuzzle: doAnalyse, nextPuzzle: doNext, retry: doRetry } = keyActionsRef.current;
      if (activeResult) {
        if (key === 'a') { event.preventDefault(); doAnalyse(); }
        else if (key === 'n') { event.preventDefault(); doNext(); }
        else if (key === 'r') { event.preventDefault(); doRetry(); }
        return;
      }
      if (key === 'h' && isPlayerTurn) { event.preventDefault(); hintActionRef.current?.(); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const openingCue = useMemo(() => describePuzzleOpeningCue({
    puzzle,
    fen,
    playerColor,
    stepIndex,
    totalSteps: line.length
  }), [puzzle, fen, playerColor, stepIndex, line.length]);

  const wrongCoach = useMemo(() => (
    wrong
      ? describePuzzleWrongMove({
        prevFen: wrong.prevFen,
        fenAfter: wrong.fenAfter,
        move: wrong,
        refutation,
        refutationLoading
      })
      : null
  ), [wrong, refutation, refutationLoading]);

  const resultCoach = useMemo(() => (
    result?.coachSummary || (result ? describePuzzleSolutionSummary({ puzzle, line, solved: result.solved, reason: result.reason }) : null)
  ), [result, puzzle, line]);

  if (!line.length) {
    return <section className="panel puzzle-session" data-testid="puzzle-solver">
      <div className="error" role="alert">This position has no stored solution line, so it cannot be graded. Load a fresh puzzle set.</div>
    </section>;
  }

  const activePiece = hintFrom ? (() => { try { return new Chess(fen).get(hintFrom); } catch (_error) { return null; } })() : null;
  const hintMessage = hintLevel >= 2 && activeHint
    ? `Hint 2 · target square: ${activeHint.to}. Play the piece from ${activeHint.from} to ${activeHint.to}.`
    : hintLevel >= 1 && hintFrom
      ? `Hint 1 · ${activePiece ? `${PIECE_NAMES[activePiece.type]} on ${hintFrom}` : `piece on ${hintFrom}`}. Use the Hint button again for its target square.`
      : '';
  const wrongExplanation = wrongCoach
    ? `${wrongCoach.headline} ${wrongCoach.detail}`.trim()
    : refutationLoading
      ? 'Checking what that move allows with the local engine…'
      : refutationError
        ? 'The local engine could not verify a refutation, but this move leaves the stored winning line.'
        : 'That move leaves the forcing line and gives the opponent a stronger reply.';
  const turnText = wrong
    ? 'Not the solution — choose Retry or Show solution'
    : status === 'showing'
      ? 'Showing the stored solution…'
      : awaitingOpponent
        ? 'Correct — opponent is replying…'
        : playerTurn ? `${sideName(playerColor)} to move` : 'Position complete';

  const wrongReviewFeedback = useMemo(
    () => (wrong ? { from: wrong.from, to: wrong.to, type: 'blunder', label: 'Wrong move' } : undefined),
    [wrong]
  );

  const activeCoachHeadline = wrong
    ? wrongCoach?.headline || `${wrong.san} misses the forcing line.`
    : awaitingOpponent && lastStepCoach?.headline
      ? lastStepCoach.headline
      : status === 'showing'
        ? 'Playing through the forced solution sequence step by step.'
        : stepIndex > 0 && lastStepCoach?.headline
          ? lastStepCoach.headline
          : openingCue.headline;

  const activeCoachDetail = wrong
    ? wrongCoach?.detail || ''
    : awaitingOpponent
      ? lastStepCoach?.detail || 'Opponent is forced to respond — watch the reply.'
      : status === 'showing'
        ? 'Notice how each forcing move limits your opponent’s legal replies.'
        : openingCue.detail;

  return <section className="panel puzzle-session puzzle-sequence" data-testid="puzzle-solver" data-puzzle-key={puzzle.puzzleKey}>
    <div className="puzzle-session-head">
      <div>
        <span className="eyebrow">{mode === 'woodpecker' ? `Woodpecker · Cycle ${cycle}/5` : mode === 'training' ? 'Your game · Critical position' : 'Lichess · Puzzle training'}</span>
        <h3>{mode === 'training' ? `${puzzle.moveNumber}${puzzle.color === 'w' ? '.' : '...'} ${puzzle.san}` : `Position ${index + 1} of ${total}`}</h3>
      </div>
      <span className={`label ${status === 'wrong' || status === 'failed' ? 'blunder' : 'tactic'}`}>{status === 'solved' ? 'solved' : status === 'failed' ? 'failed' : openingCue.badge || 'tactic'}</span>
    </div>
    <div className={`training-meta${wrong ? ' is-wrong' : awaitingOpponent ? ' is-good' : ''}`}>
      <div className="puzzle-turn-lead">
        <span className={`puzzle-turn-emblem is-${playerColor}${wrong ? ' is-wrong' : awaitingOpponent ? ' is-good' : ''}`} aria-hidden="true">
          {wrong ? '!' : awaitingOpponent ? '✓' : playerColor === 'b' ? '♚' : '♔'}
        </span>
        <div className="puzzle-turn-copy">
          <strong className="puzzle-turn-title">
            {wrong
              ? 'Not quite'
              : status === 'showing'
                ? 'Showing solution'
                : awaitingOpponent
                  ? 'Correct move'
                  : 'Your turn'}
          </strong>
          <span className="puzzle-turn-sub">
            {wrong
              ? activeCoachHeadline
              : status === 'showing'
                ? 'Playing out the winning continuation…'
                : awaitingOpponent
                  ? activeCoachHeadline
                  : activeCoachHeadline}
          </span>
          <span className="puzzle-turn-desktop-label">{turnText}</span>
        </div>
      </div>
      <PuzzleClock startedAtRef={startedAtRef} result={result} />
    </div>

    {result && <section className="puzzle-result" data-testid="puzzle-result" tabIndex={-1} ref={resultRef} aria-live="polite">
      <span className="eyebrow">Puzzle complete · Coach breakdown</span>
      <h2>{result.solved ? 'Solved.' : 'Not solved.'}</h2>
      <div className="puzzle-result-coach" data-testid="puzzle-coach-summary">
        <strong>{resultCoach?.headline || (result.solved ? 'You found the full solution line.' : 'The solution has been shown.')}</strong>
        {resultCoach?.detail && <p>{resultCoach.detail}</p>}
      </div>
      <div className="puzzle-result-metrics">
        <div><span>Hints used</span><strong data-testid="result-hints">{result.hintsUsed}</strong></div>
        <div><span>Time</span><strong data-testid="result-time">{formatDuration(result.seconds)}</strong></div>
        <div><span>Rating</span><strong data-testid="result-rating">{result.ratingChange > 0 ? `+${result.ratingChange} → ${result.ratingAfter}` : `No change · ${result.ratingAfter}`}</strong></div>
      </div>
      <div className="puzzle-result-solution"><span>Solution</span><strong>{result.solutionSan.join(' · ')}</strong></div>
      {result.playedLine.length > 0 && <div className="puzzle-result-played"><span>Your line</span><strong>{result.playedLine.map((move) => move.san).join(' · ')}</strong></div>}
      <div className="puzzle-result-actions">
        <button type="button" className="primary" data-testid="puzzle-analyse" onClick={analysePuzzle} aria-keyshortcuts="A"><BarChart3 size={15} /> Analyse this position <kbd>A</kbd></button>
        <button type="button" className="secondary" data-testid="puzzle-next" onClick={nextPuzzle} aria-keyshortcuts="N"><ArrowRight size={15} /> Next puzzle <kbd>N</kbd></button>
        <button type="button" className="ghost" data-testid="puzzle-retry" onClick={retry} aria-keyshortcuts="R"><RotateCcw size={15} /> Retry <kbd>R</kbd></button>
      </div>
      <small className="puzzle-result-saved">Saved to your puzzle reviews · Analysis opens the Analysis tab and queues the next puzzle.</small>
    </section>}
    <div className="puzzle-content" hidden={Boolean(result)} aria-hidden={result ? 'true' : undefined}>
      <div className="training-board">
        <Board
          fen={fen}
          resetKey={resetKey}
          orientation={playerColor}
          timelineMove={timelineMove}
          selected={hintFrom || undefined}
          bestMove={hintTo ? activeHint.uci : undefined}
          reviewFeedback={wrongReviewFeedback}
          onMove={playerTurn && !wrong && status === 'solving' ? handlePlayerMove : undefined}
        />
        <div className="puzzle-sequence-progress" aria-label="Moves played in this puzzle">
          <span className="eyebrow">Line {Math.min(stepIndex, line.length)} / {line.length}</span>
          <div className="puzzle-line-chips">{playedSan.length ? playedSan.map((san, moveIndex) => <span key={`${moveIndex}-${san}`}>{san}</span>) : <small>No moves yet</small>}</div>
        </div>
      </div>
      <aside className="puzzle-coach" data-testid="puzzle-coach-comment">
        <span className="eyebrow">{awaitingOpponent ? 'Coach · Opponent reply' : `Coach · ${openingCue.badge || `${sideName(playerColor)} to move`}`}</span>
        <p role="status" data-testid="puzzle-status" className="puzzle-coach-headline">
          <strong>{activeCoachHeadline}</strong>
          {activeCoachDetail && <span className="puzzle-coach-detail"> {activeCoachDetail}</span>}
        </p>

        {!result && hintMessage && status === 'solving' && !wrong && <div className="puzzle-hint" data-testid="puzzle-hint-text">{hintMessage}</div>}

        {wrong && <div className="puzzle-wrong" data-testid="puzzle-wrong" role="alert">
          <strong>{wrong.san} is not the solution.</strong>
          <p data-testid="wrong-refutation">{wrongExplanation}</p>
          <div className="button-row">
            <button type="button" className="primary compact" data-testid="puzzle-wrong-retry" onClick={retry}>Retry position</button>
            <button type="button" className="secondary compact" data-testid="puzzle-show-solution" onClick={showSolution}><Eye size={14} /> Show solution</button>
          </div>
        </div>}

        {!wrong && status !== 'showing' && <div className="button-row puzzle-hint-actions">
          <button type="button" className="secondary compact" data-testid="puzzle-hint" disabled={!playerTurn || hintLoading || hintLevel >= 2} onClick={requestHint} aria-keyshortcuts="H">
            <Lightbulb size={14} /> {hintLoading ? 'Finding a hint…' : hintLevel === 0 ? 'Hint: show piece' : hintLevel === 1 ? 'Hint: show target' : 'Hint shown'} {hintLevel < 2 && <kbd>H</kbd>}
          </button>
          <button type="button" className="ghost compact puzzle-mobile-reveal-btn" disabled={!playerTurn} onClick={showSolution}>
            <Eye size={14} aria-hidden="true" /> Solution
          </button>
          <span className="puzzle-hint-count" data-testid="puzzle-hint-count">{hintsUsed} hint{hintsUsed === 1 ? '' : 's'} used</span>
        </div>}

        {status === 'showing' && <div className="puzzle-solution-playing" role="status"><Eye size={15} /> Showing the complete solution…</div>}
        {(refutationError && !wrong) && <div className="error" role="status">{refutationError}</div>}
      </aside>
    </div>

    <div className="puzzle-source">
      <div className="puzzle-source-meta">
        <span className="puzzle-source-origin">{puzzle.source}</span>
        <span className="puzzle-sequence-count">{line.length} ply solution · {Math.ceil(line.length / 2)} move{Math.ceil(line.length / 2) === 1 ? '' : 's'}</span>
      </div>
      {Array.isArray(puzzle.themes) && puzzle.themes.length > 0 && (
        <div className="puzzle-source-themes" aria-label="Puzzle motifs">
          {puzzle.themes.map((theme) => {
            const formatted = String(theme || '')
              .replace(/([a-z])([A-Z0-9])/g, '$1 $2')
              .replace(/[-_]+/g, ' ')
              .replace(/\b\w/g, (ch) => ch.toUpperCase());
            return <span className="puzzle-theme-tag" key={theme}>{formatted}</span>;
          })}
        </div>
      )}
    </div>
  </section>;
}