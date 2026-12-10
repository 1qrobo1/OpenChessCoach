import { useMemo, useState } from 'react';
import {
  Activity, BookOpen, Bomb, Crown, Flame, Hourglass, Minus, Puzzle,
  Sparkles, Swords, Target, TrendingDown, TrendingUp, Trophy
} from 'lucide-react';
import { Board } from '../components/Board.jsx';
import {
  OpeningsReportView,
  BlundersReportView,
  TacticsReportView,
  ConversionReportView,
  ClockReportView
} from '../components/DnaDeepReports.jsx';
import { buildDnaEloProfile } from '../state/dna-elo.js';
import { buildAnalyzedGameDataset } from '../state/dna-game-analyzer.js';
import {
  buildBlundersReport,
  buildClockReport,
  buildConversionReport,
  buildOpeningsReport,
  buildTacticsReport
} from '../state/dna-reports.js';
import { BAND_LABELS } from '../state/dna.js';
import { readAISettings } from '../state/library.js';
import { AiExplainButton } from '../components/AiExplainButton.jsx';

const REPORT_TABS = [
  { id: 'overview', label: 'Overview', icon: Activity },
  { id: 'opening', label: 'Openings', icon: BookOpen },
  { id: 'blunders', label: 'Blunders', icon: Bomb },
  { id: 'tactics', label: 'Tactics', icon: Puzzle },
  { id: 'conversion', label: 'Conversion', icon: Crown },
  { id: 'clock', label: 'Clock', icon: Hourglass }
];

const DNA_ICONS = {
  opening: BookOpen,
  blunders: Bomb,
  tactics: Puzzle,
  conversion: Crown,
  clock: Hourglass
};

const TACTICS_TABS = [
  { id: 'brilliant', label: 'Brilliant', icon: Sparkles },
  { id: 'tactics', label: 'Tactics', icon: Puzzle },
  { id: 'hanging', label: 'Hanging', icon: Swords },
  { id: 'mates', label: 'Mates', icon: Crown }
];

const TIME_CONTROL_OPTIONS = [
  { id: 'all', label: 'All' },
  { id: 'rapid', label: 'Rapid' },
  { id: 'blitz', label: 'Blitz' },
  { id: 'bullet', label: 'Bullet' }
];

const RANGE_OPTIONS = [
  { days: 90, label: 'Last 90 days' },
  { days: 365, label: 'Last year' },
  { days: 0, label: 'All time' }
];

function EloGauge({ elo = null, max = 3000 }) {
  const safeElo = Number.isFinite(Number(elo)) && elo !== null ? Math.max(0, Math.min(max, Number(elo))) : 0;
  const ratio = safeElo / max;
  const cx = 130;
  const cy = 128;
  const r = 88;
  // Arc sweeps from 210 deg (bottom-left) clockwise to -30 deg (bottom-right) = 240 deg total
  const startDeg = 210;
  const totalSweep = 240;
  const degToRad = (deg) => (deg * Math.PI) / 180;
  const pointAt = (deg, radius = r) => ({
    x: cx + radius * Math.cos(degToRad(deg)),
    y: cy - radius * Math.sin(degToRad(deg))
  });
  const arcPath = (fromDeg, toDeg) => {
    const start = pointAt(fromDeg);
    const end = pointAt(toDeg);
    const sweep = Math.abs(fromDeg - toDeg);
    const largeArc = sweep > 180 ? 1 : 0;
    return `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} A ${r} ${r} 0 ${largeArc} 1 ${end.x.toFixed(1)} ${end.y.toFixed(1)}`;
  };
  const endDeg = startDeg - totalSweep;
  const activeDeg = startDeg - totalSweep * ratio;
  const needleTip = pointAt(activeDeg, r - 12);
  const needleTail = pointAt(activeDeg, r - 28);
  const ticks = [0, 500, 1000, 1500, 2000, 2500, 3000];

  return (
    <div className="dna-gauge" data-testid="dna-elo-gauge">
      <svg viewBox="0 0 260 196" role="img" aria-label={`Estimated Elo: ${safeElo || 'not enough data'}`}>
        <path className="dna-gauge-track" d={arcPath(startDeg, endDeg)} />
        {safeElo > 0 && (
          <path className="dna-gauge-fill" d={arcPath(startDeg, activeDeg)} />
        )}
        {safeElo > 0 && (
          <line
            className="dna-gauge-needle"
            x1={needleTail.x}
            y1={needleTail.y}
            x2={needleTip.x}
            y2={needleTip.y}
          />
        )}
        {ticks.map((tick) => {
          const deg = startDeg - (tick / max) * totalSweep;
          const labelPt = pointAt(deg, r + 21);
          const tickOut = pointAt(deg, r + 6);
          const tickIn = pointAt(deg, r - 2);
          return (
            <g key={tick}>
              <line className="dna-gauge-tick" x1={tickIn.x} y1={tickIn.y} x2={tickOut.x} y2={tickOut.y} />
              <text className="dna-gauge-tick-label" x={labelPt.x} y={labelPt.y + 3} textAnchor="middle">
                {tick}
              </text>
            </g>
          );
        })}
        <text className="dna-gauge-value" x={cx} y={cy + 6} textAnchor="middle">
          {safeElo > 0 ? safeElo : '—'}
        </text>
        <text className="dna-gauge-caption" x={cx} y={cy + 30} textAnchor="middle">
          Estimated Elo
        </text>
      </svg>
    </div>
  );
}

function RatingSparkChart({ rating }) {
  const points = rating?.points || [];
  if (points.length < 2) {
    return (
      <div className="dna-spark-empty">
        <TrendingUp size={20} aria-hidden="true" />
        <p>Import or review rated games to plot your Elo curve over time.</p>
      </div>
    );
  }
  const width = 460;
  const height = 166;
  const pad = { left: 42, right: 16, top: 22, bottom: 26 };
  const vals = points.map((p) => p.rating);
  const rawMin = Math.min(...vals);
  const rawMax = Math.max(...vals);
  const span = Math.max(20, rawMax - rawMin);
  const minVal = Math.floor((rawMin - span * 0.18) / 5) * 5;
  const maxVal = Math.ceil((rawMax + span * 0.18) / 5) * 5;

  const firstTs = points[0].date;
  const lastTs = points[points.length - 1].date;
  const tsSpan = Math.max(1, lastTs - firstTs);
  const xAt = (ts, idx) => (tsSpan <= 1
    ? pad.left + (idx / Math.max(1, points.length - 1)) * (width - pad.left - pad.right)
    : pad.left + ((ts - firstTs) / tsSpan) * (width - pad.left - pad.right));
  const yAt = (val) => height - pad.bottom - ((val - minVal) / Math.max(1, maxVal - minVal)) * (height - pad.top - pad.bottom);

  const coords = points.map((p, idx) => ({ x: xAt(p.date, idx), y: yAt(p.rating), rating: p.rating, date: p.date }));
  const lineD = coords.map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`).join(' ');
  const areaD = `${lineD} L ${coords[coords.length - 1].x.toFixed(1)} ${height - pad.bottom} L ${coords[0].x.toFixed(1)} ${height - pad.bottom} Z`;

  let peakPt = coords[0];
  let lowPt = coords[0];
  for (const pt of coords) {
    if (pt.rating >= peakPt.rating) peakPt = pt;
    if (pt.rating <= lowPt.rating) lowPt = pt;
  }

  const yTicks = [minVal, Math.round((minVal + maxVal) / 2), maxVal];
  const fmtDate = (ms) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });

  return (
    <div className="dna-spark-wrap">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Rating progression from ${rating.lowest} to ${rating.highest}`}>
        <defs>
          <linearGradient id="dnaSparkGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--dna-accent-amber, var(--occ-mint))" stopOpacity="0.26" />
            <stop offset="100%" stopColor="var(--dna-accent-amber, var(--occ-mint))" stopOpacity="0.01" />
          </linearGradient>
        </defs>
        {yTicks.map((tick) => (
          <g key={tick}>
            <line className="dna-spark-grid" x1={pad.left} x2={width - pad.right} y1={yAt(tick)} y2={yAt(tick)} />
            <text className="dna-spark-axis" x={pad.left - 8} y={yAt(tick) + 3} textAnchor="end">{tick}</text>
          </g>
        ))}
        <path d={areaD} fill="url(#dnaSparkGrad)" />
        <path className="dna-spark-line" d={lineD} />
        <circle className="dna-spark-dot" cx={peakPt.x} cy={peakPt.y} r="3.5" />
        <text className="dna-spark-callout" x={Math.min(width - 48, Math.max(pad.left + 28, peakPt.x))} y={Math.max(13, peakPt.y - 8)} textAnchor="middle">
          Peak {peakPt.rating}
        </text>
        {lowPt !== peakPt && (
          <>
            <circle className="dna-spark-dot" cx={lowPt.x} cy={lowPt.y} r="3.5" />
            <text className="dna-spark-callout" x={Math.min(width - 48, Math.max(pad.left + 28, lowPt.x))} y={Math.min(height - pad.bottom - 4, lowPt.y + 14)} textAnchor="middle">
              Low {lowPt.rating}
            </text>
          </>
        )}
        <text className="dna-spark-axis" x={pad.left} y={height - 6}>{fmtDate(firstTs)}</text>
        <text className="dna-spark-axis" x={width - pad.right} y={height - 6} textAnchor="end">{fmtDate(lastTs)}</text>
      </svg>
      <div className="dna-spark-foot">
        <span>Now <strong className="is-amber">{rating.now}</strong></span>
        <span>Highest <strong>{rating.highest}</strong></span>
        <span>Lowest <strong>{rating.lowest}</strong></span>
      </div>
    </div>
  );
}

function evidenceTitle(item) {
  const move = item.moveNumber
    ? `${item.moveNumber}${item.playerColor === 'w' ? '.' : '...'} ${item.san}`
    : item.san;
  return `${move || 'Position'} · ${item.label}`;
}

function trendTone(delta) {
  if (!Number.isFinite(delta) || delta === 0) return 'flat';
  return delta > 0 ? 'up' : 'down';
}

export function DnaPage({ library = [], games = [], progress = {}, accountSync = null, aiSettings = null, onOpenGame, onNavigate }) {
  const resolvedAi = aiSettings ?? readAISettings();
  const [activeReport, setActiveReport] = useState('overview');
  const [timeControl, setTimeControl] = useState('all');
  const [rangeDays, setRangeDays] = useState(90);
  const [tacticTab, setTacticTab] = useState('tactics');
  const [hoveredCell, setHoveredCell] = useState(null);

  const analyzedDataset = useMemo(
    () => buildAnalyzedGameDataset({ library, games, accountSync }),
    [library, games, accountSync]
  );

  const profile = useMemo(() => buildDnaEloProfile({
    library,
    games,
    progress,
    accountSync,
    timeControl,
    rangeDays,
    preAnalyzedDataset: analyzedDataset
  }), [library, games, progress, accountSync, timeControl, rangeDays, analyzedDataset]);

  const activeDeepReport = useMemo(() => {
    const items = profile.analyzedItems || [];
    if (activeReport === 'opening') return buildOpeningsReport(items, profile);
    if (activeReport === 'blunders') return buildBlundersReport(items, profile);
    if (activeReport === 'tactics') return buildTacticsReport(items, profile);
    if (activeReport === 'conversion') return buildConversionReport(items, profile);
    if (activeReport === 'clock') return buildClockReport(items, profile);
    return null;
  }, [activeReport, profile]);

  const hasBaseline = profile.hasAnyGames || profile.rating.now !== null;
  const activeTactics = profile.tacticsCollection[tacticTab] || [];
  const baselineMin = Math.max(400, profile.baselineElo - 350);
  const baselineMax = Math.min(2900, profile.baselineElo + 350);
  const pillarPercent = (elo) => {
    if (!Number.isFinite(elo)) return 0;
    return Math.max(10, Math.min(96, ((elo - baselineMin) / Math.max(1, baselineMax - baselineMin)) * 100));
  };
  const baselineLinePct = Math.max(12, Math.min(88, ((profile.baselineElo - baselineMin) / Math.max(1, baselineMax - baselineMin)) * 100));

  const eloBarPercent = (elo) => {
    if (!Number.isFinite(elo)) return 0;
    return Math.max(8, Math.min(100, ((elo - 400) / (2600 - 400)) * 100));
  };

  return (
    <div className="page dna-v2" data-testid="dna-elo-page">
      {/* Top Player Performance Header */}
      <header className="dna-v2-header">
        <div className="dna-v2-identity">
          <div className="dna-v2-avatar" aria-hidden="true">
            {String(profile.playerName || 'P').slice(0, 1).toUpperCase()}
          </div>
          <div>
            <h1>{profile.playerName}</h1>
            <p className="dna-v2-subline">
              <span>{profile.totalGames} game{profile.totalGames === 1 ? '' : 's'}</span>
              <span aria-hidden="true">·</span>
              <span>{profile.providerLabel}</span>
              <span aria-hidden="true">·</span>
              <span title={profile.algorithmicGames > 0 ? `${profile.stockfishGames} engine-reviewed · ${profile.algorithmicGames} analyzed from PGN` : undefined}>
                {profile.reviewedGames} analyzed
              </span>
            </p>
          </div>
        </div>
        <div className="dna-v2-filters">
          <AiExplainButton
            aiSettings={resolvedAi}
            prompt={`Analyze my Chess DNA profile for ${profile.playerName} (baseline ${profile.baselineElo} Elo across ${profile.totalGames} games): ${(profile.weakestFirst || []).map((d) => `${d.displayLabel} ${d.elo ?? 'unrated'}`).join(', ')}. Give me a concise improvement plan.`}
            review={library?.[0]?.review || null}
            label="Explain more with AI"
            testId="ai-explain-more-dna-page"
            compact
          />
          <div className="dna-v2-seg" role="group" aria-label="Filter by time control">
            {TIME_CONTROL_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={timeControl === opt.id ? 'is-active' : ''}
                onClick={() => setTimeControl(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div className="dna-v2-seg" role="group" aria-label="Filter by date range">
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.days}
                type="button"
                className={rangeDays === opt.days ? 'is-active' : ''}
                onClick={() => setRangeDays(opt.days)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      {/* Deep-Dive Report Sub-Navigation */}
      <nav className="dna-subnav" aria-label="Chess DNA reports" data-testid="dna-report-tabs">
        {REPORT_TABS.map((tab) => {
          const Icon = tab.icon;
          const pillar = tab.id !== 'overview' ? profile.pillars.find((p) => p.id === tab.id) : null;
          return (
            <button
              key={tab.id}
              type="button"
              className={`dna-subnav-btn${activeReport === tab.id ? ' is-active' : ''}`}
              aria-current={activeReport === tab.id ? 'page' : undefined}
              onClick={() => setActiveReport(tab.id)}
              data-testid={`dna-tab-${tab.id}`}
            >
              <Icon size={15} aria-hidden="true" />
              <span>{tab.label}</span>
              {pillar?.elo ? <small>{pillar.elo}</small> : null}
            </button>
          );
        })}
      </nav>

      {activeReport === 'opening' ? (
        <OpeningsReportView report={activeDeepReport} onBack={() => setActiveReport('overview')} />
      ) : activeReport === 'blunders' ? (
        <BlundersReportView report={activeDeepReport} onBack={() => setActiveReport('overview')} onOpenGame={onOpenGame} />
      ) : activeReport === 'tactics' ? (
        <TacticsReportView report={activeDeepReport} onBack={() => setActiveReport('overview')} onOpenGame={onOpenGame} />
      ) : activeReport === 'conversion' ? (
        <ConversionReportView report={activeDeepReport} onBack={() => setActiveReport('overview')} onOpenGame={onOpenGame} />
      ) : activeReport === 'clock' ? (
        <ClockReportView report={activeDeepReport} onBack={() => setActiveReport('overview')} />
      ) : <>

      {/* Panel 1: How you are playing (Gauge + Win rate / Accuracy / Rating + Sparkline) */}
      <section className="panel dna-overview" aria-label="How you are playing">
        <div className="dna-panel-head">
          <h3>How you are playing</h3>
        </div>
        <div className="dna-overview-grid">
          <EloGauge elo={profile.estimatedElo} />

          <div className="dna-overview-stats">
            <div className="dna-stat-row">
              <div className="dna-stat-label">
                <Trophy size={14} aria-hidden="true" />
                <span>Win rate</span>
              </div>
              {profile.last30.total > 0 && (
                <div className="dna-wdl-bar" aria-label={`${profile.last30.won} won, ${profile.last30.drawn} drawn, ${profile.last30.lost} lost`}>
                  <i className="is-win" style={{ width: `${(profile.last30.won / profile.last30.total) * 100}%` }} />
                  <i className="is-draw" style={{ width: `${(profile.last30.drawn / profile.last30.total) * 100}%` }} />
                  <i className="is-loss" style={{ width: `${(profile.last30.lost / profile.last30.total) * 100}%` }} />
                </div>
              )}
              <strong className="dna-stat-big">{profile.winRate !== null ? `${profile.winRate}%` : '—'}</strong>
            </div>

            <div className="dna-stat-row">
              <div className="dna-stat-label">
                <Target size={14} aria-hidden="true" />
                <span>Accuracy</span>
              </div>
              <strong className="dna-stat-big">{profile.averageAccuracy !== null ? `${profile.averageAccuracy}%` : '—'}</strong>
            </div>

            <div className="dna-stat-row">
              <div className="dna-stat-label">
                <Activity size={14} aria-hidden="true" />
                <span>Rating</span>
                {profile.topPercent !== null && <span className="dna-top-pct">Top {profile.topPercent}%</span>}
              </div>
              <div className="dna-rating-line">
                <strong className="dna-stat-big">{profile.rating.now ?? '—'}</strong>
                {profile.rating.delta !== 0 && (
                  <span className={`dna-elo-delta ${profile.rating.delta > 0 ? 'up' : 'down'}`}>
                    {profile.rating.delta > 0 ? `↑ +${profile.rating.delta}` : `↓ ${profile.rating.delta}`}
                  </span>
                )}
              </div>
            </div>
          </div>

          <RatingSparkChart rating={profile.rating} />
        </div>
      </section>

      {/* Panel 2: Your last 30 games */}
      <section className="panel dna-last30" aria-label="Your last 30 games">
        <div className="dna-panel-head">
          <h3>Your last 30 games</h3>
          <div className="dna-last30-summary">
            <span><b className="dot is-win" /> {profile.last30.won} won</span>
            <span><b className="dot is-draw" /> {profile.last30.drawn} drawn</span>
            <span><b className="dot is-loss" /> {profile.last30.lost} lost</span>
            {profile.last30.bestStreak >= 2 && (
              <span className="dna-streak-count"><Flame size={14} aria-hidden="true" /> {profile.last30.bestStreak}</span>
            )}
          </div>
        </div>
        {profile.last30.items.length > 0 ? (
          <div className="dna-last30-tiles" data-testid="dna-last30-strip">
            {profile.last30.items.map((item, idx) => (
              <span
                key={`${item.key || item.id || idx}`}
                className={`dna-tile is-${item.outcome}${idx === profile.last30.items.length - 1 ? ' is-latest' : ''}`}
                title={`${item.title} · ${item.outcome}${item.rating ? ` (${item.rating})` : ''}`}
              >
                {item.onStreak ? <Flame size={13} aria-hidden="true" /> : null}
              </span>
            ))}
          </div>
        ) : (
          <p className="dna-empty-line">Import or review games to populate your last 30 results and win streaks.</p>
        )}
      </section>

      {/* Panel 3: Your Elos (5 vertical pillars) + Activity Heatmap */}
      <div className="dna-middle-grid">
        <section className="panel dna-pillars-card" aria-label="Your Elos" data-testid="dna-elo-pillars">
          <div className="dna-panel-head">
            <h3>Your Elos</h3>
            <span className="dna-panel-sub">
              {hasBaseline ? `Baseline ${profile.baselineElo} Elo` : 'Import games to establish baseline'}
            </span>
          </div>
          <div className="dna-pillars-stage">
            <div className="dna-pillars-baseline-label">
              <span>Rating</span>
              <strong>{hasBaseline ? profile.baselineElo : '—'}</strong>
              {profile.topPercent !== null && <small>Top {profile.topPercent}%</small>}
            </div>
            <div className="dna-pillars-bars">
              {hasBaseline && (
                <div
                  className="dna-baseline-rule"
                  style={{ bottom: `calc(${baselineLinePct}% + 36px)` }}
                  aria-hidden="true"
                />
              )}
              {profile.pillars.map((dim) => {
                const Icon = DNA_ICONS[dim.id] || Activity;
                const pct = pillarPercent(dim.elo);
                const above = dim.elo !== null && dim.elo >= profile.baselineElo;
                return (
                  <button
                    type="button"
                    className="dna-pillar-col is-clickable"
                    key={dim.id}
                    data-pillar={dim.id}
                    onClick={() => setActiveReport(dim.id)}
                    title={`Open ${dim.displayLabel} Elo deep-dive report`}
                  >
                    <span className={`dna-pillar-elo${dim.elo === null ? ' is-empty' : above ? ' is-above' : ' is-below'}`}>
                      {dim.elo !== null ? dim.elo : '—'}
                    </span>
                    <div className="dna-pillar-track">
                      <div
                        className={`dna-pillar-fill${above ? ' is-above' : ''}`}
                        style={{ height: `${pct}%` }}
                      />
                    </div>
                    <span className="dna-pillar-icon" aria-hidden="true"><Icon size={16} /></span>
                    <span className="dna-pillar-name">{dim.displayLabel}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        <section className="panel dna-activity-card" aria-label="Activity">
          <div className="dna-panel-head">
            <h3>Activity</h3>
            <div className="dna-activity-totals">
              <span><strong>{profile.activity.totalPlayed}</strong> games</span>
              <span aria-hidden="true">·</span>
              <span><strong>{profile.activity.totalReviewed}</strong> analyzed</span>
            </div>
          </div>
          <div className="dna-heatmap" role="grid" aria-label="12-week chess activity">
            {profile.activity.weeks.map((week, wIdx) => (
              <div className="dna-heatmap-col" key={wIdx}>
                {week.map((cell) => (
                  <button
                    type="button"
                    key={cell.date}
                    className={`dna-heat-cell lvl-${cell.level}${cell.isToday ? ' is-today' : ''}${cell.reviewed > 0 ? ' has-review' : ''}`}
                    aria-label={`${cell.label}: ${cell.played} games, ${cell.reviewed} analyzed`}
                    onMouseEnter={() => setHoveredCell(cell)}
                    onFocus={() => setHoveredCell(cell)}
                    onClick={() => setHoveredCell(cell)}
                  />
                ))}
              </div>
            ))}
          </div>
          <div className="dna-heatmap-foot">
            <span>
              {hoveredCell
                ? `${hoveredCell.label} · ${hoveredCell.played} game${hoveredCell.played === 1 ? '' : 's'}${hoveredCell.reviewed ? ` · ${hoveredCell.reviewed} analyzed` : ''}`
                : 'Last 12 weeks · dot = analyzed game'}
            </span>
          </div>
        </section>
      </div>

      {/* Panel 4: Chess DNA Report — Your five parts, weakest first (ALL IN ELO) */}
      <section className="panel dna-report-v2" aria-label="Chess DNA report" data-testid="dna-weakest-first">
        <header className="dna-report-head">
          <div className="dna-report-title">
            <span className="dna-report-mark" aria-hidden="true"><Activity size={20} /></span>
            <div>
              <span className="eyebrow">Chess DNA report</span>
              <h3>Your five parts, weakest first</h3>
            </div>
          </div>
          <span className="dna-report-count">
            {profile.reviewedGames} analyzed game{profile.reviewedGames === 1 ? '' : 's'}
            {profile.commonControl ? ` · ${profile.commonControl}` : ''}
          </span>
        </header>

        <div className="dna-rows">
          {profile.weakestFirst.map((dim) => {
            const Icon = DNA_ICONS[dim.id] || Activity;
            const tone = trendTone(dim.eloDelta);
            const TrendIcon = tone === 'up' ? TrendingUp : tone === 'down' ? TrendingDown : Minus;
            const deltaText = Number.isFinite(dim.eloDelta) && dim.eloDelta !== 0
              ? `${dim.eloDelta > 0 ? '+' : ''}${dim.eloDelta}`
              : '—';

            return (
              <article className={`dna-row${dim.elo === null ? ' is-empty' : ''}`} key={dim.id} data-dimension={dim.id}>
                <span className="dna-row-icon" aria-hidden="true"><Icon size={18} /></span>
                <div className="dna-row-main">
                  <div className="dna-row-top">
                    <button type="button" className="dna-row-label-btn" onClick={() => setActiveReport(dim.id)}>
                      <span className="dna-row-label">{dim.displayLabel}</span>
                      <span className="dna-row-open-hint">View report →</span>
                    </button>
                    <span className={`dna-band ${dim.band}`}>{BAND_LABELS[dim.band] || dim.band}</span>
                    <span className="dna-row-score" data-testid={`dna-elo-${dim.id}`}>
                      {dim.elo === null ? '—' : dim.elo}
                      <small>{dim.elo === null ? 'no data' : ' Elo'}</small>
                    </span>
                  </div>
                  <div
                    className="dna-track"
                    role="img"
                    aria-label={`${dim.displayLabel}: ${dim.elo === null ? 'insufficient evidence' : `${dim.elo} Elo`}`}
                  >
                    <i style={{ width: `${eloBarPercent(dim.elo)}%` }} />
                  </div>
                  <small className="dna-row-detail">{dim.detail}</small>
                  <small className="dna-row-meta">
                    {dim.sample.games} game{dim.sample.games === 1 ? '' : 's'} · {dim.sample.moves} move{dim.sample.moves === 1 ? '' : 's'}
                    {dim.estimatedFromSmallSample ? ' · early estimate' : ` · confidence: ${dim.confidence}`}
                  </small>
                  {dim.evidence.length > 0 && (
                    <details className="dna-evidence">
                      <summary>Key moves ({dim.evidence.length})</summary>
                      <ul>
                        {dim.evidence.map((item, index) => (
                          <li key={`${item.gameKey}-${item.ply}-${index}`}>
                            <strong>{evidenceTitle(item)}</strong>
                            <small>
                              {item.winDrop === null ? '' : `-${item.winDrop} win%`}
                              {item.opponent ? ` · vs ${item.opponent}` : ''}
                              {item.date ? ` · ${item.date}` : ''}
                            </small>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </div>
                <span className={`dna-delta ${tone}`} title={dim.trend?.note || 'Elo trend across recent games'}>
                  <TrendIcon size={13} aria-hidden="true" />
                  {deltaText}
                </span>
              </article>
            );
          })}
        </div>
        <p className="dna-caption">
          {hasBaseline
            ? `Each Chess DNA part is expressed as an estimated Elo anchored to your rating baseline (${profile.baselineElo} Elo). Trend badges compare your newest games against earlier ones in Elo points.`
            : 'Import or play games to compute your Elo baseline and per-part performance breakdown.'}
        </p>
      </section>

      {/* Panel 5: Tactics collection */}
      <section className="panel dna-tactics-card" aria-label="Tactics collection" data-testid="dna-tactics-collection">
        <div className="dna-panel-head">
          <h3>Tactics collection</h3>
          <span className="dna-panel-sub">Pulled automatically from your analyzed games</span>
        </div>
        <div className="dna-tactics-layout">
          <div className="dna-tactics-tabs" role="tablist" aria-label="Tactics categories">
            {TACTICS_TABS.map((tab) => {
              const Icon = tab.icon;
              const count = (profile.tacticsCollection[tab.id] || []).length;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={tacticTab === tab.id}
                  className={`dna-tactics-tab${tacticTab === tab.id ? ' is-active' : ''}`}
                  onClick={() => setTacticTab(tab.id)}
                >
                  <Icon size={16} aria-hidden="true" />
                  <span>{tab.label}</span>
                  <small>{count}</small>
                </button>
              );
            })}
          </div>
          <div className="dna-tactics-grid">
            {activeTactics.length > 0 ? activeTactics.slice(0, 4).map((entry) => (
              <button
                type="button"
                key={entry.id}
                className="dna-tactic-tile"
                onClick={() => entry.review && onOpenGame?.(entry.review)}
              >
                <div className="dna-tactic-board">
                    <Board
                      fen={entry.prevFen}
                      orientation={entry.color === 'b' ? 'b' : 'w'}
                      bestMove={entry.bestMoveUci || undefined}
                      showCoordinates={false}
                      showFooter={false}
                    />
                  </div>
                  <div className="dna-tactic-meta">
                    <strong>{entry.motifLabel}</strong>
                    <span>{entry.moveNumber}{entry.color === 'b' ? '...' : '.'} {entry.san} · {entry.gameTitle}</span>
                  </div>
                </button>
              )) : (
                <div className="dna-tactics-empty">
                  <p>No {tacticTab} moments found in your analyzed games yet.</p>
                  {onNavigate && (
                    <button type="button" className="secondary compact" onClick={() => onNavigate('review')}>
                      Review a game
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>
      </>}
    </div>
  );
}
