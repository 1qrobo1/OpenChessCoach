// Decodes a sheet against chess rules. chess-core/chess.js decides legality:
// a reading is only a candidate if it is a legal move in the position reached
// so far. Decoding never confirms a move; it reports what is settled
// (exactly one legal reading) and what is not (ambiguous or illegal).
const { Chess } = require('chess.js');
const { ScoresheetError, CODES } = require('./errors');
const { createSheet } = require('./model');

// Notation normalization. A person transcribing a scoresheet writes castling with
// zeros, drops the "=" in a promotion, adds or omits check marks, and sometimes
// omits the piece letter on a capture ("xe5"). Both the reading and every legal
// move are reduced to one comparison key so those variants match. Normalization
// never invents a move: if more than one legal move matches a reading, the cell
// stays ambiguous and the reader is asked.
function comparisonKey(san) {
  if (typeof san !== 'string') return '';
  let text = san.trim();
  text = text.replace(/[!?]+$/, '');      // annotations
  text = text.replace(/[+#]+$/, '');      // check and mate marks
  text = text.replace(/=/g, '');          // e8=Q -> e8Q
  text = text.replace(/0/g, 'O');         // 0-0 -> O-O, 0-0-0 -> O-O-O
  text = text.replace(/[\s.]/g, '');       // stray spacing / move numbers
  return text.toUpperCase();
}

// Canonical SAN of every legal move in the position that the reading could
// denote, best (only) first. Returns [] when the reading is not a legal move.
function legalMatches(game, reading) {
  const key = comparisonKey(reading);
  if (!key) return [];
  const legal = typeof game.moves === 'function' ? game.moves() : [];
  const matches = [];
  for (const san of legal) {
    const legalKey = comparisonKey(san);
    if (legalKey === key) { matches.push(san); continue; }
    // Piece letter omitted on a capture: "xe5" denotes any legal capture onto e5.
    if (key.length > 2 && key.startsWith('X') && legalKey.endsWith(key)) matches.push(san);
  }
  return matches;
}

// Returns { status, plies, finalFen, error }.
//   status: 'complete'  every cell has exactly one legal reading
//           'ambiguous' stopped at a cell with several legal readings
//           'illegal'   stopped at a cell where no reading is legal
//           'invalid'   the start position could not be loaded
function decodeSheet(input) {
  const sheet = createSheet(input);
  let game;
  try {
    game = new Chess(sheet.startFen || undefined);
  } catch {
    throw new ScoresheetError(CODES.INVALID_START_FEN, 'startFen is not a valid FEN');
  }

  const plies = [];
  for (const cell of sheet.cells) {
    const legal = [];
    for (const reading of cell.readings) {
      for (const san of legalMatches(game, reading.san)) if (!legal.includes(san)) legal.push(san);
    }
    const base = { index: cell.index, legal };
    if (legal.length === 0) {
      plies.push({ ...base, status: 'illegal', san: null });
      return result('illegal', plies, game);
    }
    if (legal.length > 1) {
      plies.push({ ...base, status: 'ambiguous', san: null });
      return result('ambiguous', plies, game);
    }
    // Exactly one legal reading: settled by the rules, but not confirmed by a person.
    const san = legal[0];
    game.move(san);
    // A confirmation recorded against a differently written variant ("0-0" for
    // the legal "O-O") still confirms the settled move.
    plies.push({
      ...base,
      status: 'settled',
      san,
      confirmed: cell.confirmed && cell.selected !== null && comparisonKey(cell.selected) === comparisonKey(san)
    });
  }
  return result('complete', plies, game);
}

function result(status, plies, game) {
  return { status, plies, finalFen: game.fen() };
}

module.exports = { decodeSheet, comparisonKey };
