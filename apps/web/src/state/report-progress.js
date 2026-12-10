// Progress for Report card practice, deliberately separate from puzzle training.
//
// Ordinary training keeps its rating, attempt counts, solved keys and solve
// history in `openchesscoach.trainingProgress`. A report drill is a different
// activity: it is graded against a stored recommendation from the player's own
// game, not against a puzzle answer, so folding it into that store inflates the
// puzzle rating. Everything here lives under its own key with its own counters,
// and every attempt keeps the provenance of the position it came from.
//
// The *set* of positions is still session state (see state/report-practice.js);
// only finished attempts and their statistics persist, and the UI says so.
import { TRAINING_PROGRESS_KEY } from './library.js';

export const REPORT_PROGRESS_KEY = 'openchesscoach.reportPracticeProgress';
export const REPORT_PROGRESS_VERSION = 1;
export const REPORT_RECORD_LIMIT = 200;
// Written once, before the training store is ever rewritten, so the pre-migration
// puzzle progress can be restored by hand if a migration turns out to be wrong.
export const REPORT_MIGRATION_BACKUP_KEY = 'openchesscoach.trainingProgress.preReportMigration';

function emptyProgress() {
  return {
    version: REPORT_PROGRESS_VERSION,
    attempts: 0,
    correct: 0,
    solved: {},
    records: [],
    sessionsCompleted: 0,
    lastAttemptAt: null,
    migratedFromTraining: false
  };
}

function browserStorage() {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch (_error) {
    return null;
  }
}

export function emptyReportProgress() {
  return emptyProgress();
}

export function readReportProgress(storage = browserStorage()) {
  if (!storage) return emptyProgress();
  try {
    const saved = JSON.parse(storage.getItem(REPORT_PROGRESS_KEY) || '{}');
    return {
      ...emptyProgress(),
      ...saved,
      solved: { ...(saved.solved || {}) },
      records: Array.isArray(saved.records) ? saved.records : []
    };
  } catch (_error) {
    return emptyProgress();
  }
}

// Returns false when the browser refuses storage, so the page can say the drill
// will not be remembered instead of implying it was saved.
export function saveReportProgress(progress, storage = browserStorage()) {
  if (!storage) return false;
  try {
    storage.setItem(REPORT_PROGRESS_KEY, JSON.stringify(progress));
    return true;
  } catch (_error) {
    return false;
  }
}

// Raw write to any key, reporting whether the browser accepted it. Used for the
// backup copy and for the training store, which must not be reported as written
// when the browser refused it.
function writeStorageValue(storage, key, value) {
  try {
    storage.setItem(key, value);
    return true;
  } catch (_error) {
    return false;
  }
}

// One attempt record. Provenance comes from the candidate built in
// state/report-practice.js: game key, ply, move number, the move actually played
// in the game, the stored recommendation it was graded against, and the report
// dimension it was surfaced under.
export function reportAttemptRecord(candidate, { correct, seconds, at = Date.now(), sessionId = null } = {}) {
  const provenance = candidate?.provenance || {};
  return {
    key: candidate?.puzzleKey || null,
    gameKey: provenance.gameKey || candidate?.sourceId || null,
    dimensionId: candidate?.dimensionId || null,
    ply: provenance.ply ?? null,
    moveNumber: provenance.moveNumber ?? candidate?.moveNumber ?? null,
    playerColor: provenance.playerColor || candidate?.color || null,
    playedSan: provenance.playedSan || candidate?.san || '',
    answerUci: provenance.bestMoveUci || candidate?.answerUci || null,
    opponent: provenance.opponent || '',
    date: provenance.date || null,
    timeControl: provenance.timeControl || null,
    winPctLoss: provenance.winPctLoss ?? null,
    source: candidate?.source || '',
    correct: Boolean(correct),
    seconds: Math.max(0, Number(seconds) || 0),
    at,
    sessionId
  };
}

export function applyReportAttempt(progress, candidate, correct, seconds, meta = {}) {
  const base = progress && typeof progress === 'object' ? progress : emptyProgress();
  const record = reportAttemptRecord(candidate, { ...meta, correct, seconds });
  // Only a correct attempt marks the position as solved; a miss is recorded but
  // must not inflate the "positions solved" statistic.
  const solved = record.key && correct
    ? {
      ...(base.solved || {}),
      [record.key]: {
        at: record.at,
        gameKey: record.gameKey,
        ply: record.ply,
        playedSan: record.playedSan,
        answerUci: record.answerUci,
        dimensionId: record.dimensionId
      }
    }
    : { ...(base.solved || {}) };
  return {
    ...base,
    version: REPORT_PROGRESS_VERSION,
    attempts: (base.attempts || 0) + 1,
    correct: (base.correct || 0) + (correct ? 1 : 0),
    solved,
    records: [...(base.records || []), record].slice(-REPORT_RECORD_LIMIT),
    lastAttemptAt: record.at
  };
}

export function completeReportSession(progress) {
  const base = progress && typeof progress === 'object' ? progress : emptyProgress();
  return { ...base, sessionsCompleted: (base.sessionsCompleted || 0) + 1 };
}

export function reportProgressStats(progress) {
  const base = progress && typeof progress === 'object' ? progress : emptyProgress();
  const attempts = base.attempts || 0;
  const correct = base.correct || 0;
  return {
    attempts,
    correct,
    accuracy: attempts ? Math.round((correct / attempts) * 100) : null,
    positionsSolved: Object.keys(base.solved || {}).length,
    sessionsCompleted: base.sessionsCompleted || 0,
    lastAttemptAt: base.lastAttemptAt || null,
    recent: (base.records || []).slice(-3).reverse()
  };
}

function keyGame(key) {
  const rest = String(key || '').replace(/^report-/, '');
  const cut = rest.lastIndexOf('-');
  if (cut <= 0) return { gameKey: rest, ply: null };
  const ply = Number(rest.slice(cut + 1));
  return { gameKey: rest.slice(0, cut), ply: Number.isFinite(ply) ? ply : null };
}

// Earlier builds recorded report drills in ordinary training progress, which
// inflated the puzzle rating and added report keys to the puzzle history. This
// moves those records across exactly once: solved keys are removed, the rating
// goes back down by the 12 points each first solve added, and the matching solve
// times become report records. Incorrect report attempts were never counted in
// training progress, so attempt totals are restored for solves only.
export function migrateReportAttemptsFromTraining(training, report) {
  const trainingNext = { ...(training || {}) };
  const reportBase = report && typeof report === 'object' ? report : emptyProgress();
  if (reportBase.migratedFromTraining) {
    return { training: trainingNext, report: reportBase, migrated: 0 };
  }
  const solved = { ...(trainingNext.solved || {}) };
  const solveTimes = Array.isArray(trainingNext.solveTimes) ? trainingNext.solveTimes : [];
  const reportKeys = Object.keys(solved).filter((key) => key.startsWith('report-'));
  const reportTimes = solveTimes.filter((item) => item?.mode === 'report');
  const reportSolved = { ...(reportBase.solved || {}) };
  const records = [...(reportBase.records || [])];
  // A key that is already in the report store is never appended again: an
  // interrupted run, or the same run in another tab, would otherwise duplicate
  // every migrated drill.
  const seenKeys = new Set(records.map((entry) => entry?.key).filter(Boolean));

  for (const key of reportKeys) delete solved[key];
  for (const item of reportTimes) {
    if (!item?.key) continue;
    if (seenKeys.has(item.key)) continue;
    seenKeys.add(item.key);
    const { gameKey, ply } = keyGame(item.key);
    reportSolved[item.key] = reportSolved[item.key] || { at: item.at, gameKey, ply };
    records.push({
      key: item.key,
      gameKey,
      dimensionId: null,
      ply,
      moveNumber: ply ? Math.ceil(ply / 2) : null,
      playerColor: null,
      playedSan: '',
      answerUci: null,
      opponent: '',
      date: null,
      timeControl: null,
      winPctLoss: null,
      source: 'Migrated from training history',
      correct: true,
      seconds: Number(item.seconds) || 0,
      at: item.at || Date.now(),
      sessionId: 'migrated'
    });
  }

  if (!reportKeys.length && !reportTimes.length) {
    return { training: trainingNext, report: { ...reportBase, migratedFromTraining: true }, migrated: 0 };
  }

  const migrated = Math.max(reportKeys.length, reportTimes.length);
  const trainingWithHistory = {
    ...trainingNext,
    rating: Math.max(100, Number(trainingNext.rating ?? 1500) - 12 * reportKeys.length),
    attempts: Math.max(0, Number(trainingNext.attempts || 0) - reportTimes.length),
    correct: Math.max(0, Number(trainingNext.correct || 0) - reportTimes.length),
    solved,
    solveTimes: solveTimes.filter((item) => item?.mode !== 'report')
  };
  const reportNext = {
    ...reportBase,
    attemptCountsMigrated: false,
    attempts: Math.max(reportBase.attempts || 0, reportTimes.length),
    correct: Math.max(reportBase.correct || 0, reportTimes.length),
    solved: reportSolved,
    records: records.slice(-REPORT_RECORD_LIMIT),
    migratedFromTraining: true
  };
  return { training: trainingWithHistory, report: reportNext, migrated };
}

// Storage-level wrapper used once at app start-up. Both stores are read directly
// so a browser that never ran the old build is untouched apart from the flag.
//
// Ordering is deliberate. The report store is written before the training store,
// so a quota failure cannot delete drills that were never copied. The flag is
// written last, so an interrupted run stays retryable. The raw training string is
// compared across the run, so a second tab's progress cannot be replaced with this
// tab's stale snapshot. Every abort returns a reason instead of reporting a
// migration that did not happen.
export function migrateReportPracticeStorage(storage = browserStorage()) {
  if (!storage) return { migrated: 0, reason: 'no-storage' };
  try {
    const rawTraining = storage.getItem(TRAINING_PROGRESS_KEY);
    let training = null;
    if (typeof rawTraining === 'string' && rawTraining.trim()) {
      try {
        training = JSON.parse(rawTraining);
      } catch (_error) {
        return { migrated: 0, reason: 'training-unparsable' };
      }
    }

    const rawReport = storage.getItem(REPORT_PROGRESS_KEY);
    let savedReport = null;
    if (typeof rawReport === 'string' && rawReport.trim()) {
      try {
        savedReport = JSON.parse(rawReport);
      } catch (_error) {
        // Never overwrite a report store the browser cannot parse: the user's
        // drills are in there, even if this build cannot read them.
        return { migrated: 0, reason: 'report-unparsable' };
      }
    }
    const usableReport = savedReport && typeof savedReport === 'object' && !Array.isArray(savedReport) ? savedReport : {};
    const report = {
      ...emptyProgress(),
      ...usableReport,
      solved: { ...(usableReport.solved || {}) },
      records: Array.isArray(usableReport.records) ? usableReport.records : []
    };

    if (report.migratedFromTraining) return { migrated: 0, reason: 'already-migrated' };

    if (!training || typeof training !== 'object' || Array.isArray(training)) {
      const flagged = saveReportProgress({ ...report, migratedFromTraining: true }, storage);
      return { migrated: 0, reason: flagged ? 'nothing-to-migrate' : 'flag-write-failed' };
    }

    const result = migrateReportAttemptsFromTraining(training, report);
    if (!result.migrated) {
      const flagged = saveReportProgress({ ...result.report, migratedFromTraining: true }, storage);
      return { migrated: 0, reason: flagged ? 'nothing-to-migrate' : 'flag-write-failed' };
    }

    // Keep the exact pre-migration training string, once, before rewriting anything.
    if (!storage.getItem(REPORT_MIGRATION_BACKUP_KEY)) {
      if (typeof rawTraining === 'string' && !writeStorageValue(storage, REPORT_MIGRATION_BACKUP_KEY, rawTraining)) {
        return { migrated: 0, reason: 'backup-write-failed' };
      }
    }

    // Report store first, and it has to actually be stored before training changes.
    const pendingReport = { ...result.report, migratedFromTraining: false };
    if (!saveReportProgress(pendingReport, storage)) {
      return { migrated: 0, reason: 'report-write-failed' };
    }
    if (storage.getItem(TRAINING_PROGRESS_KEY) !== rawTraining) {
      return { migrated: 0, reason: 'training-changed' };
    }
    if (!writeStorageValue(storage, TRAINING_PROGRESS_KEY, JSON.stringify(result.training))) {
      return { migrated: 0, reason: 'training-write-failed' };
    }
    // The flag goes last: it is the marker that lets a retry find its own work.
    if (!saveReportProgress(result.report, storage)) {
      return { migrated: result.migrated, reason: 'flag-write-failed' };
    }
    return { migrated: result.migrated, reason: 'migrated' };
  } catch (_error) {
    return { migrated: 0, reason: 'unexpected-error' };
  }
}
