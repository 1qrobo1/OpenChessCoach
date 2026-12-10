# OpenChessCoach

[![License: AGPL-3.0-only](https://img.shields.io/badge/license-AGPL--3.0--only-blue.svg)](LICENSE)

OpenChessCoach is an open-source, local-first chess review and training workspace. It reviews your games with Stockfish, classifies every move, computes Lichess-style accuracy and estimated game ratings, generates training puzzles from your own mistakes, and offers optional local (Ollama) or bring-your-own-key cloud coaching. By default, reviews, puzzles, settings, and coaching **stay on your machine** — no OpenChessCoach account, no cloud upload, no telemetry. The optional public rating accounts and OpenCoach cloud provider are opt-in; see [Privacy and network requests](#privacy-and-network-requests).

The stack is an npm workspaces monorepo:

- `apps/web` — React + Vite frontend (development at `http://127.0.0.1:5173`; the production build is served by the API at `http://127.0.0.1:5000`)
- `apps/api` — Express API hosting the Stockfish engine pool (default `http://127.0.0.1:5000`)
- `packages/chess-core` — shared chess rules, move classification, and accuracy math

## Requirements

- **Node.js 20 or newer** (verified on Node 24 — run `node --version` to check)
- **Stockfish** (see setup below)

## Stockfish setup

Stockfish is not bundled.

1. Download a release from [stockfishchess.org/download](https://stockfishchess.org/download/).
2. Either place the binary as `stockfish.exe` at the repository root **or** set the `STOCKFISH_PATH` environment variable to its full path.

## Run on my PC

This is the normal, private mode. Only this computer can open it.

1. Double-click **`start.cmd`**.
2. The first run may take a minute while it builds the app. It then starts the API and web app on `127.0.0.1` and opens your browser at `http://127.0.0.1:5000`.
3. Press **Ctrl+C** to stop. If you closed the window instead, double-click **`stop.cmd`** to clean up the saved instance.

Windows may ask **Terminate batch job (Y/N)?** after Ctrl+C. Press **Y**; the server has already stopped.

On a fresh checkout, run `npm install` once before the first start.

The same command from a terminal is:

```sh
npm install
npm start
```

`npm start` builds the web app when the production build is missing or out of date, starts the API and serves the web app from the same loopback-only port, then opens the browser. It never starts the Vite development server.

For development with hot reload, use `npm run dev` (API on `127.0.0.1:5000`, Vite on `127.0.0.1:5173`). Set `WEB_PORT` and/or `API_PORT` to run parallel checkouts side by side; both servers fail fast when their port is already taken.

Other useful commands:

```sh
npm test          # run all workspace tests
npm run build     # production build of the web app
```

## Supported rating providers and rate limits

Rating accounts are public usernames only. No password, OAuth token, cookie, or private game import is used for ratings.

| Provider | Public data used | Refresh and request behaviour |
|---|---|---|
| **Chess.com** | `/pub/player/{username}/stats`, the games archive list, and monthly public game archives | One serial provider queue. Waits 250 ms after stats before the archive list, then 300 ms before each monthly archive. Loads the newest 24 months initially and can load 24 older months on demand. Fresh for 12 hours. |
| **Lichess** | `/api/user/{username}` and `/api/user/{username}/rating-history` | Two serial requests per account, with a 300 ms gap. Fresh for 15 minutes. |

Both providers use the same single queue, so a slow or rate-limited request delays the next account but never blocks the page shell or interaction. A request is abandoned after 120 seconds. Cached data remains visible and is marked stale if a refresh fails. A `429` waits 60 seconds before retrying; other failures back off from 60 seconds and double up to one hour. Chess.com months already cached are not fetched again except for the current month. Lichess rating history carries rating points, not game results.

The optional Lichess study token is separate from rating accounts. Opening Explorer and study import send that token only to `lichess.org`; use a token with no scopes for Explorer, or `study:read` for study import. Never grant write permissions. The token is kept in this browser's localStorage until you disconnect or use **Clear all account data**, so it survives reloads and tabs. That persistence is deliberate; the alternative is re-entering it every session.

## Rating model

- An account is identified by **provider + public username**, for example `chesscom:alice` and `lichess:alice` are different accounts.
- Bullet, blitz, rapid, classical, and daily ratings are stored separately for every account. History is stored per account and per time control.
- Ratings are **never merged, averaged, or combined across accounts or time controls**. The primary account only chooses which account the top-bar pill and default account-page view show.
- “Include in training stats and recommendations” restricts which accounts feed training views. It does not alter the account’s own rating graph or any provider rating.

## Estimate rules

- **Game report rating** is an experimental calibrated estimate, not an account rating. It uses both players’ accuracy, is anchored by the average known PGN rating (1200 when neither rating is known), is rounded to the nearest 100, and is clamped to 100–3000.
- **RatingNet game level** is the optional ONNX-backed estimate. It requires a model at `RATING_MODEL_PATH`, a Chess.com or Lichess PGN, at least 10 minutes on the clock, a clock annotation for every move, and at most 100 plies. It reports an approximate 80% prediction range. Without the model, the UI explains why no estimate is available.
- **Account trend estimate** is a linear fit over at least 20 rating points from **one account and one time control**. The dashed band is a 95% residual range with a minimum of ±35 rating. A flat or falling trend is stated as such; the band is not a promise that the rating will rise.
- **Training rating** starts at 1500 and is a separate practice estimate. It is not the account rating shown in the top bar.

## Privacy and network requests

There is no OpenChessCoach account, analytics SDK, telemetry endpoint, or remote application backend. Game reviews, saved review history, training progress, navigation layout, and settings are stored in this browser. Stockfish analysis goes to the local Express API on your machine; that API does not forward game data to a third party.

With all optional features off, browser-originated remote requests are limited to the public provider endpoints listed above. These requests use `credentials: 'omit'` and no authorization header. The app does not send your library, review data, or local settings to Chess.com or Lichess.

Optional, user-initiated exceptions are:

- **Lichess Opening Explorer / study import:** requests go to `explorer.lichess.org` or `lichess.org` and include the configured Lichess token. Nothing is sent until you use those features.
- **OpenCoach cloud provider:** only when enabled and you ask a question; the configured OpenAI-compatible endpoint receives the game/position details needed to answer. Ollama requests go to your configured local endpoint.
- **YouTube:** an opening video embed or a link opens `youtube-nocookie.com` / `youtube.com`; nothing loads until you choose a video or follow the external link.

### Export, import, and clear account data

Settings → Accounts → **Export, import, or clear account data** provides:

- **Export settings** downloads `openchesscoach-settings.json` locally. It contains the navigation layout and public account configuration (provider, username, label, tag, training inclusion, primary account, time control, and training scope). It **never** contains Lichess tokens, cloud API keys, rating caches, game history, reviews, or training data.
- **Import settings** validates the format/version, navigation layout, and account fields before applying anything. Unknown providers are discarded, account fields are sanitized, and files over 200 KB are rejected. Imported accounts sync from their public provider; no secret is created or imported.
- **Clear all account data** removes connected public usernames, cached ratings and history, the legacy account key, the username saved by the import form, and the optional Lichess study token from this browser. Saved reviews, the game library, and training progress are deliberately left intact.

The export file is a local backup, not an account: nothing is uploaded when you export, import, or clear.

## Review library

- The library target defaults to **50** and can be set from **0 (unlimited) to 500** on the Game Library page.
- The target is not an automatic eviction rule. Reviews are never removed when a new review is saved or when libraries are merged. If the target is exceeded, the page says how many reviews are over it and offers an explicit **Remove oldest** action after a confirmation. You can raise the target or set it to 0 instead.
- IndexedDB is the primary store and localStorage is the fallback mirror. Writes go through one serialized, coalesced queue, so older snapshots cannot commit after newer ones. Concurrent imports receive strictly increasing review ids.

## Keyboard shortcuts

The search shortcut defaults to **Ctrl+K** (⌘K on macOS) and can be changed in Settings → Navigation. `/` opens search when the slash alias is enabled.

| Context | Keys | Action |
|---|---|---|
| Global | `g` then `h` / `p` / `r` / `l` / `u` / `,` | Today / Puzzles / Game review / Game library / Player account / Settings |
| Global | `g` then `d` / `t` / `o` / `s` / `c` / `n` | Chess DNA / Leaderboard / Opening trainer / Sparring / Coach chat / Navigation settings |
| Review summary and workspace | `←` / `→` | Previous / next move |
| Review summary and workspace | `Home` / `End` | Starting / final position |
| Review summary | `Space` | Play or pause move playback |
| Review workspace | `↑` / `↓` | Starting / final position |
| Review workspace | `Space` | Toggle autoplay |
| Review workspace | `R` | Reset to the starting position |

Shortcuts are scoped to the review surface and ignored while typing, while the command palette is open, or when a focused button/link owns Space. Other page hints are shown in the command palette.

## Review graph

The Review summary evaluation graph shows move-number ticks at 12px with at least 4.5:1 contrast. Ticks use every fifth move through 30 moves and every tenth move for longer games; if a narrow rail still cannot fit the labels, the cadence is thinned further rather than hiding or clipping them.

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `WEB_PORT` | `5173` | Vite dev-server port; also feeds the default loopback CORS allowlist. |
| `API_PORT` | `5000` | API and one-port production listen port (`PORT` still works as a legacy fallback). |
| `OCC_MAX_ANALYSES` | `2` | Maximum concurrent analyses per client IP. |
| `OCC_RATE_LIMIT` | `30` | Analysis requests allowed per client IP per minute. |
| `OCC_MAX_QUEUE` | `20` | Maximum queued analyses per client IP. |
| `OCC_QUEUE_TIMEOUT_MS` | `30000` | How long a queued analysis may wait for a slot. |
| `ALLOWED_ORIGINS` | loopback Vite origin | Development-only comma-separated CORS allowlist for loopback mode; ignored in LAN mode. |
| `STOCKFISH_PATH` | `<repo root>/stockfish.exe` | Path to the Stockfish binary. |
| `STOCKFISH_WORKERS` | `min(cpus, 4)` | Engine pool size (1–10). Each worker uses at least `STOCKFISH_HASH_MB`. |
| `STOCKFISH_HASH_MB` | `256` | Stockfish hash table per worker (256–512 MB). |
| `RATING_MODEL_PATH` | user-app-data folder | Path to a RatingNet ONNX model for the experimental rating estimate (see below). |

## Experimental: game-level rating estimate

The estimated game level is **experimental** and **bring-your-own-weights**: place a RatingNet ONNX model at `RATING_MODEL_PATH` (or the default app-data location) to enable it. The model file is not distributed with this repository, and the RatingNet **weights license is unverified** — confirm the terms yourself before distributing any weights. Without a model, reviews still work; the estimate simply reports a reason instead of a rating.

## Known issues

See [OPEN_ISSUES.md](OPEN_ISSUES.md) for the tracked backlog and deferred work.

## License

OpenChessCoach is licensed under the GNU Affero General Public License, version 3 only (AGPL-3.0-only). See [LICENSE](LICENSE). Third-party credits live in [ATTRIBUTIONS.md](ATTRIBUTIONS.md).
