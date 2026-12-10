import { useMemo, useState } from 'react';
import {
  Activity, BookOpen, Castle, Clock, Compass, Crown, Flame, Shield, Sparkles, Swords, Target
} from 'lucide-react';
import { buildGameInsights } from '../state/review-insights.js';
import { readAISettings } from '../state/library.js';
import { MoveQualityIcon } from './MoveQualityIcon.jsx';
import { MOVE_QUALITY_PRESENTATION } from './review-presentation.js';
import { AiExplainButton } from './AiExplainButton.jsx';
import { buildInsightsAiPrompt, isAiExplainAvailable } from './ai-explain-utils.js';

const PRINCIPLE_ICONS = {
  develop: Compass,
  center: Target,
  castle: Castle,
  active: Sparkles,
  king: Shield,
  trades: Swords,
  rooks: Crown,
  pawns: BookOpen
};

function buildSplinePath(points) {
  if (!points.length) return '';
  if (points.length === 1) return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

function AccuracyPerMoveChart({ chart, onOpenPly }) {
  const rawSeries = Array.isArray(chart?.points)
    ? chart.points
    : Array.isArray(chart?.series)
      ? chart.series
      : [];
  const points = rawSeries.map((p) => ({
    ...p,
    w: typeof p.w === 'number' ? p.w : (typeof p.wAcc === 'number' ? p.wAcc : null),
    b: typeof p.b === 'number' ? p.b : (typeof p.bAcc === 'number' ? p.bAcc : null)
  }));
  const whiteName = chart?.whiteName || 'White';
  const blackName = chart?.blackName || 'Black';
  const whiteAvg = typeof chart?.whiteAvg === 'number'
    ? chart.whiteAvg
    : (typeof chart?.whiteAccuracy === 'number' ? chart.whiteAccuracy : null);
  const blackAvg = typeof chart?.blackAvg === 'number'
    ? chart.blackAvg
    : (typeof chart?.blackAccuracy === 'number' ? chart.blackAccuracy : null);
  const width = 310;
  const height = 104;
  const padX = 8;
  const padY = 12;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;

  if (!points.length) {
    return <p className="ri-empty-note">Move-by-move accuracy appears once engine evaluations complete.</p>;
  }

  const xAt = (i) => padX + (points.length > 1 ? (i / (points.length - 1)) * innerW : innerW / 2);
  const yAt = (val) => padY + (1 - Math.max(0, Math.min(100, val)) / 100) * innerH;

  const whitePts = points.map((p, i) => (p.w !== null ? { x: xAt(i), y: yAt(p.w), p } : null)).filter(Boolean);
  const blackPts = points.map((p, i) => (p.b !== null ? { x: xAt(i), y: yAt(p.b), p } : null)).filter(Boolean);
  const blunderDots = [];
  whitePts.forEach((pt) => { if (pt.p.wBlunder) blunderDots.push({ x: pt.x, y: pt.y, ply: pt.p.wPly, label: `${pt.p.move}. White blunder` }); });
  blackPts.forEach((pt) => { if (pt.p.bBlunder) blunderDots.push({ x: pt.x, y: pt.y, ply: pt.p.bPly, label: `${pt.p.move}... Black blunder` }); });

  return (
    <div className="ri-acc-chart">
      <div className="ri-chart-legend">
        <span className="ri-legend-side">
          <i className="ri-swatch is-primary" aria-hidden="true" />
          <span className="ri-legend-name">{whiteName}</span>
          {whiteAvg !== null && <strong className="ri-legend-num is-primary">{whiteAvg.toFixed(1)}</strong>}
        </span>
        <span className="ri-legend-side">
          {blackAvg !== null && <strong className="ri-legend-num">{blackAvg.toFixed(1)}</strong>}
          <span className="ri-legend-name">{blackName}</span>
          <i className="ri-swatch is-neutral" aria-hidden="true" />
        </span>
      </div>
      <svg className="ri-svg-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Accuracy per move for White and Black">
        <line x1={padX} y1={yAt(75)} x2={width - padX} y2={yAt(75)} className="ri-grid-line" />
        <line x1={padX} y1={yAt(50)} x2={width - padX} y2={yAt(50)} className="ri-grid-line" />
        <line x1={padX} y1={yAt(25)} x2={width - padX} y2={yAt(25)} className="ri-grid-line" />
        {blackPts.length > 1 && <path d={buildSplinePath(blackPts)} className="ri-line-secondary" />}
        {whitePts.length > 1 && <path d={buildSplinePath(whitePts)} className="ri-line-primary" />}
        {blunderDots.map((dot, idx) => (
          <g
            key={idx}
            className="ri-blunder-marker"
            onClick={() => dot.ply !== null && onOpenPly?.(dot.ply)}
          >
            <circle cx={dot.x} cy={dot.y} r="5.5" className="ri-blunder-halo" />
            <circle cx={dot.x} cy={dot.y} r="3.2" className="ri-blunder-dot">
              <title>{dot.label}</title>
            </circle>
          </g>
        ))}
      </svg>
      {blunderDots.length > 0 && (
        <div className="ri-chart-foot">
          <span className="ri-blunder-legend"><i aria-hidden="true" /> blunders ({blunderDots.length})</span>
        </div>
      )}
    </div>
  );
}

function TimePerMoveChart({ chart, whiteName: whiteNameProp, blackName: blackNameProp, onOpenPly }) {
  const hasClocks = Boolean(chart?.hasClocks);
  const bars = Array.isArray(chart?.bars)
    ? chart.bars
    : Array.isArray(chart?.series)
      ? chart.series
      : [];
  const maxSec = Math.max(
    1,
    Number(chart?.maxSec) || 0,
    ...bars.flatMap((b) => [Number(b.wSec) || 0, Number(b.bSec) || 0])
  );
  const whiteName = chart?.whiteName || whiteNameProp || 'White';
  const blackName = chart?.blackName || blackNameProp || 'Black';
  const peakWhite = chart?.peakWhite || (chart?.maxWhite?.sec > 0 ? chart.maxWhite : null);
  const peakBlack = chart?.peakBlack || (chart?.maxBlack?.sec > 0 ? chart.maxBlack : null);
  if (!hasClocks || !bars.length) {
    return (
      <p className="ri-empty-note">
        No clock timestamps in this PGN. Sync games from Chess.com or Lichess to inspect move-by-move time usage.
      </p>
    );
  }
  const width = 310;
  const height = 104;
  const midY = 52;
  const maxBarH = 38;
  const padX = 6;
  const step = (width - padX * 2) / Math.max(1, bars.length);
  const barW = Math.max(3, Math.min(11, step - 1.5));

  return (
    <div className="ri-time-chart">
      <div className="ri-chart-legend">
        <span className="ri-legend-side">
          <i className="ri-swatch is-primary" aria-hidden="true" />
          <span className="ri-legend-name">{whiteName}</span>
        </span>
        <span className="ri-legend-side">
          <span className="ri-legend-name">{blackName}</span>
          <i className="ri-swatch is-neutral" aria-hidden="true" />
        </span>
      </div>
      <svg className="ri-svg-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Time spent per move for White and Black">
        <line x1={padX} y1={midY} x2={width - padX} y2={midY} className="ri-mid-line" />
        {bars.map((bar, idx) => {
          const x = padX + idx * step + (step - barW) / 2;
          const wH = bar.wSec ? Math.max(2, (bar.wSec / maxSec) * maxBarH) : 0;
          const bH = bar.bSec ? Math.max(2, (bar.bSec / maxSec) * maxBarH) : 0;
          const isPeakW = peakWhite && bar.move === peakWhite.move && bar.wSec === peakWhite.sec;
          const isPeakB = peakBlack && bar.move === peakBlack.move && bar.bSec === peakBlack.sec;
          return (
            <g key={bar.move}>
              {wH > 0 && (
                <rect
                  x={x}
                  y={midY - wH}
                  width={barW}
                  height={wH}
                  rx="1.5"
                  className={`ri-bar-primary${isPeakW ? ' is-peak' : ''}`}
                  onClick={() => bar.wPly !== null && onOpenPly?.(bar.wPly)}
                >
                  <title>{`Move ${bar.move}: ${bar.wSec}s`}</title>
                </rect>
              )}
              {bH > 0 && (
                <rect
                  x={x}
                  y={midY + 1}
                  width={barW}
                  height={bH}
                  rx="1.5"
                  className={`ri-bar-secondary${isPeakB ? ' is-peak' : ''}`}
                  onClick={() => bar.bPly !== null && onOpenPly?.(bar.bPly)}
                >
                  <title>{`Move ${bar.move}...: ${bar.bSec}s`}</title>
                </rect>
              )}
              {isPeakW && (
                <text x={x + barW / 2} y={Math.max(10, midY - wH - 3)} textAnchor="middle" className="ri-peak-label is-primary">
                  {bar.wSec}s
                </text>
              )}
              {isPeakB && (
                <text x={x + barW / 2} y={Math.min(height - 3, midY + bH + 11)} textAnchor="middle" className="ri-peak-label">
                  {bar.bSec}s
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function ReviewInsightsPanel({ review, onOpenPly, defaultFocus = 'w', aiSettings = null }) {
  const [focusColor, setFocusColor] = useState(defaultFocus);
  const insights = useMemo(() => buildGameInsights(review, focusColor), [review, focusColor]);
  const resolvedAi = aiSettings ?? readAISettings();
  const aiEnabled = isAiExplainAvailable(resolvedAi);
  const insightsPrompt = useMemo(
    () => buildInsightsAiPrompt(review, insights, focusColor),
    [review, insights, focusColor]
  );
  const whiteName = review?.headers?.White || 'White';
  const blackName = review?.headers?.Black || 'Black';

  const renderPrincipleRow = (item) => {
    const Icon = PRINCIPLE_ICONS[item.id] || Compass;
    const scoreText = item.score > 0 ? `+${item.score}` : item.score < 0 ? `${item.score}` : '0';
    const toneClass = item.score > 0 ? 'is-pos' : item.score < 0 ? 'is-neg' : 'is-zero';
    const clickable = item.targetPly !== null && item.targetPly !== undefined;

    return (
      <button
        key={item.id}
        type="button"
        className={`ri-principle-row${clickable ? ' is-clickable' : ''}`}
        disabled={!clickable}
        onClick={() => clickable && onOpenPly?.(item.targetPly)}
        title={clickable ? `Jump to move ${Math.floor(item.targetPly / 2) + 1}` : undefined}
      >
        <span className="ri-principle-icon" aria-hidden="true"><Icon size={14} /></span>
        <span className="ri-principle-label">{item.label}</span>
        <span className="ri-principle-score-wrap">
          <strong className={`ri-principle-score ${toneClass}`}>{scoreText}</strong>
          {item.dots > 0 && (
            <span className="ri-principle-dots" aria-hidden="true">
              {Array.from({ length: item.dots }).map((_, idx) => (
                <i key={idx} className={toneClass} />
              ))}
            </span>
          )}
        </span>
      </button>
    );
  };

  return (
    <div className="review-insights-panel" data-testid="review-insights-panel">
      {/* Side Switcher + Coach Verdict */}
      <section className="ri-block ri-verdict-block" aria-label="Coach game verdict">
        <div className="ri-focus-row">
          <span className="ri-eyebrow">Game Insights</span>
          <div className="ri-side-toggle" role="group" aria-label="Inspect insights for player">
            <button
              type="button"
              className={focusColor === 'w' ? 'is-active' : ''}
              aria-pressed={focusColor === 'w'}
              onClick={() => setFocusColor('w')}
            >
              {whiteName.slice(0, 12)}
            </button>
            <button
              type="button"
              className={focusColor === 'b' ? 'is-active' : ''}
              aria-pressed={focusColor === 'b'}
              onClick={() => setFocusColor('b')}
            >
              {blackName.slice(0, 12)}
            </button>
          </div>
        </div>
        <div className="ri-coach-bubble" data-testid="ri-deterministic-verdict">
          <div className="ri-coach-avatar" aria-hidden="true">
            <Crown size={18} />
          </div>
          <p>{insights.coachVerdict}</p>
        </div>
        <div className="ri-verdict-foot">
          <span className="ri-mode-note" data-testid="ri-mode-note">
            {aiEnabled ? 'Deterministic insights · AI deep-dive ready' : 'Deterministic insights'}
          </span>
          <AiExplainButton
            aiSettings={resolvedAi}
            prompt={insightsPrompt}
            review={review}
            label="Explain more with AI"
            testId="ai-explain-more-insights"
            compact
          />
        </div>
      </section>

      {/* Principles & Win Chance */}
      <section className="ri-block" aria-label="Chess principles">
        <div className="ri-block-head">
          <h4>Principles</h4>
          <span className="ri-win-label">Win chance <strong>{insights.winChance}%</strong></span>
        </div>
        <div className="ri-win-track" aria-label={`Average win chance ${insights.winChance}%`}>
          <div className="ri-win-fill" style={{ width: `${insights.winChance}%` }} />
        </div>
        <div className="ri-win-axis" aria-hidden="true">
          <span>0</span>
          <span>100</span>
        </div>
        <div className="ri-principles-grid">
          <div className="ri-principle-col">
            <span className="ri-col-title">OPENING</span>
            {insights.principles.opening.map(renderPrincipleRow)}
          </div>
          <div className="ri-principle-col">
            <span className="ri-col-title">MIDDLEGAME</span>
            {insights.principles.middlegame.map(renderPrincipleRow)}
          </div>
        </div>
      </section>

      {/* Where you stand this game (peer comparison) */}
      <section className="ri-block" aria-label="Where you stand this game">
        <div className="ri-block-head">
          <h4><Activity size={14} aria-hidden="true" /> Where you stand</h4>
          <span className="ri-peer-tag">vs {insights.peerBracket}</span>
        </div>
        <div className="ri-stand-list">
          {insights.whereYouStand.map((row) => {
            const pct = Math.abs(row.norm) * 46;
            const left = row.norm >= 0 ? 50 : 50 - pct;
            const markerLeft = Math.max(4, Math.min(96, 50 + row.norm * 46));
            return (
              <div className="ri-stand-row" key={row.id}>
                <span className="ri-stand-label">{row.label}</span>
                <div className="ri-stand-track" aria-hidden="true">
                  <span className="ri-stand-mid" />
                  <span
                    className={`ri-stand-bar is-${row.tone}`}
                    style={{ left: `${left}%`, width: `${Math.max(4, pct)}%` }}
                  />
                  <span className={`ri-stand-dot is-${row.tone}`} style={{ left: `${markerLeft}%` }} />
                </div>
                <span className={`ri-stand-verdict is-${row.tone}`}>{row.verdict}</span>
              </div>
            );
          })}
        </div>
      </section>

      {/* Coach Review Overall Score + 5 DNA Pillars */}
      <section className="ri-block" aria-label="Coach review pillar breakdown">
        <div className="ri-coach-stamps">
          <div className={`ri-stamp is-${insights.coachReview.whiteStamp.tone}`}>
            <div className="ri-stamp-head">
              {insights.coachReview.whiteStamp.quality && (
                <span
                  className={`quality-notation ${insights.coachReview.whiteStamp.quality}`}
                  data-testid="ri-overall-icon-w"
                  role="img"
                  aria-label={`White overall score: ${insights.coachReview.whiteStamp.overallGrade?.label || insights.coachReview.whiteStamp.quality}`}
                  title={`Overall game score: ${insights.coachReview.whiteStamp.overallGrade?.label || ''} (${insights.coachReview.whiteStamp.overallGrade?.score ?? ''}%)`}
                >
                  <MoveQualityIcon type={insights.coachReview.whiteStamp.quality} size={12} strokeWidth={2.9} />
                </span>
              )}
              <strong>{insights.coachReview.whiteStamp.overallGrade?.label || insights.coachReview.whiteStamp.label}</strong>
            </div>
            <span title={whiteName}>{whiteName}</span>
          </div>
          <span className="ri-stamp-center">Overall Score</span>
          <div className={`ri-stamp is-${insights.coachReview.blackStamp.tone}`}>
            <div className="ri-stamp-head">
              {insights.coachReview.blackStamp.quality && (
                <span
                  className={`quality-notation ${insights.coachReview.blackStamp.quality}`}
                  data-testid="ri-overall-icon-b"
                  role="img"
                  aria-label={`Black overall score: ${insights.coachReview.blackStamp.overallGrade?.label || insights.coachReview.blackStamp.quality}`}
                  title={`Overall game score: ${insights.coachReview.blackStamp.overallGrade?.label || ''} (${insights.coachReview.blackStamp.overallGrade?.score ?? ''}%)`}
                >
                  <MoveQualityIcon type={insights.coachReview.blackStamp.quality} size={12} strokeWidth={2.9} />
                </span>
              )}
              <strong>{insights.coachReview.blackStamp.overallGrade?.label || insights.coachReview.blackStamp.label}</strong>
            </div>
            <span title={blackName}>{blackName}</span>
          </div>
        </div>
        {insights.gameClassifications && (
          <div className="ri-phase-card" data-testid="ri-phase-classifications" aria-label="Opening, middlegame, endgame, and tactics classifications">
            <div className="ri-phase-card-head">
              <span>Phase & Tactics</span>
              <small>Move-icon score</small>
            </div>
            <div className="ri-phase-list">
              {[
                { key: 'opening', label: 'Opening' },
                { key: 'middlegame', label: 'Middlegame' },
                { key: 'endgame', label: 'Endgame' },
                { key: 'tactics', label: 'Tactics' }
              ].map((row) => {
                const entry = insights.gameClassifications[row.key];
                const wGrade = entry?.grades?.w || null;
                const bGrade = entry?.grades?.b || null;
                return (
                  <div className="ri-pillar-row ri-phase-row" key={row.key} data-testid={`ri-phase-${row.key}`}>
                    <div className="ri-pillar-side is-left">
                      {wGrade ? (
                        <>
                          <span className="ri-phase-score">{Math.round(wGrade.score)}%</span>
                          <span
                            className={`quality-notation ${wGrade.type}`}
                            role="img"
                            aria-label={`White ${row.label}: ${wGrade.label}`}
                            title={`White ${row.label}: ${wGrade.label} (${wGrade.score}%)`}
                          >
                            <MoveQualityIcon type={wGrade.type} size={12} strokeWidth={2.9} />
                          </span>
                        </>
                      ) : <span className="ri-pillar-dash">—</span>}
                    </div>
                    <span className="ri-pillar-name">{row.label}</span>
                    <div className="ri-pillar-side is-right">
                      {bGrade ? (
                        <>
                          <span
                            className={`quality-notation ${bGrade.type}`}
                            role="img"
                            aria-label={`Black ${row.label}: ${bGrade.label}`}
                            title={`Black ${row.label}: ${bGrade.label} (${bGrade.score}%)`}
                          >
                            <MoveQualityIcon type={bGrade.type} size={12} strokeWidth={2.9} />
                          </span>
                          <span className="ri-phase-score">{Math.round(bGrade.score)}%</span>
                        </>
                      ) : <span className="ri-pillar-dash">—</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
        <div className="ri-pillar-list">
          {insights.coachReview.rows.map((row) => {
            const wLabel = row.w ? (MOVE_QUALITY_PRESENTATION[row.w.quality]?.label || row.w.quality) : '';
            const bLabel = row.b ? (MOVE_QUALITY_PRESENTATION[row.b.quality]?.label || row.b.quality) : '';
            return (
              <div className="ri-pillar-row" key={row.id}>
                <div className="ri-pillar-side is-left">
                  {row.w ? (
                    <>
                      <span className={`ri-pillar-delta ${row.w.delta >= 0 ? 'is-pos' : 'is-neg'}`}>
                        {row.w.delta >= 0 ? `+${row.w.delta}` : row.w.delta}
                      </span>
                      <span
                        className={`quality-notation ${row.w.quality}`}
                        role="img"
                        aria-label={wLabel}
                        title={wLabel}
                      >
                        <MoveQualityIcon type={row.w.quality} size={12} strokeWidth={2.9} />
                      </span>
                    </>
                  ) : <span className="ri-pillar-dash">—</span>}
                </div>
                <span className="ri-pillar-name">{row.label}</span>
                <div className="ri-pillar-side is-right">
                  {row.b ? (
                    <>
                      <span
                        className={`quality-notation ${row.b.quality}`}
                        role="img"
                        aria-label={bLabel}
                        title={bLabel}
                      >
                        <MoveQualityIcon type={row.b.quality} size={12} strokeWidth={2.9} />
                      </span>
                      <span className={`ri-pillar-delta ${row.b.delta >= 0 ? 'is-pos' : 'is-neg'}`}>
                        {row.b.delta >= 0 ? `+${row.b.delta}` : row.b.delta}
                      </span>
                    </>
                  ) : <span className="ri-pillar-dash">—</span>}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Accuracy Per Move */}
      <section className="ri-block" aria-label="Accuracy per move">
        <div className="ri-block-head">
          <h4><Flame size={14} aria-hidden="true" /> Accuracy per move</h4>
        </div>
        <AccuracyPerMoveChart chart={insights.accuracyChart} onOpenPly={onOpenPly} />
      </section>

      {/* Time Per Move */}
      <section className="ri-block" aria-label="Time per move">
        <div className="ri-block-head">
          <h4><Clock size={14} aria-hidden="true" /> Time per move</h4>
        </div>
        <TimePerMoveChart chart={insights.timeChart} whiteName={whiteName} blackName={blackName} onOpenPly={onOpenPly} />
      </section>
    </div>
  );
}
