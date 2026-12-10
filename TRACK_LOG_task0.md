# TRACK_LOG_task0 — Configurable dev/test ports

## 2026-10-21 — Task 0 complete (main repo, branch ui/chesscom-review)

**Commit:** `b0d59c874c40b74a289190753d1193193ac88ef0` — "Make dev and test ports configurable via env" (7 files, +66/−29). This log file committed separately afterward.

### What was done
- `apps/web/vite.config.js`: server port and `/api` proxy target now read `WEB_PORT` (default 5173) / `API_PORT` (default 5000); added `strictPort: true` so a busy port fails clearly instead of silently sliding to 5174. Short comment documents both vars.
- `apps/api/src/server.js`: listen port reads `API_PORT` (legacy `PORT` fallback, default 5000); default `ALLOWED_ORIGINS` now derives from `WEB_PORT` (still `http://localhost:5173,http://127.0.0.1:5173` by default); added an `EADDRINUSE` handler that prints a clear message, retires Stockfish children, and exits 1. Staged by hunk so the pre-existing uncommitted WIP in this file stayed out of the commit and remains unstaged.
- `apps/web/scripts/check-review-layout.mjs`, `probe-review.mjs`, `probe-links.mjs`: probe URLs default to `WEB_PORT`/`API_PORT` (`LAYOUT_WEB_URL`/`LAYOUT_API_URL` still override the full URL); spawned API gets `API_PORT` env explicitly and spawned Vite gets `--port`, so spawned servers always match the probed URLs.
- Root `package.json`: added `dev:all` (same concurrently command as `dev` — starts API and web once each).
- `README.md`: documented `WEB_PORT`/`API_PORT` in the env table and the dev paragraph.

### Verification (all run, all passed)
- `npm test --workspaces --if-present`: 120 pass, 0 fail (web 15, api 68, core 37) — same before and after the change.
- `npm run build`: OK (vite 6.4.3, 1604 modules).
- `npm run check:layout`, `probe:review`, `probe:links` with defaults: all PASSED.
- Same three with `WEB_PORT=5299 API_PORT=8299`: all PASSED (spawned API on 8299, Vite on 5299, proxy followed `API_PORT`).
- Busy-port behavior: occupied port then started API (`exit=1`, clear "Port ... is already in use" message) and Vite dev script ("Error: Port 5299 is already in use", npm code 1) — no silent fallback.
- `dev:all` smoke test with `WEB_PORT=5299 API_PORT=8299`: exactly one listener per port, both health checks 200; servers stopped afterward (netstat clean).

### Failures
- None in verification. Two self-inflicted commit-staging mistakes, both caught and fixed before finishing: (1) the first log commit accidentally included the user's pre-staged `AGENTS.md`; (2) the first amend failed to remove it because `git restore --staged` restored from the bad HEAD. Fixed by restoring the index entry from the parent commit `b0d59c8`, amending, and re-staging `AGENTS.md` byte-identically (verified against a saved patch). Final log commit contains only `TRACK_LOG_task0.md`.
- One tooling hiccup: numeric params to read_file/terminal were rejected as strings; worked around with terminal/awk. The first package.json edit_file call failed on malformed JSON and was redone — no file was touched by the failed call.

### Unverified items
- `apps/web/.tmp-evalbar-probe.mjs` (tracked, marked TEMPORARY) still hardcodes the 5173/5000 defaults via `LAYOUT_*_URL ||` — left untouched because it carries another work stream's uncommitted changes; editing it would have mixed that WIP into this commit.
- `apps/web/screenshots/` is gitignored; its calibration helper was intentionally not updated.
- CONTRIBUTING.md still describes the default ports (still accurate); no `WEB_PORT`/`API_PORT` mention added there (README covers it).

### Requests for other tracks
- None required. Optional: if any track adopts `.tmp-evalbar-probe.mjs`, align its defaults with `WEB_PORT`/`API_PORT`.
- Note for all tracks: pre-existing uncommitted changes (including a pre-staged `AGENTS.md`) were preserved; `AGENTS.md` was temporarily unstaged for the commit and re-staged byte-identically afterward.

### Protected paths
- `packages/chess-core/data/` and `C:\Base\chess-data` were never read, searched, or modified. No `.env` file was read; no secrets or NVIDIA key were accessed or printed; no network calls made beyond loopback dev servers.
