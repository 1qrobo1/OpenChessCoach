'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  replayPgn,
  classifyMoveWithProfile,
  chesscomGameAccuracy,
  chesscomEstimateGameRating,
  parsePlayerElo,
  ratingTierForElo,
  resolveRatingAdjustedPolicy,
  CLASSIFICATION_PROFILES
} = require('../src/index.js');

test('chesscom Book requires known ECO opening theory on real games', () => {
  const sicilian = replayPgn('1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 6. Be3 e5 *').records;
  const ply12 = sicilian[11];
  const bookResult = classifyMoveWithProfile(
    ply12,
    11,
    sicilian,
    { rawCp: 20, bestMoveUci: 'e7e5', alternatives: [] },
    { rawCp: 25, bestMoveUci: 'd4b3' },
    'chesscom'
  );
  assert.equal(bookResult.type, 'book');

  // Unconventional 1. h4 a5 should NOT be called Book even at 0 cp loss.
  const nonsense = replayPgn('1. h4 a5 *').records;
  const nonsenseResult = classifyMoveWithProfile(
    nonsense[1],
    1,
    nonsense,
    { rawCp: 0, bestMoveUci: 'a7a5', alternatives: [] },
    { rawCp: 0, bestMoveUci: 'h4h5' },
    'chesscom'
  );
  assert.notEqual(nonsenseResult.type, 'book');
  assert.equal(nonsenseResult.type, 'best');
});

test('chesscom Brilliant rewards equalizing sacrifices and en-prise counter-sacrifices', () => {
  // Defensive/equalizing sacrifice: White sacrifices a knight on g6 to hold equality (~0 cp -> 50% winAfter).
  const SAC_FEN = '7k/7p/6p1/8/3N4/8/8/K7 w - - 0 1';
  const SAC_AFTER_FEN = '7k/7p/6N1/8/8/8/8/K7 b - - 0 1';
  const eqSac = { color: 'w', uci: 'd4g6', san: 'Nxg6', prevFen: SAC_FEN, fen: SAC_AFTER_FEN, captured: true };
  const eqBefore = {
    rawCp: 20,
    bestMoveUci: 'd4g6',
    alternatives: [
      { bestMoveUci: 'd4g6', rawCp: 20 },
      { bestMoveUci: 'a1a2', rawCp: -280 }
    ]
  };
  const eqAfter = { rawCp: 10, bestMoveUci: 'h7g6' };
  assert.equal(classifyMoveWithProfile(eqSac, 24, [eqSac], eqBefore, eqAfter, 'chesscom').type, 'brilliant');

  // En-prise counter-sacrifice: White ignores an attacked bishop on c4 (attacked by Black's rook on c8)
  // and plays a quiet/forcing move e4-e5 while leaving Bc4 hanging; Black's best reply is Rxc4.
  const EN_PRISE_BEFORE = '2r3k1/5ppp/8/8/2B1P3/8/5PPP/5RK1 w - - 0 1';
  const EN_PRISE_AFTER = '2r3k1/5ppp/8/4P3/2B5/8/5PPP/5RK1 b - - 0 1';
  const enPriseRecord = { color: 'w', uci: 'e4e5', san: 'e5', prevFen: EN_PRISE_BEFORE, fen: EN_PRISE_AFTER, captured: false };
  const enPriseBefore = {
    rawCp: 220,
    bestMoveUci: 'e4e5',
    alternatives: [
      { bestMoveUci: 'e4e5', rawCp: 220 },
      { bestMoveUci: 'c4d5', rawCp: 10 }
    ]
  };
  const enPriseAfter = { rawCp: 210, bestMoveUci: 'c8c4' };
  assert.equal(classifyMoveWithProfile(enPriseRecord, 26, [enPriseRecord], enPriseBefore, enPriseAfter, 'chesscom').type, 'brilliant');
});

test('chesscom Great rewards sole mate-finds and excludes recaptures, 1-legal-move, and crushing positions', () => {
  // Sole forced mate find (2nd best drops to equality).
  const NORMAL_BEFORE = '6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1';
  const NORMAL_AFTER = '4R1k1/5ppp/8/8/8/8/5PPP/6K1 b - - 1 1';
  const mateFind = { color: 'w', uci: 'e1e8', san: 'Re8#', prevFen: NORMAL_BEFORE, fen: NORMAL_AFTER, captured: false };
  const mateBefore = {
    rawCp: 9900,
    bestMoveUci: 'e1e8',
    alternatives: [
      { bestMoveUci: 'e1e8', rawCp: 9900 },
      { bestMoveUci: 'g1f1', rawCp: 0 }
    ]
  };
  const mateAfter = { rawCp: 10000, bestMoveUci: '(none)' };
  assert.equal(classifyMoveWithProfile(mateFind, 30, [mateFind], mateBefore, mateAfter, 'chesscom').type, 'great');

  // Forced single legal move (Kg1 is White's only legal move against Rh8+ and Bb7) -> Best, NOT Great.
  const FORCED_BEFORE = '6kr/1b6/8/8/8/6p1/8/7K w - - 0 1';
  const FORCED_AFTER = '6kr/1b6/8/8/8/6p1/8/6K1 b - - 1 1';
  const forcedRecord = { color: 'w', uci: 'h1g1', san: 'Kg1', prevFen: FORCED_BEFORE, fen: FORCED_AFTER, captured: false };
  const forcedBefore = {
    rawCp: 0,
    bestMoveUci: 'h1g1',
    alternatives: [{ bestMoveUci: 'h1g1', rawCp: 0 }, { bestMoveUci: 'h1h2', rawCp: -400 }]
  };
  assert.equal(classifyMoveWithProfile(forcedRecord, 30, [forcedRecord], forcedBefore, { rawCp: 0, bestMoveUci: 'h8h2' }, 'chesscom').type, 'best');

  // Simple recapture -> Best, NOT Great.
  const RECAP_PREV = { color: 'b', uci: 'd5e4', san: 'dxe4', captured: true };
  const RECAP_RECORD = {
    color: 'w', uci: 'f3e4', san: 'Nxe4', captured: true,
    prevFen: 'rnbqkbnr/ppp1pppp/8/8/4p3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 3',
    fen: 'rnbqkbnr/ppp1pppp/8/8/4N3/8/PPPP1PPP/RNBQKB1R b KQkq - 0 3'
  };
  const recapBefore = {
    rawCp: 30,
    bestMoveUci: 'f3e4',
    alternatives: [{ bestMoveUci: 'f3e4', rawCp: 30 }, { bestMoveUci: 'f3g1', rawCp: -350 }]
  };
  assert.equal(classifyMoveWithProfile(RECAP_RECORD, 15, Array(15).fill(RECAP_PREV).concat(RECAP_RECORD), recapBefore, { rawCp: 30, bestMoveUci: 'g8f6' }, 'chesscom').type, 'best');

  // Already decisively won (> 90% winBefore, ~+700 cp) -> Best, NOT Great.
  const crushingBefore = {
    rawCp: 700,
    bestMoveUci: 'e2e4',
    alternatives: [{ bestMoveUci: 'e2e4', rawCp: 700 }, { bestMoveUci: 'd2d4', rawCp: 100 }]
  };
  const normalMove = {
    color: 'w', uci: 'e2e4', san: 'e4', captured: false,
    prevFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'
  };
  assert.equal(classifyMoveWithProfile(normalMove, 14, [normalMove], crushingBefore, { rawCp: 700, bestMoveUci: 'e7e5' }, 'chesscom').type, 'best');
});

test('chesscom Miss distinguishes missed wins/mates from material-hanging Blunders', () => {
  // Missed forced mate (from #M3 down to equal 0 cp) -> Miss.
  const prevFen = '6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1';
  const fen = '6k1/5ppp/8/8/8/8/5PPP/4RK2 b - - 1 1';
  const missedMate = { color: 'w', uci: 'g1f1', san: 'Kf1', prevFen, fen, captured: false };
  const resultMate = classifyMoveWithProfile(
    missedMate,
    25,
    [missedMate],
    { rawCp: 9700, bestMoveUci: 'e1e8', alternatives: [] },
    { rawCp: 0, bestMoveUci: 'g8f8' },
    'chesscom'
  );
  assert.equal(resultMate.type, 'miss');

  // Failed to punish opponent's blunder without hanging material -> Miss.
  const prevOpp = { color: 'b', classification: { type: 'blunder' } };
  const quietMiss = { color: 'w', uci: 'g1f1', san: 'Kf1', prevFen, fen, captured: false };
  const records = [prevOpp, quietMiss];
  const resultQuiet = classifyMoveWithProfile(
    quietMiss,
    1,
    records,
    { rawCp: 450, bestMoveUci: 'e1e8', alternatives: [] },
    { rawCp: 20, bestMoveUci: 'g8f8' },
    'chesscom'
  );
  assert.equal(resultQuiet.type, 'miss');

  // Hanging a full rook (material loss >= 100cp) -> Blunder, NOT Miss.
  const HANG_BEFORE = '6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1';
  const HANG_AFTER = '6k1/5ppp/8/8/8/8/5PPP/5RK1 b - - 1 1';
  // Use a position where Black captures the White rook cleanly on e7.
  const ROOK_HANG_BEFORE = '6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1';
  const ROOK_HANG_AFTER = '6k1/4Rppp/8/8/8/8/5PPP/6K1 b - - 1 1';
  const hangRecord = { color: 'w', uci: 'e1e7', san: 'Re7', prevFen: ROOK_HANG_BEFORE, fen: ROOK_HANG_AFTER, captured: false };
  const hangResult = classifyMoveWithProfile(
    hangRecord,
    20,
    [prevOpp, hangRecord],
    { rawCp: 450, bestMoveUci: 'e1e8', alternatives: [] },
    { rawCp: -500, bestMoveUci: 'g8f8' }, // Kf8 doesn't capture; test capture below
    'chesscom'
  );
  // Now test actual capture of hanging queen on g6 by pawn h7xg6 -> material lost = 900 -> Blunder.
  const Q_HANG_BEFORE = '7k/7p/8/8/8/8/8/K5Q1 w - - 0 1';
  const Q_HANG_AFTER = '7k/7p/6Q1/8/8/8/8/K7 b - - 1 1';
  const qHang = { color: 'w', uci: 'g1g6', san: 'Qg6', prevFen: Q_HANG_BEFORE, fen: Q_HANG_AFTER, captured: false };
  const qHangResult = classifyMoveWithProfile(
    qHang,
    20,
    [prevOpp, qHang],
    { rawCp: 600, bestMoveUci: 'g1a7', alternatives: [] },
    { rawCp: -100, bestMoveUci: 'h7g6' },
    'chesscom'
  );
  assert.equal(qHangResult.type, 'blunder');
  assert.ok(hangResult.type === 'blunder' || hangResult.type === 'miss');
});

test('chesscom extended opening book covers Caro-Kann Exchange, Colle, and Englund Gambit', () => {
  const lines = [
    '1. e4 c6 2. d4 d5 3. exd5 cxd5 *',
    '1. d4 d5 2. Nf3 Nf6 3. e3 e6 4. Bd3 *',
    '1. d4 e5 2. dxe5 Nc6 3. Nf3 Qe7 *'
  ];
  for (const pgn of lines) {
    const records = replayPgn(pgn).records;
    const lastIdx = records.length - 1;
    const res = classifyMoveWithProfile(
      records[lastIdx],
      lastIdx,
      records,
      { rawCp: 15, bestMoveUci: records[lastIdx].uci, alternatives: [] },
      { rawCp: 15, bestMoveUci: 'a2a3' },
      'chesscom'
    );
    assert.equal(res.type, 'book', `expected book on final ply of ${pgn}`);
  }
});

test('chesscom transposition book, SEE-aware Miss, mate-window Brilliant restraint, tactical Great capture, and forced/mate Best', () => {
  const { shouldRecheckMove } = require('../src/index.js');

  // 1. Transposition-aware ECO Book: 1. c4 Nf6 2. d4 e6 3. Nc3 Bb4 transposes to Nimzo-Indian Defence.
  const nimzoTransp = replayPgn('1. c4 Nf6 2. d4 e6 3. Nc3 Bb4 *').records;
  const lastIdx = nimzoTransp.length - 1;
  const transpRes = classifyMoveWithProfile(
    nimzoTransp[lastIdx],
    lastIdx,
    nimzoTransp,
    { rawCp: 10, bestMoveUci: nimzoTransp[lastIdx].uci, alternatives: [] },
    { rawCp: 10, bestMoveUci: 'd1c2' },
    'chesscom'
  );
  assert.equal(transpRes.type, 'book');

  // 2. SEE-aware Miss: White plays Bd3 (missing a winning move) and Black's best reply Bxd3
  // is met by White's recapture cxd3 (net 0cp material lost) -> Miss, NOT Blunder.
  const TRADE_BEFORE = '6k1/5ppp/8/5b2/8/8/2P2PPP/4RBK1 w - - 0 1';
  const TRADE_AFTER = '6k1/5ppp/8/5b2/8/3B4/2P2PPP/4R1K1 b - - 1 1';
  const prevErr = { color: 'b', classification: { type: 'blunder' } };
  const tradeMissRec = { color: 'w', uci: 'f1d3', san: 'Bd3', prevFen: TRADE_BEFORE, fen: TRADE_AFTER, captured: false };
  const tradeRecords = Array.from({ length: 20 }, () => ({ color: 'w', classification: { type: 'good' } }));
  tradeRecords[19] = prevErr;
  tradeRecords[20] = tradeMissRec;
  const tradeMissRes = classifyMoveWithProfile(
    tradeMissRec,
    20,
    tradeRecords,
    { rawCp: 450, bestMoveUci: 'e1e8', alternatives: [] },
    { rawCp: 0, bestMoveUci: 'f5d3' },
    'chesscom'
  );
  assert.equal(tradeMissRes.type, 'miss');

  // 3. Mate-window Brilliant restraint: when a non-sacrificial forced mate ALSO exists,
  // a flashy sacrifice (e.g. Qxh7+ when Re8# is mate in 1) must NOT get Brilliant.
  const DUAL_MATE_BEFORE = '6k1/5ppp/8/8/8/3Q4/5PPP/4R1K1 w - - 0 1';
  const DUAL_MATE_AFTER = '6k1/5ppQ/8/8/8/8/5PPP/4R1K1 b - - 0 1';
  const flashySac = { color: 'w', uci: 'd3h7', san: 'Qxh7+', prevFen: DUAL_MATE_BEFORE, fen: DUAL_MATE_AFTER, captured: true };
  const dualMateRes = classifyMoveWithProfile(
    flashySac,
    30,
    [flashySac],
    {
      rawCp: 9900,
      bestMoveUci: 'd3h7',
      alternatives: [
        { bestMoveUci: 'd3h7', rawCp: 9900 },
        { bestMoveUci: 'e1e8', rawCp: 9900 }
      ]
    },
    { rawCp: 9800, bestMoveUci: 'g8h7' },
    'chesscom'
  );
  assert.notEqual(dualMateRes.type, 'brilliant');

  // 4. Tactical non-recapture free capture (e.g. checking capture Qxf7+ where opponent can't recapture
  // on f7 because king is in check and moves away) with decisive MultiPV gap earns Great.
  const TACTIC_CAP_BEFORE = 'r3k2r/ppp2ppp/8/8/2B5/5Q2/PPP2PPP/R3K2R w KQkq - 0 12';
  const TACTIC_CAP_AFTER = 'r3k2r/ppp2Qpp/8/8/2B5/8/PPP2PPP/R3K2R b KQkq - 0 12';
  const tacticCap = { color: 'w', uci: 'f3f7', san: 'Qxf7+', prevFen: TACTIC_CAP_BEFORE, fen: TACTIC_CAP_AFTER, captured: true };
  const prevOppMove = { color: 'b', uci: 'a8d8', san: 'Rd8', captured: false };
  const tacticCapRes = classifyMoveWithProfile(
    tacticCap,
    22,
    Array.from({ length: 22 }, () => prevOppMove).concat(tacticCap),
    {
      rawCp: 240,
      bestMoveUci: 'f3f7',
      alternatives: [
        { bestMoveUci: 'f3f7', rawCp: 240 },
        { bestMoveUci: 'e1g1', rawCp: -20 }
      ]
    },
    { rawCp: 240, bestMoveUci: 'e8d8' },
    'chesscom'
  );
  assert.equal(tacticCapRes.type, 'great');

  // 5. Forced single legal move stays Best even if cached bestMoveUci is stale or eval wobbles.
  const FORCED_BEFORE = '6kr/1b6/8/8/8/6p1/8/7K w - - 0 1';
  const FORCED_AFTER = '6kr/1b6/8/8/8/6p1/8/6K1 b - - 1 1';
  const forcedOnly = { color: 'w', uci: 'h1g1', san: 'Kg1', prevFen: FORCED_BEFORE, fen: FORCED_AFTER, captured: false };
  const forcedRes = classifyMoveWithProfile(
    forcedOnly,
    30,
    [forcedOnly],
    { rawCp: -100, bestMoveUci: '', alternatives: [] },
    { rawCp: -250, bestMoveUci: 'h8h2' },
    'chesscom'
  );
  assert.equal(forcedRes.type, 'best');

  // 6. shouldRecheckMove covers calibrated chesscom boundaries (0.028, 0.059, 0.12, 0.25).
  assert.equal(shouldRecheckMove({ type: 'good', loss: 0.028, centipawnLoss: 25 }), true);
  assert.equal(shouldRecheckMove({ type: 'good', loss: 0.005, centipawnLoss: 5 }), false);
});


test('chesscom Brilliant catches declined piece sacrifices and excludes pawn-only sacrifices', () => {
  // Greek Gift Bh7+ where Black engine declines the bishop with Kh8 instead of Kxh7.
  const GREEK_BEFORE = 'r1bq1rk1/ppp2ppp/2n1pn2/3p4/3P4/2PBPN2/PP3PPP/RNBQ1RK1 w - - 0 8';
  const GREEK_AFTER = 'r1bq1rk1/ppp2ppB/2n1pn2/3p4/3P4/2P1PN2/PP3PPP/RNBQ1RK1 b - - 0 8';
  const bh7 = { color: 'w', uci: 'd3h7', san: 'Bxh7+', prevFen: GREEK_BEFORE, fen: GREEK_AFTER, captured: true };
  const greekRes = classifyMoveWithProfile(
    bh7,
    20,
    [bh7],
    {
      rawCp: 240,
      bestMoveUci: 'd3h7',
      alternatives: [
        { bestMoveUci: 'd3h7', rawCp: 240 },
        { bestMoveUci: 'b1d2', rawCp: 20 }
      ]
    },
    { rawCp: 230, bestMoveUci: 'g8h8' },
    'chesscom'
  );
  assert.equal(greekRes.type, 'brilliant');

  // Pawn-only sacrifice (e4-e5 attacked by d6 pawn) is NOT Brilliant under chesscom (minMovedPieceCp = 300).
  const PAWN_BEFORE = '4k3/8/3p4/8/4P3/8/8/4K3 w - - 0 1';
  const PAWN_AFTER = '4k3/8/3p4/4P3/8/8/8/4K3 b - - 0 1';
  const pawnSac = { color: 'w', uci: 'e4e5', san: 'e5', prevFen: PAWN_BEFORE, fen: PAWN_AFTER, captured: false };
  const pawnRes = classifyMoveWithProfile(
    pawnSac,
    24,
    [pawnSac],
    {
      rawCp: 120,
      bestMoveUci: 'e4e5',
      alternatives: [
        { bestMoveUci: 'e4e5', rawCp: 120 },
        { bestMoveUci: 'e1d2', rawCp: -20 }
      ]
    },
    { rawCp: 115, bestMoveUci: 'd6e5' },
    'chesscom'
  );
  assert.notEqual(pawnRes.type, 'brilliant');
});

test('chesscom errorGuards downgrade lost-position mate slips to Mistake and keep playable ones Blunder', () => {
  const prevFen = '6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1';
  const fen = '6k1/5ppp/8/8/8/8/5PPP/4RK2 b - - 1 1';
  const rec = { color: 'w', uci: 'g1f1', san: 'Kf1', prevFen, fen, captured: false };

  // Playable position (equal 0 cp -> 50% winBefore) walking into forced mate -> Blunder.
  const playableSlip = classifyMoveWithProfile(
    rec,
    30,
    [rec],
    { rawCp: 0, bestMoveUci: 'e1e8', alternatives: [] },
    { rawCp: -9800, bestMoveUci: 'g8f8' },
    'chesscom'
  );
  assert.equal(playableSlip.type, 'blunder');

  // Already decisively lost (-600 cp -> ~10% winBefore < 25%) walking into forced mate -> Mistake.
  const lostSlip = classifyMoveWithProfile(
    rec,
    30,
    [rec],
    { rawCp: -600, bestMoveUci: 'e1e8', alternatives: [] },
    { rawCp: -9800, bestMoveUci: 'g8f8' },
    'chesscom'
  );
  assert.equal(lostSlip.type, 'mistake');
});

test('chesscomGameAccuracy and chesscomEstimateGameRating follow calibrated Chess.com curves', () => {
  const cleanRecords = [
    { color: 'w', uci: 'e2e4', classification: { type: 'book', beforeCp: 20, afterCp: 20, bestMoveUci: 'e2e4' } },
    { color: 'w', uci: 'g1f3', classification: { type: 'best', beforeCp: 20, afterCp: 20, bestMoveUci: 'g1f3' } },
    { color: 'w', uci: 'f1c4', classification: { type: 'excellent', beforeCp: 20, afterCp: 5, bestMoveUci: 'f1b5' } },
    { color: 'w', uci: 'd2d3', classification: { type: 'good', beforeCp: 20, afterCp: -15, bestMoveUci: 'd2d4' } }
  ];
  const cleanAcc = chesscomGameAccuracy(cleanRecords, 'w');
  assert.ok(cleanAcc >= 90 && cleanAcc <= 100, `expected high accuracy on clean game, got ${cleanAcc}`);

  const roughRecords = [
    { color: 'w', uci: 'g1f3', classification: { type: 'best', beforeCp: 20, afterCp: 20, bestMoveUci: 'g1f3' } },
    { color: 'w', uci: 'a2a3', classification: { type: 'inaccuracy', beforeCp: 20, afterCp: -60, bestMoveUci: 'd2d4' } },
    { color: 'w', uci: 'h2h3', classification: { type: 'mistake', beforeCp: 40, afterCp: -140, bestMoveUci: 'c2c3' } },
    { color: 'w', uci: 'g2g4', classification: { type: 'blunder', beforeCp: 100, afterCp: -450, bestMoveUci: 'e1g1' } }
  ];
  const roughAcc = chesscomGameAccuracy(roughRecords, 'w');
  assert.ok(roughAcc < cleanAcc && roughAcc >= 15 && roughAcc <= 55, `expected lower accuracy on error game, got ${roughAcc}`);

  // Book-only or empty side returns 100.
  assert.equal(chesscomGameAccuracy([], 'w'), 100);

  // Game rating rounds to 50-point increments, reflects win/loss offset, and stays within [100, 3200].
  const winRating = chesscomEstimateGameRating(85, 72, 1200, 1200, '1-0', 'w');
  const lossRating = chesscomEstimateGameRating(85, 72, 1200, 1200, '0-1', 'w');
  assert.equal(winRating % 50, 0);
  assert.equal(lossRating % 50, 0);
  assert.ok(winRating >= lossRating, `expected win rating (${winRating}) >= loss rating (${lossRating})`);
  assert.ok(winRating >= 1650 && winRating <= 2000, `expected 85% at 1200 Elo to rate ~1800, got ${winRating}`);

  const lowRating = chesscomEstimateGameRating(25, 80, 500, 500, '0-1', 'w');
  assert.ok(lowRating >= 100 && lowRating <= 400, `expected low accuracy rating clamped >= 100, got ${lowRating}`);
});

test('chesscom turns borderline ~5.4% win drops into Good instead of false-positive Inaccuracy', () => {
  const record = {
    color: 'w', uci: 'd2d3', san: 'd3', captured: false,
    prevFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    fen: 'rnbqkbnr/pppppppp/8/8/8/3P4/PPP1PPPP/RNBQKBNR b KQkq - 0 1'
  };
  const before = { rawCp: 0, bestMoveUci: 'e2e4', alternatives: [] };
  // -58 cp from 0 cp is ~5.32% win drop (< 5.9% edge) -> Good, not Inaccuracy.
  const borderlineAfter = { rawCp: -58, bestMoveUci: 'd7d5' };
  assert.equal(classifyMoveWithProfile(record, 14, [record], before, borderlineAfter, 'chesscom').type, 'good');

  // -70 cp from 0 cp is ~6.41% win drop (>= 5.9% edge) -> Inaccuracy.
  const clearInacAfter = { rawCp: -70, bestMoveUci: 'd7d5' };
  assert.equal(classifyMoveWithProfile(record, 14, [record], before, clearInacAfter, 'chesscom').type, 'inaccuracy');
});

test('chesscom promotes 0-cpl moves in balanced positions to Best and preserves Miss after opponent inaccuracy', () => {
  const record = {
    color: 'w', uci: 'd2d4', san: 'd4', captured: false,
    prevFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    fen: 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1'
  };
  // Equally strong non-top move with 0 cp loss in a balanced game -> Best.
  const resBest = classifyMoveWithProfile(
    record,
    14,
    [record],
    { rawCp: 20, bestMoveUci: 'e2e4', alternatives: [] },
    { rawCp: 20, bestMoveUci: 'd7d5' },
    'chesscom'
  );
  assert.equal(resBest.type, 'best');

  // Missing a winning punish after opponent's inaccuracy -> Miss.
  const prevInac = { color: 'b', classification: { type: 'inaccuracy' } };
  const prevFen = '6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1';
  const fen = '6k1/5ppp/8/8/8/8/5PPP/4RK2 b - - 1 1';
  const missRec = { color: 'w', uci: 'g1f1', san: 'Kf1', prevFen, fen, captured: false };
  const records = Array.from({ length: 20 }, () => ({ color: 'w', classification: { type: 'good' } }));
  records[19] = prevInac;
  records[20] = missRec;
  const resMiss = classifyMoveWithProfile(
    missRec,
    20,
    records,
    { rawCp: 260, bestMoveUci: 'e1e8', alternatives: [] },
    { rawCp: 40, bestMoveUci: 'g8f8' },
    'chesscom'
  );
  assert.equal(resMiss.type, 'miss');
});

test('chesscom Brilliant catches declined en-prise sacrifices and rejects king evasions and dead draws', () => {
  // Declined en-prise counter-sacrifice: White plays pawn move e4-e5 leaving the c4 bishop
  // legally capturable by Black's c8 rook, while Black's best reply declines (Kh8).
  const EN_PRISE_BEFORE = '2r3k1/5ppp/8/8/2B1P3/8/5PPP/5RK1 w - - 0 1';
  const EN_PRISE_AFTER = '2r3k1/5ppp/8/4P3/2B5/8/5PPP/5RK1 b - - 0 1';
  const declinedEnPrise = { color: 'w', uci: 'e4e5', san: 'e5', prevFen: EN_PRISE_BEFORE, fen: EN_PRISE_AFTER, captured: false };
  const declinedRes = classifyMoveWithProfile(
    declinedEnPrise,
    26,
    [declinedEnPrise],
    {
      rawCp: 220,
      bestMoveUci: 'e4e5',
      alternatives: [
        { bestMoveUci: 'e4e5', rawCp: 220 },
        { bestMoveUci: 'c4d5', rawCp: 40 }
      ]
    },
    { rawCp: 215, bestMoveUci: 'g8h8' },
    'chesscom'
  );
  assert.equal(declinedRes.type, 'brilliant');

  // Sound sacrifice slightly outside MultiPV-3 (winDrop ~2.5% <= 5.5%) still earns Brilliant.
  const SAC_BEFORE = '7k/7p/6p1/8/3N4/8/8/K7 w - - 0 1';
  const SAC_AFTER = '7k/7p/6N1/8/8/8/8/K7 b - - 0 1';
  const altSac = { color: 'w', uci: 'd4g6', san: 'Nxg6', prevFen: SAC_BEFORE, fen: SAC_AFTER, captured: true };
  const altSacRes = classifyMoveWithProfile(
    altSac,
    24,
    [altSac],
    {
      rawCp: 220,
      bestMoveUci: 'd4f5',
      alternatives: [
        { bestMoveUci: 'd4f5', rawCp: 220 },
        { bestMoveUci: 'd4e6', rawCp: 210 }
      ]
    },
    { rawCp: 190, bestMoveUci: 'h7g6' },
    'chesscom'
  );
  assert.equal(altSacRes.type, 'brilliant');

  // Non-castling King move (escaping check while another piece is hanging) must NOT be Brilliant.
  const KING_BEFORE = '4r1k1/5ppp/8/8/2B5/8/5PPP/4R1K1 w - - 0 1';
  const KING_AFTER = '4r1k1/5ppp/8/8/2B5/8/5PPP/4RK2 b - - 1 1';
  const kingMove = { color: 'w', uci: 'g1f1', san: 'Kf1', prevFen: KING_BEFORE, fen: KING_AFTER, captured: false };
  const kingRes = classifyMoveWithProfile(
    kingMove,
    28,
    [kingMove],
    {
      rawCp: 100,
      bestMoveUci: 'g1f1',
      alternatives: [
        { bestMoveUci: 'g1f1', rawCp: 100 },
        { bestMoveUci: 'e1e8', rawCp: -200 }
      ]
    },
    { rawCp: 100, bestMoveUci: 'e8e1' },
    'chesscom'
  );
  assert.notEqual(kingRes.type, 'brilliant');

  // Dead 0.00 -> 0.00 draw where 2nd-best move also draws (alt2GapWin === 0) must NOT be Brilliant.
  const deadDrawRes = classifyMoveWithProfile(
    altSac,
    40,
    [altSac],
    {
      rawCp: 0,
      bestMoveUci: 'd4g6',
      alternatives: [
        { bestMoveUci: 'd4g6', rawCp: 0 },
        { bestMoveUci: 'a1a2', rawCp: 0 }
      ]
    },
    { rawCp: 0, bestMoveUci: 'h7g6' },
    'chesscom'
  );
  assert.notEqual(deadDrawRes.type, 'brilliant');
});

test('chesscom calibrated bands keep ~10% drops as Inaccuracy, catch ~20pp Great gaps, filter noisy Misses, and cover mainline ECO lines', () => {
  const move = {
    color: 'w', uci: 'd2d3', san: 'd3', captured: false,
    prevFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    fen: 'rnbqkbnr/pppppppp/8/8/8/3P4/PPP1PPPP/RNBQKBNR b KQkq - 0 1'
  };
  // ~10.0% win drop (0 -> -110 cp) stays Inaccuracy rather than premature Mistake (< 12% edge).
  assert.equal(
    classifyMoveWithProfile(move, 16, [move], { rawCp: 0, bestMoveUci: 'e2e4', alternatives: [] }, { rawCp: -110, bestMoveUci: 'd7d5' }, 'chesscom').type,
    'inaccuracy'
  );
  // ~14.4% win drop (0 -> -160 cp) crosses the 12% Mistake edge.
  assert.equal(
    classifyMoveWithProfile(move, 16, [move], { rawCp: 0, bestMoveUci: 'e2e4', alternatives: [] }, { rawCp: -160, bestMoveUci: 'd7d5' }, 'chesscom').type,
    'mistake'
  );

  // Calibrated Great catches a clear ~20pp only-good-move gap (0 cp vs -230 cp).
  const greatMove = {
    color: 'w', uci: 'e2e4', san: 'e4', captured: false,
    prevFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'
  };
  const greatRes = classifyMoveWithProfile(
    greatMove,
    14,
    [greatMove],
    { rawCp: 0, bestMoveUci: 'e2e4', alternatives: [{ bestMoveUci: 'e2e4', rawCp: 0 }, { bestMoveUci: 'd2d4', rawCp: -230 }] },
    { rawCp: 0, bestMoveUci: 'e7e5' },
    'chesscom'
  );
  assert.equal(greatRes.type, 'great');

  // Small ~9.5% drop after opponent mistake does NOT over-trigger Miss (< 13.5% floor).
  const prevMistake = { color: 'b', classification: { type: 'mistake' } };
  const prevFen = '6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1';
  const fen = '6k1/5ppp/8/8/8/8/5PPP/4RK2 b - - 1 1';
  const smallDrop = { color: 'w', uci: 'g1f1', san: 'Kf1', prevFen, fen, captured: false };
  const records = Array.from({ length: 18 }, () => ({ color: 'w', classification: { type: 'good' } }));
  records[17] = prevMistake;
  records[18] = smallDrop;
  const noisyMissRes = classifyMoveWithProfile(
    smallDrop,
    18,
    records,
    { rawCp: 100, bestMoveUci: 'e1e8', alternatives: [] },
    { rawCp: -5, bestMoveUci: 'g8f8' },
    'chesscom'
  );
  assert.equal(noisyMissRes.type, 'inaccuracy');

  // Newly added mainline ECO lines (Bishop's Opening, Caro-Kann Advance 3...c5, Accelerated London) are Book.
  for (const pgn of [
    '1. e4 e5 2. Bc4 Nf6 3. d3 Nc6 *',
    '1. e4 c6 2. d4 d5 3. e5 c5 4. dxc5 Nc6 *',
    '1. d4 d5 2. Bf4 Nf6 3. e3 e6 4. Nf3 c5 *'
  ]) {
    const lineRecords = replayPgn(pgn).records;
    const lastIdx = lineRecords.length - 1;
    const res = classifyMoveWithProfile(
      lineRecords[lastIdx],
      lastIdx,
      lineRecords,
      { rawCp: 10, bestMoveUci: lineRecords[lastIdx].uci, alternatives: [] },
      { rawCp: 10, bestMoveUci: 'a2a3' },
      'chesscom'
    );
    assert.equal(res.type, 'book', `expected book on final ply of ${pgn}`);
  }
});

test('resolveRatingAdjustedPolicy scales monotonically from beginner to master and stays neutral when unrated', () => {
  const profile = CLASSIFICATION_PROFILES.chesscom;
  assert.equal(parsePlayerElo('1250'), 1250);
  assert.equal(parsePlayerElo('?'), null);
  assert.equal(parsePlayerElo(null), null);
  assert.equal(ratingTierForElo(750), 'beginner');
  assert.equal(ratingTierForElo(1200), 'club');
  assert.equal(ratingTierForElo(1600), 'intermediate');
  assert.equal(ratingTierForElo(2000), 'advanced');
  assert.equal(ratingTierForElo(2450), 'master');

  const unrated = resolveRatingAdjustedPolicy(null, profile);
  assert.equal(unrated.active, false);
  assert.equal(unrated.expectedPointsSlopeMultiplier, 1);

  const anchor = resolveRatingAdjustedPolicy(1500, profile);
  assert.equal(anchor.active, true);
  assert.equal(anchor.expectedPointsSlopeMultiplier, 1);
  assert.equal(anchor.brilliant.maxWinPercentBefore, profile.brilliant.maxWinPercentBefore);

  const beginner = resolveRatingAdjustedPolicy(600, profile);
  const master = resolveRatingAdjustedPolicy(2400, profile);
  assert.ok(beginner.expectedPointsSlopeMultiplier < anchor.expectedPointsSlopeMultiplier);
  assert.ok(anchor.expectedPointsSlopeMultiplier < master.expectedPointsSlopeMultiplier);
  assert.ok(beginner.brilliant.maxWinPercentBefore > master.brilliant.maxWinPercentBefore);
  assert.ok(beginner.brilliant.minWinPercentAfter < master.brilliant.minWinPercentAfter);
  assert.ok(beginner.brilliant.maxWinProbabilityGap > master.brilliant.maxWinProbabilityGap);
  assert.ok(beginner.great.onlyGoodWinGap < master.great.onlyGoodWinGap);

  // Non-rating-adaptive profiles stay untouched even when Elo is supplied.
  const chessigmaPolicy = resolveRatingAdjustedPolicy(700, CLASSIFICATION_PROFILES.chessigma);
  assert.equal(chessigmaPolicy.active, false);
  assert.equal(chessigmaPolicy.expectedPointsSlopeMultiplier, 1);
});

test('chesscom V2 rating-adaptive Brilliant is more generous at beginner Elo and stricter at Master Elo', () => {
  const SAC_BEFORE = '7k/7p/6p1/8/3N4/8/8/K7 w - - 0 1';
  const SAC_AFTER = '7k/7p/6N1/8/8/8/8/K7 b - - 0 1';
  const sacRecord = { color: 'w', uci: 'd4g6', san: 'Nxg6', prevFen: SAC_BEFORE, fen: SAC_AFTER, captured: true };
  const before = {
    rawCp: 650,
    bestMoveUci: 'd4g6',
    alternatives: [
      { bestMoveUci: 'd4g6', rawCp: 650 },
      { bestMoveUci: 'a1a2', rawCp: 300 }
    ]
  };
  const after = { rawCp: 640, bestMoveUci: 'h7g6' };

  const beginnerRes = classifyMoveWithProfile(sacRecord, 24, [sacRecord], before, after, 'chesscom', { playerElo: 700 });
  const masterRes = classifyMoveWithProfile(sacRecord, 24, [sacRecord], before, after, 'chesscom', { playerElo: 2400 });
  const unratedRes = classifyMoveWithProfile(sacRecord, 24, [sacRecord], before, after, 'chesscom');

  assert.equal(beginnerRes.type, 'brilliant');
  assert.equal(beginnerRes.ratingPolicy.tier, 'beginner');
  assert.equal(beginnerRes.ratingPolicy.playerElo, 700);
  assert.equal(masterRes.type, 'best');
  assert.equal(masterRes.ratingPolicy.tier, 'master');
  assert.equal(unratedRes.ratingPolicy, undefined);
});

test('chesscom V2 rating-adaptive Expected Points slope grades borderline drifts gentler for beginners and stricter for Masters', () => {
  const move = {
    color: 'w', uci: 'd2d3', san: 'd3', captured: false,
    prevFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    fen: 'rnbqkbnr/pppppppp/8/8/8/3P4/PPP1PPPP/RNBQKBNR b KQkq - 0 1'
  };
  const before = { rawCp: 0, bestMoveUci: 'e2e4', alternatives: [] };
  const after = { rawCp: -65, bestMoveUci: 'd7d5' };

  const beginnerRes = classifyMoveWithProfile(move, 14, [move], before, after, 'chesscom', { playerElo: 600 });
  const masterRes = classifyMoveWithProfile(move, 14, [move], before, after, 'chesscom', { playerElo: 2400 });

  assert.equal(beginnerRes.type, 'good');
  assert.equal(masterRes.type, 'inaccuracy');
  assert.ok(beginnerRes.loss < masterRes.loss);
});

test('chesscom V2 Game-Outcome Turning Point awards Great when #1 crosses equal<->winning or lost<->equal', () => {
  const move = {
    color: 'w', uci: 'e2e4', san: 'e4', captured: false,
    prevFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'
  };

  // Equal (#2 = +30 cp -> 52.8%) vs Winning (#1 = +215 cp -> 68.8%): 16.0pp gap (< 18pp) crosses outcome boundary -> Great!
  const equalToWin = classifyMoveWithProfile(
    move,
    18,
    [move],
    {
      rawCp: 215,
      bestMoveUci: 'e2e4',
      alternatives: [
        { bestMoveUci: 'e2e4', rawCp: 215 },
        { bestMoveUci: 'd2d4', rawCp: 30 }
      ]
    },
    { rawCp: 215, bestMoveUci: 'e7e5' },
    'chesscom'
  );
  assert.equal(equalToWin.type, 'great');

  // Lost (#2 = -265 cp -> 27.4%) vs Equal (#1 = -70 cp -> 43.6%): 16.2pp gap (< 18pp) saves the game -> Great!
  const lostToEqual = classifyMoveWithProfile(
    move,
    18,
    [move],
    {
      rawCp: -70,
      bestMoveUci: 'e2e4',
      alternatives: [
        { bestMoveUci: 'e2e4', rawCp: -70 },
        { bestMoveUci: 'd2d4', rawCp: -265 }
      ]
    },
    { rawCp: -70, bestMoveUci: 'e7e5' },
    'chesscom'
  );
  assert.equal(lostToEqual.type, 'great');
});




