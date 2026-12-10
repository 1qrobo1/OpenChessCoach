import { useEffect, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { BookOpen, Cpu, RotateCcw } from 'lucide-react';
import { Board } from './Board.jsx';
import { START_FEN } from '../state/library.js';
import { ELITE_OPENING_BOOK_FALLBACK } from '../data/advanced-drills-bank.js';
import { pickWeightedOpeningMove } from '../utils/drill-engines.js';
import { requestBotMove } from '../api/client.js';

function fenKey(fen) {
  return String(fen || '').trim().split(/\s+/).slice(0, 4).join(' ');
}

export function EliteOpeningPlay() {
  const [userColor, setUserColor] = useState('w');
  const [fen, setFen] = useState(START_FEN);
  const [movesLog, setMovesLog] = useState([]);
  const [thinking, setThinking] = useState(false);
  const [statusText, setStatusText] = useState('Play your opening move. The opponent replies weighted by Elite Masters frequencies.');
  const [lastBookStats, setLastBookStats] = useState([]);
  const [boardRev, setBoardRev] = useState(0);
  const abortRef = useRef(null);

  useEffect(() => () => { abortRef.current?.abort(); }, []);

  const fetchEliteReplies = async (targetFen, signal) => {
    try {
      const token = localStorage.getItem('openchesscoach.lichessToken')?.trim();
      const headers = { Accept: 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const params = new URLSearchParams({ fen: targetFen, moves: '8', topGames: '0', recentGames: '0' });
      const res = await fetch(`https://explorer.lichess.org/masters?${params}`, { headers, credentials: 'omit', signal });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.moves) && data.moves.length > 0) {
          return { moves: data.moves, source: 'Elite Masters Explorer' };
        }
      }
    } catch (_err) { /* fall back to local weighted elite book */ }
    const fallback = ELITE_OPENING_BOOK_FALLBACK[fenKey(targetFen)] || [];
    return { moves: fallback, source: 'Elite Masters Book' };
  };

  const triggerBotReply = async (currentFen) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setThinking(true);
    try {
      const { moves, source } = await fetchEliteReplies(currentFen, controller.signal);
      if (controller.signal.aborted) return;

      const chess = new Chess(currentFen);
      if (chess.isGameOver()) {
        setStatusText('Game over.');
        return;
      }

      const picked = pickWeightedOpeningMove(moves);
      if (picked) {
        const played = picked.uci
          ? chess.move({ from: picked.uci.slice(0, 2), to: picked.uci.slice(2, 4), promotion: picked.uci[4] })
          : chess.move(picked.san);
        if (played) {
          setFen(chess.fen());
          setMovesLog((prev) => [...prev, played.san]);
          setLastBookStats(moves.slice(0, 5));
          setStatusText(`Computer played ${played.san} (${picked.probability}% frequency in ${source}).`);
          return;
        }
      }

      // Out of opening book: smoothly hand over to Maia / engine reply
      try {
        const bot = await requestBotMove({ fen: currentFen, personaId: 'maia_1900', targetElo: 2000 }, { signal: controller.signal });
        if (controller.signal.aborted) return;
        const uci = bot?.uci || bot?.move;
        if (uci) {
          const played = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
          if (played) {
            setFen(chess.fen());
            setMovesLog((prev) => [...prev, played.san]);
            setLastBookStats([]);
            setStatusText(`Out of book — computer played ${played.san} via engine.`);
            return;
          }
        }
      } catch (_err) {
        const legal = chess.moves({ verbose: true });
        if (legal.length) {
          const fallbackMove = legal[0];
          chess.move(fallbackMove);
          setFen(chess.fen());
          setMovesLog((prev) => [...prev, fallbackMove.san]);
          setStatusText(`Out of book — computer played ${fallbackMove.san}.`);
        }
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setThinking(false);
      }
    }
  };

  const startNewGame = (nextColor = userColor) => {
    abortRef.current?.abort();
    setUserColor(nextColor);
    setFen(START_FEN);
    setMovesLog([]);
    setLastBookStats([]);
    setBoardRev((r) => r + 1);
    setStatusText(
      nextColor === 'w'
        ? 'Your move as White. Computer replies weighted by Elite Masters frequencies.'
        : 'Computer is opening as White using Elite Masters frequencies…'
    );
    if (nextColor === 'b') {
      void triggerBotReply(START_FEN);
    }
  };

  const handleUserMove = (move, nextFen) => {
    if (thinking) return;
    setFen(nextFen);
    setMovesLog((prev) => [...prev, move.san]);
    void triggerBotReply(nextFen);
  };

  const currentTurn = (() => {
    try { return new Chess(fen).turn(); } catch (_err) { return 'w'; }
  })();

  return (
    <section className="panel occ-elite-opening-play" data-testid="elite-opening-trainer">
      <div className="occ-drill-head-top">
        <div>
          <span className="eyebrow"><BookOpen size={13} aria-hidden="true" /> Opening Trainer · Play vs Elite Frequency Bot</span>
          <h3>Realistic human opening sparring</h3>
          <p className="occ-drill-sub">
            The computer always selects its opening replies weighted proportionally to how often strong masters play them in the elite database.
          </p>
        </div>
        <div className="occ-segmented" role="group" aria-label="Play as color">
          <button type="button" className={userColor === 'w' ? 'primary compact' : 'secondary compact'} onClick={() => startNewGame('w')}>Play White</button>
          <button type="button" className={userColor === 'b' ? 'primary compact' : 'secondary compact'} onClick={() => startNewGame('b')}>Play Black</button>
          <button type="button" className="ghost compact" onClick={() => startNewGame(userColor)}>
            <RotateCcw size={14} aria-hidden="true" /> Reset
          </button>
        </div>
      </div>

      <div className="occ-drill-grid" style={{ marginTop: 14 }}>
        <div className="occ-drill-board-col">
          <div className="occ-drill-board-frame">
            <Board
              key={`elite-play-${boardRev}`}
              fen={fen}
              orientation={userColor}
              interactive={!thinking && currentTurn === userColor}
              onMove={handleUserMove}
            />
          </div>
        </div>

        <div className="occ-drill-panel panel">
          <span className="eyebrow"><Cpu size={12} aria-hidden="true" /> Live Database Feed</span>
          <p className="occ-drill-sub" data-testid="elite-opening-status">{thinking ? 'Sampling elite database frequencies…' : statusText}</p>

          {movesLog.length > 0 && (
            <div className="occ-pgn-card">
              <span className="eyebrow">Current Line</span>
              <p className="occ-pgn-text">
                {movesLog.map((m, idx) => (idx % 2 === 0 ? `${Math.floor(idx / 2) + 1}. ${m}` : m)).join(' ')}
              </p>
            </div>
          )}

          {lastBookStats.length > 0 && (
            <div className="occ-book-freq-list">
              <span className="eyebrow">Master Frequency Distribution</span>
              {(() => {
                const sum = lastBookStats.reduce((a, b) => a + Number(b.white || 0) + Number(b.draws || 0) + Number(b.black || 0), 0) || 1;
                return lastBookStats.map((m) => {
                  const total = Number(m.white || 0) + Number(m.draws || 0) + Number(m.black || 0);
                  const pct = Math.round((total / sum) * 100);
                  return (
                    <div className="occ-bar-row" key={m.uci || m.san}>
                      <div className="occ-bar-head">
                        <strong>{m.san}</strong>
                        <span>{pct}% ({total.toLocaleString()} games)</span>
                      </div>
                      <div className="occ-bar-track"><i style={{ width: `${pct}%` }} /></div>
                    </div>
                  );
                });
              })()}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
