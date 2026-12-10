# Chess.com Game Review Brilliant moves — a verified collection

A machine-readable dataset of moves that **Chess.com's own Game Review** classified as Brilliant,
each with the full PGN, the exact 1-based ply, and a replayed SAN/UCI/FEN triple.

## Headline

| Tier | Examples | Meaning |
| --- | --- | --- |
| `A1` first-party | **0** | A Chess.com API artifact. None obtainable anonymously. |
| `A2` second-party documented | **112** | 100 published benchmark records + 5 resolved in phase 2 + 7 in phases 3–6 |
| `B` probable | **16** | A poster asserts Brilliant and the ply is pinned, but the link does not carry the classification (2 phase 2, 14 phases 3–6) |
| `C` heuristic only | **332** | Sacrifice-shaped moves found in public PGNs. **No Chess.com classification exists** for these |
| `REJECTED` | **0** | — every source record validated |

Target was 1,000 verified. **Achieved: 112. Shortfall: 888.**

Phase 6 re-read every non-benchmark `A2`/`B` record adversarially (`phase6_evidence_audit.md`): 3 were upgraded
`B → A2` because a thread-level remark had wrongly capped a post-level claim, 25 were confirmed, 1 disputed
record was deliberately kept at `B`, and none were deleted or downgraded.

Phase 7 turned the intake into a working service. The Worker now runs under Wrangler's local runtime with real
D1 and R2 (33/33 HTTP checks), validates submissions server-side (PGN replay, SAN/ply, URL identity, image
signatures, duplicates, rate limits), stores evidence privately, and exposes it only to an administrator
(`scripts/intake_admin.mjs`) who reviews the screenshot, replays the position, and approves, downgrades or
rejects. A browser submission travelled the whole path — form → Worker → D1/R2 → review → export → validator —
and the test records were then removed. **Nothing is deployed and no contributor submission exists yet.**

Phase 8 calibrated the sacrifice detector against the owner's 19 fully annotated `1qschool1` games
(1,404 plies, 10 stated Brilliants, of which 3 are locatable by move; see
`raw/annotated_1qschool1/README.md`). The detector's gates were deliberately left unchanged — re-mining
reproduced the same 332 candidates — but every candidate now carries `review_triage`: a priority score,
its rank within the game, and a strict Brilliant-shape flag. On the held-out 100-game benchmark the
shipped gate finds 50/100 at 6.1 candidates per game; the strict shape finds 31/100 at 1.3 per game
(24% versus 8% precision); the union finds 55/100, and priority order halves the review effort of the
55 hits (107 versus 198 inspections). None of this changes an evidence grade. Full numbers and limits:
`CLASSIFIER-IMPROVEMENT.md`.

That number is not a search failure, it is an access boundary, and it is measurable:
Chess.com's per-move Game Review labels are served only to authenticated clients. The endpoint the
web app itself uses returns `401 {"message":"Access not authorized"}` for an anonymous request
(reproduced in `evidence/access_probe_*.json`). No public API, export, HTML page or third-party
mirror exposes them. The 100 verified records are the complete publicly downloadable set, from the
one publisher that documents reading Chess.com's *stored* labels rather than re-deriving them.

The 891-move gap is closable — see `blockers.md` for the exact action per route. The short version:
every contributor who submits their own reviewed games adds to the verified tier without any
credential sharing.

## Files

| File | Contents |
| --- | --- |
| `verified_chesscom_brilliants.jsonl` | 100 records from the published benchmark (phase 1) |
| `phase2_shared_review_examples.jsonl` | 7 records resolved from publicly shared review links (5 A2 + 2 B), stored separately |
| `phase3_shared_review_examples.jsonl` | 21 records from the forum corpus (4 A2 + 17 B), stored separately |
| `phase5_new_examples.jsonl` | the phase-5 addition (1 B) with its discovery rationale |
| `phase5_blog_discovery.md` | how member-blog bodies are delivered, and why they yield no labels |
| `phase5_video_evidence.md` | seven video candidates examined; why none is usable |
| `phase5_search_discoveries.md` | search-index discoveries, the `move=0` guard, yield arithmetic |
| `phase5_intake_test_report.md` | the browser form + CLI tested end to end, with defects and limits |
| `phase6_evidence_audit.jsonl` / `.md` | the adversarial audit of all 28 non-benchmark records, decision by decision |
| `raw/phase6_change_ledger.json` | the record-by-record change ledger (`B→A2` ×3; nothing removed) |
| `phase6_intake_test_report.md` | intake v2 driven with real clicks/typing: 11 passes, 3 defects found and fixed, 4 checks unverified |
| `phase6_hosting_recommendation.md` | five hosting options compared; one recommended; what deployment would require |
| `phase6_validation_report.md` | independent post-change validation of the dataset and the intake artifacts |
| `contributions/launch/` | the phase-6 launch package — **UNPOSTED**, with the approval each draft needs |
| `contributions/final/` | the phase-5 ready-to-post requests, superseded by `contributions/launch/` |
| `phase4_recovered_examples.jsonl` | phase-4 audit: the 10 records recovered, the 1 removed, and why |
| `phase4_evidence_audit.md` | per-record audit of all non-benchmark records, contradictions found, tier rules enforced |
| `phase4_contribution_opportunities.md` | ranked communities, yields, and what each draft asks for |
| `contributions/drafts/` | six platform-specific request drafts — **all UNPOSTED** |
| `intake/index.html` | self-contained submission form (inlined chess.js, in-browser PGN replay, board preview, draft id, clipboard fallback). Always offline. |
| `intake/template.html`, `intake/app.js` | form sources; `npm run intake:build` emits the single file |
| `intake/server/` | tested Worker + R2/D1 schema; `wrangler.test.toml` runs it locally — **not deployed** |
| `scripts/intake_admin.mjs` | reviewer workflow: sync, show, board replay, approve/downgrade/reject, export |
| `phase7_contributor_examples.jsonl` | approved, human-reviewed contributor records (currently empty) |
| `phase7_backend_test_report.md` | the Worker executed locally: 33 backend checks |
| `phase7_security_test_report.md` | requirement-by-requirement security evidence and residual risks |
| `phase7_end_to_end_report.md` | browser → backend → review → export → validation, with hashes and cleanup |
| `phase7_deployment_checklist.md` | resources, secrets, migrations, rollback, backup, costs, approvals |
| `INTAKE-PARKED.md` | phase-7 handoff: what exists, what is deployed (nothing), how to resume |
| `CLASSIFIER-IMPROVEMENT.md` | detector evaluation on 19 annotated games + the 100-record holdout, and the triage change |
| `raw/annotated_1qschool1/` | 19-game calibration corpus, stated stat tables, label-coverage audit, machine evaluation |
| `scripts/classifier_lib.mjs` | frozen v2 gates, SEE/feature extraction, v3 strict gate and ranking score |
| `submissions/` | contributor queue: one directory per submission, pending until human review |
| `PHASE3-REPORT.md` | phase-3 measurement: pages, links, pin rate, yield per channel, and the record audit |
| `phase3_unresolved_links.md` | every link that did **not** become a record, with the reason |
| `probable_chesscom_brilliants.jsonl` | currently empty (headers not fabricated; the file is present and validated) |
| `candidate_brilliants.jsonl` | 332 heuristic candidates, clearly non-Chess.com |
| `rejected_examples.jsonl` | empty — no source record failed validation |
| `PHASE2-REPORT.md` | phase-2 findings: every route tried, yields, artifact types, remaining obstacles |
| `raw/phase3/` | crawl checkpoint, archived forum HTML, resolve log, yield report |
| `CONTRIBUTION-REQUEST.md` | drafted contribution request + venue list (**not posted**) |
| `collection_manifest.json` | counts, dedupe stats, licensing, collection dates |
| `source_registry.json` | every route attempted, its HTTP outcome and what it did or did not contribute |
| `verification_report.md` | per-source findings and the full QA report |
| `blockers.md` | unresolved blockers + the precise action to resolve each |
| `validation_report.json` | machine output of the independent re-validation pass |
| `raw/` | untouched source artifacts (`chessigma_benchmark.json`, cached public API archives) |
| `evidence/` | access-probe JSON proving which endpoints are open or blocked |
| `scripts/` | reproducible collection, mining and validation |
| `contributions/` | submission format for voluntarily contributed review evidence |

## Reproduce

```bash
npm install            # chess.js only (see blockers.md re: Stockfish)
npm run collect        # re-fetch the published answer key, byte-exact
npm run probe          # re-measure the Chess.com access boundary
npm run phase2         # harvest shared review links + resolve them to records
npm run phase3:crawl   # resumable forum BFS (checkpointed; honours raw/phase3/STOP)
npm run phase3:resolve # rebuild post context offline, then resolve links to records
npm run phase3:report  # yield per channel + the unresolved/unpinnable list
npm run phase4:diff   # diff current records against the phase-3 baseline
npm run phase5:diff   # diff against the phase-4 baseline -> phase5_new_examples.jsonl
npm run phase6:audit  # re-run the adversarial evidence audit (writes the JSONL + ledger)
npm run phase6:apply  # apply those verdicts to the records (idempotent; re-run after any resolver run)
npm run intake:build  # rebuild intake/index.html + intake/public/ from the pinned chess.js
npm run intake:serve  # serve the standalone form at http://127.0.0.1:8788
npm run phase7:schema # create the local D1 tables for the intake service
npm run phase7:serve  # run the Worker at http://127.0.0.1:8787 (local D1 + R2)
npm run phase7:test   # 33 HTTP checks against the running Worker
npm run intake:admin -- list                       # review queue
npm run intake:admin -- sync --api http://127.0.0.1:8787 --token <admin token>
npm run intake:admin -- board SUB-xxxxxxxx
npm run intake:admin -- export
npm run intake -- --list                                    # submissions queue
npm run intake -- --file submission.json                    # ingest a submission
npm run intake -- --review SUB-xxxxxxxx --approve --reviewer me --checked-all
npm run mine           # screen public PGNs for sacrifice-shaped candidates (adds review_triage)
npm run eval:classifier # measure the detector on the benchmark holdout + annotated corpus
npm run build          # validate + emit all JSONL, manifest, source registry
npm run validate       # independent re-validation; exits non-zero on any defect
```
`node scripts/debug_move_param.mjs` reproduces the evidence that `move=` in a shared review URL is
0-based (so `ply = move + 1`).

`npm run all` chains the whole thing. Archives are cached under `raw/pubapi/`, so re-runs are cheap
and resumable.

## Verification tiers

* **`A2`** (`VERIFIED_CHESSCOM`) — credible second-party evidence names this move Brilliant, the game
  and move are matched unambiguously, and the PGN and exact ply replay legally. Two sub-sources: a
  published dataset of Chess.com's *stored* labels (phase 1), publicly shared Game Review deep links whose
  URL pins the ply and classification (phase 2), and a systematic forum crawl (phase 3). No record anywhere
  is above A2.
* **`B`** (`PROBABLE_CHESSCOM`) — a player asserts the badge and the ply is pinned, but the artifact
  showing the classification is missing.
* **`C`** (`CANDIDATE_ONLY`) — looks like a sacrifice to a heuristic. **Never** Chess.com evidence.
  Engine agreement is explicitly not proof and is never used to promote a record.
* **`REJECTED`** — duplicate, illegal PGN, wrong move, false attribution or contradictory evidence.

A1 (a first-party Chess.com API artifact) is **0 by construction**: the label endpoint returns 401
anonymously, so no record can reach it without a session.

Every record states its own `verification_status`, `verification_method` and `evidence_grade`.
Consumers should filter on `verification_status`, never on the file name alone.

## Record schema

One record per Brilliant move. Fields with no source value are `null` — never invented.

```jsonc
{
  "example_id": "ccb-a10d1c86e29a",          // stable: hash(game_key, ply, uci)
  "game": {
    "pgn": "...",                             // full PGN, verbatim from source
    "url": "https://www.chess.com/game/live/4544474758",
    "game_id": "4544474758",
    "game_kind": "live",
    "review_url": null,                       // no public review deep-link exists
    "white": "Parthenope", "black": "micheletumbarello",
    "white_rating": 1791, "black_rating": 1967,
    "time_control": "180", "date": "2020.02.28", "result": "1-0",
    "eco": "B01", "termination": "Parthenope won by checkmate"
  },
  "move": {
    "ply": 45, "move_number": 23, "side": "white",
    "san": "...", "uci": "...",
    "fen_before": "...", "fen_after": "...",
    "piece": "q", "is_capture": true, "capturable_after": true
  },
  "classification": {
    "label": "Brilliant", "platform": "chess.com",
    "origin": "chess.com Game Review stored classification",
    "source": "...", "source_id": "SRC-CHESSIGMA-BENCH",
    "verification_status": "VERIFIED_CHESSCOM",
    "verification_method": "structural re-validation of a published label dataset",
    "evidence_grade": "A2_second_party_published"
  },
  "evidence": { "url": "...", "data_url": "...", "artifact": "...", "retrieved_at": "...", "statement": "..." },
  "provenance": { "collected_at": "...", "collector": "...", "pipeline_version": "1.1.0", "raw_file": "..." },
  "dedup": { "game_key": "g_...", "example_key": "m_...", "position_key": "p_..." },
  "licensing": { "label": "...", "detail": "...", "redistribution": "...", "attribution": "..." },
  "evaluation_set_member": true,
  "usage_restriction": "Held-out evaluation set. Do NOT use as training data without explicit approval.",
  "notes": ["..."]
}
```

`ply` is **1-based** and counts half-moves from the start: `1.e4` is ply 1. This was not assumed —
it was determined empirically and cross-checked against a game whose Brilliant move is named on the
benchmark page itself (see `verification_report.md`).

## Duplicate handling

* **Games** — normalised PGN (players + date + result + movetext, case and comments stripped) hashed to
  `game_key`. A second game with the same key is rejected, not merged.
* **Moves** — `example_key = hash(game_key, ply, uci)`.
* **Positions** — `position_key = hash(FEN-without-clocks, uci)`, tracked separately so a repeated
  position is visible without being collapsed. The 100 verified examples occupy 96 unique positions
  (4 positions recur across different games).

## Evaluation-set warning

All 100 records in `verified_chesscom_brilliants.jsonl` are members of the **Chessigma Brilliant
Benchmark**. The 7 phase-2 and 21 phase-3/4/5 records are not, and are flagged accordingly. Because the benchmark is a published
evaluation set for brilliant-move *detectors*. They are flagged `evaluation_set_member: true` and carry
a `usage_restriction`. **Do not train a detector on them without explicit approval** — doing so
invalidates the benchmark. The raw source file `raw/chessigma_benchmark.json` is kept byte-exact and
untouched.

## Licensing and attribution

* **PGN game data** — public factual data from Chess.com's Published-Data API, which permits use with
  attribution, no abuse, and no claim of affiliation. This dataset is **not affiliated with, endorsed
  by, or connected to Chess.com**.
* **Move classifications** — Chess.com product data (Game Review labels). Treat as research use; do not
  present them as your own product feature.
* **Chessigma benchmark data** — the page publishes the JSON without an explicit license tag. That
  ambiguity is recorded in `collection_manifest.json → licensing_restrictions` and in `blockers.md`
  (B6). If you need to redistribute commercially, get written permission first.

## What this dataset is not

* Not a brilliant-move *detector* and not a training set for one.
* Not a substitute for Chess.com's labels: `candidate_brilliants.jsonl` is a work queue, and its
  precision is unknown and probably low (~7 moves per game — the heuristic is deliberately
  over-inclusive because it has no engine).
* Not static. Chess.com has revised its Brilliant algorithm more than once and says a move labelled
  Brilliant today may not be next year, so every record carries its collection date.
