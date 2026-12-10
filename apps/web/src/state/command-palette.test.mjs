import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  FLAT_MODULE_ROUTES,
  MINIMAL_SIDEBAR_ROUTES,
  pathToSection,
  sectionToPath,
  titleForSection
} from '../routes/flat-routes.js';
import {
  COMMAND_PALETTE_FUSE_OPTIONS,
  COMMAND_PALETTE_GROUP_ORDER,
  COMMAND_PALETTE_ITEMS,
  damerauLevenshteinDistance,
  groupCommandPaletteResults,
  searchCommandPalette
} from './command-palette.js';

test('defines all 8 flat top-level module routes without nesting', () => {
  const expected = [
    ['/telemetry', 'Grandmaster Telemetry'],
    ['/prophylaxis', 'Prophylaxis Engine'],
    ['/audit', 'Tactical Audit'],
    ['/pacing', 'Pacing Analytics'],
    ['/visualization', 'Visualization Grid'],
    ['/openings', 'Opening DNA'],
    ['/woodpecker', 'Woodpecker Sprints'],
    ['/matrix', 'Position Matrix']
  ];

  assert.equal(FLAT_MODULE_ROUTES.length, 8);
  for (const [path, title] of expected) {
    const route = FLAT_MODULE_ROUTES.find((entry) => entry.path === path);
    assert.ok(route, `missing flat route ${path}`);
    assert.equal(route.title, title);
    assert.equal(route.path.split('/').filter(Boolean).length, 1, `route ${path} must be flat (single segment)`);
  }
  assert.equal(new Set(FLAT_MODULE_ROUTES.map((r) => r.id)).size, 8);
  assert.equal(new Set(FLAT_MODULE_ROUTES.map((r) => r.path)).size, 8);
});

test('sidebar stays strictly minimal with Dashboard, Review, and Settings only', () => {
  assert.deepEqual(
    MINIMAL_SIDEBAR_ROUTES.map((item) => item.path),
    ['/dashboard', '/review', '/settings']
  );
  const sidebarIds = new Set(MINIMAL_SIDEBAR_ROUTES.map((item) => item.id));
  for (const route of FLAT_MODULE_ROUTES) {
    assert.equal(sidebarIds.has(route.id), false, `sidebar must not include training/analysis route ${route.path}`);
  }
});

test('default Command Palette groups routes under ANALYSIS, TRAINING, DATABASE, and WORKSPACE', () => {
  const groups = groupCommandPaletteResults('');
  assert.deepEqual(groups.map((g) => g.name), [...COMMAND_PALETTE_GROUP_ORDER]);
  assert.ok(groups.find((g) => g.name === 'ANALYSIS').items.some((i) => i.path === '/telemetry'));
  assert.ok(groups.find((g) => g.name === 'ANALYSIS').items.some((i) => i.path === '/prophylaxis'));
  assert.ok(groups.find((g) => g.name === 'ANALYSIS').items.some((i) => i.path === '/audit'));
  assert.ok(groups.find((g) => g.name === 'ANALYSIS').items.some((i) => i.path === '/pacing'));
  assert.ok(groups.find((g) => g.name === 'TRAINING').items.some((i) => i.path === '/visualization'));
  assert.ok(groups.find((g) => g.name === 'TRAINING').items.some((i) => i.path === '/woodpecker'));
  assert.ok(groups.find((g) => g.name === 'DATABASE').items.some((i) => i.path === '/openings'));
  assert.ok(groups.find((g) => g.name === 'DATABASE').items.some((i) => i.path === '/matrix'));
  assert.ok(COMMAND_PALETTE_ITEMS.length >= 12);
});

test('keyword search maps common chess terms to premium SaaS nomenclature', () => {
  const cases = [
    ['guess', '/telemetry', 'Grandmaster Telemetry'],
    ['master', '/telemetry', 'Grandmaster Telemetry'],
    ['game', '/telemetry', 'Grandmaster Telemetry'],
    ['time', '/pacing', 'Pacing Analytics'],
    ['clock', '/pacing', 'Pacing Analytics'],
    ['tank', '/pacing', 'Pacing Analytics'],
    ['endgame', '/woodpecker', 'Woodpecker Sprints'],
    ['mate', '/woodpecker', 'Woodpecker Sprints'],
    ['tactics', '/woodpecker', 'Woodpecker Sprints'],
    ['database', '/matrix', 'Position Matrix'],
    ['search', '/matrix', 'Position Matrix'],
    ['structure', '/matrix', 'Position Matrix'],
    ['prophylaxis', '/prophylaxis', 'Prophylaxis Engine'],
    ['candidate', '/prophylaxis', 'Prophylaxis Engine'],
    ['blunder', '/audit', 'Tactical Audit'],
    ['remediation', '/audit', 'Tactical Audit'],
    ['blindfold', '/visualization', 'Visualization Grid'],
    ['repertoire', '/openings', 'Opening DNA'],
    ['weakness', '/openings', 'Opening DNA']
  ];

  for (const [query, expectedPath, expectedTitle] of cases) {
    const results = searchCommandPalette(query);
    assert.ok(results.length > 0, `expected results for "${query}"`);
    assert.equal(
      results[0].path,
      expectedPath,
      `query "${query}" should surface ${expectedTitle} (${expectedPath}) first, got ${results[0].title} (${results[0].path})`
    );
    const grouped = groupCommandPaletteResults(query);
    assert.equal(grouped[0].items[0].path, expectedPath);
  }
});

test('fuzzy search tolerates adjacent-key typos and transpositions via Fuse.js + Damerau-Levenshtein', () => {
  assert.equal(COMMAND_PALETTE_FUSE_OPTIONS.threshold, 0.42);
  assert.equal(damerauLevenshteinDistance('endgane', 'endgame'), 1);
  assert.equal(damerauLevenshteinDistance('opemimg', 'opening'), 2);
  assert.equal(damerauLevenshteinDistance('clokc', 'clock'), 1);

  const typoCases = [
    ['endgane', '/woodpecker', 'Woodpecker Sprints'],
    ['opemimg', '/openings', 'Opening DNA'],
    ['tactisc', '/woodpecker', 'Woodpecker Sprints'],
    ['clokc', '/pacing', 'Pacing Analytics'],
    ['structre', '/matrix', 'Position Matrix'],
    ['databse', '/matrix', 'Position Matrix'],
    ['guss', '/telemetry', 'Grandmaster Telemetry'],
    ['telmetry', '/telemetry', 'Grandmaster Telemetry'],
    ['bludner', '/audit', 'Tactical Audit'],
    ['blidfold', '/visualization', 'Visualization Grid'],
    ['prophylaxsi', '/prophylaxis', 'Prophylaxis Engine'],
    ['pawn structre', '/matrix', 'Position Matrix']
  ];

  for (const [typoQuery, expectedPath, expectedTitle] of typoCases) {
    const results = searchCommandPalette(typoQuery);
    assert.ok(results.length > 0, `expected fuzzy results for typo "${typoQuery}"`);
    assert.equal(
      results[0].path,
      expectedPath,
      `typo "${typoQuery}" should resolve to ${expectedTitle} (${expectedPath}) first, got ${results[0].title} (${results[0].path})`
    );
  }
});

test('supports multi-token queries and rejects unrelated gibberish cleanly', () => {
  const pawnSearch = searchCommandPalette('pawn structure');
  assert.equal(pawnSearch[0]?.path, '/matrix');

  const guessMove = searchCommandPalette('guess the move');
  assert.equal(guessMove[0]?.path, '/telemetry');

  const none = searchCommandPalette('zzzz-no-chess-match');
  assert.deepEqual(none, []);
  assert.deepEqual(groupCommandPaletteResults('zzzz-no-chess-match'), []);
});

test('pathToSection, sectionToPath, and titleForSection round-trip flat routes cleanly', () => {
  for (const route of FLAT_MODULE_ROUTES) {
    assert.equal(pathToSection(route.path), route.id);
    assert.equal(sectionToPath(route.id), route.path);
    assert.ok(titleForSection(route.id).includes(route.title));
  }
  assert.equal(pathToSection('/opening'), 'openings');
  assert.equal(sectionToPath('openings'), '/openings');
  assert.equal(sectionToPath('settings', 'accounts'), '/settings/accounts');
  assert.equal(pathToSection('/settings/accounts'), 'settings');
  assert.equal(pathToSection('/unknown-path'), 'dashboard');
});
