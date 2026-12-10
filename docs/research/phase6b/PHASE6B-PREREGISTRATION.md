# Phase 6B Pre-Registration — Fresh-Game Test of Frozen C5

**Experiment ID:** `phase6b-c5-fresh-validation-2026-11-10`  
**Version:** 1.0 — proposed; not activated  
**Status:** planning only. No collection, label access, candidate tuning, production change, commit, push, or deployment has occurred.  
**Candidate under test:** `C5-precision-filter`  
**Comparator:** `P0-current`, unchanged production detector  
**Reference stream:** Chessigma classifications, preserved as repeated observations  
**B1:** separate positive-only benchmark; not part of the primary test

This document must be approved and hashed before the fresh primary labels are opened. Any material change creates a new pre-registration version and requires a new, untouched test set.

## 1. Question and objective

Does frozen C5 preserve its Chessigma-agreement advantage over unchanged P0 on a fresh, diverse, game-disjoint sample after the Phase 6A holdout has been retired?

The **primary optimization objective** is balanced agreement with Chessigma Brilliant classifications, measured by **group-majority F1**. Precision is a required guardrail because C5 is precision-oriented; recall is a required guardrail so that C5 cannot win by emitting almost nothing.

This is not a Chess.com-correctness study. Chessigma labels are an observational reference classification stream, not independent ground truth. No real-world precision, specificity, or false-positive rate is established by this experiment.

## 2. Frozen candidate and comparator

### P0-current

The production classifier at:

`packages/chess-core/src/index.js`

SHA-256:

`c274d1026f0852fab53f184140c2ca4d278d8b3c5884229512e68279a3a66e5d`

P0 is evaluated exactly as shipped. No threshold, precedence, feature, or production source change is permitted in Phase 6B.

### C5-precision-filter

Frozen in:

`scripts/phase6a/chessigma-optimize.mjs`

SHA-256:

`26f38c1549b03b3ced1dad9c2214e3849e40d1d203b39f64ba2a50ff55618f52`

C5 is not a production implementation. It is the candidate `C5-precision-filter` at approximately line 280. Its exact semantics:

- P3 only-move recovery applies only to non-quiet moves.
- P3 recovery requires: engine-top move, `lossCp >= 200`, `winAfter >= 0.70`, `legalMoveCount > 1`, and a complete MultiPV alternative set.
- A base production Brilliant is retained only when `lossCp >= 200`, `gapCp >= 50`, and `winAfter <= 0.85`.
- A retained Brilliant failing the filter becomes `best`; other base classes are unchanged.

Phase 6B may use this frozen evaluator unchanged or a separately hashed adapter implementing exactly this rule. No modification of the Phase 6A evaluator is permitted for the primary run. Any change to C5 is a new candidate and invalidates this pre-registration.

## 3. Design and sample

### 3.1 Sets

| Set | Games | Observations | Role |
|---|---:|---:|---|
| Pilot | 200 | 600 | Pipeline, parsing, dedup, and freeze validation only; excluded from primary inference |
| Fresh primary | 2,000 | 6,000 | One-shot P0 versus C5 comparison |
| Replication reserve | 1,000 | 3,000 | Post-decision replication only; never used to tune C5 |

The primary set must reach:

- **≥150 group-majority Brilliant positions**;
- **≥120 strict Brilliant groups**;
- **≥2,000 games** and **≥6,000 observations**.

If the first 2,000 games do not reach 150 majority positives, extend the collection to at most 3,000 games. Do not inspect C5 outcomes to decide whether to extend. If 3,000 games still do not reach 150, report the primary precision/F1 comparison as underpowered and do not lower the target.

The pilot and replication reserve must not be pooled into the primary set.

### 3.2 Sampling and diversity

The sample is selected before OCC emissions are observed and preserve natural label prevalence. The diversity quotas in `PHASE6B-READINESS-REPORT.md` are part of this pre-registration:

- five rating bands; each 15–30%, with `2000+` at least 10%;
- bullet ≥15%, blitz ≥20%, rapid ≥15%, classical ≥5%; no class >50%;
- both colors 45–55%; white wins, black wins, and draws each ≥20%, none >45%;
- no single ECO code >5%; no ECO first-letter family >12%; at least 80 ECO codes;
- no account >1% of games; at least 300 distinct accounts;
- no single source >10% where multiple sources exist; no month >25%;
- report phase and game-length coverage.

Do not select games because OCC or Chessigma found Brilliant. If any positive/negative stratification is used, preserve inclusion probabilities, report both unweighted and weighted results, and keep the primary **unweighted** result as the pre-registered endpoint.

### 3.3 Freshness

Primary games must pass:

- no exact PGN duplicate against Phase 6A or Phase 6B;
- no exact normalized move-sequence duplicate;
- no identical first-20-ply near duplicate;
- no same source game ID or same player/date/time-control/result identity duplicate;
- at least 80% of primary games with post-opening FEN4 overlap ≤30% against Phase 6A;
- no primary game with post-opening overlap >50%;
- no primary game with all-position overlap >80%.

Games outside these thresholds are retained in a documented sensitivity set but excluded from the primary comparison. The fresh set is game-disjoint and freshness-gated, **not position-disjoint**; position-cluster sensitivity is required.

## 4. Labels and repeated observations

A positive is a Chessigma `brilliant` classification for the exact game, ply, move, and side to move. Every other Chessigma classification is negative for this research. Missing or incomplete labels are not negative.

For each exact `game_id + ply + move_identity` group:

- **Strict:** all observations have the same label. Strict positive = all Brilliant.
- **Majority:** at least two observations agree with a strict majority. Majority positive = at least two Brilliant.
- **No majority:** no label has a strict majority. Excluded from majority metrics and reported separately.
- **All observations:** every observation row is reported as a diagnostic. These rows are not independent.

No OCC output may enter the label field. No repeated observation may be treated as an independent game. No third-party or OCC-derived label may fill a missing Chessigma label.

## 5. Primary endpoint

**Primary estimand:** difference in **group-majority F1** between C5 and P0:

```text
F1 = 2 * TP / (2 * TP + FP + FN)
```

Population: all primary groups with a defined majority label. Prediction positive = at least two of the three frozen candidate predictions are Brilliant. Majority-positive label = at least two Chessigma observations are Brilliant. No-majority groups are excluded from the primary denominator and their count is reported.

The comparison is C5 minus P0. Report TP, FP, FN, TN, prevalence, precision, recall, specificity, F1, and accuracy for each candidate, with exact denominators.

## 6. Secondary endpoints

These are descriptive unless a separate multiplicity plan is approved:

- strict-group F1, precision, recall, specificity, accuracy;
- majority precision, recall, specificity, accuracy;
- all-observation confusion matrix and metrics (diagnostic only);
- prevalence and label distribution;
- rating, time-control, color, outcome, ECO, phase, and move-type segments;
- strict/majority agreement stability across repeated observations;
- B1 target hits and emissions, reported separately.

B1 is **not** pooled with Phase 6B and is **not** a source of primary labels.

## 7. Uncertainty and analysis

- 95% confidence intervals using a **game-cluster bootstrap** with 1,000 deterministic draws for F1, precision, recall, specificity, and accuracy.
- 95% Wilson intervals for single-proportion descriptive rates.
- A second **position-cluster bootstrap** for the primary F1 difference, because openings and transpositions connect games.
- Report exact counts and intervals, not only percentages.
- Report the achieved sample, number of positive groups, missing labels, excluded games, and overlap tiers.
- The primary comparison is one-shot. No optional stopping, repeated looks, or post-hoc threshold changes.
- No p-value is required for the decision; the pre-registered interval and effect-size gate control the decision.

## 8. Decision rules

C5 is considered to have passed the fresh primary test only if **all** of the following hold:

1. Majority-group F1 difference C5 − P0 is at least **5 percentage points**.
2. The lower bound of the 95% game-cluster bootstrap interval for that difference is **greater than 0**.
3. C5 majority precision is at least **10%** absolute and at least **5 percentage points** above P0.
4. C5 majority recall is at least **8%** absolute and not below P0.
5. C5 strict-group F1 is greater than P0.
6. The primary sample reaches **≥150 majority-positive groups** after any approved extension.
7. Freshness, provenance, and label gates pass; the candidate and dataset hashes match the freeze.

C5 is **not promotion-eligible** if any of the following occur:

- the F1 lower bound includes or falls below zero;
- the F1 point difference is below 5 percentage points;
- majority precision is below 10% or not at least 5 points above P0;
- majority recall is below 8% or below P0;
- strict F1 is not above P0;
- fewer than 150 majority positives remain after the approved extension;
- the overlap/freshness gates fail without an approved remedy;
- labels are missing, mixed without a declared revision rule, or contaminated by OCC predictions;
- the candidate, classifier, dataset, or test hash changes after the test opens;
- B1 target hits are below **15/100** on the fixed B1 benchmark.

### Current B1 status

Frozen C5 currently scores **11/100** B1 target hits, versus P3’s **20/100** and P0’s **10/100**. Under the proposed B1 guardrail, **C5 is already not promotion-eligible**. The fresh test may still be run to measure whether its Chessigma advantage generalizes, but a fresh F1 win cannot by itself overcome the B1 regression. Addressing B1 requires a new candidate and a new untouched test; it cannot be done by retuning C5 on the primary test.

## 9. Rejection, parking, and promotion

- **Reject** C5 for Phase 6B if the primary decision rules fail, the B1 guardrail fails, or evidence integrity fails.
- **Park** C5 if the result is directionally positive but underpowered or overlap-limited; do not silently promote it.
- **Promote only** after a separate approval gate, independent code review, rollback plan, monitoring, and — for a production claim — independent labels rather than Chessigma agreement alone.
- No production classifier, recovery task, B1 file, Phase 6A file, or deployment is changed by this pre-registration.

## 10. Access and approval

Before primary labels are opened, all of the following must be recorded:

- signed research-owner approval of this pre-registration;
- source/terms and privacy approval;
- G1/G2/G3 collection and Chessigma-label approvals;
- G4 sealed-dataset approval with physical/reflink/WORM storage and all-file hashes;
- candidate freeze hashes from `PHASE6B-EVIDENCE-FREEZE.json`;
- named evaluation owner, independent reviewer, and separate production approver;
- stop conditions and incident contact.

The old Phase 6A holdout is not part of Phase 6B. It is historical evidence only and is retired from selection.

## 11. Reporting

The final report must include:

- dataset, split, candidate, classifier, and command hashes;
- achieved game/observation/positive counts;
- all exclusions and overlap tiers;
- primary and secondary confusion matrices;
- 95% intervals and exact denominators;
- repeated-observation and no-majority counts;
- B1 result separately;
- a statement of what is not estimable;
- an explicit recommendation: pass, park, or reject, with no automatic production change.
