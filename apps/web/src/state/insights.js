import { trainingCandidates } from './training.js';
import { readImportedOpenings } from './openings.js';
import { openingDrillsFromLibrary } from './openingDrills.js';
import { dateKey } from '../utils/dates.js';

// Shared derivations for the daily plan, the DNA report and the dashboard.
// These were inline in the pages; keeping them here means the dashboard and the
// detail pages cannot drift apart, and the arithmetic is testable.

const CRITICAL = ['blunder', 'mistake', 'miss'];
const DAILY_TASK_IDS = ['tactics', 'review', 'opening', 'shield'];

function eventDateKey(value) {
  const timestamp = Number(value);
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '';
  return dateKey(new Date(timestamp));
}

// Completion is evidence, not a checklist. The daily plan reads the same
// local records the feature pages already write: saved reviews, correct
// puzzle/shield/blunder-fix solves, and opening recall/drill cards.
// `progress.daily` is legacy manual state and is deliberately ignored.
export function dailyTaskEvidence({ library = [], progress = {}, openingProgress = {}, openingDrillProgress = {}, today = new Date() } = {}) {
  const day = dateKey(today);
  const reviews = (Array.isArray(library) ? library : []).filter((item) => eventDateKey(item?.id) === day);
  const solves = (Array.isArray(progress.solveTimes) ? progress.solveTimes : []).filter((item) => eventDateKey(item?.at) === day);
  const studyOpenings = Object.values(openingProgress && typeof openingProgress === 'object' ? openingProgress : {})
    .filter((card) => eventDateKey(card?.lastReviewed) === day);
  const drillOpenings = Object.values(openingDrillProgress && typeof openingDrillProgress === 'object' ? openingDrillProgress : {})
    .filter((card) => eventDateKey(card?.lastReviewed) === day);
  const openings = [...studyOpenings, ...drillOpenings];
  const tacticsSolves = solves.filter((item) => item.mode === 'puzzles' || item.mode === 'woodpecker');
  const shieldSolves = solves.filter((item) => item.mode === 'shield' || item.mode === 'training');
  const counts = { tactics: tacticsSolves.length, review: reviews.length, opening: openings.length, shield: shieldSolves.length };
  const completed = Object.fromEntries(DAILY_TASK_IDS.map((id) => [id, counts[id] > 0]));
  const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
  const details = {
    tactics: tacticsSolves.length ? `${plural(tacticsSolves.length, 'correct puzzle')} today` : 'Solve a correct tactics or Woodpecker puzzle today.',
    review: reviews.length ? `${plural(reviews.length, 'game review')} saved today` : 'Analyze and save a game today.',
    opening: openings.length ? `${plural(openings.length, 'opening recall move')} practiced today` : 'Practice an opening move or personal opening drill today.',
    shield: shieldSolves.length ? `${plural(shieldSolves.length, 'correct shield puzzle')} today` : 'Solve a blunder-shield or blunder-fix position correctly today.'
  };
  return { day, counts, completed, completedIds: DAILY_TASK_IDS.filter((id) => completed[id]), details };
}

export function activityDateKeys({ library = [], progress = {}, openingProgress = {}, openingDrillProgress = {} } = {}) {
  const dates = new Set();
  for (const item of Array.isArray(library) ? library : []) {
    const key = eventDateKey(item?.id);
    if (key) dates.add(key);
  }
  for (const item of Array.isArray(progress.solveTimes) ? progress.solveTimes : []) {
    const key = eventDateKey(item?.at);
    if (key) dates.add(key);
  }
  for (const card of Object.values(openingProgress && typeof openingProgress === 'object' ? openingProgress : {})) {
    const key = eventDateKey(card?.lastReviewed);
    if (key) dates.add(key);
  }
  for (const card of Object.values(openingDrillProgress && typeof openingDrillProgress === 'object' ? openingDrillProgress : {})) {
    const key = eventDateKey(card?.lastReviewed);
    if (key) dates.add(key);
  }
  return dates;
}

export function activityStreak({ library = [], progress = {}, openingProgress = {}, openingDrillProgress = {}, today = new Date() } = {}) {
  const dates = activityDateKeys({ library, progress, openingProgress, openingDrillProgress });
  const cursor = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (!dates.has(dateKey(cursor))) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  while (streak < 365 && dates.has(dateKey(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

function findRecentLoss(library = []) {
  for (const item of Array.isArray(library) ? library : []) {
    const headers = item?.review?.headers || {};
    const username = String(item?.username || '').trim().toLowerCase();
    const white = String(headers.White || '').trim();
    const black = String(headers.Black || '').trim();
    const result = String(headers.Result || '').trim();
    const isWhite = username && white.toLowerCase() === username;
    const isBlack = username && black.toLowerCase() === username;
    if ((isWhite && result === '0-1') || (isBlack && result === '1-0')) {
      return {
        item,
        opponent: isWhite ? (black || 'your opponent') : (white || 'your opponent')
      };
    }
  }
  return null;
}

export function buildDailyPlan(library = []) {
  const candidates = trainingCandidates(library, 'critical', { playerOnly: true });
  const latest = library[0];
  const recentLoss = findRecentLoss(library);
  const lichessOpening = readImportedOpenings()[0];
  const openingDrill = openingDrillsFromLibrary(library)[0];
  const featured = [...candidates].sort((a, b) => Number(b.classification?.winDrop || 0) - Number(a.classification?.winDrop || 0))[0];
  const reviewTarget = recentLoss?.item || latest;
  return {
    latest,
    recentLoss,
    featured,
    lichessOpening,
    openingDrill,
    tasks: [
      {
        id: 'review',
        category: 'Review',
        title: recentLoss ? 'Review the loss' : 'Review a recent game',
        minutes: 6,
        description: recentLoss
          ? `You lost to ${recentLoss.opponent}. See where the game turned.`
          : latest
            ? `Revisit the critical turns in ${latest.title || 'your latest saved game'}.`
            : 'Import and analyze a game to start your personal daily plan.',
        source: reviewTarget?.title,
        gameItem: reviewTarget || null,
        section: reviewTarget ? 'library' : 'review',
        available: Boolean(reviewTarget),
        action: recentLoss ? 'Review loss' : latest ? 'Open latest game' : 'Open game review'
      },
      {
        id: 'shield',
        category: 'Blunder Fix',
        title: featured ? `Fix ${featured.san} blunder` : 'Blunder Shield drill',
        minutes: 4,
        description: featured
          ? `The move that cost you in ${featured.source} is back — find the stronger continuation.`
          : 'Spot the trap between two tempting moves before you touch a piece.',
        source: featured?.source,
        section: featured ? 'training' : 'shield',
        available: true,
        action: featured ? 'Fix blunder' : 'Start Blunder Shield'
      },
      {
        id: 'opening',
        category: 'Opening',
        title: openingDrill ? `Drill ${openingDrill.playedSan} opening slip` : lichessOpening ? `Recall ${lichessOpening.name}` : 'Guided opening lesson',
        minutes: 5,
        description: openingDrill
          ? `Fix your opening slip (${openingDrill.moveNumber}${openingDrill.color === 'w' ? '.' : '...'} ${openingDrill.playedSan}) from recent games.`
          : lichessOpening
            ? 'Recall an annotated line from your opening repertoire.'
            : 'Learn one move at a time in the guided London System or Italian Game course.',
        source: openingDrill?.sources?.[0] || lichessOpening?.name || 'Built-in Opening Trainer',
        section: 'openings',
        available: true,
        action: 'Practice opening'
      },
      {
        id: 'tactics',
        category: 'Tactics',
        title: 'Woodpecker sprint',
        minutes: 6,
        description: 'Drill sharp tactical motifs until you spot forks, pins, and mates instantly.',
        section: 'woodpecker',
        available: true,
        action: 'Start tactics'
      }
    ]
  };
}

export function identifiedPlayerRecords(library = []) {
  const identifiedGames = library.flatMap((item) => {
    const username = String(item.username || '').toLowerCase();
    const headers = item.review?.headers || {};
    const playerColor = username && String(headers.White || '').toLowerCase() === username ? 'w'
      : username && String(headers.Black || '').toLowerCase() === username ? 'b' : null;
    return playerColor ? [{ item, playerColor }] : [];
  });
  const playerRecords = identifiedGames.flatMap(({ item, playerColor }) =>
    (item.review?.records || []).filter((record) => record.color === playerColor));
  return { identifiedGames, playerRecords };
}

export function dnaReport(library = [], progress = {}) {
  const { identifiedGames, playerRecords } = identifiedPlayerRecords(library);
  const critical = playerRecords.filter((record) => CRITICAL.includes(record.classification?.type));
  const criticalRate = critical.length / Math.max(1, playerRecords.length);
  const openingRecords = identifiedGames.flatMap(({ item, playerColor }) =>
    (item.review?.records || []).filter((record) => record.color === playerColor).slice(0, 5));
  const bookMoves = openingRecords.filter((record) => record.classification?.type === 'book').length;
  const advantageRecords = playerRecords.filter((record) => Number(record.classification?.beforeCp || 0) * (record.color === 'w' ? 1 : -1) > 150);
  const retainedAdvantages = advantageRecords.filter((record) => Number(record.classification?.afterCp || 0) * (record.color === 'w' ? 1 : -1) > 0).length;
  const clockGames = library.filter((item) => /\[%clk\s/i.test(item.review?.pgn || '')).length;
  const puzzleAttempts = Number(progress.attempts || 0);
  const puzzleAccuracy = puzzleAttempts ? Math.round(Number(progress.correct || 0) / puzzleAttempts * 100) : null;
  const identityNote = identifiedGames.length < library.length
    ? ` ${library.length - identifiedGames.length} game${library.length - identifiedGames.length === 1 ? '' : 's'} without a matching username were excluded from player-specific scores.`
    : '';
  // A single reviewed blunder is not a 0/100 blunder score, and one opening
  // move is not an opening repertoire. These thresholds keep a small sample
  // explicit instead of turning it into a confident-looking number.
  const minimum = { blunders: 20, openings: 5, openingGames: 3, conversion: 3, tactics: 10, clock: 1 };
  const moreGames = (target, current, games) => {
    if (current >= target) return 0;
    if (!games) return 1;
    return Math.max(1, Math.ceil((target - current) / Math.max(1, current / games)));
  };
  const blunderGamesNeeded = moreGames(minimum.blunders, playerRecords.length, identifiedGames.length);
  const openingGamesNeeded = Math.max(minimum.openingGames - identifiedGames.length, moreGames(minimum.openings, openingRecords.length, identifiedGames.length));
  const conversionGamesNeeded = moreGames(minimum.conversion, advantageRecords.length, identifiedGames.length);
  const tacticsNeeded = Math.max(0, minimum.tactics - puzzleAttempts);
  const gameCount = (count) => `${count} more game${count === 1 ? '' : 's'}`;
  const dimensions = [
    {
      id: 'clock',
      label: 'Clock',
      score: null,
      detail: clockGames ? `Clock annotations exist in ${clockGames} of ${library.length} games, but this report does not yet infer time-pressure decisions.` : 'The imported PGNs have no per-move clock data, so a clock score would be guesswork.',
      emptyHint: clockGames ? 'Clock annotations found, but time-pressure scoring is not available yet.' : 'Import 1 more game with clock annotations to score this.'
    },
    {
      id: 'blunders',
      label: 'Blunders',
      score: playerRecords.length >= minimum.blunders ? Math.max(0, Math.round(100 - criticalRate * 500)) : null,
      detail: `${critical.length} critical move${critical.length === 1 ? '' : 's'} across ${playerRecords.length} identified-player move${playerRecords.length === 1 ? '' : 's'}.${identityNote}`,
      emptyHint: `Review ${gameCount(blunderGamesNeeded)} to reach ${minimum.blunders} identified-player moves.`
    },
    {
      id: 'conversion',
      label: 'Conversion',
      score: advantageRecords.length >= minimum.conversion ? Math.round(retainedAdvantages / advantageRecords.length * 100) : null,
      detail: advantageRecords.length ? `Kept a positive evaluation after ${retainedAdvantages} of ${advantageRecords.length} moves made from an advantage greater than 1.5 pawns.` : 'No identified-player moves began with a clear engine advantage.',
      emptyHint: `Review ${gameCount(conversionGamesNeeded)} to reach ${minimum.conversion} clear advantages.`
    },
    {
      id: 'openings',
      label: 'Openings',
      score: identifiedGames.length >= minimum.openingGames && openingRecords.length >= minimum.openings ? Math.round(bookMoves / openingRecords.length * 100) : null,
      detail: `${bookMoves} of ${openingRecords.length} of your first five moves matched the local opening book.${identityNote}`,
      emptyHint: `Review ${gameCount(openingGamesNeeded)} to reach ${minimum.openingGames} games and ${minimum.openings} opening moves.`
    },
    {
      id: 'tactics',
      label: 'Tactics',
      score: puzzleAttempts >= minimum.tactics ? puzzleAccuracy : null,
      detail: puzzleAttempts ? `${progress.correct || 0} correct attempts out of ${puzzleAttempts} across all training puzzle modes.` : 'Solve training puzzles to establish a tactics baseline.',
      emptyHint: `Solve ${tacticsNeeded} more puzzle${tacticsNeeded === 1 ? '' : 's'} to reach ${minimum.tactics} attempts.`
    }
  ].sort((a, b) => (a.score === null ? 101 : a.score) - (b.score === null ? 101 : b.score));
  return { games: library.length, identifiedGames: identifiedGames.length, dimensions };
}

