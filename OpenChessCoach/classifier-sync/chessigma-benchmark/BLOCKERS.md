# Unresolved blockers

Ordered by how much they limit the dataset. Each has the precise action that would close it.

## B1 — 888 verified examples missing: Chess.com review labels are session-gated
**Severity: blocks the 1,000 target.** (888 remained after phase 2 added 5 A2, phases 3–4 added 4 A2 +
13 B, and phase 6 reclassified 3 B as A2. Phase 2 measured 5 A2 per 66 links, ~7.6%; phase 3 measured 11 records per 620 crawled
pages, 1.77 per 100 pages — see `PHASE3-REPORT.md` §1. Both routes plateau at the same place: a ply has
to be pinned by a `move=` parameter, and only ~16% of shared links carry one.)

Every route to a *first-party* label ends at the same wall. The endpoint the Chess.com web client uses
to load a finished game's Game Review returns, anonymously:

```
GET https://www.chess.com/callback/analysis/game/live/{game_id}
401 {"message":"Access not authorized"}
```

No public API field carries per-move classifications (`/pub/player/...` has game-level `accuracies`
only), PGN export carries only `{[%clk]}` comments, and the server-rendered game page contains
feature-flag names, not review data. Reproduce with `npm run probe`; evidence in `evidence/`.

**Why this cannot be worked around:** the labels are Chess.com product data behind an authenticated
entitlement. Scraping around it, forging a session, or sharing credentials would breach Chess.com's
terms, and this project will not do that.

**Precise action to resolve — any one of these, in order of practicality:**

1. **Contributor route (scales to 1,000+, needs no authorization).** Anyone with a Chess.com account
   that has run Game Review exports their own reviewed games using `contributions/README.md`. Each
   submission adds a `VERIFIED_CHESSCOM` record. The per-contributor yield is **not** known: the 100
   benchmark games were curated to one Brilliant each, so they say nothing about the rate in a normal
   archive (the publisher's wider pull found 671 in an undisclosed number of games). Measure it on the
   first few contributed archives before promising anyone a number. This is a community effort, not a
   solo one — the format and ingest pipeline are already built and validated.
2. **Written authorization from Chess.com.** Request read access to stored Game Review classifications
   for research, or an official data export. With it, the same pipeline ingests `A1` artifacts and the
   whole public corpus becomes verifiable.
3. **A Diamond account whose owner runs reviews and publishes the artifacts.** Same evidence path as
   (1), concentrated in one cooperative account. Still requires the owner's consent, never their
   password.

## B2 — Chessigma's wider 671-move collection is not published
**Severity: potentially +571 verified examples in one step (would exceed the target with B1-1).**

The benchmark page says the 100 were pinned "out of 671 brilliants in the wider pull we collected", but
the download endpoint serves only the 100, and nothing in `llms.txt`, the sitemap or the public API
exposes the rest.

**Precise action:** send the prepared request below to `https://www.chessigma.com/contact`. Ask only
for the wider pull *with its existing labels* (game id + ply per move), not for any internal detector.

> Subject: Research request — the wider 671-move Brilliant pull behind your benchmark
>
> Hello,
>
> I maintain an open research dataset of moves that Chess.com's Game Review classified as Brilliant,
> with full PGNs, exact 1-based plies and a documented verification status per record. Your benchmark
> page mentions that the 100 published moves were pinned out of 671 brilliants in a wider pull you
> collected, and that the download contains only the 100.
>
> Would you be willing to share the remaining ~571 examples in the same minimal shape as your public
> file — `{pgn, ply}` plus the Chess.com game id — with your existing Chess.com labels? I am not asking
> for anything about your detector, and I will cite the benchmark, keep your 100 untouched and
> separately flagged as a held-out evaluation set (I already do this), and publish the rest with
> attribution to Chessigma.
>
> If licensing makes that awkward, even a count plus the games' URLs would let me tell readers how much
> of the corpus is public.
>
> Thank you.

## B3 — No working engine: the npm Stockfish build hangs under Node
**Severity: degrades candidate quality; does not affect verified records.**

`npm i stockfish` installs a web-worker/WASM build that never answers `uci` when driven from a Node
process (verified: engine created, no `bestmove` within 40 s, process had to be killed). Candidates are
therefore produced by a static heuristic with **no** eval gate — 332 candidates from 49 games, i.e. ~7
per game, deliberately over-inclusive.

**Precise action:** install a native UCI binary (`stockfish` from a package manager, or a release binary
from the official repo) and add an eval gate to `scripts/mine_candidates.mjs`: keep a candidate only if
the played move is within ~30 cp of the engine's best at depth ≥ 16 and the position is not already
decisive. That should cut candidates by roughly an order of magnitude and make the queue actually
usable. This still cannot promote anything to `VERIFIED_CHESSCOM`.

## B4 — No fully independent second corpus to cross-check the answer key
**Severity: limits confidence in the verified tier to "one credible publisher".**

We cannot independently re-derive the check "is Chess.com's badge really on this ply", because that
requires the authenticated endpoint (B1). The ply convention was validated three ways and every move
replays legally, but the *label* itself rests on Chessigma's documented methodology.

**Precise action:** any second publisher of Chess.com stored labels — even 20 games — lets us measure
inter-publisher agreement. Until then, records are explicitly graded `A2_second_party_published` and no
stronger claim is made anywhere in this dataset.

## B5 — Screenshot evidence is not machine-verifiable
**Severity: caps contributor records at `A2`.**

A contributor's screenshot proves the badge to a human, not to the pipeline. `evidence.artifact` is
stored as a reference and the record is graded `A2_second_party_published`.

**Precise action:** if contributors can supply the review as structured data (the network response of
their own session, exported by them, containing classification per ply), the build script can compare
label and ply mechanically and grade those `A1`. That requires a contributed format, not new access.

## B6 — Chessigma's data licence is not stated
**Severity: blocks commercial redistribution of the 100.**

The benchmark JSON is published without an explicit license tag. It is recorded in
`collection_manifest.json → licensing_restrictions` and flagged in every record.

**Precise action:** ask in the same contact message as B2 for an explicit licence (e.g. CC BY 4.0) on
the benchmark file. Until answered, treat these records as research use only.

## B7 — Member blogs are readable but cannot carry a label
**Severity: closes a channel, does not block others.** Blog bodies are fetched by the page's own
JavaScript, so they are readable anonymously by rendering the page (`phase5_blog_discovery.md`). But the
pages examined link `/analysis/library/<id>` with no `move=`/`classification=`, and the public analysis
collection they resolve to shows the movetext with **no Game Review label and no game id**. The endpoint
that would return review data, `/callback/analysis/game/library/<id>`, answers `401 Access not authorized`.
No public JSON endpoint for blog bodies was found (nine candidates, all 404).

**Precise action:** nothing to do unless a blog post is seen linking a
`/analysis/game/<kind>/<id>?tab=review&move=N` URL — that shape is resolvable and should be fed to
`scripts/resolve_phase3.mjs`. Do not scale JS rendering of blogs without that signal.

## B8 — Browser downloads land as unsigned `.tmp` files (partly closed by the hosted path)
**Severity: cosmetic for most contributors; the clipboard path is the workaround.** Phase 6 reproduced the
phase-5 observation with the bytes confirmed: after a valid submission the browser wrote a **2,462-byte** file to
Downloads, but as `190ffebb-….tmp`, never as `submission-367243807-ply2.json`. The blob is correct — it matches
the clipboard byte count and the artifact the CLI imported.

**What is closed:** "copy submission JSON to clipboard" now works and reports the byte count (`copied 2462 bytes`),
so a contributor is not dependent on the file name.

**What remains:** a contributor who needs an actual file still gets a `.tmp` in this browser build. Do not tell
anyone to look for `submission-*.json` until this is retested on a normal desktop browser; point them at the
clipboard instead. The hosted path removes the problem entirely: the phase-7 browser run pressed **Send** and the
submission reached the Worker as `SUB-13ad9adf` without any file ever touching disk.

## B9 — Zero real contributions received
**Severity: blocks the contributor route entirely (B1-1).** `submissions/` is empty. Phase-6 test submissions were
deleted after the run and kept only as a fixture (`raw/phase6/fixture_submission/`). No community was contacted
and no draft was posted, so the pipeline has never carried a genuine contribution.

**Precise action:** approve and publish one launch draft (`contributions/launch/01-chesscom-forum.md`), answer the
replies, and ingest the first submission. Everything downstream of that is built and tested.

## B10 — The hosted drop is built and tested, but not deployed
**Severity: limits intake to people willing to post a reply.** Phase 7 executed the Worker locally with D1 and R2
and drove a browser submission through it (33/33 backend checks, full end-to-end run, `phase7_*` reports). What
is still missing is an approved, public deployment: no account, bucket, database or URL exists.

**Precise action:** follow `phase7_deployment_checklist.md` once the approvals in its §0 are given. Until then,
the standalone form plus a forum reply/email is the only delivery path, and every launch draft must ask for a
reply rather than link a dead URL.

**Also still missing (design, not deployment):** a read-only status page keyed by submission id. Today a
contributor learns the outcome only when the maintainer tells them.
