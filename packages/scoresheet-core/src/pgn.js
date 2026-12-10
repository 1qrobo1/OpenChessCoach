// PGN codec for scoresheet data. toPgn writes a complete sheet as PGN, with a
// per-move comment holding the as-written reading and a confirmed/guess flag.
// fromPgn reads that PGN back. Malformed input returns a typed error, never a throw.
const { Chess } = require('chess.js');
const { ScoresheetError, CODES } = require('./errors');
const { createSheet } = require('./model');
const { decodeSheet } = require('./decode');

const MAX_PGN_BYTES = 512 * 1024;
const RESULT_TOKENS = new Set(['1-0', '0-1', '1/2-1/2', '*']);

function toPgn(sheet, { anonymize = true, names = {} } = {}) {
  const normalized = createSheet(sheet);
  const decoded = decodeSheet(normalized);
  if (decoded.status !== 'complete') {
    throw new ScoresheetError(CODES.INVALID_SHEET, `sheet is ${decoded.status}; only complete sheets can be written`);
  }
  const headers = [
    ['Event', '?'], ['Site', '?'], ['Date', '????.??.??'], ['Round', '?'],
    ['White', anonymize ? 'White' : names.white || '?'],
    ['Black', anonymize ? 'Black' : names.black || '?'],
    ['Result', '*']
  ];
  if (normalized.startFen) headers.push(['SetUp', '1'], ['FEN', normalized.startFen]);
  const tags = headers.map(([key, value]) => `[${key} "${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`);
  const moves = decoded.plies.map((ply, index) => {
    const cell = normalized.cells[index];
    const asWritten = cell.asWritten || cell.selected || cell.readings[0].san;
    const flag = cell.confirmed ? 'confirmed' : 'guess';
    const number = index % 2 === 0 ? `${Math.floor(index / 2) + 1}. ` : '';
    return `${number}${ply.san} {${flag} as-written:${asWritten}}`;
  });
  return `${tags.join('\n')}\n\n${moves.join(' ')} *\n`;
}

function fromPgn(pgn) {
  if (typeof pgn !== 'string') return fail('PGN input must be a string');
  if (Buffer.byteLength(pgn, 'utf8') > MAX_PGN_BYTES) return fail('PGN input exceeds 512 KB');
  const headers = {};
  for (const match of pgn.matchAll(/^\[(\w+)\s+"((?:[^"\\]|\\.)*)"\]\s*$/gm)) {
    headers[match[1]] = match[2].replace(/\\(["\\])/g, '$1');
  }
  const startFen = headers.FEN || null;
  const body = pgn.replace(/^\[.*\]\s*$/gm, '');
  if (/[()]/.test(body.replace(/\{[^}]*\}/g, ''))) return fail('variations are not supported');
  const cells = [];
  const tokenRe = /\{([^}]*)\}|(\S+)/g;
  let token;
  while ((token = tokenRe.exec(body))) {
    if (token[1] !== undefined) {
      const note = token[1].trim().match(/^(confirmed|guess) as-written:(.+)$/);
      if (!note || cells.length === 0) return fail('unrecognized comment');
      cells[cells.length - 1].confirmed = note[1] === 'confirmed';
      cells[cells.length - 1].asWritten = note[2];
      continue;
    }
    const word = token[2].replace(/^\d+\.+/, '');
    if (word === '' || RESULT_TOKENS.has(word)) continue;
    cells.push({ san: word, confirmed: false, asWritten: word });
  }

  let game;
  try {
    game = new Chess(startFen || undefined);
  } catch {
    return fail('FEN header is not valid');
  }
  for (const cell of cells) {
    try {
      game.move(cell.san);
    } catch {
      return fail(`illegal or unreadable move "${cell.san.slice(0, 16)}"`);
    }
  }
  const sheet = createSheet({
    startFen,
    // The movetext token is the decoded move; the comment keeps what the reader
    // saw. Restoring the as-written text as the reading would turn an illegible
    // misread ("Zz0") into the only candidate and the sheet would stop decoding.
    cells: cells.map((cell, index) => ({
      index,
      readings: [{ san: cell.san }],
      selected: cell.san,
      confirmed: cell.confirmed,
      asWritten: cell.asWritten
    }))
  });
  return { ok: true, sheet, headers };
}

function fail(message) {
  return { ok: false, error: new ScoresheetError(CODES.INVALID_PGN, message) };
}

module.exports = { toPgn, fromPgn, MAX_PGN_BYTES };
