# Contributing to OpenChessCoach

OpenChessCoach is an open-source, local-first, privacy-preserving chess coach: reviews, puzzles, settings, and coaching all stay on the user's machine — no accounts, no cloud uploads, no telemetry. Contributions are welcome, including bug fixes, features, tests, and docs. Please keep the local-first promise intact in anything you add.

## Requirements

- **Node.js 20 or newer** (run `node --version` to check)
- **Stockfish** — not bundled with this repository. See the [Stockfish setup](README.md#stockfish-setup) section of the README: place the binary as `stockfish.exe` at the repository root, or set the `STOCKFISH_PATH` environment variable to its full path.

## Getting started

```sh
node scripts/setup.mjs     # Node check, npm ci, Playwright Chromium, Stockfish instructions
node scripts/doctor.mjs    # verify your environment (never prints env values)
npm run dev
```

`npm run dev` starts both the API (`127.0.0.1:5000`) and the web app (`http://127.0.0.1:5173`). The web app reaches the API through Vite's same-origin `/api` proxy, so no CORS setup is needed locally.

## Repository layout

- `apps/web` — React + Vite UI
- `apps/api` — Express API hosting the Stockfish engine pool
- `packages/chess-core` — shared chess rules, move classification, and accuracy math
- `scripts/` — developer tooling (`setup.mjs`, `doctor.mjs`, `verify.mjs` and its Vite wrapper)
- `.github/workflows/` — CI and the optional probe workflow
- `docs/` — architecture, known limitations, beta plan

Inside `apps/web`, `main.jsx` is the app shell plus routing glue, with UI split into `src/components/` (Board, review, shared chrome), feature pages in `src/pages/`, client API calls in `src/api/`, persistence/settings helpers in `src/state/`, and pure helpers in `src/utils/`.

## Branch and test expectations

- Work on a short-lived feature branch off `main`; keep diffs small and focused, and split unrelated changes into separate PRs.
- Before you open a PR, run and pass:

```sh
npm test --workspaces --if-present
npm run build
```

- Changes that touch the review UI, the engine integration, or anything the probe scripts assert should also pass `node scripts/verify.mjs` (see the README for its ports and the `--require-engine` flag).
- Engine-dependent API tests **skip** when Stockfish is not installed — install it if you want the full suite to run.
- If your change adds or alters behavior — especially the classification and accuracy math in `packages/chess-core` — include tests that cover it. `docs/known-limitations.md` records which guarantees are validated and which are still open; do not claim a beta criterion is met without a harness run.

## Code style

- Match the surrounding file's existing style: 2-space indent, minimal diffs, no drive-by reformatting.
- The web client must not make telemetry or network calls beyond the local API and user-configured coach endpoints. Any new outbound request must be opt-in, disclosed in the README's privacy section, and justified in the PR.

## Pull requests

- Keep diffs small and focused; split unrelated changes into separate PRs.
- Describe the behavior change in the PR description.
- Note which tests cover the change (and add tests if none do).

## Do not copy from other sites

OpenChessCoach is an AGPL-3.0-only project and an independent implementation. To keep it that way:

- **Never copy code, designs, artwork, sounds, icons, or other assets from chess.com, Lichess, or any other site** into this repository — not "for reference", not partially, not reformatted.
- chess.com's accuracy formula (and its other internals) are **proprietary and unpublished**. Do not reverse-engineer or approximate-from-leaked-materials. Reimplement mathematical models only from public documentation — e.g. Lichess's published accuracy page — and record the source in the code comment and in [ATTRIBUTIONS.md](ATTRIBUTIONS.md) (see `packages/chess-core/src/accuracy.js` for the established pattern).
- Third-party assets must be **AGPL-3.0-compatible and attributed**: commit the license text next to the asset (as with `apps/web/src/assets/cburnett-licence.txt`) and list the component in [ATTRIBUTIONS.md](ATTRIBUTIONS.md).
- **Do not commit Stockfish binaries.** Stockfish is GPL-3.0 and not bundled; users install it themselves.
- **Do not commit RatingNet ONNX weights.** The weights license is unverified; see [ATTRIBUTIONS.md](ATTRIBUTIONS.md).

## Reporting bugs without sharing private games

Please do not attach your own games to issues — they may contain your or your opponents' identities.

- Reproduce with what is already public or synthetic: the repository fixtures (`apps/web/fixtures/*.pgn`), a public-domain or historical game, or a plain position described by FEN.
- Describe the reproduction steps (which import path, analysis depth, page and mode) and paste the exact error text. Screenshots of the UI are fine when they show fixture or public games only.
- If a problem only appears with one of your private games, describe it without the moves: move number, what the review showed (classification, evaluation), and what you expected instead.

## License

OpenChessCoach is licensed under the GNU Affero General Public License, version 3 only (AGPL-3.0-only). See the repository [LICENSE](LICENSE). Third-party credits live in [ATTRIBUTIONS.md](ATTRIBUTIONS.md).
