#!/usr/bin/env node
// Captures every page that renders <Board> at 1440px and verifies the
// appearance control is reachable and never sits on a square with a piece.
//
//   PHASE=before|after BASE=http://127.0.0.1:5190 node scripts/audit-board-pages.mjs
//
// "before" is run against the committed tree (git stash), "after" against the
// working tree. Screenshots land in screenshots/review-audit/<phase>/.

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { Chess } from 'chess.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE || 'http://127.0.0.1:5190';
const PHASE = process.env.PHASE || 'after';
const ONLY = (process.env.ONLY || '').split(',').filter(Boolean);
const wanted = (label) => !ONLY.length || ONLY.includes(label);
const OUT = path.join(here, '..', 'screenshots', 'review-audit', PHASE);
mkdirSync(OUT, { recursive: true });

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const MOVES = [
  'e4','e5','Nf3','Nc6','Bc4','Bc5','b4','Bxb4','c3','Ba5','d4','exd4','O-O','d3','Qb3','Qf6',
  'e5','Qg6','Re1','Nge7','Ba3','b5','Qxb5','Rb8','Qa4','Bb6','Nbd2','Bb7','Ne4','Qf5'
];
const TYPES = { 4:'book',7:'brilliant',9:'inaccuracy',11:'mistake',13:'blunder',17:'best',20:'great',24:'miss',27:'excellent' };

function buildReview() {
  const chess = new Chess();
  const records = MOVES.map((san, index) => {
    const prevFen = chess.fen();
    const move = chess.move(san);
    const before = 20 + index * 11;
    const after = index === 13 ? -330 : before + 18;
    return {
      ply: index + 1, moveNumber: Math.floor(index / 2) + 1, color: move.color, san: move.san,
      uci: `${move.from}${move.to}${move.promotion || ''}`, prevFen, fen: chess.fen(),
      engineBefore: { rawCp: before, score: (before / 100).toFixed(2) },
      engineAfter: { rawCp: after, score: (after / 100).toFixed(2) },
      classification: { type: TYPES[index] || 'good', beforeCp: before, afterCp: after, bestMoveUci: index === 13 ? 'f1b5' : undefined }
    };
  });
  const pgnMoves = records.map((record) => `${record.color === 'w' ? `${record.moveNumber}. ` : ''}${record.san}`).join(' ');
  return {
    id: 1, sourceKey: 'board-audit-fixture', title: 'Morphy vs Duke of Brunswick', importSource: 'lichess', username: 'morphy',
    review: {
      headers: { White: 'Morphy', Black: 'Duke of Brunswick', WhiteElo: '2680', BlackElo: '2450', Result: '1-0' },
      pgn: `[Event "Paris Opera"]\n[White "Morphy"]\n[Black "Duke of Brunswick"]\n[Result "1-0"]\n\n${pgnMoves} 1-0`,
      records,
      summaries: { w: { accuracy: 84.2, gameRating: 1720 }, b: { accuracy: 78.6, gameRating: 1650 } },
      analysisSettings: { engine: 'Stockfish', depth: 18, threads: 1, hashMb: 256, recheckedMoves: 4, verificationDepth: 22 }
    }
  };
}

function positionFixture() {
  const chess = new Chess();
  const moves = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'd3', 'Nf6', 'O-O', 'd6'];
  const records = moves.map((san, index) => {
    const prevFen = chess.fen();
    const move = chess.move(san);
    return {
      ply: index + 1, moveNumber: Math.floor(index / 2) + 1, color: move.color, san: move.san,
      uci: `${move.from}${move.to}`, prevFen, fen: chess.fen(),
      engineBefore: { rawCp: 320, score: '3.20' }, engineAfter: { rawCp: 315, score: '3.15' },
      classification: { type: 'miss', beforeCp: 320, afterCp: 315, bestMoveUci: 'f1b5', bestMove: 'Bb5' }
    };
  });
  return { records, fen: records[5].prevFen };
}

const opening = (() => {
  const line = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'];
  const chess = new Chess();
  const moves = line.map((san, index) => {
    const fenBefore = chess.fen();
    const move = chess.move(san);
    return { move: move.san, uci: `${move.from}${move.to}`, color: move.color, fenBefore, explanation: index === 0 ? 'Claim the centre.' : 'Develop and fight for the centre.' };
  });
  return {
    id: 'audit-italian', name: 'Italian Game', variation: 'Main line', lichessStudyId: 'audit123',
    lichessStudyName: 'Audit study', lichessStudyOwner: 'tester', lichessStudyUrl: 'https://lichess.org/study/audit123',
    moves
  };
})();

const fixture = buildReview();
const position = positionFixture();
const poolPosition = {
  prevFen: position.fen, answerUci: 'f1b5', uci: 'd2d4', color: 'w', ply: 10, moveNumber: 6,
  san: 'd4', source: 'Audit position', sourceKey: 'audit-position', puzzleKey: 'audit-position',
  classification: { type: 'tactic', bestMove: 'Bb5', bestMoveUci: 'f1b5', winDrop: 0 }
};

const failures = [];
const results = [];
const check = (condition, label, detail = '') => {
  if (!condition) failures.push(`${label}${detail ? ` — ${detail}` : ''}`);
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
};

async function seed(page) {
  await page.addInitScript(({ library, pool, openingLine, start }) => {
    localStorage.clear();
    localStorage.setItem('openchesscoach.library', JSON.stringify(library));
    localStorage.setItem('openchesscoach.publicPuzzlePositions', JSON.stringify(pool));
    localStorage.setItem('openchesscoach.lichessOpenings', JSON.stringify([openingLine]));
    localStorage.setItem('openchesscoach.trainingProgress', JSON.stringify({ solved: {}, daily: {}, woodpeckerCycle: 1 }));
    localStorage.setItem('openchesscoach.openingProgress', JSON.stringify({}));
    localStorage.setItem('openchesscoach.startFen', start);
  }, { library: [fixture], pool: [poolPosition], openingLine: opening, start: START });
  await page.route('**/api/health', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, engine: { workers: 2 } }) }));
}

async function measure(page, label) {
  // The control can sit below the fold now that it is outside the board. Mark
  // the visible one, scroll it into view, then test hit-testing in the viewport.
  await page.evaluate(() => {
    document.querySelectorAll('[data-audit-gear]').forEach((node) => node.removeAttribute('data-audit-gear'));
    const gear = [...document.querySelectorAll('.board-appearance-trigger')].find((node) => {
      const style = getComputedStyle(node);
      return style.display !== 'none' && style.visibility !== 'hidden' && node.offsetParent !== null;
    });
    if (gear) {
      gear.setAttribute('data-audit-gear', 'true');
      gear.scrollIntoView({ block: 'center' });
    }
  });
  await page.waitForTimeout(150);
  const data = await page.evaluate(() => {
    const rect = (node) => {
      const box = node.getBoundingClientRect();
      return { x: box.x, y: box.y, right: box.right, bottom: box.bottom, width: box.width, height: box.height };
    };
    const gear = [...document.querySelectorAll('.board-appearance-trigger')].find((node) => {
      const style = getComputedStyle(node);
      return style.display !== 'none' && style.visibility !== 'hidden' && node.offsetParent !== null;
    });
    const board = gear?.closest('.board-wrap')?.querySelector('.board-grid') || document.querySelector('.board-grid');
    const gearBox = gear ? rect(gear) : null;
    const boardBox = board ? rect(board) : null;
    const pieceBoxes = [...document.querySelectorAll('.board-grid .square piece')].map((piece) => rect(piece.parentElement));
    const overlaps = gearBox ? pieceBoxes.filter((box) => gearBox.x < box.right && gearBox.right > box.x && gearBox.y < box.bottom && gearBox.bottom > box.y) : [];
    const center = gearBox ? document.elementFromPoint(gearBox.x + gearBox.width / 2, gearBox.y + gearBox.height / 2) : null;
    return {
      gear: gearBox, board: boardBox, pieces: pieceBoxes.length, overlaps: overlaps.length,
      reachable: Boolean(gear && center && (center === gear || gear.contains(center))),
      insideBoard: Boolean(gearBox && boardBox && gearBox.x < boardBox.right && gearBox.right > boardBox.x && gearBox.y < boardBox.bottom && gearBox.bottom > boardBox.y),
      bodyOverflow: document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth
    };
  });
  results.push({ page: label, ...data });
  check(Boolean(data.gear), `${label}: appearance control is present`);
  check(data.reachable, `${label}: appearance control is clickable`, JSON.stringify(data.gear));
  check(data.overlaps === 0, `${label}: control does not overlap a piece`, `${data.overlaps} of ${data.pieces} pieces`);
  check(data.bodyOverflow <= 0, `${label}: no horizontal overflow`, String(data.bodyOverflow));
  if (data.gear) {
    await page.locator('[data-audit-gear]').click();
    const popover = page.locator('.board-appearance-popover').first();
    check(await popover.isVisible(), `${label}: appearance popover opens`);
    await page.keyboard.press('Escape');
    await page.locator('[data-audit-gear]').evaluate((node) => node.removeAttribute('data-audit-gear'));
  }
  await page.screenshot({ path: path.join(OUT, `${label}.png`), fullPage: true });
}

const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  page.on('console', (message) => { if (message.type() === 'error') console.log('CONSOLE', message.text()); });
  page.on('pageerror', (error) => console.log('PAGEERROR', error.message));
  await seed(page);

  const simplePages = [
    ['dashboard', '/dashboard', '.dash-board .board-grid'],
    ['puzzles', '/puzzles', '.training-board .board-grid'],
    ['woodpecker', '/woodpecker', '.training-board .board-grid'],
    ['blunder-shield', '/shield', '.training-board .board-grid'],
    ['conversion-trainer', '/conversion', '.training-board .board-grid'],
    ['sparring', '/sparring', '.sparring-board .board-grid']
  ];
  for (const [label, route, selector] of simplePages) {
    if (!wanted(label)) continue;
    await page.goto(BASE + route, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector(selector);
    await page.waitForTimeout(250);
    await measure(page, label);
  }

  if (wanted('openings')) {
    await page.goto(BASE + '/openings', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: /Study this chapter/i }).first().click();
    await page.waitForSelector('.opening-study-board .board-grid');
    await page.waitForTimeout(250);
    await measure(page, 'openings');
  }

  if (wanted('review-draft')) {
    await page.goto(BASE + '/review', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.stage-board .board-grid');
    await page.waitForTimeout(250);
    await measure(page, 'review-draft');
  }

  if (!ONLY.length || ONLY.some((label) => label.startsWith('review-'))) {
    await page.goto(BASE + '/library', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Open', exact: true }).first().click();
    await page.waitForSelector('[data-testid="review-summary"]');
    await page.waitForTimeout(300);
    if (wanted('review-summary')) await measure(page, 'review-summary');
    if (wanted('review-workspace') || wanted('review-retry')) {
      await page.getByTestId('start-review').click();
      await page.waitForSelector('.review-workspace .stage-board .board-grid');
      await page.waitForTimeout(250);
      if (wanted('review-workspace')) await measure(page, 'review-workspace');
      if (wanted('review-retry')) {
        await page.getByRole('tab', { name: /Game report/i }).click();
        await page.getByRole('button', { name: /Retry blunders/i }).click();
        await page.waitForSelector('.practice-layout .board-grid');
        await page.waitForTimeout(250);
        await measure(page, 'review-retry');
      }
    }
  }

  writeFileSync(path.join(OUT, 'measurements.json'), JSON.stringify(results, null, 2));
  console.log(`\n${PHASE} screenshots: ${path.relative(process.cwd(), OUT)}`);
} finally {
  await browser.close();
}

if (failures.length) {
  console.log(`\nBOARD PAGE AUDIT FAILED (${failures.length})`);
  failures.forEach((failure) => console.log(`- ${failure}`));
  process.exit(1);
}
console.log('\nBOARD PAGE AUDIT PASSED');
