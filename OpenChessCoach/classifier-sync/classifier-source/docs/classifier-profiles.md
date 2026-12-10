# Classifier profiles

`packages/chess-core/src/profiles.js` adds two named configurations of the candidate-G error ladder, and `classifyMove` accepts an optional sixth `profile` argument. Without that argument the existing centipawn-loss classifier runs exactly as before; the profile path is opt-in.

```js
const { classifyMove, CLASSIFICATION_PROFILES } = require('@openchesscoach/core');

classifyMove(record, index, records, before, after);                       // unchanged default
classifyMove(record, index, records, before, after, 'chesscom');           // profile path
classifyMove(record, index, records, before, after, CLASSIFICATION_PROFILES.chessigma);
// Excellent is opt-in; pass a config with enabled: true to turn the split on.
classifyMove(record, index, records, before, after, {
  ...CLASSIFICATION_PROFILES.chesscom,
  excellent: { enabled: true, expectedPointsLoss: 0.045 }
});
```

The profile path keeps the existing Brilliant rule (top-1, winning after the move, material given up through the opponent's best reply) and returns the same shape as `classifyMove`, plus a `profile` field. It changes the error ladder, book gate and (for `chesscom`) the Great rule:

- Book: `ply <= maxPly` (1-indexed) and `centipawnLoss <= maxCentipawnLoss`. This is the fitted rule, not the SAN-theory book used by the default classifier.
- Ladder: `winDrop >= blunder | mistake | inaccuracy` in win-percentage points; otherwise `best` when the played move is the engine top-1, else `good`.
- Brilliant applies only to `best`/`good`/`great`; an error label is never overridden. This is the round-4 candidate-G ordering, not the default classifier's precedence.
- The `chesscom` profile also opts into a Great rule. The Excellent/Good split is configured in both profiles but ships disabled (`excellent.enabled: false`); round 7 showed it does not transfer, so the default profile path still labels every non-error move `good`.

## Profiles

### `chesscom`

| field | value |
|---|---|
| edges (win% drop) | inaccuracy 4, mistake 6, blunder 14 |
| book | ply 10, centipawn loss 20 |
| great | top move, no mate, no free capture, and second-line expected-point loss >= 0.10 or only-good-move win% gap > 10 |
| excellent | `{ enabled: false, expectedPointsLoss: 0.045 }`; when enabled, a non-error move below 0.045 expected-point loss becomes Excellent, otherwise it stays Good |
| targets | Chess.com Game Review badge *volume* at the account's rating band |

Fitted on 14 locked games out of a 20-game corpus, evaluated once on the other 6. On the fit games the profile produces 24.47 errors per 100 positions against the page's 23.92 (+0.55 pp); on the held-out games 16.35 against 15.74 (+0.61 pp), rank correlation 0.77 player / 0.90 opponent. The page's own labels come from a 22-screenshot hand transcription (20 unique games, all 10-minute).

This profile is a reporting match, not a claim of move-level correctness. It costs agreement with the Chessigma snapshot: on that held-out split macro-F1 falls from 0.3418 to 0.2070 and the error rate rises from 15.13% to 24.89% against a 17.41% target.

### `chessigma`

| field | value |
|---|---|
| edges (win% drop) | inaccuracy 7, mistake 15, blunder 31 |
| book | ply 10, centipawn loss 20 |
| excellent | `{ enabled: false, expectedPointsLoss: 0.045 }` (available but off; no Great) |
| targets | the frozen round-3 classifier, measured against Chessigma majority labels |

Frozen configuration, unchanged from `round3/g-results.json`. Evidence base: 1,535 games / 97,812 groups in the snapshot. On the 19,532-ply dev-validation split it flags 14.81 errors per 100 against a 16.80% target with macro-F1 0.3439; on the 20,306-ply held-out split 15.13 against 17.41% with macro-F1 0.3418.

## How the edges were chosen

- The split was locked before fitting: seed 20261114, exhaustive over six-game held-out subsets ranked by colour balance and mean rating, 14 fit / 6 held-out, `split.json` sha256 `22156938…`. Held-out games were scored only after the edges were fixed.
- Grid search over 756 edge triples on the 14 fit games, matching the page's combined inaccuracy+mistake+miss+blunder share first, then per-class shares. Only edges moved; book, top-move and Brilliant rules were held fixed.
- The fit surface is flat: 99 of 756 settings land within 1.0 pp of the page's total, with per-class absolute error ranging 2.79–21.45 pp. The chosen triple minimises the per-class term inside that band. Leave-one-game-out refits picked the same triple in 12 of 14 folds; the other two moved one step (4/8/18, 4/8/20).

## Limits

- **Rating band.** The corpus sits around 1200 (player 1139–1221; opponents mostly 1100–1300 with two outliers). Nothing here supports other bands or fast time controls.
- **Sample size and clustering.** 20 games, 1,472 mover positions, positions clustered by game. Per-class intervals are wide; per-game shares can swing ±10 pp on one long game. Accuracy and page counts are hand-transcribed, and the page truncates opponent columns by roughly 2–3%.
- **Flat surface.** The corpus pins the total error volume much better than it separates inaccuracy, mistake and blunder. `4/8/18` is an equally defensible fit; the difference between candidate sets does not exceed the Wilson intervals on the held-out games.
- **No Miss.** The profile vocabulary is `brilliant, great, excellent, book, best, good, inaccuracy, mistake, blunder`; neither reference project emits a Miss class. A Miss rule was specified and counted (26 positions in 1,472, all already blunders) but not applied.
- **Great is reference-derived and unfitted.** It is enabled for `chesscom` and absent from `chessigma`. It runs high against the page: all-20 Great is 4.59 vs 3.38 per 100 player positions and 2.46 vs 1.68 opponent, about 1.36x and 1.46x (the 1.3–1.8x range). Held-out was 3.77/3.11 against 2.40/1.40. The threshold was not fitted to the corpus.
- **The Excellent split failed out of sample and is off by default.** With the reference 0.045 expected-point band, held-out Excellent was 39.04/43.25 against the page's 31.16/30.42, and Good 3.08/3.46 against 7.53/9.79. The 4 pp inaccuracy edge already absorbs most of the band that the reference threshold would call Excellent, so what remains collapses into Excellent. The code path is retained behind `excellent.enabled`, which is false in both named profiles; with it off the held-out error rates are the round-4 figures (16.35 overall, 13.36 player on the FEN-less fixture). All-20 with the split on was Excellent 32.30/33.74 vs 25.27/26.26. `chessigma` remains at 3,072/20,306 errors (15.13%).
- **Mate guard is profile-only.** Stored evals can report a delivered mate as `rawCp 0`; the profile path recovers the mate score from the FEN, while the default path stays frozen. Ten corpus mate plies carried the zero score and were errors before the guard.
- **Book is the weakest row.** A round-5 refit (ply 6, centipawn loss 25) matched the fit games and undershot the held-out games (4.65 vs 7.79 book per 100), while the frozen 10/20 rule held out closer (7.06 vs 7.79). Book share depends on the openings in the sample, so the fit is not transferable.
- **Not move-level truth.** The corpus stores per-game class counts, not classified move lists. These profiles match aggregate rates; they say nothing about whether any individual badge is on the right move.

## Brilliant caveat

The Brilliant rule was tightened in this branch to require a real minimax
sacrifice, soundness at MultiPV, pre-move context, non-obviousness and a
per-game cap; the profile path uses the same helpers. On the Chessigma snapshot
the old rule recovered about 18–20% of Brilliant targets with roughly 5.5–6.2
false badges per 1,000 non-target plies; those numbers predate the tightening
and were not recalibrated. On the Chess.com corpus the old share was
statistically indistinguishable from the page (1.22 vs 1.35 per 100 player
positions; 0.82 vs 0.14 opponent), with per-game rank correlation near zero
(0.10 / −0.13). The new rule removes clear recaptures and already-won
positions, so its volume is lower; no fresh Chess.com reference comparison has
been run. Long-term and positional sacrifices with no capture exchange on the
target square remain undetected.

WintrChess labels 7.Rb1 Brilliant from the `$3` PGN annotation, not from an
engine search. OCC does not; at depths 14 and 18 live Stockfish gives +206/+202
and +226/+230, and the narrow early-rook stability band makes the move
only-move at both depths. The two detectors are separate.

## Evidence provenance

| artifact | source |
|---|---|
| `test/fixtures/profiles/compat-groups.jsonl.gz` | 24-game Phase 6A compatibility sample, 780 groups, labelled by the pristine `c274d102` classifier |
| `test/fixtures/profiles/groups5000-groups.jsonl.gz` | first 5,000 non-daily groups of the 1,535-game snapshot, same labelling |
| `test/fixtures/profiles/corpus-heldout.jsonl.gz` | 581 positions from the 6 locked held-out Chess.com games |
| `test/fixtures/profiles/chessigma-heldout.jsonl.gz` | 20,306 held-out snapshot positions, reduced to colour/ply/centipawns/top flag |

`scripts/phase6b/build-profile-fixtures.cjs` regenerates them from the frozen evidence. That script reads paths under `F:/occ-backup-20261112/` and `C:/occ-stabilization/benchmarks/` and is not part of the test run; the fixtures are checked in so the tests are self-contained. No PGN, player name or opponent name is stored: fixtures hold FENs, SAN/UCI strings and scores only.

Default behaviour is guarded by the two compatibility tests: 780 compatibility groups and 5,000 stored groups must reproduce the frozen classifier's majority label exactly, after applying the current material-Blunder rule to the stored label (a corpus Blunder with no measured material loss is a Mistake, and a corpus Miss with a material loss is no longer a Miss). Boundary-band positions (within ±0.5 pp of an edge) are deliberately not asserted to a single label in the profile tests.

## Round-7 provenance

The Great and Excellent rules are clean-room reimplementations over cached cp/PV data, declared in the header of `packages/chess-core/src/profiles.js`:

- WintrChess, commit `d145b20968955ca955cafe3fc3b51305f3bf41f9`, `shared/src/lib/reporter/classification/critical.ts` and `pointLoss.ts`, GPL-3.0: second-line expected-point-loss gate (0.10) and expected-point bands (0.0035 gradient, excellent < 0.045).
- Chesskit, commit `9622d502ab9fc84fc1486e22310a7df229a37e93`, `src/lib/engine/helpers/moveClassification.ts`, AGPL-3.0 (its package metadata says GPL-3.0-only): only-good-move win% gap (>10) and the Lichess win% logistic shared by both comparisons.

What changed: the upstream piece-safety/trapped-piece checks and the PV material replay are not included; the Great gate uses the available second line and the Excellent/Good split uses expected-point loss. Great runs only for `chesscom`; Excellent is available for either profile only when its config sets `enabled: true`, and both named profiles ship it disabled.
