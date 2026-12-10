# TRACK_LOG_Q

## Session: core property tests, lane Q (Q1)

**Date:** 2026-10-29
**Worktree:** `C:\occ-core`  **Branch:** `lane/core-tests`  **Base:** `20f93bf`

Status: Q1 complete and committed. Q2 is not run in this session (see below).

## Q1 — seeded property tests

File: `packages/chess-core/test/classification-properties.test.js` (tests only;
no production file was changed).

Six properties, 2,000 seeded cases each, driven by a fixed mulberry32 PRNG with
`MASTER_SEED = 20261026` and one derived seed per property. On the first
violation the runner fails with the master seed, the property seed, the case
index and the exact JSON input.

| # | Property | Seed |
|---|---|---|
| 1 | White/Black mirror symmetry (type, cpl, loss, winDrop, accuracy, before/after cp, alternative gap) | 20261027 |
| 2 | Ladder is monotonic in centipawn loss and matches the exact threshold label | 20261028 |
| 3 | Determinism (same input twice, and a freshly loaded module) | 20261029 |
| 4 | No NaN or throw for extreme cp and mate scores (raw ±1e9, ±1e15, ±2^53-1, mate encodings, `#M1..60`, `mate -1..-60`, mate 0) | 20261030 |
| 5 | `miss` and `brilliant` never label the same move (decisive non-top collapse vs winning top-move sacrifice) | 20261031 |
| 6 | Book classification follows the documented rule: `type === 'book'` iff ply < 10, cpl ≤ 20 and the normalized SAN prefix is a known theory line | 20261032 |

No property was violated, so no production behavior was changed, reported or
suppressed. Properties 4–6 were added in this session; the file previously
contained only properties 1–3 while its header claimed six.

## Commands and exact counts

```
cd C:\occ-core
node --test packages/chess-core/test/classification-properties.test.js
  tests 6  pass 6  fail 0  skipped 0  exit 0

set STOCKFISH_PATH= ; npm test --workspaces --if-present
  @openchesscoach/web   tests 9   pass 9   fail 0  skipped 0
  @openchesscoach/api   tests 93  pass 87  fail 0  skipped 6
  @openchesscoach/core  tests 59  pass 59  fail 0  skipped 0

## 2026-10-29 TASK Q2(a) — commit hash and threshold constants in the harness header

- Startup: `git status --short` clean; HEAD `21a808e` (Q1).
- New `apps/api/src/run-header.js` (production-readable helper, no engine use):
  - `readCommitHash(cwd, exec)` runs `git rev-parse HEAD` and returns the 40-hex hash, or `unknown` when git is absent/garbled — a header must never stop a run.
  - `thresholdConstants()` returns `ACCURACY_TOLERANCE`, `RATING_TOLERANCE`, `CLASS_DIFFERENCE_TOLERANCE` from `src/calibration-report.js` plus **every** key of `CLASSIFICATION_THRESHOLDS` from `@openchesscoach/core` (book, ladder, miss, brilliant, critical and alternative-gap thresholds).
  - `buildRunHeader({ depth, settings })` returns the printed lines: commit, `thresholds: name=value, ...`, and the fixed settings (depth, verification depth + 4, MultiPV 3, engine JSON).
- Wired into both harnesses: `apps/api/scripts/calibrate.cjs` and `apps/api/scripts/bench-analysis.cjs` now print those lines directly under their title, so every run states the exact tree and tolerances behind its numbers. The old free-text `tolerances:`/`fixed settings:` lines were replaced by the header (same values, one source of truth). Nothing about the review, the engine settings or the comparisons changed.
- Tests: new `apps/api/test/run-header.test.js`, 6 cases — real HEAD is 40 hex (or `unknown`), a failing/garbage git call yields `unknown`, the constants list contains the three tolerances and every core classification threshold with its current value, `formatThresholdConstants` prints each name=value, the header carries commit/thresholds/settings, and it omits the settings line without a depth.
- Focused run: `node --test test/run-header.test.js` → **6 tests, 6 pass, 0 fail, 0 skipped, exit 0**.
- Full gate (`STOCKFISH_PATH=` cleared, `npm test --workspaces --if-present` in `C:\occ-core`): web 9/9; api **99 tests / 93 pass / 0 fail / 6 skipped** (the 6 live-engine tests skip without a binary); core **59 / 59 pass**; **exit 0**.
- Not done: **Q2(b)**. The reproducibility run (Opera Game twice, then hash 128 vs 256 and Threads 1 vs 2, reporting per-ply eval differences and class changes) needs a live Stockfish and a long engine job; it was not run in this pass. `calibrate.cjs`/`bench-analysis.cjs` now carry the commit hash and constants that such a report must quote.
  exit 0
```

Baseline core before Q1 was 53 tests in this worktree (the three-property file
added 3); core is now 59 with six property tests. The 6 api skips are the
live-engine tests, skipped by design because `STOCKFISH_PATH` is cleared.

## Not done — Q2

- **Q2(a)** (commit hash and every threshold constant in the `calibrate`/`bench`
  header, with a test) is not implemented in this session.
- **Q2(b)** (live-engine reproducibility: Opera Game twice, hash 128 vs 256,
  Threads 1 vs 2, per-ply eval differences) was not run: it requires Stockfish
  and must not overlap lane H3. No settings were changed.
- No production code was touched, so there is nothing to revert.
