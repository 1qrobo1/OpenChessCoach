import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOpeningsReport,
  buildBlundersReport,
  buildTacticsReport,
  buildConversionReport,
  buildClockReport,
  buildAllDnaReports,
  peerBracketForElo
} from './dna-reports.js';

function makeSampleReviewedGame({
  id = 1,
  white = 'alice',
  black = 'opponent1',
  result = '1-0',
  opening = 'Caro-Kann Defense',
  timeControl = '600+0',
  date = '2026.11.20',
  whiteElo = '1450',
  blackElo = '1440',
  blunderAt = 12
} = {}) {
  const pgn = `[Event "Rapid"]
[White "${white}"]
[Black "${black}"]
[Result "${result}"]
[WhiteElo "${whiteElo}"]
[BlackElo "${blackElo}"]
[TimeControl "${timeControl}"]
[Opening "${opening}"]
[Date "${date}"]

1. e4 {[%clk 0:09:56]} c6 {[%clk 0:09:57]} 2. d4 {[%clk 0:09:50]} d5 {[%clk 0:09:51]} 3. Nc3 {[%clk 0:09:42]} dxe4 {[%clk 0:09:40]} 4. Nxe4 {[%clk 0:09:33]} Bf5 {[%clk 0:09:28]} 5. Ng3 {[%clk 0:09:18]} Bg6 {[%clk 0:09:10]} 6. Nf3 {[%clk 0:08:55]} Nd7 {[%clk 0:08:48]} 7. h4 {[%clk 0:08:25]} h6 {[%clk 0:08:20]} 8. Bd3 {[%clk 0:07:50]} Bxd3 {[%clk 0:07:40]} 9. Qxd3 {[%clk 0:07:20]} e6 {[%clk 0:07:10]} 10. Bf4 {[%clk 0:06:35]} Ngf6 {[%clk 0:06:20]} 11. O-O-O {[%clk 0:05:45]} Be7 {[%clk 0:05:30]} 12. Kb1 {[%clk 0:04:10]} O-O {[%clk 0:04:05]} 13. Ne4 {[%clk 0:00:48]} Nxe4 {[%clk 0:03:50]} 14. Qxe4 {[%clk 0:00:32]} Nf6 {[%clk 0:03:35]} ${result}`;

  const fens = [
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
    'rnbqkbnr/pp1ppppp/2p5/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',
    'rnbqkbnr/pp1ppppp/2p5/8/3PP3/8/PPP2PPP/RNBQKBNR b KQkq - 0 2',
    'rnbqkbnr/pp2pppp/2p5/3p4/3PP3/8/PPP2PPP/RNBQKBNR w KQkq - 0 3',
    'rnbqkbnr/pp2pppp/2p5/3p4/3PP3/2N5/PPP2PPP/R1BQKBNR b KQkq - 1 3',
    'rnbqkbnr/pp2pppp/2p5/8/3Pp3/2N5/PPP2PPP/R1BQKBNR w KQkq - 0 4',
    'rnbqkbnr/pp2pppp/2p5/8/3PN3/8/PPP2PPP/R1BQKBNR b KQkq - 0 4'
  ];

  const moves = [
    ['w', 'e4', 'e2e4', 'book', 20, 20, 0, 96],
    ['b', 'c6', 'c7c6', 'book', 20, 20, 0, 96],
    ['w', 'd4', 'd2d4', 'book', 20, 25, 0, 97],
    ['b', 'd5', 'd7d5', 'book', 25, 25, 0, 96],
    ['w', 'Nc3', 'b1c3', 'book', 25, 30, 0, 95],
    ['b', 'dxe4', 'd5e4', 'book', 30, 30, 0, 95],
    ['w', 'Nxe4', 'c3e4', 'best', 30, 45, 0, 99],
    ['b', 'Bf5', 'c8f5', 'best', 45, 45, 0, 98],
    ['w', 'Ng3', 'e4g3', 'good', 120, 110, 1, 90],
    ['b', 'Bg6', 'f5g6', 'good', 110, 110, 0, 92],
    ['w', 'Nf3', 'g1f3', 'great', 260, 280, 0, 99],
    ['b', 'Nd7', 'b8d7', 'mistake', 280, 420, 14, 62],
    ['w', 'h4', 'h2h4', blunderAt === 12 ? 'blunder' : 'best', 420, blunderAt === 12 ? -150 : 450, blunderAt === 12 ? 42 : 0, blunderAt === 12 ? 25 : 98],
    ['b', 'h6', 'h7h6', 'best', -150, -140, 0, 95]
  ];

  const records = moves.map(([color, san, uci, type, beforeCp, afterCp, winDrop, accuracy], ply) => ({
    ply,
    moveNumber: Math.floor(ply / 2) + 1,
    color,
    san,
    uci,
    prevFen: fens[Math.min(ply, fens.length - 1)],
    fen: fens[Math.min(ply + 1, fens.length - 1)],
    classification: {
      type,
      beforeCp,
      afterCp,
      winDrop,
      loss: winDrop / 100,
      accuracy,
      bestMoveUci: uci
    }
  }));

  return {
    id,
    title: `${white} vs ${black}`,
    username: white,
    userColor: 'w',
    review: {
      pgn,
      headers: {
        White: white,
        Black: black,
        Result: result,
        WhiteElo: whiteElo,
        BlackElo: blackElo,
        TimeControl: timeControl,
        Opening: opening,
        Date: date
      },
      records,
      summaries: { w: { accuracy: 86.4 }, b: { accuracy: 79.1 } }
    }
  };
}

test('peerBracketForElo maps ratings into 200-Elo brackets', () => {
  assert.equal(peerBracketForElo(1450).label, '1400-1600');
  assert.equal(peerBracketForElo(1221).label, '1200-1400');
});

test('buildOpeningsReport aggregates opening tables, exit status, and top weapon', () => {
  const games = [
    makeSampleReviewedGame({ id: 1, result: '1-0', opening: 'Caro-Kann Defense', date: '2026.11.10' }),
    makeSampleReviewedGame({ id: 2, result: '0-1', opening: 'Caro-Kann Defense', date: '2026.11.15' }),
    makeSampleReviewedGame({ id: 3, result: '1-0', opening: 'London System', date: '2026.11.20' })
  ];
  const report = buildOpeningsReport(games, { baselineElo: 1450, pillars: [{ id: 'opening', elo: 1510, eloDelta: 24 }] });
  assert.equal(report.elo, 1510);
  assert.equal(report.peerBracket, '1400-1600');
  assert.equal(report.whiteOpenings.length, 2);
  assert.equal(report.weapon.name, 'Caro-Kann Defense');
  assert.equal(report.weapon.games, 2);
  assert.equal(report.weapon.winPct, 50);
  assert.equal(report.exitStatus.total, 3);
});

test('buildBlundersReport categorizes game tiles, blunder causes, phases, and worst moves', () => {
  const games = [
    makeSampleReviewedGame({ id: 1, blunderAt: 12 }),
    makeSampleReviewedGame({ id: 2, blunderAt: -1 })
  ];
  const report = buildBlundersReport(games, { baselineElo: 1450, pillars: [{ id: 'blunders', elo: 1380, eloDelta: -15 }] });
  assert.equal(report.elo, 1380);
  assert.equal(report.gameTiles.length, 2);
  assert.equal(report.causes.length, 5);
  assert.equal(report.phases.length, 3);
  assert.ok(report.worstMoves.length >= 1);
  assert.equal(report.worstMoves[0].winDrop, 42);
});

test('buildTacticsReport and buildConversionReport and buildClockReport produce complete structures', () => {
  const games = [
    makeSampleReviewedGame({ id: 1, result: '1-0', blunderAt: 12 }),
    makeSampleReviewedGame({ id: 2, result: '0-1', blunderAt: 12 })
  ];
  const profile = {
    baselineElo: 1450,
    pillars: [
      { id: 'opening', elo: 1500, eloDelta: 10 },
      { id: 'blunders', elo: 1390, eloDelta: -10 },
      { id: 'tactics', elo: 1480, eloDelta: 20 },
      { id: 'conversion', elo: 1420, eloDelta: 5 },
      { id: 'clock', elo: 1360, eloDelta: -18 }
    ]
  };
  const all = buildAllDnaReports(games, profile);

  assert.equal(all.tactics.motifs.length, 5);
  assert.equal(all.tactics.hanging.length, 4);
  assert.equal(all.tactics.mateDepth.length, 3);
  assert.ok(all.tactics.collection.length >= 1);

  assert.equal(all.conversion.aheadBuckets.length, 3);
  assert.equal(all.conversion.behindBuckets.length, 3);
  assert.ok(all.conversion.boards.thrownPositions.length >= 1);

  assert.equal(all.clock.gamesWithClocks, 2);
  assert.equal(all.clock.moveTimeCurve.length, 45);
  assert.equal(all.clock.phaseDistribution.length, 3);
  assert.ok(all.clock.timeTrouble.gamesInTimeTroublePct > 0);
});

test('all five report builders handle empty library safely', () => {
  const all = buildAllDnaReports([], { baselineElo: 1200, pillars: [] });
  assert.equal(all.opening.gamesCount, 0);
  assert.equal(all.blunders.worstMoves.length, 0);
  assert.equal(all.tactics.collection.length, 0);
  assert.equal(all.conversion.aheadBuckets.length, 3);
  assert.equal(all.clock.moveTimeCurve.length, 45);
});
