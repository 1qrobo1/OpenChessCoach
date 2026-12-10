import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  GRID_SIZES,
  MAX_PINS,
  MIN_ITEM_WIDTH,
  NAV_PAGES,
  WIDTH_PRESETS,
  addFolder,
  applyWidthPreset,
  collapseForWidth,
  defaultLayout,
  deleteFolder,
  exportLayout,
  fitsInBar,
  importLayout,
  isReservedShortcut,
  isValidLayout,
  itemKey,
  labelFits,
  matchesShortcut,
  moveItem,
  moveItemBy,
  normalizeLayout,
  removeItem,
  resizeItem,
  restoreItem,
  setGrid,
  setIconOnly,
  setShortcut,
  shortcutFromEvent,
  shortcutLabel,
  snapItemWidth,
  snapToGrid,
  togglePin
} from '../src/state/navigation.js';

// The navigation bar is edited by four surfaces (bar, edit mode, command menu,
// settings) over one serialised layout. These tests pin the parts that are
// invisible until they break: order after edits, grid snapping, the point where
// a label stops fitting, and what a bad import is allowed to do.

test('the default layout is valid and pins the reference shortcuts', () => {
  const layout = defaultLayout();
  assert.equal(isValidLayout(layout), true);
  assert.deepEqual(layout.pinned, ['review', 'analysis', 'puzzles', 'woodpecker', 'shield']);
  assert.deepEqual(layout.items.map((item) => item.key), [
    'pin:review', 'pin:analysis', 'pin:puzzles', 'pin:woodpecker', 'pin:shield',
    'folder:training', 'folder:review', 'search', 'settings', 'rating'
  ]);
  assert.equal(layout.grid.lock, true);
});

// The palette, the Settings picker and the folder editor all read NAV_PAGES, so
// this list is the contract for "every tab is findable and pinable". A route
// that exists in main.jsx but not here disappears from all three surfaces.
test('every workspace tab is a navigation page with a unique hint and path', () => {
  const tabs = [
    'dashboard', 'daily', 'review', 'analysis', 'library', 'puzzles', 'woodpecker', 'shield', 'training',
    'conversion', 'openings', 'sparring', 'coach', 'leaderboard', 'dna', 'account', 'courses',
    'settings', 'settings-navigation'
  ];
  for (const id of tabs) assert.ok(NAV_PAGES.some((page) => page.id === id), `missing page: ${id}`);
  assert.equal(new Set(NAV_PAGES.map((page) => page.id)).size, NAV_PAGES.length);
  assert.equal(new Set(NAV_PAGES.map((page) => page.label)).size, NAV_PAGES.length);
  assert.equal(new Set(NAV_PAGES.map((page) => page.path)).size, NAV_PAGES.length);
  const hints = NAV_PAGES.map((page) => page.hint);
  assert.equal(new Set(hints).size, hints.length, 'g-then-letter hints must not collide');
  assert.ok(NAV_PAGES.every((page) => page.hint.length === 1));
});

test('normalizeLayout returns a fresh copy so callers cannot mutate the default', () => {
  const first = defaultLayout();
  first.items[0].key = 'search';
  const second = normalizeLayout({ ...defaultLayout() });
  assert.equal(second.items[0].key, 'pin:review');
});

// --- reflow ----------------------------------------------------------------

test('moveItem reflows neighbours without gaps or duplicates', () => {
  const layout = defaultLayout();
  const moved = moveItem(layout, 'rating', 0);
  assert.equal(moved.items[0].key, 'rating');
  assert.equal(moved.items.length, layout.items.length);
  assert.equal(new Set(moved.items.map((item) => item.key)).size, moved.items.length);
  assert.deepEqual(moved.items.slice(1).map((item) => item.key), layout.items.slice(0, -1).map((item) => item.key));
});

test('moveItem clamps out-of-range targets instead of dropping the item', () => {
  const layout = defaultLayout();
  assert.equal(moveItem(layout, 'search', -9).items[0].key, 'search');
  assert.equal(moveItem(layout, 'search', 99).items.at(-1).key, 'search');
  assert.equal(moveItem(layout, 'missing', 2), layout);
});

test('moveItemBy walks an item one slot at a time', () => {
  const layout = defaultLayout();
  const once = moveItemBy(layout, 'search', 1);
  assert.equal(once.items.findIndex((item) => item.key === 'search'), layout.items.findIndex((item) => item.key === 'search') + 1);
  assert.deepEqual(moveItemBy(layout, 'search', -50).items[0].key, 'search');
});

test('widths stay inside the supported range', () => {
  const layout = defaultLayout();
  assert.equal(resizeItem(layout, 'search', 5).items.find((item) => item.key === 'search').width, MIN_ITEM_WIDTH);
  assert.equal(resizeItem(layout, 'search', 9999).items.find((item) => item.key === 'search').width, 480);
  assert.equal(applyWidthPreset(layout, 'search', 'l').items.find((item) => item.key === 'search').width, WIDTH_PRESETS.L);
  assert.equal(applyWidthPreset(layout, 'search', 'nope'), layout);
});

test('removeItem parks the item in the tray and restoreItem puts it back once', () => {
  const layout = defaultLayout();
  const removed = removeItem(layout, 'pin:shield');
  assert.equal(removed.items.some((item) => item.key === 'pin:shield'), false);
  assert.deepEqual(removed.removed.map((item) => item.key), ['pin:shield']);
  // Off the bar means unpinned; the tray chip is the way back.
  assert.equal(removed.pinned.includes('shield'), false);
  const restored = restoreItem(removed, 'pin:shield');
  assert.equal(restored.items.at(-1).key, 'pin:shield');
  assert.ok(restored.pinned.includes('shield'));
  assert.deepEqual(restored.removed, []);
  assert.equal(restoreItem(restored, 'pin:shield'), restored);
});

test('removing a folder takes its bar item with it and is not offered back', () => {
  const removed = deleteFolder(defaultLayout(), 'review');
  assert.equal(removed.folders.some((folder) => folder.id === 'review'), false);
  assert.equal(removed.items.some((item) => item.key === 'folder:review'), false);
  assert.equal(removed.removed.some((item) => item.key === 'folder:review'), false);
});

test('pinning stops at the slot cap, allows unpinning defaults, and keeps bar order stable', () => {
  let layout = defaultLayout();
  layout = togglePin(layout, 'review');
  assert.equal(layout.pinned.includes('review'), false, 'review can be unpinned without being re-injected');
  assert.equal(normalizeLayout(layout).pinned.includes('review'), false);
  layout = togglePin(layout, 'analysis');
  assert.equal(layout.pinned.includes('analysis'), false, 'analysis can be unpinned without being re-injected');
  layout = togglePin(layout, 'review');
  layout = togglePin(layout, 'analysis');
  layout = togglePin(layout, 'library');
  assert.equal(layout.pinned.length, 6, 'more than five fit now that icons are 44px');
  for (const id of ['dna', 'leaderboard', 'daily', 'courses', 'styles', 'coach', 'sparring']) {
    layout = togglePin(layout, id);
  }
  assert.equal(layout.pinned.length, MAX_PINS);
  const blocked = togglePin(layout, 'settings');
  assert.equal(blocked.pinned.length, MAX_PINS);
  assert.equal(blocked.pinned.includes('settings'), false);
  const unpinned = togglePin(layout, 'library');
  assert.deepEqual(unpinned.items.filter((item) => item.key === 'pin:library'), []);
});

// --- snapping --------------------------------------------------------------

test('snapToGrid only quantises while the grid lock is on', () => {
  assert.equal(snapToGrid(37, 8, true), 40);
  assert.equal(snapToGrid(37, 8, false), 37);
  assert.equal(snapToGrid(2, 12, true), 0);
  assert.equal(snapToGrid(Number.NaN, 8, true), 0);
  assert.equal(snapToGrid(37, 7, true), 37, 'unsupported grid sizes pass through');
});

test('width snapping honours the grid size and the minimum width', () => {
  let layout = setGrid(defaultLayout(), { size: 12, lock: true });
  assert.equal(snapItemWidth(layout, 132), 132);
  assert.equal(snapItemWidth(layout, 130), 132);
  assert.equal(snapItemWidth(layout, 60), 60, 'snapped value above the minimum is kept');
  assert.equal(snapItemWidth(layout, 44), 48);
  layout = setGrid(layout, { lock: false });
  assert.equal(snapItemWidth(layout, 133), 133);
  assert.deepEqual(GRID_SIZES, [4, 8, 12]);
});

test('fitsInBar reports when the row would overflow', () => {
  assert.equal(fitsInBar({ widths: [100, 120], available: 220 }), true);
  assert.equal(fitsInBar({ widths: [100, 121], available: 220 }), false);
});

// --- collapse to icon ------------------------------------------------------

test('a label collapses to its icon before it is clipped', () => {
  assert.equal(labelFits(152, 96), true);
  assert.equal(labelFits(100, 96), false);
  assert.equal(collapseForWidth(100, 96), true);
  assert.equal(collapseForWidth(120, 96), false, '120 px fits 96 px of text plus 24 px chrome');
  assert.equal(collapseForWidth(null, 96), true);
});

test('icon-only items keep their explicit flag when widths change', () => {
  const layout = setIconOnly(defaultLayout(), 'search', true);
  assert.equal(layout.items.find((item) => item.key === 'search').iconOnly, true);
  assert.equal(resizeItem(layout, 'search', 200).items.find((item) => item.key === 'search').iconOnly, true);
});

// --- import / export -------------------------------------------------------

test('export then import round-trips a customised layout', () => {
  let layout = defaultLayout();
  layout = resizeItem(layout, 'search', 176);
  layout = moveItem(layout, 'rating', 0);
  layout = setGrid(layout, { size: 4, lock: false });
  const imported = importLayout(exportLayout(layout));
  assert.equal(imported.ok, true);
  assert.deepEqual(imported.layout.items.map((item) => item.key), layout.items.map((item) => item.key));
  assert.equal(imported.layout.grid.size, 4);
  assert.equal(imported.layout.grid.lock, false);
});

test('import rejects missing files, bad JSON and the wrong shape', () => {
  assert.equal(importLayout('').ok, false);
  assert.equal(importLayout('   ').ok, false);
  assert.equal(importLayout('{nope').ok, false);
  assert.equal(importLayout('[]').ok, false);
  assert.match(importLayout('{nope').error, /valid JSON/);
});

test('import rejects unknown items, duplicate keys, bad widths and versions', () => {
  const base = defaultLayout();
  const withUnknown = { ...base, items: [...base.items, { key: 'pin:not-a-page', width: null, iconOnly: false }] };
  assert.match(importLayout(JSON.stringify(withUnknown)).error, /Unknown bar item/);

  const duplicated = { ...base, items: [...base.items, { ...base.items[0] }] };
  assert.equal(importLayout(JSON.stringify(duplicated)).ok, false);

  const wide = { ...base, items: base.items.map((item) => item.key === 'search' ? { ...item, width: 2000 } : item) };
  assert.equal(importLayout(JSON.stringify(wide)).ok, false);

  const wrongVersion = { ...base, version: 99 };
  assert.match(importLayout(JSON.stringify(wrongVersion)).error, /version/);

  const orphanPin = { ...base, pinned: base.pinned.filter((id) => id !== 'shield') };
  assert.equal(importLayout(JSON.stringify(orphanPin)).ok, false);
});

test('import rejects a reserved or malformed search shortcut', () => {
  const base = defaultLayout();
  const reserved = { ...base, search: { ...base.search, shortcut: { mod: true, key: 't' } } };
  assert.equal(importLayout(JSON.stringify(reserved)).ok, false);
  const malformed = { ...base, search: { ...base.search, shortcut: { mod: true, key: 'kk' } } };
  assert.equal(importLayout(JSON.stringify(malformed)).ok, false);
  const fixed = setShortcut(base, { mod: true, key: 'u' });
  assert.equal(fixed.search.shortcut.key, 'u');
  assert.equal(setShortcut(base, { mod: true, key: 's' }), base, 'save is browser-owned');
});

// --- repair ----------------------------------------------------------------

test('normalizeLayout repairs a layout with one stale folder instead of discarding everything', () => {
  const base = defaultLayout();
  const broken = {
    ...base,
    folders: [...base.folders, { id: 'gone', name: 'Gone', pages: ['not-a-page'] }],
    items: [...base.items, { key: 'folder:gone', width: null, iconOnly: false }]
  };
  const repaired = normalizeLayout(broken);
  assert.equal(isValidLayout(repaired), true);
  assert.equal(repaired.folders.some((folder) => folder.id === 'gone'), false);
  assert.equal(repaired.items.some((item) => item.key === 'folder:gone'), false);
  assert.equal(repaired.folders.length, base.folders.length);
});

test('normalizeLayout falls back to defaults for unusable data', () => {
  for (const value of [null, undefined, 'x', 42, [], {}, { version: 7 }]) {
    const layout = normalizeLayout(value);
    assert.equal(isValidLayout(layout), true);
    assert.deepEqual(layout.items.map((item) => item.key), defaultLayout().items.map((item) => item.key));
  }
});

test('normalizeLayout drops duplicate singletons and orphan pins', () => {
  const base = defaultLayout();
  const messy = {
    ...base,
    items: [...base.items, { key: 'search', width: null, iconOnly: false }],
    pinned: [...base.pinned, 'nope']
  };
  const repaired = normalizeLayout(messy);
  assert.equal(repaired.items.filter((item) => item.key === 'search').length, 1);
  assert.deepEqual(repaired.pinned, base.pinned);
});

// --- folders ---------------------------------------------------------------

test('addFolder creates a unique id and a bar item; renaming keeps the id', () => {
  const layout = addFolder(defaultLayout(), 'My Openings');
  const folder = layout.folders.at(-1);
  assert.equal(folder.name, 'My Openings');
  assert.equal(folder.id, 'my-openings');
  assert.ok(layout.items.some((item) => item.key === itemKey('folder', folder.id)));
  const again = addFolder(layout, 'My Openings');
  assert.equal(again.folders.at(-1).id, 'my-openings-2');
});

// --- shortcuts -------------------------------------------------------------

test('shortcut labels match the platform', () => {
  assert.equal(shortcutLabel({ mod: true, key: 'k' }, 'MacIntel'), '⌘ K');
  assert.equal(shortcutLabel({ mod: true, key: 'k' }, 'Win32'), 'Ctrl K');
  assert.equal(shortcutLabel({ mod: true, key: 'k' }, ''), 'Ctrl K');
});

test('shortcut capture ignores bare modifier presses and keeps the modifier', () => {
  assert.equal(shortcutFromEvent({ key: 'Shift', shiftKey: true }), null);
  assert.equal(shortcutFromEvent({ key: 'K', metaKey: true }), null, 'shifted letters are not single characters');
  assert.deepEqual(shortcutFromEvent({ key: 'k', ctrlKey: true }), { mod: true, key: 'k' });
  assert.deepEqual(shortcutFromEvent({ key: '7' }), { mod: false, key: '7' });
});

test('reserved browser combinations are refused', () => {
  for (const key of ['t', 'n', 'w', 'r', 'l', 'q']) {
    assert.equal(isReservedShortcut({ mod: true, key }), true, key);
  }
  assert.equal(isReservedShortcut({ mod: true, key: 'k' }), false);
  assert.equal(isReservedShortcut({ mod: false, key: 'k' }), false);
});

test('matchesShortcut compares the modifier state exactly', () => {
  const shortcut = { mod: true, key: 'k' };
  assert.equal(matchesShortcut({ key: 'k', ctrlKey: true }, shortcut), true);
  assert.equal(matchesShortcut({ key: 'K', metaKey: true }, shortcut), true);
  assert.equal(matchesShortcut({ key: 'k', metaKey: true, altKey: true }, shortcut), false);
  assert.equal(matchesShortcut({ key: 'k' }, shortcut), false);
  assert.equal(matchesShortcut({ key: 'j', ctrlKey: true }, shortcut), false);
});
