const test = require('node:test');
const assert = require('node:assert/strict');
const {
  validateChesscomUsername,
  validateArchiveYearMonth,
  buildChesscomUpstreamUrl,
  slimChesscomMonthlyArchive
} = require('../src/chesscom-proxy');

test('validateChesscomUsername accepts valid handles and rejects traversal or invalid characters', () => {
  assert.equal(validateChesscomUsername('1qschool1'), '1qschool1');
  assert.equal(validateChesscomUsername('  MaxJ_is-bad  '), 'maxj_is-bad');
  assert.equal(validateChesscomUsername('a'), null);
  assert.equal(validateChesscomUsername('../admin'), null);
  assert.equal(validateChesscomUsername('user/stats?x=1'), null);
  assert.equal(validateChesscomUsername('user@chess.com'), null);
  assert.equal(validateChesscomUsername('a'.repeat(41)), null);
});

test('validateArchiveYearMonth enforces plausible Chess.com archive bounds', () => {
  const fixedNow = new Date('2026-12-02T00:00:00Z');
  assert.deepEqual(validateArchiveYearMonth('2026', '4', fixedNow), { year: 2026, month: 4, monthPad: '04' });
  assert.deepEqual(validateArchiveYearMonth(2026, 12, fixedNow), { year: 2026, month: 12, monthPad: '12' });
  assert.equal(validateArchiveYearMonth(2006, 12, fixedNow), null);
  assert.equal(validateArchiveYearMonth(2035, 1, fixedNow), null);
  assert.equal(validateArchiveYearMonth(2026, 0, fixedNow), null);
  assert.equal(validateArchiveYearMonth(2026, 13, fixedNow), null);
  assert.equal(validateArchiveYearMonth('2026', 'ab', fixedNow), null);
});

test('buildChesscomUpstreamUrl builds strictly scoped api.chess.com URLs', () => {
  assert.equal(
    buildChesscomUpstreamUrl('stats', '1qschool1'),
    'https://api.chess.com/pub/player/1qschool1/stats'
  );
  assert.equal(
    buildChesscomUpstreamUrl('archives', '1qschool1'),
    'https://api.chess.com/pub/player/1qschool1/games/archives'
  );
  assert.equal(
    buildChesscomUpstreamUrl('month', '1qschool1', { year: 2026, month: 3 }),
    'https://api.chess.com/pub/player/1qschool1/games/2026/03'
  );
  assert.equal(buildChesscomUpstreamUrl('stats', '../etc/passwd'), null);
  assert.equal(buildChesscomUpstreamUrl('month', '1qschool1', { year: 1999, month: 1 }), null);
  assert.equal(buildChesscomUpstreamUrl('other', '1qschool1'), null);
});

test('slimChesscomMonthlyArchive strips multi-KB PGNs and keeps only rated standard rating fields', () => {
  const slimmed = slimChesscomMonthlyArchive({
    games: [
      {
        uuid: 'g-1',
        url: 'https://www.chess.com/game/live/1',
        rated: true,
        rules: 'chess',
        time_class: 'blitz',
        end_time: 1700000100,
        pgn: '[Event "Live"]\n1. e4 {[%clk 0:03:00]} e5 {[%clk 0:03:00]} 1-0',
        tcn: 'mC0S',
        fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        white: { username: 'Hikaru', rating: 3300, result: 'win', '@id': 'https://api.chess.com/pub/player/hikaru' },
        black: { username: 'Opponent', rating: 3100, result: 'resigned' }
      },
      {
        uuid: 'g-unrated',
        rated: false,
        rules: 'chess',
        time_class: 'blitz',
        end_time: 1700000200,
        pgn: '1. e4 e5 *',
        white: { username: 'Hikaru', rating: 3300, result: 'win' },
        black: { username: 'Friend', rating: 2000, result: 'resigned' }
      },
      {
        uuid: 'g-variant',
        rated: true,
        rules: 'chess960',
        time_class: 'blitz',
        end_time: 1700000300,
        pgn: '1. e4 e5 *',
        white: { username: 'Hikaru', rating: 2900, result: 'win' },
        black: { username: 'Other', rating: 2800, result: 'resigned' }
      }
    ]
  });
  assert.equal(slimmed.games.length, 1);
  assert.equal(slimmed.games[0].pgn, undefined);
  assert.equal(slimmed.games[0].tcn, undefined);
  assert.equal(slimmed.games[0].fen, undefined);
  assert.equal(slimmed.games[0].white['@id'], undefined);
  assert.deepEqual(slimmed.games[0], {
    uuid: 'g-1',
    url: 'https://www.chess.com/game/live/1',
    rated: true,
    rules: 'chess',
    time_class: 'blitz',
    end_time: 1700000100,
    white: { username: 'Hikaru', rating: 3300, result: 'win' },
    black: { username: 'Opponent', rating: 3100, result: 'resigned' }
  });
});

