// Typed errors for the scoresheet model. Callers branch on `code`, never on
// the message text.
const CODES = Object.freeze({
  INVALID_READING: 'INVALID_READING',
  INVALID_CELL: 'INVALID_CELL',
  INVALID_SHEET: 'INVALID_SHEET',
  INVALID_JSON: 'INVALID_JSON',
  INVALID_START_FEN: 'INVALID_START_FEN',
  INVALID_PGN: 'INVALID_PGN'
});

class ScoresheetError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ScoresheetError';
    this.code = code;
  }
}

module.exports = { ScoresheetError, CODES };
