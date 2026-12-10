# Phase 6B — Independent Adversarial Audit

**Date:** 2026-11-11  
**Scope:** adapter, harness, statistical analyses, candidate identity, leakage gates, ECO proposal  
**Evidence:** read-only  
**Collection:** disabled  
**Engine processes:** none in the verified run  

## 1. Verdict

The Phase 6B implementation is **not scientifically ready to run**, because the fresh approved dataset, G1–G4 approvals, physical seal, independent labels, and B1 clearance still do not exist.

The implementation is now materially safer and more internally consistent: the independent reconstruction passed, and the adversarial audit found and fixed real gate and statistical defects. **Collection remains disabled and unauthorized.**

## 2. Independent reconstruction

`scripts/phase6b/adversarial-audit.mjs` reads the Phase 6A snapshot and the stored compatibility dataset directly; it does not import the adapter. It performed **640,765 assertions** with zero failures and wrote `benchmarks/phase6b-harness/adversarial-audit.json`.

| Check | Result |
|---|---:|
| Metadata games | 1,628 |
| Complete three-observation games | 1,535 |
| Incomplete games | 93 |
| Observation identities | 4,605 |
| Derived rows | 293,436 |
| Raw observation files hashed | 4,605 |
| Raw rows compared to derived rows | 293,436 |
| PGN hashes verified | 1,535 |
| Groups | 97,812 |
| Conflicting-label groups | 30,069 |
| No-majority groups | 1,851 |
| Daily games excluded from selection | 9 |

Labels independently reconstructed: `best` 89,911; `excellent` 67,196; `good` 49,999; `inaccuracy` 25,614; `theoretical` 21,222; `mistake` 15,714; `very_good` 8,289; `miss` 6,290; `blunder` 4,990; `forced` 3,813; `brilliant` 398.

Move flags are distinct from the frozen exclusive `moveType` field. Independent flag counts are: capture 71,148; check 27,105; castle 6,036; promotion 1,185. Overlaps are promotion+check 372, promotion+capture 36, and capture+check 8,388. The exclusive Phase 6A precedence reports promotion as 795 because a promotion that gives check is classified as `check`; the adapter preserves both flags.

## 3. Defects found and fixed

| Severity | Defect | Resolution |
|---|---|---|
| High | A non-synthetic compatibility dataset could pass validation and, with approvals, be sealed/evaluated because `phase6bEligible:false` was not enforced. | Default validation now emits `DATASET_NOT_ELIGIBLE`; sealing and evaluation independently refuse compatibility data. `allowCompatibility:true` is structural-only and cannot authorize sealing or evaluation. |
| High | Candidate identity defaults did not pin expected P0/C5 hashes, so a mutated C5 source with the same definition could be accepted when callers omitted expected hashes. | P0, C5 source, C5 definition, and `candidateType` hashes are pinned in `candidate-identity.mjs`; the production package must load `classifyMove`; an altered-source test is included. |
| High | Undefined F1 was converted to zero, contaminating strict metrics and bootstrap draws. | F1 is `null` when `2TP+FP+FN` is zero; bootstrap reports defined/undefined draws; decision gates fail closed. |
| Medium | Missing observation predictions fell back to the group prediction, falsely treating a missing diagnostic as a valid observation-level result. | Missing predictions are excluded and counted; no group fallback remains. |
| Medium | The color diversity check hard-coded 50/50 instead of measuring valid player sides. | It now counts actual valid white/black sides and fails if none exist. |
| Medium | Adapter joins did not require derived `gameKey` to match the game, did not reject duplicate raw/derived plies, did not require distinct observation IDs/review IDs/files, and did not require raw `complete:true`. | All are now enforced before a row is accepted. |
| Medium | The full scan did not verify PGN hashes for all selected games. | All 1,535 selected PGN hashes are now verified. |
| Low | Metadata datasets were merged with silent overwrite on a duplicate game key. | Duplicate keys now raise `PHASE6A_DUPLICATE_GAME_KEY`. |
| Low | Wilson intervals silently clamped invalid successes/totals. | Invalid counts now raise `WILSON_INPUT_INVALID`. |
| Low | The scan's exclusive promotion count looked like the total promotion count. | The scan now reports both exclusive move types and independent flags/overlaps. The frozen C5 move-type gate is unchanged. |

## 4. Dataset and leakage findings

The compatibility dataset is correctly marked:

```json
{
  "synthetic": false,
  "phase6bEligible": false,
  "scientificUse": false,
  "source": {
    "fresh": false,
    "collected": false,
    "compatibilityOnly": true
  }
}
```

It has 24 games, 72 observations, 780 groups, 140 conflicting groups, and 0 no-majority groups. The split is 4 pilot / 2 development / 6 primary / 12 replication. No daily game is present. Its 24 source games are unique.

Cross-split inspection found **0 shared source games and 0 shared post-opening position keys**. It did find shared players (0–2 per pair), player pairs (0–1), and early/full positions (2–17), which is expected for a historical compatibility sample and is not acceptable as a fresh scientific sample. The compatibility refusal, not a claim of freshness, is the control.

Exact protocol sizes are: pilot 200, replication 1,000, primary 2,000–3,000. There is no preregistered exact development size; the 100-game development figure is an operational allocation, not a protocol boundary. The compatibility 4/2/6/12 split is structural only.

## 5. Candidate identity

The source and function hashes remain:

```text
P0 source                 c274d1026f0852fab53f184140c2ca4d278d8b3c5884229512e68279a3a66e5d
C5 source                 26f38c1549b03b3ced1dad9c2214e3849e40d1d203b39f64ba2a50ff55618f52
C5 definition             fe67a77a3f795db909c83d42878d9b7bfd915ea166e3e4ad61fe31492df3db1c
C5 candidateType function  ece413a43ab9538c174b8f5087927dfa0724a24decbd1e0359c39519a9380266
Derived identity          76b03e71ea3c876fd2bac1667e4c889bfe2cf5ee6ed40d31b7f2ecba4efa471e
```

No candidate source, function, threshold, production file, or derived identity hash changed. The loader now also checks that the production package actually exports `classifyMove`.

An appended-byte mutation of the frozen C5 source is rejected by the default identity loader.

## 6. ECO arithmetic

The existing 12% first-letter cap is impossible: five families capped at 12% can cover at most 60%. The independent distribution is A 302 (19.67%), B 455 (29.64%), C 391 (25.47%), D 381 (24.82%), and E 6 (0.39%). There are 90 ECO codes; `D00` is 294/1,535 = 19.15%, so the separate 5% per-code rule also conflicts with natural concentration.

The 35% family ceiling plus four-family 5% floor remains a **proposal only**. `ecoFamilyMax` is still `0.12` and is still blocked; no preregistration threshold was changed.

## 7. No-engine verification

The verified command was:

```bash
STOCKFISH_PATH="$PWD/.benchmark-tmp/no-such-stockfish.exe" \
  node --test scripts/*.test.mjs apps/api/test/*.test.js
```

The nonexistent path makes `engineStatus().available` false, so the live Stockfish tests skip. A separate `ps -W` monitor sampled engine processes 54 times during the final run and found **0** Stockfish processes.

Result: **191 tests, 184 passed, 7 skipped, 0 failed**.

The skipped tests are the deliberately engine-dependent or ONNX-dependent cases in `coach.test.js`, `engine.test.js`, `review-rating-model.test.js`, and `server-caps.test.js`; the remaining engine tests use injected fake children and do not start an engine.

## 8. Remaining limitations and blockers

- The independent raw reconstruction did not replay all 1,535 PGNs; it verified PGN hashes and all raw/derived row identities. The adapter full scan separately performs PGN/derived move alignment across 293,436 rows.
- The compatibility split shares players and early positions across sets. It is not a scientific split and is now refused by the default gate.
- No fresh source, G1–G4 approvals, physical seal, or independent labels exist.
- C5 remains B1-ineligible at 11/100 target hits.
- The ECO amendment is not approved or implemented.
- Collection remains disabled and unauthorized.

## 9. Final verdict

| Question | Verdict |
|---|---|
| Adapter mapping independently reconstructed | **Pass** |
| Raw observation and derived row integrity | **Pass — 293,436/293,436** |
| Conflicting and no-majority groups represented | **Pass** |
| Daily games excluded | **Pass** |
| Compatibility data blocked from science | **Pass after fix** |
| Exact pilot/replication boundaries | **Pass** |
| Position/post-opening split leakage | **No post-opening overlap; compatibility player/early-position overlap reported** |
| Candidate source/function identity | **Pass after fix** |
| Undefined-metric handling | **Pass after fix** |
| No-engine verification | **Pass — 0 Stockfish processes observed** |
| ECO amendment arithmetic | **Correct; proposal only** |
| Scientific readiness for a real Phase 6B run | **No** |
| Collection authorization | **No** |