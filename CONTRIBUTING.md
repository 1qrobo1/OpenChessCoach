# Contributing to OpenChessCoach

OpenChessCoach is an open-source, local-first, privacy-preserving chess coach: reviews, puzzles, settings, and coaching all stay on the user's machine — no accounts, no cloud uploads, no telemetry. Contributions are welcome, including bug fixes, features, tests, and docs. Please keep the local-first promise intact in anything you add.

## Requirements

- **Node.js 20 or newer** (run `node --version` to check)
- **Stockfish** — not bundled with this repository. See the [Stockfish setup](README.md#stockfish-setup) section of the README: place the binary as `stockfish.exe` at the repository root, or set the `STOCKFISH_PATH` environment variable to its full path.

## Getting started

```sh
npm install
npm run dev
```

`npm run dev` starts both the API (`127.0.0.1:5000`) and the web app (`http://127.0.0.1:5173`). The web app reaches the API through Vite's same-origin `/api` proxy, so no CORS setup is needed locally.

## Repository layout

- `apps/web` — React + Vite UI
- `apps/api` — Express API hosting the Stockfish engine pool
- `packages/chess-core` — shared chess rules, move classification, and accuracy math

Inside `apps/web`, `main.jsx` is the app shell plus routing glue, with UI split into `src/components/` (Board, review, shared chrome), feature pages in `src/pages/`, client API calls in `src/api/`, persistence/settings helpers in `src/state/`, and pure helpers in `src/utils/`.

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Start the API and web dev servers together |
| `npm test --workspaces --if-present` | Run tests in every workspace that has them |
| `npm run build` | Production build of the web app |
| `npm start` | Start the API only |

## Testing policy

All workspace tests must pass before you submit a change:

```sh
npm test --workspaces --if-present
```

If your change adds or alters behavior — especially the classification and accuracy math in `packages/chess-core` — include tests that cover it.

## Code style

- Match the surrounding file's existing style: 2-space indent, minimal diffs, no drive-by reformatting.
- The web client must not make telemetry or network calls beyond the local API and user-configured coach endpoints.

## Pull requests

- Keep diffs small and focused; split unrelated changes into separate PRs.
- Describe the behavior change in the PR description.
- Note which tests cover the change (and add tests if none do).

## Legal notes

- **Do not commit Stockfish binaries.** Stockfish is GPL-3.0 and not bundled; users install it themselves.
- **Do not commit RatingNet ONNX weights.** The weights license is unverified; see [ATTRIBUTIONS.md](ATTRIBUTIONS.md).
- The cburnett chess pieces are CC BY-SA 3.0 (see `apps/web/src/assets/cburnett-licence.txt`).

## License

Project code follows the repository [LICENSE](LICENSE). Third-party credits live in [ATTRIBUTIONS.md](ATTRIBUTIONS.md).
