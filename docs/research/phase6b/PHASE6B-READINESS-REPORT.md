# Phase 6B — Fresh-Game Validation and Detector Research Readiness

**Date:** 2026-11-10  
**Repository:** `C:\occ-stabilization`  
**Status:** planning and readiness only — **no collection started**  
**Production detector:** unchanged  
**Phase 6A recovery task:** not inspected, resumed, or modified for this plan  
**B1 benchmark:** read-only and separate

## 1. Decision summary

Phase 6A established that C5 is the best precision-oriented research candidate on the existing snapshot. It is not production-ready:

- C5 full-snapshot group-majority F1: **15.64%**.
- C5 held-out group-majority F1: **16.44%**.
- C5 B1 target hits: **11/100**, versus P3’s **20/100**.
- The Phase 6A held-out split has **10,941 / 89,013 (12.29%)** held-out rows sharing a development FEN4 and is no longer an untouched confirmation set.

Phase 6B should test whether C5 generalizes to **fresh games**, using Chessigma classifications as the reference classification stream. It should not continue threshold tuning against Phase 6A.

A meaningful independent test is feasible **for Chessigma agreement** if the protocol below is approved and the fresh sample meets its diversity, label, and overlap gates. It is not a test of Chess.com correctness, and it cannot establish real-world precision or false-positive rate without independent confirmed labels.

## 2. Frozen historical evidence

The complete hash record is in `PHASE6B-EVIDENCE-FREEZE.json`. The freeze is read-only; no listed artifact was edited.

| Artifact | SHA-256 | Role |
|---|---|---|
| P0 classifier: `packages/chess-core/src/index.js` | `c274d1026f0852fab53f184140c2ca4d278d8b3c5884229512e68279a3a66e5d` | Production detector comparison |
| C5 implementation: `scripts/phase6a/chessigma-optimize.mjs` | `26f38c1549b03b3ced1dad9c2214e3849e40d1d203b39f64ba2a50ff55618f52` | Frozen research candidate |
| Phase 6A snapshot manifest | `b6c7481d2eead3b6ecdf04bcdd56874b21aea192ca7d0a1092b7db4b9571b1d2` | Snapshot identity |
| Phase 6A snapshot run record | `cdecdf15ca8ae742706aada6b20e4ef259f127dca4f469e64808ea6296935095` | Run provenance |
| Phase 6A source-hash index | `86e03a5d5b850f4ee8dd754ee7daeaee1301fb5c97387deaad9a8c6eee48f934` | Per-file provenance |
| Phase 6A Chessigma output checksum manifest | `e5b4684ac9b601ae4e156329182d85e58196799219a821cce3a961734675852b` | Prior evaluation outputs |
| Phase 6A Chessigma report | `1c2125deebdfad1a99b124322e18876ab9aadac72068307130f2d730cc6d39e5` | Historical report |
| B1 dataset and companion | `1fa9f85e0037f0e402539689a6f4aaab9d23c37c488b61c97dedcbda9d486731` | Fixed positive-only benchmark |
| B1 cache | `ec44457f93f48dc148ffc39270f275deafd43ce53ffd5913d73d4a9327242787` | Read-only B1 observations |
| B1 baseline results | `3c9d669fae8514c74a1f4340ddc3ea8d02c9fe3239b7fa0b4dc74279db5f1ee4` | Historical B1 result |
| B1 labels | `392de5bd37992c8ffd50966ef35296febb3d37bcae3e25e7fa4eb3d7b8ce198d` | Fixed labels |
| B1 observations | `33db230a3697f7e940a9d03005bc0ad0d104c7f5fb0bb5b815c4c5c8026977f9` | Fixed observations |

**C5 is not a standalone production implementation.** It exists as candidate `C5-precision-filter` in the frozen evaluator at lines around 280. Its exact rule is:

- P3 only-move recovery applies only to non-quiet moves.
- A base production Brilliant is retained only when `lossCp >= 200`, `gapCp >= 50`, and `winAfter <= 0.85`.
- A retained Brilliant that fails becomes `best`; other base classes are unchanged.
- P3 uses top-move, `lossCp >= 200`, `winAfter >= 0.70`, `legalMoveCount > 1`, and a complete MultiPV alternative set.

Phase 6B must either use this frozen evaluator unchanged or create a new, separately hashed adapter that implements this exact specification. It must not modify the Phase 6A evaluator or production classifier.

### Historical-holdout ruling

The Phase 6A development and held-out results remain historical evidence only. The old holdout is **retired from selection**. No Phase 6B threshold, candidate, or stopping decision may use it. It can be cited descriptively, but it is not a confirmation set.

## 3. Fresh dataset design

### 3.1 Source and access

The intended source is fresh, authorized or consented standard-chess games that already have complete Chessigma reference observations. The collection must use a documented access path and must not:

- assume Chess.com labels or premium access;
- bypass authentication, access controls, CAPTCHAs, rate limits, or terms;
- scrape a UI or use an undocumented classification endpoint;
- reuse Phase 6A games or resume its recovery task.

If Chessigma observations cannot be obtained lawfully and reliably, collection stops. A source without complete reference observations is not a Phase 6B dataset.

### 3.2 Sample structure

| Set | Games | Observations | Use |
|---|---:|---:|---|
| Pipeline pilot | 200 | 600 | Access, parsing, deduplication, freeze procedure; excluded from primary inference |
| Fresh primary validation | 2,000 | 6,000 | One-shot C5 versus P0 test; labels sealed until candidate output is frozen |
| Replication reserve | 1,000 | 3,000 | Post-decision replication; never used to retune C5 |
| Extension if positives are sparse | up to 3,000 total primary | up to 9,000 | Stop only after the primary minimum is met |

The primary set must contain:

- at least **150 group-majority Brilliant positions**;
- at least **120 strict Brilliant groups** (all three observations Brilliant);
- at least **2,000 games** and **6,000 observations**.

If the first 2,000 games do not reach 150 majority positives, extend the collection up to 3,000 games. If 3,000 games still do not reach 150, report the study as underpowered for the primary precision/F1 comparison; do not lower the target after seeing outcomes.

The pilot is not part of the primary test. It may be used to validate parsing, provenance, deduplication, and freeze mechanics. It must not be used to change C5.

### 3.3 Diversity requirements

The sample must be selected before OCC predictions are observed. If any quota cannot be met, record the shortfall; do not manufacture a claim of representativeness.

| Dimension | Target |
|---|---|
| Rating | `<800`, `800–1199`, `1200–1599`, `1600–1999`, `2000+`; each 15–30% except `2000+` at least 10% |
| Time control | bullet ≥15%, blitz ≥20%, rapid ≥15%, classical ≥5%; no single class >50% |
| Color | white and black each 45–55% of game sides |
| Outcomes | white wins, black wins, draws each ≥20%; no outcome >45% |
| Opening | no single ECO code >5%; no ECO first-letter family >12%; at least 80 distinct ECO codes |
| Players | no account >1% of games (20 of 2,000); at least 300 distinct accounts; no player pair >0.5% |
| Source/time | no single collection source >10% where multiple sources exist; no single month >25% |
| Phase | report opening, middlegame, and endgame coverage; target at least 20% of games with a meaningful endgame |

Do not select games because OCC or Chessigma found Brilliant. Preserve natural label prevalence and report it. If a stratified positive/negative sample is used, retain inclusion probabilities and report both weighted and unweighted results; never let OCC predictions influence selection.

### 3.4 Labels and repeated observations

A **positive** is a Chessigma Brilliant classification for the exact game, ply, move, and side to move. Every other Chessigma classification is a **negative** for this research; an unlabeled row is missing, not negative.

Preserve all repeated observations:

- one record per observation file;
- group by exact `game_id + ply + move_identity`;
- strict label = all observations agree; strict positive = all Brilliant;
- majority label = at least two agree with a strict majority; majority positive = at least two Brilliant;
- no-majority groups are reported and excluded only from majority metrics;
- all-observation results are diagnostic and are never treated as independent games.

No OCC prediction may be written into a label field. Chessigma labels and OCC outputs remain separate tables.

### 3.5 Provenance required for every observation

At minimum:

```text
dataset_id
game_id
source_platform
source_url_or_archive_reference
consent_or_public_access_basis
pgn_sha256
white_username_hash / black_username_hash
white_rating / black_rating
time_class / time_control / rated
game_date / result / termination
opening_eco / opening_name
observation_id
observation_number
review_id
review_timestamp
label_source: chessigma
chessigma_label
raw_label_record_sha256
move_uci / move_san / fen_before / fen_after
side_to_move
split
duplicate_cluster_id
sampling_weight
collection_software_version
```

Keep source registration, label records, and raw response hashes even when a game is later excluded. Exclusion must be explainable.

## 4. Deduplication and position-overlap requirements

### 4.1 Game-level deduplication

Run these checks before labels are used:

1. **Exact PGN duplicate:** SHA-256 of canonical PGN. Reject duplicates against Phase 6A and within Phase 6B.
2. **Normalized game duplicate:** canonical SAN/UCI sequence after header normalization. Reject exact move-sequence duplicates.
3. **Near-duplicate game:** identical first 20 plies, or a normalized move-sequence similarity that flags the same game. Reject from primary; retain in a quarantine manifest.
4. **Identity duplicate:** same source game ID, or same player pair + date + time control + result + round. Reject.
5. **Source duplicate:** same retrieval record or same game URL presented under two IDs. Keep one, record both.

### 4.2 Position overlap

Compute FEN4 (board, side to move, castling rights, en passant) for every group and every ply.

Report at least:

- all-position overlap with Phase 6A;
- post-opening overlap (plies after the first 20);
- cross-game overlap inside Phase 6B;
- duplicate-position cluster sizes.

Primary freshness target:

- No primary game may be an exact/near duplicate.
- At least **80%** of primary games should have **post-opening FEN4 overlap ≤30%** with Phase 6A.
- Games with post-opening overlap **>50%** are excluded from the primary analysis; retain them in a documented sensitivity set.
- Games with all-position overlap **>80%** are excluded from primary and from the primary sensitivity set; report their count.

Do not exclude a game merely because it shares a common opening position. That would remove most chess games and create a selection artifact. The primary correction is game-level novelty plus a post-opening overlap gate, not a false claim of position independence.

Because exact transpositions are unavoidable, the primary analysis must also use **position-cluster bootstrap** in addition to game-cluster bootstrap. The report must state that the fresh set is game-disjoint and freshness-gated, not position-disjoint.

### 4.3 Internal duplicate handling

Repeated positions inside Phase 6B are natural, especially openings. Do not delete them. Cluster by normalized FEN4 + move for inference, preserve every repeated observation, and report cluster sizes. Near-identical games are rejected only by the game-level rules above.

## 5. Collection and freeze pipeline

The future approved process is:

1. **Approve G1/G2/G3** (source, access, collection) before any retrieval.
2. Record the sampling frame, random seed, quotas, source versions, and exclusion rules.
3. Collect the 200-game pilot and validate:
   - PGN parsing and move identity;
   - three observations per game;
   - label coverage and provenance;
   - exact/near-duplicate and position-overlap tooling;
   - no writes to Phase 6A or production.
4. Collect the fresh primary set into a new run ID. Never append to Phase 6A.
5. Hash every source file, label record, observation, exclusion, and index file.
6. Store the primary set in a **sealed physical or reflink/WORM copy**, not hardlink-only. Verify all-file hashes.
7. Freeze the candidate source and C5 specification before opening primary labels.
8. Run P0 and frozen C5 once on the primary set. Do not tune after seeing the result.
9. Produce the report and submit to the approval gate. A failed/rejected result is retained, not deleted.
10. If a new candidate is proposed, use a separate fresh development set and a new untouched test set; never reuse the primary test.

Stop conditions:

- source access or terms unclear;
- any authentication/CAPTCHA/rate-limit bypass would be required;
- missing or incomplete labels;
- any frozen hash changes;
- duplicate or overlap gate fails without an approved remedy;
- Phase 6A recovery or collection is not quiescent;
- a candidate changes after test labels are opened;
- label revisions are mixed without a predeclared rule.

## 6. Safe automated research loop

The future loop must separate **evidence collection**, **candidate development**, and **confirmation**:

```text
approved fresh source
  -> immutable snapshot
  -> label/provenance validation
  -> dedup + overlap gate
  -> sealed primary test
  -> frozen P0/C5 outputs
  -> one primary comparison
  -> report / approval
```

For later candidate work:

```text
fresh development batch (approved, separate)
  -> recurring disagreement analysis
  -> candidate proposal
  -> isolated implementation + hash
  -> development evaluation
  -> B1 regression
  -> new untouched validation set
  -> human approval
```

Hard rules:

- **No self-labeling.** Only the reference classification stream supplies labels. OCC predictions, confidence, or disagreement patterns are never labels.
- **No test-set iteration.** The primary test is evaluated once for the frozen candidate. A changed rule requires a new candidate ID and a new test set.
- **No silent promotion.** A candidate cannot modify production or open a deployment gate automatically.
- **No hidden reuse.** Old Phase 6A rows, B1 rows, pilot rows, and replication rows cannot be pooled into the primary test.
- **No unbounded search.** Candidate proposals are limited to a predeclared family or a small, documented set; every proposal is hashed and recorded.
- **Human approval** is required before collection, label access, test opening, and production promotion.
- **Every run is auditable:** dataset hash, split hash, candidate hash, commands, operator, timestamp, exclusions, and access events.

## 7. Prerequisites and approval to begin collection

Collection may begin only after all of the following are recorded and approved:

1. **Research-owner approval** of this Phase 6B protocol and the attached pre-registration.
2. **Source/terms approval** for the specific fresh game source and retrieval mechanism, with no assumption of premium access and no bypass of controls.
3. **Data-steward/privacy review** covering usernames, ratings, URLs, retention, pseudonymization, and access.
4. **G1 public-game ingestion approval**, naming the sampling frame, maximum 2,000/3,000 games, quotas, and stop conditions.
5. **G2 Chessigma-label access approval**, naming the exact observation source and label revision rule.
6. **G3 collection approval**, explicitly confirming that Phase 6A recovery is not resumed or altered.
7. **G4 sealed-dataset approval**, with physical/reflink/WORM storage and all-file hashing.
8. **Candidate freeze** of P0 and C5 with the hashes in `PHASE6B-EVIDENCE-FREEZE.json`.
9. **Pre-registration signature** before primary labels are opened.
10. **Evaluation owner and independent reviewer named**, with a separate production-promotion approver.
11. **Rollback and monitoring plan** for any later promotion; no promotion is authorized by this document.

The approval must name the dataset, scope, retention, and stop conditions. A script existing is not approval, and a gate does not open implicitly.

## 8. Recommendation

**Proceed to an approval-gated fresh collection, but do not promote C5.**

A fresh 2,000-game set with at least 150 majority Brilliant groups, diverse ratings/time controls/openings/colors/outcomes, complete Chessigma observations, and the overlap gates above can provide a meaningful independent test of whether C5’s Chessigma agreement generalizes beyond Phase 6A.

It will not establish Chess.com correctness or real-world precision/FPR, and current C5 evidence already fails a proposed B1 promotion guardrail (11/100 target hits versus P3’s 20/100). The fresh test should therefore answer a narrow question: **does C5 still improve Chessigma agreement under a genuinely fresh, pre-registered sample?** If it does not, C5 is rejected or parked. If it does, B1 and independent-label gates still remain open.

## 9. Package contents

- `PHASE6B-PREREGISTRATION.md` — proposed frozen endpoints, metrics, sample sizes, and decision rules.
- `PHASE6B-CANDIDATE-FREEZE-AND-PROMOTION.md` — candidate lifecycle, seal, and promotion policy.
- `PHASE6B-EVIDENCE-FREEZE.json` — machine-readable historical hashes.
- This report — collection, diversity, deduplication, overlap, safe-loop, and approval requirements.
