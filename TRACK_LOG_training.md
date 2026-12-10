# Track log — training (Track C, worktree occ-training, branch track/training)

## 2026-10-21 — C1: training-surface inspection, probe:training, defect fix

**What was done**

Inspected the ten assigned surfaces and recorded what each does today, its
data source, end-to-end status, and local persistence (table below). Added
`probe:training` (`apps/web/scripts/probe-training.mjs`), a text-only
Playwright probe that seeds fixture data and exercises every route end to
end, plus an empty-storage offline pass. Added unit tests for the training
pure logic and for the API response parser. Fixed one clear defect.

**Surface inventory (as inspected)**

| Surface | What it does today | Data source | End to end? | Stub? | Persisted locally |
| --- | --- | --- | --- | --- | --- |
| Puzzles `/puzzles` | One-move tactics from public Lichess games; board solve, +12 rating on first solve, live-analysis panel, optional OpenCoach clue/explain, "New random set" | `GET /api/puzzles/public` (server fetches lichess.org puzzle batch) | Yes with API+network; graceful empty state offline (verified) | No | puzzle pool + training progress (rating, solved, solveTimes, daily) in localStorage |
| Woodpecker `/woodpecker` | Five rounds of public puzzles, each served only once; solve-time bars; cycle 1/5 | Same public endpoint, filtered by served keys | Yes; "no new puzzles" message when the batch is exhausted (verified) | No | served-key set, puzzle pool, woodpecker cycle/complete flags, solve times |
| Blunder Shield `/shield` | Two-choice decision drill from your reviewed critical positions (played move vs engine move, order randomized) | Saved reviews | Yes — trap path, Try again, safe path verified | No | nothing beyond the review library + training progress |
| Blunder Fix `/training` | Replay your critical mistakes and find the engine's stored best move | Saved reviews | Yes — verified (solve + advance) | No | training progress |
| Conversion Trainer `/conversion` | Play any move that keeps a >1.5-pawn advantage; move is engine-checked | Saved reviews + `POST /api/analyze` (local Stockfish) | Yes — accept and reject paths verified | No | training progress |
| Sparring `/sparring` | Play persona bots with tilt meter and chatter; replies from `POST /api/bot/move` | Local engine | Yes — reply, chat, New game, recovery panel verified | Strength is simulated (Stockfish depth/variation), not real Elo | Nothing (session only) |
| Daily plan `/daily` | Four tasks (tactics/review/opening/shield) with done/undo toggles and Start navigation; tasks auto-complete from training actions | Library + imported openings + progress | Yes — toggles, persistence, navigation verified | No | `trainingProgress.daily` |
| Chess DNA `/dna` | Five evidence-based dimensions, weakest first, identified-player moves only | Library + training progress | Yes — scores verified | Clock dimension is explicitly scoreless by design | Nothing (derived) |
| Leaderboard `/leaderboard` | Local-only metrics: reviews, critical positions, streak, rating, solved | Library + training progress | Yes — verified | Local by design (no network leaderboard) | Nothing (derived) |
| Game library `/library` | List saved reviews (cap 50), Open into the full review screen, Delete | localStorage + IndexedDB (IndexedDB primary, merged) | Yes — delete persistence and open-into-review verified | No | The reviews themselves |

**Defect fixed**

- `apps/web/src/api/client.js` — `parseJsonResponse` surfaced raw browser
  exceptions ("Failed to execute 'json' on 'Response': Unexpected end of
  JSON input") when the backend or dev proxy answers with an empty or
  non-JSON body. It now falls back to each caller's friendly message.
  Covered by `apps/web/src/api/client.test.mjs` (5 tests).

**Tests added**

- `apps/web/src/state/training.test.mjs` (10 tests): candidate grouping for
  critical/conversion/tactics modes, answer-move fallback chain, the
  Woodpecker served-key/no-repeat guard, and public-puzzle normalization
  including the ply-offset tolerance and malformed-entry rejection.
- `apps/web/src/api/client.test.mjs` (5 tests): response parsing fallbacks.

**Probe**

`npm run probe:training` (from `apps/web`) — 21 scenarios, all passing:
11 seeded (fixture reviews built through the real chess-core classification
pipeline; API calls fulfilled in-page; lichess.org tripwire armed) and 10
empty-storage offline scenarios. Uses WEB_PORT=5203 / API_PORT=8203 (the
API server is never started; API_PORT is reserved for coordination).

**Commands and results**

- `npm test --workspaces --if-present` — web 24/24, api 49 pass + 4 skipped
  (pre-existing engine skips), core 34/34; 0 failures.
- `npm run build` — vite build OK.
- `npm run probe:training` — PROBE PASSED (21 scenarios, 0 console errors).

**Design gaps observed (documented, not built)**

- Woodpecker fetches five *fresh* sets rather than repeating one set five
  times (classical method); the copy labels this intentional.
- Blunder Fix and Conversion Trainer solves do not map to any daily task.
- Library Delete has no confirmation and no undo.
- `trainingCandidates` does not validate `answerUci` legality, so corrupt
  review data can yield an unsolvable Blunder Fix item (Skip still works).
- Server endpoints `/api/puzzles/generate`, `/api/training/session`,
  `/api/training/woodpecker`, `/api/training/shield` have no web callers.

**Requests for other tracks**

- Review track: `apps/web/src/main.jsx` `runReviewBatch` calls
  `fetchEngineHealth()` without importing it from `./api/client.js`; the
  ReferenceError is silently swallowed, so batch concurrency always falls
  back to 2 and worker-aware sizing never happens. One-line import fix.
  (Track C will fix this in C2, where main.jsx is in its scope.)

**Unverified**

- Real-engine integration behind the stubbed endpoints (covered by
  `probe:review`), audio feedback, and visual appearance (text-only probe).

**Commits**

- C1 code: 69f3c8a

## 2026-10-21 — C2: Opening Trainer from saved reviews

**What was done**

Built review-driven opening drills and promoted the Opening Trainer out of
the disabled Upcoming group. Everything is local: no engine calls for the
drills (answers are checked against the engine best move stored in the
review), no cloud, no analytics.

- `apps/web/src/state/openingDrills.js` (new): the drill pipeline and
  scheduling. `firstOpeningError` picks the first opening-phase (first ten
  plies, matching the book-phase convention) inaccuracy/mistake/miss/blunder
  per saved review and skips records with no stored best move;
  `openingDrillsFromLibrary` groups drills by position (repeated mistakes
  first, then severity) and merges sources; `isDrillMoveCorrect` checks the
  played move against the stored UCI (or its SAN). Leitner scheduling:
  boxes 0-5 with 10-minute to 1-month intervals, correct answers promote one
  box, misses reset to box 0; `drillQueue` orders due drills by dueAt, then
  unseen drills by repetition, and reports what is scheduled ahead.
  Persistence is a new `openchesscoach.openingDrillProgress` localStorage key
  in the same style as the existing state modules.
- `apps/web/src/components/openingDrills.jsx` (new): the drills panel. Summary
  (due/new/scheduled + start button), board drill flow (wrong answer offers
  Try again / Show the move; solved or revealed drills show the explanation
  — played move, classification, win chance, sources, engine move — plus the
  next review interval), session-complete state, and an empty state whose
  button opens Game Review. A first-try correct solve marks the daily
  opening task via the existing `onDailyComplete` wiring.
- `apps/web/src/pages/openings.jsx`: renders the panel at the top of the
  library branch; accepts `library` and `onOpenReview`.
- `apps/web/src/main.jsx`: Opening Trainer moves into the enabled Training
  nav group; Upcoming keeps only Courses; passes the new props; also
  imports the previously missing `fetchEngineHealth` so `runReviewBatch`
  sizes concurrency from the engine worker count instead of silently
  catching a ReferenceError (the C1 finding — main.jsx is in this track's
  scope for C2).
- `apps/web/src/data/external-links.js` + its test: "In the meantime" links
  now exist only for Courses, per the prompt.
- `apps/web/scripts/probe-links.mjs`: meantime expectations updated to one
  Courses block with 3 links.
- `apps/web/scripts/probe-training.mjs`: four new scenarios —
  `opening-drills` (nav placement, one fixture drill, first-try solve,
  +1-day schedule, persisted box 1, daily task marked, session complete),
  `opening-drills-lapse` (wrong answer, Try again, retry-correct reschedules
  in 10 minutes), `opening-drills-reveal` (wrong answer then reveal persists
  a box-0 lapse and does not mark the daily task), and
  `empty: opening-drills` (empty state + working Open Game Review button).

**Unit tests**

`apps/web/src/state/openingDrills.test.mjs` — 14 tests covering the grouping
(first-error extraction, opening-phase bounds, missing-best-move skip,
position grouping with occurrence ordering and source merging, malformed
input), the answer check, and the scheduling (box promotion/reset/cap,
interval math, attempt accumulation, due/fresh/scheduled queue ordering,
localStorage round-trip and corruption rejection). The existing
`external-links.test.mjs` meantime expectation was updated for the
Courses-only map.

**Commands and results**

- `npm test --workspaces --if-present` — web 38/38, api 49 pass + 4 skipped
  (pre-existing engine skips), core 34/34; 0 failures.
- `npm run build` — vite build OK.
- `npm run probe:training` — PROBE PASSED (25 scenarios, 0 console errors,
  lichess.org tripwire clean).

**Failures and fixes during the work**

- Two probe-side bugs found and fixed while iterating: the nav route alias
  (`/opening`, not `/openings`) and a `drills`/`drill` testid mismatch in a
  post-session assertion. The reveal scenario initially assumed a Show-the-
  move choice exists before any answer; the UI (by design) only offers it
  after a wrong move, so the probe now plays a wrong move first.
- One probe expectation corrected against real app data (DNA conversion 75,
  not the hand-computed 50) during C1's probe bring-up — recorded here for
  completeness since it shaped the fixture assertions.

**Unverified**

- `probe:links` was NOT run: it owns ports 5173/5000 and starts the real
  API, whose public-puzzle fetch would reach lichess.org — outside this
  track's no-network constraints. Its meantime expectations were updated
  and the same facts (one Courses block, three links, Courses-only disabled
  state) are asserted in `probe:training`.
- Real-engine integration behind the stubbed endpoints (covered by
  `probe:review`), audio, and visual appearance (text-only probe).

**Requests for other tracks**

- Review track: none remaining for main.jsx (the `fetchEngineHealth` import
  was fixed here). If the review track also patches it, keep whichever
  lands second.
- API track (informational): the dead training endpoints listed in C1
  remain unused.

**Commits**

- C2 code: 5dc0eb4

## 2026-10-21 — C3: Daily plan and Chess DNA from real local data

**What was done**

Both pages now derive everything they show from data saved in this browser.
No network calls, no cloud, no analytics, and the rating-estimation code was
not touched (no rating model is used or invented).

- `apps/web/src/state/dailyPlan.js` (new, pure): `buildDailyPlan` suggests
  five tasks with minute estimates — One-move tactics (always available,
  ≈5 min), Review a recent game (≈10 min), Opening drills (due/new counts
  from the C2 Leitner queue, plus due Lichess-study cards or study lines as
  fallbacks), Retry recent blunders (distinct retryable critical positions
  from the latest five games, capped, ≈2 min each), and Convert winning
  positions (the Conversion Trainer filter: advantage-losing
  inaccuracies/misses). `recentRetryTargets` dedupes by position and skips
  records with no stored engine best move; `dueStudyCards` counts due study
  cards; `currentStreak` computes consecutive active days locally from the
  persisted daily timestamps (today, or yesterday when today is still
  empty), capped at a year.
- `apps/web/src/state/dnaStats.js` (new, pure): six dimensions computed only
  from saved data — Accuracy trend (per-game accuracies of identified
  games, oldest first, with a halves-based direction reading; labeled
  experimental), Mistake types (blunder/mistake/miss/inaccuracy counts
  across identified-player moves), Opening mistakes (opening-phase errors
  per game and distinct retry positions, reusing the drill bounds), Time
  pressure (mistakes played with ≤30 s left, measured only when the saved
  PGNs carry [%clk] stamps via parseClockComments; labeled experimental
  with an explicit no-clock note otherwise), Conversion (advantage
  retention), and Tactics (training-puzzle accuracy). Identity-unknown
  games are excluded with a grammatical note. Weakest scores sort first;
  unscored dimensions show "—" with an honest caption.
- `apps/web/src/pages/insights.jsx`: DailyPlanPage renders the derived plan
  with per-task time chips, a Current streak stat (from `currentStreak`,
  which LeaderboardPage now reuses instead of its inline copy), and updated
  copy; DnaPage renders the six dimensions with the experimental styling.
- `apps/web/src/main.jsx`: `recordTrainingAttempt` now maps Blunder Fix and
  Blunder Shield solves to the daily `blunders` task and Conversion
  Trainer solves to `conversion`, so tasks complete automatically when the
  underlying practice happens (manual Mark done/Undo still works).
- `apps/web/src/assets/insights.css` (new, track-owned): the time chip and
  experimental trend styles; imported from insights.jsx so styles.css stays
  untouched.

**Empty states**

With no games and no training results the plan still shows all five tasks —
tactics available, the rest with "Set up games" and honest copy — and the
plan count reads 0/5. DNA renders six "—" cards, including the explicit
"no per-move clock data" note for time pressure. Both are asserted in the
probe's empty pass.

**Tests**

- `dailyPlan.test.mjs` (8): retry-target dedupe/window/cap/best-move skip,
  plan availability + estimates for empty and populated libraries, drill
  and study fallbacks, due study cards, streak walking (gaps, empty days,
  365 cap, today/yesterday semantics).
- `dnaStats.test.mjs` (9): identified-player matching for either color,
  clock parsing, time-pressure counting (only clocked games, threshold
  boundary), accuracy trend ordering and direction, mistake counts,
  opening bounds, a six-dimension assembly check (scores, ordering,
  experimental labels, identity note), and the empty-library honesty case.

**Probe**

`probe:training` (25 scenarios, PROBE PASSED, 0 console errors): the daily
scenario now asserts the five derived tasks with their counts and estimates
(1 fixture drill "From your saved reviews", 2 critical positions ≈4 min,
1 slipped conversion, 2-day streak), Mark done/Undo persistence at X/5,
Start navigation, and — end to end — that solving a Blunder Fix or
Conversion Trainer position auto-marks the matching daily task. The DNA
scenario asserts all six dimension values for the fixture (47.7 / — / 0 /
100 / 75 / 80), the mistake-type counts, the 8 timed moves with 0
low-clock mistakes, the two Experimental labels, and the identity note.
The empty pass asserts 0/5 and six "—" DNA cards.

**Incident during the work**

A probe edit sliced the wrong byte range and deleted the scenario-runner
infrastructure from `probe-training.mjs`. Recovered by restoring the
committed file from HEAD via `git show` (no checkout/reset used) and
re-applying the C3 patches surgically; the final probe diff against HEAD
was reviewed before running. The committed history was never affected.

**Commands and results**

- `npm test --workspaces --if-present` — web 55/55, api 49 pass + 4 skipped
  (pre-existing engine skips), core 34/34; 0 failures.
- `npm run build` — vite build OK.
- `npm run probe:training` — PROBE PASSED (25 scenarios, 0 console errors,
  lichess.org tripwire clean).

**Unverified**

- `probe:links` still not run (ports 5173/5000 and a real API → lichess.org,
  outside this track's no-network constraints), unchanged in this prompt.
- Visual appearance and audio (text-only probe); real-engine endpoints
  remain stubbed (covered by probe:review).

**Requests for other tracks**

- None new. Previously logged items (dead API training endpoints;
  probe:links port ownership) remain informational for the release track.

**Commits**

- C3 code: b42d9d1
