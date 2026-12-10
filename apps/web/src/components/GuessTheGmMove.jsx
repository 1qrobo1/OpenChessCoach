import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight, Award, Globe, Lightbulb, RefreshCw, RotateCcw, Search, Sparkles, Trophy
} from 'lucide-react';
import { Board } from './Board.jsx';
import {
  CURATED_GM_GAMES,
  LIVE_GM_ROSTER,
  parseGmGameForGuessing,
  scoreGmGuess
} from '../data/gm-games-bank.js';
import { analyzePosition, fetchLiveGmGames, fetchTitledGmRoster } from '../api/client.js';

export function GuessTheGmMove({ onNavigate }) {
  const curatedGames = useMemo(
    () => CURATED_GM_GAMES.map(parseGmGameForGuessing).filter(Boolean),
    []
  );
  const [sourceTab, setSourceTab] = useState('curated'); // 'curated' | 'live'
  const [selectedGmPlayer, setSelectedGmPlayer] = useState(LIVE_GM_ROSTER[0].id);
  const [liveGames, setLiveGames] = useState([]);
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveError, setLiveError] = useState('');
  const [liveSourceLabel, setLiveSourceLabel] = useState('');
  const [gmSearchQuery, setGmSearchQuery] = useState('');
  const [gmDirectoryMatches, setGmDirectoryMatches] = useState([]);
  const [gmDirectoryTotal, setGmDirectoryTotal] = useState(1600);
  const liveRequestRef = useRef(null);

  const [openingFilter, setOpeningFilter] = useState('all');
  const sfRequestRef = useRef(null);

  const rawCatalog = sourceTab === 'live' && liveGames.length ? liveGames : curatedGames;
  const availableOpenings = useMemo(() => {
    const names = new Set();
    for (const g of rawCatalog) {
      if (g.opening) names.add(g.opening);
    }
    return [...names].sort();
  }, [rawCatalog]);

  const activeCatalog = useMemo(() => {
    if (openingFilter === 'all') return rawCatalog;
    const filtered = rawCatalog.filter((g) => g.opening === openingFilter);
    return filtered.length ? filtered : rawCatalog;
  }, [rawCatalog, openingFilter]);

  const [selectedGameId, setSelectedGameId] = useState(() => curatedGames[0]?.id || '');

  const activeGame = useMemo(() => (
    activeCatalog.find((g) => g.id === selectedGameId) || activeCatalog[0] || null
  ), [activeCatalog, selectedGameId]);

  const [guessIndex, setGuessIndex] = useState(0);
  const [phase, setPhase] = useState('guessing'); // 'guessing' | 'feedback' | 'complete'
  const [usedHint, setUsedHint] = useState(false);
  const [lastResult, setLastResult] = useState(null);
  const [boardFen, setBoardFen] = useState('');
  const [boardRev, setBoardRev] = useState(0);
  const [stats, setStats] = useState({
    totalPoints: 0,
    exact: 0,
    attempts: 0,
    streak: 0,
    bestStreak: 0,
    userGoodMoves: 0,
    gmGoodMoves: 0
  });

  const currentDecision = activeGame?.guessPlies?.[guessIndex] || null;
  const previousPly = useMemo(() => {
    if (!activeGame || !currentDecision || currentDecision.ply <= 0) return null;
    return activeGame.plies[currentDecision.ply - 1] || null;
  }, [activeGame, currentDecision]);

  useEffect(() => () => {
    liveRequestRef.current?.abort();
    sfRequestRef.current?.abort();
  }, []);

  useEffect(() => {
    if (!activeGame) return;
    sfRequestRef.current?.abort();
    setGuessIndex(0);
    setPhase('guessing');
    setUsedHint(false);
    setLastResult(null);
    setBoardFen(activeGame.guessPlies[0]?.fenBefore || '');
    setBoardRev((r) => r + 1);
    setStats({ totalPoints: 0, exact: 0, attempts: 0, streak: 0, bestStreak: 0, userGoodMoves: 0, gmGoodMoves: 0 });
  }, [activeGame?.id]);

  useEffect(() => {
    const q = gmSearchQuery.trim();
    if (!q) {
      setGmDirectoryMatches([]);
      return undefined;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetchTitledGmRoster({ query: q, limit: 12, signal: controller.signal })
        .then((data) => {
          if (controller.signal.aborted) return;
          setGmDirectoryMatches(Array.isArray(data?.players) ? data.players : []);
          if (Number(data?.catalogSize) > 0) setGmDirectoryTotal(Number(data.catalogSize));
        })
        .catch(() => {});
    }, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [gmSearchQuery]);

  const loadOnlineGmGames = async (playerId = selectedGmPlayer) => {
    liveRequestRef.current?.abort();
    const controller = new AbortController();
    liveRequestRef.current = controller;
    setLiveLoading(true);
    setLiveError('');
    try {
      const data = await fetchLiveGmGames(playerId, { max: 12, signal: controller.signal });
      const parsed = (data.games || []).map(parseGmGameForGuessing).filter(Boolean);
      if (!parsed.length) throw new Error(`No playable classical/rapid games returned for ${playerId}.`);
      setLiveGames(parsed);
      setLiveSourceLabel(`${data.source || 'Chess.com Public GM Archives'} · ${playerId}`);
      setSourceTab('live');
      setSelectedGameId(parsed[0].id);
    } catch (error) {
      if (error.name !== 'AbortError') {
        setLiveError(error.message || 'Could not load live GM games right now.');
      }
    } finally {
      if (liveRequestRef.current === controller) {
        liveRequestRef.current = null;
        setLiveLoading(false);
      }
    }
  };

  const gradeAgainstStockfish = async (decision, playedUci, matchedGm) => {
    sfRequestRef.current?.abort();
    const controller = new AbortController();
    sfRequestRef.current = controller;
    try {
      const data = await analyzePosition(decision.fenBefore, { depth: 12, multiPv: 3, signal: controller.signal });
      if (controller.signal.aborted) return;
      const topUcis = new Set();
      if (data?.bestMoveUci) topUcis.add(String(data.bestMoveUci).toLowerCase());
      const lines = Array.isArray(data?.lines) ? data.lines : (Array.isArray(data?.pvs) ? data.pvs : []);
      const topCp = Number(lines[0]?.rawCp ?? data?.rawCp);
      for (const line of lines.slice(0, 3)) {
        const uci = String(line?.bestMoveUci || line?.uci || line?.pv?.[0] || '').toLowerCase();
        const lineCp = Number(line?.rawCp);
        if (uci && (!Number.isFinite(topCp) || !Number.isFinite(lineCp) || Math.abs(topCp - lineCp) <= 45)) {
          topUcis.add(uci);
        }
      }
      const gmUci = String(decision.uci || '').toLowerCase();
      const userUci = String(playedUci || '').toLowerCase();
      const gmIsGood = !topUcis.size || topUcis.has(gmUci);
      const userIsGood = Boolean(userUci) && (topUcis.has(userUci) || (matchedGm && gmIsGood));
      setLastResult((prev) => prev ? {
        ...prev,
        sfBestUci: data?.bestMoveUci || '',
        sfScore: data?.score || '',
        userSfGood: userIsGood,
        gmSfGood: gmIsGood,
        sfChecking: false
      } : prev);
      setStats((prev) => ({
        ...prev,
        userGoodMoves: prev.userGoodMoves + (userIsGood ? 1 : 0),
        gmGoodMoves: prev.gmGoodMoves + (gmIsGood ? 1 : 0)
      }));
    } catch (_err) {
      if (controller.signal.aborted) return;
      const userIsGood = Boolean(matchedGm);
      setLastResult((prev) => prev ? { ...prev, userSfGood: userIsGood, gmSfGood: true, sfChecking: false } : prev);
      setStats((prev) => ({
        ...prev,
        userGoodMoves: prev.userGoodMoves + (userIsGood ? 1 : 0),
        gmGoodMoves: prev.gmGoodMoves + 1
      }));
    }
  };

  const handleBoardMove = (move) => {
    if (!currentDecision || phase !== 'guessing') return;
    const playedUci = `${move.from}${move.to}${move.promotion || ''}`;
    const verdict = scoreGmGuess({
      playedUci,
      playedSan: move.san,
      expectedMove: currentDecision,
      usedHint
    });
    setLastResult({
      ...verdict,
      playedSan: move.san,
      playedUci,
      gmSan: currentDecision.san,
      gmUci: currentDecision.uci,
      note: currentDecision.note,
      sfChecking: true
    });
    setBoardFen(currentDecision.fenAfter);
    setPhase('feedback');
    setStats((prev) => {
      const nextStreak = verdict.matched ? prev.streak + 1 : 0;
      return {
        ...prev,
        totalPoints: prev.totalPoints + verdict.points,
        exact: prev.exact + (verdict.matched ? 1 : 0),
        attempts: prev.attempts + 1,
        streak: nextStreak,
        bestStreak: Math.max(prev.bestStreak, nextStreak)
      };
    });
    gradeAgainstStockfish(currentDecision, playedUci, verdict.matched);
  };

  const revealGmMove = () => {
    if (!currentDecision || phase !== 'guessing') return;
    setLastResult({
      matched: false,
      points: 0,
      label: `GM played ${currentDecision.san}`,
      playedSan: '',
      playedUci: '',
      gmSan: currentDecision.san,
      gmUci: currentDecision.uci,
      note: currentDecision.note,
      sfChecking: true
    });
    setBoardFen(currentDecision.fenAfter);
    setPhase('feedback');
    setStats((prev) => ({ ...prev, attempts: prev.attempts + 1, streak: 0 }));
    gradeAgainstStockfish(currentDecision, '', false);
  };

  const nextDecision = () => {
    if (!activeGame) return;
    sfRequestRef.current?.abort();
    const nextIdx = guessIndex + 1;
    if (nextIdx >= activeGame.guessPlies.length) {
      setPhase('complete');
      return;
    }
    setGuessIndex(nextIdx);
    setPhase('guessing');
    setUsedHint(false);
    setLastResult(null);
    setBoardFen(activeGame.guessPlies[nextIdx].fenBefore);
    setBoardRev((r) => r + 1);
  };

  const restartGame = () => {
    if (!activeGame) return;
    sfRequestRef.current?.abort();
    setGuessIndex(0);
    setPhase('guessing');
    setUsedHint(false);
    setLastResult(null);
    setBoardFen(activeGame.guessPlies[0]?.fenBefore || '');
    setBoardRev((r) => r + 1);
    setStats({ totalPoints: 0, exact: 0, attempts: 0, streak: 0, bestStreak: 0, userGoodMoves: 0, gmGoodMoves: 0 });
  };

  const accuracyPct = stats.attempts > 0 ? Math.round((stats.totalPoints / (stats.attempts * 100)) * 100) : 0;
  const activeFen = boardFen || currentDecision?.fenBefore || activeGame?.plies?.[0]?.fenBefore || '';
  const arrows = [];
  if (phase === 'guessing' && usedHint && currentDecision) {
    arrows.push({ from: currentDecision.from, to: currentDecision.from, type: 'hint' });
  } else if (phase === 'feedback' && currentDecision) {
    arrows.push({ from: currentDecision.from, to: currentDecision.to, type: 'best' });
  }

  return (
    <section className="gm-trainer" data-testid="guess-gm-trainer">
      <div className="gm-source-bar panel">
        <div className="gm-source-tabs" role="tablist" aria-label="GM game database source">
          <button
            type="button"
            role="tab"
            aria-selected={sourceTab === 'curated'}
            className={sourceTab === 'curated' ? 'primary compact' : 'secondary compact'}
            data-testid="gm-source-curated"
            onClick={() => {
              setSourceTab('curated');
              if (curatedGames[0]) setSelectedGameId(curatedGames[0].id);
            }}
          >
            <Trophy size={14} aria-hidden="true" />
            <span>Classics ({curatedGames.length})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sourceTab === 'live'}
            className={sourceTab === 'live' ? 'primary compact' : 'secondary compact'}
            data-testid="gm-source-live"
            onClick={() => {
              setSourceTab('live');
              if (!liveGames.length && !liveLoading) loadOnlineGmGames(selectedGmPlayer);
            }}
          >
            <Globe size={14} aria-hidden="true" />
            <span>Online Live GMs</span>
          </button>
        </div>

        <div className="gm-live-controls">
          <label className="sr-only" htmlFor="gm-player-select">Choose Grandmaster</label>
          <select
            id="gm-player-select"
            data-testid="gm-player-select"
            value={selectedGmPlayer}
            onChange={(e) => {
              const nextPlayer = e.target.value;
              setSelectedGmPlayer(nextPlayer);
              if (sourceTab === 'live') loadOnlineGmGames(nextPlayer);
            }}
          >
            {LIVE_GM_ROSTER.map((gm) => (
              <option key={gm.id} value={gm.id}>{gm.title} {gm.name}</option>
            ))}
          </select>
          <label className="sr-only" htmlFor="gm-opening-filter">Filter by opening</label>
          <select
            id="gm-opening-filter"
            data-testid="gm-opening-filter"
            value={openingFilter}
            onChange={(e) => setOpeningFilter(e.target.value)}
          >
            <option value="all">All Openings ({rawCatalog.length})</option>
            {availableOpenings.map((op) => (
              <option key={op} value={op}>{op}</option>
            ))}
          </select>
          <div className="gm-search-wrap">
            <Search size={13} aria-hidden="true" />
            <input
              type="search"
              data-testid="gm-directory-search"
              value={gmSearchQuery}
              onChange={(e) => setGmSearchQuery(e.target.value)}
              placeholder={`Search ${gmDirectoryTotal.toLocaleString()}+ titled GMs…`}
              aria-label="Search Chess.com titled Grandmaster directory"
            />
          </div>
          <button
            type="button"
            className="secondary compact"
            data-testid="gm-fetch-live"
            disabled={liveLoading}
            onClick={() => loadOnlineGmGames(selectedGmPlayer)}
          >
            <RefreshCw size={13} aria-hidden="true" />
            <span>{liveLoading ? 'Fetching…' : 'Load Live Games'}</span>
          </button>
        </div>
      </div>

      {gmDirectoryMatches.length > 0 && (
        <div className="gm-directory-results panel" data-testid="gm-directory-results" role="region" aria-label="Matching titled Grandmasters">
          <span className="eyebrow">Matching titled GMs — tap to load games</span>
          <div className="gm-directory-chips">
            {gmDirectoryMatches.map((username) => (
              <button
                key={username}
                type="button"
                className="secondary compact"
                onClick={() => {
                  setSelectedGmPlayer(username);
                  setGmSearchQuery('');
                  setGmDirectoryMatches([]);
                  loadOnlineGmGames(username);
                }}
              >
                GM {username}
              </button>
            ))}
          </div>
        </div>
      )}

      {liveError && <p className="error" role="alert">{liveError}</p>}

      <div className="gm-workspace">
        <aside className="gm-game-list panel" aria-label="Grandmaster game library">
          <div className="gm-list-head">
            <strong>{sourceTab === 'live' ? (liveSourceLabel || 'Live GM Games') : 'Curated Master Games'}</strong>
            <span>{activeCatalog.length} games</span>
          </div>
          <div className="gm-list-items">
            {activeCatalog.map((game) => {
              const active = activeGame?.id === game.id;
              return (
                <button
                  type="button"
                  key={game.id}
                  data-testid={`gm-game-${game.id}`}
                  className={`gm-game-item${active ? ' is-active' : ''}`}
                  onClick={() => setSelectedGameId(game.id)}
                >
                  <div className="gm-game-item-top">
                    <span className="gm-eco-tag">{game.eco || 'GM'}</span>
                    <span className="gm-game-year">{game.year || ''} · {game.result}</span>
                  </div>
                  <strong>{game.title}</strong>
                  <small>{game.opening} · {game.guessPlies.length} decisions</small>
                </button>
              );
            })}
          </div>
        </aside>

        {activeGame && (
          <div className="gm-stage">
            <div className="gm-board-col">
              <div className="gm-board-meta">
                <strong>{activeGame.title}</strong>
                <span>{activeGame.opening}{activeGame.year ? ` · ${activeGame.year}` : ''}</span>
              </div>
              <div className="gm-board-frame">
                <Board
                  key={`${activeGame.id}-${guessIndex}-${boardRev}`}
                  fen={activeFen}
                  orientation={activeGame.playSide}
                  interactive={phase === 'guessing'}
                  onMove={handleBoardMove}
                  arrows={arrows}
                  lastMove={previousPly ? { from: previousPly.from, to: previousPly.to } : null}
                  hintSquare={phase === 'guessing' && usedHint && currentDecision ? currentDecision.from : null}
                />
              </div>
            </div>

            <div className="gm-coach-col panel">
              <div className="gm-score-strip" data-testid="gm-score-strip">
                <div>
                  <span>Move</span>
                  <strong>{Math.min(guessIndex + 1, activeGame.guessPlies.length)} / {activeGame.guessPlies.length}</strong>
                </div>
                <div>
                  <span>GM Match</span>
                  <strong>{accuracyPct}%</strong>
                </div>
                <div>
                  <span>Your Good (SF)</span>
                  <strong data-testid="gm-your-sf-good">{stats.userGoodMoves}/{stats.attempts}</strong>
                </div>
                <div>
                  <span>GM Good (SF)</span>
                  <strong data-testid="gm-gm-sf-good">{stats.gmGoodMoves}/{stats.attempts}</strong>
                </div>
              </div>

              {phase === 'complete' ? (
                <div className="gm-complete-card" data-testid="gm-game-complete">
                  <span className="eyebrow"><Award size={13} aria-hidden="true" /> Game Complete</span>
                  <h3>{accuracyPct}% alignment with {activeGame.playSide === 'w' ? activeGame.white : activeGame.black}</h3>
                  <p>
                    You found <strong>{stats.exact}</strong> exact GM move{stats.exact === 1 ? '' : 's'} out of {stats.attempts} decisions (best streak: {stats.bestStreak}).
                    Compared to Stockfish’s top moves: <strong>You {stats.userGoodMoves}/{stats.attempts}</strong> vs <strong>GM {stats.gmGoodMoves}/{stats.attempts}</strong>.
                  </p>
                  <div className="button-row">
                    <button type="button" className="primary compact" onClick={restartGame}>
                      <RotateCcw size={14} aria-hidden="true" /> Replay Game
                    </button>
                    {onNavigate && (
                      <button type="button" className="secondary compact" onClick={() => onNavigate('/analysis')}>
                        Open Analysis Board
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <>
                  <div className="gm-prompt-box">
                    <span className="eyebrow">
                      Move {currentDecision?.moveNumber} · Playing as {activeGame.playSide === 'w' ? `${activeGame.white} (White)` : `${activeGame.black} (Black)`}
                    </span>
                    {previousPly && (
                      <p className="gm-prev-move">
                        Opponent played <strong>{previousPly.moveNumber}{previousPly.color === 'b' ? '...' : '.'} {previousPly.san}</strong>
                      </p>
                    )}
                    <p className="gm-theme-line">{activeGame.theme}</p>
                  </div>

                  {phase === 'guessing' && (
                    <div className="gm-action-box">
                      <p className="gm-instruction">
                        Play the grandmaster’s move directly on the board.
                        {usedHint && currentDecision ? ` Hint: move the piece on ${currentDecision.from.toUpperCase()}.` : ''}
                      </p>
                      <div className="button-row">
                        <button
                          type="button"
                          className="secondary compact"
                          data-testid="gm-hint-btn"
                          onClick={() => setUsedHint(true)}
                        >
                          <Lightbulb size={14} aria-hidden="true" /> Hint Piece
                        </button>
                        <button
                          type="button"
                          className="ghost compact"
                          data-testid="gm-reveal-btn"
                          onClick={revealGmMove}
                        >
                          Reveal GM Move
                        </button>
                      </div>
                    </div>
                  )}

                  {phase === 'feedback' && lastResult && (
                    <div className={`gm-feedback-box${lastResult.matched ? ' is-match' : ' is-miss'}`} data-testid="gm-feedback">
                      <div className="gm-feedback-head">
                        <strong><Sparkles size={14} aria-hidden="true" /> {lastResult.label}</strong>
                        <span className="gm-points-badge">+{lastResult.points} pts</span>
                      </div>
                      <p>
                        {lastResult.playedSan && !lastResult.matched ? <>You played <strong>{lastResult.playedSan}</strong>. </> : null}
                        GM played <strong>{currentDecision?.moveNumber}{currentDecision?.color === 'b' ? '...' : '.'} {lastResult.gmSan}</strong>.
                      </p>
                      <p className="gm-note-text" data-testid="gm-sf-verdict">
                        {lastResult.sfChecking
                          ? 'Comparing both moves against Stockfish top moves…'
                          : `Stockfish check: Your move ${lastResult.userSfGood ? 'is in SF top moves' : 'is outside SF top moves'} · GM move ${lastResult.gmSfGood ? 'is in SF top moves' : 'deviates from SF top moves'}${lastResult.sfScore ? ` (${lastResult.sfScore})` : ''}.`}
                      </p>
                      {lastResult.note && <p className="gm-note-text">{lastResult.note}</p>}
                      <div className="button-row">
                        <button
                          type="button"
                          className="primary compact"
                          data-testid="gm-next-btn"
                          onClick={nextDecision}
                        >
                          <span>{guessIndex + 1 >= activeGame.guessPlies.length ? 'Finish Game' : 'Next Decision'}</span>
                          <ArrowRight size={14} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
