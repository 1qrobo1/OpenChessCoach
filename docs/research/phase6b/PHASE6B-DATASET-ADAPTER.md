# Phase 6B — Phase 6A Dataset Adapter Contract

**Status:** implemented and validated read-only  
**Date:** 2026-11-11  
**Adapter:** `scripts/phase6b/phase6a-adapter.mjs`  
**Executable identity:** `scripts/phase6b/candidate-identity.mjs`  
**Output schema:** `phase6b.dataset.v1` with explicit compatibility metadata  
**Phase 6A mutation:** none  
**Collection / engine / approval:** none

## 1. Purpose and firewall

The adapter maps historical Phase 6A PGNs, metadata, three module observations, and derived rows into the Phase 6B dataset contract. It exists to test the contract against real records and to expose every field that a future approved source must supply.

It does **not** turn Phase 6A into fresh Phase 6B evidence. Every produced dataset carries:

```json
{
  "synthetic": false,
  "phase6bEligible": false,
  "scientificUse": false,
  "source": {
    "accessBasis": "historical Phase 6A read-only snapshot",
    "fresh": false,
    "collected": false,
    "compatibilityOnly": true
  }
}
```

The old Phase 6A holdout is retired. A compatibility dataset cannot be sealed as a primary test or evaluated as a fresh Phase 6B result. The default validator rejects it with `DATASET_NOT_ELIGIBLE`; `allowCompatibility:true` exists only for structural inspection and does not authorize sealing or evaluation.

## 2. Inputs

Defaults are fixed to the frozen run:

- `benchmarks/phase6a-evaluation/2026-11-10T1320Z/snapshot/source/pgns/*.pgn`
- `snapshot/metadata/manifest.json`
- `snapshot/module-observations/.../*.json`
- `derived/phase6a-observations.jsonl`
- `index/source-hashes.json`

The snapshot is opened read-only. The adapter writes only to explicitly supplied Phase 6B output paths.

## 3. Deterministic mapping

### 3.1 Games

Only games with exactly three complete module observations are eligible. The snapshot contains 1,535 such games.

| `phase6b.dataset.v1` field | Phase 6A source |
|---|---|
| `gameId` | deterministic `phase6a-<gameKey>` |
| `sourceGameId` | `gameKey` |
| `sourcePlatform` | `chesscom` |
| `sourceUrl` | `chesscomUrl` or PGN `Link` |
| `accessBasis` | explicit historical, compatibility-only text |
| `pgn` | the exact snapshot PGN bytes |
| `whiteUsernameHash` / `blackUsernameHash` | SHA-256 over Chess.com UUID, or lowercased username fallback |
| ratings | metadata white/black ratings |
| `timeClass` | metadata; only the four Phase 6B classes are accepted |
| `timeControl` | PGN `TimeControl`, falling back to metadata |
| `rated` | metadata boolean |
| `gameDate` | metadata date or PGN UTC date |
| `result` | PGN result, validated against metadata |
| `termination` | PGN termination |
| `eco` | PGN `ECO` |
| `observations` | the three raw module observations |
| `adaptation` | source game key, PGN hash, observation IDs, ineligibility reason |

Nine complete games use `daily`, which is outside the frozen Phase 6B time-class contract. They are excluded from adapter dataset production and reported; they are **not** relabelled `classical`. The eligible population is 1,526 games.

### 3.2 Observation identity

Each game retains all three distinct identities:

- `observationId`
- `observationNumber`
- `reviewId`
- `reviewTimestamp` from `capturedAt`
- raw observation snapshot path and SHA-256
- `labelSource: "chessigma"`

The adapter rejects duplicate/missing identities, an observation belonging to another game, a PGN hash mismatch, incomplete observations, or a row count different from the PGN ply count.

### 3.3 Labels

Every observation retains one label per PGN ply:

```json
{
  "ply": 1,
  "uci": "e2e4",
  "san": "e4",
  "fenBefore": "<full PGN FEN>",
  "fenAfter": "<full PGN FEN>",
  "sideToMove": "w",
  "chessigmaLabel": "theoretical",
  "labelSource": "chessigma",
  "rawLabelRecordSha256": "<sha256 of the raw plies[] record>",
  "sourceObservationId": "...",
  "sourceObservationNumber": 1,
  "phase": "opening"
}
```

The raw and derived labels must agree. Conflicting labels are preserved in the three-label group; they are never collapsed, repaired, or filled from OCC. The full snapshot contains 30,069 conflicting-label groups and 1,851 groups with no strict majority.

### 3.4 Engine evidence per observation

The dataset contract permits `observation.engine`; `game.engine` is only a fallback for sources that truly provide one shared engine stream. Phase 6A has observation-specific engine values, so the adapter preserves them separately.

For each observation and ply:

```text
before.rawCp        <- derived evalBefore
before.bestMoveUci  <- derived bestMoveUci
before.alternatives <- derived topMoves
after.rawCp         <- derived evalAfter
after.bestMoveUci   <- next derived ply's bestMoveUci, or null at game end
```

This is the same evidence construction used by the frozen Phase 6A evaluator. It preserves the observations' differing predictions, rather than pretending all three saw one engine stream.

### 3.5 Alignment and move semantics

The adapter rejects a game unless every ply passes:

- derived `ply`, `uci`, `san`, and `color` match the PGN replay;
- derived `fen4` matches the normalized PGN `fenBefore`;
- raw `plies[]` UCI, SAN, and full `fenBefore` match the PGN;
- raw classification matches the derived label;
- capture, check, castle, and promotion flags match the SAN/UCI;
- side to move matches the FEN turn;
- every observation has exactly one label for every ply.

A full read-only scan over the 1,535 complete games checked 293,436 rows and 97,812 three-observation groups:

```text
games          1,535
observations   4,605
rows           293,436
groups         97,812
conflicts      30,069
no majority     1,851
move types     quiet 196,770; capture 71,148; check 18,717;
               castle 6,006; promotion 795
```

## 4. Deterministic split

Games are ranked by `SHA-256(seed | gameKey)`, then assigned in order to pilot, development, primary, and replication. No labels or candidate outputs participate.

The default protocol targets are:

```text
pilot        200
development  100
primary      2,000 (range 2,000–3,000)
replication  1,000
```

The harness enforces **exact** pilot and replication counts. The adapter refuses a non-compatibility split when the source cannot supply all requested games.

For real-data compatibility only, `--compatibility-sample` explicitly allows the primary remainder:

```bash
node scripts/phase6b/phase6a-adapter.mjs \
  --compatibility-sample \
  --out benchmarks/phase6b-harness/phase6a-adapted-dataset.json \
  --report benchmarks/phase6b-harness/phase6a-adapter-report.json
```

With 1,526 eligible games this would produce 200 / 100 / 226 / 1,000. It remains ineligible and underpowered.

### Stored compatibility sample

The checked-in demonstration uses:

```text
24 games: pilot 4, development 2, primary 6, replication 12
72 observations
780 groups
140 conflicting-label groups
0 no-majority groups
```

Its validation uses a non-scientific compatibility profile with exact 4/12 set sizes, no Phase 6A-overlap requirement, and relaxed diversity. It passes **0 errors / 0 warnings**; this is a schema/alignment check, not a scientific result.

## 5. Executable candidate identity

`candidate-identity.mjs` verifies identity rather than trusting registry labels:

- **P0:** resolves `@openchesscoach/core`, requires the real path to equal `packages/chess-core/src/index.js`, and checks the frozen SHA-256.
- **C5:** checks the frozen Phase 6A source SHA-256, extracts the `C5-precision-filter` definition and `candidateType` function with balanced-delimiter parsing, executes only those snippets in a VM, validates the exact definition, and uses the extracted function for real validation.

Frozen identity:

```text
P0 SHA-256   c274d1026f0852fab53f184140c2ca4d278d8b3c5884229512e68279a3a66e5d
C5 SHA-256   26f38c1549b03b3ced1dad9c2214e3849e40d1d203b39f64ba2a50ff55618f52
C5 definition SHA-256  fe67a77a3f795db909c83d42878d9b7bfd915ea166e3e4ad61fe31492df3db1c
C5 function SHA-256    ece413a43ab9538c174b8f5087927dfa0724a24decbd1e0359c39519a9380266
Identity SHA-256       76b03e71ea3c876fd2bac1667e4c889bfe2cf5ee6ed40d31b7f2ecba4efa471e
```

Real evaluation is refused if executable identity is absent. Registry labels and file hashes alone are insufficient.

## 6. Secondary analyses

The harness now reports:

- **Game-cluster bootstrap:** paired C5−P0 F1 difference, 1,000 deterministic resamples by game.
- **Position-cluster bootstrap:** a second paired difference that resamples exact post-opening FEN4 position clusters. This is explicitly secondary and does not replace the preregistered game-cluster gate.
- **Wilson 95% intervals:** precision, recall, specificity, accuracy, and prevalence for single-proportion descriptive rates. F1 is not a single proportion and is not given a Wilson interval.
- **All-observation diagnostics:** every one of the three labels per group is reported as a row, with the observation-specific candidate prediction. Missing predictions are excluded and counted, not replaced by the group prediction. These rows are marked `independent:false`.
- **Segments:** rating band, time class, mover color, game outcome, ECO code, ECO first-letter family, phase, and move type. Phase is opening for plies 1–20 and then middlegame/endgame using remaining non-pawn material; it is an operational diagnostic, not a new primary endpoint.

`moveType` follows the frozen Phase 6A precedence capture, check, castle, promotion, quiet. A promotion with check is therefore reported as `check` in the exclusive move-type segment, while the independent promotion flag remains true. The audit reports both the exclusive type counts and the overlapping flags; it does not alter C5's non-quiet gate.

## 7. Commands and results

```bash
node scripts/phase6b/candidate-identity.mjs
node scripts/phase6b/phase6a-adapter.mjs --scan-only \
  --report benchmarks/phase6b-harness/phase6a-adapter-scan.json
node scripts/phase6b/phase6a-adapter.mjs \
  --out benchmarks/phase6b-harness/phase6a-adapted-dataset.json \
  --report benchmarks/phase6b-harness/phase6a-adapter-report.json \
  --sample 24 --pilot 4 --development 2 --primary 6 --replication 12
node --test scripts/phase6b.test.mjs
node --test scripts/phase6b-adapter.test.mjs
```

## 8. Remaining blockers

1. A compatibility dataset is still not a fresh Phase 6B dataset.
2. No G1–G4 approval exists; approvals remain unsigned local preconditions.
3. No physical/reflink/WORM seal exists.
4. Chessigma is not independent ground truth.
5. The ECO first-letter family cap remains a blocked protocol contradiction; see the amendment proposal.
6. The protocol's 5% per-ECO-code rule is not mathematically impossible, but it conflicts with the natural distribution and must be addressed by the research owner before a real sample is declared representative.
7. B1 still fails its proposed guardrail at 11/100.
8. Collection remains disabled and unauthorized.
