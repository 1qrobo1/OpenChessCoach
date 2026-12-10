#!/usr/bin/env node
// Focused verification for the Game Review summary polish.
//
// Uses a deterministic saved review (no engine or API needed) and checks the
// page at 1280, 1440 and 1920px. Two visual states are captured:
//   - offline: /api/health is aborted, so Start Review must be disabled;
//   - complete: /api/health reports a healthy engine and Start is enabled.
//
// Run against the normal Vite server:
//   BASE=http://127.0.0.1:5190 node scripts/check-review-polish.mjs

import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { Chess } from 'chess.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE || 'http://127.0.0.1:5190';
const OUT = path.join(here, '..', 'screenshots', 'review-polish');
mkdirSync(OUT, { recursive: true });

const MOVES = [
  'e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'b4', 'Bxb4', 'c3', 'Ba5',
  'd4', 'exd4', 'O-O', 'd3', 'Qb3', 'Qf6', 'e5', 'Qg6', 'Re1', 'Nge7',
  'Ba3', 'b5', 'Qxb5', 'Rb8', 'Qa4', 'Bb6', 'Nbd2', 'Bb7', 'Ne4', 'Qf5'
];
const TYPES = {
  4: 'book', 7: 'brilliant', 9: 'inaccuracy', 11: 'mistake',
  13: 'blunder', 17: 'best', 20: 'great', 24: 'miss', 27: 'excellent'
};
const EVALS = [
  20, 15, 30, 25, 45, 60, -80, -120, 40, 90, 75, 140, -220, -330,
  180, 240, 210, 380, 300, 520, 700, 650, 940, 310, 560, 820, 760,
  1080, 990, 1138
];

function buildReview() {
  const chess = new Chess();
  const records = MOVES.map((san, index) => {
    const prevFen = chess.fen();
    const move = chess.move(san);
    const fen = chess.fen();
    const type = TYPES[index] || (index % 2 ? 'good' : 'excellent');
    const cp = EVALS[index];
    const before = index ? EVALS[index - 1] : 18;
    return {
      ply: index + 1,
      moveNumber: Math.floor(index / 2) + 1,
      color: move.color,
      san: move.san,
      uci: `${move.from}${move.to}${move.promotion || ''}`,
      prevFen,
      fen,
      engineBefore: { rawCp: before, score: (before / 100).toFixed(2) },
      engineAfter: { rawCp: cp, score: (cp / 100).toFixed(2) },
      classification: {
        type,
        beforeCp: before,
        afterCp: cp,
        bestMoveUci: type === 'blunder' ? 'f1b5' : undefined
      }
    };
  });
  const pgnMoves = records.map((record, index) => `${record.color === 'w' ? `${record.moveNumber}. ` : ''}${record.san}`).join(' ');
  return {
    id: 1,
    sourceKey: 'review-polish-fixture',
    title: 'Morphy vs Duke of Brunswick',
    importSource: 'lichess',
    username: 'morphy',
    review: {
      headers: {
        White: 'Morphy', Black: 'Duke of Brunswick',
        WhiteElo: '2680', BlackElo: '2450', Result: '1-0'
      },
      pgn: `[Event "Paris Opera"]\n[White "Morphy"]\n[Black "Duke of Brunswick"]\n[Result "1-0"]\n\n${pgnMoves} 1-0`,
      records,
      summaries: {
        w: { accuracy: 84.2, gameRating: 1720 },
        b: { accuracy: 78.6, gameRating: 1650 }
      }
    }
  };
}

const failures = [];
const check = (condition, label, detail = '') => {
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!condition) failures.push(label);
};
const close = (a, b, tolerance = 1) => Math.abs(a - b) <= tolerance;
const serial = (value) => JSON.stringify(value);

async function openSummary(page) {
  await page.addInitScript((library) => {
    localStorage.clear();
    localStorage.setItem('openchesscoach.library', JSON.stringify(library));
  }, [buildReview()]);
  await page.goto(`${BASE}/library`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.library-row');
  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await page.waitForSelector('[data-testid="review-summary"]', { timeout: 15_000 });
  await page.waitForSelector('.review-summary-board .cm-chessboard');
  await page.waitForTimeout(350);
}

async function measure(page) {
  return page.evaluate(() => {
    const box = (selector) => {
      const node = document.querySelector(selector);
      if (!node) return null;
      const rect = node.getBoundingClientRect();
      return { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height };
    };
    const button = document.querySelector('[data-testid="start-review"]');
    let labelCenterDelta = null;
    if (button) {
      const buttonRect = button.getBoundingClientRect();
      const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
      const textNode = walker.nextNode();
      if (textNode) {
        const range = document.createRange();
        range.selectNodeContents(textNode);
        const textRect = range.getBoundingClientRect();
        labelCenterDelta = Math.abs((textRect.top + textRect.bottom) / 2 - (buttonRect.top + buttonRect.bottom) / 2);
      }
    }
    const gear = box('.review-board-toolbar .board-appearance-trigger');
    const board = box('.review-summary-board');
    const countCells = [...document.querySelectorAll('[data-testid="review-summary-counts"] .summary-count')];
    const colorParts = (value) => {
      const match = String(value).match(/rgba?\(([^)]+)\)/);
      return match ? match[1].split(',').slice(0, 3).map((part) => Number.parseFloat(part)) : null;
    };
    const luminance = (value) => {
      const parts = colorParts(value);
      if (!parts) return null;
      const linear = parts.map((raw) => {
        const channel = raw / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
    };
    const sideBackground = getComputedStyle(document.querySelector('.review-summary-side')).backgroundColor;
    const pageBackground = getComputedStyle(document.querySelector('.review-screen')).backgroundColor;
    const contrast = (selector, background, property = 'color') => {
      const node = document.querySelector(selector);
      if (!node) return { selector, ratio: null };
      const foreground = getComputedStyle(node)[property];
      const a = luminance(foreground);
      const b = luminance(background);
      if (a === null || b === null) return { selector, ratio: null, foreground };
      return { selector, ratio: Number(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toFixed(2)), foreground };
    };
    const contrastTargets = [
      contrast('.review-board-caption', pageBackground),
      contrast('.review-game-title > span:last-child', pageBackground),
      contrast('.review-summary-side .graph-note', sideBackground),
      contrast('.review-summary-player small', sideBackground),
      contrast('.summary-count-label', sideBackground),
      contrast('.summary-count.is-zero', sideBackground),
      contrast('.summary-game-rating-label', sideBackground),
      contrast('.review-engine-note', sideBackground),
      contrast('.eval-graph-axis-label', sideBackground, 'fill'),
      contrast('.eval-graph-tick-label', sideBackground, 'fill')
    ];
    return {
      title: box('.review-game-title'),
      container: box('.review-summary'),
      board,
      panel: box('.review-summary-side'),
      toolbar: box('.review-board-toolbar'),
      gear,
      caption: document.querySelector('[data-testid="review-board-caption"]')?.textContent || '',
      navCount: document.querySelectorAll('.review-board-nav .review-board-nav-button').length,
      gearOverlapsBoard: Boolean(gear && board && gear.left < board.right && gear.right > board.x && gear.top < board.bottom && gear.bottom > board.y),
      headers: [...document.querySelectorAll('[data-testid="summary-count-head"] [role="columnheader"]')].map((node) => node.textContent.trim()),
      zeroCells: countCells.filter((cell) => cell.classList.contains('is-zero')).length,
      errorCells: countCells.filter((cell) => cell.classList.contains('is-error')).length,
      gameRatingX: [...document.querySelectorAll('.summary-game-rating-value')].map((node) => node.getBoundingClientRect().x + node.getBoundingClientRect().width / 2),
      countX: [...document.querySelectorAll('.summary-count-row .summary-count-white')].slice(0, 1).map((node) => node.getBoundingClientRect().x + node.getBoundingClientRect().width / 2),
      contrastTargets,
      startDisabled: Boolean(button?.disabled),
      ariaDisabled: button?.getAttribute('aria-disabled'),
      offlineNote: document.querySelector('[data-testid="engine-offline-note"]')?.textContent || '',
      labelCenterDelta,
      buttonHeight: button?.getBoundingClientRect().height || 0,
      bodyScrollWidth: document.scrollingElement.scrollWidth,
      bodyClientWidth: document.scrollingElement.clientWidth
    };
  });
}

const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  const consoleErrors = [];
  page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  page.on('pageerror', (error) => consoleErrors.push(String(error)));
  await page.route('**/api/health', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ ok: false })
  }));

  await openSummary(page);
  check(await page.getByTestId('start-review').isDisabled(), 'offline Start Review is disabled');
  await page.waitForSelector('[data-testid="engine-offline-note"]');

  for (const viewport of [
    { name: '1280', width: 1280, height: 900 },
    { name: '1440', width: 1440, height: 900 },
    { name: '1920', width: 1920, height: 1080 }
  ]) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.waitForTimeout(250);
    const data = await measure(page);
    const contentWidth = data.container.width - 96;
    console.log(`\n=== offline ${viewport.name} ===`);
    console.log(serial(data));
    check(close(data.title.x, data.board.x), `${viewport.name}: title and board share a left edge`, `${data.title.x} / ${data.board.x}`);
    check(data.board.width / contentWidth >= 0.55 && data.board.width / contentWidth <= 0.60, `${viewport.name}: board is 55–60% of the content width`, `${(data.board.width / contentWidth * 100).toFixed(1)}%`);
    check(close(data.board.height, data.panel.height), `${viewport.name}: board and panel have equal heights`, `${data.board.height} / ${data.panel.height}`);
    check(!data.gearOverlapsBoard, `${viewport.name}: appearance gear does not overlap the board`, serial(data.gear));
    check(data.navCount === 5, `${viewport.name}: five board navigation buttons render`, String(data.navCount));
    check(data.caption.includes('Final position · 30 plies · 1-0'), `${viewport.name}: final-position caption renders`, data.caption);
    check(data.headers.length === 2 && data.headers[0].includes('Morphy') && data.headers[1].includes('Duke of Brunswick'), `${viewport.name}: table headers name both players`, data.headers.join(' | '));
    check(data.zeroCells > 0, `${viewport.name}: zero counts use the muted class`, String(data.zeroCells));
    check(data.errorCells > 0, `${viewport.name}: nonzero error counts use the coloured class`, String(data.errorCells));
    check(data.startDisabled && data.ariaDisabled === 'true', `${viewport.name}: offline Start has disabled semantics`);
    check(data.offlineNote.includes('Stockfish is offline'), `${viewport.name}: offline explanation is visible`, data.offlineNote);
    check(data.labelCenterDelta !== null && data.labelCenterDelta <= 1.5, `${viewport.name}: Start Review label is vertically centred`, String(data.labelCenterDelta));
    const lowContrast = data.contrastTargets.filter((entry) => !(entry.ratio >= 4.5));
    check(lowContrast.length === 0, `${viewport.name}: muted captions and graph axis labels are at least 4.5:1`, data.contrastTargets.map((entry) => `${entry.selector}=${entry.ratio}`).join(', '));
    check(Math.abs(data.gameRatingX[0] - data.countX[0]) <= 1.5, `${viewport.name}: Game Rating aligns to the count columns`, `${data.gameRatingX[0]} / ${data.countX[0]}`);
    check(data.bodyScrollWidth <= data.bodyClientWidth, `${viewport.name}: no horizontal overflow`, `${data.bodyScrollWidth}/${data.bodyClientWidth}`);
    await page.screenshot({ path: path.join(OUT, `offline-${viewport.name}.png`) });
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByTestId('summary-first').click();
  await page.waitForTimeout(150);
  check((await page.getByTestId('review-board-caption').innerText()).toLowerCase().startsWith('starting position'), 'first moves to the starting position');
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(150);
  check((await page.getByTestId('review-board-caption').innerText()).toLowerCase().startsWith('1. e4'), 'ArrowRight advances one ply');
  await page.keyboard.press('End');
  await page.waitForTimeout(150);
  check((await page.getByTestId('review-board-caption').innerText()).toLowerCase().startsWith('final position'), 'End returns to the final position');
  check((await page.locator('.eval-graph').getAttribute('aria-label') || '').includes('Biggest swing'), 'evaluation graph has a move-swing aria summary');
  check((await page.locator('.eval-graph-dot.is-swing').count()) >= 1, 'evaluation graph marks swing points');
  await page.locator('.eval-graph-dot.is-swing').first().focus();
  const tooltipText = await page.locator('.eval-graph-tooltip').innerText();
  check(await page.locator('.eval-graph-tooltip').isVisible(), 'focusing a swing point shows its tooltip');
  check(/Brilliant|Great|Best|Excellent|Good|Book|Inaccuracy|Mistake|Miss|Blunder/.test(tooltipText), 'swing tooltip names the classification', tooltipText.replace(/\n/g, ' | '));

  await page.setViewportSize({ width: 1099, height: 1000 });
  await page.waitForTimeout(250);
  const stacked = await page.evaluate(() => {
    const rect = (selector) => document.querySelector(selector).getBoundingClientRect();
    return {
      titleX: rect('.review-game-title').x,
      boardX: rect('.review-summary-board').x,
      boardBottom: rect('.review-summary-board').bottom,
      panelTop: rect('.review-summary-side').top,
      toolbarTop: rect('.review-board-toolbar').top,
      toolbarPosition: getComputedStyle(document.querySelector('.review-board-toolbar')).position
    };
  });
  check(Math.abs(stacked.titleX - stacked.boardX) <= 1, 'stacked layout keeps the title and board left edges aligned', `${stacked.titleX} / ${stacked.boardX}`);
  check(stacked.panelTop >= stacked.boardBottom, 'below 1100px the panel stacks below the board', `${stacked.panelTop} / ${stacked.boardBottom}`);
  check(stacked.toolbarPosition === 'static' && stacked.toolbarTop >= stacked.boardBottom, 'below 1100px the board toolbar returns to flow');

  await page.unroute('**/api/health');
  await page.route('**/api/health', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ ok: true, engine: { available: true, workers: 2, readyWorkers: 2, busyWorkers: 1, queueLength: 2 } })
  }));
  await openSummary(page);
  check(!(await page.getByTestId('start-review').isDisabled()), 'online Start Review is enabled');
  await page.waitForSelector('[data-testid="engine-busy-note"]');
  check((await page.getByTestId('engine-busy-note').innerText()).includes('2 requests queued'), 'busy engine shows the queue position', await page.getByTestId('engine-busy-note').innerText());
  await page.unroute('**/api/health');
  await page.route('**/api/health', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ ok: true, engine: { available: true, workers: 2, readyWorkers: 2, busyWorkers: 0, queueLength: 0 } })
  }));
  await openSummary(page);
  await page.waitForTimeout(300);
  for (const viewport of [
    { name: '1280', width: 1280, height: 900 },
    { name: '1440', width: 1440, height: 900 },
    { name: '1920', width: 1920, height: 1080 }
  ]) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(OUT, `complete-${viewport.name}.png`) });
  }

  const filteredErrors = consoleErrors.filter((text) => !/unrecognized in this browser/.test(text));
  check(filteredErrors.length === 0, 'no page or console errors', filteredErrors.join(' | ').slice(0, 300));
} finally {
  await browser.close();
}

console.log(`\nScreenshots: ${path.relative(process.cwd(), OUT)}`);
if (failures.length) {
  console.log(`\nREVIEW SUMMARY CHECK FAILED (${failures.length})`);
  process.exit(1);
}
console.log('\nREVIEW SUMMARY CHECK PASSED');
