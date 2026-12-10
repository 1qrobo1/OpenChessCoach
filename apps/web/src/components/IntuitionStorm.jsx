import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { Flame, Play, RotateCcw, Timer, Trophy } from 'lucide-react';
import { Board } from './Board.jsx';
import { fetchOfflinePuzzles } from '../api/client.js';
import { normalizePublicWoodpeckerPuzzles } from '../state/training.js';
import { playPuzzleResultFeedback } from '../utils/audio.js';

const STORM_SECONDS = 180;
const BEST_SCORE_KEY = 'openchesscoach.intuitionStormBest';

function readBestScore() {
  try { return Math.max(0, Number(localStorage.getItem(BEST_SCORE_KEY) || 0)); } catch (_err) { return 0; }
}

function formatClock(sec) {
  const safe = Math.max(0, Math.floor(sec));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`;
}

export function IntuitionStorm() {
  const [pool, setPool] = useState([]);
  const [poolLoading, setPoolLoading] = useState(true);
  useEffect(() => {
    let alive = true;
    fetchOfflinePuzzles(40)
      .then((data) => { if (alive) setPool(normalizePublicWoodpeckerPuzzles(data.puzzles)); })
      .catch(() => {})
      .finally(() => { if (alive) setPoolLoading(false); });
    return () => { alive = false; };
  }, []);

  const [phase, setPhase] = useState('ready'); // 'ready' | 'running' | 'finished'
  const [secondsLeft, setSecondsLeft] = useState(STORM_SECONDS);
  const [cursor, setCursor] = useState(0);
  const [goodMoves, setGoodMoves] = useState(0);
  const [attempts, setAttempts] = useState(0);
  const [streak, setStreak] = useState(0);
  const [bestStreak, setBestStreak] = useState(0);
  const [bestScore, setBestScore] = useState(readBestScore);
  const [flash, setFlash] = useState(null); // null | 'good' | 'miss'
  const [boardRev, setBoardRev] = useState(0);
  const advanceTimerRef = useRef(null);

  const current = pool.length ? pool[cursor % pool.length] : null;

  useEffect(() => () => { window.clearTimeout(advanceTimerRef.current); }, []);

  useEffect(() => {
    if (phase !== 'running') return undefined;
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          setPhase('finished');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [phase]);

  useEffect(() => {
    if (phase === 'finished' && goodMoves > bestScore) {
      setBestScore(goodMoves);
      try { localStorage.setItem(BEST_SCORE_KEY, String(goodMoves)); } catch (_err) { /* ignore */ }
    }
  }, [phase, goodMoves, bestScore]);

  const startStorm = () => {
    if (!pool.length) return;
    window.clearTimeout(advanceTimerRef.current);
    setPhase('running');
    setSecondsLeft(STORM_SECONDS);
    setCursor(Math.floor(Math.random() * pool.length));
    setGoodMoves(0);
    setAttempts(0);
    setStreak(0);
    setBestStreak(0);
    setFlash(null);
    setBoardRev((r) => r + 1);
  };

  const handleMove = (move, nextFen) => {
    if (phase !== 'running' || !current || flash) return;
    const playedUci = `${move.from}${move.to}${move.promotion || ''}`.toLowerCase();
    const expectedUci = String(current.answerUci || current.solution?.[0] || '').toLowerCase();
    let isMate = false;
    try { isMate = new Chess(nextFen).isCheckmate(); } catch (_err) { /* ignore */ }
    const ok = playedUci === expectedUci || isMate;

    playPuzzleResultFeedback(ok);
    setFlash(ok ? 'good' : 'miss');
    setAttempts((a) => a + 1);
    if (ok) {
      setGoodMoves((g) => g + 1);
      setStreak((s) => {
        const next = s + 1;
        setBestStreak((b) => Math.max(b, next));
        return next;
      });
    } else {
      setStreak(0);
    }

    advanceTimerRef.current = window.setTimeout(() => {
      setFlash(null);
      setCursor((c) => (c + 1) % pool.length);
      setBoardRev((r) => r + 1);
    }, 340);
  };

  const accuracy = attempts ? Math.round((goodMoves / attempts) * 100) : 0;

  if (poolLoading || !pool.length) {
    return (
      <section className="page occ-drill-page" data-testid="intuition-storm-page">
        <header className="occ-drill-head panel">
          <div className="occ-drill-head-top">
            <div>
              <span className="eyebrow"><Flame size={13} aria-hidden="true" /> Intuition Storm · 3-Minute Blitz</span>
              <h1>Trust your instincts against the clock.</h1>
              <p className="occ-drill-sub">Find as many strong moves across random Lichess tactics as you can in 3 minutes.</p>
            </div>
          </div>
        </header>
        <section className="panel empty-state">
          <h3>{poolLoading ? 'Loading Lichess puzzles…' : 'Puzzle bank unavailable'}</h3>
          <p>{poolLoading ? 'Fetching the downloaded Lichess CC0 puzzle bank.' : 'Could not load the offline Lichess puzzle bank. Check your connection and retry.'}</p>
        </section>
      </section>
    );
  }

  return (
    <section className="page occ-drill-page" data-testid="intuition-storm-page">
      <header className="occ-drill-head panel">
        <div className="occ-drill-head-top">
          <div>
            <span className="eyebrow"><Flame size={13} aria-hidden="true" /> Intuition Storm · 3-Minute Blitz</span>
            <h1>Trust your instincts against the clock.</h1>
            <p className="occ-drill-sub">Find as many strong moves across random tactical, quiet, and endgame positions as you can in 3 minutes.</p>
          </div>
          <div className="occ-drill-stats-strip">
            <div><span><Timer size={12} aria-hidden="true" /> Clock</span><strong data-testid="storm-clock">{formatClock(secondsLeft)}</strong></div>
            <div><span>Good Moves</span><strong data-testid="storm-score">{goodMoves}</strong></div>
            <div><span>Streak</span><strong>{streak}</strong></div>
            <div><span><Trophy size={12} aria-hidden="true" /> Best</span><strong>{bestScore}</strong></div>
          </div>
        </div>
      </header>

      <div className="occ-drill-grid">
        <div className="occ-drill-board-col">
          <div className={`occ-drill-board-frame${flash === 'good' ? ' is-flash-good' : flash === 'miss' ? ' is-flash-miss' : ''}`}>
            <Board
              key={`${current.puzzleKey}-${boardRev}`}
              fen={current.prevFen}
              orientation={current.color === 'b' ? 'b' : 'w'}
              interactive={phase === 'running' && !flash}
              onMove={handleMove}
            />
          </div>
        </div>

        <div className="occ-drill-panel panel">
          {phase === 'ready' && (
            <div className="occ-tp-step" data-testid="storm-ready">
              <span className="eyebrow">3:00 Rapid Challenge</span>
              <h2>Ready to test your intuition?</h2>
              <p>
                Every move immediately scores and jumps to the next random position. Aim for fast, accurate pattern recognition across {pool.length} positions.
              </p>
              <div className="button-row">
                <button type="button" className="primary compact" data-testid="storm-start-btn" onClick={startStorm}>
                  <Play size={15} aria-hidden="true" /> Start 3:00 Storm
                </button>
              </div>
            </div>
          )}

          {phase === 'running' && (
            <div className="occ-tp-step" data-testid="storm-running">
              <span className="eyebrow">{current.color === 'b' ? 'Black' : 'White'} to play</span>
              <h2>Find the strongest move</h2>
              <p className="occ-drill-sub">{current.source || 'Random training position'}</p>
              <div className="occ-tp-compare-grid">
                <div className="occ-tp-metric-card">
                  <span>Accuracy</span>
                  <strong>{accuracy}%</strong>
                  <small>{goodMoves} / {attempts}</small>
                </div>
                <div className="occ-tp-metric-card">
                  <span>Best Streak</span>
                  <strong>{bestStreak}</strong>
                  <small>current: {streak}</small>
                </div>
              </div>
              <div className="button-row">
                <button type="button" className="secondary compact" onClick={() => { setCursor((c) => (c + 1) % pool.length); setBoardRev((r) => r + 1); }}>
                  Skip Position
                </button>
                <button type="button" className="ghost compact" onClick={() => setPhase('finished')}>
                  End Run
                </button>
              </div>
            </div>
          )}

          {phase === 'finished' && (
            <div className="occ-tp-step" data-testid="storm-finished">
              <span className="eyebrow">Storm Complete</span>
              <h2>{goodMoves} good moves in 3 minutes</h2>
              <p>
                Accuracy: <strong>{accuracy}%</strong> ({goodMoves} of {attempts} attempts) · Best streak: <strong>{bestStreak}</strong> · All-time best: <strong>{bestScore}</strong>.
              </p>
              <div className="button-row">
                <button type="button" className="primary compact" data-testid="storm-restart-btn" onClick={startStorm}>
                  <RotateCcw size={15} aria-hidden="true" /> Play Again
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
