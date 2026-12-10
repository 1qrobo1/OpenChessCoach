# Game Review — Analysis screen loop

Branch: `feat/analysis-screen` (from `feat/game-review-home`). Nothing is pushed.
References: G3 Analysis · Moves, G4 Analysis · Key moments. Summary is protected
by `docs/baselines/summary-*.png` and `test/summary-visual.test.mjs`.

Run commands:

```bash
cd apps/web
BASE=http://127.0.0.1:5190 ITER=<n> node scripts/check-analysis-ui.mjs
ITER=<n> node scripts/walkthrough-analysis.mjs      # real Stockfish via :5000
node --test test/summary-visual.test.mjs
npx vite build
```

Screenshots (git-ignored): `apps/web/screenshots/analysis-iter-<n>/`.
Each iteration captures move 0, mistake selected, Key moments, variation,
engine unavailable and loading at 1440x900, 1920x1080, 1100x800 and 390x844,
plus real-engine walkthrough and stress captures.

## Iteration 1 — 2026-11-22

**Build:** dev server `127.0.0.1:5190`, API `127.0.0.1:5000`, Stockfish 19.
Implementation commit `e209f28` (screen rebuild); iteration fixes committed
separately. `vite build` passed. Summary visual test passed 2/2 before and after
the iteration.

### Findings

Three sources were run in full.

**(a) Reference diff (G3/G4).**

- At 1920 the board sat centred in its grid column with a 356px dead gap before
  the panel; the reference keeps the panel beside the board.
- The Key moments filter stretched edge to edge instead of hugging its labels.
- The tab read `Key moments 2`; G4 reads `Key moments · 5`.
- `Retry all` was cut by the panel edge when a third card pushed it below the
  fold.
- Long matchups at 390 took three header lines.
- Board and toolbar were otherwise attached, the panel top aligned, the eval
  value sat above the bar, and the player strips matched the board. G3/G4 use a
  wider panel than ours at 1920 (intentional 640px cap for line length).

**(b) Measurements (`check-analysis-ui.mjs`).** 134 assertions.

- 1100x800 and 390x844: board jumped 430px on tab change. `.analysis-screen`
  was still the legacy fixed-height, `overflow:hidden` `.review-screen`, and the
  stacked panel below the board was unreachable.
- Selecting a move scrolled the whole panel, taking the coach card off-screen.
- Disabled coach actions painted mint with muted text (3.9:1 in the legacy
  theme) instead of a legible disabled surface.
- The synthetic loss bars had zero width (fixture sign error).
- The Summary test still passed, so the baseline lock was working.

**(c) Real-engine walkthrough.** 42 assertions.

- Start Review → filter Only mistakes → worst blunder (5. Nxf7) → Retry →
  Show solution → Exit, key moments by click and by ArrowDown/Enter,
  Yours filter, Retry all queue, variation and Back to game line, flip, back to
  Summary. No console errors.
- Practice “Show solution” printed raw UCI (`f3d4`, `g8f6`) instead of SAN.
- Selecting a move deliberately turns the best-move arrow off; only key-moment
  selection turns it on (matching the spec), so the first walkthrough assertion
  was wrong, not the screen.
- Nasty cases opened through Summary → Start Review: 3-ply, 150-ply, long names
  with no ratings at 390, no accuracy, time forfeit. All rendered with no
  horizontal overflow.

### Triage and fixes

| ID | Severity | Finding | Fix | Evidence |
| --- | --- | --- | --- | --- |
| A1 | P0 | Stacked layout clipped at ≤1100; panel below board unreachable | Override legacy `.review-screen` height/overflow for `.analysis-screen`; page scrolls | 1100/390 tab-switch shift 0, panel reachable |
| A2 | P0 | Coach card scrolled away when a move is selected | Moves tab: coach/filter fixed, move list owns the scroll | coach rect inside panel after ply selection |
| A3 | P0 | Practice solution exposed raw UCI | `bestSan()` uses `bestMoveUci` + `prevFen` | walkthrough solution `Bxf7+` |
| A4 | P1 | Board and panel separated by 356px at 1920 | Grid `auto minmax(380px,640px)`, centred group, left-aligned board | panel gap 24–58px |
| A5 | P1 | Key-moment filter stretched full width | `align-items:flex-start` | screenshots |
| A6 | P1 | Loss bars had no fill from real win-drop data | analysis fixture uses mover-oriented, White-oriented evals; bar consumes `winDrop` | widths `25,25` |
| A7 | P1 | Retry all clipped with 3+ cards | Sticky panel footer outside the scrolling card list | 150-ply footer inside panel |
| A8 | P1 | Disabled primary pale mint with low-contrast text | Neutral disabled surface, 6.33:1 | all coach actions ≥4.5 |
| A9 | P1 | Sticky tabs stuck under the 60px topbar | `top:60px`; phone panel stops clamping so the page can scroll | tab top = 60 after scroll |
| A10 | P1 | Text contrast only sampled primary buttons | Every visible text run measured against its composited background | 0 failures at all four viewports |
| A11 | P2 | `Key moments` count had no separator | Literal `· N` | tab text |
| A12 | P2 | Long matchup wrapped to three lines at 390 | Two-line clamp | truncated, no overflow |
| A13 | P2 | Screenshots captured mid-scroll, header under topbar | Reset window and ancestor scroll before every shot | evidence images |
| A14 | P2 | Board-stability check ignored window scroll | Compare document coordinates including `scrollY` | 0 shift |
| A15 | P2 | Boards at 1920 were 710px vs reference 787px | Height guard `100dvh - 370px` keeps toolbar above the fold | 710px, toolbar bottom 1044 |

### Result

| Opened | Fixed | Still open | New | Assertions |
| --- | --- | --- | --- | --- |
| 15 | 15 | 0 P0/P1 (2 P2: header meta lacks termination phrase when the PGN has none; 150-ply third card needs one scroll to reach its buttons) | 0 | 134/134 check, 42/42 walkthrough, Summary 2/2, build pass |

Screenshots: `apps/web/screenshots/analysis-iter-1/` (24 state shots,
`walkthrough-real-keymoment-1440x900.png`, five `stress-*.png`).

### Known differences from G3/G4, with reasons

- Panel caps at 640px at 1920 (reference ~728px) to keep key-moment sentences
  at a readable measure.
- Board is 710px at 1920 rather than 787px because the board must never be
  taller than the viewport minus the header and the toolbar must stay visible.
- Key-moment `Retry` is secondary: the view already has one primary
  (`Retry all`), per the one-primary rule.
- Real PGNs without `TimeControl`/`Termination` show the shorter meta line;
  no values are invented.

## Iteration 2 — 2026-11-22

**Build:** started at `6313b86`; `vite build` passed. Fresh screenshots in
`apps/web/screenshots/analysis-iter-2/`; Summary test passed 2/2.

### Findings

- **(b) Measurement/visual:** with the best-move arrow on, the note under the
  toolbar ended at 904px in a 900px viewport and was clipped. The existing
  check only covered the board and toolbar, so this was a real gap.
- **(a) Reference diff:** the G4 panel shows more of each card; our third card
  is cut at the button row at 1440 and the card list has no visible scroll
  affordance. This is a P2 because the list scrolls and the footer stays put.
- **(a/c) Data:** real PGNs without `TimeControl`/`Termination` produce a
  shorter meta line than G3. No values are invented; P2.
- Everything else from iteration 1 held: board/eval/strips geometry, panel
  alignment, coach visibility, key-moment arrow, keyboard roving focus,
  filters, one primary, contrast, badges, no console errors, no sideways
  scroll, Summary lock, and the real-engine walkthrough.

### Triage and fixes

| ID | Severity | Finding | Fix | Evidence |
| --- | --- | --- | --- | --- |
| B1 | P1 | Best-move note clipped at 1440x900 | Board reserve `100dvh - 390px`; assert the note is fully in the viewport | note bottom 870.6 at 900, 1050.6 at 1080 |
| B2 | P2 | Key-moment card cut at the button row; no visible scrollbar | Open: add a thin scrollbar/fade in a later pass | iter-2 screenshot |
| B3 | P2 | Shorter meta line for PGNs without time/termination metadata | Open: data-driven, do not invent values | real walkthrough |

### Result

| Opened | Fixed | Still open | New | Assertions |
| --- | --- | --- | --- | --- |
| 3 | 1 | 2 P2 | 0 | 137/137 check, 42/42 walkthrough, Summary 2/2, build pass |

Screenshots: `apps/web/screenshots/analysis-iter-2/`.

## Iteration 3 — 2026-11-22

**Build:** started at `d0b5f88`; bar-colour fix applied before the final run.
Fresh screenshots in `apps/web/screenshots/analysis-iter-3/`. `vite build`
passed. Summary visual test passed 2/2.

### Findings

- **(a) Reference diff:** every key-moment loss bar was red, including
  mistakes and misses; G4 colours the bar by severity. This was the only new
  P1.
- **(b) Measurement:** the key list had no visible scroll affordance when a
  third card was cut at the button row (P2 B2 from iteration 2).
- **(c) Real-engine walkthrough:** Start Review → worst blunder → Retry →
  solution → key moments click/keyboard → Yours/Both filters → Retry all →
  variation → Back to game line → flip → Summary. All passed; 3-ply, 150-ply,
  long names, no ratings, no accuracy and time forfeit all rendered without
  console errors or horizontal overflow.
- The best-move note remained inside 1440x900 and 1920x1080. Summary baseline
  unchanged. No duplicate labels, one primary per view, all text and coach
  actions ≥4.5:1, badges notable-only with names, one board tab stop.

### Triage and fixes

| ID | Severity | Finding | Fix | Evidence |
| --- | --- | --- | --- | --- |
| C1 | P1 | Loss bars ignored the move severity | `.analysis-key-loss.<type> i` colours from classification | blunder `#d95757`, mistake `#efa63e` at all viewports |
| C2 | P2 | No visible list scroll affordance | Thin themed scrollbars on move and key lists | computed CSS + screenshot |
| B2 | P2 | Third key-moment card still needs a scroll to reach its buttons | Open: the list scrolls and the sticky footer stays visible | iter-3 screenshot |
| B3 | P2 | Shorter meta line for PGNs without time/termination metadata | Open: do not invent values | real walkthrough |

### Result

| Opened | Fixed | Still open | New | Assertions |
| --- | --- | --- | --- | --- |
| 3 | 2 | 2 P2 | 0 | 140/140 check, 42/42 walkthrough, Summary 2/2, build pass |

Side-by-side sheets (reference left, build right):
`apps/web/screenshots/analysis-iter-3/side-by-side-moves-1920.png` and
`side-by-side-moments-1920.png`.

### Exit

Three full iterations are complete. Iterations 2 and 3 both ended with zero
P0 and zero P1 across the reference diff, the measurements and the real-engine
walkthrough. Every assertion is green. Two P2 notes remain (B2, B3).

## NEXT STEPS

None — exit criteria met. Remaining P2s are listed above.
