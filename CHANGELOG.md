# Changelog

This changelog groups the work on the current `lane/web-state` branch. Commits are listed by their short hash. The privacy/audit work through `302b563` is committed; the main documentation update is in `651a3b5`, with follow-ups correcting the raw-history entry and its production gating.

## Risk-closure pass — 2026-11-14

### Account histories, estimates, and request queue

- `0127b17` — Add per-account history ranges and serial older-archive loading. Chess.com keeps archive URLs and coverage, loads older months in bounded serial chunks with progress/cancel, and preserves already-fetched months on cancellation or failure. Lichess empty histories get a shape-only diagnostic, account estimates use 20+ points, and account removal clears cache/status.
- `87d32ee` — Log the raw Lichess rating-history response when every control parses empty; normal syncs keep the shape-only diagnostic.
- `302b563` — Make Lichess history diagnostics development-only, redact the account username and token-shaped fields, and test that production makes no console calls.
- `907b58d` — Show account-scoped ratings, estimates, and range controls. The dashboard and top-bar pill name the account, provider, and time control; the account page adds history ranges, older-month progress, and a single-account/single-control estimate band.

### Settings, privacy, and local data

- `96f4b9a` — Add settings backup and clear-data controls. Settings → Accounts exports a sanitized, versioned `openchesscoach-settings.json` (navigation plus public account configuration only), validates imports before applying them, and clears connected account data behind a confirmation. Reviews, the game library, and training progress are preserved.
- `2a5477c` — Remove real usernames from fixtures and document token persistence. The optional Lichess study token is explicitly described as localStorage data that survives reloads and tabs until Disconnect or Clear all account data. `shots-nav/` is ignored.

### Review graph

- `5e9c8b7` — Show move-number ticks at a real 12px in the evaluation graph. The SVG measures its rendered box instead of scaling a fixed 800-unit canvas; ticks use a 5-move cadence through 30 moves, a 10-move cadence for longer games, and only thin further when a narrow rail would collide. The old type-floor rule no longer hides them.

### Review library

- `d366444` — Stop the library cap from silently dropping reviews. Merging and saving never evict; ids stay strictly increasing when concurrent imports finish in the same millisecond. The library page exposes a 0–500 target (0 means unlimited), warns when the target is exceeded without removing anything, and trims only after an explicit confirmation. Persistence remains serialized and coalesced.
- `e1f236c` — Default the library target to 50 when no value is stored; explicit 0 remains unlimited.

### Verification and fixtures

- `baaff05` — Add regression checks for accounts, privacy, and review flows, including neutral fixture names in the navigation seed.
- `eeb25ad` — Cover 10, 30, and 100-ply graph tick cadence/contrast, three-account concurrent persistence, library target/trim behavior, unique review ids, and token clearing across local and session storage.
- Documentation changes for this pass are in `651a3b5`. They cover setup, provider/rate-limit behavior, the per-account/per-time-control rating model, estimate rules, graph ticks, library limits, token persistence, privacy/network inventory, export/import/clear semantics, and keyboard shortcuts.

## Earlier branch history

### Account ratings and training scope

- `130e7ce` — Build the per-account rating model and serial provider sync queue.
- `fe546d0` — Add account settings with labels, tags, and training inclusion.
- `ab02f0f` — Show account ratings on the dashboard and in the top bar.
- `e7078ef` — Scope training stats to selected accounts.
- `df1b5b1` — Add account tags and training scope to the account page.
- `593823b` — Style account tags, scope controls, and the account page.
- `e565e4f` — Test account-scoped training stats and rating isolation.
- `cc7eea5` — Polish account controls and add account UI checks.
- `8ec26fe` — Add a player account dashboard built from reviewed games.

Ratings remain per account and per time control; no view merges or averages them.

### Review workspace and board

- `1c91514` — Move the review move list into the right column.
- `f1830e7` — Wrap aside action rows instead of overhanging the column.
- `cf34b21` — Put the move list in its own tab, separate from the game report.
- `ae78294` — Remove the separate PGN viewer tab now that Moves covers navigation.
- `178283c` — Fit the Game report tab without scrolling at 16:9.
- `47f02a5` — Stop the two-column report table from colliding.
- `a712bb6` — Keep report badges legible at the compact size.
- `9955400` — Make classifications a vertical list and restyle only-move.
- `87b883d` — Drop the duplicate selected-move block from the compact report.
- `0f307f8` — Let the vertical report list fill taller 16:9 viewports.
- `391b79b` — Rebuild the game summary as a board with a compact report rail.
- `4decced` — Refine the summary rail around the evaluation graph.
- `a90c290` — Center summary counts under each player plate.
- `ff224b7` — Light the read-only board, center the review action, and split the graph.
- `3d230f4` — Make the Black half of the evaluation graph legible.
- `0eaff35` — Smooth the evaluation graph through every data point.
- `5f1d0a9` — Polish the Game Review summary screen.
- `89f7479` — Keep board controls off the pieces and scope review shortcuts.

### Navigation, settings, typography, and page system

- `8842a9a` — Switch Settings through one shared section rail.
- `060cc9e` — Unify workspace typography, contrast, and page width.
- `8006e39` — Polish the workspace page system.
- `2e9d662` — Make the training board the hero.
- `14acdb6` — Stop DNA units from collapsing and explain thin samples.
- `670a8bc` — Give Courses and the switched-off coach a real empty state.
- `da3c3e8` — Make the resource directory easier to read and operate.
- `36c17c8` — Derive daily plan completion from training evidence.

## Known limitations

- The game-level rating estimate remains experimental. The optional RatingNet ONNX model is not bundled, requires a clocked Chess.com/Lichess game of at least 10 minutes, and its weights license is unverified. See [OPEN_ISSUES.md](OPEN_ISSUES.md) for the low-band coverage and calibration gaps.
- The Review graph y-axis labels are omitted in the compact rail; the move-number x-axis ticks are visible at 12px and thinned to avoid overlap. The graph also has an aria summary and hover/focus tooltips.
- Public providers are still rate-limited. A slow provider delays later accounts because requests share one serial queue, but it must not block rendering or interaction. Cached data is shown as stale when refresh fails.
- There is no authentication for the local API or web app. Keep both bound to loopback and do not expose them on an untrusted network.
- The library target is a warning threshold, not an automatic eviction policy. Reviews can exceed it until you raise/remove it or confirm a trim. IndexedDB is the primary store and localStorage is a mirror; writes are serialized and coalesced.
- The optional Lichess study token is kept in localStorage until Disconnect or Clear all account data. It survives reloads and tabs, which is the deliberate trade-off for not re-entering it every session.
- The production web bundle is about 513 kB minified (157 kB gzip), so Vite still emits its 500 kB chunk-size warning.
- Optional cloud OpenCoach, Lichess study import, and YouTube embeds are user-initiated external requests. They are not part of the local-first default and are documented separately in the README.
- Existing deferred engineering work is tracked in [OPEN_ISSUES.md](OPEN_ISSUES.md), including review memoization, partial results on engine failure, opening-explorer request deduplication, and the remaining records-path size cap.
