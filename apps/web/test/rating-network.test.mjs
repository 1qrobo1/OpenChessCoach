import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  archiveCoverage, makeAccount, parseArchiveMonth, planOlderArchiveMonths,
  ratingErrorMessage, syncBackoffMs
} from '../src/state/rating.js';
import { syncChesscom, syncChesscomOlder, syncLichess } from '../src/state/account-sync.js';

const noWait = async () => {};
const account = (provider, username) => makeAccount({ provider, username, label: 'Fixture' });
const ok = (body) => ({ ok: true, status: 200, json: async () => body });
const status = (code) => ({ ok: false, status: code, json: async () => ({}) });

function lichessProfile(username = 'fixture-lichess') {
  return { id: username, username, perfs: { rapid: { rating: 1854, games: 22 } } };
}

function chesscomGame({ username = 'fixture-chesscom', month = 11, index = 0, rating = 1500 } = {}) {
  const end = Date.UTC(2026, month - 1, 1 + (index % 26), 12);
  return {
    uuid: `${month}-${index}`,
    rated: true,
    rules: 'chess',
    time_class: 'rapid',
    end_time: Math.floor(end / 1000),
    white: { username, rating, result: 'win' },
    black: { username: 'opponent-fixture', rating: rating - 10, result: 'resigned' }
  };
}

function archiveUrls(username = 'fixture-chesscom', count = 40) {
  return Array.from({ length: count }, (_, index) => {
    const year = 2026 - Math.floor(index / 12);
    const month = 12 - (index % 12);
    return `https://api.chess.com/pub/player/${username}/games/${year}/${String(month).padStart(2, '0')}`;
  });
}

test('a 404 username fails clearly with a provider-specific message', async () => {
  await assert.rejects(
    syncLichess(account('lichess', 'fixture-lichess'), undefined, {
      wait: noWait,
      fetchImpl: async () => status(404)
    }),
    (error) => error.status === 404
  );
  assert.equal(ratingErrorMessage('lichess', 404, 'fixture-lichess'), 'No Lichess account named fixture-lichess.');
});

test('a renamed or closed Lichess account resolves to the same 404', async () => {
  const sync = syncLichess(account('lichess', 'fixture-old'), undefined, {
    wait: noWait,
    fetchImpl: async () => status(404)
  });
  await assert.rejects(sync, (error) => error.status === 404);
  assert.equal(ratingErrorMessage('lichess', 404, 'fixture-old'), 'No Lichess account named fixture-old.');
});

test('offline mid-sync rejects without returning a half-written history', async () => {
  let call = 0;
  const fetchImpl = async () => {
    call += 1;
    if (call === 1) return ok(lichessProfile());
    throw new TypeError('Failed to fetch');
  };
  await assert.rejects(
    syncLichess(account('lichess', 'fixture-lichess'), undefined, { fetchImpl, wait: noWait }),
    /Failed to fetch/
  );
  assert.equal(call, 2);
  assert.equal(ratingErrorMessage('lichess', undefined, 'fixture-lichess', ''), 'Could not reach Lichess.');
});

test('a 429 stops a Chess.com sync and uses the full one-minute backoff', async () => {
  const urls = archiveUrls('fixture-chesscom', 1);
  const fetchImpl = async (url) => {
    if (url.endsWith('/stats')) return ok({ chess_rapid: { last: { rating: 1500 }, record: { win: 1 } } });
    if (url.endsWith('/games/archives')) return ok({ archives: urls });
    return status(429);
  };
  await assert.rejects(
    syncChesscom(account('chesscom', 'fixture-chesscom'), undefined, undefined, {
      fetchImpl, wait: noWait, monthsLimit: 1
    }),
    (error) => error.status === 429
  );
  assert.equal(syncBackoffMs(1, { rateLimited: true }), 60_000);
});

test('a huge Chess.com archive is fetched in the 24-month window without blocking older pages', async () => {
  const urls = archiveUrls('fixture-chesscom', 30);
  const games = urls.map((url, monthIndex) => ({
    url,
    games: Array.from({ length: 50 }, (_, index) => ({
      ...chesscomGame({ month: (monthIndex % 12) + 1, index, rating: 1500 + monthIndex }),
      uuid: `archive-${monthIndex}-${index}`
    }))
  }));
  const byUrl = new Map(games.map((entry) => [entry.url, entry.games]));
  const fetchImpl = async (url) => {
    if (url.endsWith('/stats')) return ok({ chess_rapid: { last: { rating: 1500 }, record: { win: 1 } } });
    if (url.endsWith('/games/archives')) return ok({ archives: urls });
    return ok({ games: byUrl.get(url) || [] });
  };
  const entry = await syncChesscom(account('chesscom', 'fixture-chesscom'), undefined, undefined, {
    fetchImpl, wait: noWait
  });
  assert.equal(entry.archiveUrls.length, 30);
  assert.equal(Object.keys(entry.months).length, 24);
  assert.equal(entry.history.rapid.length, 24 * 50);
  assert.equal(archiveCoverage(entry).remaining, 6);
  assert.equal(planOlderArchiveMonths(entry.archiveUrls, entry.months, 24).length, 6);
});

test('older Chess.com pages can be cancelled while completed months remain cached', async () => {
  const urls = archiveUrls('fixture-chesscom', 27);
  const existingUrls = urls.slice(0, 24);
  const existing = {
    provider: 'chesscom', username: 'fixture-chesscom', ratings: { rapid: 1500 },
    stats: {}, history: { rapid: [] },
    months: Object.fromEntries(existingUrls.map((url) => [parseArchiveMonth(url).key, 1])),
    archiveUrls: urls, lastSynced: 1, profileUrl: ''
  };
  const controller = new AbortController();
  let cachedMonths = 0;
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    if (calls === 1) return ok({ games: [chesscomGame({ month: 1, index: 0 })] });
    controller.abort();
    throw new DOMException('Aborted', 'AbortError');
  };
  await assert.rejects(
    syncChesscomOlder(account('chesscom', 'fixture-chesscom'), existing, controller.signal, {
      fetchImpl, wait: noWait, onMonth: () => { cachedMonths += 1; }
    }),
    (error) => error.name === 'AbortError'
  );
  assert.equal(cachedMonths, 1);
});

test('older Chess.com pages are serial, progress-reported and cached as they complete', async () => {
  const urls = archiveUrls('fixture-chesscom', 27);
  const existingUrls = urls.slice(0, 24);
  const existingMonths = Object.fromEntries(existingUrls.map((url) => [parseArchiveMonth(url).key, 1]));
  const existing = {
    provider: 'chesscom', username: 'fixture-chesscom', ratings: { rapid: 1500 },
    stats: {}, history: { rapid: [] }, months: existingMonths, archiveUrls: urls,
    lastSynced: 1, profileUrl: ''
  };
  const pending = urls.slice(24);
  let active = 0;
  let maxActive = 0;
  const progress = [];
  const cached = [];
  const fetchImpl = async (url) => {
    assert.ok(pending.includes(url));
    active += 1;
    maxActive = Math.max(maxActive, active);
    await Promise.resolve();
    active -= 1;
    return ok({ games: [chesscomGame({ month: 1, index: progress.length, rating: 1400 + progress.length })] });
  };
  const entry = await syncChesscomOlder(account('chesscom', 'fixture-chesscom'), existing, undefined, {
    fetchImpl, wait: noWait,
    onProgress: (value) => progress.push(value),
    onMonth: (value) => cached.push(value)
  });
  assert.equal(maxActive, 1);
  assert.equal(progress[0].total, 3);
  assert.equal(progress.at(-1).done, 3);
  assert.equal(cached.length, 3);
  assert.equal(Object.keys(entry.months).length, 27);
  assert.equal(planOlderArchiveMonths(entry.archiveUrls, entry.months, 24).length, 0);
});
