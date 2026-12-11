const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  classifyMoveWithProfile,
  classifySacrificeShape,
  replayPgn
} = require('../src');

const BENCHMARK_PATH = path.resolve(
  __dirname,
  '../../../OpenChessCoach/classifier-sync/chessigma-benchmark/chessigma_benchmark.json'
);

function recordAtPly(pgn, ply) {
  const { records } = replayPgn(pgn);
  const index = ply - 1;
  assert.ok(records[index], `Expected move record at ply ${ply}`);
  return { records, index, record: records[index] };
}

test('Chessigma benchmark: Mr_Yeng 12. Nxc7+ is classified as direct sacrifice and Brilliant', () => {
  const pgn = '1. e4 e5 2. Nc3 Nc6 3. Bc4 Bc5 4. Qg4 g6 5. Qf3 Nf6 6. h3 a6 7. Nge2 b5 8. Bb3 a5 9. a3 a4 10. Ba2 d6 11. Nxb5 Ba6 12. Nxc7+ Qxc7 13. Qxf6';
  const { records, index, record } = recordAtPly(pgn, 23);
  assert.equal(record.san, 'Nxc7+');

  const shape = classifySacrificeShape(record, { bestMoveUci: 'd8c7' }, { minMovedPieceCp: 300 });
  assert.ok(shape, 'Expected sacrifice shape for 12. Nxc7+');
  assert.equal(shape.shape, 'direct');

  const before = {
    rawCp: 240,
    bestMoveUci: record.uci,
    alternatives: [
      { bestMoveUci: record.uci, rawCp: 240 },
      { bestMoveUci: 'e2c3', rawCp: 90 }
    ]
  };
  const after = { rawCp: 240, bestMoveUci: 'd8c7' };

  const result = classifyMoveWithProfile(record, index, records, before, after, 'chesscom');
  assert.equal(result.type, 'brilliant');
});

test('Chessigma benchmark: Parthenope 23. hxg6 (indirect sacrifice) is detected and Brilliant', () => {
  const benchmark = JSON.parse(fs.readFileSync(BENCHMARK_PATH, 'utf8'));
  const entry = benchmark[0];
  const { records, index, record } = recordAtPly(entry.pgn, entry.ply);
  assert.equal(record.san, 'hxg6');

  const shape = classifySacrificeShape(record, { bestMoveUci: 'f4e3' }, { minMovedPieceCp: 300 });
  assert.ok(shape, 'Expected indirect sacrifice shape for 23. hxg6');
  assert.equal(shape.shape, 'indirect');

  const before = {
    rawCp: 280,
    bestMoveUci: record.uci,
    alternatives: [
      { bestMoveUci: record.uci, rawCp: 280 },
      { bestMoveUci: 'e3d2', rawCp: 110 }
    ]
  };
  const after = { rawCp: 280, bestMoveUci: 'f4e3' };

  const result = classifyMoveWithProfile(record, index, records, before, after, 'chesscom');
  assert.equal(result.type, 'brilliant');
});

test('Chessigma benchmark: dehsetoglu 14. Nd5 is classified as direct sacrifice and Brilliant', () => {
  const pgn = '1. e4 e5 2. Nf3 Nc6 3. Bb5 Nf6 4. Nc3 Be7 5. Bxc6 dxc6 6. Nxe5 Qd4 7. Nf3 Qb6 8. O-O Bg4 9. h3 Bh5 10. d3 O-O-O 11. b3 h6 12. Be3 Qb4 13. Bd2 a6 14. Nd5 cxd5 15. Bxb4';
  const { records, index, record } = recordAtPly(pgn, 27);
  assert.equal(record.san, 'Nd5');

  const shape = classifySacrificeShape(record, { bestMoveUci: 'c6d5' }, { minMovedPieceCp: 300 });
  assert.ok(shape, 'Expected sacrifice shape for 14. Nd5');
  assert.equal(shape.shape, 'direct');

  const before = {
    rawCp: 290,
    bestMoveUci: record.uci,
    alternatives: [
      { bestMoveUci: record.uci, rawCp: 290 },
      { bestMoveUci: 'a2a3', rawCp: 80 }
    ]
  };
  const after = { rawCp: 290, bestMoveUci: 'c6d5' };

  const result = classifyMoveWithProfile(record, index, records, before, after, 'chesscom');
  assert.equal(result.type, 'brilliant');
});

test('Chessigma restraint gate: rejects sacrifice when already crushing with a safe alternative', () => {
  const pgn = '1. e4 e5 2. Nc3 Nc6 3. Bc4 Bc5 4. Qg4 g6 5. Qf3 Nf6 6. h3 a6 7. Nge2 b5 8. Bb3 a5 9. a3 a4 10. Ba2 d6 11. Nxb5 Ba6 12. Nxc7+';
  const { records, index, record } = recordAtPly(pgn, 23);

  const before = {
    rawCp: 540,
    bestMoveUci: record.uci,
    alternatives: [
      { bestMoveUci: record.uci, rawCp: 540 },
      { bestMoveUci: 'e2c3', rawCp: 530 }
    ]
  };
  const after = { rawCp: 540, bestMoveUci: 'd8c7' };

  const result = classifyMoveWithProfile(record, index, records, before, after, 'chesscom');
  assert.notEqual(result.type, 'brilliant');
});

test('Chessigma restraint gate: simple recapture or equal trade is never Brilliant', () => {
  const pgn = '1. e4 e5 2. Nf3 Nc6 3. d4 exd4 4. Nxd4';
  const { records, index, record } = recordAtPly(pgn, 7);
  assert.equal(record.san, 'Nxd4');

  const shape = classifySacrificeShape(record, { bestMoveUci: 'c6d4' }, { minMovedPieceCp: 300 });
  assert.equal(shape, null);

  const before = {
    rawCp: 120,
    bestMoveUci: record.uci,
    alternatives: [
      { bestMoveUci: record.uci, rawCp: 120 },
      { bestMoveUci: 'f1c4', rawCp: 10 }
    ]
  };
  const after = { rawCp: 120, bestMoveUci: 'c6d4' };

  const result = classifyMoveWithProfile(record, index, records, before, after, 'chesscom');
  assert.notEqual(result.type, 'brilliant');
});

test('Chessigma principled gates: equal-material high-eval tactical brilliance survives while material victory laps are rejected', () => {
  const benchmark = JSON.parse(fs.readFileSync(BENCHMARK_PATH, 'utf8'));
  // Game 1 (ply 31, f6): equal material (0 cp), indirect sacrifice creating a crushing +16.7 attack.
  const g1 = benchmark[1];
  const { records, index, record } = recordAtPly(g1.pgn, g1.ply);
  assert.equal(record.san, 'f6');

  const highEvalResult = classifyMoveWithProfile(
    record,
    index,
    records,
    {
      rawCp: 1668,
      bestMoveUci: record.uci,
      alternatives: [
        { bestMoveUci: record.uci, rawCp: 1668 },
        { bestMoveUci: 'd2h6', rawCp: 860 }
      ]
    },
    { rawCp: 1600, bestMoveUci: 'g7f6' },
    'chesscom',
    { playerElo: 1779 }
  );
  assert.equal(highEvalResult.type, 'brilliant');

  // Static material victory lap: already up a full piece (+400 cp material) and winning (+650 cp) -> NOT Brilliant.
  const VICTORY_LAP_BEFORE = '6k1/5ppp/8/8/2B5/5N2/5PPP/6K1 w - - 0 1';
  const VICTORY_LAP_AFTER = '6k1/5Bpp/8/8/8/5N2/5PPP/6K1 b - - 0 1';
  const lapRec = { color: 'w', uci: 'c4f7', san: 'Bxf7+', prevFen: VICTORY_LAP_BEFORE, fen: VICTORY_LAP_AFTER, captured: true };
  const lapRes = classifyMoveWithProfile(
    lapRec,
    30,
    [lapRec],
    {
      rawCp: 650,
      bestMoveUci: 'c4f7',
      alternatives: [
        { bestMoveUci: 'c4f7', rawCp: 650 },
        { bestMoveUci: 'g1f1', rawCp: 500 }
      ]
    },
    { rawCp: 640, bestMoveUci: 'g8f7' },
    'chesscom',
    { playerElo: 1500 }
  );
  assert.notEqual(lapRes.type, 'brilliant');
});

test('Chessigma principled gates: rejects doomed/trapped indirect pieces and trivial pin counter-captures', () => {
  // Trapped knight on a8 (only legal moves Nb6 and Nc7 both lose the full knight to axb6 / Rxc7)
  // while White plays an unrelated move h2-h3: leaving a doomed piece is NOT a sacrifice.
  const TRAPPED_BEFORE = 'N1r3k1/p4ppp/8/8/8/8/5PPP/5RK1 w - - 0 1';
  const TRAPPED_AFTER = 'N1r3k1/p4ppp/8/8/8/7P/5PP1/5RK1 b - - 0 1';
  const trappedRec = { color: 'w', uci: 'h2h3', san: 'h3', prevFen: TRAPPED_BEFORE, fen: TRAPPED_AFTER, captured: false };
  const trappedRes = classifyMoveWithProfile(
    trappedRec,
    24,
    [trappedRec],
    {
      rawCp: 120,
      bestMoveUci: 'h2h3',
      alternatives: [
        { bestMoveUci: 'h2h3', rawCp: 120 },
        { bestMoveUci: 'f1e1', rawCp: -20 }
      ]
    },
    { rawCp: 120, bestMoveUci: 'c8a8' },
    'chesscom',
    { playerElo: 1400 }
  );
  assert.notEqual(trappedRes.type, 'brilliant');

  // Simple a-file pin: Black plays Bxb4 where axb4 immediately hangs the a1 Rook (Qxa1) -> NOT Brilliant.
  const PIN_BEFORE = 'r3kb1r/pp1n1ppp/2p1pn2/q4b2/1PBP4/P1N2N2/2P2PPP/R1BQ1RK1 b kq - 0 9';
  const PIN_AFTER = 'r3kb1r/pp1n1ppp/2p1pn2/q4b2/1bBP4/P1N2N2/2P2PPP/R1BQ1RK1 w kq - 0 10';
  const pinRec = { color: 'b', uci: 'f8b4', san: 'Bxb4', prevFen: PIN_BEFORE, fen: PIN_AFTER, captured: true };
  const pinRes = classifyMoveWithProfile(
    pinRec,
    17,
    [pinRec],
    {
      rawCp: -160,
      bestMoveUci: 'f8b4',
      alternatives: [
        { bestMoveUci: 'f8b4', rawCp: -160 },
        { bestMoveUci: 'a5c7', rawCp: -20 }
      ]
    },
    { rawCp: -160, bestMoveUci: 'c3e2' },
    'chesscom',
    { playerElo: 1500 }
  );
  assert.notEqual(pinRes.type, 'brilliant');
});

test('Chessigma V3 principles: sacrificial recaptures, Gate 4 Queen risks, sacrificial promotions, and king piece-capture indirect sacrifices are Brilliant', () => {
  const benchmark = JSON.parse(fs.readFileSync(BENCHMARK_PATH, 'utf8'));

  // 1. Sacrificial recapture (g52 ply 13: Nxe5 after dxe5, leaving the d1 Queen en prise).
  {
    const entry = benchmark[52];
    const { records, index, record } = recordAtPly(entry.pgn, entry.ply);
    assert.equal(record.san, 'Nxe5');
    const res = classifyMoveWithProfile(
      record,
      index,
      records,
      {
        rawCp: 287,
        bestMoveUci: 'f3e5',
        alternatives: [
          { bestMoveUci: 'f3e5', rawCp: 287 },
          { bestMoveUci: 'f4g3', rawCp: 10 },
          { bestMoveUci: 'f4g5', rawCp: -103 }
        ]
      },
      { rawCp: 244, bestMoveUci: 'h5d1' },
      'chesscom',
      { playerElo: 659 }
    );
    assert.equal(res.type, 'brilliant');
  }

  // 2. Gate 4 "Fight, or victory lap?" Queen risk (g67 ply 50: Qb1 while up +400 cp material).
  {
    const entry = benchmark[67];
    const { records, index, record } = recordAtPly(entry.pgn, entry.ply);
    assert.equal(record.san, 'Qb1');
    const res = classifyMoveWithProfile(
      record,
      index,
      records,
      {
        rawCp: -649,
        bestMoveUci: 'b2b7',
        alternatives: [
          { bestMoveUci: 'b2b7', rawCp: -649 },
          { bestMoveUci: 'b2d4', rawCp: -598 },
          { bestMoveUci: 'f5e4', rawCp: -583 }
        ]
      },
      { rawCp: -566, bestMoveUci: 'e4g3' },
      'chesscom',
      { playerElo: 1003 }
    );
    assert.equal(res.type, 'brilliant');
  }

  // 3. Sacrificial promotion (g95 ply 100: e1=Q+ Rxe1 skewer setup) vs normal safe promotion.
  {
    const entry = benchmark[95];
    const { records, index, record } = recordAtPly(entry.pgn, entry.ply);
    assert.equal(record.san, 'e1=Q+');
    const res = classifyMoveWithProfile(
      record,
      index,
      records,
      {
        rawCp: -781,
        bestMoveUci: 'e2e1q',
        alternatives: [
          { bestMoveUci: 'e2e1q', rawCp: -781 },
          { bestMoveUci: 'a6e6', rawCp: -742 },
          { bestMoveUci: 'e2e1r', rawCp: -740 }
        ]
      },
      { rawCp: -700, bestMoveUci: 'a1e1' },
      'chesscom',
      { playerElo: 1784 }
    );
    assert.equal(res.type, 'brilliant');

    // Safe non-sacrificial promotion must remain non-Brilliant.
    const safePromoRec = {
      color: 'w',
      uci: 'a7a8q',
      san: 'a8=Q',
      prevFen: '6k1/P4ppp/8/8/8/8/5PPP/6K1 w - - 0 1',
      fen: 'Q5k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1',
      captured: false
    };
    const safePromoRes = classifyMoveWithProfile(
      safePromoRec,
      40,
      [safePromoRec],
      {
        rawCp: 900,
        bestMoveUci: 'a7a8q',
        alternatives: [
          { bestMoveUci: 'a7a8q', rawCp: 900 },
          { bestMoveUci: 'g1f1', rawCp: 200 }
        ]
      },
      { rawCp: 900, bestMoveUci: 'g8h7' },
      'chesscom',
      { playerElo: 1500 }
    );
    assert.notEqual(safePromoRes.type, 'brilliant');
  }

  // 4. King piece-capture indirect sacrifice (g98 ply 53: Kxf1 offering e6 Rook) vs quiet king move.
  {
    const entry = benchmark[98];
    const { records, index, record } = recordAtPly(entry.pgn, entry.ply);
    assert.equal(record.san, 'Kxf1');
    const res = classifyMoveWithProfile(
      record,
      index,
      records,
      {
        rawCp: 514,
        bestMoveUci: 'g1f1',
        alternatives: [
          { bestMoveUci: 'g1f1', rawCp: 514 },
          { bestMoveUci: 'c4b2', rawCp: 478 },
          { bestMoveUci: 'e6c6', rawCp: 207 }
        ]
      },
      { rawCp: 471, bestMoveUci: 'f7e6' },
      'chesscom',
      { playerElo: 3097 }
    );
    assert.equal(res.type, 'brilliant');

    // Quiet king move leaving a piece en prise must stay excluded.
    const quietKingRec = {
      color: 'w',
      uci: 'e1d2',
      san: 'Kd2',
      prevFen: '4r1k1/5ppp/8/8/8/4N3/5PPP/4K3 w - - 0 1',
      fen: '4r1k1/5ppp/8/8/8/4N3/3K1PPP/8 b - - 1 1',
      captured: false
    };
    const quietKingRes = classifyMoveWithProfile(
      quietKingRec,
      30,
      [quietKingRec],
      {
        rawCp: 200,
        bestMoveUci: 'e1d2',
        alternatives: [
          { bestMoveUci: 'e1d2', rawCp: 200 },
          { bestMoveUci: 'e1f1', rawCp: 0 }
        ]
      },
      { rawCp: 200, bestMoveUci: 'e8e3' },
      'chesscom',
      { playerElo: 1800 }
    );
    assert.notEqual(quietKingRes.type, 'brilliant');
  }
});

test('Chessigma V3 FP guards: rejects repetitions, check-capture equal trades, Rook swaps, and consecutive-brilliant continuations', () => {
  const benchmark = JSON.parse(fs.readFileSync(BENCHMARK_PATH, 'utf8'));

  // 1. Repetition guard (g47 ply 50: Rf1+ repeating an earlier board position).
  {
    const { records, index, record } = recordAtPly(benchmark[47].pgn, 50);
    assert.equal(record.san, 'Rf1+');
    const res = classifyMoveWithProfile(
      record,
      index,
      records,
      {
        rawCp: -572,
        bestMoveUci: 'f2f1',
        alternatives: [
          { bestMoveUci: 'f2f1', rawCp: -572 },
          { bestMoveUci: 'e4g5', rawCp: -415 },
          { bestMoveUci: 'h7h5', rawCp: -13 }
        ]
      },
      { rawCp: -512, bestMoveUci: 'g1h2' },
      'chesscom',
      { playerElo: 527 }
    );
    assert.notEqual(res.type, 'brilliant');
  }

  // 2. Check-capture equal trade guard (g59 ply 42: Rxh6 answering check).
  {
    const { records, index, record } = recordAtPly(benchmark[59].pgn, 42);
    assert.equal(record.san, 'Rxh6');
    const res = classifyMoveWithProfile(
      record,
      index,
      records,
      {
        rawCp: -217,
        bestMoveUci: 'e6h6',
        alternatives: [
          { bestMoveUci: 'e6h6', rawCp: -217 },
          { bestMoveUci: 'g8g7', rawCp: 257 },
          { bestMoveUci: 'g8h7', rawCp: 1320 }
        ]
      },
      { rawCp: -160, bestMoveUci: 'h5h6' },
      'chesscom',
      { playerElo: 944 }
    );
    assert.notEqual(res.type, 'brilliant');
  }

  // 3. Immediate Rook-for-Rook swap guard (g10 ply 53: Rxg7).
  {
    const { records, index, record } = recordAtPly(benchmark[10].pgn, 53);
    assert.equal(record.san, 'Rxg7');
    const res = classifyMoveWithProfile(
      record,
      index,
      records,
      {
        rawCp: 69,
        bestMoveUci: 'g3g7',
        alternatives: [
          { bestMoveUci: 'g3g7', rawCp: 69 },
          { bestMoveUci: 'g3g4', rawCp: -398 },
          { bestMoveUci: 'f5g6', rawCp: -558 }
        ]
      },
      { rawCp: 57, bestMoveUci: 'g8g7' },
      'chesscom',
      { playerElo: 1331 }
    );
    assert.notEqual(res.type, 'brilliant');
  }

  // 4. Consecutive-brilliant continuation guard (g94 ply 43: non-top indirect Nh4 after ply 41 Brilliant).
  {
    const { records, index, record } = recordAtPly(benchmark[94].pgn, 43);
    assert.equal(record.san, 'Nh4');
    records[index - 2] = { ...records[index - 2], classification: { type: 'brilliant' } };
    const res = classifyMoveWithProfile(
      record,
      index,
      records,
      {
        rawCp: 483,
        bestMoveUci: 'c1c3',
        alternatives: [
          { bestMoveUci: 'c1c3', rawCp: 483 },
          { bestMoveUci: 'e1e3', rawCp: 476 },
          { bestMoveUci: 'f3h4', rawCp: 454 }
        ]
      },
      { rawCp: 344, bestMoveUci: 'b5c4' },
      'chesscom',
      { playerElo: 2323 }
    );
    assert.notEqual(res.type, 'brilliant');
  }

  // 5. Pinned-defender recapture guard (g22 ply 32: Rxh4 after Bxh4 where Nxh4 loses Queen to Bxe2).
  {
    const { records, index, record } = recordAtPly(benchmark[22].pgn, 32);
    assert.equal(record.san, 'Rxh4');
    const res = classifyMoveWithProfile(
      record,
      index,
      records,
      {
        rawCp: -113,
        bestMoveUci: 'h8h4',
        alternatives: [
          { bestMoveUci: 'h8h4', rawCp: -113 },
          { bestMoveUci: 'g4f3', rawCp: 54 },
          { bestMoveUci: 'g7g5', rawCp: 118 }
        ]
      },
      { rawCp: -113, bestMoveUci: 'f1h1' },
      'chesscom',
      { playerElo: 941 }
    );
    assert.notEqual(res.type, 'brilliant');
  }

  // 6. Fork-retreat doomed piece guard (g92 ply 29: quiet Qc2 retreating from Bc4 fork of b3 Queen & f1 Rook).
  {
    const { records, index, record } = recordAtPly(benchmark[92].pgn, 29);
    assert.equal(record.san, 'Qc2');
    const res = classifyMoveWithProfile(
      record,
      index,
      records,
      {
        rawCp: 183,
        bestMoveUci: 'b3c2',
        alternatives: [
          { bestMoveUci: 'b3c2', rawCp: 183 },
          { bestMoveUci: 'b3d1', rawCp: 14 },
          { bestMoveUci: 'e4f6', rawCp: -374 }
        ]
      },
      { rawCp: 198, bestMoveUci: 'f6e4' },
      'chesscom',
      { playerElo: 2937 }
    );
    assert.notEqual(res.type, 'brilliant');
  }

  // 7. Consecutive-brilliant shallow 1-pawn indirect follow-up guard (g92 ply 23: dxe6 after ply 21 exd5!!).
  {
    const { records, index, record } = recordAtPly(benchmark[92].pgn, 23);
    assert.equal(record.san, 'dxe6');
    records[index - 2] = { ...records[index - 2], classification: { type: 'brilliant' } };
    const res = classifyMoveWithProfile(
      record,
      index,
      records,
      {
        rawCp: 209,
        bestMoveUci: 'd5e6',
        alternatives: [
          { bestMoveUci: 'd5e6', rawCp: 209 },
          { bestMoveUci: 'g5f7', rawCp: -257 },
          { bestMoveUci: 'c3c4', rawCp: -347 }
        ]
      },
      { rawCp: 237, bestMoveUci: 'd3f1' },
      'chesscom',
      { playerElo: 2937 }
    );
    assert.notEqual(res.type, 'brilliant');
  }
});
