# Verification report

Run date: 2026-11-15. Pipeline `1.1.0`. Validation status: **PASS** (0 problems across 432 records).

## 1. Result summary

Phase 1 (this report) covers the published benchmark. Phase 2 added 5 A2 + 2 B examples from publicly
shared Game Review links (`PHASE2-REPORT.md`); phases 3–4 added 4 A2 + 16 B from the forum corpus
(`PHASE3-REPORT.md`, `phase4_evidence_audit.md`). Combined verified total: **109** (127 including B).

| Tier | Count | Distinct games | Distinct positions |
| --- | --- | --- | --- |
| `VERIFIED_CHESSCOM` (phase 1) | 100 | 100 | 96 (4 positions recur) |
| `PROBABLE_CHESSCOM` (phase 1) | 0 | 0 | 0 |
| `CANDIDATE_ONLY` | 332 | 48 | 331 |
| `REJECTED` | 0 | – | – |
| + phase 2 (`phase2_shared_review_examples.jsonl`) | 5 A2 + 2 B | 7 | 7 |
| + phases 3–4 (`phase3_shared_review_examples.jsonl`) | 4 A2 + 16 B | 20 | 20 |
| + phase 4 audit (`phase4_recovered_examples.jsonl`) | 10 recovered, 1 removed | — | — |

Verified corpus profile: 119 distinct players, ratings 428–3186, games dated 2020-02-28 → 2026-07-04,
time controls rapid/classical 83, blitz 15, bullet 2. Brilliant moves split 60 White / 40 Black; 61 are
captures; 77 leave the moved piece capturable; 68 are immediate piece sacrifices (N/B/R/Q hanging).

**Target 1,000 verified; achieved 109 (100 + 5 + 4); shortfall 891.** The shortfall is an access boundary,
not an unfinished search: see §3 route C, `blockers.md` B1, `PHASE2-REPORT.md` §7, `PHASE3-REPORT.md` §6
and `phase4_evidence_audit.md` §2.

## 2. Verification standard applied

A record reaches `VERIFIED_CHESSCOM` only when all four hold:

1. A source states, on the record, that **Chess.com Game Review** stored this specific ply as Brilliant
   (not "looks brilliant", not another tool's badge).
2. The game is identified unambiguously — here by Chess.com's own `[Link]` tag carrying a numeric game id
   (100/100 records have one).
3. The full PGN is present and **replays legally from move 1** (100/100).
4. The stated ply reproduces to a specific SAN, UCI and FEN pair (100/100).

Engine agreement was never consulted. No record was promoted because a move "looks like" a sacrifice.

### Evidence grade of the verified tier

All 100 are `A2_second_party_published`: a documented third party republished Chess.com's *stored*
labels. No record is `A1_first_party_artifact`, because the first-party endpoint is authenticated
(§3C). This distinction is in every record (`classification.evidence_grade`) and is the single most
important caveat in this dataset.

Why `A2` is still reasonably called verified rather than probable: the three "missing verification
details" that would push a record down to `PROBABLE` are all present — explicit label claim, exact
game identity, exact ply. What is missing is only *our own ability to re-query Chess.com*, which is an
access limitation rather than a data gap. The publisher's incentive also runs against inflating the key:
Chessigma uses these 100 labels as the baseline it scores itself against (93/100), and reports 95%
precision for its own badges against them.

## 3. Route-by-route findings

### A. Publicly accessible Chess.com game reviews

**Found:** Chess.com has no anonymous review-browsing surface. Game pages are server-rendered shells:
the HTML for `game/live/4544474758` contains the strings `brilliant_move_bypass` and
`brilliant_moves_trial_cta` — A/B **feature-flag names**, not review data — plus
`play_game_over_positive_classifications`. There is no per-move classification payload.
Blog posts and forum threads discuss Brilliant moves and sometimes show a position, but they do not
publish machine-readable `(game_id, ply)` pairs, and a prose mention cannot establish the exact ply
without guessing.

**Usable examples contributed: 0.** Election not to harvest prose claims rather than risk fabricating
a ply. **Redistribution:** n/a. **Inaccessible:** the review panel itself, without a session.

### B. Existing datasets and research collections

**Found and used:** the Chessigma Brilliant Benchmark — a single JSON file
(`/benchmarks/brilliant/data`, HTTP 200, 276,286 bytes) containing exactly 100 `{pgn, ply}` objects.
Its published methodology states the labels are "the ones chess.com's Game Review actually stored for
these games", drawn from 100 games played 2020–2026 at 450–3200 rating. **Usable: 100, all verified.**

**Found and excluded (with reasons, not silently):**

| Candidate source | Why excluded |
| --- | --- |
| WintrCat `brilliant-moves-search` (Kaggle, ~22.6M moves) | Author states "I designed the metric and classification"; corpus is Lichess. Not Chess.com labels → would be false attribution. |
| Brilliancy (brilliancychess.com) | States outright that Chess.com's label "is not published in their public API, so this is a reconstruction". |
| Chess Review, whatsthisposition, chess-review, chess-tools | Open-source Stockfish reimplementations of Chess.com-style labelling. |
| arXiv 2406.11895 "Predicting User Perception of Move Brilliance" | 820 `!!` moves, but from **Lichess studies** by human annotators. |
| Mendeley "Art of Thinking in 64 Squares" (30k Chess.com games) | PGN only, explicitly "proprietary annotations ... not used". No labels. |
| Chessont Big Dataset (21.5M games) | Unannotated PGN. |

**Usable examples contributed: 0 from all excluded sources.** This is the trap the mission warned
about: tens of millions of "brilliant" moves exist in public datasets and *none* of them are Chess.com
classifications.

### C. Public Chess.com PGN sources / direct label retrieval

Measured, reproducible (`npm run probe`, artifacts in `evidence/`):

| Endpoint | HTTP | Verdict |
| --- | --- | --- |
| `/callback/analysis/game/live/{id}` (the review-label endpoint) | **401** | `{"message":"Access not authorized"}` — labels are session-gated |
| `/callback/analysis/game/live/{id}/{username}` | 404 | no such anonymous route |
| `/callback/analysis/game/live/{id}/review` | 404 | no such anonymous route |
| `/callback/game-review/{id}` | 404 | no such anonymous route |
| `/callback/live/game/{id}` (web-client game JSON) | 200 | metadata only: `plyCount`, `moveList`, `pgnHeaders`, `timeControl`, `ratingChange*` — **no classifications** |
| `/pub/player/{u}/games/{Y}/{M}` (Published-Data API) | 200 | full PGN, ratings, result; game-level `accuracies` only on some games — **no per-move labels** |
| `/echess/download_pgn?guid={uuid}` | 404 | PGN export gated without a session |

**PGN export does not carry labels — confirmed, not assumed.** The PGN served by both the public API
and the benchmark contains only `{[%clk ...]}` clock comments: no `[%eval]`, no classification NAGs.
So ordinary export is not a label source even for games that were reviewed.

**Candidate mining was built and run anyway** (route C's pipeline requirement): 49 public games,
3,733 plies screened, sacrifice-shaped moves extracted with two gates mirroring Chess.com's stated
conditions (the piece must not already have been hanging, and the position must not already be
decided) → **332 `CANDIDATE_ONLY` records**. These prove the pipeline works and are a verification
queue; they contribute **0 verified examples** by construction.

**Usable verified examples contributed: 0.** **Redistribution:** PGN under PubAPI terms.

### D. Voluntary community contributions

Designed and shipped (`contributions/README.md`, `contributions/TEMPLATE.json`), including the
ingest path in `build_dataset.mjs`: PGN + game URL + ply + optional screenshot, with consent, no
credentials. Status mapping is automatic — artifact + URL → `VERIFIED_CHESSCOM`; attestation only →
`PROBABLE_CHESSCOM`; SAN/ply mismatch → `REJECTED` with a reason. **Submissions received: 0** (this
run had no contributors), so the tier is empty by circumstance, not by design.

**Usable examples contributed: 0.** This is the only route that scales past 1,000 without credentials.

### E. Chessigma wider collection (671)

Investigated in full. The public page states the 100 were pinned "out of 671 brilliants in the wider
pull we collected", and that the download is "the 100 games as PGNs, each with the ply of the brilliant
move". There is **no public route to the 671**: the download endpoint returns only the 100; the
`llms.txt` index and sitemap expose no brilliants listing; the public API (`/public-api/v1/game`)
returns Chessigma's own analysis, not stored Chess.com labels, and only for games already opened. The
remaining 571 are therefore **inaccessible without contacting the publisher** — a contact request is
drafted in `blockers.md` (B2) and does not block anything else.

## 4. Ply convention: determined, not assumed

The source provides `{pgn, ply}` with no schema note, and an off-by-one would have silently corrupted
all 100 records. Three checks were run:

1. **Range check** — every `ply` falls inside its own game's move count (0/100 out of range).
2. **Discriminator** — Chess.com's published Brilliant rule requires a piece sacrifice, so the correct
   index should make the move look like one. Testing offsets against "moved piece capturable
   immediately after, and worth ≥3":

   | index used | piece-sacrifice rate |
   | --- | --- |
   | `plies[ply-2]` | 18% |
   | **`plies[ply-1]`** | **68%** |
   | `plies[ply]` | 26% |
   | `plies[ply+1]` | 27% |

   The 1-based index is a clear outlier — the other offsets sit at noise level.
3. **Named-move cross-check** — the benchmark page's own featured game
   (`chess.com/game/live/122947746214`) names `12.Nxc7+` as its Brilliant. That record carries
   `ply = 23`, and `12.Nxc7+` is exactly ply 23 (2×12−1).

Conclusion: `ply` is 1-based. Recorded in every record's `notes`.

The residual 32% that are not immediate piece sacrifices is consistent with Chessigma's own taxonomy
(11% are "indirect sacrifice" shapes, where the material given up is not the piece that moved) plus
exchange sacrifices and pawn sacrifices that Chess.com counts for lower-rated players. **This is a
definitional spread, not a data defect** — and it is precisely why the heuristic candidate tier cannot
be trusted to reproduce the label.

## 5. Quality control results

`npm run validate` re-reads the emitted JSONL as a consumer would, independently of the build logic,
and exits non-zero on any defect. Final run: **`status: PASS`, `problem_count: 0`.**

| Check | Result |
| --- | --- |
| PGNs replayed legally, move 1 → end | 439 / 439 |
| Ply in range for its game | 439 / 439 |
| Recorded SAN == replayed SAN | 439 / 439 |
| Recorded UCI == replayed UCI | 439 / 439 |
| `fen_before` / `fen_after` bracket the move exactly | 439 / 439 |
| `game_key` / `example_key` / `position_key` reproducible from the record | 439 / 439 |
| No duplicate `example_key` across all files | 439 unique / 439 |
| White/Black names agree with PGN headers | 439 / 439 |
| Every record carries a classification source and a redistribution statement | 439 / 439 |
| Tier integrity (no `CANDIDATE_ONLY` in verified/probable; no `REJECTED` outside the rejected file) | PASS |
| Unique positions overall | 434 (2 recur) |

**Source PGNs were never modified.** They are stored and re-emitted verbatim; every derived value is
recomputed at validation time and compared.

**Conflicting classifications: none detected.** No source described the same move twice with different
labels, and no verified game appears twice. One real conflict class does exist in the domain and is
handled by design: Chess.com's own documentation says the game-over summary and the full Game Review
can disagree, and that desktop/mobile settings can disagree. Records therefore assert only "the stored
Game Review label", never "the objectively brilliant move".

## 6. Honest limitations

* **No first-party artifact.** Not one record was confirmed by querying Chess.com directly; that is
  impossible anonymously. Anyone needing `A1` evidence must supply an authenticated review artifact.
* **The 100 are a benchmark.** They are flagged as a held-out evaluation set and must not become
  training data without approval.
* **Candidate precision is unknown and low** (~7 candidates per game). No engine was available
  (see `blockers.md` B3), so the heuristic is over-inclusive on purpose.
* **Screenshot evidence cannot be machine-verified.** Contributor artifacts are stored as references
  and graded `A2`, not `A1`.
* **Labels drift.** Chess.com has changed its Brilliant algorithm (notably the Nov 2022 "must
  sacrifice material" rewrite) and says classifications may change again. A record is a statement about
  the label *at collection time*, not a permanent property of the position.
