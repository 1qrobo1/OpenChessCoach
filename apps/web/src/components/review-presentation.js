import { OPENING_BOOK } from '@openchesscoach/core';

// Classification presentation: the accessible label plus the standard chess
// notation kept for data consumers/tests. The UI draws that notation as vector
// marks (see MoveQualityIcon.jsx), so nothing depends on the user's font having
// chess annotation glyphs.
export const MOVE_QUALITY_PRESENTATION = {
  brilliant: { label: 'Brilliant', notation: '!!' },
  great: { label: 'Great', notation: '!' },
  'only-move': { label: 'Only move', notation: '→' },
  best: { label: 'Best', notation: '★' },
  excellent: { label: 'Excellent', notation: '✓' },
  good: { label: 'Good', notation: '✓' },
  book: { label: 'Book', notation: 'B' },
  inaccuracy: { label: 'Inaccuracy', notation: '?!' },
  mistake: { label: 'Mistake', notation: '?' },
  miss: { label: 'Miss', notation: '✗' },
  blunder: { label: 'Blunder', notation: '??' }
};

// Only these classifications show the engine's best-move arrow on the board;
// good moves and the start position show none.
export const BEST_MOVE_ARROW_TYPES = new Set(['inaccuracy', 'mistake', 'miss', 'blunder']);
// The classifications that count as key moments and the moves the retry
// practice queue accepts.
export const KEY_MOMENT_TYPES = new Set(['brilliant', 'great', 'mistake', 'miss', 'blunder']);
export const RETRYABLE_TYPES = new Set(['blunder', 'mistake', 'miss']);
// The move list and key-moment cards only mark these; good moves stay clean.
export const NOTABLE_BADGE_TYPES = new Set(['brilliant', 'great', 'only-move', 'inaccuracy', 'mistake', 'miss', 'blunder']);

// Shared White-oriented evaluation label ("+1.4" / "M3" / "-M2"; display
// caps at ±10 pawns). Returns null when there is no engine data — callers
// must not pretend the evaluation is 0.0.
export function describeEvaluation(evaluation) {
  const rawCp = Number(evaluation?.rawCp);
  if (!Number.isFinite(rawCp)) return null;
  // Mate distance: prefer the numeric mate field; fall back to the score
  // string ("#M3"), both White-oriented.
  const scoreMate = String(evaluation?.score || '').match(/^#?M(-?\d+)/);
  const mate = evaluation?.mate !== undefined && evaluation?.mate !== null
    ? Number(evaluation.mate)
    : scoreMate ? Number(scoreMate[1]) : null;
  if (Math.abs(rawCp) >= 9900) {
    const whiteWins = rawCp > 0;
    const distance = mate !== null && Number.isFinite(mate) ? Math.abs(mate) : null;
    return {
      label: `${whiteWins ? '' : '-'}M${distance ?? ''}`,
      aria: whiteWins
        ? `White has a forced mate${distance ? ` in ${distance}` : ''}`
        : `Black has a forced mate${distance ? ` in ${distance}` : ''}`
    };
  }
  const display = Math.max(-10, Math.min(10, rawCp / 100));
  const label = `${display > 0 ? '+' : ''}${display.toFixed(1)}`;
  return {
    label,
    aria: Math.abs(display) < 0.05 ? 'equal position' : `${label} from White's perspective`
  };
}

// The analysis screen reads every evaluation from the reviewer's side: the
// value is negated for Black and the accessible text names that perspective.
export function describeEvaluationFor(evaluation, perspective = 'w') {
  if (perspective !== 'b') return describeEvaluation(evaluation);
  const rawCp = Number(evaluation?.rawCp);
  if (!Number.isFinite(rawCp)) return null;
  const described = describeEvaluation({
    ...evaluation,
    rawCp: -rawCp,
    mate: Number.isFinite(Number(evaluation?.mate)) ? -Number(evaluation.mate) : evaluation?.mate
  });
  if (!described) return null;
  return {
    label: described.label,
    aria: `${described.label} from Black's perspective`
  };
}

// THE central mapping for the coach line. `record` is the selected review
// record (null at the start position); `openingName` for book moves.
export function coachBubbleLine(record, openingName) {
  if (!record) return 'Welcome to your game review. Step through the moves and I will flag the moments that mattered.';
  const san = record.san || 'The move';
  const type = record.classification?.type;
  const predicates = {
    brilliant: 'is brilliant',
    great: 'is a great move',
    'only-move': 'is the only move',
    best: 'is best',
    excellent: 'is excellent',
    good: 'is good',
    book: 'is book',
    inaccuracy: 'is an inaccuracy',
    mistake: 'is a mistake',
    miss: 'is a miss',
    blunder: 'is a blunder'
  };
  if (type === 'book') return openingName ? `${san} is book — ${openingName}` : `${san} is book`;
  return predicates[type] ? `${san} ${predicates[type]}` : `${san} was played`;
}

// Opening names for book moves come only from the local opening data already
// in the repo (chess-core's OPENING_BOOK — the same lines isBookMove matches).
// The longest line the game has FULLY played wins; games that never complete
// a known line get no name.
export function bookOpeningName(records, index) {
  const normalizeSan = (san) => String(san || '').replace(/[+#?!]+/g, '').trim();
  const played = records.slice(0, index + 1).map((record) => normalizeSan(record.san));
  let best = null;
  for (const entry of OPENING_BOOK) {
    const line = String(entry[1] || '').split(/\s+/).filter(Boolean);
    if (line.length && line.length <= played.length && line.every((move, moveIndex) => move === played[moveIndex])) {
      if (!best || line.length > best.line.length) best = { line, entry };
    }
  }
  return best ? (best.entry[2] || best.entry[0] || null) : null;
}
