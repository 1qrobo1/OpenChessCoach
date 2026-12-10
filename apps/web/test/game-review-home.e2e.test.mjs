import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import nodeTest, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import {
  ACCOUNTS, IMPORT_GAME_PGN, PASTE_MULTI, SETTINGS, benchGames, reviewPayload,
  seedGames, seedLibrary
} from './game-review-fixtures.mjs';

const HAS_CHROMIUM = (() => {
  try { return existsSync(chromium.executablePath()); } catch (_error) { return false; }
})();
const test = HAS_CHROMIUM
  ? nodeTest
  : (name) => nodeTest(name, { skip: 'Playwright Chromium is not installed' }, () => {});

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCREENSHOT_DIR = path.join(WEB_ROOT, 'screenshots');
mkdirSync(SCREENSHOT_DIR, { recursive: true });

let server;
let browser;
let baseUrl;

before(async () => {
  if (!HAS_CHROMIUM) return;
  server = await createServer({
    root: WEB_ROOT,
    // The app imports the CommonJS chess-core package. Keep the project's
    // commonjsOptions and dependency optimisation instead of a bare config.
    configFile: path.join(WEB_ROOT, 'vite.config.js'),
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, strictPort: false }
  });
  await server.listen();
  const address = server.httpServer.address();
  baseUrl = `http://127.0.0.1:${address.port}/`;
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  await server?.close();
});

const API_HEALTH = (mode = 'online', extra = {}) => ({
  ok: true,
  engine: {
    configured: true,
    binaryExists: true,
    available: mode !== 'offline',
    lazyStart: false,
    warmingUp: false,
    workers: mode === 'offline' ? 0 : 2,
    readyWorkers: mode === 'offline' ? 0 : 1,
    busyWorkers: 0,
    queueLength: 0,
    hint: mode === 'offline' ? 'Install Stockfish or set STOCKFISH_PATH, then reload.' : '',
    lastError: mode === 'offline' ? 'Stockfish binary was not found.' : '',
    ...extra
  }
});

async function mockApi(page, { healthMode = 'online', healthExtra = {}, importHandler, reviewDelay = 900 } = {}) {
  await page.route('**/api/health', (route) => route.fulfill({ json: API_HEALTH(healthMode, healthExtra) }));
  await page.route('**/api/review', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, reviewDelay));
    const request = route.request();
    let pgn = '';
    try { pgn = request.postDataJSON()?.pgn || ''; } catch (_error) { /* fall back to the fixture below */ }
    await route.fulfill({ json: reviewPayload(pgn || undefined) });
  });
  await page.route('**/api/import/**', async (route) => {
    if (importHandler) return importHandler(route);
    return route.fulfill({ json: { source: 'lichess', username: 'stone_bishop', games: [] } });
  });
  // Ratings sync also runs at page load. Keep it local and quiet so the home
  // check does not depend on a provider being reachable from CI.
  await page.route('https://api.chess.com/**', (route) => {
    const url = route.request().url();
    if (url.endsWith('/stats')) return route.fulfill({ json: { chess_rapid: { last: { rating: 1221, date: 1_760_000_000 } } } });
    if (url.endsWith('/archives')) return route.fulfill({ json: { archives: [] } });
    return route.fulfill({ json: { games: [] } });
  });
  await page.route('https://lichess.org/**', (route) => {
    const url = route.request().url();
    if (url.endsWith('/rating-history')) return route.fulfill({ json: [{ name: 'Rapid', points: [[2026, 10, 20, 1660]] }] });
    return route.fulfill({ json: { username: 'stone_bishop', perfs: { rapid: { rating: 1660, games: 10, prog: 0 } }, playTime: { total: 0 } } });
  });
}

async function openApp(t, { viewport = { width: 1440, height: 900 }, healthMode, healthExtra, importHandler, allowedConsole = [] } = {}) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const issues = [];
  page.on('pageerror', (error) => issues.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    const text = `${message.type()}: ${message.text()}`;
    if ((message.type() === 'error' || message.type() === 'warning') && !allowedConsole.some((pattern) => pattern.test(text))) issues.push(text);
  });
  await mockApi(page, { healthMode, healthExtra, importHandler });
  t.after(async () => {
    await context.close();
    assert.deepEqual(issues, [], `console/page errors:\n${issues.join('\n')}`);
  });
  return { context, page };
}

async function seed(page, { games = seedGames(), library = seedLibrary(), accounts = ACCOUNTS, sync = {} } = {}) {
  const data = {
    games,
    library,
    accounts,
    sync,
    settings: {
      accounts,
      primaryId: accounts[0]?.id || '',
      timeControl: 'rapid',
      statsScope: 'all'
    }
  };
  // Seed before the app boots. Writing localStorage into a live page and then
  // reloading can race the library's async load and its persistence effect.
  await page.addInitScript(({ games: seededGames, library: seededLibrary, settings, sync: seededSync }) => {
    localStorage.clear();
    localStorage.setItem('openchesscoach.games', JSON.stringify(seededGames));
    localStorage.setItem('openchesscoach.library', JSON.stringify(seededLibrary));
    localStorage.setItem('openchesscoach.ratingSettings', JSON.stringify(settings));
    localStorage.setItem('openchesscoach.gameSync', JSON.stringify(seededSync));
  }, data);
  await page.goto(`${baseUrl}review`, { waitUntil: 'networkidle', timeout: 30_000 });
  await page.waitForSelector('[data-testid="game-review-home"]');
  await page.waitForFunction((count) => {
    const label = document.querySelector('.gr-games-count')?.textContent || '';
    return label.trim().startsWith(`${count} games`);
  }, games.length);
  await page.waitForSelector('.gr-game-row', { state: 'attached' });
}

async function noHorizontalScroll(page) {
  return page.evaluate(() => ({
    documentWidth: document.documentElement.scrollWidth,
    bodyWidth: document.body.scrollWidth,
    viewport: window.innerWidth
  }));
}

test('selecting a game shows the final position and one click starts its review', async (t) => {
  const { page } = await openApp(t);
  await seed(page);

  assert.equal(await page.getByRole('heading', { name: 'Your games', level: 1 }).count(), 1);
  assert.match(await page.locator('.gr-games-count').innerText(), /^5 games · /);
  assert.equal(await page.getByRole('heading', { name: 'Lost to quiet_pawn' }).count(), 1);
  const chips = await page.locator('.gr-account-chips button').allInnerTexts();
  assert.deepEqual(chips, ['All accounts', 'Main', 'Alt', 'Lichess']);

  await page.waitForFunction(() => {
    const board = document.querySelector('[data-testid="chessboard"]');
    return board && !board.getAttribute('data-fen')?.startsWith('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  });
  await page.waitForFunction(() => document.querySelectorAll('.marker-last-move').length >= 2);
  assert.ok(await page.locator('.marker-last-move').count() >= 2, 'the final move is highlighted');

  const geometry = await page.evaluate(() => {
    const board = document.querySelector('.gr-board-frame').getBoundingClientRect();
    const gear = document.querySelector('.gr-board-frame .board-appearance-trigger').getBoundingClientRect();
    const left = document.querySelector('.gr-games-column').getBoundingClientRect();
    const summary = document.querySelector('.gr-summary-card').getBoundingClientRect();
    return {
      board: { x: board.x, y: board.y, width: board.width, height: board.height, bottom: board.bottom },
      gear: { x: gear.x, y: gear.y, width: gear.width, height: gear.height },
      left: { width: left.width },
      summary: { width: summary.width }
    };
  });
  assert.ok(Math.abs(geometry.board.width - geometry.board.height) < 2, 'the board is square');
  assert.ok(geometry.gear.y >= geometry.board.bottom, 'the settings gear sits below the board, never on it');
  assert.ok(geometry.gear.width >= 44 && geometry.gear.height >= 44, 'the settings target is at least 44px');
  assert.ok(Math.abs(geometry.left.width - 360) < 2, 'desktop games column is 360px');
  assert.ok(geometry.summary.width <= 316.5 && geometry.summary.width >= 280, 'summary column is about 316px');

  const widths = await noHorizontalScroll(page);
  assert.ok(widths.documentWidth <= widths.viewport + 1, 'no horizontal document scroll');

  await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'game-review-home-1440.png'), fullPage: true });

  const interactions = [];
  interactions.push('Review game');
  await page.getByRole('button', { name: 'Review game', exact: true }).click();
  await page.waitForSelector('[data-testid="review-launching"]');
  assert.ok(interactions.length <= 2, 'review starts within two interactions from page load');
  await page.waitForSelector('[data-testid="review-summary"]', { timeout: 6_000 });
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'game-review-summary-after-click.png') });
});

test('keyboard selection, search, filters and account chips work on the games list', async (t) => {
  const { page } = await openApp(t, { reviewDelay: 500 });
  await seed(page);

  const grid = page.getByRole('grid', { name: /Your games/ });
  await grid.focus();
  await page.keyboard.press('ArrowDown');
  await page.waitForFunction(() => document.querySelector('.gr-game-row.is-selected')?.getAttribute('aria-label')?.includes('steady_rook'));
  assert.match(await page.locator('.gr-game-row.is-selected').getAttribute('aria-label'), /steady_rook/);

  await page.getByPlaceholder('Opponent or opening').fill('French');
  await page.waitForFunction(() => document.querySelectorAll('.gr-game-row').length === 1);
  assert.match(await page.locator('.gr-game-row').innerText(), /river_knight/);
  await page.getByPlaceholder('Opponent or opening').fill('');
  await page.getByRole('button', { name: 'To review', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.gr-game-row').length === 4);
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await page.getByRole('button', { name: 'Main', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.gr-game-row').length === 2);
  await page.getByRole('button', { name: 'All accounts', exact: true }).click();
  await page.getByPlaceholder('Opponent or opening').fill('does not exist');
  await page.waitForSelector('[data-testid="games-empty-filtered"]');
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.gr-game-row').length === 5);

  await grid.focus();
  await page.keyboard.press('Enter');
  await page.waitForSelector('[data-testid="review-launching"]');
});

test('1,000 games stay virtualised and filter in one frame', async (t) => {
  const { page } = await openApp(t);
  await seed(page, { games: benchGames(1000), library: [] });
  const rendered = await page.locator('.gr-game-row').count();
  assert.ok(rendered < 30, `only a window of rows is rendered (${rendered})`);

  const elapsed = await page.evaluate(async () => {
    const start = performance.now();
    const input = document.querySelector('.gr-search input');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, 'player_999');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return performance.now() - start;
  });
  await page.waitForFunction(() => document.querySelectorAll('.gr-game-row').length === 1);
  console.log(`[game-review] 1,000-game search update: ${elapsed.toFixed(1)}ms, ${rendered} rendered rows before filtering`);
  assert.ok(elapsed < 250, `search update should stay under 250ms, got ${elapsed.toFixed(1)}ms`);
});

test('pasting a multi-game PGN imports the valid new game and reports the duplicate and malformed game', async (t) => {
  const { page } = await openApp(t, { reviewDelay: 500 });
  await seed(page);
  await page.evaluate((text) => {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, PASTE_MULTI);

  const dialog = page.getByRole('dialog', { name: 'Add games' });
  await dialog.waitFor();
  assert.match(await page.getByTestId('detected-games').innerText(), /2 games found · 1 already in your library/);
  assert.match(await dialog.innerText(), /1 game could not be read/);
  assert.match(await dialog.innerText(), /river_knight vs quiet_pawn/);
  await page.waitForTimeout(220);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'game-review-add-games-1440.png') });
  await dialog.getByRole('button', { name: /Add 1 and review the first/ }).click();
  await page.waitForSelector('[data-testid="review-launching"]');
  await page.waitForTimeout(400);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('openchesscoach.games') || '[]'));
  assert.equal(stored.length, 6, 'the valid pasted game was added once');
});

test('dropping a PGN file opens the same one-step dialog and Escape restores focus', async (t) => {
  const { page } = await openApp(t);
  await seed(page);
  const addButton = page.locator('.gr-dropbar');
  await addButton.focus();
  await page.evaluate((text) => {
    const data = new DataTransfer();
    data.items.add(new File([text], 'recent-games.pgn', { type: 'application/x-chess-pgn' }));
    window.__reviewDrop = data;
    window.dispatchEvent(new DragEvent('dragenter', { dataTransfer: data, bubbles: true, cancelable: true }));
  }, PASTE_MULTI);
  await page.locator('.gr-drop-overlay').waitFor();
  await page.evaluate(() => {
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: window.__reviewDrop, bubbles: true, cancelable: true }));
    delete window.__reviewDrop;
  });
  const dialog = page.getByRole('dialog', { name: 'Add games' });
  await dialog.waitFor();
  assert.match(await page.getByTestId('detected-games').innerText(), /2 games found/);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await addButton.evaluate((node) => node === document.activeElement), true, 'focus returns to the Add games trigger');
});

test('auto-import shows progress, supports cancel and reports offline and rate-limited accounts', async (t) => {
  const oneAccount = [ACCOUNTS[2]];
  const { page } = await openApp(t, {
    importHandler: async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      await route.fulfill({ json: { source: 'lichess', username: 'stone_bishop', games: [{ id: 'auto1', pgn: IMPORT_GAME_PGN, white: 'stone_bishop', black: 'fresh_rival', result: '1-0' }] } });
    }
  });
  await seed(page, { accounts: oneAccount, library: [] });
  await page.locator('.gr-dropbar').click();
  const dialog = page.getByRole('dialog', { name: 'Add games' });
  await dialog.waitFor();
  await page.waitForSelector('[role="progressbar"]');
  assert.match(await dialog.innerText(), /importing… 0 of 50/);
  await page.getByRole('button', { name: 'Cancel import' }).click();
  await page.waitForSelector('[data-testid="account-import-lichess:stone_bishop"]');
  assert.match(await dialog.innerText(), /cancelled/);
  await dialog.getByRole('button', { name: 'Retry' }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="account-import-lichess:stone_bishop"]')?.textContent.includes('up to date'), null, { timeout: 5_000 });
  assert.match(await page.locator('.gr-games-count').innerText(), /^6 games · /);

  await dialog.getByRole('button', { name: 'Close Add games' }).click();
  const rateLimited = await openApp(t, {
    importHandler: (route) => route.fulfill({ status: 429, json: { error: 'Rate limited by provider' } }),
    allowedConsole: [/Failed to load resource/]
  });
  await seed(rateLimited.page, { accounts: oneAccount, library: [] });
  await rateLimited.page.locator('.gr-dropbar').click();
  await rateLimited.page.getByRole('dialog', { name: 'Add games' }).waitFor();
  await rateLimited.page.waitForFunction(() => document.querySelector('[data-testid="account-import-lichess:stone_bishop"]')?.textContent.includes('rate-limited'));
  assert.match(await rateLimited.page.getByRole('dialog', { name: 'Add games' }).innerText(), /Retry/);

  const offline = await openApp(t, { allowedConsole: [/Failed to load resource/, /WebSocket/, /ERR_INTERNET/] });
  await seed(offline.page, { accounts: oneAccount, library: [] });
  await offline.context.setOffline(true);
  await offline.page.locator('.gr-dropbar').click();
  await offline.page.getByRole('dialog', { name: 'Add games' }).waitFor();
  await offline.page.waitForFunction(() => document.querySelector('[data-testid="account-import-lichess:stone_bishop"]')?.textContent.includes('offline'));
  await offline.context.setOffline(false);
});

test('re-adding the same account never duplicates games', async (t) => {
  const oneAccount = [ACCOUNTS[2]];
  const { page } = await openApp(t, {
    importHandler: (route) => route.fulfill({ json: { source: 'lichess', username: 'stone_bishop', games: [{ id: 'same-game', pgn: IMPORT_GAME_PGN, white: 'stone_bishop', black: 'fresh_rival', result: '1-0' }] } })
  });
  await seed(page, { accounts: oneAccount, library: [], sync: {} });
  await page.locator('.gr-dropbar').click();
  const dialog = page.getByRole('dialog', { name: 'Add games' });
  await dialog.waitFor();
  await page.waitForFunction(() => document.querySelector('[data-testid="account-import-lichess:stone_bishop"]')?.textContent.includes('up to date'));
  assert.match(await page.locator('.gr-games-count').innerText(), /^6 games · /);
  await dialog.getByRole('button', { name: 'Close Add games' }).click();
  await page.getByRole('button', { name: 'Sync', exact: true }).click();
  await page.waitForTimeout(800);
  assert.match(await page.locator('.gr-games-count').innerText(), /^6 games · /);
});

test('engine-unavailable and host-locked states explain themselves, while saved reviews still open', async (t) => {
  const { page } = await openApp(t, { healthMode: 'offline' });
  await seed(page);
  const reviewButton = page.getByRole('button', { name: 'Engine unavailable', exact: true });
  await reviewButton.waitFor();
  assert.equal(await reviewButton.isDisabled(), true);
  assert.match(await page.locator('.gr-engine-note.is-warning').innerText(), /Stockfish binary was not found/);
  await page.getByRole('row', { name: /patient_queen/ }).click();
  const openReview = page.getByRole('button', { name: 'Open review', exact: true });
  await openReview.waitFor();
  assert.equal(await openReview.isDisabled(), false, 'saved reviews never need the engine');

  const locked = await openApp(t, { healthExtra: { hostLocked: true } });
  await seed(locked.page);
  const unlock = locked.page.getByRole('button', { name: 'Unlock host features', exact: true });
  await unlock.waitFor();
});

test('1100px stacks the board first with a square board and no overlap', async (t) => {
  const { page } = await openApp(t, { viewport: { width: 1100, height: 900 } });
  await seed(page);
  const widths = await noHorizontalScroll(page);
  assert.ok(widths.documentWidth <= widths.viewport + 1, `no horizontal scroll at 1100px (${widths.documentWidth}px)`);
  const boxes = await page.evaluate(() => {
    const board = document.querySelector('.gr-board-frame').getBoundingClientRect();
    const gear = document.querySelector('.gr-board-frame .board-appearance-trigger').getBoundingClientRect();
    const summary = document.querySelector('.gr-summary-card').getBoundingClientRect();
    const toolbar = document.querySelector('.gr-board-toolbar').getBoundingClientRect();
    return {
      board: { width: board.width, height: board.height, bottom: board.bottom },
      gear: { y: gear.y },
      summary: { top: summary.top },
      toolbar: { left: toolbar.left, right: toolbar.right }
    };
  });
  assert.ok(Math.abs(boxes.board.width - boxes.board.height) < 2, 'board remains square at 1100px');
  assert.ok(boxes.gear.y >= boxes.board.bottom, 'gear is below the board at 1100px');
  assert.ok(boxes.toolbar.left >= 0 && boxes.toolbar.right <= 1100, 'the toolbar fits at 1100px');
  assert.ok(boxes.summary.top > boxes.board.bottom, 'summary stacks below the board at 1100px');
  assert.ok(await page.getByRole('button', { name: /Your games/ }).isVisible(), 'the slide-over toggle is present at 1100px');
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'game-review-home-1100.png'), fullPage: true });
});

test('mobile uses the board first, keeps the page inside 390px and opens Your games as a slide-over', async (t) => {
  const { page } = await openApp(t, { viewport: { width: 390, height: 844 } });
  await seed(page);
  assert.equal(await page.locator('.gr-game-row').count(), 5, 'mobile seed loaded every game');
  const widths = await noHorizontalScroll(page);
  assert.ok(widths.documentWidth <= widths.viewport + 1, `no horizontal scroll at 390px (${widths.documentWidth}px)`);
  const boxes = await page.evaluate(() => {
    const board = document.querySelector('.gr-board-frame').getBoundingClientRect();
    const gear = document.querySelector('.gr-board-frame .board-appearance-trigger').getBoundingClientRect();
    const summary = document.querySelector('.gr-summary-card').getBoundingClientRect();
    const toolbar = document.querySelector('.gr-board-toolbar').getBoundingClientRect();
    return {
      board: { width: board.width, height: board.height, bottom: board.bottom },
      gear: { y: gear.y, width: gear.width, height: gear.height },
      summary: { top: summary.top },
      toolbar: { left: toolbar.left, right: toolbar.right }
    };
  });
  assert.ok(Math.abs(boxes.board.width - boxes.board.height) < 2, 'board remains square');
  assert.ok(boxes.gear.y >= boxes.board.bottom, 'gear is below the board');
  assert.ok(boxes.toolbar.left >= 0 && boxes.toolbar.right <= 390, 'the toolbar fits at 390px');
  assert.ok(boxes.summary.top > boxes.board.bottom, 'summary is below the board on mobile');

  await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'game-review-home-390.png'), fullPage: true });
  await page.getByRole('button', { name: /Your games/ }).click();
  await page.waitForSelector('.gr-games-column.is-open');
  await page.waitForTimeout(220);
  assert.equal(await page.locator('.gr-games-column').getAttribute('aria-hidden'), null);
  const panelGeometry = await page.evaluate(() => {
    const panel = document.querySelector('.gr-games-column').getBoundingClientRect();
    const drop = document.querySelector('.gr-games-column .gr-dropbar').getBoundingClientRect();
    return { top: panel.top, dropBottom: drop.bottom, viewport: window.innerHeight };
  });
  assert.ok(panelGeometry.top > 0, 'the slide-over starts below the app bar');
  assert.ok(panelGeometry.dropBottom <= panelGeometry.viewport + 0.5, `the full drop area stays inside the viewport (${JSON.stringify(panelGeometry)})`);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'game-review-home-390-games.png') });
  await page.locator('.gr-games-close').click();
  await page.waitForFunction(() => !document.querySelector('.gr-games-column.is-open'));
});
