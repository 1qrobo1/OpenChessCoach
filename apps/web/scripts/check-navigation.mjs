/* Temporary end-to-end check for the navigation work. Deleted after the run. */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = process.env.BASE || 'http://127.0.0.1:5273';
const OUT = 'shots-nav';
mkdirSync(OUT, { recursive: true });

const results = [];
const check = (ok, label, detail = '') => {
  results.push({ ok, label, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ' — ' + detail : ''}`);
};

const seed = {
  library: [{
    id: 1,
    sourceKey: 'seed-game',
    title: 'fixture_white vs fixture_black',
    importSource: 'lichess',
    username: 'fixture_white',
    review: {
      headers: { White: 'fixture_white', Black: 'fixture_black', TimeControl: '600+0' },
      pgn: '1. e4 e5 2. Nf3 Nc6 3. Bc4',
      records: [
        { ply: 8, moveNumber: 5, color: 'w', san: 'Bb5', classification: { type: 'blunder', beforeCp: 40, afterCp: -260 } },
        { ply: 9, moveNumber: 5, color: 'b', san: 'a6', classification: { type: 'book', beforeCp: -260, afterCp: -240 } }
      ],
      summaries: { w: { accuracy: 78 }, b: { accuracy: 82 } }
    }
  }],
  puzzles: [{
    prevFen: 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3',
    answerUci: 'a7a6',
    puzzleKey: 'woodpecker-public-seed',
    san: 'a6',
    source: 'Lichess blitz · seed'
  }],
  progress: {
    rating: 1500,
    attempts: 9,
    correct: 7,
    solved: { a: true, b: true, c: true, d: true, e: true, f: true, g: true, h: true, i: true },
    solveTimes: [{ at: Date.now(), mode: 'puzzles', key: 'seed-correct-tactic' }],
    daily: {}
  }
};

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true });
const page = await context.newPage();
page.setDefaultTimeout(8000);
const consoleErrors = [];
page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });
page.on('pageerror', (error) => consoleErrors.push(String(error)));

await page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForSelector('.dash-grid');
await page.screenshot({ path: `${OUT}/dash-empty.png` });
check(await page.locator('.dash-plan').isVisible(), 'dashboard renders at /dashboard');
check((await page.locator('.dash-puzzle h2').innerText()).includes('No puzzle saved'), 'puzzle card empty state without a saved pool');

await page.evaluate((data) => {
  localStorage.setItem('openchesscoach.library', JSON.stringify(data.library));
  localStorage.setItem('openchesscoach.publicPuzzlePositions', JSON.stringify(data.puzzles));
  localStorage.setItem('openchesscoach.trainingProgress', JSON.stringify(data.progress));
}, seed);
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(400);
await page.screenshot({ path: `${OUT}/dash.png` });

const planText = await page.locator('.dash-plan').innerText();
check(planText.includes('1 of 4 done'), 'daily plan counter reads recorded activity', planText.split('\n').slice(-1)[0]);
await page.goto(`${BASE}/daily`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.daily-plan-list');
check((await page.locator('[data-testid="daily-count"]').innerText()) === '1/4', 'daily page count comes from recorded activity');
check(await page.locator('[data-testid="daily-task-tactics"]').evaluate((node) => node.classList.contains('is-complete')), 'daily page checks the task that actually happened');
check(await page.getByRole('button', { name: 'Mark done' }).count() === 0, 'daily page has no manual Mark done control');
check(await page.getByRole('button', { name: 'Undo' }).count() === 0, 'daily page has no manual Undo control');
check((await page.locator('[data-testid="daily-task-tactics"] .daily-task-evidence').innerText()).includes('correct puzzle'), 'daily page explains the recorded evidence');
await page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.dash-grid');
check((await page.locator('.dash-numbers').innerText()).includes('1500'), 'numbers card shows the saved rating');
check((await page.locator('.dash-pickup h2').innerText()).includes('fixture_white'), 'pick up card uses the saved review');
check(await page.locator('.dash-board .cm-chessboard').isVisible(), 'puzzle card renders the real board and pieces');
const boardMount = page.locator('.dash-board .cm-chessboard');
const boardPieceCount = await boardMount.locator('use, image, [data-piece]').count();
check(boardPieceCount > 20, 'board shows the existing piece set', `${boardPieceCount} pieces`);
const weak = await page.locator('.dash-weak').innerText();
check(/Openings|Blunders|Conversion/.test(weak), 'weakest-first card lists DNA dimensions', weak.replace(/\n/g, ' | ').slice(0, 90));

// Folder dropdown + pin toggle
await page.locator('.occ-item[data-bar-key="folder:training"] > .occ-pill').click();
await page.screenshot({ path: `${OUT}/folder-menu.png` });
check(await page.getByRole('menu', { name: /Training pages/ }).isVisible(), 'folder dropdown opens');
const pinButton = page.getByRole('button', { name: /^Unpin Puzzles$/ });
check(await pinButton.isVisible(), 'folder rows expose a pin toggle');
await pinButton.click();
await page.waitForTimeout(150);
let layout = await page.evaluate(() => JSON.parse(localStorage.getItem('openchesscoach.navLayout')));
check(!layout.pinned.includes('puzzles'), 'unpinning removes the shortcut from the layout');
await page.keyboard.press('Escape');

// Command palette
await page.keyboard.press('Control+k');
await page.waitForTimeout(200);
check(await page.locator('.occ-palette').isVisible(), 'Ctrl+K opens the palette');
await page.keyboard.type('puz');
await page.waitForTimeout(150);
await page.screenshot({ path: `${OUT}/palette.png` });
const rows = await page.locator('.occ-palette-row').allInnerTexts();
check(rows.some((row) => row.includes('Puzzles')), 'palette searches pages', rows.join(' / ').slice(0, 80));
await page.keyboard.press('Enter');
await page.waitForTimeout(300);
check(page.url().endsWith('/puzzles'), 'Enter opens the highlighted result', page.url());

// Settings › Navigation
await page.goto(`${BASE}/settings/navigation`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(300);
await page.screenshot({ path: `${OUT}/settings.png`, fullPage: true });
check(await page.getByRole('heading', { name: 'Navigation', level: 1 }).isVisible(), 'settings navigation page renders');
check(await page.locator('.settings-subnav').isVisible(), 'settings navigation keeps the left sub-nav');
check(await page.locator('.settings-subnav-item').count() === 5, 'settings sub-nav lists every section', `${await page.locator('.settings-subnav-item').count()} items`);
check((await page.locator('.settings-subnav-item[aria-current="page"]').innerText()).trim() === 'Navigation', 'Navigation is the active settings section');
await page.locator('.settings-subnav').getByRole('button', { name: 'Review', exact: true }).click();
await page.waitForTimeout(150);
check(page.url().endsWith('/settings/review'), 'switching settings sections stays on the settings page', page.url());
check(await page.locator('.settings-subnav').isVisible(), 'settings sub-nav survives a section switch');
check((await page.locator('.settings-subnav-item[aria-current="page"]').innerText()).trim() === 'Review', 'Review becomes the active settings section');
await page.locator('.settings-subnav').getByRole('button', { name: 'Navigation', exact: true }).click();
await page.waitForTimeout(150);
check(page.url().endsWith('/settings/navigation'), 'Navigation stays in the settings shell', page.url());
check((await page.locator('.settings-subnav-item[aria-current="page"]').innerText()).trim() === 'Navigation', 'Navigation is active after returning');
check(await page.locator('.settings-pin-row').count() === 2, 'pinned list reflects the unpinned Puzzles', `${await page.locator('.settings-pin-row').count()} rows`);
await page.getByRole('button', { name: 'Add shortcut' }).click();
await page.getByRole('button', { name: 'Puzzles', exact: true }).click();
await page.waitForTimeout(150);
layout = await page.evaluate(() => JSON.parse(localStorage.getItem('openchesscoach.navLayout')));
check(layout.pinned.includes('puzzles'), 'Add shortcut pins the page again');
check(layout.items.some((item) => item.key === 'pin:puzzles'), 're-pinned page returns to the bar');

// Edit mode
await page.getByRole('button', { name: 'Customise bar' }).click();
await page.waitForTimeout(300);
await page.screenshot({ path: `${OUT}/edit.png` });
check(await page.locator('.occ-edit-strip').isVisible(), 'edit strip appears');
check(await page.locator('.occ-item.is-editable').count() >= 8, 'every bar item is outlined for editing', `${await page.locator('.occ-item.is-editable').count()} items`);
check(await page.locator('.occ-item-remove').count() >= 8, 'each item exposes a remove badge');
const handleBox = await page.locator('.occ-item[data-bar-key="pin:puzzles"] .occ-item-handle').boundingBox();
check(handleBox && handleBox.width >= 12 && handleBox.height >= 44, 'resize handle hit area is at least 12×44', handleBox ? `${Math.round(handleBox.width)}×${Math.round(handleBox.height)}` : 'missing');

const beforeOrder = await page.evaluate(() => JSON.parse(localStorage.getItem('openchesscoach.navLayout')).items.map((item) => item.key));
await page.locator('.occ-item[data-bar-key="pin:woodpecker"]').click();
await page.keyboard.press('ArrowRight');
await page.waitForTimeout(150);
let afterOrder = await page.evaluate(() => JSON.parse(localStorage.getItem('openchesscoach.navLayout')).items.map((item) => item.key));
check(afterOrder.indexOf('pin:woodpecker') === beforeOrder.indexOf('pin:woodpecker') + 1, 'ArrowRight moves the focused item one slot', `${beforeOrder.slice(0, 3)} -> ${afterOrder.slice(0, 3)}`);

const widthBefore = await page.evaluate(() => JSON.parse(localStorage.getItem('openchesscoach.navLayout')).items.find((item) => item.key === 'pin:woodpecker').width);
await page.keyboard.press('Shift+ArrowRight');
await page.waitForTimeout(150);
const widthAfter = await page.evaluate(() => JSON.parse(localStorage.getItem('openchesscoach.navLayout')).items.find((item) => item.key === 'pin:woodpecker').width);
check(typeof widthAfter === 'number' && widthAfter !== widthBefore, 'Shift+ArrowRight resizes to a snapped width', `${widthBefore} -> ${widthAfter}`);

await page.keyboard.press('Delete');
await page.waitForTimeout(200);
const tray = await page.locator('.occ-tray').innerText();
check(tray.includes('Woodpecker'), 'Delete parks the item in the removed tray', tray.replace(/\n/g, ' | ').slice(0, 80));
await page.screenshot({ path: `${OUT}/edit-removed.png` });
await page.getByRole('button', { name: /Add Woodpecker back/ }).click();
await page.waitForTimeout(150);
layout = await page.evaluate(() => JSON.parse(localStorage.getItem('openchesscoach.navLayout')));
check(layout.items.some((item) => item.key === 'pin:woodpecker'), 'tray chip restores the item');
check((await page.locator('.occ-tray').innerText()).includes('Nothing removed'), 'tray empties after restore');

// Pointer drag with the snap guide
const dragBox = await page.locator('.occ-item[data-bar-key="pin:shield"]').boundingBox();
const targetBox = await page.locator('.occ-item[data-bar-key="pin:woodpecker"]').boundingBox();
const orderBeforeDrag = await page.evaluate(() => JSON.parse(localStorage.getItem('openchesscoach.navLayout')).items.map((item) => item.key));
await page.mouse.move(dragBox.x + dragBox.width / 2, dragBox.y + dragBox.height / 2);
await page.mouse.down();
await page.mouse.move(targetBox.x + 10, targetBox.y + targetBox.height / 2, { steps: 8 });
await page.waitForTimeout(120);
const guide = await page.locator('.occ-guide').count();
await page.screenshot({ path: `${OUT}/dragging.png` });
check(guide === 1, 'a mint snap guide follows the drag');
await page.mouse.up();
await page.waitForTimeout(200);
const orderAfterDrag = await page.evaluate(() => JSON.parse(localStorage.getItem('openchesscoach.navLayout')).items.map((item) => item.key));
check(orderAfterDrag.join() !== orderBeforeDrag.join(), 'pointer drag reorders the bar', `${orderBeforeDrag.slice(0, 3)} -> ${orderAfterDrag.slice(0, 3)}`);
check(new Set(orderAfterDrag).size === orderAfterDrag.length, 'drag never duplicates or overlaps an item');

// Handle drag resizes and snaps
const handle = await page.locator('.occ-item[data-bar-key="folder:training"] .occ-item-handle').boundingBox();
const folderWidthBefore = await page.locator('.occ-item[data-bar-key="folder:training"]').evaluate((node) => node.getBoundingClientRect().width);
await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
await page.mouse.down();
await page.mouse.move(handle.x + 60, handle.y + handle.height / 2, { steps: 6 });
await page.mouse.up();
await page.waitForTimeout(200);
const folderWidthAfter = await page.locator('.occ-item[data-bar-key="folder:training"]').evaluate((node) => node.getBoundingClientRect().width);
const snappedWidth = await page.evaluate(() => JSON.parse(localStorage.getItem('openchesscoach.navLayout')).items.find((item) => item.key === 'folder:training').width);
check(folderWidthAfter > folderWidthBefore && snappedWidth % 8 === 0, 'handle drag resizes to a grid multiple', `${Math.round(folderWidthBefore)} -> ${Math.round(folderWidthAfter)} stored ${snappedWidth}`);

// Collapse to icon before clipping
await page.locator('.occ-item[data-bar-key="folder:training"]').click();
for (let i = 0; i < 20; i += 1) await page.keyboard.press('Shift+ArrowLeft');
await page.waitForTimeout(250);
const collapsedLabel = await page.locator('.occ-item[data-bar-key="folder:training"] .occ-pill-label').count();
const collapsedWidth = await page.evaluate(() => JSON.parse(localStorage.getItem('openchesscoach.navLayout')).items.find((item) => item.key === 'folder:training').width);
check(collapsedLabel === 0, 'a narrow item collapses to its icon instead of clipping', `width ${collapsedWidth}`);

// Grid size changes the snap step
await page.getByRole('button', { name: '12 pixel grid' }).click();
await page.waitForTimeout(100);
const snapped = await page.evaluate(() => JSON.parse(localStorage.getItem('openchesscoach.navLayout')).grid);
check(snapped.size === 12, 'grid size switches to 12', JSON.stringify(snapped));

// Import validation
const fileInput = page.locator('.occ-file-input');
await fileInput.setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"version": 99}') });
await page.waitForTimeout(250);
const alertText = await page.locator('.occ-import-error').innerText().catch(() => '');
check(/version/i.test(alertText), 'invalid import is rejected with a reason', alertText);
await fileInput.setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{not json') });
await page.waitForTimeout(250);
const jsonError = await page.locator('.occ-import-error').innerText().catch(() => '');
check(/valid JSON/i.test(jsonError), 'malformed JSON is rejected', jsonError);

const [download] = await Promise.all([
  page.waitForEvent('download'),
  page.getByRole('button', { name: 'Export' }).click()
]);
check(download.suggestedFilename().endsWith('.json'), 'Export downloads a JSON layout', download.suggestedFilename());

// Grid lines + guide only in edit mode
check(await page.locator('.occ-bar.is-grid-locked').count() === 1, 'grid lines show behind the bar with lock on');

// Persistence
await page.getByRole('button', { name: 'Done' }).click();
await page.waitForTimeout(200);
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(400);
const persisted = await page.evaluate(() => JSON.parse(localStorage.getItem('openchesscoach.navLayout')));
check(persisted.grid.size === 12, 'layout survives a reload', JSON.stringify(persisted.grid));
check(await page.locator('.occ-bar').isVisible(), 'top bar renders the saved layout');

// Narrow screens move overflow into More
await page.setViewportSize({ width: 820, height: 900 });
await page.waitForTimeout(500);
check(await page.locator('.occ-more').count() === 1, 'a narrow bar moves overflow into More');
await page.locator('.occ-more-trigger').click();
await page.waitForTimeout(200);
check(await page.locator('.occ-more .occ-menu').isVisible(), 'the More menu lists the hidden items');
await page.keyboard.press('Escape');
await page.setViewportSize({ width: 1600, height: 1000 });

// Keyboard shortcut and slash toggle
await page.keyboard.press('Control+k');
check(await page.locator('.occ-palette').isVisible(), 'persisted shortcut still opens the palette');
await page.keyboard.press('Escape');
await page.keyboard.press('/');
check(await page.locator('.occ-palette').isVisible(), 'slash opens the palette too');
await page.keyboard.press('Escape');

// ------------------------------------------------------------------- motion
// Menus arrive from their trigger, not the centre, and move nothing but
// opacity and transform.
await page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.occ-bar');
await page.locator('.occ-item[data-bar-key="folder:training"] > .occ-pill').click();
await page.waitForTimeout(250);
const folderMenu = await page.locator('.occ-menu').first().evaluate((node) => {
  const style = getComputedStyle(node);
  return {
    origin: style.transformOrigin,
    properties: style.transitionProperty,
    duration: parseFloat(style.transitionDuration),
    transform: style.transform
  };
});
check(folderMenu.origin.startsWith('0px 0px'), 'folder menu scales from its top-left trigger', folderMenu.origin);
check(folderMenu.properties.includes('opacity') && folderMenu.properties.includes('transform'), 'menu entrance animates only opacity and transform', folderMenu.properties);
check(folderMenu.duration <= 0.25, 'menu entrance stays inside 250ms', `${folderMenu.duration}s`);
check(folderMenu.transform === 'none', 'menu settles with no leftover transform', folderMenu.transform);
await page.keyboard.press('Escape');
await page.waitForTimeout(150);

await page.setViewportSize({ width: 820, height: 900 });
await page.waitForTimeout(400);
await page.locator('.occ-more-trigger').click();
await page.waitForTimeout(250);
const moreMenu = await page.locator('.occ-more .occ-menu').evaluate((node) => {
  const style = getComputedStyle(node);
  return { origin: style.transformOrigin, width: node.getBoundingClientRect().width };
});
check(parseFloat(moreMenu.origin) > moreMenu.width / 2, 'More menu scales from its top-right trigger', `${moreMenu.origin} in ${Math.round(moreMenu.width)}px`);
await page.keyboard.press('Escape');
await page.setViewportSize({ width: 1600, height: 1000 });
await page.waitForTimeout(300);

// The edit strip fades and slides; the drag lift is scale-only, and the guide
// rides on transform instead of animating `left` on every pointermove.
await page.goto(`${BASE}/settings/navigation`, { waitUntil: 'domcontentloaded' });
await page.getByRole('button', { name: 'Customise bar' }).click();
await page.waitForTimeout(400);
const stripMotion = await page.locator('.occ-edit-strip').evaluate((node) => getComputedStyle(node).transitionProperty);
check(stripMotion.includes('opacity') && stripMotion.includes('transform'), 'edit strip fades and slides in', stripMotion);

const liftBox = await page.locator('.occ-item[data-bar-key="pin:shield"]').boundingBox();
const liftTarget = await page.locator('.occ-item[data-bar-key="pin:woodpecker"]').boundingBox();
await page.mouse.move(liftBox.x + liftBox.width / 2, liftBox.y + liftBox.height / 2);
await page.mouse.down();
await page.mouse.move(liftTarget.x + 12, liftTarget.y + liftTarget.height / 2, { steps: 6 });
await page.waitForTimeout(150);
const dragging = await page.evaluate(() => {
  const node = document.querySelector('.occ-item.is-dragging');
  if (!node) return null;
  const style = getComputedStyle(node);
  const guide = document.querySelector('.occ-guide');
  const guideStyle = guide ? getComputedStyle(guide) : null;
  return {
    properties: style.transitionProperty,
    scale: style.scale,
    transform: style.transform,
    guide: guideStyle ? { left: guideStyle.left, transform: guideStyle.transform } : null
  };
});
check(dragging && !dragging.properties.includes('transform'), 'the dragged item never transitions its pointer translate', dragging ? dragging.properties : 'no dragged item');
check(dragging && dragging.properties.includes('scale') && parseFloat(dragging.scale) > 1, 'the dragged item lifts with scale', dragging ? dragging.scale : 'missing');
check(dragging && dragging.transform !== 'none', 'the drag still tracks the pointer', dragging ? dragging.transform : 'missing');
check(dragging && dragging.guide && dragging.guide.left === '0px' && /matrix|translate/.test(dragging.guide.transform), 'the snap guide moves with transform, not left', dragging?.guide ? JSON.stringify(dragging.guide) : 'missing');
await page.mouse.up();
await page.waitForTimeout(200);
await page.getByRole('button', { name: 'Done' }).click();

// Reduced motion: no translate or scale on entrances or presses, and no
// animation left running inside a pill.
await page.emulateMedia({ reducedMotion: 'reduce' });
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForSelector('.occ-bar');
await page.locator('.occ-item[data-bar-key="folder:training"] > .occ-pill').click();
await page.waitForTimeout(250);
const reducedMenu = await page.locator('.occ-menu').first().evaluate((node) => {
  const style = getComputedStyle(node);
  return { transform: style.transform, properties: style.transitionProperty };
});
check(reducedMenu.transform === 'none', 'reduced motion drops the menu translate and scale', reducedMenu.transform);
check(!reducedMenu.properties.includes('transform'), 'reduced motion removes the transform transition', reducedMenu.properties);
await page.keyboard.press('Escape');
const reducedPill = await page.evaluate(() => {
  const pill = document.querySelector('.occ-pill');
  const style = getComputedStyle(pill);
  const running = [pill, ...pill.querySelectorAll('*')]
    .flatMap((node) => (node.getAnimations ? node.getAnimations() : []))
    .filter((animation) => animation.playState === 'running').length;
  return { scale: style.scale, animation: style.animationName, running };
});
check(reducedPill.scale === 'none', 'reduced motion drops the press scale', reducedPill.scale);
check(reducedPill.animation === 'none' && reducedPill.running === 0, 'no spinner animation runs inside the pill', `${reducedPill.animation} / ${reducedPill.running} running`);
await page.getByRole('button', { name: 'Customise bar' }).click();
await page.waitForTimeout(250);
const reducedStrip = await page.locator('.occ-edit-strip').evaluate((node) => getComputedStyle(node).transform);
check(reducedStrip === 'none', 'reduced motion drops the edit strip slide', reducedStrip);
await page.getByRole('button', { name: 'Done' }).click();
await page.emulateMedia({ reducedMotion: 'no-preference' });

// Focus rings are not gated behind the pointer media query.
await page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.occ-bar');
await page.keyboard.press('Tab');
const focused = await page.evaluate(() => {
  const element = document.activeElement;
  const style = getComputedStyle(element);
  return { label: `${element.className}`.slice(0, 40), width: parseFloat(style.outlineWidth), outline: style.outlineStyle };
});
check(focused.width >= 1 && focused.outline !== 'none', 'keyboard focus keeps a visible outline', `${focused.label} ${focused.width}px ${focused.outline}`);

// -------------------------------------------- press, names, hover gating
// Page actions carry the shared press curve instead of the shell's old one.
const dashPress = await page.locator('.dash-start').evaluate((node) => {
  const style = getComputedStyle(node);
  return { properties: style.transitionProperty, duration: parseFloat(style.transitionDuration) };
});
check(dashPress.properties.includes('scale') && dashPress.properties.includes('transform'), 'page actions use the shared press transition', dashPress.properties);
check(dashPress.duration <= 0.25, 'page action press stays inside 250ms', `${dashPress.duration}s`);
await page.emulateMedia({ reducedMotion: 'reduce' });
const dashReduced = await page.locator('.dash-start').evaluate((node) => {
  const style = getComputedStyle(node);
  return { properties: style.transitionProperty, duration: parseFloat(style.transitionDuration) };
});
check(!dashReduced.properties.includes('scale') && dashReduced.duration <= 0.1, 'page actions drop the press under reduced motion', `${dashReduced.properties} ${dashReduced.duration}s`);
await page.emulateMedia({ reducedMotion: 'no-preference' });

// A narrow bar hides the end labels; those pills must keep a name and a title.
await page.setViewportSize({ width: 860, height: 900 });
await page.waitForTimeout(500);
const endPills = await page.locator('.occ-bar-end .occ-pill').evaluateAll((nodes) => nodes.map((node) => {
  const span = node.querySelector('.occ-pill-label');
  return {
    aria: node.getAttribute('aria-label'),
    title: node.getAttribute('title'),
    labelHidden: !span || getComputedStyle(span).display === 'none'
  };
}));
check(endPills.length > 0 && endPills.every((pill) => pill.labelHidden), 'a narrow bar collapses the end pills to icons', `${endPills.length} pills`);
check(endPills.every((pill) => pill.aria && pill.aria.trim() && pill.title && pill.title.trim()), 'collapsed end pills keep a name and a title', JSON.stringify(endPills.map((pill) => [pill.aria, pill.title])));
const endSizes = await page.locator('.occ-bar-end .occ-pill').evaluateAll((nodes) => nodes.map((node) => {
  const box = node.getBoundingClientRect();
  return { w: Math.round(box.width), h: Math.round(box.height) };
}));
check(endSizes.every((size) => size.w === 44 && size.h === 44), 'collapsed end pills stay 44px square', JSON.stringify(endSizes));

// A measured collapse (width below the label) hides the span entirely.
await page.setViewportSize({ width: 1600, height: 1000 });
await page.goto(`${BASE}/settings/navigation`, { waitUntil: 'domcontentloaded' });
await page.getByRole('button', { name: 'Customise bar' }).click();
await page.waitForTimeout(300);
await page.locator('.occ-item[data-bar-key="pin:woodpecker"]').click();
for (let i = 0; i < 20; i += 1) await page.keyboard.press('Shift+ArrowLeft');
await page.waitForTimeout(250);
await page.getByRole('button', { name: 'Done' }).click();
await page.waitForTimeout(300);
const iconPill = await page.locator('.occ-item[data-bar-key="pin:woodpecker"] .occ-pill').evaluate((node) => ({
  hasLabel: Boolean(node.querySelector('.occ-pill-label')),
  aria: node.getAttribute('aria-label'),
  title: node.getAttribute('title'),
  width: Math.round(node.getBoundingClientRect().width)
}));
check(!iconPill.hasLabel && iconPill.width <= 60, 'a measured collapse leaves the icon alone', `${iconPill.width}px`);
check(Boolean(iconPill.aria && iconPill.aria.trim()) && Boolean(iconPill.title && iconPill.title.trim()), 'the icon-only pill keeps a name and a title', `${iconPill.aria} / ${iconPill.title}`);

// will-change is only worth it while the guide exists: it must not outlive a drag.
await page.getByRole('button', { name: 'Customise bar' }).click();
await page.waitForTimeout(300);
const idleGuide = await page.locator('.occ-guide').count();
const guideFrom = await page.locator('.occ-item[data-bar-key="pin:shield"]').boundingBox();
const guideTo = await page.locator('.occ-item[data-bar-key="folder:review"]').boundingBox();
await page.mouse.move(guideFrom.x + guideFrom.width / 2, guideFrom.y + guideFrom.height / 2);
await page.mouse.down();
await page.mouse.move(guideTo.x + 8, guideTo.y + guideTo.height / 2, { steps: 5 });
await page.waitForTimeout(120);
const activeGuide = await page.locator('.occ-guide').count();
await page.mouse.up();
await page.waitForTimeout(200);
const afterGuide = await page.locator('.occ-guide').count();
check(idleGuide === 0 && activeGuide === 1 && afterGuide === 0, 'the snap guide is mounted only while dragging', `${idleGuide}/${activeGuide}/${afterGuide}`);
await page.getByRole('button', { name: 'Done' }).click();

// Pointer gating: on a touch device a tap, a touch and a press must all leave
// the control at its resting colours.
const touchContext = await browser.newContext({ viewport: { width: 900, height: 900 }, hasTouch: true, isMobile: true });
const touch = await touchContext.newPage();
touch.setDefaultTimeout(8000);
await touch.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded' });
await touch.waitForSelector('.occ-bar');
check(!(await touch.evaluate(() => matchMedia('(hover: hover) and (pointer: fine)').matches)), 'the touch context is a coarse pointer');
const readColors = (locator) => locator.evaluate((node) => {
  const style = getComputedStyle(node);
  return { background: style.backgroundColor, color: style.color, border: style.borderColor };
});
const pillTarget = (await touch.locator('.occ-more-trigger').count())
  ? touch.locator('.occ-more-trigger')
  : touch.locator('.occ-item[data-bar-key="pin:puzzles"] > .occ-pill');
const pillResting = await readColors(pillTarget.first());
await pillTarget.first().tap();
await touch.waitForTimeout(250);
const pillTapped = await readColors(pillTarget.first());
check(pillTapped.background === pillResting.background && pillTapped.color === pillResting.color, 'a tapped pill keeps its resting colours', `${pillResting.background} -> ${pillTapped.background}`);

const iconTarget = touch.locator('.occ-add-folder').first();
const iconResting = await readColors(iconTarget);
await iconTarget.tap();
await touch.waitForTimeout(250);
const iconTapped = await readColors(iconTarget);
check(iconTapped.background === iconResting.background && iconTapped.color === iconResting.color && iconTapped.border === iconResting.border, 'a tapped icon button keeps its resting colours', `${iconResting.background}/${iconResting.border} -> ${iconTapped.background}/${iconTapped.border}`);

// The tray chip restores on click, so press it through a raw touch and read it
// before releasing: the hover style must not apply at all without a fine pointer.
await touch.goto(`${BASE}/settings/navigation`, { waitUntil: 'domcontentloaded' });
await touch.getByRole('button', { name: 'Customise bar' }).tap();
await touch.waitForTimeout(300);
await touch.locator('.occ-item[data-bar-key="pin:shield"] .occ-item-remove').tap();
await touch.waitForTimeout(250);
const chipTarget = touch.locator('.occ-chip').first();
const chipResting = await readColors(chipTarget);
const chipBox = await chipTarget.boundingBox();
const touchSession = await touchContext.newCDPSession(touch);
await touchSession.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: chipBox.x + chipBox.width / 2, y: chipBox.y + chipBox.height / 2 }] });
await touch.waitForTimeout(150);
const chipPressed = await readColors(chipTarget);
await touchSession.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
await touch.waitForTimeout(150);
const chipReleased = await readColors(chipTarget);
check(chipPressed.background === chipResting.background && chipReleased.background === chipResting.background, 'a touched chip keeps its resting background', `${chipResting.background} -> ${chipPressed.background} -> ${chipReleased.background}`);
check(chipPressed.color === chipResting.color && chipReleased.color === chipResting.color, 'a touched chip keeps its resting text colour', chipReleased.color);
await touchContext.close();
await page.setViewportSize({ width: 1600, height: 1000 });

// ------------------------------------------- every tab, palette + settings
// The previous sidebar exposed eighteen tabs. Each one has to be searchable in
// the palette and offered as a shortcut in Settings › Navigation.
await page.evaluate(() => localStorage.removeItem('openchesscoach.navLayout'));
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForSelector('.occ-bar');
const TABS = [
  ['dashboard', 'Today'], ['daily', 'Daily plan'], ['review', 'Game review'], ['library', 'Game library'],
  ['puzzles', 'Puzzles'], ['woodpecker', 'Woodpecker'], ['shield', 'Blunder shield'], ['training', 'Blunder fix'],
  ['conversion', 'Conversion trainer'], ['openings', 'Opening trainer'], ['sparring', 'Sparring'],
  ['coach', 'Coach chat'], ['leaderboard', 'Leaderboard'], ['dna', 'Chess DNA'], ['account', 'Player account'], ['courses', 'Courses'],
  ['resources', 'More resources'], ['settings', 'Settings'], ['settings-navigation', 'Navigation settings']
];
await page.keyboard.press('Control+k');
await page.waitForSelector('.occ-palette');
const notFound = [];
for (const [id, label] of TABS) {
  await page.locator('.occ-palette-field input').fill(label);
  await page.waitForTimeout(60);
  const rows = await page.locator('.occ-palette-label').allInnerTexts();
  if (!rows.some((row) => row.trim() === label)) notFound.push(`${id} (${label})`);
}
check(notFound.length === 0, 'every tab is findable in the command palette', notFound.join(', ') || `${TABS.length} tabs`);
await page.keyboard.press('Escape');

await page.goto(`${BASE}/settings/navigation`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.settings-pin-row');
await page.getByRole('button', { name: 'Add shortcut' }).click();
const pickerRows = await page.locator('.settings-picker-row').allInnerTexts();
const pinnedByDefault = ['Puzzles', 'Woodpecker', 'Blunder shield'];
const missingPicker = TABS.map(([, label]) => label)
  .filter((label) => !pinnedByDefault.includes(label) && !pickerRows.some((row) => row.trim() === label));
check(missingPicker.length === 0, 'every unpinned tab can be added to the top bar', missingPicker.join(', ') || `${pickerRows.length} rows`);
await page.getByRole('button', { name: 'Daily plan', exact: true }).click();
await page.waitForTimeout(250);
await page.locator('.occ-item[data-bar-key="pin:daily"] > .occ-pill').click();
await page.waitForTimeout(400);
check(page.url().endsWith('/daily'), 'a newly listed tab pins to the bar and opens', page.url());

// ------------------------------------- icon-only capacity
// Eleven shortcuts at the same width: labelled pills overflow into More, the
// 44px icons fit. This is the reason the slot cap is not five any more.
await page.evaluate(() => localStorage.removeItem('openchesscoach.navLayout'));
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForSelector('.occ-bar');
await page.evaluate(() => {
  const layout = JSON.parse(localStorage.getItem('openchesscoach.navLayout'));
  const extra = ['review', 'library', 'dna', 'leaderboard', 'daily', 'courses', 'resources', 'sparring'];
  layout.pinned = [...layout.pinned, ...extra];
  layout.items = [
    ...layout.pinned.map((id) => ({ key: `pin:${id}`, width: null, iconOnly: false })),
    ...layout.items.filter((item) => !item.key.startsWith('pin:'))
  ];
  localStorage.setItem('openchesscoach.navLayout', JSON.stringify(layout));
});
await page.setViewportSize({ width: 1440, height: 900 });
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(500);
const labelledVisible = await page.locator('.occ-bar-items > .occ-item[data-bar-key^="pin:"]').count();
await page.evaluate(() => {
  const layout = JSON.parse(localStorage.getItem('openchesscoach.navLayout'));
  layout.items = layout.items.map((item) => (item.key.startsWith('pin:') ? { ...item, iconOnly: true } : item));
  localStorage.setItem('openchesscoach.navLayout', JSON.stringify(layout));
});
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(500);
const iconVisible = await page.locator('.occ-bar-items > .occ-item[data-bar-key^="pin:"]').count();
check(labelledVisible >= 4, 'eleven labelled shortcuts overflow at 1440', `${labelledVisible} of 11 visible`);
check(iconVisible > labelledVisible + 3, 'icon-only shortcuts fit more of the bar', `${labelledVisible} labelled -> ${iconVisible} icon-only`);
check(iconVisible === 11, 'all eleven shortcuts fit as icons at 1440', `${iconVisible} visible`);
const iconBoxes = await page.locator('.occ-pill.is-icon-only').evaluateAll((nodes) => nodes.map((node) => {
  const box = node.getBoundingClientRect();
  return { w: Math.round(box.width), h: Math.round(box.height) };
}));
check(iconBoxes.length > 0 && iconBoxes.every((box) => box.w === 44 && box.h === 44), 'every icon-only pill is a 44px square, not a skinny rectangle', JSON.stringify(iconBoxes.slice(0, 5)));
await page.setViewportSize({ width: 1600, height: 1000 });

// Reset to the default layout for a clean screenshot state
await page.evaluate(() => localStorage.removeItem('openchesscoach.navLayout'));
await page.reload({ waitUntil: 'domcontentloaded' });

const unexpected = consoleErrors.filter((message) => !/unrecognized in this browser|React does not recognize/.test(message));
check(unexpected.length === 0, 'no unexpected console errors', unexpected.slice(0, 2).join(' | '));

await browser.close();
const failed = results.filter((result) => !result.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
