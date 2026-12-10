import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MOBILE_PRIMARY_TABS,
  buildMobileMoreGroups,
  resolveMobileActiveTab
} from './mobile-nav.js';

test('MOBILE_PRIMARY_TABS exposes the four core mobile destinations', () => {
  assert.deepEqual(
    MOBILE_PRIMARY_TABS.map((tab) => tab.id),
    ['dashboard', 'review', 'analysis', 'puzzles']
  );
});

test('resolveMobileActiveTab highlights primary tabs and maps secondary sections to More', () => {
  assert.equal(resolveMobileActiveTab('dashboard'), 'dashboard');
  assert.equal(resolveMobileActiveTab('review'), 'review');
  assert.equal(resolveMobileActiveTab('analysis'), 'analysis');
  assert.equal(resolveMobileActiveTab('puzzles'), 'puzzles');
  assert.equal(resolveMobileActiveTab('puzzle-analysis'), 'puzzles');
  assert.equal(resolveMobileActiveTab('openings'), 'more');
  assert.equal(resolveMobileActiveTab('sparring'), 'more');
  assert.equal(resolveMobileActiveTab('settings'), 'more');
});

test('buildMobileMoreGroups resolves valid navigation pages without duplicates', () => {
  const groups = buildMobileMoreGroups();
  assert.equal(groups.length, 3);
  const ids = groups.flatMap((group) => group.items.map((item) => item.id));
  assert.equal(ids.length, new Set(ids).size);
  assert.ok(ids.includes('openings'));
  assert.ok(ids.includes('sparring'));
  assert.ok(ids.includes('dna'));
  assert.ok(ids.includes('settings'));
});
