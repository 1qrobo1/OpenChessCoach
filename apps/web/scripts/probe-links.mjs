#!/usr/bin/env node
// probe:links — verification for the "More resources" external links. TEXT
// ONLY (no screenshots): checks that every external anchor is a plain
// https://lichess.org link with no query string, opens in a new tab with
// rel="noopener noreferrer", shows the visible "Opens lichess.org" hint with
// an icon, that the pages embed no iframes, that nothing requests lichess.org
// during page loads (plus a hard route-abort tripwire so any attempt fails
// loudly), and that the Settings "Show external links" toggle (default on,
// persisted via the existing local settings mechanism) hides and restores
// every link.
//
// Run with: npm run probe:links   (from apps/web)

import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
// WEB_PORT (default 5173) / API_PORT (default 5000) keep parallel checkouts
// from colliding; LAYOUT_WEB_URL / LAYOUT_API_URL still override the full URL.
const webPort = Number(process.env.WEB_PORT || 5173);
const apiPort = Number(process.env.API_PORT || 5000);
const webUrl = process.env.LAYOUT_WEB_URL || `http://127.0.0.1:${webPort}`;
const apiUrl = process.env.LAYOUT_API_URL || `http://127.0.0.1:${apiPort}`;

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
  const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], shell: false });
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
    started.push(startProcess(process.execPath, ['src/server.js'], path.join(root, 'apps', 'api'), 'api', { API_PORT: String(apiPort) }));
  } else {
    console.log(`Connecting to running API server at ${apiUrl}`);
  }
  if (!(await probe(webUrl))) {
    console.log(`Starting Vite dev server on ${webUrl} ...`);
    const viteBin = path.join(path.dirname(require.resolve('vite/package.json')), 'bin', 'vite.js');
    started.push(startProcess(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', String(webPort)], path.join(here, '..'), 'web'));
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

const failures = [];
const servers = await ensureServers();
try {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    // React logs its format specifiers literally for the intentional
    // chessground-style <piece> element; that warning is benign.
    if (/The tag <.+?> is unrecognized in this browser\./.test(message.text())) return;
    consoleErrors.push(message.text());
  });
  const requests = [];
  page.on('request', (request) => requests.push(request.url()));
  // Tripwire: abort anything that even attempts to reach lichess.org — the
  // request still appears in the log above, so violations are detectable.
  await page.route(/lichess\.org/, (route) => route.abort());

  let requestMark = 0;
  const loadPage = async (routePath) => {
    requestMark = requests.length;
    await page.goto(`${webUrl}${routePath}`, { waitUntil: 'networkidle', timeout: 60_000 });
    await page.waitForTimeout(400);
    return requests.slice(requestMark).filter((url) => /lichess\.org/.test(url));
  };
  const readLinks = () => page.evaluate(() => [...document.querySelectorAll('[data-testid="external-link"]')].map((element) => ({
    href: element.getAttribute('href'),
    target: element.getAttribute('target'),
    rel: element.getAttribute('rel'),
    text: element.textContent,
    icon: Boolean(element.querySelector('svg'))
  })));
  // Count links inside one container only (the sidebar renders its own links
  // on every page, so document-wide counts would mix them together).
  const countLinksIn = (selector) => page.evaluate((scope) => document.querySelectorAll(`${scope} [data-testid="external-link"]`).length, selector);
  const iframeCount = () => page.evaluate(() => document.querySelectorAll('iframe').length);
  const verifyLinks = (label, links) => {
    for (const link of links) {
      if (!/^https:\/\/lichess\.org\//.test(link.href || '')) failures.push(`${label}: href ${link.href} is not a plain https://lichess.org URL`);
      if (String(link.href || '').includes('?')) failures.push(`${label}: href ${link.href} carries a query string`);
      if (link.target !== '_blank') failures.push(`${label}: href ${link.href} target="${link.target}"`);
      const rel = link.rel || '';
      if (!/\bnoopener\b/.test(rel) || !/\bnoreferrer\b/.test(rel)) failures.push(`${label}: href ${link.href} rel="${rel}"`);
      if (!String(link.text || '').includes('Opens lichess.org')) failures.push(`${label}: href ${link.href} lacks the visible "Opens lichess.org" hint`);
      if (!link.icon) failures.push(`${label}: href ${link.href} lacks the external-link icon`);
    }
  };

  // --- More resources page ---
  let lichessRequests = await loadPage('/resources');
  let links = await readLinks();
  const groups = await page.evaluate(() => [...document.querySelectorAll('[data-testid="resources-group"]')].map((element) => element.getAttribute('data-group')));
  console.log(`resources page: ${await countLinksIn('[data-testid="resources-page"]')} links in groups [${groups}] (plus ${links.length - await countLinksIn('[data-testid="resources-page"]')} sidebar links), lichess.org requests during load: ${lichessRequests.length}`);
  verifyLinks('resources', links);
  if (await countLinksIn('[data-testid="resources-page"]') !== 14) failures.push(`resources page should render all 14 links, found ${await countLinksIn('[data-testid="resources-page"]')}`);
  if (groups.join(',') !== 'puzzles,learn,openings,tools') failures.push(`resources groups [${groups}] expected [puzzles,learn,openings,tools]`);
  if (await iframeCount()) failures.push('resources page embeds an iframe');
  if (lichessRequests.length) failures.push(`resources page load requested lichess.org: ${lichessRequests.join(', ')}`);

  // --- Puzzles page card (local puzzle features untouched) ---
  lichessRequests = await loadPage('/puzzles');
  links = await readLinks();
  console.log(`puzzles page: ${await countLinksIn('[data-testid="puzzles-external-card"]')} card links (plus sidebar links), lichess.org requests during load: ${lichessRequests.length}`);
  verifyLinks('puzzles', links);
  if (await countLinksIn('[data-testid="puzzles-external-card"]') !== 6) failures.push(`puzzles card should render 6 links, found ${await countLinksIn('[data-testid="puzzles-external-card"]')}`);
  if (await iframeCount()) failures.push('puzzles page embeds an iframe');
  if (lichessRequests.length) failures.push(`puzzles page load requested lichess.org: ${lichessRequests.join(', ')}`);

  // The old sidebar is not part of the top-bar workspace shell, so there are
  // no "In the meantime" blocks to inspect here. The page cards above remain
  // the current external-link surface.
  console.log('sidebar: absent in the top-bar workspace shell (no sidebar links)');

  // --- Settings toggle: default on, persists, hides and restores every link ---
  await page.goto(`${webUrl}/settings`, { waitUntil: 'networkidle', timeout: 60_000 });
  await page.getByRole('button', { name: 'Appearance', exact: true }).click();
  const toggle = page.getByTestId('external-links-toggle');
  const initiallyChecked = await toggle.isChecked();
  console.log(`settings: "Show external links" default checked=${initiallyChecked}`);
  if (initiallyChecked !== true) failures.push('"Show external links" must default to on');
  await toggle.uncheck();
  await page.waitForTimeout(300);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('openchesscoach.interactionPreferences') || '{}'));
  console.log(`stored preference after toggling off: ${JSON.stringify(stored)}`);
  if (stored.externalLinks !== false) failures.push('toggling off must persist externalLinks=false via the existing local settings mechanism');
  await loadPage('/resources');
  if ((await readLinks()).length !== 0) failures.push('links must be hidden on the resources page when the toggle is off');
  if (!await page.locator('[data-testid="resources-hidden"]').count()) failures.push('resources page should show the hidden note when the toggle is off');
  await loadPage('/puzzles');
  if ((await readLinks()).length !== 0) failures.push('links must be hidden on the puzzles page when the toggle is off');
  const meantimeAfterHide = await page.locator('[data-testid="nav-meantime"]').count();
  if (meantimeAfterHide !== 0) failures.push('sidebar in-the-meantime links must be hidden when the toggle is off');
  await page.goto(`${webUrl}/settings`, { waitUntil: 'networkidle', timeout: 60_000 });
  await page.getByRole('button', { name: 'Appearance', exact: true }).click();
  await toggle.check();
  await page.waitForTimeout(300);
  await loadPage('/resources');
  const restored = await countLinksIn('[data-testid="resources-page"]');
  console.log(`after re-enabling: resources page shows ${restored} links`);
  if (restored !== 14) failures.push(`re-enabling the toggle must restore the links (found ${restored})`);

  console.log(`\nconsole errors: ${consoleErrors.length ? consoleErrors.join(' | ') : 'none'}`);
  if (consoleErrors.length) failures.push('console errors present');
  await browser.close();
} finally {
  for (const server of servers) if (!server.killed) server.kill();
}

if (failures.length) {
  console.log(`\nPROBE FAILED (${failures.length}):`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
}
console.log('\nPROBE PASSED');
