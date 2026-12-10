# OpenChessCoach — classifier improvement bundle

Synced from this machine's working copies on 2026-11-29.
Repository: `github.com/1qrobo1/chessREPO`, commit `9da3f95013c3d99216ce77ad1c5b082c1273aab0` (`main`, `feat/ui-consistency`).

This is the curated set of artifacts needed to improve or re-benchmark the move classifier.
It deliberately excludes the 343 MB mirrored-site chunk cache, screenshots, `node_modules`
and Edge browser profiles that live next to these sources on disk.

## Contents

### `chessigma-benchmark/` (2.9 MB, 11 files)
| File | What it is |
|---|---|
| `chessigma_benchmark.json` | Raw answer key from `https://www.chessigma.com/benchmarks/brilliant/data` — 100 entries of `{pgn, ply}`, 276,286 bytes |
| `verified_chesscom_brilliants.jsonl` | 100 enriched records: adds SAN/UCI, `fen_before`/`fen_after`, piece, capture flags, label, provenance, licensing, `evaluation_set_member: true` |
| `candidate_brilliants.jsonl` | 2.0 MB candidate pool mined from the corpus (unlabelled, includes the 332 C-tier examples) |
| `collection_manifest.json` | Source registry, dedup keys, licence notes, `classifier_track` |
| `source_registry.json` | Per-source provenance and evidence grades |
| `CLASSIFIER-IMPROVEMENT.md` | v2 vs v3 detector measurements on this benchmark and the 19-game corpus |
| `BLOCKERS.md` | Known gaps (unpublished 671-move collection, licence ambiguity) |
| `README.md`, `verification_report.md`, `phase6_evidence_audit.md/.jsonl` | Dataset documentation and audit trail |

### `chessigma-analysis/` (5.6 MB, 96 files)
- `corpus/` — 56 collected game-analysis JSONs (3.1 MB) used for calibration
- `bench-features/shard-0.jsonl` — per-position feature rows for the benchmark (2.1 MB)
- `bench-data.json`, `brilliant-model.json`, `accuracy-*.json`, `coefficient-fit.json`, `negative-mining.json`, `game1-analysis.json`
- `*.mjs` — collection, extraction, threshold analysis, negative mining, benchmark harness
- `*.md` — methodology, data contract, reproduction steps, threshold/accuracy validation, Miss investigation, reverse-engineering report

### `classifier-source/` (132 KB)
- `index.js`, `profiles.js` — current classifier engine and Lichess/WintrChess profiles
- `docs/move-classification.md`, `docs/classifier-profiles.md`
- `tests/` — `classification.test.js`, `classifier-profiles.test.js`, `profiles.test.js`

## Does the Chessigma benchmark have per-move annotations, or only per-game summaries?

**Per-move — but sparse: exactly one labelled ply per game, not a label on every move.**

Evidence:
- The raw dataset is 100 objects with two fields: `pgn` (a complete game with headers) and `ply` (a 1-based index into that game's move list). No FENs, no engine evaluations, no negative labels.
- The enriched JSONL keeps that one move per game and expands it: `move.ply`, `move_number`, `side`, `san`, `uci`, `fen_before`, `fen_after`, `piece`, `is_capture`, `capturable_after`, plus `classification.label: "Brilliant"` and provenance.
- So it is **not** a per-game summary of counts/accuracy, and it is **not** a dense move-by-move annotation set either. It is one ground-truth "this exact move was Chess.com-badged Brilliant" label per game, from which every position must be re-derived by replaying the PGN.
- Consequence for evaluation: precision measured against it is a **lower bound**, because a detector that flags other moves in the same game cannot be scored as correct on them. Recall is exact (100 labels).
- Labelled move characteristics: 61/100 are captures, 93/100 allow the opponent to win material by one exchange, 0/100 are forced, 1/100 mover is in check.

## Integrity

```
sha256  1fa9f85e0037f0e402539689a6f4aaab9d23c37c488b61c97dedcbda9d486731  chessigma-benchmark/chessigma_benchmark.json
sha256  b93830abe7a107767d5cb493d6448e1b0aebe2f7bfeaf13efcd60a0c05144b0e  chessigma-benchmark/verified_chesscom_brilliants.jsonl
sha256  c139d193daada6d86d4f7b4220b414a5acfc6b8618173d4dfda299a1325bd12b  classifier-source/index.js
```

Hashes were verified identical between the source folders and this Drive copy.

## Usage restriction

`usage_restriction` in the records reads: *"Held-out evaluation set. Do NOT use as training data
without explicit approval from the dataset owner."* The PGNs are factual Chess.com game records;
the Brilliant labels are Chess.com Game Review product data republished by Chessigma without an
explicit licence. Treat as research/evaluation use only.
