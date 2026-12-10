import { useMemo } from 'react';
import {
  ArrowRight, BookOpen, Check, Compass, Dna, Flame, Play, Search,
  Settings, Sparkles, Target, Trophy, Wrench
} from 'lucide-react';
import { activityStreak, buildDailyPlan, dailyTaskEvidence } from '../state/insights.js';
import { buildDnaEloProfile } from '../state/dna-elo.js';
import { computeDashboardAnalytics } from '../state/dashboard-stats.js';
import { readOpeningProgress } from '../state/openings.js';
import { readOpeningDrillProgress } from '../state/openingDrills.js';
import { TrainingAccountScope } from '../components/training-account-scope.jsx';
import { DashboardPuzzleWidget } from '../components/DashboardPuzzleWidget.jsx';
import { MoveQualityIcon } from '../components/MoveQualityIcon.jsx';
import { AiExplainButton } from '../components/AiExplainButton.jsx';
import { isAiExplainAvailable } from '../components/ai-explain-utils.js';

const MOBILE_QUICK_TRAINERS = Object.freeze([
  { id: 'puzzles', title: 'Puzzles', meta: 'Offline + Lichess', icon: Target, accent: 'mint' },
  { id: 'endgames', title: 'Endgames', meta: 'Pawn · Rook · Minor', icon: Trophy, accent: 'amber' },
  { id: 'openings', title: 'Openings', meta: '3,865 ECO · SRS', icon: BookOpen, accent: 'cyan' },
  { id: 'telemetry', title: 'Guess GM', meta: 'Titled games', icon: Compass, accent: 'violet' },
  { id: 'training', title: 'Blunder Fix', meta: 'From your games', icon: Wrench, accent: 'coral' }
]);

const MOVE_QUALITY_ITEMS = Object.freeze([
  { key: 'brilliant', type: 'brilliant', label: 'Brilliant' },
  { key: 'great', type: 'great', label: 'Great' },
  { key: 'best', type: 'best', label: 'Best' },
  { key: 'inaccuracy', type: 'inaccuracy', label: 'Inacc.' },
  { key: 'mistake', type: 'mistake', label: 'Mistake' },
  { key: 'miss', type: 'miss', label: 'Miss' },
  { key: 'blunder', type: 'blunder', label: 'Blunder' }
]);

function AccuracyTrendSparkline({ points }) {
  if (!Array.isArray(points) || points.length < 2) {
    return (
      <p className="dash-empty-inline">
        Review at least 2 games to plot your algorithmic accuracy curve.
      </p>
    );
  }
  const width = 420;
  const height = 88;
  const padX = 12;
  const padY = 12;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;
  const minAcc = Math.max(0, Math.min(...points.map((p) => p.accuracy)) - 8);
  const maxAcc = Math.min(100, Math.max(...points.map((p) => p.accuracy)) + 5);
  const span = Math.max(12, maxAcc - minAcc);

  const coords = points.map((pt, idx) => ({
    x: padX + (idx / (points.length - 1)) * innerW,
    y: padY + (1 - (pt.accuracy - minAcc) / span) * innerH,
    ...pt
  }));
  const linePath = coords.map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(height - padY).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(height - padY).toFixed(1)} Z`;
  const last = coords[coords.length - 1];
  const first = coords[0];
  const delta = Math.round((last.accuracy - first.accuracy) * 10) / 10;

  return (
    <div className="dash-trend-box" data-testid="dash-accuracy-trend">
      <div className="dash-trend-head">
        <span>Accuracy trend ({points.length} games)</span>
        <strong className={delta >= 0 ? 'is-pos' : 'is-neg'}>
          {last.accuracy.toFixed(1)}% ({delta >= 0 ? `+${delta.toFixed(1)}` : delta.toFixed(1)})
        </strong>
      </div>
      <svg className="dash-trend-svg" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Accuracy trend across ${points.length} reviewed games`}>
        <defs>
          <linearGradient id="dashAccFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--occ-mint)" stopOpacity="0.24" />
            <stop offset="100%" stopColor="var(--occ-mint)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <line x1={padX} y1={padY + innerH * 0.5} x2={width - padX} y2={padY + innerH * 0.5} className="dash-trend-grid" />
        <path d={areaPath} fill="url(#dashAccFill)" />
        <path d={linePath} className="dash-trend-line" />
        {coords.map((pt) => (
          <circle
            key={pt.id}
            cx={pt.x}
            cy={pt.y}
            r={pt.blunders > 0 ? 3.4 : 2.6}
            className={`dash-trend-dot${pt.blunders > 0 ? ' has-blunder' : ''}`}
          >
            <title>{`${pt.title}: ${pt.accuracy.toFixed(1)}%${pt.blunders ? ` (${pt.blunders} blunder${pt.blunders === 1 ? '' : 's'})` : ''}`}</title>
          </circle>
        ))}
      </svg>
    </div>
  );
}

export function DashboardPage({
  library, games = [], progress, ratingView, accountSync, aiSettings = null,
  onNavigate, onOpenGame, onAttempt,
  isMobileViewport = false, onOpenSearch, onOpenSettings
}) {
  const view = ratingView || {
    state: 'estimated',
    rating: progress.rating,
    providerLabel: null,
    timeControl: null,
    title: 'Estimated training rating. This is not an account rating.'
  };
  const ratingValue = view.rating ?? (view.state === 'estimated' ? progress.rating : '—');
  const ratingLabel = view.state === 'not-connected'
    ? 'Account'
    : view.state === 'estimated'
      ? 'Estimated'
      : (view.timeControl || 'Rapid');

  const { tasks } = useMemo(() => buildDailyPlan(library), [library]);
  const openingProgress = useMemo(() => readOpeningProgress(), [library, progress]);
  const openingDrillProgress = useMemo(() => readOpeningDrillProgress(), [library, progress]);
  const completed = useMemo(
    () => dailyTaskEvidence({ library, progress, openingProgress, openingDrillProgress }).completedIds,
    [library, progress, openingProgress, openingDrillProgress]
  );
  const done = tasks.filter((task) => completed.includes(task.id)).length;
  const nextTask = tasks.find((task) => !completed.includes(task.id) && task.available) || tasks[0];

  const dnaProfile = useMemo(
    () => buildDnaEloProfile({ library, games, progress, accountSync, includeTacticsCollection: false }),
    [library, games, progress, accountSync]
  );
  const scopeGames = useMemo(() => [...library, ...games], [library, games]);
  const streak = useMemo(
    () => activityStreak({ library, progress, openingProgress, openingDrillProgress }),
    [library, progress, openingProgress, openingDrillProgress]
  );

  const analytics = useMemo(
    () => computeDashboardAnalytics({
      library,
      games,
      progress,
      accountSync,
      openingProgress,
      openingDrillProgress,
      dnaProfile
    }),
    [library, games, progress, accountSync, openingProgress, openingDrillProgress, dnaProfile]
  );

  const aiEnabled = isAiExplainAvailable(aiSettings);
  const latest = analytics.recentGames[0] || null;
  const weakestPillar = analytics.weakestPillar;

  const dnaAiPrompt = useMemo(() => {
    const pillarSummary = analytics.dnaPillars
      .map((p) => `${p.label}: ${p.elo !== null ? `${p.elo} Elo` : 'unrated'}`)
      .join(', ');
    return [
      `Analyze my current Chess DNA profile (baseline ${analytics.overview.baselineElo} Elo): ${pillarSummary}.`,
      analytics.overview.avgAccuracy !== null ? `My average reviewed accuracy is ${analytics.overview.avgAccuracy}% with ${analytics.overview.blundersPerGame} blunders/game.` : '',
      weakestPillar ? `My weakest pillar is ${weakestPillar.label}. Give me a concrete 3-step training focus.` : 'Give me a concrete training focus.'
    ].filter(Boolean).join(' ');
  }, [analytics, weakestPillar]);

  // ── MOBILE DASHBOARD: deliberately calm, light, and scannable ────────────
  if (isMobileViewport) {
    const mobileShortcuts = aiEnabled
      ? [...MOBILE_QUICK_TRAINERS, { id: 'coach', title: 'Coach AI', meta: 'Ask about games', icon: Sparkles, accent: 'mint' }]
      : MOBILE_QUICK_TRAINERS;

    return (
      <div className="dash dash-mobile" data-testid="dash-mobile-view">
        <div className="dash-mobile-utils" data-testid="dash-mobile-utils">
          <div className="dash-mobile-utils-left">
            <span className="dash-mobile-utils-date">
              {new Date().toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}
            </span>
            <span className="dash-mobile-streak-chip" aria-label={`${streak} day streak`}>
              <Flame size={13} strokeWidth={2.2} aria-hidden="true" />
              <span>{streak}d</span>
            </span>
          </div>
          <div className="dash-mobile-utils-actions">
            {onOpenSearch && (
              <button
                type="button"
                className="dash-mobile-util-btn"
                onClick={onOpenSearch}
                aria-label="Search pages and actions"
              >
                <Search size={19} strokeWidth={1.85} aria-hidden="true" />
              </button>
            )}
            {onOpenSettings && (
              <button
                type="button"
                className="dash-mobile-util-btn"
                onClick={onOpenSettings}
                aria-label="Settings"
              >
                <Settings size={19} strokeWidth={1.85} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        <nav className="dash-mobile-quick-rail" aria-label="Quick training modes" data-testid="dash-mobile-quick-rail">
          {mobileShortcuts.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                className={`dash-mobile-quick-card is-${item.accent}`}
                data-testid={`dash-quick-${item.id}`}
                onClick={() => onNavigate(item.id)}
              >
                <span className="dash-mobile-quick-icon" aria-hidden="true">
                  <Icon size={17} strokeWidth={2} />
                </span>
                <strong>{item.title}</strong>
                <span>{item.meta}</span>
              </button>
            );
          })}
        </nav>

        <div className="dash-mobile-stack">
          <section className="dash-card dash-plan" aria-labelledby="dash-plan-title" data-testid="dash-daily-plan">
            <div className="dash-card-head">
              <span className="dash-eyebrow">{new Date().toLocaleDateString(undefined, { weekday: 'long' })} · Daily plan</span>
              <span className="dash-count">{done}/{tasks.length} done</span>
            </div>
            <h1 id="dash-plan-title" className="dash-mobile-plan-title">Today’s training</h1>
            <ol className="dash-tasks">
              {tasks.map((task, index) => (
                <li className={completed.includes(task.id) ? 'is-done' : undefined} key={task.id}>
                  <button
                    type="button"
                    className="dash-task-button"
                    onClick={() => (task.id === 'review' && task.gameItem ? onOpenGame(task.gameItem) : onNavigate(task.section))}
                  >
                    <span className="dash-task-number">
                      {completed.includes(task.id) ? <Check size={15} aria-label="Done" /> : String(index + 1).padStart(2, '0')}
                    </span>
                    <span className="dash-task-title">{task.title}</span>
                    <span className="dash-task-minutes">{task.minutes}m</span>
                  </button>
                </li>
              ))}
            </ol>
            <div className="dash-plan-foot">
              <button
                type="button"
                className="primary dash-start"
                onClick={() => (nextTask.id === 'review' && nextTask.gameItem ? onOpenGame(nextTask.gameItem) : onNavigate(nextTask.section))}
              >
                <Play size={15} aria-hidden="true" />
                {nextTask.id === 'review' ? 'Start review' : 'Continue plan'}
              </button>
            </div>
          </section>

          <section className="dash-card dash-mobile-snapshot" aria-label="Quick snapshot">
            <div className="dash-numbers-row">
              <div title={view.title}>
                <strong>{ratingValue}</strong>
                <span>{ratingLabel}</span>
              </div>
              <div>
                <strong className="dash-mobile-stat-with-icon">
                  {analytics.overview.avgAccuracy !== null ? `${analytics.overview.avgAccuracy}%` : analytics.overview.puzzlesSolved}
                  {analytics.overview.overallGrade && (
                    <span
                      className={`quality-notation ${analytics.overview.overallGrade.type}`}
                      data-testid="dash-mobile-overall-icon"
                      title={`Overall game score: ${analytics.overview.overallGrade.label}`}
                      aria-label={`Overall game classification: ${analytics.overview.overallGrade.label}`}
                    >
                      <MoveQualityIcon type={analytics.overview.overallGrade.type} size={10} strokeWidth={2.9} />
                    </span>
                  )}
                </strong>
                <span>{analytics.overview.avgAccuracy !== null ? 'Avg accuracy' : 'Solved'}</span>
              </div>
              <div>
                <strong>{streak}d</strong>
                <span>Streak</span>
              </div>
            </div>

            <div className="dash-mobile-snapshot-links">
              {latest ? (
                <button type="button" className="dash-mobile-continue-row" onClick={() => onOpenGame(latest.item)}>
                  <div className="dash-mobile-game-info">
                    <strong>{latest.title}</strong>
                    <span>{latest.opening}{latest.accuracy !== null ? ` · ${latest.accuracy}%` : ''}</span>
                  </div>
                  <div className="dash-mobile-game-trail">
                    {latest.overallGrade && (
                      <span
                        className={`quality-notation ${latest.overallGrade.type}`}
                        title={`Overall game score: ${latest.overallGrade.label}`}
                        aria-label={`Overall game score: ${latest.overallGrade.label}`}
                      >
                        <MoveQualityIcon type={latest.overallGrade.type} size={11} strokeWidth={2.9} />
                      </span>
                    )}
                    <ArrowRight size={15} aria-hidden="true" />
                  </div>
                </button>
              ) : (
                <button type="button" className="dash-mobile-continue-row" onClick={() => onNavigate('review')}>
                  <div className="dash-mobile-game-info">
                    <strong>Review your first game</strong>
                    <span>Unlock algorithmic stats & Chess DNA</span>
                  </div>
                  <ArrowRight size={15} aria-hidden="true" />
                </button>
              )}

              <button type="button" className="dash-mobile-dna-link" onClick={() => onNavigate('dna')}>
                <span><Dna size={14} aria-hidden="true" /> Full Stats & Chess DNA</span>
                <ArrowRight size={14} aria-hidden="true" />
              </button>
            </div>
          </section>
        </div>
      </div>
    );
  }

  // ── DESKTOP DASHBOARD: Top Shortcuts + Plan + Interactive Puzzle + Deep Algorithmic Stats ──
  const { overview, moveQuality, phaseAccuracy, dnaPillars, recentGames, accuracyTrend } = analytics;

  return (
    <div className="dash dash-desktop" data-testid="dash-desktop-view">
      {/* Row 1: Algorithmic KPI Telemetry Strip */}
      <section className="dash-kpi-strip" aria-label="Algorithmic performance summary" data-testid="dash-kpi-strip">
        <div className="dash-kpi-cell" title={view.title}>
          <span className="dash-kpi-label">{ratingLabel} Rating</span>
          <strong className="dash-kpi-value">{ratingValue}</strong>
          <span className="dash-kpi-sub">{overview.totalGamesTracked} tracked game{overview.totalGamesTracked === 1 ? '' : 's'}</span>
        </div>

        <div className="dash-kpi-cell">
          <span className="dash-kpi-label">Avg Accuracy</span>
          <div className="dash-kpi-value-row">
            <strong className="dash-kpi-value">{overview.avgAccuracy !== null ? `${overview.avgAccuracy.toFixed(1)}%` : '—'}</strong>
            {overview.overallGrade && (
              <span
                className={`quality-notation ${overview.overallGrade.type}`}
                data-testid="dash-overall-grade-icon"
                role="img"
                aria-label={`Overall game classification: ${overview.overallGrade.label}`}
                title={`Overall game score: ${overview.overallGrade.label} (${overview.overallGrade.score}%)`}
              >
                <MoveQualityIcon type={overview.overallGrade.type} size={11} strokeWidth={2.9} />
              </span>
            )}
          </div>
          <span className="dash-kpi-sub">
            {overview.gamesReviewed > 0 ? `Across ${overview.gamesReviewed} reviewed` : 'Review a game to derive'}
          </span>
        </div>

        <div className="dash-kpi-cell">
          <span className="dash-kpi-label">Record · Win Rate</span>
          <strong className="dash-kpi-value">
            {overview.record.winRate !== null ? `${overview.record.winRate.toFixed(0)}%` : '—'}
          </strong>
          <span className="dash-kpi-sub">
            {overview.record.total > 0
              ? `${overview.record.wins}W · ${overview.record.draws}D · ${overview.record.losses}L`
              : 'No completed games yet'}
          </span>
        </div>

        <div className="dash-kpi-cell">
          <span className="dash-kpi-label">Puzzles Solved</span>
          <strong className="dash-kpi-value">{overview.puzzlesSolved}</strong>
          <span className="dash-kpi-sub">
            {overview.puzzleSolveRate !== null ? `${overview.puzzleSolveRate.toFixed(0)}% solve rate` : `${overview.openingLinesDrilled} opening lines drilled`}
          </span>
        </div>

        <div className="dash-kpi-cell">
          <span className="dash-kpi-label">Blunders / Game</span>
          <strong className="dash-kpi-value">{overview.blundersPerGame !== null ? overview.blundersPerGame.toFixed(1) : '—'}</strong>
          <span className="dash-kpi-sub">{streak} day activity streak</span>
        </div>
      </section>

      {/* Row 3: Daily Personalized Plan (Left) + Interactive Tactic Puzzle (Right) */}
      <div className="dash-grid dash-grid-hero">
        <section className="dash-card dash-plan-col" aria-labelledby="dash-plan-title" data-testid="dash-daily-plan">
          <div className="dash-card-head">
            <span className="dash-eyebrow">{new Date().toLocaleDateString(undefined, { weekday: 'long' })} · Daily personalized plan</span>
            <span className="dash-count">{done} of {tasks.length} done</span>
          </div>
          <h1 id="dash-plan-title" className="dash-hero-title">Today’s work, picked for you.</h1>
          <ol className="dash-tasks">
            {tasks.map((task, index) => (
              <li className={completed.includes(task.id) ? 'is-done' : undefined} key={task.id}>
                <button
                  type="button"
                  className="dash-task-button"
                  onClick={() => (task.id === 'review' && task.gameItem ? onOpenGame(task.gameItem) : onNavigate(task.section))}
                >
                  <span className="dash-task-number">
                    {completed.includes(task.id) ? <Check size={16} aria-label="Done" /> : String(index + 1).padStart(2, '0')}
                  </span>
                  <span className="dash-task-title">{task.title}</span>
                  <span className="dash-task-minutes">{task.minutes} min</span>
                </button>
              </li>
            ))}
          </ol>
          <div className="dash-plan-foot">
            <button
              type="button"
              className="primary dash-start"
              onClick={() => (nextTask.id === 'review' && nextTask.gameItem ? onOpenGame(nextTask.gameItem) : onNavigate(nextTask.section))}
            >
              <Play size={15} aria-hidden="true" />
              {nextTask.id === 'review' ? 'Start with review' : 'Continue plan'}
            </button>
            <button type="button" className="dash-link-btn" onClick={() => onNavigate('daily')}>
              Full plan details <ArrowRight size={13} aria-hidden="true" />
            </button>
          </div>
        </section>

        <div className="dash-puzzle-col">
          <DashboardPuzzleWidget
            progress={progress}
            onAttempt={onAttempt}
            onOpenPuzzles={() => onNavigate('puzzles')}
          />
        </div>
      </div>

      {/* Row 4: Statistics-Heavy Desktop Cockpit */}
      <div className="dash-grid dash-grid-analytics" data-testid="dash-analytics-cockpit">
        {/* Left: 5-Pillar Chess DNA + Algorithmic Phase Accuracy */}
        <section className="dash-card dash-dna-col" aria-labelledby="dash-dna-title">
          <div className="dash-card-head">
            <div>
              <span className="dash-eyebrow" id="dash-dna-title">Chess DNA · 5 Algorithmic Pillars</span>
              <h2 className="dash-section-title">Performance by skill</h2>
            </div>
            <button type="button" className="dash-link-btn" onClick={() => onNavigate('dna')}>
              Open Chess DNA <ArrowRight size={13} aria-hidden="true" />
            </button>
          </div>

          <TrainingAccountScope accountSync={accountSync} library={scopeGames} compact />

          <div className="dash-dna-pillars" data-testid="dash-dna-pillars">
            {dnaPillars.map((pillar) => (
              <button
                type="button"
                key={pillar.id}
                className="dash-pillar-row"
                onClick={() => onNavigate(pillar.route)}
              >
                <span className="dash-pillar-name">{pillar.label}</span>
                <div className={`dash-bar ${pillar.tone}`}>
                  <i style={{ width: `${pillar.pct}%` }} />
                </div>
                <strong className="dash-pillar-elo">{pillar.elo === null ? '—' : `${pillar.elo}`}</strong>
                <span className={`dash-pillar-delta ${pillar.delta === null ? '' : pillar.delta >= 0 ? 'is-pos' : 'is-neg'}`}>
                  {pillar.delta === null ? '' : pillar.delta >= 0 ? `+${pillar.delta}` : `${pillar.delta}`}
                </span>
              </button>
            ))}
          </div>

          <div className="dash-phase-block" data-testid="dash-phase-accuracy">
            <span className="dash-sub-label">Phase & tactics classification (Opening · Middlegame · Endgame · Tactics)</span>
            <div className="dash-phase-grid">
              {Object.entries(phaseAccuracy).map(([key, phase]) => (
                <div className="dash-phase-item" key={key} data-testid={`dash-phase-${key}`}>
                  <div className="dash-phase-top">
                    <span className="dash-phase-name">{phase.label}</span>
                    {phase.grade && (
                      <span
                        className={`quality-notation ${phase.grade.type}`}
                        data-testid={`dash-phase-icon-${key}`}
                        role="img"
                        aria-label={`${phase.label} classification: ${phase.grade.label}`}
                        title={`${phase.label}: ${phase.grade.label} (${phase.grade.score}%)`}
                      >
                        <MoveQualityIcon type={phase.grade.type} size={11} strokeWidth={2.9} />
                      </span>
                    )}
                  </div>
                  <strong className="dash-phase-val">{phase.accuracy !== null ? `${phase.accuracy.toFixed(1)}%` : '—'}</strong>
                  <span className="dash-phase-meta">
                    {phase.moves > 0
                      ? `${phase.grade ? `${phase.grade.label} · ` : ''}${phase.moves} moves`
                      : 'No data'}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="dash-dna-footer">
            <button
              type="button"
              className="dash-ghost-sm"
              onClick={() => onNavigate(weakestPillar?.route || 'dna')}
            >
              Train {(weakestPillar?.label || 'tactics').toLowerCase()}
            </button>
            <AiExplainButton
              aiSettings={aiSettings}
              prompt={dnaAiPrompt}
              review={library?.[0]?.review || null}
              label="Explain my DNA with AI"
              testId="ai-explain-more-dna"
              compact
            />
          </div>
        </section>

        {/* Right: Move Quality Distribution + Accuracy Trend + Recent Reviewed Games */}
        <section className="dash-card dash-telemetry-col" aria-labelledby="dash-telemetry-title">
          <div className="dash-card-head">
            <div>
              <span className="dash-eyebrow" id="dash-telemetry-title">Move Quality & Accuracy</span>
              <h2 className="dash-section-title">
                {moveQuality.totalMoves > 0
                  ? `${moveQuality.totalMoves} classified moves`
                  : 'Game telemetry'}
              </h2>
            </div>
            {moveQuality.goodRate !== null && (
              <span className="dash-inline-meta">
                {moveQuality.goodRate.toFixed(0)}% sound · {moveQuality.errorRate?.toFixed(0) ?? 0}% errors
              </span>
            )}
          </div>

          <div className="dash-mq-grid" data-testid="dash-move-quality">
            {MOVE_QUALITY_ITEMS.map((item) => (
              <div className="dash-mq-cell" key={item.key}>
                <span className={`quality-notation ${item.type}`} aria-hidden="true">
                  <MoveQualityIcon type={item.type} size={11} strokeWidth={2.9} />
                </span>
                <strong className="dash-mq-count">{moveQuality[item.key]}</strong>
                <span className="dash-mq-label">{item.label}</span>
              </div>
            ))}
          </div>

          <AccuracyTrendSparkline points={accuracyTrend} />

          <div className="dash-recent-block" data-testid="dash-recent-games">
            <div className="dash-recent-head">
              <span className="dash-sub-label">Recent reviewed games</span>
              <button type="button" className="dash-link-btn" onClick={() => onNavigate('review')}>
                Review game <ArrowRight size={13} aria-hidden="true" />
              </button>
            </div>

            {recentGames.length > 0 ? (
              <div className="dash-recent-table" role="list">
                {recentGames.slice(0, 4).map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    role="listitem"
                    className="dash-recent-row"
                    onClick={() => onOpenGame(row.item)}
                  >
                    <span className={`dash-result-dot is-${row.result || 'neutral'}`} aria-hidden="true" />
                    <div className="dash-recent-main">
                      <strong>{row.title}</strong>
                      <span>{row.opening}{row.movesCount ? ` · ${row.movesCount} moves` : ''}</span>
                    </div>
                    <span className="dash-recent-blunders">
                      {row.blunders > 0 ? `${row.blunders} bl.` : '0 bl.'}
                    </span>
                    <span className="dash-recent-score">
                      {row.overallGrade && (
                        <span
                          className={`quality-notation ${row.overallGrade.type}`}
                          data-testid="dash-recent-grade-icon"
                          role="img"
                          aria-label={`Overall game score: ${row.overallGrade.label}`}
                          title={`Overall game score: ${row.overallGrade.label}`}
                        >
                          <MoveQualityIcon type={row.overallGrade.type} size={10} strokeWidth={2.9} />
                        </span>
                      )}
                      <strong className={`dash-recent-acc${row.accuracy !== null && row.accuracy >= 80 ? ' is-good' : ''}`}>
                        {row.accuracy !== null ? `${row.accuracy.toFixed(1)}%` : '—'}
                      </strong>
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="dash-recent-empty">
                <p className="dash-muted">No reviewed games yet. Import a PGN or connect your account to populate accuracy, move quality, and phase splits.</p>
                <div className="dash-pickup-actions">
                  <button type="button" className="dash-ghost-sm" onClick={() => onNavigate('review')}>Review a game</button>
                  <button type="button" className="dash-ghost-sm" onClick={() => onNavigate('sparring')}>Spar with Maia</button>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
