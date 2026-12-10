import { useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Search, ShieldAlert } from 'lucide-react';
import { SAMPLE_TIMED_GAMES } from '../data/advanced-drills-bank.js';
import { analyzeOpeningWeaknesses } from '../utils/drill-engines.js';
import { fetchLiveGmGames, importPublicGames } from '../api/client.js';

export function OpeningWeaknessFinder({ library = [], games = [], onNavigate }) {
  const [source, setSource] = useState('lichess'); // 'lichess' | 'chesscom' | 'otb'
  const [query, setQuery] = useState('');
  const [colorFilter, setColorFilter] = useState('both'); // 'both' | 'w' | 'b'
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [fetchedGames, setFetchedGames] = useState([]);
  const [scopeLabel, setScopeLabel] = useState('Sample Repertoire Scan (Enter a Lichess, Chess.com, or OTB player above)');

  const activeGames = useMemo(() => {
    if (fetchedGames.length) return fetchedGames;
    const local = [
      ...games,
      ...library.map((item) => ({
        pgn: item?.review?.pgn,
        white: item?.review?.headers?.White,
        black: item?.review?.headers?.Black,
        result: item?.review?.headers?.Result,
        eco: item?.review?.headers?.ECO,
        opening: item?.review?.headers?.Opening
      }))
    ].filter((g) => g?.pgn);
    return local.length ? local : SAMPLE_TIMED_GAMES;
  }, [fetchedGames, games, library]);

  const effectivePlayer = fetchedGames.length ? query.trim() : (query.trim() || 'ClubPlayer');

  const analysis = useMemo(
    () => analyzeOpeningWeaknesses(activeGames, { username: effectivePlayer, colorFilter }),
    [activeGames, effectivePlayer, colorFilter]
  );

  const runScan = async (event) => {
    event.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) {
      setError('Enter a Lichess username, Chess.com username, or OTB player name.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      let list = [];
      if (source === 'otb') {
        const slug = trimmed.toLowerCase().replace(/\s+/g, '');
        const data = await fetchLiveGmGames(slug, { max: 20 });
        list = Array.isArray(data?.games) ? data.games : [];
      } else {
        const data = await importPublicGames(source, trimmed, 40);
        list = Array.isArray(data?.games) ? data.games : [];
      }
      if (!list.length) {
        setError(`No opening games found for “${trimmed}”. Try another spelling or switch platform.`);
      } else {
        setFetchedGames(list);
        setScopeLabel(`${source.toUpperCase()} · ${trimmed} · ${list.length} games scanned`);
      }
    } catch (err) {
      setError(err.message || 'Could not retrieve player games right now.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="page occ-drill-page" data-testid="opening-weakness-finder">
      <header className="occ-drill-head panel">
        <div className="occ-drill-head-top">
          <div>
            <span className="eyebrow"><ShieldAlert size={13} aria-hidden="true" /> Opening Weakness Finder · Lichess, Chess.com &amp; OTB</span>
            <h1>Pinpoint where your repertoire leaks points.</h1>
            <p className="occ-drill-sub">
              Enter a Lichess username, Chess.com username, or OTB player name to uncover low-scoring ECO lines, quick defeats under 25 moves, and priority fixes.
            </p>
          </div>
          <div className="occ-segmented" role="group" aria-label="Color filter">
            <button type="button" className={colorFilter === 'both' ? 'primary compact' : 'secondary compact'} onClick={() => setColorFilter('both')}>Both</button>
            <button type="button" className={colorFilter === 'w' ? 'primary compact' : 'secondary compact'} onClick={() => setColorFilter('w')}>White</button>
            <button type="button" className={colorFilter === 'b' ? 'primary compact' : 'secondary compact'} onClick={() => setColorFilter('b')}>Black</button>
          </div>
        </div>

        <form className="occ-lookup-bar" onSubmit={runScan}>
          <div className="occ-segmented" role="group" aria-label="Player source">
            <button type="button" className={source === 'lichess' ? 'primary compact' : 'secondary compact'} onClick={() => setSource('lichess')}>Lichess</button>
            <button type="button" className={source === 'chesscom' ? 'primary compact' : 'secondary compact'} onClick={() => setSource('chesscom')}>Chess.com</button>
            <button type="button" className={source === 'otb' ? 'primary compact' : 'secondary compact'} onClick={() => setSource('otb')}>OTB / GM</button>
          </div>
          <label htmlFor="owf-player" className="sr-only">Player name or username</label>
          <input
            id="owf-player"
            data-testid="owf-player-input"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={source === 'otb' ? 'OTB player name (e.g. MagnusCarlsen)' : `${source === 'lichess' ? 'Lichess' : 'Chess.com'} username`}
          />
          <button type="submit" className="primary compact" data-testid="owf-scan-btn" disabled={loading}>
            <Search size={14} aria-hidden="true" /> {loading ? 'Scanning…' : 'Find Weaknesses'}
          </button>
        </form>
        {error && <p className="error" role="alert">{error}</p>}
        <p className="occ-drill-sub">{scopeLabel}</p>
      </header>

      <div className="occ-two-col-grid">
        <section className="panel occ-report-card" data-testid="owf-weaknesses-list">
          <span className="eyebrow"><AlertCircle size={12} aria-hidden="true" /> Priority Opening Weaknesses</span>
          <h3>Lowest-Scoring Lines ({analysis.weaknesses.length})</h3>
          {analysis.weaknesses.length ? (
            <div className="occ-weakness-cards">
              {analysis.weaknesses.map((row) => (
                <article className={`occ-weakness-row is-${row.severity}`} key={row.key}>
                  <div className="occ-weakness-top">
                    <strong><span className="gm-eco-tag">{row.eco}</span> {row.opening}</strong>
                    <span className="occ-weakness-score">{row.scorePct}% ({row.side === 'w' ? 'White' : 'Black'})</span>
                  </div>
                  <small>{row.games} games · {row.wins}W-{row.draws}D-{row.losses}L · avg {row.avgMoves} moves</small>
                  <p>{row.advice}</p>
                  {onNavigate && (
                    <div className="button-row">
                      <button type="button" className="secondary compact" onClick={() => onNavigate('/matrix')}>
                        Study GM Models
                      </button>
                    </div>
                  )}
                </article>
              ))}
            </div>
          ) : (
            <p className="occ-drill-sub">No losing opening lines detected for this filter.</p>
          )}
        </section>

        <section className="panel occ-report-card" data-testid="owf-strengths-list">
          <span className="eyebrow"><CheckCircle2 size={12} aria-hidden="true" /> Best Performing Lines</span>
          <h3>Reliable Weapons ({analysis.strengths.length})</h3>
          {analysis.strengths.length ? (
            <div className="occ-weakness-cards">
              {analysis.strengths.map((row) => (
                <article className="occ-weakness-row is-solid" key={row.key}>
                  <div className="occ-weakness-top">
                    <strong><span className="gm-eco-tag">{row.eco}</span> {row.opening}</strong>
                    <span className="occ-weakness-score is-good">{row.scorePct}% ({row.side === 'w' ? 'White' : 'Black'})</span>
                  </div>
                  <small>{row.games} games · {row.wins}W-{row.draws}D-{row.losses}L</small>
                </article>
              ))}
            </div>
          ) : (
            <p className="occ-drill-sub">Scan a player’s games to populate opening strengths.</p>
          )}
        </section>
      </div>
    </section>
  );
}
