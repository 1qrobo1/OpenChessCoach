import { useMemo, useState } from 'react';
import { Chess } from 'chess.js';
import { Database, RotateCcw, Search, Trophy } from 'lucide-react';
import { Board } from './Board.jsx';
import { CURATED_OPENING_MODELS } from '../data/advanced-drills-bank.js';
import { rankOpeningModels } from '../utils/drill-engines.js';
import { START_FEN } from '../state/library.js';

function fenPositionKey(fen) {
  return String(fen || '').trim().split(/\s+/).slice(0, 4).join(' ');
}

export function OpeningModelsExplorer({ games = [], onNavigate }) {
  const [fen, setFen] = useState(CURATED_OPENING_MODELS[0].fen);
  const [fenInput, setFenInput] = useState(CURATED_OPENING_MODELS[0].fen);
  const [color, setColor] = useState('w');
  const [source, setSource] = useState('masters'); // 'masters' | 'lichess'
  const [loading, setLoading] = useState(false);
  const [liveRows, setLiveRows] = useState([]);
  const [liveNote, setLiveNote] = useState('');
  const [boardRev, setBoardRev] = useState(0);

  const matchedPreset = useMemo(() => {
    const key = fenPositionKey(fen);
    return CURATED_OPENING_MODELS.find((m) => fenPositionKey(m.fen) === key) || null;
  }, [fen]);

  const localMatches = useMemo(() => {
    const targetKey = fenPositionKey(fen);
    const out = [];
    for (const g of Array.isArray(games) ? games : []) {
      if (!g?.pgn) continue;
      try {
        const c = new Chess();
        c.loadPgn(g.pgn);
        const hist = c.history();
        const replay = new Chess();
        let hit = fenPositionKey(replay.fen()) === targetKey;
        for (let i = 0; i < Math.min(24, hist.length) && !hit; i += 1) {
          replay.move(hist[i]);
          if (fenPositionKey(replay.fen()) === targetKey) hit = true;
        }
        if (hit) {
          out.push({
            white: g.white || 'White',
            black: g.black || 'Black',
            result: g.result || '*',
            year: g.date || '',
            sampleTitle: `${g.white || 'White'} vs ${g.black || 'Black'}`
          });
        }
      } catch (_err) { /* ignore malformed PGN */ }
    }
    return out;
  }, [fen, games]);

  const rankedModels = useMemo(() => {
    const combined = [
      ...liveRows,
      ...(matchedPreset ? matchedPreset.records : []),
      ...localMatches
    ];
    if (!combined.length) {
      // Provide curated models from all presets when user explores a custom rare FEN offline
      return rankOpeningModels(CURATED_OPENING_MODELS[0].records, { color });
    }
    return rankOpeningModels(combined, { color });
  }, [liveRows, matchedPreset, localMatches, color]);

  const searchPositionModels = async (targetFen = fen, targetSource = source) => {
    setLoading(true);
    setLiveNote('');
    try {
      const endpoint = targetSource === 'lichess' ? 'lichess' : 'masters';
      const params = new URLSearchParams({
        fen: targetFen,
        moves: '5',
        topGames: '15',
        recentGames: targetSource === 'lichess' ? '8' : '0'
      });
      if (targetSource === 'lichess') {
        params.set('ratings', '2000,2200,2500');
        params.set('speeds', 'blitz,rapid,classical');
      }
      const token = localStorage.getItem('openchesscoach.lichessToken')?.trim();
      const headers = { Accept: 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`https://explorer.lichess.org/${endpoint}?${params}`, { headers, credentials: 'omit' });
      if (!res.ok) throw new Error(`Explorer returned HTTP ${res.status}`);
      const data = await res.json();
      const rawGames = [...(data.topGames || []), ...(data.recentGames || [])];
      const normalized = rawGames.map((g) => ({
        white: g.white?.name || 'White',
        black: g.black?.name || 'Black',
        whiteRating: g.white?.rating,
        blackRating: g.black?.rating,
        title: targetSource === 'masters' ? 'GM' : 'Lichess',
        result: g.winner === 'white' ? '1-0' : g.winner === 'black' ? '0-1' : '1/2-1/2',
        year: g.year || '',
        sampleTitle: `${g.white?.name || 'White'} vs ${g.black?.name || 'Black'}`
      }));
      setLiveRows(normalized);
      setLiveNote(
        normalized.length
          ? `Live ${targetSource === 'lichess' ? 'Lichess 2000+' : 'Masters'} Explorer returned ${normalized.length} model games${data.opening?.name ? ` (${data.opening.eco || ''} ${data.opening.name})` : ''}.`
          : 'Showing curated GM model archive for this position.'
      );
    } catch (_err) {
      setLiveRows([]);
      setLiveNote(
        matchedPreset
          ? `Showing verified GM Opening Models for ${matchedPreset.eco} ${matchedPreset.opening}.`
          : 'Live Explorer unavailable — showing local & curated GM Opening Models.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleBoardMove = (_move, nextFen) => {
    setFen(nextFen);
    setFenInput(nextFen);
    setLiveRows([]);
  };

  const applyFen = (event) => {
    event.preventDefault();
    try {
      const c = new Chess(fenInput.trim());
      const valid = c.fen();
      setFen(valid);
      setBoardRev((r) => r + 1);
      searchPositionModels(valid, source);
    } catch (_err) {
      setLiveNote('Invalid FEN string — please check the position notation.');
    }
  };

  return (
    <section className="page occ-drill-page" data-testid="opening-models-page">
      <header className="occ-drill-head panel">
        <div className="occ-drill-head-top">
          <div>
            <span className="eyebrow"><Database size={13} aria-hidden="true" /> Opening Models · Masters &amp; Lichess</span>
            <h1>Find Grandmasters who crush this position.</h1>
            <p className="occ-drill-sub">
              Play moves on the board or paste a FEN, pick White or Black, and get ranked GMs &amp; Lichess players with the most games and a positive winrate.
            </p>
          </div>
          <div className="occ-segmented" role="group" aria-label="Database source">
            <button
              type="button"
              className={source === 'masters' ? 'primary compact' : 'secondary compact'}
              onClick={() => { setSource('masters'); searchPositionModels(fen, 'masters'); }}
            >
              Masters / OTB
            </button>
            <button
              type="button"
              className={source === 'lichess' ? 'primary compact' : 'secondary compact'}
              onClick={() => { setSource('lichess'); searchPositionModels(fen, 'lichess'); }}
            >
              Lichess 2000+
            </button>
          </div>
        </div>

        <div className="occ-preset-row" role="group" aria-label="Popular opening positions">
          {CURATED_OPENING_MODELS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className={matchedPreset?.id === preset.id ? 'primary compact' : 'secondary compact'}
              onClick={() => {
                setFen(preset.fen);
                setFenInput(preset.fen);
                setLiveRows([]);
                setLiveNote('');
                setBoardRev((r) => r + 1);
              }}
            >
              {preset.eco} · {preset.opening}
            </button>
          ))}
        </div>
      </header>

      <div className="occ-drill-grid">
        <div className="occ-drill-board-col">
          <div className="occ-drill-board-frame">
            <Board
              key={`models-${boardRev}`}
              fen={fen}
              orientation={color}
              interactive
              onMove={handleBoardMove}
            />
          </div>
          <form className="occ-fen-form" onSubmit={applyFen}>
            <label htmlFor="opening-models-fen" className="sr-only">Position FEN</label>
            <input
              id="opening-models-fen"
              type="text"
              value={fenInput}
              onChange={(e) => setFenInput(e.target.value)}
              placeholder="Paste FEN or make moves on the board…"
            />
            <button type="submit" className="secondary compact" disabled={loading}>
              <Search size={14} aria-hidden="true" /> {loading ? 'Searching…' : 'Search'}
            </button>
            <button
              type="button"
              className="ghost compact"
              onClick={() => { setFen(START_FEN); setFenInput(START_FEN); setLiveRows([]); setBoardRev((r) => r + 1); }}
            >
              <RotateCcw size={14} aria-hidden="true" /> Reset
            </button>
          </form>
        </div>

        <div className="occ-drill-panel panel">
          <div className="occ-models-toolbar">
            <div className="occ-segmented" role="group" aria-label="Model color">
              <button
                type="button"
                data-testid="models-color-w"
                className={color === 'w' ? 'primary compact' : 'secondary compact'}
                onClick={() => setColor('w')}
              >
                White Models
              </button>
              <button
                type="button"
                data-testid="models-color-b"
                className={color === 'b' ? 'primary compact' : 'secondary compact'}
                onClick={() => setColor('b')}
              >
                Black Models
              </button>
            </div>
            <button
              type="button"
              className="secondary compact"
              data-testid="models-search-btn"
              disabled={loading}
              onClick={() => searchPositionModels(fen, source)}
            >
              <Search size={14} aria-hidden="true" /> {loading ? 'Querying…' : 'Query Live DB'}
            </button>
          </div>

          {liveNote && <p className="occ-drill-sub">{liveNote}</p>}

          <div className="occ-models-list" data-testid="opening-models-list">
            {rankedModels.map((row, idx) => (
              <article className="occ-model-row" key={`${row.player}-${idx}`}>
                <div className="occ-model-rank">#{idx + 1}</div>
                <div className="occ-model-copy">
                  <strong>
                    <Trophy size={13} aria-hidden="true" /> {row.title} {row.player}
                  </strong>
                  <small>{row.sampleTitle}{row.year ? ` (${row.year})` : ''} · {row.rating} Elo</small>
                </div>
                <div className="occ-model-stats">
                  <strong>{row.scorePct}%</strong>
                  <small>{row.games} games ({row.wins}W-{row.draws}D-{row.losses}L)</small>
                </div>
              </article>
            ))}
          </div>

          {onNavigate && (
            <div className="button-row">
              <button type="button" className="secondary compact" onClick={() => onNavigate('/telemetry')}>
                Guess Moves from GM Games
              </button>
              <button type="button" className="ghost compact" onClick={() => onNavigate('/openings')}>
                Open Opening Trainer
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
