import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { requestReview } from './api/client.js';
import {
  findSavedReview, mergeReviewLibraries, persistLibrary, pgnKey, readAISettings,
  readReviewDatabase, readStoredLibrary, readTrainingProgress, saveAISettings, saveTrainingProgress
} from './state/library.js';
import { todayKey } from './utils/dates.js';
import { ReviewPage } from './components/review.jsx';
import { EngineStatus, FeaturePage, LandingSection, LibraryPage, NavGroup } from './components/shared.jsx';
import { SparringPage } from './pages/sparring.jsx';
import { CoachPage, SettingsPage } from './pages/coach.jsx';
import { DailyPlanPage, DnaPage, LeaderboardPage } from './pages/insights.jsx';
import { OpeningsPage } from './pages/openings.jsx';
import { PuzzleTrainingPage } from './pages/puzzles.jsx';
import {
  Activity, BarChart3, BookOpen, Bot, CalendarDays, ChevronLeft,
  FileText, Gamepad2, Menu, Settings, Target
} from 'lucide-react';
import './styles.css';
import './assets/cburnett.css';

class AppErrorBoundary extends React.Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  render() {
    if (this.state.error) {
      return <main className="main"><section className="page"><div className="error">Review failed to render: {this.state.error.message}</div></section></main>;
    }
    return this.props.children;
  }
}

function App() {
  const routeToSection = (pathname) => {
    const route = pathname.replace(/^\/+|\/+$/g, '');
    const aliases = { opening: 'openings', puzzle: 'puzzles', game: 'review', games: 'review' };
    return aliases[route] || route || 'review';
  };
  const [section, setSection] = useState(() => routeToSection(window.location.pathname));
  const [collapsed, setCollapsed] = useState(false);
  const [pgn, setPgn] = useState('');
  const [review, setReview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [library, setLibrary] = useState(readStoredLibrary);
  const libraryRef = useRef(library);
  libraryRef.current = library;
  const [libraryReady, setLibraryReady] = useState(false);
  const [libraryLoadError, setLibraryLoadError] = useState('');
  const [storageWarning, setStorageWarning] = useState('');
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchStatus, setBatchStatus] = useState(null);
  const cancelBatchRef = useRef(false);
  const lastPublishRef = useRef(0);
  const [trainingProgress, setTrainingProgress] = useState(readTrainingProgress);
  const [aiSettings, setAISettings] = useState(readAISettings);
  const [aiOnboardingOpen, setAIOnboardingOpen] = useState(false);
  useEffect(() => {
    if (window.location.pathname === '/' || !window.location.pathname) window.history.replaceState({}, '', '/review');
  }, []);
  useEffect(() => {
    const titles = {
      review: 'Game Review', daily: 'Daily Plan', library: 'Game Library', puzzles: 'Puzzles',
      woodpecker: 'Woodpecker', shield: 'Blunder Shield', training: 'Blunder Fix',
      conversion: 'Conversion Trainer', sparring: 'Sparring', openings: 'Opening Trainer',
      coach: 'Coach Chat', leaderboard: 'Leaderboard', dna: 'Chess DNA', courses: 'Courses', settings: 'Settings'
    };
    document.title = `${titles[section] || 'Workspace'} — OpenChess Coach`;
  }, [section]);

  useEffect(() => {
    let active = true;
    readReviewDatabase().catch((error) => {
      if (active) setLibraryLoadError(error.message || 'Could not restore saved reviews from browser storage.');
      return [];
    }).then((saved) => {
      if (!active) return;
      const merged = mergeReviewLibraries(libraryRef.current, saved);
      libraryRef.current = merged;
      setLibrary(merged);
      setLibraryReady(true);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!libraryReady) return;
    persistLibrary(library).then(setStorageWarning);
  }, [library, libraryReady]);
  useEffect(() => {
    saveTrainingProgress(trainingProgress);
  }, [trainingProgress]);
  useEffect(() => {
    saveAISettings(aiSettings);
  }, [aiSettings]);
  useEffect(() => {
    const onPopState = () => setSection(routeToSection(window.location.pathname));
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);
  const navigate = (nextSection) => {
    const path = nextSection === 'openings' ? 'opening' : nextSection === 'puzzles' ? 'puzzles' : nextSection;
    window.history.pushState({}, '', `/${path}`);
    setSection(nextSection);
  };
  const requestAIFeature = (feature) => {
    if (!aiSettings.setupComplete) { setAIOnboardingOpen(true); return false; }
    return Boolean(aiSettings.enabled && aiSettings.features[feature]);
  };
  const chooseAIOnboarding = (enabled) => {
    setAISettings((current) => ({ ...current, setupComplete: true, enabled }));
    setAIOnboardingOpen(false);
  };

  const reviewAndSave = async (sourcePgn, metadata = {}, queue = 'interactive') => {
    if (!String(sourcePgn || '').trim()) throw new Error('The game has no PGN to review.');
    const sourceKey = pgnKey(sourcePgn);
    const existing = findSavedReview(libraryRef.current, sourceKey);
    if (existing) return { review: existing.review, cached: true };

    const data = await requestReview(sourcePgn, queue);

    const saved = {
      id: Date.now(),
      sourceKey,
      title: `${data.headers?.White || 'White'} vs ${data.headers?.Black || 'Black'}`,
      ...(metadata.importSource ? { importSource: metadata.importSource, username: metadata.username, externalId: metadata.id || metadata.url } : {}),
      review: data
    };
    const nextLibrary = [saved, ...libraryRef.current.filter((item) => !findSavedReview([item], sourceKey))].slice(0, 50);
    libraryRef.current = nextLibrary;
    setLibrary(nextLibrary);
    return { review: data, cached: false };
  };

  const completeDailyTask = (taskId) => setTrainingProgress((current) => {
    const key = todayKey();
    const items = current.daily?.[key] || [];
    return items.includes(taskId) ? current : { ...current, daily: { ...current.daily, [key]: [...items, taskId] } };
  });

  const runReview = async (sourcePgn = pgn, metadata = {}) => {
    if (!String(sourcePgn || '').trim()) { setMessage('Add moves to the board or import a PGN before starting a review.'); return; }
    setBusy(true); setMessage('');
    try {
      const result = await reviewAndSave(sourcePgn, metadata);
      setReview(result.review);
      completeDailyTask('review');
    } catch (error) { setMessage(error.message); } finally { setBusy(false); }
  };

  const runReviewBatch = async (games) => {
    if (batchBusy || !games.length) return;
    cancelBatchRef.current = false;
    setBatchBusy(true);
    setBatchStatus({ total: games.length, done: 0, skipped: 0, failed: 0, active: 0, current: '', complete: false, cancelled: false });
    let skipped = 0;
    let failed = 0;
    let done = 0;
    let reviewed = 0;
    let nextIndex = 0;
    const activeGames = new Map();
    let concurrency = 2;
    try {
      const status = await fetchEngineHealth();
      const reportedWorkers = Number(status.engine?.workers);
      if (Number.isInteger(reportedWorkers) && reportedWorkers > 0) concurrency = Math.min(3, reportedWorkers);
    } catch (_error) { /* Fall back to the default two-worker pool. */ }
    concurrency = Math.min(concurrency, games.length);
    const publishProgress = () => {
      const now = Date.now();
      if (now - lastPublishRef.current < 150) return;
      lastPublishRef.current = now;
      setBatchStatus({
        total: games.length, done, skipped, failed, active: activeGames.size,
        current: [...activeGames.values()].slice(0, 3).join(', '), complete: false, cancelled: false
      });
    };
    const reviewNextGame = async () => {
      while (!cancelBatchRef.current) {
        const gameIndex = nextIndex;
        if (gameIndex >= games.length) return;
        nextIndex += 1;
        const game = games[gameIndex];
        const gameTitle = `${game.white || 'White'} vs ${game.black || 'Black'}`;
        activeGames.set(gameIndex, gameTitle);
        publishProgress();
        try {
          const result = await reviewAndSave(game.pgn, { importSource: game.importSource, username: game.username, id: game.id, url: game.url }, 'batch');
          reviewed += 1;
          if (result.cached) skipped += 1;
        } catch (_error) {
          failed += 1;
        } finally {
          activeGames.delete(gameIndex);
          done += 1;
          publishProgress();
        }
      }
    };
    await Promise.all(Array.from({ length: concurrency }, () => reviewNextGame()));
    const cancelled = cancelBatchRef.current;
    if (reviewed) completeDailyTask('review');
    setBatchStatus({ total: games.length, done, skipped, failed, active: 0, current: '', complete: true, cancelled });
    setBatchBusy(false);
  };

  const recordTrainingAttempt = (candidate, correct, seconds, mode) => {
    setTrainingProgress((current) => {
      const firstSolve = correct && !current.solved[candidate.puzzleKey];
      const dailyTask = correct ? mode === 'shield' ? 'shield' : mode === 'puzzles' || mode === 'woodpecker' ? 'tactics' : null : null;
      const key = todayKey();
      const todaysItems = current.daily?.[key] || [];
      return {
        ...current,
        rating: Math.max(100, current.rating + (firstSolve ? 12 : 0)),
        attempts: current.attempts + 1,
        correct: current.correct + (correct ? 1 : 0),
        solved: correct ? { ...current.solved, [candidate.puzzleKey]: true } : current.solved,
        solveTimes: correct ? [...current.solveTimes, { seconds, at: Date.now(), key: candidate.puzzleKey, mode }].slice(-100) : current.solveTimes,
        daily: dailyTask && !todaysItems.includes(dailyTask) ? { ...current.daily, [key]: [...todaysItems, dailyTask] } : current.daily
      };
    });
  };
  const items = [
    ['review', 'Game review', BarChart3], ['daily', 'Daily plan', CalendarDays], ['puzzles', 'Puzzles', Target], ['library', 'Game library', FileText],
    ['woodpecker', 'Woodpecker', Target], ['shield', 'Blunder Shield', Target], ['training', 'Blunder Fix', Target],
    ['conversion', 'Conversion Trainer', Target], ['sparring', 'Sparring', Bot], ['openings', 'Opening Trainer', BookOpen],
    ['coach', 'Coach chat', Bot], ['leaderboard', 'Leaderboard', BarChart3], ['dna', 'Chess DNA', Activity], ['courses', 'Courses', BookOpen]
  ];

  return <div className={`app-shell ${section === 'review' && review ? 'review-app' : ''}`}>
    <aside className={`sidebar ${collapsed ? 'collapsed' : ''}`}>
      <div className="brand"><Gamepad2 size={22} /><span>OpenChess</span>
        <button onClick={() => setCollapsed(!collapsed)} aria-label="Toggle navigation">
          {collapsed ? <Menu size={18} /> : <ChevronLeft size={18} />}
        </button>
      </div>
      <div className="nav-groups">
        <NavGroup title="Basics" items={items.filter(([id]) => ['review', 'daily', 'puzzles', 'library'].includes(id))} section={section} onSelect={navigate} />
        <NavGroup title="Training" items={items.filter(([id]) => ['woodpecker', 'shield', 'training', 'conversion', 'sparring'].includes(id))} section={section} onSelect={navigate} />
        <NavGroup title="OpenCoach" items={items.filter(([id]) => ['coach', 'leaderboard', 'dna'].includes(id))} section={section} onSelect={navigate} />
        <NavGroup title="Upcoming" items={items.filter(([id]) => ['openings', 'courses'].includes(id))} section={section} onSelect={navigate} disabled />
      </div>
      <button className={`nav-item settings ${section === 'settings' ? 'active' : ''}`} aria-label="Settings" onClick={() => navigate('settings')}><Settings size={18} /><span>Settings</span></button>
    </aside>
    <main className="main">
      <header className="topbar"><div><span className="eyebrow">Local-first chess workspace</span>
        <h1>{items.find(([id]) => id === section)?.[1] || 'Workspace'}</h1></div>
        <EngineStatus /></header>
      {storageWarning && <div className="error storage-warning">{storageWarning}</div>}
      <div className="workspace-screen" key={`${section}-${section === 'review' ? review ? 'reviewed' : 'draft' : ''}`}>
      {section === 'review'
        ? <ReviewPage pgn={pgn} setPgn={setPgn} review={review} busy={busy || batchBusy} message={message} onReview={runReview} onReviewBatch={runReviewBatch} batchBusy={batchBusy} batchStatus={batchStatus} onCancelBatch={() => { cancelBatchRef.current = true; }} onNewGame={() => { setReview(null); setPgn(''); setMessage(''); }} />
        : section === 'daily' ? <DailyPlanPage library={library} progress={trainingProgress} setProgress={setTrainingProgress} onNavigate={navigate} />
          : section === 'library' ? <LibraryPage library={library} loading={!libraryReady} loadError={libraryLoadError} onOpen={(item) => { setReview(item.review); navigate('review'); }} onDelete={(id) => { const nextLibrary = libraryRef.current.filter((item) => item.id !== id); libraryRef.current = nextLibrary; setLibrary(nextLibrary); }} />
          : ['puzzles', 'woodpecker', 'shield', 'training', 'conversion'].includes(section) ? <PuzzleTrainingPage key={section} mode={section} library={library} progress={trainingProgress} aiSettings={aiSettings} onAIFeatureRequest={requestAIFeature} onOpenSettings={() => navigate('settings')} onAttempt={recordTrainingAttempt} onWoodpeckerCycle={(cycle, complete = false) => setTrainingProgress((current) => ({ ...current, woodpeckerCycle: cycle, woodpeckerComplete: complete, woodpeckerCyclesCompleted: complete ? current.woodpeckerCyclesCompleted + 1 : current.woodpeckerCyclesCompleted }))} onReview={() => navigate('review')} />
            : section === 'openings' ? <OpeningsPage onDailyComplete={() => completeDailyTask('opening')} />
              : section === 'coach' ? <CoachPage review={review} library={library} aiSettings={aiSettings} onAIFeatureRequest={requestAIFeature} onOpenSettings={() => navigate('settings')} />
              : section === 'sparring' ? <SparringPage />
                : section === 'leaderboard' ? <LeaderboardPage library={library} progress={trainingProgress} />
                  : section === 'dna' ? <DnaPage library={library} progress={trainingProgress} />
                  : section === 'courses' ? <FeaturePage title="Courses" description="Course authoring is staged after the core review and training data model. Saved reviews already provide the lesson source material." icon={BookOpen} />
              : section === 'settings' ? <SettingsPage aiSettings={aiSettings} setAISettings={setAISettings} />
              : <LandingSection section={section} onReview={() => navigate('review')} />}
      </div>
    </main>
    {aiOnboardingOpen && <div className="ai-onboarding-backdrop"><section className="ai-onboarding panel" role="dialog" aria-modal="true" aria-labelledby="ai-onboarding-title"><span className="eyebrow">Optional · stays in your browser</span><h2 id="ai-onboarding-title">Enable OpenCoach AI?</h2><p>OpenCoach can create puzzle clues, explain solutions, and answer questions about your games. You can use the built-in coach, connect local Ollama, or add a cloud API in Settings. Cloud providers receive the game and position details needed to answer your request.</p><div className="button-row"><button className="primary compact" onClick={() => chooseAIOnboarding(true)}>Enable AI features</button><button className="secondary compact" onClick={() => chooseAIOnboarding(false)}>No thanks</button></div><small>You can change this any time in Settings.</small></section></div>}
  </div>;
}

createRoot(document.getElementById('root')).render(<AppErrorBoundary><App /></AppErrorBoundary>);
