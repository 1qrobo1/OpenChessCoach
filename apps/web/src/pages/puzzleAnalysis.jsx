import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, BarChart3, RotateCcw } from 'lucide-react';
import { Board } from '../components/Board.jsx';
import { EmptyState, PageHeader } from '../components/shared.jsx';
import { analyzePosition } from '../api/client.js';
import { solutionLineForPuzzle } from '../state/training.js';
import { sanForUci } from '../utils/chess.js';
import { useGlobalBoardShortcuts } from '../utils/board-shortcuts.js';

function formatDuration(seconds) {
  const safe = Math.max(0, Math.round(Number(seconds) || 0));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`;
}

export function PuzzleAnalysisPage({ session, onBack }) {
  const line = useMemo(() => solutionLineForPuzzle(session || {}), [session]);
  const [selectedStep, setSelectedStep] = useState(-1);
  const [fen, setFen] = useState(session?.prevFen || '');
  const [timelineMove, setTimelineMove] = useState(null);
  const [variation, setVariation] = useState([]);
  const [evaluation, setEvaluation] = useState(null);
  const [evaluating, setEvaluating] = useState(false);
  const [error, setError] = useState('');
  const [resetKey, setResetKey] = useState(0);
  const requestRef = useRef(0);
  const boardFocusRef = useRef(null);
  const lineControlsRef = useRef(null);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [session?.id]);

  useEffect(() => {
    if (!session?.prevFen) return undefined;
    setFen(session.prevFen);
    setSelectedStep(-1);
    setVariation([]);
    setTimelineMove(null);
    setResetKey((value) => value + 1);
  }, [session?.id, session?.prevFen]);

  useEffect(() => {
    if (!fen) return undefined;
    const controller = new AbortController();
    const requestId = ++requestRef.current;
    setEvaluating(true);
    setError('');
    setEvaluation(null);
    analyzePosition(fen, { depth: 14, signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted && requestId === requestRef.current) setEvaluation(data); })
      .catch((reason) => {
        if (!controller.signal.aborted && requestId === requestRef.current) {
          setError(reason.message || 'The local engine is unavailable. The stored solution line is still available.');
        }
      })
      .finally(() => { if (!controller.signal.aborted && requestId === requestRef.current) setEvaluating(false); });
    return () => controller.abort();
  }, [fen]);

  if (!session) {
    return <div className="page"><PageHeader eyebrow="Analysis" title="Puzzle analysis." description="Open a saved puzzle review from the Game Library to inspect its position and solution line." />
      <section className="panel training-session"><EmptyState description="No puzzle review is open. Complete a puzzle, or choose one from Game Library." action={<button className="primary compact" onClick={() => onBack?.('puzzles')}>Go to Puzzles</button>} /></section>
    </div>;
  }

  const selectStep = (step) => {
    if (!session) return;
    const clamped = Math.max(-1, Math.min(line.length - 1, step));
    setSelectedStep(clamped);
    setVariation([]);
    setFen(clamped < 0 ? session.prevFen : line[clamped].fenAfter);
    setTimelineMove(clamped < 0 ? null : { id: `analysis-${clamped}`, from: line[clamped].from, to: line[clamped].to });
  };

  useGlobalBoardShortcuts({
    containerRef: boardFocusRef,
    controlsRef: lineControlsRef,
    enabled: Boolean(session && line.length),
    onPrev: () => selectStep(selectedStep === -2 ? -1 : selectedStep - 1),
    onNext: () => selectStep(selectedStep === -2 ? 0 : selectedStep + 1),
    onFirst: () => selectStep(-1),
    onLast: () => selectStep(line.length - 1)
  });

  const exploreMove = (move, nextFen) => {
    setVariation((moves) => [...moves, move.san]);
    setSelectedStep(-2);
    setFen(nextFen);
    setTimelineMove({ id: `variation-${Date.now()}`, from: move.from, to: move.to });
  };

  const reset = () => {
    setSelectedStep(-1);
    setVariation([]);
    setFen(session.prevFen);
    setTimelineMove(null);
    setResetKey((value) => value + 1);
  };

  const bestMoveSan = evaluation?.bestMoveUci ? sanForUci(fen, evaluation.bestMoveUci) : '';
  const statusLabel = session.solved ? 'Solved' : 'Solution shown';
  return <div className="page puzzle-analysis-page" data-testid="puzzle-analysis">
    <PageHeader
      eyebrow={`Puzzle analysis · ${session.source || 'Saved puzzle'}`}
      title="Puzzle analysis."
      description={`Inspect the starting position and step through the full ${line.length}-ply solution line. Make moves on the board to check a variation with the local engine.`}
      aside={<button type="button" className="secondary compact" data-testid="analysis-back" onClick={() => onBack?.('puzzles')}><ArrowLeft size={15} /> Back</button>}
    />
    <section className="panel puzzle-analysis-summary" aria-label="Puzzle result summary">
      <div className={`puzzle-analysis-verdict ${session.solved ? 'solved' : 'failed'}`}><BarChart3 size={18} /><strong>{statusLabel}</strong><span>{formatDuration(session.seconds)} · {session.hintsUsed || 0} hint{(session.hintsUsed || 0) === 1 ? '' : 's'} · {session.ratingChange > 0 ? `+${session.ratingChange} rating` : 'rating unchanged'}</span></div>
      <div className="puzzle-analysis-meta"><span>Position</span><code>{session.prevFen}</code></div>
    </section>
    <div className="puzzle-analysis-layout">
      <section className="panel puzzle-analysis-board">
        <div className="puzzle-analysis-board-head"><span className="eyebrow">Analysis board</span><span>{selectedStep === -2 ? 'Variation' : selectedStep < 0 ? 'Start position' : `Solution ply ${selectedStep + 1}`}</span></div>
        <div
          ref={boardFocusRef}
          className="training-board"
          data-testid="puzzle-analysis-board-focus"
          tabIndex={0}
          role="group"
          aria-label="Puzzle analysis board. Use Left and Right arrow keys to step through the solution line."
          onClick={(event) => event.currentTarget.focus()}
        >
          <Board fen={fen} resetKey={resetKey} orientation={session.orientation === 'b' ? 'b' : 'w'} timelineMove={timelineMove} onMove={exploreMove} arrowNavigation keyboardTabIndex={-1} />
        </div>
        <div className="button-row"><button type="button" className="ghost compact" onClick={reset}><RotateCcw size={14} /> Reset board</button>{variation.length > 0 && <span className="puzzle-analysis-variation">Variation: {variation.join(' · ')}</span>}</div>
      </section>
      <aside className="panel puzzle-analysis-side">
        <section className="puzzle-analysis-engine" aria-label="Engine evaluation">
          <span className="eyebrow">Local engine · depth 14</span>
          <strong>{evaluating ? 'Analyzing…' : evaluation?.score || '—'}</strong>
          <span>{evaluation?.bestMoveUci ? `Best move ${bestMoveSan || evaluation.bestMoveUci}` : 'Step through the line or make a variation.'}</span>
          {error && <small className="error" role="status">{error}</small>}
        </section>
        <section className="puzzle-analysis-line" aria-label="Stored solution line">
          <div className="puzzle-analysis-line-head"><span className="eyebrow">Solution line</span><small>{line.length} plies</small></div>
          <div className="puzzle-line-list" ref={lineControlsRef} data-testid="analysis-solution-line">
            <button type="button" className={selectedStep === -1 ? 'active' : ''} onClick={() => selectStep(-1)}>Start</button>
            {line.map((move, moveIndex) => <button type="button" key={`${move.uci}-${moveIndex}`} className={selectedStep === moveIndex ? 'active' : ''} onClick={() => selectStep(moveIndex)} data-uci={move.uci}>
              <span>{move.moveNumber}{move.color === 'w' ? '.' : '...'}</span><strong>{move.san}</strong>
            </button>)}
          </div>
          <p className="puzzle-analysis-note">The full line is stored with this puzzle review. Green history chips are the official solution; your variation is analyzed separately above.</p>
        </section>
      </aside>
    </div>
  </div>;
}