const test = require('node:test');
const assert = require('node:assert/strict');
const { CLASSIFICATION_NAGS, replayPgn, toAnnotatedPgn } = require('../src');

const SCHOLARS_MATE = [
  '[Event "Club game"]',
  '[Site "Local"]',
  '[Date "2026.10.29"]',
  '[White "Ada"]',
  '[Black "Bob"]',
  '[Result "1-0"]',
  '',
  '1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0'
].join('\n');

function reviewedGame(pgn = SCHOLARS_MATE) {
  const game = replayPgn(pgn);
  const types = ['book', 'best', 'inaccuracy', 'mistake', 'blunder', 'excellent', 'best'];
  return {
    ...game,
    records: game.records.map((record, index) => ({
      ...record,
      classification: { type: types[index], centipawnLoss: index === 2 ? 120 : index === 3 ? 260 : 0 }
    }))
  };
}

test('exports every move of a reviewed game as PGN that replays identically', () => {
  const review = reviewedGame();
  const pgn = toAnnotatedPgn(review);
  const roundTrip = replayPgn(pgn);
  assert.deepEqual(roundTrip.records.map((record) => record.san), review.records.map((record) => record.san));
  assert.equal(roundTrip.headers.White, 'Ada');
  assert.equal(roundTrip.headers.Result, '1-0');
});

test('writes standard NAGs and classification comments for annotated moves', () => {
  const pgn = toAnnotatedPgn(reviewedGame());
  assert.equal(CLASSIFICATION_NAGS.inaccuracy, '$6');
  assert.equal(CLASSIFICATION_NAGS.blunder, '$4');
  assert.match(pgn, /\$6/);
  assert.match(pgn, /\$2/);
  assert.match(pgn, /\$4/);
  assert.match(pgn, /\{inaccuracy 120cp\}/);
  assert.match(pgn, /\{blunder\}/);
  // Book and ordinary moves stay clean.
  assert.doesNotMatch(pgn, /e4 \$/);
});

test('omits NAGs and comments when the caller disables them', () => {
  const review = reviewedGame();
  const bare = toAnnotatedPgn(review, { includeNags: false, includeClassifications: false });
  assert.doesNotMatch(bare, /\$\d/);
  assert.doesNotMatch(bare, /\{/);
  assert.deepEqual(replayPgn(bare).records.map((record) => record.san), review.records.map((record) => record.san));
});

test('numbers a game that starts from a custom FEN with Black to move', () => {
  const pgn = [
    '[Event "Custom start"]',
    '[SetUp "1"]',
    '[FEN "4k3/8/8/8/8/8/8/4K2R b - - 0 23"]',
    '[Result "*"]',
    '',
    '23... Kd7 *'
  ].join('\n');
  const review = replayPgn(pgn);
  const exported = toAnnotatedPgn(review);
  assert.match(exported, /23\.\.\. Kd7/);
  assert.match(exported, /\[SetUp "1"\]/);
  assert.deepEqual(replayPgn(exported).records.map((record) => record.san), ['Kd7']);
});

test('adds SetUp when the review carries a FEN header but no SetUp tag', () => {
  const review = replayPgn(['[Event "Custom start"]', '[FEN "4k3/8/8/8/8/8/8/4K2R w - - 0 23"]', '', '23. Rh2 *'].join('\n'));
  const exported = toAnnotatedPgn({ headers: review.headers, records: review.records });
  assert.match(exported, /\[FEN "4k3\/8\/8\/8\/8\/8\/8\/4K2R w - - 0 23"\]/);
  // Exactly one SetUp tag, no duplicate when the source already carried one.
  assert.equal(exported.match(/\[SetUp "1"\]/g).length, 1);
});

test('escapes quotes in header values and braces in comments', () => {
  const review = {
    headers: { White: 'Ada "The Countess" Lovelace', Result: '1-0' },
    records: [{ san: 'e4', color: 'w', classification: { type: 'great' } }]
  };
  const pgn = toAnnotatedPgn(review);
  assert.match(pgn, /\[White "Ada \\"The Countess\\" Lovelace"\]/);
  const hostile = toAnnotatedPgn({ headers: {}, records: [{ san: 'e4', color: 'w', classification: { type: 'blunder {unclosed}' } }] });
  assert.doesNotMatch(hostile, /\{blunder \{unclosed\}/);
});

test('wraps movetext without splitting a token', () => {
  const moves = [];
  const game = replayPgn('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6');
  const review = { headers: game.headers, records: game.records };
  const pgn = toAnnotatedPgn(review, { lineWidth: 40 });
  const movetext = pgn.split('\n\n')[1].trim().split('\n');
  assert.ok(movetext.length > 1, 'expected the movetext to wrap');
  for (const line of movetext) {
    assert.ok(line.length <= 40, `line over the requested width: ${line}`);
  }
  assert.deepEqual(replayPgn(pgn).records.map((record) => record.san), game.records.map((record) => record.san));
  assert.ok(!moves.length);
});

test('supports custom coach comments, game summary comment, and extra headers while round-tripping', () => {
  const review = reviewedGame();
  const pgn = toAnnotatedPgn(review, {
    headerExtras: { Annotator: 'OpenChessCoach' },
    gameComment: 'Analyzed by OpenChessCoach | White: 91.0% | Black: 64.2%',
    commentForRecord: (record, index) => `[${record.classification.type}] Coach note {sanitized} on move ${index + 1}`
  });
  assert.match(pgn, /\[Annotator "OpenChessCoach"\]/);
  assert.match(pgn, /\{Analyzed by OpenChessCoach \| White: 91\.0% \| Black: 64\.2%\}/);
  assert.match(pgn, /\{\[blunder\] Coach note sanitized on move 5\}/);
  assert.match(pgn, /1\.\.\. e5/);
  const roundTrip = replayPgn(pgn);
  assert.deepEqual(roundTrip.records.map((record) => record.san), review.records.map((record) => record.san));
});

test('rejects input without move records', () => {
  assert.throws(() => toAnnotatedPgn(null), TypeError);
  assert.throws(() => toAnnotatedPgn({ headers: {} }), TypeError);
  assert.throws(() => toAnnotatedPgn({ headers: {}, records: [] }), TypeError);
  assert.throws(() => toAnnotatedPgn({ headers: {}, records: [{ color: 'w' }] }), TypeError);
});
