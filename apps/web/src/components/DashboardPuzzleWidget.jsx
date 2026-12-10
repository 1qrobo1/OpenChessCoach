import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { ArrowRight, Check, Lightbulb, RotateCcw, SkipForward } from 'lucide-react';
import { Board } from './Board.jsx';
import { readWoodpeckerPool } from '../state/library.js';
import { normalizePublicWoodpeckerPuzzles, solutionLineForPuzzle } from '../state/training.js';
import { fetchOfflinePuzzles } from '../api/client.js';
import {
  describePuzzleCorrectStep,
  describePuzzleOpeningCue,
  describePuzzleSolutionSummary,
  describePuzzleWrongMove
} from '../utils/puzzle-coach.js';
import { todayKey } from '../utils/dates.js';

function moveToUci(move) {
  return `${move?.from || ''}${move?.to || ''}${move?.promotion || ''}`.toLowerCase();
}

function normalizePool(pool) {
  return (Array.isArray(pool) ? pool : []).filter((item) => item && item.prevFen && (item.answerUci || (Array.isArray(item.solution) && item.solution.length > 0)));
}

export function DashboardPuzzleWidget({ progress, onAttempt, onOpenPuzzles }) {
  const [fetchedPool, setFetchedPool] = useState([]);
  useEffect(() => {
    let alive = true;
    fetchOfflinePuzzles(12)
      .then((data) => { if (alive) setFetchedPool(normalizePublicWoodpeckerPuzzles(data.puzzles)); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  const pool = useMemo(() => {
    const saved = readWoodpeckerPool();
    return normalizePool(saved.length ? saved : fetchedPool);
  }, [progress?.attempts, progress?.rating, fetchedPool]);
  const daySeed = useMemo(() => {
    const today = todayKey();
    return Math.abs(Math.floor(new Date(`${today}T00:00:00`).getTime() / 86_400_000));
  }, []);

  const [offset, setOffset] = useState(0);
  const puzzle = pool.length > 0 ? pool[(daySeed + offset) % pool.length] : null;
  const line = useMemo(() => (puzzle ? solutionLineForPuzzle(puzzle) : []), [puzzle]);
  const playerColor = puzzle?.prevFen?.split(' ')[1] === 'b' ? 'b' : 'w';
  const turnLabel = playerColor === 'b' ? 'Black' : 'White';

  const [fen, setFen] = useState(() => puzzle?.prevFen || '');
  const [stepIndex, setStepIndex] = useState(0);
  const [status, setStatus] = useState('solving'); // solving | solved | wrong
  const [hintLevel, setHintLevel] = useState(0);
  const [coachNote, setCoachNote] = useState(null);
  const [resetKey, setResetKey] = useState(0);
  const [wrongFeedback, setWrongFeedback] = useState(null);
  const replyTimerRef = useRef(null);
  const recordedRef = useRef(false);
  const startTimeRef = useRef(Date.now());

  useEffect(() => {
    if (replyTimerRef.current) {
      window.clearTimeout(replyTimerRef.current);
      replyTimerRef.current = null;
    }
    setFen(puzzle?.prevFen || '');
    setStepIndex(0);
    setStatus('solving');
    setHintLevel(0);
    setCoachNote(null);
    setWrongFeedback(null);
    setResetKey((k) => k + 1);
    recordedRef.current = false;
    startTimeRef.current = Date.now();
  }, [puzzle?.id, puzzle?.prevFen, offset]);

  useEffect(() => () => {
    if (replyTimerRef.current) window.clearTimeout(replyTimerRef.current);
  }, []);

  const openingCue = useMemo(() => {
    if (!puzzle) return null;
    return describePuzzleOpeningCue({
      puzzle,
      fen: fen || puzzle.prevFen,
      playerColor,
      stepIndex,
      totalSteps: Math.max(1, Math.ceil(line.length / 2))
    });
  }, [puzzle, fen, playerColor, stepIndex, line.length]);

  const expected = line[stepIndex] || null;
  const awaitingOpponent = Boolean(status === 'solving' && expected && expected.color !== playerColor);

  const handlePlayerMove = (move, nextFen) => {
    if (!puzzle || status !== 'solving' || !expected || expected.color !== playerColor) return;
    const uci = moveToUci(move);
    const matches = uci === String(expected.uci || '').toLowerCase();
    let isMate = false;
    try {
      isMate = new Chess(nextFen).isCheckmate();
    } catch (_err) {
      isMate = false;
    }

    if (!matches && !isMate) {
      const diag = describePuzzleWrongMove({ prevFen: fen, fenAfter: nextFen, move });
      setStatus('wrong');
      setWrongFeedback({ square: move.to, type: 'blunder' });
      setCoachNote({
        tone: 'wrong',
        headline: diag?.headline || `${move.san || uci} misses the tactical point.`,
        detail: diag?.detail || 'Retry the position or ask for a hint.'
      });
      if (!recordedRef.current) {
        recordedRef.current = true;
        onAttempt?.({
          puzzleId: puzzle.id || `daily-${daySeed + offset}`,
          correct: false,
          rating: Number(puzzle.rating) || 1200,
          elapsedMs: Date.now() - startTimeRef.current
        });
      }
      return;
    }

    // Correct move played
    setWrongFeedback(null);
    setHintLevel(0);
    setFen(nextFen);
    const nextIdx = stepIndex + 1;

    if (isMate || nextIdx >= line.length) {
      setStepIndex(line.length);
      setStatus('solved');
      const summary = describePuzzleSolutionSummary({ puzzle, line, solved: true });
      setCoachNote({
        tone: 'solved',
        headline: summary?.headline || `${move.san} solves the tactic!`,
        detail: summary?.detail || 'Sharp calculation.'
      });
      if (!recordedRef.current) {
        recordedRef.current = true;
        onAttempt?.({
          puzzleId: puzzle.id || `daily-${daySeed + offset}`,
          correct: true,
          rating: Number(puzzle.rating) || 1200,
          elapsedMs: Date.now() - startTimeRef.current
        });
      }
      return;
    }

    const stepFeedback = describePuzzleCorrectStep({
      prevFen: fen,
      fenAfter: nextFen,
      move,
      puzzle,
      stepIndex,
      totalSteps: Math.max(1, Math.ceil(line.length / 2))
    });
    setStepIndex(nextIdx);
    setCoachNote({
      tone: 'good',
      headline: stepFeedback?.headline || `${move.san} is right — keep going.`,
      detail: stepFeedback?.detail || ''
    });

    const opponentMove = line[nextIdx];
    if (opponentMove && opponentMove.color !== playerColor) {
      replyTimerRef.current = window.setTimeout(() => {
        replyTimerRef.current = null;
        setFen(opponentMove.fenAfter);
        setStepIndex(nextIdx + 1);
      }, 360);
    }
  };

  const retryPuzzle = () => {
    if (!puzzle) return;
    if (replyTimerRef.current) {
      window.clearTimeout(replyTimerRef.current);
      replyTimerRef.current = null;
    }
    setFen(puzzle.prevFen);
    setStepIndex(0);
    setStatus('solving');
    setWrongFeedback(null);
    setCoachNote(null);
    setResetKey((k) => k + 1);
  };

  const nextPuzzle = () => {
    setOffset((current) => current + 1);
  };

  const requestHint = () => {
    if (status === 'wrong') {
      retryPuzzle();
      setHintLevel(1);
      return;
    }
    setHintLevel((lvl) => Math.min(2, lvl + 1));
  };

  if (!puzzle) {
    return (
      <section className="dash-card dash-puzzle-interactive" aria-labelledby="dash-puzzle-title" data-testid="dash-puzzle-widget">
        <span className="dash-eyebrow">Daily Tactic</span>
        <h2 id="dash-puzzle-title">Open Puzzles to load tactics.</h2>
        <p className="dash-muted">Your local offline bank unlocks right away once loaded.</p>
        <div className="dash-puzzle-controls">
          <button type="button" className="primary dash-puzzle-cta" onClick={onOpenPuzzles}>
            Open Puzzles <ArrowRight size={14} aria-hidden="true" />
          </button>
        </div>
      </section>
    );
  }

  const hintFrom = hintLevel >= 1 && expected?.from ? expected.from : undefined;
  const hintArrow = hintLevel >= 2 && expected?.uci ? expected.uci : undefined;
  const activeHeadline = coachNote?.headline || openingCue?.headline || `${turnLabel} to move — find the tactical blow.`;
  const activeDetail = coachNote?.detail || openingCue?.detail || '';
  const ratingText = Number.isFinite(Number(puzzle.rating)) ? `${Math.round(Number(puzzle.rating))} Elo` : null;
  const themeText = puzzle.theme || openingCue?.badge || 'Tactics';

  return (
    <section
      className="dash-card dash-puzzle-interactive"
      aria-labelledby="dash-puzzle-title"
      data-testid="dash-puzzle-widget"
    >
      <div className="dash-card-head">
        <div>
          <span className="dash-eyebrow">Interactive Tactic</span>
          <h2 id="dash-puzzle-title" className="dash-section-title">
            {status === 'solved' ? 'Tactic solved' : `${turnLabel} to move`}
          </h2>
        </div>
        <span className="dash-inline-meta">
          {themeText}{ratingText ? ` · ${ratingText}` : ''}
        </span>
      </div>

      <div className="dash-puzzle-stage">
        <div className="dash-puzzle-board-wrap" data-testid="dash-puzzle-board">
          <Board
            fen={fen || puzzle.prevFen}
            resetKey={resetKey}
            orientation={playerColor}
            selected={hintFrom}
            bestMove={hintArrow}
            reviewFeedback={wrongFeedback}
            showAppearance={false}
            showCoordinates={false}
            showFooter={false}
            onMove={status === 'solving' && !awaitingOpponent ? handlePlayerMove : undefined}
          />
        </div>

        <div className="dash-puzzle-side">
          <div className={`dash-puzzle-coach is-${coachNote?.tone || 'cue'}`} data-testid="dash-puzzle-coach">
            <span className="dash-puzzle-coach-kicker">
              {status === 'solved' ? (
                <><Check size={13} aria-hidden="true" /> Solved</>
              ) : status === 'wrong' ? (
                'Try again'
              ) : awaitingOpponent ? (
                'Opponent reply…'
              ) : (
                'Deterministic Coach'
              )}
            </span>
            <p className="dash-puzzle-coach-headline">{activeHeadline}</p>
            {activeDetail && <p className="dash-puzzle-coach-detail">{activeDetail}</p>}
          </div>

          <div className="dash-puzzle-controls">
            {status === 'wrong' ? (
              <button type="button" className="primary dash-puzzle-cta" data-testid="dash-puzzle-retry" onClick={retryPuzzle}>
                <RotateCcw size={14} aria-hidden="true" /> Retry
              </button>
            ) : status === 'solved' ? (
              <button type="button" className="primary dash-puzzle-cta" data-testid="dash-puzzle-next" onClick={nextPuzzle}>
                <SkipForward size={14} aria-hidden="true" /> Next tactic
              </button>
            ) : (
              <button type="button" className="dash-ghost-sm" data-testid="dash-puzzle-hint" onClick={requestHint}>
                <Lightbulb size={14} aria-hidden="true" /> {hintLevel === 0 ? 'Hint' : 'Show move'}
              </button>
            )}
            {status !== 'solved' && (
              <button type="button" className="dash-ghost-sm" data-testid="dash-puzzle-skip" onClick={nextPuzzle}>
                <SkipForward size={14} aria-hidden="true" /> Next
              </button>
            )}
            <button type="button" className="dash-link-btn" onClick={onOpenPuzzles}>
              All puzzles <ArrowRight size={13} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
