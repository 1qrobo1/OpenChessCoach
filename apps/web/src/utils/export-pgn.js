import core from '@openchesscoach/core';
import { sanForUci } from './chess.js';
import { generateCoachFeedback } from './coach-feedback.js';

const { toAnnotatedPgn } = core;

const CLASSIFICATION_LABELS = Object.freeze({
  brilliant: 'Brilliant',
  great: 'Great',
  'only-move': 'Only move',
  best: 'Best',
  excellent: 'Excellent',
  good: 'Good',
  book: 'Book',
  inaccuracy: 'Inaccuracy',
  mistake: 'Mistake',
  miss: 'Miss',
  blunder: 'Blunder'
});

function formatEvalShort(record) {
  const engine = record?.engineAfter;
  const score = typeof engine?.score === 'string' ? engine.score.trim() : '';
  if (score) return score;
  const rawCp = Number(engine?.rawCp ?? record?.classification?.afterCp);
  if (!Number.isFinite(rawCp)) return '';
  if (Math.abs(rawCp) >= 9900) return rawCp > 0 ? '+M' : '-M';
  const pawns = rawCp / 100;
  return `${pawns >= 0 ? '+' : ''}${pawns.toFixed(2)}`;
}

function resolveBestSan(record) {
  if (!record) return '';
  const uci = record.classification?.bestMoveUci || record.engineBefore?.bestMoveUci || '';
  const stored = record.classification?.bestMove || record.engineBefore?.bestMove || '';
  if (uci && record.prevFen) return sanForUci(record.prevFen, uci) || stored || uci;
  return stored || '';
}

function buildMoveComment(record, index, records, reviewHeaders = {}) {
  const type = record?.classification?.type || '';
  const classLabel = CLASSIFICATION_LABELS[type] || (type ? `${type[0].toUpperCase()}${type.slice(1)}` : '');
  const bestSan = resolveBestSan(record);
  const openingName = type === 'book' ? (reviewHeaders.Opening || '') : '';
  const feedback = generateCoachFeedback(record, {
    records,
    index,
    openingName,
    bestSan
  });

  const evalLabel = formatEvalShort(record);
  const tagParts = [];
  if (classLabel) {
    const showBadge = feedback.badge && feedback.badge.toLowerCase() !== classLabel.toLowerCase();
    tagParts.push(showBadge ? `${classLabel} · ${feedback.badge}` : classLabel);
  } else if (feedback.badge) {
    tagParts.push(feedback.badge);
  }
  if (evalLabel) tagParts.push(evalLabel);

  const prefix = tagParts.length ? `[${tagParts.join(' | ')}]` : '';
  const body = feedback.summary || '';
  const isError = ['inaccuracy', 'mistake', 'miss', 'blunder'].includes(type);
  const needsBestHint = isError && bestSan && !body.includes(bestSan);
  const bestNote = needsBestHint ? `Best was ${bestSan}.` : '';

  return [prefix, body, bestNote].filter(Boolean).join(' ');
}

function buildGameSummaryComment(review) {
  const parts = ['Analyzed by OpenChessCoach'];
  const wAcc = Number(review?.summaries?.w?.accuracy);
  const bAcc = Number(review?.summaries?.b?.accuracy);
  if (Number.isFinite(wAcc) || Number.isFinite(bAcc)) {
    const wText = Number.isFinite(wAcc) ? `${wAcc.toFixed(1)}%` : '—';
    const bText = Number.isFinite(bAcc) ? `${bAcc.toFixed(1)}%` : '—';
    parts.push(`White accuracy: ${wText}`, `Black accuracy: ${bText}`);
  }
  return parts.join(' | ');
}

/**
 * Generates a complete, standard-compliant PGN string with every move's
 * classification, NAG, tactical motif, evaluation, and full coach commentary
 * embedded as PGN `{ ... }` comments.
 */
export function buildAnnotatedCoachPgn(review, options = {}) {
  if (!review || !Array.isArray(review.records) || !review.records.length) {
    throw new TypeError('A reviewed game with at least one move is required to export PGN.');
  }
  const headers = review.headers && typeof review.headers === 'object' ? review.headers : {};
  const headerExtras = { Annotator: 'OpenChessCoach' };
  const wAcc = Number(review?.summaries?.w?.accuracy);
  const bAcc = Number(review?.summaries?.b?.accuracy);
  if (Number.isFinite(wAcc)) headerExtras.WhiteAccuracy = wAcc.toFixed(1);
  if (Number.isFinite(bAcc)) headerExtras.BlackAccuracy = bAcc.toFixed(1);

  return toAnnotatedPgn(review, {
    includeNags: options.includeNags !== false,
    includeClassifications: true,
    headerExtras,
    gameComment: buildGameSummaryComment(review),
    commentForRecord: (record, index, records) => buildMoveComment(record, index, records, headers),
    lineWidth: options.lineWidth || 100
  });
}

export function suggestedPgnFilename(review) {
  const headers = review?.headers || {};
  const white = String(headers.White || 'white').trim();
  const black = String(headers.Black || 'black').trim();
  const rawDate = String(headers.UTCDate || headers.Date || '').replace(/\./g, '-');
  const datePart = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? `-${rawDate}` : '';
  const safe = `${white}-vs-${black}${datePart}-annotated`
    .replace(/[^\w.-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 96);
  return `${safe || 'openchesscoach-review'}.pgn`;
}

/**
 * Triggers a browser file download of the full coach-annotated PGN file.
 */
export function downloadAnnotatedPgn(review) {
  const pgn = buildAnnotatedCoachPgn(review);
  const filename = suggestedPgnFilename(review);
  const blob = new Blob([pgn], { type: 'application/x-chess-pgn;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { filename, pgn };
}
