// Annotated PGN export.
//
// Imports used to be one-way: reviews could be loaded but never written back
// out, so a reviewed game could not leave OpenChessCoach except as a
// screenshot. This module renders a review as standard PGN, optionally
// carrying each move's classification as a Numeric Annotation Glyph (PGN
// standard, section 10) and as a brace comment.
//
// The renderer is deliberately pure: headers come from the review, every
// record contributes its SAN, and re-importing the output with replayPgn must
// reproduce the same move sequence. Nothing here classifies, scores, or
// re-analyzes anything.

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const DEFAULT_LINE_WIDTH = 80;

// Standard PGN NAGs. Only classifications with an unambiguous standard glyph
// get one: best/excellent/good/book have none, and "miss" (a missed
// opportunity) has no standard NAG, so it stays comment-only rather than
// borrowing the blunder glyph.
const CLASSIFICATION_NAGS = Object.freeze({
  brilliant: '$3',
  great: '$1',
  'only-move': '$1',
  mistake: '$2',
  blunder: '$4',
  inaccuracy: '$6'
});

function sanitizeHeaderValue(value) {
  return String(value ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"');
}

// A brace or a newline inside a comment would end it early and produce PGN
// that no reader (including ours) can parse back.
function sanitizeComment(value) {
  return String(value ?? '').replace(/[{}\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function headerTag(name, value) {
  return `[${name} "${sanitizeHeaderValue(value)}"]`;
}

function wrapTokens(tokens, lineWidth) {
  const width = Number.isFinite(lineWidth) && lineWidth >= 20 ? Math.floor(lineWidth) : DEFAULT_LINE_WIDTH;
  const lines = [];
  let line = '';
  for (const token of tokens) {
    if (!token) continue;
    if (!line) { line = token; continue; }
    if (line.length + 1 + token.length > width) { lines.push(line); line = token; }
    else line = `${line} ${token}`;
  }
  if (line) lines.push(line);
  return lines.join('\n');
}

function headerLines(headers, headerExtras = null) {
  const merged = { ...(headers || {}) };
  if (headerExtras && typeof headerExtras === 'object' && !Array.isArray(headerExtras)) {
    for (const [name, value] of Object.entries(headerExtras)) {
      if (value !== undefined && value !== null && value !== '' && !merged[name]) {
        merged[name] = value;
      }
    }
  }
  const entries = Object.entries(merged).filter(([, value]) => value !== undefined && value !== null && value !== '');
  const lines = [];
  let setUpWritten = entries.some(([name]) => name === 'SetUp');
  for (const [name, value] of entries) {
    lines.push(headerTag(name, value));
    // A game that starts from a FEN is only portable with SetUp "1".
    if (name === 'FEN' && !setUpWritten) { lines.push(headerTag('SetUp', '1')); setUpWritten = true; }
  }
  if (!entries.some(([name]) => name === 'Result')) lines.push(headerTag('Result', '*'));
  return lines;
}

function commentFor(classification) {
  const type = sanitizeComment(classification?.type);
  if (!type) return '';
  const centipawnLoss = Number(classification?.centipawnLoss);
  const detail = Number.isFinite(centipawnLoss) && centipawnLoss > 0 ? `${Math.round(centipawnLoss)}cp` : '';
  return sanitizeComment(detail ? `${type} ${detail}` : type);
}

/**
 * Render a review (or any `{ headers, records }` shape produced by replayPgn)
 * as annotated PGN.
 *
 * @param {{ headers?: Record<string, string>, records: Array<{ san: string, color?: 'w'|'b', moveNumber?: number, classification?: { type?: string, centipawnLoss?: number }, coachComment?: string }> }} review
 * @param {{ includeNags?: boolean, includeClassifications?: boolean, commentForRecord?: (record: object, index: number, records: Array<object>) => string, gameComment?: string, headerExtras?: Record<string, string>, lineWidth?: number }} [options]
 * @returns {string} PGN text ending with the game result token
 */
function toAnnotatedPgn(review, {
  includeNags = true,
  includeClassifications = true,
  commentForRecord = null,
  gameComment = '',
  headerExtras = null,
  lineWidth = DEFAULT_LINE_WIDTH
} = {}) {
  if (!review || typeof review !== 'object' || Array.isArray(review)) {
    throw new TypeError('A review object is required');
  }
  const records = review.records;
  if (!Array.isArray(records) || !records.length) {
    throw new TypeError('The review must contain at least one move record');
  }
  const headers = review.headers && typeof review.headers === 'object' && !Array.isArray(review.headers) ? review.headers : {};
  const startFen = String(headers.FEN || START_FEN);
  const fenParts = startFen.split(/\s+/);
  let turn = fenParts[1] === 'b' ? 'b' : 'w';
  let moveNumber = Math.max(1, Math.floor(Number(fenParts[5])) || 1);

  const tokens = [];
  const cleanGameComment = sanitizeComment(gameComment);
  if (cleanGameComment) tokens.push(`{${cleanGameComment}}`);

  let previousColor = null;
  let previousHadComment = false;
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    const san = sanitizeComment(record?.san);
    if (!san) throw new TypeError(`Move record ${index} has no SAN`);
    const color = record.color === 'b' || record.color === 'w' ? record.color : turn;

    if (previousColor === null) tokens.push(color === 'b' ? `${moveNumber}...` : `${moveNumber}.`);
    else if (color === 'w') tokens.push(`${moveNumber}.`);
    else if (previousHadComment && typeof commentForRecord === 'function') tokens.push(`${moveNumber}...`);

    tokens.push(san);

    const nag = includeNags ? CLASSIFICATION_NAGS[record.classification?.type] : undefined;
    if (nag) tokens.push(nag);

    let comment = '';
    if (typeof commentForRecord === 'function') {
      comment = sanitizeComment(commentForRecord(record, index, records));
    } else if (includeClassifications) {
      comment = commentFor(record.classification);
    }

    if (comment) {
      tokens.push(`{${comment}}`);
      previousHadComment = true;
    } else {
      previousHadComment = false;
    }

    if (color === 'b') moveNumber += 1;
    previousColor = color;
    turn = color === 'w' ? 'b' : 'w';
  }

  // The result token closes the movetext. '*' is the standard unknown value,
  // which keeps an unfinished or unannotated game round-trippable.
  tokens.push(String(headers.Result || '*'));

  const headerBlock = headerLines(headers, headerExtras).join('\n');
  return `${headerBlock}\n\n${wrapTokens(tokens, lineWidth)}\n`;
}

module.exports = {
  CLASSIFICATION_NAGS,
  DEFAULT_LINE_WIDTH,
  toAnnotatedPgn
};
