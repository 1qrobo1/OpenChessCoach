import { sanForUci } from '../utils/chess.js';

// Opening drills are built from the user's own saved reviews: for every
// review, the FIRST move inside the opening phase that the classifier marked
// inaccuracy, mistake, miss, or blunder becomes one drill (the position before
// that move). Drills are grouped by position, so a position that cost the
// player in several games surfaces first. Answers are checked against the
// engine best move already stored in the review — no new engine calls — and
// reviews without a stored best move are skipped.

// The opening phase is the first ten plies (five moves each side), matching
// the book-phase convention in chess-core (CLASSIFICATION_THRESHOLDS.bookMaxPly).
export const OPENING_PHASE_MAX_PLY = 10;
export const DRILL_CLASSIFICATION_TYPES = ['inaccuracy', 'mistake', 'miss', 'blunder'];

// Simple Leitner boxes. Box 0 comes back in minutes; every correct answer
// promotes the drill one box; a wrong answer resets it to box 0. All state is
// local: one localStorage key, no cloud, no analytics.
export const OPENING_DRILL_PROGRESS_KEY = 'openchesscoach.openingDrillProgress';
export const DRILL_MAX_BOX = 5;
export const DRILL_BOX_INTERVALS_MS = Object.freeze([
  10 * 60 * 1000, // box 0: 10 minutes
  24 * 60 * 60 * 1000, // box 1: 1 day
  3 * 24 * 60 * 60 * 1000, // box 2: 3 days
  7 * 24 * 60 * 60 * 1000, // box 3: 1 week
  14 * 24 * 60 * 60 * 1000, // box 4: 2 weeks
  30 * 24 * 60 * 60 * 1000 // box 5: 1 month
]);

function storedBestMoveUci(record) {
  return record?.classification?.bestMoveUci || record?.bestMoveUci || record?.engineBefore?.bestMoveUci || '';
}

// The first opening-phase error of one review, or null when the opening was
// clean (or the record carries no stored engine best move).
export function firstOpeningError(records) {
  return (Array.isArray(records) ? records : []).find((record) =>
    Number(record?.ply) < OPENING_PHASE_MAX_PLY
    && DRILL_CLASSIFICATION_TYPES.includes(record?.classification?.type)
    && Boolean(storedBestMoveUci(record))) || null;
}

// Builds the grouped drill list from a saved-review library. One drill per
// position; repeated mistakes (same position in several games) sort first.
export function openingDrillsFromLibrary(library) {
  const byPosition = new Map();
  for (const item of Array.isArray(library) ? library : []) {
    const record = firstOpeningError(item?.review?.records);
    if (!record) continue;
    const bestUci = storedBestMoveUci(record);
    const existing = byPosition.get(record.prevFen);
    if (existing) {
      existing.occurrences += 1;
      if (!existing.sources.includes(item.title)) existing.sources.push(item.title);
      continue;
    }
    byPosition.set(record.prevFen, {
      drillKey: record.prevFen,
      prevFen: record.prevFen,
      color: record.color,
      moveNumber: record.moveNumber,
      playedSan: record.san,
      playedUci: record.uci,
      bestUci,
      bestSan: sanForUci(record.prevFen, bestUci) || bestUci,
      classificationType: record.classification.type,
      winDrop: Number(record.classification?.winDrop || 0),
      occurrences: 1,
      sources: [item.title]
    });
  }
  return [...byPosition.values()].sort((a, b) =>
    b.occurrences - a.occurrences
    || b.winDrop - a.winDrop
    || a.drillKey.localeCompare(b.drillKey));
}

// An answer is correct when it matches the stored engine best move (UCI, or
// the SAN rendering of it for review records that only carry SAN).
export function isDrillMoveCorrect(drill, move) {
  if (!drill || !move) return false;
  return move.lan === drill.bestUci || (drill.bestSan && move.san === drill.bestSan);
}

export function readOpeningDrillProgress() {
  try {
    const stored = JSON.parse(localStorage.getItem(OPENING_DRILL_PROGRESS_KEY) || '{}');
    return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
  } catch (_error) {
    return {};
  }
}

export function saveOpeningDrillProgress(progress) {
  try { localStorage.setItem(OPENING_DRILL_PROGRESS_KEY, JSON.stringify(progress)); }
  catch (_error) { /* The active drill session stays usable if storage is unavailable. */ }
}

function clampBox(box) {
  const value = Number(box);
  return Number.isInteger(value) && value >= 0 ? Math.min(value, DRILL_MAX_BOX) : 0;
}

// Leitner step: correct promotes one box (capped), wrong resets to box 0.
export function nextDrillBox(box, correct) {
  const current = clampBox(box);
  return correct ? Math.min(current + 1, DRILL_MAX_BOX) : 0;
}

export function drillDueAt(box, now = Date.now()) {
  return now + DRILL_BOX_INTERVALS_MS[clampBox(box)];
}

// Records one answered drill and returns the next progress map.
export function recordDrillResult(progress, drillKey, correct, now = Date.now()) {
  const previous = progress?.[drillKey] || {};
  const box = nextDrillBox(previous.box, correct);
  return {
    ...progress,
    [drillKey]: {
      box,
      dueAt: drillDueAt(box, now),
      attempts: Number(previous.attempts || 0) + 1,
      correct: Number(previous.correct || 0) + (correct ? 1 : 0),
      lastOutcome: correct ? 'correct' : 'incorrect',
      lastReviewed: now
    }
  };
}

// Session ordering: drills that are due now (oldest dueAt first), then
// never-attempted drills (repeated mistakes first), then a summary of what
// is scheduled for later.
export function drillQueue(drills, progress, now = Date.now()) {
  const due = [];
  const fresh = [];
  const scheduled = [];
  for (const drill of Array.isArray(drills) ? drills : []) {
    const entry = progress?.[drill.drillKey];
    if (!entry || !Number.isFinite(Number(entry.dueAt))) fresh.push(drill);
    else if (Number(entry.dueAt) <= now) due.push({ drill, dueAt: Number(entry.dueAt) });
    else scheduled.push({ drill, dueAt: Number(entry.dueAt) });
  }
  due.sort((a, b) => a.dueAt - b.dueAt);
  scheduled.sort((a, b) => a.dueAt - b.dueAt);
  return {
    queue: [...due.map((entry) => entry.drill), ...fresh],
    dueCount: due.length,
    freshCount: fresh.length,
    scheduledCount: scheduled.length,
    nextDueAt: scheduled.length ? scheduled[0].dueAt : null
  };
}
