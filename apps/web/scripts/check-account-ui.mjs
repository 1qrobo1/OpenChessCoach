#!/usr/bin/env node
// Account UI review and behaviour checks.
//
// Captures the requested account/settings states at 1440 and 1920, then checks
// the shared training-scope control, include toggle, keyboard/focus semantics,
// target sizes, badge contrast, and the small set of motion rules used by the
// account controls. All provider data is seeded locally; no provider is called.
//
//   BASE=http://127.0.0.1:5199 node scripts/check-account-ui.mjs

import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE || 'http://127.0.0.1:5199';
const OUT = path.join(here, '..', 'screenshots', 'account-ui');
mkdirSync(OUT, { recursive: true });

const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 }
];
const DAY = 86_400_000;
const ACCOUNT_IDS = {
  primary: 'chesscom:fixture_primary',
  alt: 'chesscom:fixture_alt',
  lichess: 'lichess:fixture_lichess'
};
const PRIMARY = {
  id: ACCOUNT_IDS.primary, provider: 'chesscom', username: 'fixture_primary',
  label: 'Primary', tag: 'primary', includeInStats: true
};
const ALT = {
  id: ACCOUNT_IDS.alt, provider: 'chesscom', username: 'fixture_alt',
  label: 'Alt', tag: 'alt', includeInStats: true
};
const LICHESS = {
  id: ACCOUNT_IDS.lichess, provider: 'lichess', username: 'fixture_lichess',
  label: 'Lichess', tag: 'other', includeInStats: true
};
const ACCOUNTS = [PRIMARY, ALT, LICHESS];
const PROGRESS = {
  rating: 1500, attempts: 0, correct: 0, solved: {}, solveTimes: [], daily: {},
  woodpeckerCycle: 1, woodpeckerComplete: false, woodpeckerCyclesCompleted: 0
};

const failures = [];
const info = [];
const check = (condition, label, detail = '') => {
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!condition) failures.push(`${label}${detail ? ` — ${detail}` : ''}`);
};
const note = (label, detail) => {
  console.log(`INFO  ${label} — ${detail}`);
  info.push(`${label}: ${detail}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function settingsFor({ primaryId = PRIMARY.id, statsScope = 'all', includeAlt = true, longLabels = false } = {}) {
  const label = (account, normal, long) => longLabels ? long : normal;
  return {
    accounts: [
      { ...PRIMARY, label: label(PRIMARY, 'Primary', 'Primary Account With A Deliberately Long Label') },
      { ...ALT, label: label(ALT, 'Alt', 'Alternate Account With A Deliberately Long Label'), includeInStats: includeAlt },
      { ...LICHESS, label: label(LICHESS, 'Lichess', 'Lichess Account With A Deliberately Long Label') }
    ],
    primaryId,
    timeControl: 'rapid',
    statsScope
  };
}

function cacheFor(now = Date.now()) {
  const history = (username, base, count) => Array.from({ length: count }, (_, index) => ({
    date: now - (count - 1 - index) * DAY,
    rating: base + index,
    timeControl: 'rapid',
    gameId: `${username}-${index}`,
    title: 'Fixture rating point'
  }));
  return {
    [PRIMARY.id]: {
      provider: 'chesscom', username: PRIMARY.username, ratings: { rapid: 1450 },
      stats: {}, history: { rapid: history(PRIMARY.username, 1450, 20) },
      months: {}, archiveUrls: [], lastSynced: now, profileUrl: ''
    },
    [ALT.id]: {
      provider: 'chesscom', username: ALT.username, ratings: { rapid: 1650 },
      stats: {}, history: { rapid: history(ALT.username, 1650, 20) },
      months: {}, archiveUrls: [], lastSynced: now, profileUrl: ''
    },
    [LICHESS.id]: {
      provider: 'lichess', username: LICHESS.username, ratings: { rapid: 1800 },
      stats: {}, history: { rapid: history(LICHESS.username, 1800, 2) },
      months: {}, archiveUrls: [], lastSynced: now, profileUrl: ''
    }
  };
}

function libraryFor() {
  const start = Date.UTC(2026, 0, 1);
  const game = (account, index, opening, kind, result, ratingBase) => {
    const id = start + (account === ALT ? 100 : 0) + index;
    return {
      id,
      title: `${account.label} fixture ${index + 1}`,
      username: account.username,
      importSource: 'chesscom',
      review: {
        headers: {
          White: account.username,
          Black: `fixture-rival-${index + 1}`,
          WhiteElo: String(ratingBase + index),
          BlackElo: '1500',
          Result: result,
          Date: `2026.01.${String(index + 1).padStart(2, '0')}`,
          TimeControl: '600+0',
          Opening: opening
        },
        records: [
          { moveNumber: 1, color: 'w', san: 'e4', classification: { type: kind, beforeCp: 0, afterCp: 0 } },
          { moveNumber: 8, color: 'w', san: 'Nf3', classification: { type: kind, beforeCp: 0, afterCp: 0 } }
        ],
        summaries: { w: { accuracy: account === PRIMARY ? 82 : 44 } }
      }
    };
  };
  return [
    ...Array.from({ length: 20 }, (_, index) => game(PRIMARY, index, 'Italian Game', 'book', '1-0', 1450)),
    ...Array.from({ length: 20 }, (_, index) => game(ALT, index, 'Sicilian Defense', 'blunder', '0-1', 1650))
  ];
}

const SETTINGS = settingsFor();
const CACHE = cacheFor();
const LIBRARY = libraryFor();

async function openPage(browser, viewport, {
  route = '/dashboard', settings = SETTINGS, cache = CACHE, library = LIBRARY,
  reducedMotion = 'no-preference', mobile = false
} = {}) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    reducedMotion,
    hasTouch: mobile,
    isMobile: mobile
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  await page.route('**/api/health', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ ok: true, engine: { workers: 2 } })
  }));
  await page.addInitScript(({ seededSettings, seededCache, seededLibrary, seededProgress }) => {
    // Navigation reloads the document; seed only the first document or every
    // later reload would undo the include/scope choice made in the test.
    if (sessionStorage.getItem('openchesscoach.accountUiSeeded') === '1') return;
    localStorage.clear();
    localStorage.setItem('openchesscoach.ratingSettings', JSON.stringify(seededSettings));
    localStorage.setItem('openchesscoach.ratingCache', JSON.stringify(seededCache));
    localStorage.setItem('openchesscoach.library', JSON.stringify(seededLibrary));
    localStorage.setItem('openchesscoach.trainingProgress', JSON.stringify(seededProgress));
    sessionStorage.setItem('openchesscoach.accountUiSeeded', '1');
  }, { seededSettings: settings, seededCache: cache, seededLibrary: library, seededProgress: PROGRESS });
  await page.goto(`${BASE}${route}`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.rating-pill');
  await sleep(180);
  return { context, page };
}

async function screenshot(page, name, selector = '') {
  const file = path.join(OUT, `${name}-${page.viewportSize().width}.png`);
  if (selector) {
    // Keep the sticky shell out of component crops so the component itself is
    // the thing under review.
    await page.addStyleTag({ content: '.occ-header, .occ-bar { position: static !important; }' });
    await page.locator(selector).screenshot({ path: file });
  } else {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: file, fullPage: true });
  }
  note(`screenshot ${name}`, path.relative(process.cwd(), file));
}

async function checkNoOverflow(page, label) {
  const result = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth
  }));
  check(result.scrollWidth <= result.clientWidth + 1, `${label}: no horizontal overflow`, `${result.scrollWidth}/${result.clientWidth}`);
}

async function measureTargets(page, label) {
  const measurements = await page.evaluate(() => {
    const selectors = [
      '.training-account-scope select',
      '.rating-include-stats',
      '.rating-primary-choice',
      '.rating-account-controls button',
      '.rating-account-controls input:not([type="checkbox"]):not([type="radio"])',
      '.rating-account-controls select',
      '.rating-add-account input',
      '.rating-add-account select',
      '.rating-add-account button',
      '.rating-time-control select',
      '.account-page .account-section-head button',
      '.account-live-selectors select',
      '.account-selectors select'
    ];
    return selectors.flatMap((selector) => [...document.querySelectorAll(selector)].map((element) => {
      const rect = element.getBoundingClientRect();
      return {
        selector,
        tag: element.tagName.toLowerCase(),
        text: (element.innerText || element.getAttribute('aria-label') || '').trim().slice(0, 48),
        width: Math.round(rect.width * 10) / 10,
        height: Math.round(rect.height * 10) / 10
      };
    }));
  });
  const tooSmall = measurements.filter((item) => item.width < 44 || item.height < 44);
  check(tooSmall.length === 0, `${label}: controls provide 44px targets`, tooSmall.length
    ? tooSmall.map((item) => `${item.selector} ${item.height}x${item.width}`).join('; ')
    : `${measurements.length} controls`);
  note(`${label} targets`, measurements.map((item) => `${item.selector}=${item.height}x${item.width}`).join(' | '));
}

async function checkContrast(page, label) {
  const result = await page.evaluate(() => {
    const parse = (value) => {
      const values = String(value).match(/[\d.]+/g)?.map(Number) || [];
      return { r: values[0] || 0, g: values[1] || 0, b: values[2] || 0, a: values.length > 3 ? values[3] : 1 };
    };
    const blend = (fg, bg) => ({
      r: fg.r * fg.a + bg.r * (1 - fg.a),
      g: fg.g * fg.a + bg.g * (1 - fg.a),
      b: fg.b * fg.a + bg.b * (1 - fg.a),
      a: 1
    });
    const background = (node) => {
      let bg = { r: 15, g: 19, b: 17, a: 1 };
      const chain = [];
      for (let current = node; current; current = current.parentElement) chain.push(current);
      for (const current of chain.reverse()) {
        const value = parse(getComputedStyle(current).backgroundColor);
        if (value.a > 0) bg = blend(value, bg);
      }
      return bg;
    };
    const channel = (value) => {
      const normalized = value / 255;
      return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
    };
    const luminance = (color) => 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
    const ratio = (a, b) => {
      const first = luminance(a);
      const second = luminance(b);
      return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
    };
    return ['.account-tag-badge.primary', '.account-tag-badge.alt', '.account-tag-badge.other', '.rating-account-status.connected']
      .flatMap((selector) => [...document.querySelectorAll(selector)].slice(0, 1).map((node) => ({
        selector,
        text: node.textContent.trim(),
        ratio: Number(ratio(parse(getComputedStyle(node).color), background(node)).toFixed(2))
      })));
  });
  const low = result.filter((item) => item.ratio < 4.5);
  check(low.length === 0, `${label}: badge contrast at least 4.5:1`, result.map((item) => `${item.selector}=${item.ratio}`).join(', '));
  note(`${label} contrast`, result.map((item) => `${item.selector}=${item.ratio}`).join(' | '));
}

async function checkAriaAndFocus(page, label) {
  const data = await page.evaluate(() => {
    const scope = document.querySelector('[data-testid="training-account-select"]');
    const include = document.querySelector('.rating-include-stats input');
    const positiveTabindex = [...document.querySelectorAll('.rating-accounts-settings [tabindex], .training-account-scope [tabindex]')]
      .filter((node) => Number(node.getAttribute('tabindex')) > 0).length;
    const focusables = [...document.querySelectorAll('.rating-accounts-settings input, .rating-accounts-settings select, .rating-accounts-settings button, .rating-accounts-settings a')]
      .filter((node) => !node.disabled && node.offsetParent !== null)
      .map((node) => `${node.tagName.toLowerCase()}:${(node.innerText || node.getAttribute('aria-label') || node.name || '').trim().slice(0, 36)}`);
    return {
      scopeLabel: scope?.getAttribute('aria-label') || scope?.labels?.[0]?.innerText || '',
      includeLabel: include?.getAttribute('aria-label') || include?.labels?.[0]?.innerText || '',
      positiveTabindex,
      focusables
    };
  });
  if (data.scopeLabel) check(data.scopeLabel.toLowerCase().includes('scope'), `${label}: scope selector has an accessible name`, data.scopeLabel);
  check(data.includeLabel.toLowerCase().includes('include'), `${label}: include toggle has an accessible name`, data.includeLabel);
  check(data.positiveTabindex === 0, `${label}: no positive tabindex in account settings`, String(data.positiveTabindex));
  note(`${label} focus order`, data.focusables.join(' > '));

  const focus = await page.evaluate(() => {
    const scope = document.querySelector('[data-testid="training-account-select"]');
    if (!scope) return null;
    scope.focus();
    const style = getComputedStyle(scope);
    return {
      focusVisible: scope.matches(':focus-visible'),
      outlineWidth: style.outlineWidth,
      outlineStyle: style.outlineStyle,
      outlineColor: style.outlineColor
    };
  });
  if (focus) {
    check(focus.focusVisible && (focus.outlineWidth !== '0px' || focus.outlineStyle !== 'none'),
      `${label}: scope selector has a visible focus ring`, JSON.stringify(focus));
  }
  const toggleFocus = await page.evaluate(() => {
    const toggle = document.querySelector('[data-testid="rating-account-row"] input[type="checkbox"], .rating-account-row input[type="checkbox"]');
    if (!toggle) return null;
    toggle.focus();
    const style = getComputedStyle(toggle);
    return {
      focusVisible: toggle.matches(':focus-visible'),
      outlineWidth: style.outlineWidth,
      outlineStyle: style.outlineStyle,
      outlineColor: style.outlineColor
    };
  });
  if (toggleFocus) {
    check(toggleFocus.focusVisible && (toggleFocus.outlineWidth !== '0px' || toggleFocus.outlineStyle !== 'none'),
      `${label}: include toggle has a visible focus ring`, JSON.stringify(toggleFocus));
  }
}

async function checkScopeAria(page, label) {
  const data = await page.evaluate(() => {
    const scope = document.querySelector('[data-testid="training-account-select"]');
    const account = document.querySelector('[data-testid="account-selector"]');
    const time = document.querySelector('[data-testid="account-time-control"]');
    const history = document.querySelector('[data-testid="account-history-range"]');
    return {
      scope: scope?.getAttribute('aria-label') || scope?.labels?.[0]?.innerText || '',
      account: account?.labels?.[0]?.innerText || '',
      time: time?.labels?.[0]?.innerText || '',
      history: history?.labels?.[0]?.innerText || ''
    };
  });
  check(data.scope.toLowerCase().includes('scope'), `${label}: scope selector has an accessible name`, data.scope);
  check(data.account.toLowerCase().includes('account'), `${label}: account selector has an accessible name`, data.account);
  check(data.time.toLowerCase().includes('time'), `${label}: time-control selector has an accessible name`, data.time);
  check(data.history.toLowerCase().includes('history'), `${label}: history selector has an accessible name`, data.history);
  const focus = await page.evaluate(() => {
    const scope = document.querySelector('[data-testid="training-account-select"]');
    if (!scope) return null;
    scope.focus();
    const style = getComputedStyle(scope);
    return {
      focusVisible: scope.matches(':focus-visible'),
      outlineWidth: style.outlineWidth,
      outlineStyle: style.outlineStyle
    };
  });
  if (focus) {
    check(focus.focusVisible && (focus.outlineWidth !== '0px' || focus.outlineStyle !== 'none'),
      `${label}: scope selector has a visible focus ring`, JSON.stringify(focus));
  }
}

async function checkMotion(page, label) {
  const motion = await page.evaluate(() => {
    const button = document.querySelector('.rating-account-controls button, .account-section-head button');
    if (!button) return null;
    const style = getComputedStyle(button);
    return {
      transitionProperty: style.transitionProperty,
      transitionDuration: style.transitionDuration,
      transitionTimingFunction: style.transitionTimingFunction
    };
  });
  if (!motion) return;
  note(`${label} motion`, JSON.stringify(motion));
  check(motion.transitionDuration.includes('0.16s'), `${label}: account button press uses 160ms`, motion.transitionDuration);
  check(motion.transitionTimingFunction.includes('cubic-bezier'), `${label}: account button press uses the shared ease-out`, motion.transitionTimingFunction);
}

async function runScreenshots(browser) {
  for (const viewport of VIEWPORTS) {
    const suffix = String(viewport.width);

    {
      const { context, page } = await openPage(browser, viewport, { route: '/settings/accounts' });
      await page.waitForSelector('.rating-account-row');
      await page.waitForFunction(() => document.querySelectorAll('.rating-account-row').length === 3);
      await screenshot(page, 'settings-accounts-three-accounts');
      await screenshot(page, 'settings-add-account-form', '.rating-add-account');
      await checkNoOverflow(page, `${suffix} settings`);
      await measureTargets(page, `${suffix} settings`);
      await checkContrast(page, `${suffix} settings`);
      await checkAriaAndFocus(page, `${suffix} settings`);
      await checkMotion(page, `${suffix} settings`);
      await context.close();
    }

    for (const [name, route] of [['dashboard', '/dashboard'], ['dna', '/dna'], ['leaderboard', '/leaderboard'], ['account', '/account']]) {
      const { context, page } = await openPage(browser, viewport, { route });
      await page.waitForSelector('[data-testid="training-account-scope"]');
      await screenshot(page, `scope-${name}`, '[data-testid="training-account-scope"]');
      await screenshot(page, `${name}-page`);
      await checkNoOverflow(page, `${suffix} ${name}`);
      if (name === 'account') {
        await checkScopeAria(page, `${suffix} account`);
        await measureTargets(page, `${suffix} account`);
      }
      await context.close();
    }

    {
      const { context, page } = await openPage(browser, viewport, { route: '/account' });
      await page.waitForSelector('[data-testid="training-account-scope"]');
      const selectors = page.locator('.account-selectors select');
      await selectors.nth(0).selectOption('chesscom');
      await selectors.nth(1).selectOption('rapid');
      await page.waitForTimeout(120);
      await screenshot(page, 'combined-view', '.account-local');
      await screenshot(page, 'estimate-single-account-prompt', '.account-rating');
      await checkScopeAria(page, `${suffix} account views`);
      await page.selectOption('[data-testid="training-account-select"]', PRIMARY.id);
      await page.waitForTimeout(120);
      await screenshot(page, 'single-account-view', '.account-local');
      await checkNoOverflow(page, `${suffix} account views`);
      await context.close();
    }

    {
      const settings = settingsFor({ includeAlt: false });
      const { context, page } = await openPage(browser, viewport, { route: '/settings/accounts', settings });
      await page.waitForSelector('.rating-account-row');
      await screenshot(page, 'include-alt-off', `[data-testid="rating-account-${ALT.id}"]`);
      await checkNoOverflow(page, `${suffix} include off`);
      await context.close();
    }

    {
      const settings = settingsFor({ longLabels: true });
      const { context, page } = await openPage(browser, viewport, { route: '/settings/accounts', settings });
      await page.waitForSelector('.rating-account-row');
      await screenshot(page, 'long-labels-settings');
      await checkNoOverflow(page, `${suffix} long labels`);
      const row = await page.locator(`[data-testid="rating-account-${ALT.id}"]`).boundingBox();
      note(`${suffix} long label row`, row ? `${Math.round(row.width)}x${Math.round(row.height)}` : 'missing');
      await context.close();
    }
  }
}

async function runBehaviour(browser, viewport) {
  const { context, page } = await openPage(browser, viewport, { route: '/account' });
  await page.waitForSelector('[data-testid="training-account-scope"]');
  const pill = async () => (await page.locator('.rating-pill').innerText()).trim();
  const pillBefore = await pill();
  const scope = page.locator('[data-testid="training-account-select"]');
  const summary = page.locator('[data-testid="training-account-summary"]');
  const scopeOptions = await scope.locator('option').allInnerTexts();

  check(await summary.innerText() === 'From 2 accounts', 'scope: combined view starts from two accounts', await summary.innerText());
  check(scopeOptions.length === 4, 'scope: combined selector lists all included accounts', scopeOptions.join(' | '));
  check((await page.locator('.account-opening-list').innerText()).includes('Sicilian Defense'), 'opening rates: combined view includes both accounts');

  await page.goto(`${BASE}/dna`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="training-account-scope"]');
  const dnaBefore = await page.locator('.dna-grid').innerText();
  await page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="training-account-scope"]');
  const weakestBefore = await page.locator('.dash-weak-list').innerText();

  await page.goto(`${BASE}/settings/accounts`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.rating-account-row');
  const altRow = page.locator(`[data-testid="rating-account-${ALT.id}"]`);
  const include = altRow.getByRole('checkbox');
  check(await include.isChecked(), 'include toggle: alt starts included');
  await include.uncheck();
  await page.waitForFunction((id) => {
    const settings = JSON.parse(localStorage.getItem('openchesscoach.ratingSettings') || '{}');
    const account = settings.accounts?.find((item) => item.id === id);
    return account?.includeInStats === false;
  }, ALT.id);
  check(await include.isChecked() === false, 'include toggle: alt is excluded');
  check((await pill()).includes('Primary 1450 · Rapid'), 'pill: unchanged after excluding alt', await pill());

  await page.goto(`${BASE}/dna`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="training-account-scope"]');
  const dnaAfter = await page.locator('.dna-grid').innerText();
  check(dnaAfter !== dnaBefore, 'DNA: excluding alt changes the evidence report', `${dnaBefore.slice(0, 80)} -> ${dnaAfter.slice(0, 80)}`);
  check((await page.locator('[data-testid="training-account-summary"]').innerText()) === 'From Primary', 'DNA: excluded alt leaves the primary scope');
  check((await page.locator('[data-testid="training-account-summary"]').innerText()).includes('From Primary'), 'DNA: summary names the remaining account');

  await page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="training-account-scope"]');
  const weakestAfter = await page.locator('.dash-weak-list').innerText();
  check(weakestAfter !== weakestBefore, 'weakest-first: excluding alt changes the weakest-first values', `${weakestBefore.slice(0, 80)} -> ${weakestAfter.slice(0, 80)}`);
  check((await page.locator('[data-testid="training-account-summary"]').innerText()) === 'From Primary', 'weakest-first: primary-only scope is visible');

  await page.goto(`${BASE}/account`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="training-account-scope"]');
  const openingsAfter = await page.locator('.account-opening-list').innerText();
  check(openingsAfter.includes('Italian Game'), 'opening rates: primary-only view keeps the primary opening');
  check(!openingsAfter.includes('Sicilian Defense'), 'opening rates: primary-only view removes the excluded alt opening');
  check((await page.locator('[data-testid="training-account-summary"]').innerText()) === 'From Primary', 'opening rates: primary-only scope is visible');

  await page.goto(`${BASE}/settings/accounts`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.rating-account-row');
  await page.locator(`[data-testid="rating-account-${ALT.id}"]`).getByRole('checkbox').check();
  await page.waitForFunction((id) => JSON.parse(localStorage.getItem('openchesscoach.ratingSettings') || '{}').accounts?.find((item) => item.id === id)?.includeInStats !== false, ALT.id);

  await page.goto(`${BASE}/account`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="training-account-scope"]');
  await scope.selectOption(PRIMARY.id);
  await page.waitForTimeout(120);
  check((await summary.innerText()) === 'Only Primary', 'scope: primary single-account view', await summary.innerText());
  check((await page.locator('.account-opening-list').innerText()).includes('Italian Game'), 'scope: primary view keeps its opening');
  check(!(await page.locator('.account-opening-list').innerText()).includes('Sicilian Defense'), 'scope: primary view removes the alt opening');
  check((await pill()).includes('Primary 1450 · Rapid'), 'pill: unchanged for the primary scope', await pill());

  await scope.selectOption(ALT.id);
  await page.waitForTimeout(120);
  check((await summary.innerText()) === 'Only Alt', 'scope: alt single-account view', await summary.innerText());
  check((await page.locator('.account-opening-list').innerText()).includes('Sicilian Defense'), 'scope: alt view keeps its opening');
  check((await pill()).includes('Primary 1450 · Rapid'), 'pill: unchanged for the alt scope', await pill());

  await scope.selectOption(LICHESS.id);
  await page.waitForTimeout(120);
  check((await summary.innerText()) === 'Only Lichess', 'scope: Lichess single-account view', await summary.innerText());
  check(await page.locator('.account-opening-list').count() === 0, 'scope: Lichess has no local game openings');
  check((await pill()).includes('Primary 1450 · Rapid'), 'pill: unchanged for the Lichess scope', await pill());

  await scope.selectOption('all');
  await page.waitForTimeout(120);
  check((await summary.innerText()) === 'From 2 accounts', 'scope: combined view returns to both accounts', await summary.innerText());
  check((await pill()).includes('Primary 1450 · Rapid'), 'pill: unchanged when returning to combined scope', await pill());
  check(pillBefore.includes('Primary 1450 · Rapid'), 'pill: initial source is the primary account', pillBefore);
  await context.close();
}

async function runMotion(browser, viewport) {
  const { context, page } = await openPage(browser, viewport, { route: '/account' });
  await page.waitForSelector('[data-testid="training-account-scope"]');
  const button = page.locator('.account-section-head button').first();
  await button.scrollIntoViewIfNeeded();
  const box = await button.boundingBox();
  if (box) {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(220);
    const pressed = await button.evaluate((node) => getComputedStyle(node).scale);
    await page.mouse.up();
    check(pressed === '0.97', 'motion: account button presses to 0.97', pressed);
  }
  await context.close();

  const reduced = await openPage(browser, viewport, { route: '/account', reducedMotion: 'reduce' });
  await reduced.page.waitForSelector('[data-testid="training-account-scope"]');
  const reducedButton = reduced.page.locator('.account-section-head button').first();
  const reducedBox = await reducedButton.boundingBox();
  if (reducedBox) {
    await reduced.page.mouse.move(reducedBox.x + reducedBox.width / 2, reducedBox.y + reducedBox.height / 2);
    await reduced.page.mouse.down();
    const pressed = await reducedButton.evaluate((node) => getComputedStyle(node).scale);
    const transition = await reducedButton.evaluate((node) => getComputedStyle(node).transitionDuration);
    await reduced.page.mouse.up();
    check(pressed === 'none' || pressed === '1', 'motion: reduced motion disables the press scale', pressed);
    check(Number.parseFloat(transition) <= 0.01, 'motion: reduced motion clamps transitions', transition);
  }
  await reduced.context.close();

  const mobile = await openPage(browser, viewport, { route: '/account', mobile: true });
  await mobile.page.waitForSelector('[data-testid="training-account-scope"]');
  const media = await mobile.page.evaluate(() => matchMedia('(hover: hover) and (pointer: fine)').matches);
  check(media === false, 'motion: touch context disables fine-hover media', String(media));
  await mobile.context.close();
}

const browser = await chromium.launch();
try {
  await runScreenshots(browser);
  await runBehaviour(browser, VIEWPORTS[0]);
  await runMotion(browser, VIEWPORTS[0]);
} finally {
  await browser.close();
}

if (failures.length) {
  console.log(`\nACCOUNT UI CHECK FAILED (${failures.length})`);
  failures.forEach((failure) => console.log(`- ${failure}`));
  process.exit(1);
}
console.log(`\nACCOUNT UI CHECK PASSED — screenshots in ${path.relative(process.cwd(), OUT)}`);
