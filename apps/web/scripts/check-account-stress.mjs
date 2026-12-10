#!/usr/bin/env node
// Account-page stress and provider-sync timing checks. Provider responses are
// mocked so the timings are repeatable and no public account is contacted.
//
//   BASE=http://127.0.0.1:5199 node scripts/check-account-stress.mjs

import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE || 'http://127.0.0.1:5199';
const OUT = path.join(here, '..', 'screenshots', 'account-stress');
mkdirSync(OUT, { recursive: true });

const VIEWPORT = { width: 1440, height: 900 };
const DAY = 86_400_000;
const NOW = Date.now();
const PROGRESS = {
  rating: 1500, attempts: 0, correct: 0, solved: {}, solveTimes: [], daily: {},
  woodpeckerCycle: 1, woodpeckerComplete: false, woodpeckerCyclesCompleted: 0
};
const PRIMARY = {
  id: 'chesscom:fixture_primary', provider: 'chesscom', username: 'fixture_primary',
  label: 'Primary', tag: 'primary', includeInStats: true
};
const ALT = {
  id: 'chesscom:fixture_alt', provider: 'chesscom', username: 'fixture_alt',
  label: 'Alt', tag: 'alt', includeInStats: true
};
const LICHESS = {
  id: 'lichess:fixture_lichess', provider: 'lichess', username: 'fixture_lichess',
  label: 'Lichess', tag: 'other', includeInStats: true
};

const failures = [];
const metrics = [];
const check = (condition, label, detail = '') => {
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!condition) failures.push(`${label}${detail ? ` — ${detail}` : ''}`);
};
const note = (label, detail) => {
  console.log(`INFO  ${label} — ${detail}`);
  metrics.push({ label, detail });
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function historyPoints(count) {
  return Array.from({ length: count }, (_, index) => ({
    date: Date.UTC(2013, 0, 1) + index * DAY,
    rating: 1400 + (index % 400),
    timeControl: 'rapid',
    gameId: `provider-history-${index}`,
    result: ['win', 'draw', 'loss'][index % 3],
    title: 'Provider game'
  }));
}

function largeCache() {
  const points = historyPoints(5000);
  return {
    [PRIMARY.id]: {
      provider: 'chesscom', username: PRIMARY.username,
      ratings: { rapid: points[points.length - 1].rating },
      stats: { rapid: { games: 5000 } },
      history: { rapid: points },
      months: {}, archiveUrls: [], lastSynced: NOW, lastAttempt: NOW,
      profileUrl: 'https://example.test/primary'
    }
  };
}

function zeroControlCache() {
  return {
    [PRIMARY.id]: {
      provider: 'chesscom', username: PRIMARY.username,
      ratings: { blitz: 1712 },
      stats: {},
      history: { rapid: [], blitz: [], bullet: [], classical: [], daily: [] },
      months: {}, archiveUrls: [], lastSynced: NOW, lastAttempt: NOW,
      profileUrl: 'https://example.test/primary'
    }
  };
}

async function openSeeded(browser, { settings, cache, route = '/account' }) {
  const context = await browser.newContext({ viewport: VIEWPORT });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  await page.route('**/api/health', (request) => request.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, engine: { workers: 2 } })
  }));
  await page.addInitScript(({ seededSettings, seededCache, seededProgress }) => {
    localStorage.clear();
    localStorage.setItem('openchesscoach.ratingSettings', JSON.stringify(seededSettings));
    localStorage.setItem('openchesscoach.ratingCache', JSON.stringify(seededCache));
    localStorage.setItem('openchesscoach.trainingProgress', JSON.stringify(seededProgress));
  }, { seededSettings: settings, seededCache: cache, seededProgress: PROGRESS });
  const started = Date.now();
  await page.goto(`${BASE}${route}`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.account-page');
  return { context, page, started, firstRenderMs: Date.now() - started };
}

async function navigationTimings(page) {
  return page.evaluate(() => {
    const entry = performance.getEntriesByType('navigation')[0];
    const fcp = performance.getEntriesByType('paint').find((paint) => paint.name === 'first-contentful-paint');
    return {
      ttfb: Math.round(entry?.responseStart || 0),
      domContentLoaded: Math.round(entry?.domContentLoadedEventEnd || 0),
      firstContentfulPaint: fcp ? Math.round(fcp.startTime) : null
    };
  });
}

async function accountLayout(page) {
  return page.evaluate(() => {
    const box = (node) => {
      const rect = node.getBoundingClientRect();
      return { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height };
    };
    const overlaps = (a, b) => a.x < b.right - 0.5 && a.right > b.x + 0.5 && a.y < b.bottom - 0.5 && a.bottom > b.y + 0.5;
    const stats = document.querySelector('.account-stats');
    const statBoxes = stats ? [...stats.querySelectorAll('.account-stat')].map(box) : [];
    const statOverlap = statBoxes.flatMap((item, index) => statBoxes.slice(index + 1).filter((other) => overlaps(item, other))).length;
    const statsBox = stats ? box(stats) : null;
    const rows = [...document.querySelectorAll('.account-row')].map((row) => {
      const rowBox = box(row);
      const children = [...row.children].map(box);
      return {
        text: row.innerText.replace(/\n/g, ' | ').slice(0, 80),
        overflow: children.some((child) => child.x < rowBox.x - 0.5 || child.right > rowBox.right + 0.5),
        overlap: children.some((child, index) => children.slice(index + 1).some((other) => overlaps(child, other)))
      };
    });
    return {
      statOverlap,
      statsInside: !statsBox || statBoxes.every((item) => item.x >= statsBox.x - 0.5 && item.right <= statsBox.right + 0.5),
      rows,
      pageOverflow: document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth
    };
  });
}

async function chartLayout(page) {
  return page.evaluate(() => {
    const svg = document.querySelector('.account-live .account-chart svg');
    if (!svg) return { missing: true };
    const box = svg.getBoundingClientRect();
    const labels = [...svg.querySelectorAll('.account-chart-axis')].map((node) => {
      const rect = node.getBoundingClientRect();
      return {
        text: node.textContent.trim(),
        x: rect.x - box.x, y: rect.y - box.y, right: rect.right - box.x, bottom: rect.bottom - box.y
      };
    });
    const inside = labels.every((label) => label.x >= -0.5 && label.y >= -0.5 && label.right <= box.width + 0.5 && label.bottom <= box.height + 0.5);
    const overlap = labels.some((label, index) => labels.slice(index + 1).some((other) =>
      label.x < other.right - 0.5 && label.right > other.x + 0.5 && label.y < other.bottom - 0.5 && label.bottom > other.y + 0.5));
    return { missing: false, count: labels.length, inside, overlap, labels, aria: svg.getAttribute('aria-label') || '' };
  });
}

const browser = await chromium.launch();
try {
  // 1. A synced account with thousands of game history points.
  {
    const { context, page, firstRenderMs } = await openSeeded(browser, {
      settings: { accounts: [PRIMARY], primaryId: PRIMARY.id, timeControl: 'rapid', statsScope: 'all' },
      cache: largeCache()
    });
    const timings = await navigationTimings(page);
    await page.waitForSelector('.account-live');
    await page.waitForTimeout(250);
    const chart = await chartLayout(page);
    const layout = await accountLayout(page);
    const liveText = await page.locator('.account-live').innerText();
    check(liveText.includes('5000'), 'thousands: account page reports 5000 games in history', liveText.split('\n').slice(0, 12).join(' | '));
    check(chart.aria.includes('5000 rating points') && chart.aria.includes('420 shown'), 'thousands: chart samples 5000 points without dropping the total', chart.aria);
    check(chart.count === 6 && chart.inside, 'thousands: graph has six axis labels, all inside the plot', `${chart.count} labels; inside=${chart.inside}`);
    check(!chart.overlap, 'thousands: graph axis labels do not overlap');
    check(layout.statOverlap === 0 && layout.statsInside, 'thousands: stat tiles are aligned without overlap', JSON.stringify({ overlap: layout.statOverlap, inside: layout.statsInside }));
    check(layout.rows.every((row) => !row.overflow && !row.overlap), 'thousands: account rows contain their columns', layout.rows.map((row) => `${row.text}:${row.overflow}/${row.overlap}`).join(' | '));
    check(layout.pageOverflow <= 0, 'thousands: no horizontal page overflow', String(layout.pageOverflow));
    note('thousands render', `TTFB ${timings.ttfb}ms · first shell ${firstRenderMs}ms · FCP ${timings.firstContentfulPaint ?? 'n/a'}ms · 5000 points / 420 sampled`);
    await page.screenshot({ path: path.join(OUT, 'account-5000-games-1440.png'), fullPage: true });
    await context.close();
  }

  // 2. A connected account with no rated games in the selected time control.
  {
    const { context, page } = await openSeeded(browser, {
      settings: { accounts: [PRIMARY], primaryId: PRIMARY.id, timeControl: 'rapid', statsScope: 'all' },
      cache: zeroControlCache()
    });
    await page.waitForSelector('.account-live .account-chart-empty');
    const empty = await page.locator('.account-live .account-chart-empty').innerText();
    const liveStats = await page.locator('.account-live-stats').innerText();
    const row = await page.locator('.account-row').filter({ hasText: 'Primary' }).innerText();
    check(empty.includes('No rapid rating history'), 'zero control: empty graph names the missing rapid history', empty.replace(/\n/g, ' | '));
    check(liveStats.includes('No data') && liveStats.includes('No result data'), 'zero control: stats show no rating or result data', liveStats.replace(/\n/g, ' | '));
    check(/No Rapid rating/i.test(row), 'zero control: the account row says there is no rapid rating', row.replace(/\n/g, ' | '));
    const layout = await accountLayout(page);
    check(layout.pageOverflow <= 0, 'zero control: no horizontal page overflow', String(layout.pageOverflow));
    await page.screenshot({ path: path.join(OUT, 'account-zero-rapid-1440.png'), fullPage: true });
    await context.close();
  }

  // 3. Three accounts, one slow and one failing. The page must render and stay
  // interactive while the serial provider queue is still working.
  {
    const context = await browser.newContext({ viewport: VIEWPORT });
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    const requestStarts = {};
    const providerRequests = [];
    const health = (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, engine: { workers: 2 } }) });
    await page.route('**/api/health', health);

    await page.route(/https:\/\/api\.chess\.com\/pub\/player\/([^/]+)\/stats/, async (route) => {
      const username = decodeURIComponent(route.request().url().match(/player\/([^/]+)\/stats/)[1]);
      requestStarts[username] ??= Date.now();
      providerRequests.push({ username, endpoint: 'stats', at: Date.now() });
      if (username === ALT.username) {
        await sleep(900);
        return route.fulfill({ status: 503, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"error":"provider unavailable"}' });
      }
      await sleep(username === PRIMARY.username ? 1500 : 0);
      return route.fulfill({
        status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify({ chess_rapid: { last: { rating: 1456, date: 1762000000 }, best: { rating: 1510 }, record: { win: 4, draw: 1, loss: 2 } } })
      });
    });
    await page.route(/https:\/\/api\.chess\.com\/pub\/player\/([^/]+)\/games\/archives/, async (route) => {
      const username = decodeURIComponent(route.request().url().match(/player\/([^/]+)\/games\/archives/)[1]);
      requestStarts[username] ??= Date.now();
      providerRequests.push({ username, endpoint: 'archives', at: Date.now() });
      return route.fulfill({
        status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify({ archives: [`https://api.chess.com/pub/player/${username}/games/2026/11`] })
      });
    });
    await page.route(/https:\/\/api\.chess\.com\/pub\/player\/([^/]+)\/games\/(\d{4})\/(\d{2})/, async (route) => {
      const match = route.request().url().match(/player\/([^/]+)\/games\/(\d{4})\/(\d{2})/);
      const username = decodeURIComponent(match[1]);
      requestStarts[username] ??= Date.now();
      providerRequests.push({ username, endpoint: 'month', at: Date.now() });
      return route.fulfill({
        status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify({ games: [{ uuid: `${username}-game`, rated: true, rules: 'chess', time_class: 'rapid', end_time: 1762300000, white: { username, rating: 1456, result: 'win' }, black: { username: 'fixture_rival', rating: 1440, result: 'resigned' } }] })
      });
    });
    await page.route(/https:\/\/lichess\.org\/api\/user\/[^/]+$/, async (route) => {
      const username = decodeURIComponent(route.request().url().match(/user\/([^/]+)$/)[1]);
      requestStarts[username] ??= Date.now();
      providerRequests.push({ username, endpoint: 'lichess-profile', at: Date.now() });
      return route.fulfill({
        status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify({ perfs: { rapid: { rating: 1854, games: 22 }, blitz: { rating: 1770, games: 40 } } })
      });
    });
    await page.route(/https:\/\/lichess\.org\/api\/user\/[^/]+\/rating-history/, async (route) => {
      const username = decodeURIComponent(route.request().url().match(/user\/([^/]+)\/rating-history$/)[1]);
      requestStarts[username] ??= Date.now();
      providerRequests.push({ username, endpoint: 'lichess-history', at: Date.now() });
      return route.fulfill({
        status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify([{ name: 'rapid', points: [[2026, 9, 1, 1801], [2026, 10, 1, 1854]] }])
      });
    });

    await page.addInitScript(({ seededSettings, seededProgress }) => {
      localStorage.clear();
      localStorage.setItem('openchesscoach.ratingSettings', JSON.stringify(seededSettings));
      localStorage.setItem('openchesscoach.trainingProgress', JSON.stringify(seededProgress));
    }, {
      seededSettings: { accounts: [PRIMARY, ALT, LICHESS], primaryId: PRIMARY.id, timeControl: 'rapid', statsScope: 'all' },
      seededProgress: PROGRESS
    });

    const started = Date.now();
    await page.goto(`${BASE}/account`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.account-page');
    const firstRenderMs = Date.now() - started;
    const timings = await navigationTimings(page);
    await page.waitForTimeout(400);
    const syncingRows = await page.locator('.account-sync.syncing').count();
    check(firstRenderMs < 1500, 'slow provider: account page renders before sync finishes', `${firstRenderMs}ms`);
    check(syncingRows >= 1, 'slow provider: sync status is visible while the provider is pending', `${syncingRows} syncing rows`);
    await page.getByRole('button', { name: /Search pages and actions/i }).click();
    check(await page.locator('.occ-palette').isVisible(), 'slow provider: the UI stays interactive during sync');
    await page.keyboard.press('Escape');
    await page.screenshot({ path: path.join(OUT, 'three-accounts-syncing-1440.png') });

    const rowFor = (label) => page.locator('.account-row').filter({ hasText: label });
    const primaryRow = rowFor(PRIMARY.label);
    const altRow = rowFor(ALT.label);
    const lichessRow = rowFor(LICHESS.label);
    await primaryRow.locator('.account-sync.connected').waitFor({ timeout: 20_000 });
    const primaryReady = Date.now();
    await altRow.locator('.account-sync.stale').waitFor({ timeout: 20_000 });
    const altReady = Date.now();
    await lichessRow.locator('.account-sync.connected').waitFor({ timeout: 20_000 });
    const lichessReady = Date.now();

    const primaryStatus = await primaryRow.locator('.account-sync').innerText();
    const altStatus = await altRow.locator('.account-sync').innerText();
    const lichessStatus = await lichessRow.locator('.account-sync').innerText();
    const pill = await page.locator('.rating-pill').innerText();
    check(primaryStatus.includes('Connected'), 'slow provider: the slow account eventually connects', primaryStatus);
    check(altStatus.includes('Sync failed'), 'failing provider: the failed account is marked without blocking the page', altStatus);
    check(lichessStatus.includes('Connected'), 'failing provider: the next account still syncs after a failure', lichessStatus);
    check(pill.includes('1456'), 'slow provider: the primary rating reaches the pill', pill);
    const primarySync = primaryReady - (requestStarts[PRIMARY.username] || started);
    const altSync = altReady - (requestStarts[ALT.username] || started);
    const lichessSync = lichessReady - (requestStarts[LICHESS.username] || started);
    note('three-account render', `TTFB ${timings.ttfb}ms · first shell ${firstRenderMs}ms · FCP ${timings.firstContentfulPaint ?? 'n/a'}ms`);
    note('three-account sync', `primary ${primarySync}ms · alt ${altSync}ms · lichess ${lichessSync}ms (provider request start to row ready)`);
    note('provider requests', providerRequests.map((request) => `${request.username}:${request.endpoint}@${request.at - started}ms`).join(' · '));
    await page.screenshot({ path: path.join(OUT, 'three-accounts-settled-1440.png'), fullPage: true });
    await context.close();
  }
} finally {
  await browser.close();
}

console.log(`\nScreenshots: ${path.relative(process.cwd(), OUT)}`);
if (failures.length) {
  console.log(`\nACCOUNT STRESS CHECK FAILED (${failures.length})`);
  failures.forEach((failure) => console.log(`- ${failure}`));
  process.exit(1);
}
console.log('\nACCOUNT STRESS CHECK PASSED');
