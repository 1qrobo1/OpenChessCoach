// Pure export/import of user backups ("occ-backup", version 2; version 1 still imports).
//
//   exportBackup(data, { anonymize = true })
//       -> { ok: true, json, bytes, version }
//       -> { ok: false, error: { type, message, ...detail } }
//   importBackup(json)
//       -> { ok: true, data, version, anonymized, exportedAt }
//       -> { ok: false, error: { type, message, ...detail } }
//
// - Pure: no UI, no network, no storage; arguments are never mutated.
// - Neither function ever throws; every failure is a typed error result with
//   one of these types:
//     'invalid_input'        exportBackup: data/options of the wrong kind
//     'malformed_json'       importBackup: input is not a JSON string
//     'not_a_backup'         importBackup: valid JSON, but not an occ-backup
//     'version_mismatch'     importBackup: format version this build can't read
//     'malformed_schema'     importBackup/exportBackup: a section has the wrong shape
//     'oversize'             importBackup: over the 50 MiB limit (checked before parsing)
//     'serialization_failed' exportBackup: data cannot be serialized (e.g. cycles)
//     'internal_error'       importBackup: unexpected internal failure
// - The backup is a versioned JSON document the user downloads themselves;
//   no download is performed here.
//
// Backup sections (each optional in `data`; validated when present and filled
// with canonical defaults when absent), shaped after the app's persisted
// state (see state/dailyPlan.js and state/library.js):
//   settings       plain object (app settings, e.g. AI/coach preferences)
//   dailyPlan      { completions: plain object, streaks: plain object }
//                  completions mirrors the persisted daily completion map
//                  (date key -> completed task-id strings, the same shape
//                  currentStreak() reads); streaks carries the derived
//                  streak numbers (e.g. { current, best }).
//   trainingQueue  plain object (training queue/progress state, e.g. rating,
//                  attempts, correct, solved, solveTimes, woodpecker fields)
//   savedReviews   array of plain objects (saved review library items, the
//                  same items mergeReviewLibraries() manages)
//
// Anonymization replaces the value of every `playerName` key found anywhere
// in the data with a consistent pseudonym ("Player 1", "Player 2", ...),
// assigned in traversal order; the same name always maps to the same
// pseudonym within one backup.

export const BACKUP_FORMAT = 'occ-backup';
export const BACKUP_VERSION = 2;
// Older documents this build can migrate on import. Adding a version here
// requires extending migrateBackup() with the step that upgrades it.
export const READABLE_BACKUP_VERSIONS = Object.freeze([1, 2]);

// Import size limit: 50 MiB (50 * 1024 * 1024 bytes).
export const MAX_BACKUP_BYTES = 52_428_800;

const PLAYER_NAME_KEY = 'playerName';

const utf8 = new TextEncoder();

function byteLength(text) {
  return utf8.encode(text).length;
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function typeName(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

function fail(type, message, detail = {}) {
  return { ok: false, error: { type, message, ...detail } };
}

// Validate the four known sections, filling canonical defaults for absent
// ones. Returns { ok: true, value } or a typed error result.
function normalizeSections(data) {
  if (!isPlainObject(data)) {
    return fail('malformed_schema', `data must be a plain object, got ${typeName(data)}`);
  }

  let settings = data.settings;
  if (settings === undefined) {
    settings = {};
  } else if (!isPlainObject(settings)) {
    return fail('malformed_schema', `data.settings must be a plain object, got ${typeName(settings)}`);
  }

  let dailyPlan = data.dailyPlan;
  if (dailyPlan === undefined) {
    dailyPlan = { completions: {}, streaks: {} };
  } else {
    if (!isPlainObject(dailyPlan)) {
      return fail('malformed_schema', `data.dailyPlan must be a plain object, got ${typeName(dailyPlan)}`);
    }
    let completions = dailyPlan.completions;
    if (completions === undefined) {
      completions = {};
    } else {
      if (!isPlainObject(completions)) {
        return fail('malformed_schema', `data.dailyPlan.completions must be a plain object mapping date keys to arrays of task ids, got ${typeName(completions)}`);
      }
      for (const key of Object.keys(completions)) {
        const taskIds = completions[key];
        if (!Array.isArray(taskIds)) {
          return fail('malformed_schema', `data.dailyPlan.completions[${JSON.stringify(key)}] must be an array of task ids, got ${typeName(taskIds)}`);
        }
        for (let i = 0; i < taskIds.length; i += 1) {
          if (typeof taskIds[i] !== 'string') {
            return fail('malformed_schema', `data.dailyPlan.completions[${JSON.stringify(key)}][${i}] must be a string, got ${typeName(taskIds[i])}`);
          }
        }
      }
    }
    let streaks = dailyPlan.streaks;
    if (streaks === undefined) {
      streaks = {};
    } else if (!isPlainObject(streaks)) {
      return fail('malformed_schema', `data.dailyPlan.streaks must be a plain object, got ${typeName(streaks)}`);
    }
    dailyPlan = { completions, streaks };
  }

  let trainingQueue = data.trainingQueue;
  if (trainingQueue === undefined) {
    trainingQueue = {};
  } else if (!isPlainObject(trainingQueue)) {
    return fail('malformed_schema', `data.trainingQueue must be a plain object of training queue state, got ${typeName(trainingQueue)}`);
  }

  let savedReviews = data.savedReviews;
  if (savedReviews === undefined) {
    savedReviews = [];
  } else {
    if (!Array.isArray(savedReviews)) {
      return fail('malformed_schema', `data.savedReviews must be an array of plain objects, got ${typeName(savedReviews)}`);
    }
    for (let i = 0; i < savedReviews.length; i += 1) {
      if (!isPlainObject(savedReviews[i])) {
        return fail('malformed_schema', `data.savedReviews[${i}] must be a plain object, got ${typeName(savedReviews[i])}`);
      }
    }
  }

  return { ok: true, value: { settings, dailyPlan, trainingQueue, savedReviews } };
}

// Deep-copy `sections`, replacing every non-empty string value stored under a
// `playerName` key with a consistent pseudonym. Never mutates the input.
function anonymizeSections(sections) {
  const pseudonyms = new Map();
  const pseudonymFor = (name) => {
    let pseudonym = pseudonyms.get(name);
    if (pseudonym === undefined) {
      pseudonym = `Player ${pseudonyms.size + 1}`;
      pseudonyms.set(name, pseudonym);
    }
    return pseudonym;
  };
  const walk = (value) => {
    if (Array.isArray(value)) {
      return value.map(walk);
    }
    if (isPlainObject(value)) {
      const copy = {};
      for (const key of Object.keys(value)) {
        const child = value[key];
        copy[key] =
          key === PLAYER_NAME_KEY && typeof child === 'string' && child !== ''
            ? pseudonymFor(child)
            : walk(child);
      }
      return copy;
    }
    return value;
  };
  return walk(sections);
}

// Version migration stub. Version 2 only adds an envelope-level `meta` block
// (schema version plus where the document came from); no user data is moved or
// renamed, so v1 -> v2 is a stamp. A future version that changes fields extends
// this function with the real field steps and keeps the envelope stamp.
// Returns { ok: true, backup, migratedFrom } or a typed error result.
export function migrateBackup(backup) {
  if (!isPlainObject(backup)) {
    return fail('not_a_backup', `migrateBackup: expected a backup object, got ${typeName(backup)}`);
  }
  const fromVersion = backup.version;
  if (!READABLE_BACKUP_VERSIONS.includes(fromVersion)) {
    const found = fromVersion === undefined ? 'missing' : JSON.stringify(fromVersion);
    return fail(
      'version_mismatch',
      `migrateBackup: backup version ${found} is not supported; this build reads versions ${READABLE_BACKUP_VERSIONS.join(', ')}`,
      { found: fromVersion, expected: BACKUP_VERSION, readable: [...READABLE_BACKUP_VERSIONS] },
    );
  }
  if (fromVersion === BACKUP_VERSION) {
    return { ok: true, backup, migratedFrom: null };
  }
  const meta = {
    ...(isPlainObject(backup.meta) ? backup.meta : {}),
    schemaVersion: BACKUP_VERSION,
    migratedFrom: fromVersion,
  };
  return { ok: true, backup: { ...backup, version: BACKUP_VERSION, meta }, migratedFrom: fromVersion };
}

export function exportBackup(data, options) {
  try {
    const opts = options ?? {};
    if (!isPlainObject(opts)) {
      return fail('invalid_input', `exportBackup: options must be a plain object, got ${typeName(opts)}`);
    }
    const anonymize = opts.anonymize === undefined ? true : opts.anonymize;
    if (typeof anonymize !== 'boolean') {
      return fail('invalid_input', `exportBackup: options.anonymize must be a boolean, got ${typeName(anonymize)}`);
    }
    if (!isPlainObject(data)) {
      return fail('invalid_input', `exportBackup: data must be a plain object, got ${typeName(data)}`);
    }
    const sections = normalizeSections(data);
    if (!sections.ok) {
      return fail(sections.error.type, `exportBackup: ${sections.error.message}`);
    }

    const backup = {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      exportedAt: new Date().toISOString(),
      anonymized: anonymize,
      meta: { schemaVersion: BACKUP_VERSION, migratedFrom: null },
      data: anonymize ? anonymizeSections(sections.value) : sections.value,
    };
    const json = JSON.stringify(backup);
    return { ok: true, json, bytes: byteLength(json), version: BACKUP_VERSION };
  } catch (error) {
    return fail(
      'serialization_failed',
      `exportBackup: could not serialize backup (${error instanceof Error ? error.message : String(error)})`,
    );
  }
}

export function importBackup(json) {
  try {
    if (typeof json !== 'string') {
      return fail('malformed_json', `importBackup: expected a JSON string, got ${typeName(json)}`);
    }
    const bytes = byteLength(json);
    if (bytes > MAX_BACKUP_BYTES) {
      return fail(
        'oversize',
        `importBackup: backup is ${bytes} bytes; the limit is ${MAX_BACKUP_BYTES} bytes (50 MiB)`,
        { bytes, maxBytes: MAX_BACKUP_BYTES },
      );
    }
    let backup;
    try {
      backup = JSON.parse(json);
    } catch {
      return fail('malformed_json', 'importBackup: input is not valid JSON');
    }
    if (!isPlainObject(backup)) {
      return fail('not_a_backup', `importBackup: top-level value must be a backup object, got ${typeName(backup)}`);
    }
    if (backup.format !== BACKUP_FORMAT) {
      const found = backup.format === undefined ? 'missing' : JSON.stringify(backup.format);
      return fail('not_a_backup', `importBackup: format must be "${BACKUP_FORMAT}", got ${found}`);
    }
    if (!READABLE_BACKUP_VERSIONS.includes(backup.version)) {
      const found = backup.version === undefined ? 'missing' : JSON.stringify(backup.version);
      return fail(
        'version_mismatch',
        `importBackup: backup version ${found} is not supported; this build reads versions ${READABLE_BACKUP_VERSIONS.join(', ')} and exports version ${BACKUP_VERSION}`,
        { found: backup.version, expected: BACKUP_VERSION, readable: [...READABLE_BACKUP_VERSIONS] },
      );
    }
    const migration = migrateBackup(backup);
    if (!migration.ok) return migration;
    const document = migration.backup;
    const anonymized = backup.anonymized ?? false;
    if (typeof anonymized !== 'boolean') {
      return fail('malformed_schema', `importBackup: anonymized must be a boolean, got ${typeName(backup.anonymized)}`);
    }
    if (!isPlainObject(document.data)) {
      return fail('malformed_schema', `importBackup: data must be a plain object, got ${typeName(document.data)}`);
    }
    const sections = normalizeSections(document.data);
    if (!sections.ok) {
      return fail(sections.error.type, `importBackup: ${sections.error.message}`);
    }
    return {
      ok: true,
      data: sections.value,
      version: BACKUP_VERSION,
      migratedFrom: migration.migratedFrom,
      meta: isPlainObject(document.meta) ? document.meta : null,
      anonymized,
      exportedAt: typeof document.exportedAt === 'string' ? document.exportedAt : null,
    };
  } catch (error) {
    return fail(
      'internal_error',
      `importBackup: unexpected failure (${error instanceof Error ? error.message : String(error)})`,
    );
  }
}
