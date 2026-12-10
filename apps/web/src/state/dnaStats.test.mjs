import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MISTAKE_TYPES, TIME_PRESSURE_SECONDS, accuracyTrend, clockToSeconds,
  identifiedPlayerGames, mistakeTypeCounts, openingMistakeStats,
  playerRecords, timePressureReport
} from './dnaStats.js';

function reviewItem({ id = 1, title = 'Game', username, white = 'Ann', black = 'Bob', records = [], summaries = {}, pgn = '' }) {
  return { id, title, username, review: { records, summaries, pgn, headers: { White: white, Black: black } } };
}

function record(ply, { type = 'excellent', color = 'w' } = {}) {
  return { ply, color, san: 'e4', prevFen: `fen-${ply}`, classification: { type, winDrop: 0 } };
}

test('identifiedPlayerGames matches the username against either color', () => {
  const library = [
    reviewItem({ id: 1, username: 'ann', white: 'Ann' }),
    reviewItem({ id: 2, username: 'BOB', black: 'bob' }),
    reviewItem({ id: 3, username: 'nobody' }),
    reviewItem({ id: 4 })
  ];
  const identified = identifiedPlayerGames(library);
  assert.deepEqual(identified.map(({ playerColor }) => playerColor), ['w', 'b']);
  const records = playerRecords(identified);
  // playerRecords filters each game's records to the identified color.
  const withRecords = identifiedPlayerGames([
    reviewItem({ id: 1, username: 'ann', white: 'Ann', records: [record(0, { color: 'w' }), record(1, { color: 'b' })] })
  ]);
  assert.deepEqual(playerRecords(withRecords).map((entry) => entry.color), ['w']);
  assert.equal(records.length, 0);
});

test('clockToSeconds parses M:SS and H:MM:SS stamps and rejects malformed ones', () => {
  assert.equal(clockToSeconds('4:59'), 299);
  assert.equal(clockToSeconds('0:04:59'), 299);
  assert.equal(clockToSeconds('1:04:59'), 3899);
  assert.equal(clockToSeconds('0:00:29'), 29);
  assert.equal(clockToSeconds(''), null);
  assert.equal(clockToSeconds('x:10'), null);
  assert.equal(clockToSeconds('1:2:3:4'), null);
});

test('timePressureReport counts mistakes under the threshold only for clocked games', () => {
  const lowClockPgn = '1. e4 {[%clk 0:00:29]} e5 {[%clk 0:00:29]} 2. Qh5 {[%clk 0:00:20]} Nc6 {[%clk 0:05:00]}';
  const games = [
    reviewItem({
      id: 1,
      username: 'ann',
      white: 'Ann',
      pgn: lowClockPgn,
      records: [
        record(0, { type: 'blunder' }), // 29s left: counts
        record(2, { type: 'mistake' }), // 20s left: counts
        { ...record(99, { type: 'blunder' }) } // ply 99 has no clock stamp: ignored
      ]
    }),
    reviewItem({ id: 2, username: 'ann', white: 'Ann', pgn: '1. d4 d5', records: [record(0, { type: 'blunder' })] })
  ];
  const identified = identifiedPlayerGames(games);
  const report = timePressureReport(identified);
  assert.equal(report.anyClocks, true);
  assert.equal(report.clockGames, 1);
  assert.equal(report.timedMoves, 2);
  assert.equal(report.mistakes, 2);
  assert.ok(TIME_PRESSURE_SECONDS === 30);
});

test('timePressureReport reports no clocks when no game carries clock data', () => {
  const identified = identifiedPlayerGames([reviewItem({ id: 1, username: 'ann', white: 'Ann', pgn: '1. d4 d5', records: [record(0, { type: 'blunder' })] })]);
  const report = timePressureReport(identified);
  assert.equal(report.anyClocks, false);
  assert.equal(report.timedMoves, 0);
});

test('accuracyTrend sorts by save time and reads direction from the halves', () => {
  const game = (id, accuracy) => reviewItem({ id, username: 'ann', white: 'Ann', summaries: { w: { accuracy } } });
  const improving = accuracyTrend(identifiedPlayerGames([game(4, 80), game(3, 50), game(2, 52), game(1, 48)]));
  assert.deepEqual(improving.samples.map((sample) => sample.accuracy), [48, 52, 50, 80]);
  assert.equal(improving.latest, 80);
  assert.equal(improving.trend, 'improving');
  const slipping = accuracyTrend(identifiedPlayerGames([game(4, 40), game(3, 45), game(2, 70), game(1, 72)]));
  assert.equal(slipping.trend, 'slipping');
  const short = accuracyTrend(identifiedPlayerGames([game(1, 60)]));
  assert.equal(short.trend, null);
  assert.equal(short.latest, 60);
  assert.deepEqual(accuracyTrend([]).samples, []);
});

test('mistakeTypeCounts counts the mistake family in canonical order', () => {
  const records = [
    record(0, { type: 'blunder' }),
    record(1, { type: 'blunder' }),
    record(2, { type: 'inaccuracy' }),
    record(3, { type: 'book' }),
    record(4, { type: 'excellent' })
  ];
  assert.deepEqual(mistakeTypeCounts(records), { blunder: 2, mistake: 0, miss: 0, inaccuracy: 1 });
  assert.deepEqual(MISTAKE_TYPES, ['blunder', 'mistake', 'miss', 'inaccuracy']);
});

test('openingMistakeStats counts opening-phase errors per game and position', () => {
  const games = identifiedPlayerGames([
    reviewItem({ id: 1, username: 'ann', white: 'Ann', records: [record(6, { type: 'blunder' }), record(20, { type: 'mistake' })] }),
    reviewItem({ id: 2, username: 'ann', white: 'Ann', records: [record(8, { type: 'inaccuracy' })] }),
    reviewItem({ id: 3, username: 'ann', white: 'Ann', records: [record(12, { type: 'blunder' })] }),
    reviewItem({ id: 4, username: 'ann', white: 'Ann', records: [record(4, { type: 'excellent' })] })
  ]);
  const stats = openingMistakeStats(games);
  assert.equal(stats.games, 4);
  assert.equal(stats.gamesWithOpeningError, 2);
  assert.equal(stats.positions, 2);
});

