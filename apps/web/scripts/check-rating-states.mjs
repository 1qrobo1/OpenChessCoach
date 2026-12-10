#!/usr/bin/env node
// Mocked-network e2e for the rating pill and the account page. All usernames
// and ratings below are test fixtures. No real provider account is contacted.
//
//   BASE=http://127.0.0.1:5199 node scripts/check-rating-states.mjs

import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE || 'http://127.0.0.1:5199';
const OUT = path.join(here, '..', 'screenshots', 'rating-states');
mkdirSync(OUT, { recursive: true });

const CHESSCOM_USERS = ['fixture_alpha', 'fixture_beta'];
const LICHESS_USER = 'fixture_lichess';
const A = { id: 'chesscom:fixture_alpha', provider: 'chesscom', username: 'fixture_alpha', label: 'Fixture Main' };
const B = { id: 'chesscom:fixture_beta', provider: 'chesscom', username: 'fixture_beta', label: 'Fixture Alt' };
const L = { id: 'lichess:fixture_lichess', provider: 'lichess', username: LICHESS_USER, label: 'Fixture Lichess' };
const MISSING = { id: 'lichess:fixture_missing', provider: 'lichess', username: 'fixture_missing', label: 'Fixture Missing' };
const BASE_PROGRESS = { rating: 1500, attempts: 0, correct: 0, solved: {}, solveTimes: [], daily: {}, woodpeckerCycle: 1 };

const STATS = {
  fixture_alpha: {
    chess_rapid: { last: { rating: 1456, date: 1762000000 }, best: { rating: 1510 }, record: { win: 4, draw: 1, loss: 2 } },
    chess_blitz: { last: { rating: 1502, date: 1762000000 }, best: { rating: 1530 }, record: { win: 2, draw: 0, loss: 1 } },
    chess_daily: { last: { rating: 1480, date: 1762000000 }, best: { rating: 1500 }, record: { win: 1, draw: 0, loss: 0 } }
  },
  fixture_beta: {
    chess_rapid: { last: { rating: 1620, date: 1762000000 }, best: { rating: 1650 }, record: { win: 3, draw: 0, loss: 2 } },
    chess_blitz: { last: { rating: 1710, date: 1762000000 }, best: { rating: 1720 }, record: { win: 5, draw: 0, loss: 1 } }
  }
};

const MONTHS = {
  fixture_alpha: {
    '2026-11': [
      { uuid: 'a-11-1', rated: true, rules: 'chess', time_class: 'rapid', end_time: 1762300000, white: { username: 'fixture_alpha', rating: 1456, result: 'win' }, black: { username: 'fixture_rival_1', rating: 1440, result: 'resigned' } },
      { uuid: 'a-11-2', rated: true, rules: 'chess', time_class: 'blitz', end_time: 1762200000, white: { username: 'fixture_alpha', rating: 1502, result: 'win' }, black: { username: 'fixture_rival_2', rating: 1490, result: 'resigned' } }
    ],
    '2026-10': [
      { uuid: 'a-10-1', rated: true, rules: 'chess', time_class: 'rapid', end_time: 1761000000, white: { username: 'fixture_alpha', rating: 1440, result: 'win' }, black: { username: 'fixture_rival_3', rating: 1430, result: 'resigned' } }
    ]
  },
  fixture_beta: {
    '2026-11': [
      { uuid: 'b-11-1', rated: true, rules: 'chess', time_class: 'rapid', end_time: 1762300000, white: { username: 'fixture_beta', rating: 1620, result: 'win' }, black: { username: 'fixture_rival_4', rating: 1600, result: 'resigned' } }
    ],
    '2026-10': [
      { uuid: 'b-10-1', rated: true, rules: 'chess', time_class: 'blitz', end_time: 1761000000, white: { username: 'fixture_beta', rating: 1710, result: 'win' }, black: { username: 'fixture_rival_5', rating: 1690, result: 'resigned' } }
    ]
  }
};

const LICHESS_PROFILE = {
  id: LICHESS_USER,
  username: LICHESS_USER,
  perfs: {
    rapid: { rating: 1854, games: 22 },
    blitz: { rating: 1770, games: 40 },
    bullet: { rating: 1700, games: 5 }
  }
};

const failures = [];
const check = (condition, label, detail = '') => {
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!condition) failures.push(`${label}${detail ? ` — ${detail}` : ''}`);
};

function monthKeyFor(username, key) {
  return MONTHS[username]?.[key] || [];
}

async function mockProviders(page, { delayMs = 0, abortChesscom = false, emptyLichessHistory = false, failLichess = false, failLichessHistory = false, rateLimitChesscom = false } = {}) {
  await page.route('**/api/health', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, engine: { workers: 2 } }) }));
  await page.route(/https:\/\/api\.chess\.com\/pub\/player\/([^/]+)\/stats/, async (route) => {
    if (abortChesscom) return route.abort('failed');
    if (rateLimitChesscom) return route.fulfill({ status: 429, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{}' });
    if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
    const username = decodeURIComponent(route.request().url().match(/player\/([^/]+)\/stats/)[1]);
    const body = STATS[username] || STATS.fixture_alpha;
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
  });
  await page.route(/https:\/\/api\.chess\.com\/pub\/player\/([^/]+)\/games\/archives/, async (route) => {
    if (abortChesscom) return route.abort('failed');
    const username = decodeURIComponent(route.request().url().match(/player\/([^/]+)\/games\/archives/)[1]);
    const archives = Object.keys(MONTHS[username] || {}).map((key) => `https://api.chess.com/pub/player/${username}/games/${key.replace('-', '/')}`);
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ archives }) });
  });
  await page.route(/https:\/\/api\.chess\.com\/pub\/player\/([^/]+)\/games\/(\d{4})\/(\d{2})/, async (route) => {
    if (abortChesscom) return route.abort('failed');
    const match = route.request().url().match(/player\/([^/]+)\/games\/(\d{4})\/(\d{2})/);
    const username = decodeURIComponent(match[1]);
    const key = `${match[2]}-${match[3]}`;
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ games: monthKeyFor(username, key) }) });
  });
  await page.route(/https:\/\/lichess\.org\/api\/user\/[^/]+$/, async (route) => {
    if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
    if (failLichess) return route.fulfill({ status: 404, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{}' });
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(LICHESS_PROFILE) });
  });
  await page.route(/https:\/\/lichess\.org\/api\/user\/[^/]+\/rating-history/, async (route) => {
    if (failLichessHistory) return route.abort('failed');
    return route.fulfill({
      status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify(emptyLichessHistory ? [] : [
        { name: 'rapid', points: [[2026, 9, 1, 1801], [2026, 10, 1, 1854]] },
        { name: 'blitz', points: [[2026, 10, 1, 1770]] }
      ])
    });
  });
}

async function open(browser, { name, settings, cache = {}, progress = BASE_PROGRESS, delayMs = 0, abortChesscom = false, emptyLichessHistory = false, failLichess = false, failLichessHistory = false, rateLimitChesscom = false, reducedMotion = 'no-preference', route = '/dashboard' }) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  await mockProviders(page, { delayMs, abortChesscom, emptyLichessHistory, failLichess, failLichessHistory, rateLimitChesscom });
  await page.addInitScript(({ settings: seededSettings, cache: seededCache, progress: seededProgress }) => {
    localStorage.clear();
    localStorage.setItem('openchesscoach.ratingSettings', JSON.stringify(seededSettings));
    localStorage.setItem('openchesscoach.ratingCache', JSON.stringify(seededCache));
    localStorage.setItem('openchesscoach.trainingProgress', JSON.stringify(seededProgress));
  }, { settings, cache, progress });
  await page.goto(`${BASE}${route}`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.rating-pill');
  return { context, page };
}

const browser = await chromium.launch();
try {
  {
    const { context, page } = await open(browser, {
      name: 'not-connected',
      settings: { accounts: [], primaryId: '', timeControl: 'rapid' }
    });
    check(await page.locator('.rating-pill.rating-not-connected').count() === 1, 'not connected: pill is in the not-connected state');
    check((await page.locator('.rating-pill').innerText()).includes('Connect account'), 'not connected: pill asks for an account', await page.locator('.rating-pill').innerText());
    check((await page.locator('.rating-pill').getAttribute('title')).includes('starts at 1500'), 'not connected: tooltip explains the training estimate');
    await page.screenshot({ path: path.join(OUT, 'not-connected.png') });
    await page.locator('.rating-pill').click();
    await page.waitForURL(/\/settings(?:\/|$)/);
    check(await page.locator('.settings-subnav-item.is-active').innerText().then((text) => text.includes('Accounts')), 'not connected: pill opens Settings > Accounts');
    check(await page.locator('.rating-add-account').isVisible(), 'not connected: Settings shows the multi-account form');
    const form = page.locator('.rating-add-account');
    await form.locator('input').nth(0).fill('Fixture Main');
    await form.locator('input').nth(1).fill('fixture_alpha');
    await form.getByRole('button', { name: 'Add account' }).click();
    await page.waitForSelector('.rating-account-row .rating-account-status.connected');
    check((await page.locator('.rating-account-row').innerText()).includes('Fixture Main'), 'not connected: adding a public username creates a labelled account row');
    await context.close();
  }

  {
    const { context, page } = await open(browser, {
      name: 'estimated',
      settings: { accounts: [], primaryId: '', timeControl: 'rapid' },
      progress: { ...BASE_PROGRESS, rating: 1584, attempts: 7 }
    });
    check(await page.locator('.rating-pill.rating-estimated').count() === 1, 'estimated: pill is in the estimated state');
    check((await page.locator('.rating-pill').innerText()).includes('Estimated 1584'), 'estimated: pill labels the local number as estimated', await page.locator('.rating-pill').innerText());
    check((await page.locator('.rating-pill').getAttribute('title')).includes('not an account rating'), 'estimated: tooltip is explicit about the source');
    await page.screenshot({ path: path.join(OUT, 'estimated.png') });
    await context.close();
  }

  {
    const { context, page } = await open(browser, {
      name: 'syncing',
      settings: { accounts: [A], primaryId: A.id, timeControl: 'rapid' },
      delayMs: 4000
    });
    await page.waitForSelector('.rating-pill.rating-syncing');
    check(await page.locator('.rating-spinner').count() === 1, 'syncing: pill has a spinner');
    check((await page.locator('.rating-pill').innerText()).includes('Syncing Fixture Main'), 'syncing: pill names the account', await page.locator('.rating-pill').innerText());
    const animation = await page.locator('.rating-spinner').evaluate((node) => getComputedStyle(node).animationName);
    check(animation !== 'none', 'syncing: spinner animates when motion is allowed', animation);
    await page.screenshot({ path: path.join(OUT, 'syncing.png') });
    await context.close();

    const reduced = await open(browser, {
      name: 'syncing-reduced-motion',
      settings: { accounts: [A], primaryId: A.id, timeControl: 'rapid' },
      delayMs: 4000,
      reducedMotion: 'reduce'
    });
    await reduced.page.waitForSelector('.rating-pill.rating-syncing');
    const reducedAnimation = await reduced.page.locator('.rating-spinner').evaluate((node) => getComputedStyle(node).animationName);
    check(reducedAnimation === 'none', 'syncing: reduced motion turns the spinner animation off', reducedAnimation);
    await reduced.context.close();
  }

  {
    const { context, page } = await open(browser, {
      name: 'connected',
      settings: { accounts: [A], primaryId: A.id, timeControl: 'rapid' }
    });
    await page.waitForSelector('.rating-pill.rating-connected');
    check((await page.locator('.rating-pill').innerText()).includes('Fixture Main 1456 · Rapid'), 'connected: pill shows the primary account rapid rating and time control', await page.locator('.rating-pill').innerText());
    check((await page.locator('.rating-pill').getAttribute('title')).includes('@fixture_alpha'), 'connected: tooltip names the account and username');
    await page.screenshot({ path: path.join(OUT, 'connected.png') });
    await page.locator('.rating-pill').click();
    await page.waitForURL('**/account');
    check(await page.locator('[data-testid="account-live"]').isVisible(), 'connected: pill opens the account page');
    await context.close();
  }

  {
    const { context, page } = await open(browser, {
      name: 'stale',
      settings: { accounts: [A], primaryId: A.id, timeControl: 'rapid' },
      cache: {
        [A.id]: {
          provider: 'chesscom', username: A.username, ratings: { rapid: 1456 }, stats: {},
          history: { rapid: [{ date: 1761000000 * 1000, rating: 1456, timeControl: 'rapid', gameId: 'a-old' }] },
          months: {}, lastSynced: Date.now() - 2 * 24 * 60 * 60_000, profileUrl: 'https://example.test/alpha'
        }
      },
      abortChesscom: true
    });
    await page.waitForSelector('.rating-pill.rating-stale');
    check((await page.locator('.rating-pill').innerText()).includes('Fixture Main 1456 · Rapid · stale'), 'stale: cached rating is labelled stale', await page.locator('.rating-pill').innerText());
    check((await page.locator('.rating-pill').getAttribute('title')).includes('Cached Chess.com'), 'stale: tooltip explains the cache and failure');
    await page.screenshot({ path: path.join(OUT, 'stale.png') });
    await context.close();
  }

  {
    const cachedAt = Date.now();
    const { context, page } = await open(browser, {
      name: 'missing-account',
      settings: { accounts: [MISSING], primaryId: MISSING.id, timeControl: 'rapid' },
      cache: {
        [MISSING.id]: {
          provider: 'lichess', username: MISSING.username, ratings: { rapid: 1700 }, stats: {},
          history: { rapid: [{ date: cachedAt - 86400000, rating: 1700, timeControl: 'rapid', gameId: 'old' }] },
          months: {}, lastSynced: cachedAt, profileUrl: ''
        }
      },
      failLichess: true,
      route: '/settings'
    });
    await page.getByRole('button', { name: 'Accounts' }).click();
    await page.waitForSelector('.rating-account-row');
    await page.getByRole('button', { name: 'Refresh' }).click();
    await page.waitForSelector('.rating-account-status.stale');
    const detail = await page.locator('.rating-account-detail').innerText();
    check(detail.includes('No Lichess account named fixture_missing'), '404 account: the row explains the missing username', detail);
    check((await page.locator('.rating-pill').innerText()).includes('Fixture Missing 1700 · Rapid · stale'), '404 account: the cached rating remains visible and stale', await page.locator('.rating-pill').innerText());
    const cached = await page.evaluate(() => JSON.parse(localStorage.getItem('openchesscoach.ratingCache'))['lichess:fixture_missing']);
    check(cached?.ratings?.rapid === 1700 && cached?.history?.rapid?.length === 1, '404 account: the last good cache is not replaced');
    await context.close();
  }

  {
    const cachedAt = Date.now();
    const { context, page } = await open(browser, {
      name: 'offline-mid-sync',
      settings: { accounts: [MISSING], primaryId: MISSING.id, timeControl: 'rapid' },
      cache: {
        [MISSING.id]: {
          provider: 'lichess', username: MISSING.username, ratings: { rapid: 1700 }, stats: {},
          history: { rapid: [{ date: cachedAt - 86400000, rating: 1700, timeControl: 'rapid', gameId: 'old' }] },
          months: {}, lastSynced: cachedAt, profileUrl: ''
        }
      },
      failLichessHistory: true,
      route: '/settings'
    });
    await page.getByRole('button', { name: 'Accounts' }).click();
    await page.waitForSelector('.rating-account-row');
    await page.getByRole('button', { name: 'Refresh' }).click();
    await page.waitForSelector('.rating-account-status.stale');
    const detail = await page.locator('.rating-account-detail').innerText();
    check(detail.includes('Could not reach Lichess'), 'offline mid-sync: the row explains the connection failure', detail);
    check((await page.locator('.rating-pill').innerText()).includes('Fixture Missing 1700 · Rapid · stale'), 'offline mid-sync: the cached rating remains visible and stale', await page.locator('.rating-pill').innerText());
    const cached = await page.evaluate(() => JSON.parse(localStorage.getItem('openchesscoach.ratingCache'))['lichess:fixture_missing']);
    check(cached?.ratings?.rapid === 1700 && cached?.history?.rapid?.length === 1, 'offline mid-sync: the last good cache is not replaced');
    await context.close();
  }

  {
    const cachedAt = Date.now();
    const { context, page } = await open(browser, {
      name: 'rate-limited',
      settings: { accounts: [A], primaryId: A.id, timeControl: 'rapid' },
      cache: {
        [A.id]: {
          provider: 'chesscom', username: A.username, ratings: { rapid: 1456 }, stats: {},
          history: { rapid: [{ date: cachedAt - 86400000, rating: 1456, timeControl: 'rapid', gameId: 'old' }] },
          months: {}, lastSynced: cachedAt, profileUrl: 'https://example.test/alpha'
        }
      },
      rateLimitChesscom: true,
      route: '/settings'
    });
    await page.getByRole('button', { name: 'Accounts' }).click();
    await page.waitForSelector('.rating-account-row');
    await page.getByRole('button', { name: 'Refresh' }).click();
    await page.waitForSelector('.rating-account-status.stale');
    const detail = await page.locator('.rating-account-detail').innerText();
    check(detail.includes('rate-limiting'), '429: the row explains the provider rate limit', detail);
    check((await page.locator('.rating-pill').innerText()).includes('Fixture Main 1456 · Rapid · stale'), '429: the cached rating remains visible and stale', await page.locator('.rating-pill').innerText());
    const cached = await page.evaluate(() => JSON.parse(localStorage.getItem('openchesscoach.ratingCache'))['chesscom:fixture_alpha']);
    check(cached?.ratings?.rapid === 1456 && cached?.history?.rapid?.length === 1, '429: the last good cache is not replaced');
    await context.close();
  }

  {
    const { context, page } = await open(browser, {
      name: 'two-chesscom-accounts',
      settings: { accounts: [A, B], primaryId: A.id, timeControl: 'rapid' },
      route: '/account'
    });
    await page.waitForSelector('.rating-pill.rating-connected');
    await page.waitForFunction(() => document.querySelectorAll('.account-row .account-sync.connected').length === 2);
    check((await page.locator('.rating-pill').innerText()).includes('Fixture Main 1456'), 'two accounts: primary account supplies the pill', await page.locator('.rating-pill').innerText());
    const options = await page.locator('[data-testid="account-selector"] option').allInnerTexts();
    check(options[0].includes('Fixture Main') && options[1].includes('Fixture Alt'), 'two accounts: selector lists primary first', options.join(' | '));
    await page.selectOption('[data-testid="account-selector"]', B.id);
    await page.waitForTimeout(250);
    check((await page.locator('.rating-pill').innerText()).includes('Fixture Alt 1620 · Rapid'), 'two accounts: selector changes the pill', await page.locator('.rating-pill').innerText());
    const graphLabel = await page.locator('.account-live .account-chart svg').getAttribute('aria-label');
    check(graphLabel.includes('Fixture Alt') && graphLabel.includes('1620'), 'two accounts: selector changes the account graph', graphLabel);
    await page.selectOption('[data-testid="account-time-control"]', 'blitz');
    await page.waitForTimeout(250);
    check((await page.locator('.rating-pill').innerText()).includes('Fixture Alt 1710 · Blitz'), 'two accounts: time control changes the pill', await page.locator('.rating-pill').innerText());
    check((await page.locator('.account-live .account-chart svg').getAttribute('aria-label')).includes('Blitz'), 'two accounts: time control changes the graph');
    await page.screenshot({ path: path.join(OUT, 'two-chesscom-accounts.png'), fullPage: true });
    await page.getByRole('button', { name: 'Manage accounts' }).click();
    await page.waitForSelector('.rating-account-row');
    await page.screenshot({ path: path.join(OUT, 'settings-accounts.png'), fullPage: true });
    await context.close();
  }

  {
    const now = Date.now();
    const points = Array.from({ length: 20 }, (_, index) => ({
      date: now - (19 - index) * 7 * 24 * 60 * 60_000,
      rating: 1500 + (index % 2),
      timeControl: 'rapid',
      gameId: `estimate-${index}`,
      title: 'Fixture game'
    }));
    const { context, page } = await open(browser, {
      name: 'account-estimate',
      settings: { accounts: [A], primaryId: A.id, timeControl: 'rapid' },
      cache: {
        [A.id]: {
          provider: 'chesscom', username: A.username, lastSynced: now,
          ratings: { rapid: 1500 }, stats: {}, months: {},
          history: { rapid: points }, profileUrl: 'https://example.test/alpha'
        }
      },
      route: '/account'
    });
    await page.waitForSelector('.rating-pill.rating-connected');
    const foot = await page.locator('.account-live .account-chart-foot').innerText();
    check(foot.includes('Estimate') && foot.includes('flat trend'), 'estimate: 20 single-account single-control points show a labelled flat estimate range', foot);
    check(foot.includes('±'), 'estimate: the range reports its margin honestly', foot);
    await context.close();
  }

  {
    const { context, page } = await open(browser, {
      name: 'remove-account',
      settings: { accounts: [A], primaryId: A.id, timeControl: 'rapid' },
      cache: {
        [A.id]: {
          provider: 'chesscom', username: A.username, ratings: { rapid: 1456 }, stats: {},
          history: { rapid: [] }, months: {}, lastSynced: Date.now(), profileUrl: 'https://example.test/alpha'
        }
      },
      route: '/settings'
    });
    await page.getByRole('button', { name: 'Accounts' }).click();
    await page.waitForSelector('.rating-account-row');
    await page.locator('.rating-account-row').getByRole('button', { name: 'Remove' }).click();
    await page.waitForFunction(() => !localStorage.getItem('openchesscoach.ratingCache') || !Object.keys(JSON.parse(localStorage.getItem('openchesscoach.ratingCache'))).includes('chesscom:fixture_alpha'));
    check(await page.locator('.rating-account-empty').isVisible(), 'remove account: the account row is gone');
    check((await page.locator('.rating-pill').innerText()).includes('Connect account'), 'remove account: the pill falls back to Connect account', await page.locator('.rating-pill').innerText());
    await context.close();
  }

  {
    const now = Date.now();
    const archiveUrls = Array.from({ length: 30 }, (_, index) => {
      const year = 2026 - Math.floor(index / 12);
      const month = 12 - (index % 12);
      return `https://api.chess.com/pub/player/${A.username}/games/${year}/${String(month).padStart(2, '0')}`;
    });
    const fetchedMonths = Object.fromEntries(archiveUrls.slice(0, 24).map((url) => {
      const match = url.match(/\/games\/(\d{4})\/(\d{2})$/);
      return [`${match[1]}-${match[2]}`, now];
    }));
    const { context, page } = await open(browser, {
      name: 'older-history',
      settings: { accounts: [A], primaryId: A.id, timeControl: 'rapid' },
      cache: {
        [A.id]: {
          provider: 'chesscom', username: A.username, lastSynced: now,
          ratings: { rapid: 1500 }, stats: {}, archiveUrls, months: fetchedMonths,
          history: { rapid: [{ date: now - 1000, rating: 1500, timeControl: 'rapid', gameId: 'cached' }] },
          profileUrl: 'https://example.test/alpha'
        }
      },
      route: '/account'
    });
    await page.waitForSelector('.rating-pill.rating-connected');
    const load = page.getByRole('button', { name: 'Load older history' });
    check(await load.isVisible(), 'older history: cached 24-month window offers older months');
    await load.click();
    await page.waitForFunction(() => document.body.textContent.includes('All available Chess.com months are cached.'), null, { timeout: 15000 });
    check((await page.locator('.account-history-load').count()) === 0, 'older history: the loader disappears when all months are cached');
    const cachedMonths = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('openchesscoach.ratingCache'))[Object.keys(JSON.parse(localStorage.getItem('openchesscoach.ratingCache')))[0]].months).length);
    check(cachedMonths === 30, 'older history: fetched months are persisted in the cache', String(cachedMonths));
    await context.close();
  }

  {
    const now = Date.now();
    const points = Array.from({ length: 30 }, (_, index) => ({
      date: now - (29 - index) * 31 * 24 * 60 * 60_000,
      rating: 1500 + index,
      timeControl: 'rapid',
      gameId: `all-cached-${index}`,
      title: 'Fixture game'
    }));
    const { context, page } = await open(browser, {
      name: 'all-cached-history',
      settings: { accounts: [A], primaryId: A.id, timeControl: 'rapid' },
      cache: {
        [A.id]: {
          provider: 'chesscom', username: A.username, lastSynced: now,
          ratings: { rapid: 1529 }, stats: {}, months: {},
          history: { rapid: points }, profileUrl: 'https://example.test/alpha'
        }
      },
      route: '/account'
    });
    await page.waitForSelector('.rating-pill.rating-connected');
    const allLabel = await page.locator('.account-live .account-chart svg').getAttribute('aria-label');
    check(allLabel.includes('30 rating points'), 'history range: All uses everything cached by default', allLabel);
    await page.selectOption('[data-testid="account-history-range"]', '24');
    await page.waitForTimeout(250);
    const recentLabel = await page.locator('.account-live .account-chart svg').getAttribute('aria-label');
    check(!recentLabel.includes('30 rating points'), 'history range: Last 24 months filters cached points', recentLabel);
    await context.close();
  }

  {
    const { context, page } = await open(browser, {
      name: 'lichess-history',
      settings: { accounts: [L], primaryId: L.id, timeControl: 'rapid' },
      route: '/account'
    });
    await page.waitForSelector('.rating-pill.rating-connected');
    check((await page.locator('.rating-pill').innerText()).includes('Fixture Lichess 1854'), 'Lichess: rating-history supplies the primary pill', await page.locator('.rating-pill').innerText());
    const graphLabel = await page.locator('.account-live .account-chart svg').getAttribute('aria-label');
    check(graphLabel.includes('Fixture Lichess') && graphLabel.includes('1854'), 'Lichess: account graph is separate and labelled', graphLabel);
    await page.screenshot({ path: path.join(OUT, 'lichess-history.png'), fullPage: true });
    await context.close();
  }

  {
    const { context, page } = await open(browser, {
      name: 'lichess-no-history',
      settings: { accounts: [L], primaryId: L.id, timeControl: 'rapid' },
      route: '/account',
      emptyLichessHistory: true
    });
    await page.waitForSelector('.rating-pill.rating-connected');
    check((await page.locator('.rating-pill').innerText()).includes('Fixture Lichess 1854'), 'Lichess no history: profile rating still supplies the pill');
    check(await page.locator('.account-live .account-chart-empty').count() === 1, 'Lichess no history: account page shows an empty graph');
    check((await page.locator('.account-live .account-chart-empty').innerText()).includes('Lichess returned no rating history for this account'), 'Lichess no history: empty graph uses the provider-specific message');
    check((await page.locator('.account-live .account-chart-empty').innerText()).includes('current rating above comes from the provider profile'), 'Lichess no history: empty graph explains the profile rating');
    check((await page.locator('.account-live-stats').innerText()).includes('1854'), 'Lichess no history: synced current rating remains visible');
    await page.screenshot({ path: path.join(OUT, 'lichess-no-history.png'), fullPage: true });
    await context.close();
  }
} finally {
  await browser.close();
}

if (failures.length) {
  console.log(`\nRATING STATE E2E FAILED (${failures.length})`);
  failures.forEach((failure) => console.log(`- ${failure}`));
  process.exit(1);
}
console.log(`\nRATING STATE E2E PASSED — screenshots in ${path.relative(process.cwd(), OUT)}`);
