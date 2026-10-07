# OpenChessCoach

OpenChessCoach is an open-source, local-first chess review and training workspace. It reviews your games with Stockfish, classifies every move, computes Lichess-style accuracy and estimated game ratings, generates training puzzles from your own mistakes, and offers optional local (Ollama) or bring-your-own-key cloud coaching. All reviews, puzzles, settings, and coaching **stay on your machine** — no account, no cloud upload, no telemetry.

The stack is an npm workspaces monorepo:

- `apps/web` — React + Vite frontend (served on `http://127.0.0.1:5173`)
- `apps/api` — Express API hosting the Stockfish engine pool (default `http://127.0.0.1:5000`)
- `packages/chess-core` — shared chess rules, move classification, and accuracy math

## Requirements

- **Node.js 20 or newer** (verified on Node 24 — run `node --version` to check)
- **Stockfish** (see setup below)

## Stockfish setup

Stockfish is not bundled.

1. Download a release from [stockfishchess.org/download](https://stockfishchess.org/download/).
2. Either place the binary as `stockfish.exe` at the repository root **or** set the `STOCKFISH_PATH` environment variable to its full path.

## Running

```sh
npm install
npm run dev
```

`npm run dev` starts both the API (`127.0.0.1:5000`) and the web app (`http://127.0.0.1:5173`). The web app reaches the API through Vite's same-origin `/api` proxy, so no CORS setup is needed locally.

Other scripts:

```sh
npm test          # run all workspace tests
npm run build     # production build of the web app
npm start         # start the API only
```

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `HOST` | `127.0.0.1` | API bind interface. |
| `ALLOWED_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Comma-separated CORS allowlist for cross-origin browser calls. |
| `STOCKFISH_PATH` | `<repo root>/stockfish.exe` | Path to the Stockfish binary. |
| `STOCKFISH_WORKERS` | `min(cpus, 4)` | Engine pool size (1–10). Each worker uses at least `STOCKFISH_HASH_MB`. |
| `STOCKFISH_HASH_MB` | `256` | Stockfish hash table per worker (256–512 MB). |
| `RATING_MODEL_PATH` | user-app-data folder | Path to a RatingNet ONNX model for the experimental rating estimate (see below). |

## Experimental: game-level rating estimate

The estimated game level is **experimental** and **bring-your-own-weights**: place a RatingNet ONNX model at `RATING_MODEL_PATH` (or the default app-data location) to enable it. The model file is not distributed with this repository, and the RatingNet **weights license is unverified** — confirm the terms yourself before distributing any weights. Without a model, reviews still work; the estimate simply reports a reason instead of a rating.

## Known issues

See [OPEN_ISSUES.md](OPEN_ISSUES.md) for the tracked backlog and deferred work.

## License

See [LICENSE](LICENSE). Third-party credits live in [ATTRIBUTIONS.md](ATTRIBUTIONS.md).
