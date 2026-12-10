# TRACK LOG — Lane K (worktree C:\occ-backup, branch lane/backup)

## K1 — backup export/import module (apps/web)

Session 2026-10-27 (recovery after lost chat).

### Recovery findings
- No prior TRACK_LOG_K.md existed.
- git status --short: 2 untracked entries from the interrupted run:
  apps/web/src/state/backup.js and apps/web/test/ (backup.test.mjs).
  git diff --stat: empty (no tracked-file modifications).

### What was kept from the interrupted run
- Envelope: format "occ-backup", version 1, exportedAt, anonymized flag.
- Typed error results (invalid_input, malformed_json, not_a_backup,
  version_mismatch, malformed_schema, oversize, serialization_failed,
  internal_error); neither function throws.
- 50 MiB limit checked before parsing (MAX_BACKUP_BYTES = 52428800).
- Anonymization: every `playerName` key -> consistent "Player N" pseudonym.
- Purity: zero imports, no UI/network/storage, inputs never mutated.
- Test coverage categories: round trip, version mismatch, malformed input,
  oversize/boundary, anonymize, plus export errors, cycles, garbage.

### What was fixed, and why (grounded in read-only module study)
- Read dailyPlan.js, dnaStats.js, training.js, library.js, main.jsx (read-only).
- dailyPlan.completions is now the persisted daily completion map
  { dateKey: [taskId, ...] } — the shape trainingProgress.daily feeds and
  currentStreak() reads — instead of a bare string[] of dates.
- trainingQueue is now a plain object (training queue/progress state,
  TRAINING_DEFAULTS shape in library.js) instead of an array.
- Bug introduced during rework and caught by the tests: object shorthand
  `anonymized,` referenced an undefined variable in exportBackup's success
  path (every valid export returned serialization_failed). Fixed to
  `anonymized: anonymize`.

### Test placement
- Task allowed path apps/web/test/backup.test.mjs does not match where the
  existing web tests live: git ls-files shows every web test co-located with
  its source (apps/web/src/state/*.test.mjs, src/api, src/data, scripts);
  no tracked apps/web/test/ directory exists.
- Per the task's parenthetical ("put the test next to the existing web
  tests: find the directory with git ls-files"), the test lives at
  apps/web/src/state/backup.test.mjs, matching house style (default
  node:test import, ./backup.js import). The superseded interrupted-run
  copy in apps/web/test/ was removed after inspection; its content is
  preserved and updated at the new path.

### Commands and exact counts
- Baseline of interrupted run (before rework): node --test on the old test
  file: 17 tests, 17 pass, 0 fail, 0 skipped (old schema).
- After rework: node --test src\state\backup.test.mjs (apps/web):
  17 tests, 17 pass, 0 fail, 0 skipped.
- Full suite (background job, log C:\Base\lane-logs\K_npmtest.log):
  cmd: set STOCKFISH_PATH= && npm test --workspaces --if-present
  - @openchesscoach/web: 72 tests, 72 pass, 0 fail, 0 skipped
    (55 pre-existing + 17 backup).
  - @openchesscoach/api: 53 tests, 47 pass, 0 fail, 6 skipped
    (live-engine tests skip with STOCKFISH_PATH cleared, as expected).
  - @openchesscoach/core: 34 tests, 34 pass, 0 fail, 0 skipped.
  - Total: 159 tests, 153 pass, 0 fail, 6 skipped.

### Commit
- Files committed on lane/backup by explicit path:
  apps/web/src/state/backup.js, apps/web/src/state/backup.test.mjs,
  TRACK_LOG_K.md. See `git log -1` for the hash of this change.

### Leftovers / notes for next session
- Scratch dir C:\Users\vboxuser\K1-tmp removed after copying.
- Job artifacts: C:\Base\lane-logs\K_npmtest.{bat,log,done}.
- backup.js API summary for whoever wires the UI later:
  exportBackup(data, { anonymize = true }) -> { ok, json, bytes, version }
  or { ok: false, error: { type, message, ...detail } };
  importBackup(json) -> { ok, data, version, anonymized, exportedAt } or
  typed error. Sections: settings, dailyPlan { completions, streaks },
  trainingQueue, savedReviews.

## Session K2 (2026-10-29): version 2, migration stub, fuzz, format doc

Status: complete and committed on `lane/backup`.

### Changes
- `apps/web/src/state/backup.js`: `BACKUP_VERSION` is now 2; new
  `READABLE_BACKUP_VERSIONS = [1, 2]` and exported `migrateBackup(backup)`.
  Version 2 only adds an envelope-level `meta` block
  (`{ schemaVersion: 2, migratedFrom: null }` on export); migration stamps a v1
  document to v2 with `migratedFrom: 1` and leaves every data section untouched,
  so the stub is a pure envelope upgrade. Import still validates exactly as
  before, returns `version: 2`, `migratedFrom` and `meta`, and rejects versions
  it cannot read with `version_mismatch` (now carrying `readable`).
- `apps/web/src/state/backup.test.mjs`: existing v1 assumptions updated to v2
  (export version, import version, newer-version error found/expected), plus new
  tests for the v2 export stamp, v1 migration, no-op/idempotent migration,
  unknown-version rejection, meta preservation, and a 2,000-case seeded fuzz
  (seed 20261029) asserting the importer never throws and always returns either
  a valid four-section restore or a typed error.
- `docs/backup-format.md`: the format in prose: envelope, sections, versioning
  and migration, anonymization, limits and errors, and a usage example.

### Exact counts
```
cd C:\occ-backup\apps\web
  node --test src/state/backup.test.mjs
    tests 22  pass 22  fail 0  skipped 0  exit 0

cd C:\occ-backup ; set STOCKFISH_PATH= ; npm test --workspaces --if-present
  @openchesscoach/web   tests 77  pass 77  fail 0  skipped 0
  @openchesscoach/api   tests 53  pass 47  fail 0  skipped 6
  @openchesscoach/core  tests 34  pass 34  fail 0  skipped 0
  exit 0
```
The web count moved from 72 to 77 with the five new K2 tests. The 6 api skips
are the live-engine tests.

### Not done
- The migration stub only stamps the envelope; no field-level migration exists
  because v2 moves no data. A future version that renames sections must extend
  `migrateBackup()`.
- No UI hook or download helper was added (still out of scope).
