const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ScoresheetError, CODES, createReading, createCell, createSheet,
  serializeSheet, parseSheet, decodeSheet
} = require('../src/index');

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

test('createReading trims san and keeps confidence separate from confirmation', () => {
  assert.deepEqual(createReading({ san: ' e4 ', confidence: 0.97 }), { san: 'e4', confidence: 0.97 });
  assert.deepEqual(createReading({ san: 'Nf3' }), { san: 'Nf3', confidence: null });
});

test('createReading rejects empty, oversized and out-of-range input with typed codes', () => {
  for (const bad of [{ san: '' }, { san: '   ' }, { san: 'x'.repeat(13) }, { san: 3 }, {}]) {
    assert.throws(() => createReading(bad), (e) => e instanceof ScoresheetError && e.code === CODES.INVALID_READING);
  }
  for (const confidence of [-0.1, 1.5, NaN, '0.5']) {
    assert.throws(() => createReading({ san: 'e4', confidence }), (e) => e.code === CODES.INVALID_READING);
  }
});

test('createCell requires a selected reading to be among the candidates', () => {
  const cell = createCell({ index: 0, readings: [{ san: 'e4', confidence: 0.9 }, { san: 'e3' }], selected: 'e4' });
  assert.equal(cell.selected, 'e4');
  assert.equal(cell.confirmed, false);
  assert.throws(() => createCell({ index: 0, readings: [{ san: 'e4' }], selected: 'd4' }), (e) => e.code === CODES.INVALID_CELL);
});

test('a high-confidence reading is not confirmed until a person confirms it', () => {
  const cell = createCell({ index: 0, readings: [{ san: 'e4', confidence: 0.999 }] });
  assert.equal(cell.confirmed, false);
  assert.throws(() => createCell({ index: 0, readings: [{ san: 'e4' }], confirmed: true }), (e) => e.code === CODES.INVALID_CELL);
});

test('createCell rejects bad index, too many readings and non-boolean confirmed', () => {
  assert.throws(() => createCell({ index: -1 }), (e) => e.code === CODES.INVALID_CELL);
  assert.throws(() => createCell({ index: 1.5 }), (e) => e.code === CODES.INVALID_CELL);
  const many = Array.from({ length: 17 }, (_, i) => ({ san: `m${i}` }));
  assert.throws(() => createCell({ index: 0, readings: many }), (e) => e.code === CODES.INVALID_CELL);
  assert.throws(() => createCell({ index: 0, confirmed: 'yes' }), (e) => e.code === CODES.INVALID_CELL);
});

test('createSheet requires cell indices to match their positions', () => {
  assert.throws(
    () => createSheet({ cells: [{ index: 0, readings: [{ san: 'e4' }] }, { index: 5, readings: [] }] }),
    (e) => e.code === CODES.INVALID_SHEET
  );
  assert.throws(() => createSheet({ startFen: 42 }), (e) => e.code === CODES.INVALID_START_FEN);
});

test('serialize and parse round-trip a sheet with candidates, selections and flags', () => {
  const sheet = createSheet({
    startFen: null,
    cells: [
      { index: 0, readings: [{ san: 'e4', confidence: 0.92 }, { san: 'e3', confidence: 0.05 }], selected: 'e4', confirmed: true },
      { index: 1, readings: [{ san: 'e5' }] }
    ]
  });
  const json = serializeSheet(sheet);
  assert.deepEqual(parseSheet(json), sheet);
  assert.equal(serializeSheet(parseSheet(json)), json);
});

test('parseSheet returns typed errors for garbage input instead of throwing raw errors', () => {
  for (const bad of ['', '{', '[]', 'null', 42, undefined]) {
    assert.throws(() => parseSheet(bad), (e) => e instanceof ScoresheetError && e.code === CODES.INVALID_JSON);
  }
  assert.throws(() => parseSheet('{"cells":"x"}'), (e) => e.code === CODES.INVALID_SHEET);
});

test('decodeSheet settles a cell when exactly one candidate is legal', () => {
  const result = decodeSheet({
    cells: [
      { index: 0, readings: [{ san: 'e5' }, { san: 'e4' }] },
      { index: 1, readings: [{ san: 'Nf6' }, { san: 'Nc3' }] }
    ]
  });
  assert.equal(result.status, 'complete');
  assert.deepEqual(result.plies.map((p) => p.san), ['e4', 'Nf6']);
  assert.deepEqual(result.plies[0].legal, ['e4']);
  assert.deepEqual(result.plies[1].legal, ['Nf6']);
});

test('decodeSheet reports ambiguity when two candidates are legal', () => {
  const result = decodeSheet({ cells: [{ index: 0, readings: [{ san: 'Nf3' }, { san: 'Nc3' }] }] });
  assert.equal(result.status, 'ambiguous');
  assert.deepEqual(result.plies[0].legal, ['Nf3', 'Nc3']);
});

test('decodeSheet stops at the first cell with no legal reading', () => {
  const result = decodeSheet({ cells: [{ index: 0, readings: [{ san: 'e4' }] }, { index: 1, readings: [{ san: 'e4' }] }] });
  assert.equal(result.status, 'illegal');
  assert.equal(result.plies.length, 2);
  assert.equal(result.plies[1].status, 'illegal');
});

test('decodeSheet completes a legal game and carries confirmation only for the selected move', () => {
  const result = decodeSheet({
    cells: [
      { index: 0, readings: [{ san: 'e4' }], selected: 'e4', confirmed: true },
      { index: 1, readings: [{ san: 'e5' }] }
    ]
  });
  assert.equal(result.status, 'complete');
  assert.deepEqual(result.plies.map((p) => p.san), ['e4', 'e5']);
  assert.equal(result.plies[0].confirmed, true);
  assert.equal(result.plies[1].confirmed, false);
  assert.match(result.finalFen, /^rnbqkbnr\/pppp1ppp\/8\/4p3\/4P3\/8\/PPPP1PPP\/RNBQKBNR w KQkq - 0 2$/);
});

test('decodeSheet respects a custom start position and rejects an invalid one', () => {
  const ok = decodeSheet({ startFen: START, cells: [{ index: 0, readings: [{ san: 'd4' }] }] });
  assert.equal(ok.status, 'complete');
  assert.throws(() => decodeSheet({ startFen: 'not a fen', cells: [] }), (e) => e.code === CODES.INVALID_START_FEN);
});
