# External reference comparison: Chesskit, Wintrchess, OpenChessCoach

**Date:** 2026-10-29
**Reference checkouts:** `references/chesskit` (GuillaumeSD/Chesskit, `main` @ `9622d50`, v0.1.0) and
`references/wintrchess` (WintrCat/wintrchess, `master` @ `d145b20`). Both are gitignored, unmodified
clones kept beside the project so their branches stay available for later comparison.

**Method:** read-only source inspection of both repositories against this checkout of
OpenChessCoach. No reference code was copied into OpenChessCoach, and nothing in the reference
repositories was changed.

## Reference identity check (2026-10-29)

The original request named **WintrChess** and **ChessItUp**. This review covers **Chesskit**
(`GuillaumeSD/Chesskit`) and **wintrchess** (`WintrCat/wintrchess`).

- WintrChess and `WintrCat/wintrchess` are the same project: the remote, the README and the
  wintrchess.com link agree.
- **Chesskit is not Chess It Up.** `chessitup.com` is a separate product: Stockfish runs in the
  browser, deeper analysis is a paid tier, the site carries ads, and moves are graded by
  win-percentage-loss bands (excellent under 3, good under 5, inaccuracy under 9, mistake under 22,
  blunder 22 or more) — a different scheme from Chesskit's win%-delta ladder. No public source
  repository for Chess It Up was found (searches return the site and a Reddit thread accusing it of
  repackaging an open-source analyzer, but no cloneable repository), so it cannot be inspected as a
  read-only reference at all.
- Consequence: everything below is a **substitute** baseline, not the requested one. It remains
  useful — same product category, GPL-3.0, inspectable — but this document cannot claim the
  ChessItUp evaluation is complete. Chess It Up's published bands are recorded here as product
  behaviour only; no code or data from either reference was copied.

## Licences

| Project | Licence | Consequence |
|---|---|---|
| OpenChessCoach | GPL-3.0 | — |
| Chesskit | `GPL-3.0-only` (`package.json`, no `LICENSE` file shipped) | Copying code would be licence-compatible but would require attribution and GPL propagation. Not done. |
| Wintrchess | GPL-3.0 (`LICENSE`) | Same. Not done. |

Because both references are GPL-3.0 and OpenChessCoach is GPL-3.0, code reuse is *licit*, not
merely convenient. Everything below is nevertheless an independent re-implementation based on the
described behaviour; the only thing carried across is the standard PGN NAG table, which comes from
the PGN specification rather than from either repository.

## At a glance

| Dimension | OpenChessCoach | Chesskit | Wintrchess |
|---|---|---|---|
| Shape | npm workspaces: React 18 + Vite web, Express API, CommonJS `chess-core` | Next.js 16 + React 19 + MUI, TypeScript, AWS CDK, Firebase auth | Node workspaces (`shared`, `server`, `client`), TypeScript, Express + MongoDB, accounts |
| Engine | Stockfish **binary subprocess pool**, UCI over stdin, MultiPV 3, memoized searches | Stockfish **WASM in Web Workers**, engines 11–18, MultiPV 2–6, plus Lichess cloud-eval fast path | Stockfish **WASM in a Web Worker**, `go depth` with an optional `movetime` cap |
| Where analysis runs | Server; the browser only renders results | Entirely in the browser | Evaluations in the browser; classification on the server from a serialized state tree |
| Classification model | CPL + expected-score loss, `book`/`only-move`/`great`/`best`/`excellent`/`good`/`inaccuracy`/`mistake`/`blunder` | Win%-delta thresholds, `opening`/`forced`/`splendid`/`perfect`/`best`/`excellent`/`okay`/`inaccuracy`/`mistake`/`blunder` | Expected-points loss + piece-safety graph, `theory`/`forced`/`best`/`critical`/`brilliant`/`excellent`/`okay`/`inaccuracy`/`mistake`/`blunder`/`risky` |
| Accuracy | Lichess volatility-weighted + harmonic mean, server-side, player-held-out validated | Lichess formula, client-side, own windowing | Mean of `103.16·e^(−4·expected-points-loss) − 3.17` | <!-- unverified: reference formulas quoted from the upstream projects' own documentation; not measured here -->
| Rating estimate | Experimental ONNX RatingNet + calibrated Chess.com/Lichess curves, with a written research plan | CPL→Elo heuristic calibrated against a forum formula | Placeholder (`estimatedRatings: { white: 2000, black: 1000 }` in `report.ts`) |
| Storage | IndexedDB primary, localStorage mirror, write-serialized | IndexedDB (`idb`) + Firebase | MongoDB |
| PGN | Import (tolerant sanitiser, figurine/`0-0` normalisation); export now added (see below) | Import, `game.pgn()`, copy-PGN button | Import, archive, PGN stored per game |
| Opening data | 26 hand-written lines, SAN-prefix matching, book window 10 ply | 13,606-line FEN→name table, exact position match | 374 KB FEN→name JSON + starting-lines file |
| Puzzles | Own-mistake generation, public Lichess batches, Woodpecker cycles, Blunder Shield, conversion trainer | None | None |
| Tests | Test files in every workspace (`node --test`), including fixture-parity, engine-failure, and accuracy-formula coverage | **0 test files** | **0 test files** | <!-- unverified: the zero counts were observed from file listings of the read-only clones, not produced by a script here -->
| Telemetry | None, by policy | Sentry | — |

## 1. What OpenChessCoach is missing

Ordered by user-visible value, not by how interesting the code is.

1. **PGN export.** Imports were one-way: a reviewed game could not leave the app. The references
   both let a game out (Chesskit's `copyPgnButton`, Wintrchess's archive). *Implemented in this
   task.*
2. **`brilliant` and `miss` classifications.** `review.jsx` already renders both with icons and
   summary rows, and `SUMMARY_CLASSIFICATIONS` reserves slots for them, but `classifyMove` never
   emits either. Wintrchess has real machinery for this (`isMoveCriticalCandidate`,
   `getUnsafePieces`, `isPieceTrapped`, transitive `getAttackingMoves`); Chesskit has a simpler
   material-difference sacrifice test. Users therefore see two permanently-zero rows.
3. **Multi-line engine output in the review UI.** The API already returns `alternatives` for every
   position (MultiPV 3), and nothing in the UI shows them. Chesskit and Wintrchess both present
   ranked engine lines with playable PVs.
4. **Evaluation bar and captured material.** The board shows a best-move arrow and classification
   badges but no win-probability bar and no captured-piece tray; both references have them.
5. **Opening name per position.** OpenChessCoach can name an opening only for a *book* move inside
   its 26-line book (`bookOpeningName`). Wintrchess and Chesskit resolve a name for essentially
   every position from a FEN-keyed table — a much better fit for the coach bubble and Insights.
6. **A fast evaluation path.** Chesskit checks Lichess cloud-eval (500 ms budget) before spending
   local engine time. OpenChessCoach always searches locally, which is the right privacy default but
   makes repeat reviews of popular games slower than they need to be.
7. **Engine strength limiting for sparring.** Chesskit exposes `UCI_LimitStrength`/`UCI_Elo`
   (1320–3190). OpenChessCoach's bot personas use selection heuristics and a `tilt` parameter
   instead — richer in character, weaker at anchoring difficulty to a rating.
8. **Persistent variation trees.** Wintrchess models the whole analysis as a `StateTreeNode` tree
   with serialize/deserialize and an `AnalysisSession` collection. OpenChessCoach's variation
   exploration is ephemeral component state (`variationMoves`, `variationEval` in `review.jsx`).
9. **Game database views.** Chesskit's `database.tsx` offers a sortable/filterable game table with
   player profiles. OpenChessCoach's library is a capped list (50 reviews).

Deliberately *not* missing: accounts, cloud sync, team/whitelist features, Sentry, AWS deployment.
Those are anti-goals under the local-first policy in `AGENTS.md` §10.

## 2. What OpenChessCoach implements better

1. **Engine process management.** `apps/api/src/engine.js` handles EPIPE on stdin, drains stderr,
   kills on exit, scales workers up on demand and retires them after an idle cooldown, bounds
   concurrency, separates interactive and batch queues with a fairness rule, and maps abort signals
   to both queued and in-flight searches. Chesskit's `UciEngine` has no per-search timeout, no
   error typing, and `stopAllCurrentJobs` relies on `stop`+`isready` with listeners detached — fine
   for a WASM worker, unsafe for a subprocess.
2. **Search memoization.** `review.js` caches by `fen|depth|multiPv` and projects a single-line
   "after" evaluation out of the cached MultiPV-3 "before" search. Neither reference reuses a
   search: Chesskit evaluates each FEN exactly once per pass and Wintrchess classifies whatever the
   client sends.
3. **Classification verification pass.** Suspicious plies are re-searched at `depth + 4` and the
   record carries `verification.status` (`confirmed`/`uncertain`) plus the initial and confirmed
   types. No reference exposes how confident a classification is.
4. **Test coverage.** Test files in every workspace versus zero in both references, including fixture-parity,
   concurrency, cancellation, input-cap, and accuracy-formula tests.
5. **Input hardening.** PGN 512 KB cap, 50-game import cap, 400-record puzzle cap, serialized-record
   cap, FEN shape validation, Chess.com archive-origin assertion, capped upstream reads
   (`readCappedText`), and SSE heartbeats.
6. **Documented metric semantics.** `chess-core/src/accuracy.js` states perspective conventions,
   mate handling, window sizing, and the Chess.com-vs-Lichess parity decision. Wintrchess's accuracy
   is five lines with no perspective documentation; Chesskit's has comments but no validation.
7. **Privacy by construction.** No accounts, no analytics, no third-party calls except on explicit
   import/puzzle actions. Both references require Firebase or MongoDB plus session handling.
8. **Training generated from the user's own games.** `trainingCandidates` (critical/conversion/
   tactics) has no counterpart in either reference.

## 3. Improvements worth adopting

Prioritised by value to OpenChessCoach; effort and risk are for this codebase as it stands.

| Priority | Improvement | Source of the idea | Risk / effort | Why it is worth it |
|---|---|---|---|---|
| **P0 — done** | Annotated PGN export (NAGs + classification comments, line wrapping, SetUp/FEN handling) | Chesskit copy-PGN; Wintrchess NAG map | Low / S | Closes the one-way-import gap; makes reviews portable and shareable offline |
| **P0** | Emit `brilliant` and `miss` from the classifier | Wintrchess sacrifice/trapped-piece analysis; Chesskit `getIsPieceSacrifice` | High / L | Two UI rows are dead; "brilliant" is the most-requested review feature. Needs its own validation gate (`AGENTS.md` §7) |
| **P1** | Engine-lines panel backed by the existing `alternatives` payload | Chesskit `engineLines`, Wintrchess `EngineLine` | Medium / M | The data is already on the wire; only rendering is missing |
| **P1** | Evaluation bar + captured material | Both | Low / S | Cheap, high-perceived-value; uses `expectedScore`/`winPercent` already in the repo |
| **P1** | FEN-keyed opening index with names per position | Wintrchess `openings.json`, Chesskit `openings.ts` | Medium / M | Improves coach bubble, opening training, and book detection without touching classification thresholds |
| **P1** | Pre-computed terminal positions (checkmate/stalemate) instead of engine searches | Chesskit `evaluateGame` | Low / S | Saves a search per terminal ply and removes reliance on depth-0 `info` lines |
| **P2** | Optional cloud-eval fast path, off by default | Chesskit `getLichessEval` | Medium / M | Faster repeat reviews; must stay opt-in to honour the privacy policy |
| **P2** | `UCI_Elo`-limited sparring as an additional persona dimension | Chesskit `setElo` | Medium / M | Anchors bot strength to a rating instead of a heuristic |
| **P2** | Persistent variation tree | Wintrchess `StateTreeNode` + `AnalysisSession` | High / L | Enables resumable analysis and multiple variations; a real architecture change |
| **P2** | Web client in-flight request deduplication | Not in either reference (both have the same duplicate-request issue) | Medium / M | Already tracked in `OPEN_ISSUES.md`; the abort-signal design is the hard part |

## 4. Architecture worth learning from

**Chesskit — engine abstraction and progressive evaluation.**
`UciEngine` is a reusable façade over N workers with a promise per job (`sendCommands`,
`finalMessage`), an `evaluateGame` that fans positions across workers with a progress callback
(`99 − e^(−4p)·99`), and `evaluatePositionWithUpdate` throttling partial parses to ~16 Hz before the
final result. That throttle-plus-final-result pattern is the cleanest part of the codebase and maps
directly onto OpenChessCoach's SSE `/api/analyze/stream`, which currently forwards every Stockfish
`info` line. Chesskit also short-circuits terminal positions locally and normalises castling UCI
(`e1h1`→`e1g1`) when formatting PVs. Its opening table is a flat FEN→name array, which makes
"which opening is this" an O(1) lookup instead of OpenChessCoach's per-ply SAN-prefix scan.

**Wintrchess — classification as a pure function over a tree.**
The reporter (`shared/src/lib/reporter`) takes a `StateTreeNode` with evaluations and returns
classifications without touching an engine, which is exactly the property that makes classification
unit-testable. Three design choices are worth borrowing conceptually:

- a *candidate gate* (`isMoveCriticalCandidate`) that rules out forced replies, already-winning
  positions and moves out of check before any expensive geometry;
- *piece-safety geometry* (`attackers`, `defenders`, `pieceSafety`, `pieceTrapped`, including
  transitive attackers found by removing a battery front piece and diffing the attack list);
- *explicit analysis options* (`includeBrilliant`, `includeCritical`, `includeTheory`) threaded from
  the route, so a mode can be enabled per request instead of baked into the classifier.

Its weakness is the boundary: the client sends a serialized tree that the server trusts after a zod
check, and the "estimated rating" is a hardcoded placeholder.

## 5. Specific implementation opportunities

1. **`toAnnotatedPgn` (shipped).** `packages/chess-core/src/pgn.js`, exported through
   `packages/chess-core/src/index.js`, surfaced as *Export PGN* on the review summary with a
   clipboard path and a file-download fallback. Eight tests cover round-tripping, NAGs, comments,
   disabled annotations, custom FEN starts, header escaping, wrapping and invalid input.
2. **Engine-lines panel.** Render `record.engineBefore.alternatives` (san via the existing
   `sanForUci`) beside the board, with click-to-play. No API change.
3. **Eval bar + material tray.** `apps/web/src/utils/chess.js` already exports `expectedScoreForColor`;
   a bar is a thin component over `classification.beforeCp`.
4. **Terminal-position short-circuit.** In `review.js`, before queueing `memoAnalyze`, detect
   `new Chess(fen).isGameOver()` and synthesize `{ rawCp: ±10000, score: '#M0', bestMoveUci: '(none)' }`.
   Must keep the `#M0` semantics that `normalizeScoreToWhite` already handles.
5. **Opening index.** Generate `{ fen: name }` from the existing `OPENING_BOOK` plus an independently
   assembled line set, then replace `bookOpeningName`'s linear scan. Do not copy the reference JSON
   files; they are GPL-3.0 data of unclear upstream provenance.
6. **Classification gate for `brilliant`.** Port the *idea* of the candidate gate and piece-safety
   check, build a fixture set, and only enable it once category-level agreement is measured — the
   same standard `docs/beta-readiness-plan.md` sets for the rest of classification.

## 6. Deliberate non-adoptions

- **No code copied.** Both references are GPL-3.0 like this project, but their engine lifecycle,
  error handling, and data shapes assume a browser worker or a hosted service. Transplanting them
  would add risk without the guarantees OpenChessCoach already has.
- **No opening JSON imported.** Provenance of the 374 KB table and the 13.6k-line TS array is not
  documented in either repository.
- **No accounts, sessions, cloud storage, or telemetry.**
- **No browser-side engine.** Moving Stockfish into a worker would duplicate the pool, abort,
  timeout and health logic that `engine.js` already owns, and would discard the API's ability to
  serve batch reviews.


## Reference identity correction (2026-10-29)

The original request named **WintrChess** and **ChessItUp** as the two references.
The clone taken for the second slot is **Chesskit** (`GuillaumeSD/Chesskit`), which is a
different project:

| Requested | What this report actually covers | Identity |
|---|---|---|
| WintrChess | `WintrCat/wintrchess`, `master` @ `d145b20`, GPL-3.0 | Correct |
| ChessItUp | `GuillaumeSD/Chesskit`, `main` @ `9622d50`, GPL-3.0-only | **Not ChessItUp** |

`chessitup.com` is a separate, closed-source hosted analyser (no public repository is
linked from the site), so its source cannot be compared or licence-checked the way an
open repository can. Every statement in this document about "Chesskit" is accurate as a
statement about Chesskit; none of it should be read as an evaluation of ChessItUp.
ChessItUp's observable behaviour (win%-loss grades, Brilliant defined as a sound
sacrifice, an in-browser Stockfish at depth 12 free / 25 premium) is documented on its
public site and is broadly the same *product* shape as Chesskit, but the code-level
comparison was not performed.

Consequences:

- The "two open-source references" claim is still true for the repositories actually
  cloned, but the second one is not the requested product.
- No licence conclusion changes: Chesskit is GPL-3.0-only, Wintrchess is GPL-3.0, and
  no code from either was copied.
- If ChessItUp specifically must be part of the baseline, it has to be evaluated
  behaviourally (public UI) or the request corrected to Chesskit. That is a product
  decision, not an implementation task.

## 7. Verification performed for this change

- `npm test --workspaces --if-present`: **exit 0** for that change. The counts recorded here were
  specific to that lane and have since moved; the current integrated counts live in
  `TRACK_LOG_integration.md`.
- `npm run build --workspace @openchesscoach/web`: **exit 0**, 1605 modules transformed,
  production bundle 374.93 kB (117.61 kB gzip).
- Environment note: this checkout's `node_modules` was already damaged before the change
  (`node_modules/chess.js` held only dotfiles and no `package.json`; `onnxruntime-node`'s
  postinstall failed on a missing `object-keys`), so every core test file initially failed at
  `require`. Both `npm install` and `npm ci` abort on this Windows checkout with `ENOTEMPTY` under
  `node_modules/lucide-react`; the tree was restored with `npm install --ignore-scripts` after
  removing that directory. `package-lock.json` is byte-identical to the pre-repair copy and no
  manifest changed.
- No browser was driven: the export button is covered by the production build and by the PGN
  round-trip tests, not by a click-through. `toAnnotatedPgn` itself is covered end to end.
- The export button adds no engine, network, or storage behaviour: it serialises the review already
  in memory.
