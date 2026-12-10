# Merge notes: `ws/lane-dirty-snapshot` → `integrate/one`

> **LICENCE DECISION STILL PENDING.** The AGPL-3.0 text from
> `integrate/four` is retained in `LICENSE` only so the merge is not blocked.
> It is **not** a final licence choice. The project owner must choose the
> licence before release; do not copy this file as a statement that AGPL has
> been selected. Apart from the four licence fields inherited from the base
> branch, no package manifest licence field was changed by this merge.

Base: `ws/puzzles-full-line` (`integrate/one` tree matched
`ws/dirty-snapshot-f-integrate`, tree `7288c5a8a38bea1cde33c7caf686a9ddfc4f4c0d`,
before this merge). Incoming: `ws/lane-dirty-snapshot` (`8675dbc`), merged with
`--allow-unrelated-histories`. `four` below means the base/full-line side;
`lane` means the incoming snapshot side.

| # | Path | Winner | Ported / dropped changes |
|---|---|---|---|
| 1 | `.gitignore` | union | Kept lane's runtime/audit ignores plus four's library ignores. LAN launcher files are not merged, so their comments describe ignore rules only. |
| 2 | `ATTRIBUTIONS.md` | lane | Kept the sanitized, expanded attribution list; dropped four-only duplicate wording. |
| 3 | `CONTRIBUTING.md` | lane | Kept lane's contributor workflow; nothing four-only was removed from the workflow. |
| 4 | `LICENSE` | four | Kept four's complete AGPL-3.0 text. Licence choice remains pending (see warning above). |
| 5 | `OPEN_ISSUES.md` | lane | Kept lane's current issue list; stale four entries were not restored. |
| 6 | `README.md` | union | Lane's current structure and setup text with four's AGPL badge; all LAN/share sections and launcher instructions were deliberately left out. |
| 7 | `apps/api/package.json` | union | Union of scripts/dependencies; LAN-only `qrcode` dependency and LAN scripts omitted. |
| 8 | `apps/api/src/engine.js` | lane base | Lane's probe, backoff, health and queue foundation, plus four's typed `EngineError`, no-evaluation and mate-0 handling. Added `warmingUp` only for a true cold start; crash stays offline. |
| 9 | `apps/api/src/rating-pilot.js` | lane | Kept lane's sanitized fixture identities and pilot commands; four's duplicate command text dropped. |
| 10 | `apps/api/src/rating-reference.js` | union | Lane's sanitized reference data plus four's lookup/validation changes; no real usernames restored. |
| 11 | `apps/api/src/review.js` | union | Lane's abort-aware review flow plus four's classification profiles, mate handling and record shape; neither side's tests were deleted. |
| 12 | `apps/api/src/server.js` | lane base | Lane's origin/health/probe foundation, plus four's report router, classifier profiles, request caps, typed status mapping and validation. Review errors now include `code` and mark crash/timeout responses `retryable:false`. |
| 13 | `apps/api/src/work-queue.js` | lane | Kept lane's fair concurrency queue and cancellation semantics; four's smaller queue helpers were superseded rather than duplicated. |
| 14 | `apps/api/test/coach.test.js` | lane | Kept lane's account-scoped coach tests; four-only duplicate assertions were not restored. |
| 15 | `apps/api/test/cors.test.js` | lane | Kept the origin allowlist tests from lane; four's older CORS expectations were replaced. |
| 16 | `apps/api/test/engine.test.js` | union | Both typed-error/mate tests (four) and recovery/queue/health tests (lane) are present, plus a cold-start warming test. |
| 17 | `apps/api/test/review-concurrency.test.js` | lane | Kept lane's cancellation and queue-concurrency coverage. |
| 18 | `apps/api/test/review-rating-model.test.js` | four | Kept four's calibration/rating-model tests. |
| 19 | `apps/api/test/server-caps.test.js` | four | Kept four's body-size, cap and validation tests; lane's duplicate cap cases were not copied. |
| 20 | `apps/web/package.json` | union | Union of scripts; LAN launcher scripts and `qrcode` tooling omitted. |
| 21 | `apps/web/scripts/check-review-layout.mjs` | union | Lane's geometry/contrast checks with four's review fixtures; selectors updated for the cm-chessboard host. |
| 22 | `apps/web/scripts/probe-links.mjs` | lane | Kept lane's resource/link probe. |
| 23 | `apps/web/scripts/probe-review.mjs` | four | Kept four's review probe; it targets the current summary flow. |
| 24 | `apps/web/src/api/client.js` | lane base | Lane's request timeouts and one-retry behaviour plus four's review response checks. A 503 marked `retryable:false` now goes straight to the visible Retry action. |
| 25 | `apps/web/src/components/Board.jsx` | four | Four's tested cm-chessboard adapter won over lane's DOM board. Ported lane's appearance variables/control, then added move-input re-sync for async boards, all seven lane piece-set sprites and reduced-motion `animationDuration: 0`. |
| 26 | `apps/web/src/components/review.jsx` | lane base | Lane's import/summary shell, plus four's phase grades, key moments and PGN export. Imported four's component CSS; moved key moments/actions below the board grid so the summary panel and square board end on the same baseline. |
| 27 | `apps/web/src/components/shared.jsx` | lane base | Lane's shared page/header/empty components, plus four's engine status details. Added the warming state and a faster health poll while the first worker starts. |
| 28 | `apps/web/src/data/external-links.js` | lane | Kept lane's configurable external-link data and opt-out. |
| 29 | `apps/web/src/data/external-links.test.mjs` | lane | Kept lane's opt-out coverage. |
| 30 | `apps/web/src/main.jsx` | lane base | Lane's shell, navigation, analysis route and puzzle-review state; four's review wiring retained. Report-card practice is not wired into this shell (see limitations); its progress migration runs at startup. |
| 31 | `apps/web/src/pages/coach.jsx` | lane | Lane's settings/coach structure; the LAN network section was deliberately dropped. |
| 32 | `apps/web/src/pages/insights.jsx` | lane | Lane's insights/dashboard pages; four-only duplicate cards were not reintroduced. |
| 33 | `apps/web/src/pages/openings.jsx` | lane | Kept lane's openings page and daily-task integration. |
| 34 | `apps/web/src/pages/puzzles.jsx` | lane base | Lane's full-line solver, hints, wrong-move/retry, saved reviews and analysis hand-off, plus four's shared `PuzzleSolver`; Blunder Fix helpers and branch-specific copy retained. |
| 35 | `apps/web/src/pages/resources.jsx` | lane | Kept lane's external-resources page. |
| 36 | `apps/web/src/pages/sparring.jsx` | lane | Kept lane's sparring page. |
| 37 | `apps/web/src/state/appearance.js` | lane | Kept lane's presets, seven piece-set registry and normalizers; four's older theme-only shape was superseded. |
| 38 | `apps/web/src/state/library.js` | lane | Kept lane's library persistence, limits and review lookup. |
| 39 | `apps/web/src/state/training.js` | union | Kept four's full-line training solver plus lane's Blunder Fix helpers and account-scoped progress. |
| 40 | `apps/web/src/styles.css` | lane base | Lane's styles plus the four-only rules that were missing, with duplicate hover rules removed so all board/gear hover styles stay pointer-gated. Added piece-picker styling. |
| 41 | `apps/web/test/library-persist.test.mjs` | lane | Kept lane's persistence/limit tests. |
| 42 | `apps/web/test/state-pure.test.mjs` | union | Kept four's training-pure assertions and lane's appearance/navigation assertions, including all seven piece sets. |
| 43 | `apps/web/test/training-woodpecker.test.mjs` | lane | Kept lane's cycle/account tests with four's solver expectations. |
| 44 | `docs/beta-readiness-plan.md` | lane | Kept lane's current readiness plan; stale four-only dates were not restored. |
| 45 | `package-lock.json` | regenerated | Regenerated with `npm install` from the merged package manifests; LAN-only packages are absent. |
| 46 | `package.json` | union | Union of workspaces/scripts; LAN start/stop scripts omitted. |
| 47 | `packages/chess-core/package.json` | union | Union of exports/dependencies; no LAN tooling added. |
| 48 | `packages/chess-core/rebuild-accuracy-rating-lookup.cjs` | union | Kept lane's path/identity sanitation and four's lookup rebuild logic. |
| 49 | `packages/chess-core/rebuild-phase-reference-table.cjs` | four | Kept four's phase-reference rebuild; lane had no independent behavioural change. |
| 50 | `packages/chess-core/summarize-cpl-correlation-and-references.cjs` | lane | Kept lane's sanitized summarizer output/identities. |
| 51 | `packages/chess-core/src/index.js` | four | Kept four's tested core entry point. Lane had no unique core behaviour to port. |
| 52 | `packages/chess-core/test-fixtures/classification/chesscom-184162913840.pgn` | lane | Sanitized fixture identity; four's real handle removed. |
| 53 | `packages/chess-core/test-fixtures/classification/chesscom-184269272974.pgn` | lane | Sanitized fixture identity; four's real handle removed. |
| 54 | `packages/chess-core/test-fixtures/classification/chesscom-184313033620.pgn` | lane | Sanitized fixture identity; four's real handle removed. |
| 55 | `packages/chess-core/test-fixtures/classification/chesscom-184313699910.pgn` | lane | Sanitized fixture identity; four's real handle removed. |
| 56 | `packages/chess-core/test-fixtures/classification/chesscom-184330861686.pgn` | lane | Sanitized fixture identity; four's real handle removed. |
| 57 | `packages/chess-core/test-fixtures/classification/recent-long-positional-184509835874.pgn` | lane | Sanitized fixture identity; four's real handle removed. |
| 58 | `packages/chess-core/test-fixtures/classification/recent-opening-theory-184508972968.pgn` | lane | Sanitized fixture identity; four's real handle removed. |
| 59 | `packages/chess-core/test-fixtures/classification/recent-short-tactical-184514335690.pgn` | lane | Sanitized fixture identity; four's real handle removed. |

## Deliberately not merged

- LAN/share feature: `settings-network`, start/share/stop scripts, Docker files and
  README LAN sections remain on the snapshot branch and are absent here.
- Report-card practice UI is present as source but is not connected to the lane
  navigation shell; the migration that removes legacy report drills from the
  puzzle-training store is wired at startup. The report-card route/nav remains a
  known limitation of this merge.
- `scripts/phase6b-adapter.test.mjs` references `scripts/phase5b/b1-dataset.mjs`,
  which is absent on both parent branches. This failure is pre-existing, not a
  merge regression.

## Verification

- Core: 91/91. <!-- unverified: local merge verification, commit assigned after this note -->
- Web: 266/266 (unit, board e2e, puzzle e2e; serial test run on 2026-11-16). <!-- unverified: local merge verification, commit assigned after this note -->
- API: 158 tests, 155 pass, 0 fail, 3 skipped (optional cache/model checks). <!-- unverified: local merge verification, commit assigned after this note -->
- Review CI: polish, stress/interaction and live engine review all passed.
- Navigation: 94/94; rating states: passed; layout: passed; engine recovery: passed.
- Production build: passed.
- Browser walkthrough: hinted full-line solve, analysis route, wrong move/retry,
  ⌘K search, account rating, top-bar grid lock, PGN review with live Stockfish,
  and a live board-theme change; no application console errors.
