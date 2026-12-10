# Lane A — depth-22 brilliant hypothesis test

Recorded 2026-10-30 in the `integrate/final` worktree. This is the Lane A
experiment (depth-22 brilliant run) that was previously blocked on the private
benchmark fixture.

## Question

The labeled "brilliant" moves in the reference benchmark are often *not* the
engine's top move at depth 14. Is that a labelling difference, or just shallow
search? If deep search agrees with the labels, a depth-14 review is
under-crediting them; if not, the labels describe something depth alone does
not recover.

## Authorization and data handling

The private fixture was read **once**, with the user's explicit authorization,
only to produce `chessigma-analysis/dataset.json` with the `pgn` and `ply`
fields (script: `chessigma-analysis/extract-lanea-dataset.cjs`). Nothing else
from the fixture is copied, committed or printed. `dataset.json`, the engine
cache and the run log are gitignored.

## Settings

| Setting | Value |
|---|---|
| Engine | Stockfish 19 (`id name Stockfish 19`) |
| Depth (hypothesis test) | 22 |
| Depth (baseline / cache fill) | 14 |
| MultiPV at depth 22 | 5 |
| Threads | 1 |
| Hash | engine default (16 MB) — the script sets Threads and MultiPV only |
| Games | 100 |
| Labeled plies | 100, of which 34 were not the engine top move at depth 14 |
| Unlabeled draw | 100 plies, mulberry32 seed 20261024, capture or attacked landing square |
| Search budget | only the plies the report consumes (34 labeled + 100 drawn) |

The engine runs single-threaded at the engine's default hash. Per the Q2b
matrix, a fixed configuration is bit-reproducible on this binary; the recorded
run therefore reproduces with the same binary, depth, MultiPV and Threads.

## Result

| Group | n | top-1 at d22 | top-3 at d22 | within 50cp |
|---|---|---|---|---|
| Labeled not-top plies | 34 | 3 | **18** (52.9%) | 14 |
| Unlabeled not-our-top plies | 53 of 100 drawn | 8 | **22** (41.5%) | — |
| All drawn candidates | 100 | 52 | 69 | 62 |

Two-sided Fisher's exact test on top-3 (18/34 vs 22/53): **p = 0.379**.

Moves that jumped to top-1 at depth 22: game 0 ply 45 `hxg6`, game 13 ply 55
`Bxd5`, game 22 ply 22 `Nxg4`. Moves that fell from rank 2–3 to outside the
top 5: game 55 ply 39 `h3`.

## Conclusion

**The hypothesis is not supported by this sample.** Labeled moves are somewhat
more likely to reach top-3 at depth 22 than a position-matched random draw
(52.9% vs 41.5%), but the difference is well inside chance for n = 87
(p = 0.379). Depth 22 does not explain the labels, and it does not rescue them
either: 16 of 34 labeled not-top moves stay outside the top 3 even at depth 22.

Consequences, all recorded rather than acted on:

- No threshold, grade or brilliant rule is changed. The win%-loss ladder stays
  experimental and out of the review pipeline (see `docs/chessigma-research.md`
  and `docs/known-limitations.md` §6).
- "Not the top move at depth 14" is not evidence that a labeled move is
  misclassified; it is also not evidence that OCC should credit it.
- A label-aware comparison needs the reference's own review output, not a
  single-move engine ranking, which is the part the research pass could not
  reconstruct.

## Brilliant parity

`apps/api/test/brilliant-parity.test.js` was run against the real cache:

```
BRILLIANT_CACHE='C:\occ-final\chessigma-analysis\brilliant-cache.json' \
  node --test apps/api/test/brilliant-parity.test.js
```

84 comparisons, 0 disagreements (previously the test skipped because no cache
was available).

## Limitations

- The unlabeled draw is a weak control: it samples positions with a capture or
  an attacked landing square, not human-labelled moves, so it measures "any
  move of this shape" rather than "a move a reviewer would call brilliant".
- 100 games and 34 labeled not-top plies is a small sample; the 95% interval on
  18/34 spans roughly 36–69%, which overlaps the control.
- Timings (about 2,550 s of engine time, 131 searches) are host-specific and
  were taken on a two-core VM with `STOCKFISH_WORKERS=2`.
- The fixture is private and is not part of the repository; re-running requires
  the same authorization and the same 100-entry file.

## Reproduction

See `chessigma-analysis/README.md`.
