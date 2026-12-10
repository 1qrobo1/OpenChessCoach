// Genuine-interaction check for the report card page.
//
// Drives a real Chromium with real pointer and keyboard events (no forced DOM
// clicks, no synthetic dispatchEvent) and records what actually happened:
// the sidebar entry, a filter click, a keyboard-activated evidence toggle, the
// clipboard action, and responsive layout at phone width.
//
// Usage: node scripts/report-card-ui-check.mjs [baseUrl]
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const base = process.argv[2] || 'http://127.0.0.1:5173';
const outDir = path.join(process.cwd(), '.report-card-ui');
mkdirSync(outDir, { recursive: true });

const results = { base, steps: [], consoleErrors: [] };
const step = (name, data) => results.steps.push({ name, ...data });
const settle = (page) => page.waitForFunction(() => !document.body.innerText.includes('Building the report card'), null, { timeout: 30000 });

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, permissions: ['clipboard-read', 'clipboard-write'] });
const page = await context.newPage();
page.on('console', (message) => { if (message.type() === 'error') results.consoleErrors.push(message.text().slice(0, 200)); });
page.on('pageerror', (error) => results.consoleErrors.push(`pageerror: ${error.message.slice(0, 200)}`));

try {
  // 1. Reach the page the way a user does: click the sidebar entry.
  await page.goto(`${base}/review`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Report card', exact: true }).click();
  await page.getByRole('heading', { name: 'Six skills, measured from your own games.' }).waitFor({ timeout: 20000 });
  await settle(page);
  step('sidebar navigation', { url: new URL(page.url()).pathname, title: await page.title() });

  const readGames = async () => (await page.locator('.rc-summary .metric').first().innerText()).replace(/\s+/g, ' ');
  const allGames = await readGames();
  step('dimensions rendered', { cards: await page.locator('[data-dimension]').count(), metric: allGames });

  // 2. Pointer click on a filter, waiting on the network response it triggers.
  await Promise.all([
    page.waitForResponse((response) => response.url().includes('/api/report-card?') && response.url().includes('timeControl=blitz')),
    page.getByRole('button', { name: 'Blitz', exact: true }).click()
  ]);
  await settle(page);
  step('time-control filter', {
    before: allGames,
    after: await readGames(),
    ariaPressed: await page.getByRole('button', { name: 'Blitz', exact: true }).getAttribute('aria-pressed')
  });

  // 3. Evidence list is genuinely collapsed until the toggle is activated.
  const collapsed = await page.evaluate(() => {
    const list = document.querySelector('.rc-evidence-list');
    const items = [...list.querySelectorAll('.rc-evidence')];
    return {
      hiddenAttribute: list.hasAttribute('hidden'),
      display: getComputedStyle(list).display,
      visibleItems: items.filter((node) => node.getBoundingClientRect().height > 0).length
    };
  });
  step('evidence collapsed by default', collapsed);

  // 4. Keyboard activation: Tab from the toggle's previous sibling is not
  //    needed, but focus + Enter is a real keyboard path, not a synthetic click.
  const toggle = page.getByRole('button', { name: /^Show evidence \(\d+\)$/ }).first();
  await toggle.focus();
  const focusedLabel = await page.evaluate(() => document.activeElement?.textContent?.trim() || null);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => {
    const button = document.querySelector('[aria-controls^="rc-evidence-"]');
    return button?.getAttribute('aria-expanded') === 'true';
  }, null, { timeout: 5000 }).catch(() => {});
  const expanded = await page.evaluate(() => {
    const button = document.querySelector('[aria-controls^="rc-evidence-"]');
    const list = document.querySelector('.rc-evidence-list');
    return {
      ariaExpanded: button?.getAttribute('aria-expanded'),
      label: button?.textContent?.trim(),
      hiddenAttribute: list.hasAttribute('hidden'),
      visibleItems: [...list.querySelectorAll('.rc-evidence')].filter((node) => node.getBoundingClientRect().height > 0).length
    };
  });
  step('evidence toggle by keyboard', { focusedLabel, ...expanded });

  // 5. Copy FEN through a real pointer click.
  await page.getByRole('button', { name: 'Copy FEN' }).first().click();
  const status = page.getByRole('status').filter({ hasText: /Copied|Copy blocked/ }).first();
  await status.waitFor({ timeout: 5000 });
  let clipboard = null;
  try { clipboard = (await page.evaluate(() => navigator.clipboard.readText())).slice(0, 40); } catch (_error) { clipboard = 'unreadable'; }
  step('copy FEN', { status: await status.innerText(), clipboardPrefix: clipboard });

  // 6. Desktop capture with every filter reset.
  await Promise.all([
    page.waitForResponse((response) => response.url().includes('timeControl=all')),
    page.getByRole('button', { name: 'All', exact: true }).click()
  ]);
  await settle(page);
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(outDir, 'desktop.png'), fullPage: true });

  // 7. Phone width: no page-level horizontal overflow.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(400);
  const layout = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const offenders = [...document.querySelectorAll('body *')]
      .map((node) => ({ tag: node.tagName, cls: String(node.className).slice(0, 32), right: Math.round(node.getBoundingClientRect().right) }))
      .filter((node) => node.right > width + 1)
      .slice(0, 5);
    return {
      clientWidth: width,
      scrollWidth: document.documentElement.scrollWidth,
      columns: getComputedStyle(document.querySelector('.rc-grid')).gridTemplateColumns,
      offenders
    };
  });
  await page.screenshot({ path: path.join(outDir, 'mobile.png'), fullPage: false });
  step('mobile layout', layout);
} catch (error) {
  results.failure = error.message;
} finally {
  writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(results, null, 2));
  await browser.close();
}

console.log(JSON.stringify(results, null, 2));
process.exit(results.failure ? 1 : 0);
