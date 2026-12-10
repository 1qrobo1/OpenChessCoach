# Track B log (review-ui)

Prompt B1-B3 history lives in TRACK_LOG_review-ui.md (same worktree,
same branch); this file carries the log from prompt B4a onward.

## 2026-10-22 — Prompt B4a: B3-state screenshots for manual review

### What was done

Fresh screenshots for manual visual review; NO app code changed.
Commit ececea1 adds only the capture tooling:

- `apps/web/scripts/capture-b3.mjs` (new) + `capture:b3` npm script —
  loads the review UI against a fully route-mocked API (Vite dev server
  only; no API server, no Stockfish, no network):
  - `/api/health` mocked to `{ ok: true }` so the engine chip renders its
    normal "Engine ready" state.
  - Review payloads are synthetic, hand-built in the script from the
    probe-states fixtures (`review-fixture.pgn`, `long-game.pgn`) using
    the record shape B3's probe validated against the real API; clocks
    come from the fixture PGN's [%clk] comments via the app's own
    parser. The 7-ply game tells the fixture's story (book opening,
    3...Nf6 blunder with best-move arrow, 4.Qxf7# mate saturating the
    eval bar); the 142-ply game uses a smooth evaluation wave.
  - Per viewport (1440x900 desktop, 390x844 mobile), 8 shots: draft,
    import modal (fixture PGN pasted), analysis running (held request,
    modal closed so the draft status row is fully visible, elapsed >= 2s),
    engine-failure notice (mocked 500, modal closed), summary,
    move-by-move review (parked on the blunder ply so the badge and
    best-move arrow show), flipped board, and the 142-ply long game in
    the move view parked on the last ply.
- PNG output: `apps/web/screenshots/b3/` (16 files, named
  `b3-<subject>-<viewport>-<WxH>.png`). NOT committed — left untracked
  for the reviewer.

### Commands executed and exact results

- `npm run capture:b3` (WEB_PORT=5202) — CAPTURE DONE, 16/16 PNGs saved;
  dimensions verified 1440x900 / 390x844 via PNG headers. Console notes
  were exactly the deliberate scenario states (aborted held request
  net::ERR_FAILED, mocked 500) — no unexpected errors.
- `git ls-files --eol` — 0 tracked files with w/mixed line endings
  (101 w/crlf, 10 w/lf). Nothing changed.
- `npm test --workspaces --if-present` — PASS: web 40/40, api 49 pass +
  4 pre-existing skips / 0 fail (53 tests), core 34/34. Total 127 tests,
  123 pass, 4 skips, 0 failures.
- `npm run build` — PASS (vite, 4.01s).
- Ports: 5202 used only by the capture script and released on exit;
  8202 never started (no API server needed). Both confirmed free.

### Failures

- None blocking. Tooling note: this session's editor/patch tools cannot
  address the worktree path (they validate against the main project
  root), so the new file was written in small heredoc chunks verified
  with `node --check` after each, and the package.json line was added
  with `npm pkg set` (official tool, no sed/node slicing). `git diff
  --stat` was run after the scripted edits.

### Unverified items

- The PNGs themselves: I cannot view images. Verified only by existence,
  byte size, and PNG header dimensions; the visual content awaits the
  user's manual review (that is the point of B4a).
- Mobile shots are single-viewport captures; anything below the fold
  (e.g. the eval graph in stacked mobile layout) is not in frame — that
  is honest viewport content, not a capture defect.
- The engine status chip shows the mocked "ready" state; the offline /
  checking states were not captured.

### Requests for other tracks

- None new.
