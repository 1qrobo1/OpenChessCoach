#!/usr/bin/env node
// Real-engine user walkthrough for the Analysis screen, plus the nasty input
// cases (3-ply, 150-ply, long names, no accuracy, no rating, time forfeit).
// Run against the dev server and local API:
//   node scripts/walkthrough-analysis.mjs
import { chromium } from 'playwright';
import { Chess } from 'chess.js';
import { pgnKey } from '../src/state/library.js';
import { analysisFixture } from '../test/summary-fixture.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:5190';
const API = process.env.API || 'http://127.0.0.1:5000';
const TRAP = `[Event "Club"]
[Site "?"]
[Date "2026.11.20"]
[White "You"]
[Black "patient_queen"]
[Result "0-1"]
[WhiteElo "1660"]
[BlackElo "1604"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Nd4 4. Nxe5 Qg5 5. Nxf7 Qxg2 6. Rf1 Qxe4+ 7. Be2 Nf3# 0-1`;

const failures = [];
const notes = [];
const check = (condition, label, detail = '') => {
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!condition) failures.push({ label, detail });
};
const note = (message) => { notes.push(message); console.log(`NOTE  ${message}`); };

async function fetchRealReview(pgn = TRAP) {
  const response = await fetch(`${API}/api/review`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pgn, depth: 10, classifierProfile: 'chesscom', queue: 'interactive' })
  });
  if (!response.ok) throw new Error(`review API ${response.status}: ${await response.text()}`);
  return response.json();
}

function itemFor(review, { id = 99100, username = review.headers?.White, headers = review.headers, summaries = review.summaries } = {}) {
  return {
    ...analysisFixture(),
    id,
    sourceKey: pgnKey(review.pgn),
    title: `${headers?.White || 'White'} vs ${headers?.Black || 'Black'}`,
    username,
    externalId: `walkthrough-${id}`,
    review: { ...review, headers, summaries }
  };
}

async function openItem(browser, item, viewport = { width: 1440, height: 900 }) {
  const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const issues = [];
  page.on('pageerror', (error) => issues.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error' && !/The tag <.+?> is unrecognized/.test(message.text())) issues.push(`console: ${message.text()}`);
  });
  await page.addInitScript((library) => {
    localStorage.clear();
    localStorage.setItem('openchesscoach.library', JSON.stringify(library));
  }, [item]);
  await page.goto(`${BASE}/library`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Open', exact: true }).first().click();
  await page.waitForSelector('[data-testid="review-summary"]');
  await page.getByTestId('start-review').click();
  await page.waitForSelector('[data-testid="analysis-screen"]');
  await page.waitForFunction(() => document.querySelector('.analysis-board svg.cm-chessboard'));
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(150);
  return { context, page, issues };
}

function stressReview() {
  const chess = new Chess();
  const records = [];
  for (let index = 0; index < 150; index += 1) {
    const prevFen = chess.fen();
    const move = chess.move(['Nf3', 'Nf6', 'Ng1', 'Ng8'][index % 4]);
    const before = 20 + (index % 7) * 18;
    const bad = index === 23 || index === 101 || index === 137;
    const after = bad ? before + (move.color === 'w' ? -260 : 260) : before + 12;
    records.push({
      ply: index + 1,
      moveNumber: Math.floor(index / 2) + 1,
      color: move.color,
      san: move.san,
      uci: `${move.from}${move.to}`,
      prevFen,
      fen: chess.fen(),
      engineBefore: { rawCp: before, score: (before / 100).toFixed(2), ...(bad ? {} : { bestMoveUci: `${move.from}${move.to}` }) },
      engineAfter: { rawCp: after, score: (after / 100).toFixed(2) },
      classification: {
        type: bad ? 'blunder' : index < 10 ? 'book' : 'good',
        beforeCp: before,
        afterCp: after,
        winDrop: Math.abs(before - after) / 12,
        ...(bad ? {} : { bestMoveUci: `${move.from}${move.to}` })
      }
    });
  }
  return {
    pgn: '[Event "Stress"]\n[White "LongName"]\n[Black "OtherLongName"]\n[Result "*"]\n',
    headers: { Event: 'Stress', White: 'You', Black: 'patient_queen', Result: '*', TimeControl: '600+0', Termination: 'Normal' },
    records,
    summaries: { w: { accuracy: 80, gameRating: 1700 }, b: { accuracy: 75, gameRating: 1600 } },
    analysisSettings: { depth: 10 }
  };
}

const browser = await chromium.launch();
try {
  console.log('\n=== Real engine walkthrough ===');
  const real = await fetchRealReview();
  check(real.records?.length > 5, 'real engine review returned records', String(real.records?.length));
  const worst = [...real.records].sort((a, b) => b.classification.winDrop - a.classification.winDrop)[0];
  note(`engine: ${real.analysisSettings?.engine || 'Stockfish'}, ${real.records.length} plies, worst ${worst.moveNumber}${worst.color === 'w' ? '.' : '…'} ${worst.san} (${worst.classification.type}, winDrop ${worst.classification.winDrop.toFixed(1)})`);

  const { context, page, issues } = await openItem(browser, itemFor(real));
  try {
    check(await page.getByText(`You vs patient_queen`).first().isVisible(), 'Start Review opens You vs patient_queen');

    // Find the worst mistake the way the UI allows: filter to mistakes, then
    // pick the blunder badge rather than a quiet inaccuracy.
    const started = Date.now();
    await page.getByRole('button', { name: 'Only mistakes', exact: true }).click();
    await page.waitForTimeout(120);
    const listRows = await page.getByTestId('analysis-move').count();
    await page.locator(`[data-ply="${worst.ply}"]`).first().click();
    await page.waitForTimeout(220);
    check(await page.locator('.analysis-move.is-active').getAttribute('data-ply') === String(worst.ply), 'worst mistake is selected from the filtered move list', `${listRows} rows, ${Date.now() - started}ms`);
    const coach = await page.getByTestId('analysis-coach').innerText();
    check(coach.includes(worst.classification.type === 'blunder' ? 'blunder' : 'mistake') && coach.includes(worst.san), 'coach card describes the selected mistake', coach.replace(/\s+/g, ' ').slice(0, 90));

    // Retry that position.
    await page.getByTestId('analysis-retry-move').click();
    await page.waitForSelector('[data-testid="game-report-practice"]');
    const practice = await page.getByTestId('game-report-practice').innerText();
    check(/You played /.test(practice) && /Find a better move/.test(practice), 'Retry this move reuses the practice flow', practice.replace(/\s+/g, ' ').slice(0, 80));
    await page.getByRole('button', { name: 'Show solution' }).click();
    const solution = await page.locator('.analysis-practice .solution strong').innerText();
    check(/^[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8]/.test(solution) || /^O-O/.test(solution), 'practice solution is SAN, not raw UCI', solution);
    await page.getByRole('button', { name: 'Exit practice' }).click();
    await page.waitForSelector('[data-testid="analysis-coach"]');

    // Key moments: click, keyboard, and filter.
    await page.locator('.analysis-tabs button[data-tab="moments"]').click();
    await page.waitForSelector('[data-testid="analysis-key-moment"]');
    const cards = await page.getByTestId('analysis-key-moment').count();
    check(cards > 0, 'key moments render for real engine data', String(cards));
    await page.getByTestId('analysis-key-moment').first().getByRole('button', { name: /Show .* on the board/ }).click();
    await page.waitForTimeout(160);
    check(await page.locator('.analysis-key-moment.is-selected').count() === 1, 'Show on board selects the key-moment card');
    check(await page.locator('.analysis-board .arrow-best').count() > 0, 'selecting a key moment shows the best-move arrow');
    await page.screenshot({ path: `screenshots/analysis-iter-${process.env.ITER || 1}/walkthrough-real-keymoment-1440x900.png`, animations: 'disabled' });
    await page.getByRole('button', { name: 'Yours', exact: true }).click();
    await page.waitForTimeout(120);
    const yourCards = await page.getByTestId('analysis-key-moment').count();
    check(yourCards > 0 && yourCards <= cards, 'Yours filter keeps only the reviewer\'s moments', `${yourCards}/${cards}`);
    await page.getByRole('button', { name: 'Both', exact: true }).click();
    const list = page.getByTestId('analysis-key-list');
    await list.focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(150);
    check(await page.locator('.analysis-key-moment.is-selected').count() === 1, 'Up/Down + Enter selects a key moment');
    await page.getByTestId('analysis-retry-all').click();
    await page.waitForSelector('[data-testid="game-report-practice"]');
    check((await page.getByTestId('game-report-practice').innerText()).includes('Mistake 1 of'), 'Retry all N starts the practice queue');
    await page.getByRole('button', { name: 'Exit practice' }).click();

    // Variation and return.
    await page.locator('.analysis-tabs button[data-tab="moves"]').click();
    await page.getByTestId('analysis-first').click();
    await page.waitForTimeout(200);
    const box = await page.locator('[data-testid="analysis-board"]').boundingBox();
    const square = (file, rank) => ({ x: box.x + (file - 0.5) * box.width / 8, y: box.y + (8.5 - rank) * box.height / 8 });
    await page.mouse.click(square(5, 2).x, square(5, 2).y);
    await page.mouse.click(square(5, 4).x, square(5, 4).y);
    await page.waitForSelector('[data-testid="analysis-variation"]');
    check(true, 'clicking a piece starts a variation');
    await page.getByRole('button', { name: 'Back to game line' }).click();
    await page.waitForSelector('[data-testid="analysis-variation"]', { state: 'detached' });
    check(true, 'Back to game line returns to the review');

    // Flip and return to Summary.
    await page.getByTestId('analysis-flip').click();
    await page.waitForTimeout(100);
    check((await page.getByTestId('analysis-player-w').boundingBox()).y < (await page.getByTestId('analysis-player-b').boundingBox()).y, 'flip puts my colour on top');
    await page.getByTestId('analysis-flip').click();
    await page.getByRole('button', { name: 'Summary' }).click();
    await page.waitForSelector('[data-testid="review-summary"]');
    check(await page.getByTestId('review-summary').isVisible(), 'back to Summary returns to the finished review');
    check(issues.length === 0, 'real-engine walkthrough has no console errors', issues.slice(0, 2).join(' | '));
  } finally {
    await context.close();
  }

  // Nasty cases. Each is opened through the real Summary -> Start Review path.
  const cases = [];
  const three = { ...real, records: real.records.slice(0, 3), summaries: {} };
  cases.push({ name: '3-ply', item: itemFor(three, { id: 99101 }) });
  cases.push({ name: '150-ply', item: itemFor(stressReview(), { id: 99102 }) });
  const longHeaders = { ...real.headers, White: 'TheLongestPossiblePlayerNameOnTheServer', Black: 'AnotherVeryLongOpponentNameHere', WhiteElo: undefined, BlackElo: undefined };
  cases.push({ name: 'long-names-no-rating', item: itemFor({ ...real, summaries: {} }, { id: 99103, headers: longHeaders }) });
  cases.push({ name: 'no-accuracy', item: itemFor({ ...real, summaries: {} }, { id: 99104 }) });
  const timeoutHeaders = { ...real.headers, Result: '0-1', Termination: 'Time forfeit' };
  cases.push({ name: 'time-forfeit', item: itemFor({ ...real, headers: timeoutHeaders }, { id: 99105, headers: timeoutHeaders }) });

  for (const testCase of cases) {
    console.log(`\n=== Nasty case: ${testCase.name} ===`);
    const started = Date.now();
    const opened = await openItem(browser, testCase.item, testCase.name === 'long-names-no-rating' ? { width: 390, height: 844 } : { width: 1440, height: 900 });
    try {
      const { page, issues: caseIssues } = opened;
      const state = await page.evaluate(() => {
        const board = document.querySelector('[data-testid="analysis-board"]')?.getBoundingClientRect();
        const scroller = document.scrollingElement;
        return {
          board: board && { top: board.top, bottom: board.bottom, width: board.width },
          overflowX: scroller.scrollWidth - scroller.clientWidth,
          title: document.querySelector('.analysis-title h1')?.textContent,
          rating: [...document.querySelectorAll('.analysis-player-rating')].map((node) => node.textContent),
          rows: document.querySelectorAll('[data-testid="analysis-move"]').length
        };
      });
      check(state.board && state.board.bottom <= 900 + 844, `${testCase.name}: board renders`, JSON.stringify(state.board));
      check(state.overflowX <= 0, `${testCase.name}: no horizontal overflow`, String(state.overflowX));
      check(state.title && state.title.length > 0, `${testCase.name}: header keeps both players`, state.title);
      if (testCase.name === 'long-names-no-rating') {
        check(state.rating.length === 0, `${testCase.name}: missing ratings are omitted`, JSON.stringify(state.rating));
        const clipped = await page.evaluate(() => {
          const title = document.querySelector('.analysis-title h1');
          return title.scrollWidth > title.clientWidth + 1;
        });
        check(clipped, `${testCase.name}: a very long matchup truncates instead of overflowing`);
      }
      if (testCase.name === '150-ply') {
        check(state.rows > 140, `${testCase.name}: the whole move list is available`, String(state.rows));
        await page.locator('.analysis-tabs button[data-tab="moments"]').click();
        check(await page.getByTestId('analysis-key-moment').count() > 0, `${testCase.name}: key moments render for a long game`);
        const retryAll = await page.getByTestId('analysis-retry-all').boundingBox();
        const panel = await page.getByTestId('analysis-panel').boundingBox();
        check(retryAll && panel && retryAll.y + retryAll.height <= panel.y + panel.height + 1 && retryAll.y >= panel.y, `${testCase.name}: Retry all stays visible below the key-moment list`, JSON.stringify({ retryAll, panel }));
      }
      await page.screenshot({ path: `screenshots/analysis-iter-${process.env.ITER || 1}/stress-${testCase.name}.png`, fullPage: true, animations: 'disabled' });
      note(`${testCase.name}: opened in ${Date.now() - started}ms`);
      check(caseIssues.length === 0, `${testCase.name}: no console errors`, caseIssues.slice(0, 2).join(' | '));
    } finally {
      await opened.context.close();
    }
  }
} finally {
  await browser.close();
}

console.log('\nWALKTHROUGH NOTES');
for (const item of notes) console.log(`- ${item}`);
if (failures.length) {
  console.log(`\nWALKTHROUGH FAILED (${failures.length})`);
  for (const failure of failures) console.log(`  - ${failure.label}${failure.detail ? ` — ${failure.detail}` : ''}`);
  process.exit(1);
}
console.log('\nWALKTHROUGH PASSED');
