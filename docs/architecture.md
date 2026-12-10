# Architecture

How OpenChessCoach fits together, as of the current `track/release` branch. Everything here describes behavior that exists in the code; see `docs/known-limitations.md` for what is experimental or not yet validated.

## Workspace layout

```
OpenChessCoach/
├── apps/
│   ├── web/    React + Vite frontend (dev server on 127.0.0.1:5173)
│   └── api/    Express API + Stockfish engine pool (binds 127.0.0.1:5000)
├── packages/
│   └── chess-core/   Pure chess math: PGN replay, classification, accuracy
├── scripts/    Developer tooling: verify.mjs, doctor.mjs, setup.mjs
├── .github/workflows/   CI (tests + build) and the optional probe workflow
└── docs/       Architecture, known limitations, beta plan
```

- `apps/web` — UI shell in `src/main.jsx` (pathname-based sections), review workspace in `src/components/review.jsx`, feature pages in `src/pages/` (puzzles, sparring, openings, coach/settings, insights, resources), client calls in `src/api/client.js`, persistence in `src/state/`.
- `apps/api` — `src/server.js` (routes), `src/engine.js` (UCI engine pool), `src/review.js` (review pipeline), `src/bot.js` (sparring bots), `src/rating-estimator.js` (RatingNet ONNX), rating-research helpers (`rating-pilot*.js`, `rating-phase.js`), `src/work-queue.js`.
- `packages/chess-core` — no I/O: `src/index.js` (PGN replay, move classification, opening book, rating calibration lookup) and `src/accuracy.js` (Lichess-style win% / accuracy math).

The web app talks to the API exclusively through Vite's same-origin `/api` proxy in development. The API itself is stateless with respect to users: it writes nothing about your games to disk.

## The review pipeline

1. **Import.** Games enter as pasted PGN text (validated, split into up to 50 games, 512 KB cap via `/api/import/pgn`) or by fetching your *public* archive from chess.com or Lichess by username (`/api/import/chesscom/:username`, `/api/import/lichess/:username` — explicit user action; see privacy notes in the README). `replayPgn` (chess-core) produces the move records, FENs, and headers.

2. **Analysis.** `POST /api/review` runs `reviewGame` (`apps/api/src/review.js`): every ply is searched by Stockfish *before* and *after* the move through a work queue (concurrency 3, MultiPV 3), after a cache-warming pass per position. Depth defaults to 14 (1–30 allowed). The client can pick the `interactive` or `batch` engine queue; a client disconnect aborts the engine work.

3. **Classification.** `classifyMove` (chess-core) compares the played move against the engine's top choices: expected-score (win%) loss and capped centipawn loss drive the ladder `book / only-move / great / best / blunder / mistake / inaccuracy / good / excellent`. "Book" is matched against the local opening-book lines; "only-move" and "great" require MultiPV alternative-gap evidence. Boundary and critical classifications are **re-checked** in a second pass at a deeper verification depth, and confirmed changes are recorded (`confirmedType`, `initialLoss`, `confirmedLoss`) so a reported classification is never silently flipped.

4. **Accuracy and estimates.** Per-side accuracy uses the Lichess-published model reimplemented in `chess-core/src/accuracy.js`: win% from centipawns, per-move accuracy on the win%-point loss (with uncertainty bonus), sliding windows over the move sequence, and a volatility-weighted harmonic mean; book moves are included (the separate centipawn-loss average excludes them). Reviews also carry an accuracy-based game-rating estimate (calibration lookup per platform), a FIDE single-game performance rating, and — when a user-supplied RatingNet ONNX model is installed — an experimental model-based level estimate.

5. **Storage.** The API returns the finished review as JSON. It is stored **in the browser**: the review library (up to 50 games) lives in IndexedDB (database `openchesscoach`, store `state`), with a localStorage mirror (`openchesscoach.library`) as fallback. Settings, AI configuration, training progress, and the optional Lichess token are localStorage keys. Nothing about your games is persisted server-side.

## Where data lives locally

| Data | Location |
|---|---|
| Saved reviews (library) | Browser IndexedDB `openchesscoach` / store `state` / key `reviews`; localStorage mirror `openchesscoach.library` |
| Training progress, puzzle rating, streaks | localStorage (`openchesscoach.trainingProgress`) |
| Coach/AI settings, cloud key | localStorage (`openchesscoach.aiSettings`) |
| Lichess token + username (optional) | localStorage (`openchesscoach.lichessToken`, `openchesscoach.lichessUsername`); sent only from the browser to lichess.org |
| RatingNet model (optional, BYO) | App-data folder (e.g. `%LOCALAPPDATA%\OpenChessCoach\ratingnet.onnx`) or `RATING_MODEL_PATH`; gitignored (`*.onnx`) |
| Stockfish binary | User-installed (`stockfish.exe` at the repo root or `STOCKFISH_PATH`); runs as a local subprocess |
| Engine analysis | In-memory only; the API writes no game data to disk |

## Training modes and how they use saved reviews

- **Puzzle training from your games.** `/api/puzzles/generate` receives *reviewed* records from the browser and turns every reviewed `blunder` / `mistake` into a puzzle position. (Replays without classification cannot become puzzles — the endpoint rejects them.) The client pulls these from the saved-review library, so training targets exactly the positions where you actually erred.
- **Blunder Shield.** `/api/training/shield` takes the user's critical positions, engine-checks each at depth 10, and asks you to find the safe move before committing.
- **Conversion practice.** Trains positions where you held a large advantage, drawn from your reviewed games by the client.
- **Public tactics.** `/api/puzzles/public` fetches anonymous public puzzle positions from `lichess.org/api/puzzle/batch/mix` (explicit count, 1–40) for the puzzle mode and for **Woodpecker** cycle training; served positions and cycle progress stay in localStorage so cycles repeat without refetching.
- **Opening training.** `/api/training/opening/:name` walks a local opening-book line move by move with plain-language purposes (the London System pyramid has dedicated explanations). Progress cards track spaced-repetition stages; with an optional Lichess token (browser-direct, `study:read`) you can import your own study chapters.
- **Sparring.** `/api/bot/move` picks a bot move from the engine's candidates using the persona's profile (`apps/api/src/bot.js`): depth, candidate spread, and a bounded mistake chance. The UI personas range from "The Kid" (labeled ~400) to "The Ghost Captain" (labeled ~2200), with banter lines and a tilt setting that biases the mistake rate.
- **Insights.** The daily plan mixes a public puzzle, a saved review, an opening card, and a decision-making task; the "leaderboard" is local-only (reviews completed, streak, puzzle rating); the **Chess DNA** report (`POST /api/dna`) computes five 0–100 dimensions — Blunders, Conversion, Openings (local book match), and placeholder dimensions for Clock and Tactics — from the reviews the browser sends it, showing "—" where evidence is missing.

## Engine pool

`apps/api/src/engine.js` manages a pool of UCI workers (default `min(cpus, 4)`, 1–10 via `STOCKFISH_WORKERS`, 256–512 MB hash each). Two queues keep interactive analysis responsive next to long batch reviews. `GET /api/health` reports the engine status and answers 503 while no engine binary is available — this is what `scripts/doctor.mjs` mirrors and what `scripts/verify.mjs` explains when probe phases are skipped.

## Ports, verification, and CI

- Development defaults: web `127.0.0.1:5173`, API `127.0.0.1:5000` (Vite proxies `/api` to the API).
- `scripts/verify.mjs` starts its own stack on two distinct env-configured ports (`WEB_PORT`, `API_PORT`), using `scripts/verify.vite.config.mjs` (which reuses the app's Vite config and overrides only the port and proxy target), then points the three app-level probe scripts at it via `LAYOUT_WEB_URL` / `LAYOUT_API_URL`.
- `.github/workflows/ci.yml` runs `npm ci`, workspace tests, and the production build on every push/PR.
- `.github/workflows/probes.yml` is a manual, optional job that installs Playwright Chromium and Stockfish and runs `node scripts/verify.mjs --require-engine`.

## Network egress (complete list)

The application makes outbound network calls only for the four opt-in features documented in the README's privacy section: username-based archive import (chess.com or lichess.org public APIs), the public puzzle fetch (lichess.org), the user-configured coach endpoint (Ollama local or HTTPS cloud), and the browser-direct Lichess explorer/study calls with your token. The coach proxy enforces HTTPS except for localhost endpoints, and review summaries sent to remote providers are capped (up to 80 move records plus the 12 most critical). There is no telemetry or analytics anywhere in the codebase.

The reviewed allowlist of hosts is [network-hosts.json](network-hosts.json); `npm run check:network` scans `apps/` and `packages/` and fails when a source file names a host that is missing from it. Every allowlisted host below is also named here or in the README:

| Host | When it is contacted |
|---|---|
| `127.0.0.1` | The local API and Vite dev server; the default local Ollama coach endpoint. Never leaves the machine. |
| `api.chess.com` | Only when you import a public chess.com archive by username. |
| `www.chess.com` | Recognising a pasted chess.com game link; test fixtures. |
| `lichess.org` | Only when you import a public Lichess archive, fetch public puzzles, or open a study link. |
| `explorer.lichess.org` | Only when you use the opening explorer, from the browser with your own token. |
| `api.openai.com` | Only when you explicitly configure a cloud coach and press Ask. |
| `www.youtube.com` | Never fetched: video lesson links are ordinary anchors and video ids are parsed locally. |
| `www.youtube-nocookie.com` | Never fetched: an accepted embed domain for parsed video ids. |
| `youtu.be` | Never fetched: the short-link form of a video lesson; the id is parsed locally for opening cards. |
| `www.chessable.com` | Never fetched: an external resources link opened in a new tab. |
| `support.chessable.com` | Never fetched: an external resources link opened in a new tab. |
| `integrate.api.nvidia.com` | Developer-only `vision-review` script, run by hand; the app never calls it. |

The allowlist also contains the fixture hosts `evil.example`, `evil.invalid` and `example.org`. They appear only in tests for origin checks and request caps and are marked `"docs": false` because no reader needs them documented. A user-configured coach or proxy URL may point at any host you type; that authority is dynamic, so the check prints it as a note instead of pretending it can verify it.
