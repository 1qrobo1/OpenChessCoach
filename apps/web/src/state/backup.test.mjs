import test from 'node:test';
import assert from 'node:assert/strict';

import {
  exportBackup,
  importBackup,
  migrateBackup,
  BACKUP_FORMAT,
  BACKUP_VERSION,
  MAX_BACKUP_BYTES,
  READABLE_BACKUP_VERSIONS,
} from './backup.js';

// Fixtures mirror the app's persisted state (state/library.js,
// state/dailyPlan.js): a settings object, the daily completion map
// ({ dateKey: [taskIds] } -- the shape currentStreak() reads), the training
// progress object, and saved-review library items.
const fixture = () => ({
  settings: { setupComplete: true, enabled: false, features: { coachChat: true, puzzleHints: true, puzzleExplanations: false } },
  dailyPlan: {
    completions: { '2026-10-24': ['review', 'tactics'], '2026-10-25': ['opening'], '2026-10-26': ['blunders', 'conversion'] },
    streaks: { current: 3, best: 12, lastCompletedDate: '2026-10-26' }
  },
  trainingQueue: {
    rating: 1512,
    attempts: 40,
    correct: 27,
    solved: { '1-4': true, '2-9': true },
    solveTimes: [{ mode: 'tactics', key: '1-4', ms: 8100 }],
    woodpeckerCycle: 2,
    woodpeckerCyclesCompleted: 1,
    woodpeckerComplete: false
  },
  savedReviews: [
    { id: 2, title: 'Italian game', sourceKey: 'openchesscoach:2', review: { pgn: '1. e4 e5 2. Nf3 Nc6', records: [{ ply: 1, san: 'e4', color: 'w', classification: { type: 'book', bestMoveUci: 'e2e4' } }] } },
    { id: 1, title: 'Queens gambit', sourceKey: 'openchesscoach:1', review: { pgn: '1. d4 d5 2. c4 e6', records: [{ ply: 1, san: 'd4', color: 'w', classification: { type: 'book', bestMoveUci: 'd2d4' } }] } }
  ]
});

const namedFixture = () => ({
  settings: { playerName: 'Magnus', profile: { playerName: 'Judith' } },
  dailyPlan: { completions: { '2026-10-26': ['review'] }, streaks: { current: 1 } },
  trainingQueue: { rating: 1500, solved: {} },
  savedReviews: [
    { id: 1, title: 'Round 4 vs Magnus', playerName: 'Magnus', review: { pgn: '1. e4 e5' } },
    { id: 2, title: 'Blitz vs Judith', playerName: 'Judith', review: { pgn: '1. d4 d5' } }
  ]
});

const envelope = (data, extra = {}) =>
  JSON.stringify({ format: BACKUP_FORMAT, version: BACKUP_VERSION, ...extra, data });

test('round trip: export then import preserves all four sections', () => {
  const data = fixture();
  const exported = exportBackup(data);
  assert.equal(exported.ok, true);
  assert.equal(exported.version, BACKUP_VERSION);
  assert.equal(typeof exported.json, 'string');
  assert.equal(exported.bytes > 0, true);

  const parsed = JSON.parse(exported.json);
  assert.equal(parsed.format, BACKUP_FORMAT);
  assert.equal(parsed.version, 2);
  assert.equal(parsed.anonymized, true);
  assert.match(parsed.exportedAt, /^\d{4}-\d{2}-\d{2}T/);

  const imported = importBackup(exported.json);
  assert.equal(imported.ok, true);
  assert.deepEqual(imported.data, fixture());
  assert.equal(imported.version, 2);
  assert.equal(imported.anonymized, true);

  assert.deepEqual(data, fixture()); // input untouched
});

test('round trip: with player names and anonymize:false names are preserved', () => {
  const exported = exportBackup(namedFixture(), { anonymize: false });
  assert.equal(exported.ok, true);
  const parsed = JSON.parse(exported.json);
  assert.equal(parsed.anonymized, false);
  assert.equal(parsed.data.settings.playerName, 'Magnus');

  const imported = importBackup(exported.json);
  assert.equal(imported.ok, true);
  assert.equal(imported.anonymized, false);
  assert.deepEqual(imported.data, namedFixture());
});

test('round trip: empty data imports back as canonical defaults', () => {
  const exported = exportBackup({});
  assert.equal(exported.ok, true);
  const imported = importBackup(exported.json);
  assert.equal(imported.ok, true);
  assert.deepEqual(imported.data, {
    settings: {},
    dailyPlan: { completions: {}, streaks: {} },
    trainingQueue: {},
    savedReviews: []
  });
});

test('anonymize (default) replaces player names consistently', () => {
  const data = namedFixture();
  const exported = exportBackup(data); // anonymize defaults to true
  assert.equal(exported.ok, true);

  const parsed = JSON.parse(exported.json);
  assert.equal(parsed.anonymized, true);
  const { settings, dailyPlan, trainingQueue, savedReviews } = parsed.data;
  assert.equal(settings.playerName, 'Player 1');
  assert.equal(settings.profile.playerName, 'Player 2');
  assert.equal(savedReviews[0].playerName, 'Player 1'); // same name -> same pseudonym
  assert.equal(savedReviews[1].playerName, 'Player 2');
  assert.equal(savedReviews[0].title, 'Round 4 vs Magnus'); // non-name data intact
  assert.equal(trainingQueue.rating, 1500);
  assert.deepEqual(dailyPlan.completions, { '2026-10-26': ['review'] });

  const imported = importBackup(exported.json);
  assert.equal(imported.ok, true);
  assert.equal(imported.anonymized, true);
  assert.equal(imported.data.settings.playerName, 'Player 1');

  assert.deepEqual(data, namedFixture()); // input untouched
});

test('version mismatch: newer backup version is rejected', () => {
  const json = JSON.stringify({ format: BACKUP_FORMAT, version: BACKUP_VERSION + 1, data: {} });
  const result = importBackup(json);
  assert.equal(result.ok, false);
  assert.equal(result.error.type, 'version_mismatch');
  assert.equal(result.error.found, 3);
  assert.equal(result.error.expected, 2);
});

test('version mismatch: missing version is rejected', () => {
  const json = JSON.stringify({ format: BACKUP_FORMAT, data: {} });
  const result = importBackup(json);
  assert.equal(result.ok, false);
  assert.equal(result.error.type, 'version_mismatch');
});

test('malformed input: invalid JSON text is rejected', () => {
  for (const json of ['{oops', '{"format": "occ-backup",', 'not json at all', '']) {
    const result = importBackup(json);
    assert.equal(result.ok, false, `input: ${JSON.stringify(json)}`);
    assert.equal(result.error.type, 'malformed_json');
  }
});

test('malformed input: non-string input is rejected', () => {
  for (const json of [undefined, null, 42, {}, [], () => {}]) {
    const result = importBackup(json);
    assert.equal(result.ok, false);
    assert.equal(result.error.type, 'malformed_json');
  }
});

test('malformed input: valid JSON that is not a backup is rejected', () => {
  for (const json of [JSON.stringify({ hello: 'world' }), '"just a string"', '[1, 2, 3]', 'null']) {
    const result = importBackup(json);
    assert.equal(result.ok, false, `input: ${json}`);
    assert.equal(result.error.type, 'not_a_backup');
  }
});

test('malformed input: schema violations inside data are rejected', () => {
  const cases = [
    [],                                                       // data must be a plain object
    { settings: 42 },
    { settings: ['x'] },
    { dailyPlan: 'x' },
    { dailyPlan: { completions: 'x' } },                      // completions must be a map
    { dailyPlan: { completions: ['2026-01-01'] } },           // a bare array is not the completion map
    { dailyPlan: { completions: { '2026-01-01': 'review' } } },        // per-date value must be an array
    { dailyPlan: { completions: { '2026-01-01': ['review', 7] } } },   // task ids must be strings
    { dailyPlan: { streaks: [] } },
    { trainingQueue: 'x' },
    { trainingQueue: ['x'] },                                 // queue state is an object, not a list
    { savedReviews: 'x' },
    { savedReviews: [null] }
  ];
  for (const data of cases) {
    const result = importBackup(envelope(data));
    assert.equal(result.ok, false, `data: ${JSON.stringify(data)}`);
    assert.equal(result.error.type, 'malformed_schema');
  }
  const badAnonymizedFlag = importBackup(envelope({}, { anonymized: 'yes' }));
  assert.equal(badAnonymizedFlag.ok, false);
  assert.equal(badAnonymizedFlag.error.type, 'malformed_schema');
});

test('oversize: input larger than 50 MB is rejected before parsing', () => {
  const huge = 'x'.repeat(MAX_BACKUP_BYTES + 1);
  const result = importBackup(huge);
  assert.equal(result.ok, false);
  assert.equal(result.error.type, 'oversize');
  assert.equal(result.error.bytes, MAX_BACKUP_BYTES + 1);
  assert.equal(result.error.maxBytes, MAX_BACKUP_BYTES);
});

test('size boundary: exactly 50 MB is accepted, one byte more is rejected', () => {
  // Pure-ASCII envelope, padded via an ignored root-level key, so that
  // string length (chars) equals UTF-8 byte length exactly.
  const head = '{"format":"occ-backup","version":1,"data":{"settings":{"pad":"x"}},"filler":"';
  const tail = '"}';
  const fillerLength = MAX_BACKUP_BYTES - head.length - tail.length;
  const exact = head + 'x'.repeat(fillerLength) + tail;
  assert.equal(exact.length, MAX_BACKUP_BYTES);

  const atLimit = importBackup(exact);
  assert.equal(atLimit.ok, true);

  const overLimit = importBackup(head + 'x'.repeat(fillerLength + 1) + tail);
  assert.equal(overLimit.ok, false);
  assert.equal(overLimit.error.type, 'oversize');
});

test('export: rejects non-object data and bad options with typed errors', () => {
  for (const data of [undefined, null, 42, 'x', true, [], () => {}]) {
    const result = exportBackup(data);
    assert.equal(result.ok, false, `data: ${String(data)}`);
    assert.equal(result.error.type, 'invalid_input');
  }
  const badOptions = exportBackup({}, { anonymize: 'yes' });
  assert.equal(badOptions.ok, false);
  assert.equal(badOptions.error.type, 'invalid_input');

  const nullOptions = exportBackup({}, null);
  assert.equal(nullOptions.ok, true);
});

test('export: rejects wrong-typed sections with typed errors', () => {
  const cases = [
    { settings: 42 },
    { dailyPlan: { completions: { '2026-01-01': [1] } } },
    { dailyPlan: { completions: ['2026-01-01'] } },
    { dailyPlan: { streaks: 'x' } },
    { trainingQueue: 'x' },
    { trainingQueue: [] },
    { savedReviews: [3] }
  ];
  for (const data of cases) {
    const result = exportBackup(data);
    assert.equal(result.ok, false, `data: ${JSON.stringify(data)}`);
    assert.equal(result.error.type, 'malformed_schema');
  }
});

test('export: circular references return a typed error instead of throwing', () => {
  const withCycle = () => {
    const data = { settings: {} };
    data.settings.self = data;
    return data;
  };
  const anonymized = exportBackup(withCycle()); // exercises the deep walk
  assert.equal(anonymized.ok, false);
  assert.equal(anonymized.error.type, 'serialization_failed');

  const raw = exportBackup(withCycle(), { anonymize: false }); // exercises JSON.stringify
  assert.equal(raw.ok, false);
  assert.equal(raw.error.type, 'serialization_failed');
});

test('import: never throws on assorted garbage', () => {
  const garbage = [
    undefined, null, '', '   ', 'null', 'undefined', 'NaN', '[]',
    '3', '"x"', '{}', '{"format":"occ-backup"}', '{"format":"occ-backup","version":1}',
    Symbol('x'), 123456789
  ];
  for (const input of garbage) {
    let result;
    assert.doesNotThrow(() => { result = importBackup(input); }, `input: ${String(input)}`);
    assert.equal(typeof result, 'object', `input: ${String(input)}`);
    assert.equal(typeof result.ok, 'boolean', `input: ${String(input)}`);
    if (result.ok === false) {
      assert.equal(typeof result.error.type, 'string');
      assert.notEqual(result.error.type, '');
      assert.equal(typeof result.error.message, 'string');
    }
  }
});

test('import: ignores unknown envelope keys and drops unknown data sections', () => {
  const json = JSON.stringify({
    format: BACKUP_FORMAT,
    version: 1,
    exportedAt: '2026-10-26T00:00:00.000Z',
    anonymized: false,
    mysteryEnvelopeKey: { a: 1 },
    data: { settings: { theme: 'dark' }, futureSection: { x: 1 } }
  });
  const result = importBackup(json);
  assert.equal(result.ok, true);
  assert.equal(result.exportedAt, '2026-10-26T00:00:00.000Z');
  assert.deepEqual(Object.keys(result.data).sort(), ['dailyPlan', 'savedReviews', 'settings', 'trainingQueue']);
  assert.deepEqual(result.data.settings, { theme: 'dark' });
  assert.equal('futureSection' in result.data, false);
});

// ---------------------------------------------------------------------------
// Version 2: migration stub, readable versions, and seeded fuzzing
// ---------------------------------------------------------------------------

const v1Envelope = (data, extra = {}) =>
  JSON.stringify({ format: BACKUP_FORMAT, version: 1, ...extra, data });

test('export writes version 2 with a schema stamp', () => {
  const exported = exportBackup(fixture());
  assert.equal(exported.ok, true);
  assert.equal(exported.version, 2);
  const parsed = JSON.parse(exported.json);
  assert.equal(parsed.version, 2);
  assert.deepEqual(parsed.meta, { schemaVersion: 2, migratedFrom: null });

  const imported = importBackup(exported.json);
  assert.equal(imported.ok, true);
  assert.equal(imported.version, 2);
  assert.equal(imported.migratedFrom, null);
  assert.deepEqual(imported.data, fixture());
});

test('a version 1 backup is migrated to version 2 with data unchanged', () => {
  const result = importBackup(v1Envelope(fixture(), { exportedAt: '2026-10-26T00:00:00.000Z' }));
  assert.equal(result.ok, true);
  assert.equal(result.version, 2);
  assert.equal(result.migratedFrom, 1);
  assert.equal(result.meta.migratedFrom, 1);
  assert.equal(result.meta.schemaVersion, 2);
  assert.deepEqual(result.data, fixture());
  assert.equal(result.exportedAt, '2026-10-26T00:00:00.000Z');
});

test('migrateBackup is a no-op for version 2 and rejects unknown versions', () => {
  const current = { format: BACKUP_FORMAT, version: 2, data: {} };
  const same = migrateBackup(current);
  assert.equal(same.ok, true);
  assert.equal(same.migratedFrom, null);
  assert.equal(same.backup, current, 'a current document is passed through untouched');

  const future = migrateBackup({ format: BACKUP_FORMAT, version: 99, data: {} });
  assert.equal(future.ok, false);
  assert.equal(future.error.type, 'version_mismatch');
  assert.equal(future.error.found, 99);
  assert.deepEqual(future.error.readable, [...READABLE_BACKUP_VERSIONS]);

  const notAnObject = migrateBackup('nope');
  assert.equal(notAnObject.ok, false);
  assert.equal(notAnObject.error.type, 'not_a_backup');
});

test('migration preserves an existing meta block and only stamps the version', () => {
  const v1WithMeta = JSON.stringify({
    format: BACKUP_FORMAT,
    version: 1,
    meta: { origin: 'exported elsewhere' },
    data: { settings: { theme: 'dark' } },
  });
  const result = importBackup(v1WithMeta);
  assert.equal(result.ok, true);
  assert.equal(result.migratedFrom, 1);
  assert.equal(result.meta.origin, 'exported elsewhere');
  assert.equal(result.meta.schemaVersion, 2);
  assert.equal(result.meta.migratedFrom, 1);
  assert.deepEqual(result.data.settings, { theme: 'dark' });
});

function fuzzRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

test('fuzz: 2,000 seeded corrupted backups never throw and always return a typed result', () => {
  const caseCount = 2000;
  const seed = 20261029;
  const random = fuzzRandom(seed);
  const pick = (items) => items[Math.floor(random() * items.length)];
  const alphabet = '{}[]":,0123456789abcdefghijklmnopqrstuvwxyzABCDEFGRSTU \n\t#-_';
  const noise = (maxLength) => {
    let text = '';
    const length = Math.floor(random() * maxLength);
    for (let index = 0; index < length; index += 1) text += pick([...alphabet]);
    return text;
  };
  const valid = JSON.stringify({
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: '2026-10-26T00:00:00.000Z',
    anonymized: true,
    data: fixture(),
  });
  const validV1 = v1Envelope(fixture());

  for (let index = 0; index < caseCount; index += 1) {
    const strategy = Math.floor(random() * 6);
    let input;
    if (strategy === 0) {
      input = valid.slice(0, Math.floor(random() * valid.length));
    } else if (strategy === 1) {
      const at = Math.floor(random() * valid.length);
      input = valid.slice(0, at) + pick([...alphabet]) + valid.slice(at + 1);
    } else if (strategy === 2) {
      input = noise(400);
    } else if (strategy === 3) {
      input = JSON.stringify({
        format: random() < 0.5 ? BACKUP_FORMAT : 'not-a-backup',
        version: Math.floor(random() * 5),
        data: random() < 0.5 ? fixture() : noise(40),
      });
    } else if (strategy === 4) {
      input = validV1.slice(0, Math.floor(random() * validV1.length));
    } else {
      input = JSON.stringify({
        format: BACKUP_FORMAT,
        version: 1,
        data: {
          settings: random() < 0.5 ? noise(12) : {},
          dailyPlan: { completions: random() < 0.5 ? {} : [1, 2], streaks: random() < 0.5 ? {} : 'x' },
          trainingQueue: random() < 0.5 ? [] : {},
          savedReviews: random() < 0.5 ? [] : [random() < 0.5 ? {} : noise(8)]
        }
      });
    }

    let result;
    assert.doesNotThrow(() => { result = importBackup(input); }, `case ${index} (seed ${seed}) threw`);
    assert.equal(typeof result, 'object', `case ${index} returned no result`);
    assert.equal(typeof result.ok, 'boolean', `case ${index} has a non-boolean ok`);
    if (result.ok) {
      assert.deepEqual(Object.keys(result.data).sort(), ['dailyPlan', 'savedReviews', 'settings', 'trainingQueue'], `case ${index} restored an unexpected section set`);
      assert.equal(result.version, BACKUP_VERSION);
    } else {
      assert.equal(typeof result.error.type, 'string', `case ${index} has no error type`);
      assert.notEqual(result.error.type, '');
      assert.equal(typeof result.error.message, 'string', `case ${index} has no error message`);
      assert.ok(['malformed_json', 'not_a_backup', 'version_mismatch', 'malformed_schema', 'oversize', 'internal_error'].includes(result.error.type), `case ${index} produced ${result.error.type}`);
    }
  }
});
