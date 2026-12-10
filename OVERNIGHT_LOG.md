# Overnight autonomous mission — progress log

## Environment

- Repository root: `C:/Base/OpenChessCoach` (confirmed via `git rev-parse --show-toplevel`).
- Shell: Windows PowerShell (`&&` separators unavailable; use `;`).
- Delegation: **unavailable** — no subagent runner tool exists in this environment.
  Specialist audits (A–F) are therefore performed sequentially by the lead and
  explicitly recorded as such.
- No lint or type-check scripts exist in any workspace `package.json`.
  Available commands: `npm test --workspaces --if-present`, `npm run build`
  (web/vite), workspace `node --test` suites.
- Protected paths (`packages/chess-core/data/`, `C:\Base\chess-data`): not
  accessed at any point.

## Baseline (before any modification by this session)

- `git status --short`: pre-existing staged and unstaged changes in 30 paths
  (engine.js, review.js, server.js, work-queue.js, chess-core/src/index.js,
  many tests, web pages/styles, OPEN_ISSUES.md, docs, plus `.tmp-*` probe
  scripts). All preserved; nothing checked out or reverted.
- `npm test --workspaces --if-present`: exit 0.
  - web: 2 tests, 2 pass, 0 fail
  - api: 65 tests, 65 pass, 0 fail
  - chess-core: 26 tests, 26 pass, 0 fail
- `npm run build` (web, vite): exit 0, built in ~4s.
- Known warnings: git LF→CRLF notices only.

## Important: state of reported defects at session start

The working tree already contains **unstaged implementations** for the five
reported chess-score defects (A–E), apparently from a prior session:

- A (terminal mate score): `apps/api/src/engine.js` accepts `info depth 0`
  lines without `pv`, maps `mate 0` to a lost score for the side to move,
  reports `(none)` best move.
- B (negative mate strings): `packages/chess-core/src/index.js`
  `normalizeScoreToWhite` handles `-M3` / `#M-3`.
- C (mate distance): both layers clamp long mates to a small same-sign edge
  (`Math.max(100, 10000 - distance * 100)`).
- D (fixtures): chess-core tests now include "classifies a delivered checkmate
  as a perfect move" and "does not penalize the winner for delivering
  checkmate in game accuracy".
- E (recheck warm): `apps/api/src/review.js` warms verification positions with
  a deduplicated MultiPV-3 pass before rechecks; covered by
  review-concurrency tests.

This session's job is therefore to **verify** these implementations against
the current code, close any residual gaps, and continue with additional
confirmed defects — not to re-implement them.

## Audit log (sequential specialist passes — delegation unavailable)

### A — Chess correctness
- Confirmed defect A fix present in `engine.js`: `info depth 0` lines accepted
  without `pv` (`(pv || Number(depth[1]) === 0)`), `mate 0` → `-10000` for the
  side to move, `bestmove (none)` accepted, per-search `linesByPv` reset
  (no stale reuse). Checkmate vs stalemate distinguished via mate score vs
  `cp 0`. Covered by engine tests ("resolves checkmated positions as lost and
  stalemated positions as equal", "keeps long forced mates on the winning
  side of the scale").
- Confirmed defect B fix present in `normalizeScoreToWhite`: sign parsed from
  the correct capture group; `-M3` / `#M-3` → negative White-oriented score.
- Confirmed defect C fix present in both layers: `sign * Math.max(100, 10000 - 100*distance)`
  keeps long forced wins positive and forced losses negative (monotonic, no
  sign inversion). Documented asymmetry noted below in "Known limitations".
- Confirmed defect D fixtures present: checkmating move classified as
  "perfect"; game accuracy excludes mate-delivery CPL penalty. The old CPL-cap
  fixture that used an unrealistic post-mate zero evaluation was replaced by
  realistic missed-mate scenarios in prior-session work (verified passing).
- Confirmed defect E optimization present in `review.js` and fully covered by
  `review-concurrency.test.js` (adjacent and nonadjacent rechecks, expected
  search-count assertions, sequential-reference parity test). Not modified.

### B — API and job reliability
- `/api/dna` threw on `reviews: [null]` / `{records:[null]}` → opaque 500.
  **Fixed this session**: boundary validation returns 400 with clear messages;
  `openingRecords` uses `Array.isArray` guard. Regression test added
  (server-caps, "dna rejects malformed review payloads instead of crashing").
- `/api/training/shield` ran up to 50 engine searches with no disconnect
  handling; an aborted client left searches grinding against a dead
  response. **Fixed this session**: shared `AbortController` +
  `res.on('close')` → `analyze(..., controller.signal)`, matching the
  established pattern in `/api/bot/move` and `/api/review`. Regression test
  added (real engine, polls `/api/health` until workers free; passes in ~4s).
- Prior-session fixes already present and passing: bot-move timeout +
  disconnect abort, puzzles/generate caps + shape validation, puzzles/public
  HTML error-body handling, chess.com origin allowlist, lichess size-cap
  stream abort. Not duplicated.

### C — Frontend reliability
- Source inspection of `apps/web/src/**`: request flows in `api/client.js` use
  consistent loading/error states; no unhandled promise rejections found in
  reviewed call sites. No browser automation available; no visual claims made.
- Rating estimates already render with an "experimental" uncertainty label.
- No changes required; no changes made (deferred: request deduplication, see
  below).

### D — Stockfish performance
- `review.js` search memoization (keyed `fen|depth|multiPv`), MultiPV-3
  warming, and deduplicated recheck warming verified in source and covered by
  parity/count tests. No benchmark script exists in the repo; none added (no
  defect requiring one).
- Cancellation path (`AbortSignal` → worker + queue cleanup) verified by the
  new shield test and existing bot/review tests.

### E — Privacy and security
- `apps/web/src/**` + `apps/api/src/**` grep audit: the only outbound requests
  are user-initiated imports (lichess/chess.com, with origin allowlist and
  size caps) and opt-in coach providers — all configured explicitly by the
  user. No analytics, telemetry, accounts, or silent transmission found.
- Local-first model intact. Protected paths untouched.

### F — Tests and documentation
- `OPEN_ISSUES.md` ledger reviewed; many previously reported items already
  resolved with tests. `docs/rating-estimation-research-plan.md` (prior
  session) documents rating-validation requirements without touching
  production formulas.
- Test suite has no lint/typecheck commands; `node --test` per workspace is
  the only verification tooling. Documented above.

## Tasks completed this session

1. **Verified A–E implementations** (all present in tree; not re-implemented).
2. **Mate-distance boundary regression tests** (defect C requirements):
   distances 1/99/100/101/200 both signs at both layers
   (`engine.test.js`, `core.test.js`), including mate-0 semantics on both
   turns and Black-perspective sign flips. Focused: engine 18/18, core 27/27.
3. **`/api/dna` malformed-payload 500 → 400** (+ regression test).
4. **`/api/training/shield` disconnect abort** (+ real-engine regression test).

## Final results

- Focused `node --test test/server-caps.test.js` (api): **10/10 pass**, exit 0
  (includes both new tests; shield test runs against real Stockfish).
- `npm test --workspaces --if-present` (final): **exit 0**
  - web: 2 tests, 2 pass
  - api: 68 tests, 68 pass (baseline 65 + engine mate-distance + dna + shield)
  - chess-core: 27 tests, 27 pass (baseline 26 + mate-distance normalization)
- `npm run build` (web, vite): **exit 0**, ~4.7s, 1601 modules.
- Type checking / lint: not present in any workspace (not run — unavailable).
- Temp log files created during the session were removed; working tree
  contains only pre-existing changes plus this session's/cohesive fixes.
- No commits, pushes, or deployments. Protected paths never accessed.

## Remaining work / known limitations

- engine.js maps negative mate distances unbounded (`-10000 - 100*d`) while
  chess-core clamps (`min -10000`); CPL is clamped at ±1000 downstream so
  classification is unaffected, but the layer asymmetry is worth unifying.
- `/api/review` returns an error when the engine fails mid-game; partial
  results are not returned (documented trade-off, deferred).
- Web lacks request deduplication for rapid re-clicks (deferred).
- Rating estimation remains experimental; requires held-out evaluation before
  any accuracy claims (see docs/rating-estimation-research-plan.md).


## UI redesign session (modern chess-platform polish)

Objective: replace the warm-brown/experimental theme with a centralized,
neutral-charcoal design system (Inter-first typography, restrained green
accent, 8px spacing scale, 4/6/8/12px radii, tokenized shadows), flatten
decorative gradients/bevels, and add board coordinates + check highlight.
No behavior, evaluation, or classification logic changed.

Files changed:
- apps/web/src/styles.css: single :root token block (colors, type, spacing,
  radii, shadows); ~70 recurring hex/rgba values migrated to tokens; bevel
  button shadows, text-shadows, and all decorative gradients removed;
  shadows normalized to tokens; second legacy :root block removed
  (--text-small kept as alias); review aside tightened to 360-460px;
  hero/game-title/letter-spacing tuned; coord + check-square CSS added.
- apps/web/src/components/Board.jsx: memoized checkedKingSquare (presentational
  only), file/rank coordinate labels (aria-hidden), check-square class. Move
  handling untouched.
- apps/web/index.html: theme-color #232329.

Verification:
- npm test --workspaces --if-present: exit 0 - 97/97 (web 2, api 68,
  chess-core 27). No regressions vs baseline.
- npm run build (apps/web, vite): exit 0, built in 4.25s, CSS 84.99 kB.
- No lint/type-check scripts exist in the workspaces (unavailable).
- Visual browser verification not performed (no browser tooling); styling
  verified via source inspection and production build only.

## 2026-10-19 — Task 2: Documented accuracy module (commit 2d3bdb8)

Done:
- packages/chess-core/src/accuracy.js: pure documented winPercent /
  moveAccuracy / gameAccuracy per Lichess's public accuracy description,
  reimplemented independently (comments note chess.com's formula is
  proprietary; any match is empirical). Classification logic and UI
  untouched.
- packages/chess-core/test/accuracy.test.js: 10 unit tests (bounds,
  monotonic winPercent, mate +/-10000 cp, Black mover perspective,
  sub-4-move games, volatility weighting, purity, NaN handling).
- npm run compare:accuracy (apps/api/scripts/compare-accuracy.cjs plus
  root alias): read-only; reviews the repo fixtures through the app's
  reviewGame pipeline (depth 14 default) and prints current vs
  documented accuracy per side. Results — Opera Game: White 97.7% ->
  95.51%, Black 80.8% -> 77.91%; layout sample: White 47.7% -> 42.88%,
  Black 81.2% -> 80.40%. The documented module reads consistently lower:
  the current inlined code adds a +1 uncertainty bonus, caps volatility
  at 12, and windows over the whole game's Win% (both players) instead
  of the mover's own sequence.

Verification: npm test --workspaces --if-present 116/116 pass (web 11,
api 68, chess-core 37); npm run build exit 0; npm run check:layout
PASSED (both viewports, contrast OK, no console errors).

Failed/skipped: nothing failed. Skipped the untracked
apps/web/.tmp-review-fixture.pgn (temp probe file, not a repo fixture);
NVIDIA key / vision tooling never used (outside this task's rules).

Not visually verifiable: nothing — pure math module, no UI change;
check:layout reconfirmed the review screen.

Unexpected changes logged (overnight rule): a concurrent writer added
apps/web/scripts/probe-review.mjs and modified apps/web/package.json and
apps/web/scripts/check-review-layout.mjs mid-session (probe:review
tooling; last write 23:28). Commit 2d3bdb8 was made strictly by explicit
path and contains none of those files; they remain uncommitted in the
working tree.

## 2026-10-20 — Task 1: Safety checkpoint and Phase 1 verification (no code commits; stopped on the unexpected-change rule)

Done and verified (all left uncommitted, see stop note):
- Branch confirmed `ui/chesscom-review` at session start, HEAD 85aa84e.
  Protected paths untouched; no .env or env values read; NVIDIA key and
  vision tooling never used.
- Phase 1 verified present across HEAD + working tree, nothing missing:
  Board.jsx orientation prop with mirrored in-square coordinates;
  review.jsx EvalBar (White-perspective eval, ±10 label cap, mate as
  M<n>, flips with board, neutral empty bar without engine data,
  data-testid eval-bar/eval-bar-label, aria-label), PlayerBar
  (name/rating, clock only when the PGN has [%clk]), Flip button;
  utils/chess.js parseClockComments; styles.css eval-bar/player-bar/
  review-board-column/.square-coord rules. The working-tree Phase 1
  delta (review.jsx empty-state + testids; styles.css eval-bar margin:0
  + .eval-bar.empty) contains no unrelated hunks.
- New apps/web/scripts/probe-review.mjs (npm run probe:review):
  text-only Playwright probe printing per-ply eval label/fill including
  the final mate, clock presence, orientation after Flip, eval-bar vs
  board bounding boxes, scrollWidth vs clientWidth, and console errors.
  PASSED twice: eval bar height equals board height (0px diff at
  1440x900 and 390x844), labels walk +0.3 → M1 → M0 (100% fill) at the
  delivered mate, clocks absent at the start position and present at the
  final ply, Flip mirrors squares/coordinates/player bars, no horizontal
  overflow, no console errors.
- Cleanup done: fixture moved to apps/web/fixtures/review-fixture.pgn;
  the seven untracked apps/web/.tmp-*.mjs probes deleted (authorized);
  tracked-modified .tmp-evalbar-probe.mjs left as-is; `probe:review`
  added to apps/web/package.json; `dev.log` added to .gitignore (the
  pre-existing unrelated `.aider*` line left uncommitted);
  check-review-layout.mjs server bootstrap fixed (vite 6 does not export
  ./bin/vite.js; resolve the package root instead) so npm run
  check:layout can run at all.
- Verification on the final merged tree: npm test --workspaces
  --if-present exit 0 (web 11, api 68, chess-core 37 — 116/116);
  npm run build exit 0; npm run check:layout PASSED (both viewports,
  contrast OK, no console errors).

Unexpected changes logged (overnight rule) — STOP before the planned
Phase 1, deletion, and cleanup commits:
- A second session ran concurrently on this branch. At session start
  git log showed HEAD 85aa84e; mid-session HEAD moved to 1eabc76 via
  the other session's commits 2d3bdb8 and 1eabc76 (accuracy module,
  tests, compare script, root package.json alias, and this log file).
  chess-core tests changed 27 → 37 mid-session when
  test/accuracy.test.js materialized; its NTFS timestamps read Oct 19
  23:37 while this session's clock reads Oct 20 ~07:00 (≈7h skew).
  Both sessions observed each other's files appearing (see the Task 2
  section above). Per the overnight rule, no further work was committed
  except this log entry.
- Ready-to-run commit plan for a follow-up session (verify first):
  1) git commit -m "Remove temporary vision-shot helper" -- apps/web/.tmp-vision-shot.mjs
  2) git commit -m "Render neutral eval bar without engine data" -- apps/web/src/components/review.jsx apps/web/src/styles.css
  3) cleanup commit (temporarily strip the unrelated `.aider*` line
     from .gitignore first, restore it after): git commit -- .gitignore
     apps/web/package.json apps/web/scripts/probe-review.mjs
     apps/web/scripts/check-review-layout.mjs
     apps/web/fixtures/review-fixture.pgn
- AGENTS.md (+215/-5) was already staged at session start; it was left
  staged and uncommitted, as required.

Failed/skipped: nothing failed. Skipped: all substantive commits (stop
rule above); visual verification (no image viewing — all checks were
DOM/geometry-based via probe:review and check:layout).

## 2026-10-20 — Task 3: Phase 2 move feedback on the board

Done:
- Executed the Task 1 ready-to-run commit plan first (full verification trio
  run on the exact tree content before committing; the three commits are
  slices of that verified tree): bdceefc "Remove temporary vision-shot
  helper", a5ddbc1 "Render neutral eval bar without engine data", 5506bab
  "Add review probe script and fixture" (.gitignore committed with only the
  dev.log line; the unrelated pre-existing .aider* line was stripped before
  the commit and restored after, per the plan).
- Phase 2 move feedback (this commit):
  - Board.jsx: new reviewFeedback prop ({ from, to, type, label, icon });
    circular classification badge on the reviewed move's destination square
    (top-right corner, slightly overlapping the edge, clamped inside the
    board on the outer file/rank via at-right-edge/at-top-edge so h-file and
    rank-8 badges never clip; data-testid classification-badge, role=img +
    aria-label, pointer-events none, follows board flipping because it lives
    inside the destination square). From/to squares gain reviewed-move
    <type> tint classes. Badge, tint, and arrow hide while a variation is
    explored (internalFen !== fen); the bestMove arrow prop is gated the
    same way, so openings/puzzles behavior is unchanged.
  - review.jsx: MOVE_QUALITY_PRESENTATION maps Lucide icons + accessible
    labels for brilliant/great/only-move/best/excellent/good/book/
    inaccuracy/mistake/miss/blunder (original icons only, no chess.com
    assets). ReviewWorkspace passes reviewFeedback plus reviewBestMove
    (= classification.bestMoveUci, the move to play instead) only when the
    played move was an Inaccuracy, Mistake, Miss, or Blunder; hidden at the
    start position and on good moves. Arrow geometry/mirroring reuses
    Board's existing best-move arrow.
  - styles.css: .reviewed-move.<type>::before tints (teal --clr-brilliant
    for brilliant/great, neutral gray for good moves, warm
    --clr-inaccuracy/-mistake/-miss, red --clr-blunder). Two-class rules
    override the plain .last-move-square tint; .check-square is a different
    square and still shows. Badge styles are colored from the existing
    --clr-* move-quality tokens.
  - probe-review.mjs extended: a chess.js oracle replays the fixture for
    expected from/to and check squares; the probe prints classification,
    badge square + aria-label, arrow presence, highlight squares, and check
    squares for 8 position entries (start position + all 7 fixture plies,
    including the 3...Nf6 blunder and the final 4.Qxf7# mate; the committed
    fixture has 7 moves, so the 8 entries are start + 7 plies) in BOTH
    orientations, and asserts: badge on the destination square with the
    per-class aria-label, pointer-events none, arrow iff the classification
    is inaccuracy/mistake/miss/blunder, tinted from/to squares matching the
    oracle, the e8 check highlight still present at the mate, every badge
    fully inside the board's bounding box, the badge following the board
    flip, and the h-file badge (2.Qh5) carrying at-right-edge only in the
    white view.

Verification (final tree):
- npm test --workspaces --if-present: exit 0 — 116/116 (web 11, api 68,
  chess-core 37).
- npm run build (web, vite): exit 0, ~3.5s.
- npm run probe:review: PASSED. Classifications seen: book, book,
  inaccuracy (arrow shown), best, best, blunder (arrow shown), only-move at
  the mate (no arrow); blunder badge moved with the flip (white 763,353 ->
  flipped 534,582); check square e8 present at the mate alongside the h5/f7
  highlights; no console errors.
- npm run check:layout: PASSED (both viewports, contrast OK, no console
  errors).

Failed/skipped: nothing failed. Skipped: committing any of the unrelated
pre-existing changes (api, chess-core, library, openings, main.jsx, vision
tooling, OPEN_ISSUES.md, staged AGENTS.md, the restored .aider* .gitignore
line, dev.err.log files). No new unit tests added — the web workspace has no
component-test harness; the probe is the review-screen verifier and was
extended instead.

Not visually verifiable (no image viewing): badge circle aesthetics, icon
legibility, exact color-mix tint rendering, and the rank-8 at-top-edge
clamp path (the fixture has no destination on rank 8/rank 1, so only the
h-file clamp was exercised; the clamp logic is orientation-symmetric). All
checks were DOM/geometry-based via probe:review and check:layout.

Unexpected changes: none this session.

## 2026-10-20 — Task 4: Phase 3 coach bar

Done (commit: this commit):
- Coach bar at the top of the review side panel (components/review.jsx CoachBar
  + styles.css, all design tokens, data-testids + aria-labels on every
  piece): original geometric SVG avatar placeholder (abstract pawn mark drawn
  from scratch — no real-person likeness, no chess.com artwork) on the left,
  speech bubble on the right.
- Bubble text comes from ONE central mapping function, coachBubbleLine(record,
  openingName): "e4 is book", "Qh5 is an inaccuracy", "Nf6 is a blunder",
  "Qxf7# is the only move", etc.; neutral welcome line at the start position;
  book moves append the opening name ONLY when it comes from the local
  opening data already in the repo (chess-core's OPENING_BOOK via the
  @openchesscoach/core workspace dependency — the same lines isBookMove
  matches; longest fully-played line wins; otherwise just "Book"). The bubble
  carries the classification badge (same Lucide icon + --clr-* token colors as
  the board badge) and the position eval as a pill, via a new shared
  describeEvaluation helper now also used by the eval bar (aria wording for
  centipawn labels changed to a uniform "Evaluation: <label>" format).
- "Best was <move>" second line for Inaccuracy/Mistake/Miss/Blunder (SAN via
  sanForUci — the engine's bestMove fields are UCI strings, so the coach bar
  resolves Nf3/g6 forms). Clicking it toggles a preview on the existing
  arrow/variation mechanism: the board swaps to the position BEFORE the move
  and shows the best-move arrow there; the played move's tint/badge stay valid
  on that board, the selection/coach bar/eval bar stay on the reviewed move,
  and any navigation disarms the preview. The user can then play the move or
  explore with the existing variation flow.
- Three buttons below the bubble:
  - Explain: queues a prefilled question (state/coach-handoff.js, a new
    no-I/O module) and routes to the existing Coach chat via the app's
    history/popstate section routing (main.jsx was NOT touched — its only
    working-tree change is another session's PageErrorBoundary, left
    uncommitted). CoachPage consumes the handoff on mount and fills its input
    only; nothing is sent and no request fires until the user presses Ask.
  - Retry: reuses the existing retry-blunder practice mode — a retrySignal
    prop drops ReviewReport into retry mode at the selected record
    (blunder/mistake/miss only, matching the existing retry queue; disabled
    with an explanatory title elsewhere).
  - Next: jumps to the next key moment (brilliant/great/mistake/miss/blunder),
    wrapping to the first after the last.
- probe-review.mjs extended: the white-view walk now also prints the bubble
  text, pill, badge type, best-line link, and button states at every position
  (start + all 7 plies — supersets the requested 6 plies and includes the
  3...Nf6 blunder and the 4.Qxf7# mate) and asserts them against a full mirror
  of the central mapping (bubble predicates, welcome line, OPENING_BOOK
  lookup, pill === eval-bar label, best-line ⟺ bad move, retry ⟺
  blunder/mistake/miss, SAN-not-UCI). New interaction section: Next from the
  start position lands on the first key moment (ply 5, skipping book/
  inaccuracy/best plies) and wraps; Best-was preview ON/OFF verified via board
  pieces (g8 occupied/f6 empty while previewing, restored after), arrow and
  badge presence; Retry opens the practice banner "You played Nf6." with the
  practice board; Explain prefills the exact expected question, the chat log
  stays empty, and a request log shows zero requests apart from the
  EngineStatus /api/health poll. Geometry now resets scroll first (the
  interaction flow can scroll the page and shift bounding boxes).

Verification (final tree):
- npm test --workspaces --if-present: exit 0 — 116/116 (web 11, api 68,
  chess-core 37).
- npm run build (web, vite): exit 0, ~3.4s (@openchesscoach/core workspace
  import resolves cleanly).
- npm run probe:review: PASSED twice (after the SAN fix). Bubble lines:
  "e4/e5 is book", "Qh5 is an inaccuracy" (Best was Nf3), "Nc6/Bc4 is best",
  "Nf6 is a blunder" (Best was g6, pill M1, retry enabled), "Qxf7# is the
  only move" (pill M0); pill matches the eval-bar label at every position;
  Explain sent nothing (messages=0, no requests); eval bar height == board
  height at both viewports; no console errors.
- npm run check:layout: PASSED (both viewports, contrast OK, no overlaps, no
  horizontal overflow).

Failed/skipped: one iteration fix — the Best-was line initially showed raw
  UCI ("g1f3") because the engine's bestMove fields are UCI strings; fixed by
  resolving SAN via sanForUci first and adding a probe assertion against raw
  UCI. Skipped: committing any unrelated pre-existing changes (main.jsx —
  deliberately untouched for its uncommitted PageErrorBoundary — api,
  chess-core, library, openings, vision tooling, OPEN_ISSUES.md, staged
  AGENTS.md, .aider* .gitignore line, dev.err.log files). No new unit tests
  (web has no component-test harness; the probe is the review verifier).

Not visually verifiable (no image viewing): avatar aesthetics, bubble/pill
  typography, exact tint rendering — all verified via DOM text, classes,
  geometry, and check:layout. Known unexercised paths: the named-opening
  branch of bookOpeningName (the fixture diverges from every named local line
  by move 2, so only the plain-"Book" fallback runs — the mirror uses the same
  OPENING_BOOK data); the coach-bar bubble during the flipped walk (it is
  orientation-independent, verified in the white walk); returning from the
  coach chat remounts the review at the start position (App-level section
  unmounting in main.jsx — outside this task's scope, logged as observed
  behavior).

Unexpected changes: none this session — the tree contained only the
  pre-existing changes recorded in earlier entries.

## 2026-10-20 — Task 5: Phase 4 move list

Done (commit: this commit):
- Replaced the review screen's horizontal move strip (which clipped the
  latest move — overflow hidden, last-12 only) with a scrollable two-column
  (white | black) move list grouped by move number (review.jsx + styles.css):
  - Each move shows its SAN plus the classification icon (same Lucide icons
    and --clr-* tokens as the board badge); the current move is highlighted
    with .active + aria-current, and an effect auto-scrolls it into view
    (scrollIntoView block:'nearest'; list reset to top at the start
    position). A "Start" entry heads the list. Accessible roles: role=list /
    role=listitem, aria-labels on every entry (SAN + classification label)
    and on the nav; the icon glyph is aria-hidden.
  - Variation lines render indented (grid-column 1/-1, left margin) under the
    move they branch from — under the Start entry when exploring from the
    start position. The existing variation behavior is untouched: the
    board-driven moveVariation flow, the variation analysis panel, and the
    PGN-viewer variation all remain.
  - Navigation controls under the panel (reuse of .strip-control styling):
    first (start position), previous, play/pause autoplay (aria-pressed,
    Play/Pause icons), next, last; disabled states match position. Autoplay
    advances ~1x/second (1s timer per step), stops on the final move, and
    starting it on the final move restarts from the start position.
  - Keyboard: existing arrows/Up/Down/R kept; added Home (start position),
    End (last move), and Space (play/pause, preventDefault so the page does
    not scroll). The keydown effect still registers once per records.length;
    autoplay + toggle use functional state updates so stale closures stay
    correct. Stage-footer hints updated (←/→ step · Space autoplay ·
    Home/End first/last · R reset).
  - The draft screen keeps its strip (out of scope); .move-strip CSS stays.
- check-review-layout.mjs: the moveStrip bounding-box target renamed to
  moveListPanel targeting the new [data-testid="move-list-panel"] (a missing
  element fails the check, so the selector had to follow the component).
- probe-review.mjs extended: active-move selectors moved from the strip to
  the list (.move-entry.active, excluding the start entry; stripType filters
  the new class tokens), plus a Phase 4 section verifying — structure (7
  entries in 4 numbered rows, start active initially), scrollWidth ===
  clientWidth on desktop AND at 390px (added to the geometry loop),
  click-to-select (ply 3 → active, aria-current, visible), End key → last
  ply scrolled into view, first button → start, autoplay (starts pressed,
  advances from the start, Space pauses and stays put, resume, stops on the
  final ply with next/last disabled and the final move visible), the
  variation line indented under the branching move with the existing
  analysis panel intact, and R clearing the variation and returning to the
  start position.

Verification (final tree):
- npm test --workspaces --if-present: exit 0 — 116/116 (web 11, api 68,
  chess-core 37).
- npm run build (web, vite): exit 0, ~3.6s.
- npm run probe:review: PASSED twice (after adding the variation check).
  Move list: 7 entries / 4 rows, scrollWidth=clientWidth (346/346 desktop,
  346px-wide stage column; also asserted at 390px), click ply 3 → "Nc6"
  selected and visible, End → last ply visible, autoplay advanced to ply 1
  after ~2.5s, paused on Space without advancing, resumed and stopped on the
  final ply (next/last disabled), variation "e6" indented under ply 0 with
  the analysis panel, R cleared it. No console errors; eval bar == board
  height at both viewports.
- npm run check:layout: PASSED (both viewports, contrast OK, no overlaps, no
  horizontal overflow, moveListPanel measured).

Failed/skipped: nothing failed. Skipped: committing unrelated pre-existing
  changes (main.jsx, api, chess-core, library, openings, vision tooling,
  OPEN_ISSUES.md, staged AGENTS.md, .aider* line, dev.err.log files). No new
  unit tests (web has no component-test harness; the probe is the verifier).

Not visually verifiable (no image viewing): icon/typography aesthetics and
  the exact look of the highlight — verified via DOM classes, geometry, and
  check:layout. Known unexercised paths: autoplay's restart-on-final-move
  only via the toggle semantics (the probe's autoplay run starts at the start
  position); the list's max-height scroll only with the 7-ply fixture (the
  auto-scroll visibility assertions cover the mechanism).

Unexpected changes: none this session.

## 2026-10-20 — Task 6: Phase 5 evaluation graph

Done (commit: this commit):
- Rebuilt EvaluationGraph (review.jsx) as a filled area chart in plain SVG
  (no new dependency):
  - Y scale is White's win chance from chess-core's exported expectedScore
    (the same function classification uses), imported from the existing
    @openchesscoach/core workspace dependency — mate evaluations saturate at
    100/0 instead of breaking the scale, so no centipawn capping is needed.
    Plies without engine data are bridged (skipped in the curve), never
    fabricated as equal; a review with no evaluated plies gets an explicit
    empty state. The old graph treated missing evals as 0.0 — fixed.
  - Light fill above the equal midline for White's advantage, dark fill below
    for Black's (two clipPath-clipped area paths sharing one polygon; useId
    gives unique clip ids); dashed midline kept; per-ply dots kept, with
    key-moment plies (brilliant/great/mistake/miss/blunder — the same
    KEY_MOMENT_TYPES set as the coach bar's Next) shown as larger dots in the
    badge colors; a dashed vertical marker line + ring tracks the current
    move (hidden at the start position).
  - Interaction: pointerdown starts a scrub (pointer capture), pointermove
    selects while scrubbing (clamped to valid plies) and updates the hover
    tooltip otherwise; pointerup/cancel/leave end it. Touch works through the
    same pointer events (touch-action: pan-y keeps vertical page scrolling
    available). Click/drag mapping inverts the x mapping and undoes the SVG's
    preserveAspectRatio letterboxing.
  - Tooltip (data-testid=eval-graph-tooltip) shows ply, move, and evaluation
    (describeEvaluation label + rounded win chance); clamped horizontally via
    CSS clamp() inside the panel.
  - Wiring fix: ReviewWorkspace never passed onSelect to ReviewReport, so the
    old graph's clicks AND the stats-view prev/next navigation were dead
    (they updated local state the controlled prop ignored). ReviewWorkspace
    now passes onSelect={selectPosition}; the graph and the stats navigation
    both drive the shared review selection.
  - data-testids throughout: eval-graph, eval-graph-panel, area-white/black,
    midline, point/dot (with data-ply), current-marker (data-ply), tooltip.
- styles.css: area fills, key-moment dot colors (badge tokens), marker line +
  ring, tooltip, crosshair cursor, touch-action pan-y; .eval-panel becomes the
  tooltip's positioning context.
- probe-review.mjs extended with a Phase 5 section: key-dot count and plies
  must equal the review's key moments (1 blunder dot at ply 5), area fills and
  midline present, all 7 vertex cy values inside the viewBox (mate does not
  break the scale) with the final delivered mate saturating near the top,
  marker hidden at the start position, a raw-mouse click at 50% of the graph
  width selecting the middle ply (3) with the marker following, the marker
  following move-list navigation, and a drag from 25% to 75% of the width
  ending on the mirrored ply (5).

Verification (final tree):
- npm test --workspaces --if-present: exit 0 — 116/116 (web 11, api 68,
  chess-core 37).
- npm run build (web, vite): exit 0, ~3.5s.
- npm run probe:review: PASSED (after one iteration — see below). Graph: 7
  vertices, key dot [5], areas + midline present, marker null at start; click
  at 50% → ply 3 + marker 3; marker → 0 after move-list navigation; drag
  25%→75% → ply 5; mate cy within the saturate band. No console errors.
- npm run check:layout: PASSED (both viewports, contrast OK, no overlaps, no
  horizontal overflow).

Failed/skipped: one probe iteration — the drag check first failed because the
  preceding move-list click scrolled the page and the drag used stale graph
  coordinates; fixed in the probe by re-scrolling the graph into view and
  re-reading its box right before the raw mouse operations (app code was
  correct). Skipped: committing unrelated pre-existing changes (main.jsx,
  api, chess-core, library, openings, vision tooling, OPEN_ISSUES.md, staged
  AGENTS.md, .aider* line, dev.err.log files). No new unit tests (web has no
  component-test harness; the probe is the verifier).

Not visually verifiable (no image viewing): area-fill contrast, dot/marker
  aesthetics, and tooltip styling — verified via DOM presence, attributes,
  geometry, and check:layout. Known unexercised paths: hover tooltip content
  (probe drives clicks/drags, not hover state reads), touch-only gestures
  (the same pointer-event path is exercised via mouse), and games with
  partially missing engine data (bridging logic is straightforward and
  covered by the empty-state branch only).

Unexpected changes: none this session.

## 2026-10-20 — Task 7: Phase 6 summary screen

Done (commit: this commit):
- New pre-review summary screen (review.jsx ReviewSummary + styles.css),
  shown before the move-by-move view (ReviewWorkspace `started` state; the
  review-screen header is extracted into a shared const so both views render
  it identically):
  - Coach bubble: "Let's review some key moments from your game." with the
    shared CoachAvatar (extracted from CoachBar; original geometric mark, no
    real-person likeness, no chess.com artwork).
  - Evaluation graph: the Task 6 area chart, display-only (no marker, no
    onSelect).
  - Two player columns (name + Elo from the PGN headers) with an Accuracy box
    per side reading the app's CURRENT numbers via summaryAccuracy(review,
    color) — THE clearly named single place to switch the formula later
    (loud comment; it only reads review.summaries[color].accuracy, the same
    numbers the stats tab shows — no accuracy logic changed).
  - Move-count table with every classification the UI supports in the
    requested order (Brilliant, Great, Only move, Best, Excellent, Good,
    Book, Inaccuracy, Mistake, Miss, Blunder): white count | icon + label |
    black count, counts computed from records (so Book is included, unlike
    summaries.counts which filters book moves); brilliant/miss render 0 until
    the classifier produces them.
  - Game Rating row showing the EXISTING per-side estimate
    (summaries[color].gameRating from chess-core's estimateGameRating),
    labeled experimental.
  - Phase grades for Opening/Tactics/Strategy/Endgame: dash placeholders
    with an "unavailable" tooltip — no equivalent phase data exists in the
    review and no formula was invented (classification/accuracy/rating logic
    untouched; the summary only reads).
  - Prominent Start Review button (data-testid=start-review) + New review
    button; responsive grid stacking below 850px (works at 390px).
- probe-review.mjs: captures the POST /api/review response, then verifies the
  summary — bubble text, graph presence, players (names + Elo), accuracy
  boxes equal to the response's summaries numbers, Game Rating equal to the
  response's per-side gameRating, the 8 phase-grade dashes with unavailable
  tooltips, and both buttons. THE required check: prints the table counts and
  compares every row against counts computed directly from the captured
  review data (records' classification.type + color) — they must match.
  Then clicks Start Review and continues the existing move-by-move flow.
  The Explain round trip now returns to the summary (sections remount), so
  the probe re-enters the move-by-move view there.
- check-review-layout.mjs: its bootstrap now waits for the summary and clicks
  Start Review before measuring the move-by-move screen (a missing element
  fails the check, so the flow had to follow the new screen).

Verification (final tree):
- npm test --workspaces --if-present: exit 0 — 116/116 (web 11, api 68,
  chess-core 37).
- npm run build (web, vite): exit 0, ~3.3s.
- npm run probe:review: PASSED. Summary printed: bubble correct; players
  MagnusJunior 1850 / CarelessCarl 1720; accuracies 93.6% / 18.5% matching
  the response data; game ratings 2000 / 1800 matching; table "brilliant 0/0 ·
  great 0/0 · only-move 1/0 · best 1/1 · excellent 0/0 · good 0/0 · book 1/1 ·
  inaccuracy 1/0 · mistake 0/0 · miss 0/0 · blunder 0/1" — every row equal to
  the counts computed from the review records; phase dashes with unavailable
  tooltips; Start Review + New review present. All later sections still pass.
- npm run check:layout: PASSED (both viewports) after its bootstrap fix.

Failed/skipped: two iterations on the verification tooling (app code needed
  none): (1) the probe's Explain round trip timed out waiting for the
  move-by-move view because returning from the coach chat now remounts at the
  summary — the probe now re-enters via Start Review and asserts that
  behavior; (2) check:layout's bootstrap hit the same change and now clicks
  through the summary. Skipped: committing unrelated pre-existing changes
  (main.jsx, api, chess-core, library, openings, vision tooling,
  OPEN_ISSUES.md, staged AGENTS.md, .aider* line, dev.err.log files). No new
  unit tests (web has no component-test harness; the probe is the verifier).

Not visually verifiable (no image viewing): summary layout aesthetics,
  accuracy-box typography, table striping — verified via DOM text/counts,
  role attributes, and check:layout geometry at both viewports. Known
  limitation carried forward: returning from the coach chat lands on the
  summary screen (App-level section unmounting; main.jsx is out of scope —
  documented and asserted by the probe). Unexercised: legacy reviews without
  summaries (accuracy/rating render as em-dashes).

Unexpected changes: none this session.

## 2026-10-20 — Task 8: External links and final regression sweep

Done (commit: this commit):
- Part A — external links (plain anchors only, never fetched, never embedded):
  - apps/web/src/data/external-links.js: THE single data file with exactly the
    14 required lichess.org paths (/training, /training/themes, /streak,
    /storm, /racer, /learn, /practice, /training/coordinate, /opening,
    /study, /broadcast, /video, /editor, /paste), grouped for the page
    (Puzzles 6, Learn 2, Openings 2, Tools 4) plus the puzzles-card subset
    and the in-the-meantime sets for the upcoming Opening Trainer and
    Courses sidebar items. No query strings, no fragments, no data URLs.
  - shared.jsx: ExternalLichessLink — one plain <a> with target="_blank",
    rel="noopener noreferrer", text label, Lucide ExternalLink icon, and a
    visible "Opens lichess.org" hint; no Lichess logos or other artwork.
    externalLinksVisible() reads the setting.
  - pages/resources.jsx: new "More resources" sidebar page (hero + grouped
    cards); shows an explicit note when links are hidden in Settings.
  - puzzles.jsx: "More puzzles on Lichess" card appended to the existing
    Puzzles page — local puzzle features untouched.
  - shared.jsx NavGroup: small "In the meantime" links under the upcoming
    Opening Trainer and Courses items (hidden in the collapsed sidebar).
  - Settings (coach.jsx + state/appearance.js): "Show external links" toggle,
    default ON, stored via the existing interaction-preferences localStorage
    mechanism (DEFAULT_INTERACTION_PREFERENCES gains externalLinks: true);
    toggling off persists and hides every link on the next render.
  - main.jsx: nav item (Basics group), title, and route for the resources
    page — staged BY HUNK ONLY (patch built from HEAD + this task's edits so
    the other session's uncommitted PageErrorBoundary stays in the working
    tree, untouched and uncommitted).
  - apps/web/src/data/external-links.test.mjs: unit tests — every URL is
    https on lichess.org with no query string or fragment, the path set is
    exactly the required 14, the four groups hold all 14 links, and
    in-the-meantime entries exist only for the upcoming items. (Web suite:
    11 → 15 tests.)
  - apps/web/scripts/probe-links.mjs (npm run probe:links): verifies
    rel/target + visible hint + icon on every link, the 14/6/5 counts per
    surface, zero iframes, zero lichess.org requests during page loads
    (request log + a route-abort tripwire), and the Settings toggle: default
    on, persists externalLinks=false, hides every link (resources hidden
    note, empty puzzles card, no sidebar meantime), restores on re-enable.
- Part B — final regression sweep (all on the final tree):
  - npm test --workspaces --if-present: exit 0 — 120/120 (web 15, api 68,
    chess-core 37).
  - npm run build (web, vite): exit 0, ~3.2s.
  - npm run probe:review: PASSED (all Phase 1–6 sections; console errors:
    none; eval bar == board height at both viewports; no horizontal
    overflow).
  - npm run check:layout: PASSED at 1440x900 and 390x844 for both the
    summary and move-by-move views — element overlaps: none; horizontal
    viewport overflow: none; horizontal scrollbar: absent; text contrast
    all ≥ 4.5:1 (lowest observed ratio 4.77); console/page errors: none;
    failed network requests: none; HTTP ≥ 400: none.
  - npm run probe:links: PASSED.
  - Regressions from Tasks 1–8: none found — nothing to fix.
  - Fresh screenshots saved to apps/web/screenshots/ (gitignored):
    task8-summary-desktop-1440x900.png, task8-summary-mobile-390x844.png,
    task8-review-desktop-1440x900.png, task8-review-mobile-390x844.png,
    task8-review-flipped-desktop-1440x900.png,
    task8-review-flipped-mobile-390x844.png (captured via a temporary
    Playwright script, deleted after the run).

Failed/skipped: nothing failed. Two probe:links iterations fixed counting
   scope (document-wide reads mixed in the 5 sidebar links — counts are now
   scoped per surface; app code unchanged). Skipped: committing unrelated
   pre-existing changes (main.jsx's PageErrorBoundary left in the working
   tree via hunk staging; api, chess-core, library, openings, vision tooling,
   OPEN_ISSUES.md, staged AGENTS.md, .aider* line, dev.err.log files).

Not visually verifiable (no image viewing): the screenshot contents are for
  human review only — the sweep above is DOM/geometry/contrast based. Known
  minor limitation: the external-links toggle takes effect on the next
  navigation (localStorage is read at render); the sidebar refreshes on any
  section change. main.jsx hunk staging means HEAD now contains this task's
  route/nav wiring while the working tree still carries the other session's
  PageErrorBoundary diff, unstaged.

Unexpected changes: none this session.
