'use strict';

// Time-control normalization shared by ingestion, analytics, and the UI.
//
// Buckets follow the Lichess convention (bullet < 3 min, blitz < 8 min,
// rapid < 25 min, classical at or above 25 min) estimated over 40 moves. This
// is an OCC reporting convention, not a claim about how any site labelled a
// particular game; the raw TimeControl header is always preserved alongside it.
// A daily/correspondence control (seconds-per-move at or above one day) is kept
// in its own bucket so it can never be mixed into "rapid".

const ESTIMATED_MOVES = 40;
const CORRESPONDENCE_SECONDS = 86400;

function classifySeconds(estimatedSeconds) {
  const seconds = Number(estimatedSeconds);
  if (!Number.isFinite(seconds) || seconds <= 0) return 'unknown';
  if (seconds >= CORRESPONDENCE_SECONDS) return 'correspondence';
  if (seconds < 180) return 'bullet';
  if (seconds < 480) return 'blitz';
  if (seconds < 1500) return 'rapid';
  return 'classical';
}

function parseTimeControl(raw, { estimatedMoves = ESTIMATED_MOVES } = {}) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  const unknown = { raw: text || null, baseSeconds: null, incrementSeconds: null, estimatedSeconds: null, category: 'unknown' };
  if (!text || text === '-' || text === '?') return unknown;

  // Base+increment, e.g. "600+5". Values may carry a trailing space in raw PGNs.
  const simple = text.match(/^(\d+)(?:\s*\+\s*(\d+))?$/);
  if (simple) {
    const baseSeconds = Number(simple[1]);
    const incrementSeconds = Number(simple[2] || 0);
    if (!Number.isFinite(baseSeconds) || baseSeconds <= 0) return unknown;
    const estimatedSeconds = baseSeconds + incrementSeconds * estimatedMoves;
    return { raw: text, baseSeconds, incrementSeconds, estimatedSeconds, category: classifySeconds(estimatedSeconds) };
  }

  // Moves-per-period, e.g. chess.com daily "1/86400" (one move per day).
  const perMove = text.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (perMove) {
    const movesPerPeriod = Number(perMove[1]);
    const periodSeconds = Number(perMove[2]);
    if (!Number.isFinite(movesPerPeriod) || movesPerPeriod <= 0 || !Number.isFinite(periodSeconds) || periodSeconds <= 0) {
      return unknown;
    }
    const estimatedSeconds = periodSeconds / movesPerPeriod;
    return {
      raw: text,
      baseSeconds: Math.round(estimatedSeconds),
      incrementSeconds: 0,
      estimatedSeconds,
      category: classifySeconds(estimatedSeconds)
    };
  }

  // Anything else (FIDE "40/7200:1800", sudden death with annotations) stays
  // unknown rather than being coerced into a bucket. Analytics reports it as
  // unclassified and never guesses.
  return unknown;
}

module.exports = {
  CORRESPONDENCE_SECONDS,
  ESTIMATED_MOVES,
  classifySeconds,
  parseTimeControl
};
