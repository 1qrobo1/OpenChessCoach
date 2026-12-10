# Merge readiness

Status as of this pass. Nothing has been pushed or merged.

## Branch state

- Branch: `lane/web-state`
- HEAD: `a19d643` (`Record the production logging fix in the changelog`)
- `main`: `55fa5e8`
- Commits ahead of `main`: 96
- Committed diff against `main`: 101 files changed, 20,287 insertions, 627 deletions
- Safety branch: `backup/pre-merge` points at `a19d643`
- Share mode, the start/stop launchers and their documentation are intentionally **uncommitted** and are not included in that diff or backup commit.

## Privacy and logging

- Working tree and `HEAD` contain no matches for the three known historical handles.
- Current-branch history, commit messages, README/CHANGELOG, fixtures, test names and screenshot file lists contain no matches on this branch.
- The all-refs blob scan found matches in 126 commits across 20 historical paths. They remain in history by explicit decision: no history rewrite was performed. A full hash/path report is in the handoff message.
- Two local ref names still contain a handle; they were not renamed because that is outside this pass.
- One broken checkpoint ref (`refs/cline/checkpoints/.../1`, missing parent `7192df2e...`) prevents a complete `git rev-list --all` traversal. The scan covered the 221 reachable commits it could enumerate.
- The raw Lichess rating-history log introduced in `87d32ee` was replaced in `302b563` with a development-only, redacted diagnostic helper. The test asserts production makes zero logger calls and that usernames and token-shaped fields are redacted.
- `apps/web/src` is clean of route/app logging except one `console.warn` for corrupted local review storage; it carries only the JSON parse error, not identity, tokens or ratings. The API request path (`server.js`) has only LAN startup errors/warnings. Offline research/pilot CLIs under `apps/api/src` (for example `rating-reference.js`) still print fixture names and ratings to their own terminal; they are not imported by the API server. No analytics, telemetry, Sentry, PostHog or Mixpanel integration exists.

## Uncommitted share mode

Changed tracked files:

- `README.md` (plain-language “Run on my PC” and “Share with the house”, firewall/DHCP/PIN guidance, later Docker note)
- `apps/api/package.json` and `package-lock.json` (`qrcode`)
- `apps/api/src/server.js` (LAN config/middleware, static serving, network endpoints, queue integration)
- `apps/web/src/account.css`
- `apps/web/src/components/settings-subnav.jsx` and `apps/web/src/pages/coach.jsx` (Network section)
- `apps/web/scripts/check-navigation.mjs` (six settings sections)
- `package.json`, `package-lock.json` (`start`, `start:local`, `start:lan`, `stop`)
- `.gitignore` (`.occ/` PID file)
- `apps/web/src/components/Board.jsx` (square aria-label)
- `apps/web/src/pages/puzzles.jsx`, `apps/web/src/state/training.js`, `apps/web/test/training-woodpecker.test.mjs` (Blunder Fix acceptance work)

New files:

- `.dockerignore`, `Dockerfile`, `docker-compose.yml`
- `apps/api/src/lan.js` (allowlist, Host/Origin checks, headers, rate limit, bounded queue, PIN auth, QR printing)
- `apps/api/test/lan.test.js` (13 tests, including the spoofed `X-Forwarded-For` case)
- `apps/web/src/components/settings-network.jsx` (read-only URLs/QR/PIN state and per-device storage note)
- `apps/web/test/dev-binding.test.mjs`
- `scripts/start-instance.mjs`, `scripts/start-local.mjs`, `scripts/start-lan.mjs`, `scripts/stop.mjs`
- `start.cmd`, `start-share.cmd`, `stop.cmd`
- this note

Blunder Fix assessment: the classifier slice is internally complete and its two focused unit tests pass. It is not browser/e2e tested for every Blunder Fix path. Committed review/dashboard code does not depend on the uncommitted `Board.jsx` or `puzzles.jsx` edits; the Board change is an independent accessibility improvement. Suggested split when approved:

1. Accessibility: `Board.jsx`.
2. Blunder Fix: `training.js`, `puzzles.jsx`, `training-woodpecker.test.mjs`.
3. Share mode: the API/LAN, settings, scripts, Docker, README, package and test changes.

## Checks run

- `npm test`: web 103/103; API 66 tests, 64 passed with 2 skipped; core 34/34; exit 0.
- `npm run build`: exit 0; `dist/assets/index-Dih5tEC2.js` 519.41 kB (chunk-size warning only).
- `REVIEW_CI_PORT=5200 WEB_PORT=5200 npm run check:review`: passed (polish, stress, live engine review).
- `BASE=http://127.0.0.1:5199 npm run check:nav --workspace @openchesscoach/web`: 94/94 passed (with the local API on port 5000).
- `BASE=http://127.0.0.1:5199 npm run check:rating --workspace @openchesscoach/web`: passed.
- `npm run check:layout --workspace @openchesscoach/web`: passed.
- `cd apps/api && node --test test/lan.test.js`: 13/13 passed (private/public ranges, spoofed `X-Forwarded-For`, Host/Origin, headers, PIN cookie/lockout, queue-full, queue-timeout, rate limit, loopback default).
- `npm start` and `start.cmd` on port 5308: listened on `127.0.0.1` only, printed the app URL, printed no LAN QR; `stop.cmd` stopped the saved PID and cleared `.occ/instance.json`.
- `npm run start:lan` and `start-share.cmd` on ports 5306/5309/5311: rebuilt after a source change, served the production build on `0.0.0.0`, printed the private URL(s), terminal QR, and the exact warning line; PIN login worked.
- A second browser context at `http://192.168.1.174:5311` completed a real Stockfish review over the LAN address (6 plies, White 99.0), rendered Settings → Network with QR, per-device storage note, PIN state and no-port-forward warning; no console errors. Security headers were present and there was no CORS allow header.
- Ctrl+C on the launcher printed `Stopping OpenChessCoach…`, terminated only its child tree and cleared the PID file. When sent through the `.cmd`/npm wrapper, Windows then showed its normal `Terminate batch job (Y/N)?` prompt; the README tells the user to press Y. Killing a dummy Node listener on port 5307 through `npm run stop` was refused, and the dummy kept serving.
- Body limit: a 2 MiB+ JSON review request received 413; Host/Origin checks rejected public values as tested earlier and in the unit suite.
- Secure-context probe over LAN HTTP: `isSecureContext=false`, `navigator.clipboard` unavailable; Worker and WebAssembly both worked.

## Known limitations / not verified

- Docker was not available on this machine, so `Dockerfile` and `docker-compose.yml` were not built or run.
- Only Windows was tested; Linux/macOS behavior and container health-check behavior are unverified.
- The automatic browser launch was not exercised during checks (`OCC_NO_BROWSER=1`); the launcher uses the standard Windows `start` command and the printed URL was verified in Playwright.
- The Windows firewall prompt and router DHCP reservation cannot be exercised from this machine; the README gives the exact Private-only steps and a way to find the current URL again.
- mDNS was intentionally skipped; the README documents a router DNS or Pi-hole record as the alternative.
- Clipboard copy is unavailable over plain HTTP; the Settings panel falls back to a message telling the user to copy the address manually.
- PIN sessions are in-memory and reset when the API restarts; there is no account system or TLS. The PIN is optional; without it, any private-network client with the URL can use the app.
- Rate limits and concurrency caps are per API process and per client IP. `X-Forwarded-For` is ignored unless `OCC_TRUST_PROXY=1`; forwarded public addresses are still rejected.
- The 10-minute request timeout is implemented but was not exercised end-to-end. The bounded analysis queue was exercised at the HTTP middleware level, not through a second simultaneous browser review.
- LAN checks used the current host IPv4 (`192.168.1.174`); another adapter/address may print a different URL, which is why the terminal and Settings panel both enumerate them.
- Historical handles remain in git history and two local ref names; no rewrite, push, or merge was performed.
