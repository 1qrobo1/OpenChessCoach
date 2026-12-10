// End-to-end check for Report card practice: real mouse, keyboard and touch.
//
// It seeds an ordinary training history, runs a full report set, and then proves
// the two stores stayed separate: puzzle rating/attempts/history must be exactly
// what they were, while report practice has its own records with game provenance.
// Every answer played is the recommendation stored with the position (read from
// /api/report-card), never invented, and no engine endpoint is called.
//
// Usage: node scripts/report-practice-ui-check.mjs [baseUrl]
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildReportPracticeQueue } from '../src/state/report-practice.js';

const base = process.argv[2] || 'http://127.0.0.1:5173';
const docs = path.resolve(process.cwd(), '..', '..', 'docs', 'report-card');
mkdirSync(docs, { recursive: true });

const TRAINING_SEED = {
  rating: 1500,
  attempts: 7,
  correct: 5,
  solved: { 'woodpecker-public-9': true },
  solveTimes: [{ seconds: 12, at: 1700000000000, key: 'woodpecker-public-9', mode: 'woodpecker' }],
  daily: {},
  woodpeckerCycle: 1,
  woodpeckerCyclesCompleted: 0,
  woodpeckerComplete: false
};
const PUBLIC_POOL = [{
  puzzleKey: 'woodpecker-public-test',
  prevFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  answerUci: 'e2e4',
  san: 'e4',
  color: 'w',
  moveNumber: 1,
  source: 'Seeded public position'
}];

const results = { base, steps: [], engineRequests: [], consoleErrors: [], trainingAfter: null, reportAfter: null };
const ENGINE_ENDPOINTS = /\/api\/(analyze|stream|review|engine)/;
const step = (name, data = {}) => results.steps.push({ name, ...data });

async function seedStorage(context, extra = {}) {
  await context.addInitScript(({ training, pool }) => {
    localStorage.setItem('openchesscoach.trainingProgress', JSON.stringify(training));
    if (pool) localStorage.setItem('openchesscoach.publicPuzzlePositions', JSON.stringify(pool));
  }, { training: TRAINING_SEED, pool: extra.pool || null });
}

async function stored(page) {
  return page.evaluate(() => ({
    training: JSON.parse(localStorage.getItem('openchesscoach.trainingProgress') || 'null'),
    report: JSON.parse(localStorage.getItem('openchesscoach.reportPracticeProgress') || 'null')
  }));
}

// Expand dimension cards until a drillable position is offered, then describe the
// set exactly as the page will build it (clicked position first).
async function findDrillable(page) {
  // The heading renders before the report document arrives, and an SPA return to
  // the page has no network-idle wait, so wait for the cards themselves.
  await page.locator('[data-dimension]').first().waitFor({ timeout: 20000 });
  let firstEnabled = null;
  let dimensionId = null;
  for (const card of await page.locator('[data-dimension]').all()) {
    const toggle = card.getByRole('button', { name: /^Show evidence \(\d+\)$/ });
    if (await toggle.count()) {
      await toggle.first().click();
      // The evidence list is revealed by a state update, so wait for it before
      // asking whether its buttons are visible.
      await card.locator('.rc-evidence-list').first().waitFor({ state: 'visible', timeout: 2000 }).catch(() => {});
    }
    const button = card.getByRole('button', { name: 'Practice this position' }).first();
    if (await button.count() && await button.isVisible() && await button.isEnabled()) {
      firstEnabled = button;
      dimensionId = await card.getAttribute('data-dimension');
      break;
    }
  }
  assert.ok(firstEnabled, 'no drillable position was offered');
  const player = await page.getByLabel('Player', { exact: true }).inputValue();
  const payload = await (await page.request.get(`${base}/api/report-card?player=${encodeURIComponent(player)}&timeControl=all&period=all&recent=10`)).json();
  const evidence = payload.dimensions.find((dimension) => dimension.id === dimensionId)?.evidence || [];
  const clicked = evidence.find((item) => item.fen && item.engineBestMove);
  assert.ok(clicked, 'no drillable evidence row found');
  const queue = buildReportPracticeQueue(evidence, {
    preferredKey: `report-${clicked.gameKey}-${clicked.ply}`,
    dimensionId
  });
  assert.ok(queue.ok, queue.reason);
  return { firstEnabled, dimensionId, queue };
}

async function playMove(page, uci, how) {
  const from = uci.slice(0, 2);
  const to = uci.slice(2, 4);
  for (const square of [from, to]) {
    const target = page.locator(`[data-square="${square}"]`);
    if (how === 'touch') await target.tap(); else await target.click();
  }
  const promote = page.getByRole('button', { name: 'Promote to Queen' });
  if (await promote.count() && await promote.isVisible()) await promote.click();
}

async function runSet(page, { how, screenshot }) {
  const { firstEnabled, dimensionId, queue } = await findDrillable(page);
  const positions = queue.positions;
  step('set offered', { dimensionId, positions: positions.map((item) => item.puzzleKey) });

  await firstEnabled.focus();
  if (how === 'touch') await firstEnabled.tap();
  else await page.keyboard.press('Enter');
  await page.getByRole('heading', { name: 'Report card practice.' }).waitFor({ timeout: 15000 });
  step('drill opened', { how, url: new URL(page.url()).pathname });

  assert.equal(await page.locator('.puzzle-rating').count(), 0, 'report practice must not show the puzzle rating');

  for (let index = 0; index < positions.length; index += 1) {
    const expected = positions[index];
    const turnLabel = (await page.locator('.puzzle-coach .eyebrow').first().innerText()).toLowerCase();
    const expectedTurn = expected.color === 'w' ? 'white' : 'black';
    assert.ok(turnLabel.includes(expectedTurn), `side to move mismatch at position ${index + 1}: ${turnLabel}`);
    const meta = (await page.locator('.training-meta').first().innerText()).replace(/\s+/g, ' ');
    assert.ok(meta.includes(`Position ${index + 1} of ${positions.length}`), meta);

    await playMove(page, expected.answerUci, how);
    await page.locator('.success').first().waitFor({ timeout: 8000 });
    const successText = (await page.locator('.success').first().innerText()).replace(/\s+/g, ' ');
    assert.ok(!/rating/i.test(successText), `report success must not mention rating: ${successText}`);
    assert.match(successText, /stored/i, successText);

    const nextLabel = index === positions.length - 1 ? 'Finish set' : 'Next position';
    const next = page.getByRole('button', { name: nextLabel });
    assert.equal(await next.count(), 1, `${nextLabel} button missing`);
    if (how === 'touch') await next.tap(); else await next.click();
  }

  const complete = page.locator('.report-complete');
  await complete.waitFor({ timeout: 8000 });
  const completeText = (await complete.innerText()).replace(/\s+/g, ' ');
  step('set completed', { text: completeText.slice(0, 180) });
  assert.ok(completeText.includes(`${positions.length} of ${positions.length}`), completeText);
  assert.match(completeText, /did not change your puzzle rating/i);
  if (screenshot) await page.screenshot({ path: path.join(docs, screenshot) });
  return { dimensionId, positions };
}

const browser = await chromium.launch();
try {
  // ---- desktop: mouse + keyboard, plus the isolation proof -------------------
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await seedStorage(desktop);
  const page = await desktop.newPage();
  page.on('request', (request) => { if (ENGINE_ENDPOINTS.test(request.url())) results.engineRequests.push(request.url()); });
  page.on('console', (message) => { if (message.type() === 'error') results.consoleErrors.push(message.text().slice(0, 160)); });
  page.on('pageerror', (error) => results.consoleErrors.push(`pageerror: ${error.message.slice(0, 160)}`));

  await page.goto(`${base}/report`, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'Six skills, measured from your own games.' }).waitFor({ timeout: 20000 });
  const drilled = await runSet(page, { how: 'mouse', screenshot: 'practice-set-complete.png' });

  const afterDrills = await stored(page);
  assert.deepEqual(afterDrills.training, TRAINING_SEED, 'report drills changed ordinary training progress');
  assert.equal(afterDrills.report.rating, undefined);
  assert.equal(afterDrills.report.attempts, drilled.positions.length);
  assert.equal(afterDrills.report.correct, drilled.positions.length);
  assert.equal(Object.keys(afterDrills.report.solved).length, drilled.positions.length);
  const firstRecord = afterDrills.report.records[0];
  const firstPosition = drilled.positions[0];
  assert.equal(firstRecord.gameKey, firstPosition.provenance.gameKey);
  assert.equal(firstRecord.ply, firstPosition.provenance.ply);
  assert.equal(firstRecord.playedSan, firstPosition.provenance.playedSan);
  assert.equal(firstRecord.answerUci, firstPosition.provenance.bestMoveUci);
  assert.equal(firstRecord.dimensionId, drilled.dimensionId);
  step('stores stayed separate', {
    trainingRating: afterDrills.training.rating,
    reportAttempts: afterDrills.report.attempts,
    provenance: { gameKey: firstRecord.gameKey, ply: firstRecord.ply, playedSan: firstRecord.playedSan, answerUci: firstRecord.answerUci }
  });
  results.trainingAfter = afterDrills.training;
  results.reportAfter = afterDrills.report;

  // Leaving and coming back: finished drills are still there, the set is not.
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'No report positions handed off' }).waitFor({ timeout: 15000 });
  const panelText = (await page.locator('.report-progress-panel').first().innerText()).replace(/\s+/g, ' ');
  assert.ok(panelText.includes(String(afterDrills.report.attempts)), panelText);
  assert.match(panelText, /session-only/i);
  step('reload is explicit', { panel: panelText.slice(0, 220) });
  await page.screenshot({ path: path.join(docs, 'practice-progress-reloaded.png') });

  // Starting another set keeps the saved drills but replaces the set.
  await page.getByRole('button', { name: 'Open Report card' }).click();
  await page.getByRole('heading', { name: 'Six skills, measured from your own games.' }).waitFor({ timeout: 15000 });
  const second = await findDrillable(page);
  await second.firstEnabled.click();
  await page.getByRole('heading', { name: 'Report card practice.' }).waitFor({ timeout: 15000 });
  const secondSetPanel = (await page.locator('.report-progress-panel').first().innerText()).replace(/\s+/g, ' ');
  assert.ok(secondSetPanel.includes(String(afterDrills.report.attempts)), secondSetPanel);
  step('new set keeps saved drills', { url: new URL(page.url()).pathname });

  // ---- legacy drills are moved out of the puzzle rating -----------------------
  const migration = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  await migration.addInitScript(() => {
    localStorage.setItem('openchesscoach.trainingProgress', JSON.stringify({
      rating: 1524,
      attempts: 9,
      correct: 7,
      solved: { 'woodpecker-public-9': true, 'report-1q-0021-16': true },
      solveTimes: [
        { seconds: 12, at: 1700000000000, key: 'woodpecker-public-9', mode: 'woodpecker' },
        { seconds: 9, at: 200, key: 'report-1q-0021-16', mode: 'report' }
      ],
      daily: {},
      woodpeckerCycle: 1,
      woodpeckerCyclesCompleted: 0,
      woodpeckerComplete: false
    }));
  });
  const migPage = await migration.newPage();
  await migPage.goto(`${base}/review`, { waitUntil: 'networkidle' });
  await migPage.waitForTimeout(600);
  const migrated = await stored(migPage);
  assert.equal(migrated.training.rating, 1512, 'legacy report drill still counted in the puzzle rating');
  assert.equal(migrated.training.attempts, 8);
  assert.equal(migrated.training.solved['report-1q-0021-16'], undefined);
  assert.equal(migrated.training.solveTimes.filter((item) => item.mode === 'report').length, 0);
  assert.equal(migrated.report.records.length, 1);
  assert.equal(migrated.report.migratedFromTraining, true);
  step('legacy report drills migrated', {
    rating: migrated.training.rating, attempts: migrated.training.attempts, reportRecords: migrated.report.records.length
  });
  await migration.close();

  // ---- a blocked storage is reported, not silently ignored -------------------
  const blocked = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  await blocked.addInitScript(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function setItem(key, value) {
      if (key === 'openchesscoach.reportPracticeProgress') throw new Error('QuotaExceededError');
      return set.call(this, key, value);
    };
  });
  const blockedPage = await blocked.newPage();
  await blockedPage.goto(`${base}/report-practice`, { waitUntil: 'networkidle' });
  await blockedPage.getByRole('heading', { name: 'No report positions handed off' }).waitFor({ timeout: 15000 });
  const alertText = (await blockedPage.locator('.error[role="alert"]').first().innerText()).replace(/\s+/g, ' ');
  assert.match(alertText, /could not be saved/i, alertText);
  step('storage failure is reported', { alertText: alertText.slice(0, 140) });
  await blockedPage.screenshot({ path: path.join(docs, 'practice-storage-error.png') });
  await blocked.close();

  // ---- ordinary training is still ordinary -----------------------------------
  const regression = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await seedStorage(regression, { pool: PUBLIC_POOL });
  const rPage = await regression.newPage();
  await rPage.goto(`${base}/puzzles`, { waitUntil: 'networkidle' });
  await rPage.getByRole('heading', { name: 'One-Move Tactics.' }).waitFor({ timeout: 15000 });
  assert.equal((await rPage.locator('.puzzle-rating strong').innerText()).trim(), '1500');
  await playMove(rPage, 'e2e4', 'mouse');
  await rPage.locator('.success').first().waitFor({ timeout: 8000 });
  const regressionSuccess = (await rPage.locator('.success').first().innerText()).replace(/\s+/g, ' ');
  assert.match(regressionSuccess, /\+12 rating/, regressionSuccess);
  const afterPuzzle = await stored(rPage);
  assert.equal(afterPuzzle.training.rating, 1512);
  assert.equal(afterPuzzle.training.attempts, TRAINING_SEED.attempts + 1);
  assert.equal(afterPuzzle.training.solved['woodpecker-public-test'], true);
  assert.ok(!afterPuzzle.report || afterPuzzle.report.attempts === 0, 'puzzle solving must not write report attempts');
  step('puzzle training unaffected', { rating: afterPuzzle.training.rating, attempts: afterPuzzle.training.attempts, success: regressionSuccess });
  await regression.close();

  // ---- mobile: touch at 390px ------------------------------------------------
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  await seedStorage(mobile);
  const mPage = await mobile.newPage();
  mPage.on('request', (request) => { if (ENGINE_ENDPOINTS.test(request.url())) results.engineRequests.push(request.url()); });
  await mPage.goto(`${base}/report`, { waitUntil: 'networkidle' });
  await mPage.getByRole('heading', { name: 'Six skills, measured from your own games.' }).waitFor({ timeout: 20000 });
  const reportWidth = await mPage.evaluate(() => document.documentElement.scrollWidth);
  await mPage.screenshot({ path: path.join(docs, 'practice-mobile-report.png'), fullPage: true });
  await runSet(mPage, { how: 'touch', screenshot: 'practice-mobile-complete.png' });
  const practiceWidth = await mPage.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(reportWidth <= 390, `report card overflowed at 390px: ${reportWidth}`);
  assert.ok(practiceWidth <= 390, `practice page overflowed at 390px: ${practiceWidth}`);
  const mobileStores = await stored(mPage);
  assert.deepEqual(mobileStores.training, TRAINING_SEED, 'touch drills changed ordinary training progress');
  assert.equal(mobileStores.report.attempts, 3);
  step('mobile touch at 390px', { reportWidth, practiceWidth, drills: mobileStores.report.attempts });
  await mobile.close();
  await desktop.close();
} catch (error) {
  results.failure = error.message;
} finally {
  results.engineRequests = [...new Set(results.engineRequests)];
  writeFileSync(path.join(docs, 'practice-ui-check.json'), JSON.stringify(results, null, 2));
  await browser.close();
}

console.log(JSON.stringify(results, null, 2));
process.exit(results.failure || results.engineRequests.length ? 1 : 0);
