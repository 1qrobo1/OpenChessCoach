# Track Release Log

Worktree: occ-release | Branch: track/release | Track: D (release)
Assigned ports: 5204 (WEB_PORT) / 8204 (API_PORT) - not used this prompt; no servers started.

## 2026-10-21 - Prompt D1: open-source readiness audit

**Scope**: audit + owned-file changes only. Files created by this track:
`NOTICE` and this log. Protected paths (`packages/chess-core/data/`,
`C:\Base\chess-data`) were never accessed, read, searched, or listed.

### 1. License

- `LICENSE` at the repo root is the complete GNU GPL v3.0 (29 June 2007)
  text, 35,823 bytes, including the closing "why not LGPL" section.
- **Finding (top release blocker)**: no `package.json` in the repo declares
  a `license` field (root, `apps/web`, `apps/api`, `packages/chess-core`
  all omit it; all say `"private": true` only). The manifests therefore do
  not yet "agree" with GPL-3.0 by omission. Fix requested from the
  manifest-owning track (see Requests).
- Dependency licenses: read from the installed `node_modules` package.json
  files (no new dependencies added or fetched). 183 packages total.
  Everything is GPL-3.0-compatible. **Nothing flagged as incompatible**
  (no AGPL, no GPL-2.0-only, no proprietary, no "UNLICENSED", no
  "SEE LICENSE IN" entries, none missing a license field):
  - MIT: 159 (incl. express, vite, react, react-dom, scheduler,
    onnxruntime-node, onnxruntime-common, concurrently, esbuild, rollup,
    cors, adm-zip, @babel/* toolchain, postcss)
  - ISC: 13 (incl. lucide-react, semver x2, yargs-parser, picocolors)
  - Apache-2.0: 4 (playwright, playwright-core, rxjs,
    baseline-browser-mapping)
  - BSD-2-Clause: 1 (chess.js@1.4.0)
  - BSD-3-Clause: 3 (global-agent, qs, source-map-js)
  - 0BSD: 1 (tslib)
  - (MIT OR CC0-1.0): 1 (type-fest@0.20.2)
  - CC-BY-4.0: 1 (caniuse-lite; data package, GPL-3.0-compatible)
  - Full inventory appendix at the bottom of this log lists every package.

### 2. Assets

- Piece art: `apps/web/src/assets/cburnett.css` (base64-embedded SVGs),
  the cburnett set created by Colin M. L. Burnett, obtained via the
  Chessground project (lichess-org/chessground), documented as CC BY-SA 3.0
  in the sibling `apps/web/src/assets/cburnett-licence.txt`.
- **Finding (license nuance)**: CC BY-SA 3.0 has no one-way upgrade to
  GPL-3.0 (that mechanism exists only in CC BY-SA 4.0). The artwork must
  stay explicitly carved out of the GPL grant. `NOTICE` (and the existing
  `ATTRIBUTIONS.md` + `cburnett-licence.txt`) now state that carve-out.
  Optional future remediation: re-source the pieces under CC BY-SA 4.0 or
  another GPL-3.0-compatible asset license.
- Sounds: none shipped anywhere in the tree. Move/puzzle feedback tones
  are synthesized in-browser via Web Audio (`apps/web/src/utils/audio.js`).
  No audio files to attribute.
- Icons: UI icons come from lucide-react (ISC license). The app favicon
  `apps/web/public/favicon.svg` is a 310-byte, 3-path original SVG with
  no third-party provenance markers.
- chess.com copying: no evidence found - filenames, licence notes, and
  documentation all point at cburnett/Chessground; nothing references
  chess.com assets (chess.com's own piece set is proprietary and its
  formula is explicitly noted as such in
  `packages/chess-core/src/accuracy.js`). No fetching or copying was
  performed.
- Fixture PGNs (`apps/web/fixtures/`): "Fixture White"/"Fixture Black"
  (synthetic), the 1858 Morphy Opera game (public-domain historical), and
  sample handles "MagnusJunior"/"CarelessCarl". No personal data found.

### 3. NOTICE (created - owned file)

Created `NOTICE` at the repo root with: Stockfish (GPL-3.0, used over UCI,
NOT bundled); the Lichess accuracy formulas (reimplemented independently
from https://lichess.org/page/accuracy, no Lichess source code included);
cburnett pieces (CC BY-SA 3.0 carve-out with attribution to Colin M. L.
Burnett via Chessground); chess.js (BSD-2-Clause); RatingNet (MIT
architecture reference; no weights distributed, weights license
unverified); the permissive dependency stack summary including React,
Express, onnxruntime-node, Vite, Playwright, lucide-react; and a note that
feedback sounds are synthesized (no third-party audio assets). Content is
consistent with the pre-existing `ATTRIBUTIONS.md`, `CONTRIBUTING.md`, and
`README.md`.

### 4. Secrets

- Working tree (tracked files; the only ignored path present is
  `node_modules/`; `.env` does not exist in this worktree; protected
  `packages/chess-core/data/` excluded and untouched):
  - Strict key-shaped patterns (`nvapi-[A-Za-z0-9_-]{16,}`,
    `sk-(proj-)?[A-Za-z0-9_-]{20,}`, `ghp_...`, `github_pat_...`,
    `AKIA...`, `BEGIN ... PRIVATE KEY`): matches ONLY in
    `apps/web/scripts/vision-review.test.mjs` - 2 matches, 2 distinct
    values, both assigned to a fixture variable literally named `FAKE_KEY`
    and asserted to be replaced by `[REDACTED]`. Synthetic test values by
    design (per AGENTS.md); not real credentials. No value was printed.
  - Loose `nvapi-`: `apps/web/scripts/vision-review.mjs` (2 - the
    redaction regex itself), `apps/web/scripts/vision-review.test.mjs`
    (10 - fake key + redaction assertions). Loose case-insensitive
    `api_key`: `.env.example` (2 - empty placeholder var names),
    `apps/web/scripts/vision-review.mjs` (3 - env var reads). All benign
    references; no hardcoded values.
  - `sk-` (strict), `ghp_`, `github_pat_`, `AKIA`, private-key headers:
    0 matches.
- Git history (all refs; paths/counts only, no content printed):
  - Exactly one commit touches any `nvapi-` string:
    `da7d47a714aa15308d2178b399e34aacae5a8526` ("Add vision-review dev
    tool (NVIDIA vision API, redaction tests)", 2026-10-10; contained in
    all current track branches). In that tree the strings appear only in
    `apps/web/scripts/vision-review.mjs` (2 loose) and
    `apps/web/scripts/vision-review.test.mjs` (2 strict + 10 loose) -
    i.e. only the redaction code and its fake-key test.
  - History scans for `sk-` (strict), `api_key=`, `ghp_`, `github_pat_`,
    `AKIA`, private-key block headers: 0 commits.
  - `.env` was NEVER committed: path history empty across all refs, and
    it is not tracked now.
- `.env` is gitignored (`git check-ignore` -> `.gitignore:5:.env`).
  `.env.example` contains placeholders only (empty `NVIDIA_API_KEY=`,
  commented `VISION_API_KEY` / `VISION_MODEL` / `VISION_API_BASE_URL`
  examples).
- `apps/web/scripts/vision-review.mjs` implements the required
  `--check-key` flag (prints only key-present/key-missing) and redaction
  of the `nvapi-` pattern plus the exact secret value; the test asserts
  the redaction. The key is only ever read from the environment by that
  script; this audit never handled, printed, or logged any key material.

### 5. .gitignore audit

Current rules: `node_modules/`, `apps/web/dist/`, `.stockfish-extract/`,
`stockfish-windows.zip`, `.env`, `*.onnx`, `*.pth`, `stockfish.exe`,
`*.tgz`, `packages/chess-core/data/`, `apps/web/screenshots/`, `dev.log`.

- node_modules: covered.
- Screenshots: covered; `apps/web/screenshots/` is the actual output
  directory of `apps/web/scripts/check-review-layout.mjs`.
- Dev logs: `dev.log` is covered, but **`OVERNIGHT_LOG.md` (46 KB) is a
  TRACKED dev log at the repo root** (committed, not ignored). Its
  key-pattern scan is clean (0 key-shaped matches).
- Local databases: none on disk. Reviews/saved games live in browser
  storage (IndexedDB `openchesscoach` + localStorage fallback,
  `apps/web/src/state/library.js`); rating-pilot JSON outputs go under
  `packages/chess-core/data/` (already ignored); ONNX models are covered
  by `*.onnx` wherever they are placed.
- Saved-games folders: no on-disk saved-games folder exists (browser-only
  storage), so no ignore rule is currently required.
- Minor: consider replacing `dev.log` with `*.log` to also catch
  `npm-debug.log` and similar tool logs.

### Commands executed and results

- `npm test --workspaces --if-present`: exit 0. web: 9/9 pass; api:
  53 tests, 49 pass, 4 skipped (Stockfish-gated; the binary is
  intentionally not bundled/installed in this worktree), 0 fail; core:
  34/34 pass. Total 96 tests, 92 pass, 4 skipped, 0 fail. Run twice
  (once before each commit) with identical results.
- `npm run build`: exit 0. vite 6.4.3, 1604 modules transformed, dist
  emitted (twice).
- No servers started; ports 5204/8204 unused. No browser, no network
  fetches, no vision API calls.

### Commit

- `2183709096c228d7de837dd95cfe1f4941da4309` - "Add NOTICE with
  third-party attributions" (NOTICE only; 55 lines).

### Failures

- None. Both pre-commit gate runs were fully green.

### Unverified items / limitations

- I cannot view images: asset provenance was assessed only from file
  paths, embedded licence text, code comments, and repo documentation;
  no visual comparison against chess.com or any other site was possible
  (and fetching anything was prohibited).
- The license of the Chessground project itself was not fetched (no
  network); the asset license follows the repo's documented CC BY-SA 3.0
  note.
- RatingNet weights license remains unverified (weights are not
  distributed; documented in README/ATTRIBUTIONS/NOTICE).
- 4 API tests skip without a locally installed Stockfish binary (by
  design, since Stockfish is not bundled).
- A bare loose scan of the literal prefix `sk-` was not meaningful
  (matches ordinary words like "task-"/"risk-"); the strict key-shaped
  form was scanned instead.

### Requests for other tracks (files not owned by this track)

1. Add `"license": "GPL-3.0-only"` (or `"GPL-3.0-or-later"`, per
   maintainer intent) to all four package.json manifests (root,
   apps/web, apps/api, packages/chess-core). Currently missing
   everywhere while LICENSE is GPL-3.0 - top release blocker.
2. Decide the fate of the tracked dev log `OVERNIGHT_LOG.md`: untrack +
   gitignore it, or move durable content into docs/ and stop tracking
   the log.
3. Consider widening `dev.log` to `*.log` in .gitignore.

### Appendix: full dependency license inventory (183 packages)

Duplicates below (e.g. debug@2.6.9 x4, ms@2.0.0 x3) are real nested
copies inside other packages' node_modules.

- MIT (159):
  @babel/code-frame@7.29.7, @babel/compat-data@7.29.7, @babel/core@7.29.7,
  @babel/generator@7.29.8, @babel/helper-compilation-targets@7.29.7,
  @babel/helper-globals@7.29.7, @babel/helper-module-imports@7.29.7,
  @babel/helper-module-transforms@7.29.7,
  @babel/helper-plugin-utils@7.29.7,
  @babel/helper-string-parser@7.29.7,
  @babel/helper-validator-identifier@7.29.7,
  @babel/helper-validator-option@7.29.7, @babel/helpers@7.29.7,
  @babel/parser@7.29.9, @babel/plugin-transform-react-jsx-self@7.29.7,
  @babel/plugin-transform-react-jsx-source@7.29.7,
  @babel/template@7.29.7, @babel/traverse@7.29.8, @babel/types@7.29.8,
  @esbuild/win32-x64@0.25.12, @jridgewell/gen-mapping@0.3.13,
  @jridgewell/remapping@2.3.5, @jridgewell/resolve-uri@3.1.2,
  @jridgewell/sourcemap-codec@1.6.0, @jridgewell/trace-mapping@0.3.31,
  @rolldown/pluginutils@1.0.0-beta.27,
  @rollup/rollup-win32-x64-gnu@4.63.4,
  @rollup/rollup-win32-x64-msvc@4.63.4, @types/babel__core@7.20.5,
  @types/babel__generator@7.27.0, @types/babel__template@7.4.4,
  @types/babel__traverse@7.28.0, @types/estree@1.0.9,
  @vitejs/plugin-react@4.7.0, accepts@1.3.8, adm-zip@0.6.1,
  ansi-regex@5.0.1, ansi-styles@4.3.0, array-flatten@1.1.1,
  body-parser@1.20.8, browserslist@4.29.0, bytes@3.1.2,
  call-bind-apply-helpers@1.0.2, call-bound@1.0.4, chalk@4.1.2,
  color-convert@2.0.1, color-name@1.1.4, concurrently@9.2.4,
  content-disposition@0.5.4, content-type@1.0.5,
  convert-source-map@2.0.0, cookie-signature@1.0.7, cookie@0.7.2,
  cors@2.8.6, debug@2.6.9, debug@2.6.9, debug@2.6.9, debug@2.6.9,
  debug@4.4.3, define-data-property@1.1.4, define-properties@1.2.1,
  depd@2.0.0, destroy@2.0.0, dunder-proto@1.3.0, ee-first@1.1.1,
  emoji-regex@8.0.0, encodeurl@2.0.0, es-define-property@1.0.1,
  es-errors@1.3.0, es-object-atoms@1.1.2, esbuild@0.25.12,
  escalade@3.2.0, escape-html@1.0.3, escape-string-regexp@4.0.0,
  etag@1.8.1, express@4.22.3, fdir@6.5.0, finalhandler@1.3.2,
  forwarded@0.2.0, fresh@0.5.2, function-bind@1.1.2,
  gensync@1.0.0-beta.2, get-intrinsic@1.3.0, get-proto@1.0.1,
  globalthis@1.0.4, gopd@1.2.0, has-flag@4.0.0,
  has-property-descriptors@1.2.1, has-symbols@1.1.0, hasown@2.0.4,
  http-errors@2.1.1, iconv-lite@0.4.24, ipaddr.js@1.9.1,
  is-fullwidth-code-point@3.0.0, js-tokens@4.0.0, jsesc@3.0.1,
  json5@2.2.3, loose-envify@1.1.0, matcher@4.0.0, math-intrinsics@1.1.0,
  media-typer@0.3.0, merge-descriptors@1.0.3, methods@1.1.2,
  mime-db@1.52.0, mime-types@2.1.35, mime@1.6.0, ms@2.0.0, ms@2.0.0,
  ms@2.0.0, ms@2.1.3, nanoid@3.3.19, negotiator@0.6.3,
  node-releases@2.0.56, object-assign@4.1.1, object-inspect@1.13.4,
  object-keys@1.1.1, on-finished@2.4.1, onnxruntime-common@1.30.0,
  onnxruntime-node@1.30.0, parseurl@1.3.3, path-to-regexp@0.1.13,
  picomatch@4.0.7, postcss@8.5.28, proxy-addr@2.0.8,
  range-parser@1.2.1, raw-body@2.5.3, react-dom@18.3.1,
  react-refresh@0.17.0, react@18.3.1, require-directory@2.1.1,
  rollup@4.63.4, safe-buffer@5.2.1, safer-buffer@2.1.2,
  scheduler@0.23.2, send@0.19.2, serialize-error@8.1.0,
  serve-static@1.16.3, shell-quote@1.9.0, side-channel-list@1.0.1,
  side-channel-map@1.0.1, side-channel-weakmap@1.0.2,
  side-channel@1.1.1, statuses@2.0.2, string-width@4.2.3,
  strip-ansi@6.0.1, supports-color@7.2.0, supports-color@8.1.1,
  tinyglobby@0.2.17, toidentifier@1.0.1, tree-kill@1.2.2,
  type-is@1.6.18, unpipe@1.0.0, update-browserslist-db@1.3.3,
  utils-merge@1.0.1, vary@1.1.2, vite@6.4.3, wrap-ansi@7.0.0,
  yargs@17.7.2
- ISC (13): cliui@8.0.1, electron-to-chromium@1.5.435,
  get-caller-file@2.0.5, inherits@2.0.4, lru-cache@5.1.1,
  lucide-react@0.468.0, picocolors@1.1.1, semver@6.3.1, semver@7.8.5,
  setprototypeof@1.2.0, y18n@5.0.8, yallist@3.1.1, yargs-parser@21.1.1
- Apache-2.0 (4): baseline-browser-mapping@2.11.25,
  playwright-core@1.64.0, playwright@1.64.0, rxjs@7.8.2
- BSD-2-Clause (1): chess.js@1.4.0
- BSD-3-Clause (3): global-agent@4.1.3, qs@6.16.0, source-map-js@1.2.1
- 0BSD (1): tslib@2.8.1
- (MIT OR CC0-1.0) (1): type-fest@0.20.2
- CC-BY-4.0 (1): caniuse-lite@1.0.30001810

## 2026-10-21 - Prompt D2: CI workflows + root verify/setup/doctor scripts

**Note**: D2 work had been started in the previous session but was not
committed; this turn completed and committed it as the required
precondition of D3.

### What was done

- `.github/workflows/ci.yml`: on push (main) + pull_request; `npm ci`,
  `npm test --workspaces --if-present`, `npm run build`. No secrets, no
  external API calls; engine-dependent API tests skip gracefully
  (Stockfish is not installed in CI).
- `.github/workflows/probes.yml`: separate, optional probe run
  (workflow_dispatch only; never blocks a PR). Installs Playwright
  Chromium (`npx playwright install --with-deps chromium`) and Stockfish
  (apt), sets STOCKFISH_PATH=/usr/games/stockfish, then runs
  `node scripts/verify.mjs --require-engine` with WEB_PORT=5173 /
  API_PORT=5000.
- `scripts/verify.mjs`: runs `npm test` -> `npm run build` -> the
  app-level scripts (check:layout, probe:review, probe:links) against a
  stack it starts itself on env-configured, mutually distinct ports
  (WEB_PORT default 5173, API_PORT default 5000; this track used its
  assigned 5204/8204). The API is started with PORT=<API_PORT>; Vite is
  started with `scripts/verify.vite.config.mjs`, which reuses the app's
  vite.config.js and overrides only the port and the /api proxy target
  (the app config hardcodes 5173/5000, so custom ports are impossible
  without this wrapper; no app source was edited).
- `scripts/doctor.mjs`: checks Node >= 20, workspace dependencies, the
  Playwright Chromium browser, Stockfish availability (mirrors
  engine.js: STOCKFISH_PATH else stockfish.exe at the repo root), and
  that the default ports (5173/5000) are free - plus WEB_PORT/API_PORT
  overrides when set. Prints clear fixes. NEVER prints any environment
  variable value (override checks report only free/busy and
  "value not shown").
- `scripts/setup.mjs`: Node gate, `npm ci`, Playwright Chromium install
  (via `node playwright/cli.js install chromium`), then prints the
  manual Stockfish step and the optional .env/vision-review note.
  Supports --dry-run.

### Key finding during verification

- GET /api/health returns 503 while Stockfish is unavailable
  (server.js: `res.status(engine.available ? 200 : 503)`), and all three
  probe scripts treat a >= 500 health response as "server not running".
  Consequences, handled in verify: (a) the API readiness wait accepts
  any HTTP response; (b) when Stockfish is missing, ALL probe phases are
  skipped (not just the review-driven ones) - running them would make
  the scripts spawn duplicate servers on the default ports.

### Commands executed and results

- `node scripts/doctor.mjs`: exit 1 as designed - Node PASS (24.16.0),
  dependencies PASS, Playwright Chromium PASS, Stockfish FAIL with fix
  text (engine not installed in this worktree), default ports 5173/5000
  free. With WEB_PORT/API_PORT overrides set: two extra checks PASS,
  values not printed.
- `WEB_PORT=5204 API_PORT=8204 node scripts/verify.mjs`: exit 0 -
  npm test PASS (96 tests: 92 pass, 4 skipped), npm run build PASS
  (vite, 1604 modules), 3 probe phases SKIPPED loudly (Stockfish
  missing), no servers started.
- `node scripts/verify.mjs --require-engine`: exit 1 fast with the
  clear engine message (the CI probes path).
- `node scripts/setup.mjs --dry-run`: exit 0, steps printed, nothing
  executed.
- An earlier full-stack trial (before the health fix) proved the stack
  starts correctly on the assigned ports: API bound 127.0.0.1:8204 and
  Vite bound 127.0.0.1:5204 using the derived config.

### Commit

- `fc0ae8b263624919b29d1f9d66b1d30587004ec5` - "Add CI workflows and
  verify, setup, doctor scripts" (6 files, 593 insertions).

### Failures

- First verify run failed ("API server did not become ready within
  60s"): root cause was verify's readiness check not accepting the
  engine-less 503 health response. Fixed (accept-any-status for the API
  check + skip-all-probe-phases-when-engineless redesign); re-run
  passed. Fix attempt 1 of the allowed 2.

### Unverified / limitations

- The engine-present path (stack + all three probe scripts) could not
  be exercised locally: this worktree has no Stockfish binary and the
  track rules forbid downloading one or touching the main repo folder.
  The CI probes workflow installs Stockfish and runs exactly this path
  (`verify --require-engine`); it has not been executed here (no push).
- The derived vite config's /api proxy override (to API_PORT) was
  verified to load (Vite started on 5204 with the wrapper config) but
  its end-to-end proxying was not observable without the engine-driven
  review flow.
- GitHub Actions itself cannot run locally; the workflow YAML has not
  been executed by a runner.

### Requests for other tracks

- None for this prompt. (Prior requests from D1 remain open: package.json
  license fields, OVERNIGHT_LOG.md fate, *.log gitignore widening.)

## 2026-10-21 - Prompt D3: documentation

**Precondition note**: D2 was found uncommitted at the start of this
prompt; it was completed and committed first (see the D2 section above)
because D3 requires it and D2 is this track's own assignment.

### What was done

All four documents were written from a fresh inspection of the branch -
every feature claim was verified in code before being documented:

- `README.md` (rewritten): what OpenChessCoach is; verified feature list
  (review pipeline, username imports, puzzle training from reviewed
  mistakes, Blunder Shield, conversion practice, public Lichess puzzles,
  Woodpecker, five sparring personas, opening training + Lichess study
  import, daily plan, local leaderboard, Chess DNA, OpenCoach AI); the
  privacy/local-first promises with the complete, verified list of
  opt-in network features; screenshot placeholders (NO images added,
  with a pointer to `check:layout` for generating them locally); setup
  and run steps (setup/doctor/verify scripts); ports; tests and
  verification incl. WEB_PORT/API_PORT; CI; license and credits.
- `docs/architecture.md` (new): workspace layout; the review pipeline
  (import limits 512 KB / 50 games, per-ply before/after Stockfish
  searches through the work queue at concurrency 3 with MultiPV 3 and a
  cache-warming pass, classification ladder with a deeper verification
  re-check, Lichess-style accuracy, rating estimates incl. the
  bring-your-own-weights RatingNet model, browser-side storage); where
  data lives locally (IndexedDB `openchesscoach`, localStorage keys,
  app-data model path, engine subprocess, no server-side game storage);
  how training modes use saved reviews; engine pool; ports/verify/CI;
  and the complete network-egress list.
- `CONTRIBUTING.md` (rewritten, prior content preserved where accurate):
  setup via the new scripts, branch and test expectations (tests +
  build before PRs, verify for review-UI/engine changes, engine tests
  skip without Stockfish), the no-copying rule (GPL-3.0; never copy from
  chess.com/Lichess; reimplement only from public documentation and
  attribute it), and how to report bugs without sharing private games
  (use fixtures/public-domain games/FEN, never paste personal games).
- `docs/known-limitations.md` (new): the rating estimate labeled
  experimental with the recorded harness numbers (r = -0.477 floor,
  MAE 397-401, isotonic 324 with 24.9% within +/-150, FIDE table MAE
  ~786-791); phase grades are placeholder dashes (no phase model
  exists); accuracy will not match chess.com (proprietary formula; the
  one recorded formula-level harness run gave MAE 7.71, 47.4% within
  +/-5); and the beta criteria stated as goals per the prompt -
  accuracy within +/-5, rating within +/-250, at most 2-3
  misclassifications per game - each explicitly labeled as not met / not
  yet validated unless the calibration harness shows otherwise.
  AGENTS.md was not edited.

### Verification-of-accuracy notes

- Every API route, storage key, port default, and feature named in the
  docs was read from the source on this branch before being documented.
- Two claims were corrected during self-review after code checks:
  (a) "paste a file" -> "paste PGN text" in the README; (b) game
  accuracy INCLUDES book moves (`lichessGameAccuracy` default
  `excludeBookMoves: false`; only the separate centipawn-loss average
  excludes them) - fixed in architecture.md and known-limitations.md.

### Commands executed and results

- Gate before the docs commit: `WEB_PORT=5204 API_PORT=8204
  node scripts/verify.mjs` -> exit 0 (tests PASS 96: 92 pass / 4
  engine-skipped; build PASS; probe phases skipped, no servers started).
  `node scripts/doctor.mjs` -> exit 1 as designed (only the Stockfish
  check fails; 6 checks printed).
- Gate before this log commit: same commands, same results.

### Commit

- `234d50ddda38c1bd0e3b272296379b86780fcc9c` - "Document setup,
  architecture, and known limitations" (4 files, 219 insertions).

### Failures

- None.

### Unverified / limitations

- Screenshots are placeholders only; no images were added (and this
  track cannot view images to verify any).
- The engine-present review pipeline is documented from source and the
  probe scripts' own headers, not from a live run (no Stockfish in this
  worktree; see the D2 section).
- CI workflows remain unexecuted by a runner (no push allowed).

### Requests for other tracks

- None new. D1 requests remain open: package.json `license` fields,
  the tracked `OVERNIGHT_LOG.md`, and the `*.log` gitignore widening.

## 2026-10-29 - Prompt D5: network-host and doc-number checks

**Scope**: scripts, `docs/network-hosts.json`, `package.json` scripts and
`docs/**` only. `README.md` was not edited (it is outside this prompt's
file list), so the allowlist's doc cross-check reads it without changing it.

### What was added

- `scripts/check-network-hosts.mjs` (`npm run check:network`). Scans every
  `.js/.jsx/.mjs/.cjs/.ts/.tsx` file under `apps/` and `packages/`,
  skipping `node_modules`, `dist`, `build`, `coverage`, `.git` and
  `screenshots`; extracts http(s) hosts (ports dropped, prose punctuation
  trimmed, case folded) and fails when a host in code is missing from
  `docs/network-hosts.json`. Template authorities such as
  `https://${host}` are printed as notes and skipped, never accepted.
  A second direction fails when an allowlisted host marked `"docs": true`
  is mentioned in neither `README.md` nor `docs/architecture.md`, so the
  allowlist and the docs cannot drift. Hosts the docs merely link to
  (for example the Stockfish download page) are reported as notes, not
  failures. `--list` prints the detected hosts and works before an
  allowlist exists; `--json` prints the full result.
- `docs/network-hosts.json` (version 1): the 14 hosts the source actually
  names, each with a purpose. Eleven are documented; `evil.example`,
  `evil.invalid` and `example.org` are test fixtures marked
  `"docs": false` because no reader needs them.
- `scripts/check-doc-numbers.mjs` (`npm run check:docs`). Fails when a
  `docs/**/*.md` line quotes a measured number (MAE, `within ±`,
  correlation `r = ...`, a test count, accuracy with a number, or a
  per-run timing) without a marker: `<!-- measured: <commit> <date> -->`
  for a run of that commit, or `<!-- unverified: <reason> -->` for a
  number recorded elsewhere. Malformed measured markers fail.
- `docs/architecture.md`: the network-egress section now carries the
  complete host table (including loopback, the explorer, YouTube embed
  domains, Chessable resource links, the optional cloud coach and the
  developer-only NVIDIA vision script) and points at the allowlist.
- `docs/known-limitations.md` and `docs/beta-readiness-plan.md`: the eight
  lines that quote harness numbers or beta targets now carry
  `<!-- unverified: ... -->` markers. They are recorded runs whose commit
  was never captured, plus beta targets, which are explicitly not
  measurements; nothing was renumbered or reworded.
- `package.json`: `check:network`, `check:docs`, `test:scripts`.
- `scripts/verify.mjs`: the three new steps run first (before tests and
  build) and stop the pipeline on failure; they appear in the summary as
  `check:network`, `check:docs`, `test:scripts`.
- Tests: `scripts/check-network-hosts.test.mjs` (10 cases) and
  `scripts/check-doc-numbers.test.mjs` (8 cases). They build throwaway
  trees under the OS temp directory, so they never touch the repository.

### Commands executed and results

- `node scripts/check-network-hosts.mjs` -> **exit 0**: 67 source files
  scanned, 14 hosts in code, 14 allowlisted, "every source host is
  allowlisted and the allowlist agrees with README.md and
  docs/architecture.md". Notes only for `stockfishchess.org` (a download
  link) and five `openchesscoach.*` localStorage keys that the backtick
  scanner recognises as host-shaped but filters by suffix.
- `node scripts/check-doc-numbers.mjs` -> **exit 0**: 3 documents, 172
  lines, 0 measured, 8 unverified, no unmarked measurements.
- `node --test "scripts/*.test.mjs"` -> **18 tests, 18 pass, 0 fail,
  0 skipped, exit 0**.
- `npm test --workspaces --if-present` (STOCKFISH_PATH cleared) -> **exit
  0**: web 9/9, api 53 tests / 47 pass / 0 fail / 6 skipped, core 34/34.
- `WEB_PORT=5204 API_PORT=8204 node scripts/verify.mjs` -> **exit 1**.
  Summary: `ok check:network`, `ok check:docs`, `ok test:scripts`,
  `ok npm test`, `ok npm run build`, then **FAIL check:layout,
  FAIL probe:review, FAIL probe:links**. All three probes fail on the
  same environment problem: Playwright Chromium is not installed
  (`chromium_headless_shell-1248` missing) and this session may not
  download it. The engine was present this time (`STOCKFISH_PATH` points
  at `C:\VBOXSVROpenChessCoach\stockfish.exe`), so verify did not skip the
  probe phases - it started its own stack on 5204/8204, then the browser
  launch failed. Servers were killed by verify's `finally`; `netstat`
  shows only TIME_WAIT client sockets and no LISTENING entry on either
  port.

### Unverified / limitations

- The probe phases remain unproven on this machine for the same reason as
  D2: no Playwright browser. `check:network`/`check:docs`/`test:scripts`
  are proven green, and `npm test` + `npm run build` passed inside the
  same verify run.
- The host scanner is static: a URL assembled from fragments across
  variables (other than a literal `${...}` inside the URL) cannot be
  detected. The dynamic-authority note makes that limitation visible.
- `docs: true` is satisfied by a literal mention in README/architecture;
  it does not prove the prose describes the host correctly, only that the
  three lists agree.
