# Classifier improvement — measured against 19 annotated games and the 100-record holdout

Date: 2026-11-24. Scope: the sacrifice detector in `scripts/mine_candidates.mjs`. Nothing here is a new
evidence grade, and no Chess.com label was inferred. The intake work stays parked (`INTAKE-PARKED.md`).

## What changed

| Change | File | Effect |
| --- | --- | --- |
| Frozen baseline + v3 features | `scripts/classifier_lib.mjs` | v2 gates reproduced exactly; SEE, correct hanging test, forced-move and follow-up features added |
| Evaluation harness | `scripts/evaluate_classifier.mjs`, `npm run eval:classifier` | benchmark + 19-game corpus, per-game and per-move metrics, rank/review-effort metrics |
| Triage on every candidate | `scripts/mine_candidates.mjs` | `review_triage` = priority, `rank_in_game`, `strict_brilliant_shape`, feature block |
| Corpus | `raw/annotated_1qschool1/` | 19 games, 1,404 plies, metadata and stated stat tables |
| Manifest track | `collection_manifest.json` | `classifier_track` |

The miner's **gates are unchanged**. Re-running `npm run mine` reproduced the identical 332 candidate
example ids across the same 48 games, so the C tier is still 332 and the dataset is still 460 records.
`npm run build && npm run validate` passes with 0 problems. The Chessigma benchmark is byte-identical:
`sha256 1fa9f85e0037f0e402539689a6f4aaab9d23c37c488b61c97dedcbda9d486731`, 276,286 bytes.

## Two defects found in the shipped v2 gate

1. **Gate A can never fire.** It asks whether the side to move has a capture on the origin square of its
   own piece:
   ```js
   pre.moves({ verbose: true }).some((m) => m.to === fromSq && !!m.captured)
   ```
   `pre` has the mover to move, and `fromSq` holds the mover's own piece, so no legal move can satisfy
   this. The "not already hanging" condition has been dead code in every v2 run.
2. **The material test measures the wrong thing.** `worstGap` is the post-capture *balance*, not the
   material *invested*. A player who is +3 and sacrifices two pawns of material ends at +1, so v2 rejects
   a genuine sacrifice. This is exactly why v2 misses `19.Bxh6` in Game 17 of the corpus, while v3's
   static exchange evaluation (SEE) sees a 2-pawn investment and flags it.

## Method

* **v2** — the shipped gates, copied verbatim into `classifier_lib.mjs`, bug included, so the baseline is
  the code that produced the dataset.
* **v3 strict** — moved piece ≥ 3, capturable after the move, not mate, not already losing material on
  its origin square (SEE from the opponent's side), |material edge| ≤ 3, at least two legal moves, SEE
  sacrifice ≥ 2, and a forcing continuation after the opponent's best capture (a capture of a piece ≥ 3
  or a check). This is a high-precision tier.
* **union** — v2 ∪ v3 strict, ranked by `v3Score` (SEE size + forcing follow-up + check + capture +
  choice + balanced material, minus a penalty if the piece was already hanging).
* **Labels** — the 100-record Chessigma benchmark (held out, `evaluation_set_member: true`, one published
  Brilliant ply per game) and the 19 annotated games (3 move-level labels from `%c_effect`, 10 stated
  Brilliants at game level). No engine is used anywhere. Every ply is re-derived by replaying the PGN.
* Normalisation: candidates per game; precision against the single published label (a lower bound,
  because the benchmark publishes only one Brilliant per game); MRR and top-k over each game's candidates;
  "review effort" = sum of the rank of the first hit in each game, ranked order versus chronological order.

The benchmark was **not** used to choose a gate or a threshold. It is the report card; the 19-game corpus
is the calibration set. This matters because the corpus's move-level labels are only 3/10 — see
`raw/annotated_1qschool1/README.md` for the per-game coverage table.

## Results

### Held-out benchmark (100 games, 100 labelled Brilliants)

| Detector | Hits | Recall | Candidates | Per game | Precision* | Top-1 games | MRR |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| v2 (shipped) | 50 | 50% | 612 | 6.12 | 8.2% | 30 | 0.774 |
| v3 strict | 31 | 31% | 129 | 1.29 | **24.0%** | 21 | **0.817** |
| union (proposed) | **55** | **55%** | 673 | 6.73 | 8.2% | 25 | 0.675 |

\* against the single published label per game, so a lower bound.

Ranking the union cuts the inspection cost of finding all 55 hits from **198 candidates in chronological
order to 107 in priority order** (−46%). 54 of the 55 hits are in their game's top 5; 50 are in the top 3.

### Calibration corpus (19 games)

| Detector | Hits on 3 labelled moves | Candidates (1qschool1) | Per game |
| --- | ---: | ---: | ---: |
| v2 | 2/3 | 51 | 2.68 |
| v3 strict | **3/3** | 12 | 0.63 |
| union | **3/3** | 57 | 3.00 |

Game-level: all 8 games that state a Brilliant contain at least one v2 or union candidate; v3 strict fires
in 7/8. The three labelled moves are `25.Bh7+` (Game 5), `30...Rg1+` (Game 10) and `19.Bxh6` (Game 17);
v3 catches all three, v2 misses `Bxh6` for the balance reason above. Of v3's 12 corpus candidates, 3 are known true, 6 sit in games that state a Brilliant but do not pin it, and 3 sit in games with zero stated Brilliants. Mean maximum priority is 7.5 in positive games versus 5.0 in zero-Brilliant games.

### Why 45 of the 100 benchmark Brilliants are still missed

The detector models **piece sacrifices only**. Of the 100 labels, 14 are pawn moves and 23 are quiet moves
whose piece is never capturable, so 37 are outside the model's shape by construction; the remaining
misses are material-edge or gap filters. No threshold can recover the pawn and quiet Brilliants; that
would need a different feature set (and probably an engine).

## What was adopted

`review_triage` is attached to every candidate. It is a **review order**, not evidence:

```json
"review_triage": {
  "priority": 6.5,
  "rank_in_game": 1,
  "strict_brilliant_shape": true,
  "features": {
    "see_gap": 3,
    "material_edge_before": 0,
    "was_hanging_before": false,
    "only_legal_move": false,
    "legal_moves_before": 31,
    "forcing_follow_up": true,
    "gives_check": true
  }
}
```

On the mining corpus itself, 15 of 332 candidates (4.5%) pass the strict shape. The candidate set, the
candidate ids and the C tier are unchanged; only the fields are new. The triage note in each record says
explicitly that the score must not be cited as a Chess.com classification.

## What was not adopted, and why

* **Replacing v2 with v3 strict** — recall falls from 50% to 31% on the holdout. For a candidate miner,
  losing 19 labelled Brilliants is worse than reviewing extra candidates.
* **Adding v3-only candidates to the dataset** — the union finds 5 more benchmark Brilliants (+61
  candidates, 673 total) and 1 more corpus Brilliant (+6 candidates), but that grows the C tier and
  changes the dataset's shape. It is a dataset-owner decision, not a classifier fix, so it is left as a
  documented option rather than applied.
* **Any promotion of records** — heuristic output remains `C0_engine_or_heuristic_only`. Agreement between
  two static detectors is still not Chess.com evidence.

## Limitations

* Only 3 of the 10 stated Brilliants are locatable by move. Three positives cannot calibrate a threshold;
  the strict gate's rules were chosen from the three labelled positions and static reasoning, not fitted.
* Benchmark precision is a lower bound: other moves in those games may also have been Brilliant, but the
  benchmark publishes one per game.
* SEE is static: it respects legal moves (so pins are handled) but not king safety beyond legality, and it
  cannot judge whether the sacrifice is *sound*. That is why the detector remains a candidate generator.
* The corpus PGNs are a transcription. Clock comments, variations and avatar headers were removed; every
  move, NAG and played-move `%c_effect` comment is preserved and all 19 games replay.
* Chess.com returned 403 (Cloudflare) for both the game and archive endpoints on 2026-11-24, so the corpus
  could not be re-fetched or cross-checked against the live PGN.

## Recommendation

1. Review candidates in `review_triage.rank_in_game` order, starting with `strict_brilliant_shape: true`.
2. Before any further threshold work, locate the 7 missing labelled Brilliants (Games 2, 4, 12, 14, 19) —
   a 3-move calibration set is the binding constraint, not the feature set.
3. If the owner wants the extra recall, enable the union as an opt-in second candidate pass and record the
   new records as C, with the same `review_triage` fields.

## Reproduce

```bash
npm run eval:classifier -- --corpus-only   # 9 s, corpus metrics only
npm run eval:classifier                    # 60 s, benchmark + corpus
npm run mine && npm run build && npm run validate
```
