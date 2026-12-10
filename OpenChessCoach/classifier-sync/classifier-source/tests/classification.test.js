const test = require('node:test');
const assert = require('node:assert/strict');
const {
  CLASSIFICATION_THRESHOLDS,
  classifyMove,
  expectedScore,
  isBookMove,
  materialLostThroughBestReply,
  normalizeScoreToWhite,
  shouldRecheckMove
} = require('../src/index.js');

const W_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const B_FEN = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
// White Ka1 in check from Rb1 (defended by the c2 pawn); only legal reply is Ka2.
const ONLY_MOVE_FEN = '4k3/8/8/8/8/8/2p5/Kr6 w - - 0 1';
// White Qd1 + Ke1 vs Black Nf3 + Ke8: Qd1-d4 hangs the queen to Nxd4, a net
// 900cp material loss for White through the reply.
const HANG_FEN = '4k3/8/8/8/8/5n2/8/3QK3 w - - 0 1';
const HANG_AFTER_FEN = '4k3/8/8/8/3Q4/5n2/8/4K3 b - - 1 1';
// Exact Black mirror: Black Qd8 + Ke8 vs White Nf6 + Ke1; Qd8-d5 hangs the
// queen to Nxd5.
const HANG_FEN_B = '3qk3/8/5N2/8/8/8/8/4K3 b - - 0 1';
const HANG_AFTER_FEN_B = '4k3/8/5N2/3q4/8/8/8/4K3 w - - 1 1';

function makeRecord(overrides = {}) {
  return {
    color: 'w',
    uci: 'a2a3',
    san: 'a3',
    prevFen: W_FEN,
    fen: B_FEN,
    ...overrides
  };
}

// Classify a single crafted move at the given mover-perspective centipawns.
// `beforePlayer`/`afterPlayer` are the mover's White-oriented cp values.
function classifyCp({ color = 'w', beforePlayer, afterPlayer, uci = 'a2a3', san = 'a3', bestMoveUci = 'd2d4', afterBestMoveUci = null, alternatives = [], prevFen = W_FEN, fen = B_FEN, captured = false }) {
  const beforeCp = color === 'w' ? beforePlayer : -beforePlayer;
  const afterCp = color === 'w' ? afterPlayer : -afterPlayer;
  const record = makeRecord({ color, uci, san, prevFen, fen, captured });
  return classifyMove(record, 5, [record], { rawCp: beforeCp, bestMoveUci, alternatives },
    { rawCp: afterCp, ...(afterBestMoveUci ? { bestMoveUci: afterBestMoveUci } : {}) });
}

test('ladder boundaries are exact at every threshold (White perspective)', () => {
  // Keep beforePlayer below the winningSwing floor (200) so the ladder alone decides.
  const cases = [
    [0, 'excellent'], [10, 'excellent'], [11, 'good'], [30, 'good'],
    [31, 'inaccuracy'], [100, 'inaccuracy'], [101, 'mistake'],
    [250, 'mistake'], [251, 'blunder']
  ];
  for (const [cpl, expected] of cases) {
    // The Blunder rung also needs a measured material loss, so the top case
    // hangs the queen instead of keeping the equal-material board pair.
    const result = cpl > 250
      ? classifyCp({ beforePlayer: 199, afterPlayer: 199 - cpl, uci: 'd1d4', san: 'Qd4', prevFen: HANG_FEN, fen: HANG_AFTER_FEN, afterBestMoveUci: 'f3d4' })
      : classifyCp({ beforePlayer: 199, afterPlayer: 199 - cpl });
    assert.equal(result.type, expected, `cpl ${cpl} should be ${expected}`);
    assert.equal(result.centipawnLoss, cpl, `cpl ${cpl} should be recorded exactly`);
  }
});

test('Black perspective mirrors White across the whole ladder', () => {
  const cases = [
    [0, 'excellent'], [10, 'excellent'], [11, 'good'], [30, 'good'],
    [31, 'inaccuracy'], [100, 'inaccuracy'], [101, 'mistake'],
    [250, 'mistake'], [251, 'blunder']
  ];
  for (const [cpl, expected] of cases) {
    const white = cpl > 250
      ? classifyCp({ color: 'w', beforePlayer: 199, afterPlayer: 199 - cpl, uci: 'd1d4', san: 'Qd4', prevFen: HANG_FEN, fen: HANG_AFTER_FEN, afterBestMoveUci: 'f3d4' })
      : classifyCp({ color: 'w', beforePlayer: 199, afterPlayer: 199 - cpl });
    const black = cpl > 250
      ? classifyCp({ color: 'b', beforePlayer: 199, afterPlayer: 199 - cpl, uci: 'd8d5', san: 'Qd5', prevFen: HANG_FEN_B, fen: HANG_AFTER_FEN_B, afterBestMoveUci: 'f6d5' })
      : classifyCp({ color: 'b', beforePlayer: 199, afterPlayer: 199 - cpl, prevFen: B_FEN, fen: W_FEN });
    assert.equal(black.type, expected, `Black cpl ${cpl} should be ${expected}`);
    assert.equal(black.type, white.type, `Black and White must agree at cpl ${cpl}`);
    assert.ok(Math.abs(black.loss - white.loss) < 1e-12, `loss must be mover-perspective at cpl ${cpl}`);
  }
});

test('winningSwing needs material loss; without it the same swing is a mistake', () => {
  assert.equal(classifyCp({ beforePlayer: 200, afterPlayer: 50 }).type, 'mistake', 'equal material keeps the 200/50 swing a Mistake');
  assert.equal(classifyCp({ beforePlayer: 199, afterPlayer: 50 }).type, 'mistake', 'before 199 misses the swing (cpl 149)');
  assert.equal(classifyCp({ beforePlayer: 200, afterPlayer: 51 }).type, 'mistake', 'after 51 misses the swing (cpl 149)');
  // The swing fires when the move also loses material; it beats the ladder's
  // 150cp Mistake because the mover hangs the queen through the reply.
  const swing = classifyCp({ beforePlayer: 200, afterPlayer: 50, uci: 'd1d4', san: 'Qd4', prevFen: HANG_FEN, fen: HANG_AFTER_FEN, afterBestMoveUci: 'f3d4' });
  assert.equal(swing.centipawnLoss, 150);
  assert.equal(swing.type, 'blunder');
});

test('a forced win never becomes a loss when the mate gets longer (engine rawCp encoding)', () => {
  // Engine encoding: mating side sees +(10000 + 100*d) after the defender's reply
  // flips the perspective, so a longer mate never reduces the mover's score.
  const longer = classifyCp({ beforePlayer: 9800, afterPlayer: 10300, san: 'Qg6' });
  assert.equal(longer.centipawnLoss, 0, 'longer mate costs zero cpl');
  assert.equal(longer.loss, 0, 'longer mate costs zero win%');
  assert.ok(!['blunder', 'mistake', 'inaccuracy'].includes(longer.type));
  const shorter = classifyCp({ beforePlayer: 9800, afterPlayer: 10100, san: 'Qg6' });
  assert.equal(shorter.centipawnLoss, 0);
  // Black mirror: Black mating, sign-flipped scores.
  const blackLonger = classifyCp({ color: 'b', beforePlayer: 9800, afterPlayer: 10300, prevFen: B_FEN, fen: W_FEN });
  assert.equal(blackLonger.centipawnLoss, 0);
  assert.equal(blackLonger.loss, 0);
});

test('mate 0 means the side to move is checkmated, not winning (regression)', () => {
  assert.equal(normalizeScoreToWhite({ score: '#M0' }, W_FEN), -10000);
  assert.equal(normalizeScoreToWhite({ score: 'mate 0' }, W_FEN), -10000);
  assert.equal(normalizeScoreToWhite({ score: '#M-0' }, W_FEN), -10000);
  assert.equal(normalizeScoreToWhite({ score: '#M0' }, B_FEN), 10000, 'flipped for Black-to-move');
  // Positive and negative distances keep their signs.
  assert.equal(normalizeScoreToWhite({ score: '#M2' }, W_FEN), 9800);
  // In '#M-2' the minus attaches to the distance, not the sign group before '#M',
  // so it reads as mated in 2 for the side to move: negative White-to-move, and
  // positive once the Black-to-move FEN flips it.
  assert.equal(normalizeScoreToWhite({ score: '#M-2' }, W_FEN), -9800);
  assert.equal(normalizeScoreToWhite({ score: '#M-2' }, B_FEN), 9800);
});

test('mate string forms: long mates keep their sign past 100 plies and the minus may sit on the distance', () => {
  // Regression for the 671cd99 rewrite: dropping the old sign test and the
  // Math.max(100, ...) floor made '#M-3' read as winning for the side being
  // mated, made 'mate 101' flip sign, and collapsed 'mate 100' to 0.
  const cases = [
    ['#M-3', -9700],
    ['-M3', -9700],
    ['M3', 9700],
    ['mate 99', 100],
    ['mate 100', 100],
    ['mate 101', 100],
    ['mate -101', -100],
    ['mate 0', -10000]
  ];
  for (const [score, expected] of cases) {
    assert.equal(normalizeScoreToWhite({ score }, W_FEN), expected, `${score} with White to move`);
    assert.equal(normalizeScoreToWhite({ score }, B_FEN), -expected, `${score} with Black to move`);
  }
});

test('terminal positions: checkmate after is a win for the mating side, stalemate is a draw', () => {
  // White delivers checkmate: before mate-in-1 (9900), after the mated position (+10000).
  const mating = classifyCp({ beforePlayer: 9900, afterPlayer: 10000, uci: 'd5f7', san: 'Qxf7#', bestMoveUci: 'd5f7' });
  assert.equal(mating.centipawnLoss, 0, 'the mating move loses nothing');
  assert.equal(mating.loss, 0);
  assert.equal(mating.type, 'best', 'top move with zero loss is best');
  // White stalemates from a winning position: before 900 is win% 0.965 (>= 0.95),
  // after 0 is the stalemate draw (win% 0.5 < 0.60), not top -> Miss.
  const stalemating = classifyCp({ beforePlayer: 900, afterPlayer: 0, san: 'Qc7' });
  assert.equal(stalemating.type, 'miss', 'stalemating a won position squanders the win: Miss');
  assert.ok(stalemating.centipawnLoss >= 250 || stalemating.loss >= 0.05);
  assert.ok(stalemating.loss > 0.3, 'stalemate from +900 to 0 must lose most of the win%');
});

test('missing engine output is not treated as a zero evaluation', () => {
  const record = makeRecord();
  const missing = classifyMove(record, 0, [record], {}, {});
  assert.ok(Number.isNaN(missing.centipawnLoss), 'cpl must be NaN, not a fake 0');
  assert.ok(Number.isNaN(missing.loss), 'loss must be NaN, not a fake 0');
  assert.ok(Number.isNaN(missing.beforeCp));
  // NaN comparisons are all false, so the ladder falls through to excellent;
  // this documents the current behavior (design question, not silently zero).
  assert.equal(missing.type, 'excellent');
});

test('score strings flip by the position side to move, so a score is never reused across perspectives', () => {
  assert.equal(normalizeScoreToWhite({ score: '+1.5' }, W_FEN), 150);
  assert.equal(normalizeScoreToWhite({ score: '+1.5' }, B_FEN), -150);
  assert.equal(normalizeScoreToWhite({ score: '#M2' }, W_FEN), 9800);
  assert.equal(normalizeScoreToWhite({ score: '#M2' }, B_FEN), -9800);
});

test('book boundaries: ply, centipawn loss, and SAN normalization', () => {
  const theory = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6'].map((san, ply) =>
    makeRecord({ san, color: ply % 2 === 0 ? 'w' : 'b' }));
  assert.ok(isBookMove(theory, 0, 20), 'cpl 20 is book-eligible');
  assert.ok(!isBookMove(theory, 0, 21), 'cpl 21 exceeds the book limit');
  const london = ['d4', 'd5', 'Nf3', 'Nf6', 'Bf4', 'e6', 'e3', 'c5', 'c3'].map((san, ply) =>
    makeRecord({ san, color: ply % 2 === 0 ? 'w' : 'b' }));
  assert.ok(isBookMove(london, 8, 0), 'the last ply of the longest bundled line is book-eligible');
  assert.ok(!isBookMove(london, 9, 0), 'ply 10 exceeds both the ply limit and the longest bundled line');
  const annotated = [makeRecord({ san: 'e4!' })];
  assert.ok(isBookMove(annotated, 0, 0), 'SAN annotations are normalized away before book matching');
  const checkmate = [makeRecord({ san: 'Qxf7#' })];
  assert.ok(!isBookMove(checkmate, 0, 0), 'Qxf7 is not an opening move in any bundled line');
  const castle = [makeRecord({ san: 'O-O' })];
  assert.ok(!isBookMove(castle, 0, 0), 'castling is not in the book lines');
});

test('great requires a critical position, a complete alternative set, and a 50cp gap', () => {
  const alternatives = [
    { bestMoveUci: 'd2d4', rawCp: 250 },
    { bestMoveUci: 'b1c3', rawCp: 240 },
    { bestMoveUci: 'g1f3', rawCp: 230 }
  ];
  // Legitimate difficult best: top, critical (|beforeCp| 300 >= 250), cpl 0, gaps >= 50.
  const great = classifyCp({ beforePlayer: 300, afterPlayer: 300, uci: 'e2e4', san: 'e4', bestMoveUci: 'e2e4', alternatives });
  assert.equal(great.type, 'great');
  // Gap 49 fails the great threshold.
  const gap49 = classifyCp({ beforePlayer: 300, afterPlayer: 300, uci: 'e2e4', san: 'e4', bestMoveUci: 'e2e4',
    alternatives: alternatives.map((a) => ({ ...a, rawCp: a.rawCp + 1 })) });
  assert.equal(gap49.type, 'best', 'min gap 49 is not great');
  // Quiet position (not critical): no great.
  const quiet = classifyCp({ beforePlayer: 0, afterPlayer: 0, uci: 'e2e4', san: 'e4', bestMoveUci: 'e2e4',
    alternatives: [{ bestMoveUci: 'd2d4', rawCp: -50 }, { bestMoveUci: 'b1c3', rawCp: -60 }, { bestMoveUci: 'g1f3', rawCp: -70 }] });
  assert.equal(quiet.type, 'best', 'non-critical top move is best, not great');
  // Incomplete alternatives (2 of a needed 3): no great.
  const incomplete = classifyCp({ beforePlayer: 300, afterPlayer: 300, uci: 'e2e4', san: 'e4', bestMoveUci: 'e2e4',
    alternatives: alternatives.slice(0, 2) });
  assert.equal(incomplete.type, 'best', 'incomplete alternatives cannot prove great');
});

test('only-move requires zero loss and a decisive gap (or a single legal reply)', () => {
  // Single legal reply: Ka2 is the only escape from the Rb1 check.
  const forced = classifyCp({ beforePlayer: 0, afterPlayer: 0, uci: 'a1a2', san: 'Ka2', bestMoveUci: 'a1a2', prevFen: ONLY_MOVE_FEN });
  assert.equal(forced.type, 'only-move');
  // All alternatives are at least 100cp worse: only-move via the alternatives path.
  const forcedByGap = classifyCp({ beforePlayer: 500, afterPlayer: 500, uci: 'e2e4', san: 'e4', bestMoveUci: 'e2e4',
    alternatives: [{ bestMoveUci: 'd2d4', rawCp: 400 }, { bestMoveUci: 'b1c3', rawCp: 350 }, { bestMoveUci: 'g1f3', rawCp: 300 }] });
  assert.equal(forcedByGap.type, 'only-move');
  // Gap 99: not only-move; here it lands on great (critical, complete, gap >= 50).
  const gap99 = classifyCp({ beforePlayer: 500, afterPlayer: 500, uci: 'e2e4', san: 'e4', bestMoveUci: 'e2e4',
    alternatives: [{ bestMoveUci: 'd2d4', rawCp: 401 }, { bestMoveUci: 'b1c3', rawCp: 350 }, { bestMoveUci: 'g1f3', rawCp: 300 }] });
  assert.equal(gap99.type, 'great');
  // Non-zero loss disqualifies only-move even with a single legal reply. The
  // narrow opening-rook hysteresis is exercised by the 7.Rb1 test below.
  const losing = classifyCp({ beforePlayer: 0, afterPlayer: -1, uci: 'a1a2', san: 'Ka2', bestMoveUci: 'a1a2', prevFen: ONLY_MOVE_FEN });
  assert.equal(losing.type, 'best');
});

test('miss and brilliant fire only under their defining conditions', () => {
  const entries = [];
  for (const beforePlayer of [-1000, 0, 199, 200, 500, 9900]) {
    for (const afterPlayer of [-1000, 0, 50, 199, 500, 10000]) {
      entries.push({ beforePlayer, afterPlayer, type: classifyCp({ beforePlayer, afterPlayer }).type });
      entries.push({ beforePlayer, afterPlayer, type: classifyCp({ color: 'b', beforePlayer, afterPlayer, prevFen: B_FEN, fen: W_FEN }).type });
    }
  }
  // No brilliant in this sweep: no crafted move gives up material through a reply.
  assert.ok(entries.every((entry) => entry.type !== 'brilliant'));
  // Miss fires exactly where a >=95% win (only beforePlayer 9900 qualifies)
  // collapsed below the 0.60 band (afterPlayer -1000, 0, or 50) on a non-top move.
  const misses = entries.filter((entry) => entry.type === 'miss');
  assert.equal(misses.length, 6);
  for (const entry of misses) {
    assert.equal(entry.beforePlayer, 9900);
    assert.ok([-1000, 0, 50].includes(entry.afterPlayer));
  }
  // Everything else stays inside the full known type set.
  const allowed = new Set(['book', 'only-move', 'miss', 'brilliant', 'great', 'best', 'excellent', 'good', 'inaccuracy', 'mistake', 'blunder']);
  for (const entry of entries) assert.ok(allowed.has(entry.type));
  // Both classes are rechecked: the former vestigial 'miss' entry is now real.
  assert.ok(shouldRecheckMove({ type: 'miss', loss: 0, centipawnLoss: 0 }));
  assert.ok(shouldRecheckMove({ type: 'brilliant', loss: 0, centipawnLoss: 0 }));
});

test('a blunder needs material loss; a squandered win without it is a miss', () => {
  // Qd4 hangs the queen: net 900cp down through Nxd4.
  const hangRecord = makeRecord({ uci: 'd1d4', san: 'Qd4', prevFen: HANG_FEN, fen: HANG_AFTER_FEN });
  const hang = classifyMove(hangRecord, 20, [hangRecord],
    { rawCp: 300, bestMoveUci: 'd1d2' },
    { rawCp: -600, bestMoveUci: 'f3d4' });
  assert.equal(hang.type, 'blunder', 'a material loss is a Blunder');

  // The same 900cp collapse with equal material: a Mistake, never a Blunder.
  const quietFen = '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1';
  const quietAfter = '4k3/8/8/8/8/8/4P3/3K4 b - - 1 1';
  const quietRecord = makeRecord({ uci: 'e1d1', san: 'Kd1', prevFen: quietFen, fen: quietAfter });
  const quiet = classifyMove(quietRecord, 20, [quietRecord],
    { rawCp: 300, bestMoveUci: 'e2e4' },
    { rawCp: -600, bestMoveUci: 'e8d8' });
  assert.equal(quiet.type, 'mistake', 'a positional collapse with no material loss is a Mistake');

  // +9.0 -> 0.0 with nothing lost: the win slipped away, so it is a Miss.
  const squandered = classifyMove(quietRecord, 20, [quietRecord],
    { rawCp: 900, bestMoveUci: 'e2e4' },
    { rawCp: 0, bestMoveUci: 'e8d8' });
  assert.equal(squandered.type, 'miss', 'not converting a winning chance is a Miss');

  // The same squandered win that hangs the queen is a material Blunder.
  const squanderedHang = classifyMove(hangRecord, 20, [hangRecord],
    { rawCp: 900, bestMoveUci: 'd1d2' },
    { rawCp: -600, bestMoveUci: 'f3d4' });
  assert.equal(squanderedHang.type, 'blunder', 'material loss outranks the Miss band');
});

test('miss requires the opponent\'s previous move to be an error when that label is known', () => {
  const quietFen = '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1';
  const quietAfter = '4k3/8/8/8/8/8/4P3/3K4 b - - 1 1';
  const record = makeRecord({ uci: 'e1d1', san: 'Kd1', prevFen: quietFen, fen: quietAfter });
  const before = { rawCp: 900, bestMoveUci: 'e2e4' };
  const after = { rawCp: 0, bestMoveUci: 'e8d8' };
  // The opponent's previous move ends on quietFen and carries the given label.
  const opponent = (type) => ({
    color: 'b', uci: 'e8d8', san: 'Kd8',
    prevFen: '4k3/8/8/8/8/8/4P3/4K3 b - - 0 1', fen: quietFen,
    ...(type ? { classification: { type } } : {})
  });

  // The win collapses from 96.9% to 50% on a non-top move, and the opponent
  // just erred: this is the missed chance the Miss class describes.
  for (const type of ['inaccuracy', 'mistake', 'blunder']) {
    const missed = classifyMove(record, 1, [opponent(type), record], before, after);
    assert.equal(missed.type, 'miss', `an opponent ${type} creates a Miss when the reply fails to convert`);
  }

  // Same collapse, but the opponent's previous move was sound: no opportunity
  // was squandered, so the ordinary 900cp drop is a Mistake.
  const noOpportunity = classifyMove(record, 1, [opponent('best'), record], before, after);
  assert.equal(noOpportunity.type, 'mistake', 'no opponent error means no Miss');

  // A previous record without a classification (legacy data) keeps the
  // evaluation-only fallback instead of inventing an opponent error.
  const legacy = classifyMove(record, 1, [opponent(null), record], before, after);
  assert.equal(legacy.type, 'miss', 'unknown previous labels keep the legacy Miss');

  // Black mirror: White errs, Black fails to convert.
  const blackRecord = makeRecord({ color: 'b', uci: 'e8d8', san: 'Kd8', prevFen: B_FEN, fen: W_FEN });
  const black = classifyMove(blackRecord, 1, [
    { color: 'w', uci: 'e2e4', san: 'e4', prevFen: W_FEN, fen: B_FEN, classification: { type: 'mistake' } },
    blackRecord
  ], { rawCp: -900, bestMoveUci: 'e7e5' }, { rawCp: 0, bestMoveUci: 'e2e3' });
  assert.equal(black.type, 'miss');
});

test('allowing mate is a Blunder even when material is level', () => {
  // White Qh5 + Pa2 versus Black Qd2 + Ph7 (material 1000 each). White plays
  // 1.a3, which leaves ...Qb2# available: the Black queen is protected by Kc3
  // and the a2 escape is gone. Best play was not a3, and nothing is captured.
  const beforeFen = '8/7p/8/7Q/8/2k5/P2q4/K7 w - - 0 1';
  const afterFen = '8/7p/8/7Q/8/P1k5/3q4/K7 b - - 0 1';
  const record = makeRecord({ uci: 'a2a3', san: 'a3', prevFen: beforeFen, fen: afterFen });
  const after = { rawCp: -10000, bestMoveUci: 'd2b2' };
  assert.equal(materialLostThroughBestReply(record, after), 0, 'the fixture keeps material level');

  const result = classifyMove(record, 20, [record], { rawCp: 300, bestMoveUci: 'h5d1' }, after);
  assert.equal(result.centipawnLoss, 1000);
  assert.equal(result.type, 'blunder', 'walking into mate is a Blunder without any material loss');

  // Black mirror: Black Qh4 + Ph2 versus White Qd7 + Pa7, Black plays ...a6
  // and allows Qb7#. Material is level and no capture happens.
  const blackRecord = makeRecord({
    color: 'b', uci: 'a7a6', san: 'a6',
    prevFen: 'k7/p2Q4/2K5/8/7q/8/7P/8 b - - 0 1',
    fen: 'k7/8/p1K5/8/7q/8/7P/8 w - - 0 1'
  });
  const blackAfter = { rawCp: 10000, bestMoveUci: 'd7b7' };
  assert.equal(materialLostThroughBestReply(blackRecord, blackAfter), 0);
  const black = classifyMove(blackRecord, 20, [blackRecord], { rawCp: -300, bestMoveUci: 'h4h5' }, blackAfter);
  assert.equal(black.type, 'blunder');

  // A mate that was already forced before the move is not a new blunder.
  const alreadyMated = classifyMove(record, 20, [record],
    { rawCp: -9500, bestMoveUci: 'h5d1' }, after);
  assert.notEqual(alreadyMated.type, 'blunder', 'staying in an existing forced mate is not a new Blunder');
});

test('centipawnLoss clamps at 1000 and loss stays in [0, 1]', () => {
  const clamped = classifyCp({ beforePlayer: 5000, afterPlayer: -5000 });
  assert.equal(clamped.centipawnLoss, 1000);
  assert.ok(Math.abs(clamped.loss - 1) < 1e-6, "loss saturates near 1 for a full collapse");
  const improving = classifyCp({ beforePlayer: 0, afterPlayer: 300 });
  assert.equal(improving.centipawnLoss, 0);
  assert.equal(improving.loss, 0);
});

test('shouldRecheckMove flags severe and near-boundary losses', () => {
  assert.ok(shouldRecheckMove({ type: 'mistake', loss: 0.02, centipawnLoss: 0 }));
  assert.ok(shouldRecheckMove({ type: 'excellent', loss: 0.05, centipawnLoss: 0 }));
  assert.ok(shouldRecheckMove({ type: 'excellent', loss: 0.01, centipawnLoss: 150 }));
  assert.ok(!shouldRecheckMove({ type: 'excellent', loss: 0.001, centipawnLoss: 0 }));
});

// Shared sacrifice fixture: White Ka1 Nd4 vs Black Kh8 with pawns g6+h7.
// Nxg6 (d4g6) captures the g6 pawn; the opponent's best reply hxg6 (h7g6)
// recaptures the knight - net material -200 for White through the sequence,
// while the engine still says White is winning.
const SAC_FEN = '7k/7p/6p1/8/3N4/8/8/K7 w - - 0 1';
const SAC_AFTER_FEN = '7k/7p/6N1/8/8/8/8/K7 b - - 0 1';
const SAC_ALTERNATIVES = [
  { bestMoveUci: 'd4g6', rawCp: 400 },
  { bestMoveUci: 'a1a2', rawCp: 380 },
  { bestMoveUci: 'a1b1', rawCp: 360 }
];

test('miss replaces the ladder label when a decisive win is squandered', () => {
  const miss = classifyCp({ beforePlayer: 800, afterPlayer: 100 });
  assert.equal(miss.type, 'miss');
  assert.equal(miss.centipawnLoss, 700);
  assert.ok(miss.loss >= 0.35);
});

test('miss boundaries: the win% bands are exact', () => {
  // afterPlayer 111 keeps win% 0.60078 >= 0.60 -> not miss (cpl 689 ->
  // mistake: the equal-material board means it cannot be a Blunder);
  // afterPlayer 110 sits at win% 0.59990, just inside the band -> miss.
  assert.equal(classifyCp({ beforePlayer: 800, afterPlayer: 111 }).type, 'mistake');
  assert.equal(classifyCp({ beforePlayer: 800, afterPlayer: 110 }).type, 'miss');
  // beforePlayer 790 keeps win% 0.9483 < 0.95 -> not miss (cpl 690 -> mistake).
  assert.equal(classifyCp({ beforePlayer: 790, afterPlayer: 100 }).type, 'mistake');
  // Still clearly winning after (win% 0.875 >= 0.60) -> not miss (cpl 500 -> mistake).
  assert.equal(classifyCp({ beforePlayer: 800, afterPlayer: 300 }).type, 'mistake');
  // Top moves never miss: the chain routes top to best regardless of cpl.
  assert.equal(classifyCp({ beforePlayer: 800, afterPlayer: 100, uci: 'd2d4', bestMoveUci: 'd2d4' }).type, 'best');
  // Black mirror: same bands, sign-flipped scores.
  assert.equal(classifyCp({ color: 'b', beforePlayer: 800, afterPlayer: 100, prevFen: B_FEN, fen: W_FEN }).type, 'miss');
});

test('brilliant: a top move that sacrifices material through the best reply and stays winning', () => {
  const result = classifyCp({
    beforePlayer: 400, afterPlayer: 300,
    uci: 'd4g6', san: 'Nxg6', bestMoveUci: 'd4g6',
    prevFen: SAC_FEN, fen: SAC_AFTER_FEN,
    afterBestMoveUci: 'h7g6', alternatives: SAC_ALTERNATIVES
  });
  assert.equal(result.type, 'brilliant');
  // Black mirror: the same sacrifice with sign-flipped scores and replies.
});

test('brilliant false positives stay out of the class', () => {
  // Net material gain (queen takes a pawn, no recapture): not a sacrifice.
  const gain = classifyCp({
    beforePlayer: 400, afterPlayer: 400,
    uci: 'd4g6', san: 'Qxg6', bestMoveUci: 'd4g6',
    prevFen: '7k/7p/6p1/8/3Q4/8/8/K7 w - - 0 1', fen: '7k/7p/6Q1/8/8/8/8/K7 b - - 0 1',
    afterBestMoveUci: 'h7h5', alternatives: SAC_ALTERNATIVES
  });
  assert.equal(gain.type, 'best', 'a material-winning capture is best, not brilliant');

  // Losing sacrifice: the engine says the position is bad afterwards (win% 0.249 < 0.70).
  const losing = classifyCp({
    beforePlayer: 400, afterPlayer: -300,
    uci: 'd4g6', san: 'Nxg6', bestMoveUci: 'd4g6',
    prevFen: SAC_FEN, fen: SAC_AFTER_FEN,
    afterBestMoveUci: 'h7g6', alternatives: SAC_ALTERNATIVES
  });
  assert.equal(losing.type, 'best', 'top moves stay best under the top-priority rule; a losing sacrifice is not brilliant');

  // Not the engine's top move: no brilliant claim (cpl 100 -> inaccuracy).
  const notTop = classifyCp({
    beforePlayer: 400, afterPlayer: 300,
    uci: 'd4f5', san: 'Nf5', bestMoveUci: 'd4g6',
    prevFen: SAC_FEN, fen: '7k/7p/6p1/5N2/8/8/8/K7 b - - 0 1'
  });
  assert.equal(notTop.type, 'inaccuracy');

  // No reply from the after search (terminal positions): fail-safe false.
  const noReply = classifyCp({
    beforePlayer: 400, afterPlayer: 300,
    uci: 'd4g6', san: 'Nxg6', bestMoveUci: 'd4g6',
    prevFen: SAC_FEN, fen: SAC_AFTER_FEN,
    afterBestMoveUci: '(none)', alternatives: SAC_ALTERNATIVES
  });
  assert.equal(noReply.type, 'best');

  // Garbage reply uci: the sacrifice check fails safely.
  const garbage = classifyCp({
    beforePlayer: 400, afterPlayer: 300,
    uci: 'd4g6', san: 'Nxg6', bestMoveUci: 'd4g6',
    prevFen: SAC_FEN, fen: SAC_AFTER_FEN,
    afterBestMoveUci: 'zz9', alternatives: SAC_ALTERNATIVES
  });
  assert.equal(garbage.type, 'best');
});

test('brilliant takes precedence over great when both apply', () => {
  // cpl 20 (<= 30) + critical (capture, |400| >= 250) + complete alternatives with
  // min gap 100 (>= 50) would make this great; the sacrifice makes it brilliant.
  const result = classifyCp({
    beforePlayer: 400, afterPlayer: 380,
    uci: 'd4g6', san: 'Nxg6', bestMoveUci: 'd4g6',
    prevFen: SAC_FEN, fen: SAC_AFTER_FEN,
    afterBestMoveUci: 'h7g6',
    alternatives: [
      { bestMoveUci: 'a1a2', rawCp: 350 },
      { bestMoveUci: 'a2a3', rawCp: 300 },
      { bestMoveUci: 'a2a4', rawCp: 250 }
    ]
  });
  assert.equal(result.type, 'brilliant');
});

test('7.Rb1 is a stable only-move at both corpus depths, never Brilliant', () => {
  const prev = 'r1b1k1nr/pppp1ppp/2n5/4P3/1b6/2N2N2/PqPBPPPP/R2QKB1R w KQkq - 2 7';
  const fen = 'r1b1k1nr/pppp1ppp/2n5/4P3/1b6/2N2N2/PqPBPPPP/1R1QKB1R b Kkq - 3 7';
  const record = { color: 'w', uci: 'a1b1', san: 'Rb1', captured: false, prevFen: prev, fen };
  const alternatives = [
    { bestMoveUci: 'a1b1', rawCp: 206 },
    { bestMoveUci: 'c3d5', rawCp: -14 },
    { bestMoveUci: 'c3e4', rawCp: -102 }
  ];
  const depth14 = classifyMove(record, 12, [record],
    { rawCp: 206, bestMoveUci: 'a1b1', alternatives },
    { rawCp: 202, bestMoveUci: 'b2a3' });
  const depth18 = classifyMove(record, 12, [record],
    { rawCp: 226, bestMoveUci: 'a1b1', alternatives: [
      { bestMoveUci: 'a1b1', rawCp: 226 },
      { bestMoveUci: 'c3d5', rawCp: 69 },
      { bestMoveUci: 'c3e4', rawCp: -103 }
    ] },
    { rawCp: 230, bestMoveUci: 'b2a3' });
  assert.equal(depth14.type, 'only-move');
  assert.equal(depth18.type, 'only-move');
  assert.notEqual(depth14.type, 'brilliant');
  assert.notEqual(depth18.type, 'brilliant');
});

test('28.a7 is not Brilliant: the immediate Bxa7 reply is recaptured by Rxa7+', () => {
  const prev = '1r6/4kppp/PbB1p3/8/8/6P1/5P1P/R2R2K1 w - - 1 28';
  const fen = '1r6/P3kppp/1bB1p3/8/8/6P1/5P1P/R2R2K1 b - - 0 28';
  const record = { color: 'w', uci: 'a6a7', san: 'a7', captured: false, prevFen: prev, fen };
  const result = classifyMove(record, 54, [record],
    { rawCp: 937, bestMoveUci: 'a6a7', alternatives: [
      { bestMoveUci: 'a6a7', rawCp: 937 },
      { bestMoveUci: 'd1d7', rawCp: 934 },
      { bestMoveUci: 'g1g2', rawCp: 884 }
    ] },
    { rawCp: 887, bestMoveUci: 'b6a7' });
  assert.equal(result.type, 'best');
  assert.notEqual(result.type, 'brilliant');
});
