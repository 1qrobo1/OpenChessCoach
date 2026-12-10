# TRACK_LOG_integration — integrate/final (C:\occ-final)

## 2026-10-29 — Integration of the completed lanes

Base: `integrate/completion` @ `671cd99` (which already contained
`ui/chesscom-review`, `track/scoresheet` up to `ed407a5`, `track/release`,
`lane/api-hardening` up to `2e6115d`, `lane/backup`, `lane/core-tests` and
`track/training`). New branch `integrate/final` in a fresh worktree; the dirty
`ui/chesscom-review` checkout at `C:\VBOXSVROpenChessCoach` was never touched.

### Merges

| Branch | Result |
|---|---|
| `track/scoresheet` (`51797fb`) | clean — brings the PGN round-trip fix |
| `lane/api-hardening` (`127f719`) | clean — brings the H3 experiment script |
| `track/engine` (`8bb508c` + `43f7d98`, then `29d1e11`) | clean both times — the first merge brought the Q2b script and log; the second brought the extended Q2b report and the dataset-gated depth-22 brilliant tooling. The integrator had already reconciled the classifier and engine terminal handling in `671cd99` |
| `track/review-ui` (`c30706b`) | 3 conflicts, resolved: `apps/web/package.json` (union of scripts), `apps/web/src/api/client.test.mjs` (both test suites kept), `apps/web/scripts/probe-review.mjs` (track variant's port/proxy support kept). `review.jsx`, `main.jsx` and `client.js` auto-merged |

### Local integration change

`packages/scoresheet-core` was a standalone package that no workspace script
ran. It is now a workspace (`package.json`), so `npm test --workspaces` and the
release verifier execute S1-S3 with the rest of the project. `package-lock.json`
gained only the workspace entry (14 lines).

`apps/web/scripts/probe-pgn-export.mjs` was added (it existed untracked in the
previous integration worktree) so the browser click-through is reproducible.

### Verification (all run in this worktree)

```
npm install --ignore-scripts          exit 0, 187 packages
npm test --workspaces --if-present    exit 0 (STOCKFISH_PATH set -> live tests ran)
  web             137 tests  137 pass  0 fail  0 skipped
  api             127 tests  124 pass  0 fail  3 skipped
  core             67 tests   67 pass  0 fail  0 skipped
  scoresheet-core  25 tests   25 pass  0 fail  0 skipped
  total           356 tests  353 pass  0 fail  3 skipped

The 3 API skips are 2 RatingNet-model tests (no model file on this host) and
1 brilliant-parity test, which skips by design when BRILLIANT_CACHE is unset
(the external Lane A dataset is not authorized in this session).
npm run build                         exit 0 (bundle sizes below)
  dist/index.html 0.53 kB / 0.33 kB gzip
  dist/assets/index-B0H6ZfVW.css 101.49 kB / 19.68 kB gzip
  dist/assets/index-BP64AnYb.js  398.17 kB / 125.01 kB gzip
node scripts/probe-pgn-export.mjs     see pgn-probe.log
```

The build numbers are larger than the pre-integration web build (374.93 kB)
because `track/review-ui` adds the phase-grade/key-moment analysis and its CSS.

### Browser click-through (annotated PGN export)

Real API on 5100 with Stockfish, real Vite dev server on 5273, Chromium via
Playwright. Import a PGN, run a review, click *Export PGN*, read the clipboard:

- button status became `Copied`
- clipboard contained the headers, `1. f3 $2 {mistake 110cp} e5 {best}
  2. g4 $4 {blunder 1000cp} Qh4# $1 {only-move}` and the result `0-1`
- the only console message was the known benign React `<piece>` dev warning

### Limitations / notes

- `npm install --ignore-scripts` was used (the known `onnxruntime-node`
  postinstall failure on this host); the rating-model tests still skip, so the
  ONNX path is unverified here, exactly as before.
- The two API skips are the same RatingNet-model tests that skip in every other
  worktree on this VM.
- `TRACK_LOG_A.md` (the Q2b section), `TRACK_LOG_H.md` (H3), `TRACK_LOG_S.md`
  (scoresheet) are merged; the lane worktrees keep their own copies.
- The root worktree still holds the user's uncommitted changes (including the
  annotated-PGN sources, which are byte-identical to the committed copies) and
  `PLAN_scoresheet.private.md`; nothing there was staged, reset, or cleaned.

## Final verification (2026-10-30)

`node scripts/verify.mjs --require-engine` with
`STOCKFISH_PATH=C:\VBOXSVROpenChessCoach\stockfish.exe`: **exit 0**, all eight
phases ok — check:network, check:docs, test:scripts, npm test, npm run build,
check:layout, probe:review, probe:links.

Test totals in that run: 394 tests, 391 pass, 0 fail, 3 skipped (2 RatingNet
model tests, 1 brilliant-parity test gated on BRILLIANT_CACHE). The
brilliant-parity test was then run separately with the real cache: 84
comparisons, 0 disagreements.

The docs gate initially failed twice on real findings, both fixed rather than
suppressed: two hosts (`youtube.com`, `youtu.be`) entered the network allowlist
with a purpose note because link parsing and the link probe reference them, and
unsourced numbers in `docs/reference-comparison.md`, `docs/scoresheet-design.md`
and `docs/known-limitations.md` were either corrected or marked
`unverified`/`measured` with their provenance.

Artifacts left on disk but not committed: `verify-final.log`,
`focused-final.log`, `pgn-probe*.log`, `build*.log`, `npm-*.log`,
`api-test.log`, `full-test*.log`, and `chessigma-analysis/{dataset.json,
brilliant-cache.json,depth22.log}` (gitignored).
