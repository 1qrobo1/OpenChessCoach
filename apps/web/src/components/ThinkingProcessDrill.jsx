import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { ArrowRight, CheckCircle2, ChevronRight, Cpu, RefreshCw, Shield } from 'lucide-react';
import { Board } from './Board.jsx';
import { THINKING_PROCESS_BANK } from '../data/advanced-drills-bank.js';
import {
  EVAL_SYMBOLS,
  cpToEvalSymbol,
  extractForcingMoves,
  flipFenTurn,
  formatEvalScore,
  listAllLegalMovesSorted,
  scoreEvalPrediction
} from '../utils/drill-engines.js';
import { analyzePosition } from '../api/client.js';

const STEPS = [
  { id: 1, label: '1. Prophylaxis' },
  { id: 2, label: '2. Forcing Moves' },
  { id: 3, label: '3. 3 Candidates' },
  { id: 4, label: '4. Evaluation' },
  { id: 5, label: 'Feedback' }
];

function quickHeuristicCp(fen) {
  try {
    const chess = new Chess(fen);
    if (chess.isCheckmate()) return chess.turn() === 'w' ? -9000 : 9000;
    const vals = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
    let score = 0;
    for (const row of chess.board()) {
      for (const sq of row) {
        if (!sq) continue;
        score += (sq.color === 'w' ? 1 : -1) * (vals[sq.type] || 0);
      }
    }
    return score;
  } catch (_err) {
    return 0;
  }
}

export function ThinkingProcessDrill({ onNavigate }) {
  const [index, setIndex] = useState(0);
  const [step, setStep] = useState(1);
  const [showGuide, setShowGuide] = useState(false);

  // Step 1: Prophylaxis
  const [prophylaxisMove, setProphylaxisMove] = useState(null);
  const [prophylaxisFenAfter, setProphylaxisFenAfter] = useState('');

  // Step 2: Forcing moves selected by user
  const [selectedForcing, setSelectedForcing] = useState([]);

  // Step 3: 1-3 candidate moves
  const [candidates, setCandidates] = useState([]);

  // Step 4: Eval per candidate + final chosen move
  const [candidateEvals, setCandidateEvals] = useState({});
  const [finalMove, setFinalMove] = useState(null);

  // Step 5: Stockfish feedback
  const [evaluating, setEvaluating] = useState(false);
  const [sfResults, setSfResults] = useState(null);
  const [boardRev, setBoardRev] = useState(0);
  const evalAbortRef = useRef(null);

  const pos = THINKING_PROCESS_BANK[index % THINKING_PROCESS_BANK.length];
  const flippedFen = useMemo(() => flipFenTurn(pos.fen), [pos.fen]);
  const forcingMoves = useMemo(() => extractForcingMoves(pos.fen), [pos.fen]);
  const allLegalMoves = useMemo(() => listAllLegalMovesSorted(pos.fen), [pos.fen]);
  const playerColor = useMemo(() => {
    try { return new Chess(pos.fen).turn(); } catch (_err) { return 'w'; }
  }, [pos.fen]);

  useEffect(() => () => { evalAbortRef.current?.abort(); }, []);

  const resetForPosition = (nextIndex) => {
    evalAbortRef.current?.abort();
    setIndex(nextIndex);
    setStep(1);
    setProphylaxisMove(null);
    setProphylaxisFenAfter('');
    setSelectedForcing([]);
    setCandidates([]);
    setCandidateEvals({});
    setFinalMove(null);
    setEvaluating(false);
    setSfResults(null);
    setBoardRev((r) => r + 1);
  };

  const handleProphylaxisBoardMove = (move, nextFen) => {
    if (step !== 1) return;
    setProphylaxisMove({ san: move.san, uci: `${move.from}${move.to}${move.promotion || ''}`, from: move.from, to: move.to });
    setProphylaxisFenAfter(nextFen);
  };

  const toggleForcing = (san) => {
    setSelectedForcing((prev) => (prev.includes(san) ? prev.filter((m) => m !== san) : [...prev, san]));
  };

  const toggleCandidate = (san) => {
    setCandidates((prev) => {
      if (prev.includes(san)) return prev.filter((m) => m !== san);
      if (prev.length >= 3) return [...prev.slice(1), san];
      return [...prev, san];
    });
  };

  const setEvalForCandidate = (san, sym) => {
    setCandidateEvals((prev) => ({ ...prev, [san]: sym }));
  };

  const handleFinalBoardMove = (move) => {
    if (step !== 4) return;
    setFinalMove({ san: move.san, uci: `${move.from}${move.to}${move.promotion || ''}` });
  };

  const evaluateWithStockfish = async () => {
    const chosenFinal = finalMove?.san || candidates[0] || pos.sfBestSan;
    const evalTargets = [...new Set([...candidates, chosenFinal].filter(Boolean))];
    evalAbortRef.current?.abort();
    const controller = new AbortController();
    evalAbortRef.current = controller;
    setEvaluating(true);
    setStep(5);

    const evaluateSingleMove = async (san) => {
      try {
        const chess = new Chess(pos.fen);
        const played = chess.move(san);
        if (!played) return { san, cp: pos.sfEvalCp, mate: null, symbol: cpToEvalSymbol(pos.sfEvalCp) };
        const afterFen = chess.fen();
        try {
          const data = await analyzePosition(afterFen, { depth: 12, signal: controller.signal });
          const rawCp = Number(data?.rawCp);
          const mate = data?.mate ?? null;
          if (Number.isFinite(rawCp) || mate !== null) {
            return { san, cp: Number.isFinite(rawCp) ? rawCp : 0, mate, symbol: cpToEvalSymbol(rawCp, mate) };
          }
        } catch (_err) {
          // Graceful deterministic fallback if worker is busy/unavailable
        }
        const heuristic = san === pos.sfBestSan ? pos.sfEvalCp : quickHeuristicCp(afterFen);
        return { san, cp: heuristic, mate: null, symbol: cpToEvalSymbol(heuristic) };
      } catch (_err) {
        return { san, cp: 0, mate: null, symbol: '=' };
      }
    };

    try {
      let sfBestSan = pos.sfBestSan;
      let sfBestCp = pos.sfEvalCp;
      let sfBestMate = null;
      try {
        const rootEval = await analyzePosition(pos.fen, { depth: 14, signal: controller.signal });
        if (!controller.signal.aborted && rootEval?.bestMoveUci) {
          const c = new Chess(pos.fen);
          const u = rootEval.bestMoveUci;
          const m = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
          if (m) sfBestSan = m.san;
          if (Number.isFinite(Number(rootEval.rawCp))) sfBestCp = Number(rootEval.rawCp);
          if (rootEval.mate) sfBestMate = rootEval.mate;
        }
      } catch (_err) {
        // Keep verified baseline SF move & eval
      }

      const map = {};
      for (const san of evalTargets) {
        if (controller.signal.aborted) return;
        map[san] = await evaluateSingleMove(san);
      }
      if (controller.signal.aborted) return;

      const userMoveResult = map[chosenFinal] || { san: chosenFinal, cp: sfBestCp, mate: null, symbol: cpToEvalSymbol(sfBestCp) };
      const candidateAccuracy = candidates.map((san) => {
        const sf = map[san] || { cp: 0, mate: null, symbol: '=' };
        const userSym = candidateEvals[san] || '=';
        return { san, userSym, sfSym: sf.symbol, sfScore: formatEvalScore(sf.cp, sf.mate), ...scoreEvalPrediction(userSym, sf.symbol) };
      });

      setSfResults({
        userMove: { san: chosenFinal, score: formatEvalScore(userMoveResult.cp, userMoveResult.mate), symbol: userMoveResult.symbol },
        sfMove: { san: sfBestSan, score: formatEvalScore(sfBestCp, sfBestMate), symbol: cpToEvalSymbol(sfBestCp, sfBestMate) },
        candidateAccuracy
      });
    } finally {
      if (evalAbortRef.current === controller) {
        evalAbortRef.current = null;
        setEvaluating(false);
      }
    }
  };

  const allCandidatesRated = candidates.length > 0 && candidates.every((c) => Boolean(candidateEvals[c]));
  const activeBoardFen = step === 1 ? (prophylaxisFenAfter || flippedFen) : pos.fen;
  const boardInteractive = (step === 1 && !prophylaxisMove) || step === 4;

  return (
    <section className="page occ-drill-page" data-testid="thinking-process-drill">
      <header className="occ-drill-head panel">
        <div className="occ-drill-head-top">
          <div>
            <span className="eyebrow"><Shield size={13} aria-hidden="true" /> Thinking Process Drill · Position {index + 1} / {THINKING_PROCESS_BANK.length}</span>
            <h1>{pos.title}</h1>
            <p className="occ-drill-sub">{pos.context}</p>
          </div>
          <div className="occ-drill-head-actions">
            <button type="button" className="secondary compact" onClick={() => setShowGuide((g) => !g)}>
              {showGuide ? 'Hide Method' : 'How it works'}
            </button>
            <button
              type="button"
              className="secondary compact"
              data-testid="tp-next-pos"
              onClick={() => resetForPosition((index + 1) % THINKING_PROCESS_BANK.length)}
            >
              <RefreshCw size={14} aria-hidden="true" /> New Position
            </button>
          </div>
        </div>

        {showGuide && (
          <div className="occ-drill-guide">
            <p>
              While strong players’ thinking process is often automatic, deliberate structure builds the habit. This drill trains the two core principles: <strong>Prophylaxis</strong> (predicting what your opponent would play if they moved again) and <strong>Forcing Moves First</strong> (checks, captures, and threats in priority order), followed by selecting 1–3 candidate moves, predicting their evaluation, and comparing against Stockfish.
            </p>
          </div>
        )}

        <nav className="occ-stepper" aria-label="Thinking process steps">
          {STEPS.map((s) => (
            <div key={s.id} className={`occ-step-pill${step === s.id ? ' is-active' : ''}${step > s.id ? ' is-done' : ''}`}>
              {s.label}
            </div>
          ))}
        </nav>
      </header>

      <div className="occ-drill-grid">
        <div className="occ-drill-board-col">
          <div className="occ-drill-board-frame">
            <Board
              key={`${pos.id}-${step}-${boardRev}`}
              fen={activeBoardFen}
              orientation={playerColor}
              interactive={boardInteractive}
              onMove={step === 1 ? handleProphylaxisBoardMove : step === 4 ? handleFinalBoardMove : undefined}
              bestMove={step === 5 ? pos.sfBestUci : undefined}
              timelineMove={step === 1 && prophylaxisMove ? { from: prophylaxisMove.from, to: prophylaxisMove.to } : undefined}
            />
          </div>
        </div>

        <div className="occ-drill-panel panel">
          {step === 1 && (
            <div className="occ-tp-step" data-testid="tp-step-1">
              <span className="eyebrow">Step 1 · Prophylaxis</span>
              <h2>Predict opponent’s idea</h2>
              <p>
                Your opponent just played <strong>{pos.lastMoveSan}</strong>. If they could move again, what do you think would be their best move? Execute that move directly on the board.
              </p>
              {prophylaxisMove ? (
                <div className="occ-tp-callout is-mint">
                  <CheckCircle2 size={16} aria-hidden="true" />
                  <span>You predicted opponent’s threat: <strong>{prophylaxisMove.san}</strong></span>
                </div>
              ) : (
                <div className="occ-tp-hint-box">
                  Move one of your <strong>{playerColor === 'w' ? 'Black' : 'White'}</strong> opponent’s pieces on the board to show their threat.
                </div>
              )}
              <div className="button-row">
                {prophylaxisMove && (
                  <button type="button" className="secondary compact" onClick={() => { setProphylaxisMove(null); setProphylaxisFenAfter(''); setBoardRev((r) => r + 1); }}>
                    Change Move
                  </button>
                )}
                <button
                  type="button"
                  className="primary compact"
                  data-testid="tp-to-step-2"
                  onClick={() => setStep(2)}
                >
                  {prophylaxisMove ? 'Proceed to Step 2' : 'Skip to Step 2'} <ChevronRight size={15} aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="occ-tp-step" data-testid="tp-step-2">
              <span className="eyebrow">Step 2 · Forcing Moves</span>
              <h2>Checks, Captures &amp; Threats</h2>
              <p>
                Shortly calculate through the forcing moves below (ordered checks → captures → threats), then click all forcing moves you think could be good.
              </p>
              <div className="occ-move-chip-grid" role="group" aria-label="Forcing moves">
                {forcingMoves.length ? forcingMoves.map((mv) => {
                  const picked = selectedForcing.includes(mv.san);
                  return (
                    <button
                      key={mv.uci}
                      type="button"
                      className={`occ-move-chip${picked ? ' is-selected' : ''} is-${mv.category}`}
                      aria-pressed={picked}
                      onClick={() => toggleForcing(mv.san)}
                    >
                      <strong>{mv.san}</strong>
                      <small>{mv.category}</small>
                    </button>
                  );
                }) : <p className="occ-drill-sub">No forcing moves exist in this quiet position — proceed to candidate selection.</p>}
              </div>
              <div className="button-row">
                <button
                  type="button"
                  className="primary compact"
                  data-testid="tp-to-step-3"
                  onClick={() => setStep(3)}
                >
                  Proceed to Step 3 <ChevronRight size={15} aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="occ-tp-step" data-testid="tp-step-3">
              <span className="eyebrow">Step 3 · Three Candidate Moves ({candidates.length} / 3)</span>
              <h2>Pick 1 to 3 Candidate Moves</h2>
              <p>
                Have another look at the chessboard and decide on 1 to 3 candidate moves that you will calculate deeper. Forcing moves from Step 2 can be chosen too.
              </p>
              <div className="occ-move-chip-grid is-dense" role="group" aria-label="All legal candidate moves">
                {allLegalMoves.map((mv) => {
                  const picked = candidates.includes(mv.san);
                  const wasForcing = selectedForcing.includes(mv.san);
                  return (
                    <button
                      key={mv.uci}
                      type="button"
                      data-testid={`tp-cand-${mv.san}`}
                      className={`occ-move-chip${picked ? ' is-selected' : ''}${wasForcing ? ' is-flagged' : ''}`}
                      aria-pressed={picked}
                      onClick={() => toggleCandidate(mv.san)}
                    >
                      <strong>{mv.san}</strong>
                    </button>
                  );
                })}
              </div>
              <div className="button-row">
                <button
                  type="button"
                  className="primary compact"
                  data-testid="tp-to-step-4"
                  disabled={candidates.length === 0}
                  onClick={() => {
                    if (!finalMove && candidates[0]) setFinalMove({ san: candidates[0] });
                    setStep(4);
                  }}
                >
                  Proceed to Step 4 <ChevronRight size={15} aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="occ-tp-step" data-testid="tp-step-4">
              <span className="eyebrow">Step 4 · Evaluation &amp; Final Choice</span>
              <h2>Evaluate your candidates</h2>
              <p>
                Calculate your candidate move(s) deeply, click an evaluation symbol for each candidate below, and choose your final move (or play it on the board).
              </p>
              <div className="occ-tp-eval-list">
                {candidates.map((san) => (
                  <div className="occ-tp-eval-row" key={san}>
                    <div className="occ-tp-eval-head">
                      <strong>{san}</strong>
                      <button
                        type="button"
                        className={`occ-final-pick-btn${finalMove?.san === san ? ' is-active' : ''}`}
                        onClick={() => setFinalMove({ san })}
                      >
                        {finalMove?.san === san ? '✓ Final Move' : 'Pick as Final Move'}
                      </button>
                    </div>
                    <div className="occ-eval-symbol-row" role="group" aria-label={`Evaluation for ${san}`}>
                      {EVAL_SYMBOLS.map((item) => (
                        <button
                          key={item.symbol}
                          type="button"
                          title={item.label}
                          className={`occ-eval-btn${candidateEvals[san] === item.symbol ? ' is-active' : ''}`}
                          aria-pressed={candidateEvals[san] === item.symbol}
                          onClick={() => setEvalForCandidate(san, item.symbol)}
                        >
                          {item.symbol}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              {finalMove && (
                <div className="occ-tp-callout">
                  Selected final move: <strong>{finalMove.san}</strong>
                </div>
              )}
              <div className="button-row">
                <button
                  type="button"
                  className="primary compact"
                  data-testid="tp-submit-eval"
                  disabled={!allCandidatesRated}
                  onClick={evaluateWithStockfish}
                >
                  <Cpu size={15} aria-hidden="true" /> See Stockfish Feedback
                </button>
              </div>
            </div>
          )}

          {step === 5 && (
            <div className="occ-tp-step" data-testid="tp-feedback">
              <span className="eyebrow">Stockfish Feedback</span>
              {evaluating || !sfResults ? (
                <p className="occ-drill-sub">Stockfish is evaluating your final move and candidates…</p>
              ) : (
                <>
                  <div className="occ-tp-compare-grid">
                    <div className="occ-tp-metric-card">
                      <span>Your move</span>
                      <strong>{sfResults.userMove.san}</strong>
                      <small>{sfResults.userMove.score} ({sfResults.userMove.symbol})</small>
                    </div>
                    <div className="occ-tp-metric-card is-sf">
                      <span>SF move</span>
                      <strong>{sfResults.sfMove.san}</strong>
                      <small>{sfResults.sfMove.score} ({sfResults.sfMove.symbol})</small>
                    </div>
                  </div>

                  <div className="occ-tp-eval-compare">
                    <div>
                      <h3>Your Candidates Evals</h3>
                      <ul>
                        {sfResults.candidateAccuracy.map((row) => (
                          <li key={`u-${row.san}`}>
                            <strong>{row.san}</strong> : <span className="occ-sym-badge">{row.userSym}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <h3>SF Candidates Evals</h3>
                      <ul>
                        {sfResults.candidateAccuracy.map((row) => (
                          <li key={`sf-${row.san}`}>
                            <strong>{row.san}</strong> : <span className="occ-sym-badge is-sf">{row.sfSym}</span> <small>({row.sfScore})</small>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  <div className="occ-tp-callout">
                    <div>
                      <strong>Prophylaxis note:</strong> {pos.prophylaxisNote}
                      {prophylaxisMove ? ` (You played ${prophylaxisMove.san}; key opponent idea: ${pos.prophylaxisBestSan}.)` : ''}
                    </div>
                  </div>

                  <div className="button-row">
                    <button
                      type="button"
                      className="primary compact"
                      data-testid="tp-next-after-feedback"
                      onClick={() => resetForPosition((index + 1) % THINKING_PROCESS_BANK.length)}
                    >
                      Next Position <ArrowRight size={15} aria-hidden="true" />
                    </button>
                    {onNavigate && (
                      <button type="button" className="secondary compact" onClick={() => onNavigate('/analysis')}>
                        Open Analysis Board
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
