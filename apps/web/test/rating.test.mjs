import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  CHESSCOM_REFRESH_MS, DEFAULT_TIME_CONTROL, accountId, archiveCoverage, deriveAccountRows,
  deriveRatingView, filterHistoryRange, historyFor, historyStats, lichessHistoryNotice, makeAccount,
  mergeHistory, normalizeSettings, normalizeUsername, orderedAccounts, parseArchiveMonth,
  parseChesscomMonth, parseChesscomStats, parseLichessProfile, parseLichessRatingHistory,
  logLichessHistoryDiagnostics, planOlderArchiveMonths, recentArchiveMonths, removeAccountState, summarizeLichessHistory,
  syncBackoffMs, usernameError
} from '../src/state/rating.js';

const NOW = Date.UTC(2026, 10, 13, 12, 0, 0);
const account = (username, label, provider = 'chesscom') => makeAccount({ provider, username, label });

function chesscomStats(values) {
  return Object.fromEntries(Object.entries(values).map(([control, rating]) => [
    `chess_${control}`,
    { last: { rating, date: Math.floor(NOW / 1000) }, best: { rating: rating + 40, date: Math.floor(NOW / 1000) }, record: { win: 10, draw: 2, loss: 4 } }
  ]));
}

function game({ white = 'alpha-fixture', black = 'opponent', whiteRating = 1460, blackRating = 1500, result = 'win', timeClass = 'rapid', end = 1_800_000_000, rated = true, rules = 'chess', uuid = 'g1' } = {}) {
  return {
    uuid, rated, rules, time_class: timeClass, end_time: end,
    white: { username: white, rating: whiteRating, result },
    black: { username: black, rating: blackRating, result: result === 'win' ? 'resigned' : 'win' }
  };
}

const alpha = account('alpha-fixture', 'Fixture Main');
const beta = account('beta-fixture', 'Fixture Alt');
const settings = {
  accounts: [alpha, beta],
  primaryId: alpha.id,
  timeControl: 'rapid'
};
const cache = {
  [alpha.id]: {
    provider: 'chesscom', username: alpha.username, lastSynced: NOW - 60_000,
    ratings: { rapid: 1456, blitz: 1502 },
    stats: { rapid: { wins: 2, draws: 0, losses: 0 } },
    history: {
      rapid: [
        { date: NOW - 172_800_000, rating: 1400, timeControl: 'rapid', result: 'win', gameId: 'a1', title: 'vs A' },
        { date: NOW - 86_400_000, rating: 1456, timeControl: 'rapid', result: 'win', gameId: 'a2', title: 'vs B' }
      ],
      blitz: [{ date: NOW - 3600_000, rating: 1502, timeControl: 'blitz', gameId: 'a3' }]
    },
    months: {}, profileUrl: 'https://example.test/alpha'
  },
  [beta.id]: {
    provider: 'chesscom', username: beta.username, lastSynced: NOW - 60_000,
    ratings: { rapid: 1620, blitz: 1710 }, stats: {},
    history: {
      rapid: [{ date: NOW - 86_400_000, rating: 1620, timeControl: 'rapid', gameId: 'b1', title: 'vs C' }],
      blitz: []
    },
    months: {}, profileUrl: 'https://example.test/beta'
  }
};

test('accounts get stable ids, labels and one primary; duplicate usernames are rejected by id', () => {
  assert.equal(accountId('chesscom', 'Alpha-Fixture'), 'chesscom:alpha-fixture');
  assert.equal(normalizeUsername('  alpha-fixture '), 'alpha-fixture');
  assert.equal(normalizeUsername('bad/name'), '');
  assert.equal(usernameError(''), 'Enter a username.');
  assert.equal(account('Alpha-Fixture', '').label, 'Alpha-Fixture');
  const ordered = orderedAccounts({ accounts: [beta, alpha], primaryId: beta.id });
  assert.equal(ordered.primary.id, beta.id);
  assert.deepEqual(ordered.accounts.map((item) => item.id), [beta.id, alpha.id]);
  const duplicate = normalizeSettings({ accounts: [alpha, alpha, beta], primaryId: alpha.id, timeControl: 'blitz' });
  assert.equal(duplicate.accounts.length, 2);
  assert.equal(duplicate.timeControl, 'blitz');
  assert.equal(duplicate.primaryId, alpha.id);
});

test('each account and time control keeps a separate rating and history', () => {
  const view = deriveRatingView({ settings, cache, progress: { rating: 1700, attempts: 9 }, now: NOW });
  assert.equal(view.state, 'connected');
  assert.equal(view.rating, 1456);
  assert.equal(view.accountLabel, 'Fixture Main');
  assert.equal(view.label, 'Fixture Main 1456 · Rapid');
  assert.equal(view.timeControl, 'rapid');

  const blitz = deriveRatingView({ settings: { ...settings, timeControl: 'blitz' }, cache, now: NOW });
  assert.equal(blitz.rating, 1502);
  assert.equal(blitz.label, 'Fixture Main 1502 · Blitz');

  const second = deriveRatingView({ settings: { ...settings, primaryId: beta.id }, cache, now: NOW });
  assert.equal(second.rating, 1620);
  assert.equal(second.label, 'Fixture Alt 1620 · Rapid');

  assert.deepEqual(historyFor(cache[alpha.id], 'rapid').map((point) => point.rating), [1400, 1456]);
  assert.deepEqual(historyFor(cache[beta.id], 'rapid').map((point) => point.rating), [1620]);
  assert.equal(historyFor(cache[alpha.id], 'rapid').some((point) => point.gameId === 'b1'), false);
});

test('the pill never falls back to another account, control or the training estimate', () => {
  const missing = deriveRatingView({
    settings: { ...settings, timeControl: 'classical' }, cache,
    progress: { rating: 1700, attempts: 9 }, now: NOW
  });
  assert.equal(missing.state, 'connected');
  assert.equal(missing.rating, null);
  assert.equal(missing.label, 'Fixture Main · no Classical');

  const noAccounts = deriveRatingView({ settings: { accounts: [], primaryId: '', timeControl: 'rapid' }, progress: { rating: 1500, attempts: 0 }, now: NOW });
  assert.equal(noAccounts.state, 'not-connected');
  assert.equal(noAccounts.label, 'Connect account');

  const estimated = deriveRatingView({ settings: { accounts: [], primaryId: '', timeControl: 'rapid' }, progress: { rating: 1572, attempts: 4 }, now: NOW });
  assert.equal(estimated.state, 'estimated');
  assert.equal(estimated.label, 'Estimated 1572');
  assert.match(estimated.title, /not an account rating/);
});

test('syncing, stale and offline states use the selected account cache', () => {
  const syncing = deriveRatingView({ settings, cache: {}, statuses: { [alpha.id]: { state: 'syncing' } }, now: NOW });
  assert.equal(syncing.state, 'syncing');
  assert.equal(syncing.label, 'Syncing Fixture Main…');

  const refreshing = deriveRatingView({ settings, cache, statuses: { [alpha.id]: { state: 'syncing' } }, now: NOW });
  assert.equal(refreshing.state, 'syncing');
  assert.equal(refreshing.rating, 1456);
  assert.equal(refreshing.label, 'Fixture Main 1456 · Rapid · syncing');

  const failed = deriveRatingView({ settings, cache, statuses: { [alpha.id]: { state: 'error', error: 'Chess.com is unavailable right now.' } }, now: NOW });
  assert.equal(failed.state, 'stale');
  assert.equal(failed.label, 'Fixture Main 1456 · Rapid · stale');
  assert.match(failed.title, /Cached Chess.com Rapid rating/);

  const offline = deriveRatingView({ settings, cache, online: false, now: NOW });
  assert.equal(offline.state, 'stale');
  assert.match(offline.title, /offline/);

  const rows = deriveAccountRows(settings, cache, {}, { now: NOW, online: true, timeControl: 'rapid' });
  assert.equal(rows[0].id, alpha.id);
  assert.equal(rows[0].primary, true);
  assert.equal(rows[1].id, beta.id);
  assert.equal(rows[0].rating, 1456);
  assert.equal(rows[1].rating, 1620);
});

test('Chess.com monthly archives record the rating after each game and map results', () => {
  const points = parseChesscomMonth({
    games: [
      game({ uuid: 'rapid-1', whiteRating: 1456, result: 'win', end: 1_800_000_100 }),
      game({ uuid: 'rapid-2', white: 'opponent', black: 'alpha-fixture', whiteRating: 1500, blackRating: 1462, result: 'win', timeClass: 'rapid', end: 1_800_000_200 }),
      game({ uuid: 'unrated', rated: false, end: 1_800_000_300 }),
      game({ uuid: 'chess960', rules: 'chess960', end: 1_800_000_400 }),
      game({ uuid: 'daily', timeClass: 'daily', whiteRating: 1470, end: 1_800_000_500 })
    ]
  }, 'alpha-fixture');
  assert.equal(points.length, 3);
  assert.deepEqual(points.map((point) => point.gameId), ['rapid-1', 'rapid-2', 'daily']);
  assert.deepEqual(points.map((point) => point.rating), [1456, 1462, 1470]);
  assert.deepEqual(points.map((point) => point.result), ['win', 'loss', 'win']);
  assert.equal(points[0].opponentRating, 1500);
});

test('Chess.com stats and Lichess history stay provider-shaped', () => {
  const stats = parseChesscomStats(chesscomStats({ rapid: 1456, blitz: 1502 }), 'alpha-fixture');
  assert.deepEqual(stats.ratings, { rapid: 1456, blitz: 1502 });
  assert.equal(stats.stats.rapid.best, 1496);

  const profile = parseLichessProfile({ username: 'alpha-fixture', perfs: { rapid: { rating: 1721, games: 20 }, blitz: { rating: 1680, games: 0 }, classical: { rating: 1800, games: 4 }, correspondence: { rating: 1600, games: 3 } } }, 'alpha-fixture');
  assert.deepEqual(profile.ratings, { rapid: 1721, classical: 1800, daily: 1600 });

  const history = parseLichessRatingHistory([
    { name: 'rapid', points: [[2026, 10, 5, 1701], [2026, 10, 6, 1721]] },
    { name: 'blitz', points: [] },
    { name: 'correspondence', points: [[2026, 10, 4, 1600]] },
    { name: 'puzzle', points: [[2026, 10, 5, 2100]] }
  ]);
  assert.deepEqual(Object.keys(history.ratings), ['rapid', 'daily']);
  assert.equal(history.history.rapid[0].date, Date.UTC(2026, 10, 5));
  assert.equal(history.history.rapid[1].rating, 1721);
  assert.equal(history.history.daily[0].rating, 1600);
  const empty = parseLichessRatingHistory([]);
  assert.deepEqual(empty.ratings, {});
  assert.equal(empty.history.rapid.length, 0);
});

test('Lichess raw shape diagnostics explain an empty history without leaking a username', () => {
  const shape = summarizeLichessHistory([
    { name: 'Rapid', points: [[2026, 10, 5, 1701]] },
    { name: 'Puzzle', points: [] }
  ]);
  assert.deepEqual(shape, {
    responseType: 'array',
    series: [
      { name: 'Rapid', points: 1, pointShape: 'array' },
      { name: 'Puzzle', points: 0, pointShape: 'undefined' }
    ]
  });
  assert.equal(JSON.stringify(shape).includes('fixture'), false);

  const objectPoints = parseLichessRatingHistory([
    { name: 'Rapid', points: [{ year: 2026, month: 10, day: 5, rating: 1701 }] }
  ]);
  assert.equal(objectPoints.history.rapid.length, 1);
  assert.equal(objectPoints.ratings.rapid, 1701);

  const emptyEntry = { provider: 'lichess', ratings: { rapid: 1854 }, history: { rapid: [] } };
  assert.equal(lichessHistoryNotice(emptyEntry, 'rapid'), 'Lichess returned no rating history for this account');
  assert.equal(lichessHistoryNotice({ ...emptyEntry, history: { rapid: [{ date: 1, rating: 1854 }] } }, 'rapid'), '');
});

test('Lichess history logging is dev-only and redacts identity and tokens', () => {
  const raw = [{ name: 'secret-user', points: [], token: 'secret-token' }];
  const parsed = parseLichessRatingHistory(raw);
  const profile = { ratings: { rapid: 1854 } };
  const calls = [];
  const logger = { info: (...args) => calls.push(args), warn: (...args) => calls.push(args) };

  assert.equal(logLichessHistoryDiagnostics(raw, parsed, profile, { dev: false, logger, redact: ['secret-user'] }), null);
  assert.equal(calls.length, 0, 'production makes no console calls');

  logLichessHistoryDiagnostics(raw, parsed, profile, { dev: true, logger, redact: ['secret-user'] });
  assert.ok(calls.length >= 2, 'development logs the shape and the empty raw response');
  const serialized = JSON.stringify(calls);
  assert.equal(serialized.includes('secret-user'), false, 'the username is redacted');
  assert.equal(serialized.includes('secret-token'), false, 'token-shaped fields are redacted');
  assert.equal(serialized.includes('[redacted]'), true);
});

test('older archive planning is serial, bounded and leaves cached months alone', () => {
  const archives = Array.from({ length: 40 }, (_, index) => {
    const year = 2026 - Math.floor(index / 12);
    const month = 12 - (index % 12);
    return `https://api.chess.com/pub/player/fixture/games/${year}/${String(month).padStart(2, '0')}`;
  });
  const fetched = Object.fromEntries(archives.slice(0, 24).map((url) => [parseArchiveMonth(url).key, 1]));
  const next = planOlderArchiveMonths(archives, fetched, 10);
  assert.equal(next.length, 10);
  assert.equal(next[0].key, parseArchiveMonth(archives[24]).key);
  assert.equal(next.some((entry) => fetched[entry.key]), false);

  const entry = { archiveUrls: archives, months: fetched };
  assert.deepEqual(archiveCoverage(entry), { known: true, total: 40, cached: 24, remaining: 16, hasOlder: true });
  assert.equal(archiveCoverage({})?.known, false);

  const recent = filterHistoryRange([
    { date: Date.UTC(2026, 10, 1), rating: 1500 },
    { date: Date.UTC(2023, 10, 1), rating: 1300 }
  ], '24', Date.UTC(2026, 10, 15));
  assert.equal(recent.length, 1);
  assert.equal(filterHistoryRange([{ date: Date.UTC(2023, 10, 1), rating: 1300 }], 'all').length, 1);
});

test('removing an account clears its cache, status and scope without touching another account', () => {
  const next = removeAccountState({ ...settings, statsScope: alpha.id }, cache, { [alpha.id]: { state: 'connected' }, [beta.id]: { state: 'idle' } }, alpha.id);
  assert.deepEqual(next.settings.accounts.map((item) => item.id), [beta.id]);
  assert.equal(next.settings.primaryId, beta.id);
  assert.equal(next.settings.statsScope, 'all');
  assert.equal(next.cache[alpha.id], undefined);
  assert.equal(next.statuses[alpha.id], undefined);
  assert.ok(next.cache[beta.id]);
  assert.ok(next.statuses[beta.id]);
});

test('history merge deduplicates only within one time control', () => {
  const merged = mergeHistory(
    { rapid: [{ date: 1, rating: 1400, timeControl: 'rapid', gameId: 'same' }] },
    [
      { date: 1, rating: 1400, timeControl: 'rapid', gameId: 'same' },
      { date: 2, rating: 1420, timeControl: 'rapid', gameId: 'new' },
      { date: 3, rating: 1600, timeControl: 'blitz', gameId: 'blitz' }
    ]
  );
  assert.equal(merged.rapid.length, 2);
  assert.equal(merged.blitz.length, 1);
  assert.equal(historyStats(merged.rapid).current, 1420);
  assert.equal(historyStats(merged.rapid).points, 2);
});

test('archive order is newest first and bounded; backoff respects the provider limit', () => {
  const months = recentArchiveMonths([
    'https://api.chess.com/pub/player/x/games/2025/12',
    'https://api.chess.com/pub/player/x/games/2026/02',
    'https://api.chess.com/pub/player/x/games/2026/01'
  ], 2);
  assert.deepEqual(months.map((entry) => entry.key), ['2026-02', '2026-01']);
  assert.deepEqual(parseArchiveMonth('https://api.chess.com/pub/player/x/games/2026/3'), { year: 2026, month: 3, key: '2026-03' });
  assert.equal(syncBackoffMs(1), 60_000);
  assert.equal(syncBackoffMs(9), 60 * 60_000);
  assert.equal(syncBackoffMs(1, { rateLimited: true }), 60_000);
  assert.equal(CHESSCOM_REFRESH_MS, 12 * 60 * 60_000);
  assert.equal(DEFAULT_TIME_CONTROL, 'rapid');
});
