import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EXTERNAL_LINK_BASE, LICHESS_LINK_GROUPS, LICHESS_PUZZLE_LINKS, IN_THE_MEANTIME_LINKS
} from './external-links.js';

// The exact set of lichess.org paths this feature may link to.
const REQUIRED_PATHS = [
  '/training', '/training/themes', '/streak', '/storm', '/racer', '/learn',
  '/practice', '/training/coordinate', '/opening', '/study', '/broadcast',
  '/video', '/editor', '/paste'
];

const collectLinks = () => {
  const links = [];
  for (const group of LICHESS_LINK_GROUPS) {
    for (const link of group.links) links.push({ ...link, source: `group:${group.id}` });
  }
  for (const link of LICHESS_PUZZLE_LINKS) links.push({ ...link, source: 'puzzles-card' });
  for (const [id, list] of Object.entries(IN_THE_MEANTIME_LINKS)) {
    for (const link of list) links.push({ ...link, source: `meantime:${id}` });
  }
  return links;
};

test('every external link is https on lichess.org with no query string', () => {
  for (const link of collectLinks()) {
    const url = `${EXTERNAL_LINK_BASE}${link.path}`;
    const parsed = new URL(url);
    assert.equal(parsed.protocol, 'https:', `${url} (${link.source}) must be https`);
    assert.equal(parsed.hostname, 'lichess.org', `${url} (${link.source}) must be on lichess.org`);
    assert.equal(parsed.search, '', `${url} (${link.source}) must not carry a query string`);
    assert.equal(parsed.hash, '', `${url} (${link.source}) must not carry a fragment`);
    assert.ok(url.startsWith('https://lichess.org/'), `${url} (${link.source}) must stay on the lichess.org origin`);
    assert.ok(!/^[a-z][a-z0-9+.-]*:/i.test(link.path) && !link.path.startsWith('//'), `${link.path} (${link.source}) must be a plain path, not another URL form`);
    assert.equal(EXTERNAL_LINK_BASE, 'https://lichess.org');
  }
});

test('the data file contains exactly the required lichess.org paths', () => {
  const paths = [...new Set(collectLinks().map((link) => link.path))].sort();
  assert.deepEqual(paths, [...REQUIRED_PATHS].sort());
});

test('the More resources groups are Puzzles, Learn, Openings, and Tools with all 14 links', () => {
  assert.deepEqual(LICHESS_LINK_GROUPS.map((group) => group.id), ['puzzles', 'learn', 'openings', 'tools']);
  assert.equal(LICHESS_LINK_GROUPS.reduce((sum, group) => sum + group.links.length, 0), 14);
  assert.equal(new Set(LICHESS_LINK_GROUPS.flatMap((group) => group.links.map((link) => link.path))).size, 14);
});

test('in-the-meantime links exist for the upcoming sidebar items only', () => {
  // The Opening Trainer has shipped, so Courses is the only upcoming item
  // that still needs placeholder links.
  assert.deepEqual(Object.keys(IN_THE_MEANTIME_LINKS).sort(), ['courses']);
});
