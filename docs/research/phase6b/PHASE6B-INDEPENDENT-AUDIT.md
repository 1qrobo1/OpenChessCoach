# Phase 6B — Independent Harness Audit and Real-Data Readiness
SUPERSEDED IN PART by PHASE6B-ADVERSARIAL-AUDIT-2026-11-11.md: statements that no Phase 6A-to-6B adapter exists predate scripts/phase6b/phase6a-adapter.mjs.

**Date:** 2026-11-10  
**Audit scope:** Phase 6B harness, tests, frozen protocol, evidence freeze, and read-only Phase 6A interfaces  
**Collection:** not started and not authorized  
**Production classifier:** unchanged  
**Engine work:** none invoked  
**B1 / Phase 6A observations / frozen evidence:** read-only  
**Harness version audited:** `1.0.1`

## 1. Executive verdict

The harness is a useful, enforceable **dry-run safety and validation gate**, and the audit found and corrected several real defects. It is **not** a complete Phase 6B scientific pipeline and it is **not** ready to accept the existing Phase 6A snapshot as a fresh Phase 6B dataset.

The four milestones must remain separate:

| Milestone | Verdict |
|---|---|
| Harness implementation complete | **No — core safety/validation complete; protocol-complete secondary analysis is not** |
| Real-data compatibility verified | **Partial — the Phase 6A position index is compatible and verified; the Phase 6A observation stream is not directly consumable as a Phase 6B dataset** |
| Scientific dataset readiness | **No — no fresh approved dataset, no G1–G4 approvals, no physical seal, no independent labels** |
| Collection authorization | **No — explicitly unauthorized** |

## 2. What was independently verified

I inspected the actual files rather than relying on the implementation report:

- `scripts/phase6b/harness.mjs`
- `scripts/phase6b/phase6a-index.mjs`
- `scripts/phase6b.test.mjs`
- `scripts/phase6b/synthetic-fixture.mjs`
- `docs/research/phase6b/PHASE6B-PREREGISTRATION.md`
- `docs/research/phase6b/PHASE6B-READINESS-REPORT.md`
- `docs/research/phase6b/PHASE6B-CANDIDATE-FREEZE-AND-PROMOTION.md`
- `docs/research/phase6b/PHASE6B-EVIDENCE-FREEZE.json`
- `docs/research/phase6b/SHA256SUMS`
- `benchmarks/phase6b-harness/*`
- The read-only Phase 6A snapshot, derived observation stream, metadata manifest, source hashes, and PGNs.

Verified protections:

- **17/17 frozen evidence hashes** pass with `verify-evidence`.
- The freeze document is pinned by its own SHA-256 (`459e3b6607b1357bea459fcd8815ef6306b512026af3f8733ece09a63b54b982`), not merely by entries inside it.
- Candidate registry values are deep-frozen. Candidate files are rehashed before evaluation; a changed or missing candidate is refused.
- Dataset PGN replay, game-level provenance, three-observation structure, exact ply/move/SAN/FEN/side agreement, and missing-label refusal are implemented.
- Duplicate detection now covers PGN, normalized move sequence, first-20-ply identity, source game ID, source URL, player/date/time-control/result identity, game ID, and source identity.
- Phase 6A index overlap and post-opening overlap use per-game unique FEN4 positions; both raw and unique counts are reported.
- Split assignments are hashed; non-primary sets are checked pairwise for post-opening position leakage.
- Primary count is capped at 3,000; all four named sets must be present and non-empty.
- Primary sealing requires G4 and a validated dataset hash. Evaluation requires a matching sealed hash.
- Evaluation is one-shot: a second evaluation, or overwriting a completed result, is refused.
- Synthetic datasets are refused by the real evaluation path.
- B1 remains separate and is loaded from the frozen freeze document for the CLI decision check.
- Collection is dry-run only and refuses without G1/G2/G3.

## 3. What was tested only with synthetic data

The passing 2,000-game dry run and the report are **synthetic and non-scientific**:

- 2,400 total synthetic games; 2,000 primary games.
- 47,991 primary observation rows; 15,997 primary groups.
- 200 majority-Brilliant and 200 strict-Brilliant groups.
- Post-opening freshness target met at 100% of primary games.
- The real Phase 6A index was supplied to the report, but the games being checked are still synthetic.

This demonstrates mechanics only. It is not evidence that C5 generalizes, not a real-data validation, and not a basis for collection or promotion.

## 4. Real Phase 6A data verification

Safe, read-only inspection found:

- 293,436 derived observation rows.
- 1,535 complete games.
- 4,605 complete observations.
- 1,632 PGN source files in the snapshot.
- Chessigma labels: `best` 89,911; `excellent` 67,196; `good` 49,999; `inaccuracy` 25,614; `mistake` 15,714; `theoretical` 21,222; `very_good` 8,289; `miss` 6,290; `blunder` 4,990; `forced` 3,813; `brilliant` 398.

The harness now accepts `theoretical`, `forced`, and `very_good`, which were absent from the original label allowlist. The Phase 6A evaluator’s capture/check precedence is also reproduced: PGN replay is enriched with `captured`, and `moveTypeFor` checks capture before check before castle before promotion.

A separate read-only index was generated at:

`benchmarks/phase6b-harness/phase6a-position-index.json`

Results:

- 1,632 PGNs indexed.
- 104,173 raw positions.
- 91,650 unique all-position FEN4 keys.
- 72,389 raw post-opening positions.
- 72,053 unique post-opening FEN4 keys.
- 0 duplicate PGNs.
- Index generation is byte-stable when regenerated.
- A sampled derived FEN4 (`1q-0002`, initial position) is present in the index.

The index is derived data. It does not modify the snapshot and is not a Phase 6B dataset.

### Can the harness directly consume the Phase 6A stream?

**No.** The real Phase 6A stream is not in the harness’s `phase6b.dataset.v1` shape:

- Derived rows are per-observation/per-ply rows, not game objects with embedded `observations` and `engine` maps.
- There is no single combined game record carrying `pgn`, `gameId`, hashed usernames, `accessBasis`, `sourceUrl`, and `gameDate` in the harness contract.
- The derived rows use `gameKey`, `color`, `fen4`, and `chessigmaLabel`; the harness requires full `fenBefore`/`fenAfter`, `sideToMove`, `rawLabelRecordSha256`, and an assembled three-observation structure.
- Raw module observation files contain the detailed payload but must be joined across three files per game, with PGN, metadata, registration, and label records.
- The snapshot is historical Phase 6A evidence and the old holdout is retired from selection. Converting it into a Phase 6B dataset would not make it fresh or approved.

A separate approved adapter would be required to construct a `phase6b.dataset.v1` file from a new source. That adapter is not implemented, and it must not be used to relabel Phase 6A as Phase 6B data.

## 5. Defects found and corrected

| Defect | Why it mattered | Correction | Test |
|---|---|---|---|
| PGN replay lost `captured` | P0 criticality and C5 non-quiet logic could diverge from the frozen evaluator | Enrich replay records from SAN capture identity | capture semantics test |
| Capture/check/castle precedence differed | C5 only-move recovery could treat a capture as quiet | Match the frozen evaluator’s precedence | `moveTypeFor` assertions |
| Engine keys accepted both 0-based and 1-based by fallback | Could silently misalign ply evidence | Require one exact convention and reject mixed/out-of-range keys | engine-key test |
| Label source check allowed an OCC label if the observation said Chessigma | Source-firewall bypass | Require both label and observation to be `chessigma` | laundering test |
| `playerDateKey` was computed but never checked | Same player/date/time/result duplicate could enter | Added player/date dedup key | code audit; duplicate path coverage |
| Source URL, game ID and Phase 6A source URL were not checked | Cross-source duplicate could enter | Added keys and `sourceUrls` index field | dedup path |
| Position overlap counted repeated positions repeatedly | Inflated freshness/overlap percentages | Per-game unique positions; raw and unique counts reported | overlap test |
| No pairwise split leakage check | Pilot/dev/replication could share positions | Pairwise post-opening leakage detection | validation path |
| Evaluation could be called repeatedly after completion | One-shot claim was false | `TEST_REUSE` on second evaluation/overwrite | one-shot test |
| Synthetic fixtures could reach the CLI evaluation path | Synthetic output could be mistaken for evidence | Explicit `SYNTHETIC_EVALUATION_REFUSED` | synthetic refusal test |
| Test hash was not bound to seal hash | A different validated dataset could be substituted | Seal/evaluation hash binding | candidate/seal tests |
| Freeze document had no pinned hash | An edited freeze with matching artifacts would pass | Pinned freeze SHA-256 | freeze mismatch test |
| Real Chessigma labels were rejected | Real Phase 6A rows could never validate | Added actual labels | real-label test |
| Candidate files were only hash labels | File could change after registry build | Rehash candidate files before evaluation | candidate tamper test |

## 6. Remaining blockers

These are not fixed by the audit:

1. **No G1, G2, G3, or G4 approvals exist.** No approval was granted or fabricated.
2. **Approvals are local unsigned JSON preconditions**, not authenticated authorization. They do not bind a named dataset, source, or approver identity cryptographically. G4 can bind a dataset hash if supplied, but that is not a signature or a physical seal.
3. **No physical/reflink/WORM seal exists.** `sealPrimary` records `status: "sealed-dry-run"` and `physicalSeal: false`.
4. **No fresh Phase 6B dataset exists**, and no lawful, approved source has been selected.
5. **No independent labels exist.** Chessigma agreement is not Chess.com truth.
6. **No Phase 6A-to-Phase 6B dataset adapter exists.** Only the position index is compatible.
7. **Position-cluster bootstrap is not implemented.** The current bootstrap is game-cluster only.
8. **Wilson intervals, all-observation diagnostic metrics, per-segment analyses, and phase/game-length coverage are not implemented.**
9. **The pilot 200 and replication 1,000 exact sizes are not enforced**; the harness enforces non-empty sets, primary minimum 2,000, and primary maximum 3,000.
10. **The C5 implementation is a local rule reimplementation**, not a loaded, hashed executable candidate adapter. The registry hash is provenance metadata, not proof that the evaluated code is the frozen file.
11. **The existing synthetic report is not scientific evidence** and cannot support a Phase 6B conclusion.

## 7. ECO family contradiction

The preregistration says:

- no ECO first-letter family may exceed **12%**;
- at least 80 ECO codes must be present.

ECO first-letter families are exactly **A, B, C, D, E**. Their proportions sum to 1. If every family is ≤ 0.12, their total is ≤ 5 × 0.12 = **0.60**, which cannot equal 1. Therefore the 12% rule is mathematically infeasible for any sample, independent of the data.

The minimum possible maximum family share is **20%** (equal split across five families). A feasible rule must be one of:

1. use a finer family taxonomy (for example, three-character ECO code families or explicitly defined subfamilies), or
2. change the cap to at least 20%, with an explicit rationale and a distribution target that is not merely the arithmetic lower bound.

Either change is a **preregistration amendment** and requires renewed approval. The harness correctly reports the family distribution as `blocked` and does not silently treat 12% as satisfied. No changed rule has been implemented as approved.

## 8. Are G1–G4 protections enforceable?

- **G1/G2/G3:** yes as local software preconditions. `collect` refuses when any is missing, expired, or not exactly `approved: true`, and it never launches a collector.
- **G4:** yes as a local sealing precondition, including optional dataset-hash binding. It is **not** a physical seal and does not prove that a human data steward approved the dataset.
- **No real approval is present**, so the practical answer for a real run is **not yet enforceable end-to-end**.

## 9. Readiness answers

- **Ready to accept an approved real dataset?** **No** for the existing Phase 6A snapshot. A future dataset that exactly implements `phase6b.dataset.v1`, has a matching G4 hash, and supplies the real index could enter the validation path, but no producer/adapter currently exists.
- **Ready to collect anything?** **No.** Collection remains unauthorized and disabled outside `collect --dry-run`.
- **Ready for a scientific Phase 6B result?** **No.** Missing fresh approved data, physical sealing, independent labels, G1–G4, and the secondary analyses above.
- **Harness implementation complete?** **Core safety/validation yes; protocol-complete no.**

## 10. Commands and results

```bash
node --test scripts/phase6b.test.mjs
# 21 tests, 21 passed, 0 failed

node --test scripts/*.test.mjs
# 47 tests, 47 passed, 0 failed

npm test --workspaces --if-present
# 402 passed, 3 skipped, 0 failed

node scripts/phase6b/harness.mjs verify-evidence
# {"ok":true,"checked":17,"report":null}

node scripts/phase6b/phase6a-index.mjs
# 1,632 games; 91,650 unique positions; 72,053 unique post-opening positions; 0 duplicate PGNs

node scripts/phase6b/harness.mjs validate \
  --dataset benchmarks/phase6b-harness/synthetic-dataset.json \
  --phase6a-index benchmarks/phase6b-harness/phase6a-position-index.json \
  --report benchmarks/phase6b-harness/validation-report.json
# validationPassed: true; 2,000 primary games; 47,991 rows; 15,997 groups; 200 majority-positive
```

The Phase 6B test suite covers the refusal paths for missing/expired approvals, missing G4, candidate mutation and file tampering, freeze tampering, duplicate games, position leakage, missing/conflicting labels, non-Chessigma label laundering, malformed engine keys, synthetic evaluation, repeated evaluation, and exact confusion-matrix counts.

## 11. Checksums

The updated manifest is:

`docs/research/phase6b/PHASE6B-HARNESS-SHA256SUMS`

It covers the harness, index extractor, tests, implementation note, this audit, the real Phase 6A derived index, the synthetic fixture, and the validation report. Verify with:

```bash
sha256sum -c docs/research/phase6b/PHASE6B-HARNESS-SHA256SUMS
sha256sum -c docs/research/phase6b/SHA256SUMS
```

## 12. Next safest task

Do **not** start collection. The next safe task is a **read-only dataset-contract adapter design and a protocol amendment review**:

1. Specify the exact `phase6b.dataset.v1` producer that joins a new approved source’s PGNs, three raw observations, engine evidence, player hashes, and provenance.
2. Add the remaining preregistered analyses (position-cluster bootstrap, Wilson intervals, all-observation diagnostics, segment coverage) before any real test.
3. Resolve the ECO family rule by preregistration amendment, not by editing the harness threshold.
4. Only then seek G1–G4 approvals and a physical sealing procedure.

## 13. Post-audit implementation update — 2026-11-11

The adapter, secondary analyses, exact set-size enforcement, and executable candidate identity requested after this audit are now implemented. This does not change any scientific conclusion above.

- `scripts/phase6b/phase6a-adapter.mjs` maps complete three-observation Phase 6A games into `phase6b.dataset.v1` read-only, with explicit compatibility-only metadata.
- The full adapter scan checked 1,535 games, 4,605 observations, 293,436 rows, 97,812 groups, 30,069 conflicting-label groups, and 1,851 no-majority groups.
- The stored 24-game compatibility sample passes structural validation with 0 errors and 0 warnings under an explicitly non-scientific profile.
- Position-cluster bootstrap, Wilson intervals, all-observation diagnostics, and rating/time-class/color/outcome/ECO/phase/move-type segments are implemented.
- Exact pilot 200 and replication 1,000 sizes are enforced; the default synthetic profile was regenerated at 3,300 games and passes.
- `scripts/phase6b/candidate-identity.mjs` verifies P0’s resolved production entry point and executes C5’s extracted frozen definition/function. Registry labels alone are refused for real evaluation.
- The ECO 12% family cap remains unchanged and blocked. `PHASE6B-ECO-FAMILY-AMENDMENT-PROPOSAL.md` is a proposal, not an approval.

Remaining blockers are unchanged: no fresh approved dataset, no G1–G4 approvals, no physical seal, no independent labels, no B1 pass (C5 remains 11/100), and no collection authorization.

## 14. Adversarial re-audit — 2026-11-11

`PHASE6B-ADVERSARIAL-AUDIT-2026-11-11.md` records the independent re-audit. It passed 640,765 assertions across 1,535 complete games, 4,605 raw observations, 293,436 raw/derived rows, 97,812 groups, and 30,069 conflicts. It found and fixed real defects in compatibility eligibility enforcement, candidate-identity pinning, undefined F1 handling, missing-prediction handling, measured color checks, adapter joins, and PGN verification. The verified no-engine run passed 184 tests with 7 intentional skips and observed zero Stockfish processes across 54 samples.

The scientific verdict is unchanged: **collection remains disabled and unauthorized.**
