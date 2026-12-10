import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import nodeTest, { after, before } from 'node:test';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { fixtureByKey } from './puzzle-fixtures.mjs';

const HAS_CHROMIUM = (() => {
  try { return existsSync(chromium.executablePath()); } catch (_error) { return false; }
})();
const test = HAS_CHROMIUM
  ? nodeTest
  : (name) => nodeTest(name, { skip: 'Playwright Chromium is not installed' }, () => {});

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROGRESS = { rating: 1500, attempts: 0, correct: 0, solved: {}, solveTimes: [], daily: {}, woodpeckerCycle: 1, woodpeckerCyclesCompleted: 0, woodpeckerComplete: false };

let server;
let browser;
let baseUrl;

before(async () => {
  if (!HAS_CHROMIUM) return;
  server = await createServer({
    root: WEB_ROOT,
    configFile: path.join(WEB_ROOT, 'vite.config.js'),
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, strictPort: false }
  });
  await server.listen();
  baseUrl = `http://127.0.0.1:${server.httpServer.address().port}/`;
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  await server?.close();
});

async function openPuzzles(t, puzzles) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(({ fixtures, progress }) => {
    localStorage.setItem('openchesscoach.publicPuzzlePositions', JSON.stringify(fixtures));
    localStorage.setItem('openchesscoach.trainingProgress', JSON.stringify(progress));
  }, { fixtures: puzzles, progress: PROGRESS });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // Engine checks are stubbed for the UI flow; the API has its own tests. This
  // keeps wrong-move refutation and the analysis page deterministic offline.
  await page.route('**/api/analyze', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ score: '+0.2', bestMoveUci: 'g8f6', depth: 14 })
  }));
  await page.goto(new URL('puzzles', baseUrl).toString(), { waitUntil: 'networkidle' });
  await page.locator('[data-testid="puzzle-solver"]').waitFor({ state: 'visible', timeout: 8000 });
  await page.locator('[data-testid="chessboard"] svg').waitFor({ state: 'attached' });
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="chessboard"] g[data-piece]').length > 0);
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, [], 'the puzzle flow must not throw a page error');
  });
  return page;
}

function square(page, name) {
  return page.locator(`[data-testid="chessboard"] rect[data-square="${name}"]`);
}

async function move(page, from, to) {
  await square(page, from).click();
  await page.waitForTimeout(60);
  await square(page, to).click();
}

async function waitForResult(page) {
  const result = page.locator('[data-testid="puzzle-result"]');
  await result.waitFor({ state: 'visible', timeout: 8000 });
  return result;
}

async function waitForFen(page, fragment) {
  await page.waitForFunction((value) => document.querySelector('[data-testid="chessboard"]')?.getAttribute('data-fen')?.includes(value), fragment, { timeout: 5000 });
}

async function solveSevenPly(page, expectHints = true) {
  if (expectHints) {
    await page.locator('[data-testid="puzzle-hint"]').click();
    assert.match(await page.locator('[data-testid="puzzle-hint-text"]').innerText(), /Hint 1.*pawn on e2/i);
    assert.equal(await page.locator('[data-testid="chessboard"] .marker-selected-square').count(), 1, 'level 1 highlights the piece square');
    await page.locator('[data-testid="puzzle-hint"]').click();
    assert.match(await page.locator('[data-testid="puzzle-hint-text"]').innerText(), /target square: e4/i);
    assert.equal(await page.locator('[data-testid="chessboard"] .arrow-best').count(), 1, 'level 2 draws the target arrow');
  }
  const moves = [['e2', 'e4'], ['g1', 'f3'], ['f1', 'c4'], ['d2', 'd3']];
  for (let index = 0; index < moves.length; index += 1) {
    if (index > 0) {
      await page.locator('[data-testid="puzzle-hint"]').waitFor({ state: 'visible' });
      assert.equal(await page.locator('[data-testid="puzzle-hint"]').isEnabled(), true, `hints reset on player move ${index + 1}`);
    }
    await move(page, ...moves[index]);
    if (index < moves.length - 1) {
      await page.waitForFunction(() => !document.querySelector('[data-testid="puzzle-result"]'), undefined, { timeout: 5000 });
      await page.waitForFunction(() => document.querySelector('[data-testid="puzzle-hint"]') && !document.querySelector('[data-testid="puzzle-hint"]').disabled, undefined, { timeout: 5000 });
    }
  }
  return waitForResult(page);
}

test('solves a one-move puzzle, saves the review, and opens analysis at the position', async (t) => {
  const page = await openPuzzles(t, [fixtureByKey('fixture-mate-in-one')]);
  await move(page, 'f7', 'g7');
  const result = await waitForResult(page);
  assert.equal(await result.locator('h2').innerText(), 'Solved.');
  assert.equal(await page.getByTestId('result-hints').innerText(), '0');
  assert.match(await page.getByTestId('result-rating').innerText(), /\+12/);
  assert.match(await result.innerText(), /Qg7#/);

  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('openchesscoach.puzzleReviews') || '[]'));
  assert.equal(saved.length, 1, 'completion stores a reviewable puzzle record');
  assert.equal(saved[0].solutionLine.length, 1);
  assert.equal(saved[0].prevFen, fixtureByKey('fixture-mate-in-one').prevFen);

  await page.getByTestId('puzzle-analyse').click();
  await page.waitForURL(/\/analysis$/);
  await page.locator('[data-testid="puzzle-analysis"]').waitFor({ state: 'visible' });
  assert.match(await page.locator('[data-testid="analysis-solution-line"]').innerText(), /Qg7#/);
  assert.equal(await page.locator('[data-testid="chessboard"]').getAttribute('data-fen'), fixtureByKey('fixture-mate-in-one').prevFen);

  await page.goto(new URL('library', baseUrl).toString(), { waitUntil: 'networkidle' });
  const savedRow = page.locator('[data-testid="puzzle-review-row"]');
  await savedRow.waitFor({ state: 'visible' });
  assert.match(await savedRow.innerText(), /Solved/);
  assert.match(await savedRow.innerText(), /Qg7#/);
  await savedRow.getByRole('button', { name: 'Analyse' }).click();
  await page.waitForURL(/\/analysis$/);
  await page.locator('[data-testid="puzzle-analysis"]').waitFor({ state: 'visible' });
});

test('plays a seven-ply line with automatic replies and hints available on every turn', async (t) => {
  const page = await openPuzzles(t, [fixtureByKey('fixture-seven-ply')]);
  const result = await solveSevenPly(page);
  assert.equal(await result.locator('h2').innerText(), 'Solved.');
  assert.equal(await page.getByTestId('result-hints').innerText(), '2');
  assert.match(await result.innerText(), /e4 · e5 · Nf3 · Nc6 · Bc4 · Bc5 · d3/);
  assert.equal(await page.locator('[data-testid="puzzle-hint"]').isVisible(), false, 'the result replaces the active hint controls');
});

test('rejects a wrong move with an explanation, then retries and solves', async (t) => {
  const page = await openPuzzles(t, [fixtureByKey('fixture-two-ply')]);
  await move(page, 'd2', 'd4');
  const wrong = page.getByTestId('puzzle-wrong');
  await wrong.waitFor({ state: 'visible' });
  assert.match(await wrong.innerText(), /d4 is not the solution/i);
  await page.waitForFunction(() => !document.querySelector('[data-testid="wrong-refutation"]')?.textContent.includes('Checking what that move allows'));
  assert.match(await page.getByTestId('wrong-refutation').innerText(), /That allows|leaves the forcing line/i);

  await page.getByTestId('puzzle-wrong-retry').click();
  await page.waitForFunction((fen) => document.querySelector('[data-testid="chessboard"]')?.getAttribute('data-fen') === fen, fixtureByKey('fixture-two-ply').prevFen);
  await page.waitForTimeout(250);
  assert.equal(await page.getByTestId('puzzle-wrong').count(), 0);
  assert.equal(await page.locator('[data-testid="puzzle-result"]').count(), 0, 'a wrong move alone never ends the puzzle');

  await move(page, 'e2', 'e4');
  await waitForFen(page, '4p3');
  const result = await waitForResult(page);
  assert.equal(await result.locator('h2').innerText(), 'Solved.');
  assert.match(await result.innerText(), /e4 · e5/);
});

test('shows the solution as an explicit failed result', async (t) => {
  const page = await openPuzzles(t, [fixtureByKey('fixture-two-ply')]);
  await move(page, 'd2', 'd4');
  await page.getByTestId('puzzle-wrong').waitFor({ state: 'visible' });
  await page.getByTestId('puzzle-show-solution').click();
  const result = await waitForResult(page);
  assert.equal(await result.locator('h2').innerText(), 'Not solved.');
  assert.match(await result.innerText(), /solution has been shown/i);
  assert.match(await result.innerText(), /e4 · e5/);
  assert.equal(await page.getByTestId('result-hints').innerText(), '0');
});

test('accepts an alternate checkmate exactly as Lichess does', async (t) => {
  const page = await openPuzzles(t, [fixtureByKey('fixture-alternate-mate')]);
  await move(page, 'a1', 'g1');
  const result = await waitForResult(page);
  assert.equal(await result.locator('h2').innerText(), 'Solved.');
  assert.match(await result.innerText(), /different checkmate/i);
  assert.match(await result.innerText(), /Ra8#/);
  assert.match(await result.innerText(), /Rag1#/);
});

test('supports keyboard shortcuts for hint, retry, next puzzle, and analysis', async (t) => {
  const page = await openPuzzles(t, [fixtureByKey('fixture-mate-in-one'), fixtureByKey('fixture-two-ply')]);
  await page.keyboard.press('h');
  await page.getByTestId('puzzle-hint-text').waitFor({ state: 'visible' });
  assert.match(await page.getByTestId('puzzle-hint-text').innerText(), /Hint 1/i);
  assert.equal(await page.getByTestId('puzzle-hint-count').innerText(), '1 hint used');

  await move(page, 'f7', 'g7');
  await waitForResult(page);
  await page.keyboard.press('r');
  await page.waitForFunction(() => !document.querySelector('[data-testid="puzzle-result"]'));
  await page.waitForFunction((fen) => document.querySelector('[data-testid="chessboard"]')?.getAttribute('data-fen') === fen, fixtureByKey('fixture-mate-in-one').prevFen);
  await page.waitForTimeout(250);
  assert.equal(await square(page, 'f7').count(), 1, 'retry restores the puzzle board');
  await move(page, 'f7', 'g7');
  await waitForResult(page);

  await page.keyboard.press('n');
  await page.waitForFunction(() => document.querySelector('.puzzle-session-head h3')?.textContent.includes('Position 2 of 2'));
  await page.waitForTimeout(250);
  await move(page, 'e2', 'e4');
  await waitForFen(page, '4p3');
  await waitForResult(page);

  await page.keyboard.press('a');
  await page.waitForURL(/\/analysis$/);
  await page.locator('[data-testid="puzzle-analysis"]').waitFor({ state: 'visible' });
  assert.match(await page.locator('[data-testid="analysis-solution-line"]').innerText(), /e4/);
});