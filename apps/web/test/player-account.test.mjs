import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  accountSummary, buildPlayerGames, colorBreakdown, formatAccountDate,
  openingBreakdown, pgnRatingSource, phaseBreakdown, playerAccounts, ratingEstimate, ratingSeries
} from '../src/state/player-account.js';

function game({ color = 'w', date = '2026.08.16', result = '1-0', timeControl = '600+0', opening = 'Italian Game', username = 'Player', rating = '1600' } = {}) {
  const headers = {
    White: color === 'w' ? 'Player' : 'Opponent',
    Black: color === 'b' ? 'Player' : 'Opponent',
    WhiteElo: color === 'w' ? rating : '1550',
    BlackElo: color === 'b' ? rating : '1550',
    Result: result,
    Date: date,
    TimeControl: timeControl,
    Opening: opening
  };
  return {
    id: date + color,
    title: 'Game',
    username,
    importSource: 'lichess',
    review: {
      headers,
      records: [
        { moveNumber: 5, color, san: 'Nf3', classification: { type: 'book' } },
        { moveNumber: 15, color, san: 'Re1', classification: { type: 'mistake' } },
        { moveNumber: 34, color, san: 'Kg2', classification: { type: 'miss' } }
      ],
      summaries: { [color]: { accuracy: color === 'w' ? 80 : 70 } }
    }
  };
}

test('buildPlayerGames reads only the identified player side and real headers', () => {
  const games = buildPlayerGames([
    game(),
    game({ color: 'b', date: '2026.08.01', result: '1/2-1/2', timeControl: '300+0', opening: 'Sicilian Defense', rating: '1580' }),
    game({ username: '' })
  ]);
  assert.equal(games.length, 2);
  assert.deepEqual(games.map((entry) => entry.color), ['w', 'b']);
  assert.deepEqual(games.map((entry) => entry.rating), [1600, 1580]);
  assert.deepEqual(games.map((entry) => entry.timeControl), ['rapid', 'blitz']);
  assert.deepEqual(games.map((entry) => entry.result), ['win', 'draw']);
  assert.equal(games[0].date, Date.UTC(2026, 7, 16));
});

test('accountSummary and breakdowns use results, dates and player moves', () => {
  const games = buildPlayerGames([
    game(),
    game({ color: 'b', date: '2026.08.01', result: '1/2-1/2', timeControl: '300+0', opening: 'Sicilian Defense', rating: '1580' })
  ]);
  const summary = accountSummary(games);
  assert.equal(summary.games, 2);
  assert.equal(summary.score, 75);
  assert.equal(summary.latestRating, 1600);
  assert.equal(summary.averageAccuracy, 75);
  const openings = openingBreakdown(games);
  assert.equal(openings.find((entry) => entry.name === 'Italian Game').winRate, 100);
  assert.equal(openings.find((entry) => entry.name === 'Sicilian Defense').winRate, 0);
  const colors = colorBreakdown(games);
  assert.equal(colors[0].score, 100);
  assert.equal(colors[1].score, 50);
  const phases = phaseBreakdown(games);
  assert.deepEqual(phases.map((entry) => entry.rate), [0, 100, 100]);
});

test('ratingSeries filters without inventing dates, and the band needs twenty points', () => {
  const games = buildPlayerGames([
    game(),
    game({ color: 'b', date: '2026.08.01', result: '1/2-1/2', timeControl: '300+0', rating: '1580' }),
    { ...game(), review: { ...game().review, headers: { ...game().review.headers, Date: '', UTCDate: '' } } }
  ]);
  assert.equal(ratingSeries(games, { range: 'all' }).length, 2);
  assert.equal(ratingSeries(games, { timeControl: 'blitz', range: 'all' }).length, 1);
  assert.equal(ratingSeries(games, { provider: 'chesscom', range: 'all' }).length, 0);
  assert.equal(ratingSeries(games, { range: 'all' })[0].username, 'Player');
  assert.equal(ratingEstimate(ratingSeries(games, { range: 'all' })), null);
  const nineteen = Array.from({ length: 19 }, (_, index) => ({
    date: Date.UTC(2026, 7, 1 + index),
    rating: 1500 + index * 10
  }));
  assert.equal(ratingEstimate(nineteen), null);
  const flat = Array.from({ length: 20 }, (_, index) => ({
    date: Date.UTC(2026, 7, 1 + index),
    rating: 1500 + (index % 2)
  }));
  const flatEstimate = ratingEstimate(flat);
  assert.ok(flatEstimate);
  assert.equal(flatEstimate.direction, 'flat');
  assert.match(flatEstimate.label, /^Estimate \d+ \(\d+–\d+\), flat trend$/);
  assert.equal(flatEstimate.points.length, 20);
  assert.ok(flatEstimate.range.max > flatEstimate.range.min);

  const falling = flat.map((point, index) => ({ ...point, rating: 1700 - index * 12 }));
  const fallingEstimate = ratingEstimate(falling);
  assert.equal(fallingEstimate.direction, 'falling');
  assert.match(fallingEstimate.label, /falling trend$/);
  assert.match(pgnRatingSource({ TimeControl: '600+0' }), /^PGN Rapid$/);
});

test('playerAccounts distinguishes local reviews, a token and no account', () => {
  const [lichess, chesscom] = playerAccounts([game()], { lichessConnected: true });
  assert.equal(lichess.state, 'local');
  assert.deepEqual(lichess.usernames, ['Player']);
  assert.equal(chesscom.state, 'off');
  const [tokenOnly] = playerAccounts([], { lichessConnected: true });
  assert.equal(tokenOnly.state, 'token');
  assert.equal(formatAccountDate(Date.UTC(2026, 7, 16)), 'Aug 16, 2026');
});
