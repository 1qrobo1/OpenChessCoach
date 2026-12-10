# Known limitations

What is experimental, what the current beta criteria are, and what has actually been validated. **Every beta criterion below is a goal, not a claim**: none of them may be described as met unless the calibration harness has produced a recorded result that says so.

The calibration harness is the set of rating-pilot scripts in `apps/api/src/rating-pilot*.js` plus `npm run compare:accuracy` (workspace `@openchesscoach/api`). The pilot data it runs against is deliberately not part of this repository; the only recorded harness results to date are summarized in [beta-readiness-plan.md](beta-readiness-plan.md) and quoted below.

## 1. Game-level rating estimate — experimental; ±250 goal NOT met

The estimated game level shown in review summaries is **labeled experimental in the UI** and is **bring-your-own-weights** (a RatingNet ONNX model you install yourself; see the README). Two independent pieces:

- The accuracy-based estimate (calibration lookup per platform) has recorded harness results far from the target: phase-weighted CPL correlates with actual Lichess rating at only r = −0.477 across 4,729 player-game observations (a residual-error floor of roughly 400 Elo), held-out MAE of about 397–401 Elo across mean CPL, phase-weighted CPL, and CPL accuracy, and a direct isotonic calibration that reached MAE 324 with only 24.9% of games within ±150. <!-- unverified: recorded harness run, commit not recorded -->
- The single-game FIDE performance rating (±800 table) scored MAE ≈ 786–791 on the four reference games — it is designed for multi-game averaging and is too noisy for one game. <!-- unverified: recorded harness run, commit not recorded -->

**Beta goal:** rating estimates within ±250 of the reference estimate. **Status: not met by any recorded harness run.** Also note that chess.com's displayed game rating is anchored to the player's actual rating, which makes "match chess.com" a circular target — it is explicitly not used as ground truth. Until the goal is met, treat every rating number in the UI as experimental. <!-- unverified: beta target, not a measurement -->

## 2. Phase grades — no model exists yet

The review summary renders an Opening / Tactics / Strategy / Endgame grade table, but the review pipeline currently produces **no phase data**, so every cell shows "—" with the tooltip "Phase grades are unavailable — no phase model exists yet". **Status: placeholder UI only; not validated, because there is nothing to validate yet.** (The `apps/api/src/rating-phase.js` module is a research helper for the rating pilot — it detects quiet, low-tension stretches of games; it does not power these grades.)

## 3. Accuracy will not match chess.com

Accuracy uses the Lichess-published model, reimplemented independently from its public documentation (`packages/chess-core/src/accuracy.js`): win% from centipawns, per-move accuracy with an uncertainty bonus, sliding windows, and a volatility-weighted harmonic mean, with book moves included (the separate centipawn-loss average excludes them). chess.com's formula is proprietary and unpublished, so **any numerical agreement with chess.com's reported accuracy is coincidental and is not a target**. The code states this explicitly.

**Beta goal:** accuracy within ±5 of the reference accuracy for the same game. **Status: measured once, not met.** The recorded harness run (290 reviewed games, 196 held-out player-game scores, formula comparison against the Lichess formula and two alternatives) gave MAE 7.71 with bias −0.91 and 47.4% of games within ±5 — the best of the compared formulas, but not within the ±5 goal. <!-- unverified: single recorded harness run plus beta target, commit not recorded -->

## 4. Misclassifications per game — goal, not yet measured

Classification (book / excellent / good / inaccuracy / mistake / blunder, plus best / great / only-move callouts backed by MultiPV evidence and a deeper re-check pass) is in substantially better shape than the rating estimate, but its quality bar has **not been validated**: the representative review-set evaluation (ordinary moves, book moves, quiet inaccuracies, tactical mistakes, blunders, edge cases, measured per category against human and engine review) described in [beta-readiness-plan.md](beta-readiness-plan.md) has not been run yet.

**Beta goal:** at most 2–3 misclassifications per game against the reference review. **Status: not validated — no harness measurement exists.** Do not claim classification beta-readiness until that evaluation is recorded.

## 5. Engine reproducibility — deterministic per configuration, not across configurations

Measured on the Opera Game (33 positions, depth 18, fresh engine process per run, two
runs per configuration; script `apps/api/scripts/q2b-reproducibility.cjs`):

| Hash (MB) | Threads | identical evals run 1 vs run 2 | max \|Δcp\| | mean \|Δcp\| | ladder-band changes |
|---|---|---|---|---|---|
| 128 | 1 | 33/33 | 0 | 0.00 | 0 |
| 256 | 1 | 33/33 | 0 | 0.00 | 0 |
| 128 | 2 | 3/33 | 233 | 26.40 | 9 |
| 256 | 2 | 3/33 | 69 | 18.90 | 6 |

Against the base configuration (128 MB / 1 thread), 256 MB / 1 thread produced 26
positions with different scores (mean \|Δcp\| 17.17, 10 band changes) and 128 MB / 2
threads produced 29 (mean \|Δcp\| 23.73, 11 band changes).

So: **a fixed configuration is bit-reproducible on this engine, and nothing else is.**
Single-threaded runs at a given hash size repeat exactly; multi-threaded runs do not
repeat, and changing the hash size changes scores at the same fixed depth. Any
cross-run comparison — cached reviews, benchmarks, the depth-14/depth-22 experiment —
must hold Threads and Hash constant, and a score is only comparable to another score
recorded with the same settings. Cached engine output is therefore settings-scoped, not
portable across configuration changes.

## 6. Experimental grade thresholds (Chesssigma research)

The win%-loss bands taken from the Chesssigma research (cuts 2.25 / 5.75 / 11.75 / 23
on a 52-game sample, accuracy RMSE ≈ 5.00) are **not validated and not promoted**. <!-- unverified: recorded research pass outside this repository; not re-derived here, which is why nothing is promoted -->
The candidate ladder in `apps/api/src/win-drop-classifier.js` (5 / 10 / 15 win%-drop
points) is likewise marked experimental and is imported only by the calibration
harness. See [chessigma-research.md](chessigma-research.md) for the findings, their
provenance and why miss classification cannot be reproduced.

## Operational notes

- Without a Stockfish binary, `GET /api/health` answers 503, reviews and engine-dependent tests are unavailable (tests and `scripts/verify.mjs` skip them with a notice), and `scripts/doctor.mjs` prints the fix.
- Without an installed RatingNet model, reviews still work and the rating estimate reports its reason instead of a number.
- The Lichess-accuracy numbers above are the only held-out measurements recorded so far; they used Chess.com-sourced games compared at the formula level and did not fit any parameters.
