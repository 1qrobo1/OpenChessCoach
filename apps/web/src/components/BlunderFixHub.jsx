import { useMemo, useState } from 'react';
import { Chess } from 'chess.js';
import { ArrowRight, CheckCircle2, Grid, RefreshCw, Search, Wrench } from 'lucide-react';
import { Board } from './Board.jsx';
import { extractBlunderGridEntries } from '../utils/drill-engines.js';
import { analyzePosition, importPublicGames } from '../api/client.js';
import { playPuzzleResultFeedback } from '../utils/audio.js';

export function BlunderFixHub({ library = [], onNavigate }) {
  const [platform, setPlatform] = useState('lichess'); // 'lichess' | 'chesscom'
  const [username, setUsername] = useState('');
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [fetchedEntries, setFetchedEntries] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [fixedMap, setFixedMap] = useState({});
  const [attemptMsg, setAttemptMsg] = useState('');
  const [boardRev, setBoardRev] = useState(0);

  const localEntries = useMemo(() => extractBlunderGridEntries(library), [library]);

  const gridItems = useMemo(() => {
    if (fetchedEntries.length) return fetchedEntries;
    return localEntries;
  }, [fetchedEntries, localEntries]);

  const activeItem = useMemo(
    () => gridItems.find((item) => item.id === activeId) || null,
    [gridItems, activeId]
  );

  const scanUserBlunders = async (event) => {
    event.preventDefault();
    const trimmed = username.trim();
    if (!trimmed) {
      setStatusMsg('Enter a Lichess or Chess.com username to build their visual blunder grid.');
      return;
    }
    setLoading(true);
    setStatusMsg(`Fetching recent ${platform === 'lichess' ? 'Lichess' : 'Chess.com'} games for ${trimmed}…`);
    try {
      const data = await importPublicGames(platform, trimmed, 10);
      const games = Array.isArray(data?.games) ? data.games : [];
      if (!games.length) {
        setStatusMsg(`No recent standard games found for ${trimmed} on ${platform === 'lichess' ? 'Lichess' : 'Chess.com'}.`);
        setLoading(false);
        return;
      }

      setStatusMsg(`Scanning ${Math.min(games.length, 6)} games for critical blunder moments…`);
      const discovered = [];
      for (const g of games.slice(0, 6)) {
        if (!g?.pgn) continue;
        try {
          const chess = new Chess();
          chess.loadPgn(g.pgn);
          const verbose = chess.history({ verbose: true });
          const lower = trimmed.toLowerCase();
          const userColor = String(g.black || '').toLowerCase() === lower ? 'b' : 'w';
          const replay = new Chess();
          const samplePlies = [];
          for (let i = 0; i < verbose.length; i += 1) {
            const mv = verbose[i];
            const fenBefore = replay.fen();
            replay.move(mv);
            if (mv.color === userColor && i >= 12 && i <= 48 && i % 6 === (userColor === 'w' ? 0 : 1)) {
              samplePlies.push({ mv, fenBefore, fenAfter: replay.fen(), ply: i + 1 });
            }
          }
          for (const sample of samplePlies.slice(0, 2)) {
            try {
              const before = await analyzePosition(sample.fenBefore, { depth: 10 });
              const after = await analyzePosition(sample.fenAfter, { depth: 10 });
              const sign = userColor === 'w' ? 1 : -1;
              const dropCp = (Number(before?.rawCp || 0) - Number(after?.rawCp || 0)) * sign;
              if (dropCp >= 160 && before?.bestMoveUci) {
                const probe = new Chess(sample.fenBefore);
                const u = before.bestMoveUci;
                const bestObj = probe.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
                discovered.push({
                  id: `${g.id || g.url || sample.ply}-${sample.fenBefore}`,
                  puzzleKey: `${sample.fenBefore}|${sample.mv.from}${sample.mv.to}`,
                  title: `${g.white || 'White'} vs ${g.black || 'Black'}`,
                  source: `${platform === 'lichess' ? 'Lichess' : 'Chess.com'} · ${trimmed}`,
                  platform,
                  fen: sample.fenBefore,
                  prevFen: sample.fenBefore,
                  color: userColor,
                  moveNumber: Math.ceil(sample.ply / 2),
                  playedSan: sample.mv.san,
                  playedUci: `${sample.mv.from}${sample.mv.to}${sample.mv.promotion || ''}`,
                  bestSan: bestObj?.san || u,
                  bestUci: u,
                  answerUci: u,
                  type: dropCp >= 280 ? 'blunder' : 'mistake',
                  evalDrop: Math.min(95, Math.round(dropCp / 10))
                });
              }
            } catch (_err) { /* skip position if engine busy */ }
          }
        } catch (_err) { /* skip invalid pgn */ }
      }

      if (discovered.length) {
        setFetchedEntries(discovered);
        setStatusMsg(`Built visual blunder grid with ${discovered.length} critical moments for ${trimmed}.`);
      } else {
        setStatusMsg(`Scanned ${games.length} games for ${trimmed} — no major blunders exceeded threshold; showing your ready fix grid.`);
      }
    } catch (error) {
      setStatusMsg(error.message || 'Could not fetch games right now — showing your local blunder grid.');
    } finally {
      setLoading(false);
    }
  };

  const handleFixMove = (move, nextFen) => {
    if (!activeItem) return;
    const uci = `${move.from}${move.to}${move.promotion || ''}`.toLowerCase();
    let isMate = false;
    try { isMate = new Chess(nextFen).isCheckmate(); } catch (_err) { /* ignore */ }
    const ok = uci === String(activeItem.bestUci || '').toLowerCase() || move.san === activeItem.bestSan || isMate;

    playPuzzleResultFeedback(ok);
    if (ok) {
      setFixedMap((prev) => ({ ...prev, [activeItem.id]: true }));
      setAttemptMsg(`Fixed! ${activeItem.bestSan} avoids the ${activeItem.playedSan} blunder.`);
    } else {
      setAttemptMsg(`${move.san} doesn’t fix the blunder cleanly — find ${activeItem.color === 'w' ? 'White' : 'Black'}’s strongest move.`);
      setBoardRev((r) => r + 1);
    }
  };

  const fixedCount = gridItems.filter((item) => fixedMap[item.id]).length;

  return (
    <section className="page occ-drill-page" data-testid="blunder-fix-grid-page">
      <header className="occ-drill-head panel">
        <div className="occ-drill-head-top">
          <div>
            <span className="eyebrow"><Wrench size={13} aria-hidden="true" /> Blunder Fix · Visual Grid &amp; Remediation</span>
            <h1>Turn costly blunders into permanent pattern memory.</h1>
            <p className="occ-drill-sub">
              Build a visual blunder grid for any Lichess or Chess.com player (or your reviewed games), then click any card to fix the blunder directly on the board.
            </p>
          </div>
          <div className="occ-drill-stats-strip">
            <div><span>Blunders</span><strong>{gridItems.length}</strong></div>
            <div><span>Fixed</span><strong>{fixedCount}/{gridItems.length}</strong></div>
          </div>
        </div>

        <form className="occ-lookup-bar" onSubmit={scanUserBlunders}>
          <div className="occ-segmented" role="group" aria-label="Platform">
            <button
              type="button"
              className={platform === 'lichess' ? 'primary compact' : 'secondary compact'}
              onClick={() => setPlatform('lichess')}
            >
              Lichess
            </button>
            <button
              type="button"
              className={platform === 'chesscom' ? 'primary compact' : 'secondary compact'}
              onClick={() => setPlatform('chesscom')}
            >
              Chess.com
            </button>
          </div>
          <label htmlFor="blunder-grid-username" className="sr-only">Username</label>
          <input
            id="blunder-grid-username"
            data-testid="blunder-grid-username"
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder={platform === 'lichess' ? 'Lichess username (e.g. DrNykterstein)' : 'Chess.com username (e.g. Hikaru)'}
          />
          <button type="submit" className="primary compact" data-testid="blunder-grid-scan" disabled={loading}>
            <Search size={14} aria-hidden="true" /> {loading ? 'Scanning…' : 'Build Blunder Grid'}
          </button>
          {onNavigate && (
            <button type="button" className="secondary compact" onClick={() => onNavigate('/training')}>
              Spaced Blunder Queue
            </button>
          )}
        </form>
        {statusMsg && <p className="occ-drill-sub" role="status">{statusMsg}</p>}
      </header>

      {activeItem && (
        <section className="panel occ-blunder-active-fix" data-testid="blunder-active-solver">
          <div className="occ-drill-grid">
            <div className="occ-drill-board-col">
              <div className="occ-drill-board-frame">
                <Board
                  key={`${activeItem.id}-${boardRev}`}
                  fen={activeItem.fen}
                  orientation={activeItem.color}
                  interactive={!fixedMap[activeItem.id]}
                  onMove={handleFixMove}
                  bestMove={fixedMap[activeItem.id] ? activeItem.bestUci : undefined}
                />
              </div>
            </div>
            <div className="occ-drill-panel panel">
              <span className="eyebrow">Fix Blunder · Move {activeItem.moveNumber} ({activeItem.color === 'w' ? 'White' : 'Black'})</span>
              <h2>{activeItem.title}</h2>
              <p className="occ-drill-sub">
                Game blunder played: <strong className="is-danger-text">{activeItem.playedSan}</strong>. Play the winning alternative on the board!
              </p>
              {attemptMsg && (
                <div className={`occ-tp-callout${fixedMap[activeItem.id] ? ' is-mint' : ' is-warn'}`}>
                  {fixedMap[activeItem.id] && <CheckCircle2 size={16} aria-hidden="true" />}
                  <span>{attemptMsg}</span>
                </div>
              )}
              <div className="button-row">
                <button
                  type="button"
                  className="secondary compact"
                  onClick={() => {
                    const idx = gridItems.findIndex((i) => i.id === activeItem.id);
                    const next = gridItems[(idx + 1) % gridItems.length];
                    setActiveId(next.id);
                    setAttemptMsg('');
                    setBoardRev((r) => r + 1);
                  }}
                >
                  Next Blunder <ArrowRight size={14} aria-hidden="true" />
                </button>
                <button type="button" className="ghost compact" onClick={() => setActiveId(null)}>
                  <Grid size={14} aria-hidden="true" /> Back to Grid
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      <div className="occ-blunder-visual-grid" data-testid="blunder-visual-grid">
        {gridItems.length === 0 && (
          <div className="empty-state">
            <h3>No blunders to fix yet</h3>
            <p>Review or import your games, or scan a Lichess or Chess.com username above.</p>
          </div>
        )}
        {gridItems.map((item) => {
          const isFixed = Boolean(fixedMap[item.id]);
          return (
            <article className={`panel occ-blunder-card${isFixed ? ' is-fixed' : ''}`} key={item.id}>
              <div className="occ-blunder-card-head">
                <span className={`occ-badge is-${item.type}`}>
                  {isFixed ? 'Fixed' : item.type}
                </span>
                <small>Move {item.moveNumber} · played {item.playedSan}</small>
              </div>
              <div className="occ-blunder-mini-board">
                <Board fen={item.fen} orientation={item.color} interactive={false} showFooter={false} showAppearance={false} />
              </div>
              <div className="occ-blunder-card-foot">
                <strong>{item.title}</strong>
                <button
                  type="button"
                  className={isFixed ? 'secondary compact' : 'primary compact'}
                  data-testid={`fix-blunder-${item.id}`}
                  onClick={() => {
                    setActiveId(item.id);
                    setAttemptMsg('');
                    setBoardRev((r) => r + 1);
                  }}
                >
                  {isFixed ? <><RefreshCw size={13} aria-hidden="true" /> Replay</> : 'Fix Blunder'}
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
