// Scoresheet data model. A sheet is an ordered list of cells, one per ply.
// Each cell holds ranked candidate readings (N-best, best first). Recognition
// confidence, move legality and human confirmation are separate fields:
// a high-confidence reading is not confirmed until a person says so.
const { ScoresheetError, CODES } = require('./errors');

const MAX_SAN_LENGTH = 12;
const MAX_READINGS_PER_CELL = 16;
const MAX_AS_WRITTEN_LENGTH = 24;

function createReading({ san, confidence = null } = {}) {
  if (typeof san !== 'string' || san.trim() === '' || san.length > MAX_SAN_LENGTH) {
    throw new ScoresheetError(CODES.INVALID_READING, 'reading san must be a non-empty string of at most 12 characters');
  }
  if (confidence !== null && !(typeof confidence === 'number' && confidence >= 0 && confidence <= 1)) {
    throw new ScoresheetError(CODES.INVALID_READING, 'reading confidence must be null or a number between 0 and 1');
  }
  return { san: san.trim(), confidence };
}

function createCell({ index, readings = [], selected = null, confirmed = false, asWritten = null } = {}) {
  if (!Number.isInteger(index) || index < 0) {
    throw new ScoresheetError(CODES.INVALID_CELL, 'cell index must be a non-negative integer');
  }
  if (!Array.isArray(readings) || readings.length > MAX_READINGS_PER_CELL) {
    throw new ScoresheetError(CODES.INVALID_CELL, `cell readings must be an array of at most ${MAX_READINGS_PER_CELL} entries`);
  }
  const normalized = readings.map((reading) => createReading(reading));
  if (selected !== null && !normalized.some((reading) => reading.san === selected)) {
    throw new ScoresheetError(CODES.INVALID_CELL, 'selected reading must be one of the cell readings');
  }
  if (typeof confirmed !== 'boolean') {
    throw new ScoresheetError(CODES.INVALID_CELL, 'confirmed must be a boolean');
  }
  if (confirmed && selected === null) {
    throw new ScoresheetError(CODES.INVALID_CELL, 'a cell cannot be confirmed without a selected reading');
  }
  if (asWritten !== null && (typeof asWritten !== 'string' || asWritten.trim() === ''
    || asWritten.length > MAX_AS_WRITTEN_LENGTH || /[{}]/.test(asWritten))) {
    throw new ScoresheetError(CODES.INVALID_CELL, `asWritten must be null or a string of at most ${MAX_AS_WRITTEN_LENGTH} characters without braces`);
  }
  // asWritten is the text the reader saw on the sheet. It is stored beside the
  // decoded move so that a misread is never mistaken for the move itself.
  return { index, readings: normalized, selected, confirmed, asWritten: asWritten === null ? null : asWritten.trim() };
}

function createSheet({ startFen = null, cells = [] } = {}) {
  if (startFen !== null && typeof startFen !== 'string') {
    throw new ScoresheetError(CODES.INVALID_START_FEN, 'startFen must be null or a FEN string');
  }
  if (!Array.isArray(cells)) {
    throw new ScoresheetError(CODES.INVALID_SHEET, 'cells must be an array');
  }
  cells.forEach((cell, position) => {
    if (cell.index !== position) {
      throw new ScoresheetError(CODES.INVALID_SHEET, `cell at position ${position} has index ${cell.index}`);
    }
  });
  return { startFen, cells: cells.map((cell) => createCell(cell)) };
}

function serializeSheet(sheet) {
  return JSON.stringify(createSheet(sheet));
}

function parseSheet(json) {
  if (typeof json !== 'string') {
    throw new ScoresheetError(CODES.INVALID_JSON, 'sheet JSON must be a string');
  }
  let data;
  try {
    data = JSON.parse(json);
  } catch {
    throw new ScoresheetError(CODES.INVALID_JSON, 'sheet JSON could not be parsed');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new ScoresheetError(CODES.INVALID_JSON, 'sheet JSON must be an object');
  }
  return createSheet(data);
}

module.exports = { createReading, createCell, createSheet, serializeSheet, parseSheet, MAX_READINGS_PER_CELL, MAX_AS_WRITTEN_LENGTH };
