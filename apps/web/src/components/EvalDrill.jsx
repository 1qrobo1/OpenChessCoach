import { useMemo, useState } from 'react';
import { Chess } from 'chess.js';
import { ArrowRight, BarChart3, CheckCircle2, Scale, XCircle } from 'lucide-react';
import { Board } from './Board.jsx';
import { EVAL_DRILL_POSITIONS } from '../data/advanced-drills-bank.js';
import {
  EVAL_SYMBOLS,
  cpToEvalSymbol,
  formatEvalScore,
  scoreEvalPrediction
} from '../utils/drill-engines.js';

export function EvalDrill({ onNavigate }) {
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState(null);
  const [stats, setStats] = useState({ attempts: 0, exact: 0, points: 0, streak: 0 });

  const pos = EVAL_DRILL_POSITIONS[index % EVAL_DRILL_POSITIONS.length];
  const sfSymbol = useMemo(() => cpToEvalSymbol(pos.sfEvalCp), [pos.sfEvalCp]);
  const sfScore = useMemo(() => formatEvalScore(pos.sfEvalCp), [pos.sfEvalCp]);
  const turn = useMemo(() => {
    try { return new Chess(pos.fen).turn(); } catch (_err) { return 'w'; }
  }, [pos.fen]);

  const verdict = picked ? scoreEvalPrediction(picked, sfSymbol) : null;

  const handleChoose = (symbol) => {
    if (picked) return;
    setPicked(symbol);
    const result = scoreEvalPrediction(symbol, sfSymbol);
    setStats((prev) => ({
      attempts: prev.attempts + 1,
      exact: prev.exact + (result.exact ? 1 : 0),
      points: prev.points + result.points,
      streak: result.distance <= 1 ? prev.streak + 1 : 0
    }));
  };

  const nextPosition = () => {
    setPicked(null);
    setIndex((i) => (i + 1) % EVAL_DRILL_POSITIONS.length);
  };

  const accuracy = stats.attempts ? Math.round((stats.points / (stats.attempts * 100)) * 100) : 0;

  return (
    <section className="page occ-drill-page" data-testid="eval-drill-page">
      <header className="occ-drill-head panel">
        <div className="occ-drill-head-top">
          <div>
            <span className="eyebrow"><Scale size={13} aria-hidden="true" /> Eval Drill · Position {index + 1} / {EVAL_DRILL_POSITIONS.length}</span>
            <h1>Judge the position accurately.</h1>
            <p className="occ-drill-sub">
              Evaluate material, king safety, piece activity, and structure — then click the matching classical symbol (e.g. ⩲ means White is slightly better).
            </p>
          </div>
          <div className="occ-drill-stats-strip">
            <div><span>Accuracy</span><strong>{accuracy}%</strong></div>
            <div><span>Exact</span><strong>{stats.exact}/{stats.attempts}</strong></div>
            <div><span>Streak</span><strong>{stats.streak}</strong></div>
          </div>
        </div>
      </header>

      <div className="occ-drill-grid">
        <div className="occ-drill-board-col">
          <div className="occ-drill-board-meta">
            <strong>{pos.title}</strong>
            <span>{turn === 'w' ? 'White to move' : 'Black to move'}</span>
          </div>
          <div className="occ-drill-board-frame">
            <Board key={pos.id} fen={pos.fen} orientation="w" interactive={false} />
          </div>
        </div>

        <div className="occ-drill-panel panel">
          <span className="eyebrow">Choose the right evaluation</span>
          <div className="occ-eval-big-grid" role="group" aria-label="Evaluation choices">
            {EVAL_SYMBOLS.map((item) => {
              const isPicked = picked === item.symbol;
              const isCorrect = Boolean(picked && item.symbol === sfSymbol);
              return (
                <button
                  key={item.symbol}
                  type="button"
                  data-testid={`eval-choice-${item.symbol}`}
                  disabled={Boolean(picked)}
                  className={`occ-eval-big-btn${isPicked ? ' is-picked' : ''}${isCorrect ? ' is-correct' : ''}`}
                  onClick={() => handleChoose(item.symbol)}
                >
                  <strong className="occ-eval-big-sym">{item.symbol}</strong>
                  <span className="occ-eval-big-label">{item.short}</span>
                  <small>{item.band}</small>
                </button>
              );
            })}
          </div>

          {picked && verdict && (
            <div className={`occ-tp-callout${verdict.distance <= 1 ? ' is-mint' : ' is-warn'}`} data-testid="eval-drill-result">
              {verdict.distance <= 1 ? <CheckCircle2 size={18} aria-hidden="true" /> : <XCircle size={18} aria-hidden="true" />}
              <div>
                <strong>{verdict.verdict} (+{verdict.points} pts)</strong>
                <p>
                  You chose <strong>{picked}</strong>. Stockfish evaluates this position at <strong>{sfScore} ({sfSymbol})</strong> · Best move: <strong>{pos.sfBestSan}</strong>.
                </p>
                <p>{pos.note}</p>
              </div>
            </div>
          )}

          {picked && (
            <div className="button-row">
              <button type="button" className="primary compact" data-testid="eval-drill-next" onClick={nextPosition}>
                Next Position <ArrowRight size={15} aria-hidden="true" />
              </button>
              {onNavigate && (
                <button type="button" className="secondary compact" onClick={() => onNavigate('/analysis')}>
                  <BarChart3 size={14} aria-hidden="true" /> Analyze
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
