#!/usr/bin/env node
// Review stress and interaction checks. Covers long games, draw/resignation,
// unrated players, very long names, short games, graph ticks, table alignment,
// scoped keyboard shortcuts, and the motion/focus contract.
//
//   BASE=http://127.0.0.1:5190 node scripts/check-review-regressions.mjs

import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { Chess } from 'chess.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE || 'http://127.0.0.1:5190';
const OUT = path.join(here, '..', 'screenshots', 'review-stress');
mkdirSync(OUT, { recursive: true });

// Vite's dev CSS injection is not reliable through document.styleSheets, so the
// hover contract is checked against the source: every board/move/graph :hover
// selector must live inside the pointer-fine media block.
function hoverMediaEvidence() {
  const source = ['styles.css', 'review.css']
    .map((file) => readFileSync(path.join(here, '..', 'src', file), 'utf8'))
    .join('\n');
  const blocks = [];
  const mediaStart = /@media\s*\(hover:\s*hover\)\s*and\s*\(pointer:\s*fine\)\s*\{/g;
  let match;
  while ((match = mediaStart.exec(source))) {
    let depth = 1;
    let cursor = mediaStart.lastIndex;
    while (cursor < source.length && depth) {
      if (source[cursor] === '{') depth += 1;
      else if (source[cursor] === '}') depth -= 1;
      cursor += 1;
    }
    blocks.push({ start: match.index, end: cursor, content: source.slice(mediaStart.lastIndex, cursor - 1) });
    mediaStart.lastIndex = cursor;
  }
  let outside = '';
  let cursor = 0;
  for (const block of blocks) { outside += source.slice(cursor, block.start); cursor = block.end; }
  outside += source.slice(cursor);
  return { gated: blocks.map((block) => block.content).join('\n'), outside, blocks: blocks.length };
}

const failures = [];
const check = (condition, label, detail = '') => {
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!condition) failures.push(label);
};

const LONG_NAME = 'Alexandria-Cassandra Montgomery-Worthington the Third of the Northern Reaches';
const NO_ELO = Symbol('no elo');

function sequenceFor(plies) {
  if (plies <= 6) return ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'].slice(0, plies);
  const moves = [];
  while (moves.length < plies) moves.push('Nf3', 'Nf6', 'Ng1', 'Ng8');
  return moves.slice(0, plies);
}

function makeReview({ id, plies, result, white, black, whiteElo = NO_ELO, blackElo = NO_ELO }) {
  const chess = new Chess();
  const records = sequenceFor(plies).map((san, index) => {
    const prevFen = chess.fen();
    const move = chess.move(san);
    const before = 20 + (index % 11) * 18;
    const after = index === 9 ? -280 : before + (index % 3 === 0 ? -35 : 22);
    const type = index === 9 ? 'blunder' : index % 7 === 0 ? 'inaccuracy' : index % 5 === 0 ? 'great' : 'good';
    return {
      ply: index + 1, moveNumber: Math.floor(index / 2) + 1, color: move.color, san: move.san,
      uci: `${move.from}${move.to}${move.promotion || ''}`, prevFen, fen: chess.fen(),
      engineBefore: { rawCp: before, score: (before / 100).toFixed(2) },
      engineAfter: { rawCp: after, score: (after / 100).toFixed(2) },
      classification: { type, beforeCp: before, afterCp: after, bestMoveUci: index === 9 ? 'f1b5' : undefined }
    };
  });
  const pgnMoves = records.map((record) => `${record.color === 'w' ? `${record.moveNumber}. ` : ''}${record.san}`).join(' ');
  const headers = { White: white, Black: black, Result: result };
  if (whiteElo !== NO_ELO) headers.WhiteElo = whiteElo;
  if (blackElo !== NO_ELO) headers.BlackElo = blackElo;
  return {
    id, sourceKey: `stress-${id}`, title: `${white} vs ${black}`,
    review: {
      headers,
      pgn: `[Event "Stress audit"]\n[White "${white}"]\n[Black "${black}"]\n[Result "${result}"]\n\n${pgnMoves} ${result}`,
      records,
      summaries: { w: { accuracy: 81.4, gameRating: 1680 }, b: { accuracy: 74.2, gameRating: 1590 } },
      analysisSettings: { engine: 'Stockfish', depth: 14, threads: 1, hashMb: 256, recheckedMoves: 3, verificationDepth: 18 }
    }
  };
}

const fixtures = [
  { label: 'long-draw-long-names-no-elo', item: makeReview({ id: 1, plies: 112, result: '1/2-1/2', white: LONG_NAME, black: 'Bartholomew Maximilian Featherstonehaugh' }) },
  { label: 'hundred-plies', item: makeReview({ id: 4, plies: 100, result: '1-0', white: 'Century', black: 'Fixture', whiteElo: 2200, blackElo: 2180 }) },
  { label: 'resignation', item: makeReview({ id: 2, plies: 30, result: '0-1', white: 'Anderssen', black: 'Kieseritzky', whiteElo: 2610, blackElo: 2590 }) },
  { label: 'short-game', item: makeReview({ id: 3, plies: 10, result: '1-0', white: 'Short', black: 'Game', whiteElo: 2500, blackElo: 2400 }) }
];

async function openSummary(browser, item) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  await page.route('**/api/health', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, engine: { available: true, workers: 2, readyWorkers: 2, busyWorkers: 0, queueLength: 0 } }) }));
  await page.addInitScript((library) => {
    localStorage.clear();
    localStorage.setItem('openchesscoach.library', JSON.stringify(library));
  }, [item]);
  await page.goto(`${BASE}/library`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Open', exact: true }).first().click();
  await page.waitForSelector('[data-testid="review-summary"]');
  await page.waitForTimeout(300);
  return { context, page };
}

const browser = await chromium.launch();
let motionPage;
let motionContext;
try {
  for (const { label, item } of fixtures) {
    const { context, page } = await openSummary(browser, item);
    const data = await page.evaluate(() => {
      const rect = (node) => {
        const box = node.getBoundingClientRect();
        return { x: box.x, y: box.y, right: box.right, bottom: box.bottom, width: box.width, height: box.height };
      };
      const title = document.querySelector('.review-game-title');
      const actions = document.querySelector('.review-header-actions');
      const titleBox = title ? rect(title) : null;
      const actionsBox = actions ? rect(actions) : null;
      const graph = document.querySelector('.review-summary-side .eval-graph');
      const graphBox = graph ? rect(graph) : null;
      const ticks = [...document.querySelectorAll('.review-summary-side .eval-graph-tick-label')]
        .filter((node) => node.getClientRects().length > 0)
        .map((node) => ({ text: node.textContent, ...rect(node), fontSize: getComputedStyle(node).fontSize, fill: getComputedStyle(node).fill }));
      const tickOverlaps = ticks.flatMap((tick, index) => ticks.slice(index + 1).filter((other) => tick.x < other.right && tick.right > other.x).map(() => tick.text));
      const parseRgb = (value) => {
        const match = String(value).match(/rgba?\(([^)]+)\)/);
        if (!match) return null;
        return match[1].split(',').slice(0, 3).map(Number);
      };
      const luminance = (rgb) => {
        const channels = rgb.map((value) => {
          const channel = value / 255;
          return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
      };
      const panel = document.querySelector('.review-summary-side .eval-panel');
      let background = panel ? getComputedStyle(panel).backgroundColor : '';
      let backgroundNode = panel;
      while (backgroundNode && /rgba\([^)]*, 0\)/.test(background)) {
        backgroundNode = backgroundNode.parentElement;
        background = backgroundNode ? getComputedStyle(backgroundNode).backgroundColor : '';
      }
      const backgroundRgb = parseRgb(background);
      const tickContrast = backgroundRgb ? ticks.map((tick) => {
        const fillRgb = parseRgb(tick.fill);
        if (!fillRgb) return 0;
        const a = luminance(fillRgb); const b = luminance(backgroundRgb);
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      }) : [];
      const rows = [...document.querySelectorAll('.review-summary-side .summary-count-row')].map((row) => {
        const cells = [...row.querySelectorAll('.summary-count, .summary-count-label')].map(rect);
        return { label: row.querySelector('.summary-count-label')?.textContent || '', cells };
      });
      const badRows = rows.filter(({ cells }) => cells.some((cell, index) => index && cell.x < cells[index - 1].right - 0.5));
      const countRow = document.querySelector('.summary-count-row');
      const countX = countRow ? [...countRow.querySelectorAll('.summary-count')].map((node) => rect(node).x + rect(node).width / 2) : [];
      const gameRatingX = [...document.querySelectorAll('.summary-game-rating-value')].map((node) => rect(node).x + rect(node).width / 2);
      const playerNames = [...document.querySelectorAll('.review-summary-player strong')].map((node) => ({ text: node.textContent, overflow: node.scrollWidth > node.clientWidth + 1, ellipsis: getComputedStyle(node).textOverflow === 'ellipsis', box: rect(node), row: rect(node.closest('.review-summary-player')) }));
      const headerNames = [...document.querySelectorAll('.summary-count-player-name')].map((node) => ({ text: node.textContent, overflow: node.scrollWidth > node.clientWidth + 1, ellipsis: getComputedStyle(node).textOverflow === 'ellipsis', box: rect(node), row: rect(node.closest('.summary-count-player')) }));
      return {
        titleText: title?.innerText || '', titleBox, actionsBox,
        titleOverflow: title ? title.scrollWidth > title.clientWidth + 1 : false,
        titleActionsOverlap: Boolean(titleBox && actionsBox && titleBox.x < actionsBox.right && titleBox.right > actionsBox.x && titleBox.y < actionsBox.bottom && titleBox.bottom > actionsBox.y),
        graphBox, ticks, tickOverlaps, tickContrast, badRows, countX, gameRatingX, playerNames, headerNames,
        bodyOverflow: document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth
      };
    });
    console.log(`\n=== ${label} ===`);
    check(data.titleText.includes(item.review.headers.White), `${label}: title includes the player name`, data.titleText.replace(/\n/g, ' | '));
    check(!data.titleOverflow, `${label}: title text does not overflow`, String(data.titleOverflow));
    check(!data.titleActionsOverlap, `${label}: title does not overlap header actions`);
    check(data.bodyOverflow <= 0, `${label}: no horizontal page overflow`, String(data.bodyOverflow));
    check(data.ticks.length > 0, `${label}: graph move-number ticks are visible`, String(data.ticks.length));
    check(data.ticks.length <= 7, `${label}: graph shows at most seven visible ticks`, String(data.ticks.length));
    check(data.ticks.every((tick) => parseFloat(tick.fontSize) >= 12), `${label}: graph tick labels are at least 12px`, data.ticks.map((tick) => tick.fontSize).join(', '));
    check(data.tickContrast.length === data.ticks.length && data.tickContrast.every((ratio) => ratio >= 4.5), `${label}: graph tick labels meet 4.5:1 contrast`, data.tickContrast.map((ratio) => ratio.toFixed(2)).join(', '));
    check(data.ticks.every((tick) => data.graphBox && tick.x >= data.graphBox.x - 1 && tick.right <= data.graphBox.right + 1), `${label}: graph ticks stay inside the graph`);
    check(data.tickOverlaps.length === 0, `${label}: graph tick labels do not overlap`, data.tickOverlaps.join(', '));
    if (item.review.records.length === 10) check(data.ticks.map((tick) => tick.text).join(',') === '1,5', '10 plies: ticks use the 5-move cadence', data.ticks.map((tick) => tick.text).join(','));
    if (item.review.records.length === 30) check(data.ticks.map((tick) => tick.text).join(',') === '1,5,10,15', '30 plies: ticks use the 5-move cadence', data.ticks.map((tick) => tick.text).join(','));
    if (item.review.records.length === 100) check(data.ticks.map((tick) => tick.text).join(',') === '1,10,20,30,40,50', '100 plies: ticks use the 10-move cadence', data.ticks.map((tick) => tick.text).join(','));
    check(data.badRows.length === 0, `${label}: summary table columns do not overlap`, data.badRows.map((row) => row.label).join(', '));
    check(data.gameRatingX.length === data.countX.length && data.gameRatingX.every((x, index) => Math.abs(x - data.countX[index]) <= 1.5), `${label}: Game Rating aligns to the count columns`, `${data.gameRatingX.join(',')} / ${data.countX.join(',')}`);
    const containedName = (player) => !player.overflow || (player.ellipsis && player.box.x >= player.row.x - 0.5 && player.box.right <= player.row.right + 0.5);
    check(data.playerNames.every(containedName), `${label}: player names stay inside their row`, data.playerNames.map((player) => `${player.text}=${player.overflow}/${player.ellipsis}`).join('; '));
    check(data.headerNames.every(containedName), `${label}: count headers ellipsize inside their columns`, data.headerNames.map((player) => `${player.text}=${player.overflow}/${player.ellipsis}`).join('; '));
    await page.screenshot({ path: path.join(OUT, `${label}-1440.png`), fullPage: true });
    if (label === 'long-draw-long-names-no-elo') { motionPage = page; motionContext = context; }
    if (label !== 'long-draw-long-names-no-elo') await context.close();
  }

  // Keyboard behaviour on the long summary: only the review surface handles
  // navigation, and Space never scrolls while it is handled.
  const page = motionPage;
  const caption = () => page.getByTestId('review-board-caption').innerText();
  await page.getByTestId('review-board-focus').focus();
  await page.keyboard.press('Home');
  await page.waitForTimeout(120);
  check((await caption()).toLowerCase().startsWith('starting position'), 'summary Home jumps to the start');
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(120);
  check((await caption()).toLowerCase().startsWith('1. nf3'), 'summary ArrowRight advances one ply', await caption());
  await page.keyboard.press('End');
  await page.waitForTimeout(120);
  check((await caption()).toLowerCase().startsWith('final position'), 'summary End jumps to the final position');
  const beforeSummaryOutsideFocus = await caption();
  await page.locator('.review-screen-header .ghost').first().focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Home');
  await page.waitForTimeout(120);
  check((await caption()) === beforeSummaryOutsideFocus, 'summary shortcuts ignore focus outside the review surface');
  await page.evaluate(() => { document.body.style.paddingBottom = '1400px'; window.scrollTo(0, 260); });
  await page.getByTestId('review-board-focus').focus();
  const scrollBefore = await page.evaluate(() => window.scrollY);
  await page.keyboard.press('Space');
  await page.waitForTimeout(150);
  const scrollAfter = await page.evaluate(() => window.scrollY);
  check(scrollAfter === scrollBefore, 'Space does not scroll the page while the review handles it', `${scrollBefore} -> ${scrollAfter}`);
  // The first Space also started autoplay. Pause it before opening the palette,
  // otherwise its 900ms timer can advance the board during the shortcut check.
  await page.keyboard.press('Space');
  await page.waitForTimeout(150);
  check(await page.getByTestId('summary-play').getAttribute('aria-pressed') === 'false', 'Space toggled autoplay back off');
  await page.evaluate(() => { document.body.style.paddingBottom = ''; });

  const beforePalette = await caption();
  await page.keyboard.press('Control+k');
  await page.waitForSelector('.occ-palette');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Home');
  await page.keyboard.press('Space');
  await page.waitForTimeout(120);
  check(await page.locator('.occ-palette').isVisible(), 'Command palette stays open while testing shortcuts');
  check((await caption()) === beforePalette, 'review shortcuts do not act while the command palette is open');
  await page.keyboard.press('Escape');

  await page.evaluate(() => {
    const input = document.createElement('input');
    input.id = 'audit-review-input';
    document.querySelector('.review-summary').append(input);
  });
  const focusedInput = page.locator('#audit-review-input');
  await focusedInput.focus();
  await page.waitForTimeout(50);
  check(await focusedInput.evaluate((input) => document.activeElement === input), 'review shortcut test input owns focus');
  const beforeInput = await caption();
  await focusedInput.press('ArrowRight');
  await focusedInput.press('End');
  await page.waitForTimeout(120);
  check((await caption()) === beforeInput, 'review shortcuts do not act while an input is focused');
  await page.evaluate(() => document.querySelector('#audit-review-input')?.remove());

  // Workspace scope: End changes the selected move only when focus is inside
  // the review workspace; the palette keeps its own keys.
  await page.getByTestId('start-review').click();
  await page.waitForSelector('.review-workspace');
  await page.locator('.review-stage').focus();
  await page.keyboard.press('End');
  await page.waitForTimeout(150);
  const activeAfterEnd = await page.locator('.move-entry.active').last().getAttribute('data-ply');
  check(activeAfterEnd === String(112 - 1), 'workspace End selects the final ply', String(activeAfterEnd));
  const activeBeforeOutsideFocus = await page.locator('.move-entry.active').last().getAttribute('data-ply');
  await page.locator('.review-screen-header .ghost').first().focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Home');
  await page.waitForTimeout(120);
  const activeAfterOutsideFocus = await page.locator('.move-entry.active').last().getAttribute('data-ply');
  check(activeAfterOutsideFocus === activeBeforeOutsideFocus, 'workspace shortcuts ignore focus outside the review surface', `${activeBeforeOutsideFocus} -> ${activeAfterOutsideFocus}`);
  await page.locator('.review-stage').focus();
  await page.keyboard.press('Home');
  await page.waitForTimeout(120);
  const activeAfterStageHome = await page.locator('.move-entry.active').last().getAttribute('data-ply');
  check(activeAfterStageHome === '-1', 'workspace Home works when the review stage owns focus', String(activeAfterStageHome));
  await page.keyboard.press('End');
  await page.waitForTimeout(120);
  await page.keyboard.press('Control+k');
  await page.waitForSelector('.occ-palette');
  const activeBeforePalette = await page.locator('.move-entry.active').last().getAttribute('data-ply');
  await page.keyboard.press('Home');
  await page.keyboard.press('Space');
  await page.waitForTimeout(120);
  const activeAfterPalette = await page.locator('.move-entry.active').last().getAttribute('data-ply');
  check(activeAfterPalette === activeBeforePalette, 'workspace shortcuts do not act while the command palette is open');
  await page.keyboard.press('Escape');
  await page.locator('.review-stage').focus();
  await page.evaluate(() => { document.body.style.paddingBottom = '1400px'; window.scrollTo(0, 300); });
  const workspaceScrollBefore = await page.evaluate(() => window.scrollY);
  const autoplayBefore = await page.getByTestId('autoplay-toggle').getAttribute('aria-pressed');
  await page.keyboard.press('Space');
  await page.waitForTimeout(180);
  const workspaceScrollAfter = await page.evaluate(() => window.scrollY);
  const autoplayAfter = await page.getByTestId('autoplay-toggle').getAttribute('aria-pressed');
  check(workspaceScrollAfter === workspaceScrollBefore, 'workspace Space does not scroll the page', `${workspaceScrollBefore} -> ${workspaceScrollAfter}`);
  check(autoplayAfter !== autoplayBefore, 'workspace Space toggles autoplay when the review stage owns focus', `${autoplayBefore} -> ${autoplayAfter}`);
  await page.evaluate(() => { document.body.style.paddingBottom = ''; });

  // The Game report table is the other dense table in Review. Its cells must
  // stay inside their row, and the long fixture must not widen the page.
  await page.getByRole('tab', { name: /Game report/i }).click();
  await page.waitForSelector('.review-aside .report-rail .review-summary-counts');
  const reportLayout = await page.evaluate(() => {
    const rect = (node) => {
      const box = node.getBoundingClientRect();
      return { x: box.x, y: box.y, right: box.right, bottom: box.bottom };
    };
    const intersects = (a, b) => a.x < b.right - 0.5 && a.right > b.x + 0.5 && a.y < b.bottom - 0.5 && a.bottom > b.y + 0.5;
    const rows = [...document.querySelectorAll('.report-rail .summary-count-row')].map((row) => {
      const rowBox = rect(row);
      const cells = [...row.children]
        .filter((cell) => {
          const box = cell.getBoundingClientRect();
          return box.width > 0 && box.height > 0;
        })
        .map((cell) => ({ ...rect(cell), text: cell.textContent.trim() }));
      const outsideCells = cells.filter((cell) => cell.x < rowBox.x - 0.5 || cell.right > rowBox.right + 0.5);
      return {
        label: row.querySelector('.summary-count-label')?.textContent || row.dataset.type || row.className,
        outside: outsideCells.length > 0,
        outsideCells,
        rowBox,
        overlap: cells.some((cell, index) => cells.slice(index + 1).some((other) => intersects(cell, other)))
      };
    });
    return {
      rows,
      overflow: document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth
    };
  });
  check(reportLayout.rows.length >= 10, 'report: the full classification table renders', String(reportLayout.rows.length));
  check(reportLayout.rows.every((row) => !row.outside), 'report: every classification cell stays inside its row', reportLayout.rows.filter((row) => row.outside).map((row) => `${row.label}: ${JSON.stringify(row.outsideCells)} row ${JSON.stringify(row.rowBox)}`).join(' | '));
  check(reportLayout.rows.every((row) => !row.overlap), 'report: classification columns do not overlap', reportLayout.rows.filter((row) => row.overlap).map((row) => row.label).join(', '));
  check(reportLayout.overflow <= 0, 'report: no horizontal overflow with long data', String(reportLayout.overflow));
  await motionContext.close();

  // Motion contract on the summary toolbar, move navigation and graph points.
  const { context: shortContext, page: shortPage } = await openSummary(browser, fixtures[2].item);
  await shortPage.locator('.review-summary-screen .eval-graph-dot').first().focus();
  await shortPage.waitForTimeout(100);
  const motion = await shortPage.evaluate(() => {
    const style = (selector) => {
      const node = document.querySelector(selector);
      if (!node) return null;
      const css = getComputedStyle(node);
      return { property: css.transitionProperty, duration: css.transitionDuration, timing: css.transitionTimingFunction };
    };
    return {
      gear: style('.review-board-toolbar .board-appearance-trigger'),
      nav: style('.review-summary-screen .review-board-nav-button'),
      point: style('.review-summary-screen .eval-graph-dot'),
      tooltip: style('.review-summary-screen .eval-graph-tooltip')
    };
  });
  for (const [name, value] of Object.entries(motion)) {
    check(value && !/\\ball\\b/.test(value.property), `${name}: transition does not use all`, JSON.stringify(value));
    check(value && value.duration.includes('0.16s'), `${name}: press motion uses 160ms`, JSON.stringify(value));
  }
  const tabTo = async (selector, limit = 60) => {
    await shortPage.evaluate(() => document.activeElement?.blur());
    for (let index = 0; index < limit; index += 1) {
      await shortPage.keyboard.press('Tab');
      const matched = await shortPage.evaluate((target) => document.activeElement?.matches(target), selector);
      if (matched) return true;
    }
    return false;
  };
  const focusOutline = async (selector, label) => {
    const reached = await tabTo(selector);
    const outline = reached ? await shortPage.locator(selector).first().evaluate((node) => {
      const css = getComputedStyle(node);
      return { style: css.outlineStyle, width: css.outlineWidth, color: css.outlineColor, focusVisible: node.matches(':focus-visible') };
    }) : null;
    check(Boolean(reached) && outline?.focusVisible && outline.style !== 'none' && outline.width !== '0px', `${label}: visible focus ring`, JSON.stringify(outline));
  };
  await focusOutline('.review-board-toolbar .board-appearance-trigger', 'appearance gear');
  await focusOutline('.review-summary-screen .review-board-nav-button', 'move navigation');
  const reachedPoint = await tabTo('.review-summary-screen .eval-graph-dot');
  await shortPage.waitForTimeout(250);
  const pointFocus = reachedPoint ? await shortPage.locator('.review-summary-screen .eval-graph-dot').first().evaluate((node) => {
    const css = getComputedStyle(node);
    return { focusVisible: node.matches(':focus-visible'), stroke: css.stroke, strokeWidth: css.strokeWidth };
  }) : null;
  check(Boolean(reachedPoint) && pointFocus?.focusVisible && Number.parseFloat(pointFocus.strokeWidth) >= 2, 'graph point: visible focus stroke', JSON.stringify(pointFocus));

  await shortPage.emulateMedia({ reducedMotion: 'reduce' });
  const reduced = await shortPage.evaluate(() => [...document.querySelectorAll('.review-board-toolbar .board-appearance-trigger, .review-summary-screen .review-board-nav-button, .review-summary-screen .eval-graph-dot')].map((node) => getComputedStyle(node).transitionDuration));
  check(reduced.every((duration) => duration.split(',').every((part) => Number.parseFloat(part) <= 0.001)), 'reduced motion disables transitions', reduced.join(', '));
  await shortPage.emulateMedia({ reducedMotion: 'no-preference' });

  const hoverStyles = hoverMediaEvidence();
  const hoverSelectors = [
    ['board gear', /\.board-appearance-trigger:hover/],
    ['board gear parent', /\.board-appearance-control:hover/],
    ['move navigation', /\.review-board-nav-button:hover/],
    ['graph point', /\.eval-graph-dot:hover/],
    ['graph point plain', /\.graph-point:hover/]
  ];
  const missingGates = hoverSelectors.filter(([, pattern]) => !pattern.test(hoverStyles.gated));
  const escapedGates = hoverSelectors.filter(([, pattern]) => pattern.test(hoverStyles.outside));
  check(hoverStyles.blocks > 0 && missingGates.length === 0 && escapedGates.length === 0, 'all board, move and graph hover rules are pointer-gated', `blocks=${hoverStyles.blocks}; missing=${missingGates.map(([name]) => name).join(',')}; outside=${escapedGates.map(([name]) => name).join(',')}`);
  await shortContext.close();
} finally {
  await browser.close();
}

if (failures.length) {
  console.log(`\nREVIEW REGRESSION CHECK FAILED (${failures.length})`);
  failures.forEach((failure) => console.log(`- ${failure}`));
  process.exit(1);
}
console.log(`\nScreenshots: ${path.relative(process.cwd(), OUT)}`);
console.log('REVIEW REGRESSION CHECK PASSED');
