import { useMemo, useState } from 'react';
import { Chess } from 'chess.js';
import { ArrowRight, CheckCircle2, Eye, EyeOff, Lightbulb, XCircle } from 'lucide-react';
import { Board } from './Board.jsx';
import { BLINDFOLD_DRILL_BANK } from '../data/advanced-drills-bank.js';

function normalizeSan(text) {
  return String(text || '').trim().replace(/[+#?!]+$/g, '');
}

export function BlindfoldDrill() {
  const [index, setIndex] = useState(0);
  const [input, setInput] = useState('');
  const [peeking, setPeeking] = useState(false);
  const [showHint, setShowHint] = useState(false);
  const [verdict, setVerdict] = useState(null); // null | { correct, played, assisted }
  const [stats, setStats] = useState({ solved: 0, attempts: 0, streak: 0 });

  const ex = BLINDFOLD_DRILL_BANK[index % BLINDFOLD_DRILL_BANK.length];

  const finalFen = useMemo(() => {
    const chess = new Chess();
    chess.loadPgn(ex.pgn);
    return chess.fen();
  }, [ex.pgn]);

  const legalSans = useMemo(() => {
    const chess = new Chess(finalFen);
    return chess.moves();
  }, [finalFen]);

  const handleSubmit = (event) => {
    event.preventDefault();
    if (!input.trim() || verdict) return;
    const cleaned = normalizeSan(input);
    const expected = normalizeSan(ex.bestSan);
    const isCorrect = cleaned.toLowerCase() === expected.toLowerCase();
    setVerdict({ correct: isCorrect, played: input.trim(), assisted: peeking });
    setStats((prev) => ({
      solved: prev.solved + (isCorrect ? 1 : 0),
      attempts: prev.attempts + 1,
      streak: isCorrect ? prev.streak + 1 : 0
    }));
  };

  const revealSolution = () => {
    if (verdict) return;
    setVerdict({ correct: false, played: '(revealed)', assisted: true });
    setStats((prev) => ({ ...prev, attempts: prev.attempts + 1, streak: 0 }));
  };

  const nextExercise = () => {
    setIndex((i) => (i + 1) % BLINDFOLD_DRILL_BANK.length);
    setInput('');
    setPeeking(false);
    setShowHint(false);
    setVerdict(null);
  };

  const showBoard = Boolean(verdict || peeking);

  return (
    <section className="page occ-drill-page" data-testid="blindfold-drill-page">
      <header className="occ-drill-head panel">
        <div className="occ-drill-head-top">
          <div>
            <span className="eyebrow"><EyeOff size={13} aria-hidden="true" /> Blindfold Drill · Exercise {index + 1} / {BLINDFOLD_DRILL_BANK.length}</span>
            <h1>{ex.title}</h1>
            <p className="occ-drill-sub">
              Read the PGN moves, visualize the board in your head, and type the best move for <strong>{ex.sideToMove === 'w' ? 'White' : 'Black'}</strong> in algebraic notation (e.g. Nxf7, Nc6+, Qd2).
            </p>
          </div>
          <div className="occ-drill-stats-strip">
            <div><span>Difficulty</span><strong>{ex.difficulty}</strong></div>
            <div><span>Solved</span><strong>{stats.solved}/{stats.attempts}</strong></div>
            <div><span>Streak</span><strong>{stats.streak}</strong></div>
          </div>
        </div>
      </header>

      <div className="occ-drill-grid">
        <div className="occ-drill-board-col">
          {showBoard ? (
            <div className="occ-drill-board-frame" data-testid="blindfold-board-revealed">
              <Board
                key={ex.id}
                fen={finalFen}
                orientation={ex.sideToMove}
                interactive={false}
                bestMove={verdict ? ex.bestUci : undefined}
              />
            </div>
          ) : (
            <div className="occ-blindfold-shield panel" data-testid="blindfold-board-hidden">
              <EyeOff size={34} aria-hidden="true" />
              <strong>Board Hidden — Visualize the Position</strong>
              <p>Replay every move mentally from the starting position, then enter the winning move.</p>
              <button type="button" className="secondary compact" onClick={() => setPeeking(true)}>
                <Eye size={14} aria-hidden="true" /> Peek at Board
              </button>
            </div>
          )}
        </div>

        <div className="occ-drill-panel panel">
          <div className="occ-pgn-card">
            <span className="eyebrow">Game PGN ({ex.sideToMove === 'w' ? 'White' : 'Black'} to move next)</span>
            <p className="occ-pgn-text" data-testid="blindfold-pgn">{ex.pgn}</p>
          </div>

          <form className="occ-blindfold-form" onSubmit={handleSubmit}>
            <label htmlFor="blindfold-move-input">Best move (SAN)</label>
            <div className="occ-blindfold-input-row">
              <input
                id="blindfold-move-input"
                data-testid="blindfold-move-input"
                type="text"
                value={input}
                disabled={Boolean(verdict)}
                onChange={(e) => setInput(e.target.value)}
                placeholder="e.g. Nxf7 or Nc6+"
                autoComplete="off"
              />
              <button
                type="submit"
                className="primary compact"
                data-testid="blindfold-submit"
                disabled={!input.trim() || Boolean(verdict)}
              >
                Check Move
              </button>
            </div>
          </form>

          {!verdict && (
            <div className="button-row">
              <button type="button" className="secondary compact" onClick={() => setShowHint((h) => !h)}>
                <Lightbulb size={14} aria-hidden="true" /> {showHint ? 'Hide Hint' : 'Hint'}
              </button>
              <button type="button" className="ghost compact" data-testid="blindfold-reveal" onClick={revealSolution}>
                <Eye size={14} aria-hidden="true" /> Reveal Solution
              </button>
            </div>
          )}

          {showHint && !verdict && (
            <div className="occ-tp-callout">
              <strong>Visualization Hint:</strong> {ex.hint}
            </div>
          )}

          {verdict && (
            <div className={`occ-tp-callout${verdict.correct ? ' is-mint' : ' is-warn'}`} data-testid="blindfold-result">
              {verdict.correct ? <CheckCircle2 size={18} aria-hidden="true" /> : <XCircle size={18} aria-hidden="true" />}
              <div>
                <strong>{verdict.correct ? `Correct! ${ex.bestSan}` : `Best move was ${ex.bestSan}`}</strong>
                <p>{ex.explanation}</p>
                {!verdict.correct && verdict.played !== '(revealed)' && !legalSans.some((m) => normalizeSan(m).toLowerCase() === normalizeSan(verdict.played).toLowerCase()) && (
                  <small>Note: “{verdict.played}” is not a legal move in this position.</small>
                )}
              </div>
            </div>
          )}

          {verdict && (
            <div className="button-row">
              <button type="button" className="primary compact" data-testid="blindfold-next" onClick={nextExercise}>
                Next Visualization <ArrowRight size={15} aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
