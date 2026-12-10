import { useMemo, useState } from 'react';
import {
  ArrowLeft, BookOpen, Bomb, ChevronLeft, ChevronRight, Clock, Crown,
  Flame, Hourglass, Puzzle, Sparkles, Swords, Zap
} from 'lucide-react';
import { Board } from './Board.jsx';

function formatDelta(delta, unit = '') {
  if (!Number.isFinite(Number(delta)) || Number(delta) === 0) return '0' + unit;
  const num = Number(delta);
  return `${num > 0 ? '↑ +' : '↓ '}${num}${unit}`;
}

function deltaTone(delta, lowerIsBetter = false) {
  const num = Number(delta);
  if (!Number.isFinite(num) || num === 0) return 'flat';
  const good = lowerIsBetter ? num < 0 : num > 0;
  return good ? 'up' : 'down';
}

function DualLineEloChart({ points = [], metricLabel = 'Elo', peerBracket = '1200-1400' }) {
  if (!Array.isArray(points) || points.length < 2) {
    return (
      <div className="dna-dual-chart">
        <div className="dna-dual-legend">
          <span><i className="is-amber" /> {metricLabel} Elo</span>
          <span><i className="is-dashed" /> Rating ({peerBracket})</span>
        </div>
        <div className="dna-spark-empty">
          <p>Analyze at least 2 games in this filter to plot your {metricLabel.toLowerCase()} Elo trend.</p>
        </div>
      </div>
    );
  }
  const safePoints = points;
  const width = 460;
  const height = 178;
  const pad = { left: 42, right: 16, top: 20, bottom: 26 };
  const allVals = safePoints.flatMap((p) => [p.metricElo, p.ratingElo]).filter(Number.isFinite);
  const rawMin = Math.min(...allVals);
  const rawMax = Math.max(...allVals);
  const span = Math.max(80, rawMax - rawMin);
  const minVal = Math.floor((rawMin - span * 0.16) / 25) * 25;
  const maxVal = Math.ceil((rawMax + span * 0.16) / 25) * 25;
  const xAt = (idx) => pad.left + (idx / Math.max(1, safePoints.length - 1)) * (width - pad.left - pad.right);
  const yAt = (v) => height - pad.bottom - ((v - minVal) / Math.max(1, maxVal - minVal)) * (height - pad.top - pad.bottom);

  const metricD = safePoints.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(p.metricElo).toFixed(1)}`).join(' ');
  const ratingD = safePoints.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(p.ratingElo).toFixed(1)}`).join(' ');
  const areaD = `${metricD} L ${xAt(safePoints.length - 1).toFixed(1)} ${height - pad.bottom} L ${xAt(0).toFixed(1)} ${height - pad.bottom} Z`;
  const ticks = [minVal, Math.round((minVal + maxVal) / 2), maxVal];
  const last = safePoints[safePoints.length - 1];

  return (
    <div className="dna-dual-chart">
      <div className="dna-dual-legend">
        <span><i className="is-amber" /> {metricLabel} Elo</span>
        <span><i className="is-dashed" /> Rating ({peerBracket})</span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${metricLabel} Elo progression`}>
        <defs>
          <linearGradient id={`dualGrad-${metricLabel}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--dna-accent-amber, var(--occ-mint, #8fd6a8))" stopOpacity="0.24" />
            <stop offset="100%" stopColor="var(--dna-accent-amber, var(--occ-mint, #8fd6a8))" stopOpacity="0.01" />
          </linearGradient>
        </defs>
        {ticks.map((t) => (
          <g key={t}>
            <line className="dna-spark-grid" x1={pad.left} x2={width - pad.right} y1={yAt(t)} y2={yAt(t)} />
            <text className="dna-spark-axis" x={pad.left - 8} y={yAt(t) + 3} textAnchor="end">{t}</text>
          </g>
        ))}
        <path d={areaD} fill={`url(#dualGrad-${metricLabel})`} />
        <path className="dna-dual-rating-line" d={ratingD} />
        <path className="dna-spark-line" d={metricD} />
        <circle className="dna-spark-dot" cx={xAt(safePoints.length - 1)} cy={yAt(last.metricElo)} r="4" />
        <text className="dna-spark-axis" x={pad.left} y={height - 6}>{safePoints[0].label}</text>
        <text className="dna-spark-axis" x={width - pad.right} y={height - 6} textAnchor="end">{last.label}</text>
      </svg>
    </div>
  );
}

function PeerBarRow({ label, value, pct = 0, peerPct = null, tone = 'amber', delta = null, deltaUnit = '', lowerIsBetter = false, status = null, icon = null }) {
  const safePct = Math.max(0, Math.min(100, Number(pct) || 0));
  const safePeer = Number.isFinite(Number(peerPct)) ? Math.max(3, Math.min(97, Number(peerPct))) : null;
  return (
    <div className="dna-bar-row">
      <span className="dna-bar-label">
        {icon && <span className="dna-bar-icon" aria-hidden="true">{icon}</span>}
        {label}
      </span>
      <div className="dna-bar-track">
        <div className={`dna-bar-fill is-${tone}`} style={{ width: `${safePct}%` }} />
        {safePeer !== null && <span className="dna-peer-tick" style={{ left: `${safePeer}%` }} title={`Peer benchmark (${safePeer}%)`} />}
      </div>
      <strong className="dna-bar-val">{value}</strong>
      {delta !== null && delta !== undefined && (
        <span className={`dna-elo-delta ${deltaTone(delta, lowerIsBetter)}`}>
          {formatDelta(delta, deltaUnit)}
        </span>
      )}
      {status && <span className={`dna-status-tag is-${status.toLowerCase().replace(/\s+/g, '-')}`}>{status}</span>}
    </div>
  );
}

function ReportHeroCard({ report, icon: Icon, subtitle, onBack }) {
  return (
    <section className="panel dna-deep-hero" data-testid={`dna-report-${report.id}`}>
      <div className="dna-deep-hero-top">
        <div className="dna-deep-title-wrap">
          {onBack && (
            <button type="button" className="dna-back-btn" onClick={onBack} aria-label="Back to Chess DNA overview">
              <ArrowLeft size={16} aria-hidden="true" />
            </button>
          )}
          <span className="dna-deep-icon" aria-hidden="true"><Icon size={20} /></span>
          <div>
            <h3>{report.title} Elo</h3>
            <p className="dna-deep-sub">{subtitle}</p>
          </div>
        </div>
        <span className="dna-peer-legend">
          <i className="dna-peer-tick-sample" aria-hidden="true" /> Players at {report.peerBracket}
        </span>
      </div>

      <div className="dna-deep-hero-grid">
        <div className="dna-deep-hero-left">
          <div className="dna-deep-elo-line">
            <strong className="dna-deep-elo-num">{report.elo ?? '—'}</strong>
            {report.elo !== null && report.elo !== undefined && <span className="dna-deep-elo-unit">Elo</span>}
            {report.elo !== null && report.delta !== 0 && (
              <span className={`dna-elo-delta ${deltaTone(report.delta)}`}>
                {formatDelta(report.delta)}
              </span>
            )}
          </div>
          <div className="dna-deep-metrics">
            {report.heroMetrics.map((m) => (
              <PeerBarRow
                key={m.label}
                label={m.label}
                value={m.value}
                pct={m.pct}
                peerPct={m.peerPct}
                tone="amber"
                delta={m.delta}
                deltaUnit={m.deltaUnit || ''}
                lowerIsBetter={m.lowerIsBetter}
              />
            ))}
          </div>
        </div>
        <DualLineEloChart points={report.trendPoints} metricLabel={report.title} peerBracket={report.peerBracket} />
      </div>
    </section>
  );
}

function DonutRing({ pct = 0, label, color = 'var(--dna-accent-amber, var(--occ-mint, #8fd6a8))' }) {
  const safe = Math.max(0, Math.min(100, Number(pct) || 0));
  const r = 34;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - safe / 100);
  return (
    <div className="dna-donut">
      <span className="dna-donut-label">{label}</span>
      <svg viewBox="0 0 88 88" role="img" aria-label={`${label}: ${safe}%`}>
        <circle className="dna-donut-track" cx="44" cy="44" r={r} />
        <circle
          className="dna-donut-fill"
          cx="44"
          cy="44"
          r={r}
          stroke={color}
          strokeDasharray={circ}
          strokeDashoffset={offset}
          transform="rotate(-90 44 44)"
        />
        <text className="dna-donut-value" x="44" y="48" textAnchor="middle">{safe}%</text>
      </svg>
    </div>
  );
}

function PhaseBlockGrid({ items = [], showDelta = false }) {
  return (
    <div className="dna-phase-grid">
      {items.map((item) => (
        <div className="dna-phase-col" key={item.id}>
          <strong className="dna-phase-pct">{item.pct > 0 ? `${item.pct}%` : '—'}</strong>
          <div className="dna-phase-box">
            {Number.isFinite(item.peerPct) && (
              <span className="dna-phase-peer-rule" style={{ bottom: `${Math.min(95, Math.max(5, item.peerPct))}%` }} />
            )}
            <div className="dna-phase-fill" style={{ height: item.pct > 0 ? `${Math.min(100, Math.max(4, item.pct))}%` : '0%' }} />
          </div>
          <span className="dna-phase-label">{item.label}</span>
          {showDelta && Number.isFinite(item.delta) && (
            <span className={`dna-phase-delta ${deltaTone(item.delta, true)}`}>
              {item.delta > 0 ? `+${item.delta}%` : `${item.delta}%`}
            </span>
          )}
          {item.status && (
            <span className={`dna-status-tag is-${item.status.toLowerCase().replace(/\s+/g, '-')}`}>
              {item.status}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

function MiniBoardCard({ item, onOpenGame, frameTone = 'default', showBestArrow = false, showPlayedArrow = true }) {
  const moveText = `${item.moveNumber}${item.color === 'b' ? '...' : '.'} ${item.playedSan || item.san || ''}`;
  const drop = Number(item.winDrop || 0);
  const outcomeClass = item.outcome === 'win' ? 'is-win' : item.outcome === 'loss' ? 'is-loss' : 'is-draw';
  const outcomeLabel = item.outcome === 'win' ? 'Won' : item.outcome === 'loss' ? 'Lost' : 'Draw';

  return (
    <button
      type="button"
      className={`dna-mini-card is-frame-${frameTone}`}
      onClick={() => item.review && onOpenGame?.(item.review)}
    >
      <div className="dna-mini-board">
        <Board
          fen={item.prevFen}
          orientation={item.color === 'b' ? 'b' : 'w'}
          bestMove={showBestArrow ? (item.bestMoveUci || undefined) : (showPlayedArrow ? (item.playedUci || undefined) : undefined)}
          secondaryArrow={showBestArrow && showPlayedArrow && item.playedUci && item.playedUci !== item.bestMoveUci ? item.playedUci : null}
          showCoordinates={false}
          showFooter={false}
        />
      </div>
      <div className="dna-mini-meta">
        <div className="dna-mini-move-row">
          <strong>
            {moveText}
            {item.bestSan && item.bestSan !== item.playedSan ? <span className="dna-mini-arrow-best"> → {item.bestSan}</span> : null}
          </strong>
          {item.date && <span className="dna-mini-date">{item.date}</span>}
        </div>
        {drop > 0 && (
          <div className="dna-mini-drop-row">
            <div className="dna-mini-drop-track"><i style={{ width: `${Math.min(100, drop)}%` }} /></div>
            <span className="dna-mini-drop-val">-{drop}%</span>
          </div>
        )}
        <div className="dna-mini-foot">
          {item.motifType ? (
            <span className={`dna-mini-badge ${item.result === 'found' ? 'is-win' : 'is-loss'}`}>
              {item.motifType}
            </span>
          ) : (
            <span className={`dna-mini-badge ${outcomeClass}`}>{outcomeLabel}</span>
          )}
          <span className="dna-mini-opp">{item.opponent ? `vs ${item.opponent}` : item.gameTitle}</span>
        </div>
      </div>
    </button>
  );
}

// ---------------------------------------------------------------------------
// 1. OPENINGS REPORT VIEW
// ---------------------------------------------------------------------------
function OpeningsTable({ title, rows, peerBracket }) {
  const maxGames = Math.max(1, ...rows.map((r) => r.games));
  return (
    <section className="panel dna-openings-table-card">
      <div className="dna-panel-head">
        <h3>{title}</h3>
        <span className="dna-peer-legend"><i className="dna-peer-tick-sample" /> Players at {peerBracket}</span>
      </div>
      {rows.length > 0 ? (
        <div className="dna-openings-table" role="table">
          <div className="dna-openings-row is-head" role="row">
            <span>Opening</span>
            <span>Won / Drawn / Lost</span>
            <span>Games</span>
            <span>Accuracy</span>
            <span>Exit eval</span>
            <span>Book</span>
          </div>
          {rows.map((row) => (
            <div className="dna-openings-row" role="row" key={`${row.color}-${row.name}`}>
              <div className="dna-op-name">
                <strong>{row.name}</strong>
                <small>{row.line}</small>
              </div>
              <div className="dna-op-wdl">
                {row.winPct > 0 && <i className="is-win" style={{ width: `${row.winPct}%` }}>{row.winPct >= 18 ? `${row.winPct}%` : ''}</i>}
                {row.drawPct > 0 && <i className="is-draw" style={{ width: `${row.drawPct}%` }}>{row.drawPct >= 18 ? `${row.drawPct}%` : ''}</i>}
                {row.lossPct > 0 && <i className="is-loss" style={{ width: `${row.lossPct}%` }}>{row.lossPct >= 18 ? `${row.lossPct}%` : ''}</i>}
              </div>
              <div className="dna-op-games">
                <strong>{row.games}</strong>
                <span className="dna-op-mini-bar"><i style={{ width: `${(row.games / maxGames) * 100}%` }} /></span>
              </div>
              <strong className="dna-op-num">{row.accuracy.toFixed(1)}</strong>
              <span className={`dna-op-eval ${row.exitEval >= 0.3 ? 'is-pos' : row.exitEval <= -0.3 ? 'is-neg' : ''}`}>
                {row.exitEval > 0 ? `+${row.exitEval.toFixed(1)}` : row.exitEval.toFixed(1)}
              </span>
              <div className="dna-op-book">
                <span>{row.bookDepth.toFixed(1)}</span>
                <div className="dna-bar-track is-compact">
                  <div className="dna-bar-fill is-amber" style={{ width: `${Math.min(100, (row.bookDepth / 10) * 100)}%` }} />
                  <span className="dna-peer-tick" style={{ left: `${Math.min(95, (row.peerBookDepth / 10) * 100)}%` }} />
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="dna-empty-line">Review more games as {title.includes('White') ? 'White' : 'Black'} to populate your repertoire stats.</p>
      )}
    </section>
  );
}

export function OpeningsReportView({ report, onBack }) {
  return (
    <div className="dna-deep-stack">
      <ReportHeroCard
        report={report}
        icon={BookOpen}
        subtitle={`Opening accuracy, book depth, and repertoire results across ${report.gamesCount} analyzed games.`}
        onBack={onBack}
      />

      <section className="panel">
        <div className="dna-panel-head">
          <h3>How you come out of the opening</h3>
          <span className="dna-panel-sub">After move 10 · {report.exitStatus.total} games</span>
        </div>
        <div className="dna-split-summary">
          <div className="dna-op-wdl is-tall">
            {report.exitStatus.betterPct > 0 && <i className="is-win" style={{ width: `${report.exitStatus.betterPct}%` }}>Better {report.exitStatus.betterPct}%</i>}
            {report.exitStatus.equalPct > 0 && <i className="is-draw" style={{ width: `${report.exitStatus.equalPct}%` }}>Equal {report.exitStatus.equalPct}%</i>}
            {report.exitStatus.worsePct > 0 && <i className="is-loss" style={{ width: `${report.exitStatus.worsePct}%` }}>Worse {report.exitStatus.worsePct}%</i>}
          </div>
          <div className="dna-split-legend">
            <span><b className="dot is-win" /> Better ({report.exitStatus.betterGames})</span>
            <span><b className="dot is-draw" /> Equal ({report.exitStatus.equalGames})</span>
            <span><b className="dot is-loss" /> Worse ({report.exitStatus.worseGames})</span>
            {report.exitStatus.deltaBetter !== 0 && (
              <span className={`dna-elo-delta ${deltaTone(report.exitStatus.deltaBetter)}`}>
                {formatDelta(report.exitStatus.deltaBetter, '%')} better exits
              </span>
            )}
          </div>
        </div>
      </section>

      <OpeningsTable title="Your openings with White" rows={report.whiteOpenings} peerBracket={report.peerBracket} />
      <OpeningsTable title="Your openings with Black" rows={report.blackOpenings} peerBracket={report.peerBracket} />

      {report.weapon && (
        <section className="panel dna-weapon-card">
          <div className="dna-panel-head">
            <h3>Your weapon</h3>
            <span className="dna-panel-sub">{report.weapon.color === 'w' ? 'With White' : 'With Black'}</span>
          </div>
          <div className="dna-weapon-top">
            <div className="dna-weapon-title-col">
              <h4>{report.weapon.name}</h4>
              <div className="dna-op-wdl is-tall">
                {report.weapon.winPct > 0 && <i className="is-win" style={{ width: `${report.weapon.winPct}%` }}>{report.weapon.winPct}%</i>}
                {report.weapon.drawPct > 0 && <i className="is-draw" style={{ width: `${report.weapon.drawPct}%` }}>{report.weapon.drawPct}%</i>}
                {report.weapon.lossPct > 0 && <i className="is-loss" style={{ width: `${report.weapon.lossPct}%` }}>{report.weapon.lossPct}%</i>}
              </div>
            </div>
            <div className="dna-weapon-donuts">
              <DonutRing pct={report.weapon.winPct} label="Games won" />
              <DonutRing pct={report.weapon.sharePct} label="Share of games" color="var(--occ-mint, #8fd6a8)" />
            </div>
          </div>
          <div className="dna-deep-metrics">
            <PeerBarRow label="Games" value={`${report.weapon.games} games`} pct={Math.min(100, report.weapon.sharePct * 2)} delta={report.weapon.gamesDelta} />
            <PeerBarRow label="Accuracy" value={`${report.weapon.accuracy.toFixed(1)}`} pct={report.weapon.accuracy} delta={report.weapon.accuracyDelta} />
            <PeerBarRow label="Book depth" value={`${report.weapon.bookDepth.toFixed(1)} moves`} pct={Math.min(100, (report.weapon.bookDepth / 10) * 100)} peerPct={Math.min(95, (report.weapon.peerBookDepth / 10) * 100)} delta={report.weapon.bookDepthDelta} />
          </div>
        </section>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 2. BLUNDERS REPORT VIEW
// ---------------------------------------------------------------------------
export function BlundersReportView({ report, onBack, onOpenGame }) {
  return (
    <div className="dna-deep-stack">
      <ReportHeroCard
        report={report}
        icon={Bomb}
        subtitle={`Blunder rate, hanging pieces, and root causes across ${report.gamesCount} analyzed games.`}
        onBack={onBack}
      />

      <section className="panel">
        <div className="dna-panel-head">
          <h3>Do I hang pieces and throw games?</h3>
          <span className="dna-panel-sub">{report.gameTiles.length} recent games</span>
        </div>
        <PeerBarRow
          label="Blunders a game"
          value={report.gamesCount > 0 ? `${report.blundersPerGame.toFixed(2)}` : '—'}
          pct={report.gamesCount > 0 ? Math.min(100, (report.blundersPerGame / 4) * 100) : 0}
          peerPct={Math.min(92, (report.peerBlunders / 4) * 100)}
          tone="amber"
          lowerIsBetter
        />
        {report.gameTiles.length > 0 && (
          <>
            <div className="dna-blunder-strip" aria-label="Per-game blunder quality">
              {report.gameTiles.map((tile) => (
                <span key={tile.id} className={`dna-b-tile is-${tile.status}`} title={`${tile.title}: ${tile.status} (${tile.blunders} blunders)`} />
              ))}
            </div>
            <div className="dna-op-wdl is-tall" style={{ marginTop: 12 }}>
              {report.breakdown.spotlessPct > 0 && <i className="is-win" style={{ width: `${report.breakdown.spotlessPct}%` }}>{report.breakdown.spotlessPct >= 14 ? `${report.breakdown.spotlessPct}%` : ''}</i>}
              {report.breakdown.cleanPct > 0 && <i className="is-mint" style={{ width: `${report.breakdown.cleanPct}%` }}>{report.breakdown.cleanPct >= 14 ? `${report.breakdown.cleanPct}%` : ''}</i>}
              {report.breakdown.blunderPct > 0 && <i className="is-blunder" style={{ width: `${report.breakdown.blunderPct}%` }}>{report.breakdown.blunderPct >= 14 ? `${report.breakdown.blunderPct}%` : ''}</i>}
              {report.breakdown.thrownPct > 0 && <i className="is-loss" style={{ width: `${report.breakdown.thrownPct}%` }}>{report.breakdown.thrownPct >= 14 ? `${report.breakdown.thrownPct}%` : ''}</i>}
            </div>
            <div className="dna-split-legend">
              <span><b className="dot is-win" /> Spotless ({report.breakdown.spotlessPct}%)</span>
              <span><b className="dot is-mint" /> Clean ({report.breakdown.cleanPct}%)</span>
              <span><b className="dot is-blunder" /> Had a blunder ({report.breakdown.blunderPct}%)</span>
              <span><b className="dot is-loss" /> Thrown by one move ({report.breakdown.thrownPct}%)</span>
            </div>
          </>
        )}
      </section>

      <section className="panel">
        <div className="dna-panel-head">
          <h3>Why you blunder</h3>
          <span className="dna-panel-sub">Categorized with our tactical motif detector</span>
        </div>
        <div className="dna-deep-metrics">
          {report.causes.map((c) => (
            <PeerBarRow key={c.id} label={c.label} value={report.gamesCount > 0 ? `${c.pct}% (${c.count})` : '—'} pct={report.gamesCount > 0 ? c.pct : 0} tone="coral" />
          ))}
        </div>
      </section>

      <section className="panel">
        <div className="dna-panel-head">
          <h3>When they happen, and whose they were</h3>
        </div>
        <PhaseBlockGrid items={report.phases} showDelta />
      </section>

      <section className="panel">
        <div className="dna-panel-head">
          <h3>Your worst moves</h3>
          <span className="dna-panel-sub"><i className="dot is-amber" /> Your move · click any board to open review</span>
        </div>
        {report.worstMoves.length > 0 ? (
          <div className="dna-mini-grid">
            {report.worstMoves.map((mv) => (
              <MiniBoardCard key={mv.id} item={mv} onOpenGame={onOpenGame} showBestArrow={false} showPlayedArrow />
            ))}
          </div>
        ) : (
          <p className="dna-empty-line">No major blunders recorded in this range. Keep it spotless!</p>
        )}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 3. TACTICS REPORT VIEW
// ---------------------------------------------------------------------------
export function TacticsReportView({ report, onBack, onOpenGame }) {
  const [sideFilter, setSideFilter] = useState('player');
  const [catTab, setCatTab] = useState('tactics');
  const [typeFilter, setTypeFilter] = useState('all');
  const [pieceFilter, setPieceFilter] = useState('all');
  const [resultFilter, setResultFilter] = useState('all');
  const [page, setPage] = useState(0);

  const TABS = [
    { id: 'brilliant', label: 'Brilliant', icon: Sparkles },
    { id: 'tactics', label: 'Tactics', icon: Puzzle },
    { id: 'hanging', label: 'Hanging', icon: Swords },
    { id: 'mates', label: 'Mates', icon: Crown }
  ];

  const matchesSide = (entry) => (sideFilter === 'allowed' ? entry.side === 'allowed' : entry.side !== 'allowed');

  const categoryItems = useMemo(() => {
    return report.collection.filter((entry) => entry.category === catTab && matchesSide(entry));
  }, [report.collection, catTab, sideFilter]);

  const uniqueTypes = useMemo(() => [...new Set(categoryItems.map((e) => e.motifType).filter(Boolean))], [categoryItems]);
  const uniquePieces = useMemo(() => [...new Set(categoryItems.map((e) => e.piece).filter(Boolean))], [categoryItems]);

  const filtered = useMemo(() => {
    return categoryItems.filter((entry) => {
      if (typeFilter !== 'all' && entry.motifType !== typeFilter) return false;
      if (pieceFilter !== 'all' && entry.piece !== pieceFilter) return false;
      if (resultFilter !== 'all' && entry.result !== resultFilter) return false;
      return true;
    });
  }, [categoryItems, typeFilter, pieceFilter, resultFilter]);

  const pageSize = 4;
  const maxPage = Math.max(0, Math.ceil(filtered.length / pageSize) - 1);
  const safePage = Math.min(page, maxPage);
  const slice = filtered.slice(safePage * pageSize, safePage * pageSize + pageSize);

  const foundCount = categoryItems.filter((e) => e.result === 'found').length;
  const foundPct = categoryItems.length ? Math.round((foundCount / categoryItems.length) * 100) : 0;
  const missedPct = categoryItems.length ? 100 - foundPct : 0;

  return (
    <div className="dna-deep-stack">
      <ReportHeroCard
        report={report}
        icon={Puzzle}
        subtitle={`Motif spotting, hanging piece captures, and mate vision across ${report.gamesCount} analyzed games.`}
        onBack={onBack}
      />

      <section className="panel">
        <div className="dna-panel-head">
          <h3>Do you spot the motif?</h3>
          <span className="dna-peer-legend"><i className="dna-peer-tick-sample" /> Players at {report.peerBracket}</span>
        </div>
        <div className="dna-deep-metrics">
          {report.motifs.map((m) => (
            <PeerBarRow
              key={m.id}
              label={m.label}
              value={m.total ? `${m.pct}% (${m.found}/${m.total})` : '—'}
              pct={m.pct}
              peerPct={m.peerPct}
              tone="green"
              delta={m.total ? m.delta : null}
              deltaUnit="%"
            />
          ))}
        </div>
      </section>

      <div className="dna-two-col-grid">
        <section className="panel">
          <div className="dna-panel-head">
            <h3>Do you take what is hanging?</h3>
          </div>
          <div className="dna-deep-metrics">
            {report.hanging.map((h) => (
              <PeerBarRow
                key={h.id}
                label={h.label}
                value={h.total ? `${h.pct}%` : '—'}
                pct={h.pct}
                peerPct={h.peerPct}
                tone="green"
                status={h.status}
              />
            ))}
          </div>
        </section>

        <section className="panel">
          <div className="dna-panel-head">
            <h3>How deep do you see?</h3>
          </div>
          <PhaseBlockGrid items={report.mateDepth} />
        </section>
      </div>

      <section className="panel">
        <div className="dna-panel-head dna-tactics-ctrl-head">
          <div>
            <h3>Tactics collection</h3>
            <span className="dna-panel-sub">Filter by motif, piece, and outcome</span>
          </div>
          <div className="dna-tactics-filters">
            <div className="dna-v2-seg" role="group" aria-label="Your chances or allowed">
              <button type="button" className={sideFilter === 'player' ? 'is-active' : ''} onClick={() => { setSideFilter('player'); setPage(0); }}>Your chances</button>
              <button type="button" className={sideFilter === 'allowed' ? 'is-active' : ''} onClick={() => { setSideFilter('allowed'); setPage(0); }}>Allowed</button>
            </div>
            <select aria-label="Filter by tactic type" value={typeFilter} onChange={(e) => { setTypeFilter(e.target.value); setPage(0); }}>
              <option value="all">All types</option>
              {uniqueTypes.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            <select aria-label="Filter by piece" value={pieceFilter} onChange={(e) => { setPieceFilter(e.target.value); setPage(0); }}>
              <option value="all">All pieces</option>
              {uniquePieces.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
            <select aria-label="Filter by result" value={resultFilter} onChange={(e) => { setResultFilter(e.target.value); setPage(0); }}>
              <option value="all">All results</option>
              <option value="found">Found</option>
              <option value="missed">Missed</option>
            </select>
          </div>
        </div>

        {categoryItems.length > 0 && (
          <div className="dna-tactic-ratio-bar">
            <div className="dna-op-wdl is-tall" style={{ position: 'relative' }}>
              {foundPct > 0 && <i className="is-win" style={{ width: `${foundPct}%` }}>Found {foundPct}%</i>}
              {missedPct > 0 && <i className="is-loss" style={{ width: `${missedPct}%` }}>Missed {missedPct}%</i>}
              <span className="dna-peer-tick" style={{ left: `${report.peerFoundPct}%` }} title={`Peer average ${report.peerFoundPct}%`} />
            </div>
          </div>
        )}

        <div className="dna-tactics-layout">
          <div className="dna-tactics-tabs" role="tablist">
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const items = report.collection.filter((e) => e.category === tab.id && matchesSide(e));
              const fPct = items.length ? Math.round((items.filter((e) => e.result === 'found').length / items.length) * 100) : 0;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={catTab === tab.id}
                  className={`dna-tactics-tab${catTab === tab.id ? ' is-active' : ''}`}
                  onClick={() => { setCatTab(tab.id); setTypeFilter('all'); setPieceFilter('all'); setPage(0); }}
                >
                  <Icon size={16} aria-hidden="true" />
                  <div className="dna-tactics-tab-copy">
                    <span>{tab.label}</span>
                    <div className="dna-tactics-tab-mini"><i style={{ width: `${fPct}%` }} /></div>
                  </div>
                  <small>{items.length}</small>
                </button>
              );
            })}
          </div>

          <div className="dna-tactics-pager-wrap">
            {slice.length > 0 ? (
              <>
                <div className="dna-mini-grid">
                  {slice.map((entry) => (
                    <MiniBoardCard
                      key={entry.id}
                      item={entry}
                      onOpenGame={onOpenGame}
                      frameTone={entry.result === 'found' ? 'found' : 'missed'}
                      showBestArrow
                      showPlayedArrow={false}
                    />
                  ))}
                </div>
                {filtered.length > pageSize && (
                  <div className="dna-pager">
                    <span>{safePage * pageSize + 1}–{Math.min(filtered.length, (safePage + 1) * pageSize)} of {filtered.length}</span>
                    <div className="dna-pager-btns">
                      <button type="button" disabled={safePage === 0} onClick={() => setPage((p) => Math.max(0, p - 1))} aria-label="Previous page"><ChevronLeft size={15} /></button>
                      <button type="button" disabled={safePage >= maxPage} onClick={() => setPage((p) => Math.min(maxPage, p + 1))} aria-label="Next page"><ChevronRight size={15} /></button>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <p className="dna-empty-line">No matching {catTab} moments in this filter.</p>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 4. CONVERSION REPORT VIEW
// ---------------------------------------------------------------------------
function StackedThresholdCard({ title, buckets }) {
  return (
    <section className="panel">
      <div className="dna-panel-head">
        <h3>{title}</h3>
      </div>
      <div className="dna-threshold-cols">
        {buckets.map((b) => (
          <div className="dna-threshold-col" key={b.threshold}>
            <strong className="dna-phase-pct">{b.total ? `${b.headlinePct}%` : '—'}</strong>
            <div className="dna-threshold-box" title={`${b.won} won, ${b.drawn} drawn, ${b.lost} lost (${b.total} games)`}>
              {b.total > 0 ? (
                <>
                  <div className="is-loss" style={{ height: `${b.lostPct}%` }} />
                  <div className="is-draw" style={{ height: `${b.drawnPct}%` }} />
                  <div className="is-win" style={{ height: `${b.wonPct}%` }} />
                </>
              ) : (
                <div className="is-empty-bar" />
              )}
            </div>
            <span className="dna-phase-label">{b.threshold}</span>
          </div>
        ))}
      </div>
      <div className="dna-split-legend">
        <span><b className="dot is-win" /> Won</span>
        <span><b className="dot is-draw" /> Drawn</span>
        <span><b className="dot is-loss" /> Lost</span>
      </div>
    </section>
  );
}

export function ConversionReportView({ report, onBack, onOpenGame }) {
  const [boardTab, setBoardTab] = useState('thrownPositions');
  const activeBoards = report.boards[boardTab] || [];

  return (
    <div className="dna-deep-stack">
      <ReportHeroCard
        report={report}
        icon={Crown}
        subtitle={`Winning conversion rate, endgame accuracy, and saves across ${report.gamesCount} analyzed games.`}
        onBack={onBack}
      />

      <section className="panel">
        <div className="dna-panel-head">
          <h3>How you enter the endgame</h3>
          <span className="dna-peer-legend"><i className="dna-peer-tick-sample" /> Players at {report.peerBracket}</span>
        </div>
        <PhaseBlockGrid items={report.endgameEntry} />
      </section>

      <section className="panel">
        <div className="dna-panel-head">
          <h3>Do I convert winning positions?</h3>
        </div>
        <div className="dna-deep-metrics">
          {report.conversionMetrics.map((m) => (
            <PeerBarRow
              key={m.label}
              label={m.label}
              value={m.value}
              pct={m.pct}
              peerPct={m.peerPct}
              tone="amber"
              lowerIsBetter={m.lowerIsBetter}
            />
          ))}
        </div>
      </section>

      <div className="dna-two-col-grid">
        <StackedThresholdCard title="How far ahead you got" buckets={report.aheadBuckets} />
        <StackedThresholdCard title="How far behind you fell" buckets={report.behindBuckets} />
      </div>

      <section className="panel">
        <div className="dna-panel-head dna-tactics-ctrl-head">
          <div>
            <h3>The boards behind these numbers</h3>
            <span className="dna-panel-sub">
              <i className="dot is-draw" /> What you played &nbsp;·&nbsp; <i className="dot is-amber" /> The move that was there
            </span>
          </div>
          <div className="dna-v2-seg" role="tablist">
            <button type="button" role="tab" aria-selected={boardTab === 'skippedTrades'} className={boardTab === 'skippedTrades' ? 'is-active' : ''} onClick={() => setBoardTab('skippedTrades')}>
              Winning trades skipped ({report.boards.skippedTrades.length})
            </button>
            <button type="button" role="tab" aria-selected={boardTab === 'thrownPositions'} className={boardTab === 'thrownPositions' ? 'is-active' : ''} onClick={() => setBoardTab('thrownPositions')}>
              Won positions thrown ({report.boards.thrownPositions.length})
            </button>
          </div>
        </div>
        {activeBoards.length > 0 ? (
          <div className="dna-mini-grid">
            {activeBoards.map((item) => (
              <MiniBoardCard key={item.id} item={item} onOpenGame={onOpenGame} showBestArrow showPlayedArrow />
            ))}
          </div>
        ) : (
          <p className="dna-empty-line">No positions in this category yet — great composure!</p>
        )}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 5. CLOCK REPORT VIEW
// ---------------------------------------------------------------------------
function MoveTimeChart({ report }) {
  const [showTime, setShowTime] = useState(true);
  const [showAccuracy, setShowAccuracy] = useState(false);
  const [showPeers, setShowPeers] = useState(true);

  const width = 760;
  const height = 236;
  const pad = { left: 40, right: 20, top: 24, bottom: 28 };
  const curve = report.moveTimeCurve || [];
  const rawMax = Math.max(24, ...curve.map((p) => Math.max(p.avgSeconds || 0, p.peerSeconds || 0)));
  const maxSec = Math.ceil(rawMax / 4) * 4;
  const xAt = (move) => pad.left + ((move - 1) / 44) * (width - pad.left - pad.right);
  const yTime = (sec) => height - pad.bottom - (Math.min(maxSec, Math.max(0, sec)) / maxSec) * (height - pad.top - pad.bottom);
  const yAcc = (acc) => height - pad.bottom - (Math.min(100, Math.max(0, acc)) / 100) * (height - pad.top - pad.bottom);

  const timePts = curve.filter((p) => Number.isFinite(p.avgSeconds));
  const accPts = curve.filter((p) => Number.isFinite(p.accuracy));

  const timeLine = timePts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xAt(p.move).toFixed(1)} ${yTime(p.avgSeconds).toFixed(1)}`).join(' ');
  const timeArea = timePts.length >= 2
    ? `${timeLine} L ${xAt(timePts[timePts.length - 1].move).toFixed(1)} ${height - pad.bottom} L ${xAt(timePts[0].move).toFixed(1)} ${height - pad.bottom} Z`
    : '';
  const peerLine = curve.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xAt(p.move).toFixed(1)} ${yTime(p.peerSeconds).toFixed(1)}`).join(' ');
  const accLine = accPts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${xAt(p.move).toFixed(1)} ${yAcc(p.accuracy).toFixed(1)}`).join(' ');

  const blunderWin = Array.isArray(report.blunderWindow) && report.blunderWindow.length === 2 ? report.blunderWindow : null;
  const scrambleWin = Array.isArray(report.scrambleWindow) && report.scrambleWindow.length === 2 ? report.scrambleWindow : null;
  const tightPoint = Number.isFinite(report.clockTightMove)
    ? (timePts.find((p) => p.move >= report.clockTightMove) || null)
    : null;
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(maxSec * f));
  const xTicks = [1, 5, 10, 15, 20, 25, 30, 35, 40, 45];

  return (
    <section className="panel">
      <div className="dna-panel-head dna-tactics-ctrl-head">
        <h3>How long you think, move by move</h3>
        <div className="dna-chart-checks">
          <label><input type="checkbox" checked={showTime} onChange={(e) => setShowTime(e.target.checked)} /> Move time</label>
          <label><input type="checkbox" checked={showAccuracy} onChange={(e) => setShowAccuracy(e.target.checked)} /> Accuracy</label>
          <label><input type="checkbox" checked={showPeers} onChange={(e) => setShowPeers(e.target.checked)} /> Players at {report.peerBracket}</label>
        </div>
      </div>

      <div className="dna-clock-chart-wrap">
        <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Move time curve across moves 1 to 45">
          <defs>
            <linearGradient id="clockCurveGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--dna-accent-amber, var(--occ-mint, #8fd6a8))" stopOpacity="0.24" />
              <stop offset="100%" stopColor="var(--dna-accent-amber, var(--occ-mint, #8fd6a8))" stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {/* Shaded blunder window (??) and scramble window (⚡) — shown only when derived from actual games */}
          {blunderWin && (
            <g>
              <rect
                className="dna-clock-zone"
                x={xAt(blunderWin[0])}
                y={pad.top}
                width={Math.max(24, xAt(blunderWin[1]) - xAt(blunderWin[0]))}
                height={height - pad.top - pad.bottom}
                rx="4"
              />
              <text className="dna-clock-zone-tag" x={(xAt(blunderWin[0]) + xAt(blunderWin[1])) / 2} y={pad.top + 16} textAnchor="middle">??</text>
            </g>
          )}

          {scrambleWin && (
            <g>
              <rect
                className="dna-clock-zone"
                x={xAt(scrambleWin[0])}
                y={pad.top}
                width={Math.max(24, xAt(scrambleWin[1]) - xAt(scrambleWin[0]))}
                height={height - pad.top - pad.bottom}
                rx="4"
              />
              <text className="dna-clock-zone-tag" x={(xAt(scrambleWin[0]) + xAt(scrambleWin[1])) / 2} y={pad.top + 16} textAnchor="middle">⚡</text>
            </g>
          )}

          {yTicks.map((tick) => (
            <g key={tick}>
              <line className="dna-spark-grid" x1={pad.left} x2={width - pad.right} y1={yTime(tick)} y2={yTime(tick)} />
              <text className="dna-spark-axis" x={pad.left - 8} y={yTime(tick) + 3} textAnchor="end">{tick}s</text>
            </g>
          ))}

          {showPeers && <path className="dna-dual-rating-line" d={peerLine} />}
          {showTime && timeArea && <path d={timeArea} fill="url(#clockCurveGrad)" />}
          {showTime && timeLine && <path className="dna-spark-line" d={timeLine} />}
          {showAccuracy && accLine && <path className="dna-clock-acc-line" d={accLine} />}

          {showTime && tightPoint && (
            <g>
              <circle className="dna-spark-dot" cx={xAt(tightPoint.move)} cy={yTime(tightPoint.avgSeconds)} r="4" />
              <text className="dna-spark-callout" x={Math.min(width - 54, xAt(tightPoint.move) + 10)} y={Math.max(pad.top + 14, yTime(tightPoint.avgSeconds) + 14)}>
                Clock tight
              </text>
            </g>
          )}

          {xTicks.map((mv) => (
            <text key={mv} className="dna-spark-axis" x={xAt(mv)} y={height - 6} textAnchor="middle">
              {mv === 1 ? 'Move 1' : mv}
            </text>
          ))}
        </svg>
        {timePts.length === 0 && (
          <p className="dna-empty-line" style={{ marginTop: 8 }}>
            Import games with PGN <code>[%clk]</code> timestamps (Chess.com / Lichess rapid &amp; blitz) to plot your personal think-time curve alongside the {report.peerBracket} benchmark.
          </p>
        )}
      </div>
    </section>
  );
}

export function ClockReportView({ report, onBack }) {
  return (
    <div className="dna-deep-stack">
      <ReportHeroCard
        report={report}
        icon={Hourglass}
        subtitle={`Time allocation, scramble blunders, and move-by-move pacing across ${report.gamesWithClocks} timed games.`}
        onBack={onBack}
      />

      <section className="panel">
        <div className="dna-panel-head">
          <h3>Am I losing games to the clock?</h3>
        </div>
        <div className="dna-deep-metrics">
          <PeerBarRow
            label="Games in time trouble"
            value={report.gamesWithClocks > 0 ? `${report.timeTrouble.gamesInTimeTroublePct}%` : '—'}
            pct={report.gamesWithClocks > 0 ? report.timeTrouble.gamesInTimeTroublePct : 0}
            peerPct={report.timeTrouble.peerTimeTroublePct}
            tone="amber"
            icon={<Clock size={14} />}
            lowerIsBetter
          />
          <PeerBarRow
            label="Blunders in time trouble"
            value={report.gamesWithClocks > 0 ? `${report.timeTrouble.timeTroubleBlundersPerGame.toFixed(1)} a game` : '—'}
            pct={report.gamesWithClocks > 0 ? Math.min(100, (report.timeTrouble.timeTroubleBlundersPerGame / 2.5) * 100) : 0}
            tone="coral"
            icon={<Zap size={14} />}
            lowerIsBetter
          />
          <PeerBarRow
            label="Games lost on time"
            value={report.gamesWithClocks > 0 ? `${report.timeTrouble.gamesLostOnTime} ${report.timeTrouble.gamesLostOnTime === 1 ? 'game' : 'games'}` : '—'}
            pct={report.gamesWithClocks > 0 ? Math.min(100, report.timeTrouble.gamesLostOnTime * 15) : 0}
            tone="coral"
            icon={<Flame size={14} />}
            lowerIsBetter
          />
        </div>
      </section>

      <MoveTimeChart report={report} />

      <section className="panel">
        <div className="dna-panel-head">
          <h3>Where your clock goes</h3>
          <span className="dna-peer-legend"><i className="dna-peer-tick-sample" /> Players at {report.peerBracket}</span>
        </div>
        <PhaseBlockGrid items={report.phaseDistribution} />
      </section>
    </div>
  );
}
