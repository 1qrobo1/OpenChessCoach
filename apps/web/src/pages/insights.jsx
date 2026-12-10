import { useMemo } from 'react';
import { trainingCandidates } from '../state/training.js';
import { activityStreak, buildDailyPlan, dailyTaskEvidence } from '../state/insights.js';
import { readOpeningProgress } from '../state/openings.js';
import { readOpeningDrillProgress } from '../state/openingDrills.js';
import { Metric } from '../components/review.jsx';
import { TrainingAccountScope } from '../components/training-account-scope.jsx';
import { DnaPage as EloDnaPage } from './dna.jsx';
import {
  BarChart3, BookOpen, CalendarCheck2, Check, Search, ShieldAlert, Sparkles, Timer, Trophy, Zap
} from 'lucide-react';

const TASK_ICONS = {
  review: Search,
  shield: ShieldAlert,
  opening: BookOpen,
  tactics: Zap
};

export function DailyPlanPage({ library, progress, accountSync, onNavigate, onOpenGame }) {
  const { tasks: plan } = useMemo(() => buildDailyPlan(library), [library]);
  const evidence = useMemo(() => dailyTaskEvidence({
    library,
    progress,
    openingProgress: readOpeningProgress(),
    openingDrillProgress: readOpeningDrillProgress()
  }), [library, progress]);
  const completed = evidence.completedIds;
  const completedCount = completed.length;

  return (
    <div className="page daily-v2" data-testid="daily-plan-page">
      <section className="hero daily-hero">
        <div>
          <span className="eyebrow">
            Daily training plan · {new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
          </span>
          <h1>Today&apos;s work, picked from your games.</h1>
          <p>
            Open the app and today&apos;s work is already picked, naming the real games and habits it came from. Progress updates automatically as you complete each drill.
          </p>
        </div>
        <div className="daily-count">
          <strong data-testid="daily-count">{completedCount}/{plan.length}</strong>
          <span>Today&apos;s set</span>
        </div>
      </section>

      <section className="panel daily-set-panel" aria-label="Today's set">
        <div className="daily-set-head">
          <div className="daily-set-title">
            <CalendarCheck2 size={18} aria-hidden="true" />
            <h3>Today&apos;s set</h3>
          </div>
        </div>
        <div className="daily-progress" role="progressbar" aria-valuenow={completedCount} aria-valuemin={0} aria-valuemax={plan.length}>
          <i style={{ width: `${(completedCount / Math.max(1, plan.length)) * 100}%` }} />
        </div>

        <TrainingAccountScope accountSync={accountSync} library={library} compact />

        <div className="daily-set-list">
          {plan.map((task) => {
            const isDone = completed.includes(task.id);
            const Icon = TASK_ICONS[task.id] || Sparkles;
            const handleOpen = () => {
              if (task.id === 'review' && task.gameItem?.review && onOpenGame) {
                onOpenGame(task.gameItem);
              } else {
                onNavigate(task.section);
              }
            };
            return (
              <article
                className={`daily-set-card${isDone ? ' is-complete' : ''}`}
                key={task.id}
                data-testid={`daily-task-${task.id}`}
              >
                <div className="daily-set-card-top">
                  <div className="daily-set-card-head">
                    <span className={`daily-set-icon is-${task.id}`} aria-hidden="true">
                      <Icon size={18} />
                    </span>
                    <div>
                      <h4>{task.title}</h4>
                      <span className="daily-set-cat">{task.category}</span>
                    </div>
                  </div>
                  <span className="daily-set-duration">{task.minutes} min</span>
                </div>
                <p className="daily-set-desc">{task.description}</p>
                <div className="daily-set-card-foot">
                  <span className={`daily-set-check${isDone ? ' is-done' : ''}`}>
                    <span className="daily-set-box" aria-hidden="true">
                      {isDone && <Check size={12} />}
                    </span>
                    {isDone ? '1/1' : '0/1'}
                    <small>{isDone ? evidence.details[task.id] : task.source || 'Ready'}</small>
                  </span>
                  <button type="button" className={isDone ? 'secondary compact' : 'primary compact'} onClick={handleOpen}>
                    {isDone ? 'Practice again' : task.action || 'Start'}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section className="panel daily-stats">
        <div><Trophy size={18} aria-hidden="true" /><span>Training Elo</span><strong>{progress.rating}</strong></div>
        <div><Sparkles size={18} aria-hidden="true" /><span>Puzzles solved</span><strong>{Object.keys(progress.solved || {}).length}</strong></div>
        <div><Timer size={18} aria-hidden="true" /><span>Recent solves</span><strong>{progress.solveTimes?.length || 0}</strong></div>
      </section>
    </div>
  );
}

export function LeaderboardPage({ library, progress, accountSync }) {
  const streak = activityStreak({ library, progress, openingProgress: readOpeningProgress(), openingDrillProgress: readOpeningDrillProgress() });
  const positions = trainingCandidates(library).length;
  return <div className="page"><section className="hero"><div><span className="eyebrow">Local progress</span><h1>Compete with your own consistency.</h1><p>Your training rating and streak reflect actions recorded in this browser, not a network leaderboard.</p></div><BarChart3 size={40} /></section><TrainingAccountScope accountSync={accountSync} library={library} /><section className="metrics"><Metric label="Reviews completed" value={library.length} /><Metric label="Critical positions" value={positions} /><Metric label="Current streak" value={`${streak} day${streak === 1 ? '' : 's'}`} /><Metric label="Training Elo" value={progress.rating} /><Metric label="Puzzles solved" value={Object.keys(progress.solved || {}).length} /></section></div>;
}

export function DnaPage(props) {
  return <EloDnaPage {...props} />;
}
