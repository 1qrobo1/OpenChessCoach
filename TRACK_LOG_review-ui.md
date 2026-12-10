# Track log — review-ui (Track B, worktree occ-review-ui, branch track/review-ui)

## 2026-10-21 — Prompt B1: summary phase grades + key moments

### What was done

All in the assigned worktree `C:/Base/occ-review-ui` on branch
`track/review-ui` (verified with `git branch --show-current` before starting).
The main repo folder was not modified. Committed as `8bf0a2c`
("Add experimental phase grades and key moments"); this log is committed
separately after.

1. **Experimental phase grades (pure web util + unit tests).**
   - New `apps/web/src/utils/review-constants.js` — the single constants
     file: phase-split constants (opening cap move 12; endgame = combined
     non-pawn material for both sides <= 13 points, kings/pawns excluded,
     n=b=3 r=5 q=9), grade levels by mean win-percent loss
     (excellent/good/inaccuracy/mistake/blunder), mix adjustments (any
     blunder or 2+ mistakes/misses -> one level worse; 2+ brilliants/greats
     -> one level better), and key-moment constants (limit 6, min swing 5
     percentage points, notable types brilliant/mistake/blunder). All
     documented inline; no accuracy claims anywhere.
   - New `apps/web/src/utils/review-metrics.js` (pure, no React/DOM/engine):
     `splitGamePhases` (Opening = initial book-classified ply run capped at
     move 12; Endgame = final low-material stretch found by a backward scan
     over the FEN after each move, so a material re-rise (promotion) delays
     the endgame; Middlegame = the rest), `gradePhaseForSide` /
     `phaseGrades` (per side, from that side's mean classification.winDrop
     plus the mix adjustments; null when the side has no moves or no finite
     win losses — missing engine output is never treated as zero), and
     `deriveKeyMoments`.
   - New `apps/web/src/utils/review-metrics.test.mjs` — 20 unit tests
     (node --test): book-run/cap/off-book opening splits, endgame material
     boundary (13 inclusive, 14 not), promotion-delayed endgame, unparseable
     FENs never endgame, all grade thresholds, blunder/mistake/highlight
     adjustments, White/Black perspective, missing-data nulls, key-moment
     ranking/cap/ties/notable-types. All pass.
   - `apps/web/src/components/review.jsx`: the summary's ratings rows now
     show Opening, Middlegame, and Endgame as icon grades (Lucide glyphs,
     existing --clr-* colors) with tooltips that spell out move count, mean
     win loss, the heuristic, and "not a validated skill measure"; every
     graded row is labeled experimental. Tactics and Strategy stay dashes
     with "not available" tooltips. Graded cells carry
     data-grade/data-moves/data-mean-loss; rows carry data-ply-start/end
     (1-based, human plies).
2. **Key moments list + coach Next wiring.** New "Key moments" panel on the
   summary (up to 6: largest win-percent swings plus
   brilliant/mistake/blunder plies, swing-ranked, capped by
   KEY_MOMENTS.limit). Each entry is a button; clicking enters the
   move-by-move review directly at that ply (new `onOpenPly` prop ->
   `openSummaryPly`). The coach bar's Next button now steps through the
   SAME `deriveKeyMoments` list (replacing the old KEY_MOMENT_TYPES scan);
   the graph's key-moment dots still use KEY_MOMENT_TYPES.
3. **Own styles.** New `apps/web/src/components/review.css` (imported only
   from review.jsx; styles.css untouched) for the graded cells and the key
   moments panel, using existing design tokens.
4. **probe:review extended** (`apps/web/scripts/probe-review.mjs`):
   - Runs the app's own `phaseGrades`/`deriveKeyMoments` utils on the
     captured /api/review response as the oracle and requires the rendered
     summary to match exactly: phase boundaries per row, per-side grade
     type/move count/mean loss, icon presence, experimental +
     not-a-validated-measure tooltips, no NaN anywhere, row order, and
     Tactics/Strategy not-available dashes.
   - Fixture-specific hard checks: Opening plies 1-2 (book run 1.e4 e5),
     Middlegame plies 3-7, empty Endgame (material never drops low), Black
     Middlegame grade = Blunder (the 3...Nf6 blunder) with mean loss
     greater than White's (perspective), move counts 1/1 and 3/2.
   - Key moments list matches the oracle (plies, move labels, ΔW swings,
     aria labels, no NaN); clicking the last-listed key moment opens the
     review on exactly that ply with the matching coach bubble; the Next
     button lands on the first ranked moment and then the next ranked /
     wraps, computed from the same oracle.
   - Port isolation: optional WEB_PORT/API_PORT env vars move the probe's
     OWN dev servers onto assigned track ports (API gets
     PORT/ALLOWED_ORIGINS; Vite uses the new
     `apps/web/vite.track.config.js` for its listen port and /api proxy).
     Unset, behavior is identical to before (5173/5000, shared
     vite.config.js). Run used: WEB_PORT=5202 API_PORT=8202.

### Commands executed and exact results

- `npm test --workspaces --if-present` (worktree root): exit 0 — web 29
  tests / 29 pass (20 new), api 53 / 49 pass 0 fail (4 pre-existing skips),
  chess-core 34 / 34 pass. Run again before both commits: exit 0.
- `npm run build` (web/vite): exit 0 (vite 6.4.3, 1607 modules, ~4s). Run
  again before both commits: exit 0.
- `npm run probe:review` with WEB_PORT=5202 API_PORT=8202
  STOCKFISH_PATH=C:/Base/OpenChessCoach/stockfish.exe (from apps/web):
  PROBE FAILED (2) — see Failures. Every check covering the new features
  passed; no console errors; geometry/scroll checks pass at desktop and
  mobile viewports; probe started and stopped its own API (8202) and Vite
  (5202) servers; ports re-verified free and no stray stockfish.exe after.

### Failures

- Probe run 1 crashed (my probe regression): after the new Next wrap landed
  on the second key moment (ply 6), the "Best was" preview check still
  assumed the blunder ply. Fixed by navigating back to the blunder ply
  before the preview/retry checks and correcting the findIndex(-1) guards
  (fix attempt 1 of 2). Run 2 completed.
- **Pre-existing, not caused by this change (2 probe failures):**
  - `final mate position label "0.0" is not a mate (M<n>) label`
  - `mate evaluation should saturate near the top of the scale, cy=75`
  Root cause: committed `apps/api/src/engine.js` only records `info` lines
  that contain a `pv` (line ~100), so a checkmated position
  (`info depth 0 score mate 0`, no pv) falls back to the `sideCp: 0`
  default and the delivered mate reads as equal (0.0 / 50%). This branch's
  commit (3270de8) predates the mate-0 fix that exists as uncommitted work
  in the main repo (overnight log, fix A). Evidence it is pre-existing: my
  diff touches only review.jsx / probe-review.mjs / new files; the two
  failing checks read `records[6].engineAfter` through describeEvaluation /
  EvalBar / EvaluationGraph, none of which I modified. Consequence for my
  feature: the delivered mate's winDrop is inflated (~50 pts), so it
  appears as a "largest win-percent swing" key moment and drags White's
  Middlegame mean loss up — the grades are an honest derivation from the
  review data as it exists on this branch.

### Unverified items

- Visual appearance: I cannot view images. Verified via DOM probes,
  attributes, tooltips, and text only (no screenshots taken; vision:review
  not run, per track rules).
- Mobile layout verified only through the probe's geometry/scrollWidth
  checks at 390x844; real-device behavior untested.
- Grades/keys on other games: verified on the 7-ply fixture plus synthetic
  unit fixtures only. No accuracy claim is made or verified — the feature
  is labeled experimental everywhere it appears.
- Stockfish binary: used read-only via STOCKFISH_PATH pointing at the shared
  PATH copy (C:/Base/OpenChessCoach/stockfish.exe); nothing in the main repo
  was modified.

### Requests for other tracks

- **Engine/API track:** land the mate-0 handling in `apps/api/src/engine.js`
  (accept `info depth 0` lines without `pv`; map `mate 0` to a lost score
  for the side to move — the overnight session's uncommitted fix A). That
  will fix the 2 pre-existing probe:review failures, and it will also stop
  the delivered mate from inflating winDrop (~50 pts), which currently
  makes it appear as a key-moment "swing" and raises White's Middlegame
  mean loss on the fixture.
- **Release track (informational):** `probe:review` on branch
  track/review-ui will stay red on those same 2 engine checks until the
  engine fix lands; every summary phase-grade and key-moment check is
  green.

## 2026-10-21 — Prompt B2: accessibility + responsiveness audit and fixes

Committed as `ccafeab` ("Add a11y audit and fixes for review screens"); this
log section is committed separately after.

### What was done

1. **New probe `npm run probe:a11y`** (`apps/web/scripts/probe-a11y.mjs`,
   one `scripts` line added to `apps/web/package.json`; no new dependency —
   Playwright is already a devDependency). Audits the draft screen (with the
   import dialog), the pre-review summary, and the move-by-move workspace at
   1440x900, 768x1024, and 390x844, using Playwright's accessibility snapshot
   (`locator.ariaSnapshot()`, the current API in Playwright 1.64 — the legacy
   `page.accessibility` is gone) plus DOM checks:
   - accessible names for every interactive control (accessible-name priority
     chain in a DOM sweep, cross-checked against the aria snapshot: nameless
     interactive roles and missing sentinel names fail);
   - tab order: full Tab-cycle walk that is independent of the walk's starting
     focus (Chromium keeps a sequential-focus starting point after blur), all
     enabled controls reachable, DOM order preserved, no positive tabindex,
     no keyboard traps (stuck focus or uncompleted cycle), Shift+Tab escapes
     sampled controls;
   - visible focus on every control (focused vs unfocused computed styles:
     outline, box-shadow, opacity, borders, background, color, parent);
   - contrast >= 4.5:1 for all visible text including placeholders (alpha
     blended over ancestor backgrounds; disabled controls exempt per WCAG
     1.4.3; sr-only/aria-hidden text excluded);
   - touch targets >= 44x44 at 390x844 (board-owned controls reported as
     cross-track warnings, not failures);
   - coach bubble: role=status aria-live=polite when idle, aria-live=off +
     aria-busy during autoplay, polite again after pausing;
   - eval bar aria-label at every ply incl. the empty state; evaluation graph
     aria-label plus a data summary via aria-describedby;
   - prefers-reduced-motion: eval bar/graph report no transitions or
     animations under `reducedMotion: 'reduce'` emulation (bar still
     animates without it);
   - import dialog: focus starts inside, stays contained over 24 mixed
     Tab/Shift+Tab presses, Escape closes, focus returns to the opener.
   Uses WEB_PORT/API_PORT track-port isolation like probe:review
   (5202/8202 here).
2. **Fixes in owned files** (`review.jsx`, `review.css`):
   - coach bubble live region suppressed during autoplay (aria-live=off,
     aria-busy) so screen readers are not re-announced once per second;
   - evaluation graph now exposes a text alternative (sr-only summary of
     first/highest/lowest/end win percentages, attached via
     aria-describedby);
   - import dialog keyboard support: focus moves in on open, Tab/Shift+Tab
     contained while open, Escape closes, focus restored to the Import PGN
     button;
   - review.css: mobile touch targets — every review-screen control except
     the board's own squares/appearance trigger reaches 44x44 (min-height +
     min-width at <=700px);
   - review.css: input/select/textarea keep a visible :focus-visible outline
     (some shared input styles remove it); placeholders use --text-muted
     (4.5:1) instead of the browser default;
   - review.css contrast fixes for review-screen content: summary
     player/accuracy captions and phase dashes --text-dim (4.2:1) ->
     --text-muted; game-stats classification symbols switched to dark glyphs
     on the colored circles (blunder circle darkened via color-mix so its
     white glyph passes); stats counts use --text-hi (colored counts missed
     4.5:1); primary buttons in review screens use --accent-deep (4.8:1,
     was 2.8:1) — selectors deliberately out-specify styles.css rules that
     load later;
   - review.css: prefers-reduced-motion block disables eval bar/graph
     transitions (styles.css already had one for buttons);
   - during development the probe itself needed two corrections (not app
     bugs): the tab walk became starting-position-independent, and the sweep
     now blurs focus before capturing unfocused style baselines (a previous
     audit's Shift+Tab sample or click could pollute them).

### Commands executed and exact results

- `npm test --workspaces --if-present`: exit 0 (web 29/29, api 53 with 0
  fail, chess-core 34/34). Re-run before both commits: exit 0.
- `npm run build`: exit 0 (vite 6.4.3). Re-run before both commits: exit 0.
- `npm run probe:a11y` (WEB_PORT=5202 API_PORT=8202): **A11Y PROBE PASSED** —
  names, tab order, visible focus, contrast, touch targets, live region,
  text alternatives, reduced motion, import-dialog behavior all green at all
  three viewports; no console errors; 195 cross-track warnings (all
  board-owned squares at 27px). Development iterations before the passing
  run surfaced and fixed the findings listed above (86 failures -> 14 -> 0).
- `npm run probe:review` (gate check that B2 did not regress B1): same
  result as the B1 baseline — PROBE FAILED (2), both pre-existing engine
  failures (delivered-mate eval "0.0"; see B1 section above). Every other
  probe:review check passes; no regressions from B2.
- Ports 5202/8202 verified free and no stray node/stockfish processes left
  after the runs.

### Failures

- None in owned scope; probe:a11y exits 0. The only red checks anywhere are
  the 2 pre-existing engine mate-0 failures already requested in B1.

### Unverified items

- Screen-reader behavior itself (NVDA/JAWS/VoiceOver) — the probe verifies
  the semantics they consume (names, roles, live-region behavior), not an
  actual screen reader.
- Real touch devices: targets verified by geometry at 390x844 only.
- Board internals (Board.jsx): squares (27px at mobile) and the 34px
  appearance trigger remain below 44px and are excluded from owned fixes;
  the appearance popover's controls were not audited (popover never opened
  by the probe).
- The a11y probe measures the fixture review (7 plies); long games with
  scrolled move lists were not separately audited (probe:review covers the
  move-list scrolling behavior).

### Requests for other tracks

- **Board track (Board.jsx):** at 390x844 the 64 squares measure ~27x27px
  and the appearance trigger 34x34 — below the 44px touch-target bar.
  Growing them needs a board-width/layout change in Board.jsx (not doable
  from review.css without breaking the board's aspect-ratio layout).
  probe:a11y reports these as warnings, so the suite stays green, but they
  remain open accessibility findings.
- **Design-token owner (styles.css):** `.primary` (white on --accent) is
  2.8:1 app-wide. Review screens now override it locally with
  --accent-deep (4.8:1); consider fixing the token globally.
- **Engine/API track:** unchanged from B1 — land the mate-0 handling in
  `apps/api/src/engine.js` to turn probe:review's 2 remaining failures
  green.
- **Release track (informational):** `npm run probe:a11y` is green on
  track/review-ui; `probe:review` stays red only on the 2 pre-existing
  engine checks.

## 2026-10-22 — Prompt B3: review-screen state hardening

### What was done

Resumed from a compacted session whose `probe-states.mjs` draft had
degenerated into a syntax-error corpse; the file was deleted and rewritten
from scratch in syntax-checked chunks. The committed work (712afa1):

- `apps/web/src/main.jsx` — request-state machine around `runReview`:
  - `reviewInFlightRef` + `reviewInFlightPgnRef` guard: a second click on
    the SAME review is a no-op (double-click dedup); a DIFFERENT PGN
    abandons the running analysis (abort + request-id bump) before starting
    the new one, so a late result can never land as stale state. The
    in-flight key is only cleared when the finishing request is still the
    current one (an abandoned run cannot clobber a newer run's guard).
  - `reviewRequestIdRef` ids: results/errors from abandoned runs are
    dropped silently; `abandonRunningReview()` (New review, library open)
    aborts + invalidates; `cancelRunningReview()` (Cancel button) aborts
    with a "Review cancelled." info notice.
  - `batchInFlightRef` closes the same double-invoke window for batch
    reviews; a dead-value change to the final batch status (`complete:
    true` preserved) from the corrupted session was reverted.
- `apps/web/src/api/client.js` — `requestReview` forwards a caller
  `AbortController` signal (fetch + 503-retry) and now also rejects a 200
  with an empty `records` array instead of rendering an empty review.
- `apps/web/src/components/review.jsx` — `ReviewProgress` row (pulsing dot
  frozen under prefers-reduced-motion, aria-hidden elapsed counter with a
  single polite status line, Cancel button) rendered on the draft status
  row and inside the import modal; import tabs lock while analyzing;
  messages are tone-classed (`error` alerts vs `review-notice` status).
- `apps/web/src/components/review.css` — progress/notice styles; the
  reduced-motion rule covers the new progress dot.
- `apps/web/src/api/client.test.mjs` (new) — 11 unit tests for
  `fetchWithTimeout` (fast pass, own deadline, caller abort,
  already-aborted signal + reason propagation) and `requestReview`
  (malformed 400, invalid JSON, empty records, 503 retry fail/success,
  signal forwarding, 500 fallback message).
- `apps/web/scripts/probe-states.mjs` (new, `npm run probe:states`) — 9
  scenarios, each on a fresh page with a cleared library:
  1. success: real API review behind a briefly delayed route — progress
     row, ticking elapsed counter, locked tabs, offered cancel, summary
     lands, no notice, no NaN; the response is captured as the template
     for later scenarios.
  2. malformed: garbage movetext (parser error as role=alert) and a
     well-formed zero-move PGN (deterministic "no playable moves" 400),
     no stuck progress, Start re-enabled, and a follow-up review
     succeeds (recovery).
  3. engine failure: 500 body surfaced as an alert; controls recover.
  4. timeout: network-level request death leaves an alert notice, no
     stuck spinner, Start re-enabled.
  5. cancel: held request — elapsed ticks, tabs locked, Cancel removes
     the progress row and posts "Review cancelled." as role=status.
  6. partial: 200 with records for only 3 of 7 plies — summary + move
     view render, exactly the delivered records listed, no NaN anywhere.
  7. stale switch: analysis held, a seeded saved game is opened from the
     library mid-analysis — the opened game shows and the abandoned
     analysis never replaces it.
  8. double click: five SYNCHRONOUS Start clicks (React cannot re-render
     between them, so only the in-flight guard is under test) fire
     exactly one /api/review request.
  9. long game: synthetic 142-ply review built from the captured record
     shape + the long-game fixture moves — move view renders in ~82ms
     (budget 2500ms; no virtualization/capping needed, graph needs no
     downsampling at 142 marks), no sideways clipping, graph renders one
     mark per evaluated ply (85 points + 57 key dots), no NaN; autoplay
     advances, a pause holds for 2.6s (no leaked timer), End lands on
     ply 141, play-on-final restarts from the start by design, and
     unmounting mid-autoplay leaves a stable draft.
- `apps/web/fixtures/long-game.pgn` (new) — legal 142-ply game
  (chess.js-verified) for the performance scenario.
- `apps/web/package.json` — added the `probe:states` script.

### Commands executed and exact results

- `npm test --workspaces --if-present` — PASS: web 40/40, api 49 pass +
  4 pre-existing skips / 0 fail, core 34/34 (127 tests total, 0 failures).
- `npm run build` — PASS (vite, 1607 modules, 7.07s).
- `npm run probe:states` (WEB_PORT=5202 API_PORT=8202) — PROBE PASSED
  (all 9 scenarios; ~82ms 142-ply move-view render).
- `npm run probe:a11y` — A11Y PROBE PASSED (B2 guarantees hold with the
  new progress/notice UI).
- `npm run probe:review` — FAILED (2): the same two pre-existing
  engine-side failures documented in B1/B2 ("final mate position label
  '0.0' is not a mate (M<n>) label", "mate evaluation should saturate
  near the top of the scale, cy=75"); unchanged by this diff (nothing
  here touches mate-score handling) and already requested from the
  engine track.

### Failures

- The compacted session's `probe-states.mjs` draft was syntactically
  dead (missing parens + bracket imbalance from heredoc corruption).
  Fixed by deleting it and rewriting in <5KB chunks, each verified with
  `node --check` — no app code was affected.
- Two dead-value/clobber defects from the corrupted session were caught
  in the final diff review and fixed before committing: the final batch
  status flag was reverted to `complete: true`, and the stale-run
  `finally` no longer clears a newer run's in-flight guard.
- Probe-side fixes during bring-up (no app changes): expected-resource-
  error console lines tolerated in deliberate-failure scenarios; the
  Cancel click targets the modal's button (the status-row twin sits
  behind the backdrop); the move-list count includes the start entry;
  the synthetic long payload must carry the long-game PGN or it
  collides with the short fixture's review-cache key; graph key-moment
  plies render as dots, and the draft detector must not match the
  draft's own `.review-workspace` container.

### Unverified items

- probe:states scenario 5 (cancel) and 7 (stale switch) use held/aborted
  routes to stay deterministic; the API-side effect of a client abort
  (engine work actually stopping server-side) is the API track's
  territory and was not measured.
- The client's own 300s `Request timed out` deadline cannot be waited
  out in a probe; it is covered by unit tests, while the probe exercises
  the network-level timeout error state.
- The different-PGN abandon branch inside `runReview` is currently
  unreachable through the UI (every review start control disables while
  analyzing); it is defense-in-depth for future UI paths. The reachable
  switch paths (library open, New review) are probed.
- Autoplay leak-freedom is verified behaviorally (2.6s pause hold,
  post-unmount stability) plus the existing effect cleanup; live timer
  handles were not instrumented.
- Batch review state (batchInFlightRef) has no probe scenario; B3's scope
  was the single-review screen and the batch flow was not changed beyond
  the double-invoke guard.
- Real screen readers and real long-engine-run timings (the success
  scenario uses the 7-ply fixture) remain unverified.

### Requests for other tracks

- **Engine/API track:** unchanged from B1/B2 — land the mate-0 handling
  in `apps/api/src/engine.js` to turn probe:review's 2 remaining
  failures green. Additionally, consider a server-side guard so an
  aborted client request stops engine work promptly (the web client now
  always aborts on cancel/switch).
- **None new for Board/styles owners.**
