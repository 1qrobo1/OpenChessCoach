# Chesssigma research (external behavioral reference)

What was learned from the Chesssigma material, what it is allowed to influence, and
what remains unvalidated. The purpose of this note is to keep the findings without
letting them turn into production thresholds.

## Status of the source

Chesssigma (`chessitup.com` / `chessigma.com`) is a **proprietary, closed product**.
No source is available and none was obtained or decompiled. It is a **behavioral
reference only**: its published benchmark material was used as a labeled sample of
moves a strong review calls brilliant, and its reported win%-loss bands were compared
with OCC's experimental ladder. It is **not** a cloneable code baseline and no code,
weights, or assets from it exist in this repository.

The approved code and architecture references remain **Chesskit** and **WintrChess**
(both GPL-3.0, cloned read-only into the gitignored `references/` directory; see
[reference-comparison.md](reference-comparison.md)). No GPL code was copied.

## Recorded findings

These figures come from the research pass that preceded this repository work. They are
recorded here so the conclusions survive; they were **not re-derived in this
repository**, and the labels and cuts remain experimental.

| Finding | Value |
|---|---|
| Games in the research sample | 52 |
| Original moves | 3,363 |
| Usable moves after mate filtering | 3,101 |
| Win-loss classification cuts | 2.25, 5.75, 11.75, 23 |
| Accuracy approximation error (RMSE) | ≈ 5.00 |<!-- unverified: recorded research pass outside this repository; not re-derived here -->
| Brilliant classification | context-dependent; not a fixed score bar |
| Miss classification | **insufficient observations** to reconstruct |

Two consequences that matter:

1. **Magnitude is small.** 52 games is not enough to fit or validate a four-band
   ladder. The cuts above are the best fit to that sample, not a measured constant.
2. **Miss detection cannot be reproduced** from the sample at all. Any claim that OCC
   matches the reference's miss classification is unsupported.

### Dataset size note

The published benchmark endpoint now serves **100 entries** (the Lane A depth-22
experiment reads that file). The 52-game research sample therefore describes the
earlier reading of the material, not the current file. The two must not be quoted as
the same corpus.

## Comparison with OCC's experimental ladder

OCC's own candidate thresholds live in `apps/api/src/win-drop-classifier.js` and are
marked EXPERIMENTAL there: win%-drop cuts of **5 / 10 / 15** points on the 0–100
scale, with separate mate-rule bands. The research cuts (2.25 / 5.75 / 11.75 / 23) are
in the same units but come from a different sample, a different reference, and a
different fitting method.

The earlier comparison noted that the reference's frequently quoted **3 / 5 / 9 / 22**
bands sit near the research cuts. That is a correspondence, not a validation: the
samples differ, the reference's formula is unpublished, and no held-out evaluation was
run against either ladder.

**Decision: no research threshold is promoted to production.** The classifier stays
experimental and is not imported by the review pipeline or the web app. Promoting a
ladder requires a held-out evaluation with recorded results (see
[known-limitations.md](known-limitations.md) §4).

## Reproduction

The research artifacts are not part of this repository, and the labeled benchmark
dataset is a private fixture. What *is* reproducible here is the lane that used the
dataset: `apps/api/scripts/brilliant-depth22.cjs` plus its audit library, described in
`chessigma-analysis/README.md`. Those scripts only read the `pgn` and `ply` fields and
print counts and SAN tokens — never headers, comments, usernames or FEN strings.
