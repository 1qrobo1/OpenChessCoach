const test = require('node:test');
const assert = require('node:assert/strict');
const {
  toPgn, fromPgn, decodeSheet, confirmAll, MAX_PGN_BYTES, ScoresheetError, CODES
} = require('../src/index');

const SHEET = {
  cells: [
    { index: 0, readings: [{ san: 'e4' }], selected: 'e4', confirmed: true },
    { index: 1, readings: [{ san: 'e5' }], selected: 'e5', confirmed: false },
    { index: 2, readings: [{ san: 'Nf3' }], selected: 'Nf3', confirmed: true }
  ]
};

test('toPgn anonymizes player names by default and keeps standard tags', () => {
  const pgn = toPgn({ ...SHEET }, { names: { white: 'Alice', black: 'Bob' } });
  assert.match(pgn, /\[White "White"\]/);
  assert.match(pgn, /\[Black "Black"\]/);
  assert.doesNotMatch(pgn, /Alice|Bob/);
  assert.match(pgn, /\[Result "\*"\]/);
});

test('toPgn keeps real names when anonymize is false', () => {
  const pgn = toPgn({ ...SHEET }, { anonymize: false, names: { white: 'Alice', black: 'Bob' } });
  assert.match(pgn, /\[White "Alice"\]/);
  assert.match(pgn, /\[Black "Bob"\]/);
});

test('confirmed and guess flags survive a PGN round trip', () => {
  const result = fromPgn(toPgn({ ...SHEET }));
  assert.equal(result.ok, true);
  assert.deepEqual(result.sheet.cells.map((c) => c.confirmed), [true, false, true]);
  assert.deepEqual(result.sheet.cells.map((c) => c.selected), ['e4', 'e5', 'Nf3']);
});

test('round trip restores the decoded move and keeps the illegible as-written text', () => {
  const sheet = {
    cells: [
      { index: 0, readings: [{ san: 'Zz0' }, { san: 'e4' }] },
      { index: 1, readings: [{ san: 'e5' }] }
    ]
  };
  const back = fromPgn(toPgn(sheet));
  assert.equal(back.ok, true);
  assert.deepEqual(back.sheet.cells.map((c) => c.readings.map((r) => r.san)), [['e4'], ['e5']]);
  assert.deepEqual(back.sheet.cells.map((c) => c.selected), ['e4', 'e5']);
  assert.equal(back.sheet.cells[0].asWritten, 'Zz0');
  assert.equal(decodeSheet(back.sheet).status, 'complete');
});

test('a confirmation keeps the as-written text and survives export', () => {
  const sheet = {
    cells: [
      { index: 0, readings: [{ san: 'Nf3' }, { san: 'Nc3' }], asWritten: 'n f3?' },
      { index: 1, readings: [{ san: 'Nf6' }] }
    ]
  };
  const confirmed = confirmAll(sheet, (question) => question.options[0]);
  assert.equal(confirmed.questions.length, 1);
  const pgn = toPgn(confirmed.sheet);
  assert.match(pgn, /\{confirmed as-written:n f3\?\}/);
  const back = fromPgn(pgn);
  assert.equal(back.ok, true);
  assert.equal(back.sheet.cells[0].asWritten, 'n f3?');
  assert.equal(back.sheet.cells[0].confirmed, true);
  assert.equal(back.sheet.cells[0].selected, 'Nf3');
});

test('move order is preserved through a round trip', () => {
  const result = fromPgn(toPgn({ ...SHEET }));
  assert.deepEqual(result.sheet.cells.map((c) => c.index), [0, 1, 2]);
  assert.deepEqual(result.sheet.cells.map((c) => c.readings[0].san), ['e4', 'e5', 'Nf3']);
});

test('toPgn refuses incomplete or illegal sheets instead of inventing moves', () => {
  const illegal = { cells: [{ index: 0, readings: [{ san: 'Qh9' }] }] };
  assert.throws(() => toPgn(illegal), (e) => e instanceof ScoresheetError && e.code === CODES.INVALID_SHEET);
  const ambiguous = { cells: [{ index: 0, readings: [{ san: 'Nf3' }, { san: 'Nc3' }] }] };
  assert.throws(() => toPgn(ambiguous), (e) => e.code === CODES.INVALID_SHEET);
});

test('fromPgn returns a typed error for illegal moves and bad input without throwing', () => {
  assert.equal(fromPgn('1. e4 Qh9 *').error.code, CODES.INVALID_PGN);
  assert.equal(fromPgn('1. e4 e5 (1... c5) *').error.code, CODES.INVALID_PGN);
  assert.equal(fromPgn(5).error.code, CODES.INVALID_PGN);
  assert.equal(fromPgn('[FEN "not a fen"]\n\n1. e4 *').error.code, CODES.INVALID_PGN);
  assert.equal(fromPgn('1. e4 {unexpected comment} *').error.code, CODES.INVALID_PGN);
});

test('fromPgn rejects input over 512 KB', () => {
  const big = '1. e4 e5 '.repeat(Math.ceil((MAX_PGN_BYTES + 1) / 9));
  assert.equal(fromPgn(big).error.code, CODES.INVALID_PGN);
});

test('fromPgn handles a 102-ply game and round-trips it', () => {
  const { Chess } = require('chess.js');
  const cells = [];
  const chess = new Chess();
  while (cells.length < 102) {
    const legal = chess.moves();
    const san = legal[cells.length % legal.length];
    chess.move(san);
    cells.push({ index: cells.length, readings: [{ san }], selected: san, confirmed: cells.length % 3 === 0 });
  }
  const result = fromPgn(toPgn({ cells }));
  assert.equal(result.ok, true);
  assert.equal(result.sheet.cells.length, 102);
  assert.deepEqual(result.sheet.cells.map((c) => c.selected), cells.map((c) => c.selected));
});
