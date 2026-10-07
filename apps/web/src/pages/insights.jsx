import { useMemo } from 'react';
import { trainingCandidates } from '../state/training.js';
import { readImportedOpenings } from '../state/openings.js';
import { dateKey, todayKey } from '../utils/dates.js';
import { Metric } from '../components/review.jsx';
import { Activity, BarChart3, Check, Sparkles, Timer, Trophy } from 'lucide-react';

export function DailyPlanPage({ library, progress, setProgress, onNavigate }) {
  const candidates = useMemo(() => trainingCandidates(library), [library]);
  const latest = library[0];
  const lichessOpening = readImportedOpenings()[0];
  const now = todayKey();
  const completed = progress.daily?.[now] || [];
  const featured = [...candidates].sort((a, b) => Number(b.classification?.winDrop || 0) - Number(a.classification?.winDrop || 0))[0];

  const plan = [
    { id: 'tactics', title: 'One-move tactics', description: 'Solve a fresh tactics position from a public Lichess game.', section: 'puzzles', available: true },
    { id: 'review', title: 'Review a recent game', description: latest ? 'Revisit the decisions in your latest saved game.' : 'Import and analyze a game to start your personal plan.', source: latest?.title, section: latest ? 'library' : 'review', available: Boolean(latest) },
    { id: 'opening', title: 'Opening lesson', description: lichessOpening ? 'Recall an annotated line from a Lichess study.' : 'Import a Lichess study chapter with human annotations to start your repertoire.', source: lichessOpening?.name, section: 'openings', available: Boolean(lichessOpening) },
    { id: 'shield', title: 'Blunder shield', description: featured ? `Replay the position where ${featured.san} was played.` : 'Your saved critical positions will appear here after review.', source: featured?.source, section: 'shield', available: Boolean(featured) }
  ];
  const toggle = (id) => setProgress((current) => {
    const currentDay = current.daily?.[now] || [];
    const nextDay = currentDay.includes(id) ? currentDay.filter((value) => value !== id) : [...currentDay, id];
    return { ...current, daily: { ...current.daily, [now]: nextDay } };
  });
  return <div className="page"><section className="hero daily-hero"><div><span className="eyebrow">Daily training plan · {new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</span><h2>Today's work, picked for you.</h2><p>Your game review and opening study are personalized; opening lessons use annotated Lichess chapters, and tactics are fresh public puzzles. Progress stays in this browser.</p></div><div className="daily-count"><strong>{completed.length}/{plan.length}</strong><span>complete</span></div></section><section className="daily-progress"><i style={{ width: `${completed.length / plan.length * 100}%` }} /></section><section className="daily-plan-list">{plan.map((task, index) => <article className={`panel daily-task ${completed.includes(task.id) ? 'is-complete' : ''}`} key={task.id}><div className="daily-task-number">{completed.includes(task.id) ? <Check size={18} /> : String(index + 1).padStart(2, '0')}</div><div className="daily-task-copy"><span className="eyebrow">{index === 0 ? 'Tactics' : index === 1 ? 'Review' : index === 2 ? 'Opening' : 'Decision-making'}</span><h3>{task.title}</h3><p>{task.description}</p>{task.source && <small>From: {task.source}</small>}</div><div className="daily-task-actions"><button className="secondary compact" onClick={() => onNavigate(task.section)}>{task.available ? 'Start' : 'Set up games'}</button><button className={completed.includes(task.id) ? 'ghost compact' : 'primary compact'} onClick={() => toggle(task.id)}>{completed.includes(task.id) ? 'Undo' : 'Mark done'}</button></div></article>)}</section><section className="panel daily-stats"><div><Trophy size={18} /><span>Training rating</span><strong>{progress.rating}</strong></div><div><Sparkles size={18} /><span>Puzzles solved</span><strong>{Object.keys(progress.solved || {}).length}</strong></div><div><Timer size={18} /><span>Recent solves</span><strong>{progress.solveTimes?.length || 0}</strong></div></section></div>;
}

export function LeaderboardPage({ library, progress }) {
  const today = new Date();
  const daily = progress.daily || {};
  let streak = 0;
  const cursor = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (!(daily[dateKey(cursor)] || []).length) cursor.setDate(cursor.getDate() - 1);
  while (streak < 365 && (daily[dateKey(cursor)] || []).length) { streak += 1; cursor.setDate(cursor.getDate() - 1); }
  const positions = trainingCandidates(library).length;
  return <div className="page"><section className="hero"><div><span className="eyebrow">Local progress</span><h2>Compete with your own consistency.</h2><p>Your training rating and streak reflect actions recorded in this browser, not a network leaderboard.</p></div><BarChart3 size={40} /></section><section className="metrics"><Metric label="Reviews completed" value={library.length} /><Metric label="Critical positions" value={positions} /><Metric label="Current streak" value={`${streak} day${streak === 1 ? '' : 's'}`} /><Metric label="Puzzle rating" value={progress.rating} /><Metric label="Puzzles solved" value={Object.keys(progress.solved || {}).length} /></section></div>;
}

export function DnaPage({ library, progress }) {
  const report = useMemo(() => {
    const identifiedGames = library.flatMap((item) => {
      const username = String(item.username || '').toLowerCase();
      const headers = item.review?.headers || {};
      const playerColor = username && String(headers.White || '').toLowerCase() === username ? 'w'
        : username && String(headers.Black || '').toLowerCase() === username ? 'b' : null;
      return playerColor ? [{ item, playerColor }] : [];
    });
    const playerRecords = identifiedGames.flatMap(({ item, playerColor }) =>
      (item.review?.records || []).filter((record) => record.color === playerColor));
    const critical = playerRecords.filter((record) => ['blunder', 'mistake', 'miss'].includes(record.classification?.type));
    const criticalRate = critical.length / Math.max(1, playerRecords.length);
    const openingRecords = identifiedGames.flatMap(({ item, playerColor }) =>
      (item.review?.records || []).filter((record) => record.color === playerColor).slice(0, 5));
    const bookMoves = openingRecords.filter((record) => record.classification?.type === 'book').length;
    const advantageRecords = playerRecords.filter((record) => Number(record.classification?.beforeCp || 0) * (record.color === 'w' ? 1 : -1) > 150);
    const retainedAdvantages = advantageRecords.filter((record) => Number(record.classification?.afterCp || 0) * (record.color === 'w' ? 1 : -1) > 0).length;
    const clockGames = library.filter((item) => /\[%clk\s/i.test(item.review?.pgn || '')).length;
    const puzzleAttempts = Number(progress.attempts || 0);
    const puzzleAccuracy = puzzleAttempts ? Math.round(Number(progress.correct || 0) / puzzleAttempts * 100) : null;
    const identityNote = identifiedGames.length < library.length ? ` ${library.length - identifiedGames.length} game${library.length - identifiedGames.length === 1 ? '' : 's'} without a matching username were excluded from player-specific scores.` : '';
    const dimensions = [
      { id: 'clock', label: 'Clock', score: null, detail: clockGames ? `Clock annotations exist in ${clockGames} of ${library.length} games, but this report does not yet infer time-pressure decisions.` : 'The imported PGNs have no per-move clock data, so a clock score would be guesswork.' },
      { id: 'blunders', label: 'Blunders', score: playerRecords.length ? Math.max(0, Math.round(100 - criticalRate * 500)) : null, detail: `${critical.length} critical move${critical.length === 1 ? '' : 's'} across ${playerRecords.length} identified-player moves.${identityNote}` },
      { id: 'conversion', label: 'Conversion', score: advantageRecords.length ? Math.round(retainedAdvantages / advantageRecords.length * 100) : null, detail: advantageRecords.length ? `Kept a positive evaluation after ${retainedAdvantages} of ${advantageRecords.length} moves made from an advantage greater than 1.5 pawns.` : 'No identified-player moves began with a clear engine advantage.' },
      { id: 'openings', label: 'Openings', score: openingRecords.length ? Math.round(bookMoves / openingRecords.length * 100) : null, detail: `${bookMoves} of ${openingRecords.length} of your first five moves matched the local opening book.${identityNote}` },
      { id: 'tactics', label: 'Tactics', score: puzzleAccuracy, detail: puzzleAttempts ? `${progress.correct} correct attempts out of ${puzzleAttempts} across all training puzzle modes.` : 'Solve training puzzles to establish a tactics baseline.' }
    ].sort((a, b) => (a.score === null ? 101 : a.score) - (b.score === null ? 101 : b.score));
    return { games: library.length, identifiedGames: identifiedGames.length, dimensions };
  }, [library, progress]);
  const sources = [...new Set(library.map((item) => item.importSource).filter(Boolean))].map((source) => source === 'chesscom' ? 'Chess.com' : 'Lichess');
  const controls = library.map((item) => {
    const [base, increment = '0'] = String(item.review?.headers?.TimeControl || '').split('+');
    const seconds = Number(base) + Number(increment) * 40;
    if (!Number.isFinite(seconds) || seconds <= 0) return null;
    return seconds < 180 ? 'Bullet' : seconds < 600 ? 'Blitz' : seconds < 1800 ? 'Rapid' : 'Classical';
  }).filter(Boolean);
  const commonControl = [...new Set(controls)].sort((a, b) => controls.filter((control) => control === b).length - controls.filter((control) => control === a).length)[0];
  return <div className="page"><section className="hero"><div><span className="eyebrow">Chess DNA report · evidence from saved games</span><h2>Your five parts, weakest first.</h2><p>{report.games} reviewed game{report.games === 1 ? '' : 's'} · player identity confirmed in {report.identifiedGames}{sources.length ? ` · ${sources.join(' + ')}` : ''}{commonControl ? ` · ${commonControl}` : ''}. Scores use only identified-player moves where game identity is known; missing evidence is shown as “—”.</p></div><Activity size={40} /></section><section className="dna-grid">{report.dimensions.map((dimension) => <article className="panel dna-card" key={dimension.id}><div className="dna-card-head"><span>{dimension.label}</span><strong>{dimension.score === null ? '—' : dimension.score}<small>{dimension.score === null ? 'no data' : '/100'}</small></strong></div>{dimension.score !== null && <div className="dna-meter"><i style={{ width: `${dimension.score}%` }} /></div>}<p>{dimension.detail}</p><span className="trend neutral">{dimension.score === null ? 'Not enough evidence' : 'Current sample · no trend baseline yet'}</span></article>)}</section></div>;
}
