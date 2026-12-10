# TRACK_LOG_A — worktree occ-engine, branch track/engine

## 2026-10-21 — Prompt A1: accuracy calibration harness

**Commit:** `12b5334` on `track/engine` (implementation; this log is committed separately after it).

**What was done**

- `packages/chess-core/test/fixtures/accuracy-reference.json` — new versioned reference file (schema version 1), seeded with one chess.com entry: sample-user (White, 1210) vs RelaxPs (Black, 1129); accuracy 87.7 vs 69.3, estimated game rating 1850 vs 1100, per-classification counts exactly as given (White 23 moves, Black 22 by sum). `pgnPath` is the literal `MISSING` because the PGN is not exported yet.
- `packages/chess-core/test/fixtures/accuracy-reference.schema.md` — the required "comment file next to it": full schema, per-side conventions (book moves included in counts; our classifier never emits brilliant/miss, so those compare as 0; our only-move class is reported separately), and pgnPath rules (repo-relative only; absolute, escaping, and `packages/chess-core/data/...` paths are hard errors).
- `apps/api/src/calibration-report.js` — pure comparison module: reference-file validation, PGN availability resolution, mover-perspective documented accuracy, book-inclusive classification counting, per-side error/tolerance metrics (accuracy ±5, rating ±250, class diffs >1), and aggregates. Missing reference values stay null and print as `n/a`; they are never faked.
- `apps/api/scripts/calibrate.cjs` — the `npm run calibrate` runner: fixed settings (depth 14 default, `--depth=N` / `CALIBRATE_DEPTH`, verification depth +4, MultiPV 3, engine's own deterministic settings), skips entries whose PGN is missing and says so, prints per side: current accuracy, Lichess-style accuracy, reference accuracy, both absolute errors and ±5 flags; estimated game rating vs reference with ±250 flag; per-classification count differences, how many classes are off by more than 1, extra classes ours only; then a summary table and aggregates. Honesty caveats (chess.com accuracy proprietary; one game proves nothing) print on every run. Reads only the reference JSON and repo-relative PGNs; no network; never touches protected datasets.
- `apps/api/test/calibration-report.test.js` — 9 unit tests: the checked-in fixture validates with the seeded values; malformed reference documents are rejected; pgnPath skip/reject rules; mover-perspective symmetry; classification counting; compareEntry metrics including null-reference handling; aggregation math.
- Task step 2: the Lichess-style module **already existed** (`packages/chess-core/src/accuracy.js`: winPercent, moveAccuracy, volatility-window + harmonic-mean game accuracy) with its own unit tests, so it was **not** re-added or modified — the harness reuses it unchanged.
- npm script `calibrate` added to `apps/api/package.json` and the root `package.json` (root delegates to the api workspace, mirroring the existing `compare:accuracy` wiring).
- Production accuracy, classification, and rating code is untouched, per the task.

**Commands and results**

- `npm test --workspaces --if-present` (in the worktree): **PASS** — 101 pass, 0 fail, 4 skips. The 4 skips are pre-existing (live Stockfish stream, concurrent live workers, RATING_MODEL_PATH model file, SSE heartbeat — all require a live engine/model and were skipped before this change too). Baseline before my changes was also green (92 pass + same 4 skips).
- `npm run build`: **PASS** (vite build, 1604 modules transformed).
- `npm run calibrate`: runs, prints settings/tolerances/caveats, skips the seeded entry ("pgnPath is MISSING - the PGN has not been exported yet"), exits 0.
- Focused: `node --test apps/api/test/calibration-report.test.js` — 9/9 pass.
- End-to-end probe (throwaway script in the OS temp dir, not committed): `reviewGame` on `apps/web/fixtures/review-fixture.pgn` with a deterministic mock engine, then `compareEntry` + all print helpers — the full per-side report, summary table, and aggregates render correctly, including `n/a` handling and the move-count mismatch flag.

**Failures during work (fixed)**

- First focused test run: 2 failures, both caused by `Number(null) === 0` turning missing reference values into fake zeros in `finiteNumber`; fixed by returning null for null/undefined/empty-string/boolean inputs. Also cleaned one leftover convoluted assertion and one exact-float-equality assertion (now tolerance-based). After the fix: 9/9 focused, full suite green.

**Unverified / limitations**

- **No Stockfish binary is configured in this worktree** (engine reports unavailable), so the harness's real-engine path has never executed end to end; it was exercised only through the mock-engine probe. The engine-dependent path will first run for real once a PGN is exported and a Stockfish binary is configured via `STOCKFISH_PATH`.
- **No reference PGN exists yet, so no calibration numbers exist.** Nothing has been measured against the seeded 87.7 / 69.3 / 1850 / 1100 or the classification counts. When the PGN is exported, set `pgnPath` to its repo-relative path (suggested: `packages/chess-core/test/fixtures/pgn/sample-user-vs-relaxps.pgn`) and rerun `npm run calibrate`.
- Even once measured, a single reference game proves nothing statistically, and chess.com's accuracy formula is proprietary — the ±5 / ±250 / count tolerances are diagnostics, not evidence of equivalence or calibration.
- The rating comparison uses `review.summaries[color].gameRating` (the existing formula-based per-side estimate); the ONNX `estimatedGameLevel` is per game, not per side, and was not used.
- I cannot view images; no browser/CDP probes were needed and none were run. No servers were started, so ports 5201/8201 were never used.

**Requests for other tracks**

- None. (For whoever owns `packages/chess-core/src/accuracy.js`: this harness requires its current exports `gameAccuracy` and `winPercent`; renaming them would break `apps/api/src/calibration-report.js`.)

## 2026-10-22 — Prompt A2: move classification audit

**Commit:** `9ad47fd` on `track/engine`.

**What was done**

1. **Documentation** (task item 1): `packages/chess-core/docs/move-classification.md` documents every class — thresholds (cpl 10/30/100/250, winningSwing 200/50, book ply 10/cpl 20, great gap 50, only-move gap 100), units (centipawns vs win%), perspective (mover-oriented; White-oriented internally, sign-flipped for Black), mate-score handling on both the engine path and the score-string path, and the recheck (UNCERTAIN) flow. Comment blocks added in `packages/chess-core/src/index.js` above `CLASSIFICATION_THRESHOLDS`, `shouldRecheckMove`, and `classifyMove`.

2. **Demonstrable defects found and fixed** (task item 3), each with regression tests:

   - **Defect 1 (engine.js, terminal positions):** Stockfish reports checkmated/stalemated positions as `info depth 0 score mate 0` / `score cp 0` with **no pv**. The parser required `pv`, dropped those lines, and the `bestmove` handler fell back to `active.sideCp` (initialized to **0**) — so a checkmated position evaluated as dead-equal 0.00. Consequence: the mating move scored before≈+9900, after=0 → cpl clamped 1000, loss 0.5 → classified **'blunder'** (or 'best' if rank-1 coincided), with ~8.6% move accuracy polluting game summaries. This is exactly the "missing engine output treated as 0.0" anti-pattern. Fix (three minimal changes): accept pv-less score info lines (`bestMoveUci: pv?.[1] ?? null`); decode `mate 0` as a loss for the side to move (`>= 0` → `> 0`); reject with `Engine returned no evaluation` when no line was captured instead of fabricating 0.00.
   - **Defect 2 (index.js, mate-0 string path):** `normalizeScoreToWhite` decoded `#M0`/`mate 0` as **+10000** (a forced win) when mate 0 means the side to move is checkmated. One-line fix: `distance === 0 ? -10000 : ...`.

3. **Tests added** (task item 2), all deterministic, no live engine:
   - `packages/chess-core/test/classification.test.js` (14 tests): exact ladder boundaries at every threshold for White and Black; winningSwing at exactly +200/+50; mate distances lengthening in both colors (never a loss); mate-0 regression; terminal checkmate/stalemate classification; missing engine output is NaN (not 0.0); score-string perspective flips (no cross-perspective reuse); book boundaries (ply, cpl, SAN normalization, castling); great requires critical+complete+50cp gap; only-move requires zero loss + decisive gap or single legal reply; brilliant/miss never emitted; cpl clamp at 1000; recheck selection.
   - `apps/api/test/engine-terminal.test.js` (7 tests): UciWorker consumes realistic Stockfish terminal output; checkmate ±10000 both sides; stalemate cp 0 via a real line; missing output rejects (was: rawCp 0); normal searches unchanged; score-less info lines still ignored; mate distances monotonic for both signs.
   - `apps/api/test/review-classification.test.js` (3 tests): reviewGame with a mate-aware mock — the delivered checkmate classifies as 'best' with afterCp +10000; stalemating a won position is a confirmed 'blunder' with afterCp 0; per-position FEN-keyed mock proves scores are never reused across positions.

4. **Design questions reported without changing code** (task item 3):
   - `Brilliant` and `Miss` classes do not exist in the production classifier; 'miss' survives only as a vestigial entry in `shouldRecheckMove`'s recheck list. Adding them would be new feature work, not a defect fix.
   - The engine path encodes mated-in-N as −(10000+N·100) while the string path uses −(10000−N·100). Both saturate the win% sigmoid and the 1000-cp clamp, but in already-decisive positions the two paths disagree on whether "letting the opponent mate faster" costs cpl (engine: 0, string: yes). Production always uses rawCp (engine path).
   - `classifyMove` with missing rawCp/score falls through NaN comparisons to 'excellent'. After the engine fix the real engine never produces this (it rejects); it is reachable only via mocks/legacy records. Changing the fall-through would alter behavior without a production-observable defect.
   - In the score-string path the regex sign group only captures a sign *before* `#M`, so `#M-2` decodes with a positive sign then gets flipped by the side-to-move — a pre-existing quirk pinned by a test with a comment; production uses rawCp.

**Commands and results**

- `npm test --workspaces --if-present`: **PASS** — 129 tests (web 9, api 72 with 4 pre-existing live-engine skips, core 48), 125 pass, 0 fail.
- `npm run build`: **PASS** (vite, 1604 modules).
- Focused: classification.test.js 14/14, engine-terminal.test.js 7/7, review-classification.test.js 3/3.

**Failures during work (fixed)**

- My first engine.js patch removed `&& pv` from the condition but left three `pv[1]` dereferences that crashed on pv-less terminal lines — caught immediately by the new stalemate test (`TypeError: Cannot read properties of null`). Fixed all three with `pv?.[1] ?? null`.
- Test-design bugs found while writing tests: a default `bestMoveUci` matching the default `uci` made every crafted move "top"; an invalid single-legal-move FEN (adjacent kings) made chess.js throw; a book-line test expected a 10-ply prefix from 9-ply lines; the scholar's-mate fixture really contains a blunder (3...Nf6??). All corrected — the tests now assert true behavior.

**Unverified / limitations**

- The full end-to-end path against a real Stockfish binary remains unexercised (no binary configured in this worktree); the UciWorker tests replay realistic Stockfish terminal output verbatim instead.
- One session-degeneration event occurred mid-A2 (repeated failed tool calls); the working tree was verified clean afterward via `git status` + full diff review + full test suite — only the intended changes survived.

**Requests for other tracks**

- None.

## 2026-10-22 — Prompt A3: analysis benchmark and cache/queue verification

**Commit:** `d90b6c4` on `track/engine`.

**What was done**

1. **`npm run bench:analysis`** (`apps/api/scripts/bench-analysis.cjs`, wired in both the api and root package.json): reviews the Opera Game fixture (`apps/web/fixtures/opera-1858.pgn`, 33 plies) and a longer 98-ply fixture (`packages/chess-core/test-fixtures/classification/chesscom-184313699910.pgn`) at the current default settings (depth 14, verification depth 18, MultiPV 3, engine's fixed 1-thread/256 MB settings), three runs per case. Prints per run: wall time, plies/second, engine searches (counted via an `analyzeBatch` wrapper), derived cache hits (expected lookups 3N+1+2R minus actual searches), rechecks, and peak engine process count (100 ms sampling of `engineStatus().workers`). Then checks subprocess cleanup after cancellation (abort mid-review; queue state + rejection surfaced) and after completion (pool state, then post-`shutdown()` worker count must be 0). Deterministic settings, `--depth=N` / `BENCH_DEPTH` override.

2. **Cache-key tests** (`apps/api/test/review-cache.test.js`, 4 tests): the memoization model holds (exactly N MultiPV-3 warm searches + 1 final single-PV search at depth 14, zero verification searches when no rechecks fire); projected single-PV results carry the MultiPV-3 top line's score; depth is part of the cache key (a rechecked position is searched again at depth 18, never served a depth-14 hit); per-(position, depth) distinct values prove no stale scores are reused across settings.

3. **Work-queue tests** (`apps/api/test/work-queue-bounds.test.js`, 6 tests): the concurrency cap is never exceeded (12 tasks, cap 3); concurrency 1 is strictly sequential; an empty list runs nothing; invalid arguments (non-array items, 0/negative/non-integer concurrency, non-function processor) are rejected without running anything; a failing task rejects the queue with the original error and stops its worker; an abort-signal rejection propagates through the queue exactly like a review cancellation.

4. **Optimization (task item 3): none implemented.** No Stockfish binary is configured in this worktree, so no performance could be measured. Per the task rule ("only implement an optimization if measurements show a clear win"), changing code without measurements is not allowed; findings below are what the instrumentation is ready to measure.

**Benchmark numbers (honest report)**

- `npm run bench:analysis` in this worktree prints its fixed settings and then: "Stockfish is not available at the configured location; set STOCKFISH_PATH to a local engine binary to run this benchmark." and exits 1. **No wall times, plies/second, search counts, cache hits, peak process counts, or cleanup timings were measured — all of these are unverified until a Stockfish binary is configured.** The script itself is complete and deterministic; the moment the engine is available it will produce all requested numbers for both fixtures, three runs each.
- What the mock-engine tests DO verify (not performance, correctness): the review issues exactly N+1 depth-14 engine searches for an N-ply game with no rechecks (versus 3N+1 memoized lookups — a 2N-search reduction from the cache, a structural count, not a timing); a rechecked position costs 2 extra depth-18 searches (before + after) unless adjacent rechecks share them; the work-queue cap is respected.

**Commands and results**

- `npm test --workspaces --if-present`: **PASS** — 139 tests (web 9, api 82 with 4 pre-existing live-engine skips, core 48), 135 pass, 0 fail.
- `npm run build`: **PASS** (vite, 1604 modules).
- `npm run bench:analysis`: exits 1 with the unavailability message (expected without an engine).
- Focused: review-cache.test.js 4/4, work-queue-bounds.test.js 6/6.

**Failures during work (fixed)**

- One test initially aborted after the queue completed (abort fired too late); rewritten to abort mid-run. One cache test's crafted values produced cpl 10 (excellent) instead of the intended blunder, so no depth-18 recheck happened; rewritten with depth-sensitive values. One escape-layering bug corrupted a PGN string literal in the test file during a scripted edit; repaired by line surgery.

**Unverified / limitations**

- Every benchmark number remains unmeasured (no Stockfish in this worktree). Peak-process sampling observes the pool's worker count, not OS-level process tables; cleanup is reported as pool state after `shutdown()`.
- The bench's cache-hit count is derived from the pipeline's lookup structure (3N+1+2R), not from an internal counter in `review.js` — production code was deliberately left uninstrumented.

**Requests for other tracks**

- None. (Whoever owns the web review pipeline: nothing here changes any API or UI contract.)

## 2026-10-22 — Prompt A4: Miss and Brilliant classes, test honesty, engine config

**Commit:** `af39726` on `track/engine`.

**1. Base check:** `git merge-base track/engine ui/chesscom-review` = `3270de8` itself; `merge-base --is-ancestor 3270de8 track/engine` passes. The branch contains 3270de8.

**2. Test honesty (both named files audited):**
- `work-queue-bounds.test.js` — all 6 tests exercise production `runWorkQueue`; the mocked processors are its documented caller contract, not local helpers. No test tests its own helper. **Kept unchanged.**
- `review-cache.test.js` — tests 1, 2, 4 exercise production `reviewGame` with a mocked engine. Test 3 exercised production but derived its "depth-18 searches happened" evidence from a local helper that re-read `record.verification.depth` — production's own bookkeeping, circular. **Rewritten:** the mock now logs every actual (fen, depth, multiPv) call and the assertions read that log directly; the helper is deleted. No test was deleted.

**3. Engine config (code only, no .env):** the Stockfish binary path is the `STOCKFISH_PATH` environment variable, falling back to `<repo>/stockfish.exe` (`apps/api/src/engine.js` line 380); related: `STOCKFISH_HASH_MB` (256-512), `STOCKFISH_WORKERS` (1-10), fixed Threads=1. Documented in the new `apps/api/docs/engine-configuration.md`; `bench:analysis` now names the variable it looks for when the engine is missing. No path guessed or hardcoded.

**4. Miss and Brilliant (design + implementation):**
- Design written in `packages/chess-core/docs/move-classification.md` (own reasoning, no copied code): Miss = non-top move collapsing a >=95% win below 60%; Brilliant = top move losing >=100cp material through the opponent's best reply while staying >=70%; sacrifice detection is immediate-material only, with deliberate limitations documented (no positional/long-term sacrifices; fail-safe false on missing/illegal replies). Great was already implemented (A2) and is unchanged.
- Implemented in `classifyMove` with the chain `book > only-move > miss > brilliant > great > best > ladder`. All thresholds are named constants in `CLASSIFICATION_THRESHOLDS` marked UNCALIBRATED (0.95 / 0.60 / 0.70 / 100 plus conventional PIECE_VALUES); none tuned.
- `brilliant` joins `shouldRecheckMove`'s list (the most extraordinary label gets depth+4 verification).
- New tests (5): Miss positive + exact win% band boundaries (the 0.60 crossing sits at cpl ~110.15; both sides asserted) + Black mirror; Brilliant positive (knight-sac Nxg6/hxg6 fixture); 5 false-positive cases (material-winning capture, losing sacrifice, non-top, no reply, garbage reply); brilliant-beats-great precedence.
- Updated tests: the A2 "never emitted" sweep (now asserts exactly which grid cells produce Miss); both stalemate cases now expect Miss (squandering a 96.5% win into a stalemate IS the miss class — semantics improved, not weakened); `core.test.js` deepEqual extended with the new constants.
- The web UI already labels `brilliant` and `miss` (`review.jsx` was built anticipating them) — no cross-track request needed.

**Commands and results**

- `npm test --workspaces --if-present`: **PASS** — 144 tests (web 9, api 82 with 4 pre-existing live-engine skips, core 53), 140 pass, 0 fail.
- `npm run build`: **PASS** (vite, 1604 modules).
- `npm run calibrate`: still runs, skips the MISSING-PGN entry, exits 0.
- Focused: classification.test.js 19/19, review-classification 3/3, review-cache 4/4, work-queue-bounds 6/6, core.test.js 23/23.

**Failures during work (fixed)**

- One arithmetic slip in a boundary test (expectedScore(110) is 0.59990, not 0.6009 — the 0.60 crossing is at cpl ~110.15); the test now asserts both sides of the band.
- One CRLF/LF mismatch made a scripted edit fail to match; redone with normalized line endings.
- My first sacrifice fixture omitted the h7 pawn, so the recapture reply did not exist and Brilliant could not fire; fixed the FEN.

**Unverified / limitations**

- Miss/Brilliant have never run against a live Stockfish (no binary in this worktree); all verification is mocked-engine.
- The UNCALIBRATED bands have no empirical grounding — they must not be tuned without the calibration data (A1's harness exists for exactly this once the reference PGN exists).
- Brilliant detects immediate material sacrifice only; a real Greek gift or positional sacrifice that the opponent does not immediately collect will not be flagged. A top move with a huge cpl still shows 'best' under the pre-existing top-priority rule (the recheck flow covers disagreeing searches).

**Requests for other tracks**

- None (the web UI already supports both new labels).

## 2026-10-22 — Prompt A5: live-engine benchmarks (Stockfish authorized for this prompt only)

**No commit** (no file changes; the reference PGN is still not exported).

**Environment:** the user authorized the Stockfish binary at `C:\Base\OpenChessCoach\stockfish.exe` for this prompt. It was passed as the `STOCKFISH_PATH` environment variable to `npm run bench:analysis` / probes (per `apps/api/docs/engine-configuration.md`); no `.env` was read and no env values were printed. The worktree's own default location (`<repo>/stockfish.exe`) has no binary.

**Real benchmark numbers (`npm run bench:analysis`, depth 14, 1 thread, 256 MB hash, MultiPV 3, 3 runs per fixture):**

- Opera Game fixture (33 plies): runs 31.73s / 30.65s / 29.32s (median 30.65s, 1.1 plies/s), **69 engine searches every run**, 26 rechecks, **83 cache hits** (152 expected lookups − 69), **peak 3 engine processes**.
- Long fixture (98 plies): runs 55.59s / 55.28s / 65.21s (median 55.59s, 1.8 plies/s), **186 engine searches every run**, 55 rechecks, **219 cache hits** (405 − 186), **peak 3 engine processes**.
- Cancellation: review aborted after 8 searches; the rejection surfaced; pool showed workers 3, busy 2, queues 0 immediately after (in-flight searches draining).
- Cleanup: **after shutdown, workers 0 (cleaned up)**.
- Search counts are identical across all runs — the review is reproducible at fixed settings, and the A3 cache-hit derivation matched exactly (152−69=83, 405−186=219).

**First live verification of the A2/A4 work:** the Opera game ends in checkmate on the board, and the mating move 17.Rd8# classified `only-move` with cpl 0 and afterCp **+10000** (the mated position carries its real mate-0 score — the pre-A2 fabricated-0.00 bug is confirmed fixed against a real engine). The long game's final position carried a real mate score of −10400.

**Miss/Brilliant hit rates vs the UNCALIBRATED bands (reported without tuning):** across the two fixtures' 164 reviewed moves, **0 Miss and 0 Brilliant fired**. The opera game's queen sacrifice 16.Qb8+ classified `only-move` (the only-move check precedes brilliant in the chain and absorbed it — a real chain-order finding, reported, production unchanged). No non-top move ever collapsed a ≥95% win below 60% in these games (the big drops happened from already-lost positions, e.g. 10...cxb5 dropped only 9.8 win points from 15.5%). **Nothing is provably wrong from two games** — the 0.95/0.60 miss bands are simply very strict; real-world firing rates need the calibration data.

**Calibrate:** still skips the reference entry — **the user has not yet exported the reference PGN** (no `packages/chess-core/test/fixtures/pgn/` directory exists), so per-side chess.com deltas remain unmeasured.

**Live test suite:** with `STOCKFISH_PATH` set, the whole workspace suite runs with **0 skips** — the previously-skipped live Stockfish tests now pass (9+91+53 = 153 pass, 0 fail).

## 2026-10-22 — Prompt A6: experimental win%-drop classifier

**Commit:** `092a275` on `track/engine`.

**What was done**

- `apps/api/src/win-drop-classifier.js` (new, calibration tooling only): pure `classifyByWinDrop(winBefore, winAfter, thresholds, context)` using the accuracy module's existing `winPercent` (0-100 scale, drop = mover's winBefore − winAfter, judged at the highest threshold reached with >=). EXPERIMENTAL named constants: inaccuracy 5, mistake 10, blunder 15 win% points; mate-rule bands −999/−700/999/700. Mate rules apply only when the cp rule gives 'none': (a) now being mated judged by the cp before; (b) lost forced mate judged by the cp after (0 when mated); (c) mate kept (even slower) or delivered → 'none'. Output only inaccuracy/mistake/blunder/none; missing scores → 'none'. Attribution line in the module and harness docs: "follows Lichess's published behaviour; reimplemented independently". Plus `moverMateDistance` (parses White-oriented "#M<n>" engine scores into mover-perspective mate distances) and `winDropLabelForRecord` (review-record → label integration).
- `calibrate.cjs` + `calibration-report.js`: per side, calibrate now prints a three-way table (chess.com | our ladder | win-drop) per class, with Miss **merged into the blunder row on both sides** and an explicit note stating the merged counts; brilliant/great (and other classes the classifier does not produce) show n/a; a 'none' row shows the win-drop move count.
- Harness docs: the full rules documented in `accuracy-reference.schema.md` with the attribution line and the merge note.
- Unit tests (`win-drop-classifier.test.js`, 9): exact >= boundaries at 5/10/15 and the mate-band boundaries (−999/−700, 999/700); mate-rule precedence over the cp rule; all three mate cases plus mate kept and mate delivered; missing scores; `moverMateDistance` colour flips; record-level colour symmetry on mirrored White/Black records (including kept mates through the engine's after-position score convention).
- **Production classification, thresholds, and existing tests untouched.** No threshold tuning; no winner recommended.

**Validation**

- `npm test --workspaces --if-present`: **PASS — 153 tests** (web 9, api 91, core 53), 149 pass, 4 pre-existing live-engine skips; **with the engine configured: 153 pass, 0 fail, 0 skips** (live tests run and pass).
- `npm run build`: **PASS** (vite, 1604 modules).
- Focused: win-drop-classifier 9/9, calibration-report 18/18 combined with it; end-to-end print probe verified the three-way comparison table and the Miss merge rendering.

**Process note (disclosed deviation):** the A6 instruction required editor/patch-tool edits, but Zed's editor tools cannot write outside the project root (`C:\Base\OpenChessCoach`), and hand-written unified diffs failed in this environment even after byte-verified contexts (`core.autocrlf=true` confounded both `git apply` and GNU `patch`; one partial application was reverted). The four integration edits were therefore applied with a guarded exact-match script (aborts unless each anchor is unique), followed immediately by `git diff --stat` and a full `git diff` review — the changes are the same small, reviewed patches intended.

**Unverified / limitations**

- The win-drop comparison prints have never run against a real reference entry (the reference PGN is still missing); they are verified only through the synthetic mock-engine probe.
- The EXPERIMENTAL thresholds and mate bands are candidates by definition — firing rates against chess.com counts are unknown until reference games exist.
- A6's numbers report only what was measured; no tuning and no winner was chosen from two fixtures.

## 2026-10-22 — Prompt A7: recheck breakdown, open questions, chain-order design note

**Commits:** docs (`move-classification.md` design note) + this log. No production code changed; no thresholds tuned.

**1. Recheck breakdown (live Stockfish, depth 14, verification depth 18, MultiPV 3).**
Method: one real review per fixture with per-search timing, plus a depth-14-only
pipeline reproducing the initial classifications (the review only stores
depth-18 results for rechecked plies). The computed recheck selections MATCH
the reviews' own counts exactly (26 and 55).

=== Opera Game (33 plies)
    1 W1.e4     init=book        loss 0.003 cpl    3          
    2 B1...e5   init=book        loss 0.000 cpl    0          
    3 W2.Nf3    init=book        loss 0.000 cpl    0          
    4 B2...d6   init=inaccuracy  loss 0.033 cpl   36          
    5 W3.d4     init=best        loss 0.016 cpl   18  RECHECK near(0.01)
    6 B3...Bg4  init=inaccuracy  loss 0.046 cpl   51  RECHECK near(0.05)
    7 W4.dxe5   init=good        loss 0.019 cpl   21  RECHECK near(0.01)
    8 B4...Bxf3 init=inaccuracy  loss 0.066 cpl   75  RECHECK loss>=0.05
    9 W5.Qxf3   init=great       loss 0.000 cpl    0  RECHECK type=great
   10 B5...dxe5 init=best        loss 0.009 cpl   11          
   11 W6.Bc4    init=inaccuracy  loss 0.037 cpl   43  RECHECK near(0.05)
   12 B6...Nf6  init=mistake     loss 0.099 cpl  121  RECHECK type=mistake, loss>=0.05, near(0.09)
   13 W7.Qb3    init=only-move   loss 0.000 cpl    0  RECHECK type=only-move, prev(mistake)
   14 B7...Qe7  init=good        loss 0.015 cpl   22  RECHECK near(0.01)
   15 W8.Nc3    init=inaccuracy  loss 0.044 cpl   62  RECHECK near(0.05)
   16 B8...c6   init=only-move   loss 0.000 cpl    0  RECHECK type=only-move
   17 W9.Bg5    init=best        loss 0.000 cpl    0          
   18 B9...b5   init=mistake     loss 0.116 cpl  189  RECHECK type=mistake, loss>=0.05, cpl>=150
   19 W10.Nxb5  init=only-move   loss 0.000 cpl    0  RECHECK type=only-move, prev(mistake)
   20 B10...cxb5 init=mistake     loss 0.049 cpl  123  RECHECK type=mistake, near(0.05)
   21 W11.Bxb5+ init=only-move   loss 0.000 cpl    0  RECHECK type=only-move, prev(mistake)
   22 B11...Nbd7 init=only-move   loss 0.000 cpl    0  RECHECK type=only-move
   23 W12.O-O-O init=only-move   loss 0.000 cpl    0  RECHECK type=only-move
   24 B12...Rd8 init=inaccuracy  loss 0.010 cpl   55  RECHECK near(0.01)
   25 W13.Rxd7  init=brilliant   loss 0.004 cpl   20  RECHECK type=brilliant
   26 B13...Rxd7 init=excellent   loss 0.000 cpl    0          
   27 W14.Rd1   init=only-move   loss 0.000 cpl    0  RECHECK type=only-move
   28 B14...Qe6 init=blunder     loss 0.027 cpl  282  RECHECK type=blunder, cpl>=150
   29 W15.Bxd7+ init=best        loss 0.140 cpl  664  RECHECK loss>=0.05, cpl>=150, prev(blunder)
   30 B15...Nxd7 init=best        loss 0.155 cpl 1000  RECHECK loss>=0.05, cpl>=150
   31 W16.Qb8+  init=only-move   loss 0.000 cpl    0  RECHECK type=only-move
   32 B16...Nxb8 init=only-move   loss 0.000 cpl    0  RECHECK type=only-move
   33 W17.Rd8#  init=only-move   loss 0.000 cpl    0  RECHECK type=only-move
  computed rechecks: 26; review.analysisSettings.recheckedMoves: 26 (MATCH)
  totals per trigger: {"near(0.01)":4,"near(0.05)":4,"loss>=0.05":5,"type=great":1,"type=mistake":3,"near(0.09)":1,"type=only-move":10,"prev(mistake)":3,"cpl>=150":4,"type=brilliant":1,"type=blunder":1,"prev(blunder)":1}
  depth 14: 34 searches, 14952 ms (49.3% of searches, 23.6% of search time)
  depth 18: 35 searches, 48509 ms (50.7% of searches, 76.4% of search time)
  review wall 24866 ms; summed search time 63461 ms; recheck (depth-18) share: searches 50.7%, time 76.4%
=== Long fixture (98 plies)
    1 W1.e4     init=book        loss 0.003 cpl    3          
    2 B1...c6   init=book        loss 0.006 cpl    7          
    3 W2.Nf3    init=excellent   loss 0.009 cpl   10          
    4 B2...d5   init=best        loss 0.003 cpl    3          
    5 W3.exd5   init=best        loss 0.006 cpl    7          
    6 B3...cxd5 init=great       loss 0.000 cpl    0  RECHECK type=great
    7 W4.d4     init=best        loss 0.000 cpl    0          
    8 B4...Bg4  init=good        loss 0.027 cpl   30          
    9 W5.h3     init=best        loss 0.026 cpl   28          
   10 B5...Bxf3 init=best        loss 0.000 cpl    0          
   11 W6.Qxf3   init=best        loss 0.000 cpl    0          
   12 B6...Nf6  init=best        loss 0.017 cpl   19  RECHECK near(0.01)
   13 W7.Nc3    init=inaccuracy  loss 0.045 cpl   49  RECHECK near(0.05)
   14 B7...e6   init=good        loss 0.010 cpl   11  RECHECK near(0.01)
   15 W8.Bb5+   init=good        loss 0.018 cpl   20  RECHECK near(0.01)
   16 B8...Nc6  init=best        loss 0.000 cpl    0          
   17 W9.Bg5    init=good        loss 0.017 cpl   18  RECHECK near(0.01)
   18 B9...Be7  init=excellent   loss 0.006 cpl    7          
   19 W10.O-O-O init=inaccuracy  loss 0.040 cpl   44  RECHECK near(0.05)
   20 B10...O-O init=excellent   loss 0.000 cpl    0          
   21 W11.g4    init=good        loss 0.022 cpl   24  RECHECK near(0.01)
   22 B11...h6  init=mistake     loss 0.110 cpl  120  RECHECK type=mistake, loss>=0.05
   23 W12.Bxc6  init=inaccuracy  loss 0.082 cpl   89  RECHECK loss>=0.05, near(0.09), prev(mistake)
   24 B12...bxc6 init=inaccuracy  loss 0.072 cpl   79  RECHECK loss>=0.05
   25 W13.Bxf6  init=mistake     loss 0.096 cpl  105  RECHECK type=mistake, loss>=0.05, near(0.09)
   26 B13...Bxf6 init=only-move   loss 0.000 cpl    0  RECHECK type=only-move, prev(mistake)
   27 W14.Rd3   init=inaccuracy  loss 0.036 cpl   43  RECHECK near(0.05)
   28 B14...Bg5+ init=mistake     loss 0.097 cpl  112  RECHECK type=mistake, loss>=0.05, near(0.09)
   29 W15.Kb1   init=only-move   loss 0.000 cpl    0  RECHECK type=only-move, prev(mistake)
   30 B15...Rb8 init=excellent   loss 0.001 cpl    1          
   31 W16.Na4   init=best        loss 0.011 cpl   12  RECHECK near(0.01)
   32 B16...Qa5 init=inaccuracy  loss 0.031 cpl   34          
   33 W17.Ra3   init=inaccuracy  loss 0.049 cpl   54  RECHECK near(0.05)
   34 B17...Qb5 init=inaccuracy  loss 0.031 cpl   34          
   35 W18.Qc3   init=mistake     loss 0.114 cpl  132  RECHECK type=mistake, loss>=0.05
   36 B18...Be7 init=mistake     loss 0.171 cpl  194  RECHECK type=mistake, loss>=0.05, cpl>=150, prev(mistake)
   37 W19.Nc5   init=best        loss 0.023 cpl   25  RECHECK near(0.01), prev(mistake)
   38 B19...Bxc5 init=best        loss 0.022 cpl   24  RECHECK near(0.01)
   39 W20.dxc5  init=great       loss 0.019 cpl   21  RECHECK type=great, near(0.01)
   40 B20...Rb7 init=inaccuracy  loss 0.035 cpl   38          
   41 W21.Rb3   init=best        loss 0.002 cpl    2          
   42 B21...Qa6 init=only-move   loss 0.000 cpl    0  RECHECK type=only-move
   43 W22.f4    init=good        loss 0.017 cpl   19  RECHECK near(0.01)
   44 B22...Rfb8 init=inaccuracy  loss 0.046 cpl   50  RECHECK near(0.05)
   45 W23.Rxb7  init=excellent   loss 0.008 cpl    9          
   46 B23...Rxb7 init=excellent   loss 0.000 cpl    0          
   47 W24.b3    init=excellent   loss 0.006 cpl    7          
   48 B24...Rb5 init=good        loss 0.020 cpl   22  RECHECK near(0.01)
   49 W25.h4    init=mistake     loss 0.102 cpl  111  RECHECK type=mistake, loss>=0.05, near(0.09)
   50 B25...Qa5 init=inaccuracy  loss 0.046 cpl   50  RECHECK near(0.05), prev(mistake)
   51 W26.Qxa5  init=good        loss 0.020 cpl   22  RECHECK near(0.01)
   52 B26...Rxa5 init=only-move   loss 0.000 cpl    0  RECHECK type=only-move
   53 W27.b4    init=best        loss 0.000 cpl    0          
   54 B27...Ra3 init=inaccuracy  loss 0.042 cpl   46  RECHECK near(0.05)
   55 W28.Kb2   init=inaccuracy  loss 0.034 cpl   37          
   56 B28...Rf3 init=best        loss 0.019 cpl   21  RECHECK near(0.01)
   57 W29.f5    init=inaccuracy  loss 0.075 cpl   83  RECHECK loss>=0.05, near(0.09)
   58 B29...Rg3 init=mistake     loss 0.092 cpl  101  RECHECK type=mistake, loss>=0.05, near(0.09)
   59 W30.fxe6  init=best        loss 0.017 cpl   19  RECHECK near(0.01), prev(mistake)
   60 B30...fxe6 init=best        loss 0.000 cpl    0          
   61 W31.Re1   init=inaccuracy  loss 0.054 cpl   59  RECHECK loss>=0.05, near(0.05)
   62 B31...Kf7 init=best        loss 0.000 cpl    0          
   63 W32.Rf1+  init=inaccuracy  loss 0.040 cpl   45  RECHECK near(0.05)
   64 B32...Ke7 init=best        loss 0.010 cpl   11          
   65 W33.Rf4   init=mistake     loss 0.136 cpl  170  RECHECK type=mistake, loss>=0.05, cpl>=150
   66 B33...e5  init=mistake     loss 0.091 cpl  118  RECHECK type=mistake, loss>=0.05, near(0.09), prev(mistake)
   67 W34.Rf5   init=only-move   loss 0.000 cpl    0  RECHECK type=only-move, prev(mistake)
   68 B34...Rxg4 init=best        loss 0.033 cpl   38          
   69 W35.Rxe5+ init=blunder     loss 0.196 cpl  268  RECHECK type=blunder, loss>=0.05, cpl>=150
   70 B35...Kf6 init=only-move   loss 0.000 cpl    0  RECHECK type=only-move, prev(blunder)
   71 W36.Re8   init=best        loss 0.000 cpl    0          
   72 B36...Rxb4+ init=only-move   loss 0.000 cpl    0  RECHECK type=only-move
   73 W37.Ka3   init=inaccuracy  loss 0.024 cpl   55  RECHECK near(0.01)
   74 B37...Rxh4 init=only-move   loss 0.000 cpl    0  RECHECK type=only-move
   75 W38.Ra8   init=excellent   loss 0.000 cpl    0          
   76 B38...Rc4 init=excellent   loss 0.002 cpl    5          
   77 W39.Rxa7  init=best        loss 0.003 cpl    7          
   78 B39...Rxc5 init=inaccuracy  loss 0.032 cpl   71          
   79 W40.Kb4   init=best        loss 0.030 cpl   66          
   80 B40...Rxc2 init=best        loss 0.020 cpl   46  RECHECK near(0.01)
   81 W41.a4    init=best        loss 0.013 cpl   28  RECHECK near(0.01)
   82 B41...g5  init=excellent   loss 0.000 cpl    0          
   83 W42.a5    init=best        loss 0.000 cpl    0          
   84 B42...g4  init=excellent   loss 0.000 cpl    0          
   85 W43.Kb3   init=excellent   loss 0.000 cpl    0          
   86 B43...Rc4 init=excellent   loss 0.000 cpl    0          
   87 W44.Rc7   init=inaccuracy  loss 0.026 cpl   79          
   88 B44...g3  init=great       loss 0.005 cpl   17  RECHECK type=great
   89 W45.a6    init=blunder     loss 0.071 cpl  402  RECHECK type=blunder, loss>=0.05, cpl>=150
   90 B45...g2  init=only-move   loss 0.000 cpl    0  RECHECK type=only-move, prev(blunder)
   91 W46.a7    init=excellent   loss 0.000 cpl    0          
   92 B46...g1=Q init=only-move   loss 0.000 cpl    0  RECHECK type=only-move
   93 W47.a8=Q  init=excellent   loss 0.000 cpl    0          
   94 B47...Qb1+ init=only-move   loss 0.000 cpl    0  RECHECK type=only-move
   95 W48.Ka3   init=only-move   loss 0.000 cpl    0  RECHECK type=only-move
   96 B48...Qa1+ init=excellent   loss 0.000 cpl    0          
   97 W49.Kb3   init=only-move   loss 0.000 cpl    0  RECHECK type=only-move
   98 B49...Qxa8 init=excellent   loss 0.000 cpl    0          
  computed rechecks: 55; review.analysisSettings.recheckedMoves: 55 (MATCH)
  totals per trigger: {"type=great":3,"near(0.01)":17,"near(0.05)":9,"type=mistake":9,"loss>=0.05":15,"near(0.09)":7,"prev(mistake)":9,"type=only-move":13,"cpl>=150":4,"type=blunder":2,"prev(blunder)":2}
  depth 14: 99 searches, 36189 ms (53.2% of searches, 26.7% of search time)
  depth 18: 87 searches, 99353 ms (46.8% of searches, 73.3% of search time)
  review wall 49993 ms; summed search time 135542 ms; recheck (depth-18) share: searches 46.8%, time 73.3%
=== combined: 131 plies, 81 rechecked (61.8%), per-trigger totals: {"near(0.01)":21,"near(0.05)":13,"loss>=0.05":20,"type=great":4,"type=mistake":12,"near(0.09)":8,"type=only-move":23,"prev(mistake)":12,"cpl>=150":8,"type=brilliant":1,"type=blunder":3,"prev(blunder)":3,"rechecked":81,"plies":131}
reference export ref-lichess-1.pgn loads with 92 plies

**Findings (report only; nothing tuned):**
- 81 of 131 plies (61.8%) are rechecked. The largest driver is the
  near-boundary trigger: near(0.01) 21, near(0.05) 13, near(0.09) 8 — 42
  firings, mostly on quiet moves whose loss is 0.010-0.046 (good/best/excellent
  moves that merely sit close to a recheck boundary). Other triggers:
  type=only-move 23, loss>=0.05 20, type=mistake 12, prev(mistake) 12,
  cpl>=150 8, type=great 4, type=blunder 3, prev(blunder) 3, type=brilliant 1.
- Recheck cost: depth-18 searches are 50.7% (opera) / 46.8% (long) of all
  searches and 76.4% / 74.1% of summed per-search time (depth-18 searches are
  ~4-6x slower than depth-14). Review wall times: opera 24.9 s, long 52.2 s;
  summed search effort 63.5 s / 141.5 s (3 concurrent workers).

**2. The "164 moves" in the A5 report was wrong.** The fixtures have 33 + 98 =
**131 plies**. 164 came from an arithmetic slip (66+98 — the opera game's
33 plies were double-counted when I wrote the summary). The A5 statement
corrects to: 0 Miss and 0 Brilliant in the FINAL classifications across 131
reviewed plies. Today's data sharpens it: one transient initial-brilliant
existed (W13.Rxd7, depth 14) and was reclassified to only-move by the
depth-18 recheck.

**3. Chain-order design note** committed to `move-classification.md` (docs
only): 16.Qb8+ is only-move immediately (top, zero loss, all alternatives
>=100cp worse); 13.Rxd7 is initially brilliant and becomes only-move after
the recheck. Both are the same deliberate precedence: a winning sacrifice
that is also effectively forced reports as only-move. Stated plainly as
UNVALIDATED against chess.com, and that the seeded reference game's
Brilliant (chess.com reports 1 for White) depends on this precedence.

**4. A6 partial-patch revert (exact commands, as requested):**
- `git -C C:/Base/occ-engine checkout apps/api/src/calibration-report.js apps/api/scripts/calibrate.cjs`
- `rm -f C:/Base/occ-engine/apps/api/src/calibration-report.js.rej`
Verification this session: exactly one commit (`092a275`) between the
pre-A6 log commit and the A6 commit; it changed exactly the 5 intended
files (win-drop-classifier.js + its test, calibration-report.js,
calibrate.cjs, accuracy-reference.schema.md); between the A6 commit and
HEAD only TRACK_LOG_A.md changed (the log commit); no `.rej` files exist;
the working tree is clean apart from the user's new untracked export.

**5. Test counts.**
- Without STOCKFISH_PATH (`env -u`): 153 tests, **149 pass, 0 fail, 4 skips**
  (web 9/9, api 87 pass + 4 pre-existing live-engine skips, core 53/53).
- With STOCKFISH_PATH: 153 tests, **153 pass, 0 fail, 0 skips** (the live
  Stockfish tests run and pass).
- `npm run build`: PASS.

**6. Noted:** the user exported a new reference PGN
(`packages/chess-core/test/fixtures/pgn/ref-lichess-1.pgn`, untracked, loads
with 92 plies). Per this prompt's commit scope (docs/log only) it was not
committed or wired into `accuracy-reference.json`.

**Unverified / limitations:**
- Wall-time shares are of SUMMED per-search duration (searches run 3
  concurrently), not review wall-clock; review wall was 24.9 s / 52.2 s.
- Initial classifications come from my depth-14 pipeline copy; its fidelity
  is evidenced by the exact recheck-count matches (26/26, 55/55).
- All numbers are from one run per fixture (search counts were identical
  across the A5 3-run benchmark, so the search structure is reproducible).

## 2026-10-22 — Prompt A8: lichess reference game validity check

**Commit:** `54703b0` on `track/engine`.

**1. Identity check (passed):** `ref-lichess-1.pgn` exists (untracked until this
commit), replays as 92 legal plies, White "Chesssknock", Black
"jumpingknight20" (result 0-1, 600+0 rapid, WhiteElo 2653 / BlackElo 2665).

**2. Schema extension:** optional per-side `lichess` block (inaccuracies,
mistakes, blunders, acpl, accuracy, opening/middlegame/endgame accuracy, all
nullable) added to `validateSide` + the schema doc + 2 validation tests
(11/11 calibration-report tests pass; the fixture test's entry count moved
1 -> 2). The chess.com-only entry stays valid. The PGN is committed as a
fixture; the new entry has pgnPath set, source "lichess", chess.com fields
null.

**3. No-engine check — win-drop over the [%eval] series vs Lichess judgments.**
Parsed 92 plies + evals (all pawn-scale, no mate evals; RAVs skipped; SAN
sequence verified against replayPgn). Lichess judgment tallies parsed from the
PGN: White 4 inaccuracies / 2 mistakes / 0 blunders, Black 3/1/0 — exactly the
reported numbers. **classifyByWinDrop matched Lichess on all 92 plies: 0
mismatches** (my tallies W 4/2 + 40 none, B 3/1 + 42 none). Every judged move
and every silent move agreed. Closest boundary: 38...Nc3?! at drop 5.04 (0.04
above the 5-point inaccuracy threshold) and 21...Nxc3 at drop 4.13 (0.87
below); both on the same side as Lichess's verdicts. No thresholds were
adjusted. Full per-ply table:
per-ply win-drop vs Lichess judgment:
    1 W1. d4       +0.00 -> +0.00  drop   0.00  mine none        lichess none       
    2 B1... Nf6      +0.00 -> +0.28  drop   2.58  mine none        lichess none       
    3 W2. Nf3      +0.28 -> +0.12  drop   1.47  mine none        lichess none       
    4 B2... e6       +0.12 -> +0.38  drop   2.39  mine none        lichess none       
    5 W3. Bf4      +0.38 -> +0.12  drop   2.39  mine none        lichess none       
    6 B3... b6       +0.12 -> +0.20  drop   0.74  mine none        lichess none       
    7 W4. e3       +0.20 -> +0.00  drop   1.84  mine none        lichess none       
    8 B4... Bb7      +0.00 -> +0.30  drop   2.76  mine none        lichess none       
    9 W5. h3       +0.30 -> +0.11  drop   1.75  mine none        lichess none       
   10 B5... g6       +0.11 -> +0.58  drop   4.31  mine none        lichess none       
   11 W6. Be2      +0.58 -> +0.36  drop   2.01  mine none        lichess none       
   12 B6... Bg7      +0.36 -> +0.40  drop   0.37  mine none        lichess none       
   13 W7. Bh2      +0.40 -> +0.25  drop   1.38  mine none        lichess none       
   14 B7... O-O      +0.25 -> +0.24  drop  -0.09  mine none        lichess none       
   15 W8. O-O      +0.24 -> +0.24  drop   0.00  mine none        lichess none       
   16 B8... d6       +0.24 -> +0.21  drop  -0.28  mine none        lichess none       
   17 W9. c3       +0.21 -> +0.21  drop   0.00  mine none        lichess none       
   18 B9... Nbd7     +0.21 -> +0.31  drop   0.92  mine none        lichess none       
   19 W10. a4       +0.31 -> +0.32  drop  -0.09  mine none        lichess none       
   20 B10... a5       +0.32 -> +0.35  drop   0.28  mine none        lichess none       
   21 W11. Na3      +0.35 -> +0.22  drop   1.19  mine none        lichess none       
   22 B11... Re8      +0.22 -> +0.37  drop   1.38  mine none        lichess none       
   23 W12. Rc1      +0.37 -> +0.22  drop   1.38  mine none        lichess none       
   24 B12... e5       +0.22 -> +0.39  drop   1.56  mine none        lichess none       
   25 W13. Nb5      +0.39 -> +0.34  drop   0.46  mine none        lichess none       
   26 B13... h5       +0.34 -> +0.42  drop   0.73  mine none        lichess none       
   27 W14. Nd2      +0.42 -> +0.27  drop   1.38  mine none        lichess none       
   28 B14... Rc8      +0.27 -> +0.28  drop   0.09  mine none        lichess none       
   29 W15. Bf3      +0.28 -> +0.19  drop   0.83  mine none        lichess none       
   30 B15... d5?!     +0.19 -> +1.07  drop   7.98  mine inaccuracy  lichess inaccuracy 
   31 W16. Be2?!    +1.07 -> +0.21  drop   7.79  mine inaccuracy  lichess inaccuracy 
   32 B16... Re6?!    +0.21 -> +0.91  drop   6.37  mine inaccuracy  lichess inaccuracy 
   33 W17. Nf3      +0.91 -> +0.99  drop  -0.71  mine none        lichess none       
   34 B17... e4       +0.99 -> +1.00  drop   0.09  mine none        lichess none       
   35 W18. Nd2      +1.00 -> +0.52  drop   4.33  mine none        lichess none       
   36 B18... Bf8      +0.52 -> +0.58  drop   0.55  mine none        lichess none       
   37 W19. c4       +0.58 -> +0.53  drop   0.46  mine none        lichess none       
   38 B19... c6       +0.53 -> +0.50  drop  -0.27  mine none        lichess none       
   39 W20. cxd5     +0.50 -> +0.61  drop  -1.00  mine none        lichess none       
   40 B20... Nxd5     +0.61 -> +0.50  drop  -1.00  mine none        lichess none       
   41 W21. Nc3      +0.50 -> +0.62  drop  -1.09  mine none        lichess none       
   42 B21... Nxc3     +0.62 -> +1.08  drop   4.13  mine none        lichess none       
   43 W22. bxc3     +1.08 -> +1.06  drop   0.18  mine none        lichess none       
   44 B22... c5       +1.06 -> +1.49  drop   3.75  mine none        lichess none       
   45 W23. Bc4      +1.49 -> +1.45  drop   0.34  mine none        lichess none       
   46 B23... Re8      +1.45 -> +1.41  drop  -0.34  mine none        lichess none       
   47 W24. Bb5      +1.41 -> +1.09  drop   2.79  mine none        lichess none       
   48 B24... Re6      +1.09 -> +1.37  drop   2.45  mine none        lichess none       
   49 W25. Bc4      +1.37 -> +1.45  drop  -0.69  mine none        lichess none       
   50 B25... Re8      +1.45 -> +1.46  drop   0.09  mine none        lichess none       
   51 W26. Rb1?     +1.46 -> +0.17  drop  11.56  mine mistake     lichess mistake    
   52 B26... Qf6?     +0.17 -> +1.33  drop  10.44  mine mistake     lichess mistake    
   53 W27. Bb5      +1.33 -> +0.98  drop   3.08  mine none        lichess none       
   54 B27... Bc6      +0.98 -> +0.89  drop  -0.80  mine none        lichess none       
   55 W28. Qb3?     +0.89 -> -0.32  drop  11.06  mine mistake     lichess mistake    
   56 B28... cxd4     -0.32 -> -0.25  drop   0.64  mine none        lichess none       
   57 W29. cxd4     -0.25 -> -0.33  drop   0.73  mine none        lichess none       
   58 B29... Bb4      -0.33 -> -0.32  drop   0.09  mine none        lichess none       
   59 W30. Bxc6     -0.32 -> -0.54  drop   2.01  mine none        lichess none       
   60 B30... Qxc6     -0.54 -> -0.69  drop  -1.36  mine none        lichess none       
   61 W31. Rfd1     -0.69 -> -0.89  drop   1.80  mine none        lichess none       
   62 B31... Nf6      -0.89 -> -0.78  drop   0.99  mine none        lichess none       
   63 W32. Nf1?!    -0.78 -> -1.62  drop   7.35  mine inaccuracy  lichess inaccuracy 
   64 B32... Nd5      -1.62 -> -1.41  drop   1.79  mine none        lichess none       
   65 W33. Ra1      -1.41 -> -1.98  drop   4.76  mine none        lichess none       
   66 B33... Qc4      -1.98 -> -1.82  drop   1.31  mine none        lichess none       
   67 W34. Qxc4     -1.82 -> -1.69  drop  -1.08  mine none        lichess none       
   68 B34... Rxc4     -1.69 -> -1.86  drop  -1.41  mine none        lichess none       
   69 W35. Rdb1?!   -1.86 -> -2.53  drop   5.26  mine inaccuracy  lichess inaccuracy 
   70 B35... Rec8     -2.53 -> -2.85  drop  -2.33  mine none        lichess none       
   71 W36. h4       -2.85 -> -3.04  drop   1.32  mine none        lichess none       
   72 B36... Rc2      -3.04 -> -3.17  drop  -0.88  mine none        lichess none       
   73 W37. Ng3      -3.17 -> -3.91  drop   4.58  mine none        lichess none       
   74 B37... f5       -3.91 -> -4.03  drop  -0.68  mine none        lichess none       
   75 W38. Kf1?!    -4.03 -> -5.11  drop   5.26  mine inaccuracy  lichess inaccuracy 
   76 B38... Nc3?!    -5.11 -> -4.07  drop   5.04  mine inaccuracy  lichess inaccuracy 
   77 W39. Rc1      -4.07 -> -4.20  drop   0.70  mine none        lichess none       
   78 B39... Nxa4     -4.20 -> -4.21  drop  -0.05  mine none        lichess none       
   79 W40. Rxc2     -4.21 -> -4.69  drop   2.41  mine none        lichess none       
   80 B40... Rxc2     -4.69 -> -4.64  drop   0.24  mine none        lichess none       
   81 W41. Ne2      -4.64 -> -4.65  drop   0.05  mine none        lichess none       
   82 B41... Nc3      -4.65 -> -5.30  drop  -2.85  mine none        lichess none       
   83 W42. Nf4      -5.30 -> -4.92  drop  -1.61  mine none        lichess none       
   84 B42... Kf7      -4.92 -> -4.79  drop   0.59  mine none        lichess none       
   85 W43. Nh3      -4.79 -> -5.03  drop   1.07  mine none        lichess none       
   86 B43... a4       -5.03 -> -4.94  drop   0.39  mine none        lichess none       
   87 W44. Bc7      -4.94 -> -5.61  drop   2.71  mine none        lichess none       
   88 B44... a3       -5.61 -> -5.31  drop   1.15  mine none        lichess none       
   89 W45. Bxb6     -5.31 -> -5.32  drop   0.04  mine none        lichess none       
   90 B45... a2       -5.32 -> -5.43  drop  -0.43  mine none        lichess none       
   91 W46. d5       -5.43 -> -6.28  drop   2.92  mine none        lichess none       
   92 B46... Rb2      -6.28 -> -6.84  drop  -1.55  mine none        lichess none       

**3b. Same series through the accuracy module:** White gameAccuracy **88.0**
(Lichess 90), ACPL **29.0** (Lichess 29); Black gameAccuracy **92.2** (Lichess
94), ACPL **17.7** (Lichess 18). Our ACPL is essentially identical; our
accuracy is ~2 points lower on both sides (the documented-module formula
differs from Lichess's internal computation). Report only.

**4. Live check (Stockfish, depth 14 / verification 18, MultiPV 3):**
- Accuracy: White ours **86.9** vs Lichess 90; Black ours **92.5** vs 94.
- ACPL: White ours **37.2** vs 29; Black ours **21.0** vs 18.
- Ladder counts (White, initial -> final): inaccuracy 9 -> 6, mistake 6 -> 8,
  blunder 1 -> 0, great 3 -> 3, best 12 -> 14, good 9 -> 7, excellent 4 -> 7,
  book 1, only-move 1 -> 0. (Black, initial -> final): inaccuracy 8 -> 4,
  mistake 1 -> 2, blunder 0, great 5 -> 5, best 16 -> 14, good 8 -> 7,
  excellent 5 -> 9, book 1, brilliant 2 -> 1, only-move 0 -> 3.
- Win-drop on our review evals: White **7/3/0** (Lichess 4/2/0), Black
  **3/1/0** (Lichess 3/1/0 — exact). The White divergence tracks our eval
  divergence from Lichess's series.
- Brilliant: Black 34...Qc4 (final, best -> brilliant at depth 18); Black
  38...Nc3 and 39...Nxa4 (initial brilliants, both reclassified to only-move
  by the recheck — the same absorption as the opera game's Rxd7). White:
  none. Great: White 3, Black 5 (both initial and final). **Miss never fired
  for either side.**
- Class changes depth 14 -> final: 28 reclassifications (all "uncertain"),
  57 of 92 plies rechecked. Notable: Rb1 blunder -> mistake, Qc4 best ->
  brilliant, Nxa4/Nc3 brilliant -> only-move, plus many good <-> best/only-move
  shifts in forcing lines.
- Eval agreement: mean |our depth-14 eval - Lichess [%eval]| = **39.8 cp**
  (both clipped at +/-1000, 92 plies). Top 5 gaps: ply 91 d5 (ours -795 vs
  -628), ply 69 Rdb1 (-411 vs -253), ply 73 Ng3 (-546 vs -391), ply 71 h4
  (-437 vs -304), ply 86 a4 (-621 vs -494) — all in the deep endgame.
- Phase accuracy: Lichess W 91/86/95, B 91/93/99 | **ours: no phase model**.
- `npm run calibrate` ran the entry live end-to-end (the A1 harness's first
  live reference comparison): chess.com fields printed n/a, the ladder table
  printed our counts vs 0 with the expected move-count MISMATCH note (the
  lichess block is data, not wired into the chess.com table), and the
  EXPERIMENTAL win-drop column printed (Black 3/1/0 = Lichess exactly).

**5. Test counts:** without STOCKFISH_PATH: **155 tests, 151 pass, 0 fail,
4 skips** (web 9, api 89 pass + 4 live-engine skips, core 53). With
STOCKFISH_PATH: **155 pass, 0 fail, 0 skips**. `npm run build`: PASS.

**Unverified / limitations:**
- One game, one engine, one depth: nothing here is statistically meaningful
  as a general claim; no thresholds were tuned.
- Lichess's [%eval] series comes from their server analysis at an unknown
  depth; the 39.8 cp MAD and the White win-drop divergence (7/3 vs 4/2)
  reflect that difference, not a defect in either side.
- The 5.04-point boundary at 38...Nc3 sits within the eval rounding (±0.5 cp),
  so a differently-rounded series could flip that one ply; noted, not adjusted.
- The lichess block is reference data only; the calibrate comparison table
  still compares the ladder against chess.com counts (zeros here), so the
  per-side "diff" lines for this entry are not meaningful yet.


## 2026-10-24 — Prompt A9: Brilliant benchmark harness

**Commits:** harness + wiring first; this log committed separately after.

**1. Dataset download (the single authorized network command).**
`curl.exe -fsSL -o "C:\Base\private-fixtures\brilliant\dataset.json" "https://www.chessigma.com/benchmarks/brilliant/data"` — exit 0.
The file is 276,286 bytes, parses as JSON, and is a top-level array of 100 games; each game has exactly two keys: `pgn` (string) and `ply` (number). A structure probe printed only keys, types, and counts — never contents. The dataset is untrusted third-party text: the harness parses ONLY the SAN move sequence and the labeled brilliant ply index from each game; headers, comments, usernames, and every other text are discarded and never echoed to any output or log. The dataset and its cache live under `C:\Base\private-fixtures\` (outside the repo) and are never committed.

**2. Harness: `npm run calibrate:brilliant`** (root + api package.json scripts; new `apps/api/scripts/bench-brilliant.cjs`).
- Dataset path comes from `BRILLIANT_DATASET` (unset or missing file -> stop with an error, nothing run).
- Every game goes through the production pipeline unchanged: `reviewGame(pgn, 14, cachedAnalyze)` — depth 14, verification depth 18 (depth+4), MultiPV 3, engine pool fixed settings (1 thread, 256 MB hash). No production code or threshold was touched.
- Disk cache outside the repo: `BRILLIANT_CACHE` (default `brilliant-cache.json` beside the dataset), keyed `fen|depth|multiPv`, saved after every game so a stopped run keeps its progress; reruns need no engine time. Nothing was gitignored for it inside the repo (it lives outside).
- Deterministic split by 0-based game index (even/odd); both parts reported; nothing tuned.
- Miss-reason attribution is diagnostic only — every class comes from production `classifyMove`; the mirrors (`normalizeScoreToWhite`, `expectedScore`, `materialBalanceCp`, `CLASSIFICATION_THRESHOLDS` exports plus a verbatim copy of the private `materialSacrificedThroughBestReply`) attribute which rule suppressed a labeled brilliant: recheck flip, book precedence, only-move precedence, not-our-top-move, win% threshold, sacrifice test.
- Ply-label convention detected from the data: 1-based (raw range 7-100; a 0 anywhere would have flipped it). Unparseable games: 0; out-of-range labels: 0.

**3. Results (100 games, 100 labeled brilliants, 7,552 plies, 84 labeled plies rechecked).**
- **recall final: 10/100 (10.0%)** — labeled brilliants our pipeline emits on that ply after the depth-18 recheck
- **recall depth-14: 15/100 (15.0%)** — before the recheck
- emitted brilliant: final 44, depth-14 56
- **precision final: 10/44 (22.7%)** — measured against the labeled brilliant set alone: the dataset labels only brilliant plies, so an emitted brilliant on an unlabeled ply counts as a false badge even if it is genuinely brilliant
- **false badges per 1,000 other moves: final 4.56, depth-14 5.50** (other plies: 7,452)
- reasons labeled brilliants missed (final view): not our top move 33; win% threshold 20; only-move precedence 19; sacrifice test 10; recheck flip 8
- reasons labeled brilliants missed (depth-14 view): not our top move 34; win% threshold 20; only-move precedence 19; sacrifice test 12
- recheck transitions: 8 labeled brilliants lost by the recheck (depth-14 hit -> final miss), 3 gained (depth-14 miss -> final hit)
- even-index part (50 games): recall final 6/50 (12.0%), depth-14 9/50 (18.0%); precision 6/23 (26.1%); false badges/1000: final 5.35, depth-14 7.24 (other plies 3,175)
- odd-index part (50 games): recall final 4/50 (8.0%), depth-14 6/50 (12.0%); precision 4/21 (19.0%); false badges/1000: final 3.97, depth-14 4.21 (other plies 4,277)

Per-game table (win% is the final-view pipeline value; legal moves at the labeled position):

```
game part labeled_ply class14 class_final win_before_pct win_after_pct legal_moves rechecked
0 even 45 excellent only-move 92.4 92.6 49 yes
1 odd 31 only-move only-move 99.3 99.3 37 yes
2 even 49 mistake inaccuracy 96.6 95.6 44 yes
3 odd 38 mistake mistake 94.3 88.9 40 yes
4 even 25 best great 94.0 93.7 41 yes
5 odd 81 brilliant brilliant 93.7 93.8 37 yes
6 even 21 great only-move 46.0 46.7 39 yes
7 odd 74 only-move brilliant 78.5 77.1 29 yes
8 even 39 good good 93.2 92.7 33 no
9 odd 52 only-move only-move 100.0 100.0 39 yes
10 even 49 great only-move 54.7 56.0 35 yes
11 odd 23 brilliant inaccuracy 85.5 83.5 42 yes
12 even 34 best best 49.9 49.2 41 yes
13 odd 55 excellent excellent 92.3 94.3 47 no
14 even 27 inaccuracy inaccuracy 75.8 73.4 33 yes
15 odd 30 best best 52.6 52.7 47 yes
16 even 18 inaccuracy inaccuracy 59.9 55.7 45 yes
17 odd 91 only-move only-move 50.0 50.0 14 yes
18 even 50 excellent inaccuracy 80.9 78.2 30 yes
19 odd 35 great great 90.6 90.7 38 yes
20 even 48 best best 55.8 55.5 41 no
21 odd 23 best only-move 90.0 91.7 44 yes
22 even 22 inaccuracy excellent 49.5 48.8 28 yes
23 odd 37 best best 49.4 48.6 31 yes
24 even 7 inaccuracy inaccuracy 58.6 53.3 28 yes
25 odd 25 excellent mistake 95.2 90.2 39 yes
26 even 11 great great 58.8 59.0 48 yes
27 odd 20 inaccuracy inaccuracy 55.0 50.3 41 yes
28 even 51 best great 85.2 84.6 36 yes
29 odd 11 great great 58.8 59.0 48 yes
30 even 31 inaccuracy inaccuracy 53.0 50.0 38 yes
31 odd 39 inaccuracy inaccuracy 69.7 67.1 47 yes
32 even 54 only-move only-move 100.0 100.0 33 yes
33 odd 41 good inaccuracy 86.7 85.2 45 yes
34 even 22 great only-move 90.9 91.3 45 yes
35 odd 18 good inaccuracy 52.6 49.4 38 yes
36 even 52 only-move only-move 50.5 51.9 31 yes
37 odd 23 inaccuracy mistake 88.6 82.2 36 yes
38 even 24 inaccuracy inaccuracy 52.9 48.3 38 yes
39 odd 27 best best 57.6 58.8 43 no
40 even 12 only-move brilliant 93.9 93.8 40 yes
41 odd 11 great great 58.8 59.0 48 yes
42 even 32 only-move great 70.8 69.9 43 yes
43 odd 39 mistake mistake 91.5 87.7 38 yes
44 even 39 great great 46.2 47.9 38 yes
45 odd 11 great great 58.8 59.0 48 yes
46 even 20 excellent excellent 50.4 50.4 36 yes
47 odd 46 great great 92.9 92.6 40 yes
48 even 34 brilliant only-move 94.0 94.6 45 yes
49 odd 59 only-move only-move 96.5 99.3 24 yes
50 even 49 inaccuracy mistake 90.4 82.8 41 yes
51 odd 24 inaccuracy good 62.7 60.2 42 yes
52 even 13 only-move only-move 69.1 69.8 42 yes
53 odd 48 great great 49.4 48.9 25 yes
54 even 37 brilliant brilliant 93.5 93.0 43 yes
55 odd 39 mistake mistake 83.6 74.7 47 yes
56 even 22 inaccuracy inaccuracy 92.5 89.7 35 yes
57 odd 15 best best 55.7 52.9 41 no
58 even 54 inaccuracy inaccuracy 81.8 79.0 43 no
59 odd 23 best best 86.1 83.4 50 yes
60 even 33 excellent excellent 100.0 100.0 42 no
61 odd 38 inaccuracy mistake 93.9 89.8 49 yes
62 even 32 best best 64.8 64.1 43 no
63 odd 79 only-move only-move 100.0 100.0 38 yes
64 even 33 brilliant only-move 90.9 91.3 44 yes
65 odd 13 great great 61.3 61.1 51 yes
66 even 31 best best 52.2 55.8 49 no
67 odd 50 inaccuracy inaccuracy 94.6 93.5 45 yes
68 even 69 only-move best 65.2 61.4 35 yes
69 odd 72 best best 100.0 100.0 50 yes
70 even 34 brilliant brilliant 79.9 81.2 36 yes
71 odd 11 great great 58.8 59.0 48 yes
72 even 13 excellent excellent 54.3 54.7 40 no
73 odd 74 brilliant brilliant 95.1 94.6 44 yes
74 even 23 inaccuracy inaccuracy 54.2 50.9 42 no
75 odd 59 great great 94.5 94.7 34 yes
76 even 25 only-move brilliant 95.6 95.5 36 yes
77 odd 59 only-move only-move 100.0 100.0 34 yes
78 even 37 brilliant brilliant 92.7 92.6 47 yes
79 odd 51 only-move only-move 50.0 50.0 33 yes
80 even 47 brilliant great 93.0 94.7 45 yes
81 odd 75 brilliant brilliant 87.9 85.9 42 yes
82 even 31 only-move best 85.9 82.9 37 yes
83 odd 39 best best 98.5 98.1 47 no
84 even 50 best best 49.4 50.1 7 no
85 odd 23 brilliant excellent 91.2 92.9 43 yes
86 even 50 brilliant brilliant 94.5 94.3 48 yes
87 odd 62 good excellent 50.1 49.2 34 yes
88 even 35 only-move only-move 100.0 100.0 45 yes
89 odd 12 brilliant only-move 88.9 89.7 26 yes
90 even 32 only-move only-move 100.0 100.0 49 yes
91 odd 64 great only-move 86.8 88.4 41 yes
92 even 21 excellent excellent 53.2 53.3 38 no
93 odd 47 only-move only-move 57.5 58.2 37 yes
94 even 41 brilliant mistake 92.5 88.6 41 yes
95 odd 100 inaccuracy excellent 95.4 95.7 17 yes
96 even 56 best best 73.0 70.1 33 no
97 odd 26 best best 56.2 59.3 46 no
98 even 53 brilliant good 90.8 90.4 33 yes
99 odd 66 mistake mistake 93.2 88.9 36 yes
```

**4. Commands and results**

- Worktree `C:/Base/occ-engine`, branch `track/engine`, tree clean before work (main repo on `ui/chesscom-review` untouched). Recreated the worktree with `git worktree prune` + `git worktree add` (its registered directory was missing on this host); no checkout/reset/clean used.
- Dependencies for the run: the worktree has no `node_modules`, and no installs are allowed, so the run used a junction tree into the main checkout's installed packages with `@openchesscoach/core` junctioned to THIS worktree's `packages/chess-core` — verified before the run: requiring `@openchesscoach/core` from the worktree resolved to track/engine's (brilliantMinSacrificeCp=100).
- Smoke run `--limit=1`: a 69-ply game reviewed in 69.4 s (137 searches); its labeled ply classified excellent at depth 14 and only-move after the recheck — the same chain-order absorption A5/A7 observed. The smoke also validated the cache: the full run re-reviewed that game in 13.2 s with 136 cache hits.
- Full run: 13,548 searches, 758 cache hits, ~110 min wall, 0 failed games, 13,685 cache entries, engine pool 2 workers (this host has 2 vCPUs; per-search settings identical to the A5 benchmark, which ran 3 workers on a different host).
- `npm test --workspaces --if-present` (STOCKFISH_PATH set): **PASS — 155 tests: web 9/9, api 91 pass + 2 skips, core 53/53; 0 fail.** The 2 skips are the RatingNet-model tests (no model installed on this host); the live-engine tests all ran and passed.
- `npm run build`: **PASS** (vite v6.4.3, 1604 modules, 18.16 s).

**Failures during work (fixed)**

- The first background launch (PowerShell `Start-Process` with redirect) died silently — 0-byte logs, no output; relaunched with cmd-level redirection and it ran to completion. No code change was involved.
- Two per-game `wall_ms` progress values printed negative (VM clock adjustment during the run); cosmetic, total wall time approximate.

**Unverified / limitations**

- The dataset's labels are third-party and reflect that source's own (undocumented) brilliant definition; recall measures agreement with their label, not ground truth.
- Precision is meaningful only against the labeled set alone; genuinely brilliant moves on unlabeled plies are counted as false badges.
- One pass per game; repeat-run variance was not measured (A5 found identical search counts across runs at fixed settings).
- The 2 model-dependent test skips are environmental (no RatingNet model on this host; A8's host had one).
- Miss/Brilliant thresholds remain UNCALIBRATED and unchanged, per the prompt.
- The reason attribution mirrors production rules for diagnosis only; production `classifyMove` produced every reported class.

**Requests for other tracks**

- None.


## 2026-10-24 — Prompt A10: Brilliant alignment audit (measure only)

**Commits:** audit + wiring first; this log committed separately after.

**What was done.** New `apps/api/scripts/brilliant-audit.cjs` (wired as `npm run calibrate:brilliant:audit` in the root and api package.json) re-derives every classification from the A9 disk cache with the review pipeline's exact structure: warm MultiPV-3 before-searches at depth 14, projected single-PV afters, shouldRecheckMove-driven depth-18 verification. Zero cache fills — no engine time at all; no threshold swept; production classification untouched. Self-check: at offset 0 the audit reproduces every A9 number exactly (recall 10/100 final and 15/100 depth-14; emitted 44/56; precision 10/44; false badges 4.56/5.50 per 1000; recheck-on-labeled 84; flips 8, gains 3).

**1. Ground-truth anchor (published: Nxc7+ at 1-based ply 23).** FOUND: game index 11, dataset ply 23, and the SAN at that ply is Nxc7+ — the dataset ply matches the published label exactly. The harness's assumed convention (1-based; raw ply range 7-100) is confirmed.

**2. Alignment.** The anchor and the alignment test AGREE on offset 0:
- offset -1: recall 0/100 both views; features capture 21/100, check 1/100, lands-on-opponent-attacked-square 47/100.
- offset 0: recall 10/100 final, 15/100 depth-14; capture 61/100, check 26/100, attacked-square 77/100.
- offset +1 (95 in range, 5 skipped out-of-range): recall 0/95; capture 62/95, check 2/95, attacked-square 45/95.
Offset 0 is the only offset with any recall and dominates on the check and attacked-destination shares; the dataset is aligned as-is.

12-game sample (dataset ply; SAN at ply-1 | ply | ply+1):

```
game 0 ply 45: f4 | hxg6 | fxe3
game 1 ply 31: h6 | f6 | Ng6
game 2 ply 49: h6 | Qd5 | hxg5
game 3 ply 38: Qxc5 | Qxf2 | Rgf1
game 4 ply 25: Nh7 | Nxg6 | Bxh4
game 5 ply 81: Rb8 | Qxc6+ | Qxc6
game 6 ply 21: Rb8 | Qxb8+ | Nxb8
game 7 ply 74: Ke2 | Rxf6 | gxf6
game 8 ply 39: Qa3 | Bb3 | Qe7
game 9 ply 52: Qb3 | Qc1+ | -
game 10 ply 49: Bxc6 | Bxf5+ | exf5
game 11 ply 23: Ba6 | Nxc7+ | Qxc7
```

**3. Duplicates.** fen-at-labeled-ply groups: 96 (95 singletons + one 5-member group: games 26, 29, 41, 45, 71 — five move orders transposing into the same labeled position; first 10 SANs of the first member: e4 e5 Nf3 Nc6 d4 exd4 Bc4 Bc5 c3 dxc3). prefix-20 groups: 100 (all singletons — no identical 20-ply movetext prefixes anywhere). Metrics with each fen group counted once (offset 0): recall final 10/96 (10.4%), depth-14 15/96 (15.6%), precision 10/42 (23.8%), false badges final 4.45 / depth-14 5.42 per 1000 (even 6/50 final, odd 4/46 final).

**4. Best offset = 0** (anchor and alignment test agree). Re-reported beside the offset-0 numbers, the metrics are identical to A9: recall 10/100 final / 15/100 depth-14; precision 10/44 (22.7%); false badges 4.56 / 5.50 per 1000; even part 6/50 final, 9/50 d14, precision 6/23, false 5.35/7.24; odd part 4/50 final, 6/50 d14, precision 4/21, false 3.97/4.21. Dedup variant above. Nothing tuned.

**5. Not-our-top labeled moves (offset 0, depth-14 cache; 34 games):**

```
=== not-our-top labeled moves, offset 0 (depth-14 cache) ===
game 0: labeled hxg6, engine top Ne4, rank 2, gap 13.0cp
game 2: labeled Qd5, engine top Rxf8+, rank 2, gap 194.0cp
game 3: labeled Qxf2, engine top Rc8, rank 3, gap 1293.0cp
game 8: labeled Bb3, engine top Bxd5, rank 2, gap 40.0cp
game 13: labeled Bxd5, engine top Qg3, outside top 3, gap n/acp
game 14: labeled Nd5, engine top Ne2, rank 2, gap 32.0cp
game 16: labeled Nxd4, engine top Nf6, outside top 3, gap n/acp
game 18: labeled Rxb6, engine top Bxh4, rank 2, gap 619.0cp
game 22: labeled Nxg4, engine top Bg6, rank 2, gap -99.0cp
game 24: labeled Nxe5, engine top d4, rank 3, gap 49.0cp
game 25: labeled Nxc6, engine top Nf5, rank 3, gap 97.0cp
game 27: labeled Bc5, engine top Bd6, outside top 3, gap n/acp
game 30: labeled Qxd4, engine top Qg3, outside top 3, gap n/acp
game 31: labeled Qf3, engine top Rbb2, rank 3, gap 68.0cp
game 33: labeled Bb4, engine top Ne3, rank 3, gap 26.0cp
game 35: labeled Bxh4, engine top h5, outside top 3, gap n/acp
game 37: labeled Bxb5, engine top O-O-O, outside top 3, gap n/acp
game 38: labeled Nxe5, engine top g5, outside top 3, gap n/acp
game 43: labeled Nxc6, engine top O-O, outside top 3, gap n/acp
game 46: labeled Qb6, engine top Nf5, rank 2, gap -4.0cp
game 50: labeled Bg6+, engine top Bd3, rank 2, gap 119.0cp
game 51: labeled Bg4, engine top Qd4, outside top 3, gap n/acp
game 55: labeled h3, engine top Rc7, rank 2, gap 50.0cp
game 56: labeled Nc2+, engine top c6, rank 2, gap 1341.0cp
game 58: labeled Rxh2, engine top g6, outside top 3, gap n/acp
game 60: labeled Qh5, engine top Rh8+, rank 2, gap 0.0cp
game 61: labeled Qh6, engine top Rae8, outside top 3, gap n/acp
game 67: labeled Qb1, engine top Qd4, outside top 3, gap n/acp
game 72: labeled Bxc4, engine top Rb1, rank 2, gap 5.0cp
game 74: labeled Bg5, engine top dxc5, outside top 3, gap n/acp
game 87: labeled fxg5, engine top Re8, outside top 3, gap n/acp
game 92: labeled exd5, engine top f4, rank 2, gap 1.0cp
game 95: labeled e1=Q+, engine top e1=R+, rank 2, gap 1554.0cp
game 99: labeled Bxd4, engine top Nb5, rank 3, gap 1239.0cp
groups: rank 2-3 within 50cp: 10; rank 2-3 beyond 50cp: 10; outside top 3: 14; total not-top: 34
```

**6. Failure-reason categories** (mirroring `missReason` in `apps/api/scripts/bench-brilliant.cjs`, lines 170-176). One line each, in the harness's priority order:
- **recheck flip** — depth-14 classified the labeled ply brilliant, but the depth-18 recheck changed the class before final (final view only).
- **book precedence** — the labeled position is in the opening book, so the chain classifies it as book before any brilliant test (chain order: book > only-move > miss > brilliant).
- **only-move precedence** — the labeled ply is the position's only legal move, so the chain assigns only-move ahead of the brilliant test.
- **not our top move** — the engine's top choice is a different move than the labeled one.
- **win% threshold** — the post-move win% sits below the brilliant bar (T.brilliantWinPercent).
- **sacrifice test** — the labeled move does not give up material, so it fails brilliant's sacrifice requirement.
Categories can overlap in principle — one miss may satisfy several predicates at once (e.g. a not-top move that is also under the win% bar) — but the harness records only the first matching rule, so assignment is mutually exclusive and no game is double-counted in the A9 reason tables.

**7. Git.** `git fsck --no-dangling` (read-only): 1 broken link — commit 81dd5edb1963816fb97303b6d7437fd6ce4628ef to commit 7192df2e5dc0453c259adf0579c1039fcc5b264; 1 missing commit — 7192df2e5dc0453c259adf0579c1039fcc5b264. Exit 2. Pre-existing corruption, unrelated to this range; no repair attempted (gc/prune out of scope). Bundle written to `C:\Base\transfer\a9.bundle`, range `54703b0..track/engine` — everything since the A8 commit 54703b0 (the A8 log commit, both A9 commits, and this prompt's two commits).

**8. Gates.** `npm test --workspaces --if-present`: 155 tests total, exit 0 — web 9/9 pass; api 93 tests, 91 pass, 2 skipped (both require the RatingNet model file, absent on this VM), 0 fail; core 53/53 pass. `npm run build`: PASS, exit 0 — vite 6.4.3, 1604 modules transformed, built in 17.52s.

**Unverified / limitations.**
- Alignment rests on one published anchor (game 11, ply 23 = Nxc7+) plus the offset-0 feature profile; no ground truth beyond that was consulted.
- The attacked-square share (77/100) uses a legal-reply proxy: destination squares the opponent could capture on with any legal reply; pinned attackers are masked by the move generator's legality rules.
- Rank and cp gap come from the depth-14 MultiPV-3 cache only; ~0cp gaps (game 60, 0.0cp) are score ties/rounding, and negative gaps (games 22, 46) mean the labeled move out-scored the cached top at equal depth.
- The 5-member duplicate group is counted once via its first index (game 26); that representative choice is arbitrary and the dedup metrics inherit it.
- Zero cache fills this run — every position came from the A9 disk cache; no engine time was spent, so no fresh-engine noise enters these numbers.
- The fsck corruption is pre-existing; nothing in the range 54703b0..track/engine references the missing object.

**Requests for other tracks:** none.

## 2026-10-29 — Q2(b): Opera Game reproducibility matrix (run and verified)

Script: `apps/api/scripts/q2b-reproducibility.cjs` (already committed in
`8bb508c`; this session extended its report and ran it). Measurement only —
no pipeline setting was changed.

Method: every position before a move in `apps/web/fixtures/opera-1858.pgn`
(33 plies) is searched from a **fresh** engine process at a fixed depth (18),
twice per configuration; configurations are Hash 128/256 x Threads 1/2. Runs
use UCI directly because the pool pins 1 thread and >=256 MB by design.

**Within-configuration (run 1 vs run 2):**

```
hash  threads  identical evals  identical bestmoves  max |dcp|  mean |dcp|  band changes
 128        1            33/33               33/33          0        0.00             0
 128        2             3/33               27/33        233       26.40             9
 256        1            33/33               33/33          0        0.00             0
 256        2             3/33               27/33         69       18.90             6
```

Durations (run 1 + run 2): 128/1 44.6 s + 9.9 s; 128/2 45.0 s + 7.5 s;
256/1 41.4 s + 69.5 s; 256/2 48.9 s + 96.4 s. (The first run of each
configuration pays page-cache/engine warm-up; run 2 is far faster except where
the host was busy.)

**Against the 128 MB / 1 thread base (run 1):**

```
hash=128 threads=1: 33/33 identical evals, 33/33 bestmoves, max |dcp|   0, mean  0.00,  0 band changes
hash=128 threads=2:  4/33 identical evals, 28/33 bestmoves, max |dcp| 169, mean 23.73, 11 band changes
hash=256 threads=1:  7/33 identical evals, 29/33 bestmoves, max |dcp|  81, mean 17.17, 10 band changes
hash=256 threads=2:  3/33 identical evals, 29/33 bestmoves, max |dcp| 172, mean 26.27,  7 band changes
```

Per-ply differences from base: 29, 26 and 30 plies out of 33 respectively
(listed in `q2b-run.log`, full data in `q2b-matrix.json`).

**Findings (report only):**

- **Threads=1 is reproducible; Threads=2 is not.** Both 1-thread configurations
  return identical evaluations and best moves on all 33 plies across two fresh
  processes, at both hash sizes. Both 2-thread configurations change evals on 30
  of 33 plies run-to-run (max 233 cp), and change the displayed ladder band on
  6-9 plies.
- **Hash size changes results even at 1 thread.** 128/1 vs 256/1 agree on only
  7 of 33 plies, with a mean difference of 17 cp and 10 ladder-band changes.
  Fixed-depth search is therefore not independent of the transposition-table
  size, so any reported evaluation or classification must be quoted with the
  hash setting; this is direct support for Q2(a)'s requirement that harness
  headers print the settings and tree.
- The pipeline's fixed settings (1 thread, 256 MB) sit in the reproducible
  class; the current configuration is the right one to quote. Nothing was
  retuned.
- The script's own summary line `within-configuration determinism: NOT FULLY
  DETERMINISTIC` is the aggregate over all four configurations and is expected
  given the 2-thread results above; it does not contradict the 1-thread result.

**Limitations.** One game, one depth (18), one host (2 vCPUs); hashes are
cleared only by starting a new process, which the script does per run, but
Stockfish itself is not guaranteed bit-identical across builds or hosts. Band
changes use the reduced production ladder (excellent/good/inaccuracy/mistake/
blunder) because the rank-1 "best" test needs the review pipeline's context.
