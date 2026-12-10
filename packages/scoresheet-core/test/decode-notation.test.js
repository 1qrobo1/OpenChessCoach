const test = require('node:test');
const assert = require('node:assert/strict');
const { decodeSheet, comparisonKey, confirmAll } = require('../src/index');

function sheetOf(readings, startFen = null) {
  return {
    startFen,
    cells: readings.map((list, index) => ({ index, readings: list.map((san) => ({ san })) }))
  };
}

test('castling written with zeros decodes as O-O', () => {
  const sheet = sheetOf([['e4'], ['e5'], ['Nf3'], ['Nc6'], ['Bc4'], ['Bc5'], ['0-0'], ['d6']]);
  const decoded = decodeSheet(sheet);
  assert.equal(decoded.status, 'complete');
  assert.equal(decoded.plies[6].san, 'O-O');
});

test('promotion with and without "=" resolve to the same legal move', () => {
  const base = [['e4'], ['d5'], ['exd5'], ['c6'], ['dxc6'], ['Nf6'], ['cxb7'], ['e6']];
  const withEquals = decodeSheet(sheetOf([...base, ['bxa8=Q']]));
  const withoutEquals = decodeSheet(sheetOf([...base, ['bxa8Q']]));
  assert.equal(withEquals.status, 'complete');
  assert.equal(withoutEquals.status, 'complete');
  assert.equal(withoutEquals.plies[8].san, withEquals.plies[8].san);
});

test('a capture written without the piece letter settles when only one piece can take', () => {
  // 1. e4 d5 -> only the e4 pawn can capture on d5.
  const decoded = decodeSheet(sheetOf([['e4'], ['d5'], ['xd5']]));
  assert.equal(decoded.status, 'complete');
  assert.equal(decoded.plies[2].san, 'exd5');
});

test('a capture written without the piece letter stays ambiguous when two pieces can take', () => {
  // Rook d1 and knight c3 both capture the pawn on d5.
  const fen = '4k3/8/8/3p4/8/2N5/8/3RK3 w - - 0 1';
  const decoded = decodeSheet(sheetOf([['xd5']], fen));
  assert.equal(decoded.status, 'ambiguous');
  assert.deepEqual([...decoded.plies[0].legal].sort(), ['Nxd5', 'Rxd5']);
});

test('missing or extra check marks do not change the legal move', () => {
  const decoded = decodeSheet(sheetOf([['f3'], ['e5'], ['g4'], ['Qh4']]));
  assert.equal(decoded.status, 'complete');
  assert.equal(decoded.plies[3].san, 'Qh4#');
});

test('a confirmation recorded against a variant still counts as confirmed', () => {
  const sheet = sheetOf([['e4'], ['e5'], ['Nf3'], ['Nc6'], ['Bc4'], ['Bc5'], ['0-0'], ['d6']]);
  sheet.cells[6].selected = '0-0';
  sheet.cells[6].confirmed = true;
  const decoded = decodeSheet(sheet);
  assert.equal(decoded.plies[6].san, 'O-O');
  assert.equal(decoded.plies[6].confirmed, true);
});

test('normalization is idempotent on canonical SAN', () => {
  for (const san of ['e4', 'Nf3', 'exd5', 'O-O', 'O-O-O', 'Qh4#', 'e8=Q+']) {
    assert.equal(comparisonKey(comparisonKey(san)), comparisonKey(san));
  }
});

test('an unreadable reading still stops decoding instead of guessing', () => {
  const decoded = decodeSheet(sheetOf([['e4'], ['Zz0']]));
  assert.equal(decoded.status, 'illegal');
  assert.throws(() => confirmAll(sheetOf([['e4'], ['Zz0']]), (question) => question.options[0]), RangeError);
});
