import { useEffect, useMemo, useState } from 'react';
import { fetchReportCard, fetchReportCardPlayers } from '../api/client.js';
import { buildReportPracticeCandidate, buildReportPracticeQueue, setReportPracticeQueue } from '../state/report-practice.js';

const TIME_CONTROLS = [['all', 'All'], ['rapid', 'Rapid'], ['blitz', 'Blitz'], ['bullet', 'Bullet'], ['correspondence', 'Daily']];
const PERIODS = [['all', 'All time'], ['12m', 'Last 12 months'], ['90d', 'Last 90 days']];
const RECENT_WINDOWS = [5, 10, 20];

const VERDICT_LABEL = {
  strength: 'Strength',
  solid: 'Steady',
  watch: 'Watch',
  weakness: 'Needs work',
  insufficient: 'Not enough data'
};

function VerdictBadge({ verdict }) {
  return <span className={`rc-badge rc-badge-${verdict}`}>{VERDICT_LABEL[verdict] || verdict}</span>;
}

// Copying a FEN is the one action that works today. When the browser refuses
// clipboard access the FEN is shown in a selectable field instead of pretending
// the copy happened.
function EvidenceItem({ item, onPractice }) {
  const [copyState, setCopyState] = useState(null);
  // Legality is checked before the button is offered, so a position is never
  // advertised as drillable unless the training page can actually load it.
  const drill = useMemo(() => buildReportPracticeCandidate(item), [item]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(item.fen);
      setCopyState('copied');
    } catch (_error) {
      setCopyState('manual');
    }
  };
  return <li className="rc-evidence">
    <div className="rc-evidence-head">
      <strong>{item.moveNumber}{item.playerColor === 'w' ? '.' : '...'} {item.san}</strong>
      <span className={`label ${item.classification || ''}`}>{item.classification || 'unclassified'}</span>
      {item.winPctLoss !== null && <span className="rc-evidence-loss">-{item.winPctLoss} win%</span>}
    </div>
    <small>
      {item.opponent ? `vs ${item.opponent}` : 'Opponent not recorded'} · {item.date || 'undated'}
      {item.timeControl ? ` · ${item.timeControl}` : ''}
      {item.clock === null ? '' : ` · ${Math.round(item.clock)}s left`}
    </small>
    <div className="button-row">
      <button type="button" className="secondary compact" onClick={copy}>Copy FEN</button>
      {onPractice && <button
        type="button"
        className="secondary compact"
        onClick={() => onPractice(item)}
        disabled={!drill.ok}
        title={drill.ok ? 'Open this position in the training drill' : drill.reason}
      >Practice this position</button>}
      {copyState === 'copied' && <span className="rc-copy-status" role="status">Copied to clipboard</span>}
      {copyState === 'manual' && <span className="rc-copy-status" role="status">Copy blocked — select the FEN and press Ctrl+C</span>}
    </div>
    {copyState === 'manual' && <input className="rc-fen" readOnly value={item.fen || ''} aria-label="Position FEN" onFocus={(event) => event.target.select()} />}
    {onPractice && !drill.ok && <p className="rc-practice-unavailable">{drill.reason}</p>}
  </li>;
}

function DimensionCard({ dimension, onPractice }) {
  const [open, setOpen] = useState(false);
  const panelId = `rc-evidence-${dimension.id}`;
  return <article className={`rc-card rc-${dimension.status}`} data-dimension={dimension.id}>
    <header className="rc-card-head">
      <div>
        <span className="eyebrow">{dimension.label}</span>
        <h3>{dimension.headline || 'Not enough data yet'}</h3>
      </div>
      <VerdictBadge verdict={dimension.verdict} />
    </header>
    <p className="rc-question">{dimension.question}</p>

    {dimension.explanation.map((paragraph) => <p key={paragraph.slice(0, 40)}>{paragraph}</p>)}

    {dimension.metrics.length > 0 && <dl className="rc-metrics">
      {dimension.metrics.map((metric) => <div key={metric.label}>
        <dt>{metric.label}</dt>
        <dd>{metric.value === null ? '—' : `${metric.value}${metric.unit && metric.unit !== '%' ? ` ${metric.unit}` : metric.unit || ''}`}</dd>
        <small>{metric.sample}</small>
      </div>)}
    </dl>}

    <p className="rc-sample">
      {dimension.sample.games} game{dimension.sample.games === 1 ? '' : 's'} · {dimension.sample.moves} moves
      {dimension.period.from ? ` · ${dimension.period.from} to ${dimension.period.to}` : ''}
      {' · evidence confidence: '}{dimension.confidence}
    </p>

    {dimension.evidence.length > 0 && <>
      <button type="button" className="secondary compact" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((current) => !current)}>
        {open ? 'Hide' : 'Show'} evidence ({dimension.evidence.length})
      </button>
      <ul className="rc-evidence-list" id={panelId} hidden={!open}>
        {dimension.evidence.map((item) => <EvidenceItem key={`${item.gameKey}-${item.ply}`} item={item} onPractice={onPractice ? (evidence) => onPractice(evidence, dimension.id) : undefined} />)}
      </ul>
    </>}

    <details className="rc-details">
      <summary>What this cannot say</summary>
      <ul>{dimension.caveats.map((caveat) => <li key={caveat}>{caveat}</li>)}</ul>
      {!dimension.practice.available && <p className="rc-practice">
        <strong>No practice handoff yet.</strong> {dimension.practice.reason}
      </p>}
    </details>
  </article>;
}

// Six skill dimensions, each traceable to stored observations. Nothing here
// triggers an engine: the page reads one JSON document that the API builds from
// the imported dataset.
export function ReportCardPage({ onNavigate }) {
  const [players, setPlayers] = useState([]);
  const [player, setPlayer] = useState('');
  const [timeControl, setTimeControl] = useState('all');
  const [period, setPeriod] = useState('all');
  const [recent, setRecent] = useState(10);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [practiceError, setPracticeError] = useState('');

  useEffect(() => {
    let active = true;
    fetchReportCardPlayers()
      .then((payload) => {
        if (!active) return;
        const list = payload.players || [];
        setPlayers(list);
        if (list.length) setPlayer((current) => current || list[0].name);
      })
      .catch((loadError) => { if (active) setError(loadError.message || 'Could not list players.'); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!player) { setLoading(false); return undefined; }
    const controller = new AbortController();
    setLoading(true);
    setError('');
    fetchReportCard({ player, timeControl, period, recent }, { signal: controller.signal })
      .then((payload) => { setReport(payload); })
      .catch((loadError) => {
        if (loadError.name === 'AbortError') return;
        setReport(null);
        setError(loadError.message || 'Could not build the report card.');
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [player, timeControl, period, recent]);

  // Hand the whole dimension's drillable evidence to the training session, with
  // the clicked position first. Nothing is queued when validation fails.
  const startPractice = (evidence, dimensionId) => {
    const dimension = report?.dimensions.find((entry) => entry.id === dimensionId);
    const queue = buildReportPracticeQueue(dimension?.evidence || [evidence], {
      preferredKey: `report-${evidence.gameKey}-${evidence.ply}`,
      dimensionId
    });
    if (!queue.ok) {
      setPracticeError(queue.reason || 'This position cannot be drilled.');
      return;
    }
    setPracticeError('');
    setReportPracticeQueue(queue.positions);
    if (onNavigate) onNavigate('report-practice');
  };

  const coverageLine = useMemo(() => {
    if (!report) return '';
    const { coverage, dataset } = report;
    return `${coverage.games} game${coverage.games === 1 ? '' : 's'} reviewed from ${dataset?.counts?.games ?? '—'} stored · ${coverage.firstDate || '—'} to ${coverage.lastDate || '—'} · snapshot ${dataset?.version || 'unknown'}`;
  }, [report]);

  return <div className="page rc-page">
    <section className="hero">
      <div>
        <span className="eyebrow">Report card · stored observations</span>
        <h2>Six skills, measured from your own games.</h2>
        <p>{report ? report.summary.headline : 'Reading the collected dataset…'}</p>
        {report && <small>{coverageLine}</small>}
      </div>
      <label>
        <span className="eyebrow">Player</span>
        <select value={player} onChange={(event) => setPlayer(event.target.value)} aria-label="Player">
          {players.map((entry) => <option key={entry.name} value={entry.name}>{entry.name} ({entry.games})</option>)}
        </select>
      </label>
    </section>

    <section className="panel rc-controls" aria-label="Report filters">
      <div className="rc-control-group">
        <span className="eyebrow">Time control</span>
        <div className="button-row">
          {TIME_CONTROLS.map(([id, label]) => <button
            key={id}
            type="button"
            className={id === timeControl ? 'primary compact' : 'secondary compact'}
            aria-pressed={id === timeControl}
            onClick={() => setTimeControl(id)}
          >{label}</button>)}
        </div>
      </div>
      <label>
        <span className="eyebrow">Period</span>
        <select value={period} onChange={(event) => setPeriod(event.target.value)} aria-label="Period">
          {PERIODS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      <label>
        <span className="eyebrow">Recent window</span>
        <select value={recent} onChange={(event) => setRecent(Number(event.target.value))} aria-label="Recent window">
          {RECENT_WINDOWS.map((size) => <option key={size} value={size}>Last {size} games</option>)}
        </select>
      </label>
    </section>

    {error && <div className="error" role="alert">{error}</div>}
    {loading && <section className="panel" role="status">Building the report card from stored games…</section>}

    {!loading && !error && !report && <section className="panel empty-state">
      <p>No report yet.</p>
      <small>Import the collected dataset, then reload. The report never runs an engine.</small>
    </section>}

    {report && <>
      <section className="metrics rc-summary">
        <div className="metric"><span>Games</span><strong>{report.summary.games}</strong></div>
        <div className="metric"><span>Your moves</span><strong>{report.summary.moves}</strong></div>
        <div className="metric"><span>Score</span><strong>{report.summary.scorePercent === null ? '—' : `${report.summary.scorePercent}%`}</strong></div>
        <div className="metric"><span>Dimensions reported</span><strong>{report.dimensions.filter((dimension) => dimension.status === 'ok').length}/6</strong></div>
      </section>

      <section className="panel rc-highlights">
        <div>
          <span className="eyebrow">Steadiest areas</span>
          {report.summary.strengths.length === 0
            ? <p>No dimension currently clears the bar for a strength.</p>
            : <ul>{report.summary.strengths.map((entry) => <li key={entry.id}><strong>{entry.label}</strong> — {entry.headline}</li>)}</ul>}
        </div>
        <div>
          <span className="eyebrow">Most evidence of improvement</span>
          {report.summary.weaknesses.length === 0
            ? <p>No dimension currently meets the threshold for a weakness.</p>
            : <ul>{report.summary.weaknesses.map((entry) => <li key={entry.id}><strong>{entry.label}</strong> — {entry.headline}</li>)}</ul>}
        </div>
      </section>

      {practiceError && <div className="error" role="alert">{practiceError}</div>}

      <div className="rc-grid">
        {report.dimensions.map((dimension) => <DimensionCard key={dimension.id} dimension={dimension} onPractice={startPractice} />)}
      </div>

      <section className="panel">
        <span className="eyebrow">Recent versus historical</span>
        <h3>{report.recentVsHistorical.comparable ? `Last ${report.recentVsHistorical.window} games compared with the ${report.recentVsHistorical.historicalGames} before them` : 'Not enough dated games to compare windows'}</h3>
        <p>{report.recentVsHistorical.note}</p>
        {report.recentVsHistorical.rows.length > 0 && <div className="rc-table-wrap"><table className="rc-table">
          <thead><tr><th scope="col">Dimension</th><th scope="col">Metric</th><th scope="col">Historical</th><th scope="col">Recent</th><th scope="col">Change</th></tr></thead>
          <tbody>
            {report.recentVsHistorical.rows.map((row) => <tr key={row.id}>
              <td>{row.label}</td>
              <td>{row.metric}</td>
              <td>{row.historical}{row.unit === '%' ? '%' : ` ${row.unit}`}</td>
              <td>{row.recent}{row.unit === '%' ? '%' : ` ${row.unit}`}</td>
              <td className={row.improved ? 'rc-up' : row.delta === 0 ? '' : 'rc-down'}>
                {row.delta > 0 ? '+' : ''}{row.delta}{row.unit === '%' ? ' pts' : ''}
              </td>
            </tr>)}
          </tbody>
        </table></div>}
      </section>

      <section className="panel">
        <span className="eyebrow">Time-control separation</span>
        <h3>How the same measures differ by control</h3>
        <div className="rc-table-wrap"><table className="rc-table">
          <thead><tr><th scope="col">Control</th><th scope="col">Games</th><th scope="col">Score</th><th scope="col">ACPL</th><th scope="col">Blunders /100</th></tr></thead>
          <tbody>
            {report.byTimeControl.map((row) => <tr key={row.category}>
              <td>{row.category}{row.reported ? '' : ' (too few games to report)'}</td>
              <td>{row.games}</td>
              <td>{row.scorePercent === null ? '—' : `${row.scorePercent}%`}</td>
              <td>{row.acpl === null ? '—' : row.acpl}</td>
              <td>{row.blundersPer100Moves === null ? '—' : row.blundersPer100Moves}</td>
            </tr>)}
          </tbody>
        </table></div>
      </section>

      <section className="panel">
        <span className="eyebrow">Limits of this report</span>
        <ul>{report.limitations.map((limitation) => <li key={limitation}>{limitation}</li>)}</ul>
        <details className="rc-details">
          <summary>Thresholds used for the labels</summary>
          <pre className="rc-thresholds">{JSON.stringify(report.thresholds, null, 2)}</pre>
        </details>
        <small>One observation per game supplies the moves: {report.coverage.rule}</small>
      </section>
    </>}
  </div>;
}
