# Phase 6B — Candidate Freeze and Promotion Policy

**Status:** proposed policy; not activated  
**Production state:** P0 unchanged  
**C5 state:** frozen research candidate; fresh validation pending; currently B1-guardrail ineligible

## 1. Principles

1. **Freeze before seeing confirmation labels.** The candidate, comparator, dataset, split, metrics, and rejection rules are hashed before primary labels are opened.
2. **One confirmation use.** A frozen candidate is evaluated once on the primary fresh set. A changed candidate requires a new candidate ID and a new untouched set.
3. **Reference labels only.** Chessigma labels are the reference stream. OCC predictions, confidence, disagreements, and user feedback are never labels.
4. **Human promotion.** No automatic process can modify production, deploy, or promote a candidate.
5. **Preserve failures.** Rejected candidates, failed runs, exclusions, and label revisions are retained.
6. **Separate evidence.** P0, C5, B1, Phase 6A, the fresh pilot, primary, and replication are not pooled.

## 2. Frozen registry

| ID | Artifact | SHA-256 | Status |
|---|---|---|---|
| P0-current | `packages/chess-core/src/index.js` | `c274d1026f0852fab53f184140c2ca4d278d8b3c5884229512e68279a3a66e5d` | Production comparator; frozen |
| C5-precision-filter | `scripts/phase6a/chessigma-optimize.mjs` | `26f38c1549b03b3ced1dad9c2214e3849e40d1d203b39f64ba2a50ff55618f52` | Research candidate; frozen |
| Phase 6A snapshot | `benchmarks/phase6a-evaluation/2026-11-10T1320Z/snapshot/snapshot-manifest.json` | `b6c7481d2eead3b6ecdf04bcdd56874b21aea192ca7d0a1092b7db4b9571b1d2` | Historical evidence; retired from selection |
| Phase 6A Chessigma outputs | `benchmarks/phase6a-chessigma-evaluation/2026-11-10T1320Z/SHA256SUMS` | `e5b4684ac9b601ae4e156329182d85e58196799219a821cce3a961734675852b` | Historical evidence; read-only |
| B1 benchmark | fixed dataset/companion | `1fa9f85e0037f0e402539689a6f4aaab9d23c37c488b61c97dedcbda9d486731` | Separate positive-only gate |

Full paths and additional hashes are in `PHASE6B-EVIDENCE-FREEZE.json`.

C5 has no production implementation. It is the evaluator candidate at approximately line 280. A Phase 6B run must use the frozen evaluator or a separately hashed adapter with exactly the same rule. Modifying the evaluator in place is not permitted for a frozen C5 test.

## 3. Candidate lifecycle

```text
PROPOSED
  -> FROZEN_ISOLATED
  -> DEV_DIAGNOSTIC
  -> B1_GATE
  -> FRESH_PRIMARY_ONCE
  -> REPLICATION
  -> INDEPENDENT_REVIEW
  -> APPROVED / REJECTED / PARKED
```

State rules:

| State | Allowed action | Exit rule |
|---|---|---|
| PROPOSED | Idea, hypothesis, code sketch | Must not see primary test labels |
| FROZEN_ISOLATED | Hash candidate and spec | Any source change returns to PROPOSED |
| DEV_DIAGNOSTIC | Error analysis on an approved fresh development batch | Cannot use primary test |
| B1_GATE | Fixed positive-only regression | Any target loss requires explicit review; current C5 loses 9 hits vs P3 |
| FRESH_PRIMARY_ONCE | One evaluation of the frozen candidate | No tuning, no repeated looks |
| REPLICATION | Separate reserve after decision | Cannot change candidate |
| INDEPENDENT_REVIEW | Review evidence and implementation | Production approver must be separate |
| APPROVED | Staged production with rollback | Requires monitoring and reversion plan |
| REJECTED / PARKED | Preserve evidence | Re-entry requires a new candidate and new test |

## 4. C5 status and B1 gate

C5 is **not eligible for production promotion** under current evidence:

- B1 target hits: **11/100**.
- P3 target hits: **20/100**.
- Proposed guardrail: **≥15/100**.
- Current difference from P3: **−9 target hits**.

The fresh test may still be authorized as research to determine whether C5’s Chessigma agreement generalizes. It cannot override the B1 gate. Fixing B1 means defining a new candidate, freezing it, and using a new untouched validation set; it must not be done by tuning C5 after seeing the primary results.

## 5. Sealing and access

- Primary test labels and candidate outputs live in separate access-controlled locations.
- The evaluation owner runs P0 and C5 without inspecting per-game primary labels beyond the pre-registered aggregate/report process.
- Any accidental label access is logged and invalidates the one-shot claim unless an independent reviewer explicitly approves a remedy.
- The primary set is stored as a physical or reflink/WORM copy; hardlink-only storage is not a seal.
- Every file is hashed, including registration, source metadata, labels, exclusions, and split files.
- Test labels are opened only after candidate, comparator, dataset, endpoint, and rejection rules are frozen.
- No candidate code is edited during the primary run.
- No streaming/online learning from primary labels or predictions.

## 6. Promotion prerequisites

A candidate may be approved for production only after:

1. It passes the pre-registered fresh primary result, including uncertainty and guardrails.
2. It passes the B1 target guardrail or has a written, independently approved exception.
3. It is independently reviewed at the implementation level, including the exact rule and hashes.
4. It has a rollback plan, monitoring plan, and owner.
5. It has a staged rollout with before/after metrics and an incident threshold.
6. The production approver is separate from the candidate author.
7. The data/access provenance is documented and lawful.
8. No frozen evidence or test-set hash changed.

For a claim of real-world precision or false-positive rate, an independent confirmed-label evaluation is also required; Chessigma agreement alone is insufficient.

## 7. Rejection and parking

Reject or park if:

- the primary effect is not positive with a lower 95% interval above zero;
- precision or recall guardrails fail;
- B1 guardrail fails;
- sample-size, diversity, deduplication, or overlap gates fail;
- labels are missing, mixed without a declared rule, or contaminated;
- the candidate/test hash changes;
- access was not lawful or documented;
- a per-segment result shows a severe, unexplained regression;
- the result is underpowered for the pre-registered endpoint.

A parked candidate may be revisited only with a new candidate ID and a new untouched dataset. It cannot be retuned on the failed or primary set.

## 8. Automatic-loop restrictions

A future automation may collect, normalize, hash, evaluate, and draft reports within approved gates. It may not:

- use OCC predictions as labels;
- modify production `classifyMove`;
- modify B1 or Phase 6A artifacts;
- resume or alter the Phase 6A recovery task;
- open a sealed test early;
- tune against a test set;
- promote or deploy without human approval;
- continue candidate search after a failed test without a new dataset and candidate freeze.

The safe loop must stop and report if any gate, hash, access, or provenance condition fails.

## 9. Current disposition

- P0: production comparator, unchanged.
- C5: frozen research candidate, not production-ready.
- Phase 6A holdout: historical only; no longer untouched; not usable for Phase 6B selection.
- B1: separate positive-only benchmark; C5 currently below the proposed guardrail.
- Phase 6B collection: not started; requires explicit G1/G2/G3/G4 approvals and the pre-registration.
