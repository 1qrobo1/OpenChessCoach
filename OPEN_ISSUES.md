# Open issues

## Rating pilot low-band coverage

**Status:** Open — revisit in a future session.

Phase-weighted CPL remains the best rating-estimation result so far; it
reduces the quiet-endgame distortion seen in the reference games. It is still
not close to beta-ready: the eight-player validation had only one estimate
within ±150 of the Chess.com estimate, and the low-band comparisons are
censored below the pilot's 800 floor.

The accuracy-based pivot did not improve coverage. In that validation, Game 2
mapped above the lookup's upper range (`>2399`), while Games 3 and 4 remained
below its lower range (`<800`); none of the eight estimates was within ±150.
The rating-estimate feature should be treated as an open research problem, not
a quick-fix calibration task.

Move classification is a separate feature and is in substantially better
shape; it appears close to the current beta bar, subject to its own validation.
Do not hold that assessment hostage to the rating-estimate research gap.

**Follow-up:** Revisit rating estimation with a broader research and evaluation
plan, including adequate coverage below 800 and better reference validation.
Treat censored lookup bounds as boundaries, not precise point estimates.

## Deferred engineering items

### Review memoization and concurrency

**Status:** Open — needs a before/after run on the fixtures before merging.

`apps/api/src/review.js` analyzes every ply sequentially (two searches per ply:
before + after), and each interior position is analyzed twice (`after` of ply N
equals `before` of ply N+1). Combined with the per-position `Clear Hash`, reviews
spend roughly 3–4x the necessary engine time. Planned change: memoize searches by
`fen|depth|multiPv` and run the per-ply loop through `work-queue.js` with bounded
concurrency plus shutdown-on-disconnect signals. Needs fixture parity checks to
confirm no classification drift and to measure the actual speedup.

### Fetch timeouts in the web API client

**Status:** Resolved — `fetchWithTimeout` plus per-endpoint `REQUEST_TIMEOUTS`
now cover review/analyze/stream-connect in `apps/web/src/api/client.js`.

`apps/web/src/api/client.js` has no overall timeouts on `/api/review`,
`/api/analyze`, or the analysis stream — a wedged API leaves the UI spinning
forever. Add `AbortSignal.timeout`-based deadlines per endpoint class.

### Review library persist ordering

**Status:** Open.

`apps/web/src/state/library.js` `persistLibrary` can still overlap: IndexedDB
transactions auto-serialize individual writes, but concurrent `persistLibrary`
calls race on transaction start order via `openReviewDatabase`, so an older
snapshot can land last. Promise-chain serialization remains the planned fix.

### Partial results on engine failure

**Status:** Open.

A single engine failure aborts an entire in-flight review and discards all
completed plies; the route maps errors to 503 by regex on the message text.
Capture per-move failures into the record stream and return partial results;
propagate a typed error code from the engine layer instead of matching messages.

### Input size caps

**Status:** Open — partially resolved.

PGN bodies and game counts on `/api/import/pgn` and `/api/puzzles/generate` are
now capped (413 responses), and upstream import streams are size-capped via
`readCappedText`. Remaining: the records path of `/api/puzzles/generate` still
needs its own size cap.

### SSE heartbeat

**Status:** Resolved — `/api/analyze/stream` emits `: ping` keepalives
(`SSE_HEARTBEAT_MS`, configurable) and is covered by a passing test.

`/api/analyze/stream` sends no keepalive comments, so intermediaries may idle-kill
long analyses. Add a ~15 s `: ping` heartbeat cleared on close.

### Import origin check

**Status:** Resolved — the Chess.com import route asserts each archive URL's
origin is `https://api.chess.com` before fetching, with a passing test.

The Chess.com import route fetches archive URLs verbatim from the upstream JSON.
Assert each URL's origin is `https://api.chess.com` before fetching.

### Chess.com rating curve weakness, 1000–1199

**Status:** Open — research.

The Chess.com calibration curve is weak in the 1000–1199 band; estimates there
should not be trusted beyond the reported interval until refit with more reference
games.

### Accuracy vs. Chess.com gap

**Status:** Open — research.

Internal accuracy numbers and Chess.com's Game Review accuracy diverge
systematically; the gap is documented but not yet reconciled. Related to the
rating-estimation research gap above.

### Work-queue first-rejection waste

**Status:** Open.

`apps/api/src/work-queue.js` (~lines 8–16): on first item rejection,
`Promise.all` rejects but surviving workers keep draining the queue. Add a
cancellation hook so remaining workers stop once one item fails.

### Bot move route lacks a request deadline

**Status:** Open.

`apps/api/src/server.js` bot route (~lines 81–89): worst case ~4 engine
searches with no overall deadline, so a wedged search can hold the request
indefinitely. Add a request-level deadline.

### Coach replies trust client-supplied records

**Status:** Open.

`apps/api/src/server.js` local coach (~lines 486–501): replies trust
client-supplied records — missing `san`/`moveNumber` render "undefined" into
prompts and replies. Validate the record shape before building coach prompts.

### Upstream JSON parsed before status check

**Status:** Open.

`apps/api/src/server.js` (~line 145): `response.json()` runs before the `ok`
check, so HTML error bodies (e.g. 429) throw with misleading messages. Check
`response.ok` before parsing.

### Engine batch-queue throughput under load

**Status:** Open.

`apps/api/src/engine.js` (~lines 313–331): under sustained interactive demand
the batch queue gets ~1 of 4 slots. Acceptable, but documented so the tradeoff
is deliberate.

### Review accuracy vs ACPL book-move consistency

**Status:** Open.

`apps/api/src/review.js` (~lines 90–91): ACPL excludes book moves but
`lichessGameAccuracy` is computed without the book-move exclusion, so the two
summary metrics use slightly different move sets. Changing this shifts
user-visible accuracy numbers, so it needs a deliberate decision.

### Bot persona mistake diversity

**Status:** Open.

`apps/api/src/bot.js` (~line 119): only the best move plus 2 random
alternatives are evaluated per move, capping beginner-persona mistake realism.
Design note for a future persona-quality pass.

### Web client request deduplication

**Status:** Open.

`apps/web/src/api/client.js` has no in-flight map, so a rapid double-submit of
the same `/api/review` body runs duplicate engine work. Dedup must be designed
around caller abort signals — a shared in-flight promise needs signal-aware
rejection so aborting one caller does not fail the other.

### App state cascade re-renders

**Status:** Open.

`App` in `apps/web/src/main.jsx` still holds 20+ `useState` hooks; any
toast/message/batch update re-renders the whole tree. Planned: split
library/training/UI state into contexts with selector-style subscriptions.

### Missing prop validation in web components

**Status:** Open.

There are no prop-types or TypeScript across `apps/web/src` components, so
malformed props surface as runtime errors. Planned: prop-types as a quick
pass, TypeScript as the durable fix.

### No per-page error boundaries

**Status:** Open.

A rendering error in any page component (e.g. chess.js throwing on an invalid
FEN) takes down the whole app. Wrap each page in an error boundary with a
recovery fallback.

### Woodpecker pool normalization blocks the main thread

**Status:** Open.

`normalizePublicWoodpeckerPuzzles` (`apps/web/src/state/training.js`) replays
every puzzle through chess.js on the main thread whenever the pool refreshes.
Planned: normalize in a Web Worker or cache normalized positions in IndexedDB.

### Opening explorer request deduplication

**Status:** Open.

Rapid FEN changes in `OpeningExplorerPanel` (`apps/web/src/pages/openings.jsx`) issue
overlapping explorer requests. An in-flight cache keyed by fen+database would
cut duplicate calls.

## External reference review (Chesskit, Wintrchess)

**Status:** Tracked — full analysis in `docs/reference-comparison.md`.

Chesskit and Wintrchess were evaluated as reference baselines (both GPL-3.0, cloned read-only into
the gitignored `references/` directory, branches preserved). No reference code was copied. The
comparison found that OpenChessCoach leads on engine lifecycle, search memoization, classification
verification, input hardening and tests (21 test files against zero in either reference), and trails
on review-surface features and opening data.

**Identity caveat:** the request named WintrChess and ChessItUp. WintrChess matches the clone, but
Chesskit is not Chess It Up — `chessitup.com` is a separate product with a different grading scheme
and no public repository, so the evaluation above is a substitute baseline. See
`docs/reference-comparison.md` §"Reference identity check".

### Shipped

- **Annotated PGN export.** `packages/chess-core/src/pgn.js` (`toAnnotatedPgn`) writes headers,
movetext, standard NAGs and classification comments, with line wrapping and SetUp/FEN handling.
Exposed as *Export PGN* on the review summary (clipboard, with a file-download fallback). Covered
by `packages/chess-core/test/pgn.test.js`.

### P0 — next

- **Emit `brilliant` and `miss`.** The review UI already renders both and the summary table reserves
two permanently-zero rows. Wintrchess's candidate gate plus piece-safety/trapped-piece geometry is
the model: implement independently and validate against a fixture set per
`docs/beta-readiness-plan.md` before enabling by default. Do not move existing thresholds.
- **Terminal-position short-circuit.** Synthesize `#M0`/draw evaluations for checkmate and stalemate
instead of spending an engine search on a ply the engine reports at depth 0.

### P1

- **Engine-lines panel.** `record.engineBefore.alternatives` (MultiPV 3) is already in every review
payload but never rendered. Show ranked lines via `sanForUci`, with click-to-play.
- **Evaluation bar and captured material.** `expectedScoreForColor` and `classification.beforeCp`
already supply the numbers; only presentation is missing.
- **FEN-keyed opening index.** Replace `bookOpeningName`'s linear SAN-prefix scan with an exact
position lookup so positions beyond the book also get a name. Build the table independently; do not
import the reference JSON files (undocumented upstream provenance).

### P2

- **Optional cloud-eval fast path**, off by default and clearly disclosed (privacy policy §10).
- **`UCI_Elo`-limited sparring** as an additional persona dimension alongside tilt.
- **Persistent variation tree** (Wintrchess `StateTreeNode`/`AnalysisSession` model) — an
architecture change, not a patch.
- **Web in-flight request deduplication** (see the entry above; needs signal-aware sharing).
