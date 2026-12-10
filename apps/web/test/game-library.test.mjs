import test from 'node:test';
import assert from 'node:assert/strict';
import {
  accountDisplayName, formatTimeControl, gameFromPgn, gameIdentityKeys, mergeGames, migrateGames,
  parsePgnText, splitPgnGames
} from '../src/state/game-library.js';

const RAPID = `[Event "Rated Rapid game"]
[Site "Local fixture"]
[Date "2026.11.20"]
[White "river_knight"]
[Black "quiet_pawn"]
[Result "1-0"]
[TimeControl "600+0"]
[WhiteElo "1221"]
[BlackElo "1188"]
[Termination "Normal"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 1-0`;

const BLITZ = `[Event "Rated Blitz game"]
[Site "Local fixture"]
[Date "2026.11.19"]
[White "quiet_pawn"]
[Black "river_knight"]
[Result "0-1"]
[TimeControl "180+2"]
[WhiteElo "1188"]
[BlackElo "1221"]
[Termination "Time forfeit"]

1. d4 d5 2. c4 e6 3. Nc3 Nf6 0-1`;

const MALFORMED = `[Event "Broken fixture"]
[Date "2026.11.18"]
[White "river_knight"]
[Black "quiet_pawn"]
[Result "*"]

1. e4 e5 2. Nf9`;

test('splits multi-game PGNs and keeps each header block with its moves', () => {
  const chunks = splitPgnGames(`${RAPID}\n\n${BLITZ}`);
  assert.equal(chunks.length, 2);
  assert.match(chunks[0], /Rated Rapid/);
  assert.doesNotMatch(chunks[0], /Rated Blitz/);
  assert.match(chunks[1], /Rated Blitz/);
});

test('parses a multi-game PGN and reports a malformed game without blocking the valid one', () => {
  const account = { username: 'river_knight', provider: 'lichess', label: 'Main', tag: 'primary' };
  const { games, errors } = parsePgnText(`${RAPID}\n\n${MALFORMED}\n\n${BLITZ}`, { account });
  assert.equal(games.length, 2);
  assert.equal(errors.length, 1);
  assert.match(errors[0].label, /river_knight/);
  assert.match(errors[0].message, /Could not read the moves/);
  assert.deepEqual(games.map((game) => game.outcome), ['win', 'win']);
});

test('normalizes provider game identity and deduplicates repeated imports', () => {
  const metadata = { provider: 'lichess', externalId: 'AbCd1234', account: { username: 'river_knight', provider: 'lichess', label: 'Main', tag: 'primary' } };
  const first = gameFromPgn(RAPID, metadata);
  const second = gameFromPgn(RAPID, metadata);
  assert.equal(first.key, 'lichess:AbCd1234');
  assert.equal(first.sourceKey, second.sourceKey);
  assert.equal(first.accountLabel, 'Main');
  assert.equal(first.outcome, 'win');
  assert.equal(first.opponent, 'quiet_pawn');
  assert.equal(first.youRating, 1221);
  assert.equal(first.opponentRating, 1188);
  assert.equal(mergeGames([first], [second]).length, 1);
});

test('deduplicates plain PGNs by the normalized moves and headers hash', () => {
  const one = gameFromPgn(RAPID);
  const two = gameFromPgn(`${RAPID}\n\n`);
  assert.ok(one.key.startsWith('pgn:'));
  assert.equal(one.key, two.key);
  assert.equal(mergeGames([one], [two]).length, 1);
});

test('deduplication keys cover both provider ids and normalized PGNs', () => {
  const game = gameFromPgn(RAPID, { provider: 'chesscom', externalId: '12345678' });
  const keys = [...gameIdentityKeys(game)];
  assert.ok(keys.includes('chesscom:12345678'));
  assert.equal(keys.length, 3);
});

test('migrates old review-only library entries without changing the saved review', () => {
  const records = [
    { ply: 0, moveNumber: 1, color: 'w', san: 'e4', uci: 'e2e4', prevFen: 'start', fen: 'after' },
    { ply: 1, moveNumber: 1, color: 'b', san: 'e5', uci: 'e7e5', prevFen: 'after', fen: 'final' }
  ];
  const legacy = [{
    id: 7,
    sourceKey: 'legacy-normalized-key',
    title: 'river_knight vs quiet_pawn',
    importSource: 'chesscom',
    username: 'river_knight',
    review: {
      headers: { White: 'river_knight', Black: 'quiet_pawn', Result: '1-0', Date: '2026.11.17' },
      records,
      summaries: { w: { accuracy: 81 }, b: { accuracy: 74 } }
    }
  }];
  const before = JSON.stringify(legacy);
  const games = migrateGames(legacy, []);
  assert.equal(games.length, 1);
  assert.equal(games[0].opponent, 'quiet_pawn');
  assert.equal(games[0].accountLabel, '', 'legacy entries have no account tag to invent');
  assert.equal(games[0].moveCount, 2);
  assert.equal(JSON.stringify(legacy), before, 'migration must not mutate the saved review library');
});

test('account labels never expose an auto-filled username', () => {
  assert.equal(accountDisplayName({ username: 'river_knight', label: 'river_knight', tag: 'primary', provider: 'lichess' }), 'Primary');
  assert.equal(accountDisplayName({ username: 'river_knight', label: 'Study', tag: 'alt', provider: 'lichess' }), 'Study');
  assert.equal(accountDisplayName({ username: 'river_knight', label: '', tag: 'other', provider: 'chesscom' }), 'Other');
  assert.equal(accountDisplayName({ username: 'river_knight', label: '', tag: '', provider: 'lichess' }), 'Lichess');
});

test('time controls are shown as category plus minutes and increment', () => {
  assert.equal(formatTimeControl('600+0'), 'Rapid 10+0');
  assert.equal(formatTimeControl('180+2'), 'Blitz 3+2');
  assert.equal(formatTimeControl('60+0'), 'Bullet 1+0');
  assert.equal(formatTimeControl('1800+30'), 'Classical 30+30');
  assert.equal(formatTimeControl(''), '—');
});

test('orders same-day games newest-first using EndTime headers and explicit endTime', () => {
  const earlierPgn = `[Event "Live Chess"]
[Date "2026.11.24"]
[EndDate "2026.11.24"]
[EndTime "18:10:05"]
[White "1qschool1"]
[Black "older_opp"]
[Result "1-0"]

1. e4 e5 2. Nf3 Nc6 1-0`;
  const laterPgn = `[Event "Live Chess"]
[Date "2026.11.24"]
[EndDate "2026.11.24"]
[EndTime "21:45:12"]
[White "1qschool1"]
[Black "newer_opp"]
[Result "0-1"]

1. d4 d5 2. c4 e6 0-1`;
  const earlier = gameFromPgn(earlierPgn, { provider: 'chesscom', externalId: '1001', username: '1qschool1' });
  const later = gameFromPgn(laterPgn, { provider: 'chesscom', externalId: '1002', username: '1qschool1' });
  const merged = mergeGames([earlier], [later]);
  assert.equal(merged[0].opponent, 'newer_opp');
  assert.equal(merged[1].opponent, 'older_opp');
  assert.ok(later.playedAt > earlier.playedAt);

  // Explicit endTime (ms epoch from provider API) takes precedence over PGN headers.
  const explicitTs = Date.UTC(2026, 10, 24, 23, 55, 0);
  const withExplicit = gameFromPgn(earlierPgn, { provider: 'chesscom', externalId: '1003', endTime: explicitTs, username: '1qschool1' });
  assert.equal(withExplicit.playedAt, explicitTs);
});

test('mergeGames upgrades legacy noon timestamps and fills missing account metadata on re-sync', () => {
  const legacyNoon = gameFromPgn(RAPID, { provider: 'chesscom', externalId: '9901', username: 'river_knight' });
  // Legacy RAPID has no EndTime/UTCTime so playedAt lands on 12:00:00.000 UTC.
  assert.equal(legacyNoon.playedAt % 86400000, 12 * 3600000);
  assert.equal(legacyNoon.accountId, '');

  const syncedTs = Date.UTC(2026, 10, 20, 22, 15, 30);
  const resynced = gameFromPgn(RAPID, {
    provider: 'chesscom',
    externalId: '9901',
    endTime: syncedTs,
    url: 'https://www.chess.com/game/live/9901',
    account: { id: 'acc-1', provider: 'chesscom', username: 'river_knight', label: 'Main', tag: 'primary' }
  });
  const merged = mergeGames([legacyNoon], [resynced]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].playedAt, syncedTs);
  assert.equal(merged[0].accountId, 'acc-1');
  assert.equal(merged[0].accountLabel, 'Main');
  assert.equal(merged[0].url, 'https://www.chess.com/game/live/9901');
});

