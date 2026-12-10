import { useMemo, useState } from 'react';
import { AlertTriangle, Clock, Search, Zap } from 'lucide-react';
import { SAMPLE_TIMED_GAMES } from '../data/advanced-drills-bank.js';
import { analyzeTimeManagement } from '../utils/drill-engines.js';
import { importPublicGames } from '../api/client.js';

const TIME_CONTROLS = [
  { id: 'all', label: 'All Speeds' },
  { id: 'bullet', label: 'Bullet' },
  { id: 'blitz', label: 'Blitz' },
  { id: 'rapid', label: 'Rapid' },
  { id: 'classical', label: 'Classical' }
];

const GAME_AMOUNTS = [10, 25, 50, 100];

export function TimeManagementReport({ library = [], games = [] }) {
  const [platform, setPlatform] = useState('lichess'); // 'lichess' | 'chesscom'
  const [username, setUsername] = useState('');
  const [timeControl, setTimeControl] = useState('all');
  const [gameAmount, setGameAmount] = useState(25);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [fetchedGames, setFetchedGames] = useState([]);
  const [reportLabel, setReportLabel] = useState('Sample Clock Profile (Enter a Lichess or Chess.com username above)');

  const sourceGames = useMemo(() => {
    if (fetchedGames.length) return fetchedGames;
    const localTimed = [
      ...games,
      ...library.map((item) => ({
        pgn: item?.review?.pgn,
        white: item?.review?.headers?.White,
        black: item?.review?.headers?.Black,
        result: item?.review?.headers?.Result
      }))
    ].filter((g) => g?.pgn && g.pgn.includes('[%clk'));
    return localTimed.length ? localTimed : SAMPLE_TIMED_GAMES;
  }, [fetchedGames, games, library]);

  const effectiveUser = username.trim() || (fetchedGames.length ? username.trim() : 'ClubPlayer');

  const report = useMemo(
    () => analyzeTimeManagement(sourceGames, { username: effectiveUser, timeControl, limit: gameAmount }),
    [sourceGames, effectiveUser, timeControl, gameAmount]
  );

  const runAnalysis = async (event) => {
    event.preventDefault();
    const trimmed = username.trim();
    if (!trimmed) {
      setError('Enter a Lichess or Chess.com username.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const data = await importPublicGames(platform, trimmed, gameAmount);
      const list = Array.isArray(data?.games) ? data.games : [];
      if (!list.length) {
        setError(`No standard games found for ${trimmed} on ${platform === 'lichess' ? 'Lichess' : 'Chess.com'}.`);
      } else {
        setFetchedGames(list);
        setReportLabel(`${platform === 'lichess' ? 'Lichess' : 'Chess.com'} · ${trimmed} · Last ${list.length} games`);
      }
    } catch (err) {
      setError(err.message || 'Could not fetch games right now.');
    } finally {
      setLoading(false);
    }
  };

  const maxPhase = Math.max(1, report.avgOpening, report.avgMiddlegame, report.avgEndgame);
  const totalBuckets = Math.max(
    1,
    report.buckets.instant + report.buckets.fast + report.buckets.steady + report.buckets.deep + report.buckets.tank
  );

  return (
    <section className="page occ-drill-page" data-testid="time-management-page">
      <header className="occ-drill-head panel">
        <div className="occ-drill-head-top">
          <div>
            <span className="eyebrow"><Clock size={13} aria-hidden="true" /> Time Management Analysis · Lichess &amp; Chess.com</span>
            <h1>Eliminate time trouble and costly tanks.</h1>
            <p className="occ-drill-sub">
              Enter any Lichess or Chess.com username, pick a time control and game count, and inspect your phase clock burn, scramble winrate, and slowest decisions.
            </p>
          </div>
        </div>

        <form className="occ-lookup-bar" onSubmit={runAnalysis}>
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

          <label htmlFor="tm-username" className="sr-only">Username</label>
          <input
            id="tm-username"
            data-testid="tm-username"
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder={platform === 'lichess' ? 'Lichess username' : 'Chess.com username'}
          />

          <label htmlFor="tm-tc" className="sr-only">Time control</label>
          <select id="tm-tc" data-testid="tm-time-control" value={timeControl} onChange={(e) => setTimeControl(e.target.value)}>
            {TIME_CONTROLS.map((tc) => (
              <option key={tc.id} value={tc.id}>{tc.label}</option>
            ))}
          </select>

          <label htmlFor="tm-amount" className="sr-only">Game amount</label>
          <select id="tm-amount" data-testid="tm-game-amount" value={gameAmount} onChange={(e) => setGameAmount(Number(e.target.value))}>
            {GAME_AMOUNTS.map((n) => (
              <option key={n} value={n}>Last {n} games</option>
            ))}
          </select>

          <button type="submit" className="primary compact" data-testid="tm-run-btn" disabled={loading}>
            <Search size={14} aria-hidden="true" /> {loading ? 'Analyzing…' : 'Analyze Clocks'}
          </button>
        </form>
        {error && <p className="error" role="alert">{error}</p>}
        <p className="occ-drill-sub">{reportLabel}</p>
      </header>

      <div className="occ-kpi-grid" data-testid="tm-kpi-grid">
        <div className="panel occ-kpi-card">
          <span>Games with Clocks</span>
          <strong>{report.gamesWithClocks}</strong>
          <small>{report.totalMoves} timed moves</small>
        </div>
        <div className="panel occ-kpi-card">
          <span>Avg Sec / Move</span>
          <strong>{report.avgOverall}s</strong>
          <small>across all phases</small>
        </div>
        <div className="panel occ-kpi-card">
          <span>Time Trouble Rate</span>
          <strong>{report.timeTroublePct}%</strong>
          <small>{report.timeTroubleGames} of {report.gamesWithClocks} games</small>
        </div>
        <div className="panel occ-kpi-card">
          <span>Scramble vs Normal Win%</span>
          <strong>{report.timeTroubleWinPct}% / {report.normalClockWinPct}%</strong>
          <small>{report.flagLosses} flag loss{report.flagLosses === 1 ? '' : 'es'}</small>
        </div>
      </div>

      <div className="occ-two-col-grid">
        <section className="panel occ-report-card">
          <span className="eyebrow">Clock Spend by Phase</span>
          <h3>Seconds per Move</h3>
          <div className="occ-bar-list">
            {[
              { label: 'Opening (Moves 1–10)', val: report.avgOpening },
              { label: 'Middlegame (Moves 11–30)', val: report.avgMiddlegame },
              { label: 'Endgame (Moves 31+)', val: report.avgEndgame }
            ].map((row) => (
              <div className="occ-bar-row" key={row.label}>
                <div className="occ-bar-head">
                  <span>{row.label}</span>
                  <strong>{row.val}s</strong>
                </div>
                <div className="occ-bar-track">
                  <i style={{ width: `${Math.min(100, (row.val / maxPhase) * 100)}%` }} />
                </div>
              </div>
            ))}
          </div>

          <span className="eyebrow" style={{ marginTop: 12 }}>Move-Time Distribution</span>
          <div className="occ-dist-strip">
            {[
              { label: '<2s', count: report.buckets.instant },
              { label: '2–5s', count: report.buckets.fast },
              { label: '5–15s', count: report.buckets.steady },
              { label: '15–45s', count: report.buckets.deep },
              { label: '45s+', count: report.buckets.tank }
            ].map((b) => (
              <div className="occ-dist-cell" key={b.label}>
                <strong>{Math.round((b.count / totalBuckets) * 100)}%</strong>
                <span>{b.label}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="panel occ-report-card">
          <span className="eyebrow"><Zap size={12} aria-hidden="true" /> Deterministic Coaching Takeaways</span>
          <h3>Time Management Insights</h3>
          <ul className="occ-insight-list">
            {report.insights.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>

          <span className="eyebrow" style={{ marginTop: 12 }}><AlertTriangle size={12} aria-hidden="true" /> Slowest Tank Moves</span>
          <div className="occ-tank-list">
            {report.slowestMoves.length ? report.slowestMoves.map((t, i) => (
              <div className="occ-tank-row" key={`${t.gameTitle}-${t.moveNumber}-${i}`}>
                <div>
                  <strong>{t.moveNumber}{t.color === 'b' ? '...' : '.'} {t.san}</strong>
                  <small>{t.gameTitle}</small>
                </div>
                <span className="occ-tank-badge">{t.spent}s spent</span>
              </div>
            )) : <p className="occ-drill-sub">No 15s+ tanks recorded in this sample.</p>}
          </div>
        </section>
      </div>
    </section>
  );
}
