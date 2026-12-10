# TRACK LOG W — lane/web-state, worktree C:\occ-web

## 2026-10-27 TASK W1 — persistLibrary ordering race (commit af1a503)

- Startup: no prior TRACK_LOG_W.md (first entry). `git status --short`: `?? apps/web/test/` only. `git diff --stat`: empty.
- Inspected the interrupted run's untracked `apps/web/test/library-persist.test.mjs`: complete, correct hand-written mock IndexedDB (no new deps) with 4 tests targeting the ordering race; kept unchanged.
- Red run (`node --test` in apps/web): 13 tests, 10 pass, 3 fail, 0 skipped.
  Failing: two ordering tests (older snapshot landed last in IndexedDB and localStorage) and the coalescing test (4 writes instead of 1). Fallback test passed.
- Fix in `apps/web/src/state/library.js` (applied via `git apply` patch; edit_file cannot reach C:\occ-web):
  `persistLibrary` now enqueues every save onto one promise chain (a write starts only after the previous save finished) with latest-wins coalescing (a save queued behind a not-yet-started save replaces its snapshot; one IndexedDB write per burst, shared result for all coalesced callers). Write/fallback body factored unchanged into module-private `performLibraryWrite`. Public API unchanged.
- Green run (`node --test` in apps/web): 13 tests, 13 pass, 0 fail, 0 skipped.
- Full suite (rules' TESTS command, `STOCKFISH_PATH` cleared, detached to `C:\Base\lane-logs\W_fulltest.log`):
  web 13 tests / 13 pass / 0 skip; api 53 tests / 47 pass / 0 fail / 6 skipped (live engine + model files absent); core 34 tests / 34 pass / 0 skip.
  Total 100 tests, 94 pass, 0 fail, 6 skipped.
- Commit af1a503 staged by explicit path: `apps/web/src/state/library.js` + `apps/web/test/library-persist.test.mjs`. Working tree clean after commit. TRACK_LOG_W.md left untracked intentionally.
- Note for maintainer: the `OPEN_ISSUES.md` item "`persistLibrary` can still overlap ... an older snapshot can land last. Promise-chain serialization remains the planned fix." is resolved by af1a503; the file was not touched (outside W1 allowed file list).
- Operational notes for this VM: `cmd /c "if exist X del X & start ..."` swallows everything after `if` — keep the guard on its own line. Check marks in node --test output show mojibake through the console codepage; harmless.

## 2026-10-29 TASK W3 — tests for the untested pure state exports

- Startup: `git status --short` clean; HEAD `d30a13c` (W1 + W2). Read `src/state/*.js` and the existing `apps/web/test/` files.
- Inventory of exports in `apps/web/src/state/*.js` and their coverage before this task:
  - `appearance.js`: `normalizeBoardAppearance` (untested), `readBoardAppearance` (localStorage), `readInteractionPreferences` (localStorage). Constants: presets, keys.
  - `coach-handoff.js`: `queueCoachQuestion`, `takeCoachQuestion` (both untested).
  - `library.js`: `pgnKey`, `findSavedReview`, `mergeReviewLibraries` (untested); `persistLibrary` / `readReviewDatabase` (covered by `library-persist.test.mjs`); `readStoredLibrary`, `readTrainingProgress`, `saveTrainingProgress`, `readAISettings`, `saveAISettings`, `readAnalysisDepth`, `saveAnalysisDepth`, `readCoachConfig`, `saveCoachConfig`, `readServedWoodpeckerKeys`, `saveServedWoodpeckerKeys`, `readWoodpeckerPool`, `saveWoodpeckerPool` (localStorage/IndexedDB I/O, not pure).
  - `openings.js`: `openingCardKey`, `openingIntervalLabel`, `playOpeningMove`, `openingPositionAt`, `lichessStudyIdFromInput`, `youtubeVideoId`, `youtubeSearchUrl` (untested); `readOpeningProgress`, `requestLichessApi`, `readImportedOpenings`, `openingLinesFromStudyPgn` (network/storage/lib parsing, not pure).
  - `training.js`: `trainingCandidates`, `uniqueUnservedWoodpeckerPositions` (untested); `normalizePublicWoodpeckerPuzzles` and the async/cache variants (covered by `training-woodpecker.test.mjs`).
- Added `apps/web/test/state-pure.test.mjs` (new file only; no source file was edited for this task). 19 tests covering every pure export above.
- Failures found while writing the tests, all of them wrong expectations in my own first draft, not source bugs: coach-handoff stores the question untrimmed (the test now trims), `trainingCandidates(..., 'conversion')` only matches an advantage from the mover's perspective (the test now uses `beforeCp: -400` for a Black record), and an ESM test file cannot call `require` (chess.js is imported). No production code changed.
- Focused run: `node --test test/state-pure.test.mjs` → **19 tests, 19 pass, 0 fail, 0 skipped, exit 0**.
- Full gate (`STOCKFISH_PATH=` cleared, `npm test --workspaces --if-present` in `C:\occ-web`): web **38 tests / 38 pass / 0 fail / 0 skip**; api **53 / 47 pass / 0 fail / 6 skipped** (live-engine tests); core **34 / 34 pass**; **exit 0**.
- No source bug was found for the W3 report; every pure export behaved as its call sites expect."}

## 2026-10-29 TASK W2 — normalizePublicWoodpeckerPuzzlesAsync (measured, then added)

- Measured first, in Node, with synthetic pools built from a real legal game so
  every solution move is legal at its initialPly (`node .w2-measure.mjs`, deleted
  after use):

  | pool | synchronous normalize |
  |---|---|
  | 500 puzzles | 3,476.2 ms |
  | 2,000 puzzles | 12,359.4 ms |

  Both exceed the 50 ms budget, so the async version was added.
- `apps/web/src/state/training.js`: kept `normalizePublicWoodpeckerPuzzles` and
  its signature untouched; added
  `normalizePublicWoodpeckerPuzzlesAsync(puzzles, { chunkSize = 50, schedule, onProgress })`,
  which normalizes in chunks, yields between chunks, and caches each normalized
  position (or a miss) in memory keyed by puzzle id. Two small exports for tests
  and diagnostics: `woodpeckerNormalizeCacheSize()` and
  `clearWoodpeckerNormalizeCache()`.
- New test file `apps/web/test/training-woodpecker.test.mjs` (6 tests): async
  output equals sync output, chunking yields exactly the expected number of
  times with progress callbacks, repeated pools are served from the cache (same
  ids with a deliberately broken PGN still return the cached positions),
  unparseable entries cache as a miss, cache clearing works, and non-array input
  yields an empty result.
- Counts: `node --test test/training-woodpecker.test.mjs` -> tests 6, pass 6,
  fail 0, skipped 0, exit 0.
- Measured after (same pools, same machine, cache cleared before each cold run):

  | pool | cold run | warm (cached) run |
  |---|---|---|
  | 500 puzzles | 3,700.7 ms | 122.1 ms |
  | 2,000 puzzles | 12,767.7 ms | 606.2 ms |

  Chunking does not reduce total work, so the cold numbers are unchanged within
  noise; it removes the long main-thread block. The cache is what changes the
  end-to-end cost on a repeat pool (about 30x / 20x faster here).
