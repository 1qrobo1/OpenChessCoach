# TRACK_LOG_H

## Session: API hardening, lane H (H1 + H2)

**Date:** 2026-10-29
**Worktree:** `C:\occ-api`  **Branch:** `lane/api-hardening`  **Base:** `20f93bf`

Status: H1 and H2 complete. H3 (live-engine abort measurement) not run in this
session — it needs Stockfish and an exclusive machine; see "Not done" below.

## H1 — five hardening items

Each item was reproduced by a test before the fix.

1. **Work queue stops claiming after a rejection** (`src/work-queue.js`).
   The pre-existing `test/work-queue-failure.test.js` failed with
   `no items may start after the rejection (started: 0,1,2,3,4)`: the queue
   rejected with `Promise.all` while the surviving workers kept pulling items.
   Fix: workers share a `stopped` flag, the first rejection records the error
   and releases the queue immediately, in-flight items still finish, and no
   worker claims another item. Public signature unchanged.
   Note: the same test file's last assertion was invalid — it compared an
   `assert.rejects` promise (which resolves to `undefined`) with the expected
   error — so it now compares the captured error value instead. This is a
   correction of the assertion, not a weakening: it still requires identity
   with the original error object.
2. **Bot request deadline** (`src/bot.js` unchanged; `src/server.js`).
   `POST /api/bot/move` now races the move selection against
   `BOT_REQUEST_DEADLINE_MS` (default 30000, test overrides it) and answers
   `504 { error: "Bot move exceeded the N ms request deadline" }`. The abort
   signal is passed to the engine so a real search is stopped as well.
   Test: `test/bot-deadline.test.js` with a stubbed engine whose promise never
   settles (fails without the deadline).
3. **Coach record validation** (`src/server.js`).
   `POST /api/coach` rejects malformed `review.records` with `400` and a
   specific message (`san`, `moveNumber`, `classification.type`) before any
   reply is rendered, for both local and remote providers.
   Tests: `test/coach-records.test.js` (6 tests, includes a well-formed review
   that must still answer without "undefined").
4. **Upstream `response.ok` before parsing** (`src/server.js`).
   `GET /api/puzzles/public` previously called `response.json()` before
   checking `ok`, so an HTML error page surfaced as a JSON syntax error. It now
   uses `readJsonResponse()`, which parses once, reports
   `... returned HTTP 500` (with a JSON body's `error` appended) for failures
   and `... returned a non-JSON response` for a 200 HTML body.
   Tests: `test/upstream-fetch.test.js` (3 tests, mocked `fetch`).
5. **Puzzles/generate records cap** (`src/server.js`).
   The reviewed-records path is capped at the same 512 KB ceiling as PGNs and
   answers `413 { error: "Reviewed records exceed the 512 KB limit" }`.
   Tests: `test/puzzles-records-cap.test.js` (oversize → 413, small set → 200).

No classification code was touched.

## H2 — typed engine errors

`src/engine.js` now exports `EngineError` and `ENGINE_ERROR_CODES`
(`ENGINE_TIMEOUT`, `ENGINE_UNAVAILABLE`, `ENGINE_NO_EVAL`, `ABORTED`,
`INVALID_FEN`). Every rejection that originates in the engine layer is typed:

| Code | Existing message(s) kept | Route status |
|---|---|---|
| `ENGINE_TIMEOUT` | `Engine initialization timeout`, `Engine timeout` | 504 |
| `ENGINE_UNAVAILABLE` | `Engine exited`, `Engine shut down`, `Engine worker retired after idle cooldown`, spawn/EPIPE messages | 503 |
| `ENGINE_NO_EVAL` | `Engine returned no evaluation` | 502 |
| `ABORTED` | `Analysis cancelled` | 499 |
| `INVALID_FEN` | `Invalid FEN` | 400 |

`src/server.js` maps the code with `engineErrorStatus()` in `/api/analyze`,
`/api/bot/move`, `/api/review`, `/api/training/shield` and
`/api/coach/explain-move`; the old `/engine|timeout|stockfish/` message match in
`/api/review` is gone (a plain error whose message mentions the engine now
returns 400, proven by a test). Success paths are unchanged.
Tests: `test/engine-errors.test.js` (7, one per code plus keep-the-message
checks) and `test/engine-error-mapping.test.js` (7 route tests).

Existing test whose message expectation changed: none. No existing assertion
had to be relaxed or edited; the only edit to an existing test file is the
invalid final assertion in `test/work-queue-failure.test.js` described above.

## Commands run and exact counts

```
cd C:\occ-api\apps\api ; set STOCKFISH_PATH= ; node --test
  tests 119  pass 113  fail 0  skipped 6  exit 0
cd C:\occ-api ; set STOCKFISH_PATH= ; npm test --workspaces --if-present
  @openchesscoach/web   tests 9    pass 9    fail 0  skipped 0
  @openchesscoach/api   tests 119  pass 113  fail 0  skipped 6
  @openchesscoach/core  tests 53   pass 53   fail 0  skipped 0
  exit 0
```

The 6 api skips are the live-Stockfish tests (skipped because
`STOCKFISH_PATH` is cleared). Baseline before this session was api
94/87 with 1 failure; the delta is the added tests above.

## Not done / limitations

- **H3** (measure whether aborting a review stops Stockfish on port 8211) was
  not run: it requires `stockfish.exe`, an exclusive machine and a 35 s
  measurement window, and it is explicitly excluded from running alongside Q2.
  Two small observations for whoever runs it: `/api/review` already aborts the
  engine search on client disconnect (`res.on('close')` → `controller.abort()`
  → `stop` on the active worker), and queued (not yet started) searches are
  removed from the pool queue on abort.- Tests were added for the deadline and for engine error codes; no test
exercises a real Stockfish process in this session (all 6 live tests skipped).

## 2026-10-29 — H3: abort-vs-engine experiment (run and verified)

Script: `apps/api/scripts/h3-abort-experiment.cjs` (new, experiment only; no
production file touched). The 98-ply fixture
(`packages/chess-core/test-fixtures/classification/chesscom-184313699910.pgn`)
is reviewed at depth 22 on the real server at port 8211, the HTTP request is
aborted after 5 s, and Stockfish's process count plus summed CPU are sampled
once a second for 30 s from a single PowerShell sampler (so the sampler itself
does not perturb the measurement).

**Result: PASS, exit 0.** Aborted client-side after 5,179 ms.

```
health before:          workers=0
engine before abort:    processes=2  cpu=0.97s
engine just after:      processes=2  cpu=1.13s
health mid-window:      workers=2
window:                 28.7 s, max stockfish processes 2
CPU growth over window: -1.25 s (-0.044 s/s)
verdict:                PASS - CPU stopped growing after abort
health after:           ok, workers=2
server log lines mentioning review: 0
post-abort analyze:     HTTP 200 (engine reusable)
```

Interpretation: no search survived the abort. The summed CPU actually fell
across the window (a killed/recycled worker's counter leaves the sum), and the
two remaining processes are idle pool workers that stay warm for the idle
cooldown by design — `health` reports workers=2 with no busy work, and a fresh
analyze request afterwards still answers, so the abort neither leaked a search
nor poisoned the pool. The route logs no completion line of its own, so "did the
route log completion" is vacuously 0; the server log tail is printed by the
script.

Because no processes remained searching after 10 s, the conditional fix ("only
if processes remain after 10 s") does not apply and no mock-engine test was
added, per the task.

Two observations from reading the code while setting this up: `/api/review`
already aborts engine work on client disconnect (`res.on('close')` ->
`controller.abort()` -> `stop` on the active worker), and queued searches that
have not started are removed from the pool queue on abort. H3 confirms both.

Run log: `C:\occ-api\h3-run.log` (untracked, kept as evidence).
