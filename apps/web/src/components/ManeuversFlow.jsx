import { useEffect, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { ArrowRight, CheckCircle2, Compass, Lightbulb, RotateCcw } from 'lucide-react';
import { Board } from './Board.jsx';
import { MANEUVERS_FLOW_BANK } from '../data/advanced-drills-bank.js';
import { playPuzzleResultFeedback } from '../utils/audio.js';

export function ManeuversFlow() {
  const [index, setIndex] = useState(0);
  const [stepIdx, setStepIdx] = useState(0);
  const [fen, setFen] = useState(MANEUVERS_FLOW_BANK[0].startFen);
  const [feedback, setFeedback] = useState('');
  const [wrongMsg, setWrongMsg] = useState('');
  const [showHint, setShowHint] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [solvedCount, setSolvedCount] = useState(0);
  const [boardRev, setBoardRev] = useState(0);
  const replyTimerRef = useRef(null);

  const item = MANEUVERS_FLOW_BANK[index % MANEUVERS_FLOW_BANK.length];
  const currentStep = item.steps[stepIdx] || null;

  useEffect(() => () => { window.clearTimeout(replyTimerRef.current); }, []);

  const loadManeuver = (nextIdx) => {
    window.clearTimeout(replyTimerRef.current);
    const next = MANEUVERS_FLOW_BANK[nextIdx % MANEUVERS_FLOW_BANK.length];
    setIndex(nextIdx % MANEUVERS_FLOW_BANK.length);
    setStepIdx(0);
    setFen(next.startFen);
    setFeedback('');
    setWrongMsg('');
    setShowHint(false);
    setCompleted(false);
    setBoardRev((r) => r + 1);
  };

  const handleMove = (move, nextFen) => {
    if (!currentStep || completed) return;
    const uci = `${move.from}${move.to}${move.promotion || ''}`.toLowerCase();
    if (uci !== currentStep.playerUci.toLowerCase()) {
      playPuzzleResultFeedback(false);
      setWrongMsg(`${move.san} breaks the maneuver route. Try redeploying your ${item.piece.toLowerCase()} along the GM plan.`);
      setBoardRev((r) => r + 1);
      return;
    }

    playPuzzleResultFeedback(true);
    setWrongMsg('');
    setShowHint(false);
    setFeedback(currentStep.comment);
    setFen(nextFen);

    if (stepIdx >= item.steps.length - 1 || !currentStep.replyUci) {
      setCompleted(true);
      setSolvedCount((c) => c + 1);
      return;
    }

    replyTimerRef.current = window.setTimeout(() => {
      try {
        const chess = new Chess(nextFen);
        const r = currentStep.replyUci;
        chess.move({ from: r.slice(0, 2), to: r.slice(2, 4), promotion: r[4] });
        setFen(chess.fen());
        setStepIdx((s) => s + 1);
      } catch (_err) {
        setCompleted(true);
      }
    }, 420);
  };

  return (
    <section className="page occ-drill-page" data-testid="maneuvers-flow-page">
      <header className="occ-drill-head panel">
        <div className="occ-drill-head-top">
          <div>
            <span className="eyebrow"><Compass size={13} aria-hidden="true" /> Maneuvers Flow · {item.gm}</span>
            <h1>{item.title}</h1>
            <p className="occ-drill-sub">
              Play through instructive multi-move piece maneuvers collected from grandmaster games.
            </p>
          </div>
          <div className="occ-drill-stats-strip">
            <div><span>Flow</span><strong>{index + 1}/{MANEUVERS_FLOW_BANK.length}</strong></div>
            <div><span>Piece</span><strong>{item.piece}</strong></div>
            <div><span>Mastered</span><strong>{solvedCount}</strong></div>
          </div>
        </div>
      </header>

      <div className="occ-drill-grid">
        <div className="occ-drill-board-col">
          <div className="occ-drill-board-frame">
            <Board
              key={`${item.id}-${stepIdx}-${boardRev}`}
              fen={fen}
              orientation="w"
              interactive={!completed}
              onMove={handleMove}
              bestMove={showHint && currentStep ? currentStep.playerUci : undefined}
            />
          </div>
        </div>

        <div className="occ-drill-panel panel">
          <span className="eyebrow">Maneuver Progress ({Math.min(stepIdx + (completed ? 1 : 0), item.steps.length)} / {item.steps.length} moves)</span>
          <div className="occ-maneuver-trail">
            {item.steps.map((s, idx) => (
              <span
                key={s.playerUci}
                className={`occ-step-pill${idx < stepIdx || completed ? ' is-done' : idx === stepIdx ? ' is-active' : ''}`}
              >
                {idx < stepIdx || completed ? s.playerSan : `Step ${idx + 1}`}
              </span>
            ))}
          </div>

          {feedback && (
            <div className="occ-tp-callout is-mint" data-testid="maneuver-feedback">
              <CheckCircle2 size={16} aria-hidden="true" />
              <span>{feedback}</span>
            </div>
          )}

          {wrongMsg && (
            <div className="occ-tp-callout is-warn">
              <span>{wrongMsg}</span>
            </div>
          )}

          {!completed ? (
            <div className="button-row">
              <button type="button" className="secondary compact" data-testid="maneuver-hint" onClick={() => setShowHint(true)}>
                <Lightbulb size={14} aria-hidden="true" /> Show Route Arrow
              </button>
              <button type="button" className="ghost compact" onClick={() => loadManeuver(index)}>
                <RotateCcw size={14} aria-hidden="true" /> Restart
              </button>
            </div>
          ) : (
            <div className="button-row">
              <button type="button" className="primary compact" data-testid="maneuver-next" onClick={() => loadManeuver(index + 1)}>
                Next GM Maneuver <ArrowRight size={15} aria-hidden="true" />
              </button>
              <button type="button" className="secondary compact" onClick={() => loadManeuver(index)}>
                Replay
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
