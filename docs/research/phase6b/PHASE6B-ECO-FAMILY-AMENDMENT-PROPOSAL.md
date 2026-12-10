# Phase 6B — Proposed ECO Family Amendment

**Status:** proposal only; not approved and not implemented  
**Date:** 2026-11-11  
**Current preregistration:** `PHASE6B-PREREGISTRATION.md` version 1.0  
**Current harness value:** `ecoFamilyMax: 0.12`  
**Protocol change:** none

## 1. Why an amendment is required

The current preregistration says:

- no ECO first-letter family may exceed 12%;
- at least 80 ECO codes must be present.

ECO first-letter families are exactly `A`, `B`, `C`, `D`, and `E`. Their shares must sum to 1. If every family is at most 12%, the total is at most:

```text
5 * 12% = 60%
```

60% cannot equal 100%. The present rule therefore rejects **every possible sample**, independently of the data. The smallest feasible maximum family share is 20%, achieved only by an exact five-way split.

The harness reports this check as `blocked`. It does not reinterpret 12% as passed and does not silently replace the threshold.

## 2. Diagnostic distribution from historical Phase 6A

This distribution is diagnostic only. Phase 6A is historical evidence and must not be used to tune a fresh Phase 6B threshold.

| Family | Games | Share |
|---|---:|---:|
| A | 302 | 19.67% |
| B | 455 | 29.64% |
| C | 391 | 25.47% |
| D | 381 | 24.82% |
| E | 6 | 0.39% |

A natural Chess.com sample would therefore fail a 12% cap badly, and would also fail a 20% cap because B is at 29.64%. This is exactly why the current rule cannot be treated as a data-quality failure.

The same snapshot has 90 distinct ECO codes, but `D00` alone is 19.15% of games. The separate **5% per-code** rule is mathematically possible only with much more even code selection; it is not implied by the family arithmetic. It should be reviewed separately before a real sample is declared representative. This proposal does not change it.

## 3. Options

### Option A — Finer family taxonomy

Replace first-letter families with an explicitly enumerated taxonomy, such as three-character ECO codes or named opening families, and define non-overlapping shares that sum to 1.

Advantages:

- can express real opening concentration;
- avoids a five-category constraint.

Costs:

- requires a complete, frozen mapping and a new minimum-count rule;
- a 5% cap on 90 observed codes still conflicts with natural concentration;
- the taxonomy must be approved before the fresh sample is opened.

This option is not recommended for the immediate amendment because it adds a large new specification surface and does not by itself resolve the per-code rule.

### Option B — Feasible first-letter cap plus a concentration guard

Replace only the impossible clause with:

```text
no ECO first-letter family may exceed 35% of primary games;
at least four of the five A–E families must each contain at least 5% of games;
all five family shares must be reported with exact counts.
```

The 35% ceiling leaves room for a naturally concentrated family while preventing one family from dominating the sample. The four-family floor prevents a degenerate sample that technically passes because four families have almost no games.

This is the recommended option. It is feasible, simple to audit, preserves the existing family taxonomy, and does not use Phase 6A to choose the result.

The 35% and 5% values are proposed design choices, not estimates fitted to Phase 6A. They must be approved or replaced by the research owner before use.

### Option C — Keep 12% and use a finer taxonomy

This is only feasible if “family” is redefined into many smaller non-overlapping groups. It still requires a new taxonomy and a new minimum-count rule. It is not a threshold change disguised as a taxonomy.

## 4. Proposed amendment text

If Option B is approved, replace the current clause:

> no ECO first-letter family >12%

with:

> No ECO first-letter family (A–E) may exceed 35% of primary games. At least four of the five families must each contain at least 5% of primary games. The complete family distribution and exact counts must be reported. The 5% per-ECO-code rule and the 80-code minimum remain separate requirements and are not waived by this amendment.

All other preregistered rules remain unchanged.

## 5. Required process

1. The research owner selects an option or supplies a replacement rule.
2. The change is written as a new preregistration version with a rationale.
3. The new version is hashed and approved before fresh primary labels are opened.
4. The harness threshold is changed only after that approval; the current 12% value must not be edited in place as if it had always been feasible.
5. A fresh, untouched sample is required. Phase 6A cannot be reused to validate the amended rule.

## 6. Current implementation status

- `DEFAULT_REQUIREMENTS.ecoFamilyMax` remains `0.12`.
- The harness still reports `eco:family-cap` as `blocked`.
- No ECO family threshold has been changed.
- No amendment has been approved.
- Collection remains disabled and unauthorized.
