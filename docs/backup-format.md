# Backup format

OpenChessCoach backups are plain JSON documents that you download and keep
yourself. Exporting and importing are pure functions in
`apps/web/src/state/backup.js`: they never touch the network, the UI or
browser storage, and they never modify the objects you pass in.

## Envelope

```json
{
  "format": "occ-backup",
  "version": 2,
  "exportedAt": "2026-10-26T00:00:00.000Z",
  "anonymized": true,
  "meta": { "schemaVersion": 2, "migratedFrom": null },
  "data": { "settings": {}, "dailyPlan": {}, "trainingQueue": {}, "savedReviews": [] }
}
```

- `format` must be exactly `occ-backup`; anything else is not a backup.
- `version` is the document version. This build writes version 2 and reads
  versions 1 and 2.
- `exportedAt` is an ISO timestamp recorded at export time. It is informational
  and is returned as `null` when a document does not carry one.
- `anonymized` says whether player names were replaced on export.
- `meta.schemaVersion` repeats the version inside the metadata block, and
  `meta.migratedFrom` names the version a document was upgraded from (or
  `null` for a fresh export).
- `data` holds the four restore sections. Missing sections are filled with
  canonical defaults; unknown sections are ignored so a newer app can add
  sections without breaking this build.

## Sections

| Section | Shape | Default when absent |
|---|---|---|
| `settings` | plain object (app/AI/coach preferences) | `{}` |
| `dailyPlan` | `{ completions, streaks }`; `completions` maps a date key to an array of task-id strings | `{ completions: {}, streaks: {} }` |
| `trainingQueue` | plain object (rating, attempts, solved map, solve times, Woodpecker fields) | `{}` |
| `savedReviews` | array of plain-object review library items | `[]` |

Validation is structural, not field-by-field: the shapes above must hold, but the
app is free to change the contents of `settings`, `streaks`, queue fields and
review items without a format bump.

## Versions and migration

Version 2 adds the `meta` block only; no user data moves. Importing a version 1
document runs `migrateBackup()`, which stamps `version: 2` and
`meta.schemaVersion: 2` and records `meta.migratedFrom: 1`, then validates the
data exactly as before. Migration is idempotent for version 2 documents (they
are passed through untouched) and refuses versions this build does not know.
A future version that renames or moves data adds a real step to
`migrateBackup()`; the envelope stamp stays the same.

## Anonymization

With `anonymize: true` (the default), every non-empty string stored under a
`playerName` key anywhere in the data is replaced by `Player 1`, `Player 2`, ...
The mapping is consistent inside one backup, so the same person keeps the same
pseudonym across settings, the training queue and saved reviews. Other text
(such as a review title that happens to contain a name) is left alone.

## Limits and errors

- Import refuses documents larger than 50 MiB (52,428,800 bytes). The size is
  measured in UTF-8 bytes before parsing.
- Neither function throws. Failures come back as
  `{ ok: false, error: { type, message } }` with one of: `invalid_input`,
  `malformed_json`, `not_a_backup`, `version_mismatch`, `malformed_schema`,
  `oversize`, `serialization_failed` (export only, e.g. circular data) or
  `internal_error`.

## Example: exporting and restoring

```js
import { exportBackup, importBackup } from './state/backup.js';

const exported = exportBackup({ settings, dailyPlan, trainingQueue, savedReviews });
if (!exported.ok) throw new Error(exported.error.message);
downloadFile('occ-backup.json', exported.json); // the app's own download helper

const restored = importBackup(fileText);
if (!restored.ok) throw new Error(restored.error.message);
applySettings(restored.data.settings); // and so on for the other sections
```
