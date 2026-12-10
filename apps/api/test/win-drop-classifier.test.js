const test = require('node:test');
const assert = require('node:assert/strict');
const {
  MATE_RULE_BANDS,
  WIN_DROP_THRESHOLDS,
  classifyByWinDrop,
  moverMateDistance,
  winDropLabelForRecord
} = require('../src/win-drop-classifier');

test('thresholds are the documented EXPERIMENTAL candidates', () => {
  assert.deepEqual({ ...WIN_DROP_THRESHOLDS }, {
    inaccuracyDropPercent: 5,
    mistakeDropPercent: 10,
    blunderDropPercent: 15
  });
  assert.equal(MATE_RULE_BANDS.deepLossCp, -999);
  assert.equal(MATE_RULE_BANDS.losingCp, -700);
  assert.equal(MATE_RULE_BANDS.overwhelmingCp, 999);
  assert.equal(MATE_RULE_BANDS.winningCp, 700);
});

test('drop boundaries are exact (>= semantics)', () => {
  assert.equal(classifyByWinDrop(60, 55), 'inaccuracy', 'drop exactly 5');
  assert.equal(classifyByWinDrop(60, 55.01), 'none', 'drop 4.99');
  assert.equal(classifyByWinDrop(60, 50), 'mistake', 'drop exactly 10');
  assert.equal(classifyByWinDrop(60, 50.01), 'inaccuracy', 'drop 9.99');
  assert.equal(classifyByWinDrop(60, 45), 'blunder', 'drop exactly 15');
  assert.equal(classifyByWinDrop(60, 45.01), 'mistake', 'drop 14.99');
  assert.equal(classifyByWinDrop(50, 60), 'none', 'an improving move is never an error');
  assert.equal(classifyByWinDrop(50, 50), 'none', 'a level move is none');
});

test('mate rule (a): being mated is judged by the centipawns before the move', () => {
  const judgedBy = (beforeCp) => classifyByWinDrop(3, 1.5, undefined, { beforeCp, afterMate: -1 });
  assert.equal(judgedBy(-1000), 'inaccuracy', 'below -999: already lost, only an inaccuracy');
  assert.equal(judgedBy(-999), 'mistake', 'exactly -999 is not below it');
  assert.equal(judgedBy(-700), 'blunder', 'exactly -700 is not below it');
  assert.equal(judgedBy(-701), 'mistake');
  assert.equal(judgedBy(0), 'blunder', 'being mated from equality is a blunder');
});

test('mate rule (b): losing a forced mate is judged by the centipawns after', () => {
  const judgedBy = (afterCp, afterMate = null) => classifyByWinDrop(99.9, 99, undefined, { beforeMate: 2, afterCp, afterMate });
  assert.equal(judgedBy(1000), 'inaccuracy', 'above 999: still overwhelming, only an inaccuracy');
  assert.equal(judgedBy(999), 'mistake', 'exactly 999 is not above it');
  assert.equal(judgedBy(700), 'blunder', 'exactly 700 is not above it');
  assert.equal(judgedBy(701), 'mistake');
  assert.equal(judgedBy(600), 'blunder', 'a forced mate down to +6 is a blunder');
  assert.equal(judgedBy(0, -3), 'blunder', 'being mated after having mate: judged at cp 0 -> blunder');
});

test('mate kept (even if slower or delivered) is never an error', () => {
  assert.equal(classifyByWinDrop(100, 100, undefined, { beforeMate: 2, afterMate: 3 }), 'none', 'slower mate kept');
  assert.equal(classifyByWinDrop(100, 100, undefined, { beforeMate: 5, afterMate: 1 }), 'none', 'faster mate kept');
  assert.equal(classifyByWinDrop(100, 100, undefined, { beforeMate: 2, afterMate: 0 }), 'none', 'mate delivered (mate 0 on the after position)');
});

test('mate rules apply only when the win%-drop rule gives none', () => {
  // The cp rule says mistake (drop 13.5); rule (a) alone would say blunder
  // (beforeCp -600 is not below -700). The cp rule wins.
  assert.equal(classifyByWinDrop(13.5, 0, undefined, { beforeCp: -600, afterMate: -1 }), 'mistake');
  // The cp rule says blunder (drop 15.2) even though the before position was
  // deeply lost (rule (a) alone would have said inaccuracy).
  assert.equal(classifyByWinDrop(2.4 + 15.2, 0, undefined, { beforeCp: -1000, afterMate: -1 }), 'blunder');
});

test('missing scores classify as none', () => {
  assert.equal(classifyByWinDrop(Number.NaN, Number.NaN), 'none');
  assert.equal(classifyByWinDrop(undefined, undefined), 'none');
  assert.equal(classifyByWinDrop(3, 1.5, undefined, { afterMate: -1 }), 'none', 'rule (a) cannot judge without a finite beforeCp');
  assert.equal(classifyByWinDrop(99, 98, undefined, { beforeMate: 2 }), 'none', 'rule (b) cannot judge without a finite afterCp');
  assert.equal(winDropLabelForRecord({}, 'w'), 'none');
  assert.equal(winDropLabelForRecord({ classification: {}, engineBefore: {}, engineAfter: {} }, 'b'), 'none');
});

test('moverMateDistance flips the White-oriented engine score by colour', () => {
  assert.equal(moverMateDistance('#M3', 'w'), 3);
  assert.equal(moverMateDistance('#M-3', 'w'), -3);
  assert.equal(moverMateDistance('#M3', 'b'), -3);
  assert.equal(moverMateDistance('#M-3', 'b'), 3);
  assert.equal(moverMateDistance('#M0', 'w'), 0);
  assert.equal(moverMateDistance('#M0', 'b'), 0);
  assert.equal(moverMateDistance('+1.5', 'w'), null);
  assert.equal(moverMateDistance(undefined, 'w'), null);
});

test('winDropLabelForRecord is colour-symmetric on mirrored records', () => {
  // White moves from equality to -1.50; the Black mirror moves from equality
  // to +1.50 for White. Both are the same mover-perspective mistake
  // (win% 50 -> 36.5, drop 13.5).
  const whiteRecord = {
    color: 'w',
    classification: { beforeCp: 0, afterCp: -150 },
    engineBefore: { score: '0.0' },
    engineAfter: { score: '-1.5' }
  };
  const blackMirror = {
    color: 'b',
    classification: { beforeCp: 0, afterCp: 150 },
    engineBefore: { score: '0.0' },
    engineAfter: { score: '+1.5' }
  };
  assert.equal(winDropLabelForRecord(whiteRecord, 'w'), 'mistake');
  assert.equal(winDropLabelForRecord(blackMirror, 'b'), 'mistake');

  // Rule (a) through records, both colours: -10.00 collapsing into mate-against.
  const whiteMated = {
    color: 'w',
    classification: { beforeCp: -1000, afterCp: -10100 },
    engineBefore: { score: '-10.0' },
    engineAfter: { score: '#M-1' }
  };
  const blackMated = {
    color: 'b',
    classification: { beforeCp: 1000, afterCp: 10100 },
    engineBefore: { score: '+10.0' },
    engineAfter: { score: '#M1' }
  };
  assert.equal(winDropLabelForRecord(whiteMated, 'w'), 'inaccuracy');
  assert.equal(winDropLabelForRecord(blackMated, 'b'), 'inaccuracy');

  // Mate kept through records, both colours. The after-score is White-oriented
  // and belongs to the opponent's turn: a kept White mate reads "#M3" (the
  // opponent to move reports being mated; the engine flips it to White's
  // perspective); a kept Black mate reads "#M-3".
  const whiteKeepsMate = {
    color: 'w',
    classification: { beforeCp: 9800, afterCp: 10300 },
    engineBefore: { score: '#M2' },
    engineAfter: { score: '#M3' }
  };
  const blackKeepsMate = {
    color: 'b',
    classification: { beforeCp: -9800, afterCp: -10300 },
    engineBefore: { score: '#M-2' },
    engineAfter: { score: '#M-3' }
  };
  assert.equal(winDropLabelForRecord(whiteKeepsMate, 'w'), 'none');
  assert.equal(winDropLabelForRecord(blackKeepsMate, 'b'), 'none');
});
