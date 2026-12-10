import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyReportAttempt, completeReportSession, emptyReportProgress, migrateReportAttemptsFromTraining,
  migrateReportPracticeStorage, REPORT_MIGRATION_BACKUP_KEY, REPORT_PROGRESS_KEY,
  reportAttemptRecord, reportProgressStats
} from '../src/state/report-progress.js';

const TRAINING_KEY = 'openchesscoach.trainingProgress';

// Minimal localStorage stand-in: records every write in order, can refuse a
// specific key, and can answer a training read differently part-way through a run
// to imitate a second tab writing while this one works.
class FakeStorage {
  constructor(entries = {}) {
    this.entries = new Map(Object.entries(entries));
    this.failWrite = new Set();
    this.writes = [];
    this.trainingReads = 0;
    this.onTrainingRead = null;
  }

  getItem(key) {
    if (key === TRAINING_KEY) {
      this.trainingReads += 1;
      if (this.onTrainingRead) {
        const override = this.onTrainingRead(this.trainingReads, this.entries.has(key) ? this.entries.get(key) : null);
        if (override !== undefined) return override;
      }
    }
    return this.entries.has(key) ? this.entries.get(key) : null;
  }

  setItem(key, value) {
    if (this.failWrite.has(key)) throw new Error(`storage refused ${key}`);
    this.writes.push(key);
    this.entries.set(key, value);
  }
}

// Same shape as trainingSeed below, written out because this block is evaluated
// before trainingSeed exists.
const legacyTraining = {
  rating: 1524,
  attempts: 9,
  correct: 7,
  solved: { 'woodpecker-public-9': true, 'report-1q-0021-16': true, 'report-1q-0002-3': true },
  solveTimes: [
    { seconds: 12, at: 1700000000000, key: 'woodpecker-public-9', mode: 'woodpecker' },
    { seconds: 9, at: 200, key: 'report-1q-0021-16', mode: 'report' },
    { seconds: 5, at: 201, key: 'report-1q-0002-3', mode: 'report' }
  ],
  daily: {},
  woodpeckerCycle: 1,
  woodpeckerCyclesCompleted: 0,
  woodpeckerComplete: false
};

const legacyRaw = JSON.stringify(legacyTraining);
const preMigrationStorage = () => new FakeStorage({ [TRAINING_KEY]: legacyRaw });

const candidate = {
  puzzleKey: 'report-1q-0021-16',
  moveNumber: 8,
  color: 'b',
  san: 'Qh6',
  answerUci: 'g8f6',
  source: 'Report card · vs cv1124 · 2025-04-04',
  sourceId: '1q-0021',
  dimensionId: 'opening',
  provenance: {
    gameKey: '1q-0021', opponent: 'cv1124', date: '2025-04-04', timeControl: '600+0',
    playerColor: 'b', ply: 16, moveNumber: 8, playedSan: 'Qh6', bestMoveUci: 'g8f6', winPctLoss: 31.4
  }
};

const trainingSeed = {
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

test('a report attempt records provenance, not just a score', () => {
  const record = reportAttemptRecord(candidate, { correct: true, seconds: 9, at: 111, sessionId: 's1' });
  assert.equal(record.key, 'report-1q-0021-16');
  assert.equal(record.gameKey, '1q-0021');
  assert.equal(record.dimensionId, 'opening');
  assert.equal(record.ply, 16);
  assert.equal(record.moveNumber, 8);
  assert.equal(record.playerColor, 'b');
  assert.equal(record.playedSan, 'Qh6');
  assert.equal(record.answerUci, 'g8f6');
  assert.equal(record.opponent, 'cv1124');
  assert.equal(record.date, '2025-04-04');
  assert.equal(record.timeControl, '600+0');
  assert.equal(record.winPctLoss, 31.4);
  assert.equal(record.source, 'Report card · vs cv1124 · 2025-04-04');
  assert.equal(record.correct, true);
  assert.equal(record.seconds, 9);
  assert.equal(record.at, 111);
  assert.equal(record.sessionId, 's1');
});

test('report progress has its own counters and no rating', () => {
  const progress = applyReportAttempt(emptyReportProgress(), candidate, true, 9, { at: 1 });
  assert.equal(progress.attempts, 1);
  assert.equal(progress.correct, 1);
  assert.equal(progress.rating, undefined);
  assert.ok(progress.solved['report-1q-0021-16']);
  assert.equal(progress.records.length, 1);
  assert.equal(progress.lastAttemptAt, 1);
});

test('repeat and incorrect attempts count without duplicating the solved position', () => {
  let progress = applyReportAttempt(emptyReportProgress(), candidate, true, 9, { at: 1 });
  progress = applyReportAttempt(progress, candidate, false, 4, { at: 2 });
  progress = applyReportAttempt(progress, candidate, true, 3, { at: 3 });
  assert.equal(progress.attempts, 3);
  assert.equal(progress.correct, 2);
  assert.equal(Object.keys(progress.solved).length, 1);
  assert.equal(progress.records.map((entry) => entry.correct).join(','), 'true,false,true');
});

test('stats summarise accuracy, solved positions and sets finished', () => {
  let progress = applyReportAttempt(emptyReportProgress(), candidate, true, 9, { at: 5 });
  progress = applyReportAttempt(progress, { ...candidate, puzzleKey: 'report-1q-0002-3' }, false, 6, { at: 6 });
  progress = completeReportSession(progress);
  const stats = reportProgressStats(progress);
  assert.equal(stats.attempts, 2);
  assert.equal(stats.correct, 1);
  assert.equal(stats.accuracy, 50);
  assert.equal(stats.positionsSolved, 1);
  assert.equal(stats.sessionsCompleted, 1);
  assert.equal(stats.lastAttemptAt, 6);
  assert.equal(stats.recent.length, 2);
});

test('stats are empty rather than invented when nothing was drilled', () => {
  const stats = reportProgressStats(undefined);
  assert.equal(stats.attempts, 0);
  assert.equal(stats.accuracy, null);
  assert.equal(stats.positionsSolved, 0);
  assert.equal(stats.lastAttemptAt, null);
});

test('migration moves report drills out of training progress once', () => {
  const training = {
    ...trainingSeed,
    rating: 1524,
    attempts: 9,
    correct: 7,
    solved: { ...trainingSeed.solved, 'report-1q-0021-16': true, 'report-1q-0002-3': true },
    solveTimes: [
      ...trainingSeed.solveTimes,
      { seconds: 9, at: 200, key: 'report-1q-0021-16', mode: 'report' },
      { seconds: 5, at: 201, key: 'report-1q-0002-3', mode: 'report' }
    ]
  };
  const { training: next, report, migrated } = migrateReportAttemptsFromTraining(training, emptyReportProgress());
  assert.equal(migrated, 2);
  assert.equal(next.rating, 1500);
  assert.equal(next.attempts, 7);
  assert.equal(next.correct, 5);
  assert.deepEqual(next.solved, trainingSeed.solved);
  assert.deepEqual(next.solveTimes, trainingSeed.solveTimes);
  assert.equal(report.migratedFromTraining, true);
  assert.equal(Object.keys(report.solved).length, 2);
  assert.equal(report.records.length, 2);
  assert.equal(report.records[0].gameKey, '1q-0021');
  assert.equal(report.records[0].ply, 16);
  assert.equal(report.records[0].sessionId, 'migrated');

  const again = migrateReportAttemptsFromTraining(next, report);
  assert.equal(again.migrated, 0);
  assert.deepEqual(again.training, next);
  assert.deepEqual(again.report, report);
});

test('migration leaves a training history without report drills untouched', () => {
  const { training: next, report, migrated } = migrateReportAttemptsFromTraining(trainingSeed, emptyReportProgress());
  assert.equal(migrated, 0);
  assert.deepEqual(next, trainingSeed);
  assert.equal(report.migratedFromTraining, true);
  assert.equal(report.attempts, 0);
  assert.deepEqual(report.records, []);
});

test('a report drill never writes into the training shape', () => {
  const training = structuredClone(trainingSeed);
  const before = JSON.stringify(training);
  applyReportAttempt(emptyReportProgress(), candidate, true, 9);
  assert.equal(JSON.stringify(training), before);
});

test('storage migration writes the report store first, training second, the flag last', () => {
  const storage = preMigrationStorage();
  const result = migrateReportPracticeStorage(storage);
  assert.equal(result.migrated, 2);
  assert.equal(result.reason, 'migrated');
  assert.deepEqual(storage.writes, [REPORT_MIGRATION_BACKUP_KEY, REPORT_PROGRESS_KEY, TRAINING_KEY, REPORT_PROGRESS_KEY]);

  const storedTraining = JSON.parse(storage.getItem(TRAINING_KEY));
  assert.equal(storedTraining.rating, 1500);
  assert.equal(storedTraining.attempts, 7);
  assert.equal(storedTraining.correct, 5);
  assert.deepEqual(storedTraining.solved, trainingSeed.solved);
  assert.deepEqual(storedTraining.solveTimes, trainingSeed.solveTimes);

  const storedReport = JSON.parse(storage.getItem(REPORT_PROGRESS_KEY));
  assert.equal(storedReport.migratedFromTraining, true);
  assert.equal(storedReport.records.length, 2);
  assert.equal(storage.getItem(REPORT_MIGRATION_BACKUP_KEY), legacyRaw);
});

test('a report store the browser refuses is reported, and training is not touched', () => {
  const storage = preMigrationStorage();
  storage.failWrite.add(REPORT_PROGRESS_KEY);
  const result = migrateReportPracticeStorage(storage);
  assert.equal(result.migrated, 0);
  assert.equal(result.reason, 'report-write-failed');
  assert.equal(storage.getItem(TRAINING_KEY), legacyRaw);
  assert.equal(storage.getItem(REPORT_PROGRESS_KEY), null);
});

test('a training write that fails leaves the copied drills recoverable', () => {
  const storage = preMigrationStorage();
  storage.failWrite.add(TRAINING_KEY);
  const first = migrateReportPracticeStorage(storage);
  assert.equal(first.migrated, 0);
  assert.equal(first.reason, 'training-write-failed');
  assert.equal(storage.getItem(TRAINING_KEY), legacyRaw);

  const partial = JSON.parse(storage.getItem(REPORT_PROGRESS_KEY));
  assert.equal(partial.migratedFromTraining, false);
  assert.equal(partial.records.length, 2);

  // The retry must not append the same drills a second time.
  storage.failWrite.clear();
  const second = migrateReportPracticeStorage(storage);
  assert.equal(second.migrated, 2);
  assert.equal(second.reason, 'migrated');
  const storedReport = JSON.parse(storage.getItem(REPORT_PROGRESS_KEY));
  assert.equal(storedReport.records.length, 2);
  assert.equal(Object.keys(storedReport.solved).length, 2);
  assert.equal(storedReport.migratedFromTraining, true);
});

test('training changed by another tab stops the migration before it is overwritten', () => {
  const storage = preMigrationStorage();
  const otherTab = JSON.stringify({ ...legacyTraining, rating: 1548, attempts: 10 });
  storage.onTrainingRead = (readCount) => (readCount >= 2 ? otherTab : undefined);
  const result = migrateReportPracticeStorage(storage);
  assert.equal(result.migrated, 0);
  assert.equal(result.reason, 'training-changed');
  assert.equal(storage.getItem(TRAINING_KEY), otherTab);
  const storedReport = JSON.parse(storage.getItem(REPORT_PROGRESS_KEY));
  assert.equal(storedReport.migratedFromTraining, false);
});

test('an unparsable report store is never overwritten', () => {
  const storage = preMigrationStorage();
  storage.entries.set(REPORT_PROGRESS_KEY, '{not json');
  const result = migrateReportPracticeStorage(storage);
  assert.equal(result.migrated, 0);
  assert.equal(result.reason, 'report-unparsable');
  assert.equal(storage.getItem(REPORT_PROGRESS_KEY), '{not json');
  assert.equal(storage.getItem(TRAINING_KEY), legacyRaw);
  assert.deepEqual(storage.writes, []);
});

test('malformed training JSON is reported and nothing is written', () => {
  const storage = new FakeStorage({ [TRAINING_KEY]: '{oops' });
  const result = migrateReportPracticeStorage(storage);
  assert.equal(result.migrated, 0);
  assert.equal(result.reason, 'training-unparsable');
  assert.deepEqual(storage.writes, []);
  assert.equal(storage.getItem(TRAINING_KEY), '{oops');
});

test('an already migrated store is left completely alone', () => {
  const storage = preMigrationStorage();
  storage.entries.set(REPORT_PROGRESS_KEY, JSON.stringify({ ...emptyReportProgress(), migratedFromTraining: true }));
  const result = migrateReportPracticeStorage(storage);
  assert.equal(result.migrated, 0);
  assert.equal(result.reason, 'already-migrated');
  assert.deepEqual(storage.writes, []);
  assert.equal(storage.getItem(TRAINING_KEY), legacyRaw);
});

test('running the migration twice keeps one copy of each drill', () => {
  const storage = preMigrationStorage();
  assert.equal(migrateReportPracticeStorage(storage).migrated, 2);
  const again = migrateReportPracticeStorage(storage);
  assert.equal(again.migrated, 0);
  assert.equal(again.reason, 'already-migrated');
  const storedReport = JSON.parse(storage.getItem(REPORT_PROGRESS_KEY));
  assert.equal(storedReport.records.length, 2);
  const storedTraining = JSON.parse(storage.getItem(TRAINING_KEY));
  assert.equal(storedTraining.rating, 1500);
});

test('a training history with no report drills is byte-identical after migration', () => {
  const raw = JSON.stringify(trainingSeed);
  const storage = new FakeStorage({ [TRAINING_KEY]: raw });
  const result = migrateReportPracticeStorage(storage);
  assert.equal(result.migrated, 0);
  assert.equal(result.reason, 'nothing-to-migrate');
  assert.equal(storage.getItem(TRAINING_KEY), raw);
  const storedReport = JSON.parse(storage.getItem(REPORT_PROGRESS_KEY));
  assert.equal(storedReport.migratedFromTraining, true);
  assert.equal(storage.entries.has(REPORT_MIGRATION_BACKUP_KEY), false);
});

test('a browser that never saved training progress only gets the flag', () => {
  const storage = new FakeStorage();
  const result = migrateReportPracticeStorage(storage);
  assert.equal(result.migrated, 0);
  assert.equal(result.reason, 'nothing-to-migrate');
  assert.deepEqual(storage.writes, [REPORT_PROGRESS_KEY]);
  assert.equal(JSON.parse(storage.getItem(REPORT_PROGRESS_KEY)).migratedFromTraining, true);
});
