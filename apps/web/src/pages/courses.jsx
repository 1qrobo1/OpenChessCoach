import { useMemo } from 'react';
import { ArrowRight, BookOpen, Compass, ShieldAlert, Target, Trophy } from 'lucide-react';
import { TrainingAccountScope } from '../components/training-account-scope.jsx';
import {
  blunderRepeatSummary, readBlunderRepeat, trainingCandidates
} from '../state/training.js';
import {
  drillQueue, openingDrillsFromLibrary, readOpeningDrillProgress
} from '../state/openingDrills.js';
import { readImportedOpenings } from '../state/openings.js';
import { openingNameFromEcoUrl } from '../state/game-library.js';

function playerColorFor(item) {
  const username = String(item?.username || '').trim().toLowerCase();
  if (!username) return null;
  const headers = item?.review?.headers || {};
  if (String(headers.White || '').trim().toLowerCase() === username) return 'w';
  if (String(headers.Black || '').trim().toLowerCase() === username) return 'b';
  return null;
}

function openingLabelFor(item) {
  const headers = item?.review?.headers || {};
  const raw = String(headers.Opening || '').trim();
  if (raw && raw !== '?' && raw.toLowerCase() !== 'unknown opening') return raw;
  const eco = String(headers.ECO || '').trim();
  const ecoUrl = String(headers.ECOUrl || '').trim();
  if (ecoUrl) {
    const cleaned = openingNameFromEcoUrl(ecoUrl);
    if (cleaned) return eco ? `${eco} · ${cleaned}` : cleaned;
  }
  const bookRecord = [...(item?.review?.records || [])].reverse().find((record) => record.classification?.openingName);
  if (bookRecord?.classification?.openingName) return bookRecord.classification.openingName;
  return eco ? `ECO ${eco}` : 'General games';
}

export function CoursesPage({ library = [], accountSync, onNavigate, onOpenReview }) {
  const repeatMap = useMemo(() => readBlunderRepeat(), []);
  const drillProgress = useMemo(() => readOpeningDrillProgress(), []);
  const importedStudies = useMemo(() => readImportedOpenings(), []);

  const blunders = useMemo(() => trainingCandidates(library, 'critical', { playerOnly: true }), [library]);
  const blunderStats = useMemo(() => blunderRepeatSummary(blunders, repeatMap), [blunders, repeatMap]);
  const conversions = useMemo(() => trainingCandidates(library, 'conversion', { playerOnly: true }), [library]);
  const openingDrills = useMemo(() => openingDrillsFromLibrary(library), [library]);
  const openingQueue = useMemo(() => drillQueue(openingDrills, drillProgress), [openingDrills, drillProgress]);

  const openingTracks = useMemo(() => {
    const grouped = new Map();
    for (const item of Array.isArray(library) ? library : []) {
      const name = openingLabelFor(item);
      const color = playerColorFor(item);
      const accuracy = color
        ? Number(item?.review?.summaries?.[color]?.accuracy)
        : Number(item?.review?.summaries?.w?.accuracy);
      const records = item?.review?.records || [];
      const mistakes = records.filter((record) =>
        (!color || record.color === color)
        && ['blunder', 'mistake', 'miss'].includes(record.classification?.type)).length;
      const openingErrors = records.filter((record) =>
        Number(record.ply) < 10
        && (!color || record.color === color)
        && ['inaccuracy', 'mistake', 'miss', 'blunder'].includes(record.classification?.type)).length;

      const existing = grouped.get(name) || {
        name,
        games: [],
        accuracies: [],
        mistakes: 0,
        openingErrors: 0
      };
      existing.games.push(item);
      if (Number.isFinite(accuracy)) existing.accuracies.push(accuracy);
      existing.mistakes += mistakes;
      existing.openingErrors += openingErrors;
      grouped.set(name, existing);
    }
    return [...grouped.values()]
      .map((group) => ({
        ...group,
        avgAccuracy: group.accuracies.length
          ? Math.round(group.accuracies.reduce((sum, v) => sum + v, 0) / group.accuracies.length)
          : null
      }))
      .sort((a, b) => b.mistakes - a.mistakes || b.games.length - a.games.length)
      .slice(0, 8);
  }, [library]);

  const coreCourses = [
    {
      id: 'blunder-elimination',
      icon: Target,
      eyebrow: 'Spaced repetition · Stockfish graded',
      title: 'Blunder Repeat & Elimination',
      description: blunders.length
        ? `${blunderStats.due + blunderStats.fresh} position${blunderStats.due + blunderStats.fresh === 1 ? '' : 's'} ready now across ${blunders.length} critical mistake${blunders.length === 1 ? '' : 's'} (${blunderStats.mastered} mastered).`
        : 'Review games to build a personal blunder-repeat deck from your own mistakes.',
      available: blunders.length > 0,
      cta: blunders.length ? 'Start Blunder Repeat' : 'Review a game',
      route: blunders.length ? 'training' : 'review'
    },
    {
      id: 'opening-repair',
      icon: Compass,
      eyebrow: 'First-error opening drills',
      title: 'Opening Repair Course',
      description: openingDrills.length
        ? `${openingQueue.queue.length} due drill${openingQueue.queue.length === 1 ? '' : 's'} out of ${openingDrills.length} recurring opening position${openingDrills.length === 1 ? '' : 's'} from your games.`
        : 'No early opening slips recorded yet. Review more games or import a Lichess study.',
      available: openingDrills.length > 0 || importedStudies.length > 0,
      cta: openingDrills.length ? 'Drill opening slips' : 'Open Opening Trainer',
      route: 'openings'
    },
    {
      id: 'advantage-conversion',
      icon: Trophy,
      eyebrow: 'Winning positions · +1.5 or better',
      title: 'Advantage Conversion',
      description: conversions.length
        ? `${conversions.length} winning position${conversions.length === 1 ? '' : 's'} where your advantage slipped. Practice closing them cleanly with Stockfish.`
        : 'No slipped winning positions recorded yet. Reviewed games with +1.5 advantages land here automatically.',
      available: conversions.length > 0,
      cta: conversions.length ? 'Practice conversions' : 'Open Blunder Shield',
      route: conversions.length ? 'conversion' : 'shield'
    }
  ];

  return <div className="page" data-testid="courses-page">
    <section className="hero">
      <div>
        <span className="eyebrow">Personal courses · built from your reviewed games</span>
        <h1>Turn your own games into structured lessons.</h1>
        <p>{library.length
          ? `Generated locally from ${library.length} reviewed game${library.length === 1 ? '' : 's'}${importedStudies.length ? ` and ${importedStudies.length} imported Lichess study chapter${importedStudies.length === 1 ? '' : 's'}` : ''}. Every track launches straight into active recall.`
          : 'Review a few games from Chess.com, Lichess, or PGN to unlock personalized blunder, opening, and conversion courses.'}</p>
      </div>
      <BookOpen size={40} aria-hidden="true" />
    </section>

    <TrainingAccountScope accountSync={accountSync} library={library} />

    <section className="opening-grid courses-core-grid" aria-label="Core personal courses">
      {coreCourses.map((course) => {
        const Icon = course.icon;
        return <article className="panel opening-card" key={course.id} data-testid={`course-card-${course.id}`}>
          <span className="eyebrow"><Icon size={13} aria-hidden="true" style={{ verticalAlign: '-2px', marginRight: '0.3rem' }} />{course.eyebrow}</span>
          <h3>{course.title}</h3>
          <p>{course.description}</p>
          <div className="button-row">
            <button type="button" className={course.available ? 'primary compact' : 'secondary compact'} onClick={() => onNavigate(course.route)}>
              {course.cta} <ArrowRight size={14} aria-hidden="true" />
            </button>
          </div>
        </article>;
      })}
    </section>

    <section className="opening-library-section" aria-label="Opening study tracks from your games">
      <div className="opening-section-heading">
        <div>
          <span className="eyebrow">Game-derived modules</span>
          <h3>Openings you played</h3>
        </div>
        <span>{openingTracks.length} track{openingTracks.length === 1 ? '' : 's'}</span>
      </div>
      {openingTracks.length ? <div className="opening-grid">
        {openingTracks.map((track) => <article className="panel opening-card" key={track.name}>
          <span className="eyebrow">{track.games.length} game{track.games.length === 1 ? '' : 's'}{track.avgAccuracy !== null ? ` · ${track.avgAccuracy}% avg accuracy` : ''}</span>
          <h3>{track.name}</h3>
          <p>{track.mistakes} critical mistake{track.mistakes === 1 ? '' : 's'} ({track.openingErrors} in the first 5 moves). Latest: {track.games[0].title}.</p>
          <div className="button-row">
            <button type="button" className="primary compact" onClick={() => onOpenReview?.(track.games[0])}>Open latest review</button>
            <button type="button" className="secondary compact" onClick={() => onNavigate(track.openingErrors > 0 ? 'openings' : 'training')}>
              {track.openingErrors > 0 ? 'Drill opening' : 'Fix blunders'}
            </button>
          </div>
        </article>)}
      </div> : <div className="empty-state" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.65rem', textAlign: 'center' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}>
          <ShieldAlert size={18} aria-hidden="true" /> No reviewed games yet. Open Game Review to sync and analyze your games.
        </span>
        <div className="button-row" style={{ justifyContent: 'center' }}>
          <button type="button" className="primary compact" onClick={() => onNavigate('review')}>Open Game Review</button>
        </div>
      </div>}
    </section>

    {importedStudies.length > 0 && <section className="opening-library-section" aria-label="Imported Lichess studies">
      <div className="opening-section-heading">
        <div>
          <span className="eyebrow">Lichess repertoire</span>
          <h3>Imported study chapters</h3>
        </div>
        <span>{importedStudies.length} chapter{importedStudies.length === 1 ? '' : 's'}</span>
      </div>
      <div className="opening-grid">
        {importedStudies.slice(0, 6).map((study) => <article className="panel opening-card" key={study.id}>
          <span className="eyebrow">{study.variation || study.lichessStudyName || 'Study chapter'}</span>
          <h3>{study.name}</h3>
          <p>{study.moves?.length || 0} moves saved locally for spaced recall.</p>
          <div className="button-row">
            <button type="button" className="secondary compact" onClick={() => onNavigate('openings')}>Study in Opening Trainer →</button>
          </div>
        </article>)}
      </div>
    </section>}
  </div>;
}
