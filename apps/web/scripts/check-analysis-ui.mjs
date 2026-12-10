#!/usr/bin/env node
// Analysis screen verification: geometry, contrast, labels, badges, keyboard,
// responsive overflow and reference screenshots. Iteration-folder screenshots
// are git-ignored; this script only measures, it never analyses images.
//
//   BASE=http://127.0.0.1:5190 ITER=1 node scripts/check-analysis-ui.mjs
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { analysisFixture } from '../test/summary-fixture.mjs';
import { seedGames } from '../test/game-review-fixtures.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE || 'http://127.0.0.1:5190';
const ITER = Number(process.env.ITER || 1);
const OUT = path.join(here, '..', 'screenshots', `analysis-iter-${ITER}`);
mkdirSync(OUT, { recursive: true });

const failures = [];
const check = (condition, label, detail = '') => {
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!condition) failures.push({ label, detail });
};

const viewports = [
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1920x1080', width: 1920, height: 1080 },
  { name: '1100x800', width: 1100, height: 800 },
  { name: '390x844', width: 390, height: 844 }
];

const ONLINE = { ok: true, engine: { available: true, workers: 2, readyWorkers: 1, busyWorkers: 0, queueLength: 0 } };
const OFFLINE = { ok: true, engine: { available: false, workers: 0, readyWorkers: 0, busyWorkers: 0, queueLength: 0, lastError: 'Stockfish binary was not found.', hint: 'Install Stockfish or set STOCKFISH_PATH, then reload.' } };

async function installRoutes(page, health = ONLINE) {
  await page.route('**/api/health', (route) => route.fulfill({ json: health }));
  await page.route('**/api/analyze', (route) => route.fulfill({ json: { score: '+0.3', rawCp: 30, bestMove: 'e4', bestMoveUci: 'e2e4', lines: [] } }));
  await page.route('https://api.chess.com/**', (route) => route.fulfill({ json: { games: [], archives: [] } }));
  await page.route('https://lichess.org/**', (route) => route.fulfill({ json: { username: 'stone_bishop', perfs: {}, playTime: { total: 0 } } }));
}

async function newPage(browser, viewport, { health = ONLINE, seed = 'library' } = {}) {
  const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  const issues = [];
  page.on('pageerror', (error) => issues.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (/The tag <.+?> is unrecognized in this browser\./.test(text)) return;
    issues.push(`console: ${text}`);
  });
  await installRoutes(page, health);
  if (seed === 'library') {
    await page.addInitScript((library) => {
      localStorage.clear();
      localStorage.setItem('openchesscoach.library', JSON.stringify(library));
    }, [analysisFixture()]);
    await page.goto(`${BASE}/library`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Open', exact: true }).first().click();
    await page.waitForSelector('[data-testid="review-summary"]');
  } else {
    await page.addInitScript((games) => {
      localStorage.clear();
      localStorage.setItem('openchesscoach.games', JSON.stringify(games));
      localStorage.setItem('openchesscoach.library', '[]');
    }, seedGames());
    await page.goto(`${BASE}/review`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="game-review-home"]');
    await page.waitForSelector('.gr-game-row', { state: 'attached' });
  }
  return { context, page, issues };
}

async function resetScroll(page) {
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    let node = document.querySelector('[data-testid="analysis-screen"]')?.parentElement;
    while (node) {
      if (node.scrollTop) node.scrollTop = 0;
      node = node.parentElement;
    }
    document.scrollingElement.scrollTop = 0;
  });
}

async function openAnalysis(page) {
  await page.getByTestId('start-review').click();
  await page.waitForSelector('[data-testid="analysis-screen"]');
  await page.waitForFunction(() => document.querySelector('.analysis-board svg.cm-chessboard'));
  await resetScroll(page);
  await page.waitForTimeout(350);
}

async function shot(page, viewport, name) {
  await resetScroll(page);
  await page.waitForTimeout(120);
  const fullPage = viewport.width <= 1100;
  await page.screenshot({ path: path.join(OUT, `analysis-${name}-${viewport.name}.png`), fullPage, animations: 'disabled' });
}

const measure = (page) => page.evaluate(() => {
  const rect = (selector) => {
    const node = typeof selector === 'string' ? document.querySelector(selector) : selector;
    if (!node) return null;
    const box = node.getBoundingClientRect();
    return { x: +box.x.toFixed(2), y: +box.y.toFixed(2), width: +box.width.toFixed(2), height: +box.height.toFixed(2), right: +box.right.toFixed(2), bottom: +box.bottom.toFixed(2) };
  };
  const parse = (value) => {
    const match = String(value).match(/rgba?\(([^)]+)\)/);
    if (!match) return null;
    const parts = match[1].split(',').map(Number);
    return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
  };
  const blend = (top, bottom) => ({
    r: top.r * top.a + bottom.r * (1 - top.a),
    g: top.g * top.a + bottom.g * (1 - top.a),
    b: top.b * top.a + bottom.b * (1 - top.a),
    a: 1
  });
  const background = (node) => {
    const layers = [];
    for (let cursor = node; cursor; cursor = cursor.parentElement) {
      const colour = parse(getComputedStyle(cursor).backgroundColor);
      if (colour && colour.a > 0) layers.push(colour);
      if (colour && colour.a >= 1) break;
    }
    const base = layers.length && layers[layers.length - 1].a >= 1 ? layers.pop() : { r: 255, g: 255, b: 255, a: 1 };
    return layers.reduceRight((acc, layer) => blend(layer, acc), base);
  };
  const luminance = ({ r, g, b }) => {
    const channel = (raw) => {
      const scaled = raw / 255;
      return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  };
  const contrast = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
  const visible = (node) => node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden';
  const board = document.querySelector('[data-testid="analysis-board"]');
  const evalBar = document.querySelector('[data-testid="analysis-eval-bar"]');
  const panel = document.querySelector('[data-testid="analysis-panel"]');
  const toolbar = document.querySelector('[data-testid="analysis-toolbar"]');
  const strips = [...document.querySelectorAll('.analysis-player')];
  const topStrip = document.querySelector('[data-testid="analysis-player-w"]');
  const bottomStrip = document.querySelector('[data-testid="analysis-player-b"]');
  const bottom = [...strips].find((node) => node.getBoundingClientRect().bottom === Math.max(...strips.map((item) => item.getBoundingClientRect().bottom)));
  const primary = [...document.querySelectorAll('button.primary')].filter(visible).map((node) => {
    const style = getComputedStyle(node);
    const ratio = contrast(parse(style.color), background(node));
    return { text: (node.getAttribute('aria-label') || node.textContent || '').trim(), ratio: +ratio.toFixed(2), disabled: node.disabled };
  });
  const coachButtons = [...document.querySelectorAll('.analysis-coach-actions button')].filter(visible).map((node) => {
    const style = getComputedStyle(node);
    return { text: node.textContent.trim(), ratio: +contrast(parse(style.color), background(node)).toFixed(2), disabled: node.disabled, bg: style.backgroundColor };
  });
  const lowContrastText = [...document.querySelectorAll('.analysis-screen *')].filter((node) => {
    if (!visible(node) || node.closest('.analysis-board') || node.closest('button') || node.closest('.quality-badge')) return false;
    if (![...node.childNodes].some((child) => child.nodeType === 3 && child.textContent.trim())) return false;
    if (parseFloat(getComputedStyle(node).fontSize) < 12) return false;
    return true;
  }).map((node) => {
    const style = getComputedStyle(node);
    return { text: node.textContent.trim().replace(/\s+/g, ' ').slice(0, 40), ratio: +contrast(parse(style.color), background(node)).toFixed(2) };
  }).filter((item) => item.ratio < 4.5);
  const buttons = [...document.querySelectorAll('button, a[href], [role="button"]')].filter(visible).map((node) => ({
    name: (node.getAttribute('aria-label') || node.innerText || '').trim().replace(/\s+/g, ' '),
    tag: node.tagName
  })).filter((item) => item.name);
  const duplicates = Object.entries(buttons.reduce((out, item) => { out[item.name] = (out[item.name] || 0) + 1; return out; }, {}))
    .filter(([, count]) => count > 1).map(([name, count]) => `${name} ×${count}`);
  const smallText = [...document.querySelectorAll('.analysis-screen *')].filter((node) => {
    if (!visible(node)) return false;
    if (node.closest('svg')) return false;
    if (![...node.childNodes].some((child) => child.nodeType === 3 && child.textContent.trim())) return false;
    const size = parseFloat(getComputedStyle(node).fontSize);
    return Number.isFinite(size) && size < 12;
  }).map((node) => `${node.tagName.toLowerCase()}.${String(node.className).split(' ')[0]} ${getComputedStyle(node).fontSize} "${node.textContent.trim().slice(0, 30)}"`);
  const badges = [...document.querySelectorAll('.analysis-screen .quality-badge')].filter(visible).map((node) => ({
    label: node.getAttribute('aria-label') || '',
    type: [...node.classList].find((name) => ['brilliant', 'great', 'only-move', 'inaccuracy', 'mistake', 'miss', 'blunder', 'best', 'excellent', 'good', 'book'].includes(name)) || ''
  }));
  const scrollParentOf = (node) => {
    for (let cursor = node?.parentElement; cursor; cursor = cursor.parentElement) {
      const style = getComputedStyle(cursor);
      if (/(auto|scroll)/.test(style.overflowY) && cursor.scrollHeight > cursor.clientHeight + 1) return cursor;
    }
    return null;
  };
  const boardScroller = scrollParentOf(board);
  const boardTabStops = [...board.querySelectorAll('button, a[href], input, select, textarea, [tabindex]')]
    .filter((node) => visible(node) && node.tabIndex >= 0 && node !== board)
    .map((node) => `${node.tagName.toLowerCase()}${node.getAttribute('class') ? `.${String(node.getAttribute('class')).split(' ')[0]}` : ''}`);
  const scroller = document.scrollingElement;
  return {
    board: rect(board),
    evalBar: rect(evalBar),
    panel: rect(panel),
    toolbar: rect(toolbar),
    strips: strips.map((node) => rect(node)),
    topStrip: rect('[data-testid="analysis-player-w"]'),
    bottomStrip: rect('[data-testid="analysis-player-b"]'),
    bottomColor: bottom?.getAttribute('data-testid') || '',
    bottomIsYou: bottom?.getAttribute('data-you') === 'true',
    primary,
    coachButtons,
    lowContrastText,
    duplicates,
    smallText,
    badges,
    boardTabStops,
    viewport: { width: innerWidth, height: innerHeight },
    scroll: { width: scroller.scrollWidth, height: scroller.scrollHeight, clientWidth: scroller.clientWidth, clientHeight: scroller.clientHeight, y: scrollY },
    scrollParent: { top: boardScroller?.scrollTop || 0, left: boardScroller?.scrollLeft || 0 },
    header: rect('.analysis-header'),
    activeMove: document.querySelector('.analysis-move.is-active')?.getAttribute('data-ply') || null,
    tabs: [...document.querySelectorAll('.analysis-tabs button')].map((node) => ({ text: node.innerText.trim(), selected: node.getAttribute('aria-selected'), top: node.getBoundingClientRect().top }))
  };
});

async function checkViewport(browser, viewport) {
  console.log(`\n=== ${viewport.name}: Analysis ===`);
  const { context, page, issues } = await newPage(browser, viewport);
  try {
    await openAnalysis(page);
    const initial = await measure(page);
    await shot(page, viewport, 'move0');

    // Geometry contract.
    check(initial.board && initial.toolbar && initial.toolbar.bottom <= viewport.height + 0.5 && initial.board.bottom <= viewport.height + 0.5,
      `${viewport.name}: board and toolbar fully visible without scrolling`,
      JSON.stringify({ board: initial.board && initial.board.bottom, toolbar: initial.toolbar && initial.toolbar.bottom, viewport: viewport.height }));
    check(initial.board && initial.evalBar && Math.abs(initial.evalBar.height - initial.board.height) <= 1,
      `${viewport.name}: eval bar matches the board height`,
      `${initial.evalBar?.height} vs ${initial.board?.height}`);
    check(initial.board && initial.evalBar && Math.abs(initial.evalBar.right - initial.board.x) <= 12,
      `${viewport.name}: eval bar sits within 12px of the board`,
      `${initial.evalBar?.right} → ${initial.board?.x}`);
    const strip = initial.strips[0];
    check(initial.board && strip && Math.abs(strip.width - initial.board.width) <= 1,
      `${viewport.name}: player strips match the board width`,
      `${strip?.width} vs ${initial.board?.width}`);
    check(initial.strips.length === 2 && initial.strips.every((item) => item && initial.board && (Math.abs(item.bottom - initial.board.y) <= 12 || Math.abs(item.y - initial.board.bottom) <= 12)),
      `${viewport.name}: player strips sit within 12px above and below the board`,
      JSON.stringify(initial.strips.map((item) => item && [item.y, item.bottom])));
    if (viewport.width > 1100) {
      check(initial.panel && initial.board && Math.abs(initial.panel.y - initial.board.y) <= 2,
        `${viewport.name}: panel top aligns with the board top`,
        `${initial.panel?.y} vs ${initial.board?.y}`);
      check(initial.panel && initial.board && initial.panel.x - initial.board.right <= 64,
        `${viewport.name}: the panel sits beside the board, not across the page`,
        `${initial.board?.right} → ${initial.panel?.x}`);
    }
    check(initial.bottomColor === 'analysis-player-w' && initial.bottomIsYou,
      `${viewport.name}: my colour is at the bottom`, `${initial.bottomColor} you=${initial.bottomIsYou}`);
    check(initial.primary.length === 1 && initial.primary[0].ratio >= 4.5,
      `${viewport.name}: exactly one primary button at ≥4.5:1`,
      JSON.stringify(initial.primary));
    check(initial.duplicates.length === 0, `${viewport.name}: no duplicate control labels`, initial.duplicates.join(', '));
    check(initial.smallText.length === 0, `${viewport.name}: all text is at least 12px`, initial.smallText.slice(0, 6).join('; '));
    check(initial.badges.length > 0 && initial.badges.every((badge) => badge.label && badge.type && badge.type !== 'good' && badge.type !== 'excellent' && badge.type !== 'book' && badge.type !== 'best'),
      `${viewport.name}: every badge is notable and has an accessible name`,
      JSON.stringify(initial.badges.slice(0, 4)));
    check(initial.boardTabStops.length === 0, `${viewport.name}: board has one tab stop (its wrapper)`, initial.boardTabStops.join(', '));
    check(initial.scroll.width <= initial.viewport.width + 1, `${viewport.name}: no horizontal overflow`, `${initial.scroll.width} > ${initial.viewport.width}`);

    // Board stability across tabs.
    const beforeSwitch = initial.board;
    await page.getByRole('tab', { name: /Key moments/ }).click();
    await page.waitForTimeout(180);
    const moments = await measure(page);
    check(moments.board && ['x', 'width', 'height'].every((key) => Math.abs(moments.board[key] - beforeSwitch[key]) <= 0.5)
      && Math.abs((moments.board.y + moments.scrollParent.top + moments.scroll.y) - (beforeSwitch.y + initial.scrollParent.top + initial.scroll.y)) <= 0.5
      && Math.abs((moments.board.x + moments.scrollParent.left) - (beforeSwitch.x + initial.scrollParent.left)) <= 0.5,
      `${viewport.name}: board does not move or resize when switching tabs`, JSON.stringify({ before: [beforeSwitch.x + initial.scrollParent.left, beforeSwitch.y + initial.scrollParent.top + initial.scroll.y, beforeSwitch.width, beforeSwitch.height], after: moments.board && [moments.board.x + moments.scrollParent.left, moments.board.y + moments.scrollParent.top + moments.scroll.y, moments.board.width, moments.board.height] }));
    check(moments.primary.length === 1 && moments.primary[0].ratio >= 4.5,
      `${viewport.name}: Key moments has exactly one primary button at ≥4.5:1`, JSON.stringify(moments.primary));
    const momentCards = await page.locator('[data-testid="analysis-key-moment"]').count();
    check(momentCards > 0, `${viewport.name}: key moments render cards`, String(momentCards));
    const lossBars = await page.getByTestId('analysis-key-list').getAttribute('data-loss-bar-widths');
    check(lossBars && lossBars.split(',').some((value) => Number(value) > 0), `${viewport.name}: key-moment loss bars use real win-drop data`, lossBars);
    const barColours = await page.evaluate(() => [...document.querySelectorAll('.analysis-key-loss')].map((node) => ({
      type: [...node.classList].find((name) => ['inaccuracy', 'mistake', 'miss', 'blunder'].includes(name)),
      colour: getComputedStyle(node.firstElementChild).backgroundColor
    })));
    check(barColours.every((bar) => bar.colour && bar.type)
      && new Set(barColours.map((bar) => bar.colour)).size > 1,
    `${viewport.name}: loss bars use the severity colour`, JSON.stringify(barColours));
    const tabsText = await page.locator('.analysis-tabs button[data-tab="moments"]').innerText();
    check(/Key moments\s*·\s*\d+/.test(tabsText.replace(/\s+/g, ' ')), `${viewport.name}: key-moments tab includes its count`, tabsText.replace(/\s+/g, ' '));
    await shot(page, viewport, 'keymoments');

    // Roving focus in the key-moment list: one tab stop, Up/Down + Enter.
    const listStops = await page.evaluate(() => {
      const list = document.querySelector('[data-testid="analysis-key-list"]');
      return [...list.querySelectorAll('button, a[href], [tabindex]')].filter((node) => node.tabIndex >= 0 && node !== list).length;
    });
    check(listStops === 0, `${viewport.name}: key-moment list is one tab stop`, String(listStops));
    await page.locator('[data-testid="analysis-key-list"]').focus();
    await page.keyboard.press('ArrowDown');
    const focusPly = await page.evaluate(() => document.querySelector('.analysis-key-moment.is-focused')?.getAttribute('data-ply'));
    await page.keyboard.press('Enter');
    await page.waitForTimeout(160);
    const selectedPly = await page.evaluate(() => document.querySelector('.analysis-key-moment.is-selected')?.getAttribute('data-ply'));
    const arrowCount = await page.locator('.analysis-board .arrow-best').count();
    check(focusPly && selectedPly === focusPly, `${viewport.name}: Down + Enter selects the focused card`, `${focusPly} / ${selectedPly}`);
    check(arrowCount > 0, `${viewport.name}: selecting a key moment shows the best-move arrow`, String(arrowCount));
    if (viewport.width > 1100) {
      const note = await page.evaluate(() => {
        const node = document.querySelector('[data-testid="analysis-best-note"]');
        if (!node) return null;
        const box = node.getBoundingClientRect();
        return { top: box.top, bottom: box.bottom };
      });
      check(note && note.top >= 0 && note.bottom <= viewport.height + 0.5, `${viewport.name}: the best-move note stays on screen`, JSON.stringify(note));
    }
    if (viewport.width <= 420) {
      const sticky = await page.evaluate(() => getComputedStyle(document.querySelector('.analysis-tabs')).position);
      check(sticky === 'sticky', `${viewport.name}: tabs are a sticky segmented control`, sticky);
      await page.locator('.analysis-tabs button[data-tab="moves"]').click();
      await page.waitForTimeout(120);
      await page.evaluate(() => {
        const tabs = document.querySelector('.analysis-tabs');
        window.scrollTo(0, tabs.getBoundingClientRect().top + window.scrollY - 220);
      });
      await page.waitForTimeout(120);
      const stuckTop = await page.evaluate(() => document.querySelector('.analysis-tabs').getBoundingClientRect().top);
      check(stuckTop >= 59 && stuckTop <= 61, `${viewport.name}: sticky tabs stay below the fixed header`, String(stuckTop));
      await resetScroll(page);
    }

    // Keyboard stepping from the board (the Moves tab must be visible again
    // after the Key moments checks).
    await page.getByRole('tab', { name: 'Moves', exact: true }).click();
    await page.getByTestId('analysis-board').scrollIntoViewIfNeeded();
    await page.getByTestId('analysis-board').focus();
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(120);
    const stepOne = await page.evaluate(() => document.querySelector('.analysis-move.is-active')?.getAttribute('data-ply'));
    await page.keyboard.press('End');
    await page.waitForTimeout(120);
    const stepEnd = await page.evaluate(() => document.querySelector('.analysis-move.is-active')?.getAttribute('data-ply'));
    check(stepOne === '0' && stepEnd === String(52 - 1), `${viewport.name}: board arrow keys and Home/End step the review`, `${stepOne} / ${stepEnd}`);

    // Summary → mistake on the board in at most 3 interactions.
    await page.getByTestId('analysis-summary-link').click();
    await page.waitForSelector('[data-testid="review-summary"]');
    await page.getByTestId('start-review').click();
    await page.waitForSelector('[data-testid="analysis-screen"]');
    await page.locator('.analysis-move[data-ply="23"]').click();
    await page.waitForTimeout(180);
    const coachContrast = initial.coachButtons || [];
    check(coachContrast.length > 0 && coachContrast.every((button) => button.ratio >= 4.5),
      `${viewport.name}: every coach action meets 4.5:1, including disabled ones`, JSON.stringify(coachContrast));
    check(initial.lowContrastText.length === 0,
      `${viewport.name}: every text run meets 4.5:1`, JSON.stringify(initial.lowContrastText.slice(0, 6)));
    const mistakeActive = await page.evaluate(() => document.querySelector('.analysis-move.is-active')?.getAttribute('data-ply'));
    const marked = await page.locator('.analysis-board .marker-last-move').count();
    const coachBox = await page.evaluate(() => {
      const coach = document.querySelector('.analysis-coach')?.getBoundingClientRect();
      const panel = document.querySelector('[data-testid="analysis-panel"]')?.getBoundingClientRect();
      return coach && panel ? { top: coach.top, bottom: coach.bottom, panelTop: panel.top, panelBottom: panel.bottom } : null;
    });
    check(mistakeActive === '23' && marked >= 2, `${viewport.name}: Summary to a mistake on the board takes 2 interactions`, `${mistakeActive}, markers=${marked}`);
    check(coachBox && coachBox.top >= coachBox.panelTop - 1 && coachBox.bottom <= coachBox.panelBottom + 1,
      `${viewport.name}: the coach card stays visible after selecting a move`, JSON.stringify(coachBox));
    await shot(page, viewport, 'mistake');

    // Retry one position reuses the practice flow, and Exit returns to Moves.
    await page.getByTestId('analysis-retry-move').click();
    await page.waitForSelector('[data-testid="game-report-practice"]');
    const practiceText = await page.getByTestId('game-report-practice').innerText();
    check(practiceText.includes('Find a better move') && /You played Ng8/.test(practiceText), `${viewport.name}: Retry this move opens the practice for that position`, practiceText.replace(/\s+/g, ' ').slice(0, 70));
    await page.getByRole('button', { name: 'Exit practice' }).click();
    await page.waitForSelector('[data-testid="analysis-coach"]');

    // Flip, then restore the reviewer's orientation.
    await page.getByTestId('analysis-flip').click();
    await page.waitForTimeout(120);
    const flipped = await page.evaluate(() => [...document.querySelectorAll('.analysis-player')]
      .map((el) => ({ id: el.getAttribute('data-testid'), you: el.classList.contains('is-you'), top: el.getBoundingClientRect().top }))
      .sort((a, b) => a.top - b.top));
    check(flipped[0]?.id === 'analysis-player-w' && flipped[0]?.you && flipped[1]?.id === 'analysis-player-b',
      `${viewport.name}: flip puts the reviewer's colour at the top and Black at the bottom`, JSON.stringify(flipped));
    await page.getByTestId('analysis-flip').click();
    await page.waitForTimeout(100);

    // Off-main-line variation and return.
    await page.getByTestId('analysis-first').click();
    await page.waitForTimeout(220);
    await page.getByTestId('analysis-board').scrollIntoViewIfNeeded();
    const box = await page.locator('[data-testid="analysis-board"]').boundingBox();
    const square = (file, rank) => ({ x: box.x + (file - 0.5) * box.width / 8, y: box.y + (8.5 - rank) * box.height / 8 });
    const from = square(5, 2);
    const to = square(5, 4);
    await page.mouse.click(from.x, from.y);
    await page.mouse.click(to.x, to.y);
    await page.waitForSelector('[data-testid="analysis-variation"]', { timeout: 5000 });
    const variation = await page.getByTestId('analysis-variation').innerText();
    check(/Variation/.test(variation), `${viewport.name}: clicking pieces starts a variation`, variation.replace(/\s+/g, ' ').slice(0, 80));
    await shot(page, viewport, 'variation');
    await page.getByTestId('analysis-back-to-line').click();
    await page.waitForFunction(() => !document.querySelector('[data-testid="analysis-variation"]'));

    await page.getByRole('tab', { name: 'Moves' }).click();
    await page.waitForTimeout(120);
    check(issues.length === 0, `${viewport.name}: no console or page errors`, issues.slice(0, 3).join(' | '));
  } finally {
    await context.close();
  }
}

async function captureUnavailable(browser, viewport) {
  console.log(`\n=== ${viewport.name}: engine unavailable ===`);
  const { context, page, issues } = await newPage(browser, viewport, { health: OFFLINE });
  try {
    const disabled = await page.getByTestId('start-review').isDisabled();
    check(disabled, `${viewport.name}: Start Review explains the engine is offline`);
    await page.locator('[data-testid="summary-key-moment"]').first().click();
    await page.waitForSelector('[data-testid="analysis-screen"]');
    await page.waitForTimeout(300);
    await shot(page, viewport, 'engine-unavailable');
    check(issues.length === 0, `${viewport.name}: engine-offline analysis has no console errors`, issues.slice(0, 2).join(' | '));
  } finally {
    await context.close();
  }
}

async function captureLoading(browser, viewport) {
  console.log(`\n=== ${viewport.name}: loading ===`);
  const { context, page, issues } = await newPage(browser, viewport, { seed: 'home' });
  try {
    await page.route('**/api/review', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 4000));
      await route.fulfill({ json: { headers: {}, records: [], summaries: {} } });
    });
    await page.getByRole('button', { name: 'Review game', exact: true }).click();
    await page.waitForSelector('[data-testid="review-launching"]');
    await page.waitForTimeout(300);
    await shot(page, viewport, 'loading');
    check(issues.length === 0, `${viewport.name}: launching screen has no console errors`, issues.slice(0, 2).join(' | '));
  } finally {
    await context.close();
  }
}

const browser = await chromium.launch();
try {
  for (const viewport of viewports) await checkViewport(browser, viewport);
  for (const viewport of viewports) {
    await captureUnavailable(browser, viewport);
    await captureLoading(browser, viewport);
  }
} finally {
  await browser.close();
}

console.log(`\nscreenshots: ${path.relative(process.cwd(), OUT)}`);
if (failures.length) {
  console.log(`\nANALYSIS CHECK FAILED (${failures.length}):`);
  for (const failure of failures) console.log(`  - ${failure.label}${failure.detail ? ` — ${failure.detail}` : ''}`);
  process.exit(1);
}
console.log('\nANALYSIS CHECK PASSED');
