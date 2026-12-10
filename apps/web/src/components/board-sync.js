import { Chess } from 'chess.js';

export function positionPart(fen) {
  return String(fen || '').trim().split(/\s+/)[0] || '';
}

export function countFenPieces(fen) {
  const placement = positionPart(fen);
  let count = 0;
  for (let i = 0; i < placement.length; i += 1) {
    const ch = placement[i];
    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')) {
      count += 1;
    }
  }
  return count;
}

export function isSpecialChessMove(move) {
  if (!move) return false;
  const flags = String(move.flags || '');
  return Boolean(
    move.promotion
    || flags.includes('k')
    || flags.includes('q')
    || flags.includes('e')
    || flags.includes('p')
  );
}

export function reachesInOneMove(sourceFen, targetFen) {
  const target = positionPart(targetFen);
  if (!target) return false;
  try {
    const chess = new Chess(sourceFen);
    for (const move of chess.moves({ verbose: true })) {
      chess.move(move);
      const reached = positionPart(chess.fen()) === target;
      chess.undo();
      if (reached) return true;
    }
  } catch (_error) {
    return false;
  }
  return false;
}

export function isSingleMoveStep(fromFen, toFen) {
  if (!fromFen || !toFen) return false;
  return reachesInOneMove(fromFen, toFen) || reachesInOneMove(toFen, fromFen);
}

export function shouldAnimatePositionChange({ prevFen, nextFen, timelineChanged = false, reduceMotion = false } = {}) {
  if (reduceMotion) return false;
  if (!prevFen || !nextFen) return false;
  if (positionPart(prevFen) === positionPart(nextFen)) return false;
  return Boolean(timelineChanged || isSingleMoveStep(prevFen, nextFen));
}

/**
 * Guarded resize predicate for cm-chessboard:
 * - Never resize to 0px (prevents scalingY=0 piece disappearance on hidden/transitioning tabs).
 * - Ignore tiny <2px sub-pixel/scrollbar jitter (prevents unnecessary full board redraws).
 */
export function shouldResizeBoard({ prevWidth = 0, nextWidth = 0, threshold = 2 } = {}) {
  const next = Math.round(Number(nextWidth) || 0);
  const prev = Math.round(Number(prevWidth) || 0);
  if (next <= 0) return false;
  if (prev <= 0) return true;
  return Math.abs(next - prev) >= threshold;
}

/**
 * Pure fingerprint for cm-chessboard marker overlays so unchanged renders
 * skip tearing down and recreating SVG marker nodes.
 */
export function buildMarkerOverlayKey({
  chess,
  selectedSquare = null,
  legalDestinations = null,
  lastMoveSquares = null,
  checkedKingSquare = null,
  reviewFeedback = null
} = {}) {
  const last = Array.isArray(lastMoveSquares) && lastMoveSquares.length ? lastMoveSquares.join(',') : '';
  let legal = '';
  if (legalDestinations) {
    const entries = [];
    for (const sq of legalDestinations) {
      entries.push(`${sq}:${chess?.get?.(sq) ? 'c' : 'm'}`);
    }
    if (entries.length) {
      entries.sort();
      legal = entries.join(',');
    }
  }
  const feedback = reviewFeedback
    ? `${reviewFeedback.type || ''}:${reviewFeedback.from || ''}-${reviewFeedback.to || ''}`
    : '';
  return `${selectedSquare || ''}|${last}|${checkedKingSquare || ''}|${legal}|${feedback}`;
}

