import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import nodeTest, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';

const HAS_CHROMIUM = (() => {
  try { return existsSync(chromium.executablePath()); } catch (_error) { return false; }
})();
const test = HAS_CHROMIUM
  ? nodeTest
  : (name) => nodeTest(name, { skip: 'Playwright Chromium is not installed' }, () => {});

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

let server;
let browser;
let baseUrl;

before(async () => {
  if (!HAS_CHROMIUM) return;
  server = await createServer({
    root: WEB_ROOT,
    configFile: false,
    plugins: [react()],
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0 }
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

async function openBoard(t, params = {}, contextOptions = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...contextOptions });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  const url = new URL('test/board-harness.html', baseUrl);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  await page.goto(url.toString(), { waitUntil: 'networkidle' });
  await page.locator('[data-testid="chessboard"] svg').waitFor({ state: 'attached' });
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="chessboard"] g[data-piece]').length > 0);
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
  });
  return page;
}

function square(page, name) {
  return page.locator(`[data-testid="chessboard"] rect[data-square="${name}"]`);
}

async function clickSquare(page, name) {
  await square(page, name).click();
  await page.waitForTimeout(90);
}

async function waitForFen(page, fragment) {
  await page.waitForFunction((value) => document.querySelector('[data-testid="fen"]')?.textContent.includes(value), fragment, { timeout: 4000 });
}

async function drawArrow(page, fromSquare, toSquare) {
  const from = await square(page, fromSquare).boundingBox();
  const to = await square(page, toSquare).boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 6 });
  await page.mouse.up({ button: 'right' });
  await page.waitForTimeout(200);
}

test('plays a legal move and rejects an illegal one', async (t) => {
  const page = await openBoard(t);
  const board = page.locator('[data-testid="chessboard"]');

  await clickSquare(page, 'e2');
  assert.equal(await board.locator('.marker-dot').count(), 2, 'selecting e2 marks its legal destinations');
  await clickSquare(page, 'e5');
  assert.equal(await page.getByTestId('move-list').innerText(), '', 'an illegal destination does not move a piece');
  assert.ok((await page.getByTestId('fen').innerText()).startsWith(START_FEN.slice(0, 20)));

  await clickSquare(page, 'e2');
  await clickSquare(page, 'e4');
  await waitForFen(page, '4P3');
  await board.locator('g[data-piece="wp"][data-square="e4"]').waitFor({ timeout: 4000 });
  assert.equal(await page.getByTestId('move-list').innerText(), 'e4');
  assert.equal(await board.locator('g[data-piece="wp"][data-square="e2"]').count(), 0);
  assert.equal(await board.locator('.marker-last-move').count(), 2, 'the last move is highlighted on both squares');
});

test('captures a piece and updates the board position', async (t) => {
  const fen = 'rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
  const page = await openBoard(t, { fen });
  const board = page.locator('[data-testid="chessboard"]');

  await clickSquare(page, 'e4');
  await clickSquare(page, 'd5');
  await waitForFen(page, '3P4');
  await board.locator('g[data-piece="wp"][data-square="d5"]').waitFor({ timeout: 4000 });
  assert.equal(await page.getByTestId('move-list').innerText(), 'exd5');
  assert.equal(await board.locator('g[data-piece="bp"][data-square="d5"]').count(), 0);
});

test('moves the rook when castling and repairs the whole position', async (t) => {
  const fen = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
  const page = await openBoard(t, { fen });
  const board = page.locator('[data-testid="chessboard"]');

  await clickSquare(page, 'e1');
  await clickSquare(page, 'g1');
  await waitForFen(page, 'R4RK1');
  assert.equal(await page.getByTestId('move-list').innerText(), 'O-O');
  await board.locator('g[data-piece="wk"][data-square="g1"]').waitFor({ timeout: 4000 });
  await board.locator('g[data-piece="wr"][data-square="f1"]').waitFor({ timeout: 4000 });
  assert.equal(await board.locator('g[data-piece="wr"][data-square="h1"]').count(), 0);
});

test('promotes a pawn through the promotion dialog', async (t) => {
  const fen = '4k3/P7/8/8/8/8/8/4K3 w - - 0 1';
  const page = await openBoard(t, { fen });
  const board = page.locator('[data-testid="chessboard"]');

  await clickSquare(page, 'a7');
  await clickSquare(page, 'a8');
  const queen = page.locator('.promotion-dialog-button-group[data-piece="wq"]');
  await queen.waitFor({ state: 'visible', timeout: 4000 });
  await queen.click();
  await waitForFen(page, 'Q3k3');
  await board.locator('g[data-piece="wq"][data-square="a8"]').waitFor({ timeout: 4000 });
  assert.equal(await board.locator('g[data-piece="wp"]').count(), 0);
});

test('flips orientation while keeping one keyboard tab stop', async (t) => {
  const page = await openBoard(t, { orientation: 'b' });
  const board = page.locator('[data-testid="chessboard"]');
  const stage = page.locator('.cm-board-stage');

  assert.equal(await stage.getAttribute('data-orientation'), 'b');
  assert.equal(await board.locator('svg[tabindex="0"]').count(), 1, 'the board has one focusable SVG');
  assert.equal(await board.locator('input').count(), 0, 'the hidden move form is not rendered');

  const a1Before = await square(page, 'a1').boundingBox();
  const h1Before = await square(page, 'h1').boundingBox();
  assert.ok(a1Before.x > h1Before.x, 'black at the bottom puts a1 on the right');

  await page.getByTestId('flip').click();
  await page.waitForFunction(() => document.querySelector('.cm-board-stage')?.getAttribute('data-orientation') === 'w');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="chessboard"] rect[data-square]').length === 64 && document.querySelectorAll('[data-testid="chessboard"] g[data-piece]').length === 32);
  await page.waitForTimeout(120);
  const a1After = await square(page, 'a1').boundingBox();
  const h1After = await square(page, 'h1').boundingBox();
  assert.ok(a1After.x < h1After.x, 'white at the bottom puts a1 on the left');
  assert.equal(await board.locator('g[data-piece]').count(), 32);
});

test('supports arrow-key square navigation and Enter to move', async (t) => {
  const page = await openBoard(t);
  const svg = page.locator('[data-testid="chessboard"] svg');
  await svg.focus();
  for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowUp', 'Enter', 'ArrowUp', 'ArrowUp', 'Enter']) {
    await page.keyboard.press(key);
    await page.waitForTimeout(50);
  }
  await waitForFen(page, '4P3');
  assert.equal(await page.getByTestId('move-list').innerText(), 'e4');
  assert.equal(await page.locator('.keyboard-focus-indicator .keyboard-focus').count(), 1);
});

test('draws a right-click arrow and clears annotations when the position changes', async (t) => {
  const page = await openBoard(t);
  const board = page.locator('[data-testid="chessboard"]');
  await drawArrow(page, 'e2', 'e4');
  assert.equal(await board.locator('.arrow-success').count(), 1, 'right-click drag draws an arrow');

  await clickSquare(page, 'e2');
  await clickSquare(page, 'e4');
  await waitForFen(page, '4P3');
  assert.equal(await board.locator('.arrow-success').count(), 0, 'a new position clears user arrows');
});

test('clears annotations when resetKey resets the board', async (t) => {
  const page = await openBoard(t);
  const board = page.locator('[data-testid="chessboard"]');
  await drawArrow(page, 'e2', 'e4');
  assert.equal(await board.locator('.arrow-success').count(), 1);
  await page.getByTestId('reset').click();
  await page.waitForTimeout(250);
  assert.equal(await board.locator('.arrow-success').count(), 0, 'reset clears user arrows');
  assert.equal(await page.getByTestId('fen').innerText(), START_FEN);
});

test('renders programmatic arrows, legalTargets and review feedback markers', async (t) => {
  const arrowPage = await openBoard(t, { bestMove: 'e2e4' });
  await arrowPage.locator('.arrow-best').waitFor({ state: 'attached', timeout: 4000 });

  const targetsPage = await openBoard(t, { legalTargets: 'e4,d4' });
  assert.equal(await targetsPage.locator('[data-testid="chessboard"] .marker-dot').count(), 2);

  const reviewPage = await openBoard(t, { reviewFeedback: 'mistake', reviewFrom: 'e2', reviewTo: 'e4' });
  assert.equal(await reviewPage.locator('[data-testid="chessboard"] .marker-review-mistake').count(), 2);
});

test('resizes live from desktop to narrow without horizontal scrolling', async (t) => {
  const page = await openBoard(t);
  await page.waitForTimeout(250);
  const desktop = await page.locator('[data-testid="chessboard"] svg').boundingBox();
  assert.ok(desktop.width > 500);
  assert.ok(desktop.y + desktop.height <= 900, 'the desktop board fits inside the viewport');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  const narrow = await page.locator('[data-testid="chessboard"] svg').boundingBox();
  assert.ok(narrow.width > 0 && narrow.width < desktop.width);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), '390px has no horizontal overflow');

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(300);
  const restored = await page.locator('[data-testid="chessboard"] svg').boundingBox();
  assert.ok(restored.width > 500, 'the board grows back with its container');
});

test('marks a king in check', async (t) => {
  const page = await openBoard(t, { fen: '4k3/8/8/8/8/8/4R3/4K3 b - - 0 1' });
  const checkMarker = page.locator('[data-testid="chessboard"] .markers g[data-square="e8"] .marker-check');
  await checkMarker.waitFor({ state: 'attached', timeout: 4000 });
  assert.equal(await checkMarker.count(), 1);
});

test('drags a piece with touch input', async (t) => {
  const page = await openBoard(t, {}, { hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  const client = await page.context().newCDPSession(page);
  await client.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
  const from = await square(page, 'e2').boundingBox();
  const to = await square(page, 'e4').boundingBox();
  const start = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
  const end = { x: to.x + to.width / 2, y: to.y + to.height / 2 };
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...start, id: 1, radiusX: 4, radiusY: 4, force: 1 }] });
  for (let step = 1; step <= 8; step += 1) {
    const point = { x: start.x + (end.x - start.x) * step / 8, y: start.y + (end.y - start.y) * step / 8, id: 1, radiusX: 4, radiusY: 4, force: 1 };
    await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point] });
    await page.waitForTimeout(16);
  }
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await waitForFen(page, '4P3');
  await page.locator('[data-testid="chessboard"] g[data-piece="wp"][data-square="e4"]').waitFor({ timeout: 4000 });
  assert.equal(await page.getByTestId('move-list').innerText(), 'e4');
});

test('unmounts and remounts without leaking a second board', async (t) => {
  const page = await openBoard(t);
  const board = page.locator('[data-testid="chessboard"]');
  await page.getByTestId('toggle-board').click();
  assert.equal(await board.count(), 0);
  await page.getByTestId('toggle-board').click();
  await board.locator('svg').waitFor({ state: 'attached' });
  assert.equal(await board.locator('rect[data-square]').count(), 64);
  assert.equal(await page.locator('[data-testid="chessboard"]').count(), 1);
});

test('switches through all seven piece sets and remembers the choice', async (t) => {
  const page = await openBoard(t);
  await page.getByRole('button', { name: 'Board and piece appearance' }).click();
  const sets = [
    ['Classic', 'cburnett'],
    ['Celtic', 'celtic'],
    ['Fantasy', 'fantasy'],
    ['Chessnut', 'chessnut'],
    ['Kiwen Suwi', 'kiwen-suwi'],
    ['RhosGFX', 'rhosgfx'],
    ['Merida', 'merida']
  ];
  assert.equal(await page.locator('.board-appearance-piece').count(), sets.length);
  for (const [label, key] of sets) {
    await page.getByRole('button', { name: label, exact: true }).click();
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('openchesscoach.boardAppearance')));
    assert.equal(stored.pieceSet, key, `${label} persists its sprite key`);
    await page.waitForFunction((expected) => [...document.querySelectorAll('[data-testid="chessboard"] use')]
      .some((piece) => (piece.getAttribute('href') || '').includes(expected)), key, { timeout: 5000 });
  }
  const pressed = await page.getByRole('button', { name: 'Merida', exact: true }).getAttribute('aria-pressed');
  assert.equal(pressed, 'true');
});

test('disables cm-chessboard move animation under reduced motion', async (t) => {
  const page = await openBoard(t, {}, { reducedMotion: 'reduce' });
  assert.equal(await page.getByTestId('chessboard').getAttribute('data-animation-duration'), '0');
  await clickSquare(page, 'e2');
  await clickSquare(page, 'e4');
  await page.locator('[data-testid="chessboard"] g[data-piece="wp"][data-square="e4"]').waitFor({ timeout: 4000 });
});
