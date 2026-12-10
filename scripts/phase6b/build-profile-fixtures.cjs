#!/usr/bin/env node
// Build the checked-in fixtures for the classifier-profile tests.
// Reads frozen evidence read-only and labels it with the pristine c274d102
// classifier. Writes only under packages/chess-core/test/fixtures/profiles/.
// Usage: node build-profile-fixtures.cjs compat|groups|heldout
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CORE = path.resolve(__dirname, '..', '..', 'packages', 'chess-core', 'src', 'index.js');
const { classifyMove } = require(CORE);
const OUT = path.resolve(__dirname, '..', '..', 'packages', 'chess-core', 'test', 'fixtures', 'profiles');
const LOOP = 'F:/occ-backup-20261112/experiments/loop';
const DATA = path.join(LOOP, 'data');
const CORPUS = path.join(LOOP, 'chesscom-corpus');
const COMPAT = 'C:/occ-stabilization/benchmarks/phase6b-harness/phase6a-adapted-dataset.json';

fs.mkdirSync(OUT, { recursive: true });
const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const games = JSON.parse(fs.readFileSync(path.join(DATA, 'games.json'), 'utf8'));
const groupLines = fs.readFileSync(path.join(DATA, 'groups.jsonl'), 'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse);
const byGame = new Map();
for (const group of groupLines) {
  if (!byGame.has(group.g)) byGame.set(group.g, []);
  byGame.get(group.g).push(group);
}

function recordsFor(game) {
  return game.sans.map((san, i) => ({
    ply: i,
    uci: game.ucis[i],
    san,
    color: game.colors[i],
    prevFen: game.fens4[i],
    fen: game.fens4[i + 1],
    captured: /x/.test(san)
  }));
}
const recordCache = new Map();
function records(key) {
  if (!recordCache.has(key)) recordCache.set(key, recordsFor(games[key]));
  return recordCache.get(key);
}
function beforeOf(o) { return { rawCp: o.bf, bestMoveUci: o.bu, alternatives: (o.alts || []).map(([rawCp, bestMoveUci]) => ({ rawCp, bestMoveUci })) }; }
function afterOf(o) { return { rawCp: o.af, bestMoveUci: o.au }; }
function groupType(key, group) {
  const recs = records(key);
  const types = group.o.map((o) => classifyMove(recs[group.p - 1], group.p - 1, recs, beforeOf(o), afterOf(o)).type);
  const tally = {};
  for (const t of types) tally[t] = (tally[t] || 0) + 1;
  const ranked = Object.entries(tally).sort((a, b) => b[1] - a[1] || (types.indexOf(a[0]) - types.indexOf(b[0])));
  return { type: ranked[0][0], types, tie: ranked.length > 1 && ranked[0][1] === ranked[1][1] };
}
const rowOf = (key, group) => {
  const i = group.p - 1;
  const recs = records(key);
  const r = recs[i];
  return [key, group.p, r.color, r.uci, r.san, r.prevFen, r.fen, r.captured ? 1 : 0,
    group.o.map((o) => [o.bf, o.bu, o.af, o.au, (o.alts || []).map(([cp, uci]) => [cp, uci]), o.ml ?? null]),
    groupType(key, group).type];
};
const zlib = require('zlib');
const writeJsonl = (file, rows) => fs.writeFileSync(path.join(OUT, file + '.gz'), zlib.gzipSync(rows.map((r) => JSON.stringify(r)).join('\n') + '\n', { level: 9 }));
// Opaque fixture keys: the source game keys are not committed.
const anonKeys = (keys) => {
  const map = new Map();
  [...keys].sort().forEach((key, index) => map.set(key, 'g' + String(index + 1).padStart(3, '0')));
  return map;
};
const anonRow = (row, map) => { const copy = row.slice(); copy[0] = map.get(copy[0]); return copy; };

const part = process.argv[2];
if (part === 'compat') {
  const dataset = JSON.parse(fs.readFileSync(COMPAT, 'utf8'));
  const keys = ['pilot', 'development', 'primary', 'replication'].flatMap((k) => dataset.sets[k].map((g) => g.adaptation.sourceGameKey));
  const set = new Set(keys);
  const groups = groupLines.filter((g) => set.has(g.g));
  const used = [...new Set(groups.map((g) => g.g))];
  const map = anonKeys(used);
  writeJsonl('compat-games.jsonl', used.map((k) => [map.get(k), games[k].sans]));
  writeJsonl('compat-groups.jsonl', groups.map((g) => anonRow(rowOf(g.g, g), map)));
  const counts = {};
  for (const g of groups) { const t = groupType(g.g, g).type; counts[t] = (counts[t] || 0) + 1; }
  console.log('COMPAT games=' + used.length + ' groups=' + groups.length + ' labels=' + JSON.stringify(counts));
  console.log('COMPAT_SHA ' + sha(path.join(OUT, 'compat-groups.jsonl.gz')));
}
if (part === 'groups') {
  const N = 5000;
  const picked = [];
  for (const key of Object.keys(games)) {
    if (picked.length >= N) break;
    for (const g of byGame.get(key) || []) {
      if (picked.length >= N) break;
      if (g.tc === 'daily') continue;
      picked.push(g);
    }
  }
  const used = [...new Set(picked.map((g) => g.g))];
  const map = anonKeys(used);
  writeJsonl('groups5000-games.jsonl', used.map((k) => [map.get(k), games[k].sans]));
  writeJsonl('groups5000-groups.jsonl', picked.map((g) => anonRow(rowOf(g.g, g), map)));
  const counts = {};
  for (const g of picked) { const t = groupType(g.g, g).type; counts[t] = (counts[t] || 0) + 1; }
  console.log('GROUPS n=' + picked.length + ' games=' + used.length + ' labels=' + JSON.stringify(counts));
  console.log('GROUPS_SHA ' + sha(path.join(OUT, 'groups5000-groups.jsonl.gz')));
}
if (part === 'heldout') {
  // corpus held-out: derived rows with White-perspective cp and the top flag
  const split = JSON.parse(fs.readFileSync(path.join(LOOP, 'round4', 'split.json'), 'utf8'));
  const corpusRows = [];
  const pageErrors = { total: 0, plies: 0 };
  for (const id of split.held.ids) {
    const dump = JSON.parse(fs.readFileSync(path.join(CORPUS, 'dumps', 'label-dump-' + String(id).padStart(2, '0') + '.json'), 'utf8'));
    const meta = JSON.parse(fs.readFileSync(path.join(CORPUS, 'games.json'), 'utf8')).games.find((g) => g.id === id);
    for (const row of dump.rows) {
      corpusRows.push([meta.playerColor, row.side, row.ply - 1, row.before.rawCp, row.after.rawCp, row.uci === row.before.bestMoveUci ? 1 : 0]);
    }
    for (const side of ['player', 'opponent']) {
      const c = meta.counts[side];
      pageErrors.total += c.inaccuracy + c.mistake + c.miss + c.blunder;
      pageErrors.plies += Object.values(c).reduce((a, b) => a + b, 0);
    }
  }
  writeJsonl('corpus-heldout.jsonl', corpusRows);
  console.log('CORPUS_HELDOUT rows=' + corpusRows.length + ' page=' + pageErrors.total + '/' + pageErrors.plies + ' = ' + ((pageErrors.total / pageErrors.plies) * 100).toFixed(2));
  // chessigma held-out: non-daily groups with a majority label
  const cs = JSON.parse(fs.readFileSync(path.join(LOOP, 'split.json'), 'utf8'));
  const held = new Set(cs.heldout);
  const rows = [];
  for (const g of groupLines) {
    if (!held.has(g.g) || g.tc === 'daily' || !g.maj) continue;
    const i = g.p - 1;
    const rec = records(g.g)[i];
    rows.push([rec.color, i, g.o[0].bf, g.o[0].af, rec.uci === g.o[0].bu ? 1 : 0]);
  }
  writeJsonl('chessigma-heldout.jsonl', rows);
  console.log('CHESSIGMA_HELDOUT rows=' + rows.length + ' expected_error_rate=' + ((3072 / 20306) * 100).toFixed(2));
}
