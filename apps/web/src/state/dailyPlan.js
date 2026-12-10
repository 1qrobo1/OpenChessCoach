import { trainingCandidates } from './training.js';
import { dateKey } from '../utils/dates.js';

// Data-driven Daily plan: today's tasks are suggested from the user's saved
// reviews and training results — Opening Trainer work that is due, recent
// blunders to retry, and a conversion drill where wins slipped — each with a
// time estimate. Everything is computed locally; nothing leaves the browser.

const CRITICAL_TYPES = ['blunder', 'mistake', 'miss'];

export const RECENT_RETRY_GAME_WINDOW = 5;
export const RECENT_RETRY_LIMIT = 10;

function storedBestMoveUci(record) {
  return record?.classification?.bestMoveUci || record?.bestMoveUci || record?.engineBefore?.bestMoveUci || '';
}

function newestGamesFirst(library) {
  return [...(Array.isArray(library) ? library : [])]
    .filter((item) => Array.isArray(item?.review?.records))
    .sort((a, b) => Number(b.id || 0) - Number(a.id || 0));
}

// Distinct retryable critical positions from the most recent saved games
// (newest first). A position counts once even if it recurred; records with
// no stored engine best move cannot be retried and are skipped.
export function recentRetryTargets(library, { gameWindow = RECENT_RETRY_GAME_WINDOW, limit = RECENT_RETRY_LIMIT } = {}) {
  const byPosition = new Map();
  for (const item of newestGamesFirst(library).slice(0, gameWindow)) {
    for (const record of item.review.records) {
      if (byPosition.size >= limit) return [...byPosition.values()];
      if (!CRITICAL_TYPES.includes(record?.classification?.type)) continue;
      if (!storedBestMoveUci(record)) continue;
      if (!byPosition.has(record.prevFen)) {
        byPosition.set(record.prevFen, { position: record.prevFen, san: record.san, type: record.classification.type, source: item.title });
      }
    }
  }
  return [...byPosition.values()];
}

// Due Lichess-study cards of the Opening Trainer's study side (the same
// lichessStudyId-guarded shape the Openings page reviews).
export function dueStudyCards(openingProgress, now = Date.now()) {
  const progress = openingProgress && typeof openingProgress === 'object' ? openingProgress : {};
  return Object.values(progress).filter((card) =>
    card?.lichessStudyId && Number(card?.dueAt) <= now && Array.isArray(card?.moves) && Number.isInteger(card?.ply));
}

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

// Builds today's task list. Availability and counts come only from the
// passed data; each available task carries a minute estimate.
export function buildDailyPlan({ library, drills = {}, study = {} } = {}) {
  const games = Array.isArray(library) ? library : [];
  const latest = newestGamesFirst(games)[0];
  const retryTargets = recentRetryTargets(games);
  const conversionTargets = trainingCandidates(games, 'conversion');
  const drillDue = Number(drills.dueCount || 0);
  const drillFresh = Number(drills.freshCount || 0);
  const studyDue = Number(study.dueCount || 0);
  const studyLines = Number(study.lineCount || 0);

  const opening = drillDue + drillFresh > 0
    ? {
        id: 'opening',
        eyebrow: 'Openings',
        title: 'Opening drills',
        description: drillDue > 0
          ? `Clear ${plural(drillDue, 'due opening drill')}${drillFresh ? ` and train ${plural(drillFresh, 'new one')}` : ''}.`
          : `Train ${plural(drillFresh, 'opening drill')} built from your reviewed opening mistakes.`,
        source: 'From your saved reviews',
        minutes: Math.min((drillDue + drillFresh) * 2, 10),
        section: 'openings',
        available: true
      }
    : studyDue > 0
      ? {
          id: 'opening',
          eyebrow: 'Openings',
          title: 'Opening review',
          description: `Recall ${plural(studyDue, 'due study move')} from your imported repertoire.`,
          source: study.firstName || undefined,
          minutes: Math.min(studyDue, 10),
          section: 'openings',
          available: true
        }
      : studyLines > 0
        ? {
            id: 'opening',
            eyebrow: 'Openings',
            title: 'Opening lesson',
            description: 'Recall an annotated line from your Lichess study.',
            source: study.firstName || undefined,
            minutes: 5,
            section: 'openings',
            available: true
          }
        : {
            id: 'opening',
            eyebrow: 'Openings',
            title: 'Opening drills',
            description: 'Review or import games first — the first opening mistake in each game becomes a drill.',
            minutes: null,
            section: 'openings',
            available: false
          };

  return [
    {
      id: 'tactics',
      eyebrow: 'Tactics',
      title: 'One-move tactics',
      description: 'Solve a fresh tactics position from a public Lichess game.',
      source: 'Lichess public puzzles',
      minutes: 5,
      section: 'puzzles',
      available: true
    },
    {
      id: 'review',
      eyebrow: 'Review',
      title: 'Review a recent game',
      description: latest ? 'Revisit the decisions in your latest saved game.' : 'Import and analyze a game to start your personal plan.',
      source: latest?.title,
      minutes: latest ? 10 : null,
      section: latest ? 'library' : 'review',
      available: Boolean(latest)
    },
    opening,
    {
      id: 'blunders',
      eyebrow: 'Blunders',
      title: 'Retry recent blunders',
      description: retryTargets.length
        ? `Replay ${plural(retryTargets.length, 'critical position')} from your recent games and find the engine's move.`
        : 'Critical positions from your saved reviews will appear here after review.',
      source: retryTargets[0]?.source,
      minutes: retryTargets.length ? Math.min(retryTargets.length, 5) * 2 : null,
      section: 'training',
      available: retryTargets.length > 0
    },
    {
      id: 'conversion',
      eyebrow: 'Conversion',
      title: 'Convert winning positions',
      description: conversionTargets.length
        ? `Hold the advantage in ${plural(conversionTargets.length, 'position')} where a win slipped.`
        : 'Positions where an advantage slipped will appear here after review.',
      source: conversionTargets[0]?.source,
      minutes: conversionTargets.length ? Math.min(conversionTargets.length, 5) * 2 : null,
      section: 'conversion',
      available: conversionTargets.length > 0
    }
  ];
}

// Consecutive days (ending today, or yesterday if today has nothing yet)
// with at least one completed task, computed locally from the persisted
// daily completion timestamps. Capped at a year.
export function currentStreak(daily, now = new Date()) {
  const map = daily && typeof daily === 'object' ? daily : {};
  const activeDay = (date) => (map[dateKey(date)] || []).length > 0;
  let streak = 0;
  const cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (!activeDay(cursor)) cursor.setDate(cursor.getDate() - 1);
  while (streak < 365 && activeDay(cursor)) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}
