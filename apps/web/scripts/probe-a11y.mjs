#!/usr/bin/env node
// probe:a11y — accessibility and responsiveness audit for the review screens
// (draft board, pre-review summary, move-by-move workspace) at 1440x900,
// 768x1024, and 390x844. TEXT ONLY — no screenshots, no new dependency:
// uses Playwright's aria snapshot (locator.ariaSnapshot) plus DOM checks.
//
// Checks (per screen, at every viewport unless noted):
//   - accessible names: every interactive control is named (DOM sweep with
//     the accessible-name priority chain, cross-checked against Playwright's
//     aria snapshot — nameless interactive roles in the snapshot also fail)
//   - tab order: every enabled control is reachable by Tab, follows DOM
//     order, no positive tabindex, no keyboard traps; Shift+Tab escapes
//     every sampled control
//   - visible focus: keyboard focus visibly changes styling on every
//     control
//   - contrast: visible text (including placeholders) is at least 4.5:1
//     (disabled controls are exempt per WCAG 1.4.3; icons are not text)
//   - touch targets (390x844): interactive controls are at least 44x44px —
//     except the board's own squares/appearance trigger, whose layout is
//     owned by Board.jsx and are reported as cross-track warnings here
// And once per flow:
//   - import dialog: focus starts inside it, Tab/Shift+Tab stay contained,
//     Escape closes it, focus returns to the opener
//   - coach bubble: aria-live=polite when idle, off while autoplay runs
//     (announces changes without being noisy), polite again after pausing
//   - eval bar and evaluation graph carry non-empty text alternatives at
//     every ply; the graph also exposes a data summary via aria-describedby
//   - prefers-reduced-motion: the eval bar and graph report no transitions
//     or animations while reduced motion is emulated (and the bar does
//     animate without it)
//
// Run with: npm run probe:a11y   (from apps/web)
// WEB_PORT/API_PORT (optional): assigned track ports for this probe's own
// dev servers (same convention as probe:review).
// Exits non-zero when any owned check fails; cross-track issues print as
// warnings.

import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const webPort = Number(process.env.WEB_PORT || 5173);
const apiPort = Number(process.env.API_PORT || 5000);
const webUrl = process.env.LAYOUT_WEB_URL || `http://127.0.0.1:${webPort}`;
const apiUrl = process.env.LAYOUT_API_URL || `http://127.0.0.1:${apiPort}`;
const fixturePath = path.join(here, '..', 'fixtures', 'review-fixture.pgn');
const reviewTimeoutMs = 320_000;
const VIEWPORTS = [
  { name: 'desktop-1440x900', width: 1440, height: 900 },
  { name: 'tablet-768x1024', width: 768, height: 1024 },
  { name: 'mobile-390x844', width: 390, height: 844 }
];
const knownConsoleWarnings = [
  // React logs its format specifiers literally for the intentional
  // chessground-style <piece> element; that warning is benign.
  /The tag <.+?> is unrecognized in this browser\./
];

const failures = [];
const warnings = [];
const fail = (message) => failures.push(message);
const warn = (message) => warnings.push(message);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function probe(url, timeoutMs = 2000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    return response.ok || response.status < 500;
  } catch (_error) {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function startProcess(command, args, cwd, logLabel, env = {}) {
  const child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], shell: false, env: { ...process.env, ...env } });
  const print = (chunk) => process.stderr.write(`[${logLabel}] ${chunk}`);
  child.stdout.on('data', print);
  child.stderr.on('data', print);
  return child;
}

async function ensureServers() {
  const started = [];
  const root = path.join(here, '..', '..', '..');
  if (!(await probe(`${apiUrl}/api/health`))) {
    console.log(`Starting API server on ${apiUrl} ...`);
    started.push(startProcess(process.execPath, ['src/server.js'], path.join(root, 'apps', 'api'), 'api', {
      PORT: String(apiPort),
      ALLOWED_ORIGINS: `http://localhost:${webPort},http://127.0.0.1:${webPort}`
    }));
  } else {
    console.log(`Connecting to running API server at ${apiUrl}`);
  }
  if (!(await probe(webUrl))) {
    console.log(`Starting Vite dev server on ${webUrl} ...`);
    const viteBin = path.join(path.dirname(require.resolve('vite/package.json')), 'bin', 'vite.js');
    started.push(startProcess(process.execPath, [viteBin, '--host', '127.0.0.1'], path.join(here, '..'), 'web'));
  } else {
    console.log(`Connecting to running dev server at ${webUrl}`);
  }
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if ((await probe(`${apiUrl}/api/health`)) && (await probe(webUrl))) return started;
    await sleep(500);
  }
  throw new Error('Dev servers did not become ready within 90 seconds.');
}

// --- contrast math (WCAG relative luminance / ratio) ----------------------
const parseColor = (value) => {
  const match = String(value || '').match(/rgba?\(([^)]+)\)/);
  if (!match) return null;
  const parts = match[1].split(',').map((part) => Number(part.trim()));
  return { r: parts[0] / 255, g: parts[1] / 255, b: parts[2] / 255, a: parts.length >= 4 ? parts[3] : 1 };
};
const luminance = (color) => {
  const channel = (c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
};
const composite = (top, bottom) => ({
  r: top.r * top.a + bottom.r * bottom.a * (1 - top.a),
  g: top.g * top.a + bottom.g * bottom.a * (1 - top.a),
  b: top.b * top.a + bottom.b * bottom.a * (1 - top.a),
  a: top.a + bottom.a * (1 - top.a)
});
// layers[0] is the element's own background; the last collected layer sits on
// the app shell. The --bg-app fallback matches .app-shell's background.
const effectiveBackground = (layers) => {
  const parsed = layers.map(parseColor).filter(Boolean);
  let acc = parseColor('rgb(38, 38, 44)');
  for (let index = parsed.length - 1; index >= 0; index -= 1) acc = composite(parsed[index], acc);
  return acc;
};
const contrastRatio = (foreground, background) => {
  const light = luminance(foreground) + 0.05;
  const dark = luminance(background) + 0.05;
  return Math.max(light, dark) / Math.min(light, dark);
};
const ratioFor = (entry) => {
  let foreground = parseColor(entry.color);
  if (!foreground) return null;
  const background = effectiveBackground(entry.layers);
  if (foreground.a < 1) foreground = composite(foreground, background);
  return Math.round(contrastRatio(foreground, background) * 100) / 100;
};

// Playwright aria snapshot: interactive roles that must carry a name.
const NAMED_ROLES = new Set(['button', 'link', 'textbox', 'combobox', 'checkbox', 'radio', 'slider', 'tab', 'option', 'menuitem', 'listbox', 'searchbox', 'spinbutton', 'switch']);
const namelessFromSnapshot = (yaml) => String(yaml || '')
  .split('\n')
  .filter((line) => /^\s*- ([\w-]+)/.test(line))
  .filter((line) => {
    const role = line.match(/^\s*- ([\w-]+)/)[1];
    return NAMED_ROLES.has(role) && !line.includes('"');
  })
  .map((line) => line.trim());

// --- DOM sweep (one page.evaluate, returns plain data) ---------------------
const sweepPage = (page) => page.evaluate(() => {
  // Focus anywhere in the document (a previous audit sample or click may
  // have left it here) would pollute the unfocused baselines below.
  document.activeElement?.blur?.();
  const screen = document.querySelector('.review-screen');
  if (!screen) return null;
  const describe = (element) => {
    const parts = [element.tagName.toLowerCase()];
    if (element.id) parts.push(`#${element.id}`);
    const classes = [...element.classList].slice(0, 3);
    if (classes.length) parts.push(`.${classes.join('.')}`);
    const testid = element.getAttribute('data-testid');
    if (testid) parts.push(`[${testid}]`);
    const square = element.getAttribute('data-square');
    if (square) parts.push(`[${square}]`);
    return parts.join('');
  };
  const isVisible = (element) => {
    if (!element.isConnected) return false;
    if (element.closest('[hidden]')) return false;
    const style = getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  // Accessible-name priority chain: aria-labelledby -> aria-label ->
  // <label> -> content text -> placeholder/submit value -> title.
  const accessibleName = (element) => {
    const labelledby = element.getAttribute('aria-labelledby');
    if (labelledby) {
      const text = labelledby.split(/\s+/)
        .map((id) => document.getElementById(id))
        .filter(Boolean)
        .map((node) => node.textContent.trim())
        .filter(Boolean)
        .join(' ');
      if (text) return text;
    }
    const aria = (element.getAttribute('aria-label') || '').trim();
    if (aria) return aria;
    if (element.labels && element.labels.length) {
      const text = [...element.labels].map((label) => label.textContent.trim()).filter(Boolean).join(' ');
      if (text) return text;
    }
    const text = (element.innerText || '').trim();
    if (text) return text.replace(/\s+/g, ' ');
    if (element.tagName === 'INPUT' || element.tagName === 'TEXTAREA') {
      const placeholder = (element.getAttribute('placeholder') || '').trim();
      if (placeholder) return placeholder;
      if ((element.type === 'submit' || element.type === 'button') && element.value) return String(element.value).trim();
    }
    const title = (element.getAttribute('title') || '').trim();
    if (title) return title;
    return '';
  };
  const focusProps = (element) => {
    const style = getComputedStyle(element);
    const parent = element.parentElement ? getComputedStyle(element.parentElement) : null;
    return [style.outlineWidth, style.outlineStyle, style.outlineColor, style.boxShadow, style.opacity,
      style.borderTopColor, style.borderLeftColor, style.backgroundColor, style.color,
      parent ? parent.borderTopColor : '', parent ? parent.backgroundColor : ''].join('|');
  };
  const backgroundLayers = (element) => {
    const layers = [];
    let node = element;
    while (node && node.nodeType === 1) {
      const color = getComputedStyle(node).backgroundColor;
      layers.push(color);
      const match = String(color).match(/rgba?\(([^)]+)\)/);
      if (match) {
        const parts = match[1].split(',').map((part) => Number(part.trim()));
        if (parts.length >= 4 && parts[3] >= 1) break;
      }
      node = node.parentElement;
    }
    return layers;
  };
  const boardOwned = (element) => element.classList.contains('square') || element.classList.contains('board-appearance-trigger');

  const interactives = [];
  for (const element of screen.querySelectorAll('button, a, input, select, textarea, [tabindex]')) {
    if (!isVisible(element)) continue;
    interactives.push({
      i: interactives.length,
      describe: describe(element),
      name: accessibleName(element),
      disabled: element.disabled === true || element.getAttribute('aria-disabled') === 'true',
      positiveTabindex: element.hasAttribute('tabindex') && Number(element.getAttribute('tabindex')) > 0,
      board: boardOwned(element),
      rect: (() => { const r = element.getBoundingClientRect(); return { w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 }; })(),
      hiddenFocusable: Boolean(element.closest('[aria-hidden="true"]')),
      baseline: focusProps(element)
    });
    element.setAttribute('data-a11y-probe', String(interactives.length - 1));
  }
  const textSweep = [];
  for (const element of screen.querySelectorAll('*')) {
    if (!isVisible(element)) continue;
    if (element.closest('.sr-only')) continue;
    if (element.closest('[aria-hidden="true"]')) continue;
    const hasText = [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
    if (!hasText) continue;
    const disabledControl = element.closest('button, input, select, textarea');
    if (disabledControl && disabledControl.disabled) continue;
    const style = getComputedStyle(element);
    textSweep.push({ describe: describe(element), sample: element.textContent.trim().slice(0, 40), color: style.color, layers: backgroundLayers(element) });
  }
  const placeholders = [];
  for (const element of screen.querySelectorAll('input, textarea')) {
    if (!isVisible(element)) continue;
    placeholders.push({ describe: describe(element), color: getComputedStyle(element, '::placeholder').color, layers: backgroundLayers(element) });
  }
  return { interactives, textSweep, placeholders };
});

// --- per-screen audit ------------------------------------------------------
async function auditScreen(page, label, { touch = false, sentinels = [], tabWalk = true } = {}) {
  const sweep = await sweepPage(page);
  if (!sweep) {
    fail(`${label}: .review-screen not found`);
    return;
  }
  console.log(`\n=== ${label} ===`);
  const enabled = sweep.interactives.filter((entry) => !entry.disabled);
  console.log(`${sweep.interactives.length} interactive controls (${enabled.length} enabled, ${sweep.interactives.filter((entry) => entry.board).length} board-owned), ${sweep.textSweep.length} text nodes`);

  // Accessible names (DOM sweep).
  for (const entry of sweep.interactives) {
    if (!entry.name) fail(`${label}: ${entry.describe} has no accessible name`);
    if (entry.hiddenFocusable) fail(`${label}: ${entry.describe} is focusable inside an aria-hidden subtree`);
    if (entry.positiveTabindex) fail(`${label}: ${entry.describe} uses a positive tabindex (breaks tab order)`);
  }
  // Accessible names (Playwright aria snapshot cross-check).
  const snapshot = await page.locator('.review-screen').ariaSnapshot().catch(() => null);
  if (snapshot === null) fail(`${label}: Playwright aria snapshot unavailable`);
  else {
    const nameless = namelessFromSnapshot(snapshot);
    for (const line of nameless) fail(`${label}: aria snapshot shows a nameless control: ${line}`);
    for (const sentinel of sentinels) {
      if (!String(snapshot).includes(sentinel)) fail(`${label}: aria snapshot is missing "${sentinel}"`);
    }
    if (tabWalk) console.log(`aria snapshot: ${nameless.length} nameless interactive entries; sentinels ok: ${sentinels.filter((sentinel) => String(snapshot).includes(sentinel)).length}/${sentinels.length}`);
  }

  // Contrast: visible text and placeholders must reach 4.5:1.
  let contrastFails = 0;
  for (const entry of sweep.textSweep) {
    const ratio = ratioFor(entry);
    if (ratio === null) continue;
    if (ratio < 4.5) {
      contrastFails += 1;
      fail(`${label}: text "${entry.sample}" on ${entry.describe} has contrast ${ratio}:1 (< 4.5)`);
    }
  }
  for (const entry of sweep.placeholders) {
    const ratio = ratioFor(entry);
    if (ratio !== null && ratio < 4.5) fail(`${label}: placeholder of ${entry.describe} has contrast ${ratio}:1 (< 4.5)`);
  }
  console.log(`contrast: ${sweep.textSweep.length} text nodes checked${contrastFails ? `, ${contrastFails} below 4.5:1` : ', all at least 4.5:1'}`);

  if (touch) {
    let owned = 0;
    for (const entry of sweep.interactives) {
      const tooSmall = entry.rect.w < 44 || entry.rect.h < 44;
      if (!tooSmall) continue;
      const detail = `${entry.describe} is ${entry.rect.w}x${entry.rect.h}px`;
      if (entry.board) {
        owned += 1;
        warn(`${label}: ${detail} — board-owned (Board.jsx), requested from the board track`);
      } else {
        fail(`${label}: touch target ${detail} (< 44x44)`);
      }
    }
    console.log(`touch targets: ${owned} board-owned undersized control(s) warned`);
  }

  if (tabWalk) await tabWalkAndFocus(page, label, sweep);
}

// --- tab walk: order, reachability, traps, visible focus ------------------
// Chromium keeps a "sequential focus navigation starting point" after blur(),
// so the walk may START mid-document. The algorithm below therefore walks a
// full Tab cycle (until the first focused control is reached again) and
// validates the rotated order, which makes it independent of the starting
// position.
async function tabWalkAndFocus(page, label, sweep) {
  const expected = sweep.interactives.filter((entry) => !entry.disabled && !entry.hiddenFocusable);
  if (!expected.length) return;
  await page.evaluate(() => document.activeElement?.blur?.());
  const readFocus = () => page.evaluate(() => {
    const element = document.activeElement;
    if (!element || element === document.body || element === document.documentElement) return { body: true };
    const style = getComputedStyle(element);
    const parent = element.parentElement ? getComputedStyle(element.parentElement) : null;
    return {
      probeIndex: element.getAttribute('data-a11y-probe'),
      describe: `${element.tagName.toLowerCase()}${element.classList.length ? '.' + [...element.classList].slice(0, 3).join('.') : ''}`,
      focusProps: [style.outlineWidth, style.outlineStyle, style.outlineColor, style.boxShadow, style.opacity,
        style.borderTopColor, style.borderLeftColor, style.backgroundColor, style.color,
        parent ? parent.borderTopColor : '', parent ? parent.backgroundColor : ''].join('|')
    };
  });
  const sequence = [];
  const focusState = new Map();
  let firstKey = null;
  let lastKey = null;
  let repeats = 0;
  let closed = false;
  const maxTabs = expected.length + 45;
  for (let step = 0; step < maxTabs && !closed; step += 1) {
    await page.keyboard.press('Tab');
    const state = await readFocus();
    if (state.body) continue; // focus handed to the browser chrome between document ends
    if (state.probeIndex === null) continue; // app shell, outside the review screen
    const key = state.probeIndex;
    const entry = sweep.interactives[Number(key)];
    if (!entry) {
      fail(`${label}: Tab focused ${state.describe} with stale probe index ${key} (not in the current sweep)`);
      return;
    }
    if (key === lastKey) repeats += 1; else repeats = 0;
    if (repeats >= 2) {
      fail(`${label}: keyboard trap around ${entry.describe} (focus did not advance after 3 Tabs)`);
      return;
    }
    lastKey = key;
    if (firstKey === null) firstKey = key;
    else if (key === firstKey) {
      // Full cycle: this element is freshly keyboard-focused right now, so
      // its focus state is trustworthy even if the walk's first step only
      // restored focus to a previously blurred element.
      focusState.set(key, state.focusProps);
      closed = true;
      break;
    }
    if (!sequence.includes(key)) sequence.push(key);
    if (!focusState.has(key)) focusState.set(key, state.focusProps);
  }
  if (!closed) fail(`${label}: tab walk never completed a full cycle (reached ${sequence.length}/${expected.length}; possible trap)`);
  const seenSet = new Set(sequence);
  for (const entry of expected) {
    if (!seenSet.has(String(entry.i))) fail(`${label}: ${entry.describe} is not reachable by Tab`);
  }
  const smallest = Math.min(...sequence.map(Number));
  const start = sequence.indexOf(String(smallest));
  const rotated = sequence.slice(start).concat(sequence.slice(0, start));
  const increasing = rotated.every((value, index) => index === 0 || Number(value) > Number(rotated[index - 1]));
  if (!increasing) fail(`${label}: tab order does not follow DOM order (cycle ${rotated.join(',')})`);
  let focusFails = 0;
  for (const [key, props] of focusState) {
    const entry = sweep.interactives[Number(key)];
    if (props === entry.baseline) {
      focusFails += 1;
      fail(`${label}: no visible focus indicator on ${entry.describe}`);
    }
  }
  console.log(`tab order: ${sequence.length}/${expected.length} controls reached in DOM order${closed ? ' (full tab cycle)' : ''}; visible focus on ${focusState.size - focusFails}/${focusState.size} focused controls`);
  // Shift+Tab must escape every sampled control (no reverse trap).
  const samples = [expected[0], expected[Math.floor(expected.length / 2)], expected[expected.length - 1]]
    .filter((entry, index, list) => entry && list.findIndex((other) => other.i === entry.i) === index);
  for (const entry of samples) {
    await page.evaluate((index) => document.querySelector(`[data-a11y-probe="${index}"]`)?.focus(), entry.i);
    await page.keyboard.press('Shift+Tab');
    const moved = await page.evaluate((index) => document.activeElement?.getAttribute('data-a11y-probe') !== String(index), entry.i);
    if (!moved) fail(`${label}: Shift+Tab does not leave ${entry.describe} (reverse keyboard trap)`);
  }
}

// --- eval bar / graph text alternatives -----------------------------------
async function checkGraphAlternative(page, label, scope) {
  const state = await page.evaluate((scopeSelector) => {
    const svg = document.querySelector(`${scopeSelector} [data-testid="eval-graph"]`);
    if (!svg) return null;
    const describedBy = svg.getAttribute('aria-describedby');
    const description = describedBy ? document.getElementById(describedBy)?.textContent?.trim() : null;
    return { label: svg.getAttribute('aria-label'), describedBy, description };
  }, scope);
  if (!state) {
    fail(`${label}: evaluation graph not found`);
    return;
  }
  if (!state.label) fail(`${label}: graph has no aria-label`);
  if (!state.describedBy) fail(`${label}: graph has no aria-describedby text alternative`);
  else if (!state.description) fail(`${label}: graph description #${state.describedBy} is empty`);
  console.log(`graph alternative (${label}): "${state.label}" + description "${String(state.description).slice(0, 60)}…"`);
}

async function checkEvalBarLabels(page, label, plyCount) {
  for (let index = -1; index < plyCount; index += 1) {
    if (index >= 0) {
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(600);
    }
    const aria = await page.evaluate(() => document.querySelector('.review-workspace .eval-bar')?.getAttribute('aria-label') ?? null);
    if (!aria || !/^Evaluation(:| unavailable)/.test(aria)) {
      fail(`${label}: eval bar has no text alternative at ply ${index} ("${aria}")`);
    }
  }
  await page.keyboard.press('ArrowUp');
  await page.waitForTimeout(300);
}

// --- main flow -------------------------------------------------------------
const servers = await ensureServers();
try {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(() => {
    localStorage.setItem('openchesscoach.depth', '10');
  });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (knownConsoleWarnings.some((pattern) => pattern.test(text))) return;
    consoleErrors.push(text);
  });

  console.log(`Loading ${path.relative(path.join(here, '..'), fixturePath)} — draft screen first ...`);
  await page.goto(`${webUrl}/review`, { waitUntil: 'networkidle', timeout: 60_000 });

  // --- draft screen at every viewport ---
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.waitForTimeout(400);
    await auditScreen(page, `draft screen | ${viewport.name}`, {
      touch: viewport.name === 'mobile-390x844',
      sentinels: ['Import PGN', 'Review game', 'Reset game']
    });
  }

  // --- import dialog (1440): names, containment, Escape, focus restore ---
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: 'Import PGN' }).click();
  await page.waitForSelector('.import-modal', { timeout: 10_000 });
  await page.waitForTimeout(300);
  const initialFocusInside = await page.evaluate(() => Boolean(document.activeElement?.closest('.import-modal')));
  if (!initialFocusInside) fail('import dialog: opening it does not move focus inside');
  await auditScreen(page, 'draft screen + import dialog | desktop-1440x900', {
    tabWalk: false,
    sentinels: ['Import game', 'Paste PGN', 'Start review']
  });
  let contained = true;
  for (let step = 0; step < 24; step += 1) {
    await page.keyboard.press(step % 3 === 2 ? 'Shift+Tab' : 'Tab');
    const inside = await page.evaluate(() => Boolean(document.activeElement?.closest('.import-modal')));
    if (!inside) { contained = false; break; }
  }
  if (!contained) fail('import dialog: Tab/Shift+Tab escape the aria-modal dialog');
  else console.log('import dialog: focus stays contained across 24 Tab/Shift+Tab presses');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  const modalGone = await page.evaluate(() => !document.querySelector('.import-modal'));
  const focusRestored = await page.evaluate(() => /Import PGN/i.test(document.activeElement?.textContent || ''));
  if (!modalGone) fail('import dialog: Escape does not close it');
  if (!focusRestored) fail('import dialog: closing it does not return focus to the Import PGN button');
  if (modalGone && focusRestored) console.log('import dialog: Escape closes it and focus returns to the opener');

  // --- mobile import dialog: touch targets for its controls ---
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: 'Import PGN' }).click();
  await page.waitForSelector('.import-modal', { timeout: 10_000 });
  await page.waitForTimeout(300);
  await auditScreen(page, 'draft screen + import dialog | mobile-390x844', { tabWalk: false, touch: true });
  await page.getByRole('button', { name: 'Close game importer' }).click();
  await page.waitForTimeout(300);

  // --- run the fixture review (depth 10) and audit the summary ---
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: 'Import PGN' }).click();
  await page.waitForSelector('.import-modal', { timeout: 10_000 });
  await page.locator('.import-modal textarea').fill(fs.readFileSync(fixturePath, 'utf8'));
  await page.getByRole('button', { name: 'Start review' }).click();
  await page.waitForSelector('[data-testid="review-summary"]', { timeout: reviewTimeoutMs });
  await page.waitForTimeout(600);
  const summaryBubble = await page.evaluate(() => {
    const bubble = document.querySelector('[data-testid="review-summary-bubble"] .coach-bubble-line');
    return { role: bubble?.getAttribute('role'), live: bubble?.getAttribute('aria-live') };
  });
  console.log(`summary bubble live region: role=${summaryBubble.role} aria-live=${summaryBubble.live ?? '(implicit polite via role=status)'}`);
  if (summaryBubble.role !== 'status') fail('summary screen: coach bubble is not a status live region');
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.waitForTimeout(400);
    await auditScreen(page, `summary screen | ${viewport.name}`, {
      touch: viewport.name === 'mobile-390x844',
      sentinels: ['Start Review', 'New review']
    });
    await checkGraphAlternative(page, `summary screen | ${viewport.name}`, '[data-testid="review-summary"]');
  }

  // --- workspace ---
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(300);
  await page.getByTestId('start-review').click();
  await page.waitForSelector('.review-workspace', { timeout: 15_000 });
  await page.waitForTimeout(600);
  await checkEvalBarLabels(page, 'workspace', 7);
  await checkGraphAlternative(page, 'workspace', '.review-workspace');

  // Coach bubble: polite when idle, off during autoplay, polite after pause.
  const readLive = () => page.evaluate(() => {
    const bubble = document.querySelector('.coach-bubble-line');
    return { live: bubble?.getAttribute('aria-live'), busy: bubble?.getAttribute('aria-busy'), role: bubble?.getAttribute('role') };
  });
  let live = await readLive();
  if (live.role !== 'status' || live.live !== 'polite') {
    fail(`workspace: coach bubble must be role=status aria-live=polite when idle (got role=${live.role} aria-live=${live.live})`);
  }
  await page.getByTestId('autoplay-toggle').click();
  await page.waitForTimeout(1600);
  live = await readLive();
  if (live.live !== 'off') {
    fail(`workspace: coach bubble must stop announcing (aria-live=off) during autoplay (got ${live.live})`);
  }
  if (live.busy !== 'true') {
    fail('workspace: coach bubble should mark itself aria-busy during autoplay');
  }
  await page.keyboard.press(' ');
  await page.waitForTimeout(400);
  live = await readLive();
  if (live.live !== 'polite') {
    fail(`workspace: coach bubble must return to aria-live=polite after pausing autoplay (got ${live.live})`);
  }
  console.log(`coach bubble live region: idle=${(await readLive()).live}, autoplay suppressed (was ${live.live})`);
  await page.keyboard.press('Home');
  await page.waitForTimeout(400);

  for (const viewport of VIEWPORTS) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.waitForTimeout(400);
    await auditScreen(page, `workspace | ${viewport.name}`, {
      touch: viewport.name === 'mobile-390x844',
      sentinels: ['Flip board', 'Explain', 'Next', 'Start position']
    });
  }

  // --- reduced motion ---
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForTimeout(200);
  const reduced = await page.evaluate(() => {
    const read = (selector) => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const style = getComputedStyle(element);
      return { duration: style.transitionDuration, property: style.transitionProperty, animationDuration: style.animationDuration, animationName: style.animationName };
    };
    return {
      barWhite: read('.review-workspace .eval-bar-white'),
      barLabel: read('.review-workspace .eval-bar .eval-bar-label'),
      graphLine: read('.review-workspace .graph-line'),
      graphPoint: read('.review-workspace .eval-graph-dot, .review-workspace .graph-point')
    };
  });
  for (const [name, state] of Object.entries(reduced)) {
    if (!state) continue;
    if (state.duration !== '0s' || state.animationDuration !== '0s') {
      fail(`reduced motion: ${name} still animates (transition ${state.duration}, animation ${state.animationDuration}/${state.animationName})`);
    }
  }
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.waitForTimeout(200);
  const normal = await page.evaluate(() => {
    const element = document.querySelector('.review-workspace .eval-bar-white');
    return element ? getComputedStyle(element).transitionDuration : null;
  });
  if (normal === '0s') fail('reduced motion: the eval bar fill should animate without prefers-reduced-motion (sanity check)');
  console.log(`reduced motion: bar/graph transitions disabled under reduce; normal bar transition is ${normal}`);

  // --- console errors ---
  console.log('\n=== console errors ===');
  console.log(consoleErrors.length ? consoleErrors.map((text) => `  ${text}`).join('\n') : 'none');
  if (consoleErrors.length) fail('console errors present');

  await browser.close();
} finally {
  for (const server of servers) if (!server.killed) server.kill();
}

if (warnings.length) {
  console.log(`\nCROSS-TRACK WARNINGS (${warnings.length}):`);
  for (const warning of warnings) console.log(`  - ${warning}`);
}
if (failures.length) {
  console.log(`\nA11Y PROBE FAILED (${failures.length}):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
}
console.log('\nA11Y PROBE PASSED');
