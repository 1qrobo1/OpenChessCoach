import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzePgnGame,
  buildAnalyzedGameDataset,
  clearAnalyzerCache,
  deriveRecordAccuracy,
  evaluatePositionStaticCp,
  searchBestMove
} from './dna-game-analyzer.js';
import { buildDnaEloProfile } from './dna-elo.js';
import { buildAllDnaReports } from './dna-reports.js';
import { Chess } from 'chess.js';

const NOW = Date.now();
const DAY_MS = 24 * 60 * 60 * 1000;

function makeTimedPgn({
  white = 'hero',
  black = 'rival',
  whiteElo = 1420,
  blackElo = 1410,
  result = '1-0',
  timeControl = '600+0',
  termination = 'Normal',
  date = '2026.11.20',
  moves = ''
}) {
  return [
    `[Event "Rated Game"]`,
    `[Date "${date}"]`,
    `[White "${white}"]`,
    `[Black "${black}"]`,
    `[Result "${result}"]`,
    `[WhiteElo "${whiteElo}"]`,
    `[BlackElo "${blackElo}"]`,
    `[TimeControl "${timeControl}"]`,
    `[Termination "${termination}"]`,
    '',
    `${moves} ${result}`
  ].join('\n');
}

test('evaluatePositionStaticCp and searchBestMove find mate-in-1 and hanging queen captures', () => {
  const matePos = new Chess('r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4');
  const mateSearch = searchBestMove(matePos);
  assert.equal(mateSearch.bestMoveUci, 'h5f7', 'Scholar mate-in-1 should be found');
  assert.ok(mateSearch.bestCp >= 9000, 'Mate score should be >= 9000 cp');

  const hangPos = new Chess('rnb1kbnr/pppp1ppp/8/4p3/4P2q/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3');
  const hangSearch = searchBestMove(hangPos);
  assert.equal(hangSearch.bestMoveUci, 'f3h4', 'Should spot hanging queen on h4');
  assert.ok(hangSearch.bestCp > 600, 'Capturing free queen should give huge advantage');

  const startPos = new Chess();
  const startCp = evaluatePositionStaticCp(startPos);
  assert.ok(Math.abs(startCp) <= 40, `Starting position eval should be near 0, got ${startCp}`);
});

test('deriveRecordAccuracy computes genuine Lichess accuracy from eval fields and never falls back to 82', () => {
  const bestRec = {
    color: 'w',
    classification: { beforeCp: 35, afterCp: 35, centipawnLoss: 0, winDrop: 0 }
  };
  const blunderRec = {
    color: 'w',
    classification: { beforeCp: 120, afterCp: -320, centipawnLoss: 440, winDrop: 38 }
  };
  assert.ok(deriveRecordAccuracy(bestRec) >= 98);
  assert.ok(deriveRecordAccuracy(blunderRec) < 40);
  assert.equal(deriveRecordAccuracy({ color: 'w', classification: {} }), null);
});

test('analyzePgnGame detects opening book, hanging-piece blunder, and real accuracy on unreviewed PGN', () => {
  clearAnalyzerCache();
  // Italian game where White hangs Queen on g4? -> Qxg4 or drops Queen to knight on h5
  const pgn = makeTimedPgn({
    white: 'hero',
    black: 'opp1',
    result: '0-1',
    timeControl: '600+0',
    moves: [
      '1. e4 {[%clk 0:09:58]} e5 {[%clk 0:09:57]}',
      '2. Nf3 {[%clk 0:09:54]} Nc6 {[%clk 0:09:52]}',
      '3. Bc4 {[%clk 0:09:49]} Bc5 {[%clk 0:09:46]}',
      '4. c3 {[%clk 0:09:40]} Nf6 {[%clk 0:09:36]}',
      '5. d4 {[%clk 0:09:28]} exd4 {[%clk 0:09:24]}',
      '6. cxd4 {[%clk 0:09:18]} Bb4+ {[%clk 0:09:10]}',
      '7. Bd2 {[%clk 0:09:00]} Bxd2+ {[%clk 0:08:52]}',
      '8. Nbxd2 {[%clk 0:08:45]} d5 {[%clk 0:08:30]}',
      '9. exd5 {[%clk 0:08:20]} Nxd5 {[%clk 0:08:12]}',
      '10. Qb3 {[%clk 0:07:55]} Nce7 {[%clk 0:07:40]}',
      '11. Qa4+ {[%clk 0:07:10]} c6 {[%clk 0:07:02]}',
      '12. Qb5 {[%clk 0:06:20]} cxb5 {[%clk 0:06:15]}', // Blunder: hangs Queen on b5!
      '13. Bxb5+ {[%clk 0:05:40]} Bd7 {[%clk 0:05:32]}',
      '14. Bxd7+ {[%clk 0:05:10]} Qxd7 {[%clk 0:05:00]}',
      '15. O-O {[%clk 0:04:40]} O-O {[%clk 0:04:30]}'
    ].join(' ')
  });

  const analyzed = analyzePgnGame({
    key: 'g-blunder',
    pgn,
    white: 'hero',
    black: 'opp1',
    username: 'hero',
    playedAt: NOW - 2 * DAY_MS
  });

  assert.ok(analyzed, 'Game should analyze cleanly');
  assert.equal(analyzed.userColor, 'w');
  assert.equal(analyzed.analysisSource, 'algorithmic');
  assert.ok(analyzed.review.records.length === 30);

  // Move 1-3 should be recognized as opening book
  assert.equal(analyzed.review.records[0].classification.type, 'book');
  assert.ok(analyzed.review.headers.Opening && analyzed.review.headers.Opening !== 'Unknown Opening');

  // Move 12. Qb5 (ply 22) hangs the Queen on b5 -> must be classified as blunder
  const qb5 = analyzed.review.records.find((r) => r.san === 'Qb5');
  assert.ok(qb5, 'Qb5 record should exist');
  assert.equal(qb5.classification.type, 'blunder', `Expected Qb5 to be blunder, got ${qb5.classification.type}`);
  assert.ok(qb5.classification.winDrop >= 18, `Expected large winDrop for Qb5, got ${qb5.classification.winDrop}`);
  assert.ok(qb5.classification.accuracy < 50, `Expected low accuracy for Qb5, got ${qb5.classification.accuracy}`);

  // Summaries must have real accuracy & counts for /review compatibility
  assert.ok(Number.isFinite(analyzed.review.summaries.w.accuracy));
  assert.ok(analyzed.review.summaries.w.counts.blunder >= 1);
  assert.ok(analyzed.review.summaries.b.accuracy > analyzed.review.summaries.w.accuracy);
});

test('Empty state returns zero filler across Overview and all 5 deep-dive reports', () => {
  const profile = buildDnaEloProfile({
    library: [],
    games: [],
    progress: {},
    accountSync: null,
    timeControl: 'all',
    rangeDays: 90
  });

  assert.equal(profile.hasAnyGames, false);
  assert.equal(profile.estimatedElo, null);
  assert.equal(profile.topPercent, null);
  assert.equal(profile.winRate, null);
  assert.equal(profile.averageAccuracy, null);
  assert.equal(profile.rating.now, null);
  assert.equal(profile.rating.highest, null);
  assert.equal(profile.rating.lowest, null);
  for (const pillar of profile.pillars) {
    assert.equal(pillar.elo, null, `Empty pillar ${pillar.id} must be null`);
  }

  const reports = buildAllDnaReports(profile.analyzedItems, profile);
  for (const id of ['opening', 'blunders', 'tactics', 'conversion', 'clock']) {
    assert.equal(reports[id].elo, null, `Empty report ${id}.elo must be null`);
    assert.deepEqual(reports[id].trendPoints, [], `Empty report ${id}.trendPoints must be empty`);
  }
  assert.equal(reports.clock.blunderWindow, null);
  assert.equal(reports.clock.scrambleWindow, null);
  assert.equal(reports.clock.clockTightMove, null);
  assert.equal(reports.blunders.breakdown.spotlessPct, 0);
});

test('Unreviewed games power Overview + all 5 subpages and time-control filter updates every report', () => {
  clearAnalyzerCache();
  const sampleGames = [
    // Rapid Game 1: White wins cleanly with Scholar's mate threat / solid Italian
    {
      key: 'rapid-1',
      white: 'hero',
      black: 'r1',
      whiteRating: 1460,
      blackRating: 1440,
      username: 'hero',
      userColor: 'w',
      result: '1-0',
      timeControl: '600+0',
      playedAt: NOW - 12 * DAY_MS,
      pgn: makeTimedPgn({
        white: 'hero',
        black: 'r1',
        whiteElo: 1460,
        blackElo: 1440,
        result: '1-0',
        timeControl: '600+0',
        date: '2026.11.24',
        moves: [
          '1. e4 {[%clk 0:09:58]} e5 {[%clk 0:09:56]}',
          '2. Nf3 {[%clk 0:09:54]} Nc6 {[%clk 0:09:50]}',
          '3. Bc4 {[%clk 0:09:48]} Nf6 {[%clk 0:09:42]}',
          '4. d3 {[%clk 0:09:40]} Bc5 {[%clk 0:09:33]}',
          '5. O-O {[%clk 0:09:30]} d6 {[%clk 0:09:20]}',
          '6. c3 {[%clk 0:09:15]} a6 {[%clk 0:09:05]}',
          '7. Bb3 {[%clk 0:08:58]} O-O {[%clk 0:08:50]}',
          '8. Nbd2 {[%clk 0:08:40]} h6 {[%clk 0:08:30]}',
          '9. h3 {[%clk 0:08:22]} Ba7 {[%clk 0:08:12]}',
          '10. Re1 {[%clk 0:08:05]} Nh5 {[%clk 0:07:50]}',
          '11. Nf1 {[%clk 0:07:42]} Qf6 {[%clk 0:07:25]}',
          '12. Be3 {[%clk 0:07:15]} Qg6 {[%clk 0:07:00]}',
          '13. Nh4 {[%clk 0:06:50]} Qf6 {[%clk 0:06:35]}',
          '14. Qxh5 {[%clk 0:06:22]} Bxe3 {[%clk 0:06:00]}',
          '15. Nxe3 {[%clk 0:05:48]} g6 {[%clk 0:05:25]}',
          '16. Qxh6 {[%clk 0:05:10]} Qg7 {[%clk 0:04:45]}',
          '17. Qxg6 {[%clk 0:04:30]} Qxg6 {[%clk 0:04:10]}',
          '18. Nxg6 {[%clk 0:03:55]} Kg7 {[%clk 0:03:35]}',
          '19. Nxf8 {[%clk 0:03:20]} Kxf8 {[%clk 0:03:05]}',
          '20. Nd5 {[%clk 0:02:55]} Be6 {[%clk 0:02:35]}',
          '21. Nxc7 {[%clk 0:02:20]} Rc8 {[%clk 0:02:00]}',
          '22. Nxe6+ {[%clk 0:01:45]} fxe6 {[%clk 0:01:30]}',
          '23. Bxe6 {[%clk 0:01:15]} Re8 {[%clk 0:01:00]}',
          '24. Bd5 {[%clk 0:00:50]} Kg7 {[%clk 0:00:40]}',
          '25. Bxc6 {[%clk 0:00:35]} bxc6 {[%clk 0:00:25]}'
        ].join(' ')
      })
    },
    // Rapid Game 2: Black wins with Sicilian
    {
      key: 'rapid-2',
      white: 'r2',
      black: 'hero',
      whiteRating: 1450,
      blackRating: 1478,
      username: 'hero',
      userColor: 'b',
      result: '0-1',
      timeControl: '600+0',
      playedAt: NOW - 8 * DAY_MS,
      pgn: makeTimedPgn({
        white: 'r2',
        black: 'hero',
        whiteElo: 1450,
        blackElo: 1478,
        result: '0-1',
        timeControl: '600+0',
        date: '2026.11.28',
        moves: [
          '1. e4 {[%clk 0:09:57]} c5 {[%clk 0:09:56]}',
          '2. Nf3 {[%clk 0:09:50]} d6 {[%clk 0:09:49]}',
          '3. d4 {[%clk 0:09:42]} cxd4 {[%clk 0:09:40]}',
          '4. Nxd4 {[%clk 0:09:35]} Nf6 {[%clk 0:09:32]}',
          '5. Nc3 {[%clk 0:09:24]} a6 {[%clk 0:09:20]}',
          '6. Be2 {[%clk 0:09:12]} e5 {[%clk 0:09:06]}',
          '7. Nb3 {[%clk 0:08:58]} Be7 {[%clk 0:08:52]}',
          '8. O-O {[%clk 0:08:42]} O-O {[%clk 0:08:36]}',
          '9. Be3 {[%clk 0:08:22]} Be6 {[%clk 0:08:15]}',
          '10. Qd2 {[%clk 0:08:02]} Nbd7 {[%clk 0:07:50]}',
          '11. Rad1 {[%clk 0:07:30]} Qc7 {[%clk 0:07:15]}',
          '12. f4 {[%clk 0:06:55]} b5 {[%clk 0:06:40]}',
          '13. f5 {[%clk 0:06:15]} Bc4 {[%clk 0:05:55]}',
          '14. Bxc4 {[%clk 0:05:30]} Qxc4 {[%clk 0:05:10]}',
          '15. Qd3 {[%clk 0:04:45]} Qxd3 {[%clk 0:04:20]}',
          '16. cxd3 {[%clk 0:04:05]} b4 {[%clk 0:03:45]}',
          '17. Ne2 {[%clk 0:03:20]} d5 {[%clk 0:02:55]}',
          '18. exd5 {[%clk 0:02:35]} Nxd5 {[%clk 0:02:10]}',
          '19. Bf2 {[%clk 0:01:55]} N7f6 {[%clk 0:01:35]}',
          '20. Ng3 {[%clk 0:01:20]} Ng4 {[%clk 0:00:55]}',
          '21. Ne4 {[%clk 0:00:48]} Nxf2 {[%clk 0:00:40]}',
          '22. Rxf2 {[%clk 0:00:35]} Rfd8 {[%clk 0:00:28]}'
        ].join(' ')
      })
    },
    // Blitz Game 1: Hero plays Queen's Gambit and blunders + flags on time
    {
      key: 'blitz-1',
      white: 'hero',
      black: 'b1',
      whiteRating: 1290,
      blackRating: 1320,
      username: 'hero',
      userColor: 'w',
      result: '0-1',
      timeControl: '180+0',
      termination: 'Time forfeit',
      playedAt: NOW - 4 * DAY_MS,
      pgn: makeTimedPgn({
        white: 'hero',
        black: 'b1',
        whiteElo: 1290,
        blackElo: 1320,
        result: '0-1',
        timeControl: '180+0',
        termination: 'Time forfeit',
        date: '2026.12.02',
        moves: [
          '1. d4 {[%clk 0:02:58]} d5 {[%clk 0:02:57]}',
          '2. c4 {[%clk 0:02:54]} e6 {[%clk 0:02:53]}',
          '3. Nc3 {[%clk 0:02:48]} Nf6 {[%clk 0:02:47]}',
          '4. Bg5 {[%clk 0:02:40]} Be7 {[%clk 0:02:38]}',
          '5. e3 {[%clk 0:02:30]} O-O {[%clk 0:02:29]}',
          '6. Nf3 {[%clk 0:02:18]} Nbd7 {[%clk 0:02:16]}',
          '7. Qc2 {[%clk 0:01:58]} c6 {[%clk 0:02:02]}',
          '8. Bd3 {[%clk 0:01:30]} dxc4 {[%clk 0:01:54]}',
          '9. Bxc4 {[%clk 0:01:05]} b5 {[%clk 0:01:44]}',
          '10. Bd3 {[%clk 0:00:40]} Bb7 {[%clk 0:01:36]}',
          '11. O-O {[%clk 0:00:18]} a6 {[%clk 0:01:28]}',
          '12. Ne5 {[%clk 0:00:12]} Nxe5 {[%clk 0:01:20]}',
          '13. dxe5 {[%clk 0:00:08]} Nd5 {[%clk 0:01:12]}',
          '14. Bxe7 {[%clk 0:00:04]} Qxe7 {[%clk 0:01:05]}',
          '15. Bxh7+ {[%clk 0:00:02]} Kh8 {[%clk 0:01:00]}',
          '16. Qe4 {[%clk 0:00:01]} g6 {[%clk 0:00:54]}',
          '17. Qg4 {[%clk 0:00:00.5]} Kxh7 {[%clk 0:00:50]}'
        ].join(' ')
      })
    },
    // Blitz Game 2: Hero plays French Defense as Black and loses after blunder
    {
      key: 'blitz-2',
      white: 'b2',
      black: 'hero',
      whiteRating: 1315,
      blackRating: 1275,
      username: 'hero',
      userColor: 'b',
      result: '1-0',
      timeControl: '180+2',
      playedAt: NOW - 1 * DAY_MS,
      pgn: makeTimedPgn({
        white: 'b2',
        black: 'hero',
        whiteElo: 1315,
        blackElo: 1275,
        result: '1-0',
        timeControl: '180+2',
        date: '2026.12.05',
        moves: [
          '1. e4 {[%clk 0:02:59]} e6 {[%clk 0:02:58]}',
          '2. d4 {[%clk 0:02:56]} d5 {[%clk 0:02:55]}',
          '3. Nc3 {[%clk 0:02:50]} Nf6 {[%clk 0:02:48]}',
          '4. Bg5 {[%clk 0:02:44]} Be7 {[%clk 0:02:40]}',
          '5. e5 {[%clk 0:02:36]} Nfd7 {[%clk 0:02:32]}',
          '6. Bxe7 {[%clk 0:02:28]} Qxe7 {[%clk 0:02:24]}',
          '7. f4 {[%clk 0:02:18]} O-O {[%clk 0:02:12]}',
          '8. Nf3 {[%clk 0:02:10]} c5 {[%clk 0:02:02]}',
          '9. Qd2 {[%clk 0:01:58]} Nc6 {[%clk 0:01:48]}',
          '10. dxc5 {[%clk 0:01:45]} Qxc5 {[%clk 0:01:30]}',
          '11. O-O-O {[%clk 0:01:32]} Qa3 {[%clk 0:00:50]}', // Blunder: hangs queen to bxa3!
          '12. bxa3 {[%clk 0:01:28]} Nc5 {[%clk 0:00:25]}',
          '13. Bb5 {[%clk 0:01:20]} Bd7 {[%clk 0:00:15]}',
          '14. Bxc6 {[%clk 0:01:12]} Bxc6 {[%clk 0:00:08]}'
        ].join(' ')
      })
    }
  ];

  const t0 = performance.now();
  const dataset = buildAnalyzedGameDataset({ library: [], games: sampleGames, accountSync: null });
  const elapsedFirst = performance.now() - t0;

  assert.equal(dataset.items.length, 4);
  assert.equal(dataset.algorithmicCount, 4);
  assert.equal(dataset.stockfishCount, 0);
  assert.ok(elapsedFirst < 15000, `Analyzing 4 full games should be fast, took ${elapsedFirst.toFixed(0)}ms`);

  // Second run hits cache instantaneously
  const t1 = performance.now();
  const datasetCached = buildAnalyzedGameDataset({ library: [], games: sampleGames, accountSync: null });
  const elapsedCached = performance.now() - t1;
  assert.equal(datasetCached.items.length, 4);
  assert.ok(elapsedCached < 50, `Cached run should be <50ms, took ${elapsedCached.toFixed(1)}ms`);

  // Build All / Rapid / Blitz profiles + reports
  const allProfile = buildDnaEloProfile({
    library: [],
    games: sampleGames,
    timeControl: 'all',
    rangeDays: 90,
    preAnalyzedDataset: dataset
  });
  const rapidProfile = buildDnaEloProfile({
    library: [],
    games: sampleGames,
    timeControl: 'rapid',
    rangeDays: 90,
    preAnalyzedDataset: dataset
  });
  const blitzProfile = buildDnaEloProfile({
    library: [],
    games: sampleGames,
    timeControl: 'blitz',
    rangeDays: 90,
    preAnalyzedDataset: dataset
  });

  // Overview assertions
  assert.equal(allProfile.totalGames, 4);
  assert.equal(allProfile.reviewedGames, 4);
  assert.equal(allProfile.winRate, 50);
  assert.ok(Number.isFinite(allProfile.estimatedElo) && allProfile.estimatedElo > 500);
  assert.ok(Number.isFinite(allProfile.averageAccuracy) && allProfile.averageAccuracy > 0);
  for (const pillar of allProfile.pillars) {
    assert.ok(Number.isFinite(pillar.elo), `Pillar ${pillar.id} should have a real Elo, got ${pillar.elo}`);
  }

  // Rapid vs Blitz must produce genuinely different Overview stats
  assert.equal(rapidProfile.totalGames, 2);
  assert.equal(rapidProfile.winRate, 100);
  assert.equal(blitzProfile.totalGames, 2);
  assert.equal(blitzProfile.winRate, 0);
  assert.ok(rapidProfile.estimatedElo > blitzProfile.estimatedElo, 'Rapid (2 wins, higher rating) should exceed Blitz (2 losses, blunders)');

  // All 5 deep reports for All, Rapid, and Blitz
  const allReports = buildAllDnaReports(allProfile.analyzedItems, allProfile);
  const rapidReports = buildAllDnaReports(rapidProfile.analyzedItems, rapidProfile);
  const blitzReports = buildAllDnaReports(blitzProfile.analyzedItems, blitzProfile);

  // Openings subpage
  assert.equal(allReports.opening.gamesCount, 4);
  assert.equal(rapidReports.opening.gamesCount, 2);
  assert.equal(blitzReports.opening.gamesCount, 2);
  assert.ok(allReports.opening.whiteOpenings.length >= 1);
  assert.ok(allReports.opening.blackOpenings.length >= 1);
  assert.ok(allReports.opening.trendPoints.length >= 2);
  assert.notEqual(
    rapidReports.opening.whiteOpenings[0]?.name,
    blitzReports.opening.whiteOpenings[0]?.name,
    'Rapid White opening (Italian) should differ from Blitz White opening (Queen Gambit)'
  );

  // Blunders subpage
  assert.equal(allReports.blunders.gamesCount, 4);
  assert.ok(blitzReports.blunders.worstMoves.length >= 1, 'Blitz blunders (Qa3, etc.) should populate worstMoves');
  assert.ok(blitzReports.blunders.blundersPerGame > rapidReports.blunders.blundersPerGame);

  // Tactics subpage
  assert.equal(allReports.tactics.gamesCount, 4);
  assert.ok(Number.isFinite(allReports.tactics.elo));

  // Conversion subpage
  assert.equal(allReports.conversion.gamesCount, 4);
  assert.ok(Number.isFinite(allReports.conversion.elo));

  // Clock subpage
  assert.equal(allReports.clock.gamesWithClocks, 4);
  assert.equal(rapidReports.clock.gamesWithClocks, 2);
  assert.equal(blitzReports.clock.gamesWithClocks, 2);
  assert.ok(blitzReports.clock.timeTrouble.gamesLostOnTime >= 1, 'Blitz flag game must count as lost on time');
  assert.equal(rapidReports.clock.timeTrouble.gamesLostOnTime, 0);
  assert.ok(blitzReports.clock.timeTrouble.gamesInTimeTroublePct > 0);
  assert.ok(allReports.clock.moveTimeCurve.some((pt) => Number.isFinite(pt.avgSeconds)), 'Clock curve must have real move times');
});

test('Time-control filters anchor baselineElo to the matching account rating and return null when empty', () => {
  clearAnalyzerCache();
  const mockAccountSync = {
    primaryId: 'acc-1',
    rows: [{ id: 'acc-1', primary: true, username: '1qschool1', providerLabel: 'Chess.com' }],
    view: { rating: 1221 },
    accountRating: (_id, tc) => ({ rapid: 1221, bullet: 1021, blitz: 1005 }[tc] ?? null)
  };
  const bulletOnlyGames = [
    {
      key: 'b-only-1',
      white: '1qschool1',
      black: 'opp',
      whiteRating: 1021,
      blackRating: 1015,
      username: '1qschool1',
      userColor: 'w',
      result: '1-0',
      timeControl: '60+0',
      playedAt: NOW - DAY_MS,
      pgn: makeTimedPgn({
        white: '1qschool1',
        black: 'opp',
        whiteElo: 1021,
        blackElo: 1015,
        result: '1-0',
        timeControl: '60+0',
        date: '2026.12.05',
        moves: '1. e4 {[%clk 0:00:59]} e5 {[%clk 0:00:58]} 2. Nf3 {[%clk 0:00:57]} Nc6 {[%clk 0:00:56]} 3. Bc4 {[%clk 0:00:55]} Bc5 {[%clk 0:00:54]}'
      })
    }
  ];

  const dataset = buildAnalyzedGameDataset({ library: [], games: bulletOnlyGames, accountSync: mockAccountSync });

  const bulletProfile = buildDnaEloProfile({
    library: [],
    games: bulletOnlyGames,
    accountSync: mockAccountSync,
    timeControl: 'bullet',
    rangeDays: 90,
    preAnalyzedDataset: dataset
  });
  assert.equal(bulletProfile.baselineElo, 1021, 'Bullet filter should anchor to Bullet rating (1021), not Rapid (1221)');
  assert.equal(bulletProfile.rating.now, 1021);

  const emptyBlitzProfile = buildDnaEloProfile({
    library: [],
    games: bulletOnlyGames,
    accountSync: mockAccountSync,
    timeControl: 'blitz',
    rangeDays: 90,
    preAnalyzedDataset: dataset
  });
  assert.equal(emptyBlitzProfile.totalGames, 0);
  assert.equal(emptyBlitzProfile.estimatedElo, null, 'Empty Blitz filter must return null estimatedElo instead of Rapid rating');
  assert.equal(emptyBlitzProfile.rating.now, null, 'Empty Blitz filter must return null rating.now');
});

