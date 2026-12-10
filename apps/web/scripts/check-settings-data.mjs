#!/usr/bin/env node
// Settings privacy controls: export/import sanitization and account-data clear.
//
//   BASE=http://127.0.0.1:5199 node scripts/check-settings-data.mjs

import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE || 'http://127.0.0.1:5199';
const OUT = path.join(here, '..', 'screenshots', 'settings-data');
mkdirSync(OUT, { recursive: true });

const NOW = Date.now();
const ACCOUNT = {
  id: 'chesscom:privacy_fixture', provider: 'chesscom', username: 'privacy_fixture',
  label: 'Privacy fixture', tag: 'primary', includeInStats: true
};
const SETTINGS = { accounts: [ACCOUNT], primaryId: ACCOUNT.id, timeControl: 'rapid', statsScope: 'all' };
const CACHE = {
  [ACCOUNT.id]: {
    provider: 'chesscom', username: ACCOUNT.username, ratings: { rapid: 1711 },
    stats: {}, history: { rapid: [{ date: NOW - 86_400_000, rating: 1711, privateCacheMarker: 'PRIVATE-CACHE-MARKER' }] },
    months: {}, archiveUrls: [], lastSynced: NOW, profileUrl: ''
  }
};
const PROGRESS = {
  rating: 1666, attempts: 2, correct: 1, solved: {}, solveTimes: [], daily: {},
  woodpeckerCycle: 1, woodpeckerComplete: false, woodpeckerCyclesCompleted: 0
};

const failures = [];
const check = (condition, label, detail = '') => {
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!condition) failures.push(`${label}${detail ? ` — ${detail}` : ''}`);
};

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
page.setDefaultTimeout(20_000);
await page.route('https://api.chess.com/**', (route) => route.abort());
await page.route('https://lichess.org/**', (route) => route.abort());
await page.route('**/api/health', (route) => route.fulfill({
  status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, engine: { workers: 2 } })
}));
await page.addInitScript(({ settings, cache, progress }) => {
  localStorage.clear();
  localStorage.setItem('openchesscoach.ratingSettings', JSON.stringify(settings));
  localStorage.setItem('openchesscoach.ratingCache', JSON.stringify(cache));
  localStorage.setItem('openchesscoach.lichessToken', 'PRIVATE-LICHESS-TOKEN');
  localStorage.setItem('openchesscoach.lichessUsername', 'private_lichess_user');
  localStorage.setItem('openchesscoach.import', JSON.stringify({ source: 'chesscom', username: 'private_import_name', count: '20' }));
  localStorage.setItem('openchesscoach.trainingProgress', JSON.stringify(progress));
  localStorage.setItem('openchesscoach.library', JSON.stringify([]));
}, { settings: SETTINGS, cache: CACHE, progress: PROGRESS });

await page.goto(`${BASE}/settings/accounts`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('[data-testid="settings-data-panel"]');
await page.waitForSelector('.rating-account-row');
await page.screenshot({ path: path.join(OUT, 'settings-data-1440.png'), fullPage: true });

const panel = await page.locator('[data-testid="settings-data-panel"]').innerText();
check(panel.includes('Export settings') && panel.includes('Import settings') && panel.includes('Clear all account data'),
  'privacy controls are visible in Settings > Accounts');
check(panel.includes('never tokens, API keys, rating caches'), 'the export scope is explained before downloading');

const downloadPromise = page.waitForEvent('download');
await page.getByTestId('settings-export').click();
const download = await downloadPromise;
const downloadPath = await download.path();
const exportedText = readFileSync(downloadPath, 'utf8');
const exported = JSON.parse(exportedText);
check(exported.format === 'openchesscoach-settings' && exported.version === 1, 'export uses the versioned settings format');
check(exported.accounts.accounts.some((account) => account.username === 'privacy_fixture'), 'export includes the public account configuration');
check(exported.navigation?.items?.length > 0, 'export includes the navigation layout');
check(!exportedText.includes('PRIVATE-LICHESS-TOKEN'), 'export excludes the Lichess token');
check(!exportedText.includes('PRIVATE-CACHE-MARKER'), 'export excludes rating cache/history data');
check(!exportedText.includes('private_import_name'), 'export excludes the import-form username preference');
check(download.suggestedFilename() === 'openchesscoach-settings.json', 'export has a stable local filename', download.suggestedFilename());

const imported = {
  ...exported,
  navigation: {
    ...exported.navigation,
    grid: { ...exported.navigation.grid, size: 12 },
    folders: exported.navigation.folders.map((folder, index) => index === 0 ? { ...folder, name: 'Imported Training' } : folder)
  },
  accounts: {
    accounts: [{ provider: 'lichess', username: 'imported_public', label: 'Imported public', tag: 'other', includeInStats: true }],
    primaryId: 'lichess:imported_public',
    timeControl: 'blitz',
    statsScope: 'all'
  }
};
await page.getByTestId('settings-import-file').setInputFiles({
  name: 'openchesscoach-settings.json',
  mimeType: 'application/json',
  buffer: Buffer.from(JSON.stringify(imported))
});
await page.waitForFunction(() => document.querySelector('.rating-account-row')?.textContent.includes('imported_public'));
await page.waitForTimeout(250);
const importedState = await page.evaluate(() => ({
  settings: JSON.parse(localStorage.getItem('openchesscoach.ratingSettings') || '{}'),
  nav: JSON.parse(localStorage.getItem('openchesscoach.navLayout') || '{}')
}));
check(importedState.settings.accounts?.length === 1 && importedState.settings.accounts[0].username === 'imported_public',
  'import applies the sanitized public account');
check(importedState.settings.timeControl === 'blitz', 'import applies the account time-control setting');
check(importedState.nav.grid?.size === 12, 'import applies the navigation grid');
check(importedState.nav.folders?.some((folder) => folder.name === 'Imported Training'), 'import applies navigation folder names');
check((await page.locator('[data-testid="settings-data-panel"]').innerText()).includes('Settings imported'), 'import reports success');

await page.getByTestId('settings-clear-account-data').click();
await page.waitForSelector('[data-testid="settings-clear-confirm"]');
const confirmText = await page.locator('.settings-data-confirm').innerText();
check(confirmText.includes('Lichess study token') && confirmText.includes('cached ratings and history'), 'clear confirmation names what will be removed');
await page.getByTestId('settings-clear-confirm').click();
await page.waitForFunction(() => !document.querySelector('.rating-account-row'));
const cleared = await page.evaluate(() => ({
  settings: JSON.parse(localStorage.getItem('openchesscoach.ratingSettings') || '{}'),
  cache: JSON.parse(localStorage.getItem('openchesscoach.ratingCache') || '{}'),
  token: localStorage.getItem('openchesscoach.lichessToken'),
  sessionToken: sessionStorage.getItem('openchesscoach.lichessToken'),
  tokenCopies: Object.keys(localStorage).filter((key) => (localStorage.getItem(key) || '').includes('PRIVATE-LICHESS-TOKEN')),
  lichessUser: localStorage.getItem('openchesscoach.lichessUsername'),
  importPref: localStorage.getItem('openchesscoach.import'),
  progress: JSON.parse(localStorage.getItem('openchesscoach.trainingProgress') || '{}'),
  library: localStorage.getItem('openchesscoach.library')
}));
check(!cleared.settings.accounts?.length, 'clear removes connected usernames');
check(Object.keys(cleared.cache).length === 0, 'clear removes cached ratings and history');
check(cleared.token === null && cleared.lichessUser === null, 'clear removes the optional Lichess account and token');
check(cleared.sessionToken === null && cleared.tokenCopies.length === 0, 'clear leaves no Lichess token copy in local or session storage');
check(cleared.importPref === null, 'clear removes the import-form username preference');
check(cleared.progress.rating === 1666, 'clear leaves training progress intact');
check(cleared.library !== null, 'clear leaves the saved review library intact');
check((await page.locator('[data-testid="settings-data-panel"]').innerText()).includes('Account data cleared'), 'clear reports success');

const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
check(overflow <= 0, 'privacy panel has no horizontal overflow', String(overflow));
await page.screenshot({ path: path.join(OUT, 'settings-data-cleared-1440.png'), fullPage: true });

await context.close();
await browser.close();
if (failures.length) {
  console.error(`SETTINGS DATA CHECK FAILED (${failures.length})`);
  for (const failure of failures) console.error(`  ${failure}`);
  process.exit(1);
}
console.log(`\nSETTINGS DATA CHECK PASSED — screenshots in ${path.relative(process.cwd(), OUT)}`);
