import { useEffect, useMemo, useState } from 'react';
import { BookOpen } from 'lucide-react';
import { Board } from './Board.jsx';
import { EmptyState } from './shared.jsx';
import {
  DRILL_BOX_INTERVALS_MS, drillQueue, isDrillMoveCorrect, openingDrillsFromLibrary,
  readOpeningDrillProgress, recordDrillResult, saveOpeningDrillProgress
} from '../state/openingDrills.js';

// Opening drills from the user's own saved reviews: the first opening-phase
// mistake of every reviewed game, grouped by position (repeated mistakes
// first), answered against the engine best move already stored in the review.
// Scheduling is a local Leitner ladder — no engine calls, no cloud.

function nextReviewLabel(box) {
  const ms = DRILL_BOX_INTERVALS_MS[Math.min(Math.max(Number(box) || 0, 0), DRILL_BOX_INTERVALS_MS.length - 1)];
  const minutes = Math.round(ms / (60 * 1000));
  if (minutes < 60) return `${Math.max(1, minutes)} minute${minutes === 1 ? '' : 's'}`;
  const hours = ms / (60 * 60 * 1000);
  if (hours < 24) return `${Math.max(1, Math.round(hours))} hour${Math.round(hours) === 1 ? '' : 's'}`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? '' : 's'}`;
}

function DrillExplanation({ drill }) {
  return <div className="puzzle-hint" data-testid="opening-drill-explanation">
    <strong>{drill.moveNumber}{drill.color === 'w' ? '.' : '...'} {drill.playedSan}</strong> was recorded as a {drill.classificationType}
    {' '}(-{Number(drill.winDrop).toFixed(1)}% win chance) in {drill.sources[0]}.
    {drill.occurrences > 1 ? ` The same position cost you in ${drill.occurrences} of your games.` : ''}
    {' '}The engine's best move is <strong>{drill.bestSan}</strong>.
  </div>;
}

export function OpeningDrillsPanel({ library, onDailyComplete, onOpenReview }) {
  const drills = useMemo(() => openingDrillsFromLibrary(library), [library]);
  const [progress, setProgress] = useState(readOpeningDrillProgress);
  useEffect(() => { saveOpeningDrillProgress(progress); }, [progress]);
  const session = useMemo(() => drillQueue(drills, progress), [drills, progress]);
  const [queue, setQueue] = useState([]);
  const [index, setIndex] = useState(0);
  const [feedback, setFeedback] = useState('');
  const [firstTry, setFirstTry] = useState(true);
  const [boardRevision, setBoardRevision] = useState(0);
  const active = index < queue.length;
  const current = active ? queue[index] : null;
  const entry = current ? progress[current.drillKey] : null;

  const startDrills = () => {
    if (!session.queue.length) return;
    setQueue(session.queue);
    setIndex(0);
    setFeedback('');
    setFirstTry(true);
    setBoardRevision((revision) => revision + 1);
  };

  const resolveDrill = (drill, correct) => {
    setProgress((currentProgress) => recordDrillResult(currentProgress, drill.drillKey, correct));
    if (correct && firstTry) onDailyComplete?.();
  };

  const answerDrill = (move) => {
    if (!current || feedback) return;
    if (isDrillMoveCorrect(current, move)) {
      resolveDrill(current, firstTry);
      setFeedback(firstTry ? 'correct' : 'retry-correct');
      return;
    }
    setFirstTry(false);
    setFeedback('wrong');
    setBoardRevision((revision) => revision + 1);
  };

  const revealDrill = () => {
    if (!current) return;
    resolveDrill(current, false);
    setFeedback('revealed');
  };

  const nextDrill = () => {
    setFeedback('');
    setFirstTry(true);
    setBoardRevision((revision) => revision + 1);
    setIndex((value) => value + 1);
  };

  return <section className="panel opening-drills" data-testid="opening-drills-panel" aria-label="Opening drills from your games">
    <div className="puzzle-session-head">
      <div>
        <span className="eyebrow">From your saved reviews · stays in this browser</span>
        <h3>Opening drills</h3>
      </div>
      <BookOpen size={22} />
    </div>
    {drills.length === 0 ? <EmptyState
      description="No opening drills yet. Review or import games first — the first mistake in each game's opening becomes a drill here, checked against the engine move stored in the review."
      action={onOpenReview && <button className="primary compact" onClick={onOpenReview}>Open Game Review</button>}
    /> : current ? <div className="puzzle-content">
      <div className="training-board">
        <Board
          fen={current.prevFen}
          resetKey={`${current.drillKey}-${index}-${boardRevision}`}
          orientation={current.color === 'b' ? 'b' : 'w'}
          bestMove={feedback === 'correct' || feedback === 'retry-correct' || feedback === 'revealed' ? current.bestUci : null}
          onMove={feedback ? undefined : answerDrill}
        />
      </div>
      <aside className="puzzle-coach">
        <span className="eyebrow">{current.color === 'w' ? 'White' : 'Black'} to move · drill {index + 1} of {queue.length}</span>
        <p data-testid="opening-drill-feedback">
          {feedback === 'correct' ? 'Correct on the first try. '
            : feedback === 'retry-correct' ? 'Found it after another try. '
            : feedback === 'revealed' ? 'Here is the move to make. '
            : `Play the engine's move for ${current.color === 'w' ? 'White' : 'Black'}. `}
          {feedback && feedback !== 'wrong' ? `Next review in about ${nextReviewLabel(entry?.box)}.` : ''}
        </p>
        {feedback && feedback !== 'wrong' && <DrillExplanation drill={current} />}
        {feedback === 'wrong' && <div className="button-row">
          <button className="secondary compact" onClick={() => { setFeedback(''); setBoardRevision((revision) => revision + 1); }}>Try again</button>
          <button className="ghost compact" onClick={revealDrill}>Show the move</button>
        </div>}
        {feedback && feedback !== 'wrong' && <div className="button-row">
          <button className="primary compact" data-testid="opening-drill-next" onClick={nextDrill}>{index + 1 < queue.length ? 'Next drill' : 'Finish drills'}</button>
        </div>}
      </aside>
    </div> : <div className="opening-drills-summary" data-testid="opening-drills-summary">
      <div className="daily-stats">
        <div><strong>{session.dueCount}</strong><span>due now</span></div>
        <div><strong>{session.freshCount}</strong><span>new positions</span></div>
        <div><strong>{session.scheduledCount}</strong><span>scheduled ahead</span></div>
      </div>
      <p>{session.nextDueAt ? `Next review ${new Date(session.nextDueAt).toLocaleString()}.` : 'Answer a drill to schedule its first review.'} Correct answers space a position out; misses bring it back in minutes.</p>
      <button className="primary compact" data-testid="opening-drill-start" disabled={!session.queue.length} onClick={startDrills}>
        {session.dueCount ? `Review ${Math.min(session.dueCount + session.freshCount, session.queue.length)} drill${session.queue.length === 1 ? '' : 's'}` : session.freshCount ? `Start ${session.freshCount} new drill${session.freshCount === 1 ? '' : 's'}` : 'All drills scheduled'}
      </button>
    </div>}
    {queue.length > 0 && !active && <div className="success" data-testid="opening-drill-session-complete">Drill session complete. Your next reviews are scheduled.</div>}
  </section>;
}
