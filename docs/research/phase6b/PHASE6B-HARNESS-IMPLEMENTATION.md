# Phase 6B — Collection, Adapter, and Validation Harness

**Status:** implemented; dry-run only; no collection started  
**Harness version:** 1.1.0  
**Harness:** `scripts/phase6b/harness.mjs`  
**Phase 6A index:** `scripts/phase6b/phase6a-index.mjs`  
**Phase 6A adapter:** `scripts/phase6b/phase6a-adapter.mjs`  
**Executable candidate identity:** `scripts/phase6b/candidate-identity.mjs`  
**Synthetic fixture:** `scripts/phase6b/synthetic-fixture.mjs`  
**Tests:** `scripts/phase6b.test.mjs` (21), `scripts/phase6b-adapter.test.mjs` (10)  
**Default split:** 200 pilot / 100 development / 2,000 primary / 1,000 replication  
**Production classifier:** unchanged  
**Phase 6A / B1 / frozen evidence:** read-only

## 1. Implemented capabilities

The harness is an executable, dry-run-only gate around Phase 6B. It now:

1. Verifies frozen P0, C5, Phase 6A, and B1 hashes, including a pinned hash for the freeze document itself.
2. Builds an immutable candidate registry.
3. Verifies **executable candidate identity**:
   - P0 resolution must match the frozen production source;
   - C5’s definition and `candidateType` function are extracted from the frozen Phase 6A source and executed in an isolated VM;
   - real evaluation refuses registry-only identity.
4. Validates dataset identity, PGN replay, provenance, labels, three observations, and per-observation engine evidence.
5. Recomputes group predictions as at least two of three Brilliant candidate predictions, matching the preregistration.
6. Detects exact/near duplicates and Phase 6A position overlap.
7. Enforces the exact pilot size of 200 and replication size of 1,000.
8. Enforces primary minimum 2,000 and maximum 3,000, plus positive-count and observation minima.
9. Seals the primary set before evaluation and requires a matching hash.
10. Runs P0 and frozen C5 once.
11. Reports game-cluster and position-cluster bootstraps, Wilson intervals, all-observation diagnostics, and segment analyses.
12. Keeps B1 separate and applies the proposed 15/100 guardrail.
13. Refuses collection without G1/G2/G3, and evaluation without G4 and executable identity.
14. Refuses scientific validation and sealing of historical compatibility data by default; `allowCompatibility` is a structural-only test hook and cannot seal or evaluate.
15. Fails closed on undefined F1 and missing predictions instead of counting them as negatives; unmatched observations are excluded and reported.
16. Measures color diversity from the actual valid player sides rather than hard-coding 50/50.

It never starts a collector, schedules recovery, invokes an engine, writes a dataset, or changes production.

## 2. Commands

```bash
node scripts/phase6b/harness.mjs verify-evidence
node scripts/phase6b/phase6a-index.mjs
node scripts/phase6b/candidate-identity.mjs
node scripts/phase6b/phase6a-adapter.mjs --scan-only --report PATH
node scripts/phase6b/phase6a-adapter.mjs --out PATH --report PATH --sample 24
node scripts/phase6b/harness.mjs validate --dataset PATH --phase6a-index PATH --report PATH
node scripts/phase6b/harness.mjs validate --dataset PATH --seal --evaluate --approvals PATH --report PATH
node scripts/phase6b/harness.mjs collect --dry-run [--approvals PATH]
node --test scripts/phase6b.test.mjs
node --test scripts/phase6b-adapter.test.mjs
```

`collect` requires `--dry-run` and always returns `started:false`, `collectorLaunched:false`.

## 3. Dataset contract

The full contract is in `PHASE6B-DATASET-ADAPTER.md`.

Every game carries:

- `gameId`, `sourceGameId`, `sourcePlatform`, `sourceUrl`, `accessBasis`
- exact `pgn`
- hashed player identifiers, ratings, time class/control, rated flag, date, result, termination, ECO
- three Chessigma observations with distinct `observationId`, `observationNumber`, `reviewId`, and timestamp
- label fields for every ply, including raw label hash
- per-observation `engine`, or a game-level fallback
- optional adaptation provenance and eligibility flags

A real source must set `synthetic:false`, `phase6bEligible:true`, `scientificUse:true`, and `source.fresh:true`, with `source.compatibilityOnly` absent or false. The Phase 6A adapter deliberately sets all of these to false/true as appropriate. `validateDataset` rejects a compatibility dataset unless a caller explicitly requests `allowCompatibility:true` for structural inspection; sealing and evaluation still refuse that report.

## 4. Adapter

`scripts/phase6b/phase6a-adapter.mjs` is a deterministic read-only producer. It:

- selects only complete three-observation games;
- excludes `daily` games rather than relabelling them;
- preserves all three identities and conflicting labels;
- maps each observation’s own engine values;
- validates every PGN/ply/move/side/capture/check/castle/promotion alignment;
- writes explicit compatibility-only metadata;
- supports a full read-only scan and a bounded compatibility sample.

Full scan result:

```text
1,535 games
4,605 observations
293,436 rows
97,812 groups
30,069 label conflicts
1,851 no-majority groups
```

Stored compatibility sample:

```text
24 games, 72 observations, 780 groups
4 pilot / 2 development / 6 primary / 12 replication
140 conflicting-label groups; 0 no-majority groups
0 validation errors; 0 warnings under the explicit compatibility profile
```

The 9 `daily` games are reported as excluded; 1,526 complete games satisfy the four-class contract.

## 5. Secondary analysis definitions

- **Game-cluster bootstrap:** resamples games with replacement; primary uncertainty gate.
- **Position-cluster bootstrap:** resamples exact FEN4 position clusters; secondary because openings and transpositions connect games.
- **Wilson intervals:** single-proportion descriptive intervals for precision, recall, specificity, accuracy, and prevalence. Invalid counts are refused; F1 is not a single proportion and is left undefined when its denominator is zero.
- **Bootstraps:** undefined F1 draws are counted and excluded, not converted to zero. Game-cluster remains the primary interval; position-cluster is secondary.
- **All-observation diagnostics:** three labels per group; observation-specific candidate predictions are required. Missing predictions are excluded and counted, and the rows are marked non-independent.
- **Segments:** rating, time class, color, outcome, ECO code, ECO family, phase, and move type.

Phase is provisional: plies 1–20 are opening; later positions are middlegame or endgame based on remaining non-pawn material. This is descriptive, not a new primary endpoint.

## 6. Synthetic demonstration

`scripts/phase6b/synthetic-fixture.mjs` creates deterministic synthetic games. It is not collected data.

The refreshed profile is:

```text
3,300 games
200 pilot / 100 development / 2,000 primary / 1,000 replication
47,991 primary observation rows
15,997 primary groups
200 majority-positive and 200 strict-positive groups
validationPassed: true
```

The real Phase 6A index is not used as fresh labels. Synthetic evaluation remains refused unless an explicit test-only flag is supplied.

## 7. Verification

```bash
node --check scripts/phase6b/harness.mjs
node --check scripts/phase6b/candidate-identity.mjs
node --check scripts/phase6b/phase6a-adapter.mjs
node --test scripts/phase6b.test.mjs
node --test scripts/phase6b-adapter.test.mjs
node --test scripts/*.test.mjs
node scripts/phase6b/adversarial-audit.mjs
node scripts/phase6b/harness.mjs verify-evidence
sha256sum -c docs/research/phase6b/PHASE6B-HARNESS-SHA256SUMS
```

## 8. Remaining blockers

- No G1–G4 approval exists; approvals are unsigned local preconditions.
- No physical/reflink/WORM seal exists.
- No fresh approved Phase 6B dataset or lawful new source exists.
- No independent labels; Chessigma is not ground truth.
- The ECO first-letter cap remains 12% and blocked. See `PHASE6B-ECO-FAMILY-AMENDMENT-PROPOSAL.md`; no threshold was changed.
- The per-ECO-code 5% rule needs separate review against natural opening concentration.
- C5 remains B1-ineligible at 11/100 target hits.
- Collection remains disabled and unauthorized.

## 9. Files

- `scripts/phase6b/harness.mjs`
- `scripts/phase6b/phase6a-index.mjs`
- `scripts/phase6b/phase6a-adapter.mjs`
- `scripts/phase6b/candidate-identity.mjs`
- `scripts/phase6b/adversarial-audit.mjs`
- `scripts/phase6b/synthetic-fixture.mjs`
- `scripts/phase6b.test.mjs`
- `scripts/phase6b-adapter.test.mjs`
- `benchmarks/phase6b-harness/synthetic-dataset.json`
- `benchmarks/phase6b-harness/phase6a-position-index.json`
- `benchmarks/phase6b-harness/phase6a-adapted-dataset.json`
- `benchmarks/phase6b-harness/phase6a-adapter-report.json`
- `benchmarks/phase6b-harness/phase6a-adapter-scan.json`
- `benchmarks/phase6b-harness/phase6a-adapter-validation.json`
- `benchmarks/phase6b-harness/adversarial-audit.json`
- `benchmarks/phase6b-harness/validation-report.json`
- `docs/research/phase6b/PHASE6B-DATASET-ADAPTER.md`
- `docs/research/phase6b/PHASE6B-ECO-FAMILY-AMENDMENT-PROPOSAL.md`
- `docs/research/phase6b/PHASE6B-HARNESS-IMPLEMENTATION.md`
- `docs/research/phase6b/PHASE6B-INDEPENDENT-AUDIT.md`
- `docs/research/phase6b/PHASE6B-ADVERSARIAL-AUDIT-2026-11-11.md`
