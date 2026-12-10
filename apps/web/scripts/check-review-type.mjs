#!/usr/bin/env node
// Type/contrast audit for every Review surface: the /review game library home,
// the review summary data rail, and the reviewed-game workspace rail. Enforces
// the 12px caption floor, 14px paragraph floor and 4.5:1 contrast for visible text.
//
//   BASE=http://127.0.0.1:5199 node scripts/check-review-type.mjs

import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { Chess } from 'chess.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE || 'http://127.0.0.1:5199';
const OUT = path.join(here, '..', 'screenshots', 'review-type');
mkdirSync(OUT, { recursive: true });

const moves = [
  'e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'b4', 'Bxb4', 'c3', 'Ba5', 'd4', 'exd4',
  'O-O', 'd3', 'Qb3', 'Qf6', 'e5', 'Qg6', 'Re1', 'Nge7', 'Ba3', 'b5', 'Qxb5', 'Rb8',
  'Qa4', 'Bb6', 'Nbd2', 'Bb7', 'Ne4', 'Qf5'
];

function fixture() {
  const chess = new Chess();
  const records = moves.map((san, index) => {
    const prevFen = chess.fen();
    const move = chess.move(san);
    const before = 20 + index * 11;
    const after = index === 13 ? -330 : before + 18;
    return {
      ply: index + 1,
      moveNumber: Math.floor(index / 2) + 1,
      color: move.color,
      san: move.san,
      uci: `${move.from}${move.to}${move.promotion || ''}`,
      prevFen,
      fen: chess.fen(),
      engineBefore: { rawCp: before, score: (before / 100).toFixed(2) },
      engineAfter: { rawCp: after, score: (after / 100).toFixed(2) },
      classification: {
        type: index === 13 ? 'blunder' : index % 7 === 0 ? 'inaccuracy' : 'good',
        beforeCp: before,
        afterCp: after,
        bestMoveUci: index === 13 ? 'f1b5' : undefined
      }
    };
  });
  const pgnMoves = records.map((record) => `${record.color === 'w' ? `${record.moveNumber}. ` : ''}${record.san}`).join(' ');
  return {
    id: 1,
    sourceKey: 'review-type-fixture',
    title: 'Morphy vs Duke of Brunswick',
    importSource: 'lichess',
    username: 'morphy',
    review: {
      headers: { White: 'Morphy', Black: 'Duke of Brunswick', WhiteElo: '2680', BlackElo: '2450', Result: '1-0' },
      pgn: `[Event "Paris Opera"]\n[White "Morphy"]\n[Black "Duke of Brunswick"]\n[Result "1-0"]\n\n${pgnMoves} 1-0`,
      records,
      summaries: { w: { accuracy: 84.2, gameRating: 1720 }, b: { accuracy: 78.6, gameRating: 1650 } },
      analysisSettings: { engine: 'Stockfish', depth: 18, threads: 1, hashMb: 256, recheckedMoves: 4, verificationDepth: 22 }
    }
  };
}

const failures = [];
const check = (condition, label, detail = '') => {
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!condition) failures.push(`${label}${detail ? ` — ${detail}` : ''}`);
};

function colorParts(value) {
  const match = String(value).match(/rgba?\(([^)]+)\)/);
  return match ? match[1].split(',').slice(0, 3).map((part) => Number.parseFloat(part)) : null;
}

async function audit(page, label, selectors) {
  const result = await page.evaluate(({ selectors }) => {
    const parse = (value) => {
      const match = String(value).match(/rgba?\(([^)]+)\)/);
      if (!match) return null;
      const parts = match[1].split(',').map((part) => Number.parseFloat(part));
      return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 };
    };
    const luminance = (color) => {
      const channels = [color.r, color.g, color.b].map((raw) => {
        const channel = raw / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    };
    const blend = (foreground, background) => ({
      r: foreground.r * foreground.a + background.r * (1 - foreground.a),
      g: foreground.g * foreground.a + background.g * (1 - foreground.a),
      b: foreground.b * foreground.a + background.b * (1 - foreground.a),
      a: 1
    });
    const effectiveBackground = (node) => {
      let current = node;
      let result = { r: 12, g: 18, b: 14, a: 1 };
      const layers = [];
      while (current) {
        const color = parse(getComputedStyle(current).backgroundColor);
        if (color && color.a > 0) layers.push(color);
        if (color && color.a >= 0.999) break;
        current = current.parentElement;
      }
      for (let index = layers.length - 1; index >= 0; index -= 1) result = blend(layers[index], result);
      return result;
    };
    const visible = (node) => {
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
      const rect = node.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    const skip = (node) => node.closest('.board-grid, .square, .piece, .coord, .quality-notation, .classification-badge, .coach-avatar, .eval-bar, .eval-graph-dot, script, style, svg title');
    const roots = selectors.map((selector) => document.querySelector(selector)).filter(Boolean);
    const seen = new Set();
    const items = [];
    for (const root of roots) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
      let node = root;
      while (node) {
        const directText = [...node.childNodes]
          .filter((child) => child.nodeType === Node.TEXT_NODE)
          .map((child) => child.textContent.trim())
          .join(' ')
          .trim();
        if (directText && !seen.has(node) && !skip(node) && visible(node)) {
          seen.add(node);
          const style = getComputedStyle(node);
          const foreground = parse(style.color);
          const background = effectiveBackground(node);
          const fg = foreground ? blend(foreground, background) : null;
          const a = fg ? luminance(fg) : null;
          const b = luminance(background);
          const ratio = a === null ? null : (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          items.push({
            tag: node.tagName.toLowerCase(),
            className: String(node.className?.baseVal || node.className || '').slice(0, 80),
            text: directText.slice(0, 90),
            size: Number.parseFloat(style.fontSize),
            lineHeight: style.lineHeight,
            color: style.color,
            background: `rgb(${Math.round(background.r)}, ${Math.round(background.g)}, ${Math.round(background.b)})`,
            ratio: ratio === null ? null : Number(ratio.toFixed(2)),
            isParagraph: node.tagName.toLowerCase() === 'p'
          });
        }
        node = walker.nextNode();
      }
    }
    return {
      items,
      overflow: document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth
    };
  }, { selectors });

  const small = result.items.filter((item) => item.size < 12);
  const paragraphs = result.items.filter((item) => item.isParagraph && item.size < 14);
  const low = result.items.filter((item) => item.ratio !== null && item.ratio < 4.5);
  check(small.length === 0, `${label}: every visible caption is at least 12px`, small.map((item) => `"${item.text}"=${item.size}px`).join(' | '));
  check(paragraphs.length === 0, `${label}: every paragraph is at least 14px`, paragraphs.map((item) => `"${item.text}"=${item.size}px`).join(' | '));
  check(low.length === 0, `${label}: every visible label is at least 4.5:1`, low.map((item) => `"${item.text}"=${item.ratio} on ${item.background}`).join(' | '));
  check(result.overflow <= 0, `${label}: no horizontal overflow`, String(result.overflow));
  if (small.length) console.log(`  SMALL ${label}: ${JSON.stringify(small, null, 2)}`);
  if (low.length) console.log(`  LOW ${label}: ${JSON.stringify(low, null, 2)}`);
  await page.screenshot({ path: path.join(OUT, `${label}.png`), fullPage: true });
}

const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  await page.route('**/api/health', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, engine: { configured: true, binaryExists: true, available: true, lazyStart: false, workers: 2, readyWorkers: 1, busyWorkers: 0, queueLength: 0 } }) }));

  await page.goto(`${BASE}/review`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="game-review-home"]');
  await page.waitForTimeout(250);
  await audit(page, 'game-review-home', ['.gr-home']);

  await page.addInitScript((library) => {
    localStorage.clear();
    localStorage.setItem('openchesscoach.library', JSON.stringify(library));
  }, [fixture()]);
  await page.goto(`${BASE}/library`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Open', exact: true }).first().click();
  await page.waitForSelector('[data-testid="review-summary"]');
  await page.waitForTimeout(300);
  await audit(page, 'review-summary', ['.review-screen-header', '.review-summary-side']);

  await page.getByTestId('start-review').click();
  await page.waitForSelector('.review-workspace');
  await page.waitForTimeout(350);
  await audit(page, 'review-workspace', ['.review-screen-header', '.review-aside']);

  await page.getByRole('tab', { name: /Game report/i }).click();
  await page.waitForSelector('.review-aside .report-rail .review-summary-counts');
  await page.waitForTimeout(200);
  await audit(page, 'review-workspace-report', ['.review-screen-header', '.review-aside']);

  await context.close();
} finally {
  await browser.close();
}

if (failures.length) {
  console.log(`\nREVIEW TYPE AUDIT FAILED (${failures.length})`);
  failures.forEach((failure) => console.log(`- ${failure}`));
  process.exit(1);
}
console.log(`\nREVIEW TYPE AUDIT PASSED — screenshots in ${path.relative(process.cwd(), OUT)}`);
