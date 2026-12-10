# accuracy-reference.json — schema and conventions

This file documents the schema of `accuracy-reference.json` in this directory.
JSON cannot carry comments, so this companion file is the schema reference.
The calibration harness (`npm run calibrate`, see
`apps/api/scripts/calibrate.cjs`) reads the reference file, runs the app's
existing review pipeline over each referenced PGN at fixed settings, and
prints the side-by-side comparison against these numbers.

## Purpose and limits

The reference values are **reported numbers from an external site** (chess.com
game report). Chess.com's accuracy formula is proprietary and unpublished, so
agreement or disagreement with these numbers is diagnostic only — it is not
evidence of equivalence, and it does not calibrate anything by itself.
A single reference game proves nothing statistically; the harness exists so
that reference games can accumulate and the comparison can be reproduced with
one command.

## Top level

| Field     | Type   | Required | Meaning                                              |
| --------- | ------ | -------- | ---------------------------------------------------- |
| `version` | number | yes      | Schema version. Currently `1`.                        |
| `entries` | array  | yes      | Reference games. May be empty until PGNs are exported. |

## Entry

| Field     | Type   | Required | Meaning |
| --------- | ------ | -------- | ------- |
| `id`      | string | yes      | Stable, unique, non-empty identifier for the game. Used in reports. |
| `pgnPath` | string | yes      | Repository-relative path to the exported PGN, **or the literal string `MISSING`** when the PGN has not been exported yet. `null`/empty behave like `MISSING`. |
| `source`  | string | yes      | Where the reference numbers come from, e.g. `chess.com`. |
| `sides`   | object | yes      | Per-side reference values, under the keys `w` and `b`. |

`pgnPath` rules enforced by the harness:

- Absolute paths and paths that escape the repository root are rejected.
- Paths under `packages/chess-core/data/` are rejected: that directory is a
  protected dataset and must never be used for fixtures, nor may the harness
  read `C:\Base\chess-data` (absolute paths are rejected outright anyway).
- Entries whose PGN is `MISSING` (or whose file does not exist yet) are
  **skipped with a printed notice**; they never fail the run.

Suggested location for exported PGNs: `packages/chess-core/test/fixtures/pgn/<id>.pgn`.

## Side (`sides.w` / `sides.b`)

All values are **per side**, from that side's own perspective as reported by
the source site (chess.com reports accuracy and game rating separately for
White and Black).

| Field                | Type   | Required | Meaning |
| -------------------- | ------ | -------- | ------- |
| `player`             | string | no       | Player name, informational only. |
| `playerRating`       | number | no       | Player's rating at the time, informational only. |
| `accuracy`           | number | yes*     | Reference accuracy, 0–100. `null` if the source reported none (comparison for that side is then skipped and printed as `n/a`). |
| `estimatedGameRating`| number | yes*     | Reference "estimated game rating" (e.g. chess.com's per-side estimate). `null` if unreported. |
| `counts`             | object | no       | Per-classification move counts (see below). Missing classes count as 0. |

\* `accuracy` and `estimatedGameRating` may be `null` but the fields must be
present with `null` or a valid number; unknown count keys and negative or
non-integer counts are rejected so typos fail loudly.

### `counts`

Keys are the source site's classification names:

`brilliant`, `great`, `book`, `best`, `excellent`, `good`, `inaccuracy`,
`mistake`, `miss`, `blunder`

Each value is a non-negative integer. The sum should equal the number of moves
that side played in the game; the harness prints a sanity note when its own
reviewed move count differs, because that usually means the PGN and the
reference numbers describe different games or different inclusions.

Conventions the harness applies when comparing (printed in its report header):

- Our counts are taken from the review records of the analyzed side and
  **include book moves**, matching chess.com's presentation.
- Our classifier never emits `brilliant` or `miss`; those classes are counted
  as 0 on our side of the comparison.
- Our classifier can emit `only-move`, which chess.com does not report; those
  moves are printed separately and are not folded into any class.

## Experimental win%-drop classifier (calibration harness only)

`npm run calibrate` prints, per side, a second classification view computed by
an EXPERIMENTAL win%-drop classifier that lives only in the calibration
tooling (`apps/api/src/win-drop-classifier.js`). Production classification,
thresholds, and tests are unaffected.

Rules — follows Lichess's published behaviour; reimplemented independently
(no third-party source code used):

- Win% is the accuracy module's `winPercent` (0-100 scale, mover's
  perspective); the drop is `winBefore - winAfter`.
- EXPERIMENTAL candidate thresholds (win% points, not tuned): a move is judged
  at the highest threshold its drop reaches (>=): inaccuracy >= 5,
  mistake >= 10, blunder >= 15. Below 5 the cp rule gives 'none' and the mate
  rules apply.
- Mate rules (mover-perspective scores; applied only when the cp rule gave
  'none'):
  1. before = centipawns, after = the mover is being mated: judged by the cp
     before — below -999 inaccuracy, below -700 mistake, else blunder.
  2. before = the mover has a forced mate, after = centipawns or the mover is
     being mated: judged by the cp after (0 when the mover is being mated) —
     above 999 inaccuracy, above 700 mistake, else blunder.
  3. a mate the mover still holds (even if slower) or has delivered: 'none'.
- Output is only inaccuracy / mistake / blunder / none. Missing or non-finite
  scores classify as 'none' (cannot judge).

For the printed comparison, chess.com's and our ladder's Miss counts are
merged into the blunder row (both denote squandered decisive advantages);
the win-drop classifier produces no miss, brilliant, or great — those rows
show n/a, and a 'none' row shows the win-drop move count.

## Optional per-side `lichess` block

Any side may carry a `lichess` object with Lichess's own game-report numbers.
Every field is nullable (absent fields read as null) and the whole block is
optional; existing chess.com-only entries remain valid without it.

| Field | Type | Meaning |
| --- | --- | --- |
| `inaccuracies`, `mistakes`, `blunders` | non-negative integer or null | Lichess's judgment counts for that side. |
| `acpl` | non-negative number or null | Lichess's average centipawn loss. |
| `accuracy` | 0-100 or null | Lichess's overall accuracy. |
| `openingAccuracy`, `middlegameAccuracy`, `endgameAccuracy` | 0-100 or null | Lichess's per-phase accuracy. |

These are reference numbers only: the harness reports them beside our
measures; no phase model exists on our side, so phase comparisons print
"no phase model" for ours. The chess.com `accuracy` / `estimatedGameRating`
fields stay null for lichess-sourced entries.
